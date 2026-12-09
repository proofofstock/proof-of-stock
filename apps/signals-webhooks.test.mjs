// apps/signals-webhooks.test.mjs: webhook targets never reach this host's network (private and reserved addresses, by
// literal and after resolution, local names, other ports, redirects), every delivery is signed, a failure retries the
// same batch with backoff and then pauses, and the limits on subscriptions hold. Deliveries go to a fake sender, and in
// one block to a local receiver through the unsafe test switch, which no environment variable sets.
//
// Run: node apps/signals-webhooks.test.mjs
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { isPrivateAddress, checkTarget, guardedLookup, resolverLookup, deliver, createWebhooks, signBody, BACKOFF_S, CREATES_PER_HOUR, BATCH_MAX, MAX_REDIRECTS, TEST_EVERY_S, KEY_GONE_DELETE_DAYS, WEBHOOKS_FILE } from './signals-webhooks.mjs'
import { createSignalStore } from './signals-store.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const A = (n) => '0x' + n.toString(16).padStart(40, '0')
const NOW = Date.parse('2026-12-01T12:00:00Z')

console.log('private and reserved addresses')
{
  const priv = ['127.0.0.1', '127.255.255.254', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1',
    '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:8.8.8.8', '64:ff9b::a00:1', '2002:7f00:1::', '2001:db8::1', '2001::1', 'fe80::1%eth0', '[::1]', 'not-an-ip', '']
  const bad = priv.filter((a) => !isPrivateAddress(a))
  check('every private, loopback, link-local, metadata, mapped and reserved address is refused', bad.length === 0, bad.join(' '))
  const pub = ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700:4700::1111', '2a00:1450:4001:80b::200e']
  check('public addresses pass', pub.every((a) => !isPrivateAddress(a)), pub.filter((a) => isPrivateAddress(a)).join(' '))
}

console.log('the target URL')
{
  const no = (u, re) => { const r = checkTarget(u); return Boolean(r.error) && (!re || re.test(r.error)) }
  check('https only', no('http://hooks.example.com/x', /https/))
  check('no user or password', no('https://a:b@hooks.example.com/x', /user/))
  check('port 443 only', no('https://hooks.example.com:8080/x', /443/) && !checkTarget('https://hooks.example.com:443/x').error)
  check('a private IP literal, in any spelling the URL parser accepts', no('https://127.0.0.1/x') && no('https://2130706433/x') && no('https://0x7f.0.0.1/x') && no('https://[::1]/x') && no('https://[::ffff:127.0.0.1]/x') && no('https://169.254.169.254/latest/meta-data'))
  check('a local name', no('https://localhost/x') && no('https://foo.localhost/x') && no('https://printer.local/x') && no('https://metadata.google.internal/x') && no('https://intranet/x'))
  check('no fragment, not too long, a URL at all', no('https://hooks.example.com/x#y') && no('https://hooks.example.com/' + 'a'.repeat(3000)) && no('nope') && no(42))
  check('a public https URL passes', !checkTarget('https://hooks.partner.io/pos?x=1').error)
}

console.log('the name is checked after resolution, in the lookup the connection uses')
{
  const fake = (answers) => (host, opts, cb) => cb(null, answers[host] || [])
  const look = guardedLookup({ resolve: fake({ 'rebind.partner.io': [{ address: '93.184.216.34', family: 4 }, { address: '127.0.0.1', family: 4 }], 'ok.partner.io': [{ address: '93.184.216.34', family: 4 }], 'v6.partner.io': [{ address: 'fd00::1', family: 6 }] }) })
  const call = (h, o = {}) => new Promise((r) => look(h, o, (err, a, f) => r({ err, a, f })))
  const rb = await call('rebind.partner.io')
  check('a name that gives any private address among its answers is refused', rb.err && rb.err.code === 'EPRIVATE')
  check('...a private IPv6 answer too', (await call('v6.partner.io')).err?.code === 'EPRIVATE')
  const ok = await call('ok.partner.io')
  check('a public answer is handed to the connection as is', !ok.err && ok.a === '93.184.216.34' && ok.f === 4)
  const all = await call('ok.partner.io', { all: true })
  check('...in the { all: true } form as well', !all.err && Array.isArray(all.a) && all.a[0].address === '93.184.216.34')
  const own = guardedLookup({ resolve: fake({ 'ok.partner.io': [{ address: '93.184.216.34', family: 4 }] }), self: new Set(['93.184.216.34']) })
  check('the host\'s own public address is refused, after resolution and as a literal', await new Promise((r) => own('ok.partner.io', {}, (err) => r(err && err.code === 'EPRIVATE'))) && /private/.test(checkTarget('https://93.184.216.34/x', { self: new Set(['93.184.216.34']) }).error || ''))
  check('no redirect is ever followed', MAX_REDIRECTS === 0)
}

