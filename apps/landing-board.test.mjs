// apps/landing-board.test.mjs: the landing's wall of findings, and what stands in its place since the home cut (owner,
// 24.12). Until then the board was written into the page by the server (apps/stocks-board.mjs, 22.11: a reader that runs
// no script saw nothing where a browser saw 24 rows) and redrawn by app.js, its token cells the contract, never a
// creator's text. The owner took it off the home page: it repeated Look-alikes (/impostors). One line stands in its place,
// with the strip's own look-alike figure and the link; #findings and #board-title still land on it.
//
// What the board guarded, and where it is guarded now:
//   - none of a creator's text on the home page: the line holds a count and fixed words only (below, and
//     apps/untrusted-text.test.mjs on the served page);
//   - a reader without scripts sees the finding: the server writes the line's figure into the page (below, and
//     apps/trust-strip.test.mjs on the served page);
//   - a page that hides Robinhood Chain says Base alone: the strip and the line count Base's list alone while no-rh is
//     on (apps/trust-strip.test.mjs);
//   - the issuer's contract never counted open: the count is read through the publication gate (apps/claim-gate.test.mjs);
//   - every case one link away: the line links /impostors, whose own suite pins its rows (apps/impostors-page.test.mjs).
// Run: node apps/landing-board.test.mjs
// @ts-check
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { trustStripOf, lookLineHtml, withLookLine, LOOK_LINE_SLOT } from './stocks-trust-strip.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const read = (/** @type {string} */ p) => fs.readFileSync(path.join(HERE, p), 'utf8')
const html = read('stocks-web/index.html')
const js = read('stocks-web/app.js')
const css = read('stocks-web/style.css')
const server = read('stocks-web.mjs')
let passed = 0, failed = 0
/** @param {string} name @param {unknown} ok @param {string} [detail] */
const check = (name, ok, detail = '') => { if (ok) { passed++; console.log('  ok  ' + name) } else { failed++; console.log('  FAIL ' + name + (detail ? ' :: ' + detail : '')) } }

console.log('the board is gone, from the page, the server and the script')
{
  check('no board module is left, and the server imports none', !fs.existsSync(path.join(HERE, 'stocks-board.mjs')) && !/stocks-board\.mjs|boardOf|withBoard|landingBoard/.test(server))
  check('no board markup on the page: no table, no rows, no counts, no empty line, no note', !/class="board|id="board-(rows|counts|empty)"|<table/.test(html))
  check('no script draws one: no fetch of the case archive for it, no rows, no counts', !/findingsBoard|board-rows|board-counts|board-empty|BOARD_/.test(js))
  check('no style is left for it', !/\.board[-\s{.,:]/.test(css))
}

console.log('the line in its place')
{
  const slot = (html.match(LOOK_LINE_SLOT) || [''])[0]
  check('one line, after connecting an agent and before trust, as the board stood', html.split('<!--look-line-->').length === 2 && html.indexOf('<!--look-line-->') > html.indexOf('id="mcp"') && html.indexOf('<!--look-line-->') < html.indexOf('id="faq"'))
  check('...keeping the board\'s ids, so an old link lands on it', /<p class="cut-line cut-look sec" id="findings"><span class="old-anchor" id="board-title"><\/span>/.test(slot) && html.split(' id="findings"').length === 2 && html.split(' id="board-title"').length === 2)
  check('...as written, fixed words and the link to every case, no figure until the server writes one', /Open look-alikes<span class="base-only"> on Base<\/span>, each with its evidence\. <a class="inline-link" href="impostors">See them on Look-alikes →<\/a><\/p>/.test(slot) && !/\d/.test(slot.replace(/<!--[^>]*-->/g, '')))
  // A creator's symbol and name are the only untrusted text a board row carried; the line has no place for one.
  const tiles = trustStripOf({ impostors: [{ chain: 'base', items: 4 }, { chain: 'robinhood', items: 2 }], today: '2026-11-30', lookalikeChains: ['base'] })
  const line = lookLineHtml(tiles) || ''
  const words = line.replace(/<[^>]+>/g, '')
  check('the server\'s line is the count and fixed words, nothing from a token', words === '4 open look-alikes on Base, each with its evidence. See them on Look-alikes →', words)
  check('...a page without scripts reads it: the server writes it in, whole, in the slot', withLookLine(html, line).includes(line) && withLookLine(html, line).split('<!--look-line-->').length === 2 && /withLookLine\(/.test(server))
  check('...and links nowhere outside the site', !/href="https?:/.test(line + slot))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
