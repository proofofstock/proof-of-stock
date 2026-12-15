// apps/signals-store.mjs: the signal feed's store (evm/core/stocks/signals.mjs). Signals are derived from the archives
// the site already holds; the store gives each new one a sequence number the moment it first sees it, and the feed's
// cursor is that number. A cursor on the sequence, not on the fact's time: a fact the archives learn late (a recorder
// run that finished after the refresh, a list the locks released an hour later) still reaches a reader whose cursor
// has moved past its time.
//
// ⚠ A WINDOW, NOT AN ARCHIVE. The store keeps RETAIN_DAYS of signals; the archives keep everything and stay the
//   record. Older facts are answered by the routes they came from (each signal's evidence link).
// ⚠ ONE EPOCH PER STORE. A store that starts without its file (none configured, lost, unreadable) is a new epoch, and
//   a cursor from another epoch is answered from the start of the reader's window with `cursor_reset: true`, never
//   silently matched against numbers that now mean other signals.
// ⚠ DURABLE ONLY WITH A DIRECTORY. On the host STP_SIGNALS_DIR (deployment/systemd/stp-web.service); without one the
//   store lives in memory and a restart is a new epoch.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { matches, cursorOf, parseCursor } from '../evm/core/stocks/signals.mjs'

export const RETAIN_DAYS = 7
export const STORE_FILE = 'signals-state.json'
/** The most signals held; past it the oldest go first. A day of normal traffic is a small fraction of it. */
export const STORE_MAX = 20000

/** Writes a JSON file whole or not at all: a temporary file, flushed, then renamed over it. Mode 0600. */
export function writeAtomic (file, obj) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  const fd = fs.openSync(tmp, 'w', 0o600)
  try { fs.writeSync(fd, JSON.stringify(obj)); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  fs.renameSync(tmp, file)
  // The rename itself, flushed where the system allows a directory to be opened (not on Windows).
  try { const d = fs.openSync(path.dirname(file), 'r'); try { fs.fsyncSync(d) } finally { fs.closeSync(d) } } catch (_) { /* best effort */ }
}

/** How many evicted ids are remembered, so an evicted fact is never numbered again while the archives still give it. */
export const EVICTED_MAX = 100000
/** A fact dated further ahead than this is not taken: a clock or a source that lies about time does not jump the feed. */
export const FUTURE_SLACK_MS = 3600e3

