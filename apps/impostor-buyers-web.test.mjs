// apps/impostor-buyers-web.test.mjs: "who bought the fake" as the site publishes it. Pins:
//   - since 17.12 (owner: publish counts, not lists) only each chain's totals are public: /api/impostors carries a
//     chain's `bought` totals with their time, and no item carries buyers, buys, dollars, purchase days or pools;
//   - /impostors: the chain's totals in the header, a lower-bound note while history is still read back; no
//     "Bought by" cell, no ?sort=money, no purchase line in a case file or on its picture;
//   - a file from before the second count, or a look-alike being read again for it, shows it as not counted, never 0;
//   - a buyers file that cannot be read keeps the last good copy; none at all leaves the totals null;
//   - no 0x-address planted in the buyers file reaches any published output.
//
// All fixtures here are synthetic. Run: node apps/impostor-buyers-web.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { impostorsPage, reportRows, sortRows, reportSummary, boughtSum } from './stocks-impostors-page.mjs'
import { caseCard } from './stocks-impostor-card.mjs'
import { TIMES_MIN_BUYERS, buyerStatsOf, boughtOf, boughtTotals, boughtLine, boughtShort, usdWords, NOT_READ, BUYERS_FILE, BOUGHT_MIN_LOOKALIKES, boughtFew, boughtPublic, boughtSumShown } from './stocks-impostor-buyers.mjs'
import { decodePng } from './stocks-png.mjs'
import { lookalikeBuyersCard, statsPage } from './stocks-stats.mjs'
import { createStocksWeb, CASE_PAGES_BYTES } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const NOW = Date.parse('2026-12-08T12:00:00Z')
let clock = NOW // the served app's clock, moved on for the case cache
const hexOf = (n, k) => '0x' + n.repeat(k)
const REAL = { NVDA: '0xb200000000000000000000' + 'a1'.repeat(9), TSLA: '0xb200000000000000000000' + 'a2'.repeat(9) }
const FAKE = hexOf('c3', 20), FAKE2 = hexOf('c4', 20), FAKE3 = hexOf('c6', 20), RH_FAKE = hexOf('c5', 20), RH_REAL = hexOf('b5', 20)
// Addresses a careless file could carry: a buyer, a pool, a deployer. None may come out.
const PLANTED = [hexOf('b1', 20), hexOf('1a', 20), hexOf('de', 20)]
const buyersFile = (items, totals) => ({ generated_at: '2026-12-08T11:30:00Z', chain: 'base', as_of: '2026-12-08T11:30:00Z', ledger_bytes: 4096, totals, items })
const FILE = buyersFile({
  [FAKE]: { buyers: 3, buys: 5, usd_spent: 245.5, unpriced_buys: 0, likely_real_buyers: 2, likely_real_buys: 2, likely_real_usd: 120.4, left_out: { creator: 1, bot: 0, round_trip: 0, wallet: PLANTED[0] }, first_buy_at: '2026-12-07T10:30:00Z', last_buy_at: '2026-12-08T09:00:00Z', pools: 2, complete: true, buyer: PLANTED[0], pool_addresses: [PLANTED[1]], deployer: PLANTED[2] },
  [FAKE2]: { buyers: 0, buys: 0, usd_spent: 0, unpriced_buys: 0, likely_real_buyers: 0, likely_real_buys: 0, likely_real_usd: 0, left_out: { creator: 0, bot: 0, round_trip: 0 }, first_buy_at: null, last_buy_at: null, pools: 1, complete: false },
  [FAKE3]: { buyers: 1, buys: 1, usd_spent: 9000.4, unpriced_buys: 0, likely_real_buyers: 1, likely_real_buys: 1, likely_real_usd: 9000.4, left_out: { creator: 0, bot: 0, round_trip: 0 }, first_buy_at: '2026-12-01T10:30:00Z', last_buy_at: '2026-12-01T10:30:00Z', pools: 1, complete: true },
  [PLANTED[0]]: { buyers: 1, buys: 1, usd_spent: 1 },
}, { lookalikes_bought: 2, buyers: 4, buys: 6, usd_spent: 9245.9, unpriced_buys: 0, likely_real_buyers: 3, top_buyer: PLANTED[0] })

