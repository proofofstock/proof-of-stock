// apps/landing-old-anchors.test.mjs: every link into the landing made before the home cuts (owner, 16.12) still lands.
// The cuts moved blocks, never deleted them: how it works went to a page of its own, what we check folded under the
// $100 block, the paid pass became one line in the agents' section and the seal's demo one line under the block. A
// link someone kept (/#how, /#pay, /#seal, /#findings…) must still reach the thing it named:
//   - every id the old landing offered as a place to land is on the page, or app.js sends it to the page it moved to;
//   - the pages it is sent to exist and are served as docs;
//   - every link to the landing by hash, in the site's own code, docs and README, names an id that resolves;
//   - the page keeps exactly one h1.
//
// Run: node apps/landing-old-anchors.test.mjs
import fs from 'node:fs'
import { loadDocs, llmsTxt } from './stocks-web.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const html = read('./stocks-web/index.html'), app = read('./stocks-web/app.js'), web = read('./stocks-web.mjs')
const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]))
const moved = Object.fromEntries([...((app.match(/const MOVED = \{([^}]*)\}/) || [])[1] || '').matchAll(/(\w+): '([^']+)'/g)].map((m) => [m[1], m[2]]))
const stubs = Object.fromEntries([...html.matchAll(/ id="([^"]+)" data-moved="([^"]+)"/g)].map((m) => [m[1], m[2]]))
const lands = (id) => ids.has(id) || id in moved

