// apps/agent-eye.test.mjs: the site as an agent sees it (owner, 08.12: "for a robot it must be trustworthy and
// informative, so nothing like an agent deciding we're not in the MCP registry happens again").
//
// An agent starts at the front page, sends GET only, and follows only the links we publish: the page's own links, and
// from there llms.txt, /.well-known/mcp.json and /server.json. From those it must reach our entry in the official MCP
// registry (by its own address, not a search), the MCP endpoint, the OpenAPI description and the live status. Every
// link on that way must answer, and so must every same-site link those discovery files publish, but the data routes,
// which need a chain read this test has no network for.
//
// Run: node apps/agent-eye.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const ORIGIN = 'https://site.test'
const serverJsonText = fs.readFileSync(new URL('../server.json', import.meta.url), 'utf8')
const serverJson = JSON.parse(serverJsonText)
const REGISTRY_ENTRY = `https://registry.modelcontextprotocol.io/v0.1/servers/${encodeURIComponent(serverJson.name)}/versions/latest`
const DISCOVERY = new Set(['/llms.txt', '/.well-known/mcp.json', '/server.json'])

// Paid passes on, as in production: /openapi.json is served only where a pass is sold.
const fakeX402 = () => ({ enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass',
  pausedUntil: () => 0, passActive: () => false, passRateOf: () => null, accepts: () => null, purchase: async () => ({ ok: false }) })
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-eye-'))
const app = createStocksWeb({ listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: fakeX402, publicOrigin: ORIGIN, publicPath: '' })
const { port } = await app.start(0, '127.0.0.1')
const local = (u) => { const x = new URL(u); return `http://127.0.0.1:${port}/stocks${x.pathname}${x.search}` }

// Every link a document publishes: href in HTML, markdown links and bare URLs in text, URL strings in JSON.
const linksOf = (body, type, base) => {
  const out = new Set()
  const add = (u) => { try { out.add(new URL(u, base).href) } catch (_) {} }
  if (/html/.test(type)) for (const m of body.matchAll(/href="([^"#]+)/g)) add(m[1].replaceAll('&amp;', '&'))
  else if (/json/.test(type)) { const walk = (v) => { if (typeof v === 'string') { if (/^https?:\/\//.test(v)) add(v) } else if (v && typeof v === 'object') Object.values(v).forEach(walk) }; walk(JSON.parse(body)) }
  else { for (const m of body.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)) add(m[1]); for (const m of body.matchAll(/(?:^|\s)(https?:\/\/[^\s)`,;]*[^\s)`,;.:])/g)) add(m[1]) }
  return [...out]
}
// GET only, never a redirect followed on our behalf: a link that moves is a link the agent must be told about.
const get = async (u, accept) => {
  const r = await fetch(local(u), { method: 'GET', redirect: 'manual', headers: { accept } })
  return { status: r.status, type: r.headers.get('content-type') || '', allow: r.headers.get('allow') || '', body: await r.text() }
}

try {
  console.log('from the front page, GET only, following only what we publish')
  const seen = new Map()
  const found = new Set()
  const queue = [`${ORIGIN}/`]
  while (queue.length) {
    const u = queue.shift()
    if (seen.has(u)) continue
    const r = await get(u, u === `${ORIGIN}/` ? 'text/html' : 'application/json, text/plain;q=0.9')
    seen.set(u, r)
    if (r.status !== 200) continue
    for (const l of linksOf(r.body, r.type, u)) {
      found.add(l)
      const x = new URL(l)
      if (x.origin === ORIGIN && DISCOVERY.has(x.pathname) && !x.search) queue.push(l)
    }
  }
  check('the front page links llms.txt, and it answers', seen.get(`${ORIGIN}/llms.txt`)?.status === 200)
  check('llms.txt leads to /.well-known/mcp.json and /server.json, and both answer', seen.get(`${ORIGIN}/.well-known/mcp.json`)?.status === 200 && seen.get(`${ORIGIN}/server.json`)?.status === 200)
  check('it reaches our entry in the official MCP registry by the entry\'s own address, not a search', found.has(REGISTRY_ENTRY), REGISTRY_ENTRY)

  const mcp = found.has(`${ORIGIN}/mcp`) ? await get(`${ORIGIN}/mcp`, 'application/json') : null
  check('it reaches the MCP endpoint, which answers a GET with the 405 the spec allows and says to POST', mcp?.status === 405 && /POST/.test(mcp.allow) && /POST/.test(mcp.body))
  const oa = found.has(`${ORIGIN}/openapi.json`) ? await get(`${ORIGIN}/openapi.json`, 'application/json') : null
  check('it reaches the OpenAPI description, and it is OpenAPI JSON', oa?.status === 200 && /^3\./.test(JSON.parse(oa.body).openapi || ''))
  const st = found.has(`${ORIGIN}/api/status`) ? await get(`${ORIGIN}/api/status`, 'application/json') : null
  check('it reaches the live status, and it is JSON for both chains', st?.status === 200 && ['base', 'robinhood'].every((c) => c in JSON.parse(st.body)))

  console.log('what the discovery files say')
  const wk = (() => { try { return JSON.parse(seen.get(`${ORIGIN}/.well-known/mcp.json`)?.body) } catch (_) { return {} } })()
  check('mcp.json names the endpoint on this site, its transport, and the registry entry and name server.json publishes', wk.endpoint?.url === `${ORIGIN}/mcp` && wk.endpoint?.transport === 'streamable-http' && wk.registry?.entry === REGISTRY_ENTRY && wk.registry?.name === serverJson.name && wk.name === serverJson.name)
  check('...lists the tools the endpoint offers', Array.isArray(wk.tools) && wk.tools.includes('get_stock_passport') && wk.tools.includes('check_before_buy'))
  check('...lists check_before_buy first, says to start with it, and names the safe_buy prompt (owner, 15.12)', wk.tools?.[0] === 'check_before_buy' && wk.start_with === 'check_before_buy' && JSON.stringify(wk.prompts) === JSON.stringify(['safe_buy']), JSON.stringify([wk.tools?.[0], wk.start_with, wk.prompts]))
  check('...and says it is our own file, not a format a spec defines', /no MCP specification defines this path/.test(wk.about || ''))
  check('/server.json is the file published to the registry, byte for byte', seen.get(`${ORIGIN}/server.json`)?.body === serverJsonText)

  console.log('no link on the way is broken')
  const fromDiscovery = new Set()
  for (const p of DISCOVERY) { const r = seen.get(ORIGIN + p); if (r?.status === 200) linksOf(r.body, r.type, ORIGIN + p).filter((l) => new URL(l).origin === ORIGIN).forEach((l) => fromDiscovery.add(l)) }
  // /token/<T> is built from the issuer lists, a chain read like /verify: with none read it is a 503 to retry.
  const DATA = /^\/(verify|token\/|tokenlist(-impostors)?\.json|denylist\.json|badge\.svg|api\/(?!status$))/
  const broken = []
  for (const l of fromDiscovery) {
    const p = new URL(l).pathname
    if (DATA.test(p) || p === '/mcp') continue
    const r = seen.get(l) || await get(l, 'text/html, application/json, text/plain;q=0.9')
    if (r.status !== 200) broken.push(`${p} ${r.status}`)
  }
  check('every same-site link llms.txt, mcp.json and server.json publish answers 200', fromDiscovery.size > 10 && broken.length === 0, broken.join(', '))
} finally {
  await app.stop()
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
