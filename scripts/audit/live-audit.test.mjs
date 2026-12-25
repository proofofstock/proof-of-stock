// @ts-check
// scripts/audit/live-audit.test.mjs: the live audit against a fake server on loopback. It finds what is broken there (a
// tool that errors on valid input, a crash on invalid input, a wrong figure in llms.txt, a 402 asking for the wrong
// asset, a noindex page in the sitemap, Russian text, a dead link), keeps to its budgets, and never sends a payment
// header or a key. Synthetic answers only; nothing leaves the machine.
//
// Run: node scripts/audit/live-audit.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import {
  createClient, runAudit, codeProblems, schemaProblems, topKeysOf, docExamples, docRoutes, figureProblems, figureRules, offerProblems,
  offerAmountOf, internalLinks, noindexOf, parseFlags, outsideRepo, bannedIn, visibleText, linkShape, locsOf, markdownOf, reproOf, planOf, AbortRun, BudgetSpent, UA, USDC_BASE,
  BAD_ADDRESS, BAD_CHAIN, ROUTE_PROBES, BACKOFF_429_MS,
} from './live-audit.mjs'
import { TOOL_ORDER } from '../../apps/stocks-mcp-http.mjs'
import { API_EXACT, API_PREFIXES } from '../../apps/api-routes.mjs'
import { FREE_PER_MINUTE } from '../../apps/stocks-web.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
const check = (/** @type {string} */ label, /** @type {any} */ cond, /** @type {any} */ detail = undefined) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + JSON.stringify(detail).slice(0, 400) : ''); failures.push(l); console.log(l)
}
const noSleep = async () => {}

