// scripts/stocks/onchain-pools.mjs: a token's pools read from the chain itself, at one pinned block, through Multicall3 on
// the chain's public RPC. Used by scripts/stocks/stock-peg.mjs only.
//
// ⚠ THE CHAIN WINS, BUT NEVER COSTS A READING. Where the chain and an aggregator (DexScreener, GeckoTerminal) both see a
// pool, the pool's price and, for a pool with its own contract, its liquidity come from the chain (owner's decision,
// 12.11: on Base DexScreener counted pools holding about $0.01 as $40k deep). An RPC that fails leaves the aggregator's
// reading exactly as it was, and an aggregator that fails leaves the chain's.
//
// What is read, per pool kind (the selectors were checked against both chains on 12.11.2026):
//   own contract, slot0     Uniswap v3 and its forks (Aerodrome and Aero CL, Ramses, Sushi, Up, Pancake): token0(),
//                           token1(), slot0() (first word sqrtPriceX96), and each token's balanceOf(pool) for liquidity
//   own contract, reserves  constant-product pools: getReserves(); a pool whose stable() is true is a different curve
//                           and is not decoded
//   Uniswap v4              StateView.getSlot0(poolId): a price only. v4 keeps every pool's tokens in one PoolManager,
//                           so a pool's liquidity cannot be read, and the aggregator's figure stands. A v4 pool against
//                           WETH is not read at all: its currency may be native ETH, which sorts first, and the pool id
//                           alone does not say which (reading it the wrong way round inverts the price).
//   oracle bid/ask (Metric) getImmutables() (word 1 our token, word 2 the other, word 3 = 1, word 4 = 10^(token decimals
//                           - other decimals)) and getSellAndBuyPrices(): the pool's own sell and buy price of our token
//                           in the other, as 64.64 fixed point in whole tokens; the price is their middle, and the
//                           liquidity both balances, as for slot0. Its price is set from an oracle, not by trades, and
//                           a pool whose oracle fails reverts (PriceProviderFailed): no price then, the pool kept as
//                           known. Only that layout is read; any other answer is not decoded (checked 06.12 against
//                           every such pool in the Robinhood book: one layout, the middle beside the other pools read
//                           from the chain).
// A pool in USD: a dollar stable counts as $1; WETH is priced from the chain's deepest WETH/stable Uniswap v3 pool, read in
// the same call at the same block.
//
// ⚠ slot0 IS WHAT THE POOL SAID AT THAT BLOCK, NOT A FAIR PRICE. A pool can be pushed for a block; the premium is still
// gated by the liquidity floor, and the aggregator's price for the same pool is kept as a cross-check
// (evm/core/stocks/peg.mjs sources_disagree).
//
// Pools come from a pool book, <root>/stock-peg/pool-book.json: every pool an aggregator listed for a token against a
// reference asset, plus what the factories return for (token, reference asset, fee or tick spacing). The book lets the
// chain price a token on a run where DexScreener did not answer.
//
// The public RPCs count every call inside a JSON-RPC batch on its own (Robinhood: 25 a second; Base answered 429), so
// all reads go through Multicall3 aggregate3: one eth_call per chunk. STP_RPC_BASE / STP_RPC_ROBINHOOD replace the
// public URL (a keyed provider); the URL itself is never written anywhere, the evidence always names the public one.

import fs from 'node:fs'
import path from 'node:path'
import { tokenPriceIn } from '../../evm/core/stocks/peg.mjs'

export const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11'
// The public RPCs answer a token's read in about 0.1 s from the host (p95 0.37 s, max 0.72 s, 12.11): two such requests
// per token (one per batch of tokens since 15.12, BATCH_TOKENS), each cut at 5 s so a hung one cannot eat the run. A large multicall (the factories' discovery, up to CHUNK
// calls, every 6 h) keeps the longer limit.
const RPC_TIMEOUT_MS = 5_000
export const RPC_LARGE_TIMEOUT_MS = 15_000
const LARGE_CALL = 50
const CHUNK = 200
export const BOOK_FILE = 'pool-book.json'
export const BOOK_MAX_PER_TOKEN = 40
export const DISCOVERY_EVERY_MS = 6 * 3600e3
const CL_SPACINGS = [1, 10, 50, 100, 200, 2000]
const V3_FEES = [100, 500, 3000, 10000]

