// evm/core/stocks/peg.test.mjs: the premium is DEX price over a TOKEN-unit reference, the multiplier is never
// applied twice, every null premium names its reason, and an issuer list is read whole or not at all.
//
// Run: node evm/core/stocks/peg.test.mjs

import fs from 'node:fs'
import { pegReading, eligiblePools, poolsConsensus, standsApart, DEXSCREENER_PAIR_CAP, PEG_REFUSALS, MAX_SOURCE_DISAGREEMENT, MAX_POOL_DISAGREEMENT, MIN_AGREEING_POOLS, MIN_VOTING_DEPTH_SHARE, MAX_PLAUSIBLE_RATIO, MAX_DEPTH_PER_DOLLAR_SIDE, dollarSideOf, countedDepth, poolSummary } from './peg.mjs'
import { POOL_SOURCES } from '../../../schemas/v2/enums.mjs'
import { readCoinbase, readRobinhood, COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from './registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  failures.push(line); console.log(line)
}
const near = (a, b) => a != null && Math.abs(a - b) < 1e-12

const T = '0x' + 'ab'.repeat(20)
const pair = (over = {}) => ({ pairAddress: '0x' + 'cd'.repeat(20), dexId: 'uniswap', baseToken: { address: T.toUpperCase().replace('0X', '0x') }, quoteToken: { symbol: 'USDC' }, priceUsd: '101', liquidity: { usd: 50_000 }, volume: { h24: 1234 }, ...over })

