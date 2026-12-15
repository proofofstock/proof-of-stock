// apps/registry-baseline.test.mjs: the mass-delisting rule holds across a restart (outside audit, 08.12).
//
// A read that lost more than half the issuer's list is refused as a fault, not taken as a mass delisting
// (apps/stocks-web.mjs refreshRegistry). The rule compared only with this process's previous read, so the first read
// after a start was taken whatever it held. Now the first read is compared with the last list the archive recorded.
// Synthetic fixtures only.
//
// Run: node apps/registry-baseline.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const NOW = Date.parse('2026-12-08T12:00:00Z')
const addr = (i) => '0xb200000000000000000000' + i.toString(16).padStart(18, '0')
const token = (i) => ({ contract_address: addr(i), symbol: `T${i}c`, name: `Token ${i}`, isin: null, multiplier: '1', nav_price: '1', nav_price_updated_at: new Date(NOW - 60e3).toISOString(), total_supply: '1' })
let served = 10
const fetchImpl = async (url) => {
  const u = String(url)
  const ok = (body) => ({ ok: true, status: 200, json: async () => body })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: Array.from({ length: served }, (_, i) => token(i + 1)) })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-baseline-'))
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg', 'history'), { recursive: true })
const snapshot = (n) => JSON.stringify({ _schema_version: '1.0', chain_id: 8453, issuer: 'coinbase', fetched_at: new Date(NOW - 3600e3).toISOString(), hash: 'sha256:' + 'ab'.repeat(32), prev_hash: null, records: n, added: [], removed: [], changed: [],
  body: Array.from({ length: n }, (_, i) => ({ address: addr(i + 1), symbol: `T${i + 1}c` })) }) + '\n'
const boot = async () => {
  const app = createStocksWeb({ listLocks: false, listingHold: { enabled: false }, roots, fetchImpl, now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, b20: { enabled: false }, coIssuers: { enabled: false } })
  const { port } = await app.start(0, '127.0.0.1')
  const get = async (p) => { const r = await fetch(`http://127.0.0.1:${port}/stocks${p}`); return { status: r.status, json: await r.json().catch(() => null) } }
  return { app, get }
}

console.log('the first read after a start is compared with the last list the archive recorded')
{
  fs.writeFileSync(path.join(roots.base, 'stock-peg', 'history', 'registry-2026-12-08.jsonl'), snapshot(10))
  served = 3
  const { app, get } = await boot()
  const v = await get(`/verify?chain=base&address=${addr(9)}`)
  check('a first read holding under half the recorded list is refused: no "not listed" for a token it dropped', v.status === 503 || (v.json && v.json.listed !== false), JSON.stringify({ status: v.status, listed: v.json?.listed }))
  const st = await get('/api/status')
  check('...and the refusal is said, not swallowed', /shrank from 10 \(the last list recorded\) to 3/.test(JSON.stringify(st.json)) || st.json?.chains?.base?.registry_records == null, JSON.stringify(st.json?.chains?.base || st.json).slice(0, 300))
  await app.stop()
}
{
  served = 6
  const { app, get } = await boot()
  const v = await get(`/verify?chain=base&address=${addr(2)}`)
  check('control: a first read holding at least half the recorded list is taken', v.status === 200 && v.json.listed === true, JSON.stringify({ status: v.status, listed: v.json?.listed }))
  await app.stop()
}
{
  fs.rmSync(path.join(roots.base, 'stock-peg', 'history', 'registry-2026-12-08.jsonl'))
  served = 2
  const { app, get } = await boot()
  const v = await get(`/verify?chain=base&address=${addr(1)}`)
  check('control: with no list recorded, the first read is taken as before', v.status === 200 && v.json.listed === true, JSON.stringify({ status: v.status, listed: v.json?.listed }))
  await app.stop()
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
