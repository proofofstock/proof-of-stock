// apps/seo-structure.test.mjs: the site's structure as a search engine reads it (SEO structure, 12.12). Google picks
// sitelinks by itself; what we control is that every page says what it is. Served, from the sitemap:
//   - the sitemap carries no query URL, and the site's sections come first, each with a lastmod;
//   - every page in it answers 200 with a non-empty title and meta description, unique across the sitemap, the same
//     words in og:title and og:description, and a canonical link that is its own sitemap URL, without a query;
//   - each section's title says what the page gives ("What you find · Proof of Stock"), its description is 120 to 160
//     characters, it never says "checker", its JSON-LD names the site (WebSite, alternateName proofofstock) and the
//     organisation with its logo, and its header carries the same tab links as every other section, as plain <a href>.
//
// All fixtures here are synthetic. Run: node apps/seo-structure.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { MAIN_SECTIONS, SITEMAP_DOCS, docUrl } from './stocks-seo.mjs'
import { TABS } from './stocks-nav.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const NOW = Date.parse('2026-11-08T14:00:00Z')
// The server's clock, moved past the release below to see the docs day follow it per request (#710 review).
let clock = NOW
const SITE = 'https://proofofstock.com'
const A = '0x' + 'aa'.repeat(20), R = '0x' + 'cc'.repeat(20)
const UNESCAPE = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': '\'' }
const text = (s) => s == null ? null : String(s).replace(/&(amp|lt|gt|quot|#39);/g, (m, e) => UNESCAPE[e])
const pick = (h, re) => { const m = h.match(re); return m ? text(m[1]) : null }

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-structure-'))
const baseRoot = path.join(root, 'base'), rhRoot = path.join(root, 'rh')
for (const r of [baseRoot, rhRoot]) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
// One look-alike of NVDAc, first seen the day before: the ticker page's sitemap date is that day, not the build day.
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
const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: baseRoot, robinhood: rhRoot }, fetchImpl, now: () => clock, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false } })
const { port } = await app.start(0, '127.0.0.1')
const local = (loc) => `http://127.0.0.1:${port}/stocks${loc.slice(SITE.length)}`
const get = (loc) => fetch(local(loc), { redirect: 'manual', headers: { accept: 'text/html' } })

