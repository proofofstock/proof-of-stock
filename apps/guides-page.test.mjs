// apps/guides-page.test.mjs: the guides (/guides/, apps/stocks-guides.mjs) have the shape an answer engine quotes and a
// search engine reads (search work, 17.12): a direct answer first, a "Checked on" date, the issuers' own sources, a FAQ
// that is the same in the page and in its FAQPage JSON-LD, an Article or a HowTo node, the disclaimer, no advice and
// never "checker"; served at their own canonical URL, linked from the docs home, the footer and llms.txt.
//
// All fixtures are synthetic. Run: node apps/guides-page.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { GUIDES, guidePage, guidesIndexPage, guideSitemapEntries, inline, GUIDE_DISCLAIMER } from './stocks-guides.mjs'
import { guideJsonLd, plainText } from './stocks-seo.mjs'
import { FOOT_COLUMNS } from './stocks-nav.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const SITE = 'https://proofofstock.com'
const UNESCAPE = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': '\'' }
const text = (s) => String(s).replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot|#39);/g, (m, e) => UNESCAPE[e])
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
/** The three guides the owner approved on 23.12 with two questions each; every other guide keeps three at least. */
const APPROVED_2312 = ['tokenized-stocks-glossary', 'why-an-agent-checks-before-a-trade', 'who-needs-a-pre-trade-check']
const ADVICE = /\b(profit\w*|bargain\w*|cheap\w*|opportunit\w*|arbitrage\w*|undervalued|overvalued|recommend(?!ation of any)\w*|upside|you should buy|safe to buy)\b/i
const assets = { css: 'style.css?v=1', docsCss: 'docs.css?v=1' }

