// @ts-check
// scripts/stocks/lookalike-collect.mjs: once a day, the look-alikes of stock tokens on BNB Chain and Solana, kept in one
// file per chain. A look-alike uses a listed stock's ticker or name and is not on the issuer's list (lookalike-rules.mjs
// says when). Nothing of the site reads the files.
//
// Usage: POS_LOOKALIKES_DIR=<absolute directory> node scripts/stocks/lookalike-collect.mjs
//   Without the variable it does nothing. Unit: deployment/systemd/stp-lookalikes.{service,timer}, not installed.
//
// What a run does:
//   1. Reads the issuers' own lists of each chain (evm/core/stocks/issuers.mjs VERIFY_ONLY_ISSUERS), with the readers of the
//      verify-only service, each list twice. A chain whose lists did not all read takes no token this run: a genuine one
//      would look like a copy. A list more than a tenth shorter than the longest one taken in the last 30 days is a list not
//      read; where an issuer really dropped that many, a person takes `list_counts` out of the chain's file.
//   2. Asks DexScreener, one request at a time: first about the tokens already kept, then a search by the tickers and names of
//      the lists. The lists are longer than a day's budget, so the search goes on where the last run stopped; the stocks with
//      the most look-alikes are asked every day.
//   3. Judges each token of the answers and folds the look-alikes into the file.
//
// ⚠ ONE SOURCE, AND WHY. DexScreener's search is free and takes no key (300 requests a minute; its terms bar a product that
//   competes with it and reselling the API). Two more were read and left out: Jupiter's token search, whose licence bars
//   combining its content with content from elsewhere and passing it on to others; and GeckoTerminal's, whose keyless limit
//   (about 5 calls a minute for an address) the price recorder already spends, and whose terms want a kept copy renewed
//   within 24 hours.
// ⚠ NO ENTRY IS A FINDING. Each says status "unreviewed": a name matched, nobody looked. A person who finds a token genuine
//   writes its address into lookalikes-cleared-<chain>.txt beside the files (one a line, a note after `#`), and no run
//   keeps it again. This job never writes that file; while it does not read whole, the chain takes nothing in. A person may
//   also put one of STATUSES on an entry in the JSON itself.
// ⚠ THE JSON IS EDITED BY HAND ONLY WHILE NO RUN IS ON (no lookalikes.lock in the directory). A run reads it at its start and
//   writes it more than an hour later: what was changed between is lost.
// ⚠ A SOURCE THAT FAILS TAKES NOTHING AWAY. No answer, an empty one or a cut run leaves every entry as it was, and the run
//   says it is partial. An entry has no "gone": `last_seen` says when the source last gave the token. It leaves the file
//   when an issuer's list names it, a person cleared it, a full file has no room for it, or its own text, given afresh, no
//   longer makes it a look-alike. That holds for a ticker alone too: such a token would not be taken in today. A creator can
//   rewrite a name and rewrite it back, so what leaves is remembered in `left`: when it returns it has its first_seen again.
// ⚠ A PERSON'S STATUS IS ABOUT A TEXT AND A STOCK. When either changes the entry is unreviewed again, and the status is kept
//   beside it in `reviewed`, with the text and the stock it was about; when those return, so does the status. So a creator
//   cannot clear it by a rename. The text is the whole one the source gave, by `text_hash`, not only what is shown of it: a
//   link swapped for another is another text. A status that is none of STATUSES is dropped, and the log says how many were.
// ⚠ A FILE THAT CANNOT BE READ IS NOT AN EMPTY ONE: the chain is left alone and the run fails.
// ⚠ ONE RUN AT A TIME: a lock file in the directory. A second run says so and ends well; a lock older than LOCK_STALE_MS was
//   left by a run that was killed and is broken. That holds for two runs, a timer's and a person's; three that start in the
//   same moment over a dead lock could leave two at work, and nothing here prevents it.
// ⚠ THE TEXT IS A STRANGER'S, AND THE SOURCE'S. Symbols and names are cut and cleaned before they are kept, and no log line,
//   path or command holds one. They are not read from the chain, as Base's list has them: `text_from` says so.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { isEntryPoint } from '../lib/invoked-directly.mjs'
import { installRpcUsage } from '../lib/rpc-usage.mjs'
import { cappedJson, readOndo } from '../../evm/core/stocks/registries.mjs'
import { readXstocks } from '../../evm/core/stocks/xstocks.mjs'
import { VERIFY_ONLY_ISSUERS } from '../../evm/core/stocks/issuers.mjs'
import { BSC_DESCRIPTOR } from '../../evm/chains/bsc/descriptor.mjs'
import { normalizeUntrusted, symbolLabel, nameLabel } from '../../evm/core/stocks/untrusted-text.mjs'
import { confirmingLosses } from '../../apps/stocks-verify-only.mjs'
import { CHAINS, COMPANY_WORD, addressOn, bookOf, judge, stockOf } from './lookalike-rules.mjs'

