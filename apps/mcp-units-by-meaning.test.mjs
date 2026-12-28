// @ts-check
// apps/mcp-units-by-meaning.test.mjs: an MCP call costs its published units however its arguments are written: under any
// name the server takes for a field (apps/mcp-forgiving.mjs ALIASES), with a chain, a dollar amount or a list in another
// spelling. Through the site: a caller with one unit less than the price is stopped by the limit, one with the price is
// not. Synthetic fixtures only, no network.
//
// Run: node apps/mcp-units-by-meaning.test.mjs
import path from 'node:path'
import { tempDir } from '../scripts/lib/test-tmp.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'
import { ALIASES } from './mcp-forgiving.mjs'
import { batchUnits, createStocksWeb, FREE_PER_MINUTE, PASSPORT_UNITS, SIMULATE_UNITS, SIMULATE_WALLET_UNITS } from './stocks-web.mjs'
import { SCAN_UNITS } from './stocks-wallet-scan.mjs'
import { COINBASE_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const check = (/** @type {string} */ label, /** @type {unknown} */ cond, /** @type {unknown} */ detail = '') => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + String(detail).slice(0, 600) : '')
  console.log(line); stopAtExpect(line)
}
const hex = (/** @type {number} */ n) => '0x' + n.toString(16).padStart(40, '0')
const LISTED = '0xb200000000000000000000' + 'ab'.repeat(9), WALLET = hex(0x77)
const FIFTY = Array.from({ length: 50 }, (_, i) => hex(i + 0x5000))