console.log('pure checks')
{
  check('a known code with its action passes', codeProblems({ code: 'issuer_listed', action: 'check_before_buy' }).length === 0)
  check('an unknown code is caught', codeProblems({ code: 'fine', action: 'buy_ok' }).length === 1)
  check('a code with the wrong action is caught', /maps it to/.test(codeProblems({ results: [{ code: 'imitates', action: 'buy_ok' }] })[0] || ''))
  check('a listed answer still saying buy_ok (before 24.12) is caught: issuer_listed maps to check_before_buy', /maps it to check_before_buy/.test(codeProblems({ code: 'issuer_listed', action: 'buy_ok' })[0] || ''))
  check('an unknown top-level action is caught', codeProblems({ action: 'go_for_it' }).length === 1)
  const s = { type: 'object', required: ['a'], properties: { a: { type: 'integer' }, b: { enum: ['x'] } }, additionalProperties: false }
  check('schema: a good value passes', schemaProblems(s, { a: 1, b: 'x' }).length === 0)
  check('schema: missing, wrong enum and extra field are named', schemaProblems(s, { b: 'y', c: 1 }).length === 3, schemaProblems(s, { b: 'y', c: 1 }))
  check('schema: a wrong type is named', /string, the schema says integer/.test(schemaProblems(s, { a: 'one' })[0] || ''))
  check('top keys of a docs block with an ellipsis', topKeysOf('{\n "listed": true, "x": { "inner": 1 }, "list": [ "a" ], "address": "0x\u2026"\n}').join() === 'listed,x,list,address')
  const md = [
    '## `GET /verify`', '', '```bash', "curl -s 'https://proofofstock.com/verify?chain=base&address=0xb20000000000000000000078ee7ce2fe4908108c'", '```', '', '```json', '{ "listed": true, "code": "issuer_listed" }', '```',
    '### `GET /api/signals/webhooks`, `POST /api/signals/webhooks` and `POST /api/signals/webhooks/<id>/test`',
    "curl -sS -X POST https://proofofstock.com/api/scan_wallet -H 'content-type: application/json' \\", "  -d '{\"wallet\": \"0xdead\"}'",
    "curl -fsS https://proofofstock.com/api/list/<hex> | sha256sum",
  ].join('\n')
  const ex = docExamples(md, 'https://proofofstock.com')
  check('docs examples: GET with its keys, POST with its body, placeholders left out', ex.length === 2 && ex[0].keys.join() === 'listed,code' && ex[1].method === 'POST' && ex[1].body === '{"wallet": "0xdead"}', ex)
  check('docs routes from the headings', docRoutes(md).join() === '/verify,/api/signals/webhooks,/api/signals/webhooks/<id>/test', docRoutes(md))
  const probs = figureProblems(`the rate limit is 61 units in any 60 seconds\nok: ${FREE_PER_MINUTE} units in any 60 seconds`, 'llms.txt', figureRules())
  check('a wrong figure is named with its line, a right one is not', probs.length === 2 && probs.every((p) => p.where === 'llms.txt:1'), probs)
  const offer = (/** @type {any} */ o) => offerProblems({ status: 402, headers: {}, text: '', json: { x402Version: 1, accepts: [{ scheme: 'exact', network: 'base', maxAmountRequired: '10000', resource: 'https://x.test/api/pass', payTo: '0x' + '1'.repeat(40), asset: USDC_BASE, ...o }] }, ms: 0, error: null, url: '' }, 'https://x.test')
  check('a good 402 offer passes', offer({}).length === 0, offer({}))
  check('a 402 asking for another asset is caught', offer({ asset: '0x' + '2'.repeat(40) }).length === 1)
  check('a 402 with no payTo is caught', offer({ payTo: '0x' + '0'.repeat(40) }).length === 1)
  const v2 = Buffer.from(JSON.stringify({ x402Version: 2, accepts: [{ network: 'eip155:8453', amount: '20000', asset: USDC_BASE, payTo: '0x' + '1'.repeat(40) }] })).toString('base64')
  const v2body = { x402Version: 2, resource: { url: 'https://x.test/api/pass' }, accepts: [{ scheme: 'exact', network: 'eip155:8453', amount: '10000', payTo: '0x' + '1'.repeat(40), asset: USDC_BASE }] }
  check('a v2 offer in the body passes', offerProblems({ status: 402, headers: {}, text: '', json: v2body, ms: 0, error: null, url: '' }, 'https://x.test').length === 0)
  check('a v2 offer on the wrong network is caught', offerProblems({ status: 402, headers: {}, text: '', json: { ...v2body, accepts: [{ ...v2body.accepts[0], network: 'base' }] }, ms: 0, error: null, url: '' }, 'https://x.test').length === 1)
  check('the pass amount is read from v1 and v2', offerAmountOf(v2body) === 10000 && offerAmountOf({ accepts: [{ maxAmountRequired: '20000' }] }) === 20000)
  const multi = docExamples(['```bash', "curl -s 'https://proofofstock.com/api/history/cases?chain=base'", "curl -s 'https://proofofstock.com/api/history/registry?chain=base'", '```', '', '```json', '{ "events": [] }', '```'].join('\n'), 'https://proofofstock.com')
  check('a block of several curls gives its JSON to the first only', multi.length === 2 && multi[0].keys.join() === 'events' && multi[1].keys.length === 0 && multi.every((e) => e.multi), multi)
  check('a v2 header that disagrees with the body is caught', offerProblems({ status: 402, headers: { 'payment-required': v2 }, text: '', json: { accepts: [{ scheme: 'exact', network: 'base', maxAmountRequired: '10000', resource: 'https://x.test/a', payTo: '0x' + '1'.repeat(40), asset: USDC_BASE }] }, ms: 0, error: null, url: '' }, 'https://x.test').length === 1)
  const html = '<a href="/a#x">a</a><a href="https://x.test/b?z=1&amp;y=2">b</a><a href="https://other.test/c">c</a><img src="img.png"><a href="mailto:a@b">m</a>'
  check('internal links: absolute, no fragment, other sites left out', internalLinks(html, 'https://x.test/docs/', 'https://x.test').join() === 'https://x.test/a,https://x.test/b?z=1&y=2,https://x.test/docs/img.png', internalLinks(html, 'https://x.test/docs/', 'https://x.test'))
  check('a link shape keeps the parameter names only', linkShape('https://x.test/?chain=base&address=0x1') === '/?address&chain')
  check('noindex in a meta tag or a header', noindexOf('<meta name="robots" content="noindex, follow">', {}) && noindexOf('', { 'x-robots-tag': 'noindex' }) && !noindexOf('<meta name="robots" content="index">', {}))
  check('banned words: Cyrillic and checker, in the visible text only', bannedIn(visibleText('<p>a \u0442\u0435\u0441\u0442 b</p><script>var checker=1</script>')).length === 1 && bannedIn('the token checker').length === 1 && bannedIn('a check before buying').length === 0)
  check('sitemap locs', locsOf('<url><loc>https://x.test/a?b=1&amp;c=2</loc></url>').join() === 'https://x.test/a?b=1&c=2')
  check('the repro is a curl line with the body', reproOf('https://x.test', { method: 'POST', path: '/mcp', headers: { 'content-type': 'application/json' }, body: '{"a":"it\'s"}' }) === "curl -sS -i -X POST -H 'content-type: application/json' -d '{\"a\":\"it'\\''s\"}' 'https://x.test/mcp'")
  check('every route in code has a probe', [...API_EXACT, ...API_PREFIXES.map(([, g]) => g)].every((g) => ROUTE_PROBES[g]), [...API_EXACT, ...API_PREFIXES.map(([, g]) => g)].filter((g) => !ROUTE_PROBES[g]))
  check('no probe sends a wallet of a person: only the burn address or a malformed one', JSON.stringify(ROUTE_PROBES).match(/0x[0-9a-fA-F]{40}/g)?.every((a) => /^0x(0{24}0{12}dead|b2[0-9a-f]{38}|02ecff464a843629b63b8462e42ffc35e38bb384)$/i.test(a)))
  const plan = planOf({ rpm: 25, tokenPages: 0 })
  check('the plan counts the code\'s surface', plan.tools === TOOL_ORDER.length && plan.routes === API_EXACT.length && plan.minutes > 0, plan)
}

