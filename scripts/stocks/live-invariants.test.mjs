// scripts/stocks/live-invariants.test.mjs: the invariants the live run holds the site's answers to. Each fixture is in the
// SHAPE the site serves (owner, 02.12: a fixture in a shape the site never serves is how a bug reached prod).
// Run: node scripts/stocks/live-invariants.test.mjs
import fs from 'node:fs'
import { leadOf } from '../../evm/core/stocks/check-before-buy.mjs'
import { marketBlock } from '../../evm/core/stocks/market-block.mjs'
import { checkAnswers, tally, invariantChecks, keyAllowed, safeSymbol, INVARIANTS_ERROR_SHARE, unknownsOf, NODE_REASONS, NODE_ALERT_MIN, NODE_ALERT_SHARE } from './live-invariants.mjs'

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
for (const session of ['regular', 'pre', 'post', 'closed', 'unknown']) {
  for (const [decision, ok] of [['allow', true], ['deny', false], ['unknown', null]]) {
    const a = cbb(decision, [rule('issuer_listed', true), rule('max_premium', ok)], {
      chain: 'base', usd: 50, symbol: 'AAAc',
      market: marketBlock(Date.parse('2026-12-13T08:00:00Z'), { session: { session } }),
    })
    a.summary = leadOf(a)
    check(`the served ${session} ${decision} lead agrees with its decision`, !has(checkAnswers({ t, cbb: a }), 'cbb_summary_not_its_decision'))
    check(`the ${session} lead with a wrong decision is caught`, has(checkAnswers({ t, cbb: { ...a, decision: decision === 'allow' ? 'deny' : 'allow' } }), 'cbb_summary_not_its_decision'))
  }
}
const noted = cbb('deny', [rule('issuer_listed', true), rule('max_premium', false)], { market: { note: 'US market closed.' } })
for (const ok of [false, null]) {
  check('a note before the lead of a token no issuer lists is caught', has(checkAnswers({ t, cbb: { ...noted, rules: [rule('issuer_listed', ok), rule('not_lookalike', true), rule('max_premium', false)], summary: 'US market closed. DENY for $50' } }), 'cbb_summary_not_its_decision'))
}
// The equal-length wrong prefix catches slicing by length without first matching the note.
for (const summary of [null, '', 'Unrelated text. DENY for $50', 'X'.repeat(noted.market.note.length + 1) + 'DENY for $50', 'US market closed. ALLOW for $50', 'US market closed.DENY for $50', 'US market closed. US market closed. DENY for $50']) {
  check('a missing or malformed decision lead is caught', has(checkAnswers({ t, cbb: { ...noted, summary } }), 'cbb_summary_not_its_decision'))
}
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