console.log('peg reading')
{
  const r = pegReading(T, { price_usd: 100 }, [pair()])
  check('premium is DEX price over the reference, minus one', near(r.premium, 0.01), String(r.premium))
  check('a reading with a premium has no refusal', r.premium_refused === null)
  check('the deepest pool is the one priced', r.dex_pool === '0x' + 'cd'.repeat(20) && r.dex_price_usd === 101)

  // A Coinbase NAV already carries the multiplier; so do Robinhood's tokenBid/tokenAsk. Applying it again would
  // invent a premium the size of the multiplier.
  const withMult = pegReading(T, { price_usd: 100, multiplier: 1.011 }, [pair({ priceUsd: '100' })])
  check('a token at its reference shows no premium whatever its multiplier', near(withMult.premium, 0), String(withMult.premium))

  const deep = pegReading(T, { price_usd: 100 }, [pair({ pairAddress: '0x' + '11'.repeat(20), priceUsd: '90', liquidity: { usd: 20_000 } }), pair({ pairAddress: '0x' + '22'.repeat(20), priceUsd: '102', liquidity: { usd: 900_000 } })])
  check('of two eligible pools the deeper one prices the token', near(deep.premium, 0.02) && deep.dex_pool === '0x' + '22'.repeat(20), JSON.stringify(deep))

  check('no reference → no_reference', pegReading(T, { price_usd: null }, [pair()]).premium_refused === 'no_reference')
  check('a zero reference is no reference', pegReading(T, { price_usd: 0 }, [pair()]).premium_refused === 'no_reference')
  check('a failed pair read → pairs_unavailable', pegReading(T, { price_usd: 100 }, null).premium_refused === 'pairs_unavailable')
  check('no pairs → no_pairs', pegReading(T, { price_usd: 100 }, []).premium_refused === 'no_pairs')
  check('a pool under the liquidity floor is not a price', pegReading(T, { price_usd: 100 }, [pair({ liquidity: { usd: 9_999 } })]).premium_refused === 'no_eligible_pool')
  check('a pool that does not hold the token is not its price', pegReading(T, { price_usd: 100 }, [pair({ baseToken: { address: '0x' + 'ee'.repeat(20) } })]).premium_refused === 'no_eligible_pool')
  // Our token on the QUOTE side: DexScreener's priceUsd is the base's price, priceNative the base in quote units.
  const qs = pegReading(T, { price_usd: 100 }, [pair({ baseToken: { address: '0x' + 'ee'.repeat(20), symbol: 'USDC' }, quoteToken: { address: T }, priceUsd: '1.0', priceNative: '0.0098', liquidity: { usd: 80_000 } })])
  check('a quote-side pool is priced by inversion: priceUsd / priceNative', qs.premium_refused === null && Math.abs(qs.dex_price_usd - 1 / 0.0098) < 1e-9 && Math.abs(qs.premium - (1 / 0.0098 / 100 - 1)) < 1e-12, JSON.stringify(qs))
  check('...and says which side it read, naming the other token', qs.pools.top[0].side === 'quote' && qs.pools.top[0].quote_symbol === 'USDC')
  const gq = pegReading(T, { price_usd: 100 }, [pair({ baseToken: { address: '0x' + 'ee'.repeat(20) }, quoteToken: { address: T }, priceUsd: '1', quotePriceUsd: 99, liquidity: { usd: 80_000 } })])
  check('a direct quote price (GeckoTerminal) wins over inversion', Math.abs(gq.dex_price_usd - 99) < 1e-12)
  const wide = pegReading(T, { price_usd: 100, bid: 97, ask: 103, spread: 0.06 }, [pair()])
  check('a reference quote wider than 1% refuses the premium, keeping the DEX price', wide.premium === null && wide.premium_refused === 'reference_spread_wide' && wide.dex_price_usd === 101)
  check('...and says whether the DEX price sits inside the quote', wide.dex_inside_quote === true)
  const crossed = pegReading(T, { price_usd: 100, bid: 101, ask: 99, spread: -0.02 }, [pair()])
  check('a crossed quote is refused too', crossed.premium_refused === 'reference_spread_wide' && crossed.dex_inside_quote === null)
  const tight = pegReading(T, { price_usd: 100, bid: 99.9, ask: 100.1, spread: 0.002 }, [pair()])
  check('a tight quote keeps the premium; the DEX price outside it is said', tight.premium_refused === null && tight.dex_inside_quote === false)
  // Robinhood Chain, 09.11: memecoins paired with a stock token. Read back out of them, DJT came to ~$990.
  const USD = '0x' + '5f'.repeat(20), MEME = '0x' + '77'.repeat(20)
  const refs = new Set([USD])
  const memePool = pair({ pairAddress: '0x' + '33'.repeat(20), baseToken: { address: MEME, symbol: 'IALI' }, quoteToken: { address: T }, priceUsd: '0.0001', priceNative: '0.0000001', liquidity: { usd: 5_000_000 } })
  const usdPool = pair({ pairAddress: '0x' + '44'.repeat(20), quoteToken: { address: USD, symbol: 'USDG' }, priceUsd: '4.1', liquidity: { usd: 40_000 } })
  const circ = pegReading(T, { price_usd: 4.095 }, [memePool, usdPool], { referenceAssets: refs })
  check('a pool against a memecoin does not price a stock token, however deep', circ.dex_pool === '0x' + '44'.repeat(20) && Math.abs(circ.premium - (4.1 / 4.095 - 1)) < 1e-12 && circ.pools.eligible === 1, JSON.stringify(circ))
  check('...on the base side too', pegReading(T, { price_usd: 4.095 }, [pair({ quoteToken: { address: MEME, symbol: 'GOO' }, priceUsd: '9' })], { referenceAssets: refs }).premium_refused === 'no_eligible_pool')
  check('...and a look-alike symbol is not the reference asset: the address is', pegReading(T, { price_usd: 4.095 }, [pair({ quoteToken: { address: MEME, symbol: 'USDG' }, priceUsd: '4.1' })], { referenceAssets: refs }).premium_refused === 'no_eligible_pool')
  check('a quote-side pool against the stable still prices it', pegReading(T, { price_usd: 100 }, [pair({ baseToken: { address: USD, symbol: 'USDG' }, quoteToken: { address: T }, priceUsd: '1', priceNative: '0.0099', liquidity: { usd: 80_000 } })], { referenceAssets: refs }).premium_refused === null)

  check('every refusal is one of the schema enum', ['no_reference', 'pairs_unavailable', 'no_pairs', 'no_eligible_pool', 'sources_disagree', 'pools_disagree', 'reference_spread_wide', 'implausible_vs_reference', 'pool_frozen'].every((x) => PEG_REFUSALS.includes(x)) && PEG_REFUSALS.length === 9 && PEG_REFUSALS[PEG_REFUSALS.length - 1] === 'pool_frozen')
  {
    const schema = JSON.parse(fs.readFileSync(new URL('../../../schemas/v2/stock-peg.schema.json', import.meta.url), 'utf8'))
    const inSchema = schema.properties.premium_refused.enum.filter((x) => x !== null)
    check('the refusals in schemas/v2/enums.mjs are the schema enum, in order', JSON.stringify(inSchema) === JSON.stringify([...PEG_REFUSALS]), JSON.stringify(inSchema))
    check('the pool sources in schemas/v2/enums.mjs are the schema enum', JSON.stringify(schema.properties.pools.properties.source.enum) === JSON.stringify([...POOL_SOURCES]))
  }

  // The chain and an aggregator both priced the deepest pool (scripts/stocks/onchain-pools.mjs mergeOnchain keeps the
  // aggregator's price as _crossPrice): past MAX_SOURCE_DISAGREEMENT neither is trusted.
  const agreeing = pegReading(T, { price_usd: 100 }, [pair({ priceUsd: '101', _crossPrice: 101.5 })])
  check('the chain and the aggregator within 2% keep the premium, at the chain\'s price', agreeing.premium_refused === null && agreeing.dex_price_usd === 101)
  const apart = pegReading(T, { price_usd: 100 }, [pair({ priceUsd: '101', _crossPrice: 110 })])
  check('the chain and the aggregator more than 2% apart refuse the premium as sources_disagree', apart.premium === null && apart.premium_refused === 'sources_disagree' && apart.dex_price_usd === 101, JSON.stringify(apart.premium_refused))
  check('...the threshold is 2%', MAX_SOURCE_DISAGREEMENT === 0.02)
  check('a pool only one source priced is not a disagreement', pegReading(T, { price_usd: 100 }, [pair({ priceUsd: '101', _crossPrice: null })]).premium_refused === null)
  const missing = pegReading(T, { price_usd: null }, [pair({ priceUsd: '101', _crossPrice: 150 })])
  check('no reference is still decided first', missing.premium_refused === 'no_reference')
  check('the deepest pair is handed back for the evidence', apart._best && apart._best._crossPrice === 110)

  // The deepest pool against the token's other pools (MAX_POOL_DISAGREEMENT): a deepest pool an aggregator alone priced,
  // apart from every pool of a group the others form, is a misread pool, not the market (04.12, Robinhood Chain). Narrowed
  // after an outside review (05.12): chain-read pools are never outvoted, one stray pool neither starts nor stops it.
  {
    const at = (n, priceUsd, usd, over = {}) => pair({ pairAddress: '0x' + String(n).repeat(40), priceUsd: String(priceUsd), liquidity: { usd }, ...over })
    const R = { price_usd: 100 }
    const lone = pegReading(T, R, [at(1, 150, 600_000), at(2, 100.2, 500_000), at(3, 99.9, 250_000), at(4, 100.1, 60_000)])
    check('a deepest pool apart from the others, which agree, refuses the premium as pools_disagree', lone.premium === null && lone.premium_refused === 'pools_disagree', JSON.stringify(lone.premium_refused))
    check("...and keeps the deepest pool's price and address in the answer", lone.dex_price_usd === 150 && lone.dex_pool === '0x' + '1'.repeat(40))
    check('...on the low side too', pegReading(T, R, [at(1, 55, 600_000), at(2, 100.2, 500_000), at(3, 99.9, 250_000)]).premium_refused === 'pools_disagree')
    check('a deepest pool the chain read is never outvoted by other pools', pegReading(T, R, [at(1, 150, 600_000, { _onchain: { decoder: 'slot0' } }), at(2, 100.2, 500_000), at(3, 99.9, 250_000)]).premium_refused === null)
    const depeg = pegReading(T, R, [at(1, 150, 600_000), at(2, 149.5, 500_000), at(3, 150.4, 250_000)])
    check('a real depeg moves every pool: the others agree with the deepest one and the premium stands, however large', depeg.premium_refused === null && near(depeg.premium, 0.5), JSON.stringify(depeg.premium_refused))
    check('one other pool cannot outvote the deepest: one against one is not a consensus', pegReading(T, R, [at(1, 150, 600_000), at(2, 100, 500_000)]).premium_refused === null && MIN_AGREEING_POOLS === 2)
    check('other pools that disagree among themselves decide nothing', pegReading(T, R, [at(1, 150, 600_000), at(2, 100, 500_000), at(3, 120, 250_000)]).premium_refused === null)
    check('one stray pool does not switch the rule off: the group is the majority', pegReading(T, R, [at(1, 150, 600_000), at(2, 100, 500_000), at(3, 100.1, 250_000), at(4, 103, 20_000)]).premium_refused === 'pools_disagree')
    check('...but a group that is not more than half of the voters decides nothing', pegReading(T, R, [at(1, 150, 600_000), at(2, 100, 500_000), at(3, 100.1, 250_000), at(4, 120, 20_000), at(5, 130, 20_000)]).premium_refused === null)
    check('two floor-level pools cannot outvote a deep one: the group must hold a quarter of its depth', pegReading(T, R, [at(1, 150, 600_000), at(2, 100, 10_001), at(3, 100.1, 10_001)]).premium_refused === null && MIN_VOTING_DEPTH_SHARE === 0.25)
    check('...a group with a quarter of its depth does', pegReading(T, R, [at(1, 150, 600_000), at(2, 100, 100_000), at(3, 100.1, 50_000)]).premium_refused === 'pools_disagree')
    const nearOne = pegReading(T, R, [at(1, 103.5, 600_000), at(2, 100, 500_000), at(3, 101.9, 500_000)])
    check('the deepest pool must be apart from every pool of the group, not only from its median', nearOne.premium_refused === null && near(nearOne.premium, 0.035), JSON.stringify(nearOne.premium_refused))
    check('the threshold is 2%: just inside keeps the premium', pegReading(T, R, [at(1, 101.99, 600_000), at(2, 100, 500_000), at(3, 100, 250_000)]).premium_refused === null)
    check('...just past it refuses', pegReading(T, R, [at(1, 102.01, 600_000), at(2, 100, 500_000), at(3, 100, 250_000)]).premium_refused === 'pools_disagree' && MAX_POOL_DISAGREEMENT === 0.02)
    check('a pool under the liquidity floor has no vote', pegReading(T, R, [at(1, 150, 600_000), at(2, 100, 9_000), at(3, 100, 9_000)]).premium_refused === null)
    check("the deepest pool's own address among the others is not a voter", pegReading(T, R, [at(1, 150, 600_000), at(1, 100.5, 600_000), at(2, 100, 500_000)]).premium_refused === null)
    check('a pool listed twice votes once', pegReading(T, R, [at(1, 150, 600_000), at(2, 100, 500_000), at(2, 100, 500_000)]).premium_refused === null)
    check('a voter whose own two sources disagree does not vote', pegReading(T, R, [at(1, 150, 600_000), at(2, 100, 500_000), at(3, 100, 250_000, { _crossPrice: 140 })]).premium_refused === null)
    check('the chain and the aggregator disagreeing on the deepest pool is still sources_disagree', pegReading(T, R, [at(1, 150, 600_000, { _crossPrice: 100 }), at(2, 100, 500_000), at(3, 100, 250_000)]).premium_refused === 'sources_disagree')
    check('a wide quote keeps its own name: pools_disagree is decided last', pegReading(T, { price_usd: 100, spread: 0.05 }, [at(1, 150, 600_000), at(2, 100, 500_000), at(3, 100, 250_000)]).premium_refused === 'reference_spread_wide')
    check('...and so does a pool that cannot be this token\'s', pegReading(T, R, [at(1, 900, 600_000), at(2, 100, 500_000), at(3, 100, 250_000)]).premium_refused === 'implausible_vs_reference')
    check('no reference is still decided before the pools', pegReading(T, { price_usd: null }, [at(1, 150, 600_000), at(2, 100, 500_000), at(3, 100, 250_000)]).premium_refused === 'no_reference')
    const g = poolsConsensus([{ pairAddress: 'a', _price: 99, liquidity: { usd: 10 } }, { pairAddress: 'b', _price: 100, liquidity: { usd: 20 } }, { pairAddress: 'c', _price: 98.5, liquidity: { usd: 30 } }])
    check('consensus: the group is every pool within 2% of each other, sorted, with its depth', g && JSON.stringify(g.prices) === '[98.5,99,100]' && g.depth_usd === 60 && g.voters === 3, JSON.stringify(g))
    check('consensus: a pool without a price does not count', JSON.stringify(poolsConsensus([{ _price: 100 }, { _price: 101 }, { _price: null }])?.prices) === '[100,101]')
    check('consensus: two groups of one size are no majority', JSON.stringify(poolsConsensus([{ pairAddress: 'a', _price: 100, liquidity: { usd: 1 } }, { pairAddress: 'b', _price: 100, liquidity: { usd: 1 } }, { pairAddress: 'c', _price: 200, liquidity: { usd: 5 } }, { pairAddress: 'd', _price: 200, liquidity: { usd: 5 } }, { pairAddress: 'e', _price: 300, liquidity: { usd: 1 } }])) === 'null')
    check('consensus: fewer than two pools is none', poolsConsensus([{ _price: 100 }]) === null && poolsConsensus([]) === null && poolsConsensus(null) === null)
    check('consensus: 2% apart is one group, a hair over is not', poolsConsensus([{ _price: 100 }, { _price: 101.99 }]) !== null && poolsConsensus([{ _price: 100 }, { _price: 102.01 }]) === null)
    check('standsApart: no deepest pool, or one without a price, is never apart', standsApart(null, []) === false && standsApart({ _price: null }, [{ _price: 1 }, { _price: 1 }]) === false)
    check('standsApart: a deepest pool without a depth is never judged (the rule never hides on a missing figure)', standsApart({ pairAddress: 'z', _price: 150 }, [{ pairAddress: 'a', _price: 100, liquidity: { usd: 1 } }, { pairAddress: 'b', _price: 100, liquidity: { usd: 1 } }]) === false)
  }

  const capped = pegReading(T, { price_usd: 100 }, Array.from({ length: DEXSCREENER_PAIR_CAP }, () => pair()))
  check('exactly the source cap of pairs is marked capped', capped.pools.capped === true && capped.pools.seen === DEXSCREENER_PAIR_CAP)
  check('the row keeps at most five pools', capped.pools.top.length === 5 && capped.pools.eligible === DEXSCREENER_PAIR_CAP)
  check('eligible pools match the address in any case', eligiblePools(T.toUpperCase().replace('0X', '0x'), [pair()]).length === 1)
}

