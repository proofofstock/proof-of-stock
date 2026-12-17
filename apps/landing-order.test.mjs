// apps/landing-order.test.mjs: the order of the front page (owner, 08.12): the hero with the positioning line, "How it
// works", the ticker, the terminal, the "try" chips under it, then "What a real dry run means". The terminal is not the
// first thing under the hero, so everything that runs a command from elsewhere on the page (the ticker, the board)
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
  // Owner, 16.12 (home cuts): how it works left for its own page, what we check folded under the $100 block, the pay
  // section became a line in the agents' section, the seal's demo a line under the block. The drawing of how it works
  // came back the same day, in its old place under the hero (owner): the cards under it did not.
  const marks = ['<header class="hero">', '<p class="hero-run">', '</header>', '<section class="flow sec" id="how"', '<div class="tape"', '<main class="term idle" id="terminal"', '</main>', '<div class="term-try">', '<section class="dry sec" id="dry-run"', '<section class="checks"', '<p class="seal-line" id="seal">', '<section class="board sec" id="findings"', '<section class="agents sec" id="mcp"', '<p class="agent-pay" id="pay">', '<section class="why sec"', '<section class="faq sec" id="faq"', '<footer class="site-foot']
  const pos = marks.map(at)
  check('hero with the positioning line, how it works, the ticker, the terminal, its chips, the $100 block with what we check and the seal, the look-alikes, agents with the pay line, where the gaps open, questions, footer', pos.every((p, i) => p > 0 && (i === 0 || p > pos[i - 1])), marks.map((m, i) => `${pos[i]}`).join(' '))
  const between = html.slice(html.indexOf('</section>', at('<section class="flow sec" id="how"')) + 10, at('<main class="term')).replace(/<!--[\s\S]*?-->/g, '').trim()
  // Since 16.12 the terminal's group opens like every section, with its own head (eyebrow, heading, lead) above the ticker.
  check('nothing stands between the hero and how it works, and only the terminal\'s head and the ticker between how it works and the terminal', /\n {2}<\/header>\n\n {2}<section class="flow sec" id="how"/.test(html) && html.split('class="flow sec"').length === 2 && !html.includes('flow-card') && /^<div class="sec sec-head">\n {4}<p class="sec-eye" aria-hidden="true">[^<]+<\/p>\n {4}<h3>[^<]+<\/h3>\n {4}<p class="sec-lead">[^<]+<\/p>\n {2}<\/div>\s*<div class="tape" [^>]*>\n {4}<div class="tape-track"><div id="tape" class="tape-run"><\/div><\/div>\n {2}<\/div>$/.test(between) && /\n {2}<main class="term idle" id="terminal" tabindex="-1" aria-label="Proof of Stock terminal">/.test(html), between.slice(0, 80))
  check('the terminal is on the front page, once, and no tab leads to a terminal page of its own', html.split('<main class="term').length === 2 && html.split('id="terminal"').length === 2 && !/href="[^"]*terminal[^"#]*"/.test(html))
  check('the chips stand right under the terminal, each names a command, and the hero has none left', /\n {2}<\/main>\n\n {2}<div class="term-try">\n/.test(html) && (html.slice(at('<div class="term-try">'), at('<section class="dry sec" id="dry-run"')).match(/<button type="button" class="chip( wide-only)?" data-run="[^"]+">/g) || []).length === 8 && !/data-run|hero-try/.test(html.slice(at('<header class="hero">'), at('</header>'))))
  // Owner, 16.12: one gap between sections (apps/landing-rhythm-browser.test.mjs measures it); inside the terminal's
  // group the ticker stands close under its head and the terminal close under the ticker.
  check('the spacing follows the order: the section gap above each group, the ticker close under its head, the terminal close under the ticker', !/\.hero \+ \.flow \{/.test(css) && !/\.flow \+ \.tape \{/.test(css) && /\n\.tape \+ \.term \{ margin-top: 12px; \}/.test(css) && /\n\.sec-head \+ \.tape \{ margin-top: 22px; \}/.test(css))
  check('a jump to the terminal clears the sticky bar, and the focused window draws no ring for a pointer', /html:has\(\.tape\) \{ scroll-padding-top: 72px; \}/.test(css) && /\.term:focus:not\(:focus-visible\) \{ outline: none; \}/.test(css))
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
  check('the ticker and the board go there too before they open a passport', /onclick: \(\) => \{ toTerminal\(\); passport\(c, r\.address, r\.symbol\) \}/.test(js) && /toTerminal\(\); passport\(e\.chain, e\.address, e\.address\)/.test(js))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
