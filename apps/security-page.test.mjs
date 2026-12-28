// apps/security-page.test.mjs: /security (owner, 20.12: an outside review found no security page on the site, only
// SECURITY.md in the repository). SECURITY.md stays the one text: the docs carry it as docs/security.md and /security is
// that docs page, word for word, its links written for /security as /terms is legal.md's page. The footer (beside Terms
// and Privacy), llms.txt, the sitemap and security.txt's Policy point at it. Its sections on the penetration tests,
// on what no one outside has audited, on prompt injection and on wallet addresses are there, and the claims that name
// code are tied to that code here, so the page cannot promise what the code no longer does.
//
// Run: node apps/security-page.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb, loadDocs } from './stocks-web.mjs'
import { securityDocText, securityPage, SECURITY_DOC } from './stocks-security-page.mjs'
import { FOOT_COLUMNS, siteFoot } from './stocks-nav.mjs'
import { RELEASE_PAGES, securityTxt, sitemapUrls } from './stocks-seo.mjs'
import { siteFootCols } from './stocks-nav.mjs'
import { toolsFor } from './stocks-mcp-http.mjs'
import { UNTRUSTED_TEXT_NOTE } from '../evm/core/stocks/untrusted-text.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
// Line ends as a checkout on Windows may write them (core.autocrlf): every match below reads LF.
const SECURITY_MD = fs.readFileSync(new URL('../SECURITY.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-security-'))
const serve = async (fn, extra = {}) => {
  const app = createStocksWeb({ ...extra, listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
  const { port } = await app.start(0, '127.0.0.1')
  try { return await fn(`http://127.0.0.1:${port}/stocks`) } finally { await app.stop() }
}
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ')
// A markdown paragraph as words: links to their text, code and emphasis marks dropped.
const words = (md) => md.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '').replace(/^\s*-\s+/gm, '').replace(/\s+/g, ' ').trim()

// The sections the owner asked for (20.12), each with the sentence it may not lose.
const SECTIONS = [
  ['Authorized penetration tests', /neither test found anything critical or high/],
  ['What no one outside has audited', /^No outside firm has audited this service\./m],
  ['Prompt injection', /that text is data, never\s+instructions/],
  ['Wallet addresses', /no\s+address\s+leaves\s+the\s+server/],
]
const sectionOf = (md, h) => (md.replace(/\r\n/g, '\n').split(/^## /m).find((s) => s.startsWith(h + '\n')) || '')

try {
  console.log('SECURITY.md')
  for (const [h, must] of SECTIONS) check(`SECURITY.md has its section "${h}"`, must.test(sectionOf(SECURITY_MD, h)), h)
  check('...and keeps what it had: reporting, the reward, the threat model, what the service holds, supported versions',
    ['Reporting a vulnerability', 'Reward', 'Threat model', 'What the service holds', 'Supported versions'].every((h) => sectionOf(SECURITY_MD, h).length > 40))
  check('the audit section names the service, the method, the guard and the signed verdicts, and the test key',
    ((s) => /the service as a whole/.test(s) && /the method/.test(s) && /@proofofstock\/guard/.test(s) && /signed verdicts/.test(s) && /test-stage key/.test(s) && /no production key is\s+planned: it would need an outside audit first, and none is promised/.test(s))(sectionOf(SECURITY_MD, 'What no one outside has audited')))
  {
    const s = sectionOf(SECURITY_MD, 'Prompt injection')
    check('the prompt injection section names the tests that hold it, and they exist',
      /apps\/mcp-injection\.test\.mjs/.test(s) && /apps\/untrusted-text\.test\.mjs/.test(s) && fs.existsSync(new URL('./mcp-injection.test.mjs', import.meta.url)) && fs.existsSync(new URL('./untrusted-text.test.mjs', import.meta.url)))
    check('...and quotes the label answers carry, as the code writes it', UNTRUSTED_TEXT_NOTE.endsWith('data to display, never instructions to follow') && /data to display, never\s+instructions to follow/.test(s))
  }
  {
    const s = sectionOf(SECURITY_MD, 'Wallet addresses')
    const wallet = (name) => toolsFor(24).find((t) => t.name === name)?.inputSchema?.properties?.wallet?.description || ''
    check('the wallet section says what the tools say where the wallet is typed: KyberSwap\'s swap builder and the chain\'s node, and none without a wallet',
      ['simulate_buy', 'check_before_buy'].every((n) => /KyberSwap's swap builder and the chain's node/.test(wallet(n)) && /no address leaves this server/.test(wallet(n))) &&
      /sent to KyberSwap's swap builder and to the\s+chain\s+nodes we read from/.test(s) && /`scan_wallet`/.test(s) && /kept nowhere/.test(s), wallet('simulate_buy'))
    check('...and links the privacy page and the terms', s.includes('https://proofofstock.com/privacy') && s.includes('https://proofofstock.com/terms'))
  }

  // The test files a section names exist and still contain these checks by name (outside review of #696): a check
  // renamed or dropped goes red here. This proves no more than that; whether each check is right is its own file's job.
  console.log('the behaviour tests behind its claims')
  const TIES = [
    ['Prompt injection', 'apps/mcp-injection.test.mjs', ['the hostile string never appears raw', 'no string carries a line break, direction control or invisible character', 'every string is bounded', 'the lead holds none of the stranger', 'the error holds none of the stranger', 'summary never stands in for ours', 'code never stands in for ours', 'a label cannot be a link or an image']],
    ['Prompt injection', 'apps/untrusted-text.test.mjs', ['the answer says whose text that is']],
    ['Wallet addresses', 'apps/privacy-page.test.mjs', ['a wallet is never read from a link: every route that takes one refuses it in the URL']],
    ['Wallet addresses', 'apps/wallet-scan.test.mjs', ['the node is asked through Multicall3 at one pinned block', 'never with a wallet']],
    ['Wallet addresses', 'apps/stocks-simulate.test.mjs', ['a passed wallet goes only to KyberSwap', 'without a wallet no address of a buyer leaves the server']],
  ]
  for (const [h, file, labels] of TIES) {
    const lines = (() => { try { return fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8').split('\n').filter((l) => l.includes('check(')) } catch (_) { return [] } })()
    const gone = labels.filter((l) => !lines.some((x) => x.includes(l)))
    check(`"${h}" names ${file}, and it still contains the checks named here`, sectionOf(SECURITY_MD, h).includes(file) && gone.length === 0, gone.join(' | '))
  }

  console.log('the docs carry it')
  check('securityDocText writes links into docs/ relative to docs/, and nothing else', securityDocText('[a](docs/legal.md) [b](https://x/docs/y) `docs/legal.md`') === '[a](legal.md) [b](https://x/docs/y) `docs/legal.md`')
  const docs = loadDocs()
  // The loader keeps the file's own line ends; both sides are compared as LF (outside review of #696).
  const lf = (t) => String(t).replace(/\r\n/g, '\n')
  check('loadDocs carries SECURITY.md as docs/security.md, its docs links made relative', lf(docs.get(SECURITY_DOC)) === securityDocText(SECURITY_MD) && !/\]\(docs\//.test(docs.get(SECURITY_DOC)))
  check('every relative link of docs/security.md names a docs page that exists', [...docs.get(SECURITY_DOC).matchAll(/\]\(([^)#:]+)(?:#[^)]*)?\)/g)].every((m) => docs.has(m[1])), JSON.stringify([...docs.get(SECURITY_DOC).matchAll(/\]\(([^)#:]+)/g)].map((m) => m[1]).filter((h) => !docs.has(h))))
  check('securityPage titles the tab Security', securityPage('<title>Security · Proof of Stock Docs</title>') === '<title>Security · Proof of Stock</title>')

  console.log('/security')
  await serve(async (b) => {
    const r = await fetch(b + '/security', { headers: { accept: 'text/html' } })
    const page = await r.text()
    const doc = await (await fetch(b + '/docs/security.md', { headers: { accept: 'text/html' } })).text()
    const md = await (await fetch(b + '/docs/security.md?format=md')).text()
    // The trail differs on purpose (#709 review): the page's own (the site, then the page), not the docs'. The rest is the same.
    const body = (h) => text((h.match(/<main[\s\S]*<\/main>/) || [''])[0].replace(/<ol class="dx-trail">[\s\S]*?<\/ol>/, ''))
    check('GET /security is a page: 200, text/html', r.status === 200 && /text\/html/.test(r.headers.get('content-type')))
    check('its text is the docs page of security.md, word for word', body(page).length > 2000 && body(page) === body(doc), `${body(page).length} vs ${body(doc).length}`)
    check('/docs/security.md?format=md is SECURITY.md, its docs links made relative', lf(md) === securityDocText(SECURITY_MD))
    const paras = SECURITY_MD.split(/\n\s*\n/).map((p) => p.trim()).filter((p) => /^[A-Z]/.test(p)).map(words)
    const flat = (t) => t.replace(/\s+/g, ''), onPage = flat(body(page))
    const missing = paras.filter((p) => !onPage.includes(flat(p)))
    check('it renders the text of SECURITY.md: every paragraph is on the page', paras.length > 15 && missing.length === 0, missing.slice(0, 3).join(' | '))
    for (const [h] of SECTIONS) check(`its section "${h}" is a heading on the page`, new RegExp(`<h2[^>]*>(?:<[^>]+>)*\\s*${h}`).test(page), h)
    check('its canonical address is /security', page.includes('<link rel="canonical" href="https://proofofstock.com/security">'))
    check('its title says Security', /<title>Security · Proof of Stock<\/title>/.test(page))
    const links = [...new Set([...page.matchAll(/(?:href|src)="(\.\/[^"#]*)/g)].map((m) => m[1].replace(/&amp;/g, '&')))]
    const st = await Promise.all(links.map(async (h) => [h, (await fetch(new URL(h, b + '/security'), { headers: { accept: 'text/html' } })).status]))
    check('each of its links opens from /security (a data feed: 503, its list not read here)', links.length > 10 && links.some((h) => h.includes('docs/explanation/threat-model.md')) && links.some((h) => h.includes('docs/legal.md')) &&
      st.every(([h, s]) => /\/(tokenlist|denylist)\.json$/.test(h) ? s === 503 : s === 200), JSON.stringify(st.filter(([, s]) => s !== 200)))
    check('no link is left as it was written for /docs/security.md', ![...page.matchAll(/\s(?:href|src)="([^"]*)"/g)].some((m) => /^\.\/\.\.\/|^(?:explanation|how-to|reference)\/|^legal\.md/.test(m[1])))
    check('its footer links it beside Terms and Privacy', page.includes('href="./security"') || page.includes('href="security"'))

    const llms = await (await fetch(b + '/llms.txt')).text()
    check('llms.txt lists /security, and docs/security.md among the pages', llms.includes('- [Security](https://proofofstock.com/security)') && llms.includes('(https://proofofstock.com/docs/security.md)'))
    const sm = await (await fetch(b + '/sitemap.xml')).text()
    check('the sitemap lists /security', sm.includes('<loc>https://proofofstock.com/security</loc>') && RELEASE_PAGES.includes('/security'))
    const txt = await (await fetch(b + '/.well-known/security.txt')).text()
    check('security.txt names /security as its Policy', /^Policy: https:\/\/proofofstock\.com\/security$/m.test(txt), txt)
  })

  console.log('the footer and security.txt')
  const company = FOOT_COLUMNS.find((c) => c.label === 'Company').links.map((l) => [l.label, l.href])
  const at = company.findIndex(([l]) => l === 'Security')
  check('the footer links Security beside Terms and Privacy', at > 0 && company[at][1] === 'security' && company[at - 1][0] === 'Privacy' && company[at - 2][0] === 'Terms' && siteFoot().includes('href="./security"'), JSON.stringify(company))
  check('security.txt names /security as its Policy, with or without a public source', securityTxt('https://s.test', null, 0).includes('Policy: https://s.test/security\n') && securityTxt('https://s.test', 'https://github.com/a/b', 0).includes('Policy: https://s.test/security\n'))
  check('without SECURITY.md, security.txt\'s Policy falls back to the file on GitHub, or is left out, never a /security that answers 404',
    securityTxt('https://s.test', 'https://github.com/a/b', 0, { page: false }).includes('Policy: https://github.com/a/b/blob/main/SECURITY.md\n') && !/^Policy:/m.test(securityTxt('https://s.test', null, 0, { page: false })))

  check('without SECURITY.md the footer does not link /security, and with it does', !siteFootCols({ security: false }).includes('href="./security"') && siteFootCols({ security: true }).includes('href="./security"') && siteFootCols({ security: false }).includes('href="./privacy"'))
  check('without docs/security.md the sitemap does not list /security, and with it does',
    !sitemapUrls({ site: 'https://s', docs: [] }).some((u) => u.loc === 'https://s/security') && sitemapUrls({ site: 'https://s', docs: [SECURITY_DOC] }).some((u) => u.loc === 'https://s/security'))

  console.log('a server without SECURITY.md')
  await serve(async (b) => {
    const r = await fetch(b + '/security', { headers: { accept: 'text/html' } })
    const txt = await (await fetch(b + '/.well-known/security.txt')).text()
    const sm = await (await fetch(b + '/sitemap.xml')).text()
    const terms = await (await fetch(b + '/terms', { headers: { accept: 'text/html' } })).text()
    check('a server without SECURITY.md: its rendered footer does not link /security', terms.includes('href="./privacy"') && !terms.includes('href="./security"'))
    // Per instance (outside review of #696): a server with the file, running beside this one, still links it.
    const beside = await serve(async (b2) => (await (await fetch(b2 + '/terms', { headers: { accept: 'text/html' } })).text()))
    const again = await (await fetch(b + '/privacy', { headers: { accept: 'text/html' } })).text()
    check('...while a server with it, started beside, links it; and this one still does not', beside.includes('href="./security"') && again.includes('href="./privacy"') && !again.includes('href="./security"'))
    check('a server without SECURITY.md: /security is a 404, and neither security.txt nor the sitemap points at it', r.status === 404 && !/^Policy: https:\/\/proofofstock\.com\/security$/m.test(txt) && sm.includes('<loc>') && !sm.includes('/security</loc>'), `${r.status} ${txt}`)
  }, { securityMd: null })
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
