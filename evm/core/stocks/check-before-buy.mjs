// evm/core/stocks/check-before-buy.mjs: one answer before a purchase of a tokenized stock, ALLOW, DENY or UNKNOWN, under
// a policy the caller may tighten or loosen, with every rule's value, limit and evidence (docs/reference/http-api.md
// #route-check-before-buy, docs/how-to/check-before-buy.md).
//
// Pure, like simulate.mjs: it is handed simulate_buy's answer for the same chain, token and amount, the token's passport
// from the same issuer list, and the time. It fetches nothing and reads no clock but the `now` it is handed, so the same
// inputs and the same data give the same answer, rule by rule, in the same order.
//
// ⚠ NO EVIDENCE, NO ALLOW. A rule is `ok: true` only on a fact we read and can show (its evidence block); a rule that
//   could not be checked is `ok: null`, and one null among the enforced rules makes the decision `unknown`, never
//   `allow`. A rule that fails is `ok: false` and makes the decision `deny`, whatever the others say.
// ⚠ THE ISSUER'S LIST IS NOT A POLICY CHOICE. issuer_listed, not_lookalike, trading_not_halted and transfers_allow_buyer
//   are always enforced; a policy that names them is refused, not obeyed. Only limits on price, depth, age, the dry run,
//   the multiplier and the pool's life are the caller's to set, each with a documented default.
// ⚠ ALLOW IS THE POLICY'S WORD, NOT OURS. It says every enforced rule of this policy held at the times its evidence
//   states. It is not advice, and the answer says so. No sentence of ours names a token's own text: only the issuer's
//   symbol (a listed token), our rule names and reason codes, and numbers we computed.

import { DEFAULT_MAX_PREMIUM, MAX_PREMIUM_MAX, USD_MIN, USD_MAX, SLIPPAGE_MIN, SLIPPAGE_MAX, DEFAULT_SLIPPAGE_BPS, looksLikeKey, KEY_WARNING, WALLET_IN_URL, unitsOf as simulateUnits, DISCLAIMER, PRICE_IMPACT_BASES, FIT_RULE, QUOTE_TTL_S, TOKEN_FORM_ERROR } from './simulate.mjs'
import { THIN_LIQUIDITY_USD, REFERENCE_HELD_S, READING_STALE_S } from './passport.mjs'
import { ANSWER_TTL_S, NO_FINGERPRINT_NOTE, UNKNOWN_PROXY_NOTE } from './code-fingerprint.mjs'
import { marketBlock, REFERENCE_FROZEN } from './market-block.mjs'

/** The three decisions. */
import { codeFields, buyCodeOf } from './answer-codes.mjs'
import { clearsOf } from './unknown-clears.mjs'
import { uncheckedDetailOf, humanQuestionOf, UNNAMED_ISSUER } from './unchecked-detail.mjs'
import { TICKER, TICKER_REFUSALS } from './ticker-arg.mjs'
import { sentenceSymbol } from './untrusted-text.mjs'
import { chainsFor, hasSequencer } from './chains.mjs'
import { evidenceOf as announcedEvidence } from './corporate-actions.mjs'
export const DECISIONS = Object.freeze(['allow', 'deny', 'unknown'])

/**
 * Every rule, in the order the answer lists them. `fixed` rules are always enforced; the others are set by the policy
 * field of the same meaning (POLICY_FIELDS).
 */
export const RULES = Object.freeze([
  Object.freeze({ rule: 'issuer_listed', fixed: true, what: 'the exact contract is on the issuer\'s own list for this chain, and the chain backs that listing' }),
  Object.freeze({ rule: 'not_lookalike', fixed: true, what: 'the contract does not copy an issuer-listed symbol, the issuer\'s naming or its address form' }),
  Object.freeze({ rule: 'trading_not_halted', fixed: true, what: 'the issuer does not report trading in the share as halted, in its list as the server holds it now or in the last reading' }),
  Object.freeze({ rule: 'max_premium', field: 'max_premium', what: 'the effective price of this size is within the limit of the issuer\'s reference, measured both ways' }),
  Object.freeze({ rule: 'max_reference_age', field: 'max_reference_age_s', what: 'the issuer\'s reference price was updated within the limit, in seconds' }),
  Object.freeze({ rule: 'min_liquidity', field: 'min_liquidity_usd', what: 'the deepest pool recorded holds at least the limit, in US dollars, counted no deeper than twice its dollar side, at a reading at most 30 minutes old' }),
  Object.freeze({ rule: 'simulated_buy', field: 'require_dry_run', what: 'a fit quote, still within its validity, exists for this exact size, and the sell-back of its tokens was read and returns at least ' + FIT_RULE.min_sell_back_share * 100 + '% of the input; with a wallet, the dry run of that swap would succeed for it' }),
  Object.freeze({ rule: 'max_price_impact', field: 'max_price_impact', what: 'the effective price of this size is at most the limit above a pool mid read at the quote\'s block' }),
  Object.freeze({ rule: 'transfers_allow_buyer', fixed: true, what: 'Base: the issuer\'s on-chain transfer rules (B20) do not refuse the buyer, as receiver or as sender, where the buyer is known. Robinhood Chain: the token\'s own paused() reads false, and the dry run of this wallet\'s buy would succeed' }),
  Object.freeze({ rule: 'multiplier_not_pending', field: 'multiplier_not_pending', what: 'no change of the token\'s share multiplier is pending, in the issuer\'s list as the server holds it now or in the last reading' }),
  Object.freeze({ rule: 'pool_not_drained_24h', field: 'pool_not_drained_24h', what: 'every pool the quoted route goes through and the deepest pool had no drop, drain or disappearance in the last 24 hours' }),
])
export const RULE_NAMES = Object.freeze(RULES.map((r) => r.rule))
/** The rules no policy turns off, by name: naming one in a policy is refused. */
export const FIXED_RULES = Object.freeze(RULES.filter((r) => r.fixed).map((r) => r.rule))

/** The price impact a buy of this size may have over a pool mid read with the quote, by default: 2%. A constant we chose. */
export const DEFAULT_MAX_PRICE_IMPACT = 0.02
export const MAX_PRICE_IMPACT_MAX = 0.5
export const REFERENCE_AGE_MIN_S = 60
export const REFERENCE_AGE_MAX_S = 30 * 86400
export const LIQUIDITY_MAX_USD = 1e9

/**
 * The policy as it stands when the caller sets nothing. Each number is a constant of ours already used elsewhere:
 * the 3% premium limit of simulate_buy and /demo, the hour after which the passport calls a reference held, the depth
 * below which the passport calls a pool thin. A null limit is a rule turned off.
 */
export const DEFAULT_POLICY = Object.freeze({
  max_premium: DEFAULT_MAX_PREMIUM,
  max_reference_age_s: REFERENCE_HELD_S,
  min_liquidity_usd: THIN_LIQUIDITY_USD,
  max_price_impact: DEFAULT_MAX_PRICE_IMPACT,
  require_dry_run: false,
  multiplier_not_pending: true,
  // On by default since 15.12 (sourceless-checks audit): pool life is live, and a pool it does not track, or reads too
  // old, leaves the rule unknown, never held (poolRule). null-like off is still the caller's, false in the policy.
  pool_not_drained_24h: true,
  strict: false,
})
/**
 * A chain's own defaults over DEFAULT_POLICY (owner, 15.12): on Base `strict` is on unless the caller sets it. Coinbase
 * publishes no halt and no new multiplier ahead of a change, so on Base an allow would otherwise rest on two rules nobody read. With
 * no policy at all a Base answer is therefore never ALLOW today; `strict: false`, sent explicitly, is the weaker check
 * that lets those two rules hold as `not_reported`. Robinhood Chain reads every rule, so it keeps DEFAULT_POLICY.
 */
export const CHAIN_DEFAULTS = Object.freeze({ base: Object.freeze({ strict: true }), robinhood: Object.freeze({}) })
/** The policy as it stands on `chain` when the caller sets nothing. */
export const defaultPolicyOf = (chain) => Object.freeze({ ...DEFAULT_POLICY, ...(Object.hasOwn(CHAIN_DEFAULTS, chain) ? CHAIN_DEFAULTS[chain] : {}) })
/** The policy fields: what each takes. A number field also takes null (or "off" in a URL): the rule is then not enforced. */
export const POLICY_FIELDS = Object.freeze({
  max_premium: Object.freeze({ kind: 'fraction', min: 0, max: MAX_PREMIUM_MAX }),
  max_reference_age_s: Object.freeze({ kind: 'integer', min: REFERENCE_AGE_MIN_S, max: REFERENCE_AGE_MAX_S }),
  min_liquidity_usd: Object.freeze({ kind: 'number', min: 0, max: LIQUIDITY_MAX_USD }),
  max_price_impact: Object.freeze({ kind: 'fraction', min: 0, max: MAX_PRICE_IMPACT_MAX }),
  require_dry_run: Object.freeze({ kind: 'boolean' }),
  multiplier_not_pending: Object.freeze({ kind: 'boolean' }),
  pool_not_drained_24h: Object.freeze({ kind: 'boolean' }),
  strict: Object.freeze({ kind: 'boolean' }),
})
/** The pool events that fail pool_not_drained_24h (the pool-life events of a fall, not of a birth or a revival). */
export const POOL_FALL_EVENTS = Object.freeze(['drop', 'drained', 'gone'])
export const POOL_WINDOW_S = 86400
/** How old Robinhood Chain's head may be for a price to count as current: the guard's bound for Base's head. */
export const ROBINHOOD_HEAD_STALE_S = 120
/**
 * Robinhood Chain's head as this answer read it (context.token_pause, the pinned head of the token's paused() read):
 * current, stale, ahead (of this clock) or not_read. Robinhood Chain has no sequencer feed to read, so the head's age
 * is the yardstick of a stopped chain.
 */
