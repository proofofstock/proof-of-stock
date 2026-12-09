// apps/landing-price-example.test.mjs: card 02's price line (apps/stocks-price-example.mjs). The page never shows a fixed
// price beside a live one: the server writes the issuer's current price with its age, or the line keeps no figure.
// Every record here is synthetic.
//
// Run: node apps/landing-price-example.test.mjs
import fs from 'node:fs'
import { priceExampleHtml, withPriceExample, PRICE_EXAMPLE, PRICE_SLOT } from './stocks-price-example.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const html = fs.readFileSync(new URL('./stocks-web/index.html', import.meta.url), 'utf8')
const server = fs.readFileSync(new URL('./stocks-web.mjs', import.meta.url), 'utf8')

const NOW = Date.parse('2030-01-02T12:00:00Z')
const rec = (o = {}) => ({ symbol: 'NVDAc', reference: { kind: 'nav_total_return', price_usd: 123.456, updated_at: '2030-01-02T10:00:00Z' }, ...o })

console.log('card 02: the issuer price line')
{
  const slot = (html.match(PRICE_SLOT) || [''])[0]
  check('the slot stands in card 02 once, and as shipped holds no figure', html.split('<!--nav-ex-->').length === 2 && slot.includes('NVDAc, for example:') && !/\d/.test(slot.replace(/<[^>]+>/g, '')))
  check('the example is the issuer\'s NVDA token on Base', PRICE_EXAMPLE.chain === 'base' && PRICE_EXAMPLE.symbol === 'NVDAc')
  const line = priceExampleHtml(rec(), NOW)
  check('a held price is shown with its age, rounded to cents', line === '<div class="mini" aria-hidden="true"><span class="faint">NVDAc now</span> $123.46 <span class="faint">· updated 2 h ago</span></div>', line)
  check('...and written into the slot, keeping the marks', withPriceExample(html, line).includes('<!--nav-ex-->' + line + '<!--/nav-ex-->') && withPriceExample(withPriceExample(html, line), line).split('<!--nav-ex-->').length === 2)
  check('no price, a zero, NaN or no time: no line, and the page keeps its plain one', [null, rec({ reference: null }), rec({ reference: { price_usd: 0, updated_at: '2030-01-02T10:00:00Z' } }), rec({ reference: { price_usd: NaN, updated_at: '2030-01-02T10:00:00Z' } }), rec({ reference: { price_usd: 5, updated_at: 'never' } })].every((r) => priceExampleHtml(r, NOW) === null) && withPriceExample(html, null) === html)
  check('the symbol is escaped', !priceExampleHtml(rec({ symbol: '<b>x</b>' }), NOW).includes('<b>x'))
  check('the server writes it into the landing from the list it holds', /withPriceExample\(withExample\(/.test(server) && /freshRecords\(PRICE_EXAMPLE\.chain\)/.test(server))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
