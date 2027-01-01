// @ts-check
// apps/terminal-check.test.mjs: GET /api/terminal_check, the new terminal's amount field (apps/stocks-terminal-check.ts), and
// its switch (apps/stocks-terminal-switch.mjs):
//   - its counts: 12 a minute for one address, 24 for the site, over a moving minute; a refused call takes no place;
//   - apart from the free units: a spent field leaves an agent its whole free minute, and the other way round;
//   - it takes chain, a contract address and usd, and nothing else; the client is the server's own address;
//   - the field answers with the switch off too (the home page offers it); the switch is the preview page's alone.
//
// Every fixture is made up. Run: node apps/terminal-check.test.mjs
import fs from 'node:fs'
import http from 'node:http'
import { createStocksWeb, clientKey } from './stocks-web.mjs'
import { compareWorld, RUNS_TYPESCRIPT } from './compare.fixture.mjs'
import { terminalOn, loadTerminal, createFieldRoute, loadCheck, RETRY_LOAD_MS } from './stocks-terminal-switch.mjs'
import { ROUTE_PROBES } from '../scripts/audit/live-audit.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail !== undefined ? ': ' + String(detail).slice(0, 400) : '')) } }
const done = () => { console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0) }

console.log('the switch')
let loads = 0
const boom = async () => { loads++; throw new Error('not here') }
check('only the character 1 turns it on', terminalOn({ STP_TERMINAL_NEXT: '1' }) && [undefined, '', '0', 'true', 'on', ' 1', '1 ', '01'].every((v) => !terminalOn({ STP_TERMINAL_NEXT: v })))
check('off, nothing is loaded', await loadTerminal({}, () => {}, boom) === null && await loadTerminal({ STP_TERMINAL_NEXT: 'true' }, () => {}, boom) === null && loads === 0, loads)
{
  /** @type {string[]} */
  const said = []
  check('modules that cannot be loaded leave it off, said in the log', await loadTerminal({ STP_TERMINAL_NEXT: '1' }, (l) => said.push(l), boom) === null && said.length === 1 && /stays off/.test(said[0]))
  const web = fs.readFileSync(new URL('./stocks-web.mjs', import.meta.url), 'utf8')
  check('the server goes by the switch and never imports the modules itself', /terminal: await loadTerminal\(\) \}\)/.test(web) && /\n {2}terminal = null,\n/.test(web) && !/stocks-terminal-(check|next-page)\.ts'/.test(web))
}
{
  /** @type {string[]} */
  const said = []
  /** @type {number[]} */
  const attempts = []
  /** @type {number[]} */
  const sent = []
  let t = 5_000_000, broken = 2
  const parts = /** @type {any} */ ({ send: (/** @type {unknown} */ _, /** @type {number} */ status) => sent.push(status) })
  const route = createFieldRoute(parts, (l) => said.push(l), async (n) => {
    attempts.push(n)
    if (broken-- > 0) throw new Error('not yet')
    return { createTerminalCheckRoute: () => async () => 'ran' }
  }, () => t)
  const ask = () => route(/** @type {any} */ ({}), /** @type {any} */ ({}), new URL('http://x/'))
  await ask(); await ask(); t += RETRY_LOAD_MS - 1; await ask()
  check('a field whose module did not load is the 404, and is not asked for again at once', sent.join() === '404,404,404' && attempts.join() === '0', sent.join() + ' / ' + attempts.join())
  t += 1; await ask(); t += RETRY_LOAD_MS
  check('a later request loads it again, and the field answers', await ask() === 'ran' && await ask() === 'ran' && attempts.join() === '0,1,2', attempts.join())
  check('the failure is said once in the log', said.length === 1 && /amount field is off: not yet/.test(said[0]), said.join(' | '))
}
if (RUNS_TYPESCRIPT) check('a second attempt asks Node for the module under another address, and gets it', typeof (await loadCheck(1)).createTerminalCheckRoute === 'function' && (await loadCheck(1)) !== (await loadCheck(0)))
const T = await loadTerminal({ STP_TERMINAL_NEXT: '1' }, () => {})
if (!RUNS_TYPESCRIPT || !T) { check('with a Node that runs no TypeScript it stays off', !RUNS_TYPESCRIPT && T === null); console.log(`  SKIP the route: its module is TypeScript, run as it is from Node 22.18. This is ${process.version}.`); done(); throw new Error('unreachable') }

