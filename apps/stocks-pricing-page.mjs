// apps/stocks-pricing-page.mjs: /pricing, what costs what (18.12: x402 catalogues check for a pricing page, and the
// site had none). Short: the free minute, the paid calls, how to pay, and the 30-day key as planned.
//
// ⚠ NO PRICE IS WRITTEN HERE. Every paid call and its price comes from /openapi.json as the site builds it
//   (paidRoutesOf below, reading each operation's x-payment-info), which is built from the same x402 configuration the
//   402 answers are (apps/stocks-web.mjs: x402.priceUsd, passMinutes, passRate). The free limits come from the rate
//   limiter's own constants, handed in by the server. The key's terms are keyTermsOf(keySale): KEY_TERMS, the sentence the impostor lists and
//   the history answer already use. apps/pricing-page.test.mjs ties each figure on this page to its source.
// Pure: handed the figures, it returns HTML.

import { siteBar, siteFoot } from './stocks-nav.mjs'
import { keyTermsOf, KEY_PRICE_USDC } from './stocks-impostors-public.mjs'
import { SERIES_CREDITS_PER_PASS } from './stocks-series.mjs'

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const METHODS = ['get', 'post', 'put', 'patch', 'delete']

/**
 * Every paid operation of an OpenAPI document, in its order: { method, path, summary, amount, currency }, from each
 * operation's x-payment-info. [] for no document (passes off on this server).
 */
export function paidRoutesOf (openApi) {
  const out = []
  for (const [p, ops] of Object.entries(openApi?.paths || {})) {
    for (const m of METHODS) {
      const op = ops?.[m]
      const price = op?.['x-payment-info']?.price
      if (!price) continue
      out.push({ method: m.toUpperCase(), path: p, summary: String(op.summary || ''), amount: String(price.amount), currency: String(price.currency || 'USD') })
    }
  }
  return out
}

/**
 * The page. `pass`: { priceUsd, passMinutes, passRate } from the x402 configuration, or null when passes are off here.
 * `paid`: paidRoutesOf(openApi). `limits`: the rate limiter's figures, { freePerMinute, passportUnits, simulateUnits,
 * simulateWalletUnits, scanUnits, maxBatch, paidBatch }.
 */
export function pricingPage ({ version, assets, pass = null, paid = [], limits, keySale = null }) {
  const L = limits
  const sec = (id, title, body) => `
    <section class="ap-sec" id="${id}" aria-labelledby="${id}-title">
      <div class="ap-sec-head"><h2 id="${id}-title">${title}</h2></div>
      ${body}
    </section>`
  const p = (html) => `<p class="ap-sec-lede">${html}</p>`
  const rows = (list) => `<div class="sx-scroll"><table class="sx-table"><thead><tr><th>What</th><th>Call</th><th class="n">Price</th></tr></thead><tbody>${list.join('')}</tbody></table></div>`
  const paidRows = paid.map((r) => `<tr data-price="${esc(r.amount)}"><td>${esc(r.summary)}</td><td><code>${esc(r.method)} ${esc(r.path)}</code></td><td class="n">${esc(r.amount)} USDC</td></tr>`)
  const costs = [
    ['An issuer check of one token (<code>/verify</code>, MCP <code>verify_stock_tokens</code>), a search, a list', '1 unit'],
    [`A batch check of up to ${esc(L.maxBatch)} addresses`, 'one unit per ten addresses'],
    ['A passport (<code>/api/passport</code>, MCP <code>get_stock_passport</code>)', `${L.passportUnits} units`],
    ['A simulated buy (<code>/api/simulate</code>, MCP <code>simulate_buy</code>), or a check before buying (<code>/api/check_before_buy</code>, MCP <code>check_before_buy</code>)', `${L.simulateUnits} units, ${L.simulateWalletUnits} with a wallet`],
    ['A wallet scan (<code>/api/scan_wallet</code>, MCP <code>scan_wallet</code>)', `${L.scanUnits} units`],
  ].map(([k, v]) => `<li><span class="k">${k}</span><span class="v">${esc(v)}</span></li>`).join('')
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Pricing · Proof of Stock</title>
  <meta name="description" content="${esc(pass ? `Free at ${L.freePerMinute} units a minute. Over it, a ${pass.passMinutes}-minute pass for ${pass.priceUsd} USDC on Base, paid per call over x402. No account, no subscription.` : `Free at ${L.freePerMinute} units a minute. No account, no subscription.`)}">
  <meta name="theme-color" content="#08090c" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f4f6f9" media="(prefers-color-scheme: light)">
  <link rel="icon" type="image/svg+xml" href="favicon.svg">
  <link rel="stylesheet" href="${esc(assets.css)}">
  <link rel="stylesheet" href="${esc(assets.docsCss)}">
  ${assets.beacon ? `<script src="${esc(assets.beacon)}" defer></script>` : ''}
</head>
<body class="dx ap">
  ${siteBar({ current: null })}
  <main class="ap-main">
    <section class="ap-hero">
      <p class="ap-kicker">Pricing</p>
      <h1>Free to check, <em>pay only past the minute</em></h1>
      <p class="ap-lede">No account, no subscription, no key needed. Every check is free under a rate limit; an agent that needs more pays per call in USDC on Base, over x402.</p>
    </section>
${sec('free', 'Free', [
  p(`Each caller gets <b>${esc(L.freePerMinute)} units</b> in any 60 seconds, over the API and the MCP server alike. What a call costs:`),
  `<ul class="sx-kv">${costs}</ul>`,
  p('The web pages are free and outside this limit; the badge is not rate limited, and the widget has a limit of its own.'),
].join('\n      '))}
${sec('paid', 'Paid calls', pass ? [
  p(`Past the free minute, a call is answered <code>402 Payment Required</code> with an x402 offer: a <b>${esc(pass.passMinutes)}-minute pass</b> at <b>${esc(pass.passRate)} units a minute</b>. With a pass, one batch check takes up to ${esc(L.paidBatch)} addresses. A pass also carries History: ${esc(SERIES_CREDITS_PER_PASS)} token-days of one token's recorded premium and depth. The calls sold, as <a href="openapi.json">/openapi.json</a> lists them:`),
  rows(paidRows),
].join('\n      ') : p('Passes are not sold on this server: every call here is free under the rate limit above.'))}
${sec('pay', 'How to pay', [
  p('Any x402 client pays by itself: it reads the 402, signs a USDC transfer on Base for the price shown, and sends the call again with the payment. Nothing to sign up for; the payment is the receipt. Buy a pass up front with <code>GET /api/pass</code>, or let the first refused call buy it.'),
  p('Step by step, with an example client: <a href="docs/how-to/pay-per-call.md">Pay per call</a>.'),
].join('\n      '))}
${sec('key', keySale ? `30-day key: on sale, ${esc(String(keySale.usd))} USDC once` : '30-day key: planned, not on sale yet', [
  // The body follows the heading's sale state (#691 follow-up), never "planned" under "on sale".
  p(`For impostor case history older than the free window. ${esc(keyTermsOf(keySale))}`),
  keySale ? p(`Buy it on the <a href="impostors#key30">Impostor Report</a> with a wallet, or over x402 at <code>${esc(keySale.path)}</code>. One payment, no renewal, no account.`)
    : p(`Price when it goes on sale: ${esc(KEY_PRICE_USDC)} USDC, once. Not sold today.`),
].join('\n      '))}

    <p class="st-note">v${esc(version)} · <a href="terms">Terms</a> · <a href="privacy">Privacy</a> · prices in USDC on Base; facts with their time and source, not investment advice.</p>
  </main>
  ${siteFoot()}
</body>
</html>`
}
