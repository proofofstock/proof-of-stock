// apps/stocks-simulate.test.mjs: simulate_buy's orchestration against a fake aggregator and a fake node (docs/simulate-buy-tz.md
// §9.1). A refused token costs no outside call; a quote for another token or amount is no quote; a swap goes to the
// pinned router or is not run; the override covers only what is missing, keeps USDC's blocklist bit and never touches
// the stock token; a wrapped revert is attributed by probes, never by its own text; every failure is `unknown` with its
// reason; quotes are cached for QUOTE_TTL_S and a dry run never is; the aggregator's cap is shared fairly.
//
// The fake router wraps every inner revert as the real ones do ("STF" for the stable, a generic failure for the pool).
// No outside call is made: every request goes to the fakes in apps/simulate/fake-world.mjs.
//
// Run: node apps/stocks-simulate.test.mjs
import fs from 'node:fs'
import Ajv from 'ajv'
import addFormats from 'ajv-formats'
import { createSimulator, CHAINS_SIM, BUSY, CACHE_SPARE_S, NODE_BUSY, NODE_BUSY_RETRY_S, NODE_ANSWERS_PER_MIN, NODE_ANSWERS_MAX, NODE_PAID_RESERVE_PCT, NODE_PAID_RESERVE_MAX_PCT, NODE_CLIENT_SHARE, NODE_CONTENDED } from './stocks-simulate.mjs'
import { parseInput, QUOTE_TTL_S } from '../evm/core/stocks/simulate.mjs'
import { SELECTORS as AERO, impactVsMid, aerodromeQuote } from './simulate/quote-aerodrome.mjs'
import { STABLES, mapKey, allowanceKey, simulateSwap } from './simulate/sim-evm.mjs'
import { world, T, X, OTHER, W, POOL, POOL2, D, V3, V3_POOL, REVERT, HIGH, OTHER_ROUTER, w, strip } from './simulate/fake-world.mjs'
import { KYBER_ROUTER } from '../packages/proofofstock-guard/examples/agent-buy.mjs'
import { V4_POOL_MANAGERS, WRAPPED_NATIVE, FERMI_SETTLEMENT, v4PoolId, poolEvidence, routeProblem, kyberQuote, untrackedStockPools, trackedSourcesOf } from './simulate/quote-kyberswap.mjs'
import { createB20Chain } from './simulate/fake-b20.mjs'
import { sequencerOf } from '../evm/core/stocks/chainlink.mjs'
import { createB20Reader, rpcPairOf as b20PairOf, thirdRpcOf as b20ThirdRpcOf, rateLimits as b20Limits } from './b20-reader.mjs'
import { assemble as checkAssemble, parseInput as checkParse } from '../evm/core/stocks/check-before-buy.mjs'
import { ONCHAIN, PIN_BEHIND, MULTICALL3, decodeAggregate3Calldata, rpcUrlOf } from '../scripts/stocks/onchain-pools.mjs'
import { PAUSED_SELECTOR, MAX_QUOTE_LAG_BLOCKS } from './simulate/pool-mid.mjs'
import { transfersOf, ORDINARY_WALLET, UNISWAP_V4_POOL_MANAGER } from '../evm/core/stocks/b20.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'
import { carry5xx, taggedReason } from './server-5xx-reasons.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
  stopAtExpect(l) // under a mutation lock, the required line ends the run (scripts/lib/stop-at-expect.mjs)
}

const NOW0 = Date.parse('2026-12-01T15:00:00Z')
let clock = NOW0
const now = () => clock

/** The site's own functions, as stocks-web hands them in: counted, so a test sees one snapshot used throughout. */
function siteData ({ verdict = 'listed', chain = 'base', passport = {} } = {}) {
  const snap = { at: 1, id: Math.random() }
  const seen = { snapshot: 0, used: [] }
  const body = (a) => verdict === 'listed' && a === T ? { listed: true, chain, address: T, issuer: chain === 'base' ? 'coinbase' : 'robinhood', symbol: 'TSLAc', impostor: null, passport: 'p' }
    : verdict === 'impostor' || a === X ? { listed: false, chain, address: a, symbol: null, impostor: { kinds: ['registry_symbol'], imitates_symbol: 'TSLAc', listed_address: T } }
      : { listed: false, chain, address: a, symbol: null, impostor: null }
  return {
    seen,
    snapshot: () => { seen.snapshot++; return snap },
    find: (c, q) => ({ coverage_verdict: 'definite', lists_unread: [], match: q === 'TSLA' ? 'exact' : 'fuzzy', matches: q === 'TSLA' || q === 'TS' ? [{ chain: c, symbol: 'TSLAc', address: T, match_quality: q === 'TSLA' ? 'exact' : 'prefix' }] : [] }),
    verify: (c, a, s) => { seen.used.push(s); return verdict === 'unavailable' ? { status: 'unavailable', body: { error: 'registry unavailable', registry_age_s: 9999 } } : { status: 'ok', body: body(a) } },
    listProof: (c, s) => { seen.used.push(s); return { registry_hash: 'sha256:' + 'ab'.repeat(32) } },
    passport: async (c, a, s) => { seen.used.push(s); return { status: 200, body: { issuer: { symbol: 'TSLAc', minted: chain === 'base' ? true : null, paused: [], ...(passport.issuer || {}) }, reference: { kind: 'nav', price_usd: 100, updated_at: '2026-12-01T14:59:20Z', age_s: 40, halted: false }, latest: passport.latest ?? null, notes: [], market_now: { session: 'regular' } } } },
  }
}
// --own-head: every quote reads its own head, as with STP_SHARE_HEAD=off (the lock on quote-aerodrome.mjs's own head
// read runs this way; the shared head of apps/simulate/head.mjs is locked with the default).
const OWN_HEAD = process.argv.includes('--own-head') ? { STP_SHARE_HEAD: 'off' } : {}
const ONE_NODE = { STP_RPC_BASE_FALLBACK: 'off', STP_RPC_ROBINHOOD_FALLBACK: 'off', ...OWN_HEAD }
const inputOf = (o) => parseInput({ chain: 'base', token: T, usd: 25, ...o }).input
async function run (wd, o = {}, { data = siteData({ chain: wd.chain }), client = 'c1', sim = null, paid = undefined } = {}) {
  // One node per chain here: the fake world answers every URL alike, so a fault it is told to make must stay a fault.
  // The next node is tested on its own below (rpc failover).
  const s = sim || createSimulator({ data, fetchImpl: wd.fetchImpl, env: ONE_NODE, now, log: () => {} })
  const r = await s.run(inputOf({ chain: wd.chain, ...o }), { client, ...(paid === undefined ? {} : { paid }) })
  // The 5xx tag (apps/server-5xx-reasons.mjs) is not enumerable: carried over to the copy by hand.
  return carry5xx(r, { ...r, sim: s, data })
}
const outside = (wd) => wd.requests.length
/** Aerodrome's own line: the quote when it is the primary, else its line in venues (v2.3: KyberSwap may be the primary). */
const aeroLine = (b) => (b.quote && b.quote.source === 'aerodrome' ? b.quote : b.venues.aerodrome)
const kyLine = (b) => (b.quote && b.quote.source === 'kyberswap' ? b.quote : b.venues.kyberswap)
const tokenTouched = (wd) => wd.overrides.some((ov) => Object.keys(ov).some((k) => k === T))

console.log('the verdict comes first, and a refusal costs nothing outside')
{
  for (const [verdict, token, why] of [['impostor', X, 'impostor'], ['none', OTHER, 'not_listed']]) {
    const wd = world('base')
    const r = await run(wd, { token, wallet: W }, { data: siteData({ verdict }) })
    check(`no outside call for a refused token (${why}): the fake aggregator and node count zero requests`, r.body.outcome === 'refused' && r.body.verdict.reason === why && outside(wd) === 0, JSON.stringify(wd.requests))
  }
  for (const [p, why] of [[{ issuer: { minted: false } }, 'not_minted'], [{ issuer: { paused: ['all'] } }, 'paused'], [{ issuer: { paused: null } }, 'paused_unknown']]) {
    const wd = world('robinhood')
    const r = await run(wd, { wallet: W }, { data: siteData({ chain: 'robinhood', passport: p }) })
    check(`...${why} too`, r.body.verdict.reason === why && outside(wd) === 0)
  }
  const wd = world('base')
  const r = await run(wd, { token: 'TS' })
  check('...a ticker that is not exact too, with its candidates', r.body.verdict.reason === 'ticker_not_exact' && r.body.verdict.candidates.length === 1 && outside(wd) === 0)
  const u = await run(world('base'), {}, { data: siteData({ verdict: 'unavailable' }) })
  check('registry unavailable: a 503, never a quote without a verdict', u.status === 503 && u.body.error === 'registry unavailable')
  const one = await run(world('base'), { wallet: W })
  check('one snapshot: the verdict, the list proof and the passport all get the one read', one.data.seen.snapshot === 1 && one.data.seen.used.length === 3 && one.data.seen.used.every((s) => s === one.data.seen.used[0]))
  const tick = await run(world('base'), { token: 'TSLA' })
  check('a ticker with one exact match resolves to it and is quoted', tick.body.outcome === 'quoted' && tick.body.verdict.address === T && tick.body.query === 'TSLA')
  // Base's live shape for a bare ticker: Coinbase's TSLAc beside another issuer's TSLA. A buy prices Coinbase's.
  const DN = '0x' + 'd1'.repeat(20)
  const twoLists = { ...siteData({ chain: 'base' }), find: (c, q) => ({ coverage_verdict: 'definite', lists_unread: [], match: 'exact', query_normalized: 'tsla', matches: [{ chain: c, issuer: 'coinbase', symbol: 'TSLAc', address: T, match_quality: 'exact' }], co_issuer_matches: [{ chain: c, issuer: 'dinari', symbol: 'TSLA', address: DN, match_quality: 'exact' }], held: [] }) }
  const pre = await run(world('base'), { token: 'TSLA' }, { data: twoLists })
  check('a bare ticker on Base beside another issuer\'s: Coinbase\'s token is quoted, the other named as also listed', pre.body.outcome === 'quoted' && pre.body.verdict.address === T && JSON.stringify(pre.body.also_listed) === JSON.stringify([{ address: DN, issuer: 'dinari' }]) && pre.body.summary.includes(`The ticker also names ${DN} on Dinari's list: this answer took ${T},`), JSON.stringify([pre.body.outcome, pre.body.verdict?.address, pre.body.also_listed]))
  {
    const schema = JSON.parse(fs.readFileSync(new URL('../schemas/v2/simulate.schema.json', import.meta.url), 'utf8')); delete schema.$schema
    const ajv = new Ajv({ strict: false, allErrors: true }); addFormats(ajv)
    const valid = ajv.compile(schema)
    check('...and that answer, also_listed and all, validates against the simulate schema', valid(pre.body), JSON.stringify(valid.errors))
    check('...whose also_listed takes no other field', !valid({ ...pre.body, also_listed: [{ address: DN, issuer: 'dinari', symbol: 'NVDA' }] }))
  }
}

console.log('Base: Aerodrome\'s own quote first, KyberSwap the second line')
{
  const wd = world('base')
  const r = await run(wd)
  check('the primary quote is Aerodrome\'s, one pool, its tick spacing as the route', r.body.outcome === 'quoted' && r.body.quote.source === 'aerodrome' && r.body.quote.route.kind === 'single_pool' && r.body.quote.route.tick_spacing === 10 && r.body.quote.tokens_out_base_units === '24900000')
  check('a pool whose quote reverts is skipped, never zero: the reverted pools are counted, the answering one is taken', r.body.quote.route.pool === POOL && r.body.quote.route.tick_spacing === 10)
  check('the KyberSwap line is shown beside it, as a fact (which is larger), and its labels are cut', r.body.venues.kyberswap.result === 'ok' && r.body.venues.kyberswap.more_than_primary === true && r.body.venues.kyberswap.same_route === true && /^[a-z0-9\-/]+$/.test(r.body.venues.kyberswap.route.pools[0]))
  check('the Aerodrome link has the checked contract filled in', r.body.venues.aerodrome.link.includes('to=' + T))
  // Pinned PIN_BEHIND under the head, never the head itself: on a public RPC the next node may not have the head yet.
  const pinnedAt = wd.head - PIN_BEHIND
  const headHash = '0x' + BigInt(pinnedAt).toString(16).padStart(64, 'a').slice(-64)
  check('the quote names the block it was read at: PIN_BEHIND under the head, every read pinned to it, number and hash', r.body.quote.block && r.body.quote.block.number === pinnedAt && r.body.quote.block.hash === headHash, JSON.stringify(r.body.quote.block))
  check('...the summary says it', r.body.summary.includes(`at block ${pinnedAt}`), r.body.summary)
  check('...the sell-back, read from Aerodrome too, names its block; the KyberSwap line names none', r.body.sell_back.block && r.body.sell_back.block.number === pinnedAt && r.body.venues.kyberswap.block === null, JSON.stringify([r.body.sell_back.block, r.body.venues.kyberswap.block]))
  check('gas in dollars from the base fee and the ETH price in the same batch', r.body.quote.gas.units === 150000 && r.body.quote.gas.usd > 0)
  check('the sell-back is Aerodrome\'s too, for the tokens just quoted', r.body.sell_back.result === 'ok' && r.body.sell_back.source === 'aerodrome' && r.body.sell_back.tokens_in_base_units === '24900000')
  const mm = await run(world('base', { quoterFactory: OTHER }))
  check('a quoter whose factory() is another factory gives quoter_mismatch, and KyberSwap\'s fit line is the primary', aeroLine(mm.body).result === 'unknown' && aeroLine(mm.body).reason === 'quoter_mismatch' && mm.body.quote.source === 'kyberswap' && mm.body.outcome === 'quoted')
  const none = await run(world('base', { quotes: { 1: REVERT, 10: REVERT, 50: REVERT } }))
  check('no Aerodrome pool answers: its line no_route, and the KyberSwap line is the primary', aeroLine(none.body).result === 'no_route' && none.body.quote.source === 'kyberswap' && none.body.quote.result === 'ok')
  const kd = await run(world('base', { aggregatorDown: true }))
  check('KyberSwap down on Base costs one line: venues.kyberswap unknown, the Aerodrome quote answers', kd.body.quote.result === 'ok' && kd.body.venues.kyberswap.result === 'unknown' && kd.body.venues.kyberswap.reason === 'aggregator_unavailable')
}

console.log('the quotes are held to what was asked')
{
  const rhUm = await run(world('robinhood', { kyber: ({ rs, sell }) => (sell ? { status: 502, body: {} } : { status: 200, body: { code: 0, data: { routeSummary: rs } } }) }))
  check('Robinhood Chain, the sell-back not read: the quote says exit_measured false, and the lead says its fit rests on the quote alone', rhUm.body.quote.result === 'ok' && rhUm.body.quote.fit === true && rhUm.body.quote.exit_measured === false && /Its fit rests on the quote alone: no sell-back of those tokens was measured, so the round trip is not known\./.test(rhUm.body.summary), JSON.stringify([rhUm.body.quote.fit, rhUm.body.quote.exit_measured, rhUm.body.summary]))
  const swapTo = (patch) => world('robinhood', { kyber: ({ rs, sell }) => ({ status: 200, body: { code: 0, data: { routeSummary: { ...rs, ...patch(sell) } } } }) })
  const a = await run(swapTo((sell) => (sell ? {} : { tokenOut: OTHER })))
  check('a quote for another token is quote_mismatch', a.body.quote.result === 'unknown' && a.body.quote.reason === 'quote_mismatch' && a.body.verdict.listed === true)
  const b = await run(swapTo((sell) => (sell ? {} : { amountIn: '1' })))
  check('a quote for another amount is quote_mismatch', b.body.quote.reason === 'quote_mismatch')
  const c = await run(swapTo((sell) => (sell ? { tokenOut: OTHER } : {})))
  check('a sell-back for another token is quote_mismatch, the buy quote still shown', c.body.quote.result === 'ok' && c.body.sell_back.result === 'unknown' && c.body.sell_back.reason === 'quote_mismatch')
  const d = await run(swapTo((sell) => (sell ? { amountIn: '7' } : {})))
  check('a sell-back for another amount is quote_mismatch', d.body.sell_back.reason === 'quote_mismatch')
  const ew = swapTo(() => ({ amountOut: '0' }))
  const e = await run(ew)
  check('an amountOut of zero is quote_empty, and no sell-back is asked for nothing', e.body.quote.reason === 'quote_empty' && ew.requests.filter((q) => q.kind === 'aggregator').length === 1)
  const f = await run(world('robinhood', { aggregatorDown: true }))
  check('aggregator 5xx: quote unknown, the verdict still in the answer, outcome checked', f.status === 200 && f.body.quote.reason === 'aggregator_unavailable' && f.body.verdict.listed === true && f.body.outcome === 'checked')
  const g = await run(world('robinhood', { kyber: () => ({ status: 400, body: { code: 4008, message: 'route not found' } }) }))
  check('no route is a fact, not an error: quote no_route', g.body.quote.result === 'no_route')
  const g11 = await run(world('robinhood', { kyber: () => ({ status: 400, body: { code: 4011, message: 'token not found' } }) }))
  check('the aggregator not knowing the token (4011) is a fact too: no_route, token_unknown_to_aggregator, never aggregator_unavailable', g11.body.quote.result === 'no_route' && g11.body.quote.reason === 'token_unknown_to_aggregator', JSON.stringify(g11.body.quote))
  const g11s = await run(world('robinhood', { kyber: () => ({ status: 503, body: { code: 4011, message: 'token not found' } }) }))
  check('...but only as a 4xx: a 5xx carrying 4011 is an outage', g11s.body.quote.result === 'unknown' && g11s.body.quote.reason === 'aggregator_unavailable', JSON.stringify(g11s.body.quote))
  // Only the body's code 4011 says the token is unknown to the aggregator (outside review of #467, 10.12): a key refused
  // (401), a WAF (403), a wrong path (404) or a 400 with any other code is the source unreadable, never a fact.
  for (const [status, body] of [[400, { code: 4000, message: 'bad request' }], [400, { message: 'token not found' }], [401, { code: 4011, message: 'unauthorized' }], [403, { message: 'forbidden' }], [404, { message: 'not found' }], [404, { code: 4011 }]]) {
    const x = await run(world('robinhood', { kyber: () => ({ status, body }) }))
    const known = status === 400 && body.code === 4011
    check(`a ${status} with ${body.code === undefined ? 'no code' : 'code ' + body.code}: unknown, aggregator_unavailable, never token_unknown_to_aggregator`, !known && x.body.quote.result === 'unknown' && x.body.quote.reason === 'aggregator_unavailable', JSON.stringify(x.body.quote))
  }
  const h = await run(world('base', { decimalsDown: true }))
  check('decimals unreadable: the quote is unknown, never computed with a default', h.body.quote.result === 'unknown' && h.body.quote.reason === 'decimals_unavailable' && h.body.quote.tokens_out === null)
  const rh = await run(world('robinhood'))
  check('Robinhood Chain: the aggregator names no block, so the quote says null', 'block' in rh.body.quote && rh.body.quote.block === null && !/ at block /.test(rh.body.summary.split('. Dry run')[0]))
  check('Robinhood Chain: KyberSwap is the primary, and its dollar figures for the token are not taken', rh.body.quote.source === 'kyberswap' && !JSON.stringify({ ...rh.body, context: { ...rh.body.context, token_pause: null } }).includes('999') && rh.body.context.notes.includes('minted_unknown'))
  check('...its route names every pool it goes through (pool_ids), for the pool rule of check_before_buy', Array.isArray(rh.body.quote.route.pool_ids) && rh.body.quote.route.pool_ids.length > 0 && rh.body.quote.route.pool_ids.every((x) => /^0x[0-9a-f]{40}$/.test(x)), JSON.stringify(rh.body.quote.route))
  // Two splits of two hops each through an intermediate token, one pool used by both: every pool, once, in lowercase.
  const MID = '0x' + '3d'.repeat(20), P1 = '0x' + 'A1'.repeat(20), P2 = '0x' + 'a2'.repeat(20), P3 = '0x' + 'a3'.repeat(20)
  const splitRoute = (rs, pools) => { const a = BigInt(rs.amountIn), o = BigInt(rs.amountOut), a1 = a / 2n, o1 = o / 2n
    const leg = (amt, out, [x, y]) => [{ pool: x, tokenIn: rs.tokenIn, tokenOut: MID, exchange: 'uniswap-v3', swapAmount: String(amt), amountOut: '1' }, { pool: y, tokenIn: MID, tokenOut: rs.tokenOut, exchange: 'uniswap-v3', swapAmount: '1', amountOut: String(out) }]
    return [leg(a1, o1, pools[0]), leg(a - a1, o - o1, pools[1])] }
  const multi = await run(world('robinhood', { kyber: ({ rs, sell }) => ({ status: 200, body: { code: 0, data: { routeSummary: sell ? rs : { ...rs, route: splitRoute(rs, [[P1, P2], [P3, P1]]) } } } }) }))
  check('...a route of two splits and two hops names all its pools, each once, in lowercase', multi.body.quote.result === 'ok' && JSON.stringify(multi.body.quote.route.pool_ids) === JSON.stringify([P1.toLowerCase(), P2, P3]), JSON.stringify(multi.body.quote.route))
  // ⚠ pool_not_tracked flapping (22.12): a route through a stock pool pool life does not track is asked once more,
  //   restricted to the venues of the route's tracked stock pools, and that route is taken only when every stock pool of
  //   it is tracked; otherwise the first answer stands.
  {
    const lifeAt = new Date(clock - 60_000).toISOString()
    const tracking = (...pools) => ({ latest: { dex_pool: pools[0], liquidity: { deepest_pool_life: { pool: pools[0], state: 'alive', last_at: lifeAt, pending_fall: null }, pool_lives: pools.map((pool) => ({ pool, state: 'alive', last_at: lifeAt, pending_fall: null })), pool_events_24h: [], pool_life_error: null } } })
    const asked = []
    const through = (pool, exchange = 'uniswap-v3') => (rs) => ({ ...rs, route: [[{ ...rs.route[0][0], pool, exchange }]] })
    // Only the size asked counts (the sizes beside it are probes of other amounts, sizes.mjs).
    let size = null
    const flap = (first, second) => ({ rs, sell, query, amountIn }) => {
      if (sell || (size != null && amountIn !== size)) return { status: 200, body: { code: 0, data: { routeSummary: rs } } }
      size = amountIn; asked.push(query.get('includedSources'))
      return { status: 200, body: { code: 0, data: { routeSummary: (asked.length === 1 ? first : second)(rs) } } }
    }
    const data = siteData({ chain: 'robinhood', passport: tracking(POOL) })
    // Two splits: one through an untracked stock pool (POOL2, its venue curve), one through the tracked one (POOL).
    const halves = (rs) => { const a = BigInt(rs.amountIn), o = BigInt(rs.amountOut), h = rs.route[0][0]
      return { ...rs, route: [[{ ...h, pool: POOL2, exchange: 'curve', swapAmount: String(a / 2n), amountOut: String(o / 2n) }], [{ ...h, pool: POOL, exchange: 'uniswap-v3', swapAmount: String(a - a / 2n), amountOut: String(o - o / 2n) }]] } }
    asked.length = 0; size = null
    const re = await run(world('robinhood', { kyber: flap(halves, through(POOL)) }), {}, { data })
    check('a route through an untracked stock pool: asked once more, and the route through the tracked pool taken', re.body.quote.result === 'ok' && JSON.stringify(re.body.quote.route.pool_ids) === JSON.stringify([POOL]) && asked.length === 2, JSON.stringify([asked, re.body.quote.route]))
    check('...a split with one tracked stock pool: the retry restricted to that pool\'s venue (includedSources)', asked.length === 2 && asked[0] === null && asked[1] === 'uniswap-v3', JSON.stringify(asked))
    asked.length = 0; size = null
    const stays = await run(world('robinhood', { kyber: flap(halves, through('0x' + '9e'.repeat(20))) }), {}, { data })
    check('...the retry through another untracked stock pool: the first answer stands, asked twice and no more', stays.body.quote.result === 'ok' && JSON.stringify(stays.body.quote.route.pool_ids) === JSON.stringify([POOL2, POOL]) && asked.length === 2, JSON.stringify([asked, stays.body.quote.route.pool_ids]))
    asked.length = 0; size = null
    const noVenue = await run(world('robinhood', { kyber: flap(through(POOL2), through(POOL)) }), {}, { data })
    check('...no tracked stock hop to name a venue by: no retry (it would ask the same unfiltered question again), the first answer stands', asked.length === 1 && JSON.stringify(noVenue.body.quote.route.pool_ids) === JSON.stringify([POOL2]), JSON.stringify(asked))
    asked.length = 0; size = null
    const fine = await run(world('robinhood', { kyber: flap(through(POOL), through(POOL2)) }), {}, { data })
    check('...a route through tracked pools only: asked once, no retry', asked.length === 1 && JSON.stringify(fine.body.quote.route.pool_ids) === JSON.stringify([POOL]), JSON.stringify(asked))
    asked.length = 0; size = null
    await run(world('robinhood', { kyber: flap(through(POOL2), through(POOL)) }))
    check('...pool life not readable (no tracked pools at all): no retry', asked.length === 1, JSON.stringify(asked))
  }
  {
    // The two helpers of the retry, on their own.
    const tr = new Set([P2])
    const q = { result: 'ok', route: { stock_pool_ids: [P2, P1.toLowerCase()] }, routeSummary: { route: splitRoute({ tokenIn: MID, tokenOut: T, amountIn: '10', amountOut: '10' }, [[P1, P2], [P3, P1]]) } }
    check('untrackedStockPools: the stock pools pool life does not track, [] when none, null when not named', JSON.stringify(untrackedStockPools(q, tr)) === JSON.stringify([P1.toLowerCase()]) && JSON.stringify(untrackedStockPools(q, new Set([P2, P1.toLowerCase()]))) === '[]' && untrackedStockPools({ result: 'ok', route: { stock_pool_ids: null } }, tr) === null && untrackedStockPools({ result: 'unknown' }, tr) === null)
    const ex = { result: 'ok', routeSummary: { route: [[{ pool: P2, tokenIn: MID, tokenOut: T, exchange: 'uniswap-v3' }], [{ pool: P1, tokenIn: MID, tokenOut: T, exchange: 'curve' }], [{ pool: P2, tokenIn: MID, tokenOut: T, exchange: 'Bad <b>' }]] } }
    check('trackedSourcesOf: the venues of the tracked stock hops only, plain ids only', JSON.stringify(trackedSourcesOf(ex, tr, T)) === JSON.stringify(['uniswap-v3']) && JSON.stringify(trackedSourcesOf(ex, null, T)) === '[]')
    const urls = []
    const fake = async (u) => { urls.push(String(u)); return { ok: true, status: 400, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ code: 4008 }), text: async () => '{"code":4008}' } }
    await kyberQuote({ fetchImpl: fake, chain: 'robinhood', tokenIn: MID, tokenOut: T, amountIn: 10n, includedSources: ['uniswap-v3', 'curve'], now: () => 0 })
    await kyberQuote({ fetchImpl: fake, chain: 'robinhood', tokenIn: MID, tokenOut: T, amountIn: 10n, includedSources: ['uniswap-v3', 'a&b=c'], now: () => 0 })
    await kyberQuote({ fetchImpl: fake, chain: 'robinhood', tokenIn: MID, tokenOut: T, amountIn: 10n, now: () => 0 })
    check('kyberQuote: includedSources sent as plain ids, comma-separated; a list with anything else, or none, sends no filter', /&includedSources=uniswap-v3,curve$/.test(urls[0]) && !/includedSources/.test(urls[1]) && !/includedSources/.test(urls[2]), JSON.stringify(urls))
  }
  check('...and the stock\'s own pools apart (stock_pool_ids: a swap that hands the token out or takes it in), the USDC-side hop P3 not among them', JSON.stringify(multi.body.quote.route.stock_pool_ids) === JSON.stringify([P2, P1.toLowerCase()]), JSON.stringify(multi.body.quote.route))
  // A sell-back (outside review of #548, 15.12): the stock is tokenIn there. Its pools are the swaps that take it in (P1,
  // P3 below), never the USDC-side hops that hand USDC out (P2): the quote is told which token is the stock.
  {
    const STK = '0x' + '5e'.repeat(20), USD = '0x' + 'c0'.repeat(20)
    const sellRs = { tokenIn: STK, tokenOut: USD, amountIn: '1000', amountOut: '500', route: [
      [{ pool: P1, tokenIn: STK, tokenOut: MID, exchange: 'uniswap-v3', swapAmount: '600', amountOut: '1' }, { pool: P2, tokenIn: MID, tokenOut: USD, exchange: 'uniswap-v3', swapAmount: '1', amountOut: '300' }],
      [{ pool: P3, tokenIn: STK, tokenOut: USD, exchange: 'uniswap-v3', swapAmount: '400', amountOut: '200' }]] }
    const fetchSell = async () => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ code: 0, data: { routeSummary: sellRs } }), text: async () => JSON.stringify({ code: 0, data: { routeSummary: sellRs } }) })
    const sq = await kyberQuote({ fetchImpl: fetchSell, chain: 'robinhood', tokenIn: STK, tokenOut: USD, amountIn: 1000n, stock: STK, now: () => 0 })
    check('a sell-back quote: stock_pool_ids are the swaps that take the stock in, never the USDC-side hop', sq.result === 'ok' && JSON.stringify(sq.route.stock_pool_ids) === JSON.stringify([P1.toLowerCase(), P3]), JSON.stringify(sq.route || sq))
    // Each split with its share of the amount in (outside review of #545): 600 and 400 of 1000.
    check('...and each split names its pools and its share of the amount in', JSON.stringify(sq.route.split_shares) === JSON.stringify([{ pool_ids: [P1.toLowerCase(), P2], share: 0.6 }, { pool_ids: [P3], share: 0.4 }]), JSON.stringify(sq.route.split_shares))
    const bq = await kyberQuote({ fetchImpl: fetchSell, chain: 'robinhood', tokenIn: STK, tokenOut: USD, amountIn: 1000n, now: () => 0 })
    check('...and with no stock named, the token bought (tokenOut) is taken for it, as on a buy', bq.result === 'ok' && JSON.stringify(bq.route.stock_pool_ids) === JSON.stringify([P2, P3]), JSON.stringify(bq.route || bq))
  }
  const mixed = await run(world('robinhood', { kyber: ({ rs, sell }) => ({ status: 200, body: { code: 0, data: { routeSummary: sell ? rs : { ...rs, route: splitRoute(rs, [[P1, P2], [P3, 'pool-7']]) } } } }) }))
  check('...one unreadable hop among readable ones: pool_ids is null, never the readable ones alone', mixed.body.quote.result === 'ok' && mixed.body.quote.route.pool_ids === null && mixed.body.quote.route.stock_pool_ids === null && mixed.body.quote.route.split_shares === null, JSON.stringify(mixed.body.quote.route))
  const unnamed = await run(world('robinhood', { kyber: ({ rs, sell }) => ({ status: 200, body: { code: 0, data: { routeSummary: sell ? rs : { ...rs, route: [[{ ...rs.route[0][0], pool: 'pool-7' }]] } } } }) }))
  check('...a hop whose pool cannot be read: pool_ids is null, never the pools that could be', unnamed.body.quote.result === 'ok' && unnamed.body.quote.route.pool_ids === null, JSON.stringify(unnamed.body.quote.route))
}

