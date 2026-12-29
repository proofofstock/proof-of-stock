#!/usr/bin/env node
// scripts/stocks/tg-bot.mjs: the Proof of Stock Telegram bot (owner, 23.11: "a bot, not just Telegram"). No LLM.
//
// Two jobs, one process:
//   1. Answer. A person sends a contract address or a ticker (or /check <it>, or opens t.me/ProofofStockBot?start=<it>,
//      which arrives as /start <it>); the bot answers with the verdict in fixed
//      words: ISSUER-LISTED, LOOK-ALIKE, NOT ON THE ISSUER'S LIST, UNAVAILABLE, plus, for a listed token, how far its
//      on-chain price is from the issuer's and how old that reading is, and a link to the passport.
//   2. Alert. Every ALERT_EVERY_MS it reads the newly opened look-alike cases on Base and posts each once to the alert
//      chat (a channel the bot is an admin of), if one is configured.
//
// It reads our own API on the loopback (STP_BOT_API, default http://127.0.0.1:3005/stocks), so it shares one client's
// free minute; on top of that each chat gets CHAT_PER_MIN checks a minute.
//
// ⚠ NO CREATOR TEXT, EVER. A token outside the issuer's list carries a symbol and a name its creator chose. The bot never
//   repeats them, and never parses the API's free text into a message: every word it sends is ours or the issuer's list
//   (the symbol it imitates, the issuer's own address). Messages go out as Telegram HTML (24.11, owner: "serious,
//   convenient, an address copied in one tap"): the markup is ours, a fixed set of tags (b, i, code, a), and every value
//   put into it passes esc() first, after the checks above (an address is 0x and 40 hex, a symbol letters and digits).
// ⚠ THE TOKEN IS A SECRET. It is read from a file ($CREDENTIALS_DIRECTORY/tg-bot, systemd LoadCredential, or
//   STP_TG_BOT_FILE), KEY=VALUE with TG_BOT_TOKEN; never an argument, never logged, never in git.
//
// It counts its own use (tg-bot-usage.mjs): per UTC day, messages answered by kind and distinct chats, a chat kept only as
// a salted hash of its id, never the id, a name or the text. The hashes stay in the bot's state directory; a summary of
// counts only goes to STP_TG_USAGE_SUMMARY for the owner's /stats.
//
// It also keeps the wallet watch (wallet-watch.mjs, owner 22.12): /watch, /unwatch, /list and /stop, and the alerts that
// follow, when STP_WALLET_WATCH=on; off, those commands answer that it is coming soon.
//
// Run on the host as the stp-tg-bot unit (deployment/systemd/stp-tg-bot.service). `node tg-bot.mjs --once` answers the
// pending updates and runs one alert pass, then exits.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createUsage, kindOf } from './tg-bot-usage.mjs'
import { createWatch, isWatchCommand, WATCH_HELP, WATCH_PATH, watchOn, capsOf } from './wallet-watch.mjs'