// Per chain. `archive`: whether the public RPC answers eth_call at an old block (measured 12.11: Base 120+ days, Robinhood
// about 6,200 blocks, 11 minutes); where it does not, the evidence says `reproduce_needs: "archive_rpc"`.
export const ONCHAIN = Object.freeze(Object.assign(Object.create(null), {
  base: {
    rpc: 'https://mainnet.base.org', env: 'STP_RPC_BASE', archive: true,
    // No built-in second node: with a wallet, simulate_buy's dry run sends the buyer's address to the node, and which
    // other operator may see it is the owner's choice. STP_RPC_BASE_FALLBACK names one, or there is none.
    fallback: [],
    stateView: '0xa3c0c9b65bad0b08107aa264b0f3db444b867a71',
    ethFactory: '0x33128a8fc17869897dce68ed026d694621f6fdfd',
    symbols: { '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': 'USDC', '0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca': 'USDbC', '0x50c5725949a6f0c72e6c4a641f24049a917db0cb': 'DAI', '0x4200000000000000000000000000000000000006': 'WETH' },
    // Discovery asks only against USDC and WETH: every eligible Base pool on 12.11 was against USDC.
    discoveryAssets: ['0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', '0x4200000000000000000000000000000000000006'],
    factories: [
      { dexId: 'uniswap', address: '0x33128a8fc17869897dce68ed026d694621f6fdfd', by: 'fee', params: V3_FEES },
      { dexId: 'aero', address: '0x9cb220581b91b0c83223012fe69688b92ad07a76', by: 'tickSpacing', params: CL_SPACINGS },
      { dexId: 'aerodrome', address: '0xf8f2eb4940cfe7d13603dddd87f123820fc061ef', by: 'tickSpacing', params: CL_SPACINGS },
    ],
  },
  robinhood: {
    rpc: 'https://rpc.mainnet.chain.robinhood.com', env: 'STP_RPC_ROBINHOOD', archive: false,
    // No second public node is known for Robinhood Chain: STP_RPC_ROBINHOOD_FALLBACK names one, or there is none.
    fallback: [],
    stateView: '0xf3334192d15450cdd385c8b70e03f9a6bd9e673b',
    ethFactory: '0x1f7d7550b1b028f7571e69a784071f0205fd2efa',
    symbols: { '0x5fc5360d0400a0fd4f2af552add042d716f1d168': 'USDG', '0x0bd7d308f8e1639fab988df18a8011f41eacad73': 'WETH' },
    discoveryAssets: ['0x5fc5360d0400a0fd4f2af552add042d716f1d168', '0x0bd7d308f8e1639fab988df18a8011f41eacad73'],
    factories: [
      { dexId: 'uniswap', address: '0x1f7d7550b1b028f7571e69a784071f0205fd2efa', by: 'fee', params: V3_FEES },
      { dexId: 'sushiswap', address: '0xe51960f1b45f1c9fb6d166e6a884f866fc70433b', by: 'fee', params: V3_FEES },
      { dexId: 'aero', address: '0xc63d7338c178e805c544b8f897066bd3bbcbe136', by: 'tickSpacing', params: CL_SPACINGS },
      { dexId: 'ramses', address: '0xe0c4ceb92d08ca985bb70fe0a22feb121a9854a8', by: 'tickSpacing', params: CL_SPACINGS },
      { dexId: 'up', address: '0x1ac9db4a2608ba45d6127b1737949b51bb54b7f3', by: 'tickSpacing', params: CL_SPACINGS },
    ],
  },
}))

/**
 * The v2 factories of each chain (constant-product pairs, and Aerodrome's volatile and stable pools), kept apart from
 * ONCHAIN.factories: the price reader prices concentrated-liquidity pools only. Read by the buyers (a v2 pair that sent a
 * look-alike out is a pool when its factory returns it) and by the pool sweep (their creation events name the tokens).
 * `by`: 'pair' is getPair(token0, token1); 'stable' is getPool(token0, token1, stable()), the pool's own stable() asked.
 * Each address was checked on chain (11.12): a pool of that DEX names it in factory(), and it returns that pool.
 */
export const V2_FACTORIES = Object.freeze({
  base: Object.freeze([
    Object.freeze({ dexId: 'uniswap-v2', address: '0x8909dc15e40173ff4699343b6eb8132c65e18ec6', by: 'pair', topic: '0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9' }),
    Object.freeze({ dexId: 'aerodrome-v2', address: '0x420dd381b31aef6683db6b902084cb0ffece40da', by: 'stable', topic: '0x2128d88d14c80cb081c1252a5acff7a264671bf199ce226b53788fb26065005e' }),
  ]),
  robinhood: Object.freeze([
    Object.freeze({ dexId: 'uniswap-v2', address: '0x8bceaa40b9acdfaedf85adf4ff01f5ad6517937f', by: 'pair', topic: '0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9' }),
  ]),
})

export const SEL = Object.freeze({
  aggregate3: '82ad56cb', token0: '0dfe1681', token1: 'd21220a7', slot0: '3850c7bd', getReserves: '0902f1ac', stable: '22be3de1',
  balanceOf: '70a08231', decimals: '313ce567', getSlot0: 'c815641c', getPoolByFee: '1698ee82', getPoolBySpacing: '28af8d0b',
  getImmutables: 'bcdb4dad', getSellAndBuyPrices: 'ec069057', getPair: 'e6a43905', getPoolByStable: '79bc57d5',
})

const low = (s) => (typeof s === 'string' ? s.toLowerCase() : null)
const strip = (h) => String(h || '').replace(/^0x/, '')
const word = (n) => BigInt.asUintN(256, BigInt(n)).toString(16).padStart(64, '0')
const addrWord = (a) => strip(a).toLowerCase().padStart(64, '0')
const padRight = (h) => h.padEnd(Math.ceil(h.length / 64) * 64, '0')
export const call = (to, sel, ...args) => ({ to: low(to), data: '0x' + sel + args.join('') })
export const args = { addr: addrWord, uint: word, int: (n) => word(BigInt.asUintN(256, BigInt(n))), bytes32: (h) => strip(h).padStart(64, '0') }

// ---- Multicall3 aggregate3: (address target, bool allowFailure, bytes callData)[] -> (bool success, bytes returnData)[]

