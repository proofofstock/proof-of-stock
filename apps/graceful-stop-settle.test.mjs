// apps/graceful-stop-settle.test.mjs: a stop waits for a settlement, not for its socket (outside audit of PR 651, 18.12).
// A client that goes away while its payment is being settled (nginx's proxy_read_timeout, a dropped connection) closes
// the response; the settlement runs on. The drain holds it by `settle`, so the process does not exit under it.
//
// Held here: the drain's own rule (with a control that shows the hole without it), its cap, that `settle` passes the
// settlement's answer and failure through, and the site itself: createStocksWeb, its /api/pass bought by a client that
// leaves mid-settlement, then the app's stop.
//
// Run: node apps/graceful-stop-settle.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { createDrain } from './graceful-stop.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
  stopAtExpect(l)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** A stop that has not ended within `ms` is reported as such, never waited for without end. */
const within = (p, ms) => Promise.race([p, sleep(ms).then(() => 'still waiting')])
/** A request whose client goes away after `leaveMs`, as nginx does at its proxy_read_timeout. */
const leaveAfter = (port, p, leaveMs, headers = {}) => new Promise((resolve) => {
  const q = http.request({ host: '127.0.0.1', port, path: p, agent: false, headers }, (r) => { r.resume() })
  q.on('error', () => resolve('left'))
  q.end()
  setTimeout(() => { q.destroy(); resolve('left') }, leaveMs)
})
const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)))

/** The site, offline: its stores in a temp dir, no outside call, and an x402 module whose purchase is `purchase`. */
async function makeSite ({ purchase, drain = { ms: 100, payMs: 5000 } }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-settle-site-'))
  const sub = (n) => { const d = path.join(tmp, n); fs.mkdirSync(d, { recursive: true }); return d }
  const x402Module = () => ({
    enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass', settlesV2: 'self',
    pausedUntil: () => 0, passUntil: () => 0, passActive: () => false, passRateOf: () => 600,
    accepts: ({ resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
    purchase,
  })
  const app = createStocksWeb({
    roots: { base: sub('base'), robinhood: sub('robinhood') }, labDir: sub('lab'), agentTestDir: sub('agent-test'),
    analytics: { dir: sub('analytics'), interfaces: () => ({}) }, signals: { dir: sub('signals') }, tokenCards: { dir: null },
    fetchImpl: async () => { throw new Error('no outside call in this test') }, listLocks: false, listingHold: { enabled: false },
    exam: { url: null }, b20: { enabled: false }, x402Module, drain, log: () => {},
  })
  const { port } = await app.start(0, '127.0.0.1')
  return { app, port, done: async () => { await within(app.stop(), 6000); fs.rmSync(tmp, { recursive: true, force: true }) } }
}
/** Spend a client's free minute: its next call is a paid one. The last answer, a 402. */
async function spendMinute (port, ip) {
  let last = null
  for (let i = 0; i < 70 && (!last || last.status !== 402); i++) last = await fetch(`http://127.0.0.1:${port}/stocks/api/find?chain=base&q=nvda`, { headers: ip })
  return last && last.status
}
const MCP_LIST = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })

console.log('the drain holds a settlement, not its socket')
{
  let settled = false
  const server = http.createServer(async (req, res) => {
    await drain.settle(async () => { await sleep(800); settled = true })
    res.end('paid')
  })
  const drain = createDrain(server, { drainMs: 100, payDrainMs: 5000 })
  const port = await listen(server)
  await leaveAfter(port, '/pay', 150)
  await sleep(50)
  check('the client has gone: no request is in flight, one settlement is', drain.inFlight() === 0 && drain.settlingNow() === 1, `${drain.inFlight()} in flight, ${drain.settlingNow()} settling`)
  const t0 = Date.now()
  const r = await within(drain.stop(), 3000)
  check('the stop ends only once the settlement has', settled === true && r !== 'still waiting' && Date.now() - t0 >= 500, JSON.stringify({ settled, r }))
  check('...and says it drained, with nothing left settling', r.drained === true && r.settling === 0, JSON.stringify(r))

  // The control: the same payment, not held by settle, is lost to the stop when its client leaves.
  let lost = false
  const s2 = http.createServer(async (req, res) => { await sleep(800); lost = true; res.end('paid') })
  const d2 = createDrain(s2, { drainMs: 100, payDrainMs: 5000 })
  const p2 = await listen(s2)
  await leaveAfter(p2, '/pay', 150)
  await sleep(50)
  await d2.stop()
  check('the control: without settle, the stop ends while that payment still runs (the hole this closes)', lost === false)
  await sleep(900)
}

