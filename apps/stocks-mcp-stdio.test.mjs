// apps/stocks-mcp-stdio.test.mjs: the local stdio MCP server (apps/stocks-mcp-stdio.mjs).
//
// The heart of it (section 3): a real site (createStocksWeb) is booted, the stdio server's client is pointed at it, and
// for every tool answered over the JSON API the stdio answer must equal the site's own /mcp answer to the same call. The
// stub bodies of the other sections are therefore never the only evidence of what a route returns. The stdio server
// runs on another clock than the site, so a time it takes from its own clock instead of the site's answer shows.
//
// Also: it starts with an empty environment and answers initialize (and through a linked bin), lists exactly the site's
// tools and maps every one, writes nothing but JSON-RPC lines, passes the site's 402 offer and its free-tier refusals on
// as the tool's error result, sends a partner key only when given, asks once, matches a batch's rows by address, and
// recomputes an anchor's hash itself. No test reaches the network: the stubs refuse any URL they were not set up for.
//
// Run: node apps/stocks-mcp-stdio.test.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createStdioServer, createClient, siteNow, ORIGIN, VIA_MCP, REST_TOOLS, PASS_URL } from './stocks-mcp-stdio.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  failures.push(line); console.log(line)
}

const ENTRY = fileURLToPath(new URL('./stocks-mcp-stdio.mjs', import.meta.url))
const INIT = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }
const LIST = { jsonrpc: '2.0', id: 2, method: 'tools/list' }
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-stdio-'))

/** A public API stub: `routes` maps a path (with its query) to an answer; anything else is a test failure, never a fetch. */
function stub (routes) {
  const seen = []
  const fetchImpl = async (url, init) => {
    const u = new URL(url)
    seen.push({ url: String(url), path: u.pathname + u.search, init })
    if (u.origin !== ORIGIN) throw new Error('a request left for ' + u.origin)
    const r = routes[u.pathname + u.search] ?? routes[u.pathname]
    if (!r) throw new Error('no stub for ' + u.pathname + u.search)
    return typeof r === 'function' ? r(init) : r.clone()
  }
  return { fetchImpl, seen }
}
const serverWith = (routes, opts = {}) => { const s = stub(routes); return { ...s, server: createStdioServer({ client: createClient({ fetchImpl: s.fetchImpl, ...opts }) }) } }
/** A status answer the test site gave (section 3), for the checks of an answer without the site's time (section 4). */
let SITE_STATUS = null
const call = (server, name, args, id = 7) => server.handleMessage({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })
/** Run the entry with `env`, feed it `lines`, and collect what it writes. */
async function runEntry (entry, env, lines) {
  const child = spawn(process.execPath, [entry], { env, cwd: os.tmpdir(), stdio: ['pipe', 'pipe', 'pipe'] })
  let out = '', err = ''
  child.stdout.on('data', (c) => { out += c })
  child.stderr.on('data', (c) => { err += c })
  child.stdin.end(lines.join('\n') + '\n')
  const code = await new Promise((resolve) => { const t = setTimeout(() => { child.kill(); resolve('timeout') }, 15000); child.on('exit', (c) => { clearTimeout(t); resolve(c) }) })
  let parsed = null
  try { parsed = out.split('\n').filter(Boolean).map((l) => JSON.parse(l)) } catch (_) { parsed = null }
  return { code, out, err, parsed }
}
// An empty environment: no PATH, no HOME, no variable of ours. Windows cannot start a process without SystemRoot.
const EMPTY_ENV = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}

// ── 1. It starts with an empty environment and answers initialize, writing only JSON-RPC lines ─────────────────────────
{
  const r = await runEntry(ENTRY, EMPTY_ENV, [JSON.stringify(INIT), JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), JSON.stringify(LIST), 'not json'])
  const init = r.parsed && r.parsed.find((m) => m.id === 1)
  check('it starts with an empty environment and answers initialize', init && init.result && init.result.serverInfo && init.result.serverInfo.name === 'proof-of-stock' && typeof init.result.instructions === 'string' && init.result.capabilities.tools, r.out.slice(0, 300) + r.err.slice(0, 300))
  check('...and exits by itself when its input ends', r.code === 0, String(r.code))
  check('...writing JSON-RPC lines only on stdout (the notification unanswered, the bad line a parse error) and nothing on stderr', r.parsed && r.parsed.length === 3 && r.parsed.some((m) => m.error && m.error.code === -32700) && r.err === '', r.out.slice(0, 300) + r.err.slice(0, 200))
  check('...and lists its tools from the same process', r.parsed && r.parsed.some((m) => m.id === 2 && m.result && Array.isArray(m.result.tools) && m.result.tools.length > 0))
  // npm installs a bin as a link to the file: the entry guard must see through it, or the server loads and serves nothing.
  const link = path.join(tmp, 'proof-of-stock-mcp.mjs')
  let linked = true
  try { fs.symlinkSync(ENTRY, link) } catch (_) { linked = false }
  if (linked) {
    const b = await runEntry(link, EMPTY_ENV, [JSON.stringify(INIT)])
    check('...and started through a link to it, as npm installs the bin, it still answers', b.parsed && b.parsed.length === 1 && b.parsed[0].result && b.parsed[0].result.serverInfo.name === 'proof-of-stock', b.out.slice(0, 200) + b.err.slice(0, 200))
    fs.rmSync(link, { force: true })
  } else if (process.platform === 'win32') console.log('  skip ...and started through a link to it (this Windows machine makes no links; CI runs it on Linux)')
  else check('...and started through a link to it, as npm installs the bin, it still answers', false, 'no link could be made here')
}