console.log('flags and the output folder')
{
  const bad = (/** @type {string[]} */ a) => /** @type {any} */ (parseFlags(a)).error
  check('rpm above 60, unit cap at the free minute, and non-numbers are refused', /--rpm/.test(bad(['--rpm=61'])) && /--unit-cap/.test(bad([`--unit-cap=${FREE_PER_MINUTE}`])) && /--rpm/.test(bad(['--rpm=abc'])) && /--quote-budget/.test(bad(['--quote-budget=1.5'])) && /--max-pages/.test(bad(['--max-pages=0'])) && /--rpm/.test(bad(['--rpm=Infinity'])))
  const good = /** @type {any} */ (parseFlags(['--rpm=25', '--quote-budget=4', '--out=x']))
  check('good flags parse', !good.error && good.rpm === 25 && good.quoteBudget === 4 && good.unitCap === 40 && good.maxPages === null && good.quoteGapMs === 300_000)
  check('the output folder: inside the repository is refused whatever its case on Windows', !outsideRepo('C:\\GT\\repo\\out', 'c:\\gt\\repo', 'win32') && !outsideRepo('c:\\GT\\REPO', 'C:\\gt\\repo', 'win32'))
  check('...a folder whose name starts with two dots is inside', !outsideRepo('C:\\GT\\repo\\..out', 'C:\\GT\\repo', 'win32') && !outsideRepo('/r/..cache', '/r', 'linux'))
  check('...a sibling with the same prefix is outside, and so is another folder', outsideRepo('C:\\GT\\repo-out', 'C:\\GT\\repo', 'win32') && outsideRepo('C:\\GT\\Report\\x', 'C:\\GT\\repo', 'win32'))
}

