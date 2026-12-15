// scripts/stocks/onchain-pools.test.mjs: the chain's reading of a pool is decoded the right way round, its liquidity
// replaces an aggregator's, a pool the chain cannot read is left to the aggregator, and the evidence is the exact call
// that gives the price back.
//
// Run: node scripts/stocks/onchain-pools.test.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  MULTICALL3, ONCHAIN, SEL, encodeAggregate3, decodeAggregate3Calldata, encodeAggregate3Result, decodeAggregate3Result,
  priceFromSqrt, decodePool, mergeOnchain, learn, readBook, writeBook, BOOK_FILE, BOOK_MAX_PER_TOKEN, prepareOnchain,
  readTokenOnchain, evidenceOf, rpcUrlOf, saveOnchain, pinBlock, multicall, call, PIN_BEHIND, NOT_YET_TRIES, PIN_REUSE_MS, pinFor,
  poolCalls, USED_CALLS,
  batchGroups, BATCH_TOKENS,
} from './onchain-pools.mjs'
import { fakeChain, sqrtX96For } from './test-fake-chain.mjs'
import { nodeFailover } from '../../apps/simulate/rpc-failover.mjs'
import { eligiblePools, pegReading } from '../../evm/core/stocks/peg.mjs'
import { CHAINS } from './stock-peg.mjs'
import { stopAtExpect } from '../lib/stop-at-expect.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  failures.push(line); console.log(line)
  stopAtExpect(line) // under a mutation lock, the required line ends the run (scripts/lib/stop-at-expect.mjs)
}
const near = (a, b, tol = 1e-9) => Number.isFinite(a) && Math.abs(a / b - 1) < tol
const w = (n) => BigInt(n).toString(16).padStart(64, '0')
const strip0 = (h) => h.replace(/^0x/, '')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'onchain-pools-'))

const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', WETH = '0x4200000000000000000000000000000000000006'
const REFS = CHAINS.base.referenceAssets
// Stock tokens on both sides of USDC's address, so both orientations are exercised.
const LOW = '0x1100000000000000000000000000000000000011', HIGH = '0xb200000000000000000000000000000000000022'
const P1 = '0x' + 'a1'.repeat(20), P2 = '0x' + 'a2'.repeat(20), P3 = '0x' + 'a3'.repeat(20), V4ID = '0x' + 'c4'.repeat(32)

console.log('Multicall3 aggregate3 bytes')
{
  const calls = [{ to: P1, data: '0x' + SEL.slot0 }, { to: USDC, data: '0x' + SEL.balanceOf + '00'.repeat(12) + P1.slice(2) }]
  const cd = encodeAggregate3(calls)
  const back = decodeAggregate3Calldata(cd)
  check('calldata decodes back to the same calls, every one allowed to fail', back.length === 2 && back.every((c, i) => c.to === calls[i].to && c.data === calls[i].data && c.allowFailure))
  check('one call is laid out as the ABI says', encodeAggregate3([{ to: P1, data: '0xdeadbeef' }]) === '0x82ad56cb' + w(0x20) + w(1) + w(0x20) + '00'.repeat(12) + P1.slice(2) + w(1) + w(0x60) + w(4) + 'deadbeef' + '00'.repeat(28))
  check('one result is laid out as the ABI says', encodeAggregate3Result([{ success: true, data: '0x' + w(42) }]) === '0x' + w(0x20) + w(1) + w(0x20) + w(1) + w(0x40) + w(32) + w(42))
  const res = [{ success: true, data: '0x' + w(7) + w(8) }, { success: false, data: '0x' }, { success: true, data: '0x1234' }]
  const r2 = decodeAggregate3Result(encodeAggregate3Result(res))
  check('results round-trip, a failed call and an odd length included', JSON.stringify(r2) === JSON.stringify(res), JSON.stringify(r2))
}

