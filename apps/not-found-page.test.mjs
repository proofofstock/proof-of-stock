// apps/not-found-page.test.mjs: an address with no page (SEO T3, 22.12, apps/stocks-404-page.mjs).
//   - a browser (Accept prefers text/html) gets a page: 404, a <title> and an <h1>, noindex, no-store, the site's CSP,
//     no inline style or script, links to the main pages that work from the path's own depth, and a contact line;
//   - a program (no Accept, */*, JSON first) gets the same JSON as before, byte for byte;
//   - /api/..., /mcp, /verify and dot-paths answer JSON whatever the Accept;
//   - a docs page or a guide that does not exist gets the page too, and its JSON keeps the link to the index.
//
// All fixtures here are synthetic. Run: node apps/not-found-page.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { prefersHtml, machinePath, rootFrom, notFoundHtml, NOT_FOUND_LINKS } from './stocks-404-page.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const BROWSER = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8'

console.log('the rules')
check('a browser\'s Accept prefers a page', prefersHtml(BROWSER) && prefersHtml('text/html'))
check('no Accept, */* or JSON first is a program', !prefersHtml(undefined) && !prefersHtml('') && !prefersHtml('*/*') && !prefersHtml('application/json') && !prefersHtml('application/json, text/html;q=0.5'))
check('text/html and application/json at the same weight is a program: JSON, pinned', !prefersHtml('text/html, application/json') && !prefersHtml('application/json, text/html') && !prefersHtml('text/html;q=0.9, application/json;q=0.9'))
check('text/html at weight zero is refused, not preferred', !prefersHtml('text/html;q=0') && !prefersHtml('text/html;q=0, */*'))
check('a weight written with spaces ("q =0.5", "q = 0") is read as one', !prefersHtml('text/html; q =0.5, application/json; q = 0.9') && prefersHtml('text/html; q = 0.9, application/json; q =0.5') && !prefersHtml('text/html; q = 0'))
check('the API, the MCP server and /verify in any case are machine paths', ['/API', '/Api/', '/Api/find', '/MCP', '/Mcp/x', '/VERIFY', '/Verify/x'].every(machinePath) && !['/APIX', '/Verifyx'].some(machinePath))
check('the API, the MCP server, /verify and dot-paths are machine paths', ['/api', '/api/find', '/mcp', '/mcp/x', '/verify', '/.env', '/a/.git/config'].every(machinePath))
check('a page path is not', !['/nope', '/scan/x', '/docs/nope.md', '/apix', '/verifyx', '/mcpx'].some(machinePath))
check('the root is seen from the path\'s own depth', rootFrom('/nope') === './' && rootFrom('/a/b') === '../' && rootFrom('/a/b/') === '../../' && rootFrom('/docs/how-to/x.md') === '../../')
const page = notFoundHtml({ root: '../', assets: { css: 'style.css?v=1', docsCss: 'docs.css?v=1' } })
check('the page has its title, its heading and noindex', /<title>Page not found · Proof of Stock<\/title>/.test(page) && /<h1>Page not found<\/h1>/.test(page) && /<meta name="robots" content="noindex">/.test(page))
check('it links each main page from its root', NOT_FOUND_LINKS.every((l) => page.includes(`<a href="../${l.href}">`)) && ['now', 'impostors', 'scan', 'docs/', 'guides/', 'api'].every((h) => NOT_FOUND_LINKS.some((l) => l.href === h)))
check('it carries a contact line', /mailto:hello@proofofstock\.com/.test(page))
check('no inline style, no inline script, no style attribute', !/<style|style="|<script(?![^>]*\ssrc=)/.test(page))
check('no canonical link (it is no page of its own) and never "checker"', !/rel="canonical"/.test(page) && !/checker/i.test(page))

console.log('served')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'not-found-'))
for (const c of ['base', 'rh']) fs.mkdirSync(path.join(root, c, 'stock-peg'), { recursive: true })
const fetchImpl = async () => ({ ok: false, status: 404, json: async () => ({}) })
const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: path.join(root, 'base'), robinhood: path.join(root, 'rh') }, fetchImpl, now: () => Date.parse('2026-11-08T14:00:00Z'), log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false } })
const { port } = await app.start(0, '127.0.0.1')
const o = `http://127.0.0.1:${port}/stocks`
const get = (p, accept) => fetch(o + p, { redirect: 'manual', headers: accept == null ? {} : { accept } })
const JSON_404 = '{"error":"not found","code":"not_found","action":"fix_arguments"}'
try {
  const r = await get('/nope', BROWSER)
  const h = await r.text()
  check('a browser at /nope gets 404 and a page', r.status === 404 && /^text\/html/.test(r.headers.get('content-type') || '') && /<h1>Page not found<\/h1>/.test(h), `${r.status} ${r.headers.get('content-type')}`)
  check('...noindex, no-store', /noindex/.test(r.headers.get('x-robots-tag') || '') && r.headers.get('cache-control') === 'no-store')
  check('...under the site\'s CSP: no inline style or script allowed', /style-src 'self'/.test(r.headers.get('content-security-policy') || '') && !/unsafe-inline/.test(r.headers.get('content-security-policy') || ''))
  check('...and its links work from there: /nope links ./now', h.includes('<a href="./now">'))
  const deep = await (await get('/a/b/c', BROWSER)).text()
  check('a deeper path links back to the root', deep.includes('<a href="../../now">') && deep.includes('href="../../style.css?v='))
  for (const [label, accept] of [['no Accept', null], ['*/*', '*/*'], ['application/json', 'application/json']]) {
    const x = await get('/nope', accept)
    check(`a program (${label}) gets the JSON as before, byte for byte`, x.status === 404 && (await x.text()) === JSON_404 && /noindex/.test(x.headers.get('x-robots-tag') || ''))
  }
  for (const p of ['/api/nope', '/mcp/nope', '/verify/x', '/API', '/Api/nope', '/MCP/x', '/Verify/x']) {
    const x = await get(p, BROWSER)
    check(`${p} answers JSON to a browser too`, /json/.test(x.headers.get('content-type') || ''), `${x.status} ${x.headers.get('content-type')}`)
  }
  const d = await get('/docs/nope.md', BROWSER)
  check('a docs page that does not exist gets the page, linking from the docs folder', d.status === 404 && (await d.text()).includes('<a href="../now">'))
  const dj = await get('/docs/nope.md', '*/*')
  const dj1 = await dj.json()
  check('...and its JSON still points at the docs index', dj.status === 404 && /\/docs\/$/.test(dj1.index || '') && dj1.code === 'not_found')
  const md = await get('/docs/nope.md?format=md', BROWSER)
  check('?format=md asks for the markdown: a 404 to it is the JSON, never the page, whatever the Accept', md.status === 404 && /json/.test(md.headers.get('content-type') || '') && (await md.json()).code === 'not_found', md.headers.get('content-type'))
  const g = await get('/guides/nope', BROWSER)
  check('a guide that does not exist gets the page', g.status === 404 && /<h1>Page not found<\/h1>/.test(await g.text()))
  // A refusal carries no data, so neither tdm header (apps/data-use.test.mjs): the page and the JSON alike.
  const j404 = await get('/nope', '*/*')
  check('a refusal carries neither tdm header, the page and the JSON alike', [r, j404].every((x) => x.headers.get('tdm-reservation') === null && x.headers.get('tdm-policy') === null), [r, j404].map((x) => x.headers.get('tdm-reservation')).join(','))
  // The same address answers a page or JSON by Accept: a shared cache must key on it (#710 review).
  check('both answers at a page path say Vary: Accept', /accept/i.test(r.headers.get('vary') || '') && /accept/i.test(j404.headers.get('vary') || ''), `${r.headers.get('vary')} / ${j404.headers.get('vary')}`)
  const both = await get('/nope', 'text/html, application/json')
  check('Accept: text/html, application/json at the same weight gets the JSON', both.status === 404 && /json/.test(both.headers.get('content-type') || '') && (await both.text()) === JSON_404)
  const head = await fetch(o + '/nope', { method: 'HEAD', headers: { accept: BROWSER } })
  const headBody = await head.text()
  check('HEAD with a browser\'s Accept: 404, text/html, no body', head.status === 404 && /^text\/html/.test(head.headers.get('content-type') || '') && headBody === '', `${head.status} ${head.headers.get('content-type')} ${headBody.length}`)
} finally {
  await app.stop?.()
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
process.exit(0)
