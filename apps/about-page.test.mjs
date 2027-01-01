// apps/about-page.test.mjs: /about (owner, 23.12: the approved T5 text) and the three guides approved with it.
//   - the page renders the approved words, and nothing of the draft's internal notes or Russian reading aid;
//   - it names no person, no country, no price, never "checker"; its one address is the site's own;
//   - "What it is" says who may buy is in each issuer's own terms, and links the issuers' pages;
//   - it is served at /about with an AboutPage JSON-LD, /about/ moves there, the sitemap and the footer's Company list it,
//     and its own links open;
//   - the glossary, why an agent checks and who needs a check are guides, in the sitemap and in llms.txt.
//
// Run: node apps/about-page.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createStocksWeb } from './stocks-web.mjs'
import { aboutPage, ABOUT_PATH, ABOUT_TITLE, ABOUT_DESCRIPTION, CONTACT, ISSUER_TERMS } from './stocks-about-page.mjs'
import { FOOT_COLUMNS } from './stocks-nav.mjs'
import { RELEASE_PAGES } from './stocks-seo.mjs'
import { SLASHLESS_PAGES } from './stocks-redirects.mjs'
import { GUIDES } from './stocks-guides.mjs'
import { jsonLdBlocks } from './jsonld-check.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
/** @param {string} h */
const text = (h) => h.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-about-'))
const ASSETS = { css: 'a.css', docsCss: 'b.css', beacon: 'c.js' }
const NEW_GUIDES = ['tokenized-stocks-glossary', 'why-an-agent-checks-before-a-trade', 'who-needs-a-pre-trade-check']

