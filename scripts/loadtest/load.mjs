// scripts/loadtest/load.mjs: an open-loop load generator for a capacity run (scripts/loadtest/README.md). It sends at a
// fixed rate whatever the server's speed, and times each request from when it was due, not from when it went out, so a
// slow server is not hidden by a client that waits for it (coordinated omission).
//
// Like nginx in front of the site (deployment/nginx/proofofstock.xyz.conf: no upstream keepalive), every request opens
// its own connection. The free minute is not lifted: requests carry X-Real-IP from a pool of made-up addresses, each
// kept under its 60 units a minute, so the limiter runs as it does for that many separate agents. A 429 is reported.
//
// Mixes:  a  /verify and MCP verify_stock_tokens, half each, one address, 80% listed
//         b  /api/passport, 80% Base, 20% Robinhood Chain
//         c  /api/simulate without a wallet, Base, a new size each call (no quote cache hit) unless --sizes N
//         d  /api/simulate with a wallet (POST), Base, a new size each call
//         e  a mix: 45% verify (half MCP), 30% passport, 15% simulate, 5% simulate with a wallet, 5% MCP tools/list
//
// Run: node scripts/loadtest/load.mjs --target http://127.0.0.1:3105 --mix a --rates 20,40,80 --stage-s 30 \
//        --out result.json [--stats app-stats.jsonl] [--fake http://127.0.0.1:4900] [--sizes 0]
// It prints one line per stage and writes every stage's numbers to --out, which belongs outside the repository.
import http from 'node:http'
import fs from 'node:fs'
import { parseArgs } from 'node:util'
import { addresses } from './synthetic.mjs'

