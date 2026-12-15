// apps/passlink.test.mjs: every answer about a specific address links to its passport BY THAT ADDRESS, listed or not.
// A ticker link (?base=NVDAc) resolves by name, so it can open another token than the one checked (an integrator's
// report, 10.12). The ticker page stays for people, as the separate field page_by_ticker. Synthetic fixtures only.
//
// Run: node apps/passlink.test.mjs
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
const LISTED = '0x' + 'ab'.repeat(20), OUTSIDE = '0x' + 'ee'.repeat(20), RH = '0x' + 'cd'.repeat(20)
const ORIGIN = 'https://proofofstock.com'
const clock = Date.parse('2026-12-01T12:00:00Z')
const fetchImpl = async (url) => {
  const u = String(url), ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: LISTED, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-01T11:00:00Z', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'EXA', tokenName: 'Example', isin: 'US0000000001', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: RH }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' }
}
const tmp = tempDir('passlink-')
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const c of ['base', 'robinhood']) fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true })
const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, coIssuers: { readers: { ondo: CO_READERS.ondo } }, roots, fetchImpl, now: () => clock, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at') })
const { port } = await app.start(0, '127.0.0.1')
const base = `http://127.0.0.1:${port}/stocks`
const get = async (p) => { const r = await fetch(base + p); return r.json() }
const mcp = async (name, args) => (await (await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result
const bound = (chain, address) => `${ORIGIN}/?chain=${chain}&address=${address}`
// No ticker form (?base=SYM, ?robinhood=SYM) may appear anywhere in an answer's JSON except under page_by_ticker.
const tickerForm = (o) => { const c = JSON.parse(JSON.stringify(o ?? null)); if (c && typeof c === 'object') delete c.page_by_ticker; return /[?&](base|robinhood)=[A-Za-z]/.test(JSON.stringify(c)) }

console.log('/verify by address')
{
  const v = await get(`/verify?chain=base&address=${LISTED}`)
  check('a listed token: passport is by address', v.listed === true && v.passport === bound('base', LISTED), v.passport)
  check('...the ticker page is a separate field', v.page_by_ticker === `${ORIGIN}/?base=NVDAc`, v.page_by_ticker)
  const u = await get(`/verify?chain=base&address=${OUTSIDE}`)
  check('an unlisted token: passport is by address, no ticker page', u.listed === false && u.passport === bound('base', OUTSIDE) && !('page_by_ticker' in u), u.passport)
  const r = await get(`/verify?chain=robinhood&address=${RH}`)
  check('a listed Robinhood token: passport is by address', r.listed === true && r.passport === bound('robinhood', RH) && r.page_by_ticker === `${ORIGIN}/?robinhood=EXA`, r.passport)
}
console.log('/verify batch')
{
  const b = await get(`/verify?chain=base&addresses=${LISTED},${OUTSIDE}`)
  check('every result links by its own address', b.results.length === 2 && b.results.every((x) => x.passport === bound('base', x.address)) && b.results.some((x) => x.listed), JSON.stringify(b.results.map((x) => x.passport)))
}
console.log('MCP')
{
  const m = await mcp('verify_stock_tokens', { chain: 'base', addresses: [LISTED, OUTSIDE] })
  const rs = m.structuredContent.results
  check('verify_stock_tokens: passport is by address for a listed and an unlisted token', rs.length === 2 && rs.every((x) => x.passport === bound('base', x.address)) && rs.some((x) => x.listed), JSON.stringify(rs.map((x) => x.passport)))
  const p = await mcp('get_stock_passport', { chain: 'base', address: LISTED })
  check('get_stock_passport: no ticker link anywhere, and a passport link, if any, is by address', !tickerForm(p.structuredContent) && (p.structuredContent.passport == null || p.structuredContent.passport === bound('base', LISTED)) && !/[?&]base=NVDAc/.test(p.content[0].text), p.content[0].text.slice(0, 120))
}
console.log('/api/passport')
{
  const p = await get(`/api/passport?chain=base&address=${LISTED}`)
  check('the passport API: in the registry, no ticker link, a passport link if any by address', p.in_registry === true && !tickerForm(p) && (p.passport == null || p.passport === bound('base', LISTED)))
}
console.log('check_before_buy')
{
  const k = await get(`/api/check_before_buy?chain=base&token=${LISTED}&usd=25`)
  check('check_before_buy links: no ticker form', !tickerForm(k.links ?? k), JSON.stringify(k.links ?? {}).slice(0, 160))
}
await app.stop()
console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
