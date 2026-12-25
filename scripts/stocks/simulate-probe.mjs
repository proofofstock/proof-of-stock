// scripts/stocks/simulate-probe.mjs: does simulate_buy, and check_before_buy over it, still answer? Asked from stp-health
// (scripts/stocks/health-check.mjs) on every other pass, about every 30 minutes (probe-cadence.mjs: 25 minutes or more
// since the last run, kept in the state file as `last_run_at`; owner, 25.12), on the host, against the site itself (owner, 05.12.2026: it broke
// several times in a week, a crash on chain=constructor among them, and the host noticed none of it; the analytics, read by
// hand, did).
//
// Each run makes a small, paced set of calls (PROBE_CALLS): simulate_buy for one deep token per chain, asked by its issuer
// ticker as an agent would, and one check_before_buy, which takes only an address: the address simulate_buy resolved in
// the same run (when it did not, the check is skipped that run, neither passed nor failed). Each answer is held to the documented shape (docs/simulate-buy-tz.md §5.7, §8; the enums in
// evm/core/stocks/simulate.mjs and check-before-buy.mjs):
//   - simulate_buy: `quoted` with a buy quote that has tokens out and a sell-back `ok`; or `checked`, the quote `unknown`
//     or `no_route` with a reason from the enum (an outage upstream is a valid answer, and the lines below say whose);
//     or `refused` for one of the issuer's own facts about a listed token (paused).
//   - check_before_buy: a decision from the enum, made of rules whose every `null` has a reason from the enum.
// A 5xx (or any status but 200), an answer that is not JSON, a timeout, an outcome or reason outside the enums: a failed
// call. And for each simulate_buy it records whether each quote source's line (aerodrome, kyberswap) answered at all:
// `ok` and `no_route` did; `unknown` for an outage (SILENT_REASONS) did not; `unknown` for a fact about the venue (it
// does not serve the token, the issuer does not allow it) says nothing of the source and is not counted.
// And whether the deep token got a quote at all while its lines answered: none twice in a row is an alert too, because
// "no route for the deepest token" from lines that work is a broken pool map, not a market fact.
//
// Alerts, like the outside canary's (canaryChecks): a call that failed PROBE_FAILED_IN_A_ROW runs in a row is an alert,
// told at once; the first run it passes again clears it. One failed run says nothing either way: it can be the network.
// Runs, not stp-health passes: with a run about every 30 minutes, a broken simulate_buy is told about an hour later.
// A source line that did not answer as many runs in a row is an alert of its own, and so is the deep token unquoted.
//
// ⚠ COUNTS AND REASONS ONLY. No answer body, no summary sentence, no number from an answer goes into a message, the
//   state file or the journal: the reason codes are this file's own, or a value the enums above allow.
// ⚠ THE KEY. A partner key (scripts/stocks/partner-key.mjs) from STP_PROBE_KEY, which the unit reads from an
//   EnvironmentFile (deployment/systemd/stp-health.service): sent as X-POS-Key so the probe is charged to its own minute,
//   never to the free one, and never printed. Without it the probe asks on the free minute (it fits: PROBE_UNITS).
import fs from 'node:fs'
import path from 'node:path'
import { OUTCOMES, REFUSALS, QUOTE_RESULTS, QUOTE_SOURCES, QUOTE_REASONS, SIMULATE_UNITS } from '../../evm/core/stocks/simulate.mjs'
import { DECISIONS, UNKNOWN_REASONS, FAIL_REASONS, decisionOf } from '../../evm/core/stocks/check-before-buy.mjs'
import { PROBE_APART_MIN, lastRunOf } from './probe-cadence.mjs'
export { probeDue, PROBE_EVERY_MS, PROBE_APART_MIN } from './probe-cadence.mjs'

/** The calls of one run, in order. A deep token per chain, by its issuer ticker: resolved by the site as an agent would.
 * The check goes after the simulate of its chain, whose resolved address it is asked with. */
