// @ts-check
// apps/on-behalf-log.mjs: how many end agents a partner serves (owner, 22.12: the integrators page, /integrators). A
// partner that serves our answers to other agents may send `X-POS-On-Behalf-Of`, an opaque id of its own for the end
// agent, with each call it makes on a partner key. We count, per partner key and UTC day:
//   - requests: calls served on that key that carried the header;
//   - distinct: distinct end agents that day, counted through HMAC-SHA256 of (key id, header value) with a salt drawn at
//     random for each UTC day and held in memory only, exactly as the wallet scan counts wallets
//     (apps/wallet-scan-log.mjs). The salt and the hashes are never written: only the count. A restart draws a new salt,
//     so an end agent seen on both sides of it counts twice, and the day says so (`distinct_restarted`).
//
// ⚠ THE HEADER IS NEVER STORED, NEVER LOGGED, NEVER ECHOED. Not in the day file, not in a log line, not in an error
//   message: oboCheck's refusals are fixed words. Its value lives only for the HMAC of the call it came with.
// ⚠ ONLY ON A PARTNER KEY. Without a key the header is ignored: not checked, not counted (apps/stocks-web.mjs limitGate).
//   With a key, a value that is not a short opaque token is refused (400) before the key is charged; one that looks
//   personal is dropped instead (served, not counted, OBO_STATUS_HEADER on the answer).
// ⚠ NO PERSONAL DATA, AS FAR AS A FORM CAN TELL. The token is OBO_MIN_CHARS to OBO_MAX_CHARS of letters, digits, "-" and
//   "_". OBO_NOT_COUNTED says what we do not count (oboCheck): 0x and hex, any run of 32 or more hex characters, a UUID, digits
//   with separators, a Bitcoin address (bech32, or base58 beginning 1 or 3), 32 or more base58 characters of mixed case
//   and digits (Solana), one of our own keys. A base64url hash (43 characters for 32 bytes) is kept out by the
//   length bound itself, which is why OBO_MAX_CHARS is 42. We cannot detect a username, so the page says never send one.
// ⚠ ITS OWN DIRECTORY, READABLE BY THE SERVICE ALONE. STP_ON_BEHALF_DIR, made by systemd for stp-web with mode 0700
//   (deployment/systemd/stp-web.service), each day's file 0600, written whole through a temporary file and a rename.
//   Unset (a test, the public copy): nothing is kept.
// ⚠ NEVER ON THE REQUEST PATH. A call counts in memory only; the timer reads back a day a restart left, writes the day at
//   most once every FLUSH_MS, and a stop writes it once more. A write still running after WRITE_DEADLINE_MS is aborted
//   and tried again. Only "no such file" is a fresh day: a day file that exists but cannot be read is never overwritten.
// ⚠ 360 DAYS, THEN GONE (OBO_KEEP_DAYS, the wallet scan's SCANS_KEEP_DAYS). Every file dated before the cutoff, by its
//   name (obo-YYYY-MM-DD, whatever follows) or, with no date in its name, by its mtime, is deleted at start and every
//   PRUNE_MS.
// ⚠ BOUNDED. At most PARTNERS_MAX keys a day (the rest are not counted, and the day says so), and each key's distinct set
//   stops growing at DISTINCT_MAX, and all keys' together at DISTINCT_TOTAL_MAX (distinct_capped: the count is then a lower
//   bound). The hashes held in memory a day are so at most DISTINCT_TOTAL_MAX, whatever the number of keys.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { SCANS_KEEP_DAYS } from './wallet-scan-log.mjs'

export const OBO_HEADER = 'x-pos-on-behalf-of'
export const OBO_MIN_CHARS = 8
/** 42: one short of a base64url SHA-256 (43), so no such hash passes as an id. */
export const OBO_MAX_CHARS = 42
/**
 * A header's name as people write it (x-pos-on-behalf-of: X-POS-On-Behalf-Of), for the pages that name one.
 * @param {string} h
 */
export const headerName = (h) => h.split('-').map((w) => (w === 'pos' ? 'POS' : w.charAt(0).toUpperCase() + w.slice(1))).join('-')
/** The days a day's counts are kept: the wallet scan's own. */
export const OBO_KEEP_DAYS = SCANS_KEEP_DAYS
export const FLUSH_MS = 30_000
export const WRITE_DEADLINE_MS = 60_000
export const PRUNE_MS = 3600_000
export const PARTNERS_MAX = 200
export const DISTINCT_MAX = 100_000
export const DISTINCT_TOTAL_MAX = 500_000

