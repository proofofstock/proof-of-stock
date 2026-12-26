// apps/pricing-page.test.mjs: /pricing and /terms (18.12: x402 catalogues check for both). Every price on /pricing is
// the one /openapi.json and the x402 configuration hold, never a copy (since 22.12, v4, /openapi.json is linked, not listed); the free limits are the limiter's constants; the
// 30-day key is KEY_TERMS, planned. /terms is docs/legal.md's own page word for word; /legal moves to it. Both are in
// the footer, the sitemap and llms.txt, and the OpenAPI document names /terms.
//
// Run: node apps/pricing-page.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb, llmsTxt, FREE_PER_MINUTE, PASS_COOLDOWN_MIN, PASSPORT_UNITS, PAID_VERIFY_BATCH, SIMULATE_UNITS, SIMULATE_WALLET_UNITS } from './stocks-web.mjs'
import { MAX_VERIFY_BATCH, ADDRESSES_PER_UNIT } from './stocks-mcp-http.mjs'
import { SCAN_UNITS } from './stocks-wallet-scan.mjs'
import { KEY_TERMS, KEY_PRICE_USDC, KEY_WINDOW_DAYS, PUBLIC_WINDOW_DAYS, keyTermsOf } from './stocks-impostors-public.mjs'
import { SERIES_CREDITS_PER_PASS, SERIES_COST_PER_DAY } from './stocks-series.mjs'
import { paidRoutesOf, pricingPage, spanOf, scanDailyText, nodeShareText } from './stocks-pricing-page.mjs'
import { SCAN_DAILY_WALLETS } from './scan-daily-cap.mjs'
import { openApiOf } from './x402-discovery.mjs'
import { SOLD_UNITS_PER_MINUTE, SOLD_KEY_DAYS } from './partner-keys.mjs'
import { FREEZE_AFTER } from './stocks-key-session.mjs'
import { PAID_VERIFY_BATCH as KEY_PAID_BATCH, KEY_SERIES_WINDOW_MIN } from './key-opens.mjs'
import { NODE_PAID_RESERVE_PCT } from './stocks-simulate.mjs'
import { FOOT_COLUMNS, siteFoot } from './stocks-nav.mjs'
import { RELEASE_PAGES } from './stocks-seo.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-pricing-'))
// A price no test elsewhere uses, so a number copied into the page could not pass for the configured one.
// It keeps what the server gave it: the purchase pacing the page states must be the one the module was given.
let given = /** @type {any} */ (null)
const fake = (/** @type {any} */ o) => (o && (given = o), { enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.037, passMinutes: 13, passRate: 777, description: 'a pass',
  pausedUntil: () => 0, passActive: () => false, passRateOf: () => null, accepts: () => null, purchase: async () => ({ ok: false }) })
const serve = async (x402Module, fn, extra = {}) => {
  const app = createStocksWeb({ listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module, ...extra })
  const { port } = await app.start(0, '127.0.0.1')
  try { return await fn(`http://127.0.0.1:${port}/stocks`) } finally { await app.stop() }
}
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ')

