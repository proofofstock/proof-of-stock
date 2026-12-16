// apps/landing-ledger.fixture.mjs: one simulate_buy answer for the landing's ledger tests (apps/landing-dry-run.test.mjs,
// apps/layout-overflow-browser.test.mjs). Every number in it is made up, and none is the approved prototype's: a test
// that finds one of these on the page found it because the page read it from the answer.

export const BUY_HASH = '0x' + 'a1'.repeat(32)
export const SELL_HASH = '0x' + 'b2'.repeat(32)
export const LIST_SHA = 'e7'.repeat(32)

/** A whole answer: listed, quoted on Aerodrome with Uniswap and KyberSwap beside it, a sell-back, a size probe, no wallet. */
export function ledgerAnswer (o = {}) {
  return {
    summary: 'A synthetic sentence about a quote.', outcome: 'quoted', generated_at: '2030-01-02T03:04:06.000Z', chain: 'base',
    amount_in: { usd: 100, asset: 'USDC' },
    verdict: { listed: true, symbol: 'NVDAc', list_proof: { issuer: 'coinbase', addresses_sha256: LIST_SHA, read_at: '2030-01-02T03:03:00.000Z', stale: false, reproduce: null, reproduce_unavailable: 'the list spans more than one page; follow next_page_token' } },
    quote: { result: 'ok', source: 'aerodrome', age_s: 2, tokens_out: 0.4567, effective_price_usd: 218.96, block: { number: 4242001, hash: BUY_HASH }, fit: true, unfit: [], fit_rule: { max_pool_impact: 0.05, min_sell_back_share: 0.9, max_divergence: 0.02 }, route: { text: '<img src=x onerror=1>' } },
    premium: { reference_usd: 217.5, reference_kind: 'nav', reference_age_s: 420, effective_premium: 0.0067 },
    premium_check: { limit: 0.03, limit_source: 'default', within: true },
    venues: { aerodrome: { link: null }, uniswap: { result: 'ok', tokens_out: 0.4531, fit: true }, kyberswap: { result: 'unknown', reason: 'venue_unchecked' } },
    sell_back: { result: 'ok', source: 'aerodrome', usd_back: 99.42, round_trip_cost: 0.0058, block: { number: 4242003, hash: SELL_HASH } },
    sizes: { venue: 'aerodrome', requested_usd: 100, max_fit_usd: 3200, max_fit: { bound: 'at_least', next_unfit_usd: null, probes: [], complete: true, aggregator_calls: 0 } },
    ...o,
  }
}
