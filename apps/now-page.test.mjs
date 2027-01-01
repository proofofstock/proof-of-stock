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
import { REFERENCE_LAG_OPEN_S } from '../evm/core/stocks/passport.mjs'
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
  check('the gap is the reading\'s premium, signed, to two decimals, then the mark\'s slot', /<td class="n nw-gap" data-label="Chain vs issuer"><span class="nw-pct">\+3\.10%<\/span><span class="nw-mk"[^>]*>(?:<span aria-hidden="true">\*<\/span><span class="sr-only">[^<]*<\/span>)?<\/span><\/td>/.test(rows[0].html) && /<td class="n nw-gap" data-label="Chain vs issuer"><span class="nw-pct">-1\.20%<\/span><span class="nw-mk"[^>]*>(?:<span aria-hidden="true">\*<\/span><span class="sr-only">[^<]*<\/span>)?<\/span><\/td>/.test(rows[1].html))
  // Owner, 22.12: the column "does not look good". No pill in a row: every row has the mark's slot, "*" when its issuer
  // price is held since the close, empty otherwise, and the session is said once, in the table's caption.
  check('every row has exactly one mark slot, and no row has a session pill', rows.every((r) => (r.html.match(/class="nw-mk"/g) || []).length === 1) && !/mk-badge/.test(page))
  check('a row held since the close is marked "*"; one the issuer quoted ten minutes ago is not', /<span class="nw-mk" data-session="closed"[^>]*><span aria-hidden="true">\*<\/span>/.test(rows[0].html) && /<span class="nw-mk" aria-hidden="true"><\/span>/.test(rows.find((r) => r.ticker === 'CCCc').html))
  check('the session is said once, in the table\'s caption, and only where a row is marked', (page.match(/<caption class="nw-cap">/g) || []).length === 1 && /<caption class="nw-cap"><span class="nw-mk" aria-hidden="true">\*<\/span> Market closed: /.test(page))
  check('both prices are the reading\'s own', rows[0].html.includes('$100.00') && rows[0].html.includes('$101.50'))
  check('a depth that is not a number sorts as 0 and never reaches the page as written', rowsOf(nowPage({ chains: { base: { ...chains.base, rows: [row('Q', A1, 0.01, { liquidity_usd: '"><script>' })] } }, market: {}, now: NOW, assets: { css: 'a', docsCss: 'b' } }))[0]?.depth === '0')
  check('pool depth is the reading\'s liquidity', rows[0].html.includes('$2.5M') && rows[1].html.includes('$40K'))
  check('the data a sort uses is the row\'s own: |gap|, depth, ticker, the reading\'s time', rows[1].gap === '0.012' && rows[1].depth === '40000' && rows[0].time === String(Date.parse('2026-12-05T14:45:00Z')))
  check('the reading\'s time is said as an age', rows[0].html.includes('15 min ago'))
  check(`with the market closed, an issuer price older than ${HELD_S} s is said to be held`, /held, 22 h ago/.test(rows[0].html) && !/held/.test(rows[2].html))
  const open = nowPage({ chains, market: { session: 'regular' }, impostors, sources, now: NOW, assets: { css: 'a', docsCss: 'b' } })
  check('with the market open, nothing is called held', !/held, /.test(open))
  // Site audit, 24.12: with the market open, /now said the issuer's price "moves with it" while the passport (and the
  // terminal) said the same token's issuer price had not updated. One line for both: passport.mjs REFERENCE_LAG_OPEN_S.
  const lagRows = [row('LAGc', A1, 0.02, { reference_age_s: REFERENCE_LAG_OPEN_S + 1 }), row('EDGEc', A2, 0.01, { reference_age_s: REFERENCE_LAG_OPEN_S }), row('NEWc', A3, 0.005, { reference_age_s: 60 })]
  const at = (session) => nowPage({ chains: { base: { ...chains.base, rows: lagRows } }, market: { session }, impostors, sources, now: NOW, assets: { css: 'a', docsCss: 'b' } })
  const openLag = at('regular'), openRows = rowsOf(openLag)
  // The issuer price's line, then the mark's own line under it when there is one: "issuer $100.00 · 30 min ago / not updated".
  const refOf = (r) => { const m = r.html.match(/<span class="nw-sub nw-ref">([^<]*)<\/span>(?:<span class="nw-sub nw-lag"[^>]*>([^<]*)<\/span>)?<\/td>/); return m ? [m[1], m[2]].filter(Boolean).join(' / ') : '' }
  check(`market open: an issuer price ${REFERENCE_LAG_OPEN_S + 1} s old is marked "not updated"`, refOf(openRows[0]) === 'issuer $100.00 · 30 min ago / not updated', refOf(openRows[0]))
  check(`...one ${REFERENCE_LAG_OPEN_S} s old is not, nor a fresh one`, !/not updated/.test(openRows[1].html) && !/not updated/.test(openRows[2].html), refOf(openRows[1]))
  check('...the chain heading counts the marked rows, and no row is hidden or moved', openLag.includes(`. For 1 of 3, the issuer's price is more than ${REFERENCE_LAG_OPEN_S / 60} minutes old: part of the gap may be the market moving since.</p>`) && openRows.map((r) => r.ticker).join() === 'LAGc,EDGEc,NEWc')
  check('...and the open market is no longer said to move the issuer\'s price', openLag.includes('The US market is open. An issuer updates its price in steps, not trade by trade: check its age in each row.') && !/moves with it/.test(openLag))
  const shutLag = at('closed'), shutRows = rowsOf(shutLag)
  check(`market closed: "held" past ${HELD_S} s as before, "not updated" nowhere, and no lag count`, !/not updated/.test(shutLag) && !/minutes old: part of the gap/.test(shutLag) && !/held/.test(shutRows[0].html) && /held, 22 h ago/.test(rows[0].html))
  const shutOld = rowsOf(nowPage({ chains: { base: { ...chains.base, rows: [row('OLDc', A1, 0.02, { reference_age_s: HELD_S + 1 })] } }, market: { session: 'closed' }, now: NOW, assets: { css: 'a', docsCss: 'b' } }))[0]
  check('...an issuer price past the held line with the market closed is "held", never "not updated"', refOf(shutOld) === 'issuer $100.00 · held, 60 min ago', refOf(shutOld))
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
  check('the count is shown on the token it imitates, and "none flagged" elsewhere', /title="2 look-alikes flagged; opens the passport" aria-label="2 look-alikes flagged">2<\/a>/.test(rowsOf(page)[0].html) && /title="No look-alikes flagged" aria-label="No look-alikes flagged">0<\/span>/.test(rowsOf(page)[1].html))
  check('no look-alike\'s own symbol, name or address reaches the page', !page.includes('GIVEAWAY') && !page.includes('evil') && !page.includes('AAAC') && !page.toLowerCase().includes(FAKE))
  const unloaded = nowPage({ chains, market: {}, impostors: { base: null }, now: NOW, assets: { css: 'a', docsCss: 'b' } })
  check('a look-alike list that is not loaded is said so, never shown as none flagged', rowsOf(unloaded).every((r) => /title="Look-alike list not loaded">n\/a<\/span>/.test(r.html) && !/look-alikes? flagged|>\d+<\/(a|span)><\/td>\s*$/i.test(r.html)))
  check('an item with no issuer address counts nowhere', lookalikeCounts([{ registry_address: null }, { registry_address: 'x' }, null]).size === 0)
}

