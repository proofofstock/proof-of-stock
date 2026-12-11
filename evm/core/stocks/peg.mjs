// evm/core/stocks/peg.mjs: how far a tokenized stock's DEX price sits from its issuer's reference price.
//
// Pure. The recorder (scripts/stocks/stock-peg.mjs) feeds it an issuer record and the DEX pairs it read, and writes
// what comes back. Nothing here fetches.
//
// ⚠ NEVER MULTIPLY BY THE MULTIPLIER HERE. Both references this module accepts are already in TOKEN units:
//   - Coinbase (Base): `nav_price` is a Chainlink total-return value, the corporate-action multiplier already in it;
//   - Robinhood: `tokenBid` / `tokenAsk` are the share's bid/ask already scaled to one token. The plain `bid` / `ask`
//     beside them are the SHARE's prices and are not a reference for a token, so the recorder does not read them.
// A token whose multiplier is 1.011 would otherwise show a 1.1% premium that is pure arithmetic. The multiplier is
// still recorded on every row, so a reader can see it, it is just never applied twice.
//
// ⚠ A STALE REFERENCE IS RECORDED, NOT REFUSED. Feeds hold their last value while the exchange is closed, and how the
// DEX price drifts against that held value over a weekend or a holiday is exactly what this series is for. So the
// row carries the reference's age and the premium against it; whether that age is too old is the READER's decision,
// made per question. Only a reference that is missing is a refusal.

export const MIN_POOL_LIQUIDITY_USD = 10_000
/**
 * A pool counts no deeper than this many times its dollar side: the stablecoin or WETH it holds, in dollars.
 *
 * A pool's depth is both its sides, the stock token valued at the issuer's price. A pool that holds almost nothing but
 * the stock token, whether its owner put in one side only or the price has left its range, read as deep, became the
 * deepest pool, and its price was the premium; its depth was the passport's `liquidity_usd` and `check_before_buy`'s
 * `min_liquidity` (methodology review, 07.12). Its price is where buying starts, and almost nothing can be sold into it.
 * Twice the dollar side is what a balanced pool with that many dollars would hold, so a balanced pool keeps its depth
 * and a one-sided one counts for its dollars. Applied where a pool is chosen and its depth reported (eligiblePools,
 * poolSummary); a pool's life (pool-life.mjs) still follows both sides, as it always has. Where no source says what the
 * dollar side holds (GeckoTerminal gives one figure for the pool), the depth is the source's, as before. A constant we
 * choose, not a measurement.
 */
export const MAX_DEPTH_PER_DOLLAR_SIDE = 2
// A reference quote wider than this (ask − bid over mid), or crossed, is too loose to judge an on-chain price against.
// Measured 08-09.11: Robinhood's weekend quotes run several percent wide, so a mid against them reads as a gap that is
// mostly the quote's own spread.
export const MAX_REFERENCE_SPREAD = 0.01
export const TOP_POOLS = 5
// DexScreener's token-pairs endpoint returns at most this many pairs: a token that shows exactly this many may have more.
export const DEXSCREENER_PAIR_CAP = 30
// When the chain and an aggregator both price the deepest pool and their prices for the token differ by more than this,
// neither is trusted and the premium is refused (sources_disagree). Measured 12.11 over every eligible pool: at most 0.2%
// for pools with their own contract, 1% for one Uniswap v4 pool. A default the owner may still change; Infinity turns it off.
export const MAX_SOURCE_DISAGREEMENT = 0.02

