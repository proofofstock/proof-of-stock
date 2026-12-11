// evm/core/stocks/pool-still.mjs: since when each pool's price has stood still, across the recorder's runs, and whether
// a pool is frozen: its price has not moved for FROZEN_POOL_S while the issuer's reference moved past FROZEN_REF_MOVE.
//
// Pure: the recorder (scripts/stocks/stock-peg.mjs) holds the state in <root>/stock-peg/pool-still.json and hands it in.
//
// Why (peg audit, 05.12): on Robinhood Chain a pool that nobody trades keeps its last price for days. Its "premium" then
// moves only with the issuer's reference, and premiums of several percent were shown for days, and signalled, from pools
// with a few dollars of volume a day. That is the chain's real state, but not a market: no trade happened at that price.
//
// ⚠ "TRADING SHOULD GO ON" IS THE REFERENCE MOVING. A pool that stands still while the share itself does not trade (a
//   weekend, a holiday, a reference the issuer holds) is not frozen: nothing would have moved it. So the clock counts
//   only once the reference has moved more than FROZEN_REF_MOVE from where it stood when the pool's price last changed.
// ⚠ A PRICE IN DOLLARS. A pool against WETH changes its dollar price whenever ETH does, traded or not, so it never reads
//   as frozen: the rule can only miss such a pool, never call a traded one frozen.
// ⚠ A PRICE IS STILL ONLY WHEN IT IS EXACTLY THE SAME NUMBER. The chain's slot0 changes on every swap, and an aggregator
//   repeats its last price until a trade; any change at all restarts the clock.

/**
 * How long a pool's price must stand still, while the reference moves, before the pool is frozen. Chosen from the audit
 * corpus (four weeks of both chains' readings, kept off the repository): longer than nearly every stretch a pool with
 * real 24 h volume stood still in an open session while its reference moved, and short enough that a pool which trades
 * only once in days is named on the first day. A shorter clock named pools that were trading; a day missed the episodes
 * that start and end within a session.
 */
export const FROZEN_POOL_S = 6 * 3600
/**
 * How far the reference must move from where it stood when the pool's price last changed. Under half a percent a pool
 * may stand still because no arbitrage pays: a real market's pool would not have moved either.
 */
export const FROZEN_REF_MOVE = 0.005
/** A pool not seen for this long is dropped from the state: it is not in any token's pools any more. */
export const STILL_FORGET_MS = 7 * 86400e3

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/**
 * Update one pool's entry for a reading and say where it stands. `state` is { [pool]: { price, since, ref, seen } }.
 * @returns {{ since: string, ref_move: number|null, frozen: boolean }}  since: ISO time the price was first seen at this value
 */
export function stillAt (state, pool, price, reference, atIso, { frozenS = FROZEN_POOL_S, refMove = FROZEN_REF_MOVE } = {}) {
  const p = num(price), ref = num(reference) > 0 ? reference : null
  const prev = state[pool]
  if (!(p > 0)) return { since: null, ref_move: null, frozen: false }
  if (!prev || prev.price !== p) {
    state[pool] = { price: p, since: atIso, ref, seen: atIso }
    return { since: atIso, ref_move: null, frozen: false }
  }
  prev.seen = atIso
  // The reference at the start of the stillness was unknown: the first one seen since stands for it.
  if (prev.ref == null && ref != null) prev.ref = ref
  const moved = prev.ref > 0 && ref > 0 ? Math.abs(ref / prev.ref - 1) : null
  const heldMs = Date.parse(atIso) - Date.parse(prev.since)
  return { since: prev.since, ref_move: moved, frozen: moved != null && moved > refMove && heldMs >= frozenS * 1000 }
}

/** Drop pools not seen for STILL_FORGET_MS. */
export function forgetStill (state, nowMs, forgetMs = STILL_FORGET_MS) {
  for (const [k, v] of Object.entries(state)) if (!(nowMs - Date.parse(v?.seen) < forgetMs)) delete state[k]
  return state
}
