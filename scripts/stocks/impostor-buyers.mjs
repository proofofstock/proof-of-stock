// scripts/stocks/impostor-buyers.mjs: who bought the fake. For each look-alike on the impostor list
// (scripts/stocks/impostor-list.mjs) that trades in a DEX pool, how many distinct wallets bought it and how many dollars
// they paid, read from the chain itself. The Impostor Report (/impostors) shows it per case: "N wallets bought this fake
// for $X" (owner, 08.12: a case where someone nearly bought a fake is worth ten methodology posts).
//
// A companion step of the hourly impostor run (deployment/systemd/stp-impostors.service), after the list is written.
//
// What a buy is, read from logs and receipts only:
//   1. The look-alike's own Transfer logs (eth_getLogs, every listed look-alike of the chain in one filter, in chunks of
//      ADDRESS_CHUNK addresses) over a window of blocks.
//   2. A sender is a POOL of that look-alike when its token0() and token1() name the look-alike and another token AND
//      one of the chain's known factories (onchain-pools.mjs ONCHAIN factories: Uniswap v3 and the concentrated-
//      liquidity forks) returns that very address for those tokens and its fee() or tickSpacing(): a contract that
//      merely answers token0() is not a pool, so nobody can plant buys by deploying one. Or it is the chain's Uniswap
//      v4 PoolManager. Asked once per sender and remembered (a pool by its address, anything else by a keyed hash).
//      A v2 pair (Uniswap v2, Aerodrome's volatile and stable pools: onchain-pools.mjs V2_FACTORIES) is a pool the same
//      way: its factory() is a known v2 factory whose getPair (or getPool with the pool's own stable()) returns it (11.12:
//      look-alikes on Base had v2 pools whose buys were never read).
//      ⚠ A pool of another factory (a launchpad's own curve) is not read: those buys are missed, not guessed.
//   3. A transaction where a pool sent the look-alike out is read whole (its receipt). The BUYER is the address that
//      ends the transaction holding the most of the look-alike it did not hold before (net of every Transfer in it),
//      leaving out the pools, the PoolManager, the token itself and the zero address. So a router or an aggregator
//      that passes the token on nets zero and is never the buyer; the wallet it hands the token to is.
//   4. It is a buy only when the pool was PAID in the same transaction: the pool's other token flowed into the pool
//      (v3), or a quote asset flowed into the PoolManager, or the transaction carried native ETH (v4). A liquidity
//      withdrawal sends the look-alike out of the pool too, but the pool pays out its other side as well: not a buy.
//      A sell, a plain transfer and a mint never have a pool sending the look-alike: not a buy.
//      ⚠ THE v4 PoolManager IS ONE CONTRACT FOR EVERY POOL: what flowed into it in a transaction belongs to every swap
//      in it. A v4 buy is counted only when the transaction holds exactly ONE PoolManager Swap event; a route through
//      several v4 pools (or two look-alikes at once) is left out and counted as ambiguous in the journal, never guessed.
//   ⚠ A BUY IS A TRANSACTION, NOT A PERSON'S LOSS: a bot, a wash trade or an MEV round trip whose wallet ends up holding
//      the look-alike counts like anyone in `buyers`, `buys` and `usd_spent`; only the deployer's own buys are left out.
//      So a second count is published beside it (11.12): of those wallets, the likely real buyers, no round trip, no bot,
//      not the creator's (scripts/stocks/impostor-honest.mjs says how and why), and the dollars only they paid. Sales are
//      read from the same Transfer logs (a pool received the look-alike), so they cost no call but a block time.
//   5. The DEPLOYER's own buys are left out (the transaction's sender or the buyer is the deployer the token dataset
//      names in impostors.json). Its address is read, never written by this step.
//   6. Dollars: what was paid into the pool in a quote asset the chain's pool reader knows (onchain-pools.mjs ONCHAIN
//      symbols): a dollar stable at $1, WETH and native ETH at the ETH price of the chain's deepest WETH/stable Uniswap
//      v3 pool, read at the run's block. A buy from a factory pool paid in anything else counts as a buy and a buyer,
//      with no dollars (`unpriced_buys`); a v4 buy is seen only through a quote asset or native ETH paid in.
//      ⚠ The ETH price is the run's, not the buy's: an old buy in ETH is valued at today's ETH.
//
// The CREATOR (11.12): the address that sent the transaction of the look-alike's first mint, which on Base is checked to
// be its creation block (its first block with code), read once from that transaction's receipt and kept in
// CREATORS_FILE beside the private state (an address: never published). The impostor list takes it as the deployer
// (impostor-list.mjs readCreators), so same_deployer_impostors counts look-alikes found by symbol or pool search too;
// here it starts the creator's wallets, which the likely-real count leaves out.
// ⚠ A STATE FROM BEFORE THE SECOND COUNT IS READ AGAIN FROM EACH LOOK-ALIKE'S FIRST BLOCK (HONEST_SCHEMA): the sales,
// the first mint and the creator's wallets are only in blocks already read. The first counts are not touched: a buy at or
// before the old cursor (`rescan_to`), paid by pools already known then (`rescan_pools`), is not counted or written to
// the ledger again (a buy through a pool found since, a v2 pair, is new to both); until the cursor passes it, the
// likely-real fields are null and the file says the look-alike is being re-read.
//
// Incremental: each look-alike keeps the last block read (its cursor); a run reads only the blocks after it, up to the
// head less CONFIRMATIONS. A new look-alike starts at its contract's first block (found by eth_getCode, on Base, whose
// node keeps old state) or at block 0 (Robinhood Chain, whose node gives 10,000,000 blocks of logs a call). A window is
// committed whole or not at all: a failed RPC call (every node of the chain tried in turn, rpcUrls()) leaves the cursor,
// the counts and the published file as the last good run left them. A run stops at its budget (calls and time) and the
// next one carries on, so the first runs are the backfill; `--backfill` lifts the budget for a one-off run by hand.
//
// ⚠ NO BUYER ADDRESS IS EVER WRITTEN WHERE IT IS PUBLISHED. The published file, <root>/stock-peg/impostor-buyers.json,
//   holds counts, dollars and times per look-alike (keyed by the look-alike's own, already public, address) and nothing
//   else: no buyer, no pool, no router, no deployer. Distinct buyers are counted through HMAC-SHA256 of the address
//   under a random salt, kept with the cursors in the PRIVATE STATE, which lives OUTSIDE our data root:
//   /var/lib/stp-impostor-buyers/<chain>/impostor-buyers.state.json (the chain's directory 0700, the file 0600; the
//   parent is 0755, the unit's mode for every directory it creates). The site runs as the
//   same user, so a mode alone would not keep it out: stp-web.service makes the directory inaccessible to it
//   (InaccessiblePaths), as it does the Telegram bot's. With the salt, a buyer's hash could be matched against the
//   public Transfer recipients; without it, it cannot. docs/legal.md says so.
// ⚠ THE BUYERS' ADDRESSES ARE KEPT, PRIVATELY (owner, 09.12: "we must write this down, priceless data"). Beside the
//   state, in the same 0700 directory, impostor-buyers.ledger.jsonl (0600) gets one line per purchase read: the chain,
//   the look-alike, the block, its time, the transaction, the buyer's and the sender's address as the public chain
//   shows them, what was paid and its dollars, and whether it was the deployer's own. Appended before the window's
//   counts are committed, so a crash between the two can repeat a line, never lose one: a reader takes (tx, token) as
//   the key. It is for research and safety work on our own server: never read by the site (the same InaccessiblePaths),
//   never published, never in a log line.
//
// A token the issuer or a co-issuer of the chain lists, read at the start of each run (readListed), is no look-alike:
// it is not read and its state is deleted, the filter the site applies at serve time (pre-merge audit, 08.12).
// ⚠ A CO-ISSUER LIST IS THE ONE THE SITE KEEPS (10.12). Dinari's list (Base, #423) is its factory on chain, two minutes and
//   two operators to read; the buyers had no reader for it and refused every Base run. So a co-issuer list is the one
//   stp-web keeps in STP_CO_ISSUERS_DIR (apps/stocks-co-issuers.mjs readKeptCoList), taken only while fresh, as the site
//   serves it; a list read here live (CO_LIST_READERS) is the fallback where one exists; neither refuses the run.
//
// Usage: node scripts/stocks/impostor-buyers.mjs --chain=base|robinhood [--root=<our data root>] [--state-dir=<dir>] [--backfill]
//   Env: STP_LOGS_RPC_<CHAIN> (a node for logs), STP_RPC_<CHAIN> (a node for calls); the public ones otherwise.
//        STP_CO_ISSUERS_DIR: where the site keeps its co-issuer lists (read only here).

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { isEntryPoint } from '../lib/invoked-directly.mjs'
import { installRpcUsage } from '../lib/rpc-usage.mjs'
import { dataRoot } from './data-roots.mjs'
import { ONCHAIN, V2_FACTORIES, SEL, call, args, encodeAggregate3, decodeAggregate3Result, priceFromSqrt, MULTICALL3, NOT_YET, NOT_YET_TRIES, NOT_YET_PAUSE_MS } from './onchain-pools.mjs'
import { encodeCalls, decodeBatch, bytesOf } from './text-batch.mjs'
import { ensureHonest, noteTrade, honestOf, salesIn, kinFrom, addKin, ROUND_TRIP_S, BOT_TRADES } from './impostor-honest.mjs'
import { MIRRORS } from './issuer-mirror.mjs'
import { logsRangeOf, RANGE_REFUSED } from './rpc-operators.mjs'
import { logsLimitsFor, windowOf } from './logs-limits.mjs'
import { V4_POOL_MANAGERS } from '../../apps/simulate/quote-kyberswap.mjs'
import { buyDays } from '../../apps/stocks-impostor-buyers.mjs'
import { CHAINS } from './stock-peg.mjs'
import { CO_ISSUERS } from '../../evm/core/stocks/issuers.mjs'
import { readOndo } from '../../evm/core/stocks/registries.mjs'
import { readKeptCoList } from '../../apps/stocks-co-issuers.mjs'

