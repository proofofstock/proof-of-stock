// @ts-check
// evm/core/stocks/simulate-legs.mjs: simulate_buy's answer, leg by leg (owner, 09.12). Every leg the answer stands on
// is said on its own: the buy quote, the sell-back quote, and with a wallet the buy and the sell run from it, each with
// its venue, its pool(s) (KyberSwap's route as paths of hops), its block, the amounts in and out, its impact and tax
// where read, its gas, whether it succeeded, and its error. A leg that is missing is listed with `success: null` and
// why, never left out: a reader never mistakes a leg that was not read for one that passed.
//
// Pure: everything here is assembled from what the orchestration read (apps/stocks-simulate.mjs); nothing is fetched.

/** @typedef {{ pool: string, exchange: string }} Hop */
/** @typedef {Hop[][]} Pools  paths of hops: one path of one hop for a single pool */
/**
 * An adapter's own answer (quote-aerodrome.mjs, quote-uniswap.mjs, quote-kyberswap.mjs), as far as it is read here.
 * KyberSwap's route comes from outside and is read as unknown.
 * @typedef {object} RawQuote
 * @property {string} [result]
 * @property {string} [source]          aerodrome | uniswap | kyberswap
 * @property {string} [pool]            Aerodrome's and Uniswap v3's pool address
 * @property {string} [poolId]          Uniswap v4's pool id
 * @property {string} [version]         Uniswap's v3 | v4
 * @property {number | string} [fee]
 * @property {number | string} [tickSpacing]
 * @property {{ pools?: unknown[] }} [route]          Aerodrome's route, its pools' labels
 * @property {{ route?: unknown }} [routeSummary]     KyberSwap's route summary
 * @property {string | bigint} [amountOut]
 */
/**
 * The answer's quote block.
 * @typedef {object} QuoteBlock
 * @property {string} result
 * @property {string | null} source    the venue that answered, null when none did
 * @property {string} [reason]
 * @property {number | null} [block]
 * @property {string | null} [quoted_at]
 * @property {string} [tokens_out_base_units]
 * @property {number | null} [pool_price_impact]
 * @property {{ units?: number } | null} [gas]
 */
/**
 * The answer's sell_back block.
 * @typedef {object} SellBackBlock
 * @property {string} [result]
 * @property {string | null} [source]
 * @property {string} [reason]
 * @property {number | null} [block]
 * @property {string | null} [quoted_at]
 * @property {string} [tokens_in_base_units]
 */
/** @typedef {{ result: string, bps: number | null, reason?: string }} Tax  one direction's measured tax: bps when ok */
/**
 * The dry run's sale right after the buy (apps/simulate/sell-leg.mjs).
 * @typedef {object} SellLeg
 * @property {string} result            would_succeed | would_revert | unknown
 * @property {string} [reason]
 * @property {string | null} [venue]
 * @property {Pools | null} [pools]
 * @property {{ number: number | null } | null} [block]
 * @property {{ buy?: Tax, sell?: Tax, transfer?: Tax } | null} [taxes]
 * @property {string | bigint} [tokens_sold_base_units]
 * @property {string | bigint} [stable_back_base_units]
 * @property {number | null} [gas_units]
 * @property {number | null} [usd_back]
 * @property {number | null} [round_trip_cost]
 * @property {{ sell_tax_bps?: number, transfer_tax_bps?: number } | null} [shortfall]
 */
/**
 * The dry run block, with a wallet.
 * @typedef {object} Simulation
 * @property {string} [result]          would_succeed | would_revert | unknown
 * @property {string} [reason]
 * @property {{ stable_debit_base_units?: string | bigint, token_credit_base_units?: string | bigint } | null} [transfers]
 * @property {SellLeg | null} [sell_leg]
 * @property {number | null} [head_block]
 * @property {{ number: number | null } | null} [simulated_block]
 * @property {string | null} [block_basis]
 * @property {number | null} [gas_units]
 */
/** @typedef {{ number: number | null, parent: number | null, basis: string | null }} LegBlock */
/**
 * One leg of the answer. A leg that was not read has `success: null` and says why in `error`.
 * @typedef {object} Leg
 * @property {'buy' | 'sell'} leg
 * @property {'quote' | 'dry_run'} stage
 * @property {string | null} venue
 * @property {Pools | null} pools
 * @property {number | LegBlock | null} block   a quote's block number; a dry run's simulated block and its parent
 * @property {string | null} [quoted_at]
 * @property {string | null} amount_in_base_units
 * @property {string | null} amount_out_base_units
 * @property {number | null} price_impact
 * @property {number | null} tax_bps
 * @property {number | null} gas_units
 * @property {boolean | null} success
 * @property {string | null} error
 */

