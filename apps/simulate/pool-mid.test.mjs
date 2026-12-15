// apps/simulate/pool-mid.test.mjs: the two reads of Robinhood Chain beside KyberSwap's quote (outside audit, 07.12),
// against the fake chain of apps/simulate/fake-world.mjs. The mid of the route's one pool is read only at the quote's
// own block, only within MAX_QUOTE_LAG_BLOCKS of our head and never past it, and only for a pool one of the chain's own
// known factories names for this pair at that block; any doubt is no mid. paused() is read, never assumed: true and
// false are the chain's words, anything else is null.
//
// Run: node apps/simulate/pool-mid.test.mjs
import { singlePoolMid, tokenPause, midAtQuote, quoteBlockOf, onePoolOf, MAX_QUOTE_LAG_BLOCKS, PAUSED_SELECTOR } from './pool-mid.mjs'
import { v4PoolId, V4_POOL_MANAGERS } from './quote-kyberswap.mjs'
import { world, T, POOL, POOL2, strip } from './fake-world.mjs'
import { ONCHAIN, PIN_BEHIND } from '../../scripts/stocks/onchain-pools.mjs'
import { STABLES } from './sim-evm.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const URL_ = 'https://rpc.example'
const USDG = STABLES.robinhood.address
const [UNI, , AERO] = ONCHAIN.robinhood.factories
const NAMED = { factory: UNI.address, param: 3000, pool: POOL }
const SQRT = (1n << 96n) * 3n
const rh = (o = {}) => world('robinhood', { rhPool: NAMED, slot0: SQRT, ...o })
const head = (wd) => ({ number: wd.head - PIN_BEHIND })
const mid = (wd, o = {}) => singlePoolMid({ fetchImpl: wd.fetchImpl, url: URL_, chain: 'robinhood', pool: POOL, tokenIn: USDG, tokenOut: T, block: wd.head - 10, head: head(wd), ...o })
const calls = (wd, sel) => wd.requests.filter((q) => q.kind === 'rpc' && q.method === 'eth_call' && strip(q.params[0].data).includes(sel))

console.log('the mid of the one pool, at the quote\'s block')
{
  const wd = rh()
  const m = await mid(wd)
  check('a pool a known factory names, its slot0 a price: the mid, its block, the pool and the factory', m && m.sqrtPriceX96 === SQRT.toString() && m.block_number === wd.head - 10 && m.pool === POOL && m.kind === 'v3' && m.by === UNI.address, JSON.stringify(m))
  check('the input is token0 when its address is the lower one: zeroForOne said as it is', m.zeroForOne === (USDG.toLowerCase() < T.toLowerCase()))
  const q = calls(wd, '3850c7bd')
  check('read at the quote\'s own block, never the head', q.length === 1 && q[0].params[1] === '0x' + (wd.head - 10).toString(16), JSON.stringify(q.map((x) => x.params[1])))
  const back = await mid(rh(), { tokenIn: T, tokenOut: USDG })
  check('the other way round: zeroForOne flips', back && back.zeroForOne === !m.zeroForOne)
  const spaced = await mid(rh({ rhPool: { factory: AERO.address, param: 200, pool: POOL } }))
  check('a pool a tick-spacing factory names is read too', spaced && spaced.by === AERO.address)
  const neg = await mid(rh({ rhPool: { factory: AERO.address, param: -1, pool: POOL } }))
  check('...but only for a spacing that factory is asked with', neg === null)
}

