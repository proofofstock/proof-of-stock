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

export const SCANS_KEEP_DAYS = 360
export const ROWS_PER_DAY = 5000
export const FLUSH_MS = 30_000
/** A write still running after this long is given up (aborted) so a stalled disk never holds the timer. */
export const WRITE_DEADLINE_MS = 60_000
export const PRUNE_MS = 3600_000
export const DISTINCT_MAX = 100_000
export const SCAN_SOURCES = Object.freeze(['site', 'api', 'mcp'])
export const SCAN_CHAINS_KEPT = Object.freeze(['base', 'robinhood'])
export const SCAN_OUTCOMES = Object.freeze(['lookalike', 'clean', 'unknown'])
/** The most of an address that is ever kept. */
export const TAIL_CHARS = 4
const FILE = /^scans-(\d{4}-\d{2}-\d{2})\.json$/
const DATED = /^scans-(\d{4}-\d{2}-\d{2})/
const WALLET = /^0x[0-9a-f]{40}$/
const TAIL = /^[0-9a-f]{4}$/
const DAY_MS = 864e5

const dayOf = (t) => new Date(t).toISOString().slice(0, 10)
const int = (v) => (Number.isInteger(v) && v >= 0 ? v : 0)
const zeros = (keys) => Object.fromEntries(keys.map((k) => [k, 0]))
/** The day before which a file is gone, for a given today: SCANS_KEEP_DAYS whole days are kept, today included. */
export const cutoffOf = (today, keepDays = SCANS_KEEP_DAYS) => dayOf(Date.parse(today + 'T00:00:00Z') - (keepDays - 1) * DAY_MS)
/** The one thing kept of an address: its last four hex characters. Anything else is null. */
export const tailOf = (w) => { const x = String(w || '').toLowerCase(); return WALLET.test(x) ? x.slice(-TAIL_CHARS) : null }
/** The outcome a scan is counted under, from its summary and the wallet's verdict. */
export function outcomeOf (sum, verdict) {
  if (sum && int(sum.lookalike) > 0) return 'lookalike'
  return verdict === 'clean' || verdict === 'empty' ? 'clean' : 'unknown'
}

/** A day's state, read from its file or new, every field checked: what is off its form is dropped. */
export function normalDay (day, j) {
  const o = { day, scans: 0, by_source: zeros(SCAN_SOURCES), by_chain: zeros(SCAN_CHAINS_KEPT), by_outcome: zeros(SCAN_OUTCOMES), own: 0, wallets: 0, distinct_restarted: false, distinct_capped: false, rows: [], rows_dropped: 0 }
  if (!j || typeof j !== 'object') return o
  o.scans = int(j.scans); o.own = int(j.own); o.wallets = int(j.wallets); o.rows_dropped = int(j.rows_dropped)
  o.distinct_restarted = j.distinct_restarted === true; o.distinct_capped = j.distinct_capped === true
  for (const [k, keys] of [['by_source', SCAN_SOURCES], ['by_chain', SCAN_CHAINS_KEPT], ['by_outcome', SCAN_OUTCOMES]]) for (const x of keys) o[k][x] = int(j[k]?.[x])
  if (Array.isArray(j.rows)) {
    o.rows = j.rows.slice(-ROWS_PER_DAY).map(rowOf).filter(Boolean)
  }
  return o
}
/** One row as it is kept: the four-character tail, the source, the chains, own. Nothing else passes. */
function rowOf (r) {
  if (!r || !TAIL.test(r.tail) || !SCAN_SOURCES.includes(r.source)) return null
  const chains = (Array.isArray(r.chains) ? r.chains : []).filter((c) => SCAN_CHAINS_KEPT.includes(c))
  return { tail: r.tail, source: r.source, chains, ...(r.own === true ? { own: true } : {}) }
}

/** Adds a day's state read back from its file (`base`) under what memory counted since (`st`). */
function mergeInto (st, base, rowsPerDay) {
  st.scans += base.scans; st.own += base.own; st.wallets += base.wallets
  for (const k of ['by_source', 'by_chain', 'by_outcome']) for (const x of Object.keys(st[k])) st[k][x] += base[k][x]
  st.distinct_capped = st.distinct_capped || base.distinct_capped
  // Memory counted with a new salt: a wallet on both sides counts twice.
  st.distinct_restarted = st.distinct_restarted || base.distinct_restarted || base.scans > 0
  const rows = [...base.rows, ...st.rows]
  st.rows_dropped += base.rows_dropped + Math.max(0, rows.length - rowsPerDay)
  st.rows = rows.slice(-rowsPerDay)
}

