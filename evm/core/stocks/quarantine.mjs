// evm/core/stocks/quarantine.mjs: recorded readings known to be wrong, kept out of every chart and statistic.
//
// A reading stays on disk (the dataset is append-only and the record of what was written matters); the site's window
// simply does not load it. Each entry names its time span, which rows it covers, and the fix that ended it.

import { standsApart, poolsConsensus, MAX_REFERENCE_SPREAD } from './peg.mjs'

// 09.11.2026 17:37-19:42 UTC: the recorder read pools where a stock token is paired with a memecoin, whose dollar price
// is derived from the stock token itself, so the premium was circular (DJT read ~$990 against an issuer price of ~$4).
// Fixed the same day: the recorder prices only against a dollar stable or wrapped ETH. Rows of that span whose priced pool was not
// against one of those are wrong; rows priced against them are kept.
const REFERENCE_SYMBOLS = new Set(['USDC', 'USDBC', 'DAI', 'WETH', 'USDG', 'ETH'])
const pricedAgainstOther = (row) => {
  const top = row && row.pools && Array.isArray(row.pools.top) ? row.pools.top[0] : null
  return Boolean(top) && !REFERENCE_SYMBOLS.has(String(top.quote_symbol || '').toUpperCase())
}
const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

// The first hours of the Robinhood recorder (08.11 14:23 to 09.11 17:30 UTC; audit of 05.12) wrote premiums the rules of
// the next day would have refused: it did not yet refuse a quote too wide to price against (a one-sided book gave a mid
// at half the price), and it read pools against another stock token. Rows of that span with a premium are wrong when
// the issuer's quote, from its own bid and ask, is crossed or wider than peg.mjs allows, or the pool is not against a
// dollar stable or wrapped ETH. Rows that pass today's rules are kept.
export const FIRST_NIGHT_END = Date.parse('2026-11-09T17:30:00Z')
const quoteTooWide = (ref) => {
  const s = n(ref && ref.spread)
  if (s != null) return s < 0 || s > MAX_REFERENCE_SPREAD
  const bid = n(ref && ref.bid), ask = n(ref && ref.ask)
  if (bid == null && ask == null) return false
  if (!(bid > 0) || !(ask > 0) || ask < bid) return true
  return (ask - bid) / ((ask + bid) / 2) > MAX_REFERENCE_SPREAD
}

// A deepest pool an aggregator alone priced, apart from a group the token's other pools formed (peg.mjs standsApart,
// pools_disagree, 05.12): until that rule shipped, such rows were written with a premium that was not the token's. The
// row keeps the five deepest pools with their prices and depth, and whether the chain read the deepest one, so the
// same rule decides it again here. The other pools' own cross-check is not on the row, so they all vote.
export const POOLS_RULE_SHIPPED = Date.parse('2026-12-07T00:00:00Z')
export const OLD_ROW_APART = 0.1
export function poolsOfRow (row) {
  const top = row && row.pools && Array.isArray(row.pools.top) ? row.pools.top : []
  const asPair = (t) => ({ pairAddress: t && t.pair_address, _price: n(t && t.price_usd), liquidity: { usd: n(t && t.liquidity_usd) } })
  if (!top.length) return { deepest: null, others: [] }
  const deepest = { ...asPair(top[0]), ...(row.price_evidence && row.price_evidence.evidence === 'onchain' ? { _onchain: true } : {}) }
  return { deepest, others: top.slice(1).map(asPair) }
}

export const KNOWN_BAD = Object.freeze([
  {
    from: Date.parse('2026-11-08T00:00:00Z'), to: FIRST_NIGHT_END - 1,
    reason: 'the first night of the Robinhood recorder: a quote too wide to price against, or a pool against another stock token',
    rows: 'Robinhood rows of that span with a premium whose issuer quote, from its own bid and ask, is crossed or wider than 1%, or whose deepest pool is not against a dollar stable or WETH',
    fixed_by: 'the next day: the recorder refuses a quote too wide to price against (reference_spread_wide) and prices only against dollar stables or WETH',
    covers: (row) => row.premium != null && row.issuer === 'robinhood' && (quoteTooWide(row.reference) || pricedAgainstOther(row)),
  },
  {
    from: Date.parse('2026-11-08T00:00:00Z'), to: POOLS_RULE_SHIPPED,
    reason: 'a deepest pool priced by an aggregator alone, apart from the token\'s other pools (pools_disagree, shipped 05.12)',
    rows: 'rows with a premium whose deepest pool, read by an aggregator alone, the same rule finds apart from the other pools on the row; on rows from before the chain was read, only when more than 10% apart',
    fixed_by: 'the pools_disagree refusal (05.12)',
    covers: (row) => {
      if (row.premium == null) return false
      const { deepest, others } = poolsOfRow(row)
      if (!standsApart(deepest, others)) return false
      // A row from before the chain was read at all (no price_evidence) cannot tell a misread pool from a lagging one by
      // the source: there only a pool far apart (OLD_ROW_APART) is taken as misread, so a small true premium stays.
      if (row.price_evidence) return true
      const group = poolsConsensus(others.filter((p) => p.pairAddress !== deepest.pairAddress))
      return Boolean(group) && group.prices.every((x) => Math.abs(deepest._price / x - 1) > OLD_ROW_APART)
    },
  },
  {
    from: Date.parse('2026-11-09T17:30:00Z'), to: Date.parse('2026-11-09T19:55:00Z'),
    reason: 'circular prices from memecoin pools, fixed the same day',
    rows: 'rows of that span with a premium whose deepest pool was not against USDC, USDBC, DAI, WETH, USDG or ETH, matched by quote_symbol: rows of that span store no quote address',
    fixed_by: 'the same day: the recorder prices only against dollar stables or WETH, matched by address',
    covers: (row) => row.premium != null && pricedAgainstOther(row),
  },
])

/** The quarantine entry a row falls under, or null. */
export function quarantined (row, t = Date.parse(row && row.observed_at)) {
  for (const q of KNOWN_BAD) if (t >= q.from && t <= q.to && q.covers(row)) return q
  return null
}

// Until 09.11 18:40 UTC the Robinhood recorder dated a bid/ask reference by the server's answer, not by when the quote
// last changed (scripts/stocks/stock-peg.mjs unchangedSince came then), so a quote held over a closed market looked
// seconds old. Its age is unknown, not fresh: a summary leaves it out (audit of 05.12).
export const AGE_TRACKED_FROM = Date.parse('2026-11-09T18:40:00Z')
export function ageUnknown (row, t = Date.parse(row && row.observed_at)) {
  return Boolean(row && row.issuer === 'robinhood' && row.reference && row.reference.kind === 'token_bid_ask_mid' && t < AGE_TRACKED_FROM)
}
