// @ts-check
// apps/wallet-scan-log.mjs: how the wallet scan is used, for the owner's /stats (owner, 21.12.2026: "how many times
// Scan was pressed"). Every scan, from the /scan page (`site`, POST /api/scan), a program (`api`, POST
// /api/scan_wallet) or the MCP tool scan_wallet (`mcp`), adds to its UTC day's file:
//   - counters: scans, by source, by chain, by outcome (lookalike: a look-alike found; clean: nothing but issuers'
//     tokens, or nothing held, every chain read; unknown: anything else), and how many were our own wallets;
//   - distinct wallets that day: counted through HMAC-SHA256 of the address with a salt drawn at random for each UTC day
//     and held in memory only, as the rate limit's refusal counter does (apps/limit-refusals.mjs). The salt and the
//     hashes are never written: only the count. A restart draws a new salt, so a wallet seen on both sides of it counts
//     twice, and the day says so (`distinct_restarted`): "at most" is what the number then means;
//   - a list of the day's scans, each row ONLY the last four hex characters of the address, the source and the chain(s)
//     (the day is the file's), and `own` for our own wallets. No outcome per row (owner and coordinator, 21.12): four
//     characters beside what the wallet holds could single out a holder on the chain. Outcomes stay in the counters.
//
// ⚠ THE FULL ADDRESS IS NEVER WRITTEN, AND NO FRAGMENT LONGER THAN FOUR HEX CHARACTERS. tailOf is the one way an
//   address becomes something kept. Never in a log line here either: every line written is fixed words.
// ⚠ OUR OWN WALLETS ARE MARKED, NOT HIDDEN. STP_STATS_OWN_WALLETS (on the host, never in git; deployment/STATS.md) and
//   the test wallet in apps/base-rpc.mjs OUR_PAYERS: their scans count under `own` and their rows say `own`; they are
//   left out of the distinct count.
// ⚠ OUR OWN PROBE, BY ITS KEY. scripts/stocks/mcp-watch.mjs calls scan_wallet once an hour with the docs' example wallet
//   and the partner key STP_PROBE_KEY. The wallet is not ours (outsiders scan the docs' example too), so the probe is
//   recognised by the key: a scan served on a partner key whose id is in STP_STATS_OWN_KEYS (on the host, never in git;
//   deployment/STATS.md) counts under `own` and its row says `own`, as an own wallet's does. The key id is the one
//   limitGate verified and charged, never a header the caller sent, and never the user agent, which anyone can send.
//   The same wallet scanned without that key counts as anyone's.
// ⚠ ITS OWN DIRECTORY, READABLE BY THE SERVICE ALONE. STP_WALLET_SCANS_DIR, made by systemd for stp-web with mode 0700
//   (deployment/systemd/stp-web.service), each day's file 0600, written whole through a temporary file and a rename.
//   Unset (a test, the public copy): nothing is kept.
// ⚠ NEVER ON THE REQUEST PATH (outside reviews of #697). A scan counts in memory only: no read, no write, no prune.
//   The timer does the disk's work, asynchronously: it reads back a day's file a restart left (at start, and on the
//   first tick of a new day) and adds it to what memory counted meanwhile; it writes the day's file at most once every
//   FLUSH_MS; a stop writes it once more. A burst of scans (an RPC outage that makes every scan unavailable) is one write
//   per FLUSH_MS, never one per request. A crash loses at most FLUSH_MS of counts. A write that fails is tried again on
//   the next tick, said once in the log in fixed words, and never stops the timer or the prune. A write still running
//   after WRITE_DEADLINE_MS is aborted and tried again: a stalled disk holds nothing.
// ⚠ ONLY "NO SUCH FILE" IS A FRESH DAY. A day file that exists but cannot be read (cut short, unparsable, unreadable)
//   is never overwritten: that day counts in memory only, said once in the log in fixed words.
// ⚠ 360 DAYS, THEN GONE. Every file in the directory dated before the cutoff, by its name (scans-YYYY-MM-DD, whatever
//   follows: a .tmp a crash left between write and rename too) or, with no date in its name, by its mtime, is deleted
//   at start and every PRUNE_MS on the same timer (first on the tick, never waiting for a write), and on the first tick
//   after a new UTC day begins. /stats shows no
//   day before the cutoff, and never prunes itself.
// ⚠ BOUNDED. A day keeps the newest ROWS_PER_DAY rows (the oldest go first, counted as dropped; the counters go on), and
//   the distinct set stops growing at DISTINCT_MAX and says so (distinct_capped: the count is then a lower bound).
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { chainsFor } from '../evm/core/stocks/chains.mjs'

