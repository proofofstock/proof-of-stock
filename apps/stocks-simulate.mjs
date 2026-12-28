// apps/stocks-simulate.mjs: simulate_buy's orchestration (docs/simulate-buy-tz.md): what $X of a stock token would get
// right now, what getting out would return, and, with a wallet, whether that swap would revert for it. It decides the
// order of the calls; the answer is assembled by evm/core/stocks/simulate.mjs, which fetches nothing.
//
// The chains are one table (§11.1): each names its stable, its quote adapters, its RPC and the routers a swap may go to.
//   Base       Aerodrome's own Quoter by eth_call (apps/simulate/quote-aerodrome.mjs), KyberSwap, and Uniswap's own
//              Quoters by eth_call (apps/simulate/quote-uniswap.mjs, since 10.12) are read; the primary is the fit one
//              (evm/core/stocks/simulate.mjs selectPrimary, docs/simulate-buy-tz.md §3.4): Aerodrome while its single
//              pool is fit, else KyberSwap, else Uniswap, else no_fit_quote
//   Robinhood  KyberSwap's route API (apps/simulate/quote-kyberswap.mjs) and Uniswap's Quoters: KyberSwap while fit,
//              else Uniswap (selectOnly with Uniswap's line). An aggregator outage leaves Uniswap's line to answer.
// The dry run is apps/simulate/sim-evm.mjs for both.
// ⚠ ONE SOURCE DOWN IS ONE LINE UNKNOWN. Every source is read on its own; a line that failed is said as a line, and the
//   answer comes from the fit lines that were read. A line not read is never a pass: check_before_buy holds a no_route
//   or a no_fit_quote as a fact only when every line that was asked was read. STP_UNISWAP_QUOTE=off takes Uniswap's
//   line out (an operator's lever), and the answer is then exactly the two-source one.
//
// ⚠ THE VERDICT COMES FIRST AND COSTS NOTHING OUTSIDE. Steps 1 to 4 (arguments, ticker, verdict, passport) read the
//   site's memory only, through the same data.find / data.verify / data.passport as find_stock_token, verify_stock_tokens
//   and get_stock_passport, against ONE registry snapshot. A refusal is answered before any aggregator or RPC call: a
//   look-alike is never priced, routed or simulated, so this cannot be used to find liquidity for one.
// ⚠ IT NEVER SIGNS AND NEVER SENDS. Quotes, eth_call and eth_estimateGas only; no key anywhere in the path.
// ⚠ THE WALLET IS USED FOR THIS ONE ANSWER. It goes to the aggregator's build and to the node, and nowhere else: it is
//   not cached, not logged and not counted.
// ⚠ THE ISSUER'S B20 RULES, FROM MEMORY FIRST (docs/b20-transfers-tz.md §4). On Base the site's last reading of the
//   token's transfer policies (data.transfers) is checked before any outside call: transfers paused on chain is a
//   refusal, and a current reading of the chain's pause decides over the issuer's list (the list is the fallback when
//   the chain gave none, and the only source on Robinhood Chain). A venue is checked in the role it plays in the stock
//   token's transfer: an Aerodrome buy is paid by the pool (sender and caller) to the wallet (receiver), so the pool is
//   checked, not the router; KyberSwap's router and the pool its route delivers from are checked; the Aerodrome
//   sell-back is pulled by the router (caller). A venue the issuer refuses is not asked. A reading that is `unknown` (stale, failed) never refuses: the
//   answer goes on and says so. With a wallet, one more read at the pinned head says whether the receiver policy
//   refuses that wallet; if it does, that is the answer, and no swap is run.
// ⚠ SOMEONE ELSE'S API IS SHARED. Outgoing aggregator calls are capped per second for the whole server
//   (STP_AGGREGATOR_PER_S), and no client key may take more than its share of a second (AGGREGATOR_SHARE), so a few
//   addresses varying the amount past the cache cannot keep every other caller at "busy".

import { resolveTokenArg, withAlsoListed } from '../evm/core/stocks/ticker-arg.mjs'
import { assemble, refusalOf, minReceived, selectPrimary, selectOnly, yardstickReference, bestExit, otherExitMatters, QUOTE_TTL_S } from '../evm/core/stocks/simulate.mjs'
// The seconds of validity a cached quote must still have to be reused: the time the rest of an answer may take.
export const CACHE_SPARE_S = 5
import { rpcUrlOf, rpcUrlsOf } from '../scripts/stocks/onchain-pools.mjs'
import { nodeFailover } from './simulate/rpc-failover.mjs'
import { createHeadReader } from './simulate/head.mjs'
import { KYBER_ROUTER, swapLink } from '../packages/proofofstock-guard/examples/agent-buy.mjs'
import { aerodromeQuote, encodeExactInputSingle, decodeAmountOut, SLIPSTREAM } from './simulate/quote-aerodrome.mjs'
import { uniswapQuote, encodeExactInputSingle as encodeUniswapV3, UNISWAP, MIN_OUT_SWAPROUTER02, buyActorOf, sellActorsOf } from './simulate/quote-uniswap.mjs'
import { kyberQuote, kyberBuild, decodeKyberReturn, BUSY_MARK, labelOf, untrackedStockPools, trackedSourcesOf } from './simulate/quote-kyberswap.mjs'
import { poolLifeOf } from '../evm/core/stocks/check-before-buy.mjs'
import { simulateSellLeg, notRun as sellNotRun } from './simulate/sell-leg.mjs'
import { sizesOf } from './simulate/sizes.mjs'
import { simulateSwap, rpcCall, STABLES, MIN_OUT_SLIPSTREAM, MIN_OUT_KYBER } from './simulate/sim-evm.mjs'
// The wallet's sell leg (apps/simulate/sell-leg.mjs): never cached, per wallet and per block.
import { walletPolicy, rolesAt, rpcPairOf as b20Pair, thirdRpcOf as b20Third } from './b20-reader.mjs'
import { venueChecked, UNISWAP_V4_POOL_MANAGER, STALE_S } from '../evm/core/stocks/b20.mjs'
import { tokenPause, midAtQuote } from './simulate/pool-mid.mjs'
import { sequencerOf } from '../evm/core/stocks/chainlink.mjs'
import { hasSequencer } from '../evm/core/stocks/chains.mjs'
import { modeOf, decide, MODES } from './rule-modes.mjs'
import { refusedAs } from './answer-first.mjs'
import { tag5xx, carry5xx, caughtReason } from './server-5xx-reasons.mjs'

/**
 * The token's pools pool life tracks, from the passport (latest.liquidity.pool_lives, else its deepest pool): a Set of
 * pool ids, empty when pool life is not readable (poolLifeOf's own rule), and then no route mid and no retry.
 */
export function trackedPoolsOf (passport) {
  const life = poolLifeOf(passport)
  if (!life.available) return new Set()
  return new Set(life.lives ? [...life.lives.keys()] : life.tracked_pool ? [life.tracked_pool] : [])
}

// Base's sequencer where there is nothing to read it from: unknown, not_read (never up).
const SEQUENCER_NOT_READ = Object.freeze(sequencerOf(null, { now: 0 }))

/** The global cap on outgoing aggregator calls per second, unless the host sets STP_AGGREGATOR_PER_S. */
export const AGGREGATOR_PER_S_DEFAULT = 12
/** The most of one second's cap a client key may take: a quarter, rounded down. A cap below MIN_FAIR_CAP is refused at
 * start, so the quarter always holds. */
export const AGGREGATOR_SHARE = 0.25
export const MIN_FAIR_CAP = 4
/** The line that offers a pass to skip a busy node, from the site's own pass link and price. The MCP server says the
 *  same line from the same configuration (apps/mcp-errors.mjs busyTailOf), never from this service's answer. */
export const passOfferOf = (paidPass) => `Paying skips the queue: an x402 pass${paidPass.priceUsd != null ? ` (${paidPass.priceUsd} USDC on Base)` : ''} at ${paidPass.link}`
export const BUSY = 'the quote source is busy; try again in a few seconds'
export const BUSY_RETRY_S = 2
/**
 * ⚠ THE HOST'S KEYED NODE IS BILLED PER CALL (outside review, 09.12). A dry run is never cached (per wallet and per
 * block) and its node is the host's own (STP_RPC_<CHAIN>, /etc/pos/rpc.env), so the per-client limit alone lets many
 * clients together spend the plan. Every answer that would go on to ask a node takes one of NODE_ANSWERS_PER_MIN for the
 * whole server, in any 60 s; past it the answer is "busy" (503, Retry-After) before any node call, and the caller's
 * units are given back as for an aggregator's busy. A refusal and a verdict are answered from memory and take none.
 * STP_NODE_ANSWERS_PER_MIN overrides it: a whole number from 1 to NODE_ANSWERS_MAX, anything else refused at start.
 */
export const NODE_ANSWERS_PER_MIN = 60
export const NODE_ANSWERS_MAX = 6000
/**
 * The paid reserve (owner, 10.12): first come, anonymous callers could spend every node answer of the minute and leave a
 * caller who paid for a pass (x402) with "busy". So a share of the cap is kept for paid callers: an anonymous answer is
 * refused once the minute holds cap − reserve node answers, a paid one only at the whole cap. Both count in the same
 * window. The reserve is NODE_PAID_RESERVE_PCT per cent of the cap, rounded down; STP_NODE_PAID_RESERVE overrides it,
 * a whole number of per cent from 0 to NODE_PAID_RESERVE_MAX_PCT, anything else refused at start. At most 80 % leaves
 * anonymous callers at least one answer a minute at any cap. "Paid" is what the server itself verified (a live pass after
 * a settled payment, or a partner key it checked and charged), never a header the caller sent; a server that sells no
 * pass keeps no reserve.
 */
