// scripts/stocks/live-invariants.mjs: ask the LIVE site about every listed token and check that its answers never break the
// rules they promise (owner, 02.12.2026: a bug in simulate_buy reached prod because the tests fed a shape the site never
// serves). Unit tests check the code against fixtures; this checks the served answers against each other.
//
//   node scripts/stocks/live-invariants.mjs [--chain base|robinhood|all] [--usd 50] [--limit N] [--site https://proofofstock.com] [--alert]
//
// The key, if any, comes from STP_INVARIANTS_KEY, else STP_PROBE_KEY (a partner key, sent as X-POS-Key so the run is not
// rate limited); it is never printed, and it is sent only to our own site over https or to this host (keyAllowed), never after a
// redirect. On the host it runs daily (deployment/systemd/stp-invariants.timer) against the
// site itself, with --alert: each chain's broken invariants, and a share of tokens that got no answer at all, are told to
// the owner (scripts/lib/alert.mjs; invariantChecks below), and cleared by the next run that finds none while checking enough. Paced: one request every --pace-ms (default 1500), so the site and the aggregators behind simulate_buy
// see a trickle, not a burst. Each request has 30 s; the whole run has --budget-min (default 100) and stops there, the
// tokens it did not reach counted as checked too little, so it ends inside the unit's TimeoutStartSec and still alerts.
//
// ⚠ AGGREGATES ONLY: no answer body leaves the run. The report is counts per invariant and, for each, at most five token symbols as
// examples. No answer body is printed or saved. The unknown answers are counted the same way, by part and reason
// (`quote:rpc_unavailable`), and a chain whose nodes failed often (NODE_REASONS, the rule at NODE_ALERT_*) carries the
// alert `nodes_failing_often`. Exit 0 when no invariant broke and nothing alerted, 1 when an invariant broke, 3 when only
// an alert stands, 2 on a usage error. With --alert the alert is the outcome (the broken rules, the tokens not answered
// and the nodes failing often, each told and cleared on its own key): exit 0 once every alert was delivered (or logged,
// with no bot), 1 when one was not.
import { isEntryPoint } from '../lib/invoked-directly.mjs'
import { installRpcUsage } from '../lib/rpc-usage.mjs'
import { alert } from '../lib/alert.mjs'
import { keyAllowed } from './simulate-probe.mjs'
import { chainsFor } from '../../evm/core/stocks/chains.mjs'

const has = (s, sub) => typeof s === 'string' && s.includes(sub)
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/**
 * The invariants over one token's served answers. Pure: { violations: string[], flags: string[] }.
 * @param {object} t   { symbol, listed: true, deepest_usd } from the overview
 * @param {object} sim simulate_buy's body, or null when it was not asked
 * @param {object} cbb check_before_buy's body, or null
 * @param {object} pp  the passport's body, or null
 */