/**
 * @param {object} o
 * @param {string|null} o.dir  where the day files live; null keeps nothing
 * @param {string[]} [o.own]   our own wallets: marked `own`, left out of the distinct count
 * @param {Function} [o.now]
 * @param {Function} [o.log]   fixed words only: never an address
 * @param {boolean} [o.timers] the timer (unref'd); a test turns it off and calls tick() and stop()
 * @param {object} [o.io]       { readFile, writeFile, rename } (fs.promises); a test gives a stalled one
 */
export function createScanLog ({ dir = null, own = [], now = Date.now, log = () => {}, keepDays = SCANS_KEEP_DAYS, rowsPerDay = ROWS_PER_DAY, distinctMax = DISTINCT_MAX, timers = true, flushMs = FLUSH_MS, pruneMs = PRUNE_MS, writeDeadlineMs = WRITE_DEADLINE_MS, io = fs.promises } = {}) {
  let off = !dir
  const ours = new Set(own.map((w) => String(w).toLowerCase()).filter((w) => WALLET.test(w)))
  let cur = null // the current day's state, in memory
  const dirty = new Map() // day -> state not yet written
  const unread = new Map() // day -> state whose file (a restart's) is not read back yet: never written before it is
  let salt = null, seen = null // the day's salt and its distinct hashes, in memory only, never written
  const readOnly = new Set() // days whose file exists but could not be read: counted in memory, the file never overwritten
  let busy = null, busyAt = 0, ctl = null, inflight = [], lastPrune = -Infinity, timer = null, writeWarned = false, readWarned = false, stallWarned = false
  /** Deletes every file dated before the cutoff, by its name's date, or by its mtime when its name has none. */
  function prune (today = dayOf(now())) {
    if (off) return 0
    const cut = cutoffOf(today, keepDays)
    const cutMs = Date.parse(cut + 'T00:00:00Z')
    let gone = 0, names = []
    try { names = fs.readdirSync(dir) } catch (_) { return 0 }
    for (const f of names) {
      const p = path.join(dir, f)
      const m = DATED.exec(f)
      let old = false
      if (m) old = m[1] < cut
      else { try { old = fs.statSync(p).mtimeMs < cutMs } catch (_) {} }
      if (old) { try { fs.rmSync(p, { force: true, recursive: true }); gone++ } catch (_) { log('[scans] an old file could not be deleted') } }
    }
    lastPrune = now()
    return gone
  }
  const fileOf = (day) => path.join(dir, `scans-${day}.json`)
  /** The day's state in memory, made without touching the disk; a new day's file is read back by the next tick. */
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
      let base = null, bad = false
      try { base = normalDay(day, JSON.parse(await io.readFile(fileOf(day), 'utf8'))); if (!base) bad = true } catch (e) { bad = !(e && e.code === 'ENOENT') }
      // Only "no such file" means a fresh day. Any other failure leaves that day's file as it is: it may hold counts.
      if (bad) {
        readOnly.add(day)
        if (!readWarned) { readWarned = true; log('[scans] a day\'s file could not be read; that day is counted in memory only and its file left as it is') }
      }
      if (base) mergeInto(st, base, rowsPerDay)
      unread.delete(day)
      if (st.scans > 0) dirty.set(day, st)
    }
  }
  /** Writes every day read back and not yet written. A failure puts them back for the next tick. */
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
      ctl.abort()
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
  if (!off) { try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); prune(); dayState(dayOf(now())) } catch (_) { off = true; log('[scans] the scans directory cannot be written; scans are not counted') } }
  if (!off && timers) { setImmediate(() => { tick() }); timer = setInterval(() => { tick() }, flushMs); timer.unref?.() }

  /** Counts one scan, in memory only. Never throws, never touches the disk. */
  function record ({ wallet, chains, source, sum, verdict }) {
    if (off) return false
    const w = String(wallet || '').toLowerCase()
    const tail = tailOf(w)
    if (!tail || !SCAN_SOURCES.includes(source)) return false
    try {
      const st = dayState(dayOf(now()))
      const cs = (Array.isArray(chains) ? chains : []).filter((c) => SCAN_CHAINS_KEPT.includes(c))
      const mine = ours.has(w)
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
      st.rows.push({ tail, source, chains: cs, ...(mine ? { own: true } : {}) })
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
      let st = mem ? normalDay(day, mem) : null
      if (!st) { try { st = normalDay(day, JSON.parse(fs.readFileSync(fileOf(day), 'utf8'))) } catch (_) { st = normalDay(day, null) } }
      out.push(st)
    }
    const latest = []
    for (let i = out.length - 1; i >= 0 && latest.length < rows; i--) {
      for (let k = out[i].rows.length - 1; k >= 0 && latest.length < rows; k--) latest.push({ day: out[i].day, ...out[i].rows[k] })
    }
    let kept = []
    try { kept = fs.readdirSync(dir).map((f) => FILE.exec(f)?.[1]).filter((d) => d && d >= cut).sort() } catch (_) {}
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
