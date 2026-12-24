// @ts-check
// scripts/stocks/wallet-watch.mjs: the wallet watch in the Telegram bot (owner, 22.12: "a wallet watch in Telegram, on
// the bot we already have"). A person sends /watch 0x… in a private chat with the bot; from then on the bot tells that
// chat, unasked, when something about the tokenized stocks in that wallet matters. Facts only, never advice; it holds no
// key, signs nothing and never touches funds.
//
//   /watch <address> [base|robinhood|both]   start (both chains when none is named); a first scan answers at once
//   /unwatch <address>                       stop watching one wallet; its record is deleted at once
//   /list                                    what this chat watches; also keeps the watch alive (IDLE_DAYS)
//   /stop                                    delete everything this chat has with the watch, at once
//
// What it tells (closed templates, WATCH_TEXTS; one short line and a link):
//   - a look-alike of a stock token found in the wallet by the daily scan (typically a scam airdrop);
//   - for an issuer's original the wallet holds: the issuer halted trading in the share (and when the halt ends), the
//     issuer paused the token on its list or its contract paused transfers (and when that ends), the issuer changed its
//     multiplier (a split or another corporate action), the issuer removed it from its list, or its pool traded past the
//     signal feed's premium line (PREMIUM_SIGNAL_AT) in two readings in a row, only when the feed calls it alertable.
//   The events come from the site's own signal feed and thresholds (evm/core/stocks/signals.mjs); no formula here.
//
// ⚠ NO NODE CALL TO MATCH. An event is matched against the holdings this module keeps from the last scan (matchSignal is
//   a pure function of a signal and the store). Node calls happen only in scans, made by stp-web over the loopback
//   (apps/stocks-web.mjs routeWatch, counted under their own service name, "wallet-watch"): one when a wallet is added,
//   then one a day per wallet, spread over the day, and never more than WATCH_SCANS_PER_HOUR an hour for all of them.
// ⚠ CAPS. WATCH_MAX_WALLETS watches in all, WATCH_PER_CHAT a chat, WATCH_SCANS_PER_HOUR scans: past one, a polite no.
// ⚠ WHAT IS KEPT, AND WHERE (docs/legal.md "Wallet watch"; an exception to the scan log's four characters, for this
//   opt-in only). In STP_WATCH_DIR (/var/lib/stp-wallet-watch, 0700, the bot's user; no other unit sees it, and it is in
//   no backup): each watch's full address, chains and creation time, the tokens found in it (state and the issuer's
//   ticker only), the time of its last scan; each chat as a keyed hash of its id, plus its id encrypted (AES-256-GCM) so
//   the bot can write to it, and the time of its last command; inside each watch, the alerts already sent to it (chain,
//   token, event, time: the dedupe). The keys are in the bot's own state directory (STP_TG_STATE's), not beside the store. /unwatch and /stop delete at once; a
//   chat that sends no command for IDLE_DAYS is deleted, warned once WARN_DAYS before; a chat that blocks the bot is
//   deleted at the first alert that fails for it.
// ⚠ NEVER AN ADDRESS OR A CHAT ID IN A LOG. Log lines are fixed words and counts. The owner's daily line is counts only.
// ⚠ NEVER A TOKEN'S OWN TEXT. A look-alike's name and symbol are its creator's words: an alert names only the issuer's
//   ticker it imitates (or an original's issuer ticker), checked against TICKER_RE, and nothing from a signal's summary.
//
// Off unless STP_WALLET_WATCH=on: off, the four commands answer that it is coming soon, and nothing is read or written.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PREMIUM_SIGNAL_AT } from '../../evm/core/stocks/signals.mjs'
import { chainsFor } from '../../evm/core/stocks/chains.mjs'

/** @typedef {{ state: 'original' | 'lookalike', ticker: string | null }} Holding  one token a scan found */
/** @typedef {Record<string, Record<string, Holding>>} Holdings  chain -> lower-case token address -> holding */
/** @typedef {string | number | boolean} FlagValue */
/** @typedef {Record<string, FlagValue>} FlagSet  what was told about one token: halted, paused (a level), transfers_paused, split_pending */
/**
 * @typedef {object} Watch  one wallet watched by one chat: everything of it is in this one record
 * @property {string} chat  the chat's keyed hash
 * @property {string} wallet  the full address, lower case
 * @property {string[]} chains
 * @property {number} created_at
 * @property {number} scanned_at
 * @property {number} next_scan_at
 * @property {Holdings} holdings
 * @property {Record<string, FlagSet>} flags  "chain:token" -> flags
 * @property {Record<string, number>} sent  dedupe key -> when it was sent
 */
/** @typedef {{ enc: string, seen_at: number, warned_at: number | null }} ChatRecord */
/** @typedef {{ day: string, alerts: number, scans: number, refused: number }} DayCounts */
/** @typedef {DayCounts & { prev: DayCounts | null }} Day */
/**
 * @typedef {object} Store
 * @property {1} v
 * @property {Record<string, ChatRecord>} chats
 * @property {Watch[]} watches
 * @property {string | null} cursor
 * @property {boolean} primed
 * @property {number[]} scan_times
 * @property {Day | null} day
 */
/** @typedef {{ hash: Buffer, enc: Buffer }} Keys */
/** @typedef {{ id?: string | null, type: string, chain: string, token: string, at: string, symbol?: string | null, data?: any }} Signal  one signal of the feed (evm/core/stocks/signals.mjs) */
/** @typedef {{ signals: Signal[], has_more?: boolean, cursor?: string | null }} SignalPage */
/** @typedef {[string, FlagValue]} Flag  a flag to set (false clears it) */
/**
 * @typedef {object} Hit  an alert one signal makes for one watch
 * @property {Watch} watch
 * @property {string} event
 * @property {string} token
 * @property {string} chain
 * @property {string | null} ticker
 * @property {number} at
 * @property {string} once
 * @property {number | null} [premium]
 * @property {boolean} [silent]  a flag to move, no message
 * @property {Flag | null} flag
 */
