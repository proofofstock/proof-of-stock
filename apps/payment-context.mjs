// apps/payment-context.mjs: what each x402 payment was for (owner, 22.12). An external wallet paid and nothing
// said why. Per payment this keeps only:
//   1. the trigger: the route template or MCP tool whose request carried the payment (`/api/simulate`, `mcp:scan_wallet`),
//      never a query, an address, a token id or any other value a caller chose;
//   2. the client family: User-Agent mapped to a closed list (clientFamily), never the string itself;
//   3. for a pass, how it was used over its window: units charged and calls per route template, counters only;
//   4. the payer's last four hex characters, `own` for our own wallets (FIRST_PARTY_PAYERS), the settlement transaction
//      (public on chain), the price and the kind (pass, history, key30, case).
// When a pass ends a second line goes to the owner's payment alert outbox (scripts/stocks/paid-alert.mjs): units used of
// the pass's total and the top routes. A key30 or case payment has no window: its line says how the paid request was
// answered.
//
// ⚠ NO IP, NO CLIENT KEY, NO USER-AGENT, NO FULL ADDRESS IN THE RECORD. The client key (an IP, or its /56) binds a live
//   pass to its counters in memory only; the record never holds it. recordOf is the one way a record is written: every
//   field checked, anything else dropped.
// ⚠ 360 DAYS, THEN GONE, as the wallet scans (apps/wallet-scan-log.mjs): records older than KEEP_DAYS are pruned on
//   every write and every tick.
// ⚠ FILE SAFETY. One JSON file beside the payment ledger (STP_X402_STATE's directory, 0700), read without following a
//   link and only as a regular file, written whole through a fresh temporary file (O_EXCL, O_NOFOLLOW, 0600), fsync and
//   a rename. A file that exists and cannot be read is never overwritten: the process keeps its records in memory only.
// ⚠ NEVER A WRITE ON THE REQUEST PATH (review of #708). A payment, its receipt, a pass's use and a key30 answer only
//   change memory and mark it dirty; the tick (every FLUSH_MS) writes the file and sends what is due. A crash loses at
//   most FLUSH_MS of it; the payment's first line is already in the outbox, written by stp-web.
// ⚠ EACH END LINE ONCE. The record is marked `sent` and written BEFORE its line goes to the outbox: a record that cannot
//   be written sends nothing (tried again next tick), so a broken disk never repeats a line. A process that dies between
//   the two loses that one line. The outbox line carries its own ref (endRefOf), and paid-alert says a ref once.
// ⚠ RESTARTS. Counters are written every FLUSH_MS and at a stop. A pass still live after a restart is found again by its
//   end time (the payment module's passUntil for the caller's key), never by a stored key. A pass that ended while the
//   process was down gets its line on start, marked partial when the stop was not clean. A key30 or case payment whose
//   answer was not seen before a restart is marked lost, never said.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { appendPaid } from '../scripts/stocks/paid-alert.mjs'
import { isPayName } from '../scripts/lib/payment-names.mjs'

export const KEEP_DAYS = 360
export const FLUSH_MS = 30_000
export const RECORDS_MAX = 20_000
/** Route templates counted per pass; past this the rest count under `other`. */
export const ROUTES_PER_PASS = 40
/** How many routes the end line names. */
export const TOP_ROUTES = 5
/** A key30 or case answer not seen within this long is lost (its client went away and nothing finished the request). */
export const NAMED_WAIT_MS = 10 * 60e3
export const PAYMENT_KINDS = Object.freeze(['pass', 'history', 'key30', 'case'])
export const CLIENT_FAMILIES = Object.freeze(['x402-fetch', 'x402-axios', 'x402-python', 'x402-other', 'mcp-client', 'python-httpx', 'python-requests', 'python-aiohttp', 'python-other', 'node-fetch', 'axios', 'go-http', 'curl', 'wget', 'bot', 'browser', 'none', 'other'])
export const END_STATES = Object.freeze(['open', 'sent', 'unsent', 'lost'])
/** A route template as kept: a path of plain words and placeholders, or an MCP tool or method. */
const REF_RE = /^[0-9a-f]{32}$/
const TX_RE = /^0x[0-9a-f]{64}$/
const WALLET_RE = /^0x[0-9a-f]{40}$/
const TAIL_RE = /^[0-9a-f]{4}$/
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/
const DAY_MS = 864e5