console.log('any doubt is no mid')
{
  check('no known factory names the pool for this pair: null', await mid(rh({ rhPool: null })) === null)
  check('a known factory names another pool: null', await mid(rh({ rhPool: { ...NAMED, pool: POOL2 } })) === null)
  check('the factories cannot be read: null', await mid(rh({ rhPool: 'fail' })) === null)
  check('slot0 fails: null', await mid(rh({ slot0: null })) === null)
  check('slot0 outside the price range (zero): null', await mid(rh({ slot0: 0n })) === null)
  const wd = rh()
  const top = wd.head - PIN_BEHIND + PIN_BEHIND
  check('the quote\'s block at our head: read', await mid(wd, { block: top }) !== null)
  check('a block past our head (a quote "from the future"): null', await mid(rh(), { block: rh().head + 1 }) === null)
  check(`a block ${MAX_QUOTE_LAG_BLOCKS} behind the head: read`, await mid(rh(), { block: rh().head - MAX_QUOTE_LAG_BLOCKS }) !== null)
  const oldBlock = (wd) => wd.head - MAX_QUOTE_LAG_BLOCKS - 1
  const moved = rh({ slot0At: (n) => (n === rh().head - MAX_QUOTE_LAG_BLOCKS - 1 ? SQRT : SQRT * 2n) })
  check(`one block older than that, the pool moved since: null (an old block would pick its own mid)`, await mid(moved, { block: oldBlock(moved) }) === null)
  const still = rh()
  const st = await mid(still, { block: oldBlock(still) })
  check('...the pool not moved since (the same slot0 at our head): read, and said so', st !== null && st.unmoved_to_head === true && calls(still, '3850c7bd').length === 2, JSON.stringify(st))
  check('...the head\'s slot0 failing: null', await mid(rh({ slot0At: (n) => (n === rh().head - 2 ? null : SQRT) }), { block: oldBlock(rh()) }) === null)
  const recent = rh()
  check('a recent block is read once, not checked against the head', (await mid(recent)).unmoved_to_head === false && calls(recent, '3850c7bd').length === 1)
  check('no block, or not an integer: null', await mid(rh(), { block: null }) === null && await mid(rh(), { block: 1.5 }) === null)
  check('no head of ours: null', await mid(rh(), { head: null }) === null)
  check('a pool that is not an address (a v4 pool id): null', await mid(rh(), { pool: '0x' + 'ab'.repeat(32) }) === null)
  check('the same token both ways: null', await mid(rh(), { tokenOut: USDG }) === null)
  check('a chain with no known factories: null', await mid(rh(), { chain: 'solana' }) === null)
  const down = rh({ rpcDown: () => true })
  check('a node that is down: null, never a throw', await mid(down) === null)
}

