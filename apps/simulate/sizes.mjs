// @ts-check
// apps/simulate/sizes.mjs: simulate_buy at more than one size (owner, 09.12): a small reference size beside the one asked,
// so the part of the round trip that grows with size (the pool's impact) is told apart from the part that does not
// (fees, a token's tax), and the largest size that still fits the quote rule, `max_fit_usd`, found by a few bounded
// probes. "Fine at $X, not at $Y", as honeypot.is' maxBuy and ChainK9's four sizes say it.
//
// ⚠ BOUNDED, AND NEVER MORE OF THE SHARED AGGREGATOR THAN IT ALLOWS. A probe is one buy quote and its sell-back on the
//   line's own venue. On Aerodrome both are RPC reads (no outside API), and at most MAX_RPC_PROBES are made. On KyberSwap
//   each probe costs two aggregator calls: at most MAX_AGGREGATOR_CALLS for the reference and the search together, each
//   through the same per-second, per-client permit as every other call of the answer. A probe refused for that
//   (aggregator_busy) ends the search: what was found is said, with `complete: false`.
// ⚠ A PROBE IS A QUOTE, NOT A DRY RUN. Only the size asked is run from the wallet; the other sizes say what the venue
//   quotes. The rule they are held to is the quote rule (FIT_RULE): the sell-back returns at least its share of the
//   input, and where the pool's own mid was read, the buy pays at most its impact over it.

import { MIN_SELL_BACK_BPS, MAX_POOL_IMPACT } from '../../evm/core/stocks/simulate.mjs'

/**
 * One size quoted on the line's venue: a buy quote and its sell-back. `back` is what the sell-back returns, in dollars.
 * @typedef {object} ProbeQuote
 * @property {string} result             ok | no_route | unknown
 * @property {string | null} [reason]
 * @property {number | null} [back]
 * @property {number | null} [impact]    the buy's pool impact over the pool's own mid, null when the mid was not read
 * @property {number} [aggregatorCalls]  what the probe really spent of the aggregator budget
 */
/**
 * The size asked, already quoted by the answer.
 * @typedef {object} AskedSize
 * @property {number} usd
 * @property {string} result
 * @property {number | null} [back]
 * @property {number | null} [impact]
 */
/**
 * One probe as the answer says it.
 * @typedef {object} Probe
 * @property {number} usd
 * @property {string} result
 * @property {string} [reason]
 * @property {number | null} round_trip_cost
 * @property {number | null} pool_price_impact
 * @property {boolean | null} fit       null when the size could not be read
 * @property {string[]} unfit           which part of the quote rule it failed
 */
/**
 * The sizes block of the answer.
 * @typedef {object} Sizes
 * @property {string} venue
 * @property {string} exit_venue
 * @property {number} requested_usd
 * @property {number | null} requested_round_trip_cost
 * @property {{ usd: number, result: string, reason?: string, round_trip_cost: number | null } | null} reference
 * @property {number | null} size_cost     the part of the round trip that grows with size
 * @property {number | null} max_fit_usd
 * @property {{ bound: 'between' | 'at_least' | 'below_smallest' | 'unknown', next_unfit_usd: number | null, probes: Probe[], complete: boolean, aggregator_calls: number, rule: { min_sell_back_share: number, max_pool_impact: number } }} max_fit
 */

/**
 * @param {unknown} x
 * @returns {x is number}
 */
const finite = (x) => Number.isFinite(x)

/** The most Aerodrome probes (RPC reads only) one answer makes for max_fit_usd. */
export const MAX_RPC_PROBES = 4
/** The most aggregator calls one answer spends on sizes: the reference (2) and one probe (2). */
export const MAX_AGGREGATOR_CALLS = 4
/** The search's factor between two probes. */
export const STEP = 4
/** The largest size probed, in dollars: the search up stops there whatever its budget. */
export const MAX_PROBE_USD = 10_000_000
/** The smallest size probed, in dollars: below it gas and rounding are the round trip. */
export const MIN_PROBE_USD = 1
/**
 * The reference size: a tenth of the size asked, between MIN_PROBE_USD and $10.
 * @param {number} usd
 */