/**
 * The client family of a User-Agent: one value of CLIENT_FAMILIES, nothing of the string itself. Order matters: an x402
 * library names itself beside its HTTP stack, an MCP client beside its runtime, a crawler beside "Mozilla".
 */
export function clientFamily (ua) {
  const s = String(ua ?? '').slice(0, 512)
  if (!s.trim()) return 'none'
  if (/x402[-_ ]?fetch/i.test(s)) return 'x402-fetch'
  if (/x402[-_ ]?axios/i.test(s)) return 'x402-axios'
  if (/x402/i.test(s)) return /python|httpx|requests|aiohttp/i.test(s) ? 'x402-python' : 'x402-other'
  if (/claude|anthropic|\bmcp\b|mcp[-_/]|model.?context.?protocol|cursor\/|cline|windsurf|smithery|mcp-remote|goose/i.test(s)) return 'mcp-client'
  if (/python-httpx/i.test(s)) return 'python-httpx'
  if (/python-requests/i.test(s)) return 'python-requests'
  if (/aiohttp/i.test(s)) return 'python-aiohttp'
  if (/python/i.test(s)) return 'python-other'
  if (/^node$|node-fetch|undici/i.test(s)) return 'node-fetch'
  if (/axios/i.test(s)) return 'axios'
  if (/go-http-client/i.test(s)) return 'go-http'
  if (/^curl\//i.test(s)) return 'curl'
  if (/^wget\//i.test(s)) return 'wget'
  if (/bot\b|bot\/|crawl|spider|slurp|headlesschrome|phantomjs/i.test(s)) return 'bot'
  if (/^mozilla\//i.test(s)) return 'browser'
  return 'other'
}

// The names a trigger may carry live in scripts/lib/payment-names.mjs, shared with the payment alert.
export { ROUTES, ROUTE_PREFIXES, routeOfPath, MCP_METHODS, MCP_TOOLS, isPayName } from '../scripts/lib/payment-names.mjs'

/** A trigger or route as kept, or null: only a name of scripts/lib/payment-names.mjs, never a path a caller chose. */
export const triggerOf = (t) => (isPayName(t) ? t : null)
/** The one thing kept of a payer: its last four hex characters. */
export const tailOf = (w) => { const x = String(w || '').toLowerCase(); return WALLET_RE.test(x) ? x.slice(-4) : null }
/** The ref of a payment's end line in the outbox: its own, so paid-alert never takes it for the payment's first line. */
export const endRefOf = (ref) => crypto.createHash('sha256').update('pos-payment-end\n' + ref).digest('hex').slice(0, 32)
/** The day before which a record is gone, for a given now. */
export const cutoffMs = (t, keepDays = KEEP_DAYS) => t - keepDays * DAY_MS

const int = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0)
/** Route counts as kept: templates only, counts only, at most ROUTES_PER_PASS of them. */
function routesOf (o) {
  const out = {}
  if (!o || typeof o !== 'object' || Array.isArray(o)) return out
  let n = 0
  for (const [k, v] of Object.entries(o)) {
    if (!(k === 'other' || triggerOf(k)) || !(int(v) > 0)) continue
    if (n >= ROUTES_PER_PASS) { out.other = (out.other || 0) + int(v); continue }
    out[k] = int(v); n++
  }
  return out
}

/** A record as it may be kept: these fields only, each checked, or null. The client key and the UA never pass. */
export function recordOf (r) {
  if (!r || typeof r !== 'object' || !REF_RE.test(String(r.ref)) || !ISO_RE.test(String(r.at)) || !Number.isFinite(Date.parse(r.at))) return null
  if (!PAYMENT_KINDS.includes(r.kind)) return null
  const o = {
    ref: r.ref, at: r.at, kind: r.kind,
    price_atomic: typeof r.price_atomic === 'string' && /^[0-9]{1,30}$/.test(r.price_atomic) ? r.price_atomic : null,
    trigger: triggerOf(r.trigger),
    client: CLIENT_FAMILIES.includes(r.client) ? r.client : null,
    payer4: typeof r.payer4 === 'string' && TAIL_RE.test(r.payer4) ? r.payer4 : null,
    own: r.own === true,
    tx: typeof r.tx === 'string' && TX_RE.test(r.tx) ? r.tx : null,
    end: END_STATES.includes(r.end) ? r.end : 'open',
  }
  if (r.kind === 'pass' || r.kind === 'history') {
    o.until = Number.isSafeInteger(r.until) && r.until > 0 ? r.until : null
    o.total = int(r.total) || null
    o.units = int(r.units)
    o.calls = int(r.calls)
    o.routes = routesOf(r.routes)
  } else {
    o.status = Number.isInteger(r.status) && r.status >= 100 && r.status <= 599 ? r.status : null
  }
  if (typeof r.ended_at === 'string' && ISO_RE.test(r.ended_at)) o.ended_at = r.ended_at
  if (r.partial === true) o.partial = true
  return o
}

/** The top routes of a pass, most calls first, ties by name: [[template, calls], ...]. */
export function topRoutes (routes, n = TOP_ROUTES) {
  return Object.entries(routes || {}).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n)
}

/** The outbox event for a record's end (scripts/stocks/paid-alert.mjs paidEvent checks it again). */
export function endEventOf (r, t) {
  const base = { kind: 'payment_end', ref: endRefOf(r.ref), paid_ref: r.ref, at: new Date(t).toISOString(), offer: r.kind, ...(r.client ? { client: r.client } : {}), ...(r.own ? { own: true } : {}) }
  if (r.kind === 'pass' || r.kind === 'history') return { ...base, used: r.units, ...(r.total ? { total: r.total } : {}), calls: r.calls, routes: topRoutes(r.routes), ...(r.partial ? { partial: true } : {}) }
  return { ...base, ...(r.status ? { status: r.status } : {}) }
}

// Open a file without following a link, and only a regular file (O_NOFOLLOW where the platform has it; lstat as well).
const NOFOLLOW = fs.constants.O_NOFOLLOW || 0
function openPlain (file, flags, mode) {
  let st = null
  try { st = fs.lstatSync(file) } catch (e) { if (!e || e.code !== 'ENOENT') throw e }
  if (st && !st.isFile()) throw Object.assign(new Error('not a regular file'), { code: 'ENOTREG' })
  // O_NONBLOCK: a FIFO planted in its place cannot hold the open (lstat refuses it first; this covers the race).
  const fd = fs.openSync(file, flags | NOFOLLOW | (fs.constants.O_NONBLOCK || 0), mode)
  if (!fs.fstatSync(fd).isFile()) { fs.closeSync(fd); throw Object.assign(new Error('not a regular file'), { code: 'ENOTREG' }) }
  return fd
}
/** The file's records, [] when it does not exist; throws when it exists and cannot be read as ours. */
export function readRecords (file) {
  let fd
  try { fd = openPlain(file, fs.constants.O_RDONLY) } catch (e) { if (e && e.code === 'ENOENT') return { records: [], clean: true }; throw e }
  let raw
  try { raw = fs.readFileSync(fd, 'utf8') } finally { fs.closeSync(fd) }
  const j = JSON.parse(raw)
  if (!j || typeof j !== 'object' || !Array.isArray(j.records)) throw new Error('not { records: [] }')
  return { records: j.records.map(recordOf).filter(Boolean), clean: j.clean === true }
}
/** Written whole: a fresh temporary file (never one left there, never through a link), fsync, rename. */
export function writeRecords (file, records, { clean = false } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | NOFOLLOW, 0o600)
  try {
    fs.writeSync(fd, JSON.stringify({ v: 1, clean, records }) + '\n')
    fs.fsyncSync(fd)
  } catch (e) { fs.closeSync(fd); try { fs.unlinkSync(tmp) } catch (_) {} throw e }
  fs.closeSync(fd)
  try { fs.renameSync(tmp, file) } catch (e) { try { fs.unlinkSync(tmp) } catch (_) {} throw e }
  // The rename itself made durable: the directory's entry is flushed too. Not every platform opens a directory (Windows).
  let dfd = null
  try { dfd = fs.openSync(path.dirname(file), fs.constants.O_RDONLY); fs.fsyncSync(dfd) } catch (_) {} finally { if (dfd != null) try { fs.closeSync(dfd) } catch (_) {} }
}

