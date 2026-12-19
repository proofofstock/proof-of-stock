// apps/stocks-simulate.soak.test.mjs: simulate_buy under many seeded runs, every mode drawn at random (owner, 04.12: "a
// large number of simulations in different modes and hours, not clever agents"). The example suite
// (apps/stocks-simulate.test.mjs) says what each case answers; this one says what EVERY answer holds, whatever the mix:
// the chain, the wallet, the market's hour, the issuer's reference, Aerodrome's and KyberSwap's state, the sell-backs, the
// issuer's pause and its B20 rules, the wallet's dry run.
//
// The invariants, checked on every answer:
//   no answer throws, and every status is a 200 or a named 503 (never a 500)
//   every 200 validates against schemas/v2/simulate.schema.json
//   `quoted` only from a fit primary, whose own numbers meet FIT_RULE; Aerodrome first while it is fit
//   never a number from an unfit line: an answer that is not quoted carries no price, premium, impact or would_succeed
//   premium.price_impact only on a basis in PRICE_IMPACT_BASES, and only the primary's own
//   a refusal has no quote and costs no outside call
//   the same seed gives the same answer
//
// No outside call: every request goes to the fakes in apps/simulate/fake-world.mjs and apps/simulate/fake-b20.mjs. The
// numbers are made up, scaled to the size asked ($100 a token, 8 decimals, a 6-decimal stable).
//
// Run: node apps/stocks-simulate.soak.test.mjs
//      SIMULATE_SOAK_CASES=20000 SIMULATE_SOAK_SEED=7 node apps/stocks-simulate.soak.test.mjs     a longer soak
import fs from 'node:fs'
import Ajv from 'ajv'
import addFormats from 'ajv-formats'
import { createSimulator } from './stocks-simulate.mjs'
import { parseInput, PRICE_IMPACT_BASES, FIT_RULE, OUTCOMES, BANNED_WORDS, withoutAllowed } from '../evm/core/stocks/simulate.mjs'
import { usEquitySession } from '../evm/core/stocks/market-session.mjs'
import { SELECTORS as AERO } from './simulate/quote-aerodrome.mjs'
import { mapKey, allowanceKey } from './simulate/sim-evm.mjs'
import { world, T, X, OTHER, W, POOL, POOL2, D, REVERT, strip } from './simulate/fake-world.mjs'
import { MULTICALL3 } from '../scripts/stocks/onchain-pools.mjs'
import { KYBER_ROUTER } from '../packages/proofofstock-guard/examples/agent-buy.mjs'
import { createB20Chain } from './simulate/fake-b20.mjs'
import { createB20Reader } from './b20-reader.mjs'
import { transfersOf } from '../evm/core/stocks/b20.mjs'

/** Cases per run: small enough for the host's gate by default, any number on request (--cases=N for a mutation lock). */
const argCases = (process.argv.find((a) => a.startsWith('--cases=')) || '').slice(8)
const CASES = Number(argCases || process.env.SIMULATE_SOAK_CASES || 4000)
const SEED0 = Number(process.env.SIMULATE_SOAK_SEED || 20261204)
/** Every DET_EVERY-th case is run twice, from scratch, and the two answers compared. */
const DET_EVERY = 3
if (!Number.isInteger(CASES) || CASES < 1 || !Number.isInteger(SEED0)) { console.log('FAIL SIMULATE_SOAK_CASES and SIMULATE_SOAK_SEED must be whole numbers'); process.exit(1) }

const schema = JSON.parse(fs.readFileSync(new URL('../schemas/v2/simulate.schema.json', import.meta.url), 'utf8'))
const ajv = new Ajv({ strict: false, allErrors: true }); addFormats(ajv)
const schemaCopy = { ...schema }; delete schemaCopy.$schema
const valid = ajv.compile(schemaCopy)