console.log('prices from the pool')
{
  check('a sqrtPriceX96 of 2^96 between equal decimals is 1', priceFromSqrt(2n ** 96n, 18, 18) === 1)
  check('decimals are applied: 18 against 6', near(priceFromSqrt(sqrtX96For(3000, 18, 6), 18, 6), 3000))
  const dec = new Map([[LOW, 18], [HIGH, 18], [USDC, 6], [WETH, 18]])
  const ctx = { decimals: dec, usdOf: (a) => (a === USDC ? 1 : a === WETH ? 3000 : null), tokenUsd: 250 }
  const slot = (s) => ({ success: true, data: '0x' + w(s) + w(0) })
  const addr = (a) => ({ success: true, data: '0x' + '00'.repeat(12) + a.slice(2) })
  const bal = (n) => ({ success: true, data: '0x' + w(n) })
  // LOW < USDC: token0 is the stock token, price is USDC per token.
  const a = decodePool({ pool: P1, token: LOW, other: USDC, kind: 'own' }, { token0: addr(LOW), token1: addr(USDC), slot0: slot(sqrtX96For(250, 18, 6)), balT: bal(10n ** 20n), balO: bal(5000n * 10n ** 6n) }, ctx)
  check('token0 is ours: the price is token1 per token0', a.decoder === 'v3_slot0' && near(a.priceUsd, 250), JSON.stringify(a))
  check('liquidity is both balances in dollars, the token at the issuer price', near(a.liquidityUsd, 100 * 250 + 5000))
  check('...and the dollar side alone is the stablecoin balance', near(a.dollarSideUsd, 5000), String(a.dollarSideUsd))
  // Base, 12.11: a pool whose slot0 said ~1e40 dollars a token held dust of it. At its own price that dust was "1e37
  // dollars" and outranked every real pool; at the issuer's price it is what it is.
  const absurd = decodePool({ pool: P1, token: LOW, other: USDC, kind: 'own' }, { token0: addr(LOW), token1: addr(USDC), slot0: slot(sqrtX96For(1e40, 18, 6)), balT: bal(10n ** 15n), balO: bal(3n * 10n ** 6n) }, ctx)
  check('a pool does not set its own depth: dust at an absurd price is dust', absurd.priceUsd > 1e39 && absurd.liquidityUsd < 4, String(absurd.liquidityUsd))
  const noRef = decodePool({ pool: P1, token: LOW, other: USDC, kind: 'own' }, { token0: addr(LOW), token1: addr(USDC), slot0: slot(sqrtX96For(250, 18, 6)), balT: bal(10n ** 20n), balO: bal(5000n * 10n ** 6n) }, { ...ctx, tokenUsd: null })
  check('with no issuer price only the stablecoin or WETH side counts', near(noRef.liquidityUsd, 5000), String(noRef.liquidityUsd))
  // HIGH > USDC: token0 is USDC, price inverts.
  const b = decodePool({ pool: P2, token: HIGH, other: USDC, kind: 'own' }, { token0: addr(USDC), token1: addr(HIGH), slot0: slot(sqrtX96For(1 / 400, 6, 18)), balT: bal(0n), balO: bal(10n ** 4n) }, ctx)
  check('token1 is ours: the price inverts', near(b.priceUsd, 400), String(b.priceUsd))
  check('an empty pool is priced but holds no liquidity', b.liquidityUsd < 0.02)
  const wethPool = decodePool({ pool: P3, token: LOW, other: WETH, kind: 'own' }, { token0: addr(LOW), token1: addr(WETH), slot0: slot(sqrtX96For(0.1, 18, 18)), balT: bal(0n), balO: bal(0n) }, ctx)
  check('against WETH the dollar leg is the ETH price', near(wethPool.priceUsd, 300))
  check('a pool whose tokens are not ours is not read', decodePool({ pool: P1, token: LOW, other: USDC, kind: 'own' }, { token0: addr(HIGH), token1: addr(USDC), slot0: slot(2n ** 96n) }, ctx).decoder === 'none')
  check('a pool that answers neither slot0 nor reserves is not read', decodePool({ pool: P1, token: LOW, other: USDC, kind: 'own' }, { token0: addr(LOW), token1: addr(USDC), slot0: { success: false, data: '0x' }, reserves: { success: false, data: '0x' } }, ctx).decoder === 'none')
  const res2 = { success: true, data: '0x' + w(10n ** 20n) + w(25_000n * 10n ** 6n) + w(1) }
  const v2 = decodePool({ pool: P1, token: LOW, other: USDC, kind: 'own' }, { token0: addr(LOW), token1: addr(USDC), slot0: { success: false, data: '0x' }, reserves: res2, stable: { success: false, data: '0x' } }, ctx)
  check('a constant-product pool is priced from its reserves', v2.decoder === 'v2_reserves' && near(v2.priceUsd, 250) && near(v2.liquidityUsd, 50_000), JSON.stringify(v2))
  check('...and its dollar side is its stablecoin reserve', near(v2.dollarSideUsd, 25_000), String(v2.dollarSideUsd))
  check('a stable-curve pool is not read as constant product', decodePool({ pool: P1, token: LOW, other: USDC, kind: 'own' }, { token0: addr(LOW), token1: addr(USDC), reserves: res2, stable: { success: true, data: '0x' + w(1) } }, ctx).decoder === 'none')
  const v4 = decodePool({ pool: V4ID, token: HIGH, other: USDC, kind: 'v4' }, { v4: slot(sqrtX96For(1 / 400, 6, 18)) }, ctx)
  check('a v4 pool is oriented by sorted address, and has a price but no liquidity', v4.decoder === 'v4_stateview' && near(v4.priceUsd, 400) && v4.liquidityUsd === null && v4.token0 === USDC)
  check('...nor a dollar side', v4.dollarSideUsd === null)
}

console.log('the chain wins over the aggregator')
{
  const agg = (over) => ({ pairAddress: P1, dexId: 'aerodrome', baseToken: { address: LOW, symbol: 'X' }, quoteToken: { address: USDC, symbol: 'USDC' }, priceUsd: '251', liquidity: { usd: 43_954 }, volume: { h24: 7 }, ...over })
  // Base, 12.11: DexScreener called a pool $43,954 deep that held $0.01.
  const phantom = new Map([[P1, { pool: P1, other: USDC, dexId: 'aerodrome', priceUsd: 250, liquidityUsd: 0.01, decoder: 'v3_slot0' }]])
  const m = mergeOnchain(LOW, [agg()], phantom, REFS)
  check('the chain\'s liquidity replaces the aggregator\'s', m[0].liquidity.usd === 0.01 && m[0].priceUsd === 250 && m[0]._crossPrice === 251)
  check('...so an empty pool DexScreener calls deep is not eligible', eligiblePools(LOW, m, 10_000, REFS).length === 0 && pegReading(LOW, { price_usd: 250 }, m, { referenceAssets: REFS }).premium_refused === 'no_eligible_pool')
  check('...and the aggregator\'s own fields stay (volume, dex)', m[0].volume.h24 === 7 && m[0].dexId === 'aerodrome')
  const q = mergeOnchain(HIGH, [agg({ baseToken: { address: USDC, symbol: 'USDC' }, quoteToken: { address: HIGH }, priceUsd: '1', priceNative: '0.0025' })], new Map([[P1, { pool: P1, other: USDC, priceUsd: 401, liquidityUsd: 90_000 }]]), REFS)
  const qr = pegReading(HIGH, { price_usd: 400 }, q, { referenceAssets: REFS })
  check('a quote-side pool takes the chain\'s price and keeps its side', qr.dex_price_usd === 401 && qr.pools.top[0].side === 'quote' && near(q[0]._crossPrice, 400))
  const v4 = mergeOnchain(LOW, [agg({ pairAddress: V4ID, dexId: 'uniswap', liquidity: { usd: 70_000 } })], new Map([[V4ID, { pool: V4ID, other: USDC, priceUsd: 250.5, liquidityUsd: null, decoder: 'v4_stateview' }]]), REFS)
  check('a v4 pool takes the chain\'s price and keeps the aggregator\'s liquidity', v4[0].priceUsd === 250.5 && v4[0].liquidity.usd === 70_000)
  const only = mergeOnchain(LOW, null, new Map([[P2, { pool: P2, other: USDC, dexId: 'uniswap', priceUsd: 249, liquidityUsd: 2e6 }]]), REFS, ONCHAIN.base.symbols)
  const or = pegReading(LOW, { price_usd: 250 }, only, { referenceAssets: REFS })
  check('with no aggregator list the chain\'s pools alone price the token', or.premium_refused === null && or.dex_pool === P2 && or.pools.top[0].quote_symbol === 'USDC' && or._best._onchain.pool === P2)
  const both = mergeOnchain(LOW, [agg()], new Map([[P2, { pool: P2, other: USDC, priceUsd: 249, liquidityUsd: 2e6 }]]), REFS)
  check('a pool only the chain knows is added beside the aggregator\'s, an aggregator pool the chain did not read stays', both.length === 2 && both[0].liquidity.usd === 43_954 && both[1].pairAddress === P2)
  const swapped = mergeOnchain(LOW, [agg({ quoteToken: { address: WETH } })], new Map([[P1, { pool: P1, other: USDC, priceUsd: 250, liquidityUsd: 50_000 }]]), REFS)
  check('where the chain says the pool is against another token, the chain\'s pair is taken and nothing is cross-checked', swapped[0].quoteToken.address === USDC && swapped[0]._crossPrice === null)
}

