// apps/simulate/quote-aerodrome.mjs: Aerodrome's own quote on Base for simulate_buy (docs/simulate-buy-tz.md §3.1, v2.2):
// read from its Slipstream contracts by eth_call, no API. The primary quote on Base, and the swap the Base dry run
// simulates (`exactInputSingle`, encoded here).
//
// ⚠ PINNED PER FACTORY. Each Slipstream pool factory has its own quoter and SwapRouter. We quote only through a factory
//   whose pair is pinned below (SLIPSTREAM), and every quote proves the pairing at the same pinned block first: a pair
//   that does not prove it is off (`quoter_mismatch`), never guessed. Two kinds of quoter (15.12):
//     quoterV2    the Quoter answers `factory()` itself; it and the Router's `factory()` are asked in the quote's batch.
//     metaquoter  Slipstream V3's Metaquoter quotes by pool and answers no `factory()`. The pairing is proved through
//                 the pool instead: the Router's `factory()` is the factory, the factory's getPool names the pool, and
//                 the pool's own `factory()` names the factory back, all at the one block. A pool that fails any of it
//                 is not quoted. The Router is part of the proof here, so an unpaired Router means no quote at all.
//   A factory the recorder reads with no confirmed quoter (UNCONFIRMED_FACTORIES, none since 15.12) gets no quote, and
//   when the token's pools sit only there the answer says so (`venue_unconfirmed`), never `no_route`.
// ⚠ THE POOL'S OWN MID, BESIDE THE QUOTE (v2.3). The chosen pool's slot0 is read at the same block, and the quote's
//   effective price is compared with that pool's own mid price: a drained one-sided pool answers a real but tiny
//   amount, and this impact is what tells the orchestration it is not a price to answer with (simulate.mjs fitOf).
// ⚠ A REVERT IS A SKIP, NEVER A ZERO. The Quoter reverts for a tick spacing with no pool, or a pool it cannot route the
//   size through; that pool is skipped and counted. Only a decoded amount above zero is a quote.
// ⚠ ONE POOL, ONE HOP. The answer is the best single-pool quote for the exact size; a split across pools or a route
//   through WETH is what the aggregator line is for.
// The gas: a QuoterV2's estimate is the pool's own swap, priced at the block header's base fee; the answer says so. The
// Metaquoter gives no estimate, and none is made up: its answer's gas is null, `gasBasis` 'not_estimated'.
// The pools: the Quoter is asked at every tick spacing the recorder's discovery asks this factory about
// (scripts/stocks/onchain-pools.mjs ONCHAIN.base.factories), and it finds the pool for each itself. The recorder's pool
// book does not keep a pool's tick spacing, so the book is not read here; the factory's getPool names each pool.

import { keccak256 } from '../../evm/core/stocks/evm-tx.mjs'
import { midRatio, impactOfRatio } from '../../evm/core/stocks/simulate.mjs'
import { ONCHAIN, MULTICALL3, encodeAggregate3, decodeAggregate3Result, args as abi, PIN_BEHIND, NOT_YET_TRIES } from '../../scripts/stocks/onchain-pools.mjs'

const sel = (sig) => keccak256(Buffer.from(sig, 'utf8')).subarray(0, 4).toString('hex')
export const SELECTORS = Object.freeze({
  quoteExactInputSingle: sel('quoteExactInputSingle((address,address,uint256,int24,uint160))'),
  // Slipstream V3's Metaquoter (verified source on Sourcify): (pool, tokenIn, amountIn, sqrtPriceLimitX96) ->
  // (amountOut, sqrtPriceX96After, initializedTicksCrossed). Three words, no gas.
  quoteExactInputSingleV3: sel('quoteExactInputSingleV3(address,address,uint256,uint160)'),
  exactInputSingle: sel('exactInputSingle((address,address,int24,address,uint256,uint256,uint256,uint160))'),
  factory: sel('factory()'),
  getPool: sel('getPool(address,address,int24)'),
  slot0: sel('slot0()'),
})