/** The co-issuer lists read live here when the site's kept one is not fresh: only the cheap ones (Ondo's CSV). */
export const CO_LIST_READERS = Object.freeze({ ondo: readOndo })

/**
 * What the site would never call a look-alike on this chain: every address on the issuer's own list and on each
 * co-issuer list of the chain, read now, the same lists apps/stocks-web.mjs publishedImpostors drops at serve time
 * (pre-merge audit, 08.12). A token listed since the look-alike list was built is not read, and its state goes. A list
 * that fails or comes back empty throws: with no list to check against nothing is read, as the site gives no list then.
 * A co-issuer list is the site's kept one while fresh (keptDir, see the header), else read live where a reader exists.
 * @returns {Promise<Set<string>>}
 */
export async function readListed (chain, { fetchImpl = fetch, primary = CHAINS[chain] && CHAINS[chain].read, chainId = CHAINS[chain] && CHAINS[chain].chainId, coIssuers = CO_ISSUERS[chain] || [], readers = CO_LIST_READERS, keptDir = process.env.STP_CO_ISSUERS_DIR || null, now = Date.now } = {}) {
  if (typeof primary !== 'function') throw new Error(`no issuer list reader for ${chain}`)
  const coList = (i) => {
    const kept = readKeptCoList(keptDir, chain, i, { chainId, now: now() })
    if (kept.records) return async () => kept.records
    if (typeof readers[i] === 'function') return readers[i]
    return `no fresh kept ${i} list (${kept.why}) and no reader for it on ${chain}`
  }
  const lists = [['issuer', primary], ...coIssuers.map((i) => [i, coList(i)])]
  const out = new Set()
  for (const [who, read] of lists) {
    if (typeof read !== 'function') throw new Error(typeof read === 'string' ? read : `no reader for the ${who} list on ${chain}`)
    const records = await read(fetchImpl, { chainId })
    const addrs = (Array.isArray(records) ? records : []).map((r) => low(r && r.address)).filter((a) => ADDR.test(a))
    if (!addrs.length) throw new Error(`the ${who} list on ${chain} came back empty`)
    for (const a of addrs) out.add(a)
  }
  return out
}

export const STATE_FILE = 'impostor-buyers.state.json'
export const PUBLIC_FILE = 'impostor-buyers.json'
/** The private ledger of purchases, with the buyers' addresses: beside STATE_FILE only, 0600 (see the header). */
export const LEDGER_FILE = 'impostor-buyers.ledger.jsonl'
/** Each look-alike's creator (an address), beside STATE_FILE only, 0600: read by the impostor list, never published. */
export const CREATORS_FILE = 'impostor-creators.json'
/** The state's version of the second count; a state below it is read again from each look-alike's first block. */
export const HONEST_SCHEMA = 1
/** Creators asked per run (one receipt each), at most; a first mint not answered is asked again, CREATOR_TRIES runs. */
export const CREATORS_PER_RUN = 20
const BASE_CREATION_BLOCKS_PER_RUN = 10
export const CREATOR_TRIES = 3
/** keccak256("Transfer(address,address,uint256)") */
export const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
export const CONFIRMATIONS = 64
export const ADDRESS_CHUNK = 100
export const MULTICALL_CHUNK = 200
/** One hourly run: at most this many RPC calls and this long, and this many new contracts' first blocks looked for. */
export const RUN_BUDGET = Object.freeze({ calls: 300, ms: 3 * 60e3, bisects: 8 })
export const BACKFILL_BUDGET = Object.freeze({ calls: 200_000, ms: 8 * 3600e3, bisects: Infinity })
export const PACE_MS = 250
/** A node's 429: the same node is asked again after each of these waits, then the next node (09.12). */
export const RATE_LIMIT_WAITS_MS = Object.freeze([2_000, 5_000])
/**
 * A node that still says 429 after every wait rests this long: the calls of the run go to the other nodes meanwhile, so
 * a node out of quota costs its waits once, not on every call (outside review, 09.12; as apps/b20-reader.mjs rests one).
 */
export const RATE_LIMIT_REST_MS = 60_000
/** dRPC's keyless endpoint: the issuer mirror's default logs node on Base (MIRRORS.base.rpc), after the host's own. */
export const BASE_LOGS_DRPC = 'https://base.drpc.org'
/** A look-alike's senders remembered as "not a pool", at most (past this they are asked again, which only costs calls). */
export const NON_POOLS_MAX = 20_000
/** Where the private state lives: outside the data root the site reads (see the header). */
export const STATE_ROOT = '/var/lib/stp-impostor-buyers'
/** keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)"), Uniswap v4 PoolManager. */
export const V4_SWAP = '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f'
/** Selectors a pool is checked with, besides token0/token1 (onchain-pools.mjs SEL). */
export const POOL_SEL = Object.freeze({ factory: 'c45a0155', fee: 'ddca3f43', tickSpacing: 'd0c93a7c', stable: '22be3de1' })
/** The reads asked of each unknown sender: token0, token1, factory, fee, tickSpacing, stable. */
export const SENDER_READS = 6
/** A window that brings more logs than this is halved (a backfill must not hold a whole busy history in memory). */
export const MAX_WINDOW_LOGS = 20_000
/**
 * Senders of a window whose kind (pool or not) is asked, at least, whatever the run's budget has left: a window too busy
 * to fit is cut at a block, or, when one block alone holds more, read with the senders that moved the look-alike most and
 * the rest counted as unchecked. Every run moves the cursor on (overnight audit of #418, 09.12: one block with thousands
 * of senders spent every run's budget, committed nothing and was booked as a good run).
 */
export const SENDERS_MIN = 200
/** The calls that asking n senders' kind takes: five reads each, then the factory's getPool for those that claim one. */
export const senderCalls = (n) => Math.ceil(n * SENDER_READS / MULTICALL_CHUNK) + Math.ceil(n / MULTICALL_CHUNK)

/** Distinct buyers kept per look-alike as hashes; past this a new buyer is counted without its hash (an upper bound). */
export const BUYERS_MAX = 50_000
/** A look-alike off the list this long is dropped from the state. */
export const ABSENT_PRUNE_MS = 30 * 864e5
/** Runs that reached no node for this long fail the unit, so its OnFailure alert fires. */
export const STALE_ALARM_MS = 6 * 3600e3
const TIMEOUT_MS = 30_000
const ADDR = /^0x[0-9a-f]{40}$/
const ZERO = '0x' + '0'.repeat(40)
const V3_FEES = [100, 500, 3000, 10000]
const TOO_MANY = /exceeds limit|too many|query returned more than|response size|range too large|block range|only \d+ are allowed|limit exceeded|request limit/i
// dRPC's refusal of a wide log range on Robinhood Chain (10.12), even when it comes with HTTP 500 (rpcClient reads the body).
const tooManyIn = (m) => TOO_MANY.test(m) || RANGE_REFUSED.test(m)

/**
 * Per chain: the widest log window a node gives with an address filter, and where a new look-alike starts.
 * Base: a keyless node serves logs 1,000 blocks a call (issuer-mirror.mjs); STP_LOGS_RANGE_BASE widens it for the
 * host's paid node (buysLogsRange). The public node refuses logs,
 * and keeps old state, so a contract's first block is found by eth_getCode. Robinhood: 10,000,000 blocks a call with an
 * address, and no old state, so a new look-alike is read from block 0.
 */
export const BUYS_CHAINS = Object.freeze({
  base: { logsRange: 1_000, start: 'code' },
  robinhood: { logsRange: 10_000_000, start: 'genesis' },
})

/** The log window of a chain: STP_LOGS_RANGE_<CHAIN> when the host sets one, else BUYS_CHAINS' (rpc-operators.mjs). */
export const buysLogsRange = (chain, env = process.env) => logsRangeOf(chain, BUYS_CHAINS[chain]?.logsRange, env)
/**
 * The widest log window one node of the chain is asked for: the host's own nodes (`wide`, rpcUrls) take the range the
 * host set; every other node, the chain's default. A wide window is never sent to a keyless node, which would refuse it
 * and spend the run's calls on halvings (outside review, 09.12). Either way no wider than the node's operator serves
 * (OPERATOR_LOGS_SPAN, 10.12): the keyed dRPC node takes Robinhood logs 100,000 blocks a call, while the chain's own
 * public node keeps 10,000,000, so a look-alike read from genesis still costs a few calls there, not a thousand. That
 * node also limits addresses times blocks (28.12), so for `addresses` contracts in one call the window is narrower.
 */
export function logsSpanOf (chain, wide, env = process.env) {
  const narrow = BUYS_CHAINS[chain]?.logsRange, w = buysLogsRange(chain, env), own = new Set(wide || [])
  return (url, addresses = 1) => windowOf(logsLimitsFor(chain, url, own.has(url) ? w : narrow), addresses)
}

/**
 * The nodes of a chain, in the order they are tried: for logs, and for every other call. A URL is never written down.
 * Base logs: the host's own nodes (the owner's keyed node, /etc/pos/rpc.env), then dRPC's keyless endpoint, then
 * publicnode, which answers a heavy eth_getLogs with 403 and is the last resort. No Tenderly gateway (owner, 09.12).
 */
