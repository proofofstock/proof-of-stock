// apps/structured-data.test.mjs: every page in the sitemap as a structured-data validator and a search engine read it
// (SEO, 23.12; the audit's section 2, items 2, 3, 8 and 12). Served:
//   - every JSON-LD block on every page passes apps/jsonld-check.mjs (the validators' rules for the types we write), and
//     between them the pages carry each kind: Organization, WebSite, WebApplication, SoftwareApplication, WebPage,
//     TechArticle, Article, HowTo, BreadcrumbList and FAQPage;
//   - the Organization says its slogan (the site's headline) and what it knows about, and names no person;
//   - every indexable page lets a snippet, a large image and a video preview be shown (max-snippet:-1,
//     max-image-preview:large, max-video-preview:-1), in one robots tag; a page that is not indexed says only noindex;
//   - the home and the guides index have one h1 and skip no heading level going down;
//   - the validator itself: each rule fails the block it is about (a broken block of each kind).
//
// All fixtures here are synthetic. Run: node apps/structured-data.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { PROFILES, KNOWS_ABOUT } from './stocks-seo.mjs'
import { SITE_HEADLINE, ROBOTS_OPEN, headTags, withHead } from '../evm/core/stocks/page-meta.mjs'
import { checkJsonLd, jsonLdBlocks, headingOutline } from './jsonld-check.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const NOW = Date.parse('2026-11-08T14:00:00Z')
const SITE = 'https://proofofstock.com'
const A = '0x' + 'aa'.repeat(20), R = '0x' + 'cc'.repeat(20)
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'structured-data-'))
const baseRoot = path.join(root, 'base'), rhRoot = path.join(root, 'rh')
for (const r of [baseRoot, rhRoot]) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
const F = '0x' + 'f1'.repeat(20)
fs.writeFileSync(path.join(baseRoot, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-11-08T12:00:00Z', chain: 'base', items: [{ address: F, symbol: 'NVDAc', name: 'NVIDIA', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: A, first_seen_at: '2026-11-07T06:00:00Z' }] }))
fs.writeFileSync(path.join(rhRoot, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-11-08T12:00:00Z', chain: 'robinhood', items: [] }))
const fetchImpl = async (url) => {
  const u = String(url)
  const ok = (body) => ({ ok: true, status: 200, json: async () => body })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-11-08T12:00:00Z', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla  Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}
const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: baseRoot, robinhood: rhRoot }, fetchImpl, now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false } })
const { port } = await app.start(0, '127.0.0.1')
const local = (loc) => `http://127.0.0.1:${port}/stocks${loc.slice(SITE.length)}`
const get = (loc) => fetch(local(loc), { redirect: 'manual', headers: { accept: 'text/html' } })
const ROBOTS_RE = /<meta name="robots" content="([^"]*)">/g