/** @typedef {{ chain: string, token: string, ticker: string | null }} Arrival */
/** @typedef {{ maxWallets: number, perChat: number, scansPerHour: number }} Caps */
/** @typedef {{ chain?: string, token_address?: string, state?: string, ticker?: string | null }} ScanHolding  one row of a scan answer */
/** @typedef {{ chains?: Record<string, { scanned?: boolean }>, holdings?: ScanHolding[], wallet_verdict?: string, complete?: boolean }} ScanAnswer  the fields of apps/stocks-web.mjs scanAnswer the watch reads */
/** @typedef {{ status: number, body: ScanAnswer | null }} ScanReply */
/** @typedef {'sent' | 'skip' | 'retry'} TellResult */
/** @typedef {(t: string | null, w: string, c: string, p: number) => string} Template */
/** @typedef {{ cursor: string | null, types: string, limit: number }} SignalQuery */
/**
 * @typedef {object} WatchApi
 * @property {boolean} enabled
 * @property {(chatId: string | number, text: string, o?: { privateChat?: boolean }) => Promise<string | null>} command
 * @property {() => Promise<object>} tick
 * @property {() => Promise<number>} signalsOnce
 * @property {() => Promise<number>} rescanOnce
 * @property {() => Promise<number>} housekeep
 * @property {() => ({ wallets: number, chats: number, sent_keys: number, primed: boolean, day: DayCounts | null }) | null} stats
 */

export const WATCH_PATH = '/internal/watch'
export const SITE = 'https://proofofstock.com'
export const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/
/** An issuer's ticker as it may appear in an alert: letters, digits and a dot. Anything else is not said. */
export const TICKER_RE = /^[A-Za-z0-9.]{1,12}$/
/** The chains a wallet can be scanned on (evm/core/stocks/chains.mjs, wallet_scan): the ones the watch reads. Each needs
 *  its name in CHAIN_NAME and its word in /watch's answers; the test fails when a new one has neither. */
/** @type {readonly string[]} */
export const CHAINS = Object.freeze(chainsFor('wallet_scan'))
/** @type {Readonly<Record<string, string>>} */
export const CHAIN_NAME = Object.freeze({ base: 'Base', robinhood: 'Robinhood Chain' })
export const DEFAULTS = Object.freeze({ maxWallets: 200, perChat: 3, scansPerHour: 20 })
export const RESCAN_MS = 24 * 3600e3
/** A first rescan lands anywhere in RESCAN_MS ± RESCAN_SPREAD_MS of the watch's start, so the day's scans spread out. */
export const RESCAN_SPREAD_MS = 4 * 3600e3
/** A scan that failed is tried again after this. */
export const RETRY_MS = 3600e3
export const IDLE_DAYS = 90
export const WARN_DAYS = 7
/** A signal older than this is not told: a feed that restarts from the start of its window never replays old news. */
export const SIGNAL_MAX_AGE_MS = 48 * 3600e3
/** How long an alert's dedupe key is kept: past it, the same fact is long gone from the feed. */
export const SENT_KEEP_DAYS = 120
export const SIGNALS_EVERY_MS = 5 * 60e3
/** @type {readonly string[]} */
export const SIGNAL_TYPES_WATCHED = Object.freeze(['halt_changed', 'pause_changed', 'b20_rule_changed', 'multiplier_changed', 'issuer_delisted', 'premium_above'])
export const STORE_FILE = 'watch.json'
export const KEY_FILE = 'watch-key'
/** The events an alert can be about: the closed list behind every template and every dedupe key. */
/** @type {readonly string[]} */
export const EVENTS = Object.freeze(['lookalike', 'halt', 'halt_end', 'pause', 'pause_part', 'pause_end', 'transfers_paused', 'transfers_unpaused', 'split_announced', 'split', 'delisted', 'peg'])
/** Issuer pause features that stop only minting or burning, never a holder's transfer or trade: the scan card's amber rule. */
export const MINT_BURN = /^(mint|burn|redeem|redemption|minting|burning)$/i
/** Telegram's own limits: about one message a second to one chat, and a few dozen a second in all. */
export const SEND_GAP_MS = 50
export const CHAT_GAP_MS = 1100
/** A pause asked by Telegram (429 retry_after) is kept, within this. */
export const MAX_BACKOFF_MS = 3600e3
/** A send that failed for another reason (a timeout, Telegram down): alerts wait this long, then are tried again. */
export const RETRY_SEND_MS = 60e3

