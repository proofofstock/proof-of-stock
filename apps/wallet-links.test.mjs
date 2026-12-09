// apps/wallet-links.test.mjs: "open in a wallet" (owner, 07.12). The one question this answers: can a link lead to
// anything other than the issuer's contract? Pins:
//   - walletLinks() gives links only for a token on the issuer's list, on Base, minted, with a well-formed address;
//     anything else gets none. Each link is exactly the exchange's documented form: https, its host, its path, these
//     parameters and no more, with the issuer's address as the token out and USDC on Base as the token in;
//   - a malformed address (a query, a fragment, a scheme, a short or long hex) never becomes a link;
//   - /now puts on each Base row exactly those links for that row's own address, and a look-alike's address is in no
//     link; Robinhood Chain rows carry only a copy button with the issuer's address, and the page says why;
//   - the passport card in app.js builds the same two links and says the same notes as the server module;
//   - the Coinbase note is the owner's sentence word for word.
//
// All fixtures here are synthetic. Run: node apps/wallet-links.test.mjs
import fs from 'node:fs'
import { walletLinks, USDC_BASE, COINBASE_NOTE, ROBINHOOD_NO_LINK } from './stocks-wallet-links.mjs'
import { nowPage } from './stocks-now-page.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')

const A1 = '0x' + 'a1'.repeat(20), A2 = '0x' + 'b2'.repeat(20), R1 = '0x' + 'c3'.repeat(20)
const FAKE = '0x' + 'ff'.repeat(20)
const UNI = (a) => `https://app.uniswap.org/swap?chain=base&inputCurrency=${USDC_BASE}&outputCurrency=${a}`
const AERO = (a) => `https://aerodrome.finance/swap?from=${USDC_BASE}&to=${a}&chain0=8453&chain1=8453`

console.log('walletLinks: only the issuer\'s token, only on Base, only the documented form')
{
  const l = walletLinks({ chain: 'base', address: A1, listed: true })
  check('an issuer-listed token on Base gets Uniswap and Aerodrome, in that order', l.map((x) => x.venue).join() === 'Uniswap,Aerodrome', JSON.stringify(l))
  check('...Uniswap: USDC on Base in, the issuer\'s address out, chain=base', l[0] && l[0].href === UNI(A1), l[0] && l[0].href)
  check('...Aerodrome: from USDC to the issuer\'s address, both sides on chain 8453', l[1] && l[1].href === AERO(A1), l[1] && l[1].href)
  check('an address in capitals is read as the same address, written in lower case', walletLinks({ chain: 'base', address: A1.toUpperCase().replace('0X', '0x'), listed: true })[0]?.href === UNI(A1))
  check('USDC on Base is the stablecoin it is', USDC_BASE === '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913')
  for (const [why, t] of [
    ['not on the issuer\'s list', { chain: 'base', address: A1, listed: false }],
    ['listed not said', { chain: 'base', address: A1 }],
    ['listed as a truthy word, not true', { chain: 'base', address: A1, listed: 'yes' }],
    ['Robinhood Chain', { chain: 'robinhood', address: A1, listed: true }],
    ['another chain', { chain: 'ethereum', address: A1, listed: true }],
    ['listed but not minted', { chain: 'base', address: A1, listed: true, minted: false }],
    ['USDC itself', { chain: 'base', address: USDC_BASE, listed: true }],
  ]) check(`no link: ${why}`, walletLinks(t).length === 0)
  for (const bad of [A1 + '&outputCurrency=' + FAKE, A1 + '#x', A1.slice(0, 41), A1 + '0', 'javascript:alert(1)', '0x' + 'g1'.repeat(20), ' ' + A1, A1 + '\n', null, undefined, 42]) {
    check(`no link for a malformed address: ${JSON.stringify(bad)}`, walletLinks({ chain: 'base', address: bad, listed: true }).length === 0)
  }
  check('called with nothing, it gives nothing', walletLinks().length === 0 && walletLinks({}).length === 0)
  // Every link it can give, parsed back: the exact host, path and parameters; nothing a browser could take elsewhere.
  const all = [A1, A2].flatMap((a) => walletLinks({ chain: 'base', address: a, listed: true }).map((x) => ({ a, ...x })))
  check('every link parses to https on app.uniswap.org/swap or aerodrome.finance/swap, with no user, port or fragment', all.length === 4 && all.every(({ href }) => {
    const u = new URL(href)
    return u.protocol === 'https:' && ['app.uniswap.org', 'aerodrome.finance'].includes(u.host) && u.pathname === '/swap' && !u.hash && !u.port && !u.username
  }))
  check('...and the token out is the issuer\'s address, the token in USDC, in every one', all.every(({ a, href }) => {
    const q = new URL(href).searchParams
    return (q.get('outputCurrency') || q.get('to')) === a && (q.get('inputCurrency') || q.get('from')) === USDC_BASE && [...q.keys()].length === (href.includes('uniswap') ? 3 : 4)
  }))
}