console.log('the pool book')
{
  const book = { pools: {}, decimals: {}, discovered_at: null }
  const MEME = '0x' + '77'.repeat(20)
  learn(book, LOW, [
    { pairAddress: P1, dexId: 'aerodrome', baseToken: { address: LOW }, quoteToken: { address: USDC } },
    { pairAddress: V4ID, dexId: 'uniswap', baseToken: { address: WETH }, quoteToken: { address: LOW } },
    { pairAddress: P2, dexId: 'uniswap', baseToken: { address: LOW }, quoteToken: { address: MEME } },
    { pairAddress: 'nonsense', baseToken: { address: LOW }, quoteToken: { address: USDC } },
  ], REFS, 'dexscreener', '2026-11-12T10:00:00.000Z')
  check('only pools against a reference asset are kept, by address', Object.keys(book.pools).sort().join() === [P1, V4ID].sort().join())
  check('a v4 pool id is kept as v4, with the other token', book.pools[V4ID].kind === 'v4' && book.pools[V4ID].other === WETH && book.pools[P1].kind === 'own')
  for (let i = 0; i < BOOK_MAX_PER_TOKEN + 5; i++) learn(book, HIGH, [{ pairAddress: '0x' + String(i).padStart(40, '0'), baseToken: { address: HIGH }, quoteToken: { address: USDC } }], REFS, 'dexscreener', new Date(Date.UTC(2026, 10, 12, 0, i)).toISOString())
  const highs = Object.values(book.pools).filter((e) => e.token === HIGH)
  check('a token keeps at most BOOK_MAX_PER_TOKEN pools, the newest', highs.length === BOOK_MAX_PER_TOKEN && !book.pools['0x' + '0'.padStart(40, '0')])
  const dir = path.join(tmp, 'book'); fs.mkdirSync(dir)
  writeBook(dir, book)
  check('the book is written and read back', Object.keys(readBook(dir).pools).length === Object.keys(book.pools).length)
  fs.writeFileSync(path.join(dir, BOOK_FILE), '{broken')
  check('a broken book is relearned, not fatal', Object.keys(readBook(dir).pools).length === 0)
}