/** @param {unknown} a */
const short = (a) => (ADDRESS_RE.test(String(a)) ? `0x…${String(a).slice(-4).toLowerCase()}` : '0x…')
/** @type {Record<string, string>} */
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
/** @param {unknown} v */
const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ESC[c])
// The issuer's own ticker as a cashtag, as the issuer writes it (NVDAc stays NVDAc); anything else is not said.
/** @param {unknown} t */
const cashtag = (t) => (TICKER_RE.test(String(t ?? '')) ? `<b>$${esc(String(t))}</b>` : 'a stock token')
/** @param {number} x */
const pctOf = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`
/** @param {number} ms */
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10)
/** @param {string} chain @param {string} token */
export const tokenUrl = (chain, token) => `${SITE}/?chain=${chain}&address=${String(token).toLowerCase()}`
const NOT_ADVICE = '<i>Facts, not advice.</i>'
/** @param {string[]} cs */
const chainsWord = (cs) => cs.map((c) => CHAIN_NAME[c]).join(' and ')

/**
 * Every message an alert can be: a closed template per event. Its only inputs are an issuer's ticker (checked), the
 * wallet's last four hex characters, the chain's name and, for the pool, a number. Never a token's own text.
 */
/** @type {Readonly<Record<string, Template>>} */
export const WATCH_TEXTS = Object.freeze({
  lookalike: (t, w, c) => `⛔ A look-alike of ${cashtag(t)} was found in ${w} on ${c}. It is not the issuer's token and does not track the share.`,
  halt: (t, w, c) => `⏸ The issuer halted trading in the share behind ${cashtag(t)}, held in ${w} on ${c}.`,
  halt_end: (t, w, c) => `▶️ The issuer's trading halt of ${cashtag(t)} ended, held in ${w} on ${c}.`,
  pause: (t, w, c) => `⏸ The issuer's list marks ${cashtag(t)} as paused or not active, beyond minting or burning. Held in ${w} on ${c}.`,
  pause_part: (t, w, c) => `⏸ The issuer's list marks minting or burning of ${cashtag(t)} as paused; transfers are not paused there. Held in ${w} on ${c}.`,
  pause_end: (t, w, c) => `▶️ The issuer's list no longer marks ${cashtag(t)} as paused, held in ${w} on ${c}.`,
  transfers_paused: (t, w, c) => `⏸ Transfers of ${cashtag(t)} are paused by its contract, held in ${w} on ${c}.`,
  transfers_unpaused: (t, w, c) => `▶️ Transfers of ${cashtag(t)} are no longer paused by its contract, held in ${w} on ${c}.`,
  split_announced: (t, w, c) => `🔀 The issuer announced a change to the share multiplier of ${cashtag(t)}: a split or another corporate action. Held in ${w} on ${c}.`,
  split: (t, w, c) => `🔀 The issuer changed the share multiplier of ${cashtag(t)}: a split or another corporate action. Held in ${w} on ${c}.`,
  delisted: (t, w, c) => `⚠️ The issuer's list no longer holds ${cashtag(t)}, held in ${w} on ${c}.`,
  peg: (t, w, c, p) => `↕️ The pool price of ${cashtag(t)} on ${c} is ${pctOf(p)} from the issuer's price, past the ${PREMIUM_SIGNAL_AT * 100}% line two readings in a row. Held in ${w}.`,
})

/**
 * One alert's whole message: the line, a link to the token's page, and the not-advice line. Null for an unknown event,
 * chain or token, and for the pool line with no number.
 * @param {string} event
 * @param {{ ticker: string | null, wallet: string, chain: string, token: string, premium?: number | null }} a
 * @returns {string | null}
 */
export function alertText (event, { ticker, wallet, chain, token, premium = null }) {
  const f = WATCH_TEXTS[event]
  if (!f || !CHAIN_NAME[chain] || !ADDRESS_RE.test(String(token))) return null
  if (event === 'peg' && !Number.isFinite(premium)) return null
  return [f(ticker, short(wallet), CHAIN_NAME[chain], Number(premium)), `<a href="${esc(tokenUrl(chain, token))}">Token page</a>  ·  ${NOT_ADVICE}`].join('\n')
}

/**
 * The caps, from the environment: a whole number in its range, else the default.
 * @param {Record<string, string | undefined>} [env]
 * @returns {Caps}
 */
export function capsOf (env = process.env) {
  /** @param {string | undefined} v @param {number} d @param {number} lo @param {number} hi */
  const int = (v, d, lo, hi) => { const n = /^\d+$/.test(String(v ?? '').trim()) ? Number(v) : NaN; return Number.isInteger(n) && n >= lo && n <= hi ? n : d }
  return {
    maxWallets: int(env.WATCH_MAX_WALLETS, DEFAULTS.maxWallets, 1, 5000),
    perChat: int(env.WATCH_PER_CHAT, DEFAULTS.perChat, 1, 20),
    scansPerHour: int(env.WATCH_SCANS_PER_HOUR, DEFAULTS.scansPerHour, 1, 600),
  }
}
/** @param {Record<string, string | undefined>} [env] */
export const watchOn = (env = process.env) => String(env.STP_WALLET_WATCH || '').trim().toLowerCase() === 'on'

// ---------------------------------------------------------------------------------------------------- keys and store

/** @param {unknown} e @returns {string | undefined} */
const codeOf = (e) => (e && typeof e === 'object' && 'code' in e ? String(e.code) : undefined)

/**
 * The watch's key (32 random bytes, 0600), made on first use in `dir`; two keys derived from it: hash and encryption.
 * @param {string} dir
 * @returns {Keys}
 */
export function loadKeys (dir) {
  const f = path.join(dir, KEY_FILE)
  /** @type {Buffer | null} */
  let k = null
  try { k = fs.readFileSync(f) } catch (e) { if (codeOf(e) !== 'ENOENT') throw e }
  if (!k) {
    const fresh = crypto.randomBytes(32)
    try { const fd = fs.openSync(f, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0), 0o600); try { fs.writeSync(fd, fresh); fs.fsyncSync(fd) } finally { fs.closeSync(fd) } k = fresh } catch (e) { if (codeOf(e) !== 'EEXIST') throw e; k = fs.readFileSync(f) }
  }
  if (k.length !== 32) throw new Error('the watch key file is not 32 bytes')
  const key = k
  /** @param {string} label */
  const sub = (label) => Buffer.from(crypto.hkdfSync('sha256', key, Buffer.alloc(0), Buffer.from('pos-wallet-watch\n' + label), 32))
  return { hash: sub('chat-hash'), enc: sub('chat-enc') }
}
/** @param {Keys} keys @param {string | number} id */
export const chatHashOf = (keys, id) => crypto.createHmac('sha256', keys.hash).update('chat\n' + String(id)).digest('hex').slice(0, 32)
/** @param {Keys} keys @param {string | number} id */
export function sealChat (keys, id) {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', keys.enc, iv)
  const ct = Buffer.concat([c.update(String(id), 'utf8'), c.final()])
  return [iv, ct, c.getAuthTag()].map((b) => b.toString('base64url')).join('.')
}
/** @param {Keys} keys @param {string} sealed @returns {string | null} */
export function openChat (keys, sealed) {
  try {
    const [iv, ct, tag] = String(sealed).split('.').map((x) => Buffer.from(x, 'base64url'))
    const d = crypto.createDecipheriv('aes-256-gcm', keys.enc, iv)
    d.setAuthTag(tag)
    const s = Buffer.concat([d.update(ct), d.final()]).toString('utf8')
    return /^-?\d{1,20}$/.test(s) ? s : null
  } catch (_) { return null }
}
/**
 * An alert's dedupe key inside its watch: chain, token, event, and what makes it one fact (the signal's id; a day for the
 * pool, so a price that crosses the line again the same day is told once). Kept in the watch's own record, so /unwatch
 * and /stop delete it with the watch.
 */
