// apps/stocks-signals.mjs: the signal feed as the site serves it (PLAN-2026-12 stage 3): the pull feed, the webhook
// subscriptions and the partner tier, behind thin hooks in apps/stocks-web.mjs.
//
//   GET    /api/signals[?chain&since&cursor&tokens&symbols&types&limit]   the feed; free: delayed, newest few; key or pass: live
//   GET    /api/signals/webhooks                                  this key's subscriptions            (key)
//   POST   /api/signals/webhooks                                  { url, chain?, tokens?, types? }    (key)
//   DELETE /api/signals/webhooks/<id>                                                                 (key)
//   POST   /api/signals/webhooks/<id>/test                        a signed ping; resumes a paused one (key)
//
// The tiers, decided per request:
//   free     no key, no pass: signals the store took at least FREE_DELAY_S ago, from the last FREE_WINDOW_H hours, at
//            most FREE_LIMIT per answer; 1 unit of the free minute, like any API read.
//   pass     an x402 pass is live for this client (/api/pass): live, PARTNER_LIMIT per answer, the store's whole window.
//   partner  a valid X-POS-Key: the same, charged to the key's own minute, and the webhooks.
// Every request is charged through the site's limitGate, which charges a key to its own minute (apps/partner-keys.mjs).
//
// ⚠ NOTHING HERE READS A FILE OR CALLS OUT ON A REQUEST but a webhook's test ping. Signals are derived in the site's
//   background refresh from what it already holds in memory (the history store, the readings window, the B20 reader).

import { TYPE_NAMES, SIGNAL_TYPES, NOT_ADVICE, PREMIUM_SIGNAL_AT, PREMIUM_CLEAR_AT, parseFilter, registrySignals, caseSignals, premiumSignals, b20Signals, poolSignals, poolEventsOf } from '../evm/core/stocks/signals.mjs'
import { answerFirst, refusedAs } from './answer-first.mjs'
import { createSignalStore, RETAIN_DAYS } from './signals-store.mjs'
import { createWebhooks } from './signals-webhooks.mjs'
import { createPartnerKeys, KEY_HEADER } from './partner-keys.mjs'
import { readJsonBody } from './stocks-agent-test.mjs'
import { isIsoTime } from '../scripts/lib/mcp-args.mjs'
import { TICKER, tickerRefusalBody } from '../evm/core/stocks/ticker-arg.mjs'

export const FREE_DELAY_S = 3600
export const FREE_WINDOW_H = 24
export const FREE_LIMIT = 20
export const PARTNER_LIMIT = 200
export const WEBHOOK_MAX_BODY = 4096
/** Query parameter names that carry a credential: any of them in a URL is refused (the URL is in the web server's log). */
export const CREDENTIAL_PARAM = /^(x-pos-key|pos[_-]?key|key|api[_-]?key|access[_-]?token|token|secret|auth|authorization|password)$/i
export const KEY_IN_URL = 'a key travels in the X-POS-Key header, never in a URL: the web server writes URLs to its log. This request was not served; if that key was real, treat it as exposed and ask for a new one'

/**
 * @param {object} o
 * @param {string[]} o.chains
 * @param {string} o.origin             the public origin and path, for evidence links
 * @param {object} o.history            createHistoryStore(): raw(chain) -> { events, registry }
 * @param {(c:string)=>Map|null} o.readingsOf   the readings window's byToken of a chain
 * @param {(c:string)=>Array|null} o.trustedOf  the trusted records of a chain (freshRecords)
 * @param {(c:string)=>Set|null} o.trustedSet   the same as a set of addresses
 * @param {(c:string)=>(a:string)=>string} [o.claimGate]  the site's publication gate (apps/stocks-web.mjs claimGateOf):
 *   a look-alike signal (opened, changed) only for an address it answers 'ok' for. Absent: none is derived.
 * @param {object|null} o.b20           the B20 reader, or null
 * @param {object|null} o.pools         pool life's store (stage 1), or null: its events come through poolEventsOf()
 * @param {object} o.explorers          chain -> explorer base URL
 * @param {(ms:number)=>object} o.session  usEquitySession
 * @param {string|null} o.dir           STP_SIGNALS_DIR: the store, the subscriptions and the keys; null keeps all in memory
 */
/** The most tickers one symbols filter takes: each is a search of the issuer's list on every chain asked. */
export const MAX_SYMBOLS = 20

