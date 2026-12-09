// apps/impostor-buyers-web.test.mjs: "who bought the fake" as the site publishes it (owner, 08.12). Pins:
//   - /api/impostors carries buyers, buys, usd_spent, first_buy_at, last_buy_at, buys_complete per item (null where no
//     run read one) and each chain's `bought` totals; nothing else of the buyers file, an address least of all;
//   - /impostors: a "Bought by" cell per row, the chain's totals in the header, ?sort=money; the case file says
//     "N wallets bought this fake for $X"; the case picture draws that line only when N > 0;
//   - a buyers file that cannot be read keeps the last good copy; none at all leaves every field null;
//   - no 0x-address planted in the buyers file reaches any published output.
//
// All fixtures here are synthetic. Run: node apps/impostor-buyers-web.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { impostorsPage, reportRows, sortRows, reportSummary, boughtSum } from './stocks-impostors-page.mjs'
import { caseCard } from './stocks-impostor-card.mjs'
import { TIMES_MIN_BUYERS, buyerStatsOf, boughtOf, boughtTotals, boughtLine, usdWords, NOT_READ, BUYERS_FILE } from './stocks-impostor-buyers.mjs'
import { decodePng } from './stocks-png.mjs'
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
  [FAKE]: { buyers: 3, buys: 5, usd_spent: 245.5, unpriced_buys: 0, first_buy_at: '2026-12-07T10:30:00Z', last_buy_at: '2026-12-08T09:00:00Z', pools: 2, complete: true, buyer: PLANTED[0], pool_addresses: [PLANTED[1]], deployer: PLANTED[2] },
  [FAKE2]: { buyers: 0, buys: 0, usd_spent: 0, unpriced_buys: 0, first_buy_at: null, last_buy_at: null, pools: 1, complete: false },
  [FAKE3]: { buyers: 1, buys: 1, usd_spent: 9000.4, unpriced_buys: 0, first_buy_at: '2026-12-01T10:30:00Z', last_buy_at: '2026-12-01T10:30:00Z', pools: 1, complete: true },
  [PLANTED[0]]: { buyers: 1, buys: 1, usd_spent: 1 },
}, { lookalikes_bought: 2, buyers: 4, buys: 6, usd_spent: 9245.9, unpriced_buys: 0, top_buyer: PLANTED[0] })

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
  const some = boughtTotals(st, [FAKE.toUpperCase().replace('0X', '0x'), FAKE2])
  check('one with purchases not shown: only the shown ones, summed, and not called distinct', some.buyers === 3 && some.buyers_distinct === false && some.buys === 5 && some.usd_spent === 245.5 && some.lookalikes_bought === 1, JSON.stringify(some))
  check('a look-alike shown with none bought leaves the distinct total', boughtTotals(st, [FAKE, FAKE3, PLANTED[0]]).buyers_distinct === true && boughtTotals(null, [FAKE]) === null && boughtTotals(st, []).usd_spent === 0)
  check('the totals', st.totals.buyers === 4 && st.totals.usd_spent === 9245.9 && !('top_buyer' in st.totals))
  check('a bad number is null, not published', buyerStatsOf(buyersFile({ [FAKE]: { buyers: -1, buys: 'x', usd_spent: NaN } }, {})).items.get(FAKE).buyers === null)
  check('the sentence', boughtLine({ buyers: 3, usd_spent: 245.5 }) === '3 wallets bought this fake for $246' && boughtLine({ buyers: 1, usd_spent: 4.2 }) === '1 wallet bought this fake for $4.20' && boughtLine({ buyers: 0, usd_spent: 0 }) === null && boughtLine(NOT_READ) === null)
  check('dollars in words', usdWords(1234567.4) === '$1,234,567' && usdWords(0) === '$0.00')
}