/** Calldata for aggregate3, every call allowed to fail. */
export function encodeAggregate3 (calls) {
  const enc = calls.map((c) => { const d = strip(c.data); return addrWord(c.to) + word(1) + word(0x60) + word(d.length / 2) + padRight(d) })
  let off = calls.length * 32
  const offs = enc.map((e) => { const o = word(off); off += e.length / 2; return o })
  return '0x' + SEL.aggregate3 + word(0x20) + word(calls.length) + offs.join('') + enc.join('')
}
/** The return bytes aggregate3 gives for these results: what the node answers for encodeAggregate3 of the same calls. */
export function encodeAggregate3Result (results) {
  const enc = results.map((r) => { const d = strip(r.data); return word(r.success ? 1 : 0) + word(0x40) + word(d.length / 2) + padRight(d) })
  let off = results.length * 32
  const offs = enc.map((e) => { const o = word(off); off += e.length / 2; return o })
  return '0x' + word(0x20) + word(results.length) + offs.join('') + enc.join('')
}
const reader = (hex) => { const h = strip(hex); return { h, at: (b) => BigInt('0x' + (h.slice(b * 2, b * 2 + 64) || '0')), num: (b) => Number(BigInt('0x' + (h.slice(b * 2, b * 2 + 64) || '0'))) } }
export function decodeAggregate3Result (hex) {
  const { h, num } = reader(hex)
  const arr = num(0), n = num(arr), base = arr + 32, out = []
  if (!(n >= 0) || n > 100_000) throw new Error('aggregate3: bad result')
  for (let k = 0; k < n; k++) {
    const tp = base + num(base + k * 32), bp = tp + num(tp + 32), len = num(bp)
    out.push({ success: num(tp) === 1, data: '0x' + h.slice((bp + 32) * 2, (bp + 32 + len) * 2) })
  }
  return out
}
export function decodeAggregate3Calldata (hex) {
  const h = strip(hex)
  if (h.slice(0, 8) !== SEL.aggregate3) throw new Error('not aggregate3')
  const { num } = reader(h.slice(8))
  const body = h.slice(8), arr = num(0), n = num(arr), base = arr + 32, out = []
  for (let k = 0; k < n; k++) {
    const tp = base + num(base + k * 32), bp = tp + num(tp + 64), len = num(bp)
    out.push({ to: '0x' + body.slice(tp * 2 + 24, tp * 2 + 64), allowFailure: num(tp + 32) === 1, data: '0x' + body.slice((bp + 32) * 2, (bp + 32 + len) * 2) })
  }
  return out
}

// ---- RPC

// FIRST_TRY_SHARE of a call's time is its first node's (firstTryMs, apps/simulate/rpc-failover.mjs): a hung node is left
// before this call's own timeout, with time for the next. A plain fetch ignores the field.
export const FIRST_TRY_SHARE = 0.6
async function rpc (fetchImpl, url, method, params, timeoutMs = RPC_TIMEOUT_MS) {
  const r = await fetchImpl(url, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(timeoutMs), firstTryMs: Math.round(timeoutMs * FIRST_TRY_SHARE) })
  if (!r.ok) throw new Error(`rpc answered ${r.status}`)
  const j = await r.json()
  if (j && !j.error && j.result === null) throw new NullAnswer('rpc: no result')
  if (!j || j.error || j.result == null) throw new Error('rpc: ' + String(j?.error?.message || 'no result').slice(0, 120))
  return j.result
}
/** The node answered `result: null` and no error: for a block asked for by number, it has not reached that block. */
class NullAnswer extends Error {}
/**
 * ⚠ A PUBLIC RPC IS SEVERAL NODES. https://mainnet.base.org hands each request to one of a pool of nodes, and they are
 * not all at the same height: the node that named the head can be a block or two ahead of the node that gets the next
 * request, which then answers "block not found" for a block that exists. How often depends on where the host stands:
 * after the server move of 03.12.2026 it began failing runs that had never failed before, and each failed run priced
 * the chain from the aggregators alone.
 * So the block is pinned PIN_BEHIND blocks under the head (about 4 s on Base), and a read the node answers with "this
 * block is not here yet" is asked again, NOT_YET_TRIES times in all, NOT_YET_PAUSE_MS apart. Any other failure is
 * thrown at once, as before.
 */
export const PIN_BEHIND = 2
export const NOT_YET_TRIES = 3
export const NOT_YET_PAUSE_MS = 1_000
/** What a node says for a block it has not reached yet; the other readers that pin a block ask again on it too. */
export const NOT_YET = /block not found|header not found|unknown block/i
/** `nullIsNotYet`: a block asked for by number that the node answers with null has not reached that node yet. */
export async function rpcAtBlock (fetchImpl, url, method, params, timeoutMs, { nullIsNotYet = false } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await rpc(fetchImpl, url, method, params, timeoutMs)
    } catch (e) {
      const said = String(e && e.message)
      const nullAnswer = nullIsNotYet && e instanceof NullAnswer
      if (!nullAnswer && !NOT_YET.test(said)) throw e
      if (attempt >= NOT_YET_TRIES) throw nullAnswer ? new Error(`rpc: block not found: ${params[0]}`) : e
      await new Promise((resolve) => setTimeout(resolve, NOT_YET_PAUSE_MS))
    }
  }
}
export async function pinBlock (fetchImpl, url) {
  const head = await rpc(fetchImpl, url, 'eth_getBlockByNumber', ['latest', false])
  const top = parseInt(head?.number, 16)
  if (!(top > PIN_BEHIND)) throw new Error('rpc: no block')
  const want = top - PIN_BEHIND
  const b = await rpcAtBlock(fetchImpl, url, 'eth_getBlockByNumber', ['0x' + want.toString(16), false], RPC_TIMEOUT_MS, { nullIsNotYet: true })
  const number = parseInt(b?.number, 16)
  if (number !== want || !/^0x[0-9a-f]{64}$/i.test(String(b?.hash))) throw new Error('rpc: no block')
  // The block's own time, in seconds, when the node gives one: a reader that holds a price to the head's age needs it.
  const time = /^0x[0-9a-f]{1,16}$/i.test(String(b?.timestamp)) ? parseInt(b.timestamp, 16) : null
  return { number, hash: b.hash.toLowerCase(), time }
}
/**
 * Every call at one block, in chunks of `chunk` (CHUNK unless the caller sizes its own: the wallet scan sends one
 * batch per eth_call); results in order, each { success, data }.
 */