export function rpcUrls (chain, env = process.env) {
  const m = MIRRORS[chain], o = ONCHAIN[chain]
  if (!m || !o) return { logs: [], calls: [], wide: [] }
  const uniq = (xs) => [...new Set(xs.filter(Boolean))]
  if (chain === 'base') {
    return {
      logs: uniq([env.STP_LOGS_RPC_BASE, env.STP_RPC_BASE, m.rpc, BASE_LOGS_DRPC, 'https://base-rpc.publicnode.com']),
      calls: uniq([env.STP_RPC_BASE || o.rpc, 'https://base-rpc.publicnode.com', m.rpc]),
      wide: uniq([env.STP_LOGS_RPC_BASE, env.STP_RPC_BASE]),
    }
  }
  return {
    logs: uniq([env[m.env], m.rpc, env[o.env]]),
    calls: uniq([env[o.env] || o.rpc, env[m.secondEnv], m.rpc]),
    wide: uniq([env[m.env], env[o.env]]),
  }
}

// ---- RPC

class RpcError extends Error { constructor (m, { tooMany = false, status = null, fitSpan = null } = {}) { super(m); this.tooMany = tooMany; this.status = status; this.fitSpan = fitSpan } }
/** A message with every URL in it replaced: a host's own node URL may carry a key, and Node's fetch errors quote it. */
export const redact = (m) => String(m).replace(/[a-z][a-z0-9+.-]*:\/\/[^\s'"()<>]+/gi, '<node>')
/** The run's budget is spent: stop between windows, nothing is wrong. */
export class BudgetOut extends Error {}

/**
 * A client that asks each node in turn until one answers. `budget` ({ calls, spent }) is shared by every call of a run;
 * `force` lets a call past it (the rest of a window already fitted to the budget).
 * ⚠ A 429 IS WAITED FOR; A 403 IS NOT A FAILURE (09.12). A node that says 429 is asked again after each of
 *   RATE_LIMIT_WAITS_MS before the next node is. A node that says 403 does not serve this kind of call (publicnode and a
 *   heavy eth_getLogs): it is not asked that method again by this client for the rest of the run (its other methods
 *   still are: outside review, 09.12), and its 403 is never the reason a call failed while another node gave a real one.
 * ⚠ A NODE THAT KEEPS SAYING 429 RESTS (outside review, 09.12): after its last wait it is not asked for
 *   RATE_LIMIT_REST_MS, while another node can be; with every node resting or refused, the resting ones are asked.
 * ⚠ A WIDE LOG WINDOW GOES TO THE HOST'S OWN NODE ONLY (outside review, 09.12): `spanOf(url, n)` is the widest eth_getLogs
 *   span a node is sent for n contracts. A node narrower than the window is skipped without a call; when no node took the window, the
 *   error is "too many" with `fitSpan`, the widest span a skipped node takes, and the caller narrows to it.
 */
export function rpcClient ({ fetchImpl, urls, budget, sleep, paceMs = PACE_MS, waits = RATE_LIMIT_WAITS_MS, restMs = RATE_LIMIT_REST_MS, now = () => Date.now(), spanOf = null }) {
  const refused = new Map() // node -> methods it answered 403 to: not a node for those, this run
  const restUntil = new Map() // node -> until when it rests after a 429 that outlasted every wait
  const refuses = (url, method) => Boolean(refused.get(url)?.has(method))
  const resting = (url) => { const t = restUntil.get(url); if (t == null) return false; if (now() >= t) { restUntil.delete(url); return false } return true }
  const spanOfCall = (method, params) => {
    if (method !== 'eth_getLogs' || !spanOf) return null
    const f = params && params[0], a = parseInt(f && f.fromBlock, 16), b = parseInt(f && f.toBlock, 16)
    return Number.isFinite(a) && Number.isFinite(b) && b >= a ? b - a + 1 : null
  }
  async function one (url, method, params) {
    const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!r || !r.ok) {
      // ⚠ A REFUSAL CAN COME WITH AN HTTP ERROR (10.12): dRPC answers a log range wider than it serves with HTTP 500 and a
      //   JSON-RPC error (code 22). Its words are read, so the window is narrowed; any other error answer stays as it was.
      let said = null
      if (r && typeof r.text === 'function') { try { const j = JSON.parse((await r.text()).slice(0, 16 * 1024)); if (j && j.error && j.error.message) said = redact(String(j.error.message)).slice(0, 200) } catch (_) {} }
      throw new RpcError(`answered ${r ? r.status : 'nothing'}` + (said ? ': ' + said : ''), { tooMany: Boolean(r && r.status === 413) || Boolean(said && tooManyIn(said)), status: r ? r.status : null })
    }
    const j = await r.json()
    if (j && j.error) { const m = redact(String(j.error.message || 'rpc error')).slice(0, 200); throw new RpcError(m, { tooMany: tooManyIn(m) }) }
    return j ? j.result : undefined
  }
  return async function ask (method, params, { force = false } = {}) {
    if (!urls.length) throw new RpcError('no node for this chain')
    let tooMany = false, last = null, forbidden = 0, fitSpan = null
    const span = spanOfCall(method, params)
    const open = urls.filter((u) => !refuses(u, method))
    forbidden = urls.length - open.length
    const awake = open.filter((u) => !resting(u))
    for (const url of (awake.length ? awake : open)) {
      if (span != null) {
        const cap = spanOf(url, [params[0].address].flat().length)
        if (Number.isInteger(cap) && cap > 0 && span > cap) { fitSpan = Math.max(fitSpan || 0, cap); continue }
      }
      for (let attempt = 0; ; attempt++) {
        if (!force && budget.spent >= budget.calls) throw new BudgetOut('call budget spent')
        budget.spent++
        try {
          const res = await one(url, method, params)
          if (paceMs > 0) await sleep(paceMs)
          return res
        } catch (e) {
          if (e && e.status === 403) { if (!refused.has(url)) refused.set(url, new Set()); refused.get(url).add(method); forbidden++; break }
          last = e
          if (e && e.tooMany) tooMany = true
          if (e && e.status === 429 && attempt < waits.length) { await sleep(waits[attempt]); continue }
          // A node of a public pool behind the one that named the head: the block is there a second later (onchain-pools.mjs
          // PIN_BEHIND says why). Asked again, NOT_YET_TRIES in all, before the next node.
          if (e && (e.status == null || e.status >= 500) && NOT_YET.test(String(e.message)) && attempt < NOT_YET_TRIES - 1) { await sleep(NOT_YET_PAUSE_MS); continue }
          if (e && e.status === 429) restUntil.set(url, now() + restMs)
          break
        }
      }
    }
    // The message names the method, never a node: a host's own URL may carry a key. A 403 is named only when every node
    // said it: then no node of the list serves this call.
    // A window too wide for every node that could take it: narrowed by the caller to the widest a skipped node takes.
    if (fitSpan != null) throw new RpcError(`${method}: the window is wider than the nodes left take`, { tooMany: true, fitSpan })
    if (!last) throw new RpcError(`${method}: no node serves it (${forbidden ? 'answered 403' : 'none asked'})`, { tooMany })
    throw new RpcError(`${method}: no node answered (${redact(String(last && last.message || last)).slice(0, 120)})`, { tooMany })
  }
}

const hex = (n) => '0x' + Number(n).toString(16)
const low = (s) => String(s || '').toLowerCase()
const topicAddr = (t) => (/^0x0{24}[0-9a-fA-F]{40}$/.test(String(t)) ? ('0x' + String(t).slice(26)).toLowerCase() : null)
const uintOf = (h) => { try { return BigInt(/^0x[0-9a-fA-F]*$/.test(String(h)) && String(h).length > 2 ? h : '0x0') } catch (_) { return 0n } }
const asAddr = (r) => (r && r.success && String(r.data).length >= 66 ? '0x' + String(r.data).slice(-40).toLowerCase() : null)
const asUint = (r) => (r && r.success && String(r.data).length >= 66 ? BigInt('0x' + String(r.data).slice(2, 66)) : null)
const round2 = (x) => Math.round(x * 100) / 100

/** Senders in one gas-limited read: the most whose six answers fit in what a node returns. */
const SENDERS_PER_READ = 100
const SENDER_ASKS = [SEL.token0, SEL.token1, POOL_SEL.factory, POOL_SEL.fee, POOL_SEL.tickSpacing, POOL_SEL.stable]
/**
 * What each sender says to SENDER_ASKS, in their order: [{ success, data }], or null for one that was not read: a call to it
 * burnt its gas, or gave more bytes than a number has. ⚠ Anyone can send a forged Transfer from a contract like that; in one
 * Multicall3 call it failed the others, run after run, and the chain's counts stood still (28.12). A node that takes no call
 * without a contract is read by Multicall3, as before.
 */
async function readSenders (ask, senders, block) {
  const out = []
  let limited = true
  while (out.length < senders.length) {
    const part = senders.slice(out.length, out.length + SENDERS_PER_READ)
    let ends = null
    if (limited) {
      try { ends = decodeBatch(await ask('eth_call', [{ data: encodeCalls(part, SENDER_ASKS) }, hex(block)], { force: true }), SENDER_ASKS.length) } catch (e) { if (e instanceof BudgetOut) throw e }
      if (!ends || !ends.length || ends.length > part.length) { ends = null; limited = false }
    }
    if (ends) { out.push(...ends.map((said) => (said.some((e) => e === 'burnt' || e === 'long') ? null : said.map((e) => ({ success: typeof e === 'object', data: bytesOf(e) ?? '0x' }))))); continue }
    const res = await multicallAt(ask, part.flatMap((a) => SENDER_ASKS.map((s) => call(a, s))), block, { force: true })
    out.push(...part.map((_, i) => res.slice(SENDER_ASKS.length * i, SENDER_ASKS.length * (i + 1))))
  }
  return out
}

async function multicallAt (ask, calls, block, { force = false } = {}) {
  const out = []
  for (let i = 0; i < calls.length; i += MULTICALL_CHUNK) {
    const part = calls.slice(i, i + MULTICALL_CHUNK)
    const res = decodeAggregate3Result(await ask('eth_call', [{ to: MULTICALL3, data: encodeAggregate3(part) }, hex(block)], { force }))
    if (res.length !== part.length) throw new RpcError('aggregate3: result count')
    out.push(...res)
  }
  return out
}

// ---- state

/** The private state; a fresh one (with a new salt) when there is none. null when the file is there but unreadable. */
export function readState (dir, chain) {
  const f = path.join(dir, STATE_FILE)
  let text
  try { text = fs.readFileSync(f, 'utf8') } catch (e) {
    if (e && e.code === 'ENOENT') return { schema: 1, chain, salt: crypto.randomBytes(32).toString('hex'), tokens: {}, quote_decimals: {}, scanned_target: null, last_ok_at: null, last_error: null }
    return null
  }
  try {
    const j = JSON.parse(text)
    if (j && j.schema === 1 && j.chain === chain && /^[0-9a-f]{64}$/.test(String(j.salt)) && j.tokens && typeof j.tokens === 'object') return { quote_decimals: {}, ...j }
  } catch (_) { /* fall through */ }
  return null
}

/** Past this size the whole ledger is not read for its keys (ledgerKeys); a reader takes (tx, token) as the key anyway. */
export const LEDGER_KEYS_MAX_BYTES = 256 * 1024 ** 2
/** Every key in the ledger; empty when there is none, null when it is too large to read whole. */
export function ledgerKeys (dir) {
  const f = path.join(dir, LEDGER_FILE)
  try {
    if (fs.statSync(f).size > LEDGER_KEYS_MAX_BYTES) return null
    const have = new Set()
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) { try { const r = JSON.parse(line); if (r && r.tx) have.add(ledgerKey(r)) } catch (_) { /* a torn line */ } }
    return have
  } catch (_) { return new Set() }
}

