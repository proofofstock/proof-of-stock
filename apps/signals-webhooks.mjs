// apps/signals-webhooks.mjs: webhook subscriptions to the signal feed (PLAN-2026-12 stage 3). A partner key subscribes
// a URL to a list of tokens and signal types; each new matching signal is POSTed there, signed, and retried with
// backoff until the target answers 2xx.
//
// ⚠ A TARGET NEVER REACHES THIS HOST'S NETWORK. The server sends requests where a stranger tells it to, so:
//   - https only, port 443 only, no user or password in the URL, no IP-literal host in a private range, no name that
//     is local by definition (localhost, *.local, *.internal, ...);
//   - the name is resolved by our own lookup, every address it gives is checked against the private and reserved
//     ranges, and the connection goes to an address that passed: the check and the connection use one resolution, so
//     a name that answers a public address to the check and a private one to the connection (DNS rebinding) cannot;
//   - redirects are not followed (MAX_REDIRECTS = 0): a 3xx is a failed delivery, so a public target cannot hand the
//     request on to a private one;
//   - the answer is read for its status only, at most RESPONSE_MAX bytes, within TIMEOUT_MS.
//   The checks run when a subscription is made and again on every delivery.
// ⚠ SIGNED. Every POST carries `X-POS-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">` under the
//   subscription's own secret, shown once when it is made. The receiver checks it and the time, and drops a replay.
// ⚠ AT LEAST ONCE, IN ORDER. A subscription's cursor moves only on a 2xx; a failure retries the same batch, with the
//   same delivery id, after BACKOFF_S. Past the last step the subscription is paused (`disabled_reason: failing`) and a
//   successful test delivery resumes it from the current signal.
// ⚠ BOUNDED. Subscriptions per key (the key's webhooks_max), creations per key per hour, test pings per minute, all
//   subscriptions on the server, deliveries in flight: each has a cap below.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import dns from 'node:dns'
import https from 'node:https'
import http from 'node:http'
import crypto from 'node:crypto'
import { parseFilter } from '../evm/core/stocks/signals.mjs'
import { writeAtomic } from './signals-store.mjs'

export const WEBHOOKS_FILE = 'webhooks.json'
export const MAX_REDIRECTS = 0
export const TIMEOUT_MS = 5000
export const RESPONSE_MAX = 1024
export const BATCH_MAX = 50
export const BACKOFF_S = Object.freeze([30, 120, 600, 1800, 3600, 3 * 3600, 6 * 3600])
export const IN_FLIGHT_MAX = 4
export const SUBSCRIPTIONS_MAX = 500
export const CREATES_PER_HOUR = 10
export const TEST_EVERY_S = 60
export const URL_MAX = 2048
export const TICK_MS = 10e3
/** A target's name resolution: one try, and an answer within this, or the delivery fails as `dns_timeout`. */
export const DNS_TIMEOUT_MS = 2000
/** Resolutions at once: past it a delivery fails as `dns_busy` and retries, so a slow resolver holds no more than this. */
export const DNS_MAX_IN_FLIGHT = 8
/** A subscription paused because its key was revoked or expired is deleted this long after: nobody can remove it. */
export const KEY_GONE_DELETE_DAYS = 30
export const SIGNATURE_HEADER = 'x-pos-signature'
export const USER_AGENT = 'ProofOfStock-Signals/1 (+https://proofofstock.com/docs/how-to/subscribe-to-signals.md)'

// ------------------------------------------------------------------------------------------------- the target check

// Every range that is not the public internet: this host, its networks, the provider's, and what no public host holds.
const BLOCKED = new net.BlockList()
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) BLOCKED.addSubnet(a, p, 'ipv4')
// IPv6: anything outside global unicast (2000::/3) is refused below; inside it, the ranges that carry IPv4 (6to4,
// Teredo, NAT64) or are documentation, benchmarking and ORCHID.
for (const [a, p] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['3fff::', 20]]) BLOCKED.addSubnet(a, p, 'ipv6')
const GLOBAL6 = new net.BlockList(); GLOBAL6.addSubnet('2000::', 3, 'ipv6')