export const SITE = 'https://proofofstock.com'
export const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/
const TICKER_RE = /^[A-Za-z0-9\u0410-\u044F\u0401\u0451.\-$? ]{1,40}$/ // Latin, Cyrillic (a query in Russian), digits
const SYMBOL_RE = /^[A-Za-z0-9.]{1,16}$/
export const CHAT_PER_MIN = 6
export const ALERT_EVERY_MS = 15 * 60e3
const ISSUER = { coinbase: 'Coinbase', robinhood: 'Robinhood' }
const CHAIN_ISSUER = { base: 'Coinbase', robinhood: 'Robinhood' }
const short = (a) => (ADDRESS_RE.test(String(a)) ? `${a.slice(0, 6)}…${a.slice(-4)}` : '?')
const sym = (s) => (SYMBOL_RE.test(String(s ?? '')) ? String(s) : null)
const pct = (x) => (Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%` : null)
const ago = (s) => (!Number.isFinite(s) ? null : s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`)
const passportUrl = (chain, address) => `${SITE}/?chain=${chain}&address=${address.toLowerCase()}`
const CHAIN_NAME = { base: 'Base', robinhood: 'Robinhood Chain' }
const EXPLORER = { base: (a) => `https://basescan.org/token/${a}` }
// Telegram HTML: the four characters that could open markup or end an attribute, escaped in every value we insert.
export const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
// An address as a code span: Telegram copies it in one tap. Only a checked address gets here.
const code = (a) => (ADDRESS_RE.test(String(a)) ? `<code>${a.toLowerCase()}</code>` : '?')
const link = (href, label) => `<a href="${esc(href)}">${esc(label)}</a>`
const linksFor = (chain, address) => [link(passportUrl(chain, address), 'Passport'), ...(EXPLORER[chain] ? [link(EXPLORER[chain](address.toLowerCase()), 'BaseScan')] : [])].join('  ·  ')
const MARK = { listed: '✅', impostor: '⛔', delisted: '⚠️', not_listed: '⚠️', unavailable: '⏳' }
const HEAD = { listed: 'ISSUER-LISTED', impostor: 'LOOK-ALIKE', delisted: 'DELISTED', not_listed: 'NOT ON THE ISSUER\'S LIST', unavailable: 'UNAVAILABLE' }
const NOT_ADVICE = '<i>Registry data, not advice. Listed says whose contract it is, not that its price is fair.</i>'
// An issuer's own company name, from its list: letters, digits and plain punctuation only, else left out.
const companyOf = (n) => { const t = String(n ?? '').replace(/\s+Robinhood Token$/i, '').replace(/\s+/g, ' ').trim(); return /^[A-Za-z0-9 .,&'()-]{1,60}$/.test(t) ? t : null }

export const HELP = [
  '<b>Proof of Stock</b>',
  'Checks a tokenized stock against the issuer\'s own list: Coinbase on Base, Robinhood on Robinhood Chain.',
  '',
  '<b>Send</b>',
  '•  a contract address, <code>0x…</code>, to check it',
  '•  a ticker or company name, e.g. <code>NVDA</code> or <code>Tesla</code>, for the issuer\'s own contract',
  '',
  'Tap an address in a reply to copy it.',
  NOT_ADVICE,
  link(SITE, 'proofofstock.com'),
].join('\n')

// A deep link, t.me/ProofofStockBot?start=<payload> (owner, 17.12): Telegram sends it as "/start <payload>" and allows
// only A-Z, a-z, 0-9, _ and -, up to 64 characters. The site writes a ticker's dot as _ (BRK.B → BRK_B); an address
// goes as it is. Anything else is not a payload of ours: the help answers, and the payload is never echoed.
export const START_PAYLOAD_RE = /^[A-Za-z0-9_-]{1,64}$/
/** The query a /start payload stands for, or null when it is none of ours. */
export function fromStartPayload (p) {
  const t = String(p ?? '')
  if (!START_PAYLOAD_RE.test(t)) return null
  return ADDRESS_RE.test(t) ? t : t.replace(/_/g, '.')
}

/** Read the bot token from its credential file. Returns null when there is none. */
export function loadToken (env = process.env) {
  const f = env.STP_TG_BOT_FILE || (env.CREDENTIALS_DIRECTORY ? path.join(env.CREDENTIALS_DIRECTORY, 'tg-bot') : null)
  if (!f || !fs.existsSync(f)) return null
  const line = fs.readFileSync(f, 'utf8').split('\n').find((l) => l.startsWith('TG_BOT_TOKEN='))
  const t = line ? line.slice('TG_BOT_TOKEN='.length).trim() : ''
  if (!/^\d{5,15}:[A-Za-z0-9_-]{30,64}$/.test(t)) throw new Error('the bot token file does not hold a Telegram bot token')
  return t
}

/** One chain's /verify answer as fixed words (the issuer's symbol and address only), as HTML lines under the chain. */
function verdictLine (chain, b) {
  const who = CHAIN_ISSUER[chain]
  const head = `<b>${CHAIN_NAME[chain]}  ·  ${who}</b>`
  const out = (state, ...lines) => ({ state, text: [head, ...lines].join('\n') })
  if (!b || typeof b.listed !== 'boolean') return out('unavailable', 'The check could not be made just now. Do not treat it as listed.')
  if (b.delisted_at) return out('delisted', `${who} removed this contract from its list. It is no longer the issuer's token.`)
  if (b.listed) return out('listed', `${who} lists this exact contract${sym(b.symbol) ? ` as <b>${esc(sym(b.symbol))}</b>` : ''}.`)
  const imp = b.impostor
  if (imp && Array.isArray(imp.kinds)) {
    const target = sym(imp.imitates_symbol)
    return out('impostor', `Not on ${who}'s list. It imitates ${target ? `<b>${esc(target)}</b>` : 'the issuer\'s naming'}.`,
      ...(ADDRESS_RE.test(imp.listed_address || '') ? ['The issuer\'s own contract:', code(imp.listed_address)] : []))
  }
  if (b.issuer_factory && b.issuer_factory.created === true) return out('not_listed', `${who}'s own factory made this contract, but ${who}'s list does not name it. It is not a listed stock token.`)
  return out('not_listed', `Not on ${who}'s list: not ${who}'s stock token here.${b.issuer_like_address ? ` Its address starts like ${who}'s, which proves nothing.` : ''}`)
}

/**
 * The reply to one message. `api(path)` returns the parsed JSON of our own API or throws. Never throws itself.
 * @returns {Promise<string>}
 */
export async function replyFor (text, { api }) {
  let q = String(text || '').trim()
  if (/^\/help\b/i.test(q)) return HELP
  if (/^\/start\b/i.test(q)) {
    // "/start" alone, or "/start@ProofofStockBot", or a payload that is not ours: the help. A good one is asked as if sent.
    const m = q.match(/^\/start(?:@\w+)?\s+(\S+)$/i)
    const asked = m ? fromStartPayload(m[1]) : null
    if (!asked) return HELP
    q = asked
  }
  q = q.replace(/^\/check(@\w+)?\s*/i, '').trim()
  if (!q) return 'Send a contract address (0x…) or a ticker, e.g. /check NVDA.'
  if (ADDRESS_RE.test(q)) {
    const address = q.toLowerCase()
    const lines = [], states = []
    // Base first, as the landing (Robinhood Chain is hidden there); Robinhood only when the address is listed there.
    const chains = ['base']
    for (let i = 0; i < chains.length; i++) {
      const chain = chains[i]
      let b = null
      try { b = await api(`/verify?chain=${chain}&address=${address}`) } catch (_) { /* unavailable */ }
      const v = verdictLine(chain, b)
      states.push(v.state); lines.push(v.text)
      if (b && b.listed_on_other_chain && b.listed_on_other_chain.chain === 'robinhood' && !chains.includes('robinhood')) chains.push('robinhood')
    }
    const listedOn = chains[states.indexOf('listed')]
    if (listedOn) {
      try {
        const p = await api(`/api/passport?chain=${listedOn}&address=${address}`)
        const l = p && p.latest
        const gap = l ? pct(l.premium) : null
        if (gap) lines[states.indexOf('listed')] += `\nOn-chain vs issuer price: <b>${esc(gap)}</b>, read ${esc(ago(l.age_s) || 'recently')}`
      } catch (_) { /* the verdict stands without the price */ }
    }
    const state = ['listed', 'impostor', 'delisted'].find((x) => states.includes(x)) || (states.every((x) => x === 'unavailable') ? 'unavailable' : 'not_listed')
    return [`${MARK[state]}  <b>${HEAD[state]}</b>`, code(address), '', lines.join('\n\n'), '', linksFor(listedOn || 'base', address), NOT_ADVICE].join('\n')
  }
  if (!TICKER_RE.test(q)) return 'Send a contract address (0x followed by 40 hex characters) or a ticker.'
  let r
  try { r = await api(`/api/find?q=${encodeURIComponent(q)}`) } catch (_) { return 'Proof of Stock: UNAVAILABLE, the issuer lists could not be searched just now.' }
  // The query is never echoed: it came from the chat.
  const all = (r && Array.isArray(r.matches) ? r.matches : []).filter((x) => x && ADDRESS_RE.test(x.address || '') && CHAIN_ISSUER[x.chain])
  // Every chain the issuers list it on (owner, 20.12: Robinhood Chain too), Base first, then Robinhood Chain.
  const m = [...all.filter((x) => x.chain === 'base'), ...all.filter((x) => x.chain !== 'base')].slice(0, 6)
  if (!m.length) {
    // The nearest issuer-listed tickers by spelling, from the issuers' lists only; the query itself is still not echoed.
    const near = [...new Set((r && Array.isArray(r.did_you_mean) ? r.did_you_mean : []).map((x) => x && sym(x.symbol)).filter(Boolean))].slice(0, 3)
    return 'No issuer-listed token matches that.' + (near.length ? ` Did you mean ${near.map((s) => `<b>${esc(s)}</b>`).join(' or ')}? Send the ticker to see it.` : '') + ' A token by that name elsewhere is not the issuer\'s.'
  }
  const blocks = m.map((x) => {
    const company = companyOf(x.name)
    return [`<b>${esc(sym(x.symbol) || '?')}</b>${company ? `  ·  ${esc(company)}` : ''}`, `${CHAIN_NAME[x.chain]}  ·  ${ISSUER[x.issuer] || CHAIN_ISSUER[x.chain]}`, code(x.address), linksFor(x.chain, x.address)].join('\n')
  })
  return [`<b>${r.match === 'exact' ? 'Issuer-listed contracts' : 'Closest matches on the issuer lists'}</b>`, '', blocks.join('\n\n'), '',
    'Only these exact addresses are the issuer\'s. Tap one to copy it, or send it here for a full check.'].join('\n')
}

/**
 * The alert posts for newly opened look-alike cases, oldest first, each once. `seen` is the set of keys already posted;
 * on the first pass (`seen` empty and `prime`) everything is marked seen and nothing is posted, so a restart never
 * floods the channel. Only issuer-side words: the symbol imitated and the issuer's own address.
 */
export function alertsFrom (events, seen, { prime = false } = {}) {
  const out = []
  for (const e of (Array.isArray(events) ? events : []).filter((x) => x && x.event === 'opened' && ADDRESS_RE.test(x.address || '')).sort((a, b) => String(a.at).localeCompare(String(b.at)))) {
    const key = `${e.address.toLowerCase()}@${e.at}`
    if (seen.has(key)) continue
    seen.add(key)
    if (prime || e.source === 'backfilled') continue
    const target = sym(e.imitates_symbol)
    out.push([`⛔  <b>New look-alike on Base</b>${target ? `, imitates <b>${esc(target)}</b>` : ''}`, code(e.address), 'Not on Coinbase\'s list.',
      ...(ADDRESS_RE.test(e.listed_address || '') ? [`Coinbase's own${target ? ` ${esc(target)}` : ''}:`, code(e.listed_address)] : []),
      linksFor('base', e.address)].join('\n'))
  }
  return out
}

/** Per-chat pacing: at most `perMin` checks in any 60 s. */
export function pacer (perMin = CHAT_PER_MIN, now = () => Date.now()) {
  const seen = new Map()
  return (chat) => {
    const t = now(), xs = (seen.get(chat) || []).filter((x) => t - x < 60e3)
    if (xs.length >= perMin) { seen.set(chat, xs); return false }
    xs.push(t); seen.set(chat, xs)
    if (seen.size > 5000) for (const [k, v] of seen) if (!v.some((x) => t - x < 60e3)) seen.delete(k)
    return true
  }
}

/**
 * The bot: a Telegram long-polling loop and the alert pass, with injectable fetch and clock for the tests.
 * @param {object} o
 * @param {string} o.token
 * @param {string} [o.apiBase]
 * @param {string | null} [o.alertChat]
 * @param {(url: string, init?: any) => Promise<any>} [o.fetchImpl]
 * @param {() => number} [o.now]
 * @param {(m: string) => void} [o.log]
 * @param {string | null} [o.stateFile]
 * @param {string | null} [o.usageDir]
 * @param {string | null} [o.usageSummary]
 * @param {import('./wallet-watch.mjs').WatchOptions | null} [o.watch]  the wallet watch's options; null leaves it off
 */
export function createBot ({ token, apiBase = 'http://127.0.0.1:3005/stocks', alertChat = null, fetchImpl = fetch, now = () => Date.now(), log = (m) => console.log(m), stateFile = null, usageDir = null, usageSummary = null, watch: watchOpts = null }) {
  const tg = async (method, body) => {
    const r = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(method === 'getUpdates' ? 40_000 : 15_000) })
    const j = await r.json().catch(() => null)
    if (!j || j.ok !== true) {
      // Telegram's 429 says how long to wait: kept on the error, so the wallet watch can hold its sends that long.
      const e = new Error(`${method}: ${j && j.description ? String(j.description).slice(0, 120) : r.status}`)
      const ra = j && j.parameters && Number(j.parameters.retry_after)
      if (Number.isFinite(ra) && ra > 0) e.retry_after = ra
      // Telegram's own code (else the HTTP status): the watch holds a 429 or a 5xx, and skips a 4xx that would fail again.
      const code = Number(j && j.error_code) || Number(r.status) || 0
      if (code) e.status = code
      throw e
    }
    return j.result
  }
  const api = async (p) => {
    const r = await fetchImpl(apiBase + p, { headers: { accept: 'application/json', 'user-agent': 'proofofstock-tg-bot/1' }, signal: AbortSignal.timeout(15_000) })
    // Anything but 200 is no answer: a 402 (the free minute spent, passes on) or a 503 read as data once made the
    // ticker search say a real ticker did not exist, and an alert pass prime itself on nothing (outside review, 24.11).
    if (r.status !== 200) throw new Error(r.status === 429 ? 'busy' : `HTTP ${r.status}`)
    return r.json()
  }
  // The wallet watch's two routes on stp-web (apps/stocks-web.mjs routeWatch): this process only, over the loopback.
  const watchScan = async (wallet, chain) => {
    const r = await fetchImpl(apiBase + WATCH_PATH + '/scan', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'proofofstock-tg-bot/1' }, body: JSON.stringify({ wallet, chain }), signal: AbortSignal.timeout(60_000) })
    return { status: r.status, body: await r.json().catch(() => null) }
  }
  const watchSignals = async ({ cursor, types, limit }) => {
    const q = new URLSearchParams({ ...(cursor ? { cursor } : {}), types, limit: String(limit) })
    const r = await fetchImpl(apiBase + WATCH_PATH + '/signals?' + q, { headers: { accept: 'application/json', 'user-agent': 'proofofstock-tg-bot/1' }, signal: AbortSignal.timeout(15_000) })
    if (r.status !== 200) throw new Error(`HTTP ${r.status}`)
    return r.json()
  }
  // A chat that blocked the bot, left, or is gone: its watch is deleted (wallet-watch.mjs). Telegram says so in words.
  // ⚠ ONLY THIS MESSAGE'S FAULT IS PERMANENT (outside review of #726). A 400 (a bad entity, a message too long) or a 403
  //   the words above miss would fail again: skipped by the watch. Anything else is passed on as it is and the watch
  //   holds its sends and tries again: a retry_after on any code, a 429, a 5xx, a timeout, and a 401, 404, 408 or 409,
  //   which say the token, the path or the line is wrong for now (a rotated token), not this alert.
  const watchSend = async (chat, text) => {
    try { await tg('sendMessage', { chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true }) } catch (e) {
      if (/Forbidden|chat not found|user is deactivated/i.test(String(e && e.message))) { const b = new Error('blocked'); b.blocked = true; throw b }
      const status = Number(e && e.status)
      if (e && e.retry_after) throw e
      if (status === 400 || status === 403) { const b = new Error('refused'); b.permanent = true; throw b }
      throw e
    }
  }
  // A watch that cannot start (no directory, a key it cannot read) leaves the bot answering, the watch off, said once.
  let watch
  try { watch = createWatch({ ...(watchOpts || {}), enabled: Boolean(watchOpts && watchOpts.enabled), scan: watchScan, signals: watchSignals, send: watchSend, now, log }) } catch (e) {
    log('[tg-bot] ALERT wallet watch not started: ' + (e && e.code ? e.code : 'its settings are incomplete'))
    // ⚠ OFF, NOT FORGOTTEN (outside review of #726). The fallback keeps the store's directory, without the key that
    //   would not load: idle chats are still deleted after 90 days, as docs/legal.md promises, and nothing else runs.
    try { watch = createWatch({ enabled: false, dir: (watchOpts && watchOpts.dir) || null, keyDir: null, now, log }) } catch (_) { watch = createWatch({ enabled: false }) }
  }
  const allow = pacer(CHAT_PER_MIN, now)
  let offset = 0
  const seen = new Set()
  let primed = false
  const usage = usageDir ? createUsage({ dir: usageDir, summaryFile: usageSummary, now, log }) : null
  if (stateFile) { try { for (const k of JSON.parse(fs.readFileSync(stateFile, 'utf8')).seen || []) seen.add(k); primed = seen.size > 0 } catch (_) { /* first run */ } }
  const save = () => { if (stateFile) { try { fs.writeFileSync(stateFile, JSON.stringify({ seen: [...seen].slice(-2000) })) } catch (e) { log(`[tg-bot] state not saved: ${e.message}`) } } }

  async function answerOnce (timeoutS = 30) {
    const updates = await tg('getUpdates', { offset, timeout: timeoutS, allowed_updates: ['message'] })
    for (const u of updates || []) {
      offset = Math.max(offset, u.update_id + 1)
      const m = u.message
      if (!m || !m.chat || typeof m.text !== 'string') continue
      const allowed = allow(m.chat.id)
      // Counted as a kind and a hashed chat only; the text and the id go no further (tg-bot-usage.mjs).
      if (usage) usage.record(m.chat.id, allowed ? kindOf(m.text, { addressRe: ADDRESS_RE }) : 'paced')
      let text
      if (!allowed) text = 'Too many checks from this chat; try again in a minute.'
      else if (isWatchCommand(m.text)) text = await watch.command(m.chat.id, m.text, { privateChat: m.chat.type === 'private' })
      else {
        text = await replyFor(m.text, { api })
        if (watch.enabled && text === HELP) text = HELP + '\n\n' + WATCH_HELP
      }
      try { await tg('sendMessage', { chat_id: m.chat.id, text, parse_mode: 'HTML', disable_web_page_preview: true }) } catch (e) { log(`[tg-bot] send failed: ${e.message}`) }
    }
    if (usage) usage.save()
    return (updates || []).length
  }

  async function alertOnce () {
    if (!alertChat) return 0
    let c
    try { c = await api('/api/history/cases?chain=base&event=opened&limit=50') } catch (e) { log(`[tg-bot] cases unavailable: ${e.message}`); return 0 }
    const posts = alertsFrom(c && c.events, seen, { prime: !primed })
    primed = true
    for (const text of posts) { try { await tg('sendMessage', { chat_id: alertChat, text, parse_mode: 'HTML', disable_web_page_preview: true }) } catch (e) { log(`[tg-bot] alert failed: ${e.message}`) } }
    save()
    return posts.length
  }

  return { answerOnce, alertOnce, watch, watchTick: () => watch.tick(), replyFor: (t) => replyFor(t, { api }) }
}

