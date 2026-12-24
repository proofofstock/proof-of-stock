// evm/core/stocks/simulate.mjs: the answer of simulate_buy (docs/simulate-buy-tz.md), assembled from what the
// orchestration (apps/stocks-simulate.mjs) read: the verdict, the passport, the quotes, the wallet's dry run.
//
// Pure, like passport.mjs: it fetches nothing, writes nothing and reads no clock but the `now` it is handed.
//
// ⚠ FACTS, NOT ADVICE. There is no outcome meaning "go". `premium_check.within` compares the caller's own number (or the
//   default) with a premium we measured, both ways, and says which. No word of ours says buy, sell, safe or should (§7);
//   a test reads every lead for them.
// ⚠ TEXT WE DO NOT CONTROL NEVER ENTERS THE SENTENCE. A look-alike's symbol and name, the caller's ticker, a revert
//   reason, an aggregator's pool labels: each stays in the JSON as data, labelled, and the lead names only the issuer's
//   own symbol, our own reason codes and numbers we computed.
// ⚠ FAIL CLOSED ON THE VERDICT, OPEN TO "unknown" AFTER IT. A refused token is assembled without a quote (the
//   orchestration never asks for one); anything after the verdict that could not be read is `unknown` with a reason
//   from a fixed enum, never a made-up number.

import { legsOf, sellLegWords, sizesWords } from './simulate-legs.mjs'
import { usEquitySession } from './market-session.mjs'
import { marketBlock, isFrozen, REFERENCE_FROZEN, alertabilityOf, liveOf } from './market-block.mjs'
import { MAX_REFERENCE_SPREAD, MAX_PLAUSIBLE_RATIO } from './peg.mjs'
import { UNTRUSTED_TEXT_NOTE, sentenceSymbol } from './untrusted-text.mjs'
import { codeFields, simulationCodeOf } from './answer-codes.mjs'
import { chainsFor, hasSequencer } from './chains.mjs'

/** Rate-limit units of one call: a passport's work plus the outside calls (docs/simulate-buy-tz.md §5.4). */
export const SIMULATE_UNITS = 10
export const SIMULATE_WALLET_UNITS = 15
/** How long a quote is treated as current, and served again from the cache for the same question. */
export const QUOTE_TTL_S = 15
/** The same 0.5% as the guard example's SLIPPAGE_BPS (packages/proofofstock-guard/examples/agent-buy.mjs). */
export const DEFAULT_SLIPPAGE_BPS = 50
/** The same 3% as the guard example and /demo (owner, 27.11). */
export const DEFAULT_MAX_PREMIUM = 0.03
export const USD_MIN = 1
export const USD_MAX = 1_000_000
export const SLIPPAGE_MIN = 1
export const SLIPPAGE_MAX = 500
export const MAX_PREMIUM_MAX = 0.5
export const DISCLAIMER = 'It is not investment advice.'
export const KEY_WARNING = 'that looks like a private key; never send one anywhere'
export const WALLET_IN_URL = 'send the wallet in a POST body; a URL is written to the web server\'s log'

// ── The enums, held equal to schemas/v2/simulate.schema.json by evm/core/stocks/simulate.test.mjs ──────────────────
export const OUTCOMES = Object.freeze(['quoted', 'checked', 'refused'])
export const REFUSALS = Object.freeze(['impostor', 'not_listed', 'not_minted', 'paused', 'paused_unknown', 'ticker_not_exact', 'ticker_ambiguous', 'transfers_paused', 'issuer_paused'])
export const QUOTE_RESULTS = Object.freeze(['ok', 'no_route', 'unknown'])
export const QUOTE_SOURCES = Object.freeze(['aerodrome', 'kyberswap', 'uniswap'])
export const QUOTE_REASONS = Object.freeze(['aggregator_unavailable', 'aggregator_busy', 'quote_mismatch', 'quote_empty', 'quoter_mismatch', 'venue_unconfirmed', 'rpc_unavailable', 'decimals_unavailable', 'no_buy_quote', 'timed_out', 'venue_not_allowed_by_issuer', 'wallet_not_allowed_by_issuer', 'venue_unchecked', 'venue_unsupported', 'no_fit_quote', 'route_unverified', 'token_unknown_to_aggregator'])
/** Why a quote that was read is not used as the price (§3.4): see fitOf. */
export const UNFIT_REASONS = Object.freeze(['pool_thin', 'sell_back_low', 'diverges_from_aggregator', 'diverges_from_aerodrome', 'diverges_from_uniswap'])
/** What `quote.gas` covers: the Quoter's estimate of the pool's own swap (not the router, not the L1 data fee), or the
 * aggregator's own estimate of its route. */
export const GAS_BASES = Object.freeze(['pool_swap_only', 'aggregator_estimate', 'not_estimated'])
export const PREMIUM_REFUSALS = Object.freeze(['no_reference', 'reference_spread_wide', 'implausible_vs_reference', 'no_quote'])
export const WITHIN_REFUSALS = Object.freeze(['reference_age_unknown', 'reference_held', 'no_premium', 'sequencer_not_up'])
/**
 * Why `premium.price_impact` is null: no_mid_at_quote, no pool mid was read with the quote (a route across
 * pools, a slot0 that could not be read, a pool no known factory names); no_quote, there is no price to measure.
 * mid_stale and no_mid were said while the impact was measured against the recorder's mid; they are no longer said, and
 * stay in the enum so that it loses no value.
 */
export const IMPACT_REFUSALS = Object.freeze(['no_mid_at_quote', 'no_quote', 'mid_stale', 'no_mid'])
/** What `premium.price_impact` was measured on: the measured bases of a line's pool_price_impact (IMPACT_BASES). */
export const PRICE_IMPACT_BASES = Object.freeze(['own_pool_mid', 'single_pool_mid', 'aerodrome_pool_mid', 'single_pool_mid_at_head', 'route_mid', 'route_mid_at_head'])
export const SIM_RESULTS = Object.freeze(['would_succeed', 'would_revert', 'unknown'])
export const SIM_REASONS = Object.freeze(['no_quote', 'build_failed', 'router_not_allowed', 'rpc_unavailable', 'block_unavailable', 'rpc_gas_cap', 'override_unverified', 'override_suspect', 'revert_empty', 'return_undecodable', 'below_min_out', 'estimate_disagrees', 'build_has_fee', 'revert_unattributed', 'no_probe_pool', 'build_unverified', 'build_mismatch', 'aggregator_busy', 'timed_out', 'debit_unverified', 'transfer_mismatch', 'deadline_passed', 'wallet_not_allowed_by_issuer', 'build_unsupported'])
export const REVERT_KINDS = Object.freeze(['token_rule', 'stable_blocklist', 'min_out', 'issuer_policy'])
export const PROBES = Object.freeze(['stable', 'token'])
export const OVERRIDES = Object.freeze(['stable_balance', 'stable_allowance', 'native_balance'])
/** The passport's notes that matter to a buyer, and our own minted_unknown (§5.8). */
// pool_frozen (peg audit, 05.12): the deepest pool has not traded for hours while the share did; the quote may come from it.
export const CONTEXT_NOTES = Object.freeze(['reference_held_market_closed', 'reference_held_market_open', 'trading_halted', 'multiplier_change_pending', 'reference_spread_wide', 'minted_unknown', 'pool_frozen'])

/** The words no sentence of ours carries (§7). "simulate_buy", "a buy of $X" and "sell-back" are the allowed uses. */
export const BANNED_WORDS = /\b(buy|buying|sell|selling|safe|unsafe|good|bad|cheap|expensive|deal|opportunity|recommend|recommended|should|arbitrage|profit)\b|go through|go ahead/i
/** A lead with its allowed uses taken out, for the banned-word test. */
export const withoutAllowed = (s) => String(s).replace(/simulate_buy/g, '').replace(/\ba buy of \$/g, '').replace(/sell-back/g, '')

const ADDRESS = /^0x[0-9a-fA-F]{40}$/
// The same form as evm/core/stocks/ticker-arg.mjs TICKER (that module imports this one, so it is spelled out here and
// simulate.test.mjs holds the two equal): nothing that starts with 0x. A cut-off address (0x1234) is a mistyped address,
// refused as one, never searched as a ticker (review of #539; the live audit of 24.12 found simulate_buy still searched it).
export const TICKER = /^(?!0[xX])[A-Za-z0-9.-]{1,16}$/
/** The refusal of a token in neither form: it says a ticker never starts with 0x, so a cut-off address reads as one. */
export const TOKEN_FORM_ERROR = 'token must be a contract address (0x and 40 hex digits) or a ticker (1 to 16 letters, digits, dots or dashes; a ticker never starts with 0x)'
const KEYLIKE = /^(0x)?[0-9a-fA-F]{64}$/
// Per-chain words and the chain's own issuer: one entry per simulate chain (apps/chains-consistency.test.mjs holds the
// keys equal to chainsFor('simulate')). Which chains are accepted is the table's, below, not these keys'.
const CHAINS = Object.freeze({ base: { name: 'Base', stable: 'USDC' }, robinhood: { name: 'Robinhood Chain', stable: 'USDG' } })
const ISSUER = Object.freeze({ coinbase: 'Coinbase', robinhood: 'Robinhood', ondo: 'Ondo', dinari: 'Dinari' })
const ISSUER_OF_CHAIN = Object.freeze({ base: 'coinbase', robinhood: 'robinhood' })
const FIELDS = new Set(['chain', 'token', 'usd', 'slippage_bps', 'max_premium', 'wallet'])

/** Any string field shaped like a private key (64 hex digits): refused, and the value is never echoed. */
export function looksLikeKey (args) {
  if (!args || typeof args !== 'object') return false
  return Object.values(args).some((v) => typeof v === 'string' && KEYLIKE.test(v.trim()))
}

/**
 * The caller's arguments, checked (§1). `raw` is an MCP arguments object or an HTTP query or body; over HTTP numbers may
 * arrive as strings (a query has no other kind), which `fromText` allows and parses strictly. Returns { input } or
 * { error } in words; an error never echoes a value.
 */
// An unknown argument's name, said back only when it cannot be a secret (outside audit 05.12, O2): a name with a long hex
// run may be a key a caller's template put in the wrong place, and an error must not hand it back into their logs.
export const argName = (k) => (/[0-9a-fA-F]{16,}/.test(String(k)) ? '(a name that looks like a key or an address, not repeated)' : String(k).slice(0, 40))