// ── 2 and 3. A real site: tools/list, and every JSON-API tool's answer, equal the site's own ───────────────────────────
{
  const A = '0x' + 'aa'.repeat(20), R = '0x' + 'cc'.repeat(20), X = '0x' + 'ee'.repeat(20)
  const NOW = Date.parse('2026-11-08T14:00:00Z')
  const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
  for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
  // Two anchored days: for each, a manifest, a pending proof of it, a proof of other bytes, a Bitcoin check and a mirror.
  const anchors = path.join(tmp, 'anchors')
  fs.mkdirSync(anchors)
  const PENDING = Buffer.from('004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e892940108cd327890de9cfd8bbaf4386d6c92bb103efd1431a857f83651194801665979bbf0086735ad5631d211c208f0101a1bef42354f68aa3314a71974a1115808f020a9e8f8ae15eaa51bb75f530cfe0134c4cecf7944e22d48eda00d75282b555c0608f1204d7c2cb7886838fc32820e91ca49d81367695defdea88a95c193b682a0780ccf08f020aca897a30726adf0cf66fe72c1058b4a3cb931bd40e833e6646c6bd802869df008f1046af658c8f00857146c10cdf3206b0083dfe30d2ef90c8e2e2d68747470733a2f2f616c6963652e6274632e63616c656e6461722e6f70656e74696d657374616d70732e6f7267', 'hex')
  for (const day of ['2026-11-06', '2026-11-07']) {
    const m = Buffer.from(JSON.stringify({ day, files: [{ name: 'x', sha256: 'a'.repeat(64) }] }))
    fs.writeFileSync(path.join(anchors, `manifest-${day}.json`), m)
    fs.writeFileSync(path.join(anchors, `manifest-${day}.json.alice-btc-calendar-opentimestamps-org.ots`), Buffer.concat([PENDING.subarray(0, 33), Buffer.from(sha(m), 'hex'), PENDING.subarray(65)]))
    fs.writeFileSync(path.join(anchors, `manifest-${day}.json.a-pool-opentimestamps-org.ots`), PENDING)
    fs.writeFileSync(path.join(anchors, `mirror-${day}.json`), JSON.stringify({ sha256: sha(m), mirrors: [{ chain: 'base', tx: '0x' + '33'.repeat(32), status: 'confirmed', witnessed_by: ['w'] }] }))
    fs.writeFileSync(path.join(anchors, `btc-check-${day}.json`), JSON.stringify({ checks: [] }))
  }
  const fetchImpl = async (url) => {
    const u = String(url), ok = (body) => ({ ok: true, status: 200, json: async () => body })
    if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-11-08T13:00:00Z', total_supply: '5' }] })
    if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla • Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
    if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' }
  }
  const anchorEnv = process.env.STP_ANCHOR_DIR
  process.env.STP_ANCHOR_DIR = anchors
  const site = async (o) => { const app = createStocksWeb({ listingHold: { enabled: false }, roots, fetchImpl, now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, agentTestDir: path.join(tmp, 'at'), ...o }); const { port } = await app.start(0, '127.0.0.1'); return { app, origin: `http://127.0.0.1:${port}/stocks` } }
  // Without the list locks, for listed answers; with them (the production default), for the held ones.
  const open = await site({ listLocks: false })
  const locked = await site({})
  // Every request from its own address, so the free minute never decides a comparison; the site speaks for its own clock.
  let ip = 0
  const nextIp = () => { ip++; return `10.9.${Math.floor(ip / 250)}.${(ip % 250) + 1}` }
  const viaSite = async (url, init) => {
    const res = await fetch(url, { ...init, headers: { ...init.headers, 'x-real-ip': nextIp() } })
    const h = new Headers(res.headers)
    h.set('date', new Date(NOW).toUTCString())
    return new Response(res.status === 204 ? null : await res.arrayBuffer(), { status: res.status, headers: h })
  }
  const mcpOf = (origin) => async (name, args) => (await (await fetch(origin + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'x-real-ip': nextIp() }, body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } }) })).json())
  // The stdio server reads no clock of its own: every age and date in its answer is taken from the site's answer.
  const stdioOf = (origin) => createStdioServer({ client: createClient({ origin, fetchImpl: viaSite }) })

  // 2. tools/list
  const http = await (await fetch(`${locked.origin}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(LIST) })).json()
  const { server: bare, seen } = serverWith({})
  const local = await bare.handleMessage(LIST)
  const names = (local.result?.tools || []).map((t) => t.name)
  check('tools/list equals the HTTP MCP server\'s tools/list, as the site serves it', http.result && JSON.stringify(local.result) === JSON.stringify(http.result), `${local.result?.tools?.length} local, ${http.result?.tools?.length} over HTTP`)
  check('...every tool it lists is mapped, once: over the JSON API or here, or by the public MCP route', names.length === REST_TOOLS.length + VIA_MCP.length && names.every((n) => REST_TOOLS.includes(n) !== VIA_MCP.includes(n)), names.filter((n) => !REST_TOOLS.includes(n) && !VIA_MCP.includes(n)).join(', ') || 'a tool is in both lists or a list names a tool that is gone')
  check('...and listing them asks nothing of the network', seen.length === 0)
  const bad = await call(bare, 'get_stock_passport', { chain: 'base', address: 'nope' })
  check('a call its schema refuses is refused here, as over HTTP, before any request', bad.error && bad.error.code === -32602 && seen.length === 0, JSON.stringify(bad).slice(0, 200))
  const key = await call(bare, 'simulate_buy', { chain: 'base', token: 'TSLA', usd: 10, wallet: '0x' + 'ab'.repeat(32) })
  check('...and so is a private key in the arguments, never sent anywhere', key.error && key.error.code === -32602 && seen.length === 0, JSON.stringify(key).slice(0, 200))

  // 3. every JSON-API tool, against the site's own /mcp answer
  const calls = [
    [open, 'find_stock_token', { chain: 'base', query: 'NVDA' }], [open, 'find_stock_token', { chain: 'robinhood', query: 'Tesla' }], [locked, 'find_stock_token', { chain: 'base', query: 'zzzz' }],
    [locked, 'find_stock_token', { chain: 'base', query: 'NVDA' }], [locked, 'check_before_buy', { chain: 'base', token: 'NVDAc', usd: 10 }], [locked, 'simulate_buy', { chain: 'base', token: A, usd: 10 }],
    [open, 'get_stock_passport', { chain: 'base', address: A }], [open, 'get_stock_passport', { chain: 'base', ticker: 'NVDAc', include_series: true, hours: 12 }], [open, 'get_stock_passport', { chain: 'base', ticker: 'ZZZQ' }],
    [locked, 'get_stock_passport', { chain: 'base', address: A }], [open, 'get_stock_passport', { chain: 'robinhood', address: X }],
    [open, 'verify_stock_tokens', { chain: 'base', addresses: [A, X, A] }], [open, 'verify_stock_tokens', { chain: 'robinhood', addresses: [R] }], [locked, 'verify_stock_tokens', { chain: 'base', addresses: [A] }],
    [open, 'check_before_buy', { chain: 'base', token: A, usd: 10 }], [open, 'check_before_buy', { chain: 'base', token: 'ZZZQ', usd: 10 }],
    [open, 'simulate_buy', { chain: 'base', token: 'NVDAc', usd: 10 }],
    [open, 'scan_wallet', { wallet: '0x000000000000000000000000000000000000dead', chain: 'base' }],
    [open, 'get_address_on_date', { chain: 'base', address: A, date: '2026-11-07' }],
    [open, 'list_recent_signals', { chain: 'base' }], [open, 'list_recent_signals', { symbols: ['NVDA'] }],
    [open, 'get_data_freshness', {}],
    [open, 'verify_anchor', {}], [open, 'verify_anchor', { day: '2026-11-06' }], [open, 'verify_anchor', { day: '2026-11-01' }],
    [open, 'list_stock_tokens', { chain: 'base' }],
  ]
  // The fields one side has and the other cannot: the stdio server says what it computed here; the JSON API's search does
  // not give the registry's age, which the site's own search does.
  const norm = (r) => JSON.stringify(r, (k, v) => (k === 'computed_here' || k === 'registry_age_s' ? undefined : v))
  const shown = (r) => (r.result ? { text: r.result.content.map((c) => c.text).filter((t) => !t.startsWith('{')), sc: r.result.structuredContent, isError: r.result.isError === true } : r)
  for (const [s, name, args] of calls) {
    const a = await call(stdioOf(s.origin), name, args)
    const b = await mcpOf(s.origin)(name, args)
    const la = norm(shown(a)), lb = norm(shown(b))
    check(`the stdio answer equals the site's own /mcp answer: ${name} ${JSON.stringify(args).replace(/0x[0-9a-f]{40}/g, (x) => x.slice(0, 6))}${s === locked ? ' (list locks on)' : ''}`, la === lb, `\n    local ${la.slice(0, 500)}\n    site  ${lb.slice(0, 500)}`)
  }
  const anchor = await call(stdioOf(open.origin), 'verify_anchor', {})
  check('...a bare verify_anchor is about the newest day, its pending proof read here and the proof of other bytes called so', anchor.result.structuredContent.day === '2026-11-07' && anchor.result.structuredContent.proofs.map((p) => p.state).sort().join() === 'other-digest,pending', JSON.stringify(anchor.result.structuredContent).slice(0, 300))
  SITE_STATUS = await (await fetch(`${open.origin}/api/status`, { headers: { 'x-real-ip': nextIp() } })).json()
  await open.app.stop(); await locked.app.stop()
  if (anchorEnv === undefined) delete process.env.STP_ANCHOR_DIR; else process.env.STP_ANCHOR_DIR = anchorEnv
}