export const PROBE_TOKENS = Object.freeze({ base: 'NVDAc', robinhood: 'TSLA' })
export const PROBE_USD = 25
export const PROBE_CALLS = Object.freeze([
  Object.freeze({ name: 'simulate:base', kind: 'simulate', chain: 'base' }),
  Object.freeze({ name: 'simulate:robinhood', kind: 'simulate', chain: 'robinhood' }),
  Object.freeze({ name: 'check:base', kind: 'check', chain: 'base' }),
])
/** What one run costs on the limiter: a simulate and a check without a wallet are SIMULATE_UNITS each. */
export const PROBE_UNITS = 3 * SIMULATE_UNITS
/** Between two calls: a trickle, never a burst at the aggregator. */
export const PROBE_PACE_MS = 2000
/** One call's own limit. The site answers a simulate within its own deadline, well under this. */
export const PROBE_TIMEOUT_MS = 30_000
export const PROBE_FAILED_IN_A_ROW = 2
/** The refusals that are the issuer's facts about a token still on its list; any other refusal of the probe token is wrong. */
export const PROBE_REFUSALS_OK = Object.freeze(['paused', 'paused_unknown', 'transfers_paused'])
/** Our own reason codes for a failed call: never text from the answer. */
export const PROBE_FAILURES = Object.freeze(['timeout', 'unreachable', 'not_json', 'not_an_object', 'bad_outcome', 'bad_reason', 'quote_not_ok', 'no_tokens_out', 'sell_back_not_ok', 'refused', 'bad_decision', 'no_rules', 'rule_without_reason', 'decision_not_its_rules'])
export const PROBE_UA = 'proofofstock-probe'

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v)

/** The partner key goes only over https, or to this host itself: never in clear text across a network. */
/** The hosts the probe key may go to over https: our own site only (review of #715: https alone let a mis-set site carry it off). */
export const KEY_HOSTS = Object.freeze(['proofofstock.com', 'www.proofofstock.com'])
export function keyAllowed (site) {
  try { const u = new URL(site); return (u.protocol === 'https:' && KEY_HOSTS.includes(u.hostname) && !u.username && !u.password) || (u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) } catch (_) { return false }
}

/** The `unknown` reasons that are an outage of the source (or of our read of it): the line did not answer. */
export const SILENT_REASONS = Object.freeze(['aggregator_unavailable', 'aggregator_busy', 'timed_out', 'rpc_unavailable', 'quote_mismatch', 'quote_empty', 'quoter_mismatch', 'decimals_unavailable'])

/**
 * The quote sources' lines of one simulate_buy answer: source -> 'answered' | 'silent'. The primary quote is
 * `quote.source`; the other lines are under `venues`. `ok` and `no_route` answered; `unknown` for an outage
 * (SILENT_REASONS, or no reason at all) is silent; `unknown` for any other reason is a fact about the venue, not left out.
 */
export function sourceLines (body) {
  const out = {}
  const put = (src, result, reason) => {
    if (!QUOTE_SOURCES.includes(src) || (src in out)) return
    if (result === 'ok' || result === 'no_route') out[src] = 'answered'
    else if (result === 'unknown' && (reason == null || SILENT_REASONS.includes(reason))) out[src] = 'silent'
  }
  if (isObj(body) && isObj(body.quote)) put(body.quote.source, body.quote.result, body.quote.reason)
  if (isObj(body) && isObj(body.venues)) for (const [src, v] of Object.entries(body.venues)) if (isObj(v)) put(src, v.result, v.reason)
  return out
}

/** The answer as the transport saw it: a failure code for anything that is not a 200 with a JSON object. */
function transport ({ status, json, error }) {
  if (error === 'timeout') return 'timeout'
  if (error) return 'unreachable'
  if (status !== 200) return 'http_' + (Number.isInteger(status) ? status : 'unknown')
  if (json === undefined) return 'not_json'
  if (!isObj(json)) return 'not_an_object'
  return null
}

