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
  // The home cut (owner, 24.12) took the comparison, the ticker and the look-alikes to a line each; the owner brought
  // each back short on 25.12: the comparison under the hero, the price tape above the terminal, the week's look-alikes
  // after connecting an agent. How it works, what we check and where the gaps open stay a link each, to their own pages.
  const marks = ['<header class="hero">', '<p class="hero-run">', '<!--hero-ev-->', '<div class="trust" id="trust"', '</header>', '<section class="dry sec" id="dry-run"', '<!--cmp-->', '<div class="sec sec-head">', '<!--tape-->', '<main class="term idle" id="terminal"', '</main>', '<div class="term-try">', '<p class="term-line" id="gaps">', '<section class="agents sec" id="mcp"', '<div class="ctabs">', '<section class="board sec" id="findings"', '<!--look-->', '<section class="faq sec" id="faq"', '<p class="seal-line" id="seal">', '<details class="qa">', '<footer class="site-foot']
  const pos = marks.map(at)
  check('hero with its line, the evidence card and the counts, the comparison, the tape over the terminal with its chips and the gaps line, connecting an agent, the look-alikes, trust and questions, footer', pos.every((p, i) => p > 0 && (i === 0 || p > pos[i - 1])), marks.map((m, i) => `${pos[i]}`).join(' '))
  check('the comparison stands right under the hero, nothing between', /\n {2}<\/header>\n\n {2}<section class="dry sec" id="dry-run" aria-labelledby="dry-title">\n/.test(html))
  // The pass line left with the home cut: #pay is a stub in the agents section (apps/landing-pay.test.mjs).
  check('no drawing of how it works, no what-we-check cards, no gaps section, one comparison; #pay is a stub in the agents section', !/class="flow|id="how"|id="checks"|class="checks"|class="why|flow\.js/.test(html) && html.split('<!--cmp-->').length === 2 && html.split('id="pay"').length === 2 && html.indexOf('<section class="agents sec"') < html.indexOf('id="pay"') && html.indexOf('id="pay"') < html.indexOf('id="findings"'))
  const between = html.slice(html.indexOf('</section>', at('<section class="dry sec" id="dry-run"')) + 10, at('<main class="term')).replace(/<!--(?!\/?tape-->)[\s\S]*?-->/g, '').trim()
  check('nothing stands between the comparison and the terminal but the terminal\'s head and the tape', /^<div class="sec sec-head">\n {4}<p class="sec-eye" aria-hidden="true">[^<]+<\/p>\n {4}<h2>[^<]+<\/h2>\n {4}<p class="sec-lead">[^<]+<\/p>\n {2}<\/div>\s*<!--tape--><div class="tape tape-none"[^\n]*<!--\/tape-->$/.test(between) && /\n {2}<main class="term idle" id="terminal" tabindex="-1" aria-label="Proof of Stock terminal">/.test(html), between.slice(0, 80))
  check('the terminal is on the front page, once, and no tab leads to a terminal page of its own', html.split('<main class="term').length === 2 && html.split('id="terminal"').length === 2 && !/href="(?!https?:)[^"]*terminal[^"#]*"/.test(html))
  check('the chips stand right under the terminal, each names a command, and the hero has none left', /\n {2}<\/main>\n\n {2}<div class="term-try">\n/.test(html) && (html.slice(at('<div class="term-try">'), at('<p class="term-line"')).match(/<button type="button" class="chip( wide-only)?" data-run="[^"]+">/g) || []).length === 8 && !/data-run|hero-try/.test(html.slice(at('<header class="hero">'), at('</header>'))))
  check('the gaps line is one line under the chips, linking the gaps now, how it works and what we check', /<p class="term-line" id="gaps">[^<]*65 hours[^<]*<a class="inline-link" href="now">See the gaps now<\/a> · <a class="inline-link" href="docs\/explanation\/how-it-works\.md">How it works<\/a> · <a class="inline-link" href="docs\/explanation\/methodology\.md">What we check<\/a><\/p>\n/.test(html))
  check('the spacing follows the order: the section gap above each group, the tape close under its head and the terminal close under the tape', /\n\.sec-head \+ \.tape \{ margin-top: 20px; \}/.test(css) && /\n\.tape \+ \.term \{ margin-top: 12px; \}/.test(css) && !/\.old-anchor \+ \.term/.test(css))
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
  // The tape and the look-alike rows, back since 25.12, open a passport from outside the terminal: one listener for
  // both, which brings the terminal into view first, as every control here does.
  const open = (js.match(/document\.addEventListener\('click', \(ev\) => \{\n {6}const a = ev\.target instanceof Element \? ev\.target\.closest\('a\[data-passport\]'\)[\s\S]*?\n {4}\}\)\n/) || [''])[0]
  check('a tape item or a look-alike row goes to the terminal first, then opens its passport; a modified click stays a link', open && open.indexOf('toTerminal()') > 0 && open.indexOf('toTerminal()') < open.indexOf('passport(') && /ev\.button !== 0 \|\| ev\.metaKey \|\| ev\.ctrlKey \|\| ev\.shiftKey \|\| ev\.altKey/.test(open) && !/board-rows|findingsBoard/.test(js), open.slice(0, 300))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