console.log('every guide')
{
  // Nine since 23.12: the owner approved the glossary, why an agent checks and who needs a check beside the six.
  check('four to nine guides, each slug unique and URL-safe', GUIDES.length >= 4 && GUIDES.length <= 9 && new Set(GUIDES.map((g) => g.slug)).size === GUIDES.length && GUIDES.every((g) => /^[a-z0-9-]+$/.test(g.slug)))
  for (const g of GUIDES) {
    const html = guidePage({ guide: g, assets })
    const first = (html.match(/<h1>[\s\S]*?<\/h1>\s*<p class="tk-answer">([\s\S]*?)<\/p>/) || [])[1] || ''
    const words = text(first).split(/\s+/).length
    check(`${g.slug}: the first paragraph after the title is the direct answer, one to three sentences`, first && words >= 20 && words <= 90 && (text(first).match(/[.?!](\s|$)/g) || []).length <= 4, `${words} words`)
    check(`${g.slug}: a "Checked on" line with its date`, html.includes(`Checked on <time datetime="${g.checked}">`) && /^\d{4}-\d{2}-\d{2}$/.test(g.checked))
    check(`${g.slug}: primary sources, each an https link to the issuer's or regulator's own site`, g.sources.length >= 2 && g.sources.every((s) => /^https:\/\/(api\.coinbase\.com|docs\.base\.org|docs\.robinhood\.com|docs\.ondo\.finance|docs\.xstocks\.fi|xstocks\.fi|docs\.dinari\.com|github\.com\/dinaricrypto|www\.sec\.gov)(\/|$)/.test(s.url)), g.sources.map((s) => s.url).join(' '))
    // Three to five; two only for the three guides of 23.12, which carry the two questions the owner approved.
    const faqMin = APPROVED_2312.includes(g.slug) ? 2 : 3
    check(`${g.slug}: ${faqMin === 2 ? 'two' : 'three'} to five questions, each on the page in the same words`, g.faq.length >= faqMin && g.faq.length <= 5 && g.faq.every((f) => html.includes(`<h3>${esc(f.q)}</h3>`) && html.includes(`<p>${esc(f.a)}</p>`)))
    const ld = guideJsonLd({ site: SITE, url: `${SITE}/guides/${g.slug}`, guide: g, logo: SITE + '/logo.png' })
    const parsed = JSON.parse(JSON.stringify(ld))
    const node = (t) => parsed['@graph'].find((n) => n['@type'] === t)
    // Outside review, 18.12: JSON-LD text is what the page reads, never markdown or a relative href.
    const ldText = JSON.stringify([node('FAQPage'), node('HowTo')].filter(Boolean))
    check(`${g.slug}: no markdown link or code mark in its JSON-LD text`, !/\]\(|`/.test(ldText), (ldText.match(/.{0,40}(\]\(|`).{0,40}/) || [])[0])
    const faq = node('FAQPage')
    check(`${g.slug}: JSON-LD has a FAQPage of the same questions and answers`, faq && faq.mainEntity.length === g.faq.length && faq.mainEntity.every((q, i) => q['@type'] === 'Question' && q.name === plainText(g.faq[i].q) && q.acceptedAnswer['@type'] === 'Answer' && q.acceptedAnswer.text === plainText(g.faq[i].a)))
    const main = node(g.type)
    check(`${g.slug}: JSON-LD has its ${g.type} node, dated the day it was checked`, ['Article', 'HowTo'].includes(g.type) && main && main.dateModified === g.checked && (g.type !== 'HowTo' || (main.step.length === g.steps.length && main.step.every((s, i) => s['@type'] === 'HowToStep' && s.name === plainText(g.steps[i].name) && s.text === plainText(g.steps[i].text)))))
    const ids = new Set(parsed['@graph'].map((n) => n['@id']))
    const refs = (JSON.stringify(parsed).match(/\{"@id":"[^"]+"\}/g) || []).map((r) => JSON.parse(r)['@id'])
    check(`${g.slug}: every @id reference resolves inside the graph`, refs.length > 0 && refs.every((r) => ids.has(r)), refs.filter((r) => !ids.has(r)).join(' '))
    check(`${g.slug}: the disclaimer, no advice, never "checker"`, html.includes(esc(GUIDE_DISCLAIMER)) && !ADVICE.test(text(html)) && !/checker/i.test(html), (text(html).match(ADVICE) || [])[0])
    check(`${g.slug}: no live number: no price, percentage or contract address`, !/\$\d|\d+(\.\d+)?%|0x[0-9a-f]{40}/i.test(text(html)))
    check(`${g.slug}: a title that says what it answers, then the site, and a 120-160 character description`, / · Proof of Stock$/.test(g.title) && g.description.length >= 120 && g.description.length <= 160, `${g.description.length}`)
    check(`${g.slug}: readable with no script: no script but the beacon, no inline style or handler`, !/<script(?![^>]*src=)|<style|\sstyle=|\son[a-z]+=/.test(html))
  }
  // Owner, 17.12: the question asked is "was this token issued with the issuer's permission?". A guide that says
  // "authorized" says what it means: on the issuer's own published list.
  check('every guide that says "authorized" says it means on the issuer\'s own published list', GUIDES.every((g) => !/authorized/i.test(g.answer) || /own published list/.test(g.answer)), GUIDES.filter((g) => /authorized/i.test(g.answer) && !/own published list/.test(g.answer)).map((g) => g.slug).join(' '))
  const auth = GUIDES.find((g) => g.slug === 'tokenized-stocks-authorized-by-issuer')
  const authHtml = auth ? guidePage({ guide: auth, assets }) : ''
  check('the guide "Which tokenized stocks are authorized by their issuer?" links the Impostor Report as the list of tokens not authorized', auth && auth.h1 === 'Which tokenized stocks are authorized by their issuer?' && /<p class="tk-answer">[^<]*(<(?!\/p>)[^<]*)*<a href="\.\.\/impostors">/.test(authHtml) && /not authorized by the issuer/.test(text(authHtml)))
  check('the sitemap entries: the index with the newest check, then each guide with its own', JSON.stringify(guideSitemapEntries().map((e) => e.path)) === JSON.stringify(['/guides/', ...GUIDES.map((g) => `/guides/${g.slug}`)]) && guideSitemapEntries()[0].lastmod === GUIDES.map((g) => g.checked).sort().pop())
  check('inline marks: our links are made relative, https opens apart, anything else stays text, and the text is escaped', inline('[a](/token/NVDA) [b](https://x.example/p) [c](javascript:alert(1)) <i> `x`') === '<a href="../token/NVDA">a</a> <a href="https://x.example/p" rel="noopener">b</a> [c](javascript:alert(1)) &lt;i&gt; <code>x</code>')
  // The documentation has no list of contracts; the products page does (site review, 27.12). Where a guide sends a reader for
  // the xStocks list, it names that page; the documentation stays a source for what it says.
  const pages = GUIDES.map((g) => guidePage({ guide: g, assets })).join('')
  check('where a guide sends a reader to the xStocks contracts, it is the products page, never the documentation', pages.includes('<a href="https://xstocks.fi/products" rel="noopener">xStocks products</a>, under Contracts') && pages.includes('<a href="https://xstocks.fi/products" rel="noopener">its products page</a>, under Contracts') && !/>(xStocks docs|its documentation)<\/a>[^<]{0,40}Proof of Stock does not read it|>xStocks docs<\/a>/.test(pages))
  const index = guidesIndexPage({ assets })
  check('the index links every guide', GUIDES.every((g) => index.includes(`<a href="${g.slug}">`)))
}

