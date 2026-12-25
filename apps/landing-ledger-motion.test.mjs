// apps/landing-ledger-motion.test.mjs: the motion of the landing's "$100 of NVDAc on Base" answer (owner, 16.12), outside a
// browser. The block left the page with the home cut (owner, 24.12) and its motion went to the hero card, the same
// answer: apps/stocks-web/motion.js plays the card's rows once and swaps a fresh card in; what it moves is checked in a
// real browser by apps/landing-ledger-motion-browser.test.mjs. This holds the rest:
//   - the figures it shows are in the page as text from the first paint, each the answer's own, and none is counted up
//     (outside review, 23.12: a count caught mid-way read as a loss that was not there); the pay / get / sell-back row
//     is the hero's card alone since 23.12 (owner), so the block holds none;
//   - the script is a file of its own, versioned, kept by the worker, typed (tsc --checkJs, strict), and asks nothing but
//     our own /live-example; it writes no markup from text and its keyframes name transform and opacity only;
//   - /live-example serves the same block the landing carries, or 204, never indexed; a minute's public cache and an
//     ETag (an unchanged block is a 304), a cap per address; the page asks only while shown, less often when nothing changes;
//   - the stylesheet holds a table row unseen only until it plays, shows everything at once under reduced motion and
//     uses the theme's colours.
//
// It opts in to the type check, which scripts/typecheck.test.mjs runs (tsconfig.browser.json).
//
// Run: node apps/landing-ledger-motion.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { ledgerHtml } from './stocks-dry-run.mjs'
import { ledgerAnswer } from './landing-ledger.fixture.mjs'
import { heroCardHtml } from './stocks-hero-card.mjs'
import { createStocksWeb } from './stocks-web.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const html = read('./stocks-web/index.html'), css = read('./stocks-web/style.css'), js = read('./stocks-web/motion.js'), server = read('./stocks-web.mjs'), worker = read('./stocks-web/sw.js')
const code = js.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')

console.log('the figures are in the page before any motion')
{
  // Since 23.12 the pay / get / sell-back row is the hero's card alone (owner: shown twice it read as a repeat); the
  // block's own figures are the table's and the proof's, written as text, and none is counted.
  const a = ledgerAnswer()
  const live = ledgerHtml(a)
  check('the price and the dollars back are written as text in the table, the answer\'s own figures', live.includes('<span class="cmp-num">$218.96</span> each') && live.includes('<span class="cmp-num">$99.42</span> back'))
  check('the block has no pay / get / sell-back row, with or without an answer', !/cmp-step|cmp-flow|cmp-hero|cmp-arrow/.test(live + ledgerHtml(null)) && !/cmp-step|cmp-flow|cmp-hero/.test(html))
  check('no figure is a count: no data-roll, with or without an answer, nor in the page', !live.includes('data-roll') && !ledgerHtml(null).includes('data-roll') && !html.includes('data-roll'))
}

