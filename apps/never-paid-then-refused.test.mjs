// @ts-check
// apps/never-paid-then-refused.test.mjs: a call that is refused, or that fails for a reason on our side, takes no payment
// and leaves a pass or a key as it was, on every route and MCP tool that can take one (apps/answer-first.mjs). The refusal
// is the one an unpaid caller gets, and a call that is answered is paid for and charged as before. Through the site, with a
// stand-in payment module. Synthetic fixtures only, no network.
//
// Run: node apps/never-paid-then-refused.test.mjs
import fs from 'node:fs'
import diagnostics from 'node:diagnostics_channel'
import http from 'node:http'
import path from 'node:path'
import { tempDir } from '../scripts/lib/test-tmp.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'
import { answerFirst, heldAnswer, toolRefusedAs, withoutCandidates, NO_CANDIDATES } from './answer-first.mjs'
import { createPaymentContext } from './payment-context.mjs'
import { createSimulator } from './stocks-simulate.mjs'
import { createScanBudget } from './stocks-wallet-scan.mjs'
import { createStocksWeb, FREE_PER_MINUTE } from './stocks-web.mjs'
import { COINBASE_URL } from '../evm/core/stocks/registries.mjs'
import { createPartnerKeys, newKey, writeKeysFile } from './partner-keys.mjs'
import { main as dailyMain } from '../scripts/stocks/peg-daily.mjs'

let passed = 0, failed = 0
const check = (/** @type {string} */ label, /** @type {unknown} */ cond, /** @type {unknown} */ detail = '') => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + String(detail).slice(0, 600) : '')
  console.log(line); stopAtExpect(line)
}
const hex = (/** @type {number} */ n) => '0x' + n.toString(16).padStart(40, '0')

console.log('the answer first')
{
  let n = 0
  const a = answerFirst({ make: () => ++n, refused: (x) => (x > 1 ? 400 : 0) })
  check('an answer is made once, whoever asks for it first', await a.refuses() === 0 && await a.answer() === 1 && await a.answer() === 1 && n === 1, n)
  const costly = answerFirst({ make: () => { n = 100; return 'whole' }, look: () => null, refused: () => 400 })
  check('a costly answer is not made to learn whether it is refused', await costly.refuses() === 0 && n === 1, n)
  const said = answerFirst({ make: () => 'whole', look: () => 'no', refused: () => 503 })
  check('a refusal the look finds is the answer', await said.refuses() === 503 && await said.answer() === 'no')
  check('a route that says nothing is a fault, not an answer', await heldAnswer(() => {}).then(() => false, () => true))
  const found = { error: 'a list', code: 'bad_arguments', reason: 'ticker_not_exact', candidates: [{ address: hex(1) }], next: [{ candidates: [hex(1)] }] }
  const bare = withoutCandidates(found), inTool = withoutCandidates({ jsonrpc: '2.0', id: 7, result: { isError: true, content: [{ type: 'text', text: hex(1) }], structuredContent: found } })
  check('a ticker refused without its candidates: the reason, the code and why', bare.error === NO_CANDIDATES && bare.reason === 'ticker_not_exact' && bare.code === 'bad_arguments' && inTool.id === 7 && inTool.result.isError === true && !JSON.stringify([bare, inTool]).includes(hex(1)), JSON.stringify([bare, inTool]))
  const as = (/** @type {any} */ result) => toolRefusedAs({ jsonrpc: '2.0', id: 1, result })
  check('a tool\'s refusal: 0 for an answer, 503 when it is to be asked again, else 400', as({ structuredContent: { action: 'ask_again_later' } }) === 0 && as({ isError: true, structuredContent: { action: 'ask_again_later' } }) === 503 && as({ isError: true, structuredContent: { action: 'fix_arguments' } }) === 400 && toolRefusedAs({ error: { code: -32602 } }) === 400)
  const other = { error: 'x', candidates: [] }
  check('...and any other refusal as it is', withoutCandidates(other) === other && withoutCandidates(null) === null)
}

console.log('a look takes nothing')
{
  const budget = /** @type {any} */ (createScanBudget({ perMin: 10, now: () => 0 }))
  for (let i = 0; i < 5; i++) budget.take(8, 'a', true, true)
  check('a look at the scans\' budget reserves none of it', budget.take(8, 'b', true) === true && budget.take(8, 'b', true, true) === false)
}

console.log('a key\'s units given back')
{
  let t = 1000e3
  const own = createPartnerKeys({ dir: null, now: () => t })
  /** @type {any} */
  const k = { id: 'k1', units_per_minute: 20 }
  const room = () => { let n = 0; while (own.charge(k, 1)) n++; return n }
  own.charge(k, 5)
  check('never more than that second still holds', own.giveBack(k, 1000, 9) === 5 && room() === 20)
  t += 60e3
  own.charge(k, 5)
  const was = Math.floor(t / 1000)
  t += 60e3
  own.charge(k, 7) // the same slot of the window, a minute on
  check('nothing once that second has left the window', own.giveBack(k, was, 5) === 0 && room() === 13)
}

const DAY = '2026-11-14'
let clock = Date.parse('2026-11-20T12:00:00Z')
const LISTED = '0xb200000000000000000000' + 'ab'.repeat(9)
const tmp = tempDir('never-paid-then-refused-')
const roots = { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }
for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
const reading = (/** @type {string} */ at) => ({ run_id: at, observed_at: at, token_address: LISTED, symbol: 'NVDAc', reference: { age_s: 60 }, pools: { eligible: 2, top: [{ liquidity_usd: 50000, quote_symbol: 'USDC' }] }, premium: 0.01, premium_refused: null })
fs.writeFileSync(path.join(roots.base, 'stock-peg', `stock-peg-${DAY}.jsonl`), JSON.stringify(reading(`${DAY}T10:00:00Z`)) + '\n')
await dailyMain(['--chain=base', `--root=${roots.base}`, '--max-days=1'], /** @type {any} */ ({ now: clock, print: () => {} }))

