// apps/route-faults.test.mjs: the site counts the faults simulate_buy and check_before_buy serve, for stp-health to tell
// (owner, 05.12.2026: a crash on chain=constructor was served for hours and nobody was told). The counter on its own,
// then the site itself: an exception thrown inside each route, over HTTP and MCP, shows in /api/status/faults as a count
// and nothing else.
//
// Run: node apps/route-faults.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { createFaultLog, faultKindOf, watched, FAULT_ROUTES } from './route-faults.mjs'
import { tag5xx } from './server-5xx-reasons.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

console.log('the kind of an answer')
check('below 500 is no fault', faultKindOf(200) === null && faultKindOf(400) === null && faultKindOf(429) === null && faultKindOf(undefined) === null)
check('a 500 is a server error', faultKindOf(500) === 'server_error' && faultKindOf(502, '5') === 'server_error')
check('a 503 that says when to ask again is the site\'s own answer, counted apart', faultKindOf(503, '60') === 'unavailable' && faultKindOf(503, 2) === 'unavailable')
check('a 503 without Retry-After is a server error', faultKindOf(503) === 'server_error' && faultKindOf(503, '') === 'server_error')
// The 5xx tag (apps/server-5xx-reasons.mjs) splits as /stats does: a designed refusal or a dependency's trouble is the
// site's own answer, an exception is an error, and with no tag (or other) the headers decide as before.
check('a tagged designed refusal or busy is unavailable, even without Retry-After', faultKindOf(503, null, 'registry_stale') === 'unavailable' && faultKindOf(503, null, 'held:newly_listed') === 'unavailable' && faultKindOf(503, null, 'busy') === 'unavailable' && faultKindOf(503, null, 'upstream') === 'unavailable')
check('a tagged 500 or 502 always alerts, whatever its reason; only a tagged 503 is the site\'s own answer', faultKindOf(500, null, 'registry_stale') === 'server_error' && faultKindOf(502, '60', 'busy') === 'server_error' && faultKindOf(503, null, 'restarting') === 'unavailable')
check('a tagged timeout is no designed answer: the headers decide, as before', faultKindOf(503, null, 'timeout') === 'server_error' && faultKindOf(503, '30', 'timeout') === 'unavailable')
check('a tagged unhandled 5xx is a server error, even with Retry-After', faultKindOf(500, null, 'unhandled') === 'server_error' && faultKindOf(503, '60', 'unhandled') === 'server_error')
check('other, a word off the list, or no tag: the headers decide', faultKindOf(503, null, 'other') === 'server_error' && faultKindOf(503, '60', 'other') === 'unavailable' && faultKindOf(503, null, 'held:made_up') === 'server_error' && faultKindOf(503, null, null) === 'server_error')

console.log('the counter')
{
  let t = Date.parse('2026-12-05T10:00:00Z')
  const f = createFaultLog({ now: () => t })
  f.note('simulate', 'exception'); t += 1000; f.note('check_before_buy', 'server_error', 500); f.note('simulate', 'unavailable', 503); f.note('nowhere', 'exception'); f.note('simulate', 'odd')
  const s = f.status()
  check('counts per route and kind, since the process started', s.since === '2026-12-05T10:00:00.000Z' && s.routes.simulate.exception === 1 && s.routes.check_before_buy.server_error === 1 && s.routes.simulate.unavailable === 1)
  check('the alerting total leaves out the designed 503s', s.alerting === 2, String(s.alerting))
  check('the last alerting fault is named by route, kind and status, with its time', s.last.route === 'check_before_buy' && s.last.kind === 'server_error' && s.last.status === 500 && s.last.at === '2026-12-05T10:00:01.000Z')
  check('an unknown route or kind is not counted', Object.keys(s.routes).join() === FAULT_ROUTES.join() && !('nowhere' in s.routes))
  check('the answer is a copy: a reader cannot change the counts', (() => { s.routes.simulate.exception = 99; return f.status().routes.simulate.exception === 1 })())
}

console.log('a handler, watched')
{
  const res = () => { const r = new EventEmitter(); r.statusCode = 200; r.headers = {}; r.getHeader = (k) => r.headers[k]; r.finish = (code, h = {}) => { r.statusCode = code; r.headers = h; r.emit('finish') }; return r }
  const f = createFaultLog()
  const a = res(); await watched(f, 'simulate', a, async () => a.finish(200))
  const b = res(); await watched(f, 'simulate', b, async () => b.finish(500))
  const c = res(); await watched(f, 'simulate', c, async () => c.finish(503, { 'retry-after': '60' }))
  const d = res(); let threw = false
  try { await watched(f, 'check_before_buy', d, async () => { throw new Error('boom') }) } catch (_) { threw = true }
  d.finish(500) // the site's own 500 after the throw
  const s = f.status()
  check('a 200 is not counted, a 500 is', s.routes.simulate.server_error === 1 && s.routes.simulate.exception === 0, JSON.stringify(s.routes.simulate))
  check('a designed 503 is counted as unavailable', s.routes.simulate.unavailable === 1)
  check('a throw is counted once, as an exception, and rethrown for the site\'s 500', threw && s.routes.check_before_buy.exception === 1 && s.routes.check_before_buy.server_error === 0, JSON.stringify(s.routes.check_before_buy))
  // The answer's 5xx tag is read at the finish: a tagged designed refusal is unavailable even with no Retry-After.
  const g = createFaultLog()
  const e = tag5xx(res(), 'registry_stale'); await watched(g, 'simulate', e, async () => e.finish(503))
  check('a 503 tagged as a designed refusal is unavailable, read from the response at its finish', g.status().routes.simulate.unavailable === 1 && g.status().routes.simulate.server_error === 0, JSON.stringify(g.status().routes.simulate))
}

