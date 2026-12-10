// apps/stocks-simulate-uniswap.test.mjs: Uniswap's on-chain quote as simulate_buy's third source (owner, 10.12), against
// the fake chain of apps/simulate/fake-world.mjs. The adapter (apps/simulate/quote-uniswap.mjs) reads QuoterV2 and the
// V4Quoter at one block pinned by hash, checks their pairing in the same batch, skips a revert or a partial fill, and
// takes the best single pool over v3 and hookless v4. The orchestration (apps/stocks-simulate.mjs) reads it beside
// Aerodrome and KyberSwap on Base and beside KyberSwap on Robinhood Chain: when one source fails the others answer, the
// answer names the source and its block, a v3 line is dry-run through SwapRouter02 at its quote's block, a v4 line is
// never dry-run into a pass, and a failed line never turns a no_route or a no_fit into check_before_buy's fact.
//
// Run: node apps/stocks-simulate-uniswap.test.mjs
import { createSimulator } from './stocks-simulate.mjs'
import { parseInput, selectPrimary, selectOnly, bestExit } from '../evm/core/stocks/simulate.mjs'
import { world, T, W, REVERT, UNI_POOL } from './simulate/fake-world.mjs'
import { uniswapQuote, UNISWAP, SELECTORS as UNI, encodeQuoteV4, encodeExactInputSingle, v4KeyOf, v4PoolId, V4_KEYS, v3FeesOf } from './simulate/quote-uniswap.mjs'
import { STABLES } from './simulate/sim-evm.mjs'
import { MULTICALL3 } from '../scripts/stocks/onchain-pools.mjs'
import { assemble as checkAssemble, parseInput as checkParse } from '../evm/core/stocks/check-before-buy.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const NOW0 = Date.parse('2026-12-01T15:00:00Z')
const started = Date.now()
const now = () => NOW0 + (Date.now() - started)
function siteData (chain) {
  return {
    snapshot: () => ({ at: 1 }),
    find: () => ({ match: 'exact', matches: [] }),
    verify: () => ({ status: 'ok', body: { listed: true, chain, address: T, issuer: chain === 'base' ? 'coinbase' : 'robinhood', symbol: 'TSLAc', impostor: null, passport: 'p' } }),
    listProof: () => ({ registry_hash: 'sha256:' + 'ab'.repeat(32) }),
    passport: async () => ({ status: 200, body: { issuer: { symbol: 'TSLAc', minted: true, paused: [] }, reference: { kind: 'nav', price_usd: 100, updated_at: '2026-12-01T14:59:20Z', age_s: 40, halted: false }, latest: null, notes: [], market_now: { session: 'regular' } } }),
  }
}
const ONE_NODE = { STP_RPC_BASE_FALLBACK: 'off', STP_RPC_ROBINHOOD_FALLBACK: 'off' }
async function run (wd, o = {}, env = ONE_NODE) {
  const s = createSimulator({ data: siteData(wd.chain), fetchImpl: wd.fetchImpl, env, now, log: () => {} })
  const r = await s.run(parseInput({ chain: wd.chain, token: T, usd: 25, ...o }).input, { client: 'c1' })
  return r
}
const decide = (chain, b, wallet = null) => checkAssemble({ input: checkParse({ chain, token: T, usd: 25, ...(wallet ? { wallet } : {}) }).input, sim: b, passport: null, current: null, now: now(), links: {} })
const ruleOf = (c, name) => (c.rules || []).find((x) => x.rule === name) || null
const rpcCalls = (wd) => wd.requests.filter((q) => q.kind === 'rpc')
const uniBatches = (wd) => rpcCalls(wd).filter((q) => q.method === 'eth_call' && q.params[0].to === MULTICALL3 && String(q.params[0].data).includes(UNI.quoteV3))
const quoteOf = (wd, o = {}) => uniswapQuote({ fetchImpl: wd.fetchImpl, rpcUrl: 'http://node.test', chain: wd.chain, tokenIn: STABLES[wd.chain].address, tokenOut: T, amountIn: 25_000_000n, now, notYetPauseMs: 1, ...o })