let listUp = false, nodeCalls = 0
const token = (/** @type {string} */ address, /** @type {string} */ symbol, /** @type {string} */ name, /** @type {string} */ isin) => ({ contract_address: address, symbol, name, isin, multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-11-19T21:00:00Z', total_supply: '5' })
/** What the issuer's list holds now. */
const issued = [token(LISTED, 'NVDAc', 'NVIDIA', 'US67066G1040')]
const fetchImpl = async (/** @type {unknown} */ url) => {
  if (String(url).startsWith(COINBASE_URL)) return listUp ? new Response(JSON.stringify({ tokens: issued })) : new Response('{}', { status: 503 })
  nodeCalls++
  return new Response('{}', { status: 503 })
}
const keysDir = path.join(tmp, 'keys')
const UNITS = 40
/** @type {Array<ReturnType<typeof newKey>>} */
const keys = Array.from({ length: 90 }, (_, i) => newKey({ name: `k${i}`, unitsPerMinute: UNITS, now: clock, opensPass: true }))
writeKeysFile(keysDir, { keys: keys.map((k) => k.record) })
const nextKey = () => { const k = keys.pop(); if (!k) throw new Error('more keys are needed'); return { 'x-real-ip': newIp(), 'x-pos-key': k.key } }

// The payment module's stand-in: every payment is taken and counted, and `settling` runs while it settles.
const PASS_RATE = 120
const passes = new Map(), taken = { n: 0 }
/** @type {() => Promise<void>} */
let settling = async () => {}
const x402Module = () => ({
  enabled: true, wallet: hex(2), priceUsd: 0.01, passMinutes: 10, passRate: PASS_RATE, description: 'a pass', settlesV2: 'self',
  pausedUntil: () => 0, passUntil: (/** @type {string} */ k) => passes.get(k) || 0, passActive: (/** @type {string} */ k) => clock < (passes.get(k) || 0), passRateOf: () => PASS_RATE,
  accepts: (/** @type {any} */ { resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
  purchase: async (/** @type {unknown} */ _h, /** @type {string} */ k) => { taken.n++; await settling(); passes.set(k, clock + 600e3); return { ok: true, header: 'r' } },
})
/** What the site's clock runs when it is read inside the function named, once: the one way into the middle of an answer. */
const during = { name: '', run: () => {} }
const nowHere = () => {
  if (during.name && String(new Error().stack).includes(during.name)) { during.name = ''; during.run() }
  return clock
}
/** The calls and units counted as a pass's own use. @type {Array<{ route: string, units: number }>} */
const uses = []
const paymentContext = (/** @type {any} */ o) => { const c = createPaymentContext(o); return { ...c, use: (/** @type {string} */ k, /** @type {string} */ route, /** @type {number} */ units, /** @type {any} */ until) => { uses.push({ route, units }); return c.use(k, route, units, until) } } }
/** The site as it is built here. @param {Record<string, unknown>} [more] */
const build = (more = {}) => createStocksWeb(/** @type {any} */ ({ listLocks: false, listingHold: { enabled: false }, roots, now: nowHere, fetchImpl, log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, coIssuers: { enabled: false }, x402Module, x402: { paymentContext }, signals: { dir: keysDir }, ...more }))
/**
 * Starts a site and gives its port. A kept connection is not closed by the server between two calls: on a slow machine
 * the client's next call meets the close and fails (ECONNRESET), which is no answer of the site's.
 * @param {ReturnType<typeof createStocksWeb>} s
 */
const started = async (s) => { const at = /** @type {import('node:net').AddressInfo} */ (await s.start(0, '127.0.0.1')); s.server.keepAliveTimeout = 600e3; return at }
const app = build()
const { port } = await started(app)
let site = `http://127.0.0.1:${port}/stocks`
let ips = 0
const newIp = () => `198.18.${20 + Math.floor(ips / 250)}.${(ips++ % 250) + 1}`
const PAY = { 'x-payment': 'e30=' }
/** @typedef {{ status: number, j: any, t: string, h: string }} Answer */
/** @typedef {(h: Record<string, string>) => Promise<Answer>} Ask */
/** What a refusal carries, for one to be laid beside another: not the date, nor a receipt. @param {Response} r */
const headsOf = (r) => [...r.headers].filter(([k]) => !['date', 'connection', 'keep-alive', 'server-timing'].includes(k)).map((x) => x.join(': ')).sort().join('\n')
/** @param {Response} r @returns {Promise<Answer>} */
const read = async (r) => { const t = await r.text(); let j = null; try { j = JSON.parse(t) } catch (_) {} return { status: r.status, j, t, h: headsOf(r) } }
/** @type {(p: string) => Ask} */
const get = (p) => async (h) => read(await fetch(site + p, { headers: h }))
/** @type {(p: string, body: unknown) => Ask} */
const post = (p, body) => async (h) => read(await fetch(site + p, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...h }, body: JSON.stringify(body) }))
/** @type {(name: string, args: unknown) => Ask} */
const tool = (name, args) => post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
/** A client with `left` units of its free minute left. @param {number} left */
const client = async (left) => { const h = { 'x-real-ip': newIp() }; await Promise.all(Array.from({ length: FREE_PER_MINUTE - left }, () => get('/api/status')(h))); return h }
/** A client whose pass is live. */
const holder = async () => { const h = await client(0); const r = await get('/api/status')({ ...h, ...PAY }); if (r.status !== 200) throw new Error('no pass: ' + r.t); return h }
/** A 200 that gives nothing: a simulation that quotes nothing, a check that says `unknown` for want of a list. @param {any} b */
const nothingIn = (b) => b?.outcome === 'refused' || (b?.decision === 'unknown' && b.list_proof === null)
const failedCall = (/** @type {Answer} */ r) => r.j?.jsonrpc ? Boolean(r.j.error || r.j.result?.isError || nothingIn(r.j.result?.structuredContent)) : r.status >= 400 || nothingIn(r.j)
/** Refused for the call itself: neither the limit's answer nor an offer. */
const refused = (/** @type {Answer} */ r) => failedCall(r) && r.status !== 402 && r.status !== 429 && r.j?.error?.code !== -32000
const said = (/** @type {Answer} */ r) => `${r.status} ${r.t.slice(0, 260)} taken ${taken.n}`
/** A refusal without what moves by itself: the times in it. */
const words = (/** @type {Answer} */ r) => r.t.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'T')
/** How many calls of one unit a caller still has. @param {Record<string, string>} h */
const unitsLeft = async (h) => (await Promise.all(Array.from({ length: PASS_RATE + 1 }, () => get('/api/status')(h)))).filter((r) => r.status === 200).length

const many = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => hex(i + 0x5000))
const SERIES = `/api/history/series?chain=base&token=${LISTED}&from=${DAY}&to=${DAY}`

