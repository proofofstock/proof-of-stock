// apps/landing-rhythm.test.mjs: the landing's rhythm, outside a browser (owner, 16.12: the blocks "run on like a train,
// with no transitions"). apps/landing-rhythm-browser.test.mjs measures it at 390 and 1280; this holds the source:
//   - one section scale: --sec-gap, 112-128 px wide and 64-72 px on a phone, set once and used by every .sec;
//   - every top-level section opens with an eyebrow (aria-hidden, numbered by a CSS counter, so no number is written
//     in the page) before its heading;
//   - one divider, the same everywhere, in the theme's colours;
//   - the page is whole without script: nothing in it is written held unseen, and only motion.js adds .sec-wait, never
//     for prefers-reduced-motion;
//   - the footer's layout: the brand beside three columns; the home's own stylesheet in theme colours.
//
// Run: node apps/landing-rhythm.test.mjs
import { terminalShell } from './stocks-terminal-frame.mjs'
import { networkEvent } from './landing-quiet.mjs'
import fs from 'node:fs'
import { findAcross } from '../evm/core/stocks/cross-chain.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const html = read('./stocks-web/index.html'), css = read('./stocks-web/style.css'), js = read('./stocks-web/motion.js')
const code = js.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
const block = css.slice(css.indexOf('/* Section rhythm'))