console.log('the contracts: pinned, cited, and the fee tiers the recorder asks')
{
  check('both chains have every contract, as lowercase addresses', ['base', 'robinhood'].every((c) => ['v3Factory', 'quoterV2', 'swapRouter02', 'poolManager', 'v4Quoter', 'stateView', 'permit2', 'weth', 'stable'].every((k) => /^0x[0-9a-f]{40}$/.test(UNISWAP[c][k]))))
  check('...each chain\'s stable is the dry run\'s stable', UNISWAP.base.stable === STABLES.base.address && UNISWAP.robinhood.stable === STABLES.robinhood.address)
  check('the v3 fee tiers are the recorder\'s for the Uniswap factory', JSON.stringify(v3FeesOf('base')) === '[100,500,3000,10000]' && JSON.stringify(v3FeesOf('robinhood')) === '[100,500,3000,10000]')
  const key = v4KeyOf(T, STABLES.base.address, V4_KEYS[1])
  check('a v4 key orders its currencies and has no hooks', key.currency0 < key.currency1 && /^0x0{40}$/.test(key.hooks) && key.fee === 500 && key.tickSpacing === 10)
  check('a v4 pool id is a 32-byte hash, the same for either order of the pair', /^0x[0-9a-f]{64}$/.test(v4PoolId(key)) && v4PoolId(key) === v4PoolId(v4KeyOf(STABLES.base.address, T, V4_KEYS[1])))
  const enc = encodeQuoteV4({ key, zeroForOne: true, amountIn: 25_000_000n })
  check('the V4Quoter call: one offset word, the struct, hookData empty at the struct\'s 8th word', enc.length === 2 + 8 + 64 * 10 && enc.slice(10, 74) === '0'.repeat(62) + '20' && BigInt('0x' + enc.slice(10 + 64 * 8, 10 + 64 * 9)) === 256n && BigInt('0x' + enc.slice(10 + 64 * 9)) === 0n)
  check('...an amount past uint128 is no v4 call', encodeQuoteV4({ key, zeroForOne: true, amountIn: 1n << 128n }) === null)
  const sw = encodeExactInputSingle({ tokenIn: STABLES.base.address, tokenOut: T, fee: 500, recipient: W, amountIn: 7n, amountOutMinimum: 5n })
  check('SwapRouter02\'s exactInputSingle: seven static words, no deadline', sw.length === 2 + 8 + 64 * 7 && sw.slice(2, 10) === UNI.exactInputSingle && BigInt('0x' + sw.slice(10 + 64 * 4, 10 + 64 * 5)) === 7n && BigInt('0x' + sw.slice(10 + 64 * 5, 10 + 64 * 6)) === 5n)
}