/**
 * What a refusal must take: nothing of a payment, nothing of a key but `own`, nothing of a pass but `own`.
 * `paidOnly`: the route has no free minute, so there is no unpaid caller's refusal to lay beside it.
 * @param {string} what @param {Ask} ask @param {{ own?: number, paidOnly?: boolean, status?: number }} [o]
 */
async function takesNothing (what, ask, { own = 0, paidOnly = false, status } = {}) {
  const free = paidOnly ? null : await ask({ 'x-real-ip': newIp() })
  if (free) check(`${what}: refused to a caller within its free minute`, refused(free) && (!status || free.status === status), said(free))
  for (const left of [0, 1]) {
    const h = await client(left)
    taken.n = 0
    const r = await ask({ ...h, ...PAY })
    check(`${what}, ${left ? 'one unit of the free minute left' : 'the free minute used up'}: refused, and the payment is not taken`, refused(r) && taken.n === 0, said(r))
    if (free) check(`${what}, ${left ? 'one unit left' : 'the free minute used up'}: the refusal is the unpaid caller's, word for word`, words(r) === words(free) && r.status === free.status && r.h === free.h, `${r.h}\n${words(r)}\n---\n${free.h}\n${words(free)}`)
  }
  const k = nextKey()
  taken.n = 0
  const kr = await ask({ ...k, ...PAY }), kLeft = await unitsLeft(k)
  check(`${what}, a key: refused, and its minute is whole but for ${own}`, refused(kr) && taken.n === 0 && kLeft === UNITS - own, `${said(kr)} left ${kLeft}`)
  const p = await holder()
  taken.n = 0
  const pr = await ask({ ...p, ...PAY }), pLeft = await unitsLeft(p)
  // The free minute it used before, and the unit it bought the pass with, stand in the same window.
  check(`${what}, a live pass: refused, and its minute is whole but for ${own}`, refused(pr) && taken.n === 0 && pLeft === PASS_RATE - FREE_PER_MINUTE - 1 - own, `${said(pr)} left ${pLeft}`)
}