console.log('a settlement past the payment\'s cap')
{
  const server = http.createServer(() => {})
  const said = []
  const drain = createDrain(server, { drainMs: 100, payDrainMs: 400, log: (l) => said.push(l) })
  await listen(server)
  drain.settle(() => new Promise(() => {}))
  const t0 = Date.now()
  const r = await within(drain.stop(), 3000)
  check('the stop goes on without it at the payment\'s cap, and says one is still running', r !== 'still waiting' && r.drained === false && r.settling === 1 && Date.now() - t0 >= 350 && said.some((l) => /ALERT 1 settlement/.test(l)), JSON.stringify({ r, said }))
}

console.log('a payment step held from its first moment to its bookkeeping (hold)')
{
  const drain = createDrain(http.createServer(), { drainMs: 100, payDrainMs: 5000 })
  const release = drain.hold()
  check('a hold counts as a settlement running', drain.settlingNow() === 1 && drain.stopped() === false)
  const t0 = Date.now()
  const stopping = drain.stop()
  await sleep(300)
  check('...the stop waits for it, with no request in flight and no purchase started', drain.stopped() === false)
  release(); release()
  const r = await within(stopping, 3000)
  check('...ends when it is released (twice is once), and is then over', r !== 'still waiting' && r.drained === true && drain.settlingNow() === 0 && drain.stopped() === true && Date.now() - t0 >= 300, JSON.stringify(r))
}

console.log('settle passes the settlement through')
{
  const drain = createDrain(http.createServer())
  const ok = await drain.settle(async () => ({ ok: true, header: 'r' }))
  let thrown = null
  try { await drain.settle(async () => { throw new Error('the facilitator said no') }) } catch (e) { thrown = e.message }
  let syncThrown = null
  try { await drain.settle(() => { throw new Error('at once') }) } catch (e) { syncThrown = e.message }
  check('its answer, and its failure (thrown at once or later), unchanged; nothing left counted', ok.ok === true && ok.header === 'r' && thrown === 'the facilitator said no' && syncThrown === 'at once' && drain.settlingNow() === 0, JSON.stringify({ ok, thrown, syncThrown, n: drain.settlingNow() }))
}