// ── The dimensions ──────────────────────────────────────────────────────────────────────────────────────────────────
/** The market's hours, as real times on the NYSE calendar (evm/core/stocks/market-session.mjs). */
const HOURS = Object.freeze({
  regular: '2026-12-01T15:00:00Z', // Tuesday 10:00 New York
  pre: '2026-12-01T12:00:00Z',
  post: '2026-12-01T22:00:00Z',
  overnight: '2026-12-02T03:00:00Z',
  weekend: '2026-12-05T15:00:00Z',
  holiday: '2026-12-25T15:00:00Z', // Christmas Day
  early_close_open: '2026-12-24T16:00:00Z', // Christmas Eve, before its 13:00 close
  early_close_after: '2026-12-24T18:30:00Z',
})
const DIMS = Object.freeze({
  chain: ['base', 'base', 'robinhood'],
  usd: [1, 2, 25, 250, 2500, 1000000],
  wallet: ['none', 'empty', 'rich', 'refused_by_token', 'empty_revert', 'header_gone_once', 'estimate_fails', 'below_min_out'],
  hour: Object.keys(HOURS),
  reference: ['fresh', 'fresh', 'held', 'spread_wide', 'missing_price', 'none', 'halted', 'age_unknown', 'off_peg', 'implausible'],
  latest: ['none', 'deep', 'thin', 'thin_with_events'],
  issuer: [...Array(16).fill('listed'), 'ticker_exact', 'ticker_exact', 'ticker_fuzzy', 'impostor', 'not_listed', 'paused', 'paused_unknown', 'not_minted', 'registry_unavailable'],
  aerodrome: ['ok', 'ok', 'no_route', 'no_pool', 'rpc_once', 'rpc_down', 'short_reply', 'thin', 'partial', 'mid_unreadable', 'getpool_fail', 'quoter_mismatch', 'displaced_once'],
  kyberswap: ['ok_same_pool', 'ok_other_pool', 'across_pools', 'wide', 'busy_429', 'busy_cap', 'quote_mismatch', 'slow', 'late', 'no_route', 'down', 'v4'],
  sell: ['ok', 'ok', 'low', 'missing'],
  b20: ['none', 'none', 'none', 'open', 'open', 'paused', 'kyber_router_refused', 'pool_refused', 'wallet_refused', 'wallet_sender_refused', 'stale', 'read_failed'],
  rpc: [...Array(9).fill('steady'), 'blip_first'],
  slippage: ['default', 1, 50, 500],
  maxPremium: ['default', 0, 0.01, 0.5],
})

/** mulberry32: a small seeded generator, so a seed names one case for good. */
function rng (seed) {
  let a = seed >>> 0
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}
function scenario (seed) {
  const r = rng(seed)
  const s = { seed }
  for (const [k, xs] of Object.entries(DIMS)) s[k] = xs[Math.floor(r() * xs.length)]
  // Robinhood Chain has no Aerodrome and no B20 reader.
  if (s.chain === 'robinhood') { s.aerodrome = 'n/a'; s.b20 = 'none' }
  return s
}

// ── One case's world ────────────────────────────────────────────────────────────────────────────────────────────────
const ELSE = '0x' + '8f'.repeat(20) // a pool of another venue, on KyberSwap's route
const V4 = '0x' + '4e'.repeat(32) // a Uniswap v4 pool id
const isAeroQuote = (m, p) => m === 'eth_call' && String(p?.[0]?.to).toLowerCase() === MULTICALL3 && strip(p[0].data).includes(AERO.quoteExactInputSingle)
/** A fault that fires on the first `n` requests it matches, then lets them through. */
const failFirst = (n, match) => { let left = n; return (m, p) => (match(m, p) && left > 0 ? (left--, true) : false) }