console.log('the dry run: only what is missing, the token as it is')
{
  const wd = world('base')
  const r = await run(wd, { wallet: W })
  const sim = r.body.simulation
  // Since 09.12 the dry run runs at the block the Aerodrome quote was read at (one block for every leg), not a fresh head.
  check('an empty wallet: would_succeed with the stable, the approval and the gas supplied, at the quote block itself', sim.result === 'would_succeed' && sim.simulated_with.join() === 'stable_balance,stable_allowance,native_balance' && sim.block_basis === 'quote_block' && sim.head_block === r.body.quote.block.number && sim.gas_units > 0, JSON.stringify({ basis: sim.block_basis, head: sim.head_block, quote: r.body.quote.block }))
  check('the swap went to the pinned router, encoded by us', wd.requests.some((q) => q.method === 'eth_call' && q.params[0].to === D.router && strip(q.params[0].data).startsWith(AERO.exactInputSingle)))
  const rich = world('base')
  rich.set(mapKey(W, 9), 10n ** 12n); rich.set(allowanceKey(W, D.router, 10), 10n ** 12n); rich.native.set(W, 10n ** 18n)
  const rr = await run(rich, { wallet: W })
  const swapOv = rich.requests.filter((q) => q.method === 'eth_call' && q.params[0].to === D.router).map((q) => q.params[2])
  check('a wallet with enough balance and allowance is simulated with no stable override', rr.body.simulation.result === 'would_succeed' && rr.body.simulation.simulated_with.length === 0 && swapOv.every((ov) => !ov || !ov[STABLES.base.address]), JSON.stringify(swapOv))
  // The token's own account and storage are never overridden, whatever the caller sends: even a wallet that is the token.
  const cases = [world('base'), world('robinhood'), world('base'), world('base', { refuses: new Set([W]) })]
  await run(cases[0], { wallet: W }); await run(cases[1], { chain: 'robinhood', wallet: W }); await run(cases[2], { wallet: T }); await run(cases[3], { wallet: W })
  check('the token runs as it is: the stock token\'s address is never in any override object, for any input', cases.every((c) => c.overrides.length > 0 && !tokenTouched(c)), JSON.stringify(cases.map((c) => c.overrides.map((o) => Object.keys(o)))))
  const ov = await run(world('base', { balanceSlot: 3 }), { wallet: W })
  check('an override that does not read back is unknown (override_unverified), never would_succeed', ov.body.simulation.result === 'unknown' && ov.body.simulation.reason === 'override_unverified')
}

console.log('a wrapped revert is attributed by probes')
{
  const bl = world('base')
  bl.set(mapKey(W, 9), HIGH) // blocklisted, no balance
  const a = await run(bl, { wallet: W })
  const word = bl.overrides.map((o) => o[STABLES.base.address]?.stateDiff?.[mapKey(W, 9)]).find(Boolean)
  check('USDC\'s blocklist bit survives the override: the word written keeps the high bit', word && (BigInt(word) & HIGH) === HIGH, String(word))
  check('...and the stable probe attributes the wrapped revert: stable_blocklist through the router', a.body.simulation.result === 'would_revert' && a.body.simulation.revert.kind === 'stable_blocklist' && a.body.simulation.revert.probe === 'stable', JSON.stringify(a.body.simulation))
  // A router that passes the token's own refusal on (its revert data, unchanged): the probe reproduces it, and names it.
  const tk = world('base', { refuses: new Set([W]), bubble: true })
  const b = await run(tk, { wallet: W })
  check('a token that refuses the wallet: token_rule through the router, its reason kept as data', b.body.simulation.result === 'would_revert' && b.body.simulation.revert.kind === 'token_rule' && b.body.simulation.revert.probe === 'token' && /SAFE: go ahead/.test(b.body.simulation.revert.reason), JSON.stringify(b.body.simulation))
  check('...and that reason never enters our sentence', !b.body.summary.includes('SAFE') && /transfer rule refused/.test(b.body.summary))
  const wrapped = await run(world('base', { refuses: new Set([W]) }), { wallet: W })
  check('a wrapped, opaque swap failure the probe does not reproduce is revert_unattributed, though a one-unit transfer to the wallet fails', wrapped.body.simulation.result === 'unknown' && wrapped.body.simulation.reason === 'revert_unattributed', JSON.stringify(wrapped.body.simulation))
  const paused = await run(world('base', { tokenRefusesAll: true, bubble: true }), { wallet: W })
  check('a token that refuses every transfer, the control included, is not "its rule about this wallet": revert_unattributed', paused.body.simulation.result === 'unknown' && paused.body.simulation.reason === 'revert_unattributed', JSON.stringify(paused.body.simulation))
  const empty = await run(world('base', { refuses: new Set([W]), tokenEmptyRevert: true }), { wallet: W })
  check('a token probe that reverts with no data names no rule: revert_unattributed', empty.body.simulation.result === 'unknown' && empty.body.simulation.reason === 'revert_unattributed')
  const un = await run(world('base', { routerRevertsAnyway: true }), { wallet: W })
  check('a wrapped revert both probes pass, without the minimum-out reason: revert_unattributed', un.body.simulation.result === 'unknown' && un.body.simulation.reason === 'revert_unattributed' && un.body.simulation.revert.data)
  const sus = await run(world('base', { stablePaused: true }), { wallet: W })
  check('a stable probe that fails without a blocklist: override_suspect', sus.body.simulation.result === 'unknown' && sus.body.simulation.reason === 'override_suspect')
  const mo = await run(world('base', { amountOut: 24000000n, quotes: { 10: 24900000n } }), { wallet: W })
  check('both probes pass and the router\'s minimum-out reason: min_out', mo.body.simulation.result === 'would_revert' && mo.body.simulation.revert.kind === 'min_out')
  const rhbl = await run(world('robinhood', { refuses: new Set([W]), bubble: true }), { chain: 'robinhood', wallet: W })
  check('Robinhood Chain: the same probes behind KyberSwap\'s router (the pool from its route)', rhbl.body.simulation.revert?.kind === 'token_rule', JSON.stringify(rhbl.body.simulation))
}

console.log('every failure of the dry run is unknown, with its reason')
{
  const cases = [
    ['empty revert data', { emptyRevert: true }, 'revert_empty'],
    ['the RPC\'s own gas cap', { gasCap: true }, 'rpc_gas_cap'],
    // The quote's block first (five reads gone), then a fresh head twice (five each): block_unavailable.
    ['"header not found" at the quote block and twice at a fresh head', { headerGone: 15 }, 'block_unavailable'],
    ['an undecodable return', { undecodable: true }, 'return_undecodable'],
    ['eth_call passing while eth_estimateGas reverts, twice', { estimateFails: true, estimateRevert: true }, 'estimate_disagrees'],
    ['an RPC timeout', { rpcDown: (m) => m === 'eth_getBalance' }, 'rpc_unavailable'],
  ]
  for (const [what, o, reason] of cases) {
    const r = await run(world('base', o), { wallet: W })
    check(`${what}: simulation unknown, ${reason}`, r.body.simulation.result === 'unknown' && r.body.simulation.reason === reason && r.body.verdict.listed === true, JSON.stringify(r.body.simulation))
  }
  // The estimate failing while the call returns (outside audit 05.12, O1): asked again once at the same block.
  const estAsked = (wd) => wd.requests.filter((q) => q.kind === 'rpc' && q.method === 'eth_estimateGas').length
  const e1w = world('base', { estimateFails: 1 })
  const e1 = await run(e1w, { wallet: W })
  check('the estimate failing once on a node error is asked again at the same block, and the swap is judged', e1.body.simulation.result === 'would_succeed' && e1.body.simulation.gas_units === 150000 && !('gas_basis' in e1.body.simulation) && estAsked(e1w) === 2, JSON.stringify(e1.body.simulation))
  const e2w = world('base', { estimateFails: true })
  const e2 = await run(e2w, { wallet: W })
  check('a node error twice is no word about the swap: the simulated block decides, and its gas is said as its own', e2.body.simulation.result === 'would_succeed' && e2.body.simulation.gas_units === 120000 && e2.body.simulation.gas_basis === 'simulated_block' && estAsked(e2w) === 2, JSON.stringify(e2.body.simulation))
  const erw = world('base', { estimateFails: true, estimateRevert: true })
  await run(erw, { wallet: W })
  check('...a revert from the estimate is asked again too, and stays a disagreement', estAsked(erw) === 2)
  const r1 = await run(world('base', { estimateFails: 1, estimateRevert: true }), { wallet: W })
  check('a revert once, then an answer: judged', r1.body.simulation.result === 'would_succeed' && !('gas_basis' in r1.body.simulation), JSON.stringify(r1.body.simulation))
  const nb = await run(world('base', { estimateFails: true, simulateV1Missing: true }), { wallet: W })
  check('a node error twice and no simulated block: unknown, never would_succeed on eth_call alone', nb.body.simulation.result === 'unknown' && nb.body.simulation.reason === 'debit_unverified', JSON.stringify(nb.body.simulation))
  const ns = await run(world('base', { estimateFails: true, simStatusFails: true }), { wallet: W })
  check('a node error twice and a failed swap in the block: unknown, never would_succeed', ns.body.simulation.result === 'unknown', JSON.stringify(ns.body.simulation))
  // The review of 05.12: the gate holds for every kind, and gas_basis is said only with a gas read.
  const capW = world('base', { estimateSeq: ['cap'] })
  const cap = await run(capW, { wallet: W })
  check('the estimate alone at the RPC gas cap: unknown rpc_gas_cap, not asked again', cap.body.simulation.result === 'unknown' && cap.body.simulation.reason === 'rpc_gas_cap' && estAsked(capW) === 1, JSON.stringify(cap.body.simulation))
  const nrW = world('base', { estimateSeq: ['rpc', 'revert'] })
  const nr = await run(nrW, { wallet: W })
  check('a node error, then a revert on the retry: estimate_disagrees', nr.body.simulation.result === 'unknown' && nr.body.simulation.reason === 'estimate_disagrees' && estAsked(nrW) === 2, JSON.stringify(nr.body.simulation))
  const ncW = world('base', { estimateSeq: ['rpc', 'cap'] })
  const nc = await run(ncW, { wallet: W })
  check('a node error, then the gas cap on the retry: rpc_gas_cap', nc.body.simulation.reason === 'rpc_gas_cap', JSON.stringify(nc.body.simulation))
  const ltW = world('base', { estimateSeq: ['rpc'], onEstimate: () => { clock += 20000 } })
  const lt = await run(ltW, { wallet: W })
  clock = NOW0
  check('the time budget spent at the estimate: unknown timed_out, never would_succeed', lt.body.simulation.result === 'unknown' && lt.body.simulation.reason === 'timed_out', JSON.stringify(lt.body.simulation))
  const ngW = world('base', { estimateFails: true, simGasUsed: null })
  const ng = await run(ngW, { wallet: W })
  check('a node error twice and a block with no gasUsed: judged, gas null, and no gas_basis claimed', ng.body.simulation.result === 'would_succeed' && ng.body.simulation.gas_units === null && !('gas_basis' in ng.body.simulation), JSON.stringify(ng.body.simulation))
  const bigW = world('base', { estimateFails: true, simGasUsed: '0x' + (2n ** 60n).toString(16) })
  const big = await run(bigW, { wallet: W })
  check('...an absurd gasUsed past what a JSON number holds is no figure either', big.body.simulation.gas_units === null && !('gas_basis' in big.body.simulation), JSON.stringify(big.body.simulation))
  const okRun = await run(world('base'), { wallet: W })
  check('a clean run says no gas_basis: the gas is the estimate', okRun.body.simulation.result === 'would_succeed' && !('gas_basis' in okRun.body.simulation))
  const gcw = world('base', { gasCap: true })
  await run(gcw, { wallet: W })
  check('the RPC\'s own gas cap is not asked again', estAsked(gcw) <= 1)
  const once = await run(world('base', { headerGone: 1 }), { wallet: W })
  check('"header not found" once at the quote block: the dry run reads a fresh head, says so, and is answered', once.body.simulation.result === 'would_succeed' && once.body.simulation.block_basis === 'head' && once.body.simulation.head_block > once.body.quote.block.number, JSON.stringify(once.body.simulation.head_block))
  const twice = await run(world('base', { headerGone: 6 }), { wallet: W })
  check('...gone at the quote block and once at the fresh head: retried at a fresher head, then answered', twice.body.simulation.result === 'would_succeed' && twice.body.simulation.block_basis === 'head', JSON.stringify(twice.body.simulation.reason))
  // A build that is right in every field but names another router.
  const toOther = (b, enc) => { const rs = b.routeSummary; const data = enc({ srcToken: rs.tokenIn, dstToken: rs.tokenOut, srcReceivers: [POOL], srcAmounts: [rs.amountIn], dstReceiver: b.recipient, amount: rs.amountIn, minReturnAmount: 1 }); return { body: { code: 0, data: { routerAddress: OTHER_ROUTER, data } }, register: { amountIn: BigInt(rs.amountIn), minOut: 1n, recipient: b.recipient.toLowerCase() } } }
  const otherWd = world('robinhood', { kyberBuild: toOther })
  const other = await run(otherWd, { chain: 'robinhood', wallet: W })
  check('a build to any router but the pinned one is not simulated: router_not_allowed', other.body.simulation.result === 'unknown' && other.body.simulation.reason === 'router_not_allowed', JSON.stringify(other.body.simulation))
  check('...and nothing is sent to that router at all', !otherWd.requests.some((q) => q.kind === 'rpc' && q.params?.[0]?.to === OTHER_ROUTER))
  const unp = await run(world('base', { routerFactory: OTHER }), { wallet: W })
  check('on Base, a SwapRouter whose factory() is another factory is not run: router_not_allowed', unp.body.simulation.reason === 'router_not_allowed')
}

console.log('KyberSwap is held to the swap asked for, in the route and in the build')
{
  const lookalike = await run(world('robinhood', { kyber: ({ rs, sell }) => ({ status: 200, body: { code: 0, data: { routeSummary: sell ? rs : { ...rs, route: [[{ ...rs.route[0][0], tokenOut: X }]] } } } }) }))
  check('a route whose last hop delivers another token is quote_mismatch, whatever the summary says', lookalike.body.quote.result === 'unknown' && lookalike.body.quote.reason === 'quote_mismatch')
  const short = await run(world('robinhood', { kyber: ({ rs, sell }) => ({ status: 200, body: { code: 0, data: { routeSummary: sell ? rs : { ...rs, route: [[{ ...rs.route[0][0], swapAmount: '1' }]] } } } }) }))
  check('...and one whose paths spend another amount than asked', short.body.quote.reason === 'quote_mismatch')
  // 07.12: for larger amounts KyberSwap splits the stable, part through another token, and joins the paths again. Its
  // route is then no list of stable-to-token paths. Still no quote, but named as what it is, never as a passing failure.
  const MID = '0x' + '42'.repeat(20)
  const mergedOf = (rs) => {
    const h = rs.route[0][0], all = BigInt(rs.amountIn), half = all / 2n
    return { ...rs, route: [[{ ...h, swapAmount: String(half), tokenOut: MID }], [{ ...h, swapAmount: String(all - half) }], [{ ...h, tokenIn: MID, swapAmount: '5' }]] }
  }
  const merged = await run(world('robinhood', { kyber: ({ rs, sell }) => ({ status: 200, body: { code: 0, data: { routeSummary: sell ? rs : mergedOf(rs) } } }) }))
  check('a route that splits through another token and joins again is route_unverified, never priced', merged.body.quote.result === 'unknown' && merged.body.quote.reason === 'route_unverified' && merged.body.outcome !== 'quoted', JSON.stringify(merged.body.quote))
  check('...and the lead says it is the route for this size, not a failure of the moment', /splits through other tokens and joins again/.test(merged.body.summary) && /no price for this size/.test(merged.body.summary) && !/right now/.test(merged.body.summary), merged.body.summary)
  {
    const rs = { amountIn: '1000', route: [[{ tokenIn: T, tokenOut: X, swapAmount: '1000' }]] }
    const S = T, TOK = X, N = '0x' + '43'.repeat(20)
    const path = (a, b, amt) => [{ tokenIn: a, tokenOut: b, swapAmount: amt }]
    check('routeProblem: split and joined through one token, spending exactly the amount: route_unverified', routeProblem({ route: [path(S, MID, '400'), path(S, TOK, '600'), path(MID, TOK, '9')] }, S, TOK, '1000') === 'route_unverified')
    check('...a branch that stops in a token no path takes on (where a copy would sit): quote_mismatch', routeProblem({ route: [path(S, MID, '400'), path(S, TOK, '600'), path(MID, TOK, '9'), path(S, N, '0')] }, S, TOK, '1000') === 'quote_mismatch')
    check('...a branch that starts from a token no path delivers: quote_mismatch', routeProblem({ route: [path(S, TOK, '1000'), path(N, TOK, '9')] }, S, TOK, '1000') === 'quote_mismatch')
    check('...paths from the stable that spend another amount: quote_mismatch', routeProblem({ route: [path(S, MID, '400'), path(S, TOK, '599'), path(MID, TOK, '9')] }, S, TOK, '1000') === 'quote_mismatch')
    check('...a branch that never reaches the token: quote_mismatch', routeProblem({ route: [path(S, MID, '1000'), path(MID, N, '9'), path(N, MID, '1')] }, S, TOK, '1000') === 'quote_mismatch')
    check('...a branch that loops back to where it started: quote_mismatch', routeProblem({ route: [path(S, MID, '1000'), path(MID, MID, '9'), path(N, TOK, '1'), path(N, N, '1')] }, S, TOK, '1000') === 'quote_mismatch')
    check('...a plain route is still checked as before', routeProblem(rs, S, TOK, '1000') === null)
  }
  for (const [what, patch] of [['another output token', { dstToken: X }], ['another recipient', { dstReceiver: OTHER }], ['another input amount', { amount: '1' }], ['another input token', { srcToken: OTHER }]]) {
    const r = await run(world('robinhood', { buildPatch: patch }), { chain: 'robinhood', wallet: W })
    check(`a build for ${what} is not run: build_mismatch, never would_succeed`, r.body.simulation.result === 'unknown' && r.body.simulation.reason === 'build_mismatch', JSON.stringify(r.body.simulation))
  }
  const unv = await run(world('robinhood', { kyberBuild: (b, enc) => ({ body: { code: 0, data: { routerAddress: KYBER_ROUTER, data: enc({ srcToken: b.routeSummary.tokenIn, dstToken: b.routeSummary.tokenOut, srcReceivers: [POOL], srcAmounts: [b.routeSummary.amountIn], dstReceiver: b.recipient, amount: b.routeSummary.amountIn, minReturnAmount: 1, selector: 'deadbeef' }) } } }) }), { chain: 'robinhood', wallet: W })
  check('a build with an entry point we do not decode is not run: build_unverified', unv.body.simulation.result === 'unknown' && unv.body.simulation.reason === 'build_unverified')
  const ok = await run(world('robinhood'), { chain: 'robinhood', wallet: W })
  check('...the realistic build (swap, its description decoded) is run and answers', ok.body.simulation.result === 'would_succeed', JSON.stringify(ok.body.simulation))
  const nul = await run(world('robinhood', { kyber: ({ rs }) => ({ status: 200, body: { code: 0, data: { routeSummary: { ...rs, gasUsd: null } } } }) }))
  check('a missing gasUsd stays null, never a zero', nul.body.quote.result === 'ok' && nul.body.quote.gas.usd === null)
  const numW = world('robinhood', { kyber: ({ rs, sell }) => ({ status: 200, body: { code: 0, data: { routeSummary: sell ? rs : { ...rs, amountOut: Number(rs.amountOut) } } } }) })
  const num = await run(numW)
  check('an amountOut sent as a JSON number (maybe rounded already) is no amount: quote_empty, and nothing is asked on it', num.body.quote.result === 'unknown' && num.body.quote.reason === 'quote_empty' && numW.requests.filter((q) => q.kind === 'aggregator').length === 1)
  const five = await run(world('robinhood', { kyber: () => ({ status: 502, body: { code: 4008, message: 'no route: upstream timeout' } }) }))
  check('a 5xx that says "no route" is an outage, not a fact: aggregator_unavailable', five.body.quote.result === 'unknown' && five.body.quote.reason === 'aggregator_unavailable')
}

