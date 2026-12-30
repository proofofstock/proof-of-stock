// @ts-check
// apps/stocks-corporate-actions.test.mjs: where a site shows what Coinbase has announced for its tokens (evm/core/stocks/
// corporate-actions.mjs): the HTTP passport, the MCP answer, the token page, /api/status and the freshness answer; and
// where it must not: Robinhood Chain and a contract off Coinbase's list. Made-up tokens and entries, no network.
//
// Run: node apps/stocks-corporate-actions.test.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'
import { CORPORATE_ACTIONS_URL } from '../evm/core/stocks/corporate-actions.mjs'
import { evaluate } from '../scripts/stocks/health-check.mjs'
import { digestKind } from '../scripts/stocks/alert-digest.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + String(detail).slice(0, 700) : '')
  failures.push(line); console.log(line)
}

const A = '0x' + 'aa'.repeat(20) // NVDAc: a dividend and a split announced
const T = '0x' + 'ad'.repeat(20) // TSLAc: nothing announced
const N = '0x' + 'cc'.repeat(20) // NVDA on Robinhood Chain, which the made-up list also names
const X = '0x' + 'ee'.repeat(20) // on no issuer's list, though the made-up list names it with NVDAc's symbol
const NOW = Date.parse('2026-11-10T15:00:00Z')
let now = NOW, down = false
/** @param {number} n */
const idOf = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
/** @param {number} n @param {string} address @param {string} description */
const entry = (n, address, description) => ({ id: idOf(n), contract_address: address, symbol: 'NVDAc', description, status: 'CORPORATE_ACTION_STATUS_ANNOUNCED', announced_at: '2026-11-09T10:00:00Z' })
const rows = [entry(1, A, 'Cash Dividend'), entry(2, A, '3-for-1 Stock Split'), entry(3, N, 'Cash Dividend'), entry(4, X, 'Cash Dividend')]