/** A ledger line's key: one purchase of one look-alike per transaction (buyIn). */
export const ledgerKey = (r) => `${r.chain}:${r.tx}:${r.token}`
/** Past this size the ledger is told to health-check (it is never cut: owner, 09.12, the data is to be kept). */
export const LEDGER_ALERT_BYTES = 1024 ** 3

/**
 * Appends the window's purchases to the private ledger, the file 0600 in the state's own directory, and returns its
 * size after. `committed` is its size when the last window was committed (the state's ledger_bytes): anything after it
 * was written by a window that was not committed, so its keys are read and those rows are not written again. Nothing
 * is ever removed from the file. Throws when it cannot write: the window is then not committed, and is read again.
 */
export function appendLedger (dir, rows, committed = null, known = null) {
  const f = path.join(dir, LEDGER_FILE)
  let size = 0
  try { size = fs.statSync(f).size } catch (e) { if (!e || e.code !== 'ENOENT') throw e }
  // `known`: the keys of the whole file, while a look-alike is read again (ledgerKeys): a row already there is not written.
  if (known) rows = rows.filter((r) => !known.has(ledgerKey(r)))
  if (!rows.length) return size
  // A state without the mark (made before it, or started over), or a file shorter than the mark (restored from a
  // copy): nothing to compare against but the file's end, which is taken as committed.
  const from = Number.isInteger(committed) && committed >= 0 && committed <= size ? committed : size
  const have = new Set()
  if (size > from) {
    const fd = fs.openSync(f, 'r')
    try {
      const buf = Buffer.alloc(size - from)
      fs.readSync(fd, buf, 0, buf.length, from)
      for (const line of buf.toString('utf8').split('\n')) { try { const r = JSON.parse(line); if (r && r.tx) have.add(ledgerKey(r)) } catch (_) { /* a torn last line: its row comes again */ } }
    } finally { fs.closeSync(fd) }
  }
  const out = rows.filter((r) => !have.has(ledgerKey(r)))
  if (!out.length) return size
  fs.mkdirSync(dir, { recursive: true })
  // A torn last line from a crash is closed first, so the next row starts on a line of its own.
  let lead = ''
  if (size > 0) { const fd = fs.openSync(f, 'r'); try { const b = Buffer.alloc(1); fs.readSync(fd, b, 0, 1, size - 1); if (b[0] !== 0x0a) lead = '\n' } finally { fs.closeSync(fd) } }
  fs.appendFileSync(f, lead + out.map((r) => JSON.stringify(r)).join('\n') + '\n', { mode: 0o600 })
  if (known) for (const r of out) known.add(ledgerKey(r))
  try { fs.chmodSync(f, 0o600) } catch (_) { /* not ours to change: the unit still hides it from the site */ }
  return fs.statSync(f).size
}

export function writeState (dir, state) {
  fs.mkdirSync(dir, { recursive: true })
  const f = path.join(dir, STATE_FILE), tmp = `${f}.tmp-${process.pid}`
  fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 })
  fs.renameSync(tmp, f)
}

/** The keyed hash a buyer (or a non-pool sender) is remembered by: never the address. */
export const keyed = (salt, address) => crypto.createHmac('sha256', Buffer.from(salt, 'hex')).update(low(address)).digest('hex').slice(0, 32)

function freshToken () {
  return { start: null, cursor: null, pools: {}, non_pools: [], buyers: [], buyers_over_cap: 0, buys: 0, usd_spent: 0, unpriced_buys: 0, deployer_buys: 0, v4_ambiguous: 0, first_buy_at: null, last_buy_at: null, absent_since: null, wallets: {}, kin: [], wallets_over_cap: 0, first_mint: null, rescan_to: null }
}

/**
 * A state from before the second count (HONEST_SCHEMA): every look-alike with a first block is read again from it, with
 * its old cursor kept as `rescan_to` (see the header). Returns how many were set back. A fresh state needs nothing.
 */
export function migrateHonest (state) {
  if (state.honest_schema === HONEST_SCHEMA) return 0
  let n = 0
  for (const t of Object.values(state.tokens)) {
    ensureHonest(t)
    // Senders once judged "not a pool" are asked again: a v2 pair was one of them before v2 factories were known.
    t.non_pools = []
    if (t.start != null && Number.isInteger(t.cursor) && t.cursor >= t.start) { t.rescan_to = Math.max(t.rescan_to ?? -1, t.cursor); t.rescan_pools = Object.keys(t.pools || {}); t.cursor = t.start - 1; t.wallets = {}; t.kin = []; t.wallets_over_cap = 0; n++ }
  }
  state.honest_schema = HONEST_SCHEMA
  return n
}

/** The creators kept privately: token → { creator, block, how }; empty when there is none (or it cannot be read). */
export function readCreators (dir, chain) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, CREATORS_FILE), 'utf8'))
    if (j && j.chain === chain && j.creators && typeof j.creators === 'object') return j.creators
  } catch (_) { /* none yet */ }
  return {}
}

export function writeCreators (dir, chain, creators) {
  fs.mkdirSync(dir, { recursive: true })
  const f = path.join(dir, CREATORS_FILE), tmp = `${f}.tmp-${process.pid}`
  fs.writeFileSync(tmp, JSON.stringify({ schema: 1, chain, creators }), { mode: 0o600 })
  fs.renameSync(tmp, f)
}

/** The known pool factories of a chain, by address: the concentrated-liquidity ones and the v2 ones. */
export function poolFactories (chain) {
  return new Map([...(ONCHAIN[chain]?.factories || []), ...(V2_FACTORIES[chain] || [])].map((f) => [f.address.toLowerCase(), f]))
}

/** The private state's directory must not be inside the data root the site reads: refuse one that is. */
export function stateDirProblem (stateDir, publicDir) {
  const s = path.resolve(stateDir), p = path.resolve(publicDir)
  const root = path.dirname(p) // <root> of <root>/stock-peg
  const inside = (a, b) => a === b || a.startsWith(b + path.sep)
  if (inside(s, root) || inside(s, p)) return `the private state ${s} is inside the data root ${root} that the site reads`
  return null
}

/** Make the private directory and keep it the owner's alone (systemd may create it with a wider mode). */
export function ensurePrivateDir (dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  try { fs.chmodSync(dir, 0o700) } catch (_) { /* not ours to change: the unit still hides it from the site */ }
}

// ---- reading the chain

/** The first block at which `address` has code: eth_getCode bisected between lo and hi. null when it has none at hi. */
export async function firstCodeBlock (ask, address, lo, hi) {
  const has = async (b) => { const c = await ask('eth_getCode', [address, hex(b)]); return typeof c === 'string' && c.length > 2 }
  if (!(await has(hi))) return null
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (await has(mid)) hi = mid; else lo = mid + 1
  }
  return lo
}

/**
 * Prices for the run: the quote assets' decimals and the ETH price, from the chain's deepest WETH/stable Uniswap v3 pool,
 * at `block`. Returns { usdOf(asset) → $ per whole token or null, decimals, weth }.
 */