console.log('the places the old landing offered')
{
  // The sections and the blocks a link could name before 16.12, as the page stood then (the drawing's and the seal
  // demo's own inner ids were never places to land, and are not here).
  const OLD = ['trust', 'how', 'tape', 'terminal', 'log', 'dry-run', 'compare', 'dry-live', 'checks', 'seal', 'findings', 'mcp', 'mcp-url', 'pay', 'faq']
  const lost = OLD.filter((id) => !lands(id))
  check('each one is still on the page, or is sent to the page it moved to', lost.length === 0, lost.join())
  // Hero C (23.12): the drawing of how it works, what we check and the pass line left the page again, for good. Their ids
  // are on no element, and app.js sends each to the page that holds it now; the terminal's line links the first two.
  // The home cut (24.12): the pass line left too; #pay and the methodology's old questions are stubs that send on.
  check('#how and #checks are on no element, and are sent to how it works and the methodology; #pay and the old questions are stubs sent to how to pay and to their place in the methodology', ['how', 'checks'].every((id) => !ids.has(id)) && moved.how === 'docs/explanation/how-it-works.md' && moved.checks === 'docs/explanation/methodology.md' && moved.pay === 'docs/how-to/pay-per-call.md' && JSON.stringify(stubs) === JSON.stringify({ pay: 'docs/how-to/pay-per-call.md', 'questions-the-home-page-used-to-answer': 'docs/explanation/methodology.md#questions-the-home-page-used-to-answer' }))
  check('...the line under the terminal links how it works and what we check', /<p class="term-line" id="gaps">[^\n]*<a class="inline-link" href="docs\/explanation\/how-it-works\.md">How it works<\/a>[^\n]*<a class="inline-link" href="docs\/explanation\/methodology\.md">What we check<\/a>/.test(html))
  check('...and the methodology carries what the folded steps said, under a heading of its own', /\n## What we check, in short\n[\s\S]*\*\*Is it the issuer's token\?\*\*[\s\S]*\*\*What does the issuer say it's worth\?\*\*[\s\S]*\*\*How far has the chain drifted\?\*\*/.test(read('../docs/explanation/methodology.md')))
  check('...and those pages exist under docs/, where the site serves them, with the place a stub names on its page', [...Object.values(moved), ...Object.values(stubs)].every((p) => /^docs\/(explanation|how-to)\/[a-z0-9-]+\.md(#[a-z0-9-]+)?$/.test(p) && fs.existsSync(new URL('../' + p.split('#')[0], import.meta.url))) && /\n## Questions the home page used to answer\n/.test(read('../docs/explanation/methodology.md')) && /PUBLIC_DOCS = \/\^\(README\\\.md\|legal\\\.md\|\(explanation\|tutorials\|how-to\|reference\)/.test(web))
  check('a link is sent on by its stub, or from the list only when no element of that name is on the page', /const moved = \(named && named\.getAttribute && named\.getAttribute\('data-moved'\)\) \|\| \(!named && Object\.prototype\.hasOwnProperty\.call\(MOVED, key\) && MOVED\[key\]\)/.test(app) && /if \(moved\) \{ win\.location\.replace\(new URL\(moved, doc\.baseURI\)\.href\)/.test(app))
  check('...and llms.txt names it, with its first sentence', llmsTxt(loadDocs(), 'https://site.test', '0').includes('https://site.test/docs/explanation/how-it-works.md'))
  check('the doc is in the sitemap\'s key docs', /'explanation\/how-it-works\.md',/.test(read('./stocks-seo.mjs')))
  check('the seal keeps its old id, on its one line', /<p class="seal-line" id="seal">/.test(html))
  check('how it works keeps its words on its page: the four checks and the three answers', (() => { const d = read('../docs/explanation/how-it-works.md'); return ['Issuer registry', 'Price against the issuer', 'Liquidity and the sell-back', 'Look-alikes and pauses', '`allow`', '`deny`', '`unknown`', 'Passport', 'Guard', 'Buy'].every((w) => d.includes(w)) })())
  check('...and the docs list it', read('../docs/README.md').includes('[How it works](explanation/how-it-works.md)'))
}

console.log('the ids the home cut took (owner, 24.12) stay, empty, and no script writes into them')
{
  // Where a block left, its ids stay as empty anchors where it stood (or on the one line that replaced it), so a kept
  // link (/#dry-run, /#tape, /#findings…) lands there. #gaps is the line under the terminal, which stays.
  const CUT = ['dry-run', 'compare', 'dry-live', 'dry-title', 'tape', 'findings', 'board-title', 'pay', 'questions-the-home-page-used-to-answer']
  const el = (id) => (html.match(new RegExp(`<[a-z]+ [^>]*id="${id}"[^>]*>`)) || [''])[0]
  check('each is on the page, once', [...CUT, 'gaps'].every((id) => html.split(` id="${id}"`).length === 2), [...CUT, 'gaps'].filter((id) => html.split(` id="${id}"`).length !== 2).join())
  check('...as an empty anchor, or on the one line that stands where its block was', CUT.every((id) => /class="old-anchor"/.test(el(id)) || /class="cut-line[^"]*"/.test(el(id))) && /<span class="old-anchor" id="([a-z-]+)"[^>]*><\/span>/.test(html), CUT.filter((id) => !/old-anchor|cut-line/.test(el(id))).join())
  check('...each anchor takes no room: the stylesheet draws it as nothing', /\.old-anchor \{ display: block; width: 0; height: 0; overflow: hidden; \}/.test(read('./stocks-web/style.css')))
  // No page script reads one of them to write into it: the tape, the board and the comparison's refresh are gone.
  const scripts = app + read('./stocks-web/motion.js')
  const touched = CUT.filter((id) => new RegExp(`getElementById\\('${id}'\\)|\\$\\('#${id}[ '.]|querySelector(All)?\\('#${id}[ '.]`).test(scripts))
  check('...and no page script reaches for one (app.js, motion.js)', touched.length === 0 && !/board-rows|board-counts|board-empty|#tape'/.test(scripts), touched.join())
}

console.log('links into the landing by hash')
{
  const files = ['./stocks-nav.mjs', './stocks-seo.mjs', './stocks-web.mjs', './stocks-web/index.html', '../README.md']
  for (const d of ['../docs/how-to/', '../docs/explanation/', '../docs/tutorials/', '../docs/reference/']) for (const f of fs.readdirSync(new URL(d, import.meta.url))) if (f.endsWith('.md')) files.push(d + f)
  const bad = []
  for (const f of files) {
    const t = read(f)
    // href="#x" on the landing itself, and the site's root with a hash: /#x and proofofstock.com/#x
    for (const m of t.matchAll(/(?:href="#|href: '#|proofofstock\.com\/#|publicPath \+ '\/#)([a-z][a-z0-9-]*)/g)) if (!lands(m[1])) bad.push(`${f}: #${m[1]}`)
  }
  check('every one names a place that resolves', bad.length === 0, bad.join(' | '))
}

console.log('one headline')
check('the landing has exactly one h1', (html.match(/<h1[\s>]/g) || []).length === 1)

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
