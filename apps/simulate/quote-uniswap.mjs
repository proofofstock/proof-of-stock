// apps/simulate/quote-uniswap.mjs: Uniswap's own quote for simulate_buy, on Base and Robinhood Chain, read from its
// Quoter contracts by eth_call through our own node (no API): QuoterV2 for the v3 pools, the V4Quoter for the v4 pools.
// A third source beside Aerodrome's Quoter and KyberSwap's route API, independent of both: on Robinhood Chain the only
// one besides the aggregator, so an aggregator outage no longer leaves every answer there unknown.
//
// THE CONTRACTS, from Uniswap's own deployment pages, read 10.12.2026:
//   v3   https://developers.uniswap.org/contracts/v3/reference/deployments/base-deployments (Base) and
//        https://developers.uniswap.org/docs/protocols/v3/deployments/v3-robinhood-chain-deployments (Robinhood Chain,
//        chain id 4663): UniswapV3Factory, QuoterV2, SwapRouter02
//   v4   https://developers.uniswap.org/contracts/v4/deployments, sections "Base: 8453" and "Robinhood Chain: 4663":
//        PoolManager, Quoter (V4Quoter), StateView, Permit2
//   The factories, the StateViews and the v4 PoolManagers are the ones the recorder already reads
//   (scripts/stocks/onchain-pools.mjs ONCHAIN, quote-kyberswap.mjs V4_POOL_MANAGERS); checked that day by eth_call on
//   both chains: QuoterV2's factory() answers the v3 factory and the V4Quoter's poolManager() the PoolManager.
//
// ⚠ PINNED, AND THE PAIRING READ IN THE SAME BATCH. Every quote first asks QuoterV2's and SwapRouter02's factory() and the
//   V4Quoter's poolManager(); a Quoter that names another factory or PoolManager quotes another venue: quoter_mismatch,
//   never guessed. A router that does not answer its factory leaves the line quoted but not run (routerPaired false).
// ⚠ ONE BLOCK, BY HASH. The quote is read PIN_BEHIND under the head, at that block's hash with requireCanonical
//   (EIP-1898), the pool's mid included, and the answer carries block_number and block_hash, as Aerodrome's does
//   (quote-aerodrome.mjs NOT_YET). A hash the node no longer holds is retried once from a fresh head.
// ⚠ THE POOLS, DETERMINISTIC. v3: every fee tier the recorder asks the factory about (ONCHAIN[chain].factories, dexId
//   uniswap), each named by the factory's getPool in the same batch. v4: the hookless pool at each standard pair of fee
//   and tick spacing (V4_KEYS), named by its pool id; StateView.getSlot0 at the same block says whether it is
//   initialized and gives its mid. A pool with hooks is not quoted here: its key cannot be known without reading logs,
//   and a hook can change the swap. Such a token's line is no_route here, and KyberSwap's line still reads it.
// ⚠ A REVERT IS A SKIP, NEVER A ZERO. QuoterV2 reverts for a pool it cannot route the size through, and stops at the
//   price limit when the pool runs out (its sqrtPriceX96After says so: skipped). The V4Quoter reverts NotEnoughLiquidity
//   when the pool cannot fill the whole input (v4-periphery BaseV4Quoter._swap). Only a decoded amount above zero is a quote.
// ⚠ ONE POOL, ONE HOP. The best single-pool quote for the exact size, over every v3 and v4 pool asked.
// The dry run: a v3 pool's swap is SwapRouter02's exactInputSingle, encoded here. A v4 pool's swap goes through the
// Universal Router and Permit2, which the dry run does not build: a v4 line is quoted and judged, and its dry run says
// build_unsupported (never a pass).

import { keccak256 } from '../../evm/core/stocks/evm-tx.mjs'
import { midRatio, impactOfRatio } from '../../evm/core/stocks/simulate.mjs'
import { ONCHAIN, MULTICALL3, encodeAggregate3, decodeAggregate3Result, args as abi, PIN_BEHIND, NOT_YET_TRIES } from '../../scripts/stocks/onchain-pools.mjs'
import { NOT_YET, MIN_SQRT_RATIO, MAX_SQRT_RATIO, hitLimit, decodeAmountOut } from './quote-aerodrome.mjs'

