// scripts/outreach/impostor-digest-contract.test.mjs: the weekly digest reads /api/impostors as the site serves it.
//
// 22.12: the route had answered new_last_7_days per chain for a while, the digest still read only window_days === 7 and
// in_window (the public window is 14 days), and an issue printed "n/a" for the week. Each side had its own tests, with
// its own idea of the other. This one serves the real route (apps/stocks-web.mjs) from a synthetic list and hands its
// answer to digestOf: a rename on either side turns it red.
//
// Synthetic fixtures only. Run: node scripts/outreach/impostor-digest-contract.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from '../../apps/stocks-web.mjs'
import { digestOf, CHAINS } from './impostor-digest.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const NOW = Date.parse('2026-12-17T14:00:00Z')
const iso = (msAgo) => new Date(NOW - msAgo).toISOString()
const DAY = 86400e3
const A = (k) => '0x' + k.repeat(40)
// Base: three look-alikes, two first seen within 7 days, one 10 days ago (inside the 14-day window, outside the week).
// Robinhood Chain: one, first seen 3 days ago.
const lists = {
  base: [['a1', 1 * DAY], ['b2', 5 * DAY], ['c3', 10 * DAY]],
  rh: [['d4', 3 * DAY]],
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'digest-contract-'))
for (const [dir, chain] of [['base', 'base'], ['rh', 'robinhood']]) {
  fs.mkdirSync(path.join(root, dir, 'stock-peg'), { recursive: true })
  const items = lists[dir].map(([k, ago]) => ({ address: A(k[0]), symbol: 'NVDAc', name: 'NVIDIA', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: A('e'), first_seen_at: iso(ago) }))
  fs.writeFileSync(path.join(root, dir, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: iso(2 * 3600e3), chain, listed: items.length, counts: { total: items.length }, items }))
}
// The issuers' lists, read fresh (a look-alike list is given only beside a fresh issuer list): one share each.
const R = '0x' + 'f'.repeat(40)
const fetchImpl = async (url) => {
  const u = String(url)
  const ok = (body) => ({ ok: true, status: 200, json: async () => body })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: A('e'), symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: iso(2 * 3600e3), total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla  Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}
const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: path.join(root, 'base'), robinhood: path.join(root, 'rh') }, fetchImpl, now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false } })
const { port } = await app.start(0, '127.0.0.1')
try {
  const r = await fetch(`http://127.0.0.1:${port}/stocks/api/impostors`)
  const api = await r.json()
  check('the route answers 200 with every chain the digest expects', r.status === 200 && CHAINS.every((c) => api.chains && api.chains[c] && !api.chains[c].error), JSON.stringify(Object.keys(api.chains || {})))
  // The fields the digest reads, by name, as the route writes them.
  for (const c of CHAINS) {
    const x = api.chains[c] || {}
    check(`${c}: generated_at, listed and new_last_7_days are there, with the types the digest reads`, typeof x.generated_at === 'string' && typeof x.listed === 'number' && typeof x.new_last_7_days === 'number', JSON.stringify({ g: x.generated_at, l: x.listed, w: x.new_last_7_days }))
  }
  const d = digestOf(api, [], NOW, { builtAt: NOW })
  check('the digest reads every chain', d.read.length === CHAINS.length && d.unread.length === 0, JSON.stringify(d.unread))
  check('the week is a number, never "n/a": the look-alikes first seen in the last 7 days, over both chains', d.week === 3, String(d.week))
  check('the list is the sum of the chains', d.listed === 4, String(d.listed))
  check('...and a look-alike older than 7 days but inside the public window is not in the week', d.week < d.listed)
} finally {
  await app.stop?.()
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
// The exit code, not process.exit: on Windows an exit called while the server's last sockets close aborts in libuv.
if (failed) { for (const f of failures) console.log(f); process.exitCode = 1 }