export function parseInput (raw, { fromText = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'the arguments must be an object' }
  if (looksLikeKey(raw)) return { error: KEY_WARNING }
  for (const k of Object.keys(raw)) if (!FIELDS.has(k)) return { error: `unknown argument ${argName(k)}` }
  const num = (v, re) => (typeof v === 'number' ? v : fromText && typeof v === 'string' && re.test(v.trim()) ? Number(v.trim()) : NaN)
  const { chain, token } = raw
  // Own keys only: a name off the object's prototype (constructor, toString, __proto__) is no chain.
  if (typeof chain !== 'string' || !chainsFor('simulate').includes(chain) || !Object.hasOwn(CHAINS, chain)) return { error: `chain must be one of ${chainsFor('simulate').join(', ')}` }
  if (typeof token !== 'string' || !(ADDRESS.test(token) || TICKER.test(token))) return { error: TOKEN_FORM_ERROR }
  const usd = num(raw.usd, /^\d{1,7}(\.\d{1,2})?$/)
  if (raw.usd === undefined) return { error: 'usd is required' }
  if (!Number.isFinite(usd) || usd < USD_MIN || usd > USD_MAX) return { error: `usd must be a number from ${USD_MIN} to ${USD_MAX}` }
  if (Math.abs(usd * 100 - Math.round(usd * 100)) > 1e-6) return { error: 'usd takes at most 2 decimals' }
  let slippageBps = DEFAULT_SLIPPAGE_BPS
  if (raw.slippage_bps !== undefined) {
    slippageBps = num(raw.slippage_bps, /^\d{1,3}$/)
    if (!Number.isInteger(slippageBps) || slippageBps < SLIPPAGE_MIN || slippageBps > SLIPPAGE_MAX) return { error: `slippage_bps must be a whole number from ${SLIPPAGE_MIN} to ${SLIPPAGE_MAX}` }
  }
  let maxPremium = DEFAULT_MAX_PREMIUM, limitSource = 'default'
  if (raw.max_premium !== undefined) {
    maxPremium = num(raw.max_premium, /^\d(\.\d{1,6})?$/)
    if (!Number.isFinite(maxPremium) || maxPremium < 0 || maxPremium > MAX_PREMIUM_MAX) return { error: `max_premium must be a number from 0 to ${MAX_PREMIUM_MAX}` }
    limitSource = 'caller'
  }
  let wallet = null
  if (raw.wallet !== undefined) {
    if (typeof raw.wallet !== 'string' || !ADDRESS.test(raw.wallet)) return { error: 'wallet must be a public address, 0x and 40 hex digits' }
    wallet = raw.wallet.toLowerCase()
  }
  return { input: { chain, token: ADDRESS.test(token) ? token.toLowerCase() : token, byAddress: ADDRESS.test(token), usd: Math.round(usd * 100) / 100, slippageBps, maxPremium, limitSource, wallet } }
}

/** The units a call costs, by whether it carries a wallet. */
export const unitsOf = (args) => (args && typeof args === 'object' && args.wallet != null ? SIMULATE_WALLET_UNITS : SIMULATE_UNITS)

/**
 * The token a ticker names on one chain: the exact matches of the trusted records and of the records the list locks
 * hold, taken together, as find_stock_token matches them (an ISIN, a bare ticker for Coinbase's "c" name). One exact
 * match is { address, held }; none is ticker_not_exact, several ticker_ambiguous, with the candidates. A held record is
 * never dropped for a trusted one that matches the same words: that would quote a token the caller did not mean.
 */
export function resolveTicker (found, chain) {
  let trusted = found?.match === 'exact' && Array.isArray(found.matches) ? found.matches.filter((m) => m && m.chain === chain) : []
  let held = Array.isArray(found?.held) ? found.held.filter((h) => h && h.chain === chain && h.match_quality === 'exact') : []
  // One rule for both sides: a literal match (the symbol or ISIN as written) wins over one found only by stripping
  // Coinbase's trailing "c". Trusted ABCC beside held ABC: ABCC is quoted. Held NEWc beside trusted NEW: NEWc's 503.
  const trustedStripped = Boolean(found?.query_normalized), literal = held.filter((h) => !h.normalized)
  if (trustedStripped && literal.length) trusted = []
  else if (!trustedStripped && trusted.length) held = literal
  const fuzzy = Array.isArray(found?.matches) ? found.matches.filter((m) => m && m.chain === chain) : []
  const candidates = [...trusted, ...held, ...(trusted.length || held.length ? [] : fuzzy)].slice(0, 10).map((m) => ({ symbol: m.symbol ?? null, address: m.address, match_quality: m.match_quality ?? null, ...(m.reason ? { held: m.reason } : {}) }))
  const exact = trusted.length + held.length
  if (!exact) return { refusal: 'ticker_not_exact', candidates }
  if (exact > 1) return { refusal: 'ticker_ambiguous', candidates }
  return trusted.length ? { address: String(trusted[0].address).toLowerCase() } : { address: String(held[0].address).toLowerCase(), held: true }
}

/**
 * What stops the flow before any outside call (§2 steps 3 and 4), from the verify body and the passport. Null when the
 * flow goes on. Only minted === false refuses: Robinhood reports no supply, so its records are minted: null.
 * `current` is the issuer's record in the verified snapshot ({ paused }): the pause is read from there, never from the
 * passport's latest reading, which may be up to a day old. Without it the passport's own record is used.
 */
export function refusalOf (verify, passport, current = null) {
  if (!verify || !verify.listed) return verify && verify.impostor ? 'impostor' : 'not_listed'
  const issuer = passport && passport.issuer
  if (!issuer) return 'not_listed'
  if (issuer.minted === false) return 'not_minted'
  const paused = current ? current.paused : issuer.paused
  if (!Array.isArray(paused)) return 'paused_unknown'
  if (paused.length) return 'paused'
  return null
}

/** The least the swap may deliver at the slippage: amountOut × (1 − bps / 10,000), rounded down, in base units. */
export function minReceived (amountOut, slippageBps) {
  const a = BigInt(amountOut)
  return (a * BigInt(10_000 - slippageBps)) / 10_000n
}

/** |premium| <= limit: a discount past the limit is outside it too (agent-buy.mjs's Math.abs rule). */
export const withinLimit = (premium, limit) => Math.abs(premium) <= limit

/**
 * A number as an exact fraction [numerator, denominator] of bigints, from its shortest decimal spelling, exponent
 * included (1e-7, 2.5e+21); null for anything negative or not finite.
 */
export const fracOf = (x) => {
  const s = typeof x === 'number' && Number.isFinite(x) && x >= 0 ? String(x) : ''
  const m = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(s)
  if (!m) return null
  const f = m[2] || '', e = Number(m[3] || 0) - f.length
  const n = BigInt(m[1] + f)
  return e >= 0 ? [n * 10n ** BigInt(e), 1n] : [n, 10n ** BigInt(-e)]
}
/**
 * The same comparison in exact arithmetic, from the amounts themselves: |price / reference - 1| <= limit, where price is
 * usd / (amountOut / 10^decimals). Both ways round, the edge included. Floating point puts $103 for one token against a
 * $100 reference at 0.030000000000000027 and would call it outside a 3% limit; this does not. Null when a number has
 * no plain decimal spelling (the float comparison is then used).
 */
export function withinExact ({ usd, amountOut, decimals, reference, limit }) {
  const u = fracOf(usd), r = fracOf(reference), l = fracOf(limit)
  if (!u || !r || !l || !(r[0] > 0n) || !isUnits(amountOut) || !(BigInt(amountOut) > 0n) || !Number.isInteger(decimals)) return null
  const num = u[0] * 10n ** BigInt(decimals) * r[1] // the ratio is num / den
  const den = u[1] * BigInt(amountOut) * r[0]
  const lower = (l[1] - l[0]) * den, upper = (l[1] + l[0]) * den, mid = num * l[1]
  return lower <= mid && mid <= upper
}

const isUnits = (s) => typeof s === 'string' && /^\d{1,78}$/.test(s)
const human = (units, dec) => Number(BigInt(units)) / 10 ** dec
const spreadWide = (ref) => {
  const s = ref && typeof ref.spread === 'number' ? ref.spread : null
  const crossed = ref && ref.bid > 0 && ref.ask > 0 && ref.bid > ref.ask
  return crossed || (s != null && (s < 0 || s > MAX_REFERENCE_SPREAD))
}

/**
 * The premium block from the effective price and the passport (§3.3), and the price impact from `atQuote`: the primary
 * line's own fitness ({ pool_price_impact, impact_basis }, selectPrimary's line), whose mid is a pool's slot0 read with
 * the quote (Aerodrome's, at its quote's own block).
 */
export function premiumOf (effectivePrice, passport, now, atQuote = null) {
  const ref = passport?.reference || null
  const latest = passport?.latest || null
  const out = { reference_usd: ref && ref.price_usd > 0 ? ref.price_usd : null, reference_kind: ref ? ref.kind ?? null : null, reference_age_s: ref ? ref.age_s ?? null : null,
    effective_premium: null, mid_premium: latest ? latest.premium ?? null : null, mid_age_s: latest ? latest.age_s ?? null : null, price_impact: null, price_impact_basis: null }
  if (!(effectivePrice > 0)) return { ...out, premium_refused: 'no_quote', price_impact_refused: 'no_quote' }
  // The reference is in token units, as the issuer gives it: no multiplier is applied (peg.mjs's rule).
  if (!(out.reference_usd > 0)) out.premium_refused = 'no_reference'
  else if (spreadWide(ref)) out.premium_refused = 'reference_spread_wide'
  else {
    const ratio = effectivePrice / out.reference_usd
    if (!(ratio > 0) || ratio > MAX_PLAUSIBLE_RATIO || ratio < 1 / MAX_PLAUSIBLE_RATIO) out.premium_refused = 'implausible_vs_reference'
    else out.effective_premium = ratio - 1
  }
  // The impact is measured only against a pool mid read with the quote. Never against the recorder's mid
  // (mid_premium, mid_age_s): that reading is minutes old, and how far the market moved since it was read would be
  // counted as the trade's own impact, either way round: a move up hides a real impact, a move down makes one up.
  const basis = atQuote && PRICE_IMPACT_BASES.includes(atQuote.impact_basis) ? atQuote.impact_basis : null
  if (basis && Number.isFinite(atQuote.pool_price_impact)) {
    out.price_impact = atQuote.pool_price_impact; out.price_impact_basis = basis
    // The mid's block and output where the line names them (Robinhood Chain): check_before_buy reads both.
    if (Number.isSafeInteger(atQuote.mid_block)) out.price_impact_mid_block = atQuote.mid_block
    if (atQuote.mid_out_base_units && typeof atQuote.mid_out_base_units.num === 'string' && typeof atQuote.mid_out_base_units.den === 'string') out.price_impact_mid_out = { ...atQuote.mid_out_base_units }
  } else out.price_impact_refused = 'no_mid_at_quote'
  return out
}

