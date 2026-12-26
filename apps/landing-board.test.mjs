// apps/landing-board.test.mjs: the landing's look-alikes block, #findings. Until the home cut (owner, 24.12) a wall of
// findings stood here (apps/stocks-board.mjs, 22.11: written into the page by the server, redrawn by app.js, its token
// cells the contract, never a creator's text). The cut left one line with a count and a link; the owner brought a short
// block back on 25.12 ("bring them back and refresh the motion"): the week's freshest five, what wallets paid, the link.
// Its renderer is apps/stocks-home-blocks.mjs, held in full by apps/landing-return.test.mjs. What the old board guarded,
// and where it is guarded now:
//   - none of a creator's text on the home page: a row carries the issuer's symbol, how it copies, a cut address and an
//     age (below, and apps/untrusted-text.test.mjs on the served page);
//   - a reader without scripts sees the finding: the server writes the block into the page (below, and
//     apps/landing-return.test.mjs on the served page);
//   - a page that hides Robinhood Chain says Base alone (apps/landing-return.test.mjs, apps/trust-strip.test.mjs);
//   - the issuer's contract never counted open: the count is read through the publication gate (apps/claim-gate.test.mjs);
//   - every case one link away: the block links /impostors, whose own suite pins its rows (apps/impostors-page.test.mjs).
// Run: node apps/landing-board.test.mjs
// @ts-check
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { lookRowsOf, lookHtml, newInWeek, withSlot, LOOK_SLOT, LOOK_SHOWN } from './stocks-home-blocks.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const read = (/** @type {string} */ p) => fs.readFileSync(path.join(HERE, p), 'utf8')
const html = read('stocks-web/index.html')
const js = read('stocks-web/app.js')
const server = read('stocks-web.mjs')
let passed = 0, failed = 0
/** @param {string} name @param {unknown} ok @param {string} [detail] */
const check = (name, ok, detail = '') => { if (ok) { passed++; console.log('  ok  ' + name) } else { failed++; console.log('  FAIL ' + name + (detail ? ' :: ' + detail : '')) } }

console.log('the old wall stays gone')
{
  check('no board module is left, and the server imports none', !fs.existsSync(path.join(HERE, 'stocks-board.mjs')) && !/stocks-board\.mjs|boardOf|withBoard|landingBoard/.test(server))
  check('no table of findings and no count cells on the page', !/id="board-(rows|counts|empty)"/.test(html) && !/<table/.test(html.slice(html.indexOf('id="findings"'))))
  check('app.js draws none: no rows, no counts, no case archive read for it', !/findingsBoard|board-rows|board-counts|board-empty|BOARD_/.test(js))
}

console.log('the short block in its place')
{
  const at = (/** @type {string} */ s) => html.indexOf(s)
  check('one block, after connecting an agent and before trust, as the board stood', html.split('<!--look-->').length === 2 && at('<!--look-->') > at('id="mcp"') && at('<!--look-->') < at('id="faq"'))
  check('...a section with the board\'s ids, so an old link lands on its heading', /<section class="board sec" id="findings" aria-labelledby="board-title">/.test(html) && /<h2 id="board-title">Look-alikes we flagged this week<span class="base-only"> on Base<\/span><\/h2>/.test(html) && html.split(' id="findings"').length === 2 && html.split(' id="board-title"').length === 2)
  check('...a note that a row is a claim with evidence, and the link to every case', /<p class="board-note">A claim with evidence, not a verdict\.[^<]*<a class="inline-link" href="impostors">Every case on Look-alikes →<\/a><\/p>/.test(html))
  const now = Date.parse('2026-12-25T12:00:00Z')
  const items = Array.from({ length: 9 }, (_, i) => ({ address: '0x' + String(i + 1).padStart(2, '0').repeat(20), registry_symbol: 'NVDAc', kind: 'registry_symbol', first_seen_at: new Date(now - (i + 1) * 3600e3).toISOString(), symbol: '<img src=x onerror=alert(1)>', name: 'Visit evil.example to claim' }))
  const { rows } = lookRowsOf([{ chain: 'base', items }], { now })
  const week = newInWeek(items, now)
  const block = lookHtml({ rows, week, open: 9, chains: ['base'], paid: null, now })
  check(`the server's block: ${LOOK_SHOWN} rows, never a creator's symbol or name`, (block.match(/<li class="look-row"/g) || []).length === LOOK_SHOWN && !/onerror|<img|evil\.example|Visit /.test(block), block.slice(0, 300))
  check('...a page without scripts reads it: the server writes it in, whole, in the slot', withSlot(html, LOOK_SLOT, block).includes(block) && withSlot(html, LOOK_SLOT, block).split('<!--look-->').length === 2 && /withSlot\(page, LOOK_SLOT, strip\.look\)/.test(server))
  check('...as written, it says no figure: the counts are the server\'s', !/\d/.test((html.match(LOOK_SLOT) || [''])[0].replace(/<[^>]+>/g, '')))
  check('...and links nowhere outside the site', !/href="https?:/.test(block + (html.match(LOOK_SLOT) || [''])[0]))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
