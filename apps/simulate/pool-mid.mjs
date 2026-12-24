// apps/simulate/pool-mid.mjs: two reads of the chain for KyberSwap's line on Robinhood Chain (outside audit, 07.12),
// where KyberSwap is the only source and nothing was read beside its quote:
//
//   singlePoolMid  the mid of the one pool a whole route goes through, at the quote's own block, so that the quote's
//                  price impact is measured (single_pool_mid) instead of left unknown: slot0() of a v3-style pool,
//                  StateView.getSlot0(poolId) of a Uniswap v4 pool;
//   tokenPause     the token contract's own paused(), at a pinned head, so that a paused token is refused.
//
// ⚠ THE POOL AND THE BLOCK COME FROM THE AGGREGATOR: UNTRUSTED. A v3-style pool is read only when one of the chain's
//   own known factories (scripts/stocks/onchain-pools.mjs ONCHAIN.<chain>.factories) names it for this pair, at that
//   same block: a contract the aggregator made up could answer slot0 with any price. A v4 pool is read only when the
//   key the hop sends hashes to its id on the chain's own PoolManager (quote-kyberswap.mjs poolEvidence), its
//   currencies are this pair's own tokens, and it has no hooks: a hook can price a swap away from the pool's slot0, so
//   its slot0 would be no yardstick. The block is never past our own head. Within MAX_QUOTE_LAG_BLOCKS of it, the
//   block is taken as it is; an older one only when the pool's slot0 (price and tick) at our head is the same as at that
//   block: a block picked from the past would otherwise pick its own mid. A quiet pool's state is quoted from far back.
// ⚠ NO BLOCK NAMED: OUR HEAD, AND SAID SO (22.12). KyberSwap does not always name the block its route was priced at.
//   The mid is then read at our own pinned head, only when that head's own time is within MAX_HEAD_MID_LAG_S of the
//   quote, and the answer says it (read_at: 'head', quote_block: null): the impact is then measured against the pool
//   as our node saw it seconds from the quote, never against a block the aggregator picked. A head further off is no mid.
// ⚠ A ROUTE ACROSS POOLS (22.12): its mid is the sum over its splits of each split's input times the product of its
//   legs' mids, every leg's pool confirmed as above (a known factory, or a hookless v4 key), at one block, and every leg
//   that trades the stock through a pool pool life tracks (`tracked`). One leg short of that, and there is no mid.
// ⚠ ANY DOUBT IS NO MID. A block out of range, a pool no factory names, a v4 key that does not hold, a slot0 that fails
//   or is no price, a node that cannot serve the block, a head too far from the quote, a route that splits and joins, a
//   stock leg pool life does not track: null, and the impact stays unknown (no_mid_at_quote). A market maker's quote (no
//   pool) has no mid here.
// ⚠ paused() IS READ, NEVER ASSUMED. true refuses the swap; false is only "not paused"; a revert, an answer that is
//   not a boolean word, or no answer is unknown, never "not paused".
import { ONCHAIN, SEL, call, args, multicall, pinBlock, PIN_BEHIND } from '../../scripts/stocks/onchain-pools.mjs'
import { poolEvidence } from './quote-kyberswap.mjs'

const ADDRESS = /^0x[0-9a-f]{40}$/
const V4_ID = /^0x[0-9a-f]{64}$/
const ZERO_ADDRESS = '0x' + '0'.repeat(40)
const low = (s) => String(s || '').toLowerCase()
const SQRT_MIN = 4295128739n, SQRT_MAX = 1461446703485210103287273052203988822378723970342n
/** paused() */
export const PAUSED_SELECTOR = '5c975abb'
/**
 * How far behind our head the quote's block may be. KyberSwap's pool state lags the chain's head by seconds; a block
 * on Robinhood Chain is well under a second, so this is a few minutes at most.
 */
export const MAX_QUOTE_LAG_BLOCKS = 1200
/**
 * How far our pinned head's own time may sit from the quote's time when the quote names no block, in seconds. A quote
 * lives about QUOTE_TTL_S; a head further from it than this is another moment of the pool, and gives no mid.
 */
export const MAX_HEAD_MID_LAG_S = 15
const Q192 = 1n << 192n

// The fields of a v4 hop's key and pair, which every hop through one v4 pool must send alike.
const V4_KEY = Object.freeze(['tokenIn', 'tokenOut', 'fee', 'tickSpacing', 'hookAddress', 'manager'])
const keyOf = (h) => { const px = h.poolExtra && typeof h.poolExtra === 'object' ? h.poolExtra : {}; return JSON.stringify([low(h.tokenIn), low(h.tokenOut), ...V4_KEY.map((k) => (typeof px[k] === 'string' ? low(px[k]) : px[k] ?? null))]) }