console.log('one run against a chain')
{
  const cfg = ONCHAIN.base
  const chain = fakeChain({ rpc: cfg.rpc })
  const ETHPOOL = '0x' + 'e7'.repeat(20)
  chain.erc20(USDC, 6, { [ETHPOOL]: 10n ** 15n, [P1]: 10n ** 4n, [P2]: 1_000_000n * 10n ** 6n, [P3]: 0n })
  chain.erc20(WETH, 18, { [P3]: 100n * 10n ** 18n })
  chain.erc20(LOW, 18, { [P1]: 10n ** 15n, [P2]: 4000n * 10n ** 18n, [P3]: 1000n * 10n ** 18n })
  chain.getPool(cfg.ethFactory, true, WETH, USDC, 500, ETHPOOL)
  chain.v3(ETHPOOL, WETH, USDC, sqrtX96For(3000, 18, 6))
  // P1 is listed by the aggregator (phantom); P2 is found by the Uniswap v3 factory; P3 is against WETH.
  chain.v3(P1, LOW, USDC, sqrtX96For(250, 18, 6))
  chain.getPool(cfg.factories[0].address, true, LOW, USDC, 3000, P2)
  chain.v3(P2, LOW, USDC, sqrtX96For(249, 18, 6))
  chain.v3(P3, LOW, WETH, sqrtX96For(249 / 3000, 18, 18))
  // A v4 pool against WETH that WOULD decode if read: skipping it must be a rule, not an accident.
  chain.v4(cfg.stateView, V4ID, sqrtX96For(249 / 3000, 18, 18))
  const fetchImpl = chain.fetch(async () => ({ ok: false, status: 404, json: async () => ({}) }))
  const dir = path.join(tmp, 'run'); fs.mkdirSync(dir)
  const st = await prepareOnchain({ chain: 'base', dir, tokens: [LOW], referenceAssets: REFS, fetchImpl, now: () => Date.parse('2026-11-12T12:00:00Z'), env: {} })
  check('the chain is set up: decimals, the WETH/USD pool, and the factories asked', st.ok && st.ethPool?.pool === ETHPOOL && st.decimals.get(USDC) === 6 && st.discovered === 1 && st.book.pools[P2]?.from === 'factory', JSON.stringify({ ok: st.ok, err: st.error, eth: st.ethPool, d: st.discovered }))
  learn(st.book, LOW, [{ pairAddress: P1, dexId: 'aerodrome', baseToken: { address: LOW }, quoteToken: { address: USDC } }, { pairAddress: P3, dexId: 'uniswap', baseToken: { address: LOW }, quoteToken: { address: WETH } }, { pairAddress: V4ID, dexId: 'uniswap', baseToken: { address: LOW }, quoteToken: { address: WETH } }], REFS, 'dexscreener', '2026-11-12T12:00:00.000Z')
  const before = chain.log.calls
  const got = await readTokenOnchain(st, fetchImpl, LOW, { tokenUsd: 249 })
  check('a token is read in one eth_call at one pinned block', chain.log.calls - before === 1 && [...chain.log.atBlocks].every((t) => t === '0x' + chain.block.toString(16)), JSON.stringify([...chain.log.atBlocks]))
  check('every pool the book holds for it is priced', got.reads.size === 3 && near(got.reads.get(P2).priceUsd, 249) && near(got.reads.get(P1).priceUsd, 250))
  check('a v4 pool against WETH is not read (native ETH or WETH cannot be told from its id)', !got.reads.has(V4ID))
  check('a pool against WETH is priced through the WETH/USD pool at the same block', near(got.reads.get(P3).priceUsd, 249) && near(got.reads.get(P3).liquidityUsd, 1000 * 249 + 100 * 3000) && got.reads.get(P3).usd_leg === 'weth_pool')
  check('the empty pool reads empty', got.reads.get(P1).liquidityUsd < 1)
  const ev = evidenceOf('base', got.reads.get(P3), got.block, got.calls, got.results)
  const evCalls = decodeAggregate3Calldata(ev.calldata)
  check('the evidence calldata is exactly the pool\'s calls and the WETH/USD leg', evCalls.length === 7 && evCalls.filter((c) => c.to === P3).length === 3 && evCalls.some((c) => c.to === ETHPOOL && c.data === '0x' + SEL.slot0), JSON.stringify(evCalls.map((c) => c.to + c.data.slice(0, 10))))
  const again = await fetchImpl(cfg.rpc, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: MULTICALL3, data: ev.calldata }, '0x' + ev.block_number.toString(16)] }) })
  check('calling it again returns return_data byte for byte', (await again.json()).result === ev.return_data)
  check('the evidence names the block, its hash, and a cast call at that block on the public RPC', ev.block_number === chain.block && ev.block_hash === chain.hash && ev.reproduce === `cast call --block ${chain.block} ${MULTICALL3} ${ev.calldata} --rpc-url ${cfg.rpc}` && ev.reproduce_needs === null)
  check('Robinhood\'s public RPC keeps no old state, and the evidence says so', ONCHAIN.robinhood.archive === false && ONCHAIN.base.archive === true && evidenceOf('robinhood', got.reads.get(P3), got.block, got.calls, got.results).reproduce_needs === 'archive_rpc')
  check('the decimals learned are kept for the next run', saveOnchain(st, dir) === null && readBook(dir).decimals[LOW] === 18)
  chain.down = true
  let threw = false
  try { await readTokenOnchain(st, fetchImpl, LOW) } catch (_) { threw = true }
  check('a chain that stops answering mid-run throws to the caller, which keeps the aggregator\'s reading', threw)
  const down = await prepareOnchain({ chain: 'base', dir, tokens: [LOW], referenceAssets: REFS, fetchImpl, now: () => Date.now(), env: {} })
  check('a chain that cannot be reached at the start is not used, and says why', down.ok === false && /503/.test(down.error))
  check('a token with nothing in the book is not read at all', (await readTokenOnchain({ ...st, book: { pools: {} } }, fetchImpl, HIGH)) === null)
}

