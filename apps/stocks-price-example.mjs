// apps/stocks-price-example.mjs: the price in the landing's card 02 ("What does the issuer say it's worth?"), written in
// by the server from the issuer's list it holds.
//
// ⚠ NEVER A FIGURE THE PAGE CANNOT STAND BEHIND. Until 09.12 the card showed a fixed "$188.42 · 41 h ago" beside a live
//   answer that named the same token's current price: two prices for one token on one page. The card now shows the
//   issuer's current price with its age, or, with none held, the shape of the line and no number at all.
// ⚠ ESCAPED, AND ONLY NUMBERS FROM THE RECORD. The symbol is the issuer list's own; the price must be a positive finite
//   number and its time a date, or the plain line stays.
import { ageWords } from '../evm/core/stocks/simulate.mjs'

export const PRICE_EXAMPLE = Object.freeze({ chain: 'base', symbol: 'NVDAc' })
export const PRICE_SLOT = /<!--nav-ex-->[\s\S]*?<!--\/nav-ex-->/
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]))

/** The line for one issuer record, or null when it holds no current price to show. */
export function priceExampleHtml (record, now) {
  const ref = record && record.reference
  const p = ref ? ref.price_usd : null, t = ref ? Date.parse(ref.updated_at) : NaN
  if (!(typeof p === 'number' && Number.isFinite(p) && p > 0) || !Number.isFinite(t) || !Number.isFinite(now)) return null
  const price = '$' + p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `<div class="mini" aria-hidden="true"><span class="faint">${esc(record.symbol || PRICE_EXAMPLE.symbol)} now</span> ${esc(price)} <span class="faint">· updated ${esc(ageWords(Math.max(0, Math.round((now - t) / 1000))))}</span></div>`
}

/** Write the line into card 02; without one the page keeps its plain line. */
export function withPriceExample (html, lineHtml) {
  if (!lineHtml) return html
  return String(html).replace(PRICE_SLOT, () => `<!--nav-ex-->${lineHtml}<!--/nav-ex-->`)
}
