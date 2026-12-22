// apps/payment-context.test.mjs: what each x402 payment was for (apps/payment-context.mjs, owner, 22.12). The record
// keeps a trigger (a route template or MCP tool), a client family (never the User-Agent), the payer's last four hex
// characters, the public transaction and a pass's use counters; never an IP or a client key. A pass's end line goes to
// the outbox once, across restarts too. A stand-in payment module drives the site end to end, so this runs everywhere.
//
// Run: node apps/payment-context.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { createPaymentContext, clientFamily, CLIENT_FAMILIES, recordOf, endRefOf, readRecords, writeRecords, receiptOf, KEEP_DAYS, triggerOf, routeOfPath, ROUTES, MCP_METHODS } from './payment-context.mjs'
import { paidEvent, paidText, sendPaid, appendPaid, MAX_PER_RUN, CLIENT_FAMILIES as ALERT_FAMILIES } from '../scripts/stocks/paid-alert.mjs'
import { MCP_TOOLS, isPayName } from '../scripts/lib/payment-names.mjs'
import { TOOL_ORDER } from './stocks-mcp-http.mjs'
import { FIRST_PARTY_PAYERS } from './base-rpc.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const NOW = Date.parse('2026-12-22T12:00:00Z')
const TX = '0x' + 'ab'.repeat(32)
const PAYER = '0x' + '5c'.repeat(18) + '9e1f'
const IP = '203.0.113.77'
const KEY = IP // a client key is the IP for IPv4
const UA = 'x402-fetch/0.6.1 node/22 (ua-secret-marker)'
const ref = (n) => crypto.createHash('sha256').update('ref' + n).digest('hex').slice(0, 32)
const receipt = (tx = TX, payer = PAYER) => Buffer.from(JSON.stringify({ success: true, transaction: tx, network: 'base', payer })).toString('base64')
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pay-ctx-'))
// The outbox's directory is the host's (shared by group, made by tmpfiles), never made by appendPaid: a test makes it.
const outboxIn = (...parts) => { const f = path.join(...parts, 'outbox.jsonl'); fs.mkdirSync(path.dirname(f), { recursive: true }); return f }
const readLines = (f) => { try { return fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) } catch (_) { return [] } }