export function robinhoodHeadOf (sim, now) {
  const tp = sim && sim.context ? sim.context.token_pause : null
  const t = tp && Number.isSafeInteger(tp.block_time) ? tp.block_time : null
  const age = t != null && Number.isFinite(now) ? Math.round(now / 1000 - t) : null
  const state = age == null ? 'not_read' : age > ROBINHOOD_HEAD_STALE_S ? 'stale' : age < -ROBINHOOD_HEAD_STALE_S ? 'ahead' : 'current'
  return { state, block: tp && Number.isSafeInteger(tp.block) ? tp.block : null, block_time: t, age_s: age, limit_s: ROBINHOOD_HEAD_STALE_S }
}
// Pool life states (evm/core/stocks/pool-life.mjs) of a pool that already fell.
export const POOL_DOWN_STATES = Object.freeze(['drained', 'gone'])
/** The B20 reasons for an unread rule set that simulate_buy carries, and the list locks' reasons that contradict a listing. */
// sources_disagree: two RPCs agreed at one block that Coinbase's factory did not create the listed address, on Base's B20
// precompile (evm/core/stocks/b20-derivation.mjs): the chain contradicts the list, so deny, never "ask again later".
export const CONTRADICTED = Object.freeze(['factory_conflict', 'issuer_prefix_mismatch', 'sources_disagree'])
/** Why a rule is `ok: null`: a fixed enum, never free text. */
export const UNKNOWN_REASONS = Object.freeze([
  'registry_unavailable', 'listing_not_backed_yet', 'not_reached', 'passport_unavailable', 'no_reference', 'reference_age_unknown',
  'reference_held', 'no_premium', 'no_reading', 'reading_stale', 'quote_unavailable', 'no_wallet', 'dry_run_unknown',
  // simulated_buy: with a wallet, the buy would go through but the sale of what it left could not be read (the
  // aggregator busy, a node without eth_simulateV1, a minimum-out on an exit quoted elsewhere): unknown, never ALLOW.
  'sell_leg_unknown',
  // simulated_buy: the buy would go through and no sale of what it left was run at all (no sell leg in the dry run,
  // or one marked not run): the honeypot check never ran, so the rule is unknown, never ALLOW.
  'sell_leg_not_run',
  // simulated_buy: a wallet was given and the answer carries no dry run at all (switched off, dropped, an error
  // swallowed): nothing about this wallet's buy or sale was run, so the rule is unknown, never ALLOW.
  'dry_run_missing',
  // max_price_impact: no pool mid was read with the quote (a route across pools, an unreadable slot0, a pool no known
  // factory names). The recorder's mid is never used instead: it is minutes old. no_mid and mid_stale were its reasons
  // while it was; they are no longer said, and stay so that the enum loses no value.
  'no_mid_at_quote', 'no_mid', 'mid_stale',
  // max_price_impact against a mid read at our own head, the quote naming no block (22.12): the age of the pool state
  // the aggregator priced on is unknown, so the impact holds only with this wallet's dry run (its minimum out) behind
  // it (mid_at_head_unbacked), and a price clearly under that mid is a stale quote, never a zero impact (mid_at_head_stale).
  'mid_at_head_unbacked', 'mid_at_head_stale', 'mid_dry_run_apart',
  'transfers_unread', 'buyer_unknown', 'pool_life_unavailable', 'pool_not_tracked', 'paused_unknown', 'not_lookalike_unproven',
  // Not unknown, and never counted: the caller's policy turned the rule off (enforced: false).
  'turned_off',
  // simulate_buy's verdict is about another address than the one asked: nothing of it is used.
  'answer_mismatch',
  // strict policy: an enforced rule that holds only because its source publishes nothing to check is not taken as held.
  'no_source',
  // Another issuer's own list on this chain names the contract (Ondo on Robinhood Chain): its listing is real, but the
  // guard checks a purchase only against the chain's own issuer, whose quote, reference and rules it reads.
  'other_issuer',
  // pool_not_drained_24h: the tracked pool is drained or gone already, from before the window.
  'pool_down',
  // pool_not_drained_24h: pool life has seen the tracked pool fall and is holding it before it writes the event: no
  // event yet, and no all-clear either.
  'pool_fall_pending',
  // simulated_buy: the sell-back of the quoted tokens was not read, so whether the pool can be left is not known.
  'sell_back_unread',
  // trading_not_halted, multiplier_not_pending: the issuer's record as the server holds it now was not handed in.
  'issuer_record_unavailable',
  // simulated_buy: the quote is older than its validity (QUOTE_TTL_S) when the answer is made.
  'quote_expired',
  // pool_not_drained_24h: pool life's last reading of the tracked pool is older than READING_STALE_S.
  'pool_life_stale',
  // max_premium, max_reference_age, max_price_impact and simulated_buy on Base: Base's sequencer is down, within its
  // grace hour after coming back up, or its state was not read (simulate_buy's context.sequencer). No price is compared
  // meanwhile, and no buy is allowed, whatever the policy turns off.
  'sequencer_not_up',
  // max_premium, max_reference_age, max_price_impact and simulated_buy on Robinhood Chain (sourceless-checks audit,
  // 15.12): the head this answer read (context.token_pause.block_time) is older than ROBINHOOD_HEAD_STALE_S, ahead of
  // the clock by as much, or was not read. A chain that stopped has no current price, as Base's sequencer down has none.
  'head_not_current',
  // max_premium: the gap is past the limit, but outside the regular US session, against the issuer's last close while
  // the pool keeps trading (simulate_buy's premium_check.caution, Spec C): a caution, never a deny on its own.
  'reference_frozen',
])
/** Why a rule is `ok: false`, where the value alone does not say it. */
export const FAIL_REASONS = Object.freeze([
  'not_listed', 'impostor', 'issuer_like_address', 'listing_contradicted', 'halted', 'over_limit', 'under_limit', 'no_pool', 'no_route',
  'no_fit_quote', 'venue_not_allowed_by_issuer', 'wallet_not_allowed_by_issuer', 'would_revert', 'not_minted', 'paused', 'transfers_paused',
  'pending', 'pool_fell',
  // max_premium: a gap against a frozen reference past its cap (simulate.mjs frozenGapCap) is no caution: deny.
  'reference_frozen_gap_too_large',
  // simulated_buy: the issuer has paused MINT or BURN on chain (isPaused(feature)); simulate_buy refused.
  'issuer_paused',
  // simulated_buy: the sell-back of the quoted tokens has no route or returns under FIT_RULE.min_sell_back_share.
  'sell_back_low',
  // simulated_buy: with a wallet, the buy would go through but selling the tokens it left, in the same simulated block,
  // reverted (or the token refused the approval the sell needs): a token that can be bought and not sold (09.12).
  'sell_reverted',
  // simulated_buy: the sale ran on an exit quoted at the very block it ran on and came back under the router's minimum:
  // not the price moving, the pool getting less than the wallet sent (a sell tax or a skim), outside review 10.12.
  'sell_tax_suspected',
])
// The quote results simulate_buy gives that are facts about the market (no route, nothing fit, a venue the issuer
// refuses), as against an outage of ours or theirs.
const QUOTE_FAILS = Object.freeze(['no_fit_quote', 'venue_not_allowed_by_issuer', 'wallet_not_allowed_by_issuer'])
/** Every quote source an answer can carry a line of (simulate.mjs QUOTE_SOURCES). */
const LINE_SOURCES = Object.freeze(['aerodrome', 'kyberswap', 'uniswap'])

