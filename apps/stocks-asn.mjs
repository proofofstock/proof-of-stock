// apps/stocks-asn.mjs: which network an MCP request came from, as the network's owner ("AS64500 EXAMPLE-CLOUD"), never as
// the address. Owner, 08.12: the Agents tab shows who called a tool by the name a client sends; most send none, and
// the question was where those calls come from.
//
// ⚠ THE ADDRESS IS NEVER KEPT. The lookup takes the address in memory, during the request, and returns the network's
//   number and name from a local table; the counter stores only that label (apps/stocks-analytics.mjs mcp). A network
//   is many addresses (a cloud provider, an internet provider), so the label cannot be turned back into one.
//
// The table is a file on the host, never fetched by the site: ip2asn-combined.tsv(.gz) from iptoasn.com, public domain
// (PDDL), tab-separated `range_start range_end AS_number country AS_description`, IPv4 and IPv6 ranges. Where it lives
// is STP_ASN_DB (deployment/systemd/stp-web.service); how to put it there is deployment/STATS.md "Networks". No file,
// or a file that cannot be read: every lookup is null and the dashboard shows the names alone, as before.
//
// Read as a stream, line by line, so the unit's memory limit is not spent on the whole text at once; neighbouring
// ranges of the same network are merged, which roughly halves what is held. Read again when the file changes (looked
// at no more than once an hour), the old table answering until the new one is ready.

import fs from 'node:fs'
import zlib from 'node:zlib'
import readline from 'node:readline'
import { Transform } from 'node:stream'
import { ipBytes } from './stocks-analytics.mjs'

/** The label a row may carry: AS, the number, a space and the network's name in plain printable ASCII. */
export const NET_LABEL = /^AS\d{1,10}( [\x20-\x7e]{1,48})?$/
const RECHECK_MS = 3600e3
// Bounds on what a table may be (pre-merge audit, 08.12): the real one is some tens of MB of text, about half a million
// lines and under a hundred thousand networks. A file past any of these is not the table, or is built to spend the
// unit's memory: it is refused whole and the table already held keeps answering.
export const TABLE_LIMITS = Object.freeze({ bytes: 256 * 2 ** 20, line: 2048, lines: 3e6, ranges: 2e6, labels: 2e5 })

/** Passes text through, failing once it is longer than `bytes` or holds a line longer than `line`. */
function bounded ({ bytes, line }) {
  let total = 0, run = 0
  return new Transform({
    transform (chunk, _, done) {
      total += chunk.length
      if (total > bytes) return done(new Error(`the table is over ${bytes} bytes`))
      let i = 0
      for (;;) {
        const nl = chunk.indexOf(10, i)
        if (nl < 0) { run += chunk.length - i; break }
        run += nl - i
        if (run > line) break
        run = 0; i = nl + 1
      }
      if (run > line) return done(new Error(`a line of the table is over ${line} bytes`))
      done(null, chunk)
    },
  })
}

/** "AS64503 EXAMPLE-CDN" from a number and a description; null for no network (0, "Not routed") or a bad number. */
export function netLabel (asn, desc) {
  const n = Number(asn)
  if (!Number.isInteger(n) || n <= 0 || n > 4294967295) return null
  const name = String(desc ?? '').replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 48).trim()
  const label = name && !/^not routed$/i.test(name) ? `AS${n} ${name}` : `AS${n}`
  return NET_LABEL.test(label) ? label : null
}

/** An address as 4 big-endian 32-bit words (IPv6) or 1 (IPv4); null when it is not an address. */
function words (bytes) {
  const out = new Array(bytes.length / 4)
  for (let i = 0; i < out.length; i++) out[i] = ((bytes[i * 4] << 24) >>> 0) + (bytes[i * 4 + 1] << 16) + (bytes[i * 4 + 2] << 8) + bytes[i * 4 + 3]
  return out
}

/** -1, 0, 1: word array a against the entry at index i of a flat Uint32Array of width w. */
function cmpAt (a, flat, i, w) {
  for (let k = 0; k < w; k++) { const b = flat[i * w + k]; if (a[k] !== b) return a[k] < b ? -1 : 1 }
  return 0
}

/**
 * One address family's ranges, packed into typed arrays as they arrive (the file is ~500k lines: an object per line
 * would spend the unit's memory on the read). A range that continues the previous one with the same network extends
 * it. The file is in order; if one is not, build() sorts and merges again.
 */
function family (width) {
  let cap = 1024, n = 0, inOrder = true
  let starts = new Uint32Array(cap * width), ends = new Uint32Array(cap * width), labels = new Uint32Array(cap)
  const grow = () => {
    cap *= 2
    const s2 = new Uint32Array(cap * width); s2.set(starts); starts = s2
    const e2 = new Uint32Array(cap * width); e2.set(ends); ends = e2
    const l2 = new Uint32Array(cap); l2.set(labels); labels = l2
  }
  /** Is a (words) exactly one past the end of entry i? */
  const follows = (a, i) => {
    let carry = 1
    for (let k = width - 1; k >= 0; k--) {
      const v = ends[i * width + k] + carry
      carry = v > 0xffffffff ? 1 : 0
      if (a[k] !== (v >>> 0)) return false
    }
    return carry === 0
  }
  const add = (s, e, li) => {
    if (n && labels[n - 1] === li && follows(s, n - 1)) { ends.set(e, (n - 1) * width); return }
    if (n && cmpAt(s, starts, n - 1, width) < 0) inOrder = false
    if (n === cap) grow()
    starts.set(s, n * width); ends.set(e, n * width); labels[n] = li; n++
  }
  return {
    add,
    build () {
      if (!inOrder) {
        const order = Array.from({ length: n }, (_, i) => i)
        order.sort((x, y) => { for (let k = 0; k < width; k++) { const a = starts[x * width + k], b = starts[y * width + k]; if (a !== b) return a < b ? -1 : 1 } return 0 })
        const s0 = starts, e0 = ends, l0 = labels
        starts = new Uint32Array(n * width); ends = new Uint32Array(n * width); labels = new Uint32Array(n)
        cap = Math.max(1, n); n = 0; inOrder = true
        for (const i of order) add(Array.from(s0.subarray(i * width, i * width + width)), Array.from(e0.subarray(i * width, i * width + width)), l0[i])
      }
      return { width, n, starts: starts.slice(0, n * width), ends: ends.slice(0, n * width), labels: labels.slice(0, n) }
    },
  }
}

