// apps/verdict-cache.test.mjs: every answer that says "listed" or "look-alike" is cached no longer than /verify's own
// answer (a minute), and not at all while the list it was decided against is the last good copy of a failed read.
// Security audit, 08.12 (A2, zA2): the badge said "Issuer-listed" for up to five minutes in a shared cache after the
// issuer took the token off, and a badge, the token list or /api/impostors decided from a failed read was cached too.
//
// Run: node apps/verdict-cache.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'
import { TOKEN_LIST_PATH } from './stocks-tokenlist.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

const LISTED = '0xb200000000000000000000' + 'ab'.repeat(9)
const R = '0x' + 'cc'.repeat(20)
const IMP = '0x' + '44'.repeat(20)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'verdict-cache-'))
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const [c, items] of [['base', [{ address: IMP, symbol: 'NVDAc', name: 'x', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: LISTED, first_seen_at: '2026-11-26T00:00:00Z' }]], ['robinhood', []]]) {
  fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true })
  fs.writeFileSync(path.join(roots[c], 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-11-27T06:00:00Z', chain: c, counts: {}, items }))
}
// The token list carries only tokens whose decimals the pool book knows.
fs.writeFileSync(path.join(roots.base, 'stock-peg', 'pool-book.json'), JSON.stringify({ pools: {}, decimals: { [LISTED]: 8 } }))
fs.writeFileSync(path.join(roots.robinhood, 'stock-peg', 'pool-book.json'), JSON.stringify({ pools: {}, decimals: { [R]: 18 } }))
let down = false
const ok = (body) => ({ ok: true, status: 200, json: async () => body })
const fetchImpl = async (url) => {
  const u = String(url)
  if (down && u.startsWith(COINBASE_URL)) throw new Error('down')
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: LISTED, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-11-27T10:00:00Z', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla • Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}
let t = Date.parse('2026-11-27T12:00:00Z')
const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, coIssuers: { enabled: false }, roots, fetchImpl, now: () => t, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at') })
const { port } = await app.start(0, '127.0.0.1')
const get = (p) => fetch(`http://127.0.0.1:${port}/stocks${p}`)
const cc = (r) => r.headers.get('cache-control')

try {
  console.log('lists read: a minute, as /verify')
  const v = await get(`/verify?chain=base&address=${LISTED}`)
  check('/verify, the yardstick: a listed answer for a minute', v.status === 200 && cc(v) === 'public, max-age=60', cc(v))
  const b = await get(`/badge.svg?chain=base&address=${LISTED}`)
  // The badge keeps /verify's minute but is private (owner, 16.12): the CDN would cache a public .svg and stretch its time.
  check('a "listed" badge is cached no longer than /verify\'s answer', b.status === 200 && (await b.text()).includes('Issuer-listed') && cc(b) === 'private, max-age=60', cc(b))
  const bi = await get(`/badge.svg?chain=base&address=${IMP}`)
  check('...and a look-alike\'s badge the same', bi.status === 200 && cc(bi) === 'private, max-age=60', cc(bi))
  const tl = await get(TOKEN_LIST_PATH)
  check('the token list is cached no longer than /verify\'s answer', tl.status === 200 && cc(tl) === 'public, max-age=60', cc(tl))
  const dl = await get('/denylist.json')
  check('the denylist is cached no longer than /verify\'s answer', dl.status === 200 && cc(dl) === 'public, max-age=60', cc(dl))
  const ai = await get('/api/impostors?chain=base')
  check('/api/impostors is cached no longer than /verify\'s answer', ai.status === 200 && cc(ai) === 'public, max-age=60', cc(ai))

  console.log('a read failed, the last good list still in its window: never stored')
  down = true; t += 6 * 60e3
  await app.refreshAll()
  const v2 = await get(`/verify?chain=base&address=${LISTED}`)
  check('/verify, the yardstick: a stale list_proof, not stored', v2.status === 200 && (await v2.json()).list_proof?.stale === true && cc(v2) === 'no-store', cc(v2))
  const b2 = await get(`/badge.svg?chain=base&address=${LISTED}`)
  check('a badge decided from the last good copy of a failed read is not stored', b2.status === 200 && cc(b2) === 'no-store', cc(b2))
  const tl2 = await get(TOKEN_LIST_PATH)
  check('the token list built from the last good copy of a failed read is not stored', tl2.status === 200 && cc(tl2) === 'no-store', cc(tl2))

  console.log('a list past its window: no list, nothing stored')
  t += 20 * 60e3
  await app.refreshAll()
  const ai3 = await get('/api/impostors?chain=base')
  const aj3 = await ai3.json()
  check('/api/impostors with a chain it could not check: that chain\'s error, not stored', Boolean(aj3.chains?.base?.error) && cc(ai3) === 'no-store', `${cc(ai3)} ${JSON.stringify(aj3).slice(0, 120)}`)
  // Every chain asked at once, one of them not checked: a 200 with that chain's error, and still not stored.
  const ai4 = await get('/api/impostors')
  const aj4 = await ai4.json()
  check('/api/impostors for every chain, one not checked: that chain\'s error, not stored', Boolean(aj4.chains?.base?.error) && cc(ai4) === 'no-store', `${cc(ai4)} ${JSON.stringify(aj4).slice(0, 120)}`)
  const b3 = await get(`/badge.svg?chain=base&address=${LISTED}`)
  check('a badge with no list to decide from is not stored', b3.status === 200 && cc(b3) === 'no-store', cc(b3))
} finally {
  await app.stop()
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