export const referenceUsdOf = (usd) => Math.max(MIN_PROBE_USD, Math.min(10, Math.round(usd * 10) / 100))
/** @param {number} x */
const cents = (x) => Math.round(x * 100) / 100

/**
 * Whether one probe fits the quote rule. `back` and `usd` in dollars, `impact` the pool impact or null (not read).
 * @param {{ result?: string, back?: number | null, usd: number, impact?: number | null }} p
 * @returns {{ fit: boolean|null, unfit: string[] }}
 */
export function probeFit ({ result, back, usd, impact }) {
  if (result === 'no_route') return { fit: false, unfit: ['no_route'] }
  if (result !== 'ok' || !finite(back) || !(usd > 0)) return { fit: null, unfit: [] }
  /** @type {string[]} */
  const unfit = []
  if (back / usd < Number(MIN_SELL_BACK_BPS) / 10_000) unfit.push('sell_back_low')
  if (finite(impact) && impact > MAX_POOL_IMPACT) unfit.push('pool_thin')
  return { fit: unfit.length === 0, unfit }
}

/**
 * The sizes block. `probe(usd)` quotes one size on the line's venue: { result, back (dollars), impact, aggregatorCalls }.
 * `asked` is the size asked, already quoted: { usd, result, back, impact }.
 * @param {object} o
 * @param {string} o.venue          the buy's venue, aerodrome | kyberswap | uniswap
 * @param {string} [o.exitVenue]    the sell-back's venue (the best exit of the size asked); the buy's by default
 * @param {AskedSize} o.asked
 * @param {(usd: number) => Promise<ProbeQuote | null>} o.probe
 * @param {() => boolean} [o.open]  whether a new probe may still start (the answer's time for sizes); past it, what was
 *   found is said with `complete: false`
 * @returns {Promise<Sizes>}
 */