/**
 * The one pool every path of a route goes through, each path a single hop in it: { pool, hop }, or null. Through a v4
 * pool every hop must send the same key and pair as the first, which is the one held to the id.
 */
export function onePoolOf (rs) {
  const paths = rs && Array.isArray(rs.route) ? rs.route : []
  if (!paths.length || !paths.every((p) => Array.isArray(p) && p.length === 1 && p[0] && typeof p[0] === 'object')) return null
  const pools = [...new Set(paths.map((p) => low(p[0].pool)))]
  if (pools.length !== 1 || !(ADDRESS.test(pools[0]) || V4_ID.test(pools[0]))) return null
  const hop = paths[0][0]
  if (V4_ID.test(pools[0]) && !paths.every((p) => keyOf(p[0]) === keyOf(hop))) return null
  return { pool: pools[0], hop }
}

/** The block a single-pool route was quoted at, as its hops name it (poolExtra.blockNumber), all the same; else null. */
export function quoteBlockOf (q) {
  const hops = q && q.routeSummary && Array.isArray(q.routeSummary.route) ? q.routeSummary.route.flat() : []
  const blocks = [...new Set(hops.map((h) => (h && h.poolExtra && typeof h.poolExtra === 'object' ? h.poolExtra.blockNumber : null)))]
  return blocks.length === 1 && Number.isSafeInteger(blocks[0]) && blocks[0] > 0 ? blocks[0] : null
}

const word = (hex, i = 0) => { const h = String(hex || '').replace(/^0x/, ''); return h.length >= (i + 1) * 64 ? BigInt('0x' + h.slice(i * 64, (i + 1) * 64)) : null }
const addrOf = (hex) => { const w = word(hex); return w == null || w >> 160n ? null : '0x' + w.toString(16).padStart(40, '0') }

/**
 * The reads that confirm `p` is a pool of this pair and give its mid, or null when it cannot be confirmed before any
 * read: { calls, verify(res) → { kind, by } | null }, the mid's read last.
 */
function planOf (cfg, chain, p, a, b, hop) {
  if (ADDRESS.test(p)) {
    const [t0, t1] = a < b ? [a, b] : [b, a]
    // Every known factory, every fee or tick spacing it is asked with, for this pair: one of them must answer `p`.
    const asks = cfg.factories.flatMap((f) => f.params.map((v) => ({ f, c: call(f.address, f.by === 'fee' ? SEL.getPoolByFee : SEL.getPoolBySpacing, args.addr(t0), args.addr(t1), f.by === 'fee' ? args.uint(v) : args.int(v)) })))
    return {
      calls: [...asks.map((x) => x.c), call(p, SEL.slot0)],
      verify: (res) => { const i = asks.findIndex((x, k) => res[k] && res[k].success && addrOf(res[k].data) === p); return i < 0 ? null : { kind: 'v3', by: low(asks[i].f.address) } },
    }
  }
  if (!V4_ID.test(p) || !cfg.stateView || !hop || low(hop.pool) !== p) return null
  const px = hop.poolExtra && typeof hop.poolExtra === 'object' ? hop.poolExtra : null
  // The hop's own key, held to its id on the chain's PoolManager; this pair's own tokens as its currencies; no hooks.
  if (!px || !poolEvidence(hop, chain)) return null
  if (low(hop.tokenIn) !== a || low(hop.tokenOut) !== b || low(px.tokenIn) !== a || low(px.tokenOut) !== b) return null
  if (low(px.hookAddress) !== ZERO_ADDRESS) return null
  return { calls: [call(cfg.stateView, SEL.getSlot0, args.bytes32(p))], verify: () => ({ kind: 'v4', by: low(px.manager) }) }
}

/**
 * The mid of `pool` for tokenIn → tokenOut at `block`: { sqrtPriceX96, zeroForOne, block_number, pool, kind, by } or
 * null (`by`: the factory that names a v3-style pool, the PoolManager of a v4 one). `hop`: the route's hop in that pool,
 * which a v4 pool's key comes from. `head`: our own pinned head ({ number }), for the range of the block. Never throws.
 */