function referenceOf (s, t) {
  const at = (age) => (age == null ? null : new Date(t - age * 1000).toISOString())
  const nav = (o) => ({ kind: 'nav', price_usd: 100, updated_at: at(o.age_s ?? 40), age_s: 40, halted: false, ...o })
  switch (s.reference) {
    case 'fresh': return nav({})
    case 'held': return nav({ age_s: 200000 })
    case 'spread_wide': return { kind: 'quote', price_usd: 100, updated_at: at(5), age_s: 5, halted: false, bid: 99, ask: 101.5, spread: 0.025 }
    case 'missing_price': return { kind: 'nav', price_usd: null, updated_at: null, age_s: null, halted: false }
    case 'none': return null
    case 'halted': return nav({ halted: true })
    case 'age_unknown': return nav({ age_s: null, updated_at: null })
    case 'off_peg': return nav({ price_usd: 80 })
    case 'implausible': return nav({ price_usd: 0.001 })
  }
  throw new Error('no reference mode ' + s.reference)
}
function latestOf (s, t) {
  if (s.latest === 'none') return null
  const thin = s.latest !== 'deep'
  return {
    premium: 0.004, age_s: 300,
    liquidity: { thin, deepest_pool_usd: thin ? 5000 : 900000, thin_below_usd: 25000,
      pool_events_24h: s.latest === 'thin_with_events' ? [{ event: 'drained', at: new Date(t - 3600e3).toISOString(), before_usd: 50000, after_usd: 100, token_deepest: true }] : [] },
    market_quote: { source: 'robinhood', price_usd: 100.2, bid: 100.1, ask: 100.3, served_at: new Date(t - 3000).toISOString(), age_s: 3, halted: false },
  }
}

/** The site's own functions, as stocks-web hands them in, for one case. Deterministic: no random snapshot id. */
function siteData (s, now) {
  const chain = s.chain
  const snap = { at: 1 }
  const body = (a) => (a === T ? { listed: true, chain, address: T, issuer: chain === 'base' ? 'coinbase' : 'robinhood', symbol: 'TSLAc', impostor: null, passport: 'p' }
    : a === X ? { listed: false, chain, address: a, symbol: null, impostor: { kinds: ['registry_symbol'], imitates_symbol: 'TSLAc', listed_address: T } }
      : { listed: false, chain, address: a, symbol: null, impostor: null })
  const paused = s.issuer === 'paused' ? ['all'] : s.issuer === 'paused_unknown' ? null : []
  const minted = chain === 'base' ? s.issuer !== 'not_minted' : null
  return {
    snapshot: () => snap,
    find: (c, q) => ({ coverage_verdict: 'definite', lists_unread: [], match: q === 'TSLA' ? 'exact' : 'fuzzy', matches: q === 'TSLA' || q === 'TS' ? [{ chain: c, symbol: 'TSLAc', address: T, match_quality: q === 'TSLA' ? 'exact' : 'prefix' }] : [] }),
    verify: (c, a) => (s.issuer === 'registry_unavailable' ? { status: 'unavailable', body: { error: 'registry unavailable', registry_age_s: 9999 } } : { status: 'ok', body: body(a) }),
    listProof: () => ({ registry_hash: 'sha256:' + 'ab'.repeat(32) }),
    passport: async () => {
      const t = now()
      const m = usEquitySession(t)
      const notes = []
      if (s.reference === 'held') notes.push(m.session === 'regular' ? 'reference_held_market_open' : 'reference_held_market_closed')
      if (s.reference === 'halted') notes.push('trading_halted')
      return { status: 200, body: { issuer: { symbol: 'TSLAc', minted, paused }, reference: referenceOf(s, t), latest: latestOf(s, t), notes, market_now: { session: m.session, reason: m.reason, holiday: m.holiday, early_close: m.early_close } } }
    },
  }
}