export { decodeAmountOut }
const sel = (sig) => keccak256(Buffer.from(sig, 'utf8')).subarray(0, 4).toString('hex')
export const SELECTORS = Object.freeze({
  quoteV3: sel('quoteExactInputSingle((address,address,uint256,uint24,uint160))'),
  quoteV4: sel('quoteExactInputSingle(((address,address,uint24,int24,address),bool,uint128,bytes))'),
  exactInputSingle: sel('exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))'),
  factory: sel('factory()'),
  poolManager: sel('poolManager()'),
  getPool: sel('getPool(address,address,uint24)'),
  getSlot0: sel('getSlot0(bytes32)'),
  slot0: sel('slot0()'),
})

const low = (s) => String(s || '').toLowerCase()
const factoryOf = (chain) => (ONCHAIN[chain]?.factories || []).find((f) => f.dexId === 'uniswap') || null

/** Uniswap's contracts per chain, from the deployment pages named above (read 10.12.2026). */
export const UNISWAP = Object.freeze({
  base: Object.freeze({
    v3Factory: '0x33128a8fc17869897dce68ed026d694621f6fdfd', quoterV2: '0x3d4e44eb1374240ce5f1b871ab261cd16335b76a', swapRouter02: '0x2626664c2603336e57b271c5c0b26f421741e481',
    poolManager: '0x498581ff718922c3f8e6a244956af099b2652b2b', v4Quoter: '0xe1a6c5803e3c44368b171bd680c7d32dfc92ca47', stateView: '0xa3c0c9b65bad0b08107aa264b0f3db444b867a71', permit2: '0x000000000022d473030f116ddee9f6b43ac78ba3',
    weth: '0x4200000000000000000000000000000000000006', stable: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
    source: 'developers.uniswap.org v3 Base deployments and v4 deployments (Base: 8453), read 10.12.2026',
  }),
  robinhood: Object.freeze({
    v3Factory: '0x1f7d7550b1b028f7571e69a784071f0205fd2efa', quoterV2: '0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7', swapRouter02: '0xcaf681a66d020601342297493863e78c959e5cb2',
    poolManager: '0x8366a39cc670b4001a1121b8f6a443a643e40951', v4Quoter: '0x8dc178efb8111bb0973dd9d722ebeff267c98f94', stateView: '0xf3334192d15450cdd385c8b70e03f9a6bd9e673b', permit2: '0x000000000022d473030f116ddee9f6b43ac78ba3',
    weth: '0x0bd7d308f8e1639fab988df18a8011f41eacad73', stable: '0x5fc5360d0400a0fd4f2af552add042d716f1d168',
    source: 'developers.uniswap.org v3 Robinhood Chain deployments and v4 deployments (Robinhood Chain: 4663), read 10.12.2026',
  }),
})
/** The v4 pools asked: the hookless pool at each standard pair of fee (hundredths of a basis point) and tick spacing. */
export const V4_KEYS = Object.freeze([[100, 1], [500, 10], [3000, 60], [10000, 200]].map(([fee, tickSpacing]) => Object.freeze({ fee, tickSpacing })))
/** The v3 fee tiers asked: those the recorder asks this chain's Uniswap v3 factory about. */
export const v3FeesOf = (chain) => { const f = factoryOf(chain); return f && f.by === 'fee' ? [...f.params] : [] }
/** SwapRouter02's own minimum-out error (V3SwapRouter.exactInputSingle: `require(amountOut >= params.amountOutMinimum, 'Too little received')`). */
export const MIN_OUT_SWAPROUTER02 = 'Too little received'

const HOOKLESS = '0x' + '0'.repeat(40)
/** A v4 pool key for the pair, its currencies in address order. */
export const v4KeyOf = (a, b, { fee, tickSpacing }) => { const [c0, c1] = low(a) < low(b) ? [low(a), low(b)] : [low(b), low(a)]; return { currency0: c0, currency1: c1, fee, tickSpacing, hooks: HOOKLESS } }
/** keccak256(abi.encode(PoolKey)): the pool id the PoolManager and the StateView know a v4 pool by. */
export const v4PoolId = (k) => '0x' + keccak256(Buffer.from(abi.addr(k.currency0) + abi.addr(k.currency1) + abi.uint(k.fee) + abi.int(k.tickSpacing) + abi.addr(k.hooks), 'hex')).toString('hex')