export function checkAnswers ({ t, sim = null, cbb = null, pp = null }) {
  const v = [], f = []
  // check_before_buy: the decision is what its rules say.
  if (cbb && Array.isArray(cbb.rules)) {
    const on = cbb.rules.filter((r) => r.enforced !== false)
    const anyFalse = on.some((r) => r.ok === false), anyNull = on.some((r) => r.ok === null)
    const expect = anyFalse ? 'deny' : anyNull ? 'unknown' : 'allow'
    if (cbb.decision !== expect) v.push('cbb_decision_not_its_rules')
    // Spec C puts the market note before the decision for issuer-listed tokens. Remove only that exact
    // prefix, once; searching for a decision anywhere would hide a contradictory or malformed lead.
    const listed = cbb.rules.some((r) => r.rule === 'issuer_listed' && r.ok === true)
    const prefix = listed && typeof cbb.market?.note === 'string' && cbb.market.note ? cbb.market.note + ' ' : null
    const summary = prefix && typeof cbb.summary === 'string' && cbb.summary.startsWith(prefix)
      ? cbb.summary.slice(prefix.length) : cbb.summary
    if (typeof summary !== 'string' || !summary.startsWith(String(cbb.decision || '').toUpperCase() + ' ')) v.push('cbb_summary_not_its_decision')
    const listedRule = cbb.rules.find((r) => r.rule === 'issuer_listed')
    if (t.listed && listedRule && listedRule.ok === false) v.push('cbb_listed_token_said_not_listed')
    if (cbb.simulate_outcome === 'quoted' && !(num(cbb.quote && cbb.quote.tokens_out) > 0)) v.push('cbb_quoted_without_tokens')
    // A deny of the issuer's own token while its deepest pool is deep: usually a quote that fell back to one pool.
    // Named by the rules that failed, so the report says why without any answer body.
    if (t.listed && cbb.decision === 'deny' && num(t.deepest_usd) >= 250_000) f.push('deny_on_deep_listed_token:' + on.filter((r) => r.ok === false).map((r) => r.rule).sort().join('+'))
  }
  // simulate_buy
  if (sim) {
    if (t.listed && sim.verdict && sim.verdict.listed === false) v.push('sim_listed_token_said_not_listed')
    const s = typeof sim.summary === 'string' ? sim.summary : ''
    // "$0.00" or "0.0000 <TOKEN>" is never a fact of a quoted buy: it is a missing value printed as zero.
    if (sim.outcome === 'quoted' && (/would get 0\.0+ /.test(s) || /returns \$0\.00/.test(s))) v.push('sim_zero_printed_for_missing')
    const p = sim.premium || {}
    const usable = num(p.reference_usd) > 0
    const mqPassport = pp && pp.latest && pp.latest.market_quote
    const mqCtx = sim.context && sim.context.market_quote
    const line = has(s, 'For orientation only')
    // The market quote: shown exactly where there is no usable issuer price and the passport has one.
    if (usable && (mqCtx || line)) v.push('sim_market_quote_beside_issuer_price')
    if (!usable && mqPassport && p.premium_refused === 'no_reference' && !(mqCtx && line)) v.push('sim_market_quote_missing_where_due')
    if (line && !has(s, 'no check here uses it')) v.push('sim_market_quote_not_said_unused')
    // The premium in the text is the premium in the fields, to the shown precision.
    const ep = num(p.effective_premium)
    if (ep != null) {
      const shown = `${(Math.abs(ep) * 100).toFixed(2)}% ${ep >= 0 ? 'above' : 'below'}`
      if (!has(s, shown)) v.push('sim_premium_text_not_its_field')
    }
  }
  return { violations: v, flags: f }
}

/** A token symbol as an example in a message: the site's own field, so anything that is not a plain ticker is not repeated. */
export const safeSymbol = (s) => (typeof s === 'string' && /^[A-Za-z0-9._$-]{1,16}$/.test(s) ? s : '?')

/** The partner key goes only over https, or to this host itself (one rule with the probe's, simulate-probe.mjs). */
export { keyAllowed }

/**
 * What simulate_buy could not say, and why: `<part>:<reason>` for the quote, the dry run and each venue's line whose
 * result is unknown (05.12: a node that rate-limits turns answers into unknown, and only counting them shows it).
 * A part that is not unknown says nothing here. One entry per part, so a token counts once per part and reason.
 */
export function unknownsOf (sim) {
  if (!sim || typeof sim !== 'object') return []
  const out = new Set()
  const add = (part, x) => { if (x && x.result === 'unknown') out.add(`${part}:${x.reason || 'no_reason'}`) }
  add('quote', sim.quote)
  add('simulation', sim.simulation)
  for (const [venue, line] of Object.entries(sim.venues || {})) add('venue.' + venue, line)
  return [...out].sort()
}

// The reasons that mean a node did not answer, not that the token or the trade is bad.
export const NODE_REASONS = ['rpc_unavailable', 'estimate_disagrees', 'block_unavailable']
// The decision rule, set before any run: a chain's run alerts when the tokens with a node reason in any part are at least
// NODE_ALERT_MIN and at least NODE_ALERT_SHARE of the tokens that were answered. One token is noise; a tenth is the node.
export const NODE_ALERT_MIN = 3
export const NODE_ALERT_SHARE = 0.1

