// apps/stocks-widget-page.mjs: /widget, the page a partner reads before putting the widget on their token pages: the
// snippet to copy (with its SRI hash, worked out from the very script this server serves), live cards, what the host's
// CSP must allow and what the widget never sends. Pure: handed the origin, it returns HTML. The cards are the widget
// itself, loaded from this site as any partner would load it; the page reads fully without them.

import { siteBar, siteFoot } from './stocks-nav.mjs'
import { widgetScript, sriOf, WIDGET_VERSION, WIDGET_WINDOW_DAYS, WIDGET_PER_MIN } from './stocks-widget.mjs'
import { EXAMPLE_ADDRESS } from './stocks-api-page.mjs'

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/**
 * The ticker the page shows. A ticker names a symbol (ticker-arg.mjs): on Base the bare "NVDA" is the symbol of Dinari's
 * token, whose list is read in full once a day, and Coinbase's is "NVDAc". The demo names Coinbase's, the same token as
 * the address example, so the two cards agree and a partner copies an unambiguous symbol.
 */
export const DEMO_TICKER = 'NVDAc'

/** The snippet a partner pastes, for a ticker or an address, pinned to version 1 with its SRI hash. */
export function widgetSnippet (origin, { ticker = null, address = null, chain = 'base', theme = null } = {}) {
  const sri = sriOf(widgetScript(origin))
  const target = address ? `data-address="${address}"` : `data-ticker="${ticker || 'NVDAc'}"`
  return `<script src="${origin}/widget@${WIDGET_VERSION}.js" integrity="${sri}" crossorigin="anonymous" referrerpolicy="no-referrer" async></script>\n<div data-pos-widget data-chain="${chain}" ${target}${theme ? ` data-theme="${theme}"` : ''}></div>`
}