/** QuoterV2.quoteExactInputSingle for one fee tier, no price limit. */
export function encodeQuoteV3 ({ tokenIn, tokenOut, amountIn, fee }) {
  return '0x' + SELECTORS.quoteV3 + abi.addr(tokenIn) + abi.addr(tokenOut) + abi.uint(amountIn) + abi.uint(fee) + abi.uint(0)
}
/**
 * V4Quoter.quoteExactInputSingle(QuoteExactSingleParams): ((currency0, currency1, fee, tickSpacing, hooks), zeroForOne,
 * exactAmount uint128, hookData bytes). The struct holds bytes, so it is dynamic: one offset word, then the struct, its
 * hookData empty. Null for an amount past uint128.
 */
export function encodeQuoteV4 ({ key, zeroForOne, amountIn }) {
  if (BigInt(amountIn) >= 1n << 128n) return null
  return '0x' + SELECTORS.quoteV4 + abi.uint(32) + abi.addr(key.currency0) + abi.addr(key.currency1) + abi.uint(key.fee) + abi.int(key.tickSpacing) + abi.addr(key.hooks) + abi.uint(zeroForOne ? 1 : 0) + abi.uint(amountIn) + abi.uint(8 * 32) + abi.uint(0)
}
/**
 * SwapRouter02.exactInputSingle(ExactInputSingleParams): tokenIn, tokenOut, fee, recipient, amountIn, amountOutMinimum,
 * sqrtPriceLimitX96, as IV3SwapRouter declares it (no deadline in SwapRouter02's struct). A static struct, inline.
 */
export function encodeExactInputSingle ({ tokenIn, tokenOut, fee, recipient, amountIn, amountOutMinimum }) {
  return '0x' + SELECTORS.exactInputSingle + abi.addr(tokenIn) + abi.addr(tokenOut) + abi.uint(fee) + abi.addr(recipient) + abi.uint(amountIn) + abi.uint(amountOutMinimum) + abi.uint(0)
}

const ETH_PROBE_WEI = 10n ** 15n // 0.001 WETH, quoted to the stable to price the gas
const RPC_TIMEOUT_MS = 5_000
const NOT_YET_PAUSE_MS = 1_000
const UINT = (h, i) => BigInt('0x' + (h.slice(i * 64, i * 64 + 64) || '0'))
const HEX_WORDS = (h, n) => typeof h === 'string' && new RegExp(`^0x[0-9a-fA-F]{${64 * n}}$`).test(h)
const QTY = /^0x[0-9a-fA-F]{1,64}$/
async function notYet (fn, pauseMs) {
  for (let attempt = 1; ; attempt++) {
    try { return await fn() } catch (e) {
      if (!NOT_YET.test(String(e && e.message)) || attempt >= NOT_YET_TRIES) throw e
      await new Promise((resolve) => setTimeout(resolve, pauseMs))
    }
  }
}
async function rpc (fetchImpl, url, method, params) {
  const r = await fetchImpl(url, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(RPC_TIMEOUT_MS) })
  if (!r.ok) throw new Error(`rpc answered ${r.status}`)
  const j = await r.json()
  if (j && !j.error && j.result === null && method === 'eth_getBlockByNumber') throw new Error('rpc: block not found')
  if (!j || j.error || j.result == null) throw new Error('rpc: ' + String(j?.error?.message || 'no result').slice(0, 120))
  return j.result
}

