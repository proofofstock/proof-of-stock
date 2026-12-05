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

import { DEFAULT_MAX_PREMIUM, MAX_PREMIUM_MAX, USD_MIN, USD_MAX, SLIPPAGE_MIN, SLIPPAGE_MAX, DEFAULT_SLIPPAGE_BPS, looksLikeKey, KEY_WARNING, WALLET_IN_URL, unitsOf as simulateUnits, DISCLAIMER, PRICE_IMPACT_BASES, FIT_RULE } from './simulate.mjs'
import { THIN_LIQUIDITY_USD, REFERENCE_HELD_S, READING_STALE_S } from './passport.mjs'

/** The three decisions. */
export const DECISIONS = Object.freeze(['allow', 'deny', 'unknown'])

/**
 * Every rule, in the order the answer lists them. `fixed` rules are always enforced; the others are set by the policy
 * field of the same meaning (POLICY_FIELDS).
 */
export const RULES = Object.freeze([
  Object.freeze({ rule: 'issuer_listed', fixed: true, what: 'the exact contract is on the issuer\'s own list for this chain, and the chain backs that listing' }),
  Object.freeze({ rule: 'not_lookalike', fixed: true, what: 'the contract does not copy an issuer-listed symbol, the issuer\'s naming or its address form' }),
  Object.freeze({ rule: 'trading_not_halted', fixed: true, what: 'the issuer does not report trading in the share as halted' }),
  Object.freeze({ rule: 'max_premium', field: 'max_premium', what: 'the effective price of this size is within the limit of the issuer\'s reference, measured both ways' }),
  Object.freeze({ rule: 'max_reference_age', field: 'max_reference_age_s', what: 'the issuer\'s reference price was updated within the limit, in seconds' }),
  Object.freeze({ rule: 'min_liquidity', field: 'min_liquidity_usd', what: 'the deepest pool recorded holds at least the limit, in US dollars, at a reading at most 30 minutes old' }),
  Object.freeze({ rule: 'simulated_buy', field: 'require_dry_run', what: 'a fit quote exists for this exact size, and the sell-back of its tokens was read and returns at least ' + FIT_RULE.min_sell_back_share * 100 + '% of the input; with a wallet, the dry run of that swap would succeed for it' }),
  Object.freeze({ rule: 'max_price_impact', field: 'max_price_impact', what: 'the effective price of this size is at most the limit above a pool mid read at the quote\'s block' }),
  Object.freeze({ rule: 'transfers_allow_buyer', fixed: true, what: 'the issuer\'s on-chain transfer rules (B20, Base) do not refuse the buyer, where the buyer is known' }),
  Object.freeze({ rule: 'multiplier_not_pending', field: 'multiplier_not_pending', what: 'no change of the token\'s share multiplier is pending' }),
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
  pool_not_drained_24h: false,
  strict: false,
})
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
// Pool life states (evm/core/stocks/pool-life.mjs) of a pool that already fell.
export const POOL_DOWN_STATES = Object.freeze(['drained', 'gone'])
/** The B20 reasons for an unread rule set that simulate_buy carries, and the list locks' reasons that contradict a listing. */
export const CONTRADICTED = Object.freeze(['factory_conflict', 'issuer_prefix_mismatch'])
/** Why a rule is `ok: null`: a fixed enum, never free text. */
export const UNKNOWN_REASONS = Object.freeze([
  'registry_unavailable', 'listing_not_backed_yet', 'not_reached', 'passport_unavailable', 'no_reference', 'reference_age_unknown',
  'reference_held', 'no_premium', 'no_reading', 'reading_stale', 'quote_unavailable', 'no_wallet', 'dry_run_unknown',
  // max_price_impact: no pool mid was read with the quote (a route across pools, an unreadable slot0, a chain where
  // no pool is read). The recorder's mid is never used instead: it is minutes old. no_mid and mid_stale were its reasons
  // while it was; they are no longer said, and stay so that the enum loses no value.
  'no_mid_at_quote', 'no_mid', 'mid_stale',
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
  // simulated_buy: the sell-back of the quoted tokens was not read, so whether the pool can be left is not known.
  'sell_back_unread',
])
/** Why a rule is `ok: false`, where the value alone does not say it. */
export const FAIL_REASONS = Object.freeze([
  'not_listed', 'impostor', 'issuer_like_address', 'listing_contradicted', 'halted', 'over_limit', 'under_limit', 'no_pool', 'no_route',
  'no_fit_quote', 'venue_not_allowed_by_issuer', 'wallet_not_allowed_by_issuer', 'would_revert', 'not_minted', 'paused', 'transfers_paused',
  'pending', 'pool_fell',
  // simulated_buy: the sell-back of the quoted tokens has no route or returns under FIT_RULE.min_sell_back_share.
  'sell_back_low',
])
// The quote results simulate_buy gives that are facts about the market (no route, nothing fit, a venue the issuer
// refuses), as against an outage of ours or theirs.
const QUOTE_FAILS = Object.freeze(['no_fit_quote', 'venue_not_allowed_by_issuer', 'wallet_not_allowed_by_issuer'])