/**
 * One simulate_buy answer held to its documented shape.
 * @param {{ status?: number, json?: any, error?: string|null }} a  json undefined: the body did not parse
 * @returns {{ ok: boolean, why: string|null, sources: object }}
 */
export function judgeSimulate (a) {
  const t = transport(a)
  if (t) return { ok: false, why: t, sources: {} }
  const b = a.json
  const sources = sourceLines(b)
  const fail = (why) => ({ ok: false, why, sources })
  if (!OUTCOMES.includes(b.outcome)) return fail('bad_outcome')
  if (b.outcome === 'refused') {
    const r = isObj(b.verdict) ? b.verdict.reason : null
    if (!REFUSALS.includes(r)) return fail('bad_reason')
    return PROBE_REFUSALS_OK.includes(r) ? { ok: true, why: null, sources, quoted: null } : fail('refused')
  }
  const q = isObj(b.quote) ? b.quote : null
  if (!q || !QUOTE_RESULTS.includes(q.result)) return fail('bad_outcome')
  if (b.outcome === 'quoted') {
    if (q.result !== 'ok') return fail('quote_not_ok')
    if (!(num(q.tokens_out) > 0)) return fail('no_tokens_out')
    // The sell-back of a quoted buy is read, or the answer says nothing about leaving the pool (05.12, #336).
    if (!isObj(b.sell_back) || b.sell_back.result !== 'ok') return fail('sell_back_not_ok')
    return { ok: true, why: null, sources, quoted: true }
  }
  // checked: the verdict passed and no quote could be made. An unknown carries a reason from the enum.
  if (q.result === 'ok') return fail('bad_outcome')
  if (q.result === 'unknown' && !QUOTE_REASONS.includes(q.reason)) return fail('bad_reason')
  return { ok: true, why: null, sources, quoted: false }
}

/** One check_before_buy answer held to its documented shape: a decision from the enum, and the decision its rules'. */
export function judgeCheck (a) {
  const t = transport(a)
  if (t) return { ok: false, why: t, sources: {} }
  const b = a.json
  const fail = (why) => ({ ok: false, why, sources: {} })
  if (!DECISIONS.includes(b.decision)) return fail('bad_decision')
  if (!Array.isArray(b.rules) || !b.rules.length || !b.rules.every(isObj)) return fail('no_rules')
  for (const r of b.rules) {
    if (r.ok === null && !UNKNOWN_REASONS.includes(r.reason)) return fail('rule_without_reason')
    if (r.ok === false && r.reason != null && !FAIL_REASONS.includes(r.reason)) return fail('bad_reason')
  }
  if (b.decision !== decisionOf(b.rules)) return fail('decision_not_its_rules')
  return { ok: true, why: null, sources: {} }
}

