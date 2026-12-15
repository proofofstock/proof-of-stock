// evm/core/stocks/readings-window.mjs: the recent peg readings of every token on one chain, held in memory in compact
// form, so that a public request builds a passport from memory instead of scanning day files.
//
// Per token it keeps the LATEST full row (everything a passport shows about "now") and, for the window, only the
// [time, premium, still] points the series needs. `still` says whether the deepest pool's price stood still since the
// token's previous reading with a price: true when the pool and its price are the same, false when either changed, null
// when the reading has no DEX price or none came before it in the window. A pool that does not trade keeps its price,
// and its "premium" then moves only with the issuer's reference (peg audit, 05.12). On a read error a refresh keeps
// the last good window and says so, rather than serving an empty one as if nothing had been recorded.
//
// A refresh reads only what was appended since the last one (createWindowCache). The recorder appends to the day's file
// and never rewrites a line; rereading the whole window every five minutes parsed several days of full rows each time
// and held the site's one thread for seconds (site speed, 08.12). Anything but growth of a file already read (a file
// shorter or rewritten, gzipped, gone) reads the window whole again, as loadWindow does.

import { quarantined } from './quarantine.mjs'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import readline from 'node:readline'
import { usEquitySession } from './market-session.mjs'

const day = (ms) => new Date(ms).toISOString().slice(0, 10)
/**
 * Since when the reading's deepest pool has been frozen (evm/core/stocks/pool-still.mjs), as the ms its price stood
 * still from, or null when the recorder did not call it frozen (or did not track it yet). The fifth field of a point.
 */
export function frozenSinceOf (o) {
  const top = o && o.pools && Array.isArray(o.pools.top) ? o.pools.top : []
  const d = typeof o?.dex_pool === 'string' ? top.find((p) => p && p.pair_address === o.dex_pool) : null
  const t = d && d.frozen === true ? Date.parse(d.still_since) : NaN
  return Number.isFinite(t) ? t : null
}

/** The issuer's trading halt at a reading: true or false as its source said it, null where it says nothing (Coinbase). */
const haltedOf = (o) => (o && o.reference && (o.reference.halted === true || o.reference.halted === false) ? o.reference.halted : null)

async function eachRow (file, fn) {
  let s = fs.createReadStream(file)
  if (file.endsWith('.gz')) { const src = s, z = zlib.createGunzip(); src.on('error', (e) => z.destroy(e)); s = src.pipe(z) }
  for await (const l of readline.createInterface({ input: s, crlfDelay: Infinity })) {
    if (!l) continue
    let o; try { o = JSON.parse(l) } catch { continue }
    if (o && typeof o === 'object') fn(o)
  }
}

/** Read the window: Map address → { latest, points: [[ms, premium|null, still], …] oldest first }. */
export async function loadWindow (root, now, windowH) {
  const from = now - windowH * 3600e3
  const days = new Set(); for (let t = from - 864e5; t <= now + 864e5; t += 864e5) days.add(day(t))
  const dir = path.join(root, 'stock-peg')
  let names = []
  try { names = fs.readdirSync(dir) } catch (e) { if (e.code !== 'ENOENT') throw e }
  const files = names.filter((f) => /^stock-peg-\d{4}-\d{2}-\d{2}\.jsonl(\.gz)?$/.test(f) && days.has(f.slice(10, 20))).sort()
  const byToken = new Map()
  let quarantinedRows = 0
  for (const f of files) {
    await eachRow(path.join(dir, f), (o) => {
      const t = Date.parse(o.observed_at)
      if (!o.token_address || !Number.isFinite(t) || t < from || t > now) return
      if (quarantined(o, t)) { quarantinedRows++; return }
      let e = byToken.get(o.token_address)
      if (!e) { e = { latest: null, latestAt: -Infinity, points: [] }; byToken.set(o.token_address, e) }
      const dex = typeof o.dex_price_usd === 'number' && o.dex_price_usd > 0 ? o.dex_price_usd : null
      const refAge = o.reference && typeof o.reference.age_s === 'number' && Number.isFinite(o.reference.age_s) ? o.reference.age_s : null
      e.points.push([t, typeof o.premium === 'number' ? o.premium : null, dex, dex != null && typeof o.dex_pool === 'string' ? o.dex_pool : null, refAge, frozenSinceOf(o), haltedOf(o)])
      if (t >= e.latestAt) { e.latest = o; e.latestAt = t }
    })
  }
  // `still` is decided in time order, after the sort, and the price and pool are dropped: the window keeps six fields,
  // the fourth the reference's age at the reading, which a premium signal carries (methodology review, 07.12), the fifth
  // since when the deepest pool has been frozen (frozenSinceOf), which the pool_frozen signal reads, the sixth the
  // issuer's trading halt (haltedOf), which the halt_changed signal reads.
  for (const e of byToken.values()) {
    e.points.sort((a, b) => a[0] - b[0])
    let prev = null
    e.points = e.points.map(([t, p, dex, pool, refAge, frozenSince, halted]) => {
      const still = dex == null ? null : prev ? prev.dex === dex && prev.pool === pool : null
      if (dex != null) prev = { dex, pool }
      return [t, p, still, refAge, frozenSince ?? null, halted ?? null]
    })
    // The latest full row carries its own flag, so the passport reads it the same way as the points before it.
    if (e.latest && e.points.length) e.latest.dex_still = e.points[e.points.length - 1][2]
  }
  return { byToken, files: files.length, loaded_at: now, quarantined: quarantinedRows }
}