console.log('a Uniswap v4 pool: its key held to its id, no hooks, slot0 through the StateView')
{
  const ZERO = '0x' + '0'.repeat(40), HOOK = '0x' + '4a'.repeat(20), PM = V4_POOL_MANAGERS.robinhood
  const a = USDG.toLowerCase(), b = T.toLowerCase()
  const [c0, c1] = [a, b].sort()
  const idOf = (o = {}) => v4PoolId({ currency0: c0, currency1: c1, fee: 3000, tickSpacing: 60, hooks: ZERO, ...o })
  const hopOf = (o = {}, px = {}) => ({ pool: idOf(px.hookAddress ? { hooks: px.hookAddress } : {}), tokenIn: a, tokenOut: b, exchange: 'uniswap-v4', ...o, poolExtra: { tokenIn: a, tokenOut: b, fee: 3000, tickSpacing: 60, hookAddress: ZERO, manager: PM, blockNumber: 1, ...px } })
  const v4 = (wd, hop) => singlePoolMid({ fetchImpl: wd.fetchImpl, url: URL_, chain: 'robinhood', pool: hop.pool, hop, tokenIn: USDG, tokenOut: T, block: wd.head - 10, head: head(wd) })
  const wd = rh()
  const m = await v4(wd, hopOf())
  check('a hookless v4 pool whose key hashes to its id: its slot0 through the StateView, at the quote\'s block', m && m.kind === 'v4' && m.by === PM && m.sqrtPriceX96 === SQRT.toString() && calls(wd, 'c815641c').length === 1 && calls(wd, 'c815641c')[0].params[1] === '0x' + (wd.head - 10).toString(16), JSON.stringify(m))
  check('...no factory is asked for a v4 pool', calls(wd, '1698ee82').length === 0 && calls(wd, '28af8d0b').length === 0)
  const hooked = hopOf({}, { hookAddress: HOOK })
  check('the hooked pool\'s own key holds (so the hooks alone refuse it)', hooked.pool === idOf({ hooks: HOOK }))
  check('a v4 pool with hooks: null (a hook can price a swap away from slot0)', await v4(rh(), hooked) === null)
  check('a key that does not hash to the id: null', await v4(rh(), { ...hopOf(), poolExtra: { ...hopOf().poolExtra, fee: 500 } }) === null)
  check('a key on another PoolManager: null', await v4(rh(), hopOf({}, { manager: '0x' + '77'.repeat(20) })) === null)
  // A pool of another pair, consistent in itself: its key hashes to its id on the chain's PoolManager.
  const o = '0x' + '6b'.repeat(20)
  const [o0, o1] = [a, o].sort()
  const otherPair = { pool: v4PoolId({ currency0: o0, currency1: o1, fee: 3000, tickSpacing: 60, hooks: ZERO }), tokenIn: a, tokenOut: o, exchange: 'uniswap-v4', poolExtra: { tokenIn: a, tokenOut: o, fee: 3000, tickSpacing: 60, hookAddress: ZERO, manager: PM, blockNumber: 1 } }
  check('a v4 pool of another pair, its key holding: null (not this pair\'s pool)', await v4(rh(), otherPair) === null)
  check('no hop to take the key from: null', await singlePoolMid({ fetchImpl: wd.fetchImpl, url: URL_, chain: 'robinhood', pool: idOf(), tokenIn: USDG, tokenOut: T, block: wd.head - 10, head: head(wd) }) === null)
  check('a hop naming another pool than the one asked: null', await singlePoolMid({ fetchImpl: wd.fetchImpl, url: URL_, chain: 'robinhood', pool: '0x' + 'ee'.repeat(32), hop: hopOf(), tokenIn: USDG, tokenOut: T, block: wd.head - 10, head: head(wd) }) === null)
  check('the StateView\'s slot0 failing: null', await v4(rh({ slot0: null }), hopOf()) === null)
  const wq = rh({ head: 5000 })
  const qv4 = { result: 'ok', routeSummary: { route: [[hopOf({}, { blockNumber: 4990 })]] } }
  const viaQuote = await midAtQuote({ fetchImpl: wq.fetchImpl, url: URL_, chain: 'robinhood', quote: qv4, tokenIn: USDG, tokenOut: T })
  check('midAtQuote: a route through one v4 pool is read', viaQuote && viaQuote.kind === 'v4' && viaQuote.block_number === 4990)
  const split = (px2) => ({ route: [[hopOf()], [{ ...hopOf(), poolExtra: { ...hopOf().poolExtra, ...px2 } }]] })
  check('two paths through one v4 id, both sending the same key: one pool', onePoolOf(split({}))?.pool === idOf())
  check('...the second path sending another key (hooks) for the same id: no single pool', onePoolOf(split({ hookAddress: HOOK })) === null && onePoolOf(split({ fee: 500 })) === null)
}