console.log('the notes')
{
  check('the Coinbase note is the owner\'s sentence, word for word', COINBASE_NOTE === 'Coinbase tokenized stocks are available only outside the US; you buy in your own wallet.')
  check('the Robinhood Chain note says there is no link, why, and what to do instead', /^No swap link on Robinhood Chain: no exchange documents one for it yet, so none is built here\. Copy the issuer's address into your own wallet instead\.$/.test(ROBINHOOD_NO_LINK))
}

console.log('/now: the links on each row')
{
  const row = (symbol, address, premium) => ({ symbol, name: symbol + ' Inc', address, isin: 'US000' + symbol, observed_at: '2026-12-05T14:45:00Z', premium, dex_price_usd: 101.5, reference_price_usd: 100, reference_age_s: 600, liquidity_usd: 2500000 })
  const chains = {
    base: { issuer: 'coinbase', listed: 2, unpriced: 0, stale: 0, newest_reading_at: '2026-12-05T14:45:00Z', rows: [row('AAAc', A1, 0.03), row('BBBc', A2, -0.01)] },
    robinhood: { issuer: 'robinhood', listed: 1, unpriced: 0, stale: 0, newest_reading_at: '2026-12-05T14:45:00Z', rows: [row('RRR', R1, 0.02)] },
  }
  const impostors = { base: [{ address: FAKE, registry_address: A1, symbol: 'AAAc', name: 'x' }], robinhood: [] }
  const page = nowPage({ chains, market: { session: 'regular' }, impostors, now: Date.parse('2026-12-05T15:00:00Z'), assets: { css: 'a', docsCss: 'b' } })
  const section = (c) => (page.match(new RegExp(`<section class="nw-chain[^"]*" id="${c}">[\\s\\S]*?</section>`)) || [''])[0]
  const rows = (html) => [...html.matchAll(/<tr data-gap="[^"]*" data-depth="[^"]*" data-ticker="([^"]*)"[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => ({ ticker: m[1], html: m[2] }))
  const hrefs = (html) => [...html.matchAll(/<a class="nw-out" href="([^"]*)" target="_blank" rel="noopener noreferrer">([^<]*)<\/a>/g)].map((m) => ({ href: m[1].replace(/&amp;/g, '&'), venue: m[2] }))
  const base = rows(section('base'))
  check('each Base row opens in Uniswap and Aerodrome, at that row\'s own address', base.length === 2 && base.every((r, i) => {
    const a = [A1, A2][i], h = hrefs(r.html)
    return h.length === 2 && h[0].venue === 'Uniswap' && h[0].href === UNI(a) && h[1].venue === 'Aerodrome' && h[1].href === AERO(a)
  }), JSON.stringify(base.map((r) => hrefs(r.html))))
  check('a look-alike\'s address is in no link and nowhere on the page', !page.toLowerCase().includes(FAKE))
  check('every link to an exchange on the page is one of those, opened apart with no referrer', (page.match(/app\.uniswap\.org|aerodrome\.finance/gi) || []).length === 4 && hrefs(page).length === 4)
  check('the Base table says the owner\'s note once', section('base').split(COINBASE_NOTE).length === 2)
  const rh = rows(section('robinhood'))
  check('a Robinhood Chain row has no link out, only a button to copy the issuer\'s address', rh.length === 1 && hrefs(rh[0].html).length === 0 && rh[0].html.includes(`<button type="button" class="nw-copy" data-copy="${R1}"`))
  check('...and the section says why there is no link', section('robinhood').includes(ROBINHOOD_NO_LINK.replace(/'/g, '&#39;')) && !section('robinhood').includes(COINBASE_NOTE))
  check('a column header names the links', /<th scope="col" class="nw-nosort">Open in<\/th>/.test(page))
  check('the copy button holds the address in lower case, as now.js checks it', /data-copy="0x[0-9a-f]{40}"/.test(page) && !/data-copy="[^"]*[A-F]/.test(page))
  // A row whose address is not a plain address (outside review, 07.12): it is dropped, so nothing of it reaches a link,
  // a button or an attribute, and an upper-case address is written in lower case.
  const hostile = ['0x" onmouseover="x', '<img src=x>', R1 + '"><u>XSSMARK', 'javascript:alert(1)']
  const mixed = '0x' + 'C3'.repeat(20)
  const hp = nowPage({ chains: { base: { issuer: 'coinbase', rows: hostile.map((a, i) => row('H' + i, a, 0.01)) }, robinhood: { issuer: 'robinhood', rows: [...hostile.map((a, i) => row('J' + i, a, 0.01)), row('RRR', mixed, 0.02)] } },
    market: {}, impostors: {}, now: Date.parse('2026-12-05T15:00:00Z'), hideRh: false, assets: { css: 'a', docsCss: 'b' } })
  check('a row with a malformed address is dropped from both tables', !/data-ticker="[HJ]\d"/.test(hp) && rows(hp).length === 1)
  check('...nothing of it reaches the page as markup or an attribute', !/onmouseover|<img|XSSMARK|javascript:/i.test(hp), (hp.match(/onmouseover|<img|XSSMARK|javascript:/i) || [])[0])
  check('...and an upper-case address is copied in lower case', hp.includes('data-copy="' + mixed.toLowerCase() + '"'))
  const baseBad = nowPage({ chains: { base: { issuer: 'coinbase', rows: [row('UUUc', USDC_BASE, 0.01)] } }, market: {}, impostors: {}, now: Date.parse('2026-12-05T15:00:00Z'), assets: { css: 'a', docsCss: 'b' } })
  check('a Base row that gets no link shows nothing in its place, not a copy button', !/nw-copy|nw-out/.test(baseBad) && /<td class="nw-open" data-label="Open in"><\/td>/.test(baseBad))

  const js = read('./stocks-web/now.js')
  check('now.js copies only a well-formed address, and only on a press', /var ADDRESS = \/\^0x\[0-9a-f\]\{40\}\$\//.test(js) && /var a = String\(b\.getAttribute\('data-copy'\) \|\| ''\)\.toLowerCase\(\)\n/.test(js) && /if \(!ADDRESS\.test\(a\) \|\| !navigator\.clipboard\) return/.test(js) && /navigator\.clipboard\.writeText\(a\)/.test(js))
  check('now.js still asks nothing of the network', !/fetch\(|XMLHttpRequest|sendBeacon|window\.open|location\s*=/.test(js))
}

console.log('the passport card builds the same links and says the same notes')
{
  const app = read('./stocks-web/app.js')
  const fn = (app.match(/  function swapBox \(p\) \{[\s\S]*?\n  \}\n/) || [''])[0]
  const constOf = (name) => { const m = app.match(new RegExp(`const ${name} = '((?:[^'\\\\]|\\\\.)*)'\\n`)); return m ? m[1].replace(/\\'/g, "'") : null }
  check('USDC, the Coinbase note and the Robinhood Chain note in app.js are the module\'s own', constOf('USDC_BASE') === USDC_BASE && constOf('COINBASE_NOTE') === COINBASE_NOTE && constOf('ROBINHOOD_NO_LINK') === ROBINHOOD_NO_LINK)
  // The card's two links, built by the card's own code for an address, are the module's two links.
  const build = (src, a) => Function('USDC_BASE', 'a', `return ${src}`)(USDC_BASE, a)
  const uniSrc = (fn.match(/const uniswap = ([^\n]*)\n/) || [])[1]
  const aeroSrc = (fn.match(/const href = ([^\n]*)\n/) || [])[1]
  const mod = walletLinks({ chain: 'base', address: A1, listed: true })
  check('the card\'s Uniswap link is the module\'s', uniSrc && build(uniSrc, A1) === mod[0].href, uniSrc)
  check('the card\'s Aerodrome link is the module\'s', aeroSrc && build(aeroSrc, A1) === mod[1].href, aeroSrc)
  check('the card links from the passport\'s own address, lower-cased, after the same address check', /const a = String\(p\.address\)\.toLowerCase\(\)\n/.test(fn) && /!\/\^0x\[0-9a-fA-F\]\{40\}\$\/\.test\(String\(p\.address\)\)\) return null/.test(fn))
  check('the card is drawn only on the issuer-listed card, never beside a look-alike', /return h\('div', \{ class: 'card is-ok' \},[\s\S]*?officialLinks\(p\),\n      swapBox\(p\),/.test(app) && (app.match(/swapBox\(p\)/g) || []).length === 1)
  check('no other place in app.js links to an exchange\'s swap', (app.match(/app\.uniswap\.org|aerodrome\.finance\/swap/g) || []).length === 2)
}

console.log('the docs\' "Stay safe" promises stay true')
{
  // A link opens the exchange's own screen; the person picks the amount and signs there. Nothing here buys, sells or
  // swaps, and no wallet is connected: the promises stand word for word.
  const docs = read('./stocks-docs.mjs')
  // Since the Buy skill (owner, 08.12) the card says our servers never trade for you or hold your keys, and the skill
  // buys only the stock you name, on your machine.
  check('"Hold your keys or your funds", "Buy what you didn\'t ask for", "Sell a token", "Tell you what to buy" are all still promised', [
    "['Hold your keys or your funds.', 'Our servers never trade for you or touch your money. The Buy skill runs on your machine.']",
    "['Buy what you didn\\'t ask for.', 'Only the stock you name. In limit mode, only up to the limit you sign, and you can revoke it.']",
    "['Sell a token.', 'There is no Proof of Stock token. Any one is fake.']",
    "['Tell you what to buy.', 'Facts with their time and source. Not advice.']",
  ].every((x) => docs.includes(x)))
  const mod = read('./stocks-wallet-links.mjs')
  check('the link module builds strings only: no request, no wallet, no transaction', !/fetch\(|XMLHttpRequest|ethereum|eth_|walletconnect|signTransaction|sendTransaction/i.test(mod.replace(/^\/\/.*$/gm, '')))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