console.log('the daily alert (stp-invariants.timer)')
{
  const run = (results) => tally(results)
  const by = (r, k) => r.find((c) => c.key === k)
  const clean = invariantChecks({ base: run([{ symbol: 'A', violations: [], flags: ['deny_on_deep_listed_token:max_premium'] }, { symbol: 'B', violations: [], flags: [] }]) })
  check('a clean run clears the three checks of its chain, and a flag alone is no alert', by(clean, 'invariants:base').bad === false && by(clean, 'invariants:base:errors').bad === false && by(clean, 'invariants:base:nodes').bad === false && clean.length === 3)
  const broke = invariantChecks({ robinhood: run([{ symbol: 'TSLA', violations: ['cbb_decision_not_its_rules', 'sim_zero_printed_for_missing'], flags: [] }, { symbol: 'NVDA', violations: ['cbb_decision_not_its_rules'], flags: [] }, { symbol: 'C', violations: [], flags: [] }]) })
  const b = by(broke, 'invariants:robinhood')
  check('a broken invariant is an alert, named, counted, with token symbols as examples', b.bad === true && /Robinhood Chain/.test(b.text) && /cbb_decision_not_its_rules 2 \(e\.g\. TSLA, NVDA\)/.test(b.text) && /sim_zero_printed_for_missing 1/.test(b.text) && /3 answers/.test(b.text), b.text)
  const blind = invariantChecks({ base: run([{ symbol: 'A', error: 'HTTP 429' }, { symbol: 'B', error: 'HTTP 429' }, { symbol: 'C', violations: [], flags: [] }]) })
  check(`more than ${INVARIANTS_ERROR_SHARE * 100}% of the tokens with no answer is an alert: the run checked too little`, by(blind, 'invariants:base:errors').bad === true && /2 of 3 tokens/.test(by(blind, 'invariants:base:errors').text))
  const few = invariantChecks({ base: run([{ symbol: 'A', error: 'x' }, ...'BCDEF'.split('').map((s) => ({ symbol: s, violations: [], flags: [] }))]) })
  check('a few tokens without an answer is not', by(few, 'invariants:base:errors').bad === false)
  check('a chain with no token at all is blind', by(invariantChecks({ base: run([]) }), 'invariants:base:errors').bad === true)
  check('a run that checked too little clears no earlier break: no all-clear for invariants:<chain>', !by(blind, 'invariants:base') && !by(invariantChecks({ base: { ...run([]), unreached: 9 } }), 'invariants:base'))
  const blindBroke = invariantChecks({ base: run([{ symbol: 'A', error: 'x' }, { symbol: 'B', error: 'x' }, { symbol: 'C', violations: ['cbb_decision_not_its_rules'], flags: [] }]) })
  check('...but a break it did find is still told', by(blindBroke, 'invariants:base')?.bad === true && by(blindBroke, 'invariants:base:errors').bad === true)
  check('no answer body in any message: names, counts and symbols only', ![...broke, ...blind].some((c) => /HTTP|429|\{/.test(c.text)), JSON.stringify(blind.map((c) => c.text)))
  check('the share is pinned: one in five may go unanswered, not more', INVARIANTS_ERROR_SHARE === 0.2)
  const cut = invariantChecks({ base: { ...run(['A', 'B', 'C'].map((s) => ({ symbol: s, violations: [], flags: [] }))), unreached: 7 } })
  check('tokens not reached before the run\'s time ran out count as checked too little, and say so', by(cut, 'invariants:base:errors').bad === true && /7 of 10 tokens \(7 not reached/.test(by(cut, 'invariants:base:errors').text), by(cut, 'invariants:base:errors').text)
  const odd = invariantChecks({ base: run([{ symbol: 'A <b>x</b> ' + 'Z'.repeat(40), violations: ['cbb_decision_not_its_rules'], flags: [] }, { symbol: 'TSLA', violations: ['cbb_decision_not_its_rules'], flags: [] }]) })
  check('a symbol that is not a plain ticker is not repeated in a message', /\(e\.g\. \?, TSLA\)/.test(by(odd, 'invariants:base').text) && safeSymbol('NVDAc') === 'NVDAc' && safeSymbol(null) === '?', by(odd, 'invariants:base').text)
  check('the key goes only over https or to this host itself', keyAllowed('https://proofofstock.com') && keyAllowed('http://127.0.0.1:3005/stocks') && keyAllowed('http://localhost:3005') && !keyAllowed('http://proofofstock.com') && !keyAllowed('ftp://x') && !keyAllowed('nonsense') && !keyAllowed('https://example.org') && !keyAllowed('https://proofofstock.com.example.org') && !keyAllowed('https://x@proofofstock.com'))
  const src = fs.readFileSync(new URL('./live-invariants.mjs', import.meta.url), 'utf8')
  check('no redirect is followed, each request has its own timeout, and the run has a budget', (src.match(/redirect: 'manual'/g) || []).length === 2 && /AbortSignal\.timeout\(30_000\)/.test(src) && /if \(Date\.now\(\) > deadline\) break/.test(src))
}

console.log('unknown answers, by part and reason (05.12)')
{
  // The served shape: quote, simulation and the venues' lines each carry result and reason.
  const served = { outcome: 'checked', quote: { result: 'unknown', reason: 'rpc_unavailable', source: 'aerodrome' }, simulation: { result: 'unknown', reason: 'estimate_disagrees' }, venues: { aerodrome: { result: 'unknown', reason: 'rpc_unavailable' }, kyberswap: { result: 'ok', fit: true } } }
  check('each unknown part is named with its reason; an answered part says nothing', unknownsOf(served).join() === ['quote:rpc_unavailable', 'simulation:estimate_disagrees', 'venue.aerodrome:rpc_unavailable'].join(), unknownsOf(served).join())
  check('a quoted answer with no dry run has no unknowns; no body has none', unknownsOf({ outcome: 'quoted', quote: { result: 'ok' }, simulation: null, venues: {} }).length === 0 && unknownsOf(null).length === 0)
  check('an unknown with no reason is still counted', unknownsOf({ quote: { result: 'unknown' } }).join() === 'quote:no_reason')
  const ok = (s) => ({ symbol: s, violations: [], flags: [], unknown: [] })
  const node = (s) => ({ symbol: s, violations: [], flags: [], unknown: ['quote:rpc_unavailable', 'venue.aerodrome:rpc_unavailable'] })
  const thin = (s) => ({ symbol: s, violations: [], flags: [], unknown: ['quote:no_fit_quote'] })
  const few = tally([node('A'), node('B'), ...Array.from({ length: 3 }, (_, i) => ok('T' + i))])
  check('unknowns are counted per part and reason, with examples', few.unknown['quote:rpc_unavailable'].n === 2 && few.unknown['quote:rpc_unavailable'].examples.join() === 'A,B' && few.node_unknown_tokens === 2)
  check(`fewer than ${NODE_ALERT_MIN} tokens with a node reason: no alert, though two of five is over the share`, few.alerts.length === 0)
  const many = tally([node('A'), node('B'), node('C'), ...Array.from({ length: 10 }, (_, i) => ok('T' + i))])
  check('three tokens of thirteen with a node reason: nodes_failing_often', many.alerts.join() === 'nodes_failing_often' && many.node_unknown_tokens === 3)
  const diluted = tally([node('A'), node('B'), node('C'), ...Array.from({ length: 40 }, (_, i) => ok('T' + i))])
  check(`three of forty-three, under ${NODE_ALERT_SHARE * 100}% of the answered: no alert`, diluted.alerts.length === 0)
  const notNode = tally([thin('A'), thin('B'), thin('C'), thin('D')])
  check('unknowns that are about the market (no_fit_quote) never raise the node alert', notNode.alerts.length === 0 && notNode.unknown['quote:no_fit_quote'].n === 4 && notNode.node_unknown_tokens === 0)
  const errs = tally([node('A'), node('B'), node('C'), ...Array.from({ length: 40 }, (_, i) => ({ symbol: 'E' + i, error: 'HTTP 500' }))])
  check('the share is of the tokens answered: errors do not dilute it', errs.alerts.join() === 'nodes_failing_often' && errs.errors === 40)
  check('every node reason counts: a disagreeing estimate and a missing block too', NODE_REASONS.includes('estimate_disagrees') && NODE_REASONS.includes('block_unavailable') && tally([1, 2, 3].map((i) => ({ symbol: 'S' + i, violations: [], flags: [], unknown: ['simulation:estimate_disagrees'] }))).alerts.length === 1)
}

console.log('the nodes failing often, told by the daily alert (09.12)')
{
  const by = (r, k) => r.find((c) => c.key === k)
  const ok = (s) => ({ symbol: s, violations: [], flags: [], unknown: [] })
  const node = (s) => ({ symbol: s, violations: [], flags: [], unknown: ['quote:rpc_unavailable'] })
  const many = invariantChecks({ base: tally([node('A'), node('B'), node('C'), ...Array.from({ length: 10 }, (_, i) => ok('T' + i))]) })
  const nk = by(many, 'invariants:base:nodes')
  check('nodes_failing_often is an alert of its own key, with the count and the reasons, no answer body', nk && nk.bad === true && /3 tokens/.test(nk.text) && NODE_REASONS.every((r) => nk.text.includes(r)) && !/\{/.test(nk.text), nk && nk.text)
  check('...the rules and the answers are told apart from it', by(many, 'invariants:base').bad === false && by(many, 'invariants:base:errors').bad === false)
  const blindNoNodes = invariantChecks({ base: tally([{ symbol: 'A', error: 'x' }, { symbol: 'B', error: 'x' }, ok('C')]) })
  check('a run that checked too little clears no nodes alert', !by(blindNoNodes, 'invariants:base:nodes'))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