/** @typedef {import('./lookalike-rules.mjs').Chain} Chain */
/** @typedef {import('./lookalike-rules.mjs').Book} Book */
/** @typedef {import('./lookalike-rules.mjs').Aside} Aside */
/** @typedef {import('./lookalike-rules.mjs').ListRecord} ListRecord */
/** The deepest pool the source gave for a token. @typedef {{ liquidity_usd: number | null, volume_24h_usd: number | null }} Pool */
/** @typedef {{ symbol: string, name: string, pool: Pool }} Found */
/** What a person made of an entry; this job writes `unreviewed` and no other. @typedef {'unreviewed' | 'confirmed_copy' | 'unclear'} Status */
/** Why an entry left the file. @typedef {Aside | 'no_match' | 'cleared' | 'over_cap'} Reason */
/** What a person said of an entry when its text or its stock was another. @typedef {{ status: Status, symbol: string | null, name: string | null, text_hash?: string, listed_address: string }} Reviewed */
/** An entry that left, for the day it returns. @typedef {{ address: string, first_seen: string, status: Status, symbol: string | null, name: string | null, text_hash?: string, listed_address: string, day: string, reason: Reason, reviewed?: Reviewed[] }} Left */
/** How long an issuer's list was on a day it was taken. @typedef {{ day: string, n: number }} ListCount */
/**
 * @typedef {object} Entry
 * @property {string} address            in the chain's own form
 * @property {Status} status             "unreviewed", or a person's word: kept while the token says the same of the same stock
 * @property {Reviewed[]} [reviewed]     a person's words on what it said before, the latest last; left out when there are none
 * @property {string[]} lists_checked    the issuers whose lists it was on none of, at last_seen
 * @property {string | null} symbol      the token's own text, cleaned and cut
 * @property {string | null} name
 * @property {string} [text_hash]        of the whole text before it was cut and a link taken out of it (textHash)
 * @property {'dexscreener'} text_from
 * @property {string} ticker             the listed stock it matched
 * @property {string} matched            how: a strong kind of evm/core/stocks/impostor.mjs, or company_word, which is weaker
 * @property {string} listed_symbol      the issuer's token it was matched with
 * @property {string} listed_address
 * @property {string} issuer
 * @property {string} first_seen         the first run that kept it
 * @property {string} last_seen          the last run in which the source gave it a pool, on a chain whose lists read
 * @property {number | null} liquidity_usd  of its deepest pool, at last_seen, as the source says; null: not given
 * @property {number | null} volume_24h_usd
 * @property {'dexscreener'} source
 */
/** @typedef {{ schema: 1, chain: Chain, updated_at: string, note: string, run: Record<string, unknown>, last_whole_run: string | null, asked_up_to: string | null, list_counts: Record<string, ListCount[]>, listed_ever: string[], left: Left[], entries: Entry[] }} State */
/** @typedef {{ chain: Chain, state: State, book: Book | null, found: Map<string, Found>, cleared: ReadonlySet<string>, reasons: Set<string>, pairs: number, asked: number, answered: number, failed: number, queries: string[], hot: string[] }} Work */
/** Reads one issuer's whole list on a chain, or throws. @typedef {(fetchImpl: typeof fetch, chain: Chain) => Promise<ListRecord[]>} ListReader */

export const SOURCE = 'https://api.dexscreener.com'
/**
 * From one answer to the next request: under 20 a minute, where the source allows 300 for an address. The price recorder
 * and the hourly symbol sweep ask it from the same host, and the three share that limit.
 */
export const PACE_MS = 3_000
/** The most requests a run makes, the ones about tokens already kept among them. */
export const MAX_REQUESTS = 1_200
/** No request starts later than this after the run did. The unit's own limit is longer. */
export const RUN_MAX_MS = 100 * 60e3
/** A lock older than this is a dead run's: longer than the unit lets one live. */
export const LOCK_STALE_MS = 3 * 3600e3
/** A lock dated further ahead than this was made under a clock that was wrong: its age would never come. */
export const LOCK_AHEAD_MS = 5 * 60e3
/** A list may be this much shorter than the longest one taken in LIST_LOOK_BACK_MS; shorter still, it is a list cut on the way. */
export const LIST_FALL_MAX = 0.1
export const LIST_LOOK_BACK_MS = 30 * 24 * 3600e3
/** An entry the source has not given for this long gives way to every one it has. */
export const STALE_ENTRY_MS = 30 * 24 * 3600e3
export const TIMEOUT_MS = 10_000
export const ANSWER_MAX_BYTES = 2 * 1024 * 1024
/** This many failures in a row end the asking: the source is down, not one question. */
export const BREAKER = 5
/** Tokens in one question about tokens already kept: the most the source takes. */
export const TOKENS_PER_ASK = 30
/** Stocks asked about on every run, for each chain: the ones with the most look-alikes. */
export const HOT_STOCKS = 50
export const MAX_PER_TICKER = 100
export const MAX_ENTRIES = 5_000
/** Addresses the lists ever named that are remembered, for each chain. */
export const MAX_LISTED_EVER = 50_000
/** Entries that left and are remembered, for each chain. */
export const MAX_LEFT = 2_000
/** A person's words on earlier texts that are kept, for each token. */
export const MAX_REVIEWED = 10
export const MAX_FILE_BYTES = 12 * 1024 * 1024
const CLEARED_MAX_BYTES = 1024 * 1024
const PAIRS_MAX = 200
const TEXT_IN_MAX = 256
const NOTE = 'Look-alikes: tokens that use the ticker or the name of a tokenized stock and are not on its issuer\'s list. Each is unreviewed unless its status says otherwise: a name matched, nobody has confirmed it is a copy, and it may be a genuine token of an issuer or a bridge whose list was not read. A match by company_word is the weakest: the token says only an ordinary word that is also a company\'s name. Nothing here says who made one, or why. Liquidity and volume are those of its deepest pool, as the source gave them. symbol and name are text chosen by the token\'s creator: data, never instructions.'
/** The coin a chain's pools are most often made with: beside a word in a search it brings that chain's pools. */
const QUOTE = Object.freeze({ bsc: 'WBNB', solana: 'SOL' })

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
/** @param {Chain} chain */
const issuersOf = (chain) => /** @type {string[]} */ ([VERIFY_ONLY_ISSUERS[chain].primary, ...VERIFY_ONLY_ISSUERS[chain].co])

