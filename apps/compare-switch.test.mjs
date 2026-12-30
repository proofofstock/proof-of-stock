// @ts-check
// apps/compare-switch.test.mjs: the switch of /compare/<TICKER> (apps/stocks-compare-switch.mjs) and the page as served.
//   - off (the default): the address answers byte for byte what any made-up address does, and nothing the site serves
//     (home, ticker page, sitemap, llms.txt, OpenAPI, the MCP tools, the service worker, robots.txt) differs from a server
//     that has the page on: so the switch adds the page and nothing else;
//   - only STP_COMPARE_PAGE=1 turns it on, and its modules are loaded only then;
//   - on: from memory with no call out, noindex, a plain 404 for an unknown ticker, no link from the landing page.
//
// Every fixture is synthetic. Run: node apps/compare-switch.test.mjs
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createStocksWeb, SECURITY_HEADERS } from './stocks-web.mjs'
import { compareWorld, RUNS_TYPESCRIPT, skipLine } from './compare.fixture.mjs'
import { compareOn, loadCompare } from './stocks-compare-switch.mjs'
import { COINBASE_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + String(detail).slice(0, 400) : ''); failures.push(l); console.log(l)
}
const read = (/** @type {string} */ p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')

console.log('the switch')
const on = await loadCompare({ STP_COMPARE_PAGE: '1' }, () => {})
{
  check('only the character 1 turns it on', compareOn({ STP_COMPARE_PAGE: '1' }) && [undefined, '', '0', 'true', 'on', 'yes', ' 1', '1 ', '01', '11'].every((v) => !compareOn({ STP_COMPARE_PAGE: v })) && !compareOn({}))
  check('off, there is no page and nothing is loaded', await loadCompare({}, () => {}, async () => { throw new Error('loaded') }) === null && await loadCompare({ STP_COMPARE_PAGE: 'true' }, () => {}, async () => { throw new Error('loaded') }) === null)
  if (RUNS_TYPESCRIPT) check('on, the page is loaded', on != null && typeof on.comparePage === 'function')
  else check('on, with a Node that runs no TypeScript, there is no page', on === null)
  /** @type {string[]} */
  const said = []
  check('a page that cannot be loaded stays off and is said in the log; the site starts', await loadCompare({ STP_COMPARE_PAGE: '1' }, (l) => said.push(l), async () => { throw new Error('Unknown file extension ".ts"') }) === null && said.length === 1 && /stays off/.test(said[0]) && /22\.18/.test(said[0]), said.join())
  // Not one server file imports the TypeScript modules when it loads: a Node that cannot run them must still run the site.
  const web = read('./stocks-web.mjs')
  check('the server never imports the page on its own, and the entry point goes by the switch', !/^import[^\n]*\.ts'/m.test(web) && !/import\([^)]*\.ts'/.test(web) && /createStocksWeb\(\{ errorReport, compare: await loadCompare\(\)[,}\s]/.test(web) && /\n {2}compare = null,\n/.test(web))
  // An older Node has no such hooks, and needs none: there a TypeScript import would throw.
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `import * as mod from 'node:module'\nconst seen = []\nif (typeof mod.registerHooks === 'function') mod.registerHooks({ load (u, c, next) { if (u.endsWith('.ts')) seen.push(u); return next(u, c) } })\nawait import(${JSON.stringify(new URL('./stocks-web.mjs', import.meta.url).href)})\nconsole.log('ts:' + seen.length)\nprocess.exit(0)`], { encoding: 'utf8', cwd: fileURLToPath(new URL('..', import.meta.url)) })
  check('loading the server loads no TypeScript module', /ts:0/.test(child.stdout), child.stdout + child.stderr)
}