const TOKEN = new RegExp(`^[A-Za-z0-9_-]{${OBO_MIN_CHARS},${OBO_MAX_CHARS}}$`)
const KEY_ID = /^[0-9a-f]{8}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// A Bitcoin address, by its shape: bech32 (bc1, tb1, ltc1 and its own alphabet), or legacy base58 beginning 1 or 3.
const BECH32 = /^(?:bc|tb|ltc)1[02-9ac-hj-np-z]{6,}$/i
const BASE58_BTC = /^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/
// A Solana (or other base58) address or key: 32 or more base58 characters, with digits and letters of both cases, as a
// random one has. An id of words, or with "-" or "_", is never this.
const BASE58_LONG = /^(?=[^]*\d)(?=[^]*[A-Z])(?=[^]*[a-z])[1-9A-HJ-NP-Za-km-z]{32,}$/
const FILE = /^obo-(\d{4}-\d{2}-\d{2})\.json$/
const DATED = /^obo-(\d{4}-\d{2}-\d{2})/
const DAY_MS = 864e5
/** @param {number} t */
const dayOf = (t) => new Date(t).toISOString().slice(0, 10)
/** @param {unknown} v @returns {number} */
const int = (v) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0)
/** The first day still kept on `today` (YYYY-MM-DD). @param {string} today @param {number} [keepDays] */
export const cutoffOf = (today, keepDays = OBO_KEEP_DAYS) => dayOf(Date.parse(today + 'T00:00:00Z') - (keepDays - 1) * DAY_MS)

/**
 * What the check does not count, in the words the page, the API reference and /openapi.json all use. Such a value is
 * dropped, not refused (coordinator review of #719, 22.12): a random id of a partner's may look like one now and then, and
 * a 400 for it would break the partner's call in a way that is hard to debug.
 */
export const OBO_NOT_COUNTED = 'Obvious wallets (EVM, Bitcoin, Solana), hashes and phones are not counted, nor UUIDs and digits-only ids'
/** The answer's header that says the value was dropped, and its one fixed value. */
export const OBO_STATUS_HEADER = 'x-pos-on-behalf-of-status'
export const OBO_IGNORED = 'ignored_personal_looking'
/** The refusals, fixed words: none carries a byte of the value. */
export const OBO_ERRORS = Object.freeze({
  form: `X-POS-On-Behalf-Of must be ${OBO_MIN_CHARS} to ${OBO_MAX_CHARS} characters of letters, digits, "-" and "_": an opaque id of your own for the end agent`,
  personal: 'X-POS-On-Behalf-Of must be an opaque id of your own: never a wallet address (EVM, Bitcoin, Solana), a hash, a UUID, a phone number or a key',
})

/**
 * Whether a header value is a short opaque token: { ok: true, value }, or { ok: false, kind, error } in fixed words. A
 * `form` failure is refused (400); a `personal` one is dropped by the caller: served, not counted, OBO_STATUS_HEADER set.
 * Node joins a header sent twice with ", ", which is no token, so two values are refused too.
 *
 * @param {unknown} raw
 * @returns {{ ok: true, value: string } | { ok: false, kind: 'form' | 'personal', error: string }}
 */
export function oboCheck (raw) {
  if (typeof raw !== 'string' || !TOKEN.test(raw)) return { ok: false, kind: 'form', error: OBO_ERRORS.form }
  // A wallet or a transaction hash (0x and hex), 32 or more hex characters anywhere (a hash, a hex UUID), a UUID, digits
  // and separators only (a phone number, an account number), a Bitcoin or Solana address by its shape, one of our keys.
  if (/^0x[0-9a-fA-F]+$/.test(raw) || /[0-9a-fA-F]{32,}/.test(raw) || UUID.test(raw) || /^[\d_-]+$/.test(raw) || BECH32.test(raw) || BASE58_BTC.test(raw) || BASE58_LONG.test(raw) || /^pos_(pk|ps)_/i.test(raw)) return { ok: false, kind: 'personal', error: OBO_ERRORS.personal }
  return { ok: true, value: raw }
}

/** @typedef {{ requests: number, distinct: number, distinct_capped: boolean }} PartnerDay */
/** @typedef {{ day: string, partners: Record<string, PartnerDay>, partners_capped: boolean, distinct_restarted: boolean }} Day */

/**
 * A day's state, read from its file or new, every field checked.
 * @param {string} day
 * @param {any} j
 * @returns {Day}
 */
export function normalDay (day, j) {
  /** @type {Day} */
  const o = { day, partners: {}, partners_capped: false, distinct_restarted: false }
  if (!j || typeof j !== 'object') return o
  o.partners_capped = j.partners_capped === true
  o.distinct_restarted = j.distinct_restarted === true
  if (j.partners && typeof j.partners === 'object') {
    for (const [id, p] of Object.entries(j.partners).slice(0, PARTNERS_MAX)) {
      if (!KEY_ID.test(id) || !p || typeof p !== 'object') continue
      o.partners[id] = { requests: int(p.requests), distinct: int(p.distinct), distinct_capped: p.distinct_capped === true }
    }
  }
  return o
}