console.log('the script')
check('served as its own file, versioned in the page, kept by the worker, never inline', /'\/motion\.js': \['motion\.js'/.test(server) && server.includes("replace('src=\"motion.js\"'") && html.includes('<script src="motion.js" defer></script>') && worker.includes('|motion\\.js|'))
check('it is type-checked: // @ts-check on its first line', js.startsWith('// @ts-check\n'))
check('it asks only our own /live-example: no other address, no storage, no socket', (code.match(/fetch\(/g) || []).length === 1 && /new URL\('live-example', document\.baseURI\)/.test(code) && !/XMLHttpRequest|WebSocket|EventSource|sendBeacon|import\(|localStorage|sessionStorage|cookie|https?:/.test(code))
check('with a fresh answer it takes the hero card, aside#hero-ev.ev only, parsed inert, in place of the old one, only when its time is new', /var got = doc\.getElementById\('hero-ev'\)\n\s*if \(!got \|\| got\.tagName !== 'ASIDE' \|\| !got\.classList\.contains\('ev'\)\) return/.test(code) && /var next = {1,2}\(document\.importNode\(got, true\)\)/.test(code) && /if \(stamp\(next\) && stamp\(next\) !== stamp\(old\)\) \{ fresh = true; swap\(old, next\); staleCard\(\) \}/.test(code) && /old\.parentNode\.replaceChild\(next, old\)/.test(code))
// The card holds a closed Proof a reader may have opened, and the exam's figure app.js writes in: a swap keeps both,
// and a reader with focus in the card is not pulled out of it.
check('...keeping its Proof open if it was, the exam\'s figure already written, and never under a reader\'s focus', /if \(open && nextOpen && {1,2}\(open\)\.open\) nextOpen\.setAttribute\('open', ''\)/.test(code) && /if \(exam && nextExam && ! ?\(exam\)\.hidden\) nextExam\.replaceWith\(exam\.cloneNode\(true\)\)/.test(code) && /if \(card\.contains\(document\.activeElement\) && document\.activeElement !== document\.body\) return/.test(code))
check('past its data-stale time the card is marked stale, by a class alone, at load, every 15 seconds and after each swap', /card\.classList\.toggle\('ev-stale', Date\.now\(\) >= until\)/.test(code) && /staleCard\(\)\n {2}setInterval\(staleCard, 15e3\)/.test(code) && (code.match(/staleCard\(\)/g) || []).length === 2 && /swap\(old, next\); staleCard\(\)/.test(code))
check('it writes no markup from text: no innerHTML, no eval', !/innerHTML|outerHTML|insertAdjacent|document\.write|eval\(|new Function/.test(code))
// /live-example still sends the side-by-side's block first (the picture page's); the page has no place for it now.
check('it takes back only the card: the block /live-example also sends is never read, and nothing is written into #dry-live', /parseFromString\(html, 'text\/html'\)/.test(code) && !/dry-live|cmp-sim|\.cmp\b/.test(code))
{
  const frames = [...code.matchAll(/\[\{ (?:opacity|transform)[^\]]*\]/g)].map((m) => m[0])
  const keys = [...new Set(frames.flatMap((f) => [...f.matchAll(/(\w+):/g)].map((m) => m[1])))].sort()
  check('its keyframes name transform and opacity only', frames.length >= 3 && keys.every((k) => ['offset', 'opacity', 'transform'].includes(k)), keys.join())
}
// Outside review, 23.12: mid-count the dollars back read as a loss that was not there. No figure is counted or ticked: no
// digits laid over it, no frame loop, no text written into it; a changed figure only gets an aria-hidden glow.
check('no figure is counted: no digits laid over it, no frame loop, nothing written into it', !/cmp-roll|cmp-rolling|requestAnimationFrame|parseFigure|COUNT_MS/.test(code) && !/val\.textContent =/.test(code) && !/\.nodeValue =/.test(code))
check('it asks only while the tab is shown, at first every POLL_MS, and doubles the wait each time nothing is new, up to POLL_MAX_MS', /if \(asking \|\| document\.hidden \|\|/.test(code) && /var POLL_MS = 120e3/.test(code) && /var POLL_MAX_MS = 15 \* 60e3/.test(code) && /if \(Date\.now\(\) - lastAsk < wait\) return/.test(code) && /wait = fresh \? POLL_MS : Math\.min\(wait \* 2, POLL_MAX_MS\)/.test(code) && /cache: 'no-cache'/.test(code))
// Lead, 16.12: a line that says what a figure means is the server's words. With no count (23.12) it comes in with its
// figure, in its step, and is never held apart or written here.
check('no line on what a figure means is held apart from its figure, in the script or the stylesheet', !/cmp-settling|cmp-cap/.test(code) && !/cmp-settling/.test(css))
check('...and its words are never touched here: no text is written at all', !/\.(?:textContent|innerText|nodeValue|data)\s*=[^=]/.test(code))
// The card plays its rows once, as the table did (60 ms apart, 260 ms each, then its ticks pop, 90 ms apart), but only
// for a reader the page opens to at its top.
check('the card\'s rows come in one after another, the table\'s timings, then its ticks pop in', /var ROW_GAP_MS = 60\n/.test(code) && /play\(el, \[\{ opacity: 0, transform: 'translateY\(4px\)' \}, \{ opacity: 1, transform: 'none' \}\], CARD_DELAY_MS \+ i \* ROW_GAP_MS, 260\)/.test(code) && /all\(card, '\.ev-ok'\)\.forEach\(function \(m, i\) \{\n\s*play\(m, \[\{ opacity: 0, transform: 'scale\(\.4\)' \}, \{ opacity: 1, transform: 'scale\(1\.2\)', offset: 0\.6 \}, \{ opacity: 1, transform: 'none' \}\], ticksAt \+ i \* 90, 300, 'ease-out'\)/.test(code) && /return CARD_DELAY_MS \+ rows\.length \* ROW_GAP_MS \+ 260\n/.test(code))
// The card is above the fold: a card the browser painted before motion.js ran keeps its rows (outside review of #777).
check('...but only on a card not yet painted: one already on screen keeps its rows, and only its ticks and dot move', /var paintedBefore = !\(window\.performance && typeof window\.performance\.getEntriesByType === 'function'\) \|\|\n\s*window\.performance\.getEntriesByType\('paint'\)\.length > 0 \|\| window\.performance\.now\(\) > HOLD_MAX_MS\n/.test(code) && /var HOLD_MAX_MS = 400\n/.test(code) && /var ticksAt = 0\n\s*if \(!paintedBefore\) ticksAt = playRows\(card\)\n/.test(code))
check('a live card in place of the fallback tells app.js, which fills its exam line then (outside review of #777)', /old\.parentNode\.replaceChild\(next, old\)\n[^\n]*\n[^\n]*\n\s*if \(!exam\) document\.dispatchEvent\(new CustomEvent\('pos:card'\)\)\n/.test(code) && /document\.addEventListener\('pos:card', \(\) => \{ const x = \$\('#hero-ev \.ev-exam'\); if \(x && x\.hidden\) examProof\(\) \}\)/.test(fs.readFileSync(new URL('./stocks-web/app.js', import.meta.url), 'utf8')))
check('the tick is an inline-block, so its scale pop is drawn (an inline box takes no transform)', /\.ev-ok \{ color: var\(--ok\); display: inline-block; \}/.test(css))
check('nothing plays for prefers-reduced-motion, a program, or a page opened scrolled or at a link; nor a card with no answer', /var mayHold = canMove && !still\.matches/.test(code) && /if \(mayHold && stamp\(first\)\) playCard\(first\)/.test(code) && (code.match(/playCard\(/g) || []).length === 1 && !/arm\(|playTable/.test(code))

// Its type check (tsconfig.browser.json) is scripts/typecheck.test.mjs: one tsc run over every file that opts in.

console.log('the stylesheet')
{
  const own = css.split('\n').filter((l) => /\.cmp-(?:vs|us|them|m)\b/.test(l)).join('\n')
  // The card's rows are held by the animation's own first frame (fill: backwards), never by a class or a rule, so a
  // card the script does not play, or a page with no script, shows them all at once.
  check('no rule holds a row unseen: the table\'s waiting class is gone, and the card\'s rows wait only in their animation', !/cmp-wait/.test(css + code) && !/\.ev[^{]*\{[^}]*opacity: 0;/.test(css) && /fill: 'backwards'/.test(code))
  check('under reduced motion everything shows at once: nothing is held and nothing plays', !/cmp-wait|ev-wait/.test(css) && /var mayHold = canMove && !still\.matches/.test(code))
  check('the stylesheet lays no digits over a figure and makes none transparent', !/\.cmp-roll|\.cmp-rolling/.test(css))
  check('no rule is left for the row that moved to the hero card', !/\.cmp-(?:hero|flow|step|arrow|big|lbl|cap|val|glow)\b/.test(css))
  check('its colours are the theme\'s, never one of its own', own.length > 200 && !/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(own) && !/#[0-9a-f]{3,8}\b|rgba?\(/i.test(code))
}

console.log('/live-example')
{
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-motion-'))
  const opts = { listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null }
  const off = createStocksWeb(opts)
  const on = createStocksWeb({ ...opts, example: { enabled: true, run: async () => ({ status: 200, body: ledgerAnswer() }) } })
  try {
    const a = await off.start(0, '127.0.0.1'), b = await on.start(0, '127.0.0.1')
    const find = async (port) => { for (const p of ['/stocks/live-example', '/live-example']) { const r = await fetch(`http://127.0.0.1:${port}${p}`); if (r.status !== 404) return r } return null }
    const r0 = await find(a.port)
    check('with no answer held it says 204, kept a minute, not indexed', r0 && r0.status === 204 && r0.headers.get('cache-control') === 'public, max-age=60' && r0.headers.get('x-robots-tag') === 'noindex', r0 && r0.status)
    let r1 = null
    for (let i = 0; i < 50; i++) { r1 = await find(b.port); if (r1 && r1.status === 200) break; await new Promise((r) => setTimeout(r, 30)) }
    const body = r1 && r1.status === 200 ? await r1.text() : ''
    // The block, then the hero's card from the same answer (outside review of #746: an open page renews both).
    const card = heroCardHtml(ledgerAnswer())
    check('with one it serves the very block the landing carries and the hero card made from the same answer, as HTML, kept a minute with its ETag, not indexed', !!card && body === ledgerHtml(ledgerAnswer()) + '\n' + card && /^text\/html/.test(r1.headers.get('content-type')) && r1.headers.get('cache-control') === 'public, max-age=60' && /^"le-[0-9a-f]{20}"$/.test(r1.headers.get('etag') || '') && r1.headers.get('x-robots-tag') === 'noindex', String(r1 && r1.status))
    const path1 = new URL(r1.url).pathname
    const r304 = await fetch(`http://127.0.0.1:${b.port}${path1}`, { headers: { 'if-none-match': r1.headers.get('etag') } })
    check('...and asked again with that ETag, a 304 with no body', r304.status === 304 && (await r304.text()) === '' && r304.headers.get('etag') === r1.headers.get('etag'))
    const other = await fetch(`http://127.0.0.1:${b.port}${path1}`, { headers: { 'if-none-match': '"le-00000000000000000000"' } })
    check('...while an old ETag gets the block', other.status === 200 && (await other.text()) === body)
    const pages = await Promise.all(['/stocks/', '/'].map(async (p) => (await fetch(`http://127.0.0.1:${b.port}${p}`)).text()))
    // The landing carries the card alone since the home cut; the block before it is the picture page's.
    check('...the same card as the landing\'s, and a block the landing does not carry', body !== '' && body.split('\n').length === 2 && pages.some((p) => p.includes(body.split('\n')[1])) && pages.every((p) => !p.includes(body.split('\n')[0])))
  } finally {
    await off.stop(); await on.stop()
    fs.rmSync(empty, { recursive: true, force: true })
  }
}

console.log('/live-example, asked too often')
{
  const { askCounter, LIVE_EXAMPLE_PER_MIN } = await import('./stocks-web.mjs')
  let t = 0
  const c = askCounter(LIVE_EXAMPLE_PER_MIN, 60e3, () => t)
  const first = Array.from({ length: LIVE_EXAMPLE_PER_MIN }, () => c.over('1.2.3.4'))
  check('an address may ask LIVE_EXAMPLE_PER_MIN times a minute, more than an open page ever does', LIVE_EXAMPLE_PER_MIN >= 2 && LIVE_EXAMPLE_PER_MIN <= 30 && first.every((x) => x === false))
  check('...and the next ask in that minute is over', c.over('1.2.3.4') === true && c.over('5.6.7.8') === false)
  t = 60e3
  check('...and a new minute starts afresh', c.over('1.2.3.4') === false)
  check('the server answers an ask over it with a 429 that says when to come back', /if \(liveAsks\.over\(clientIp\(req\)\)\) return send\(res, 429, [^\n]*'retry-after': '60'/.test(server))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
