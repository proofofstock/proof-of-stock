// apps/simulate/quote-kyberswap.mjs: KyberSwap's route API as a quote adapter for simulate_buy (docs/simulate-buy-tz.md
// §3.2): the second line on Base, the primary on Robinhood Chain, and the builder of the swap the Robinhood Chain dry run
// simulates. No key; the server names itself in x-client-id.
//
// ⚠ ITS ANSWER IS UNTRUSTED INPUT. A quote must be for exactly the tokens and the amount we asked: tokenIn, tokenOut and
//   amountIn are held to ours, as agent-buy.mjs holds them, or the answer is `unknown`, `quote_mismatch`. amountOut must
//   be a decimal string of base units above zero (`quote_empty`). Exchange names are cut to 32 characters of
//   [a-z0-9-/] and are labels only: they never enter our sentence.
// ⚠ WE DO NOT TAKE ITS DOLLAR FIGURES FOR THE TOKEN. amountInUsd / amountOutUsd price the stock token by the aggregator's
//   own oracle; every dollar figure of ours comes from the stable's amount and the issuer's reference. Its gas in USD is
//   taken: that is the chain's gas, not the token.
// ⚠ IT NEVER SIGNS AND NEVER SENDS. `build` asks for calldata for the dry run; nothing here holds a key.
// ⚠ NO BUILD WITH A FEE IS RUN (09.12). KyberSwap's build builds whatever fee the route summary it is sent names
//   (extraFee), added or raised on the way, without a new route (read 09.12 against the live API). We never ask for a
//   fee, so a summary that names one is not built, and a build whose own fee lists are not empty is not run: both are
//   `build_has_fee`, said as the dry run's reason, never dry-run as the route quoted.

import { keccak256 } from '../../evm/core/stocks/evm-tx.mjs'
import { UNISWAP_V4_POOL_MANAGER } from '../../evm/core/stocks/b20.mjs'
import { BASE_DESCRIPTOR } from '../../evm/chains/base/descriptor.mjs'
import { ROBINHOOD_DESCRIPTOR } from '../../evm/chains/robinhood/descriptor.mjs'

export const KYBER_API = 'https://aggregator-api.kyberswap.com'
export const KYBER_CLIENT_ID = 'proofofstock-server'
export const AGGREGATOR_TIMEOUT_MS = 10_000
const CHAIN_PATH = Object.freeze({ base: 'base', robinhood: 'robinhood' })
const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const POOL_ID = /^0x[0-9a-f]{64}$/
const UNITS = /^\d{1,78}$/
const low = (s) => String(s || '').toLowerCase()

/** An exchange name as a label: lower case, [a-z0-9-/] only, at most 32 characters. */
export const labelOf = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\-/]/g, '').slice(0, 32) || 'unnamed'

const headers = (extra = {}) => ({ accept: 'application/json', 'x-client-id': KYBER_CLIENT_ID, ...extra })

/** Thrown by a fetchImpl that is out of aggregator permits (apps/stocks-simulate.mjs): the call was never made. */
export const BUSY_MARK = 'aggregator-busy'

async function getJson (fetchImpl, url, init = {}) {
  let r
  try { r = await fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(AGGREGATOR_TIMEOUT_MS) }) } catch (e) { return e && e.message === BUSY_MARK ? { busy: true } : { down: true } }
  let body = null
  try { body = await r.json() } catch (_) { body = null }
  return { status: r.status, body }
}

// KyberSwap's documented "route not found" answer: a 4xx carrying its error code 4008, and nothing else. A message that
// happens to say "no route" (a 5xx, a proxy's "no route to host") is an outage, never a fact about the market.
export const NO_ROUTE_CODES = Object.freeze([4008])
const NO_ROUTE = (r) => r.status >= 400 && r.status < 500 && r.status !== 429 && r.body && typeof r.body === 'object' && NO_ROUTE_CODES.includes(r.body.code)
// KyberSwap's "token not found" (4011, a 4xx): the aggregator does not know the token at all, so it has no route for it.
// That is a fact about the venue (most of Dinari's dShares on Base, core-truth audit 10.12), never an outage, and is
// said apart from a plain no route.
export const TOKEN_UNKNOWN_CODES = Object.freeze([4011])
// Only a 400 with that code: a key refused (401), a WAF (403), a wrong path (404) is the source unreadable whatever its
// body says (outside review of #467, 10.12).
const TOKEN_UNKNOWN = (r) => r.status === 400 && r.body && typeof r.body === 'object' && TOKEN_UNKNOWN_CODES.includes(r.body.code)
/** A base-unit amount as the API must send it: a decimal string. A JSON number may already have been rounded. */
const isUnits = (v) => typeof v === 'string' && UNITS.test(v)
/** A number field the API may leave out: null when absent or not a number, never a zero made from null. */
const numOrNull = (v) => ((typeof v === 'string' && /^\d+(\.\d+)?$/.test(v)) || (typeof v === 'number' && Number.isFinite(v) && v >= 0) ? Number(v) : null)

