// @ts-check
// apps/issuers-own-web.test.mjs: no answer of the site calls the issuer's own token a look-alike (29.12). The shape
// production had: a contract Robinhood's factory made, named the issuer's way, on no list, still in impostors.json (an
// hourly run from before the fix) and with an open case. Beside it one an issuer's list named before, and a copy that is
// not from the factory, which every answer still accuses. Synthetic addresses only.
//
// Run: node apps/issuers-own-web.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { tempDir } from '../scripts/lib/test-tmp.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { MIRRORS } from '../scripts/stocks/issuer-mirror.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; process.exitCode = 1; console.log('  FAIL ' + label + (detail === undefined ? '' : ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail) || '').slice(0, 500)))
}
const T0 = Date.parse('2026-11-08T14:00:00Z'), iso = (/** @type {number} */ t) => new Date(t).toISOString()
let now = T0
const LISTED = '0x' + 'c1'.repeat(20), MADE = '0x' + 'c2'.repeat(20), COPY = '0x' + 'c4'.repeat(20)
const BASE = '0xb200000000000000000000' + '3972930000000000a1'
const fetchImpl = async (/** @type {string | URL} */ url) => {
  const u = String(url), ok = (/** @type {unknown} */ body) => ({ ok: true, status: 200, json: async () => body })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: BASE, symbol: 'EXAc', name: 'Example Corp', multiplier: '1', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'EXM', tokenName: 'Example Machines  Robinhood Token', isin: 'US0000000002', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: LISTED }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}
const ondo = async () => [{ issuer: 'ondo', chain_id: 4663, address: '0x' + '77'.repeat(20), symbol: 'OTHon', name: 'Other Corp', isin: null, underlying_symbol: 'OTH', multiplier: null, multiplier_pending: null, multiplier_pending_at: null, supplied: true, supply_known: false, paused: [], reference: null }]
const tmp = tempDir('issuers-own-web-'), roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg', 'history'), { recursive: true })
const file = (/** @type {'base' | 'robinhood'} */ c, /** @type {string} */ f) => path.join(roots[c], 'stock-peg', f)
const mirror = (/** @type {'base' | 'robinhood'} */ c, /** @type {string[]} */ tokens, from = 0) => ({ schema: 2, chain: c, issuer: MIRRORS[c].issuer, factory: MIRRORS[c].factory, topic0: MIRRORS[c].topic0, from_block: MIRRORS[c].from_block, scanned_to: from + 900, last_error: null, updated_at: iso(T0 - 60e3),
  last_ok: { at: iso(T0 - 60e3), started_at: iso(T0 - 120e3), target_block: from + 900, target_block_time: iso(T0 - 1800e3) }, reconcile: { at: null, finished_at: iso(T0 - 864e5) }, tokens: tokens.map((address) => ({ address, block: from + 10, block_hash: '0x' + 'cd'.repeat(32), tx: '0x' + 'ab'.repeat(32), log_index: 1 })) })
fs.writeFileSync(file('base', 'mirror.json'), JSON.stringify(mirror('base', [BASE], MIRRORS.base.from_block)))
fs.writeFileSync(file('robinhood', 'mirror.json'), JSON.stringify(mirror('robinhood', [LISTED, MADE])))
const item = (/** @type {string} */ address) => ({ address, symbol: 'EXQ', name: 'Example Q Robinhood Token', kind: 'issuer_name_suffix', ticker: null, registry_symbol: null, registry_address: null, first_seen_at: iso(T0 - 864e5) })
fs.writeFileSync(file('robinhood', 'impostors.json'), JSON.stringify({ generated_at: iso(T0 - 1800e3), chain: 'robinhood', counts: {}, listed: 2, note: '', truncated: false, items: [MADE, COPY].map(item) }))
fs.writeFileSync(file('robinhood', 'stock-names.json'), JSON.stringify({ names: Object.fromEntries([MADE, COPY].map((a) => [a, ['EXQ', 'Example Q Robinhood Token']])) }))
fs.writeFileSync(file('base', 'impostors.json'), JSON.stringify({ generated_at: iso(T0 - 1800e3), chain: 'base', counts: {}, listed: 0, note: '', truncated: false, items: [] }))
fs.writeFileSync(file('robinhood', 'history/cases-2026-11-07.jsonl'), [MADE, COPY].map((a) => JSON.stringify({ _schema_version: '1.0', chain_id: 4663, event: 'opened', at: iso(T0 - 864e5), source: 'observed', rule_version: 'impostor-strong-v5', ...item(a), flagged_at: iso(T0 - 864e5) })).join('\n') + '\n')
const snapshot = (/** @type {string} */ at, /** @type {string[]} */ addresses) => JSON.stringify({ _schema_version: '1.0', chain_id: 4663, issuer: 'robinhood', fetched_at: at, hash: 'sha256:' + 'cd'.repeat(32), prev_hash: null, records: addresses.length, added: addresses, removed: [], changed: [], body: addresses.map((address) => ({ address, symbol: 'EXM', name: 'Example', isin: null, multiplier: 1, supplied: true, paused: [] })) })
fs.writeFileSync(file('robinhood', 'history/registry-2026-11-01.jsonl'), snapshot('2026-11-01T00:00:00Z', [LISTED]) + '\n' + snapshot('2026-11-02T00:00:00Z', [LISTED]) + '\n')