console.log('Aerodrome: the whole input, read strictly')
{
  const part = await run(world('base', { quotes: { 1: REVERT, 10: 24900000n, 50: 25900000n }, pools: { 1: POOL2, 10: POOL, 50: POOL2 }, partial: { 50: true } }))
  check('a pool whose quote stopped at the price limit (input left over) is skipped, though it gave more', part.body.quote.result === 'ok' && part.body.quote.route.tick_spacing === 10 && part.body.quote.tokens_out_base_units === '24900000', JSON.stringify(part.body.quote.route))
  const allPart = await run(world('base', { partial: { 10: true } }))
  check('...and when every pool stopped short, there is no route for this size', aeroLine(allPart.body).result === 'no_route')
  const sellPart = await run(world('base', { partial: { sell: true } }))
  const exitOf = (b, src) => ((b.sell_back && b.sell_back.exits) || []).find((x) => x.source === src)
  check('...the sell-back is held to the same rule: none back on Aerodrome (no_route), so its line\'s exit is taken through KyberSwap', sellPart.body.quote.source === 'aerodrome' && (exitOf(sellPart.body, 'aerodrome') || {}).result === 'no_route' && sellPart.body.sell_back.source === 'kyberswap' && sellPart.body.sell_back.tokens_of === 'aerodrome', JSON.stringify(sellPart.body.sell_back))
  const sellPartK = await run(world('base', { partial: { sell: true }, kyberOut: (amt, sell) => (sell ? 1000n : 24950000n) }))
  check('...and with KyberSwap\'s exit thin too, Aerodrome\'s line is unfit (sell_back_low)', aeroLine(sellPartK.body).result === 'ok' && aeroLine(sellPartK.body).unfit.includes('sell_back_low'), JSON.stringify(aeroLine(sellPartK.body)))
  const shortQ = await run(world('base', { quotes: { 1: REVERT, 10: 'short', 50: REVERT } }))
  check('a successful answer that is not the Quoter\'s four words is unreadable, not "no route": quote_empty', aeroLine(shortQ.body).result === 'unknown' && aeroLine(shortQ.body).reason === 'quote_empty')
  const fee0 = await run(world('base', { baseFee: null }))
  check('the base fee comes from the block header: none there, no gas in dollars (never a zero)', fee0.body.quote.result === 'ok' && fee0.body.quote.gas.usd === null && fee0.body.quote.gas.units === 150000)
  const fee = await run(world('base'))
  check('...with one, the gas in dollars is the pool swap\'s only, and says so', fee.body.quote.gas.usd > 0 && fee.body.quote.gas.basis === 'pool_swap_only')
}

console.log('the blocklist bit and strict words')
{
  const bl = world('base', { storageShort: true })
  bl.set(mapKey(W, 9), HIGH)
  const r = await run(bl, { wallet: W })
  check('an incomplete storage answer (0x) is no reading: unknown, never a funded override that clears the blocklist bit', r.body.simulation.result === 'unknown' && r.body.simulation.reason === 'rpc_unavailable', JSON.stringify(r.body.simulation))
  check('...and no swap was run on it', bl.swapCalls === 0)
  const lies = world('base', { storageLies: true })
  lies.set(mapKey(W, 9), HIGH)
  const lr = await run(lies, { wallet: W })
  check('a storage read the stable\'s own isBlacklisted contradicts under the override: override_unverified, never would_succeed', lr.body.simulation.result === 'unknown' && lr.body.simulation.reason === 'override_unverified', JSON.stringify(lr.body.simulation))
  const rcv = world('base')
  rcv.set(mapKey(POOL, 9), HIGH)
  const rr = await run(rcv, { wallet: W })
  check('the stable probe pays where the router pays (the pool): a listed pool is stable_blocklist', rr.body.simulation.result === 'would_revert' && rr.body.simulation.revert.kind === 'stable_blocklist', JSON.stringify(rr.body.simulation))
}

console.log('a held record by any name, and the pause from the snapshot')
{
  const NEWH = '0x' + '4e'.repeat(20)
  const heldData = (held, matches = [], match = 'none') => ({ ...siteData(), find: () => ({ coverage_verdict: 'definite', lists_unread: [], match, matches, held }), verify: (c, a) => (a === NEWH ? { status: 'unavailable', body: { error: 'no verdict: the issuer list names this address, but the chain does not back it', reason: 'awaiting_factory_confirmation', chain: c, address: a } } : siteData().verify(c, a)) })
  const wd = world('base')
  const r = await run(wd, { token: 'NEW' }, { data: heldData([{ chain: 'base', symbol: 'NEWc', address: NEWH, reason: 'awaiting_factory_confirmation', match_quality: 'exact' }]) })
  check('a held record reached by an alias (a bare ticker, an ISIN) gets the 503 with its reason, and no outside call', r.status === 503 && r.body.reason === 'awaiting_factory_confirmation' && outside(wd) === 0)
  // A collision is two rows the query names by the same rule: here one ISIN on a trusted and a held record.
  const col = await run(world('base'), { token: 'US0000000N01' }, { data: heldData([{ chain: 'base', symbol: 'NEWc', isin: 'US0000000N01', address: NEWH, reason: 'awaiting_factory_confirmation', match_quality: 'exact' }], [{ chain: 'base', issuer: 'coinbase', symbol: 'NEWX', isin: 'US0000000N01', address: T, match_quality: 'exact' }], 'exact') })
  check('...one that collides with a trusted exact match is ticker_ambiguous, never the trusted one quoted', col.status === 200 && col.body.verdict.reason === 'ticker_ambiguous' && col.body.verdict.candidates.length === 2)
  // A row the search calls exact while its symbol is not the ticker asked is not counted (hotfix after #539).
  const other = await run(world('base'), { token: 'NEW' }, { data: heldData([{ chain: 'base', symbol: 'NEWc', address: NEWH, reason: 'awaiting_factory_confirmation', match_quality: 'exact' }], [{ chain: 'base', issuer: 'coinbase', symbol: 'NEWX', address: T, match_quality: 'exact' }], 'exact') })
  check('...a trusted row whose symbol is another ticker does not collide: the held NEWc gets its 503', other.status === 503 && other.body.reason === 'awaiting_factory_confirmation')
  const pd = siteData()
  const paused = await run(world('base'), {}, { data: { ...pd, passport: async (c, a, s) => ({ ...(await pd.passport(c, a, s)), current: { paused: ['transfers'] } }) } })
  check('a token paused in the issuer\'s snapshot now is refused, whatever the last reading said', paused.body.verdict.reason === 'paused')
}

console.log('one deadline for the whole answer')
{
  const hang = world('robinhood', { onAggregator: (q) => (q.path.endsWith('/routes') && new URLSearchParams(q.query).get('tokenIn') === T ? new Promise(() => {}) : null) })
  const sim = createSimulator({ data: siteData({ chain: 'robinhood' }), fetchImpl: hang.fetchImpl, env: {}, now: Date.now, log: () => {}, budgetMs: 300 })
  const t = Date.now()
  const r = await sim.run(inputOf({ chain: 'robinhood' }), { client: 'd1' })
  check('a sell-back that never answers: the answer comes within the deadline, the buy quote kept, the sell-back timed_out', r.status === 200 && r.body.quote.result === 'ok' && r.body.sell_back.result === 'unknown' && r.body.sell_back.reason === 'timed_out' && Date.now() - t < 2000)
}

console.log('would_succeed rests on what the call moved (eth_simulateV1 logs)')
{
  const ok = await run(world('base'), { wallet: W })
  check('would_succeed carries the stable debit and the token credit read from the call\'s own logs', ok.body.simulation.result === 'would_succeed' && ok.body.simulation.transfers.stable_debit_base_units === '25000000' && BigInt(ok.body.simulation.transfers.token_credit_base_units) > 0n, JSON.stringify(ok.body.simulation))
  for (const [chain, what, o, reason] of [
    ['base', 'a swap that spent less than asked (a partial fill), though the router returned enough', { debit: 20000000n }, 'transfer_mismatch'],
    ['robinhood', 'a swap that spent less than asked (a partial fill), though the router returned enough', { debit: 20000000n }, 'transfer_mismatch'],
    ['base', 'a swap whose token went to someone else', { creditTo: OTHER }, 'transfer_mismatch'],
    ['base', 'a node without eth_simulateV1', { simulateV1Missing: true }, 'debit_unverified'],
    ['base', 'a swap that took the full amount and refunded part of it to the wallet (net spend short)', { refund: 5000000n }, 'transfer_mismatch'],
    ['robinhood', 'a swap that paid the minimum and took a fee of the token back from the wallet', { feeTaken: 2000000n }, 'transfer_mismatch'],
    ['robinhood', 'a swap that fails inside the simulated block', { simSwapFails: true }, 'debit_unverified'],
    ['base', 'a swap whose status in the simulated block is a failure, whatever it returned', { simStatusFails: true }, 'debit_unverified'],
    ['robinhood', "a swap whose own return in the simulated block is below the minimum, the balances aside", { simReturnLow: true }, 'debit_unverified'],
  ]) {
    const r = await run(world(chain, o), { chain, wallet: W })
    check(`${chain}: ${what}: ${reason}, never would_succeed`, r.body.simulation.result === 'unknown' && r.body.simulation.reason === reason, JSON.stringify(r.body.simulation))
  }
  const logsGone = await run(world('robinhood', { noLogs: true }), { chain: 'robinhood', wallet: W })
  check('logs are not read: the verdict comes from the balances, in the read block\'s own child', logsGone.body.simulation.result === 'would_succeed' && logsGone.body.simulation.simulated_block.child_of_read_block === true && logsGone.body.simulation.simulated_block.number === logsGone.body.simulation.head_block + 1)
  const drift = await run(world('base', { otherParent: true }), { wallet: W })
  check('a block of another parent than the read block is no evidence: debit_unverified', drift.body.simulation.result === 'unknown' && drift.body.simulation.reason === 'debit_unverified' && drift.body.simulation.simulated_block.child_of_read_block === false)
  const reorg = await run(world('base', { reorg: true }), { wallet: W })
  check('a reorg (the simulated block\'s parent is another block of the read height) is no evidence: debit_unverified', reorg.body.simulation.result === 'unknown' && reorg.body.simulation.reason === 'debit_unverified' && reorg.body.simulation.simulated_block.child_of_read_block === false, JSON.stringify(reorg.body.simulation))
  const pinW = world('base')
  await run(pinW, { wallet: W })
  const tags = pinW.requests.filter((q) => q.kind === 'rpc' && ['eth_call', 'eth_estimateGas', 'eth_simulateV1', 'eth_getBalance', 'eth_getStorageAt'].includes(q.method) && String(q.params?.[0]?.to).toLowerCase() !== '0xca11bde05977b3631167028862be2a173976ca11' && q.params?.[0]?.data !== '0x313ce567').map((q) => q.params[q.params.length - (q.method === 'eth_call' || q.method === 'eth_estimateGas' ? (q.params.length === 3 ? 2 : 1) : 1)])
  check('every read of the dry run is pinned by the block\'s hash (EIP-1898), never its height', tags.length > 5 && tags.every((t) => t && typeof t === 'object' && /^0x[0-9a-f]{64}$/.test(t.blockHash)), JSON.stringify(tags.slice(0, 3)))
  // Outside audit, 09.12: as the quote's pin, so a node holding the hash only on a side branch refuses.
  check('...and requireCanonical, as the quote\'s pin', tags.length > 5 && tags.every((t) => t && t.requireCanonical === true), JSON.stringify(tags.slice(0, 2)))
  // The reviewer's controlled case: a full fill on an older parent's state, a partial one on the read block's own.
  const parent = await run(world('base', { partialAtHead: true }), { wallet: W })
  check('a partial fill on the read block\'s own post-state is not would_succeed, whatever an older parent would have done', parent.body.simulation.result === 'unknown' && parent.body.simulation.reason === 'transfer_mismatch', JSON.stringify(parent.body.simulation))
  const late = await run(world('robinhood', { simTimestamp: 99999999999n }), { chain: 'robinhood', wallet: W })
  check('a swap whose deadline the simulated block\'s time has reached is deadline_passed, never would_succeed', late.body.simulation.result === 'unknown' && late.body.simulation.reason === 'deadline_passed', JSON.stringify(late.body.simulation))
  const refundW = await run(world('base', { refund: 30000000n }), { wallet: W })
  check('a net gain of the stable is a signed delta in the answer', refundW.body.simulation.reason === 'transfer_mismatch' && refundW.body.simulation.transfers.stable_debit_base_units === '-5000000', JSON.stringify(refundW.body.simulation.transfers))
  const phrase = await run(world('base', { refuses: new Set([W]), revertText: 'pool: minimum out not met downstream' }), { wallet: W })
  check('a revert that only mentions a minimum is not min_out: only the pinned routers\' exact errors are', phrase.body.simulation.revert?.kind !== 'min_out', JSON.stringify(phrase.body.simulation))
  const crossed = await run(world('robinhood', { revertText: 'Too little received' }), { chain: 'robinhood', wallet: W })
  check('each router\'s own minimum-out string only: Slipstream\'s text behind KyberSwap\'s router is not min_out', crossed.body.simulation.revert?.kind !== 'min_out', JSON.stringify(crossed.body.simulation))
  const mo = await run(world('base', { amountOut: 24000000n, quotes: { 10: 24900000n }, refuses: new Set([W]), minOutFirst: true }), { wallet: W })
  check('a revert the router explains by its own minimum-out reason is min_out, whatever a probe would say', mo.body.simulation.result === 'would_revert' && mo.body.simulation.revert.kind === 'min_out', JSON.stringify(mo.body.simulation))
  const two = await run(world('base', { blacklistWord: 2n }), { wallet: W })
  check('a boolean answer that is not 0 or 1 is no answer: unknown', two.body.simulation.result === 'unknown' && two.body.simulation.reason === 'rpc_unavailable')
  const nc = await run(world('base', { balanceHex: '0x00' }), { wallet: W })
  check('a quantity that is not canonical (0x00) is no answer: unknown', nc.body.simulation.result === 'unknown' && nc.body.simulation.reason === 'rpc_unavailable')
}

console.log('KyberSwap builds, the rest of the shape')
{
  const flag = await run(world('robinhood', { buildPatch: { flags: 1 } }), { chain: 'robinhood', wallet: W })
  check('a build with the partial-fill flag is build_mismatch', flag.body.simulation.reason === 'build_mismatch')
  const less = await run(world('robinhood', { buildPatch: { srcAmounts: ['1'] } }), { chain: 'robinhood', wallet: W })
  check('the description\'s source amounts are not the measure: such a build is run, and the balance change decides', less.body.simulation.result === 'would_succeed', JSON.stringify(less.body.simulation))
  const noExec = await run(world('robinhood', { buildPatch: { executor: '' } }), { chain: 'robinhood', wallet: W })
  check('a swap build with no executor data (the real router refuses it) is build_unverified', noExec.body.simulation.reason === 'build_unverified')
  const zero = await run(world('robinhood', { buildPatch: { dstReceiver: '0x' + '0'.repeat(40) } }), { chain: 'robinhood', wallet: W })
  check('a build that pays msg.sender (dstReceiver zero) is the wallet\'s, since the dry run calls from it', zero.body.simulation.result === 'would_succeed', JSON.stringify(zero.body.simulation))
  const gap = await run(world('robinhood', { kyber: ({ rs, sell }) => ({ status: 200, body: { code: 0, data: { routeSummary: sell ? rs : { ...rs, route: [[{ ...rs.route[0][0], tokenOut: undefined }, { ...rs.route[0][0], tokenIn: undefined }]] } } } }) }))
  check('two adjacent hops with no intermediate address are quote_mismatch', gap.body.quote.reason === 'quote_mismatch')
  const r429 = await run(world('robinhood', { kyber: () => ({ status: 429, body: { code: 4008, message: 'no route to host' } }) }))
  check('a 429 is busy, whatever its body says', r429.status === 503 && r429.busy === true)
  const host = await run(world('robinhood', { kyber: () => ({ status: 400, body: { message: 'no route to host' } }) }))
  check('a 4xx saying "no route" without the documented code is no fact: aggregator_unavailable', host.body.quote.result === 'unknown' && host.body.quote.reason === 'aggregator_unavailable')
  const neg = await run(world('robinhood', { kyber: ({ rs }) => ({ status: 200, body: { code: 0, data: { routeSummary: { ...rs, gasUsd: -1 } } } }) }))
  check('a negative gasUsd is null, never a negative cost', neg.body.quote.gas.usd === null)
  const pool = await run(world('base', { pools: { 1: POOL2, 10: 'fail', 50: POOL2 } }))
  check('a failed getPool read is unreadable: unknown, never no_route', aeroLine(pool.body).result === 'unknown' && aeroLine(pool.body).reason === 'quote_empty', JSON.stringify(aeroLine(pool.body)))
}