/**
 * @param {unknown} x
 * @returns {x is number}
 */
const finite = (x) => Number.isFinite(x)
const UNITS = /^\d{1,78}$/
/**
 * Base units as a decimal string, or null when `v` is not a whole non-negative amount.
 * @param {unknown} v
 * @returns {string | null}
 */
const units = (v) => (typeof v === 'string' && UNITS.test(v) ? v : typeof v === 'bigint' && v >= 0n ? v.toString() : null)
/** @param {unknown} s */
const low = (s) => String(s || '').toLowerCase()
/**
 * A label as the route API's exchange names are cut (quote-kyberswap.mjs labelOf): [a-z0-9-/], 32 characters.
 * @param {unknown} s
 */
const label = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\-/]/g, '').slice(0, 32) || 'unnamed'
/**
 * One hop of KyberSwap's route, which comes from outside: its pool and its exchange's label, '' and 'unnamed' when absent.
 * @param {unknown} h
 * @returns {Hop}
 */
const hopOf = (h) => {
  const o = h && typeof h === 'object' ? /** @type {{ pool?: unknown, exchange?: unknown }} */ (h) : null
  return { pool: low(o && o.pool), exchange: label(o && o.exchange) }
}

/**
 * A quote's pools as paths of hops: Aerodrome's one pool, KyberSwap's `route[][]`; null when none can be named.
 * @param {RawQuote | null | undefined} raw
 * @returns {Pools | null}
 */
export function poolsOf (raw) {
  if (!raw || raw.result !== 'ok') return null
  // The quote's own label for its pool (aerodrome-cl-<spacing>, or aerodrome-v3-cl-<spacing> for Slipstream V3).
  if (raw.source === 'aerodrome' && /^0x[0-9a-f]{40}$/.test(low(raw.pool))) return [[{ pool: low(raw.pool), exchange: aeroLabel(raw) }]]
  // Uniswap's one pool: a v3 pool by its address, a v4 pool by its pool id (its tokens sit in the PoolManager).
  if (raw.source === 'uniswap') {
    if (raw.version === 'v3' && /^0x[0-9a-f]{40}$/.test(low(raw.pool))) return [[{ pool: low(raw.pool), exchange: `uniswap-v3-${raw.fee}` }]]
    if (raw.version === 'v4' && /^0x[0-9a-f]{64}$/.test(low(raw.poolId))) return [[{ pool: low(raw.poolId), exchange: `uniswap-v4-${raw.fee}-${raw.tickSpacing}` }]]
    return null
  }
  const route = raw.routeSummary && Array.isArray(raw.routeSummary.route) ? raw.routeSummary.route : null
  if (!route) return null
  return route.map((/** @type {unknown} */ p) => (Array.isArray(p) ? p.map(hopOf) : []))
}

/** @param {RawQuote} raw */
const aeroLabel = (raw) => { const l = raw.route && Array.isArray(raw.route.pools) ? String(raw.route.pools[0] || '') : ''; return /^aerodrome-[a-z0-9-]{1,24}$/.test(l) ? l : `aerodrome-cl-${raw.tickSpacing ?? 'unknown'}` }
/**
 * @param {string | null | undefined} r
 * @returns {boolean | null}
 */
const successOf = (r) => (r === 'ok' || r === 'would_succeed' ? true : r === 'no_route' || r === 'would_revert' ? false : null)
/**
 * A leg that was not read: every reading null, and why.
 * @param {Leg['leg']} leg
 * @param {Leg['stage']} stage
 * @param {string | null} error
 * @returns {Leg}
 */
const missing = (leg, stage, error) => ({ leg, stage, venue: null, pools: null, block: null, amount_in_base_units: null, amount_out_base_units: null, price_impact: null, tax_bps: null, gas_units: null, success: null, error })

