// apps/bnb-chain-off.test.mjs: with STP_CHAIN_BSC unset, or set to anything but "1", BNB Chain does not exist here: no enum,
// no document, no page names it, nothing about it is read, and a request that names it is answered byte for byte as one
// that names a chain nobody has heard of. The switch on is apps/bnb-chain-verify.test.mjs. Synthetic fixtures only.
//
// Run: node apps/bnb-chain-off.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { tempDir } from '../scripts/lib/test-tmp.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'

// A value that is not the switch: it must count as unset (evm/core/stocks/chains.test.mjs tries the others).
process.env.STP_CHAIN_BSC = 'true'
const { createStocksWeb } = await import('./stocks-web.mjs')
const { toolsFor } = await import('./stocks-mcp-http.mjs')
const { COINBASE_URL } = await import('../evm/core/stocks/registries.mjs')
const { CAPABILITIES, CHAIN_IDS, chainsFor, verifyOnlyChains } = await import('../evm/core/stocks/chains.mjs')
const { normAddress } = await import('../evm/core/stocks/address.mjs')

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + String(detail).slice(0, 400) : '')
  console.log(line); stopAtExpect(line)
}
const NOW = Date.parse('2026-12-01T12:00:00Z')
const A = '0x' + 'aa'.repeat(20)
// The name in any form a reader or an agent would see: the id as a word, or the chain's name.
const NAMED = /\bbsc\b|\bBNB\b|BinanceSmartChain/i
const STRANGER = 'zzz' // as long as `bsc`, so even a length in an answer would be the same

console.log('the table')
check('the chains and every capability are the two chains served today', CHAIN_IDS.join() === 'base,robinhood' && CAPABILITIES.every((c) => chainsFor(c).join() === 'base,robinhood') && verifyOnlyChains().length === 0)
check('an address of the chain has no form here', normAddress('bsc', A) === null)

const tmp = tempDir('bnb-chain-off-')
const roots = { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }
for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
const read = []
const fetchImpl = async (url) => {
  read.push(new URL(String(url)).host)
  if (String(url).startsWith(COINBASE_URL)) return new Response(JSON.stringify({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-01T11:00:00Z', total_supply: '5' }] }))
  return new Response('{}', { status: 503 })
}
const x402Module = () => ({
  enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 120, description: 'a pass', settlesV2: 'self',
  pausedUntil: () => 0, passUntil: () => 0, passActive: () => false, passRateOf: () => 120,
  accepts: ({ resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
  purchase: async () => ({ ok: true, header: 'r' }),
})
const app = createStocksWeb({ listLocks: false, roots, now: () => NOW, fetchImpl, log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module })
const { port } = await app.start(0, '127.0.0.1')
const site = `http://127.0.0.1:${port}/stocks`
let ips = 0
const ask = async (p, init = {}) => {
  const r = await fetch(site + p, { ...init, headers: { 'x-real-ip': `198.18.8.${(ips++ % 250) + 1}`, ...init.headers } })
  // The two that say when and how long, and nothing of the answer.
  const h = [...r.headers].filter(([k]) => k !== 'date' && k !== 'server-timing').map(([k, v]) => `${k}: ${v}`).join('\n')
  return { status: r.status, h, t: await r.text() }
}
const post = (p, body) => ask(p, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify(body) })

try {
  await app.refreshAll()
  await app.verifyOnlyRefresh()

  console.log('nothing names it')
  for (const p of ['/', '/now', '/docs/', '/api', '/pricing', '/status', '/scan', '/widget', '/security', '/impostors', '/history', '/llms.txt', '/llms-full.txt', '/openapi.json', '/server.json', '/.well-known/mcp.json', '/api/status', '/sitemap.xml', '/robots.txt', '/verify']) {
    const r = await ask(p)
    check(`${p} does not name the chain`, r.status < 500 && !NAMED.test(r.t), `${r.status} ${(r.t.match(new RegExp(`.{60}(?:${NAMED.source}).{60}`, 'i')) || [''])[0]}`)
  }
  const tools = (await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).t
  check('no MCP tool names it, in its enum or its words', tools.includes('verify_stock_tokens') && !NAMED.test(tools))
  const enums = toolsFor(72).map((t) => t.inputSchema.properties?.chain?.enum).filter(Boolean).map((e) => e.join())
  check('every chain enum is exactly what it was', enums.length >= 8 && enums.every((e) => e === 'base,robinhood' || e === 'base,robinhood,both'), enums.join(' '))
  const st = JSON.parse((await ask('/api/status')).t)
  check('/api/status holds the two chains and nothing else', Object.keys(st).join() === 'base,robinhood', Object.keys(st).join())
  const own = await ask('/api/status/verify-only'), none = await ask('/api/status/no-such-one')
  check('its state route is a path like any we do not have', own.status === 404 && own.t.replaceAll('verify-only', '') === none.t.replaceAll('no-such-one', '') && own.h === none.h, own.status + ' ' + own.t.slice(0, 200))
  check('nothing about it is read: not the xStocks list, not a node of the chain', !read.some((h) => /backed|bsc|bnb|binance/i.test(h)) && read.length > 0, [...new Set(read)].join())

  console.log('a request that names it is one for an unknown chain')
  const same = async (what, f) => {
    const [x, y] = [await f('bsc'), await f(STRANGER)]
    check(`${what}: byte for byte`, x.status === y.status && x.t === y.t && x.h === y.h && !NAMED.test(x.t), `${x.status} ${x.t.slice(0, 160)} | ${y.status} ${y.t.slice(0, 160)}`)
    return x
  }
  const v = await same('GET /api/verify', (c) => ask(`/api/verify?chain=${c}&address=${A}`))
  check('...a 400 in the words of today', v.status === 400 && JSON.parse(v.t).error === 'chain must be one of base, robinhood', v.t)
  for (const p of [`/verify?chain=@&address=${A}`, `/api/verify?chain=@&addresses=${A}`, `/api/verify?chain=@&address=${A}&signed=1`, `/api/verify?chain=@&address=${A}&receipt=1`, `/badge.svg?chain=@&address=${A}`, `/api/passport?chain=@&address=${A}`, '/api/passport?chain=@&ticker=NVDA', '/api/find?chain=@&q=NVDA', '/api/overview?chain=@', '/api/impostors?chain=@',
    '/api/history/cases?chain=@', '/api/history/registry?chain=@', '/api/history/pools?chain=@', `/api/archive/at?chain=@&address=${A}&date=2026-11-01`, `/api/simulate?chain=@&token=${A}&usd=25`, `/api/check_before_buy?chain=@&token=${A}&usd=25`, '/api/signals?chain=@', `/token?chain=@&address=${A}`]) await same('GET ' + p.replace('@', '<chain>').replace(A, '0x…'), (c) => ask(p.replace('@', c)))
  for (const [name, args] of [['verify_stock_tokens', { addresses: [A] }], ['find_stock_token', { query: 'NVDA' }], ['get_stock_passport', { address: A }], ['simulate_buy', { token: A, usd: 25 }], ['check_before_buy', { token: A, usd: 25 }], ['list_recent_impostors', {}], ['list_largest_gaps', {}], ['scan_wallet', { wallet: A }], ['get_address_on_date', { address: A, date: '2026-11-01' }]]) {
    await same('MCP ' + name, (c) => post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { chain: c, ...args } } }))
  }
} finally { await app.stop() }

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