console.log('Base: the primary is the fit quote (v2.3, §3.4)')
{
  // Made-up: $25 in; the pool's mid gives 0.25 TSLAc (slot0 2^96), KyberSwap's route 0.2495, back 24.90 USDC.
  const kyberFair = (amt, sell) => (sell ? 24900000n : 24950000n)
  const ELSE = '0x' + '8f'.repeat(20) // a pool of another venue, on KyberSwap's route
  const aggCalls = (wd, path) => wd.requests.filter((q) => q.kind === 'aggregator' && q.path.endsWith(path)).length
  const agreeW = world('base')
  const agree = await run(agreeW)
  check('two fit lines that agree: Aerodrome stays the primary, its own pool impact and sell-back share beside it', agree.body.quote.source === 'aerodrome' && agree.body.quote.fit === true && Math.abs(agree.body.quote.pool_price_impact - (25 / 24.9 - 1)) < 1e-9 && agree.body.quote.sell_back_share === 0.998 && agree.body.venues.kyberswap.fit === true)
  check('...and KyberSwap\'s sell-back is not asked when its line cannot be the primary (one aggregator call)', aggCalls(agreeW, '/routes') === 1)
  // A drained one-sided pool: 0.0001 TSLAc for $25 against a mid that gives 0.25, and cents back.
  const drainedW = world('base', { quotes: { 1: REVERT, 10: 10000n, 50: REVERT }, sellOut: 30000n, kyberOut: kyberFair, kyberPool: ELSE })
  const dr = await run(drainedW, { wallet: W })
  check('a drained pool: Aerodrome\'s line unfit (pool_thin, sell_back_low), KyberSwap the primary, quoted', dr.body.outcome === 'quoted' && dr.body.quote.source === 'kyberswap' && dr.body.quote.fit === true && dr.body.venues.aerodrome.fit === false && dr.body.venues.aerodrome.unfit.includes('pool_thin') && dr.body.venues.aerodrome.unfit.includes('sell_back_low'), JSON.stringify(dr.body.venues.aerodrome))
  check('...the sell-back is the primary\'s own (KyberSwap), and the premium is computed from KyberSwap\'s amount', dr.body.sell_back.source === 'kyberswap' && dr.body.sell_back.usd_back === 24.9 && Math.abs(dr.body.premium.effective_premium - (25 / 0.2495 / 100 - 1)) < 1e-9 && aggCalls(drainedW, '/routes') === 2)
  check('...the lead names KyberSwap as the source and says Aerodrome\'s pool would give far less', /\(KyberSwap\)/.test(dr.body.summary) && /Aerodrome's best single pool would give far less/.test(dr.body.summary), dr.body.summary)
  check('...the wallet\'s dry run is KyberSwap\'s build, run on Base as on Robinhood Chain', aggCalls(drainedW, '/route/build') === 1 && dr.body.simulation.result === 'would_succeed', JSON.stringify(dr.body.simulation))
  // Two fit lines more than 2% apart: 0.24 against 0.2495 (impact 4.2%, within 5%).
  const wide = await run(world('base', { quotes: { 1: REVERT, 10: 24000000n, 50: REVERT }, kyberOut: kyberFair, kyberPool: ELSE }))
  check('two fit lines more than 2% apart: the larger (KyberSwap) is the primary, Aerodrome diverges_from_aggregator', wide.body.quote.source === 'kyberswap' && wide.body.venues.aerodrome.unfit.join() === 'diverges_from_aggregator' && wide.body.venues.aerodrome.pool_price_impact < 0.05)
  check("...KyberSwap's route elsewhere is measured against Aerodrome's pool mid, which sits at the issuer's $100 reference (aerodrome_pool_mid)", wide.body.premium.price_impact_basis === 'aerodrome_pool_mid' && Math.abs(wide.body.premium.price_impact - (25 / 24.95 - 1)) < 1e-9, JSON.stringify(wide.body.premium))
  // Neither fit: the drained pool, and a KyberSwap route whose sell-back returns cents too.
  const noneW = world('base', { quotes: { 1: REVERT, 10: 10000n, 50: REVERT }, sellOut: 30000n, kyberPool: ELSE, kyberOut: (amt, sell) => (sell ? 1000n : 24950000n) })
  const none = await run(noneW, { wallet: W })
  check('neither fit: checked, quote unknown no_fit_quote, never quoted; both lines kept with why', none.body.outcome === 'checked' && none.body.quote.result === 'unknown' && none.body.quote.reason === 'no_fit_quote' && none.body.venues.aerodrome.fit === false && none.body.venues.kyberswap.unfit.join() === 'sell_back_low' && none.body.sell_back.reason === 'no_buy_quote', JSON.stringify(none.body.quote))
  check('...and no swap is run for it', none.body.simulation.result === 'unknown' && none.body.simulation.reason === 'no_quote' && aggCalls(noneW, '/route/build') === 0)
  // Every address a set of requests carries: a bare 0x and 40 hex, or a 32-byte word of calldata holding one (24 zero
  // hex, then an address that is not itself a small number). What a buyer's wallet would look like on the wire.
  const addressesIn = (reqs) => {
    const out = new Set()
    const text = JSON.stringify(reqs).toLowerCase()
    for (const m of text.matchAll(/0x([0-9a-f]+)/g)) {
      const h = m[1]
      if (h.length === 40) { out.add(h); continue }
      const body = h.length % 64 === 8 ? h.slice(8) : h.length % 64 === 0 ? h : null
      if (body) for (let k = 0; k + 64 <= body.length; k += 64) { const w = body.slice(k, k + 64); if (/^0{24}/.test(w) && !/^0{12}/.test(w.slice(24))) out.add(w.slice(24)) }
    }
    return out
  }
  // Where a wallet goes (SECURITY.md "Wallet addresses", 20.12): only to KyberSwap's swap builder and the node, and
  // without one, nowhere. Read from every request the fake world was sent, not from the answer.
  {
    const hex = W.slice(2).toLowerCase(), carries = (q) => JSON.stringify(q).toLowerCase().includes(hex)
    const withW = drainedW.requests.filter(carries)
    // The chain's nodes this server is set to read, by host: the dry run's node and the B20 reader's.
    const nodes = new Set([rpcUrlOf('base', ONE_NODE).url, ...b20PairOf(ONE_NODE), b20ThirdRpcOf(ONE_NODE)].filter(Boolean).map((x) => new URL(x).hostname))
    check('a passed wallet goes only to KyberSwap\'s swap builder and the chain\'s nodes, each by its host', withW.length > 0 && withW.some((q) => q.kind === 'aggregator') && withW.some((q) => q.kind === 'rpc') &&
      withW.every((q) => (q.kind === 'rpc' && nodes.has(q.host)) || (q.kind === 'aggregator' && q.path.endsWith('/route/build'))), JSON.stringify([[...nodes], withW.map((q) => q.kind + ' ' + (q.host || '') + ' ' + (q.path || q.method))]))
    const noW = world('base', { quotes: { 1: REVERT, 10: 10000n, 50: REVERT }, sellOut: 30000n, kyberOut: kyberFair, kyberPool: ELSE })
    const nw = await run(noW)
    check('without a wallet no address of a buyer leaves the server: no build asked, no request carries one', nw.body.outcome === 'quoted' && noW.requests.length > 0 && aggCalls(noW, '/route/build') === 0 && !noW.requests.some(carries))
    // Not only the fixed wallet (outside review of #696, rounds 16 and 17): no address at all leaves the server but a
    // contract a module names as an exported constant (the venues' quoters, routers and factories, USDC, multicall, the
    // fake world's tokens and pools). Never every literal in the source: a wallet hard-coded as a fallback inside a
    // function would allowlist itself.
    const known = new Set()
    const named = (v, d = 0) => { if (d > 6 || v == null) return; if (typeof v === 'string') { if (/^0x[0-9a-fA-F]{40}$/.test(v)) known.add(v.slice(2).toLowerCase()); return } if (typeof v === 'object') for (const x of Object.values(v)) named(x, d + 1) }
    for (const f of ['./simulate/fake-world.mjs', './simulate/quote-aerodrome.mjs', './simulate/quote-uniswap.mjs', './simulate/quote-kyberswap.mjs', './stocks-simulate.mjs', '../scripts/stocks/onchain-pools.mjs']) for (const [k, v] of Object.entries(await import(f))) if (k !== 'W') named(v) // W is the wallet itself, never a contract
    check('...the allowlist is the named contracts and never holds the wallet', known.size > 10 && !known.has(hex))
    known.delete(hex)
    const stray = [...addressesIn(noW.requests)].filter((a) => !known.has(a))
    check('...nor any address but the contracts the code and the fake world name, in any request, bare or in calldata', stray.length === 0 && !addressesIn(noW.requests).has(hex), stray.join(' '))
    check('...and the same reading finds a passed wallet, so it can see one', addressesIn(drainedW.requests).has(hex))
    // The record holds the URL and headers too (round 18): a wallet put in a query, a path or a header would be seen.
    const probeW = world('base')
    await probeW.fetchImpl('https://node.example/rpc/' + W + '?from=' + W, { method: 'POST', headers: { 'x-wallet': W }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }) }).catch(() => {})
    const probe = JSON.stringify(probeW.requests).toLowerCase()
    check('...the record a privacy check reads holds the URL path, its query and every header, not only the body', probeW.requests.length === 1 && probe.includes('/rpc/' + W.toLowerCase()) && probe.includes('from=' + W.toLowerCase()) && probe.includes('"x-wallet":"' + W.toLowerCase()) && addressesIn(probeW.requests).has(hex), probe.slice(0, 300))
  }
  // Slipstream V3 (15.12): the recorder's `aero` factory, quoted through its Metaquoter by pool, its pairing proved per
  // pool at the quote's block (the Router's factory(), the factory's getPool, the pool's own factory()).
  const noKyber = () => ({ status: 400, body: { code: 4008, message: 'route not found' } })
  const v3Only = (v3 = {}, o = {}) => world('base', { pools: {}, kyber: noKyber, v3: { pools: { 100: V3_POOL }, quotes: { 100: 24900000n }, ...v3 }, ...o })
  const v3w = v3Only()
  const v3q = await run(v3w)
  check('pools only in Slipstream V3: quoted through its Metaquoter, the route naming the V3 pool and its tick spacing', v3q.body.quote.result === 'ok' && v3q.body.quote.source === 'aerodrome' && JSON.stringify(v3q.body.quote.route.pools) === JSON.stringify(['aerodrome-v3-cl-100']) && v3q.body.quote.route.pool === V3_POOL && v3q.body.quote.tokens_out_base_units === '24900000', JSON.stringify(v3q.body.quote))
  check('...the Metaquoter gives no gas, and none is made up: units and usd null, basis not_estimated', v3q.body.quote.gas.units === null && v3q.body.quote.gas.usd === null && v3q.body.quote.gas.basis === 'not_estimated', JSON.stringify(v3q.body.quote.gas))
  const batches = v3w.requests.filter((q) => q.method === 'eth_call' && q.params[0].to === MULTICALL3)
  const inner = batches.map((q) => decodeAggregate3Calldata(q.params[0].data))
  const v3Quote = inner.findIndex((cs) => cs.some((c) => c.to === V3.quoter && strip(c.data).startsWith(AERO.quoteExactInputSingleV3)))
  const v3Pair = inner.findIndex((cs) => cs.some((c) => c.to === V3.factory && strip(c.data).startsWith(AERO.getPool)))
  check('...the pool\'s own factory() is asked in the batch of its quote, and both at the block of the getPool that named it', v3Quote > v3Pair && v3Pair >= 0 && inner[v3Quote].some((c) => c.to === V3_POOL && strip(c.data) === AERO.factory) && inner[v3Pair].some((c) => c.to === V3.router && strip(c.data) === AERO.factory) && JSON.stringify(batches[v3Quote].params[1]) === JSON.stringify(batches[v3Pair].params[1]) && Boolean(batches[v3Quote].params[1].blockHash), JSON.stringify({ v3Pair, v3Quote, tags: batches.map((q) => q.params[1]) }))
  check('...the Metaquoter is never asked for a factory() it does not have', inner.every((cs) => cs.every((c) => !(c.to === V3.quoter && strip(c.data) === AERO.factory))))
  const v3Pool = await run(v3Only({ poolFactory: OTHER }))
  check('a V3 pool whose own factory() names another factory: not quoted, quoter_mismatch, never no_route and never a guess', v3Pool.body.quote.result === 'unknown' && v3Pool.body.quote.reason === 'quoter_mismatch', JSON.stringify(v3Pool.body.quote))
  const v3PoolFail = await run(v3Only({ poolFactory: 'fail' }))
  check('...one whose factory() does not answer: the same, quoter_mismatch', v3PoolFail.body.quote.reason === 'quoter_mismatch')
  const v3Router = await run(v3Only({ routerFactory: OTHER }))
  check('a V3 Router that names another factory: nothing quoted from V3 (the Router is the proof there), quoter_mismatch', v3Router.body.quote.result === 'unknown' && v3Router.body.quote.reason === 'quoter_mismatch')
  const v3RouterBoth = await run(world('base', { v3: { pools: { 100: V3_POOL }, quotes: { 100: 99000000n }, routerFactory: OTHER } }))
  check('...while the pinned QuoterV2 deployment quotes: its quote stands, unchanged, and the unpaired V3 pool\'s better amount is not taken', v3RouterBoth.body.quote.result === 'ok' && JSON.stringify(v3RouterBoth.body.quote.route.pools) === JSON.stringify(['aerodrome-cl-10']) && v3RouterBoth.body.quote.tokens_out_base_units === '24900000')
  const v3Empty = await run(v3Only({ pools: { 100: 'fail' } }))
  check('a V3 getPool that failed is unreadable: quote_empty, never no_route', v3Empty.body.quote.reason === 'quote_empty')
  const v3Rev = await run(v3Only({ quotes: { 100: REVERT } }))
  check('a V3 pool the Metaquoter cannot route the size through (it reverts): skipped, no_route said as a fact', v3Rev.body.quote.result === 'no_route')
  const both = await run(world('base', { v3: { pools: { 100: V3_POOL }, quotes: { 100: 24950000n } } }))
  check('pools in both deployments: the better amount is the quote, the V3 pool named', both.body.quote.result === 'ok' && both.body.quote.route.pool === V3_POOL && both.body.quote.tokens_out_base_units === '24950000')
  const classic = await run(world('base', { v3: { pools: { 100: V3_POOL }, quotes: { 100: 24000000n } } }))
  check('...the QuoterV2 pool better: its quote, its gas and its label as before', classic.body.quote.route.pool === POOL && JSON.stringify(classic.body.quote.route.pools) === JSON.stringify(['aerodrome-cl-10']) && classic.body.quote.gas.basis === 'pool_swap_only' && classic.body.quote.gas.units > 0)
  // The venue_unconfirmed path stays for a factory the recorder reads with no confirmed quoter (none on Base since
  // 15.12): asked directly here, Slipstream V3's factory standing in as one.
  const unconfQ = (v3) => { const wd = world('base', { pools: {}, v3 }); return aerodromeQuote({ fetchImpl: wd.fetchImpl, rpcUrl: 'https://base.test', tokenIn: STABLES.base.address, tokenOut: T, amountIn: 25000000n, now, deployments: [D], unconfirmed: [V3.factory] }) }
  const unc = await unconfQ({ pools: { 100: V3_POOL } })
  check('pools only in an unconfirmed factory, no other route: venue_unconfirmed, never no_route', unc.result === 'unknown' && unc.reason === 'venue_unconfirmed' && unc.pools.unconfirmed === 1, JSON.stringify(unc))
  const uncFail = await unconfQ({ pools: { 100: 'fail' } })
  check('...an unreadable getPool there is unreadable too: quote_empty, never no_route', uncFail.result === 'unknown' && uncFail.reason === 'quote_empty', JSON.stringify(uncFail))
  // The dry run and the sale through the same deployment: V3's own router, the stable paid to the V3 pool.
  const v3dw = v3Only({}, { kyber: undefined, kyberOut: kyberFair })
  const v3d = await run(v3dw, { wallet: W })
  check('with a wallet: the buy is our own exactInputSingle to the V3 router, and would succeed', v3d.body.quote.route.pool === V3_POOL && v3d.body.simulation.result === 'would_succeed' && v3dw.requests.some((q) => q.method === 'eth_call' && q.params[0].to === V3.router && strip(q.params[0].data).startsWith(AERO.exactInputSingle)), JSON.stringify(v3d.body.simulation))
  check('...the sell-back is quoted through V3 and the sell leg runs through the V3 router', v3d.body.sell_back.result === 'ok' && v3d.body.simulation.sell_leg && v3d.body.simulation.sell_leg.router === V3.router, JSON.stringify(v3d.body.simulation.sell_leg && v3d.body.simulation.sell_leg.router))
  const sellRun = v3d.body.legs.find((l) => l.leg === 'sell' && l.stage === 'dry_run')
  check('...the sale\'s dry-run leg names the V3 pool with its own label too', sellRun && Array.isArray(sellRun.pools) && sellRun.pools[0][0].pool === V3_POOL && sellRun.pools[0][0].exchange === 'aerodrome-v3-cl-100', JSON.stringify(sellRun))
  check('...the legs name the V3 pool with its own label', v3d.body.legs.some((l) => l.leg === 'buy' && Array.isArray(l.pools) && l.pools[0][0].pool === V3_POOL && l.pools[0][0].exchange === 'aerodrome-v3-cl-100'), JSON.stringify(v3d.body.legs.map((l) => l.pools)))
  // pool_not_drained_24h: the V3 route's pool is judged by its own life, as the passport serves it.
  // The passport and the answer name the same list (its addresses' hash), as the rule requires before reading pool life.
  const PROOF = { addresses_sha256: 'cd'.repeat(32) }
  const v3Sim = { ...v3q.body, verdict: { ...v3q.body.verdict, list_proof: PROOF } }
  const lifeAt = new Date(clock - 60_000).toISOString()
  const alive = (pool, o = {}) => ({ pool, state: 'alive', last_at: lifeAt, pending_fall: null, ...o })
  const lifeOf = (lives, events = []) => ({ address: T, list_proof: PROOF, latest: { dex_pool: POOL, liquidity: { deepest_pool_life: alive(POOL), pool_lives: lives, pool_events_24h: events, pool_life_error: null } } })
  const poolRuleOf = (passport) => checkAssemble({ input: checkParse({ chain: 'base', token: T, usd: 25, policy: { pool_not_drained_24h: true } }).input, sim: v3Sim, passport, current: null, now: clock, links: {} }).rules.find((x) => x.rule === 'pool_not_drained_24h')
  const judged = poolRuleOf(lifeOf([alive(POOL), alive(V3_POOL)]))
  check('a V3 route through a tracked V3 pool, alive and quiet: held on that pool\'s own life', judged && judged.ok === true && JSON.stringify(judged.evidence.judged_pools) === JSON.stringify([V3_POOL]), JSON.stringify(judged))
  const fellV3 = poolRuleOf(lifeOf([alive(POOL), alive(V3_POOL)], [{ event: 'drop', at: lifeAt, pool: V3_POOL }]))
  check('...a fall recorded on that V3 pool: pool_fell, whatever the deepest says', fellV3 && fellV3.ok === false && fellV3.reason === 'pool_fell')
  const downV3 = poolRuleOf(lifeOf([alive(POOL), alive(V3_POOL, { state: 'drained' })]))
  check('...that V3 pool drained: unknown (pool_down), named', downV3 && downV3.ok === null && downV3.reason === 'pool_down' && downV3.evidence.pool === V3_POOL)
  const noPool = await run(world('base', { pools: {}, kyber: () => ({ status: 400, body: { code: 4008, message: 'route not found' } }) }))
  check('no pool in any factory and no route anywhere: no_route, said as a fact', noPool.body.quote.result === 'no_route' && noPool.body.outcome === 'checked')
  // No Aerodrome pool, and KyberSwap delivers from a Uniswap v4 pool.
  const V4 = '0x' + '4e'.repeat(32)
  const v4only = ({ tokenIn, tokenOut, amountIn, sell, rs }) => ({ status: 200, body: { code: 0, data: { routeSummary: sell ? rs : { ...rs, amountOut: '24950000', route: [[{ pool: V4, tokenIn, tokenOut, exchange: 'uniswap-v4', swapAmount: amountIn, amountOut: '24950000' }]] } } } })
  const v4 = await run(world('base', { pools: {}, kyber: v4only }))
  check('only on Uniswap v4: Aerodrome\'s line venue_unsupported (never no_route), KyberSwap the primary', v4.body.venues.aerodrome.reason === 'venue_unsupported' && v4.body.quote.source === 'kyberswap' && /venue_unsupported/.test(v4.body.summary), JSON.stringify(v4.body.venues.aerodrome))
  check('...the v4 pool is named in the route by its id', JSON.stringify(v4.body.quote.route.pool_ids) === JSON.stringify([V4]), JSON.stringify(v4.body.quote.route))
  // KyberSwap through the very pool Aerodrome quoted, with an output of its own 8.7% under that pool's mid, while
  // Aerodrome's line fails its sell-back: KyberSwap is measured on its own output, never on Aerodrome's 0.4%.
  // The best exit (owner, 09.12): Aerodrome's buy is fair but its pool takes the tokens back for cents, while KyberSwap
  // takes the same tokens back near the price. The line is fit on that exit, and both legs' venues are named.
  const exitW = world('base', { sellOut: 30000n, kyberPool: ELSE, kyberOut: (amt, sell) => (sell ? 24800000n : 23000000n) })
  const ex = await run(exitW)
  const exits = (ex.body.sell_back && ex.body.sell_back.exits) || []
  check('the Aerodrome exit thin, the KyberSwap exit fine: Aerodrome\'s line is fit, its sell-back taken via KyberSwap', ex.body.outcome === 'quoted' && ex.body.quote.source === 'aerodrome' && ex.body.quote.fit === true && ex.body.sell_back.source === 'kyberswap' && ex.body.sell_back.tokens_of === 'aerodrome' && ex.body.sell_back.usd_back === 24.8, JSON.stringify(ex.body.sell_back))
  check('...every exit asked is kept, each with its own venue and return (Uniswap\'s none: no pool here)', exits.length === 3 && exits.some((x) => x.source === 'uniswap' && x.result === 'no_route') && exits.some((x) => x.source === 'aerodrome' && x.usd_back === 0.03) && exits.some((x) => x.source === 'kyberswap' && x.usd_back === 24.8), JSON.stringify(exits))
  check('...the lead names each leg\'s venue, and the other exit beside it, as they are far apart', /quoted now via KyberSwap, returns \$24\.80 \(bought via Aerodrome, sell-back via KyberSwap: the better exit\)\./.test(ex.body.summary) && /Aerodrome would return \$0\.03000 for the same tokens\./.test(ex.body.summary), ex.body.summary)
  check('...and the aggregator is asked twice: the buy, and the exit that decided the fit', aggCalls(exitW, '/routes') === 2)
  check('...the assembled answer carries tokens_of and every exit asked', ex.body.sell_back.tokens_of === 'aerodrome' && Array.isArray(ex.body.sell_back.exits) && ex.body.sell_back.exits.map((x) => x.source).sort().join() === 'aerodrome,kyberswap,uniswap', JSON.stringify(ex.body.sell_back))
  // The honeypot (outside review of #460, 10.12): Aerodrome's exit thin and KyberSwap's exit not read (an outage).
  // The thin exit read stands: Aerodrome's line is unfit, never quoted from it, and the lead says the other was not read.
  const hpW = world('base', { sellOut: 30000n, kyberPool: ELSE, kyber: ({ rs, sell }) => (sell ? { status: 502, body: {} } : { status: 200, body: { code: 0, data: { routeSummary: { ...rs, amountOut: '23000000' } } } }) })
  const hp = await run(hpW)
  check('honeypot: Aerodrome\'s exit thin, KyberSwap\'s not read: Aerodrome\'s line unfit (sell_back_low), never the primary', hp.body.venues.aerodrome && hp.body.venues.aerodrome.fit === false && hp.body.venues.aerodrome.unfit.includes('sell_back_low') && hp.body.quote.source !== 'aerodrome', JSON.stringify([hp.body.quote, hp.body.venues.aerodrome]))
  // An exit not measured (core-truth audit, 10.12): Aerodrome's sell-back cannot be read, KyberSwap's line is fit with
  // its exit measured. The line whose round trip was read is the primary; the other is fit on its quote alone, and said.
  const umW = world('base', { sellTick: 10, sellOut: 'short', kyberOut: (amt, sell) => (sell ? 24900000n : 24950000n) })
  const um = await run(umW)
  check('Aerodrome\'s exit not measured, KyberSwap\'s line fit with its exit measured: KyberSwap is the primary', um.body.outcome === 'quoted' && um.body.quote.source === 'kyberswap' && um.body.quote.exit_measured === true && um.body.venues.aerodrome.fit === true && um.body.venues.aerodrome.exit_measured === false, JSON.stringify([um.body.quote.source, um.body.venues.aerodrome]))
  const sameW = world('base', { sellOut: 30000n, kyberOut: (amt, sell) => (sell ? 24900000n : 23000000n) })
  const same = await run(sameW)
  check('KyberSwap through Aerodrome\'s pool is measured on its own output against that mid: pool_thin', same.body.venues.kyberswap.impact_basis === 'single_pool_mid' && same.body.venues.kyberswap.unfit.includes('pool_thin') && Math.abs(same.body.venues.kyberswap.pool_price_impact - (25 / 23 - 1)) < 1e-9, JSON.stringify(same.body.venues.kyberswap))
  check('...and a route through another pool is not measured, said so', dr.body.quote.impact_basis === 'not_measured' && dr.body.quote.pool_price_impact === null)
  // A route whose own hops contradict the amount its summary names: no price, never the summary's number.
  const lie = ({ rs, sell }) => ({ status: 200, body: { code: 0, data: { routeSummary: sell ? rs : { ...rs, amountOut: '24950000', route: [[{ ...rs.route[0][0], amountOut: '10000' }]] } } } })
  const lieR = await run(world('base', { pools: {}, kyber: lie }))
  check('a KyberSwap summary its own route contradicts (10,000 out on the hop, 24,950,000 in the summary): quote_mismatch, never priced', kyLine(lieR.body).result === 'unknown' && kyLine(lieR.body).reason === 'quote_mismatch' && lieR.body.outcome !== 'quoted', JSON.stringify(kyLine(lieR.body)))
  const fee = ({ rs, sell }) => ({ status: 200, body: { code: 0, data: { routeSummary: sell ? rs : { ...rs, amountOut: '24950000', extraFee: { feeAmount: '50000', chargeFeeBy: 'currency_out', isInBps: false }, route: [[{ ...rs.route[0][0], amountOut: '25000000' }]] } } } })
  const feeR = await run(world('base', { pools: {}, kyber: fee }))
  check('...an explicit fee on the output the summary declares is allowed: hop 25,000,000 less a 50,000 fee is the summary', feeR.body.quote.source === 'kyberswap' && feeR.body.quote.result === 'ok', JSON.stringify(feeR.body.quote.reason))
  // A build that sends the input to a pool the quoted route does not name: not run, whatever it would return.
  const elsewhereBuild = await run(world('robinhood', { buildPatch: { srcReceivers: [POOL2] } }), { chain: 'robinhood', wallet: W })
  check('a build whose input goes to a pool outside the quoted route: build_unverified, never would_succeed', elsewhereBuild.body.simulation.result === 'unknown' && elsewhereBuild.body.simulation.reason === 'build_unverified', JSON.stringify(elsewhereBuild.body.simulation))
  const baseElse = await run(world('base', { quotes: { 1: REVERT, 10: 10000n, 50: REVERT }, sellOut: 30000n, kyberOut: kyberFair, kyberPool: ELSE, buildPools: [POOL] }), { wallet: W })
  check('...on Base too, with KyberSwap the primary: a build whose path names Aerodrome\'s pool instead of the route\'s is build_unverified', baseElse.body.quote.source === 'kyberswap' && baseElse.body.simulation.reason === 'build_unverified', JSON.stringify(baseElse.body.simulation))
  // A Uniswap v4 hop has no pool address: the route names the pool by its id and sends its key with the hop; the build
  // carries the key, not the id, as v4's own swap encodes it: the input currency, four words, then the output currency,
  // fee, tick spacing and hooks (read 30.11 against live builds). The key is held to the id, then found in one piece.
  const PM = V4_POOL_MANAGERS.robinhood, HOOKS = '0x' + '0'.repeat(40), ZERO = '0x' + '0'.repeat(40)
  const SRH = STABLES.robinhood.address.toLowerCase(), TL = T.toLowerCase()
  const [c0, c1] = [SRH, TL].sort()
  check('a v4 pool id is keccak256 of its ABI-encoded key (a pool read on Robinhood Chain, 30.11)', v4PoolId({ currency0: '0x5fc5360d0400a0fd4f2af552add042d716f1d168', currency1: '0xd95b44124e475743a7589e68f3d74008a5536d44', fee: 10000, tickSpacing: 100, hooks: HOOKS }) === '0x5d0434f1dcf45ff9450c1a63b5c9e088f90cfebf483458164e81be6fb96e2b2a')
  const V4ID = v4PoolId({ currency0: c0, currency1: c1, fee: 3000, tickSpacing: 60, hooks: HOOKS })
  const hop = (pool, exchange, poolExtra) => ({ rs, sell }) => ({ status: 200, body: { code: 0, data: { routeSummary: sell ? rs : { ...rs, route: [[{ ...rs.route[0][0], pool, exchange, poolExtra }]] } } } })
  const v4hop = (over = {}) => hop(V4ID, 'uniswap-v4', { tokenIn: SRH, tokenOut: T, fee: 3000, tickSpacing: 60, hookAddress: HOOKS, manager: PM, ...over })
  // The key as a live build lays it out: the input currency, four words (amount and offsets), the path key.
  const keyAt = (cIn, cOut, fee = 3000, ts = 60, hooks = 0) => [cIn, 1, 2, 3, 4, cOut, fee, ts, hooks]
  // The build's input goes to the executor (the call target), as a live one does; its data carries the key's words.
  const v4run = (kyber, buildPools, chain = 'robinhood', o = {}) => run(world(chain, { kyber, buildPools, buildPatch: { srcReceivers: [POOL] }, ...o }), { ...(chain === 'robinhood' ? { chain } : {}), wallet: W })
  const v4ok = await v4run(v4hop(), [PM, ...keyAt(SRH, TL)])
  check('a v4 hop whose key hashes to its id, carried in one piece in the executor data: the build is run and answers', v4ok.body.simulation.result === 'would_succeed', JSON.stringify(v4ok.body.simulation))
  for (const [what, pools] of [
    ['another fee tier', [PM, ...keyAt(SRH, TL, 500)]],
    ['another tick spacing', [PM, ...keyAt(SRH, TL, 3000, 10)]],
    ['other hooks', [PM, ...keyAt(SRH, TL, 3000, 60, OTHER)]],
    ['another output currency', [PM, ...keyAt(SRH, OTHER)]],
    ['another input currency', [PM, SRH, ...keyAt(OTHER, TL)]],
    ['the key scattered: the input currency elsewhere, the path key of a pool from another token', [PM, SRH, 9, ...keyAt(OTHER, TL)]],
    ['no PoolManager', keyAt(SRH, TL)],
  ]) {
    const r = await v4run(v4hop(), pools)
    check(`...a build whose executor carries ${what}: build_unverified`, r.body.simulation.reason === 'build_unverified', JSON.stringify(r.body.simulation))
  }
  const v4lie = await v4run(v4hop({ fee: 500 }), [PM, ...keyAt(SRH, TL, 500)])
  check('...a key sent with the hop that does not hash to the quoted id: build_unverified, whatever the build carries', v4lie.body.simulation.reason === 'build_unverified', JSON.stringify(v4lie.body.simulation))
  const v4pm = await v4run(v4hop({ manager: OTHER }), [OTHER, PM, ...keyAt(SRH, TL)])
  check('...a v4 hop on a PoolManager that is not the chain\'s: build_unverified', v4pm.body.simulation.reason === 'build_unverified', JSON.stringify(v4pm.body.simulation))
  // A pool of another pair, consistent in itself (its key hashes to its id, the build carries it), on a hop that says
  // it sells the stable: not the hop's pool.
  const OTHER_ID = v4PoolId({ currency0: [OTHER.toLowerCase(), TL].sort()[0], currency1: [OTHER.toLowerCase(), TL].sort()[1], fee: 3000, tickSpacing: 60, hooks: HOOKS })
  const v4tok = await v4run(hop(OTHER_ID, 'uniswap-v4', { tokenIn: OTHER, tokenOut: T, fee: 3000, tickSpacing: 60, hookAddress: HOOKS, manager: PM }), [PM, ...keyAt(OTHER.toLowerCase(), TL)])
  check('...a key whose token is not the hop\'s: build_unverified',v4tok.body.simulation.reason === 'build_unverified', JSON.stringify(v4tok.body.simulation))
  check('...and an id with no key, or a key outside its ranges, has no evidence', poolEvidence({ pool: V4ID, tokenIn: c0, tokenOut: c1, exchange: 'uniswap-v4' }, 'robinhood') === null &&
    poolEvidence({ pool: V4ID, tokenIn: SRH, tokenOut: TL, exchange: 'uniswap-v4', poolExtra: { tokenIn: SRH, tokenOut: TL, fee: 3000, tickSpacing: 0, hookAddress: HOOKS, manager: PM } }, 'robinhood') === null &&
    poolEvidence({ pool: V4ID, tokenIn: SRH, tokenOut: TL, exchange: 'uniswap-v4', poolExtra: { tokenIn: SRH, tokenOut: TL, fee: 3000, tickSpacing: 60, hookAddress: 'none', manager: PM } }, 'robinhood') === null &&
    poolEvidence({ pool: V4ID, tokenIn: SRH, tokenOut: TL, exchange: 'uniswap-v4', poolExtra: { tokenIn: SRH, tokenOut: TL, fee: 3000, tickSpacing: 60, hookAddress: HOOKS, manager: PM } }, 'solana') === null &&
    poolEvidence({ pool: V4ID, tokenIn: SRH, tokenOut: TL, exchange: 'ekubo-v3', poolExtra: { tokenIn: SRH, tokenOut: TL, fee: 3000, tickSpacing: 60, hookAddress: HOOKS, manager: PM } }, 'robinhood') === null)
  // Two hops: the stable to wrapped ETH through a pool with an address, then a v4 pool that holds native ETH (currency
  // 0x0) while the route names the wrapped token, as KyberSwap's routes on Robinhood Chain do (30.11).
  const WN = WRAPPED_NATIVE.robinhood
  const V4N = v4PoolId({ currency0: ZERO, currency1: TL, fee: 3000, tickSpacing: 60, hooks: HOOKS })
  const twoHop = (mid, pxIn) => ({ rs, sell }) => ({ status: 200, body: { code: 0, data: { routeSummary: sell ? rs : { ...rs, route: [[
    { pool: POOL2, tokenIn: rs.tokenIn, tokenOut: mid, exchange: 'uniswap-v3', swapAmount: rs.amountIn, amountOut: '1000' },
    { pool: V4N, tokenIn: mid, tokenOut: rs.tokenOut, exchange: 'uniswap-v4', swapAmount: '1000', amountOut: rs.amountOut, poolExtra: { tokenIn: pxIn, tokenOut: rs.tokenOut, fee: 3000, tickSpacing: 60, hookAddress: HOOKS, manager: PM } }]] } } } })
  const nat = await v4run(twoHop(WN, ZERO), [POOL2, PM, ...keyAt(ZERO, TL)])
  check('a route through an address pool and a native-ETH v4 pool, both carried: the build is run', nat.body.simulation.result === 'would_succeed', JSON.stringify(nat.body.simulation))
  const natMiss = await v4run(twoHop(WN, ZERO), [PM, ...keyAt(ZERO, TL)])
  check('...the same build without the first pool: build_unverified (every pool of the route is held)', natMiss.body.simulation.reason === 'build_unverified', JSON.stringify(natMiss.body.simulation))
  const natElse = await v4run(twoHop(OTHER, ZERO), [POOL2, PM, ...keyAt(ZERO, TL)])
  check('...native ETH in the key where the route names another token than the wrapped one: build_unverified', natElse.body.simulation.reason === 'build_unverified', JSON.stringify(natElse.body.simulation))
  // A Fermi hop names its settlement contract in a composite id; that contract is pinned per chain (Base's only).
  const FB = FERMI_SETTLEMENT.base
  const fermi = (head, fS) => ({ rs, sell }) => hop(`${head}_${rs.tokenOut}_${rs.tokenIn}`.toLowerCase(), 'fermi', { fS })({ rs, sell })
  const baseKy = { quotes: { 1: REVERT, 10: 10000n, 50: REVERT }, sellOut: 30000n, kyberOut: kyberFair }
  const SB = STABLES.base.address.toLowerCase()
  const fOk = await v4run(fermi(FB, FB), [FB, SB], 'base', baseKy)
  check('a Fermi hop on Base through its pinned settlement contract, carried in the executor data: the build is run', fOk.body.quote.source === 'kyberswap' && fOk.body.simulation.result === 'would_succeed', JSON.stringify([fOk.body.quote.source, fOk.body.simulation]))
  const fPair = await v4run(fermi(FB, FB), [FB], 'base', baseKy)
  check('...a Fermi build that does not carry the input token of the pair: build_unverified', fPair.body.simulation.reason === 'build_unverified', JSON.stringify(fPair.body.simulation))
  const fElse = await v4run(fermi(OTHER, OTHER), [OTHER, SB], 'base', baseKy)
  check('...a Fermi hop through any other contract, however consistent: build_unverified', fElse.body.simulation.reason === 'build_unverified', JSON.stringify(fElse.body.simulation))
  const fRh = await v4run(fermi(FB, FB), [FB, SRH])
  check('...a Fermi hop on Robinhood Chain, where none is pinned: build_unverified', fRh.body.simulation.reason === 'build_unverified', JSON.stringify(fRh.body.simulation))
  check('...and a Fermi id whose tokens are not the hop\'s has no evidence', poolEvidence({ pool: `${FB}_${OTHER}_${SRH}`, tokenIn: SRH, tokenOut: TL, exchange: 'fermi', poolExtra: { fS: FB } }, 'base') === null)
  // Live shapes read 30.11: a Fermi hop on Base, and a v4 hop on Base through Uniswap's PoolManager.
  const liveFermi = { pool: '0xe2e3f51dd6b30b665fbe857e5a9abd12280fd0cf_0xb200000000000000000000000d3176ee4af1102d_0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', tokenIn: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', tokenOut: '0xb200000000000000000000000d3176ee4af1102d', exchange: 'fermi', poolExtra: { fS: '0xe2e3f51dd6b30b665fbe857e5a9abd12280fd0cf' } }
  check('a live Fermi hop on Base has evidence: its settlement contract and both tokens', JSON.stringify(poolEvidence(liveFermi, 'base')) === JSON.stringify(['e2e3f51dd6b30b665fbe857e5a9abd12280fd0cf', '833589fcd6edb6e08f4c7c32d4f71b54bda02913', 'b200000000000000000000000d3176ee4af1102d']))
  const SBL = STABLES.base.address.toLowerCase(), baseId = v4PoolId({ currency0: [SBL, TL].sort()[0], currency1: [SBL, TL].sort()[1], fee: 3000, tickSpacing: 60, hooks: HOOKS })
  const baseV4 = poolEvidence({ pool: baseId, tokenIn: SBL, tokenOut: TL, exchange: 'uniswap-v4', poolExtra: { tokenIn: SBL, tokenOut: TL, fee: 3000, tickSpacing: 60, hookAddress: HOOKS, manager: UNISWAP_V4_POOL_MANAGER } }, 'base')
  check('a v4 hop on Base through the Uniswap PoolManager has evidence, the manager in lower case', Array.isArray(baseV4) && baseV4[0] === UNISWAP_V4_POOL_MANAGER.toLowerCase().slice(2))
  const pmm = await v4run(({ rs, sell }) => hop(`pmm_19_${rs.tokenOut}_${rs.tokenIn}`.toLowerCase(), 'pmm-19', { approvalAddress: '' })({ rs, sell }), [POOL])
  check('a market maker\'s quote (no pool to hold the build to): build_unverified, never run', pmm.body.simulation.result === 'unknown' && pmm.body.simulation.reason === 'build_unverified', JSON.stringify(pmm.body.simulation))
  // The quote and the pool's mid at one canonical block hash; a block displaced between them is read again once.
  const pinned = (wd) => wd.requests.filter((q) => q.kind === 'rpc' && q.method === 'eth_call' && String(q.params[0].to).toLowerCase() === '0xca11bde05977b3631167028862be2a173976ca11' && (strip(q.params[0].data).includes(AERO.quoteExactInputSingle) || strip(q.params[0].data).includes(AERO.slot0))).map((q) => q.params[1])
  const oneW = world('base')
  await run(oneW)
  const tags1 = pinned(oneW)
  check('the Aerodrome quote and its pool mid are read at one block hash, requireCanonical (EIP-1898)', tags1.length >= 2 && tags1.every((t) => t && t.requireCanonical === true && /^0x[0-9a-f]{64}$/.test(t.blockHash) && t.blockHash === tags1[0].blockHash), JSON.stringify(tags1))
  const dispW = world('base', { displaced: 1 })
  const disp = await run(dispW)
  const tagsD = pinned(dispW)
  check('a block displaced before the mid is read: the whole quote read again once, at one new hash', disp.body.quote.source === 'aerodrome' && disp.body.quote.result === 'ok' && tagsD.length >= 4 && tagsD[2].blockHash === tagsD[3].blockHash && tagsD[0].blockHash !== tagsD[2].blockHash, JSON.stringify(tagsD))
  const disp2 = await run(world('base', { displaced: 2, kyberOut: kyberFair, kyberPool: ELSE }))
  check('...displaced again: Aerodrome\'s line rpc_unavailable, never a quote paired with another block\'s mid', aeroLine(disp2.body).result === 'unknown' && aeroLine(disp2.body).reason === 'rpc_unavailable')
  // The public RPC's split heights (live 08.12: the landing said rpc_unavailable): the node that answers the read has not
  // got the newest block the head named. A quote pinned under the head is read; one pinned at the head is refused twice.
  const lagW = world('base', { lagging: 1, kyberOut: kyberFair, kyberPool: ELSE })
  const lag = await run(lagW)
  check('a node a block behind the one that named latest: Aerodrome\'s line is read, PIN_BEHIND under the head', aeroLine(lag.body).result === 'ok' && aeroLine(lag.body).block && aeroLine(lag.body).block.number === lagW.head - PIN_BEHIND && !lagW.laggedRefusals, JSON.stringify([aeroLine(lag.body).reason, aeroLine(lag.body).block, lagW.laggedRefusals]))
  // Uniswap off here: the fake node's 'not yet' counters are shared, and Uniswap's parallel read would use them up first.
  const aeroOnly = (wd) => run(wd, {}, { sim: createSimulator({ data: siteData({ chain: 'base' }), fetchImpl: wd.fetchImpl, env: { ...ONE_NODE, STP_UNISWAP_QUOTE: 'off' }, now, log: () => {} }) })
  const late = await aeroOnly(world('base', { notYetOnce: 2, kyberOut: kyberFair, kyberPool: ELSE }))
  check('a node that has not reached the pinned block yet (null for it, twice) is asked again at that block, not from a fresh head: Aerodrome\'s line is read', aeroLine(late.body).result === 'ok', JSON.stringify(aeroLine(late.body)))
  const lateHash = await aeroOnly(world('base', { hashNotYetOnce: 2, kyberOut: kyberFair, kyberPool: ELSE }))
  check('a node that answers the pinned hash "block not found" twice is asked again at that block: Aerodrome\'s line is read', aeroLine(lateHash.body).result === 'ok', JSON.stringify(aeroLine(lateHash.body)))
  // The pool's mid, both ways round: at sqrtPriceX96 = 2 * 2^96 one base unit of token0 is 4 of token1.
  const lo = '0x' + '01'.repeat(20), hi = '0x' + 'f0'.repeat(20), s2 = 2n << 96n
  check('the impact against the pool mid: token0 in, 4 out per unit at the mid, so 4 out is 0% and 2 out is 100%', impactVsMid({ tokenIn: lo, tokenOut: hi, amountIn: 1000n, amountOut: 4000n, sqrtPriceX96: s2 }) === 0 && impactVsMid({ tokenIn: lo, tokenOut: hi, amountIn: 1000n, amountOut: 2000n, sqrtPriceX96: s2 }) === 1)
  check('...token1 in, a quarter out per unit at the mid; a zero or out-of-range mid is no price (null)', impactVsMid({ tokenIn: hi, tokenOut: lo, amountIn: 4000n, amountOut: 1000n, sqrtPriceX96: s2 }) === 0 && impactVsMid({ tokenIn: hi, tokenOut: lo, amountIn: 4000n, amountOut: 1000n, sqrtPriceX96: 0n }) === null)
  // A mid that cannot be read leaves the impact unjudged, never a guess.
  const noMid = await run(world('base', { slot0: null }))
  check('an unreadable slot0: pool_price_impact null, the quote still judged by its sell-back and the other line', noMid.body.quote.source === 'aerodrome' && noMid.body.quote.pool_price_impact === null && noMid.body.quote.fit === true)
}

