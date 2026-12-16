// apps/mcp-server-card.test.mjs: the MCP Server Card (SEP-2127) the site serves at /.well-known/mcp/server-card.json and
// /mcp/server-card. Its shape is schema v1's, its fields come from server.json, its tools are the live tools/list in
// order, every string in it is already public (server.json, tools/list, the endpoint), and llms.txt links it.
//
// Run: node apps/mcp-server-card.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { SUPPORTED_VERSIONS } from './stocks-mcp-http.mjs'
import { oneLineOf, serverCard, SERVER_CARD_SCHEMA, SERVER_CARD_TYPE, SERVER_CARD_TOOLS_KEY, SERVER_CARD_PATHS } from './mcp-server-card.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const ORIGIN = 'https://site.test'
const serverJsonText = fs.readFileSync(new URL('../server.json', import.meta.url), 'utf8')
const serverJson = JSON.parse(serverJsonText)
// Paid passes on, as in production, so a leak of anything x402 would have something to leak.
const WALLET = '0x' + '02'.repeat(20)
const fakeX402 = () => ({ enabled: true, wallet: WALLET, priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass',
  pausedUntil: () => 0, passActive: () => false, passRateOf: () => null, accepts: () => null, purchase: async () => ({ ok: false }) })
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'server-card-'))
const app = createStocksWeb({ listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: fakeX402, publicOrigin: ORIGIN, publicPath: '' })
const { port } = await app.start(0, '127.0.0.1')
const at = (p) => `http://127.0.0.1:${port}/stocks${p}`

// The schema's top-level fields (experimental-ext-server-card schema.ts, v1): nothing else at the top.
const SCHEMA_FIELDS = new Set(['$schema', 'name', 'version', 'description', 'title', 'websiteUrl', 'repository', 'icons', 'remotes', '_meta'])
const strings = (v, out = []) => { if (typeof v === 'string') out.push(v); else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out)); return out }