console.log('a real POST: signed, the status read, a redirect not followed')
{
  const got = []
  const srv = http.createServer((req, res) => {
    let b = ''
    req.on('data', (c) => { b += c })
    req.on('end', () => {
      got.push({ url: req.url, headers: req.headers, body: b })
      if (req.url === '/redirect') { res.writeHead(302, { location: 'http://169.254.169.254/' }); return res.end() }
      if (req.url === '/big') { res.writeHead(200); return res.end('x'.repeat(100000)) }
      res.writeHead(req.url === '/fail' ? 500 : 204); res.end()
    })
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  const u = (p) => new URL(`http://127.0.0.1:${port}${p}`)
  const look = guardedLookup({ allowPrivate: true })
  const r1 = await deliver(u('/ok'), '{"a":1}', { 'x-pos-signature': 't=1,v1=00' }, { lookup: look, allowHttp: true })
  check('a 2xx is a delivery', r1.ok === true && r1.status === 204 && got[0].headers['content-type'] === 'application/json' && /ProofOfStock-Signals/.test(got[0].headers['user-agent']))
  const r2 = await deliver(u('/redirect'), '{}', {}, { lookup: look, allowHttp: true })
  check('a 3xx is a failure, and nothing follows it', r2.ok === false && r2.error === 'redirect_not_followed' && got.length === 2)
  const r3 = await deliver(u('/big'), '{}', {}, { lookup: look, allowHttp: true })
  check('a big answer is not read: the status, then the connection closed', r3.ok === true)
  const r4 = await deliver(new URL('http://127.0.0.1:1/x'), '{}', {}, { lookup: look, allowHttp: true, timeoutMs: 2000 })
  check('a refused connection is a failure with a code, never a throw', r4.ok === false && typeof r4.error === 'string')
  const r5 = await deliver(new URL('https://ok.partner.io/x'), '{}', {}, { lookup: guardedLookup({ resolve: (h, o, cb) => cb(null, [{ address: '10.0.0.5', family: 4 }]) }), timeoutMs: 2000 })
  check('through the default lookup, a name that resolves privately never connects', r5.ok === false && r5.error === 'private_address', JSON.stringify(r5))
  srv.close()
}

console.log('subscriptions and the delivery loop')
{
  let T = NOW
  const store = createSignalStore({ now: () => T })
  const sent = []
  let answer = { ok: true, status: 200 }
  const send = async (url, body, headers) => { sent.push({ url: url.href, body, headers }); return answer }
  const resolve = (h, o, cb) => cb(null, h === 'private.partner.io' ? [{ address: '192.168.0.10', family: 4 }] : [{ address: '93.184.216.34', family: 4 }])
  const keyStates = new Map([['k1', 'active'], ['k2', 'active']])
  const wh = createWebhooks({ store, chains: ['base', 'robinhood'], now: () => T, send, resolve, keyState: (id) => keyStates.get(id) || 'unknown' })
  const k1 = { id: 'k1', webhooks_max: 2 }, k2 = { id: 'k2', webhooks_max: 1 }
  check('a private target is refused when the subscription is made, in words that do not say which way it failed', /does not resolve to a public address/.test((await wh.create(k1, { url: 'https://private.partner.io/h' })).body.error))
  check('unknown fields, bad types and bad tokens are refused', (await wh.create(k1, { url: 'https://a.partner.io/h', secret: 'x' })).status === 400 && (await wh.create(k1, { url: 'https://a.partner.io/h', types: ['nope'] })).status === 400 && (await wh.create(k1, { url: 'https://a.partner.io/h', tokens: ['0x1'] })).status === 400)
  const mk = (i, token, type, related = null) => ({ id: 'sg_' + String(i).padStart(24, '0'), type, chain: 'base', token, related_token: related, symbol: null, at: new Date(T - 1000).toISOString(), source: 'x', summary: 's', data: {}, evidence: { url: 'https://proofofstock.com' } })
  store.ingest([mk(1, A(9), 'lookalike_opened', A(1)), mk(2, A(2), 'issuer_delisted'), mk(3, A(1), 'premium_above')])
  const c = await wh.create(k1, { url: 'https://a.partner.io/h', chain: 'base', tokens: [A(1)], types: ['lookalike_opened', 'issuer_delisted'] })
  check('a subscription: 201, its secret once, never in the list', c.status === 201 && /^whsec_/.test(c.body.secret) && !JSON.stringify(wh.list(k1).body).includes(c.body.secret))
  const id = c.body.subscription.id
  check('another key does not see, test or delete it', wh.list(k2).body.subscriptions.length === 0 && wh.remove(k2, id).status === 404 && (await wh.test(k2, id)).status === 404)
  await wh.tick()
  check('signals from before the subscription are not sent: it starts at the current signal', sent.length === 0)
  T += 1000
  store.ingest([mk(4, A(9), 'lookalike_opened', A(1)), mk(5, A(2), 'issuer_delisted'), mk(6, A(1), 'premium_above'), mk(7, A(1), 'issuer_delisted')])
  await wh.tick()
  const b = JSON.parse(sent[0].body)
  check('only the matching ones are sent, in order, in one batch', sent.length === 1 && b.signals.map((s) => s.id.slice(-1)).join() === '4,7' && b.kind === 'signals' && b.not_trading_signal === true)
  const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(sent[0].headers['x-pos-signature']) || []
  check('signed: HMAC-SHA256 of "<t>.<body>" under the secret, t in unix seconds', v1 === signBody(c.body.secret, t, sent[0].body) && Number(t) === Math.floor(T / 1000) && v1 === crypto.createHmac('sha256', c.body.secret).update(`${t}.${sent[0].body}`).digest('hex'))
  check('the delivery id is in the body and the header', sent[0].headers['x-pos-delivery'] === b.delivery && sent[0].headers['x-pos-subscription'] === id)
  await wh.tick()
  check('a delivered batch is not sent again', sent.length === 1)

  answer = { ok: false, status: 500, error: 'http_500' }
  T += 1000
  store.ingest([mk(8, A(1), 'issuer_delisted')])
  await wh.tick()
  const s1 = wh.list(k1).body.subscriptions[0]
  check('a failure: the batch stays, the first retry is due after the first backoff step', sent.length === 2 && s1.attempt === 1 && Date.parse(s1.next_attempt_at) === T + BACKOFF_S[0] * 1000 && s1.last_error === 'http_500')
  await wh.tick()
  check('...and nothing is sent before then', sent.length === 2)
  T += BACKOFF_S[0] * 1000
  await wh.tick()
  check('the retry carries the same batch and the same delivery id', sent.length === 3 && sent[2].headers['x-pos-delivery'] === sent[1].headers['x-pos-delivery'])
  for (let i = 1; i < BACKOFF_S.length; i++) { T += BACKOFF_S[i] * 1000; await wh.tick() }
  const s2 = wh.list(k1).body.subscriptions[0]
  check('past the last backoff step the subscription is paused, with the reason', s2.state === 'paused' && s2.disabled_reason === 'failing' && sent.length === 2 + BACKOFF_S.length, JSON.stringify(s2))
  T += 86400e3
  await wh.tick()
  check('a paused subscription is not delivered', sent.length === 2 + BACKOFF_S.length)
  answer = { ok: true, status: 200 }
  const tst = await wh.test(k1, id)
  check('a test ping that lands resumes it where it stopped, the store still holding that point', tst.body.delivered === true && tst.body.subscription.state === 'active' && tst.body.subscription.missed === 0 && JSON.parse(sent[sent.length - 1].body).kind === 'ping')
  check('one test a minute', (await wh.test(k1, id)).status === 429 && TEST_EVERY_S === 60)
  await wh.tick()
  check('...and the batch it was stuck on goes out: an outage loses nothing inside the window', JSON.parse(sent[sent.length - 1].body).signals.map((x) => x.id.slice(-1)).join() === '8')

  const n0 = sent.length
  T += 1000
  store.ingest(Array.from({ length: BATCH_MAX + 5 }, (_, i) => mk(100 + i, A(1), 'issuer_delisted')))
  await wh.tick(); await wh.tick()
  check(`a backlog goes out ${BATCH_MAX} at a time, nothing lost or doubled`, sent.length === n0 + 2 && JSON.parse(sent[n0].body).signals.length === BATCH_MAX && JSON.parse(sent[n0 + 1].body).signals.length === 5)

  // Keys that did not load (a missing keys directory) say nothing about a key: its subscriptions wait, never pause.
  keyStates.set('k1', 'unloaded')
  T += 1000
  store.ingest([mk(190, A(1), 'issuer_delisted')])
  await wh.tick()
  check('keys that did not load pause nothing: the subscription waits, undelivered and active', sent.length === n0 + 2 && wh.list(k1).body.subscriptions[0].state === 'active')
  keyStates.set('k1', 'unknown')
  await wh.tick()
  check('...nor does a key id the keys file does not hold', sent.length === n0 + 2 && wh.list(k1).body.subscriptions[0].state === 'active')
  keyStates.set('k1', 'active')
  await wh.tick()
  check('...and once the key reads as active, what waited goes out', sent.length === n0 + 3 && JSON.parse(sent[n0 + 2].body).signals.map((x) => x.id.slice(-3)).join() === '190')

  keyStates.set('k1', 'revoked')
  T += 1000
  store.ingest([mk(200, A(1), 'issuer_delisted')])
  await wh.tick()
  check('a revoked key\'s subscriptions are not delivered, and are paused for good', sent.length === n0 + 3 && wh.list(k1).body.subscriptions[0].disabled_reason === 'key_inactive')
  keyStates.set('k1', 'active')
  await wh.tick()
  check('...a key live again does not resume them on its own', sent.length === n0 + 3)
  keyStates.set('k1', 'expired')
  T += KEY_GONE_DELETE_DAYS * 86400e3 - 1000
  await wh.tick()
  check('a gone key\'s paused subscription is kept until its days are up', wh.list(k1).body.subscriptions.length === 1)
  T += 2000
  await wh.tick()
  check(`...and deleted ${KEY_GONE_DELETE_DAYS} days after its key went: nobody else can remove it`, wh.list(k1).body.subscriptions.length === 0 && KEY_GONE_DELETE_DAYS === 30)

  const race = await Promise.all([1, 2, 3].map((i) => wh.create(k2, { url: `https://race${i}.partner.io/h` })))
  check('requests made at once do not pass the cap together: it is checked again after the resolution', race.filter((r) => r.status === 201).length === 1 && race.filter((r) => r.status === 409).length === 2, race.map((r) => r.status).join())
  wh.remove(k2, wh.list(k2).body.subscriptions[0].id)
  check('a key holds its webhooks_max subscriptions at most', (await wh.create(k2, { url: 'https://b.partner.io/h' })).status === 201 && (await wh.create(k2, { url: 'https://c.partner.io/h' })).status === 409)
  check('a deletion removes it', wh.remove(k2, wh.list(k2).body.subscriptions[0].id).status === 200 && wh.list(k2).body.subscriptions.length === 0)
  const big = { id: 'k3', webhooks_max: 100 }
  keyStates.set('k3', 'active')
  const codes = []
  for (let i = 0; i < CREATES_PER_HOUR + 1; i++) codes.push((await wh.create(big, { url: `https://h${i}.partner.io/h` })).status)
  check(`at most ${CREATES_PER_HOUR} creations per key per hour`, codes.filter((x) => x === 201).length === CREATES_PER_HOUR && codes[CREATES_PER_HOUR] === 429)
  const st = wh.status()
  check('the status counts, no URL and no secret', Object.keys(st).join() === 'subscriptions,paused,retrying' && st.subscriptions === wh.size && Number.isInteger(st.paused) && !/partner.io|whsec_/.test(JSON.stringify(st)))
}

console.log('a webhooks.json that does not read is never written over')
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-wh-'))
  const file = path.join(dir, WEBHOOKS_FILE)
  const torn = '{"subscriptions":[{"id":"wh_0123456789abcdef","secret":"whsec_x"'
  fs.writeFileSync(file, torn)
  const store = createSignalStore({ now: () => NOW })
  const logs = []
  const wh = createWebhooks({ store, dir, chains: ['base'], now: () => NOW, send: async () => ({ ok: true, status: 200 }), resolve: (h, o, cb) => cb(null, [{ address: '93.184.216.34', family: 4 }]), keyState: () => 'active', log: (l) => logs.push(l) })
  const made = await wh.create({ id: 'k1', webhooks_max: 3 }, { url: 'https://a.partner.io/h' })
  await wh.tick()
  check('a torn file: no subscription is made (503), and the file is exactly as it was', made.status === 503 && fs.readFileSync(file, 'utf8') === torn)
  check('...the status says so, and the log', wh.status().file_unreadable === true && wh.durable === false && logs.some((l) => /could not be read/.test(l)))
  fs.writeFileSync(file, JSON.stringify({ other: [] }))
  const wh2 = createWebhooks({ store, dir, chains: ['base'], now: () => NOW, resolve: (h, o, cb) => cb(null, [{ address: '93.184.216.34', family: 4 }]), keyState: () => 'active' })
  check('a file of another shape is held the same way', (await wh2.create({ id: 'k1', webhooks_max: 3 }, { url: 'https://a.partner.io/h' })).status === 503 && fs.readFileSync(file, 'utf8') === '{"other":[]}')
  fs.unlinkSync(file)
  const wh3 = createWebhooks({ store, dir, chains: ['base'], now: () => NOW, resolve: (h, o, cb) => cb(null, [{ address: '93.184.216.34', family: 4 }]), keyState: () => 'active' })
  check('no file at all is a clean start: a subscription is made and written', (await wh3.create({ id: 'k1', webhooks_max: 3 }, { url: 'https://a.partner.io/h' })).status === 201 && JSON.parse(fs.readFileSync(file, 'utf8')).subscriptions.length === 1 && !wh3.status().file_unreadable)
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('name resolution: the resolver, bounded, never dns.lookup')
{
  // A fake of dns.promises.Resolver: each name answers as the table says, or never.
  const made = []
  const table = { 'v4.partner.io': { a: ['93.184.216.34'] }, 'v6.partner.io': { aaaa: ['2606:2800:220:1::1'] }, 'both.partner.io': { a: ['93.184.216.34'], aaaa: ['2606:2800:220:1::1'] } }
  class FakeResolver {
    constructor (o) { this.o = o; made.push(o) }
    cancel () {}
    q (h, k) { const e = table[h]; if (h.startsWith('hang')) return new Promise(() => {}); if (e && e[k]) return Promise.resolve(e[k]); return Promise.reject(Object.assign(new Error('x'), { code: 'ENODATA' })) }
    resolve4 (h) { return this.q(h, 'a') }
    resolve6 (h) { return this.q(h, 'aaaa') }
  }
  const look = (fn, h) => new Promise((r) => fn(h, { all: true }, (err, list) => r({ err, list })))
  const rl = resolverLookup({ timeoutMs: 50, maxInFlight: 2, Resolver: FakeResolver })
  const both = await look(rl, 'both.partner.io')
  check('A and AAAA together, as dns.lookup answers with all', !both.err && both.list.map((x) => `${x.family}:${x.address}`).join() === '4:93.184.216.34,6:2606:2800:220:1::1')
  check('...through a resolver of one try with a timeout', made.every((o) => o.tries === 1 && o.timeout === 50))
  const six = await look(rl, 'v6.partner.io')
  check('a name with only AAAA resolves', !six.err && six.list.length === 1 && six.list[0].family === 6)
  const none = await look(rl, 'nothing.partner.io')
  check('a name with neither is ENOTFOUND', none.err && none.err.code === 'ENOTFOUND')
  const t0 = Date.now()
  const hang1 = look(rl, 'hang1.partner.io'), hang2 = look(rl, 'hang2.partner.io')
  const busy = await look(rl, 'v4.partner.io')
  check('past the resolutions in flight, a lookup fails at once as busy', busy.err && busy.err.code === 'EDNSBUSY')
  const [h1] = await Promise.all([hang1, hang2])
  check('a name server that never answers fails within the bound, as a timeout', h1.err && h1.err.code === 'EDNSTIMEOUT' && Date.now() - t0 < 2000)
  const after = await look(rl, 'v4.partner.io')
  check('...and frees its place', !after.err && after.list[0].address === '93.184.216.34')
  const r = await deliver(new URL('https://hang3.partner.io/x'), '{}', {}, { lookup: guardedLookup({ resolve: resolverLookup({ timeoutMs: 50, Resolver: FakeResolver }) }), timeoutMs: 3000 })
  check('a delivery whose name hangs fails as dns_timeout, never holding the connection', r.ok === false && r.error === 'dns_timeout', JSON.stringify(r))
  const priv = await deliver(new URL('https://p.partner.io/x'), '{}', {}, { lookup: guardedLookup({ resolve: resolverLookup({ Resolver: class extends FakeResolver { resolve4 () { return Promise.resolve(['10.1.2.3']) } } }) }), timeoutMs: 3000 })
  check('...and the resolved address is still checked: a private one never connects', priv.ok === false && priv.error === 'private_address', JSON.stringify(priv))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