console.log('the site itself')
{
  const fx = (f) => JSON.parse(fs.readFileSync(new URL('../tests/fixtures/issuers/' + f, import.meta.url), 'utf8'))
  const CB = fx('coinbase-tokenized-stocks.json'), RHA = fx('robinhood-assets.json'), RHP = fx('robinhood-prices.json')
  const LISTED = CB.tokens[0].contract_address.toLowerCase()
  const ok = (body) => ({ ok: true, status: 200, json: async () => structuredClone(body) })
  const fetchImpl = async (url) => {
    const u = String(url)
    if (u.startsWith(COINBASE_URL)) return ok(CB)
    if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok(RHP)
    if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok(RHA)
    return { ok: false, status: 404, json: async () => ({}) }
  }
  // simulate_buy reads its environment while it answers: armed, every read throws, as a bug inside the run would.
  let armed = false
  const env = new Proxy({}, { get (_, k) { if (armed && typeof k === 'string') throw new Error('a bug inside simulate_buy'); return undefined } })
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-faults-'))
  const logs = []
  const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }, fetchImpl, now: () => Date.now(), log: (m) => logs.push(String(m)), analytics: { enabled: false },
    simulate: { env, fetchImpl: async () => { throw new TypeError('fetch failed') } } })
  const { port } = await app.start(0, '127.0.0.1')
  const at = (p) => `http://127.0.0.1:${port}/stocks${p}`
  const faults = async () => (await fetch(at('/api/status/faults'))).json()
  let ip = 0
  const get = async (p) => (await fetch(at(p), { headers: { 'x-real-ip': '198.51.100.' + (++ip) } })).status
  const mcp = async (name) => (await fetch(at('/mcp'), { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': '198.51.100.' + (++ip) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { chain: 'base', token: LISTED, usd: 25 } } }) })).json()
  const q = `?chain=base&token=${LISTED}&usd=25`
  const healthy = await get('/api/simulate' + q)
  const f0 = await faults()
  check('an answer with every upstream down is still an answer, and no fault', healthy === 200 && f0.alerting === 0, JSON.stringify([healthy, f0.alerting]))
  armed = true
  const s = await get('/api/simulate' + q), c = await get('/api/check_before_buy' + q)
  const ms = await mcp('simulate_buy'), mc = await mcp('check_before_buy')
  armed = false
  const f1 = await faults()
  check('a throw inside simulate_buy is a 500 on both routes', s === 500 && c === 500, JSON.stringify([s, c]))
  check("...and an error on both MCP tools", ms.result?.isError === true && mc.result?.isError === true, JSON.stringify([ms, mc]).slice(0, 400))
  check('/api/status/faults counts each, by route, as an exception', f1.routes.simulate.exception === 1 && f1.routes.check_before_buy.exception === 1 && f1.routes['mcp:simulate_buy'].exception === 1 && f1.routes['mcp:check_before_buy'].exception === 1 && f1.alerting === 4, JSON.stringify(f1.routes))
  check('a tool error is the tool\'s count, not also the /mcp endpoint\'s (one fault, told once)', f1.routes.mcp && f1.routes.mcp.exception === 0 && f1.routes.mcp.server_error === 0, JSON.stringify(f1.routes.mcp))
  check('the /mcp endpoint itself is watched: a throw or a 5xx around any tool is counted too', /BASE_PATH \+ '\/mcp'\) return watched\(faults, 'mcp', res, \(\) => routeMcp\(req, res\)\)/.test(fs.readFileSync(new URL('./stocks-web.mjs', import.meta.url), 'utf8')))
  check('...with counts only: no error text, no request, no answer', !/bug inside|0x[0-9a-f]{40}|chain=|usd/.test(JSON.stringify(f1)), JSON.stringify(f1))
  check('the error itself still goes to the journal', logs.some((l) => l.includes('a bug inside simulate_buy')))
  const bad = await get('/api/simulate?chain=constructor&token=TSLA&usd=25')
  const f2 = await faults()
  check('a refused argument is a 400 and no fault', bad === 400 && f2.alerting === 4, JSON.stringify([bad, f2.routes]))
  const free = await fetch(at('/api/status/faults'), { headers: { 'x-real-ip': '198.51.100.250' } })
  check('the status route answers and is never cached', free.status === 200 && free.headers.get('cache-control') === 'no-store')
  await app.stop()
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failures.length) console.log(failures.join('\n'))
process.exit(failed ? 1 : 0)
