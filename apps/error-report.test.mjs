// apps/error-report.test.mjs: the errors sent to Sentry (apps/error-report.mjs): what leaves and what never does, the
// caps, off without a DSN, and a failed send that never reaches the request.
//
// Run: node apps/error-report.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createErrorReporter, parseDsn, scrub, pathTemplate, framesOf, eventOf, releaseOf, MAX_PER_MINUTE, FINGERPRINT_MS, MAX_IN_FLIGHT, MAX_SPOOL } from './error-report.mjs'
import { createStocksWeb } from './stocks-web.mjs'

let passed = 0, failed = 0
const made = []
const tmpDir = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); made.push(d); return d }
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

const KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'
const DSN = `https://${KEY}@o4500000000000001.ingest.de.sentry.io/4500000000000002`
const ADDR = '0x' + 'ab'.repeat(20), TX = '0x' + 'cd'.repeat(32), HASH = 'ef'.repeat(32)
// Every one of these would name a buyer, a node, a key or a person: none may appear in anything sent.
const SECRETS = [ADDR, ADDR.slice(2), TX, HASH, 'cd'.repeat(32), 'secretkey1234567890abcdefXYZ12345', '203.0.113.7', '2001:db8::7', 'buyer@example.org', 'wallet=', 'apikey', 'rpc.example-node.io']
const leaks = (s) => SECRETS.filter((x) => String(s).toLowerCase().includes(x.toLowerCase()))

console.log('the DSN')
{
  const d = parseDsn(DSN)
  check('a Sentry DSN gives the envelope endpoint on its own ingest host and the key', d && d.url === 'https://o4500000000000001.ingest.de.sentry.io/api/4500000000000002/envelope/' && d.key === KEY, JSON.stringify(d))
  check('...de.sentry.io itself too', parseDsn(`https://${KEY}@de.sentry.io/12`)?.url === 'https://de.sentry.io/api/12/envelope/')
  check('anything else is off, never a POST elsewhere: http, another host, a look-alike host, junk, empty', [DSN.replace('https', 'http'), `https://${KEY}@example.com/1`, `https://${KEY}@sentry.io.evil.example/1`, `https://${KEY}@evilsentry.io/1`, 'nonsense', '', null, undefined].every((x) => parseDsn(x) === null))
}

console.log('scrub: nothing that names a buyer, a node, a key or a person')
{
  const msg = `swap for ${ADDR} failed (tx ${TX}, list ${HASH}) via https://rpc.example-node.io/v2/secretkey1234567890abcdefXYZ12345?apikey=x from 203.0.113.7 and 2001:db8::7, mail buyer@example.org, GET /api/verify?chain=base&wallet=${ADDR} at 12:01:00`
  const s = scrub(msg)
  check('addresses, transaction and list hashes, URLs with their keys, IPs, e-mail and query strings are gone', leaks(s).length === 0, s)
  check('...each said by its placeholder, and a time of day is left alone', s.includes('0x…') && s.includes('<hex>') && s.includes('<url>') && s.includes('<ip>') && s.includes('<email>') && s.includes('/api/verify') && s.includes('12:01:00'), s)
  check('calldata that carries an address is redacted whole', !scrub('call 0xa9059cbb000000000000000000000000' + ADDR.slice(2) + ' reverted').includes(ADDR.slice(2)))
  check('a long token with no scheme is redacted, and the message is cut', scrub('key secretkey1234567890abcdefXYZ12345 bad').includes('<redacted>') && scrub('ab '.repeat(2000)).length <= 501)
  check('upper-case hex is redacted too, as an address', scrub('0x' + 'AB'.repeat(20)) === '0x…')
}

console.log('the path template, never the raw path')
{
  check('an address in the path is :address, the query dropped', pathTemplate(`/api/passport/${ADDR}?chain=base&wallet=${ADDR}`) === '/api/passport/:address')
  check('a hash, a test id and a webhook id are placeholders', pathTemplate(`/api/list/${HASH}/addresses`) === '/api/list/:hash/addresses' && pathTemplate('/agent-test/at_' + 'a'.repeat(32) + '/badge.svg') === '/agent-test/:id/badge.svg' && pathTemplate('/api/signals/webhooks/wh_' + '1'.repeat(16)) === '/api/signals/webhooks/:id')
  check('plain words stay; anything else a caller chose is :param', pathTemplate('/token/NVDA') === '/token/NVDA' && pathTemplate('/token/%E0%A4%A') === '/token/:param' && pathTemplate('/x/12345678') === '/x/:param' && pathTemplate('/a/b c') === '/a/:param')
}