console.log('the site: a pass bought by a client that leaves mid-settlement, then the stop')
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-settle-'))
  const sub = (n) => { const d = path.join(tmp, n); fs.mkdirSync(d, { recursive: true }); return d }
  let settled = false, began = false
  const x402Module = () => ({
    enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass', settlesV2: 'self',
    pausedUntil: () => 0, passUntil: () => 0, passActive: () => false, passRateOf: () => 600,
    accepts: ({ resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
    purchase: async () => { began = true; await sleep(1000); settled = true; return { ok: true, header: 'r' } },
  })
  const app = createStocksWeb({
    roots: { base: sub('base'), robinhood: sub('robinhood') }, labDir: sub('lab'), agentTestDir: sub('agent-test'),
    analytics: { dir: sub('analytics'), interfaces: () => ({}) }, signals: { dir: sub('signals') }, tokenCards: { dir: null },
    fetchImpl: async () => { throw new Error('no outside call in this test') }, listLocks: false, listingHold: { enabled: false },
    exam: { url: null }, b20: { enabled: false }, x402Module, drain: { ms: 100, payMs: 5000 }, log: () => {},
  })
  const { port } = await app.start(0, '127.0.0.1')
  await leaveAfter(port, '/stocks/api/pass', 200, { 'x-payment': 'e30=' })
  await sleep(50)
  check('the client has gone and the settlement it reached runs on, held as a step and as a purchase (two)', app.drainState().inFlight === 0 && app.drainState().settling === 2 && began === true && settled === false, JSON.stringify(app.drainState()))
  const r = await within(app.stop(), 4000)
  check('the site\'s stop ends only once the settlement has', settled === true && r !== 'still waiting', JSON.stringify({ settled, r }))
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log('the site\'s paid MCP call: held while its body is still being read, before any purchase')
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-settle-mcp-'))
  const sub = (n) => { const d = path.join(tmp, n); fs.mkdirSync(d, { recursive: true }); return d }
  let purchases = 0, settled = false
  const x402Module = () => ({
    enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass', settlesV2: 'self',
    pausedUntil: () => 0, passUntil: () => 0, passActive: () => settled, passRateOf: () => 600,
    accepts: ({ resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
    purchase: async () => { purchases++; await sleep(600); settled = true; return { ok: true, header: 'r' } },
  })
  const app = createStocksWeb({
    roots: { base: sub('base'), robinhood: sub('robinhood') }, labDir: sub('lab'), agentTestDir: sub('agent-test'),
    analytics: { dir: sub('analytics'), interfaces: () => ({}) }, signals: { dir: sub('signals') }, tokenCards: { dir: null },
    fetchImpl: async () => { throw new Error('no outside call in this test') }, listLocks: false, listingHold: { enabled: false },
    exam: { url: null }, b20: { enabled: false }, x402Module, drain: { ms: 100, payMs: 5000 }, log: () => {},
  })
  const { port } = await app.start(0, '127.0.0.1')
  const ip = { 'x-real-ip': '198.51.100.77' }
  // The client's free minute, spent: its next call is paid.
  let last = null
  for (let i = 0; i < 70 && (!last || last.status !== 402); i++) last = await fetch(`http://127.0.0.1:${port}/stocks/api/find?chain=base&q=nvda`, { headers: ip })
  check('control: the client is past its free minute', last && last.status === 402, String(last && last.status))
  // A paid call the route refuses before taking its payment (a 415): nothing was taken, and the stop is not held by it.
  const refused = await fetch(`http://127.0.0.1:${port}/stocks/mcp`, { method: 'POST', headers: { ...ip, 'content-type': 'text/plain', 'x-payment': 'e30=' }, body: 'x' })
  await sleep(50)
  check('a held payment the route refuses (415) is never taken, and holds nothing once answered', refused.status === 415 && purchases === 0 && app.drainState().settling === 0, JSON.stringify({ s: refused.status, purchases, ...app.drainState() }))
  // The MCP call with its payment: the headers now, the body later. The route holds the payment while it reads the body.
  let answered = null
  const q = http.request({ host: '127.0.0.1', port, path: '/stocks/mcp', method: 'POST', agent: false, headers: { ...ip, 'content-type': 'application/json', 'x-payment': 'e30=' } }, (r) => { r.resume(); r.on('end', () => { answered = r.statusCode }) })
  q.on('error', () => { answered = 'error' })
  q.flushHeaders()
  await sleep(150)
  check('the payment is held from its first moment: counted while the body is still to come, no purchase yet', app.drainState().settling === 1 && purchases === 0, JSON.stringify({ ...app.drainState(), purchases }))
  const stopping = app.stop()
  await sleep(150)
  q.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))
  const r = await within(stopping, 4000)
  await sleep(50)
  check('the stop that began meanwhile ends only after the purchase taken then, and its paid answer reached the client', r !== 'still waiting' && purchases === 1 && settled === true && answered === 200, JSON.stringify({ r, purchases, settled, answered }))
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log('the site\'s paid MCP call: a client that leaves after its purchase began')
{
  let purchases = 0, settled = false
  const site = await makeSite({ purchase: async () => { purchases++; await sleep(800); settled = true; return { ok: true, header: 'r' } } })
  const ip = { 'x-real-ip': '198.51.100.78' }
  check('control: past its free minute', (await spendMinute(site.port, ip)) === 402)
  const q = http.request({ host: '127.0.0.1', port: site.port, path: '/stocks/mcp', method: 'POST', agent: false, headers: { ...ip, 'content-type': 'application/json', 'x-payment': 'e30=' } }, (r) => r.resume())
  q.on('error', () => {})
  q.end(MCP_LIST)
  for (let i = 0; i < 100 && purchases === 0; i++) await sleep(10)
  q.destroy()
  await sleep(50)
  // Held as the step (the gate) and as the purchase (settle): the step is not let go because its client left.
  check('the client has gone mid-purchase: the step is still held, beside its purchase (two)', purchases === 1 && settled === false && site.app.drainState().inFlight === 0 && site.app.drainState().settling === 2, JSON.stringify({ purchases, settled, ...site.app.drainState() }))
  const r = await within(site.app.stop(), 4000)
  check('...and the stop ends only once the purchase has', r !== 'still waiting' && settled === true, JSON.stringify({ r, settled }))
  await site.done()
}

console.log('a payment that arrives once the stop is over is refused, nothing taken, and not held against the client')
{
  // Over HTTP a stop cannot be over while a paying request still runs (it waits, then cuts it), so the drain says so by
  // hand here: the real one, with `stopped` answered by the test, while the server still takes requests.
  let over = false, purchases = 0
  const drain = { ms: 100, payMs: 5000, create: (server, o) => { const d = createDrain(server, o); return { ...d, stopped: () => over } } }
  const site = await makeSite({ purchase: async () => { purchases++; return { ok: true, header: 'r' } }, drain })
  const ip = { 'x-real-ip': '198.51.100.79' }
  over = true
  const passes = []
  for (let i = 0; i < 6; i++) { const r = await fetch(`http://127.0.0.1:${site.port}/stocks/api/pass`, { headers: { ...ip, 'x-payment': 'e30=' } }); passes.push({ s: r.status, ra: r.headers.get('retry-after'), b: await r.json() }) }
  check('/api/pass: a 503 with Retry-After 5, code unavailable, ask_again_later, and the module never asked', passes.every((p) => p.s === 503 && p.ra === '5' && p.b.code === 'unavailable' && p.b.action === 'ask_again_later' && /not taken/.test(p.b.error)) && purchases === 0, JSON.stringify(passes[0]))
  check('control: the MCP client is past its free minute', (await spendMinute(site.port, ip)) === 402)
  const calls = []
  for (let i = 0; i < 6; i++) { const r = await fetch(`http://127.0.0.1:${site.port}/stocks/mcp`, { method: 'POST', headers: { ...ip, 'content-type': 'application/json', 'x-payment': 'e30=' }, body: MCP_LIST }); calls.push({ s: r.status, ra: r.headers.get('retry-after'), b: await r.json() }) }
  check('the paid MCP call: the same 503, the code in error.data, the module never asked', calls.every((c) => c.s === 503 && c.ra === '5' && c.b.error && c.b.error.data && c.b.error.data.code === 'unavailable') && purchases === 0, JSON.stringify(calls[0]))
  over = false
  const after = await fetch(`http://127.0.0.1:${site.port}/stocks/api/pass`, { headers: { ...ip, 'x-payment': 'e30=' } })
  check('...twelve refusals are not failed payments: the next payment is taken, never capped (429)', after.status === 200 && purchases === 1, String(after.status))
  await site.done()
}

console.log('every settlement of the site goes through the drain')
{
  const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
  const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
  const files = fs.readdirSync(here).filter((f) => f.endsWith('.mjs') && !/\.test\.mjs$|\.soak\.test\.mjs$/.test(f))
  const calls = files.flatMap((f) => { const t = strip(fs.readFileSync(path.join(here, f), 'utf8')); return [...t.matchAll(/x402\.purchase\(/g)].map((m) => ({ f, at: m.index, line: t.slice(Math.max(0, m.index - 40), m.index + 40) })) })
  check('the one x402.purchase( call is inside drain.settle(', calls.length === 1 && /drain\.settle\(\(\) => x402\.purchase\(/.test(calls[0].line), JSON.stringify(calls))
  const web = strip(fs.readFileSync(path.join(here, 'stocks-web.mjs'), 'utf8'))
  const body = web.slice(web.indexOf('async function purchaseOrUnknown'), web.indexOf('drain.settle(() => x402.purchase('))
  check('...and a stop that is over refuses it before it starts', /if \(drain\.stopped\(\)\) \{[\s\S]*?restarting: true[\s\S]*?\}/.test(body))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
process.exit(0)