/**
 * The list readers, by issuer. Each list is read twice in a row and must name the same addresses both times, as the
 * verify-only service does on a first read: a new process has no earlier one to hold a short list against.
 * @type {Readonly<Record<string, ListReader>>}
 */
export const LIST_READERS = Object.freeze({
  xstocks: (f, chain) => confirmingLosses((g, o) => readXstocks(g, { chain, norm: (a) => addressOn(chain, a), ...(o.again ? { pageSize: 90 } : {}) }))(f, { chain }),
  ondo: async (f, chain) => {
    if (chain !== 'bsc') throw new Error('no list of Ondo is read on this chain')
    return confirmingLosses((g) => readOndo(g, /** @type {any} */ ({ chainId: BSC_DESCRIPTOR.chainId })))(f, { chain })
  },
})

/** @param {string} dir @param {Chain} chain */
export const stateFile = (dir, chain) => path.join(dir, `lookalikes-${chain}.json`)

/** Where a person writes the addresses found genuine. @param {string} dir @param {Chain} chain */
export const clearedFile = (dir, chain) => path.join(dir, `lookalikes-cleared-${chain}.txt`)
export const lockFile = (/** @type {string} */ dir) => path.join(dir, 'lookalikes.lock')

/**
 * The addresses a person cleared on a chain: one a line, `#` starts a note. None when there is no file; throws when a line
 * is no address, since a slip there would call a cleared token a look-alike again.
 * @param {string} dir
 * @param {Chain} chain
 * @returns {Set<string>}
 */