function worldOptions (s, clock) {
  const cents = BigInt(Math.round(s.usd * 100))
  // $100 a token, 8 decimals: one cent buys 10,000 base units at the mid (slot0 2^96 is one base unit for one).
  const aeroOut = cents * 9960n // 0.4% under its pool's mid
  const kyOut = s.kyberswap === 'wide' ? cents * 10300n : cents * 9980n
  const sellBack = s.sell === 'low' ? cents * 100n : cents * 9940n // in the stable's base units: 99.4%, or 1%
  const o = { amountOut: (kyOut > aeroOut ? kyOut : aeroOut), sellOut: sellBack }
  const aq = { 1: REVERT, 10: aeroOut, 50: REVERT }
  if (s.sell === 'missing') o.sellTick = 99 // no pool routes the sell-back
  switch (s.aerodrome) {
    case 'ok': case 'n/a': o.quotes = aq; break
    case 'no_route': o.quotes = { 1: REVERT, 10: REVERT, 50: REVERT }; break
    case 'no_pool': o.quotes = aq; o.pools = {}; break
    case 'rpc_once': o.quotes = aq; o.rpcFault = failFirst(1, isAeroQuote); break
    case 'rpc_down': o.quotes = aq; o.rpcFault = failFirst(Infinity, isAeroQuote); break
    case 'short_reply': o.quotes = { 1: REVERT, 10: 'short', 50: REVERT }; break
    case 'thin': o.quotes = { 1: REVERT, 10: cents * 10n, 50: REVERT }; break
    case 'partial': o.quotes = aq; o.partial = { 10: true }; break
    case 'mid_unreadable': o.quotes = aq; o.slot0 = null; break
    case 'getpool_fail': o.quotes = aq; o.pools = { 1: POOL2, 10: 'fail', 50: POOL2 }; break
    case 'quoter_mismatch': o.quotes = aq; o.quoterFactory = OTHER; break
    case 'displaced_once': o.quotes = aq; o.displaced = 1; break
    default: throw new Error('no aerodrome mode ' + s.aerodrome)
  }
  if (s.rpc === 'blip_first') { const f = o.rpcFault, blip = failFirst(1, () => true); o.rpcFault = (m, p) => blip(m, p) || Boolean(f && f(m, p)) }
  const ok = (rs, route, out) => ({ status: 200, body: { code: 0, data: { routeSummary: { ...rs, amountOut: String(out), route }, routerAddress: KYBER_ROUTER } } })
  const hop = (pool, tokenIn, tokenOut, swapAmount, out, exchange = 'uniswap-v3') => ({ pool, tokenIn, tokenOut, exchange, swapAmount: String(swapAmount), amountOut: String(out) })
  const noRoute = { status: 400, body: { code: 4008, message: 'route not found' } }
  o.kyber = ({ tokenIn, tokenOut, amountIn, sell, rs }) => {
    if (s.kyberswap === 'busy_429') return { status: 429, body: { message: 'too many requests' } }
    if (s.kyberswap === 'down') return { status: 503, body: { message: 'down: no route to host' } }
    if (s.kyberswap === 'no_route') return noRoute
    if (sell) return s.sell === 'missing' ? noRoute : ok(rs, [[hop(s.kyberswap === 'ok_same_pool' ? POOL : ELSE, tokenIn, tokenOut, amountIn, sellBack)]], sellBack)
    if (s.kyberswap === 'quote_mismatch') return ok({ ...rs, tokenOut: OTHER }, [[hop(ELSE, tokenIn, OTHER, amountIn, kyOut)]], kyOut)
    if (s.kyberswap === 'v4') return ok(rs, [[hop(V4, tokenIn, tokenOut, amountIn, kyOut, 'uniswap-v4')]], kyOut)
    if (s.kyberswap === 'across_pools') {
      const a = BigInt(amountIn), half = a / 2n
      return ok(rs, [[hop(POOL, tokenIn, tokenOut, half, kyOut / 2n)], [hop(ELSE, tokenIn, tokenOut, a - half, kyOut - kyOut / 2n)]], kyOut)
    }
    return ok(rs, [[hop(s.kyberswap === 'ok_same_pool' ? POOL : ELSE, tokenIn, tokenOut, amountIn, kyOut)]], kyOut)
  }
  // An answer seconds later (within the deadline), or one past the whole answer's deadline.
  if (s.kyberswap === 'slow') o.onAggregator = () => { clock.t += 3000 }
  if (s.kyberswap === 'late') o.onAggregator = () => { clock.t += 25000 }
  switch (s.wallet) {
    case 'refused_by_token': o.refuses = new Set([W]); break
    case 'empty_revert': o.emptyRevert = true; break
    case 'header_gone_once': o.headerGone = 1; break
    case 'estimate_fails': o.estimateFails = true; break
    case 'below_min_out': o.amountOut = 1n; break
  }
  return o
}