const ADDRESS = /^0x[0-9a-fA-F]{40}$/
// A ticker as simulate_buy takes it (TSLA, TSLAc, an ISIN): resolved to one issuer-listed address before anything runs,
// by the one rule every tool shares (./ticker-arg.mjs).
export { TICKER_REFUSALS }
/** The same refusal as simulate_buy's, so both say a ticker never starts with 0x. */
export const TOKEN_ERROR = TOKEN_FORM_ERROR
// An unknown chain, in the words parseInput gives it. The HTTP route (apps/stocks-check-before-buy.mjs) tells this refusal
// apart by them, to answer it before the rate gate: a request for a chain not served costs no key unit and no payment.
export const CHAIN_ERROR = `chain must be one of ${chainsFor('check_before_buy').join(', ')}`
const POOL_ID = /^0x([0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/
const POOL_ID_V4 = /^0x[0-9a-fA-F]{64}$/
// The chains' names, one per check_before_buy chain (apps/chains-consistency.test.mjs holds the keys equal to
// chainsFor('check_before_buy')); which chains are accepted is the table's.
const CHAINS = Object.freeze({ base: 'Base', robinhood: 'Robinhood Chain' })
const ISSUER_OF_CHAIN = Object.freeze({ base: 'Coinbase', robinhood: 'Robinhood' })
// The registry key of each chain's own issuer, and the names of the other issuers whose lists the server reads.
const PRIMARY_KEY = Object.freeze({ base: 'coinbase', robinhood: 'robinhood' })
const CO_ISSUER_LABEL = Object.freeze({ ondo: 'Ondo', dinari: 'Dinari' })
const FIELDS = new Set(['chain', 'token', 'usd', 'slippage_bps', 'wallet', 'policy'])
// A name the caller sent, echoed in an error: cut, and not at all when it is a run of hex (a key pasted as a name).
const nameOf = (k) => (/[0-9a-fA-F]{16,}/.test(String(k)) ? '(a name that looks like a key or an address, not repeated)' : String(k).slice(0, 40))

/**
 * The caller's arguments, checked. `raw` is an MCP arguments object or an HTTP body; a URL's flat query is first
 * folded by policyFromQuery. Over HTTP numbers may arrive as strings (`fromText`), parsed strictly. Returns { input }
 * or { error } in words; an error never echoes a value.
 */
export function parseInput (raw, { fromText = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'the arguments must be an object' }
  if (looksLikeKey(raw) || (raw.policy && typeof raw.policy === 'object' && looksLikeKey(raw.policy))) return { error: KEY_WARNING }
  for (const k of Object.keys(raw)) if (!FIELDS.has(k)) return { error: `unknown argument ${nameOf(k)}` }
  const num = (v, re) => (typeof v === 'number' ? v : fromText && typeof v === 'string' && re.test(v.trim()) ? Number(v.trim()) : NaN)
  const { chain, token } = raw
  if (typeof chain !== 'string' || !chainsFor('check_before_buy').includes(chain) || !Object.hasOwn(CHAINS, chain)) return { error: CHAIN_ERROR }
  // An address, or a ticker the server resolves to exactly one issuer-listed address first (owner, 15.12: one call per
  // purchase, as simulate_buy takes it). byAddress says which; a ticker keeps its spelling until it is resolved.
  if (typeof token !== 'string' || !(ADDRESS.test(token) || TICKER.test(token))) return { error: TOKEN_ERROR }
  if (raw.usd === undefined) return { error: 'usd is required' }
  const usd = num(raw.usd, /^\d{1,7}(\.\d{1,2})?$/)
  if (!Number.isFinite(usd) || usd < USD_MIN || usd > USD_MAX) return { error: `usd must be a number from ${USD_MIN} to ${USD_MAX}` }
  if (Math.abs(usd * 100 - Math.round(usd * 100)) > 1e-6) return { error: 'usd takes at most 2 decimals' }
  let slippageBps = DEFAULT_SLIPPAGE_BPS
  if (raw.slippage_bps !== undefined) {
    slippageBps = num(raw.slippage_bps, /^\d{1,3}$/)
    if (!Number.isInteger(slippageBps) || slippageBps < SLIPPAGE_MIN || slippageBps > SLIPPAGE_MAX) return { error: `slippage_bps must be a whole number from ${SLIPPAGE_MIN} to ${SLIPPAGE_MAX}` }
  }
  let wallet = null
  if (raw.wallet !== undefined) {
    if (typeof raw.wallet !== 'string' || !ADDRESS.test(raw.wallet)) return { error: 'wallet must be a public address, 0x and 40 hex digits' }
    wallet = raw.wallet.toLowerCase()
  }
  const pol = parsePolicy(raw.policy, { fromText, chain })
  if (pol.error) return pol
  const byAddress = ADDRESS.test(token)
  return { input: { chain, token: byAddress ? token.toLowerCase() : token, byAddress, usd: Math.round(usd * 100) / 100, slippageBps, wallet, policy: pol.policy, policySource: pol.source } }
}

/**
 * The policy, over the chain's defaults (defaultPolicyOf; no chain: DEFAULT_POLICY): { policy, source } where source names, per field, 'default' or 'caller'; or { error }.
 * A number field set to null (or "off" from a URL) is a rule the caller turned off.
 */
export function parsePolicy (raw, { fromText = false, chain = null } = {}) {
  const policy = { ...defaultPolicyOf(chain) }
  const source = Object.fromEntries(Object.keys(DEFAULT_POLICY).map((k) => [k, 'default']))
  if (raw === undefined || raw === null) return { policy, source }
  if (typeof raw !== 'object' || Array.isArray(raw)) return { error: 'policy must be an object' }
  for (const [k, v] of Object.entries(raw)) {
    if (FIXED_RULES.includes(k)) return { error: `${k} is always checked; a policy cannot turn it off` }
    const f = Object.hasOwn(POLICY_FIELDS, k) ? POLICY_FIELDS[k] : null
    if (!f) return { error: `unknown policy field ${nameOf(k)}` }
    const off = v === null || (fromText && v === 'off')
    if (f.kind === 'boolean') {
      const b = typeof v === 'boolean' ? v : fromText && (v === 'true' || v === 'false') ? v === 'true' : null
      if (b === null) return { error: `policy.${k} must be true or false` }
      policy[k] = b
    } else if (off) policy[k] = null
    else {
      const re = f.kind === 'integer' ? /^\d{1,8}$/ : /^\d{1,10}(\.\d{1,6})?$/
      const n = typeof v === 'number' ? v : fromText && typeof v === 'string' && re.test(v.trim()) ? Number(v.trim()) : NaN
      const range = `from ${f.min} to ${f.max}`
      if (!Number.isFinite(n) || n < f.min || n > f.max || (f.kind === 'integer' && !Number.isInteger(n))) {
        return { error: `policy.${k} must be ${f.kind === 'integer' ? 'a whole number' : f.kind === 'fraction' ? 'a fraction (0.03 is 3%)' : 'a number'} ${range}, or null to turn the rule off` }
      }
      policy[k] = n
    }
    source[k] = 'caller'
  }
  return { policy, source }
}

/** A URL's flat query, folded: the policy fields go into `policy`, the rest stays as it is. */
export function policyFromQuery (params) {
  const out = {}, policy = {}
  for (const [k, v] of Object.entries(params || {})) {
    if (Object.hasOwn(POLICY_FIELDS, k) || FIXED_RULES.includes(k)) policy[k] = v
    else out[k] = v
  }
  if (Object.keys(policy).length) out.policy = policy
  return out
}

/** simulate_buy's arguments for the same question: the premium limit is the policy's, when it has one. */
export function simulateArgsOf (input) {
  return { chain: input.chain, token: input.token, usd: input.usd, slippage_bps: input.slippageBps,
    ...(input.policy.max_premium != null ? { max_premium: input.policy.max_premium } : {}),
    ...(input.wallet ? { wallet: input.wallet } : {}) }
}

/** Rate-limit units: simulate_buy's, since the work is simulate_buy's (10, or 15 with a wallet). The policy costs nothing. */
export const unitsOf = (args) => simulateUnits(args && typeof args === 'object' && args.wallet != null ? { wallet: args.wallet } : {})

// ── The pool-life adapter ──────────────────────────────────────────────────────────────────────────────────────────
/**
 * The pool events of the last 24 hours, as the passport carries them from pool life (apps/stocks-pools.mjs lifeOf:
 * passport `latest.liquidity.deepest_pool_life` and `latest.liquidity.pool_events_24h`). Anything else, including a
 * passport without the block, is `{ available: false }`: the rule is then unknown, never passed.
 */
export function poolLifeOf (passport) {
  const liq = passport && passport.latest && passport.latest.liquidity
  if (!liq || !Array.isArray(liq.pool_events_24h) || !Object.hasOwn(liq, 'deepest_pool_life')) return { available: false }
  // The site's last refresh of pool life failed: what it serves is the last good copy, and a fall written since is
  // not in it. The block must say there was no error (null), not merely leave the field out.
  if (!Object.hasOwn(liq, 'pool_life_error') || liq.pool_life_error !== null) return { available: false }
  const life = liq.deepest_pool_life && typeof liq.deepest_pool_life === 'object' ? liq.deepest_pool_life : null
  // One event we cannot read makes the whole block unreadable: a dropped event would be a fall nobody sees.
  if (!liq.pool_events_24h.every((e) => e && typeof e === 'object' && typeof e.event === 'string' && typeof e.pool === 'string')) return { available: false }
  const events = liq.pool_events_24h
    .map((e) => ({ event: e.event, at: typeof e.at === 'string' ? e.at : null, pool: e.pool.toLowerCase(), before_usd: typeof e.before_usd === 'number' ? e.before_usd : null, after_usd: typeof e.after_usd === 'number' ? e.after_usd : null }))
  // A fall pool life has seen and not yet held long enough to write: undefined when the block does not say (an older
  // copy) or says something that is neither null nor an object, which takes no silence either. Only an explicit null is
  // "no fall held".
  const pf = life && Object.hasOwn(life, 'pending_fall') ? life.pending_fall : undefined
  const pending = pf === null ? null : pf && typeof pf === 'object' ? { kind: String(pf.kind), since: typeof pf.since === 'string' ? pf.since : null } : undefined
  // Every tracked pool of the token with its life (pool_lives, owner 15.12): null on an older copy that serves only the
  // deepest, so the rule judges as it did then. One entry we cannot read makes the block unreadable, as for events.
  let lives = null
  if (Object.hasOwn(liq, 'pool_lives')) {
    if (!Array.isArray(liq.pool_lives) || !liq.pool_lives.every((x) => x && typeof x === 'object' && typeof x.pool === 'string')) return { available: false }
    lives = new Map(liq.pool_lives.map((x) => {
      const xp = Object.hasOwn(x, 'pending_fall') ? x.pending_fall : undefined
      return [x.pool.toLowerCase(), { state: x.state ?? null, last_at: typeof x.last_at === 'string' ? x.last_at : null, pending: xp === null ? null : xp && typeof xp === 'object' ? { kind: String(xp.kind), since: typeof xp.since === 'string' ? xp.since : null } : undefined }]
    }))
  }
  return { available: true, lives, tracked_pool: life && typeof life.pool === 'string' ? life.pool.toLowerCase() : null, tracked_state: life ? life.state ?? null : null, tracked_last_at: life && typeof life.last_at === 'string' ? life.last_at : null, tracked_pending: pending, events }
}

// ── The rules ──────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * What a rule's answer rests on (owner, 01.12): 'checked' for a fact read; 'not_reported' when the issuer publishes no
 * field to check (Coinbase's list has no halt field), which holds by default, is named in the sentence, and is unknown
 * under policy.strict. There was a third, 'not_applicable', for transfers_allow_buyer on Robinhood Chain (no B20 rules):
 * gone since the outside audit of 07.12, because a token there can still refuse a buyer (its own paused(), any rule of
 * its own), and only this wallet's dry run meets them. Nothing holds there now without a read.
 * 'quote_only' (sourceless-checks audit, 15.12): simulated_buy held on a fit quote alone, with no wallet and so no dry
 * run of this buy. It is named like not_reported (allow_basis partly_unverified, unverified_rules, the sentence), but
 * strict leaves it: the evidence exists, and a caller gets it by sending a wallet.
 * 'deepest_pool_only' (owner, 15.12): pool_not_drained_24h held on the silence of the one pool pool life tracks, for a
 * route through it and through other pools pool life does not serve (evidence.unchecked_pools). Named like quote_only,
 * and strict leaves it too: the pools a buy goes through are read for falls, only silence is believed of the deepest alone.
 */
export const BASES = Object.freeze(['checked', 'not_reported', 'quote_only', 'deepest_pool_only'])
// The bases strict refuses: only not_reported, where there is nothing to read at all.
export const NO_SOURCE_BASES = Object.freeze(['not_reported'])
// The bases an allow names as resting on less than a read of this buy: nothing to read, or no dry run.
export const NAMED_BASES = Object.freeze(['not_reported', 'quote_only', 'deepest_pool_only'])
const r = (rule, ok, { value = null, limit = null, evidence = null, reason = null, basis = 'checked' } = {}) => ({ rule, ok, value, limit, evidence, basis, ...(reason ? { reason } : {}) })
const isAddr = (s) => typeof s === 'string' && /^0x[0-9a-fA-F]{40}$/.test(s)
const low = (s) => (isAddr(s) ? s.toLowerCase() : null)
const listProofOf = (sim) => (sim && sim.verdict && sim.verdict.list_proof) || null
const shaOf = (p) => (p && typeof p.addresses_sha256 === 'string' ? p.addresses_sha256 : null)

function listedRule (sim, input) {
  const token = input.token
  const v = sim.verdict || {}
  const proof = listProofOf(sim)
  // checked_issuers and coverage_note (evm/core/stocks/coverage.mjs) ride with registries_checked: what a not_listed covers.
  const ev = { registries_checked: v.registries_checked ?? null, checked_issuers: v.checked_issuers ?? null, ...(v.coverage_note ? { coverage_note: v.coverage_note } : {}), list_proof: proof, ...(v.base_precompile ? { base_precompile: v.base_precompile } : {}) }
  // An answer about another address never reaches here: answerBound turns every rule to answer_mismatch first.
  // Listed by another issuer on this chain: not the chain's own issuer's listing, and not checked here. Unknown.
  const co = coListingOf(input, sim)
  if (co) return r('issuer_listed', null, { value: 'other_issuer', evidence: { ...ev, listed_by: co.label }, reason: 'other_issuer' })
  // A list the server last failed to read (list_proof.stale) is its last good copy, kept up to REGISTRY_FRESH_S: a token
  // the issuer took off in the meantime is still on it. Neither listed nor not listed: unknown (outside audit, 06.12).
  if (proof && proof.stale !== false) return r('issuer_listed', null, { value: v.listed ?? null, evidence: ev, reason: 'registry_unavailable' })
  if (v.listed === true && v.address && shaOf(proof)) return r('issuer_listed', true, { value: true, evidence: { ...ev, symbol: v.symbol ?? null } })
  if (v.listed === true) return r('issuer_listed', null, { value: true, evidence: ev, reason: 'registry_unavailable' })
  // Not on the lists that were read, but a co-issuer list on this chain was not read lately (verify's
  // co_registries_unavailable): the token may be on it. Not "not listed": unknown, the list unavailable (08.12).
  if (Array.isArray(v.co_registries_unavailable) && v.co_registries_unavailable.length) return r('issuer_listed', null, { value: false, evidence: { ...ev, co_registries_unavailable: v.co_registries_unavailable }, reason: 'registry_unavailable' })
  return r('issuer_listed', false, { value: false, evidence: ev, reason: 'not_listed' })
}
/**
 * The other issuer's listing: simulate_buy's verdict (the site's /verify, widened by the co-issuer lists) says listed,
 * by an issuer that is not the chain's own. { label, list_proof }, or null. The guard reads the chain's own issuer's
 * reference, multiplier and rules, so such a listing is real but not checked here. The name is our registry key's label,
 * never the token's text.
 */
export function coListingOf (input, sim) {
  const v = (sim && sim.verdict) || {}
  if (v.listed !== true) return null
  const name = v.issuer
  if (name === PRIMARY_KEY[input.chain]) return null
  // Anything else, a missing or malformed issuer included, is not the chain's own listing: fail closed.
  return { label: typeof name === 'string' && Object.hasOwn(CO_ISSUER_LABEL, name) ? CO_ISSUER_LABEL[name] : UNNAMED_ISSUER, list_proof: listProofOf(sim) }
}
function lookalikeRule (sim, input) {
  const v = sim.verdict || {}
  const ev = { impostor: v.impostor ?? null, issuer_like_address: v.issuer_like_address ? { prefix: v.issuer_like_address.prefix } : null, use_instead: v.use_instead ?? null }
  const co = coListingOf(input, sim)
  if (co) return r('not_lookalike', null, { value: 'other_issuer', evidence: { ...ev, listed_by: co.label }, reason: 'other_issuer' })
  if (v.impostor) return r('not_lookalike', false, { value: false, evidence: ev, reason: 'impostor' })
  if (v.issuer_like_address) return r('not_lookalike', false, { value: false, evidence: ev, reason: 'issuer_like_address' })
  // The exact address on the issuer's list is the issuer's own contract: it copies nothing.
  if (v.listed === true) return r('not_lookalike', true, { value: true, evidence: ev })
  return r('not_lookalike', null, { evidence: ev, reason: 'not_lookalike_unproven' })
}
/**
 * The issuer's own record of the token as the server holds it now (a registry record, evm/core/stocks/registries.mjs),
 * cut to what the halt and the multiplier rules read. The passport's `reference` and `issuer` are the recorder's last
 * reading, up to READING_STALE_S old: a halt or a pending multiplier the list shows now must not wait for the next run.
 * Null for no record.
 * @param {any} rec  a registry record, or anything else
 * @returns {{ address: string, halted: boolean|null, reference_kind: string|null, multiplier: number|null, multiplier_pending: number|null, multiplier_pending_none: boolean }|null}
 */
export function currentOf (rec) {
  if (!rec || typeof rec !== 'object' || typeof rec.address !== 'string') return null
  const ref = rec.reference && typeof rec.reference === 'object' ? rec.reference : null
  // multiplier_pending_none: the record said "none pending" in the issuer's own words (registries.mjs: Robinhood's
  // empty string). Anything else, a missing field included, is not that word; kept out of the answer.
  return { address: rec.address.toLowerCase(), halted: ref ? ref.halted ?? null : null, reference_kind: ref ? ref.kind ?? null : null, multiplier: rec.multiplier ?? null, multiplier_pending: rec.multiplier_pending ?? null, multiplier_pending_none: rec.multiplier_pending_none === true }
}
/**
 * Halted, from both sources: the list now (`current`) and the last reading (the passport). Either one saying halted is
 * a deny. Otherwise the list now decides: false holds; a field it lacks is unknown, except Coinbase's NAV, which has
 * no halt field at all (not_reported). No record now is unknown: the reading alone is not taken as the list's word.
 */
function haltRule (passport, current) {
  if (!passport) return r('trading_not_halted', null, { reason: 'passport_unavailable' })
  const ref = passport.reference || null
  const cur = current || null
  const ev = { reference_kind: ref ? ref.kind ?? null : null, updated_at: ref ? ref.updated_at ?? null : null, halted_in_reading: ref ? ref.halted ?? null : null, halted_in_list_now: cur ? cur.halted ?? null : null }
  if ((ref && ref.halted === true) || (cur && cur.halted === true)) return r('trading_not_halted', false, { value: true, evidence: ev, reason: 'halted' })
  if (!cur) return r('trading_not_halted', null, { evidence: ev, reason: 'issuer_record_unavailable' })
  if (!ref) return r('trading_not_halted', null, { evidence: ev, reason: 'no_reference' })
  if (cur.halted === false) return r('trading_not_halted', true, { value: false, evidence: ev })
  // Coinbase's list carries a NAV and no halt field at all (evm/core/stocks/registries.mjs: halted null on every
  // record): there is nothing the issuer reports, so the rule reads what it can. A Robinhood quote without its halt
  // field is a missing read, and stays unknown.
  if (cur.halted == null && cur.reference_kind === 'nav_total_return' && ref.kind === 'nav_total_return') return r('trading_not_halted', true, { value: 'not_reported', basis: 'not_reported', evidence: { ...ev, note: 'the issuer publishes no halt field for this reference; a halt is not reported' } })
  return r('trading_not_halted', null, { evidence: ev, reason: 'no_reference' })
}
function premiumRule (sim, limit) {
  const p = sim.premium || null, c = sim.premium_check || null
  const ev = p ? { reference_usd: p.reference_usd ?? null, reference_kind: p.reference_kind ?? null, reference_age_s: p.reference_age_s ?? null, effective_price_usd: sim.quote ? sim.quote.effective_price_usd ?? null : null, quoted_at: sim.quote ? sim.quote.quoted_at ?? null : null, measured: 'both ways: a discount past the limit is outside it too' } : null
  const value = p ? p.effective_premium ?? null : null
  if (!c) return r('max_premium', null, { value, limit, evidence: ev, reason: 'no_premium' })
  // simulate_buy compared with a limit of its own; it must be the one this answer states.
  if (c.limit !== limit) return r('max_premium', null, { value, limit, evidence: ev, reason: 'no_premium' })
  if (c.within === true) return r('max_premium', true, { value, limit, evidence: ev })
  // ⚠ A GAP AGAINST A FROZEN REFERENCE DENIES NOTHING ALONE (Spec C, owner 11.12): unknown, reference_frozen. A look-alike,
  //   a delisting or a pause still denies through its own rule at any hour.
  if (c.within === false && c.caution === REFERENCE_FROZEN) return r('max_premium', null, { value, limit, evidence: { ...ev, market: sim.market ?? null }, reason: REFERENCE_FROZEN })
  if (c.within === false && c.caution_refused === 'reference_frozen_gap_too_large') return r('max_premium', false, { value, limit, evidence: { ...ev, market: sim.market ?? null, caution_cap: c.caution_cap ?? null }, reason: 'reference_frozen_gap_too_large' })
  if (c.within === false) return r('max_premium', false, { value, limit, evidence: ev, reason: 'over_limit' })
  const why = c.within_refused === 'reference_held' ? 'reference_held' : c.within_refused === 'reference_age_unknown' ? 'reference_age_unknown' : c.within_refused === 'sequencer_not_up' ? 'sequencer_not_up' : 'no_premium'
  return r('max_premium', null, { value, limit, evidence: ev, reason: why })
}
/**
 * The reference's age against the limit. Past the DEFAULT limit the rule is unknown (`reference_held`), not failed
 * (owner, 03.12.2026): Coinbase refreshes its NAV at irregular times, often more than an hour apart in the US session
 * and all night, so a default that failed on age denied the tokens whose issuer publishes a price while a token with no
 * price at all was only unknown. An old price is missing evidence, not evidence against the token: the same word
 * max_premium already gives a held reference. A limit the caller set is the caller's own condition: past it, a deny.
 */
function referenceAgeRule (passport, limit, { callerSet = false } = {}) {
  if (!passport) return r('max_reference_age', null, { limit, reason: 'passport_unavailable' })
  const ref = passport.reference
  if (!ref || !(ref.price_usd > 0)) return r('max_reference_age', null, { limit, reason: 'no_reference' })
  const ev = { reference_kind: ref.kind ?? null, updated_at: ref.updated_at ?? null, market_session: passport.market_now ? passport.market_now.session ?? null : null }
  if (!Number.isFinite(ref.age_s) || ref.age_s < 0) return r('max_reference_age', null, { limit, evidence: ev, reason: 'reference_age_unknown' })
  if (ref.age_s <= limit) return r('max_reference_age', true, { value: ref.age_s, limit, evidence: ev })
  return callerSet ? r('max_reference_age', false, { value: ref.age_s, limit, evidence: ev, reason: 'over_limit' })
    : r('max_reference_age', null, { value: ref.age_s, limit, evidence: ev, reason: 'reference_held' })
}
function liquidityRule (passport, limit) {
  if (!passport) return r('min_liquidity', null, { limit, reason: 'passport_unavailable' })
  const latest = passport.latest
  if (!latest) return r('min_liquidity', null, { limit, reason: 'no_reading' })
  const liq = latest.liquidity || null
  const ev = { observed_at: latest.observed_at ?? null, age_s: latest.age_s ?? null, deepest_pool: isAddr(latest.dex_pool) ? latest.dex_pool : null, basis: liq ? liq.basis ?? null : null }
  // A depth read longer ago than the recorder's two runs is history: it neither passes nor fails the rule.
  // A negative age is a clock we cannot read, not a fresh reading.
  if (!Number.isFinite(latest.age_s) || latest.age_s < 0 || latest.age_s > READING_STALE_S) return r('min_liquidity', null, { limit, evidence: ev, reason: 'reading_stale' })
  const depth = liq && typeof liq.deepest_pool_usd === 'number' && Number.isFinite(liq.deepest_pool_usd) ? liq.deepest_pool_usd : null
  // No depth is "no pool" only when the pools were read: the source answered (pools.seen a number, 0 included). A read
  // that failed (pools.seen null: the aggregator down and the chain read failed) says nothing about the pools.
  const seen = latest.pools && typeof latest.pools === 'object' ? latest.pools.seen : null
  if (depth == null && !(typeof seen === 'number' && Number.isFinite(seen) && seen >= 0)) return r('min_liquidity', null, { limit, evidence: ev, reason: 'no_reading' })
  if (depth == null) return r('min_liquidity', false, { value: null, limit, evidence: ev, reason: 'no_pool' })
  return depth >= limit ? r('min_liquidity', true, { value: depth, limit, evidence: ev }) : r('min_liquidity', false, { value: depth, limit, evidence: ev, reason: 'under_limit' })
}
/**
 * Whether the tokens just quoted can be sold back: the check that finds a pool that cannot be left. Read from the
 * quote's own line where simulate_buy judged it (Base: sell_back_share), otherwise from the sell-back block against
 * the input (an older answer, or one built without a selection). Not read is null, never held (no evidence, no allow).
 */
export function exitOf (sim) {
  const sb = sim.sell_back || null
  const min = FIT_RULE.min_sell_back_share
  const ev = { result: sb ? sb.result ?? null : null, reason: sb ? sb.reason ?? null : null, share: null, min_share: min }
  if (!sb || (sb.result !== 'ok' && sb.result !== 'no_route')) return { ok: null, evidence: ev }
  // The sell-back is the best exit for the quote's own tokens (stocks-simulate: sells[primary], bestExit, 09.12): its
  // venue may be the other one, and `tokens_of` names whose tokens it sells. One for another line's tokens says nothing
  // here; an answer without `tokens_of` (older) is held to its own venue, as before.
  const qs = sim.quote ? sim.quote.source ?? null : null
  const of = Object.hasOwn(sb, 'tokens_of') ? sb.tokens_of : sb.source
  if (of != null && qs != null && of !== qs) return { ok: null, evidence: ev }
  if (sb.source != null) ev.venue = sb.source
  if (sb.result === 'no_route') return { ok: false, evidence: { ...ev, share: 0 } }
  const q = sim.quote || {}
  const usdIn = sim.amount_in ? sim.amount_in.usd : null
  const share = Number.isFinite(q.sell_back_share) ? q.sell_back_share
    : Number.isFinite(sb.usd_back) && Number.isFinite(usdIn) && usdIn > 0 ? sb.usd_back / usdIn : null
  if (share == null || share < 0) return { ok: null, evidence: ev }
  return { ok: share >= min, evidence: { ...ev, share } }
}
/**
 * A no_route for the primary line is a fact about the market only where every line that could have priced the size was
 * read and found none: on Base the other source too (no route, or the issuer refuses its venue). A line not read (down,
 * busy, our own per-client share, an answer for another amount, a venue not checked) leaves it open: the token may
 * trade where only that line reaches.
 */
function noRouteIsFact (sim, chain) {
  const q = sim.quote || {}
  const v = sim.venues || {}
  return linesAsked(sim, chain).filter((src) => src !== q.source).every((src) => v[src] && (v[src].result === 'no_route' || QUOTE_FAILS.includes(v[src].reason)))
}
/**
 * The lines an answer asked, beside its primary: on Base Aerodrome's and KyberSwap's always, and on either chain every
 * other source the answer carries a line of (Uniswap's since 10.12). On Robinhood Chain with KyberSwap alone, none.
 */
function linesAsked (sim, chain) {
  const v = sim.venues || {}
  const always = chain === 'base' ? ['aerodrome', 'kyberswap'] : []
  return [...new Set([...always, ...LINE_SOURCES.filter((src) => v[src] && v[src].result !== undefined)])]
}
/**
 * No fit quote is a fact about the market only where every line was read: each one quoted and found unfit, found no
 * route, or was refused by the issuer. On Base a line not read (down, busy, our own per-client share, an answer for
 * another amount, a venue not checked) may be the fit one: the answer is unknown, never a deny.
 */
function noFitIsFact (sim, chain) {
  const v = sim.venues || {}
  const asked = linesAsked(sim, chain)
  // Robinhood Chain with one line: its unfit quote is the fact, as before.
  if (!asked.length) return true
  return asked.every((src) => v[src] && ((v[src].result === 'ok' && v[src].fit === false) || v[src].result === 'no_route' || QUOTE_FAILS.includes(v[src].reason)))
}
/** The quote's age when this answer is made, in seconds; null when its time cannot be read. */
const quoteAgeOf = (q, now) => {
  const t = q && typeof q.quoted_at === 'string' ? Date.parse(q.quoted_at) : NaN
  return Number.isFinite(t) && Number.isFinite(now) ? (now - t) / 1000 : null
}
function simulatedRule (sim, { wallet, requireDryRun, chain, now }) {
  const q = sim.quote || null
  const s = sim.simulation || null
  const qev = q ? { quote: { result: q.result, reason: q.reason ?? null, source: q.source ?? null, quoted_at: q.quoted_at ?? null, block: q.block ?? null, tokens_out: q.tokens_out ?? null, min_received: q.min_received ?? null, fit: q.fit ?? null, unfit: q.unfit ?? null } } : { quote: null }
  const sl = s && s.sell_leg && typeof s.sell_leg === 'object' ? s.sell_leg : null
  // The sell leg beside the buy's dry run, when there was one (simulate_buy since 09.12): its result and why, said as it is.
  const sev = s ? { dry_run: { result: s.result, reason: s.reason ?? null, head_block: s.head_block ?? null, revert_kind: s.revert ? s.revert.kind ?? null : null, simulated_with: s.simulated_with ?? null, ...(sl ? { sell_leg: { result: sl.result ?? null, reason: sl.reason ?? null, venue: sl.venue ?? null, sell_reverted: sl.sell_reverted ?? null, round_trip_cost: Number.isFinite(sl.round_trip_cost) ? sl.round_trip_cost : null, ...(sl.shortfall ? { shortfall: sl.shortfall } : {}) } } : {}) } } : { dry_run: null }
  const exit = exitOf(sim)
  const ev = { ...qev, ...sev, sell_back: exit.evidence, outcome: sim.outcome ?? null }
  const fitWords = `a fit quote whose sell-back returns at least ${FIT_RULE.min_sell_back_share * 100}% of the input`
  const limit = requireDryRun ? `${fitWords} and a dry run that would succeed` : wallet ? `${fitWords} and, with the wallet given, a dry run that would succeed` : fitWords
  if (!q) return r('simulated_buy', null, { limit, evidence: ev, reason: 'quote_unavailable' })
  if (q.result === 'no_route') {
    if (noRouteIsFact(sim, chain)) return r('simulated_buy', false, { value: 'no_route', limit, evidence: ev, reason: 'no_route' })
    return r('simulated_buy', null, { value: 'no_route', limit, evidence: ev, reason: 'quote_unavailable' })
  }
  if (q.result !== 'ok' || sim.outcome !== 'quoted') {
    if (q.reason === 'no_fit_quote' && !noFitIsFact(sim, chain)) return r('simulated_buy', null, { value: q.reason, limit, evidence: ev, reason: 'quote_unavailable' })
    if (QUOTE_FAILS.includes(q.reason)) return r('simulated_buy', false, { value: q.reason, limit, evidence: ev, reason: q.reason })
    return r('simulated_buy', null, { value: q.reason ?? null, limit, evidence: ev, reason: 'quote_unavailable' })
  }
  // A dry run that would revert is a fact about this buy, whatever the sell-back or the quote's age: it is told first.
  if (s && s.result === 'would_revert') return r('simulated_buy', false, { value: 'would_revert', limit, evidence: ev, reason: s.reason === 'wallet_not_allowed_by_issuer' ? 'wallet_not_allowed_by_issuer' : 'would_revert' })
  // So is a buy that would go through while the sale of what it left reverts, the trap this rule is for: told before the
  // sell-back's reading too, so a slow or unread exit never turns that fact into a hold (#460's honeypot, with a wallet).
  if (s && s.result === 'would_succeed' && sl && sl.result === 'would_revert') {
    const why = sl.reason === 'sell_tax_suspected' ? 'sell_tax_suspected' : 'sell_reverted'
    return r('simulated_buy', false, { value: why, limit, evidence: ev, reason: why })
  }
  // A quote past its validity when this answer is made (a cached one, then a slow dry run) is no longer this size's
  // price: nothing else of it holds, and nothing else of it fails.
  const age = quoteAgeOf(q, now)
  if (age == null || age < 0 || age > QUOTE_TTL_S) return r('simulated_buy', null, { value: 'quoted', limit, evidence: { ...ev, quote_age_s: age == null ? null : Math.round(age), quote_ttl_s: QUOTE_TTL_S }, reason: 'quote_expired' })
  // A quote is fit only with its sell-back read (owner, 05.12): simulate_buy's fit takes an unread sell-back as no
  // objection (on Robinhood Chain too, since 05.12, where it judges the one line). Before the dry run: a buy that would
  // go through into a pool that cannot be left is not a buy this rule holds.
  if (exit.ok === false) return r('simulated_buy', false, { value: 'sell_back_low', limit, evidence: ev, reason: 'sell_back_low' })
  if (exit.ok !== true) return r('simulated_buy', null, { value: 'quoted', limit, evidence: ev, reason: 'sell_back_unread' })
  if (s) {
    // A sell leg that could not be simulated is no fact about the token either way: the evidence carries it as unknown,
    // never as a pass, and it never makes an exit measured (exit_measured, #460).
    // A sale that was not run, or could not be read, is not a pass: the rule is unknown, so the decision is never ALLOW,
    // strict or not (outside review of #467, 10.12: the check vanished exactly when a source was unreadable, or when
    // the dry run came with no sell leg at all). Only a sale that went through lets the buy's own success pass.
    if (s.result === 'would_succeed' && (!sl || sl.result !== 'would_succeed')) {
      const notRun = !sl || sl.result == null || sl.result === 'not_run'
      return r('simulated_buy', null, { value: sl ? sl.result ?? null : null, limit, evidence: ev, reason: notRun ? 'sell_leg_not_run' : 'sell_leg_unknown' })
    }
    if (s.result === 'would_succeed') return r('simulated_buy', true, { value: 'would_succeed', limit, evidence: ev })
    if (s.result === 'would_revert') return r('simulated_buy', false, { value: 'would_revert', limit, evidence: ev, reason: s.reason === 'wallet_not_allowed_by_issuer' ? 'wallet_not_allowed_by_issuer' : 'would_revert' })
    return r('simulated_buy', null, { value: s.result ?? null, limit, evidence: ev, reason: 'dry_run_unknown' })
  }
  // A wallet given and no dry run in the answer: the buy and the sale were never run for it, so the rule is unknown,
  // never a pass (outside review of #467, third pass). Only without a wallet may a fit quote stand alone.
  if (wallet) return r('simulated_buy', null, { value: 'quoted', limit, evidence: ev, reason: 'dry_run_missing' })
  if (requireDryRun) return r('simulated_buy', null, { value: 'quoted', limit, evidence: ev, reason: 'no_wallet' })
  // No wallet, so no dry run: held on the quote alone, and said so (basis quote_only), never folded into "checked".
  return r('simulated_buy', true, { value: 'quoted', limit, evidence: ev, basis: 'quote_only' })
}
/** What the impact was measured against, said in the evidence: a pool mid (slot0) read with the quote. */
export const IMPACT_AGAINST = Object.freeze({ own_pool_mid: 'the quoted pool\'s own mid (slot0), read at the quote\'s block', single_pool_mid: 'the mid of the one pool the whole route goes through (slot0), read with the quote', aerodrome_pool_mid: 'the mid (slot0) of the Aerodrome pool quoted in the same answer, read at its quote\'s block and within 2% of the issuer\'s current reference; the route itself is not that one pool', single_pool_mid_at_head: 'the mid of the one pool the whole route goes through (slot0), mid read at head, quote block unknown: read at our own head, within 15 s of the quote; the quote\'s own pool state age is unknown, so it holds only with this wallet\'s dry run behind it', route_mid: 'the mid of the whole route across pools: every leg\'s pool mid (slot0) at the quote\'s block, each pool confirmed by a known factory, every pool that trades the stock tracked by pool life', route_mid_at_head: 'the mid of the whole route across pools, mid read at head, quote block unknown: every leg\'s pool mid (slot0) at our own head within 15 s of the quote, each pool confirmed by a known factory, every pool that trades the stock tracked by pool life; the quote\'s own pool state age is unknown, so it holds only with this wallet\'s dry run behind it' })
/** The bases of a mid read at our own head, the quote naming no block. */
export const AT_HEAD_BASES = Object.freeze(['single_pool_mid_at_head', 'route_mid_at_head'])
/**
 * Under this impact (a price this far under a mid read at our head), the quote is read as priced on a stale pool state,
 * never as a trade with no impact: a buy cannot pay less than the pool's own mid unless the two are of other moments.
 */
export const AT_HEAD_STALE_BELOW = -0.001
/**
 * Blocks a mid read at our head and the dry run behind it may lie apart, per chain: about two of the chain's blocks.
 * Robinhood Chain (an Arbitrum Orbit chain) makes blocks well under a second apart, and simulate_buy pins the dry run
 * to the mid's own block, so in the normal case they are the same block and the bound only meets a lost pin.
 */
export const MID_DRY_RUN_MAX_BLOCKS = Object.freeze({ robinhood: 2, base: 2 })
const maxBlocksApartOf = (sim) => MID_DRY_RUN_MAX_BLOCKS[sim && sim.chain] ?? 2
const DEC = /^\d{1,78}$/
// A mid's output for the whole input is a product of squared sqrt prices and 2^192 terms: often far past 78 digits.
const BIG = /^\d{1,400}$/
/**
 * The impact of what the dry run delivers, against the same mid the quoted impact was measured on, minus one. Exactly
 * from the mid's own output (premium.price_impact_mid_out, { num, den } base units) over the credit when the answer
 * names it; else from the quoted impact, the mid's output being (1 + quoted impact) x the quoted output. Null when the
 * dry run names no credit, or neither the mid's output nor the quote's.
 */
export function creditImpactOf (quotedImpact, q, s, midOut = null) {
  const c = s && s.transfers ? s.transfers.token_credit_base_units : null
  if (typeof c !== 'string' || !DEC.test(c)) return null
  const credit = BigInt(c)
  if (!(credit > 0n)) return null
  const SCALE = 10n ** 18n
  let x = null
  if (midOut && typeof midOut.num === 'string' && typeof midOut.den === 'string' && BIG.test(midOut.num) && BIG.test(midOut.den) && BigInt(midOut.den) > 0n) {
    x = Number((BigInt(midOut.num) * SCALE) / (BigInt(midOut.den) * credit)) / 1e18 - 1
  } else {
    const o = q ? q.tokens_out_base_units : null
    if (typeof o !== 'string' || !DEC.test(o) || !(BigInt(o) > 0n) || !Number.isFinite(quotedImpact)) return null
    x = (1 + quotedImpact) * (Number((BigInt(o) * SCALE) / credit) / 1e18) - 1
  }
  return Number.isFinite(x) ? Math.round(x * 1e12) / 1e12 : null
}
function impactRule (sim, limit) {
  const p = sim.premium || null
  const q = sim.quote || null
  const basis = p && PRICE_IMPACT_BASES.includes(p.price_impact_basis) ? p.price_impact_basis : null
  const ev = p ? { against: basis ? IMPACT_AGAINST[basis] : null, impact_basis: basis, quoted_at: q ? q.quoted_at ?? null : null, effective_price_usd: q ? q.effective_price_usd ?? null : null } : null
  if (!p || !q || q.result !== 'ok') return r('max_price_impact', null, { limit, evidence: ev, reason: 'quote_unavailable' })
  if (p.price_impact == null && p.price_impact_refused === 'no_quote') return r('max_price_impact', null, { limit, evidence: ev, reason: 'quote_unavailable' })
  // Never the recorder's mid: minutes old, the market's move since it was read would be counted as the trade's impact.
  // A number is taken only with a basis that says it was measured against a mid read with the quote: an answer without
  // one (an older simulate_buy, which measured against the recorder's mid) decides nothing.
  if (!basis || !Number.isFinite(p.price_impact)) return r('max_price_impact', null, { limit, evidence: ev, reason: 'no_mid_at_quote' })
  // ⚠ A MID READ AT OUR HEAD (22.12 review): its 15 s bound is between our head and the moment the quote was received,
  //   never the age of the pool state the aggregator priced on. A stale snapshot's output against a fresh mid can show
  //   a small or negative impact. So a price clearly under the mid is stale, never zero; and one within the limit holds
  //   only with this wallet's dry run succeeding behind it (the swap at its minimum out, against the chain now).
  //   Without one it is unknown. One over the limit still fails: a deny is never made by waiting.
  // ⚠ AND JUDGED ON WHAT THE DRY RUN DELIVERS (22.12 review): a dry run that would succeed proves only a credit of at
  //   least the quoted output less the slippage, so the impact the buyer gets can be the quoted one plus the slippage.
  //   The impact is measured again on the dry run's own credit (simulation.transfers.token_credit_base_units) against
  //   the same head mid, and the limit judged on that; with no credit to read, the quoted impact plus the whole slippage
  //   must fit the limit, or it is unknown.
  // ⚠ AND OF ONE MOMENT (22.12 review): the credit is of the dry run's block, the mid of the block it was read at. Should
  //   the pool's price fall between the two, the credit rises and the impact measured on it understates. simulate_buy
  //   pins the dry run to the mid's block; when it could not (the node lost that block), the two may be at most
  //   MID_DRY_RUN_MAX_BLOCKS apart, else it is unknown (mid_dry_run_apart). Either block unnamed is apart.
  if (AT_HEAD_BASES.includes(basis)) {
    if (p.price_impact < AT_HEAD_STALE_BELOW) return r('max_price_impact', null, { value: p.price_impact, limit, evidence: ev, reason: 'mid_at_head_stale' })
    if (p.price_impact > limit) return r('max_price_impact', false, { value: p.price_impact, limit, evidence: ev, reason: 'over_limit' })
    const s = sim.simulation || null
    if (!(s && s.result === 'would_succeed')) return r('max_price_impact', null, { value: p.price_impact, limit, evidence: ev, reason: 'mid_at_head_unbacked' })
    const midBlock = Number.isSafeInteger(p.price_impact_mid_block) ? p.price_impact_mid_block : null
    const dryBlock = s && Number.isSafeInteger(s.head_block) ? s.head_block : null
    const credited = creditImpactOf(p.price_impact, q, s, p.price_impact_mid_out)
    const ev2 = { ...ev, quoted_impact: p.price_impact, mid_block: midBlock, dry_run: { head_block: dryBlock }, judged_on: credited == null ? 'quoted_impact_plus_slippage' : 'dry_run_credit' }
    // The dry run on the mid's own pinned block, by hash (block_basis quote_block); a fallback to a fresh head at the
    // same height after a reorg is not that block, so it is apart too.
    const apart = midBlock == null || dryBlock == null || s.block_basis !== 'quote_block' || Math.abs(dryBlock - midBlock) > maxBlocksApartOf(sim)
    if (apart) return r('max_price_impact', null, { value: p.price_impact, limit, evidence: ev2, reason: 'mid_dry_run_apart' })
    if (credited == null) {
      const slip = Number.isInteger(q.slippage_bps) ? q.slippage_bps / 10_000 : null
      const judged = slip == null ? null : Math.round((p.price_impact + slip) * 1e12) / 1e12
      if (judged == null || judged > limit) return r('max_price_impact', null, { value: judged ?? p.price_impact, limit, evidence: ev2, reason: 'mid_at_head_unbacked' })
      return r('max_price_impact', true, { value: judged, limit, evidence: ev2 })
    }
    if (credited < AT_HEAD_STALE_BELOW) return r('max_price_impact', null, { value: credited, limit, evidence: ev2, reason: 'mid_at_head_stale' })
    return credited <= limit ? r('max_price_impact', true, { value: credited, limit, evidence: ev2 }) : r('max_price_impact', false, { value: credited, limit, evidence: ev2, reason: 'over_limit' })
  }
  // One way: a price below the mid is no impact against the buyer.
  return p.price_impact <= limit ? r('max_price_impact', true, { value: p.price_impact, limit, evidence: ev }) : r('max_price_impact', false, { value: p.price_impact, limit, evidence: ev, reason: 'over_limit' })
}
/**
 * Robinhood Chain: no B20 rules, so nothing says in advance who the token lets receive it. What is read: the token's own
 * paused() for this answer (context.token_pause), and, with a wallet, the dry run of this wallet's own buy, which meets
 * whatever rule the token enforces. Paused is a deny; a pause not read is unknown; not paused holds only with that dry
 * run succeeding. Without one it is unknown (buyer_unknown): "not paused" is not "this buyer may receive it".
 */
function robinhoodTransfersRule (sim, { wallet }) {
  const tp = sim.context ? sim.context.token_pause ?? null : null
  const s = sim.simulation || null
  const ev = { token_pause: tp ? { paused: tp.paused ?? null, block: tp.block ?? null, checked_at: tp.checked_at ?? null, source: tp.source ?? null, reason: tp.reason ?? null } : null, dry_run: s ? s.result ?? null : null, note: 'no B20 transfer policy on this chain: the token\'s own paused(), and the dry run of this wallet\'s buy' }
  if (sim.verdict && sim.verdict.reason === 'transfers_paused') return r('transfers_allow_buyer', false, { value: 'paused', evidence: ev, reason: 'transfers_paused' })
  if (!tp || (tp.paused !== true && tp.paused !== false)) return r('transfers_allow_buyer', null, { value: null, evidence: ev, reason: 'transfers_unread' })
  if (tp.paused === true) return r('transfers_allow_buyer', false, { value: 'paused', evidence: ev, reason: 'transfers_paused' })
  if (wallet && s && s.result === 'would_succeed') return r('transfers_allow_buyer', true, { value: 'not_paused_dry_run_succeeded', evidence: ev })
  return r('transfers_allow_buyer', null, { value: 'not_paused', evidence: ev, reason: 'buyer_unknown' })
}
function transfersRule (sim, { chain, wallet }) {
  if (chain !== 'base') return robinhoodTransfersRule(sim, { wallet })
  const t = sim.context ? sim.context.transfers : null
  const pol = sim.simulation ? sim.simulation.issuer_policy ?? null : null
  const ev = { transfers: t ? { state: t.state, reason: t.reason ?? null, checked_at: t.checked_at ?? null, age_s: t.age_s ?? null, block: t.block ?? null } : null, wallet_policy: pol ? { receive: pol.receive ?? null, send: pol.send ?? null, head_block: pol.head_block ?? null } : null }
  if (sim.verdict && sim.verdict.reason === 'transfers_paused') return r('transfers_allow_buyer', false, { value: 'paused', evidence: ev, reason: 'transfers_paused' })
  if (pol && pol.receive === false) return r('transfers_allow_buyer', false, { value: 'wallet_refused', evidence: ev, reason: 'wallet_not_allowed_by_issuer' })
  // The sender policy refuses the wallet (read at the pinned head, current): the tokens bought could never be sold or
  // moved from it. A fact the chain gave, as the receiver's is.
  if (pol && pol.send === false) return r('transfers_allow_buyer', false, { value: 'wallet_send_refused', evidence: ev, reason: 'wallet_not_allowed_by_issuer' })
  if (!t || t.state === 'unknown') return r('transfers_allow_buyer', null, { value: t ? 'unknown' : null, evidence: ev, reason: 'transfers_unread' })
  if (t.state === 'paused') return r('transfers_allow_buyer', false, { value: 'paused', evidence: ev, reason: 'transfers_paused' })
  if (t.state === 'open') return r('transfers_allow_buyer', true, { value: 'open', evidence: ev })
  // Restricted: the rules name who may receive. With the buyer's own read saying yes, it is allowed; otherwise unknown.
  if (wallet && pol && pol.receive === true) return r('transfers_allow_buyer', true, { value: 'restricted_wallet_allowed', evidence: ev })
  return r('transfers_allow_buyer', null, { value: 'restricted', evidence: ev, reason: 'buyer_unknown' })
}
/** Pending, from both sources: the list now (`current`) and the last reading. Either one pending is a deny. */
function multiplierRule (passport, chain, current) {
  if (!passport) return r('multiplier_not_pending', null, { reason: 'passport_unavailable' })
  const iss = passport.issuer
  if (!iss) return r('multiplier_not_pending', null, { reason: 'passport_unavailable' })
  const cur = current || null
  const ev = { multiplier: iss.multiplier ?? null, multiplier_pending: iss.multiplier_pending ?? null, multiplier_pending_at: iss.multiplier_pending_at ?? null,
    multiplier_in_list_now: cur ? cur.multiplier ?? null : null, multiplier_pending_in_list_now: cur ? cur.multiplier_pending ?? null : null,
    // What Coinbase has announced (evm/core/stocks/corporate-actions.mjs): shown beside the rule, read by no line below.
    ...(chain === 'base' && passport.corporate_actions ? { corporate_actions: announcedEvidence(passport.corporate_actions) } : {}) }
  const pendingOf = (m, p) => p != null && p !== m
  const nowPending = cur ? pendingOf(cur.multiplier, cur.multiplier_pending) : false
  if (nowPending || pendingOf(iss.multiplier, iss.multiplier_pending)) return r('multiplier_not_pending', false, { value: nowPending ? cur.multiplier_pending : iss.multiplier_pending, evidence: ev, reason: 'pending' })
  if (!cur) return r('multiplier_not_pending', null, { evidence: ev, reason: 'issuer_record_unavailable' })
  // No multiplier at all (a list that carries none): no pending one is no evidence that none is coming.
  if (cur.multiplier == null || iss.multiplier == null) return r('multiplier_not_pending', null, { evidence: ev, reason: 'no_source' })
  // Coinbase's token list carries the multiplier but no pending one (evm/core/stocks/registries.mjs): held, and named.
  // An announced dividend or split does not change this (it names no new multiplier): evidence only.
  if (chain === 'base') return r('multiplier_not_pending', true, { value: 'not_reported', basis: 'not_reported', evidence: { ...ev, note: 'the issuer\'s token list publishes no pending multiplier; an announced dividend or split, when there is one, is in corporate_actions and does not decide this rule' } })
  // Robinhood's list says "none pending" with an empty pendingMultiplier. A record without that word (the field missing,
  // null, a junk value num() drops) is no evidence that none is coming: unknown, failing closed.
  if (cur.multiplier_pending == null && cur.multiplier_pending_none !== true) return r('multiplier_not_pending', null, { evidence: ev, reason: 'no_source' })
  return r('multiplier_not_pending', true, { value: null, evidence: ev })
}
/**
 * The pools a quote's route goes through, by address: the one pool of a single-pool route; every pool of an aggregator
 * route (`pool_ids`, quote-kyberswap.mjs). [] when there is no quote to buy at. null when the quote was read but its
 * route does not name every pool (an older answer, a hop with no readable pool): then a pool goes unchecked.
 */
export function routePoolsOf (q) {
  if (!q || q.result !== 'ok') return []
  const route = q.route
  if (!route || typeof route !== 'object') return null
  // A single-pool route is one hop through one pool; one that says otherwise is not taken at its word.
  if (route.kind === 'single_pool') {
    if (route.hops > 1) return null
    // A Uniswap v4 pool has no address of its own: the quoter names it by its 32-byte pool id alone (quote-uniswap.mjs).
    if (route.pool == null && Array.isArray(route.pool_ids) && route.pool_ids.length === 1 && POOL_ID_V4.test(String(route.pool_ids[0]))) return [route.pool_ids[0].toLowerCase()]
    return ADDRESS.test(String(route.pool || '')) && route.pool_ids == null ? [low(route.pool)] : null
  }
  if (route.kind === 'aggregator' && Array.isArray(route.pool_ids) && route.pool_ids.length && route.pool_ids.every((x) => typeof x === 'string' && POOL_ID.test(x))) return [...new Set(route.pool_ids.map((x) => x.toLowerCase()))]
  return null
}
/**
 * The pools of a quote's route that trade the stock itself: the one pool of a single-pool route; an aggregator route's
 * `stock_pool_ids` (the swaps that take the token in or hand it out, quote-kyberswap.mjs) when every one of them is a
 * pool of the route; otherwise every pool of the route, as before, so nothing is judged as a hop that may not be one.
 */
export function stockPoolsOf (q, quoted) {
  if (!quoted) return null
  const s = q && q.route && q.route.kind === 'aggregator' ? q.route.stock_pool_ids : undefined
  if (!Array.isArray(s) || !s.length || !s.every((x) => typeof x === 'string' && quoted.includes(x.toLowerCase()))) return quoted
  return [...new Set(s.map((x) => x.toLowerCase()))]
}
/**
 * The share of the amount that goes through at least one of `unchecked` (outside review of #545, 15.12): the sum of the
 * shares of an aggregator route's splits (route.split_shares, quote-kyberswap.mjs) that touch one, rounded to 4 places.
 * Data for the answer, never a rule: null when the route says no shares, or shares that do not describe it (a split's
 * pool outside the route, a share outside 0..1, shares that do not add up to the whole).
 */
export function uncheckedShareOf (q, quoted, unchecked) {
  const s = q && q.route && q.route.kind === 'aggregator' ? q.route.split_shares : undefined
  if (!Array.isArray(s) || !s.length || !Array.isArray(quoted) || !Array.isArray(unchecked)) return null
  let total = 0, through = 0
  for (const x of s) {
    if (!x || !Array.isArray(x.pool_ids) || !x.pool_ids.length || typeof x.share !== 'number' || !Number.isFinite(x.share) || x.share < 0 || x.share > 1) return null
    const ids = x.pool_ids.map((p) => String(p).toLowerCase())
    if (!ids.every((p) => quoted.includes(p))) return null
    total += x.share
    if (ids.some((p) => unchecked.includes(p))) through += x.share
  }
  if (Math.abs(total - 1) > 0.001) return null
  return Math.round(Math.min(1, through) * 10000) / 10000
}
/** Why a tracked pool's silence is no evidence now, or null when it is: down, not alive, a stale reading, a fall held. */
function silenceProblem (e, now) {
  if (!e) return 'pool_not_tracked'
  if (POOL_DOWN_STATES.includes(e.state)) return 'pool_down'
  if (e.state !== 'alive') return 'pool_life_unavailable'
  const at = e.last_at ? Date.parse(e.last_at) : NaN
  const age = Number.isFinite(at) && Number.isFinite(now) ? Math.round((now - at) / 1000) : null
  if (age == null || age < 0 || age > READING_STALE_S) return 'pool_life_stale'
  if (e.pending === undefined) return 'pool_life_unavailable'
  if (e.pending) return 'pool_fall_pending'
  return null
}
function poolRule (sim, passport, now) {
  if (!passport) return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, reason: 'passport_unavailable' })
  const life = poolLifeOf(passport)
  if (!life.available) return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, reason: 'pool_life_unavailable' })
  // No quote, no route: the pools a buy would go through are not known, so the deepest alone holds nothing (the rule
  // reads the quote: sources.mjs; the source lock).
  if (!sim.quote || sim.quote.result !== 'ok') return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, reason: 'quote_unavailable' })
  const quoted = routePoolsOf(sim.quote)
  const deepest = passport.latest ? low(passport.latest.dex_pool) : null
  const pools = [...new Set([...(quoted || []), deepest].filter(Boolean))]
  const ev = { pools_checked: pools, route_pools_named: quoted != null, tracked_pool: life.tracked_pool, tracked_state: life.tracked_state, window_s: POOL_WINDOW_S }
  const fell = life.events.filter((e) => POOL_FALL_EVENTS.includes(e.event) && pools.includes(e.pool))
  if (fell.length) return r('pool_not_drained_24h', false, { value: fell.length, limit: POOL_WINDOW_S, evidence: { ...ev, events: fell }, reason: 'pool_fell' })
  // A quote whose route's pools cannot all be named: a pool of it goes unchecked, so nothing is held.
  if (quoted == null) return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, evidence: ev, reason: 'pool_not_tracked' })
  // Every tracked pool's life is served (pool_lives, owner 15.12, option 2): each pool of the route that trades the stock
  // and that pool life tracks is judged by its own life; hops between other tokens are named (other_pools), not judged.
  if (life.lives) {
    const stock = stockPoolsOf(sim.quote, quoted)
    const other = quoted.filter((x) => !stock.includes(x))
    const judged = stock.filter((x) => life.lives.has(x))
    const unchecked = stock.filter((x) => !life.lives.has(x))
    const ev2 = { ...ev, judged_pools: judged, other_pools: other }
    if (!judged.length) return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, evidence: { ...ev2, unchecked_pools: unchecked }, reason: 'pool_not_tracked' })
    for (const x of judged) {
      const why = silenceProblem(life.lives.get(x), now)
      if (why) return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, evidence: { ...ev2, pool: x, pending_fall: life.lives.get(x).pending || undefined }, reason: why })
    }
    // A stock pool of the route pool life does not track: held only on the deepest's silence, as before this was served
    // (deepest_pool_only), and only when the deepest is one of the pools judged; else nothing vouches for the route.
    if (unchecked.length) {
      if (!life.tracked_pool || !judged.includes(life.tracked_pool)) return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, evidence: { ...ev2, unchecked_pools: unchecked }, reason: 'pool_not_tracked' })
      return r('pool_not_drained_24h', true, { value: 0, limit: POOL_WINDOW_S, evidence: { ...ev2, events: [], unchecked_pools: unchecked, unchecked_share: uncheckedShareOf(sim.quote, quoted, unchecked) }, basis: 'deepest_pool_only' })
    }
    return r('pool_not_drained_24h', true, { value: 0, limit: POOL_WINDOW_S, evidence: { ...ev2, events: [] } })
  }
  // Silence is evidence only for a pool pool life tracks, and it serves one (the deepest). A route that does not go
  // through it has no silence to rest on: unknown. One that goes through it and others holds on its silence alone, with
  // the others named unchecked (basis deepest_pool_only, owner 15.12); a fall on any of them already failed above.
  if (!quoted.length || !life.tracked_pool || !quoted.includes(life.tracked_pool)) return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, evidence: ev, reason: 'pool_not_tracked' })
  // No event in the window, but the pool is already down (it fell before the window): silence proves nothing.
  if (POOL_DOWN_STATES.includes(life.tracked_state)) return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, evidence: ev, reason: 'pool_down' })
  if (life.tracked_state !== 'alive') return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, evidence: ev, reason: 'pool_life_unavailable' })
  // Silence is evidence only while pool life is read: its last reading of the pool at most READING_STALE_S old (the
  // fold stopped, or the site kept an old copy, and a fall since would go unseen).
  const lastAt = life.tracked_last_at ? Date.parse(life.tracked_last_at) : NaN
  const lifeAge = Number.isFinite(lastAt) && Number.isFinite(now) ? Math.round((now - lastAt) / 1000) : null
  if (lifeAge == null || lifeAge < 0 || lifeAge > READING_STALE_S) return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, evidence: { ...ev, tracked_last_at: life.tracked_last_at, tracked_age_s: lifeAge }, reason: 'pool_life_stale' })
  // A drop or a drain is written only once it has held for hours (pool-life.mjs HOLD_MS): until then there is no event,
  // and silence would pass a pool that is falling right now. A fall being held is not an all-clear.
  if (life.tracked_pending === undefined) return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, evidence: ev, reason: 'pool_life_unavailable' })
  if (life.tracked_pending) return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, evidence: { ...ev, pending_fall: life.tracked_pending }, reason: 'pool_fall_pending' })
  const unchecked = quoted.filter((x) => x !== life.tracked_pool)
  if (unchecked.length) return r('pool_not_drained_24h', true, { value: 0, limit: POOL_WINDOW_S, evidence: { ...ev, events: [], unchecked_pools: unchecked, unchecked_share: uncheckedShareOf(sim.quote, quoted, unchecked) }, basis: 'deepest_pool_only' })
  return r('pool_not_drained_24h', true, { value: 0, limit: POOL_WINDOW_S, evidence: { ...ev, events: [] } })
}

