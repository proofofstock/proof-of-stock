// apps/landing-order.test.mjs: the order of the front page (owner, 23.12, hero C): the hero with its evidence card, the
// live $100 example, the ticker, the terminal, the "try" chips under it, connecting an agent, the look-alikes, trust
// and three questions, the footer. The terminal is not the first thing under the hero, so everything that runs a command from elsewhere on the page (the ticker, the board)
// must bring the terminal into view and focus it before it runs: a click that answers off screen looks like nothing
// happened. Smooth, unless the reader asked for less motion; a page opened by a passport link starts at the terminal.
//
// Run: node apps/landing-order.test.mjs
import fs from 'node:fs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const html = read('./stocks-web/index.html'), js = read('./stocks-web/app.js'), css = read('./stocks-web/style.css')

console.log('the order of the page')
{
  const at = (s) => html.indexOf(s)
  // Owner, 23.12 (hero C, "live evidence"): the hero with its evidence card and the counts, then the terminal with its
  // head, chips and the gaps line, connecting an agent as tabs, trust in one line with three questions, and the footer.
  // The home cut (owner, 24.12): the comparison is one line under the hero, the ticker is gone (its #tape an empty
  // anchor), and the look-alikes are one line after connecting an agent. How it works, what we check and where the gaps
  // open are a link each, to their own pages.
  const marks = ['<header class="hero">', '<p class="hero-run">', '<!--hero-ev-->', '<div class="trust" id="trust"', '</header>', '<p class="cut-line sec" id="dry-run">', '<div class="sec sec-head">', '<span class="old-anchor" id="tape">', '<main class="term idle" id="terminal"', '</main>', '<div class="term-try">', '<p class="term-line" id="gaps">', '<section class="agents sec" id="mcp"', '<div class="ctabs">', '<p class="cut-line cut-look sec" id="findings">', '<section class="faq sec" id="faq"', '<p class="seal-line" id="seal">', '<details class="qa">', '<footer class="site-foot']
  const pos = marks.map(at)
  check('hero with its line, the evidence card and the counts, the scanner line, the terminal with its chips and the gaps line, connecting an agent, the look-alikes line, trust and questions, footer', pos.every((p, i) => p > 0 && (i === 0 || p > pos[i - 1])), marks.map((m, i) => `${pos[i]}`).join(' '))
  check('the scanner line stands right under the hero, nothing between but its note', /\n {2}<\/header>\n\n(?: {2}<!--[\s\S]*?-->\n)? {2}<p class="cut-line sec" id="dry-run">[^\n]*A scanner tells you what the token is\. We tell you what your trade will do\.<\/p>\n/.test(html))
  // The pass line left with the home cut: #pay is a stub in the agents section (apps/landing-pay.test.mjs).
  check('no drawing of how it works, no what-we-check cards, no gaps section and no comparison are left on the page; #pay is a stub in the agents section', !/class="flow|id="how"|id="checks"|class="checks"|class="why|flow\.js|class="dry |<!--cmp-->|class="cmp/.test(html) && html.split('id="pay"').length === 2 && html.indexOf('<section class="agents sec"') < html.indexOf('id="pay"') && html.indexOf('id="pay"') < html.indexOf('id="findings"'))
  const between = html.slice(html.indexOf('</p>', at('<p class="cut-line sec" id="dry-run">')) + 4, at('<main class="term')).replace(/<!--[\s\S]*?-->/g, '').trim()
  check('nothing stands between the scanner line and the terminal but the terminal\'s head and the ticker\'s empty anchor', /^<div class="sec sec-head">\n {4}<p class="sec-eye" aria-hidden="true">[^<]+<\/p>\n {4}<h2>[^<]+<\/h2>\n {4}<p class="sec-lead">[^<]+<\/p>\n {2}<\/div>\s*<span class="old-anchor" id="tape"><\/span>$/.test(between) && /\n {2}<main class="term idle" id="terminal" tabindex="-1" aria-label="Proof of Stock terminal">/.test(html), between.slice(0, 80))
  check('the terminal is on the front page, once, and no tab leads to a terminal page of its own', html.split('<main class="term').length === 2 && html.split('id="terminal"').length === 2 && !/href="[^"]*terminal[^"#]*"/.test(html))
  check('the chips stand right under the terminal, each names a command, and the hero has none left', /\n {2}<\/main>\n\n {2}<div class="term-try">\n/.test(html) && (html.slice(at('<div class="term-try">'), at('<p class="term-line"')).match(/<button type="button" class="chip( wide-only)?" data-run="[^"]+">/g) || []).length === 8 && !/data-run|hero-try/.test(html.slice(at('<header class="hero">'), at('</header>'))))
  check('the gaps line is one line under the chips, linking the gaps now, how it works and what we check', /<p class="term-line" id="gaps">[^<]*65 hours[^<]*<a class="inline-link" href="now">See the gaps now<\/a> · <a class="inline-link" href="docs\/explanation\/how-it-works\.md">How it works<\/a> · <a class="inline-link" href="docs\/explanation\/methodology\.md">What we check<\/a><\/p>\n/.test(html))
  check('the spacing follows the order: the section gap above each group, the terminal close under its head', /\n\.sec-head \+ \.old-anchor \+ \.term \{ margin-top: 20px; \}/.test(css) && !/\.tape\b/.test(css))
  check('a jump to the terminal clears the sticky bar, and the focused window draws no ring for a pointer', /html:has\(#terminal\) \{ scroll-padding-top: 72px; \}/.test(css) && /\.term:focus:not\(:focus-visible\) \{ outline: none; \}/.test(css))
}

console.log('a control elsewhere on the page opens the terminal, brings it into view, focuses it, then runs')
{
  const src = (js.match(/\n {2}function toTerminal \(jump = false, near = false\) \{\n[\s\S]*?\n {2}\}\n/) || [''])[0]
  check('there is one way to the terminal', src && js.split('function toTerminal').length === 2)
  const go = (reduced, jump) => {
    const calls = []
    const el = { scrollIntoView: (o) => calls.push(['scroll', o]), focus: (o) => calls.push(['focus', o]) }
    new Function('$', 'REDUCED', 'openTerminal', src + '\nreturn toTerminal')((sel) => (sel === '#terminal' ? el : null), reduced, (hold) => { calls.push(['open', hold]); return true })(jump)
    return calls
  }
  const smooth = src ? go(false, false) : [], still = src ? go(true, false) : [], jump = src ? go(false, true) : []
  check('it opens the short terminal first, with no hold: the page is about to move anyway', smooth.length === 3 && smooth[0][0] === 'open' && smooth[0][1] === false)
  for (const c of [smooth, still, jump]) c.shift()
  check('it scrolls the terminal to the top of the window, smoothly', smooth.length === 2 && smooth[0][0] === 'scroll' && smooth[0][1].block === 'start' && smooth[0][1].behavior === 'smooth')
  check('...at once for a reader who asked for less motion', still[0] && still[0][1].behavior === 'auto' && /const REDUCED = window\.matchMedia && matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches/.test(js))
  check('...and at once when the page was opened by a link to a passport', jump[0] && jump[0][1].behavior === 'auto' && /const fromLink = Boolean\(ua \|\| uq \|\| us\)\n {4}if \(fromLink\) toTerminal\(true\)\n/.test(js))
  check('then it focuses the terminal window, without a second scroll and without opening a phone keyboard', smooth[1] && smooth[1][0] === 'focus' && Boolean(smooth[1][1]) && smooth[1][1].preventScroll === true && !/input\.focus|\$\('#q'\)/.test(src) && /<main class="term idle" id="terminal" tabindex="-1"/.test(html))
  check('every control that names a command goes to the terminal first, then runs it', /for \(const b of document\.querySelectorAll\('\[data-run\]'\)\) b\.addEventListener\('click', \(\) => \{ toTerminal\(false, Boolean\(b\.closest\('\.term-try, \.term'\)\)\); run\(b\.dataset\.run\) \}\)/.test(js))
  // The ticker and the board, which opened passports from outside the terminal, left with the home cut (owner, 24.12):
  // every way in to a passport left is a command in the terminal (the chips above), or a link to one.
  check('the ticker and the board are gone: no strip or row outside the terminal opens a passport', !/class: 'tape-item'|board-rows|findingsBoard|function tape \(/.test(js) && /for \(const b of document\.querySelectorAll\('\[data-run\]'\)\) b\.addEventListener\('click', \(\) => \{ toTerminal/.test(js))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