export async function quotePrices (ask, chain, block, known = {}) {
  const cfg = ONCHAIN[chain]
  const assets = Object.keys(cfg.symbols)
  const weth = assets.find((a) => cfg.symbols[a] === 'WETH') || null
  const stables = assets.filter((a) => a !== weth)
  const decimals = { ...known }
  const ask1 = assets.filter((a) => decimals[a] == null).map((a) => ({ a, c: call(a, SEL.decimals) }))
  const pools = weth ? stables.flatMap((s) => V3_FEES.map((f) => ({ s, c: call(cfg.ethFactory, SEL.getPoolByFee, args.addr(weth), args.addr(s), args.uint(f)) }))) : []
  const r1 = await multicallAt(ask, [...ask1.map((x) => x.c), ...pools.map((x) => x.c)], block)
  ask1.forEach((x, i) => { const d = asUint(r1[i]); if (d != null && d <= 36n) decimals[x.a] = Number(d) })
  let ethUsd = null
  const found = pools.map((x, i) => ({ s: x.s, pool: asAddr(r1[ask1.length + i]) })).filter((x) => x.pool && x.pool !== ZERO && decimals[x.s] != null)
  if (found.length && decimals[weth] != null) {
    const bal = await multicallAt(ask, found.map((x) => call(x.s, SEL.balanceOf, args.addr(x.pool))), block)
    const best = found.map((x, i) => ({ ...x, depth: Number(asUint(bal[i]) ?? 0n) / 10 ** decimals[x.s] })).sort((a, b) => b.depth - a.depth)[0]
    if (best && best.depth > 0) {
      const r3 = await multicallAt(ask, [call(best.pool, SEL.slot0), call(best.pool, SEL.token0)], block)
      const s = asUint(r3[0]), t0 = asAddr(r3[1])
      if (s > 0n && t0) {
        const wethIs0 = t0 === weth
        const p = priceFromSqrt(s, wethIs0 ? decimals[weth] : decimals[best.s], wethIs0 ? decimals[best.s] : decimals[weth])
        const usd = wethIs0 ? p : 1 / p
        if (Number.isFinite(usd) && usd > 0) ethUsd = usd
      }
    }
  }
  const usdOf = (a) => (stables.includes(a) ? 1 : a === weth ? ethUsd : null)
  return { usdOf, decimals, weth, ethUsd }
}

/** Transfer logs of `tokens` in [from, to], every chunk of addresses; throws RpcError (tooMany when a node said so). */
async function transferLogs (askLogs, tokens, from, to) {
  const out = []
  for (let i = 0; i < tokens.length; i += ADDRESS_CHUNK) {
    const part = tokens.slice(i, i + ADDRESS_CHUNK)
    const logs = await askLogs('eth_getLogs', [{ address: part, topics: [TRANSFER], fromBlock: hex(from), toBlock: hex(to) }])
    if (!Array.isArray(logs)) throw new RpcError('eth_getLogs: not a list')
    out.push(...logs)
  }
  return out
}

/** A Transfer log of one of `tokens`, well formed, not removed: { token, from, to, value, block, tx, ts } or null. */
export function transferOf (l, tokens) {
  if (!l || l.removed || !Array.isArray(l.topics) || low(l.topics[0]) !== TRANSFER || l.topics.length !== 3) return null
  const token = low(l.address)
  if (!tokens.has(token)) return null
  const from = topicAddr(l.topics[1]), to = topicAddr(l.topics[2])
  const block = parseInt(l.blockNumber, 16)
  if (!from || !to || !Number.isFinite(block) || !/^0x[0-9a-fA-F]{64}$/.test(String(l.transactionHash))) return null
  // A node that has no time for a log says 0 (Robinhood Chain's public node, 11.12): unknown, not 1970.
  const ts = l.blockTimestamp != null ? parseInt(l.blockTimestamp, 16) : null
  return { token, from, to, value: uintOf(l.data), block, tx: low(l.transactionHash), ts: Number.isFinite(ts) && ts > 0 ? ts : null }
}

/**
 * The buy in one transaction, for one look-alike, from its receipt: { buyer, paid: [{ asset, raw }], native } or null.
 * `poolOf(address)` → { kind: 'pair', other } | { kind: 'v4' } | null for the look-alike's known pools; `quotes` the
 * chain's quote assets (asked of the PoolManager); `txValue()` the transaction's native value, asked only when needed.
 * Returns { ambiguous: true } for a v4 buy in a transaction with other than exactly one PoolManager Swap: what flowed
 * into the PoolManager cannot then be told apart between its swaps.
 */
export async function buyIn ({ receipt, token, poolOf, pm, quotes, txValue }) {
  const logs = (receipt.logs || []).filter((l) => l && !l.removed && Array.isArray(l.topics) && low(l.topics[0]) === TRANSFER && l.topics.length === 3)
  const moves = logs.map((l) => ({ asset: low(l.address), from: topicAddr(l.topics[1]), to: topicAddr(l.topics[2]), value: uintOf(l.data) })).filter((m) => m.from && m.to)
  const mine = moves.filter((m) => m.asset === token)
  const paying = [...new Set(mine.filter((m) => poolOf(m.from)).map((m) => m.from))]
  if (!paying.length) return null
  // Net of the look-alike per address: the buyer ends holding the most it did not hold before.
  const net = new Map()
  for (const m of mine) { net.set(m.from, (net.get(m.from) || 0n) - m.value); net.set(m.to, (net.get(m.to) || 0n) + m.value) }
  let buyer = null, best = 0n
  for (const [a, v] of net) {
    if (v <= 0n || a === ZERO || a === token || a === pm || poolOf(a)) continue
    if (v > best || (v === best && buyer && a < buyer)) { buyer = a; best = v }
  }
  if (!buyer) return null
  const inflow = (asset, into) => moves.filter((m) => m.asset === asset && m.to === into).reduce((s, m) => s + m.value, 0n) - moves.filter((m) => m.asset === asset && m.from === into).reduce((s, m) => s + m.value, 0n)
  const paid = []
  let native = 0n
  for (const p of paying) {
    const k = poolOf(p)
    if (k.kind === 'pair') { const v = inflow(k.other, p); if (v > 0n) paid.push({ asset: k.other, raw: v }) }
    else {
      let any = false
      for (const q of quotes) { const v = inflow(q, p); if (v > 0n) { paid.push({ asset: q, raw: v }); any = true } }
      if (!any) { const v = await txValue(); if (v > 0n) native += v }
    }
  }
  if (!paid.length && native === 0n) return null
  if (pm && paying.includes(pm)) {
    const swaps = (receipt.logs || []).filter((l) => l && !l.removed && low(l.address) === pm && Array.isArray(l.topics) && low(l.topics[0]) === V4_SWAP).length
    if (swaps !== 1) return { ambiguous: true }
  }
  return { buyer, sender: low(receipt.from), got: best, paid, native, pools: paying }
}

// ---- one run

/**
 * One run for a chain. `dir`: the PRIVATE state's directory. `list`: the impostor list's items ({ address, deployer }). Mutates and writes `state` after
 * every committed window. Returns a summary for the journal; never throws for an RPC failure (it is in the summary).
 */