/** A rule that was not reached: simulate_buy stopped before it (a refused token is never quoted). */
const notReached = (rule, limit = null) => r(rule, null, { limit, reason: 'not_reached' })

/**
 * The rules over simulate_buy's answer and the passport, in RULES order, each with `enforced` from the policy.
 * @param {object} o
 * @param {object} o.input     parseInput's input
 * @param {object} o.sim       simulate_buy's 200 answer for simulateArgsOf(input)
 * @param {object|null} o.passport the token's passport from the same issuer list (null when it could not be had)
 */
/**
 * Whether simulate_buy's answer is the answer to this question: the same chain, the same address, the same amount, the
 * same slippage and, with a wallet, the same wallet. An answer to another question is used for nothing.
 */
export function answerBound (input, sim) {
  if (!sim || typeof sim !== 'object' || sim.chain !== input.chain) return false
  const v = sim.verdict || {}
  if (v.address != null && v.address !== input.token) return false
  if (!sim.amount_in || sim.amount_in.usd !== input.usd) return false
  if (sim.quote && sim.quote.slippage_bps != null && sim.quote.slippage_bps !== input.slippageBps) return false
  if (input.wallet && sim.simulation && sim.simulation.wallet != null && sim.simulation.wallet !== input.wallet) return false
  return true
}
export function rulesOf ({ input, sim, passport, current = null, now = NaN }) {
  const P = input.policy
  if (!answerBound(input, sim)) {
    return RULES.map((d) => (enforcedOf(d.rule, P) ? r(d.rule, null, { reason: 'answer_mismatch' }) : r(d.rule, null, { reason: 'turned_off' }))).map((x) => ({ ...x, enforced: enforcedOf(x.rule, P) }))
  }
  // A passport from another read of the issuer's list than the verdict's is not mixed into this answer.
  const pp = passport && shaOf(passport.list_proof) && shaOf(passport.list_proof) === shaOf(listProofOf(sim)) && passport.address === input.token ? passport : null
  // The issuer's record now, from the same read of the list as the passport, for this address only.
  const cur = pp && current && typeof current === 'object' && current.address === input.token ? current : null
  const refused = sim.outcome === 'refused'
  const why = refused ? (sim.verdict && sim.verdict.reason) || null : null
  // A rule the policy turned off is not computed at all: a limit of null is compared with nothing.
  // Only a limit that says it is the default softens an old reference to unknown; anything else, a missing source
  // included, is taken as the caller's own condition and denies past it (outside review, 03.12: fail closed).
  const ageLimitIsCallers = !(input.policySource && input.policySource.max_reference_age_s === 'default')
  const gate = (rule, f) => (enforcedOf(rule, P) ? f() : r(rule, null, { reason: 'turned_off' }))
  // ⚠ NO PRICE WHILE BASE'S SEQUENCER IS NOT UP (owner, 08.12). simulate_buy's context.sequencer on Base: down, within its
  //   grace hour after coming back up, or not read. A price-based rule (premium, the reference's age, the impact) that
  //   held is then unknown, sequencer_not_up: a held price is no evidence that the buy is fine. One that failed still
  //   fails (outside review, 08.12: turning a deny into an unknown let failOpen-style callers through). simulate_buy
  //   itself compares no premium meanwhile, so max_premium is unknown. A context without the field changes nothing on
  //   Robinhood Chain; on Base it is "not read", never up (pre-merge audit, 09.12: a missing field failed open).
  //   And never an allow on Base while it is not up, whatever the policy turns off (post-deploy audit, 09.12: a policy
  //   with all three price rules off got allow while the sequencer was down): simulated_buy, which no policy turns off,
  //   is unknown too, sequencer_not_up. A quote read from a chain whose sequencer is not up is no evidence that this
  //   buy goes through at that price. A simulated_buy that failed still fails.
  const seq = sim.context && sim.context.sequencer ? sim.context.sequencer : hasSequencer(input.chain) ? { state: 'unknown', reason: 'not_read' } : null
  const ofBaseSequencer = (x) => (seq && seq.state !== 'up' && x.ok === true ? { ...x, ok: null, reason: 'sequencer_not_up', evidence: { ...(x.evidence || {}), sequencer: { state: seq.state ?? null, reason: seq.reason ?? null, status_since: seq.status_since ?? null, grace_until: seq.grace_until ?? null } } } : x)
  // ⚠ NO PRICE FROM A ROBINHOOD CHAIN HEAD THAT IS NOT CURRENT (sourceless-checks audit, 15.12). Robinhood Chain has no
  //   sequencer feed; the head the answer read is the yardstick instead. The same rules as Base's sequencer, held the
  //   same way: one that held is unknown, head_not_current; one that failed still fails.
  const head = input.chain === 'robinhood' ? robinhoodHeadOf(sim, now) : null
  const ofSequencer = (x) => {
    const y = ofBaseSequencer(x)
    return head && head.state !== 'current' && y.ok === true ? { ...y, ok: null, reason: 'head_not_current', evidence: { ...(y.evidence || {}), head } } : y
  }
  const out = [listedRule(sim, input), lookalikeRule(sim, input), haltRule(pp, cur)]
  if (refused) {
    // The flow stopped at the verdict: the rules that need a quote were not reached. The refusal itself is a rule's fact.
    const sb = why === 'not_minted' || why === 'paused' || why === 'issuer_paused' ? r('simulated_buy', false, { value: why, reason: why, evidence: { outcome: 'refused' } })
      : why === 'paused_unknown' ? r('simulated_buy', null, { value: why, reason: 'paused_unknown', evidence: { outcome: 'refused' } }) : notReached('simulated_buy')
    out.push(
      gate('max_premium', () => notReached('max_premium', P.max_premium)),
      gate('max_reference_age', () => ofSequencer(referenceAgeRule(pp, P.max_reference_age_s, { callerSet: ageLimitIsCallers }))),
      gate('min_liquidity', () => liquidityRule(pp, P.min_liquidity_usd)),
      sb,
      gate('max_price_impact', () => notReached('max_price_impact', P.max_price_impact)),
      sim.verdict && sim.verdict.listed ? transfersRule(sim, input) : notReached('transfers_allow_buyer'),
      gate('multiplier_not_pending', () => (pp && pp.issuer ? multiplierRule(pp, input.chain, cur) : notReached('multiplier_not_pending'))),
      gate('pool_not_drained_24h', () => notReached('pool_not_drained_24h', POOL_WINDOW_S)))
  } else {
    // A quote past its validity is no longer this size's price: the rules read from it neither hold nor fail on it.
    const qAge = quoteAgeOf(sim.quote, now)
    const expired = Boolean(sim.quote) && sim.quote.result === 'ok' && (qAge == null || qAge < 0 || qAge > QUOTE_TTL_S)
    const ofQuote = (x) => (expired && x.ok !== null ? { ...x, ok: null, reason: 'quote_expired' } : x)
    out.push(
      gate('max_premium', () => ofSequencer(ofQuote(premiumRule(sim, P.max_premium)))),
      gate('max_reference_age', () => ofSequencer(referenceAgeRule(pp, P.max_reference_age_s, { callerSet: ageLimitIsCallers }))),
      gate('min_liquidity', () => liquidityRule(pp, P.min_liquidity_usd)),
      ofSequencer(simulatedRule(sim, { wallet: input.wallet, requireDryRun: P.require_dry_run, chain: input.chain, now })),
      gate('max_price_impact', () => ofSequencer(ofQuote(impactRule(sim, P.max_price_impact)))),
      transfersRule(sim, input),
      gate('multiplier_not_pending', () => multiplierRule(pp, input.chain, cur)),
      gate('pool_not_drained_24h', () => poolRule(sim, pp, now)))
  }
  return out.map((x) => {
    const y = { ...x, enforced: enforcedOf(x.rule, P) }
    // strict: no source, no pass. The value and the basis stay, so the reader sees what there was not.
    if (P.strict && y.enforced && y.ok === true && NO_SOURCE_BASES.includes(y.basis)) return { ...y, ok: null, reason: 'no_source' }
    return y
  })
}
/** Whether a rule counts toward the decision under this policy. */
export function enforcedOf (rule, P) {
  const def = RULES.find((x) => x.rule === rule)
  if (!def || def.fixed) return true
  if (rule === 'simulated_buy') return true // a fit quote is always required; require_dry_run only adds the dry run
  const v = P[def.field]
  return typeof v === 'boolean' ? v : v != null
}