/** The settlement receipt the module hands back (x402 v1 X-PAYMENT-RESPONSE, base64 JSON): its transaction and payer. */
export function receiptOf (r) {
  let tx = null, payer = null
  try {
    const j = JSON.parse(Buffer.from(String(r?.header || ''), 'base64').toString('utf8'))
    if (j && typeof j === 'object') { tx = String(j.transaction || '').toLowerCase(); payer = String(j.payer || '').toLowerCase() }
  } catch (_) {}
  if (!payer && r?.payer) payer = String(r.payer).toLowerCase()
  return { tx: TX_RE.test(tx || '') ? tx : null, payer: WALLET_RE.test(payer || '') ? payer : null }
}

/**
 * @param {object} o
 * @param {string|null} o.file   the records file; null keeps them in memory only
 * @param {string} [o.outbox]    the payment alert outbox (STP_X402_PAID_OUTBOX); empty sends no end line
 * @param {string[]} [o.own]     our own wallets (FIRST_PARTY_PAYERS), marked `own`
 * @param {number} [o.passTotal] units a pass buys (passMinutes × passRate)
 * @param {Function} [o.now] @param {Function} [o.log] fixed words, refs and counts only
 * @param {Function} [o.append]  (outbox, event) => boolean; appendPaid by default
 * @param {Function} [o.write]   (file, records, opts); writeRecords by default (a test gives a failing one)
 * @param {boolean} [o.timers]   the tick timer (unref'd); a test calls tick() itself
 */