/**
 * Slipstream deployments whose quoter and SwapRouter are paired with the factory. Only a factory the recorder reads is
 * quoted (scripts/stocks/onchain-pools.mjs ONCHAIN.base.factories). `label` names the venue in the route's pools.
 *   aerodrome (dexId `aerodrome`): aerodrome-finance/slipstream's README, Gauges V3 Deployment, read 27.11.2026, and
 *     checked that day by eth_call (`factory()` of the Quoter returns the factory).
 *   aero (dexId `aero`), Slipstream V3: the deployment the stock tokens' deepest pools moved to in late October. Its
 *     Metaquoter and SwapRouter are verified on Sourcify (exact match, contracts Metaquoter and SwapRouter, both
 *     21.10.2026) and named as Slipstream V3's in Moonwell's address book (moonwell-fi/mamo-contracts addresses/8453.json,
 *     AERODROME_SLIPSTREAM_V3_METAQUOTER / _SWAP_ROUTER). Checked 15.12.2026 by eth_call: the SwapRouter's `factory()`
 *     and the stock pools' own `factory()` return this factory. The 28.11 note that called it a fork was wrong: "Dromos"
 *     is the team behind Aerodrome.
 */
export const SLIPSTREAM = Object.freeze([
  Object.freeze({ kind: 'quoterV2', label: 'aerodrome-cl', factory: '0xf8f2eb4940cfe7d13603dddd87f123820fc061ef', quoter: '0x514c8b5f54112481e28028f1166bd78501089259', router: '0x698cb2b6dd822994581fea6ea4fc755d1363a92f', source: 'slipstream README, Gauges V3 Deployment, read 27.11.2026' }),
  Object.freeze({ kind: 'metaquoter', label: 'aerodrome-v3-cl', factory: '0x9cb220581b91b0c83223012fe69688b92ad07a76', quoter: '0x1ddfec5058180c207f55bb77d95acdd0d8227868', router: '0x9ee35bf1bd69a03c6f0393582030fce8bb93d418', source: 'Sourcify exact match (Metaquoter, SwapRouter), 21.10.2026; mamo-contracts addresses/8453.json; router and pool factory() read 15.12.2026' }),
])
/** Recorder factories on Base with no confirmed quoter: asked only whether the pair has a pool there. None since 15.12. */
export const UNCONFIRMED_FACTORIES = Object.freeze([])
export const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
export const BASE_WETH = '0x4200000000000000000000000000000000000006'
const ETH_PROBE_WEI = 10n ** 15n // 0.001 WETH, quoted to USDC to price the gas
const RPC_TIMEOUT_MS = 5_000
/**
 * ⚠ NEVER THE HEAD ITSELF. https://mainnet.base.org hands each request to one of a pool of nodes at slightly different
 * heights: the node that names `latest` is often a block ahead of the node that gets the next request, which then answers
 * "block not found: canonical hash" for a block that exists. Read at the head, the quote often failed that way
 * from the host (08.12.2026, the landing's live example said rpc_unavailable), and the one retry, again at a fresh head,
 * had the same odds. So the quote is read PIN_BEHIND blocks under the head (about 4 s on Base), as the recorder's reads
 * are (scripts/stocks/onchain-pools.mjs pinBlock), and a "not here yet" answer at that block is asked again, NOT_YET_TRIES
 * times in all. Any other failure is not retried here.
 */
export const NOT_YET = /block not found|header not found|unknown block/i
const NOT_YET_PAUSE_MS = 1_000
async function notYet (fn, pauseMs) {
  for (let attempt = 1; ; attempt++) {
    try { return await fn() } catch (e) {
      if (!NOT_YET.test(String(e && e.message)) || attempt >= NOT_YET_TRIES) throw e
      await new Promise((resolve) => setTimeout(resolve, pauseMs))
    }
  }
}
const UINT = (h, i) => BigInt('0x' + (h.slice(i * 64, i * 64 + 64) || '0'))
const strip = (h) => String(h || '').replace(/^0x/, '')
const low = (s) => String(s || '').toLowerCase()

/** The tick spacings the recorder asks a factory about. */
export function spacingsOf (factory) {
  const f = ONCHAIN.base.factories.find((x) => x.address === low(factory))
  return f && f.by === 'tickSpacing' ? [...f.params] : []
}

/** Calldata of Quoter.quoteExactInputSingle for one tick spacing, no price limit. */
export function encodeQuote ({ tokenIn, tokenOut, amountIn, tickSpacing }) {
  return '0x' + SELECTORS.quoteExactInputSingle + abi.addr(tokenIn) + abi.addr(tokenOut) + abi.uint(amountIn) + abi.int(tickSpacing) + abi.uint(0)
}

/**
 * Calldata of SwapRouter.exactInputSingle, the struct as Slipstream's ISwapRouter declares it: tokenIn, tokenOut,
 * tickSpacing, recipient, deadline, amountIn, amountOutMinimum, sqrtPriceLimitX96 (read from the verified source,
 * contracts/periphery/interfaces/ISwapRouter.sol, 27.11.2026). A static struct is encoded inline.
 */