console.log('the counts')
{
  let t = 1_000_000
  const l = T.createTerminalLimit({ now: () => t })
  const first = Array.from({ length: 12 }, () => { const r = l.take('a'); t += 1000; return r.ok })
  const no = l.take('a')
  check('twelve in a minute for one address, the thirteenth refused as that address\'s', T.PER_CLIENT === 12 && first.every(Boolean) && !no.ok && no.scope === 'address', JSON.stringify(no))
  check('it says when the oldest leaves the minute', !no.ok && no.retryAfterS === 48, JSON.stringify(no))
  for (let i = 0; i < 50; i++) l.take('a')
  check('a refused call takes no place', l.size() === 12)
  check('another address has its own twelve', Array.from({ length: 12 }, () => l.take('b').ok).every(Boolean))
  const full = l.take('c')
  check('the twenty-fifth on the whole site is refused, as the site\'s', T.PER_SITE === 24 && !full.ok && full.scope === 'site' && full.retryAfterS === 48, JSON.stringify(full))
  t += 47_999
  check('a moment before that time it is still full', !l.take('c').ok)
  t += 1
  check('at that time one place is free, and one only', l.take('c').ok && !l.take('c').ok)
  t += 3_600_000
  check('an hour later nothing is kept of it', l.take('d').ok && l.size() === 1)
  t -= 7_200_000
  check('a clock set back holds nobody', l.take('d').ok && l.size() === 1)
}