/**
 * A route that splits and joins again (07.12): the stable is split across venues, part of it through another token
 * (WETH, say), and the paths from that token join the rest. KyberSwap answers so for larger amounts, and the route is
 * then not a list of paths from tokenIn to tokenOut: some paths end in the other token and others start from it.
 * Recognized only when the whole route holds together: every hop names both its tokens and chains in its path, the
 * paths that start at tokenIn spend exactly amountIn, at least one path reaches tokenOut, no path ends where it
 * started, every path that stops short
 * of tokenOut stops in a token another path starts from, and every path that starts elsewhere starts from a token
 * another path stops in. We do not check the amounts through the other token, so such a route is still no quote; but
 * it is the aggregator's route for this size, not a quote for something else, and the answer says which.
 */
export function isMergedRoute (rs, tokenIn, tokenOut, amountIn) {
  const tin = low(tokenIn), tout = low(tokenOut)
  let spent = 0n, merged = false, reaches = false
  const starts = new Set(), stops = new Set()
  for (const p of rs.route) {
    if (p.some((h) => !ADDRESS.test(String(h.tokenIn || '')) || !ADDRESS.test(String(h.tokenOut || '')))) return false
    for (let i = 1; i < p.length; i++) if (low(p[i].tokenIn) !== low(p[i - 1].tokenOut)) return false
    if (!isUnits(p[0].swapAmount)) return false
    const s = low(p[0].tokenIn), e = low(p[p.length - 1].tokenOut)
    if (s === e) return false // a path that ends where it started joins nothing
    if (s === tin) spent += BigInt(p[0].swapAmount)
    else if (s === tout) return false
    else { merged = true; starts.add(s) }
    if (e === tout) reaches = true
    else if (e === tin) return false
    else { merged = true; stops.add(e) }
  }
  if (!merged || !reaches || spent !== BigInt(amountIn)) return false
  return [...starts].every((t) => stops.has(t)) && [...stops].every((t) => starts.has(t))
}

/**
 * The route itself, held to what was asked: every path starts with tokenIn and ends with tokenOut, its hops chain
 * (each hop's tokenOut is the next one's tokenIn), and the paths' input amounts add up to amountIn. Null when it holds;
 * `route_unverified` for a route that splits and joins again (isMergedRoute), `quote_mismatch` for anything else.
 */
export function routeProblem (rs, tokenIn, tokenOut, amountIn) {
  const paths = Array.isArray(rs.route) ? rs.route : null
  if (!paths || !paths.length || paths.some((p) => !Array.isArray(p) || !p.length || p.some((s) => !s || typeof s !== 'object'))) return 'quote_mismatch'
  if (isMergedRoute(rs, tokenIn, tokenOut, amountIn)) return 'route_unverified'
  let sum = 0n
  for (const p of paths) {
    // Every hop names both its tokens: two hops with no intermediate address are no chain.
    if (p.some((h) => !ADDRESS.test(String(h.tokenIn || '')) || !ADDRESS.test(String(h.tokenOut || '')))) return 'quote_mismatch'
    if (low(p[0].tokenIn) !== low(tokenIn) || low(p[p.length - 1].tokenOut) !== low(tokenOut)) return 'quote_mismatch'
    for (let i = 1; i < p.length; i++) if (low(p[i].tokenIn) !== low(p[i - 1].tokenOut)) return 'quote_mismatch'
    if (!isUnits(p[0].swapAmount)) return 'quote_mismatch'
    sum += BigInt(p[0].swapAmount)
  }
  return sum === BigInt(amountIn) ? null : 'quote_mismatch'
}

