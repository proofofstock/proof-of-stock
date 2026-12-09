// scripts/loadtest/app-under-test.mjs: apps/stocks-web.mjs as the service runs it, for a capacity run
// (scripts/loadtest/README.md), with every outside call sent to scripts/loadtest/fake-upstreams.mjs and nothing else.
// The global fetch is replaced too, so no part of the site can reach a real service by a path this file missed.
//
// Once a second it appends one line to --stats: the process's RSS and heap, the CPU it used in that second, and the
// event loop's delay (p50, p99, max) over that second.
//
// Run it under the service's own limits, as on the host (deployment/systemd/stp-web.service):
//   systemd-run --user --scope -p CPUQuota=50% -p MemoryMax=384M node scripts/loadtest/app-under-test.mjs \
//     --port 3105 --fake http://127.0.0.1:4900 --dir /tmp/pos-lt --stats /tmp/pos-lt/app-stats.jsonl
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { addresses, writeRoots } from './synthetic.mjs'

const { values: o } = parseArgs({ options: {
  port: { type: 'string', default: '3105' }, fake: { type: 'string', default: 'http://127.0.0.1:4900' },
  dir: { type: 'string' }, stats: { type: 'string' }, base: { type: 'string', default: '450' }, robinhood: { type: 'string', default: '170' },
  'aggregator-per-s': { type: 'string' },
} })
if (!o.dir) throw new Error('--dir is required: the made-up readings and the counter go there')
const realFetch = globalThis.fetch
const fake = new URL(o.fake)
function routed (url, init) {
  const u = new URL(String(url instanceof Request ? url.url : url))
  if (u.hostname === '127.0.0.1' || u.hostname === 'localhost') return realFetch(url, init)
  return realFetch(`${fake.origin}/${u.host}${u.pathname}${u.search}`, init)
}
globalThis.fetch = routed

const addr = addresses({ base: Number(o.base), robinhood: Number(o.robinhood) })
fs.rmSync(o.dir, { recursive: true, force: true })
const roots = writeRoots(path.join(o.dir, 'roots'), addr)
for (const d of ['analytics', 'agent-test']) fs.mkdirSync(path.join(o.dir, d), { recursive: true })

const { createStocksWeb } = await import('../../apps/stocks-web.mjs')
let logged = 0
const app = createStocksWeb({
  roots, fetchImpl: routed, log: (m) => { if (logged++ < 200) console.log(String(m).slice(0, 300)) },
  analytics: { dir: path.join(o.dir, 'analytics') }, exam: { url: null }, agentTestDir: path.join(o.dir, 'agent-test'),
  // Off: the B20 reader needs a factory mirror the fake world does not model (as in apps/stocks-web.test.mjs).
  b20: { enabled: false },
  // Off: the list locks need the factory mirror the recorder writes. Their verdict is computed once per registry read and
  // cached (listedRecords in apps/stocks-web.mjs), so a request costs the same either way.
  listLocks: false,
  simulate: { fetchImpl: routed, env: {}, ...(o['aggregator-per-s'] ? { aggregatorPerS: Number(o['aggregator-per-s']) } : {}) },
  x402Module: null,
})
const a = await app.start(Number(o.port), '127.0.0.1')
console.log(`[app-under-test] listening on ${a.address}:${a.port}, pid ${process.pid}`)

if (o.stats) {
  const h = monitorEventLoopDelay({ resolution: 5 }); h.enable()
  let cpu = process.cpuUsage()
  const out = fs.openSync(o.stats, 'w')
  setInterval(() => {
    const m = process.memoryUsage(), c = process.cpuUsage(cpu); cpu = process.cpuUsage()
    // RssAnon is what the host's 140 MB is counted in; Linux only.
    let anon = null; try { anon = Number(/RssAnon:\s+(\d+)/.exec(fs.readFileSync('/proc/self/status', 'utf8'))[1]) * 1024 } catch (_) {}
    fs.writeSync(out, JSON.stringify({ t: Date.now(), rss: m.rss, anon, heap: m.heapUsed, ext: m.external, cpu_ms: Math.round((c.user + c.system) / 1000),
      eld_p50: h.percentile(50) / 1e6, eld_p99: h.percentile(99) / 1e6, eld_max: h.max / 1e6 }) + '\n')
    h.reset()
  }, 1000).unref()
}
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { app.stop().finally(() => process.exit(0)) })
