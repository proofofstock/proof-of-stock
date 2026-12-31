// @ts-check
// apps/ai-catalog.test.mjs: the AI Catalog the site serves at /.well-known/ai-catalog.json. Its shape is the spec's
// (0.9), its one entry points to the Server Card the same site serves, and name and version are server.json's.
//
// Run: node apps/ai-catalog.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { aiCatalog, AI_CATALOG_PATH, AI_CATALOG_TYPE } from './ai-catalog.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const ORIGIN = 'https://site.test'
const serverJson = JSON.parse(fs.readFileSync(new URL('../server.json', import.meta.url), 'utf8'))
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-catalog-'))
const app = createStocksWeb({ listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }, fetchImpl: async () => /** @type {any} */ ({ ok: false, status: 503, json: async () => ({}) }),
  log: () => {}, analytics: { enabled: false }, exam: { url: null }, publicOrigin: ORIGIN, publicPath: '' })
const { port } = /** @type {import('node:net').AddressInfo} */ (await app.start(0, '127.0.0.1'))
/** @param {string} p */
const at = (p) => `http://127.0.0.1:${port}/stocks${p}`

try {
  const r = await fetch(at(AI_CATALOG_PATH))
  const text = await r.text()
  check('GET /.well-known/ai-catalog.json answers 200', r.status === 200, r.status)
  check('...as application/ai-catalog+json', r.headers.get('content-type') === AI_CATALOG_TYPE, r.headers.get('content-type'))
  check('...readable from any origin, cached an hour', r.headers.get('access-control-allow-origin') === '*' && r.headers.get('cache-control') === 'public, max-age=3600')
  const catalog = r.status === 200 ? JSON.parse(text) : {}
  check('specVersion 0.9, a host with a name, one entry', catalog.specVersion === '0.9' && catalog.host?.displayName && catalog.entries?.length === 1)
  const e = catalog.entries?.[0] || {}
  check('the identifier is a urn:air under the site\'s domain', e.identifier === 'urn:air:site.test:proof-of-stock:mcp', e.identifier)
  check('the type is the MCP Server Card\'s media type', e.type === 'application/mcp-server-card+json', e.type)
  check('exactly one of url or data: the url', typeof e.url === 'string' && !('data' in e))
  check('...and it is this site\'s card', e.url === `${ORIGIN}/.well-known/mcp/server-card.json`, e.url)
  const card = await (await fetch(at(new URL(e.url || ORIGIN).pathname), { headers: { accept: e.type } })).json()
  check('name and version are the card\'s and server.json\'s', e.displayName === card.title && e.version === card.version && e.version === serverJson.version, `${e.displayName} ${e.version}`)
  check('the publisher has an identifier and a name', e.publisher?.identifier === 'site.test' && e.publisher?.displayName)
  check('the description leads with the pre-trade layer and never says checker', String(e.description).startsWith('The pre-trade layer for AI agents buying tokenized stocks.') && !/checker/i.test(text))
  const llms = await (await fetch(at('/llms.txt'))).text()
  check('llms.txt links the catalog', llms.includes(`(${ORIGIN}/.well-known/ai-catalog.json)`))
  check('a server.json without a title or version makes no catalog', (() => { try { aiCatalog({ serverJson: { title: 'x' }, origin: ORIGIN }); return false } catch (_) { return true } })())
} finally {
  await app.stop?.()
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exitCode = 1 }

