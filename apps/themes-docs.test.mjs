// apps/themes-docs.test.mjs: the site in a light theme, and docs that read comfortably (owner, 07.12: the site as an
// app in both themes; on /docs "wider, a larger and more readable font").
//   - Light follows the device's own setting; the dark site is unchanged. Body text, dim and faint text keep at least
//     4.5:1 on every surface they sit on, in both themes, computed here from the CSS itself.
//   - The browser's own bar takes the page's colour in each theme (a theme-color meta per scheme).
//   - Docs prose: 18px sans-serif on a desktop with a line height near 1.6, a line that stops near 78 characters,
//     at least 16px on a phone; code stays monospace; a table scrolls inside its own box instead of the page.
//   - A heading with quotes in it reads as quotes in the "On this page" list, not as &quot;.
//
// Run: node apps/themes-docs.test.mjs
import fs from 'node:fs'
import { createDocsRenderer } from './stocks-docs.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const css = read('./stocks-web/style.css'), docsCss = read('./stocks-web/docs.css')

// WCAG contrast of two #rrggbb colours.
const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const vars = (block) => Object.fromEntries([...String(block).matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2].toLowerCase()]))
// The body of the first `selector {` rule after `from`, up to its closing brace (no nested braces inside).
const rule = (text, selector, from = 0) => { const i = text.indexOf(selector + ' {', from); return i < 0 ? '' : text.slice(i, text.indexOf('}', i)) }