try {
  console.log('the sitemap')
  const dating = async () => (await fetch(local(SITE + '/api/status/sitemap'))).json()
  check('before any build, the sitemap dating says so', (await dating()).built === false)
  const sitemap = await (await get(SITE + '/sitemap.xml')).text()
  const d = await dating()
  check('after a build: how many ticker pages it dated and how many it left undated, with no ticker or address', d.built === true && d.tickers >= 2 && d.undated === 0 && d.error === null && Number.isInteger(d.age_s) && !/0x|NVDA|TSLA/.test(JSON.stringify(d)), JSON.stringify(d))
  const urls = [...sitemap.matchAll(/<url><loc>([^<]*)<\/loc>(?:<lastmod>([^<]*)<\/lastmod>)?<\/url>/g)].map((m) => ({ loc: text(m[1]), lastmod: m[2] || null }))
  check('it lists pages', urls.length > MAIN_SECTIONS.length)
  check('no URL in it carries a query (no ?base= passport)', !sitemap.includes('?base=') && urls.every((u) => !u.loc.includes('?')), urls.filter((u) => u.loc.includes('?')).map((u) => u.loc).join(' '))
  check('the site\'s sections come first, in the header\'s order', urls.slice(0, MAIN_SECTIONS.length).map((u) => u.loc).join() === MAIN_SECTIONS.map((p) => SITE + p).join(), urls.slice(0, 8).map((u) => u.loc).join(' '))
  check('each section has a lastmod', urls.slice(0, MAIN_SECTIONS.length).every((u) => /^\d{4}-\d{2}-\d{2}$/.test(u.lastmod || '')) || !/^## \[\d+\.\d+\.\d+\] - /m.test(fs.readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')), JSON.stringify(urls.slice(0, 8)))
  check('the live sections carry the day the sitemap is built', ['/now', '/history', '/status'].every((p) => urls.find((u) => u.loc === SITE + p)?.lastmod === '2026-11-08'))
  check('no lastmod is after the day the sitemap is built (a date in the future teaches a search engine to ignore the field)', urls.every((u) => !u.lastmod || u.lastmod <= '2026-11-08'), urls.filter((u) => u.lastmod > '2026-11-08').map((u) => u.loc + '=' + u.lastmod).join(' '))
  check('the Impostor Report carries the day its newest look-alike was first seen', urls.find((u) => u.loc === SITE + '/impostors')?.lastmod === '2026-11-07')
  check('a ticker page carries the day its listing or look-alikes last changed, not the build day', urls.find((u) => u.loc === SITE + '/token/NVDA')?.lastmod === '2026-11-07', JSON.stringify(urls.filter((u) => u.loc.includes('/token/'))))
  check('the guides are listed, with the day each was checked', urls.some((u) => u.loc === SITE + '/guides/') && urls.filter((u) => u.loc.startsWith(SITE + '/guides/') && /^\d{4}-\d{2}-\d{2}$/.test(u.lastmod || '')).length >= 5)
  check('robots.txt names the sitemap', (await (await get(SITE + '/robots.txt')).text()).includes(`Sitemap: ${SITE}/sitemap.xml`))
  // T1 (SEO, 22.12): /scan was linked from every page's bar and missing from the sitemap. Every page the home's bar and
  // footer link to is in the sitemap, or named below with the reason it stays out: a new footer page cannot drop out.
  // Since 23.12 the home's footer is one row of links (nav.sf-row); the other pages keep the columns.
  const home = await (await get(SITE + '/')).text()
  const navHtml = [...home.matchAll(/<header class="site-bar[\s\S]*?<\/header>|<div class="sf-cols">[\s\S]*?<\/div>|<nav class="sf-row"[\s\S]*?<\/nav>/g)].map((m) => m[0]).join('\n')
  const OUT_OF_SITEMAP = new Map([
    // None yet: each entry is a path and why it is not a page for a search result.
  ])
  const listed = new Set(urls.map((u) => u.loc))
  const linked = [...new Set([...navHtml.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => text(m[1])))]
    .filter((h) => !/^(https?:|mailto:|#)/.test(h)).map((h) => new URL(h, SITE + '/'))
    .filter((u) => !u.search && !u.hash && !/\.(json|txt)$/.test(u.pathname) && !u.pathname.startsWith('/.well-known/'))
  check('the home links to its pages from the bar and the footer (the check below has something to check)', linked.length >= 10 && linked.some((u) => u.pathname === '/scan'), linked.map((u) => u.pathname).join(' '))
  const missing = linked.filter((u) => !listed.has(SITE + u.pathname) && !OUT_OF_SITEMAP.has(u.pathname)).map((u) => u.pathname)
  check('every page the bar and the footer link to is in the sitemap, or named with its reason to stay out', missing.length === 0, missing.join(' '))
  check('/scan is in the sitemap', listed.has(SITE + '/scan'))
  check('no machine path and no page that does not exist: no /terminal, /api/..., /mcp, /verify', urls.every((u) => !/^\/(terminal|mcp|verify)(\/|$)|^\/api\//.test(u.loc.slice(SITE.length))), urls.map((u) => u.loc).filter((l) => /terminal|\/mcp|\/verify|\/api\//.test(l)).join(' '))
  check('the docs are the key pages, not every file: no changelog, no legal page', urls.some((u) => u.loc === SITE + '/docs/reference/tools.md') && !urls.some((u) => /changelog|legal/.test(u.loc)))

  console.log('every page in the sitemap')
  const pages = []
  for (const u of urls) {
    const r = await get(u.loc)
    const h = await r.text()
    pages.push({
      loc: u.loc, status: r.status, html: h, xRobots: r.headers.get('x-robots-tag') || '',
      title: pick(h, /<title>([^<]*)<\/title>/), description: pick(h, /<meta name="description" content="([^"]*)">/),
      ogTitle: pick(h, /<meta property="og:title" content="([^"]*)">/), ogDescription: pick(h, /<meta property="og:description" content="([^"]*)">/),
      canonical: pick(h, /<link rel="canonical" href="([^"]*)">/),
    })
  }
  const bad = (f) => pages.filter((p) => !f(p)).map((p) => p.loc.slice(SITE.length) || '/').join(' ')
  check('answers 200', pages.every((p) => p.status === 200), bad((p) => p.status === 200))
  // Search work, 17.12: a page a search engine is told not to index has no place in the sitemap.
  check('none is noindex, by meta tag or by header', pages.every((p) => !/<meta name="robots" content="[^"]*noindex/.test(p.html) && !/noindex/.test(p.xRobots)), bad((p) => !/<meta name="robots" content="[^"]*noindex/.test(p.html) && !/noindex/.test(p.xRobots)))
  check('has a non-empty title and meta description', pages.every((p) => p.title?.trim() && p.description?.trim()), bad((p) => p.title?.trim() && p.description?.trim()))
  check('its title is unique in the sitemap', new Set(pages.map((p) => p.title)).size === pages.length, pages.map((p) => p.title).filter((t, i, a) => a.indexOf(t) !== i).join(' | '))
  check('its description is unique in the sitemap', new Set(pages.map((p) => p.description)).size === pages.length, pages.map((p) => p.description).filter((t, i, a) => a.indexOf(t) !== i).join(' | '))
  check('og:title and og:description say the same', pages.every((p) => p.ogTitle === p.title && p.ogDescription === p.description), bad((p) => p.ogTitle === p.title && p.ogDescription === p.description))
  check('its canonical link is its own sitemap URL, without a query', pages.every((p) => p.canonical === p.loc && !p.canonical.includes('?')), bad((p) => p.canonical === p.loc))
  // Public text never says "checker" (owner rule, 09.12): the whole served page, text and attributes, any case. Before
  // 25.12 only a section's title and description were read, and /stats carried the word in its labels for weeks.
  check('no page in the sitemap says "checker", anywhere in its HTML, in any case', pages.every((p) => !/checker/i.test(p.html)), pages.filter((p) => /checker/i.test(p.html)).map((p) => `${p.loc.slice(SITE.length) || '/'}: ${(p.html.match(/.{0,50}checker.{0,50}/i) || [''])[0]}`).join(' | '))

  console.log('the site\'s sections')
  const sections = pages.slice(0, MAIN_SECTIONS.length)
  check('each title says what the page gives, then the site: "What you find · Proof of Stock" (the home: the name first)', sections.every((p) => p.loc === SITE + '/' ? /^Proof of Stock: \S/.test(p.title) : /^[A-Z][^·]{12,} · Proof of Stock$/.test(p.title)), sections.map((p) => p.title).join(' | '))
  check('no section is titled by one bare word (History, Status)', sections.every((p) => !/^\w+ · /.test(p.title)))
  check('each description is 120 to 160 characters', sections.every((p) => p.description.length >= 120 && p.description.length <= 160), sections.map((p) => `${p.loc.slice(SITE.length) || '/'}=${p.description.length}`).join(' '))
  check('none says "checker" (positioning, 09.12)', sections.every((p) => !/checker/i.test(p.title + ' ' + p.description)))
  const graphOf = (h) => [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap((m) => { const o = JSON.parse(m[1]); return o['@graph'] || [o] })
  check('each names the site in JSON-LD: WebSite "Proof of Stock", also known as proofofstock, at the site\'s root', sections.every((p) => graphOf(p.html).some((n) => n['@type'] === 'WebSite' && n.name === 'Proof of Stock' && n.url === SITE + '/' && [].concat(n.alternateName).includes('proofofstock'))), bad((p) => graphOf(p.html).some((n) => n['@type'] === 'WebSite')))
  check('...and the organisation with its logo', sections.every((p) => graphOf(p.html).some((n) => n['@type'] === 'Organization' && n.name === 'Proof of Stock' && /^https:\/\//.test(n.logo?.url || ''))))
  const tabsOf = (p) => [...((p.html.match(/<nav class="site-tabs"[^>]*>([\s\S]*?)<\/nav>/) || [])[1] || '').matchAll(/<a class="site-tab" href="([^"]+)"/g)].map((m) => new URL(text(m[1]), p.loc).href)
  const want = TABS.map((t) => SITE + '/' + t.href).join()
  check('each carries the same header tabs, as plain links to the same pages', sections.every((p) => tabsOf(p).join() === want), sections.map((p) => `${p.loc.slice(SITE.length) || '/'}: ${tabsOf(p).join(',')}`).join(' | '))
  check('...and the logo links home', sections.every((p) => { const m = p.html.match(/<a class="site-brand" href="([^"]+)"/); return m && new URL(text(m[1]), p.loc).href === SITE + '/' }))

  // SEO T4 (22.12): each docs page in the sitemap says when it changed and where it sits, the same in its JSON-LD and on
  // the page. The day is the release's (its sitemap lastmod before any clamp), never the day the server started.
  console.log('the docs pages: date and trail')
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const relDay = (fs.readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8').match(new RegExp('^## \\[' + pkg.version.replace(/\./g, '\\.') + '\\] - (\\d{4}-\\d{2}-\\d{2})', 'm')) || [])[1] || null
  const docPages = pages.filter((p) => SITEMAP_DOCS.some((k) => docUrl(SITE, k) === p.loc))
  check('every key doc is among the pages checked', docPages.length === SITEMAP_DOCS.length, `${docPages.length}/${SITEMAP_DOCS.length}`)
  const facts = docPages.map((p) => {
    const g = graphOf(p.html)
    const art = g.find((n) => n['@type'] === 'TechArticle') || {}
    const bl = g.find((n) => n['@type'] === 'BreadcrumbList') || null
    const trail = (p.html.match(/<nav class="dx-crumbs" aria-label="Breadcrumb"><ol class="dx-trail">([\s\S]*?)<\/ol>/) || [])[1] || ''
    const shown = [...trail.matchAll(/<li(?: aria-current="page")?>(?:<a href="([^"]*)">)?([^<]*)/g)].map((m) => ({ name: text(m[2]), url: m[1] ? new URL(text(m[1]), p.loc).href : p.loc }))
    const time = (p.html.match(/<span class="dx-ver">[^<]*updated <time datetime="([^"]*)">/) || [])[1] || null
    return { p, art, bl, shown, time }
  })
  const where = (f) => facts.filter((x) => !f(x)).map((x) => x.p.loc.slice(SITE.length)).join(' ')
  // The day, as the sitemap's lastmod: the release day, never after the server's today (#709 review). The fixture's
  // clock (2026-11-08) is before any release of this repository, so here a CHANGELOG dated ahead of the server is the
  // case under test: the page must say the server's today, not the future day.
  const TODAY = '2026-11-08'
  const docDay = relDay && relDay > TODAY ? TODAY : relDay
  check('the case under test is a release dated after the server\'s today', !relDay || relDay > TODAY, relDay)
  const fDate = (x) => docDay ? x.art.dateModified === docDay && urls.find((u) => u.loc === x.p.loc)?.lastmod === docDay : !('dateModified' in x.art)
  check('its TechArticle carries dateModified: the release day, never after the server\'s today, the same as its sitemap lastmod (none when unreleased)', facts.every(fDate), where(fDate))
  check('...no later than today, and no datePublished made up', facts.every((x) => (!x.art.dateModified || x.art.dateModified <= new Date().toISOString().slice(0, 10)) && !('datePublished' in x.art)), where((x) => !('datePublished' in x.art)))
  const fTime = (x) => docDay ? x.time === docDay : x.time === null
  check('the page shows the same day, as a <time>', facts.every(fTime), where(fTime))
  // The words in the <time> are that day too, never the release day the CHANGELOG names ahead of it.
  const words = docDay ? new Date(docDay + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : null
  const fWords = (x) => !words || x.p.html.includes(`<time datetime="${docDay}">${words}</time>`)
  check('...and says it in words, the same day', facts.every(fWords), where(fWords))
  const fBl = (x) => x.bl && x.bl.itemListElement.length >= 3 && x.bl.itemListElement.every((e, i) => e['@type'] === 'ListItem' && e.position === i + 1 && e.name && /^https:\/\//.test(e.item))
  check('its JSON-LD carries a BreadcrumbList: the site, the docs, ..., the page', facts.every(fBl) && facts.every((x) => x.bl.itemListElement[0].item === SITE + '/' && x.bl.itemListElement[1].item === SITE + '/docs/' && x.bl.itemListElement.at(-1).item === x.p.loc), where(fBl))
  const fSame = (x) => x.bl && JSON.stringify(x.shown) === JSON.stringify(x.bl.itemListElement.map((e) => ({ name: e.name, url: e.item })))
  check('the trail on the page and the one in its JSON-LD are the same, name for name and link for link', facts.every(fSame), where(fSame))
  const docsHome = pages.find((p) => p.loc === SITE + '/docs/')?.html || ''
  const fCat = (x) => x.shown.length < 4 || (/\/docs\/#[a-z-]+$/.test(x.shown[2].url) && docsHome.includes(`<section class="cat" id="${x.shown[2].url.split('#')[1]}">`))
  check('the catalog step links to its own catalog on the docs home, which carries that id', facts.every(fCat) && facts.some((x) => x.shown.length === 4), where(fCat))
  // The docs home: two steps, the site and the docs, the same on the page and in its JSON-LD (#709 review).
  const homeBl = graphOf(docsHome).find((n) => n['@type'] === 'BreadcrumbList')
  const homeTrail = (docsHome.match(/<ol class="dx-trail">([\s\S]*?)<\/ol>/) || [])[1] || ''
  check('the docs home carries a two-step BreadcrumbList: the site, then the docs', homeBl && homeBl.itemListElement.length === 2 && homeBl.itemListElement[0].item === SITE + '/' && homeBl.itemListElement[1].item === SITE + '/docs/' && homeBl.itemListElement[1].name === 'Docs', JSON.stringify(homeBl))
  check('...and shows the same two steps, the docs as the page itself', /^<li><a href="[^"]*">Proof of Stock<\/a><\/li><li aria-current="page">Docs<\/li>$/.test(homeTrail), homeTrail)
  // /terms and /security sit at the site's root: their trail is the site and the page, never a step into /docs/.
  for (const [path, name] of [['/terms', 'Terms'], ['/security', 'Security']]) {
    const p = pages.find((x) => x.loc === SITE + path)
    if (!p) { check(`${path} is in the sitemap`, false); continue }
    const bl = graphOf(p.html).find((n) => n['@type'] === 'BreadcrumbList')
    const trail = (p.html.match(/<ol class="dx-trail">([\s\S]*?)<\/ol>/) || [])[1] || ''
    check(`${path} has its own trail: Proof of Stock, then ${name}, with no step into the docs`, trail === `<li><a href="./">Proof of Stock</a></li><li aria-current="page">${name}</li>`, trail)
    check(`...and the same two steps in its BreadcrumbList`, bl && JSON.stringify(bl.itemListElement.map((e) => [e.position, e.name, e.item])) === JSON.stringify([[1, 'Proof of Stock', SITE + '/'], [2, name, SITE + path]]), JSON.stringify(bl))
    check(`...and dateModified the same day as the docs`, graphOf(p.html).find((n) => n['@type'] === 'TechArticle')?.dateModified === (docDay || undefined))
  }
  // The docs day is judged on every request, as the sitemap's lastmod is: once the server's clock passes the release
  // day, a page built before with the clamped day says the release day, without a restart.
  if (relDay) {
    clock = Date.parse(relDay + 'T12:00:00Z') + 86400e3
    const after = async (path) => (await fetch(`http://127.0.0.1:${port}/stocks${path}`, { headers: { accept: 'text/html' } })).text()
    const doc = facts[0] ? await after(facts[0].p.loc.slice(SITE.length)) : ''
    const terms = await after('/terms')
    const dayOf = (h) => graphOf(h).find((n) => n['@type'] === 'TechArticle')?.dateModified
    check('after the release day, a docs page already built says the release day, in its JSON-LD and its <time>', dayOf(doc) === relDay && doc.includes(`<time datetime="${relDay}">`), dayOf(doc))
    check('...and /terms the same', dayOf(terms) === relDay, dayOf(terms))
    clock = NOW
  }
} finally {
  await app.stop?.()
  fs.rmSync(root, { recursive: true, force: true })
}

console.log('the sitemap date is never worked out on a ticker page')
{
  // Outside review, 18.12: dating a share for the sitemap reads every list and the delistings; a ticker page that did it
  // too would turn an SEO side-call's throw into a 500 on the product's main page. Only the sitemap build dates.
  const src = fs.readFileSync(new URL('./stocks-web.mjs', import.meta.url), 'utf8')
  const start = src.indexOf('function tokenPageOf (T)')
  const body = start < 0 ? '' : src.slice(start, src.indexOf('\n  }\n', start))
  check('tokenPageOf never calls the sitemap dating', body.length > 0 && !/tokenChangedDay|tokenDates|tokenFactsOf/.test(body), body.slice(0, 80))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
process.exit(0)
