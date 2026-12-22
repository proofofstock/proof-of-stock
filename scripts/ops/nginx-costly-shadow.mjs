#!/usr/bin/env node
// scripts/ops/nginx-costly-shadow.mjs: how many requests on the expensive paths nginx WOULD refuse with the two zones
// deployment/nginx/proofofstock.xyz.conf defines for them (pos_costly_ip, pos_costly_net), before any location uses them.
//
// Why a replay and not limit_req_dry_run: see the ⚠ SHADOW FIRST note above those zones in the vhost. In short, dry run
// switches off every limit of a location, the one in force included, and the error log of these locations is kept at
// emerg because it writes the request line. The access log of these paths (log_format pos_simulate) already holds what
// the zones need: the client address and the second of each request. This runs nginx's leaky bucket over it.
//
// IT READS ADDRESSES AND PRINTS ONLY COUNTS: requests, would-be refusals per zone, per path, and how many clients and
// networks they came from. Never an address. The numbers are a measurement: they go in the operator's local report,
// never in git, a commit message or a PR body.
//
// Run, on the host as root (the log is www-data:adm 0750):
//   node scripts/ops/nginx-costly-shadow.mjs                                  access.log and access.log.1
//   node scripts/ops/nginx-costly-shadow.mjs /var/log/pos/access.log.2.gz ...  the files named, oldest first
//
// The zones are checked as nginx checks the limit_req lines of one location: in their order (stocks_req56, the one in
// force, first, then the two new ones, as the vhost's switch-on lines give them), stopping at the first that refuses;
// a zone is charged only when every zone lets the request pass (ngx_http_limit_req_handler: the last zone is charged
// in its lookup, the others by ngx_http_limit_req_account after all passed). A refused request charges nothing, so
// a heavy client does not use up its quiet neighbours' network budget with requests nginx refused anyway.
// Close to nginx, not equal: the log has whole seconds, so requests in one second count as one instant (a little more
// refused than nginx would); and $time_local is written when a request ENDS, so a slow call (a simulate can take
// seconds) is placed later than nginx counted it, and the order within a burst of slow calls can shift.
// Exit codes: 0 counted, 1 asked wrongly or a file unreadable.
import fs from 'node:fs'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

// The zones, in the order the vhost's switch-on lines name them (a test holds them equal): rate in requests a second,
// burst in requests. stocks_req56 is the server's limit in force today, named again first in each location.
export const ZONES = {
  stocks_req56: { rate: 10, burst: 40, key: 'client' },
  pos_costly_ip: { rate: 2, burst: 20, key: 'client' },
  pos_costly_net: { rate: 6, burst: 60, key: 'net' }
}
// The new zones: the ones whose refusals the shadow is for. stocks_req56 refuses these paths today already.
export const NEW_ZONES = ['pos_costly_ip', 'pos_costly_net']
// The expensive paths: the exact locations that proxy them (anything else under them is a 404 at nginx).
export const COSTLY = /^\/api\/(simulate|check_before_buy|scan|scan_wallet|agent-test(\/at_[0-9a-f]{32}(\/answers|\/hide)?)?)$/
const DEFAULT_FILES = ['/var/log/pos/access.log.1', '/var/log/pos/access.log']
const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 }

/** One line of log_format pos_simulate / pos_access: '$remote_addr [$time_local] "$method $uri $proto" $status $bytes'. */
export function parseLine (line) {
  const m = /^(\S+) \[(\d{2})\/(\w{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})\] "(\S+) (\S+) [^"]*" (\d{3}) /.exec(line)
  if (!m || !(m[3] in MONTHS)) return null
  const off = (m[8] === '-' ? -1 : 1) * (Number(m[9]) * 60 + Number(m[10])) * 60000
  const t = Date.UTC(Number(m[4]), MONTHS[m[3]], Number(m[2]), Number(m[5]), Number(m[6]), Number(m[7])) - off
  return { addr: m[1], t, method: m[11], uri: m[12], status: Number(m[13]) }
}

/** An IPv6 address as its eight 16-bit groups, or null. */
export function v6groups (a) {
  if (!a.includes(':')) return null
  let s = a.split('%')[0]
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s)
  if (v4) {
    const o = v4[1].split('.').map(Number)
    s = s.slice(0, -v4[1].length) + ((o[0] << 8) | o[1]).toString(16) + ':' + ((o[2] << 8) | o[3]).toString(16)
  }
  const [head, tail] = s.split('::')
  const h = head ? head.split(':') : []
  const t = tail !== undefined ? (tail ? tail.split(':') : []) : []
  const fill = s.includes('::') ? 8 - h.length - t.length : 0
  const g = [...h, ...Array(fill).fill('0'), ...t].map((x) => parseInt(x || '0', 16))
  return g.length === 8 && g.every((x) => x >= 0 && x <= 0xffff) ? g : null
}

/** The two keys of an address, as the vhost's maps make them: client = IPv4 or IPv6 /56, net = IPv4 /24 or IPv6 /48. */
export function keysOf (addr) {
  const g = v6groups(addr)
  if (g) {
    const hex = g.map((x) => x.toString(16).padStart(4, '0')).join('')
    return { client: '6:' + hex.slice(0, 14), net: '6:' + hex.slice(0, 12) }
  }
  const o = addr.split('.')
  if (o.length !== 4) return null
  return { client: '4:' + addr, net: '4:' + o.slice(0, 3).join('.') }
}