/** @param {string} chain @param {string} token @param {string} event @param {string} [once] */
export const sentKeyOf = (chain, token, event, once = '') => `${chain}:${token}:${event}:${once}`

/** @returns {Store} */
const emptyStore = () => ({ v: 1, chats: {}, watches: [], cursor: null, primed: false, scan_times: [], day: null })

/** @param {string} file @param {(m: string) => void} log @returns {Store} */
function readStore (file, log) {
  let raw
  try { raw = fs.readFileSync(file, 'utf8') } catch (e) { if (codeOf(e) === 'ENOENT') return emptyStore(); log('[watch] store unreadable; starting empty'); return emptyStore() }
  try {
    const j = JSON.parse(raw)
    if (!j || j.v !== 1 || typeof j.chats !== 'object' || !Array.isArray(j.watches)) throw new Error('shape')
    return { ...emptyStore(), ...j }
  } catch (_) { log('[watch] store unreadable; starting empty'); return emptyStore() }
}

/** @param {string} file @param {Store} st */
function writeStore (file, st) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0), 0o600)
  try { fs.writeSync(fd, JSON.stringify(st)); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  fs.renameSync(tmp, file)
}

// ------------------------------------------------------------------------------------------------------ the matching

/** The holdings a scan answer gives, per chain read in full: token -> { state, ticker }. Originals and look-alikes only. */
/** @param {ScanAnswer | null | undefined} answer  a scan answer (apps/stocks-web.mjs scanAnswer) @returns {Holdings} */
export function holdingsOf (answer) {
  /** @type {Holdings} */
  const out = {}
  const chains = (answer && answer.chains) || {}
  for (const c of CHAINS) {
    if (!chains[c] || chains[c].scanned !== true) continue
    out[c] = {}
    for (const h of ((answer && answer.holdings) || [])) {
      if (!h || h.chain !== c || !ADDRESS_RE.test(String(h.token_address))) continue
      if (h.state !== 'original' && h.state !== 'lookalike') continue
      out[c][String(h.token_address).toLowerCase()] = { state: h.state, ticker: TICKER_RE.test(String(h.ticker ?? '')) ? String(h.ticker) : null }
    }
  }
  return out
}

/** A list's pause entries as a level: null (none), 'part' (minting or burning only), 'full' (anything else). */
/** @param {unknown} to @returns {'part' | 'full' | null} */
export function pauseLevelOf (to) {
  if (!Array.isArray(to) || to.length === 0) return null
  return to.every((f) => MINT_BURN.test(String(f))) ? 'part' : 'full'
}

/**
 * What one signal means to the watches: the alerts it makes and the flags it sets. A pure function of the signal and the
 * store: no file, no network, no node. Returns [{ watch, event, token, chain, ticker, premium, flag: [name, value] }].
 * A signal names a token; an alert goes only to a watch whose last scan found the issuer's original of it there.
 */
/**
 * @param {Signal | null | undefined} s
 * @param {Watch[]} watches
 * @param {number} [now]
 * @returns {Hit[]}
 */
export function matchSignal (s, watches, now = Date.now()) {
  /** @type {Hit[]} */
  const out = []
  if (!s || !SIGNAL_TYPES_WATCHED.includes(s.type) || !CHAIN_NAME[s.chain]) return out
  const token = String(s.token || '').toLowerCase()
  const at = Date.parse(s.at)
  if (!ADDRESS_RE.test(token) || !Number.isFinite(at) || at < now - SIGNAL_MAX_AGE_MS) return out
  const d = s.data || {}
  for (const w of watches) {
    if (!w.chains.includes(s.chain) || at < w.created_at) continue
    const h = w.holdings && w.holdings[s.chain] && w.holdings[s.chain][token]
    if (!h || h.state !== 'original') continue
    /** @type {FlagSet} */
    const flags = (w.flags && w.flags[`${s.chain}:${token}`]) || {}
    const chain = s.chain, ticker = h.ticker, once = String(s.id || '')
    // One fact, one alert: the signal's id makes the key, so a halt that ends and starts again is told again.
    /** @param {string} event @param {Flag | null} [flag] @param {{ premium?: number, once?: string, silent?: boolean }} [extra] */
    const hit = (event, flag = null, extra = {}) => { out.push({ watch: w, event, token, chain, ticker, at, once, ...extra, flag }) }
    if (s.type === 'halt_changed') {
      if (d.halted === true && !flags.halted) hit('halt', ['halted', true])
      else if (d.halted === false && flags.halted) hit('halt_end', ['halted', false])
    } else if (s.type === 'pause_changed') {
      // ⚠ NOT EVERY ENTRY IS A PAUSE OF THE TOKEN (outside review of #726). A mint or burn entry stops the issuer's
      //   minting, never a holder's transfer: said as that ('part'). Anything else, a transfer pause or a status other
      //   than active, is 'full', said as "paused or not active". A change of level is told; the same level is not.
      if (!Array.isArray(d.to)) continue
      const level = pauseLevelOf(d.to)
      if (level && flags.paused !== level) hit(level === 'part' ? 'pause_part' : 'pause', ['paused', level])
      else if (!level && flags.paused) hit('pause_end', ['paused', false])
    } else if (s.type === 'b20_rule_changed') {
      if (d.kind !== 'paused') continue
      if (d.to === true && !flags.transfers_paused) hit('transfers_paused', ['transfers_paused', true])
      else if (d.to === false && flags.transfers_paused) hit('transfers_unpaused', ['transfers_paused', false])
    } else if (s.type === 'multiplier_changed') {
      // ⚠ PENDING IS AN ANNOUNCEMENT (outside review of #726). A new pending multiplier is "announced"; the multiplier
      //   itself moving is "changed". One corporate action, one alert: a change that lands on the value announced to
      //   this watch is not told again, and a pending value that clears says nothing.
      const changed = d.from != null && d.to != null && d.from !== d.to
      if (changed) {
        if (flags.split_pending != null && flags.split_pending === d.to) hit('split_settled', ['split_pending', false], { silent: true })
        else hit('split', flags.split_pending != null ? ['split_pending', false] : null)
      } else if (d.pending_to != null && d.pending_to !== d.pending_from && flags.split_pending !== d.pending_to) hit('split_announced', ['split_pending', d.pending_to])
    }
    else if (s.type === 'issuer_delisted') hit('delisted')
    else if (s.type === 'premium_above') {
      // Only what the feed calls alertable: a gap after the close, against the last close, is expected and not told.
      if (d.alertable !== true || !Number.isFinite(d.premium)) continue
      hit('peg', null, { premium: d.premium, once: dayOf(at) })
    }
  }
  return out
}