/**
 * The comparison with the caller's limit (or ours), and why there is none when there is none. On Base, a sequencer that
 * is not `up` (down, within its grace hour after coming back, or not read) makes no comparison: sequencer_not_up. On
 * Base no sequencer at all is "not read", never up (pre-merge audit, 09.12: a missing field failed open).
 */
export function premiumCheckOf (premium, { limit, limitSource }, notes, exact = null, sequencer = null, chain = null, market = null) {
  // Alertable (Spec C addendum): whether this gap may be an alarm at all, and why not; the comparison is made either way.
  const o = { limit, limit_source: limitSource, within: null, ...alertabilityOf({ market, stale: notes.includes('reading_stale'), live: liveOf(market, premium.reference_age_s) }) }
  if (premium.effective_premium == null) return { ...o, within_refused: 'no_premium' }
  if ((sequencer || hasSequencer(chain)) && !(sequencer && sequencer.state === 'up')) return { ...o, within_refused: 'sequencer_not_up' }
  if (notes.includes('reference_held_market_closed') || notes.includes('reference_held_market_open')) return { ...o, within_refused: 'reference_held' }
  if (premium.reference_age_s == null) return { ...o, within_refused: 'reference_age_unknown' }
  // Exact arithmetic only, for any limit: a comparison that cannot be made exactly is not made.
  const x = exact ? withinExact({ ...exact, reference: premium.reference_usd, limit }) : null
  if (x == null) return { ...o, within_refused: 'no_premium' }
  // ⚠ A GAP AGAINST A FROZEN REFERENCE IS A CAUTION, NEVER A BLOCK (Spec C, owner 11.12). Outside the regular session the
  //   issuer's price is the last close while the pool trades on: `within` stays the fact it is, and `caution` says why a
  //   gap past the limit decides nothing alone. check_before_buy reads it as unknown (reference_frozen), not deny.
  //   ⚠ BOUNDED (#489 audit): only up to frozenGapCap(limit). Past it the gap is far likelier the pool (thin, or a routed
  //   one) than the market moving while the issuer's price stood still, and the limit holds: within false, no caution,
  //   caution_refused names why, and check_before_buy denies (reference_frozen_gap_too_large).
  if (x === false && isFrozen(market)) {
    const cap = frozenGapCap(limit)
    return Math.abs(premium.effective_premium) <= cap
      ? { ...o, within: x, caution: REFERENCE_FROZEN, caution_cap: cap }
      : { ...o, within: x, caution_cap: cap, caution_refused: FROZEN_GAP_TOO_LARGE }
  }
  return { ...o, within: x }
}

/**
 * How far a gap against a frozen reference may go and still be a caution: max(FROZEN_GAP_CAP_X x the limit,
 * FROZEN_GAP_CAP_MIN). The caution covers what the share itself can move while its issuer's price stands still (a
 * weekend, a holiday, news landing after the close). Three times the caller's own limit keeps the caller's scale; the
 * 10% floor sits at the far end of what a single large US share moves between two sessions, so a default limit is not
 * made stricter than the market. Past the cap the gap is far likelier the pool than the share, and the limit holds.
 */
export const FROZEN_GAP_CAP_X = 3
export const FROZEN_GAP_CAP_MIN = 0.10
export const FROZEN_GAP_TOO_LARGE = 'reference_frozen_gap_too_large'
export const frozenGapCap = (limit) => Math.max(FROZEN_GAP_CAP_X * (Number.isFinite(limit) ? limit : 0), FROZEN_GAP_CAP_MIN)

/** The answer's `market` block (evm/core/stocks/market-block.mjs): the passport's own, else from the clock. */
export const marketOf = (passport, now) => (passport && passport.market && passport.market.session && 'reference_frozen_since' in passport.market ? { session: passport.market.session, reference_frozen_since: passport.market.reference_frozen_since ?? null, note: passport.market.note ?? null }
  : marketBlock(now, { session: passport?.market_now || null, referenceUpdatedAt: passport?.reference?.updated_at ?? null }))

/** The token's B20 transfer rules as the context carries them (docs/b20-transfers-tz.md §4): the state, why, and when. */
export const transfersContext = (t) => (t ? { state: t.state, reason: t.reason ?? null, checked_at: t.checked_at ?? null, age_s: t.age_s ?? null, block: t.block ?? null, source: t.source ?? null,
  // The pause as the chain says it and as the issuer's list says it, when they disagree: a swap meets the chain's.
  pause_chain: t.pause ? t.pause.chain ?? null : null, pause_issuer_list: t.pause ? t.pause.issuer_list ?? null : null, pause_sources_agree: t.pause ? t.pause.agree ?? null : null,
  // Every feature's pause on chain (TRANSFER, MINT, BURN, SEIZE), from a current reading; null when not read.
  pause_features: t.pause && t.pause.features ? { ...t.pause.features } : null, issuer_paused: t.pause ? t.pause.issuer_paused ?? null : null, pause_block: t.pause ? t.pause.features_block ?? null : null } : null)

/** Base's sequencer as the context carries it (evm/core/stocks/chainlink.mjs sequencerOf): null on Robinhood Chain. */
export const sequencerContext = (q) => (q ? { state: q.state, reason: q.reason ?? null, status_since: q.status_since ?? null, grace_until: q.grace_until ?? null, grace_s: q.grace_s ?? null, block: q.block ?? null, source: q.source ?? null } : null)

/** The token's own paused() as the context carries it (Robinhood Chain): the chain's answer, the block, and why there is none. */
export const tokenPauseContext = (t) => (t ? { paused: t.paused === true || t.paused === false ? t.paused : null, block: Number.isSafeInteger(t.block) ? t.block : null, block_time: Number.isSafeInteger(t.block_time) ? t.block_time : null, checked_at: t.checked_at ?? null, source: t.source ?? null, reason: t.reason ?? null } : null)

/** The context block (§5.8). */
export function contextOf (passport, now, { mintedUnknown = false, transfers = null, tokenPause = null, sequencer = null } = {}) {
  const s = passport?.market_now || usEquitySession(now)
  const ref = passport?.reference || null
  const notes = (passport?.notes || []).filter((n) => CONTEXT_NOTES.includes(n))
  if (ref && spreadWide(ref) && !notes.includes('reference_spread_wide')) notes.push('reference_spread_wide')
  if (mintedUnknown) notes.push('minted_unknown')
  const held = notes.includes('reference_held_market_closed') || notes.includes('reference_held_market_open')
  return {
    market: { session: s.session, reason: s.reason ?? null, holiday: s.holiday ?? null, early_close: s.early_close ?? null },
    reference: ref ? { kind: ref.kind ?? null, price_usd: ref.price_usd ?? null, updated_at: ref.updated_at ?? null, age_s: ref.age_s ?? null, held, halted: ref.halted === true, bid: ref.bid ?? null, ask: ref.ask ?? null, spread: ref.spread ?? null } : null,
    notes,
    liquidity: passport?.latest?.liquidity ?? null,
    // Where the issuer gives no price: another issuer's market quote for the same share, for orientation only. No decision,
    // rule or figure of this answer comes from it (evm/core/stocks/registries.mjs); only where there is no usable reference
    // (a Coinbase record without a NAV still carries a reference object, with price_usd null).
    market_quote: !(ref && ref.price_usd > 0) && passport?.latest?.market_quote ? (({ source, price_usd, bid, ask, served_at, age_s, halted }) => ({ source, price_usd, bid: bid ?? null, ask: ask ?? null, served_at: served_at ?? null, age_s: age_s ?? null, halted: halted ?? null }))(passport.latest.market_quote) : null,
    // Base only: null on Robinhood Chain, and wherever the site has no reading to hand in.
    transfers: transfersContext(transfers),
    // Robinhood Chain only: the token contract's own paused(), read at a pinned head for this answer. null on Base (the
    // B20 pause is in transfers) and wherever it was not read.
    token_pause: tokenPauseContext(tokenPause),
    // Base only: whether the sequencer is up, out of its grace hour. Anything else makes every price comparison of this
    // answer and of check_before_buy unknown (sequencer_not_up). null on Robinhood Chain; on Base never null
    // (a site with nothing to read it from says unknown, not_read).
    sequencer: sequencerContext(sequencer),
  }
}

// ── Which quote is the answer on Base (v2.3, docs/simulate-buy-tz.md §3.4) ──────────────────────────────────────────
// Both sources are read; a quote is a price we answer with only when it is fit for the size. Three guards, each a fact
// we computed, never a judgement of the token:
/**
 * The most a single-pool quote may pay over that pool's own mid (slot0, same block), fee included, in basis points:
 * 5%. Past the 3% default premium limit with room for the pool's fee, while a pool that holds real depth on both sides
 * moves far less than that for the sizes this tool takes. A drained one-sided pool moves its price by multiples for a
 * few dollars. Compared in exact integer arithmetic: exactly 5% passes.
 */
export const MAX_POOL_IMPACT_BPS = 500n
export const MAX_POOL_IMPACT = Number(MAX_POOL_IMPACT_BPS) / 10_000
/**
 * The least share of the input the sell-back of the bought tokens must return, in basis points: 90%, so a round trip
 * costs at most 10%. A real pool loses its fee twice and its impact twice on a round trip, a few percent. A pool whose
 * USDC side is thin can quote a fair buy and still pay back a fraction on the way out: the buy then sits near the
 * reference while the tokens cannot be sold near it, and such a quote is not fit for the size (09.12, the landing's
 * live example: a buy close to the pool mid beside a sell-back far under the input; the line was 50% until then).
 */
export const MIN_SELL_BACK_BPS = 9000n
/**
 * The most two fit quotes of the same moment may differ, in basis points of the larger: 2%, four times the default
 * 0.5% slippage. Past it they are not the same market, and the smaller one is a price a route across venues beats by
 * more than any slippage allowance covers, so the smaller is not used.
 */