const { values: o } = parseArgs({ options: {
  target: { type: 'string', default: 'http://127.0.0.1:3105' }, mix: { type: 'string', default: 'a' },
  rates: { type: 'string', default: '10,20,40' }, 'stage-s': { type: 'string', default: '30' }, out: { type: 'string' },
  stats: { type: 'string' }, fake: { type: 'string' }, sizes: { type: 'string', default: '0' }, 'timeout-ms': { type: 'string', default: '15000' },
  'stop-p95-ms': { type: 'string', default: '4000' }, 'stop-errors': { type: 'string', default: '0.25' }, 'pause-s': { type: 'string', default: '8' },
} })
const target = new URL(o.target)
const addr = addresses()
const W = '0x' + '11'.repeat(20) // apps/simulate/fake-world.mjs's wallet
const pick = (xs) => xs[Math.floor(Math.random() * xs.length)]
const unlisted = () => '0x' + [...Array(40)].map(() => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('')
const sizes = Number(o.sizes) > 0 ? Array.from({ length: Number(o.sizes) }, (_, i) => 25 * (i + 1)) : null
const usd = () => (sizes ? pick(sizes) : Math.round(10 + Math.random() * 4990) + Math.floor(Math.random() * 100) / 100)
const J = (b) => JSON.stringify(b)
const mcp = (params) => ({ method: 'POST', path: '/stocks/mcp', body: J({ jsonrpc: '2.0', id: 1, ...params }), headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' } })

const R = {
  verify: () => { const c = Math.random() < 0.8 ? 'base' : 'robinhood'; const a = Math.random() < 0.8 ? pick(addr[c]) : unlisted(); return { kind: 'verify', units: 1, method: 'GET', path: `/stocks/verify?chain=${c}&address=${a}` } },
  mcpVerify: () => { const c = Math.random() < 0.8 ? 'base' : 'robinhood'; const a = Math.random() < 0.8 ? pick(addr[c]) : unlisted(); return { kind: 'mcp_verify', units: 1, ...mcp({ method: 'tools/call', params: { name: 'verify_stock_tokens', arguments: { chain: c, addresses: [a] } } }) } },
  passport: () => { const c = Math.random() < 0.8 ? 'base' : 'robinhood'; return { kind: 'passport', units: 3, method: 'GET', path: `/stocks/api/passport?chain=${c}&address=${pick(addr[c])}` } },
  sim: () => ({ kind: 'simulate', units: 10, method: 'GET', path: `/stocks/api/simulate?chain=base&token=${addr.base[0]}&usd=${usd()}` }),
  simWallet: () => ({ kind: 'simulate_wallet', units: 15, method: 'POST', path: '/stocks/api/simulate', body: J({ chain: 'base', token: addr.base[0], usd: usd(), wallet: W }), headers: { 'content-type': 'application/json' } }),
  mcpList: () => ({ kind: 'mcp_list', units: 1, ...mcp({ method: 'tools/list' }) }),
}
const weighted = (pairs) => { const total = pairs.reduce((s, [w]) => s + w, 0); return () => { let x = Math.random() * total; for (const [w, f] of pairs) { if ((x -= w) < 0) return f() } return pairs[0][1]() } }
const MIXES = {
  a: weighted([[1, R.verify], [1, R.mcpVerify]]),
  b: R.passport, c: R.sim, d: R.simWallet,
  e: weighted([[22.5, R.verify], [22.5, R.mcpVerify], [30, R.passport], [15, R.sim], [5, R.simWallet], [5, R.mcpList]]),
}
const next = MIXES[o.mix]
if (!next) throw new Error('--mix is one of ' + Object.keys(MIXES).join(', '))
const avgUnits = (() => { let s = 0; for (let i = 0; i < 2000; i++) s += next().units; return s / 2000 })()

function send (req, ip) {
  return new Promise((resolve) => {
    const r = http.request({ host: target.hostname, port: target.port, method: req.method, path: req.path, agent: false, timeout: Number(o['timeout-ms']),
      headers: { 'x-real-ip': ip, 'user-agent': 'pos-loadtest/1.0', ...(req.headers || {}), ...(req.body ? { 'content-length': Buffer.byteLength(req.body) } : {}) } }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        let outcome = null
        if (req.kind.startsWith('simulate')) { try { const b = JSON.parse(Buffer.concat(chunks)); outcome = b.outcome ? b.outcome + (b.quote?.result === 'unknown' ? ':' + b.quote.reason : '') + (b.quote?.cached ? ':cached' : '') : (b.error ? 'error' : '?') } catch (_) { outcome = 'unparsed' } }
        resolve({ status: res.statusCode, outcome })
      })
      res.on('error', () => resolve({ status: 'reset' }))
    })
    r.on('timeout', () => { r.destroy(); resolve({ status: 'timeout' }) })
    r.on('error', (e) => resolve({ status: e.code || 'error' }))
    if (req.body) r.write(req.body)
    r.end()
  })
}
const q = (xs, p) => (xs.length ? xs[Math.min(xs.length - 1, Math.floor(p * xs.length))] : null)
const getJson = (u) => fetch(u).then((r) => r.json()).catch(() => null)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function stage (rate, idx) {
  const seconds = Number(o['stage-s'])
  // Each made-up address stays under 45 of its 60 units a minute; a new range each stage, so no window carries over.
  const pool = Math.min(19000, Math.max(50, Math.ceil(rate * avgUnits * 60 / 45)))
  const ipOf = (i) => { const n = i % pool; return `${100 + (idx % 100)}.${(n >> 8) & 255}.${n & 255}.${7 + (idx >> 7)}` }
  if (o.fake) await fetch(o.fake + '/__stats/reset').catch(() => {})
  const lat = [], status = {}, kinds = {}, outcomes = {}
  let sent = 0, inflight = 0, overload = 0
  const t0 = performance.now(), wall0 = Date.now(), pending = []
  await new Promise((done) => {
    const tick = () => {
      const el = (performance.now() - t0) / 1000
      if (el >= seconds) return done()
      // Request k is due at k / rate seconds: the first at once.
      const due = Math.min(Math.floor(el * rate) + 1, Math.ceil(seconds * rate))
      while (sent < due) {
        const sched = t0 + (sent / rate) * 1000, req = next(), ip = ipOf(sent)
        sent++
        if (inflight >= 6000) { overload++; continue }
        inflight++
        pending.push(send(req, ip).then((r) => {
          inflight--
          lat.push(performance.now() - sched)
          status[r.status] = (status[r.status] || 0) + 1
          const k = kinds[req.kind] ||= { n: 0, lat: [], bad: 0 }
          k.n++; k.lat.push(performance.now() - sched); if (!(r.status >= 200 && r.status < 300)) k.bad++
          if (r.outcome) outcomes[req.kind + ' ' + r.outcome] = (outcomes[req.kind + ' ' + r.outcome] || 0) + 1
        }))
      }
      setTimeout(tick, 1)
    }
    tick()
  })
  await Promise.all(pending)
  const wall1 = Date.now()
  lat.sort((a, b) => a - b)
  const ok = Object.entries(status).filter(([s]) => Number(s) >= 200 && Number(s) < 300).reduce((s, [, n]) => s + n, 0)
  const done = lat.length
  const r = { mix: o.mix, rate, seconds, sent, done, ok, overload, ip_pool: pool, avg_units: +avgUnits.toFixed(2),
    achieved_ok_rps: +(ok / seconds).toFixed(1), error_rate: +((done - ok + overload) / Math.max(1, sent)).toFixed(4),
    p50: Math.round(q(lat, 0.5)), p95: Math.round(q(lat, 0.95)), p99: Math.round(q(lat, 0.99)), max: Math.round(lat[lat.length - 1] || 0), status, outcomes,
    by_kind: Object.fromEntries(Object.entries(kinds).map(([k, v]) => { v.lat.sort((a, b) => a - b); return [k, { n: v.n, bad: v.bad, p50: Math.round(q(v.lat, 0.5)), p95: Math.round(q(v.lat, 0.95)) }] })) }
  if (o.fake) { const u = await getJson(o.fake + '/__stats'); if (u) r.upstream_calls = u }
  if (o.stats) {
    try {
      const rows = fs.readFileSync(o.stats, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((x) => x.t >= wall0 + 2000 && x.t <= wall1)
      const mx = (f) => Math.max(...rows.map(f)), avg = (f) => rows.reduce((s, x) => s + f(x), 0) / Math.max(1, rows.length)
      if (rows.length) r.app = { rss_max_mb: +(mx((x) => x.rss) / 2 ** 20).toFixed(1), anon_max_mb: +(mx((x) => x.anon || 0) / 2 ** 20).toFixed(1), heap_max_mb: +(mx((x) => x.heap) / 2 ** 20).toFixed(1), cpu_avg_pct_of_core: +(avg((x) => x.cpu_ms) / 10).toFixed(1),
        eld_p99_median_ms: +q(rows.map((x) => x.eld_p99).sort((a, b) => a - b), 0.5).toFixed(1), eld_max_ms: +mx((x) => x.eld_max).toFixed(1) }
    } catch (_) {}
  }
  return r
}

const results = []
const rates = o.rates.split(',').map(Number)
for (let i = 0; i < rates.length; i++) {
  const r = await stage(rates[i], i + Math.floor(Math.random() * 50) * 2)
  results.push(r)
  console.log(`mix ${r.mix} rate ${r.rate}/s: ok ${r.achieved_ok_rps}/s err ${(r.error_rate * 100).toFixed(1)}% p50 ${r.p50} p95 ${r.p95} p99 ${r.p99} ms` +
    (r.app ? ` | rss ${r.app.rss_max_mb}MB cpu ${r.app.cpu_avg_pct_of_core}% eld99 ${r.app.eld_p99_median_ms}ms` : '') + ` | ${JSON.stringify(r.status)}`)
  if (o.out) fs.writeFileSync(o.out, JSON.stringify(results, null, 1))
  if (r.p95 > Number(o['stop-p95-ms']) || r.error_rate > Number(o['stop-errors'])) { console.log('past the knee: stopping'); break }
  await sleep(Number(o['pause-s']) * 1000)
}