console.log('the client family: a closed list, from fixtures')
{
  const fixtures = [
    ['x402-fetch/0.6.1', 'x402-fetch'], ['@x402/fetch x402-fetch node', 'x402-fetch'], ['x402-axios/1.0 axios/1.7.2', 'x402-axios'],
    ['x402-python/0.2 python-httpx/0.27', 'x402-python'], ['my-agent x402/1.0', 'x402-other'],
    ['Claude-User (claude-code/2.1; +https://support.anthropic.com/)', 'mcp-client'], ['mcp-remote/0.1.18', 'mcp-client'], ['Cursor/1.2 (mcp)', 'mcp-client'], ['smithery/1.0', 'mcp-client'],
    ['python-httpx/0.27.0', 'python-httpx'], ['python-requests/2.32.3', 'python-requests'], ['Python/3.11 aiohttp/3.9.5', 'python-aiohttp'], ['Python-urllib/3.12', 'python-other'],
    ['node', 'node-fetch'], ['node-fetch/1.0 (+https://github.com/bitinn/node-fetch)', 'node-fetch'], ['undici', 'node-fetch'], ['axios/1.7.2', 'axios'],
    ['Go-http-client/2.0', 'go-http'], ['curl/8.5.0', 'curl'], ['Wget/1.21.4', 'wget'],
    ['Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'bot'], ['Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/120.0 Safari/537.36', 'bot'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'browser'],
    ['', 'none'], [undefined, 'none'], ['   ', 'none'], ['SomethingElse/1.0', 'other'], ['x'.repeat(5000), 'other'],
  ]
  const wrong = fixtures.filter(([ua, want]) => clientFamily(ua) !== want).map(([ua, want]) => `${String(ua).slice(0, 40)} → ${clientFamily(ua)} (want ${want})`)
  check('every fixture maps to its family', wrong.length === 0, wrong.join('; '))
  check('every answer is one of the closed list, for anything thrown at it', [null, 42, {}, [], 'a\nb', '<script>', 'Mozilla/5.0'].every((x) => CLIENT_FAMILIES.includes(clientFamily(x))))
  check('the alert checks the same family list as the site, and the same names (scripts/lib/payment-names.mjs)', JSON.stringify(ALERT_FAMILIES) === JSON.stringify(CLIENT_FAMILIES) && fs.readFileSync(new URL('../scripts/stocks/paid-alert.mjs', import.meta.url), 'utf8').includes("import { isPayName } from '../lib/payment-names.mjs'"))
  check('the MCP tools named are the server\'s own, in its order', JSON.stringify(MCP_TOOLS) === JSON.stringify(TOOL_ORDER), TOOL_ORDER.filter((t) => !MCP_TOOLS.includes(t)).join())
}

console.log('the trigger: a template, never a value')
{
  check('our routes, families, MCP methods and tools pass', ['/api/simulate', '/api/list/:name', 'mcp:scan_wallet', 'mcp:tools/list', 'mcp:logging/setLevel', '/api/history/series', 'other', 'mcp:other'].every((t) => triggerOf(t) === t))
  // Review of #708, round 3: every sink takes only the names of the shared list. A raw path handed straight to run or
  // use is dropped, never kept or said.
  const raws = ['/api/claim-airdrop.example.com', '/api/token/:address', '/x', 'mcp:made_up', 'mcp:tools/list.example.com', '/api/find/', 'Mozilla']
  check('a name off the list is refused by every check (the site\'s and the alert\'s)', raws.every((t) => triggerOf(t) === null && !isPayName(t)))
  {
    const c = createPaymentContext({ now: () => NOW, timers: false })
    const line = await c.run({ trigger: '/api/claim-airdrop.example.com', ua: 'curl/8', key: KEY }, async () => { const l = c.onPaid({ ref: ref(500), atomic: '10000', passMinutes: 10, passRate: 600, via: 'cdp', at: new Date(NOW).toISOString() }); c.settled({ ok: true, header: receipt() }, { until: NOW + 600e3 }); return l })
    c.use(KEY, '/evil.example.com', 1, NOW + 600e3); c.use(KEY, 'mcp:made_up', 1, NOW + 600e3)
    const r = c.records()[0]
    check('...a raw path given straight to run is no trigger, and to use is counted as other', r.trigger === null && !('trigger' in line) && JSON.stringify(Object.keys(r.routes)) === '["other"]' && r.routes.other === 2 && !JSON.stringify(r).includes('example.com'), JSON.stringify(r))
    check('...and recordOf drops a raw route from a record read back', JSON.stringify(Object.keys(recordOf({ ...r, routes: { '/evil.example.com': 3, '/api/find': 1 } }).routes)) === '["/api/find"]')
    const ev = paidEvent({ kind: 'payment_end', ref: endRefOf(ref(500)), paid_ref: ref(500), at: new Date(NOW).toISOString(), offer: 'pass', used: 2, calls: 2, routes: [['/evil.example.com', 1], ['/api/find', 1]] })
    check('...and the alert drops it from an end line', ev && JSON.stringify(ev.routes) === '[["/api/find",1]]' && !paidText(ev).includes('example.com'))
  }
  check('a query, an address, a space or a quote never pass', ['/api/find?q=nvda', '/api/token/0x' + 'aa'.repeat(20) + '?x', 'mcp:Scan Wallet', '/api/"x"', 'simulate', '/api/' + 'a'.repeat(200)].every((t) => triggerOf(t) === null))
  // Review of #708: a path the caller chose is never kept, nor sent to Telegram where it would be a link.
  check('a path the router does not serve is `other`, never the path', ['/api/claim-airdrop.example.com', '/api/find.example.com', '/api/x/y/z', '/evil', '/api/agent-test-x', '', '/api/list'].every((p) => routeOfPath(p) === 'other'), ['/api/claim-airdrop.example.com', '/api/list'].map(routeOfPath).join())
  check('...a route it serves is itself, a family with a caller\'s value is its template', routeOfPath('/api/find') === '/api/find' && routeOfPath('/api/simulate/') === '/api/simulate' && routeOfPath('/api/list/' + 'aa'.repeat(20)) === '/api/list/:name' && routeOfPath('/api/agent-test/at_123') === '/api/agent-test/:id' && routeOfPath('/mcp') === '/mcp')
  const web = fs.readFileSync(new URL('./stocks-web.mjs', import.meta.url), 'utf8')
  const served = [...new Set([...web.matchAll(/sub === '(\/api[a-z0-9_/.-]*)'/g)].map((m) => m[1]))]
  check('every API route the router matches by name is on the list (so a new route is not counted as other)', served.length >= 20 && served.every((r) => ROUTES.includes(r)), served.filter((r) => !ROUTES.includes(r)).join())
  check('the MCP methods are a closed list of the protocol\'s own', MCP_METHODS.includes('tools/call') && MCP_METHODS.includes('initialize') && MCP_METHODS.every((m) => /^[a-z]+(\/[a-zA-Z]+)*$/.test(m)))
}

console.log('the record: no raw UA, no IP or client key, last four only')
{
  const dir = tmpDir(), file = path.join(dir, 'x402', 'payments.json'), outbox = outboxIn(dir, 'paid')
  let t = NOW
  const ctx = createPaymentContext({ file, outbox, own: [], now: () => t, timers: false })
  const R = ref(1)
  const line = await ctx.run({ trigger: '/api/simulate', ua: UA, key: KEY }, async () => {
    const l = ctx.onPaid({ ref: R, atomic: '10000', passMinutes: 10, passRate: 600, via: 'cdp', at: new Date(t).toISOString() })
    ctx.settled({ ok: true, header: receipt() }, { until: t + 600e3 })
    return l
  })
  check('the payment line gains the trigger and the client family', line.trigger === '/api/simulate' && line.client === 'x402-fetch', JSON.stringify(line))
  check('a new file is written once on start, not clean, and the paid request itself writes nothing (the tick does)', readRecords(file).records.length === 0 && readRecords(file).clean === false)
  ctx.tick()
  const raw = fs.readFileSync(file, 'utf8')
  const rec = JSON.parse(raw).records[0]
  check('the record keeps time, price, kind, trigger, family, payer last four and the transaction', rec.ref === R && rec.kind === 'pass' && rec.price_atomic === '10000' && rec.trigger === '/api/simulate' && rec.client === 'x402-fetch' && rec.payer4 === '9e1f' && rec.tx === TX && rec.total === 6000, raw)
  check('no raw User-Agent in the file', !raw.includes('ua-secret-marker') && !raw.includes('x402-fetch/0.6.1'))
  check('no IP and no client key in the file', !raw.includes(IP) && !raw.includes('203.0.113'))
  check('the payer: its last four only, never more of it', !raw.includes(PAYER.slice(2)) && !raw.includes(PAYER.slice(-5)) && !raw.includes('5c5c'))
  check('recordOf drops any field it does not know (a key, an ip, a ua slipped in)', JSON.stringify(recordOf({ ...rec, key: IP, ip: IP, ua: UA, clientKey: IP, payer: PAYER })) === JSON.stringify(recordOf(rec)))
  check('recordOf keeps no raw User-Agent as a client', recordOf({ ...rec, client: UA }).client === null && recordOf({ ...rec, client: 'Mozilla/5.0' }).client === null)
  check('recordOf keeps no payer tail longer than four', recordOf({ ...rec, payer4: '59e1f' }).payer4 === null)
  if (process.platform !== 'win32') {
    check('the file is 0600 and its directory 0700', (fs.statSync(file).mode & 0o777) === 0o600 && (fs.statSync(path.dirname(file)).mode & 0o777) === 0o700)
  }
  // Use: units and calls per route while the pass is live.
  ctx.use(KEY, '/api/simulate', 10, t + 600e3)
  ctx.use(KEY, '/api/simulate', 10, t + 600e3)
  ctx.use(KEY, 'mcp:scan_wallet', 5, t + 600e3)
  ctx.use(KEY, '/api/find?q=secret', 1, t + 600e3)
  ctx.use('198.51.100.1', '/api/simulate', 99, 0)
  let r1 = ctx.records()[0]
  check('a live pass counts units and calls per route; a query never becomes a route', r1.units === 26 && r1.calls === 4 && r1.routes['/api/simulate'] === 2 && r1.routes['mcp:scan_wallet'] === 1 && r1.routes.other === 1 && !JSON.stringify(r1).includes('secret'), JSON.stringify(r1))
  ctx.tick()
  check('...nothing is said before the pass ends', readLines(outbox).length === 0)
  t += 600e3
  ctx.tick(); ctx.tick(); t += 60e3; ctx.tick()
  const lines = readLines(outbox)
  check('a pass\'s end line is sent once, however many ticks follow', lines.length === 1 && lines[0].kind === 'payment_end' && lines[0].paid_ref === R && lines[0].ref === endRefOf(R) && lines[0].used === 26 && lines[0].total === 6000, JSON.stringify(lines))
  const ev = paidEvent(lines[0])
  check('...it is an event the alert takes, and its text says what the pass was used for', ev && paidText(ev).includes('Pass ended: used 26 of 6000 units over 4 calls: 2 simulate, 1 mcp scan_wallet, 1 other. Client: x402-fetch. Payment ref ' + R), ev && paidText(ev))
  check('...and the record says sent', ctx.records()[0].end === 'sent')
  ctx.use(KEY, '/api/simulate', 10, 0)
  check('...a call after the end counts nothing more', ctx.records()[0].units === 26)
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('first-party payers are marked own')
{
  const dir = tmpDir(), file = path.join(dir, 'payments.json')
  const ctx = createPaymentContext({ file, own: FIRST_PARTY_PAYERS.map((p) => p.wallet), now: () => NOW, timers: false })
  await ctx.run({ trigger: '/api/pass', ua: 'curl/8', key: KEY }, async () => { ctx.onPaid({ ref: ref(2), atomic: '10000', passMinutes: 10, passRate: 600, via: 'own', at: new Date(NOW).toISOString() }); ctx.settled({ ok: true, header: receipt(TX, FIRST_PARTY_PAYERS[0].wallet) }, { until: NOW + 600e3 }) })
  ctx.tick()
  const r = ctx.records()[0]
  check('a payment from a FIRST_PARTY_PAYERS wallet is own, and still only its last four', r.own === true && r.payer4 === FIRST_PARTY_PAYERS[0].wallet.slice(-4) && !fs.readFileSync(file, 'utf8').includes(FIRST_PARTY_PAYERS[0].wallet.slice(2, 30)))
  const ev = paidEvent({ kind: 'payment_end', ref: endRefOf(ref(2)), paid_ref: ref(2), at: new Date(NOW).toISOString(), offer: 'pass', used: 0, total: 6000, calls: 0, routes: [], client: 'curl', own: true })
  check('...and its end line says our own wallet', ev && paidText(ev).includes('Client: curl, our own wallet'), ev && paidText(ev))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('restart safety: a pass that ends during a restart gets its line once, or none, never twice')
{
  const dir = tmpDir(), file = path.join(dir, 'payments.json'), outbox = outboxIn(dir)
  let t = NOW
  const a = createPaymentContext({ file, outbox, now: () => t, timers: false })
  const R = ref(3)
  await a.run({ trigger: '/api/simulate', ua: 'python-httpx/0.27', key: KEY }, async () => { a.onPaid({ ref: R, atomic: '10000', passMinutes: 10, passRate: 600, via: 'cdp', at: new Date(t).toISOString() }); a.settled({ ok: true, header: receipt() }, { until: t + 600e3 }) })
  a.use(KEY, '/api/simulate', 10, t + 600e3)
  a.tick() // the counters written, as the timer does
  a.use(KEY, '/api/simulate', 10, t + 600e3) // lost: the process dies before the next tick (no stop)
  t += 900e3 // the pass ended while the process was down
  const b = createPaymentContext({ file, outbox, now: () => t, timers: false })
  let lines = readLines(outbox)
  check('a pass that ended during an unclean restart gets its line on start, marked partial, with what was written', lines.length === 1 && lines[0].paid_ref === R && lines[0].partial === true && lines[0].used === 10, JSON.stringify(lines))
  check('...the text says it was counted up to a restart', paidText(paidEvent(lines[0])).includes('counted up to a restart'))
  b.tick()
  createPaymentContext({ file, outbox, now: () => t, timers: false }).tick()
  check('...a further tick or restart never sends it again', readLines(outbox).length === 1)

  // A clean stop: a pass still live is found again by its end time, and its line is not partial.
  const R2 = ref(4)
  const until2 = t + 600e3
  await b.run({ trigger: 'mcp:simulate_buy', ua: 'Claude-User', key: KEY }, async () => { b.onPaid({ ref: R2, atomic: '10000', passMinutes: 10, passRate: 600, via: 'cdp', at: new Date(t).toISOString() }); b.settled({ ok: true, header: receipt() }, { until: until2 }) })
  b.use(KEY, 'mcp:simulate_buy', 10, until2)
  b.stop()
  t += 60e3
  const c = createPaymentContext({ file, outbox, now: () => t, timers: false })
  c.use(KEY, 'mcp:simulate_buy', 10, until2) // the module's passUntil for the key, the same end time
  c.use('198.51.100.9', 'mcp:simulate_buy', 10, until2 + 1) // another caller, another end time: not this pass
  t = until2 + 1
  c.tick()
  lines = readLines(outbox)
  const l2 = lines.find((l) => l.paid_ref === R2)
  check('after a clean restart a live pass is found again by its end time and its line is whole', l2 && l2.used === 20 && l2.calls === 2 && !l2.partial && l2.client === 'mcp-client', JSON.stringify(l2))
  check('...one line for it', lines.filter((l) => l.paid_ref === R2).length === 1)
  check('the records file names no key after all of it', !fs.readFileSync(file, 'utf8').includes(KEY) && !fs.readFileSync(file, 'utf8').includes('198.51.100'))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('a record that cannot be written sends nothing; an outbox that refuses is never tried again')
{
  const dir = tmpDir(), file = path.join(dir, 'payments.json'), outbox = outboxIn(dir)
  let t = NOW, broken = false
  const said = []
  const ctx = createPaymentContext({ file, outbox, now: () => t, timers: false, log: (m) => said.push(m), write: (f, r, o) => { if (broken) throw Object.assign(new Error('full'), { code: 'ENOSPC' }); return writeRecords(f, r, o) } })
  await ctx.run({ trigger: '/api/pass', ua: 'curl/8', key: KEY }, async () => { ctx.onPaid({ ref: ref(5), atomic: '10000', passMinutes: 10, passRate: 600, via: 'cdp', at: new Date(t).toISOString() }); ctx.settled({ ok: true, header: receipt() }, { until: t + 600e3 }) })
  broken = true
  t += 700e3
  ctx.tick(); ctx.tick()
  check('with the record unwritable, no end line goes out, and it is said once', readLines(outbox).length === 0 && said.filter((m) => m.includes('could not be written')).length === 1, said.join(' | '))
  broken = false
  ctx.tick(); ctx.tick()
  check('...once it can be written, the line goes, once', readLines(outbox).length === 1)
  // An outbox that refuses the line: marked unsent, never retried.
  let appended = 0
  const d = createPaymentContext({ file: path.join(dir, 'p2.json'), outbox, now: () => t, timers: false, log: (m) => said.push(m), append: () => { appended++; return false } })
  await d.run({ trigger: '/api/pass', ua: 'curl/8', key: KEY }, async () => { d.onPaid({ ref: ref(6), atomic: '10000', passMinutes: 10, passRate: 600, via: 'cdp', at: new Date(t).toISOString() }); d.settled({ ok: true, header: receipt() }, { until: t + 600e3 }) })
  t += 700e3
  d.tick(); d.tick(); createPaymentContext({ file: path.join(dir, 'p2.json'), outbox, now: () => t, timers: false, append: () => { appended++; return false } }).tick()
  check('an outbox that refuses the end line: tried once, marked unsent, never again (a restart included)', appended === 1 && d.records()[0].end === 'unsent' && said.some((m) => m.includes('ALERT the end line of payment ref ' + ref(6))), String(appended))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('many passes ending on one tick: one write, then their lines')
{
  const dir = tmpDir(), file = path.join(dir, 'payments.json'), outbox = outboxIn(dir)
  let t = NOW, writes = 0
  const ctx = createPaymentContext({ file, outbox, now: () => t, timers: false, write: (f, r, o) => { writes++; return writeRecords(f, r, o) } })
  for (let i = 0; i < 5; i++) await ctx.run({ trigger: '/api/pass', ua: 'curl/8', key: 'k' + i }, async () => { ctx.onPaid({ ref: ref(600 + i), atomic: '10000', passMinutes: 10, passRate: 600, via: 'cdp', at: new Date(t).toISOString() }); ctx.settled({ ok: true, header: receipt() }, { until: t + 600e3 }) })
  ctx.tick()
  t += 601e3
  writes = 0
  ctx.tick()
  const lines = readLines(outbox)
  check('five passes ending together are written once and said once each', writes === 1 && lines.length === 5 && new Set(lines.map((l) => l.paid_ref)).size === 5 && ctx.records().every((r) => r.end === 'sent'), `writes ${writes}, lines ${lines.length}`)
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('a key30 or case payment: one line, how its request was answered')
{
  const dir = tmpDir(), file = path.join(dir, 'payments.json'), outbox = outboxIn(dir)
  let t = NOW
  const ctx = createPaymentContext({ file, outbox, now: () => t, timers: false })
  const R = ref(7)
  await ctx.run({ trigger: '/api/key30', ua: 'python-requests/2.32', key: KEY }, async () => { ctx.onPaid({ ref: R, atomic: '50000000', offer: 'key30', via: 'own', at: new Date(t).toISOString() }); ctx.settled({ ok: true, header: receipt(), offer: 'key30', ref: R, payer: PAYER }, { until: 0 }) })
  check('a key30 payment is kind key30, with no window', ctx.records()[0].kind === 'key30' && !('until' in ctx.records()[0]))
  ctx.answered(R, 200); ctx.answered(R, 200)
  check('...its answer writes and says nothing on the request path', readLines(outbox).length === 0)
  ctx.tick(); ctx.tick()
  let lines = readLines(outbox)
  check('...its one line says the request was answered 200', lines.length === 1 && paidText(paidEvent(lines[0])).includes('30-day key payment: the paid request was answered 200. Client: python-requests'), lines[0] && paidText(paidEvent(lines[0])))
  const R2 = ref(8)
  await ctx.run({ trigger: '/api/key30', ua: 'curl/8', key: KEY }, async () => { ctx.onPaid({ ref: R2, atomic: '50000000', offer: 'key30', via: 'own', at: new Date(t).toISOString() }) })
  ctx.stop()
  t += 60e3
  const after = createPaymentContext({ file, outbox, now: () => t, timers: false })
  check('one whose answer was not seen before a restart is marked lost, and nothing is said', after.records().find((r) => r.ref === R2).end === 'lost' && readLines(outbox).length === 1)
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('360 days, then gone; a file not ours is never overwritten')
{
  const dir = tmpDir(), file = path.join(dir, 'payments.json')
  writeRecords(file, [recordOf({ ref: ref(9), at: new Date(NOW - (KEEP_DAYS + 1) * 864e5).toISOString(), kind: 'pass', end: 'sent', units: 1, calls: 1, routes: {} }), recordOf({ ref: ref(10), at: new Date(NOW - 10 * 864e5).toISOString(), kind: 'pass', end: 'sent', units: 1, calls: 1, routes: {} })], { clean: true })
  const ctx = createPaymentContext({ file, now: () => NOW, timers: false })
  check('a file left by a clean stop is marked not clean once the process starts', readRecords(file).clean === false)
  ctx.tick()
  check(`a record older than ${KEEP_DAYS} days is pruned; a younger one stays`, readRecords(file).records.map((r) => r.ref).join() === ref(10))
  fs.writeFileSync(file, 'not json')
  const said = []
  const bad = createPaymentContext({ file, now: () => NOW, timers: false, log: (m) => said.push(m) })
  await bad.run({ trigger: '/api/pass', ua: 'curl/8', key: KEY }, async () => { bad.onPaid({ ref: ref(11), atomic: '10000', passMinutes: 10, passRate: 600, via: 'cdp', at: new Date(NOW).toISOString() }) })
  check('an unreadable file is left as it is, and the payments are kept in memory', fs.readFileSync(file, 'utf8') === 'not json' && bad.readOnly() === true && bad.records().length === 1 && said.some((m) => m.includes('could not be read')))
  let linked = false
  try { fs.rmSync(file); fs.writeFileSync(path.join(dir, 'elsewhere.json'), '{"records":[]}'); fs.symlinkSync(path.join(dir, 'elsewhere.json'), file); linked = true } catch (_) {}
  if (linked) {
    const viaLink = createPaymentContext({ file, now: () => NOW, timers: false })
    check('a link in place of the file is refused, never read or written through', viaLink.readOnly() === true)
  }
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('a settlement answered pending and granted later, outside the request, keeps its trigger')
{
  const TX2 = '0x' + 'cd'.repeat(32), R = ref(13)
  const ctx = createPaymentContext({ now: () => NOW, timers: false, refOfTx: (tx) => (tx === TX2 ? R : null) })
  await ctx.run({ trigger: '/api/history/series', ua: 'python-httpx/0.27', key: KEY }, async () => { ctx.pending({ ok: false, pending: true, header: Buffer.from(JSON.stringify({ success: false, pending: true, transaction: TX2 })).toString('base64') }) })
  const line = ctx.onPaid({ ref: R, atomic: '10000', passMinutes: 10, passRate: 600, via: 'late', at: new Date(NOW).toISOString() })
  const r = ctx.records()[0]
  check('a late history-series settlement is labelled history, with its trigger and client', r.kind === 'history' && r.trigger === '/api/history/series' && r.client === 'python-httpx' && line.trigger === '/api/history/series', JSON.stringify(r))
  const other = createPaymentContext({ now: () => NOW, timers: false, refOfTx: () => null })
  other.onPaid({ ref: ref(14), atomic: '10000', passMinutes: 10, passRate: 600, via: 'late', at: new Date(NOW).toISOString() })
  check('...and a grant nothing names stays a pass with no trigger, never a guess', other.records()[0].kind === 'pass' && other.records()[0].trigger === null)
}

console.log('Telegram: payment lines go before end lines when a run is full')
{
  const dir = tmpDir(), outbox = outboxIn(dir), state = path.join(dir, 'sent.json')
  const at = new Date(NOW).toISOString()
  for (let i = 0; i < MAX_PER_RUN; i++) appendPaid(outbox, { kind: 'payment_end', ref: endRefOf(ref(200 + i)), paid_ref: ref(200 + i), at, offer: 'pass', used: 1, total: 6000, calls: 1, routes: [['/api/find', 1]] })
  for (let i = 0; i < 3; i++) appendPaid(outbox, { ref: ref(300 + i), atomic: '10000', passMinutes: 10, passRate: 600, via: 'cdp', at })
  const texts = []
  await sendPaid({ outbox, state, now: () => NOW, send: async (t) => { texts.push(t); return { ok: true } }, log: () => {} })
  check('a full run sends the waiting payments first; end lines wait for the next run', texts.length === MAX_PER_RUN && texts.slice(0, 3).every((t) => t.includes('Payment received')), texts.slice(0, 4).map((t) => t.slice(0, 30)).join(' | '))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('the receipt: transaction and payer read from the module\'s answer, nothing else')
{
  check('a v1 receipt gives both', JSON.stringify(receiptOf({ header: receipt() })) === JSON.stringify({ tx: TX, payer: PAYER }))
  check('junk gives neither', JSON.stringify(receiptOf({ header: 'junk' })) === JSON.stringify({ tx: null, payer: null }))
}

console.log('the outbox lines: a trigger or client off the list is dropped, the line kept')
{
  const base = { ref: ref(12), atomic: '10000', passMinutes: 10, passRate: 600, via: 'cdp', at: new Date(NOW).toISOString() }
  const e = paidEvent({ ...base, trigger: '/api/find?q=0x' + 'aa'.repeat(20), client: 'Mozilla/5.0 full string' })
  check('a query in the trigger and a raw UA as client are both dropped', e && !('trigger' in e) && !('client' in e))
  const ok = paidEvent({ ...base, trigger: '/api/simulate', client: 'x402-fetch' })
  check('...a template and a family are said on the first line', paidText(ok).endsWith(`ref ${ref(12)}. Trigger: /api/simulate. Client: x402-fetch`), paidText(ok))
  check('an end line with the payment\'s own ref as its ref is refused (it would hide the first line)', paidEvent({ kind: 'payment_end', ref: ref(12), paid_ref: ref(12), at: base.at, offer: 'pass', used: 1, calls: 1, routes: [] }) === null)
}

console.log('end to end: the site, a stand-in module, a paid simulate and the pass\'s use')
{
  const tmp = tmpDir()
  const roots = { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }
  for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
  const X = '0x' + 'aa'.repeat(20)
  const fetchImpl = async (url) => {
    if (String(url).startsWith(COINBASE_URL)) return { ok: true, status: 200, json: async () => ({ tokens: [{ contract_address: X, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-22T11:00:00Z', total_supply: '5' }] }) }
    return { ok: false, status: 503, json: async () => ({}) }
  }
  let t = NOW
  const passes = new Map()
  let n = 0
  const x402Module = (opts) => ({
    enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass', settlesV2: 'self',
    pausedUntil: () => 0, passUntil: (k) => passes.get(k) || 0, passActive: (k) => t < (passes.get(k) || 0), passRateOf: () => 600,
    accepts: ({ resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
    purchase: async (header, k) => {
      let p = null
      try { p = JSON.parse(Buffer.from(String(header), 'base64').toString('utf8')) } catch (_) {}
      if (!p || p.x402Version !== 1) return { ok: false, status: 402, error: 'not a payment' }
      await new Promise((r) => setTimeout(r, 5)) // the hook fires after an await, as a settlement's does
      passes.set(k, t + 600e3)
      opts.onPaid({ ref: ref(100 + ++n), atomic: '10000', passMinutes: 10, passRate: 600, via: 'cdp', at: new Date(t).toISOString() })
      return { ok: true, header: receipt() }
    },
  })
  const outbox = outboxIn(tmp, 'paid'), file = path.join(tmp, 'x402', 'payments.json')
  const app = createStocksWeb({ listLocks: false, listingHold: { enabled: false }, roots, now: () => t, fetchImpl, log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module, x402: { paidOutbox: outbox, paymentsFile: file, paymentTimers: false } })
  const { port } = await app.start(0, '127.0.0.1')
  const hit = (p, opts = {}) => fetch(`http://127.0.0.1:${port}${p}`, opts)
  const headers = { 'x-real-ip': IP, 'user-agent': UA }
  const payment = () => Buffer.from(JSON.stringify({ x402Version: 1, scheme: 'exact', network: 'base', payload: { nonce: crypto.randomBytes(16).toString('hex') } })).toString('base64')
  try {
    for (let i = 0; i < 61; i++) await hit('/stocks/api/find?chain=base&q=nvda', { headers })
    const paid = await hit('/stocks/api/find?chain=base&q=secretquery', { headers: { ...headers, 'x-payment': payment() } })
    check('a request past the free minute with a payment is answered', paid.status === 200, String(paid.status))
    const first = readLines(outbox)
    check('the payment line names the route template and the client family, never the query', first.length === 1 && first[0].trigger === '/api/find' && first[0].client === 'x402-fetch' && !JSON.stringify(first).includes('secretquery'), JSON.stringify(first))
    await hit('/stocks/mcp', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_data_freshness', arguments: {} } }) })
    await hit('/stocks/mcp', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'no_such_tool_0xabc', arguments: {} } }) })
    await hit('/stocks/mcp', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'evil/claim.example.com', params: {} }) })
    await hit('/stocks/mcp', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'made_up/method', params: {} }) })
    await hit('/stocks/api/find?chain=base&q=nvda', { headers })
    await hit('/stocks/api/claim-airdrop.example.com', { headers })
    await new Promise((r) => setTimeout(r, 50))
    const rec = app.payments.records()[0]
    check('the pass counts its calls per route: the paying call, an MCP tool by name, an unknown tool as other', rec && rec.routes['/api/find'] === 2 && rec.routes['mcp:get_data_freshness'] === 1 && rec.routes['mcp:other'] >= 1, JSON.stringify(rec))
    check('...an MCP method off the protocol\'s list and a path the router does not serve are never kept as written', rec && Object.keys(rec.routes).every((k) => k === 'other' || k.startsWith('mcp:') ? ['other', 'mcp:other', 'mcp:get_data_freshness'].includes(k) : ROUTES.includes(k)) && !JSON.stringify(rec).includes('example.com') && !JSON.stringify(rec).includes('made_up'), JSON.stringify(rec.routes))
    check('...with the payer\'s last four and the transaction', rec.payer4 === '9e1f' && rec.tx === TX)
    app.payments.tick()
    const raw = fs.readFileSync(file, 'utf8')
    check('the records file holds no IP, no client key, no User-Agent, no query', !raw.includes(IP) && !raw.includes('ua-secret-marker') && !raw.includes('secretquery') && !raw.includes('no_such_tool'), raw)
    t += 601e3
    app.payments.tick(); app.payments.tick()
    const lines = readLines(outbox)
    check('when the pass ends, one end line: units used of 6000 and the top routes', lines.length === 2 && lines[1].kind === 'payment_end' && lines[1].total === 6000 && lines[1].calls >= 4 && paidText(paidEvent(lines[1])).startsWith('💵 Pass ended: used'), JSON.stringify(lines[1]))
    const boxRaw = fs.readFileSync(outbox, 'utf8'), said = lines.map((l) => paidText(paidEvent(l))).join('\n')
    check('the outbox and the Telegram lines hold no IP, no client key, no User-Agent, no caller path', ![boxRaw, said].some((x) => x.includes(IP) || x.includes('203.0.113') || x.includes('ua-secret-marker') || x.includes('x402-fetch/0.6.1') || x.includes('example.com') || x.includes('secretquery')), said)
  } finally { await app.stop(); fs.rmSync(tmp, { recursive: true, force: true }) }
}

console.log('a payment context that throws never breaks a payment or its answer')
{
  const tmp = tmpDir()
  const roots = { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }
  for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
  const boom = () => { throw new Error('context broken') }
  // Two broken contexts: one whose run throws before the purchase, one that runs it and throws everywhere after.
  const variants = {
    'run throws': () => ({ run: boom, onPaid: boom, settled: boom, pending: boom, use: boom, answered: boom, tick: boom, start: boom, stop: boom, records: () => [] }),
    'every hook throws': () => ({ run: (_, fn) => fn(), onPaid: boom, settled: boom, pending: boom, use: boom, answered: boom, tick: boom, start: boom, stop: boom, records: () => [] }),
  }
  for (const [name, factory] of Object.entries(variants)) {
    const passes = new Map()
    let bought = 0
    const outbox = outboxIn(tmp, name.replace(/ /g, '-'))
    const x402Module = (opts) => ({
      enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass', settlesV2: 'self',
      pausedUntil: () => 0, passUntil: (k) => passes.get(k) || 0, passActive: (k) => NOW < (passes.get(k) || 0), passRateOf: () => 600,
      accepts: ({ resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
      purchase: async (header, k) => { bought++; passes.set(k, NOW + 600e3); opts.onPaid({ ref: ref(400 + bought), atomic: '10000', passMinutes: 10, passRate: 600, via: 'cdp', at: new Date(NOW).toISOString() }); return { ok: true, header: receipt() } },
    })
    const app = createStocksWeb({ listLocks: false, listingHold: { enabled: false }, roots, now: () => NOW, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }), log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module, x402: { paidOutbox: outbox, paymentContext: factory, paymentTimers: false } })
    const { port } = await app.start(0, '127.0.0.1')
    try {
      const pay = Buffer.from(JSON.stringify({ x402Version: 1, payload: { nonce: crypto.randomBytes(16).toString('hex') } })).toString('base64')
      const r = await fetch(`http://127.0.0.1:${port}/stocks/api/pass`, { headers: { 'x-real-ip': '198.51.100.40', 'x-payment': pay } })
      await fetch(`http://127.0.0.1:${port}/stocks/api/status`, { headers: { 'x-real-ip': '198.51.100.40' } })
      check(`${name}: the payment is taken once, answered 200, and its line still reaches the outbox`, r.status === 200 && bought === 1 && readLines(outbox).length === 1, `${r.status} bought ${bought} lines ${readLines(outbox).length}`)
    } finally { await app.stop() }
  }
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