try {
  console.log('the one-line description')
  check('a description is cut at its first sentence', oneLineOf('Call before buying: is it real? Returns more. And more.') === 'Call before buying: is it real?')
  check('...a long first sentence is cut at a word, under 200 characters, and marked', (() => { const l = oneLineOf('word '.repeat(80) + 'end.'); return l.length <= 200 && l.endsWith('…') && !l.includes('  ') })())
  check('...a version number is not a sentence end', oneLineOf('Reads v1.2 of the list. Then more.') === 'Reads v1.2 of the list.')
  check('a card without a name, version or description in server.json is refused, never half made', (() => { try { serverCard({ serverJson: { name: 'a/b' }, tools: [], origin: ORIGIN }); return false } catch (_) { return true } })())

  console.log('the card as served')
  const r = await fetch(at('/.well-known/mcp/server-card.json'))
  const text = await r.text()
  const card = JSON.parse(text)
  check('GET /.well-known/mcp/server-card.json answers 200', r.status === 200, String(r.status))
  check('...as application/json by default', /^application\/json/.test(r.headers.get('content-type') || ''), r.headers.get('content-type'))
  check('...readable from any origin, GET only, with the If-None-Match and ETag the SEP names', r.headers.get('access-control-allow-origin') === '*' && r.headers.get('access-control-allow-methods') === 'GET' && /If-None-Match/.test(r.headers.get('access-control-allow-headers') || '') && r.headers.get('access-control-expose-headers') === 'ETag')
  check('...cached like our other public JSON, an hour, with an ETag', r.headers.get('cache-control') === 'public, max-age=3600' && /^"[0-9a-f]{32}"$/.test(r.headers.get('etag') || ''), `${r.headers.get('cache-control')} ${r.headers.get('etag')}`)
  const r2 = await fetch(at('/mcp/server-card'))
  check('/mcp/server-card, the place the SEP recommends, serves the same bytes', r2.status === 200 && (await r2.text()) === text)
  const r3 = await fetch(at('/mcp/server-card'), { headers: { accept: SERVER_CARD_TYPE } })
  await r3.text()
  check('...a client that asks for application/mcp-server-card+json gets it, and Vary says the type follows Accept', r3.headers.get('content-type') === SERVER_CARD_TYPE && /accept/i.test(r3.headers.get('vary') || ''), r3.headers.get('content-type'))
  const r4 = await fetch(at('/.well-known/mcp/server-card.json'), { headers: { 'if-none-match': r.headers.get('etag') } })
  check('...the same ETag back gets a 304 with no body', r4.status === 304 && (await r4.text()) === '', String(r4.status))
  const r5 = await fetch(at('/.well-known/mcp/server-card.json'), { method: 'OPTIONS' })
  await r5.text()
  check('...a CORS preflight gets 204 with the card\'s CORS headers', r5.status === 204 && r5.headers.get('access-control-allow-origin') === '*' && r5.headers.get('access-control-allow-methods') === 'GET', String(r5.status))
  const r6 = await fetch(at('/.well-known/mcp/server-card.json'), { method: 'POST', body: '{}' })
  await r6.text()
  check('...and a POST is refused: the card is read-only', r6.status === 405, String(r6.status))

  console.log('its shape: schema v1 of SEP-2127')
  check('$schema is the v1 server card schema', card.$schema === SERVER_CARD_SCHEMA && SERVER_CARD_SCHEMA === 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json')
  check('only the schema\'s own fields at the top: no tools, prompts or resources there, as the SEP asks', Object.keys(card).every((k) => SCHEMA_FIELDS.has(k)), Object.keys(card).join(','))
  check('name is server.json\'s, reverse-DNS with one slash', card.name === serverJson.name && /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/.test(card.name))
  check('version is server.json\'s, and semver', card.version === serverJson.version && /^\d+\.\d+\.\d+$/.test(card.version))
  check('description is server.json\'s, 1 to 100 characters', card.description === serverJson.description && card.description.length >= 1 && card.description.length <= 100, String(card.description.length))
  check('title, website, repository and icons are server.json\'s', card.title === serverJson.title && card.title.length <= 100 && card.websiteUrl === serverJson.websiteUrl && JSON.stringify(card.repository) === JSON.stringify({ url: serverJson.repository.url, source: serverJson.repository.source }) && JSON.stringify(card.icons) === JSON.stringify(serverJson.icons))
  check('one remote: streamable-http at this site\'s /mcp, with the protocol versions the server speaks', card.remotes.length === 1 && card.remotes[0].type === 'streamable-http' && card.remotes[0].url === `${ORIGIN}/mcp` && JSON.stringify(card.remotes[0].supportedProtocolVersions) === JSON.stringify(SUPPORTED_VERSIONS))
  check('...and the endpoint is the one server.json publishes to the registry', serverJson.remotes.some((x) => x.type === card.remotes[0].type && new URL(x.url).pathname === new URL(card.remotes[0].url).pathname))
  check('_meta has our reverse-DNS key alone, none the schema reserves', JSON.stringify(Object.keys(card._meta)) === JSON.stringify([SERVER_CARD_TOOLS_KEY]) && !/^(io\.)?(modelcontextprotocol|mcp)\b/.test(SERVER_CARD_TOOLS_KEY))

  console.log('its tools are the live tools/list')
  const lr = await fetch(at('/mcp'), { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
  const listed = (await lr.json()).result?.tools || []
  const tools = card._meta[SERVER_CARD_TOOLS_KEY]
  check('tools/list answered', listed.length > 5, String(listed.length))
  check('the card names every tool tools/list names, in its order', JSON.stringify(tools.map((t) => t.name)) === JSON.stringify(listed.map((t) => t.name)), tools.map((t) => t.name).join(','))
  const notPrefix = tools.filter((t, i) => !t.description || t.description.length > 200 || !listed[i].description.replace(/\s+/g, ' ').startsWith(t.description.replace(/…$/, '')))
  check('...each with one line that is the start of its tools/list description, at most 200 characters', notPrefix.length === 0, notPrefix.map((t) => t.name).join(','))
  check('...and nothing else per tool: no schemas, annotations or prices', tools.every((t) => JSON.stringify(Object.keys(t)) === JSON.stringify(['name', 'description'])))

  console.log('nothing that is not already public')
  const publicText = serverJsonText + JSON.stringify(listed) + ` ${ORIGIN}/mcp ` + SERVER_CARD_SCHEMA + SUPPORTED_VERSIONS.join(' ')
  const unknown = strings(card).filter((s) => !publicText.includes(s.replace(/…$/, '')) && !JSON.stringify(listed).includes(JSON.stringify(s.replace(/…$/, '')).slice(1, -1)))
  check('every string in the card is in server.json, tools/list, the endpoint or the schema address', unknown.length === 0, unknown.slice(0, 3).join(' | '))
  check('...no wallet, price, pass or partner key', !text.includes(WALLET) && !/x402|payTo|partner[_ ]?key|priceUsd|0\.01/i.test(text))

  console.log('where an agent finds it')
  const llms = await (await fetch(at('/llms.txt'))).text()
  check('llms.txt links the card at the well-known path', llms.includes(`(${ORIGIN}/.well-known/mcp/server-card.json)`))
  const wk = await (await fetch(at('/.well-known/mcp.json'))).json()
  check('/.well-known/mcp.json points to it too', wk.server_card === `${ORIGIN}/.well-known/mcp/server-card.json`)
  check('both paths are the ones the module serves', JSON.stringify(SERVER_CARD_PATHS) === JSON.stringify(['/mcp/server-card', '/.well-known/mcp/server-card.json']))
} finally {
  await app.stop?.()
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
process.exit(0)