/**
 * The legs. `q` and `sb` are the answer's own quote and sell_back blocks; `rawQuote` and `rawSell` the adapters' answers
 * they came from (for the pools); `simulation` the dry run block, or null without a wallet.
 * @param {object} o
 * @param {QuoteBlock | null | undefined} o.q
 * @param {SellBackBlock | null | undefined} o.sb
 * @param {RawQuote | null} [o.rawQuote]
 * @param {RawQuote | null} [o.rawSell]
 * @param {Simulation | null} [o.simulation]
 * @param {string | bigint | null} [o.amountIn]   the buy's input in base units
 * @returns {Leg[]}  four legs: buy and sell, quote and dry run, in that order
 */
export function legsOf ({ q, sb, rawQuote = null, rawSell = null, simulation = null, amountIn = null }) {
  /** @type {Leg[]} */
  const legs = []
  if (q && q.result === 'ok') {
    legs.push({ leg: 'buy', stage: 'quote', venue: q.source, pools: poolsOf(rawQuote), block: q.block ?? null, quoted_at: q.quoted_at ?? null, amount_in_base_units: units(amountIn), amount_out_base_units: units(q.tokens_out_base_units), price_impact: finite(q.pool_price_impact) ? q.pool_price_impact : null, tax_bps: null, gas_units: q.gas && finite(q.gas.units) ? q.gas.units : null, success: true, error: null })
  } else legs.push({ ...missing('buy', 'quote', q ? q.reason || q.result : 'no_quote'), venue: q ? q.source ?? null : null, success: q && q.result === 'no_route' ? false : null })
  if (sb && sb.result !== 'unknown' && sb.result != null) {
    legs.push({ leg: 'sell', stage: 'quote', venue: sb.source ?? null, pools: poolsOf(rawSell && rawSell.source === sb.source ? rawSell : null), block: sb.block ?? null, quoted_at: sb.quoted_at ?? null, amount_in_base_units: units(sb.tokens_in_base_units), amount_out_base_units: rawSell && rawSell.result === 'ok' ? units(rawSell.amountOut) : null, price_impact: null, tax_bps: null, gas_units: null, success: successOf(sb.result), error: sb.result === 'ok' ? null : sb.result })
  } else legs.push({ ...missing('sell', 'quote', sb ? sb.reason || 'unknown' : 'no_buy_quote'), venue: sb ? sb.source ?? null : null })
  if (!simulation) {
    legs.push(missing('buy', 'dry_run', 'no_wallet'), missing('sell', 'dry_run', 'no_wallet'))
    return legs
  }
  const s = simulation, tr = s.transfers || null, sl = s.sell_leg || null
  const taxes = sl && sl.taxes ? sl.taxes : null
  const block = s.head_block != null && s.simulated_block ? { number: s.simulated_block.number, parent: s.head_block, basis: s.block_basis ?? null } : s.head_block != null ? { number: null, parent: s.head_block, basis: s.block_basis ?? null } : null
  legs.push({ leg: 'buy', stage: 'dry_run', venue: q && q.result === 'ok' ? q.source : null, pools: poolsOf(rawQuote), block, amount_in_base_units: units(tr && tr.stable_debit_base_units), amount_out_base_units: units(tr && tr.token_credit_base_units), price_impact: null, tax_bps: taxes && taxes.buy && taxes.buy.result === 'ok' ? taxes.buy.bps : null, gas_units: finite(s.gas_units) ? s.gas_units : null, success: successOf(s.result), error: s.result === 'would_succeed' ? null : s.reason ?? s.result ?? null })
  if (sl) legs.push({ leg: 'sell', stage: 'dry_run', venue: sl.venue ?? null, pools: sl.pools ?? null, block: sl.block ? { number: sl.block.number, parent: s.head_block ?? null, basis: s.block_basis ?? null } : null, amount_in_base_units: units(sl.tokens_sold_base_units), amount_out_base_units: units(sl.stable_back_base_units), price_impact: null, tax_bps: taxes && taxes.sell && taxes.sell.result === 'ok' ? taxes.sell.bps : null, gas_units: finite(sl.gas_units) ? sl.gas_units : null, success: successOf(sl.result), error: sl.result === 'would_succeed' ? null : sl.reason ?? sl.result ?? null })
  else legs.push(missing('sell', 'dry_run', 'not_run'))
  return legs
}

/** @param {number} x a share, 0.123 for 12.3% */
const pct = (x) => (Math.round(x * 1000) / 10).toString() + '%'
/** @param {number} x dollars */
const usd = (x) => '$' + (x >= 100 ? Math.round(x).toLocaleString('en-US') : x.toLocaleString('en-US', { maximumFractionDigits: 2 }))

