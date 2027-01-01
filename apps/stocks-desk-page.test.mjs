// apps/stocks-desk-page.test.mjs: /desk shows a collection with its time, says when there is none or it is old, and
// never takes the file's words. All figures here are made up.
//
// Run: node apps/stocks-desk-page.test.mjs
import fs from 'node:fs'
import vm from 'node:vm'
import path from 'node:path'
import { tempDir } from '../scripts/lib/test-tmp.mjs'
import { deskPage, readBoard, STALE_S, DESK_PATH } from './stocks-desk-page.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { SLASHLESS_PAGES } from './stocks-redirects.mjs'
import { LIVE_PAGES } from './stocks-seo.mjs'
import { FLAGS } from './stocks-desk-page.mjs'
import { BEACON_PAGES } from './stocks-analytics.mjs'
import { FOOT_COLUMNS } from './stocks-nav.mjs'
import { main } from '../scripts/stocks/desk-collect.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const tmp = tempDir('stp-desk-')
const file = path.join(tmp, 'board.json')
const NOW = Date.parse('2027-03-02T15:00:00Z')
const ASSETS = { css: 'a.css', docsCss: 'b.css', deskCss: 'd.css', deskJs: 'desk.js', beacon: 'c.js' }
const pool = { pool: 'P', dex: 'dex', other_symbol: 'USDC', price_usd: 111.11, liquidity_usd: 222000, premium_pct: 11.11, tx_h1: 1, tx_h24: 5 }
const row = (o) => ({ mint: 'M', symbol: 'AAAx', name: 'Alpha', multiplier: 1, reference: { price: 100, age_s: 30, held: false }, headline: pool, pools: [pool], all_venue_usd: 111, issuer_state: { period: 'market', open_now: true }, flags: [], ...o })
const board = (o) => ({ v: 1, collected_at: new Date(NOW - 600e3).toISOString(), session: 'regular', rows: [row()], ...o })
const write = (b) => fs.writeFileSync(file, typeof b === 'string' ? b : JSON.stringify(b))
const page = (now = NOW) => deskPage({ board: readBoard(file, now), now, assets: ASSETS })

console.log('no file, a broken one, an old one')
check('no file: no data yet, and no table', page().includes('No data yet') && !page().includes('<table'))
for (const [label, b] of [['broken JSON', '{'], ['another version', board({ v: 2 })], ['no time', board({ collected_at: 'x' })], ['a time in the future', board({ collected_at: new Date(NOW + 3600e3).toISOString() })]]) {
  write(b)
  check(`${label}: no data yet`, page().includes('No data yet') && !page().includes('111.11'))
}
write(board())
const late = page(NOW + (STALE_S + 60) * 1000)
check('an old file: its date, and none of its numbers', late.includes('2027-03-02 14:50 UTC') && late.includes('too old to show') && !late.includes('<table') && !late.includes('111.11') && !late.includes('11.11%'))