console.log('the route')
const ADDR = '0x' + 'ab'.repeat(20)
{
  /** @type {any[]} */
  const ran = []
  /** @type {string[]} */
  const logged = []
  let t = Date.parse('2026-11-08T14:00:00Z')
  let ip = '198.51.100.1'
  /** @type {any} */
  let answer = { status: 200, body: { decision: 'unknown', rules: [] } }
  const route = T.createTerminalCheckRoute({
    checker: { run: async (raw, ctx) => { ran.push({ raw, ctx }); return answer } }, now: () => t, clientIp: () => ip, clientKey, log: (l) => logged.push(l),
    send: (res, status, body, type = 'application/json', headers = {}) => { res.writeHead(status, { 'content-type': type, ...headers }); res.end(JSON.stringify(body)) },
  })
  const server = http.createServer((req, res) => { void route(req, res, new URL(String(req.url), 'http://x')) })
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(null)))
  const base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/`
  /** @param {string} q @param {RequestInit} [o] */
  const ask = async (q, o) => { const r = await fetch(base + q, o); return { status: r.status, h: r.headers, body: await r.json() } }
  const good = `?chain=base&token=${ADDR}&usd=250`

  const ok = await ask(good)
  check('it gives the check\'s own answer, by the same parser, for the server\'s own address', ok.status === 200 && ok.body.decision === 'unknown' && ran.length === 1 && ran[0].raw.usd === '250' && ran[0].raw.token === ADDR && ran[0].ctx.ip === ip && ran[0].ctx.fromText === true, JSON.stringify(ran))
  check('kept by nobody, and open to no other site\'s page', ok.h.get('cache-control') === 'no-store' && ok.h.get('access-control-allow-origin') === null)
  const bad = []
  for (const q of ['', `?chain=base&token=${ADDR}`, `?chain=base&token=NVDA&usd=100`, `${good}&wallet=${ADDR}`, `${good}&max_premium=null`, `${good}&strict=false`, `${good}&signed=1`, `${good}&usd=1`, `?chain=base&token=${ADDR}&usd=0`, `?chain=base&token=${ADDR}&usd=1000001`, `?chain=nowhere&token=${ADDR}&usd=5`]) { const r = await ask(q); if (r.status !== 400 || r.body.code !== 'bad_arguments' || !r.body.error) bad.push(q + ' ' + r.status) }
  check('a ticker, a wallet, a policy, a signature, a field twice or an amount out of bounds is a 400, and nothing is run', bad.length === 0 && ran.length === 1, bad.join())
  // The `fix` must not promise what the field refuses: a ticker is not taken here.
  const fixes = []
  for (const q of [`?chain=base&token=NVDA&usd=100`, `?chain=base&token=${ADDR}&usd=0`]) fixes.push((await ask(q)).body.fix)
  check('the fix asks for a 0x address and promises no ticker', fixes.every((f) => /token as the 0x contract address/.test(f) && !/token as a ticker/.test(f) && /\/api\/find/.test(f)) && ran.length === 1, fixes.join(' | '))
  check('any other method is a 405', (await ask(good, { method: 'POST' })).status === 405 && ran.length === 1)

  for (let i = 0; i < 11; i++) await ask(good)
  t += 20_000
  const no = await ask(good, { headers: { 'x-forwarded-for': '203.0.113.9', 'x-pos-key': 'made-up', 'user-agent': 'the page' } })
  check('refusals took no place, and the thirteenth check is a 429 whatever its headers say', ran.length === 12 && no.status === 429, `${ran.length} ${no.status}`)
  check('the refusal says whose limit, how long and until when', no.body.code === 'rate_limited' && no.body.action === 'ask_again_later' && no.body.limit === 'address' && no.body.retry_after_s === 40 && no.body.retry_at === '2026-11-08T14:01:00.000Z' && no.h.get('retry-after') === '40', JSON.stringify(no.body))
  ip = '2001:db8:1:200::1'
  for (let i = 0; i < 6; i++) await ask(good)
  ip = '2001:db8:1:2ff::9'
  for (let i = 0; i < 6; i++) await ask(good)
  const six = await ask(good)
  check('one IPv6 customer (a /56) is one client', ran.length === 24 && six.status === 429 && six.body.limit === 'address', JSON.stringify(six.body))
  ip = '198.51.100.7'
  const site = await ask(good)
  check('a new address past the site\'s twenty-four is refused, and told it is everyone\'s', site.status === 429 && site.body.limit === 'site' && ran.length === 24, JSON.stringify(site.body))
  t += 61_000
  answer = { status: 503, busy: true, body: { error: 'busy' }, headers: { 'retry-after': '7' } }
  const busy = await ask(good)
  check('a busy source stays a 503 with its own wait', busy.status === 503 && busy.h.get('retry-after') === '7')
  check('nothing is logged while the day runs', logged.length === 0, logged.join())
  t += 86_400_000
  await ask(good)
  await ask(good)
  check('once a day, one line with the number of refusals and no address', logged.join('|') === '[terminal] 2026-11-08: 3 amount checks refused by the field\'s limit', logged.join('|'))
  await new Promise((r) => server.close(() => r(null)))
}

console.log('on the site')
{
  const { options, clean } = compareWorld()
  const make = /** @type {(o: any) => any} */ (createStocksWeb)
  /** @param {any} extra */
  const up = async (extra) => {
    const app = make({ ...options, ...extra }), { port } = await app.start(0, '127.0.0.1')
    return { app, ask: async (/** @type {string} */ p, ip = '198.51.100.1', o = {}) => { const r = await fetch(`http://127.0.0.1:${port}/stocks${p}`, { ...o, headers: { accept: 'application/json', 'x-real-ip': ip } }); return { status: r.status, body: await r.text() } } }
  }
  const off = await up({}), on = await up({ terminal: T })
  try {
    const q = `?chain=base&token=${ADDR}&usd=100`, field = '/api/terminal_check' + q, api = '/api/check_before_buy' + q
    const a = await off.ask(field)
    check('with the preview off the field still answers: the home page asks it', a.status === 200 && JSON.parse(a.body).decision !== undefined, a.status + ' ' + a.body.slice(0, 200))
    // The live audit asks every route once a run (scripts/audit/live-audit.mjs): its question must hold on either side.
    const probes = ROUTE_PROBES['/api/terminal_check'] ?? [], held = []
    for (const p of probes) for (const site of [off, on]) { const r = await site.ask(p.path, '198.51.100.98'); held.push(p.expect.includes(r.status) && (p.codes ?? []).includes(JSON.parse(r.body).code) && !p.quote) }
    check('the live audit asks it without a quote, and its answer is the expected one with the switch off and on', held.length >= 2 && held.every(Boolean), held.join())
    const named = []
    for (const p of ['/sitemap.xml', '/llms.txt', '/llms-full.txt', '/openapi.json', '/docs/reference/http-api.md']) if (/terminal_check|terminal-next(?!\.|-)/.test((await on.ask(p, '198.51.100.99')).body)) named.push(p)
    check('no page, map or list names it, with the switch on either', named.length === 0, named.join())
    /** @param {string} p @param {number} n @param {string} ip */
    const many = async (p, n, ip) => { const s = []; for (let i = 0; i < n; i++) s.push((await on.ask(p, ip)).status); return s }
    const f = await many(field, 13, '198.51.100.1')
    check('twelve checks answered on the site, the thirteenth refused', f.slice(0, 12).every((s) => s === 200) && f[12] === 429, f.join())
    const agent = await many(api, 7, '198.51.100.1')
    check('an agent at that address still has its whole free minute', agent.slice(0, 6).every((s) => s === 200) && agent[6] === 429, agent.join())
    const spent = await many(api, 7, '198.51.100.2')
    check('and a spent free minute leaves the field its own', spent[6] === 429 && (await on.ask(field, '198.51.100.2')).status === 200, spent.join())
  } finally { await off.app.stop(); await on.app.stop(); clean() }
}
done()
