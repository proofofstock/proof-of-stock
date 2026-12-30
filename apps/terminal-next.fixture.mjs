// @ts-check
// apps/terminal-next.fixture.mjs: made-up answers of check_before_buy for the new terminal's tests. The rules are written here;
// the code, the action, the unread rules and the question to a human come from the server's own functions, so what the
// screen says is held against the answer's real shape and not against a copy of it. Every number and address is invented.
import { answerCodeOf } from '../evm/core/stocks/check-before-buy.mjs'
import { ACTION_OF } from '../evm/core/stocks/answer-codes.mjs'
import { uncheckedDetailOf, humanQuestionOf, RULE_WORDS, FACT_REASONS } from '../evm/core/stocks/unchecked-detail.mjs'

const chain = (/** @type {string} */ label, /** @type {string} */ issuer) => ({ label, issuer, token: 'https://chart.example/', explorer: 'https://explorer.example/', explorerName: 'the explorer' })
export const W = { ruleWords: RULE_WORDS, factWords: FACT_REASONS, chains: { base: chain('Base', 'Coinbase'), robinhood: chain('Robinhood Chain', 'Robinhood') }, usdMin: 1, usdMax: 1_000_000 }
export const TOKEN = '0x' + 'a1'.repeat(20), REAL = '0x' + 'a1'.repeat(10) + 'b2'.repeat(10)
export const NOW = Date.parse('2026-11-10T15:00:00Z')
/** @param {string} rule @param {boolean|null} ok @param {any} [o] */
export const rule = (rule, ok, o = {}) => ({ rule, ok, enforced: true, basis: 'checked', ...o })
/** An answer whose rules all hold, with some put in place of their own. @param {any} [o] */
export function answer ({ rules = [], decision, ...o } = {}) {
  const all = [
    rule('issuer_listed', true), rule('not_lookalike', true), rule('trading_not_halted', true), rule('transfers_allow_buyer', true, { value: 'open' }),
    rule('simulated_buy', true), rule('max_premium', true, { value: 0.004, limit: 0.03, evidence: { reference_usd: 200 } }), rule('max_reference_age', true, { evidence: { updated_at: '2026-11-10T14:59:00Z' } }),
    rule('min_liquidity', true, { value: 500_000, limit: 50_000 }), rule('multiplier_not_pending', true), rule('max_price_impact', true, { value: 0.001, limit: 0.02 }), rule('pool_not_drained_24h', true),
  ].map((r) => rules.find((/** @type {any} */ x) => x.rule === r.rule) ?? r)
  const d = decision ?? (all.some((r) => r.ok === false) ? 'deny' : all.some((r) => r.ok == null) ? 'unknown' : 'allow')
  const a = { decision: d, chain: 'base', token: TOKEN, usd: 100, symbol: 'EXAc', issuer: 'Coinbase', rules: all, failed: all.filter((r) => r.ok === false).map((r) => r.rule), unknown: all.filter((r) => r.ok == null).map((r) => r.rule),
    quote: { source: 'aerodrome', quoted_at: '2026-11-10T14:59:59Z', valid_for_s: 14, tokens_out: 0.498, effective_price_usd: 200.8, min_received: 0.4955 }, market: { session: 'regular' }, generated_at: '2026-11-10T15:00:00Z', valid_until: '2026-11-10T15:00:14Z', next: [], ...o }
  const make = /** @type {any} */ (a), code = answerCodeOf(make.decision, make.rules, { walletGiven: false })
  make.code = code; make.action = /** @type {any} */ (ACTION_OF)[code]
  make.unchecked_detail = uncheckedDetailOf(make)
  make.human_question = humanQuestionOf(make, make.unchecked_detail, { chain: W.chains[/** @type {'base'} */ (make.chain)].label, issuer: W.chains[/** @type {'base'} */ (make.chain)].issuer })
  return make
}
/** The issuer's price is its last one: the market is closed. */
export const HELD = [rule('max_premium', null, { reason: 'reference_held', value: 0.004, limit: 0.03, evidence: { reference_usd: 200 } }), rule('max_reference_age', null, { reason: 'reference_held', evidence: { updated_at: '2026-11-09T21:00:00Z' } })]
/** What the issuer's list has no field for. */
export const SILENT = [rule('trading_not_halted', null, { reason: 'no_source', basis: 'not_reported' }), rule('multiplier_not_pending', null, { reason: 'no_source', basis: 'not_reported' })]
/** A look-alike the answer names, with the address of the token it copies. */
export const FAKE = [rule('issuer_listed', false, { reason: 'not_listed' }), rule('not_lookalike', false, { reason: 'impostor', evidence: { impostor: { imitates_symbol: 'EXAc', listed_address: REAL } } })]