console.log('the event: the error, its frames, the template, the release, and nothing else')
{
  const e = new Error(`no quote for ${ADDR} on https://rpc.example-node.io/secretkey1234567890abcdefXYZ12345`)
  e.stack = `Error: no quote for ${ADDR}\n    at quote (file:///opt/stp/releases/abc1234/apps/simulate/quote-kyberswap.mjs:120:11)\n    at async route (/opt/stp/releases/abc1234/apps/stocks-web.mjs:3001:5)\n    at node:internal/process/task_queues:95:5\n    at x (C:\\Users\\someone\\proj\\node_modules\\pkg\\i.js:1:2)`
  e.wallet = ADDR; e.body = { buyer: ADDR }; e.headers = { authorization: 'Bearer secretkey1234567890abcdefXYZ12345' }
  const ev = eventOf({ where: 'request', error: e, route: `/api/simulate?wallet=${ADDR}`, release: 'abc1234def', environment: 'production', now: 1_700_000_000_000 })
  const text = JSON.stringify(ev)
  check('no address, key, URL or query in anything the event holds, nor the error\'s own fields (wallet, body, headers)', leaks(text).length === 0 && !text.includes('Bearer'), text.slice(0, 400))
  check('only these keys: no request, user, server name, contexts, extra or breadcrumbs', JSON.stringify(Object.keys(ev).sort()) === JSON.stringify(['environment', 'event_id', 'exception', 'level', 'logger', 'platform', 'release', 'tags', 'timestamp', 'transaction']), Object.keys(ev).join())
  const fr = ev.exception.values[0].stacktrace.frames
  check('frames oldest first: file from the repository\'s folders, line, function; no home folder; no vars', fr.length === 4 && fr[3].filename === 'apps/simulate/quote-kyberswap.mjs' && fr[3].lineno === 120 && fr[3].function === 'quote' && fr[3].in_app === true && fr[2].filename === 'apps/stocks-web.mjs' && fr[0].filename === 'node_modules/pkg/i.js' && fr[0].in_app === false && !text.includes('someone') && fr.every((f) => !('vars' in f)), JSON.stringify(fr))
  check('the route is the template, the release the sha, the environment production', ev.transaction === '/api/simulate' && ev.tags.route === '/api/simulate' && ev.release === 'abc1234def' && ev.environment === 'production')
  check('a release that is not a sha is left out', !('release' in eventOf({ where: 'x', error: e, release: 'v1; rm', environment: 'production', now: 0 })))
  check('framesOf of nothing is no frame', framesOf(undefined).length === 0 && framesOf('garbage').length === 0)
}

console.log('off without a DSN: nothing sent, nothing written')
{
  let calls = 0
  const spool = tmpDir('err-off-')
  const r = createErrorReporter({ dsn: null, spoolDir: spool, fetchImpl: async () => { calls++; return new Response('', { status: 200 }) } })
  r.report('x', new Error('boom'))
  r.captureProcess(new Error('crash'))
  await r.flushSpool(); await r.idle()
  check('enabled false, no POST, no spool file', r.enabled === false && calls === 0 && fs.readdirSync(spool).length === 0)
  const bad = createErrorReporter({ dsn: 'https://' + KEY + '@example.com/1', fetchImpl: async () => { calls++; return new Response('') } })
  bad.report('x', new Error('boom')); await bad.idle()
  check('...and a DSN for another host is off the same way', bad.enabled === false && calls === 0)
}

// A reporter on a fake ingest that records each POST.
const recorder = ({ status = 200, hang = false, throwSync = false, reject = false } = {}) => {
  const posts = []
  const fetchImpl = (url, init) => {
    posts.push({ url, init })
    if (throwSync) throw new Error('fetch exploded ' + ADDR)
    if (reject) return Promise.reject(new TypeError('fetch failed'))
    if (hang) return new Promise(() => {})
    return Promise.resolve(new Response('{}', { status }))
  }
  return { posts, fetchImpl }
}