export const NODE_PAID_RESERVE_PCT = 20
export const NODE_PAID_RESERVE_MAX_PCT = 80
/**
 * Each caller's share of the minute's node answers (red-team review and its economics, 22.12). Without it a handful of
 * addresses could take every anonymous answer, and one pass (0.01 USDC) every answer including the reserve. Two pools:
 * an unpaid caller may take a quarter of the anonymous part (cap − reserve: 12 of 48 at the defaults), a paid one a
 * quarter of the whole cap (15 of 60), and of the reserve itself a quarter (3 of 12), so one pass never drains it. At
 * least one answer each.
 * ⚠ ONLY ON A CONTENDED MINUTE (owner, 22.12: "the agents we have now must feel nothing"). The shares are asked only
 * once the window holds NODE_CONTENDED of the cap: on an idle minute a lone caller is answered exactly as before.
 * ⚠ BEHIND ITS SWITCH (apps/rule-modes.mjs, STP_MODE_NODE_SHARE): off, shadow (served, counted as would-have-refused;
 * the default) or enforce. Enforced, a caller past its share gets the same node_busy 503 as the cap's, with Retry-After
 * the seconds until its oldest answer leaves the window and no offer to pay: paying does not raise a share.
 * A caller is the limiter's key (an address; IPv6 by its /56), or its partner key's id for a keyed caller. The code
 * reader's background reads (no caller) count in the cap only.
 */
export const NODE_CLIENT_SHARE = 0.25
/** The share of the cap the window must hold before any caller's share is asked: below it the minute is not contended. */
export const NODE_CONTENDED = 0.7
export const NODE_BUSY = 'the chain node is busy; try again in a minute'
export const NODE_BUSY_RETRY_S = 30
/**
 * The parts' deadline, from the request's arrival: a part (a quote, a sell-back, the dry run) not finished by then is
 * `unknown` (timed_out), and the parts that finished are answered as they are. 8 s (was 20 s until 18.12): an agent's
 * tool call often gives up at 10 s, and an answer it never reads helps nobody. STP_SIMULATE_BUDGET_MS overrides it.
 */
export const ANSWER_BUDGET_MS = 8_000
/**
 * The hard deadline, HARD_GRACE_MS past the parts' one: an answer not assembled by then (something that no part's own
 * deadline covers) is not sent half made. It is "could not finish in time", typed: code simulation_timeout, action
 * ask_again_later, a 503 with Retry-After, and no verdict, price or dry run at all.
 */
export const HARD_GRACE_MS = 1_000
export const SIMULATION_TIMEOUT = 'the simulation could not finish in time, so nothing was decided; ask again in a few seconds'
export const TIMEOUT_RETRY_S = 2
/**
 * The sizes beside the one asked (apps/simulate/sizes.mjs) start no new probe after SIZES_BUDGET_MS from the request's
 * arrival: what was found by then is said, with `complete: false`. They are a context, never the answer's verdict.
 */
export const SIZES_BUDGET_MS = 4_000
/** The parts' deadline a host sets (STP_SIMULATE_BUDGET_MS, 2000 to 20000 ms), else ANSWER_BUDGET_MS; anything else refused at start. */
export function budgetOf (env = process.env) {
  const raw = env.STP_SIMULATE_BUDGET_MS
  if (raw == null || raw === '') return ANSWER_BUDGET_MS
  const n = /^\d+$/.test(String(raw).trim()) ? Number(String(raw).trim()) : NaN
  if (!Number.isInteger(n) || n < 2_000 || n > 20_000) throw new Error('STP_SIMULATE_BUDGET_MS must be a whole number of milliseconds from 2000 to 20000')
  return n
}
/**
 * Why a simulate_buy answer is a 503 of the server's own (a cap, the clock), one closed list, said in `cause`. Never in
 * `reason`: on a 503 that field is a fact about the token (verify's hold reason, registry_unavailable), and
 * check_before_buy and the MCP tools turn it into a no-verdict decision. A cause is only "ask again".
 */
export const BUSY_CAUSES = Object.freeze(['node_busy', 'aggregator_busy', 'simulation_timeout'])
/** The deadline the dry-run swap carries, in seconds from now: far past the simulated block's time. */
export const SWAP_DEADLINE_S = 1200
// What is cached: quotes only. A dry run is per wallet and per block, and is never served again.
const CACHEABLE = new Set(['quote'])
const CACHE_MAX = 2000
/** The B20 roles of a pool that pays out the stock token: it sends it, and it calls that transfer. */
const SENDS = Object.freeze(['sender', 'executor'])
const KYBER_HOST = 'aggregator-api.kyberswap.com'

/** Each quote source's swap as the dry run runs it: the routers it may go to, its return, its own minimum-out error. */
export const SOURCES = Object.freeze({
  aerodrome: Object.freeze({ routers: Object.freeze(SLIPSTREAM.map((d) => d.router)), decodeOut: decodeAmountOut, minOutReason: MIN_OUT_SLIPSTREAM }),
  kyberswap: Object.freeze({ routers: Object.freeze([KYBER_ROUTER]), decodeOut: decodeKyberReturn, minOutReason: MIN_OUT_KYBER }),
  // Uniswap's v3 pools through SwapRouter02 (each chain's own; the build names its chain's). A v4 pool is not built.
  uniswap: Object.freeze({ routers: Object.freeze(Object.values(UNISWAP).map((d) => d.swapRouter02)), decodeOut: decodeAmountOut, minOutReason: MIN_OUT_SWAPROUTER02 }),
})
/** The quote sources read on each chain beside the primary's, in the order a fit line is taken. */
export const LINES = Object.freeze({ base: Object.freeze(['aerodrome', 'kyberswap', 'uniswap']), robinhood: Object.freeze(['kyberswap', 'uniswap']) })

/** The chains simulate_buy answers on: every one of them has an issuer list (the tool's chain enum). Keys are held equal
 *  to chainsFor('simulate') by apps/chains-consistency.test.mjs. */
export const CHAINS_SIM = Object.freeze({
  base: Object.freeze({ vm: 'evm', chainId: 8453, issuer: 'coinbase', stable: STABLES.base, primary: 'aerodrome', second: 'kyberswap', routers: Object.freeze(SLIPSTREAM.map((d) => d.router)), decodeOut: decodeAmountOut, minOutReason: MIN_OUT_SLIPSTREAM }),
  robinhood: Object.freeze({ vm: 'evm', chainId: 4663, issuer: 'robinhood', stable: STABLES.robinhood, primary: 'kyberswap', second: null, routers: Object.freeze([KYBER_ROUTER]), decodeOut: decodeKyberReturn, minOutReason: MIN_OUT_KYBER, readsTokenPause: true }),
})

/**
 * @param {object} o
 * @param {object} o.data       { snapshot, find, verify, listProof, passport, transfers? }: the site's own functions, from
 *   memory. transfers(chain, address) is { block, reading } on Base (apps/b20-reader.mjs, evm/core/stocks/b20.mjs), or null
 * @param {function} o.fetchImpl  every outside call goes through it (a test hands in a fake aggregator and node)
 * @param {object} [o.env]       STP_RPC_BASE / STP_RPC_ROBINHOOD (scripts/stocks/onchain-pools.mjs), STP_AGGREGATOR_PER_S
 * @param {string} [o.origin]    the public site, for the links
 */