/** Whether an IP address is one a webhook may never reach. Anything unparseable counts as private. */
export function isPrivateAddress (ip) {
  let s = String(ip || '').trim().toLowerCase()
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1)
  s = s.split('%')[0] // a zone id is a link-local address
  const v = net.isIP(s)
  if (v === 4) return BLOCKED.check(s, 'ipv4')
  if (v === 6) {
    // An IPv4-mapped or -compatible address is the IPv4 address it carries: judged as that, then refused anyway.
    const m = /^(?:0{0,4}:){0,5}(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/.exec(s) || /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(s)
    if (m) return true
    if (!GLOBAL6.check(s, 'ipv6')) return true
    return BLOCKED.check(s, 'ipv6')
  }
  return true
}

/**
 * The addresses this host holds itself, public ones included: a POST to our own public address would come back in
 * through our own proxy from a local source. Read once; a test passes its own list.
 */
export function selfAddresses (ifaces = os.networkInterfaces()) {
  const out = new Set()
  for (const list of Object.values(ifaces || {})) for (const a of list || []) if (a && a.address) out.add(String(a.address).toLowerCase().split('%')[0])
  return out
}

const LOCAL_NAMES = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|private|arpa|test|invalid|example)$/i

/**
 * Checks a target URL before anything is sent: { url } with the parsed URL, or { error }.
 * `allowHttp` and `allowPrivate` are for the tests' local receiver only; no environment variable sets them.
 */
export function checkTarget (raw, { allowHttp = false, allowPrivate = false, self = new Set() } = {}) {
  if (typeof raw !== 'string' || !raw || raw.length > URL_MAX) return { error: `url must be a string of at most ${URL_MAX} characters` }
  let u
  try { u = new URL(raw) } catch (_) { return { error: 'url is not a URL' } }
  if (u.protocol !== 'https:' && !(allowHttp && u.protocol === 'http:')) return { error: 'url must be https' }
  if (u.username || u.password) return { error: 'url must not carry a user or a password' }
  if (u.port && u.port !== '443' && !allowPrivate) return { error: 'url must use the default https port, 443' }
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (!host) return { error: 'url has no host' }
  if (net.isIP(host)) { if (!allowPrivate && (isPrivateAddress(host) || self.has(host.toLowerCase()))) return { error: 'url points at a private or reserved address' } } else {
    if (host.length > 253 || !/^[a-z0-9.-]+$/i.test(host) || !host.includes('.')) return { error: 'url must name a public host' }
    if (!allowPrivate && LOCAL_NAMES.test(host.replace(/\.$/, ''))) return { error: 'url names a local host' }
  }
  if (u.hash) return { error: 'url must not carry a fragment' }
  return { url: u }
}

/**
 * Resolves a name to its A and AAAA addresses through the resolver itself, the way dns.lookup answers ({ all: true }):
 * [{ address, family }]. Not dns.lookup: that one runs getaddrinfo on libuv's small thread pool with no timeout of its
 * own, so a target whose name server never answers would hold a thread the whole site's file reads share. Here one try,
 * DNS_TIMEOUT_MS at most, and at most DNS_MAX_IN_FLIGHT at once. /etc/hosts is not read: a target is a public name.
 */
export function resolverLookup ({ timeoutMs = DNS_TIMEOUT_MS, maxInFlight = DNS_MAX_IN_FLIGHT, Resolver = dns.promises.Resolver } = {}) {
  let busy = 0
  return function resolve (hostname, _options, cb) {
    if (busy >= maxInFlight) return cb(Object.assign(new Error('too many resolutions at once'), { code: 'EDNSBUSY' }))
    busy++
    const r = new Resolver({ timeout: timeoutMs, tries: 1 })
    let done = false
    const finish = (err, list) => { if (done) return; done = true; busy--; clearTimeout(timer); try { r.cancel() } catch (_) {}
      cb(err, list)
    }
    // The resolver's own timeout is per query; this one holds the whole resolution to the same bound.
    const timer = setTimeout(() => finish(Object.assign(new Error('resolution timed out'), { code: 'EDNSTIMEOUT' })), timeoutMs + 250)
    const one = (p, family) => p.then((a) => a.map((address) => ({ address, family })), (e) => (e && e.code === 'ECANCELLED' ? [] : Promise.reject(e)))
    Promise.allSettled([one(r.resolve4(hostname), 4), one(r.resolve6(hostname), 6)]).then(([a, b]) => {
      const list = [...(a.status === 'fulfilled' ? a.value : []), ...(b.status === 'fulfilled' ? b.value : [])]
      if (list.length) return finish(null, list)
      const e = [a, b].map((x) => x.reason).find((x) => x && x.code === 'ETIMEOUT')
      finish(e ? Object.assign(new Error('resolution timed out'), { code: 'EDNSTIMEOUT' }) : Object.assign(new Error('no address'), { code: 'ENOTFOUND' }))
    })
  }
}

