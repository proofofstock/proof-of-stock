// evm/core/stocks/sources.mjs: what each check and each answer field rests on, per chain and per issuer, declared in one
// place (sourceless-checks audit, 15.12). The audit's point: a rule that has nothing to read on a chain must say so, not
// hold by default. Four bases:
//
//   checked         the answer reads a source for this on this chain (an issuer's list, the chain itself, a quote);
//   not_reported    the issuer publishes nothing to read: a rule may hold only with basis 'not_reported', named in the
//                   allow's sentence and refused under policy.strict (check-before-buy.mjs NO_SOURCE_BASES); a field is
//                   null and says so where the answer carries a *_basis;
//   quote_only      the rule reads a source, but only part of it: simulated_buy with no wallet holds on the quote
//                   alone, with no dry run; a rule declared 'checked' may hold on it only where its declaration
//                   names it (`also`), and the allow names it (check-before-buy.mjs NAMED_BASES);
//   deepest_pool_only  the rule reads a source, but only part of it: pool_not_drained_24h held on the silence of the one
//                   pool pool life tracks (the deepest) for a route that goes through it and through other pools that
//                   pool life does not serve, listed as unchecked; named in the allow like quote_only (owner, 15.12,
//                   option 1 of the route-pool question; serving every stock pool's life is the follow-up);
//   not_applicable  the thing does not exist on this chain (Base's sequencer feed on Robinhood Chain, B20 rules there):
//                   a rule never holds on it, a field is absent or null.
//
// The source lock (check-before-buy.test.mjs, "the source lock") holds the code to this table: a rule that holds on a
// chain with a basis this table does not declare, a rule or chain missing here, or a rule that holds once its source is
// taken away, fails the suite. A new rule or a new chain starts here.
//
// Each issuer publishes for one chain (issuers.mjs): coinbase and dinari on Base, robinhood and ondo on Robinhood Chain.

import { chainsFor } from './chains.mjs'
export const SOURCE_BASES = Object.freeze(['checked', 'not_reported', 'quote_only', 'deepest_pool_only', 'not_applicable'])
// check_before_buy: the rules below are its rules, so every chain that answers it declares them. A chain served for verify
// alone (chains.mjs) has no rule to declare: it refuses every decision tool.
export const SOURCE_CHAINS = chainsFor('check_before_buy')
export const ISSUER_CHAIN = Object.freeze({ coinbase: 'base', dinari: 'base', robinhood: 'robinhood', ondo: 'robinhood' })

const d = (basis, source, also) => Object.freeze(also ? { basis, source, also: Object.freeze(also) } : { basis, source })
const both = (basis, source, also) => Object.freeze({ base: d(basis, source, also), robinhood: d(basis, source, also) })

/** check_before_buy's rules (check-before-buy.mjs RULES), per chain. */
export const RULE_SOURCES = Object.freeze({
  issuer_listed: both('checked', 'the issuer\'s own list for the chain, and the chain backing the listing'),
  not_lookalike: both('checked', 'the issuer\'s list: its symbols, naming and address forms'),
  trading_not_halted: Object.freeze({
    base: d('not_reported', 'Coinbase\'s list carries a NAV and no halt field; a halt in the reading still denies'),
    robinhood: d('checked', 'Robinhood\'s quote, isTradingHalt per share'),
  }),
  max_premium: both('checked', 'the quote for this size against the issuer\'s reference'),
  max_reference_age: both('checked', 'the reference\'s own updated_at'),
  min_liquidity: both('checked', 'the recorded deepest pool'),
  // With no wallet there is no dry run: it may hold on the quote alone, basis quote_only, named in the allow.
  simulated_buy: both('checked', 'the quote, its sell-back and, with a wallet, the dry run', ['quote_only']),
  max_price_impact: both('checked', 'a pool mid read at the quote\'s block'),
  transfers_allow_buyer: Object.freeze({
    base: d('checked', 'B20 transfer rules and the token\'s paused(), on chain'),
    robinhood: d('checked', 'the token\'s own paused() and this wallet\'s dry run'),
  }),
  multiplier_not_pending: Object.freeze({
    base: d('not_reported', 'Coinbase\'s token list carries the multiplier but no pending one; its corporate actions list announces dividends and splits without the new multiplier'),
    robinhood: d('checked', 'Robinhood\'s assets list, pendingMultiplier'),
  }),
  // A route through the tracked deepest pool and others: held on the deepest's silence, basis deepest_pool_only, the
  // others named unchecked. A fall recorded on any pool of the route still fails it.
  pool_not_drained_24h: both('checked', 'pool life: every quoted pool and the deepest, over 24 hours', ['deepest_pool_only']),
})

