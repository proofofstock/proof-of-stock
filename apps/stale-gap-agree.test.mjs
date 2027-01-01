// @ts-check
// apps/stale-gap-agree.test.mjs: one row, four places. A gap measured against an issuer price too old to rely on is called
// that, and ranks below a current one, in the JSON (overview), the MCP text (gapsLead), the home page's price tape
// (stocks-home-blocks.mjs) and the preview terminal's list (terminal-next-model.js gapWhen). Every fixture is made up.
// Run: node apps/stale-gap-agree.test.mjs
import { overview as untypedOverview } from '../evm/core/stocks/cross-chain.mjs'
import { REFERENCE_LAG_OPEN_S } from '../evm/core/stocks/passport.mjs'
import { tapeItemsOf, tapeHtml } from './stocks-home-blocks.mjs'
import { gapsLead } from './stocks-mcp-http.mjs'
import { nowPage } from './stocks-now-page.mjs'
import { gapWhen } from './stocks-web/terminal-next-model.js'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}

// overview() has no types yet: its options' defaults would read as the only values it takes.
const overview = /** @type {(byChain: any, o: any) => any} */ (untypedOverview)
// A Tuesday in the regular US session.
const NOW = Date.parse('2026-12-08T16:00:00Z')
const iso = (/** @type {number} */ ageS) => new Date(NOW - ageS * 1000).toISOString()
const address = (/** @type {string} */ b) => '0x' + b.repeat(20)
// The old row has the LARGER gap: ranked by size alone it would come first. Its price is one second past the line.
const made = [{ symbol: 'OLDc', address: address('a1'), premium: 0.04, ageS: REFERENCE_LAG_OPEN_S + 1 }, { symbol: 'NEWc', address: address('b2'), premium: 0.001, ageS: REFERENCE_LAG_OPEN_S }]
const records = made.map((m) => ({ symbol: m.symbol, address: m.address, issuer: 'coinbase', isin: null }))
const byToken = new Map(made.map((m) => [m.address, { latest: { observed_at: iso(0), premium: m.premium, dex_price_usd: 100, reference: { price_usd: 100, updated_at: iso(m.ageS) }, pools: { top: [] } } }]))

const json = overview({ base: { records, window: { byToken } } }, { now: NOW }).base
const [first, last] = json.rows
check('JSON: the current row first, and each carries its price\'s age and a plain boolean',
  first.symbol === 'NEWc' && first.reference_held === false && first.reference_age_s === REFERENCE_LAG_OPEN_S && last.symbol === 'OLDc' && last.reference_held === true && last.reference_age_s === REFERENCE_LAG_OPEN_S + 1 && last.reference_updated_at === iso(REFERENCE_LAG_OPEN_S + 1), JSON.stringify(json.rows))

const said = gapsLead({ chains: { base: { ...json, rows: json.rows.map((/** @type {any} */ r) => ({ ...r, reading_age_s: 0 })) } }, missing: [], market_now: { session: 'regular' } }, (/** @type {number} */ x) => String(x))
check('MCP text: the same order, and only the old row is called too old', /NEWc [^;]*reference [^;)]*old\); OLDc [^;)]*reference [^;)]*old, too old to rely on\)/.test(said) && said.split('too old to rely on').length === 2, said)

const items = tapeItemsOf({ base: json }, { shown: ['base'] })
const band = tapeHtml(items).split('<a ').slice(1)
check('home page tape: the same order, and only the old row is marked',
  items.map((i) => i.symbol).join() === 'NEWc,OLDc' && !/is-old|old price|too old/.test(band[0]) && /is-old/.test(band[1]) && />old price</.test(band[1]) && /too old to rely on/.test(band[1]), band.join(' | '))

const rows = json.rows.map((/** @type {any} */ r) => gapWhen(r, 'Coinbase', NOW))
check('preview terminal: the same word for the same rows, with the time of the issuer\'s price',
  rows[0].old === false && rows[0].when === "Coinbase's price of 15:30:00 UTC" && rows[1].old === true && rows[1].when === "Coinbase's price of 15:29:59 UTC, too old to rely on", JSON.stringify(rows))

// /now keeps the terminal's order (lead, 31.12): fresh prices by gap, then the old ones; a column click sorts plainly.
const page = nowPage(/** @type {any} */ ({ chains: { base: json }, market: { session: 'regular' }, now: NOW, assets: {} }))
check('/now stands in the terminal\'s order: the fresh price first, the old one after it', page.indexOf('data-ticker="NEWc"') > 0 && page.indexOf('data-ticker="NEWc"') < page.indexOf('data-ticker="OLDc"'))

const unknown = overview({ base: { records: records.slice(0, 1), window: { byToken: new Map([[made[0].address, { latest: { observed_at: iso(0), premium: 0.01, reference: { price_usd: 100 }, pools: { top: [] } } }]]) } } }, { now: NOW }).base.rows[0]
check('a price of unknown age is not passed off as current', unknown.reference_held === true && unknown.reference_age_s === null && gapWhen(unknown, 'Coinbase', NOW).when === "Coinbase's price, time not given, too old to rely on", JSON.stringify(unknown))

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