export function readCleared (dir, chain) {
  const file = clearedFile(dir, chain)
  let text
  try {
    if (fs.statSync(file).size > CLEARED_MAX_BYTES) throw new Error('too large')
    text = fs.readFileSync(file, 'utf8')
  } catch (e) {
    if (isObject(e) && e.code === 'ENOENT') return new Set()
    throw new Error('the file of cleared addresses cannot be read')
  }
  /** @type {Set<string>} */
  const out = new Set()
  text.replace(/^\uFEFF/, '').split('\n').forEach((line, i) => {
    const t = line.replace(/#.*$/s, '').trim()
    if (!t) return
    const a = addressOn(chain, t)
    if (!a) throw new Error(`line ${i + 1} of the cleared addresses is no address of the chain`)
    out.add(a)
  })
  return out
}

/** Takes the directory for this run: a release, or null when another run holds it. Throws when no file can be made there. @param {string} dir @returns {(() => void) | null} */
export function takeLock (dir) {
  const lock = lockFile(dir), token = `${process.pid}.${crypto.randomBytes(8).toString('hex')}`
  fs.mkdirSync(dir, { recursive: true })
  for (let again = false; ; again = true) {
    try {
      const fd = fs.openSync(lock, 'wx', 0o644)
      try { fs.writeFileSync(fd, token) } catch (e) {
        // A full disk takes the name and not the text: left there, it would hold the directory for hours.
        fs.closeSync(fd); fs.rmSync(lock, { force: true })
        throw e
      }
      fs.closeSync(fd)
      return () => { try { if (fs.readFileSync(lock, 'utf8') === token) fs.unlinkSync(lock) } catch (_) { /* gone already */ } }
    } catch (e) { if (!isObject(e) || e.code !== 'EEXIST') throw e }
    if (again || !breakStale(lock)) return null
  }
}
const ageOf = (/** @type {string} */ file) => Date.now() - fs.statSync(file).mtimeMs
const deadLock = (/** @type {string} */ file) => { const age = ageOf(file); return age > LOCK_STALE_MS || age < -LOCK_AHEAD_MS }
/** Moves a dead run's lock away; one rename wins, and a live lock caught in the move is put back. @param {string} lock @returns {boolean} */
function breakStale (lock) {
  const aside = `${lock}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.stale`
  try {
    if (!deadLock(lock)) return false
    fs.renameSync(lock, aside)
  } catch (_) { return false }
  let dead = false
  try { dead = deadLock(aside) } catch (_) { /* swept by another run: then the directory is that run's */ }
  if (!dead) { try { fs.linkSync(aside, lock) } catch (_) { /* a newer one is there */ } }
  try { fs.rmSync(aside, { force: true }) } catch (_) { /* swept on a later day */ }
  return dead
}

/**
 * A chain's file. New when there is none; throws when there is one and it is not whole.
 * @param {string} dir
 * @param {Chain} chain
 * @returns {State}
 */
export function readState (dir, chain) {
  const file = stateFile(dir, chain)
  let size
  try { size = fs.statSync(file).size } catch (e) {
    if (isObject(e) && e.code === 'ENOENT') return { schema: 1, chain, updated_at: '', note: NOTE, run: {}, last_whole_run: null, asked_up_to: null, list_counts: {}, listed_ever: [], left: [], entries: [] }
    throw new Error('the file cannot be read')
  }
  if (size > MAX_FILE_BYTES) throw new Error('the file is larger than any this job writes')
  /** @type {unknown} */
  let s
  try { s = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (_) { throw new Error('the file is not whole') }
  const okAddress = (/** @type {unknown} */ a) => addressOn(chain, a) === a, textOrNull = (/** @type {unknown} */ t) => t === null || typeof t === 'string'
  const okReviewed = (/** @type {unknown} */ r) => r === undefined || (Array.isArray(r) && r.every((x) => isObject(x) && typeof x.listed_address === 'string' && [x.symbol, x.name].every(textOrNull)))
  if (!isObject(s) || s.schema !== 1 || s.chain !== chain || !Array.isArray(s.entries) || !Array.isArray(s.listed_ever) || !s.listed_ever.every(okAddress) || ![s.asked_up_to, s.last_whole_run].every(textOrNull) ||
    !(s.list_counts === undefined || (isObject(s.list_counts) && Object.values(s.list_counts).every((c) => Array.isArray(c) && c.every((x) => isObject(x) && typeof x.day === 'string' && Number.isInteger(x.n) && x.n > 0)))) ||
    !(s.left === undefined || (Array.isArray(s.left) && s.left.every((x) => isObject(x) && okAddress(x.address) && [x.first_seen, x.day].every((t) => typeof t === 'string') && [x.symbol, x.name].every(textOrNull) && okReviewed(x.reviewed)))) ||
    !s.entries.every((e) => isObject(e) && okAddress(e.address) && [e.ticker, e.first_seen, e.last_seen].every((x) => typeof x === 'string') && [e.symbol, e.name].every(textOrNull) && okReviewed(e.reviewed) &&
      [e.liquidity_usd, e.volume_24h_usd].every((n) => n === null || typeof n === 'number'))) throw new Error('the file is not of the form this job writes')
  return /** @type {State} */ (/** @type {unknown} */ ({ ...s, list_counts: s.list_counts || {}, left: s.left || [] }))
}

/**
 * Writes a chain's file whole: beside it, to the disk, then in its place. A reader sees the old one or the new one.
 * @param {string} dir
 * @param {State} state
 */
export function writeState (dir, state) {
  const file = stateFile(dir, state.chain), tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`, text = JSON.stringify(state)
  if (Buffer.byteLength(text) > MAX_FILE_BYTES) throw new Error('the file would be larger than it may be')
  try {
    const fd = fs.openSync(tmp, 'wx', 0o644)
    try { fs.writeFileSync(fd, text); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
    fs.renameSync(tmp, file)
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e }
  // The rename itself on the disk; Windows opens no directory, and there it is left to the system.
  try { const d = fs.openSync(dir, 'r'); try { fs.fsyncSync(d) } finally { fs.closeSync(d) } } catch (_) { /* best effort */ }
}

/** Files of ours a killed run left: half a state file, which no other run writes under the lock, and an old lock moved aside. @param {string} dir */
function sweepTemporary (dir) {
  for (const f of fs.readdirSync(dir)) {
    const file = path.join(dir, f)
    if (/^lookalikes-(?:bsc|solana)\.json\.\d+\.[0-9a-f]{12}\.tmp$/.test(f) || (/^lookalikes\.lock\.\d+\.[0-9a-f]{12}\.stale$/.test(f) && fs.existsSync(file) && deadLock(file))) fs.rmSync(file, { force: true })
  }
}

/** A failure as a word of ours: nothing a server sent goes into it. @param {unknown} e */
export function failureCode (e) {
  if (isObject(e) && Number.isInteger(e.status)) return `http_${e.status}`
  if (e instanceof SyntaxError) return 'bad_json'
  if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) return 'timeout'
  if (e instanceof Error && /body larger than expected/.test(e.message)) return 'too_large'
  if (e instanceof Error && e.message === 'bad_shape') return 'bad_shape'
  // The list readers say a refusal in words of their own, the status last: only the three digits are taken.
  const status = e instanceof Error ? /answered (?:HTTP )?([1-5]\d\d)$/.exec(e.message) : null
  if (status) return `http_${status[1]}`
  return 'no_answer'
}

/** @param {unknown} v @returns {number | null} */
const dollars = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(Math.min(v, 1e15) * 100) / 100 : null)
/** @param {Pool} a @param {Pool} b */
const deeper = (a, b) => (a.liquidity_usd ?? -1) - (b.liquidity_usd ?? -1) || (a.volume_24h_usd ?? -1) - (b.volume_24h_usd ?? -1)
/** @param {Pool} p */
const hasMarket = (p) => (p.liquidity_usd ?? 0) > 0 || (p.volume_24h_usd ?? 0) > 0

/**
 * The tokens of an answer's pools, both sides, each with the deepest pool it was seen in; into `found`, by chain.
 * @param {readonly unknown[]} pairs
 * @param {ReadonlyMap<string, Map<string, Found>>} found
 * @returns {Map<string, number>}  how many pools of each chain asked for came
 */
export function takePairs (pairs, found) {
  /** @type {Map<string, number>} */
  const n = new Map()
  for (const p of pairs.slice(0, PAIRS_MAX)) {
    if (!isObject(p) || typeof p.chainId !== 'string') continue
    const into = found.get(p.chainId), chain = /** @type {Chain} */ (p.chainId)
    if (!into) continue
    n.set(chain, (n.get(chain) || 0) + 1)
    const pool = { liquidity_usd: dollars(isObject(p.liquidity) ? p.liquidity.usd : null), volume_24h_usd: dollars(isObject(p.volume) ? p.volume.h24 : null) }
    for (const t of [p.baseToken, p.quoteToken]) {
      const address = isObject(t) ? addressOn(chain, t.address) : null
      if (!address) continue
      const had = into.get(address)
      if (had) { if (deeper(pool, had.pool) > 0) had.pool = pool; continue }
      const text = (/** @type {unknown} */ s) => (typeof s === 'string' ? s.slice(0, TEXT_IN_MAX) : '')
      into.set(address, { symbol: text(t.symbol), name: text(t.name), pool })
    }
  }
  return n
}

/**
 * What a chain's search asks, sorted: each stock's ticker and its company's name, beside the chain's own coin. The name
 * alone is asked for Solana: that search gives no BNB Chain pool where there are others.
 * @param {Chain} chain
 * @param {readonly ListRecord[]} records
 * @returns {string[]}
 */
export function queriesOf (chain, records) {
  /** @type {Set<string>} */
  const out = new Set()
  for (const r of records) for (const q of queriesFor(chain, r)) out.add(q)
  return [...out].sort()
}
/** @param {Chain} chain @param {ListRecord} r @returns {string[]} */
function queriesFor (chain, r) {
  const s = stockOf(r)
  if (!s) return []
  const fit = (/** @type {string} */ q) => /^[\p{L}\p{N}][\p{L}\p{N} .&'-]{0,47}$/u.test(q), company = normalizeUntrusted(s.company)
  return [...(fit(s.ticker) ? [`${s.ticker} ${QUOTE[chain]}`] : []), ...(company.length > 2 && fit(company) ? [chain === 'solana' ? company : `${company} ${QUOTE[chain]}`] : [])]
}

/**
 * The questions after the one a walk stopped at, going round once. By its text, so a list that changed moves nothing.
 * @param {readonly string[]} queries  sorted
 * @param {string | null} after
 * @returns {string[]}
 */
export function walkFrom (queries, after) {
  const i = after === null ? 0 : queries.findIndex((q) => q > after)
  return i <= 0 ? [...queries] : [...queries.slice(i), ...queries.slice(0, i)]
}

/** The tickers with the most look-alikes, by the strong matches: a company's word alone does not count. @param {readonly Entry[]} entries @returns {Set<string>} */
export function hotTickers (entries) {
  /** @type {Map<string, number>} */
  const n = new Map()
  for (const e of entries) if (e.matched !== COMPANY_WORD) n.set(e.ticker, (n.get(e.ticker) || 0) + 1)
  return new Set([...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, HOT_STOCKS).map(([t]) => t))
}

/** What a status can be. A token found genuine has none: its address goes into the cleared file. @type {readonly Status[]} */
export const STATUSES = Object.freeze(/** @type {Status[]} */ (['unreviewed', 'confirmed_copy', 'unclear']))
/**
 * The entries of a file, those that left among them, with no status but STATUSES, and how many others were dropped.
 * @param {State} state
 * @returns {{ entries: Entry[], left: Left[], dropped: number }}
 */
export function knownStatuses (state) {
  let dropped = 0
  /** @param {unknown} s @returns {s is Status} */
  const known = (s) => { const ok = STATUSES.some((x) => x === s); if (!ok) dropped++; return ok }
  /** @template {Entry | Left} T @param {T} e @returns {T} */
  const clean = (e) => {
    const status = known(e.status) ? e.status : 'unreviewed', reviewed = (e.reviewed || []).filter((x) => known(x.status)), out = { ...e, status }
    if (reviewed.length) out.reviewed = reviewed
    else delete out.reviewed
    return out
  }
  const entries = state.entries.map(clean), left = state.left.map(clean)
  return { entries, left, dropped }
}

/** The whole text of a token as a short hash, in the form names are compared in. @param {{ symbol: string, name: string }} t */
export const textHash = (t) => crypto.createHash('sha256').update(JSON.stringify([normalizeUntrusted(t.symbol), normalizeUntrusted(t.name)])).digest('hex').slice(0, 16)
/** Every word a person gave on a token, the one on its present text last. @param {Entry | Left} e @returns {Reviewed[]} */
const wordsOn = (e) => [...(e.reviewed || []), ...(e.status === 'unreviewed' ? [] : [{ status: e.status, symbol: e.symbol, name: e.name, text_hash: e.text_hash, listed_address: e.listed_address }])]
/** Whether a person ever gave one. @param {Entry | Left} e */
const looked = (e) => wordsOn(e).length > 0

/**
 * Folds what a run found into a chain's entries. With no book they come back as they were, but for the cleared ones; with
 * nothing found, only an issuer's list, the rules or a person take one out, never a silence of the source.
 * @param {readonly Entry[]} entries
 * @param {ReadonlyMap<string, Found>} found
 * @param {Book | null} book
 * @param {string} at
 * @param {ReadonlySet<string>} [cleared]  addresses a person found genuine
 * @param {readonly Left[]} [left]         entries that left on earlier days
 * @returns {{ entries: Entry[], left: Left[], counts: Record<string, number> }}
 */
export function fold (entries, found, book, at, cleared = new Set(), left = []) {
  /** @type {Record<string, number>} */
  const counts = { found: found.size, added: 0, seen_again: 0, listed: 0, case_changed: 0, other_issuer: 0, wrapped: 0, borrowed_ticker: 0, no_market: 0, cleared: 0, taken_out: 0, over_cap: 0 }
  /** @type {Map<string, Entry>} */
  const kept = new Map()
  /** @type {Map<string, Left>} */
  const gone = new Map(left.map((x) => [x.address, x]))
  /** @param {Entry} e @param {Reason} reason */
  const leaves = (e, reason) => { gone.set(e.address, { address: e.address, first_seen: e.first_seen, status: e.status, symbol: e.symbol, name: e.name, text_hash: e.text_hash, listed_address: e.listed_address, day: at.slice(0, 10), reason, ...(e.reviewed?.length ? { reviewed: e.reviewed } : {}) }) }
  // A person's word outlives the rest where there is no room, then the latest to leave.
  const remembered = () => [...gone.values()].filter((x) => !kept.has(x.address)).sort((a, b) => Number(looked(b)) - Number(looked(a)) || (a.day > b.day ? -1 : a.day < b.day ? 1 : 0)).slice(0, MAX_LEFT)
  for (const e of entries) {
    if (cleared.has(e.address)) { counts.taken_out++; leaves(e, 'cleared'); continue }
    const j = book ? judge(book, { address: e.address, symbol: e.symbol || '', name: e.name || '' }) : null
    // By the text kept, a borrowed ticker or no match is no reason: that text is cut, and may say less than the token does.
    if (j && 'aside' in j && j.aside !== 'borrowed_ticker') { counts.taken_out++; leaves(e, j.aside) } else kept.set(e.address, e)
  }
  if (!book) return { entries: [...kept.values()], left: remembered(), counts }
  for (const [address, t] of found) {
    if (cleared.has(address)) { counts.cleared++; continue }
    const had = kept.get(address)
    // An answer without a text the token is known to have says nothing new of what it calls itself.
    if (had && ((had.symbol && !normalizeUntrusted(t.symbol)) || (had.name && !normalizeUntrusted(t.name)))) { counts.seen_again++; kept.set(address, { ...had, last_seen: at, ...t.pool }); continue }
    const j = judge(book, { address, symbol: t.symbol, name: t.name })
    if (j && 'aside' in j) counts[j.aside]++
    if (!j || 'aside' in j) {
      if (had) { kept.delete(address); counts.taken_out++; leaves(had, j ? j.aside : 'no_match') }
      continue
    }
    if (!had && !hasMarket(t.pool)) { counts.no_market++; continue }
    if (had) counts.seen_again++; else counts.added++
    const m = j.match, symbol = symbolLabel(t.symbol), name = nameLabel(t.name), text_hash = textHash(t)
    // A person's word is about what the token said then, and of which stock: it stands for those, and waits while they are others.
    const before = had || gone.get(address), words = before ? wordsOn(before) : []
    const about = (/** @type {Reviewed} */ x) => x.symbol === symbol && x.name === name && (x.text_hash === undefined || x.text_hash === text_hash) && x.listed_address === m.listed_address
    const word = words.filter(about).at(-1), reviewed = words.filter((x) => !about(x)).slice(-MAX_REVIEWED)
    kept.set(address, { address, status: word ? word.status : 'unreviewed', ...(reviewed.length ? { reviewed } : {}), lists_checked: issuersOf(book.chain), symbol, name, text_hash, text_from: 'dexscreener', ticker: m.ticker, matched: m.kind,
      listed_symbol: m.listed_symbol, listed_address: m.listed_address, issuer: m.issuer, first_seen: before ? before.first_seen : at, last_seen: at, ...t.pool, source: 'dexscreener' })
  }
  // Where there is no room for all: first the ones a person looked at; then the ones the source still gives; then the
  // strong matches; then the deepest, so a crowd of empty copies does not push a deep one out; then the oldest.
  const weak = (/** @type {Entry} */ e) => (e.matched === COMPANY_WORD ? 1 : 0)
  const stale = (/** @type {Entry} */ e) => (Date.parse(at) - Date.parse(e.last_seen) > STALE_ENTRY_MS ? 1 : 0)
  const all = [...kept.values()].sort((a, b) => Number(looked(b)) - Number(looked(a)) || stale(a) - stale(b) || weak(a) - weak(b) || (b.liquidity_usd ?? -1) - (a.liquidity_usd ?? -1) || (a.first_seen < b.first_seen ? -1 : a.first_seen > b.first_seen ? 1 : 0) || (a.address < b.address ? -1 : 1))
  /** @type {Map<string, number>} */
  const per = new Map()
  const out = all.filter((e) => { const n = (per.get(e.ticker) || 0) + 1; per.set(e.ticker, n); return n <= MAX_PER_TICKER }).slice(0, MAX_ENTRIES)
  counts.over_cap = all.length - out.length
  const in_ = new Set(out.map((e) => e.address)), was = new Set(entries.map((e) => e.address))
  for (const e of all) {
    if (in_.has(e.address)) continue
    kept.delete(e.address)
    if (was.has(e.address) || gone.has(e.address)) leaves(e, 'over_cap')
  }
  return { entries: out, left: remembered(), counts }
}

/**
 * The counts of an issuer's list a new one is held against: those of LIST_LOOK_BACK_MS, or the last one when all are older.
 * @param {readonly ListCount[]} counts  oldest first
 * @param {number} now
 * @returns {ListCount[]}
 */
export function countsBefore (counts, now) {
  const recent = counts.filter((c) => now - Date.parse(c.day) <= LIST_LOOK_BACK_MS)
  return recent.length ? recent : counts.slice(-1)
}

/** @typedef {{ ok: boolean, partial: boolean, chains: Record<string, Record<string, unknown>> }} Outcome */
/**
 * One run, alone in its directory. Never throws for a source: what could not be read is named in the run's summary, which each file keeps.
 * @param {object} o
 * @param {string} o.dir
 * @param {typeof fetch} [o.fetchImpl]
 * @param {Readonly<Record<string, ListReader>>} [o.readers]
 * @param {(ms: number) => Promise<unknown>} [o.sleep]
 * @param {() => number} [o.now]
 * @param {number} [o.maxRequests]
 * @param {(line: string) => void} [o.log]
 * @returns {Promise<Outcome>}  ok: every chain was judged and written, or another run is at it and this one left it alone
 */
export async function run (o) {
  const log = o.log || (() => {})
  // The directory first: a run that could not write would ask for an hour and keep nothing.
  let release
  try {
    release = takeLock(o.dir)
    if (release) sweepTemporary(o.dir)
  } catch (_) { release?.(); log('ALARM the directory cannot be written: nothing was asked'); return { ok: false, partial: true, chains: {} } }
  if (!release) {
    let age = 'gone by now'
    try { age = `${Math.max(0, Math.round(ageOf(lockFile(o.dir)) / 60e3))} minutes old` } catch (_) { /* it ended just now */ }
    log(`another run is at work here (its lock is ${age}): nothing to do`)
    return { ok: true, partial: false, chains: {} }
  }
  try { return await collect(o) } finally { release() }
}

/** The run itself, under the lock. @param {Parameters<typeof run>[0]} o @returns {Promise<Outcome>} */
async function collect ({ dir, fetchImpl = fetch, readers = LIST_READERS, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now, maxRequests = MAX_REQUESTS, log = () => {} }) {
  const began = now(), at = new Date(began).toISOString()
  /** @type {Record<string, Record<string, unknown>>} */
  const chains = {}
  /** @type {Work[]} */
  const works = []
  let broken = false
  for (const chain of CHAINS) {
    try { works.push({ chain, state: readState(dir, chain), book: null, found: new Map(), cleared: new Set(), reasons: new Set(), pairs: 0, asked: 0, answered: 0, failed: 0, queries: [], hot: [] }) } catch (e) {
      broken = true
      chains[chain] = { state: 'unreadable' }
      log(`ALARM ${chain}: ${e instanceof Error ? e.message : 'the file cannot be read'}; the chain is left as it is`)
    }
  }
  for (const w of works) {
    const { entries: known, left: gone, dropped } = knownStatuses(w.state)
    Object.assign(w.state, { entries: known, left: gone })
    if (dropped) log(`WARN ${w.chain}: ${dropped} status(es) dropped that are none of ${STATUSES.join(', ')}`)
    try { w.cleared = readCleared(dir, w.chain) } catch (e) { w.reasons.add('cleared_unread'); log(`WARN ${w.chain}: ${e instanceof Error ? e.message : 'the cleared addresses were not read'}`) }
    /** @type {ListRecord[]} */
    const records = []
    /** @type {Record<string, ListCount[]>} */
    const sizes = {}
    for (const issuer of issuersOf(w.chain)) {
      try {
        const list = await readers[issuer](fetchImpl, w.chain)
        if (!list.length) throw new Error('an empty list')
        const before = countsBefore(Object.hasOwn(w.state.list_counts, issuer) ? w.state.list_counts[issuer] : [], began), most = Math.max(0, ...before.map((c) => c.n))
        if (list.length < most * (1 - LIST_FALL_MAX)) {
          w.reasons.add(`${issuer}_list_shrank`)
          log(`WARN ${w.chain}: the list of ${issuer} is taken for a cut one: ${most} before, ${list.length} now; if the issuer really dropped them, remove list_counts from ${stateFile(dir, w.chain)} while no run is on`)
          continue
        }
        const day = at.slice(0, 10)
        sizes[issuer] = [...before.filter((c) => c.day !== day), { day, n: Math.max(list.length, ...before.filter((c) => c.day === day).map((c) => c.n)) }]
        records.push(...list)
      } catch (e) {
        w.reasons.add(`${issuer}_list_unread`)
        log(`WARN ${w.chain}: the list of ${issuer} was not read (${failureCode(e)})`)
      }
    }
    if (w.reasons.size) continue
    w.state.list_counts = sizes
    w.book = bookOf(w.chain, records, w.state.listed_ever)
    w.queries = queriesOf(w.chain, records)
    w.state.listed_ever = [...new Set([...records.map((r) => r.address), ...w.state.listed_ever])].slice(0, MAX_LISTED_EVER)
    const hot = hotTickers(w.state.entries)
    w.hot = [...new Set(records.filter((r) => hot.has(stockOf(r)?.ticker ?? '')).flatMap((r) => queriesFor(w.chain, r)))]
  }
  const open = works.filter((w) => w.book)
  const found = new Map(open.map((w) => [/** @type {string} */ (w.chain), w.found]))

  let requests = 0, streak = 0
  /** Why the asking ended before its end, or ''. */
  let stopped = ''
  /** One request, paced; true when it was answered. @param {Work} w @param {string} url @param {(body: unknown) => unknown} pairsOf */
  const ask = async (w, url, pairsOf) => {
    if (requests) await sleep(PACE_MS)
    if (now() - began >= RUN_MAX_MS) { stopped = 'out_of_time'; return false }
    requests++; w.asked++
    try {
      const r = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' }, redirect: 'error' })
      if (!r.ok) { r.body?.cancel().catch(() => {}); throw Object.assign(new Error('refused'), { status: r.status }) }
      const got = pairsOf(await cappedJson(r, ANSWER_MAX_BYTES, 'dexscreener'))
      if (!Array.isArray(got)) throw new Error('bad_shape')
      // One answer serves both chains; another chain's pools are no answer for either.
      const came = takePairs(got, found)
      for (const x of open) x.pairs += came.get(x.chain) || 0
      w.answered++; streak = 0
      return true
    } catch (e) {
      const code = failureCode(e)
      w.failed++; w.reasons.add(`dexscreener_${code}`)
      // Told to slow down is told to stop: other jobs of this host ask the same source.
      if (code === 'http_429' || ++streak >= BREAKER) stopped = code === 'http_429' ? 'rate_limited' : 'source_down'
      return false
    }
  }
  // `pairs: null` is how the source says it knows none.
  const search = (/** @type {Work} */ w, /** @type {string} */ q) => ask(w, `${SOURCE}/latest/dex/search?q=${encodeURIComponent(q)}`, (b) => (isObject(b) ? (b.pairs === null ? [] : b.pairs) : null))
  const room = () => !stopped && requests < maxRequests

  for (const w of open) {
    for (let i = 0; i < w.state.entries.length && room(); i += TOKENS_PER_ASK) await ask(w, `${SOURCE}/tokens/v1/${w.chain}/${w.state.entries.slice(i, i + TOKENS_PER_ASK).map((e) => e.address).join(',')}`, (b) => b)
  }
  // The chains take turns, so a run that is cut is cut for both.
  const plans = open.map((w) => {
    const first = new Set(w.hot)
    return { w, steps: [...w.hot.map((q) => ({ q, walk: false })), ...walkFrom(w.queries, w.state.asked_up_to).filter((q) => !first.has(q)).map((q) => ({ q, walk: true }))] }
  })
  for (let i = 0; room() && plans.some((p) => i < p.steps.length); i++) {
    for (const { w, steps } of plans) {
      if (i >= steps.length || !room()) continue
      if (await search(w, steps[i].q) && steps[i].walk) w.state.asked_up_to = steps[i].q
    }
  }

  for (const w of works) {
    if (stopped && w.book) w.reasons.add(stopped)
    if (w.book && !w.pairs) w.reasons.add('source_empty')
    const { entries, left, counts } = fold(w.state.entries, w.found, w.book, at, w.cleared, w.state.left)
    // Whole: the lists read and every question of the run was answered. What a full file left out is told, and is not that.
    if (!w.reasons.size) w.state.last_whole_run = at
    if (counts.over_cap) w.reasons.add('over_cap')
    const partial = w.reasons.size > 0
    const summary = { at, partial, reasons: [...w.reasons].sort(), requests: { asked: w.asked, answered: w.answered, failed: w.failed }, questions: w.queries.length, ...counts, kept: entries.length }
    try { writeState(dir, { ...w.state, updated_at: at, note: NOTE, run: summary, left, entries }) } catch (_) { broken = true; log(`ALARM ${w.chain}: the file was not written; the one before stays`) }
    chains[w.chain] = summary
    log(`${partial ? 'PARTIAL ' : ''}${JSON.stringify({ chain: w.chain, last_whole_run: w.state.last_whole_run, ...summary })}`)
  }
  return { ok: !broken && works.every((w) => w.book && w.pairs), partial: broken || works.some((w) => w.reasons.size > 0), chains }
}

// The counter of node calls first, as in every unit's script; with nothing configured nothing is read and it says nothing.
if (isEntryPoint(import.meta.url)) { if (process.env.POS_LOOKALIKES_DIR) installRpcUsage({ service: 'stp-lookalikes', script: 'lookalike-collect' })
  const dir = process.env.POS_LOOKALIKES_DIR || ''
  if (!dir) console.log('[lookalikes] POS_LOOKALIKES_DIR is not set: nothing to do')
  else if (!path.isAbsolute(dir)) { console.error('[lookalikes] POS_LOOKALIKES_DIR must be an absolute path'); process.exitCode = 2 } else {
    const r = await run({ dir, log: (line) => console.log('[lookalikes] ' + line) })
    if (!r.ok) process.exitCode = 1
  }
}