console.log('one pin a run, not a token (node budget, 14.12)')
{
  const cfg = ONCHAIN.base
  const B = 'https://second.test/base'
  const PL = '0x' + 'a7'.repeat(20), PH = '0x' + 'a8'.repeat(20)
  const chain = fakeChain({ rpc: cfg.rpc }), other = fakeChain({ rpc: B, block: 4300, hash: '0x' + 'c2'.repeat(32) })
  for (const c of [chain, other]) { c.erc20(USDC, 6, { [PL]: 10n ** 12n, [PH]: 10n ** 12n }); c.erc20(LOW, 18, { [PL]: 4000n * 10n ** 18n }); c.erc20(HIGH, 18, { [PH]: 10n ** 18n }); c.v3(PL, LOW, USDC, sqrtX96For(249, 18, 6)); c.v3(PH, HIGH, USDC, sqrtX96For(400, 18, 6)) }
  const raw = chain.fetch(other.fetch(async () => ({ ok: false, status: 404, json: async () => ({}) })))
  const nodes = nodeFailover(raw, [cfg.rpc, B], { cooling: new Map() })
  let t = Date.parse('2026-12-14T12:00:00Z')
  const dir = path.join(tmp, 'pin'); fs.mkdirSync(dir)
  const st = await prepareOnchain({ chain: 'base', dir, tokens: [LOW], referenceAssets: new Set([USDC]), fetchImpl: nodes.bound(), now: () => t, env: {} })
  learn(st.book, LOW, [{ pairAddress: PL, dexId: 'uniswap', baseToken: { address: LOW }, quoteToken: { address: USDC } }], REFS, 'dexscreener', '2026-12-14T11:00:00.000Z')
  learn(st.book, HIGH, [{ pairAddress: PH, dexId: 'uniswap', baseToken: { address: HIGH }, quoteToken: { address: USDC } }], REFS, 'dexscreener', '2026-12-14T11:00:00.000Z')
  check('the setup pins the run\'s block and names the node that answered', st.ok && st.pin?.block.number === chain.block && st.pin.node === cfg.rpc && st.pins === 1, JSON.stringify({ ok: st.ok, e: st.error, pin: st.pin }))
  const heads0 = chain.log.heads, calls0 = chain.log.calls
  const tokenFetch = () => nodes.bound(pinFor(st, t)?.node ?? null)
  const a = await readTokenOnchain(st, tokenFetch(), LOW, { tokenUsd: 249 })
  t += 20e3
  const b = await readTokenOnchain(st, tokenFetch(), HIGH)
  check('two tokens within PIN_REUSE_MS: no new pin, each read in one eth_call at the run\'s block', chain.log.heads === heads0 && chain.log.calls - calls0 === 2 && a.block.number === chain.block && b.block.number === chain.block && st.pins === 1, JSON.stringify({ heads: chain.log.heads - heads0, calls: chain.log.calls - calls0 }))
  check('...the evidence keeps the pinned block\'s own hash', evidenceOf('base', a.reads.get(PL), a.block, a.calls, a.results).block_hash === chain.hash && a.reads.get(PL) && near(a.reads.get(PL).priceUsd, 249))
  t += PIN_REUSE_MS
  const c = await readTokenOnchain(st, tokenFetch(), LOW, { tokenUsd: 249 })
  check('past PIN_REUSE_MS: the next token pins again, and the run reuses that pin', chain.log.heads === heads0 + 1 && st.pins === 2 && st.pin.at === t && c.block.number === chain.block)
  const heads1 = other.log.heads
  const d = await readTokenOnchain(st, nodes.bound(B), HIGH)
  check('a reading bound to another node never takes the run\'s block: it pins its own there', other.log.heads === heads1 + 1 && d.block.hash === other.hash && st.pin.node === B)
  chain.down = true; other.down = true
  let threw = false
  try { await readTokenOnchain(st, tokenFetch(), LOW) } catch (_) { threw = true }
  check('a reading that fails still throws, and drops the pin', threw && st.pin === null)
  chain.down = false; other.down = false
  const heads2 = chain.log.heads
  await readTokenOnchain(st, tokenFetch(), LOW, { tokenUsd: 249 })
  check('...so the next token pins again, fail-closed as before', chain.log.heads === heads2 + 1 && st.pin?.node === cfg.rpc)
  chain.notYet = 1
  t += 1000
  // Caught, so a reader that stops asking again fails this check and the run still reaches the checks below.
  let e = null, eErr = ''
  try { e = await readTokenOnchain(st, tokenFetch(), HIGH) } catch (err) { eErr = String(err?.message || err); chain.notYet = 0 }
  check('a reused block a node behind has not reached yet is still asked again (NOT_YET)', e?.block?.number === chain.block && chain.log.notYet >= 1, eErr)
  // A fetch that names no node: nothing says the reused block's node answers this reading, so it pins its own.
  t += 1000
  const heads3 = chain.log.heads
  await readTokenOnchain(st, raw, LOW, { tokenUsd: 249 })
  await readTokenOnchain(st, raw, HIGH)
  check('a fetch that names no node never reuses a pin: each token pins its own block', chain.log.heads === heads3 + 2, String(chain.log.heads - heads3))
  check('pinFor: none before a pin, none after PIN_REUSE_MS, none for a clock gone back', pinFor({ pin: null }, t) === null && pinFor({ pin: { at: t } }, t + PIN_REUSE_MS) === null && pinFor({ pin: { at: t } }, t - 1) === null && pinFor({ pin: { at: t } }, t + PIN_REUSE_MS - 1) !== null)
}

