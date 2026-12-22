// apps/pricing-page.test.mjs: /pricing and /terms (18.12: x402 catalogues check for both). Every price on /pricing is
// the one /openapi.json and the x402 configuration hold, never a copy; the free limits are the limiter's constants; the
// 30-day key is KEY_TERMS, planned. /terms is docs/legal.md's own page word for word; /legal moves to it. Both are in
// the footer, the sitemap and llms.txt, and the OpenAPI document names /terms.
//
// Run: node apps/pricing-page.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb, FREE_PER_MINUTE, PASSPORT_UNITS, PAID_VERIFY_BATCH, SIMULATE_UNITS, SIMULATE_WALLET_UNITS } from './stocks-web.mjs'
import { MAX_VERIFY_BATCH } from './stocks-mcp-http.mjs'
import { SCAN_UNITS } from './stocks-wallet-scan.mjs'
import { KEY_TERMS, KEY_PRICE_USDC, keyTermsOf } from './stocks-impostors-public.mjs'
import { SERIES_CREDITS_PER_PASS } from './stocks-series.mjs'
import { paidRoutesOf, pricingPage } from './stocks-pricing-page.mjs'
import { FOOT_COLUMNS, siteFoot } from './stocks-nav.mjs'
import { RELEASE_PAGES } from './stocks-seo.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-pricing-'))
// A price no test elsewhere uses, so a number copied into the page could not pass for the configured one.
const fake = () => ({ enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.037, passMinutes: 13, passRate: 777, description: 'a pass',
  pausedUntil: () => 0, passActive: () => false, passRateOf: () => null, accepts: () => null, purchase: async () => ({ ok: false }) })
const serve = async (x402Module, fn) => {
  const app = createStocksWeb({ listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module })
  const { port } = await app.start(0, '127.0.0.1')
  try { return await fn(`http://127.0.0.1:${port}/stocks`) } finally { await app.stop() }
}
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ')

try {
  console.log('/pricing with passes on')
  await serve(fake, async (b) => {
    const r = await fetch(b + '/pricing')
    const page = await r.text(), words = text(page)
    const openapi = await (await fetch(b + '/openapi.json')).json()
    // Read here from the document itself, not through the page module's own reader: the two must agree independently.
    const paid = Object.entries(openapi.paths).flatMap(([p, ops]) => Object.entries(ops).filter(([, op]) => op && op['x-payment-info']).map(([m, op]) => ({ method: m.toUpperCase(), path: p, amount: String(op['x-payment-info'].price.amount) })))
    const rows = [...page.matchAll(/<tr data-price="([^"]*)"><td>[^<]*<\/td><td><code>([A-Z]+) ([^<]+)<\/code><\/td><td class="n">([^<]*) USDC<\/td><\/tr>/g)].map((m) => ({ price: m[1], method: m[2], path: m[3], shown: m[4] }))
    check('GET /pricing is a page: 200, text/html', r.status === 200 && /text\/html/.test(r.headers.get('content-type')))
    check('/openapi.json sells at least the pass and History', paid.some((p) => p.path === '/api/pass') && paid.some((p) => p.path === '/api/history/series'), JSON.stringify(paid.map((p) => p.path)))
    check('every paid call in /openapi.json is a row on /pricing, at its x-payment-info price, and no other row',
      rows.length === paid.length && paid.every((p, i) => rows[i].method === p.method && rows[i].path === p.path && rows[i].price === p.amount && rows[i].shown === p.amount), JSON.stringify(rows))
    check('...and that price is the x402 configuration\'s, the one the 402 offers', rows.length > 0 && rows.every((x) => Number(x.price) === fake().priceUsd))
    check('the pass\'s minutes and rate are the x402 configuration\'s', page.includes(`<b>${fake().passMinutes}-minute pass</b> at <b>${fake().passRate} units a minute</b>`))
    check('History\'s credits are the series module\'s', words.includes(`${SERIES_CREDITS_PER_PASS} token-days`))
    check('the free limits are the limiter\'s constants',
      words.includes(`${FREE_PER_MINUTE} units in any 60 seconds`) && words.includes(`${PASSPORT_UNITS} units`) && words.includes(`${SIMULATE_UNITS} units, ${SIMULATE_WALLET_UNITS} with a wallet`) &&
      words.includes(`${SCAN_UNITS} units`) && words.includes(`up to ${MAX_VERIFY_BATCH} addresses`) && words.includes(`up to ${PAID_VERIFY_BATCH} addresses`))
    check('how to pay: x402 on Base, and the how-to linked', /x402/.test(words) && /on Base/.test(words) && page.includes('href="docs/how-to/pay-per-call.md"'))
    check('the 30-day key: planned, not on sale, in KEY_TERMS\' own words', words.includes('30-day key: planned, not on sale yet') && words.includes(KEY_TERMS) && words.includes(`${KEY_PRICE_USDC} USDC, once. Not sold today`))
    {
      const on = pricingPage({ version: '0', assets: { css: 'a', docsCss: 'b', beacon: 'c' }, limits: { freePerMinute: 1, passportUnits: 1, simulateUnits: 1, simulateWalletUnits: 1, scanUnits: 1, maxBatch: 1, paidBatch: 1 }, keySale: { usd: KEY_PRICE_USDC, path: '/api/key30' } })
      check('the 30-day key on sale: the page says so, its price once, and where to buy it (the Impostor Report, x402 at /api/key30), never "not sold"',
        on.includes(`30-day key: on sale, ${KEY_PRICE_USDC} USDC once`) && on.includes('href="impostors#key30"') && on.includes('<code>/api/key30</code>') && !/not on sale|Not sold today/.test(on))
      // The body says what the heading says (#691 follow-up): on sale, the price it is sold at, never "planned" or a letter
      // to write until it is; not on sale, the planned terms and never "is 50 USDC" as if sold.
      const keyBody = (html) => (/<section[^>]*id="key"[\s\S]*?<\/section>/.exec(html) || [''])[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
      const onBody = keyBody(on), offBody = keyBody(page)
      check('...and its body follows the sale: "is 50 USDC as one x402 payment", no "planned", no "until it is on sale", no letter to write',
        onBody.includes(keyTermsOf({ usd: KEY_PRICE_USDC })) && onBody.includes(`is ${KEY_PRICE_USDC} USDC as one x402 payment`) && !/planned|until it is on sale|write to/i.test(onBody), onBody.slice(0, 400))
      check('not on sale: the body keeps the planned terms and never says the key is sold at a price',
        offBody.includes(KEY_TERMS) && /planned at/.test(offBody) && /Until it is on sale/.test(offBody) && !offBody.includes(`is ${KEY_PRICE_USDC} USDC as one`), offBody.slice(0, 400))
      check('KEY_TERMS, the text every answer that does not know the sale state uses, is the not-on-sale sentence', KEY_TERMS === keyTermsOf(null))
    }
    const prices = [...words.matchAll(/(\d+(?:\.\d+)?) USDC/g)].map((m) => Number(m[1]))
    check('no other USDC figure on the page: only the configured price and the key\'s planned one', prices.every((x) => x === fake().priceUsd || x === KEY_PRICE_USDC || KEY_TERMS.includes(`${x} USDC`)), JSON.stringify(prices))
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

  console.log('the footer')
  const company = Object.fromEntries(FOOT_COLUMNS[3].links.map((l) => [l.label, l.href]))
  check('the footer links Pricing and Terms', company.Pricing === 'pricing' && company.Terms === 'terms' && siteFoot().includes('href="./pricing"') && siteFoot().includes('href="./terms"'), siteFoot().match(/href="[^"]*(?:pricing|terms)"/g)?.join(' '))
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