export const MAX_DIVERGENCE_BPS = 200n
/** The three thresholds as the answer states them beside the quote. */
export const FIT_RULE = Object.freeze({ max_pool_impact: MAX_POOL_IMPACT, min_sell_back_share: Number(MIN_SELL_BACK_BPS) / 10_000, max_divergence: Number(MAX_DIVERGENCE_BPS) / 10_000 })
/**
 * What a line's impact was measured against: its own Aerodrome pool's mid; the mid of the one pool KyberSwap's whole
 * route goes through, against KyberSwap's own output; for a KyberSwap route across pools, KyberSwap's own output
 * against the mid of the Aerodrome pool quoted in the same answer, while that pool passed its own guards
 * (aerodrome_pool_mid); or nothing, when the line is judged by its sell-back and the divergence only.
 */
export const IMPACT_BASES = Object.freeze(['own_pool_mid', 'single_pool_mid', 'aerodrome_pool_mid', 'single_pool_mid_at_head', 'route_mid', 'route_mid_at_head', 'not_measured'])
/** The order a fit line is taken in when more than one is fit: Aerodrome (the buy button opens it), the aggregator, Uniswap. */
const FIT_SOURCES = Object.freeze(['aerodrome', 'kyberswap', 'uniswap'])
/** What a line below the largest fit line by more than the divergence is called: by the line it diverges from. */
const DIVERGES_FROM = Object.freeze({ kyberswap: 'diverges_from_aggregator', aerodrome: 'diverges_from_aerodrome', uniswap: 'diverges_from_uniswap' })

/**
 * The divergence and the choice, over the lines read (`lines`: each source's fitOf; `quotes`: its quote): every fit line
 * more than MAX_DIVERGENCE_BPS below the largest fit one is unfit, named by that one. Then a fit line whose exit was
 * measured goes before one whose exit was not (never the buy alone over a round trip read), in `order`.
 */
function rankLines (lines, quotes, order) {
  const fit = order.filter((src) => lines[src] && lines[src].fit === true)
  if (fit.length > 1) {
    const big = fit.reduce((a, b) => (BigInt(quotes[b].amountOut) > BigInt(quotes[a].amountOut) ? b : a))
    const top = BigInt(quotes[big].amountOut)
    for (const src of fit) {
      if (src === big) continue
      if (BigInt(quotes[src].amountOut) * 10_000n < top * (10_000n - MAX_DIVERGENCE_BPS)) lines[src] = { ...lines[src], fit: false, unfit: [...lines[src].unfit, DIVERGES_FROM[big]] }
    }
  }
  const primary = order.find((src) => lines[src] && lines[src].fit === true && lines[src].exit_measured === true) || order.find((src) => lines[src] && lines[src].fit === true) || null
  const anyRead = order.some((src) => lines[src] && lines[src].fit !== null)
  return { primary, reason: !primary && anyRead ? 'no_fit_quote' : null, lines }
}
/** A Uniswap line's own guards: the impact against its own pool's mid (read at the quote's block), and its sell-back. */
const uniswapLine = (q, sellBack, amountIn) => fitOf({ quote: q, sellBack, amountIn, ratio: q && q.result === 'ok' ? midRatio({ amountIn, amountOut: q.amountOut, mid: q.mid }) : null, basis: 'own_pool_mid' })
const Q192 = 1n << 192n
const SQRT_MIN = 4295128739n, SQRT_MAX = 1461446703485210103287273052203988822378723970342n

/**
 * The effective price over a pool's mid, as an exact fraction [num, den] of bigints: what the mid would give for
 * `amountIn` over what was quoted. The mid's price sqrtPriceX96^2 / 2^192 is token1 per token0 in base units;
 * `zeroForOne` says the input is token0 (the lower address). Null when the mid is not a price.
 */
export function midRatio ({ amountIn, amountOut, mid }) {
  if (!mid || mid.sqrtPriceX96 == null) return null
  let s, a, o
  try { s = BigInt(mid.sqrtPriceX96); a = BigInt(amountIn); o = BigInt(amountOut) } catch (_) { return null }
  if (!(s > SQRT_MIN && s < SQRT_MAX) || !(a > 0n) || !(o > 0n)) return null
  return mid.zeroForOne ? [a * s * s, Q192 * o] : [a * Q192, s * s * o]
}
/** The ratio as an impact for display only (rounded to 1e-12); every decision reads the fraction. */
export const impactOfRatio = (r) => { const x = Number((r[0] * 10n ** 12n) / r[1]) / 1e12 - 1; return Number.isFinite(x) ? x : null }
/** More than MAX_POOL_IMPACT_BPS over the mid, exactly: num / den > 1 + bps / 10,000. */
export const impactOver = (r) => r[0] * 10_000n > r[1] * (10_000n + MAX_POOL_IMPACT_BPS)

/**
 * One source's own guards: the impact against a pool mid (`ratio`, from midRatio; null when there is none to measure),
 * and its sell-back's share of the input. A guard with nothing read is not judged: null never makes a quote unfit, and
 * a sell-back with no route returns nothing, which is under any share. `basis` says what the impact was measured on.
 */
export function fitOf ({ quote, sellBack = null, amountIn, ratio = null, basis = ratio ? 'own_pool_mid' : 'not_measured' }) {
  const none = { fit: null, unfit: [], pool_price_impact: null, impact_basis: null, sell_back_share: null, exit_measured: null }
  if (!quote || quote.result !== 'ok' || !isUnits(quote.amountOut) || !(BigInt(quote.amountOut) > 0n)) return none
  const unfit = []
  const pool_price_impact = ratio ? impactOfRatio(ratio) : null
  if (ratio && impactOver(ratio)) unfit.push('pool_thin')
  let sell_back_share = null
  const a = BigInt(amountIn)
  if (sellBack && sellBack.result === 'ok' && isUnits(sellBack.amountOut) && a > 0n) {
    const back = BigInt(sellBack.amountOut)
    sell_back_share = Number((back * 10_000n) / a) / 10_000
    if (back * 10_000n < a * MIN_SELL_BACK_BPS) unfit.push('sell_back_low')
  } else if (sellBack && sellBack.result === 'no_route') { sell_back_share = 0; unfit.push('sell_back_low') }
  // ⚠ AN EXIT NOT MEASURED IS SAID (core-truth audit, 10.12): a sell-back not read (or not asked) cannot fail the line,
  //   and cannot pass it either. `exit_measured: false` says the fit rests on the buy alone; such a line is the
  //   primary only when no fit line's exit was measured (selectPrimary), and check_before_buy holds on it.
  const exit_measured = sell_back_share != null
  return { fit: unfit.length === 0, unfit, pool_price_impact, impact_basis: ratio ? basis : 'not_measured', sell_back_share, exit_measured }
}

/**
 * How far a pool's mid may sit from the issuer's reference and still be the yardstick for an aggregator's route across
 * pools (aerodrome_pool_mid), both ways: the tokens the mid gives for the input against those the reference gives.
 */
export const MAX_YARDSTICK_BPS = 200n

/**
 * The reference a yardstick is held to: the issuer's price while it is current (not held from an earlier price, no wide
 * or crossed spread), with the token's and the stablecoin's decimals. Null otherwise, and then there is no yardstick.
 */
export function yardstickReference (passport, decimals, stableDecimals) {
  const ref = passport?.reference || null
  const notes = passport?.notes || []
  if (!ref || !(ref.price_usd > 0) || spreadWide(ref) || !Number.isInteger(decimals) || !Number.isInteger(stableDecimals)) return null
  if (notes.includes('reference_held_market_closed') || notes.includes('reference_held_market_open')) return null
  return { price_usd: ref.price_usd, decimals, stable_decimals: stableDecimals }
}

/**
 * Whether a pool's mid is within MAX_YARDSTICK_BPS of the reference, exactly: what the mid gives for `amountIn` over
 * what the reference gives (amountIn / 10^stable_decimals / price_usd tokens). Null when either cannot be read.
 */
export function midNearReference ({ amountIn, mid, reference }) {
  if (!reference) return null
  const r = fracOf(reference.price_usd)
  const m = midRatio({ amountIn, amountOut: '1', mid }) // the mid's output for amountIn, in base units: m[0] / m[1]
  if (!r || !(r[0] > 0n) || !m || !Number.isInteger(reference.decimals) || !Number.isInteger(reference.stable_decimals)) return null
  // (m0 / m1) / (amountIn × 10^d × r1 / (10^sd × r0))
  const num = m[0] * 10n ** BigInt(reference.stable_decimals) * r[0]
  const den = m[1] * BigInt(amountIn) * 10n ** BigInt(reference.decimals) * r[1]
  return num * 10_000n >= den * (10_000n - MAX_YARDSTICK_BPS) && num * 10_000n <= den * (10_000n + MAX_YARDSTICK_BPS)
}

/**
 * The primary quote on Base: each source's own guards first, then, between two that pass them, the divergence: the
 * smaller one, when it is more than MAX_DIVERGENCE_BPS below the larger, is unfit. The primary is Aerodrome while it is
 * fit (the buy button opens it, and a fit KyberSwap line then agrees with it), else KyberSwap while it is fit. A quote
 * read but none fit is `no_fit_quote`: the answer is never `quoted` from an unfit one. With no quote read at all,
 * primary is null and reason null: the caller answers with Aerodrome's own no_route or unknown.
 *
 * KyberSwap never takes Aerodrome's impact: its own output is measured against the mid Aerodrome's pool was read at.
 * When its whole route is that one pool (`singlePool`, from its own route) the basis is single_pool_mid. A route across
 * pools is measured against that mid too (aerodrome_pool_mid: what the buyer pays over the market's mid, read seconds
 * apart in the same answer), but only while Aerodrome's line passed its own guards: a pool that is thin or sells back
 * too little is no yardstick, nor is one whose mid sits more than MAX_YARDSTICK_BPS from the issuer's current reference
 * (`reference`, from yardstickReference), and the route is then not measured (owner, 04.12: an aggregator's better route must not
 * leave check_before_buy's impact rule unknown). Aerodrome failing the divergence alone does not stop it: that only
 * says KyberSwap gives more for the same input, so its price sits under Aerodrome's.
 * @returns {{ primary: 'aerodrome'|'kyberswap'|null, reason: null|'no_fit_quote', lines: object }}
 */