// The footer first, before any server starts: it needs none, and since 23.12 the landing's footer row refuses to build
// without a link it names (apps/stocks-landing-foot.mjs), so a Pricing link taken out of the footer stops the server at
// start. Read after a server, this check never printed, and the lock on it (tests/locks/terms-pricing-nav) caught only
// that refusal. Columns are found by their heading, not their place.
console.log('the footer')
{
  const company = Object.fromEntries((FOOT_COLUMNS.find((c) => c.label === 'Company')?.links || []).map((l) => [l.label, l.href]))
  const foot = siteFoot()
  check('the footer links Pricing and Terms', company.Pricing === 'pricing' && company.Terms === 'terms' && foot.includes('href="./pricing">Pricing</a>') && foot.includes('href="./terms">Terms</a>'), foot.match(/href="[^"]*(?:pricing|terms)"[^<]*/g)?.join(' '))
}
try {
  console.log('/pricing with passes on')
  await serve(fake, async (b) => {
    const r = await fetch(b + '/pricing')
    const page = await r.text(), words = text(page)
    const openapi = await (await fetch(b + '/openapi.json')).json()
    const paid = Object.entries(openapi.paths).flatMap(([p, ops]) => Object.entries(ops).filter(([, op]) => op && op['x-payment-info']).map(([m, op]) => ({ method: m.toUpperCase(), path: p, amount: String(op['x-payment-info'].price.amount) })))
    check('GET /pricing is a page: 200, text/html', r.status === 200 && /text\/html/.test(r.headers.get('content-type')))
    check('/openapi.json sells at least the pass and History', paid.some((p) => p.path === '/api/pass') && paid.some((p) => p.path === '/api/history/series'), JSON.stringify(paid.map((p) => p.path)))
    // v4 (owner, 22.12): the list of every paid call left the page; /openapi.json is linked from its foot, and the price
    // the page shows is the one /openapi.json and the 402 carry.
    const passCard = (/<section class="pr-tier pr-pass" id="pass"[\s\S]*?<\/section>/.exec(page) || [''])[0]
    const passPaid = paid.find((p) => p.path === '/api/pass')
    check('the pass\'s price on the page is the one /openapi.json sells it at, and the x402 configuration\'s', passPaid && Number(passPaid.amount) === fake().priceUsd && passCard.includes(`<b>${passPaid.amount}</b>`) && words.includes(`with a price: ${passPaid.amount} USDC.`), passPaid && passPaid.amount)
    check('the foot links /openapi.json and the Pay per call guide, and says prices are USDC on Base and not investment advice',
      /<p class="st-note pr-foot">Prices in USDC on Base\. Not investment advice\. · <a href="openapi\.json">openapi\.json<\/a> · <a href="docs\/how-to\/pay-per-call\.md">Pay per call guide<\/a>/.test(page))
    check('no table of paid calls is left on the page', !/<tr data-price/.test(page) && !page.includes('id="paid"'))
    check('the pass\'s minutes and rate are the x402 configuration\'s', words.includes(`${fake().passMinutes}-minute pass busy agents`) && words.includes(`${fake().passRate} units a minute for ${fake().passMinutes} minutes`))
    check('History\'s credits are the series module\'s: a month of one token by the day, a week by the hour', words.includes("History: one token's premium and depth, a month by the day or a week by the hour") && SERIES_CREDITS_PER_PASS / SERIES_COST_PER_DAY.day >= 28 && Math.floor(SERIES_CREDITS_PER_PASS / SERIES_COST_PER_DAY.hour) === 7 && spanOf(31) === 'a month' && spanOf(7) === 'a week' && spanOf(9) === '9 days')
    check('...and room kept for live quotes, the paid reserve of the node budget, said in the questions, no longer on the card (23.12)', NODE_PAID_RESERVE_PCT > 0 && words.includes('Room is kept for live quotes when the node is busy') && !passCard.includes('live quotes'))
    // 23.12 (owner: the row half as tall): the pass card keeps three lines.
    check('the pass card keeps three lines', (passCard.match(/<li>/g) || []).length === 3, String((passCard.match(/<li>/g) || []).length))
    check('the pass is for the address that paid', words.includes(`${fake().passRate} units a minute for ${fake().passMinutes} minutes, for the address that paid`))
    check('the free limits are the limiter\'s constants',
      words.includes(`${FREE_PER_MINUTE} units in any 60 seconds`) && words.includes(`up to ${MAX_VERIFY_BATCH} addresses`) && words.includes(`up to ${PAID_VERIFY_BATCH} addresses`))
    // The units table, folded under the calculator, row by row against the limiter's constants.
    const unitRows = [...page.matchAll(/<tr data-units="(\d+)"><td>([^<]*)<\/td>[\s\S]*?<td class="n">([^<]*)<\/td><\/tr>/g)].map((m) => ({ units: Number(m[1]), what: m[2], shown: m[3] }))
    const want = [[1, '1 unit'], [Math.ceil(MAX_VERIFY_BATCH / ADDRESSES_PER_UNIT), `1 unit per ${ADDRESSES_PER_UNIT} addresses`], [PASSPORT_UNITS, `${PASSPORT_UNITS} units`], [SIMULATE_UNITS, `${SIMULATE_UNITS} units`], [SIMULATE_WALLET_UNITS, `${SIMULATE_WALLET_UNITS} units`], [SCAN_UNITS, `${SCAN_UNITS} units`]]
    check('the units table: every call\'s units are the limiter\'s constants, and the calculator\'s choices carry the same',
      unitRows.length === want.length && want.every(([u, t], i) => unitRows[i].units === u && unitRows[i].shown === t) &&
      [...page.matchAll(/<input type="radio" name="kind" value="[a-z]+" data-units="(\d+)"/g)].map((m) => Number(m[1])).join() === [1, PASSPORT_UNITS, SIMULATE_UNITS, SCAN_UNITS].join() && page.includes(` data-units-wallet="${SIMULATE_WALLET_UNITS}"`), JSON.stringify(unitRows))
    check('...the table is folded, closed, under the calculator', /<\/section>\s*<details class="pr-fold" id="units">\s*<summary>What a call costs, in units<\/summary>/.test(page) && page.indexOf('id="calc"') < page.indexOf('id="units"'))
    // The FREE card (owner's layout, 22.12): the card the eye lands on first, first in the row, its limit the constant's.
    const freeCard = (/<section class="pr-tier pr-free" id="free"[\s\S]*?<\/section>/.exec(page) || [''])[0]
    // And from whatever figure the server hands in: 37 is no constant, so a limit written into the card shows here.
    const odd = pricingPage({ version: '0', assets: { css: 'a', docsCss: 'b' }, limits: { freePerMinute: 37, passportUnits: 1, simulateUnits: 1, simulateWalletUnits: 1, scanUnits: 1, maxBatch: 1, paidBatch: 1, addressesPerUnit: 1 }, pass: null })
    check('the FREE card shows the free limit from the constant', odd.includes('<b data-free-limit>37 units</b> in any 60 seconds') && freeCard.includes(`<b data-free-limit>${FREE_PER_MINUTE} units</b> in any 60 seconds`) && /<p class="pr-big">FREE<\/p>/.test(freeCard) && text(freeCard).includes('0 USDC · no key · no wallet') && freeCard.includes('<a class="pr-go pr-go-ok" href="#calc">Will my agent fit?</a>'), text(freeCard).slice(0, 200))
    check('...and it is the first card of the three', page.indexOf('id="free"') > 0 && page.indexOf('id="free"') < page.indexOf('id="pass"') && page.indexOf('id="pass"') < page.indexOf('id="key"'))
    check('the pass card: its price, no gas from the payer, its rate, paid batch and History from the configuration and constants',
      passCard.includes(`<b>${fake().priceUsd}</b>`) && text(passCard).includes('USDC no gas from you') && words.includes(`Batch check of up to ${PAID_VERIFY_BATCH} addresses`) && passCard.includes('href="#pay">How an agent pays</a>'))
    // The calculator's figures are the page's data- attributes, written from the same constants; its rule in words too.
    const form = (page.match(/<form class="pr-calc-form"[^>]*>/) || [''])[0]
    const perHour = Math.round((60 / fake().passMinutes) * fake().priceUsd * 1e6) / 1e6
    // The most one address can spend on passes in a day: one pass per pass-length, all day (a live pass sells no second).
    const dayMax = Math.round(fake().priceUsd * 24 * 60 / fake().passMinutes * 1e6) / 1e6
    check('the calculator reads the limiter and the configuration from the page, hidden until its script runs, with the rule in words beside it',
      form.includes(`data-free="${FREE_PER_MINUTE}"`) && odd.includes('data-free="37"') && form.includes(`data-pass-rate="${fake().passRate}"`) && form.includes(`data-pass-usd="${fake().priceUsd}"`) && form.includes(`data-pass-minutes="${fake().passMinutes}"`) && form.includes(`data-max-batch="${MAX_VERIFY_BATCH}"`) && / hidden>$/.test(form) &&
      words.includes(`Up to ${FREE_PER_MINUTE} units a minute is free. Past that, a pass: ${fake().priceUsd} USDC for ${fake().passMinutes} minutes at up to ${fake().passRate} units a minute, so about ${perHour} USDC for each busy hour. Over ${fake().passRate} units a minute: not sold today.${text(scanDailyText({ wallets: SCAN_DAILY_WALLETS, mode: 'shadow' }))} Write to hello@proofofstock.com .`) && /<script src="pricing\.js\?v=[0-9a-f]+" defer><\/script>/.test(page), form)
    check('...and the line under it, one sentence (23.12): add up the units, the free and pass limits from the configuration, for one IP address (an IPv6 /56)',
      words.includes(`Mixed calls? Add up the units (free is ${FREE_PER_MINUTE} in any 60 seconds, a pass ${fake().passRate} for one IP address, one /56 on IPv6) and leave room for bursts.`))
    check('the meter: free, the pass and talk to us, at the configuration\'s limits', words.includes(`Free · 0\u2013${FREE_PER_MINUTE} Pass · ${FREE_PER_MINUTE + 1}\u2013${fake().passRate} Talk to us`))
    // 24.12, an outside test: the hero's free rate is token checks' (a passport or a simulated buy costs more), the
    // estimate takes busy minutes as runs, and History is priced apart from it.
    check('the hero says one token check a second is free, not any call', words.includes('One token check a second, free.') && !words.includes('One check a second'))
    check('under the calculator: busy minutes are taken as runs, scattered ones cost up to a pass each, and History is apart, with what a pass buys of it',
      words.includes(`Assumes busy minutes come in runs; scattered busy minutes may each need a pass (${fake().priceUsd} USDC).`) && words.includes(`History is priced apart: one pass = one token's history, ${spanOf(Math.floor(SERIES_CREDITS_PER_PASS / SERIES_COST_PER_DAY.day))} daily or ${spanOf(Math.floor(SERIES_CREDITS_PER_PASS / SERIES_COST_PER_DAY.hour))} hourly.`))
    // In shadow the node share refuses nothing, so nothing is said; enforced, one short line (review of #752: simpler).
    check('beside the simulated buys, the node\'s share: said only once it is enforced, in one line from NODE_CLIENT_SHARE', nodeShareText('shadow') === '' && nodeShareText('off') === '' && !words.includes('of the node; past that') && nodeShareText('enforce') === 'On a busy minute one caller gets at most a quarter of the node; past that, a 503 for up to a minute.')
    check('the three x402 steps: 402 with the price, sign (no gas from you), 200', /402 Past free, the call answers 402/.test(words) && /sign The client signs that amount in USDC on Base\. No gas from you\./.test(words) && /200 It sends the call again and gets the answer Paid in full, or not at all\./.test(words))
    check('how to pay: GET /api/pass up front, or the first refused call buys it; the how-to linked', words.includes('Buy a pass up front with GET /api/pass , or let the first refused call buy it.') && page.includes('href="docs/how-to/pay-per-call.md"'))
    // The questions, each true to the code: a pass or a key is granted only from a confirmed on-chain receipt
    // (evm/core/stocks/x402.mjs grant, from settledFrom(receipt)); a retry with the same payment is never charged twice
    // (its pending and unknown answers); the payer signs an EIP-3009 transfer that the settler sends and pays gas for.
    const qa = [...page.matchAll(/<details class="pr-q"><summary>([^<]*)<\/summary><p>([^<]*)<\/p><\/details>/g)].map((m) => [m[1].replace(/&#39;/g, "'"), m[2].replace(/&#39;/g, "'")])
    check('the purchase pacing the questions state is the one the payment module is given (PASS_COOLDOWN_MIN)', given && given.purchaseCooldownMs === PASS_COOLDOWN_MIN * 60e3, JSON.stringify(given && given.purchaseCooldownMs))
    check('the questions, in order, each answered as the code does it', JSON.stringify(qa) === JSON.stringify([
      ['What is x402?', 'An open standard for paying for an API call over plain HTTP: the server answers 402 with a price, the client pays in USDC and sends the call again.'],
      ['Who pays the gas?', `Not you. You sign a USDC transfer; whoever settles it, our own wallet or the x402 facilitator, sends it to the chain and pays the gas. ${fake().priceUsd} USDC is ${fake().priceUsd} USDC.`],
      ['What if a payment fails?', 'Nothing moves and nothing is unlocked: a pass or a key is issued only once its payment is confirmed on chain. If that is slow, the answer says so, and the same request with the same payment is never charged twice.'],
      ['What happens at the limit?', `Past ${FREE_PER_MINUTE} units in 60 seconds, a call answers 402 with the pass offer: an x402 client pays it and goes on. Without one, wait: the minute slides, and units free up within 60 seconds. Nothing is charged unless your client signs.`],
      ['Can my agent overspend?', `Except on History, no call charges again while a pass is live: one address buys at most one pass per ${fake().passMinutes} minutes, ${dayMax} USDC a day, running flat out. On History, once a pass's credits are spent, a new pass adds ${fake().passMinutes} minutes to the live one, at most one pass every ${PASS_COOLDOWN_MIN} minutes from one address or one wallet. History and the 30-day key are bought only by a call for them, and only what your client signs is paid.`],
      ['My agent runs from many IP addresses?', `Each address (on IPv6, each /56 network) has its own free ${FREE_PER_MINUTE} units, and a pass covers only the address that paid it. One wallet buys at most one pass every ${PASS_COOLDOWN_MIN} minutes and a pass lasts ${fake().passMinutes}, so one wallet keeps ${Math.floor(fake().passMinutes / PASS_COOLDOWN_MIN)} addresses paid; more need more wallets.`],
      ['Does paying help when the node is busy?', 'Yes. Room is kept for live quotes when the node is busy: a share of the node\'s answers each minute goes only to callers with a live pass or a key.'],
      ['My agent uses MCP and can\'t pay.', 'Buy a pass from the same address with any x402 client at /api/pass. It covers the MCP server too.'],
      ['Several workers on one key?', `Start one session and share its token. A new session ends the old one, and more than ${FREEZE_AFTER} takeovers in an hour freeze the key.`],
      ['I have no crypto wallet.', 'You don’t need one for the free tier, the website or the MCP server. To pay, use a plain wallet (an EOA) holding USDC on Base: a contract (smart) wallet can be refused, and can’t use the 30-day key.'],
    ]), JSON.stringify(qa))
    check('the 30-day key: planned, not on sale, in KEY_TERMS\' own words', words.includes('30-day key not on sale yet') && words.includes(KEY_TERMS) && words.includes(`${KEY_PRICE_USDC} USDC once, when it goes on sale`) && words.includes('Not sold today.') && !page.includes('class="pr-ways"'))
    {
      const on = pricingPage({ version: '0', assets: { css: 'a', docsCss: 'b', beacon: 'c' }, limits: { freePerMinute: 1, passportUnits: 1, simulateUnits: 1, simulateWalletUnits: 1, scanUnits: 1, maxBatch: 1, paidBatch: 1, addressesPerUnit: 1 }, keySale: { usd: KEY_PRICE_USDC, path: '/api/key30' } })
      check('...the FAQ says the 30-day key is one shared limit for many addresses only while it is sold (review, 23.12)', text(pricingPage({ version: '0', assets: { css: 'a', docsCss: 'b', beacon: 'c' }, pass: fake(), limits: { freePerMinute: 1, passportUnits: 1, simulateUnits: 1, simulateWalletUnits: 1, scanUnits: 1, maxBatch: 1, paidBatch: 1, addressesPerUnit: 1 }, keySale: { usd: KEY_PRICE_USDC, path: '/api/key30' } })).includes(`A 30-day key is one shared ${SOLD_UNITS_PER_MINUTE} units a minute for all of them.`) && !page.includes('A 30-day key is one shared'))
      check('the 30-day key on sale: one payment, its price once, what it opens, never "not sold"',
        text(on).includes(`30-day key one payment ${SOLD_UNITS_PER_MINUTE} units a minute, from any address ${KEY_PRICE_USDC} USDC, once · ${SOLD_KEY_DAYS} days One shared limit, wherever your agent runs Look-alike cases ${PUBLIC_WINDOW_DAYS + 1} to ${KEY_WINDOW_DAYS} days old, live signals, webhooks The paying wallet signs a session every hour. Plain wallets only`) && on.includes(`<p class="pr-what">${SOLD_UNITS_PER_MINUTE} units a minute, from any address</p>`) && !/not on sale|Not sold today/.test(on), text(on).slice(0, 0) + text((/<section[^>]*id="key"[\s\S]*?<\/section>/.exec(on) || [''])[0]).slice(0, 500))
      // 23.12 (owner: the row half as tall): the key card keeps its title, rate, price, three lines and two buttons; what
      // else it opens, the two ways to buy it and its terms sit in a fold right under the row.
      const keyCard = (/<section[^>]*id="key"[\s\S]*?<\/section>/.exec(on) || [''])[0]
      check('...the key card itself: three lines and the two buttons, nothing else; the note, the ways and the terms in a fold under the row, before the calculator',
        (keyCard.match(/<li>/g) || []).length === 3 && !/pr-key-note|pr-ways|pr-terms|<details/.test(keyCard) && /<\/div>\s*(?:<p class="pr-who">[^<]*<\/p>)?\s*<details class="pr-fold pr-keyfold" id="key-how">\s*<summary>How to buy the 30-day key<\/summary>/.test(on) &&
        on.indexOf('id="key-how"') > on.indexOf('id="key"') && on.indexOf('id="key-how"') < on.indexOf('id="calc"') && /<details class="pr-fold pr-keyfold" id="key-how">\s*<summary>The 30-day key's terms<\/summary>/.test(page), keyCard.slice(0, 300))
      check('...and what else it opens, said in the fold from key-opens: the paid batch and History on the key\'s own window, no pass needed', text(page).includes(`It also opens what a pass opens, with no pass bought: batches of up to ${KEY_PAID_BATCH} addresses, and History, ${SERIES_CREDITS_PER_PASS} token-days every ${KEY_SERIES_WINDOW_MIN} minutes. No renewal: a new key after ${SOLD_KEY_DAYS} days.`) && !text(page).includes('still take a'))
      // Two ways to pay (owner's layout, 22.12): the wallet on the Impostor Report and an agent over x402, each button to
      // its real place; the key's terms (keyTermsOf, the pass not opening older records) and the header in a fold.
      const ways = text((/<div class="pr-ways">[\s\S]*?<\/div>/.exec(on) || [''])[0])
      check('...two ways to buy it, either one: the agent\'s own wallet at GET /api/key30 first, a browser on the Impostor Report; each button to its real place',
        ways === ' Two ways to buy it, either one: For an agent: let its own wallet buy at GET /api/key30 . It signs a new session every hour by itself. In a browser: buy on the Impostor Report . Your wallet signs each one-hour session by hand. ' &&
        /<a class="pr-go pr-go-warn" href="docs\/reference\/http-api\.md#route-key30">For an agent<\/a>/.test(on) && /<a class="pr-go" href="impostors#key30">In a browser<\/a>/.test(on), ways)
      check('...and its terms in a fold: keyTermsOf\'s sentence, then the X-POS-Key header and the session', text(on).includes(`The key's terms ${keyTermsOf({ usd: KEY_PRICE_USDC, path: '/api/key30' })} Send it in the X-POS-Key header: it opens a one-hour session signed by the wallet that paid ( POST /api/key30/session ).`), text(on).slice(text(on).indexOf("The key"), text(on).indexOf("The key") + 600))
      const onTest = pricingPage({ version: '0', assets: { css: 'a', docsCss: 'b' }, limits: { freePerMinute: 1, passportUnits: 1, simulateUnits: 1, simulateWalletUnits: 1, scanUnits: 1, maxBatch: 1, paidBatch: 1, addressesPerUnit: 1 }, keySale: { usd: 10, path: '/api/key30', testnet: true } })
      check('...on the test network the agent route says Base Sepolia and test USDC, at the test price', text(onTest).includes('buy at GET /api/key30 (Base Sepolia, test USDC).') && text(onTest).includes('from any address 10 USDC, once'))
      // The body says what the heading says (#691 follow-up): on sale, the price it is sold at, never "planned" or a letter
      // to write until it is; not on sale, the planned terms and never "is 50 USDC" as if sold.
      const keyBody = (html) => ((/<section[^>]*id="key"[\s\S]*?<\/section>/.exec(html) || [''])[0] + (/<details[^>]*id="key-how"[\s\S]*?<\/details>/.exec(html) || [''])[0]).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
      const onBody = keyBody(on), offBody = keyBody(page)
      check('...and its body follows the sale: "is 50 USDC as one x402 payment", no "planned", no "until it is on sale", no letter to write',
        onBody.includes(keyTermsOf({ usd: KEY_PRICE_USDC, path: '/api/key30' })) && onBody.includes(`is ${KEY_PRICE_USDC} USDC as one x402 payment`) && !/planned|until it is on sale|write to/i.test(onBody), onBody.slice(0, 400))
      check('not on sale: the body keeps the planned terms and never says the key is sold at a price',
        offBody.includes(KEY_TERMS) && /planned at/.test(offBody) && /Until it is on sale/.test(offBody) && !offBody.includes(`is ${KEY_PRICE_USDC} USDC as one`), offBody.slice(0, 400))
      check('KEY_TERMS, the text every answer that does not know the sale state uses, is the not-on-sale sentence', KEY_TERMS === keyTermsOf(null))
    }
    const prices = [...words.matchAll(/(\d+(?:\.\d+)?) USDC/g)].map((m) => Number(m[1]))
    // 0: the FREE card's "0 USDC"; 1: the calculator's head, "1 USDC ≈ $1"; the busy-hour figure: the configured price
    // times the passes an hour.
    check('no other USDC figure on the page: only the configured price, an hour of passes at it, free, and the key\'s planned one', prices.every((x) => x === fake().priceUsd || x === perHour || x === dayMax || x === 0 || x === 1 || x === KEY_PRICE_USDC || KEY_TERMS.includes(`${x} USDC`)), JSON.stringify(prices))
    const links = [...new Set([...page.matchAll(/href="((?:docs\/|terms|privacy|openapi)[^"#]*)/g)].map((m) => m[1]))]
    const st = await Promise.all(links.map(async (h) => [h, (await fetch(new URL(h, b + '/pricing'), { headers: { accept: 'text/html' } })).status]))
    check('its own links open', st.every(([, s]) => s === 200), JSON.stringify(st))
    check('/openapi.json names /terms as its terms of service', openapi.info.termsOfService === 'https://proofofstock.com/terms', openapi.info.termsOfService)
    const llms = await (await fetch(b + '/llms.txt')).text()
    check('llms.txt lists /pricing and /terms', llms.includes('- [Pricing](https://proofofstock.com/pricing)') && llms.includes('- [Terms](https://proofofstock.com/terms)'))
    const sm = await (await fetch(b + '/sitemap.xml')).text()
    check('the sitemap lists /pricing and /terms', sm.includes('<loc>https://proofofstock.com/pricing</loc>') && sm.includes('<loc>https://proofofstock.com/terms</loc>') && RELEASE_PAGES.includes('/pricing') && RELEASE_PAGES.includes('/terms'))
  })

  console.log('/pricing with passes off')
  await serve(null, async (b) => {
    const page = await (await fetch(b + '/pricing')).text()
    check('it sells nothing and says so; the free minute is still there', !/<tr data-price/.test(page) && text(page).includes('Passes are not sold on this server') && text(page).includes(`${FREE_PER_MINUTE} units in any 60 seconds`))
  })

  console.log('/terms')
  await serve(fake, async (b) => {
    const r = await fetch(b + '/terms', { headers: { accept: 'text/html' } })
    const page = await r.text()
    const doc = await (await fetch(b + '/docs/legal.md', { headers: { accept: 'text/html' } })).text()
    // The trail differs on purpose (#709 review): the page's own (the site, then the page), not the docs'. The rest is the same.
    const body = (h) => text((h.match(/<main[\s\S]*<\/main>/) || [''])[0].replace(/<ol class="dx-trail">[\s\S]*?<\/ol>/, ''))
    check('GET /terms is a page: 200, text/html', r.status === 200 && /text\/html/.test(r.headers.get('content-type')))
    check('its text is the docs page of legal.md, word for word: no claim of its own', body(page).length > 2000 && body(page) === body(doc), `${body(page).length} vs ${body(doc).length}`)
    check('its canonical address is /terms', page.includes('<link rel="canonical" href="https://proofofstock.com/terms">'))
    check('its title says Terms', /<title>Terms · Proof of Stock<\/title>/.test(page))
    const links = [...new Set([...page.matchAll(/(?:href|src)="(\.\/[^"#]*)/g)].map((m) => m[1].replace(/&amp;/g, '&')))]
    // Each link must answer from /terms what the same link answers from /docs/legal.md: the page moves, its links do not
    // break.
    const docLinks = [...new Set([...doc.matchAll(/(?:href|src)="([^"#]+)/g)].map((m) => m[1].replace(/&amp;/g, '&')).filter((h) => !/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(h)))]
    const asDoc = (h) => new URL(h, 'http://site/docs/legal.md').pathname + new URL(h, 'http://site/docs/legal.md').search
    const st = await Promise.all(links.map(async (h) => {
      const from = docLinks.find((d) => asDoc(d) === new URL(h, 'http://site/terms').pathname + new URL(h, 'http://site/terms').search)
      const here = (await fetch(new URL(h, b + '/terms'), { headers: { accept: 'text/html' } })).status
      const there = from == null ? null : (await fetch(new URL(from, b + '/docs/legal.md'), { headers: { accept: 'text/html' } })).status
      return [h, here, there]
    }))
    check('each of its links answers from /terms as it does from /docs/legal.md', links.length > 20 && st.every(([, here, there]) => there != null && here === there), JSON.stringify(st.filter(([, a, c]) => a !== c)))
    check('...and every one opens (a data feed: 503, its list not read here); none is exempt', st.length === links.length && st.every(([h, s]) => /\/(tokenlist|denylist)\.json$/.test(h) ? s === 503 : s === 200), JSON.stringify(st.filter(([h, s]) => s !== 200 && !/\/(tokenlist|denylist)\.json$/.test(h))))
    // A file outside the served docs is linked in the public repository, where the export carries it, never by a path
    // that the site does not serve (legal.md's BACKUP.md link answered 404 from both pages before 19.12).
    const REPO = 'https://github.com/proofofstock/proof-of-stock/blob/main/'
    const outside = [...page.matchAll(/href="(https:\/\/github\.com\/proofofstock\/proof-of-stock\/blob\/main\/([^"#]+))"/g)].map((m) => m[2])
    check('a repository file is linked in the public repository, and it exists in this tree to be exported there',
      outside.includes('deployment/BACKUP.md') && outside.every((f) => fs.existsSync(new URL('../' + f, import.meta.url))) && !/href="\.\/deployment\//.test(page) && page.includes(`href="${REPO}deployment/BACKUP.md"`), JSON.stringify(outside))
    check('no link is left as it was written for /docs/legal.md', ![...page.matchAll(/\s(?:href|src)="([^"]*)"/g)].some((m) => /^\.\/\.\.\/|^(?:explanation|how-to|reference)\//.test(m[1])))
    check('an in-page anchor stays in the page', page.includes('href="#contact"'))
    const l = await fetch(b + '/legal', { redirect: 'manual' })
    check('/legal is a 301 to /terms', l.status === 301 && l.headers.get('location') === '/terms', `${l.status} ${l.headers.get('location')}`)
  })

  console.log('the reader')
  check('paidRoutesOf: no document, no paid call', paidRoutesOf(null).length === 0 && paidRoutesOf({ paths: { '/x': { get: { summary: 's' } } } }).length === 0)

  // The key's rate and the freeze count are module constants the page cannot be handed a fake of, so the words it
  // prints equal them either way: the source is read instead, for the constant in each sentence and no figure typed in.
  const src = fs.readFileSync(new URL('./stocks-pricing-page.mjs', import.meta.url), 'utf8')
  check('the key card and the questions take the rate, the freeze count and the key\'s History window from their constants, and the batch row its addresses a unit, never a typed figure',
    src.includes('${esc(SOLD_UNITS_PER_MINUTE)} units a minute, from any address') && src.includes('more than ${FREEZE_AFTER} takeovers in an hour') && src.includes('token-days every ${esc(KEY_SERIES_WINDOW_MIN)} minutes') &&
    !new RegExp(`\\b${SOLD_UNITS_PER_MINUTE} units a minute|more than ${FREEZE_AFTER} takeovers|per ${ADDRESSES_PER_UNIT} addresses|/ ${ADDRESSES_PER_UNIT}\\)`).test(src))
  // The batch's cost in the other descriptions an agent reads (coordinator review of #707, 23.12): the MCP tool and the
  // OpenAPI /verify take the same constant as the server and the page, never a typed ten.
  {
    const mcpSrc = fs.readFileSync(new URL('./stocks-mcp-http.mjs', import.meta.url), 'utf8'), apiSrc = fs.readFileSync(new URL('./x402-discovery.mjs', import.meta.url), 'utf8')
    const verifyOp = openApiOf({ origin: 'https://x.test', priceUsd: 0.037, passMinutes: 13, passRate: 777, freeRate: FREE_PER_MINUTE, version: '0' }).paths['/verify'].get.description
    check('the MCP batch tool and the OpenAPI /verify state the addresses a unit from ADDRESSES_PER_UNIT, never a typed ten',
      mcpSrc.includes("one unit of the rate limit per ' + ADDRESSES_PER_UNIT + ' addresses") && apiSrc.includes("a batch one unit per ' + ADDRESSES_PER_UNIT + ' addresses") &&
      verifyOp.includes(`a batch one unit per ${ADDRESSES_PER_UNIT} addresses`) && !/per ten addresses/.test(mcpSrc + apiSrc), verifyOp)
  }
  // /llms.txt and /openapi.json say the free minute as the limiter runs it, like the page, and llms.txt the scan's units.
  {
    const t = llmsTxt(new Map([['README.md', '# x']]), 'https://x.test', '0', null, { freeRate: 77 })
    check('llms.txt prints the free rate it is given, and a wallet scan\'s units', t.includes('free at 77 units a minute per caller') && t.includes('the rate limit is 77 units in any 60 seconds') && t.includes('a wallet scan (`/api/scan_wallet`) ' + SCAN_UNITS + ','))
    const webSrc = fs.readFileSync(new URL('./stocks-web.mjs', import.meta.url), 'utf8')
    check('...and the server gives it, and /openapi.json, the limiter\'s rate, each cache keyed by it', /const llmsOf = \(sale(, digest)?\) => \{ const free = RATE\.perMinute, k = [^;]*\$\{free\}/.test(webSrc) && /freeRate: free(, passLifts: [^}]*)? \}\)\); return llmsBySale/.test(webSrc) &&
      /const openApiOf_ = \(sale\) => \{ const free = RATE\.perMinute, k = [^;]*\$\{free\}/.test(webSrc) && /freeRate: free, version: appVersion/.test(webSrc))
  }
  // The free rate a drop-in can raise for a while (freeRateOf, STP_FREE_PER_MINUTE until STP_FREE_UNTIL) is read once
  // per process, at import: the server's source is read for it. /pricing says what limitGate does this minute, and its
  // cached page is keyed by that rate, so a raise that ends is not left on the page.
  const web = fs.readFileSync(new URL('./stocks-web.mjs', import.meta.url), 'utf8')
  const route = (/if \(sub === '\/pricing'\) \{[\s\S]*?\n    \}\n/.exec(web) || [''])[0]
  check('/pricing takes the free rate from the limiter as it stands (RATE.perMinute), keys its cache by it, and never the bare constant',
    /const free = RATE\.perMinute\b/.test(route) && /const state = `[^`]*\$\{free\}/.test(route) && /limits: \{ freePerMinute: free,/.test(route) && !route.includes('FREE_PER_MINUTE'), route.slice(0, 300))

  console.log('the overspend answer with a pass shorter than the purchase pacing')
  {
    const L = { freePerMinute: 60, passportUnits: PASSPORT_UNITS, simulateUnits: SIMULATE_UNITS, simulateWalletUnits: SIMULATE_WALLET_UNITS, scanUnits: SCAN_UNITS, maxBatch: MAX_VERIFY_BATCH, paidBatch: PAID_VERIFY_BATCH, addressesPerUnit: ADDRESSES_PER_UNIT }
    const words = text(pricingPage({ version: '0', assets: { css: 'a', docsCss: 'b' }, limits: L, pass: { priceUsd: 0.02, passMinutes: 3, passRate: 300, cooldownMinutes: 7 } }))
    check('one address buys at most one pass per the longer of the pass and the pacing, and the day\'s ceiling follows it', words.includes('one address buys at most one pass per 7 minutes, ' + Math.round(0.02 * 24 * 60 / 7 * 1e6) / 1e6 + ' USDC a day'), words.slice(words.indexOf('Except on History'), words.indexOf('Except on History') + 200))
  }
  console.log('the daily cap on wallet scans (apps/scan-daily-cap.mjs, behind its switch)')
  {
    const capWords = `at most ${SCAN_DAILY_WALLETS} new wallets a day per address (resets 00:00 UTC).`
    const shadow = text(scanDailyText({ wallets: SCAN_DAILY_WALLETS, mode: 'shadow' })), enforce = text(scanDailyText({ wallets: SCAN_DAILY_WALLETS, mode: 'enforce' }))
    check('in shadow the cap is said as coming, not enforced yet, pass and key exempt', shadow.trim() === `Coming: ${capWords} Not enforced yet; passes and keys are exempt.`, shadow)
    check('...enforced it is said as a cap, with the reset, pass and key exempt', enforce.trim() === `A${capWords.slice(1)} Passes and keys are exempt.`, enforce)
    check('...and off, or with no cap, nothing is said', scanDailyText(null) === '' && scanDailyText({ wallets: 0, mode: 'enforce' }) === '')
    await serve(fake, async (b) => {
      const words = text(await (await fetch(b + '/pricing')).text())
      check('the served page says the cap the server runs, from SCAN_DAILY_WALLETS, as being phased in while the switch is unset (shadow), in the rule and beside the calculator\'s scans', words.includes(`Coming: ${capWords} Not enforced yet`) && words.split('new wallets a day').length === 3, words.slice(words.indexOf('Calls a minute'), words.indexOf('Calls a minute') + 900))
    })
    await serve(fake, async (b) => {
      const words = text(await (await fetch(b + '/pricing')).text())
      check('...as a cap once STP_MODE_SCAN_DAILY is enforce', words.includes(`A${capWords.slice(1)} Passes and keys are exempt.`) && !words.includes('Not enforced yet'))
    }, { simulate: { env: { STP_MODE_SCAN_DAILY: 'enforce' } } })
    // The node share is said only once enforced (review of #752): the served page follows STP_MODE_NODE_SHARE.
    await serve(fake, async (b) => {
      const words = text(await (await fetch(b + '/pricing')).text())
      check('...and the node share beside the simulated buys once STP_MODE_NODE_SHARE is enforce', words.includes(nodeShareText('enforce')))
    }, { simulate: { env: { STP_MODE_NODE_SHARE: 'enforce' } } })
    await serve(fake, async (b) => {
      const words = text(await (await fetch(b + '/pricing')).text())
      check('...and not at all once it is off', !words.includes('wallets a day'))
    }, { simulate: { env: { STP_MODE_SCAN_DAILY: 'off' } } })
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
