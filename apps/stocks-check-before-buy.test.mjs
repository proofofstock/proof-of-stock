// apps/stocks-check-before-buy.test.mjs: check_before_buy as the site serves it. The order of the two calls (simulate_buy,
// then the passport), the wallet only in a POST body and never in the answer, the units charged before the work, a busy
// quote source passed on as a 503 rather than read as "unknown", no verdict answered as a decision, and the MCP tool
// (listed, a key refused before anything runs, the answer's lead first).
//
// Run: node apps/stocks-check-before-buy.test.mjs
import http from 'node:http'
import { createChecker, createCheckRoute, CHECK_TOOLS, CHECK_PATH, checkToolCall } from './stocks-check-before-buy.mjs'
import { createMcpHttp, toolsFor } from './stocks-mcp-http.mjs'
import { readJsonBody } from './stocks-agent-test.mjs'
import { batchUnits } from './stocks-web.mjs'
import { assemble as simAssemble, parseInput as simParse, selectPrimary } from '../evm/core/stocks/simulate.mjs'
import { KEY_WARNING, currentOf } from '../evm/core/stocks/check-before-buy.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const NOW = Date.parse('2026-12-01T15:00:02Z')
const A = '0xb2000000000000000000001e800a7f5189430cd0', W = '0x' + '11'.repeat(20), POOL = '0x' + 'c0'.repeat(20)
const USDC = { symbol: 'USDC', address: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', decimals: 6 }
const LP = { issuer: 'coinbase', addresses_sha256: 'ab'.repeat(32), stale: false }
const listed = { listed: true, chain: 'base', address: A, issuer: 'coinbase', symbol: 'TSLAc', impostor: null, registries_checked: ['coinbase:base'] }
const passport = { address: A, list_proof: LP, issuer: { symbol: 'TSLAc', minted: true, paused: [], multiplier: 1, multiplier_pending: null },
  reference: { kind: 'nav_total_return', price_usd: 100, updated_at: '2026-12-01T14:59:22Z', age_s: 40, halted: false },
  latest: { observed_at: '2026-12-01T14:55:02Z', dex_price_usd: 100.3, dex_pool: POOL, age_s: 300, premium: 0.003, premium_refused: null, pools: { eligible: 1 }, liquidity: { deepest_pool_usd: 2e6, thin: false } },
  notes: [], market_now: { session: 'regular' } }
// The pool's own mid read with the quote (slot0 at its block): a made-up $100.00, so the impact is +0.40%.
const quote = { result: 'ok', source: 'aerodrome', amountIn: '25000000', amountOut: '24900000', quotedAt: NOW - 2000, route: { kind: 'single_pool', pool: POOL }, mid: { sqrtPriceX96: (1n << 96n).toString(), zeroForOne: true } }
// The sell-back of the quoted tokens, the same one the line was judged on, as the server hands both to assemble.
const sellBack = { result: 'ok', source: 'aerodrome', amountIn: '24900000', amountOut: '24950000', quotedAt: NOW }
const selection = selectPrimary({ aerodrome: quote, sells: { aerodrome: sellBack }, amountIn: '25000000' })

// The issuer's record as the list holds it now: Coinbase's NAV carries no halt field.
// Base's sequencer up since long ago, as the site's simulate_buy says it on Base (without it, nothing is compared).
const SEQ_UP = { state: 'up', reason: null, status_since: '2026-06-01T00:00:00.000Z', grace_until: null, grace_s: 3600, block: 1, source: 'sequencer feed' }
const CURRENT = currentOf({ address: A, reference: { kind: 'nav_total_return', halted: null }, multiplier: 1, multiplier_pending: null })

// A fake site: simulateOf answers from simulate.mjs's own assemble; every call is logged in order.
function site ({ simStatus = 200, simBody = null, busy = false, current = CURRENT } = {}) {
  const calls = []
  const simulate = async (args, ctx) => {
    calls.push(['simulate', args, ctx])
    if (busy) return { status: 503, busy: true, body: { error: 'the quote source is busy; try again in a few seconds', retry_after_s: 2 }, headers: { 'retry-after': '2' } }
    if (simStatus !== 200) return { status: simStatus, body: simBody }
    const input = simParse(args).input
    return { status: 200, body: simAssemble({ input, verify: listed, listProof: LP, passport, quote, sellBack, selection, stable: USDC, decimals: 8, transfers: { state: 'open', reason: null }, sequencer: SEQ_UP, simulation: args.wallet ? { result: 'would_succeed', wallet: args.wallet, sell_leg: { result: 'would_succeed', reason: null, venue: 'aerodrome', sell_reverted: false } } : null, now: NOW }) }
  }
  // The site's passport comes with the issuer's record from the same read of the list (currentOf).
  const pass = async (c, a) => { calls.push(['passport', c, a]); return { status: 200, body: passport, ...(current ? { current } : {}) } }
  return { calls, checker: createChecker({ simulate, passport: pass, now: () => NOW, origin: 'https://example.test' }) }
}

console.log('the order of the calls')
{
  const s = site()
  const r = await s.checker.run({ chain: 'base', token: A, usd: 25, policy: { max_premium: 0.02 } }, { ip: '1.2.3.4', charge: { units: 10 }, startedAt: 1 })
  check('simulate_buy first, then the passport of the same token', s.calls.map((c) => c[0]).join() === 'simulate,passport' && s.calls[1][2] === A)
  check('simulate_buy is asked with the policy\'s limit, the caller\'s ip, charge and start', s.calls[0][1].max_premium === 0.02 && s.calls[0][2].ip === '1.2.3.4' && s.calls[0][2].charge.units === 10 && s.calls[0][2].startedAt === 1)
  check('a 200 with a decision and the links', r.status === 200 && r.body.decision === 'allow' && /\/api\/simulate\?chain=base&token=/.test(r.body.links.simulate), JSON.stringify(r.body.unchecked))
  check('policy allow carries buy_allowed and buy_ok', r.body.code === 'buy_allowed' && r.body.action === 'buy_ok')
  // The list now, handed in beside the passport, decides the halt and the pending multiplier (audit, 05.12).
  const halted = site({ current: { ...CURRENT, halted: true } })
  const hl = await halted.checker.run({ chain: 'base', token: A, usd: 25 })
  check('the record of the list now says halted (not the passport reading): deny on trading_not_halted', hl.body.decision === 'deny' && hl.body.failed.includes('trading_not_halted'), JSON.stringify(hl.body.failed))
  check('a listed token halted by policy carries buy_denied, never buy_ok', hl.body.code === 'buy_denied' && hl.body.action === 'do_not_buy')
  const pend = site({ current: { ...CURRENT, multiplier_pending: 2 } })
  const pm = await pend.checker.run({ chain: 'base', token: A, usd: 25 })
  check('...and a pending multiplier in the list now: deny on multiplier_not_pending', pm.body.decision === 'deny' && pm.body.failed.includes('multiplier_not_pending'))
  const none = site({ current: null })
  const n = await none.checker.run({ chain: 'base', token: A, usd: 25 })
  check('a passport with no record of the list now: unknown, never allow on the reading alone', n.body.decision === 'unknown' && n.body.unchecked.includes('trading_not_halted'))
  const bad = site()
  const b = await bad.checker.run({ chain: 'base', token: 'TSLA', usd: 25 })
  check('bad arguments: a 400 and no call at all', b.status === 400 && bad.calls.length === 0)
  const busy = site({ busy: true })
  const bz = await busy.checker.run({ chain: 'base', token: A, usd: 25 })
  check('a busy quote source is a 503 with Retry-After, not an unknown decision, and no passport is read', bz.status === 503 && bz.headers['retry-after'] === '2' && busy.calls.length === 1)
  const held = site({ simStatus: 503, simBody: { error: 'no verdict', reason: 'factory_conflict', address: A } })
  const h = await held.checker.run({ chain: 'base', token: A, usd: 25 })
  check('no verdict because the chain contradicts the list: a 200 deny, and no passport read', h.status === 200 && h.body.decision === 'deny' && held.calls.length === 1)
  const reg = site({ simStatus: 503, simBody: { error: 'registry unavailable', registry_age_s: 2000 } })
  const g = await reg.checker.run({ chain: 'base', token: A, usd: 25 })
  check('the issuer\'s list could not be read: a 200 unknown', g.status === 200 && g.body.decision === 'unknown')
  check('unread registry carries buy_unknown and asks again', g.body.code === 'buy_unknown' && g.body.action === 'ask_again_later')
  const reread = site({ simStatus: 503, simBody: { error: 'the issuer list was read again while answering; ask again', chain: 'base' } })
  const rr = await reread.checker.run({ chain: 'base', token: A, usd: 25 })
  check('any other 503 (a list read again mid-answer) is passed on as a 503, not made a decision', rr.status === 503 && !rr.body.decision)
  const throws = createChecker({ simulate: site().checker ? (async (a) => ({ status: 200, body: simAssemble({ input: simParse(a).input, verify: listed, listProof: LP, passport, quote, stable: USDC, decimals: 8, transfers: { state: 'open' }, now: NOW }) })) : null, passport: async () => { throw new Error('boom') }, now: () => NOW })
  const t = await throws.run({ chain: 'base', token: A, usd: 25 })
  check('a passport that throws is no passport: unknown, never allow', t.status === 200 && t.body.decision === 'unknown')
}

console.log('over HTTP')
{
  const s = site()
  const charged = []
  const send = (res, status, body, type, headers = {}) => { res.writeHead(status, { 'content-type': type || 'application/json', ...headers }); res.end(typeof body === 'string' ? body : JSON.stringify(body)) }
  const routeCheck = createCheckRoute({ checker: s.checker, limitGate: async (req, res, o) => { charged.push(o.units); return false }, readJsonBody, send, clientIp: () => '9.9.9.9', now: () => NOW })
  const server = http.createServer((req, res) => { const url = new URL(req.url, 'http://x'); return url.pathname === CHECK_PATH ? routeCheck(req, res, url) : send(res, 404, { error: 'not found' }) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}${CHECK_PATH}`
  const get = await fetch(`${base}?chain=base&token=${A}&usd=25&max_premium=0.02&min_liquidity_usd=off`)
  const gj = await get.json()
  check('GET: the policy from flat query fields, "off" turns a rule off', get.status === 200 && gj.policy.max_premium === 0.02 && gj.policy.min_liquidity_usd === null && gj.policy_source.max_premium === 'caller')
  check('GET without a wallet is charged 10 units, before the work', charged[0] === 10)
  check('no-store and CORS on the answer', get.headers.get('cache-control') === 'no-store' && get.headers.get('access-control-allow-origin') === '*')
  const wurl = await fetch(`${base}?chain=base&token=${A}&usd=25&wallet=${W}`)
  check('a wallet in a URL: 400 with the reason, one unit as on MCP, nothing run', wurl.status === 400 && /POST body/.test((await wurl.json()).error) && charged.join() === '10,1')
  const fixed = await fetch(`${base}?chain=base&token=${A}&usd=25&issuer_listed=false`)
  check('a fixed rule in the query: 400, one unit as on MCP', fixed.status === 400 && /always checked/.test((await fixed.json()).error) && charged.join() === '10,1,1')
  const post = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chain: 'base', token: A, usd: 25, wallet: W, policy: { require_dry_run: true } }) })
  const pj = await post.json()
  check('POST with a wallet: 15 units, the dry run is a rule, the wallet is not in the answer', post.status === 200 && charged[3] === 15 && pj.wallet_checked === true && pj.decision === 'allow' && !JSON.stringify(pj).includes(W.slice(2)), JSON.stringify(pj.unchecked))
  const before = charged.length
  const both = await fetch(`${base}?chain=base`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  check('POST with a query: 400, one unit', both.status === 400 && charged.length === before + 1 && charged.at(-1) === 1)
  const big = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chain: 'base', token: A, usd: 25, pad: 'x'.repeat(2000) }) })
  check('a body over 1 KB: 413, one unit', big.status === 413 && charged.length === before + 2 && charged.at(-1) === 1)
  const key = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chain: 'base', token: A, usd: 25, policy: { x: 'ab'.repeat(32) } }) })
  const kj = await key.json()
  check('a key in the policy: 400 with the warning, never echoed', key.status === 400 && kj.error === KEY_WARNING && !JSON.stringify(kj).includes('abab'))
  const put = await fetch(base, { method: 'PUT' })
  check('another method: 405', put.status === 405)
  server.close()
}

console.log('over MCP')
{
  const s = site()
  const mcp = createMcpHttp({ chains: ['base', 'robinhood'], maxHours: 24, check: (args, ctx) => s.checker.run(args, ctx) })
  const call = async (args, id = 1) => (await mcp.handle(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'check_before_buy', arguments: args } }), { ip: '5.5.5.5' })).json
  check('the tool is listed, open-world and not idempotent, read-only', toolsFor(24).some((t) => t.name === 'check_before_buy' && t.annotations.openWorldHint === true && t.annotations.idempotentHint === false && t.annotations.readOnlyHint === true))
  check('every argument and policy field is described', Object.values(CHECK_TOOLS[0].inputSchema.properties).every((p) => typeof p.description === 'string' && p.description.length >= 15) && Object.values(CHECK_TOOLS[0].inputSchema.properties.policy.properties).every((p) => p.description.length >= 15))
  const ok = await call({ chain: 'base', token: A, usd: 25 })
  check('an answer: the lead first, then the JSON, and structuredContent', ok.result && /^ALLOW /.test(ok.result.content[0].text) && ok.result.structuredContent.decision === 'allow' && JSON.parse(ok.result.content[1].text).decision === 'allow')
  check('MCP carries the policy code and action in both representations', ok.result.structuredContent.code === 'buy_allowed' && ok.result.structuredContent.action === 'buy_ok' && JSON.parse(ok.result.content[1].text).code === 'buy_allowed')
  const k = await call({ chain: 'base', token: A, usd: 25, wallet: 'ab'.repeat(32) })
  check('a key-shaped wallet: -32602 with the warning, before anything runs, never echoed', k.error && k.error.code === -32602 && k.error.message.includes(KEY_WARNING) && !k.error.message.includes('abab') && s.calls.filter((c) => c[0] === 'simulate').length === 1)
  const kp = await call({ chain: 'base', token: A, usd: 25, policy: { max_premium: 'ab'.repeat(32) } })
  check('...and a key inside the policy, the same', kp.error && kp.error.code === -32602 && kp.error.message.includes(KEY_WARNING))
  const fx = await call({ chain: 'base', token: A, usd: 25, policy: { issuer_listed: false } })
  check('a fixed rule in the policy: an error result, not a decision', fx.result && fx.result.isError === true && /always checked/.test(fx.result.content[0].text))
  const busy = site({ busy: true })
  const bm = createMcpHttp({ chains: ['base'], maxHours: 24, check: (a, c) => busy.checker.run(a, c) })
  const b = (await bm.handle(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'check_before_buy', arguments: { chain: 'base', token: A, usd: 25 } } }), {})).json
  check('busy: an error result that says when to retry', b.result.isError === true && /retry after 2 s/.test(b.result.content[0].text))
  const none = await checkToolCall(undefined, {}, {}, { text: (o) => o, fail: (m) => ({ isError: true, m }) })
  check('a server without the checker says so', none.isError && /not available/.test(none.m))
  const units = (args) => batchUnits(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_before_buy', arguments: args } }))
  check('the MCP charge: 10, 15 with a wallet, 1 for arguments that do not parse', units({ chain: 'base', token: A, usd: 25 }) === 10 && units({ chain: 'base', token: A, usd: 25, wallet: W }) === 15 && units({ chain: 'base', token: 'TSLA', usd: 25 }) === 1)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