console.log('nothing starts after the answer')
{
  let release
  const gateP = new Promise((r) => { release = r })
  const slowBuild = world('robinhood', { onAggregator: (q) => (q.path.endsWith('/route/build') ? gateP : null) })
  const sim = createSimulator({ data: siteData({ chain: 'robinhood' }), fetchImpl: slowBuild.fetchImpl, env: {}, now: Date.now, log: () => {}, budgetMs: 300 })
  const r = await sim.run(inputOf({ chain: 'robinhood', wallet: W }), { client: 'late' })
  const at = slowBuild.requests.length
  release()
  await new Promise((res) => setTimeout(res, 100))
  check('a build released after the deadline starts no wallet read: no request after the answer', r.body.simulation.reason === 'timed_out' && slowBuild.requests.length === at, JSON.stringify([r.body.simulation.reason, at, slowBuild.requests.slice(at).map((q) => q.method || q.path)]))
  // The dry run itself checks its deadline before each call, whatever fetch it is handed.
  const direct = world('base')
  const late = await simulateSwap({ fetchImpl: direct.fetchImpl, chain: 'base', url: 'https://rpc.invalid', wallet: W, token: T, amountIn: 25000000n, minOut: 1n, build: { ok: true, to: D.router, data: '0x' }, routers: [D.router], probePool: POOL, decodeOut: () => 1n, now: Date.now, deadlineAt: Date.now() - 1 })
  check('the dry run past its deadline asks the node nothing: timed_out, zero requests', late.result === 'unknown' && late.reason === 'timed_out' && direct.requests.length === 0, JSON.stringify([late.reason, direct.requests.length]))
  const old = world('robinhood')
  const sim2 = createSimulator({ data: siteData({ chain: 'robinhood' }), fetchImpl: old.fetchImpl, env: {}, now: Date.now, log: () => {}, budgetMs: 300 })
  const r2 = await sim2.run(inputOf({ chain: 'robinhood' }), { client: 'x', startedAt: Date.now() - 1000 })
  check('the deadline runs from the request\'s arrival: one already past makes no outside call at all', r2.status === 200 && r2.body.quote.result === 'unknown' && old.requests.length === 0, JSON.stringify(r2.body.quote))
  let refused = null
  try { createSimulator({ data: siteData(), fetchImpl: old.fetchImpl, env: {}, aggregatorPerS: 3 }) } catch (e) { refused = e }
  check('a cap below 4 is refused at start, so the quarter share always holds', refused && /at least 4/.test(refused.message) && createSimulator({ data: siteData(), fetchImpl: old.fetchImpl, env: {}, aggregatorPerS: 4 }).cap.perClient === 1)
  const bad = []
  for (const v of ['0', '4.5', 'eight', '-8']) { try { createSimulator({ data: siteData(), fetchImpl: old.fetchImpl, env: { STP_AGGREGATOR_PER_S: v } }) } catch (e) { bad.push(v) } }
  check('STP_AGGREGATOR_PER_S of 0, a fraction or a word is refused at start, never read as the default', bad.length === 4 && createSimulator({ data: siteData(), fetchImpl: old.fetchImpl, env: { STP_AGGREGATOR_PER_S: '' } }).cap.perS === 12, JSON.stringify(bad))
}

console.log('the cache and the cap')
{
  clock = NOW0
  const wd = world('robinhood')
  // The size search (apps/stocks-simulate-sell.test.mjs) is off here: this counts the quote's own calls.
  const sim = createSimulator({ data: siteData({ chain: 'robinhood' }), fetchImpl: wd.fetchImpl, env: { STP_SIZE_SEARCH: 'off' }, now, log: () => {} })
  const a = await run(wd, { chain: 'robinhood' }, { sim })
  clock += 5000
  const b = await run(wd, { chain: 'robinhood' }, { sim })
  const n1 = wd.requests.filter((q) => q.kind === 'aggregator').length
  check('the same question within QUOTE_TTL_S is answered from the cache, with cached: true and its age', a.body.quote.cached === false && b.body.quote.cached === true && b.body.quote.age_s === 5 && b.body.quote.valid_for_s === QUOTE_TTL_S - 5 && n1 === 2)
  clock = NOW0 + (QUOTE_TTL_S - CACHE_SPARE_S) * 1000 - 1000
  const late1 = await run(wd, { chain: 'robinhood' }, { sim })
  check('a cached quote with more than the spare left is still reused', late1.body.quote.cached === true)
  clock = NOW0 + (QUOTE_TTL_S - CACHE_SPARE_S) * 1000
  const late2 = await run(wd, { chain: 'robinhood' }, { sim })
  check('...one with only the spare left is not: a fresh quote, so the answer never carries one about to expire (outside audit 05.12, N2)', late2.body.quote.cached === false && late2.body.quote.valid_for_s === QUOTE_TTL_S)
  const n2 = wd.requests.filter((q) => q.kind === 'aggregator').length
  clock += QUOTE_TTL_S * 1000
  const c = await run(wd, { chain: 'robinhood' }, { sim })
  check('...and asked again after it', c.body.quote.cached === false && wd.requests.filter((q) => q.kind === 'aggregator').length === n2 + 2)
  clock += 1000
  const ws = world('base')
  const simB = createSimulator({ data: siteData(), fetchImpl: ws.fetchImpl, env: {}, now, log: () => {} })
  await run(ws, { wallet: W }, { sim: simB }); await run(ws, { wallet: W }, { sim: simB })
  const swaps = ws.requests.filter((q) => q.method === 'eth_call' && q.params[0].to === D.router).length
  check('a simulation is never cached: two asks, two dry runs', swaps === 2, String(swaps))

  // A cap of 4 a second: each client may send 1 of them. Five clients in one second: four buy quotes go out, each
  // client's sell-back is refused by its share, and the fifth buy is refused by the cap.
  clock = NOW0 + 3_600_000
  const capW = world('robinhood')
  const capSim = createSimulator({ data: siteData({ chain: 'robinhood' }), fetchImpl: capW.fetchImpl, env: {}, now, log: () => {}, aggregatorPerS: 4 })
  check('the per-client share is a quarter of the cap, never more', capSim.cap.perClient === 1 && createSimulator({ data: siteData(), fetchImpl: capW.fetchImpl, env: {}, aggregatorPerS: 8 }).cap.perClient === 2 && createSimulator({ data: siteData(), fetchImpl: capW.fetchImpl, env: {} }).cap.perClient === 3)
  const rs = []
  for (let i = 1; i <= 5; i++) rs.push(await run(capW, { chain: 'robinhood', usd: 10 + i }, { sim: capSim, client: 'k' + i }))
  check('the aggregator\'s busy answer is counted busy among the day\'s 5xx', taggedReason(rs[4]) === 'busy', taggedReason(rs[4]))
  check('the global aggregator cap refuses with "busy" and Retry-After, never a 402', rs.slice(0, 4).every((r) => r.status === 200 && r.body.sell_back.reason === 'aggregator_busy') && rs[4].status === 503 && rs[4].busy === true && rs[4].body.error === BUSY && rs[4].headers['retry-after'] && capW.requests.filter((q) => q.kind === 'aggregator').length === 4, JSON.stringify(rs.map((r) => [r.status, r.body.sell_back?.reason])))
  const again = await run(capW, { chain: 'robinhood', usd: 11 }, { sim: capSim, client: 'k1' })
  check('...a cached quote takes no permit: the same question again in the same second is answered from the cache', again.status === 200 && again.body.quote.cached === true && capW.requests.filter((q) => q.kind === 'aggregator').length === 4)
  clock += 1000
  const r4 = await run(capW, { chain: 'robinhood', usd: 14 }, { sim: capSim, client: 'k5' })
  check('...and the next second answers again', r4.status === 200)

  // Permits are taken when a call goes out, in the second it goes out: responses that take most of a second each push
  // the sell-backs and builds into later seconds, and no second ever sends more than the cap, or more than one client's
  // share for any client.
  clock = NOW0 + 5_400_000
  const sent = []
  const owner = new Map()
  const slow = world('robinhood', {
    kyberOut: (amt, sell) => (sell ? amt / 10n : amt * 10n),
    onAggregator: async (q) => {
      const amt = q.path.endsWith('/routes') ? BigInt(new URLSearchParams(q.query).get('amountIn')) : BigInt(JSON.parse(q.body).routeSummary.amountIn)
      const who = owner.get(amt) || owner.get(amt / 10n) || 'unknown'
      sent.push({ sec: Math.floor(clock / 1000), who })
      await new Promise((r) => setTimeout(r, 1))
      clock += 700
    },
  })
  // Sizes off: every call here is attributed to its client by its amount, and the size probes ask other amounts.
  const slowSim = createSimulator({ data: siteData({ chain: 'robinhood' }), fetchImpl: slow.fetchImpl, env: { STP_SIZE_SEARCH: 'off' }, now, log: () => {}, aggregatorPerS: 4 })
  const clients = ['a', 'b', 'c', 'd', 'e', 'f']
  clients.forEach((c, i) => owner.set(BigInt((30 + i) * 1e6), c))
  const answers = await Promise.all(clients.map((c, i) => run(slow, { chain: 'robinhood', usd: 30 + i, wallet: W }, { sim: slowSim, client: c })))
  const perSec = new Map(), perClientSec = new Map()
  for (const x of sent) { perSec.set(x.sec, (perSec.get(x.sec) || 0) + 1); perClientSec.set(x.sec + x.who, (perClientSec.get(x.sec + x.who) || 0) + 1) }
  check('counted by dispatch time across second boundaries: no second sends more than the cap, no client more than its share', sent.length > 4 && [...perSec.values()].every((n) => n <= 4) && [...perClientSec.values()].every((n) => n <= 1) && !sent.some((x) => x.who === 'unknown') && answers.every((r) => r.status === 200 || r.busy), JSON.stringify([...perSec]))

  clock = NOW0 + 7_200_000
  const fair = world('robinhood')
  const fairSim = createSimulator({ data: siteData({ chain: 'robinhood' }), fetchImpl: fair.fetchImpl, env: {}, now, log: () => {}, aggregatorPerS: 8 })
  const greedy = []
  for (let i = 0; i < 6; i++) greedy.push((await run(fair, { chain: 'robinhood', usd: 20 + i }, { sim: fairSim, client: 'greedy' })).status)
  const quiet = await run(fair, { chain: 'robinhood', usd: 99 }, { sim: fairSim, client: 'quiet' })
  check('one greedy client sending distinct amounts beside a quiet one: the quiet client is answered', quiet.status === 200 && greedy.includes(503), JSON.stringify(greedy))
}

console.log('it never sends')
{
  const files = ['./stocks-simulate.mjs', '../evm/core/stocks/simulate.mjs', './simulate/sim-evm.mjs', './simulate/quote-kyberswap.mjs', './simulate/quote-aerodrome.mjs']
  const hits = files.filter((f) => /eth_sendRawTransaction|eth_sendTransaction|signTransaction|privateKey/.test(fs.readFileSync(new URL(f, import.meta.url), 'utf8')))
  check('the module never sends: no send, no signature and no key in any of its files', hits.length === 0, hits.join(', '))
  const wd = world('base')
  await run(wd, { wallet: W })
  const methods = new Set(wd.requests.filter((q) => q.kind === 'rpc').map((q) => q.method))
  check('...and the node is asked only to read and to call', [...methods].every((m) => ['eth_blockNumber', 'eth_getBlockByNumber', 'eth_getBalance', 'eth_getStorageAt', 'eth_call', 'eth_estimateGas', 'eth_simulateV1'].includes(m)), [...methods].join(' '))
  check('every chain it answers on has an issuer list (the tool\'s chain enum)', JSON.stringify(Object.keys(CHAINS_SIM).sort()) === JSON.stringify(['base', 'robinhood']))
}