console.log('a Metric pool: an oracle\'s sell and buy price')
{
  const MP = '0x' + 'd3'.repeat(20), MW = '0x' + 'd4'.repeat(20), FACT = '0x' + 'f0'.repeat(20)
  const X = 2n ** 64n
  const fx = (p) => BigInt(Math.round(p * 1e6)) * X / 1_000_000n
  const word = (n) => BigInt.asUintN(256, BigInt(n)).toString(16).padStart(64, '0')
  const a32 = (a) => a.slice(2).padStart(64, '0')
  // The layout read on Robinhood Chain on 06.12, with synthetic values: the factory, our token, the other, 1, the
  // decimal scale, then words this decoder does not read.
  const immutables = (token, other, { flag = 1n, scale = 10n ** 12n } = {}) => ({ success: true, data: '0x' + a32(FACT) + a32(token) + a32(other) + word(flag) + word(scale) + word(7) + word(10n ** 18n) })
  const bidAsk = (sell, buy) => ({ success: true, data: '0x' + word(fx(sell)) + word(fx(buy)) })
  const bal = (n) => ({ success: true, data: '0x' + word(n) })
  const fail = { success: false, data: '0x' }
  const dec = new Map([[LOW, 18], [USDC, 6], [WETH, 18]])
  const ctx = { decimals: dec, usdOf: (a) => (a === USDC ? 1 : a === WETH ? 3000 : null), tokenUsd: 250 }
  const e = { pool: MP, token: LOW, other: USDC, kind: 'own' }
  const res = { token0: fail, token1: fail, slot0: fail, reserves: fail, stable: fail, immutables: immutables(LOW, USDC), bidAsk: bidAsk(249.5, 250.5), balT: bal(100n * 10n ** 18n), balO: bal(5000n * 10n ** 6n) }
  const m = decodePool(e, res, ctx)
  check('the price is the middle of its sell and buy price, in the other token, in dollars', m.decoder === 'metric_oracle' && near(m.priceUsd, 250, 1e-6) && m.token0 === LOW && m.token1 === USDC, JSON.stringify(m))
  check('its liquidity is both balances, the token at the issuer\'s price', near(m.liquidityUsd, 100 * 250 + 5000, 1e-9), String(m.liquidityUsd))
  check('...and its dollar side the asset balance alone', near(m.dollarSideUsd, 5000, 1e-9), String(m.dollarSideUsd))
  const cheap = decodePool(e, res, { ...ctx, tokenUsd: 100 })
  check('...never at the pool\'s own price: a pool does not set its own depth', near(cheap.priceUsd, 250, 1e-6) && near(cheap.liquidityUsd, 100 * 100 + 5000, 1e-9), String(cheap.liquidityUsd))
  const mw = decodePool({ ...e, pool: MW, other: WETH }, { ...res, immutables: immutables(LOW, WETH, { scale: 1n }), bidAsk: bidAsk(0.08, 0.0802), balO: bal(10n ** 18n) }, ctx)
  check('against WETH: the decimal scale is 1, and the dollar leg is the ETH price', mw.decoder === 'metric_oracle' && near(mw.priceUsd, 0.0801 * 3000, 1e-6), JSON.stringify(mw))
  const down = decodePool(e, { ...res, bidAsk: fail }, ctx)
  check('its oracle failed (the prices revert): known as Metric, no price, so it is not given up on for hours', down.decoder === 'metric_oracle' && down.priceUsd === null, JSON.stringify(down))
  check('...and it says the pool cannot trade at that block', down.down === true)
  check('a sell price over the buy price is no price', decodePool(e, { ...res, bidAsk: bidAsk(251, 250) }, ctx).priceUsd === null)
  check('...but a prices call that answered is no proof the oracle failed: not down', !decodePool(e, { ...res, bidAsk: bidAsk(251, 250) }, ctx).down && !decodePool(e, { ...res, bidAsk: bidAsk(0, 250) }, ctx).down)
  check('a pool whose layout is not Metric\'s is never down, whatever its prices call did', !(decodePool(e, { ...res, immutables: immutables(HIGH, USDC), bidAsk: fail }, ctx) || {}).down)
  check('a zero sell price is no price', decodePool(e, { ...res, bidAsk: bidAsk(0, 250) }, ctx).priceUsd === null)
  check('a pool naming another token is not read as ours', decodePool(e, { ...res, immutables: immutables(HIGH, USDC) }, ctx).decoder === 'none')
  check('...nor the two the other way round (an orientation never checked is never guessed)', decodePool(e, { ...res, immutables: immutables(USDC, LOW) }, ctx).decoder === 'none')
  check('a third word other than 1 is another layout: not decoded', decodePool(e, { ...res, immutables: immutables(LOW, USDC, { flag: 0n }) }, ctx).decoder === 'none')
  check('a decimal scale that does not match the two tokens: not decoded', decodePool(e, { ...res, immutables: immutables(LOW, USDC, { scale: 10n ** 6n }) }, ctx).decoder === 'none')
  check('a short answer is not decoded', decodePool(e, { ...res, immutables: { success: true, data: '0x' + a32(FACT) + a32(LOW) + a32(USDC) } }, ctx).decoder === 'none')
  // A pool that answers token0/token1 and slot0 is still a v3 pool when its getImmutables does not fit.
  const v3 = decodePool(e, { ...res, token0: { success: true, data: '0x' + a32(LOW) }, token1: { success: true, data: '0x' + a32(USDC) }, slot0: { success: true, data: '0x' + word(sqrtX96For(250, 18, 6)) + word(0) }, immutables: fail }, ctx)
  check('a pool without that layout is read as before', v3.decoder === 'v3_slot0' && near(v3.priceUsd, 250))
  const known = decodePool({ ...e, decoder: 'metric_oracle' }, { ...res, token0: { success: true, data: '0x' + a32(LOW) }, token1: { success: true, data: '0x' + a32(USDC) }, slot0: { success: true, data: '0x' + word(sqrtX96For(400, 18, 6)) + word(0) }, immutables: immutables(HIGH, USDC) }, ctx)
  check('a pool known as Metric is read only as Metric: a changed layout is not decoded, never taken as v3', known.decoder === 'none', JSON.stringify(known))
  const ks = poolCalls({ ...e, decoder: 'metric_oracle' }, ONCHAIN.robinhood).map((x) => x.k)
  check('a pool known as Metric is asked its layout, its prices and the two balances, no v3 or v2 call', ['immutables', 'bidAsk', 'balT', 'balO'].every((k) => ks.includes(k)) && !ks.includes('slot0') && !ks.includes('reserves'), ks.join())
  const un = poolCalls({ ...e, decoder: 'none' }, ONCHAIN.robinhood).map((x) => x.k)
  check('a pool not yet decoded is asked every layout, Metric\'s included, each call once', ['slot0', 'reserves', 'immutables', 'bidAsk', 'balT', 'balO'].every((k) => un.includes(k)) && new Set(un).size === un.length, un.join())
  // The recorder drops a row its schema refuses: a decoder the schema does not name would cost every reading it prices.
  const schemaDecoders = JSON.parse(fs.readFileSync(new URL('../../schemas/v2/stock-peg.schema.json', import.meta.url), 'utf8')).properties.price_evidence.oneOf?.find((o) => o.properties?.decoder)?.properties.decoder.enum
  check('every decoder is one the row schema names', Array.isArray(schemaDecoders) && Object.keys(USED_CALLS).every((d) => schemaDecoders.includes(d)), JSON.stringify(schemaDecoders))
  check('a v3 pool is not asked Metric\'s calls', !poolCalls({ ...e, decoder: 'v3_slot0' }, ONCHAIN.robinhood).some((x) => x.k === 'immutables'))

  // One run against a chain: the book learns the pool's decoder, and the evidence gives the price back.
  const cfg = ONCHAIN.robinhood
  const USDG = '0x5fc5360d0400a0fd4f2af552add042d716f1d168'
  const chain = fakeChain({ rpc: cfg.rpc })
  chain.erc20(USDG, 6, { [MP]: 8000n * 10n ** 6n })
  chain.erc20(LOW, 18, { [MP]: 40n * 10n ** 18n })
  chain.set(MP, '0x' + SEL.getImmutables, strip0(immutables(LOW, USDG).data))
  chain.set(MP, '0x' + SEL.getSellAndBuyPrices, strip0(bidAsk(199.8, 200.2).data))
  const fetchImpl = chain.fetch(async () => ({ ok: false, status: 404, json: async () => ({}) }))
  const dir = path.join(tmp, 'metric'); fs.mkdirSync(dir)
  const st = await prepareOnchain({ chain: 'robinhood', dir, tokens: [LOW], referenceAssets: new Set([USDG]), fetchImpl, now: () => Date.parse('2026-12-06T12:00:00Z'), env: {} })
  learn(st.book, LOW, [{ pairAddress: MP, dexId: 'metric', baseToken: { address: LOW }, quoteToken: { address: USDG } }], new Set([USDG]), 'dexscreener', '2026-12-06T12:00:00.000Z')
  st.book.pools[MP].decoder = 'none'; st.book.pools[MP].none_at = '2026-11-01T00:00:00.000Z' // learned as unreadable before this decoder
  const got = await readTokenOnchain(st, fetchImpl, LOW, { tokenUsd: 200 })
  const r = got.reads.get(MP)
  check('a pool the book had as unreadable is read as Metric, and the book learns it', r && r.decoder === 'metric_oracle' && near(r.priceUsd, 200, 1e-6) && near(r.liquidityUsd, 40 * 200 + 8000) && st.book.pools[MP].decoder === 'metric_oracle' && !st.book.pools[MP].none_at, JSON.stringify(r))
  const ev = evidenceOf('robinhood', r, got.block, got.calls, got.results)
  const evCalls = decodeAggregate3Calldata(ev.calldata)
  check('the evidence is exactly its layout, its prices and the two balances', ev.decoder === 'metric_oracle' && evCalls.length === 4 && evCalls.some((c) => c.to === MP && c.data === '0x' + SEL.getImmutables) && evCalls.some((c) => c.to === MP && c.data === '0x' + SEL.getSellAndBuyPrices), JSON.stringify(evCalls.map((c) => c.to.slice(0, 6) + c.data.slice(0, 10))))
  const again = await fetchImpl(cfg.rpc, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: MULTICALL3, data: ev.calldata }, '0x' + ev.block_number.toString(16)] }) })
  check('...and calling it again returns return_data byte for byte', (await again.json()).result === ev.return_data)
  // Its oracle fails on the next run: no price, and the pool stays known (not set aside as unreadable).
  chain.table.delete(MP + ':0x' + SEL.getSellAndBuyPrices)
  const got2 = await readTokenOnchain(st, fetchImpl, LOW, { tokenUsd: 200 })
  check('its oracle failing: no reading for it, and the book keeps it as Metric', !got2.reads.has(MP) && st.book.pools[MP].decoder === 'metric_oracle' && !st.book.pools[MP].none_at)
  check('...and the read names it as a pool that cannot trade now', got2.down instanceof Set && got2.down.has(MP) && got2.down.size === 1 && got.down.size === 0)
  // The aggregator still lists it at its last price: that price is not the market's while the pool cannot trade.
  const OTHER = '0x' + 'd5'.repeat(20)
  const aggMP = { pairAddress: MP, dexId: 'metric', baseToken: { address: LOW }, quoteToken: { address: USDG }, priceUsd: '263', liquidity: { usd: 9e5 }, volume: { h24: 10 } }
  const aggOther = { pairAddress: OTHER, dexId: 'uniswap', baseToken: { address: LOW }, quoteToken: { address: USDG }, priceUsd: '201', liquidity: { usd: 5e4 }, volume: { h24: 10 } }
  const ref = { price_usd: 200 }
  const withOther = pegReading(LOW, ref, mergeOnchain(LOW, [aggMP, aggOther], got2.reads, new Set([USDG]), {}, got2.down), { referenceAssets: new Set([USDG]) })
  check('a Metric pool whose oracle is down gives no price: the token\'s other pool decides', withOther.dex_pool === OTHER && withOther.premium != null && Math.abs(withOther.premium - 0.005) < 1e-9 && withOther.pools.seen === 2 && withOther.pools.eligible === 1, JSON.stringify({ p: withOther.dex_pool, s: withOther.pools }))
  const alone = pegReading(LOW, ref, mergeOnchain(LOW, [aggMP], got2.reads, new Set([USDG]), {}, got2.down), { referenceAssets: new Set([USDG]) })
  check('...and when it is the only pool, no premium: no eligible pool, the pool still counted as seen', alone.premium === null && alone.premium_refused === 'no_eligible_pool' && alone.pools.seen === 1, JSON.stringify({ r: alone.premium_refused, seen: alone.pools.seen }))
  const before = pegReading(LOW, ref, mergeOnchain(LOW, [aggMP], got2.reads, new Set([USDG])), { referenceAssets: new Set([USDG]) })
  check('...where, without the chain\'s word, the aggregator\'s last price made the premium', before.premium != null && before.dex_pool === MP)
  const kept = mergeOnchain(LOW, [aggMP, aggOther], got2.reads, new Set([USDG]), {}, got2.down)
  check('only the pool that is down loses its price; the other is untouched', kept.length === 2 && kept[0]._down === true && kept[0].priceUsd === null && kept[1] === aggOther)
  check('a pool the chain priced is never set aside, whatever the set says', mergeOnchain(LOW, [aggMP], got.reads, new Set([USDG]), {}, new Set([MP]))[0].priceUsd === r.priceUsd)
  const merged = mergeOnchain(LOW, [{ pairAddress: MP, dexId: 'metric', baseToken: { address: LOW }, quoteToken: { address: USDG }, priceUsd: '263', liquidity: { usd: 9e5 }, volume: { h24: 10 } }], got.reads, new Set([USDG]))
  check('a Metric price read from the chain replaces the aggregator\'s, which stays as the cross-check', merged[0].priceUsd === r.priceUsd && merged[0]._crossPrice === 263 && merged[0]._onchain.decoder === 'metric_oracle')
}