// ── 4. One tool round trip against a stubbed REST API, and one against a stubbed MCP route ──────────────────────────────
{
  const T = '0xb2000000000000000000001e800a7f5189430cd0'
  const body = { match: 'exact', matches: [{ chain: 'base', symbol: 'TSLAc', name: 'Tesla', address: T, isin: 'US88160R1014', match_quality: 'exact' }], more: 0, did_you_mean: [], coverage_verdict: 'definite', missing: [], next: [{ tool: 'x' }] }
  const { server, seen } = serverWith({ '/api/find?chain=base&q=TSLA': json(200, body, { date: 'Fri, 18 Dec 2026 09:59:00 GMT', age: '30' }) })
  const r = await call(server, 'find_stock_token', { chain: 'base', query: ' TSLA ' })
  const sc = r.result && r.result.structuredContent
  check('a tool runs against the stubbed REST API and answers with the HTTP server\'s own sentence', r.result && !r.result.isError && /^1 issuer-listed token on Base has exactly that ticker or ISIN: TSLAc\./.test(r.result.content[0].text) && sc.summary === r.result.content[0].text && sc.matches[0].address === T, JSON.stringify(r).slice(0, 400))
  check('...from one GET of the public route, with the query trimmed as the tool trims it', seen.length === 1 && seen[0].path === '/api/find?chain=base&q=TSLA' && (seen[0].init.method || 'GET') === 'GET', JSON.stringify(seen.map((s) => s.path)))
  // The tool runs on the arguments as the site's tool takes them (apps/mcp-forgiving.mjs: trimmed, a ticker's dollar sign
  // dropped, an alias renamed), never as the caller wrote them; the spaces above are trimmed by the tool's own code too, so
  // only what forgive() alone does tells the two apart. Then the schema's limit: a query longer than 64 characters is
  // refused before any request.
  const dollar = serverWith({ '/api/find?chain=base&q=TSLA': json(200, body, { date: 'Fri, 18 Dec 2026 09:59:00 GMT' }) })
  const rd = await call(dollar.server, 'find_stock_token', { chain: 'base', q: '$TSLA' })
  check('...asked as the site\'s tool takes the arguments: an alias renamed, a ticker\'s dollar sign dropped', dollar.seen.length === 1 && dollar.seen[0].path === '/api/find?chain=base&q=TSLA' && rd.result && !rd.result.isError, JSON.stringify(dollar.seen.map((s) => s.path)) + JSON.stringify(rd).slice(0, 300))
  const long = serverWith({})
  const rl = await call(long.server, 'find_stock_token', { chain: 'base', query: 'Tesla tokenized stock on Base, the one Coinbase lists, class A common' })
  check('...a query longer than the site takes refused by the schema before any request', long.seen.length === 0 && rl.error && rl.error.code === -32602 && /query is too long/.test(rl.error.message), JSON.stringify(rl).slice(0, 300))
  check('...naming itself, and sending no key, cookie or credential when none is set', /^proof-of-stock-mcp-stdio\//.test(seen[0].init.headers['user-agent']) && Object.keys(seen[0].init.headers).every((h) => ['accept', 'user-agent', 'content-type'].includes(h)), JSON.stringify(seen[0].init.headers))
  check('...its time the site\'s (the Date header), never this machine\'s clock, and no registry age made up', sc && sc.generated_at === '2026-12-18T09:59:00.000Z' && !('registry_age_s' in sc) && !('missing' in sc), JSON.stringify(sc).slice(0, 300))
  check('the site\'s time of an answer counts the Age a cache held it', siteNow({ headers: new Headers({ date: 'Fri, 18 Dec 2026 09:59:00 GMT', age: '30' }) }) === Date.parse('2026-12-18T09:59:30Z') && siteNow({ headers: new Headers({}) }) === null)

  const result = { content: [{ type: 'text', text: 'The Coinbase registry on Base lists 1 token (count: 1).' }], structuredContent: { summary: 'The Coinbase registry on Base lists 1 token (count: 1).', count: 1 } }
  const m = serverWith({ '/mcp': (init) => json(200, { jsonrpc: '2.0', id: 1, result: { ...result, echo: JSON.parse(init.body) } }) })
  const v = await call(m.server, 'list_stock_tokens', { chain: 'base' }, 'abc')
  check('a tool answered by the public API is one tools/call to its MCP route, passed back with our id', v.id === 'abc' && v.result && v.result.content[0].text === result.content[0].text && m.seen.length === 1 && m.seen[0].path === '/mcp' && v.result.echo.method === 'tools/call' && v.result.echo.params.name === 'list_stock_tokens' && v.result.echo.params.arguments.chain === 'base', JSON.stringify(v).slice(0, 400))

  // A scan's lead is the route's summary: the one line its answer opens with, the rest of the body as data.
  const sw = serverWith({ '/api/scan_wallet': json(200, { summary: 'The wallet holds 1 issuer-listed stock token on Base and no look-alike.', wallet_verdict: 'clean', chains: {} }) })
  const swr = await call(sw.server, 'scan_wallet', { wallet: '0x000000000000000000000000000000000000dead', chain: 'base' })
  check('a scan\'s answer opens with the route\'s summary, sent its wallet in a POST body, never a URL', swr.result && !swr.result.isError && swr.result.content[0].text === 'The wallet holds 1 issuer-listed stock token on Base and no look-alike.' && sw.seen[0].init.method === 'POST' && !sw.seen[0].path.includes('0x') && JSON.parse(sw.seen[0].init.body).wallet === '0x000000000000000000000000000000000000dead', JSON.stringify(swr).slice(0, 300))

  const k = serverWith({ '/api/status': json(401, { error: 'X-POS-Key is not a key of this server' }) }, { key: ' pos_pk_0123abcd_' + 'x'.repeat(43) + ' ' })
  const kr = await call(k.server, 'get_data_freshness', {})
  check('a partner key, when given, goes in X-POS-Key, and the site\'s refusal of it comes back as the tool\'s error, naming POS_KEY', k.seen[0].init.headers['x-pos-key'] === 'pos_pk_0123abcd_' + 'x'.repeat(43) && kr.result && kr.result.isError && kr.result.structuredContent.code === 'refused' && kr.result.content[0].text.startsWith('X-POS-Key is not a key of this server') && kr.result.content[0].text.includes('POS_KEY'), JSON.stringify(kr).slice(0, 300))

  // An answer that carries no time of the site's is refused, never aged or dated on this machine's clock.
  const dated = serverWith({ '/api/status': json(200, SITE_STATUS, { date: 'Sun, 08 Nov 2026 14:00:00 GMT' }) })
  const undated = serverWith({ '/api/status': json(200, SITE_STATUS) })
  const fd = await call(dated.server, 'get_data_freshness', {}), fu = await call(undated.server, 'get_data_freshness', {})
  check('an answer without the site\'s time (no Date header) is no answer: get_data_freshness, which answers with one', SITE_STATUS && fd.result && !fd.result.isError && fu.result && fu.result.isError === true && fu.result.structuredContent.code === 'unavailable', JSON.stringify({ fd: fd.result?.isError, fu: fu.result }).slice(0, 300))
  const fnd = serverWith({ '/api/find?chain=base&q=TSLA': json(200, body) })
  const fdd = serverWith({ '/api/find?chain=base&q=TSLA': json(200, body, { date: 'Sun, 08 Nov 2026 14:00:00 GMT' }) })
  const fr = await call(fnd.server, 'find_stock_token', { chain: 'base', query: 'TSLA' }), fa = await call(fdd.server, 'find_stock_token', { chain: 'base', query: 'TSLA' })
  check('...and find_stock_token, never dated on this machine\'s clock: the same answer dated by the site answers, undated it is refused for want of a time', fa.result && !fa.result.isError && fa.result.structuredContent.generated_at === '2026-11-08T14:00:00.000Z' && fr.result && fr.result.isError === true && fr.result.structuredContent.code === 'unavailable' && /carried no time/.test(fr.result.content[0].text), JSON.stringify({ fa: fa.result?.structuredContent?.generated_at, fr: fr.result }).slice(0, 300))
}

// ── 5. A paid call gives the site's 402 information; a free-tier refusal is passed on, as the tool's error result ──────
{
  const offer = { x402Version: 1, error: 'the free minute is used up; a pass gives 600 units a minute', accepts: [{ scheme: 'exact', network: 'base', maxAmountRequired: '1000000', resource: `${ORIGIN}/api/check_before_buy`, payTo: '0x' + '11'.repeat(20), asset: '0x' + '22'.repeat(20) }] }
  const v2 = { x402Version: 2, error: offer.error, resource: { url: offer.accepts[0].resource }, accepts: [{ scheme: 'exact', network: 'eip155:8453', amount: '1000000' }] }
  const header = Buffer.from(JSON.stringify(v2), 'utf8').toString('base64')
  const { server, seen } = serverWith({ '/api/check_before_buy': json(402, offer, { 'payment-required': header }) })
  const r = await call(server, 'check_before_buy', { chain: 'base', token: 'TSLA', usd: 50 })
  const sc = r.result && r.result.structuredContent
  check('a paid tool gives the 402 information as its error result: the site\'s x402 offer whole, its v2 header decoded, code payment_required', r.id === 7 && r.result && r.result.isError === true && sc.code === 'payment_required' && sc.action === 'buy_pass' && sc.http_status === 402 && JSON.stringify(sc.x402) === JSON.stringify(offer) && JSON.stringify(sc.payment_required) === JSON.stringify(v2) && r.result.content[0].text.startsWith(offer.error), JSON.stringify(r).slice(0, 400))
  check('...saying this server cannot pay it, and to pay the offer\'s own resource directly, which buys a pass covering this machine', r.result.content[0].text.includes('cannot pay this offer') && r.result.content[0].text.includes(`repeat this call at ${offer.accepts[0].resource} yourself`) && r.result.content[0].text.includes('buys a pass') && r.result.content[0].text.includes('not this call alone') && sc.pay_at === offer.accepts[0].resource && sc.error === r.result.content[0].text, r.result.content[0].text)
  const elsewhere = serverWith({ '/api/check_before_buy': json(402, { ...offer, accepts: [{ ...offer.accepts[0], resource: 'https://pay.example.com/x' }] }) })
  const er = await call(elsewhere.server, 'check_before_buy', { chain: 'base', token: 'TSLA', usd: 50 })
  check('...an offer naming an address off the site is never repeated as where to pay: the site\'s pass route instead', er.result.structuredContent.pay_at === PASS_URL && !er.result.content[0].text.includes('call at https://pay.example.com') && er.result.content[0].text.includes('pay nothing from it'), er.result.content[0].text)
  check('...after one POST of the call\'s own arguments, and no payment sent', seen.length === 1 && seen[0].init.method === 'POST' && JSON.parse(seen[0].init.body).usd === 50 && !Object.keys(seen[0].init.headers).some((h) => /payment/i.test(h)))
  const viaMcp = serverWith({ '/mcp': json(402, offer, { 'payment-required': header }) })
  const m = await call(viaMcp.server, 'compare_venues', { symbol: 'TSLA' })
  check('...and the same from the public API\'s MCP route', m.result && m.result.isError && m.result.structuredContent.code === 'payment_required' && JSON.stringify(m.result.structuredContent.x402) === JSON.stringify(offer))
  const busy = serverWith({ '/api/status': json(429, { error: 'too many requests, try again in a minute' }, { 'retry-after': '45' }) })
  const t = await call(busy.server, 'get_data_freshness', {})
  check('a free-tier refusal (429) is passed on with the site\'s own message and its wait, as the tool\'s error result', t.result && t.result.isError && t.result.content[0].text.startsWith('too many requests, try again in a minute') && t.result.structuredContent.code === 'rate_limited' && t.result.structuredContent.retry_after_s === 45, JSON.stringify(t).slice(0, 300))
  const busyMcp = serverWith({ '/mcp': json(429, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'your pass is active: it allows 600 units a minute; slow down a little' } }, { 'retry-after': '5' }) })
  const u = await call(busyMcp.server, 'list_largest_gaps', {})
  const noWait = serverWith({ '/api/status': json(429, { error: 'too many requests, try again in a minute' }) })
  const nw = await call(noWait.server, 'get_data_freshness', {})
  check('...a wait the site did not give is not made up', nw.result && nw.result.isError && !('retry_after_s' in nw.result.structuredContent), JSON.stringify(nw.result.structuredContent))
  check('...and the MCP route\'s own refusal with its message, under our id', u.id === 7 && u.result && u.result.isError && u.result.content[0].text.startsWith('your pass is active: it allows 600 units a minute; slow down a little') && u.result.structuredContent.retry_after_s === 5, JSON.stringify(u))
}

