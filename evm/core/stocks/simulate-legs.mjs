// evm/core/stocks/simulate-legs.mjs: simulate_buy's answer, leg by leg (owner, 09.12). Every leg the answer stands on
// is said on its own: the buy quote, the sell-back quote, and with a wallet the buy and the sell run from it, each with
// its venue, its pool(s) (KyberSwap's route as paths of hops), its block, the amounts in and out, its impact and tax
// where read, its gas, whether it succeeded, and its error. A leg that is missing is listed with `success: null` and
// why, never left out: a reader never mistakes a leg that was not read for one that passed.
//
// Pure: everything here is assembled from what the orchestration read (apps/stocks-simulate.mjs); nothing is fetched.

const UNITS = /^\d{1,78}$/
const units = (v) => (typeof v === 'string' && UNITS.test(v) ? v : typeof v === 'bigint' && v >= 0n ? v.toString() : null)
const low = (s) => String(s || '').toLowerCase()
/** A label as the route API's exchange names are cut (quote-kyberswap.mjs labelOf): [a-z0-9-/], 32 characters. */
const label = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\-/]/g, '').slice(0, 32) || 'unnamed'

/** A quote's pools as paths of hops: Aerodrome's one pool, KyberSwap's `route[][]`; null when none can be named. */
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
  return route.map((p) => (Array.isArray(p) ? p.map((h) => ({ pool: low(h && h.pool), exchange: label(h && h.exchange) })) : []))
}

const aeroLabel = (raw) => { const l = raw.route && Array.isArray(raw.route.pools) ? String(raw.route.pools[0] || '') : ''; return /^aerodrome-[a-z0-9-]{1,24}$/.test(l) ? l : `aerodrome-cl-${raw.tickSpacing ?? 'unknown'}` }
const successOf = (r) => (r === 'ok' || r === 'would_succeed' ? true : r === 'no_route' || r === 'would_revert' ? false : null)
const missing = (leg, stage, error) => ({ leg, stage, venue: null, pools: null, block: null, amount_in_base_units: null, amount_out_base_units: null, price_impact: null, tax_bps: null, gas_units: null, success: null, error })

/**
 * The legs. `q` and `sb` are the answer's own quote and sell_back blocks; `rawQuote` and `rawSell` the adapters' answers
 * they came from (for the pools); `simulation` the dry run block, or null without a wallet.
 * @returns {object[]}  four legs: buy and sell, quote and dry run, in that order
 */