/** The URL of one call against the site (http://127.0.0.1:3005/stocks on the host): `token` overrides the chain's ticker. */
export function probeUrl (site, call, { token = null, tokens = PROBE_TOKENS, usd = PROBE_USD } = {}) {
  const p = new URLSearchParams({ chain: call.chain, token: token || tokens[call.chain], usd: String(usd) })
  return `${String(site).replace(/\/+$/, '')}/api/${call.kind === 'check' ? 'check_before_buy' : 'simulate'}?${p}`
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/

/**
 * One run: every call in PROBE_CALLS, one after another, PROBE_PACE_MS apart. Never throws. A check whose chain's
 * simulate resolved no address is `skipped` (ok: null), and asks nothing.
 * @returns {Promise<{ name: string, ok: boolean|null, why: string|null, sources: object, skipped?: true }[]>}
 */
export async function runProbe ({ site, key = null, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), calls = PROBE_CALLS, timeoutMs = PROBE_TIMEOUT_MS, paceMs = PROBE_PACE_MS } = {}) {
  const headers = { accept: 'application/json', 'user-agent': PROBE_UA }
  if (key && keyAllowed(site)) headers['x-pos-key'] = key
  const out = [], resolved = {}
  let asked = 0
  for (const call of calls) {
    const token = call.kind === 'check' ? resolved[call.chain] : null
    if (call.kind === 'check' && !token) { out.push({ name: call.name, chain: call.chain, ok: null, why: 'no_address', sources: {}, skipped: true }); continue }
    if (asked++) await sleep(paceMs)
    const a = {}
    try {
      // No redirect is followed: the key goes to the site asked, never to wherever a 3xx points (a 3xx is a failure).
      const r = await fetchImpl(probeUrl(site, call, { token }), { headers, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })
      a.status = r.status
      const text = await r.text()
      try { a.json = JSON.parse(text) } catch (_) { a.json = undefined }
    } catch (e) { a.error = e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'timeout' : 'unreachable' }
    const j = call.kind === 'check' ? judgeCheck(a) : judgeSimulate(a)
    // Only to ask the check with: never written anywhere.
    if (call.kind === 'simulate' && j.ok && isObj(a.json.verdict) && ADDRESS.test(String(a.json.verdict.address))) resolved[call.chain] = a.json.verdict.address.toLowerCase()
    out.push({ name: call.name, chain: call.chain, ok: j.ok, why: j.why, sources: j.sources, ...(j.quoted != null ? { quoted: j.quoted } : {}) })
  }
  return out
}

/** Where the probe keeps its runs in a row: STP_PROBE_STATE, else beside the alert state. */
export const probeStateFile = (env = process.env) => env.STP_PROBE_STATE || path.join(path.dirname(env.STP_ALERT_STATE || '/var/lib/stp-alerts/state.json'), 'probe.json')

/**
 * The state: { calls: { name: { fails, why } }, sources: { 'chain:source': { silent } }, faults: faultChecks' state,
 * last_run_at: the last run's time in ms (probe-cadence.mjs), only when one is kept }. Anything malformed starts over.
 * @param {string} file
 * @returns {{ calls: object, sources: object, quotes: object, faults: object, last_run_at?: number }}
 */
export function readProbeState (file) {
  let j
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (_) { return { calls: {}, sources: {}, quotes: {}, faults: {} } }
  const calls = {}, sources = {}, quotes = {}
  const faults = isObj(j) && isObj(j.faults) ? j.faults : {}
  if (isObj(j) && isObj(j.calls)) for (const [k, v] of Object.entries(j.calls)) if (isObj(v) && Number.isInteger(v.fails) && v.fails >= 0) calls[k] = { fails: v.fails, why: typeof v.why === 'string' ? v.why.slice(0, 40) : null }
  if (isObj(j) && isObj(j.sources)) for (const [k, v] of Object.entries(j.sources)) if (isObj(v) && Number.isInteger(v.silent) && v.silent >= 0) sources[k] = { silent: v.silent }
  if (isObj(j) && isObj(j.quotes)) for (const [k, v] of Object.entries(j.quotes)) if (isObj(v) && Number.isInteger(v.none) && v.none >= 0) quotes[k] = { none: v.none }
  const last = isObj(j) ? lastRunOf(j.last_run_at) : null
  return { calls, sources, quotes, faults, ...(last != null ? { last_run_at: last } : {}) }
}
export function writeProbeState (file, state) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 }); fs.renameSync(tmp, file); return true } catch (_) { return false }
}

const CHAIN_NAME = { base: 'Base', robinhood: 'Robinhood Chain' }
const WHAT = { simulate: 'simulate_buy', check: 'check_before_buy' }

/**
 * The checks of one run, and the state to keep. Pure.
 *   probe:<call>               the call failed PROBE_FAILED_IN_A_ROW runs in a row (bad); it passed (clear). A first
 *                              failure gives no check: neither an alert nor a clear.
 *   probe-source:<chain>:<src> the source's line did not answer that many simulate runs in a row (bad); it answered
 *                              (clear). A call that failed says nothing of its lines, and moves no count.
 *   probe-quote:<chain>        the deep token got no quote that many runs in a row while no line of it was silent (bad);
 *                              it was quoted (clear). A silent line, a refusal or a failed call moves no count: their
 *                              own checks say it.
 * @returns {{ checks: { key: string, bad: boolean, text: string }[], state: object }}
 */