console.log('the light theme')
{
  const darkRoot = vars(rule(css, ':root'))
  const lightAt = css.indexOf('@media (prefers-color-scheme: light) {')
  const light = vars(rule(css, ':root', lightAt))
  check('light follows the device setting, in a media query of its own; the dark :root comes first and stays the default', lightAt > css.indexOf(':root {') && /:root \{ color-scheme: dark; \}/.test(css) && /:root \{ color-scheme: light;/.test(css))
  check('the light palette sets every colour text and surfaces use', ['ink', 'glass', 'glass-2', 'line', 'text', 'dim', 'faint', 'accent-hi', 'ok', 'bad', 'warn'].every((k) => light[k]), JSON.stringify(light))
  for (const [name, p] of [['dark', darkRoot], ['light', light]]) {
    for (const fg of ['text', 'dim', 'faint']) {
      for (const bg of ['ink', 'glass', 'glass-2']) {
        const r = ratio(p[fg], p[bg])
        check(`${name}: --${fg} on --${bg} is at least 4.5:1`, r >= 4.5, `${p[fg]} on ${p[bg]}: ${r.toFixed(2)}`)
      }
    }
    for (const fg of ['accent-hi', 'ok', 'bad', 'warn']) {
      const r = ratio(p[fg], p.ink)
      check(`${name}: --${fg} on the page is at least 4.5:1`, r >= 4.5, `${p[fg]} on ${p.ink}: ${r.toFixed(2)}`)
    }
  }
  // The price tape over the terminal (back since 25.12) is part of the same dark window.
  check('the terminal, the tape over it and the chips stay a dark window on a light page', /\.term, \.tape, \.term-try[^{]*\{ color-scheme: dark; --ink: #050608;/.test(css))
}

console.log('the docs in both themes')
{
  const darkDx = vars(rule(docsCss, 'body.dx'))
  const lightDx = vars(rule(docsCss, 'body.dx', docsCss.lastIndexOf('@media (prefers-color-scheme: light) {')))
  const darkBg = (rule(docsCss, 'body.dx').match(/background: (#[0-9a-f]{6})/) || [])[1]
  const lightBg = (rule(docsCss, 'body.dx', docsCss.lastIndexOf('@media (prefers-color-scheme: light) {')).match(/background: (#[0-9a-f]{6})/) || [])[1]
  check('docs prose colour (--soft) is at least 7:1 on the docs page, dark and light', darkBg && lightBg && ratio(darkDx.soft, darkBg) >= 7 && ratio(lightDx.soft, lightBg) >= 7, `dark ${darkDx.soft} on ${darkBg}, light ${lightDx.soft} on ${lightBg}`)
  check('...and on a docs panel', ratio(darkDx.soft, darkDx.panel) >= 7 && ratio(lightDx.soft, lightDx.panel) >= 7)
}

console.log('the browser bar takes the page colour in each theme')
{
  const pages = ['./stocks-web/index.html', './stocks-web/offline.html', './stocks-docs.mjs', './stocks-status.mjs', './stocks-history.mjs', './stocks-api-page.mjs', './stocks-demo-page.mjs', './stocks-lab-page.mjs', './stocks-agent-test-page.mjs']
  for (const p of pages) {
    const s = read(p)
    check(`${p}: a theme-color for dark and one for light, none without a scheme`, /<meta name="theme-color" content="#[0-9a-f]{6}" media="\(prefers-color-scheme: dark\)">/.test(s) && /<meta name="theme-color" content="#f4f6f9" media="\(prefers-color-scheme: light\)">/.test(s) && !/<meta name="theme-color" content="#[0-9a-f]{6}">/.test(s))
  }
}

console.log('docs: a wider, larger, readable column')
{
  const read_ = docsCss.slice(docsCss.indexOf('/* Reading the docs'))
  // Sizes are steps of the shared type scale (style.css :root, apps/type-scale.test.mjs): a step's value is read
  // there, and its phone value from the :root rule under 760px.
  const scaleRoot = (css.match(/:root \{[^}]*\}/) || [''])[0]
  const scalePhone = (css.match(/@media \(max-width: 760px\) \{\s*:root \{[^}]*\}/) || [''])[0]
  const stepPx = (block, name) => { const v = block.match(new RegExp(name + ': ([\\d.]+)(rem|px);')) || []; return v[2] === 'rem' ? +v[1] * 16 : Number(v[1]) }
  const prose = rule(read_, '.prose')
  const proseStep = (prose.match(/font: var\((--fs-[\w-]+)\)\/\d/) || [])[1]
  const size = proseStep ? stepPx(scaleRoot, proseStep) : NaN
  const line = Number((prose.match(/font: var\(--fs-[\w-]+\)\/(\d(?:\.\d+)?) var\(--sans\)/) || [])[1])
  check('prose is 17 to 18px on a desktop, in the sans-serif', size >= 17 && size <= 18, prose)
  check('...with a line height between 1.5 and 1.7', line >= 1.5 && line <= 1.7, String(line))
  // Onest at 18px averages about 0.49em a character in this prose (measured in a browser on 07.12), so the measure in
  // em over 0.49 is the characters a full line holds.
  const measure = Number((prose.match(/--measure: (\d+(?:\.\d+)?)em/) || [])[1])
  const chars = measure / 0.49
  check('a line of prose stops between 72 and 80 characters', chars >= 72 && chars <= 80, `${measure}em, about ${Math.round(chars)} characters`)
  check('paragraphs, lists, headings and callouts take the measure; tables and code are not held to it', /\.prose > p, \.prose > ul, \.prose > ol, \.prose > h1, \.prose > h2, \.prose > h3, \.prose > h4, \.prose > \.lede, \.prose \.callout, \.prose > blockquote \{ max-width: var\(--measure\); \}/.test(read_) && !/\.prose[^{]*(table|pre)[^{]*\{[^}]*--measure/.test(read_))
  check('the docs column is wider than before: three columns in up to 1600px, the menu and the contents kept', /\.dx-shell \{ max-width: 1600px; grid-template-columns: 270px minmax\(0, 1fr\) 250px; \}/.test(read_))
  const phone = read_.slice(read_.indexOf('@media (max-width: 760px) {'))
  const phoneStep = (rule(phone, '.prose').match(/font-size: var\((--fs-[\w-]+)\)/) || [])[1]
  const phoneSize = proseStep && phoneStep === proseStep ? (stepPx(scalePhone, proseStep) || size) : NaN
  check('on a phone prose is at least 16px', phoneSize >= 16, String(phoneSize))
  check('code stays monospace', /\.prose code \{[^}]*font-family: var\(--mono\)|\.prose code \{[^}]*var\(--mono\)/.test(docsCss) || /\.prose (pre|code)[^{]*\{[^}]*mono/.test(docsCss))
  check('a table scrolls inside its own box, so a phone page never scrolls sideways', /\.prose \.table-wrap \{ overflow-x: auto;/.test(docsCss) && /\.prose pre \{[^}]*overflow(-x)?: auto/.test(docsCss))
  const md = new Map([['README.md', '# Home\n'], ['how-to/t.md', '# T\n\n| a | b |\n|---|---|\n| 1 | 2 |\n']])
  const html = createDocsRenderer({ docs: md, version: '0', released: 'x', assets: { css: 'a', docsCss: 'b', docsJs: 'c' } }).render('how-to/t.md')
  check('every docs table is rendered inside that box', /<div class="table-wrap"><table>/.test(html) && html.split('<table').length === html.split('<div class="table-wrap">').length)
}

console.log('the contents list reads quotes as quotes')
{
  const md = new Map([['README.md', '# Home\n'], ['how-to/q.md', '# Q\n\n## How "issuer-listed" is decided\n\ntext\n\n## Tom\'s & Jerry\n\ntext\n\n## The `premium` field\n\ntext\n']])
  const html = createDocsRenderer({ docs: md, version: '0', released: 'x', assets: { css: 'a', docsCss: 'b', docsJs: 'c' } }).render('how-to/q.md')
  const toc = (html.match(/<nav class="toc"[\s\S]*?<\/nav>/) || [''])[0]
  check('a heading with quotes shows them once escaped, not as &amp;quot;', toc.includes('>How &quot;issuer-listed&quot; is decided</a>') && !toc.includes('&amp;quot;'), toc)
  check('...an apostrophe and an ampersand too', !/&amp;(#39|amp);/.test(toc) && /Tom(&#39;|')s/.test(toc), toc)
  check('...and the code tag of a heading is dropped from the list: the words stay, no tag shows as text', toc.includes('>The premium field</a>') && !/&lt;\/?code/.test(toc), toc)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