/**
 * What an allow rests on, for a program as well as for the sentence (methodology, "No evidence, no claim", and its one
 * exception): 'checked' when every enforced rule held on a fact read; 'partly_unverified' when one or more held only
 * because the issuer publishes nothing to check (not_reported, NAMED_BASES). Those rules are `unverified_rules`, by
 * name. Not an allow: null and []. policy.strict turns the not_reported ones to unknown.
 */
export function allowBasisOf (decision, rules) {
  const unverified = rules.filter((x) => x.enforced && x.ok === true && NAMED_BASES.includes(x.basis)).map((x) => x.rule)
  if (decision !== 'allow') return { allow_basis: null, unverified_rules: [] }
  return { allow_basis: unverified.length ? 'partly_unverified' : 'checked', unverified_rules: unverified }
}

/**
 * The answer's code (answer-codes.mjs): buy_unverified when the decision is unknown and waiting alone cannot clear it
 * (unknown-clears.mjs): a rule only a human's word gets past (strict refused a rule with nothing to read, or another
 * issuer lists the token), whatever else is unread, or no reason of time at all (a rule that needs the buyer's address
 * while none was given). The action is then ask_human: buy nothing and do not retry the call as it is. Any other unknown
 * is buy_unknown, ask_again_later. `walletGiven`: the answer's wallet_checked.
 */