export function createPaymentContext ({ file = null, outbox = '', own = [], passTotal = null, now = Date.now, log = () => {}, append = appendPaid, write = writeRecords, timers = true, flushMs = FLUSH_MS, keepDays = KEEP_DAYS, refOfTx = null } = {}) {
  const ours = new Set(own.map((w) => String(w).toLowerCase()).filter((w) => WALLET_RE.test(w)))
  const als = new AsyncLocalStorage()
  const byRef = new Map() // ref -> record (as recordOf keeps it)
  const live = new Map() // client key -> ref of its live pass: memory only, never written
  const missed = new Map() // client key -> the end time no open record had: not looked for again (memory only, bounded)
  const answeredDue = new Set() // key30/case refs whose request was answered: their line goes on the next tick
  // A purchase answered "pending" (settlement broadcast, no receipt yet): its trigger and client by transaction, so the
  // module's later grant, outside any request, is still labelled (a history pass stays history). Memory only, bounded.
  const pendingByTx = new Map() // tx -> { trigger, client, at }
  let readOnly = false, dirty = false, timer = null, writeWarned = false
  let partialOnLoad = false

  if (file) {
    try {
      const { records, clean } = readRecords(file)
      for (const r of records) byRef.set(r.ref, r)
      partialOnLoad = !clean
    } catch (_) {
      readOnly = true
      log('[payments] ALERT the payment context file could not be read; it is left as it is and this process keeps payments in memory only')
    }
  }

  function prune () {
    const cut = cutoffMs(now(), keepDays)
    let gone = 0
    for (const [ref, r] of byRef) if (Date.parse(r.at) < cut) { byRef.delete(ref); gone++ }
    if (byRef.size > RECORDS_MAX) for (const ref of [...byRef.keys()].slice(0, byRef.size - RECORDS_MAX)) { byRef.delete(ref); gone++ }
    if (gone) dirty = true
    return gone
  }
  /** Writes every record now. True when written (or nothing is kept on disk). */
  function save ({ clean = false } = {}) {
    if (!file || readOnly) { dirty = false; return true }
    prune()
    try {
      write(file, [...byRef.values()].map(recordOf).filter(Boolean), { clean })
      dirty = false; writeWarned = false
      return true
    } catch (e) {
      if (!writeWarned) { writeWarned = true; log(`[payments] ALERT the payment context file could not be written (${String(e && e.code || 'error').slice(0, 20)}); end lines wait until it can`) }
      return false
    }
  }

  /**
   * Ends every record given that is still open: all marked, written ONCE, then their lines appended (review of #708: one
   * rewrite and fsync per tick, not per line). A write that fails ends none of them (they stay open, tried next tick), so
   * nothing is said that the file does not hold. A line the outbox refuses marks its record unsent, never tried again.
   */
  function endAll (rs, t, { partial = false } = {}) {
    const due = [...new Set(rs)].filter((r) => r && r.end === 'open')
    if (!due.length) return 0
    const was = due.map((r) => ({ ended_at: r.ended_at, partial: r.partial }))
    for (const r of due) { r.end = 'sent'; r.ended_at = new Date(t).toISOString(); if (partial) r.partial = true }
    if (!save()) {
      due.forEach((r, i) => { r.end = 'open'; r.ended_at = was[i].ended_at; if (!was[i].partial) delete r.partial })
      return 0
    }
    if (!outbox) return due.length
    let refused = 0
    for (const r of due) {
      let ok = false
      try { ok = append(outbox, endEventOf(r, t)) === true } catch (_) { ok = false }
      if (!ok) { r.end = 'unsent'; refused++; log(`[payments] ALERT the end line of payment ref ${r.ref} could not go to the outbox; it is not tried again`) }
    }
    if (refused) save()
    return due.length - refused
  }

  // On start: what a restart left. A pass already over gets its line (partial unless the last stop was clean); a key30 or
  // case answer not seen is lost.
  function settleLeftovers () {
    const t = now()
    const over = []
    for (const r of byRef.values()) {
      if (r.end !== 'open') continue
      if (r.kind === 'pass' || r.kind === 'history') {
        if (partialOnLoad) r.partial = true
        if (r.until != null && r.until <= t) over.push(r)
      } else { r.end = 'lost'; dirty = true; log(`[payments] payment ref ${r.ref}: its answer was not seen before a restart; marked lost`) }
    }
    endAll(over, t, { partial: partialOnLoad })
    // Written once on start whatever was found: the file now says clean:false until the next clean stop.
    save()
  }
  settleLeftovers()

  /** Every tick: passes whose window is over get their line; key30/case answers never seen are lost; counters written. */
  function tick () {
    const t = now()
    for (const [k, until] of missed) if (until <= t) missed.delete(k)
    for (const [tx, p] of pendingByTx) if (t - p.at > 3600e3) pendingByTx.delete(tx)
    const due = []
    for (const ref of answeredDue) { const r = byRef.get(ref); if (r && r.end === 'open') due.push(r) }
    for (const r of byRef.values()) {
      if (r.end !== 'open') continue
      if ((r.kind === 'pass' || r.kind === 'history') && r.until != null && r.until <= t) due.push(r)
      else if ((r.kind === 'key30' || r.kind === 'case') && !answeredDue.has(r.ref) && t - Date.parse(r.at) > NAMED_WAIT_MS) { r.end = 'lost'; dirty = true }
    }
    // One write for every line due this tick, and for the counters with it.
    if (due.length) endAll(due, t)
    for (const [key, ref] of live) { const r = byRef.get(ref); if (!r || r.end !== 'open') live.delete(key) }
    for (const ref of [...answeredDue]) { const r = byRef.get(ref); if (!r || r.end !== 'open') answeredDue.delete(ref) }
    if (prune() || dirty) save()
  }

  return {
    /**
     * Runs a purchase with what this payment was for. `info`: { trigger, ua, key }. The module's onPaid hook, called
     * inside, reads it back (onPaid below); `ua` becomes a family at once and is not kept.
     */
    run (info, fn) {
      const store = { trigger: triggerOf(info?.trigger), client: clientFamily(info?.ua), key: info?.key == null ? null : String(info.key), refs: [] }
      return als.run(store, fn)
    },
    /**
     * The module's onPaid event, given the request's trigger and client family: the event to append to the outbox, and
     * a new record. Outside a purchase this process started (a late settlement found by the module's own watcher), the
     * trigger and client are not known and are left out.
     */
    onPaid (e) {
      let store = als.getStore() || null
      const ref = String(e?.ref || '')
      if (!REF_RE.test(ref)) return e
      if (store) store.refs.push(ref)
      else if (typeof refOfTx === 'function') {
        // A grant outside a request: a settlement this process saw answered as pending, found again by its transaction.
        for (const [tx, p] of pendingByTx) {
          let hit = null
          try { hit = refOfTx(tx) } catch (_) { hit = null }
          if (hit === ref) { store = { trigger: p.trigger, client: p.client, key: null, refs: [] }; pendingByTx.delete(tx); break }
        }
      }
      if (!byRef.has(ref)) {
        const offer = e.offer
        const kind = offer === 'key30' ? 'key30' : offer === 'case' ? 'case' : store?.trigger === '/api/history/series' ? 'history' : 'pass'
        const atomic = typeof e.atomic === 'string' && /^[0-9]{1,30}$/.test(e.atomic) ? e.atomic : null
        const total = kind === 'pass' || kind === 'history' ? (Number.isSafeInteger(e.passMinutes * e.passRate) && e.passMinutes * e.passRate > 0 ? e.passMinutes * e.passRate : passTotal) : null
        const at = ISO_RE.test(String(e.at)) ? e.at : new Date(now()).toISOString()
        // The window as the event names it (from the grant's time); settled() takes the module's own end time, which also
        // counts a pass stacked on a live one. Without terms, a pass never ends on its own: NAMED_WAIT_MS past its start.
        const until = total && Number.isSafeInteger(e.passMinutes) && e.passMinutes > 0 ? Date.parse(at) + e.passMinutes * 60e3 : Date.parse(at) + NAMED_WAIT_MS
        const r = recordOf({ ref, at, kind, price_atomic: atomic, trigger: store?.trigger, client: store?.client, total, until: kind === 'pass' || kind === 'history' ? until : undefined, units: 0, calls: 0, routes: {}, end: 'open' })
        if (r) { byRef.set(ref, r); dirty = true }
      }
      const r = byRef.get(ref)
      return { ...e, ...(r?.trigger ? { trigger: r.trigger } : {}), ...(r?.client ? { client: r.client } : {}) }
    },
    /**
     * After a purchase answered ok: the receipt's transaction and payer (its last four only) go on the payment's record,
     * and a pass is bound to the caller's key in memory, with its end time. `until`: the module's passUntil for the key.
     * A second pass bought while one is live ends the first now.
     */
    settled (r, { until = null } = {}) {
      const store = als.getStore() || null
      if (!store || !r || r.ok !== true || !store.refs.length) return null
      const { tx, payer } = receiptOf(r)
      const t = now()
      let rec = null
      for (const ref of store.refs) {
        rec = byRef.get(ref)
        if (!rec) continue
        if (tx && !rec.tx) rec.tx = tx
        if (payer && !rec.payer4) { rec.payer4 = tailOf(payer); rec.own = ours.has(payer) }
        if ((rec.kind === 'pass' || rec.kind === 'history') && rec.end === 'open') {
          if (Number.isSafeInteger(until) && until > t) rec.until = until
          if (store.key) {
            // A second pass bought while one is live: the first ends now, its line on the next tick.
            const prior = live.get(store.key)
            const p = prior && prior !== ref ? byRef.get(prior) : null
            if (p && p.end === 'open') p.until = t
            live.set(store.key, ref)
          }
        }
      }
      dirty = true
      return rec
    },
    /** A key30 or case payment's paid request answered with this status: its one end line. */
    answered (ref, status) {
      const r = byRef.get(String(ref || ''))
      if (!r || (r.kind !== 'key30' && r.kind !== 'case') || r.end !== 'open') return false
      r.status = Number.isInteger(status) ? status : null
      answeredDue.add(r.ref); dirty = true
      return true
    },
    /** A purchase answered pending: remember its trigger and client by its transaction (see pendingByTx). */
    pending (r) {
      const store = als.getStore() || null
      const { tx } = receiptOf(r)
      if (!store || !tx) return false
      if (pendingByTx.size >= 1000) pendingByTx.delete(pendingByTx.keys().next().value)
      pendingByTx.set(tx, { trigger: store.trigger, client: store.client, at: now() })
      return true
    },
    /** The refs the current purchase was paid with (inside run()). */
    refsNow: () => [...(als.getStore()?.refs || [])],
    /**
     * Units charged and one call on a route, for the caller's live pass. `until`: the module's passUntil for the key, which
     * finds a pass again after a restart (by its end time, never by a stored key). Counters in memory, written by tick.
     */
    use (key, route, units, until = null) {
      const k = String(key || '')
      if (!k) return false
      let ref = live.get(k)
      if (!ref && Number.isSafeInteger(until) && until > now() && missed.get(k) !== until) {
        const bound = new Set(live.values())
        for (const r of byRef.values()) if (r.end === 'open' && r.until === until && (r.kind === 'pass' || r.kind === 'history') && !bound.has(r.ref)) { ref = r.ref; live.set(k, ref); break }
        if (!ref) { if (missed.size >= 10_000) missed.delete(missed.keys().next().value); missed.set(k, until) }
      }
      const r = ref ? byRef.get(ref) : null
      if (!r || r.end !== 'open') return false
      const route_ = triggerOf(route) || 'other'
      r.units += int(units); r.calls += 1
      if (Object.hasOwn(r.routes, route_) || Object.keys(r.routes).length < ROUTES_PER_PASS) r.routes[route_] = (r.routes[route_] || 0) + 1
      else r.routes.other = (r.routes.other || 0) + 1
      dirty = true
      return true
    },
    tick,
    start () { if (timers && !timer) { timer = setInterval(() => { try { tick() } catch (_) {} }, flushMs); timer.unref() } },
    /** A stop: counters written with the clean mark, so a pass still live is not called partial after the restart. */
    stop () { if (timer) { clearInterval(timer); timer = null } return save({ clean: true }) },
    /** For the tests and the owner: the records as kept. */
    records: () => [...byRef.values()].map(recordOf).filter(Boolean),
    readOnly: () => readOnly,
  }
}
