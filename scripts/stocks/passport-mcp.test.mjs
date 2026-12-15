// scripts/stocks/passport-mcp.test.mjs: the MCP server answers initialize, lists its three tools, calls them, keeps
// stdout to JSON-RPC lines only, and answers bad input as the HTTP server does (-32602 for a bad tool or argument); a tool
// that fails while running is a result with isError. Every tool call is the site's own answer (security audit, 08.12):
// with the list locks on, an issuer record the chain does not back gets no verdict here either.
//
// Run: node scripts/stocks/passport-mcp.test.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { handle, serve, TOOLS, PROTOCOL_VERSION } from './passport-mcp.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../../evm/core/stocks/registries.mjs'
import { createStocksWeb } from '../../apps/stocks-web.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  failures.push(line); console.log(line)
}
// No issuer prefix: the list locks hold it (issuer_prefix_mismatch). The audit's case: this came back in_registry true.
const A = '0x' + 'aa'.repeat(20)
const R = '0x' + 'cc'.repeat(20)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'passport-mcp-'))
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
let empty = false
const fetchImpl = async (url) => {
  const u = String(url), ok = (body) => ({ ok: true, status: 200, json: async () => body })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: empty ? [] : [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-11-08T13:00:00Z', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla • Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}
const now = () => Date.parse('2026-11-08T14:00:00Z')
const site = async (o) => { const app = createStocksWeb({ listingHold: { enabled: false }, roots, fetchImpl, now, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, agentTestDir: path.join(tmp, 'at'), ...o }); const { port } = await app.start(0, '127.0.0.1'); return { app, origin: `http://127.0.0.1:${port}/stocks` } }
// Without the locks, to see the tools answer at all; with them (the production default), to see they decide nothing.
const open = await site({ listLocks: false })
const locked = await site({})
const opts = { origin: open.origin }
const body = (r) => r.result.structuredContent ?? JSON.parse(r.result.content[0].text)

console.log('protocol')
{
  const init = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 't', version: '0' } } }, opts)
  check('initialize names the protocol and offers tools', init.result.protocolVersion === PROTOCOL_VERSION && init.result.capabilities.tools && init.result.serverInfo.name === 'proof-of-stock-stdio')
  check('the initialized notification gets no reply', (await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, opts)) === null)
  const list = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, opts)
  check('three tools, each with an input schema', list.result.tools.length === 3 && list.result.tools.every((t) => t.inputSchema && t.inputSchema.type === 'object'))
  check('every tool points the model at the one canonical disclaimer', TOOLS.every((t) => /not advice: https:\/\/proofofstock.com\/docs\/legal\.md/.test(t.description)))
  const unknown = await handle({ jsonrpc: '2.0', id: 3, method: 'resources/list' }, opts)
  check('an unknown method is -32601', unknown.error && unknown.error.code === -32601)
  check('a malformed request is -32600', (await handle({ id: 4 }, opts)).error.code === -32600)
  // The same answers as the HTTP server (audit 12.11).
  check('an id of null is -32600', (await handle({ jsonrpc: '2.0', id: null, method: 'ping' }, opts))?.error?.code === -32600)
  check('a client\'s response gets no reply', (await handle({ jsonrpc: '2.0', id: 9, result: {} }, opts)) === null)
  check('a notification never runs a tool and gets no reply', (await handle({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'list_stock_tokens', arguments: { chain: 'base' } } }, opts)) === null)
  const v = async (asked) => (await handle({ jsonrpc: '2.0', id: 5, method: 'initialize', params: { protocolVersion: asked, capabilities: {}, clientInfo: { name: 't', version: '0' } } }, opts)).result.protocolVersion
  check('the protocol version is negotiated: a supported one is echoed, another gets ours', (await v('2024-11-05')) === '2024-11-05' && (await v('1999-01-01')) === PROTOCOL_VERSION)
}