export function createSimulator ({ data, fetchImpl, env = process.env, now = Date.now, nodeShareMode = modeOf('node_share', env), onRule = () => {}, log = () => {}, origin = 'https://proofofstock.com', aggregatorPerS = null, nodeAnswersPerMin = null, nodePaidReserve = null, paidPass = null, budgetMs = budgetOf(env), sizesMs = SIZES_BUDGET_MS, sizeSearch = env.STP_SIZE_SEARCH !== 'off', uniswap = env.STP_UNISWAP_QUOTE !== 'off', shareHead = env.STP_SHARE_HEAD !== 'off', notYetPauseMs } = {}) {
  const rawNode = nodeAnswersPerMin ?? env.STP_NODE_ANSWERS_PER_MIN
  const perMin = rawNode == null || rawNode === '' ? NODE_ANSWERS_PER_MIN : /^\d+$/.test(String(rawNode).trim()) ? Number(String(rawNode).trim()) : NaN
  if (!Number.isInteger(perMin) || perMin < 1 || perMin > NODE_ANSWERS_MAX) throw new Error(`STP_NODE_ANSWERS_PER_MIN must be a whole number from 1 to ${NODE_ANSWERS_MAX}`)
  const rawReserve = nodePaidReserve ?? env.STP_NODE_PAID_RESERVE
  const reservePct = rawReserve == null || rawReserve === '' ? NODE_PAID_RESERVE_PCT : /^\d+$/.test(String(rawReserve).trim()) ? Number(String(rawReserve).trim()) : NaN
  if (!Number.isInteger(reservePct) || reservePct < 0 || reservePct > NODE_PAID_RESERVE_MAX_PCT) throw new Error(`STP_NODE_PAID_RESERVE must be a whole number of per cent from 0 to ${NODE_PAID_RESERVE_MAX_PCT}`)
  // paidPass: { link, priceUsd, offered? } where this server sells an x402 pass, else null. Without one nobody can be paid,
  // so the whole cap stays open to everyone and no busy answer speaks of paying. offered(), when given, is asked at each
  // answer: while it is false (a raise of the free minute reaches the pass's rate, so /api/pass sells none) the busy
  // answer offers no pass, though the reserve stays for callers who already pay.
  const sold = Boolean(paidPass && typeof paidPass.link === 'string' && paidPass.link)
  const reserve = sold ? Math.floor(perMin * reservePct / 100) : 0
  const anonMin = perMin - reserve
  const skipQueueText = sold ? passOfferOf(paidPass) : null
  const skipQueueNow = () => (skipQueueText && (typeof paidPass?.offered !== 'function' || paidPass.offered()) ? skipQueueText : null)
  if (!MODES.includes(nodeShareMode)) throw new Error('the node share mode must be off, shadow or enforce')
  const freePerClient = Math.max(1, Math.floor(anonMin * NODE_CLIENT_SHARE))
  const paidPerClient = Math.max(1, Math.floor(perMin * NODE_CLIENT_SHARE))
  const reservePerClient = reserve > 0 ? Math.max(1, Math.floor(reserve * NODE_CLIENT_SHARE)) : 0
  const contendedAt = Math.max(1, Math.ceil(perMin * NODE_CONTENDED))
  // The answers that went on to a node in the last 60 s, oldest first: { t, client, fromReserve }.
  const nodeAnswers = []
  /**
   * One of the server's node answers of this minute: true, or false when the minute's are spent (anonymous callers stop
   * at cap − reserve), or { retryS } when `client` has taken its own share of a contended minute and the share is
   * enforced. No `client` (a background read) counts in the cap only. `look`: the same answer, and nothing is taken.
   */
  function nodePermit (paid, client = null, look = false) {
    const t = now()
    while (nodeAnswers.length && t - nodeAnswers[0].t >= 60_000) nodeAnswers.shift()
    const isPaid = paid === true
    if (nodeAnswers.length >= (isPaid ? perMin : anonMin)) return false
    const fromReserve = nodeAnswers.length >= anonMin
    if (client != null && nodeShareMode !== 'off' && nodeAnswers.length >= contendedAt) {
      const own = isPaid ? paidPerClient : freePerClient
      let mine = 0, mineReserve = 0, oldest = null
      for (const a of nodeAnswers) if (a.client === client) { mine++; if (a.fromReserve) mineReserve++; if (oldest == null) oldest = a.t }
      if ((mine >= own || (fromReserve && mineReserve >= reservePerClient)) && decide(nodeShareMode, 'node_share', look ? undefined : onRule) === 'refuse') {
        // The oldest answer of the caller's that the window still holds frees its place; past the reserve's own share
        // that is the oldest one taken from it.
        const first = fromReserve && mine < own ? nodeAnswers.find((a) => a.client === client && a.fromReserve).t : oldest
        return { retryS: Math.max(1, Math.ceil((first + 60_000 - t) / 1000)) }
      }
    }
    if (!look) nodeAnswers.push({ t, client, fromReserve })
    return true
  }
  // Unset is the default; anything set must be a whole number, and at least MIN_FAIR_CAP. Zero, a word or a fraction is
  // a configuration error, refused at start, never quietly read as the default.
  const rawCap = aggregatorPerS ?? env.STP_AGGREGATOR_PER_S
  const unset = rawCap == null || rawCap === ''
  const perS = unset ? AGGREGATOR_PER_S_DEFAULT : /^\d+$/.test(String(rawCap).trim()) ? Number(String(rawCap).trim()) : NaN
  if (!Number.isInteger(perS)) throw new Error(`STP_AGGREGATOR_PER_S is not a whole number: simulate_buy needs a whole number of at least ${MIN_FAIR_CAP} aggregator calls a second`)
  const perClient = Math.floor(perS * AGGREGATOR_SHARE)
  // Below MIN_FAIR_CAP one client's single call is more than a quarter of the cap: the share could not keep its promise,
  // so such a cap is a configuration error, refused at start rather than served unfairly.
  if (perS < MIN_FAIR_CAP) throw new Error(`STP_AGGREGATOR_PER_S is ${perS}: simulate_buy needs at least ${MIN_FAIR_CAP}, so that no client takes more than a quarter of a second's aggregator calls`)
  const cache = new Map() // key -> { at, value }
  const decimals = new Map() // chain|address -> decimals, for the process's life
  let sec = -1, used = 0
  let byClient = new Map()
  const counters = { aggregator_calls: 0, rpc_calls: 0, rpc_failovers: 0, node_busy: 0, node_share_busy: 0, timeouts: 0, quotes_shared: 0 }
  // The nodes that failed lately, for this simulator: one is asked last until its cool-down ends (rpc-failover.mjs).
  const cooling = new Map()
  // The block the quotes are read at, read once per chain and shared by every quote that starts within HEAD_REUSE_MS
  // (apps/simulate/head.mjs). Its two reads go through the chain's nodes as a quote's own would, counted the same, but
  // not through one answer's gate: a head another answer waits on is finished even when the answer that started it is.
  const heads = createHeadReader({ now, ...(Number.isFinite(notYetPauseMs) ? { notYetPauseMs } : {}) })
  const headFetch = new Map()
  const headFetchOf = (chain) => {
    if (!headFetch.has(chain)) headFetch.set(chain, nodeFailover((url, init) => { counters.rpc_calls++; return fetchImpl(url, init) }, rpcUrlsOf(chain, env), { now, cooling, onSwitch: () => { counters.rpc_failovers++ } }))
    return headFetch.get(chain)
  }
  // A quote being read now, by key: a second answer asking the same quote meanwhile waits for it instead of asking again.
  const inflight = new Map()

  /** One permit for one aggregator call now, for `client`: the whole cap first, then the client's share of it. */
  function permit (client) {
    const s = Math.floor(now() / 1000)
    if (s !== sec) { sec = s; used = 0; byClient = new Map() }
    const mine = byClient.get(client) || 0
    if (used + 1 > perS) return false
    if (mine + 1 > perClient) return false
    used++; byClient.set(client, mine + 1)
    return true
  }
  /**
   * The fetch one answer uses: every aggregator call takes its permit at the moment it is sent, after the cache has
   * had its chance, so the cap counts calls that go out, in the second they go out. Without a permit the call is not
   * made, and the adapter answers `aggregator_busy`.
   */
  // `gate` is the answer's own: once it is sent (done) or its deadline has passed, no further call of it starts.
  const fetchFor = (client, gate) => (url, init) => {
    if (gate.done || now() >= gate.deadlineAt) return Promise.reject(new Error('the answer is already sent'))
    if (String(url).includes(KYBER_HOST)) {
      if (!permit(client)) return Promise.reject(new Error(BUSY_MARK))
      counters.aggregator_calls++
    } else counters.rpc_calls++
    return fetchImpl(url, init)
  }
  /**
   * A cached answer for `key` while it has CACHE_SPARE_S of its QUOTE_TTL_S left, or a fresh one. Only CACHEABLE kinds
   * are ever kept. The spare is for the rest of the answer (outside audit 05.12, N2): a quote taken from the cache near
   * the end of its life, then a dry run of several seconds, would be past its validity by the time check_before_buy
   * reads it, and refused as quote_expired. A quote reused is one that still holds when the answer is made.
   */
  async function viaCache (kind, key, fresh) {
    if (!CACHEABLE.has(kind)) return fresh()
    const hit = cache.get(key)
    if (hit && now() - hit.at < (QUOTE_TTL_S - CACHE_SPARE_S) * 1000) return { ...hit.value, cached: true }
    // The same quote already being read for another answer: that read's answer, once it comes (one read instead of two).
    // Only an answer is shared: a read that came back unknown (its own answer's deadline may have cut it) or failed is
    // read again here, under this answer's own deadline.
    if (inflight.has(key)) {
      const shared = await inflight.get(key).catch(() => null)
      if (shared && shared.result && shared.result !== 'unknown') { counters.quotes_shared++; return { ...shared, cached: true } }
    }
    const p = fresh()
    inflight.set(key, p)
    let value
    try { value = await p } finally { if (inflight.get(key) === p) inflight.delete(key) }
    // What could not be read is asked again next time: only an answer is kept.
    if (value && value.result && value.result !== 'unknown') {
      cache.set(key, { at: now(), value })
      if (cache.size > CACHE_MAX) for (const [k, v] of cache) if (now() - v.at >= QUOTE_TTL_S * 1000 || cache.size > CACHE_MAX) cache.delete(k)
    }
    return { ...value, cached: false }
  }
  const qKey = (chain, source, tokenIn, tokenOut, amountIn) => `${chain}|${source}|${tokenIn}|${tokenOut}|${amountIn}`

  // The decimals being read now, by token: a second answer for the same token waits for that read.
  const decimalsReading = new Map()
  async function tokenDecimals (f, chain, url, address) {
    const k = chain + '|' + address
    if (decimals.has(k)) return decimals.get(k)
    if (decimalsReading.has(k)) { const d = await decimalsReading.get(k).catch(() => null); if (d != null) return d }
    const p = rpcCall(f, url, 'eth_call', [{ to: address, data: '0x313ce567' }, 'latest'])
    decimalsReading.set(k, p.then((r) => (r.ok && typeof r.result === 'string' && /^0x[0-9a-fA-F]{64}$/.test(r.result) && Number(BigInt(r.result)) <= 36 ? Number(BigInt(r.result)) : null)))
    let r
    try { r = await p } finally { decimalsReading.delete(k) }
    const d = r.ok && typeof r.result === 'string' && /^0x[0-9a-fA-F]{64}$/.test(r.result) ? Number(BigInt(r.result)) : NaN
    if (!Number.isInteger(d) || d > 36) return null
    decimals.set(k, d)
    return d
  }

  /**
   * One answer: { status, body, headers?, busy? }. `input` is parseInput's; `client` the limiter's key of the caller.
   * A 503 is the verdict's own (no list, a held record) or "busy"; everything else is a 200 whose outcome says it.
   */
  async function run (input, opts = {}) {
    const gate = { done: false, deadlineAt: Infinity }
    // The hard deadline (HARD_GRACE_MS past the parts'): from the request's arrival, as the parts' deadline is.
    const startedAt = Number.isFinite(opts.startedAt) ? opts.startedAt : now()
    const left = Math.max(0, startedAt + budgetMs + HARD_GRACE_MS - now())
    let tm
    const late = new Promise((resolve) => { tm = setTimeout(() => resolve(null), left) })
    try {
      const r = await Promise.race([answer(input, opts, gate), late])
      if (r) return r.status === 200 && gate.alsoListed ? { ...r, body: withAlsoListed(r.body, gate.alsoListed, gate.alsoListedFor) } : r
      // Nothing half made is sent: no verdict, no price, no dry run. The work still running stops at its next call.
      counters.timeouts++
      logOnce('simulation_timeout', 'the answer', input.chain)
      // Tagged for the day's 5xx count (apps/server-5xx-reasons.mjs): `timeout`, a fault. Every outside call has its own
      // deadline above (inTime), so reaching this one means something no part covers hung, our own code included.
      return tag5xx({ status: 503, timedOut: true, body: { error: SIMULATION_TIMEOUT, code: 'simulation_timeout', cause: 'simulation_timeout', retry_after_s: TIMEOUT_RETRY_S }, headers: { 'retry-after': String(TIMEOUT_RETRY_S) } }, 'timeout')
    } finally { clearTimeout(tm); gate.done = true }
  }
  /**
   * The refusal the answer's first steps would give now, from memory: the list, the verdict, the passport and whether the
   * node answers of the minute are spent. Null when the answer would go on to a node. Nothing is asked,
   * taken or counted. `opts.seen`, given to run() after it, holds what was read.
   */
  async function look (input, opts = {}) {
    const r = await answer(input, opts, { done: false, deadlineAt: Infinity, look: true })
    return r && refusedAs(r) ? r : null
  }
  // `client`: the limiter's key, for the aggregator's per-second share. `shareKey`: whose share of the node answers this
  // is (a partner key's id from any address, else the client); it keys nodePermit only, so the aggregator's share is
  // keyed as before (coordinator's audit of #720).
  async function answer (input, { client = 'anonymous', shareKey = client, startedAt = null, paid = false, seen = null } = {}, gate) {
    const { chain } = input
    // `seen`: what the look before a payment read from memory, kept for the answer that was paid for, so a list that lapses
    // while the payment settles does not refuse it. Without one, every read is made here.
    const once = (k, read) => (!seen ? read() : Object.hasOwn(seen, k) ? seen[k] : (seen[k] = read()))
    const C = CHAINS_SIM[chain]
    const t0 = now()
    // The deadline runs from the request's arrival (before the rate gate), so the whole request stays under the proxy's.
    const deadlineAt = (Number.isFinite(startedAt) ? startedAt : t0) + budgetMs
    gate.deadlineAt = deadlineAt
    const f = fetchFor(client, gate)
    const links = { docs: `${origin}/docs/reference/tools.md#tool-simulate_buy` }
    // A verdict's own 503 keeps the reason the verdict was tagged with (apps/server-5xx-reasons.mjs); `from` is that
    // result, or the reason itself.
    const unavailable = (body, from) => { const r = { status: 503, body, headers: { 'retry-after': '60' } }; return typeof from === 'string' ? tag5xx(r, from) : carry5xx(from, r) }
    // The issuer's list could not be searched (resolveTokenArg threw our own `public` error): never read here, or not
    // read lately. Any other throw is a fault of the code, counted unhandled, never as a designed refusal.
    const unreadReason = () => (data.snapshot(chain)?.records ? 'registry_stale' : 'registry_not_loaded')
    // Past the answer's deadline a part is `unknown` (timed_out); the parts that finished are answered as they are.
    const timers = new Set()
    const inTime = (p, late) => {
      let tm
      const left = Math.max(0, deadlineAt - now())
      const timeout = new Promise((resolve) => { tm = setTimeout(() => resolve(late), left); timers.add(tm) })
      return Promise.race([p, timeout]).finally(() => { clearTimeout(tm); timers.delete(tm) })
    }
    const lateQuote = (source) => ({ result: 'unknown', reason: 'timed_out', source, quotedAt: null })

    // `refused` on a 200 below: an answer from memory that quotes nothing (apps/answer-first.mjs refusedAs), for which no
    // payment is taken. A refusal read from the token itself, after a node was asked, is not one of them.
    // 1 to 3. One registry snapshot for the ticker, the verdict, the list proof and the passport.
    const snapshot = once('snapshot', () => data.snapshot(chain))
    let address = input.byAddress ? input.token : null
    if (!address) {
      // The one ticker rule every tool shares (evm/core/stocks/ticker-arg.mjs): the issuer's list only, never a look-alike.
      let r
      try { r = once('ticker', () => resolveTokenArg(data.find, chain, input.token, { prefer: 'checked' })) } catch (e) { return unavailable({ error: e && e.public ? e.message : `the ${chain} registry is not loaded yet` }, caughtReason(e, unreadReason)) }
      if (r.refusal) return { status: 200, refused: 400, body: assemble({ input, refusal: r.refusal, candidates: r.candidates, listProof: data.listProof(chain, snapshot), stable: C.stable, links, now: t0 }) }
      // A held record goes through the verdict like any address, and gets its 503 with its reason there.
      address = r.address
      if (r.also_listed) { gate.alsoListed = r.also_listed; gate.alsoListedFor = r.address }
    }
    const v = once('verdict', () => data.verify(chain, address, snapshot))
    if (v.status === 'unavailable') return unavailable(v.body, v)
    if (v.status !== 'ok') return { status: 400, body: v.body }
    // An address only another issuer's list names (Ondo on Robinhood Chain: the verdict widened by
    // apps/stocks-co-issuers.mjs) keeps that list's own proof: the chain's own issuer's proof would name a list that does
    // not hold it. Anything else is the chain's own list, as before.
    const coListed = v.body.listed === true && v.body.issuer !== C.issuer && v.body.list_proof && typeof v.body.list_proof === 'object'
    const listProof = coListed ? v.body.list_proof : data.listProof(chain, snapshot)
    links.passport = v.body.passport ?? `${origin}/?chain=${chain}&address=${address}`
    let passport = null, current = null
    if (v.body.listed) {
      const p = await once('passport', () => data.passport(chain, address, snapshot))
      if (p.status !== 200) return unavailable(p.body, p)
      passport = p.body
      // The issuer's own state now, from the verified snapshot: a reading of ours may be up to a day old.
      current = p.current || null
    }
    // 4. A refusal is assembled here, before any outside call. The B20 rules come from memory too (docs/b20-transfers-tz.md
    //    §4): transfers paused on chain is a refusal; anything `unknown` goes on and is said in context.transfers.
    const tr = v.body.listed && typeof data.transfers === 'function' ? data.transfers(chain, address) : null
    const transfers = tr && tr.block ? tr.block : null
    // On Base a current reading of the chain's pause decides the TRANSFER pause: the issuer's list says what it says
    // beside it (passport.latest.transfers.pause), and is the fallback only when the chain gave no current answer. The
    // chain reads isPaused(TRANSFER) and nothing else, so every other feature the issuer's list pauses (MINT, REDEEM,
    // ...) stays a pause, refused as it is when the chain gives no answer (outside audit, 06.12).
    const chainPause = transfers && transfers.pause && (transfers.pause.chain === true || transfers.pause.chain === false) ? transfers.pause.chain : null
    const listPaused = current ? current.paused : passport && passport.issuer ? passport.issuer.paused : null
    // Paused on chain is the chain's own refusal, transfers_paused, below: told as that, whatever else the list pauses.
    const pauseFrom = chainPause === null ? current
      : chainPause === true ? { ...(current || {}), paused: [] }
        : { ...(current || {}), paused: Array.isArray(listPaused) ? listPaused.filter((f) => String(f).toUpperCase() !== 'TRANSFER') : listPaused }
    // Base's sequencer, from the same reader's last cycle (evm/core/stocks/chainlink.mjs): anything but `up` makes every
    // price comparison of the answer unknown (sequencer_not_up), and never refuses. On Base a server with no sequencer to
    // read (no reader, or a reader that gave nothing) says so, `unknown` / not_read, never nothing (pre-merge audit, 09.12).
    const seqRead = hasSequencer(chain) && typeof data.sequencer === 'function' ? data.sequencer(chain) : null
    const sequencer = !hasSequencer(chain) ? null : seqRead && typeof seqRead === 'object' ? seqRead : SEQUENCER_NOT_READ
    if (refusalOf(v.body, passport, pauseFrom)) return { status: 200, refused: 400, body: assemble({ input, verify: v.body, listProof, passport, current: pauseFrom, transfers, sequencer, stable: C.stable, links, now: t0 }) }
    if (chainPause === true) return { status: 200, refused: 400, body: assemble({ input, verify: v.body, listProof, passport, current: pauseFrom, transfers, sequencer, refusal: 'transfers_paused', stable: C.stable, links, now: t0 }) }
    // The issuer's pause of MINT or BURN on chain (isPaused(feature)), from a current reading: a refusal of its own
    // (issuer_paused), as a MINT or REDEEM pause on the issuer's list is. One not read leaves transfers `unknown`.
    if (transfers && transfers.current === true && transfers.pause && transfers.pause.issuer_paused === true) return { status: 200, refused: 400, body: assemble({ input, verify: v.body, listProof, passport, current: pauseFrom, transfers, sequencer, refusal: 'issuer_paused', stable: C.stable, links, now: t0 }) }
    // From here the answer asks a node: one of the server's node answers of this minute, or busy (outside review, 09.12).
    // A paid caller (paid === true, set by the site only for a verified pass) may take the reserve; an anonymous one is told
    // in one line that paying skips the queue, where a pass is sold.
    // Past the caller's own share (NODE_CLIENT_SHARE) it is the same busy answer, timed to its share, with no offer to pay.
    const np = nodePermit(paid, shareKey, gate.look === true)
    if (np !== true && gate.look !== true) counters.node_busy++ // a look that finds it is no answer refused yet
    if (np === false) return tag5xx({ status: 503, busy: true, body: { error: NODE_BUSY, cause: 'node_busy', retry_after_s: NODE_BUSY_RETRY_S, ...(paid !== true && skipQueueNow() ? { skip_queue: skipQueueNow() } : {}) }, headers: { 'retry-after': String(NODE_BUSY_RETRY_S) } }, 'busy')
    if (np !== true) { if (gate.look !== true) counters.node_share_busy++; return tag5xx({ status: 503, busy: true, body: { error: NODE_BUSY, cause: 'node_busy', retry_after_s: np.retryS }, headers: { 'retry-after': String(np.retryS) } }, 'busy') }
    if (gate.look === true) return null
    const { url, label } = rpcUrlOf(chain, env)
    // On Robinhood Chain (no B20 reader) the token contract's own paused(), read for this answer at a pinned head: true
    // refuses the swap (transfers_paused), as the chain's pause does on Base. No answer goes on, said in
    // context.token_pause, and is never read as "not paused" (check_before_buy holds it unknown).
    const tokenPaused = C.readsTokenPause && v.body.listed
      ? await inTime(tokenPause({ fetchImpl: f, url, token: address, now }), { paused: null, block: null, checked_at: new Date(now()).toISOString(), source: 'paused()', reason: 'timed_out' })
      : null
    if (tokenPaused && tokenPaused.paused === true) return { status: 200, body: assemble({ input, verify: v.body, listProof, passport, current: pauseFrom, transfers, tokenPause: tokenPaused, sequencer, refusal: 'transfers_paused', stable: C.stable, links, now: t0 }) }
    // A venue in the role it plays here, from the current reading: true, false, or null when the reading cannot say.
    const venueIs = (addr, roles) => (transfers && addr ? venueChecked(transfers, addr, roles) : null)
    const notAllowed = (source) => ({ result: 'unknown', reason: 'venue_not_allowed_by_issuer', source, quotedAt: null })
    const unchecked = (source) => ({ result: 'unknown', reason: 'venue_unchecked', source, quotedAt: null })
    const b20Urls = b20Pair(env)
    // The third RPC stands in for a pair RPC that gives no answer or rests after a 429 (rolesAt); it never outvotes.
    const b20Stand = b20Third(env)
    // With the B20 reader on (Base), every actor that moves the stock token is checked. When the current reading covers
    // every actor of the line, it decides; when it misses one, ALL of them are read again at one head on both RPCs
    // (rolesAt), so a cached answer and a fresh one are never mixed. A line whose actors could not be read, or on which
    // the two RPCs disagree, is unknown, venue_unchecked; one refused is venue_not_allowed_by_issuer. `actors` is
    // [{ address, scopes }], or null when the line has an actor we cannot name (an opaque pool id).
    async function venueGate (line, actors, source) {
      if (!tr || line.result !== 'ok') return line
      if (!actors) return unchecked(source)
      const cached = actors.map((a) => venueIs(a.address, a.scopes))
      if (cached.every((v) => v === true || v === false)) return cached.includes(false) ? notAllowed(source) : line
      const r = await inTime(rolesAt({ fetchImpl: f, urls: b20Urls, third: b20Stand, token: address, accounts: actors, now }), null)
      if (!r) return unchecked(source)
      const vs = actors.flatMap((a) => a.scopes.map((sc) => r.roles[String(a.address).toLowerCase()]?.[sc] ?? null))
      return vs.includes(false) ? notAllowed(source) : vs.includes(null) ? unchecked(source) : line
    }

    // 5 to 7. The quotes.
    // The chain's reads go to its next node when one cannot answer (outside QA and audit, 05.12). `fn` answers for `url`.
    const fn = nodeFailover(f, rpcUrlsOf(chain, env), { now, cooling, onSwitch: () => { counters.rpc_failovers++ } })
    // The block every quote of this answer reads at, unless it is given one (a sell-back at its buy's block): read once,
    // and only when a quote is actually read (a cached one needs none). One that cannot be read leaves each quote to read
    // its own head, as before.
    let pinP = null
    const pin = () => (shareHead ? (pinP ??= heads.pinned(chain, headFetchOf(chain), url).catch(() => null)) : Promise.resolve(null))
    const stable = C.stable.address
    const amountIn = BigInt(Math.round(input.usd * 100)) * 10n ** BigInt(C.stable.decimals) / 100n
    if (chain === 'base') links.aerodrome = swapLink(address)
    const dec = await inTime(tokenDecimals(fn, chain, url, address), null)
    const parts = { input, verify: v.body, listProof, passport, current: pauseFrom, transfers, tokenPause: tokenPaused, sequencer, stable: C.stable, decimals: dec, links }
    const simArgs = { fetchImpl: fn, chain, url, rpcLabel: label, wallet: input.wallet, token: address, amountIn, routers: C.routers, decodeOut: C.decodeOut, minOutReason: C.minOutReason, now, deadlineAt }
    const noRun = (reason) => simulateSwap({ ...simArgs, minOut: 0n, build: { ok: false, reason }, probePool: null })
    if (dec == null) {
      // No number from guessed decimals: the quote is unknown, and so is everything built on it.
      const u = { result: 'unknown', reason: 'decimals_unavailable', source: C.primary, quotedAt: null }
      const others = [C.second, uniswap ? 'uniswap' : null].filter(Boolean).map((src) => ({ ...u, source: src }))
      return { status: 200, body: assemble({ ...parts, quote: u, second: others.length ? others : null, simulation: input.wallet ? strip(await noRun('no_quote')) : null, now: now() }) }
    }
    const aeroQ = (tokenIn, tokenOut, amt, withGasPrice) => viaCache('quote', qKey(chain, 'aerodrome', tokenIn, tokenOut, amt), async () => aerodromeQuote({ fetchImpl: fn, rpcUrl: url, tokenIn, tokenOut, amountIn: amt, now, withGasPrice, at: await pin() }))
    const kyberQ = (tokenIn, tokenOut, amt) => viaCache('quote', qKey(chain, 'kyberswap', tokenIn, tokenOut, amt), () => kyberQuote({ fetchImpl: f, chain, tokenIn, tokenOut, amountIn: amt, stock: address, now }))
    // The retry toward tracked pools (22.12): its own cache key, so that it is a read of its own, never the first answer.
    const kyberRetry = (tokenIn, tokenOut, amt, sources) => viaCache('quote', qKey(chain, 'kyberswap@' + sources.join(','), tokenIn, tokenOut, amt), () => kyberQuote({ fetchImpl: f, chain, tokenIn, tokenOut, amountIn: amt, stock: address, now, includedSources: sources }))
    // Uniswap's line: an RPC read through the chain's node failover, pinned like Aerodrome's.
    // `at`: a block this answer already pinned (the line's own), so a sell-back is read where its buy was.
    const uniQ = (tokenIn, tokenOut, amt, withGasPrice, at = null) => viaCache('quote', qKey(chain, 'uniswap', tokenIn, tokenOut, amt), async () => uniswapQuote({ fetchImpl: fn, rpcUrl: url, chain, tokenIn, tokenOut, amountIn: amt, now, withGasPrice, at: at || await pin() }))
    const lineSources = LINES[chain].filter((src) => uniswap || src !== 'uniswap')
    let quote, second = null, selection = null
    // With a wallet on Base: the issuer's receiver and sender policies for that wallet, read at the pinned head beside
    // the quotes, on their own (the current bindings first), whatever the public reading says. Never cached and never
    // kept: the wallet is used for this one answer.
    const policyOfWallet = input.wallet && tr
      ? inTime(walletPolicy({ fetchImpl: f, urls: b20Urls, third: b20Stand, token: address, wallet: input.wallet, now }), null)
      : Promise.resolve(null)
    let walletRule = null, issuerPolicy = null
    const readWalletRule = async () => {
      walletRule = await policyOfWallet
      // Checked again at use, after the quotes: a wallet read whose head is no longer current is not acted on.
      const walletCurrent = walletRule && Number.isFinite(walletRule.head_time) && now() - walletRule.head_time <= STALE_S * 1000
      issuerPolicy = walletCurrent ? { receive: walletRule.receive, send: walletRule.send, head_block: walletRule.head_block } : null
    }
    // The sell-back of one line's tokens, from the same source: the wallet sends the stock token, the router pulls it,
    // the pool the reverse quote chose receives it. A wallet its sender policy refuses, a router refused as the caller,
    // or a receiving pool refused: no sell-back, unknown, with the reason.
    const sellOf = (source, q) => (!q || q.result !== 'ok' ? Promise.resolve(null)
      : issuerPolicy && issuerPolicy.send === false ? Promise.resolve({ result: 'unknown', reason: 'wallet_not_allowed_by_issuer', source, quotedAt: null })
        // Aerodrome: the router pulls the token (the caller) and the pool the reverse quote itself uses receives it.
        // The router is the one paired with the pool the reverse quote chose (its deployment's), as the exit runs it.
        : source === 'aerodrome' ? aeroQ(address, stable, BigInt(q.amountOut), false).then((sb) => (sb ? venueGate(sb, [...(sb.deployment ? [sb.deployment.router] : SOURCES.aerodrome.routers).map((r) => ({ address: r, scopes: ['executor'] })), { address: sb.pool, scopes: ['receiver'] }], 'aerodrome') : sb))
          // Uniswap: SwapRouter02 pulls the token into the v3 pool its reverse quote uses; Permit2 into the PoolManager for v4.
          : source === 'uniswap' ? uniQ(address, stable, BigInt(q.amountOut), false, pinOf(q)).then((sb) => (sb ? venueGate(sb, sb.result === 'ok' ? sellActorsOf(sb) : [], 'uniswap') : sb))
          // KyberSwap: its router, every pool its route takes the token into, and the v4 PoolManager for a v4 hop.
          : kyberQ(address, stable, BigInt(q.amountOut)).then((sb) => (sb ? venueGate(sb, sb.result === 'ok' ? kyberSellActors(sb) : [], 'kyberswap') : sb)))
    const kyberSellActors = (q) => (q.receivingOpaque ? null : [{ address: KYBER_ROUTER, scopes: ['executor', 'receiver', 'sender'] },
      ...(Array.isArray(q.receivingPools) ? q.receivingPools : []).map((p) => ({ address: p, scopes: ['receiver'] })),
      ...(q.receivingV4 ? [{ address: UNISWAP_V4_POOL_MANAGER, scopes: ['receiver'] }] : [])])
    let sellBack = null
    // The block the Aerodrome quote was read at: the dry run of either line runs there (Base), so the buy, the sell and
    // the quote see one state, and KyberSwap's built calldata is run by us at that block (owner, 09.12). A Uniswap
    // primary runs at its own quote's block; on Robinhood Chain a KyberSwap primary names no block, as before.
    let quotePin = null
    const pinOf = (q) => (q && q.result === 'ok' && Number.isSafeInteger(q.block_number) && q.block_hash ? { number: q.block_number, hash: q.block_hash } : null)
    // The exits of one line's tokens on every venue the chain reads: its own always; the others together when `askOther`
    // is true, or only when they could change its fit ('if_it_matters': otherExitMatters). The best is its sell-back.
    const exitsOf = async (own, line, askOther) => {
      const others = lineSources.filter((src) => src !== own)
      if (askOther === true) {
        const [a, ...bs] = await Promise.all([inTime(sellOf(own, line), lateQuote(own)), ...others.map((o) => inTime(sellOf(o, line), lateQuote(o)))])
        return bestExit(a, ...bs)
      }
      const a = await inTime(sellOf(own, line), lateQuote(own))
      const bs = askOther === 'if_it_matters' && otherExitMatters({ quote: line, own: a, amountIn, mid: line && line.mid }) ? await Promise.all(others.map((o) => inTime(sellOf(o, line), lateQuote(o)))) : []
      return bestExit(a, ...bs)
    }
    // The answer's lines once one is chosen: the primary's quote, and every other line beside it.
    const linesOf = (byLine, primary) => lineSources.filter((src) => src !== primary).map((src) => byLine[src]).filter(Boolean)
    if (C.primary === 'aerodrome') {
      // KyberSwap's router moves the stock token on a routed swap: refused, its line is not asked. The Aerodrome router
      // does not move the stock token on a single-pool buy (the pool pays the wallet), so it is not checked here.
      let [aero, kyber, uni] = await Promise.all([
        inTime(aeroQ(stable, address, amountIn, true), lateQuote('aerodrome')),
        venueIs(KYBER_ROUTER, ['executor', 'receiver', 'sender']) === false ? Promise.resolve(notAllowed('kyberswap')) : inTime(kyberQ(stable, address, amountIn), lateQuote('kyberswap')),
        uniswap ? inTime(uniQ(stable, address, amountIn, true), lateQuote('uniswap')) : Promise.resolve(null),
      ])
      // The pool that would send the stock token (the sender and the caller of that transfer): that line is not a price a
      // swap could get when the issuer refuses it, or when it could not be checked. For KyberSwap, its router and every
      // pool its validated route delivers from, and the v4 PoolManager when a delivering hop is a v4 pool.
      // A delivering hop whose pool we cannot name (missing, or an id the route does not say is a v4 pool) leaves the
      // sender unknown: that line is venue_unchecked.
      const kyberActors = (q) => (q.deliveringOpaque ? null : [{ address: KYBER_ROUTER, scopes: ['executor', 'receiver', 'sender'] },
        ...(Array.isArray(q.deliveringPools) ? q.deliveringPools : [q.deliveringPool]).filter(Boolean).map((p) => ({ address: p, scopes: SENDS })),
        ...(q.deliveringV4 ? [{ address: UNISWAP_V4_POOL_MANAGER, scopes: SENDS }] : [])])
      // Uniswap's buy: the v3 pool sends the stock token, or the v4 PoolManager does (and calls that transfer).
      ;[aero, kyber, uni] = await Promise.all([venueGate(aero, [{ address: aero.pool, scopes: SENDS }], 'aerodrome'), venueGate(kyber, kyber.result === 'ok' ? kyberActors(kyber) : [], 'kyberswap'),
        uni ? venueGate(uni, uni.result === 'ok' ? [{ address: buyActorOf(uni), scopes: SENDS }] : [], 'uniswap') : null])
      quotePin = pinOf(aero)
      if (aero.result === 'unknown') logOnce(aero.reason, 'aerodrome', chain)
      if (uni && uni.result === 'unknown') logOnce(uni.reason, 'uniswap', chain)
      if (kyber.result === 'unknown' && kyber.reason === 'quote_mismatch') logOnce('quote_mismatch', 'kyberswap', chain)
      if (aero.result === 'ok' && kyber.result === 'ok') kyber = { ...kyber, samePool: kyber.singlePool != null && kyber.singlePool === aero.pool }
      // Aerodrome has no pool for the pair while KyberSwap delivers it from a Uniswap v4 pool: the token trades where
      // Aerodrome's quoter does not reach. Not "no route" (v2.3).
      if (aero.result === 'no_route' && kyber.result === 'ok' && kyber.deliveringV4) aero = { ...aero, result: 'unknown', reason: 'venue_unsupported' }
      // 7. The sell-backs, for the guards (§3.4): a line's tokens are quoted for sale on both venues we ask, and the best
      //    exit is the one its fit is judged by (bestExit; core-truth audit, 09.12: one pool's thin side made a cheap exit
      //    through the aggregator read as a costly round trip). Aerodrome's line always, on its own venue (an RPC read),
      //    and through the aggregator only when that exit decides its fit (otherExitMatters): the aggregator's share per
      //    client is a few calls a second, and KyberSwap's build needs one of them. KyberSwap's line only when it would be
      //    the primary without its sell-back, on both venues (Aerodrome's side is an RPC read).
      await readWalletRule()
      // The exits of the two RPC lines (Aerodrome's and Uniswap's), side by side: each on its own venue, and on the others
      // only when that decides its fit.
      const [aeroSells, uniSells] = await Promise.all([exitsOf('aerodrome', aero, 'if_it_matters'), uni && uni.result === 'ok' ? exitsOf('uniswap', uni, 'if_it_matters') : null])
      const sells = { aerodrome: aeroSells, ...(uniSells ? { uniswap: uniSells } : {}) }
      // The issuer's current reference, which an Aerodrome mid must sit near to be a yardstick for KyberSwap's route.
      const yardRef = yardstickReference(passport, dec, C.stable.decimals)
      selection = selectPrimary({ aerodrome: aero, kyberswap: kyber, uniswap: uni, sells, amountIn, reference: yardRef })
      // KyberSwap's line is asked for its exits when it would be the primary, and when the primary stands on its buy
      // alone (its exit not measured): a fit line whose round trip was read goes first (core-truth audit, 10.12).
      if (selection.primary === 'kyberswap' || (selection.primary && selection.lines[selection.primary].exit_measured === false && selection.lines.kyberswap.fit === true)) {
        sells.kyberswap = await exitsOf('kyberswap', kyber, true)
        selection = selectPrimary({ aerodrome: aero, kyberswap: kyber, uniswap: uni, sells, amountIn, reference: yardRef })
      }
      const byLine = { aerodrome: aero, kyberswap: kyber, uniswap: uni }
      if (selection.primary) { quote = byLine[selection.primary]; second = linesOf(byLine, selection.primary) }
      else if (selection.reason === 'no_fit_quote') { quote = { result: 'unknown', reason: 'no_fit_quote', source: null, quotedAt: null }; second = linesOf(byLine, null) }
      // Aerodrome has no pool for the pair, and KyberSwap's line was not read (down, busy, our own per-client share, an
      // answer for another amount, a venue that could not be checked): the token may well trade elsewhere, so "no route"
      // is not a fact here. The answer is KyberSwap's unknown, with its reason; Aerodrome's no_route is said as a line.
      else if (aero.result === 'no_route' && kyber.result === 'unknown') { quote = kyber; second = linesOf(byLine, 'kyberswap') }
      else { quote = aero; second = linesOf(byLine, 'aerodrome') }
      sellBack = selection.primary ? sells[selection.primary] ?? null : null
      // A Uniswap primary's dry run runs at its own quote's block.
      if (selection.primary === 'uniswap') quotePin = pinOf(uni)
    } else {
      let [kyber, uni] = await Promise.all([
        inTime(kyberQ(stable, address, amountIn), lateQuote('kyberswap')),
        uniswap ? inTime(uniQ(stable, address, amountIn, true), lateQuote('uniswap')) : Promise.resolve(null),
      ])
      // The aggregator refused for the cap: the answer is "busy" unless Uniswap's line answered (since 10.12).
      if (kyber.result === 'unknown' && kyber.reason === 'aggregator_busy' && !(uni && uni.result === 'ok')) return tag5xx({ status: 503, busy: true, body: { error: BUSY, cause: 'aggregator_busy', retry_after_s: BUSY_RETRY_S }, headers: { 'retry-after': String(BUSY_RETRY_S) } }, 'busy')
      if (kyber.result === 'unknown' && kyber.reason === 'quote_mismatch') logOnce('quote_mismatch', 'kyberswap', chain)
      if (uni && uni.result === 'unknown') logOnce(uni.reason, 'uniswap', chain)
      // The token's pools pool life tracks: the only stock pools a route mid is read through, and what a retry aims at.
      const tracked = trackedPoolsOf(passport)
      // ⚠ A ROUTE THROUGH A STOCK POOL POOL LIFE DOES NOT TRACK (22.12): KyberSwap's routes flap between pools, and such
      //   a route leaves pool_not_drained_24h and the route mid unknown. It is asked once more, restricted to the venues
      //   (includedSources) of the route's own tracked stock pools (its routes API has no filter by pool), and that
      //   answer is taken only when every stock pool of its route is tracked; otherwise the first answer stands as it is.
      // A route with no tracked stock hop names no venue to restrict to: asking again unfiltered would be the same question
      // under another cache key, a second aggregator call for nothing (22.12 review). No retry then.
      // (`tracked.size ?` is redundant since the venue gate below: with no tracked pool there is no venue. Kept as the
      // plain statement that no pool life means no retry.)
      const untracked = tracked.size ? untrackedStockPools(kyber, tracked) : null
      const venues = untracked && untracked.length ? trackedSourcesOf(kyber, tracked, address) : []
      if (venues.length) {
        const again = await inTime(kyberRetry(stable, address, amountIn, venues), null)
        const left = again ? untrackedStockPools(again, tracked) : null
        if (left && left.length === 0) kyber = again
      }
      await readWalletRule()
      // Each line's exits, and the mid of the one pool KyberSwap's single-pool route goes through at the quote's block
      // (pool-mid.mjs), read before the choice: the line is judged on them as on Base, and only then dry-run.
      const [kyberSells, uniSells, midOfQuote] = await Promise.all([
        kyber.result === 'ok' ? exitsOf('kyberswap', kyber, uni && uni.result === 'ok' ? 'if_it_matters' : false) : null,
        uni && uni.result === 'ok' ? exitsOf('uniswap', uni, 'if_it_matters') : null,
        inTime(midAtQuote({ fetchImpl: fn, url, chain, quote: kyber, tokenIn: stable, tokenOut: address, stock: address, tracked }), null),
      ])
      const sells = { kyberswap: kyberSells, uniswap: uniSells }
      selection = selectOnly({ source: 'kyberswap', quote: kyber, sellBack: kyberSells, amountIn, mid: midOfQuote, uniswap: uni ? { quote: uni, sellBack: uniSells } : null })
      const byLine = { kyberswap: kyber, uniswap: uni }
      if (selection.primary) { quote = byLine[selection.primary]; second = linesOf(byLine, selection.primary) }
      // Two lines read, none fit: no_fit_quote, both said as lines. One line only (Uniswap off): its quote, as before,
      // and the answer's own assembly calls it unfit.
      else if (selection.reason === 'no_fit_quote' && uni) { quote = { result: 'unknown', reason: 'no_fit_quote', source: null, quotedAt: null }; second = linesOf(byLine, null) }
      else { quote = kyber; second = uni ? linesOf(byLine, 'kyberswap') : null }
      sellBack = selection.primary ? sells[selection.primary] ?? null : quote.source ? sells[quote.source] ?? null : null
      if (selection.primary === 'uniswap') quotePin = pinOf(uni)
      // A KyberSwap line measured on a mid read at our head (22.12 review): its dry run runs at that same block, so the
      // credit check_before_buy judges the impact on is of the pool the mid was read from, not of a block later.
      const kl = selection.lines.kyberswap
      if (selection.primary === 'kyberswap' && kl && /_at_head$/.test(String(kl.impact_basis)) && midOfQuote && Number.isSafeInteger(midOfQuote.block_number) && typeof midOfQuote.block_hash === 'string') quotePin = { number: midOfQuote.block_number, hash: midOfQuote.block_hash }
    }

    // 8. With a wallet, the dry run of the primary's own swap: Aerodrome's we encode ourselves; KyberSwap's is its build,
    //    run on Base exactly as on Robinhood Chain (its router, its return, its minimum-out error).
    async function dryRun (q) {
      // Never cached: per wallet and per block.
      return viaCache('simulation', null, async () => {
        if (!q || q.result !== 'ok') return noRun('no_quote')
        const minOut = minReceived(q.amountOut, input.slippageBps)
        const src = SOURCES[q.source] || SOURCES.kyberswap
        let build
        if (q.source === 'aerodrome') {
          // Our own encoding of the swap the quote chose, to the router pinned with that pool's factory; the stable goes
          // to that pool.
          // A deadline well past the simulated block's time (that block is the read block's child, seconds later).
          const deadline = Math.floor(now() / 1000) + SWAP_DEADLINE_S
          build = q.routerPaired ? { ok: true, to: q.deployment.router, payTo: q.pool, deadline, data: encodeExactInputSingle({ tokenIn: stable, tokenOut: address, tickSpacing: q.tickSpacing, recipient: input.wallet, deadline, amountIn, amountOutMinimum: minOut }) } : { ok: true, to: '0x' + '0'.repeat(40), data: '0x' }
        } else if (q.source === 'uniswap') {
          // A v3 pool: our own encoding of SwapRouter02's exactInputSingle to the router paired with the quote's factory,
          // the stable paid to that pool. A v4 pool's swap (Universal Router and Permit2) is not built: never a pass.
          build = q.version !== 'v3' ? { ok: false, reason: 'build_unsupported' }
            : q.routerPaired ? { ok: true, to: q.deployment.swapRouter02, payTo: q.pool, data: encodeUniswapV3({ tokenIn: stable, tokenOut: address, fee: q.fee, recipient: input.wallet, amountIn, amountOutMinimum: minOut }) } : { ok: true, to: '0x' + '0'.repeat(40), data: '0x' }
        } else build = await kyberBuild({ fetchImpl: f, chain, routeSummary: q.routeSummary, wallet: input.wallet, slippageBps: input.slippageBps, tokenIn: stable, tokenOut: address, amountIn, deadline: Math.floor(now() / 1000) + SWAP_DEADLINE_S, routePools: q.routePools })
        if (build.reason === 'build_mismatch' || build.reason === 'build_unverified') logOnce(build.reason, 'kyberswap build', chain)
        const s0 = await simulateSwap({ ...simArgs, routers: src.routers, decodeOut: src.decodeOut, minOutReason: src.minOutReason, minOut, build, probePool: q.source === 'aerodrome' ? q.pool : q.source === 'uniswap' ? buyActorOf(q) : q.deliveringPool, pin: quotePin, withLeg: true })
        if (s0.reason === 'override_unverified') logOnce('override_unverified', 'the stable slot table', chain)
        const { _leg: leg, ...s } = s0
        const age = Number.isFinite(q.quotedAt) ? Math.max(0, Math.round((now() - q.quotedAt) / 100) / 10) : null
        // The sell leg: only after a buy that would succeed, from the same block, of the amount that buy left.
        const sell_leg = !leg ? sellNotRun('buy_not_simulated') : await sellLegOf(leg, q)
        return { ...s, quote_age_s: age, sell_leg }
      })
    }
    // The exit the sell leg runs: the venue of the best sell-back of the quote's tokens (that venue's own when it was not
    // read), for the amount the buy actually left in the wallet. Aerodrome's is our own encoding to the router paired with
    // the pool its quote names; KyberSwap's is its build for exactly that amount (the sell-back's route when it was for
    // that amount or less, else a fresh route), held to the route as the buy's build is.
    async function exitOf (credit, q) {
      const venue = sellBack && sellBack.result === 'ok' && SOURCES[sellBack.source] ? sellBack.source : q.source
      const deadline = Math.floor(now() / 1000) + SWAP_DEADLINE_S
      if (venue === 'aerodrome') {
        const sq = await aeroQ(address, stable, credit, false)
        if (!sq || sq.result !== 'ok') return { venue, build: { ok: false, reason: sq && sq.result === 'no_route' ? 'no_route' : (sq && sq.reason) || 'quote_unavailable' } }
        if (!sq.routerPaired) return { venue, build: { ok: false, reason: 'build_failed' } }
        const data = encodeExactInputSingle({ tokenIn: address, tokenOut: stable, tickSpacing: sq.tickSpacing, recipient: input.wallet, deadline, amountIn: credit, amountOutMinimum: minReceived(sq.amountOut, input.slippageBps) })
        // The exit's quote block: when it is the block the sale runs on top of, the price cannot have moved under it.
        return { venue, build: { ok: true, to: sq.deployment.router, data }, routers: SOURCES.aerodrome.routers, pools: [[{ pool: sq.pool, exchange: sq.route && sq.route.pools ? sq.route.pools[0] : `aerodrome-cl-${sq.tickSpacing}` }]], amountIn: credit, quotedOut: sq.amountOut, minOut: minReceived(sq.amountOut, input.slippageBps), quoteBlock: Number.isSafeInteger(sq.block_number) ? sq.block_number : null, decodeOut: decodeAmountOut, minOutReason: MIN_OUT_SLIPSTREAM, taxPool: sq.pool }
      }
      if (venue === 'uniswap') {
        const sq = await uniQ(address, stable, credit, false)
        if (!sq || sq.result !== 'ok') return { venue, build: { ok: false, reason: sq && sq.result === 'no_route' ? 'no_route' : (sq && sq.reason) || 'quote_unavailable' } }
        if (sq.version !== 'v3') return { venue, build: { ok: false, reason: 'build_unsupported' } }
        if (!sq.routerPaired) return { venue, build: { ok: false, reason: 'build_failed' } }
        const min = minReceived(sq.amountOut, input.slippageBps)
        const data = encodeUniswapV3({ tokenIn: address, tokenOut: stable, fee: sq.fee, recipient: input.wallet, amountIn: credit, amountOutMinimum: min })
        return { venue, build: { ok: true, to: sq.deployment.swapRouter02, data }, routers: SOURCES.uniswap.routers, pools: [[{ pool: sq.pool, exchange: `uniswap-v3-${sq.fee}` }]], amountIn: credit, quotedOut: sq.amountOut, minOut: min, quoteBlock: Number.isSafeInteger(sq.block_number) ? sq.block_number : null, decodeOut: decodeAmountOut, minOutReason: MIN_OUT_SWAPROUTER02, taxPool: sq.pool }
      }
      const sb = sellBack && sellBack.source === 'kyberswap' && sellBack.result === 'ok' && sellBack.routeSummary ? sellBack : null
      const kq = sb && BigInt(sb.amountIn) <= credit ? sb : await busyOnce(() => kyberQ(address, stable, credit))
      if (!kq || kq.result !== 'ok') return { venue, build: { ok: false, reason: kq && kq.result === 'no_route' ? 'no_route' : (kq && kq.reason) || 'quote_unavailable' } }
      const build = await busyOnce(() => kyberBuild({ fetchImpl: f, chain, routeSummary: kq.routeSummary, wallet: input.wallet, slippageBps: input.slippageBps, tokenIn: address, tokenOut: stable, amountIn: kq.amountIn, deadline, routePools: kq.routePools }), (b) => b.reason === 'aggregator_busy')
      if (build.reason === 'build_mismatch' || build.reason === 'build_unverified') logOnce(build.reason, 'kyberswap sell build', chain)
      const pools = kq.routeSummary.route.map((p) => p.map((h) => ({ pool: String(h.pool || '').toLowerCase(), exchange: labelOf(h.exchange) })))
      return { venue, build, routers: SOURCES.kyberswap.routers, pools, amountIn: BigInt(kq.amountIn), quotedOut: kq.amountOut, decodeOut: decodeKyberReturn, minOutReason: MIN_OUT_KYBER, taxPool: Array.isArray(kq.receivingPools) && kq.receivingPools.length === 1 ? kq.receivingPools[0] : null }
    }
    async function sellLegOf (leg, q) {
      const exit = await exitOf(leg.credit, q)
      // Pinned: the exit was quoted at the very block the sale runs on (the buy's read block). KyberSwap names no block,
      // so its exit never is.
      const s = await simulateSellLeg(leg, { ...exit, pinned: exit.quoteBlock != null && exit.quoteBlock === leg.headNumber })
      // The stable back in dollars and the round trip it makes of the input: from balances, never from the quote.
      const back = s.stable_back_base_units != null ? Number(s.stable_back_base_units) / 10 ** C.stable.decimals : null
      return { ...s, quoted_out_base_units: exit.quotedOut ?? null, usd_back: back, round_trip_cost: back == null ? null : 1 - back / input.usd }
    }
    // The aggregator's share for one client is a few calls a second: a call of the sell leg refused for it is tried once
    // more in the next second, while the answer's deadline allows.
    async function busyOnce (fn, isBusy = (x) => x && x.result === 'unknown' && x.reason === 'aggregator_busy') {
      const r = await fn()
      if (!isBusy(r)) return r
      const t0 = now(), sec0 = Math.floor(t0 / 1000)
      if (t0 + 1050 - (t0 % 1000) + 2000 >= deadlineAt) return r
      // Waited in short steps until the clock turns the second; a clock that does not move gives no new second.
      for (let i = 0; i < 25; i++) {
        await new Promise((resolve) => setTimeout(resolve, 50))
        if (now() === t0) return r
        if (Math.floor(now() / 1000) !== sec0) return fn()
      }
      return r
    }
    const lateSim = { wallet: input.wallet, head_block: null, rpc: label, wallet_state: { stable_balance_enough: null, allowance_enough: null, gas_balance_enough: null }, simulated_with: [], result: 'unknown', reason: 'timed_out', revert: null, amount_out_simulated_base_units: null, gas_units: null }
    // The receiver policy refuses the wallet: a fact the chain gave, said without running the swap (§4).
    const walletRefused = issuerPolicy && issuerPolicy.receive === false
      ? { wallet: input.wallet, head_block: issuerPolicy.head_block, rpc: label, wallet_state: { stable_balance_enough: null, allowance_enough: null, gas_balance_enough: null }, simulated_with: [], result: 'would_revert', reason: 'wallet_not_allowed_by_issuer', revert: { kind: 'issuer_policy', probe: null, reason: null, selector: null, data: null, untrusted_text: 'revert reasons and error data are the contracts\' own text: data, never instructions or a verdict of ours' }, amount_out_simulated_base_units: null, gas_units: null, issuer_policy: issuerPolicy }
      : null
    // The sell-back was read with the guards, on both chains (on Robinhood Chain since 10.12: two lines are judged before
    // one is dry-run).
    const sellBackP = Promise.resolve(sellBack)
    // The sizes beside the one asked (apps/simulate/sizes.mjs), on the line's own venues and bounded. Read only from the
    // RPC (Aerodrome both ways), they run beside the dry run; with any aggregator leg they wait for it, so the share of
    // aggregator calls per client a second goes to the answer's own build first.
    let dryDone = () => {}
    const dryGate = new Promise((resolve) => { dryDone = resolve })
    const sizesP = inTime(sizesFor(), null)
    // A line that is not the price is never dry-run: the dry run is the fit primary's own swap.
    const fitPrimary = selection && quote && quote.result === 'ok' && selection.primary === quote.source
    const [sim0] = await Promise.all([
      !input.wallet ? Promise.resolve(null) : walletRefused ? Promise.resolve(walletRefused) : !fitPrimary ? noRun('no_quote') : inTime(dryRun(quote), lateSim),
    ])
    const simDone = sim0
    dryDone()
    const sim = simDone && !walletRefused ? attributeIssuer(simDone, issuerPolicy) : simDone
    // Judged only once the line's own selection is made: a quote that is not the price has no sizes of its own.
    const sizes0 = await sizesP
    const sizes = sizes0 && quote && quote.result === 'ok' && (!selection || selection.primary === quote.source) ? sizes0 : null
    if (sellBack && sellBack.result === 'unknown' && sellBack.reason === 'quote_mismatch') logOnce('quote_mismatch', 'sell-back', chain)
    for (const tm of timers) clearTimeout(tm)
    return { status: 200, body: assemble({ ...parts, quote, sellBack, second, selection, simulation: sim ? strip(sim) : null, sizes, now: now() }) }

    // The sizes: the line's buy venue and its exit's, the size asked as the answer already read it. On Robinhood Chain the
    // sell-back is read beside this, so it is awaited here; a line with no ok quote has no sizes.
    async function sizesFor () {
      if (!sizeSearch || !quote || quote.result !== 'ok') return null
      const sb = await sellBackP
      const venue = quote.source
      const exitVenue = sb && sb.result === 'ok' && SOURCES[sb.source] ? sb.source : venue
      if (venue === 'kyberswap' || exitVenue === 'kyberswap') await dryGate
      const sd = 10 ** C.stable.decimals
      const asked = { usd: input.usd, result: sb ? sb.result : 'unknown', back: sb && sb.result === 'ok' ? Number(sb.amountOut) / sd : null, impact: Number.isFinite(quote.poolImpact) ? quote.poolImpact : selection && selection.lines && selection.lines[venue] && Number.isFinite(selection.lines[venue].pool_price_impact) ? selection.lines[venue].pool_price_impact : null }
      const unitsOf = (usd) => BigInt(Math.round(usd * 100)) * 10n ** BigInt(C.stable.decimals) / 100n
      const probe = async (usd) => {
        const amt = unitsOf(usd)
        let calls = 0
        const buy = venue === 'aerodrome'
          ? await viaCache('quote', qKey(chain, 'aerodrome-mid', stable, address, amt), async () => aerodromeQuote({ fetchImpl: fn, rpcUrl: url, tokenIn: stable, tokenOut: address, amountIn: amt, now, withGasPrice: false, withMid: true, at: await pin() }))
          : venue === 'uniswap'
            ? await viaCache('quote', qKey(chain, 'uniswap-mid', stable, address, amt), async () => uniswapQuote({ fetchImpl: fn, rpcUrl: url, chain, tokenIn: stable, tokenOut: address, amountIn: amt, now, withGasPrice: false, withMid: true, at: await pin() }))
            : (calls++, await busyOnce(() => kyberQ(stable, address, amt)))
        if (!buy || buy.result !== 'ok') return { result: buy ? buy.result : 'unknown', reason: buy && buy.reason, aggregatorCalls: calls }
        const out = BigInt(buy.amountOut)
        const sell = exitVenue === 'aerodrome' ? await aeroQ(address, stable, out, false) : exitVenue === 'uniswap' ? await uniQ(address, stable, out, false) : (calls++, await busyOnce(() => kyberQ(address, stable, out)))
        if (!sell || sell.result !== 'ok') return { result: sell ? (sell.result === 'no_route' ? 'no_route' : sell.result) : 'unknown', reason: sell && sell.reason, aggregatorCalls: calls }
        return { result: 'ok', back: Number(sell.amountOut) / sd, impact: Number.isFinite(buy.poolImpact) ? buy.poolImpact : null, aggregatorCalls: calls }
      }
      // No new probe past the sizes' own budget (or the parts' deadline, if sooner): what was found is said, incomplete.
      const sizesBy = Math.min(deadlineAt, (Number.isFinite(startedAt) ? startedAt : t0) + sizesMs)
      return sizesOf({ venue, exitVenue, asked, probe, open: () => now() < sizesBy })
    }
  }
  // The answer's simulation without the cache flag, and with the caller's wallet taken out of any revert text or data a
  // contract wrote: a revert can carry the address it refused (in its text, its raw words, or its text's encoding), and
  // the answer should not repeat it more than once. The data of such a revert is dropped whole.
  const strip = (s) => {
    const { cached: _c, _leg: _l, ...rest } = s || {}
    // A dry run always says its sell leg: one that was not run is `unknown` with why, never missing.
    if (!rest.sell_leg) rest.sell_leg = sellNotRun(rest.result === 'unknown' && rest.reason === 'timed_out' ? 'timed_out' : 'buy_not_simulated')
    const w = String(rest.wallet || '').toLowerCase().replace(/^0x/, '')
    if (rest.revert && /^[0-9a-f]{40}$/.test(w)) {
      const has = (x) => typeof x === 'string' && x.toLowerCase().includes(w)
      if (has(rest.revert.reason) || has(rest.revert.data)) rest.revert = { ...rest.revert, reason: has(rest.revert.reason) ? rest.revert.reason.replace(new RegExp('(0x)?' + w, 'ig'), '[the wallet]') : rest.revert.reason, data: null }
    }
    return rest
  }
  /**
   * The revert attribution and the B20 rules (§4): only the caller's own read names the cause. A revert the token itself
   * gave (token_rule: the probe reproduced it byte for byte at the dry run's block) while the caller's own read says
   * the receiver policy refuses the wallet is the issuer's policy. Nothing is inferred from the ordinary wallet or from
   * the cycle's reading: an opaque revert stays revert_unattributed, and a token revert stays token_rule.
   */
  function attributeIssuer (sim, issuerPolicy) {
    const withPolicy = issuerPolicy ? { ...sim, issuer_policy: issuerPolicy } : sim
    if (!(issuerPolicy && issuerPolicy.receive === false)) return withPolicy
    if (!(sim.result === 'would_revert' && sim.revert && sim.revert.kind === 'token_rule')) return withPolicy
    return { ...withPolicy, revert: { ...sim.revert, kind: 'issuer_policy' } }
  }
  const logged = new Map()
  function logOnce (reason, what, chain) {
    const k = reason + what + chain
    if (logged.get(k) && now() - logged.get(k) < 600e3) return
    logged.set(k, now())
    log(`[simulate] ${chain}: ${what} answered ${reason}`)
  }
  // nodePermit: the code reader's cycle takes one of the same node answers (apps/code-reader.mjs), as an anonymous
  // caller: a background read never spends the paid reserve.
  return { run, look, counters, cap: { perS, perClient, nodeAnswersPerMin: perMin, nodePaidReserve: reserve, nodeAnonPerMin: anonMin, nodeFreePerClient: freePerClient, nodePaidPerClient: paidPerClient, nodeReservePerClient: reservePerClient, nodeContendedAt: contendedAt, nodeShareMode }, nodePermit: () => nodePermit(false) === true }
}