export function answerCodeOf (decision, rules, { walletGiven = true } = {}) {
  const c = clearsOf(rules, { walletGiven })
  return decision === 'unknown' && (c.human || !c.time) ? 'buy_unverified' : buyCodeOf(decision)
}

/**
 * The fields that say what clears an unknown (unchecked-detail.mjs), read from the finished answer: every rule left
 * unknown with what clears it, and the question for the human when the action is ask_human.
 * @template {import('./unchecked-detail.mjs').AnswerLike} T
 * @param {T} a
 * @param {string|null} [sequencer]  the state of the chain's sequencer as simulate_buy read it
 * @returns {T & { unchecked_detail: import('./unchecked-detail.mjs').UncheckedEntry[], human_question: string|null }}
 */
const withDetail = (a, sequencer = null) => {
  const unchecked_detail = uncheckedDetailOf(a)
  return { ...a, unchecked_detail, human_question: humanQuestionOf(a, unchecked_detail, { chain: CHAINS[a.chain], issuer: ISSUER_OF_CHAIN[a.chain], sequencer }) }
}

/** deny when an enforced rule failed; unknown when none failed and one could not be checked; allow only when all held. */
export function decisionOf (rules) {
  const on = rules.filter((x) => x.enforced)
  if (on.some((x) => x.ok === false)) return 'deny'
  if (on.some((x) => x.ok !== true)) return 'unknown'
  return on.length ? 'allow' : 'unknown'
}

