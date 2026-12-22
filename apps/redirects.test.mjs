// apps/redirects.test.mjs: one canonical address per page (SEO T2, 22.12, apps/stocks-redirects.mjs).
//   - /scan/, /Scan, /SCAN/ and the other pages without a slash move to the page in one 301, the query kept;
//   - /docs and /Guides/ move to the folder with its slash; /docs/ and /guides/ answer 200 as they are;
//   - /index.html goes home and /terminal (with or without the slash) to the home's terminal, /#terminal;
//   - /api/..., /mcp, a docs file and an unknown path are never moved; no target moves again (no loop, one hop);
//   - a redirect still carries the data-use headers (tdm-reservation), as every answer does.
//
// All fixtures here are synthetic. Run: node apps/redirects.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { canonicalRedirect, SLASHLESS_PAGES, FOLDER_PAGES, TERMINAL_TARGET } from './stocks-redirects.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

console.log('the rule')
check('every page without a slash moves from its slashed form', SLASHLESS_PAGES.every((p) => canonicalRedirect(p + '/') === p), SLASHLESS_PAGES.filter((p) => canonicalRedirect(p + '/') !== p).join(' '))
check('...and from other letters, slashed or not', SLASHLESS_PAGES.every((p) => canonicalRedirect(p.toUpperCase()) === p && canonicalRedirect(p.toUpperCase() + '/') === p))
check('the scan, by name: /scan/ and /Scan go to /scan', canonicalRedirect('/scan/') === '/scan' && canonicalRedirect('/Scan') === '/scan')
check('a canonical page stays where it is', SLASHLESS_PAGES.every((p) => canonicalRedirect(p) === null) && FOLDER_PAGES.every((p) => canonicalRedirect(p) === null) && canonicalRedirect('/') === null)
check('the folders gain their slash, in their own letters', canonicalRedirect('/docs') === '/docs/' && canonicalRedirect('/Docs/') === '/docs/' && canonicalRedirect('/GUIDES') === '/guides/')
check('/index.html goes home', canonicalRedirect('/index.html') === '/' && canonicalRedirect('/Index.HTML') === '/')
check('/terminal and /terminal/ go to the home\'s terminal', canonicalRedirect('/terminal') === TERMINAL_TARGET && canonicalRedirect('/terminal/') === TERMINAL_TARGET && TERMINAL_TARGET === '/#terminal')
check('the query is kept, before the fragment', canonicalRedirect('/scan/', '?wallet=x') === '/scan?wallet=x' && canonicalRedirect('/terminal', '?q=NVDA') === '/?q=NVDA#terminal')
check('the API, the MCP server, a docs file and a token page are never moved', ['/api', '/api/', '/API', '/Api/', '/api/find', '/api/find/', '/API/find', '/mcp', '/mcp/', '/docs/README.md', '/docs/how-to/', '/token/nvda', '/verify/'].every((p) => canonicalRedirect(p) === null))
check('an unknown path and a doubled slash are not guessed at', ['/nope', '/scan//', '//scan', '/scanx', '/terminals', ''].every((p) => canonicalRedirect(p) === null))
check('no target moves again (one hop, no loop)', [...SLASHLESS_PAGES, ...FOLDER_PAGES, '/'].every((p) => canonicalRedirect(p) === null))

console.log('served')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'redirects-'))
for (const c of ['base', 'rh']) fs.mkdirSync(path.join(root, c, 'stock-peg'), { recursive: true })
const fetchImpl = async () => ({ ok: false, status: 404, json: async () => ({}) })
const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: path.join(root, 'base'), robinhood: path.join(root, 'rh') }, fetchImpl, now: () => Date.parse('2026-11-08T14:00:00Z'), log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false } })
const { port } = await app.start(0, '127.0.0.1')
const o = `http://127.0.0.1:${port}/stocks`
const get = (p) => fetch(o + p, { redirect: 'manual', headers: { accept: 'text/html' } })
try {
  const moves = [['/scan/', '/scan'], ['/Scan', '/scan'], ['/impostors/', '/impostors'], ['/now/', '/now'], ['/record/', '/record'],
    ['/Docs', '/docs/'], ['/guides', '/guides/'], ['/index.html', '/'], ['/terminal', '/#terminal'], ['/terminal/', '/#terminal'],
    ['/scan/?wallet=0xabc', '/scan?wallet=0xabc']]
  for (const [from, to] of moves) {
    const r = await get(from)
    check(`${from} answers 301 to ${to}`, r.status === 301 && r.headers.get('location') === to, `${r.status} ${r.headers.get('location')}`)
  }
  for (const p of ['/scan', '/impostors', '/now', '/docs/', '/guides/', '/']) {
    const r = await get(p)
    check(`${p} answers 200 as it is (the redirect's target does not move again)`, r.status === 200, String(r.status))
  }
  const r = await get('/scan/')
  check('a move without a query is cached an hour', r.headers.get('cache-control') === 'public, max-age=3600', r.headers.get('cache-control'))
  check('a move with a query is cached nowhere', (await get('/scan/?wallet=0xabc')).headers.get('cache-control') === 'no-store' && (await get('/terminal?q=NVDA')).headers.get('cache-control') === 'no-store')
  // The GET/HEAD gate comes before the move (#706 review): a POST to a slashed page is refused, never redirected.
  for (const p of ['/scan/', '/Scan', '/docs', '/terminal']) {
    const x = await fetch(o + p, { method: 'POST', redirect: 'manual', headers: { accept: 'text/html', 'content-type': 'application/json' }, body: '{}' })
    check(`POST ${p} answers 405 and is never moved`, x.status === 405 && !x.headers.get('location'), `${x.status} ${x.headers.get('location')}`)
  }
  check('a redirect carries tdm-reservation: 1 and the policy', r.headers.get('tdm-reservation') === '1' && /^https:\/\//.test(r.headers.get('tdm-policy') || ''))
  for (const p of ['/api/find/', '/nope/', '/mcp/']) {
    const x = await get(p)
    check(`${p} is not redirected`, x.status !== 301 && x.status !== 308, String(x.status))
  }
  // An agent that joins a base URL with a slash, or writes it in capitals, keeps the API's JSON 404 (#706 review).
  for (const p of ['/api/', '/API', '/Api/']) {
    const x = await fetch(o + p, { redirect: 'manual', headers: { accept: 'application/json' } })
    check(`${p} answers a JSON 404 to a program, never a 301`, x.status === 404 && /json/.test(x.headers.get('content-type') || ''), `${x.status} ${x.headers.get('content-type')}`)
  }
  check('/api, the reference page, still answers 200', (await get('/api')).status === 200)
} finally {
  await app.stop?.()
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
process.exit(0)