export const SCANS_KEEP_DAYS = 360
export const ROWS_PER_DAY = 5000
export const FLUSH_MS = 30_000
/** A write still running after this long is given up (aborted) so a stalled disk never holds the timer. */
export const WRITE_DEADLINE_MS = 60_000
export const PRUNE_MS = 3600_000
export const DISTINCT_MAX = 100_000
export const SCAN_SOURCES = Object.freeze(['site', 'api', 'mcp'])
// wallet_scan: the log keeps the chains the scan itself accepts, nothing else.
export const SCAN_CHAINS_KEPT = chainsFor('wallet_scan')
export const SCAN_OUTCOMES = Object.freeze(['lookalike', 'clean', 'unknown'])
/** The most of an address that is ever kept. */
export const TAIL_CHARS = 4
const FILE = /^scans-(\d{4}-\d{2}-\d{2})\.json$/
const DATED = /^scans-(\d{4}-\d{2}-\d{2})/
const WALLET = /^0x[0-9a-f]{40}$/
const TAIL = /^[0-9a-f]{4}$/
/** A partner key's id (apps/partner-keys.mjs KEY_RE): 8 hex characters. */
const KEY_ID = /^[0-9a-f]{8}$/
const DAY_MS = 864e5

/** @param {number} t */
const dayOf = (t) => new Date(t).toISOString().slice(0, 10)
/** @param {unknown} v @returns {number} */
const int = (v) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0)
/** @param {readonly string[]} keys @returns {Record<string, number>} */
const zeros = (keys) => Object.fromEntries(keys.map((k) => [k, 0]))
/** The day before which a file is gone, for a given today: SCANS_KEEP_DAYS whole days are kept, today included. */
/** @param {string} today @param {number} [keepDays] */
export const cutoffOf = (today, keepDays = SCANS_KEEP_DAYS) => dayOf(Date.parse(today + 'T00:00:00Z') - (keepDays - 1) * DAY_MS)
/** The one thing kept of an address: its last four hex characters. Anything else is null. @param {unknown} w @returns {string|null} */
export const tailOf = (w) => { const x = String(w || '').toLowerCase(); return WALLET.test(x) ? x.slice(-TAIL_CHARS) : null }
/**
 * The outcome a scan is counted under, from its summary and the wallet's verdict.
 * @param {any} sum
 * @param {string} [verdict]
 * @returns {string}
 */
export function outcomeOf (sum, verdict) {
  if (sum && int(sum.lookalike) > 0) return 'lookalike'
  return verdict === 'clean' || verdict === 'empty' ? 'clean' : 'unknown'
}

/**
 * Our own partner keys' ids, from configuration (STP_STATS_OWN_KEYS): 8 hex characters each, separated by commas, spaces
 * or newlines, `#` comments. Anything else is dropped.
 * @param {unknown} text
 * @returns {string[]}
 */