console.log('the envelope')
{
  const rec = recorder()
  const logs = []
  const r = createErrorReporter({ dsn: DSN, release: 'abc1234', fetchImpl: rec.fetchImpl, log: (m) => logs.push(m) })
  r.report('request', new Error(`refused ${ADDR}`), { route: `/verify?address=${ADDR}` })
  await r.idle()
  const p = rec.posts[0]
  const lines = String(p && p.init.body).split('\n')
  const auth = p && p.init.headers['x-sentry-auth']
  check('one POST to the envelope endpoint, the key in the auth header only, a timeout, no redirect followed', rec.posts.length === 1 && p.url === parseDsn(DSN).url && auth.includes(`sentry_key=${KEY}`) && !String(p.init.body).includes(KEY) && p.init.signal instanceof AbortSignal && p.init.redirect === 'error', auth)
  check('header, item header, event, as Sentry reads them', lines.length === 4 && JSON.parse(lines[0]).event_id === JSON.parse(lines[2]).event_id && JSON.parse(lines[1]).type === 'event' && JSON.parse(lines[2]).release === 'abc1234')
  check('...and nothing in it names the buyer', leaks(p.init.body).length === 0, p.init.body.slice(0, 300))
  check('the DSN is never logged', logs.every((m) => !m.includes(KEY)) && r.counts.sent === 1)
}

console.log('the caps')
{
  let t = 1_000_000
  const rec = recorder()
  const r = createErrorReporter({ dsn: DSN, fetchImpl: rec.fetchImpl, now: () => t, log: () => {} })
  for (let i = 0; i < MAX_PER_MINUTE + 15; i++) { r.report('w' + String.fromCharCode(97 + (i % 26)) + Math.floor(i / 26), new Error('distinct ' + i)); await r.idle() }
  check(`at most ${MAX_PER_MINUTE} events a minute, the rest dropped and counted`, rec.posts.length === MAX_PER_MINUTE && r.counts.dropped_rate === 15, `${rec.posts.length} ${JSON.stringify(r.counts)}`)
  t += 61e3
  r.report('later', new Error('after a minute')); await r.idle()
  check('...and a minute later it sends again', rec.posts.length === MAX_PER_MINUTE + 1)

  const rec2 = recorder()
  let t2 = 5_000_000
  const r2 = createErrorReporter({ dsn: DSN, fetchImpl: rec2.fetchImpl, now: () => t2, log: () => {} })
  r2.report('registry base', new Error('answered 503 at block 123')); await r2.idle()
  t2 += 60e3
  r2.report('registry base', new Error('answered 503 at block 456')); await r2.idle()
  check('the same error (numbers aside) at most once per five minutes', rec2.posts.length === 1 && r2.counts.dropped_repeat === 1)
  t2 += FINGERPRINT_MS
  r2.report('registry base', new Error('answered 503 at block 789')); await r2.idle()
  check('...and again once five minutes have passed', rec2.posts.length === 2)
  r2.report('registry robinhood', new Error('answered 503 at block 789')); await r2.idle()
  check('...a different place is a different error', rec2.posts.length === 3)

  const hung = recorder({ hang: true })
  const r3 = createErrorReporter({ dsn: DSN, fetchImpl: hung.fetchImpl, log: () => {} })
  for (let i = 0; i < MAX_IN_FLIGHT + 3; i++) r3.report('h' + i, new Error('x' + i))
  check(`at most ${MAX_IN_FLIGHT} posts in flight: a hung ingest holds no more than that`, hung.posts.length === MAX_IN_FLIGHT && r3.counts.dropped_busy === 3)
}