export function createSignals ({ chains, origin, history, readingsOf, trustedOf, trustedSet, claimGate = null, b20 = null, pools = null, explorers = {}, session = null, dir = null, keysDir = dir, key30KeysDir = null, now = () => Date.now(), log = () => {}, webhooks: whOpts = {}, resolveSymbol = null, keySessions = null }) {
  const store = createSignalStore({ dir, now, log })
  // The keys live where this process can read and not write (STP_PARTNER_KEYS_DIR on the host): a process taken over
  // cannot mint itself one. Without that setting they sit beside the store.
  const keys = createPartnerKeys({ dir: keysDir, soldDir: key30KeysDir, now, log, sessions: keySessions })
  const webhooks = createWebhooks({ store, dir, chains, now, log, origin, keyState: (id) => keys.state(id), ...whOpts })
  const counters = { refreshes: 0, failed: 0, last_ok_at: null, last_error: null, last_new: 0 }

  /**
   * Derives every signal from what the site holds now and takes the new ones. Never throws: each source is derived on
   * its own, so a bad row in one archive costs that source's signals for one refresh, never the others' or the site's.
   */
  function refresh () {
    const from = now() - RETAIN_DAYS * 86400e3
    const all = [], failed = []
    const take = (name, fn) => { try { for (const x of fn()) all.push(x) } catch (e) { failed.push(name); log(`[signals] ${name}: ${String(e && e.message || e).slice(0, 200)}`) } }
    for (const c of chains) {
      let h = null, set = null
      try { h = history.raw(c); set = trustedSet(c) } catch (e) { failed.push(`${c}:read`); continue }
      // The list locks unknown (no fresh list) is no trust: nothing is called listed, no original is named.
      const trusted = (a) => Boolean(set && set.has(a))
      take(`${c}:registry`, () => registrySignals({ chain: c, rows: h.registry, from, origin, trusted }))
      take(`${c}:cases`, () => { const g = claimGate ? claimGate(c) : () => 'unchecked'; return caseSignals({ chain: c, events: h.events, from, origin, trusted, claim: (a) => g(a) === 'ok' }) })
      take(`${c}:premium`, () => premiumSignals({ chain: c, byToken: readingsOf(c), records: trustedOf(c) || [], from, origin, session }))
      take(`${c}:pools`, () => poolSignals({ chain: c, events: poolEventsOf(pools, c), from, origin, explorer: explorers[c] || null }))
    }
    // The B20 outbox holds events for tokens trusted when they were read; one no longer trusted is still a fact.
    if (b20) take('b20', () => b20Signals({ events: b20.events(0, 100000).events, from, origin, explorer: explorers.base || null }))
    let fresh = []
    try { fresh = store.ingest(all) } catch (e) { failed.push('store'); log(`[signals] store: ${String(e && e.message || e).slice(0, 200)}`) }
    counters.refreshes++
    if (failed.length) { counters.failed++; counters.last_error = 'derive_failed: ' + failed.join(', ') } else { counters.last_ok_at = new Date(now()).toISOString(); counters.last_error = null }
    counters.last_new = fresh.length
    return fresh
  }

  /**
   * The symbols filter (owner, 15.12): each ticker resolved by the rule every tool shares (evm/core/stocks/ticker-arg.mjs)
   * on the chain asked, or on each chain when none is: the issuer's own list, exactly one token, a look-alike's ticker
   * never. Ambiguous on a chain is refused with the candidates; a ticker that resolves on no chain is refused too. The
   * addresses join the tokens filter, and the answer says what each ticker became. { tokens, resolved } or { status, body }.
   */
  // `tool` is what the caller is told to call again: the MCP tool's name, or the HTTP route's own (review of #539).
  // `resolve: false` checks the form only, the cheap part a route does before it charges; the search runs after.
  function symbolTokens (q, { tool = 'list_recent_signals', resolve = true } = {}) {
    const list = (v) => (v == null || v === '' ? [] : (Array.isArray(v) ? v : String(v).split(',')).map((s) => String(s).trim()).filter(Boolean))
    const syms = list(q.symbols)
    if (!syms.length) return { tokens: null, resolved: null }
    if (syms.length > MAX_SYMBOLS) return { status: 400, body: { error: `symbols takes at most ${MAX_SYMBOLS} tickers`, code: 'bad_arguments' } }
    const bad = syms.findIndex((s) => !TICKER.test(s))
    if (bad >= 0) return { status: 400, body: { error: `symbols[${bad}] must be a ticker or ISIN: 1 to 16 letters, digits, dots or dashes`, code: 'bad_arguments' } }
    const chain = q.chain || null
    if (chain && !chains.includes(chain)) return { status: 400, body: { error: `chain must be one of ${chains.join(', ')}` } }
    if (typeof resolveSymbol !== 'function') return { status: 400, body: { error: 'the symbols filter is not available on this server; pass tokens (addresses)', code: 'bad_arguments' } }
    if (!resolve) return { tokens: null, resolved: null }
    const tokens = [], resolved = []
    for (const s of [...new Set(syms)]) {
      let near = []
      const before = resolved.length
      for (const c of chain ? [chain] : chains) {
        let t
        try { t = resolveSymbol(c, s) } catch (e) { return { status: 503, body: { error: e && e.public ? e.message : `the ${c} registry is not loaded yet` } } }
        if (t.refusal === 'ticker_ambiguous') return { status: 400, body: { ...tickerRefusalBody(t, c, { tool, nothing: 'No signal was read.' }), symbol: s } }
        if (t.refusal) { near = near.concat(t.candidates || []); continue }
        tokens.push(t.address); resolved.push({ symbol: s, chain: c, address: t.address })
      }
      if (resolved.length === before) return { status: 400, body: { ...tickerRefusalBody({ refusal: 'ticker_not_exact', candidates: near.slice(0, 10) }, chain, { tool, nothing: 'No signal was read.' }), symbol: s } }
    }
    return { tokens, resolved }
  }

  /** One page of the feed for a tier: what GET /api/signals and the MCP tool answer. { status, body }. */
  function feed (q, tier, pre = null) {
    const sy = pre || symbolTokens(q)
    if (sy.status) return sy
    const own = q.tokens == null || q.tokens === '' ? [] : (Array.isArray(q.tokens) ? q.tokens : String(q.tokens).split(','))
    const f = parseFilter({ chain: q.chain ?? null, tokens: sy.tokens ? [...own, ...sy.tokens] : (q.tokens ?? null), types: q.types ?? null }, { chains })
    if (f.error) return { status: 400, body: { error: f.error } }
    if (q.since != null && q.since !== '' && !isIsoTime(String(q.since))) return { status: 400, body: { error: 'since must be an ISO time' } }
    const live = tier !== 'free'
    const cap = live ? PARTNER_LIMIT : FREE_LIMIT
    const lim = q.limit == null || q.limit === '' ? cap : Math.floor(Number(q.limit))
    if (!Number.isFinite(lim) || lim < 1) return { status: 400, body: { error: `limit must be a whole number from 1 to ${cap}` } }
    const t = now()
    const floorMs = live ? t - RETAIN_DAYS * 86400e3 : t - FREE_WINDOW_H * 3600e3
    const p = store.page({ cursor: q.cursor || null, floorMs, visibleMs: live ? Infinity : t - FREE_DELAY_S * 1000, sinceMs: q.since ? Date.parse(q.since) : null, filter: f, limit: Math.min(cap, lim), newest: !live, fair: !live })
    return { status: 200, body: {
      generated_at: new Date(t).toISOString(), tier, not_trading_signal: true, note: NOT_ADVICE,
      delayed_s: live ? 0 : FREE_DELAY_S, window_from: new Date(floorMs).toISOString(), limit: Math.min(cap, lim),
      // The free page is the newest of each type in turn, so one busy type never fills it alone; a live page is in order.
      selection: live ? 'in_order' : 'newest_round_robin_by_type',
      ...(live ? {} : { upgrade: `Live signals, ${PARTNER_LIMIT} a page over ${RETAIN_DAYS} days, and webhooks: a partner key (hello@proofofstock.com), or live pull for the length of an x402 pass (${origin}/api/pass). ${origin}/docs/how-to/subscribe-to-signals.md` }),
      filter: { chain: f.chain, tokens: f.tokens, types: f.types, since: q.since || null, ...(sy.resolved ? { symbols: [...new Set(sy.resolved.map((r) => r.symbol))] } : {}) },
      ...(sy.resolved ? { resolved_symbols: sy.resolved } : {}),
      count: p.signals.length, has_more: p.has_more, cursor: p.cursor_next, ...(p.cursor_reset ? { cursor_reset: true, cursor_note: 'that cursor is from an earlier run of the feed; this page starts at the start of your window' } : {}),
      ...(p.gap ? { gap: true, gap_note: 'signals after that cursor have left the feed\'s window; the archives they came from still hold them' } : {}),
      signals: p.signals,
      types_doc: `${origin}/docs/reference/http-api.md#route-signals`,
    } }
  }

  /**
   * The HTTP routes under /api/signals. Returns true when it answered. `ctx` is the site's own plumbing: send, the
   * limit gate (which charges a key to its own minute), and whether an x402 pass is live for this client.
   */
  async function route (req, res, url, sub, { send, limitGate, passActive, giveBack = () => {} }) {
    if (sub !== '/api/signals' && !sub.startsWith('/api/signals/')) return false
    const cors = { 'access-control-allow-origin': '*' }
    const noStore = { 'cache-control': 'no-store' }
    // The key belongs in a header: a key in the URL is in the web server's log already, so it is refused, said why.
    if ([...url.searchParams.keys()].some((k) => CREDENTIAL_PARAM.test(k))) { send(res, 400, { error: KEY_IN_URL }, undefined, { ...cors, ...noStore }); return true }
    if (sub === '/api/signals') {
      if (req.method !== 'GET' && req.method !== 'HEAD') { send(res, 405, { error: 'method not allowed' }, undefined, { allow: 'GET, HEAD' }); return true }
      const q = Object.fromEntries(url.searchParams)
      // A bad request is refused before it is charged, as every other route does.
      const pre = parseFilter({ chain: q.chain ?? null, tokens: q.tokens ?? null, types: q.types ?? null }, { chains })
      if (pre.error) { send(res, 400, { error: pre.error }, undefined, cors); return true }
      // The form of symbols is checked before the charge; the search of the issuer's lists runs after it, inside the
      // limiter, like every other read (review of #539: up to 20 searches a request outside it).
      const form = symbolTokens(q, { resolve: false })
      if (form.status) { send(res, form.status, form.body, undefined, cors); return true }
      // A key that is sent and wrong is refused here in its own words, never read as the free tier (limitGate says the
      // same for every other route).
      const k = keys.fromRequest(req)
      if (k && !k.ok) { send(res, k.status, { error: k.error }, undefined, { ...cors, ...noStore }); return true }
      // The search, once: before a payment is taken for the call, else after the gate. The page itself is read after the
      // payment, since what it shows depends on the pass; what it would refuse (since, limit) is asked before it.
      const first = answerFirst({ make: () => symbolTokens(q, { tool: 'GET /api/signals' }), refused: (s) => refusedAs(feed(q, 'free', s)) })
      const charge = {}
      if (await limitGate(req, res, { cors, charge, refuses: first.refuses })) return true
      const sy = await first.answer()
      if (sy.status) { giveBack(req, charge, sy.status); send(res, sy.status, sy.body, undefined, { ...cors, ...(sy.status === 503 ? { 'retry-after': '30' } : {}) }); return true }
      const r = feed(q, k ? 'partner' : passActive(req) ? 'pass' : 'free', sy)
      if (r.status !== 200) giveBack(req, charge, r.status)
      send(res, r.status, r.body, undefined, { ...cors, ...noStore })
      return true
    }
    const m = /^\/api\/signals\/webhooks(?:\/(wh_[0-9a-f]{16})(\/test)?)?$/.exec(sub)
    if (!m) { send(res, 404, { error: 'not found' }, undefined, cors); return true }
    // Webhooks are for partner keys: a server-to-server call, so no CORS is offered.
    const k = keys.fromRequest(req)
    if (!k) { send(res, 401, { error: `webhooks need a partner key in the ${KEY_HEADER} header; ask hello@proofofstock.com`, docs: `${origin}/docs/how-to/subscribe-to-signals.md` }, undefined, noStore); return true }
    if (!k.ok) { send(res, k.status, { error: k.error }, undefined, noStore); return true }
    const allow = !m[1] ? 'GET, HEAD, POST' : m[2] ? 'POST' : 'DELETE'
    const method = req.method === 'HEAD' ? 'GET' : req.method
    if (!allow.split(', ').includes(method)) { send(res, 405, { error: 'method not allowed' }, undefined, { ...noStore, allow }); return true }
    if (await limitGate(req, res, {})) return true
    let r
    if (!m[1] && method === 'GET') r = webhooks.list(k.key)
    else if (!m[1]) {
      const b = await readJsonBody(req, WEBHOOK_MAX_BODY)
      r = b.status ? { status: b.status, body: { error: b.error } } : await webhooks.create(k.key, b.json)
    } else if (m[2]) r = await webhooks.test(k.key, m[1])
    else r = webhooks.remove(k.key, m[1])
    send(res, r.status, r.body, undefined, { ...noStore, ...(r.headers || {}) })
    return true
  }

  return {
    refresh, route, feed, store, keys, webhooks,
    /** The MCP tool's answer: the free tier, always (an MCP client sends no key). */
    recent: (args = {}) => feed({ chain: args.chain ?? null, tokens: args.tokens ?? null, symbols: args.symbols ?? null, types: args.types ?? null, since: args.since ?? null, limit: args.limit ?? null }, 'free'),
    /**
     * For /api/status/signals: the feed's state, no key and no URL. The sequence, the count held and the last refresh's
     * new signals change the moment a signal is taken, an hour before the free feed shows it: only `full` (a partner
     * key) gets them, so the free tier cannot read a new signal's arrival off the status.
     */
    status: ({ full = false } = {}) => {
      const { last_new: lastNew, ...rest } = counters
      return { durable: store.durable, epoch: store.epoch, ...(full ? { last_seq: store.hw, held: store.size, last_new: lastNew } : {}), capped: store.capped, keys_loaded: keys.enabled(), ...rest, webhooks: webhooks.status() }
    },
    start () { webhooks.start() },
    stop () { webhooks.stop() },
  }
}

export { TYPE_NAMES, SIGNAL_TYPES, PREMIUM_SIGNAL_AT, PREMIUM_CLEAR_AT, KEY_HEADER }
