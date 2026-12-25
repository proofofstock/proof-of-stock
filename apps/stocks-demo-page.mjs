// apps/stocks-demo-page.mjs: /demo, the Demo Agent (owner, 25.11): an agent that finds a stock token the way anyone
// would, by searching the market for its name, and lets Proof of Stock tell the original from the fakes. The reader picks
// a stock (Circle first: three tokens on Base carry its exact symbol); the agent lists every token on Base that bears
// the name, Proof of Stock rules on all of them at once, and the agent goes on with the issuer's own only: its passport,
// Proof of Stock's simulate_buy (a live quote for that amount held to the issuer's price, and a dry run of the swap in a
// simulated block), and a swap on Aerodrome nobody has signed. One switch tells the same run three ways: plain, trader,
// developer.
//
// ⚠ THE PAGE RUNS THE EXAMPLES, NOT A COPY OF THEM. apps/stocks-web/demo.js imports the guard package and its
// examples/agent-search.mjs (which ends in agent-buy.mjs) as the server serves them (/guard/...), and draws what they
// report through onStep. What the page shows is what the examples do; a fix there is a fix here.
// ⚠ NO ADDRESS IS MADE UP. The tokens come from a live market search and the verdicts from Proof of Stock, at the
// moment the reader asks. A stock with no fake on the market today shows none.
// ⚠ IT NEVER SIGNS AND HOLDS NO KEY. Nothing on this page asks a wallet for anything: it builds an unsigned transaction
// for an address the reader types, and links to Aerodrome with the checked contract filled in. Signing is the reader's.
// ⚠ ONE PAGE TALKS TO THREE OTHER HOSTS. The market search (GeckoTerminal) comes straight from the reader's browser, and
// so, in the Developer view with the reader's own wallet only, does the route of the unsigned swap (KyberSwap). The
// guard reads Base itself before it allows a buy (its pause and the sequencer, guard 0.5.0) at its BASE_RPC, and the
// buy reads the token's decimals there. The quote and the dry run are ours (/api/simulate), from this site. Only this
// page's CSP lets the three through (demoCsp); every other page keeps connect-src 'self'. The demo is Base only, so
// Robinhood Chain's RPC is not among them.
//
// Server-rendered so a reader that runs no script still reads what the agent does and why, step by step.

import { siteBar, siteFoot } from './stocks-nav.mjs'
import { KYBER } from '../packages/proofofstock-guard/examples/agent-buy.mjs'
import { GECKO } from '../packages/proofofstock-guard/examples/agent-search.mjs'
import { BASE_RPC } from '../packages/proofofstock-guard/index.mjs'

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/** The stocks offered as buttons, first one preselected. Each is issuer-listed on Base; its ticker spares a lookup. */
export const DEMO_STOCKS = Object.freeze([
  Object.freeze({ query: 'Circle', ticker: 'CRCL' }),
  Object.freeze({ query: 'Tesla', ticker: 'TSLA' }),
  Object.freeze({ query: 'SanDisk', ticker: 'SNDK' }),
  Object.freeze({ query: 'NVIDIA', ticker: 'NVDA' }),
  Object.freeze({ query: 'Apple', ticker: 'AAPL' }),
  Object.freeze({ query: 'Amazon', ticker: 'AMZN' }),
])
/** The quick amounts under the field, in USDC (owner, 26.11). */
export const DEMO_AMOUNTS = Object.freeze([10, 100, 1000, 10000])
/** The only hosts outside ours the page may reach: the search, the route of the unsigned swap, and the Base node the
 * guard reads the issuer's pause and the sequencer from (guard 0.5.0, #388: without it every check came back unknown,
 * 09.12 to 16.12). Taken from the examples and the guard, so they cannot drift. */
export const DEMO_HOSTS = Object.freeze([new URL(GECKO).origin, new URL(KYBER).origin, new URL(BASE_RPC).origin])
/** The site's CSP with connect-src widened to DEMO_HOSTS, and nothing else changed. */
export const demoCsp = (csp) => csp.replace("connect-src 'self'", `connect-src 'self' ${DEMO_HOSTS.join(' ')}`)

/** The three ways the page tells a run, in the switch's order. */
export const VIEWS = Object.freeze([
  Object.freeze({ id: 'plain', label: 'Plain', hint: 'the story in plain words' }),
  Object.freeze({ id: 'trader', label: 'Trader', hint: 'liquidity, price gap, price age, minimum received' }),
  Object.freeze({ id: 'dev', label: 'Developer', hint: 'the calls and what they answered' }),
])