console.log('one gap between sections')
{
  const wide = Number((css.match(/:root \{ --sec-gap: (\d+)px; \}/) || [])[1])
  const phone = Number((css.match(/@media \(max-width: 760px\) \{ :root \{ --sec-gap: (\d+)px; \}/) || [])[1])
  check('the gap is set once, 112-128 px on a wide screen and 64-72 px on a phone', wide >= 112 && wide <= 128 && phone >= 64 && phone <= 72 && css.split('--sec-gap:').length === 3, `${wide} ${phone}`)
  check('every section takes it, after every section\'s own margin, so none keeps an old one', /\n\.sec \{ position: relative; margin-top: var\(--sec-gap\); \}/.test(block) && css.lastIndexOf('.sec {') > css.lastIndexOf('.faq {') && css.lastIndexOf('.sec {') > css.lastIndexOf('.foot {'))
  const secs = [...html.matchAll(/<(section|div|footer|p) class="((?:[^"]* )?sec(?: [^"]*)?)"/g)].map((m) => m[2])
  // 23.12 (hero C): the live example, the terminal, connecting an agent, the look-alikes, the trust questions, the footer.
  // The home cut (owner, 24.12) took the comparison and the look-alikes to a line each; both are short sections again
  // since 25.12.
  check('the comparison, connecting an agent, the look-alikes, trust and the footer take it (25.12), in the owner\'s order', JSON.stringify(secs) === JSON.stringify(['dry sec', 'agents sec', 'board sec', 'faq sec', 'site-foot foot sec']) && secs[secs.length - 1] === 'site-foot foot sec', secs.join(' | '))
}

console.log('each section opens the same way')
{
  // each .sec up to the next one: the section's group
  const starts = [...html.matchAll(/\n {2}<(?:section|div|footer|p) class="(?:[^"]* )?sec[ "]/g)].map((m) => m.index)
  const groups = starts.map((s, i) => html.slice(s, starts[i + 1] ?? html.length).replace(/<!--[\s\S]*?-->/g, ''))
  check('no one-line stand-in of the home cut is left', !/class="cut-line/.test(html))
  const open = groups.slice(0, -1)
  const bad = open.filter((g) => !/<p class="sec-eye" aria-hidden="true">[A-Za-z -]+<\/p>\s*(?:<div class="(?:flow|dry|board)-head">\s*)?<h2[ >]/.test(g.replace(/^\n {2}<section[^>]*>\s*(<div class="dry-head">)?/, '')))
  check('an eyebrow, then the heading, in every section but the footer', open.length === 4 && bad.length === 0, bad.map((g) => g.slice(0, 80)).join(' | '))
  // The trust section's lead is its one line on the seal.
  check('...with a lead line after the heading', open.every((g) => /<\/h2>\s*<p class="(?:sec-lead|seal-line)"/.test(g)), open.filter((g) => !/<\/h2>\s*<p class="(?:sec-lead|seal-line)"/.test(g)).map((g) => g.slice(0, 80)).join(' | '))
  // The home cut (owner, 24.12): the numbers ("01 ·") left; an eyebrow is its word alone.
  check('the eyebrows are not numbered, by a counter or by digits in the page, and screen readers skip them', [...html.matchAll(/<p class="sec-eye" aria-hidden="true">([^<]*)<\/p>/g)].every((m) => !/\d/.test(m[1])) && !/counter-reset: sec|counter-increment: sec|\.sec-eye::before/.test(css) && [...html.matchAll(/<p class="sec-eye"([^>]*)>/g)].every((m) => m[1] === ' aria-hidden="true"'))
}

console.log('one quiet divider')
check('a 1 px line halfway down the gap, fading at both ends, on every section', /\.sec::after \{ content: ""; position: absolute; left: 0; right: 0; top: calc\(var\(--sec-gap\) \/ -2\); height: 1px; background: linear-gradient\(90deg, transparent, var\(--line\) \d+%, var\(--line\) \d+%, transparent\);/.test(block))
check('the footer draws no second line of its own', /\.site-foot\.sec::after \{ content: none; \}/.test(block))
check('theme colours only', !/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(block.split('/* The footer is a section')[0]))

console.log('whole without script')
check('nothing in the page is written held unseen', !/sec-wait|cmp-wait|look-wait|is-loop/.test(html))
check('only the script holds a section unseen, and only until it comes in', /\n\.sec-wait \{ opacity: 0; \}/.test(block) && /once\(sec, sec, 'sec-wait'/.test(code) && /holder\.classList\.remove\(cls\)/.test(code))
// Outside review of #569: a held section must never stay blank for a reader the observer does not serve.
check('nothing is held for a program, a page opened scrolled or at a link, or a printed page', /!navigator\.webdriver && !NOT_A_READER\.test\(navigator\.userAgent \|\| ''\) &&\n\s*window\.scrollY === 0 && !location\.hash/.test(code) && /var NOT_A_READER = \/[^/\n]*bot[^/\n]*crawl[^/\n]*headless[^/\n]*screenshot[^/\n]*\/i/.test(code) && /window\.addEventListener\('beforeprint', function \(\) \{ stands\.forEach\(function \(f\) \{ f\(\) \}\) \}\)/.test(code))
check('...and never for long: held only once it is close, and let stand after at most 1.5 s of some of it showing with no scroll, or at once when passed by', /var HOLD_MAX_MS = (\d+)/.test(code) && Number(code.match(/var HOLD_MAX_MS = (\d+)/)[1]) <= 1500 && /var wait = function \(\) \{ window\.clearTimeout\(timer\); timer = window\.setTimeout\(function \(\) \{ go\(false\) \}, HOLD_MAX_MS\) \}/.test(code) && /if \(el\.getBoundingClientRect\(\)\.bottom < 0\) \{ go\(false\); return \}\n\s*if \(showing\) wait\(\)/.test(code) && /showing = es\.some\(function \(e\) \{ return e\.isIntersecting \}\)\n\s*if \(held && showing\) wait\(\)\n\s*\}, \{ threshold: 0 \}\)/.test(code) && /rootMargin: '0px 0px 15% 0px'/.test(code) && !/\n {4}holder\.classList\.add\(cls\)\n {4}var done/.test(code))
// Owner, 16.12: on a phone, at a reading pace, the $100 block never played. The home cut (owner, 24.12) took the block;
// the row-by-row motion is the hero card's, which stands at the top and plays when the page opens, held by nothing.
// The short comparison back since 25.12 has a motion of its own (the scanner's column still, ours resolving), held by
// the same once() as a section: from its first pixel on screen, never longer than HOLD_MAX_MS.
// The wait for a held section is still counted from its first pixel on screen, not from coming close.
check('the hero card plays when the page opens, held by no observer; the comparison and the look-alikes are held by once() alone', !/SHOWN_PX|playTable|function arm \(/.test(code) && /once\(table, b, 'cmp-wait'/.test(code) && /once\(look, look, 'look-wait'/.test(code) && /var CARD_DELAY_MS = 250\n/.test(code) && /if \(mayHold && stamp\(first\)\) playCard\(first\)/.test(code) && !/once\([^)]*hero-ev/.test(code) && /var seen = when\.map\(/.test(code))
check('...and coming close only holds it: no wait is counted before it shows', /held = true\n\s*holder\.classList\.add\(cls\)\n\s*window\.addEventListener\('scroll', moved, \{ passive: true \}\)\n\s*\}, \{ rootMargin: '0px 0px 15% 0px' \}\)/.test(code))
check('never for prefers-reduced-motion, in the script and in the stylesheet', /var mayHold = canMove && !still\.matches && /.test(code) && /function revealSections \(\) \{\n {4}if \(!mayHold\) return/.test(code) && /@media \(prefers-reduced-motion: reduce\) \{ \.sec-wait \{ opacity: 1; \} \}/.test(block))
check('a section rises by transform and opacity only, 12-16 px', /play\(sec, \[\{ opacity: 0, transform: 'translateY\((1[2-6])px\)' \}, \{ opacity: 1, transform: 'none' \}\]/.test(code))

console.log('the footer')
const foot = css.slice(css.indexOf('/* ---------- the footer ---------- */'), css.indexOf('@media (prefers-reduced-motion: reduce) { .sf-link'))
check('on a wide screen the brand stands beside three columns, the note and the line under both', /\.site-foot \{[^}]*display: grid; grid-template-columns: minmax\(0, 1fr\) minmax\(0, 2\.1fr\);/.test(foot) && /\.sf-cols \{ display: grid; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/.test(foot) && /\.site-foot \.foot-note, \.sf-bottom \{ grid-column: 1 \/ -1; \}/.test(foot))
check('the footer is drawn in the theme\'s variables only', foot.length > 500 && !/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(foot))
check('on a phone two columns stand side by side and the third runs on in lines under them', /@media \(max-width: 600px\) \{[\s\S]*?\.sf-cols \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);[\s\S]*?\.sf-col:last-child \{ grid-column: 1 \/ -1; flex-direction: row; flex-wrap: wrap;/.test(foot))
const home = read('./stocks-web/home.css')
check('the home\'s own stylesheet has no colour of its own: theme variables and mixes of them', !/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(home) && /<link rel="stylesheet" href="home\.css">/.test(html) )

console.log('the new lines say only what the code does')
{
  // Outside review of #569: the heads added on 16.12 are sentences on a page whose rule is that each is held to the code.
  const lead = (h) => (html.match(new RegExp('<h2[^>]*>' + h + '</h2>\\s*<p class="sec-lead">([^<]*)</p>')) || [])[1] || ''
  const rec = { symbol: 'TSLAc', name: 'Tesla, Inc.', address: '0x' + 'a'.repeat(40), ticker: 'TSLA' }
  const q = (s) => findAcross({ base: { records: [rec] } }, s).matches.map((m) => m.match_quality).join()
  check('"Ticker, name or address": the search finds a share by its ticker and by its company\'s name, and the terminal takes an address',
    q('TSLA') !== '' && q('Tesla') === 'name' && /placeholder="Ticker, name or address"/.test(terminalShell()))
  // The comparison back since 25.12: its lead says only that it is the card's answer beside a scanner, on one question;
  // the card above it is the example's own answer (NVDAc, $100). It names no cadence and no wallet: the card does.
  const dry = lead('What the card above checks, and what a scanner misses')
  const ex = read('../apps/stocks-dry-run.mjs')
  check('the comparison\'s lead names the card\'s answer beside a scanner, on the same question, and the card is still the example\'s own ask',
    dry === 'The card’s live answer beside a typical token scanner, on the same question.' && /export const EXAMPLE_TTL_MS = 10 \* 60e3\n/.test(ex) && /export const EXAMPLE = Object\.freeze\(\{ chain: 'base', token: 'NVDAc', usd: 100 \}\)/.test(ex), dry)
}

console.log('what the browser suite\'s quiet network leaves out')
{
  const COUNTER = 'http://127.0.0.1:1/stocks/api/hit'
  /** Sends each address, answers it with a status and never finishes its body. */
  const open = (answers) => {
    const inFlight = new Map()
    answers.forEach(([url, status], i) => {
      networkEvent(inFlight, { method: 'Network.requestWillBeSent', params: { requestId: String(i), request: { url } } }, COUNTER)
      networkEvent(inFlight, { method: 'Network.responseReceived', params: { requestId: String(i), response: { url, status } } }, COUNTER)
    })
    return [...inFlight.values()]
  }
  check('a refused visit counter is not a request in flight, whatever its query', open([[COUNTER, 429], [COUNTER + '?k=view&p=%2F', 429]]).length === 0)
  // The planted faults: each must hold the network open, and quiet() fail by name.
  const planted = ['http://127.0.0.1:1/stocks/api/overview', 'http://127.0.0.1:1/stocks/api/hits', 'http://127.0.0.1:1/stocks/api/hit/x', 'http://127.0.0.1:1/api/hit', 'http://elsewhere.test/stocks/api/hit', 'http://127.0.0.1:1/stocks/api/find?q=api/hit']
  const held = open(planted.map((url) => [url, 429]))
  check('any other refused request stays open', JSON.stringify(held) === JSON.stringify(planted), held.join(' '))
  check('the counter\'s other answers stay open until they end', open([[COUNTER, 200], [COUNTER, 500]]).length === 2)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