const pct = (x) => (x * 100).toFixed(2) + '%'
const usdWords = (x) => '$' + Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const valueWords = (x) => {
  if (x.rule === 'max_premium' || x.rule === 'max_price_impact') return x.value == null ? null : `${x.value > 0 ? '+' : ''}${pct(x.value)} against a limit of ${pct(x.limit)}`
  if (x.rule === 'max_reference_age') return x.value == null ? null : `${x.value} s against ${x.limit} s`
  if (x.rule === 'min_liquidity') return x.value == null ? null : `${usdWords(x.value)} against ${usdWords(x.limit)}`
  return null
}
const ruleWords = (x) => { const v = valueWords(x); return `${x.rule} (${x.reason || (x.ok ? 'held' : 'failed')}${v ? ', ' + v : ''})` }

/** The lead: the decision, the token by the issuer's symbol only, and the rules that decided it, by our own names. */
export function leadOf (a) {
  const lead = leadWords(a)
  // Spec C: outside the regular session the session's plain line comes first.
  // Only about a token an issuer lists: the line speaks of the issuer's price, which an unlisted address has none of.
  const listed = (a.rules || []).some((x) => x.rule === 'issuer_listed' && x.ok === true)
  const out = listed && a.market && a.market.note ? `${a.market.note} ${lead}` : lead
  return buyerUnknownOf(a) ? `${out} ${BUYER_UNKNOWN_HINT}` : out
}
/**
 * UNKNOWN only because no wallet was given for a rule that needs the buyer (transfers_allow_buyer, reason buyer_unknown:
 * Robinhood Chain's token not paused, or Base's B20 restricted): the one call that can clear it is the same one with the
 * buyer's public address. Said in one fixed sentence, and as next's pass_wallet (evm/core/stocks/next-steps.mjs).
 */
