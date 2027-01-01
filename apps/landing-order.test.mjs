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
  const marks = ['<header class="hero">', '<p class="hero-run">', '<!--hero-ev-->', '<div class="trust" id="trust"', '</header>', '<section class="dry sec" id="dry-run"', '<!--cmp-->', '<!--tape-->', '<main class="tn-main" id="terminal"', '<!--terminal-->', '</main>', '<p class="term-line" id="gaps">', '<section class="agents sec" id="mcp"', '<div class="ctabs">', '<section class="board sec" id="findings"', '<!--look-->', '<section class="faq sec" id="faq"', '<p class="seal-line" id="seal">', '<details class="qa">', '<footer class="site-foot']
  const pos = marks.map(at)
  check('hero with its line, the evidence card and the counts, the comparison, the price tape, the terminal and the gaps line, connecting an agent, the look-alikes, trust and questions, footer', pos.every((p, i) => p > 0 && (i === 0 || p > pos[i - 1])), marks.map((m, i) => `${pos[i]}`).join(' '))
  check('the comparison stands right under the hero, nothing between', /\n {2}<\/header>\n\n {2}<section class="dry sec" id="dry-run" aria-labelledby="dry-title">\n/.test(html))
  // The pass line left with the home cut: #pay is a stub in the agents section (apps/landing-pay.test.mjs).
  check('no drawing of how it works, no what-we-check cards, no gaps section, one comparison; #pay is a stub in the agents section', !/class="flow|id="how"|id="checks"|class="checks"|class="why|flow\.js/.test(html) && html.split('<!--cmp-->').length === 2 && html.split('id="pay"').length === 2 && html.indexOf('<section class="agents sec"') < html.indexOf('id="pay"') && html.indexOf('id="pay"') < html.indexOf('id="findings"'))
  const between = html.slice(html.indexOf('</section>', at('<section class="dry sec" id="dry-run"')) + 10, at('<main class="tn-main"')).replace(/<!--tape-->[\s\S]*?<!--\/tape-->/, '').replace(/<!--[\s\S]*?-->/g, '').trim()
  check('nothing but the price tape stands between the comparison and the terminal', between === '' && /\n {2}<main class="tn-main" id="terminal" tabindex="-1" aria-label="Proof of Stock terminal">/.test(html), between.slice(0, 80))
  check('the terminal is on the front page, once, and no tab leads to a terminal page of its own', html.split('<!--terminal-->').length === 2 && html.split('id="terminal"').length === 2 && !/href="(?!https?:)[^"]*terminal[^"#]*"/.test(html))
  check('the gaps line is one line under the terminal, linking the gaps now, how it works and what we check', /<p class="term-line" id="gaps">[^<]*65 hours[^<]*<a class="inline-link" href="now">See the gaps now<\/a> · <a class="inline-link" href="docs\/explanation\/how-it-works\.md">How it works<\/a> · <a class="inline-link" href="docs\/explanation\/methodology\.md">What we check<\/a><\/p>\n/.test(html))
  check('a jump to the terminal clears the sticky bar', /html:has\(#terminal\) \{ scroll-padding-top: 72px; \}/.test(css))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