/**
 * The sell leg in the lead: one sentence, or none when there was no dry run. A revert's text is never quoted here, and
 * the lead's banned words (simulate.mjs BANNED_WORDS: no "buy", no "sell") are not used: "a sale", "on the way in".
 * @param {SellLeg | null | undefined} sl
 * @param {string | null} [buyResult]   the dry run's own result
 * @returns {string | null}
 */
export function sellLegWords (sl, buyResult = null) {
  // A buy that would go through with no sale run after it: the check this leg is for never ran, and the lead says so.
  if (!sl) return buyResult === 'would_succeed' ? 'No sale of the tokens that swap left in the wallet was run (sell_leg_not_run), so whether they could be sold back is unknown, not a pass.' : null
  if (sl.result === 'would_succeed') {
    const t = sl.taxes || {}
    const WAY = { buy: 'on the way in', sell: 'on the way out', transfer: 'between wallets' }
    /** @type {(keyof typeof WAY)[]} */
    const ways = ['buy', 'sell', 'transfer']
    /** @type {string[]} */
    const taxed = []
    for (const k of ways) { const x = t[k]; if (x && x.result === 'ok' && x.bps != null && x.bps > 0) taxed.push(`${(x.bps / 100).toString()}% ${WAY[k]}`) }
    const back = finite(sl.usd_back) ? `, returning ${usd(sl.usd_back)}${finite(sl.round_trip_cost) ? ` (a round trip of ${pct(sl.round_trip_cost)})` : ''}` : ''
    return `A sale of the tokens that swap left in the wallet, run right after it in the same simulated block, did not revert${back}${taxed.length ? `; the token takes a tax on transfers (${taxed.join(', ')})` : ''}.`
  }
  if (sl.result === 'would_revert' && sl.reason === 'sell_tax_suspected') {
    const f = sl.shortfall || {}
    const taxed = [finite(f.sell_tax_bps) && f.sell_tax_bps > 0 ? `${(f.sell_tax_bps / 100).toString()}% on transfers to the pool` : null, finite(f.transfer_tax_bps) && f.transfer_tax_bps > 0 ? `${(f.transfer_tax_bps / 100).toString()}% between wallets` : null].filter(Boolean)
    return `A sale of the tokens that swap left in the wallet, run right after it on an exit quoted at that same block, came back under the router's minimum (sell_tax_suspected): the price could not have moved there, so the pool got less than the wallet sent${taxed.length ? ` (measured: ${taxed.join(', ')})` : ''}.`
  }
  if (sl.result === 'would_revert') return sl.reason === 'approve_reverted' ? 'The token refused the wallet\'s approval of the router for a sale, so the tokens could not be sold back in the simulation (sell_reverted).' : 'A sale of the tokens that swap left in the wallet, run right after it in the same simulated block, reverted (sell_reverted): the tokens could be acquired but not sold back.'
  if (sl.reason === 'buy_not_simulated') return null
  if (sl.reason === 'timed_out' && !sl.venue) return 'Whether the tokens could be sold back was not simulated in time (unknown).'
  return `Whether the tokens could be sold back could not be simulated (${sl.reason}), so that is unknown, not a pass.`
}

/**
 * The sizes in the lead: the largest size that fits, when one was found.
 * @param {{ max_fit_usd: number | null, max_fit: { bound: string, next_unfit_usd: number | null } | null } | null | undefined} z
 *   the sizes block (apps/simulate/sizes.mjs sizesOf)
 * @returns {string | null}
 */
export function sizesWords (z) {
  if (!z || !z.max_fit) return null
  if (z.max_fit.bound === 'between' && finite(z.max_fit_usd)) return `By quotes on the same venues, sizes up to about ${usd(z.max_fit_usd)} fit the quote rule${finite(z.max_fit.next_unfit_usd) ? ` and ${usd(z.max_fit.next_unfit_usd)} does not` : ''}.`
  if (z.max_fit.bound === 'at_least' && finite(z.max_fit_usd)) return `By quotes on the same venues, sizes up to at least ${usd(z.max_fit_usd)} fit the quote rule.`
  if (z.max_fit.bound === 'below_smallest') return 'By quotes on the same venues, no size down to $1 fits the quote rule.'
  return null
}