export function probeChecks ({ results, state = { calls: {}, sources: {}, quotes: {} }, inARow = PROBE_FAILED_IN_A_ROW, calls = PROBE_CALLS }) {
  const checks = [], next = { calls: { ...state.calls }, sources: { ...state.sources }, quotes: { ...(state.quotes || {}) } }
  for (const r of results) {
    if (r.skipped) continue // asked nothing: neither a pass nor a failure
    const call = calls.find((c) => c.name === r.name) || { kind: 'simulate', chain: r.chain }
    const where = `${WHAT[call.kind] || r.name} on ${CHAIN_NAME[call.chain] || call.chain}`
    const key = 'probe:' + r.name
    if (r.ok) {
      next.calls[r.name] = { fails: 0, why: null }
      checks.push({ key, bad: false, text: `${where} answers in its documented shape again.` })
      for (const [src, line] of Object.entries(r.sources || {})) {
        const sk = `${call.chain}:${src}`
        const silent = line === 'silent' ? (state.sources[sk]?.silent || 0) + 1 : 0
        next.sources[sk] = { silent }
        if (silent === 0) checks.push({ key: 'probe-source:' + sk, bad: false, text: `${CHAIN_NAME[call.chain]}: the ${src} line answers simulate_buy again.` })
        else if (silent >= inARow) checks.push({ key: 'probe-source:' + sk, bad: true, text: `${CHAIN_NAME[call.chain]}: the ${src} line has not answered simulate_buy for ${silent} checks in a row (about ${PROBE_APART_MIN} min apart, an outage reason each time). Its quotes are missing from the answers until it does.` })
      }
      const anySilent = Object.values(r.sources || {}).includes('silent')
      if (r.quoted === true) {
        next.quotes[call.chain] = { none: 0 }
        checks.push({ key: 'probe-quote:' + call.chain, bad: false, text: `${CHAIN_NAME[call.chain]}: simulate_buy quotes the deep probe token again.` })
      } else if (r.quoted === false && !anySilent) {
        const none = (state.quotes?.[call.chain]?.none || 0) + 1
        next.quotes[call.chain] = { none }
        if (none >= inARow) checks.push({ key: 'probe-quote:' + call.chain, bad: true, text: `${CHAIN_NAME[call.chain]}: simulate_buy has given the deep probe token (${PROBE_TOKENS[call.chain]}) no quote for ${none} checks in a row while its quote lines answered. The pools it routes through may be lost: look at journalctl -u stp-web.service.` })
      }
      continue
    }
    const fails = (state.calls[r.name]?.fails || 0) + 1
    next.calls[r.name] = { fails, why: r.why }
    if (fails >= inARow) checks.push({ key, bad: true, text: `${where} failed the live probe ${fails} times in a row (about ${PROBE_APART_MIN} min apart), last: ${r.why}. Agents asking it get no usable answer: look at journalctl -u stp-web.service.` })
  }
  return { checks, state: next }
}

/** For the journal: one line of counts and reason codes. */
export const probeLine = (results) => '[stp-health] probe ' + JSON.stringify(results.map((r) => ({ call: r.name, ok: r.skipped ? 'skipped' : r.ok, ...(r.why ? { why: r.why } : {}), ...(Object.keys(r.sources || {}).length ? { sources: r.sources } : {}) })))