console.log('the file, read field by field')
{
  const st = buyerStatsOf(FILE)
  check('a look-alike\'s counts, dollars and times', boughtOf(st, FAKE).buyers === 3 && boughtOf(st, FAKE).usd_spent === 245.5 && boughtOf(st, FAKE).buys_complete === true && boughtOf(st, FAKE).first_buy_at === null && boughtOf(st, FAKE).last_buy_at === null)
  // A purchase time to the second, with one or a few wallets, is that wallet on the chain (post-deploy audit, 08.12).
  const five = buyerStatsOf(buyersFile({ [FAKE]: { buyers: TIMES_MIN_BUYERS, buys: 9, usd_spent: 1, first_buy_at: '2026-12-07T10:30:00Z', last_buy_at: '2026-12-08T23:59:59Z' }, [FAKE2]: { buyers: TIMES_MIN_BUYERS - 1, buys: 9, first_buy_at: '2026-12-07T10:30:00Z', last_buy_at: '2026-12-08T09:00:00Z' } }, {}))
  check('from a few wallets on, the days of the first and last purchase, never the hour', boughtOf(five, FAKE).first_buy_at === '2026-12-07' && boughtOf(five, FAKE).last_buy_at === '2026-12-08' && TIMES_MIN_BUYERS === 5)
  check('...and under that, no time at all', boughtOf(five, FAKE2).first_buy_at === null && boughtOf(five, FAKE2).last_buy_at === null && boughtOf(five, FAKE2).buys === 9)
  check('only the published fields, whatever the file holds', Object.keys(boughtOf(st, FAKE)).sort().join() === Object.keys(NOT_READ).sort().join() && !PLANTED.some((a) => JSON.stringify([...st.items.values(), st.totals]).includes(a.slice(2))))
  check('a look-alike no run read: every field null', Object.values(boughtOf(st, RH_FAKE)).every((v) => v === null) && Object.values(boughtOf(null, FAKE)).every((v) => v === null))
  // What is published is summed over the published look-alikes, never the file's totals (pre-merge audit, 08.12).
  const all = boughtTotals(st, [FAKE, FAKE2, FAKE3, PLANTED[0]])
  check('every look-alike shown: the file\'s distinct wallets stand', all.buyers === 4 && all.buyers_distinct === true && all.buys === 7 && all.lookalikes_bought === 3 && all.usd_spent === 9246.9, JSON.stringify(all))
  // PLANTED[0]'s entry was written before the second count: it is still to be counted, so the sum is not called distinct.
  check('...and its likely real buyers, with their dollars, the wallets each rule left out, and what is still to count', all.likely_real_buyers === 3 && all.likely_real_distinct === false && all.likely_real_usd === 9120.8 && all.likely_real_pending === 1 && all.left_out.creator === 1, JSON.stringify(all))
  const some = boughtTotals(st, [FAKE.toUpperCase().replace('0X', '0x'), FAKE2])
  check('one with purchases not shown: only the shown ones, summed, and not called distinct', some.buyers === 3 && some.buyers_distinct === false && some.buys === 5 && some.usd_spent === 245.5 && some.lookalikes_bought === 1, JSON.stringify(some))
  check('a look-alike shown with none bought leaves the distinct total', boughtTotals(st, [FAKE, FAKE3, PLANTED[0]]).buyers_distinct === true && boughtTotals(null, [FAKE]) === null && boughtTotals(st, []).usd_spent === 0)
  check('the totals', st.totals.buyers === 4 && st.totals.usd_spent === 9245.9 && !('top_buyer' in st.totals))
  check('a bad number is null, not published', buyerStatsOf(buyersFile({ [FAKE]: { buyers: -1, buys: 'x', usd_spent: NaN } }, {})).items.get(FAKE).buyers === null)
  check('the sentence: both counts, the dollars of the likely real buyers only', boughtLine({ buyers: 3, usd_spent: 245.5, likely_real_buyers: 2, likely_real_usd: 120.4 }) === '3 wallets bought this look-alike; of them, 2 likely real buyers paid $120' && boughtLine({ buyers: 1, usd_spent: 4.2, likely_real_buyers: 1, likely_real_usd: 4.2 }) === '1 wallet bought this look-alike; of them, 1 likely real buyer paid $4.20' && boughtLine({ buyers: 0, usd_spent: 0 }) === null && boughtLine(NOT_READ) === null)
  check('...none likely real: no dollars at all; not counted yet: says so, no dollars', boughtLine({ buyers: 4, usd_spent: 999, likely_real_buyers: 0, likely_real_usd: 0 }) === '4 wallets bought this look-alike; of them, no likely real buyer' && boughtLine({ buyers: 4, usd_spent: 999, likely_real_buyers: null }) === '4 wallets bought this look-alike; likely real buyers not counted yet')
  check('the picture\'s short line', boughtShort({ buyers: 3, likely_real_buyers: 2, likely_real_usd: 120.4 }) === '2 likely real buyers paid $120' && boughtShort({ buyers: 3, likely_real_buyers: 0 }) === '3 wallets bought, none likely real' && boughtShort({ buyers: 3, likely_real_buyers: null }) === '3 wallets bought this look-alike' && boughtShort({ buyers: 0 }) === null)
  const sec = boughtOf(st, FAKE)
  check('the second count, read field by field: counts only', sec.likely_real_buyers === 2 && sec.likely_real_usd === 120.4 && JSON.stringify(sec.left_out) === '{"creator":1,"bot":0,"round_trip":0}' && sec.rereading === false)
  const older = buyerStatsOf(buyersFile({ [FAKE]: { buyers: 3, buys: 5, usd_spent: 245.5 } }, { buyers: 3 }))
  check('a file from before the second count: its fields null, the first count as it was', boughtOf(older, FAKE).buyers === 3 && boughtOf(older, FAKE).likely_real_buyers === null && boughtOf(older, FAKE).left_out === null)
  const rereading = buyerStatsOf(buyersFile({ [FAKE]: { buyers: 3, buys: 5, usd_spent: 245.5, likely_real_buyers: 9, likely_real_usd: 9, rereading: true } }, { buyers: 3 }))
  check('...and a look-alike read again for it: null, whatever the file holds', boughtOf(rereading, FAKE).likely_real_buyers === null && boughtOf(rereading, FAKE).likely_real_usd === null && boughtOf(rereading, FAKE).rereading === true)
  const pend = boughtTotals(rereading, [FAKE])
  check('...the totals say how many fakes are still being counted, and never call none 0', pend.likely_real_buyers === null && pend.likely_real_pending === 1)
  check('dollars in words', usdWords(1234567.4) === '$1,234,567' && usdWords(0) === '$0.00')
  // Hide below 3 (owner, 18.12): a chain's totals over 1 or 2 bought look-alikes are their own figures.
  const fewOf = (n) => ({ lookalikes_bought: n, buyers: 5 * n, buyers_distinct: true, buys: 6 * n, usd_spent: 7 * n, likely_real_buyers: n, likely_real_usd: n, left_out: { creator: 1, bot: 0, round_trip: 0 }, reading_history: 0, as_of: '2026-12-08T11:30:00.000Z' })
  const hid = boughtPublic(fewOf(2))
  check('a chain with 1 or 2 bought look-alikes publishes "fewer than 3" and no figure', BOUGHT_MIN_LOOKALIKES === 3 && boughtFew(fewOf(1)) && boughtFew(fewOf(2)) && JSON.stringify(Object.keys(hid).sort()) === '["as_of","fewer_than","note"]' && hid.fewer_than === 3 && /Fewer than 3/.test(hid.note) && !/[0-9]/.test(hid.note.replace('3', '')), JSON.stringify(hid))
  check('...from 3 on, and with none bought, the totals as they are', boughtPublic(fewOf(3)).buyers === 15 && !boughtFew(fewOf(0)) && boughtPublic(fewOf(0)).buyers === 0 && boughtPublic(null) === null)
  check('a sum over chains stays unless the hidden chains together are 1 or 2: the sum less the shown ones would be theirs', boughtSumShown([fewOf(3), fewOf(0)]) && boughtSumShown([fewOf(2), fewOf(1)]) && !boughtSumShown([fewOf(3), fewOf(1)]) && !boughtSumShown([fewOf(1), null]) && boughtSumShown([fewOf(4), fewOf(5)]))
}