console.log('the quote\'s block, as its hop names it')
{
  const q = (hops) => ({ result: 'ok', singlePool: POOL, routeSummary: { route: [hops] } })
  check('one hop with poolExtra.blockNumber: that block', quoteBlockOf(q([{ pool: POOL, poolExtra: { blockNumber: 42 } }])) === 42)
  check('no poolExtra: null', quoteBlockOf(q([{ pool: POOL }])) === null)
  check('hops naming two blocks: null', quoteBlockOf({ routeSummary: { route: [[{ poolExtra: { blockNumber: 1 } }], [{ poolExtra: { blockNumber: 2 } }]] } }) === null)
  check('a block that is a string, zero or fractional: null', [{ blockNumber: '42' }, { blockNumber: 0 }, { blockNumber: 4.2 }].every((px) => quoteBlockOf(q([{ pool: POOL, poolExtra: px }])) === null))
  const wd = rh({ head: 5000 })
  const ok = await midAtQuote({ fetchImpl: wd.fetchImpl, url: URL_, chain: 'robinhood', quote: q([{ pool: POOL, poolExtra: { blockNumber: 4990 } }]), tokenIn: USDG, tokenOut: T })
  check('midAtQuote: the quote\'s pool at its block, against a head pinned now', ok && ok.block_number === 4990 && ok.pool === POOL)
  const across = { result: 'ok', routeSummary: { route: [[{ pool: POOL, poolExtra: { blockNumber: 4990 } }], [{ pool: POOL2, poolExtra: { blockNumber: 4990 } }]] } }
  check('midAtQuote: a route across two pools, no read at all', await midAtQuote({ fetchImpl: wd.fetchImpl, url: URL_, chain: 'robinhood', quote: across, tokenIn: USDG, tokenOut: T }) === null)
  const twoHops = { result: 'ok', routeSummary: { route: [[{ pool: POOL, poolExtra: { blockNumber: 4990 } }, { pool: POOL, poolExtra: { blockNumber: 4990 } }]] } }
  check('onePoolOf: a path of two hops is no single pool, even through one pool', onePoolOf(twoHops.routeSummary) === null && onePoolOf(across.routeSummary) === null && onePoolOf({ route: [] }) === null)
  check('onePoolOf: a market maker\'s quote (a pool name that is neither an address nor a v4 id) is no pool', onePoolOf({ route: [[{ pool: 'pmm_' + 'ab'.repeat(44) }]] }) === null)
  check('midAtQuote: a quote that is not ok, no read', await midAtQuote({ fetchImpl: wd.fetchImpl, url: URL_, chain: 'robinhood', quote: { result: 'unknown' }, tokenIn: USDG, tokenOut: T }) === null)
}

console.log('the token\'s own paused()')
{
  const read = async (o) => { const wd = rh(o); return { wd, r: await tokenPause({ fetchImpl: wd.fetchImpl, url: URL_, token: T, now: () => Date.parse('2026-12-07T10:00:00Z') }) } }
  const f = await read({ tokenPaused: false })
  check('false: not paused, the block and the time it was read', f.r.paused === false && f.r.reason === null && f.r.block === f.wd.head - PIN_BEHIND && f.r.checked_at === '2026-12-07T10:00:00.000Z' && f.r.source === 'paused()')
  check('...read at a pinned block, not latest', calls(f.wd, PAUSED_SELECTOR).every((q) => q.params[1] === '0x' + f.r.block.toString(16)))
  // The pinned head's own time (15.12): check_before_buy holds Robinhood Chain's prices to its age.
  check('...and the pinned block\'s own time, block_time, in seconds', f.r.block_time === 1764600000 + f.r.block * 2, String(f.r.block_time))
  const timed = await read({ tokenPaused: false, blockTime: () => 1765000000n })
  check('...the time is the node\'s, not the clock\'s', timed.r.block_time === 1765000000)
  const revT = await read({})
  check('...an unreadable paused() still says the head\'s time', revT.r.paused === null && revT.r.block_time === 1764600000 + revT.r.block * 2)
  const t = await read({ tokenPaused: true })
  check('true: paused', t.r.paused === true && t.r.reason === null)
  const rev = await read({})
  check('a revert (no paused() on the contract): null, unreadable, never "not paused"', rev.r.paused === null && rev.r.reason === 'unreadable')
  const two = await read({ tokenPaused: 2 })
  check('a word that is not 0 or 1: null, unreadable', two.r.paused === null && two.r.reason === 'unreadable')
  const long = await read({ tokenPaused: '0x' + '0'.repeat(127) + '1' })
  check('two words where one is due: null, unreadable, never read as its first word', long.r.paused === null && long.r.reason === 'unreadable')
  const down = await read({ rpcDown: () => true })
  check('a node that is down: null, rpc_unavailable, never a throw', down.r.paused === null && down.r.reason === 'rpc_unavailable' && down.r.block_time === null)
  const bad = await tokenPause({ fetchImpl: rh().fetchImpl, url: URL_, token: 'TSLA' })
  check('not an address: null, no read', bad.paused === null)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