/** The look-alikes a new scan found that the last one did not: each is one alert. */
/** @param {Holdings | null | undefined} before @param {Holdings} after @returns {Arrival[]} */
export function arrivalsOf (before, after) {
  /** @type {Arrival[]} */
  const out = []
  for (const c of Object.keys(after || {})) {
    for (const [token, h] of Object.entries(after[c])) {
      if (h.state !== 'lookalike') continue
      const was = before && before[c] && before[c][token]
      if (!was || was.state !== 'lookalike') out.push({ chain: c, token, ticker: h.ticker })
    }
  }
  return out
}

// --------------------------------------------------------------------------------------------------------- the watch

/** The owner's daily line: counts only, never an address, a chat or a hash. */
/** @param {number} wallets @param {DayCounts} d */
export const ownerLine = (wallets, d) => `watch, ${d.day}: ${wallets} wallets, ${d.alerts} alerts, ${d.scans} scans, ${d.refused} refused (full)`

const HELP_LINES = [
  '<b>Wallet watch</b>',
  '/watch <code>0x…</code> [base | robinhood | both]: tell me when something about the stock tokens in that wallet matters',
  '/list: what this chat watches',
  '/unwatch <code>0x…</code>: stop one',
  '/stop: delete everything this chat has with the watch',
]
export const WATCH_HELP = HELP_LINES.join('\n')
export const COMING_SOON = 'Wallet watch is coming soon.'
export const FULL = 'The watch list is full, try later.'
const COMMAND_RE = /^\/(watch|unwatch|list|stop)(?:@\w+)?(?:\s+(.*))?$/is

/** Whether a message is one of the watch's commands. */
/** @param {unknown} text */
export const isWatchCommand = (text) => COMMAND_RE.test(String(text || '').trim())

/**
 * @typedef {object} WatchOptions
 * @property {boolean} [enabled]       STP_WALLET_WATCH=on
 * @property {string | null} [dir]     STP_WATCH_DIR: the store
 * @property {string | null} [keyDir]  where the keys are (the bot's own state directory)
 * @property {Caps} [caps]             capsOf(env)
 * @property {(wallet: string, chain: string) => Promise<ScanReply | null | undefined | void>} [scan]   stp-web's routeWatch /scan
 * @property {(q: SignalQuery) => Promise<SignalPage | null | undefined | void>} [signals]   one page of the live feed
 * @property {(chatId: string, html: string) => Promise<unknown>} [send]   a Telegram message. Throws: { blocked: true } when
 *   the chat blocked the bot or is gone; { permanent: true } when Telegram refused this one message (a 4xx); anything
 *   else (a 429 with retry_after, a 5xx, a timeout) is held and tried again
 * @property {string | null} [ownerChat]  where the daily counts go (STP_TG_OWNER_CHAT), or none
 * @property {() => number} [now]
 * @property {() => number} [random]
 * @property {(m: string) => void} [log]
 * @property {(ms: number) => Promise<void>} [sleep]  the pause between two sends (a test's moves its clock)
 */
/**
 * @param {WatchOptions} o
 * @returns {WatchApi}
 */