console.log('tools')
{
  const find = await handle({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'find_stock_token', arguments: { chain: 'base', query: 'nvda' } } }, opts)
  check('find by bare ticker returns the official address', JSON.stringify(body(find)).includes(A), JSON.stringify(find).slice(0, 200))
  const list = body(await handle({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'list_stock_tokens', arguments: { chain: 'base' } } }, opts))
  check('the registry list is the site\'s', list.count === 1, JSON.stringify(list).slice(0, 200))
  const pass = body(await handle({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'get_stock_passport', arguments: { chain: 'base', address: A } } }, opts))
  check('the passport tool returns the site\'s passport', pass.in_registry === true && pass.not_trading_signal === true, JSON.stringify(pass).slice(0, 200))
  const bad = await handle({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'get_stock_passport', arguments: { chain: 'solana', address: A } } }, opts)
  check('a bad chain is -32602, as on the HTTP server', bad.error?.code === -32602 && !bad.result, JSON.stringify(bad))
  const nope = await handle({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'buy_stock', arguments: { chain: 'base' } } }, opts)
  check('there is no trading tool to call: an unknown tool is -32602', nope.error?.code === -32602 && !nope.result)
  const longName = 'x'.repeat(500)
  const echoed = (r) => ((r.error?.message || '').match(/x+/) || [''])[0].length
  const echoes = [
    await handle({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: longName } }, opts),
    await handle({ jsonrpc: '2.0', id: 13, method: longName }, opts),
  ].map(echoed)
  check('an error repeats at most 64 characters of the tool or method name the caller sent', echoes.every((n) => n > 0 && n <= 64), echoes.join(','))
  // The schemas it advertises are the ones it holds callers to (audit 12.11: hours 99999 ran).
  const call = (args, name = 'get_stock_passport') => handle({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name, arguments: args } }, opts)
  check('hours past the advertised maximum is -32602', (await call({ chain: 'base', address: A, hours: 99999 })).error?.code === -32602)
  check('an argument the schema does not name is -32602', (await call({ chain: 'base', address: A, buy: true })).error?.code === -32602)
  check('a query that is not a string is -32602', (await call({ chain: 'base', query: 123 }, 'find_stock_token')).error?.code === -32602)
  check('arguments that are not an object are -32602', (await handle({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'list_stock_tokens', arguments: ['base'] } }, opts)).error?.code === -32602)
  check('a __proto__ argument is refused, not merged', (await call(JSON.parse('{"chain":"base","__proto__":{"x":1}}'), 'list_stock_tokens')).error?.code === -32602)
}

console.log('stdio')
{
  const input = new PassThrough(), output = new PassThrough()
  const lines = []
  output.on('data', (d) => lines.push(...String(d).split('\n').filter(Boolean)))
  serve({ input, output, opts })
  input.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n')
  input.write('not json\n')
  input.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  await new Promise((r) => setTimeout(r, 200))
  check('stdout carries one JSON-RPC line per request, nothing for a notification', lines.length === 2 && lines.every((l) => JSON.parse(l).jsonrpc === '2.0'), String(lines.length))
  check('a line that is not JSON gets a parse error', lines.some((l) => JSON.parse(l).error?.code === -32700))
  input.end()
}

console.log('the site decides, not this server (security audit, 08.12)')
{
  const lopts = { origin: locked.origin }
  const p = await handle({ jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name: 'get_stock_passport', arguments: { chain: 'base', address: A } } }, lopts)
  check('an issuer record with no issuer prefix: no verdict, never in_registry true', p.result?.isError === true && !JSON.stringify(p).includes('"in_registry":true') && /no verdict|chain does not back/.test(p.result.content[0].text), JSON.stringify(p).slice(0, 240))
  const l = body(await handle({ jsonrpc: '2.0', id: 21, method: 'tools/call', params: { name: 'list_stock_tokens', arguments: { chain: 'base' } } }, lopts))
  check('...and the registry list is the trusted one, without it', !JSON.stringify(l.tokens || []).includes(A), JSON.stringify(l).slice(0, 200))
  empty = true
  await open.app.refreshAll()
  const e = await handle({ jsonrpc: '2.0', id: 22, method: 'tools/call', params: { name: 'get_stock_passport', arguments: { chain: 'base', address: A } } }, opts)
  check('an empty answer from the issuer is a failed read, never "not in the registry"', !JSON.stringify(e).includes('"in_registry":false') && JSON.stringify(e).includes('"in_registry":true'), JSON.stringify(e).slice(0, 240))
  empty = false
  const gone = await handle({ jsonrpc: '2.0', id: 23, method: 'tools/call', params: { name: 'get_stock_passport', arguments: { chain: 'base', address: A } } }, { origin: 'http://127.0.0.1:9/stocks' })
  check('a site that cannot be reached is an error result, never an answer of its own', gone.result?.isError === true && /could not be reached/.test(gone.result.content[0].text), JSON.stringify(gone).slice(0, 200))
}

await open.app.stop(); await locked.app.stop()
fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