console.log('registries')
const fakeFetch = (routes) => async (url) => {
  const u = String(url)
  for (const [k, v] of Object.entries(routes)) {
    if (u.startsWith(k)) {
      const r = typeof v === 'function' ? v(u) : v
      if (r instanceof Error) throw r
      return { ok: r.status == null || r.status < 400, status: r.status ?? 200, json: async () => r.body }
    }
  }
  return { ok: false, status: 404, json: async () => ({}) }
}
{
  let call = 0
  const pages = fakeFetch({
    [COINBASE_URL]: (u) => {
      call++
      if (!u.includes('page_token')) return { body: { tokens: [{ contract_address: '0x' + 'AA'.repeat(20), symbol: 'NVDAc', isin: 'US1', multiplier: '1.011', nav_price: '180.5', nav_price_updated_at: '2026-11-07T20:00:00Z', total_supply: '12' }], next_page_token: 'p2' } }
      return { body: { tokens: [{ contract_address: '0x' + 'bb'.repeat(20), symbol: 'XYZc', multiplier: '1' }] } }
    },
  })
  const cb = await readCoinbase(pages, { chainId: 8453 })
  check('coinbase: every page is read', cb.length === 2 && call === 2)
  check('coinbase: addresses are lower-cased', cb[0].address === '0x' + 'aa'.repeat(20))
  check('coinbase: the reference is the NAV, total return', cb[0].reference.kind === 'nav_total_return' && cb[0].reference.price_usd === 180.5)
  check('coinbase: an absent NAV is null, not zero', cb[1].reference.price_usd === null)
  check('coinbase: an absent supply means not minted', cb[0].supplied === true && cb[1].supplied === false)

  let threw = false
  try { await readCoinbase(fakeFetch({ [COINBASE_URL]: (u) => (u.includes('page_token') ? { status: 503, body: {} } : { body: { tokens: [{ contract_address: '0x' + 'aa'.repeat(20) }], next_page_token: 'p2' } }) }), { chainId: 8453 }) } catch (_) { threw = true }
  check('coinbase: a failed second page throws instead of returning half a list', threw)
}
{
  // A full page with no cursor (09.12): read again at the smaller page, cursor by cursor, and kept only when both agree.
  const addr = (i) => '0x' + i.toString(16).padStart(40, '0')
  const all = Array.from({ length: 500 }, (_, i) => ({ contract_address: addr(i + 1) }))
  // A page of at most 500; a cursor while more follow, except at a page of 500 on a server that drops it there (cut).
  const served = (list, cut = false) => (u) => {
    const q = new URL(u), size = Math.min(Number(q.searchParams.get('page_size')), 500), from = Number(q.searchParams.get('page_token') || 0)
    const more = from + size < list.length && !(cut && size === 500)
    return { body: { tokens: list.slice(from, from + size), ...(more ? { next_page_token: String(from + size) } : {}) } }
  }
  const exact = await readCoinbase(fakeFetch({ [COINBASE_URL]: served(all) }), { chainId: 8453 })
  check('coinbase: a list of exactly one full page, the same both ways, is kept, and offers no one-page recipe', exact.length === 500 && exact.pages === 5)
  // A server that caps a page at 500 and names no cursor past it, while its smaller pages do: the list was cut.
  const longer = [...all, ...Array.from({ length: 30 }, (_, i) => ({ contract_address: addr(1000 + i) }))]
  let cut = null
  try { await readCoinbase(fakeFetch({ [COINBASE_URL]: served(longer, true) }), { chainId: 8453 }) } catch (e) { cut = e.message }
  check('coinbase: a full page with no cursor that the smaller read outgrows throws list_may_be_cut, never half a list', /list_may_be_cut/.test(String(cut)), cut)
}
{
  const assets = { assets: [
    { tokenSymbol: 'NVDA', isin: 'US67066G1040', currentMultiplier: '1.001148322800714293', pendingMultiplier: '', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: '0x' + 'CC'.repeat(20) }] },
    { tokenSymbol: 'ELSE', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 1, contractAddress: '0x' + 'dd'.repeat(20) }] },
  ] }
  const quotes = { quotes: [{ tokenSymbol: 'NVDA', bid: '190', ask: '191', tokenBid: '190.2', tokenAsk: '190.4', isTradingHalt: false, generatedAt: '2026-11-08T12:00:00Z' }] }
  const rh = await readRobinhood(fakeFetch({ [ROBINHOOD_ASSETS_URL]: { body: assets }, [ROBINHOOD_PRICES_URL]: { body: quotes } }), { chainId: 4663 })
  check('robinhood: only deployments on chain 4663 are listed', rh.length === 1 && rh[0].address === '0x' + 'cc'.repeat(20))
  check('robinhood: the reference is the TOKEN bid/ask mid, not the share bid/ask', near(rh[0].reference.price_usd, 190.3), String(rh[0].reference.price_usd))
  check('robinhood: the bid and ask kept beside it are the token ones too', rh[0].reference.bid === 190.2 && rh[0].reference.ask === 190.4)
  check('robinhood: the multiplier is recorded, an empty pending one is null', near(rh[0].multiplier, 1.001148322800714) && rh[0].multiplier_pending === null)
  check('robinhood: the halt flag is carried', rh[0].reference.halted === false)
  check('robinhood: the spread is recorded as (ask - bid) / mid', Math.abs(rh[0].reference.spread - 0.2 / 190.3) < 1e-12)
  check('robinhood: the server time is kept apart as quoted_at', rh[0].reference.quoted_at === '2026-11-08T12:00:00.000Z')
  const noToken = await readRobinhood(fakeFetch({ [ROBINHOOD_ASSETS_URL]: { body: { assets: [{ ...assets.assets[0], currentMultiplier: '2' }] } }, [ROBINHOOD_PRICES_URL]: { body: { quotes: [{ tokenSymbol: 'NVDA', bid: '100', ask: '101', isTradingHalt: false, generatedAt: '2026-11-08T12:00:00Z' }] } } }), { chainId: 4663 })
  check('robinhood: without tokenBid/tokenAsk the share quote is scaled by the multiplier', noToken[0].reference.bid === 200 && noToken[0].reference.ask === 202)
  // One token side missing: both sides from the share quote, never a token bid beside a scaled share ask.
  const halfToken = await readRobinhood(fakeFetch({ [ROBINHOOD_ASSETS_URL]: { body: { assets: [{ ...assets.assets[0], currentMultiplier: '2' }] } }, [ROBINHOOD_PRICES_URL]: { body: { quotes: [{ tokenSymbol: 'NVDA', bid: '100', ask: '101', tokenBid: '150', isTradingHalt: false, generatedAt: '2026-11-08T12:00:00Z' }] } } }), { chainId: 4663 })
  check('robinhood: with one token side missing both sides come from the share quote, scaled', halfToken[0].reference.bid === 200 && halfToken[0].reference.ask === 202, JSON.stringify(halfToken[0].reference))
  const halfAsk = await readRobinhood(fakeFetch({ [ROBINHOOD_ASSETS_URL]: { body: { assets: [{ ...assets.assets[0], currentMultiplier: '2' }] } }, [ROBINHOOD_PRICES_URL]: { body: { quotes: [{ tokenSymbol: 'NVDA', bid: '100', ask: '101', tokenAsk: '250', isTradingHalt: false, generatedAt: '2026-11-08T12:00:00Z' }] } } }), { chainId: 4663 })
  check('robinhood: ...and so with the other side missing', halfAsk[0].reference.bid === 200 && halfAsk[0].reference.ask === 202, JSON.stringify(halfAsk[0].reference))
  const halfNoMult = await readRobinhood(fakeFetch({ [ROBINHOOD_ASSETS_URL]: { body: { assets: [{ ...assets.assets[0], currentMultiplier: '0' }] } }, [ROBINHOOD_PRICES_URL]: { body: { quotes: [{ tokenSymbol: 'NVDA', bid: '100', ask: '101', tokenBid: '150', isTradingHalt: false, generatedAt: '2026-11-08T12:00:00Z' }] } } }), { chainId: 4663 })
  check('robinhood: one token side and no multiplier to scale the share: no side at all, no mid', halfNoMult[0].reference.bid == null && halfNoMult[0].reference.ask == null && halfNoMult[0].reference.mid == null, JSON.stringify(halfNoMult[0].reference))

  const noPrices = await readRobinhood(fakeFetch({ [ROBINHOOD_ASSETS_URL]: { body: assets }, [ROBINHOOD_PRICES_URL]: { status: 500, body: {} } }), { chainId: 4663 })
  check('robinhood: prices down → the list stands, the reference is null', noPrices.length === 1 && noPrices[0].reference.price_usd === null)
  let threw = false
  try { await readRobinhood(fakeFetch({ [ROBINHOOD_ASSETS_URL]: { status: 500, body: {} } }), { chainId: 4663 }) } catch (_) { threw = true }
  check('robinhood: a failed asset list throws', threw)
}