/**
 * When the deepest pool's price rests on an aggregator alone and stands apart from the token's other pools, which agree
 * among themselves, that price is not the market's for the token, and the premium is refused (pools_disagree).
 *
 * Found 04.12 on Robinhood Chain: a token's deepest pool was of a kind the chain reader cannot decode, so its price was
 * the aggregator's alone, with nothing to cross-check it, and that price sat far from the issuer's, both ways, while the
 * token's other pools agreed with the issuer. A gap that wide between pools of one token on one chain does not outlive a
 * block in a real market: it is a misread pool, and the premium it gives is not the token's.
 *
 * Narrow on purpose (outside review, 05.12), because a pool's price moves only when someone trades in it, so other pools
 * can lag a real move, and anyone can open pools:
 *   - only a deepest pool the chain did NOT read is judged: a price read from the chain is the pool's own state, and is
 *     never outvoted by other pools;
 *   - the voters are the other eligible pools, each address once, minus any whose own two sources disagree;
 *   - they must form one group within MAX_POOL_DISAGREEMENT of each other, of at least MIN_AGREEING_POOLS pools, holding
 *     more than half of the voters and at least MIN_VOTING_DEPTH_SHARE of the deepest pool's depth: one stray pool
 *     neither starts nor stops the rule, and a couple of floor-level pools cannot outvote a deep one;
 *   - the deepest pool must be more than MAX_POOL_DISAGREEMENT from EVERY pool of that group, not only from its median;
 *   - it is decided last, so a more specific refusal (a wide quote, a pool that cannot be this token's) keeps its name.
 * What it never hides: a real depeg moves the other pools too, the group then sits with the deepest one, and the premium
 * is reported however large.
 */
export const MAX_POOL_DISAGREEMENT = 0.02
export const MIN_AGREEING_POOLS = 2
export const MIN_VOTING_DEPTH_SHARE = 0.25

/**
 * When the deepest pool is frozen (evm/core/stocks/pool-still.mjs: its price has not moved for hours while the issuer's
 * reference moved) and no eligible pool that is not frozen prices the token within MAX_POOL_DISAGREEMENT of it, the
 * premium is refused (pool_frozen): a price nobody traded at for hours does not set a premium on its own (peg audit,
 * 05.12). Its price and pool stay in the answer, as for the other refusals. A frozen pool another live pool agrees
 * with keeps its premium: the market is then where it says. Decided after pools_disagree, last.
 */
export function frozenAlone (deepest, others) {
  if (!deepest || deepest._still?.frozen !== true) return false
  const price = num(deepest._price)
  if (!(price > 0)) return false
  const self = low(deepest.pairAddress)
  return !(Array.isArray(others) ? others : []).some((p) => p && low(p.pairAddress) !== self && p._still?.frozen !== true && num(p._price) > 0 && Math.abs(price / num(p._price) - 1) <= MAX_POOL_DISAGREEMENT)
}

/**
 * The largest group of the other pools that agree within MAX_POOL_DISAGREEMENT of each other, as { prices, depth_usd,
 * voters }, or null when it has fewer than MIN_AGREEING_POOLS pools or not more than half of the voters. `others` are
 * eligible pairs with `_price` (eligiblePools); each address counts once, and a pool whose own two sources disagree by
 * more than MAX_SOURCE_DISAGREEMENT does not vote. Of two groups of one size, the deeper one.
 */
export function poolsConsensus (others) {
  const seen = new Set(), v = []
  for (const p of Array.isArray(others) ? others : []) {
    const price = num(p?._price), addr = low(p?.pairAddress)
    if (!(price > 0) || (addr && seen.has(addr))) continue
    const cross = num(p?._crossPrice)
    if (cross > 0 && Math.abs(price / cross - 1) > MAX_SOURCE_DISAGREEMENT) continue
    if (addr) seen.add(addr)
    v.push({ price, depth: depthUsd(p) > 0 ? depthUsd(p) : 0 })
  }
  v.sort((a, b) => a.price - b.price)
  let best = null
  for (let i = 0; i < v.length; i++) {
    let j = i, depth = 0
    while (j < v.length && v[j].price / v[i].price - 1 <= MAX_POOL_DISAGREEMENT) { depth += v[j].depth; j++ }
    const n = j - i
    if (!best || n > best.n || (n === best.n && depth > best.depth)) best = { i, n, depth }
  }
  if (!best || best.n < MIN_AGREEING_POOLS || !(best.n * 2 > v.length)) return null
  return { prices: v.slice(best.i, best.i + best.n).map((x) => x.price), depth_usd: best.depth, voters: v.length }
}