export function selectPrimary ({ aerodrome = null, kyberswap = null, uniswap = null, sells = {}, amountIn, reference = null }) {
  const aeroOk = aerodrome && aerodrome.result === 'ok'
  const aeroRatio = aeroOk ? midRatio({ amountIn, amountOut: aerodrome.amountOut, mid: aerodrome.mid }) : null
  const kyberOk = kyberswap && kyberswap.result === 'ok'
  const onePool = aeroOk && aerodrome.mid && kyberOk && kyberswap.singlePool && kyberswap.singlePool === String(aerodrome.pool || '').toLowerCase()
  const aeroLine = fitOf({ quote: aerodrome, sellBack: sells.aerodrome, amountIn, ratio: aeroRatio, basis: 'own_pool_mid' })
  // Aerodrome's pool is a yardstick only with its mid read and its own guards passed (before the divergence below).
  // And only with that mid near the issuer's reference: a pool parked rich passes its own guards against its own mid.
  const yardstick = Boolean(aeroRatio) && aeroLine.fit === true && aeroOk && midNearReference({ amountIn, mid: aerodrome.mid, reference }) === true
  const kyberRatio = kyberOk && (onePool || yardstick) ? midRatio({ amountIn, amountOut: kyberswap.amountOut, mid: aerodrome.mid }) : null
  const lines = {
    aerodrome: aeroLine,
    kyberswap: fitOf({ quote: kyberswap, sellBack: sells.kyberswap, amountIn, ratio: kyberRatio, basis: onePool ? 'single_pool_mid' : 'aerodrome_pool_mid' }),
  }
  // Uniswap's line (since 10.12), when it was asked: judged on its own pool's mid, like Aerodrome's.
  if (uniswap) lines.uniswap = uniswapLine(uniswap, sells.uniswap, amountIn)
  return rankLines(lines, { aerodrome, kyberswap, uniswap }, FIT_SOURCES)
}

/**
 * The primary where a chain has one line only (Robinhood Chain: KyberSwap): that line's own guards, as selectPrimary
 * applies them on Base. `mid`: the slot0 of the one pool the whole route goes through, read at the quote's own block
 * (apps/simulate/pool-mid.mjs), as { pool, sqrtPriceX96, zeroForOne }; taken only for that same pool (the route's
 * singlePool, or its only pool by id for a v4 pool), and then the impact is measured (single_pool_mid) and pool_thin
 * guards it. Without one the line is judged on its sell-back alone.
 * A mid read at our own head because the quote named no block (`read_at: 'head'`) is single_pool_mid_at_head. A route
 * across pools is measured against its route mid (`route: true`, `mid_out`: what the route's input buys at every leg's
 * mid, pool-mid.mjs routeMid) only when that mid names exactly the route's own pools: route_mid, or route_mid_at_head.
 * Unfit is `no_fit_quote`: the answer is never `quoted` from a line whose tokens sell back for under the share.
 */
/** A route mid that names exactly the quote's own route pools (no more, no fewer): the route's yardstick, else null. */
function routeOfMid (quote, mid) {
  if (!mid || mid.route !== true || !Array.isArray(mid.pools) || !Array.isArray(mid.mid_out) || mid.mid_out.length !== 2) return false
  if (!quote || quote.result !== 'ok' || !Array.isArray(quote.routePools) || !quote.routePools.length) return false
  const a = new Set(quote.routePools.map((x) => String(x).toLowerCase())), b = new Set(mid.pools.map((x) => String(x).toLowerCase()))
  return a.size === b.size && [...a].every((x) => b.has(x))
}
/** The route mid's output over the quoted output, an exact fraction [num, den]; null when either is no positive amount. */
export function routeRatio (amountOut, midOut) {
  let n, d, o
  try { n = BigInt(midOut[0]); d = BigInt(midOut[1]); o = BigInt(amountOut) } catch (_) { return null }
  return n > 0n && d > 0n && o > 0n ? [n, d * o] : null
}

const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a }
/** num/den in lowest terms, as decimal strings. */
const reduced = (n, d) => { const g = gcd(n, d) || 1n; return { num: (n / g).toString(), den: (d / g).toString() } }
export function selectOnly ({ source, quote, sellBack = null, amountIn, mid = null, uniswap = null }) {
  const only = quote && quote.result === 'ok' ? (typeof quote.singlePool === 'string' ? quote.singlePool : Array.isArray(quote.routePools) && quote.routePools.length === 1 ? quote.routePools[0] : null) : null
  const atHead = Boolean(mid) && mid.read_at === 'head'
  const onePool = Boolean(mid) && !mid.route && typeof only === 'string' && only === String(mid.pool || '').toLowerCase()
  const route = !onePool && routeOfMid(quote, mid)
  const ratio = onePool ? midRatio({ amountIn, amountOut: quote.amountOut, mid }) : route ? routeRatio(quote.amountOut, mid.mid_out) : null
  const basis = route ? (atHead ? 'route_mid_at_head' : 'route_mid') : atHead ? 'single_pool_mid_at_head' : 'single_pool_mid'
  const line0 = fitOf({ quote, sellBack, amountIn, ratio, basis })
  // The mid's own block and output, with an impact measured on it (22.12 review): check_before_buy holds a mid read at
  // our head to the dry run's block, and measures the dry run's credit against the same mid output, exactly.
  const line = ratio && line0.impact_basis === basis ? { ...line0, mid_block: Number.isSafeInteger(mid.block_number) ? mid.block_number : null, mid_out_base_units: reduced(ratio[0] * BigInt(quote.amountOut), ratio[1]) } : line0
  if (!uniswap) return { primary: line.fit === true ? source : null, reason: line.fit === false ? 'no_fit_quote' : null, lines: { [source]: line } }
  // Robinhood Chain with Uniswap's line beside the aggregator's (since 10.12, `uniswap`: { quote, sellBack }): each on
  // its own guards, then the divergence and the order of rankLines, as on Base.
  const lines = { [source]: line, uniswap: uniswapLine(uniswap.quote, uniswap.sellBack, amountIn) }
  return rankLines(lines, { [source]: quote, uniswap: uniswap.quote }, [source, 'uniswap'])
}

/**
 * The best exit for one line's tokens (owner via the core-truth audit, 09.12): the same tokens are quoted for sale on
 * every venue we already ask on the chain, and the one that returns the most is the sell-back a holder could take. A
 * thin side of one pool is not the token's exit when another venue takes the tokens back near the price. `own` is the
 * sell-back on the line's own venue, `other` on the other one; with none read as ok, the own venue's answer stands
 * (its no_route stays a fact about that venue, as before). Ties go to the own venue. Every exit read is kept on the
 * answer (`exits`), so a reader sees both when they disagree.
 * @returns {object|null}  the chosen sell-back, with `exits: [...]` of every venue asked
 */
export function bestExit (own, ...others) {
  const okOf = (x) => x && x.result === 'ok' && isUnits(x.amountOut) && BigInt(x.amountOut) > 0n
  // Only exits: anything else handed in (an amount, a null for a venue not asked) is no exit.
  const read = [own, ...others].filter((x) => x && typeof x === 'object')
  if (!read.length) return null
  const ok = read.filter(okOf)
  // ⚠ AN EXIT READ IS NEVER REPLACED BY ONE NOT READ (outside review of #460, 10.12): a thin exit beside a sibling that
  //   timed out or was busy stays the sell-back, so the line stays unfit (sell_back_low) and the lead says the other
  //   venue was not read. Taking the unread one would make a honeypot's thin exit fit whenever the aggregator is slow.
  const best = ok.length ? ok.reduce((a, b) => (BigInt(b.amountOut) > BigInt(a.amountOut) ? b : a)) : (own || read[0])
  return { ...best, exits: read }
}
/**
 * Whether a line's exit through the other venue could change its fit, so is worth an aggregator call (09.12): its own
 * exit was read and falls below the sell-back line (or found no route), and the buy itself is not already over the
 * pool's impact line, which no exit can mend. A wallet the issuer refuses, or an exit not read at all, is not asked
 * elsewhere: neither is a thin side of one pool.
 * @param {object} o
 * @param {object} o.quote     the line's buy quote
 * @param {object|null} o.own  its sell-back on its own venue
 * @param {bigint|string} o.amountIn
 * @param {object|null} [o.mid]  the pool's mid, for the impact line
 */
export function otherExitMatters ({ quote, own, amountIn, mid = null }) {
  if (!quote || quote.result !== 'ok' || !own) return false
  if (own.result === 'ok') {
    if (!isUnits(own.amountOut) || !(BigInt(amountIn) > 0n)) return false
    if (BigInt(own.amountOut) * 10_000n >= BigInt(amountIn) * MIN_SELL_BACK_BPS) return false
  // The issuer's B20 rules refusing this venue's exit (its router or pool) make it no exit: the other venue's decides.
  // A wallet the sender policy refuses is refused on every venue, so it is not asked elsewhere.
  } else if (own.result !== 'no_route' && !(own.result === 'unknown' && own.reason === 'venue_not_allowed_by_issuer')) return false
  const ratio = mid ? midRatio({ amountIn, amountOut: quote.amountOut, mid }) : null
  return !(ratio && impactOver(ratio))
}
/**
 * How far apart two exits may return and still be said as one, as a share of the input: 2%, as two fit buy quotes.
 * Past it the lead names both venues' sell-backs.
 */
export const EXITS_APART = Number(MAX_DIVERGENCE_BPS) / 10_000

const BLOCK_HASH = /^0x[0-9a-f]{64}$/
/**
 * The block a quote was read at, as { number, hash }: on Aerodrome the head every read of the quote was pinned to; null
 * where the source does not say (KyberSwap's API names no block) or either half is not well formed.
 */
export function blockOf (q) {
  const n = q ? q.block_number : null, h = q ? q.block_hash : null
  return Number.isSafeInteger(n) && n >= 0 && typeof h === 'string' && BLOCK_HASH.test(h) ? { number: n, hash: h } : null
}

