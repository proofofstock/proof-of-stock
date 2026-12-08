// scripts/stocks/passport.test.mjs: the passport CLI gives the site's own passport and nothing of its own (security
// audit, 08.12); the census counts resemblances and prints no token.
//
// Run: node scripts/stocks/passport.test.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { passportFor, siteOrigin } from './passport.mjs'
import { census } from './impostor-census.mjs'
import { COINBASE_URL } from '../../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  failures.push(line); console.log(line)
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-passport-'))
const A = '0x' + 'aa'.repeat(20), B = '0x' + 'bb'.repeat(20), X = '0x' + 'ee'.repeat(20), Y = '0x' + 'ff'.repeat(20), Z = '0x' + '12'.repeat(20)
const NOW = Date.parse('2026-11-08T14:00:00Z')
const fetchImpl = async (url) => {
  if (String(url).startsWith(COINBASE_URL)) return { ok: true, status: 200, json: async () => ({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US1', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-11-06T21:00:00Z', total_supply: '5' }] }) }
  return { ok: false, status: 404, json: async () => ({}) }
}
const write = (rel, rows) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n') }
const peg = (addr, iso, premium) => ({ token_address: addr, observed_at: iso, multiplier: 1, multiplier_pending: null, paused: [], reference: { kind: 'nav_total_return', price_usd: 180, updated_at: '2026-11-06T21:00:00Z', age_s: 1, halted: null }, pools: { seen: 1, eligible: 1, capped: false, top: [] }, dex_price_usd: 180, dex_pool: '0xp', premium, premium_refused: null })

write('stock-peg/stock-peg-2026-11-08.jsonl', [peg(A, '2026-11-08T13:45:00Z', 0.02), peg(B, '2026-11-08T13:45:00Z', 0.5)])
write('stock-peg/stock-peg-2026-11-01.jsonl', [peg(A, '2026-11-01T13:45:00Z', 0.9)])
write('stock-peg/stock-peg-runs-2026-11-08.jsonl', [{ run_id: 'r' }])
write('static/token-static-2026-11-07.jsonl', [{ token_address: X, symbol: 'NVDAc', name: 'NVIDIA' }, { token_address: Y, symbol: 'NVDA', name: 'nvda meme' }, { token_address: Z, symbol: 'PEPE', name: 'Pepe' }, { token_address: A, symbol: 'NVDAc', name: 'NVIDIA' }])
write('static/token-static-2026-11-08.jsonl', [{ token_address: X, symbol: 'NVDAc', name: 'NVIDIA xStock' }])

console.log('passport')
{
  const asked = []
  const site = (status, json) => async (url) => { asked.push(String(url)); return { status, json: async () => json } }
  const p = await passportFor({ chain: 'base', address: A.toUpperCase().replace('0X', '0x'), hours: 24, origin: 'https://site.test', fetchImpl: site(200, { in_registry: true, address: A }) })
  check("the passport is the site's own /api/passport answer, asked by the lowercase address", p.in_registry === true && asked[0] === `https://site.test/api/passport?chain=base&address=${A}&hours=24`, asked[0])
  let msg = null
  try { await passportFor({ chain: 'base', address: A, origin: 'https://site.test', fetchImpl: site(503, { error: 'no verdict: the issuer list names this address, but the chain does not back it' }) }) } catch (e) { msg = e.message }
  check('a refusal of the site is an error in its words, never a passport of ours', /^no passport \(503\): no verdict/.test(msg || ''), msg)
  let threw = false
  try { await passportFor({ chain: 'base', address: 'nvda', fetchImpl: site(200, {}) }) } catch (_) { threw = true }
  check('a malformed address is refused before anything is asked', threw && asked.length === 2)
  check('the site is STP_ORIGIN, else the public one, without a trailing slash', siteOrigin({ STP_ORIGIN: 'http://127.0.0.1:8080/stocks/' }) === 'http://127.0.0.1:8080/stocks' && siteOrigin({}) === 'https://proofofstock.com')
}

console.log('census')
{
  const c = await census({ chain: 'base', tokenDataset: tmp, fetchImpl })
  check('counts tokens by resemblance kind', c.resembling.registry_symbol === 1 && c.resembling.ticker === 1 && c.resembling.issuer_name_suffix === 0, JSON.stringify(c.resembling))
  check('a registry token in the dataset is counted apart', c.registry_tokens_in_dataset === 1 && c.tokens_with_identity === 4)
  check('the output names tickers, never a non-registry address', !JSON.stringify(c).includes(X) && !JSON.stringify(c).includes(Y))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