export async function singlePoolMid ({ fetchImpl, url, chain, pool, tokenIn, tokenOut, block, head, hop = null, blockTag = null }) {
  const cfg = ONCHAIN[chain]
  const p = low(pool), a = low(tokenIn), b = low(tokenOut)
  if (!cfg || !url || !ADDRESS.test(a) || !ADDRESS.test(b) || a === b) return null
  if (!Number.isSafeInteger(block) || !head || !Number.isSafeInteger(head.number)) return null
  const top = head.number + PIN_BEHIND
  if (block > top) return null
  // An older block is taken only when the pool has not moved since: its slot0 (price and tick) at our own head is the
  // same as at that block, so that block's mid is the mid now. A quiet pool's state is often quoted from far back.
  const old = block < top - MAX_QUOTE_LAG_BLOCKS
  const plan = planOf(cfg, chain, p, a, b, hop)
  if (!plan) return null
  let res, now
  try {
    ;[res, now] = await Promise.all([multicall(fetchImpl, url, plan.calls, blockTag || block), old ? multicall(fetchImpl, url, plan.calls.slice(-1), head.number) : null])
  } catch (_) { return null }
  if (!Array.isArray(res) || res.length !== plan.calls.length) return null
  const ok = plan.verify(res)
  if (!ok) return null
  const s0 = res[res.length - 1]
  const sqrt = s0 && s0.success ? word(s0.data) : null
  if (sqrt == null || !(sqrt > SQRT_MIN && sqrt < SQRT_MAX)) return null
  if (old) {
    const n0 = Array.isArray(now) && now.length === 1 ? now[0] : null
    if (!(n0 && n0.success && word(n0.data) === sqrt && word(n0.data, 1) != null && word(n0.data, 1) === word(s0.data, 1))) return null
  }
  return { sqrtPriceX96: sqrt.toString(), zeroForOne: a < b, block_number: block, pool: p, kind: ok.kind, by: ok.by, unmoved_to_head: old }
}

/**
 * The paths of a route, each a list of hops from tokenIn to tokenOut, chained token to token, with the input it starts
 * with (its first hop's swapAmount, decimal base units): [{ amountIn, hops }], or null when the route is anything else
 * (a path that starts or ends elsewhere, a route that splits and joins again, a hop that names no pool we can read).
 */
export function routePathsOf (rs, tokenIn, tokenOut) {
  const paths = rs && Array.isArray(rs.route) ? rs.route : []
  const a = low(tokenIn), b = low(tokenOut)
  if (!paths.length) return null
  const out = []
  for (const p of paths) {
    if (!Array.isArray(p) || !p.length || !p.every((h) => h && typeof h === 'object')) return null
    if (low(p[0].tokenIn) !== a || low(p[p.length - 1].tokenOut) !== b) return null
    for (let k = 0; k < p.length; k++) {
      if (!ADDRESS.test(low(p[k].tokenIn)) || !ADDRESS.test(low(p[k].tokenOut)) || low(p[k].tokenIn) === low(p[k].tokenOut)) return null
      if (k && low(p[k - 1].tokenOut) !== low(p[k].tokenIn)) return null
      if (!(ADDRESS.test(low(p[k].pool)) || V4_ID.test(low(p[k].pool)))) return null
    }
    if (typeof p[0].swapAmount !== 'string' || !/^\d{1,78}$/.test(p[0].swapAmount) || !(BigInt(p[0].swapAmount) > 0n)) return null
    out.push({ amountIn: p[0].swapAmount, hops: p })
  }
  return out
}

/** One pool's mid as tokens out per token in, an exact fraction [num, den]. */
const priceOf = (m) => { const s = BigInt(m.sqrtPriceX96); return m.zeroForOne ? [s * s, Q192] : [Q192, s * s] }

/**
 * The mid of a whole route across pools at `block`: what the route's input buys at every leg's mid, as an exact
 * fraction of base units of tokenOut, { mid_out: [num, den], legs, pools, block_number }, or null. Every leg's pool is
 * confirmed as singlePoolMid confirms one (a known factory for its pair, or a hookless v4 key), and every leg that trades
 * `stock` goes through a pool in `tracked` (pool life's pools of the token). Never throws.
 */
export async function routeMid ({ fetchImpl, url, chain, routeSummary, tokenIn, tokenOut, stock = tokenOut, tracked = null, block, head, blockTag = null }) {
  const paths = routePathsOf(routeSummary, tokenIn, tokenOut)
  if (!paths || !(tracked instanceof Set) || !tracked.size) return null
  const st = low(stock)
  const hops = paths.flatMap((p) => p.hops)
  // A stock leg pool life does not track: nothing vouches for that pool's slot0 as the stock's market.
  if (hops.some((h) => (low(h.tokenIn) === st || low(h.tokenOut) === st) && !tracked.has(low(h.pool)))) return null
  // One read per pool and direction; a v4 pool's key comes from its own hop.
  const legs = new Map()
  for (const h of hops) { const k = [low(h.pool), low(h.tokenIn), low(h.tokenOut)].join(); if (!legs.has(k)) legs.set(k, h) }
  const mids = new Map()
  try {
    await Promise.all([...legs].map(async ([k, h]) => { mids.set(k, await singlePoolMid({ fetchImpl, url, chain, pool: h.pool, hop: h, tokenIn: h.tokenIn, tokenOut: h.tokenOut, block, head, blockTag })) }))
  } catch (_) { return null }
  if ([...mids.values()].some((m) => !m)) return null
  let num = 0n, den = 1n
  for (const p of paths) {
    let pn = BigInt(p.amountIn), pd = 1n
    for (const h of p.hops) { const [n, d] = priceOf(mids.get([low(h.pool), low(h.tokenIn), low(h.tokenOut)].join())); pn *= n; pd *= d }
    num = num * pd + pn * den; den *= pd
  }
  if (!(num > 0n)) return null
  return { mid_out: [num.toString(), den.toString()], legs: hops.length, pools: [...new Set(hops.map((h) => low(h.pool)))], block_number: block }
}