/** A quote adapter's answer as the `quote` block: amounts in base units become numbers here, and only here. */
function quoteBlock (q, { decimals, usd, slippageBps, now }) {
  const head = { result: q?.result || 'unknown', source: q?.source ?? null }
  const t = q?.quotedAt ?? null
  const age = t != null ? Math.max(0, Math.round((now - t) / 1000)) : null
  const times = { quoted_at: t != null ? new Date(t).toISOString() : null, age_s: age, valid_for_s: age != null ? Math.max(0, QUOTE_TTL_S - age) : null, cached: Boolean(q?.cached), block: blockOf(q) }
  const empty = { tokens_out: null, tokens_out_base_units: null, decimals: Number.isInteger(decimals) ? decimals : null, effective_price_usd: null, min_received: null, min_received_base_units: null, slippage_bps: slippageBps, gas: { units: null, usd: null, basis: null }, route: q?.route ?? null }
  if (head.result !== 'ok') return { ...head, ...(head.result === 'unknown' ? { reason: q?.reason || 'aggregator_unavailable' } : head.result === 'no_route' && q?.reason === 'token_unknown_to_aggregator' ? { reason: q.reason } : {}), ...times, ...empty }
  // The adapter checked the amounts; this is the last line: no number from guessed decimals, no zero, no NaN price.
  if (!Number.isInteger(decimals)) return { ...head, result: 'unknown', reason: 'decimals_unavailable', ...times, ...empty }
  if (!isUnits(q.amountOut) || !(BigInt(q.amountOut) > 0n)) return { ...head, result: 'unknown', reason: 'quote_empty', ...times, ...empty }
  const tokens = human(q.amountOut, decimals)
  const min = minReceived(q.amountOut, slippageBps)
  return { ...head, ...times, tokens_out: tokens, tokens_out_base_units: q.amountOut, decimals, effective_price_usd: usd / tokens,
    min_received: human(min.toString(), decimals), min_received_base_units: min.toString(), slippage_bps: slippageBps,
    gas: { units: Number.isFinite(q.gasUnits) ? q.gasUnits : null, usd: Number.isFinite(q.gasUsd) ? q.gasUsd : null, basis: GAS_BASES.includes(q.gasBasis) ? q.gasBasis : null }, route: q.route ?? null }
}

function exitBlock (s, { stableDecimals, usd }) {
  const head = { result: s?.result || 'unknown', source: s?.source ?? null, quoted_at: s?.quotedAt != null ? new Date(s.quotedAt).toISOString() : null, block: blockOf(s), tokens_in_base_units: s?.amountIn ?? null }
  if (head.result !== 'ok') return { ...head, ...(head.result === 'unknown' ? { reason: s?.reason || 'aggregator_unavailable' } : head.result === 'no_route' && s?.reason === 'token_unknown_to_aggregator' ? { reason: s.reason } : {}), usd_back: null, round_trip_cost: null }
  if (!isUnits(s.amountOut) || !(BigInt(s.amountOut) > 0n)) return { ...head, result: 'unknown', reason: 'quote_empty', usd_back: null, round_trip_cost: null }
  const back = human(s.amountOut, stableDecimals)
  return { ...head, usd_back: back, round_trip_cost: 1 - back / usd }
}
// The sell-back said in the answer: the best exit for the quote's tokens (bestExit), its venue in `source`, the venue
// of the tokens it sells in `tokens_of` (the quote's), and every venue asked in `exits`, each with its own numbers.
function sellBackBlock (s, { stableDecimals, usd, now, buyOk, tokensOf = null }) {
  if (!buyOk) return { result: 'unknown', reason: 'no_buy_quote', source: null, quoted_at: null, block: null, tokens_in_base_units: null, usd_back: null, round_trip_cost: null }
  const main = exitBlock(s, { stableDecimals, usd })
  const exits = Array.isArray(s?.exits) && s.exits.length ? s.exits.filter((x) => x && QUOTE_SOURCES.includes(x.source)).map((x) => exitBlock(x, { stableDecimals, usd })) : null
  return { ...main, tokens_of: tokensOf, ...(exits ? { exits } : {}) }
}

const VENUE_WORDS = Object.freeze({ aerodrome: 'Aerodrome', kyberswap: 'KyberSwap', uniswap: 'Uniswap' })
/**
 * The sell-back in the lead: its venue named, and the buy's when they differ; the other venue's own exit too when the two
 * returns are more than EXITS_APART of the input apart, so a thin side of one pool is seen beside the exit taken.
 */
export function sellBackWords (sb, usdIn) {
  const via = VENUE_WORDS[sb.source] ? ` via ${VENUE_WORDS[sb.source]}` : ''
  const leg = sb.tokens_of && sb.source && sb.tokens_of !== sb.source && VENUE_WORDS[sb.tokens_of] ? ` (bought via ${VENUE_WORDS[sb.tokens_of]}, sell-back via ${VENUE_WORDS[sb.source]}: the better exit)` : ''
  let s = `The sell-back of those tokens, quoted now${via}, returns ${usdWords(sb.usd_back)}${leg}.`
  const other = (sb.exits || []).find((x) => x.source !== sb.source && x.result === 'ok' && Number.isFinite(x.usd_back))
  if (other && Number.isFinite(usdIn) && usdIn > 0 && Math.abs(sb.usd_back - other.usd_back) / usdIn > EXITS_APART) s += ` ${VENUE_WORDS[other.source]} would return ${usdWords(other.usd_back)} for the same tokens.`
  // The other venue asked and not read: said, so a thin exit is not read as the only one there is.
  const unread = (sb.exits || []).find((x) => x.source !== sb.source && VENUE_WORDS[x.source] && x.result === 'unknown')
  if (unread && unread.reason === 'venue_not_allowed_by_issuer') s += ` The issuer's B20 rules on chain refuse ${VENUE_WORDS[unread.source]}'s exit for the same tokens.`
  else if (unread) s += ` ${VENUE_WORDS[unread.source]}'s exit for the same tokens was not read${typeof unread.reason === 'string' && /^[a-z_]{1,40}$/.test(unread.reason) ? ` (${unread.reason})` : ''}.`
  return s
}