{
  let threw = false
  try { await readCoinbase(async () => ({ ok: true, status: 200, json: async () => ({ tokens: [] }) })) } catch (_) { threw = true }
  check('a reader without a chain id refuses rather than guessing a chain', threw)
}

console.log('a pool that cannot be this token')
{
  // The real one, 16.11: a pool priced a token at $341.44 while its issuer quoted $4.355, and we recorded a premium
  // of 7740%. Every gate before this one asks whether the POOL is sound (deep enough, two sources agreeing, a sane
  // issuer spread); a deep pool for the wrong asset passes all of them. This gate asks whether the two prices can be
  // the same thing at all.
  const POOL = '0x' + 'ef'.repeat(20)
  const pool = (priceUsd) => [pair({ pairAddress: POOL, priceUsd: String(priceUsd), liquidity: { usd: 500_000 } })]
  const ref = (price) => ({ price_usd: price })
  const real = pegReading(T, ref(4.355), pool(341.44))
  check('the reading that started this is refused, with both prices kept', real.premium === null && real.premium_refused === 'implausible_vs_reference' && real.dex_price_usd === 341.44, JSON.stringify({ r: real.premium_refused, p: real.dex_price_usd }))
  // Decimals and same-symbol coins land orders of magnitude out, on either side.
  check('...and so does a pool a hundred times under the issuer price', pegReading(T, ref(400), pool(4)).premium_refused === 'implausible_vs_reference')
  // The bound is a ratio, and it is not a safety rail against bad news: a real depeg must still be reported.
  const wild = pegReading(T, ref(100), pool(180))
  check('a token trading at nearly twice the issuer price is still a premium, however alarming', wild.premium_refused === null && Math.abs(wild.premium - 0.8) < 1e-9, JSON.stringify(wild.premium))
  const half = pegReading(T, ref(100), pool(40))
  check('...and so is one at 40% of it', half.premium_refused === null && Math.abs(half.premium + 0.6) < 1e-9, JSON.stringify(half.premium))
  // The edges of the bound itself, from the constant rather than from a number copied here.
  const edgeIn = pegReading(T, ref(100), pool(100 * MAX_PLAUSIBLE_RATIO))
  const edgeOut = pegReading(T, ref(100), pool(100 * MAX_PLAUSIBLE_RATIO * 1.000001))
  check('exactly at the bound is still a premium; past it is not', edgeIn.premium_refused === null && edgeOut.premium_refused === 'implausible_vs_reference', JSON.stringify({ in: edgeIn.premium_refused, out: edgeOut.premium_refused }))
  const lowIn = pegReading(T, ref(100), pool(100 / MAX_PLAUSIBLE_RATIO))
  check('...and the same on the low side, because the bound is a ratio both ways', lowIn.premium_refused === null && pegReading(T, ref(100), pool(100 / MAX_PLAUSIBLE_RATIO / 1.000001)).premium_refused === 'implausible_vs_reference')
  check('the bound is wide enough that no honest market move meets it', MAX_PLAUSIBLE_RATIO >= 3)
  // The refusal is not a silence: the pool price is what lets a reader see the mismatch for themselves.
  check('a refused reading still carries the pool price and the pool', real.dex_price_usd === 341.44 && real.dex_pool === POOL)
}