const { options, calls, clean } = compareWorld()
// The server's options are read by a file with no types yet, so they are passed as they are.
const makeServer = /** @type {(options: any) => any} */ (createStocksWeb)
/** @typedef {{ status: number, headers: Headers, body: string }} Answer */
/** @typedef {(path: string, init?: { method?: string, body?: string, headers?: Record<string, string> }) => Promise<Answer>} Ask */
const server = async (extra = {}) => {
  const app = makeServer({ ...options, ...extra })
  const { port } = await app.start(0, '127.0.0.1')
  /** @type {Ask} */
  const ask = async (p, o = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}/stocks${p}`, { redirect: 'manual', ...o, headers: { accept: 'text/html', ...(o.headers || {}) } })
    return { status: r.status, headers: r.headers, body: await r.text() }
  }
  return { app, ask }
}
// An answer without what moves by itself between two requests or two servers.
const still = (/** @type {Answer} */ r) => JSON.stringify([r.status, [...r.headers].filter(([k]) => !/^(date|etag|keep-alive|connection|server-timing)$/.test(k)), r.body])

const off = await server(), live = await server({ compare: on })
let skipped = false
try {
  console.log('off: the ordinary 404')
  for (const [label, headers] of /** @type {[string, Record<string, string>][]} */ ([['a browser', {}], ['a program', { accept: 'application/json' }]])) {
    const made = still(await off.ask('/nowhere/EXA', { headers }))
    const same = []
    for (const p of ['/compare/EXA', '/compare/exa', '/compare/ZZZ', '/compare/']) if (still(await off.ask(p, { headers })) !== made) same.push(p)
    check(`${label} gets what any made-up address gives, for a known ticker too`, same.length === 0 && JSON.parse(made)[0] === 404, same.join())
  }
  check('its stylesheet is a 404 too, as a made-up file is', still(await off.ask('/compare.css')) === still(await off.ask('/nowhere.css')))

  if (!on) { console.log(skipLine('the page itself, with the switch on')); skipped = true }
  if (on) {
  console.log('and nothing else differs, on or off')
  const paths = ['/', '/token/EXA', '/now', '/sitemap.xml', '/robots.txt', '/llms.txt', '/llms-full.txt', '/openapi.json', '/sw.js', '/api', '/docs/', '/docs/reference/http-api.md', '/api/matrix', '/api/find?q=EXA', '/nowhere', '/pricing', '/.well-known/mcp.json']
  const differ = [], seen = []
  for (const p of paths) { const a = await off.ask(p), b = await live.ask(p); seen.push(a.status); if (still(a) !== still(b)) differ.push(p) }
  check('home, ticker page, sitemap, llms.txt, OpenAPI, docs, service worker and API answer the same', differ.length === 0, differ.join())
  check('...and those pages were really read', seen.filter((s) => s === 200).length >= 13, seen.join())
  const mcp = (/** @type {{ ask: Ask }} */ s, /** @type {unknown} */ body) => s.ask('/mcp', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' } })
  const list = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
  const tools = await mcp(off, list), toolsOn = await mcp(live, list)
  check('the MCP tools are the same list', tools.status === 200 && /compare_venues/.test(tools.body) && tools.body === toolsOn.body)
  const named = []
  for (const s of [off, live]) for (const p of ['/', '/sitemap.xml', '/llms.txt', '/llms-full.txt', '/robots.txt', '/sw.js', '/token/EXA', '/now']) if (/\/?compare\/|compare\.css/.test((await s.ask(p)).body)) named.push(p)
  check('no page, map or list names it, with the switch on either', named.length === 0 && !/compare\//.test(tools.body), named.join())

  console.log('on: the page')
  const before = calls()
  const r = await live.ask('/compare/EXA')
  check('a stock with a pool price on both chains has its page, under the site\'s CSP', r.status === 200 && /text\/html/.test(String(r.headers.get('content-type'))) && r.headers.get('content-security-policy') === SECURITY_HEADERS['content-security-policy'] && /side by side/.test(r.body) && !/id="missing"/.test(r.body), r.status)
  check('noindex, in the head once and in the headers', (r.body.match(/<meta name="robots"/g) || []).length === 1 && r.body.includes('<meta name="robots" content="noindex">') && r.headers.get('x-robots-tag') === 'noindex')
  check('per share, both the same; the gaps from the readings', (r.body.match(/<td role="cell"><b>\$100\.00<\/b><\/td>/g) || []).length === 2 && r.body.includes('+0.50%') && r.body.includes('-0.99%'), (r.body.match(/<b>[^<]*<\/b>/g) || []).join())
  check('a multiplier with no reading carries the time its list was read', /These numbers were read<\/th><td role="cell"><time datetime="2026-11-08T14:00/.test((await live.ask('/compare/ONE')).body))
  const css = (r.body.match(/href="\.\.(\/compare\.css\?v=[0-9a-f]{12})"/) || [])[1]
  const sheet = css && await live.ask(css)
  check('its stylesheet is served at its version, for good', sheet && sheet.status === 200 && /text\/css/.test(String(sheet.headers.get('content-type'))) && /immutable/.test(String(sheet.headers.get('cache-control'))))
  const one = await live.ask('/compare/ONE')
  check('a stock on one list only: 200, and in words what is missing', one.status === 200 && /id="missing"/.test(one.body) && /has no token of this stock/.test(one.body) && one.headers.get('x-robots-tag') === 'noindex')
  const moved = await live.ask('/compare/exac')
  check('any case or an issuer\'s symbol moves to the ticker (301)', moved.status === 301 && moved.headers.get('location') === '/compare/EXA' && moved.headers.get('cache-control') === 'no-store', moved.headers.get('location') + ' ' + moved.headers.get('cache-control'))
  const lost = []
  for (const p of ['/compare/ZZZ', '/compare/', '/compare/%3Cscript%3E', '/compare/%E0', '/compare/EXA/x']) { const x = await live.ask(p); if (x.status !== 404 || x.headers.get('cache-control') !== 'no-store') lost.push(`${p} ${x.status}`) }
  check('an unknown ticker, no ticker or a word that is none is a 404', lost.length === 0, lost.join())
  check('HEAD answers as GET, with no body', (await live.ask('/compare/EXA', { method: 'HEAD' })).status === 200)
  check('no request to the page calls out: everything is in memory', calls() === before, calls() - before)

  const half = await server({ compare: on, fetchImpl: async (/** @type {unknown} */ u) => (String(u).startsWith(COINBASE_URL) ? options.fetchImpl(u) : { ok: false, status: 503, json: async () => ({}) }) })
  try {
    const h = await half.ask('/compare/EXA'), z = await half.ask('/compare/ZZZ')
    check('one list not read: the page says it is not known, never that the token is not there', h.status === 200 && /was not read lately, so whether it has a token of this stock is not known/.test(h.body) && !/has no token of this stock/.test(h.body))
    check('...and an unknown ticker is a 503 to retry, not a 404', z.status === 503 && z.headers.get('retry-after') === '60')
  } finally { await half.app.stop() }

  // The page says how old its figures are, so it is built again each minute; a moved address may move back with a list.
  let clock = Date.parse('2026-11-08T14:00:00Z')
  const aging = await server({ compare: on, now: () => clock })
  try {
    const built = async () => ((await aging.ask('/compare/EXA')).body.match(/Page built <time datetime="([^"]+)"/) ?? [])[1]
    const first = await built()
    clock += 61e3
    const second = await built()
    check('a page a minute old is built again, and is stored by nobody for longer', first === '2026-11-08T14:00:00.000Z' && second === '2026-11-08T14:01:01.000Z' && r.headers.get('cache-control') === 'public, max-age=60', `${first} ${second} ${r.headers.get('cache-control')}`)
  } finally { await aging.app.stop() }
  }
} finally {
  await off.app.stop(); await live.app.stop()
  clean()
}

{
  const old = skipped ? null : spawnSync(process.execPath, ['--no-experimental-strip-types', fileURLToPath(import.meta.url)], { encoding: 'utf8' })
  if (old) check('on a Node that runs no TypeScript the switched-off half still runs, and the rest skips, saying so', old.status === 0 && /SKIP the page itself, with the switch on: .*22\.18/.test(old.stdout) && /its stylesheet is a 404 too/.test(old.stdout) && !/\non: the page\n/.test(old.stdout), old.stdout + old.stderr)
}

console.log(`\n${passed} passed, ${failed} failed${skipped ? ', the page itself skipped' : ''}`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
process.exit(0)