export function legsOf ({ q, sb, rawQuote = null, rawSell = null, simulation = null, amountIn = null }) {
  const legs = []
  if (q && q.result === 'ok') {
    legs.push({ leg: 'buy', stage: 'quote', venue: q.source, pools: poolsOf(rawQuote), block: q.block ?? null, quoted_at: q.quoted_at ?? null, amount_in_base_units: units(amountIn), amount_out_base_units: units(q.tokens_out_base_units), price_impact: Number.isFinite(q.pool_price_impact) ? q.pool_price_impact : null, tax_bps: null, gas_units: q.gas && Number.isFinite(q.gas.units) ? q.gas.units : null, success: true, error: null })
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
  legs.push({ leg: 'buy', stage: 'dry_run', venue: q && q.result === 'ok' ? q.source : null, pools: poolsOf(rawQuote), block, amount_in_base_units: units(tr && tr.stable_debit_base_units), amount_out_base_units: units(tr && tr.token_credit_base_units), price_impact: null, tax_bps: taxes && taxes.buy && taxes.buy.result === 'ok' ? taxes.buy.bps : null, gas_units: Number.isFinite(s.gas_units) ? s.gas_units : null, success: successOf(s.result), error: s.result === 'would_succeed' ? null : s.reason ?? s.result ?? null })
  if (sl) legs.push({ leg: 'sell', stage: 'dry_run', venue: sl.venue ?? null, pools: sl.pools ?? null, block: sl.block ? { number: sl.block.number, parent: s.head_block ?? null, basis: s.block_basis ?? null } : null, amount_in_base_units: units(sl.tokens_sold_base_units), amount_out_base_units: units(sl.stable_back_base_units), price_impact: null, tax_bps: taxes && taxes.sell && taxes.sell.result === 'ok' ? taxes.sell.bps : null, gas_units: Number.isFinite(sl.gas_units) ? sl.gas_units : null, success: successOf(sl.result), error: sl.result === 'would_succeed' ? null : sl.reason ?? sl.result ?? null })
  else legs.push(missing('sell', 'dry_run', 'not_run'))
  return legs
}

const pct = (x) => (Math.round(x * 1000) / 10).toString() + '%'
const usd = (x) => '$' + (x >= 100 ? Math.round(x).toLocaleString('en-US') : x.toLocaleString('en-US', { maximumFractionDigits: 2 }))

/**
 * The sell leg in the lead: one sentence, or none when there was no dry run. A revert's text is never quoted here, and
 * the lead's banned words (simulate.mjs BANNED_WORDS: no "buy", no "sell") are not used: "a sale", "on the way in".
 */
export function sellLegWords (sl, buyResult = null) {
  // A buy that would go through with no sale run after it: the check this leg is for never ran, and the lead says so.
  if (!sl) return buyResult === 'would_succeed' ? 'No sale of the tokens that swap left in the wallet was run (sell_leg_not_run), so whether they could be sold back is unknown, not a pass.' : null
  if (sl.result === 'would_succeed') {
    const t = sl.taxes || {}
    const WAY = { buy: 'on the way in', sell: 'on the way out', transfer: 'between wallets' }
    const taxed = ['buy', 'sell', 'transfer'].filter((k) => t[k] && t[k].result === 'ok' && t[k].bps > 0).map((k) => `${(t[k].bps / 100).toString()}% ${WAY[k]}`)
    const back = Number.isFinite(sl.usd_back) ? `, returning ${usd(sl.usd_back)}${Number.isFinite(sl.round_trip_cost) ? ` (a round trip of ${pct(sl.round_trip_cost)})` : ''}` : ''
    return `A sale of the tokens that swap left in the wallet, run right after it in the same simulated block, did not revert${back}${taxed.length ? `; the token takes a tax on transfers (${taxed.join(', ')})` : ''}.`
  }
  if (sl.result === 'would_revert' && sl.reason === 'sell_tax_suspected') {
    const f = sl.shortfall || {}
    const taxed = [Number.isFinite(f.sell_tax_bps) && f.sell_tax_bps > 0 ? `${(f.sell_tax_bps / 100).toString()}% on transfers to the pool` : null, Number.isFinite(f.transfer_tax_bps) && f.transfer_tax_bps > 0 ? `${(f.transfer_tax_bps / 100).toString()}% between wallets` : null].filter(Boolean)
    return `A sale of the tokens that swap left in the wallet, run right after it on an exit quoted at that same block, came back under the router's minimum (sell_tax_suspected): the price could not have moved there, so the pool got less than the wallet sent${taxed.length ? ` (measured: ${taxed.join(', ')})` : ''}.`
  }
  if (sl.result === 'would_revert') return sl.reason === 'approve_reverted' ? 'The token refused the wallet\'s approval of the router for a sale, so the tokens could not be sold back in the simulation (sell_reverted).' : 'A sale of the tokens that swap left in the wallet, run right after it in the same simulated block, reverted (sell_reverted): the tokens could be acquired but not sold back.'
  if (sl.reason === 'buy_not_simulated') return null
  if (sl.reason === 'timed_out' && !sl.venue) return 'Whether the tokens could be sold back was not simulated in time (unknown).'
  return `Whether the tokens could be sold back could not be simulated (${sl.reason}), so that is unknown, not a pass.`
}

/** The sizes in the lead: the largest size that fits, when one was found. */
export function sizesWords (z) {
  if (!z || !z.max_fit) return null
  if (z.max_fit.bound === 'between' && Number.isFinite(z.max_fit_usd)) return `By quotes on the same venues, sizes up to about ${usd(z.max_fit_usd)} fit the quote rule${Number.isFinite(z.max_fit.next_unfit_usd) ? ` and ${usd(z.max_fit.next_unfit_usd)} does not` : ''}.`
  if (z.max_fit.bound === 'at_least' && Number.isFinite(z.max_fit_usd)) return `By quotes on the same venues, sizes up to at least ${usd(z.max_fit_usd)} fit the quote rule.`
  if (z.max_fit.bound === 'below_smallest') return 'By quotes on the same venues, no size down to $1 fits the quote rule.'
  return null
}