/**
 * The best single-pool quote on Uniswap (v3 and v4) for exactly `amountIn` of `tokenIn`, on `chain`: the header PIN_BEHIND
 * under the head, then one Multicall3 batch at its hash, then the chosen v3 pool's slot0 at the same hash (a v4 pool's
 * mid is in the batch). { result: 'ok', source, amountIn, amountOut, gasUnits, gasUsd, gasBasis, route, pool, version,
 * fee, tickSpacing, poolId, deployment, routerPaired, pools, poolImpact, mid, block_hash, block_number } or
 * { result: 'no_route' | 'unknown', reason }.
 *
 * `no_route` is said only when it is a fact: no v3 pool and no hookless v4 pool exists for the pair, or every one asked
 * reverted or stopped at the price limit. A reply that does not read makes the answer `unknown` (quote_empty) when
 * nothing else answered.
 *
 * `at`: a block this answer already pinned ({ number, hash }, a line's own quote block), read again instead of a fresh
 * head: the sell-back of a line's tokens is then quoted at the block its buy was, and two header reads are saved. A hash
 * the node no longer holds as canonical falls back to a fresh head, once.
 */
export async function uniswapQuote ({ fetchImpl, rpcUrl, chain, tokenIn, tokenOut, amountIn, now = Date.now, withGasPrice = true, withMid = withGasPrice, deployment = UNISWAP[chain], retried = false, notYetPauseMs = NOT_YET_PAUSE_MS, at = null }) {
  const out = (o) => ({ source: 'uniswap', quotedAt: now(), ...o })
  const fees = v3FeesOf(chain)
  if (!deployment || !fees.length) return out({ result: 'unknown', reason: 'venue_unconfirmed' })
  const tIn = low(tokenIn), tOut = low(tokenOut), amt = BigInt(amountIn)
  const zeroForOne = tIn < tOut
  const calls = [
    { to: deployment.quoterV2, data: '0x' + SELECTORS.factory },
    { to: deployment.swapRouter02, data: '0x' + SELECTORS.factory },
    { to: deployment.v4Quoter, data: '0x' + SELECTORS.poolManager },
  ]
  const ethAt = calls.length
  if (withGasPrice) for (const fee of fees) calls.push({ to: deployment.quoterV2, data: encodeQuoteV3({ tokenIn: deployment.weth, tokenOut: deployment.stable, amountIn: ETH_PROBE_WEI, fee }) })
  const v3At = calls.length
  for (const fee of fees) {
    calls.push({ to: deployment.v3Factory, data: '0x' + SELECTORS.getPool + abi.addr(tIn) + abi.addr(tOut) + abi.uint(fee) })
    calls.push({ to: deployment.quoterV2, data: encodeQuoteV3({ tokenIn: tIn, tokenOut: tOut, amountIn: amt, fee }) })
  }
  const v4At = calls.length
  const keys = V4_KEYS.map((k) => { const key = v4KeyOf(tIn, tOut, k); return { key, id: v4PoolId(key), data: encodeQuoteV4({ key, zeroForOne, amountIn: amt }) } })
  for (const k of keys) {
    calls.push({ to: deployment.stateView, data: '0x' + SELECTORS.getSlot0 + abi.bytes32(k.id) })
    // A size past uint128 is not a v4 quote: the slot is filled with a call that fails, so the batch keeps its shape.
    calls.push({ to: deployment.v4Quoter, data: k.data || '0x' + SELECTORS.quoteV4 })
  }
  let res, tag, baseFee, blockNumber
  const given = !retried && at && Number.isSafeInteger(at.number) && at.number > 0 && /^0x[0-9a-f]{64}$/.test(low(at.hash)) ? at : null
  const readHead = async () => {
    if (given) {
      tag = { blockHash: low(given.hash), requireCanonical: true }
      blockNumber = given.number
      // A head shared by the answer (apps/simulate/head.mjs) carries its base fee; a sell-back's own buy block does not.
      baseFee = typeof given.baseFee === 'bigint' && given.baseFee >= 0n ? given.baseFee : null
      const raw = await notYet(() => rpc(fetchImpl, rpcUrl, 'eth_call', [{ to: MULTICALL3, data: encodeAggregate3(calls) }, tag]), notYetPauseMs)
      if (typeof raw !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(raw)) throw new Error('unreadable')
      return decodeAggregate3Result(raw)
    }
    const top = await rpc(fetchImpl, rpcUrl, 'eth_getBlockByNumber', ['latest', false])
    if (!top || !QTY.test(String(top.number))) throw new Error('no head')
    const want = BigInt(top.number) - BigInt(PIN_BEHIND)
    if (want <= 0n) throw new Error('no head')
    const head = await notYet(() => rpc(fetchImpl, rpcUrl, 'eth_getBlockByNumber', ['0x' + want.toString(16), false]), notYetPauseMs)
    if (!head || !QTY.test(String(head.number)) || BigInt(head.number) !== want || !/^0x[0-9a-fA-F]{64}$/.test(String(head.hash))) throw new Error('no head')
    tag = { blockHash: String(head.hash).toLowerCase(), requireCanonical: true }
    blockNumber = Number(BigInt(head.number))
    baseFee = QTY.test(String(head.baseFeePerGas)) ? BigInt(head.baseFeePerGas) : null
    const raw = await notYet(() => rpc(fetchImpl, rpcUrl, 'eth_call', [{ to: MULTICALL3, data: encodeAggregate3(calls) }, tag]), notYetPauseMs)
    if (typeof raw !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(raw)) throw new Error('unreadable')
    return decodeAggregate3Result(raw)
  }
  const again = () => uniswapQuote({ fetchImpl, rpcUrl, chain, tokenIn, tokenOut, amountIn, now, withGasPrice, withMid, deployment, retried: true, notYetPauseMs })
  try { res = await readHead() } catch (_) { return retried ? out({ result: 'unknown', reason: 'rpc_unavailable' }) : again() }
  if (res.length !== calls.length || res.some((r) => !r || !/^0x([0-9a-fA-F]{2})*$/.test(String(r.data)))) return out({ result: 'unknown', reason: 'rpc_unavailable' })
  const addrOf = (r) => (r && r.success && HEX_WORDS(r.data, 1) && /^0x0{24}/.test(r.data) ? '0x' + r.data.slice(26).toLowerCase() : null)
  // The pairing, in the same batch as the quote: a Quoter that names another factory or PoolManager is another venue.
  if (addrOf(res[0]) !== deployment.v3Factory || addrOf(res[2]) !== deployment.poolManager) return out({ result: 'unknown', reason: 'quoter_mismatch' })
  const routerPaired = addrOf(res[1]) === deployment.v3Factory
  let best = null, reverted = 0, quoted = 0, partial = 0, unreadable = 0
  const take = (c) => { if (!best || c.amountOut > best.amountOut) best = c }
  fees.forEach((fee, i) => {
    const pool = addrOf(res[v3At + 2 * i]), q = res[v3At + 2 * i + 1]
    if (!pool) { unreadable++; return }
    if (/^0x0{40}$/.test(pool)) return
    quoted++
    if (!q.success) { reverted++; return }
    if (!HEX_WORDS(q.data, 4)) { unreadable++; return }
    const h = q.data.slice(2)
    const amountOut = UINT(h, 0), sqrtAfter = UINT(h, 1), gas = UINT(h, 3)
    if (!(amountOut > 0n)) { unreadable++; return }
    if (hitLimit(tIn, tOut, sqrtAfter)) { partial++; return }
    take({ version: 'v3', amountOut, gas, fee, tickSpacing: null, pool, poolId: null })
  })
  keys.forEach((k, i) => {
    const s0 = res[v4At + 2 * i], q = res[v4At + 2 * i + 1]
    // getSlot0 answers four words; a zero price is a pool that was never initialized.
    if (!s0.success || !/^0x[0-9a-fA-F]{256,}$/.test(String(s0.data))) { unreadable++; return }
    const sqrt = UINT(s0.data.slice(2), 0)
    if (sqrt === 0n) return
    quoted++
    if (!q.success) { reverted++; return }
    if (!HEX_WORDS(q.data, 2)) { unreadable++; return }
    const amountOut = UINT(q.data.slice(2), 0), gas = UINT(q.data.slice(2), 1)
    if (!(amountOut > 0n)) { unreadable++; return }
    take({ version: 'v4', amountOut, gas, fee: k.key.fee, tickSpacing: k.key.tickSpacing, pool: null, poolId: k.id, key: k.key, sqrt })
  })
  const pools = { quoted, reverted, partial, unreadable }
  if (!best) return out(unreadable ? { result: 'unknown', reason: 'quote_empty', pools, routerPaired } : { result: 'no_route', pools, routerPaired })
  // The chosen pool's own mid at the same block hash: a v4 pool's from the batch, a v3 pool's slot0 read now, through
  // Multicall3, so that a slot0 that reverts leaves the mid unread while a displaced block is retried from a fresh head.
  let mid = null
  const inBounds = (s) => s > MIN_SQRT_RATIO && s < MAX_SQRT_RATIO
  if (withMid && best.version === 'v4') mid = inBounds(best.sqrt) ? { sqrtPriceX96: best.sqrt.toString(), zeroForOne, block_hash: tag.blockHash } : null
  else if (withMid) {
    try {
      const raw = await notYet(() => rpc(fetchImpl, rpcUrl, 'eth_call', [{ to: MULTICALL3, data: encodeAggregate3([{ to: best.pool, data: '0x' + SELECTORS.slot0 }]) }, tag]), notYetPauseMs)
      const r = decodeAggregate3Result(raw)[0]
      const sqrt = r && r.success && /^0x[0-9a-fA-F]{64,}$/.test(String(r.data)) ? UINT(String(r.data).slice(2), 0) : 0n
      mid = inBounds(sqrt) ? { sqrtPriceX96: sqrt.toString(), zeroForOne, block_hash: tag.blockHash } : null
    } catch (_) { return retried ? out({ result: 'unknown', reason: 'rpc_unavailable' }) : again() }
  }
  const r = mid ? midRatio({ amountIn: amt, amountOut: best.amountOut, mid }) : null
  const poolImpact = r ? impactOfRatio(r) : null
  let gasUsd = null
  if (withGasPrice && baseFee != null && baseFee > 0n) {
    const eth = fees.map((_, i) => res[ethAt + i]).filter((x) => x && x.success && HEX_WORDS(x.data, 4) && !hitLimit(deployment.weth, deployment.stable, UINT(x.data.slice(2), 1))).map((x) => UINT(x.data.slice(2), 0)).reduce((m, x) => (x > m ? x : m), 0n)
    // USD per ETH = stable out (6 decimals on both chains) for 0.001 ETH, times 1000.
    if (eth > 0n) gasUsd = Number(best.gas * baseFee) / 1e18 * (Number(eth) / 1e6 * 1000)
  }
  const label = best.version === 'v3' ? `uniswap-v3-${best.fee}` : `uniswap-v4-${best.fee}-${best.tickSpacing}`
  return out({
    result: 'ok', amountIn: amt.toString(), amountOut: best.amountOut.toString(), gasUnits: Number(best.gas) || null, gasUsd: Number.isFinite(gasUsd) ? gasUsd : null,
    gasBasis: 'pool_swap_only',
    // A v4 pool has no address of its own: its tokens sit in the PoolManager, and the route names it by its pool id.
    route: best.version === 'v3' ? { kind: 'single_pool', pools: [label], hops: 1, pool: best.pool } : { kind: 'single_pool', pools: [label], hops: 1, pool_ids: [best.poolId] },
    pool: best.pool, poolId: best.poolId, poolKey: best.key || null, version: best.version, fee: best.fee, tickSpacing: best.tickSpacing,
    deployment, routerPaired, pools, poolImpact, mid, block_hash: tag.blockHash,
    block_number: Number.isSafeInteger(blockNumber) ? blockNumber : null,
  })
}

/**
 * The address that sends the stock token on a buy from this line (the v3 pool, or the v4 PoolManager), and the actors of
 * a sale into it: SwapRouter02 pulls the token into a v3 pool; for a v4 pool Permit2 pulls it into the PoolManager.
 */
export const buyActorOf = (q) => (q.version === 'v4' ? q.deployment.poolManager : q.pool)
export const sellActorsOf = (q) => (q.version === 'v4'
  ? [{ address: q.deployment.permit2, scopes: ['executor'] }, { address: q.deployment.poolManager, scopes: ['receiver'] }]
  : [{ address: q.deployment.swapRouter02, scopes: ['executor'] }, { address: q.pool, scopes: ['receiver'] }])