console.log('facts, not advice')
{
  const never = (page.match(/<p class="nw-never">([^<]*)<\/p>/) || [])[1]
  // Since 24.12 (audit): not "never says what to do with a token", which the API's do_not_buy contradicts.
  const NEVER_LINE = 'Facts with their time and source, not advice. Proof of Stock never trades, never asks for a wallet, and never says whether a stock is a good buy.'
  check('the page says it is facts with their time and that Proof of Stock never trades, asks for a wallet or says whether a stock is a good buy', never === NEVER_LINE)
  const ADVICE = /\b(profit\w*|buy\w*|deals?|bargain\w*|cheap\w*|discount\w*|opportunit\w*|arbitrage\w*|undervalued|overvalued|recommend\w*|should|upside|steal|gain\w*)\b/i
  // The sentences with "buy" in them: the owner's own (07.12), pinned word for word in apps/wallet-links.test.mjs, which
  // says where the token is not available and that the person acts in their own wallet; and the never line, pinned just
  // above, which says we never call a stock a good buy. Only those exact sentences are set aside, once each; the same
  // word anywhere else still fails.
  const words = main.replace('<p class="nw-wallet">' + COINBASE_NOTE + '</p>', ' ').replace('<p class="nw-never">' + NEVER_LINE + '</p>', ' ').replace(/<[^>]+>/g, ' ')
  check('no word of advice anywhere on the page',!ADVICE.test(words), (words.match(ADVICE) || [])[0])
  check('the page says a gap is not a price anyone can trade at', /It is not a price you can trade at/.test(main))
  check('a gap is drawn in plain text colour, not green or red', !/nw-gap (up|down)/.test(page) && /\.nw-gap \{ color: var\(--text\);/.test(read('./stocks-web/docs.css')))
  check('the page needs nothing the CSP forbids: no inline script, style or handler', !/<script(?![^>]*src=)|<style|\sstyle=|\son[a-z]+=/.test(page))
}

console.log('the table fits its box (owner, 08.12)')
{
  const css = read('./stocks-web/docs.css')
  const rows = rowsOf(page)
  const heads = [...(page.match(/<thead>[\s\S]*?<\/thead>/) || [''])[0].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((m) => m[1].replace(/<[^>]+>/g, ''))
  check('six columns: token, gap, one price column, depth, open in, look-alikes', heads.length === 6 && /^On-chain price/.test(heads[2]) && heads[4] === 'Open in' && heads[5] === 'Look-alikes' && !heads.includes('Issuer price') && rows.every((r) => (r.html.match(/<td\b/g) || []).length === 6), heads.join(' | '))
  check('the price cell holds the on-chain price, then when it was read, then the issuer price with its age', /<td class="n nw-px" data-label="On-chain price"><span class="nw-on">\$101\.50<\/span><span class="nw-sub">read <span class="nw-time" data-at="\d+">15 min ago<\/span><\/span><span class="nw-sub nw-ref">issuer \$100\.00 · held, 22 h ago<\/span><\/td>/.test(rows[0].html))
  check('the exchange links stand one under another, each a block', /<td class="nw-open" data-label="Open in"><a class="nw-out"[^>]*>Uniswap<\/a><a class="nw-out"[^>]*>Aerodrome<\/a><\/td>/.test(rows[0].html) && /\.nw-out \{ display: block; width: max-content;/.test(css))
  check('look-alikes are a count badge, its words in the title, never "N look-alikes" as text', /class="nw-tag nw-n warn"[^>]*>2<\/a>/.test(rows[0].html) && !/>\d+ look-alikes?</.test(page))
  check('every value cell names its column for the phone card', rows.every((r) => ['Chain vs issuer', 'On-chain price', 'Pool depth', 'Open in', 'Look-alikes'].every((l) => r.html.includes(`data-label="${l}"`))))
  // The widest a row can be, in the table's own type: 12.5 px monospace is 7.6 px a character at most, a cell pads
  // 8 px a side (12 at the table's edges). At a 1024 px window the box is 1024 less the page's 16 px a side and its
  // own 1 px border. Every cell's longest unbreakable line, summed, has to fit, with the largest numbers we print.
  const CH = 7.6, SUB = 11 / 12.5
  // Both sessions: the open market's "not updated, " is longer than the closed one's "held, " (site audit, 24.12).
  const worstAt = (session) => rowsOf(nowPage({ chains: { base: { ...chains.base, rows: [row('BRK.BCDEFGHI', A1, -9.9999, { dex_price_usd: 9876543.21, reference_price_usd: 9876543.21, reference_age_s: 99 * 86400, liquidity_usd: 999.9e6 })] } }, market: { session }, impostors: { base: Array.from({ length: 999 }, () => ({ registry_address: A1 })) }, now: NOW, assets: { css: 'a', docsCss: 'b' } }))[0].html
  const worst = [worstAt('closed'), worstAt('regular')].sort((a, b) => b.replace(/<[^>]+>/g, '').length - a.replace(/<[^>]+>/g, '').length)[0]
  // A screen reader's words (.sr-only) take no room on screen, so they are not measured.
  const cells = [...worst.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1].replace(/<span class="sr-only">[^<]*<\/span>/g, ''))
  const lineWidth = (html) => Math.max(...html.split(/(?=<span class="nw-(?:sub|addr)[ "])|(?=<a class="nw-out")/).map((part) => part.replace(/<[^>]+>/g, '').length * CH * (/^<span class="nw-(sub|addr)/.test(part) ? SUB : 1) + (/nw-tag/.test(part) ? 20 : 0)))
  const headWidth = (t) => Math.max(...t.split(' · ').map((x) => x.length)) * CH + 16
  const widths = cells.map((c, i) => Math.max(lineWidth(c), headWidth(['Token', 'Chain vs issuer ↓', 'issuer price under it · Read', 'Pool depth', 'Open in', 'Look-alikes'][i])) + 16)
  const total = widths.reduce((a, b) => a + b, 0) + 8
  check('the widest row we can print fits a 1024 px window, so it fits 1280 too', cells.length === 6 && total <= 1024 - 48 - 2, Math.round(total) + ' px: ' + widths.map(Math.round).join(' + '))
  // The sizes are steps of the shared type scale (style.css :root): the table takes the dense step, its small lines 2xs.
  const scale = (read('./stocks-web/style.css').match(/:root \{[^}]*\}/) || [''])[0]
  const step = (name) => { const v = scale.match(new RegExp(name + ': ([\\d.]+)rem;')); return v ? +v[1] * 16 : NaN }
  check('the type the estimate assumes is the table\'s own: 12.5 px, 8 px cell padding, 11 px small lines, the wide page', css.includes('.nw-table { width: 100%; border-collapse: collapse; font: var(--fs-table-dense)/1.45 var(--mono); }') && step('--fs-table-dense') === 12.5 && css.includes('.nw-table td { padding: 8px 8px;') && css.includes('.nw-addr, .nw-sub { display: block; color: var(--faint); font-size: var(--fs-2xs); }') && step('--fs-2xs') === 11 && css.includes('.nw-main { max-width: var(--w-wide); margin: 0 auto; padding: 36px 16px 20px; }'))
  const phone = (css.match(/@media \(max-width: 760px\) \{\n  \.nw-main[\s\S]*?\n\}/) || [''])[0]
  check('under 760 px a row is a card: cells are blocks, each under its column name, no sideways scroll', /\.nw-now tbody tr \{ display: grid;/.test(phone) && /\.nw-now td\[data-label\]::before \{ content: attr\(data-label\);/.test(phone) && /white-space: normal;/.test(phone) && /\.nw-now th\.nw-nosort, \.nw-th-t \{ display: none; \}/.test(phone))
  check('the card layout is this table\'s alone: the look-alike table on /token keeps its rows', /<table class="nw-table nw-now" data-sortable>/.test(page) && !/\n  \.nw-table (tbody|thead)/.test(phone) && !read('./stocks-token-page.mjs').includes('nw-now'))
  check('numbers line up: tabular figures in every cell', css.includes('.nw-table td { padding: 8px 8px; font-variant-numeric: tabular-nums;'))
  const js = read('./stocks-web/now.js')
  check('a sort button inside a header line still marks its own column', /var th = btn\.closest\('th'\)/.test(js))
}

console.log('the default order is the terminal\'s')
{
  const rows = [row('OLDc', A1, 0.05, { reference_held: true }), row('SMALc', A1.replace(/.$/, '1'), 0.001), row('WIDEc', A1.replace(/.$/, '2'), -0.01)]
  const html = nowPage({ chains: { base: { ...chains.base, rows } }, market: chains.market, now: NOW, assets: {} })
  const at = (s) => html.indexOf(s)
  check('current prices by the gap, then the old one under its subheading', at('data-ticker="WIDEc"') < at('data-ticker="SMALc"') && at('data-ticker="SMALc"') < at('Against an older Coinbase price') && at('Against an older Coinbase price') < at('data-ticker="OLDc"'), rowsOf(html).map((r) => r.ticker).join())
  check('...the header says which order is on, and marks no column as plainly sorted', html.includes('<span class="nw-sub nw-order">fresh first</span>') && !html.includes('aria-sort'))
  const nowJs = fs.readFileSync(new URL('./stocks-web/now.js', import.meta.url), 'utf8')
  check('a click takes the subheading and the note away before sorting', nowJs.indexOf(".querySelectorAll('.nw-older, .nw-order')") > 0 && nowJs.indexOf(".querySelectorAll('.nw-older, .nw-order')") < nowJs.indexOf('body.rows'))
  const clean = nowPage({ chains: { base: { ...chains.base, rows: [rows[1], rows[2]] } }, market: chains.market, now: NOW, assets: {} })
  check('with no old price there is no subheading and the gap column is marked', !clean.includes('nw-older') && !clean.includes('nw-order') && /nw-gap-h" aria-sort="descending"/.test(clean))
}

console.log('sorting, in the browser only')
{
  const js = read('./stocks-web/now.js')
  check('now.js reorders the rows it was sent, by their data- attributes', /getAttribute\('data-' \+ key\)/.test(js) && /body\.appendChild\(r\)/.test(js))
  check('now.js says each reading\'s age again against the reader\'s clock, from the row\'s own time', /querySelectorAll\('\.nw-time\[data-at\]'\)/.test(js) && /Date\.now\(\) - at/.test(js) && /data-at="\d+"/.test(page))
  check('now.js asks nothing of the network and stores nothing', !/fetch\(|XMLHttpRequest|localStorage|sessionStorage|document\.cookie|innerHTML/.test(js))
  // A CSS escape that lost its backslash drew a missing glyph and "93" beside the sorted column (07.12).
  const css = read('./stocks-web/docs.css')
  check('the sorted column shows an arrow down, or up when ascending, as CSS escapes', css.includes(".nw-table th[aria-sort] button::after { content: ' \\2193';") && css.includes(".nw-table th[aria-sort=\"ascending\"] button::after { content: ' \\2191'; }") && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(css))
  check('the sort buttons name gap, depth, ticker and time, the gap one marked as the order sent', ['gap', 'depth', 'ticker', 'time'].every((k) => page.includes(`data-sort="${k}"`)) && /<th scope="col" class="n nw-gap-h" aria-sort="descending"><button type="button" data-sort="gap">/.test(page))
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
    // Now left the bar for the footer with the home cut (owner, 24.12): no tab is marked here, and the footer links it.
    check('Now is no tab and none is marked current; the page\'s footer links it', !/class="site-tab"[^>]*>Now</.test(html) && !/aria-current="page"/.test((html.match(/<nav class="site-tabs"[\s\S]*?<\/nav>/) || [''])[0]) && /<a class="sf-link" href="\.\/now">Now<\/a>/.test(html))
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