/** Whether a deepest pool's price stands apart from the token's other pools, as MAX_POOL_DISAGREEMENT describes. */
export function standsApart (deepest, others) {
  if (!deepest || deepest._onchain) return false
  const price = num(deepest._price), depth = depthUsd(deepest)
  if (!(price > 0)) return false
  const self = low(deepest.pairAddress)
  const group = poolsConsensus((Array.isArray(others) ? others : []).filter((p) => !self || low(p?.pairAddress) !== self))
  if (!group) return false
  // A deepest pool without a depth is never judged: the rule is biased never to hide, so a missing figure keeps the premium.
  if (!(depth > 0) || group.depth_usd < depth * MIN_VOTING_DEPTH_SHARE) return false
  return group.prices.every((x) => Math.abs(price / x - 1) > MAX_POOL_DISAGREEMENT)
}

/**
 * How many times the issuer's price a pool may say before we stop believing the pool rather than the market.
 *
 * A tokenized stock that really moved away from its share moves by percent: an outside report of this market in
 * November 2026 put the typical distance at a fraction of a percent and the wide moments above one percent. Our own
 * readings agree in the middle and disagreed wildly in the tail: on 16.11 one token was recorded at a premium of
 * 7740%, a pool pricing it at $341 against an issuer price of $4.36, a factor of 78. That is not a market gap, it is
 * a pool that is not this token's: a different coin with the same symbol, a wrong quote asset, or decimals.
 *
 * So four, and the bound is a RATIO, not a percentage: anything between a quarter and four times the issuer's price
 * is still reported as a premium, however shocking, because a real depeg must never be hidden by a safety rail. Past
 * that we refuse the premium and say what the pool said instead, which is both more honest and more useful than a
 * number with four digits in front of the decimal point.
 */
export const MAX_PLAUSIBLE_RATIO = 4

// Refusals, in the order they are decided; a null premium always comes with exactly one. The list itself lives in
// schemas/v2/enums.mjs, where the CI holds it equal to the schema's enum.
export { PEG_REFUSALS } from '../../../schemas/v2/enums.mjs'
import { FROZEN_POOL_S, FROZEN_REF_MOVE } from './pool-still.mjs'

/**
 * What each refusal means, for the docs: `meaning` for the methodology, `when` and `dex_price_usd` for the passport
 * reference. scripts/docs/doc-tables.mjs writes both tables from here, in PEG_REFUSALS order, and its test fails when a
 * page differs, so the order and the list in the docs cannot drift from the code again (methodology review, 07.12).
 */
