// @ts-check
// apps/server-5xx-reasons.test.mjs: every 5xx answer counted with its reason from a closed list (apps/server-5xx-reasons.mjs),
// kept in the server timings' day file as `s5xx_by`, said on /stats, and judged by the status line's rule. Synthetic
// requests and synthetic lists only; no node, no aggregator.
//
// Run: node apps/server-5xx-reasons.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { S5XX_REASONS, HELD_REASONS, isReason, asReason, heldReason, tag5xx, taggedReason, carry5xx, reasonOfFinished, verifyRefusalReason, caughtReason, payFailReason, judge5xx, REFUSAL_SHARE, REFUSAL_MIN } from './server-5xx-reasons.mjs'
import { createServerTimings, serverPanel, serverToday, reasonsOf } from './stocks-server-timings.mjs'
import { statsPage } from './stocks-stats.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { createSimulator } from './stocks-simulate.mjs'
import { createChecker } from './stocks-check-before-buy.mjs'
import { createDrain } from './graceful-stop.mjs'
import { parseInput as simulateInput } from '../evm/core/stocks/simulate.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'
import { ISSUER_ADDRESS_PREFIX, REGISTRY_FRESH_S } from '../evm/core/stocks/verify.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + String(detail) : ''); failures.push(l); console.log(l)
}

console.log('the closed list')
{
  check('the base reasons are the nine named', S5XX_REASONS.join() === 'registry_not_loaded,registry_stale,held,restarting,upstream,busy,timeout,unhandled,other')
  check('a hold\'s reason is held:<reason> only when it is on the closed list, else held', heldReason('newly_listed') === 'held:newly_listed' && heldReason('factory_conflict') === 'held:factory_conflict' && heldReason('sources_disagree') === 'held:sources_disagree' && heldReason('made_up') === 'held' && heldReason(null) === 'held' && heldReason('__proto__') === 'held')
  check('HELD_REASONS holds the list locks\' and the holds\' reasons', ['issuer_prefix_mismatch', 'factory_conflict', 'awaiting_factory_confirmation', 'listing_burst', 'chain_unconfirmed', 'newly_listed', 'sources_disagree'].every((r) => HELD_REASONS.includes(r)))
  check('a hold for the factory mirror\'s failed chain read is upstream, never a designed refusal', heldReason('factory_check_unavailable') === 'upstream' && !HELD_REASONS.includes('factory_check_unavailable') && !isReason('held:factory_check_unavailable') && verifyRefusalReason({ reason: 'factory_check_unavailable' }, true) === 'upstream')
  check('a caught throw is the list\'s reason only for our own public error; any other throw is unhandled', caughtReason(Object.assign(new Error('x'), { public: true }), () => 'registry_stale') === 'registry_stale' && caughtReason(new TypeError('x'), () => 'registry_stale') === 'unhandled' && caughtReason(null, () => 'registry_stale') === 'unhandled' && caughtReason({ public: 'yes' }, () => 'registry_stale') === 'unhandled')
  check('a refused payment: a stop is restarting, an unknown outcome upstream, anything else untagged', payFailReason({ restarting: true }) === 'restarting' && payFailReason({ pending: true }) === 'upstream' && payFailReason({ code: 'payment_unknown' }) === 'upstream' && payFailReason({ status: 402 }) === null && payFailReason(null) === null)
  check('anything off the list is other: a word, a held: with a made-up reason, a number', !isReason('held:<script>') && asReason('held:<script>') === 'other' && asReason('teapot') === 'other' && asReason(503) === 'other' && asReason(undefined) === 'other' && asReason('busy') === 'busy')
  check('a verify refusal: registry_unavailable is not loaded or stale, by whether a read exists; a hold is held:<reason>', verifyRefusalReason({ reason: 'registry_unavailable' }, false) === 'registry_not_loaded' && verifyRefusalReason({ reason: 'registry_unavailable' }, true) === 'registry_stale' && verifyRefusalReason({ reason: 'newly_listed' }, true) === 'held:newly_listed' && verifyRefusalReason({}, true) === 'other' && verifyRefusalReason(null, true) === 'other')
}