// The wallet is never written into the sentence, not even shortened: it is the caller's, and the answer's JSON already
// holds what they sent.
const short = () => 'the wallet'
const usdWords = (x) => (x == null ? null : x >= 1 ? '$' + x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '$' + x.toPrecision(4))
const usd0 = (x) => '$' + Math.round(x).toLocaleString('en-US')
const tokWords = (x) => (x >= 0.0001 ? x.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 }) : x.toPrecision(4))
const pctWords = (x) => (Math.abs(x) * 100).toFixed(2) + '%'
const secsAgo = (s) => (s == null ? 'at an unknown time' : s === 0 ? 'just now' : s === 1 ? '1 second ago' : `${s} seconds ago`)
export function ageWords (s) {
  if (s == null) return 'at an unknown time'
  if (s < 90) return `${s} s ago`
  if (s < 5400) return `${Math.round(s / 60)} min ago`
  if (s < 172800) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} days ago`
}
const SESSION = Object.freeze({ regular: 'open', pre: 'in pre-market', post: 'in after-hours', closed: 'closed', unknown: 'not known (calendar unknown)' })
const REVERT_WORDS = Object.freeze({
  token_rule: 'the stock token\'s own transfer rule refused the transfer to this wallet',
  issuer_policy: 'the issuer\'s B20 transfer policy, read from Base, refuses this transfer',
  stable_blocklist: 'the stable refused this wallet (its blocklist)',
  min_out: 'the route\'s price moved past the slippage between the quote and this run',
})
const OVERRIDE_WORDS = (stable) => ({ stable_balance: `the ${stable}`, stable_allowance: 'the approval', native_balance: 'the gas' })
const list = (xs) => (xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1])

/**
 * The lead sentence: the verdict, the market and the reference's state before any number, then the numbers (§7).
 * `session: false` leaves out the lines about the US session (the session's own line, "US market: ...", and the
 * reference held from an earlier price) and keeps every number: the landing's live example (owner, 12.12), where the
 * session is said per token on the pages that show one. Every answer of the API and MCP keeps them.
 */
/** What the sentence says in place of a symbol it does not take (see leadOf); capitalised where it opens a sentence. */
export const SYMBOL_IN_JSON = 'this token (symbol in verdict.symbol)'

export function leadOf (a, opts) {
  return leadWords(a, opts).replace(/(^|[.:] )this token \(symbol in verdict\.symbol\)/g, (m, p) => p + 'T' + m.slice(p.length + 1))
}

function leadWords (a, { session = true } = {}) {
  const C = CHAINS[a.chain]
  // The symbol is the issuer's, as its list or the contract gives it: it enters the sentence only when it is made of the
  // plain characters a ticker uses (sentenceSymbol, the check verify_stock_tokens' sentence makes); otherwise the
  // sentence names where it is, and the symbol stays in the JSON as data. So does the symbol a look-alike imitates.
  const v0 = a.verdict || {}
  const imitates = sentenceSymbol(v0.impostor?.imitates_symbol)
  const v = { ...v0, symbol: sentenceSymbol(v0.symbol) || SYMBOL_IN_JSON, impostor: v0.impostor ? { ...v0.impostor, imitates_symbol: imitates } : v0.impostor }
  // The list the verdict is from: the chain's own issuer's, or another issuer's that names the address (Ondo on
  // Robinhood Chain). Never the chain's own name for a contract only another list holds.
  const coIssuer = v.listed === true && typeof v.issuer === 'string' && v.issuer !== ISSUER_OF_CHAIN[a.chain]
  const who = coIssuer ? (Object.hasOwn(ISSUER, v.issuer) ? ISSUER[v.issuer] : 'another issuer') : ISSUER[ISSUER_OF_CHAIN[a.chain]]
  const tail = 'Facts with their time and source, not advice.'
  if (a.outcome === 'refused') {
    const r = v.reason
    if (r === 'ticker_not_exact') return `No issuer-listed token on ${C.name} has exactly that ticker or ISIN; ${(v.candidates || []).length} match by company name or ticker prefix instead (listed in verdict.candidates). Name one by its address. No quote was made.`
    if (r === 'ticker_ambiguous') return `${(v.candidates || []).length} issuer-listed tokens on ${C.name} have exactly that ticker or ISIN (listed in verdict.candidates); none is picked for you. Name one by its address. No quote was made.`
    if (r === 'impostor') {
      const what = v.impostor && v.impostor.imitates_symbol ? `copies ${v.impostor.imitates_symbol}` : `copies the way ${who} names its stock tokens`
      return `${v.address} is not on ${who}'s list on ${C.name} and ${what}; ${v.use_instead ? `the listed contract is ${v.use_instead}` : 'no listed contract is named for it now'}. No quote was made.`
    }
    if (r === 'not_listed') return `${v.address}: ${v.coverage_note || `not in the ${who} registry on ${C.name}; another issuer's token would not be in it either.`} No quote was made.`
    if (r === 'not_minted') return `${v.symbol} on ${C.name} is on ${who}'s list but not minted on this chain yet, so there is no pool. No quote was made.`
    if (r === 'paused') return `${v.symbol} on ${C.name} is on ${who}'s list and paused by the issuer (verdict.paused), so a swap would revert. No quote was made.`
    if (r === 'transfers_paused' && a.context?.token_pause?.paused === true) return `${v.symbol} on ${C.name} is on ${who}'s list, and the token contract says it is paused (paused(), read from ${C.name} at block ${a.context.token_pause.block}), so a swap would revert. No quote was made.`
    if (r === 'issuer_paused') { const fs = Object.entries(a.context?.transfers?.pause_features || {}).filter(([f, x]) => x === true && f !== 'TRANSFER').map(([f]) => f); return `${v.symbol} on ${C.name} is on ${who}'s list, and the issuer has paused ${fs.length ? fs.join(' and ') : 'a feature'} on chain (isPaused, read from ${C.name}${a.context?.transfers?.pause_block != null ? ' at block ' + a.context.transfers.pause_block : ''}), as it does during a corporate action. No quote was made.` }
    if (r === 'transfers_paused') return `${v.symbol} on ${C.name} is on ${who}'s list, and its transfers are paused on chain (isPaused(TRANSFER), read from ${C.name} ${ageWords(a.context?.transfers?.age_s ?? null)}), so a swap would revert. No quote was made.`
    return `${v.symbol} on ${C.name} is on ${who}'s list, but whether the issuer has paused it could not be read. No quote was made.`
  }
  // Spec C: outside the regular session the session's plain line comes first, before any price or gap.
  const parts = [...(session && a.market && a.market.note ? [a.market.note] : []), `${v.symbol} on ${C.name} is on ${who}'s list.`]
  const ctx = a.context || {}
  if (session) parts.push(`US market: ${SESSION[ctx.market?.session] || SESSION.unknown}.`)
  if (session && ctx.reference?.held) parts.push(`${who}'s reference is held from an earlier price (updated ${ageWords(ctx.reference.age_s)}), so the limit is not compared.`)
  if (ctx.notes?.includes('trading_halted')) parts.push('The issuer reports trading in the share as halted.')
  const tr = ctx.transfers
  if (tr && tr.pause_sources_agree === false) parts.push(`On ${C.name} the chain says transfers are ${tr.pause_chain ? 'paused' : 'not paused'} and ${who}'s list says ${tr.pause_issuer_list ? 'paused' : 'not paused'}; a swap meets the chain's.`)
  if (tr && tr.state === 'restricted') parts.push(`The issuer's B20 rules on ${C.name} restrict this token's transfers (${tr.reason}, read ${ageWords(tr.age_s)}).`)
  else if (tr && tr.state === 'unknown') parts.push(`The token's on-chain transfer rules could not be read (${tr.reason}).`)
  if (ctx.liquidity?.thin) parts.push(`The deepest pool we recorded is thin (${ctx.liquidity.deepest_pool_usd == null ? 'no depth read' : 'about ' + usd0(ctx.liquidity.deepest_pool_usd)}, below the ${usd0(ctx.liquidity.thin_below_usd)} we call thin), so the size moves the price.`)
  // The life of the token's pools (evm/core/stocks/pool-life.mjs): a pool that drained, halved or vanished in the last
  // 24 hours is said, newest first, at most two; the depth above is after it.
  const pe = Array.isArray(ctx.liquidity?.pool_events_24h) ? ctx.liquidity.pool_events_24h.slice().reverse() : []
  if (pe.length) parts.push(`In the last 24 hours ${pe.slice(0, 2).map((e) => `${e.token_deepest ? 'its deepest pool' : 'a pool'} ${e.event === 'gone' ? 'vanished' : e.event === 'drained' ? 'drained' : 'lost half its depth'} (${e.before_usd == null ? '?' : usd0(e.before_usd)}${e.after_usd == null ? '' : ' to ' + usd0(e.after_usd)}, at ${String(e.at).slice(11, 16)} UTC ${String(e.at).slice(0, 10)})`).join(', and ')}${pe.length > 2 ? `, and ${pe.length - 2} more` : ''}: depth can leave as fast again.`)
  const q = a.quote
  const venue = q.source === 'aerodrome' ? 'Aerodrome, one pool' : q.source === 'uniswap' ? 'Uniswap, one pool' : 'KyberSwap'
  if (a.outcome === 'checked' && q.reason === 'venue_not_allowed_by_issuer') {
    parts.push(`The issuer's B20 rules on chain refuse the ${q.source === 'aerodrome' ? 'Aerodrome router or pool' : q.source === 'uniswap' ? 'Uniswap router or pool' : 'router'} this quote would use, so there is no ${VENUE_WORDS[q.source] || 'KyberSwap'} price for ${usdWords(a.amount_in.usd)}.`)
  } else if (a.outcome === 'checked' && q.reason === 'no_fit_quote') {
    parts.push(`No quote read for ${usdWords(a.amount_in.usd)} of ${C.stable} is fit to answer with (the lines that follow say why), so there is no price for this size.`)
  } else if (a.outcome === 'checked' && q.reason === 'route_unverified') {
    // Not an outage: the aggregator's route for this size has a shape we do not check, and asking again for the same
    // size will usually get the same shape. Said so, so an agent does not retry it as a passing failure.
    parts.push(`The aggregator's route for ${usdWords(a.amount_in.usd)} of ${C.stable} splits through other tokens and joins again, a route we do not check, so there is no price for this size. A smaller amount is more likely to get a route we check.`)
  } else if (a.outcome === 'checked') {
    parts.push(q.result === 'no_route'
      ? `No route was found for ${usdWords(a.amount_in.usd)} of ${C.stable} on ${q.source === 'aerodrome' ? 'Aerodrome\'s pools' : q.source === 'uniswap' ? 'Uniswap\'s pools' : 'the aggregator'}, so there is no price for this size.`
      : `No quote could be read from ${q.source === 'aerodrome' ? 'Aerodrome\'s quoter' : q.source === 'uniswap' ? 'Uniswap\'s quoter' : 'the aggregator'} right now (${q.reason}), so there is no price for ${usdWords(a.amount_in.usd)}.`)
  } else {
    const p = a.premium, pc = a.premium_check
    let s = `${usdWords(a.amount_in.usd)} of ${C.stable} would get ${tokWords(q.tokens_out)} ${v.symbol} at an effective ${usdWords(q.effective_price_usd)} each, quoted ${secsAgo(q.age_s)}${q.block ? ` at block ${q.block.number}` : ''} (${venue})`
    if (p.effective_premium != null) {
      s += `: ${pctWords(p.effective_premium)} ${p.effective_premium >= 0 ? 'above' : 'below'} ${who}'s reference of ${usdWords(p.reference_usd)} (updated ${ageWords(p.reference_age_s)})`
      const lim = `the ${pctWords(pc.limit)} ${pc.limit_source === 'caller' ? 'limit you gave' : 'default limit'}`
      s += pc.within === true ? `, within ${lim}.` : pc.within === false && pc.caution === REFERENCE_FROZEN ? `, outside ${lim}, against a reference frozen since the close: a caution (${REFERENCE_FROZEN}), not a block.` : pc.within === false ? `, outside ${lim}.` : `; it is not compared with ${lim} (${pc.within_refused}).`
    } else {
      s += `; no premium over ${who}'s reference is computed (${p.premium_refused}).`
      // For orientation only, and said so: another issuer's quote, never the reference, and nothing here uses it.
      const mq = ctx.market_quote
      if (p.premium_refused === 'no_reference' && mq && mq.price_usd > 0) {
        const when = Number.isFinite(mq.age_s) && mq.age_s >= 0 ? `served ${ageWords(mq.age_s)}` : 'serve time unknown'
        s += ` For orientation only: Robinhood's mid for the same share is ${usdWords(mq.price_usd)} per token (${when}${mq.halted === true ? ', and Robinhood reports the share halted: the quote is frozen' : ''}); not ${who}'s price, and no check here uses it.`
      }
    }
    parts.push(s)
    const sb = a.sell_back
    if (a.quote && a.quote.fit === true && a.quote.exit_measured === false) parts.push('Its fit rests on the quote alone: no sell-back of those tokens was measured, so the round trip is not known.')
    parts.push(sb.result === 'ok' ? sellBackWords(sb, a.amount_in.usd) : sb.reason === 'wallet_not_allowed_by_issuer' ? 'The issuer\'s B20 sender policy on chain refuses this wallet, so no sell-back is quoted for it.' : sb.reason === 'venue_not_allowed_by_issuer' ? 'The issuer\'s B20 rules on chain refuse the router the sell-back would use, so no sell-back is quoted.' : sb.result === 'no_route' ? 'No route was found for the sell-back of those tokens.' : `No sell-back quote could be read (${sb.reason}).`)
  }
  // The other lines. A line that is not the price is never said with a price of its own: its tokens, and why not.
  const notUsed = (l) => (l.fit === false ? `; it is not used as the price (${l.unfit.join(', ')})` : '')
  const ae = a.venues?.aerodrome
  if (ae && ae.result !== undefined) {
    if (ae.result === 'ok') {
      const primaryOk = q.result === 'ok' && q.tokens_out_base_units != null
      const less = primaryOk && BigInt(ae.tokens_out_base_units) < BigInt(q.tokens_out_base_units)
      const far = less && BigInt(ae.tokens_out_base_units) * 2n < BigInt(q.tokens_out_base_units)
      parts.push(less
        ? `Aerodrome's best single pool would give ${far ? 'far ' : ''}less for the same amount, ${tokWords(ae.tokens_out)} ${v.symbol}, so its quote is not the price here (${ae.unfit.join(', ') || 'smaller'}).`
        : `Aerodrome's best single pool would give ${tokWords(ae.tokens_out)} ${v.symbol} for the same amount${notUsed(ae)}.`)
    } else if (ae.reason === 'venue_not_allowed_by_issuer') parts.push('The issuer\'s B20 rules on chain refuse the Aerodrome router or pool, so its line is not used.')
    else if (ae.result === 'no_route') parts.push('Aerodrome\'s pools have no route for this size.')
    else if (ae.reason === 'venue_unconfirmed') parts.push('The token\'s pools on Base sit in a pool factory whose quoter is not confirmed, so Aerodrome\'s line is not read (venue_unconfirmed).')
    else if (ae.reason === 'venue_unsupported') parts.push('The token trades on a venue Aerodrome\'s quoter does not cover (Uniswap v4), so Aerodrome\'s line has no quote (venue_unsupported).')
    else parts.push(`Aerodrome's line could not be read (${ae.reason}).`)
  }
  const k = a.venues?.kyberswap
  if (k && k.reason === 'venue_not_allowed_by_issuer') parts.push('The issuer\'s B20 rules on chain refuse KyberSwap\'s router, so its line was not asked.')
  else if (k) parts.push(k.result === 'ok' ? `KyberSwap, across venues, quotes ${tokWords(k.tokens_out)} ${v.symbol} for the same amount${k.same_route ? ', through the same pool' : ''}${notUsed(k)}.` : `KyberSwap's line could not be read (${k.result === 'no_route' ? 'no route' : k.reason}).`)
  // Uniswap's line (since 10.12): its best single pool, v3 or hookless v4.
  const un = a.venues?.uniswap
  if (un && un.reason === 'venue_not_allowed_by_issuer') parts.push('The issuer\'s B20 rules on chain refuse the Uniswap router or pool, so its line is not used.')
  else if (un) parts.push(un.result === 'ok' ? `Uniswap's best single pool would give ${tokWords(un.tokens_out)} ${v.symbol} for the same amount${notUsed(un)}.` : un.result === 'no_route' ? 'Uniswap\'s pools have no route for this size.' : `Uniswap's line could not be read (${un.reason}).`)
  const sim = a.simulation
  if (sim) {
    const w = short(sim.wallet)
    const words = OVERRIDE_WORDS(C.stable)
    const lacks = (sim.simulated_with || []).map((x) => words[x])
    const at = sim.head_block != null ? ` at block ${sim.head_block}` : ''
    if (sim.result === 'would_revert' && sim.reason === 'wallet_not_allowed_by_issuer') parts.push(`The issuer's B20 receiver policy on ${C.name} refuses ${w}${at}, so a swap to it would revert; no dry run was needed.`)
    else if (sim.result === 'would_succeed') parts.push(lacks.length ? `As ${w} stands it lacks ${list(lacks)}; with ${lacks.length === 1 ? 'that' : 'those'} supplied, the simulated swap did not revert${at}.` : `The simulated swap from ${w} did not revert${at}.`)
    else if (sim.result === 'would_revert') parts.push(`${lacks.length ? `As ${w} stands it lacks ${list(lacks)}; with ${lacks.length === 1 ? 'that' : 'those'} supplied, the` : `The`} simulated swap from ${w} reverted${at}: ${REVERT_WORDS[sim.revert?.kind] || 'for a reason we could not attribute'}.`)
    else parts.push(`The simulated swap from ${w} could not be judged (${sim.reason}).`)
    const sellWords = sellLegWords(sim.sell_leg, sim.result)
    if (sellWords) parts.push(sellWords)
  }
  const sizeWords = sizesWords(a.sizes)
  if (sizeWords) parts.push(sizeWords)
  parts.push(tail)
  return parts.join(' ')
}

