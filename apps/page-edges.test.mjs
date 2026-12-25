// @ts-check
// apps/page-edges.test.mjs: one left and one right edge across the landing, /now, /impostors, /demo and /pricing from
// 761px (outside layout review, 24.12: the landing's blocks under the hero ran narrower than the hero, /demo narrower
// than its sibling tabs, /now and /impostors with their own gutters, and on a wide screen the site bar's brand and call
// sat at the window's edges while the content stood in the middle). Each page is the --w-wide column with a --gutter
// each side; the bar's brand and call stand on that column's content edges (on the docs, on their 1600px grid's).
// /now opens as its sibling tabs do. /status, /history and /scan join the same edge (owner, 24.12: their content ran
// 980px and 880px under a bar standing on the wide column). A phone (760px and under) keeps its layout as it was.
//
// Run: node apps/page-edges.test.mjs
import fs from 'node:fs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
/** @param {string} f */
const read = (f) => fs.readFileSync(new URL('./stocks-web/' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const style = read('style.css'), docs = read('docs.css'), imp = read('impostors.css'), demo = read('demo.css'), scan = read('scan.css')
/** The body of every `@media (<query>) {` block in a stylesheet, joined. @param {string} css @param {string} query */
const blocks = (css, query) => {
  const out = []
  const head = '@media (' + query + ') {'
  for (let i = css.indexOf(head); i >= 0; i = css.indexOf(head, i + 1)) {
    let depth = 0, j = i + head.length - 1
    for (; j < css.length; j++) { if (css[j] === '{') depth++; else if (css[j] === '}' && --depth === 0) break }
    out.push(css.slice(i + head.length, j))
  }
  return out.join('\n')
}
const wide = { style: blocks(style, 'min-width: 761px'), docs: blocks(docs, 'min-width: 761px'), scan: blocks(scan, 'min-width: 761px') }

console.log('the gutter')
check('one gutter, 24px, written once in :root', /:root \{[^}]*--gutter: 24px;/.test(style) && (style + docs + imp + demo).split('--gutter:').length === 2)
check('the body names its own gutter, and the pages without one say so', /\nbody \{[^}]*--page-pad: 16px; padding: 0 var\(--page-pad\) 24px;/.test(style) && /\nbody\.dx \{ padding: 0; --page-pad: 0px;/.test(docs))

console.log('the landing, from 761px')
const land = (wide.style.match(/body > header\.hero, [^{]*\{[^}]*\}/) || [''])[0]
check('the hero and every block under it share one edge: the wide column less a gutter each side', ['body > header.hero', 'body > .sec', 'body > main.term', 'body > .term-try', 'body > .term-line', 'body > footer.site-foot.foot'].every((s) => land.includes(s)) &&
  land.includes('width: calc(100% - 2 * var(--gutter) + 2 * var(--page-pad)); max-width: calc(var(--w-wide) - 2 * var(--gutter)); margin-left: auto; margin-right: auto;'), land)
check('...and the counts strip keeps its own narrower band', !land.includes('trust') && /\n\.trust \{[^}]*max-width: 940px; margin: 0 auto;/.test(style))

console.log('the site bar, from 761px')
check('the brand and the call stand on the wide column\'s content edges', wide.style.includes('.site-bar { padding-inline: max(var(--gutter), calc((100% + 2 * var(--page-pad) - var(--w-wide)) / 2 + var(--gutter))); }'))
check('...on the docs, on their 1600px grid\'s', wide.style.includes('.site-bar.has-extra { padding-inline: max(var(--gutter), calc((100% + 2 * var(--page-pad) - 1600px) / 2 + var(--gutter))); }') && /\.dx-shell \{ max-width: 1600px;/.test(docs))

console.log('the pages, from 761px')
check('/now and the pages that share its column take the gutter', /\n {2}\.nw-main \{ padding-left: var\(--gutter\); padding-right: var\(--gutter\); \}/.test(wide.docs))
check('/impostors takes the gutter', /\n\.ir \{[^}]*max-width: var\(--w-wide\); margin: 0 auto; padding: 40px var\(--gutter\) 24px; \}/.test(imp))
check('/demo takes the wide column', /\n\.dm-main \{ max-width: var\(--w-wide\); \}/.test(demo))
check('/pricing and /demo (.ap-main) are the reference: the wide column, a 24px gutter', /\n\.ap-main \{ max-width: var\(--w-wide\); margin: 0 auto; padding: 44px 24px 24px; \}/.test(docs))
check('/now opens as its siblings do: their top space, headline and sans lead', /\.nw-main:not\(\.tk-main\) \{ padding-top: 44px; \}/.test(wide.docs) &&
  /\.nw-main:not\(\.tk-main\) > h1 \{ font-size: var\(--fs-hero\); line-height: 1\.06; \}/.test(wide.docs) && /\.nw-lede \{ font: var\(--fs-lead\)\/1\.6 var\(--sans\); \}/.test(wide.docs))
check('...and the token pages and guides sharing .nw-main keep their own heading', !/\.nw-main > h1|\.nw-main h1 \{ font-size: var\(--fs-hero\)/.test(wide.docs))

console.log('/status, /history and /scan, from 761px')
check('/status and /history take the wide column and the gutter', /\n {2}\.st-main, \.hs-main \{ max-width: var\(--w-wide\); padding-left: var\(--gutter\); padding-right: var\(--gutter\); \}/.test(wide.docs))
check('...and /status\'s running text keeps a 70ch measure, as /history\'s lead does', /\n {2}\.st-note, \.st-hero p, \.st-use \.st-detail \{ max-width: 70ch; \}/.test(wide.docs) && /\n\.hs-lede \{[^}]*max-width: 70ch; \}/.test(docs))
check('/scan takes the wide column and the gutter', /\n {2}\.sc-main \{ max-width: var\(--w-wide\); padding-left: var\(--gutter\); padding-right: var\(--gutter\); \}/.test(wide.scan))
check('...its three cards fill the column, the form and the result keep their centred measure', /\n {2}\.sc-how \{ max-width: none; \}/.test(wide.scan) &&
  /\n\.sc-form \{ max-width: 720px; margin: 36px auto 0; \}/.test(scan) && /\n\.sc-stage \{ max-width: 760px; margin: 28px auto 0;/.test(scan))
check('the three pages render those containers on a dark docs body', [['stocks-status.mjs', 'st-main'], ['stocks-history.mjs', 'hs-main'], ['stocks-scan-page.mjs', 'sc-main']].every(([f, c]) => {
  const html = fs.readFileSync(new URL('./' + f, import.meta.url), 'utf8')
  return /<body class="dx[ "]/.test(html) && html.includes('<main class="' + c + '"')
}))

console.log('a phone keeps its layout')
check('/status and /history on a phone: the text column and the 16px gutter as before', /\n\.st-main \{ max-width: var\(--w-text\); margin: 0 auto; padding: 36px 16px 20px; \}/.test(docs) && /\n\.hs-main \{ max-width: var\(--w-text\); margin: 0 auto; padding: 36px 16px 20px; \}/.test(docs))
check('/scan on a phone: its column and its 4px gutter as before', /\n\.sc-main \{ max-width: 880px; margin: 0 auto; padding: 56px 24px 8px;/.test(scan) && /\n {2}\.sc-main \{ padding: 34px 4px 8px; \}/.test(blocks(scan, 'max-width: 760px')) &&
  /\n\.sc-how \{ [^}]*max-width: 880px; margin: 64px auto 0; \}/.test(scan))
const phone = blocks(docs, 'max-width: 760px')
check('/now on a phone: its top space and headline size as before', /\.nw-main \{ padding-top: 20px; \}/.test(phone) && /\.nw-main h1 \{ font-size: var\(--fs-h1\); \}/.test(phone) && /\n\.nw-main \{ max-width: var\(--w-wide\); margin: 0 auto; padding: 36px 16px 20px; \}/.test(docs))
check('/impostors on a phone: its 14px gutter as before', /@media \(max-width: 760px\) \{ \.ir \{ padding-left: 14px; padding-right: 14px; \} \}/.test(imp) && /@media \(max-width: 860px\) \{\n {2}\.ir \{ padding-top: 28px; padding-bottom: 20px; \}/.test(imp))
check('none of the new rules is outside its 761px query', !/\n(body > header\.hero|\.nw-main:not|\.st-main, \.hs-main|\.sc-how \{ max-width: none)/.test(style + docs + scan) && !/\n\.site-bar \{ padding-inline/.test(style) && !/\n\.sc-main \{ max-width: var\(--w-wide\)/.test(scan))

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