/**
 * The route's own outputs held to the summary's: the paths' last hops must each name a base-unit amount out, and their
 * sum must be the summary's amountOut, less an explicit fee the summary itself declares on the output
 * (`extraFee.chargeFeeBy: "currency_out"`, an amount or, with `isInBps`, basis points of the sum, rounded either way by
 * one unit). Anything else is a summary whose price its own route contradicts: null when they agree, else the reason.
 */
export function outputProblem (rs) {
  if (!isUnits(rs.amountOut)) return 'quote_mismatch'
  let sum = 0n
  for (const p of rs.route) {
    const last = p[p.length - 1]
    if (!isUnits(last.amountOut)) return 'quote_mismatch'
    sum += BigInt(last.amountOut)
  }
  const out = BigInt(rs.amountOut)
  if (sum === out) return null
  const f = rs.extraFee && typeof rs.extraFee === 'object' ? rs.extraFee : null
  if (!f || f.chargeFeeBy !== 'currency_out' || !isUnits(String(f.feeAmount ?? ''))) return 'quote_mismatch'
  const fee = f.isInBps ? (sum * BigInt(f.feeAmount)) / 10_000n : BigInt(f.feeAmount)
  const d = sum - fee - out
  return d >= -1n && d <= 1n ? null : 'quote_mismatch'
}

/** A KyberSwap DEX id as includedSources takes it. */
const SOURCE_ID = /^[a-z0-9][a-z0-9_.-]{0,63}$/

/**
 * The stock pools of an ok quote's route that pool life does not track (`tracked`, a Set of pool ids): [] when every
 * one is tracked, null when the route's stock pools cannot all be named (a hop with no pool we can read).
 */
export function untrackedStockPools (q, tracked) {
  const ids = q && q.result === 'ok' && q.route ? q.route.stock_pool_ids : null
  if (!Array.isArray(ids) || !ids.length) return null
  return ids.map(low).filter((x) => !(tracked instanceof Set) || !tracked.has(x))
}

/**
 * The venues (DEX ids, as the route's hops name them in `exchange`) of the route's hops that trade `stock` through a
 * pool pool life tracks: what a retry restricts the route to. [] when no such hop names a plain id.
 */
export function trackedSourcesOf (q, tracked, stock) {
  const hops = q && q.result === 'ok' && q.routeSummary && Array.isArray(q.routeSummary.route) ? q.routeSummary.route.flat() : []
  const token = low(stock)
  if (!(tracked instanceof Set)) return []
  return [...new Set(hops.filter((h) => h && (low(h.tokenIn) === token || low(h.tokenOut) === token) && tracked.has(low(h.pool))).map((h) => low(h.exchange)).filter((x) => SOURCE_ID.test(x)))].sort()
}

/** The one pool a whole route goes through, every path a single hop in it; null for any other route. */
export function singlePoolOf (rs) {
  const swaps = rs.route.flat()
  if (!rs.route.every((p) => p.length === 1)) return null
  const pools = [...new Set(swaps.map((s) => low(s.pool)))]
  return pools.length === 1 && ADDRESS.test(pools[0]) ? pools[0] : null
}

/**
 * One quote: { result: 'ok', source, amountOut, amountIn, gasUnits, gasUsd, route: { kind, pools, hops }, poolAddresses,
 * deliveringPool, routeSummary, quotedAt } or { result: 'no_route' | 'unknown', reason }.
 */