// `blockNumber` is a height, or an EIP-1898 tag ({ blockHash, requireCanonical }) to read one block by its hash.
export async function multicall (fetchImpl, url, calls, blockNumber, { chunk = CHUNK } = {}) {
  if (!Number.isInteger(chunk) || chunk < 1) throw new Error('multicall: chunk must be a whole number of at least 1')
  const at = blockNumber && typeof blockNumber === 'object' ? blockNumber : '0x' + blockNumber.toString(16)
  const out = []
  for (let i = 0; i < calls.length; i += chunk) {
    const part = calls.slice(i, i + chunk)
    const res = decodeAggregate3Result(await rpcAtBlock(fetchImpl, url, 'eth_call', [{ to: MULTICALL3, data: encodeAggregate3(part) }, at], part.length > LARGE_CALL ? RPC_LARGE_TIMEOUT_MS : RPC_TIMEOUT_MS))
    if (res.length !== part.length) throw new Error('aggregate3: result count')
    out.push(...res)
  }
  return out
}

// ---- decoding

const ok32 = (r, words = 1) => r && r.success && strip(r.data).length >= 64 * words
const asAddr = (r) => (ok32(r) ? '0x' + strip(r.data).slice(24, 64).toLowerCase() : null)
const asUint = (r, i = 0) => (ok32(r, i + 1) ? BigInt('0x' + strip(r.data).slice(i * 64, i * 64 + 64)) : null)
const human = (raw, dec) => Number(raw) / 10 ** dec
/** token1 per token0, in whole tokens, from a sqrtPriceX96. */
export function priceFromSqrt (sqrtX96, dec0, dec1) {
  const s = Number(sqrtX96) / 2 ** 96
  return s * s * 10 ** (dec0 - dec1)
}

/** The calls that price one book entry. `decoder` known: only its calls; unknown: every candidate, to find out. */
export function poolCalls (e, cfg) {
  if (e.kind === 'v4') return [{ k: 'v4', c: call(cfg.stateView, SEL.getSlot0, args.bytes32(e.pool)) }]
  const all = !e.decoder || e.decoder === 'none'
  const out = [{ k: 'token0', c: call(e.pool, SEL.token0) }, { k: 'token1', c: call(e.pool, SEL.token1) }]
  if (all || e.decoder === 'v3_slot0') out.push({ k: 'slot0', c: call(e.pool, SEL.slot0) }, { k: 'balT', c: call(e.token, SEL.balanceOf, args.addr(e.pool)) }, { k: 'balO', c: call(e.other, SEL.balanceOf, args.addr(e.pool)) })
  if (all || e.decoder === 'v2_reserves') out.push({ k: 'reserves', c: call(e.pool, SEL.getReserves) }, { k: 'stable', c: call(e.pool, SEL.stable) })
  if (all || e.decoder === 'metric_oracle') {
    out.push({ k: 'immutables', c: call(e.pool, SEL.getImmutables) }, { k: 'bidAsk', c: call(e.pool, SEL.getSellAndBuyPrices) })
    if (!all) out.push({ k: 'balT', c: call(e.token, SEL.balanceOf, args.addr(e.pool)) }, { k: 'balO', c: call(e.other, SEL.balanceOf, args.addr(e.pool)) })
  }
  return out
}
/** The calls a decoder's price rests on: what the evidence carries. */
export const USED_CALLS = Object.freeze({
  v3_slot0: ['token0', 'token1', 'slot0', 'balT', 'balO'],
  v2_reserves: ['token0', 'token1', 'reserves', 'stable'],
  v4_stateview: ['v4'],
  metric_oracle: ['immutables', 'bidAsk', 'balT', 'balO'],
})
const X64 = 2 ** 64
/**
 * A Metric pool (see the head of this file): its layout checked word by word against the book entry, then its sell and
 * buy price. Returns null when the answer is not that layout (another decoder may read the pool), a reading with
 * priceUsd null when the layout is Metric's and its prices did not answer, or the reading. When the prices call itself
 * reverted (its oracle failed, PriceProviderFailed), the reading says `down: true`: the pool cannot trade at that block.
 */
function decodeMetric (res, ctx, t, o, dT, dO, usdO) {
  const im = ok32(res.immutables, 5) ? strip(res.immutables.data) : null
  if (!im) return null
  const wd = (i) => im.slice(i * 64, i * 64 + 64)
  const addrAt = (i) => (/^0{24}/.test(wd(i)) ? '0x' + wd(i).slice(24) : null)
  if (addrAt(1) !== t || addrAt(2) !== o || BigInt('0x' + wd(3)) !== 1n) return null
  // dT >= dO first: 10n ** a negative BigInt throws, and a throw here would cost the token's whole read.
  if (!(dT >= dO) || BigInt('0x' + wd(4)) !== 10n ** BigInt(dT - dO)) return null
  const known = { decoder: 'metric_oracle', token0: t, token1: o, priceUsd: null, liquidityUsd: null, dollarSideUsd: null }
  const sell = asUint(res.bidAsk, 0), buy = asUint(res.bidAsk, 1)
  if (res.bidAsk && res.bidAsk.success === false) return { ...known, down: true }
  if (!(sell > 0n) || !(buy >= sell)) return known
  const priceUsd = ((Number(sell) + Number(buy)) / 2 / X64) * usdO
  const bT = asUint(res.balT), bO = asUint(res.balO)
  const dollarSideUsd = bT != null && bO != null ? human(bO, dO) * usdO : null
  const liquidityUsd = dollarSideUsd != null ? depth(human(bT, dT), dollarSideUsd, ctx.tokenUsd) : null
  return { ...known, priceUsd, liquidityUsd, dollarSideUsd }
}

/**
 * One book entry's on-chain reading from its call results: { decoder, priceUsd (our token), liquidityUsd (null for v4),
 * dollarSideUsd (the other token's side alone, in dollars; null for v4), token0, token1 } or { decoder: 'none' } when the pool cannot be read as one of the kinds above.
 * `ctx`: { decimals: Map, usdOf(addr) -> number|null, tokenUsd: number|null }.
 *
 * ⚠ A POOL DOES NOT SET ITS OWN DEPTH. The stock token's side of a pool is valued at the ISSUER'S reference price
 * (`tokenUsd`), never at the pool's own price, and not at all when the issuer gives none: only the stablecoin or WETH
 * side counts then. Measured 12.11 on Base: two pools whose slot0 said ~1e40 dollars a token held dust of it, which at
 * their own price came to "1e37 dollars" deep and outranked every real pool.
 */
