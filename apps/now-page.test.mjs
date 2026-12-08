// apps/now-page.test.mjs: /now, the page of facts for people (owner, 07.12). Pins:
//   - every row is an issuer token from overview(), with its own numbers: the gap, both prices, the issuer price's age
//     ("held" while the market is closed), pool depth, the reading's time, and the sources in words;
//   - no word of advice: never "profitable", "buy", "deal", "opportunity", "cheap", "undervalued" and the like;
//   - a look-alike is only ever a count: its own symbol and name (its creator's text) never reach the page;
//   - sorting happens in the browser on the rows the server sent, asking nothing of the network;
//   - served: the route, the Now tab, the CSP, a browser cache no longer than /api/overview's, Robinhood Chain hidden
//     with the landing's switch, and no wallet connection.
//
// All fixtures here are synthetic. Run: node apps/now-page.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { nowPage, lookalikeCounts, HELD_S } from './stocks-now-page.mjs'
import { COINBASE_NOTE } from './stocks-wallet-links.mjs'
import { overview } from '../evm/core/stocks/cross-chain.mjs'
import { createStocksWeb, SECURITY_HEADERS } from './stocks-web.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')

const NOW = Date.parse('2026-12-05T15:00:00Z') // a Saturday: the market is closed
const A1 = '0x' + 'a1'.repeat(20), A2 = '0x' + 'a2'.repeat(20), A3 = '0x' + 'a3'.repeat(20)
const FAKE = '0x' + 'ff'.repeat(20)
const row = (symbol, address, premium, extra = {}) => ({ symbol, name: symbol + ' Inc', address, isin: 'US000' + symbol, observed_at: '2026-12-05T14:45:00Z', premium, premium_refused: null, dex_price_usd: 101.5, reference_price_usd: 100, reference_age_s: 80000, liquidity_usd: 2500000, halted: null, ...extra })
const chains = {
  base: { issuer: 'coinbase', listed: 3, minted: 3, priced: 3, unpriced: 1, stale: 1, as_of: '2026-12-05T14:50:00Z', newest_reading_at: '2026-12-05T14:45:00Z',
    rows: [row('AAAc', A1, 0.031), row('BBBc', A2, -0.012, { liquidity_usd: 40000 }), row('CCCc', A3, 0.004, { reference_age_s: 600 })] },
  robinhood: { issuer: 'robinhood', listed: 1, minted: null, priced: 0, unpriced: 0, stale: 0, as_of: null, newest_reading_at: null, rows: [] },
}
// A look-alike of AAAc whose creator chose a symbol and name we must never repeat.
const impostors = { base: [{ address: FAKE, registry_address: A1, symbol: 'AAAc-GIVEAWAY', name: 'Claim free AAAc at evil dot example', ticker: 'AAAc' }, { address: '0x' + 'fe'.repeat(20), registry_address: A1, symbol: 'AAAC', name: 'x' }] }
const sources = { base: { registry: 'https://issuer.example/list', reference: 'Coinbase NAV per token' }, robinhood: { registry: 'https://rh.example/list', reference: 'bid/ask mid' } }
const page = nowPage({ chains, market: { session: 'closed' }, impostors, sources, dexSource: 'the pools on the chain itself', now: NOW, assets: { css: 'style.css?v=1', docsCss: 'docs.css?v=1', nowJs: 'now.js?v=1', beacon: 'beacon.js?v=1' } })
const main = (page.match(/<main[\s\S]*<\/main>/) || [''])[0]
const rowsOf = (html) => [...html.matchAll(/<tr data-gap="([^"]*)" data-depth="([^"]*)" data-ticker="([^"]*)" data-time="([^"]*)">([\s\S]*?)<\/tr>/g)].map((m) => ({ gap: m[1], depth: m[2], ticker: m[3], time: m[4], html: m[5] }))

