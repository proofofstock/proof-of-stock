// evm/core/stocks/market-quote.test.mjs: where Coinbase gives no price, a market quote for orientation: Robinhood's quote
// for the same SHARE (by ISIN, the documented per-share bid/ask), times the Coinbase token's own multiplier. Never the
// reference: it is read only where the issuer gives no price, and leaves the reference as it is.
// Run: node evm/core/stocks/market-quote.test.mjs
import { readShareQuotes, marketQuoteOf, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from './registries.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
// Every number below is made up. AAA's Robinhood token holds 2 shares, so its token quote is twice the share's: the
// market quote must read the share's, not the token's.
const assets = { assets: [
  { tokenSymbol: 'AAA', isin: 'US0000000001', currentMultiplier: '2' },
  { tokenSymbol: 'BBB', isin: 'US0000000002', currentMultiplier: '1' },
  { tokenSymbol: 'CCC', isin: 'US0000000003', currentMultiplier: '1' },
  { tokenSymbol: 'NOQ', isin: 'US0000000004', currentMultiplier: '1' },
] }
const prices = { quotes: [
  { tokenSymbol: 'AAA', bid: '99', ask: '101', tokenBid: '198', tokenAsk: '202', isTradingHalt: false, generatedAt: '2026-12-02T15:00:00Z' },
  { tokenSymbol: 'BBB', bid: '0', ask: '10', isTradingHalt: false, generatedAt: '2026-12-02T15:00:00Z' },
  { tokenSymbol: 'CCC', bid: '12', ask: '11', isTradingHalt: true, generatedAt: '2026-12-02T15:00:00Z' },
] }
const fetchOk = async (url) => ({ ok: true, status: 200, json: async () => (url === ROBINHOOD_ASSETS_URL ? assets : url === ROBINHOOD_PRICES_URL ? prices : null) })

console.log('readShareQuotes')
{
  const q = await readShareQuotes(fetchOk)
  check('the share\'s own quote, by ISIN: the documented bid/ask, not the token\'s', q.get('US0000000001')?.bid === 99 && q.get('US0000000001')?.ask === 101, JSON.stringify(q.get('US0000000001')))
  check('...with when Robinhood answered and its halt flag', q.get('US0000000001')?.served_at === '2026-12-02T15:00:00.000Z' && q.get('US0000000001')?.halted === false)
  check('a one-sided or crossed quote, or none, is not read', !q.has('US0000000002') && !q.has('US0000000003') && !q.has('US0000000004'), JSON.stringify([...q.keys()]))
  let threw = false
  try { await readShareQuotes(async () => ({ ok: true, status: 200, json: async () => ({}) })) } catch { threw = true }
  check('an answer not of the shape throws: the recorder keeps going without quotes', threw)
}

console.log('marketQuoteOf')
{
  const quotes = new Map([['US0000000001', { bid: 99, ask: 101, served_at: '2026-12-02T15:00:00.000Z', halted: false }]])
  const rec = { isin: 'US0000000001', multiplier: 3, reference: { kind: 'nav_total_return', price_usd: null } }
  const m = marketQuoteOf(rec, quotes)
  check('per token: the share\'s quote times the Coinbase token\'s own multiplier', m && m.bid === 297 && m.ask === 303 && m.price_usd === 300 && m.share_bid === 99 && m.share_ask === 101 && m.multiplier === 3, JSON.stringify(m))
  check('...named for what it is: Robinhood\'s, of the same share, and used by no check', m.source === 'robinhood' && /same share/.test(m.of) && /not the issuer's price, and no check uses it/.test(m.note) && m.served_at === '2026-12-02T15:00:00.000Z')
  check('it is not a reference: no kind, and the record\'s reference is left as it was', !('kind' in m) && rec.reference.price_usd === null && rec.reference.kind === 'nav_total_return')
  check('never where the issuer gives a price', marketQuoteOf({ ...rec, reference: { kind: 'nav_total_return', price_usd: 150 } }, quotes) === null)
  check('never without an ISIN match, a multiplier, or quotes', marketQuoteOf({ ...rec, isin: 'US9' }, quotes) === null && marketQuoteOf({ ...rec, multiplier: null }, quotes) === null && marketQuoteOf(rec, null) === null)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