const depth = (tokens, otherUsd, tokenUsd) => otherUsd + (tokenUsd > 0 ? tokens * tokenUsd : 0)
export function decodePool (e, res, ctx) {
  const t = low(e.token), o = low(e.other)
  const dT = ctx.decimals.get(t), dO = ctx.decimals.get(o), usdO = ctx.usdOf(o)
  if (dT == null || dO == null || !(usdO > 0)) return null
  if (e.kind === 'v4') {
    const sqrt = asUint(res.v4)
    if (!(sqrt > 0n)) return { decoder: 'none' }
    const [t0, t1] = t < o ? [t, o] : [o, t]
    const p = priceFromSqrt(sqrt, ctx.decimals.get(t0), ctx.decimals.get(t1))
    const inOther = t0 === t ? p : 1 / p
    return { decoder: 'v4_stateview', token0: t0, token1: t1, priceUsd: inOther * usdO, liquidityUsd: null, dollarSideUsd: null }
  }
  // A Metric pool answers neither token0 nor token1: its own layout is tried first, and only it when it is known.
  if (e.decoder === 'metric_oracle' || !e.decoder || e.decoder === 'none') {
    const m = decodeMetric(res, ctx, t, o, dT, dO, usdO)
    if (m || e.decoder === 'metric_oracle') return m || { decoder: 'none' }
  }
  const t0 = asAddr(res.token0), t1 = asAddr(res.token1)
  if (!t0 || !t1 || !((t0 === t && t1 === o) || (t0 === o && t1 === t))) return { decoder: 'none' }
  const tIs0 = t0 === t
  const [d0, d1] = tIs0 ? [dT, dO] : [dO, dT]
  if (e.decoder !== 'v2_reserves' && asUint(res.slot0) > 0n) {
    const p = priceFromSqrt(asUint(res.slot0), d0, d1)
    const inOther = tIs0 ? p : 1 / p
    const bT = asUint(res.balT), bO = asUint(res.balO)
    const priceUsd = inOther * usdO
    const dollarSideUsd = bT != null && bO != null ? human(bO, dO) * usdO : null
    const liquidityUsd = dollarSideUsd != null ? depth(human(bT, dT), dollarSideUsd, ctx.tokenUsd) : null
    return { decoder: 'v3_slot0', token0: t0, token1: t1, priceUsd, liquidityUsd, dollarSideUsd }
  }
  const r0 = asUint(res.reserves, 0), r1 = asUint(res.reserves, 1)
  if (r0 > 0n && r1 > 0n) {
    if (asUint(res.stable) === 1n) return { decoder: 'none' }
    const [rT, rO] = tIs0 ? [r0, r1] : [r1, r0]
    const inOther = human(rO, dO) / human(rT, dT)
    const priceUsd = inOther * usdO
    return { decoder: 'v2_reserves', token0: t0, token1: t1, priceUsd, liquidityUsd: depth(human(rT, dT), human(rO, dO) * usdO, ctx.tokenUsd), dollarSideUsd: human(rO, dO) * usdO }
  }
  return { decoder: 'none' }
}

// ---- merging into the aggregator's pairs

/**
 * The aggregator's pairs with the chain's readings applied, in DexScreener's shape so evm/core/stocks/peg.mjs decides as
 * before. For a pool both see: the price is the chain's, and so is the liquidity unless the pool is v4; the aggregator's
 * own price for the token is kept as `_crossPrice`. A pool only the chain sees is added with our token on the base side.
 * Each pair the chain read carries `_onchain` (its reading), which the recorder turns into the row's evidence.
 *
 * `down`: pools the chain says cannot trade at the block read (a Metric pool whose oracle reverted). The aggregator's
 * pair for such a pool keeps no price: its last price is of a pool nobody can trade with now, and with no other pool it
 * was the premium the site showed (peg audit, 05.12). The pair stays, priceless, so it is still counted as seen and the
 * pool's life does not take it for gone; it is never eligible, and the token's other pools decide, or none does
 * (no_eligible_pool).
 */
export function mergeOnchain (token, aggPairs, reads, referenceAssets, symbols = {}, down = null) {
  const t = low(token), out = [], used = new Set()
  const fresh = (k, r) => ({ pairAddress: k, dexId: r.dexId ?? null, baseToken: { address: t, symbol: null }, quoteToken: { address: r.other, symbol: symbols[r.other] ?? null }, priceUsd: r.priceUsd, liquidity: { usd: r.liquidityUsd }, volume: { h24: null }, _onchain: r, _crossPrice: null })
  for (const p of Array.isArray(aggPairs) ? aggPairs : []) {
    const k = low(p?.pairAddress), r = k ? reads.get(k) : null
    if (k && down && down.has(k) && !r) { out.push({ ...p, priceUsd: null, quotePriceUsd: null, priceNative: null, _down: true }); continue }
    if (!r) { out.push(p); continue }
    used.add(k)
    const isBase = low(p?.baseToken?.address) === t
    const otherOf = low(isBase ? p?.quoteToken?.address : p?.baseToken?.address)
    const cross = tokenPriceIn(t, p, referenceAssets)
    if (otherOf !== r.other) { out.push({ ...fresh(k, r), dexId: p.dexId ?? r.dexId ?? null, volume: p.volume ?? { h24: null }, _crossPrice: null }); continue }
    const q = { ...p, liquidity: { ...(p.liquidity || {}), usd: r.liquidityUsd != null ? r.liquidityUsd : p?.liquidity?.usd }, _onchain: r, _crossPrice: cross ? cross.price : null }
    if (isBase) q.priceUsd = r.priceUsd
    else q.quotePriceUsd = r.priceUsd
    out.push(q)
  }
  for (const [k, r] of reads) if (!used.has(k)) out.push(fresh(k, r))
  return out
}

