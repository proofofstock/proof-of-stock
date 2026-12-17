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
  // #how went to its own page on 16.12 and its drawing came back the same day (owner): the id is the drawing's again,
  // once, and the line under the $100 block still links to the page with the words.
  check('#how is the drawing of how it works again, the only element of that name; the line under the $100 block still links to how it works; #pay, where the page has no pass line, opens how to pay', html.split(' id="how"').length === 2 && /<section class="flow sec" id="how"/.test(html) && !stubs.how && /<p class="how-line">[^<]+<a class="inline-link" href="docs\/explanation\/how-it-works\.md">How it works<\/a><\/p>/.test(html) && moved.pay === 'docs/how-to/pay-per-call.md')
  check('#checks is what we check, step by step, folded under the $100 block', /<details class="cmp-more cmp-checks" id="checks">\s*<summary>What we check, step by step<\/summary>/.test(html))
  check('...and those pages exist under docs/, where the site serves them', [...Object.values(moved), ...Object.values(stubs)].every((p) => /^docs\/(explanation|how-to)\/[a-z0-9-]+\.md$/.test(p) && fs.existsSync(new URL('../' + p, import.meta.url))) && /PUBLIC_DOCS = \/\^\(README\\\.md\|legal\\\.md\|\(explanation\|tutorials\|how-to\|reference\)/.test(web))
  check('a link is sent on by its stub, or from the list only when no element of that name is on the page', /const moved = \(named && named\.getAttribute && named\.getAttribute\('data-moved'\)\) \|\| \(!named && Object\.prototype\.hasOwnProperty\.call\(MOVED, key\) && MOVED\[key\]\)/.test(app) && /if \(moved\) \{ win\.location\.replace\(new URL\(moved, doc\.baseURI\)\.href\)/.test(app))
  check('...and llms.txt names it, with its first sentence', llmsTxt(loadDocs(), 'https://site.test', '0').includes('https://site.test/docs/explanation/how-it-works.md'))
  check('the doc is in the sitemap\'s key docs', /'explanation\/how-it-works\.md',/.test(read('./stocks-seo.mjs')))
  check('the seal and the pass line keep their old ids, now on their one line each', /<p class="seal-line" id="seal">/.test(html) && /<p class="agent-pay" id="pay">/.test(html))
  check('how it works keeps its words on its page: the four checks and the three answers', (() => { const d = read('../docs/explanation/how-it-works.md'); return ['Issuer registry', 'Price against the issuer', 'Liquidity and the sell-back', 'Look-alikes and pauses', '`allow`', '`deny`', '`unknown`', 'Passport', 'Guard', 'Buy'].every((w) => d.includes(w)) })())
  check('...and the docs list it', read('../docs/README.md').includes('[How it works](explanation/how-it-works.md)'))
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