/**
 * The lookup the delivery connects with: every address the name resolves to must be public, and the connection takes
 * one of them. Node calls it with { all: true } or without; both are answered.
 */
export function guardedLookup ({ resolve = resolverLookup(), allowPrivate = false, self = new Set() } = {}) {
  return function lookup (hostname, options, cb) {
    if (typeof options === 'function') { cb = options; options = {} }
    resolve(hostname, { all: true, verbatim: true }, (err, addrs) => {
      if (err) return cb(err)
      const list = Array.isArray(addrs) ? addrs : []
      if (!list.length) return cb(Object.assign(new Error('no address'), { code: 'ENOTFOUND' }))
      if (!allowPrivate && list.some((a) => isPrivateAddress(a.address) || self.has(String(a.address).toLowerCase()))) return cb(Object.assign(new Error('the target resolves to a private or reserved address'), { code: 'EPRIVATE' }))
      const want = options && options.family ? list.filter((a) => a.family === options.family) : list
      const use = want.length ? want : list
      if (options && options.all) return cb(null, use.map((a) => ({ address: a.address, family: a.family })))
      cb(null, use[0].address, use[0].family)
    })
  }
}

/** The signature of a body at a time: what the receiver recomputes. */
export const signBody = (secret, t, body) => crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')
export const signatureHeader = (secret, t, body) => `t=${t},v1=${signBody(secret, t, body)}`

/**
 * One POST to a checked target. Resolves { ok, status, error }: never throws, never follows a redirect, never reads
 * more than RESPONSE_MAX bytes of the answer.
 */
export function deliver (target, body, headers, { lookup = guardedLookup(), allowHttp = false, timeoutMs = TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let done = false
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r) } }
    const u = target
    const mod = u.protocol === 'http:' && allowHttp ? http : https
    let req
    const timer = setTimeout(() => { finish({ ok: false, status: null, error: 'timeout' }); try { req && req.destroy() } catch (_) {} }, timeoutMs)
    try {
      req = mod.request({ protocol: u.protocol, hostname: u.hostname.replace(/^\[|\]$/g, ''), port: u.port || (u.protocol === 'http:' ? 80 : 443), path: u.pathname + u.search, method: 'POST', lookup, agent: false,
        headers: { ...headers, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'user-agent': USER_AGENT } }, (res) => {
        // The status is all we read. The connection is closed at once: a receiver that trickles a body cannot hold it.
        res.on('error', () => {})
        const s = res.statusCode
        finish(s >= 200 && s < 300 ? { ok: true, status: s } : { ok: false, status: s, error: s >= 300 && s < 400 ? 'redirect_not_followed' : 'http_' + s })
        res.destroy()
      })
      const named = { EPRIVATE: 'private_address', EDNSTIMEOUT: 'dns_timeout', EDNSBUSY: 'dns_busy' }
      req.on('error', (e) => finish({ ok: false, status: null, error: named[e && e.code] || String(e && e.code || 'network_error').toLowerCase() }))
      req.end(body)
    } catch (e) { finish({ ok: false, status: null, error: 'request_failed' }) }
  })
}

// ------------------------------------------------------------------------------------------------- subscriptions

/** What a partner sees of a subscription: never its secret. */
export const publicSubscription = (s) => ({ id: s.id, url: s.url, chain: s.filter.chain, tokens: s.filter.tokens, types: s.filter.types, created_at: s.created_at,
  state: s.disabled_reason ? 'paused' : 'active', disabled_reason: s.disabled_reason || null, last_ok_at: s.last_ok_at || null, last_error: s.last_error || null, last_status: s.last_status ?? null,
  attempt: s.attempt || 0, next_attempt_at: s.attempt ? new Date(s.next_at).toISOString() : null, delivered: s.delivered || 0, missed: s.missed || 0 })