/** simulate_buy's context fields that exist on one chain only. */
export const CONTEXT_SOURCES = Object.freeze({
  'context.sequencer': Object.freeze({ base: d('checked', 'Chainlink\'s L2 sequencer uptime feed on Base'), robinhood: d('not_applicable', 'no sequencer feed is read on Robinhood Chain') }),
  'context.transfers': Object.freeze({ base: d('checked', 'B20 transfer rules, on chain'), robinhood: d('not_applicable', 'no B20 rules on Robinhood Chain') }),
  'context.token_pause': Object.freeze({ base: d('not_applicable', 'on Base the pause comes from the issuer\'s list and B20'), robinhood: d('checked', 'the token\'s own paused(), on chain') }),
})

/**
 * The issuer fields of verify, passport and simulate_buy, per issuer (each issuer is on one chain). These differ by
 * issuer, not by chain: Base has Coinbase's list and Dinari's factory side by side.
 */
export const FIELD_SOURCES = Object.freeze({
  'issuer.minted': Object.freeze({
    coinbase: d('checked', 'Coinbase\'s list, supplied'), dinari: d('not_reported', 'Dinari\'s factory reports no supply'),
    robinhood: d('not_reported', 'Robinhood publishes no supply'), ondo: d('not_reported', 'Ondo\'s list reports no supply'),
  }),
  'issuer.paused': Object.freeze({
    coinbase: d('checked', 'Coinbase\'s list, paused_features'), dinari: d('not_reported', 'Dinari\'s factory reports no pause'),
    robinhood: d('checked', 'Robinhood\'s assets list, status'), ondo: d('not_reported', 'Ondo\'s list reports no pause'),
  }),
  'issuer.multiplier': Object.freeze({
    coinbase: d('checked', 'Coinbase\'s list, multiplier'), dinari: d('not_reported', 'the factory says nothing of a multiplier'),
    robinhood: d('checked', 'Robinhood\'s assets list, currentMultiplier'), ondo: d('not_reported', 'Ondo\'s list carries no multiplier'),
  }),
  'issuer.multiplier_pending': Object.freeze({
    coinbase: d('not_reported', 'Coinbase\'s token list carries no pending multiplier; what it has announced is in corporate_actions'), dinari: d('not_reported', 'the factory says nothing of a multiplier'),
    robinhood: d('checked', 'Robinhood\'s assets list, pendingMultiplier'), ondo: d('not_reported', 'Ondo\'s list carries no multiplier'),
  }),
  'reference.halted': Object.freeze({
    coinbase: d('not_reported', 'Coinbase\'s NAV has no halt field'), dinari: d('not_reported', 'no issuer reference'),
    robinhood: d('checked', 'Robinhood\'s quote, isTradingHalt'), ondo: d('not_reported', 'no issuer reference'),
  }),
  issuer_factory: Object.freeze({
    coinbase: d('checked', 'the issuer\'s token factory on Base, two RPC operators'),
    robinhood: d('checked', 'the issuer\'s token factory on Robinhood Chain, one RPC operator (known_limit)'),
    dinari: d('not_applicable', 'Dinari\'s list is its factory: no second source beside it'),
    ondo: d('not_applicable', 'Ondo\'s tokens do not come from the primary issuer\'s factory'),
  }),
  base_precompile: Object.freeze({
    coinbase: d('checked', 'Base\'s B20 factory precompile: the address recomputed from Coinbase\'s factory and its pinned salt, two RPC operators'),
    dinari: d('not_applicable', 'Dinari\'s tokens do not come from Coinbase\'s factory'),
    robinhood: d('not_applicable', 'no B20 precompile on Robinhood Chain'),
    ondo: d('not_applicable', 'no B20 precompile on Robinhood Chain'),
  }),
})

/** The declared basis of a rule on a chain, or null when none is declared. */
export const ruleBasisOf = (rule, chain) => (RULE_SOURCES[rule] && RULE_SOURCES[rule][chain] ? RULE_SOURCES[rule][chain].basis : null)
/** The declared basis of an issuer field, or null. */
export const fieldBasisOf = (field, issuer) => (FIELD_SOURCES[field] && FIELD_SOURCES[field][issuer] ? FIELD_SOURCES[field][issuer].basis : null)
/**
 * The bases a rule that HOLDS may carry on a chain, by its declaration: 'checked' always (another issuer on the chain may
 * publish it), 'not_reported' only where declared, nothing where not_applicable.
 */
export function holdingBasesOf (rule, chain) {
  const b = ruleBasisOf(rule, chain)
  if (b === 'checked') return ['checked', ...(RULE_SOURCES[rule][chain].also || [])]
  if (b === 'not_reported') return ['checked', 'not_reported']
  return []
}