export function createWatch ({ enabled = false, dir = null, keyDir = null, caps = capsOf({}), scan = async () => null, signals = async () => null, send = async () => {}, ownerChat = null, now = () => Date.now(), random = Math.random, log = (m) => console.log(m), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  // ⚠ OFF IS NOT FORGOTTEN. Turned off after people used it, the store is still there: /stop and /unwatch still delete at
  //   once, and a chat idle for IDLE_DAYS is still deleted, as docs/legal.md promises. Nothing else runs: no scan, no
  //   alert, no warning, no owner line. With no store, off reads and writes nothing at all. A store whose key is gone is
  //   still deleted when idle; its chats cannot be found by a command any more, so off it answers "coming soon".
  const hasStore = Boolean(dir && fs.existsSync(path.join(dir, STORE_FILE)))
  if (!enabled && !hasStore) {
    return { enabled: false, command: async () => COMING_SOON, tick: async () => ({}), signalsOnce: async () => 0, rescanOnce: async () => 0, housekeep: async () => 0, stats: () => null }
  }
  if (!dir || (enabled && !keyDir)) throw new Error('the wallet watch needs STP_WATCH_DIR and the bot\'s state directory')
  // Off, a key is never made: only read when it is there.
  const keys = keyDir && (enabled || fs.existsSync(path.join(keyDir, KEY_FILE))) ? loadKeys(keyDir) : null
  const file = path.join(dir, STORE_FILE)
  const st = readStore(file, log)
  const save = () => { try { writeStore(file, st) } catch (e) { log(`[watch] store not saved: ${codeOf(e) || 'error'}`) } }

  // The day's counts; at a new UTC day the finished one waits in `prev` for the owner's line (housekeep).
  /** @returns {Day} */
  const today = () => {
    const d = dayOf(now())
    if (!st.day || st.day.day !== d) {
      const old = st.day ? { day: st.day.day, alerts: st.day.alerts, scans: st.day.scans, refused: st.day.refused } : null
      st.day = { day: d, alerts: 0, scans: 0, refused: 0, prev: old }
    }
    return st.day
  }
  const hourScans = () => { const t = now(); st.scan_times = (st.scan_times || []).filter((x) => t - x < 3600e3); return st.scan_times.length }
  const takeScan = () => { if (hourScans() >= caps.scansPerHour) return false; st.scan_times.push(now()); today().scans++; return true }
  /** @param {Keys} k @param {string | number} id */
  const chatOf = (k, id) => chatHashOf(k, id)
  /** @param {string} h */
  const mine = (h) => st.watches.filter((w) => w.chat === h)
  /** @param {Keys} k @param {string} h @param {string | number} id */
  const touch = (k, h, id) => { st.chats[h] = { enc: st.chats[h]?.enc || sealChat(k, id), seen_at: now(), warned_at: null } }
  // A watch goes whole: its address, holdings, flags and dedupe keys are all in its one record.
  /** @param {Watch} w */
  const dropWatch = (w) => { st.watches = st.watches.filter((x) => x !== w) }
  /** @param {string} h */
  const dropChat = (h) => { for (const w of mine(h)) dropWatch(w); delete st.chats[h] }

  /** @param {string} wallet @param {string[]} chains @returns {Promise<ScanAnswer | null>} the scan answer, or null */
  async function runScan (wallet, chains) {
    let r
    try { r = await scan(wallet, chains.length === 2 ? 'both' : chains[0]) } catch (_) { r = null }
    if (!r || r.status !== 200 || !r.body || typeof r.body !== 'object') { log('[watch] scan unavailable'); return null }
    return r.body
  }

  /** @param {Watch} w @param {ScanAnswer} answer */
  function summaryOf (w, answer) {
    const read = w.chains.filter((c) => answer.chains && answer.chains[c] && answer.chains[c].scanned === true)
    const all = Object.values(w.holdings || {}).flatMap((x) => Object.values(x))
    /** @param {string} s */
    const n = (s) => all.filter((h) => h.state === s).length
    const orig = n('original'), look = n('lookalike')
    const lookTickers = [...new Set(all.filter((h) => h.state === 'lookalike').map((h) => h.ticker).filter((t) => TICKER_RE.test(String(t ?? ''))))].slice(0, 5)
    const lines = [`👁 Watching <code>${short(w.wallet)}</code> on ${chainsWord(w.chains)}: ${orig} original${orig === 1 ? '' : 's'}, ${look} look-alike${look === 1 ? '' : 's'}.`]
    if (look) lines.push(`Look-alikes held${lookTickers.length ? ` (of ${lookTickers.map(cashtag).join(', ')})` : ''}: not the issuer's tokens and do not track the share.`)
    const missed = w.chains.filter((c) => !read.includes(c))
    if (missed.length) lines.push(`${chainsWord(missed)} could not be read just now; it is read again within a day.`)
    else if (answer.complete === false) lines.push('Not every token answered this time; the wallet is read again within a day.')
    lines.push('', 'I will write here when a look-alike is found in it, or when the issuer halts, pauses, splits or no longer lists a stock token you hold, or its pool price strays from the issuer\'s. Only tokens we know are read.',
      '/list shows what this chat watches  ·  /unwatch with the address stops one  ·  /stop deletes everything', `<a href="${SITE}/scan">Scan page</a>  ·  ${NOT_ADVICE}`)
    return lines.join('\n')
  }

  /** @param {string | number} chatId @param {string} text @param {{ privateChat?: boolean }} [o] @returns {Promise<string | null>} */
  async function command (chatId, text, { privateChat = true } = {}) {
    const m = String(text || '').trim().match(COMMAND_RE)
    if (!m) return null
    if (!privateChat) return 'The wallet watch works in a private chat with the bot only.'
    const cmd = m[1].toLowerCase()
    const args = String(m[2] || '').trim().split(/\s+/).filter(Boolean)
    // Off with a store left: only the two commands that delete, and only while the key that finds a chat is there.
    if (!keys || (!enabled && cmd !== 'stop' && cmd !== 'unwatch')) return COMING_SOON
    const h = chatOf(keys, chatId)
    if (cmd === 'stop') {
      dropChat(h); save()
      return 'Done: everything this chat had with the wallet watch is deleted.'
    }
    if (cmd === 'list') {
      const ws = mine(h)
      if (!ws.length) { if (st.chats[h]) { delete st.chats[h]; save() } return `This chat watches no wallet.\n${WATCH_HELP}` }
      touch(keys, h, chatId); save()
      return ['<b>Watched from this chat</b>', ...ws.map((w) => {
        const all = Object.values(w.holdings || {}).flatMap((x) => Object.values(x))
        const o = all.filter((x) => x.state === 'original').length, l = all.filter((x) => x.state === 'lookalike').length
        const ago = w.scanned_at ? Math.max(0, Math.round((now() - w.scanned_at) / 3600e3)) : null
        return `<code>${w.wallet}</code>\n${chainsWord(w.chains)}: ${o} original${o === 1 ? '' : 's'}, ${l} look-alike${l === 1 ? '' : 's'}${ago == null ? '' : `, read ${ago === 0 ? 'within the hour' : `${ago} h ago`}`}`
      }), '', `Kept while this chat sends a command at least every ${IDLE_DAYS} days.`].join('\n')
    }
    const wallet = args[0] && ADDRESS_RE.test(args[0]) ? args[0].toLowerCase() : null
    if (cmd === 'unwatch') {
      if (!wallet) return 'Send /unwatch 0x… with the wallet\'s address (/list shows them).'
      const w = mine(h).find((x) => x.wallet === wallet)
      if (!w) return 'This chat does not watch that wallet.'
      dropWatch(w)
      if (!mine(h).length) delete st.chats[h]; else touch(keys, h, chatId)
      save()
      return `Stopped watching <code>${short(wallet)}</code>. Its record is deleted.`
    }
    // /watch
    const which = (args[1] || 'both').toLowerCase()
    if (!wallet || args.length > 2 || ![...CHAINS, 'both'].includes(which)) return 'Send /watch 0x… (a wallet address: 0x and 40 hex characters), then base, robinhood or both if you like.'
    const chains = which === 'both' ? [...CHAINS] : [which]
    if (mine(h).some((x) => x.wallet === wallet)) return `This chat already watches <code>${short(wallet)}</code>. /unwatch it first to change its chains.`
    if (mine(h).length >= caps.perChat) return `This chat watches ${caps.perChat} wallets, the most it can. /unwatch one first.`
    if (st.watches.length >= caps.maxWallets) { today().refused++; save(); return FULL }
    if (!takeScan()) { today().refused++; save(); return FULL }
    const answer = await runScan(wallet, chains)
    // Asked again after the scan: another chat may have filled the list while it ran.
    if (st.watches.length >= caps.maxWallets || mine(h).length >= caps.perChat || mine(h).some((x) => x.wallet === wallet)) { save(); return FULL }
    if (!answer || answer.wallet_verdict === 'unavailable') { save(); return 'The wallet could not be read just now, so nothing was saved. Try again in a few minutes.' }
    const t = now()
    /** @type {Watch} */
    const w = { chat: h, wallet, chains, created_at: t, scanned_at: t, next_scan_at: t + RESCAN_MS + Math.round((random() * 2 - 1) * RESCAN_SPREAD_MS), holdings: holdingsOf(answer), flags: {}, sent: {} }
    st.watches.push(w)
    touch(keys, h, chatId)
    // A look-alike already there is in this summary, not an alert later.
    for (const a of arrivalsOf({}, w.holdings)) w.sent[sentKeyOf(a.chain, a.token, 'lookalike')] = t
    save()
    return summaryOf(w, answer)
  }

  // ⚠ AN ALERT THAT COULD NOT GO IS NOT DROPPED (outside review of #726). A send that fails for any reason but a blocked
  //   chat holds every send until holdUntil (Telegram's retry_after when it gives one, capped; else RETRY_SEND_MS), and
  //   the pass stops there: the feed's cursor stays before that page and a rescan keeps the holdings it had, so the
  //   next pass meets the same facts again. What was sent already is not sent twice: its key is kept.
  //   A message Telegram refuses for good (a 4xx but 429: a bad entity, a message too long) is not held: it would pin
  //   the cursor every pass until the facts behind it were too old to tell. It is skipped, once, and said in a log line.
  let holdUntil = 0, lastSend = 0
  /** @type {Map<string, number>} */
  const lastChatSend = new Map()
  const holding = () => now() < holdUntil
  /** @param {string} chat @param {string} text */
  async function sendPaced (chat, text) {
    const wait = Math.max(lastSend + SEND_GAP_MS, (lastChatSend.get(chat) || 0) + CHAT_GAP_MS) - now()
    if (wait > 0) await sleep(Math.min(wait, CHAT_GAP_MS))
    lastSend = now()
    if (lastChatSend.size > 5000) lastChatSend.clear()
    lastChatSend.set(chat, lastSend)
    try { await send(chat, text) } catch (err) {
      /** @type {{ blocked?: boolean, permanent?: boolean, retry_after?: number }} */
      const e = err && typeof err === 'object' ? err : {}
      if (e.blocked || e.permanent) throw e
      const ra = Number(e.retry_after)
      holdUntil = now() + (Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, MAX_BACKOFF_MS) : RETRY_SEND_MS)
      log(Number.isFinite(ra) && ra > 0 ? '[watch] Telegram asked to wait; sends held' : '[watch] a send failed; sends held')
      throw Object.assign(new Error('held'), { held: true })
    }
  }

  /**
   * Sends one alert, once: 'sent'; 'skip' (sent before, no chat, a chat that blocked the bot, a message Telegram refused
   * for good); 'retry' (held).
   * @param {Watch} w @param {string} event
   * @param {{ chain: string, token: string, ticker: string | null, premium?: number | null, once?: string | null }} a
   * @returns {Promise<TellResult>}
   */
  async function tell (w, event, { chain, token, ticker, premium = null, once = null }) {
    if (!EVENTS.includes(event)) return 'skip'
    w.sent = w.sent || {}
    const key = sentKeyOf(chain, token, event, once || '')
    if (w.sent[key]) return 'skip'
    const text = alertText(event, { ticker, wallet: w.wallet, chain, token, premium })
    const chat = keys && st.chats[w.chat] ? openChat(keys, st.chats[w.chat].enc) : null
    if (!text || !chat) return 'skip'
    if (holding()) return 'retry'
    try { await sendPaced(chat, text) } catch (err) {
      /** @type {{ blocked?: boolean, permanent?: boolean }} */
      const e = err && typeof err === 'object' ? err : {}
      if (e.blocked) { dropChat(w.chat); save(); log('[watch] a chat blocked the bot; its watch is deleted'); return 'skip' }
      // Refused for good: marked as handled, so it is not tried again, and never counted as sent.
      if (e.permanent) { w.sent[key] = now(); save(); log(`[watch] Telegram refused an alert (${event}); skipped`); return 'skip' }
      return 'retry'
    }
    w.sent[key] = now()
    today().alerts++
    // Saved at once: a restart in the middle of a pass never sends this one again.
    save()
    return 'sent'
  }

  /** One pass over the signal feed from the last cursor. The first ever pass only moves to the end: it tells nothing. */
  async function signalsOnce () {
    let told = 0
    if (st.primed && holding()) return 0
    for (let page = 0; page < 50; page++) {
      let held = false
      let p
      try { p = await signals({ cursor: st.cursor, types: SIGNAL_TYPES_WATCHED.join(','), limit: 200 }) } catch (_) { log('[watch] signals unavailable'); break }
      if (!p || !Array.isArray(p.signals)) { log('[watch] signals unavailable'); break }
      if (st.primed) {
        for (const s of p.signals) {
          for (const a of matchSignal(s, st.watches, now())) {
            if (!st.watches.includes(a.watch)) continue
            // A change landing on the multiplier announced to this watch: no second alert, its flag cleared.
            /** @type {TellResult} */
            const r = a.silent ? 'skip' : await tell(a.watch, a.event, a)
            if (r === 'retry') { held = true; break }
            const sent = r === 'sent'
            const flag = a.flag
            if (flag && (sent || flag[1] === false)) {
              const k = `${a.chain}:${a.token}`
              a.watch.flags = a.watch.flags || {}
              a.watch.flags[k] = { ...(a.watch.flags[k] || {}), [flag[0]]: flag[1] }
              if (!flag[1]) delete a.watch.flags[k][flag[0]]
            }
            if (sent) told++
          }
          if (held) break
        }
      }
      // Held: the cursor stays where this page began, so the next pass reads it again.
      if (held) break
      if (typeof p.cursor === 'string' && p.cursor) st.cursor = p.cursor
      if (!p.has_more) { st.primed = true; break }
    }
    save()
    return told
  }

  /** The next watch due for its daily scan, if the hour's scans allow: arrivals told, holdings replaced chain by chain. */
  async function rescanOnce () {
    const t = now()
    const due = st.watches.filter((w) => w.next_scan_at <= t).sort((a, b) => a.next_scan_at - b.next_scan_at)[0]
    if (!due || holding() || !takeScan()) return 0
    const answer = await runScan(due.wallet, due.chains)
    if (!st.watches.includes(due)) { save(); return 0 }
    if (!answer || answer.wallet_verdict === 'unavailable') { due.next_scan_at = now() + RETRY_MS; save(); return 0 }
    const fresh = holdingsOf(answer)
    let told = 0
    let held = false
    for (const a of arrivalsOf(due.holdings, fresh)) {
      const r = await tell(due, 'lookalike', a)
      if (r === 'sent') told++
      if (r === 'retry') { held = true; break }
    }
    if (!st.watches.includes(due)) { save(); return told }
    // Held: the holdings stay as they were, so the look-alikes not yet told are found again by the next read.
    if (held) { due.next_scan_at = Math.max(now() + RETRY_MS, holdUntil); save(); return told }
    // A chain not read keeps what it held; a chain read is replaced, and the flags of a token gone from it go too.
    due.holdings = { ...due.holdings, ...fresh }
    for (const k of Object.keys(due.flags || {})) { const [c, tok] = k.split(':'); if (fresh[c] && !fresh[c][tok]) delete due.flags[k] }
    due.scanned_at = now()
    due.next_scan_at = now() + RESCAN_MS
    save()
    return told
  }

  /** Idle chats: warned once WARN_DAYS before IDLE_DAYS, then deleted. Old dedupe keys pruned. The owner's daily counts. */
  async function housekeep () {
    const t = now()
    let gone = 0
    for (const [h, c] of Object.entries(st.chats)) {
      const idle = t - (c.seen_at || 0)
      if (idle >= IDLE_DAYS * 86400e3) { dropChat(h); gone++; continue }
      if (enabled && !holding() && idle >= (IDLE_DAYS - WARN_DAYS) * 86400e3 && !c.warned_at) {
        const chat = keys ? openChat(keys, c.enc) : null
        try {
          if (chat) await sendPaced(chat, `Your wallet watch ends in ${WARN_DAYS} days: this chat has sent no command for ${IDLE_DAYS - WARN_DAYS} days. Send /list to keep it, or /stop to delete it now.`)
          c.warned_at = t
        } catch (err) {
          const e = /** @type {{ blocked?: boolean, permanent?: boolean }} */ (err && typeof err === 'object' ? err : {})
          if (e.blocked) { dropChat(h); gone++ } else if (e.permanent) c.warned_at = t
        }
      }
    }
    for (const w of st.watches) for (const [k, at] of Object.entries(w.sent || {})) if (t - at > SENT_KEEP_DAYS * 86400e3) delete w.sent[k]
    // Watches whose chat record is gone cannot be told anything: dropped.
    for (const w of [...st.watches]) if (!st.chats[w.chat]) dropWatch(w)
    // The owner's line waits out a hold too, as every send does; off, or with no owner chat, it is dropped.
    const d = today()
    if (d.prev && (!ownerChat || !enabled)) d.prev = null
    else if (d.prev && ownerChat && !holding()) {
      try { await sendPaced(ownerChat, ownerLine(st.watches.length, d.prev)); d.prev = null } catch (_) { log('[watch] owner line not sent') }
    }
    if (gone) log(`[watch] ${gone} idle chat(s) deleted`)
    save()
    return gone
  }

  let nextSignals = 0, nextHouse = 0
  /** One step of the loop: housekeeping each hour, the feed every SIGNALS_EVERY_MS, one due rescan. Never throws. */
  async function tick () {
    const t = now()
    try { if (t >= nextHouse) { await housekeep(); nextHouse = t + 3600e3 } } catch (_) { log('[watch] housekeeping failed') }
    if (!enabled) return {}
    try { if (t >= nextSignals) { await signalsOnce(); nextSignals = t + SIGNALS_EVERY_MS } } catch (_) { log('[watch] signals pass failed') }
    try { await rescanOnce() } catch (_) { log('[watch] rescan failed') }
    return {}
  }

  return {
    enabled, command, tick, housekeep,
    signalsOnce: enabled ? signalsOnce : async () => 0,
    rescanOnce: enabled ? rescanOnce : async () => 0,
    /** Counts only, for a test or the owner: never an address, a chat or a hash. */
    stats: () => ({ wallets: st.watches.length, chats: Object.keys(st.chats).length, sent_keys: st.watches.reduce((n, w) => n + Object.keys(w.sent || {}).length, 0), primed: st.primed, day: st.day ? { day: st.day.day, alerts: st.day.alerts, scans: st.day.scans, refused: st.day.refused } : null }),
  }
}