console.log('a fresh collection')
const data = (html) => JSON.parse(html.split('id="dk-data">')[1].split('</script>')[0])
const fresh = page()
const script = fs.readFileSync(new URL('./stocks-web/desk.js', import.meta.url), 'utf8')
check('one line says when it was collected', fresh.includes('Collected 2027-03-02 14:50 UTC, 10 min ago') && fresh.split('Collected 2027').length === 2)
check('the page carries the rows for its script, which it loads', data(fresh).rows[0].symbol === 'AAAx' && fresh.includes('src="desk.js"'))
check('nothing is loaded for a table that is not there', !late.includes('src="desk.js"') && !late.includes('dk-data'))
check('it says these are prices and Solana is not covered by the check', fresh.includes('Prices only') && fresh.includes('not Solana tokens') && late.includes('not Solana tokens'))
check('...and does not say so once the Solana switch is on', !deskPage({ board: null, now: NOW, solanaVerify: true, assets: ASSETS }).includes('not Solana tokens'))
check('a clean row says "no flags", never "clear"', script.includes("'no flags'") && !/>\s*clear\s*</i.test(fresh) && !/'clear'/i.test(script))
check('the premium has no gain or loss colour', !/\b(pos|neg)\b|--ok|gain/.test(fs.readFileSync(new URL('./stocks-web/desk.css', import.meta.url), 'utf8')))
check('no 7-day column, no plan name, no backtest, no quote', !/7 days|CoinGecko plan|backtest|Jupiter/i.test(fresh + script))
check('the script writes text, never markup, and asks nobody', !/innerHTML|insertAdjacentHTML|outerHTML|document\.write|fetch\(/.test(script))
check('never calls the service a checker', !/checker/i.test(fresh + script))
write(board({ rows: [row({ symbol: '</script><b>x', flags: ['thin_pool', '<img>', 'toString'], headline: { ...pool, price_usd: '<i>' }, pools: 'no' })] }))
const odd = page()
check('the file\'s words cannot leave the data block', !odd.includes('<b>x') && data(odd).rows[0].symbol.startsWith('</script>'))
check('an unknown flag and a value that is no number are dropped', JSON.stringify(data(odd).rows[0].flags) === '["thin_pool"]' && data(odd).rows[0].headline.price_usd === null && data(odd).rows[0].pools.length === 0)
write(board({ asked: 3 }))
check('a run that read only part says how many', page().includes('1 of 3 tokens were read'))

console.log('the script, on a page of stand-ins')
{
  const node = () => {
    const n = { children: [], dataset: {}, style: {}, textContent: '', hidden: false, checked: false }
    n.append = (...c) => { n.children.push(...c) }
    n.replaceChildren = () => { n.children = [] }
    n.setAttribute = () => {}
    n.addEventListener = () => {}
    n.querySelector = () => (n.q ||= node())
    Object.defineProperty(n, 'rows', { get: () => n.children })
    return n
  }
  const text = (n) => (typeof n === 'string' ? n : n.textContent + n.children.map(text).join(' '))
  const run = (data) => {
    const ids = {}
    const el = (id) => (ids[id] ||= node())
    el('dk-data').textContent = JSON.stringify(data)
    el('dk-table').tBodies = [node()]
    vm.runInNewContext(script, { document: { getElementById: el, createElement: node, querySelectorAll: () => [], addEventListener: () => {} }, window: { matchMedia: () => ({ matches: false }) } })
    return { table: text(ids['dk-table'].tBodies[0]), meta: ids['dk-meta'].textContent }
  }
  const out = run({ asked: 40, flags: {}, rows: [row({ headline: { ...pool, liquidity_usd: 999600 }, reference: { price: 100, age_s: 3 * 86400, held: false } })] })
  // "Reliable first": a row with anything against its price stands below a clean one, however wide its premium.
  const wide = (o) => row({ symbol: 'WIDEx', headline: { ...pool, premium_pct: 50 }, ...o })
  const first = (rows) => { const t = run({ asked: rows.length, flags: FLAGS, rows }).table; return t.indexOf('CLEANx') < t.indexOf('WIDEx') }
  for (const flag of ['share_price_old', 'thin_pool', 'idle_1h', 'no_trades_24h', 'pools_disagree']) {
    check(`reliable first: ${flag} sorts below a clean row`, first([wide({ flags: [flag] }), row({ symbol: 'CLEANx' })]))
  }
  const held = { reference: { price: 100, age_s: 7200, held: true } }
  check('reliable first: a held share price sorts below a live one', first([wide(held), row({ symbol: 'CLEANx' })]))
  check('...and above a row with a price flag, when the market is shut', first([wide({ ...held, flags: ['thin_pool'] }), row({ symbol: 'CLEANx', ...held })]))
  const gap = run({ asked: 2, flags: FLAGS, rows: [row({ symbol: 'CLEANx' }), row({ symbol: 'GAPx', headline: null, pools: [], reference: null, flags: ['pool_not_read'] })] })
  check('a token not read stays in the table under the $10k filter, and is counted as not read', gap.table.includes('GAPx') && gap.meta.includes('1 not read') && !gap.meta.includes('1 without a $10k pool'), gap.meta)
  check('a depth just under a million reads as a million', out.table.includes('$1.00M') && !out.table.includes('1000k'), out.table)
  check('a days-old share price says its age in the row, held or not', out.table.includes('3 days old when collected'), out.table)
  check('the count says how many were not read', out.meta.includes('1 of 1 tokens') && out.meta.includes('39 not read'), out.meta)
}
write(board({ asked: 40 }))
check('...and the page carries the number asked', data(page()).asked === 40 && page().includes('1 of 40 tokens were read'))
write(board({ session: 'closed' }))
check('a closed market claims no more than the rows say', page().includes('closed when collected') && !page().includes('from that run'))
check('...and that the prices are the last we got, not the last the issuer had', page().includes('the last we received from the issuer') && !page().includes('the last the issuer gave'))
write(board({ rows: [row({ flags: ['share_price_behind'] })] }))
check('a share price the market traded past is a red flag, so the row is never "no flags"', FLAGS.share_price_behind[1] === 'red' && data(page()).rows[0].flags.join() === 'share_price_behind')

console.log('the route')
{
  const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }, fetchImpl: async () => { throw new Error('offline') }, now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, signals: { dir: null }, limits: { file: null }, deskFile: file })
  const { port } = await app.start(0, '127.0.0.1')
  const at = (p) => `http://127.0.0.1:${port}/stocks${p}`
  try {
    write(board())
    const r = await fetch(at(DESK_PATH))
    const html = await r.text()
    check('GET /desk serves the file', r.status === 200 && /text\/html/.test(r.headers.get('content-type')) && html.includes('AAAx'))
    fs.rmSync(file)
    check('...and says so once the file is gone', (await (await fetch(at(DESK_PATH))).text()).includes('No data yet'))
    const css = await fetch(at('/desk.css'))
    check('its stylesheet is served', css.status === 200 && /text\/css/.test(css.headers.get('content-type')))
    const js = await fetch(at('/desk.js'))
    check('...and its script', js.status === 200 && /javascript/.test(js.headers.get('content-type')))
    check('/desk/ moves to /desk', (await fetch(at('/desk/'), { redirect: 'manual' })).status === 301)
  } finally { await app.stop() }
  check('listed with the slashless, the live and the beacon pages', SLASHLESS_PAGES.includes(DESK_PATH) && LIVE_PAGES.includes(DESK_PATH) && BEACON_PAGES.includes(DESK_PATH))
}

check('the footer links it under Product', FOOT_COLUMNS[0].links.some((l) => l.label === 'Desk' && l.href === 'desk'))

console.log('the command')
{
  const said = []
  const code = await main(['--dir=' + tmp], { root: tmp, log: (l) => said.push(l) })
  check('without the collector module it says so and ends well', code === 0 && said.join().includes('not part of this copy'))
  check('without a directory it refuses', await main([], { log: () => {} }) === 2)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