export function encodeExactInputSingle ({ tokenIn, tokenOut, tickSpacing, recipient, deadline, amountIn, amountOutMinimum }) {
  return '0x' + SELECTORS.exactInputSingle + abi.addr(tokenIn) + abi.addr(tokenOut) + abi.int(tickSpacing) + abi.addr(recipient) + abi.uint(deadline) + abi.uint(amountIn) + abi.uint(amountOutMinimum) + abi.uint(0)
}

/** Calldata of the Metaquoter's quoteExactInputSingleV3 for one pool, no price limit. */
export function encodeQuoteV3 ({ pool, tokenIn, amountIn }) {
  return '0x' + SELECTORS.quoteExactInputSingleV3 + abi.addr(pool) + abi.addr(tokenIn) + abi.uint(amountIn) + abi.uint(0)
}

/** The router's return: one word, amountOut. Null when it does not decode. */
export function decodeAmountOut (hex) {
  const h = strip(hex)
  return /^[0-9a-fA-F]{64}$/.test(h) ? UINT(h, 0) : null
}

async function rpc (fetchImpl, url, method, params) {
  const r = await fetchImpl(url, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(RPC_TIMEOUT_MS) })
  if (!r.ok) throw new Error(`rpc answered ${r.status}`)
  const j = await r.json()
  // A block asked for by number that this node answers with null has not reached it yet: said as such, so it is retried.
  if (j && !j.error && j.result === null && method === 'eth_getBlockByNumber') throw new Error('rpc: block not found')
  if (!j || j.error || j.result == null) throw new Error('rpc: ' + String(j?.error?.message || 'no result').slice(0, 120))
  return j.result
}

/** Slipstream's price bounds (TickMath): with no price limit the Quoter swaps until one of these, plus or minus one. */
export const MIN_SQRT_RATIO = 4295128739n
export const MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342n
/**
 * A swap that ended at the price limit ran out of liquidity: the pool stopped with input left over, and the output it
 * gives is for less than the amount asked. Such a quote is not a quote for this size, so it is skipped.
 */
export const hitLimit = (tokenIn, tokenOut, sqrtAfter) => (low(tokenIn) < low(tokenOut) ? sqrtAfter <= MIN_SQRT_RATIO + 1n : sqrtAfter >= MAX_SQRT_RATIO - 1n)

const HEX_WORDS = (h, n) => typeof h === 'string' && new RegExp(`^0x[0-9a-fA-F]{${64 * n}}$`).test(h)
const QTY = /^0x[0-9a-fA-F]{1,64}$/

/**
 * The best single-pool quote on Aerodrome for exactly `amountIn` of `tokenIn`, over every pinned deployment: the latest
 * block's header first (its number and base fee), then one Multicall3 batch at that block, and when a Metaquoter
 * deployment has pools for the pair, a second batch at the same block hash for them. { result: 'ok', source, amountIn,
 * amountOut, gasUnits, gasUsd, gasBasis, route, pool, tickSpacing, deployment, routerPaired, quotedAt, pools } or
 * { result: 'no_route' | 'unknown', reason }. `withGasPrice` adds an ETH price to the batch, for the gas in dollars.
 *
 * `no_route` is said only when it is a fact: no pool exists for the pair, or every pool's quote reverted or stopped at
 * the price limit. A pool that answered with something that is not its quoter's words, or with a zero, makes the
 * answer `unknown` (quote_empty) when nothing else answered: an unreadable reply is not an empty market. A deployment
 * whose pairing is not proved quotes nothing; when nothing else answered, that is `quoter_mismatch`.
 */
