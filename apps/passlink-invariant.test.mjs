// apps/passlink-invariant.test.mjs: across every answer about ONE address, every link to our own token page or API names
// exactly the chain and the address that were asked (a ticker-only or other-address link opens another token than the one
// checked; integrator report, 10.12). One invariant, not one case per route: a new route or link is held to it by being
// added to ROUTES. Only the field page_by_ticker (the readable page, by name, for people) is exempt.
// Listed and unlisted token, on both chains. Synthetic fixtures only.
//
// Run: node apps/passlink-invariant.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { CO_READERS } from './stocks-co-issuers.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'
import { tempDir } from '../scripts/lib/test-tmp.mjs' // removed on exit, red or green (scripts/run-tests.mjs fails a leftover)

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const BASE_L = '0x' + 'ab'.repeat(20), RH_L = '0x' + 'cd'.repeat(20), OUT = '0x' + 'ee'.repeat(20)
const ORIGIN = 'https://proofofstock.com'
const EXEMPT_KEYS = new Set(['page_by_ticker'])
const fetchImpl = async (url) => {
  const u = String(url), ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: BASE_L, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-01T11:00:00Z', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'EXA', tokenName: 'Example', isin: 'US0000000001', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: RH_L }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' }
}
const tmp = tempDir('passlink-inv-')
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const c of Object.keys(roots)) fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true })
const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, coIssuers: { readers: { ondo: CO_READERS.ondo } }, roots, fetchImpl, now: () => Date.parse('2026-12-01T12:00:00Z'), log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at') })
const { port } = await app.start(0, '127.0.0.1')
const base = `http://127.0.0.1:${port}/stocks`
// One client address per request: the rate limit (10 units for a simulation) must not turn later answers into refusals.
let n = 0
const ip = () => ({ 'x-real-ip': `198.51.100.${(n++ % 250) + 1}`, 'x-forwarded-for': `203.0.113.${Math.floor(n / 250) + 1}` })
const get = async (p) => (await fetch(base + p, { headers: ip() })).json()
const mcp = async (name, args) => (await (await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...ip() }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result

// Every string in the answer, except under an exempt key; an MCP text block that is the JSON again is walked as JSON.
const strings = (v, out = []) => {
  if (typeof v === 'string') {
    try { const j = JSON.parse(v); if (j && typeof j === 'object') return strings(j, out) } catch { /* plain text */ }
    out.push(v)
  } else if (Array.isArray(v)) v.forEach((x) => strings(x, out))
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!EXEMPT_KEYS.has(k)) strings(x, out)
  return out
}
const TOKEN_PATH = /^\/(api\/(passport|simulate|check_before_buy|verify)|verify|badge\.svg|token\/.*)?$/
/** Our links that name a token page or API: [{ url, ok }], ok when chain and address are exactly the asked ones. */
const ourLinks = (answer, chain, address) => {
  const found = []
  for (const s of strings(answer)) for (const m of s.match(/https?:\/\/[^\s"'<>\\)]+/g) || []) {
    let u; try { u = new URL(m.replace(/[.,;]+$/, '')) } catch { continue }
    if (u.origin !== ORIGIN || !TOKEN_PATH.test(u.pathname.replace(/\/$/, '') || '/')) continue
    if (u.pathname === '/' && !u.search) continue // the front page itself names no token
    const q = u.searchParams, a = (q.get('address') || q.get('token') || '').toLowerCase()
    found.push({ url: m, ok: q.get('chain') === chain && a === address })
  }
  return found
}

const ROUTES = {
  'verify': (c, a) => get(`/verify?chain=${c}&address=${a}`),
  'verify receipt=1': (c, a) => get(`/verify?chain=${c}&address=${a}&receipt=1`),
  'verify batch': (c, a) => get(`/verify?chain=${c}&addresses=${a}`),
  'api/passport': (c, a) => get(`/api/passport?chain=${c}&address=${a}`),
  'api/simulate': (c, a) => get(`/api/simulate?chain=${c}&token=${a}&usd=25`),
  'check_before_buy': (c, a) => get(`/api/check_before_buy?chain=${c}&token=${a}&usd=25`),
  'MCP verify_stock_tokens': (c, a) => mcp('verify_stock_tokens', { chain: c, addresses: [a] }),
  'MCP stock_passport': (c, a) => mcp('stock_passport', { chain: c, address: a }),
  'MCP get_stock_passport': (c, a) => mcp('get_stock_passport', { chain: c, address: a }),
  'MCP simulate_buy': (c, a) => mcp('simulate_buy', { chain: c, token: a, usd: 25 }),
  'MCP check_before_buy': (c, a) => mcp('check_before_buy', { chain: c, token: a, usd: 25 }),
}
// A route that must carry at least one such link (a vacuous pass would hide a route that lost its link).
const MUST_LINK = new Set(['verify', 'verify receipt=1', 'verify batch', 'check_before_buy', 'MCP verify_stock_tokens', 'MCP simulate_buy', 'MCP check_before_buy'])
const CASES = [['base', BASE_L, 'listed'], ['base', OUT, 'unlisted'], ['robinhood', RH_L, 'listed'], ['robinhood', OUT, 'unlisted']]

for (const [name, call] of Object.entries(ROUTES)) {
  console.log(name)
  for (const [chain, address, kind] of CASES) {
    const links = ourLinks(await call(chain, address), chain, address)
    const bad = links.filter((l) => !l.ok).map((l) => l.url)
    check(`invariant: ${name}, ${kind} on ${chain}: every token link carries exactly the asked chain and address`, bad.length === 0 && (!MUST_LINK.has(name) || links.length > 0), bad.length ? bad.join(' ') : `${links.length} link(s)`)
  }
}
await app.stop()
console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