async function main () {
  const token = loadToken()
  if (!token) { console.log('[tg-bot] no token file; nothing to do'); return }
  const env = process.env
  // The wallet watch: its store in STP_WATCH_DIR, its keys in the bot's own state directory, apart from the store.
  const watch = { enabled: watchOn(env), dir: env.STP_WATCH_DIR || null, keyDir: env.STP_TG_STATE ? path.dirname(env.STP_TG_STATE) : null, caps: capsOf(env), ownerChat: env.STP_TG_OWNER_CHAT || null }
  const bot = createBot({ token, apiBase: env.STP_BOT_API || 'http://127.0.0.1:3005/stocks', alertChat: env.STP_TG_ALERT_CHAT || null, stateFile: env.STP_TG_STATE || null, usageDir: env.STP_TG_STATE ? path.dirname(env.STP_TG_STATE) : null, usageSummary: env.STP_TG_USAGE_SUMMARY || null, watch })
  console.log(`[tg-bot] wallet watch ${watch.enabled ? 'on' : 'off'}`)
  if (process.argv.includes('--once')) { await bot.answerOnce(0); await bot.alertOnce(); await bot.watchTick(); return }
  let nextAlert = 0
  for (;;) {
    try { await bot.answerOnce(25) } catch (e) { console.log(`[tg-bot] poll failed: ${String(e.message).slice(0, 120)}`); await new Promise((r) => setTimeout(r, 5000)) }
    if (Date.now() >= nextAlert) { await bot.alertOnce(); nextAlert = Date.now() + ALERT_EVERY_MS }
    await bot.watchTick()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.log(`[tg-bot] stopped: ${String(e && e.message || e).slice(0, 160)}`); process.exitCode = 1 })