const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const POOL_ID = /^0x([0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/
const CHAINS = Object.freeze({ base: 'Base', robinhood: 'Robinhood Chain' })
const ISSUER_OF_CHAIN = Object.freeze({ base: 'Coinbase', robinhood: 'Robinhood' })
// The registry key of each chain's own issuer, and the names of the other issuers whose lists the server reads.
const PRIMARY_KEY = Object.freeze({ base: 'coinbase', robinhood: 'robinhood' })
const CO_ISSUER_LABEL = Object.freeze({ ondo: 'Ondo' })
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
  if (typeof chain !== 'string' || !Object.hasOwn(CHAINS, chain)) return { error: 'chain must be one of base, robinhood' }
  if (typeof token !== 'string' || !ADDRESS.test(token)) return { error: 'token must be the contract address, 0x and 40 hex digits (a ticker is not taken here: find it with find_stock_token or /api/find first)' }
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
  const pol = parsePolicy(raw.policy, { fromText })
  if (pol.error) return pol
  return { input: { chain, token: token.toLowerCase(), usd: Math.round(usd * 100) / 100, slippageBps, wallet, policy: pol.policy, policySource: pol.source } }
}

/**
 * The policy, over the defaults: { policy, source } where source names, per field, 'default' or 'caller'; or { error }.
 * A number field set to null (or "off" from a URL) is a rule the caller turned off.
 */
export function parsePolicy (raw, { fromText = false } = {}) {
  const policy = { ...DEFAULT_POLICY }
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
  const life = liq.deepest_pool_life && typeof liq.deepest_pool_life === 'object' ? liq.deepest_pool_life : null
  // One event we cannot read makes the whole block unreadable: a dropped event would be a fall nobody sees.
  if (!liq.pool_events_24h.every((e) => e && typeof e === 'object' && typeof e.event === 'string' && typeof e.pool === 'string')) return { available: false }
  const events = liq.pool_events_24h
    .map((e) => ({ event: e.event, at: typeof e.at === 'string' ? e.at : null, pool: e.pool.toLowerCase(), before_usd: typeof e.before_usd === 'number' ? e.before_usd : null, after_usd: typeof e.after_usd === 'number' ? e.after_usd : null }))
  return { available: true, tracked_pool: life && typeof life.pool === 'string' ? life.pool.toLowerCase() : null, tracked_state: life ? life.state ?? null : null, events }
}

// ── The rules ──────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * What a rule's answer rests on (owner, 01.12): 'checked' for a fact read; 'not_reported' when the issuer publishes no
 * field to check (Coinbase's list has no halt field); 'not_applicable' when the chain has no such rules (no B20 on
 * Robinhood Chain). The last two hold by default and are named in the sentence; policy.strict makes them unknown.
 */
export const BASES = Object.freeze(['checked', 'not_reported', 'not_applicable'])
// The bases strict refuses: only not_reported. not_applicable is a fact about the chain (Robinhood Chain has no B20 rules), not a missing read.
export const NO_SOURCE_BASES = Object.freeze(['not_reported'])
// The bases named in an allow's sentence, as holding with nothing to read.
const NAMED_BASES = Object.freeze(['not_reported', 'not_applicable'])
const r = (rule, ok, { value = null, limit = null, evidence = null, reason = null, basis = 'checked' } = {}) => ({ rule, ok, value, limit, evidence, basis, ...(reason ? { reason } : {}) })
const isAddr = (s) => typeof s === 'string' && /^0x[0-9a-fA-F]{40}$/.test(s)
const low = (s) => (isAddr(s) ? s.toLowerCase() : null)
const listProofOf = (sim) => (sim && sim.verdict && sim.verdict.list_proof) || null
const shaOf = (p) => (p && typeof p.addresses_sha256 === 'string' ? p.addresses_sha256 : null)

function listedRule (sim, input) {
  const token = input.token
  const v = sim.verdict || {}
  const proof = listProofOf(sim)
  const ev = { registries_checked: v.registries_checked ?? null, list_proof: proof }
  if (v.address != null && v.address !== token) return r('issuer_listed', null, { evidence: ev, reason: 'answer_mismatch' })
  // Listed by another issuer on this chain: not the chain's own issuer's listing, and not checked here. Unknown.
  const co = coListingOf(input, sim)
  if (co) return r('issuer_listed', null, { value: 'other_issuer', evidence: { ...ev, listed_by: co.label }, reason: 'other_issuer' })
  if (v.listed === true && v.address && shaOf(proof)) return r('issuer_listed', true, { value: true, evidence: { ...ev, symbol: v.symbol ?? null } })
  if (v.listed === true) return r('issuer_listed', null, { value: true, evidence: ev, reason: 'registry_unavailable' })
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
  return { label: typeof name === 'string' && Object.hasOwn(CO_ISSUER_LABEL, name) ? CO_ISSUER_LABEL[name] : 'another issuer', list_proof: listProofOf(sim) }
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
function haltRule (passport) {
  const ref = passport && passport.reference
  if (!passport) return r('trading_not_halted', null, { reason: 'passport_unavailable' })
  if (!ref) return r('trading_not_halted', null, { reason: 'no_reference' })
  const ev = { reference_kind: ref.kind ?? null, updated_at: ref.updated_at ?? null }
  if (ref.halted === true) return r('trading_not_halted', false, { value: true, evidence: ev, reason: 'halted' })
  if (ref.halted === false) return r('trading_not_halted', true, { value: false, evidence: ev })
  // Coinbase's list carries a NAV and no halt field at all (evm/core/stocks/registries.mjs: halted null on every
  // record): there is nothing the issuer reports, so the rule reads what it can, as transfers_allow_buyer does where a
  // chain has no B20 rules. A Robinhood quote without its halt field is a missing read, and stays unknown.
  if (ref.halted == null && ref.kind === 'nav_total_return') return r('trading_not_halted', true, { value: 'not_reported', basis: 'not_reported', evidence: { ...ev, note: 'the issuer publishes no halt field for this reference; a halt is not reported' } })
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
  if (c.within === false) return r('max_premium', false, { value, limit, evidence: ev, reason: 'over_limit' })
  const why = c.within_refused === 'reference_held' ? 'reference_held' : c.within_refused === 'reference_age_unknown' ? 'reference_age_unknown' : 'no_premium'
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
  if (!Number.isFinite(latest.age_s) || latest.age_s > READING_STALE_S) return r('min_liquidity', null, { limit, evidence: ev, reason: 'reading_stale' })
  const depth = liq && typeof liq.deepest_pool_usd === 'number' && Number.isFinite(liq.deepest_pool_usd) ? liq.deepest_pool_usd : null
  if (depth == null) return r('min_liquidity', false, { value: null, limit, evidence: ev, reason: 'no_pool' })
  return depth >= limit ? r('min_liquidity', true, { value: depth, limit, evidence: ev }) : r('min_liquidity', false, { value: depth, limit, evidence: ev, reason: 'under_limit' })
}
/**
 * Whether the tokens just quoted can be sold back: the check that finds a pool that cannot be left. Read from the
 * quote's own line where simulate_buy judged it (Base: sell_back_share), otherwise from the sell-back block against
 * the input (Robinhood Chain, where simulate_buy judges no line). Not read is null, never held (no evidence, no allow).
 */
export function exitOf (sim) {
  const sb = sim.sell_back || null
  const min = FIT_RULE.min_sell_back_share
  const ev = { result: sb ? sb.result ?? null : null, reason: sb ? sb.reason ?? null : null, share: null, min_share: min }
  if (!sb || (sb.result !== 'ok' && sb.result !== 'no_route')) return { ok: null, evidence: ev }
  // The sell-back is the quote's own venue's (stocks-simulate: sells[primary]); one from another venue says nothing here.
  const qs = sim.quote ? sim.quote.source ?? null : null
  if (sb.source != null && qs != null && sb.source !== qs) return { ok: null, evidence: ev }
  if (sb.result === 'no_route') return { ok: false, evidence: { ...ev, share: 0 } }
  const q = sim.quote || {}
  const usdIn = sim.amount_in ? sim.amount_in.usd : null
  const share = Number.isFinite(q.sell_back_share) ? q.sell_back_share
    : Number.isFinite(sb.usd_back) && Number.isFinite(usdIn) && usdIn > 0 ? sb.usd_back / usdIn : null
  if (share == null || share < 0) return { ok: null, evidence: ev }
  return { ok: share >= min, evidence: { ...ev, share } }
}
function simulatedRule (sim, { wallet, requireDryRun }) {
  const q = sim.quote || null
  const s = sim.simulation || null
  const qev = q ? { quote: { result: q.result, reason: q.reason ?? null, source: q.source ?? null, quoted_at: q.quoted_at ?? null, tokens_out: q.tokens_out ?? null, min_received: q.min_received ?? null, fit: q.fit ?? null, unfit: q.unfit ?? null } } : { quote: null }
  const sev = s ? { dry_run: { result: s.result, reason: s.reason ?? null, head_block: s.head_block ?? null, revert_kind: s.revert ? s.revert.kind ?? null : null, simulated_with: s.simulated_with ?? null } } : { dry_run: null }
  const exit = exitOf(sim)
  const ev = { ...qev, ...sev, sell_back: exit.evidence, outcome: sim.outcome ?? null }
  const fitWords = `a fit quote whose sell-back returns at least ${FIT_RULE.min_sell_back_share * 100}% of the input`
  const limit = requireDryRun ? `${fitWords} and a dry run that would succeed` : wallet ? `${fitWords} and, with the wallet given, a dry run that would succeed` : fitWords
  if (!q) return r('simulated_buy', null, { limit, evidence: ev, reason: 'quote_unavailable' })
  if (q.result === 'no_route') return r('simulated_buy', false, { value: 'no_route', limit, evidence: ev, reason: 'no_route' })
  if (q.result !== 'ok' || sim.outcome !== 'quoted') {
    if (QUOTE_FAILS.includes(q.reason)) return r('simulated_buy', false, { value: q.reason, limit, evidence: ev, reason: q.reason })
    return r('simulated_buy', null, { value: q.reason ?? null, limit, evidence: ev, reason: 'quote_unavailable' })
  }
  // A quote is fit only with its sell-back read (owner, 05.12): simulate_buy's fit takes an unread sell-back as no
  // objection, and on Robinhood Chain it judges no line at all. Before the dry run: a buy that would go through into
  // a pool that cannot be left is not a buy this rule holds.
  // A dry run that would revert is a fact about this buy, whatever the sell-back: it is told first.
  if (s && s.result === 'would_revert') return r('simulated_buy', false, { value: 'would_revert', limit, evidence: ev, reason: s.reason === 'wallet_not_allowed_by_issuer' ? 'wallet_not_allowed_by_issuer' : 'would_revert' })
  if (exit.ok === false) return r('simulated_buy', false, { value: 'sell_back_low', limit, evidence: ev, reason: 'sell_back_low' })
  if (exit.ok !== true) return r('simulated_buy', null, { value: 'quoted', limit, evidence: ev, reason: 'sell_back_unread' })
  if (s) {
    if (s.result === 'would_succeed') return r('simulated_buy', true, { value: 'would_succeed', limit, evidence: ev })
    if (s.result === 'would_revert') return r('simulated_buy', false, { value: 'would_revert', limit, evidence: ev, reason: s.reason === 'wallet_not_allowed_by_issuer' ? 'wallet_not_allowed_by_issuer' : 'would_revert' })
    return r('simulated_buy', null, { value: s.result ?? null, limit, evidence: ev, reason: 'dry_run_unknown' })
  }
  if (wallet) return r('simulated_buy', null, { value: 'quoted', limit, evidence: ev, reason: 'dry_run_unknown' })
  if (requireDryRun) return r('simulated_buy', null, { value: 'quoted', limit, evidence: ev, reason: 'no_wallet' })
  return r('simulated_buy', true, { value: 'quoted', limit, evidence: ev })
}
/** What the impact was measured against, said in the evidence: a pool mid (slot0) read with the quote. */
const IMPACT_AGAINST = Object.freeze({ own_pool_mid: 'the quoted pool\'s own mid (slot0), read at the quote\'s block', single_pool_mid: 'the mid of the one pool the whole route goes through (slot0), read with the quote', aerodrome_pool_mid: 'the mid (slot0) of the Aerodrome pool quoted in the same answer, read at its quote\'s block and within 2% of the issuer\'s current reference; the route itself is not that one pool' })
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
  // One way: a price below the mid is no impact against the buyer.
  return p.price_impact <= limit ? r('max_price_impact', true, { value: p.price_impact, limit, evidence: ev }) : r('max_price_impact', false, { value: p.price_impact, limit, evidence: ev, reason: 'over_limit' })
}
function transfersRule (sim, { chain, wallet }) {
  if (chain !== 'base') return r('transfers_allow_buyer', true, { value: 'not_applicable', basis: 'not_applicable', evidence: { note: 'no B20 transfer policy on this chain; the dry run, with a wallet, meets any rule the token enforces' } })
  const t = sim.context ? sim.context.transfers : null
  const pol = sim.simulation ? sim.simulation.issuer_policy ?? null : null
  const ev = { transfers: t ? { state: t.state, reason: t.reason ?? null, checked_at: t.checked_at ?? null, age_s: t.age_s ?? null, block: t.block ?? null } : null, wallet_policy: pol ? { receive: pol.receive ?? null, send: pol.send ?? null, head_block: pol.head_block ?? null } : null }
  if (sim.verdict && sim.verdict.reason === 'transfers_paused') return r('transfers_allow_buyer', false, { value: 'paused', evidence: ev, reason: 'transfers_paused' })
  if (pol && pol.receive === false) return r('transfers_allow_buyer', false, { value: 'wallet_refused', evidence: ev, reason: 'wallet_not_allowed_by_issuer' })
  if (!t || t.state === 'unknown') return r('transfers_allow_buyer', null, { value: t ? 'unknown' : null, evidence: ev, reason: 'transfers_unread' })
  if (t.state === 'paused') return r('transfers_allow_buyer', false, { value: 'paused', evidence: ev, reason: 'transfers_paused' })
  if (t.state === 'open') return r('transfers_allow_buyer', true, { value: 'open', evidence: ev })
  // Restricted: the rules name who may receive. With the buyer's own read saying yes, it is allowed; otherwise unknown.
  if (wallet && pol && pol.receive === true) return r('transfers_allow_buyer', true, { value: 'restricted_wallet_allowed', evidence: ev })
  return r('transfers_allow_buyer', null, { value: 'restricted', evidence: ev, reason: 'buyer_unknown' })
}
function multiplierRule (passport, chain) {
  if (!passport) return r('multiplier_not_pending', null, { reason: 'passport_unavailable' })
  const iss = passport.issuer
  if (!iss) return r('multiplier_not_pending', null, { reason: 'passport_unavailable' })
  const ev = { multiplier: iss.multiplier ?? null, multiplier_pending: iss.multiplier_pending ?? null, multiplier_pending_at: iss.multiplier_pending_at ?? null }
  const pending = iss.multiplier_pending != null && iss.multiplier_pending !== iss.multiplier
  if (pending) return r('multiplier_not_pending', false, { value: iss.multiplier_pending, evidence: ev, reason: 'pending' })
  // No multiplier at all (a list that carries none): no pending one is no evidence that none is coming.
  if (iss.multiplier == null) return r('multiplier_not_pending', null, { evidence: ev, reason: 'no_source' })
  // Coinbase's list carries the multiplier but no pending one (evm/core/stocks/registries.mjs): held, and named.
  if (chain === 'base') return r('multiplier_not_pending', true, { value: 'not_reported', basis: 'not_reported', evidence: { ...ev, note: 'the issuer\'s list publishes no pending multiplier' } })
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
  if (route.kind === 'single_pool') return ADDRESS.test(String(route.pool || '')) && !(route.hops > 1) && route.pool_ids == null ? [low(route.pool)] : null
  if (route.kind === 'aggregator' && Array.isArray(route.pool_ids) && route.pool_ids.length && route.pool_ids.every((x) => typeof x === 'string' && POOL_ID.test(x))) return [...new Set(route.pool_ids.map((x) => x.toLowerCase()))]
  return null
}
function poolRule (sim, passport) {
  if (!passport) return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, reason: 'passport_unavailable' })
  const life = poolLifeOf(passport)
  if (!life.available) return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, reason: 'pool_life_unavailable' })
  const quoted = routePoolsOf(sim.quote)
  const deepest = passport.latest ? low(passport.latest.dex_pool) : null
  const pools = [...new Set([...(quoted || []), deepest].filter(Boolean))]
  const ev = { pools_checked: pools, route_pools_named: quoted != null, tracked_pool: life.tracked_pool, tracked_state: life.tracked_state, window_s: POOL_WINDOW_S }
  const fell = life.events.filter((e) => POOL_FALL_EVENTS.includes(e.event) && pools.includes(e.pool))
  if (fell.length) return r('pool_not_drained_24h', false, { value: fell.length, limit: POOL_WINDOW_S, evidence: { ...ev, events: fell }, reason: 'pool_fell' })
  // A quote whose route's pools cannot all be named: a pool of it goes unchecked, so nothing is held.
  if (quoted == null) return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, evidence: ev, reason: 'pool_not_tracked' })
  // No event is evidence only for a pool pool life tracks: the deepest one, which it names.
  // Silence is evidence only for a pool pool life tracks, and it names one (the deepest): every pool checked must be it.
  if (!pools.length || !life.tracked_pool || !pools.every((x) => x === life.tracked_pool)) return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, evidence: ev, reason: 'pool_not_tracked' })
  // No event in the window, but the pool is already down (it fell before the window): silence proves nothing.
  if (POOL_DOWN_STATES.includes(life.tracked_state)) return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, evidence: ev, reason: 'pool_down' })
  if (life.tracked_state !== 'alive') return r('pool_not_drained_24h', null, { limit: POOL_WINDOW_S, evidence: ev, reason: 'pool_life_unavailable' })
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
export function rulesOf ({ input, sim, passport }) {
  const P = input.policy
  // A passport from another read of the issuer's list than the verdict's is not mixed into this answer.
  const pp = passport && shaOf(passport.list_proof) && shaOf(passport.list_proof) === shaOf(listProofOf(sim)) && passport.address === input.token ? passport : null
  const refused = sim.outcome === 'refused'
  const why = refused ? (sim.verdict && sim.verdict.reason) || null : null
  // A rule the policy turned off is not computed at all: a limit of null is compared with nothing.
  // Only a limit that says it is the default softens an old reference to unknown; anything else, a missing source
  // included, is taken as the caller's own condition and denies past it (outside review, 03.12: fail closed).
  const ageLimitIsCallers = !(input.policySource && input.policySource.max_reference_age_s === 'default')
  const gate = (rule, f) => (enforcedOf(rule, P) ? f() : r(rule, null, { reason: 'turned_off' }))
  const out = [listedRule(sim, input), lookalikeRule(sim, input), haltRule(pp)]
  if (refused) {
    // The flow stopped at the verdict: the rules that need a quote were not reached. The refusal itself is a rule's fact.
    const sb = why === 'not_minted' || why === 'paused' ? r('simulated_buy', false, { value: why, reason: why, evidence: { outcome: 'refused' } })
      : why === 'paused_unknown' ? r('simulated_buy', null, { value: why, reason: 'paused_unknown', evidence: { outcome: 'refused' } }) : notReached('simulated_buy')
    out.push(
      gate('max_premium', () => notReached('max_premium', P.max_premium)),
      gate('max_reference_age', () => referenceAgeRule(pp, P.max_reference_age_s, { callerSet: ageLimitIsCallers })),
      gate('min_liquidity', () => liquidityRule(pp, P.min_liquidity_usd)),
      sb,
      gate('max_price_impact', () => notReached('max_price_impact', P.max_price_impact)),
      sim.verdict && sim.verdict.listed ? transfersRule(sim, input) : notReached('transfers_allow_buyer'),
      gate('multiplier_not_pending', () => (pp && pp.issuer ? multiplierRule(pp, input.chain) : notReached('multiplier_not_pending'))),
      gate('pool_not_drained_24h', () => notReached('pool_not_drained_24h', POOL_WINDOW_S)))
  } else {
    out.push(
      gate('max_premium', () => premiumRule(sim, P.max_premium)),
      gate('max_reference_age', () => referenceAgeRule(pp, P.max_reference_age_s, { callerSet: ageLimitIsCallers })),
      gate('min_liquidity', () => liquidityRule(pp, P.min_liquidity_usd)),
      simulatedRule(sim, { wallet: input.wallet, requireDryRun: P.require_dry_run }),
      gate('max_price_impact', () => impactRule(sim, P.max_price_impact)),
      transfersRule(sim, input),
      gate('multiplier_not_pending', () => multiplierRule(pp, input.chain)),
      gate('pool_not_drained_24h', () => poolRule(sim, pp)))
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
  const chain = CHAINS[a.chain]
  const on = a.rules.filter((x) => x.enforced)
  const own = ISSUER_OF_CHAIN[a.chain]
  const sym = a.symbol ? `${a.symbol} (${a.issuer && a.issuer !== own ? `listed by ${a.issuer}` : 'issuer-listed'})` : 'this contract'
  const what = `${usdWords(a.usd)} of ${sym} on ${chain}`
  const tail = 'Under this policy, at the times its evidence states; not advice.'
  // A rule that holds because the issuer or the chain publishes nothing to check is named, never folded into "held".
  const vacuous = on.filter((x) => x.ok === true && NAMED_BASES.includes(x.basis)).map((x) => `${x.rule} (${x.basis})`)
  if (a.decision === 'allow') return `ALLOW for ${what}: all ${on.length} enforced rules held${vacuous.length ? `, ${vacuous.join(' and ')} because there is nothing to read` : ''}. ${tail}`
  if (a.decision === 'deny') return `DENY for ${what}: ${on.filter((x) => x.ok === false).map(ruleWords).join('; ')}. ${tail}`
  const unk = on.filter((x) => x.ok !== true)
  const co = on.find((x) => x.rule === 'issuer_listed' && x.reason === 'other_issuer')
  if (co) return `UNKNOWN for ${what}: the contract is on ${co.evidence.listed_by}'s own list, not ${ISSUER_OF_CHAIN[a.chain]}'s; this check reads only ${ISSUER_OF_CHAIN[a.chain]}'s list, quote and rules on this chain, so ${unk.length} enforced rules could not be checked. No evidence, no allow. ${tail}`
  return `UNKNOWN for ${what}: no rule failed, but ${unk.length} could not be checked: ${unk.map(ruleWords).join('; ')}. No evidence, no allow. ${tail}`
}

/**
 * The answer for a token simulate_buy answered (its 200).
 * @param {object} o
 * @param {object} o.input
 * @param {object} o.sim
 * @param {object|null} o.passport
 * @param {number} o.now
 * @param {object} [o.links]
 */
export function assemble ({ input, sim, passport, now, links = {} }) {
  const rules = rulesOf({ input, sim, passport })
  const decision = decisionOf(rules)
  const v = sim.verdict || {}
  const co = coListingOf(input, sim)
  const a = {
    summary: '', decision, generated_at: new Date(now).toISOString(), chain: input.chain, token: input.token, usd: input.usd,
    symbol: v.listed === true ? v.symbol ?? null : null, issuer: co ? co.label : ISSUER_OF_CHAIN[input.chain],
    wallet_checked: Boolean(input.wallet), policy: { ...input.policy }, policy_source: { ...input.policySource },
    rules, failed: rules.filter((x) => x.enforced && x.ok === false).map((x) => x.rule), unchecked: rules.filter((x) => x.enforced && x.ok !== true && x.ok !== false).map((x) => x.rule),
    list_proof: listProofOf(sim), use_instead: v.use_instead ?? null,
    quote: sim.outcome === 'quoted' && v.listed === true && sim.quote && sim.quote.result === 'ok' ? { source: sim.quote.source, quoted_at: sim.quote.quoted_at, valid_for_s: sim.quote.valid_for_s ?? null, tokens_out: sim.quote.tokens_out, effective_price_usd: sim.quote.effective_price_usd, min_received: sim.quote.min_received, slippage_bps: sim.quote.slippage_bps } : null,
    simulate_outcome: sim.outcome ?? null,
    disclaimer: `allow means each enforced rule of this policy held at the time its evidence states. ${DISCLAIMER}`,
    links: { simulate: links.simulate ?? null, passport: links.passport ?? null, docs: links.docs ?? null },
  }
  a.summary = leadOf(a)
  return a
}

/**
 * The answer when simulate_buy gave no verdict (503): the issuer's list could not be read, or it names the address
 * while the chain does not back it. A listing the chain contradicts is deny; anything else is unknown.
 */
export function assembleNoVerdict ({ input, body, now, links = {} }) {
  const b = body || {}
  const contradicted = CONTRADICTED.includes(b.reason)
  const listed = b.reason
    ? r('issuer_listed', contradicted ? false : null, { value: null, evidence: { held_reason: b.reason, held_since: b.held_since ?? null, issuer_factory: b.issuer_factory ?? null }, reason: contradicted ? 'listing_contradicted' : 'listing_not_backed_yet' })
    : r('issuer_listed', null, { evidence: { registry_age_s: b.registry_age_s ?? null }, reason: 'registry_unavailable' })
  const rules = [listed, ...RULE_NAMES.slice(1).map((n) => (enforcedOf(n, input.policy) ? notReached(n) : r(n, null, { reason: 'turned_off' })))].map((x) => ({ ...x, enforced: enforcedOf(x.rule, input.policy) }))
  const decision = decisionOf(rules)
  const a = {
    summary: '', decision, generated_at: new Date(now).toISOString(), chain: input.chain, token: input.token, usd: input.usd, symbol: null, issuer: ISSUER_OF_CHAIN[input.chain],
    wallet_checked: Boolean(input.wallet), policy: { ...input.policy }, policy_source: { ...input.policySource },
    rules, failed: rules.filter((x) => x.enforced && x.ok === false).map((x) => x.rule), unchecked: rules.filter((x) => x.enforced && x.ok !== true && x.ok !== false).map((x) => x.rule),
    list_proof: null, use_instead: null, quote: null, simulate_outcome: null,
    disclaimer: `allow means each enforced rule of this policy held at the time its evidence states. ${DISCLAIMER}`,
    links: { simulate: links.simulate ?? null, passport: links.passport ?? null, docs: links.docs ?? null },
  }
  a.summary = leadOf(a)
  return a
}

export { WALLET_IN_URL, KEY_WARNING }