export function ownKeysOf (text) {
  return String(text || '').split(/[\r\n]+/).map((l) => l.replace(/#.*$/, '')).join(' ').split(/[\s,;]+/).map((k) => k.trim().toLowerCase()).filter((k) => KEY_ID.test(k))
}

/**
 * @typedef {{ tail: string, source: string, chains: string[], own?: true }} ScanRow
 * @typedef {{ day: string, scans: number, by_source: Record<string, number>, by_chain: Record<string, number>, by_outcome: Record<string, number>, own: number, wallets: number, distinct_restarted: boolean, distinct_capped: boolean, rows: ScanRow[], rows_dropped: number }} ScanDay
 */

/**
 * A day's state, read from its file or new, every field checked: what is off its form is dropped.
 * @param {string} day
 * @param {any} j
 * @returns {ScanDay}
 */
export function normalDay (day, j) {
  /** @type {ScanDay} */
  const o = { day, scans: 0, by_source: zeros(SCAN_SOURCES), by_chain: zeros(SCAN_CHAINS_KEPT), by_outcome: zeros(SCAN_OUTCOMES), own: 0, wallets: 0, distinct_restarted: false, distinct_capped: false, rows: [], rows_dropped: 0 }
  if (!j || typeof j !== 'object') return o
  o.scans = int(j.scans); o.own = int(j.own); o.wallets = int(j.wallets); o.rows_dropped = int(j.rows_dropped)
  o.distinct_restarted = j.distinct_restarted === true; o.distinct_capped = j.distinct_capped === true
  /** @type {Array<['by_source'|'by_chain'|'by_outcome', readonly string[]]>} */
  const groups = [['by_source', SCAN_SOURCES], ['by_chain', SCAN_CHAINS_KEPT], ['by_outcome', SCAN_OUTCOMES]]
  for (const [k, keys] of groups) for (const x of keys) o[k][x] = int(j[k]?.[x])
  if (Array.isArray(j.rows)) {
    o.rows = /** @type {ScanRow[]} */ (j.rows.slice(-ROWS_PER_DAY).map(rowOf).filter(Boolean))
  }
  return o
}
/**
 * One row as it is kept: the four-character tail, the source, the chains, own. Nothing else passes.
 * @param {any} r
 * @returns {ScanRow|null}
 */
function rowOf (r) {
  if (!r || !TAIL.test(r.tail) || !SCAN_SOURCES.includes(r.source)) return null
  const chains = (Array.isArray(r.chains) ? r.chains : []).filter((/** @type {any} */ c) => SCAN_CHAINS_KEPT.includes(c))
  return { tail: r.tail, source: r.source, chains, ...(r.own === true ? { own: /** @type {true} */ (true) } : {}) }
}

/**
 * Adds a day's state read back from its file (`base`) under what memory counted since (`st`).
 * @param {ScanDay} st
 * @param {ScanDay} base
 * @param {number} rowsPerDay
 */
function mergeInto (st, base, rowsPerDay) {
  st.scans += base.scans; st.own += base.own; st.wallets += base.wallets
  for (const k of /** @type {const} */ (['by_source', 'by_chain', 'by_outcome'])) for (const x of Object.keys(st[k])) st[k][x] += base[k][x]
  st.distinct_capped = st.distinct_capped || base.distinct_capped
  // Memory counted with a new salt: a wallet on both sides counts twice.
  st.distinct_restarted = st.distinct_restarted || base.distinct_restarted || base.scans > 0
  const rows = [...base.rows, ...st.rows]
  st.rows_dropped += base.rows_dropped + Math.max(0, rows.length - rowsPerDay)
  st.rows = rows.slice(-rowsPerDay)
}

/**
 * @typedef {{ readFile: (p: string, enc: 'utf8') => Promise<string>, writeFile: (p: string, data: string, o: { mode: number, signal: AbortSignal }) => Promise<void>, rename: (a: string, b: string) => Promise<void> }} ScanIo
 */
/**
 * @param {object} [o]
 * @param {string|null} [o.dir]  where the day files live; null keeps nothing
 * @param {string[]} [o.own]   our own wallets: marked `own`, left out of the distinct count
 * @param {string[]} [o.ownKeys] our own partner keys' ids (the MCP watch's probe key): a scan served on one is `own`,
 *   whatever the wallet, and left out of the distinct count
 * @param {() => number} [o.now]
 * @param {(m: string) => void} [o.log]   fixed words only: never an address
 * @param {number} [o.keepDays]
 * @param {number} [o.rowsPerDay]
 * @param {number} [o.distinctMax]
 * @param {boolean} [o.timers] the timer (unref'd); a test turns it off and calls tick() and stop()
 * @param {number} [o.flushMs]
 * @param {number} [o.pruneMs]
 * @param {number} [o.writeDeadlineMs]
 * @param {ScanIo} [o.io]       { readFile, writeFile, rename } (fs.promises); a test gives a stalled one
 */
export function createScanLog ({ dir = null, own = [], ownKeys = [], now = Date.now, log = () => {}, keepDays = SCANS_KEEP_DAYS, rowsPerDay = ROWS_PER_DAY, distinctMax = DISTINCT_MAX, timers = true, flushMs = FLUSH_MS, pruneMs = PRUNE_MS, writeDeadlineMs = WRITE_DEADLINE_MS, io = fs.promises } = {}) {
  let off = !dir
  const ours = new Set(own.map((w) => String(w).toLowerCase()).filter((w) => WALLET.test(w)))
  const ourKeys = new Set(ownKeys.map((k) => String(k).toLowerCase()).filter((k) => KEY_ID.test(k)))
  /** @type {ScanDay|null} */
  let cur = null // the current day's state, in memory
  /** @type {Map<string, ScanDay>} */
  const dirty = new Map() // day -> state not yet written
  /** @type {Map<string, ScanDay>} */
  const unread = new Map() // day -> state whose file (a restart's) is not read back yet: never written before it is
  /** @type {Buffer} */
  let salt = crypto.randomBytes(32)
  /** @type {Set<string>} */
  let seen = new Set() // the day's salt and its distinct hashes, in memory only, never written
  /** @type {Set<string>} */
  const readOnly = new Set() // days whose file exists but could not be read: counted in memory, the file never overwritten
  /** @type {Promise<void>|null} */
  let busy = null
  /** @type {AbortController|null} */
  let ctl = null
  /** @type {[string, ScanDay][]} */
  let inflight = []
  /** @type {ReturnType<typeof setInterval>|null} */
  let timer = null
  let busyAt = 0, lastPrune = -Infinity, writeWarned = false, readWarned = false, stallWarned = false
  const base = /** @type {string} */ (dir)
  /** Deletes every file dated before the cutoff, by its name's date, or by its mtime when its name has none. */
  function prune (today = dayOf(now())) {
    if (off) return 0
    const cut = cutoffOf(today, keepDays)
    const cutMs = Date.parse(cut + 'T00:00:00Z')
    let gone = 0
    /** @type {string[]} */
    let names = []
    try { names = fs.readdirSync(base) } catch (_) { return 0 }
    for (const f of names) {
      const p = path.join(base, f)
      const m = DATED.exec(f)
      let old = false
      if (m) old = m[1] < cut
      else { try { old = fs.statSync(p).mtimeMs < cutMs } catch (_) {} }
      if (old) { try { fs.rmSync(p, { force: true, recursive: true }); gone++ } catch (_) { log('[scans] an old file could not be deleted') } }
    }
    lastPrune = now()
    return gone
  }
  /** @param {string} day */
  const fileOf = (day) => path.join(base, `scans-${day}.json`)
  /**
   * The day's state in memory, made without touching the disk; a new day's file is read back by the next tick.
   * @param {string} day
   * @returns {ScanDay}
   */
  function dayState (day) {
    if (cur && cur.day === day) return cur
    cur = normalDay(day, null)
    unread.set(day, cur)
    // A new salt each day, and a new one at start: a day already counted before a restart cannot be joined.
    salt = crypto.randomBytes(32); seen = new Set()
    lastPrune = -Infinity // the next tick prunes what the new day put past its time
    return cur
  }
  /** Reads back each day's file not read yet, asynchronously, and adds it under memory's counts. */
  async function readBack () {
    for (const [day, st] of [...unread]) {
      /** @type {ScanDay|null} */
      let back = null
      let bad = false
      try { back = normalDay(day, JSON.parse(await io.readFile(fileOf(day), 'utf8'))); if (!back) bad = true } catch (/** @type {any} */ e) { bad = !(e && e.code === 'ENOENT') }
      // Only "no such file" means a fresh day. Any other failure leaves that day's file as it is: it may hold counts.
      if (bad) {
        readOnly.add(day)
        if (!readWarned) { readWarned = true; log('[scans] a day\'s file could not be read; that day is counted in memory only and its file left as it is') }
      }
      if (back) mergeInto(st, back, rowsPerDay)
      unread.delete(day)
      if (st.scans > 0) dirty.set(day, st)
    }
  }
  /**
   * Writes every day read back and not yet written. A failure puts them back for the next tick.
   * @param {AbortSignal} signal
   */
  async function write (signal) {
    // A day past the cutoff is never written back: the prune has deleted it, and its counts go with it.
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
        if (!writeWarned) { writeWarned = true; log('[scans] writing the day\'s counts failed; trying again on the next tick') }
      }
    }
  }
  /**
   * The timer's work. The prune runs first, on its own, every pruneMs (at once after a new day): it never waits for a
   * write. Then read back and write, one at a time; a write still running after writeDeadlineMs is aborted and its
   * days go back to be written on a later tick, so a stalled disk holds nothing.
   */
  function tick () {
    if (off) return Promise.resolve()
    if (now() - lastPrune >= pruneMs) prune()
    if (busy) {
      if (now() - busyAt < writeDeadlineMs) return busy
      ctl?.abort()
      for (const [day, st] of inflight) if (!dirty.has(day)) dirty.set(day, st)
      inflight = []
      busy = null
      if (!stallWarned) { stallWarned = true; log('[scans] a write ran past its deadline and was given up; trying again on the next tick') }
    }
    const c = ctl = new AbortController()
    busyAt = now()
    const p = (async () => {
      await readBack()
      await write(c.signal)
    })().catch(() => { if (!writeWarned) { writeWarned = true; log('[scans] the timer\'s work failed; trying again on the next tick') } }).finally(() => { if (busy === p) { busy = null; inflight = [] } })
    busy = p
    return p
  }
  // At start: a service that was down over a day's turn still deletes what is past its time; today's file, if a
  // restart left one, is read back by the first tick.
  if (!off) { try { fs.mkdirSync(base, { recursive: true, mode: 0o700 }); prune(); dayState(dayOf(now())) } catch (_) { off = true; log('[scans] the scans directory cannot be written; scans are not counted') } }
  if (!off && timers) { setImmediate(() => { tick() }); timer = setInterval(() => { tick() }, flushMs); timer.unref?.() }

  /**
   * Counts one scan, in memory only. Never throws, never touches the disk.
   * @param {object} s
   * @param {unknown} s.wallet
   * @param {unknown} [s.chains]
   * @param {string} s.source
   * @param {any} [s.sum]
   * @param {string} [s.verdict]
   * @param {string|null} [s.keyId] the partner key's id limitGate verified and charged for this scan, or null: a key
   *   in ownKeys makes the scan ours (the MCP watch's probe), whatever the wallet
   */
  function record ({ wallet, chains, source, sum, verdict, keyId = null }) {
    if (off) return false
    const w = String(wallet || '').toLowerCase()
    const tail = tailOf(w)
    if (!tail || !SCAN_SOURCES.includes(source)) return false
    try {
      const st = dayState(dayOf(now()))
      const cs = (Array.isArray(chains) ? chains : []).filter((c) => SCAN_CHAINS_KEPT.includes(c))
      // Ours: one of our wallets, or a scan on one of our own partner keys (the probe; never the wallet alone).
      const mine = ours.has(w) || (typeof keyId === 'string' && ourKeys.has(keyId))
      st.scans++
      st.by_source[source]++
      for (const c of cs) st.by_chain[c]++
      st.by_outcome[outcomeOf(sum, verdict)]++
      if (mine) st.own++
      else {
        const h = crypto.createHmac('sha256', salt).update(w).digest('hex').slice(0, 16)
        if (!seen.has(h)) { if (seen.size < distinctMax) { seen.add(h); st.wallets++ } else st.distinct_capped = true }
      }
      // The newest rows are kept: past the cap the oldest goes.
      st.rows.push({ tail, source, chains: cs, ...(mine ? { own: /** @type {true} */ (true) } : {}) })
      if (st.rows.length > rowsPerDay) { st.rows.shift(); st.rows_dropped++ }
      dirty.set(st.day, st)
      return true
    } catch (_) { return false }
  }

  /**
   * For /stats: the last `days` UTC days, oldest first, each with its counters, and the latest rows, newest first. Reads
   * only: no day before the cutoff is shown, and nothing is deleted here (the timer prunes).
   */
  function read ({ days = 14, rows = 50 } = {}) {
    if (off) return null
    const today = dayOf(now())
    const cut = cutoffOf(today, keepDays)
    const out = []
    for (let i = days - 1; i >= 0; i--) {
      const day = dayOf(Date.parse(today + 'T00:00:00Z') - i * DAY_MS)
      if (day < cut) continue
      const mem = dirty.get(day) || (cur && cur.day === day ? cur : null)
      /** @type {ScanDay|null} */
      let st = mem ? normalDay(day, mem) : null
      if (!st) { try { st = normalDay(day, JSON.parse(fs.readFileSync(fileOf(day), 'utf8'))) } catch (_) { st = normalDay(day, null) } }
      out.push(st)
    }
    /** @type {Array<ScanRow & { day: string }>} */
    const latest = []
    for (let i = out.length - 1; i >= 0 && latest.length < rows; i--) {
      for (let k = out[i].rows.length - 1; k >= 0 && latest.length < rows; k--) latest.push({ day: out[i].day, ...out[i].rows[k] })
    }
    /** @type {string[]} */
    let kept = []
    try { kept = /** @type {string[]} */ (fs.readdirSync(base).map((f) => FILE.exec(f)?.[1]).filter((d) => d && d >= cut)).sort() } catch (_) {}
    return { days: out.map(({ rows: r, ...d }) => d), rows: latest, kept_days: kept.length, oldest: kept[0] || null, keep_days: keepDays }
  }

  /** Stops the timer, reads back and writes what is left. */
  async function stop () {
    if (timer) clearInterval(timer)
    timer = null
    if (off) return
    if (busy) await Promise.race([busy, new Promise((r) => { const h = setTimeout(r, writeDeadlineMs); h.unref?.() })])
    if (busy) { busyAt = -Infinity } // a stalled write is given up by the tick below
    await tick()
  }

  return { record, read, prune, tick, stop, flush: tick, get on () { return !off } }
}
