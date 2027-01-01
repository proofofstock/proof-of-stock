// apps/stocks-terminal-next-page.ts: the new terminal at its preview address, /terminal-next: one search line and one clear
// answer, for a person and for an agent. Behind a switch (apps/stocks-terminal-switch.mjs), noindex, linked from nowhere;
// the home page carries the same terminal. Pure: this writes the page's frame, the screen is drawn by
// apps/stocks-web/terminal-next.js from the site's own answers.
//
// ⚠ ORDINARY MARKUP. No Shadow DOM, headings with text, an aria-live answer: a program that reads the page reads the same
//   verdict a person sees.
// The frame, the files and the data are apps/stocks-terminal-frame.mjs, which the home page shares.

import { siteBar, siteFoot } from './stocks-nav.mjs'
import { escapeHtml } from '../evm/core/stocks/page-meta.mjs'
import { TERMINAL_FILES, screenData, terminalShell } from './stocks-terminal-frame.mjs'

export const TERMINAL_PATH = '/terminal-next'
export { TERMINAL_FILES, screenData }
export interface Assets { css: string, screenCss: string, screenJs: string, links: string, beacon: string }
export type ChainFacts = { gecko: string, explorer: string | null }

const esc = (s: unknown): string => String(escapeHtml(s))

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
${terminalShell()}
    <noscript><p class="tn-dim">The terminal needs JavaScript. A program can ask the same question: see <a href="docs/how-to/check-before-buy.md">check_before_buy</a>.</p></noscript>
  </main>
  ${siteFoot()}
</body>
</html>`
}