/**
 * The mid KyberSwap's route is measured against, read against our own head pinned now: for a route through one pool,
 * singlePoolMid's answer; for a route across pools, routeMid's (`tracked`: the token's pools pool life tracks, a Set).
 * At the block the route's hops name (read_at 'quote_block'); when they name none, at our own head, if its time is
 * within MAX_HEAD_MID_LAG_S of the quote's (read_at 'head', quote_block null). Null on any doubt. Never throws.
 */
export async function midAtQuote ({ fetchImpl, url, chain, quote, tokenIn, tokenOut, stock = tokenOut, tracked = null }) {
  if (!quote || quote.result !== 'ok') return null
  const one = onePoolOf(quote.routeSummary)
  const named = quoteBlockOf(quote)
  let head
  try { head = await pinBlock(fetchImpl, url) } catch (_) { return null }
  let block = named
  if (block == null) {
    // No block named: our head, and only while its own time is the quote's moment.
    if (!Number.isSafeInteger(head.time) || !Number.isFinite(quote.quotedAt)) return null
    if (Math.abs(quote.quotedAt / 1000 - head.time) > MAX_HEAD_MID_LAG_S) return null
    block = head.number
  }
  // A mid read at our head names that head's hash too: the wallet's dry run is pinned to the same block (stocks-simulate),
  // so its credit and this mid are of one moment of the pool.
  // Read at our head, the mid is read by that head's hash (EIP-1898, canonical): the same block the dry run is pinned to.
  const blockTag = named == null && /^0x[0-9a-f]{64}$/.test(String(head.hash)) ? { blockHash: head.hash, requireCanonical: true } : null
  const at = { read_at: named == null ? 'head' : 'quote_block', quote_block: named, ...(named == null ? { block_hash: head.hash } : {}) }
  if (one) {
    const m = await singlePoolMid({ fetchImpl, url, chain, pool: one.pool, hop: one.hop, tokenIn, tokenOut, block, head, blockTag })
    return m ? { ...m, ...at } : null
  }
  const m = await routeMid({ fetchImpl, url, chain, routeSummary: quote.routeSummary, tokenIn, tokenOut, stock, tracked, block, head, blockTag })
  return m ? { ...m, route: true, ...at } : null
}

/**
 * The token's own paused() at a pinned head: { paused: true | false | null, block, checked_at, source, reason }.
 * `reason` is null when the chain answered, else why there is no answer. Never throws.
 */
export async function tokenPause ({ fetchImpl, url, token, now = Date.now }) {
  // block_time: the pinned head's own time (seconds), so check_before_buy can hold a price to how current the chain is.
  const out = (paused, block, reason, time = null) => ({ paused, block, block_time: Number.isSafeInteger(time) ? time : null, checked_at: new Date(now()).toISOString(), source: 'paused()', reason })
  if (!url || !ADDRESS.test(low(token))) return out(null, null, 'rpc_unavailable')
  let head
  try { head = await pinBlock(fetchImpl, url) } catch (_) { return out(null, null, 'rpc_unavailable') }
  let res
  try { res = await multicall(fetchImpl, url, [call(low(token), PAUSED_SELECTOR)], head.number) } catch (_) { return out(null, head.number, 'rpc_unavailable', head.time) }
  const r = Array.isArray(res) ? res[0] : null
  const h = r && r.success ? String(r.data || '').replace(/^0x/, '') : ''
  // Exactly one word, 0 or 1: anything else is not a boolean, and is not read as one.
  if (h.length !== 64) return out(null, head.number, 'unreadable', head.time)
  const v = BigInt('0x' + h)
  return v === 0n ? out(false, head.number, null, head.time) : v === 1n ? out(true, head.number, null, head.time) : out(null, head.number, 'unreadable', head.time)
}
