// apps/simulate/fake-world.mjs: a fake chain and a fake KyberSwap behind one fetchImpl, for simulate_buy's tests
// (apps/stocks-simulate.test.mjs, apps/stocks-web.test.mjs). Not used by the site.
//
// The chain holds one stable (with the slot layout of STABLES, or another to break the read-back), one stock token
// that can refuse a recipient, the pinned routers and Aerodrome's Quoter, Factory and Multicall3. The routers wrap
// every inner revert as the real ones do ("STF" / TRANSFER_FROM_FAILED for the stable, a generic failure for the pool),
// so only the probes can tell who refused. Every request is recorded, every override too.
import { CHAINS_SIM } from '../stocks-simulate.mjs'
import { SLIPSTREAM, SELECTORS as AERO } from './quote-aerodrome.mjs'
import { STABLES, mapKey, allowanceKey } from './sim-evm.mjs'
import { KYBER_ROUTER } from '../../packages/proofofstock-guard/examples/agent-buy.mjs'
import { decodeAggregate3Calldata, encodeAggregate3Result, MULTICALL3, ONCHAIN, SEL } from '../../scripts/stocks/onchain-pools.mjs'
import { PAUSED_SELECTOR } from './pool-mid.mjs'
import { keccak256 } from '../../evm/core/stocks/evm-tx.mjs'
import { UNISWAP, SELECTORS as UNI, V4_KEYS, v4KeyOf, v4PoolId } from './quote-uniswap.mjs'

export const T = '0xb2000000000000000000001e800a7f5189430cd0' // the listed token (made up)
export const X = '0x' + '5a'.repeat(20) // a look-alike
export const OTHER = '0x' + '6b'.repeat(20)
export const W = '0x' + '11'.repeat(20) // the wallet: empty unless a test funds it
export const POOL = '0x' + '9c'.repeat(20), POOL2 = '0x' + '9d'.repeat(20)
/** Uniswap's v3 pool for the pair in the fake world, at every fee tier a test gives it a quote for. */
export const UNI_POOL = '0x' + 'ab'.repeat(20)
export const D = SLIPSTREAM[0]
/** Slipstream V3 (the Metaquoter deployment), and the pool the fake world puts there when a test gives it one. */
export const V3 = SLIPSTREAM.find((d) => d.kind === 'metaquoter')
export const V3_POOL = '0x' + '3c'.repeat(20), V3_POOL2 = '0x' + '3d'.repeat(20)
export const sel = (sig) => keccak256(Buffer.from(sig)).subarray(0, 4).toString('hex')
export const S = { approve: sel('approve(address,uint256)'), balanceOf: sel('balanceOf(address)'), allowance: sel('allowance(address,address)'), transferFrom: sel('transferFrom(address,address,uint256)'), transfer: sel('transfer(address,uint256)'), isBlacklisted: sel('isBlacklisted(address)'), decimals: '313ce567' }
export const strip = (h) => String(h || '').replace(/^0x/, '').toLowerCase()
export const w = (n) => BigInt.asUintN(256, BigInt(n)).toString(16).padStart(64, '0')
export const at = (h, i) => BigInt('0x' + (strip(h).slice(8 + i * 64, 8 + i * 64 + 64) || '0'))
export const addrAt = (h, i) => '0x' + strip(h).slice(8 + i * 64 + 24, 8 + i * 64 + 64)
export const errorString = (s) => { const b = Buffer.from(s, 'utf8').toString('hex'); return '0x08c379a0' + w(32) + w(b.length / 2) + b.padEnd(Math.ceil(b.length / 64) * 64 || 64, '0') }
export const HIGH = 1n << 255n, LOW = HIGH - 1n
export const REVERT = Symbol('revert')
export const MIN_LIMIT = 4295128739n + 1n, MAX_LIMIT = 1461446703485210103287273052203988822378723970342n - 1n
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
// Robinhood Chain's known pool factories, as the mid read checks a pool against them (apps/simulate/pool-mid.mjs).
const RH_FACTORIES = new Set(ONCHAIN.robinhood.factories.map((f) => f.address))
const ROUTER_SWAP = sel('swap((address,address,bytes,(address,address,address[],uint256[],address[],uint256[],address,uint256,uint256,uint256,bytes),bytes))')

/**
 * KyberSwap's router call as its route/build returns it: swap(SwapExecutionParams), encoded here independently of the
 * decoder under test, with executor data (the real router refuses a swap without it), empty clientData, fee lists and
 * permit.
 */
export function encodeKyberSwap ({ srcToken, dstToken, srcReceivers, srcAmounts, dstReceiver, amount, minReturnAmount, flags = 0, executor = null, selector = ROUTER_SWAP, pools = [POOL], feeReceivers = [], feeAmounts = [] }) {
  // The executor call the fake pool runs: (tokenOut, recipient, amountIn), then the pools of its path, as a real
  // executor's data names them.
  if (executor == null) executor = w(BigInt(dstToken)) + w(BigInt(dstReceiver)) + w(BigInt(amount)) + pools.map((p) => w(BigInt(p))).join('')
  const addr = (a) => w(BigInt(a))
  const arr = (xs, f) => w(xs.length) + xs.map(f).join('')
  const descHead = 11 * 32
  const rcv = arr(srcReceivers, addr), amts = arr(srcAmounts, (x) => w(BigInt(x))), empty = w(0)
  // The fee lists (empty unless a test puts a fee in the build, as a changed route summary would).
  const fr = arr(feeReceivers, addr), fa = arr(feeAmounts, (x) => w(BigInt(x)))
  const offR = descHead, offA = offR + rcv.length / 2, offFR = offA + amts.length / 2, offFA = offFR + fr.length / 2, offP = offFA + fa.length / 2
  const desc = addr(srcToken) + addr(dstToken) + w(offR) + w(offA) + w(offFR) + w(offFA) + addr(dstReceiver) + w(BigInt(amount)) + w(BigInt(minReturnAmount)) + w(BigInt(flags)) + w(offP) + rcv + amts + fr + fa + empty
  const target = w(executor.length / 2) + (executor ? executor.padEnd(Math.ceil(executor.length / 64) * 64, '0') : '')
  const tupleHead = 5 * 32
  const offTarget = tupleHead, offDesc = offTarget + target.length / 2, offClient = offDesc + desc.length / 2
  const tuple = w(BigInt(POOL)) + w(BigInt(POOL)) + w(offTarget) + w(offDesc) + w(offClient) + target + desc + empty
  return '0x' + selector + w(32) + tuple
}