/** @param {string | URL | Request} url @returns {Promise<any>} */
const fetchImpl = async (url) => {
  const u = String(url)
  const ok = (/** @type {unknown} */ b) => new Response(JSON.stringify(b))
  if (u.startsWith(CORPORATE_ACTIONS_URL)) {
    if (down) return new Response('no', { status: 503 })
    const e = rows.find((r) => u.endsWith('/' + r.id))
    if (!e) return ok({ corporate_actions: rows })
    return ok({ ...e, terms: e.id === idOf(2) ? { type: 'CORPORATE_ACTION_TYPE_STOCK_SPLIT', effective_date: '2026-11-20', split_ratio_numerator: '3', split_ratio_denominator: '1' } : { type: 'CORPORATE_ACTION_TYPE_CASH_DIVIDEND', ex_date: '2026-11-12', record_date: '2026-11-12', payment_date: '2026-11-26', dividend_rate_per_share: '0.42' } })
  }
  if (u.startsWith(COINBASE_URL)) {
    return ok({ tokens: [['NVDAc', A, 'US67066G1040'], ['TSLAc', T, 'US88160R1014']].map(([symbol, contract_address, isin]) => ({ contract_address, symbol, name: symbol, isin, multiplier: '1.011', nav_price: '180', nav_price_updated_at: '2026-11-10T14:40:00Z', total_supply: '5' })) })
  }
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'NVDA', tokenName: 'NVIDIA  Robinhood Token', isin: 'US67066G1040', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: N }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [{ tokenSymbol: 'NVDA', bid: '180', ask: '180.1', tokenBid: '180', tokenAsk: '180.1', generatedAt: '2026-11-10T14:59:30Z', isTradingHalt: false }] })
  return new Response('{}', { status: 404 })
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corporate-actions-web-'))
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const d of Object.values(roots)) fs.mkdirSync(path.join(d, 'stock-peg'), { recursive: true })
/** @param {Record<string, unknown>} [over] @returns {any} */
const site = (over = {}) => createStocksWeb(/** @type {any} */ ({ listingHold: { enabled: false }, listLocks: false, coIssuers: { readers: {} }, roots, fetchImpl, now: () => now, log: () => {}, ...over }))
const app = site({ corporateActions: { pauseMs: 0 } })
const { port } = await app.start(0, '127.0.0.1')
await app.corporateActionsRefresh()
const at = `http://127.0.0.1:${port}/stocks`
/** @param {string} chain @param {string} address @returns {Promise<any>} */
const passport = async (chain, address) => (await fetch(`${at}/api/passport?chain=${chain}&address=${address}`)).json()
let rpc = 0
/** @param {string} name @param {object} args @returns {Promise<any>} */
const tool = async (name, args) => (/** @type {any} */ (await (await fetch(`${at}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpc, method: 'tools/call', params: { name, arguments: args } }) })).json())).result
/** stp-health's check of the list, from what /api/status said. @param {any} status @returns {any} */
const listCheck = (status) => evaluate(/** @type {any} */ ({ status, now })).find((/** @type {any} */ k) => k.key === 'corporate-actions:base')
const page = async () => (await fetch(`${at}/token/NVDA`)).text()

try {
  console.log('read, with a dividend and a split announced')
  {
    const p = await passport('base', A), ca = p.corporate_actions
    check('the passport carries both, with the dates, rate and ratio as given', ca?.state === 'read' && ca.announced.length === 2 && ca.announced[0].payment_date === '2026-11-26' && ca.announced[0].dividend_rate_per_share === '0.42' && ca.announced[1].kind === 'stock_split' && ca.announced[1].split_ratio_numerator === '3', JSON.stringify(ca))
    check('multiplier_pending stays null: no number is computed', p.issuer.multiplier_pending === null && p.issuer.multiplier_pending_at === null && p.issuer.multiplier === 1.011)
    const t = await passport('base', T)
    check('a token with nothing announced says read and an empty list', t.corporate_actions?.state === 'read' && t.corporate_actions.announced.length === 0)
    const n = await passport('robinhood', N), x = await passport('base', X)
    check('never on Robinhood Chain, even for an address the list names', n.in_registry === true && !('corporate_actions' in n))
    check('never for a contract off Coinbase\'s list, even with its symbol', x.in_registry === false && !('corporate_actions' in x))
    const m = await tool('get_stock_passport', { chain: 'base', address: A })
    check('the MCP answer says it in words and carries the field', /Coinbase has announced a cash dividend \(ex-date 2026-11-12/.test(m.content[0].text) && /the new multiplier is not given/.test(m.content[0].text) && JSON.stringify(m).includes('"corporate_actions"'), m.content[0].text)
    const html = await page()
    check('the token page shows both on Coinbase\'s card, linked to the source', html.includes('Dividends and splits') && html.includes('Cash dividend (ex-date 2026-11-12') && html.includes('3-for-1 stock split (effective date 2026-11-20)') && html.includes(`${CORPORATE_ACTIONS_URL}/${idOf(1)}`))
    check('...and on no other card', html.split('Dividends and splits').length === 2, html.split('Dividends and splits').length - 1)
    const s = /** @type {any} */ (await (await fetch(`${at}/api/status`)).json())
    check('/api/status: its age and counts on Base, nothing on Robinhood Chain', s.base.corporate_actions?.fresh === true && s.base.corporate_actions.announced === 4 && s.base.corporate_actions.terms_unread === 0 && !('corporate_actions' in s.robinhood), JSON.stringify(s.base.corporate_actions))
    const f = JSON.stringify(await tool('get_data_freshness', {}))
    check('the freshness answer has it as a part of its own', f.includes('corporate_actions') && f.includes('Dividends and splits'))
    const c = listCheck(s)
    check('stp-health: good while fresh, told in the daily message', c?.bad === false && digestKind('corporate-actions:base') === 'state')
  }

  console.log('not read for over an hour')
  {
    down = true; now = NOW + 3601e3
    await app.refreshAll()
    await app.corporateActionsRefresh()
    const p = await passport('base', A), ca = p.corporate_actions
    check('the passport says not_read, never none', ca?.state === 'not_read' && ca.reason === 'stale' && ca.announced === null && ca.last_read_failed === true, JSON.stringify(ca))
    const m = await tool('get_stock_passport', { chain: 'base', address: T })
    check('the MCP answer says it could not be read', /could not be read lately/.test(m.content[0].text), m.content[0].text)
    const html = await page()
    const f = (await tool('get_data_freshness', {})).structuredContent
    check('the freshness answer: this part is down and not counted', f.chains.base.corporate_actions.state === 'down' && f.chains.base.corporate_actions.counted === false, JSON.stringify(f.chains.base.corporate_actions))
    check('the token page says unknown, not none announced', html.includes('list was not read lately') && !html.includes('none announced'))
    const s = /** @type {any} */ (await (await fetch(`${at}/api/status`)).json())
    const health = (/** @type {any} */ over) => listCheck({ ...s, base: { ...s.base, corporate_actions: { ...s.base.corporate_actions, ...over } } })
    check('stp-health: an alert that says no verdict changes', health({})?.bad === true && /no verdict changes/.test(health({})?.text))
    check('...it says that a good copy is missing, for how long, and that a read may have been refused, never only that nothing was read', /we have had no good copy of Coinbase's list of announced dividends and splits for 75 min: it could not be read, or most of its entries were suddenly gone and that is not believed at once\. Passports say not read/.test(String(health({ read_age_s: 4500 })?.text)) && /no good copy [^.]* since the site started: /.test(String(health({ read_age_s: null, uptime_s: 7200 })?.text)), String(health({ read_age_s: 4500 })?.text))
    check('...none for a site just started, one once its first read is overdue', health({ read_age_s: null, uptime_s: 60 }) === undefined && health({ read_age_s: null, uptime_s: 7200 })?.bad === true)
  }
} finally { await app.stop() }

console.log('many of them, and a status nobody knows')
{
  now = NOW; down = false
  const was = rows.splice(0, rows.length)
  for (let i = 0; i < 6; i++) rows.push(entry(10 + i, A, 'Cash Dividend'))
  rows.push({ ...entry(30, A, 'Cash Dividend'), status: 'CORPORATE_ACTION_STATUS_PAUSED' }, { ...entry(31, T, 'Cash Dividend'), status: 'CORPORATE_ACTION_STATUS_PAUSED' }, { ...entry(32, T, 'Cash Dividend'), status: 'CORPORATE_ACTION_STATUS_PAUSED' })
  const many = site({ corporateActions: { pauseMs: 0 } })
  const m = await many.start(0, '127.0.0.1')
  try {
    await many.corporateActionsRefresh()
    const pageOf = async (/** @type {string} */ t) => (await fetch(`http://127.0.0.1:${m.port}/stocks/token/${t}`)).text()
    const nv = await pageOf('NVDA'), ts = await pageOf('TSLA')
    check('the token page names three and counts the rest', nv.split('Cash dividend (').length === 4 && nv.includes('and 3 more') && nv.includes('1 entry in a state we do not know'))
    check('an entry in a status we do not know: none marked announced, never plain none announced', ts.includes('none marked announced') && ts.includes('2 entries in a state we do not know') && !ts.includes('none announced'))
  } finally { await many.stop(); rows.splice(0, rows.length, ...was) }
}

console.log('turned off')
{
  now = NOW; down = false
  const off = site({ corporateActions: { enabled: false } })
  const o = await off.start(0, '127.0.0.1')
  try {
    const p = /** @type {any} */ (await (await fetch(`http://127.0.0.1:${o.port}/stocks/api/passport?chain=base&address=${A}`)).json())
    const s = /** @type {any} */ (await (await fetch(`http://127.0.0.1:${o.port}/stocks/api/status`)).json())
    check('no field in the passport and none in /api/status', p.in_registry === true && !('corporate_actions' in p) && !('corporate_actions' in s.base))
  } finally { await off.stop() }
}
fs.rmSync(tmp, { recursive: true, force: true })

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
process.exit(0)