export async function kyberQuote ({ fetchImpl, chain, tokenIn, tokenOut, amountIn, stock = tokenOut, now = Date.now, includedSources = null }) {
  const p = CHAIN_PATH[chain]
  if (!p) return { result: 'unknown', reason: 'aggregator_unavailable', source: 'kyberswap' }
  // `includedSources`: the venues (KyberSwap's DEX ids) a route may go through, for the retry toward tracked pools. Its
  // routes API has no filter by pool; anything that is not a list of plain ids is not sent, and the route is unfiltered.
  const only = Array.isArray(includedSources) && includedSources.length && includedSources.every((x) => SOURCE_ID.test(x)) ? includedSources : null
  const url = `${KYBER_API}/${p}/api/v1/routes?tokenIn=${low(tokenIn)}&tokenOut=${low(tokenOut)}&amountIn=${String(amountIn)}&gasInclude=true${only ? '&includedSources=' + only.join(',') : ''}`
  const r = await getJson(fetchImpl, url, { headers: headers() })
  const at = now()
  if (r.busy || r.status === 429) return { result: 'unknown', reason: 'aggregator_busy', source: 'kyberswap', quotedAt: null }
  if (r.down) return { result: 'unknown', reason: 'aggregator_unavailable', source: 'kyberswap', quotedAt: at }
  if (NO_ROUTE(r)) return { result: 'no_route', source: 'kyberswap', quotedAt: at }
  if (TOKEN_UNKNOWN(r)) return { result: 'no_route', reason: 'token_unknown_to_aggregator', source: 'kyberswap', quotedAt: at }
  const rs = r.status === 200 && r.body && r.body.data && r.body.data.routeSummary
  if (!rs || typeof rs !== 'object') return { result: 'unknown', reason: 'aggregator_unavailable', source: 'kyberswap', quotedAt: at }
  // Held to the checked contract exactly, both ways round: a quote for another token or another amount is no quote.
  if (low(rs.tokenIn) !== low(tokenIn) || low(rs.tokenOut) !== low(tokenOut)) return { result: 'unknown', reason: 'quote_mismatch', source: 'kyberswap', quotedAt: at }
  if (!isUnits(rs.amountIn) || rs.amountIn !== String(amountIn)) return { result: 'unknown', reason: 'quote_mismatch', source: 'kyberswap', quotedAt: at }
  if (!isUnits(rs.amountOut) || !(BigInt(rs.amountOut) > 0n)) return { result: 'unknown', reason: 'quote_empty', source: 'kyberswap', quotedAt: at }
  // ...and so is a summary whose route ends in another token than the one it names.
  // ...and so is one whose route's own outputs do not add up to the amount it names (v2.3).
  const bad = routeProblem(rs, tokenIn, tokenOut, amountIn) || outputProblem(rs)
  if (bad) return { result: 'unknown', reason: bad, source: 'kyberswap', quotedAt: at }
  const swaps = rs.route.flat()
  const pools = [...new Set(swaps.map((s) => labelOf(s.exchange)))]
  const poolAddresses = [...new Set(swaps.map((s) => low(s.pool)).filter((a) => ADDRESS.test(a)))]
  // The pool that hands the stock token over: the probe of a wrapped revert sends one unit from there (sim-evm.mjs).
  const delivering = swaps.find((s) => low(s.tokenOut) === low(tokenOut) && ADDRESS.test(low(s.pool)))
  // Every pool that hands the stock token over, on every split of the route: each one sends it (the B20 sender scope).
  const deliveringPools = [...new Set(swaps.filter((s) => low(s.tokenOut) === low(tokenOut) && ADDRESS.test(low(s.pool))).map((s) => low(s.pool)))]
  // A delivering hop through a pool the route itself names as Uniswap v4 (a 32-byte id, an exchange called v4): the
  // PoolManager holds and sends the token. Any other delivering hop without a 20-byte address is opaque: we cannot say
  // who sends the token, and the caller treats that line as unchecked.
  const delivering_ = swaps.filter((s) => low(s.tokenOut) === low(tokenOut))
  const isV4 = (s) => /^0x[0-9a-f]{64}$/.test(low(s.pool)) && /v4/i.test(String(s.exchange || ''))
  const deliveringV4 = delivering_.some(isV4)
  const deliveringOpaque = delivering_.some((s) => !ADDRESS.test(low(s.pool)) && !isV4(s))
  // The other end, for a sell-back: every pool that takes tokenIn in (the receiver of that transfer), the v4
  // PoolManager when such a hop is a v4 pool, and whether one of them cannot be named.
  const receiving_ = swaps.filter((s) => low(s.tokenIn) === low(tokenIn))
  const receivingPools = [...new Set(receiving_.filter((s) => ADDRESS.test(low(s.pool))).map((s) => low(s.pool)))]
  const receivingV4 = receiving_.some(isV4)
  const receivingOpaque = receiving_.some((s) => !ADDRESS.test(low(s.pool)) && !isV4(s))
  // Every pool the route goes through, by its id, for check_before_buy's pool_not_drained_24h: null when one hop names
  // no pool we can read (neither a 20-byte address nor a v4 pool id), so that no pool of the route goes unchecked.
  const ids = swaps.map((s) => low(s.pool))
  const poolIds = ids.every((a) => ADDRESS.test(a) || POOL_ID.test(a)) ? [...new Set(ids)] : null
  // The pools of the route that trade the stock (a swap that takes it in or hands it out): the stock's own pools, which
  // check_before_buy judges by pool life; the others are hops between other tokens (USDC, WETH), named, not judged. The
  // stock is the token bought on a buy and the token sold on a sell-back (tokenIn there): the caller names it, `stock`.
  const st = low(stock)
  const stockPoolIds = poolIds ? [...new Set(swaps.filter((s) => low(s.tokenOut) === st || low(s.tokenIn) === st).map((s) => low(s.pool)))] : null
  // Each split of the route with the share of the amount it carries (its first hop's swapAmount over amountIn: they add
  // up to amountIn, routeProblem), so check_before_buy can say how much of a buy goes through a pool it could not check
  // (outside review of #545, 15.12). Data only: no rule reads a share. Null with pool_ids.
  const splitShares = poolIds ? rs.route.map((p) => ({ pool_ids: [...new Set(p.map((h) => low(h.pool)))], share: Number((BigInt(p[0].swapAmount) * 1_000_000n) / BigInt(rs.amountIn)) / 1e6 })) : null
  const gas = numOrNull(rs.gas), gasUsd = numOrNull(rs.gasUsd)
  return {
    result: 'ok', source: 'kyberswap', amountIn: rs.amountIn, amountOut: rs.amountOut, quotedAt: at,
    gasUnits: gas != null && gas > 0 ? gas : null, gasUsd, gasBasis: 'aggregator_estimate',
    route: { kind: 'aggregator', pools, hops: Math.max(...rs.route.map((x) => x.length)), splits: rs.route.length, pool_ids: poolIds, stock_pool_ids: stockPoolIds, split_shares: splitShares },
    poolAddresses, deliveringPool: delivering ? low(delivering.pool) : null, deliveringPools, deliveringV4, deliveringOpaque, receivingPools, receivingV4, receivingOpaque, singlePool: singlePoolOf(rs), routePools: [...new Set(swaps.map((s) => low(s.pool)))], routeSummary: rs,
  }
}