console.log('a node behind the head')
{
  // A public RPC is several nodes at slightly different heights. The block is pinned PIN_BEHIND under the head, and a
  // node that has not reached it yet is asked again; anything else still fails at once.
  const RPC = 'https://rpc.lagging.example'
  const chain = fakeChain({ rpc: RPC })
  const TOKEN = '0x' + 'c1'.repeat(20)
  chain.erc20(TOKEN, 18)
  const fetchImpl = chain.fetch(async () => ({ ok: false, status: 404, json: async () => ({}) }))
  const one = [call(TOKEN, SEL.decimals)]
  const pin = await pinBlock(fetchImpl, RPC)
  check('the block is pinned PIN_BEHIND blocks under the head, with its own hash', PIN_BEHIND >= 2 && pin.number === chain.block && pin.hash === chain.hash && chain.log.heads === 1, JSON.stringify(pin))

  chain.notYet = 1
  const pinLate = await pinBlock(fetchImpl, RPC).catch((e) => ({ error: String(e.message) }))
  check('a node that answers the pinned block with null is asked again, and the pin holds', pinLate.number === chain.block && pinLate.hash === chain.hash && chain.notYet === 0, JSON.stringify(pinLate))
  chain.notYet = 0

  chain.notYet = NOT_YET_TRIES - 1
  const before = chain.log.calls
  const res = await multicall(fetchImpl, RPC, one, chain.block).catch((e) => ({ error: String(e.message) }))
  check('a call a lagging node answers "block not found" is asked again, and reads', res.length === 1 && res[0].success === true && chain.log.calls - before === NOT_YET_TRIES, JSON.stringify(res) + ' ' + (chain.log.calls - before))
  chain.notYet = 0

  chain.notYet = NOT_YET_TRIES
  let said = null
  try { await multicall(fetchImpl, RPC, one, chain.block) } catch (e) { said = String(e.message) }
  check('...but not without end: NOT_YET_TRIES answers of "not yet" fail the read, and say so', NOT_YET_TRIES <= 3 && /block not found/.test(String(said)) && chain.notYet === 0, String(said))

  chain.notYet = NOT_YET_TRIES
  let pinSaid = null
  try { await pinBlock(fetchImpl, RPC) } catch (e) { pinSaid = String(e.message) }
  check('...and a block that never reaches the node fails the pin as "block not found", naming the block', pinSaid === 'rpc: block not found: 0x' + chain.block.toString(16), String(pinSaid))

  for (const says of ['header not found', 'unknown block']) {
    chain.notYet = 1; chain.notYetSays = says
    const r = await multicall(fetchImpl, RPC, one, chain.block).catch((e) => ({ error: String(e.message) }))
    check(`...and so is one that says "${says}"`, r.length === 1 && r[0].success === true && chain.notYet === 0, JSON.stringify(r))
  }
  chain.notYet = 0; chain.notYetSays = 'block not found'

  // "Not yet" first, then something else: the something else is thrown, and not asked again.
  let tries = 0
  const thenReverts = async (url, init) => {
    tries++
    const error = tries === 1 ? { code: -32000, message: 'block not found: 0x1' } : { code: 3, message: 'execution reverted' }
    return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error }) }
  }
  const mixed = await multicall(thenReverts, RPC, one, chain.block).then(() => 'read', (e) => String(e.message))
  check('a "not yet" followed by another error throws that error, and asks no more', tries === 2 && /execution reverted/.test(mixed), `${tries} ${mixed}`)

  // A block read that fails with an error that has no message is not a node behind the head.
  let byNumber = 0
  const bare = async (url, init) => {
    const req = JSON.parse(init.body)
    if (req.params[0] === 'latest') return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result: { number: '0x100', hash: '0x' + 'ee'.repeat(32) } }) }
    byNumber++
    return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: -32603 } }) }
  }
  const bareSaid = await pinBlock(bare, RPC).then(() => 'pinned', (e) => String(e.message))
  check('...nor is a block read that fails with a bare error: asked once, and not called "block not found"', byNumber === 1 && bareSaid === 'rpc: no result', `${byNumber} ${bareSaid}`)

  chain.wrongNumber = true
  const wrong = await pinBlock(fetchImpl, RPC).then((b) => JSON.stringify(b), (e) => String(e.message))
  chain.wrongNumber = false
  check('a block that comes back with another number than the one asked for is not pinned', wrong === 'rpc: no block', wrong)

  let asked = 0
  const reverting = async (url, init) => { asked++; return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: 3, message: 'execution reverted' } }) } }
  let other = null
  try { await multicall(reverting, RPC, one, chain.block) } catch (e) { other = String(e.message) }
  check('any other error is not asked again', asked === 1 && /execution reverted/.test(String(other)), `${asked} ${other}`)

  chain.down = true
  let down = null, downAsked = 0
  const counted = async (url, init) => { downAsked++; return fetchImpl(url, init) }
  try { await multicall(counted, RPC, one, chain.block) } catch (e) { down = String(e.message) }
  check('...nor a node that is down', /503/.test(String(down)) && downAsked === 1, `${downAsked} ${down}`)
}