// ---- the pool book

export function readBook (dir) {
  try {
    const b = JSON.parse(fs.readFileSync(path.join(dir, BOOK_FILE), 'utf8'))
    if (b && typeof b.pools === 'object' && b.pools) return { pools: b.pools, decimals: b.decimals || {}, discovered_at: b.discovered_at || null }
  } catch (_) { /* a missing or broken book is relearned */ }
  return { pools: {}, decimals: {}, discovered_at: null }
}
export function writeBook (dir, book) {
  const f = path.join(dir, BOOK_FILE), tmp = f + '.tmp-' + process.pid
  fs.writeFileSync(tmp, JSON.stringify(book)); fs.renameSync(tmp, f)
}
/** Adds the pools an aggregator listed for `token` against a reference asset; keeps the newest BOOK_MAX_PER_TOKEN. */
export function learn (book, token, pairs, referenceAssets, from, atIso) {
  const t = low(token)
  for (const p of Array.isArray(pairs) ? pairs : []) {
    const k = low(p?.pairAddress)
    if (!k || !(/^0x[0-9a-f]{40}$/.test(k) || /^0x[0-9a-f]{64}$/.test(k))) continue
    const b = low(p?.baseToken?.address), q = low(p?.quoteToken?.address)
    const other = b === t ? q : q === t ? b : null
    if (!other || !referenceAssets.has(other)) continue
    const prev = book.pools[k]
    book.pools[k] = { ...(prev || {}), pool: k, token: t, other, dex_id: typeof p.dexId === 'string' ? p.dexId : prev?.dex_id ?? null, kind: k.length === 66 ? 'v4' : 'own', from: prev?.from || from, seen_at: atIso }
  }
  const mine = Object.values(book.pools).filter((e) => e.token === t).sort((a, b) => String(b.seen_at).localeCompare(String(a.seen_at)))
  for (const e of mine.slice(BOOK_MAX_PER_TOKEN)) delete book.pools[e.pool]
}

// ---- one run

/** Writes the book back with what this run learned (decimals included). Never throws. */
export function saveOnchain (state, dir) {
  try { state.book.decimals = Object.fromEntries(state.decimals); writeBook(dir, state.book); return null } catch (e) { return String(e && e.message || e).slice(0, 200) }
}

/**
 * The chain's nodes for simulate_buy, first one first: the one rpcUrlOf names, then STP_RPC_<CHAIN>_FALLBACK (comma
 * separated, https only; "off" for none at all). No duplicates. Nothing else: no built-in node and no public node behind
 * a custom one, since a dry run with a wallet tells the node the buyer's address and only the host's list says who may see it.
 * A node is asked only when the ones before it failed (apps/simulate/rpc-failover.mjs).
 */
export function rpcUrlsOf (chain, env = process.env) {
  const cfg = ONCHAIN[chain]
  if (!cfg) return []
  // "off" (or anything that is not an https address) adds none: the chain stays on its one node.
  const extra = String(env[cfg.env + '_FALLBACK'] || '').split(',').map((x) => x.trim()).filter((x) => /^https:\/\/[^\s,]+$/.test(x))
  return [...new Set([rpcUrlOf(chain, env).url, ...extra, ...(cfg.fallback || [])].filter(Boolean))]
}

export function rpcUrlOf (chain, env = process.env) {
  const cfg = ONCHAIN[chain]
  const custom = cfg && env[cfg.env]
  return { url: custom || cfg?.rpc || null, label: custom ? 'custom' : 'public' }
}

/**
 * Set up the chain's side of one run: the book, the reference assets' decimals, the WETH/USD pool, and (every
 * DISCOVERY_EVERY_MS) the factories' pools for the run's tokens. Never throws: a chain it cannot reach gives
 * `{ ok: false, error }`, and the run goes on with the aggregators alone.
 */
/**
 * How long a run reads its tokens at the block it pinned, before it pins again (node budget, 14.12: a pin per token cost
 * two eth_getBlockByNumber each, every 15 minutes on both chains). A minute: the price is then at most a minute behind
 * the aggregators' answers it is compared with (a run is every 15 minutes, and the disagreement it looks for is 2%);
 * the block stays well inside what a node without archive serves (Robinhood's public node, about 11 minutes: ONCHAIN
 * `archive`); and a run that takes several minutes pins about once a minute instead of once a token.
 * ⚠ ONE NODE A READING STILL (outside audit, 09.12). The pin names the node that answered it (`state.pin.node`); a
 * token's reading reuses it only through a fetch bound to that node (nodeFailover's .bound(node)), so the block's hash
 * and the data always come from one node. A token read through another node pins its own block, which the run then
 * reuses. A reading that fails drops the pin: the next token pins again, as every token did before.
 */
export const PIN_REUSE_MS = 60_000
/** The run's pin, while a token read at `nowMs` may reuse it; else null. */
export function pinFor (state, nowMs) {
  const p = state && state.pin
  return p && nowMs - p.at >= 0 && nowMs - p.at < PIN_REUSE_MS ? p : null
}
const nodeOf = (f) => (typeof f?.node === 'function' ? f.node() : null)