/**
 * The subscriptions and their delivery loop.
 * @param {object} o
 * @param {object} o.store      createSignalStore()
 * @param {string|null} o.dir   where webhooks.json lives (STP_SIGNALS_DIR); without one, nothing survives a restart
 * @param {string[]} o.chains
 * @param {Function} [o.send]   deliver(), replaceable in tests
 * @param {object} [o.unsafe]   { allowHttp, allowPrivate }: the tests' local receiver only
 * @param {(id:string)=>string} [o.keyState]  the state of the key a subscription belongs to (partner-keys' state()):
 *   'active' delivers; 'revoked' and 'expired' pause it for good; anything else ('unknown', 'unloaded') only waits
 */
export function createWebhooks ({ store, dir = null, chains, now = () => Date.now(), log = () => {}, send = deliver, resolve = resolverLookup(), unsafe = {}, origin = '', keyState = () => 'unloaded', self = selfAddresses() }) {
  const allowHttp = unsafe.allowHttp === true, allowPrivate = unsafe.allowPrivate === true
  const lookup = guardedLookup({ resolve, allowPrivate, self })
  const file = dir ? path.join(dir, WEBHOOKS_FILE) : null
  let subs = new Map()
  // ⚠ A FILE THAT DID NOT READ IS NEVER WRITTEN OVER. It holds every partner's subscriptions and their secrets, and the
  //   first change would replace it with what this process holds: nothing. Until it reads cleanly (the owner repairs it,
  //   then restarts), the subscriptions are read-only here: none is made, changed or delivered, and the status says so.
  let unreadable = false
  if (file) {
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (!j || !Array.isArray(j.subscriptions)) throw new Error('no subscriptions array')
      for (const s of j.subscriptions) if (s && /^wh_[0-9a-f]{16}$/.test(s.id) && typeof s.secret === 'string') subs.set(s.id, s)
    } catch (e) {
      if (e.code !== 'ENOENT') { unreadable = true; log('[webhooks] webhooks.json could not be read; it is left as it is, and no subscription is made, changed or delivered until it reads') }
    }
  }
  const READ_ONLY = { status: 503, body: { error: 'subscriptions are read-only on this server for now; ask hello@proofofstock.com' }, headers: { 'retry-after': '3600' } }
  const creates = new Map() // key id -> [ms of each creation in the last hour]
  const inFlight = new Set()
  let timer = null

  function persist () {
    if (!file || unreadable) return
    try { writeAtomic(file, { subscriptions: [...subs.values()] }) } catch (e) { log(`[webhooks] webhooks.json could not be written: ${String(e && e.code || e).slice(0, 80)}`) }
  }
  const ofKey = (keyId) => [...subs.values()].filter((s) => s.key_id === keyId)

  /** Resolves the target's name now, so a subscription is refused up front rather than failing every delivery. */
  function resolvable (u) {
    const host = u.hostname.replace(/^\[|\]$/g, '')
    if (net.isIP(host)) return Promise.resolve(null)
    // One answer for both failures: a partner must not learn which internal names exist from what we refuse.
    return new Promise((r) => lookup(host, { all: true }, (err) => r(err ? 'url\'s host does not resolve to a public address' : null)))
  }

  async function create (key, body) {
    // ⚠ Every cap is checked again after the name is resolved: requests made at once all pass the first check, and the
    //   resolution is the await between it and the subscription being held.
    const capsHold = () => {
      if (ofKey(key.id).length >= key.webhooks_max) return { status: 409, body: { error: `this key holds ${key.webhooks_max} subscription${key.webhooks_max === 1 ? '' : 's'} at most; delete one first` } }
      if (subs.size >= SUBSCRIPTIONS_MAX) return { status: 503, body: { error: 'the server holds as many subscriptions as it takes; ask hello@proofofstock.com' }, headers: { 'retry-after': '3600' } }
      return null
    }
    if (unreadable) return READ_ONLY
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { status: 400, body: { error: 'the body must be a JSON object: { url, chain?, tokens?, types? }' } }
    const extra = Object.keys(body).filter((k) => !['url', 'chain', 'tokens', 'types'].includes(k))
    if (extra.length) return { status: 400, body: { error: `unknown field ${extra[0]}; a subscription takes url, chain, tokens and types` } }
    const t = checkTarget(body.url, { allowHttp, allowPrivate, self })
    if (t.error) return { status: 400, body: { error: t.error } }
    const f = parseFilter({ chain: body.chain ?? null, tokens: body.tokens ?? null, types: body.types ?? null }, { chains })
    if (f.error) return { status: 400, body: { error: f.error } }
    const capped = capsHold()
    if (capped) return capped
    const recent = (creates.get(key.id) || []).filter((ms) => now() - ms < 3600e3)
    if (recent.length >= CREATES_PER_HOUR) return { status: 429, body: { error: `at most ${CREATES_PER_HOUR} subscriptions are made per key per hour` }, headers: { 'retry-after': String(Math.ceil((3600e3 - (now() - recent[0])) / 1000)) } }
    recent.push(now()); creates.set(key.id, recent)
    const bad = await resolvable(t.url)
    if (bad) return { status: 400, body: { error: bad } }
    const after = capsHold()
    if (after) return after
    const s = { id: 'wh_' + crypto.randomBytes(8).toString('hex'), key_id: key.id, url: t.url.href, filter: { chain: f.chain, tokens: f.tokens, types: f.types }, secret: 'whsec_' + crypto.randomBytes(32).toString('base64url'),
      created_at: new Date(now()).toISOString(), epoch: store.epoch, cursor: store.hw, attempt: 0, next_at: now(), delivered: 0, missed: 0, last_ok_at: null, last_error: null, last_status: null, disabled_reason: null, last_test_at: 0 }
    subs.set(s.id, s)
    persist()
    return { status: 201, body: { subscription: publicSubscription(s), secret: s.secret, secret_note: 'Shown once. Check X-POS-Signature on every delivery: HMAC-SHA256 of "<t>.<raw body>" under this secret, hex, with t the unix seconds in the same header.', docs: `${origin}/docs/how-to/subscribe-to-signals.md` } }
  }

  function list (key) { return { status: 200, body: { subscriptions: ofKey(key.id).map(publicSubscription), max: key.webhooks_max } } }

  function remove (key, id) {
    const s = subs.get(id)
    if (!s || s.key_id !== key.id) return { status: 404, body: { error: 'no such subscription for this key' } }
    if (unreadable) return READ_ONLY
    subs.delete(id); persist()
    return { status: 200, body: { deleted: id } }
  }

  // A retry of the same batch carries the same delivery id; a receiver dedupes by each signal's id all the same.
  function payloadOf (s, signals, kind = 'signals') {
    const delivery = kind === 'ping' ? 'dl_ping_' + crypto.randomBytes(8).toString('hex') : 'dl_' + crypto.createHash('sha256').update(`${s.id}|${s.epoch}|${s.cursor}|${signals[signals.length - 1].seq}`).digest('hex').slice(0, 24)
    return { delivery, body: JSON.stringify({ subscription: s.id, delivery, kind, sent_at: new Date(now()).toISOString(), not_trading_signal: true, signals }) }
  }
  async function post (s, { delivery, body }) {
    const t = checkTarget(s.url, { allowHttp, allowPrivate, self })
    if (t.error) return { ok: false, status: null, error: 'target_refused' }
    const ts = Math.floor(now() / 1000)
    return send(t.url, body, { [SIGNATURE_HEADER]: signatureHeader(s.secret, ts, body), 'x-pos-delivery': delivery, 'x-pos-subscription': s.id }, { lookup, allowHttp })
  }

  /** A ping to the target, signed like any delivery. A paused subscription that answers 2xx resumes from the current signal. */
  async function test (key, id) {
    const s = subs.get(id)
    if (!s || s.key_id !== key.id) return { status: 404, body: { error: 'no such subscription for this key' } }
    if (unreadable) return READ_ONLY
    if (now() - (s.last_test_at || 0) < TEST_EVERY_S * 1000) return { status: 429, body: { error: `one test per ${TEST_EVERY_S} seconds per subscription` }, headers: { 'retry-after': String(Math.ceil((TEST_EVERY_S * 1000 - (now() - s.last_test_at)) / 1000)) } }
    s.last_test_at = now()
    const r = await post(s, payloadOf(s, [], 'ping'))
    // A paused subscription resumes where it stopped while the store still holds that point (an outage of ours or theirs
    // loses nothing inside the window); past it, from the current signal, counting what it missed.
    if (r.ok && s.disabled_reason) {
      s.disabled_reason = null; s.attempt = 0; s.next_at = now()
      if (s.epoch !== store.epoch || s.cursor < store.oldest - 1) { s.missed += Math.max(0, store.hw - s.cursor); s.epoch = store.epoch; s.cursor = store.hw }
    }
    persist()
    return { status: 200, body: { delivered: r.ok, status: r.status ?? null, error: r.ok ? null : r.error, subscription: publicSubscription(s) } }
  }

  async function runOne (s) {
    inFlight.add(s.id)
    let changed = false
    try {
      // The store started a new epoch (lost or reset): the old numbers mean nothing, so start from now and say so.
      if (s.epoch !== store.epoch) { s.epoch = store.epoch; s.cursor = store.hw; s.last_error = 'feed_reset'; changed = true; return }
      if (s.cursor < store.oldest - 1) { s.missed += store.oldest - 1 - s.cursor; s.cursor = store.oldest - 1; changed = true }
      const { signals, scanned_to: to } = store.after(s.cursor, s.filter, BATCH_MAX)
      if (!signals.length) { if (to !== s.cursor) { s.cursor = to; changed = true } return }
      changed = true
      const r = await post(s, payloadOf(s, signals))
      if (!subs.has(s.id)) return // deleted while in flight
      s.last_status = r.status ?? null
      if (r.ok) {
        s.cursor = signals.length < BATCH_MAX ? to : signals[signals.length - 1].seq
        s.delivered += signals.length; s.attempt = 0; s.next_at = now(); s.last_ok_at = new Date(now()).toISOString(); s.last_error = null
      } else {
        s.attempt = (s.attempt || 0) + 1; s.last_error = r.error
        if (s.attempt > BACKOFF_S.length) { s.disabled_reason = 'failing'; s.disabled_at = now(); s.attempt = 0; log(`[webhooks] ${s.id} paused after ${BACKOFF_S.length + 1} failed deliveries (${r.error})`) } else s.next_at = now() + BACKOFF_S[s.attempt - 1] * 1000
      }
    } finally { inFlight.delete(s.id); if (changed) persist() }
  }

  /**
   * One pass of the loop: the subscriptions that are due and not in flight, as many as there are free places of
   * IN_FLIGHT_MAX. Nothing waits for a slow target: it holds its own place until its timeout, and the next tick goes on
   * with the others. The returned promise is the deliveries this pass started.
   */
  function tick () {
    if (unreadable) return Promise.resolve([])
    // A key the owner revoked, or one that expired, pauses its subscriptions for good: were the key ever live again, they
    // would wait for a test from that key, never resume on their own with the backlog. Only a key record that says so
    // does this: keys that are not loaded (a missing or unreadable keys file) or an id the file does not hold leave the
    // subscriptions waiting, delivered again as soon as the key reads as active.
    // ⚠ A paused subscription of a gone key is deleted KEY_GONE_DELETE_DAYS later: its partner can no longer remove it.
    let changed = 0
    for (const [id, s] of subs) {
      const st = keyState(s.key_id)
      const gone = st === 'revoked' || st === 'expired'
      if (gone && !s.disabled_reason) { s.disabled_reason = 'key_inactive'; s.disabled_at = now(); changed++ }
      if (gone && s.disabled_reason === 'key_inactive') {
        if (!Number.isFinite(s.disabled_at)) { s.disabled_at = now(); changed++ } else if (now() - s.disabled_at > KEY_GONE_DELETE_DAYS * 86400e3 && !inFlight.has(id)) { subs.delete(id); changed++; log(`[webhooks] ${id} deleted: its key has been gone ${KEY_GONE_DELETE_DAYS} days`) }
      }
    }
    if (changed) persist()
    const due = [...subs.values()].filter((s) => !s.disabled_reason && s.next_at <= now() && !inFlight.has(s.id) && keyState(s.key_id) === 'active')
    const started = due.slice(0, Math.max(0, IN_FLIGHT_MAX - inFlight.size)).map((s) => runOne(s).catch((e) => log(`[webhooks] ${s.id}: ${String(e && e.message || e).slice(0, 120)}`)))
    return Promise.all(started)
  }

  return {
    create, list, remove, test, tick,
    start () { if (!timer) { timer = setInterval(() => { tick().catch(() => {}) }, TICK_MS); timer.unref() } },
    stop () { clearInterval(timer); timer = null },
    get size () { return subs.size },
    get durable () { return Boolean(file) && !unreadable },
    /** For /api/status: how many subscriptions, how many paused, how many waiting on a retry. No URL, no key. */
    status: () => { const all = [...subs.values()]; return { ...(unreadable ? { file_unreadable: true } : {}), subscriptions: all.length, paused: all.filter((s) => s.disabled_reason).length, retrying: all.filter((s) => !s.disabled_reason && s.attempt > 0).length } },
  }
}