console.log('the rows: issuer tokens, with their own numbers')
{
  const rows = rowsOf(page)
  check('one row per priced issuer token, in the order overview() ranked them (largest gap first)', rows.map((r) => r.ticker).join() === 'AAAc,BBBc,CCCc', rows.map((r) => r.ticker).join())
  check('the gap is the reading\'s premium, signed, to two decimals', /<td class="n nw-gap">\+3\.10%<\/td>/.test(rows[0].html) && /<td class="n nw-gap">-1\.20%<\/td>/.test(rows[1].html))
  check('both prices are the reading\'s own', rows[0].html.includes('$100.00') && rows[0].html.includes('$101.50'))
  check('a depth that is not a number sorts as 0 and never reaches the page as written', rowsOf(nowPage({ chains: { base: { ...chains.base, rows: [row('Q', A1, 0.01, { liquidity_usd: '"><script>' })] } }, market: {}, now: NOW, assets: { css: 'a', docsCss: 'b' } }))[0]?.depth === '0')
  check('pool depth is the reading\'s liquidity', rows[0].html.includes('$2.5M') && rows[1].html.includes('$40K'))
  check('the data a sort uses is the row\'s own: |gap|, depth, ticker, the reading\'s time', rows[1].gap === '0.012' && rows[1].depth === '40000' && rows[0].time === String(Date.parse('2026-12-05T14:45:00Z')))
  check('the reading\'s time is said as an age', rows[0].html.includes('15 min ago'))
  check(`with the market closed, an issuer price older than ${HELD_S} s is said to be held`, /held, 22 h ago/.test(rows[0].html) && !/held/.test(rows[2].html))
  const open = nowPage({ chains, market: { session: 'regular' }, impostors, sources, now: NOW, assets: { css: 'a', docsCss: 'b' } })
  check('with the market open, nothing is called held', !/held, /.test(open))
  check('each token links to its own passport by the issuer\'s ticker', /<a href="\.\/\?base=AAAc"><b>AAAc<\/b><\/a>/.test(rows[0].html))
  check('the issuer token is labelled Issuer-listed, with its address shortened and whole in the title', rows[0].html.includes('Issuer-listed') && rows[0].html.includes(`title="${A1}"`))
  check('a row with no premium, a premium that is not a number, or a malformed address is left out, never shown as 0%', rowsOf(nowPage({ chains: { base: { ...chains.base, rows: [row('X', A1, null), row('W', A3, NaN), row('Y', 'nope', 0.1), row('Z', A2, 0.02)] } }, market: {}, now: NOW, assets: { css: 'a', docsCss: 'b' } })).map((r) => r.ticker).join() === 'Z')
  check('the counts say how many are not ranked, from overview\'s own counts', /3 with a current price of 3 on the issuer's list; not ranked: 2 more, whose reading has no usable price or is old/.test(page))
  check('the sources are said in words, per chain, with the issuer list linked', page.includes('Issuer price: Coinbase NAV per token.') && page.includes('href="https://issuer.example/list"') && page.includes('On-chain price: the pools on the chain itself.'))
  check('an empty chain says so instead of an empty table', /No current reading on this chain right now\./.test(page))
}

console.log('look-alikes: a count, never their own text')
{
  const counts = lookalikeCounts(impostors.base)
  check('look-alikes are counted per issuer address', counts.get(A1) === 2 && !counts.has(A2))
  check('the count is shown on the token it imitates, and "none flagged" elsewhere', /2 look-alikes<\/a>/.test(rowsOf(page)[0].html) && /none flagged/.test(rowsOf(page)[1].html))
  check('no look-alike\'s own symbol, name or address reaches the page', !page.includes('GIVEAWAY') && !page.includes('evil') && !page.includes('AAAC') && !page.toLowerCase().includes(FAKE))
  const unloaded = nowPage({ chains, market: {}, impostors: { base: null }, now: NOW, assets: { css: 'a', docsCss: 'b' } })
  check('a look-alike list that is not loaded is said so, never shown as none flagged', /list not loaded/.test(unloaded) && !/none flagged|look-alikes?</.test(rowsOf(unloaded).map((r) => r.html).join('')))
  check('an item with no issuer address counts nowhere', lookalikeCounts([{ registry_address: null }, { registry_address: 'x' }, null]).size === 0)
}

console.log('facts, not advice')
{
  const never = (page.match(/<p class="nw-never">([^<]*)<\/p>/) || [])[1]
  check('the page says it is facts with their time and that Proof of Stock never trades, asks for a wallet or says what to do', never === 'Facts with their time and source, not advice. Proof of Stock never trades, never asks for a wallet, and never says what to do with a token.')
  const ADVICE = /\b(profit\w*|buy\w*|deals?|bargain\w*|cheap\w*|discount\w*|opportunit\w*|arbitrage\w*|undervalued|overvalued|recommend\w*|should|upside|steal|gain\w*)\b/i
  // The one sentence with "buy" in it is the owner's own (07.12), pinned word for word in apps/wallet-links.test.mjs:
  // it says where the token is not available and that the person acts in their own wallet. Only that exact sentence
  // is set aside, once; the same word anywhere else still fails.
  const words = main.replace('<p class="nw-wallet">' + COINBASE_NOTE + '</p>', ' ').replace(/<[^>]+>/g, ' ')
  check('no word of advice anywhere on the page',!ADVICE.test(words), (words.match(ADVICE) || [])[0])
  check('the page says a gap is not a price anyone can trade at', /It is not a price you can trade at/.test(main))
  check('a gap is drawn in plain text colour, not green or red', !/nw-gap (up|down)/.test(page) && /\.nw-gap \{ color: var\(--text\);/.test(read('./stocks-web/docs.css')))
  check('the page needs nothing the CSP forbids: no inline script, style or handler', !/<script(?![^>]*src=)|<style|\sstyle=|\son[a-z]+=/.test(page))
}

console.log('sorting, in the browser only')
{
  const js = read('./stocks-web/now.js')
  check('now.js reorders the rows it was sent, by their data- attributes', /getAttribute\('data-' \+ key\)/.test(js) && /body\.appendChild\(r\)/.test(js))
  check('now.js says each reading\'s age again against the reader\'s clock, from the row\'s own time', /td\.nw-time\[data-at\]/.test(js) && /Date\.now\(\) - at/.test(js) && /data-at="\d+"/.test(page))
  check('now.js asks nothing of the network and stores nothing', !/fetch\(|XMLHttpRequest|localStorage|sessionStorage|document\.cookie|innerHTML/.test(js))
  // A CSS escape that lost its backslash drew a missing glyph and "93" beside the sorted column (07.12).
  const css = read('./stocks-web/docs.css')
  check('the sorted column shows an arrow down, or up when ascending, as CSS escapes', css.includes(".nw-table th[aria-sort] button::after { content: ' \\2193';") && css.includes(".nw-table th[aria-sort=\"ascending\"] button::after { content: ' \\2191'; }") && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(css))
  check('the sort buttons name gap, depth, ticker and time, the gap one marked as the order sent', ['gap', 'depth', 'ticker', 'time'].every((k) => page.includes(`data-sort="${k}"`)) && /<th scope="col" class="n" aria-sort="descending"><button type="button" data-sort="gap">/.test(page))
}

console.log('served')
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'now-page-'))
  const app = createStocksWeb({ listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
  const { port } = await app.start(0, '127.0.0.1')
  try {
    const r = await fetch(`http://127.0.0.1:${port}/stocks/now`, { headers: { accept: 'text/html' } })
    const html = await r.text()
    check('GET /now: 200, a page under the site\'s CSP', r.status === 200 && /text\/html/.test(r.headers.get('content-type')) && r.headers.get('content-security-policy') === SECURITY_HEADERS['content-security-policy'])
    check('a browser keeps it no longer than /api/overview (max-age=60)', r.headers.get('cache-control') === 'public, max-age=60')
    check('the Now tab is current', /<a class="site-tab" href="\.\/now" aria-current="page">Now<\/a>/.test(html))
    check('Robinhood Chain hidden with the landing\'s switch', /<body class="dx no-rh">/.test(html) && /<section class="nw-chain rh-only" id="robinhood">/.test(page))
    check('it names now.js at its version, and now.js is served', /<script src="now\.js\?v=[0-9a-f]{12}" defer><\/script>/.test(html) && (await fetch(`http://127.0.0.1:${port}/stocks/now.js`)).status === 200)
    check('it has a canonical link and a description, like every page', /<link rel="canonical" href="https:\/\/proofofstock\.com\/now">/.test(html) && /<meta name="description" content="Every issuer-listed stock token/.test(html))
    check('no wallet connection in the page or its script', !/window\.ethereum|eth_requestAccounts|walletconnect/i.test(html + read('./stocks-web/now.js')))
    const sm = await (await fetch(`http://127.0.0.1:${port}/stocks/sitemap.xml`)).text()
    check('the sitemap lists /now', sm.includes('<loc>https://proofofstock.com/now</loc>'))
  } finally {
    await app.stop()
    fs.rmSync(root, { recursive: true, force: true })
  }
}

console.log('the numbers are overview()\'s, with every row')
{
  // overview() itself ranks and limits; /now asks it for every row (limit: Infinity), the API for its 12.
  const records = Array.from({ length: 15 }, (_, i) => ({ symbol: 'T' + i, address: '0x' + String(i).padStart(40, '0'), isin: 'X' + i, issuer: 'coinbase' }))
  const latest = new Map(records.map((r, i) => [r.address, { latest: { observed_at: '2026-12-05T14:45:00Z', premium: (i + 1) / 1000, liquidity_usd: 1e6 } }]))
  const window = { byToken: latest, loaded_at: NOW }
  const all = overview({ base: { records, window } }, { now: NOW, staleS: 1800, limit: Infinity })
  check('with limit Infinity, every priced token is a row, still largest gap first', all.base.rows.length === 15 && all.base.rows[0].symbol === 'T14')
  const web = read('./stocks-web.mjs')
  check('/now asks overview() for every row, at the same staleness as /api/overview', /overview\(byChain, \{ now: t, staleS: OVERVIEW_STALE_S, limit: Infinity \}\)/.test(web))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