export async function prepareOnchain ({ chain, dir, tokens, referenceAssets, fetchImpl, now, env = process.env }) {
  const cfg = ONCHAIN[chain]
  const { url, label } = rpcUrlOf(chain, env)
  const book = readBook(dir)
  const state = { ok: false, error: null, rpc: label, cfg, url, book, referenceAssets, decimals: new Map(Object.entries(book.decimals)), ethPool: null, discovered: 0, read_tokens: 0, read_errors: 0, pin: null, now, pins: 0 }
  if (!cfg || !url) { state.error = 'no rpc for this chain'; return state }
  try {
    const block = await pinBlock(fetchImpl, url)
    state.pins++
    state.pin = { block, at: now(), node: nodeOf(fetchImpl) }
    const refs = [...referenceAssets]
    const weth = refs.find((a) => cfg.symbols[a] === 'WETH') || null
    const stables = refs.filter((a) => a !== weth)
    const pre = [...refs.map((a) => call(a, SEL.decimals))]
    const ethCands = weth ? stables.flatMap((s) => V3_FEES.map((f) => ({ s, c: call(cfg.ethFactory, SEL.getPoolByFee, args.addr(weth), args.addr(s), args.uint(f)) }))) : []
    const res = await multicall(fetchImpl, url, [...pre, ...ethCands.map((x) => x.c)], block.number)
    refs.forEach((a, i) => { const d = asUint(res[i]); if (d != null && d <= 36n) state.decimals.set(a, Number(d)) })
    const found = ethCands.map((x, i) => ({ s: x.s, pool: asAddr(res[pre.length + i]) })).filter((x) => x.pool && !/^0x0{40}$/.test(x.pool))
    if (found.length) {
      const bal = await multicall(fetchImpl, url, found.map((x) => call(x.s, SEL.balanceOf, args.addr(x.pool))), block.number)
      const best = found.map((x, i) => ({ ...x, depth: (asUint(bal[i]) ?? 0n) * 10n ** BigInt(18 - (state.decimals.get(x.s) ?? 18)) })).sort((a, b) => (b.depth > a.depth ? 1 : -1))[0]
      if (best && best.depth > 0n) state.ethPool = { pool: best.pool, weth, stable: best.s }
    }
    state.ok = true
    if (!book.discovered_at || now() - Date.parse(book.discovered_at) >= DISCOVERY_EVERY_MS) {
      const asks = []
      for (const t of tokens) for (const a of cfg.discoveryAssets) for (const f of cfg.factories) for (const p of f.params) {
        asks.push({ t, a, f, c: call(f.address, f.by === 'fee' ? SEL.getPoolByFee : SEL.getPoolBySpacing, args.addr(t), args.addr(a), f.by === 'fee' ? args.uint(p) : args.int(p)) })
      }
      const got = await multicall(fetchImpl, url, asks.map((x) => x.c), block.number)
      const at = new Date(now()).toISOString()
      asks.forEach((x, i) => {
        const pool = asAddr(got[i])
        if (!pool || /^0x0{40}$/.test(pool) || book.pools[pool]) return
        book.pools[pool] = { pool, token: low(x.t), other: low(x.a), dex_id: x.f.dexId, kind: 'own', from: 'factory', seen_at: at }
        state.discovered++
      })
      book.discovered_at = at
    }
  } catch (e) {
    state.error = String(e && e.message || e).slice(0, 200)
  }
  return state
}

/**
 * One token's pools from the chain, at the run's pinned block while it may be reused (PIN_REUSE_MS) and `fetchImpl` is
 * bound to the node that pinned it, else at a block pinned for it, which the run then reuses. Returns null when there is nothing to read, else
 * { block, reads: Map(pool -> reading), calls, results, eth: { idx, ... } } for mergeOnchain and evidenceOf. Throws on an
 * RPC failure; the caller keeps the aggregator's reading.
 */
export async function readTokenOnchain (state, fetchImpl, token, { tokenUsd = null } = {}) {
  const got = await readTokensOnchain(state, fetchImpl, [{ token, tokenUsd }], { throwOnFail: true })
  return got.get(low(token)).read
}

/**
 * How many tokens stp-peg reads in one Multicall3 call (node budget, 15.12: one eth_call a token was most of a run's
 * calls). A batch is also cut so that its calls fit one aggregate3 (CHUNK): a token's calls never straddle two.
 */
export const BATCH_TOKENS = 20
/** Tokens' call counts cut into groups of at most `maxTokens` tokens and `maxCalls` calls; a token alone above it is its own group. */
export function batchGroups (counts, { maxTokens = BATCH_TOKENS, maxCalls = CHUNK } = {}) {
  const groups = []
  let cur = [], n = 0
  counts.forEach((c, i) => {
    if (cur.length && (cur.length >= maxTokens || n + c > maxCalls)) { groups.push(cur); cur = []; n = 0 }
    cur.push(i); n += c
  })
  if (cur.length) groups.push(cur)
  return groups
}

/** The calls that read one token's pools, or null when the book holds nothing to read for it. */
function planToken (state, token, tokenUsd, nowMs) {
  const { cfg, book } = state
  const t = low(token)
  const weth = state.ethPool?.weth || null
  const entries = Object.values(book.pools).filter((e) => e.token === t && !(e.decoder === 'none' && nowMs - Date.parse(e.none_at || 0) < DISCOVERY_EVERY_MS) && !(e.kind === 'v4' && e.other === weth) && (e.other !== weth || state.ethPool))
  if (!entries.length) return null
  const calls = [], idx = []
  const add = (c) => { calls.push(c); return calls.length - 1 }
  const decT = state.decimals.has(t) ? null : add(call(t, SEL.decimals))
  let eth = null
  if (entries.some((e) => e.other === weth)) eth = { slot0: add(call(state.ethPool.pool, SEL.slot0)), token0: add(call(state.ethPool.pool, SEL.token0)) }
  for (const e of entries) idx.push(poolCalls(e, cfg).map((x) => ({ k: x.k, i: add(x.c) })))
  return { t, tokenUsd, entries, calls, idx, decT, eth, nowMs }
}