export async function runBuyers ({ chain, dir, list, listed = new Set(), state, fetchImpl = fetch, env = process.env, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), budget: limits = RUN_BUDGET, paceMs = PACE_MS }) {
  const C = BUYS_CHAINS[chain]
  if (!C) throw new Error(`unknown chain ${chain}`)
  const urls = rpcUrls(chain, env)
  const budget = { calls: limits.calls, spent: 0 }
  const deadline = now() + limits.ms
  const ask = rpcClient({ fetchImpl, urls: urls.calls, budget, sleep, paceMs, now })
  const askLogs = rpcClient({ fetchImpl, urls: urls.logs, budget, sleep, paceMs, now, spanOf: logsSpanOf(chain, urls.wide, env) })
  const pm = V4_POOL_MANAGERS[chain] || null
  const items = (list || []).map((i) => ({ address: low(i && i.address), deployer: i && i.deployer ? low(i.deployer) : null, firstSeen: Date.parse(i?.first_seen_at) || 0 })).filter((i) => ADDR.test(i.address) && !listed.has(i.address))
  // A token an issuer lists is no look-alike: not read, and what was kept of it goes now, salt-hashed buyers too.
  let listedDropped = 0
  for (const a of Object.keys(state.tokens)) if (listed.has(a)) { delete state.tokens[a]; listedDropped++ }
  const deployerOf = new Map(items.map((i) => [i.address, i.deployer]))
  for (const i of items) if (!state.tokens[i.address]) state.tokens[i.address] = freshToken()
  for (const t of Object.values(state.tokens)) ensureHonest(t)
  const reread = migrateHonest(state)
  const keyOf = (a) => keyed(state.salt, a)
  // The deployer the token dataset names is the creator's, as is the creator read from the chain (below).
  for (const i of items) if (i.deployer) addKin(state.tokens[i.address], keyOf(i.deployer))
  // A look-alike off the list keeps its counts a while (the list can come back), then leaves the state.
  const onList = new Set(items.map((i) => i.address))
  let pruned = 0
  for (const [a, t] of Object.entries(state.tokens)) {
    if (onList.has(a)) { t.absent_since = null; continue }
    if (!t.absent_since) t.absent_since = new Date(now()).toISOString()
    else if (now() - Date.parse(t.absent_since) > ABSENT_PRUNE_MS) { delete state.tokens[a]; pruned++ }
  }
  const sum = { chain, tracked: items.length, progressed: false, senders_unchecked: 0, windows: 0, buys: 0, deployer_buys: 0, v4_ambiguous: 0, sales: 0, reread, rereading: 0, creators_found: 0, pruned, listed_dropped: listedDropped, calls: 0, bisected: 0, stopped: null, error: null }
  const known = poolFactories(chain)
  const creators = readCreators(dir, chain)
  // While a look-alike is read again, the ledger's keys, read once per run: a buy it holds is not written twice.
  let ledgerHave
  const rereadKeys = () => { if (!items.some((i) => state.tokens[i.address].rescan_to != null)) return null; if (ledgerHave === undefined) ledgerHave = ledgerKeys(dir); return ledgerHave }
  const buyerSets = new Map() // token -> Set of its buyer hashes, for this run
  const buyersOf = (token) => { if (!buyerSets.has(token)) buyerSets.set(token, new Set(state.tokens[token].buyers)); return buyerSets.get(token) }
  const save = () => writeState(dir, state)
  if (!state.created_at) state.created_at = new Date(now()).toISOString()
  // The ledger's committed size: a state without it takes the file as it stands, before any window of this run.
  if (!Number.isInteger(state.ledger_bytes)) { try { state.ledger_bytes = fs.statSync(path.join(dir, LEDGER_FILE)).size } catch (_) { state.ledger_bytes = 0 } }
  try {
    const head = parseInt(await ask('eth_blockNumber', []), 16)
    if (!(head > CONFIRMATIONS)) throw new RpcError('eth_blockNumber: no head')
    const target = head - CONFIRMATIONS
    const prices = await quotePrices(ask, chain, target, state.quote_decimals)
    state.quote_decimals = prices.decimals
    const quotes = Object.keys(ONCHAIN[chain].symbols)
    // New look-alikes: where to start.
    let bisects = 0
    for (const i of items) {
      const t = state.tokens[i.address]
      if (t.start != null) continue
      if (C.start === 'genesis') { t.start = 0; t.cursor = -1; continue }
      if (bisects >= limits.bisects || now() > deadline) continue
      bisects++
      const b = await firstCodeBlock(ask, i.address, 0, target)
      if (b == null) continue // no code yet at the run's block: asked again next run
      t.start = b; t.cursor = b - 1
      sum.bisected++
    }
    save()
    // Base already knows the first block with code. Look for direct creation without waiting for transfer history.
    if (chain === 'base') {
      sum.creation_blocks_failed = 0
      const byBlock = new Map()
      const newest = [...items].sort((a, b) => b.firstSeen - a.firstSeen)
      for (const i of newest) {
        const t = state.tokens[i.address]
        if (i.deployer || creators[i.address] || !Number.isInteger(t.start) || t.start <= 0 || t.creation_checked_at_block === t.start) continue
        if (!byBlock.has(t.start)) byBlock.set(t.start, [])
        byBlock.get(t.start).push(i.address)
      }
      for (const [block, addresses] of [...byBlock].slice(0, BASE_CREATION_BLOCKS_PER_RUN)) {
        if (now() > deadline || budget.calls - budget.spent <= BASE_CREATION_BLOCKS_PER_RUN) break
        let receipts
        try { receipts = await ask('eth_getBlockReceipts', [hex(block)]) } catch (_) { sum.creation_blocks_failed++; continue }
        if (!Array.isArray(receipts) || receipts.length === 0 || receipts.some((r) => parseInt(r?.blockNumber, 16) !== block)) {
          sum.creation_blocks_failed++
          continue
        }
        const creations = new Map(receipts.filter((r) => r.status === '0x1' && ADDR.test(low(r.contractAddress)) && ADDR.test(low(r.from))).map((r) => [low(r.contractAddress), low(r.from)]))
        let found = 0
        for (const address of addresses) {
          const creator = creations.get(address)
          if (creator) {
            creators[address] = { creator, block, how: 'creation' }
            addKin(state.tokens[address], keyOf(creator))
            found++
          }
        }
        if (found) writeCreators(dir, chain, creators)
        sum.creators_found += found
        for (const address of addresses) state.tokens[address].creation_checked_at_block = block
      }
      save()
    }
    // Creators: one receipt per look-alike whose first mint was read and whose creator is not kept yet (see the header).
    let askedCreators = 0
    for (const i of items) {
      const t = state.tokens[i.address], c = creators[i.address]
      if (c) { addKin(t, keyOf(c.creator)); continue }
      if (!t.first_mint || (t.creator_tries || 0) >= CREATOR_TRIES || askedCreators >= CREATORS_PER_RUN || now() > deadline) continue
      askedCreators++; t.creator_tries = (t.creator_tries || 0) + 1
      let r
      try { r = await ask('eth_getTransactionReceipt', [t.first_mint.tx]) } catch (e) { if (e instanceof BudgetOut) throw e; break }
      const from = low(r && r.from)
      if (!ADDR.test(from)) continue
      const how = low(r.contractAddress) === i.address || (C.start === 'code' && t.start === t.first_mint.block) ? 'creation' : 'first_mint'
      creators[i.address] = { creator: from, block: t.first_mint.block, how }
      addKin(t, keyOf(from)); sum.creators_found++
    }
    if (sum.creators_found) writeCreators(dir, chain, creators)
    // The host's range when it has its own node to send it to; the chain's default otherwise (outside review, 09.12).
    let span = urls.wide.length ? buysLogsRange(chain, env) : C.logsRange
    for (;;) {
      if (now() > deadline) { sum.stopped = 'time'; break }
      const open = items.filter((i) => { const t = state.tokens[i.address]; return t.start != null && t.cursor < target })
      if (!open.length) { sum.progressed = true; break }
      const from = Math.min(...open.map((i) => state.tokens[i.address].cursor)) + 1
      let to = Math.min(target, from + span - 1)
      // The logs, the window halved while a node says it is too large.
      let logs, inWindow
      for (;;) {
        inWindow = open.filter((i) => state.tokens[i.address].cursor < to).map((i) => i.address)
        try { logs = await transferLogs(askLogs, inWindow, from, to) } catch (e) {
          if (e instanceof RpcError && e.tooMany && to > from) {
            // Narrowed to what a node left takes, when the client says so; else halved.
            to = Number.isInteger(e.fitSpan) && e.fitSpan > 0 && e.fitSpan < to - from + 1 ? from + e.fitSpan - 1 : from + Math.floor((to - from) / 2)
            span = to - from + 1; continue
          }
          throw e
        }
        // Too many to hold for one window (a busy history in a backfill): halve it too.
        if (logs.length > MAX_WINDOW_LOGS && to > from) { to = from + Math.floor((to - from) / 2); span = to - from + 1; logs = null; continue }
        break
      }
      const tokenSet = new Set(inWindow)
      let moves = logs.map((l) => transferOf(l, tokenSet)).filter((m) => m && m.block >= from && m.block <= to && m.block > state.tokens[m.token].cursor)
      // Which senders are pools: known ones, then one multicall for the rest.
      const nonPools = new Map(inWindow.map((a) => [a, new Set(state.tokens[a].non_pools)]))
      const isPool = (token, a) => a === pm || Boolean(state.tokens[token].pools[a])
      const unknown = []
      const seen = new Set()
      for (const m of moves) {
        const k = m.token + ':' + m.from
        if (seen.has(k) || m.from === ZERO || m.from === m.token || isPool(m.token, m.from) || nonPools.get(m.token).has(keyed(state.salt, m.from))) continue
        seen.add(k); unknown.push(m)
      }
      // As many senders as the budget left has room for (half of it: the rest is for the receipts), SENDERS_MIN at least.
      // Senders left unasked, per look-alike: counted when the window is committed, so a window read again counts them once.
      const unchecked = new Map(), notRead = []
      const fit = Math.max(SENDERS_MIN, (() => { const r = Math.floor(Math.max(0, budget.calls - budget.spent - 2) / 2); let k = 0; while (k < unknown.length && senderCalls(k + 1) <= r) k++; return k })())
      if (unknown.length > fit) {
        unknown.sort((a, b) => a.block - b.block)
        const first = unknown[0].block, cut = unknown[fit].block
        if (cut > first) {
          // Whole blocks: the window ends before the first block that does not fit, and the rest is read next.
          to = Math.min(to, cut - 1)
          unknown.splice(0, unknown.length, ...unknown.filter((m) => m.block <= to))
        } else {
          // One block holds more senders than fit: it is read alone, with the senders that moved the look-alike most
          // (a pool moves it again and again, a forged sender once), and the others are counted as unchecked.
          to = first
          const moved = new Map()
          for (const m of moves) if (m.block === first) moved.set(m.token + ':' + m.from, (moved.get(m.token + ':' + m.from) || 0) + 1)
          const inBlock = unknown.filter((m) => m.block === first).sort((a, b) => moved.get(b.token + ':' + b.from) - moved.get(a.token + ':' + a.from))
          for (const m of inBlock.slice(fit)) unchecked.set(m.token, (unchecked.get(m.token) || 0) + 1)
          unknown.splice(0, unknown.length, ...inBlock.slice(0, fit))
        }
      }
      if (unknown.length) {
        // What each sender says it is, then whether the factory it names agrees: the factory's own getPool must return it.
        const said = await readSenders(ask, unknown.map((m) => m.from), target)
        const claims = unknown.map((m, i) => {
          const r = said[i]
          // Not read: not a pool as far as this window goes, not remembered as none, and counted (senders_unchecked).
          if (!r) { notRead.push(m); return { m, ok: false, unread: true } }
          const t0 = asAddr(r[0]), t1 = asAddr(r[1]), fac = asAddr(r[2])
          const f = fac ? known.get(fac) : null
          if (!(t0 && t1 && t0 !== t1 && (t0 === m.token || t1 === m.token) && f)) return { m, ok: false }
          // A v2 pair: getPair(token0, token1); Aerodrome's v2: getPool(token0, token1, the pool's own stable()).
          if (f.by === 'pair') return { m, ok: true, t0, t1, f, c: call(f.address, SEL.getPair, args.addr(t0), args.addr(t1)) }
          if (f.by === 'stable') {
            const st = asUint(r[5])
            if (st == null || st > 1n) return { m, ok: false }
            return { m, ok: true, t0, t1, f, c: call(f.address, SEL.getPoolByStable, args.addr(t0), args.addr(t1), args.uint(st)) }
          }
          const raw = asUint(r[f.by === 'fee' ? 3 : 4])
          if (raw == null) return { m, ok: false }
          const param = f.by === 'fee' ? args.uint(raw) : args.int(BigInt.asIntN(24, raw))
          return { m, ok: true, t0, t1, f, c: call(f.address, f.by === 'fee' ? SEL.getPoolByFee : SEL.getPoolBySpacing, args.addr(t0), args.addr(t1), param) }
        })
        const asks = claims.filter((x) => x.ok)
        const back = asks.length ? await multicallAt(ask, asks.map((x) => x.c), target, { force: true }) : []
        asks.forEach((x, i) => { x.ok = asAddr(back[i]) === x.m.from })
        for (const x of claims) {
          const t = state.tokens[x.m.token]
          if (x.ok) t.pools[x.m.from] = { kind: 'pair', other: x.t0 === x.m.token ? x.t1 : x.t0, dex: x.f.dexId, ...(x.f.by === 'pair' || x.f.by === 'stable' ? { v2: true } : {}) }
          else if (!x.unread && t.non_pools.length < NON_POOLS_MAX) { const h = keyed(state.salt, x.m.from); t.non_pools.push(h); nonPools.get(x.m.token).add(h) }
        }
      }
      // The transactions where a pool sent a look-alike out, fitted to the budget left: whole blocks, the first always.
      const buyTx = new Map() // tx -> { block, ts, tokens:Set }
      for (const m of moves) {
        if (!isPool(m.token, m.from)) continue
        const x = buyTx.get(m.tx) || { block: m.block, ts: m.ts, tokens: new Set() }
        x.tokens.add(m.token); buyTx.set(m.tx, x)
      }
      const room = Math.max(0, budget.calls - budget.spent - 2)
      const ordered = [...buyTx.entries()].sort((a, b) => a[1].block - b[1].block)
      // A sale's time is asked too where its log has none (Robinhood Chain's node): one block each, counted in the room
      // (an upper bound: only the sales of wallets that bought are asked).
      const saleBlocks = [...new Set(moves.filter((m) => m.ts == null && isPool(m.token, m.to)).map((m) => m.block))].sort((a, b) => a - b)
      const salesTo = (blk) => { let i = 0; while (i < saleBlocks.length && saleBlocks[i] <= blk) i++; return i }
      const upTo = (n) => n < ordered.length ? ordered[n][1].block - 1 : to
      const cost = (n) => n * (pm ? 2 : 1) + (ordered.some(([, x]) => x.ts == null) ? n : 0) + salesTo(upTo(n))
      if (cost(ordered.length) > room) {
        let k = 0
        while (k < ordered.length && cost(k + 1) <= room) k++
        const cutBlock = k < ordered.length ? ordered[k][1].block : null
        if (cutBlock != null && cutBlock > ordered[0][1].block) to = cutBlock - 1
        else if (cutBlock != null) to = ordered[0][1].block // the first block alone is over the room: it is read anyway
        // Sales alone over the room: the window stops before the first sale block that does not fit (one at least is read).
        const left = room - (cost(k) - salesTo(upTo(k)))
        if (salesTo(to) > Math.max(1, left)) to = Math.min(to, saleBlocks[Math.max(1, left)] - 1)
        if (to < from) to = from
      }
      const take = ordered.filter(([, x]) => x.block <= to)
      // The window's buys, gathered before anything is changed: a failure here commits nothing.
      const times = new Map()
      const found = []
      for (const [tx, x] of take) {
        const receipt = await ask('eth_getTransactionReceipt', [tx], { force: true })
        if (!receipt || receipt.status !== '0x1') continue
        let value = null
        const txValue = async () => { if (value == null) { const t = await ask('eth_getTransactionByHash', [tx], { force: true }); value = uintOf(t && t.value) } return value }
        for (const token of x.tokens) {
          const t = state.tokens[token]
          const b = await buyIn({ receipt, token, poolOf: (a) => (a === pm ? { kind: 'v4' } : t.pools[a] || null), pm, quotes, txValue })
          if (!b) continue
          if (b.ambiguous) { found.push({ token, ambiguous: true, block: x.block }); continue }
          let ts = x.ts
          if (ts == null) {
            if (!times.has(x.block)) { const blk = await ask('eth_getBlockByNumber', [hex(x.block), false], { force: true }); times.set(x.block, parseInt(blk && blk.timestamp, 16)) }
            ts = times.get(x.block)
          }
          found.push({ token, b, ts, tx, block: x.block })
        }
      }
      // The dollars of a buy, at the run's prices: null when an asset paid has no price.
      const usdOf = (b) => {
        let usd = 0
        for (const p of b.paid) {
          const px = prices.usdOf(p.asset), d = prices.decimals[p.asset]
          if (px == null || d == null) return null
          usd += Number(p.raw) / 10 ** d * px
        }
        if (b.native > 0n) { if (prices.ethUsd == null) return null; usd += Number(b.native) / 1e18 * prices.ethUsd }
        return usd
      }
      // A buy the first count already holds: read again for the second count only (migrateHonest). A buy through a v2
      // pair was never counted, whenever it was (the v2 factories came with the second count).
      // Counted before: in the old span, and paid by at least one pool the old count knew (one of rescan_pools, or the v4
      // PoolManager, never in t.pools). A transaction split between such a pool and a v2 pair found since was counted once
      // already, by its known leg: it is not counted again (its v2 leg's dollars stay out, so the first count leans low).
      // Only a buy paid by new pools alone is new.
      const counted = (token, block, b) => { const t = state.tokens[token]; if (t.rescan_to == null || block > t.rescan_to) return false; const was = new Set(t.rescan_pools || []); const ps = (b && b.pools) || []; return !ps.length || ps.some((p) => !t.pools[p] || was.has(p)) }
      // The window's sales and the creator's wallets, from the logs already read (scripts/stocks/impostor-honest.mjs).
      const sales = salesIn(moves.filter((m) => m.block <= to), isPool)
      const byToken = new Map()
      for (const m of moves) { if (m.block > to) continue; if (!byToken.has(m.token)) byToken.set(m.token, []); byToken.get(m.token).push(m) }
      const kinNext = new Map(), mintNext = new Map()
      for (const [token, ms] of byToken) {
        const t = state.tokens[token], tmp = { kin: [...t.kin] }
        const mint = kinFrom(ms, tmp, token, { isPool, keyOf, firstMint: t.first_mint })
        if (tmp.kin.length !== t.kin.length) kinNext.set(token, tmp.kin)
        if (mint) mintNext.set(token, mint)
      }
      // A sale's time, when its log had none, only for a wallet that bought the look-alike: only those are judged.
      const boughtHere = new Set(found.filter((x) => !x.ambiguous).map((x) => x.token + ':' + keyOf(x.b.buyer)))
      for (const x of sales) {
        if (x.ts != null) continue
        const h = keyOf(x.seller), w = state.tokens[x.token].wallets[h]
        if (!((w && w.nb > 0) || boughtHere.has(x.token + ':' + h))) continue
        if (!times.has(x.block)) { const blk = await ask('eth_getBlockByNumber', [hex(x.block), false], { force: true }); times.set(x.block, parseInt(blk && blk.timestamp, 16)) }
        const ts = times.get(x.block)
        x.ts = Number.isFinite(ts) && ts > 0 ? ts : null
      }
      // The private ledger first (see the header): written before anything is committed, so a failure here commits
      // nothing, and the window is read again.
      const ledgerSize = appendLedger(dir, found.filter((x) => !x.ambiguous && !counted(x.token, x.block, x.b)).map(({ token, b, ts, tx, block }) => {
        const dep = deployerOf.get(token), usd = usdOf(b)
        return { chain, token, block, at: Number.isFinite(ts) && ts > 0 && ts < 1e11 ? new Date(ts * 1000).toISOString() : null, tx, buyer: b.buyer, sender: b.sender, deployer: Boolean(dep && (b.buyer === dep || b.sender === dep)), got: String(b.got ?? ''), paid: b.paid.map((p) => ({ asset: p.asset, raw: String(p.raw) })), native: String(b.native), usd: usd == null ? null : round2(usd) }
      }), state.ledger_bytes ?? null, rereadKeys())
      // Commit the window.
      for (const m of notRead) if (m.block <= to) unchecked.set(m.token, (unchecked.get(m.token) || 0) + 1)
      for (const [token, n] of unchecked) { const t = state.tokens[token]; if (t.rescan_to != null && to <= t.rescan_to) continue; t.senders_unchecked = (t.senders_unchecked || 0) + n; sum.senders_unchecked += n }
      state.ledger_bytes = ledgerSize
      for (const [token, kin] of kinNext) state.tokens[token].kin = kin
      for (const [token, mint] of mintNext) state.tokens[token].first_mint = mint
      for (const x of sales) { noteTrade(state.tokens[x.token], keyOf(x.seller), 'sell', { ts: x.ts, block: x.block }); sum.sales++ }
      for (const { token, b, ts, ambiguous, block } of found) {
        const t = state.tokens[token]
        const again = counted(token, block, b)
        if (ambiguous) { if (!again) { t.v4_ambiguous = (t.v4_ambiguous || 0) + 1; sum.v4_ambiguous++ } continue }
        const dep = deployerOf.get(token)
        if (dep && (b.buyer === dep || b.sender === dep)) { if (!again) { t.deployer_buys++; sum.deployer_buys++ } continue }
        const h = keyed(state.salt, b.buyer)
        noteTrade(t, h, 'buy', { ts: Number.isFinite(ts) && ts > 0 ? ts : null, block, usd: usdOf(b) })
        if (again) continue
        const set = buyersOf(token)
        if (!set.has(h)) {
          if (set.size < BUYERS_MAX) { set.add(h); t.buyers.push(h) } else t.buyers_over_cap = (t.buyers_over_cap || 0) + 1
        }
        t.buys++; sum.buys++
        const usd = usdOf(b)
        if (usd != null) t.usd_spent = round2(t.usd_spent + usd); else t.unpriced_buys++
        const at = Number.isFinite(ts) ? new Date(ts * 1000).toISOString() : null
        if (at && (!t.first_buy_at || at < t.first_buy_at)) t.first_buy_at = at
        if (at && (!t.last_buy_at || at > t.last_buy_at)) t.last_buy_at = at
      }
      for (const a of inWindow) {
        const t = state.tokens[a]
        if (t.cursor < to) t.cursor = to
        if (t.rescan_to != null && t.cursor >= t.rescan_to) { t.rescan_to = null; delete t.rescan_pools }
      }
      sum.windows++
      sum.progressed = true
      save()
      if (budget.spent >= budget.calls) { sum.stopped = 'calls'; break }
    }
    state.scanned_target = target
    sum.rereading = items.filter((i) => state.tokens[i.address].rescan_to != null).length
    // A good run is one that moved a cursor on, or had nothing left to read: "as of" in the published file and the
    // stale alarm both rest on it, so a run that spent itself on one window and committed nothing is not one.
    if (sum.progressed) state.last_ok_at = new Date(now()).toISOString()
    state.last_error = null
  } catch (e) {
    if (e instanceof BudgetOut) { sum.stopped = 'calls'; if (sum.progressed) state.last_ok_at = new Date(now()).toISOString(); state.last_error = null } else {
      sum.error = String(e && e.message || e).slice(0, 200)
      state.last_error = { at: new Date(now()).toISOString(), message: sum.error }
    }
  }
  state.updated_at = new Date(now()).toISOString()
  save()
  sum.calls = budget.spent
  try { sum.ledger_bytes = fs.statSync(path.join(dir, LEDGER_FILE)).size } catch (_) { sum.ledger_bytes = 0 }
  return sum
}