export async function sizesOf ({ venue, exitVenue = venue, asked, probe, open = () => true }) {
  // Either leg through the aggregator makes the search an aggregator one, held to its call budget.
  const aggregator = venue === 'kyberswap' || exitVenue === 'kyberswap'
  const perProbe = (venue === 'kyberswap' ? 1 : 0) + (exitVenue === 'kyberswap' ? 1 : 0)
  let aggCalls = 0, rpcProbes = 0, complete = true
  /**
   * One probe within the budget, or null when none may start.
   * @param {number} usd
   * @returns {Promise<Probe | null>}
   */
  const one = async (usd) => {
    if (!open()) { complete = false; return null }
    if (aggregator && aggCalls + perProbe > MAX_AGGREGATOR_CALLS) { complete = false; return null }
    if (!aggregator && rpcProbes >= MAX_RPC_PROBES) { complete = false; return null }
    // The budget is taken before the probe starts, so two probes read side by side never both fit in one probe's room;
    // what the probe really spent replaces the reservation once it is known.
    aggCalls += perProbe
    if (!aggregator) rpcProbes++
    const r = await probe(usd)
    aggCalls += (r && finite(r.aggregatorCalls) ? r.aggregatorCalls : perProbe) - perProbe
    const f = probeFit({ ...r, usd })
    return { usd, result: r ? r.result : 'unknown', ...(r && r.reason ? { reason: r.reason } : {}), round_trip_cost: r && r.result === 'ok' && finite(r.back) ? 1 - r.back / usd : null, pool_price_impact: r && finite(r.impact) ? r.impact : null, fit: f.fit, unfit: f.unfit }
  }
  const askedFit = probeFit(asked)
  const askedRt = asked.result === 'ok' && finite(asked.back) ? 1 - asked.back / asked.usd : null
  // The reference: the same venue at a tenth of the size. What it costs is what does not grow with size.
  const refUsd = referenceUsdOf(asked.usd)
  // When the size asked fits, the search's first probe (STEP times it) is made whatever the reference says, so the two
  // are read side by side (latency audit, 18.12): the same probes as one after the other, in the time of one. The budget
  // is taken for both before either starts. Otherwise the reference decides where the search down starts: first, alone.
  const firstUp = askedFit.fit === true && asked.usd * STEP <= MAX_PROBE_USD ? cents(asked.usd * STEP) : null
  const [ref, up0] = refUsd < asked.usd && firstUp != null ? await Promise.all([one(refUsd), one(firstUp)]) : [refUsd < asked.usd ? await one(refUsd) : null, undefined]
  const reference = ref ? { usd: ref.usd, result: ref.result, ...(ref.reason ? { reason: ref.reason } : {}), round_trip_cost: ref.round_trip_cost } : null
  const sizeCost = askedRt != null && reference && reference.round_trip_cost != null ? askedRt - reference.round_trip_cost : null
  // The search for the largest size that fits: up by STEP while it fits, or down by STEP until it does, then one step
  // between the last fit and the first unfit while probes are left.
  /** @type {Probe[]} */
  const probes = []
  /** @type {number | null} */
  let fitAt = askedFit.fit === true ? asked.usd : null, unfitAt = askedFit.fit === false ? asked.usd : null
  if (ref && ref.fit === true && fitAt == null) fitAt = ref.usd
  if (ref && ref.fit === false && (unfitAt == null || ref.usd < unfitAt)) unfitAt = ref.usd
  /**
   * @param {Probe | null | undefined} p
   * @returns {p is null | undefined | (Probe & { fit: null })}
   */
  const stop = (p) => !p || p.fit == null
  if (askedFit.fit === true) {
    for (let usd = asked.usd * STEP; usd <= MAX_PROBE_USD; usd *= STEP) {
      const p = up0 !== undefined && usd === asked.usd * STEP ? up0 : await one(cents(usd)); if (p) probes.push(p)
      if (stop(p)) break
      if (p.fit) fitAt = p.usd; else { unfitAt = p.usd; break }
    }
  } else if (askedFit.fit === false) {
    // Down from the size asked, or from the reference when it already failed: nothing above an unfit size is asked.
    for (let usd = (unfitAt ?? asked.usd) / STEP; usd >= MIN_PROBE_USD; usd /= STEP) {
      if (fitAt != null && usd <= fitAt) break
      const p = await one(cents(usd)); if (p) probes.push(p)
      if (stop(p)) break
      if (p.fit) { fitAt = p.usd; break } else unfitAt = p.usd
    }
  }
  if (fitAt != null && unfitAt != null && unfitAt > fitAt) {
    const mid = cents(Math.sqrt(fitAt * unfitAt))
    if (mid > fitAt && mid < unfitAt) {
      const p = await one(mid)
      if (p) { probes.push(p); if (p.fit === true) fitAt = p.usd; else if (p.fit === false) unfitAt = p.usd }
    }
  }
  const unread = askedFit.fit == null || (probes.length && probes[probes.length - 1].fit == null)
  // How sure the number is: `between` it and the next size that did not fit; `at_least` when every size asked fit;
  // `below_smallest` when no size down to MIN_PROBE_USD fit; `unknown` when the sizes could not be read.
  const bound = fitAt != null ? (unfitAt != null ? 'between' : 'at_least') : unfitAt != null && !unread ? 'below_smallest' : 'unknown'
  return {
    venue, exit_venue: exitVenue, requested_usd: asked.usd, requested_round_trip_cost: askedRt, reference, size_cost: sizeCost,
    max_fit_usd: fitAt, max_fit: { bound, next_unfit_usd: unfitAt, probes, complete: complete && !unread, aggregator_calls: aggCalls, rule: { min_sell_back_share: Number(MIN_SELL_BACK_BPS) / 10_000, max_pool_impact: MAX_POOL_IMPACT } },
  }
}