console.log('the adapter: one block by hash, the pairing in the same batch, a revert is a skip')
{
  const wd = world('base', { uni: { v3: { 500: 24_000_000n, 3000: 24_500_000n } } })
  const q = await quoteOf(wd)
  check('the best v3 pool is the quote, with its fee tier and pool', q.result === 'ok' && q.source === 'uniswap' && q.version === 'v3' && q.fee === 3000 && q.amountOut === '24500000' && q.pool === UNI_POOL, JSON.stringify(q))
  const calls = rpcCalls(wd).filter((x) => x.method === 'eth_call')
  check('every read of the quote is pinned to one block hash with requireCanonical', calls.length >= 2 && calls.every((x) => x.params[1] && x.params[1].requireCanonical === true && x.params[1].blockHash === q.block_hash), JSON.stringify(calls.map((x) => x.params[1])))
  check('the answer names the block by number and hash, the number under the head', Number.isSafeInteger(q.block_number) && /^0x[0-9a-f]{64}$/.test(q.block_hash) && q.block_number < wd.head)
  check('the pool\'s mid is read at the same hash, and the impact measured on it', q.mid && q.mid.block_hash === q.block_hash && Number.isFinite(q.poolImpact))
  check('SwapRouter02 answers the same factory: paired', q.routerPaired === true && q.deployment === UNISWAP.base)
  check('the route is one pool, one hop, named', q.route.kind === 'single_pool' && q.route.hops === 1 && q.route.pool === UNI_POOL && q.route.pools[0] === 'uniswap-v3-3000')
  check('the gas is the pool\'s own swap, priced at the header\'s base fee', q.gasBasis === 'pool_swap_only' && q.gasUnits > 0 && q.gasUsd > 0)

  const mm = await quoteOf(world('base', { uni: { v3: { 500: 24_000_000n }, quoterFactory: '0x' + '12'.repeat(20) } }))
  check('a QuoterV2 that names another factory: quoter_mismatch, never a quote', mm.result === 'unknown' && mm.reason === 'quoter_mismatch', JSON.stringify(mm))
  const pm = await quoteOf(world('base', { uni: { v4: { 500: 24_000_000n }, poolManager: '0x' + '12'.repeat(20) } }))
  check('a V4Quoter that names another PoolManager: quoter_mismatch', pm.result === 'unknown' && pm.reason === 'quoter_mismatch')
  const rp = await quoteOf(world('base', { uni: { v3: { 500: 24_000_000n }, routerFactory: '0x' + '12'.repeat(20) } }))
  check('a router that names another factory: the quote stands, routerPaired false', rp.result === 'ok' && rp.routerPaired === false)
  const none = await quoteOf(world('base'))
  check('no pool that can route the pair: no_route, a fact', none.result === 'no_route' && none.pools.quoted === none.pools.reverted && none.pools.unreadable === 0, JSON.stringify(none))
  const rev = await quoteOf(world('base', { uni: { v3: { 500: REVERT, 3000: REVERT }, v4: { 3000: REVERT } } }))
  check('every pool reverts: no_route, never a zero', rev.result === 'no_route' && rev.pools.reverted >= 3 && rev.pools.quoted === rev.pools.reverted, JSON.stringify(rev.pools))
  const part = await quoteOf(world('base', { uni: { v3: { 500: 24_000_000n }, partial: true } }))
  check('a v3 quote that ends at the price limit is skipped: not a quote for this size', part.result === 'no_route' && part.pools.partial === 1, JSON.stringify(part))
  const failPool = await quoteOf(world('base', { uni: { v3: { 500: 'fail' } } }))
  check('a getPool that failed: unknown (quote_empty), never no_route', failPool.result === 'unknown' && failPool.reason === 'quote_empty')
  const v4 = await quoteOf(world('base', { uni: { v3: { 500: 24_000_000n }, v4: { 3000: 24_700_000n } } }))
  check('the best over v3 and v4: a hookless v4 pool, named by its pool id, its mid from the same batch', v4.result === 'ok' && v4.version === 'v4' && v4.fee === 3000 && v4.tickSpacing === 60 && /^0x[0-9a-f]{64}$/.test(v4.poolId) && v4.route.pool_ids[0] === v4.poolId && v4.mid && v4.mid.block_hash === v4.block_hash, JSON.stringify(v4))
  const down = world('base', { uni: { v3: { 500: 24_000_000n } }, rpcDown: () => true })
  const d = await quoteOf(down)
  check('the node down: unknown, rpc_unavailable', d.result === 'unknown' && d.reason === 'rpc_unavailable')
  const reuse = world('base', { uni: { v3: { 500: 24_000_000n } } })
  const first = await quoteOf(reuse)
  const before = rpcCalls(reuse).length
  const again = await quoteOf(reuse, { tokenIn: T, tokenOut: STABLES.base.address, amountIn: 24_000_000n, withGasPrice: false, at: { number: first.block_number, hash: first.block_hash } })
  const after = rpcCalls(reuse).slice(before)
  check('a block the answer already pinned is read again: the sell-back at the buy\'s block, no header read', again.result === 'ok' && again.block_hash === first.block_hash && again.block_number === first.block_number && after.every((q) => q.method === 'eth_call' && q.params[1].blockHash === first.block_hash && q.params[1].requireCanonical === true), JSON.stringify(after.map((q) => q.method)))
  const gone = await quoteOf(world('base', { uni: { v3: { 500: 24_000_000n } } }), { at: { number: 5, hash: '0x' + '77'.repeat(32) } })
  check('...a pinned hash the node does not hold: read again from a fresh head, never answered from elsewhere', gone.result === 'ok' && gone.block_hash !== '0x' + '77'.repeat(32))
  const lag = world('base', { uni: { v3: { 500: 24_000_000n } }, hashNotYetOnce: 1 })
  check('a node that has not reached the pinned block yet is asked again at the same block', (await quoteOf(lag)).result === 'ok')
}