console.log('the issuer\'s B20 rules (docs/b20-transfers-tz.md §4)')
{
  const zero = { sender: '0', receiver: '0', executor: '0' }
  const everyone = [KYBER_ROUTER, D.router, POOL, POOL2, UNISWAP_V4_POOL_MANAGER, ORDINARY_WALLET]
  /**
   * A Base world whose token carries B20 rules, read once by the site's reader (its blocks stamped with the test's clock,
   * and asked about `later` ms after); the world's request log starts empty. `list` is the issuer list's pause.
   */
  async function b20World ({ policies = zero, paused = false, kinds = {}, o = {}, later = 0, list = [] } = {}) {
    const chain = createB20Chain({ tokens: { [T]: { policies, paused } }, kinds })
    const wd = world('base', { b20: chain, blockTime: () => Math.floor(clock / 1000), ...o })
    const reader = createB20Reader({ fetchImpl: wd.fetchImpl, env: {}, now, log: () => {} })
    await reader.refresh([{ address: T, symbol: 'TSLAc', paused: list }], { poolsOf: () => [POOL, POOL2] })
    wd.requests.length = 0; wd.swapCalls = 0
    const data = siteData({ passport: { issuer: { paused: list } } })
    data.transfers = (c, a) => ({ block: transfersOf(reader.get(a), { now: clock + later, listPaused: list }), reading: reader.get(a) })
    return { wd, chain, data }
  }
  const swapAsked = (wd) => wd.requests.some((q) => q.kind === 'rpc' && ['eth_call', 'eth_estimateGas', 'eth_simulateV1'].includes(q.method) && [D.router, KYBER_ROUTER].includes(String(q.params[0]?.to || q.params[0]?.blockStateCalls?.[0]?.calls?.[2]?.to).toLowerCase()))

  const p = await b20World({ paused: true })
  const pr = await run(p.wd, { wallet: W }, { data: p.data })
  check('transfers paused on chain: refused, transfers_paused, no quote', pr.body.outcome === 'refused' && pr.body.verdict.reason === 'transfers_paused' && pr.body.quote === null && /paused on chain/.test(pr.body.summary))
  check('...and no outside call at all: the refusal is from memory', outside(p.wd) === 0, JSON.stringify(p.wd.requests.slice(0, 3)))
  check('...context.transfers says paused, with its time', pr.body.context.transfers.state === 'paused' && pr.body.context.transfers.age_s === 0)
  const both = await b20World({ paused: true, list: ['TRANSFER'] })
  const br = await run(both.wd, {}, { data: both.data })
  check('paused on chain and on the issuer\'s list: the chain\'s reason, transfers_paused', br.body.verdict.reason === 'transfers_paused')
  const listOnly = await b20World({ paused: false, list: ['TRANSFER'] })
  const lr = await run(listOnly.wd, {}, { data: listOnly.data })
  check('unpaused on chain, still paused on the issuer\'s list: the chain decides, quoted, context says open', lr.body.outcome === 'quoted' && lr.body.context.transfers.state === 'open')
  // The chain reads isPaused(TRANSFER) only. A pause of anything else on the issuer's list (MINT, REDEEM) is a pause the
  // chain cannot see, so it is refused as it is when the chain gives no answer (outside audit, 06.12).
  const mintOnly = await b20World({ paused: false, list: ['MINT', 'REDEEM'] })
  const mr = await run(mintOnly.wd, {}, { data: mintOnly.data })
  check("unpaused on chain, MINT and REDEEM paused on the issuer's list: refused paused, the chain does not speak for them", mr.body.outcome === 'refused' && mr.body.verdict.reason === 'paused' && JSON.stringify(mr.body.verdict.paused) === '["MINT","REDEEM"]', JSON.stringify(mr.body.verdict))
  const mixed = await b20World({ paused: false, list: ['TRANSFER', 'MINT'] })
  const xr = await run(mixed.wd, {}, { data: mixed.data })
  check("...TRANSFER and MINT on the list, TRANSFER open on chain: refused paused for MINT alone", xr.body.outcome === 'refused' && xr.body.verdict.reason === 'paused' && JSON.stringify(xr.body.verdict.paused) === '["MINT"]', JSON.stringify(xr.body.verdict))
  for (const strict of [false, true]) {
    const input = checkParse({ chain: 'base', token: T, usd: 25, ...(strict ? { policy: { strict: true } } : {}) }).input
    const d = checkAssemble({ input, sim: mr.body, passport: null, current: null, now: clock, links: {} })
    const sb = d.rules.find((x) => x.rule === 'simulated_buy')
    check(`...check_before_buy on that answer: deny on simulated_buy (paused), never allow, strict ${strict}`, d.decision === 'deny' && sb.ok === false && sb.reason === 'paused', JSON.stringify([d.decision, sb]))
  }
  const chainAndMint = await b20World({ paused: true, list: ['MINT'] })
  const cmr = await run(chainAndMint.wd, {}, { data: chainAndMint.data })
  check("...paused on chain and MINT on the list: the chain's reason, transfers_paused, first", cmr.body.outcome === 'refused' && cmr.body.verdict.reason === 'transfers_paused', JSON.stringify(cmr.body.verdict))
  const lower = await b20World({ paused: false, list: ['transfer'] })
  const lwr = await run(lower.wd, {}, { data: lower.data })
  check("...a TRANSFER pause spelled in lower case is still the chain's to decide", lwr.body.outcome === 'quoted')
  const noChain = await b20World({ paused: false, list: ['TRANSFER'], later: 3600e3 })
  const nr = await run(noChain.wd, {}, { data: noChain.data })
  check('no current chain answer: the issuer\'s list is the fallback, refused paused', nr.body.outcome === 'refused' && nr.body.verdict.reason === 'paused' && nr.body.context.transfers.reason === 'stale')

  const st = await b20World({ paused: true, later: 3600e3 })
  const sr = await run(st.wd, {}, { data: st.data })
  check('a stale reading never refuses: the answer goes on, quoted, and context.transfers says unknown, stale', sr.body.outcome === 'quoted' && sr.body.context.transfers.state === 'unknown' && sr.body.context.transfers.reason === 'stale' && /could not be read \(stale\)/.test(sr.body.summary))

  const fl = await b20World()
  fl.data.transfers = (c, a) => ({ block: transfersOf({ token: T, error: 'read_failed', read_at: clock, accounts: [] }, { now: clock }), reading: { error: 'read_failed' } })
  const fr = await run(fl.wd, { wallet: W }, { data: fl.data })
  check('a failed reading never refuses either, and the wallet check stands on its own read', fr.body.outcome === 'quoted' && fr.body.context.transfers.reason === 'read_failed' && fr.body.simulation.result === 'would_succeed' && fr.body.simulation.issuer_policy?.receive === true)

  const k = await b20World({ policies: { ...zero, executor: '4' }, kinds: { 4: { type: 'block', members: [KYBER_ROUTER] } } })
  const kr = await run(k.wd, {}, { data: k.data })
  check('the KyberSwap router refused as executor: its line is venue_not_allowed_by_issuer and KyberSwap is never asked', kr.body.venues.kyberswap.result === 'unknown' && kr.body.venues.kyberswap.reason === 'venue_not_allowed_by_issuer' && !k.wd.requests.some((q) => q.kind === 'aggregator'))
  check('...the Aerodrome quote still answers, and the lead says why the line is missing', kr.body.quote.result === 'ok' && /refuse KyberSwap's router/.test(kr.body.summary) && /restrict this token's transfers \(venue_refused/.test(kr.body.summary))

  const a = await b20World({ policies: { ...zero, executor: '4' }, kinds: { 4: { type: 'block', members: [D.router] } } })
  const ar = await run(a.wd, { wallet: W }, { data: a.data })
  check('the Aerodrome router refused as executor: the single-pool buy is still quoted (the pool pays the wallet)', ar.body.outcome === 'quoted' && ar.body.quote.result === 'ok' && ar.body.simulation.result === 'would_succeed')
  // The best exit (09.12/10.12): Aerodrome's exit, which that router pulls, is refused, so that venue is no exit; the
  // same tokens' exit through KyberSwap is asked and measured, and the lead says Aerodrome's is refused.
  check('...but Aerodrome\'s sell-back, which that router pulls, is venue_not_allowed_by_issuer: the exit is measured through KyberSwap, the refusal said', ((ar.body.sell_back.exits || []).find((x) => x.source === 'aerodrome') || {}).reason === 'venue_not_allowed_by_issuer' && ar.body.sell_back.source === 'kyberswap' && ar.body.sell_back.tokens_of === 'aerodrome' && ar.body.quote.exit_measured === true && /The issuer's B20 rules on chain refuse Aerodrome's exit for the same tokens\./.test(ar.body.summary), ar.body.summary)
  // Two Aerodrome routers since 15.12 (Slipstream V3's beside the QuoterV2 deployment's): a sell-back is held to the
  // router of the deployment its own reverse quote chose, never to the other one.
  const v3r = await b20World({ policies: { ...zero, executor: '4' }, kinds: { 4: { type: 'block', members: [V3.router] } } })
  const v3rr = await run(v3r.wd, { wallet: W }, { data: v3r.data })
  check('Slipstream V3\'s router refused as executor, the sale quoted through the QuoterV2 deployment: that sell-back stands, not refused for the other router', v3rr.body.sell_back.result === 'ok' && v3rr.body.sell_back.source === 'aerodrome' && !((v3rr.body.sell_back.exits || []).some((x) => x.reason === 'venue_not_allowed_by_issuer')), JSON.stringify(v3rr.body.sell_back))
  const v3s = await b20World({ policies: { ...zero, executor: '4' }, kinds: { 4: { type: 'block', members: [V3.router] } }, o: { pools: {}, v3: { pools: { 100: V3_POOL }, quotes: { 100: 24900000n } }, kyberOut: (amt, sell) => (sell ? 24900000n : 24950000n) } })
  const v3sr = await run(v3s.wd, { wallet: W }, { data: v3s.data })
  check('...the sale quoted through V3, whose router is refused: Aerodrome\'s sell-back is venue_not_allowed_by_issuer', ((v3sr.body.sell_back.exits || []).find((x) => x.source === 'aerodrome') || {}).reason === 'venue_not_allowed_by_issuer', JSON.stringify(v3sr.body.sell_back))
  const pl = await b20World({ policies: { ...zero, sender: '4' }, kinds: { 4: { type: 'block', members: [POOL] } } })
  const plr = await run(pl.wd, {}, { data: pl.data })
  check('the pool the quote chose, refused as a sender: that line is venue_not_allowed_by_issuer, no sell-back on it', plr.body.quote.reason === 'venue_not_allowed_by_issuer' && plr.body.sell_back.reason === 'no_buy_quote')
  check('...and the KyberSwap route that delivers from the same pool is refused too', plr.body.venues.kyberswap.result === 'unknown' && plr.body.venues.kyberswap.reason === 'venue_not_allowed_by_issuer')

  // A split KyberSwap route: half through POOL, half through POOL2; only POOL2 is refused as a sender.
  const split = ({ tokenIn, tokenOut, amountIn, sell, rs }) => {
    if (sell) return { status: 200, body: { code: 0, data: { routeSummary: rs } } }
    const half = (BigInt(amountIn) / 2n).toString(), rest = (BigInt(amountIn) - BigInt(amountIn) / 2n).toString()
    return { status: 200, body: { code: 0, data: { routeSummary: { ...rs, route: [[{ pool: POOL, tokenIn, tokenOut, exchange: 'uniswap-v3', swapAmount: half, amountOut: String(BigInt(rs.amountOut) - 1n) }], [{ pool: POOL2, tokenIn, tokenOut, exchange: 'uniswap-v3', swapAmount: rest, amountOut: '1' }]] } } } }
  }
  const sp = await b20World({ policies: { ...zero, sender: '4' }, kinds: { 4: { type: 'block', members: [POOL2] } }, o: { kyber: split } })
  const spr = await run(sp.wd, {}, { data: sp.data })
  check('a split KyberSwap route whose second delivering pool is refused: that line is venue_not_allowed_by_issuer', spr.body.venues.kyberswap.result === 'unknown' && spr.body.venues.kyberswap.reason === 'venue_not_allowed_by_issuer' && spr.body.quote.result === 'ok', JSON.stringify(spr.body.venues.kyberswap))
  const rcv = await b20World({ policies: { ...zero, receiver: '5' }, kinds: { 5: { type: 'block', members: [POOL] } } })
  const rcvr = await run(rcv.wd, {}, { data: rcv.data })
  check('the Aerodrome pool refused as a receiver: the buy is quoted, the sell-back into it is venue_not_allowed_by_issuer', rcvr.body.quote.result === 'ok' && rcvr.body.sell_back.result === 'unknown' && rcvr.body.sell_back.reason === 'venue_not_allowed_by_issuer')
  // The buy takes POOL; the reverse quote can only go through POOL2. The pool checked is the one the sell-back uses.
  const sbB = await b20World({ policies: { ...zero, receiver: '5' }, kinds: { 5: { type: 'block', members: [POOL2] } }, o: { sellTick: 50 } })
  const sbBr = await run(sbB.wd, {}, { data: sbB.data })
  check('the sell-back through another pool, that pool refused as a receiver: Aerodrome\'s exit venue_not_allowed_by_issuer, the exit taken through KyberSwap', sbBr.body.quote.result === 'ok' && ((sbBr.body.sell_back.exits || []).find((x) => x.source === 'aerodrome') || {}).reason === 'venue_not_allowed_by_issuer' && sbBr.body.sell_back.source === 'kyberswap', JSON.stringify(sbBr.body.sell_back))
  const sbA = await b20World({ policies: { ...zero, receiver: '5' }, kinds: { 5: { type: 'block', members: [POOL] } }, o: { sellTick: 50 } })
  const sbAr = await run(sbA.wd, {}, { data: sbA.data })
  check('...and the buy pool refused as a receiver does not stop a sell-back through another pool', sbAr.body.sell_back.result === 'ok', JSON.stringify(sbAr.body.sell_back))

  const allow = { 9: { type: 'allow', members: everyone } }
  const wr = await b20World({ policies: { ...zero, receiver: '9' }, kinds: allow })
  const wrr = await run(wr.wd, { wallet: W }, { data: wr.data })
  const sim = wrr.body.simulation
  check('a wallet the receiver policy refuses: would_revert, wallet_not_allowed_by_issuer, at the pinned head', sim.result === 'would_revert' && sim.reason === 'wallet_not_allowed_by_issuer' && sim.revert.kind === 'issuer_policy' && sim.issuer_policy.receive === false && Number.isInteger(sim.head_block))
  check('...and no swap call made: the router is never called, the dry run never starts', wr.wd.swapCalls === 0 && !swapAsked(wr.wd) && !wr.wd.requests.some((q) => q.method === 'eth_simulateV1'))
  check('...the wallet\'s read is pinned by block hash, canonical only', wr.wd.requests.some((q) => q.method === 'eth_call' && q.params[1] && q.params[1].blockHash && q.params[1].requireCanonical === true && JSON.stringify(q).includes(strip(W))))
  check('...said in the lead, as the chain\'s fact', /receiver policy on Base refuses the wallet/.test(wrr.body.summary) && wrr.body.outcome === 'quoted')

  const ok = await b20World({ policies: { ...zero, receiver: '9' }, kinds: { 9: { type: 'allow', members: [...everyone, W] } } })
  const okr = await run(ok.wd, { wallet: W }, { data: ok.data })
  check('a wallet on the allowlist: the dry run runs as before, and issuer_policy says receive true', okr.body.simulation.result === 'would_succeed' && okr.body.simulation.issuer_policy.receive === true && ok.wd.swapCalls > 0)

  const snd = await b20World({ policies: { ...zero, sender: '6' }, kinds: { 6: { type: 'block', members: [W] } } })
  const sndr = await run(snd.wd, { wallet: W }, { data: snd.data })
  check('a wallet the sender policy refuses: its sell-back is unknown, wallet_not_allowed_by_issuer, never a dollar figure', sndr.body.simulation.issuer_policy.send === false && sndr.body.sell_back.result === 'unknown' && sndr.body.sell_back.reason === 'wallet_not_allowed_by_issuer' && sndr.body.sell_back.usd_back === null && /sender policy on chain refuses this wallet/.test(sndr.body.summary))
  const nosnd = await run(snd.wd, {}, { data: snd.data })
  check('...without a wallet the sell-back is quoted as before', nosnd.body.sell_back.result === 'ok')

  // The reviewer's case: the cycle's reading refused the ordinary wallet; the receiver id then moved to always-allow, so
  // the caller's own read says nothing; the swap fails opaquely. Nothing names the issuer's policy.
  const at = await b20World({ policies: { ...zero, receiver: '9' }, kinds: { 9: { type: 'allow', members: everyone.filter((x) => x !== ORDINARY_WALLET) } }, o: { routerRevertsAnyway: true } })
  at.chain.tokens[T].policies = zero
  const atr = await run(at.wd, { wallet: W }, { data: at.data })
  check('an opaque revert while only the ordinary wallet was refused: revert_unattributed, never issuer_policy', atr.body.simulation.result === 'unknown' && atr.body.simulation.reason === 'revert_unattributed' && atr.body.simulation.revert.kind === null && atr.body.simulation.issuer_policy.receive === true, JSON.stringify(atr.body.simulation))
  const tk = await b20World({ policies: { ...zero, receiver: '9' }, kinds: { 9: { type: 'allow', members: everyone.filter((x) => x !== ORDINARY_WALLET) } }, o: { refuses: new Set([W]), bubble: true } })
  tk.chain.tokens[T].policies = zero
  const tkr = await run(tk.wd, { wallet: W }, { data: tk.data })
  check('...and a token revert there stays token_rule: the cycle\'s reading names no cause', tkr.body.simulation.result === 'would_revert' && tkr.body.simulation.revert.kind === 'token_rule')
  // A node that refuses the head reads B20 makes (requireCanonical), so only the reading can say: rolesAt gives nothing.
  // (Aerodrome's own quote and its pool mid are pinned the same way; those reads are left up, only the B20 reads fail.)
  const canonicalDown = (m, p) => m === 'eth_call' && p[1] && typeof p[1] === 'object' && p[1].requireCanonical === true && !strip(p[0]?.data).includes(AERO.quoteExactInputSingle) && !strip(p[0]?.data).includes(AERO.slot0)
  // The stress reviews: a confirmed pool denial holds through an unrelated failed sub-call.
  const cf = await b20World({ policies: { sender: '4', receiver: '6', executor: '0' }, kinds: { 4: { type: 'block', members: [POOL] }, 6: { type: 'block', members: [] } } })
  cf.chain.failAuth.add('6|' + ORDINARY_WALLET)
  const cfr0 = await (async () => { const r = createB20Reader({ fetchImpl: cf.wd.fetchImpl, env: {}, now, log: () => {} }); await r.refresh([{ address: T, symbol: 'TSLAc', paused: [] }], { poolsOf: () => [POOL, POOL2] }); cf.data.transfers = (c, a) => ({ block: transfersOf(r.get(a), { now: clock, listPaused: [] }), reading: r.get(a) }); cf.wd.requests.length = 0; cf.wd.rpcDown = canonicalDown; return run(cf.wd, {}, { data: cf.data }) })()
  check('a confirmed pool denial while another sub-call failed (state unknown): the line is still refused', cfr0.body.context.transfers.state === 'unknown' && cfr0.body.quote.reason === 'venue_not_allowed_by_issuer', JSON.stringify([cfr0.body.context.transfers, cfr0.body.quote.reason]))
  // A quoted pool the reader never checked (not in its book) is read at the head.
  const POOL3 = '0x' + '9e'.repeat(20)
  const nb = await b20World({ policies: { ...zero, sender: '4' }, kinds: { 4: { type: 'block', members: [POOL3] } }, o: { pools: { 1: POOL2, 10: POOL3, 50: POOL2 } } })
  const nbr = await run(nb.wd, {}, { data: nb.data })
  check('a quoted pool outside the checked ones, refused as a sender: read at the head, venue_not_allowed_by_issuer', aeroLine(nbr.body).reason === 'venue_not_allowed_by_issuer' && nb.wd.requests.some((q) => q.method === 'eth_call' && q.params[1] && q.params[1].requireCanonical === true && JSON.stringify(q).includes('9e9e9e')), aeroLine(nbr.body).reason)
  const nu = await b20World({ policies: { ...zero, sender: '4' }, kinds: { 4: { type: 'block', members: [] } }, o: { pools: { 1: POOL2, 10: POOL3, 50: POOL2 } } })
  nu.wd.rpcDown = canonicalDown
  const nur = await run(nu.wd, {}, { data: nu.data })
  check('...and one that could not be read there: venue_unchecked, never a price',aeroLine(nur.body).result === 'unknown' && aeroLine(nur.body).reason === 'venue_unchecked', aeroLine(nur.body).reason)
  // 09.12: the first RPC of the B20 pair (the keyless gateway) answers 429. The third RPC stands in for it, so the venue
  // is still checked on two nodes; without a third, the line is venue_unchecked as before. Never a price unchecked.
  const rlw = await b20World({ policies: { ...zero, sender: '4' }, kinds: { 4: { type: 'block', members: [] } }, o: { pools: { 1: POOL2, 10: POOL3, 50: POOL2 } } })
  const gw = new URL(b20PairOf({})[0]).host
  const rlInner = rlw.wd.fetchImpl
  let gwAsked = 0
  rlw.wd.fetchImpl = async (url, init) => { if (new URL(String(url)).host === gw) { gwAsked++; return { ok: false, status: 429, json: async () => ({}) } } return rlInner(url, init) }
  b20Limits.reset()
  const noThird = await run(rlw.wd, {}, { data: rlw.data, sim: createSimulator({ data: rlw.data, fetchImpl: rlw.wd.fetchImpl, env: { ...ONE_NODE, STP_B20_THIRD_RPC_BASE: 'off' }, now, log: () => {} }) })
  check('the gateway of the B20 pair says 429 and no third is set: the line is venue_unchecked, never a price', aeroLine(noThird.body).result === 'unknown' && aeroLine(noThird.body).reason === 'venue_unchecked' && gwAsked > 0, aeroLine(noThird.body).reason)
  b20Limits.reset()
  const asked0 = gwAsked
  const stood = await run(rlw.wd, {}, { data: rlw.data })
  check('...with the third (built in): it stands in for the gateway, and the venue is checked and quoted', aeroLine(stood.body).result === 'ok' && gwAsked > asked0, JSON.stringify(aeroLine(stood.body)))
  const asked1 = gwAsked
  const again = await run(rlw.wd, {}, { data: rlw.data })
  check('...and while the gateway rests, the next answer does not ask it at all', aeroLine(again.body).result === 'ok' && gwAsked === asked1, `${asked1} ${gwAsked}`)
  b20Limits.reset()
  // KyberSwap the primary on Base (a drained Aerodrome pool): its sell-back is held to the B20 rules too, as the
  // receiver of the token is the pool its reverse route takes it into.
  const KP = '0x' + '8e'.repeat(20)
  const ks = await b20World({ policies: { ...zero, receiver: '6' }, kinds: { 6: { type: 'block', members: [KP] } }, o: { quotes: { 1: REVERT, 10: 10000n, 50: REVERT }, sellOut: 30000n, kyberPool: KP, kyberOut: (amt, sell) => (sell ? 24900000n : 24950000n) } })
  const ksr = await run(ks.wd, {}, { data: ks.data })
  // The best exit (09.12): the refused venue is no exit for those tokens; the only other one, Aerodrome's drained pool,
  // returns cents, so KyberSwap's line fails its sell-back and nothing is quoted. Never "unknown" read as a pass.
  const exitK = (b) => ((b.venues && b.venues.kyberswap) || {})
  check('KyberSwap on Base: a sell-back pool the receiver policy refuses is no exit, and Aerodrome\'s cents are its best: unfit (sell_back_low)', ksr.body.quote.source !== 'kyberswap' && exitK(ksr.body).unfit && exitK(ksr.body).unfit.includes('sell_back_low'), JSON.stringify([ksr.body.quote, exitK(ksr.body)]))
  const ks2 = await b20World({ policies: { ...zero, receiver: '6' }, kinds: { 6: { type: 'block', members: [KP] } }, o: { quotes: { 1: REVERT, 10: 10000n, 50: REVERT }, sellOut: 24800000n, kyberPool: KP, kyberOut: (amt, sell) => (sell ? 24900000n : 24950000n) } })
  const ks2r = await run(ks2.wd, {}, { data: ks2.data })
  const refusedExit = ((ks2r.body.sell_back && ks2r.body.sell_back.exits) || []).find((x) => x.source === 'kyberswap')
  check('...with Aerodrome taking the tokens back near the price: KyberSwap the primary, its exit via Aerodrome, the refused one kept with its reason', ks2r.body.quote.source === 'kyberswap' && ks2r.body.sell_back.source === 'aerodrome' && ks2r.body.sell_back.tokens_of === 'kyberswap' && refusedExit && refusedExit.reason === 'venue_not_allowed_by_issuer', JSON.stringify(ks2r.body.sell_back))
  // A KyberSwap hop through a v4 pool (a 32-byte id): the PoolManager sends the token, and it is refused.
  const V4ID = '0x' + '4d'.repeat(32)
  const v4 = ({ tokenIn, tokenOut, amountIn, sell, rs }) => (sell ? { status: 200, body: { code: 0, data: { routeSummary: rs } } } : { status: 200, body: { code: 0, data: { routeSummary: { ...rs, route: [[{ pool: V4ID, tokenIn, tokenOut, exchange: 'uniswap-v4', swapAmount: amountIn, amountOut: rs.amountOut }]] } } } })
  const pm = await b20World({ policies: { ...zero, sender: '4' }, kinds: { 4: { type: 'block', members: [UNISWAP_V4_POOL_MANAGER] } }, o: { kyber: v4 } })
  const pmr = await run(pm.wd, {}, { data: pm.data })
  check('a KyberSwap route through a v4 pool while the PoolManager is refused: that line is venue_not_allowed_by_issuer', pmr.body.venues.kyberswap.result === 'unknown' && pmr.body.venues.kyberswap.reason === 'venue_not_allowed_by_issuer', JSON.stringify(pmr.body.venues.kyberswap))
  // The pause disagreement is said in the answer; the wallet is never in the sentence.
  check('a pause the issuer\'s list still says while the chain does not: said in the lead, the chain first', /the chain says transfers are not paused and Coinbase's list says paused; a swap meets the chain's/.test(lr.body.summary) && lr.body.context.transfers.pause_sources_agree === false)
  check('the wallet is not in any sentence', !/0x1111/.test(wrr.body.summary) && !/0x1111/.test(okr.body.summary))
  const rv = await b20World({ o: { revertText: 'blocked ' + W } })
  const rvr = await run(rv.wd, { wallet: W }, { data: rv.data })
  check('a revert text that carries the wallet is redacted, and its data dropped', rvr.body.simulation.revert && !JSON.stringify(rvr.body.simulation.revert).includes(strip(W)) && /\[the wallet\]/.test(rvr.body.simulation.revert.reason) && rvr.body.simulation.revert.data === null, JSON.stringify(rvr.body.simulation.revert))
  // The review of the hardening. A line with one actor the reading did not cover is read again whole, at one head on
  // both RPCs: the router the reading allowed, now refused, is seen (never a cached allow beside a fresh one).
  const POOL4 = '0x' + '9f'.repeat(20)
  const viaPool4 = ({ tokenIn, tokenOut, amountIn, sell, rs }) => (sell ? { status: 200, body: { code: 0, data: { routeSummary: rs } } } : { status: 200, body: { code: 0, data: { routeSummary: { ...rs, route: [[{ pool: POOL4, tokenIn, tokenOut, exchange: 'uniswap-v3', swapAmount: amountIn, amountOut: rs.amountOut }]] } } } })
  const mx = await b20World({ policies: { ...zero, executor: '4' }, kinds: { 4: { type: 'block', members: [] } }, o: { kyber: viaPool4 } })
  mx.chain.kinds[4] = { type: 'block', members: [KYBER_ROUTER] }
  const mxr = await run(mx.wd, {}, { data: mx.data })
  check('one actor of the line uncovered: all of them read again at the head, and the router now refused is seen', mxr.body.venues.kyberswap.result === 'unknown' && mxr.body.venues.kyberswap.reason === 'venue_not_allowed_by_issuer', JSON.stringify(mxr.body.venues.kyberswap))
  // A KyberSwap delivering hop with an id the route does not name as v4: we cannot say who sends the token.
  const opaque = ({ tokenIn, tokenOut, amountIn, sell, rs }) => (sell ? { status: 200, body: { code: 0, data: { routeSummary: rs } } } : { status: 200, body: { code: 0, data: { routeSummary: { ...rs, route: [[{ pool: '0x' + '6c'.repeat(32), tokenIn, tokenOut, exchange: 'curve', swapAmount: amountIn, amountOut: rs.amountOut }]] } } } })
  const op = await b20World({ o: { kyber: opaque } })
  const opr = await run(op.wd, {}, { data: op.data })
  check('a delivering hop with an opaque pool id: venue_unchecked, never a price', opr.body.venues.kyberswap.result === 'unknown' && opr.body.venues.kyberswap.reason === 'venue_unchecked', JSON.stringify(opr.body.venues.kyberswap))
  // The wallet read whose head is no longer current when the quotes are back is not acted on.
  const exp = await b20World({ policies: { ...zero, receiver: '9' }, kinds: { 9: { type: 'allow', members: everyone } }, o: { onAggregator: async () => { await new Promise((r) => setTimeout(r, 50)); clock += 1000e3 } } })
  const expr = await run(exp.wd, { wallet: W }, { data: exp.data })
  check('a wallet refusal read before quotes that took past its freshness: not acted on, no issuer_policy', expr.body.simulation.reason !== 'wallet_not_allowed_by_issuer' && !('issuer_policy' in expr.body.simulation), JSON.stringify(expr.body.simulation).slice(0, 200))
  // No outside call after the answer has returned: the request's own gate stops them.
  const slow = await b20World({ policies: { ...zero, sender: '4' }, kinds: { 4: { type: 'block', members: [] } }, o: { pools: { 1: POOL2, 10: '0x' + '9e'.repeat(20), 50: POOL2 } } })
  const inner = slow.wd.fetchImpl
  let issued = 0
  // Counted as the simulator sends them, before the fake's delay: a call issued after the answer returned is a new one.
  const slowFetch = async (url, init) => { issued++; const b = JSON.parse(init.body); if (b.method === 'eth_call' && b.params[1] && b.params[1].requireCanonical === true) await new Promise((r) => setTimeout(r, 150)); return inner(url, init) }
  const simS = createSimulator({ data: slow.data, fetchImpl: slowFetch, env: {}, now, log: () => {}, budgetMs: 100 })
  await simS.run(inputOf({ chain: 'base' }), { client: 'c9' })
  const atReturn = issued
  await new Promise((r) => setTimeout(r, 900))
  check('after the answer has returned, no further call goes out', issued === atReturn, `${atReturn} -> ${issued}`)
  const rh = await run(world('robinhood'), {}, { data: siteData({ chain: 'robinhood' }) })
  check('Robinhood Chain: no B20 reading, context.transfers null', rh.body.context.transfers === null)
}

console.log('the audit of 05.12: no "no route" from a line not read, the list a verdict is from, the one line judged')
{
  // Aerodrome has no pool for the pair (getPool answers 0x0 at every tick spacing); KyberSwap's line was not read.
  const cases = {
    aggregator_unavailable: world('base', { pools: {}, aggregatorDown: true }),
    aggregator_busy: world('base', { pools: {}, kyber: () => ({ status: 429, body: {} }) }),
    quote_mismatch: world('base', { pools: {}, kyber: ({ rs }) => ({ status: 200, body: { code: 0, data: { routeSummary: { ...rs, amountIn: '1' } } } }) }),
  }
  for (const [reason, wd] of Object.entries(cases)) {
    const b = (await run(wd)).body
    check(`Base, no Aerodrome pool and KyberSwap ${reason}: the quote is KyberSwap's unknown (${reason}), never Aerodrome's no_route`, b.outcome === 'checked' && b.quote.result === 'unknown' && b.quote.source === 'kyberswap' && b.quote.reason === reason && b.venues.aerodrome.result === 'no_route', JSON.stringify([b.quote.result, b.quote.source, b.quote.reason, b.venues.aerodrome && b.venues.aerodrome.result]))
    check(`...and the lead says the aggregator could not be read, then that Aerodrome has no route (${reason})`, /No quote could be read from the aggregator right now/.test(b.summary) && /Aerodrome's pools have no route for this size/.test(b.summary), b.summary)
  }
  const both = await run(world('base', { pools: {}, kyber: () => ({ status: 400, body: { code: 4008, message: 'route not found' } }) }))
  check('Base, no Aerodrome pool and KyberSwap read with no route either: no_route, as before', both.body.quote.result === 'no_route')

  // An address only Ondo's list names on Robinhood Chain: its own proof stays, and the lead names Ondo's list.
  const ONDO_LP = { issuer: 'ondo', addresses_sha256: 'cd'.repeat(32) }
  const ondo = siteData({ chain: 'robinhood' })
  ondo.verify = () => ({ status: 'ok', body: { listed: true, chain: 'robinhood', address: T, issuer: 'ondo', symbol: 'TSLAon', impostor: null, list_proof: ONDO_LP } })
  const o = await run(world('robinhood'), {}, { data: ondo })
  check('an address only Ondo lists on Robinhood Chain: the verdict keeps that list proof', o.body.verdict.list_proof.issuer === 'ondo' && o.body.verdict.list_proof.addresses_sha256 === ONDO_LP.addresses_sha256, JSON.stringify(o.body.verdict.list_proof))
  check('...and the lead names that list, never the chain issuer list', /is on Ondo's list/.test(o.body.summary) && !/on Robinhood's list/.test(o.body.summary), o.body.summary)
  const own = await run(world('robinhood'), {}, { data: siteData({ chain: 'robinhood' }) })
  check('a token on the chain issuer list: that list proof and that list, as before', own.body.verdict.list_proof.registry_hash != null && /is on Robinhood's list/.test(own.body.summary))

  // Robinhood Chain: the one line judged on its sell-back (fitOf), as on Base.
  const low = (amt, sell) => (sell ? 100000n : amt * 996n / 1000n * 100n)
  const ub = (await run(world('robinhood', { kyberOut: low }), {}, { data: siteData({ chain: 'robinhood' }) })).body
  check('Robinhood Chain, the sell-back returns $0.10 of $25: checked, no_fit_quote, never quoted', ub.outcome === 'checked' && ub.quote.result === 'unknown' && ub.quote.reason === 'no_fit_quote' && ub.venues.kyberswap.fit === false && ub.venues.kyberswap.unfit.includes('sell_back_low'), JSON.stringify([ub.outcome, ub.quote.reason, ub.venues && ub.venues.kyberswap && ub.venues.kyberswap.unfit]))
  check('...and the lead says no quote is fit, and why', /is fit to answer with/.test(ub.summary) && /not used as the price \(sell_back_low\)/.test(ub.summary), ub.summary)
  const uw = (await run(world('robinhood', { kyberOut: low }), { wallet: W }, { data: siteData({ chain: 'robinhood' }) })).body
  // With Uniswap's line off, KyberSwap's unfit quote stays the answer's quote (assemble calls it no_fit_quote): the dry
  // run must still not be its own (the fit primary only).
  const offW = world('robinhood', { kyberOut: low })
  const uo = (await run(offW, { wallet: W }, { sim: createSimulator({ data: siteData({ chain: 'robinhood' }), fetchImpl: offW.fetchImpl, env: { ...ONE_NODE, STP_UNISWAP_QUOTE: 'off' }, now, log: () => {} }) })).body
  check('Uniswap off on Robinhood Chain: the dry run of an unfit line is not this answer (no_quote)', uo.quote.reason === 'no_fit_quote' && uo.simulation.result === 'unknown' && uo.simulation.reason === 'no_quote', JSON.stringify(uo.simulation && [uo.quote.reason, uo.simulation.result, uo.simulation.reason]))
  check('...with a wallet: the dry run of a line that is not the price is not this answer (no_quote)', uw.simulation.result === 'unknown' && uw.simulation.reason === 'no_quote', JSON.stringify(uw.simulation && [uw.simulation.result, uw.simulation.reason]))
  const fb = (await run(world('robinhood'), {}, { data: siteData({ chain: 'robinhood' }) })).body
  check('Robinhood Chain, a sell-back near the input: quoted, the line judged fit, its share said', fb.outcome === 'quoted' && fb.quote.fit === true && fb.quote.sell_back_share > 0.5 && fb.quote.impact_basis === 'not_measured', JSON.stringify([fb.outcome, fb.quote.fit, fb.quote.sell_back_share]))
}

console.log('the next node when one cannot answer (outside QA and audit, 05.12)')
{
  // The second node is the host's own (STP_RPC_BASE_FALLBACK): there is no built-in one, since a dry run with a wallet
  // tells the node the buyer's address. The fake world answers any URL alike; here the public node is down and the
  // host's second node is the world.
  const PUB = 'https://mainnet.base.org', GW = 'https://base-second.example'
  const FB = { STP_RPC_BASE_FALLBACK: GW }
  const split = (wd, { pub = 'down', gw = 'up' } = {}) => {
    const asked = { pub: 0, gw: 0 }
    const fetchImpl = async (url, init) => {
      if (url === PUB) { asked.pub++; if (pub === 'down') return { ok: false, status: 429, json: async () => ({}) } }
      if (url === GW) { asked.gw++; if (gw === 'down') throw new Error('ECONNREFUSED') }
      return wd.fetchImpl(url === GW ? PUB : url, init)
    }
    return { fetchImpl, asked }
  }
  const wd = world('base')
  const net = split(wd)
  const sim = createSimulator({ data: siteData(), fetchImpl: net.fetchImpl, env: FB, now, log: () => {} })
  const r = (await sim.run(inputOf({ wallet: W }), { client: 'fo1' })).body
  check('the public node rate-limited: the quote, the sell-back and the dry run come from the next node', r.outcome === 'quoted' && r.quote.result === 'ok' && r.simulation && r.simulation.result === 'would_succeed' && net.asked.gw > 0, JSON.stringify([r.outcome, r.quote.reason, r.simulation && r.simulation.result, r.simulation && r.simulation.reason, net.asked]))
  check('...the Aerodrome line (read on the chain, not from the aggregator) is read through the next node too', aeroLine(r) && aeroLine(r).result === 'ok', JSON.stringify(aeroLine(r) && [aeroLine(r).result, aeroLine(r).reason]))
  check('...and the simulator counts the switches', sim.counters.rpc_failovers > 0, String(sim.counters.rpc_failovers))
  const before = net.asked.pub
  await sim.run(inputOf({ wallet: W, usd: 30 }), { client: 'fo2' })
  check('...while the public node cools down, the next answer does not ask it first, so it is not asked at all', net.asked.pub === before, JSON.stringify(net.asked))
  const both = split(world('base'), { pub: 'down', gw: 'down' })
  const d = (await createSimulator({ data: siteData(), fetchImpl: both.fetchImpl, env: FB, now, log: () => {} }).run(inputOf({ wallet: W }), { client: 'fo3' })).body
  check('every node down: unknown, never a quote and never would_succeed', d.outcome !== 'quoted' && d.quote.result === 'unknown' && (!d.simulation || d.simulation.result === 'unknown'), JSON.stringify([d.outcome, d.quote.result, d.quote.reason, d.simulation && d.simulation.result]))
  const rev = world('base', { estimateFails: true, estimateRevert: true })
  const rn = split(rev, { pub: 'up' })
  const rv = (await createSimulator({ data: siteData(), fetchImpl: rn.fetchImpl, env: FB, now, log: () => {} }).run(inputOf({ wallet: W }), { client: 'fo4' })).body
  check('a revert from a working node is its answer: the next node is never asked for a better one', rn.asked.gw === 0 && rv.simulation && rv.simulation.result !== 'would_succeed', JSON.stringify([rn.asked, rv.simulation && rv.simulation.result, rv.simulation && rv.simulation.reason]))
  // No host list: the public node is the only one, and no other address is ever asked, with the wallet in it or not.
  const hosts = new Set()
  const lone = world('base')
  const loneFetch = async (url, init) => {
    if (/^https?:/.test(String(url)) && init && init.method === 'POST' && /jsonrpc/.test(String(init.body || ''))) hosts.add(new URL(url).host)
    if (url === PUB) return { ok: false, status: 429, json: async () => ({}) }
    return lone.fetchImpl(url, init)
  }
  const nl = (await createSimulator({ data: siteData(), fetchImpl: loneFetch, env: {}, now, log: () => {} }).run(inputOf({ wallet: W }), { client: 'fo5' })).body
  check('no STP_RPC_BASE_FALLBACK: the public node down is unknown, and no other node is asked for the chain', nl.quote.result === 'unknown' && (!nl.simulation || nl.simulation.result !== 'would_succeed') && [...hosts].join() === 'mainnet.base.org', JSON.stringify([nl.outcome, nl.quote.result, [...hosts]]))
}

console.log('Robinhood Chain: the token\'s own paused() and the mid of the route\'s one pool (outside audit, 07.12)')
{
  const rhData = () => siteData({ chain: 'robinhood' })
  // The route's one pool, as Uniswap's factory on Robinhood Chain names it for the pair, and KyberSwap's hop naming the
  // block of the pool state it quoted from: ten blocks under the head.
  const NAMED = { factory: ONCHAIN.robinhood.factories[0].address, param: 3000, pool: POOL }
  // USDG (6 decimals) in, the token (8 decimals) out, USDG the lower address: the mid's price is token base units per
  // USDG base unit, 10^8 / (usd * 10^6). The quote's $25 buys 0.2495 tokens: an effective $100.20.
  const isqrt = (n) => { let x = n, y = (x + 1n) / 2n; while (y < x) { x = y; y = (x + n / x) / 2n } return x }
  const midAt = (usd) => isqrt((10n ** 8n * 1000n * (1n << 192n)) / (BigInt(Math.round(usd * 1000)) * 10n ** 6n))
  const rhw = (o = {}) => world('robinhood', { tokenPaused: false, rhPool: NAMED, kyberBlock: (wd) => wd.head - 10, slot0: midAt(100.1), ...o })
  const pausedCalls = (wd) => wd.requests.filter((q) => q.kind === 'rpc' && q.method === 'eth_call' && strip(q.params[0].data).includes(PAUSED_SELECTOR))

  const okW = rhw()
  const ok = (await run(okW, {}, { data: rhData() })).body
  check('not paused, the one pool\'s mid read at the quote\'s block: quoted, the impact measured on single_pool_mid', ok.outcome === 'quoted' && ok.quote.impact_basis === 'single_pool_mid' && ok.quote.pool_price_impact > 0 && ok.quote.pool_price_impact < 0.002 && ok.premium.price_impact_basis === 'single_pool_mid', JSON.stringify([ok.outcome, ok.quote.impact_basis, ok.quote.pool_price_impact, ok.premium.price_impact_basis]))
  check('...and context.token_pause says paused() read false, at a block, from the chain', ok.context.token_pause?.paused === false && Number.isSafeInteger(ok.context.token_pause?.block) && ok.context.token_pause?.source === 'paused()' && ok.context.token_pause?.reason === null)
  const slot0At = okW.requests.filter((q) => q.kind === 'rpc' && q.method === 'eth_call' && strip(q.params[0].data).includes('3850c7bd'))
  check('...the slot0 read at the block KyberSwap\'s hop names, not at our head', slot0At.length === 1 && Number(slot0At[0].params[1]) < okW.head && Number(slot0At[0].params[1]) > okW.head - MAX_QUOTE_LAG_BLOCKS, JSON.stringify(slot0At.map((q) => q.params[1])))

  const pw = rhw({ tokenPaused: true })
  const paused = (await run(pw, {}, { data: rhData() })).body
  check('paused() true: refused (transfers_paused), no quote, and the aggregator never asked', paused.outcome === 'refused' && paused.verdict.reason === 'transfers_paused' && paused.quote === null && pw.requests.every((q) => q.kind !== 'aggregator'))
  check('...the lead names paused() and its block, and the context carries the reading', /paused\(\), read from Robinhood Chain at block \d+/.test(paused.summary) && paused.context.token_pause?.paused === true, paused.summary)
  const pwW = rhw({ tokenPaused: true })
  const pausedW = (await run(pwW, { wallet: W }, { data: rhData() })).body
  check('...with a wallet: still refused, and no swap is run', pausedW.outcome === 'refused' && pwW.swapCalls === 0 && !pausedW.simulation)

  const unread = (await run(rhw({ tokenPaused: undefined }), {}, { data: rhData() })).body
  check('paused() that reverts: the answer goes on, the pause said as unread, never as not paused', unread.outcome === 'quoted' && unread.context.token_pause?.paused === null && unread.context.token_pause?.reason === 'unreadable')
  const odd = (await run(rhw({ tokenPaused: 2 }), {}, { data: rhData() })).body
  check('paused() answering a word that is not 0 or 1: unread, not paused', odd.context.token_pause?.paused === null && odd.context.token_pause?.reason === 'unreadable')
  const down = (await run(rhw({ rpcDown: (m, p) => m === 'eth_call' && strip(p[0].data).includes(PAUSED_SELECTOR) }), {}, { data: rhData() })).body
  check('paused() not answered at all: unread (rpc_unavailable), and the answer goes on', down.context.token_pause?.paused === null && down.context.token_pause?.reason === 'rpc_unavailable' && down.outcome === 'quoted')
  const baseW = world('base')
  await run(baseW)
  check('Base: paused() is not read (the B20 reader says the pause there)', pausedCalls(baseW).length === 0)
  check('Robinhood Chain: paused() is read, once, for the answer', pausedCalls(okW).length === 1)
  const base = (await run(world('base'))).body
  check('Base: context.token_pause is null', base.context.token_pause === null)

  const notMeasured = async (o, label) => {
    const b = (await run(rhw(o), {}, { data: rhData() })).body
    check(`Robinhood Chain, ${label}: no mid, the impact not measured (as before), and the quote still judged on its sell-back`, b.outcome === 'quoted' && b.quote.impact_basis === 'not_measured' && b.quote.pool_price_impact === null && b.premium.price_impact_refused === 'no_mid_at_quote', JSON.stringify([b.outcome, b.quote.impact_basis, b.premium.price_impact_refused]))
  }
  await notMeasured({ rhPool: null }, 'a pool no known factory names')
  await notMeasured({ rhPool: { ...NAMED, pool: POOL2 } }, 'a known factory naming another pool for the pair')
  await notMeasured({ kyberBlock: null }, 'a hop that names no block')
  await notMeasured({ kyberBlock: (wd) => wd.head + 50 }, 'a block past our head')
  // A block further back than MAX_QUOTE_LAG_BLOCKS: its mid only when the pool has not moved since (a quiet pool).
  let qb = null
  const farBack = (wd) => (qb = wd.head - MAX_QUOTE_LAG_BLOCKS - 50)
  await notMeasured({ kyberBlock: farBack, slot0At: (n) => (n === qb ? midAt(100.1) : midAt(100.5)) }, 'a block far behind our head, the pool moved since')
  const quiet = (await run(rhw({ kyberBlock: farBack }), {}, { data: rhData() })).body
  check('Robinhood Chain, a block far behind our head, the pool not moved since: measured', quiet.outcome === 'quoted' && quiet.quote.impact_basis === 'single_pool_mid', JSON.stringify([quiet.outcome, quiet.quote.impact_basis]))
  await notMeasured({ slot0: null }, 'a slot0 that fails')
  await notMeasured({ kyber: ({ rs }) => ({ status: 200, body: { code: 0, data: { routeSummary: { ...rs, route: [[{ ...rs.route[0][0], swapAmount: String(BigInt(rs.amountIn) / 2n), amountOut: String(BigInt(rs.amountOut) / 2n) }], [{ ...rs.route[0][0], pool: POOL2, swapAmount: String(BigInt(rs.amountIn) - BigInt(rs.amountIn) / 2n), amountOut: String(BigInt(rs.amountOut) - BigInt(rs.amountOut) / 2n) }]] }, routerAddress: KYBER_ROUTER } } }) }, 'a route split over two pools')

  // 22.12: a hop that names no block, our head's own time seconds from the quote: the mid read at our head, said so.
  const headNow = () => BigInt(Math.floor(clock / 1000))
  const atHead = (await run(rhw({ kyberBlock: null, blockTime: headNow }), {}, { data: rhData() })).body
  check('Robinhood Chain, a hop that names no block, our head at the quote\'s moment: measured on single_pool_mid_at_head', atHead.outcome === 'quoted' && atHead.quote.impact_basis === 'single_pool_mid_at_head' && atHead.premium.price_impact_basis === 'single_pool_mid_at_head' && atHead.quote.pool_price_impact > 0 && atHead.quote.pool_price_impact < 0.002, JSON.stringify([atHead.outcome, atHead.quote.impact_basis, atHead.premium]))
  await notMeasured({ kyberBlock: null, blockTime: () => headNow() - 30n }, 'a hop that names no block, our head half a minute from the quote')
  // 22.12 review: the wallet's dry run runs at the very block the head mid was read at, and the answer names that block.
  const pinW = rhw({ kyberBlock: null, blockTime: headNow })
  const pinned = (await run(pinW, { chain: 'robinhood', wallet: W }, { data: rhData() })).body
  check('...with a wallet: the dry run pinned to the head mid\'s own block, and the premium names it', pinned.premium.price_impact_basis === 'single_pool_mid_at_head' && Number.isSafeInteger(pinned.premium.price_impact_mid_block) && pinned.simulation.head_block === pinned.premium.price_impact_mid_block && pinned.simulation.block_basis === 'quote_block' && pinned.premium.price_impact_mid_out && /^\d+$/.test(pinned.premium.price_impact_mid_out.num), JSON.stringify([pinned.premium, pinned.simulation && [pinned.simulation.head_block, pinned.simulation.block_basis, pinned.simulation.result]]))
  // A route split over two pools of the pair, both tracked by pool life: measured against the route's own mid.
  const lifeAt = new Date(clock - 60_000).toISOString()
  const trackedData = (...pools) => siteData({ chain: 'robinhood', passport: { latest: { dex_pool: pools[0], liquidity: { deepest_pool_life: { pool: pools[0], state: 'alive', last_at: lifeAt, pending_fall: null }, pool_lives: pools.map((pool) => ({ pool, state: 'alive', last_at: lifeAt, pending_fall: null })), pool_events_24h: [], pool_life_error: null } } } })
  const twoPools = { rhPool: null, rhPools: [{ ...NAMED, pair: [STABLES.robinhood.address, T] }, { factory: NAMED.factory, param: 500, pool: POOL2, pair: [STABLES.robinhood.address, T] }], slot0Of: { [POOL]: midAt(100.1), [POOL2]: midAt(100.1) },
    kyber: ({ rs, sell }) => (sell ? { status: 200, body: { code: 0, data: { routeSummary: rs } } } : { status: 200, body: { code: 0, data: { routeSummary: { ...rs, route: [[{ ...rs.route[0][0], swapAmount: String(BigInt(rs.amountIn) / 2n), amountOut: String(BigInt(rs.amountOut) / 2n) }], [{ ...rs.route[0][0], pool: POOL2, swapAmount: String(BigInt(rs.amountIn) - BigInt(rs.amountIn) / 2n), amountOut: String(BigInt(rs.amountOut) - BigInt(rs.amountOut) / 2n) }]] }, routerAddress: KYBER_ROUTER } } }) }
  const routed = (await run(rhw(twoPools), {}, { data: trackedData(POOL, POOL2) })).body
  check('Robinhood Chain, a route split over two tracked pools: measured on route_mid, against the route\'s own mid', routed.outcome === 'quoted' && routed.quote.impact_basis === 'route_mid' && routed.premium.price_impact_basis === 'route_mid' && routed.quote.pool_price_impact > 0 && routed.quote.pool_price_impact < 0.002, JSON.stringify([routed.outcome, routed.quote.impact_basis, routed.quote.pool_price_impact]))
  const half = (await run(rhw(twoPools), {}, { data: trackedData(POOL) })).body
  check('...one of its two pools not tracked by pool life: not measured (no_mid_at_quote)', half.quote.impact_basis === 'not_measured' && half.premium.price_impact_refused === 'no_mid_at_quote', JSON.stringify([half.quote.impact_basis, half.premium]))
  const noLife = (await run(rhw(twoPools), {}, { data: rhData() })).body
  check('...pool life not served at all: not measured', noLife.quote.impact_basis === 'not_measured', JSON.stringify(noLife.quote.impact_basis))

  // A route through one Uniswap v4 pool: its key, sent with the hop, held to its id; no hooks; slot0 through the StateView.
  const SRHL = STABLES.robinhood.address.toLowerCase(), TLL = T.toLowerCase(), Z40 = '0x' + '0'.repeat(40)
  const [k0, k1] = [SRHL, TLL].sort()
  const v4Of = (hooks = Z40) => ({ rs, sell }) => {
    if (sell) return { status: 200, body: { code: 0, data: { routeSummary: rs } } }
    const id = v4PoolId({ currency0: k0, currency1: k1, fee: 3000, tickSpacing: 60, hooks })
    const hop = { ...rs.route[0][0], pool: id, exchange: 'uniswap-v4', poolExtra: { tokenIn: SRHL, tokenOut: TLL, fee: 3000, tickSpacing: 60, hookAddress: hooks, manager: V4_POOL_MANAGERS.robinhood, blockNumber: rs.route[0][0].poolExtra.blockNumber } }
    return { status: 200, body: { code: 0, data: { routeSummary: { ...rs, route: [[hop]] } } } }
  }
  const v4w = rhw({ rhPool: null, kyber: v4Of() })
  const v4b = (await run(v4w, {}, { data: rhData() })).body
  check('a route through one hookless v4 pool: its mid read through the StateView at the quote\'s block, the impact measured', v4b.outcome === 'quoted' && v4b.quote.impact_basis === 'single_pool_mid' && v4b.quote.pool_price_impact > 0 && v4b.quote.pool_price_impact < 0.002, JSON.stringify([v4b.outcome, v4b.quote.impact_basis, v4b.quote.pool_price_impact]))
  await notMeasured({ rhPool: null, kyber: v4Of('0x' + '4a'.repeat(20)) }, 'a route through one v4 pool with hooks')
  const thin = (await run(rhw({ slot0: midAt(90) }), {}, { data: rhData() })).body
  check('the quote more than pool_thin over the one pool\'s mid: not the price (no_fit_quote, pool_thin)', thin.outcome === 'checked' && thin.quote.reason === 'no_fit_quote' && thin.venues.kyberswap.unfit.includes('pool_thin') && thin.venues.kyberswap.impact_basis === 'single_pool_mid', JSON.stringify([thin.outcome, thin.quote.reason, thin.venues.kyberswap && thin.venues.kyberswap.unfit]))
  const thinW = (await run(rhw({ slot0: midAt(90) }), { wallet: W }, { data: rhData() })).body
  check('...with a wallet: the dry run of a quote that is not the price is not this answer (no_quote)', thinW.simulation.result === 'unknown' && thinW.simulation.reason === 'no_quote')
}

console.log('the issuer\'s pause of MINT or BURN on chain, and Base\'s sequencer (owner, 08.12)')
{
  const zero = { sender: '0', receiver: '0', executor: '0' }
  /** A Base world read once by the site's reader: the token's feature pauses, and the sequencer feed's answer. */
  async function feWorld ({ paused = false, features = {}, sequencer, later = 0 } = {}) {
    const chain = createB20Chain({ tokens: { [T]: { policies: zero, paused, features } }, kinds: {}, oracles: sequencer === undefined ? {} : { sequencer } })
    const wd = world('base', { b20: chain, blockTime: () => Math.floor(clock / 1000) })
    const reader = createB20Reader({ fetchImpl: wd.fetchImpl, env: {}, now, log: () => {} })
    await reader.refresh([{ address: T, symbol: 'TSLAc', paused: [] }], { poolsOf: () => [POOL, POOL2] })
    wd.requests.length = 0; wd.swapCalls = 0
    const data = siteData()
    data.transfers = (c, a) => ({ block: transfersOf(reader.get(a), { now: clock + later, listPaused: [] }), reading: reader.get(a) })
    data.sequencer = (c) => sequencerOf(reader.oracles(), { now: clock + later })
    return { wd, chain, data, reader }
  }
  const cbb = (body, policy = {}) => checkAssemble({ input: checkParse({ chain: 'base', token: T, usd: 25, policy }).input, sim: body, passport: null, current: null, now: clock, links: {} })
  const sbRule = (d) => d.rules.find((x) => x.rule === 'simulated_buy')

  const base = await feWorld()
  const br = await run(base.wd, {}, { data: base.data })
  check('nothing paused, the sequencer up since long ago: quoted, compared with the limit, context.sequencer up', br.body.outcome === 'quoted' && typeof br.body.premium_check.within === 'boolean' && br.body.context.sequencer?.state === 'up' && br.body.context.transfers.issuer_paused === false)

  for (const f of ['MINT', 'BURN']) {
    const m = await feWorld({ features: { [f]: true } })
    const mr = await run(m.wd, { wallet: W }, { data: m.data })
    check(`${f} paused on chain: refused, issuer_paused, no quote, and its own sentence naming ${f} and the block`, mr.body.outcome === 'refused' && mr.body.verdict.reason === 'issuer_paused' && mr.body.quote === null && new RegExp(`paused ${f} on chain`).test(mr.body.summary) && /at block \d+/.test(mr.body.summary), mr.body.summary)
    check('...from memory: no outside call at all', outside(m.wd) === 0, JSON.stringify(m.wd.requests.slice(0, 3)))
    check('...context.transfers says which feature, and the block', mr.body.context.transfers.pause_features[f] === true && mr.body.context.transfers.issuer_paused === true && Number.isInteger(mr.body.context.transfers.pause_block))
    for (const failOpenLike of [{}, { strict: true }, { max_premium: null }]) {
      const d = cbb(mr.body, failOpenLike)
      check(`...check_before_buy: deny on simulated_buy (issuer_paused), policy ${JSON.stringify(failOpenLike)}`, d.decision === 'deny' && sbRule(d).ok === false && sbRule(d).reason === 'issuer_paused', JSON.stringify([d.decision, sbRule(d)]))
    }
  }
  const tm = await feWorld({ paused: true, features: { MINT: true } })
  const tmr = await run(tm.wd, {}, { data: tm.data })
  check('TRANSFER and MINT paused: transfers_paused first (the swap itself reverts)', tmr.body.verdict.reason === 'transfers_paused')
  const sz = await feWorld({ features: { SEIZE: true } })
  const szr = await run(sz.wd, {}, { data: sz.data })
  check('SEIZE paused alone: not refused, quoted, and said in context', szr.body.outcome === 'quoted' && szr.body.context.transfers.pause_features.SEIZE === true && szr.body.context.transfers.issuer_paused === false)
  const un = await feWorld({ features: { MINT: 'fail' } })
  const unr = await run(un.wd, {}, { data: un.data })
  check('isPaused(MINT) not readable: never refused on it, never "not paused": transfers unknown, undecodable', unr.body.outcome === 'quoted' && unr.body.context.transfers.state === 'unknown' && unr.body.context.transfers.reason === 'undecodable' && unr.body.context.transfers.issuer_paused === null)
  const und = cbb(unr.body)
  check('...check_before_buy on it: never allow (transfers_allow_buyer unknown)', und.decision !== 'allow' && und.rules.find((x) => x.rule === 'transfers_allow_buyer').ok === null)
  const st = await feWorld({ features: { MINT: true }, later: 3600e3 })
  const str = await run(st.wd, {}, { data: st.data })
  check('a stale reading that once said MINT paused: not refused on it, transfers unknown, stale', str.body.outcome === 'quoted' && str.body.context.transfers.reason === 'stale' && str.body.context.transfers.issuer_paused === null)

  const T0 = () => Math.floor(clock / 1000)
  for (const [what, seq, state] of [['down', { answer: 1, startedAt: T0() - 60 }, 'down'], ['back up ten minutes ago', { answer: 0, startedAt: T0() - 600 }, 'grace'], ['not readable', null, 'unknown']]) {
    const s = await feWorld({ sequencer: seq })
    const sr = await run(s.wd, {}, { data: s.data })
    check(`the sequencer ${what}: still quoted, but no comparison with the limit (sequencer_not_up), context.sequencer ${state}`, sr.body.outcome === 'quoted' && sr.body.premium_check.within === null && sr.body.premium_check.within_refused === 'sequencer_not_up' && sr.body.context.sequencer?.state === state, JSON.stringify([sr.body.premium_check, sr.body.context.sequencer]))
    const d = cbb(sr.body)
    check(`...check_before_buy: the price rules unknown (sequencer_not_up), the decision never allow`, d.decision !== 'allow' && ['max_premium', 'max_price_impact'].every((n) => d.rules.find((x) => x.rule === n).ok === null && d.rules.find((x) => x.rule === n).reason === 'sequencer_not_up'), JSON.stringify(d.rules.filter((x) => ['max_premium', 'max_price_impact'].includes(x.rule))))
  }
  const late = await feWorld({ later: 3600e3 })
  const lr = await run(late.wd, {}, { data: late.data })
  check('an oracle reading an hour old: the sequencer unknown (stale), never up', lr.body.context.sequencer?.state === 'unknown' && lr.body.context.sequencer?.reason === 'stale' && lr.body.premium_check.within_refused === 'sequencer_not_up')
  const rh = await run(world('robinhood'), {}, { data: siteData({ chain: 'robinhood' }) })
  check('Robinhood Chain: no sequencer in context', rh.body.context.sequencer === null)
  // A Base server with nothing to read the sequencer from (no reader, or a reader that gave nothing) is not "up"
  // (pre-merge audit, 09.12: a missing field skipped the comparison's guard and compared anyway).
  for (const [what, seqFn] of [['no sequencer reader at all', undefined], ['a reader that gave nothing', () => null]]) {
    const d0 = siteData(); if (seqFn) d0.sequencer = seqFn; else delete d0.sequencer
    const nr = await run(base.wd, {}, { data: d0 })
    check(`Base with ${what}: context.sequencer unknown (not_read), and no comparison with the limit (sequencer_not_up)`, nr.body.outcome === 'quoted' && nr.body.context.sequencer?.state === 'unknown' && nr.body.context.sequencer?.reason === 'not_read' && nr.body.premium_check.within === null && nr.body.premium_check.within_refused === 'sequencer_not_up', JSON.stringify([nr.body.context.sequencer, nr.body.premium_check]))
  }
}

console.log('the host\'s keyed node: a cap for the whole server on answers that reach a node (outside review, 09.12)')
{
  clock = NOW0
  const wd = world('base')
  const sim = createSimulator({ data: siteData(), fetchImpl: wd.fetchImpl, env: ONE_NODE, now, log: () => {}, nodeAnswersPerMin: 2 })
  const rs = []
  for (const c of ['a', 'b', 'c']) rs.push(await run(wd, {}, { sim, client: c }))
  const asked = wd.requests.length
  check('a node-busy answer is counted busy among the day\'s 5xx (apps/server-5xx-reasons.mjs)', taggedReason(rs[2]) === 'busy' && taggedReason(rs[0]) === null, taggedReason(rs[2]))
  check('past the minute\'s node answers, every client is "busy" (503, Retry-After) and no node is asked for it', rs[0].status === 200 && rs[1].status === 200 && rs[2].status === 503 && rs[2].busy === true && rs[2].body.error === NODE_BUSY && rs[2].headers['retry-after'] === String(NODE_BUSY_RETRY_S) && sim.counters.node_busy === 1, JSON.stringify(rs.map((r) => r.status)))
  const again = await run(wd, {}, { sim, client: 'd' })
  check('...a busy answer makes no outside call at all', again.status === 503 && wd.requests.length === asked)
  const refusedTok = await run(wd, { token: X }, { sim, data: siteData({ verdict: 'impostor' }), client: 'e' })
  check('...a refusal is answered from memory and takes no node answer', refusedTok.status === 200 && refusedTok.body.outcome === 'refused')
  clock += 60_000
  check('...and a minute later the node is asked again', (await run(wd, {}, { sim, client: 'f' })).status === 200)
  check('the default: NODE_ANSWERS_PER_MIN a minute', createSimulator({ data: siteData(), fetchImpl: wd.fetchImpl, env: {} }).cap.nodeAnswersPerMin === NODE_ANSWERS_PER_MIN && createSimulator({ data: siteData(), fetchImpl: wd.fetchImpl, env: { STP_NODE_ANSWERS_PER_MIN: '200' } }).cap.nodeAnswersPerMin === 200)
  const bad = []
  for (const v of ['0', '2.5', 'many', '-1', String(NODE_ANSWERS_MAX + 1)]) { try { createSimulator({ data: siteData(), fetchImpl: wd.fetchImpl, env: { STP_NODE_ANSWERS_PER_MIN: v } }) } catch (e) { bad.push(v) } }
  check('STP_NODE_ANSWERS_PER_MIN of 0, a fraction, a word or past the most is refused at start', bad.length === 5, JSON.stringify(bad))
  // One check per bound (outside review of #457): each guard on its own goes red when it is gone.
  const refused = (v) => { try { createSimulator({ data: siteData(), fetchImpl: wd.fetchImpl, env: { STP_NODE_ANSWERS_PER_MIN: v } }); return false } catch (_) { return true } }
  check('...a fraction and a word are refused (not whole numbers)', refused('2.5') && refused('many'))
  check('...0 is refused (fewer than 1)', refused('0'))
  check('...one past NODE_ANSWERS_MAX is refused, and NODE_ANSWERS_MAX itself and 1 are taken', refused(String(NODE_ANSWERS_MAX + 1)) && !refused(String(NODE_ANSWERS_MAX)) && !refused('1'))
  // ...and the site itself refuses one when it is built, so a mistyped budget stops the start, never runs as the default.
  const { createStocksWeb } = await import('./stocks-web.mjs')
  let siteRefused = null
  try { createStocksWeb({ listLocks: false, roots: {}, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: (await import('node:path')).join((await import('node:os')).tmpdir(), 'node-cap-site'), simulate: { env: { STP_NODE_ANSWERS_PER_MIN: '0' } } }) } catch (e) { siteRefused = e }
  check('...the site refuses STP_NODE_ANSWERS_PER_MIN of 0 when it is built', Boolean(siteRefused) && /STP_NODE_ANSWERS_PER_MIN/.test(siteRefused.message), siteRefused && siteRefused.message)
}

console.log('the paid reserve: anonymous callers stop at cap − reserve, a verified paid call may take the whole cap (owner, 10.12)')
{
  clock = NOW0
  const wd = world('base')
  const PASS = { link: 'https://proofofstock.com/api/pass', priceUsd: '0.01' }
  // A cap of 10 with the default 20 %: 8 for anonymous callers, the last 2 kept for paid ones.
  const sim = createSimulator({ data: siteData(), fetchImpl: wd.fetchImpl, env: ONE_NODE, now, log: () => {}, nodeAnswersPerMin: 10, paidPass: PASS })
  check('the default reserve: 20 % of a cap of 10 is 2, so 8 for anonymous callers', NODE_PAID_RESERVE_PCT === 20 && sim.cap.nodePaidReserve === 2 && sim.cap.nodeAnonPerMin === 8, JSON.stringify(sim.cap))
  const anon = []
  for (let i = 0; i < 9; i++) anon.push(await run(wd, {}, { sim, client: 'anon' + i }))
  const nine = anon[8]
  check('anonymous traffic is refused once it used cap − reserve, before the paid reserve', anon.slice(0, 8).every((r) => r.status === 200) && nine.status === 503 && nine.busy === true && nine.body.error === NODE_BUSY, JSON.stringify(anon.map((r) => r.status)))
  check('...and its busy answer says, in one line, that paying skips the queue, with the pass link and price', typeof nine.body.skip_queue === 'string' && !nine.body.skip_queue.includes('\n') && /^Paying skips the queue/.test(nine.body.skip_queue) && nine.body.skip_queue.includes(PASS.link) && nine.body.skip_queue.includes('0.01 USDC'), JSON.stringify(nine.body))
  const notPaid = await run(wd, {}, { sim, client: 'claims', paid: 'yes' })
  check('...a "paid" that is not the server\'s own true (a claim, a string) is anonymous and refused', notPaid.status === 503 && typeof notPaid.body.skip_queue === 'string')
  const p1 = await run(wd, {}, { sim, client: 'payer', paid: true })
  const p2 = await run(wd, {}, { sim, client: 'payer2', paid: true })
  check('a verified paid call still passes while anonymous traffic is exhausted, up to the whole cap', p1.status === 200 && p2.status === 200, JSON.stringify([p1.status, p2.status]))
  const p3 = await run(wd, {}, { sim, client: 'payer3', paid: true })
  check('...and past the whole cap a paid call is busy too, without the line about paying', p3.status === 503 && p3.body.error === NODE_BUSY && !('skip_queue' in p3.body), JSON.stringify(p3.body))
  clock += 60_000
  check('...a minute later anonymous callers are answered again', (await run(wd, {}, { sim, client: 'anon-later' })).status === 200)
  // While a raise of the free minute reaches the pass's rate, /api/pass sells none: offered() is false, and the busy
  // answer names no pass, though the reserve stays for callers who already pay (coordinator review of #707).
  {
    let lifts = false
    const raised = createSimulator({ data: siteData(), fetchImpl: wd.fetchImpl, env: ONE_NODE, now, log: () => {}, nodeAnswersPerMin: 10, paidPass: { ...PASS, offered: () => lifts } })
    const rr = []
    for (let i = 0; i < 9; i++) rr.push(await run(wd, {}, { sim: raised, client: 'raise' + i }))
    check('during a raise to the pass\'s rate, the busy answer offers no pass; the reserve stays', raised.cap.nodePaidReserve === 2 && rr[8].status === 503 && !('skip_queue' in rr[8].body), JSON.stringify(rr[8].body))
    lifts = true
    const after = await run(wd, {}, { sim: raised, client: 'raise-after' })
    check('...and once the raise ends, the same simulator offers it again, asked at the answer', after.status === 503 && typeof after.body.skip_queue === 'string', JSON.stringify(after.body))
  }
  // The code reader's cycle (apps/code-reader.mjs) takes its node answer as an anonymous caller: never the reserve.
  clock += 60_000
  const bg = createSimulator({ data: siteData(), fetchImpl: wd.fetchImpl, env: ONE_NODE, now, log: () => {}, nodeAnswersPerMin: 10, paidPass: PASS })
  const takes = Array.from({ length: 10 }, () => bg.nodePermit())
  check('the code reader\'s permit stops at cap − reserve, leaving the paid reserve whole', takes.slice(0, 8).every((x) => x === true) && takes[8] === false && takes[9] === false, JSON.stringify(takes))
  // A server that sells no pass keeps no reserve, and says nothing of paying.
  clock += 60_000
  const free = createSimulator({ data: siteData(), fetchImpl: wd.fetchImpl, env: ONE_NODE, now, log: () => {}, nodeAnswersPerMin: 10 })
  const fr = []
  for (let i = 0; i < 11; i++) fr.push(await run(wd, {}, { sim: free, client: 'free' + i }))
  check('no pass sold: no reserve, the whole cap is anonymous, and busy says nothing of paying', free.cap.nodePaidReserve === 0 && fr.slice(0, 10).every((r) => r.status === 200) && fr[10].status === 503 && !('skip_queue' in fr[10].body), JSON.stringify(fr.map((r) => r.status)))
  const env = (v, extra = {}) => createSimulator({ data: siteData(), fetchImpl: wd.fetchImpl, env: { STP_NODE_PAID_RESERVE: v, ...extra }, paidPass: PASS })
  check('STP_NODE_PAID_RESERVE sets the per cent: 50 is half the cap, 0 is none, the most leaves anonymous callers one', env('50').cap.nodePaidReserve === NODE_ANSWERS_PER_MIN / 2 && env('0').cap.nodePaidReserve === 0 && env(String(NODE_PAID_RESERVE_MAX_PCT), { STP_NODE_ANSWERS_PER_MIN: '1' }).cap.nodeAnonPerMin === 1 && env(String(NODE_PAID_RESERVE_MAX_PCT), { STP_NODE_ANSWERS_PER_MIN: '5' }).cap.nodeAnonPerMin === 1)
  const badR = []
  for (const v of ['-1', '2.5', 'many', String(NODE_PAID_RESERVE_MAX_PCT + 1), '100']) { try { env(v) } catch (e) { badR.push(v) } }
  check('STP_NODE_PAID_RESERVE below 0, a fraction, a word or past the most is refused at start', badR.length === 5, JSON.stringify(badR))
}

console.log('each caller\'s share of the node answers, on a contended minute, behind its switch (red-team review, 22.12)')
{
  clock = NOW0
  const wd = world('base')
  const PASS = { link: 'https://proofofstock.com/api/pass', priceUsd: '0.01' }
  const hits = []
  const mk = (mode, extra = {}) => createSimulator({ data: siteData(), fetchImpl: wd.fetchImpl, env: ONE_NODE, now, log: () => {}, paidPass: PASS, nodeShareMode: mode, onRule: (r, e) => hits.push([r, e]), ...extra })
  // The defaults: a cap of 60 with a reserve of 12; a free caller 12 of the 48, a paid one 15 of the 60, 3 of the
  // reserve; the shares asked only once the window holds 42 (70 %).
  const sim = mk('enforce')
  check('the pools: 12 of 48 a free caller, 15 of 60 a paid one, 3 of the reserve, asked from 42 answers on', NODE_CLIENT_SHARE === 0.25 && NODE_CONTENDED === 0.7 && sim.cap.nodeFreePerClient === 12 && sim.cap.nodePaidPerClient === 15 && sim.cap.nodeReservePerClient === 3 && sim.cap.nodeContendedAt === 42, JSON.stringify(sim.cap))
  check('the switch defaults to shadow, and a mode not in the list is refused at start', createSimulator({ data: siteData(), fetchImpl: wd.fetchImpl, env: {} }).cap.nodeShareMode === 'shadow' && (() => { try { createSimulator({ data: siteData(), fetchImpl: wd.fetchImpl, env: { STP_MODE_NODE_SHARE: 'on' } }); return false } catch (_) { return true } })())
  // An idle minute: a lone caller is answered as before, past any share, until the minute is contended.
  const lone = []
  for (let i = 0; i < 20; i++) lone.push(await run(wd, {}, { sim, client: 'lone' }))
  check('an idle minute: one caller is answered as before, well past its share, nothing counted', lone.every((r) => r.status === 200) && hits.length === 0, JSON.stringify(lone.map((r) => r.status)))
  clock += 120_000
  // A contended minute: 30 from ten callers, then one caller asks on.
  const crowd = async (n, sm) => { for (let i = 0; i < n; i++) await run(wd, {}, { sim: sm, client: 'crowd' + (i % 10) }) }
  await crowd(30, sim)
  const a = []
  for (let i = 0; i < 14; i++) { a.push(await run(wd, {}, { sim, client: 'flood' })); clock += 1_000 }
  // flood's twelve bring the window to 42 (contended); its 13th is past its share (12) and busy.
  check('enforced, on a contended minute a free caller gets 12 and the 13th is busy', a.slice(0, 12).every((r) => r.status === 200) && a[12].status === 503 && a[12].busy === true, JSON.stringify(a.map((r) => r.status)))
  const over = a[12]
  check('...the same node_busy answer, no new code, a Retry-After timed to its oldest answer, no offer to pay', over.body.error === NODE_BUSY && over.body.cause === 'node_busy' && !('code' in over.body) && over.body.retry_after_s === 48 && over.headers['retry-after'] === '48' && !('skip_queue' in over.body), JSON.stringify(over.body))
  check('...and counted as refused for node_share', hits.some(([r, e]) => r === 'node_share' && e === true))
  check('a second caller is still answered while the first is held', (await run(wd, {}, { sim, client: 'bystander' })).status === 200)
  // A pass holder on a contended minute: 15 of the 60.
  clock += 120_000
  await crowd(30, sim) // below the reserve: the pass holder's answers come from the free part
  const paid = []
  for (let i = 0; i < 16; i++) paid.push(await run(wd, {}, { sim, client: 'pass', paid: true }))
  check('a pass holder gets 15 on a contended minute, and the 16th is busy, with no offer to pay', paid.slice(0, 15).every((r) => r.status === 200) && paid[15].status === 503 && paid[15].body.cause === 'node_busy' && !('skip_queue' in paid[15].body), JSON.stringify(paid.map((r) => r.status)))
  // The reserve: with the free part spent, one pass holder takes 3 of the 12, a second finds it open.
  clock += 120_000
  await crowd(48, sim)
  const anonOut = await run(wd, {}, { sim, client: 'late' })
  check('with the free part spent, a free caller is busy and offered the pass', anonOut.status === 503 && typeof anonOut.body.skip_queue === 'string')
  const r1 = []
  for (let i = 0; i < 4; i++) r1.push(await run(wd, {}, { sim, client: 'pass-a', paid: true }))
  check('one pass holder takes a quarter of the reserve and no more', r1.slice(0, 3).every((r) => r.status === 200) && r1[3].status === 503 && !('skip_queue' in r1[3].body), JSON.stringify(r1.map((r) => r.status)))
  check('...so a second pass holder still finds the reserve open', (await run(wd, {}, { sim, client: 'pass-b', paid: true })).status === 200)
  // Shadow (the default): the same contended minute is served as before, and only counted.
  clock += 120_000
  hits.length = 0
  const sh = mk('shadow')
  await crowd(30, sh)
  const shA = []
  for (let i = 0; i < 14; i++) shA.push(await run(wd, {}, { sim: sh, client: 'flood' }))
  check('shadow: past its share the caller is served as before', shA.every((r) => r.status === 200), JSON.stringify(shA.map((r) => r.status)))
  check('...and each answer past it counted as would-have-refused, never as refused', hits.length === 2 && hits.every(([r, e]) => r === 'node_share' && e === false), JSON.stringify(hits))
  // Off: nothing asked, nothing counted.
  clock += 120_000
  hits.length = 0
  const offS = mk('off')
  await crowd(30, offS)
  const offA = []
  for (let i = 0; i < 14; i++) offA.push(await run(wd, {}, { sim: offS, client: 'flood' }))
  check('off: no share is asked and nothing is counted', offA.every((r) => r.status === 200) && hits.length === 0)
  // The free limit raised on the host (STP_FREE_PER_MINUTE=120 lets one address ask 12 simulations a minute): four
  // addresses at that rate fill the free part, and the shares still leave a fifth caller and a pass holder answered.
  clock += 120_000
  const raised = mk('enforce')
  for (let i = 0; i < 48; i++) await run(wd, {}, { sim: raised, client: 'ip' + (i % 4) })
  const fifth = await run(wd, {}, { sim: raised, client: 'ip4' })
  check('a raised free limit: four addresses at 12 a minute fill the free part, a fifth is busy', fifth.status === 503)
  check('...and a pass holder is still answered from the reserve', (await run(wd, {}, { sim: raised, client: 'payer', paid: true })).status === 200)
  // The code reader's background permit has no caller: the cap only, never a share.
  clock += 120_000
  const bg = mk('enforce')
  const takes = Array.from({ length: 48 }, () => bg.nodePermit())
  check('the code reader is held by the cap only, never by a share', takes.every((x) => x === true) && bg.nodePermit() === false, String(takes.filter(Boolean).length))
  clock += 120_000
  const tiny = mk('enforce', { nodeAnswersPerMin: 1, paidPass: null })
  check('a cap of 1 still gives a caller its one answer', tiny.cap.nodeFreePerClient === 1 && (await run(wd, {}, { sim: tiny, client: 'solo' })).status === 200)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