console.log('a failed send never reaches the caller')
{
  const unhandled = []
  const onUnhandled = (e) => unhandled.push(e)
  process.on('unhandledRejection', onUnhandled)
  for (const [name, o] of [['throws at once', { throwSync: true }], ['rejects', { reject: true }], ['answers 500', { status: 500 }], ['answers 429', { status: 429 }]]) {
    const rec = recorder(o)
    const logs = []
    const r = createErrorReporter({ dsn: DSN, fetchImpl: rec.fetchImpl, log: (m) => logs.push(m) })
    let threw = null, ret
    try { ret = r.report('x', new Error('boom')) } catch (e) { threw = e }
    await r.idle(); await new Promise((res) => setTimeout(res, 10))
    check(`an ingest that ${name}: report returns nothing and throws nothing; counted; the log names no address or key`, threw === null && ret === undefined && r.counts.failed === 1 && logs.length === 1 && leaks(logs[0]).length === 0 && !logs[0].includes(KEY), JSON.stringify(logs))
  }
  const r = createErrorReporter({ dsn: DSN, fetchImpl: recorder().fetchImpl })
  let threw = null
  try { r.report('x', { get message () { throw new Error('a hostile error') } }); r.report(undefined, null); r.report('x', Symbol('s')) } catch (e) { threw = e }
  check('an error that throws when read, or no error at all, throws nothing either', threw === null)
  await r.idle(); await new Promise((res) => setTimeout(res, 10))
  process.off('unhandledRejection', onUnhandled)
  check('...and no rejection is left unhandled', unhandled.length === 0, String(unhandled[0]))
}

console.log('a crash: spooled at once, sent by the next start')
{
  const spool = tmpDir('err-spool-')
  let crashPosts = 0
  const r = createErrorReporter({ dsn: DSN, spoolDir: spool, release: 'abc1234', fetchImpl: () => { crashPosts++; throw new Error('never at crash time') } })
  const e = new TypeError(`cannot read ${ADDR}`)
  r.captureProcess(e, 'unhandledRejection')
  const files = fs.readdirSync(spool)
  check('one file, already scrubbed, nothing posted while the process dies', crashPosts === 0 && files.length === 1 && leaks(fs.readFileSync(path.join(spool, files[0]), 'utf8')).length === 0)
  // A spool file edited by hand (or by anything else on the host) is scrubbed again before it leaves.
  const f = path.join(spool, files[0])
  const j = JSON.parse(fs.readFileSync(f, 'utf8')); j.exception.values[0].value = `again ${ADDR}`; j.request = { url: `/x?wallet=${ADDR}` }; fs.writeFileSync(f, JSON.stringify(j))
  for (let i = 0; i < MAX_SPOOL + 2; i++) fs.writeFileSync(path.join(spool, `crash-${String(i).padStart(32, '0')}.json`), JSON.stringify({ ...j, logger: 'c' + i }))
  fs.writeFileSync(path.join(spool, 'crash-' + 'f'.repeat(32) + '.json'), '{not json')
  const rec = recorder()
  const next = createErrorReporter({ dsn: DSN, spoolDir: spool, release: 'abc1234', fetchImpl: rec.fetchImpl })
  const n = await next.flushSpool(); await next.idle()
  const sent = rec.posts.map((p) => p.init.body).join('\n')
  check(`the next start sends at most ${MAX_SPOOL}, scrubbed again, with no request, and deletes every file`, n === MAX_SPOOL && rec.posts.length === MAX_SPOOL && leaks(sent).length === 0 && !sent.includes('"request"') && fs.readdirSync(spool).length === 0, `${n} ${fs.readdirSync(spool).length}`)
  check('a crash event is fatal', JSON.parse(sent.split('\n')[2]).level === 'fatal')
}

console.log('the release')
{
  const d = tmpDir('err-rel-')
  check('no .release-sha: no release', releaseOf(d) === null)
  fs.writeFileSync(path.join(d, '.release-sha'), 'e753c40adc47fd8733c3ad4c886d7db0654f6cfc\n')
  check('the deployed sha from .release-sha', releaseOf(d) === 'e753c40adc47fd8733c3ad4c886d7db0654f6cfc')
  fs.writeFileSync(path.join(d, '.release-sha'), 'not a sha')
  check('...and anything else in it is no release', releaseOf(d) === null)
}