const ZERO = { sender: '0', receiver: '0', executor: '0' }
const B20 = Object.freeze({
  open: { policies: ZERO },
  paused: { policies: ZERO, paused: true },
  kyber_router_refused: { policies: { ...ZERO, executor: '4' }, kinds: { 4: { type: 'block', members: [KYBER_ROUTER] } } },
  pool_refused: { policies: { ...ZERO, sender: '4' }, kinds: { 4: { type: 'block', members: [POOL] } } },
  wallet_refused: { policies: { ...ZERO, receiver: '5' }, kinds: { 5: { type: 'block', members: [W] } } },
  wallet_sender_refused: { policies: { ...ZERO, sender: '5' }, kinds: { 5: { type: 'block', members: [W] } } },
  stale: { policies: ZERO, later: 3600e3 },
  read_failed: { policies: ZERO },
})

/** One case, from scratch: its own clock, world, site and simulator. */
async function runCase (s) {
  const clock = { t: Date.parse(HOURS[s.hour]) }
  const now = () => clock.t
  const o = worldOptions(s, clock)
  const { rpcFault, ...opts } = o
  const data = siteData(s, now)
  let wd
  if (s.b20 !== 'none') {
    const b = B20[s.b20]
    const list = s.issuer === 'paused' ? ['all'] : []
    const chain = createB20Chain({ tokens: { [T]: { policies: b.policies, paused: Boolean(b.paused) } }, kinds: b.kinds || {} })
    wd = world('base', { b20: chain, blockTime: () => Math.floor(clock.t / 1000), ...opts })
    const reader = createB20Reader({ fetchImpl: wd.fetchImpl, env: {}, now, log: () => {} })
    await reader.refresh([{ address: T, symbol: 'TSLAc', paused: list }], { poolsOf: () => [POOL, POOL2] })
    data.transfers = s.b20 === 'read_failed'
      ? () => ({ block: transfersOf({ token: T, error: 'read_failed', read_at: clock.t, accounts: [] }, { now: clock.t }), reading: { error: 'read_failed' } })
      : (c, a) => ({ block: transfersOf(reader.get(a), { now: clock.t + (b.later || 0), listPaused: list }), reading: reader.get(a) })
  } else wd = world(s.chain, opts)
  // The faults start with the answer: the site's own B20 reading above is from before it.
  wd.requests.length = 0
  if (rpcFault) wd.rpcDown = rpcFault
  if (s.wallet === 'rich') {
    const C = { base: { bal: 9, allow: 10, router: D.router }, robinhood: { bal: 1, allow: 3, router: KYBER_ROUTER } }[s.chain]
    for (const router of [D.router, KYBER_ROUTER]) wd.set(allowanceKey(W, router, C.allow), 10n ** 30n)
    wd.set(mapKey(W, C.bal), 10n ** 30n); wd.native.set(W, 10n ** 18n)
  }
  const token = { ticker_exact: 'TSLA', ticker_fuzzy: 'TS', impostor: X, not_listed: OTHER }[s.issuer] || T
  const args = { chain: s.chain, token, usd: s.usd, ...(s.wallet !== 'none' ? { wallet: W } : {}), ...(s.slippage !== 'default' ? { slippage_bps: s.slippage } : {}), ...(s.maxPremium !== 'default' ? { max_premium: s.maxPremium } : {}) }
  const p = parseInput(args)
  if (p.error) return { threw: new Error('the soak built bad arguments: ' + p.error), args }
  // The deadline production runs (ANSWER_BUDGET_MS, then HARD_GRACE_MS): no budget is passed, so the soak holds what an
  // agent gets. A 3 s slow aggregator on every leg of a wallet's answer passes it; L.deadline says what that may cost.
  const sim = createSimulator({ data, fetchImpl: wd.fetchImpl, env: {}, now, log: () => {}, aggregatorPerS: s.kyberswap === 'busy_cap' ? 4 : null })
  try {
    const r = await sim.run(p.input, { client: 'soak' })
    return { r, outside: wd.requests.length, args }
  } catch (e) { return { threw: e, args } }
}