/** Fold per-token results into counts and up to five examples each. */
export function tally (results) {
  const out = { tokens: results.length, errors: 0, violations: {}, flags: {}, unknown: {}, node_unknown_tokens: 0, alerts: [] }
  for (const r of results) {
    if (r.error) { out.errors++; continue }
    for (const [kind, list] of [['violations', r.violations], ['flags', r.flags], ['unknown', r.unknown || []]]) {
      for (const k of list) { const e = (out[kind][k] ||= { n: 0, examples: [] }); e.n++; if (e.examples.length < 5) e.examples.push(safeSymbol(r.symbol)) }
    }
    if ((r.unknown || []).some((k) => NODE_REASONS.includes(k.slice(k.indexOf(':') + 1)))) out.node_unknown_tokens++
  }
  const answered = out.tokens - out.errors
  if (out.node_unknown_tokens >= NODE_ALERT_MIN && out.node_unknown_tokens >= NODE_ALERT_SHARE * answered) out.alerts.push('nodes_failing_often')
  return out
}

/** More than this share of a chain's tokens with no answer at all is an alert: the run checked too little to say. */
export const INVARIANTS_ERROR_SHARE = 0.2
const CHAIN_NAME = { base: 'Base', robinhood: 'Robinhood Chain' }

/**
 * The alerts of one run, per chain, from its report (tally). Names, counts and token symbols only. Pure.
 *   invariants:<chain>          any invariant broke (bad), or none did (clear)
 *   invariants:<chain>:errors   more than INVARIANTS_ERROR_SHARE of the tokens got no answer, or were not reached before
 *                               the run's time ran out (`unreached`) (bad), or not (clear)
 * Flags are things to look at, not breaks: they are in the journal's report, never an alert.
 */
export function invariantChecks (report) {
  const out = []
  for (const [c, r] of Object.entries(report || {})) {
    if (!r || !Number.isInteger(r.tokens)) continue
    const n = CHAIN_NAME[c] || c
    const broke = Object.entries(r.violations || {}).sort((a, b) => b[1].n - a[1].n)
    const total = broke.reduce((m, [, v]) => m + v.n, 0)
    const unreached = Number.isInteger(r.unreached) && r.unreached > 0 ? r.unreached : 0
    const asked = r.tokens + unreached, missed = (Number.isInteger(r.errors) ? r.errors : 0) + unreached
    const blind = asked > 0 ? missed / asked > INVARIANTS_ERROR_SHARE : true
    // A run that checked too little clears nothing: "no break found" there means "not looked", and a RESOLVED for an
    // earlier break would be a lie. It still tells a break it did find; its :errors alert says why it saw little.
    if (broke.length || !blind) out.push({ key: `invariants:${c}`, bad: broke.length > 0, text: broke.length
      ? `${n}: the daily live check found ${total} answer${total === 1 ? '' : 's'} that break${total === 1 ? 's' : ''} their own rules: ${broke.slice(0, 6).map(([k, v]) => `${k} ${v.n} (e.g. ${v.examples.slice(0, 3).join(', ')})`).join('; ')}${broke.length > 6 ? `; and ${broke.length - 6} more` : ''}. Run scripts/stocks/live-invariants.mjs by hand for the report.`
      : `${n}: the daily live check finds every served answer within its own rules again.` })
    out.push({ key: `invariants:${c}:errors`, bad: blind, text: blind
      ? `${n}: the daily live check got no answer for ${missed} of ${asked} tokens${unreached ? ` (${unreached} not reached before its time ran out)` : ''}, so it checked too little to say the rules hold. A partner key missing (STP_PROBE_KEY), the site failing or answering slowly are the usual causes.`
      : `${n}: the daily live check gets its answers again.` })
    // The chain's nodes failing often (tally: nodes_failing_often), told on a key of its own. Cleared only by a run that
    // checked enough, as the broken rules are.
    if (Array.isArray(r.alerts)) {
      const nodes = r.alerts.includes('nodes_failing_often')
      const k = Number.isInteger(r.node_unknown_tokens) ? r.node_unknown_tokens : 0
      if (nodes || !blind) out.push({ key: `invariants:${c}:nodes`, bad: nodes, text: nodes
        ? `${n}: the daily live check found ${k} token${k === 1 ? '' : 's'} whose simulate_buy answer was unknown because a node did not answer (${NODE_REASONS.join(', ')}): the chain's nodes fail often.`
        : `${n}: the chain's nodes answer the daily live check again.` })
    }
  }
  return out
}