export const BUYER_UNKNOWN_HINT = 'Repeat with wallet, your public address, to check transfers_allow_buyer for that buyer.'
export function buyerUnknownOf (a) {
  if (!(a && a.decision === 'unknown' && a.wallet_checked === false && Array.isArray(a.rules))) return false
  // On a token another issuer lists a wallet changes nothing: only the human can go on.
  if (a.rules.some((x) => x && x.reason === 'other_issuer')) return false
  return a.rules.some((x) => x && x.enforced && x.rule === 'transfers_allow_buyer' && x.ok == null && x.reason === 'buyer_unknown')
}
function leadWords (a) {
  const chain = CHAINS[a.chain]
  const on = a.rules.filter((x) => x.enforced)
  const own = ISSUER_OF_CHAIN[a.chain]
  // The symbol enters the sentence only made of a ticker's plain characters (sentenceSymbol); otherwise it stays in the
  // JSON as `symbol`, as in simulate_buy's and verify_stock_tokens' sentences.
  const plain = sentenceSymbol(a.symbol)
  const sym = a.symbol ? `${plain || 'this contract (symbol in the JSON)'} (${a.issuer && a.issuer !== own ? a.issuer === UNNAMED_ISSUER ? 'listed, by whom is not known' : `listed by ${a.issuer}` : 'issuer-listed'})` : 'this contract'
  const what = `${usdWords(a.usd)} of ${sym} on ${chain}`
  const tail = 'Under this policy, at the times its evidence states; not advice.'
  // A rule that holds because the issuer or the chain publishes nothing to check is named, never folded into "held";
  // so is a simulated_buy held on a quote alone, with no dry run (no wallet given).
  const vacuous = on.filter((x) => x.ok === true && NO_SOURCE_BASES.includes(x.basis)).map((x) => `${x.rule} (${x.basis})`)
  const quoteOnly = on.some((x) => x.ok === true && x.basis === 'quote_only')
  const deepOnly = on.find((x) => x.ok === true && x.basis === 'deepest_pool_only')
  const nUnchecked = deepOnly && Array.isArray(deepOnly.evidence?.unchecked_pools) ? deepOnly.evidence.unchecked_pools.length : 0
  // How much of the amount goes through them, when the route says (data, never a rule: outside review of #545).
  const share = deepOnly ? deepOnly.evidence?.unchecked_share : null
  const shareWords = typeof share === 'number' ? `, carrying ${Math.round(share * 1000) / 10}% of the amount` : ', the share of the amount through them not known'
  const held = [vacuous.length ? `${vacuous.join(' and ')} because there is nothing to read` : null, quoteOnly ? 'simulated_buy (quote_only) on the quote alone, with no dry run because no wallet was given' : null,
    deepOnly ? `pool_not_drained_24h (deepest_pool_only) on the deepest pool alone, the route's ${nUnchecked} other ${nUnchecked === 1 ? 'pool' : 'pools'} unchecked${shareWords}` : null].filter(Boolean)
  if (a.decision === 'allow') return `ALLOW for ${what}: all ${on.length} enforced rules held${held.length ? `, ${held.join('; ')}` : ''}. ${tail}`
  // A not-listed contract says what that covers: the lists read, and that it is not "fake" for it (coverage.mjs).
  const cover = on.find((x) => x.rule === 'issuer_listed' && x.reason === 'not_listed')?.evidence?.coverage_note
  if (a.decision === 'deny') return `DENY for ${what}: ${on.filter((x) => x.ok === false).map(ruleWords).join('; ')}. ${cover ? cover + ' ' : ''}${tail}`
  const unk = on.filter((x) => x.ok !== true)
  const co = on.find((x) => x.rule === 'issuer_listed' && x.reason === 'other_issuer')
  if (co) return `UNKNOWN for ${what}: ${co.evidence.listed_by === UNNAMED_ISSUER ? `the contract is on a list, but whose is not known, so it is not taken as ${own}'s` : `the contract is on ${co.evidence.listed_by}'s own list, not ${own}'s`}; this check reads only ${ISSUER_OF_CHAIN[a.chain]}'s list, quote and rules on this chain, so ${unk.length} enforced rules could not be checked. Asking again will not change it: it is your human's choice. No evidence, no allow. ${tail}`
  // Only rules with nothing to read stop it (strict, on by default on Base): asking again changes nothing, so say whose
  // choice it is and what each choice means (code buy_unverified, action ask_human).
  if (unk.every((x) => x.reason === 'no_source' && NO_SOURCE_BASES.includes(x.basis))) return `UNKNOWN for ${what}: no rule failed, but ${unk.map((x) => x.rule).join(' and ')} ${unk.length === 1 ? 'rests' : 'rest'} on nothing to read (the ${own} token list this check reads does not say), and strict is on${a.policy_source && a.policy_source.strict === 'default' ? ` by default on ${chain}` : ''}. Asking again will not change it: it is your human's choice, no buy, or policy.strict: false, the weaker check under which ${unk.length === 1 ? 'it holds' : 'they hold'} as not_reported. No evidence, no allow. ${tail}`
  // Some of them only a human clears, beside others that wait for time (code buy_unverified): whose choice that part is.
  const humans = unk.filter((x) => clearsOf([x], { walletGiven: a.wallet_checked === true }).human).map((x) => x.rule)
  const choice = humans.length ? ` Waiting alone will not clear ${humans.join(' and ')}: that is your human's choice, no buy, or policy.strict: false, the weaker check.` : ''
  return `UNKNOWN for ${what}: no rule failed, but ${unk.length} could not be checked: ${unk.map(ruleWords).join('; ')}.${choice} No evidence, no allow. ${tail}`
}

/**
 * How long a decision holds and the code it was about (evm/core/stocks/code-fingerprint.mjs): the verdict's valid_until,
 * cut to the quote's own end (quoted_at + QUOTE_TTL_S) when a quote is in the answer; ANSWER_TTL_S from now when the
 * verdict carries none. checked_block and code_fingerprint are the verdict's, only for the token the answer is bound to.
 * ⚠ NO FINGERPRINT IS SAID IN WORDS (outside review, 10.12): code_fingerprint_status names why there is none, and
 * code_fingerprint_note tells the agent the answer is not bound to the code. A proxy this site cannot follow is said
 * too. The decision itself never changes for it.
 */
export function decisionBinding ({ verdict, quote, bound, now }) {
  const ends = [now + ANSWER_TTL_S * 1000]
  const v = bound && verdict ? Date.parse(verdict.valid_until) : NaN
  if (Number.isFinite(v)) ends.push(v)
  const q = quote && quote.quoted_at ? Date.parse(quote.quoted_at) : NaN
  if (Number.isFinite(q)) ends.push(q + QUOTE_TTL_S * 1000)
  const fp = bound && verdict ? verdict.code_fingerprint ?? null : null
  const status = !fp ? (bound && verdict && verdict.code_fingerprint_status === 'off' ? 'off' : 'unavailable') : 'read'
  return {
    valid_until: new Date(Math.max(now, Math.min(...ends))).toISOString(),
    checked_block: bound && verdict ? verdict.checked_block ?? null : null,
    code_fingerprint: bound && verdict ? verdict.code_fingerprint ?? null : null,
    code_fingerprint_status: status,
    code_fingerprint_note: status !== 'read' ? NO_FINGERPRINT_NOTE : fp?.proxy === 'unknown' ? UNKNOWN_PROXY_NOTE : null,
  }
}

/**
 * The answer for a token simulate_buy answered (its 200).
 * @param {object} o
 * @param {object} o.input
 * @param {object} o.sim
 * @param {object|null} o.passport
 * @param {object|null} [o.current]  currentOf(the issuer's record now), from the same read of the list as the passport
 * @param {number} o.now
 * @param {object} [o.links]
 */
export function assemble ({ input, sim, passport, current = null, now, links = {} }) {
  const rules = rulesOf({ input, sim, passport, current, now })
  const bound = answerBound(input, sim)
  const decision = decisionOf(rules)
  const v = sim.verdict || {}
  const co = coListingOf(input, sim)
  const a = {
    summary: '', decision, ...codeFields(answerCodeOf(decision, rules, { walletGiven: Boolean(input.wallet) })), generated_at: new Date(now).toISOString(), chain: input.chain, token: input.token, usd: input.usd,
    symbol: bound && v.listed === true ? v.symbol ?? null : null, issuer: co ? co.label : ISSUER_OF_CHAIN[input.chain],
    wallet_checked: Boolean(input.wallet), policy: { ...input.policy }, policy_source: { ...input.policySource },
    rules, failed: rules.filter((x) => x.enforced && x.ok === false).map((x) => x.rule), unchecked: rules.filter((x) => x.enforced && x.ok !== true && x.ok !== false).map((x) => x.rule),
    ...allowBasisOf(decision, rules),
    list_proof: bound ? listProofOf(sim) : null, use_instead: bound ? v.use_instead ?? null : null,
    quote: bound && sim.outcome === 'quoted' && v.listed === true && sim.quote && sim.quote.result === 'ok' ? { source: sim.quote.source, quoted_at: sim.quote.quoted_at, block: sim.quote.block ?? null, valid_for_s: sim.quote.valid_for_s ?? null, tokens_out: sim.quote.tokens_out, effective_price_usd: sim.quote.effective_price_usd, min_received: sim.quote.min_received, slippage_bps: sim.quote.slippage_bps } : null,
    simulate_outcome: sim.outcome ?? null,
    disclaimer: `allow means each enforced rule of this policy held at the time its evidence states. ${DISCLAIMER}`,
    links: { simulate: links.simulate ?? null, passport: links.passport ?? null, docs: links.docs ?? null },
    // The session in words (evm/core/stocks/market-block.mjs): simulate_buy's own when bound, else from the clock.
    market: marketOfAnswer(bound ? sim : null, passport, now),
  }
  // Re-check after valid_until; before signing, compare code_fingerprint with eth_getCode (docs/how-to/check-before-buy.md).
  Object.assign(a, decisionBinding({ verdict: v, quote: a.quote, bound, now }))
  a.summary = leadOf(a)
  return withDetail(a, sim.context?.sequencer?.state ?? null)
}

/**
 * The answer when simulate_buy gave no verdict (503): the issuer's list could not be read, or it names the address
 * while the chain does not back it. A listing the chain contradicts is deny; anything else is unknown.
 */
export function assembleNoVerdict ({ input, body, now, links = {} }) {
  const b = body || {}
  const contradicted = CONTRADICTED.includes(b.reason)
  const listed = b.reason && b.reason !== 'registry_unavailable'
    ? r('issuer_listed', contradicted ? false : null, { value: null, evidence: { held_reason: b.reason, held_since: b.held_since ?? null, issuer_factory: b.issuer_factory ?? null, ...(b.base_precompile ? { base_precompile: b.base_precompile } : {}) }, reason: contradicted ? 'listing_contradicted' : 'listing_not_backed_yet' })
    : r('issuer_listed', null, { evidence: { registry_age_s: b.registry_age_s ?? null }, reason: 'registry_unavailable' })
  const rules = [listed, ...RULE_NAMES.slice(1).map((n) => (enforcedOf(n, input.policy) ? notReached(n) : r(n, null, { reason: 'turned_off' })))].map((x) => ({ ...x, enforced: enforcedOf(x.rule, input.policy) }))
  const decision = decisionOf(rules)
  const a = {
    summary: '', decision, ...codeFields(answerCodeOf(decision, rules, { walletGiven: Boolean(input.wallet) })), generated_at: new Date(now).toISOString(), chain: input.chain, token: input.token, usd: input.usd, symbol: null, issuer: ISSUER_OF_CHAIN[input.chain],
    wallet_checked: Boolean(input.wallet), policy: { ...input.policy }, policy_source: { ...input.policySource },
    rules, failed: rules.filter((x) => x.enforced && x.ok === false).map((x) => x.rule), unchecked: rules.filter((x) => x.enforced && x.ok !== true && x.ok !== false).map((x) => x.rule),
    ...allowBasisOf(decision, rules),
    list_proof: null, use_instead: null, quote: null, simulate_outcome: null,
    // No verdict: nothing was checked to bind to, and the answer is worth asking again at once.
    valid_until: new Date(now).toISOString(), checked_block: null, code_fingerprint: null, code_fingerprint_status: 'unavailable', code_fingerprint_note: NO_FINGERPRINT_NOTE,
    disclaimer: `allow means each enforced rule of this policy held at the time its evidence states. ${DISCLAIMER}`,
    links: { simulate: links.simulate ?? null, passport: links.passport ?? null, docs: links.docs ?? null },
    market: marketOfAnswer(null, null, now),
  }
  a.summary = leadOf(a)
  return withDetail(a)
}

/** The answer's `market` block: simulate_buy's, the passport's, or the clock's, in that order. */
function marketOfAnswer (sim, passport, now) {
  const m = (sim && sim.market) || (passport && passport.market)
  if (m && m.session && 'reference_frozen_since' in m) return { session: m.session, reference_frozen_since: m.reference_frozen_since ?? null, note: m.note ?? null }
  return marketBlock(now, { session: passport?.market_now || null, referenceUpdatedAt: passport?.reference?.updated_at ?? null })
}

export { WALLET_IN_URL, KEY_WARNING }