try {
  console.log('the lists are not read')
  await takesNothing('/verify, one address', get(`/api/verify?chain=base&address=${LISTED}`), { status: 503 })
  await takesNothing('/verify, a batch', get(`/api/verify?chain=base&addresses=${many(30)}`), { status: 503 })
  await takesNothing('/verify, a batch that needs a pass', get(`/api/verify?chain=base&addresses=${many(60)}`), { paidOnly: true })
  await takesNothing('/api/passport', get(`/api/passport?chain=base&ticker=NVDA`), { status: 503 })
  await takesNothing('/api/find', get('/api/find?chain=base&q=nvda'), { status: 503 })
  await takesNothing('/api/signals by symbol', get('/api/signals?symbols=NVDA&chain=base'), { status: 503 })
  await takesNothing('/api/simulate', get(`/api/simulate?chain=base&token=${LISTED}&usd=100`), { status: 503 })
  await takesNothing('/api/check_before_buy, unknown for want of the list', get(`/api/check_before_buy?chain=base&token=${LISTED}&usd=100`), { status: 200 })
  await takesNothing('MCP check_before_buy, unknown for want of the list', tool('check_before_buy', { chain: 'base', token: LISTED, usd: 100 }), { own: 1 })
  await takesNothing('/api/scan_wallet', post('/api/scan_wallet', { wallet: hex(0x77), chain: 'base' }), { status: 503 })
  await takesNothing('MCP verify_stock_tokens, one address', tool('verify_stock_tokens', { chain: 'base', addresses: [LISTED] }), { own: 1 })
  await takesNothing('MCP verify_stock_tokens, a batch', tool('verify_stock_tokens', { chain: 'base', addresses: many(30) }), { own: 1 })
  await takesNothing('MCP simulate_buy', tool('simulate_buy', { chain: 'base', token: LISTED, usd: 100 }), { own: 1 })
  await takesNothing('MCP scan_wallet', tool('scan_wallet', { wallet: hex(0x77), chain: 'base' }), { own: 1 })

  console.log('the lists are read')
  listUp = true
  await app.refreshAll()
  await takesNothing('/api/list of an unknown hash', get('/api/list/' + 'ab'.repeat(32)), { status: 404, own: 1 })
  await takesNothing('an address that is none', get('/api/no-such-thing'), { status: 404, own: 1 })
  await takesNothing('/api/passport of an unknown ticker', get('/api/passport?chain=base&ticker=QQQQQ'), { status: 400, own: 1 })
  await takesNothing('/api/signals of an unknown symbol', get('/api/signals?symbols=QQQQQ&chain=base'), { status: 400, own: 1 })
  await takesNothing('/api/check_before_buy of an unknown ticker', get('/api/check_before_buy?chain=base&token=QQQQQ&usd=100'), { status: 400, own: 1 })
  await takesNothing('/api/simulate of an unknown ticker', get('/api/simulate?chain=base&token=QQQQQ&usd=100'), { status: 200, own: 1 })
  await takesNothing('MCP simulate_buy of an unknown ticker', tool('simulate_buy', { chain: 'base', token: 'QQQQQ', usd: 100 }), { own: 1 })
  await takesNothing('/api/simulate of a token on no list', get(`/api/simulate?chain=base&token=${hex(0x9999)}&usd=100`), { status: 200, own: 1 })
  await takesNothing('MCP simulate_buy of a token on no list', tool('simulate_buy', { chain: 'base', token: hex(0x9999), usd: 100 }), { own: 1 })
  await takesNothing('MCP, a batch with a bad chain', tool('verify_stock_tokens', { chain: 'nope', addresses: many(30) }), { own: 1 })
  await takesNothing('MCP, a passport of an unknown ticker', tool('get_stock_passport', { chain: 'base', ticker: 'QQQQQ' }), { own: 1 })
  await takesNothing('MCP, check_before_buy of an unknown ticker', tool('check_before_buy', { chain: 'base', token: 'QQQQQ', usd: 100 }), { own: 1 })
  await takesNothing('MCP, a tool there is none of', tool('no_such_tool', {}), { own: 1 })

  {
    const h = await client(1), r = await tool('verify_stock_tokens', { chain: 'nope', addresses: many(30) })(h)
    check('MCP, a batch with a bad chain and one unit left, no payment: the refusal, not an offer', refused(r), said(r))
    const note = post('/mcp', { jsonrpc: '2.0', method: 'tools/call', params: { name: 'verify_stock_tokens', arguments: { chain: 'base', addresses: many(30) } } })
    for (const left of [0, 1]) {
      const n = await client(left)
      taken.n = 0
      const a = await note({ ...n, ...PAY })
      check(`MCP, a notification, which is never answered, ${left ? 'one unit left' : 'the free minute used up'}: the payment is not taken`, a.status === 202 && a.t === '' && taken.n === 0, said(a))
    }
    const k = nextKey(), a = await note(k), kLeft = await unitsLeft(k)
    check('MCP, a notification with a key: its own unit and no more', a.status === 202 && kLeft === UNITS - 1, `${a.status} left ${kLeft}`)
  }

  {
    const free = async (/** @type {Ask} */ ask) => { const h = { 'x-real-ip': newIp() }; await ask(h); return (await Promise.all(Array.from({ length: FREE_PER_MINUTE }, () => get('/api/status')(h)))).filter((r) => r.status === 200).length }
    const left = await free(tool('verify_stock_tokens', { chain: 'nope', addresses: many(50) }))
    check('MCP, a refused batch on the free minute costs what it did, its further units too', left === FREE_PER_MINUTE - 5, left)
  }

  console.log('refusals past the free minute')
  {
    // Every way to a ticker's candidates.
    /** @type {Array<[string, Ask]>} */
    const NEAR = [['/api/passport', get('/api/passport?chain=base&ticker=NV')], ['/api/signals', get('/api/signals?symbols=NV&chain=base')], ['/api/check_before_buy', get('/api/check_before_buy?chain=base&token=NV&usd=100')],
      ['MCP get_stock_passport', tool('get_stock_passport', { chain: 'base', ticker: 'NV' })], ['MCP check_before_buy', tool('check_before_buy', { chain: 'base', token: 'NV', usd: 100 })], ['MCP list_recent_signals', tool('list_recent_signals', { chain: 'base', symbols: ['NV'] })],
      ['/api/simulate', get('/api/simulate?chain=base&token=NV&usd=100')], ['MCP simulate_buy', tool('simulate_buy', { chain: 'base', token: 'NV', usd: 100 })]]
    for (const [what, ask] of NEAR) {
      const f = await ask({ 'x-real-ip': newIp() }), k = await ask(nextKey()), h = await client(0)
      taken.n = 0
      const r = await ask({ ...h, ...PAY })
      check(`${what}: the candidates of a ticker go to a free caller and to a key`, refused(f) && f.t.includes(LISTED) && k.t.includes(LISTED), said(f))
      check(`${what}: past the minute with a payment not taken, the reason without them, and why`, refused(r) && r.status === f.status && taken.n === 0 && !r.t.includes(LISTED) && r.t.includes(NO_CANDIDATES) && r.t.includes('ticker_not_exact'), said(r))
    }
    const none = get('/api/list/' + 'ab'.repeat(32)), h = await client(0)
    taken.n = 0
    const rs = await Promise.all(Array.from({ length: FREE_PER_MINUTE - 1 }, () => none({ ...h, ...PAY })))
    const paid = await get('/api/status')({ ...h, ...PAY })
    check('a free minute\'s worth of refusals is given, and an answer takes none of it', rs.every((r) => r.status === 404) && paid.status === 200 && taken.n === 1, said(paid))
    passes.clear()
    const last = await none({ ...h, ...PAY }), past = await none({ ...h, ...PAY }), good = await get('/api/status')({ ...h, ...PAY })
    check('past it the caller waits: 429, nothing looked at and nothing taken', last.status === 404 && past.status === 429 && good.status === 429 && /retry-after: \d+/.test(past.h) && taken.n === 1, `${last.status} ${said(past)} ${good.status}`)
    const wrong = tool('no_such_tool', {}), m = await client(0)
    const ws = await Promise.all(Array.from({ length: FREE_PER_MINUTE + 5 }, () => wrong({ ...m, ...PAY })))
    check('MCP, wrong arguments: the same allowance', ws.filter(refused).length === FREE_PER_MINUTE && ws.filter((r) => r.status === 429).length === 5, ws.map((r) => r.status).join(' '))
    const b = await client(0), big = get(`/api/history/series?chain=base&token=${LISTED}&from=${DAY}&to=${DAY}&interval=hour`)
    const file = fs.readdirSync(path.join(roots.base, 'stock-peg'), { recursive: true }).map(String).find((f) => f.endsWith(`peg-daily-${DAY}.json`)) ?? ''
    const at = path.join(roots.base, 'stock-peg', file), away = path.join(tmp, 'kept.json')
    fs.renameSync(at, away)
    const bs = []
    for (let i = 0; i <= FREE_PER_MINUTE; i++) bs.push((await big({ ...b, ...PAY })).status)
    // Its ten units must fit before it is asked, and one is taken: the first to wait is the one that finds nine left.
    const fits = FREE_PER_MINUTE - 10 + 1
    check('a failure of ours takes one unit of it, once, on a route sold with a pass alone', bs.slice(0, fits).every((s) => s === 503) && bs.slice(fits).every((s) => s === 429), bs.join(' '))
    const freeRefused = () => app.limitLog.snapshot().hours.reduce((/** @type {number} */ n, /** @type {any} */ v) => n + v.free.refused, 0), was = freeRefused()
    const more = await big({ ...b, ...PAY })
    check('...and its 429 is in the count of refusals', more.status === 429 && freeRefused() - was === 1, `${more.status} ${freeRefused() - was}`)
    fs.renameSync(away, at)

    // By what the call costs: six refused simulations of ten units.
    for (const [what, ask] of /** @type {Array<[string, Ask]>} */ ([['/api/simulate', get('/api/simulate?chain=base&token=QQQQQ&usd=100')], ['MCP simulate_buy', tool('simulate_buy', { chain: 'base', token: 'QQQQQ', usd: 100 })]])) {
      const c = await client(0), seven = []
      for (let i = 0; i < 7; i++) seven.push(await ask({ ...c, ...PAY }))
      check(`${what}: six refused simulations use the allowance, the seventh waits`, seven.slice(0, 6).every(refused) && seven[6].status === 429, seven.map((r) => r.status).join(' '))
    }
    {
      const batch = tool('verify_stock_tokens', { chain: 'nope', addresses: many(50) }), c = await client(0), rs12 = []
      for (let i = 0; i < 13; i++) rs12.push(await batch({ ...c, ...PAY }))
      check('MCP, a batch refused for its arguments takes its further units of it too', rs12.slice(0, 12).every(refused) && rs12[12].status === 429, rs12.map((r) => r.status).join(' '))
    }
    {
      const c = await client(0), sim = get('/api/simulate?chain=base&token=QQQQQ&usd=100')
      for (let i = 0; i < 5; i++) await sim({ ...c, ...PAY })
      await none({ ...c, ...PAY })
      const over = await sim({ ...c, ...PAY }), small = await none({ ...c, ...PAY })
      check('a call that waited takes none of it', over.status === 429 && small.status === 404, `${over.status} ${small.status}`)
    }
    {
      // What the 429 says, twenty seconds into the window.
      const c = await client(0)
      await Promise.all(Array.from({ length: FREE_PER_MINUTE }, () => none({ ...c, ...PAY })))
      clock += 20e3
      await Promise.all(Array.from({ length: FREE_PER_MINUTE }, () => get('/api/status')(c)))
      const http429 = await none({ ...c, ...PAY }), mcp429 = await tool('no_such_tool', {})({ ...c, ...PAY }), held429 = await tool('simulate_buy', { chain: 'base', token: 'QQQQQ', usd: 100 })({ ...c, ...PAY })
      const says = (/** @type {any} */ b) => b?.code === 'rate_limited' && b.action === 'ask_again_later' && b.retry_after_s === 40 && b.payment_taken === false && /\/api\/pass$/.test(b.pass)
      const words429 = (/** @type {string} */ t) => /payment was not taken/.test(t) && t.includes('/api/pass')
      check('the 429 says the payment was not taken, when to ask again and where a pass is sold', http429.status === 429 && /retry-after: 40\b/.test(http429.h) && says(http429.j) && words429(http429.j.error), http429.h + http429.t)
      check('MCP, wrong arguments: the same in the error and its data, under the call\'s id', mcp429.status === 429 && /retry-after: 40\b/.test(mcp429.h) && mcp429.j.id === 1 && says(mcp429.j.error?.data) && words429(mcp429.j.error.message), mcp429.h + mcp429.t)
      check('MCP, a call refused by its answer: the same', held429.status === 429 && /retry-after: 40\b/.test(held429.h) && held429.j.id === 1 && says(held429.j.error?.data) && words429(held429.j.error.message), held429.h + held429.t)
      taken.n = 0
      const pass = await get('/api/pass')({ ...c, ...PAY })
      check('...and there the pass is sold', pass.status === 200 && taken.n === 1, said(pass))
    }
    {
      const c = await client(0)
      await Promise.all(Array.from({ length: FREE_PER_MINUTE }, () => none({ ...c, ...PAY })))
      const before = await none({ ...c, ...PAY })
      clock += 61e3
      await Promise.all(Array.from({ length: FREE_PER_MINUTE }, () => get('/api/status')(c)))
      taken.n = 0
      const no = await none({ ...c, ...PAY }), yes = await get('/api/status')({ ...c, ...PAY })
      check('61 seconds on, a refusal is given again and a payment is taken for an answer', before.status === 429 && no.status === 404 && yes.status === 200 && taken.n === 1, `${before.status} ${no.status} ${said(yes)}`)
    }
  }

  console.log('what a pass and a key are counted as having used')
  {
    const p = await holder()
    uses.length = 0
    const a = await get('/api/check_before_buy?chain=base&token=QQQQQ&usd=100')(p)
    await new Promise((resolve) => setTimeout(resolve, 100))
    check('a refused call of a pass: one call and the one unit it keeps', a.status === 400 && uses.length === 1 && uses[0].units === 1, JSON.stringify(uses))
    uses.length = 0
    during.name = 'memoryAnswer'; during.run = () => { throw new Error('a fault of ours') }
    const f = await get('/api/history')(p)
    during.name = ''
    await new Promise((resolve) => setTimeout(resolve, 100))
    check('a call of a pass that failed on our side: one call and no unit', f.status === 500 && uses.length === 1 && uses[0].units === 0, `${f.status} ${JSON.stringify(uses)}`)
    const k = nextKey()
    during.name = 'memoryAnswer'
    const kf = await get('/api/history')(k), kLeft = await unitsLeft(k)
    during.name = ''
    check('a fault of ours gives a key its units back', kf.status === 500 && kLeft === UNITS, `${kf.status} left ${kLeft}`)
    const units = () => app.limitLog.snapshot().hours.flatMap((/** @type {any} */ h) => Object.values(h.partners)).reduce((/** @type {number} */ n, /** @type {any} */ v) => n + v.units, 0)
    const was = units()
    await get('/api/check_before_buy?chain=base&token=QQQQQ&usd=100')(nextKey())
    check('a key\'s refused call is counted at the unit it keeps', units() - was === 1, units() - was)
  }

  console.log('an answer is paid for and charged as before')
  const list = (await get(`/api/verify?chain=base&address=${LISTED}`)({ 'x-real-ip': newIp() })).j.list_proof
  /** @type {Array<[string, Ask, number, boolean?]>} */
  const ANSWERS = [
    ['/verify, one address', get(`/api/verify?chain=base&address=${LISTED}`), 1], ['/verify, a batch', get(`/api/verify?chain=base&addresses=${many(30)}`), 3],
    ['/verify, a batch that needs a pass', get(`/api/verify?chain=base&addresses=${many(60)}`), 6, true],
    ['/api/find', get('/api/find?chain=base&q=nvda'), 1], ['/api/signals', get('/api/signals?symbols=NVDA&chain=base'), 1], ['/api/status', get('/api/status'), 1],
    ['/api/list of a known hash', get('/api/list/' + String(list?.list_url).split('/api/list/')[1]), 1],
    ['the series', get(SERIES), 10, true],
    ['MCP, one address', tool('verify_stock_tokens', { chain: 'base', addresses: [LISTED] }), 1], ['MCP, a batch', tool('verify_stock_tokens', { chain: 'base', addresses: many(30) }), 3],
  ]
  for (const [what, ask, units, passOnly] of ANSWERS) {
    const h = await client(0)
    const offer = await ask(h)
    taken.n = 0
    const r = await ask({ ...h, ...PAY })
    check(`${what}, the free minute used up: the offer without a payment, one payment taken with one, and the answer`, offer.status === 402 && !failedCall(r) && taken.n === 1, `${offer.status} then ${said(r)}`)
    const k = nextKey()
    taken.n = 0
    const kr = await ask({ ...k, ...PAY }), kLeft = await unitsLeft(k)
    check(`${what}, a key: answered, and charged its units`, !failedCall(kr) && taken.n === 0 && kLeft === UNITS - units, `${said(kr)} left ${kLeft}`)
    if (passOnly) continue
    const f = await client(units)
    taken.n = 0
    const fr = await ask({ ...f, ...PAY }), next = await get('/api/status')(f)
    check(`${what}, within the free minute: answered, its units counted, and the payment is not taken`, !failedCall(fr) && taken.n === 0 && next.status === 402, `${said(fr)} then ${next.status}`)
  }
  {
    const h = await client(3)
    const r = await get('/api/passport?chain=base&ticker=QQQQQ')(h), next = await get('/api/status')(h)
    check('a refused call within the free minute still counts there, all its units', r.status === 400 && next.status === 402, `${r.status} then ${next.status}`)
  }

  console.log('the lists grow too old while the payment settles')
  for (const [what, ask] of ANSWERS.filter(([w]) => /verify|MCP|find/.test(w))) {
    const h = await client(what === 'MCP, a batch' ? 1 : 0), was = clock
    taken.n = 0
    settling = async () => { clock += 61 * 60e3 }
    const r = await ask({ ...h, ...PAY })
    settling = async () => {}
    clock = was
    check(`${what}: what was paid for is still given`, !failedCall(r) && taken.n === 1, said(r))
    passes.clear()
  }

  console.log('a costly answer is only looked at')
  {
    const h = await client(0)
    nodeCalls = 0; taken.n = 0
    let before = -1
    settling = async () => { before = nodeCalls }
    const r = await get(`/api/simulate?chain=base&token=${LISTED}&usd=100`)({ ...h, ...PAY })
    settling = async () => {}
    check('/api/simulate: no node is asked before the payment is taken', taken.n === 1 && before === 0 && nodeCalls > 0, `${said(r)} before ${before} after ${nodeCalls}`)
    const s = await client(0)
    nodeCalls = 0; taken.n = 0; before = -1
    settling = async () => { before = nodeCalls }
    const m = await tool('simulate_buy', { chain: 'base', token: LISTED, usd: 100 })({ ...s, ...PAY })
    settling = async () => {}
    check('MCP simulate_buy: no node is asked before the payment is taken', taken.n === 1 && before === 0 && nodeCalls > 0, `${said(m)} before ${before} after ${nodeCalls}`)
  }

  {
    // One node answer a minute: a look that took it would leave none for the call that was paid for.
    const scans = path.join(tmp, 'scans')
    const own = build({ simulate: { env: { STP_NODE_ANSWERS_PER_MIN: '1', STP_SCAN_NODE_CALLS_PER_MIN: '1' } }, scanLog: { dir: scans } })
    const at = await started(own), was = site
    site = `http://127.0.0.1:${at.port}/stocks`
    try {
      const h = await client(0), ask = get(`/api/simulate?chain=base&token=${LISTED}&usd=100`)
      taken.n = 0
      const r = await ask({ ...h, ...PAY })
      check('the look takes no node answer of the minute', r.status === 200 && taken.n === 1, said(r))
      const n = await client(0), next = await ask({ ...n, ...PAY })
      check('...and with none left the next call is refused, unpaid', next.status === 503 && taken.n === 1 && /node_busy/.test(next.t), said(next))
      const scan = (/** @type {string} */ wallet) => post('/api/scan_wallet', { wallet, chain: 'base' })
      const s = await client(0)
      const looked = await scan(hex(0xabcd))({ ...s, ...PAY }), asked = await scan(hex(0xdcba))({ 'x-real-ip': newIp() })
      check('a scan the budget has no room for is refused, unpaid', looked.status === 503 && asked.status === 503 && taken.n === 1, said(looked))
    } finally { site = was; await own.stop() }
    const kept = fs.readdirSync(scans, { recursive: true }).map((f) => path.join(scans, String(f))).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'utf8')).join('\n')
    check('...and only the scan that was asked for, not the look, is in the count of scans', kept.includes('dcba') && !kept.includes('abcd'), kept)
    const sim = createSimulator(/** @type {any} */ ({ data: app.simData, fetchImpl, env: { STP_NODE_ANSWERS_PER_MIN: '1' }, now: () => clock }))
    const input = { chain: 'base', token: LISTED, usd: 100, byAddress: true }, as = { client: 'a', paid: true }
    const first = await sim.look(input, as)
    await sim.run(input, as)
    const second = await sim.look({ ...input, usd: 200 }, as), looks = sim.counters.node_busy
    await sim.run({ ...input, usd: 200 }, as)
    check('a look that finds the node answers spent is not counted as an answer refused busy', first === null && second?.status === 503 && looks === 0 && sim.counters.node_busy === 1, `${JSON.stringify(first)} ${second?.status} ${looks} ${sim.counters.node_busy}`)
  }
  for (const [what, ask] of /** @type {Array<[string, Ask]>} */ ([['/api/simulate', get(`/api/simulate?chain=base&token=${LISTED}&usd=100`)], ['/api/check_before_buy', get('/api/check_before_buy?chain=base&token=NVDA&usd=100')], ['MCP simulate_buy', tool('simulate_buy', { chain: 'base', token: LISTED, usd: 100 })]])) {
    const h = await client(0), was = clock
    taken.n = 0
    settling = async () => { clock += 61 * 60e3 }
    const r = await ask({ ...h, ...PAY })
    settling = async () => {}
    clock = was
    check(`${what}: the list the look read is kept for the call that was paid for`, !failedCall(r) && taken.n === 1, said(r))
    passes.clear()
  }

  {
    // The whole check from the list the look read: the token's verdict, its passport and the proof of the list.
    const ask = get(`/api/check_before_buy?chain=base&token=${LISTED}&usd=100`)
    /** @param {() => Promise<void>} meanwhile @returns {Promise<{ body: any, r: Answer }>} */
    const paidWhile = async (meanwhile) => {
      const h = await client(0), was = clock
      taken.n = 0; settling = meanwhile
      const r = await ask({ ...h, ...PAY })
      settling = async () => {}; clock = was; passes.clear()
      const { generated_at: _g, valid_until: _v, ...body } = r.j ?? {}
      // next's after_s counts from generated_at, so it moves with the clock like the two times above.
      return { body: JSON.stringify(body, (k, v) => (k === 'after_s' ? undefined : v)), r }
    }
    const still = await paidWhile(async () => {})
    check('the fixture: a check paid for, with its list proof', still.r.status === 200 && taken.n === 1 && /addresses_sha256/.test(still.body), said(still.r))
    const lapsed = await paidWhile(async () => { clock += 61 * 60e3 })
    check('/api/check_before_buy: the same answer when the list lapses while the payment settles', lapsed.body === still.body, lapsed.r.t)
    const reread = await paidWhile(async () => { issued.push(token(hex(0xaaa1), 'TSLAc', 'Tesla', 'US88160R1014')); clock += 1000; await app.refreshAll() })
    const now = await get(`/api/verify?chain=base&address=${LISTED}`)({ 'x-real-ip': newIp() })
    check('/api/check_before_buy: ...and when a list with other addresses is read then', reread.body === still.body && !still.body.includes(now.j.list_proof.addresses_sha256), reread.r.t)
    issued.pop()
    await app.refreshAll()
  }

  console.log('no payment for a call the pass would not let through, or for a caller that is gone')
  {
    // A minute used to the last unit, and a batch of more units than a new pass has beside them.
    const h = { 'x-real-ip': newIp() }, big = '/api/verify?chain=base&addresses=' + many(150)
    await get('/api/status')({ ...await client(0) })
    const p = await holder()
    while ((await get('/api/status')(p)).status === 200) { /* the pass's minute, used up */ }
    passes.clear()
    taken.n = 0
    const r = await get('/api/status')({ ...p, ...PAY }), b = await get(big)({ ...p, ...PAY })
    check('a pass that would have no room for the call is not sold: 429 and a wait, untaken', r.status === 429 && b.status === 429 && taken.n === 0 && /retry-after/.test(r.h) && /retry-after/.test(b.h), `${said(r)} | ${said(b)}`)
    const g = await get(big)({ ...h, ...PAY })
    check('...and one with room is', g.status === 200 && taken.n === 1, said(g))
  }
  {
    const h = await client(0)
    taken.n = 0
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'verify_stock_tokens', arguments: { chain: 'base', addresses: [LISTED] } } })
    await new Promise((resolve) => {
      const rq = http.request(site + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(body.length), ...h, ...PAY } })
      rq.on('error', () => {}); rq.on('close', () => setTimeout(resolve, 200))
      rq.write(body.slice(0, 20)); setTimeout(() => rq.destroy(), 100)
    })
    check('a caller that breaks off before its payment is taken pays nothing', taken.n === 0, taken.n)
    // Gone while the answer is made, on a route of the free minute and on one sold with a pass alone.
    /** @type {any} */
    let res = null
    const seen = (/** @type {any} */ m) => { res = m.response }
    diagnostics.subscribe('http.server.request.start', seen)
    for (const [where, p] of [['memoryAnswer', '/api/history'], ['verifyBatchAnswer', '/api/verify?chain=base&addresses=' + many(60)]]) {
      const c = await client(0)
      let gone = false
      taken.n = 0
      during.name = where; during.run = () => { gone = true; res.destroy() }
      const got = await get(p)({ ...c, ...PAY }).then(() => true, () => false)
      during.name = ''
      await new Promise((resolve) => setTimeout(resolve, 100))
      check(`a caller gone while its answer is made pays nothing: ${where}`, gone && !got && taken.n === 0, `gone ${gone} answered ${got} taken ${taken.n}`)
    }
    diagnostics.unsubscribe('http.server.request.start', seen)
  }

  console.log('a listed token the locks hold')
  {
    const own = createStocksWeb(/** @type {any} */ ({ listLocks: false, roots, now: () => clock, fetchImpl, log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, coIssuers: { enabled: false }, x402Module, signals: { dir: keysDir } }))
    const at = await started(own), was = site
    site = `http://127.0.0.1:${at.port}/stocks`
    try {
      await own.refreshAll()
      clock += 30 * 3600e3 // past the hold of a new listing
      await own.refreshAll()
      const held = await get(`/api/verify?chain=base&address=${LISTED}`)({ 'x-real-ip': newIp() })
      check('the fixture: listed by the issuer, and not confirmed on the chain', held.status === 503 && held.j.reason === 'chain_unconfirmed', said(held))
      await takesNothing('a held token, /verify', get(`/api/verify?chain=base&address=${LISTED}`), { status: 503 })
      await takesNothing('a held token, a batch', get(`/api/verify?chain=base&addresses=${LISTED},${many(30)}`), { status: 503 })
      await takesNothing('a held token, a batch that needs a pass', get(`/api/verify?chain=base&addresses=${LISTED},${many(60)}`), { paidOnly: true })
      await takesNothing('a held token, /api/passport', get(`/api/passport?chain=base&address=${LISTED}`), { status: 503 })
      await takesNothing('a held token, /api/simulate', get(`/api/simulate?chain=base&token=${LISTED}&usd=100`), { status: 503 })
      await takesNothing('a held token, MCP verify_stock_tokens', tool('verify_stock_tokens', { chain: 'base', addresses: [LISTED] }), { own: 1 })
      await takesNothing('a held token, MCP get_stock_passport', tool('get_stock_passport', { chain: 'base', address: LISTED }), { own: 1 })
      await takesNothing('a held token, MCP simulate_buy', tool('simulate_buy', { chain: 'base', token: LISTED, usd: 100 }), { own: 1 })
    } finally { site = was; await own.stop() }
  }

  console.log('the series fails on our side')
  {
    const file = fs.readdirSync(path.join(roots.base, 'stock-peg'), { recursive: true }).map(String).find((f) => f.endsWith(`peg-daily-${DAY}.json`)) ?? ''
    fs.renameSync(path.join(roots.base, 'stock-peg', file), path.join(tmp, 'away.json'))
    await takesNothing('the series, a day file gone', get(SERIES + '&interval=hour'), { paidOnly: true })
  }
} finally { await app.stop() }

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