console.log('Robinhood Chain: Uniswap answers when the aggregator does not')
{
  const wd = world('robinhood', { aggregatorDown: true, uni: { v3: { 3000: 24_900_000n } } })
  const r = await run(wd, { wallet: W })
  const b = r.body
  check('the aggregator down: the answer is quoted from Uniswap, its block named', r.status === 200 && b.outcome === 'quoted' && b.quote.source === 'uniswap' && b.quote.block && Number.isSafeInteger(b.quote.block.number) && /^0x[0-9a-f]{64}$/.test(b.quote.block.hash), JSON.stringify([b.outcome, b.quote.source, b.quote.reason]))
  check('...KyberSwap is a line, unknown, with its reason', b.venues.kyberswap && b.venues.kyberswap.result === 'unknown' && b.venues.kyberswap.reason === 'aggregator_unavailable', JSON.stringify(b.venues.kyberswap))
  check('...the fitness of the line is said, its impact on its own pool\'s mid', b.quote.fit === true && b.quote.impact_basis === 'own_pool_mid')
  check('...the sell-back is Uniswap\'s, for the quote\'s tokens', b.sell_back.result === 'ok' && b.sell_back.source === 'uniswap' && b.sell_back.tokens_of === 'uniswap')
  check('...the dry run goes to SwapRouter02 and would succeed', b.simulation.result === 'would_succeed' && rpcCalls(wd).some((q) => q.method === 'eth_simulateV1' && q.params[0].blockStateCalls[0].calls.some((c) => c.to === UNISWAP.robinhood.swapRouter02)), JSON.stringify(b.simulation.reason))
  check('...at the quote\'s own block: the dry run\'s read block is the quote\'s', b.simulation.head_block === b.quote.block.number, JSON.stringify([b.simulation.head_block, b.quote.block]))
  check('...the sale runs through SwapRouter02 too, pinned to the exit\'s quote block', b.simulation.sell_leg.result === 'would_succeed' && b.simulation.sell_leg.router === UNISWAP.robinhood.swapRouter02, JSON.stringify(b.simulation.sell_leg))
  check('...the legs name Uniswap\'s pool', b.legs[0].venue === 'uniswap' && b.legs[0].pools[0][0].pool === UNI_POOL && b.legs[0].pools[0][0].exchange === 'uniswap-v3-3000')
  check('...the lead names Uniswap\'s pool and the block', /\(Uniswap, one pool\)/.test(b.summary) && b.summary.includes(`at block ${b.quote.block.number}`) && /KyberSwap's line could not be read/.test(b.summary), b.summary)

  const both = await run(world('robinhood', { uni: { v3: { 3000: 24_900_000n } } }))
  check('both answer: KyberSwap, the aggregator, stays the primary, Uniswap a line beside it', both.body.quote.source === 'kyberswap' && both.body.venues.uniswap.result === 'ok' && both.body.venues.uniswap.fit === true, JSON.stringify([both.body.quote.source, both.body.venues.uniswap]))
  const failUni = await run(world('robinhood', { uni: { v3: { 3000: 24_900_000n }, quoterFactory: '0x' + '12'.repeat(20) } }))
  check('Uniswap\'s quoter answers another factory: KyberSwap still answers, Uniswap\'s line says quoter_mismatch', failUni.body.outcome === 'quoted' && failUni.body.quote.source === 'kyberswap' && failUni.body.venues.uniswap.result === 'unknown' && failUni.body.venues.uniswap.reason === 'quoter_mismatch')

  const bothDown = await run(world('robinhood', { aggregatorDown: true, uni: { v3: { 3000: 24_900_000n }, quoterFactory: '0x' + '12'.repeat(20) } }), { wallet: W })
  check('both sources fail: checked, no price, the dry run not run', bothDown.body.outcome === 'checked' && bothDown.body.quote.result === 'unknown' && bothDown.body.simulation.result === 'unknown' && bothDown.body.simulation.reason === 'no_quote', JSON.stringify([bothDown.body.outcome, bothDown.body.quote, bothDown.body.simulation.reason]))
  check('...check_before_buy never allows it', decide('robinhood', bothDown.body, W).decision !== 'allow')

  // KyberSwap finds no route; Uniswap could not be read: "no route" is not a fact about the market.
  const noRoute = await run(world('robinhood', { kyber: () => ({ status: 400, body: { code: 4008, message: 'route not found' } }), uni: { v3: { 3000: 24_900_000n }, quoterFactory: '0x' + '12'.repeat(20) } }))
  const nr = ruleOf(decide('robinhood', noRoute.body), 'simulated_buy')
  check('KyberSwap no_route beside Uniswap unread: check_before_buy holds simulated_buy unknown (quote_unavailable), never a deny', noRoute.body.quote.result === 'no_route' && nr && nr.ok === null && nr.reason === 'quote_unavailable', JSON.stringify(nr))
  const noRoute2 = await run(world('robinhood', { kyber: () => ({ status: 400, body: { code: 4008, message: 'route not found' } }) }))
  const nr2 = ruleOf(decide('robinhood', noRoute2.body), 'simulated_buy')
  check('...and with Uniswap read and no route there either, the no_route is a fact', noRoute2.body.venues.uniswap.result === 'no_route' && nr2 && nr2.ok === false && nr2.reason === 'no_route', JSON.stringify(nr2))

  // The aggregator refuses for the cap (a quarter of 4 a second is one call for this client): Uniswap answers, no 503.
  const capW = world('robinhood', { uni: { v3: { 3000: 24_900_000n } } })
  const capSim = createSimulator({ data: siteData('robinhood'), fetchImpl: capW.fetchImpl, env: ONE_NODE, now, log: () => {}, aggregatorPerS: 4 })
  await capSim.run(parseInput({ chain: 'robinhood', token: T, usd: 11 }).input, { client: 'k1' })
  const busy = await capSim.run(parseInput({ chain: 'robinhood', token: T, usd: 12 }).input, { client: 'k1' })
  check('the aggregator busy for this client, Uniswap read: a 200 from Uniswap, never the 503', busy.status === 200 && (busy.body.quote.source === 'uniswap' || busy.body.quote.source === 'kyberswap'), JSON.stringify([busy.status, busy.body.quote && busy.body.quote.source]))
  const busyNone = world('robinhood')
  const busySim = createSimulator({ data: siteData('robinhood'), fetchImpl: busyNone.fetchImpl, env: ONE_NODE, now, log: () => {}, aggregatorPerS: 4 })
  await busySim.run(parseInput({ chain: 'robinhood', token: T, usd: 11 }).input, { client: 'k1' })
  const busy2 = await busySim.run(parseInput({ chain: 'robinhood', token: T, usd: 12 }).input, { client: 'k1' })
  check('...with no Uniswap pool, the busy aggregator is still the 503 it was', busy2.status === 503 && busy2.busy === true)
  // #457's node permit: an answer quoted from Uniswap asks a node, so it takes the server's permit like any other; once
  // spent, the next answer is the node's 503 before any Uniswap read.
  const permW = world('robinhood', { aggregatorDown: true, uni: { v3: { 3000: 24_900_000n } } })
  const permSim = createSimulator({ data: siteData('robinhood'), fetchImpl: permW.fetchImpl, env: ONE_NODE, now, log: () => {}, nodeAnswersPerMin: 1 })
  const p1 = await permSim.run(parseInput({ chain: 'robinhood', token: T, usd: 11 }).input, { client: 'n1' })
  const readsAfterFirst = uniBatches(permW).length
  const p2 = await permSim.run(parseInput({ chain: 'robinhood', token: T, usd: 12 }).input, { client: 'n2' })
  check('a Uniswap-quoted answer takes the node permit: the next one is the node busy 503, no Uniswap read', p1.status === 200 && p1.body.quote.source === 'uniswap' && readsAfterFirst > 0 && p2.status === 503 && p2.busy === true && uniBatches(permW).length === readsAfterFirst && permSim.counters.node_busy === 1, JSON.stringify([p1.status, p1.body.quote && p1.body.quote.source, readsAfterFirst, p2.status, uniBatches(permW).length]))
}

console.log('Base: three sources, the best fit one, each failure its own line')
{
  // Aerodrome's pools all revert, KyberSwap down: Uniswap's line is the answer, and the dry run runs at its block.
  const wd = world('base', { quotes: { 1: REVERT, 10: REVERT, 50: REVERT }, aggregatorDown: true, uni: { v3: { 500: 24_900_000n } } })
  const b = (await run(wd, { wallet: W })).body
  check('Aerodrome no route and KyberSwap down: quoted from Uniswap', b.outcome === 'quoted' && b.quote.source === 'uniswap' && b.venues.aerodrome.result === 'no_route' && b.venues.kyberswap.result === 'unknown', JSON.stringify([b.outcome, b.quote.source, b.quote.reason]))
  check('...the dry run runs at Uniswap\'s quote block, through SwapRouter02', b.simulation.result === 'would_succeed' && b.simulation.head_block === b.quote.block.number, JSON.stringify([b.simulation.result, b.simulation.reason, b.simulation.head_block, b.quote.block]))

  // All three fit, Aerodrome the primary as before; Uniswap a line beside it with its fitness.
  const all = (await run(world('base', { uni: { v3: { 500: 24_900_000n } } }))).body
  check('all three read and fit: Aerodrome stays the primary, Uniswap and KyberSwap lines', all.quote.source === 'aerodrome' && all.venues.uniswap.result === 'ok' && all.venues.uniswap.fit === true && all.venues.kyberswap.result === 'ok', JSON.stringify([all.quote.source, all.venues.uniswap]))
  check('...the lead says Uniswap\'s line', /Uniswap's best single pool would give/.test(all.summary))
  // Uniswap gives far more than both: the others diverge from it, and it is the price.
  const far = (await run(world('base', { uni: { v3: { 500: 30_000_000n } } }))).body
  check('Uniswap gives more than the divergence over both: the others diverge from Uniswap, Uniswap is the price', far.quote.source === 'uniswap' && far.venues.aerodrome.unfit.includes('diverges_from_uniswap') && far.venues.kyberswap.unfit.includes('diverges_from_uniswap'), JSON.stringify([far.quote.source, far.venues.aerodrome.unfit, far.venues.kyberswap.unfit]))
  // A v4 line is the price: its dry run is not built, so it is never a pass.
  const v4 = (await run(world('base', { quotes: { 1: REVERT, 10: REVERT, 50: REVERT }, aggregatorDown: true, uni: { v4: { 3000: 24_900_000n } } }), { wallet: W })).body
  check('a hookless v4 pool is the price: quoted, its dry run build_unsupported (unknown, never would_succeed)', v4.quote.source === 'uniswap' && v4.quote.route.pool_ids && v4.simulation.result === 'unknown' && v4.simulation.reason === 'build_unsupported', JSON.stringify([v4.quote.source, v4.simulation.result, v4.simulation.reason]))
  check('...check_before_buy never allows it', decide('base', v4, W).decision !== 'allow')
  // Aerodrome and KyberSwap both find nothing, Uniswap unread: no_route is not a fact.
  const unread = (await run(world('base', { quotes: { 1: REVERT, 10: REVERT, 50: REVERT }, kyber: () => ({ status: 400, body: { code: 4008, message: 'route not found' } }), uni: { v3: { 500: 24_900_000n }, quoterFactory: '0x' + '12'.repeat(20) } }))).body
  const ur = ruleOf(decide('base', unread), 'simulated_buy')
  check('Base: two no_routes beside Uniswap unread: simulated_buy unknown, never a deny', unread.quote.result === 'no_route' && unread.venues.uniswap.result === 'unknown' && ur && ur.ok === null && ur.reason === 'quote_unavailable', JSON.stringify([unread.quote.result, ur]))
  const read3 = (await run(world('base', { quotes: { 1: REVERT, 10: REVERT, 50: REVERT }, kyber: () => ({ status: 400, body: { code: 4008, message: 'route not found' } }) }))).body
  const r3 = ruleOf(decide('base', read3), 'simulated_buy')
  check('...all three read and none routes: the no_route is a fact (deny)', read3.venues.uniswap.result === 'no_route' && r3 && r3.ok === false && r3.reason === 'no_route', JSON.stringify(r3))
  // The lever: STP_UNISWAP_QUOTE=off asks nothing of Uniswap, and the answer is the two-source one.
  const offW = world('base', { uni: { v3: { 500: 24_900_000n } } })
  const off = (await run(offW, {}, { ...ONE_NODE, STP_UNISWAP_QUOTE: 'off' })).body
  check('STP_UNISWAP_QUOTE=off: no Uniswap read, no Uniswap line', uniBatches(offW).length === 0 && !off.venues.uniswap && off.quote.source === 'aerodrome')
}

console.log('the choice across three lines (selectPrimary, selectOnly, bestExit)')
{
  const IN = '25000000'
  const mid = { sqrtPriceX96: (1n << 96n).toString(), zeroForOne: true }
  const line = (source, out) => ({ result: 'ok', source, amountIn: IN, amountOut: out, mid, pool: '0x' + '9c'.repeat(20) })
  const sell = (source, out) => ({ result: 'ok', source, amountOut: out })
  const s1 = selectPrimary({ aerodrome: line('aerodrome', '24900000'), kyberswap: line('kyberswap', '24900000'), uniswap: line('uniswap', '24900000'), sells: { aerodrome: sell('aerodrome', '24800000'), uniswap: sell('uniswap', '24800000') }, amountIn: IN })
  check('all fit with exits read: Aerodrome first, in the order', s1.primary === 'aerodrome' && s1.lines.uniswap.fit === true)
  const s2 = selectPrimary({ aerodrome: { result: 'unknown', reason: 'rpc_unavailable', source: 'aerodrome' }, kyberswap: { result: 'unknown', reason: 'aggregator_unavailable', source: 'kyberswap' }, uniswap: line('uniswap', '24900000'), sells: { uniswap: sell('uniswap', '24800000') }, amountIn: IN })
  check('two sources down: Uniswap is the primary', s2.primary === 'uniswap' && s2.reason === null)
  const s3 = selectPrimary({ aerodrome: line('aerodrome', '24900000'), uniswap: line('uniswap', '26000000'), sells: { aerodrome: sell('aerodrome', '24800000'), uniswap: sell('uniswap', '24800000') }, amountIn: IN })
  check('the smaller fit line is unfit by the divergence, named by the larger', s3.lines.aerodrome.fit === false && s3.lines.aerodrome.unfit.includes('diverges_from_uniswap') && s3.primary === 'uniswap', JSON.stringify(s3.lines.aerodrome))
  const s4 = selectPrimary({ aerodrome: line('aerodrome', '24900000'), uniswap: line('uniswap', '24900000'), sells: { uniswap: sell('uniswap', '24800000') }, amountIn: IN })
  check('a fit line whose exit was measured goes before one whose exit was not', s4.primary === 'uniswap' && s4.lines.aerodrome.exit_measured === false)
  const s5 = selectPrimary({ aerodrome: line('aerodrome', '24900000'), kyberswap: line('kyberswap', '24900000'), sells: { aerodrome: sell('aerodrome', '24800000') }, amountIn: IN })
  check('without Uniswap asked, there is no Uniswap line', !('uniswap' in s5.lines) && s5.primary === 'aerodrome')
  const o1 = selectOnly({ source: 'kyberswap', quote: { result: 'unknown', reason: 'aggregator_unavailable', source: 'kyberswap' }, amountIn: IN, uniswap: { quote: line('uniswap', '24900000'), sellBack: sell('uniswap', '24800000') } })
  check('Robinhood: the aggregator down, Uniswap fit: Uniswap the primary', o1.primary === 'uniswap')
  const o2 = selectOnly({ source: 'kyberswap', quote: { result: 'unknown', reason: 'aggregator_unavailable', source: 'kyberswap' }, amountIn: IN, uniswap: { quote: line('uniswap', '24900000'), sellBack: sell('uniswap', '100') } })
  check('...Uniswap read and unfit (its sell-back low): no_fit_quote, never quoted', o2.primary === null && o2.reason === 'no_fit_quote' && o2.lines.uniswap.unfit.includes('sell_back_low'))
  const o3 = selectOnly({ source: 'kyberswap', quote: { result: 'unknown', reason: 'aggregator_unavailable', source: 'kyberswap' }, amountIn: IN, uniswap: { quote: { result: 'unknown', reason: 'rpc_unavailable', source: 'uniswap' } } })
  check('...both unread: no primary, and no no_fit_quote either', o3.primary === null && o3.reason === null)
  const e = bestExit(sell('aerodrome', '100'), sell('kyberswap', '24000000'), sell('uniswap', '24800000'))
  check('bestExit over three venues: the most back is taken, all three kept', e.source === 'uniswap' && e.exits.length === 3)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