console.log('the client: pace, budgets, never a payment')
{
  /** @type {any[]} */
  const calls = []
  const fakeFetch = async (/** @type {any} */ url, /** @type {any} */ init) => { calls.push({ url, init }); return new Response('{}', { status: calls.length === 1 ? 429 : 200, headers: { 'content-type': 'application/json' } }) }
  /** @type {number[]} */
  const slept = []
  let t = 0
  const c = createClient({ site: 'https://x.test', fetchImpl: /** @type {any} */ (fakeFetch), rpm: 60, unitCap: 20, sleep: async (ms) => { slept.push(ms); t += ms }, now: () => t, random: () => 0 })
  let threw = null
  try { await c.request({ path: '/api/pass', headers: { 'X-PAYMENT': 'abc' } }) } catch (e) { threw = e }
  check('a payment header is refused before anything is sent', threw && calls.length === 0)
  threw = null
  try { await c.request({ path: '/a', headers: { 'x-pos-key': 'k' } }) } catch (e) { threw = e }
  check('a key header is refused too', threw && calls.length === 0)
  await c.request({ path: '/a' })
  check('every request names itself first-party', calls[0].init.headers['user-agent'] === UA)
  check('a 429 waits two minutes', slept.includes(BACKOFF_429_MS), slept)
  check('no redirect is followed', calls[0].init.redirect === 'manual')
  for (let i = 0; i < 3; i++) await c.request({ path: '/b', units: 10 })
  check('the unit cap holds: 30 units in a 20-unit cap waits a window', slept.some((ms) => ms >= 50_000 && ms !== BACKOFF_429_MS), slept)
  check('the pace holds: a second between requests at 60 a minute', slept.filter((ms) => ms === 1000).length >= 2, slept)
  const c5 = createClient({ site: 'https://x.test', fetchImpl: /** @type {any} */ (async () => new Response('x', { status: 502 })), rpm: 6000, sleep: noSleep })
  threw = null
  try { for (let i = 0; i < 5; i++) await c5.request({ path: '/api/status' }) } catch (e) { threw = e }
  check('three 5xx in a row from one route abort the run', threw instanceof AbortRun && c5.stats.requests === 6 && c5.stats.rechecked === 3, c5.stats)
  let n = 0
  const cr = createClient({ site: 'https://x.test', fetchImpl: /** @type {any} */ (async () => new Response('{}', { status: n++ === 0 ? 503 : 200 })), rpm: 6000, sleep: noSleep })
  const once = await cr.request({ path: '/api/status' })
  check('a 503 of a restart is asked once more, and the second answer counts', once.status === 200 && once.rechecked === true && cr.stats.r5xx === 0)
  let m = 0
  const ct = createClient({ site: 'https://x.test', fetchImpl: /** @type {any} */ (async () => { m++; throw Object.assign(new Error('slow'), { name: 'TimeoutError' }) }), rpm: 6000, sleep: noSleep })
  await ct.request({ path: '/api/simulate' })
  check('a timeout is not asked again (a slow quote twice is two quotes)', m === 1)
  const cb = createClient({ site: 'https://x.test', fetchImpl: /** @type {any} */ (async () => new Response('{}', { status: 200 })), rpm: 6000, sleep: noSleep, maxRequests: 3 })
  threw = null
  try { for (let i = 0; i < 5; i++) await cb.request({ path: '/x' }) } catch (e) { threw = e }
  check('a request budget stops at its number', threw instanceof BudgetSpent && cb.stats.requests === 3)
  let calls5 = 0
  const cg = createClient({ site: 'https://x.test', fetchImpl: /** @type {any} */ (async () => { calls5++; return new Response('x', { status: 500 }) }), rpm: 6000, sleep: noSleep })
  threw = null
  try { for (let i = 0; i < 10; i++) await cg.request({ path: '/r' + i }) } catch (e) { threw = e }
  check('five 5xx in a row across different routes abort the run', threw instanceof AbortRun && /across routes/.test(/** @type {any} */ (threw).message) && calls5 === 5, [calls5, threw && /** @type {any} */ (threw).message])
  const cn = createClient({ site: 'https://x.test', fetchImpl: /** @type {any} */ (async () => { throw new TypeError('fetch failed') }), rpm: 6000, sleep: noSleep })
  threw = null
  try { for (let i = 0; i < 5; i++) await cn.request({ path: '/api/status' }) } catch (e) { threw = e }
  check('no answer at all counts as a 5xx: three from one route abort', threw instanceof AbortRun && cn.stats.requests === 6)
  let n503 = 0
  const cq = createClient({ site: 'https://x.test', fetchImpl: /** @type {any} */ (async () => { n503++; return new Response('x', { status: 503 }) }), rpm: 6000, sleep: noSleep })
  await cq.request({ method: 'POST', path: '/api/scan_wallet', noRetry: true })
  check('a quote or scan call is never asked again after a reset', n503 === 1 && cq.stats.rechecked === 0)
  const cm = createClient({ site: 'https://x.test', fetchImpl: /** @type {any} */ (async () => new Response('x', { status: 503 })), rpm: 6000, sleep: noSleep, maxRequests: 1 })
  threw = null
  try { await cm.request({ path: '/api/status' }) } catch (e) { threw = e }
  check('a recheck counts against the request budget', threw instanceof BudgetSpent && cm.stats.requests === 1)
  /** @type {number[]} */
  const sp = []
  let tt = 0
  const cs = createClient({ site: 'https://x.test', fetchImpl: /** @type {any} */ (async () => new Response('x', { status: tt < 20_000 ? 503 : 200 })), rpm: 60, unitCap: 1, sleep: async (ms) => { sp.push(ms); tt += ms }, now: () => tt, random: () => 0 })
  await cs.request({ path: '/a', units: 1 })
  check('a recheck spends its units under the cap', cs.stats.units === 2 && sp.some((ms) => ms >= 40_000), [cs.stats, sp])
}