// ── What each quoted pool must leave in the executor data ─────────────────────────────────────────────────────────
// A pool with an address is named by it. A Uniswap v4 pool has no address: the route names it by its id, and the
// executor carries its PoolKey instead (read 30.11 against live builds on both chains). The id is keccak256 of the
// ABI-encoded key, so the key KyberSwap sends with the hop is held to the id first, and then found in the executor.
// A Fermi hop names its settlement contract in a composite id. Any other pool (a market maker's quote, an id we cannot
// recompute) has nothing to hold the build to, and its build stays `build_unverified`.

/** The v4 PoolManager each chain's v4 hops go through. Robinhood Chain's as KyberSwap's own routes name it (30.11). */
export const V4_POOL_MANAGERS = Object.freeze({ base: UNISWAP_V4_POOL_MANAGER.toLowerCase(), robinhood: '0x8366a39cc670b4001a1121b8f6a443a643e40951' })
/** The wrapped native token a route names where a v4 pool holds native ETH (currency 0x0), per chain (the descriptors). */
export const WRAPPED_NATIVE = Object.freeze({ base: BASE_DESCRIPTOR.wrappedNative.toLowerCase(), robinhood: ROBINHOOD_DESCRIPTOR.wrappedNative.toLowerCase() })
/** Fermi's settlement contract per chain, as every Fermi hop on Base named it (30.11). A chain without one has none. */
export const FERMI_SETTLEMENT = Object.freeze({ base: '0xe2e3f51dd6b30b665fbe857e5a9abd12280fd0cf' })
const word = (hex) => hex.padStart(64, '0')
const ZERO_ADDRESS = '0x' + '0'.repeat(40)
/** A v4 pool's currency for a hop's token: the token itself, or native ETH (0x0) where the route names the wrapped one. */
const currencyOf = (pxToken, hopToken, chain) => (pxToken === hopToken || (pxToken === ZERO_ADDRESS && hopToken === WRAPPED_NATIVE[chain]) ? pxToken : null)
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi

/** A v4 pool's id from its key: keccak256(abi.encode(currency0, currency1, fee, tickSpacing, hooks)), 0x-hex. */
export function v4PoolId ({ currency0, currency1, fee, tickSpacing, hooks }) {
  const ts = BigInt.asUintN(256, BigInt(tickSpacing)).toString(16)
  const hex = word(low(currency0).slice(2)) + word(low(currency1).slice(2)) + word(fee.toString(16)) + word(ts) + word(low(hooks).slice(2))
  return '0x' + keccak256(Buffer.from(hex, 'hex')).toString('hex')
}

/**
 * What one hop's pool must leave in the executor data for the build to be the route quoted: hex strings (no 0x) that
 * must all appear there, or a pattern that must match it, or null when the hop names its pool in a way no build can be
 * held to.
 */
export function poolEvidence (s, chain) {
  const pool = low(s && s.pool), tIn = low(s && s.tokenIn), tOut = low(s && s.tokenOut)
  if (ADDRESS.test(pool)) return [pool.slice(2)]
  const ex = String((s && s.exchange) || '')
  const px = s && s.poolExtra && typeof s.poolExtra === 'object' ? s.poolExtra : null
  if (/^0x[0-9a-f]{64}$/.test(pool) && /^uniswap-v4/.test(ex) && px) {
    const manager = V4_POOL_MANAGERS[chain]
    const hooks = low(px.hookAddress)
    if (!manager || low(px.manager) !== manager || !ADDRESS.test(hooks) || !isInt(px.fee, 0, 0xffffff) || !isInt(px.tickSpacing, 1, 0x7fff)) return null
    if (!ADDRESS.test(tIn) || !ADDRESS.test(tOut) || tIn === tOut) return null
    const cIn = currencyOf(low(px.tokenIn), tIn, chain), cOut = currencyOf(low(px.tokenOut), tOut, chain)
    if (!cIn || !cOut || cIn === cOut) return null
    const [currency0, currency1] = cIn < cOut ? [cIn, cOut] : [cOut, cIn]
    if (v4PoolId({ currency0, currency1, fee: px.fee, tickSpacing: px.tickSpacing, hooks }) !== pool) return null
    // The manager it is called on, and the key as v4's own swap encodes it, in one piece: the input currency, four
    // words (amount and offsets), then the path key: the output currency, fee, tick spacing, hooks. Every live v4
    // build read on both chains (30.11) carried it so; a key scattered across the data is not this pool.
    const key = word(cIn.slice(2)) + '(?:[0-9a-f]{64}){4}' + word(cOut.slice(2)) + word(px.fee.toString(16)) + word(px.tickSpacing.toString(16)) + word(hooks.slice(2))
    return [manager.slice(2), new RegExp(key)]
  }
  // A Fermi hop: "settlement_tokenOut_tokenIn" (as every live Fermi hop on Base named it, 30.11), the settlement
  // contract pinned for the chain, and both tokens of the pair carried in the executor data with it.
  const m = /^(0x[0-9a-f]{40})_(0x[0-9a-f]{40})_(0x[0-9a-f]{40})$/.exec(pool)
  const fermi = FERMI_SETTLEMENT[chain]
  if (m && ex === 'fermi' && fermi && m[1] === fermi && px && low(px.fS) === fermi && m[2] === tOut && m[3] === tIn) return [fermi.slice(2), tIn.slice(2), tOut.slice(2)]
  return null
}

/** The evidence of every distinct pool of a quoted route, in route order; an entry is null where a pool has none. */
export function routeEvidence (rs, chain) {
  const seen = new Map()
  for (const s of (rs && Array.isArray(rs.route) ? rs.route : []).flat()) if (s && !seen.has(low(s.pool))) seen.set(low(s.pool), poolEvidence(s, chain))
  return [...seen.values()]
}

