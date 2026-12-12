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
import { MAIN_SECTIONS } from './stocks-seo.mjs'
import { TABS } from './stocks-nav.mjs'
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
const UNESCAPE = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': '\'' }
const text = (s) => s == null ? null : String(s).replace(/&(amp|lt|gt|quot|#39);/g, (m, e) => UNESCAPE[e])
const pick = (h, re) => { const m = h.match(re); return m ? text(m[1]) : null }

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-structure-'))
const baseRoot = path.join(root, 'base'), rhRoot = path.join(root, 'rh')
for (const r of [baseRoot, rhRoot]) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
fs.writeFileSync(path.join(baseRoot, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-11-08T12:00:00Z', chain: 'base', items: [] }))
fs.writeFileSync(path.join(rhRoot, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-11-08T12:00:00Z', chain: 'robinhood', items: [] }))
const fetchImpl = async (url) => {
  const u = String(url)
  const ok = (body) => ({ ok: true, status: 200, json: async () => body })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-11-08T12:00:00Z', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla  Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}
const app = createStocksWeb({ listLocks: false, roots: { base: baseRoot, robinhood: rhRoot }, fetchImpl, now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false } })
const { port } = await app.start(0, '127.0.0.1')
const local = (loc) => `http://127.0.0.1:${port}/stocks${loc.slice(SITE.length)}`
const get = (loc) => fetch(local(loc), { redirect: 'manual', headers: { accept: 'text/html' } })

try {
  console.log('the sitemap')
  const sitemap = await (await get(SITE + '/sitemap.xml')).text()
  const urls = [...sitemap.matchAll(/<url><loc>([^<]*)<\/loc>(?:<lastmod>([^<]*)<\/lastmod>)?<\/url>/g)].map((m) => ({ loc: text(m[1]), lastmod: m[2] || null }))
  check('it lists pages', urls.length > MAIN_SECTIONS.length)
  check('no URL in it carries a query (no ?base= passport)', !sitemap.includes('?base=') && urls.every((u) => !u.loc.includes('?')), urls.filter((u) => u.loc.includes('?')).map((u) => u.loc).join(' '))
  check('the site\'s sections come first, in the header\'s order', urls.slice(0, MAIN_SECTIONS.length).map((u) => u.loc).join() === MAIN_SECTIONS.map((p) => SITE + p).join(), urls.slice(0, 8).map((u) => u.loc).join(' '))
  check('each section has a lastmod', urls.slice(0, MAIN_SECTIONS.length).every((u) => /^\d{4}-\d{2}-\d{2}$/.test(u.lastmod || '')) || !/^## \[\d+\.\d+\.\d+\] - /m.test(fs.readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')), JSON.stringify(urls.slice(0, 8)))
  check('the live sections carry the day the sitemap is built', ['/now', '/impostors', '/history', '/status'].every((p) => urls.find((u) => u.loc === SITE + p)?.lastmod === '2026-11-08'))
  check('the docs are the key pages, not every file: no changelog, no legal page', urls.some((u) => u.loc === SITE + '/docs/reference/tools.md') && !urls.some((u) => /changelog|legal/.test(u.loc)))

  console.log('every page in the sitemap')
  const pages = []
  for (const u of urls) {
    const r = await get(u.loc)
    const h = await r.text()
    pages.push({
      loc: u.loc, status: r.status, html: h,
      title: pick(h, /<title>([^<]*)<\/title>/), description: pick(h, /<meta name="description" content="([^"]*)">/),
      ogTitle: pick(h, /<meta property="og:title" content="([^"]*)">/), ogDescription: pick(h, /<meta property="og:description" content="([^"]*)">/),
      canonical: pick(h, /<link rel="canonical" href="([^"]*)">/),
    })
  }
  const bad = (f) => pages.filter((p) => !f(p)).map((p) => p.loc.slice(SITE.length) || '/').join(' ')
  check('answers 200', pages.every((p) => p.status === 200), bad((p) => p.status === 200))
  check('has a non-empty title and meta description', pages.every((p) => p.title?.trim() && p.description?.trim()), bad((p) => p.title?.trim() && p.description?.trim()))
  check('its title is unique in the sitemap', new Set(pages.map((p) => p.title)).size === pages.length, pages.map((p) => p.title).filter((t, i, a) => a.indexOf(t) !== i).join(' | '))
  check('its description is unique in the sitemap', new Set(pages.map((p) => p.description)).size === pages.length, pages.map((p) => p.description).filter((t, i, a) => a.indexOf(t) !== i).join(' | '))
  check('og:title and og:description say the same', pages.every((p) => p.ogTitle === p.title && p.ogDescription === p.description), bad((p) => p.ogTitle === p.title && p.ogDescription === p.description))
  check('its canonical link is its own sitemap URL, without a query', pages.every((p) => p.canonical === p.loc && !p.canonical.includes('?')), bad((p) => p.canonical === p.loc))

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
} finally {
  await app.stop?.()
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
process.exit(0)
