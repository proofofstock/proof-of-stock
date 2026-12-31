// apps/stocks-terminal-next-page.ts: the new terminal at its preview address, /terminal-next: one search line and one clear
// answer, for a person and for an agent. Behind a switch (apps/stocks-terminal-switch.mjs), noindex, linked from nowhere;
// the present terminal on the home page is untouched. Pure: this writes the page's frame, the screen is drawn by
// apps/stocks-web/terminal-next.js from the site's own answers.
//
// ⚠ ORDINARY MARKUP. No Shadow DOM, headings with text, an aria-live answer: a program that reads the page reads the same
//   verdict a person sees.
// ⚠ WORDS ARE HANDED OVER, NOT COPIED. The rules' and the facts' words and the API's bounds go into the page from the modules that own
//   them, as JSON the script reads; so do the chains' names and the explorers.

import { siteBar, siteFoot } from './stocks-nav.mjs'
import { escapeHtml } from '../evm/core/stocks/page-meta.mjs'
import { RULE_WORDS, FACT_REASONS } from '../evm/core/stocks/unchecked-detail.mjs'
import { USD_MIN, USD_MAX } from '../evm/core/stocks/simulate.mjs'

export const TERMINAL_PATH = '/terminal-next'
/** The page's own files, served only while the switch is on: published name to the file under apps/. */
export const TERMINAL_FILES: Readonly<Record<string, readonly [string, string]>> = Object.freeze({
  '/terminal-next.css': ['stocks-web/terminal-next.css', 'text/css; charset=utf-8'],
  '/terminal-next.js': ['stocks-web/terminal-next.js', 'text/javascript; charset=utf-8'],
  '/terminal-next-model.js': ['stocks-web/terminal-next-model.js', 'text/javascript; charset=utf-8'],
  '/terminal-next-ask.js': ['stocks-web/terminal-next-ask.js', 'text/javascript; charset=utf-8'],
  '/terminal-next-dom.js': ['stocks-web/terminal-next-dom.js', 'text/javascript; charset=utf-8'],
  '/terminal-next-more.js': ['stocks-web/terminal-next-more.js', 'text/javascript; charset=utf-8'],
  // The site's own module for the swap links, as it is: one set of links for the server and the page.
  '/terminal-next-links.js': ['stocks-wallet-links.mjs', 'text/javascript; charset=utf-8'],
})

export interface Assets { css: string, screenCss: string, screenJs: string, links: string, beacon: string }
export interface ChainFacts { gecko: string, explorer: string | null }

const esc = (s: unknown): string => String(escapeHtml(s))
const CHAINS = [
  { id: 'base', short: 'Base', label: 'Base', issuer: 'Coinbase', explorerName: 'Basescan' },
  { id: 'robinhood', short: 'Robinhood', label: 'Robinhood Chain', issuer: 'Robinhood', explorerName: 'the explorer' },
] as const

/** What the script needs from the server's own modules, as JSON. "<" is escaped, so nothing in it can close the tag. */
export function screenData ({ chains, links }: { chains: Record<string, ChainFacts>, links: string }): string {
  const byId = Object.fromEntries(CHAINS.map((c) => {
    const f = chains[c.id]
    return [c.id, { label: c.label, issuer: c.issuer, token: f ? `https://www.geckoterminal.com/${f.gecko}/tokens/` : '', explorer: f?.explorer ? `${f.explorer}/token/` : '', explorerName: c.explorerName }]
  }))
  return JSON.stringify({ ruleWords: RULE_WORDS, factWords: FACT_REASONS, chains: byId, usdMin: USD_MIN, usdMax: USD_MAX, links }).replace(/</g, '\\u003c')
}

export function terminalPage ({ assets, chains }: { assets: Assets, chains: Record<string, ChainFacts> }): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Terminal, preview · Proof of Stock</title>
  <meta name="description" content="Search a tokenized stock by ticker, company or address: is it the issuer's own token, and can its price be trusted for your amount.">
  <meta name="robots" content="noindex">
  <meta name="theme-color" content="#050608">
  <link rel="stylesheet" href="${esc(assets.css)}">
  <link rel="stylesheet" href="${esc(assets.screenCss)}">
  <script type="application/json" id="tn-data">${screenData({ chains, links: assets.links })}</script>
  <script type="module" src="${esc(assets.screenJs)}"></script>
  <script src="${esc(assets.beacon)}" defer></script>
</head>
<body class="tn-body">
  ${siteBar({ current: null })}
  <main class="tn-main">
    <h1 class="tn-sr">Is this stock token real, and can its price be trusted?</h1>
    <div class="tn-shell" id="tn">
      <form class="tn-cmd" id="tn-form" role="search" autocomplete="off" novalidate>
        <span class="tn-lens" aria-hidden="true"></span>
        <input class="tn-q" id="tn-q" type="text" role="combobox" aria-expanded="false" aria-controls="tn-sug" aria-autocomplete="list" aria-label="Ticker, company or address" placeholder="Ticker, name or address" spellcheck="false" autocapitalize="off" autocorrect="off" autocomplete="off" enterkeyhint="search" maxlength="80">
        <select class="tn-chain" id="tn-chain" aria-label="Chain">${CHAINS.map((c) => `<option value="${c.id}">${c.short}</option>`).join('')}<option value="all">Both</option></select>
        <div class="tn-seg" role="group" aria-label="Chain">
          ${CHAINS.map((c, i) => `<button type="button" data-chain="${c.id}" aria-pressed="${i === 0}">${c.short}</button>`).join('')}<button type="button" data-chain="all" aria-pressed="false">Both</button>
        </div>
        <div class="tn-sug" id="tn-sug" role="listbox" aria-label="Tokens" hidden></div>
      </form>
      <div class="tn-tabs">
        <div class="tn-hist" id="tn-hist" role="group" aria-label="Last tokens"></div>
        <div class="tn-seg" role="group" aria-label="Who reads the answer"><button type="button" data-who="human" aria-pressed="true">Human</button><button type="button" data-who="agent" aria-pressed="false">Agent</button></div>
      </div>
      <div class="tn-view" id="tn-out" tabindex="-1" aria-live="polite"><p class="tn-dim">Loading…</p></div>
      <p class="tn-credit" id="tn-credit">On-chain data provided by <a class="inline-link" href="https://www.geckoterminal.com/" target="_blank" rel="noopener">GeckoTerminal</a></p>
    </div>
    <noscript><p class="tn-dim">The terminal needs JavaScript. A program can ask the same question: see <a href="docs/how-to/check-before-buy.md">check_before_buy</a>.</p></noscript>
  </main>
  ${siteFoot()}
</body>
</html>`
}