/** The label of the range holding these words, by binary search; null when none does. */
function find (t, w, names) {
  let lo = 0, hi = t.n - 1, at = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (cmpAt(w, t.starts, mid, t.width) >= 0) { at = mid; lo = mid + 1 } else hi = mid - 1
  }
  if (at < 0 || cmpAt(w, t.ends, at, t.width) > 0) return null
  return names[t.labels[at]]
}

/**
 * Reads a table from a stream of its text. Lines that are not a range of one family with a network are skipped and
 * counted. Returns { lookup(ip) → label | null, ranges, skipped }. Rejects, holding nothing, when the text is past
 * any of `limits` (TABLE_LIMITS).
 */
export async function readTable (input, limits = {}) {
  const max = { ...TABLE_LIMITS, ...limits }
  const names = [], index = new Map()
  const v4 = family(1), v6 = family(4)
  let skipped = 0, lines = 0, ranges = 0
  const guard = bounded(max)
  input.on('error', (e) => guard.destroy(e))
  const rl = readline.createInterface({ input: input.pipe(guard), crlfDelay: Infinity })
  // readline does not pass a stream's error on to its iterator: a failed guard is turned into one here.
  let failed = null
  guard.on('error', (e) => { failed = e; rl.close() })
  for await (const line of rl) {
    if (++lines > max.lines) throw new Error(`the table has over ${max.lines} lines`)
    if (!line || line.startsWith('#')) continue
    const [a, b, asn, , desc] = line.split('\t')
    const label = netLabel(asn, desc)
    const s = ipBytes(a), e = ipBytes(b)
    // A range is skipped, not guessed at, when its two ends are not one family or run backwards.
    if (!label || !s || !e || s.length !== e.length) { if (label || !/^0$/.test(String(asn))) skipped++; continue }
    // An IPv4-mapped IPv6 range (::ffff:0:0/96) parses as IPv4 and would shadow every IPv4 range: written as IPv6, it is
    // skipped (outside review, 08.12; the real table marks it not routed).
    if (s.length === 4 && (a.includes(':') || b.includes(':'))) { skipped++; continue }
    const ws = words(s), we = words(e)
    if (cmpAt(we, Uint32Array.from(ws), 0, ws.length) < 0) { skipped++; continue }
    let li = index.get(label)
    if (li == null) {
      if (names.length >= max.labels) throw new Error(`the table has over ${max.labels} networks`)
      li = names.length; names.push(label); index.set(label, li)
    }
    if (++ranges > max.ranges) throw new Error(`the table has over ${max.ranges} ranges`)
    ;(s.length === 4 ? v4 : v6).add(ws, we, li)
  }
  if (failed) throw failed
  const t4 = v4.build(), t6 = v6.build()
  return {
    ranges: t4.n + t6.n,
    skipped,
    lookup (ip) {
      const bytes = ipBytes(ip)
      if (!bytes) return null
      return find(bytes.length === 4 ? t4 : t6, words(bytes), names)
    },
  }
}

/** A stream of the file's text: gunzipped when the name ends in .gz. */
const open = (file) => {
  const raw = fs.createReadStream(file)
  if (!/\.gz$/i.test(file)) return raw
  const z = zlib.createGunzip()
  raw.on('error', (e) => z.destroy(e))
  return raw.pipe(z)
}

/**
 * The lookup the counter uses. `lookup(ip)` answers from memory and never throws: null until the table is read, when
 * there is no file, or for an address no range holds. The file is read in the background at start and again when its
 * size or time changes (checked at most once an hour, on a lookup).
 */
export function createAsn ({ file = process.env.STP_ASN_DB || null, log = (m) => console.log(m), now = () => Date.now() } = {}) {
  let table = null, stamp = null, checkedAt = -Infinity, loading = false, said = null
  const say = (m) => { if (m !== said) { said = m; log(m) } }
  function refresh () {
    if (!file || loading) return
    checkedAt = now()
    let st
    try { st = fs.statSync(file) } catch (e) { say(`[asn] no network table at STP_ASN_DB (${e.code || 'unreadable'}); calls are counted without their network`); return }
    const s = `${st.size}:${st.mtimeMs}`
    if (s === stamp) return
    loading = true
    let input
    try { input = open(file) } catch (e) { loading = false; say(`[asn] cannot read the network table: ${String(e.message).slice(0, 120)}`); return }
    readTable(input).then((t) => {
      table = t; stamp = s
      say(`[asn] network table read: ${t.ranges} ranges${t.skipped ? `, ${t.skipped} lines skipped` : ''}`)
    }, (e) => say(`[asn] cannot read the network table: ${String(e && e.message || e).slice(0, 120)}`)).finally(() => { loading = false })
  }
  refresh()
  return {
    lookup (ip) {
      try {
        if (now() - checkedAt >= RECHECK_MS) refresh()
        return table ? table.lookup(ip) : null
      } catch { return null }
    },
    /** For the tests: resolves once a read in progress is over. */
    async ready () { while (loading) await new Promise((r) => setTimeout(r, 5)) },
    get ranges () { return table ? table.ranges : 0 },
  }
}
