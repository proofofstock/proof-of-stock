// @ts-check
// apps/stocks-terminal-frame.mjs: what the terminal is made of, for the two pages that carry it: the home page
// (apps/stocks-web/index.html, served by apps/stocks-web.mjs) and the preview at /terminal-next
// (apps/stocks-terminal-next-page.ts). Its files, the data its script reads and its frame's markup.
//
// ⚠ ITS FILES ARE SERVED UNDER A VERSION, /tn/<hash of all of them>/<name>. The script imports its modules by relative
//   paths, so a release is a new folder for every one of them at once: no browser or edge can mix the new page with an
//   old script or an old module, however long it keeps a .js (deployment/CLOUDFLARE.md raises our max-age to hours).
// ⚠ WORDS ARE HANDED OVER, NOT COPIED. The rules' and the facts' words and the API's bounds go into the page from the
//   modules that own them, as JSON the script reads; so do the chains' names and the explorers.

import crypto from 'node:crypto'
import fs from 'node:fs'
import { RULE_WORDS, FACT_REASONS } from '../evm/core/stocks/unchecked-detail.mjs'
import { USD_MIN, USD_MAX } from '../evm/core/stocks/simulate.mjs'

/** The terminal's own files: published name to the file under apps/. */
export const TERMINAL_FILES = /** @type {Readonly<Record<string, readonly [string, string]>>} */ (Object.freeze({
  'terminal-next.css': ['stocks-web/terminal-next.css', 'text/css; charset=utf-8'],
  'terminal-next.js': ['stocks-web/terminal-next.js', 'text/javascript; charset=utf-8'],
  'terminal-next-model.js': ['stocks-web/terminal-next-model.js', 'text/javascript; charset=utf-8'],
  'terminal-next-ask.js': ['stocks-web/terminal-next-ask.js', 'text/javascript; charset=utf-8'],
  'terminal-next-dom.js': ['stocks-web/terminal-next-dom.js', 'text/javascript; charset=utf-8'],
  'terminal-next-more.js': ['stocks-web/terminal-next-more.js', 'text/javascript; charset=utf-8'],
  // The site's own module for the swap links, as it is: one set of links for the server and the page.
  'terminal-next-links.js': ['stocks-wallet-links.mjs', 'text/javascript; charset=utf-8'],
}))

/** The files as they are now, read once, and the version they share. */
export function readTerminalFiles () {
  const files = new Map(Object.entries(TERMINAL_FILES).map(([name, [file, type]]) => [name, { body: fs.readFileSync(new URL(file, import.meta.url)), type }]))
  const hash = crypto.createHash('sha256')
  for (const [name, f] of files) hash.update(name).update('\0').update(f.body)
  const version = hash.digest('hex').slice(0, 12)
  return { files, version, path: (/** @type {string} */ name) => `tn/${version}/${name}` }
}

/** @typedef {{ gecko: string, explorer: string | null }} ChainFacts */

const CHAINS = /** @type {const} */ ([
  { id: 'base', short: 'Base', label: 'Base', issuer: 'Coinbase', explorerName: 'Basescan' },
  { id: 'robinhood', short: 'Robinhood', label: 'Robinhood Chain', issuer: 'Robinhood', explorerName: 'the explorer' },
])

/**
 * What the script needs from the server's own modules, as JSON. "<" is escaped, so nothing in it can close the tag.
 * @param {{ chains: Record<string, ChainFacts>, links: string }} o
 */
export function screenData ({ chains, links }) {
  const byId = Object.fromEntries(CHAINS.map((c) => {
    const f = chains[c.id]
    return [c.id, { label: c.label, issuer: c.issuer, token: f ? `https://www.geckoterminal.com/${f.gecko}/tokens/` : '', explorer: f?.explorer ? `${f.explorer}/token/` : '', explorerName: c.explorerName }]
  }))
  return JSON.stringify({ ruleWords: RULE_WORDS, factWords: FACT_REASONS, chains: byId, usdMin: USD_MIN, usdMax: USD_MAX, links }).replace(/</g, '\\u003c')
}

/** The terminal's frame: the line, the last tokens, the view the script draws in, and the pool data's credit,
 *  which no view of the script hides: GeckoTerminal's licence asks for it wherever its numbers show. */
export function terminalShell () {
  return `    <div class="tn-shell" id="tn">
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
      <div class="tn-view" id="tn-out" tabindex="-1" aria-live="polite" data-view="gaps"><p class="tn-dim tn-load">Loading…</p><p class="tn-stuck">The terminal did not load. <a class="inline-link" href="">Refresh the page.</a></p></div>
      <p class="tn-credit" id="tn-credit">On-chain data provided by <a class="inline-link" href="https://www.geckoterminal.com/" target="_blank" rel="noopener">GeckoTerminal</a></p>
    </div>`
}