console.log('the tag')
{
  const r = tag5xx({ status: 503, body: { error: 'x' } }, 'registry_stale')
  check('a tag is not in the JSON nor in a spread copy', JSON.stringify(r) === '{"status":503,"body":{"error":"x"}}' && taggedReason({ ...r }) === null && Object.keys(r).join() === 'status,body')
  check('...and is read back', taggedReason(r) === 'registry_stale')
  const res = { statusCode: 503 }
  check('an untagged 5xx is other', reasonOfFinished(res) === 'other')
  carry5xx(r, res)
  check('a result\'s tag carries over to the response that sends it', reasonOfFinished(res) === 'registry_stale')
  check('an answer below 500 has no reason, tagged or not', reasonOfFinished(tag5xx({ statusCode: 200 }, 'busy')) === null && reasonOfFinished({ statusCode: 404 }) === null)
  check('a tag off the list is stored as other', taggedReason(tag5xx({}, 'held:anything')) === 'other')
  check('carrying from an untagged result sets nothing', taggedReason(carry5xx({}, {})) === null)
  check('a later tag replaces an earlier one: a route that tagged and then threw is unhandled', taggedReason(tag5xx(tag5xx({}, 'registry_stale'), 'unhandled')) === 'unhandled')
}

console.log('the day file')
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's5xx-day-'))
  const clock = Date.parse('2026-12-20T10:00:00Z')
  const t = createServerTimings({ dir, now: () => clock, cgroup: () => null })
  t.request('page/verify', 3, 503, 'registry_stale'); t.request('page/verify', 3, 503, 'registry_stale'); t.request('page/verify', 3, 503, 'held:newly_listed')
  t.request('page/verify', 3, 200, 'busy'); t.request('api/simulate', 3, 503); t.request('api/simulate', 3, 500, '../../etc/passwd')
  const d = t.current()
  check('5xx counted by reason per route group, a 200 never', JSON.stringify(d.requests['page/verify'].s5xx_by) === '{"registry_stale":2,"held:newly_listed":1}' && d.requests['page/verify'].s5xx === 3)
  check('an untagged 5xx and a word off the list are other', JSON.stringify(d.requests['api/simulate'].s5xx_by) === '{"other":2}')
  t.flush()
  const again = createServerTimings({ dir, now: () => clock, cgroup: () => null })
  again.request('page/verify', 3, 503, 'registry_stale')
  check('the reasons survive a restart: read back from the file, then counted on', again.current().requests['page/verify'].s5xx_by.registry_stale === 3 && again.current().requests['page/verify'].s5xx === 4)
  // A day file from before s5xx_by: read as it is, and its 5xx are `other`, never a designed refusal.
  const oldDay = '2026-12-19'
  fs.writeFileSync(path.join(dir, `server-${oldDay}.json`), JSON.stringify({ day: oldDay, requests: { 'page/verify': { n: 40, hist: { 30: 40 }, max: 4, slow: 0, s5xx: 7 } }, upstream: {}, jobs: {}, caches: {}, lag: { hist: {}, max: 0 }, process: {} }))
  const old = createServerTimings({ dir, now: () => Date.parse(oldDay + 'T12:00:00Z'), cgroup: () => null })
  old.request('page/verify', 3, 503, 'held:newly_listed')
  const od = old.current().requests['page/verify']
  check('an old file without s5xx_by is read: its counts go on, the new 5xx gets its reason', od.n === 41 && od.s5xx === 8 && JSON.stringify(od.s5xx_by) === '{"held:newly_listed":1}')
  check('...and what no reason explains is other', JSON.stringify(reasonsOf(od)) === '{"held:newly_listed":1,"other":7}' && JSON.stringify(reasonsOf({ s5xx: 2 })) === '{"other":2}' && JSON.stringify(reasonsOf({})) === '{}')
  // A torn or edited s5xx_by: only the closed list's words with whole counts are kept.
  const torn = '2026-12-18'
  fs.writeFileSync(path.join(dir, `server-${torn}.json`), JSON.stringify({ day: torn, requests: { a: { n: 9, hist: {}, max: 1, s5xx: 3, s5xx_by: { busy: 2, '<img>': 5, unhandled: -1, upstream: 1.5, 'held:nope': 1 } }, b: { n: 1, hist: {}, max: 1, s5xx: 0, s5xx_by: 'x' } } }))
  const tt = createServerTimings({ dir, now: () => Date.parse(torn + 'T12:00:00Z'), cgroup: () => null })
  const ta = tt.current().requests
  check('a torn s5xx_by keeps only the list\'s words with whole counts; a non-object is dropped', JSON.stringify(ta.a.s5xx_by) === '{"busy":2}' && !('s5xx_by' in ta.b))
  check('...and the panel still renders, the old day\'s 5xx titled other', /<td class="n" title="other 7, held:newly_listed 1">8<\/td>/.test(serverPanel(old.days(1))), serverPanel(old.days(1)).match(/<td class="n"[^>]*title="[^"]*"/g))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('the Server panel and the status line\'s words')
{
  const t = createServerTimings({ cgroup: () => null })
  for (let i = 0; i < 2000; i++) t.request('page/verify', 2, 200)
  for (let i = 0; i < 12; i++) t.request('page/verify', 2, 503, 'registry_stale')
  for (let i = 0; i < 3; i++) t.request('page/verify', 2, 503, 'held:newly_listed')
  for (let i = 0; i < 1000; i++) t.request('api/simulate', 2, 200)
  for (let i = 0; i < 5; i++) t.request('api/simulate', 2, 503, 'upstream')
  const days = [{ day: t.current().day, data: t.current() }]
  const html = serverPanel(days)
  check('the 5xx cell\'s title gives the reasons, most first', /<td class="n" title="registry_stale 12, held:newly_listed 3">15<\/td>/.test(html) && /<td class="n" title="upstream 5">5<\/td>/.test(html), (html.match(/<td class="n" title="[^"]*">\d+<\/td>/g) || []).join(' '))
  const h = serverToday(days)
  check('the status line\'s text names each route and its reasons', h?.text === 'Server: 20 5xx answers today (15 /verify: registry_stale 12, held:newly_listed 3 · 5 simulate: upstream 5)', h?.text)
  check('...and few designed refusals of many requests are no problem', h?.level === null && h?.deliberate === 15, JSON.stringify(h))
  const evil = createServerTimings({ cgroup: () => null })
  evil.request('<b>x</b>', 1, 503, '<b>')
  check('every name in the panel is escaped', !/<b>x<\/b>/.test(serverPanel([{ day: evil.current().day, data: evil.current() }])))
}

console.log('the rule')
{
  /** @param {number} n @param {Record<string, number>} by */
  const one = (n, by) => judge5xx([{ group: 'page/verify', n, s5xx: Object.values(by).reduce((a, b) => a + b, 0), by }]).level
  check('one unhandled 5xx is a problem, red, whatever the traffic', one(1e6, { unhandled: 1 }) === 'bad')
  check('one unexplained (other) 5xx is a problem, red', one(1e6, { other: 1 }) === 'bad')
  check(`designed refusals below ${REFUSAL_SHARE * 100}% of the route's requests are no problem`, one(10000, { registry_stale: 50, 'held:newly_listed': 40 }) === null)
  check(`...nor fewer than ${REFUSAL_MIN} of them on a quiet day`, one(10, { registry_not_loaded: REFUSAL_MIN - 1 }) === null)
  check('...above the share and the count they are many: red', one(1000, { registry_stale: 11 }) === 'bad' && one(100, { held: 3, registry_not_loaded: 3 }) === 'bad')
  check('...the share is the route\'s own, never the whole server\'s', judge5xx([{ group: 'page/verify', n: 100, s5xx: 6, by: { registry_stale: 6 } }, { group: 'home', n: 1e6, s5xx: 0, by: {} }]).level === 'bad')
  check('upstream and busy by the same share are amber, never red', one(100, { upstream: 6 }) === 'warn' && one(100, { busy: 6 }) === 'warn' && one(1e5, { upstream: 6 }) === null)
  check('a timeout is a fault at any count: red', one(1e6, { timeout: 1 }) === 'bad')
  check('a restart\'s refusals are designed: few are no problem, many are red', one(10000, { restarting: 20 }) === null && one(100, { restarting: 6 }) === 'bad')
  check('the day is its worst route: an amber and a red is red', judge5xx([{ group: 'a', n: 100, s5xx: 6, by: { busy: 6 } }, { group: 'b', n: 1e6, s5xx: 1, by: { other: 1 } }]).level === 'bad' && judge5xx([{ group: 'b', n: 1e6, s5xx: 1, by: { other: 1 } }, { group: 'a', n: 100, s5xx: 6, by: { busy: 6 } }]).level === 'bad')
}

console.log('the status line on /stats')
{
  const NOW = Date.parse('2026-12-10T12:00:00Z')
  const okRun = { started_at: '2026-12-10T11:50:00Z', duration_s: 100, budget_s: 600, rows_written: 4, tokens_considered: 4 }
  /** @param {any} health */
  const page = (health) => statsPage({ days: [], runs: { base: [okRun] }, exam: { passed: 5, total: 5, failures_total: 0 }, now: NOW, version: 't', assets: { css: 'a', docsCss: 'b' }, health })
  /** @param {string} html */
  const statusOf = (html) => (html.match(/<div class="sx-status [a-z]+" role="status">[\s\S]*?<\/div>/) || [''])[0]
  /** @param {Record<string, [number, Record<string, number>]>} groups */
  const today = (groups) => {
    const t = createServerTimings({ cgroup: () => null })
    for (const [g, [n, by]] of Object.entries(groups)) {
      let left = n
      for (const [k, c] of Object.entries(by)) for (let i = 0; i < c; i++) { t.request(g, 1, k === 'unhandled' ? 500 : 503, k); left-- }
      for (let i = 0; i < left; i++) t.request(g, 1, 200)
    }
    return serverToday([{ day: t.current().day, data: t.current() }])
  }
  const calm = statusOf(page(today({ 'page/verify': [3000, { registry_stale: 12, 'held:newly_listed': 3 }] })))
  check('designed refusals of a busy day light no dot: all clear, and the line names them', /class="sx-status ok"/.test(calm) && /5xx today: 15 refused by design \(15 \/verify: registry_stale 12, held:newly_listed 3\)/.test(calm) && !/sx-dot bad/.test(calm), calm)
  const mixed = statusOf(page(today({ 'page/verify': [3000, { registry_stale: 12 }], 'api/simulate': [3000, { upstream: 4 }] })))
  check('...and only the designed refusals are called by design: upstream and busy are named apart', /class="sx-status ok"/.test(mixed) && /5xx today: 12 refused by design, 4 upstream or busy \(12 \/verify: registry_stale 12 · 4 simulate: upstream 4\)/.test(mixed), mixed)
  const crash = statusOf(page(today({ 'page/verify': [3000, { registry_stale: 12 }], 'page/stats': [10, { unhandled: 1 }] })))
  check('one unhandled 5xx lights the red dot, with every route\'s reasons', /sx-dot bad/.test(crash) && /<label class="sx-prob bad" for="sx-t-server">Server: 13 5xx answers today \(12 \/verify: registry_stale 12 · 1 \/stats: unhandled 1\)<\/label>/.test(crash), crash)
  const many = statusOf(page(today({ 'page/verify': [200, { registry_stale: 20 }] })))
  check('many designed refusals light it too', /sx-dot bad/.test(many) && /Server: 20 5xx answers today \(20 \/verify: registry_stale 20\)/.test(many), many)
  const slow = statusOf(page(today({ 'api/simulate': [100, { upstream: 9 }] })))
  check('many upstream failures are amber', /sx-dot warn/.test(slow) && /sx-prob warn" for="sx-t-server">Server: 9 5xx answers today \(9 simulate: upstream 9\)/.test(slow), slow)
  const legacy = statusOf(page({ day: '2026-12-10', requests: 10, s5xx: 2 }))
  check('a health with no reasons keeps the old rule: any 5xx is red', /sx-dot bad/.test(legacy) && /Server: 2 5xx answers today/.test(legacy), legacy)
}

console.log('a throw around the ticker search')
{
  /** @param {() => never} thr */
  const both = async (thr) => {
    const sim = createSimulator(/** @type {any} */ ({ data: { snapshot: () => ({ records: [] }), find: thr }, fetchImpl: async () => { throw new Error('no network here') }, env: {}, log: () => {} }))
    const r = await sim.run(/** @type {any} */ (simulateInput({ chain: 'base', token: 'TSLA', usd: 25 })).input, { client: 'c' })
    const ck = createChecker(/** @type {any} */ ({ simulate: async () => { throw new Error('not asked') }, passport: async () => ({ status: 200, body: {} }), find: thr, unreadReason: () => 'registry_stale' }))
    const c = await ck.run(/** @type {any} */ ({ chain: 'base', token: 'TSLA', usd: 25 }), /** @type {any} */ ({}))
    return [r.status, taggedReason(r), c.status, taggedReason(/** @type {any} */ (c))].join()
  }
  const bug = await both(() => { throw new TypeError('x is not a function') })
  check('simulate_buy and check_before_buy: a non-public throw from the search is a 503 counted unhandled', bug === '503,unhandled,503,unhandled', bug)
  const unread = await both(() => { throw Object.assign(new Error('the list could not be read'), { public: true }) })
  check('...and our own public "list unread" error the list\'s reason', unread === '503,registry_stale,503,registry_stale', unread)
}

console.log('tagged where the 5xx is made')
{
  const P = ISSUER_ADDRESS_PREFIX.base
  /** @param {number} n */
  const B = (n) => P + n.toString(16).padStart(18, '0')
  const A1 = B(1), A2 = B(2), R1 = '0x' + 'cc'.repeat(20)
  const NOW = Date.parse('2026-12-12T12:00:00Z')
  const iso = (/** @type {number} */ ms) => new Date(ms).toISOString()
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 's5xx-web-'))
  /** @param {string} name */
  const roots = (name) => {
    const base = path.join(tmp, name, 'base'), rh = path.join(tmp, name, 'rh')
    for (const r of [base, rh]) fs.mkdirSync(path.join(r, 'stock-peg', 'history'), { recursive: true })
    return { base, robinhood: rh }
  }
  let listsUp = true
  /** @param {string} address @param {number} i */
  const rec = (address, i) => ({ contract_address: address, symbol: `T${i}c`, name: `T${i} Inc.`, isin: 'US' + String(i).padStart(10, '0'), multiplier: '1', nav_price: '10', nav_price_updated_at: iso(NOW - 3600e3), total_supply: '5' })
  /** @param {unknown} url */
  const fetchImpl = async (url) => {
    const u = String(url)
    const ok = (/** @type {any} */ body) => ({ ok: true, status: 200, json: async () => body })
    if (!listsUp) return { ok: false, status: 503, json: async () => ({}) }
    if (u.startsWith(COINBASE_URL)) return ok({ tokens: [A1, A2].map(rec) })
    if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R1 }] }] })
    if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
    return { ok: false, status: 404, json: async () => ({}) }
  }
  // The chain check never confirms: with no archive, every listed address waits for it (held: chain_unconfirmed).
  /** @param {any} _f @param {any} o */
  const checker = async (_f, o) => ({ status: 'failed', at: iso(o.now()), operators: [], block: 1, why: 'check_error' })
  /** @param {string} name @param {{ t: number }} clock @param {any} [extra] */
  async function serve (name, clock, extra = {}) {
    const app = /** @type {any} */ (createStocksWeb(/** @type {any} */ ({ roots: roots(name), fetchImpl, now: () => clock.t, log: () => {}, listLocks: false, analytics: { enabled: false }, exam: { url: null }, x402Module: null,
      agentTestDir: path.join(tmp, 'at-' + name), coIssuers: { enabled: false }, listingHold: { checker, dir: null, creationOf: () => null }, ...extra })))
    const { port } = await app.start(0, '127.0.0.1')
    /** @param {string} p @param {Record<string, string>} [headers] */
    const get = async (p, headers = {}) => { const res = await fetch(`http://127.0.0.1:${port}${p.startsWith('/healthz') ? '' : '/stocks'}${p}`, { headers }); await res.text(); return res.status }
    await new Promise((r) => setTimeout(r, 10))
    /** @param {string} g */
    const by = (g) => JSON.stringify(app.timings.current().requests[g]?.s5xx_by || {})
    return { app, get, by }
  }
  const settle = () => new Promise((r) => setTimeout(r, 30))

  // 1. Never loaded: the issuers' lists answer 503 from the start.
  listsUp = false
  {
    const clock = { t: NOW }
    // A request marked x-test-pretag is tagged before the route runs: a route that tagged its answer and then threw.
    /** @param {any} server @param {any} o */
    const create = (server, o) => { server.prependListener('request', (/** @type {any} */ req, /** @type {any} */ res) => { if (req.headers['x-test-pretag']) tag5xx(res, 'registry_stale') }); return createDrain(server, o) }
    const s = await serve('never', clock, { oldToolNames: { report () { throw new Error('boom') }, count () {} }, drain: { create } })
    try {
      await s.app.refreshAll()
      const st = [await s.get(`/verify?chain=base&address=${A1}`), await s.get(`/verify?chain=base&addresses=${A1},${A2}`), await s.get(`/api/passport?chain=base&address=${A1}`), await s.get('/api/passport?chain=base&ticker=T1c'),
        await s.get(`/api/simulate?chain=base&token=${A1}&usd=25`, { 'x-real-ip': '198.51.100.70' }), await s.get('/api/simulate?chain=base&token=T1c&usd=25', { 'x-real-ip': '198.51.100.71' }), await s.get('/api/check_before_buy?chain=base&token=T1c&usd=25', { 'x-real-ip': '198.51.100.72' }),
        await s.get('/api/find?q=T1c'), await s.get('/api/find?chain=base&q=T1c'), await s.get('/tokenlist.json'), await s.get('/healthz')]
      await settle()
      check('a list never read: every one of those routes answers 503', st.every((x) => x === 503), st.join())
      check('...counted as registry_not_loaded at /verify, single and batch', s.by('page/verify') === '{"registry_not_loaded":2}', s.by('page/verify'))
      check('...at /api/passport, by address and by ticker', s.by('api/passport') === '{"registry_not_loaded":2}', s.by('api/passport'))
      check('...at /api/simulate, by address (the verdict\'s 503) and by ticker (the search\'s)', s.by('api/simulate') === '{"registry_not_loaded":2}', s.by('api/simulate'))
      check('...at check_before_buy by ticker, /api/find, the token list and /healthz', s.by('api/check_before_buy') === '{"registry_not_loaded":1}' && s.by('api/find') === '{"registry_not_loaded":2}' && s.by('static') === '{"registry_not_loaded":1}' && s.by('other') === '{"registry_not_loaded":1}', [s.by('api/check_before_buy'), s.by('api/find'), s.by('static'), s.by('other')].join(' '))
      // A route that throws: the site's own 500, tagged unhandled.
      const crash = await s.get('/stats', { 'x-pos-stats': 'gate' })
      // A 5xx nobody tagged: the look-alike token list cannot be read (no impostors.json here).
      const untagged = await s.get('/tokenlist-impostors.json')
      await settle()
      check('an exception in a route is a 500 counted unhandled', crash === 500 && s.by('page/stats') === '{"unhandled":1}', `${crash} ${s.by('page/stats')}`)
      const pre = await s.get('/stats', { 'x-pos-stats': 'gate', 'x-test-pretag': '1' })
      await settle()
      check('a route that tagged its answer and then threw is counted unhandled, never by its earlier tag', pre === 500 && s.by('page/stats') === '{"unhandled":2}', `${pre} ${s.by('page/stats')}`)
      check('a 5xx nobody tagged is counted other', untagged === 503 && s.by('static') === '{"registry_not_loaded":1,"other":1}', `${untagged} ${s.by('static')}`)
    } finally { await s.app.stop() }
  }

  // 2. Read, then not read again for longer than the list may be old; 3. read and held.
  listsUp = true
  {
    const clock = { t: NOW }
    const s = await serve('read', clock)
    try {
      await s.app.refreshAll(); await s.app.holdSettled()
      const held = [await s.get(`/verify?chain=base&address=${A1}`), await s.get(`/verify?chain=base&addresses=${A1},${A2}`), await s.get(`/api/passport?chain=base&address=${A1}`), await s.get(`/api/simulate?chain=base&token=${A1}&usd=25`, { 'x-real-ip': '198.51.100.80' }), await s.get(`/verify?chain=robinhood&address=${R1}`)]
      await settle()
      check('a record held for its chain check: 503 on each route', held.every((x) => x === 503), held.join())
      check('...counted as held:chain_unconfirmed at /verify (single, batch, the other chain), /api/passport and /api/simulate', s.by('page/verify') === '{"held:chain_unconfirmed":3}' && s.by('api/passport') === '{"held:chain_unconfirmed":1}' && s.by('api/simulate') === '{"held:chain_unconfirmed":1}', [s.by('page/verify'), s.by('api/passport'), s.by('api/simulate')].join(' '))
      clock.t = NOW + (REGISTRY_FRESH_S + 60) * 1000
      const stale = [await s.get(`/verify?chain=base&address=${A1}`), await s.get(`/verify?chain=base&addresses=${A1},${A2}`), await s.get(`/api/passport?chain=base&address=${A1}`), await s.get(`/api/simulate?chain=base&token=${A1}&usd=25`, { 'x-real-ip': '198.51.100.81' }), await s.get('/tokenlist.json'), await s.get('/api/find?chain=base&q=T1c')]
      await settle()
      check('a list not read lately: 503 on each route', stale.every((x) => x === 503), stale.join())
      check('...counted as registry_stale, never not loaded', s.by('page/verify') === '{"held:chain_unconfirmed":3,"registry_stale":2}' && s.by('api/passport') === '{"held:chain_unconfirmed":1,"registry_stale":1}' && s.by('api/simulate') === '{"held:chain_unconfirmed":1,"registry_stale":1}' && s.by('static') === '{"registry_stale":1}' && s.by('api/find') === '{"registry_stale":1}', [s.by('page/verify'), s.by('api/passport'), s.by('api/simulate'), s.by('static'), s.by('api/find')].join(' '))
      check('...and no address, path or query is a key', !/0x|chain=|T1c/.test(JSON.stringify(s.app.timings.current().requests)))
    } finally { await s.app.stop() }
  }
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