/**
 * The published file: per look-alike with a pool, counts, dollars and times; the chain's totals. Built from the state
 * and the current list. ⚠ No address but the look-alike's own (the key): no buyer, no pool, no deployer.
 */
export function publicFile ({ chain, chainId = null, state, list, now = () => Date.now() }) {
  const items = {}
  const all = new Set()
  const totals = { lookalikes_bought: 0, buyers: 0, buys: 0, usd_spent: 0, unpriced_buys: 0, likely_real_buyers: 0, likely_real_buys: 0, likely_real_usd: 0, likely_real_unpriced_buys: 0, left_out: { creator: 0, bot: 0, round_trip: 0 }, rereading: 0 }
  const realAll = new Set()
  let backfilling = 0
  for (const i of list || []) {
    const a = low(i && i.address)
    const t = ADDR.test(a) ? state.tokens[a] : null
    if (!t) continue
    const complete = t.start != null && state.scanned_target != null && t.cursor >= state.scanned_target
    if (!complete) backfilling++
    const pools = Object.keys(t.pools || {}).length
    if (!pools && !t.buys) continue
    // The purchase days only, and only from a few wallets on (apps/stocks-impostor-buyers.mjs buyDays): the exact times stay
    // in the private state.
    const buyers = t.buyers.length + (t.buyers_over_cap || 0)
    // The second count (scripts/stocks/impostor-honest.mjs): null while the look-alike is read again for it.
    const h = t.rescan_to != null ? null : honestOf(t)
    const real = h ? { likely_real_buyers: h.wallets.size, likely_real_buys: h.buys, likely_real_usd: h.usd, likely_real_unpriced_buys: h.unpriced, left_out: h.excluded } : { likely_real_buyers: null, likely_real_buys: null, likely_real_usd: null, likely_real_unpriced_buys: null, left_out: null, rereading: true }
    items[a] = { buyers, buys: t.buys, usd_spent: round2(t.usd_spent), unpriced_buys: t.unpriced_buys, ...real, ...buyDays(buyers, t.first_buy_at, t.last_buy_at), pools, complete, ...(t.senders_unchecked ? { senders_unchecked: t.senders_unchecked } : {}) }
    if (h) {
      for (const x of h.wallets) realAll.add(x)
      totals.likely_real_buys += h.buys; totals.likely_real_usd += h.usd; totals.likely_real_unpriced_buys += h.unpriced
      for (const k of Object.keys(totals.left_out)) totals.left_out[k] += h.excluded[k]
    } else totals.rereading++
    for (const h of t.buyers) all.add(h)
    if (t.buys) totals.lookalikes_bought++
    totals.buys += t.buys; totals.usd_spent += t.usd_spent; totals.unpriced_buys += t.unpriced_buys
  }
  totals.buyers = all.size + (list || []).reduce((s, i) => s + ((state.tokens[low(i && i.address)] || {}).buyers_over_cap || 0), 0)
  totals.usd_spent = round2(totals.usd_spent)
  totals.likely_real_buyers = realAll.size
  totals.likely_real_usd = round2(totals.likely_real_usd)
  return {
    generated_at: new Date(now()).toISOString(), chain, chain_id: chainId,
    as_of: state.last_ok_at || null, scanned_to_block: state.scanned_target ?? null,
    note: 'Buys of listed look-alikes read from the chain: a pool of a known factory (or the v4 PoolManager, one swap in the transaction) sent the look-alike out and was paid in the same transaction. buyers: distinct wallets that bought (the final recipient, never a router), the deployer\'s own buys left out; buys and usd_spent count every such buy, round trips included, and are not losses. likely_real_*: of those wallets, the ones with no round trip (bought and sold within ' + (ROUND_TRIP_S / 3600) + ' h), no bot pattern (a buy and a sale in one block, or more than ' + BOT_TRADES + ' trades) and not the creator\'s (its creation transaction\'s sender, the dataset\'s deployer, and wallets they sent the look-alike to); left_out says how many wallets each rule took; null while a look-alike is read again for it (rereading). Dollars: stables at $1, WETH and ETH at the run\'s ETH price. No address is published.',
    tracked: (list || []).length, backfilling, totals, items,
    // The private ledger's size in bytes, a number only, for health-check's threshold (LEDGER_ALERT_BYTES).
    ledger_bytes: Number.isInteger(state.ledger_bytes) ? state.ledger_bytes : null,
  }
}