const pct = (x) => `${Math.round(x * 100)}%`
export const PEG_REFUSAL_DOCS = Object.freeze({
  no_reference: {
    meaning: 'the issuer publishes no usable price for this token',
    when: "the issuer's `price_usd` is missing or not above 0",
    dex_price_usd: 'set if a pool was eligible',
  },
  pairs_unavailable: {
    meaning: 'DexScreener could not be read, and the chain priced no pool for the token',
    when: 'the DexScreener read failed and the chain priced no pool for the token',
    dex_price_usd: '`null`',
  },
  no_pairs: {
    meaning: 'no pool lists the token',
    when: 'no source listed a pair',
    dex_price_usd: '`null`',
  },
  no_eligible_pool: {
    meaning: 'pools exist, but none passes the rules above',
    when: 'pairs exist, none is [eligible](#field-pools)',
    dex_price_usd: '`null`',
  },
  sources_disagree: {
    meaning: `the chain and an aggregator priced the deepest pool more than ${pct(MAX_SOURCE_DISAGREEMENT)} apart; \`dex_price_usd\` is the chain's`,
    when: `the chain and DexScreener or GeckoTerminal both priced the deepest eligible pool, and their prices for the token differ by more than ${pct(MAX_SOURCE_DISAGREEMENT)}`,
    dex_price_usd: "set (the chain's)",
  },
  reference_spread_wide: {
    meaning: `the issuer's quote is wider than ${pct(MAX_REFERENCE_SPREAD)}, or crossed`,
    when: `the issuer's \`spread\` is above \`${MAX_REFERENCE_SPREAD}\` (${pct(MAX_REFERENCE_SPREAD)}) or below 0 (crossed)`,
    dex_price_usd: 'set',
  },
  implausible_vs_reference: {
    meaning: `the deepest pool prices the token more than ${MAX_PLAUSIBLE_RATIO} times, or under 1/${MAX_PLAUSIBLE_RATIO} of, the issuer's price: the pool is not this token's; \`dex_price_usd\` is the pool's`,
    when: `the deepest pool's price is more than ${MAX_PLAUSIBLE_RATIO}x or under 1/${MAX_PLAUSIBLE_RATIO} of the issuer's price: the pool is not this token's`,
    dex_price_usd: 'set',
  },
  pools_disagree: {
    meaning: `the deepest pool, priced by an aggregator alone, is more than ${pct(MAX_POOL_DISAGREEMENT)} from every pool of a group the token's other pools form (see above); \`dex_price_usd\` is the deepest pool's`,
    when: `the deepest eligible pool was priced by an aggregator alone (the chain did not read it), and the token's other eligible pools form a group within ${pct(MAX_POOL_DISAGREEMENT)} of each other (at least ${MIN_AGREEING_POOLS}, more than half of them, at least a quarter of its depth) whose every pool is more than ${pct(MAX_POOL_DISAGREEMENT)} from it: a misread pool, not the market`,
    dex_price_usd: "set (the deepest pool's)",
  },
  pool_frozen: {
    meaning: `decided last: the deepest pool's price has not moved for ${FROZEN_POOL_S / 3600} hours while the issuer's reference moved more than ${FROZEN_REF_MOVE * 100}%, and no other eligible pool that trades prices the token within ${pct(MAX_POOL_DISAGREEMENT)} of it; \`dex_price_usd\` is the frozen pool's`,
    when: `decided last. The deepest eligible pool's price has stood exactly still for at least ${FROZEN_POOL_S / 3600} hours of readings while the issuer's reference moved more than ${FROZEN_REF_MOVE * 100}% from where it was when the pool's price last changed, and no eligible pool that is not frozen prices the token within ${pct(MAX_POOL_DISAGREEMENT)} of it: nobody traded at that price, so it sets no premium alone`,
    dex_price_usd: "set (the frozen pool's)",
  },
})

const num = (v) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null }
const low = (s) => (typeof s === 'string' ? s.toLowerCase() : null)
// The depth a pool is weighed by: the counted depth eligiblePools gives it, else the source's figure.
const depthUsd = (p) => num(p?._depth) ?? num(p?.liquidity?.usd)

/**
 * The dollar side of a pair holding `token`: the other token's side alone, in dollars, or null when no source says.
 * The chain's, where it read the pool's balances (onchain-pools.mjs dollarSideUsd); else DexScreener's amounts of each
 * token (`liquidity.base`, `liquidity.quote`) times the other token's dollar price, which is `priceUsd` when the other
 * token is the base and `priceUsd / priceNative` when it is the quote.
 */
export function dollarSideOf (token, p) {
  const chain = num(p?._onchain?.dollarSideUsd)
  if (chain != null) return Math.max(0, chain)
  const t = low(token)
  const isBase = low(p?.baseToken?.address) === t, isQuote = !isBase && low(p?.quoteToken?.address) === t
  const usd = num(p?.priceUsd), nat = num(p?.priceNative)
  if (isBase) { const q = num(p?.liquidity?.quote); return q != null && q >= 0 && usd > 0 && nat > 0 ? (q * usd) / nat : null }
  if (isQuote) { const b = num(p?.liquidity?.base); return b != null && b >= 0 && usd > 0 ? b * usd : null }
  return null
}

/** A pair's counted depth: its source's figure, at most MAX_DEPTH_PER_DOLLAR_SIDE times its dollar side when that is known. */
export function countedDepth (token, p) {
  const total = num(p?.liquidity?.usd)
  if (total == null) return null
  const side = dollarSideOf(token, p)
  return side == null ? total : Math.min(total, side * MAX_DEPTH_PER_DOLLAR_SIDE)
}