export function widgetPage ({ origin, version, assets }) {
  let n = 0
  const codeBlock = (text) => {
    const id = `wg-ex-${++n}`
    return `<div class="ap-ex"><pre id="${id}"><code>${esc(text)}</code></pre><button type="button" class="ap-copy" data-copy="${id}" hidden>Copy</button></div>`
  }
  const host = new URL(origin).origin
  const preview = (w, theme, attrs) => `<figure class="wg-cell wg-w${w}"><figcaption>${w} px · ${theme}</figcaption><div class="wg-frame" data-pos-widget data-theme="${theme}" ${attrs}><p class="wg-wait">The card loads here.</p></div></figure>`
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Embed the issuer's verdict on your token page · Proof of Stock widget</title>
  <meta name="description" content="A drop-in card for wallets, screeners and trackers: whether a stock token is the issuer's own contract on Base or Robinhood Chain, with the issuer, the time of the check and its look-alikes. One script tag, no cookies, no reader profile.">
  <meta name="theme-color" content="#08090c" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f4f6f9" media="(prefers-color-scheme: light)">
  <link rel="icon" type="image/svg+xml" href="favicon.svg">
  <link rel="stylesheet" href="${esc(assets.css)}">
  <link rel="stylesheet" href="${esc(assets.docsCss)}">
  ${assets.apiJs ? `<script src="${esc(assets.apiJs)}" defer></script>` : ''}
  <script src="widget.js" async></script>
  ${assets.beacon ? `<script src="${esc(assets.beacon)}" defer></script>` : ''}
</head>
<body class="dx ap">
  ${siteBar({ current: 'docs' })}
  <main class="ap-main">
    <section class="ap-hero">
      <p class="ap-kicker">Widget · v${esc(String(WIDGET_VERSION))}</p>
      <h1>The issuer's verdict, <em>on your token page</em></h1>
      <p class="ap-lede">One script tag puts a small card beside a stock token: is this the issuer's own contract on Base or Robinhood Chain, which issuer lists it, when it was checked, and how many look-alikes copied it lately. The full contract address, never a shortened one. Free, no key, no cookies, no reader profile.</p>
    </section>

    <section class="ap-sec" id="snippet" aria-labelledby="snippet-title">
      <div class="ap-sec-head"><h2 id="snippet-title">Copy and paste</h2><span class="ap-badge free">free</span></div>
      <p class="ap-sec-lede">By ticker, with the look-alike count:</p>
      ${codeBlock(widgetSnippet(origin, { ticker: DEMO_TICKER }))}
      <p class="ap-sec-lede">By contract address, the verdict on that exact contract:</p>
      ${codeBlock(widgetSnippet(origin, { address: EXAMPLE_ADDRESS }))}
      <p class="ap-sec-lede"><code>data-chain</code> is <code>base</code> or <code>robinhood</code>; <code>data-theme</code> is <code>auto</code> (the reader's setting), <code>dark</code> or <code>light</code>. The card fills its container from 280 px up. A page that adds cards later dispatches <code>pos-widget:scan</code> on <code>document</code>. The full guide: <a href="docs/how-to/embed-the-widget.md">Embed the widget</a>.</p>
    </section>

    <section class="ap-sec" id="live" aria-labelledby="live-title">
      <div class="ap-sec-head"><h2 id="live-title">Live</h2></div>
      <p class="ap-sec-lede">These are the widget itself, loaded from this site as your page would load it.</p>
      <div class="wg-grid">
        ${preview(280, 'dark', `data-chain="base" data-ticker="${DEMO_TICKER}"`)}
        ${preview(400, 'light', `data-chain="base" data-ticker="${DEMO_TICKER}"`)}
        ${preview(640, 'dark', `data-chain="base" data-address="${EXAMPLE_ADDRESS}"`)}
      </div>
    </section>

    <section class="ap-sec" id="says" aria-labelledby="says-title">
      <div class="ap-sec-head"><h2 id="says-title">What the card says</h2></div>
      <div class="wg-says">
        <div class="wg-s green"><b>Issuer-listed</b><span>the exact contract is on the issuer's own list, read in the last 15 minutes (Dinari's list on Base, read in full once a day: within the day, and checked for a change within the hour).</span></div>
        <div class="wg-s red"><b>Imitates X</b><span>not on the list, and it copies a listed token's symbol or name.</span></div>
        <div class="wg-s grey"><b>Not in the registry</b><span>not on the issuer's list: not necessarily fake, another issuer's token is not on it either.</span></div>
        <div class="wg-s amber"><b>Registry unavailable · Issuer list not fresh</b><span>the list could not be read, or not lately: the card says so and is never green on old data.</span></div>
      </div>
      <p class="ap-sec-lede">By ticker it adds how many look-alikes of that token were first seen in the last ${esc(String(WIDGET_WINDOW_DAYS))} days, with a link to them on ${esc(host.replace(/^https?:\/\//, ''))}. It never names a look-alike's own symbol, its deployer or anyone who bought it. Listed says whose contract it is, not that its price is fair or that it is safe to buy.</p>
    </section>

    <section class="ap-sec" id="privacy" aria-labelledby="privacy-title">
      <div class="ap-sec-head"><h2 id="privacy-title">Privacy and your CSP</h2></div>
      <p class="ap-sec-lede">The script reads only its own <code>data-*</code> attributes and puts one sandboxed iframe of ours in each card. We receive the chain, the address or ticker and the theme: never your cookies, storage or wallet. The frame is asked for with no Referer; the script tag sends none only with <code>referrerpolicy="no-referrer"</code>, which the snippets above carry. No cookie is set, nothing is stored in the reader's browser, nothing is loaded from anyone else. Like any web server ours sees the reader's IP address: its access log keeps it with the time and path, never the query, for three days. The exception is its error log: a request that fails at the server or is refused for too many requests or connections is written there whole, query included, with the reader's IP address, the host it was sent to and, when the browser sent one, the Referer (the page it came from), for the same three days. No analytics row is written for a card. Your page's CSS and scripts cannot reach the card, and ours cannot reach your page.</p>
      <p class="ap-sec-lede">Under a strict Content-Security-Policy, allow:</p>
      ${codeBlock(`script-src ${host};\nframe-src ${host};`)}
      <p class="ap-sec-lede">No <code>connect-src</code>, <code>style-src</code> or <code>img-src</code> is needed: the card is drawn inside the frame. Each reader may load up to ${esc(String(WIDGET_PER_MIN))} cards a minute, outside the API's limit.</p>
    </section>

    <p class="st-note">v${esc(version)} · <a href="docs/how-to/embed-the-widget.md">guide</a> · <a href="docs/how-to/embed-a-badge.md">the image badge</a> · facts with their time and source, not investment advice.</p>
  </main>
  ${siteFoot()}
</body>
</html>`
}