// ── 6. An answer that does not come: said as none, asked once ─────────────────────────────────────────────────────────
{
  let asked = 0
  const fetchImpl = (url, init) => { asked++; return new Promise((resolve, reject) => { if (!init.signal) setTimeout(() => resolve(json(503, {})), 3000); else init.signal.addEventListener('abort', () => reject(init.signal.reason)) }) }
  const server = createStdioServer({ client: createClient({ fetchImpl, timeoutMs: 50 }) })
  // AbortSignal.timeout's timer does not hold the process open (a real request's socket does): this one stands in.
  const hold = setTimeout(() => {}, 10000)
  const t0 = Date.now()
  const r = await call(server, 'get_data_freshness', {})
  const took = Date.now() - t0
  clearTimeout(hold)
  check('a request that does not answer in time is no answer, said so, and asked once', r.result && r.result.isError && r.result.structuredContent.code === 'unavailable' && took < 1500 && asked === 1, `${took} ms: ` + JSON.stringify(r).slice(0, 300))
  const s2 = createStdioServer({ client: createClient({ fetchImpl: async () => { asked++; throw new TypeError('fetch failed') } }) })
  const v = await call(s2, 'list_recent_impostors', { chain: 'base' })
  check('...and a site that cannot be reached is an error result, not a crash', v.result && v.result.isError === true && asked === 2, JSON.stringify(v).slice(0, 300))
}