console.log('served')
{
  const NOW = Date.parse('2026-12-17T12:00:00Z')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'guides-'))
  for (const c of ['base', 'rh']) { fs.mkdirSync(path.join(root, c, 'stock-peg'), { recursive: true }); fs.writeFileSync(path.join(root, c, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-17T10:00:00Z', chain: c === 'rh' ? 'robinhood' : 'base', items: [] })) }
  const fetchImpl = async (url) => {
    const u = String(url), ok = (body) => ({ ok: true, status: 200, json: async () => body })
    if (u.startsWith(COINBASE_URL)) return ok({ tokens: [] })
    if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [] })
    if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
    return { ok: false, status: 404, json: async () => ({}) }
  }
  const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: path.join(root, 'base'), robinhood: path.join(root, 'rh') }, fetchImpl, now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false } })
  const { port } = await app.start(0, '127.0.0.1')
  const get = (p) => fetch(`http://127.0.0.1:${port}/stocks${p}`, { redirect: 'manual', headers: { accept: 'text/html' } })
  try {
    for (const g of GUIDES) {
      const r = await get(`/guides/${g.slug}`)
      const h = await r.text()
      const lds = [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => { try { return JSON.parse(m[1]) } catch (_) { return null } })
      check(`/guides/${g.slug} answers 200 with its canonical URL and one JSON-LD block that parses`, r.status === 200 && h.includes(`<link rel="canonical" href="${SITE}/guides/${g.slug}">`) && lds.length === 1 && lds[0] && lds[0]['@graph'].some((n) => n['@type'] === 'FAQPage'))
    }
    const idx = await get('/guides/')
    check('/guides/ answers 200, /guides moves there, an unknown guide is a 404', idx.status === 200 && (await get('/guides')).status === 301 && (await get('/guides/nope')).status === 404)
    const llms = await (await get('/llms.txt')).text()
    check('llms.txt lists every guide by its URL', GUIDES.every((g) => llms.includes(`(${SITE}/guides/${g.slug})`)))
  } finally {
    await app.stop?.()
    fs.rmSync(root, { recursive: true, force: true })
  }
}

console.log('linked')
{
  const readme = fs.readFileSync(new URL('../docs/README.md', import.meta.url), 'utf8')
  check('the docs home links the guides', readme.includes('(https://proofofstock.com/guides/)'))
  check('the footer links the guides under Community, without a new tab in the bar', FOOT_COLUMNS.find((c) => c.label === 'Community').links.some((l) => l.href === 'guides/'))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
process.exit(0)