/** One token's reading from its own calls' results: what readTokenOnchain returns. */
function decodeToken (state, plan, block, results) {
  const { book } = state
  const { t, tokenUsd, entries, calls, idx, decT, eth, nowMs } = plan
  const weth = state.ethPool?.weth || null
  if (decT != null) { const d = asUint(results[decT]); if (d != null && d <= 36n) state.decimals.set(t, Number(d)) }
  let ethUsd = null
  if (eth) {
    const s = asUint(results[eth.slot0]), w0 = asAddr(results[eth.token0])
    const dW = state.decimals.get(state.ethPool.weth), dS = state.decimals.get(state.ethPool.stable)
    if (s > 0n && w0 && dW != null && dS != null) {
      const wethIs0 = w0 === state.ethPool.weth
      const p = priceFromSqrt(s, wethIs0 ? dW : dS, wethIs0 ? dS : dW)
      ethUsd = wethIs0 ? p : 1 / p
    }
  }
  const stables = new Set([...state.referenceAssets].filter((a) => a !== weth))
  const ctx = { decimals: state.decimals, usdOf: (a) => (stables.has(a) ? 1 : a === weth ? ethUsd : null), tokenUsd }
  const reads = new Map(), down = new Set()
  entries.forEach((e, j) => {
    const res = Object.fromEntries(idx[j].map((x) => [x.k, results[x.i]]))
    const r = decodePool(e, res, ctx)
    if (!r) return
    if (r.decoder === 'none') { if (e.kind !== 'v4') Object.assign(book.pools[e.pool], { decoder: 'none', none_at: new Date(nowMs).toISOString() }); return }
    if (e.kind !== 'v4') { book.pools[e.pool].decoder = r.decoder; delete book.pools[e.pool].none_at }
    if (r.down) { down.add(e.pool); return }
    if (!(r.priceUsd > 0) || !Number.isFinite(r.priceUsd)) return
    const used = idx[j].filter((x) => (USED_CALLS[r.decoder] || []).includes(x.k)).map((x) => x.i)
    const usdLeg = e.other === weth ? [eth.slot0, eth.token0] : []
    reads.set(e.pool, { ...r, pool: e.pool, dexId: e.dex_id, other: e.other, decimals: [state.decimals.get(r.token0), state.decimals.get(r.token1)], usd_leg: e.other === weth ? 'weth_pool' : 'stable_at_1', eth_pool: e.other === weth ? state.ethPool.pool : null, eth_usd: e.other === weth ? ethUsd : null, _idx: [...used, ...usdLeg] })
  })
  return { block, reads, calls, results, down }
}

/**
 * Several tokens' pools from the chain at one block, in as few Multicall3 calls as batchGroups allows (every call
 * allowFailure, so one token's revert costs only that token's pools). The block is pinned as readTokenOnchain's is.
 * Returns Map(token -> { read }) where `read` is exactly what readTokenOnchain gives for that token (its own `calls`
 * and `results`, so its evidence replays alone), or Map(token -> { error }) for every token of a group whose call
 * failed (the caller may read those alone). A failed pin fails every token. `throwOnFail` throws instead.
 * Counts its Multicall3 calls in state.batches.
 */
export async function readTokensOnchain (state, fetchImpl, items, { throwOnFail = false } = {}) {
  const { url } = state
  const nowMs = Date.now()
  const out = new Map()
  const plans = []
  for (const { token, tokenUsd = null } of items) {
    const p = planToken(state, token, tokenUsd, nowMs)
    if (p) plans.push(p); else out.set(low(token), { read: null })
  }
  if (!plans.length) return out
  const clock = state.now || Date.now
  const reuse = pinFor(state, clock())
  let block
  try {
    if (reuse && reuse.node != null && nodeOf(fetchImpl) === reuse.node) block = reuse.block
    else {
      block = await pinBlock(fetchImpl, url)
      state.pins = (state.pins || 0) + 1
      state.pin = { block, at: clock(), node: nodeOf(fetchImpl) }
    }
  } catch (e) {
    // A failed reading drops the pin (its node may be the one failing): the next token pins again, fail-closed as before.
    state.pin = null
    if (throwOnFail) throw e
    for (const p of plans) out.set(p.t, { error: e })
    return out
  }
  for (const g of batchGroups(plans.map((p) => p.calls.length))) {
    const group = g.map((i) => plans[i])
    let results
    try {
      results = await multicall(fetchImpl, url, group.flatMap((p) => p.calls), block.number)
      state.batches = (state.batches || 0) + 1
    } catch (e) {
      state.pin = null
      if (throwOnFail) throw e
      for (const p of group) out.set(p.t, { error: e })
      continue
    }
    let at = 0
    for (const p of group) {
      const own = results.slice(at, at + p.calls.length)
      at += p.calls.length
      out.set(p.t, { read: decodeToken(state, p, block, own) })
    }
  }
  return out
}

/**
 * The row's `price_evidence` for a price the chain gave: the block, and the aggregate3 calldata of exactly the calls the
 * price used (the pool, and the WETH/USD pool when the pool is against WETH) with the bytes the node returned for them.
 * aggregate3 of those calls at that block returns `return_data` again, byte for byte; `reproduce` is that call.
 */
export function evidenceOf (chain, read, block, calls, results) {
  const cfg = ONCHAIN[chain]
  const calldata = encodeAggregate3(read._idx.map((i) => calls[i]))
  return {
    evidence: 'onchain', block_number: block.number, block_hash: block.hash, multicall: MULTICALL3, calldata,
    return_data: encodeAggregate3Result(read._idx.map((i) => results[i])),
    decoder: read.decoder, pool: read.pool, token0: read.token0, token1: read.token1, decimals: read.decimals,
    usd_leg: read.usd_leg, eth_pool: read.eth_pool,
    rpc: cfg.rpc, reproduce_needs: cfg.archive ? null : 'archive_rpc',
    reproduce: `cast call --block ${block.number} ${MULTICALL3} ${calldata} --rpc-url ${cfg.rpc}`,
  }
}