/** The readings buildPassport expects, rebuilt from a window entry: compact points plus the latest full row. */
export function readingsOf (entry, address) {
  if (!entry) return []
  const rows = entry.points.map(([t, premium, still]) => ({ token_address: address, observed_at: new Date(t).toISOString(), premium, dex_still: still ?? null }))
  if (entry.latest) rows[rows.length - 1] = entry.latest
  return rows
}

const GROUP = Object.freeze({ regular: 'r', pre: 'e', post: 'e', closed: 'c', unknown: 'u' })

/**
 * The premium series of one token for a chart: [ms, premium|null, session] with session r(egular) / e(xtended) /
 * c(losed) / u(nknown), thinned evenly to at most `max` points (the newest is always kept).
 */
export function seriesPoints (entry, max = 400) {
  const pts = entry && Array.isArray(entry.points) ? entry.points : []
  const step = Math.max(1, Math.ceil(pts.length / max))
  const out = []
  for (let i = 0; i < pts.length; i += step) out.push(pts[i])
  if (pts.length && out[out.length - 1] !== pts[pts.length - 1]) out.push(pts[pts.length - 1])
  return out.map(([t, p]) => [t, p, GROUP[usEquitySession(t).session] || 'u'])
}

const WINDOW_FILE = /^stock-peg-(\d{4}-\d{2}-\d{2})\.jsonl(\.gz)?$/
const CHUNK = 1 << 20
const yieldLoop = () => new Promise((resolve) => setImmediate(resolve))

/** A reading as the window keeps it before `still` is decided: [ms, premium, dex price, dex pool, reference age, frozen since]. */
function compact (o, t) {
  const dex = typeof o.dex_price_usd === 'number' && o.dex_price_usd > 0 ? o.dex_price_usd : null
  const refAge = o.reference && typeof o.reference.age_s === 'number' && Number.isFinite(o.reference.age_s) ? o.reference.age_s : null
  return [t, typeof o.premium === 'number' ? o.premium : null, dex, dex != null && typeof o.dex_pool === 'string' ? o.dex_pool : null, refAge, frozenSinceOf(o), haltedOf(o)]
}

/**
 * The complete lines of a plain day file from byte `offset` on, each parsed and handed to `fn`; a line still being written
 * (no newline yet) is left for the next read. Reads a megabyte at a time and lets the event loop run between reads, so
 * a first read of a large file does not hold every request behind it. Returns the offset after the last complete line.
 */