/**
 * The token's USD price in one pair, from either side. DexScreener's priceUsd prices the BASE token and priceNative is
 * the base in quote units, so a token on the QUOTE side is priceUsd / priceNative; GeckoTerminal gives the quote's USD
 * price directly (quotePriceUsd). Null when the pair does not hold the token or cannot price it.
 *
 * ⚠ ONLY AGAINST A REFERENCE ASSET. A source's USD price for a pool is its price for the OTHER token carried across, so
 * it is only as good as that token's own dollar price. Against a dollar stable or wrapped ETH it is a market price.
 * Against a memecoin it is circular: on Robinhood Chain memecoins are launched paired with stock tokens (IALI/DJT,
 * REDCAT/RCAT), their dollar price is derived from the stock token, and reading the stock token back out of them gave
 * DJT at ~$990 against an issuer price of ~$4 (09.11). `referenceAssets` is the set of lower-case addresses a pool's
 * other token must be in, the chain descriptor's stables and wrapped native, matched by address because a symbol is
 * free to copy. Without it every pair counts, which only tests rely on.
 */
export function tokenPriceIn (token, p, referenceAssets = null) {
  const t = low(token)
  const isBase = low(p?.baseToken?.address) === t, isQuote = !isBase && low(p?.quoteToken?.address) === t
  if (!isBase && !isQuote) return null
  if (referenceAssets && !referenceAssets.has(low(isBase ? p?.quoteToken?.address : p?.baseToken?.address))) return null
  if (isBase) { const v = num(p?.priceUsd); return v > 0 ? { price: v, side: 'base' } : null }
  {
    const direct = num(p?.quotePriceUsd)
    if (direct > 0) return { price: direct, side: 'quote' }
    const usd = num(p?.priceUsd), nat = num(p?.priceNative)
    return usd > 0 && nat > 0 ? { price: usd / nat, side: 'quote' } : null
  }
  return null
}

/**
 * The pairs a token's price may be read from: the token is on either side and priced (tokenPriceIn), and the pool's
 * counted depth (countedDepth: at most twice its dollar side) is at least MIN_POOL_LIQUIDITY_USD. Deepest first, by that
 * depth. Each comes back with its `_price`, `_side`, `_depth` and `_dollarSide`; `liquidity` stays the source's.
 */
export function eligiblePools (token, pairs, minLiquidityUsd = MIN_POOL_LIQUIDITY_USD, referenceAssets = null) {
  const out = []
  for (const p of Array.isArray(pairs) ? pairs : []) {
    // A pair with no depth at all is never eligible. Checked apart from the floor: in JS `null >= 0` is true, so with
    // a floor of 0 (pool life asks for every depth) a pair without `liquidity` got through and the sort below threw on
    // it, skipping that token's pool life (first prod run, 01.12).
    const depth = countedDepth(token, p)
    if (depth == null || !(depth >= minLiquidityUsd)) continue
    const tp = tokenPriceIn(token, p, referenceAssets)
    if (tp) out.push({ ...p, _price: tp.price, _side: tp.side, _depth: depth, _dollarSide: dollarSideOf(token, p) })
  }
  return out.sort((a, b) => b._depth - a._depth)
}

/** One pair, in the row's words. */
export function poolSummary (p) {
  return {
    pair_address: low(p.pairAddress) || null,
    dex_id: typeof p.dexId === 'string' ? p.dexId : null,
    // The OTHER token of the pair: the quote when ours is the base, the base when ours is the quote.
    quote_symbol: p._side === 'quote' ? (typeof p?.baseToken?.symbol === 'string' ? p.baseToken.symbol : null) : (typeof p?.quoteToken?.symbol === 'string' ? p.quoteToken.symbol : null),
    price_usd: p._price != null ? p._price : num(p.priceUsd),
    side: p._side === 'quote' ? 'quote' : 'base',
    // The counted depth (countedDepth), which picks the deepest pool; and the dollar side it is capped by, when known.
    liquidity_usd: depthUsd(p),
    dollar_side_usd: num(p?._dollarSide),
    volume_h24_usd: num(p?.volume?.h24),
    // Since when its price has stood still, and whether it is frozen (pool-still.mjs): only where the recorder knew.
    ...(p._still ? { still_since: typeof p._still.since === 'string' ? p._still.since : null, frozen: p._still.frozen === true } : {}),
  }
}