/** The steps, as the page tells them without running anything. */
export const STEPS = Object.freeze([
  ['You pick a stock', 'Circle, Tesla, SanDisk, NVIDIA, Apple, Amazon, or any company or ticker you type.'],
  ['The agent searches the market', 'Like anyone would: every token on Base whose name or symbol says that stock. Often there are several, and they look alike.'],
  ['Proof of Stock checks them all', 'One call for every token found: is it on the issuer\'s own list, or does it copy a token that is?'],
  ['The look-alikes and the unknown are dropped', 'A copy of the issuer\'s symbol is a look-alike. A token simply not on the list may be another issuer\'s: the agent cannot vouch for it, so it skips it too.'],
  ['The original', 'The one the issuer itself put on Base. The agent buys that one only, and reads its passport: still minted, not paused, the issuer\'s price.'],
  ['Proof of Stock simulates the buy', 'Its simulate_buy quotes that exact amount live, from Aerodrome\'s own pools or KyberSwap, whichever is fit for the size, and holds it to the issuer\'s price. The agent refuses a price more than 3% from the issuer\'s, or an answer for any other contract.'],
  ['A dry run, then the swap', 'Proof of Stock runs that very swap in a simulated block: it would go through, it would revert, or it cannot tell, and why. This page has no wallet, so the dry run is for an example address from Proof of Stock\'s docs, and no money moves. A live agent then swaps with its own wallet, at no more than 3% over the issuer\'s price. To buy yourself, open the token\'s passport in the terminal.'],
])

/**
 * @param {object} p
 * @param {string} p.version
 * @param {{ css: string, docsCss: string, demoCss: string, demoJs: string, guard?: string, beacon?: string }} p.assets  guard: the
 *   versioned folder the guard's files are served under (stocks-web.mjs guardVersion); demo.js imports them from there
 */