/**
 * Why a run that reached the nodes still fails the unit: no cursor has moved, and nothing was left to read, for
 * STALE_ALARM_MS (since the last good run, or since the state was made). null when all is well. A run with an error has
 * its own alarm (below), on the same clock.
 */
export function noProgressAlarm (state, sum, { now = Date.now() } = {}) {
  if (sum.error || sum.progressed) return null
  const since = state.last_ok_at || state.created_at
  const t = Date.parse(since || '')
  if (Number.isFinite(t) && now - t <= STALE_ALARM_MS) return null
  return `no window read since ${since || 'ever'}: the runs reach the nodes but move no cursor on (${sum.stopped || 'no reason given'})`
}

export function writePublic (dir, obj) {
  fs.mkdirSync(dir, { recursive: true })
  const f = path.join(dir, PUBLIC_FILE), tmp = `${f}.tmp-${process.pid}`
  fs.writeFileSync(tmp, JSON.stringify(obj))
  fs.renameSync(tmp, f)
}

if (isEntryPoint(import.meta.url)) {
  // Every JSON-RPC call this run makes, by method, paid node or free (scripts/lib/rpc-usage.mjs): one [rpc-usage] line when it exits.
  installRpcUsage({ service: 'stp-impostors', script: 'impostor-buyers' })
  const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').slice(k.length + 3) || null
  const chain = arg('chain')
  if (!BUYS_CHAINS[chain]) { console.error(`[stock-impostor-buyers] --chain=${Object.keys(BUYS_CHAINS).join('|')}`); process.exit(2) }
  const dir = path.join(path.resolve(dataRoot(chain, { arg: arg('root') }) || '.'), 'stock-peg')
  const stateDir = path.resolve(arg('state-dir') || path.join(STATE_ROOT, chain))
  const backfill = process.argv.includes('--backfill')
  const problem = stateDirProblem(stateDir, dir)
  if (problem) { console.error(`[stock-impostor-buyers] ALARM ${chain}: ${problem}; nothing read, nothing written`); process.exit(1) }
  ensurePrivateDir(stateDir)
  let list
  try { list = JSON.parse(fs.readFileSync(path.join(dir, 'impostors.json'), 'utf8')) } catch (e) {
    console.error(`[stock-impostor-buyers] ALARM ${chain}: impostors.json unreadable (${e && e.code || 'parse'}); nothing read, nothing written`); process.exit(1)
  }
  const state = readState(stateDir, chain)
  if (!state) { console.error(`[stock-impostor-buyers] ALARM ${chain}: ${STATE_FILE} is there but unreadable; refusing to start over (the cursors and buyer hashes would be lost)`); process.exit(1) }
  let listed
  try { listed = await readListed(chain) } catch (e) {
    console.error(`[stock-impostor-buyers] WARN ${chain}: ${redact(e && e.message || e)}; no issuer list to check the look-alikes against, so nothing read, nothing written`)
    const ok = Date.parse(state.last_ok_at || '')
    if (state.last_ok_at && (!Number.isFinite(ok) || Date.now() - ok > STALE_ALARM_MS)) { console.error(`[stock-impostor-buyers] ALARM ${chain}: no run since ${state.last_ok_at}`); process.exitCode = 1 }
    process.exit()
  }
  // Only look-alikes no issuer lists now, the published file included (readListed above).
  const items = (Array.isArray(list.items) ? list.items : []).filter((i) => i && !listed.has(low(i.address)))
  const s = await runBuyers({ chain, dir: stateDir, list: items, listed, state, budget: backfill ? BACKFILL_BUDGET : RUN_BUDGET })
  writePublic(dir, publicFile({ chain, chainId: list.chain_id ?? null, state, list: items }))
  console.log('[stock-impostor-buyers] ' + JSON.stringify(s))
  const stalled = noProgressAlarm(state, s)
  if (stalled) { console.error(`[stock-impostor-buyers] ALARM ${chain}: ${stalled}`); process.exitCode = 1 }
  if (s.error) {
    console.error(`[stock-impostor-buyers] WARN ${chain}: ${s.error}; the counts stay as the last good run left them`)
    const ok = Date.parse(state.last_ok_at || '')
    if (!Number.isFinite(ok) || Date.now() - ok > STALE_ALARM_MS) { console.error(`[stock-impostor-buyers] ALARM ${chain}: no run reached a node since ${state.last_ok_at || 'ever'}`); process.exitCode = 1 }
  }
}