console.log('the rows, the order, the page')
{
  const st = buyerStatsOf(FILE)
  const item = (a, i) => ({ address: a, symbol: 'NVDAc', name: 'NVIDIA', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: REAL.NVDA, first_seen_at: new Date(NOW - i * 86400e3).toISOString(), same_deployer_impostors: 0 })
  const rows = reportRows({ chain: 'base', items: [item(FAKE, 1), item(FAKE2, 2), item(FAKE3, 3), item(hexOf('c7', 20), 0)], records: [{ address: REAL.NVDA, symbol: 'NVDAc', name: 'NVIDIA' }], originalOf: (c, a) => ({ listed_address: a }), bought: (a) => ({ ...boughtOf(st, a), buyer: PLANTED[0] }) })
  check('each row carries who bought it, and nothing more', rows[0].buyers === 3 && rows[0].usd_spent === 245.5 && rows[3].buyers === null && !JSON.stringify(rows).includes(PLANTED[0].slice(2)))
  const money = sortRows(rows, 'money', reportSummary(rows, { now: NOW }).counts)
  check('?sort=money: the most dollars first, the unread last', money.map((r) => r.address).join() === [FAKE3, FAKE, FAKE2, hexOf('c7', 20)].join())
  check('totals over chains add up', JSON.stringify(boughtSum([{ buyers: 2, buys: 3, usd_spent: 1.5, lookalikes_bought: 1 }, null, { buyers: 1, buys: 1, usd_spent: 2, lookalikes_bought: 1 }])) === JSON.stringify({ buyers: 3, buyers_distinct: true, buys: 4, usd_spent: 3.5, lookalikes_bought: 2 }) && boughtSum([null]) === null && boughtSum([{ buyers: 2, buyers_distinct: false }, { buyers: 1 }]).buyers_distinct === false)
  const page = (o) => impostorsPage({ chains: { base: { rows, bought: { ...st.totals, as_of: st.as_of } }, robinhood: { rows: [] } }, origin: 'https://proofofstock.com', now: NOW, assets: { css: 'a', docsCss: 'b', irCss: 'c' }, ...o })
  const html = page({})
  check('the header says what the fakes cost, naming only the chains whose purchases were read', /<p class="ir-lost"><b>4 wallets paid \$9,246<\/b> for look-alikes on Base: 6 purchases of 2 fakes, read from the chain\. Bots, wash trades and MEV count too; only the deployer's own are left out\./.test(html), (html.match(/<p class="ir-lost">[^\n]*/) || [''])[0])
  const both = page({ chains: { base: { rows, bought: { ...st.totals, as_of: st.as_of } }, robinhood: { rows: [], bought: { lookalikes_bought: 0, buyers: 0, buyers_distinct: true, buys: 0, usd_spent: 0 } } } })
  check('...and both when both were read', /for look-alikes on Base and Robinhood Chain: 6 purchases/.test(both))
  check('...and "up to" when a wallet may count twice', /<b>up to 4 wallets paid/.test(page({ chains: { base: { rows, bought: { ...st.totals, buyers_distinct: false } } } })))
  check('...with a link to the money order', /href="impostors\?sort=money#table">Most bought first/.test(html))
  check('a "Bought by" cell per row', html.includes('<td class="ir-bought n"><b class="bad">3 wallets · $246</b></td>') && html.includes('<td class="ir-bought n">0</td>') && html.includes('<td class="ir-bought n"><span class="ir-none">n/a</span></td>'))
  check('the order is offered', /href="impostors\?sort=money#table"[^>]*>Most bought</.test(html))
  check('no header line when nobody bought', !/ir-lost/.test(impostorsPage({ chains: { base: { rows, bought: { buyers: 0, buys: 0, usd_spent: 0, lookalikes_bought: 0 } } }, origin: 'https://proofofstock.com', now: NOW, assets: { css: 'a', docsCss: 'b', irCss: 'c' } })))
  const caseHtml = page({ row: rows[0] })
  check('the case file: "N wallets bought this fake for $X", and no purchase day under a few wallets', /<dt>Bought by<\/dt><dd><b class="bad">3 wallets bought this fake for \$246<\/b><\/dd>/.test(caseHtml))
  check('the page itself says days, never the hour, whatever a row carries', /first 2026-12-07, last 2026-12-08<\/span>/.test(page({ row: { ...rows[0], buyers: 5, first_buy_at: '2026-12-07T10:30:11Z', last_buy_at: '2026-12-08T09:00:42Z' } })) && !/10:30|09:00/.test((page({ row: { ...rows[0], buyers: 5, first_buy_at: '2026-12-07T10:30:11Z', last_buy_at: '2026-12-08T09:00:42Z' } }).match(/<dt>Bought by[\s\S]*?<\/dd>/) || [''])[0]))
  check('...and no day under a few wallets, whatever a row carries', !/first 2026-12-07/.test(page({ row: { ...rows[0], buyers: 4, first_buy_at: '2026-12-07T10:30:11Z', last_buy_at: '2026-12-08T09:00:42Z' } })))
  check('...with the days from a few wallets on', /<b class="bad">5 wallets bought this fake for \$246<\/b> <span class="ir-sub">first 2026-12-07, last 2026-12-08<\/span>/.test(page({ row: { ...rows[0], buyers: 5, first_buy_at: '2026-12-07', last_buy_at: '2026-12-08' } })))
  check('...a pool still being read back says so', /still reading its history/.test(page({ row: { ...rows[1], buyers: 2, usd_spent: 3, first_buy_at: '2026-12-01T00:00:00Z', last_buy_at: '2026-12-02T00:00:00Z' } })))
  check('...and a case with no pool read says that, not zero', /no pool of it read yet/.test(page({ row: rows[3] })))
  check('the head never names a dollar figure of ours from a look-alike\'s text', !/\$246/.test(html.slice(0, html.indexOf('</head>'))))
  const card = caseCard({ row: rows[0], host: 'proofofstock.com', now: NOW })
  const plain = caseCard({ row: rows[1], host: 'proofofstock.com', now: NOW })
  const none = caseCard({ row: { ...rows[0], buyers: 0, usd_spent: 0 }, host: 'proofofstock.com', now: NOW })
  check('the case picture draws the line when someone bought it, and only then', card && none && !card.equals(none) && decodePng(card).width === 1200 && none.equals(caseCard({ row: { ...rows[0], buyers: null, usd_spent: null }, host: 'proofofstock.com', now: NOW })))
  void plain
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
  fs.writeFileSync(path.join(dir('base'), BUYERS_FILE), JSON.stringify(FILE))
  const app = createStocksWeb({ listLocks: false, roots, fetchImpl, now: () => clock, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false } })
  const { port } = await app.start(0, '127.0.0.1')
  const get = (u) => fetch(`http://127.0.0.1:${port}/stocks${u}`, { headers: { accept: 'text/html' } })
  try {
    const api = await (await get('/api/impostors')).json()
    const b = api.chains.base, a = b.items.find((i) => i.address === FAKE)
    check('/api/impostors: each item carries who bought it', a.buyers === 3 && a.buys === 5 && a.usd_spent === 245.5 && a.first_buy_at === null && a.last_buy_at === null && a.buys_complete === true, JSON.stringify(a))
    check('...a pool with no buyer is 0, a chain with no file null', b.items.find((i) => i.address === FAKE2).buyers === 0 && api.chains.robinhood.items[0].buyers === null && api.chains.robinhood.bought === null)
    check('...and each chain its totals with their time', b.bought && b.bought.buyers === 4 && b.bought.usd_spent === 9245.9 && b.bought.as_of === '2026-12-08T11:30:00.000Z' && !('top_buyer' in b.bought))
    const st = await (await fetch(`http://127.0.0.1:${port}/stocks/api/status`)).json()
    check('/api/status: how long since who-bought-the-fake moved on, per chain, null with no file (health-check alarms on it)', st.base.impostor_buyers_age_s === 1800 && st.robinhood.impostor_buyers_age_s === null && st.base.impostor_buyers_ledger_bytes === 4096 && st.robinhood.impostor_buyers_ledger_bytes === null, JSON.stringify([st.base?.impostor_buyers_age_s, st.robinhood?.impostor_buyers_age_s]))
    const pages = [JSON.stringify(api), await (await get('/impostors')).text(), await (await get('/impostors?sort=money')).text(), await (await get(`/impostors?chain=base&token=${FAKE}`)).text(), await (await get('/denylist.json')).text(), await (await get('/llms.txt')).text()]
    const leaked = PLANTED.filter((x) => pages.some((p) => p.toLowerCase().includes(x.slice(2))))
    check('no address planted in the buyers file reaches /api/impostors, the report, a case, the denylist or llms.txt', leaked.length === 0, leaked.join())
    const money = pages[2]
    check('?sort=money: the most dollars first', money.indexOf(`t-${FAKE3}`) < money.indexOf(`t-${FAKE}`) && money.indexOf(`t-${FAKE}`) < money.indexOf(`t-${FAKE2}`) && /aria-current="true">Most bought</.test(money))
    // The file's totals name a look-alike the list does not (PLANTED[0]): only the published ones are summed, a wallet in
    // two of them counted twice, so "up to" (pre-merge audit, 08.12).
    check('the report header: the published look-alikes\' totals, not the file\'s', /class="ir-lost"><b>up to 4 wallets paid \$9,246<\/b> for look-alikes on Base: 6 purchases of 2 fakes/.test(pages[1]), (pages[1].match(/<p class="ir-lost">[^\n]*/) || [''])[0])
    check('the case: the sentence', /3 wallets bought this fake for \$246/.test(pages[3]))
    // A case page is cached like the report (post-deploy audit, 08.12): the same case again is the same build.
    const held = app.casePagesHeld()
    const caseAgain = await (await get(`/impostors?chain=base&token=${FAKE}`)).text()
    check('a case page is built once and served from the cache', held === 1 && caseAgain === pages[3] && app.casePagesHeld() === 1, String(held))
    await get(`/impostors?chain=base&token=${FAKE}&sort=money`)
    check('...under a key of every input of its page: the order', app.casePagesHeld() === 2)
    await get(`/impostors?token=${FAKE}`)
    check('...the chain filter', app.casePagesHeld() === 3)
    // Another listed look-alike, everything else the same: its own case, never the first one's build (re-audit, 08.12).
    const other = await (await get(`/impostors?chain=base&token=${FAKE3}`)).text()
    check('...and the look-alike: two cases in the same chain and order are two pages', app.casePagesHeld() === 4 && other !== pages[3] && other.includes(`t-${FAKE3}`) && /1 wallet bought this fake/.test(other) && !/3 wallets bought this fake/.test(other.match(/<dt>Bought by[\s\S]*?<\/dd>/)?.[0] || ''))
    const allPage = await (await get(`/impostors?chain=base&token=${FAKE}&show=all`)).text()
    check('a case with the whole table (?show=all) is served, never kept', /3 wallets bought this fake/.test(allPage) && allPage !== pages[3] && app.casePagesHeld() === 4 && app.casePagesBytes() > 0 && app.casePagesBytes() < CASE_PAGES_BYTES && CASE_PAGES_BYTES === 16 * 1024 * 1024)
    // Kept 20 s into the report's 30: when the report is rebuilt from a new list, the case must not be its old build.
    clock = NOW + 20e3
    await get(`/impostors?chain=base&token=${FAKE}&sort=reach`)
    {
      const small = createStocksWeb({ listLocks: false, roots, fetchImpl, now: () => clock, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, casePagesBytes: 1024 })
      const { port: p2 } = await small.start(0, '127.0.0.1')
      try {
        const html = await (await fetch(`http://127.0.0.1:${p2}/stocks/impostors?chain=base&token=${FAKE}`, { headers: { accept: 'text/html' } })).text()
        check('the case pages are bounded in bytes: one larger than the budget is served and not kept', /3 wallets bought this fake/.test(html) && small.casePagesHeld() === 0 && small.casePagesBytes() === 0)
      } finally { await small.stop() }
    }
    const pic = Buffer.from(await (await get(`/impostors/card.png?chain=base&token=${FAKE}`)).arrayBuffer())
    const pic2 = Buffer.from(await (await get(`/impostors/card.png?chain=base&token=${FAKE2}`)).arrayBuffer())
    check('the case pictures are drawn', decodePng(pic).width === 1200 && decodePng(pic2).width === 1200)
    check('llms.txt describes the fields', /how many wallets bought it and for how many dollars/.test(pages[5]) && /buyers, buys, usd_spent, first_buy_at, last_buy_at/.test(pages[5]))
    // A torn file: the last good copy stays.
    fs.writeFileSync(path.join(dir('base'), BUYERS_FILE), '{ torn')
    await app.refreshAll()
    const again = await (await get('/api/impostors?chain=base')).json()
    check('a torn buyers file keeps the last good copy', again.chains.base.items.find((i) => i.address === FAKE).buyers === 3)
    fs.writeFileSync(path.join(dir('base'), BUYERS_FILE), JSON.stringify(buyersFile({ [FAKE]: { buyers: 7, buys: 9, usd_spent: 10, complete: true } }, { buyers: 7 })))
    await app.refreshAll()
    const newer = await (await get('/api/impostors?chain=base')).json()
    clock = NOW + 31e3
    const rebuilt = await (await get(`/impostors?chain=base&token=${FAKE}&sort=reach`)).text()
    check('...and the list\'s version: a new list is never served from an old case build', /7 wallets bought this fake/.test(rebuilt), (rebuilt.match(/\d+ wallets? bought this fake/) || [''])[0])
    check('...and a new good file replaces it at the next refresh', newer.chains.base.items.find((i) => i.address === FAKE).buyers === 7 && newer.chains.base.items.find((i) => i.address === FAKE3).buyers === null)
  } finally {
    await app.stop()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