/** @param {Day} st @param {Day} base */
function mergeInto (st, base) {
  for (const [id, p] of Object.entries(base.partners)) {
    const m = st.partners[id] || (Object.keys(st.partners).length < PARTNERS_MAX ? (st.partners[id] = { requests: 0, distinct: 0, distinct_capped: false }) : null)
    if (!m) { st.partners_capped = true; continue }
    m.requests += p.requests; m.distinct += p.distinct; m.distinct_capped = m.distinct_capped || p.distinct_capped
  }
  st.partners_capped = st.partners_capped || base.partners_capped
  st.distinct_restarted = st.distinct_restarted || base.distinct_restarted || Object.keys(base.partners).length > 0
}

/**
 * @param {object} [o]
 * @param {string|null} [o.dir]  where the day files live; null keeps nothing
 * @param {() => number} [o.now]
 * @param {(line: string) => void} [o.log]   fixed words only
 * @param {number} [o.keepDays]
 * @param {number} [o.distinctMax]       per key and day
 * @param {number} [o.distinctTotalMax]  all keys together, a day
 * @param {boolean} [o.timers] the timer (unref'd); a test turns it off and calls tick() and stop()
 * @param {number} [o.flushMs]
 * @param {number} [o.pruneMs]
 * @param {number} [o.writeDeadlineMs]
 * @param {Pick<typeof fs.promises, 'readFile' | 'writeFile' | 'rename'>} [o.io]  fs.promises
 */