/**
 * The whole answer. Every input is what the orchestration read; nothing here fetches.
 * @param {object} o
 * @param {object} o.input          parseInput's input
 * @param {object} [o.verify]       the verify body, as verify_stock_tokens returns it (null for a ticker refusal)
 * @param {object} [o.listProof]    data.listProof(chain, snapshot)
 * @param {object} [o.passport]     the passport body (listed tokens only)
 * @param {object} [o.current]      the issuer's record in the verified snapshot ({ paused }), for the pause
 * @param {string} [o.refusal]      a refusal reason (refusalOf or resolveTicker)
 * @param {object[]} [o.candidates] a ticker refusal's candidates
 * @param {string} [o.query]        the caller's token as given (data, never in the sentence)
 * @param {object} [o.quote]        the primary quote adapter's answer
 * @param {object} [o.sellBack]     the sell-back's
 * @param {object|object[]} [o.second] the other lines on Base: KyberSwap beside Aerodrome, or Aerodrome beside KyberSwap
 * @param {object} [o.selection]    selectPrimary's answer (Base): each line's fitness; the quote must be its fit primary
 * @param {object} [o.simulation]   sim-evm's block, or null without a wallet
 * @param {object} o.stable         { symbol, address, decimals }
 * @param {number|null} [o.decimals] the token's decimals as read from the chain
 * @param {object} [o.links]        { passport, docs, aerodrome }
 * @param {object} [o.transfers]    the token's B20 transfer rules (evm/core/stocks/b20.mjs transfersOf), Base only
 * @param {object} [o.tokenPause]   the token's own paused() (apps/simulate/pool-mid.mjs tokenPause), Robinhood Chain only
 * @param {object} [o.sequencer]    Base's sequencer (evm/core/stocks/chainlink.mjs sequencerOf), Base only
 * @param {number} o.now
 */
export function assemble ({ input, verify = null, listProof = null, passport = null, current = null, refusal = null, candidates = null, query = null, quote = null, sellBack = null, second = null, simulation = null, sizes = null, stable, decimals = null, links = {}, transfers = null, tokenPause = null, sequencer = null, selection = null, now }) {
  const base = { summary: '', outcome: 'refused', generated_at: new Date(now).toISOString(), chain: input.chain, not_trading_signal: true, disclaimer: DISCLAIMER, query: query ?? input.token }
  const amountIn = { usd: input.usd, asset: stable.symbol, address: stable.address, base_units: BigInt(Math.round(input.usd * 100)) * 10n ** BigInt(stable.decimals) / 100n + '', stable_assumed_usd: 1 }
  const verdict = verify
    ? { ...verify, use_instead: verify.impostor && verify.impostor.listed_address ? verify.impostor.listed_address : null, list_proof: listProof ?? null }
    : { listed: null, address: null, symbol: null, impostor: null, use_instead: null, list_proof: listProof ?? null }
  if (verify && verify.impostor) verdict.untrusted_text = UNTRUSTED_TEXT_NOTE
  const why = refusal || refusalOf(verify, passport, current)
  if (why) {
    // A refusal is assembled without a quote, whatever the caller handed in: a look-alike is never priced (§0.1).
    const a = { ...base, outcome: 'refused', verdict: { ...verdict, reason: why, ...(candidates ? { candidates } : {}), ...(why === 'paused' ? { paused: (current || passport.issuer).paused } : {}) },
      amount_in: amountIn, quote: null, premium: null, premium_check: null, sell_back: null, venues: null,
      context: contextOf(passport, now, { transfers, tokenPause, sequencer }), market: marketOf(passport, now), links: { passport: links.passport ?? null, docs: links.docs ?? null } }
    Object.assign(a, codeFields(simulationCodeOf(a.outcome)))
    a.summary = leadOf(a)
    return a
  }
  const mintedUnknown = passport.issuer.minted == null
  const context = contextOf(passport, now, { mintedUnknown, transfers, tokenPause, sequencer })
  const market = marketOf(passport, now)
  // A quote handed in that its selection does not call fit is not the price: it becomes a line, and the quote no_fit_quote.
  if (selection && quote && quote.result === 'ok' && !(selection.lines && selection.lines[quote.source] && selection.lines[quote.source].fit === true)) {
    second = [quote, ...(Array.isArray(second) ? second : second ? [second] : [])]
    quote = { result: 'unknown', reason: 'no_fit_quote', source: null, quotedAt: null }
  }
  const q = quoteBlock(quote, { decimals, usd: input.usd, slippageBps: input.slippageBps, now })
  const ok = q.result === 'ok'
  const premium = premiumOf(ok ? q.effective_price_usd : null, passport, now, ok && selection && selection.lines ? selection.lines[q.source] ?? null : null)
  const premiumCheck = premiumCheckOf(premium, { limit: input.maxPremium, limitSource: input.limitSource }, context.notes, ok ? { usd: input.usd, amountOut: q.tokens_out_base_units, decimals } : null, sequencer, input.chain, market)
  const sb = sellBackBlock(sellBack, { stableDecimals: stable.decimals, usd: input.usd, now, buyOk: ok, tokensOf: ok ? q.source : null })
  const venues = {}
  if (links.aerodrome) venues.aerodrome = { link: links.aerodrome }
  // The fitness of each line (Base, v2.3 §3.4): said beside its numbers, with the rule's thresholds on the quote.
  const fitFields = (src) => (selection && selection.lines && selection.lines[src] ? { ...selection.lines[src] } : {})
  // The lines that are not the primary: KyberSwap beside Aerodrome, Aerodrome beside KyberSwap, or both when none is fit.
  for (const s of (Array.isArray(second) ? second : second ? [second] : [])) {
    if (!s || !QUOTE_SOURCES.includes(s.source)) continue
    const k = quoteBlock(s, { decimals, usd: input.usd, slippageBps: input.slippageBps, now })
    venues[s.source] = { ...(venues[s.source] || {}), result: k.result, ...(k.reason ? { reason: k.reason } : {}), quoted_at: k.quoted_at, cached: k.cached, block: k.block, tokens_out: k.tokens_out, tokens_out_base_units: k.tokens_out_base_units,
      effective_price_usd: k.effective_price_usd, more_than_primary: ok && k.result === 'ok' ? (BigInt(k.tokens_out_base_units) > BigInt(q.tokens_out_base_units) ? true : BigInt(k.tokens_out_base_units) < BigInt(q.tokens_out_base_units) ? false : null) : null,
      same_route: Boolean(s.samePool), gas: k.gas, route: k.route, untrusted_text: UNTRUSTED_TEXT_NOTE, ...fitFields(s.source) }
  }
  const fitOfQuote = selection ? { ...(q.source && selection.lines[q.source] ? selection.lines[q.source] : { fit: null, unfit: [], pool_price_impact: null, impact_basis: null, sell_back_share: null, exit_measured: null }), fit_rule: { ...FIT_RULE } } : {}
  // `quoted` only from a fit primary: an unfit line never reaches here as the quote (selectPrimary), and this holds it.
  const quotedOk = ok && (!selection || fitOfQuote.fit === true)
  const a = { ...base, outcome: quotedOk ? 'quoted' : 'checked', verdict, amount_in: amountIn, quote: { ...q, ...(q.route ? { untrusted_text: UNTRUSTED_TEXT_NOTE } : {}), ...fitOfQuote }, premium, premium_check: premiumCheck, sell_back: sb, venues,
    ...(simulation ? { simulation } : {}),
    // Every leg on its own (simulate-legs.mjs), and the sizes beside the one asked (apps/simulate/sizes.mjs): additive.
    legs: legsOf({ q: { ...q, ...fitOfQuote }, sb, rawQuote: ok ? quote : null, rawSell: sellBack, simulation, amountIn: amountIn && amountIn.base_units }),
    ...(sizes ? { sizes } : {}), context, market, links: { passport: links.passport ?? null, docs: links.docs ?? null } }
  Object.assign(a, codeFields(simulationCodeOf(a.outcome)))
  a.summary = leadOf(a)
  return a
}