export async function aerodromeQuote ({ fetchImpl, rpcUrl, tokenIn, tokenOut, amountIn, now = Date.now, withGasPrice = true, withMid = withGasPrice, deployments = SLIPSTREAM, unconfirmed = UNCONFIRMED_FACTORIES, retried = false, notYetPauseMs = NOT_YET_PAUSE_MS, at = null }) {
  const out = (o) => ({ source: 'aerodrome', quotedAt: now(), unconfirmed_factories: [...unconfirmed], ...o })
  const plans = deployments.map((d) => ({ d, meta: d.kind === 'metaquoter', spacings: spacingsOf(d.factory) })).filter((p) => p.spacings.length)
  if (!plans.length) return out({ result: 'unknown', reason: 'venue_unconfirmed' })
  // The pairing first, deployment by deployment: a QuoterV2's own factory() and its Router's; a Metaquoter's Router only
  // (the Metaquoter answers none; its pools prove the rest, below).
  const calls = []
  for (const p of plans) {
    if (!p.meta) { p.quoterAt = calls.length; calls.push({ to: p.d.quoter, data: '0x' + SELECTORS.factory }) }
    p.routerAt = calls.length
    calls.push({ to: p.d.router, data: '0x' + SELECTORS.factory })
  }
  // The ETH price for the gas: through the first QuoterV2 deployment, as before (the Metaquoter gives no gas to price).
  const gasPlan = plans.find((p) => !p.meta) || null
  const ethAt = calls.length
  if (withGasPrice && gasPlan) for (const ts of gasPlan.spacings) calls.push({ to: gasPlan.d.quoter, data: encodeQuote({ tokenIn: BASE_WETH, tokenOut: BASE_USDC, amountIn: ETH_PROBE_WEI, tickSpacing: ts }) })
  for (const p of plans) {
    p.poolAt = calls.length
    for (const ts of p.spacings) {
      calls.push({ to: p.d.factory, data: '0x' + SELECTORS.getPool + abi.addr(tokenIn) + abi.addr(tokenOut) + abi.int(ts) })
      if (!p.meta) calls.push({ to: p.d.quoter, data: encodeQuote({ tokenIn, tokenOut, amountIn, tickSpacing: ts }) })
    }
  }
  // The factories with no confirmed quoter: only whether the pair has a pool there, at each of their tick spacings.
  const elsewhereAt = calls.length
  const elsewhere = unconfirmed.flatMap((f) => spacingsOf(f).map((ts) => ({ to: low(f), data: '0x' + SELECTORS.getPool + abi.addr(tokenIn) + abi.addr(tokenOut) + abi.int(ts) })))
  calls.push(...elsewhere)
  const addrOf = (r) => (r && r.success && HEX_WORDS(r.data, 1) && /^0x0{24}/.test(r.data) ? '0x' + r.data.slice(26).toLowerCase() : null)
  const wellFormed = (rs, n) => rs.length === n && rs.every((r) => r && /^0x([0-9a-fA-F]{2})*$/.test(String(r.data)))
  // One block for the whole quote, PIN_BEHIND under the head (see NOT_YET above): its hash, and every read pinned to it with requireCanonical (EIP-1898), the
  // pool's mid included, so a block replaced between two reads can never pair one block's quote with another's mid. A
  // hash the node no longer holds as canonical is retried once from a fresh head; twice is rpc_unavailable.
  let res, metaCalls = [], metaRes = [], tag, baseFee, blockNumber
  // `at`: a block already pinned for this answer (apps/simulate/head.mjs: { number, hash, baseFee }), read once and shared
  // by the answer's quotes, so this one skips the two header reads. The quote is read at that block and names it, as if
  // it had read the head itself. The retry after a hash the node no longer holds reads a fresh head, as before.
  const given = !retried && at && Number.isSafeInteger(at.number) && at.number > 0 && /^0x[0-9a-f]{64}$/.test(low(at.hash)) ? at : null
  const readHead = async () => {
    if (given) {
      tag = { blockHash: low(given.hash), requireCanonical: true }
      blockNumber = given.number
      baseFee = typeof given.baseFee === 'bigint' && given.baseFee >= 0n ? given.baseFee : null
    } else {
      // The base fee from the block header, never from BASEFEE inside a fee-less eth_call (a node may report zero there).
      const top = await rpc(fetchImpl, rpcUrl, 'eth_getBlockByNumber', ['latest', false])
      if (!top || !QTY.test(String(top.number))) throw new Error('no head')
      const want = BigInt(top.number) - BigInt(PIN_BEHIND)
      if (want <= 0n) throw new Error('no head')
      const head = await notYet(() => rpc(fetchImpl, rpcUrl, 'eth_getBlockByNumber', ['0x' + want.toString(16), false]), notYetPauseMs)
      if (!head || !QTY.test(String(head.number)) || BigInt(head.number) !== want || !/^0x[0-9a-fA-F]{64}$/.test(String(head.hash))) throw new Error('no head')
      tag = { blockHash: String(head.hash).toLowerCase(), requireCanonical: true }
      // The block the quote was read at, said in the answer beside its hash: number and hash name one block.
      blockNumber = Number(BigInt(head.number))
      baseFee = QTY.test(String(head.baseFeePerGas)) ? BigInt(head.baseFeePerGas) : null
    }
    const batch = async (cs) => {
      const raw = await notYet(() => rpc(fetchImpl, rpcUrl, 'eth_call', [{ to: MULTICALL3, data: encodeAggregate3(cs) }, tag]), notYetPauseMs)
      if (typeof raw !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(raw)) throw new Error('unreadable')
      return decodeAggregate3Result(raw)
    }
    const first = await batch(calls)
    // The Metaquoter's pools, at the same block: each pool the factory named, its own factory() and its quote. Whether
    // the deployment's Router is paired is judged below, in one place, with the rest of the pairing.
    metaCalls = []
    if (wellFormed(first, calls.length)) {
      for (const p of plans.filter((x) => x.meta)) {
        p.spacings.forEach((ts, i) => {
          const pool = addrOf(first[p.poolAt + i])
          if (!pool || /^0x0{40}$/.test(pool)) return
          metaCalls.push({ p, ts, pool, call: { to: pool, data: '0x' + SELECTORS.factory } }, { p, ts, pool, call: { to: p.d.quoter, data: encodeQuoteV3({ pool, tokenIn, amountIn }) } })
        })
      }
    }
    return { first, second: metaCalls.length ? await batch(metaCalls.map((m) => m.call)) : [] }
  }
  const again = () => aerodromeQuote({ fetchImpl, rpcUrl, tokenIn, tokenOut, amountIn, now, withGasPrice, withMid, deployments, unconfirmed, retried: true, notYetPauseMs })
  try { ({ first: res, second: metaRes } = await readHead()) } catch (_) { return retried ? out({ result: 'unknown', reason: 'rpc_unavailable' }) : again() }
  if (!wellFormed(res, calls.length) || !wellFormed(metaRes, metaCalls.length)) return out({ result: 'unknown', reason: 'rpc_unavailable' })
  let best = null, reverted = 0, quoted = 0, partial = 0, unreadable = 0, mismatched = 0
  // A decoded quote: its amount and price after, or why it is not one. A revert is a pool skipped: never a zero, and
  // never its revert data read as numbers.
  const judge = (q, words, candidate) => {
    if (!q.success) { reverted++; return }
    if (!HEX_WORDS(q.data, words)) { unreadable++; return }
    const h = q.data.slice(2)
    const amountOut = UINT(h, 0), sqrtAfter = UINT(h, 1)
    if (!(amountOut > 0n)) { unreadable++; return }
    if (hitLimit(tokenIn, tokenOut, sqrtAfter)) { partial++; return }
    if (!best || amountOut > best.amountOut) best = { ...candidate, amountOut, gas: words === 4 ? UINT(h, 3) : null }
  }
  for (const p of plans) {
    p.routerPaired = addrOf(res[p.routerAt]) === p.d.factory
    // The pairing, read in the same batch as the quote: a Quoter that names another factory quotes another venue; a
    // Metaquoter deployment whose Router names another factory has nothing to prove its pools with.
    if (!p.meta && addrOf(res[p.quoterAt]) !== p.d.factory) { mismatched++; continue }
    if (p.meta && !p.routerPaired) { mismatched++; continue }
    p.spacings.forEach((ts, i) => {
      const pool = addrOf(res[p.poolAt + (p.meta ? i : 2 * i)])
      // A getPool that failed or answered nonsense says nothing about whether the pool exists: unreadable, never absent.
      if (!pool) { unreadable++; return }
      if (/^0x0{40}$/.test(pool)) return
      quoted++
      if (!p.meta) return judge(res[p.poolAt + 2 * i + 1], 4, { p, ts, pool })
      const at = metaCalls.findIndex((m) => m.p === p && m.ts === ts && m.call.to === pool)
      // The round trip: the pool the factory named names the factory back. Anything else is another venue's pool.
      if (at < 0 || addrOf(metaRes[at]) !== p.d.factory) { mismatched++; return }
      judge(metaRes[at + 1], 3, { p, ts, pool })
    })
  }
  // The pools in a factory we cannot quote: counted, and when they are all the token has, the answer says so.
  let unconfirmedPools = 0, unconfirmedUnreadable = 0
  elsewhere.forEach((_, i) => { const p = addrOf(res[elsewhereAt + i]); if (!p) unconfirmedUnreadable++; else if (!/^0x0{40}$/.test(p)) unconfirmedPools++ })
  const pools = { quoted, reverted, partial, unreadable, unconfirmed: unconfirmedPools, ...(mismatched ? { mismatched } : {}) }
  const routerPaired = plans.length && !plans[0].meta ? plans[0].routerPaired : plans.some((p) => p.routerPaired)
  if (!best) {
    // A pairing not proved, and nothing else to quote from: off, never guessed and never "no route".
    if (mismatched) return out({ result: 'unknown', reason: 'quoter_mismatch', pools, routerPaired })
    if (unreadable || unconfirmedUnreadable) return out({ result: 'unknown', reason: 'quote_empty', pools, routerPaired })
    // A pool exists, but in a factory whose quoter is not confirmed: not quoted, and not "no route" either.
    if (unconfirmedPools) return out({ result: 'unknown', reason: 'venue_unconfirmed', pools, routerPaired })
    return out({ result: 'no_route', pools, routerPaired })
  }
  const deployment = best.p.d
  // The chosen pool's own mid at the same block hash: slot0's sqrtPriceX96, through Multicall3 so that a pool whose
  // slot0 reverts leaves the mid unread (not judged) while a displaced block is retried. A block the node no longer
  // holds as canonical here makes the whole quote be read again, once, from a fresh head.
  let mid = null
  if (withMid) {
    const midAt = async () => {
      const raw = await notYet(() => rpc(fetchImpl, rpcUrl, 'eth_call', [{ to: MULTICALL3, data: encodeAggregate3([{ to: best.pool, data: '0x' + SELECTORS.slot0 }]) }, tag]), notYetPauseMs)
      const r = decodeAggregate3Result(raw)[0]
      const sqrt = r && r.success && /^0x[0-9a-fA-F]{64,}$/.test(String(r.data)) ? UINT(String(r.data).slice(2), 0) : 0n
      return sqrt > MIN_SQRT_RATIO && sqrt < MAX_SQRT_RATIO ? { sqrtPriceX96: sqrt.toString(), zeroForOne: low(tokenIn) < low(tokenOut), block_hash: tag.blockHash } : null
    }
    try { mid = await midAt() } catch (_) {
      return retried ? out({ result: 'unknown', reason: 'rpc_unavailable' }) : again()
    }
  }
  const poolImpact = mid ? impactVsMid({ tokenIn, tokenOut, amountIn: BigInt(amountIn), amountOut: best.amountOut, sqrtPriceX96: BigInt(mid.sqrtPriceX96) }) : null
  let gasUsd = null
  if (withGasPrice && gasPlan && best.gas != null && baseFee != null && baseFee > 0n) {
    const eth = gasPlan.spacings.map((_, i) => res[ethAt + i]).filter((r) => r && r.success && HEX_WORDS(r.data, 4) && !hitLimit(BASE_WETH, BASE_USDC, UINT(r.data.slice(2), 1))).map((r) => UINT(r.data.slice(2), 0)).reduce((m, x) => (x > m ? x : m), 0n)
    // USD per ETH = USDC out (6 decimals) for 0.001 ETH, times 1000.
    if (eth > 0n) gasUsd = Number(best.gas * baseFee) / 1e18 * (Number(eth) / 1e6 * 1000)
  }
  return out({
    result: 'ok', amountIn: String(amountIn), amountOut: best.amountOut.toString(), gasUnits: best.gas != null ? Number(best.gas) || null : null, gasUsd: Number.isFinite(gasUsd) ? gasUsd : null,
    // A QuoterV2's estimate covers the pool's own swap: not the router, not the L1 data fee. A Metaquoter gives none.
    gasBasis: best.gas != null ? 'pool_swap_only' : 'not_estimated',
    route: { kind: 'single_pool', pools: [`${deployment.label}-${best.ts}`], hops: 1, tick_spacing: best.ts, pool: best.pool },
    pool: best.pool, tickSpacing: best.ts, deployment, routerPaired: best.p.routerPaired, pools, poolImpact, mid, block_hash: tag.blockHash,
    block_number: Number.isSafeInteger(blockNumber) ? blockNumber : null,
  })
}

/**
 * The quote's effective price against the pool's own mid, minus one: what the mid would give for `amountIn` (the price
 * sqrtPriceX96^2 / 2^192 is token1 per token0, in base units; token0 is the lower address) over what the quote gives.
 * Above zero is paying more than the mid; the pool's fee is in it. Null when the mid is not a price (zero, or past
 * Slipstream's bounds).
 */
export function impactVsMid ({ tokenIn, tokenOut, amountIn, amountOut, sqrtPriceX96 }) {
  const r = midRatio({ amountIn, amountOut, mid: { sqrtPriceX96, zeroForOne: low(tokenIn) < low(tokenOut) } })
  return r ? impactOfRatio(r) : null
}