console.log('the rows, the page: totals only (owner, 17.12)')
{
  const st = buyerStatsOf(FILE)
  const item = (a, i) => ({ address: a, symbol: 'NVDAc', name: 'NVIDIA', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: REAL.NVDA, first_seen_at: new Date(NOW - i * 86400e3).toISOString(), same_deployer_impostors: 0 })
  const rows = reportRows({ chain: 'base', items: [item(FAKE, 1), item(FAKE2, 2), item(FAKE3, 3), item(hexOf('c7', 20), 0)], records: [{ address: REAL.NVDA, symbol: 'NVDAc', name: 'NVIDIA' }], originalOf: (c, a) => ({ listed_address: a }) })
  const PER_ITEM = ['buyers', 'buys', 'usd_spent', 'likely_real_buyers', 'likely_real_usd', 'first_buy_at', 'last_buy_at', 'buys_complete', 'left_out', 'same_deployer', 'same_deployer_impostors']
  check('no row carries who bought it, or a same-deployer count', rows.every((r) => PER_ITEM.every((k) => !(k in r))), JSON.stringify(rows[0]))
  const asked = sortRows(rows, 'money', reportSummary(rows, { now: NOW }).counts)
  check('?sort=money is no order of the page any more', asked.map((r) => r.address).join() === sortRows(rows, 'recent', reportSummary(rows, { now: NOW }).counts).map((r) => r.address).join())
  const sum = boughtSum([{ buyers: 2, buys: 3, usd_spent: 1.5, lookalikes_bought: 1, reading_history: 2, as_of: '2026-12-08T11:00:00Z' }, null, { buyers: 1, buys: 1, usd_spent: 2, lookalikes_bought: 1, as_of: '2026-12-08T10:00:00Z' }])
  check('totals over chains add up, with the look-alikes still read back and the older time', JSON.stringify(sum) === JSON.stringify({ buyers: 3, buyers_distinct: true, buys: 4, usd_spent: 3.5, lookalikes_bought: 2, likely_real_buyers: null, likely_real_distinct: false, likely_real_usd: 0, likely_real_pending: 0, reading_history: 2, as_of: '2026-12-08T10:00:00Z' }) && boughtSum([null]) === null, JSON.stringify(sum))
  const tot = { ...st.totals, lookalikes_bought: 3, as_of: st.as_of, likely_real_distinct: true, likely_real_usd: 9120.8, likely_real_pending: 0 }
  const page = (o) => impostorsPage({ chains: { base: { rows, bought: tot }, robinhood: { rows: [] } }, origin: 'https://proofofstock.com', now: NOW, assets: { css: 'a', docsCss: 'b', irCss: 'c' }, ...o })
  const html = page({})
  check('the header gives both counts, the dollars for the likely real buyers only', /<p class="ir-lost"><b>4 wallets bought look-alikes on Base; of them, 3 likely real buyers paid \$9,121<\/b>: 6 purchases of 3 look-alikes, read from the chain, as of 2026-12-08 11:30 UTC\./.test(html), (html.match(/<p class="ir-lost">[^\n]*/) || [''])[0].slice(0, 300))
  const both = page({ chains: { base: { rows, bought: tot }, robinhood: { rows: [], bought: { lookalikes_bought: 0, buyers: 0, buyers_distinct: true, buys: 0, usd_spent: 0 } } } })
  check('...and both when both were read', /bought look-alikes on Base and Robinhood Chain; /.test(both))
  check('...and "up to" when a wallet may count twice', /<b>up to 4 wallets bought/.test(page({ chains: { base: { rows, bought: { ...st.totals, lookalikes_bought: 3, buyers_distinct: false } } } })))
  // Hide below 3 on the page: one chain filtered, all chains with the shown one taken away, and two hidden that pass together.
  const lostOf = (h) => (h.match(/<p class="ir-lost[^"]*">[^\n]*/) || [''])[0]
  const rhFew = { lookalikes_bought: 1, buyers: 2, buyers_distinct: true, buys: 2, usd_spent: 55.5, as_of: st.as_of }
  const oneFew = page({ chains: { robinhood: { rows: [], bought: rhFew } } })
  check('the page, one chain with 1 or 2 bought: "fewer than 3", no figure', /class="ir-lost ir-few">Fewer than 3 look-alikes were bought on Robinhood Chain/.test(oneFew) && !/wallets? bought look-alikes/.test(oneFew) && !/\$55/.test(oneFew), lostOf(oneFew))
  const mixed = page({ chains: { base: { rows, bought: tot }, robinhood: { rows: [], bought: rhFew } } })
  check('...all chains, one hidden and one shown: no sum either, the shown chain on its own tab', /ir-few">Fewer than 3 look-alikes were bought on Robinhood Chain[^<]*Each other chain's totals are on its own tab\./.test(mixed) && !/wallets? bought look-alikes/.test(mixed), lostOf(mixed))
  const twoFew = page({ chains: { base: { rows, bought: { ...tot, lookalikes_bought: 2 } }, robinhood: { rows: [], bought: rhFew } } })
  check('...two hidden that come to 3 together: the sum stays, and says their own totals are not shown', /<b>6 wallets bought look-alikes on Base and Robinhood Chain/.test(twoFew) && /ir-few">Fewer than 3 were bought on each of Base and Robinhood Chain, so their own totals are not shown; they are in this sum\./.test(twoFew), lostOf(twoFew))
  check('...a lower bound while the history is read back, said so', /ir-floor">A lower bound: the purchase history of 2 look-alikes is still being read back/.test(page({ chains: { base: { rows, bought: { ...tot, reading_history: 2 } } } })) && !/ir-floor/.test(html))
  check('no money order, no "Bought by" cell', !/sort=money/.test(html) && !/Most bought/.test(html) && !/ir-bought/.test(html) && !/Bought by/.test(html))
  check('no header line when nobody bought', !/ir-lost/.test(impostorsPage({ chains: { base: { rows, bought: { buyers: 0, buys: 0, usd_spent: 0, lookalikes_bought: 0 } } }, origin: 'https://proofofstock.com', now: NOW, assets: { css: 'a', docsCss: 'b', irCss: 'c' } })))
  const caseHtml = page({ row: { ...rows[0], buyers: 5, usd_spent: 120, first_buy_at: '2026-12-07', last_buy_at: '2026-12-08' } })
  check('the case file: no purchase line, whatever a row carries', !/bought this look-alike/.test(caseHtml) && !/<dt>Bought by/.test(caseHtml) && !/first 2026-12-07/.test(caseHtml))
  check('the head never names a dollar figure of ours from a look-alike\'s text', !/\$246/.test(html.slice(0, html.indexOf('</head>'))))
  const card = caseCard({ row: { ...rows[0], buyers: 3, usd_spent: 245.5, likely_real_buyers: 2, likely_real_usd: 120.4 }, host: 'proofofstock.com', now: NOW })
  const none = caseCard({ row: { ...rows[0], buyers: 0, usd_spent: 0 }, host: 'proofofstock.com', now: NOW })
  check('the case picture draws no purchase line', card && none && card.equals(none) && decodePng(card).width === 1200)
}

console.log('/stats')
{
  const html = lookalikeBuyersCard({ base: { buyers: 4, buyers_distinct: true, likely_real_buyers: 3, likely_real_distinct: true, likely_real_usd: 9120.8, likely_real_pending: 0, left_out: { creator: 1, bot: 0, round_trip: 0 } }, robinhood: { buyers: 2, buyers_distinct: true, likely_real_buyers: null, likely_real_pending: 1 }, other: null })
  check('/stats: per chain both counts, the dollars of the likely real buyers only, what each rule left out, and the filter in one line', /4 wallets bought · 3 likely real, paid \$9,121 · left out: 0 round trip, 0 bot, 1 creator/.test(html) && /2 wallets bought · likely real: not counted yet/.test(html) && /no file yet/.test(html) && /within an hour/.test(html) && !/9,246/.test(html), html)
  // Nothing to show draws no card; the Product tab's one "No data" line says why (owner's spec, 23.12).
  check('...unknown with no chain at all: no card, and the tab says it is unknown', lookalikeBuyersCard(null) === '' && /No data: [^<]*Look-alike buyers \(unknown: no report on this page\)/.test(statsPage({ days: [], runs: {}, exam: null, now: Date.parse('2026-12-10T12:00:00Z'), version: 't', assets: { css: 'a', docsCss: 'b' } })))
}

console.log('served')
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-buyers-web-'))
  const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
  const cbTokens = [{ contract_address: REAL.NVDA, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '100', nav_price_updated_at: '2026-12-08T11:00:00Z', total_supply: '5' },
    { contract_address: REAL.TSLA, symbol: 'TSLAc', name: 'Tesla', isin: 'US88160R1014', multiplier: '1', nav_price: '100', nav_price_updated_at: '2026-12-08T11:00:00Z', total_supply: '5' }]
  const rhAssets = [{ tokenSymbol: 'NVDA', tokenName: 'NVIDIA Robinhood Token', isin: 'US67066G1040', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: RH_REAL }] }]
  const fetchImpl = async (url) => {
    const u = String(url), ok = (body) => ({ ok: true, status: 200, json: async () => body })
    if (u.startsWith(COINBASE_URL)) return ok({ tokens: cbTokens })
    if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: rhAssets })
    if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
    return { ok: false, status: 404, json: async () => ({}) }
  }
  const dir = (c) => { const d = path.join(roots[c], 'stock-peg'); fs.mkdirSync(d, { recursive: true }); return d }
  const it = (a, t, sym, reg, day) => ({ address: a, symbol: sym, name: 'X', kind: 'registry_symbol', ticker: t, registry_symbol: sym, registry_address: reg, first_seen_at: `2026-12-0${day}T10:00:00Z`, deployer: PLANTED[2] })
  fs.writeFileSync(path.join(dir('base'), 'impostors.json'), JSON.stringify({ generated_at: '2026-12-08T11:23:00Z', chain: 'base', counts: {}, items: [it(FAKE, 'NVDA', 'NVDAc', REAL.NVDA, 7), it(FAKE2, 'TSLA', 'TSLAc', REAL.TSLA, 6), it(FAKE3, 'NVDA', 'NVDAc', REAL.NVDA, 5)] }))
  fs.writeFileSync(path.join(dir('robinhood'), 'impostors.json'), JSON.stringify({ generated_at: '2026-12-08T11:23:00Z', chain: 'robinhood', counts: {}, items: [{ address: RH_FAKE, symbol: 'NVDA', name: 'NVIDIA Robinhood Token', kind: 'issuer_name_suffix', ticker: 'NVDA', registry_symbol: 'NVDA', registry_address: RH_REAL, first_seen_at: '2026-12-08T09:00:00Z', deployer: null }] }))
  // Served, three published look-alikes bought (hide below 3): FAKE2 a buy with no wallet counted, the totals otherwise FILE's.
  fs.writeFileSync(path.join(dir('base'), BUYERS_FILE), JSON.stringify({ ...FILE, items: { ...FILE.items, [FAKE2]: { ...FILE.items[FAKE2], buys: 1 } } }))
  const app = createStocksWeb({ listLocks: false, roots, fetchImpl, now: () => clock, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false } })
  const { port } = await app.start(0, '127.0.0.1')
  const get = (u) => fetch(`http://127.0.0.1:${port}/stocks${u}`, { headers: { accept: 'text/html' } })
  try {
    const api = await (await get('/api/impostors')).json()
    const b = api.chains.base
    const HIDDEN = ['buyers', 'buys', 'usd_spent', 'unpriced_buys', 'likely_real_buyers', 'likely_real_usd', 'left_out', 'first_buy_at', 'last_buy_at', 'buys_complete', 'rereading', 'pools', 'complete', 'deployer', 'same_deployer', 'same_deployer_impostors']
    const carried = [...b.items, ...api.chains.robinhood.items].flatMap((i) => HIDDEN.filter((k) => k in i))
    check('/api/impostors: no item carries who bought it', b.items.length === 3 && carried.length === 0, carried.join())
    check('...each chain its totals with their time, a chain with no file null', b.bought && b.bought.buyers === 4 && b.bought.usd_spent === 9245.9 && b.bought.as_of === '2026-12-08T11:30:00.000Z' && !('top_buyer' in b.bought) && api.chains.robinhood.bought === null)
    const st = await (await fetch(`http://127.0.0.1:${port}/stocks/api/status`)).json()
    check('/api/status: how long since who-bought-the-fake moved on, per chain, null with no file (health-check alarms on it)', st.base.impostor_buyers_age_s === 1800 && st.robinhood.impostor_buyers_age_s === null && st.base.impostor_buyers_ledger_bytes === 4096 && st.robinhood.impostor_buyers_ledger_bytes === null, JSON.stringify([st.base?.impostor_buyers_age_s, st.robinhood?.impostor_buyers_age_s]))
    const pages = [JSON.stringify(api), await (await get('/impostors')).text(), await (await get('/impostors?sort=money')).text(), await (await get(`/impostors?chain=base&token=${FAKE}`)).text(), await (await get('/denylist.json')).text(), await (await get('/llms.txt')).text()]
    const leaked = PLANTED.filter((x) => pages.some((p) => p.toLowerCase().includes(x.slice(2))))
    check('no address planted in the buyers file reaches /api/impostors, the report, a case, the denylist or llms.txt', leaked.length === 0, leaked.join())
    check('?sort=money: no money order is served', !/Most bought/.test(pages[2]) && !/ir-bought/.test(pages[2]))
    // The file's totals name a look-alike the list does not (PLANTED[0]): only the published ones are summed, a wallet in
    // two of them counted twice, so "up to" (pre-merge audit, 08.12).
    check('the report header: the published look-alikes\' totals, not the file\'s', /class="ir-lost"><b>up to 4 wallets bought look-alikes on Base; of them, up to 3 likely real buyers paid \$9,121<\/b>: 7 purchases of 3 look-alikes/.test(pages[1]), (pages[1].match(/<p class="ir-lost">[^\n]*/) || [''])[0])
    check('the case: no purchase line', pages[3].includes(`t-${FAKE}`) && !/bought this look-alike/.test(pages[3]))
    // A case page is cached like the report (post-deploy audit, 08.12): the same case again is the same build.
    const held = app.casePagesHeld()
    const caseAgain = await (await get(`/impostors?chain=base&token=${FAKE}`)).text()
    check('a case page is built once and served from the cache', held === 1 && caseAgain === pages[3] && app.casePagesHeld() === 1, String(held))
    await get(`/impostors?chain=base&token=${FAKE}&sort=reach`)
    check('...under a key of every input of its page: the order', app.casePagesHeld() === 2)
    await get(`/impostors?token=${FAKE}`)
    check('...the chain filter', app.casePagesHeld() === 3)
    // Another listed look-alike, everything else the same: its own case, never the first one's build (re-audit, 08.12).
    const other = await (await get(`/impostors?chain=base&token=${FAKE3}`)).text()
    check('...and the look-alike: two cases in the same chain and order are two pages', app.casePagesHeld() === 4 && other !== pages[3] && other.includes(`t-${FAKE3}`))
    check('the case pages are bounded in bytes', app.casePagesBytes() > 0 && app.casePagesBytes() < CASE_PAGES_BYTES && CASE_PAGES_BYTES === 16 * 1024 * 1024)
    // Kept 20 s into the report's 30: when the report is rebuilt from a new list, the case must not be its old build.
    // A case not built before (FAKE3 in the reach order), so this build is the one kept, not an earlier one expiring.
    clock = NOW + 20e3
    const oldBuild = await (await get(`/impostors?chain=base&token=${FAKE3}&sort=reach`)).text()
    {
      const small = createStocksWeb({ listLocks: false, roots, fetchImpl, now: () => clock, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, casePagesBytes: 1024 })
      const { port: p2 } = await small.start(0, '127.0.0.1')
      try {
        const html = await (await fetch(`http://127.0.0.1:${p2}/stocks/impostors?chain=base&token=${FAKE}`, { headers: { accept: 'text/html' } })).text()
        check('one case page larger than the budget is served and not kept', html.includes(`t-${FAKE}`) && small.casePagesHeld() === 0 && small.casePagesBytes() === 0)
      } finally { await small.stop() }
    }
    // Kept by inputs, not by a clock (23.12): a refresh moves the page generation, so the same case asked again is a new
    // build under the new key, never the one from before it (the old one waits to be dropped as the least recently used).
    {
      const before = app.casePagesHeld()
      await app.refreshAll()
      await get(`/impostors?chain=base&token=${FAKE}`)
      check('a refresh invalidates the case pages: the same case is built again after it', app.casePagesHeld() === before + 1, `${before} → ${app.casePagesHeld()}`)
    }
    const pic = Buffer.from(await (await get(`/impostors/card.png?chain=base&token=${FAKE}`)).arrayBuffer())
    const pic2 = Buffer.from(await (await get(`/impostors/card.png?chain=base&token=${FAKE2}`)).arrayBuffer())
    check('the case pictures are drawn', decodePng(pic).width === 1200 && decodePng(pic2).width === 1200)
    check('llms.txt names no per-item purchase field', !/buyers, buys, usd_spent/.test(pages[5]) && !/first_buy_at/.test(pages[5]))
    // A torn file: the last good copy stays.
    fs.writeFileSync(path.join(dir('base'), BUYERS_FILE), '{ torn')
    await app.refreshAll()
    const again = await (await get('/api/impostors?chain=base')).json()
    check('a torn buyers file keeps the last good copy', again.chains.base.bought && again.chains.base.bought.buyers === 4)
    fs.writeFileSync(path.join(dir('base'), BUYERS_FILE), JSON.stringify(buyersFile({ [FAKE]: { buyers: 5, buys: 6, usd_spent: 10, complete: true }, [FAKE2]: { buyers: 1, buys: 1, usd_spent: 1, complete: true }, [FAKE3]: { buyers: 1, buys: 2, usd_spent: 1, complete: true } }, { buyers: 7 })))
    await app.refreshAll()
    const newer = await (await get('/api/impostors?chain=base')).json()
    clock = NOW + 31e3
    const rebuilt = await (await get(`/impostors?chain=base&token=${FAKE3}&sort=reach`)).text()
    check('...and the list\'s version: a new list is never served from an old case build', /<b>7 wallets bought look-alikes on Base/.test(rebuilt), (rebuilt.match(/<p class="ir-lost">[^\n]*/) || [''])[0].slice(0, 200))
    check('...and a new good file replaces it at the next refresh', newer.chains.base.bought.buyers === 7)
    // The list's version names the totals too: the case's picture link moves with them, so a repost fetches a new one.
    const picV = (h) => (/card\.png\?[^"]*v=([0-9a-f]+)/.exec(h) || [])[1] || null
    check('...and the case\'s picture link moves with the totals', picV(oldBuild) && picV(rebuilt) && picV(oldBuild) !== picV(rebuilt), `${picV(oldBuild)} ${picV(rebuilt)}`)
    // Hide below 3, served: Robinhood Chain with one bought look-alike.
    fs.writeFileSync(path.join(dir('robinhood'), BUYERS_FILE), JSON.stringify({ ...buyersFile({ [RH_FAKE]: { buyers: 2, buys: 2, usd_spent: 55.5, complete: true } }, { buyers: 2 }), chain: 'robinhood' }))
    await app.refreshAll()
    clock = NOW + 62e3
    const rhApi = await (await get('/api/impostors')).json()
    const rb = rhApi.chains.robinhood.bought
    check('/api/impostors: a chain with 1 or 2 bought look-alikes says "fewer than 3", no figure; the other chain as it was', rb && rb.fewer_than === 3 && !('buyers' in rb) && !('usd_spent' in rb) && !JSON.stringify(rb).includes('55.5') && rhApi.chains.base.bought.buyers === 7, JSON.stringify(rb))
    const allPage = await (await get('/impostors')).text(), rhPage = await (await get('/impostors?chain=robinhood')).text(), basePage = await (await get('/impostors?chain=base')).text()
    check('...the report: no sum the shown chain could be taken from, the Robinhood tab "fewer than 3", the Base tab its own totals', /ir-few">Fewer than 3 look-alikes were bought on Robinhood Chain/.test(allPage) && !/wallets? bought look-alikes/.test(allPage) && /ir-few">Fewer than 3/.test(rhPage) && !/\$55/.test(rhPage) && /<b>7 wallets bought look-alikes on Base/.test(basePage), (allPage.match(/<p class="ir-lost[^\n]*/) || [''])[0].slice(0, 200))
    // The list's version is in a case's key beside the page generation: a version that moves with no refresh (here the
    // report's "this week" figure, as FAKE3 turns seven days old on the clock alone) is a new case build, never the old one.
    {
      // FAKE3 first seen at 10:00:30, so it leaves the week at 10:00:30 seven days on: inside one minute, so the page
      // generation's minute does not move with it.
      const listPath = path.join(dir('base'), 'impostors.json')
      const list = JSON.parse(fs.readFileSync(listPath, 'utf8'))
      fs.writeFileSync(listPath, JSON.stringify({ ...list, items: list.items.map((i) => (i.address === FAKE3 ? { ...i, first_seen_at: '2026-12-05T10:00:30Z' } : i)) }))
      clock = Date.parse('2026-12-12T10:00:05Z')
      await app.refreshAll()
      const w1 = await (await get(`/impostors?chain=base&token=${FAKE}`)).text()
      const before = app.casePagesHeld()
      clock = Date.parse('2026-12-12T10:00:40Z') // the same minute, no refresh in between
      const w2 = await (await get(`/impostors?chain=base&token=${FAKE}`)).text()
      check('...and the list\'s version with no refresh: a week figure that moved is a new case build', w1.includes(`t-${FAKE}`) && app.casePagesHeld() === before + 1, `${before} → ${app.casePagesHeld()} ${w2.length}`)
    }
  } finally {
    await app.stop()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