// ── The faults the site served (apps/route-faults.mjs) ──────────────────────────────────────────────────────────────
// The site counts every exception and 5xx that /api/simulate, /api/check_before_buy and the two MCP tools served, since
// its process started, and answers the counts at /api/status/faults. The probe above asks three questions a run; this
// sees every caller's. The first fault in a window is enough: it is told at once, the check stays red for FAULT_WINDOW_MS
// after the last one (alert() reminds of an open key every 6 h at most), and it clears after a window without one.
export const FAULT_WINDOW_MS = 3600e3
export const FAULT_ALERT_KINDS = Object.freeze(['exception', 'server_error'])
const FAULT_ROUTE_NAME = { simulate: '/api/simulate', check_before_buy: '/api/check_before_buy', 'mcp:simulate_buy': 'MCP simulate_buy', 'mcp:check_before_buy': 'MCP check_before_buy', mcp: '/mcp' }

/** The alerting counts of a /api/status/faults answer: { since, routes: { route: { kind: n } } }, or null when malformed. */
export function faultCounts (j) {
  if (!isObj(j) || typeof j.since !== 'string' || !Number.isFinite(Date.parse(j.since)) || !isObj(j.routes)) return null
  // Every route this check knows must be there: an answer that lost one would read as "no fault" on it, blind.
  if (!Object.keys(FAULT_ROUTE_NAME).every((r) => isObj(j.routes[r]))) return null
  const routes = {}
  for (const r of Object.keys(FAULT_ROUTE_NAME)) {
    const c = isObj(j.routes[r]) ? j.routes[r] : {}
    routes[r] = Object.fromEntries(FAULT_ALERT_KINDS.map((k) => [k, Number.isInteger(c[k]) && c[k] >= 0 ? c[k] : 0]))
  }
  return { since: j.since, routes }
}

/**
 * @param {object} p
 * @param {object|null} p.faults  the site's /api/status/faults answer, or null when it did not answer (no check then:
 *                                the site's own check says it is down)
 * @param {object} p.prev         the state the last run kept: { since, routes, last_at }
 * @returns {{ checks: object[], state: object, fresh: number }}
 */
export function faultChecks ({ faults, prev = {}, now, windowMs = FAULT_WINDOW_MS }) {
  const cur = faultCounts(faults)
  if (!cur) return { checks: [], state: prev, fresh: 0 }
  // No state at all (the first run, or a state file that was lost): what the site counted is the baseline, never news,
  // or a deleted state file would tell old faults again as new.
  if (!isObj(prev) || typeof prev.since !== 'string') return { checks: [], state: { since: cur.since, routes: cur.routes }, fresh: 0 }
  // The same process: what grew since the last run. Another process (a restart, a deploy): everything it counted is new.
  const same = prev.since === cur.since && isObj(prev.routes)
  const parts = [], fresh = []
  for (const [r, c] of Object.entries(cur.routes)) {
    for (const k of FAULT_ALERT_KINDS) {
      const before = same && isObj(prev.routes[r]) && Number.isInteger(prev.routes[r][k]) ? prev.routes[r][k] : 0
      const n = Math.max(0, c[k] - before)
      if (n) { fresh.push(n); parts.push(`${FAULT_ROUTE_NAME[r]}: ${n} ${k === 'exception' ? 'uncaught exception' : '5xx answer'}${n === 1 ? '' : 's'}`) }
    }
  }
  const total = fresh.reduce((a, b) => a + b, 0)
  const lastAt = total ? now : (Number.isFinite(prev.last_at) ? prev.last_at : null)
  // A clock that stepped back keeps nothing red for longer than a window.
  const bad = lastAt != null && now - lastAt < windowMs && lastAt - now < windowMs
  const text = total
    ? `simulate_buy / check_before_buy served ${total} fault${total === 1 ? '' : 's'} since the last check (${parts.join('; ')}). Callers got an error instead of an answer: look at journalctl -u stp-web.service.`
    : bad ? `simulate_buy / check_before_buy served a fault ${Math.max(0, Math.round((now - lastAt) / 60e3))} min ago; none since.`
      : 'simulate_buy and check_before_buy have served no fault for an hour.'
  return { checks: [{ key: 'faults:simulate', bad, text }], state: { since: cur.since, routes: cur.routes, ...(lastAt != null ? { last_at: lastAt } : {}) }, fresh: total }
}
