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
// ⚠ ANY DOUBT IS NO MID. No block, a block out of range, a pool no factory names, a v4 key that does not hold, a slot0
//   that fails or is no price, a node that cannot serve the block: null, and the impact stays unknown
//   (no_mid_at_quote), exactly as before. A route across pools, or a market maker's quote (no pool), has no mid here.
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
export async function singlePoolMid ({ fetchImpl, url, chain, pool, tokenIn, tokenOut, block, head, hop = null }) {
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
    ;[res, now] = await Promise.all([multicall(fetchImpl, url, plan.calls, block), old ? multicall(fetchImpl, url, plan.calls.slice(-1), head.number) : null])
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
 * The mid of the one pool KyberSwap's whole route goes through, at the block its hop names, against our own head
 * pinned now: singlePoolMid's answer or null. Never throws.
 */
export async function midAtQuote ({ fetchImpl, url, chain, quote, tokenIn, tokenOut }) {
  if (!quote || quote.result !== 'ok') return null
  const one = onePoolOf(quote.routeSummary)
  const block = quoteBlockOf(quote)
  if (!one || block == null) return null
  let head
  try { head = await pinBlock(fetchImpl, url) } catch (_) { return null }
  return singlePoolMid({ fetchImpl, url, chain, pool: one.pool, hop: one.hop, tokenIn, tokenOut, block, head })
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