async function readLinesFrom (file, offset, size, fn) {
  const fh = await fs.promises.open(file, 'r')
  try {
    let pos = offset, carry = Buffer.alloc(0)
    while (pos < size) {
      const buf = Buffer.alloc(Math.min(CHUNK, size - pos))
      const { bytesRead } = await fh.read(buf, 0, buf.length, pos)
      if (!bytesRead) break
      pos += bytesRead
      const data = carry.length ? Buffer.concat([carry, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead)
      const last = data.lastIndexOf(10)
      if (last < 0) { carry = data; continue }
      for (const l of data.subarray(0, last).toString('utf8').split('\n')) {
        if (!l) continue
        let o; try { o = JSON.parse(l) } catch { continue }
        if (o && typeof o === 'object') fn(o)
      }
      carry = data.subarray(last + 1)
      await yieldLoop()
    }
    return pos - carry.length
  } finally { await fh.close() }
}

/**
 * A window kept fresh: `get()` answers from memory at once; `refresh()` brings it up to date, keeping the last good
 * window on error. The first refresh reads the window's day files; each later one reads only the lines appended since,
 * drops what fell out of the window, and rebuilds the points from memory. The result is the window loadWindow would
 * read at that moment (readings-window.test.mjs compares the two after every kind of change).
 */
export function createWindowCache ({ root, windowH, now = () => Date.now() }) {
  let held = null, error = null, refreshing = null
  // What has been read: per file its size, time and the offset after its last complete line; per token its compact
  // points from `from` on and its latest row; rows stamped after the moment they were read wait in `ahead`.
  let state = null

  const fresh = () => ({ files: new Map(), byToken: new Map(), ahead: [], quarantined: [] })
  function take (st, o, t) {
    if (quarantined(o, t)) { st.quarantined.push(t); return }
    let e = st.byToken.get(o.token_address)
    if (!e) { e = { latest: null, latestAt: -Infinity, raw: [] }; st.byToken.set(o.token_address, e) }
    e.raw.push(compact(o, t))
    if (t >= e.latestAt) { e.latest = o; e.latestAt = t }
  }
  const accept = (st, from, at) => (o) => {
    const t = Date.parse(o.observed_at)
    if (!o.token_address || !Number.isFinite(t) || t < from) return
    if (t > at) { st.ahead.push(o); return }
    take(st, o, t)
  }

  async function update (at) {
    const from = at - windowH * 3600e3
    const days = new Set(); for (let t = from - 864e5; t <= at + 864e5; t += 864e5) days.add(day(t))
    const dir = path.join(root, 'stock-peg')
    let names = []
    try { names = fs.readdirSync(dir) } catch (e) { if (e.code !== 'ENOENT') throw e }
    const files = names.filter((f) => WINDOW_FILE.test(f) && days.has(f.slice(10, 20))).sort()
    const stats = new Map(files.map((f) => [f, fs.statSync(path.join(dir, f))]))
    // Read whole again unless every file already read is still there, plain, and only grown since.
    let st = state
    const intact = st && [...st.files].every(([f, k]) => {
      if (!days.has(f.slice(10, 20))) return true // aged out of the window: its rows are dropped by time below
      const s = stats.get(f)
      return s && !k.gz && s.size >= k.size && (s.size > k.size || s.mtimeMs === k.mtimeMs) && !stats.has(f + '.gz')
    })
    if (!intact) st = fresh()
    // Rows that were ahead of the clock when read, now within it.
    const ahead = st.ahead; st.ahead = []
    for (const o of ahead) accept(st, from, at)(o)
    const take1 = accept(st, from, at)
    for (const f of files) {
      const s = stats.get(f), k = st.files.get(f), file = path.join(dir, f)
      if (f.endsWith('.gz')) {
        if (!k) { await eachRow(file, take1); st.files.set(f, { size: s.size, mtimeMs: s.mtimeMs, offset: s.size, gz: true }) }
        continue
      }
      if (k && s.size === k.size) continue
      const offset = await readLinesFrom(file, k ? k.offset : 0, s.size, take1)
      st.files.set(f, { size: s.size, mtimeMs: s.mtimeMs, offset, gz: false })
    }
    for (const f of [...st.files.keys()]) if (!days.has(f.slice(10, 20))) st.files.delete(f)
    // Drop what fell out of the window, then build its points as loadWindow does: in time order, `still` decided there.
    st.quarantined = st.quarantined.filter((t) => t >= from && t <= at)
    const byToken = new Map()
    for (const [token, e] of st.byToken) {
      if (e.raw.length && e.raw[0][0] < from) e.raw = e.raw.filter((p) => p[0] >= from)
      if (!e.raw.length) { st.byToken.delete(token); continue }
      e.raw.sort((a, b) => a[0] - b[0])
      let prev = null
      const points = e.raw.map(([t, p, dex, pool, refAge, frozenSince, halted]) => {
        const still = dex == null ? null : prev ? prev.dex === dex && prev.pool === pool : null
        if (dex != null) prev = { dex, pool }
        return [t, p, still, refAge, frozenSince ?? null, halted ?? null]
      })
      if (e.latest && points.length) e.latest.dex_still = points[points.length - 1][2]
      byToken.set(token, { latest: e.latest, latestAt: e.latestAt, points })
    }
    state = st
    return { byToken, files: files.length, loaded_at: at, quarantined: st.quarantined.length }
  }

  async function refresh () {
    if (refreshing) return refreshing
    refreshing = (async () => {
      try { held = await update(now()); error = null } catch (e) { error = String(e && e.message || e); state = null } finally { refreshing = null }
    })()
    return refreshing
  }
  return { refresh, get: () => ({ window: held, error }) }
}