export function createSignalStore ({ dir = null, now = () => Date.now(), log = () => {}, retainMs = RETAIN_DAYS * 86400e3, max = STORE_MAX } = {}) {
  let epoch = crypto.randomBytes(8).toString('hex'), hw = 0
  let list = [] // oldest first, by seq
  let byId = new Map()
  // Each held signal's fact time and intake time as numbers, beside `list` and in its order: a page is read with
  // comparisons of numbers and binary searches, never by parsing every held signal's dates on every request.
  let atMs = new Float64Array(0), seenMs = new Float64Array(0)
  const reindex = () => {
    atMs = Float64Array.from(list, (x) => Date.parse(x.at))
    // The intake time never goes back in `list` order, even if the clock did: the visible signals stay a prefix. A time
    // that does not parse (a hand-edited file) counts as the one before it, never as NaN: NaN would carry through the
    // running maximum and blank every page from that signal on (outside review, 01.12).
    let m = -Infinity
    seenMs = Float64Array.from(list, (x) => { const t = Date.parse(x.seen_at); if (Number.isFinite(t)) m = Math.max(m, t); return m })
  }
  /** The first index whose value is above `v`, in an ascending array of `n` read through `get`. */
  const firstAbove = (n, get, v) => { let lo = 0, hi = n; while (lo < hi) { const mid = (lo + hi) >> 1; if (get(mid) > v) hi = mid; else lo = mid + 1 } return lo }
  const firstAtOrAbove = (n, get, v) => { let lo = 0, hi = n; while (lo < hi) { const mid = (lo + hi) >> 1; if (get(mid) >= v) hi = mid; else lo = mid + 1 } return lo }
  // ⚠ AN EVICTED FACT STAYS SEEN. The archives give every fact of the window on every refresh; a fact let go for the
  //   count cap and then forgotten would be numbered again, and every reader would get it again, every refresh.
  let evicted = new Map() // id -> ms of its fact time, while inside the window
  let capped = 0
  const file = dir ? path.join(dir, STORE_FILE) : null
  let durable = false
  const keepAside = (why) => { log(`[signals] the store file ${why}; it is kept aside and a new epoch starts`); try { fs.renameSync(file, `${file}.unreadable-${Date.now()}`); return true } catch (_) { return false } }
  if (file) {
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (j && /^[0-9a-f]{16}$/.test(j.epoch) && Array.isArray(j.signals)) {
        epoch = j.epoch
        list = j.signals.filter((x) => x && typeof x.id === 'string' && Number.isInteger(x.seq) && typeof x.at === 'string' && typeof x.seen_at === 'string' && Number.isFinite(Date.parse(x.at))).sort((a, b) => a.seq - b.seq)
        hw = Math.max(Number.isInteger(j.hw) ? j.hw : 0, list.length ? list[list.length - 1].seq : 0)
        for (const x of list) byId.set(x.id, x)
        reindex()
        if (Array.isArray(j.evicted)) for (const e of j.evicted) if (Array.isArray(e) && typeof e[0] === 'string' && Number.isFinite(e[1])) evicted.set(e[0], e[1])
        durable = true
      } else durable = keepAside('has another shape')
    } catch (e) {
      if (e && e.code === 'ENOENT') durable = true
      else durable = keepAside('could not be read')
    }
  }

  /** What the store would hold after taking `out`: the window by fact time, the count cap, the evicted ids. */
  function next (out) {
    const floor = now() - retainMs - 3600e3 // an hour past the derivation's own floor, so the edge never re-adds a fact
    const all = list.concat(out)
    let cut = 0
    while (cut < all.length && (Date.parse(all[cut].at) < floor || all.length - cut > max)) cut++
    const ev = new Map(evicted)
    let overCap = 0
    for (const x of all.slice(0, cut)) { const t = Date.parse(x.at); if (t >= floor) { ev.set(x.id, t); overCap++ } }
    for (const [id, t] of ev) if (t < floor) ev.delete(id)
    while (ev.size > EVICTED_MAX) ev.delete(ev.keys().next().value)
    return { list: cut ? all.slice(cut) : all, evicted: ev, cut, overCap }
  }

  function write (state) {
    if (!file) return true
    try { writeAtomic(file, { epoch, hw: state.hw, signals: state.list, evicted: [...state.evicted] }); return true } catch (e) { log(`[signals] the store could not be written: ${String(e && e.code || e).slice(0, 80)}`); return false }
  }
  const persist = () => write({ hw, list, evicted })

  /**
   * Takes the signals just derived; each one not held yet is numbered and kept. A batch is numbered by its fact time,
   * then id, so the order of one refresh does not depend on the order the archives were read in.
   * ⚠ WRITTEN FIRST, THEN HELD. A batch is held in memory only once its file is written: a number handed out and then
   *   lost to a failed write would be handed out again after a restart, under the same epoch, to other signals, and a
   *   reader past it would skip them. A failed write takes nothing; the next refresh derives the same facts again.
   * @returns {Array} the new signals, numbered
   */
  function ingest (derived) {
    const t = now(), floor = t - retainMs
    const fresh = [], seen = new Set()
    for (const x of derived || []) {
      if (!x || !x.id || seen.has(x.id) || byId.has(x.id) || evicted.has(x.id)) continue
      const at = Date.parse(x.at)
      if (!(at >= floor && at <= t + FUTURE_SLACK_MS)) continue
      seen.add(x.id); fresh.push(x)
    }
    fresh.sort((a, b) => (Date.parse(a.at) - Date.parse(b.at)) || (a.id < b.id ? -1 : 1))
    const seenAt = new Date(t).toISOString()
    let n = hw
    const out = fresh.map((x) => ({ seq: ++n, ...x, seen_at: seenAt }))
    const st = next(out)
    if (!out.length && !st.cut) return []
    if (!write({ hw: n, ...st })) return []
    hw = n; list = st.list; evicted = st.evicted
    byId = new Map(list.map((x) => [x.id, x]))
    reindex()
    if (st.overCap) { capped += st.overCap; log(`[signals] the store is at its cap of ${max}: ${st.overCap} signals let go inside the window`) }
    return out
  }

  /**
   * One page of the feed after a cursor.
   * @param {object} q
   * @param {string|null} q.cursor   a cursor from an earlier page; null starts at the window's floor
   * @param {number} q.floorMs       the oldest fact time this reader may see (the tier's window)
   * @param {number} q.visibleMs     only signals the store took at or before this time (the tier's delay)
   * @param {number|null} q.sinceMs  only facts at or after this time
   * @param {object} q.filter        parseFilter() output
   * @param {number} q.limit
   * @param {boolean} q.newest       with no cursor, the newest `limit` instead of the oldest
   * @param {boolean} q.fair         with `newest`: the newest of each type in turn (round-robin by type, newest first), so
   *                                 one busy type never crowds the others off a short page (sourceless-checks audit, 15.12)
   */
  function page ({ cursor = null, floorMs, visibleMs = Infinity, sinceMs = null, filter = null, limit = 50, newest = false, fair = false }) {
    limit = Math.max(1, Math.floor(Number(limit)) || 1)
    const c = cursor ? parseCursor(cursor) : null
    const reset = Boolean(cursor) && (!c || c.epoch !== epoch)
    const after = c && !reset ? c.seq : 0
    // Visible: taken by visibleMs. The store numbers in the order it takes, so the visible signals are a prefix.
    const n = list.length
    const end = visibleMs === Infinity ? n : firstAbove(n, (i) => seenMs[i], visibleMs)
    // The oldest fact time this page may show. A signal is taken after its fact, give or take FUTURE_SLACK_MS, so one
    // taken before minAt - FUTURE_SLACK_MS cannot be on the page: the scan starts after them, by a binary search.
    const minAt = sinceMs == null ? floorMs : Math.max(floorMs, sinceMs)
    const startSeen = firstAtOrAbove(n, (i) => seenMs[i], minAt - FUTURE_SLACK_MS)
    // The cheap tests first: the sequence and the fact time are numbers held beside the list; the filter last.
    const ok = (i) => atMs[i] >= minAt && matches(list[i], filter)
    let picked = [], lastScanned = after, more = false
    if (newest && !c && fair) {
      // Each type's signals newest first, then one of each type in turn until the page is full; shown oldest first.
      const byType = new Map()
      for (let i = end - 1; i >= startSeen; i--) if (ok(i)) { const q = byType.get(list[i].type); if (q) q.push(i); else byType.set(list[i].type, [i]) }
      const queues = [...byType.values()]
      const took = []
      for (let round = 0; took.length < limit && queues.some((q) => round < q.length); round++) for (const q of queues) if (round < q.length && took.length < limit) took.push(q[round])
      picked = took.sort((a, b) => a - b).map((i) => list[i])
      more = took.length < queues.reduce((n, q) => n + q.length, 0)
      lastScanned = end ? list[end - 1].seq : after
    } else if (newest && !c) {
      for (let i = end - 1; i >= startSeen && picked.length < limit; i--) if (ok(i)) picked.push(list[i])
      picked.reverse()
      lastScanned = end ? list[end - 1].seq : after
    } else {
      const from = Math.max(startSeen, firstAbove(n, (i) => list[i].seq, after))
      // Everything skipped below `from` is either at or before the cursor or too old for this page: read past all the same.
      const upto = Math.min(from, end)
      if (upto > 0 && list[upto - 1].seq > lastScanned) lastScanned = list[upto - 1].seq
      for (let i = from; i < end; i++) {
        if (ok(i)) { if (picked.length === limit) { more = true; break } picked.push(list[i]) }
        lastScanned = list[i].seq
      }
      if (more) lastScanned = picked[picked.length - 1].seq
    }
    // A cursor the window has passed (a reader away longer than it, or signals let go at the cap): said, never silent.
    const gap = Boolean(c) && !reset && list.length > 0 && after < list[0].seq - 1
    return { signals: picked, cursor_next: cursorOf(epoch, Math.max(after, lastScanned)), has_more: more, cursor_reset: reset, gap, epoch }
  }

  /** The signals after a sequence number that pass a filter, at most `limit`, for a webhook: { signals, scanned_to }. */
  function after (seq, filter, limit) {
    limit = Math.max(1, Math.floor(Number(limit)) || 1)
    const picked = []
    let scanned = seq
    for (let i = firstAbove(list.length, (j) => list[j].seq, seq); i < list.length; i++) {
      const s = list[i]
      if (matches(s, filter)) { if (picked.length === limit) break; picked.push(s) }
      scanned = s.seq
    }
    if (picked.length === limit) scanned = picked[picked.length - 1].seq
    return { signals: picked, scanned_to: scanned }
  }

  return {
    ingest, page, after, persist,
    get epoch () { return epoch },
    get hw () { return hw },
    get size () { return list.length },
    get durable () { return durable },
    /** Signals let go inside the window because the store was full: non-zero means STORE_MAX is too small. */
    get capped () { return capped },
    /** The oldest sequence still held: a webhook cursor behind it has missed signals. */
    get oldest () { return list.length ? list[0].seq : hw + 1 },
  }
}