const tmp = tempDir('mcp-units-by-meaning-')
const clock = Date.parse('2026-11-20T12:00:00Z')
const fetchImpl = async (/** @type {unknown} */ url) => String(url).startsWith(COINBASE_URL)
  ? new Response(JSON.stringify({ tokens: [{ contract_address: LISTED, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-11-19T21:00:00Z', total_supply: '5' }] }))
  : new Response('{}', { status: 503 })
// Passes are sold here, so a caller past its minute is told so with a 402.
const x402Module = () => ({
  enabled: true, wallet: hex(2), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass', settlesV2: 'self',
  pausedUntil: () => 0, passUntil: () => 0, passActive: () => false, passRateOf: () => 600,
  accepts: (/** @type {any} */ { resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
  purchase: async () => ({ ok: false, status: 402, error: 'none' }),
})
const app = createStocksWeb(/** @type {any} */ ({ listLocks: false, listingHold: { enabled: false }, roots: { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }, now: () => clock, fetchImpl, log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, coIssuers: { enabled: false }, x402Module, signals: { dir: null } }))
const { port } = /** @type {import('node:net').AddressInfo} */ (await app.start(0, '127.0.0.1'))
let ips = 0, lastIp = '', lastText = ''
/** The HTTP status of a tool call by a caller with `left` units of its free minute. @type {(left: number, name: string, args: unknown) => Promise<number>} */
const call = async (left, name, args) => {
  const ip = `198.18.${20 + Math.floor(ips / 250)}.${(ips++ % 250) + 1}`
  lastIp = ip
  if (left < FREE_PER_MINUTE) app.limiter.limited(ip, FREE_PER_MINUTE - left)
  const r = await fetch(`http://127.0.0.1:${port}/stocks/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': ip }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
  lastText = await r.text()
  return r.status
}
/** @type {(what: string, name: string, args: unknown, units: number) => Promise<void>} */
const costs = async (what, name, args, units) => {
  const short = await call(units - 1, name, args), enough = await call(units, name, args)
  check(`${what}: ${units}`, short === 402 && enough === 200, `with ${units - 1} left ${short}, with ${units} left ${enough}`)
}

try {
  // Each tool with the arguments its schema names, and what that call costs.
  /** @type {Record<string, [Record<string, unknown>, number]>} */
  const CALLS = {
    check_before_buy: [{ chain: 'base', token: LISTED, usd: 100 }, SIMULATE_UNITS],
    simulate_buy: [{ chain: 'base', token: LISTED, usd: 100 }, SIMULATE_UNITS],
    get_stock_passport: [{ chain: 'base', address: LISTED }, PASSPORT_UNITS],
    get_address_on_date: [{ chain: 'base', address: LISTED, date: '2026-11-14' }, 1],
    verify_stock_tokens: [{ chain: 'base', addresses: FIFTY }, 5],
    find_stock_token: [{ query: 'nvidia' }, 1],
    scan_wallet: [{ chain: 'base', wallet: WALLET }, SCAN_UNITS],
    compare_venues: [{ symbol: 'NVDA' }, 1],
  }
  check('every tool with other names for its fields is in the table', Object.keys(ALIASES).every((t) => Object.hasOwn(CALLS, t)), Object.keys(ALIASES).join(' '))
  for (const [tool, names] of Object.entries(ALIASES)) {
    const [args, units] = CALLS[tool]
    console.log(tool)
    await costs(`${tool}, as its schema names it`, tool, args, units)
    for (const [alias, field] of Object.entries(names)) {
      // A field the call above leaves out: the wallet, which has a price of its own, and a passport's ticker.
      const more = field === 'wallet' && !Object.hasOwn(args, 'wallet') ? { wallet: WALLET } : field === 'ticker' ? { ticker: 'NVDAc' } : {}
      const { [field]: value, ...rest } = /** @type {Record<string, unknown>} */ ({ ...args, ...more })
      if (field === 'ticker') delete rest.address
      await costs(`${tool}, ${field} sent as ${alias}`, tool, { ...rest, [alias]: value }, Object.hasOwn(more, 'wallet') ? SIMULATE_WALLET_UNITS : units)
    }
  }

  console.log('a value in another spelling')
  for (const tool of ['check_before_buy', 'simulate_buy']) {
    await costs(`${tool}, usd as text`, tool, { chain: 'base', token: LISTED, usd: '100' }, SIMULATE_UNITS)
    await costs(`${tool}, chain "Base"`, tool, { chain: 'Base', token: LISTED, usd: 100 }, SIMULATE_UNITS)
    await costs(`${tool}, network 8453`, tool, { network: 8453, token: LISTED, usd: 100 }, SIMULATE_UNITS)
    await costs(`${tool}, an empty wallet`, tool, { chain: 'base', token: LISTED, usd: 100, wallet: '' }, SIMULATE_UNITS)
  }
  await costs('verify_stock_tokens, fifty addresses in one string', 'verify_stock_tokens', { chain: 'base', addresses: FIFTY.join(', ') }, 5)
  await costs('verify_stock_tokens, fifty addresses in one string, as tokens', 'verify_stock_tokens', { chain: 'base', tokens: FIFTY.join(' ') }, 5)
  await costs('scan_wallet, chain "Base"', 'scan_wallet', { chain: 'Base', wallet: WALLET }, SCAN_UNITS)

  console.log('a call that does not run')
  await costs('simulate_buy, two names for one field: refused, at one unit', 'simulate_buy', { chain: 'base', token: LISTED, address: LISTED, usd: 100 }, 1)
  // Refused for its arguments, and counted on the free minute by what they read as.
  for (const [what, name, args, units] of /** @type {Array<[string, string, unknown, number]>} */ ([
    ['scan_wallet, an unknown argument', 'scan_wallet', { chain: 'base', wallet: WALLET, zzz: 1 }, SCAN_UNITS],
    ['verify_stock_tokens, fifty addresses and a bad chain', 'verify_stock_tokens', { chain: 'nope', addresses: FIFTY }, 5],
  ])) {
    const status = await call(FREE_PER_MINUTE, name, args), ip = lastIp, text = lastText
    const left = !app.limiter.limited(ip, FREE_PER_MINUTE - units), more = !app.limiter.limited(ip, 1)
    check(`${what}: refused, at ${units}`, status === 200 && Boolean(JSON.parse(text).error) && left && !more, `${status} ${text}, the rest left ${left}, more left ${more}`)
  }
  check('arguments that cannot be read cost one unit', batchUnits({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'simulate_buy', arguments: { chain: 'base' } } }, { argumentsOf: () => { throw new Error('x') } }) === 1)
} finally { await app.stop() }

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