// ── 7. A batch's rows are matched to the addresses asked ────────────────────────────────────────────────────────────────
{
  const L = '0x' + 'c1'.repeat(20), F = '0x' + 'ab'.repeat(20)
  const row = (a, listed) => ({ address: a, listed, symbol: listed ? 'NVDAc' : null, issuer: 'coinbase', impostor: null, coverage_verdict: 'definite', co_registries_unavailable: [] })
  const ask = `/api/verify?chain=base&addresses=${encodeURIComponent([F, L].join(','))}`
  for (const [what, rows] of [['in another order', [row(L, true), row(F, false)]], ['one short', [row(F, false)]], ['for another address', [row(F, false), row('0x' + '33'.repeat(20), true)]]]) {
    const { server } = serverWith({ [ask]: json(200, { chain: 'base', count: rows.length, results: rows, list_proof: null }) })
    const r = await call(server, 'verify_stock_tokens', { chain: 'base', addresses: [F, L] })
    check(`a batch answer whose rows do not match the addresses asked (${what}) is no answer for the batch, never a verdict moved onto a neighbour`, r.result && r.result.isError === true && r.result.structuredContent.code === 'unavailable', JSON.stringify(r).slice(0, 300))
  }
  const { server } = serverWith({ [ask]: json(200, { chain: 'base', count: 2, results: [row('0x' + 'AB'.repeat(20), false), row('0x' + 'C1'.repeat(20), true)], list_proof: null }) })
  const r = await call(server, 'verify_stock_tokens', { chain: 'base', addresses: [F, L] })
  check('...and rows that match, in any letter case, give each address its own verdict', r.result && !r.result.isError && r.result.structuredContent.results[0].listed === false && r.result.structuredContent.results[1].listed === true, JSON.stringify(r).slice(0, 300))
}