async function main () {
  const args = process.argv.slice(2)
  const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d }
  const site = String(opt('site', 'https://proofofstock.com')).replace(/\/+$/, '')
  const chains = opt('chain', 'all') === 'all' ? [...chainsFor('simulate')] : [opt('chain')]
  const usd = Number(opt('usd', '50')), limit = Number(opt('limit', '0')), pace = Number(opt('pace-ms', '1500'))
  const deadline = Date.now() + Number(opt('budget-min', '100')) * 60e3
  if (!chains.every((c) => chainsFor('simulate').includes(c)) || !(usd > 0)) { console.error('usage: --chain base|robinhood|all --usd N --limit N'); process.exit(2) }
  const headers = { accept: 'application/json', 'user-agent': 'proofofstock-invariants' }
  const key = process.env.STP_INVARIANTS_KEY || process.env.STP_PROBE_KEY
  if (key && keyAllowed(site)) headers['x-pos-key'] = key
  else if (key) console.error('the partner key is not sent to a site over plain http: asking on the free minute')
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const get = async (path) => { const r = await fetch(site + path, { headers, redirect: 'manual', signal: AbortSignal.timeout(30_000) }); if (!r.ok) throw new Error(`${path.split('?')[0]} ${r.status}`); return r.json() }
  const report = {}
  for (const chain of chains) {
    // Every listed token the issuer has minted on the chain (Robinhood reports no supply: all), from the public MCP tool.
    const lr = await fetch(site + '/mcp', { method: 'POST', headers: { ...headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_stock_tokens', arguments: { chain } } }), redirect: 'manual', signal: AbortSignal.timeout(60_000) }).then((r) => r.json())
    const parts = lr && lr.result && Array.isArray(lr.result.content) ? lr.result.content : []
    const list = JSON.parse(parts[parts.length - 1].text)
    let rows = list.tokens.filter((x) => x.minted !== false)
    if (limit > 0) rows = rows.slice(0, limit)
    const results = []
    for (const row of rows) {
      if (Date.now() > deadline) break
      const t = { symbol: row.symbol, listed: true, deepest_usd: null }
      try {
        const sim = await get(`/api/simulate?chain=${chain}&token=${row.address}&usd=${usd}`); await sleep(pace)
        t.deepest_usd = sim && sim.context && sim.context.liquidity ? num(sim.context.liquidity.deepest_pool_usd) : null
        const cbb = await get(`/api/check_before_buy?chain=${chain}&token=${row.address}&usd=${usd}`); await sleep(pace)
        const pp = sim && sim.premium && !(num(sim.premium.reference_usd) > 0) ? await get(`/api/passport?chain=${chain}&address=${row.address}`) : null
        if (pp) await sleep(pace)
        results.push({ symbol: row.symbol, ...checkAnswers({ t, sim, cbb, pp }), unknown: unknownsOf(sim) })
      } catch (e) { results.push({ symbol: row.symbol, error: String(e && e.message || e).slice(0, 80) }) }
    }
    report[chain] = { ...tally(results), unreached: rows.length - results.length }
  }
  console.log(JSON.stringify({ site, usd, at: new Date().toISOString(), report }, null, 2))
  if (args.includes('--alert')) {
    let undelivered = 0
    for (const ch of invariantChecks(report)) if (await alert({ key: ch.key, text: ch.text, ok: !ch.bad }) === 'failed') undelivered++
    process.exit(undelivered ? 1 : 0)
  }
  const broke = Object.values(report).some((r) => Object.keys(r.violations).length)
  const alerted = Object.values(report).some((r) => r.alerts.length)
  process.exit(broke ? 1 : alerted ? 3 : 0)
}

if (isEntryPoint(import.meta.url)) {
  // Every JSON-RPC call this run makes, by method, paid node or free (scripts/lib/rpc-usage.mjs): one [rpc-usage] line when it exits.
  installRpcUsage({ service: 'stp-invariants', script: 'live-invariants' })
  await main()
}