/** The executor call inside a swap(SwapExecutionParams) calldata, decoded here on its own: { target, tokenOut, recipient, amountIn } or null. */
export function kyberExecutor (data) {
  const h = strip(data)
  if (h.slice(0, 8) !== ROUTER_SWAP) return null
  const word = (byteOff) => BigInt('0x' + (h.slice(8 + byteOff * 2, 8 + byteOff * 2 + 64) || 'x'))
  try {
    const t = Number(word(0)), target = '0x' + w(word(t)).slice(24)
    const off = t + Number(word(t + 64)), len = Number(word(off))
    if (len < 96 || (len - 96) % 32 || target !== POOL) return null
    return { target, tokenOut: '0x' + w(word(off + 32)).slice(24), recipient: '0x' + w(word(off + 64)).slice(24), amountIn: word(off + 96) }
  } catch (_) { return null }
}

/** A fake chain (one stable, one stock token, the routers) and a fake KyberSwap, behind one fetchImpl. */
export function world (chain = 'base', o = {}) {
  const TOKEN = String(o.token || T).toLowerCase()
  const st = STABLES[chain]
  const layout = { bal: o.balanceSlot ?? st.balanceSlot, allow: st.allowanceSlot }
  const storage = new Map()
  const native = new Map()
  const set = (k, v) => storage.set(k.toLowerCase(), BigInt(v))
  const builds = new Map() // calldata -> { amountIn, minOut, recipient, dstToken }
  // Block hashes the fake chain knows: one per height, so a hash tag resolves to its height.
  const byHash = new Map()
  const hashOf = (n) => { const h = '0x' + BigInt(n).toString(16).padStart(64, 'a').slice(-64); byHash.set(h, BigInt(n)); return h }
  const wd = {
    chain, st, storage, native, set, requests: [], overrides: [], swapCalls: 0, head: 30000000,
    hashTags: 0, amountOut: 24900000n, sellOut: 24950000n, decimals: 8, refuses: new Set(), headerGone: 0,
    quotes: { 1: REVERT, 10: 24900000n, 50: REVERT }, pools: { 1: POOL2, 10: POOL, 50: POOL2 }, partial: {}, quoterFactory: D.factory, routerFactory: D.factory,
    baseFee: '0x989680', kyber: null, kyberBuild: null, buildPatch: null, kyberOut: null, onAggregator: null, ...o,
    // Uniswap (quote-uniswap.mjs): deployed, and by default no pool for the pair (its line is no_route). `v3` / `v4`: the
    // amount out of the buy at a fee tier (REVERT, or 'fail' for a failed getPool / getSlot0); `sellOut`: the sale's;
    // `out(amountIn, sell, fee)`: an amount that depends on the size; `partial`: a v3 quote that ends at the price limit;
    // `mid`: the pools' sqrtPriceX96 (2^96 by default); the pairing answers, to break them.
    uni: { v3: {}, v4: {}, sellOut: null, out: null, partial: false, mid: null, quoterFactory: null, routerFactory: null, poolManager: null, ...(o.uni || {}) },
    // Aerodrome's Slipstream V3 (quote-aerodrome.mjs, kind metaquoter), as the live contracts answer: by default no pool
    // for the pair. `pools`: the factory's getPool by tick spacing (an address, or 'fail'); `quotes`: the Metaquoter's
    // amount out by tick spacing (REVERT: it reverts, as the live one does on a pool with no liquidity, "ZL");
    // `sellOut`: the sale's; `routerFactory` / `poolFactory`: the pairing answers, to break them (`poolFactory` 'fail':
    // the pool's factory() reverts).
    v3: { pools: {}, quotes: {}, sellOut: null, routerFactory: null, poolFactory: null, ...(o.v3 || {}) },
  }
  const U = UNISWAP[chain]
  const uniIds = new Map(V4_KEYS.map((k) => [v4PoolId(v4KeyOf(st.address, TOKEN, k)).slice(2), k.fee]))
  const uniOut = (amountIn, sell, fee, table) => (wd.uni.out ? wd.uni.out(amountIn, sell, fee) : sell ? (wd.uni.sellOut ?? wd.sellOut) : table[fee])
  const balOf = (s, a) => (s.get(mapKey(a, layout.bal)) ?? 0n)
  const revert = (data, message = 'execution reverted') => ({ error: { code: 3, message, data } })
  // One EVM call: { result } or { revert: data }.
  function exec (tx, s, nat) {
    const to = String(tx.to).toLowerCase(), d = strip(tx.data), from = String(tx.from || '').toLowerCase(), f = d.slice(0, 8)
    if (to === MULTICALL3) return { result: aggregate(tx.data) }
    if (to === TOKEN || to === OTHER) {
      if (f === S.decimals) return wd.decimalsDown ? { revert: '0x' } : { result: '0x' + w(wd.decimals) }
      if (f === S.transfer) {
        const rcpt = addrAt(tx.data, 0)
        if (wd.tokenRefusesAll) return { revert: errorString('Pausable: paused') }
        if (wd.tokenEmptyRevert && wd.refuses.has(rcpt)) return { revert: '0x' }
        return wd.refuses.has(rcpt) ? { revert: errorString('SAFE: go ahead, the recipient is not allowed') } : { result: '0x' + w(1) }
      }
    }
    if (to === st.address) {
      if (f === S.balanceOf) return { result: '0x' + w(balOf(s, addrAt(tx.data, 0)) & LOW) }
      if (f === S.allowance) return { result: '0x' + w(s.get(allowanceKey(addrAt(tx.data, 0), addrAt(tx.data, 1), layout.allow)) ?? 0n) }
      if (f === S.isBlacklisted) return { result: '0x' + w(wd.blacklistWord ?? (st.blocklistHighBit && (balOf(s, addrAt(tx.data, 0)) & HIGH) ? 1 : 0)) }
      if (f === S.transferFrom) {
        const owner = addrAt(tx.data, 0), amt = at(tx.data, 2)
        if (st.blocklistHighBit && ((balOf(s, owner) & HIGH) || (balOf(s, addrAt(tx.data, 1)) & HIGH))) return { revert: errorString('Blacklistable: account is blacklisted') }
        if (wd.stablePaused) return { revert: errorString('Pausable: paused') }
        if ((s.get(allowanceKey(owner, from, layout.allow)) ?? 0n) < amt) return { revert: errorString('ERC20: transfer amount exceeds allowance') }
        if ((balOf(s, owner) & LOW) < amt) return { revert: errorString('ERC20: transfer amount exceeds balance') }
        return { result: '0x' + w(1) }
      }
    }
    if (CHAINS_SIM[chain].routers.includes(to) || to === KYBER_ROUTER || to === OTHER_ROUTER || (U && to === U.swapRouter02)) {
      wd.swapCalls++
      // SwapRouter02's exactInputSingle (Uniswap v3): read as Slipstream's is, its words one place earlier (no deadline).
      const uni = U && to === U.swapRouter02 && f === UNI.exactInputSingle
      if (uni) {
        const amountIn = at(tx.data, 4), minOut = at(tx.data, 5), rcpt = addrAt(tx.data, 3)
        const pull = exec({ from: to, to: st.address, data: '0x' + S.transferFrom + w(BigInt(from)) + w(BigInt(UNI_POOL)) + w(amountIn) }, s, nat)
        if (pull.revert) return { revert: errorString('STF') }
        if (wd.refuses.has(rcpt) || wd.tokenRefusesAll) return { revert: errorString('swap failed') }
        if (wd.amountOut < minOut) return { revert: errorString('Too little received') }
        const topic = (a) => '0x' + w(BigInt(a))
        const logs = [
          { address: st.address, topics: [TRANSFER, topic(from), topic(UNI_POOL)], data: '0x' + w(amountIn) },
          { address: TOKEN, topics: [TRANSFER, topic(UNI_POOL), topic(rcpt)], data: '0x' + w(wd.amountOut) },
        ]
        return { result: '0x' + w(wd.amountOut), logs, moved: { debit: amountIn, credit: wd.amountOut, creditTo: rcpt } }
      }
      const aero = f === AERO.exactInputSingle
      // KyberSwap's router runs the executor call its calldata carries, against the executor it names: the fake pool
      // here. No executor call, another target, or one that does not decode, and the router reverts, as the real one does.
      const b = aero ? null : builds.get(String(tx.data).toLowerCase())
      const exe = aero ? null : kyberExecutor(tx.data)
      if (!aero && (!b || !exe)) return { revert: '0x' }
      const amountIn = aero ? at(tx.data, 5) : exe.amountIn, minOut = aero ? at(tx.data, 6) : b.minOut
      const rcpt = aero ? addrAt(tx.data, 3) : /^0x0{40}$/.test(exe.recipient) ? from : exe.recipient
      if (!aero && exe.tokenOut !== TOKEN) return { revert: errorString('executor: unknown pool token') }
      // The router pulls the stable through its helper, and replaces the stable's own revert with its own.
      // Slipstream V3's router pays the V3 pool of the swap's tick spacing; every other router, the fake pool.
      const payee = aero && V3 && to === V3.router ? String(wd.v3.pools[Number(at(tx.data, 2))] || POOL).toLowerCase() : POOL
      const pull = exec({ from: to, to: st.address, data: '0x' + S.transferFrom + w(BigInt(from)) + w(BigInt(payee)) + w(amountIn) }, s, nat)
      if (pull.revert) return { revert: errorString(aero ? 'STF' : 'TRANSFER_FROM_FAILED') }
      if (wd.minOutFirst && wd.amountOut < minOut) return { revert: errorString(aero ? 'Too little received' : 'Return amount is not enough') }
      if (wd.bubble && wd.tokenRefusesAll) return { revert: errorString('Pausable: paused') }
      if (wd.bubble && wd.refuses.has(rcpt)) return { revert: errorString('SAFE: go ahead, the recipient is not allowed') }
      if (wd.revertText) return { revert: errorString(wd.revertText) }
      if (wd.refuses.has(rcpt) || wd.tokenRefusesAll) return { revert: errorString('swap failed') }
      if (wd.routerRevertsAnyway) return { revert: errorString('swap failed') }
      if (wd.emptyRevert) return { revert: '0x' }
      if (wd.amountOut < minOut) return { revert: errorString(aero ? 'Too little received' : 'Return amount is not enough') }
      if (wd.undecodable) return { result: '0x' }
      // What moved, as the logs say it: the stable out of the wallet (all of it, unless a test spends less, as a partial
      // fill would) and the token into the recipient.
      const topic = (a) => '0x' + w(BigInt(a))
      const logs = [
        { address: st.address, topics: [TRANSFER, topic(from), topic(payee)], data: '0x' + w(wd.debit ?? amountIn) },
        { address: TOKEN, topics: [TRANSFER, topic(payee), topic(wd.creditTo ?? rcpt)], data: '0x' + w(wd.credit ?? wd.amountOut) },
      ]
      const moved = { debit: wd.debit ?? amountIn, credit: wd.credit ?? wd.amountOut, creditTo: String(wd.creditTo ?? rcpt).toLowerCase() }
      // Slipstream's router returns amountOut; KyberSwap's returns (returnAmount, gasUsed).
      return { result: '0x' + w(wd.amountOut) + (aero ? '' : w(150000)), logs, moved }
    }
    return { revert: '0x' }
  }
  function aggregate (data) {
    const calls = decodeAggregate3Calldata(data)
    const out = calls.map((c) => {
      const f = strip(c.data).slice(0, 8)
      const uniAns = U ? uniswapAnswer(c, f) : null
      if (uniAns) return uniAns
      if (c.to === D.quoter && f === AERO.factory) return { success: true, data: '0x' + w(BigInt(wd.quoterFactory)) }
      const v3a = v3Answer(c, f)
      if (v3a) return v3a
      if (c.to === D.router && f === AERO.factory) return { success: true, data: '0x' + w(BigInt(wd.routerFactory)) }
      if (c.to === D.factory && f === AERO.getPool) { const p = wd.pools[Number(at(c.data, 2))]; if (p === 'fail') return { success: false, data: '0x' }; return { success: true, data: '0x' + w(p ? BigInt(p) : 0) } }
      // The token's own paused() (`tokenPaused`: true, false, any other word as a number, raw return data as a 0x string,
      // or undefined: it reverts).
      if (c.to === TOKEN && f === PAUSED_SELECTOR) return wd.tokenPaused === undefined ? { success: false, data: '0x' } : typeof wd.tokenPaused === 'string' ? { success: true, data: wd.tokenPaused } : { success: true, data: '0x' + w(wd.tokenPaused === true ? 1 : wd.tokenPaused === false ? 0 : wd.tokenPaused) }
      // Robinhood Chain's known factories: the pool `rhPool` names ({ factory, param, pool }) at that factory, fee or
      // tick spacing; the zero address for any other ask, as a factory answers for a pair it has no pool of.
      if (RH_FACTORIES.has(c.to) && (f === SEL.getPoolByFee || f === SEL.getPoolBySpacing)) {
        // Several pools of a route (`rhPools`: [{ factory, param, pool, pair: [a, b] }]): each named for its own pair only.
        if (Array.isArray(wd.rhPools)) {
          const [a0, a1] = [addrAt(c.data, 0), addrAt(c.data, 1)]
          const hit = wd.rhPools.find((x) => x.factory === c.to && BigInt.asUintN(256, BigInt(x.param)) === at(c.data, 2) && [...x.pair].map((t) => t.toLowerCase()).sort().join() === [a0, a1].sort().join())
          return { success: true, data: '0x' + w(hit ? BigInt(hit.pool) : 0) }
        }
        const p = wd.rhPool
        if (p === 'fail') return { success: false, data: '0x' }
        return { success: true, data: '0x' + w(p && p.factory === c.to && BigInt.asUintN(256, BigInt(p.param)) === at(c.data, 2) ? BigInt(p.pool) : 0) }
      }
      // A pool's slot0: its mid as sqrtPriceX96 (`slot0`, default 2^96: one base unit for one, or `slot0At(block)` where
      // it differs by block), or a failure when null. A v4 pool's through the chain's StateView: the same.
      // `slot0Of`: a mid per pool address, for a route across several pools.
      const s0 = wd.slot0Of && Object.hasOwn(wd.slot0Of, c.to) ? wd.slot0Of[c.to] : wd.slot0At ? wd.slot0At(wd.callBlock) : wd.slot0
      if (ONCHAIN[chain] && c.to === ONCHAIN[chain].stateView && f === SEL.getSlot0) return s0 === null ? { success: false, data: '0x' } : { success: true, data: '0x' + w(s0 ?? (1n << 96n)) + w(0).repeat(3) }
      if (f === AERO.slot0) return s0 === null ? { success: false, data: '0x' } : { success: true, data: '0x' + w(s0 ?? (1n << 96n)) + w(0).repeat(5) }
      if (c.to === D.quoter && f === AERO.quoteExactInputSingle) {
        const tokenIn = addrAt(c.data, 0), tokenOut = addrAt(c.data, 1), ts = Number(at(c.data, 3))
        if (tokenIn === '0x4200000000000000000000000000000000000006') return { success: true, data: '0x' + w(3_000_000) + w(1n << 96n) + w(0) + w(100000) }
        // A sell-back that only one tick spacing can route (`sellTick`): its reverse quote takes another pool than the buy.
        const q = tokenIn === TOKEN && wd.sellTick != null ? (ts === wd.sellTick ? wd.sellOut : REVERT) : wd.quotes[ts]
        // A reverted quote carries revert data long enough to be misread as the Quoter's four words.
        if (q === REVERT || q == null) return { success: false, data: errorString('Unexpected error: no pool can route this size here, at this tick spacing') }
        if (q === 'short') return { success: true, data: '0x' + w(24900000n) }
        // `aeroOut(amountIn, sell)`: an amount out that depends on the size (the size search's tests); else the fixed ones.
        const out = wd.aeroOut ? wd.aeroOut(at(c.data, 2), tokenIn === TOKEN) : tokenIn === TOKEN ? wd.sellOut : q
        // A pool that ran out of liquidity ends at the price limit, its output for less than the whole input.
        const zeroForOne = tokenIn < tokenOut
        const after = wd.partial[ts] || (tokenIn === TOKEN && wd.partial.sell) ? (zeroForOne ? MIN_LIMIT : MAX_LIMIT) : 1n << 96n
        return { success: true, data: '0x' + w(out) + w(after) + w(1) + w(150000) }
      }
      // The token's B20 rules and the policy registry, when a test gives the chain some (apps/simulate/fake-b20.mjs).
      const b20 = wd.b20 ? wd.b20.answer(c) : null
      if (b20) return b20
      return { success: false, data: '0x' }
    })
    return encodeAggregate3Result(out)
  }
  // Slipstream V3 in a Multicall3 batch: its Router's and its pools' factory(), its factory's getPool, the Metaquoter's
  // quote by pool (three words, no gas). The Metaquoter answers no factory(): it reverts, as the live one does. Null for
  // anything else.
  function v3Answer (c, f) {
    if (!V3) return null
    const word = (x) => ({ success: true, data: '0x' + w(BigInt(x)) })
    const v3Pools = Object.values(wd.v3.pools).filter((p) => typeof p === 'string' && p !== 'fail').map((p) => p.toLowerCase())
    if (c.to === V3.router && f === AERO.factory) return word(wd.v3.routerFactory ?? V3.factory)
    if (c.to === V3.quoter && f === AERO.factory) return { success: false, data: '0x' }
    if (c.to === V3.factory && f === AERO.getPool) { const p = wd.v3.pools[Number(at(c.data, 2))]; return p === 'fail' ? { success: false, data: '0x' } : word(p ? BigInt(p) : 0) }
    if (v3Pools.includes(c.to) && f === AERO.factory) {
      const pf = typeof wd.v3.poolFactory === 'object' && wd.v3.poolFactory ? wd.v3.poolFactory[c.to] : wd.v3.poolFactory
      return pf === 'fail' ? { success: false, data: '0x' } : word(pf ?? V3.factory)
    }
    if (c.to === V3.quoter && f === AERO.quoteExactInputSingleV3) {
      const pool = addrAt(c.data, 0), tokenIn = addrAt(c.data, 1), amt = at(c.data, 2)
      const ts = Object.keys(wd.v3.pools).find((k) => String(wd.v3.pools[k]).toLowerCase() === pool)
      // A pool the registry does not know: "IP", as the live Metaquoter answers.
      if (ts == null) return { success: false, data: errorString('IP') }
      const sell = tokenIn === TOKEN
      const q = wd.aeroOut ? wd.aeroOut(amt, sell) : sell ? (wd.v3.sellOut ?? wd.sellOut) : wd.v3.quotes[ts]
      if (q === REVERT || q == null) return { success: false, data: errorString('ZL') }
      const zeroForOne = tokenIn < (sell ? st.address : TOKEN)
      const after = wd.v3.partial && wd.v3.partial[ts] ? (zeroForOne ? MIN_LIMIT : MAX_LIMIT) : 1n << 96n
      return { success: true, data: '0x' + w(q) + w(after) + w(1) }
    }
    return null
  }
  // Uniswap's contracts in a Multicall3 batch: the pairing, the v3 factory and QuoterV2, the StateView and V4Quoter for
  // the pair's hookless v4 pools. Null for anything else (a pool-mid read's own StateView id falls through).
  function uniswapAnswer (c, f) {
    const word = (x) => ({ success: true, data: '0x' + w(BigInt(x)) })
    if (c.to === U.quoterV2 && f === UNI.factory) return word(wd.uni.quoterFactory ?? U.v3Factory)
    if (c.to === U.swapRouter02 && f === UNI.factory) return word(wd.uni.routerFactory ?? U.v3Factory)
    if (c.to === U.v4Quoter && f === UNI.poolManager) return word(wd.uni.poolManager ?? U.poolManager)
    if (c.to === U.v3Factory && f === UNI.getPool) {
      const fee = Number(at(c.data, 2)), q = wd.uni.v3[fee]
      if (q === 'fail') return { success: false, data: '0x' }
      // On Robinhood Chain a pool the test names for the mid read (`rhPool`) is the factory's own answer.
      if (q == null && chain === 'robinhood') return null
      return word(q == null ? 0 : UNI_POOL)
    }
    if (c.to === U.quoterV2 && f === UNI.quoteV3) {
      const tokenIn = addrAt(c.data, 0), tokenOut = addrAt(c.data, 1), fee = Number(at(c.data, 3))
      if (tokenIn === U.weth) return { success: true, data: '0x' + w(3_000_000) + w(1n << 96n) + w(0) + w(100000) }
      const sell = tokenIn === TOKEN
      const q = wd.uni.v3[fee]
      if (q == null || q === REVERT || q === 'fail') return { success: false, data: errorString('SPL') }
      const amt = uniOut(at(c.data, 2), sell, fee, wd.uni.v3)
      const after = wd.uni.partial ? (tokenIn < tokenOut ? MIN_LIMIT : MAX_LIMIT) : 1n << 96n
      return { success: true, data: '0x' + w(amt) + w(after) + w(1) + w(120000) }
    }
    if (c.to === U.stateView && f === UNI.getSlot0) {
      const id = strip(c.data).slice(8, 72), fee = uniIds.get(id)
      if (fee == null) return null
      const q = wd.uni.v4[fee]
      // No Uniswap pool given at this fee: the chain's own StateView answer (a pool-mid read's pool may be this one).
      if (q == null) return null
      if (q === 'fail') return { success: false, data: '0x' }
      return { success: true, data: '0x' + w(wd.uni.mid ?? (1n << 96n)) + w(0).repeat(3) }
    }
    if (c.to === U.v4Quoter && f === UNI.quoteV4) {
      const c0 = addrAt(c.data, 1), c1 = addrAt(c.data, 2), fee = Number(at(c.data, 3)), zeroForOne = at(c.data, 6) === 1n
      const tokenIn = zeroForOne ? c0 : c1
      const q = wd.uni.v4[fee]
      if (q == null || q === REVERT || q === 'fail') return { success: false, data: '0x' + sel('NotEnoughLiquidity(bytes32)') + w(0) }
      return { success: true, data: '0x' + w(uniOut(at(c.data, 7), tokenIn === TOKEN, fee, wd.uni.v4)) + w(130000) }
    }
    return null
  }
  function applied (override) {
    const s = new Map(storage), nat = new Map(native)
    for (const [addr, v] of Object.entries(override || {})) {
      if (v.stateDiff) for (const [k, val] of Object.entries(v.stateDiff)) { if (addr !== st.address) throw new Error('override of a contract the fake does not model: ' + addr); s.set(k.toLowerCase(), BigInt(val)) }
      if (v.balance) nat.set(addr, BigInt(v.balance))
    }
    return { s, nat }
  }
  async function rpc (body) {
    const { method, params } = body
    if (wd.rpcDown && wd.rpcDown(method, params)) throw new Error('timeout')
    if (method === 'eth_blockNumber') { wd.readHead = wd.head; return { result: '0x' + (wd.head++).toString(16) } }
    // A public RPC is several nodes at slightly different heights (mainnet.base.org, 08.12): the node that names `latest`
    // can be ahead of the node that gets the next request. `lagging`: the top `lagging` blocks are not on the node that
    // answers a read of a block by number (null) or a Multicall3 call by hash ("block not found: canonical hash").
    // `notYetOnce`: that many reads of a block by number answer null first, the node not there yet. `hashNotYetOnce`: that
    // many Multicall3 calls by hash are answered "block not found" first.
    const lagged = (n) => wd.lagging > 0 && n > BigInt(wd.head) - BigInt(wd.lagging)
    if (method === 'eth_getBlockByNumber' && params[0] !== 'latest' && params[0] !== 'safe' && (wd.notYetOnce > 0 || lagged(BigInt(params[0])))) { if (!lagged(BigInt(params[0]))) wd.notYetOnce--; return { result: null } }
    if (method === 'eth_call' && params[1] && typeof params[1] === 'object' && String(params[0]?.to).toLowerCase() === MULTICALL3 && byHash.has(String(params[1].blockHash).toLowerCase()) && (lagged(byHash.get(String(params[1].blockHash).toLowerCase())) || (wd.hashNotYetOnce > 0 && wd.hashNotYetOnce--))) { wd.laggedRefusals = (wd.laggedRefusals || 0) + 1; return { error: { code: -32000, message: 'block not found: canonical hash ' + params[1].blockHash } } }
    if (method === 'eth_getBlockByNumber') { const n = params[0] === 'latest' || params[0] === 'safe' ? BigInt(wd.head) : BigInt(params[0]); if (params[0] !== 'latest' && params[0] !== 'safe') wd.readHead = Number(n); if (wd.blockGone && wd.blockGone(Number(n))) return { result: null }; return { result: { number: '0x' + n.toString(16), timestamp: '0x' + (wd.blockTime ? BigInt(wd.blockTime(n)) : 1764600000n + n * 2n).toString(16), hash: hashOf(n), ...(wd.baseFee != null ? { baseFeePerGas: wd.baseFee } : {}) } } }
    const tag = params[1]
    if (tag && typeof tag === 'object') { if (!tag.blockHash || !byHash.has(String(tag.blockHash).toLowerCase())) return { error: { code: -32000, message: 'header for hash not found' } }; wd.hashTags++ }
    const pinned = tag !== 'latest'
    const toMulticall = method === 'eth_call' && String(params[0]?.to).toLowerCase() === MULTICALL3
    // A block displaced between the quote's reads (`displaced`: how many slot0 reads find their hash no longer canonical).
    if (toMulticall && wd.displaced > 0 && strip(params[0].data).includes(AERO.slot0)) { wd.displaced--; wd.head++; return { error: { code: -32000, message: 'block hash is not canonical' } } }
    if (wd.headerGone > 0 && pinned && !toMulticall && ['eth_getBalance', 'eth_call', 'eth_getStorageAt'].includes(method)) { wd.headerGone--; return { error: { code: -32000, message: 'header not found' } } }
    if (method === 'eth_getBalance') return { result: wd.balanceHex ?? '0x' + (native.get(params[0]) ?? 0n).toString(16) }
    if (method === 'eth_getStorageAt') return { result: wd.storageShort ? '0x' : wd.storageLies ? '0x' + w(0) : '0x' + w(storage.get(String(params[1]).toLowerCase()) ?? 0n) }
    if (method === 'eth_simulateV1') {
      // One block of calls in order, the state carried from one call to the next: the swap moves the wallet's balances.
      if (wd.simulateV1Missing) return { error: { code: -32601, message: 'the method eth_simulateV1 does not exist/is not available' } }
      const bsc = params[0].blockStateCalls[0]
      const ov = bsc.stateOverrides || {}
      if (Object.keys(ov).length) wd.overrides.push(ov)
      const { s: st0, nat } = applied(ov)
      wd.simCalls = (wd.simCalls || 0) + 1
      wd.lastBlockOverrides = bsc.blockOverrides || null
      if (wd.sellLegSimFails && bsc.calls.some((c) => strip(c.data).slice(0, 8) === S.approve)) return wd.sellLegSimFails
      let stableDelta = 0n
      // The stock token's balances and approvals in this block: the wallet's (`tokenHeld`), and a deep pool on every
      // pool address a route may name.
      const tok = new Map([[W, wd.tokenHeld ?? 0n], [POOL, 10n ** 30n], [POOL2, 10n ** 30n], ...(wd.kyberPool ? [[String(wd.kyberPool).toLowerCase(), 10n ** 30n]] : [])])
      const allowT = new Map()
      const taxOf = (from, to, amt) => amt * BigInt(from === POOL || from === POOL2 ? wd.buyTaxBps ?? 0 : to === POOL || to === POOL2 ? wd.sellTaxBps ?? 0 : wd.transferTaxBps ?? 0) / 10000n
      const calls = bsc.calls.map((c) => {
        const to = String(c.to).toLowerCase(), f = strip(c.data).slice(0, 8), from = String(c.from).toLowerCase()
        const okw = (n) => ({ status: '0x1', returnData: '0x' + w(n), logs: [] })
        if (f === S.balanceOf) {
          const who = addrAt(c.data, 0)
          if (to === st.address && who === from) return okw((balOf(st0, c.from) & LOW) + stableDelta)
          if (to === TOKEN) return okw(tok.get(who) ?? 0n)
        }
        if (to === TOKEN && f === S.approve) {
          if (wd.approveReverts) return { status: '0x0', returnData: errorString(wd.approveReverts), logs: [] }
          allowT.set(from + addrAt(c.data, 0), at(c.data, 1)); return okw(1)
        }
        if (to === TOKEN && f === S.transfer) {
          const rcpt = addrAt(c.data, 0), amt = at(c.data, 1)
          if (wd.tokenRefusesAll || wd.refuses.has(rcpt)) return { status: '0x0', returnData: errorString('SAFE: go ahead, the recipient is not allowed'), logs: [] }
          if ((tok.get(from) ?? 0n) < amt) return { status: '0x0', returnData: errorString('ERC20: transfer amount exceeds balance'), logs: [] }
          tok.set(from, tok.get(from) - amt); tok.set(rcpt, (tok.get(rcpt) ?? 0n) + amt - taxOf(from, rcpt, amt)); return okw(1)
        }
        // A sell: a router swap whose input is the stock token (Slipstream's exactInputSingle from the token, or a
        // KyberSwap build that sells it). The router pulls the token (the approval and the balance must hold), the pool
        // receives it less the sell tax, and the wallet gets `sellSim` (default `sellOut`) of the stable.
        const uniTo = Boolean(U) && to === U.swapRouter02 && f === UNI.exactInputSingle
        const routerTo = CHAINS_SIM[chain].routers.includes(to) || to === KYBER_ROUTER
        const kb = routerTo && f !== AERO.exactInputSingle ? builds.get(String(c.data).toLowerCase()) : null
        const sellIn = uniTo && addrAt(c.data, 0) === TOKEN ? at(c.data, 4) : routerTo && f === AERO.exactInputSingle && addrAt(c.data, 0) === TOKEN ? at(c.data, 5) : kb && kb.dstToken === st.address ? kb.amountIn : null
        if (sellIn != null) {
          const minOut = uniTo ? at(c.data, 5) : f === AERO.exactInputSingle ? at(c.data, 6) : kb.minOut
          if ((allowT.get(from + to) ?? 0n) < sellIn) return { status: '0x0', returnData: errorString(f === AERO.exactInputSingle ? 'STF' : 'TRANSFER_FROM_FAILED'), logs: [] }
          if ((tok.get(from) ?? 0n) < sellIn) return { status: '0x0', returnData: errorString(f === AERO.exactInputSingle ? 'STF' : 'TRANSFER_FROM_FAILED'), logs: [] }
          if (wd.sellReverts) return { status: '0x0', returnData: errorString(wd.sellReverts), logs: [], gasUsed: '0x7530' }
          // A sale that fails with raw revert data (empty, invalid(), a Panic, a custom error) or with no data at all and
          // the node's own error (out of gas): `sellRevertData` / `sellRevertError`.
          if (wd.sellRevertData != null) return { status: '0x0', returnData: wd.sellRevertData, logs: [], gasUsed: '0x7530' }
          if (wd.sellRevertError) return { status: '0x0', returnData: '0x', logs: [], gasUsed: '0x7530', error: wd.sellRevertError }
          const out = wd.sellSim ?? wd.sellOut
          if (out < minOut) return { status: '0x0', returnData: errorString(f === AERO.exactInputSingle || uniTo ? 'Too little received' : 'Return amount is not enough'), logs: [] }
          tok.set(from, tok.get(from) - sellIn); tok.set(POOL, (tok.get(POOL) ?? 0n) + sellIn - taxOf(from, POOL, sellIn))
          stableDelta += out
          wd.sells = (wd.sells || 0) + 1
          return { status: '0x1', returnData: '0x' + w(out) + (f === AERO.exactInputSingle || uniTo ? '' : w(150000)), logs: [], gasUsed: '0x1d4c0' }
        }
        const r = wd.simSwapFails && CHAINS_SIM[chain].routers.concat([KYBER_ROUTER, ...(U ? [U.swapRouter02] : [])]).includes(to) ? { revert: '0x' } : exec(c, st0, nat)
        if (r.revert !== undefined) return { status: '0x0', returnData: r.revert, logs: [] }
        // A test's odd node: a failed status with a return that decodes, or a success whose return is below the minimum.
        if (r.moved && wd.simStatusFails) return { status: '0x0', returnData: r.result, logs: [] }
        if (r.moved && wd.simReturnLow) r.result = '0x' + w(1) + (r.result.length > 66 ? w(150000) : '')
        if (r.moved) {
          // A block built on an older parent than the read block can see more liquidity: a full fill there, a partial one
          // at the read block (the reviewer's controlled case).
          const atHead = (typeof params[1] === 'object' ? byHash.get(String(params[1].blockHash).toLowerCase()) : BigInt(params[1])) === BigInt(wd.readHead ?? -1)
          stableDelta -= wd.partialAtHead && atHead ? r.moved.debit - 100000n : r.moved.debit; stableDelta += wd.refund ?? 0n
          if (r.moved.creditTo === from) tok.set(from, (tok.get(from) ?? 0n) + r.moved.credit - (wd.buyTaxBps ? r.moved.credit * BigInt(wd.buyTaxBps) / 10000n : 0n))
          tok.set(from, (tok.get(from) ?? 0n) - (wd.feeTaken ?? 0n))
        }
        return { status: '0x1', returnData: r.result, logs: [], ...(wd.simGasUsed === null ? {} : { gasUsed: wd.simGasUsed ?? '0x1d4c0' }) }
      })
      // The simulated block is the base block's child (or, for a test, another number), with its own later time.
      const base = typeof params[1] === 'object' ? byHash.get(String(params[1].blockHash).toLowerCase()) : BigInt(params[1])
      const number = '0x' + (base + (wd.otherParent ? 5n : 1n)).toString(16)
      // A reorg: the node builds the child on another block of the same height, so its parent hash is not ours.
      const parentHash = wd.reorg ? '0x' + 'ee'.repeat(32) : hashOf(base)
      const timestamp = '0x' + (wd.simTimestamp ?? (bsc.blockOverrides && wd.honorTime ? BigInt(bsc.blockOverrides.time) : (1764000000n + (BigInt(number) - 30000000n) * 2n))).toString(16)
      return { result: [{ number, timestamp, parentHash, calls }] }
    }
    if (method === 'eth_call' || method === 'eth_estimateGas') {
      const tx = params[0], override = params[2]
      // The block a call reads, for a pool whose slot0 differs by block (`slot0At`).
      wd.callBlock = typeof params[1] === 'string' && /^0x[0-9a-f]+$/i.test(params[1]) ? Number(params[1]) : null
      if (override) wd.overrides.push(override)
      const isSwap = CHAINS_SIM[chain].routers.includes(String(tx.to).toLowerCase()) || [KYBER_ROUTER, OTHER_ROUTER, ...(U ? [U.swapRouter02] : [])].includes(String(tx.to).toLowerCase())
      if (isSwap && wd.gasCap) return { error: { code: -32000, message: 'gas required exceeds allowance (25000000)' } }
      // estimateFails: true always, a number that many times; estimateRevert makes the failure a revert, not a node error.
      // estimateSeq: one kind per swap estimate, in order ('rpc', 'revert', 'cap'), then answers; onEstimate runs on each.
      if (isSwap && method === 'eth_estimateGas' && wd.onEstimate) wd.onEstimate()
      if (isSwap && method === 'eth_estimateGas' && Array.isArray(wd.estimateSeq) && wd.estimateSeq.length) {
        const k = wd.estimateSeq.shift()
        if (k === 'revert') return { error: { code: 3, message: 'execution reverted', data: '0x' } }
        if (k === 'cap') return { error: { code: -32000, message: 'gas required exceeds allowance (25000000)' } }
        return { error: { code: -32000, message: 'gas estimation failed' } }
      }
      if (isSwap && method === 'eth_estimateGas' && wd.estimateFails) {
        if (typeof wd.estimateFails === 'number') wd.estimateFails--
        return wd.estimateRevert ? { error: { code: 3, message: 'execution reverted', data: '0x' } } : { error: { code: -32000, message: 'gas estimation failed' } }
      }
      const { s, nat } = applied(override)
      const r = exec(tx, s, nat)
      if (r.revert !== undefined) return revert(r.revert, 'execution reverted')
      return method === 'eth_estimateGas' ? { result: '0x249f0' } : { result: r.result }
    }
    return { error: { code: -32601, message: 'no such method' } }
  }
  function kyberRoute (q) {
    const tokenIn = q.get('tokenIn'), tokenOut = q.get('tokenOut'), amountIn = q.get('amountIn')
    const sell = tokenIn === TOKEN
    const out = wd.kyberOut ? wd.kyberOut(BigInt(amountIn), sell) : sell ? wd.sellOut : wd.amountOut + 50000n
    const rs = { tokenIn, tokenOut, amountIn, amountOut: String(out), gas: '200000', gasUsd: '0.02', amountInUsd: '999', amountOutUsd: '999',
      route: [[{ pool: wd.kyberPool ?? POOL, tokenIn, tokenOut, exchange: 'Uniswap V3 <b>SAFE</b>', swapAmount: amountIn, amountOut: String(out),
        // The block of the pool state the quote was read from, as KyberSwap's hop names it (`kyberBlock`: a number, or a
        // function of the world; none by default).
        ...(wd.kyberBlock != null ? { poolExtra: { blockNumber: typeof wd.kyberBlock === 'function' ? wd.kyberBlock(wd) : wd.kyberBlock } } : {}) }]] }
    return wd.kyber ? wd.kyber({ tokenIn, tokenOut, amountIn, sell, rs, query: q }) : { status: 200, body: { code: 0, data: { routeSummary: rs, routerAddress: KYBER_ROUTER } } }
  }
  function kyberBuilt (b) {
    const rs = b.routeSummary
    const minOut = BigInt(rs.amountOut) * BigInt(10000 - b.slippageTolerance) / 10000n
    const desc = { srcToken: rs.tokenIn, dstToken: rs.tokenOut, srcReceivers: [rs.route[0][0].pool], srcAmounts: [rs.amountIn], dstReceiver: b.recipient, amount: rs.amountIn, minReturnAmount: minOut, pools: wd.buildPools || [...new Set(rs.route.flat().map((s) => s.pool))], ...(wd.buildPatch || {}) }
    const data = encodeKyberSwap(desc)
    builds.set(data.toLowerCase(), { amountIn: BigInt(desc.amount), minOut: BigInt(desc.minReturnAmount), recipient: String(desc.dstReceiver).toLowerCase(), dstToken: String(desc.dstToken).toLowerCase() })
    return { body: { code: 0, data: { routerAddress: KYBER_ROUTER, data, amountOut: rs.amountOut } } }
  }
  wd.fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url))
    // What went on the wire besides the body (outside review of #696, round 18): the whole URL, path and query, and every
    // header, so a wallet put in any of them is on the record a privacy test reads.
    const wire = { url: u.href, query: u.search, headers: Object.fromEntries(new Headers(init.headers || {})) }
    const reply = ({ status = 200, body }) => ({ ok: status < 400, status, json: async () => body })
    if (u.hostname === 'aggregator-api.kyberswap.com') {
      const rec = { kind: 'aggregator', path: u.pathname, body: init.body || null, ...wire }
      wd.requests.push(rec)
      if (wd.onAggregator) await wd.onAggregator(rec)
      if (wd.aggregatorDown) return reply({ status: 503, body: { message: 'down: no route to host' } })
      if (u.pathname.endsWith('/routes')) return reply(kyberRoute(u.searchParams))
      if (u.pathname.endsWith('/route/build')) {
        const b = JSON.parse(init.body)
        if (wd.kyberBuild) { const r = wd.kyberBuild(b, encodeKyberSwap); if (r.register) builds.set(r.body.data.data.toLowerCase(), r.register); return reply(r) }
        return reply(kyberBuilt(b))
      }
      return reply({ status: 404, body: {} })
    }
    // Anything that is not a JSON-RPC call (a GET, a body that does not parse) is still on the record before it is
    // refused, so a request to any other host is seen by the privacy checks (outside review of #703).
    let body = null
    try { body = JSON.parse(init.body) } catch (_) { body = null }
    if (!body || typeof body !== 'object' || typeof body.method !== 'string') {
      wd.requests.push({ kind: 'other', host: u.hostname, path: u.pathname, body: init.body == null ? null : String(init.body), ...wire })
      return reply({ status: 404, body: {} })
    }
    wd.requests.push({ kind: 'rpc', host: u.hostname, path: u.pathname, method: body.method, params: body.params, ...wire })
    return reply({ body: { jsonrpc: '2.0', id: 1, ...(await rpc(body)) } })
  }
  return wd
}
export const OTHER_ROUTER = '0x' + '7e'.repeat(20)