/** nginx's limit_req for one zone (ngx_http_limit_req_lookup): excess in thousandths of a request. check() says what
 * the excess would be, or null for a refusal, and changes nothing; charge() writes it. */
export function makeBucket ({ rate, burst }) {
  const state = new Map()
  const r = rate * 1000
  const check = (key, t) => {
    const s = state.get(key)
    let excess = 0
    if (s) {
      const ms = Math.max(0, t - s.last)
      excess = Math.max(0, s.excess - (r * ms) / 1000 + 1000)
    }
    return excess > burst * 1000 ? null : excess
  }
  const charge = (key, t, excess) => { state.set(key, { excess, last: t }) }
  return { check, charge }
}

/** One request through the zones in order: the name of the first zone that refuses it, or null when all let it pass
 * (and only then is every zone charged). */
export function makeChain (zones = ZONES) {
  const buckets = Object.entries(zones).map(([name, c]) => ({ name, key: c.key, b: makeBucket(c) }))
  return (keys, t) => {
    const ok = []
    for (const z of buckets) {
      const e = z.b.check(keys[z.key], t)
      if (e === null) return z.name
      ok.push([z, e])
    }
    for (const [z, e] of ok) z.b.charge(keys[z.key], t, e)
    return null
  }
}

/** Replay lines (oldest first). Counts only; perClient (a test's) adds each client's refusals, by address. */
export function replay (lines, { perClient = false } = {}) {
  const chain = makeChain()
  const out = { requests: 0, unparsed: 0, from: null, to: null, refused: {}, added: 0, byPath: {}, clients: {}, nets: {} }
  if (perClient) out.perClient = {}
  const seenC = {}, seenN = {}
  for (const z of Object.keys(ZONES)) { out.refused[z] = 0; seenC[z] = new Set(); seenN[z] = new Set() }
  for (const line of lines) {
    if (!line) continue
    const e = parseLine(line)
    if (!e) { out.unparsed++; continue }
    if (!COSTLY.test(e.uri)) continue
    const k = keysOf(e.addr)
    if (!k) { out.unparsed++; continue }
    out.requests++
    out.from = out.from === null ? e.t : Math.min(out.from, e.t)
    out.to = out.to === null ? e.t : Math.max(out.to, e.t)
    const z = chain(k, e.t)
    if (z) { out.refused[z]++; seenC[z].add(k.client); seenN[z].add(k.net) }
    if (perClient && z) out.perClient[e.addr] = (out.perClient[e.addr] || 0) + 1
    // Refused by a new zone: what the switch-on would add. A refusal of stocks_req56 happens today already.
    const no = z !== null && NEW_ZONES.includes(z)
    const p = e.uri.startsWith('/api/agent-test') ? '/api/agent-test' : e.uri
    out.byPath[p] = out.byPath[p] || { requests: 0, refused: 0 }
    out.byPath[p].requests++
    if (no) { out.added++; out.byPath[p].refused++ }
  }
  for (const z of Object.keys(ZONES)) { out.clients[z] = seenC[z].size; out.nets[z] = seenN[z].size }
  return out
}

export function report (r) {
  const day = (t) => (t === null ? '-' : new Date(t).toISOString().slice(0, 16).replace('T', ' ') + 'Z')
  const z = Object.entries(ZONES).map(([n, c]) => `${n} (${c.rate}r/s, burst ${c.burst}${NEW_ZONES.includes(n) ? '' : ', in force today'}): ${r.refused[n]} from ${r.clients[n]} clients in ${r.nets[n]} networks`)
  const paths = Object.entries(r.byPath).sort().map(([p, v]) => `${p} ${v.refused}/${v.requests}`)
  return [
    `nginx would have refused ${r.added} of ${r.requests} requests on expensive paths, ${day(r.from)} to ${day(r.to)} (shadow: the new zones; nothing refused)`,
    '  ' + z.join('; '),
    '  by path, refused/requests: ' + (paths.join(', ') || 'none'),
    r.unparsed ? `  ${r.unparsed} lines not read` : ''
  ].filter(Boolean).join('\n')
}

function readLines (file) {
  const buf = fs.readFileSync(file)
  return (file.endsWith('.gz') ? zlib.gunzipSync(buf) : buf).toString('utf8').split('\n')
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const args = process.argv.slice(2)
  if (args.some((a) => a.startsWith('-'))) { console.error('usage: nginx-costly-shadow.mjs [access log files, oldest first]'); process.exit(1) }
  const files = args.length ? args : DEFAULT_FILES.filter((f) => fs.existsSync(f))
  if (!files.length) { console.error('nginx-costly-shadow: no access log to read'); process.exit(1) }
  let lines = []
  try { for (const f of files) lines = lines.concat(readLines(f)) } catch (e) { console.error(`nginx-costly-shadow: ${e.code || e.message}`); process.exit(1) }
  console.log(report(replay(lines)))
}
