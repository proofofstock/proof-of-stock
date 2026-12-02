// scripts/stocks/live-invariants.test.mjs: the invariants the live run holds the site's answers to. Each fixture is in the
// SHAPE the site serves (owner, 02.12: a fixture in a shape the site never serves is how a bug reached prod).
// Run: node scripts/stocks/live-invariants.test.mjs
import { checkAnswers, tally } from './live-invariants.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const t = { symbol: 'AAAc', listed: true, deepest_usd: 1e6 }
const rule = (r, ok, enforced = true) => ({ rule: r, ok, enforced })
const cbb = (decision, rules, o = {}) => ({ decision, summary: decision.toUpperCase() + ' for $50.00 of AAAc', rules, simulate_outcome: 'quoted', quote: { tokens_out: 1 }, ...o })
// A Coinbase record without a NAV: the reference object is there, its price is null (what the passport serves).
const navlessSim = (o = {}) => ({ outcome: 'quoted', verdict: { listed: true }, summary: 'AAAc on Base is on Coinbase\'s list. $50.00 of USDC would get 0.5000 AAAc; no premium over Coinbase\'s reference is computed (no_reference). For orientation only: Robinhood\'s mid for the same share is $100.00 per token (served 2 s ago); not Coinbase\'s price, and no check here uses it.', premium: { reference_usd: null, premium_refused: 'no_reference', effective_premium: null }, context: { market_quote: { source: 'robinhood', price_usd: 100 } }, ...o })
const mqPassport = { reference: { kind: 'nav_total_return', price_usd: null }, latest: { market_quote: { source: 'robinhood', price_usd: 100 } } }
const has = (r, k) => r.violations.includes(k)

console.log('check_before_buy')
check('a decision that is its rules breaks nothing', checkAnswers({ t, cbb: cbb('allow', [rule('issuer_listed', true), rule('max_premium', true)]) }).violations.length === 0)
check('allow with a failed rule is caught', has(checkAnswers({ t, cbb: cbb('allow', [rule('issuer_listed', true), rule('max_premium', false)]) }), 'cbb_decision_not_its_rules'))
check('unknown with an unchecked rule is right; a turned-off rule does not count', checkAnswers({ t, cbb: cbb('unknown', [rule('max_premium', null), rule('pool_not_drained_24h', null, false), rule('issuer_listed', true)]) }).violations.length === 0)
check('a turned-off rule does not count: allow with every enforced rule held', checkAnswers({ t, cbb: cbb('allow', [rule('pool_not_drained_24h', null, false), rule('issuer_listed', true)]) }).violations.length === 0)
check('a summary that names another decision is caught', has(checkAnswers({ t, cbb: { ...cbb('deny', [rule('max_premium', false)]), summary: 'ALLOW for $50' } }), 'cbb_summary_not_its_decision'))
check('the issuer\'s own token said not listed is caught', has(checkAnswers({ t, cbb: cbb('deny', [rule('issuer_listed', false)]) }), 'cbb_listed_token_said_not_listed'))
check('quoted with no tokens out is caught', has(checkAnswers({ t, cbb: cbb('allow', [rule('issuer_listed', true)], { quote: { tokens_out: 0 } }) }), 'cbb_quoted_without_tokens'))
check('a deny of a deep listed token is flagged, not counted as a break', (() => { const r = checkAnswers({ t, cbb: cbb('deny', [rule('issuer_listed', true), rule('max_premium', false)]) }); return r.violations.length === 0 && r.flags.includes('deny_on_deep_listed_token:max_premium') })())

console.log('simulate_buy')
check('the served shape with the quote shown breaks nothing', checkAnswers({ t, sim: navlessSim(), pp: mqPassport }).violations.length === 0)
check('the 02.12 bug: quote in the passport, none in the answer, is caught', has(checkAnswers({ t, sim: navlessSim({ summary: 'no premium (no_reference).', context: { market_quote: null } }), pp: mqPassport }), 'sim_market_quote_missing_where_due'))
check('a quote beside a usable issuer price is caught', has(checkAnswers({ t, sim: navlessSim({ premium: { reference_usd: 100, effective_premium: 0.004, premium_refused: null }, summary: '0.40% above … For orientation only: … no check here uses it.' }), pp: mqPassport }), 'sim_market_quote_beside_issuer_price'))
check('a quote line that does not say it is unused is caught', has(checkAnswers({ t, sim: navlessSim({ summary: 'For orientation only: Robinhood\'s mid is $100.' }), pp: mqPassport }), 'sim_market_quote_not_said_unused'))
check('a missing value printed as zero is caught', has(checkAnswers({ t, sim: navlessSim({ summary: 'would get 0.0000 AAAc; returns $0.00' }), pp: null }), 'sim_zero_printed_for_missing'))
check('the premium in the text must be the field\'s', has(checkAnswers({ t, sim: { outcome: 'quoted', verdict: { listed: true }, summary: '0.44% above Coinbase\'s reference', premium: { reference_usd: 100, effective_premium: 0.0037 }, context: {} } }), 'sim_premium_text_not_its_field') && !has(checkAnswers({ t, sim: { outcome: 'quoted', verdict: { listed: true }, summary: '0.37% above Coinbase\'s reference', premium: { reference_usd: 100, effective_premium: 0.0037 }, context: {} } }), 'sim_premium_text_not_its_field'))
check('the listed token said not listed by simulate is caught', has(checkAnswers({ t, sim: { verdict: { listed: false }, summary: '' } }), 'sim_listed_token_said_not_listed'))

console.log('tally')
{
  const r = tally([{ symbol: 'A', violations: ['x'], flags: [] }, { symbol: 'B', violations: ['x'], flags: ['f'] }, { symbol: 'C', error: 'HTTP 500' }])
  check('counts per invariant with examples, errors apart', r.tokens === 3 && r.errors === 1 && r.violations.x.n === 2 && r.violations.x.examples.join() === 'A,B' && r.flags.f.n === 1)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