// ── The invariants ──────────────────────────────────────────────────────────────────────────────────────────────────
const L = Object.freeze({
  status: 'no answer throws, and every status is a 200 or a named 503 (busy on Robinhood Chain, the registry unavailable)',
  schema: 'every 200 answer validates against schemas/v2/simulate.schema.json',
  quotedFit: 'outcome=quoted only from a fit primary: its fit true, no unfit reason, its own impact and sell-back share within FIT_RULE',
  prefer: 'on Base KyberSwap is the primary only while Aerodrome\'s line is not fit',
  diverge: 'no fit line sits beside a quoted answer more than max_divergence above its quote',
  unfitNumbers: 'never a number from an unfit line: an answer that is not quoted carries no price, premium, impact, sell-back or would_succeed',
  sellSource: 'a quoted answer\'s sell-back is read from its own primary',
  impact: 'premium.price_impact is non-null only on a basis in PRICE_IMPACT_BASES, and is the primary\'s own',
  refused: 'a refused answer has no quote, no sell-back and no dry run, and cost no outside call',
  busy: 'Robinhood Chain: a buy quote refused for the cap is a 503 busy, never a 200 that carries it',
  words: 'no lead carries a banned word or the wallet',
  retried: 'one failed read is retried, never the answer: one Aerodrome RPC failure or displaced block, one missing header; an aggregator 3 s slow never times out the quote or the sell-back',
  deadline: 'at the production deadline an aggregator 3 s slow on every call is still answered: never a 503, never a half verdict; only the wallet\'s dry run may be cut, as unknown / timed_out',
  det: 'the same seed gives the same answer, from scratch',
})
const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))

/** Where an answer says `timed_out`, as dotted paths (".simulation.reason", ".legs.2.error"). */
function timedOutAt (o, at = '', out = []) {
  if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (v === 'timed_out') out.push(at + '.' + k); else timedOutAt(v, at + '.' + k, out) }
  return out
}
/** Answers whose dry run the deadline cut: the soak must reach the deadline to hold anything about it. */
let dryRunsCut = 0