// ── The built swap, decoded ───────────────────────────────────────────────────────────────────────────────────────
// KyberSwap's MetaAggregationRouterV2 takes a SwapDescriptionV2 in either of its two entry points; both are decoded
// here, strictly, and nothing else is run. Read from the router's verified source and checked 27.11 against a live
// build on both chains, which used `swap`.
const DESC = '(address,address,address[],uint256[],address[],uint256[],address,uint256,uint256,uint256,bytes)'
const sel = (sig) => keccak256(Buffer.from(sig, 'utf8')).subarray(0, 4).toString('hex')
/** SwapDescriptionV2's flags: bit 0 is _PARTIAL_FILL (the router may stop before the whole input is spent). */
export const PARTIAL_FILL = 1n
export const ROUTER_SELECTORS = Object.freeze({ swap: sel(`swap((address,address,bytes,${DESC},bytes))`), swapSimpleMode: sel(`swapSimpleMode(address,${DESC},bytes,bytes)`) })

/**
 * The swap description inside a built call: { entry, srcToken, dstToken, srcReceivers, srcAmounts, dstReceiver,
 * amount, minReturnAmount } or null when the selector is not one we decode or the data does not decode as ABI.
 */
export function decodeKyberSwap (data) {
  const h = String(data || '').toLowerCase().replace(/^0x/, '')
  if (!/^[0-9a-f]*$/.test(h) || h.length < 8 || (h.length - 8) % 64) return null
  const body = h.slice(8), words = body.length / 64
  const w = (i) => { if (!Number.isInteger(i) || i < 0 || i >= words) throw new Error('out of range'); return BigInt('0x' + body.slice(i * 64, i * 64 + 64)) }
  const at = (byteOff) => { if (byteOff % 32n) throw new Error('unaligned'); return Number(byteOff / 32n) }
  const addr = (i) => { const x = w(i); if (x >> 160n) throw new Error('not an address'); return '0x' + x.toString(16).padStart(40, '0') }
  const arr = (i, kind) => { const n = Number(w(i)); if (n > 64) throw new Error('too long'); return Array.from({ length: n }, (_, k) => (kind === 'addr' ? addr(i + 1 + k) : w(i + 1 + k).toString())) }
  try {
    let d, entry, executorBytes, callTarget, dataAt
    if (h.startsWith(ROUTER_SELECTORS.swap)) { const t = at(w(0)); d = t + at(w(t + 3)); dataAt = t + at(w(t + 2)); executorBytes = w(dataAt); callTarget = addr(t); entry = 'swap' }
    else if (h.startsWith(ROUTER_SELECTORS.swapSimpleMode)) { d = at(w(1)); dataAt = at(w(2)); executorBytes = w(dataAt); callTarget = addr(0); entry = 'swapSimpleMode' }
    else return null
    return { entry, srcToken: addr(d), dstToken: addr(d + 1), srcReceivers: arr(d + at(w(d + 2)), 'addr'), srcAmounts: arr(d + at(w(d + 3))), dstReceiver: addr(d + 6), amount: w(d + 7).toString(), minReturnAmount: w(d + 8).toString(), feeReceivers: arr(d + at(w(d + 4)), 'addr'), feeAmounts: arr(d + at(w(d + 5))), flags: w(d + 9).toString(), executorBytes: executorBytes.toString(), callTarget, executorData: executorBytes > BigInt(body.length) ? null : body.slice((dataAt + 1) * 64, (dataAt + 1) * 64 + Number(executorBytes) * 2) }
  } catch (_) { return null }
}

/**
 * The swap KyberSwap builds for `wallet` from a quote's routeSummary, decoded and held to what was asked: { ok: true,
 * to, data, payTo, desc } or { ok: false, reason }. `build_unverified` is a call we cannot decode (another entry point);
 * `build_mismatch` one that sells another token, buys another, pays someone else or spends another amount; a build whose
 * input goes to a receiver outside the quoted route's pools (`routePools`), or whose executor data does not carry
 * every pool of the quoted `routeSummary` (routeEvidence), is `build_unverified` too. Neither is run. The router it names is checked against the allowlist by the simulator.
 */