async function boot () {
  const app = createStocksWeb(/** @type {any} */ ({ listingHold: { enabled: false }, roots, fetchImpl, now: () => now, log: () => {}, analytics: { enabled: false }, exam: { url: null }, b20: { enabled: false }, coIssuers: { readers: { ondo } } }))
  const { port } = /** @type {any} */ (await app.start(0, '127.0.0.1'))
  await new Promise((r) => setTimeout(r, 60)) // the co-issuer read is not awaited by start()
  const get = async (/** @type {string} */ p) => { const r = await fetch(`http://127.0.0.1:${port}/stocks${p}`); const text = await r.text(); let json = null; try { json = JSON.parse(text) } catch { /* a page */ } return { status: r.status, text, json } }
  const mcp = async (/** @type {string} */ name, /** @type {object} */ args) => {
    const r = await fetch(`http://127.0.0.1:${port}/stocks/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
    const j = /** @type {any} */ (await r.json())
    return { text: String(j.result?.content?.[0]?.text), sc: j.result?.structuredContent }
  }
  return { app, get, mcp }
}
const ACCUSED = /look-alike|imitat|copies|impostor/i
try {
  const s = await boot()
  for (const [what, a, words] of /** @type {Array<[string, string, RegExp]>} */ ([['made by the factory', MADE, /issuer's own factory made this contract/]])) {
    console.log(what)
    const v = (await s.get(`/api/verify?chain=robinhood&address=${a}`)).json
    check(`${what}: /api/verify says not_listed and no impostor`, v.listed === false && v.impostor === null && v.code === 'not_listed', { code: v.code, impostor: v.impostor })
    check(`${what}: ...and says whose it is`, words.test(v.coverage_note) && v.coverage_verdict === 'definite', v.coverage_note)
    check(`${what}: ...and its case is no open case`, v.case?.status === 'issuers_own' && /not a look-alike/.test(v.case.withheld_note), v.case)
    const p = (await s.get(`/api/passport?chain=robinhood&address=${a}`)).json
    check(`${what}: the passport neither resembles nor is on the look-alike list`, p.resembles === null && p.impostor_listing === null && p.code !== 'imitates' && words.test(p.coverage_note), { r: p.resembles, l: p.impostor_listing, c: p.code })
    const badge = await s.get(`/badge.svg?chain=robinhood&address=${a}`)
    check(`${what}: the badge`, badge.status === 200 && !ACCUSED.test(badge.text), badge.text.replace(/<[^>]*>/g, ' '))
    const c = await s.mcp('check_before_buy', { chain: 'robinhood', token: a, usd: 50 })
    check(`${what}: check_before_buy denies it as not listed`, c.sc?.decision === 'deny' && /\(not_listed\)/.test(c.sc.summary) && words.test(c.sc.summary) && !/imitates|copies/.test(c.sc.summary) && !/"imitates"/.test(JSON.stringify(c.sc)), (JSON.stringify(c.sc) || c.text).match(/.{200}"imitates".{100}/)?.[0] ?? c.sc?.summary)
    const m = await s.mcp('verify_stock_tokens', { chain: 'robinhood', addresses: [a] })
    check(`${what}: verify_stock_tokens`, m.sc?.results?.[0]?.impostor === null && words.test(m.text), m.text)
    const g = await s.mcp('get_stock_passport', { chain: 'robinhood', address: a })
    check(`${what}: get_stock_passport`, g.sc?.resembles === null && words.test(g.text), g.text)
    const past = (await s.get(`/api/archive/at?chain=robinhood&address=${a}&date=${iso(T0 - 864e5).slice(0, 10)}`)).json
    check(`${what}: not a look-alike on the day its case was open either`, past.attestation.verdict_on_date === 'not_listed' && past.attestation.case.withheld === 'issuers_own', past.attestation.case)
  }
  console.log('the lists and feeds')
  for (const p of ['/denylist.json', '/api/impostors', '/impostors', '/api/signals?types=lookalike_opened&chain=robinhood', '/tokenlist-impostors.json']) {
    const r = await s.get(p)
    check(`${p} holds none of the issuer's own`, r.status < 500 && !r.text.includes(MADE), r.status)
  }
  check('/api/impostors holds the copy', (await s.get('/api/impostors')).text.includes(COPY))
  const cases = (await s.get('/api/history/cases?chain=robinhood')).json
  check('the case feed: one open case, the others withheld as the issuer\'s own', cases.counts.open === 1 && cases.events.filter((/** @type {any} */ e) => e.withheld === 'issuers_own').length === 1, cases.counts)

  console.log('a copy that is not from the factory')
  const v = (await s.get(`/api/verify?chain=robinhood&address=${COPY}`)).json
  check('a copy named the issuer\'s way is still called one', v.code === 'imitates' && v.impostor?.kinds?.[0] === 'issuer_name_suffix' && v.issuer_factory.created === false && v.case.status === 'open', { code: v.code, impostor: v.impostor })
  const p = (await s.get(`/api/passport?chain=robinhood&address=${COPY}`)).json
  check('...in the passport too', p.resembles?.kind === 'issuer_name_suffix' && p.impostor_listing !== null)
  await s.app.stop()

  console.log('the factory\'s record cannot be read')
  fs.writeFileSync(file('robinhood', 'mirror.json'), '{"schema":')
  const d = await boot()
  const dv = (await d.get(`/api/verify?chain=robinhood&address=${COPY}`)).json
  check('no naming accusation while the factory\'s record cannot be read', dv.impostor === null && dv.code !== 'imitates' && /does not settle yet whether the issuer made it/.test(dv.coverage_note), { code: dv.code, note: dv.coverage_note, impostor: dv.impostor })
  const dp = (await d.get(`/api/passport?chain=robinhood&address=${COPY}`)).json
  check('...nor in the passport or the lists', dp.resembles === null && dp.impostor_listing === null && !(await d.get('/denylist.json')).text.includes(COPY) && !(await d.get('/api/impostors')).text.includes(COPY), dp.resembles)
  await d.app.stop()

  console.log('our own close holds with the record missing')
  fs.appendFileSync(file('robinhood', 'history/cases-2026-11-07.jsonl'), JSON.stringify({ _schema_version: '1.0', chain_id: 4663, event: 'gone', at: iso(T0 - 3600e3), source: 'observed', rule_version: 'impostor-strong-v5', ...item(MADE), flagged_at: iso(T0 - 864e5), gone_reason: 'issuer_made' }) + '\n')
  const k = await boot()
  const kv = (await k.get(`/api/verify?chain=robinhood&address=${MADE}`)).json
  check('a contract we closed as the issuer\'s own is not accused again', kv.code === 'not_listed' && /own factory made/.test(kv.coverage_note) && kv.case.status === 'issuers_own', { code: kv.code, c: kv.case, note: kv.coverage_note })
  const ka = (await k.get(`/api/archive/at?chain=robinhood&address=${MADE}&date=${iso(T0 - 864e5).slice(0, 10)}`)).json.attestation
  check('...nor on the past day its case was open', ka.verdict_on_date === 'not_listed' && ka.case.withheld === 'issuers_own', ka.case)
  const rec = (await k.get('/api/history?chain=robinhood')).json
  check('...and the track record counts the close as our error, not as a plain one', JSON.stringify(rec).includes('"closed_issuers_own":1') && !/"closed_gone":[1-9]/.test(JSON.stringify(rec)), JSON.stringify(rec).match(/"record":.{200}/)?.[0])
  await k.app.stop()

  console.log('an old record: complete up to its last block')
  const old = mirror('robinhood', [LISTED])
  old.last_ok = { ...old.last_ok, at: iso(T0 - 4 * 3600e3), started_at: iso(T0 - 4 * 3600e3), target_block_time: iso(T0 - 4 * 3600e3) }
  fs.writeFileSync(file('robinhood', 'mirror.json'), JSON.stringify(old))
  const o = await boot()
  check('a copy that was there before it is still accused', (await o.get(`/api/verify?chain=robinhood&address=${COPY}`)).json.code === 'imitates')
  await o.app.stop()
} finally { fs.rmSync(tmp, { recursive: true, force: true }) }
console.log(`\n${passed} passed, ${failed} failed`)