try {
  const sitemap = await (await get(SITE + '/sitemap.xml')).text()
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
  check('the sitemap lists pages to read', locs.length > 5, String(locs.length))
  /** @type {Map<string, string>} */
  const pages = new Map()
  for (const loc of locs) { const r = await get(loc); if (r.status === 200) pages.set(loc, await r.text()) }
  check('every page in the sitemap answers 200', pages.size === locs.length, locs.filter((l) => !pages.has(l)).join(' '))

  console.log('JSON-LD: every block on every page passes the validators\' rules')
  const types = new Set()
  /** @type {string[]} */
  const bad = []
  for (const [loc, html] of pages) {
    const blocks = jsonLdBlocks(html)
    if (!blocks.length) bad.push(`${loc}: no JSON-LD`)
    for (const b of blocks) {
      if (typeof b === 'string') { bad.push(`${loc}: ${b}`); continue }
      for (const p of checkJsonLd(b, { site: SITE, outside: PROFILES })) bad.push(`${loc} ${p}`)
      JSON.stringify(b, (k, v) => { if (k === '@type') for (const t of [v].flat()) types.add(t); return v })
    }
  }
  check('no page has a JSON-LD problem', bad.length === 0, bad.slice(0, 8).join(' | ') + (bad.length > 8 ? ` (+${bad.length - 8})` : ''))
  const KINDS = ['Organization', 'WebSite', 'WebApplication', 'SoftwareApplication', 'WebPage', 'TechArticle', 'Article', 'HowTo', 'BreadcrumbList', 'FAQPage', 'AboutPage', 'DefinedTermSet', 'DefinedTerm']
  check('...and the pages between them carry every kind we write', KINDS.every((t) => types.has(t)), KINDS.filter((t) => !types.has(t)).join(', '))

  console.log('the glossary and /about')
  /** @param {string} loc */
  const graphOf = (loc) => jsonLdBlocks(pages.get(loc) || '').flatMap((b) => (b && typeof b === 'object' && Array.isArray(b['@graph']) ? b['@graph'] : []))
  const glossaryUrl = SITE + '/guides/tokenized-stocks-glossary', glossaryHtml = pages.get(glossaryUrl) || ''
  const termSet = graphOf(glossaryUrl).find((n) => n['@type'] === 'DefinedTermSet')
  const terms = Array.isArray(termSet?.hasDefinedTerm) ? termSet.hasDefinedTerm : []
  check('the glossary is in the sitemap and carries a DefinedTermSet with a DefinedTerm per word', pages.has(glossaryUrl) && terms.length >= 10 && terms.every((t) => t['@type'] === 'DefinedTerm' && t.name && t.description), String(terms.length))
  check('...each term at an anchor the page has, in the set', terms.every((t) => typeof t.url === 'string' && t.url.startsWith(glossaryUrl + '#term-') && glossaryHtml.includes(`id="${t.url.slice(glossaryUrl.length + 1)}"`) && t.inDefinedTermSet?.['@id'] === termSet?.['@id']))
  check('...with no link markup in a description', terms.every((t) => !/\]\(|`/.test(t.description)))
  /** @param {string} name */
  const termNamed = (name) => terms.find((t) => t.name === name)?.description
  check('...and no trailing sentence that was only a link to the page explaining it', termNamed('x402') === 'A way to pay for one call over HTTP, here in USDC on Base, with no account.' &&
    termNamed('Anchor') === 'A daily timestamp of our records in Bitcoin, so what we said cannot be changed later.' && terms.every((t) => !/\b(Pricing|Verify an anchor|Connect an agent|Pre-trade guard)\.$/.test(t.description)), String(termNamed('x402')))
  const about = graphOf(SITE + '/about').find((n) => n['@type'] === 'AboutPage')
  check('/about is in the sitemap as an AboutPage whose subject is the Organization', Boolean(about) && about.about?.['@id'] === SITE + '/#organization' && about.mainEntity?.['@id'] === SITE + '/#organization' && about.url === SITE + '/about')

  console.log('the Organization: its slogan and what it knows about')
  const home = pages.get(SITE + '/') || ''
  const org = jsonLdBlocks(home).flatMap((b) => (b && typeof b === 'object' && Array.isArray(b['@graph']) ? b['@graph'] : [])).find((n) => n['@type'] === 'Organization')
  check('the home names the Organization', Boolean(org))
  check('...with the site\'s headline as its slogan', org?.slogan === SITE_HEADLINE, org?.slogan)
  check('...and what it knows about, the subjects the site covers', JSON.stringify(org?.knowsAbout) === JSON.stringify([...KNOWS_ABOUT]) && KNOWS_ABOUT.length >= 5, JSON.stringify(org?.knowsAbout))
  check('...none of them says "checker", and no person is named', !/checker/i.test(JSON.stringify(org)) && !('founder' in (org || {})) && !('employee' in (org || {})))
  const orgs = [...pages.values()].map((h) => JSON.stringify(jsonLdBlocks(h).flatMap((b) => (b && typeof b === 'object' && Array.isArray(b['@graph']) ? b['@graph'] : [])).find((n) => n['@type'] === 'Organization') || null))
  check('...the same Organization on every page that names it', new Set(orgs.filter((o) => o !== 'null')).size === 1)

  console.log('robots: every indexable page is open to snippets and previews')
  /** @type {string[]} */
  const robotsBad = []
  for (const [loc, html] of pages) {
    const tags = [...html.matchAll(ROBOTS_RE)].map((m) => m[1])
    if (tags.length !== 1 || tags[0] !== ROBOTS_OPEN) robotsBad.push(`${loc}: ${JSON.stringify(tags)}`)
  }
  check('each page in the sitemap carries one robots tag, max-snippet:-1, max-image-preview:large, max-video-preview:-1', robotsBad.length === 0, robotsBad.slice(0, 5).join(' | '))
  check('...in the words Google reads', ROBOTS_OPEN === 'max-snippet:-1, max-image-preview:large, max-video-preview:-1', ROBOTS_OPEN)
  {
    // A page out of the index says noindex and nothing else: a ticker the issuers do not list, and the home naming an
    // address no list holds (the empty passport; a listed token named there is a page worth a result, and stays open).
    const off = await (await get(SITE + '/token/ZZZZ')).text()
    const tags = [...off.matchAll(ROBOTS_RE)].map((m) => m[1])
    check('a ticker no issuer lists says noindex, once, and nothing else', tags.length === 1 && tags[0] === 'noindex', JSON.stringify(tags))
    const named = await (await get(SITE + '/?chain=base&address=0x' + 'dd'.repeat(20))).text()
    const nt = [...named.matchAll(ROBOTS_RE)].map((m) => m[1])
    check('the home naming an address no list holds says noindex, once', nt.length === 1 && nt[0] === 'noindex', JSON.stringify(nt))
    const listed = [...(await (await get(SITE + '/?chain=base&address=' + A)).text()).matchAll(ROBOTS_RE)].map((m) => m[1])
    check('...while the home naming a listed token stays open to snippets', listed.length === 1 && listed[0] === ROBOTS_OPEN, JSON.stringify(listed))
  }
  {
    const t = (robots) => [...headTags({ title: 'T', description: 'D', url: SITE + '/x', ...(robots === 'absent' ? {} : { robots }) }).matchAll(ROBOTS_RE)].map((m) => m[1])
    check('headTags: left out, the page is open; noindex, only noindex; null, no tag', JSON.stringify([t('absent'), t('noindex'), t(null)]) === JSON.stringify([[ROBOTS_OPEN], ['noindex'], []]))
    const own = withHead('<html><head><title>T</title><meta name="robots" content="noindex"></head><body></body></html>', { url: SITE + '/x', description: 'D' })
    check('withHead: a page that says its own robots keeps that one tag', JSON.stringify([...own.matchAll(ROBOTS_RE)].map((m) => m[1])) === JSON.stringify(['noindex']))
  }

  console.log('headings: one h1, no level skipped going down')
  for (const loc of [SITE + '/', SITE + '/guides/']) {
    const html = pages.get(loc) || (await (await get(loc)).text())
    const o = headingOutline(html)
    check(`${loc.slice(SITE.length) || '/'}: one h1 first, no level skipped`, o.levels.length >= 2 && o.problems.length === 0, o.problems.join('; ') + ' ' + o.levels.join(','))
  }
  {
    const o = headingOutline(home)
    // The home in its order since 01.01 (the prototype): the terminal under the hero, then the comparison; the week's look-alikes
    // of 24.12 had taken each to a line), each under its own h2.
    const SECTIONS = ['Check any token', 'What the card above checks, and what a scanner misses', 'Connect your agent', 'Look-alikes we flagged this week', 'Check us without trusting us']
    check('the comparison and the look-alikes are back under their own headings, in the home\'s order', SECTIONS.map((s) => home.search(new RegExp(`<h2[^>]*>${s}`))).every((x, i, a) => x > 0 && (i === 0 || x > a[i - 1])), SECTIONS.map((s) => home.search(new RegExp(`<h2[^>]*>${s}`))).join())
    const notH2 = SECTIONS.filter((t) => !new RegExp(`<h2[^>]*>${t}`).test(home))
    check('the home\'s sections are h2 under its h1, each of them', o.levels.length > 0 && notH2.length === 0, notH2.join(', '))
    // Read by a screen reader and a crawler, not shown: the index looks as it did (#740 review).
    check('the guides index lists its guides under an h2', /<h2 class="sr-only">All guides<\/h2>\s*<ul class="gd-list">/.test(pages.get(SITE + '/guides/') || ''))
  }
} finally {
  await app.stop?.()
  fs.rmSync(root, { recursive: true, force: true })
}

console.log('the validator fails what it is there to fail')
{
  const S = { site: SITE, outside: PROFILES }
  const g = (...nodes) => ({ '@context': 'https://schema.org', '@graph': nodes })
  const org = { '@type': 'Organization', '@id': SITE + '/#organization', name: 'P', url: SITE + '/', logo: { '@type': 'ImageObject', url: SITE + '/logo.png' } }
  check('a sound block passes', checkJsonLd(g(org), S).length === 0, checkJsonLd(g(org), S).join('; '))
  const fails = (label, doc, re) => { const p = checkJsonLd(doc, S); check(label, p.some((x) => re.test(x)), p.join('; ') || 'no problem found') }
  fails('another context', { ...g(org), '@context': 'http://schema.org' }, /@context/)
  fails('a type no check knows', g({ ...org, '@type': 'Corporation' }), /no check here knows/)
  fails('an Organization without its logo', g({ ...org, logo: undefined }), /no logo/)
  fails('a reference to a node the block does not define', g({ '@type': 'WebSite', name: 'P', url: SITE + '/', publisher: { '@id': SITE + '/#nobody' } }), /does not define/)
  fails('an @id defined twice', g(org, org), /defined twice/)
  fails('an empty value', g({ ...org, name: '' }), /empty/)
  fails('a URL off the site', g({ ...org, url: 'https://example.com/' }), /not an https URL/)
  fails('a plain http URL', g({ ...org, url: 'http://proofofstock.com/' }), /not an https URL/)
  fails('a date that is not ISO', g(org, { '@type': 'TechArticle', headline: 'H', url: SITE + '/d', publisher: { '@id': SITE + '/#organization' }, dateModified: '8 Nov 2026' }), /not an ISO date/)
  fails('a headline past 110 characters', g(org, { '@type': 'TechArticle', headline: 'h'.repeat(111), url: SITE + '/d', publisher: { '@id': SITE + '/#organization' } }), /headline of 111/)
  fails('a breadcrumb out of order', g({ '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 2, name: 'a', item: SITE + '/' }] }), /position 2/)
  fails('a breadcrumb step with no URL before the last', g({ '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'a' }, { '@type': 'ListItem', position: 2, name: 'b', item: SITE + '/b' }] }), /no URL/)
  fails('a question with no accepted answer', g({ '@type': 'FAQPage', mainEntity: [{ '@type': 'Question', name: 'q', acceptedAnswer: { '@type': 'Comment', text: 'a' } }] }), /not an Answer/)
  fails('an FAQ with no questions', g({ '@type': 'FAQPage', mainEntity: [] }), /no questions|empty list/)
  fails('a how-to with no steps', g({ '@type': 'HowTo', name: 'h', step: [] }), /no steps|empty list/)
  fails('a glossary word with no description', g({ '@type': 'DefinedTerm', name: 'Anchor' }), /DefinedTerm: no description/)
  fails('a glossary with no words', g({ '@type': 'DefinedTermSet', name: 'Glossary' }), /DefinedTermSet: no hasDefinedTerm/)
  check('a profile the block names may be outside the site', checkJsonLd(g({ ...org, sameAs: [...PROFILES] }), S).length === 0)
  const o = headingOutline('<h1>a</h1><h2>b</h2><h4>c</h4><h2>d</h2><h3>e</h3><h1>f</h1>')
  check('the outline finds a skipped level and a second h1', o.problems.some((p) => /h4 right after an h2/.test(p)) && o.problems.some((p) => /2 h1/.test(p)), o.problems.join('; '))
  check('...and going back up is fine', headingOutline('<h1>a</h1><h2>b</h2><h3>c</h3><h2>d</h2>').problems.length === 0)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
process.exit(0)