console.log('the site: an error it logs is reported, a failed report changes no answer')
{
  const tmp = tmpDir('err-web-')
  const roots = { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }
  const rec = recorder()
  const errorReport = createErrorReporter({ dsn: DSN, release: 'abc1234', fetchImpl: rec.fetchImpl, log: () => {} })
  // An old tool name's counter that throws: the request fails inside the route, its 500 and its report are the ones tested.
  const opts = { listingHold: { enabled: false }, listLocks: false, coIssuers: { enabled: false }, roots, fetchImpl: async () => new Response('{}', { status: 404 }), log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at'), oldToolNames: { count () { throw new Error(`counter failed for ${ADDR}`) }, report: () => null } }
  const app = createStocksWeb({ ...opts, errorReport })
  const { port } = await app.start(0, '127.0.0.1')
  const call = (p) => fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.7' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'stock_passport', arguments: { chain: 'base', address: ADDR } } }) })
  const res = await call(`/stocks/mcp?wallet=${ADDR}`)
  await errorReport.idle()
  const bodies = rec.posts.map((p) => JSON.parse(p.init.body.split('\n')[2]))
  const req = bodies.find((b) => b.logger === 'request')
  check('a request that fails is still the 500 it was, and is reported under the path template', res.status === 500 && req && req.transaction === '/stocks/mcp' && req.exception.values[0].value === 'counter failed for 0x…', JSON.stringify(req && [req.transaction, req.exception.values[0].value]))
  check('...an error the site logs on its own (a registry it could not read) is reported too', bodies.some((b) => /^registry /.test(b.logger)), bodies.map((b) => b.logger).join())
  check('...and nothing sent names the buyer, the query, the IP or the body', leaks(JSON.stringify(rec.posts.map((p) => p.init.body))).length === 0 && !JSON.stringify(bodies).includes('198.51.100.7'))
  await app.stop()
  // An ingest that throws, and a reporter that throws: the same 500, the same answers.
  const broken = createErrorReporter({ dsn: DSN, fetchImpl: () => { throw new Error('down') }, log: () => {} })
  const app2 = createStocksWeb({ ...opts, errorReport: broken })
  const p2 = (await app2.start(0, '127.0.0.1')).port
  const r2 = await fetch(`http://127.0.0.1:${p2}/stocks/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'stock_passport', arguments: { chain: 'base', address: ADDR } } }) })
  const ok2 = await fetch(`http://127.0.0.1:${p2}/stocks/badge.svg?chain=base&address=${ADDR}`)
  check('an ingest that throws: the failing request is the same 500, the next request answers', r2.status === 500 && ok2.status === 200, `${r2.status} ${ok2.status}`)
  await app2.stop()
  // A reporter that throws must not reach the site, at start (a registry it cannot read is logged then) or on a request.
  let s3 = 'threw', app3 = null
  try {
    app3 = createStocksWeb({ ...opts, errorReport: { report () { throw new Error('reporter bug') } } })
    const p3 = (await app3.start(0, '127.0.0.1')).port
    const r3 = await fetch(`http://127.0.0.1:${p3}/stocks/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'stock_passport', arguments: { chain: 'base', address: ADDR } } }) })
    s3 = r3.status
  } catch (e) { s3 = 'threw: ' + e.message }
  check('a reporter that throws: the site starts, and the failing request is still the 500, never a dropped connection', s3 === 500, String(s3))
  try { await app3?.stop() } catch (_) { /* stopped */ }
}

console.log('the unit')
{
  const unit = fs.readFileSync(new URL('../deployment/systemd/stp-web.service', import.meta.url), 'utf8')
  check('the DSN comes from a root-only file the unit may lack (EnvironmentFile=-/etc/pos/sentry.env), never Environment=', /^EnvironmentFile=-\/etc\/pos\/sentry\.env$/m.test(unit) && !/^Environment=SENTRY_DSN/m.test(unit) && !/sentry\.io\/\d/.test(unit))
  check('the crash spool is the unit\'s own state directory', /^Environment=STP_ERRORS_DIR=\/var\/lib\/stp-errors$/m.test(unit) && /^StateDirectory=.*\bstp-errors\b/m.test(unit))
  check('the outbound list names the Sentry ingest host', /ingest\.de\.sentry\.io/.test(unit))
}

// Every temporary directory this suite made, removed.
for (const d of made) fs.rmSync(d, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