/** The invariants one answer breaks: [label, detail]. */
function violations (s, res) {
  const out = []
  const bad = (k, detail) => out.push([k, detail])
  if (res.threw) { bad('status', String(res.threw && res.threw.stack || res.threw).slice(0, 300)); return out }
  const { r } = res
  if (r.status !== 200) {
    const named = r.status === 503 && ((r.busy === true && s.chain === 'robinhood') || s.issuer === 'registry_unavailable')
    if (!named) bad('status', `status ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`)
    if (s.kyberswap === 'slow' && s.issuer !== 'registry_unavailable') bad('deadline', `status ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`)
    return out
  }
  const b = r.body
  if (!valid(b)) bad('schema', JSON.stringify(valid.errors).slice(0, 300))
  if (!OUTCOMES.includes(b.outcome)) { bad('schema', 'outcome ' + b.outcome); return out }
  const q = b.quote, pr = b.premium, sb = b.sell_back, sim = b.simulation
  if (b.outcome === 'refused') {
    if (q !== null || sb !== null || pr !== null || sim || res.outside !== 0) bad('refused', `quote ${JSON.stringify(q)}, outside calls ${res.outside}`)
  } else if (b.outcome === 'quoted') {
    if (q.result !== 'ok' || q.tokens_out_base_units == null) bad('quotedFit', 'quoted without an ok quote: ' + JSON.stringify(q).slice(0, 200))
    if (s.chain === 'base') {
      const rule = q.fit_rule || FIT_RULE
      if (q.fit !== true || (q.unfit || []).length) bad('quotedFit', `fit ${q.fit}, unfit ${JSON.stringify(q.unfit)}`)
      if (q.pool_price_impact != null && q.pool_price_impact > rule.max_pool_impact + 1e-9) bad('quotedFit', `impact ${q.pool_price_impact} over ${rule.max_pool_impact}`)
      if (q.sell_back_share != null && q.sell_back_share < rule.min_sell_back_share - 1e-9) bad('quotedFit', `sell-back share ${q.sell_back_share} under ${rule.min_sell_back_share}`)
      if (q.source === 'kyberswap' && b.venues.aerodrome && b.venues.aerodrome.fit === true) bad('prefer', 'KyberSwap primary beside a fit Aerodrome line')
      const bps = BigInt(Math.round(rule.max_divergence * 10_000))
      for (const src of ['aerodrome', 'kyberswap']) {
        const l = b.venues[src]
        if (l && l.fit === true && l.tokens_out_base_units != null && BigInt(q.tokens_out_base_units) * 10_000n < BigInt(l.tokens_out_base_units) * (10_000n - bps)) bad('diverge', `${src} ${l.tokens_out_base_units} beside ${q.source} ${q.tokens_out_base_units}`)
      }
    } else if (q.source !== 'kyberswap') bad('quotedFit', 'Robinhood Chain quoted from ' + q.source)
    if (!near(q.effective_price_usd, b.amount_in.usd / q.tokens_out)) bad('quotedFit', `effective price ${q.effective_price_usd} is not $${b.amount_in.usd} over ${q.tokens_out}`)
    // The best exit (09.12): the sell-back sells the primary's tokens, through whichever venue returns the most of those
    // asked; never another line's tokens, never a lesser exit taken over a greater one.
    const of = Object.hasOwn(sb, 'tokens_of') ? sb.tokens_of : sb.source
    if (sb.source == null || of !== q.source) bad('sellSource', `sell-back of ${of}'s tokens via ${sb.source}, quote from ${q.source}`)
    const oks = (sb.exits || []).filter((x) => x.result === 'ok' && typeof x.usd_back === 'number')
    if (sb.result === 'ok' && oks.some((x) => x.usd_back > sb.usd_back)) bad('sellSource', `sell-back ${sb.usd_back} via ${sb.source}, a greater exit read: ${oks.map((x) => x.source + ' ' + x.usd_back).join(', ')}`)
  } else {
    const leaked = [q.tokens_out, q.tokens_out_base_units, q.effective_price_usd, q.min_received, pr.effective_premium, pr.price_impact, b.premium_check.within, sb.usd_back, sb.round_trip_cost].some((x) => x != null)
    if (q.result === 'ok' || leaked || (sim && sim.result === 'would_succeed')) bad('unfitNumbers', `checked, yet quote ${q.result} ${q.tokens_out}, premium ${pr.effective_premium}, impact ${pr.price_impact}, back ${sb.usd_back}, sim ${sim && sim.result}`)
  }
  if (pr) {
    const basis = pr.price_impact_basis
    if ((pr.price_impact != null) !== (basis != null) || (basis != null && !PRICE_IMPACT_BASES.includes(basis))) bad('impact', `price_impact ${pr.price_impact} on basis ${basis}`)
    if (pr.price_impact != null && (pr.price_impact !== q.pool_price_impact || basis !== q.impact_basis)) bad('impact', `price_impact ${pr.price_impact} (${basis}) is not the quote's ${q.pool_price_impact} (${q.impact_basis})`)
  }
  // A fault that fires once is absorbed by the retry. Checked where nothing else in the case fails at the same time (an
  // aggregator past the answer's deadline rightly stops every later read, the retry included).
  if (s.rpc === 'steady' && s.kyberswap !== 'late' && b.outcome !== 'refused' && q) {
    const aero = q.source === 'aerodrome' ? q : b.venues && b.venues.aerodrome
    if (['rpc_once', 'displaced_once'].includes(s.aerodrome) && aero && aero.reason === 'rpc_unavailable') bad('retried', `Aerodrome ${s.aerodrome} answered rpc_unavailable`)
    if (s.wallet === 'header_gone_once' && sim && sim.reason === 'block_unavailable') bad('retried', 'one missing header answered block_unavailable')
    if (s.kyberswap === 'slow' && [q, sb].some((x) => x && JSON.stringify(x).includes('"timed_out"'))) bad('retried', 'an aggregator 3 s slow timed out the quote or the sell-back')
  }
  if (s.kyberswap === 'slow') {
    const cut = timedOutAt(b)
    const onlyDryRun = cut.every((at) => at === '.simulation.reason' || /^\.legs\.\d+\.error$/.test(at))
    if (!onlyDryRun) bad('deadline', 'timed out at ' + cut.join(', '))
    if (cut.length && (!sim || sim.result !== 'unknown')) bad('deadline', `a dry run cut by the deadline answered ${sim && sim.result}`)
    if (cut.length) dryRunsCut++
  }
  if (s.chain === 'robinhood' && q && q.reason === 'aggregator_busy') bad('busy', 'a 200 whose quote is aggregator_busy')
  const lead = String(b.summary || '')
  if (BANNED_WORDS.test(withoutAllowed(lead)) || lead.toLowerCase().includes(W.slice(2))) bad('words', lead.slice(0, 200))
  return out
}