console.log('a pool counts no deeper than twice its dollar side (methodology review, 07.12)')
{
  const P1 = '0x' + '11'.repeat(20), P2 = '0x' + '22'.repeat(20), USDC = '0x' + '0c'.repeat(20)
  // DexScreener gives each token's amount in the pool: with the stock token as the base, the quote is the dollar side.
  // A pool of $1,000,000 that holds $1,000 of USDC and the rest in the stock token, priced far off.
  const oneSided = pair({ pairAddress: P1, priceUsd: '130', priceNative: '130', quoteToken: { address: USDC, symbol: 'USDC' }, liquidity: { usd: 1_000_000, base: 7_684, quote: 1_000 } })
  const balanced = pair({ pairAddress: P2, priceUsd: '100.5', priceNative: '100.5', quoteToken: { address: USDC, symbol: 'USDC' }, liquidity: { usd: 200_000, base: 995, quote: 100_000 } })
  check("the dollar side of a pool with the stock token as base: the quote amount at the quote's dollar price", near(dollarSideOf(T, oneSided), 1_000))
  check('the counted depth of a one-sided pool is twice its dollar side', countedDepth(T, oneSided) === 2_000 && MAX_DEPTH_PER_DOLLAR_SIDE === 2)
  check('a balanced pool keeps its depth', countedDepth(T, balanced) === 200_000)
  const r = pegReading(T, { price_usd: 100 }, [oneSided, balanced])
  check('a one-sided pool no longer sets the premium: the balanced one does', r.dex_pool === P2 && near(r.premium, 0.005), JSON.stringify({ pool: r.dex_pool, premium: r.premium }))
  check('...and it is not even eligible, under the floor on its dollars', r.pools.eligible === 1 && r.pools.top.length === 1)
  check('the depth reported is the counted one, with the dollar side beside it', r.pools.top[0].liquidity_usd === 200_000 && near(r.pools.top[0].dollar_side_usd, 100_000))
  // The stock token as the quote: the base is the dollar side, at the base's own dollar price.
  const asQuote = pair({ pairAddress: P1, baseToken: { address: USDC, symbol: 'USDC' }, quoteToken: { address: T, symbol: 'NVDA' }, priceUsd: '1', priceNative: '0.01', liquidity: { usd: 500_000, base: 30_000, quote: 4_700 } })
  check("the dollar side of a pool with the stock token as quote: the base amount at the base's price", near(dollarSideOf(T, asQuote), 30_000) && countedDepth(T, asQuote) === 60_000)
  // The chain's balances, where it read the pool, say it before any aggregator.
  const chainRead = { ...oneSided, liquidity: { usd: 900_000 }, _onchain: { dollarSideUsd: 40_000, liquidityUsd: 900_000 } }
  check("the chain's dollar side comes first", dollarSideOf(T, chainRead) === 40_000 && countedDepth(T, chainRead) === 80_000)
  // GeckoTerminal gives one figure for the whole pool: no dollar side, the figure stands, as before.
  const gecko = pair({ pairAddress: P1, liquidity: { usd: 300_000 } })
  check("with no source for the dollar side, the source's depth stands", dollarSideOf(T, gecko) === null && countedDepth(T, gecko) === 300_000)
  check('...and the summary says the dollar side is unknown', poolSummary(eligiblePools(T, [gecko])[0]).dollar_side_usd === null)
  // A depth never grows from the cap.
  const dollarHeavy = pair({ pairAddress: P1, priceUsd: '100', priceNative: '100', liquidity: { usd: 50_000, base: 10, quote: 49_000 } })
  check('a pool mostly of dollars keeps its own figure, never more', countedDepth(T, dollarHeavy) === 50_000)
  // Pool life still follows both sides: eligiblePools keeps the source's liquidity on the pair.
  const kept = eligiblePools(T, [oneSided], 0)[0]
  check("eligiblePools keeps the source's liquidity and adds the counted depth beside it", kept.liquidity.usd === 1_000_000 && kept._depth === 2_000)
  // The deepest pool is judged against the token's other pools by counted depth too.
  const others = [1, 2, 3].map((i) => ({ pairAddress: '0x' + String(i).repeat(40), _price: 100, liquidity: { usd: 30_000 } }))
  check('pools_disagree weighs a deepest pool by its counted depth', standsApart({ pairAddress: P1, _price: 130, liquidity: { usd: 1_000_000 }, _depth: 2_000 }, others) === true && standsApart({ pairAddress: P1, _price: 130, liquidity: { usd: 1_000_000 } }, others) === false)
  // ...and the other pools vote with theirs: three pools of the stock token alone do not outvote a balanced deepest one.
  const lopsided = [1, 2, 3].map((i) => ({ pairAddress: '0x' + String(i).repeat(40), _price: 100, liquidity: { usd: 300_000 }, _depth: 1_000 }))
  check('the other pools vote with their counted depth', standsApart({ pairAddress: P1, _price: 130, liquidity: { usd: 20_000 }, _depth: 20_000 }, lopsided) === false)
  // Two pools above the floor: the one with more in total but fewer dollars is not the deepest.
  const heavy = pair({ pairAddress: P1, priceUsd: '130', priceNative: '130', quoteToken: { address: USDC, symbol: 'USDC' }, liquidity: { usd: 1_000_000, base: 7_538, quote: 20_000 } })
  const both = pegReading(T, { price_usd: 100 }, [heavy, balanced])
  check('of two eligible pools the deeper by counted depth prices the token', both.dex_pool === P2 && both.pools.eligible === 2 && both.pools.top[1].liquidity_usd === 40_000, JSON.stringify({ pool: both.dex_pool, top: both.pools.top.map((t) => t.liquidity_usd) }))
}