// ---- a fake site ------------------------------------------------------------------------------------------------------
/** @type {any[]} */
const seen = []
let forgiveQuotes = false // the fake answers invalid check_before_buy calls as forgiven successes
let crash = true // the fake's 500s on invalid input; three in a row abort a run, so the quote test turns them off
/** @type {Array<{ name: string, inputSchema: any, outputSchema?: any }>} */
const tools = TOOL_ORDER.map((name) => ({ name, inputSchema: { type: 'object', properties: { chain: { type: 'string' }, address: { type: 'string' } }, required: ['chain', 'address'], examples: [{ chain: 'base', address: '0x' + 'b2'.padEnd(40, '0') }] } }))
const gapsTool = /** @type {any} */ (tools.find((t) => t.name === 'list_largest_gaps'))
gapsTool.outputSchema = { type: 'object', required: ['gaps'], properties: { gaps: { type: 'array' } } }
/** @param {any} msg @returns {[number, any]} */
function mcpAnswer (msg) {
  const ok = (/** @type {any} */ result) => ({ jsonrpc: '2.0', id: msg.id, result })
  if (msg.method === 'tools/list') return [200, ok({ tools })]
  if (msg.method === 'initialize') return [200, ok({ protocolVersion: msg.params.protocolVersion, serverInfo: { name: 'fake' } })]
  if (msg.method === 'ping') return [200, ok({})]
  if (msg.method === 'prompts/list') return [200, ok({ prompts: [{ name: 'safe_buy', arguments: [{ name: 'chain', required: true }] }] })]
  if (msg.method === 'prompts/get') return [200, ok({ messages: [{ role: 'user', content: { type: 'text', text: 'x' } }] })]
  if (msg.method !== 'tools/call') return [200, { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'method not found', data: { code: 'not_found', action: 'fix_arguments' } } }]
  const { name, arguments: a } = msg.params
  const invalid = a.chain === BAD_CHAIN || a.address === BAD_ADDRESS || !a.chain || !a.address
  if (invalid && name === 'list_stock_tokens' && crash) return [500, { error: 'internal error' }]
  if (invalid && name === 'compare_venues') return [200, ok({ content: [{ type: 'text', text: 'fine' }], structuredContent: { code: 'issuer_listed', action: 'check_before_buy' } })]
  if (invalid && name === 'check_before_buy' && forgiveQuotes) return [200, ok({ content: [{ type: 'text', text: 'ok' }], structuredContent: { code: 'buy_unknown', action: 'ask_again_later' }, _meta: { 'com.proofofstock/arguments': { filled: ['chain'] } } })]
  if (invalid && name === 'verify_anchor') return [200, ok({ content: [{ type: 'text', text: 'no token by that ticker' }], structuredContent: { code: 'not_listed', action: 'do_not_buy' } })]
  if (invalid && name === 'list_recent_impostors') return [200, ok({ content: [{ type: 'text', text: 'ok' }], structuredContent: { code: 'issuer_listed', action: 'check_before_buy' }, _meta: { 'com.proofofstock/arguments': { filled: ['chain'] } } })]
  if (invalid) return [200, { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'invalid arguments', data: { code: 'bad_arguments', action: 'fix_arguments' } } }]
  if (name === 'find_stock_token') return [200, ok({ content: [{ type: 'text', text: 'down' }], isError: true, structuredContent: { code: 'bad_arguments', action: 'fix_arguments' } })]
  if (name === 'list_largest_gaps') return [200, ok({ content: [{ type: 'text', text: 'x' }], structuredContent: { rows: [] } })]
  return [200, ok({ content: [{ type: 'text', text: 'ok' }], structuredContent: { code: 'issuer_listed', action: 'check_before_buy' } })]
}
/** @type {Record<string, string>} */
const pages = {
  '/': '<html><body><a href="/api/simulate?chain=base&amp;token=LINKTEST&amp;usd=1">quote</a><a href="/api/scan_wallet?x=LINKTEST">scan</a><a href="/about">about</a><a href="/gone">gone</a><a href="/docs/">docs</a></body></html>',
  '/about': '<html><head><meta name="robots" content="noindex"></head><body>About</body></html>',
  '/now': '<html><body>\u0446\u0435\u043d\u0430</body></html>',
  '/docs/': '<html><body>Docs</body></html>',
}
const server = http.createServer(async (req, res) => {
  const chunks = []
  for await (const ch of req) chunks.push(ch)
  const body = Buffer.concat(chunks).toString('utf8')
  const u = new URL(req.url || '/', 'http://x')
  seen.push({ method: req.method, path: u.pathname, query: u.search, headers: req.headers, body })
  const json = (/** @type {number} */ s, /** @type {any} */ b, /** @type {Record<string,string>} */ h = {}) => { res.writeHead(s, { 'content-type': 'application/json', ...h }); res.end(JSON.stringify(b)) }
  if (u.pathname === '/mcp') {
    if (req.method === 'GET') return json(405, { error: 'POST' })
    if (!/application\/json/.test(req.headers['content-type'] || '')) return json(415, { error: 'type' })
    let msg
    try { msg = JSON.parse(body) } catch (_) { return json(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) }
    const [s, b] = mcpAnswer(msg)
    return json(s, b)
  }
  if (u.pathname === '/llms.txt') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('Limits: the rate limit is 99 units in any 60 seconds.\n') }
  if (u.pathname === '/sitemap.xml') { res.writeHead(200, { 'content-type': 'application/xml' }); return res.end(['/', '/about', '/now'].map((p) => `<url><loc>${SITE}${p}</loc></url>`).join('')) }
  if (pages[u.pathname] !== undefined) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(pages[u.pathname]) }
  if (u.pathname === '/api/pass') return json(402, { x402Version: 1, error: 'pay', accepts: [{ scheme: 'exact', network: 'base', maxAmountRequired: '10000', resource: SITE + '/api/pass', payTo: '0x' + '1'.repeat(40), asset: '0x' + '9'.repeat(40) }] })
  if (u.pathname === '/verify' || u.pathname === '/api/verify') {
    if (u.searchParams.get('chain') !== 'base' || !/^0x[0-9a-f]{40}$/.test(u.searchParams.get('address') || '')) return json(400, { error: 'bad', code: 'bad_arguments', action: 'fix_arguments' })
    return json(200, { listed: true, code: 'issuer_listed', action: 'check_before_buy' })
  }
  if (u.pathname === '/api/status') return json(200, { base: {} })
  return json(404, { error: 'not found', code: 'not_found', action: 'fix_arguments' })
})
await new Promise((r) => server.listen(0, '127.0.0.1', () => r(null)))
const addr = /** @type {import('node:net').AddressInfo} */ (server.address())
const SITE = `http://127.0.0.1:${addr.port}`
const docsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-audit-docs-'))
fs.writeFileSync(path.join(docsDir, 'README.md'), '# Docs\nThe rate limit: 60 units in any 60 seconds.\n')
fs.mkdirSync(path.join(docsDir, 'reference'))
fs.writeFileSync(path.join(docsDir, 'reference', 'http-api.md'), '## `GET /api/status`\n## `GET /api/nosuchroute`\n')

