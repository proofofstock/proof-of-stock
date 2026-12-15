// apps/mcp-pay-order.test.mjs: /mcp past the free minute counts a request before it reads the body, and takes a payment
// only for a request it will answer (pentest, 14.12, and the outside reviews of the fix, 15.12).
//
// The same checks run in apps/stocks-web.test.mjs with the real pass module, which is a host file: a checkout or the
// public copy without it skipped them there, and the lock on this order (tests/locks/mcp-shape-before-pay) then stayed
// green with the code broken. Here the module is a stand-in that counts the payments it is asked to take, so the order
// is checked everywhere. What the stand-in cannot show (a settlement on chain) stays in stocks-web.test.mjs.
//
// Run: node apps/mcp-pay-order.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import crypto from 'node:crypto'
import { createStocksWeb, paymentFormOk, PAY_HEADER_MAX } from './stocks-web.mjs'
import { COINBASE_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const NOW = Date.parse('2026-12-15T12:00:00Z')
const X = '0x' + 'aa'.repeat(20)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-pay-order-'))
const roots = { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }
for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
const fetchImpl = async (url) => {
  if (String(url).startsWith(COINBASE_URL)) return { ok: true, status: 200, json: async () => ({ tokens: [{ contract_address: X, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-15T11:00:00Z', total_supply: '5' }] }) }
  return { ok: false, status: 503, json: async () => ({}) }
}
// The stand-in: a header that decodes to a payment is taken (a pass of 10 minutes follows) and counted.
const taken = []
const passes = new Map()
const x402Module = () => ({
  enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass', settlesV2: 'self',
  pausedUntil: () => 0, passUntil: (k) => passes.get(k) || 0, passActive: (k) => NOW < (passes.get(k) || 0), passRateOf: () => 600,
  accepts: ({ resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
  // As the real module does, a header that does not decode to a payment is refused, 402, and nothing is taken.
  purchase: async (header, k) => {
    let p = null
    try { p = JSON.parse(Buffer.from(String(header), 'base64').toString('utf8')) } catch (_) {}
    if (!p || typeof p !== 'object' || p.x402Version !== 1) return { ok: false, status: 402, error: 'not a payment' }
    taken.push(header); passes.set(k, NOW + 600e3); return { ok: true, header: 'receipt' }
  },
})
// A header in the form of a payment: base64 of one JSON object. Each is its own, as each signed payment is.
const payment = () => Buffer.from(JSON.stringify({ x402Version: 1, scheme: 'exact', network: 'base', payload: { nonce: crypto.randomBytes(16).toString('hex') } })).toString('base64')

const app = createStocksWeb({ listLocks: false, listingHold: { enabled: false }, roots, now: () => NOW, fetchImpl, log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module })
const { port: pp } = await app.start(0, '127.0.0.1')
const hit = (p, opts = {}) => fetch(`http://127.0.0.1:${pp}${p}`, opts)
const spend = async (ip) => { for (let i = 0; i < 61; i++) await hit('/stocks/api/find?chain=base&q=nvda', { headers: ip }) }
// Headers and part of a body, then a wait: only an answer that comes without the rest proves the body was not read.
const partial = (headers) => new Promise((resolve) => {
  const rq = http.request({ host: '127.0.0.1', port: pp, path: '/stocks/mcp', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': '1000', ...headers } }, (r) => { r.resume(); resolve(r.statusCode); rq.destroy() })
  rq.on('error', () => {})
  rq.write('{"jsonrpc":"2.0",')
  setTimeout(() => { resolve('no answer without the body'); rq.destroy() }, 3000)
})

try {
  console.log('a malformed request with a payment, past the free minute')
  {
    const ip = { 'x-real-ip': '203.0.113.49' }
    await spend(ip)
    const mcpPost = (body, extra = {}) => hit('/stocks/mcp', { method: 'POST', headers: { ...ip, 'content-type': 'application/json', 'x-payment': payment(), ...extra }, body })
    const good = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    const before = taken.length
    const bad = [
      ['a body that is not JSON', await mcpPost('{not json')],
      ['a batch', await mcpPost(JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'tools/list' }]))],
      ['not JSON-RPC 2.0', await mcpPost(JSON.stringify({ id: 1, method: 'tools/list' }))],
      ['an id with no method', await mcpPost(JSON.stringify({ jsonrpc: '2.0', id: 1 }))],
      ['text/plain', await mcpPost(good, { 'content-type': 'text/plain' })],
      ['an unknown MCP-Protocol-Version', await mcpPost(good, { 'mcp-protocol-version': '1999-01-01' })],
      ['a body past the cap', await mcpPost(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', pad: 'x'.repeat(20_000) }))],
    ]
    check('/mcp: a malformed request with a payment, over the free minute, is refused as malformed and settles nothing', bad.every(([, r]) => [400, 413, 415].includes(r.status) && !r.headers.get('x-payment-response')) && taken.length === before, bad.map(([w, r]) => w + ':' + r.status).join(', ') + ' taken ' + (taken.length - before))
    // The positive control: the same kind of payment on a well-formed request is taken, once.
    const paid = await mcpPost(good)
    check('...while the same payment on a well-formed request goes to the chain', taken.length === before + 1 && paid.status === 200, paid.status + ' taken ' + (taken.length - before))
  }

  console.log('metered before the body')
  {
    // Malformed requests in the minute cost a unit each, and a client past its minute is answered without its body read.
    const ip = { 'x-real-ip': '203.0.113.50' }
    const codes = []
    for (let i = 0; i < 60; i++) codes.push((await hit('/stocks/mcp', { method: 'POST', headers: { ...ip, 'content-type': 'application/json' }, body: '{not json' })).status)
    const early = await partial(ip)
    check('/mcp: malformed requests count against the minute, and the next one is refused before its body is read', codes.every((c) => c === 400) && early === 402, codes.filter((c) => c !== 400).join(',') + ' then ' + early)
  }

  console.log('a payment header that is no payment')
  {
    const ip = { 'x-real-ip': '203.0.113.51' }
    await spend(ip)
    const before = taken.length
    const [junk, huge, list] = await Promise.all([partial({ ...ip, 'x-payment': 'not a payment at all' }), partial({ ...ip, 'x-payment': 'e' + 'A'.repeat(9000) }), partial({ ...ip, 'x-payment': Buffer.from('[1,2]').toString('base64') })])
    check('/mcp: past the minute, a payment header that is no payment is refused before the body is read', [junk, huge, list].every((s) => s === 402) && taken.length === before, [junk, huge, list].join(',') + ' taken ' + (taken.length - before))
    // ...and one in the form of a payment is held for the body: the request is not answered before the body comes.
    check('...while one in the form of a payment waits for the body', await partial({ ...ip, 'x-payment': payment() }) === 'no answer without the body')
    check('paymentFormOk: base64 or base64url of one JSON object, within the cap', paymentFormOk(Buffer.from('{"a":1}').toString('base64')) && paymentFormOk(Buffer.from('{"a":"??>"}').toString('base64url')) &&
      !paymentFormOk('') && !paymentFormOk('not a payment') && !paymentFormOk(Buffer.from('[1]').toString('base64')) && !paymentFormOk(Buffer.from('null').toString('base64')) &&
      !paymentFormOk(Buffer.from(JSON.stringify({ p: 'x'.repeat(PAY_HEADER_MAX) })).toString('base64')))
  }

  console.log('a tool call refused whatever happens')
  {
    // An unknown tool, arguments the schema refuses, a private key: answered before a held payment is taken.
    const ip = { 'x-real-ip': '203.0.113.52' }
    await spend(ip)
    const call = (name, args) => hit('/stocks/mcp', { method: 'POST', headers: { ...ip, 'content-type': 'application/json', 'x-payment': payment() }, body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } }) })
    const before = taken.length
    const refused = [
      ['an unknown tool', await call('no_such_tool', {})],
      ['arguments the schema refuses', await call('verify_stock_tokens', { chain: 'nowhere', addresses: 'x' })],
      ['a private key in the arguments', await call('simulate_buy', { chain: 'base', token: '0x' + '1'.repeat(40), usd: 25, wallet: '0x' + 'ab'.repeat(32) })],
    ]
    const bodies = await Promise.all(refused.map(async ([w, r]) => [w, r.status, await r.json()]))
    check('/mcp: past the minute with a payment, a refused tool call is answered with its error and settles nothing', bodies.every(([, s, b]) => s === 200 && b.error && b.error.code === -32602 && b.id === 7) && taken.length === before && refused.every(([, r]) => !r.headers.get('x-payment-response')), JSON.stringify(bodies.map(([w, s, b]) => [w, s, b.error && b.error.message])) + ' taken ' + (taken.length - before))
  }

  console.log('one parse a request')
  {
    // The body was parsed by the shape check, the units, the handler's own shape check and the handler. A marker in the
    // id finds this request's parses among everything else's.
    const marker = 'one-parse-' + crypto.randomBytes(6).toString('hex')
    const realParse = JSON.parse
    let parses = 0
    JSON.parse = function (text, ...rest) { if (typeof text === 'string' && text.includes(marker)) parses++; return realParse.call(this, text, ...rest) }
    let r
    try { r = await hit('/stocks/mcp', { method: 'POST', headers: { 'x-real-ip': '203.0.113.53', 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: marker, method: 'tools/call', params: { name: 'verify_stock_tokens', arguments: { chain: 'base', addresses: [X] } } }) }) } finally { JSON.parse = realParse }
    check('/mcp: the body is parsed once, and the call is answered', r.status === 200 && parses === 1, `${r.status} parses ${parses}`)
  }
} catch (e) {
  failed++; const l = '  FAIL ' + (e && e.stack || e); failures.push(l); console.log(l)
} finally {
  await app.stop()
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
