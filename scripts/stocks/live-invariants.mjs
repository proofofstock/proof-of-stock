// scripts/stocks/live-invariants.mjs: ask the LIVE site about every listed token and check that its answers never break the
// rules they promise (owner, 02.12.2026: a bug in simulate_buy reached prod because the tests fed a shape the site never
// serves). Unit tests check the code against fixtures; this checks the served answers against each other.
//
//   node scripts/stocks/live-invariants.mjs [--chain base|robinhood|all] [--usd 50] [--limit N] [--site https://proofofstock.com]
//
// The key, if any, comes from STP_INVARIANTS_KEY (a partner key, sent as X-POS-Key so the run is not rate limited); it is
// never printed. Paced: one request every --pace-ms (default 1500), so the site and the aggregators behind simulate_buy
// see a trickle, not a burst.
//
// ⚠ AGGREGATES ONLY: no answer body leaves the run. The report is counts per invariant and, for each, at most five token symbols as
// examples. No answer body is printed or saved. Exit 0 when no invariant broke, 1 when one did, 2 on a usage error.
import { isEntryPoint } from '../lib/invoked-directly.mjs'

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
    if (typeof cbb.summary !== 'string' || !cbb.summary.startsWith(String(cbb.decision || '').toUpperCase() + ' ')) v.push('cbb_summary_not_its_decision')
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

/** Fold per-token results into counts and up to five examples each. */
export function tally (results) {
  const out = { tokens: results.length, errors: 0, violations: {}, flags: {} }
  for (const r of results) {
    if (r.error) { out.errors++; continue }
    for (const [kind, list] of [['violations', r.violations], ['flags', r.flags]]) {
      for (const k of list) { const e = (out[kind][k] ||= { n: 0, examples: [] }); e.n++; if (e.examples.length < 5) e.examples.push(r.symbol) }
    }
  }
  return out
}

async function main () {
  const args = process.argv.slice(2)
  const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d }
  const site = String(opt('site', 'https://proofofstock.com')).replace(/\/+$/, '')
  const chains = opt('chain', 'all') === 'all' ? ['base', 'robinhood'] : [opt('chain')]
  const usd = Number(opt('usd', '50')), limit = Number(opt('limit', '0')), pace = Number(opt('pace-ms', '1500'))
  if (!chains.every((c) => c === 'base' || c === 'robinhood') || !(usd > 0)) { console.error('usage: --chain base|robinhood|all --usd N --limit N'); process.exit(2) }
  const headers = { accept: 'application/json', 'user-agent': 'proofofstock-invariants' }
  if (process.env.STP_INVARIANTS_KEY) headers['x-pos-key'] = process.env.STP_INVARIANTS_KEY
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const get = async (path) => { const r = await fetch(site + path, { headers, signal: AbortSignal.timeout(60_000) }); if (!r.ok) throw new Error(`${path.split('?')[0]} ${r.status}`); return r.json() }
  const report = {}
  for (const chain of chains) {
    // Every listed token the issuer has minted on the chain (Robinhood reports no supply: all), from the public MCP tool.
    const lr = await fetch(site + '/mcp', { method: 'POST', headers: { ...headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_stock_tokens', arguments: { chain } } }), signal: AbortSignal.timeout(60_000) }).then((r) => r.json())
    const parts = lr && lr.result && Array.isArray(lr.result.content) ? lr.result.content : []
    const list = JSON.parse(parts[parts.length - 1].text)
    let rows = list.tokens.filter((x) => x.minted !== false)
    if (limit > 0) rows = rows.slice(0, limit)
    const results = []
    for (const row of rows) {
      const t = { symbol: row.symbol, listed: true, deepest_usd: null }
      try {
        const sim = await get(`/api/simulate?chain=${chain}&token=${row.address}&usd=${usd}`); await sleep(pace)
        t.deepest_usd = sim && sim.context && sim.context.liquidity ? num(sim.context.liquidity.deepest_pool_usd) : null
        const cbb = await get(`/api/check_before_buy?chain=${chain}&token=${row.address}&usd=${usd}`); await sleep(pace)
        const pp = sim && sim.premium && !(num(sim.premium.reference_usd) > 0) ? await get(`/api/passport?chain=${chain}&address=${row.address}`) : null
        if (pp) await sleep(pace)
        results.push({ symbol: row.symbol, ...checkAnswers({ t, sim, cbb, pp }) })
      } catch (e) { results.push({ symbol: row.symbol, error: String(e && e.message || e).slice(0, 80) }) }
    }
    report[chain] = tally(results)
  }
  console.log(JSON.stringify({ site, usd, at: new Date().toISOString(), report }, null, 2))
  process.exit(Object.values(report).some((r) => Object.keys(r.violations).length) ? 1 : 0)
}

if (isEntryPoint(import.meta.url)) await main()