console.log('a frozen pool sets no premium alone (peg audit follow-up, 12.12)')
{
  const P1 = '0x' + '11'.repeat(20), P2 = '0x' + '22'.repeat(20), P3 = '0x' + '33'.repeat(20)
  const frozen = { since: '2026-12-10T09:00:00.000Z', frozen: true }, live = { since: '2026-12-10T15:00:00.000Z', frozen: false }
  const one = [pair({ pairAddress: P1, priceUsd: '105', liquidity: { usd: 500_000 } })]
  const r = pegReading(T, { price_usd: 100 }, one, { still: new Map([[P1, frozen]]) })
  check('a frozen deepest pool with no other pool refuses the premium as pool_frozen, its price kept', r.premium === null && r.premium_refused === 'pool_frozen' && r.dex_price_usd === 105 && r.dex_pool === P1, JSON.stringify(r))
  check('...and its row says since when it stood still, and that it is frozen', r.pools.top[0].still_since === frozen.since && r.pools.top[0].frozen === true)
  const notYet = pegReading(T, { price_usd: 100 }, one, { still: new Map([[P1, { since: frozen.since, frozen: false }]]) })
  check('a still pool not (yet) frozen keeps its premium', notYet.premium_refused === null && near(notYet.premium, 0.05) && notYet.pools.top[0].frozen === false)
  check('without a still map (an older recorder, a test) nothing changes and no field is added', pegReading(T, { price_usd: 100 }, one).premium_refused === null && !('frozen' in pegReading(T, { price_usd: 100 }, one).pools.top[0]))
  const two = [...one, pair({ pairAddress: P2, priceUsd: '104', liquidity: { usd: 40_000 } })]
  check('a live pool within 2% of the frozen one backs it: the premium stands', pegReading(T, { price_usd: 100 }, two, { still: new Map([[P1, frozen], [P2, live]]) }).premium_refused === null)
  check('...a live pool with no still entry backs it too', pegReading(T, { price_usd: 100 }, two, { still: new Map([[P1, frozen]]) }).premium_refused === null)
  const far = [...one, pair({ pairAddress: P2, priceUsd: '100.5', liquidity: { usd: 40_000 } })]
  check('a live pool more than 2% away does not back it: pool_frozen', pegReading(T, { price_usd: 100 }, far, { still: new Map([[P1, frozen], [P2, live]]) }).premium_refused === 'pool_frozen')
  const allFrozen = [...two, pair({ pairAddress: P3, priceUsd: '105', liquidity: { usd: 30_000 } })]
  check('other frozen pools do not back it, however close', pegReading(T, { price_usd: 100 }, allFrozen, { still: new Map([[P1, frozen], [P2, frozen], [P3, frozen]]) }).premium_refused === 'pool_frozen')
  check('a frozen pool that is not the deepest changes nothing', pegReading(T, { price_usd: 100 }, two, { still: new Map([[P2, frozen]]) }).premium_refused === null)
  check('it is decided last: a wide quote keeps its own name', pegReading(T, { price_usd: 100, spread: 0.05 }, one, { still: new Map([[P1, frozen]]) }).premium_refused === 'reference_spread_wide')
  check('...and an implausible pool keeps its own', pegReading(T, { price_usd: 10 }, one, { still: new Map([[P1, frozen]]) }).premium_refused === 'implausible_vs_reference')
}


console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