export function demoPage ({ version, assets }) {
  const views = VIEWS.map((v, i) => `<button type="button" class="dm-view" data-view="${esc(v.id)}" aria-pressed="${i === 0}" title="${esc(v.hint)}">${esc(v.label)}</button>`).join('')
  const amounts = DEMO_AMOUNTS.map((n) => `<button type="button" class="dm-amt" data-usd="${n}">$${n.toLocaleString('en-US')}</button>`).join('') +
    '<button type="button" class="dm-amt dm-clear" id="dm-clear">clear</button>'
  const chips = DEMO_STOCKS.map((s, i) => `<button type="button" class="dm-chip" data-query="${esc(s.query)}" data-ticker="${esc(s.ticker)}" aria-pressed="${i === 0}">${esc(s.query)}<span>${esc(s.ticker)}</span></button>`).join('')
  const steps = STEPS.map(([t, d], i) => `<li><span class="dm-n">${i + 1}</span><div><b>${esc(t)}</b><p>${esc(d)}</p></div></li>`).join('')
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Demo Agent: it finds the issuer's stock token and dry-runs the buy · Proof of Stock</title>
  <meta name="description" content="Ask for a stock token on Base. The Demo Agent tells the issuer's token from the look-alikes, quotes your size and dry-runs the swap. Live data, nothing signed.">
  <meta name="theme-color" content="#08090c" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f4f6f9" media="(prefers-color-scheme: light)">
  <link rel="icon" type="image/svg+xml" href="favicon.svg">
  <link rel="stylesheet" href="${esc(assets.css)}">
  <link rel="stylesheet" href="${esc(assets.docsCss)}">
  <link rel="stylesheet" href="${esc(assets.demoCss)}">
  <script type="module" src="${esc(assets.demoJs)}"></script>
  ${assets.beacon ? `<script src="${esc(assets.beacon)}" defer></script>` : ''}
</head>
<body class="dx ap dm" data-view="plain" data-guard="${esc(assets.guard || 'guard/')}">
  ${siteBar({ current: 'demo' })}
  <main class="ap-main dm-main">
    <section class="ap-hero dm-hero">
      <p class="ap-kicker">Demo Agent · live</p>
      <h1>Demo Agent <em>finds the real stock</em></h1>
      <p class="ap-lede">Pick a stock. The agent searches Base the way anyone would and finds every token that carries the name. Proof of Stock tells the look-alikes from the issuer's original, and the agent goes for the original only: Proof of Stock simulates the buy, a live quote held to the issuer's price and a dry run of the swap. A live agent would then swap with its own wallet; here the swap is simulated and no money moves.</p>
      <p class="dm-glossary">New to this? Coinbase issues tokenized stocks on <b>Base</b>, its network; their tickers end in "c" (CRCLc is Circle). You pay in <b>USDC</b>, a digital dollar. Anyone can make a token with the same name, so the agent checks which one Coinbase issued.</p>
      <ul class="dm-promise" aria-label="What this page never does">
        <li><span class="i i-check" aria-hidden="true"></span>Never signs: the swap is simulated</li>
        <li><span class="i i-check" aria-hidden="true"></span>No keys, no wallet connection</li>
        <li><span class="i i-check" aria-hidden="true"></span>Live data: market search, Proof of Stock, a live quote and dry run</li>
      </ul>
    </section>

    <section class="dm-stage" aria-label="The agent">
      <div class="dm-top">
        <div class="dm-views" role="group" aria-label="Tell it for">${views}</div>
        <span class="dm-live" id="dm-live" hidden><span class="dm-dot" aria-hidden="true"></span>running</span>
      </div>
      <ol class="dm-log" id="dm-log" aria-live="polite" aria-label="The conversation"></ol>
      <form class="dm-ask" id="dm-ask" autocomplete="off">
        <div class="dm-chips" role="group" aria-label="Find a stock">${chips}</div>
        <label class="sr" for="dm-q">Or type a company or a ticker</label>
        <input id="dm-q" name="q" value="${esc(DEMO_STOCKS[0].query)}" placeholder="A company or a ticker" spellcheck="false" maxlength="40">
        <button type="submit" class="dm-run" id="dm-run">Search<span class="i i-arrow" aria-hidden="true"></span></button>
        <div class="dm-amtrow">
          <details class="dm-more">
            <summary>Amount</summary>
            <label for="dm-usd">Amount to quote, in USDC</label>
            <input id="dm-usd" name="usd" value="20" inputmode="decimal" spellcheck="false" maxlength="8">
          </details>
          <!-- Quick amounts (owner, 26.11): a click writes "<stock> <amount>$" into the field; with no stock there, a random one. -->
          <div class="dm-amts" role="group" aria-label="Quick amounts">${amounts}</div>
        </div>
        <p class="dm-err" id="dm-usd-err" role="alert" hidden>Enter an amount from $1 to $1,000,000, like 250 or 2,000.</p>
        <!-- The wallet is for developers only (owner, 25.11): shown in the Developer view, ignored in the others. -->
        <details class="dm-more dm-dev-only" id="dm-wallet">
          <summary>For developers: dry-run and build the swap for your wallet</summary>
          <label for="dm-from">Your wallet's public address (optional; never a key). Proof of Stock dry-runs the swap for it in place of the example address (sent in a POST body, kept nowhere), and the swap is built through KyberSwap's router and not signed.</label>
          <input id="dm-from" name="from" value="" placeholder="0x…" spellcheck="false" maxlength="42">
        </details>
        <p class="dm-noscript" id="dm-noscript">This demo runs in your browser and needs JavaScript. What it does is below.</p>
      </form>
    </section>

    <section class="ap-sec dm-how" aria-labelledby="dm-how-title">
      <div class="ap-sec-head"><h2 id="dm-how-title">What happens, step by step</h2></div>
      <ol class="dm-steps">${steps}</ol>
      <p class="ap-sec-lede">The page runs <a href="https://github.com/proofofstock/proof-of-stock/blob/main/packages/proofofstock-guard/examples/agent-search.mjs">examples/agent-search.mjs</a> and <a href="https://github.com/proofofstock/proof-of-stock/blob/main/packages/proofofstock-guard/examples/agent-buy.mjs">agent-buy.mjs</a> from the <a href="docs/how-to/check-before-listing.md">guard package</a> as they are. Your agent can make the same check in one line: <code>npm install @proofofstock/guard</code>, then <code>await guard.beforeBuyMany('base', tokens)</code> on everything a search turns up.</p>
    </section>

    <p class="st-note">v${esc(version)} · prices are quotes at the moment you run it, not advice · token names come from the market search and are shown as written, without links · the market search comes from GeckoTerminal straight from your browser, the quote and the dry run from Proof of Stock's <a href="docs/reference/http-api.md#route-simulate">simulate_buy</a>, and a swap built for your wallet in the Developer view from KyberSwap's aggregator; the swap button opens Aerodrome, which shows its own price · <a href="docs/how-to/check-before-listing.md">the guard</a>, <a href="api">the API</a>.</p>
  </main>
  ${siteFoot()}
</body>
</html>`
}