/**
 * @param reference  { price_usd, bid?, ask?, spread? } in token units (see the header)
 * @param pairs      DexScreener-shaped pairs (DexScreener, GeckoTerminal, the chain: scripts/stocks/onchain-pools.mjs), or
 *                   null when no source could be read. A pair may carry `_crossPrice`: another source's price for the
 *                   token in the same pool, checked against MAX_SOURCE_DISAGREEMENT for the deepest pool.
 * @param opts.referenceAssets  lower-case addresses a pool's other token must be (see tokenPriceIn)
 * @param opts.still  Map(lower-case pool address -> { since, frozen }) from pool-still.mjs, or null when not tracked
 * @returns {{ premium: number|null, premium_refused: string|null, dex_price_usd: number|null, dex_pool: string|null,
 *             dex_inside_quote: boolean|null, pools: { seen: number|null, eligible: number, capped: boolean, top: object[] },
 *             _best: object|null }}  _best is the deepest eligible pair as given, for the recorder's evidence
 */
export function pegReading (token, reference, pairs, { referenceAssets = null, still = null } = {}) {
  const ref = num(reference?.price_usd)
  const seen = Array.isArray(pairs) ? pairs.length : null
  const ok = eligiblePools(token, pairs, MIN_POOL_LIQUIDITY_USD, referenceAssets)
  if (still) for (const p of ok) { const s = still.get(low(p.pairAddress)); if (s) p._still = s }
  const pools = { seen, eligible: ok.length, capped: seen === DEXSCREENER_PAIR_CAP, top: ok.slice(0, TOP_POOLS).map(poolSummary) }
  const best = ok[0] ? poolSummary(ok[0]) : null
  // Where the issuer quotes both sides, whether the on-chain price sits inside that quote says more than any mid.
  const bid = num(reference?.bid), ask = num(reference?.ask)
  const inside = best && bid > 0 && ask > 0 && ask >= bid ? best.price_usd >= bid && best.price_usd <= ask : null
  const out = (refused, premium = null) => ({ premium, premium_refused: refused, dex_price_usd: best?.price_usd ?? null, dex_pool: best?.pair_address ?? null, dex_inside_quote: inside, pools, _best: ok[0] || null })
  if (!(ref > 0)) return out('no_reference')
  if (pairs == null) return out('pairs_unavailable')
  if (seen === 0) return out('no_pairs')
  if (!best) return out('no_eligible_pool')
  const cross = num(ok[0]._crossPrice)
  if (cross > 0 && Math.abs(best.price_usd / cross - 1) > MAX_SOURCE_DISAGREEMENT) return out('sources_disagree')
  const spread = num(reference?.spread)
  if (spread != null && (spread < 0 || spread > MAX_REFERENCE_SPREAD)) return out('reference_spread_wide')
  // Every gate above asks whether the POOL is sound: deep enough, agreed on by two sources, quoted against a sane
  // spread. A deep pool for the wrong asset passes all of them, so the last gate asks the only remaining question:
  // can this price and the issuer's price be the same thing at all. The numbers stay in the answer either way.
  const ratio = best.price_usd / ref
  if (!(ratio > 0) || ratio > MAX_PLAUSIBLE_RATIO || ratio < 1 / MAX_PLAUSIBLE_RATIO) return out('implausible_vs_reference')
  // Last: a deepest pool read by an aggregator alone that the token's other pools contradict (MAX_POOL_DISAGREEMENT).
  if (standsApart(ok[0], ok.slice(1))) return out('pools_disagree')
  // Last: a frozen deepest pool no live pool backs (frozenAlone).
  if (frozenAlone(ok[0], ok.slice(1))) return out('pool_frozen')
  return out(null, ratio - 1)
}