console.log('the page, pure')
const page = aboutPage({ version: '9.9.9', assets: ASSETS })
const words = text(page)
{
  check('titled and described in the approved words', page.includes(`<title>${ABOUT_TITLE}</title>`) && ABOUT_TITLE === 'About Proof of Stock: the pre-trade layer for AI agents' &&
    ABOUT_DESCRIPTION === 'What Proof of Stock is, who it is for, what it never does, how it decides, how your data is used, and how to reach us.' && page.includes(`<meta name="description" content="${ABOUT_DESCRIPTION}">`))
  check('one h1, "About Proof of Stock", and its sections as h2 in the approved order',
    (page.match(/<h1[\s>]/g) || []).length === 1 && page.includes('<h1>About Proof of Stock</h1>') &&
    JSON.stringify([...page.matchAll(/<h2[^>]*>([^<]+)<\/h2>/g)].map((m) => m[1])) === JSON.stringify(['What it is', 'Who it is for', 'What it never does', 'How it decides', 'How you can check us', 'Your data', 'Price', 'Contact', 'Version and changes']))
  check('the lead: the pre-trade layer, and the four things done before anything is signed', words.includes('Proof of Stock is the pre-trade layer for AI agents buying tokenized stocks. Before anything is signed, we prove the token is the issuer\'s own, quote the buy at your size, dry-run the very swap unsigned, and hold your agent to the limits you set.'))
  check('the two public sentences of the draft\'s internal blocks are on the page', words.includes('Proof of Stock answers one question for a program about to buy: is this exact contract the issuer\'s token, and would this buy go through as expected?') && /How to check us\s+and the\s+Track record\s*\./.test(words))
  check('...and nothing else of them: no source note, no file path, no line number, no quote from an issuer', !/Source \(internal|apps\/|docs\/legal\.md:|\.mjs|Jersey|Regulation S|debt securities|searched 23\.12|The draft/.test(words))
  check('no Russian on the page', !/[\u0400-\u04FF]/.test(page))
  check('economic exposure on the issuer\'s terms, never "tokenized stocks are shares"', words.includes('give economic exposure to shares of real companies, on the terms their issuer publishes') && !/tokenized stocks are shares/i.test(words))
  const eligibility = 'These tokens are not offered everywhere: who may buy them, and where, is in each issuer\'s own terms'
  check('"What it is" says who may buy, and where, is in each issuer\'s own terms', words.includes(eligibility) && page.indexOf('id="what"') < page.indexOf('not offered everywhere') && page.indexOf('not offered everywhere') < page.indexOf('id="who"'))
  check('...and links each issuer\'s own page, cited in the draft', ISSUER_TERMS.length === 3 && ISSUER_TERMS.every((t) => page.includes(`href="${t.url}" rel="noopener"`)) && ISSUER_TERMS.every((t) => /^https:\/\/docs\.(robinhood\.com|base\.org)\//.test(t.url)))
  check('no country is named', !/\b(United States|U\.S\.|USA|America\w*|Canada|China|Russia|Europe\w*|EU|UK|Britain|Jersey|Japan|India|Brazil|Singapore)\b/.test(words), (words.match(/\b(United States|U\.S\.|USA|America\w*|EU|UK)\b/) || [])[0])
  check('no person named, never "checker", no advice', !/checker/i.test(page) && !/\b(founder|CEO|team member|our team)\b/i.test(words) && !/\b(you should buy|safe to buy|recommend\w*|profit\w*)\b/i.test(words))
  check(`one address, the site's own: ${CONTACT}`, CONTACT === 'hello@proofofstock.com' && (words.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) || []).every((a) => a === CONTACT) && page.includes(`href="mailto:${CONTACT}"`))
  check('no price or limit is written: /pricing is linked', !/\$\d|\d+(\.\d+)? ?USDC|units a minute|\d+ (calls|units)/.test(words) && page.includes('<a href="pricing">Pricing</a>'))
  check('the version it is handed is at the foot of the page, which the text points to', page.includes('<p class="st-note">v9.9.9 ·') && words.includes('The version at the foot of this page is the one running'))
  check('the contact list: mail, X, the Telegram channel, security', page.includes('href="https://x.com/proofofstock"') && page.includes('href="https://t.me/proofofstockchannel"') && page.includes('href="security"') && page.includes('href=".well-known/security.txt"'))
  check('readable with no script but the beacon, no inline style or handler', !/<script(?![^>]*src=)|<style|\sstyle=|\son[a-z]+=/.test(page))
  const css = fs.readFileSync(new URL('./stocks-web/style.css', import.meta.url), 'utf8') + fs.readFileSync(new URL('./stocks-web/docs.css', import.meta.url), 'utf8')
  const classes = [...new Set([...page.replace(/<footer[\s\S]*<\/footer>/, '').replace(/<header[\s\S]*?<\/header>/, '').matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)))]
  check('every class it uses is styled', classes.every((c) => new RegExp('\\.' + c + '[\\s{.:,\\[>]').test(css)), classes.filter((c) => !new RegExp('\\.' + c + '[\\s{.:,\\[>]').test(css)).join(' '))
}

console.log('served')
{
  const app = createStocksWeb({ listLocks: false, roots: { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }), log: () => {}, analytics: { enabled: false }, exam: { url: null } })
  const { port } = await app.start(0, '127.0.0.1')
  const b = `http://127.0.0.1:${port}/stocks`
  try {
    const r = await fetch(b + ABOUT_PATH, { headers: { accept: 'text/html' } })
    const html = await r.text()
    check('GET /about is a page: 200, text/html, with its canonical link', r.status === 200 && /text\/html/.test(r.headers.get('content-type') || '') && html.includes('<link rel="canonical" href="https://proofofstock.com/about">'))
    const lds = jsonLdBlocks(html)
    const graph = lds.flatMap((x) => (x && typeof x === 'object' && Array.isArray(x['@graph']) ? x['@graph'] : []))
    const about = graph.find((n) => n['@type'] === 'AboutPage')
    check('...with one JSON-LD block: an AboutPage about the Organization, under the home in its breadcrumb', lds.length === 1 && about && about.about?.['@id'] === 'https://proofofstock.com/#organization' && graph.some((n) => n['@type'] === 'Organization') &&
      graph.some((n) => n['@type'] === 'BreadcrumbList' && JSON.stringify(n.itemListElement.map((/** @type {{ name: string }} */ i) => i.name)) === JSON.stringify(['Proof of Stock', 'About'])))
    check('/about/ moves to /about', (await fetch(b + '/about/', { redirect: 'manual' })).status === 301 && SLASHLESS_PAGES.includes(ABOUT_PATH))
    const links = [...new Set([...html.matchAll(/href="((?:docs\/|guides\/|terms|privacy|pricing|security|record|token\/|changelog\.atom|\.well-known\/)[^"#]*)/g)].map((m) => m[1]))]
    const st = await Promise.all(links.map(async (h) => [h, (await fetch(new URL(h, b + ABOUT_PATH), { headers: { accept: 'text/html' } })).status]))
    check('its own links open (a ticker page with no list read here is a 404 by design, so it is left out)', st.length >= 10 && st.filter(([h]) => !String(h).startsWith('token/')).every(([, s]) => s === 200), JSON.stringify(st.filter(([, s]) => s !== 200)))
    const sm = await (await fetch(b + '/sitemap.xml')).text()
    check('the sitemap lists /about', RELEASE_PAGES.includes(ABOUT_PATH) && sm.includes('<loc>https://proofofstock.com/about</loc>'))
    check('...and the three new guides', NEW_GUIDES.every((s) => sm.includes(`<loc>https://proofofstock.com/guides/${s}</loc>`)))
    // All four in the sitemap, each with a lastmod: /about the release day, a guide the day it was checked.
    const FOUR = [ABOUT_PATH, ...NEW_GUIDES.map((s) => `/guides/${s}`)]
    /** @param {string} p */
    const lastmodOf = (p) => (sm.match(new RegExp(`<loc>https://proofofstock\\.com${p.replace(/[/.-]/g, '\\$&')}</loc>\\s*<lastmod>(\\d{4}-\\d{2}-\\d{2})</lastmod>`)) || [])[1]
    check('each of the four has its lastmod in the sitemap', FOUR.every((p) => lastmodOf(p)), JSON.stringify(FOUR.map((p) => [p, lastmodOf(p) || null])))
    check('...a guide\'s is the day it was checked', NEW_GUIDES.every((s) => lastmodOf(`/guides/${s}`) === GUIDES.find((g) => g.slug === s)?.checked))
    const llms = await (await fetch(b + '/llms.txt')).text()
    const guidesPart = llms.split('\n## Guides\n')[1]?.split('\n## ')[0] || ''
    check('llms.txt lists the three new guides with the others, under Guides', NEW_GUIDES.every((s) => guidesPart.includes(`(https://proofofstock.com/guides/${s})`)) && GUIDES.every((g) => guidesPart.includes(`(https://proofofstock.com/guides/${g.slug})`)))
    const startPart = llms.split('\n## Start here\n')[1]?.split('\n## ')[0] || ''
    check('...and names /about in Start here, beside /pricing, /integrators and /privacy', ['About](https://proofofstock.com/about): ', 'Pricing](https://proofofstock.com/pricing)', '(https://proofofstock.com/integrators)', 'Privacy](https://proofofstock.com/privacy)'].every((w) => startPart.includes(w)), startPart.slice(0, 200))
    // None of the four is kept out of the index: no noindex in a robots tag or an X-Robots-Tag header.
    const noindex = []
    for (const p of FOUR) {
      const rr = await fetch(b + p, { headers: { accept: 'text/html' } }), h = await rr.text()
      if (rr.status !== 200 || /<meta name="robots" content="[^"]*noindex/i.test(h) || /noindex/i.test(rr.headers.get('x-robots-tag') || '')) noindex.push(`${p}: ${rr.status}`)
    }
    check('none of the four carries noindex, by tag or by header', noindex.length === 0, noindex.join(' '))
    check('the footer on the page links About', html.includes('<a class="sf-link" href="./about">About</a>'))
  } finally { await app.stop() }
  const community = FOOT_COLUMNS.find((c) => c.label === 'Community')
  check('the footer\'s Community column links /about after Track record, before Contact', JSON.stringify((community?.links || []).map((l) => l.href).slice(4, 7)) === JSON.stringify(['record', 'about', 'mailto:hello@proofofstock.com']))
}

console.log('the three guides of 23.12')
{
  check('they are guides, each with the approved h1', JSON.stringify(NEW_GUIDES.map((s) => GUIDES.find((g) => g.slug === s)?.h1)) === JSON.stringify(['Tokenized stocks glossary', 'Why an agent checks before a trade', 'Who needs a pre-trade check']))
  const glossary = GUIDES.find((g) => g.slug === 'tokenized-stocks-glossary')
  check('the glossary carries its eighteen words, in the draft\'s order', JSON.stringify((glossary?.terms || []).map((/** @type {{ term: string }} */ t) => t.term)) === JSON.stringify(['Tokenized stock', 'Real-world asset (RWA)', 'Issuer', 'Issuer list (registry)', 'Contract address', 'Look-alike (impostor)', 'Listed, not listed, held', 'Reference price', 'Premium', 'Liquidity and sell-back', 'Dry run', 'Pre-trade check', 'Allow, deny, unknown', 'Guard', 'Transfer rules (B20)', 'MCP server', 'x402', 'Anchor']))
  const all = JSON.stringify(NEW_GUIDES.map((s) => GUIDES.find((g) => g.slug === s)))
  check('none says "checker", names a person or carries Russian', !/checker/i.test(all) && !/[\u0400-\u04FF]/.test(all) && !/founder|CEO/i.test(all))
}

console.log('typed')
{
  const tsc = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url))
  const files = ['./stocks-about-page.mjs'].map((f) => fileURLToPath(new URL(f, import.meta.url)))
  check('the module opts in with // @ts-check on its first line', files.every((f) => fs.readFileSync(f, 'utf8').startsWith('// @ts-check\n')))
  if (!fs.existsSync(tsc)) {
    if (process.env.POS_TYPES_TEST === 'required') check('typescript is installed for the type check (npm ci)', false)
    else console.log('  SKIP the type check: typescript is not installed (npm ci installs it; CI sets POS_TYPES_TEST=required)')
  } else {
    const r = spawnSync(process.execPath, [tsc, '--noEmit', '--allowJs', '--strict', '--target', 'es2022', '--module', 'nodenext', '--moduleResolution', 'nodenext', '--skipLibCheck', '--types', 'node', ...files], { encoding: 'utf8', env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' } })
    check('it passes tsc --strict', r.status === 0, (r.stdout + r.stderr).slice(0, 1600))
  }
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