const client = () => createClient({ site: SITE, rpm: 60_000, unitCap: 10_000, sleep: noSleep })

console.log('smoke: three requests, the wiring')
{
  seen.length = 0
  const r = await runAudit({ client: client(), smoke: true, docsDir })
  check('exactly three requests', seen.length === 3, seen.map((s) => s.path))
  check('tools/list matches the code', r.findings.some((f) => f.area === 'surface' && f.severity === 'ok'))
  check('the wrong figure in llms.txt is found', r.findings.some((f) => f.area === 'consistency' && f.severity === 'fail' && /says 99/.test(f.detail || '')), r.findings)
  check('the verify passes', r.findings.some((f) => f.target === '/verify' && f.severity === 'ok'))
}

console.log('mcp: each tool, valid and invalid')
{
  seen.length = 0
  const r = await runAudit({ client: client(), only: new Set(['mcp']), docsDir })
  const f = (/** @type {string} */ tool, /** @type {RegExp} */ re) => r.findings.filter((x) => x.area === 'mcp' && x.target === tool && x.severity === 'fail' && re.test(x.check + ' ' + (x.detail || '')))
  check('invalid input answered with a refusal from the closed list is clean', r.findings.filter((x) => x.target === 'verify_anchor' && x.severity === 'ok' && /answered not_listed/.test(x.check)).length >= 1, r.findings.filter((x) => x.target === 'verify_anchor'))
  check('...but a malformed address answered at all is a failure (it must be refused)', r.findings.some((x) => x.target === 'verify_anchor' && x.severity === 'fail' && /malformed address was answered/.test(x.detail || '')))
  check('invalid input the forgiving layer fixed is a warning, from _meta', r.findings.some((x) => x.target === 'list_recent_impostors' && x.severity === 'warn' && /forgiving/.test(x.detail || '')))
  check('isError on valid input is a failure', f('find_stock_token', /isError on a valid call/).length === 1)
  check('a 500 on invalid input is a failure', f('list_stock_tokens', /status 500/).length >= 1)
  check('invalid input answered as a success is a failure', f('compare_venues', /answered as a success/).length >= 1)
  check('a declared outputSchema is checked', f('list_largest_gaps', /outputSchema/).length === 1, r.findings.filter((x) => x.target === 'list_largest_gaps'))
  check('a good tool passes valid and invalid calls', r.findings.filter((x) => x.target === 'get_stock_passport' && x.severity === 'ok').length === 4, r.findings.filter((x) => x.target === 'get_stock_passport'))
  check('the protocol checks pass on a good server', r.findings.filter((x) => x.target === 'protocol' && x.severity === 'fail').length === 0, r.findings.filter((x) => x.target === 'protocol' && x.severity === 'fail'))
  const quoteCalls = seen.filter((s) => s.path === '/mcp').length
  check('one quote per chain: the second quote tool on base is skipped', r.findings.some((x) => x.severity === 'skip' && x.check === 'valid call' && /quote budget for base/.test(x.detail || '')), r.findings.filter((x) => x.severity === 'skip'))
  check('the MCP calls were made', quoteCalls > TOOL_ORDER.length * 2)
  const md = markdownOf(r, { site: SITE, started: 'a', finished: 'b', mode: 'test' })
  check('the report names a failure with its repro', /### mcp `find_stock_token`/.test(md) && /again: `curl/.test(md))
}

console.log('quotes are spread out')
{
  crash = false
  /** @type {number[]} */
  const gaps = []
  let t = 0
  const r = await runAudit({ client: client(), only: new Set(['mcp', 'api']), docsDir, quoteBudget: 4, quoteGapMs: 300_000, sleep: async (ms) => { gaps.push(ms); t += ms }, now: () => t })
  check('with a budget of four, no quote call on base is skipped', !r.findings.some((x) => x.severity === 'skip' && /quote budget/.test(x.detail || '')), r.findings.filter((x) => x.severity === 'skip'))
  check('every quote after the first waits out the gap', gaps.length === 3 && gaps.every((ms) => ms === 300_000), gaps)
  crash = true
}

console.log('api, discovery and pages')
{
  seen.length = 0
  const r = await runAudit({ client: client(), only: new Set(['api', 'surface', 'pages', 'links']), docsDir })
  const has = (/** @type {(f: any) => boolean} */ pred) => r.findings.some(pred)
  check('a 402 asking for another asset is a failure', has((f) => f.target === '/api/pass' && f.severity === 'fail' && /asset/.test(f.detail || '')))
  check('a documented route the code does not have is a surface failure', has((f) => f.area === 'surface' && f.detail === '/api/nosuchroute'))
  check('a noindex page in the sitemap is a failure', has((f) => f.area === 'page' && f.target === '/about' && /noindex/.test(f.detail || '')))
  check('Cyrillic on a page is a failure', has((f) => f.area === 'page' && f.target === '/now' && /cyrillic/.test(f.detail || '')))
  check('a dead internal link is a failure, with the page it is on', has((f) => f.area === 'link' && f.target === '/gone' && /linked from \//.test(f.detail || '')))
  check('a page already fetched is not fetched again as a link', seen.filter((s) => s.path === '/about').length === 1)
  check('the code\'s routes are all asked', [...API_EXACT].every((p) => r.findings.some((f) => f.target === p)), API_EXACT.filter((p) => !r.findings.some((f) => f.target === p)))
  check('one quote per chain over the routes too', r.findings.some((f) => f.area === 'api' && f.severity === 'skip' && /quote budget/.test(f.detail || '')))
  check('the links to a quote or a scan are never followed', !seen.some((s) => /LINKTEST/.test(s.query || '')) && has((f) => f.area === 'link' && f.severity === 'skip' && f.target === '/api/simulate'))
}

console.log('one burn-address scan in all, MCP and HTTP together; a forgiven quote call is charged')
{
  crash = false
  seen.length = 0
  await runAudit({ client: client(), only: new Set(['mcp', 'api']), docsDir, quoteBudget: 9 })
  const burnScans = seen.filter((s) => (s.path === '/api/scan_wallet' && s.method === 'POST' && /0x000000000000000000000000000000000000dead/i.test(s.body)) || (s.path === '/mcp' && /"name":"scan_wallet"/.test(s.body) && /0x000000000000000000000000000000000000dead/i.test(s.body)))
  check('exactly one scan of the burn address, MCP scan_wallet and /api/scan_wallet together', burnScans.length === 1, burnScans.map((s) => s.body))
  forgiveQuotes = true
  seen.length = 0
  const r = await runAudit({ client: client(), only: new Set(['mcp']), docsDir, quoteBudget: 2 })
  forgiveQuotes = false
  crash = true
  check('invalid check_before_buy calls answered after forgiving are charged: simulate_buy then finds the budget spent', r.findings.some((x) => x.target === 'simulate_buy' && x.check === 'valid call' && x.severity === 'skip' && /quote budget/.test(x.detail || '')), r.findings.filter((x) => x.target === 'simulate_buy'))
  const quoteCalls = seen.filter((x) => x.path === '/mcp' && /"name":"(simulate_buy|check_before_buy)"/.test(x.body || ''))
  check('...and no quote call, valid or not, is sent past the budget', quoteCalls.length === 2 && r.findings.some((x) => x.target === 'check_before_buy' && x.severity === 'skip' && /^invalid: /.test(x.check)), quoteCalls.map((x) => x.body.slice(40, 160)))
}

console.log('never paid, never keyed, always marked')
{
  const all = seen.length
  check('no request carried a payment header', !seen.some((s) => s.headers['x-payment'] || s.headers['payment-signature']))
  check('no request carried a key', !seen.some((s) => s.headers['x-pos-key'] || s.headers.authorization))
  check('every request named itself', all > 0 && seen.every((s) => s.headers['user-agent'] === UA))
}

server.close()
fs.rmSync(docsDir, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