// ── The run ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const t0 = Date.now()
const broken = Object.fromEntries(Object.keys(L).map((k) => [k, { n: 0, first: null }]))
const seen = Object.fromEntries(Object.keys(DIMS).map((k) => [k, new Set()]))
const outcomes = new Map(), reasons = new Map()
const bump = (m, k) => m.set(k, (m.get(k) || 0) + 1)
const fingerprint = (res) => (res.threw ? 'threw ' + res.threw.message : JSON.stringify({ status: res.r.status, body: res.r.body }))
let detRuns = 0

for (let i = 0; i < CASES; i++) {
  const s = scenario(SEED0 + i)
  for (const k of Object.keys(DIMS)) seen[k].add(String(s[k]))
  const res = await runCase(s)
  for (const [k, detail] of violations(s, res)) { const e = broken[k]; e.n++; if (!e.first) e.first = { seed: s.seed, s, detail } }
  if (!res.threw) {
    bump(outcomes, res.r.status === 200 ? res.r.body.outcome : String(res.r.status))
    if (res.r.status === 503 && res.r.busy === true && s.chain === 'robinhood') bump(outcomes, '503 busy')
    if (res.r.status === 200 && res.r.body.quote) bump(reasons, `${s.chain} quote ${res.r.body.quote.result}${res.r.body.quote.reason ? ' ' + res.r.body.quote.reason : ''}`)
  }
  if (i % DET_EVERY === 0) {
    detRuns++
    const again = await runCase(scenario(SEED0 + i))
    if (fingerprint(again) !== fingerprint(res)) { const e = broken.det; e.n++; if (!e.first) e.first = { seed: s.seed, s, detail: 'two runs of one seed differ' } }
  }
}

let failed = 0
const say = (ok, label, detail) => { if (ok) console.log('  ok   ' + label); else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
console.log(`simulate_buy soak: ${CASES} seeded cases from seed ${SEED0}, ${detRuns} of them run twice`)
for (const [k, label] of Object.entries(L)) {
  const e = broken[k]
  say(e.n === 0, label, e.n ? `${e.n} answers, first seed ${e.first.seed} (${JSON.stringify(e.first.s)}): ${e.first.detail}` : '')
}
// A generator that stopped drawing a mode, or never reached an outcome, proves nothing about it: held here.
if (CASES >= 1000) {
  const missing = Object.entries(DIMS).flatMap(([k, xs]) => [...new Set(xs.map(String))].filter((x) => !seen[k].has(x) && !(k === 'aerodrome' && x === 'n/a')).map((x) => `${k}=${x}`))
  say(missing.length === 0, 'every mode of every dimension was drawn', missing.join(', '))
  const want = ['quoted', 'checked', 'refused', '503', '503 busy']
  say(want.every((o) => outcomes.get(o) > 0), 'every outcome came out: quoted, checked, refused, a 503, and a 503 busy on Robinhood Chain', JSON.stringify([...outcomes]))
  const mustSee = ['base quote unknown no_fit_quote', 'base quote unknown rpc_unavailable', 'base quote ok', 'robinhood quote ok', 'base quote unknown decimals_unavailable', 'base quote unknown venue_not_allowed_by_issuer']
  const notSeen = mustSee.filter((k) => !reasons.get(k))
  say(notSeen.length === 0, 'the faults that matter were reached: no_fit_quote, rpc_unavailable, decimals_unavailable, a refused venue', notSeen.join(', '))
  say(dryRunsCut > 0, 'the production deadline was reached: an aggregator 3 s slow cut a wallet\'s dry run', String(dryRunsCut))
}
console.log('  outcomes: ' + [...outcomes].sort().map(([k, v]) => `${k} ${v}`).join(', '))
console.log('  quotes:   ' + [...reasons].sort().map(([k, v]) => `${k} ${v}`).join('; '))
console.log(`\n${Object.keys(L).length + (CASES >= 1000 ? 4 : 0) - failed} passed, ${failed} failed (${((Date.now() - t0) / 1000).toFixed(1)} s)`)
process.exit(failed ? 1 : 0)