export function createOnBehalfLog ({ dir = null, now = Date.now, log = () => {}, keepDays = OBO_KEEP_DAYS, distinctMax = DISTINCT_MAX, distinctTotalMax = DISTINCT_TOTAL_MAX, timers = true, flushMs = FLUSH_MS, pruneMs = PRUNE_MS, writeDeadlineMs = WRITE_DEADLINE_MS, io = fs.promises } = {}) {
  let off = !dir
  const root = dir || ''
  /** @type {Day|null} */ let cur = null
  /** @type {Buffer} */ let salt = crypto.randomBytes(32)
  /** @type {Map<string, Set<string>>} key id -> hashes, memory only */ let seen = new Map()
  let seenTotal = 0
  /** @type {Map<string, Day>} */ const dirty = new Map()
  /** @type {Map<string, Day>} */ const unread = new Map()
  /** @type {Set<string>} */ const readOnly = new Set()
  /** @type {Promise<void>|null} */ let busy = null
  /** @type {AbortController|null} */ let ctl = null
  /** @type {[string, Day][]} */ let inflight = []
  /** @type {NodeJS.Timeout|null} */ let timer = null
  let busyAt = 0, lastPrune = -Infinity, writeWarned = false, readWarned = false
  /** @param {string} day */
  const fileOf = (day) => path.join(root, `obo-${day}.json`)

  /** @param {string} [today] @returns {number} files deleted */
  function prune (today = dayOf(now())) {
    if (off) return 0
    const cut = cutoffOf(today, keepDays), cutMs = Date.parse(cut + 'T00:00:00Z')
    let gone = 0, names = []
    try { names = fs.readdirSync(root) } catch (_) { return 0 }
    for (const f of names) {
      const p = path.join(root, f), m = DATED.exec(f)
      let old = false
      if (m) old = m[1] < cut
      else { try { old = fs.statSync(p).mtimeMs < cutMs } catch (_) {} }
      if (old) { try { fs.rmSync(p, { force: true, recursive: true }); gone++ } catch (_) { log('[on-behalf] an old file could not be deleted') } }
    }
    lastPrune = now()
    return gone
  }
  /** @param {string} day @returns {Day} */
  function dayState (day) {
    if (cur && cur.day === day) return cur
    cur = normalDay(day, null)
    unread.set(day, cur)
    salt = crypto.randomBytes(32); seen = new Map(); seenTotal = 0
    lastPrune = -Infinity
    return cur
  }
  async function readBack () {
    for (const [day, st] of [...unread]) {
      let base = null, bad = false
      try { base = normalDay(day, JSON.parse(await io.readFile(fileOf(day), 'utf8'))) } catch (e) { bad = !(e && /** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') }
      if (bad) { readOnly.add(day); if (!readWarned) { readWarned = true; log('[on-behalf] a day\'s file could not be read; that day is counted in memory only and its file left as it is') } }
      if (base) mergeInto(st, base)
      unread.delete(day)
      if (Object.keys(st.partners).length) dirty.set(day, st)
    }
  }
  /** @param {AbortSignal} signal */
  async function write (signal) {
    const cut = cutoffOf(dayOf(now()), keepDays)
    for (const day of [...dirty.keys()]) if (day < cut || readOnly.has(day)) dirty.delete(day)
    const batch = [...dirty].filter(([day]) => !unread.has(day))
    for (const [day] of batch) dirty.delete(day)
    inflight = batch
    for (const [day, st] of batch) {
      try {
        if (signal.aborted) throw new Error('aborted')
        const tmp = fileOf(day) + '.tmp'
        await io.writeFile(tmp, JSON.stringify(st) + '\n', { mode: 0o600, signal })
        if (signal.aborted) throw new Error('aborted')
        await io.rename(tmp, fileOf(day))
        writeWarned = false
      } catch (_) {
        if (!dirty.has(day)) dirty.set(day, st)
        if (!writeWarned) { writeWarned = true; log('[on-behalf] writing the day\'s counts failed; trying again on the next tick') }
      }
    }
  }
  /** @returns {Promise<void>} */
  function tick () {
    if (off) return Promise.resolve()
    if (now() - lastPrune >= pruneMs) prune()
    if (busy) {
      if (now() - busyAt < writeDeadlineMs) return busy
      ctl?.abort()
      for (const [day, st] of inflight) if (!dirty.has(day)) dirty.set(day, st)
      inflight = []; busy = null
    }
    const c = ctl = new AbortController()
    busyAt = now()
    const p = (async () => { await readBack(); await write(c.signal) })()
      .catch(() => { if (!writeWarned) { writeWarned = true; log('[on-behalf] the timer\'s work failed; trying again on the next tick') } })
      .finally(() => { if (busy === p) { busy = null; inflight = [] } })
    busy = p
    return p
  }
  if (!off) { try { fs.mkdirSync(root, { recursive: true, mode: 0o700 }); prune(); dayState(dayOf(now())) } catch (_) { off = true; log('[on-behalf] the directory cannot be written; end agents are not counted') } }
  if (!off && timers) { setImmediate(() => { tick() }); timer = setInterval(() => { tick() }, flushMs); timer.unref?.() }

  /** Counts one served call of key `keyId` on behalf of `value`, in memory only. Never throws, never touches the disk. */
  /** @param {string} keyId @param {string} value @returns {boolean} */
  function record (keyId, value) {
    if (off || !KEY_ID.test(String(keyId)) || !oboCheck(value).ok) return false
    try {
      const st = dayState(dayOf(now()))
      let p = st.partners[keyId]
      if (!p) {
        if (Object.keys(st.partners).length >= PARTNERS_MAX) { st.partners_capped = true; dirty.set(st.day, st); return false }
        p = st.partners[keyId] = { requests: 0, distinct: 0, distinct_capped: false }
      }
      p.requests++
      let s = seen.get(keyId)
      if (!s) seen.set(keyId, s = new Set())
      const h = crypto.createHmac('sha256', salt).update(keyId + '\n' + value).digest('hex').slice(0, 16)
      if (!s.has(h)) { if (s.size < distinctMax && seenTotal < distinctTotalMax) { s.add(h); seenTotal++; p.distinct++ } else p.distinct_capped = true }
      dirty.set(st.day, st)
      return true
    } catch (_) { return false }
  }

  /** The last `days` UTC days, oldest first, each { day, partners, ... }; reads only. */
  /** @param {{ days?: number }} [o] */
  function read ({ days = 14 } = {}) {
    if (off) return null
    const today = dayOf(now()), cut = cutoffOf(today, keepDays), out = []
    for (let i = days - 1; i >= 0; i--) {
      const day = dayOf(Date.parse(today + 'T00:00:00Z') - i * DAY_MS)
      if (day < cut) continue
      const mem = dirty.get(day) || (cur && cur.day === day ? cur : null)
      let st = mem ? normalDay(day, mem) : null
      if (!st) { try { st = normalDay(day, JSON.parse(fs.readFileSync(fileOf(day), 'utf8'))) } catch (_) { st = normalDay(day, null) } }
      out.push(st)
    }
    let kept = []
    try { kept = fs.readdirSync(root).map((f) => FILE.exec(f)?.[1]).filter((d) => d && d >= cut).sort() } catch (_) {}
    return { days: out, kept_days: kept.length, keep_days: keepDays }
  }

  async function stop () {
    if (timer) clearInterval(timer)
    timer = null
    if (off) return
    if (busy) await Promise.race([busy, new Promise((r) => { const h = setTimeout(r, writeDeadlineMs); h.unref?.() })])
    if (busy) busyAt = -Infinity
    await tick()
  }

  return { record, read, prune, tick, stop, get on () { return !off } }
}
