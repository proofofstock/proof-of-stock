// apps/data-use.test.mjs: the data the service serves is reserved from model training and dataset building (owner,
// 09.12; docs/legal.md "Use of our data"), said to people in the terms and the usage lines, and to machines in the W3C
// TDM Reservation Protocol: /.well-known/tdmrep.json and the tdm-reservation / tdm-policy headers on every answer.
// The code's MIT licence stays as it is, and answer engines stay welcome (no "noai", robots.txt blocks none of them).
// Synthetic requests only.
//
// Run: node apps/data-use.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb, tdmHeaders, tdmrepJson, TDMREP_PATH, DATA_USE_ANCHOR, DEFAULT_PUBLIC_ORIGIN } from './stocks-web.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const POLICY = 'https://proofofstock.com/docs/legal.md#use-of-our-data'

console.log('the terms')
{
  const legal = read('../docs/legal.md')
  const sec = (legal.split('\n## Use of our data\n')[1] || '').split('\n## ')[0]
  check('docs/legal.md has a "Use of our data" section, the anchor the headers point to', sec.length > 0 && DATA_USE_ANCHOR === '/docs/legal.md#use-of-our-data')
  check('...that keeps the code under MIT and restricts the served data only', /MIT license/.test(sec) && /not changed here/.test(sec) && /\*\*data the service serves\*\*/.test(sec))
  check('...names what counts as data: answers, pages, lists, history, buyer figures, anchors', ['HTTP API', 'MCP server', 'pages of the site', 'token list', '/denylist.json', 'history', 'buyer figures', 'anchors'].every((w) => sec.includes(w)))
  check('...allows agents deciding on an answer and answer engines citing the pages', /\*\*Allowed:\*\*/.test(sec) && /uses the answer for a decision/.test(sec) && /answer engines reading and indexing the pages/.test(sec))
  check('...forbids training, fine-tuning or evaluating a model, bulk collection and redistribution', /\*\*Not allowed:\*\*/.test(sec) && /train, fine-tune or evaluate/.test(sec) && /bulk collection into a dataset/.test(sec) && /Bulk mirroring: copying the dataset or the history wholesale/.test(sec))
  check('...says access may be refused or a key revoked on a breach', /On a breach we may refuse access/.test(sec) && /revoke a partner key or a pass/.test(sec))
  check('...and names the machine-readable reservation', sec.includes('/.well-known/tdmrep.json') && sec.includes('tdm-reservation: 1'))
  check('the Data licensing section points to it', /\n## Data licensing\n[\s\S]*?\(#use-of-our-data\)[\s\S]*?\n## Use of our data\n/.test(legal))
  check('LICENSE is still MIT', /^MIT License\n/.test(read('../LICENSE')))
}

console.log('tdmrep.json and the headers, as built')
{
  const h = tdmHeaders()
  check('the headers: tdm-reservation 1 and the canonical policy', h['tdm-reservation'] === '1' && h['tdm-policy'] === POLICY && DEFAULT_PUBLIC_ORIGIN + DATA_USE_ANCHOR === POLICY)
  const j = JSON.parse(tdmrepJson())
  check('tdmrep.json: one rule for every path, reserved, the same policy', Array.isArray(j) && j.length === 1 && j[0].location === '/*' && j[0]['tdm-reservation'] === 1 && j[0]['tdm-policy'] === POLICY)
  check('...at the path TDMRep defines', TDMREP_PATH === '/.well-known/tdmrep.json')
}

console.log('served')
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'data-use-web-'))
  const app = createStocksWeb({ listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
  const { port } = await app.start(0, '127.0.0.1')
  const o = `http://127.0.0.1:${port}/stocks`
  try {
    const r = await fetch(o + TDMREP_PATH)
    const t = await r.text()
    let j = null; try { j = JSON.parse(t) } catch (_) {}
    check('/.well-known/tdmrep.json answers 200 JSON with the one rule', r.status === 200 && /^application\/json/.test(r.headers.get('content-type')) && j && j[0].location === '/*' && j[0]['tdm-reservation'] === 1 && j[0]['tdm-policy'] === POLICY, r.status + ' ' + t.slice(0, 120))
    check('...readable from anywhere and cached for an hour', r.headers.get('access-control-allow-origin') === '*' && r.headers.get('cache-control') === 'public, max-age=3600')
    const mcp = await fetch(o + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': '198.51.100.9' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) })
    const init = await mcp.text()
    const answers = [
      ['the front page', await fetch(o + '/')],
      ['a docs page', await fetch(o + '/docs/legal.md')],
      ['an API answer', await fetch(o + '/api/status')],
            ['llms.txt', await fetch(o + '/llms.txt')],
      ['the MCP server', mcp],
      ['a stylesheet', await fetch(o + '/style.css')],
      ['a redirect', await fetch(o + '/docs', { redirect: 'manual' })],
    ]
    for (const [, a] of answers) { if (!a.bodyUsed) await a.text().catch(() => {}) }
    const off = answers.filter(([, a]) => a.headers.get('tdm-reservation') !== '1' || a.headers.get('tdm-policy') !== POLICY).map(([n, a]) => `${n} ${a.status}`)
    check('every answer carries tdm-reservation: 1 and the policy: pages, docs, API, lists, MCP, files, redirects', off.length === 0, off.join(', '))
    const refusals = [await fetch(o + '/nothing/here'), await fetch(o + '/api/passport?chain=nowhere'), await fetch(o + '/api/anything', { method: 'POST' })]
    for (const a of refusals) await a.text().catch(() => {})
    check('...but a refusal carries neither: no data in it, and the 402\'s headers stay under the 4 KB nginx reads', refusals.every((a) => a.status >= 400 && a.headers.get('tdm-reservation') === null && a.headers.get('tdm-policy') === null), refusals.map((a) => a.status + ' ' + a.headers.get('tdm-reservation')).join(', '))
    check('...each header once', answers.every(([, a]) => !/,/.test(a.headers.get('tdm-reservation')) && !/,\s*https/.test(a.headers.get('tdm-policy'))))
    check('no page says "noai": answer engines read and cite them (#408)', answers.every(([, a]) => !/noai|noimageai/i.test(a.headers.get('x-robots-tag') || '')))
    const robots = await (await fetch(o + '/robots.txt')).text()
    const rgroups = robots.split(/\n\s*\n/).filter((g) => /^User-agent:/m.test(g)).map((g) => ({ agents: g.split('\n').filter((l) => /^User-agent:/.test(l)).map((l) => l.slice(12).trim()), shut: g.split('\n').includes('Disallow: /') }))
    const shutOut = rgroups.filter((g) => g.shut).flatMap((g) => g.agents)
    check('robots.txt blocks no search or answer engine', ['Googlebot', 'bingbot', 'OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'Perplexity-User', 'Claude-SearchBot', 'Claude-User', 'DuckAssistBot', 'Applebot', '*'].every((a) => !shutOut.includes(a)), shutOut.join(','))
    check('...and refuses the crawlers that collect pages to train models, on top of the TDM reservation', ['GPTBot', 'CCBot', 'Google-Extended', 'ClaudeBot', 'anthropic-ai', 'Applebot-Extended', 'Bytespider', 'meta-externalagent', 'Diffbot', 'Baiduspider', 'PetalBot', 'Sogou', '360Spider', 'YisouSpider', 'TikTokSpider', 'ChatGLM-Spider', 'KimiBot', 'DeepSeekBot'].every((a) => shutOut.includes(a)), shutOut.join(','))
    const llms = await (await fetch(o + '/llms.txt')).text()
    check('llms.txt says what the answers are for and links the terms section', /## Use of our data/.test(llms) && /not for training/i.test(llms) && llms.includes('/docs/legal.md#use-of-our-data'))
    check('the MCP server\'s instructions say it too', /not to train/.test(init) && init.includes('legal.md#use-of-our-data'), init.slice(0, 200))
  } finally { await app.stop(); fs.rmSync(root, { recursive: true, force: true }) }
}

console.log('the usage lines and the vhost')
{
  check('the HTTP API reference has its usage line', /Use of our data/.test(read('../docs/reference/http-api.md')) && read('../docs/reference/http-api.md').includes('../legal.md#use-of-our-data'))
  const pkg = JSON.parse(read('../package.json')), sj = JSON.parse(read('../server.json'))
  const note = sj._meta?.['io.modelcontextprotocol.registry/publisher-provided']?.data_use || ''
  check('server.json carries the note where the registry keeps publisher data, the version still in step', /not for training/i.test(note) && note.includes(POLICY) && sj.version === pkg.version, note)
  check('the README\'s Data use line', /\*\*Data use\.\*\*/.test(read('../README.md')) && read('../README.md').includes('docs/legal.md#use-of-our-data'))
  // The guard's README ships in its npm package (shipped.json), so a line there needs a guard version of its own: it
  // rides with the next one, not with this change.
  const conf = read('../deployment/nginx/proofofstock.xyz.conf')
  const blocks = conf.split(/\nserver \{/).filter((b) => /server_name proofofstock\.(com|xyz);/.test(b))
  check('nginx serves tdmrep.json on proofofstock.com and .xyz, GET only, before the dot-path refusal', blocks.length === 2 && blocks.every((b) => { const i = b.indexOf('location = /.well-known/tdmrep.json {'); return i > 0 && i < b.indexOf('location ~ /\\. { return 404; }') && /location = \/\.well-known\/tdmrep\.json \{\n\s+limit_except GET HEAD \{ deny all; \}\n\s+proxy_pass http:\/\/127\.0\.0\.1:3005\/stocks\/\.well-known\/tdmrep\.json;/.test(b) }))
  check('...and nginx adds no tdm header of its own, so the app\'s are sent once', !/add_header\s+tdm-/i.test(conf))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