export async function kyberBuild ({ fetchImpl, chain, routeSummary, wallet, slippageBps, tokenIn, tokenOut, amountIn, deadline = null, routePools = null }) {
  const p = CHAIN_PATH[chain]
  if (!p || !routeSummary) return { ok: false, reason: 'build_failed' }
  // A summary that names a fee is not sent to be built: the build would carry it (09.12).
  if (hasExtraFee(routeSummary)) return { ok: false, reason: 'build_has_fee' }
  const r = await getJson(fetchImpl, `${KYBER_API}/${p}/api/v1/route/build`, { method: 'POST', headers: headers({ 'content-type': 'application/json' }), body: JSON.stringify({ routeSummary, sender: wallet, recipient: wallet, slippageTolerance: slippageBps, ...(Number.isFinite(deadline) ? { deadline } : {}) }) })
  if (r.busy || r.status === 429) return { ok: false, reason: 'aggregator_busy' }
  const tx = !r.down && r.status === 200 && r.body && r.body.data
  if (!tx || !ADDRESS.test(String(tx.routerAddress || '')) || !/^0x[0-9a-fA-F]{8,}$/.test(String(tx.data || ''))) return { ok: false, reason: 'build_failed' }
  const desc = decodeKyberSwap(tx.data)
  if (!desc) return { ok: false, reason: 'build_unverified', to: low(tx.routerAddress) }
  // The router pays dstReceiver, or msg.sender when it is zero: the dry run calls from the wallet, so either is the wallet.
  const paysWallet = desc.dstReceiver === low(wallet) || /^0x0{40}$/.test(desc.dstReceiver)
  // A partial fill (flag bit 0) may spend less than asked; the swap entry point carries executor data, which the real
  // router requires. How much the wallet actually spends is not read from the description (simple mode pulls by its
  // executor data, a source fee by separate transfers): the dry run measures it as a balance change.
  const partialFill = (BigInt(desc.flags) & PARTIAL_FILL) !== 0n
  if (desc.srcToken !== low(tokenIn) || desc.dstToken !== low(tokenOut) || !paysWallet || desc.amount !== String(amountIn) || partialFill || !(BigInt(desc.minReturnAmount) > 0n)) return { ok: false, reason: 'build_mismatch', to: low(tx.routerAddress) }
  // A build that pays anyone a fee is not the swap asked for: we never ask for one (09.12).
  if (desc.feeReceivers.length || desc.feeAmounts.length) return { ok: false, reason: 'build_has_fee', to: low(tx.routerAddress) }
  if (desc.entry === 'swap' && !(BigInt(desc.executorBytes) > 0n)) return { ok: false, reason: 'build_unverified', to: low(tx.routerAddress) }
  // The swap built must be the route quoted (v2.3). Its input goes only to a pool of that route or to the executor the
  // same call names (a live build sends it to the executor, 28.11), and every pool of the quoted route leaves its
  // evidence in the executor's own data, where the path it runs is written: its address, or a v4 pool's key held to its
  // id (poolEvidence). A build that sends the input elsewhere, or whose path does not carry the quoted pools, is not
  // run. (Read 28.11 and 30.11 against live builds on both chains.)
  const pools = [...new Set((Array.isArray(routePools) ? routePools : []).map(low))]
  const exe = String(desc.executorData || '')
  const receiversOk = desc.srcReceivers.length > 0 && desc.srcReceivers.every((r) => pools.includes(low(r)) || low(r) === low(desc.callTarget))
  const evidence = routeEvidence(routeSummary, chain)
  const pathOk = pools.length > 0 && evidence.length > 0 && evidence.every((e) => Array.isArray(e) && e.length > 0 && e.every((x) => (typeof x === 'string' ? exe.includes(x) : x.test(exe))))
  if (!receiversOk || !pathOk) return { ok: false, reason: 'build_unverified', to: low(tx.routerAddress) }
  return { ok: true, to: low(tx.routerAddress), data: String(tx.data).toLowerCase(), payTo: desc.srcReceivers[0] || null, desc, deadline: Number.isFinite(deadline) ? deadline : null }
}

/** True when a route summary names a fee (extraFee with an amount other than none or zero): such a route is never built. */
export function hasExtraFee (rs) {
  const x = rs && rs.extraFee
  if (x == null) return false
  if (typeof x !== 'object') return true
  const a = x.feeAmount == null ? '' : String(x.feeAmount).trim()
  return !(a === '' || /^0+(,0+)*$/.test(a))
}

/** The router's return, (uint256 returnAmount, uint256 gasUsed): the amount out, or null when it is not two words. */
export function decodeKyberReturn (hex) {
  const h = String(hex || '').replace(/^0x/, '')
  return /^[0-9a-fA-F]{128}$/.test(h) ? BigInt('0x' + h.slice(0, 64)) : null
}