console.log('the RPC')
{
  check('the public RPC by default', rpcUrlOf('base', {}).url === ONCHAIN.base.rpc && rpcUrlOf('base', {}).label === 'public')
  const c = rpcUrlOf('robinhood', { STP_RPC_ROBINHOOD: 'https://example.invalid/key' })
  check('an env URL replaces it, and is only ever called "custom"', c.url === 'https://example.invalid/key' && c.label === 'custom')
}

console.log('batch groups: sized by tokens and by calls (node budget, 15.12)')
{
  const flat = (g) => JSON.stringify(g)
  check('at most maxTokens tokens a group', flat(batchGroups([5, 5, 5, 5, 5], { maxTokens: 2, maxCalls: 200 })) === flat([[0, 1], [2, 3], [4]]))
  check('...and at most maxCalls calls: a token never straddles two groups', flat(batchGroups([90, 90, 30, 10], { maxTokens: 20, maxCalls: 200 })) === flat([[0, 1], [2, 3]]))
  check('...a token above maxCalls alone is its own group', flat(batchGroups([10, 250, 10], { maxTokens: 20, maxCalls: 200 })) === flat([[0], [1], [2]]))
  check('...nothing in, nothing out; the default batch is 20 tokens', flat(batchGroups([])) === '[]' && BATCH_TOKENS === 20 && batchGroups(Array(45).fill(5)).length === 3)
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