// ── 8. verify_anchor computes the manifest's hash here, from the published files ─────────────────────────────────────
{
  const day = '2026-12-17'
  const manifest = Buffer.from(JSON.stringify({ day, files: [] }))
  const digest = sha(manifest)
  const CLAIM = 'f'.repeat(64)
  const proof = `manifest-${day}.json.alice-btc-calendar-opentimestamps-org.ots`
  const index = { note: 'x', days: [{ day: '2026-12-01', manifest: 'anchors/manifest-2026-12-01.json', proofs: [] }, { day, manifest: `anchors/manifest-${day}.json`, proofs: [`anchors/${proof}`], mirror: `anchors/mirror-${day}.json`, btc_check: null }] }
  // The mirror claims other bytes: the answer's hash must be the one recomputed here, and the mirror dropped.
  const { server, seen } = serverWith({ '/anchors/': json(200, index), [`/anchors/manifest-${day}.json`]: new Response(manifest), [`/anchors/mirror-${day}.json`]: json(200, { sha256: CLAIM, mirrors: [{ chain: 'base', tx: '0x' + '33'.repeat(32), sha256: CLAIM, status: 'confirmed', witnessed_by: ['a'] }] }), [`/anchors/${proof}`]: json(404, { error: 'not found' }) })
  const r = await call(server, 'verify_anchor', {})
  const sc = r.result && r.result.structuredContent
  check('verify_anchor recomputes the manifest\'s SHA-256 here, from the files the site publishes', sc && !r.result.isError && sc.sha256 === digest && sc.manifest_url === `${ORIGIN}/anchors/manifest-${day}.json`, JSON.stringify(r).slice(0, 400))
  check('...and its hash is the one recomputed here, not the mirror\'s claim, which is dropped', sc && sc.sha256 === digest && Array.isArray(sc.mirrors) && sc.mirrors.length === 0 && sc.mirror_mismatch === true && !r.result.content[0].text.includes(CLAIM))
  check('...a bare call is about the newest day, whatever order the index lists them in', sc && sc.day === day && sc.days[0] === day, sc && sc.days && sc.days.join())
  check('...and a file the index names that could not be read is said, never quietly dropped', sc && Array.isArray(sc.unread) && sc.unread.includes(proof) && /could not be read/.test(sc.computed_here), JSON.stringify(sc).slice(0, 400))
  check('...reading only the index and that day\'s files', seen.every((s) => s.path === '/anchors/' || s.path.includes(day)))
  // The newest day in the index has no manifest yet: a bare call is about the newest ANCHORED day.
  const later = { ...index, days: [{ day: '2026-12-18', manifest: null, proofs: [] }, ...index.days] }
  const lt = serverWith({ '/anchors/': json(200, later), [`/anchors/manifest-${day}.json`]: new Response(manifest), [`/anchors/mirror-${day}.json`]: json(200, { sha256: digest, mirrors: [] }), [`/anchors/${proof}`]: json(404, { error: 'not found' }) })
  const lr = await call(lt.server, 'verify_anchor', {})
  check('...a day the index names with no manifest is passed over: the bare call is about the newest anchored day', lr.result && !lr.result.isError && lr.result.structuredContent.day === day && !lr.result.structuredContent.days.includes('2026-12-18'), JSON.stringify(lr.result).slice(0, 300))
  const gone = serverWith({ '/anchors/': json(200, index), [`/anchors/manifest-${day}.json`]: json(404, { error: 'not found' }), [`/anchors/mirror-${day}.json`]: json(200, { sha256: digest, mirrors: [] }), [`/anchors/${proof}`]: json(404, { error: 'not found' }) })
  const gr = await call(gone.server, 'verify_anchor', { day })
  // The index names the day's manifest under another name (here the day before's file): flagged, never its hash, never "no anchor".
  const odd = { ...index, days: index.days.map((d) => d.day === day ? { ...d, manifest: 'anchors/manifest-2026-01-01.json' } : d) }
  const ot = serverWith({ '/anchors/': json(200, odd), '/anchors/manifest-2026-01-01.json': new Response(manifest), [`/anchors/manifest-${day}.json`]: new Response(manifest) })
  const or = await call(ot.server, 'verify_anchor', {})
  check('...a day whose manifest the index names otherwise is still the newest day, and is refused by name, with no hash', or.result && or.result.isError === true && or.result.structuredContent.code === 'unavailable' && or.result.content[0].text.includes('under another name than manifest-' + day + '.json') && !JSON.stringify(or.result).includes(digest) && ot.seen.every((x) => x.path === '/anchors/'), JSON.stringify(or.result).slice(0, 300))
  check('...and a day whose manifest cannot be read gets no hash at all', gr.result && gr.result.isError === true && gr.result.content[0].text === `the manifest of ${day} could not be read; no hash is given for that day` && !JSON.stringify(gr.result).includes(digest), JSON.stringify(gr.result).slice(0, 300))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
