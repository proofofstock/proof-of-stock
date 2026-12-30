// scripts/stocks/pool-sweep.mjs: look-alikes found by reading the chain itself: every token that ever got a pool.
//
// Why (08.12): another public checker catalogued an NVDA copy on Robinhood Chain that we never saw. It was launched
// through a launchpad on a Uniswap v4 hook, with one small pool. Our collector's dataset never recorded it, and the
// symbol sweep (symbol-sweep.mjs) never found it: DexScreener lists no pair for it, and GeckoTerminal's search for
// its symbol shows other pools on every page we read. A search finds what a provider ranks, so a quiet copy hides.
//
// The chain does not rank. A token anyone can buy has a pool, and a pool is born in an event of the contract that
// holds it: Uniswap v4's PoolManager emits Initialize(id, currency0, currency1, …); a v3 or concentrated-liquidity
// factory emits PoolCreated(token0, token1, …); a v2 factory PairCreated(token0, token1, …). The tokens are indexed
// topics, so reading those logs gives every token that has a pool, launchpad or not, with no provider in between.
//
// What a run does, per chain where it is on (POOL_SWEEP_ON; Base needs an RPC that serves eth_getLogs, see below):
//   - NEW POOLS FIRST (28.12, pool-ranges.mjs): each pool contract is read up to the head less CONFIRMATIONS before any
//     old pool is. A contract far behind starts that range FRESH_DAYS under the head; its older blocks, from its own cursor
//     up, get a part of every run (OLD_SHARE) and whatever the new pools leave. Every contract has a turn in every run, so
//     a long history on one never hides a new look-alike on another.
//   - Each window: eth_getLogs with the address and the creation topics, in windows of at most MAX_SPAN blocks; a window the node refuses as too large is halved, a 429 is
//     waited out (RETRY_429 times), any other failure ends the source for this run with its cursor where it was.
//   - Every token a window names that is not on the issuer's list and not already kept: symbol() and name() read on
//     chain (text-batch.mjs, at one block for a list; each call has a gas limit, so a token that burns its gas fails
//     alone and costs its list nothing). ⚠ THE TEXT COMES FROM THE CHAIN; a token the chain did not answer
//     is not kept, and its window is read again next run (the cursor does not pass it).
//   - Kept: only a token whose text resembles a listed one in any way (impostor.mjs resemblances(): the name kinds,
//     ticker included). The published rule decides later, in the impostor list, exactly as for every other source.
//   - The cursor moves past a window only once all of its tokens are read. A run stops at its budget (calls, reads
//     and HTTP requests of every kind) or its deadline, and the next run carries on.
//   - Contracts that go on from the same block are asked for in one log query, and windows with few pools share one read of
//     their tokens' text: an hour costs the node about what it did with one contract after another. A node that limits
//     addresses x blocks gets a window that much narrower (logs-limits.mjs), and its refusal for size only narrows it.
//     When a query or a read for several contracts fails for any other reason, each is asked alone in the same run, so
//     one never holds the others.
//   - A token one read did not answer while its neighbours were answered (a node's moment, a contract that broke the
//     batch) goes into a retry queue (state.retry) that every run reads first. A try counts only when the node answered
//     other reads in that run (an outage counts against no token; a listed token that is read tells one from the other);
//     after RETRY_TRIES the token is named given up in an ALARM and in state.given_up (post-deploy audit, 09.12: before
//     that, the cursor passed it and it was never read again). A token that was read but over the kept-token ceiling stays
//     queued and uses a try (the ceiling is an ALARM of its own). The queue turns every run (what was asked and stays goes
//     to the back) and holds at most RETRY_MAX (the oldest given up). After RETRY_EVERY_RUN tries a token is asked less
//     often: after 3, 6 and 12 runs, and each of these asks counts for the runs it waited, so it is given up after the same day.
//   - A token whose call failed under the gas limit is asked once more from the queue, alone and with all the gas: it may
//     only be costly, and a revert there is its own answer. What it did say (its name, say) is compared at once, and the
//     token is kept on it only when that alone puts it on the list (a strong kind): a ticker with a name that was not read
//     is most of a look-alike, and it was kept as a borrowed ticker for good (outside review, 28.12).
//   - A pool can be made for an address before its token is. One with no contract after its day in the queue is kept by
//     address (state.no_contract) and looked at once a day, the longest unasked first, at most NO_CONTRACT_PER_RUN in a run. One
//     that has a contract by then goes on like any other token. The run's summary says how many wait (no_contract).
//   - A block older than the head the pools were read up to is no answer (another node behind the same address may lag), and
//     a token that gives no byte at all has no contract there yet: both are "not read", and are asked again.
//   - first_seen_at is the time of the block whose log first named the token, read from the chain (asked only for a token
//     that resembles a listed one, inside the run's budget and deadline): a backfill that finds an old copy does not show
//     it as new this week. Since old pools are read after new ones, a kept token may turn up in an older pool later: it
//     then takes that pool's block, and its time once it is read (the time that is known stays until then).
//     A token whose block time the node does not give is kept with first_seen_at null and its pool_block, and a later run
//     fills the time; never the run's own time.
//   - The kept-token ceiling (POOL_MAX_TOKENS) stops the cursor: a window with a token over it is not passed, and the
//     source is named stuck (ALARM), so nothing over the ceiling is dropped without a word.
//
// ⚠ A token whose text resembles nothing when its pool is read is not kept, and it is not read again: a registry that
//   later lists a new stock does not re-check old pools. The symbol sweep and the collector still cover it.
// ⚠ Base: the public endpoint refuses eth_getLogs over any range ("request limit reached", 08.12). The sweep runs there
//   whenever STP_RPC_BASE names the host's own node, which serves logs (POS_POOL_SWEEP_BASE=0 turns it off).
//   ⚠ ON BY DEFAULT ON BASE SINCE 11.12. Flagging a new look-alike took hours on Base against under one on Robinhood
//   Chain, where this sweep runs: most Base flags came from the symbol sweep (a provider's search) and none from the
//   chain's own pool events. With it on, a look-alike that gets a pool is read by the next hourly run, as on Robinhood
//   Chain: the design delay is under an hour, CONFIRMATIONS blocks behind the head. The cost is small: Base mints a few
//   dozen pools an hour across these factories, and a window (MAX_SPAN) is longer than an hour.
//   A source with no cursor on Base starts START_LOOKBACK blocks under the head, not at its factory's first block: the
//   years before are the dataset's and the symbol sweep's, and the sweep is there for what is new.
// The v2 factories (onchain-pools.mjs V2_FACTORIES: Uniswap v2's PairCreated, Aerodrome's volatile and stable
// PoolCreated) are sources too (11.12): look-alikes on Base trade in v2 pairs.
//
// State: <root>/stock-peg/pool-tokens.json, written whole each time blocks are passed (a stopped run loses nothing it
// passed). What its ranges mean, and what a release before them does with the file: pool-ranges.mjs.
// Never on a request path: the impostor list's entry point calls it, on its hourly timer.
import fs from 'node:fs'
import path from 'node:path'
import { decodeText } from './text-evidence.mjs'
import { readTexts, MAX_PER_RUN } from './text-batch.mjs'
import { ONCHAIN, V2_FACTORIES, rpcUrlOf } from './onchain-pools.mjs'
import { redactUrls } from './rpc-operators.mjs'
import { logsLimitsFor, learnLimits, windowOf } from './logs-limits.mjs'
import { resemblances, RESEMBLANCE_KINDS, STRONG_RESEMBLANCE_KINDS } from '../../evm/core/stocks/impostor.mjs'
import { V4_POOL_MANAGERS } from '../../apps/simulate/quote-kyberswap.mjs'
import { chainsFor } from '../../evm/core/stocks/chains.mjs'
import { OLD_SHARE, workOf, groupsOf, passed, takeTurns, noteProgress, noteNoRun, noteTextReads, progressWords } from './pool-ranges.mjs'

export const POOL_FILE = 'pool-tokens.json'
/** keccak256 of each creation event's signature (pool-sweep.test.mjs recomputes them). */
export const TOPIC = Object.freeze({
  v4Initialize: '0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438', // Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)
  v3PoolCreated: '0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118', // PoolCreated(address,address,uint24,int24,address)
  clPoolCreated: '0xab0d57f0df537bb25e80245ef7748fa62353808c54d6e528a9dd20887aed9ac2', // PoolCreated(address,address,int24,address)
  aeroV2PoolCreated: '0x2128d88d14c80cb081c1252a5acff7a264671bf199ce226b53788fb26065005e', // PoolCreated(address,address,bool,address,uint256)
  v2PairCreated: '0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9', // PairCreated(address,address,address,uint256)
})
/** Which topics carry the two tokens: v4 puts the pool id first. */
const TOKENS_AT = Object.freeze({ [TOPIC.v4Initialize]: [2, 3], [TOPIC.v3PoolCreated]: [1, 2], [TOPIC.clPoolCreated]: [1, 2], [TOPIC.v2PairCreated]: [1, 2], [TOPIC.aeroV2PoolCreated]: [1, 2] })

/** The pool contracts of a chain: the v4 PoolManager, every factory the pool reader knows, and the v2 factories (onchain-pools.mjs). */
export function poolSources (chain) {
  const cfg = ONCHAIN[chain]
  if (!cfg) return []
  const out = []
  if (V4_POOL_MANAGERS[chain]) out.push({ id: 'uniswap-v4', address: V4_POOL_MANAGERS[chain], topics: [[TOPIC.v4Initialize]] })
  for (const f of cfg.factories || []) out.push({ id: f.dexId, address: f.address.toLowerCase(), topics: [[TOPIC.v3PoolCreated, TOPIC.clPoolCreated, TOPIC.v2PairCreated]] })
  for (const f of V2_FACTORIES[chain] || []) out.push({ id: f.dexId, address: f.address.toLowerCase(), topics: [[f.topic]] })
  return out
}

/** On by default where the public node serves logs; on Base whenever the host's own node is given (see the header). */
export const POOL_SWEEP_ON = Object.freeze({ robinhood: (env) => env.POS_POOL_SWEEP !== '0', base: (env) => env.POS_POOL_SWEEP !== '0' && env.POS_POOL_SWEEP_BASE !== '0' && Boolean(env.STP_RPC_BASE) })
export { START_LOOKBACK } from './pool-ranges.mjs'
/** The widest window asked for. Robinhood's public node allows 10,000,000 blocks with an address filter (08.12); a
 * tenth of that keeps one answer small. A busy window is cut further by MAX_WINDOW_LOGS and MAX_RESPONSE_BYTES. */
export const MAX_SPAN = Object.freeze({ robinhood: 1_000_000, base: 10_000 })
/** A window answering more logs than this is halved and asked again (pre-merge audit, 08.12): one answer stays bounded. */
export const MAX_WINDOW_LOGS = 2_000
/** An answer larger than this is not read: the window is halved instead (a node's own cap may be far above it). */
export const MAX_RESPONSE_BYTES = 4 * 1024 * 1024
/** Blocks under the head the sweep stops at, so a reorganised block is never the cursor's last word. */
export const CONFIRMATIONS = 64
/** One hourly run: at most this many eth_getLogs calls and this many token reads. A backfill run passes more. `old`: at
 * most this many of the calls go to old pools, so an hour of catching up asks the node, on average, about what it did
 * before old and new pools were read apart (28.12). Where the node limits addresses x blocks, this number and the token
 * reads decide together how long the old pools take. `requests`: at most this many HTTP requests of every kind, the text
 * reads and the splitting of those a token broke among them; about twice what a run needs that catches up. */
export const RUN_BUDGET = Object.freeze({ calls: 200, reads: 3_000, old: 40, requests: 600 })
/** The retry queue's part of a run's requests, and of its time: tokens that cannot be read never use up what new pools need. */
export const QUEUE_SHARE = 1 / 3
export const BACKFILL_BUDGET = Object.freeze({ calls: 5_000, reads: 400_000 })
export const PACE_MS = 250
export const RETRY_429 = 5
export const POOL_MAX_TOKENS = 50_000
/** The pool sweep's share of one stp-impostors run, over every chain the unit runs (post-deploy audit, 09.12; pre-merge
 * audit of #426): the unit runs each chain's list in turn under one TimeoutStartSec, so each chain where the sweep is on
 * gets an equal part (runDeadlineMs). Past its part a run stops, even inside a read, the cursor stays where the reads
 * ended, and the next run carries on. */
export const POOL_SWEEP_UNIT_MS = 8 * 60_000
/** The chains the unit runs, in its order (deployment/systemd/stp-impostors.service). */
// impostors, not peg: the sweep's unit walks pools to find look-alikes; pricing them is the recorder's job.
export const UNIT_CHAINS = chainsFor('impostors')
/** One chain's hourly deadline: the unit's share divided among the chains where the sweep is on. */
export const runDeadlineMs = (env = process.env) => Math.floor(POOL_SWEEP_UNIT_MS / Math.max(1, UNIT_CHAINS.filter((c) => POOL_SWEEP_ON[c] && POOL_SWEEP_ON[c](env)).length))
/** The deadline when a caller passes none: the whole share (one chain on). */
export const RUN_DEADLINE_MS = POOL_SWEEP_UNIT_MS
/** The by-hand backfill (--pool-backfill) runs outside the timer and may take longer. */
export const BACKFILL_DEADLINE_MS = 6 * 3600_000
/** Runs a token stays in the retry queue before it is named given up. Hourly: a day. */
export const RETRY_TRIES = 24
/** Tries that follow each other run after run; past them a token waits as many runs as it has tries (3, 6, 12). */
export const RETRY_EVERY_RUN = 3
/** At most this many retries read together per run, before the windows, and as many again one by one (see `failed`). */
export const RETRY_PER_RUN = 600
/** Tokens given up on that the state still names (state.given_up): the oldest go first. Whoever says that a token has no
 * pool must look here too: it has one, and its text was never read. */
export const GIVEN_UP_MAX = 10_000
/** Addresses that pools name and that had no contract after RETRY_TRIES runs: looked at again this often, at most so many in
 * one run (one read), and so many kept. Past that the one known longest goes, and the run says so (no_contract_dropped). */
export const NO_CONTRACT_EVERY_MS = 24 * 3600_000
export const NO_CONTRACT_PER_RUN = 300
export const NO_CONTRACT_MAX = 10_000
/** The retry queue's ceiling: past it the oldest entry is given up (counted in given_up, so an ALARM). */
export const RETRY_MAX = 5_000
/** Block-time reads that fail in one run before the run stops asking (a busy node is not hammered). */
export const BLOCK_TIME_FAILS = 3
/** Kept tokens without a block time whose time a run asks again, at most. */
export const TIME_FILL_PER_RUN = 50
const TIMEOUT_MS = 30_000
const ADDR = /^0x[0-9a-f]{40}$/
const ZERO = '0x' + '0'.repeat(40)
const TOO_MANY = /exceeds limit|too many|query returned more than|response size|range too large|block range|only \d+ are allowed|limit exceeded/i

/**
 * The saved state; a fresh one when there is no file yet. ⚠ null when the file is there but cannot be read: starting
 * again from the first block would give every kept token a new first_seen_at, so the run refuses instead and says so.
 */
export function readPoolState (dir) {
  const f = path.join(dir, POOL_FILE)
  let text
  try { text = fs.readFileSync(f, 'utf8') } catch (e) { if (e && e.code === 'ENOENT') return { cursors: {}, tokens: {}, retry: {} }; return null }
  try {
    const j = JSON.parse(text)
    if (j && typeof j === 'object' && j.tokens && typeof j.tokens === 'object' && j.cursors && typeof j.cursors === 'object') {
      if (!j.retry || typeof j.retry !== 'object') j.retry = {}
      return j
    }
  } catch (_) { /* fall through */ }
  return null
}

export function writePoolState (dir, state) {
  fs.mkdirSync(dir, { recursive: true })
  const f = path.join(dir, POOL_FILE), tmp = `${f}.tmp-${process.pid}`
  fs.writeFileSync(tmp, JSON.stringify(state)); fs.renameSync(tmp, f)
}

/** The two tokens a creation log names, lower case; none when the topics are not that shape. */
export function tokensOfLog (log) {
  const at = TOKENS_AT[log && log.topics && log.topics[0]]
  if (!at) return []
  return at.map((i) => log.topics[i]).filter((t) => /^0x0{24}[0-9a-fA-F]{40}$/.test(String(t))).map((t) => ('0x' + t.slice(26)).toLowerCase()).filter((a) => a !== ZERO)
}

/** The most of an error answer's body read for its JSON-RPC error. */
const ERROR_BODY_BYTES = 16 * 1024
class RpcError extends Error { constructor (m, code, status) { super(m); this.code = code; this.status = status } }

/** A node's own words, as text, with every URL in them redacted (a keyed URL carries its key), at most 200 characters. */
const nodeWords = (m) => redactUrls(String(m)).slice(0, 200)

async function rpc (fetchImpl, url, method, params) {
  const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (r.status === 429) throw new RpcError('429', 429, 429)
  // ⚠ A REFUSAL CAN COME WITH AN HTTP ERROR (10.12). dRPC answers a log range wider than it serves with HTTP 500 and a
  //   JSON-RPC error (code 22, "range over 100000 blocks is not supported"): its words are kept, so the window is narrowed
  //   (logs-limits.mjs; TOO_MANY for other words) instead of the source ending. A body that is no JSON-RPC error stays "answered <status>".
  if (!r.ok) {
    let said = null
    try { const j = JSON.parse(await cappedText(r, ERROR_BODY_BYTES)); if (j && j.error && j.error.message) said = j.error } catch (_) {}
    throw new RpcError(`answered ${r.status}` + (said ? ': ' + nodeWords(said.message) : ''), said ? said.code : null, r.status)
  }
  const j = JSON.parse(await cappedText(r, MAX_RESPONSE_BYTES))
  if (j && j.error) throw new RpcError(nodeWords(j.error.message || 'rpc error'), j.error.code, 200)
  return j.result
}

/** The body as text, refused past `cap` bytes ("response size over the cap", read as a window too large). */
async function cappedText (r, cap) {
  const said = Number(r.headers && typeof r.headers.get === 'function' ? r.headers.get('content-length') : NaN)
  if (Number.isFinite(said) && said > cap) throw new RpcError('response size over the cap', null, 200)
  if (!r.body || typeof r.body.getReader !== 'function') {
    const t = typeof r.text === 'function' ? await r.text() : JSON.stringify(await r.json())
    if (Buffer.byteLength(t) > cap) throw new RpcError('response size over the cap', null, 200)
    return t
  }
  const reader = r.body.getReader(), parts = []
  let n = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    n += value.byteLength
    if (n > cap) { try { await reader.cancel() } catch (_) {} throw new RpcError('response size over the cap', null, 200) }
    parts.push(value)
  }
  return Buffer.concat(parts.map((p) => Buffer.from(p))).toString('utf8')
}

/** Busy: an HTTP 429, or a JSON-RPC error with code 429 (some nodes answer 200 with that body). */
const isBusy = (e) => Boolean(e && (e.status === 429 || e.code === 429))

/**
 * One window of logs, narrowed while the node says it is too large: to the limit its refusal names (logs-limits.mjs), which
 * `limits` keeps for the windows after it, else (no limit named, or one too small to believe) by half. Returns { logs, to, calls }: `to` is the last block the logs cover
 * (may be below the asked end). Throws on anything else, a busy node after RETRY_429 waits, and a single block the node
 * still calls too large (the run's summary then names the source stuck); the error's `calls` says what was asked.
 */
export async function logsWindow ({ fetchImpl, url, source, from, to, sleep, paceMs = PACE_MS, limits = { span: Infinity, area: Infinity } }) {
  const addresses = [source.address].flat().length
  let end = to, calls = 0, waits = 0
  for (;;) {
    calls++
    try {
      const logs = await rpc(fetchImpl, url, 'eth_getLogs', [{ address: source.address, topics: source.topics, fromBlock: '0x' + from.toString(16), toBlock: '0x' + end.toString(16) }])
      if (!Array.isArray(logs)) throw new RpcError('no log list', null, 200)
      if (logs.length > MAX_WINDOW_LOGS && end > from) { end = from + Math.floor((end - from) / 2); await sleep(paceMs); continue }
      await sleep(paceMs)
      return { logs, to: end, calls }
    } catch (e) {
      if (isBusy(e) && waits < RETRY_429) { waits++; await sleep(paceMs * 8 * waits); continue }
      const named = learnLimits(limits, e && e.message, addresses)
      if (e && (named || TOO_MANY.test(e.message)) && end > from) {
        const fits = from + windowOf(limits, addresses) - 1
        end = named && fits < end ? fits : from + Math.floor((end - from) / 2)
        await sleep(paceMs); continue
      }
      if (e && typeof e === 'object') e.calls = calls
      throw e
    }
  }
}

/**
 * The part of a window a run can read in full: whole blocks, from the first, while their new tokens fit in `room`
 * reads (the first block always, however many it names, unless `must` is false). Returns { to, fresh }: `to` is the block
 * before the first one that does not fit. A window that fits is returned whole.
 */
export function fitWindow (logs, to, isNew, room, must = true) {
  const byBlock = new Map()
  for (const l of logs) {
    const b = parseInt(l.blockNumber, 16)
    if (!Number.isFinite(b)) return { to, fresh: [...new Set(logs.flatMap(tokensOfLog))].filter(isNew) }
    if (!byBlock.has(b)) byBlock.set(b, [])
    byBlock.get(b).push(l)
  }
  const fresh = new Set()
  const blocks = [...byBlock.keys()].sort((a, b) => a - b)
  for (let i = 0; i < blocks.length; i++) {
    const add = byBlock.get(blocks[i]).flatMap(tokensOfLog).filter((a) => isNew(a) && !fresh.has(a))
    const n = new Set(add).size
    if ((i > 0 || !must) && fresh.size + n > room) return { to: blocks[i] - 1, fresh: [...fresh] }
    for (const a of add) fresh.add(a)
  }
  return { to, fresh: [...fresh] }
}

/**
 * Read a chunk's text; what the reader did not answer (it returns fewer, or throws) is asked again in halves, down to single
 * tokens. Returns { evidence, broken, unreadable: [addresses no read answered], skipped: [addresses `stop` left unasked],
 * error, up }. `broken`: tokens whose own call failed while the node answered (`unread` in their evidence, text-batch.mjs);
 * nothing is split for them. All unreadable means the node, not a token, unless `up`: `known`, listed tokens, were asked and
 * one was read, so the node answers and the tokens are what cannot be read. ⚠ Without that, one unreadable token at the
 * head of a list was taken for an outage, run after run, and its contract never moved again (28.12); with one listed token
 * only, a listed token that cannot be read did the same. `cut`: whether the read that just failed was refused by the
 * run's own cap on requests: that says nothing about its tokens, so they are left unasked too.
 */
export async function readSplitting ({ part, read, sleep, paceMs = PACE_MS, stop = () => false, cut = () => false, known = [] }) {
  const evidence = new Map(), broken = new Map(), unreadable = [], skipped = []
  let error = null, up = false
  const nodeUp = async () => { for (const a of known) { if (up || cut()) break; try { up = (await read([a])).size > 0 } catch (_) {} } return up }
  const take = (ev) => { for (const [a, x] of ev) if (x.unread) { broken.set(a, x); up = true } else evidence.set(a, x) }
  const go = async (list) => {
    // Past the deadline no read is started: what is left is neither read nor unreadable, it waits for the next run.
    if (stop()) { skipped.push(...list); return }
    let ev
    try { ev = await read(list) } catch (e) { ev = new Map(); error = String(e && e.message || e).slice(0, 120) }
    take(ev)
    let left = list.filter((a) => !ev.has(a))
    if (!left.length) return
    if (cut()) { skipped.push(...left); return }
    if (list.length === 1) { if (list === part && !(await nodeUp()) && cut()) skipped.push(list[0]); else unreadable.push(list[0]); return }
    // Before splitting, stop early if the first try of a big chunk failed whole and a probe of one token fails too:
    // that is an outage, and halving it would only spend calls.
    if (!ev.size && list === part) {
      let probe
      try { probe = await read([list[0]]) } catch (_) { probe = new Map() }
      if (!probe.size) {
        if (cut() || (!(await nodeUp()) && cut())) { skipped.push(...list); return }
        if (!up) { unreadable.push(...list); return }
        unreadable.push(list[0])
      }
      take(probe)
      left = list.slice(1)
    }
    await sleep(paceMs)
    const mid = Math.ceil(left.length / 2)
    await go(left.slice(0, mid))
    if (mid < left.length) await go(left.slice(mid))
  }
  await go(part)
  return { evidence, broken, unreadable, skipped, error, up }
}

/** The read tokens whose chain text resembles a listed token, in one of `kinds`: address -> { symbol, name }. */
export function resemblingOf (evidence, registry, chain, kinds = NAME_KINDS) {
  const out = new Map()
  for (const [a, ev] of evidence) {
    const symbol = ev.symbol_return != null ? decodeText(ev.symbol_return) : null
    const name = ev.name_return != null ? decodeText(ev.name_return) : null
    if (symbol == null && name == null) continue
    if (!resemblances({ address: a, symbol, name }, registry, { chain }).hits.some((h) => kinds.has(h.kind))) continue
    out.set(a, { symbol, name })
  }
  return out
}

/**
 * Fold read tokens into the state: keep those whose chain text resembles a listed token. `seenAt(a)`: the ISO time of
 * the block whose log first named `a`, or null when the chain did not say: the token is kept all the same, with
 * first_seen_at null and its pool_block, and a later run fills the time (never the run's own time: a backfill must not
 * show an old copy as new). `sourceOf(a)`: the pool contract that named it. Returns { kept, capped, over }: `over`, the
 * resembling tokens the ceiling refused.
 */
export function keepResembling (state, evidence, registry, chain, nowIso, sourceOf, seenAt = () => nowIso, blockOf = () => null) {
  const tokens = state.tokens
  let kept = 0, capped = 0, count = Object.keys(tokens).length
  const over = []
  const src = typeof sourceOf === 'function' ? sourceOf : () => sourceOf
  for (const [a, t] of resemblingOf(evidence, registry, chain)) {
    if (tokens[a]) continue
    if (count >= POOL_MAX_TOKENS) { capped++; over.push(a); continue }
    const ev = evidence.get(a)
    tokens[a] = { symbol: t.symbol, name: t.name, text_from: 'chain', block_number: ev.block_number, pool_block: blockOf(a), first_seen_at: seenAt(a) || null, last_seen_at: nowIso, sources: [`pools:${src(a)}`] }
    kept++; count++
  }
  return { kept, capped, over }
}

/** The first block each token is named in, over a window's logs, and the source that named it there: address -> { block, id }. */
export function firstNamed (logs, idOf) {
  const out = new Map()
  for (const l of logs) {
    const block = parseInt(l.blockNumber, 16)
    if (!Number.isFinite(block)) continue
    for (const a of tokensOfLog(l)) if (!out.has(a) || block < out.get(a).block) out.set(a, { block, id: idOf(l) })
  }
  return out
}
const NAME_KINDS = new Set(RESEMBLANCE_KINDS), STRONG_KINDS = new Set(STRONG_RESEMBLANCE_KINDS)

/**
 * One pool sweep for a chain. Returns a summary for the journal. Never throws: a source that fails keeps its cursor,
 * and the next source still runs. `registry`: the issuer's records for the chain (read once by the caller).
 * `budget`: { calls, reads, old, requests } (no `requests`: no cap on them; `request_cap: true` in the summary when it
 * ended a part of the run, and what it left unasked is asked by the next one). `deadlineMs`: the run's wall-clock limit,
 * from its start (`deadline: true` in the summary when it ended the run). In the summary, a source's from and to are its
 * new pools', `old` its old ones', and `progress` says in words how far behind each source is. `stuck` names every source that failed without moving the range
 * it was reading, or stopped at the kept-token ceiling; `given_up` counts retries dropped after RETRY_TRIES: the entry
 * point raises an ALARM for both.
 */
export async function runPoolSweep ({ chain, dir, registry, fetchImpl: askNode = fetch, env = process.env, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  readEvidence = readTexts, budget = RUN_BUDGET, chainId = null, paceMs = PACE_MS, deadlineMs = RUN_DEADLINE_MS, split = readSplitting }) {
  if (!POOL_SWEEP_ON[chain] || !POOL_SWEEP_ON[chain](env)) return { chain, skipped: chain === 'base' ? 'Base needs STP_RPC_BASE serving eth_getLogs (and POS_POOL_SWEEP_BASE not 0)' : 'POS_POOL_SWEEP=0' }
  // ⚠ An empty registry is an issuer list that did not load, not a chain with no stocks: swept against it, every token
  //   would resemble nothing and the cursors would pass them for good.
  if (!Array.isArray(registry) || !registry.length) return { chain, done: false, error: 'the issuer list is empty or was not read: nothing swept, no cursor moved', stuck: [] }
  const state = readPoolState(dir)
  if (!state) return { chain, done: false, error: `${POOL_FILE} is there but cannot be read: nothing swept, the file left as it is`, stuck: [] }
  const startedAt = now()
  const { url, label } = rpcUrlOf(chain, env)
  // Each window at most what this node's operator serves (the host's own node also by STP_LOGS_RANGE_<CHAIN>), and what it
  // says in this run: the keyed drpc.org node refuses Robinhood logs over 100,000 blocks (10.12), and over 200,000
  // addresses x blocks (28.12), so a group's window is narrower the more contracts are in it (logs-limits.mjs).
  const limits = logsLimitsFor(chain, url, MAX_SPAN[chain] || 10_000, { own: label === 'custom', env })
  const regSet = new Set(registry.map((r) => String(r.address).toLowerCase()))
  const nowIso = new Date(startedAt).toISOString()
  const out = { chain, requests: 0, calls: 0, reads: 0, kept: 0, capped: 0, retried: 0, given_up: 0, sources: {}, done: true, stuck: [] }
  const save = (s) => { try { writePoolState(dir, { ...state, swept_at: nowIso }); return true } catch (e) { s.error = `state: ${String(e && e.message || e).slice(0, 120)}`; return false } }
  // A run that cannot start brings no contract nearer to the head: stp-health counts it (pool-ranges.mjs poolSweepHealth).
  const noHead = () => { if (noteNoRun(state, nowIso)) save({}) }
  // ⚠ EVERY request of the run goes through here, so the cap is a true one: a text read is several, and one token that
  //   cannot be read has its whole list asked again in halves. A request over the cap is not sent. What it was for is
  //   neither read nor failed: no cursor passes it, no try is counted, no source is stuck, and the next run asks again.
  const cap = budget.requests ?? Infinity
  let requestsTo = cap, partEnds = deadlineMs, refusedOwn = false
  const allow = (n, ms = deadlineMs) => { requestsTo = Math.min(cap, n); partEnds = ms; refusedOwn = false }
  /** Less a part of what is left of the cap (all of it when there is none). */
  const less = (part) => (cap === Infinity ? cap : cap - Math.floor((cap - out.requests) * part))
  const full = () => { const f = out.requests >= requestsTo; if (f) out.request_cap = true; return f }
  const fetchImpl = async (...a) => { if (full()) { refusedOwn = true; throw new Error("the run's requests are used up") } out.requests++; return askNode(...a) }
  let head
  try { head = parseInt(await rpc(fetchImpl, url, 'eth_blockNumber', []), 16) - CONFIRMATIONS } catch (e) { noHead(); return { ...out, done: false, error: `head: ${String(e.message).slice(0, 120)}` } }
  if (!(head > 0)) { noHead(); return { ...out, done: false, error: 'head: no block' } }
  if (chainId != null) {
    let id
    try { id = Number(await rpc(fetchImpl, url, 'eth_chainId', [])) } catch (e) { noHead(); return { ...out, done: false, error: `chain: ${String(e.message).slice(0, 120)}` } }
    if (id !== chainId) { noHead(); return { ...out, done: false, error: `the node is on chain ${id}, not ${chainId}: nothing swept` } }
  }
  const late = () => deadlineMs != null && now() - startedAt >= deadlineMs
  /** Past the time of this part of the run: the queue's own, else the deadline. */
  const overTime = () => partEnds != null && now() - startedAt >= partEnds
  const spent = () => out.calls >= budget.calls || out.reads >= budget.reads || overTime() || full()
  // A block's time, asked only for a token that resembles a listed one, within the run's budget and deadline. A success
  // is kept for the run; after BLOCK_TIME_FAILS failures the run stops asking. null: the token is kept without a time.
  const blockTimes = new Map()
  let timeFails = 0
  // `refused`: the node answered and gave no time for that block (a JSON-RPC error that is not "busy", or no block). A
  // network failure, an HTTP error or a 429 is the node, not the block: not a refusal (audit of #431, 09.12).
  const timeAsk = async (block) => {
    if (block == null) return { iso: null, refused: false }
    if (blockTimes.has(block)) return { iso: blockTimes.get(block), refused: false }
    if (timeFails >= BLOCK_TIME_FAILS || spent()) return { iso: null, refused: false }
    let iso = null, refused = false
    try {
      out.calls++
      const b = await rpc(fetchImpl, url, 'eth_getBlockByNumber', ['0x' + block.toString(16), false])
      const t = b && parseInt(b.timestamp, 16)
      if (Number.isFinite(t) && t > 0) iso = new Date(t * 1000).toISOString(); else refused = true
    } catch (e) { refused = Boolean(e instanceof RpcError && e.status === 200 && !isBusy(e)) }
    if (iso) blockTimes.set(block, iso); else timeFails++
    return { iso, refused }
  }
  const timeOf = async (block) => (await timeAsk(block)).iso
  // Queue a token. `counted`: one of its RETRY_TRIES is used (this run's read did not answer it while the node answered
  // others, or the ceiling held it). A new entry past RETRY_MAX gives up the oldest one, by the time it was first queued
  // (the queue turns, so its first key is not the oldest: audit of #426's delta) (given_up, an ALARM).
  const giveUp = (a) => {
    const { block, source, since, no_code: noCode } = state.retry[a]
    delete state.retry[a]
    // An address that never had a contract is no token that could not be read: anyone can make a pool for any address. It is
    // no ALARM, and it is looked at once a day from now on: its token may be made later than its pool.
    if (noCode) {
      if (!state.no_contract || typeof state.no_contract !== 'object') state.no_contract = {}
      state.no_contract[a] = { block, source, since, asked: nowIso }
      const kept = Object.keys(state.no_contract)
      if (kept.length > NO_CONTRACT_MAX) {
        delete state.no_contract[kept.reduce((x, y) => (String(state.no_contract[y].since) < String(state.no_contract[x].since) ? y : x))]
        out.no_contract_dropped = (out.no_contract_dropped || 0) + 1
        out.given_up++ // an ALARM: nobody looks at it any more
      }
      return
    }
    out.given_up++
    if (!state.given_up || typeof state.given_up !== 'object') state.given_up = {}
    state.given_up[a] = { block, source, at: nowIso }
    for (const k of Object.keys(state.given_up).slice(0, -GIVEN_UP_MAX)) delete state.given_up[k]
  }
  // One ask that was not answered: it counts for the runs the token waited for it, and says how long the next one waits.
  const countTry = (q) => { q.tries += q.gap ?? 1; q.gap = q.tries < RETRY_EVERY_RUN ? 1 : q.tries; q.wait = q.gap - 1 }
  const toRetry = (a, block, sourceId, counted) => {
    const prev = state.retry[a]
    if (!prev) {
      const keys = Object.keys(state.retry)
      if (keys.length >= RETRY_MAX) {
        let oldest = keys[0]
        // One with no contract goes before any token.
        for (const k of keys) if (Boolean(state.retry[k].no_code) !== Boolean(state.retry[oldest].no_code) ? state.retry[k].no_code : String(state.retry[k].since) < String(state.retry[oldest].since)) oldest = k
        giveUp(oldest)
      }
    }
    if (state.given_up) delete state.given_up[a]
    if (state.no_contract) delete state.no_contract[a]
    state.retry[a] = { ...prev, block: prev?.block ?? block ?? null, source: prev?.source ?? sourceId, tries: prev?.tries ?? 0, since: prev?.since ?? nowIso }
    if (prev && counted) countTry(state.retry[a])
  }
  const plain = new Set()
  // How the texts were read (text-batch.mjs).
  const stats = { program: 0, fallback: 0 }
  // Two listed tokens, far apart in the list: when a read fails, one of them that is read says that the node is up.
  const known = [...new Set([[...regSet][0], [...regSet].at(-1)])].filter(Boolean)
  // Read a list of tokens and keep the resembling ones. A token no read answered goes to the retry queue; one the
  // ceiling refuses too, only from the queue (in a window the cursor holds instead). Returns 'none' when nothing at all
  // was read (the node, not a token), 'cut' when the deadline or the cap on requests left some unasked, 'ok' otherwise.
  // `pin`: the block of these reads, asked for once. `whole`: a token alone, with all the gas (text-batch.mjs).
  const readAndKeep = async (list, blockIn, sourceIn, s, fromQueue, { pin = {}, whole = false } = {}) => {
    // A token given up on, or an address that waits for its contract, that a newer pool names again is still first seen in
    // its older pool.
    const older = (a) => { const g = state.given_up?.[a] ?? state.no_contract?.[a], b = blockIn(a); return g && g.block != null && (b == null || g.block < b) ? g : null }
    const from = new Map(list.map((a) => [a, older(a) ?? { block: blockIn(a), source: sourceIn(a) }]))
    const blockOf = (a) => from.get(a)?.block ?? null, sourceOf = (a) => from.get(a)?.source
    const r = await split({ part: list, read: (addresses) => readEvidence({ chain, chainId, addresses, fetchImpl, env, pin, whole, atLeast: head, stats }), sleep, paceMs, stop: () => overTime() || full(), cut: () => refusedOwn, known })
    if (!r.evidence.size && !r.skipped.length && !r.up) {
      if (fromQueue) for (const a of list) turned.add(a)
      s.error = `text: none of ${list.length} read${r.error ? ` (${r.error})` : ''}`; return 'none'
    }
    if (r.evidence.size || r.up) out.answered = true
    // A token whose own call failed: what it did say may put it on the list already. If not, it was not read, and it is asked
    // once from the queue with all the gas before a try counts. ⚠ A weak kind is no reason to keep it: the part that was not
    // read decides, and a kept token is never read again. One with no contract is not short of gas: it only waits.
    // An address of the daily look that has a contract now is a token like any other from here on, with its own day of tries.
    for (const [a, x] of [...r.evidence, ...r.broken ?? []]) if (!x.empty && state.retry[a]?.daily) state.retry[a] = { block: blockOf(a), source: sourceOf(a), tries: 0, since: nowIso }
    const said = resemblingOf(r.broken ?? new Map(), registry, chain, STRONG_KINDS), waits = new Set(r.skipped)
    for (const [a, x] of r.broken ?? []) {
      if (said.has(a)) r.evidence.set(a, x)
      else if (fromQueue && !whole && !x.empty && state.retry[a].failed !== 'all') { state.retry[a].failed = 'limit'; alone.push(a); waits.add(a) } else r.unreadable.push(a)
    }
    if (fromQueue) for (const a of list) if (!waits.has(a)) turned.add(a)
    out.reads += list.length - r.skipped.length
    out.unreadable = (out.unreadable || 0) + r.unreadable.length
    // A try counts only when this read answered others. When it answered none (the deadline cut it before one did), it is
    // the node or the tokens: decided at the end of the run, like a part no read answered (audit of #426's delta).
    const answeredHere = r.evidence.size > 0 || Boolean(r.up)
    for (const a of r.unreadable) {
      toRetry(a, blockOf(a), sourceOf(a), answeredHere)
      if (r.broken?.get(a)?.empty) state.retry[a].no_code = true; else if (r.broken?.has(a)) delete state.retry[a].no_code
      // Under which gas its call failed: 'limit' has it asked alone from the queue, 'all' with the others from then on.
      if (r.broken?.has(a) && (whole || !r.broken.get(a).empty) && state.retry[a].failed !== 'all') state.retry[a].failed = whole ? 'all' : 'limit'
    }
    if (!answeredHere && fromQueue) undecided.push(...r.unreadable)
    const times = new Map()
    for (const a of resemblingOf(r.evidence, registry, chain).keys()) if (!state.tokens[a]) times.set(a, await timeOf(blockOf(a)))
    const k = keepResembling(state, r.evidence, registry, chain, nowIso, sourceOf, (a) => times.get(a) || null, blockOf)
    if (fromQueue) for (const a of k.over) toRetry(a, blockOf(a), sourceOf(a), true)
    const over = new Set(k.over)
    for (const a of r.evidence.keys()) if (!(fromQueue && over.has(a)) && state.retry[a]) delete state.retry[a]
    if (state.given_up) for (const a of r.evidence.keys()) if (!over.has(a)) delete state.given_up[a]
    if (state.no_contract) for (const a of r.evidence.keys()) if (!over.has(a)) delete state.no_contract[a]
    // Read and resembling nothing: a token most pools share (WETH, a stablecoin) is read once in a run, not in every window.
    for (const a of r.evidence.keys()) if (!state.tokens[a] && !over.has(a)) plain.add(a)
    s.kept += k.kept; out.kept += k.kept; out.capped += k.capped
    s.capped = (s.capped || 0) + k.capped
    if (r.skipped.length) { if (late()) out.deadline = true; return 'cut' }
    return 'ok'
  }

  // The retry queue first: tokens an earlier read did not answer.
  for (const a of Object.keys(state.retry)) if (state.tokens[a] || regSet.has(a)) delete state.retry[a]
  // Nor is a token given up on that is kept or listed by now: its text was read, here or by the issuer list.
  for (const a of Object.keys(state.given_up ?? {})) if (state.tokens[a] || regSet.has(a)) delete state.given_up[a]
  for (const a of Object.keys(state.no_contract ?? {})) if (state.tokens[a] || regSet.has(a)) delete state.no_contract[a]
  // Those whose day is over go back into the queue for one ask, in front, and leave it with that ask unless they have a
  // contract. Never more than NO_CONTRACT_PER_RUN at a time, those an earlier run did not reach among them.
  const again = Object.keys(state.retry).filter((a) => state.retry[a].daily)
  const longest = Object.entries(state.no_contract ?? {}).filter(([, x]) => !(startedAt - Date.parse(x.asked) < NO_CONTRACT_EVERY_MS)).sort(([, x], [, y]) => (Date.parse(x.asked) || 0) - (Date.parse(y.asked) || 0))
  for (const [a, { block, source, since }] of longest.slice(0, Math.max(0, NO_CONTRACT_PER_RUN - again.length))) {
    delete state.no_contract[a]
    state.retry[a] = { block, source, since, tries: RETRY_TRIES - 1, no_code: true, daily: true }
    again.push(a)
  }
  const due = Object.keys(state.retry).filter((a) => { const q = state.retry[a]; if (!(q.wait > 0)) return true; q.wait--; return false })
  // Two lines, so neither holds the other: tokens asked together, and those that broke under the gas limit, asked alone.
  const together = [...again, ...due.filter((a) => state.retry[a].failed !== 'limit' && !state.retry[a].daily).slice(0, RETRY_PER_RUN)], alone = due.filter((a) => state.retry[a].failed === 'limit').slice(0, RETRY_PER_RUN)
  const queued = [...together, ...alone]
  // Parts of the queue no read answered at all: the node or the tokens? Decided at the end of the run: if any other read
  // of this run was answered, the node was up and each of their tries counts; if none was, nothing is counted.
  const wholeFailed = [], undecided = [], turned = new Set()
  let retrySource = null
  if (queued.length) {
    allow(less(1 - QUEUE_SHARE), deadlineMs == null ? null : deadlineMs * QUEUE_SHARE)
    retrySource = out.sources.retry = { queued: queued.length, kept: 0, error: null }
    const pin = {}
    const ask = async (part, whole) => {
      const got = await readAndKeep(part, (a) => state.retry[a]?.block ?? null, (a) => state.retry[a]?.source ?? 'retry', retrySource, true, { pin, whole })
      if (got === 'none') { wholeFailed.push(...part); return !whole }
      out.retried += part.length
      if (got === 'cut') return false
      // One small request each, one after another: no pause between those asked alone, or a full line is all the run does.
      if (!whole) await sleep(paceMs)
      return true
    }
    let more = true
    for (let i = 0; more && i < together.length && !spent(); i += MAX_PER_RUN) more = await ask(together.slice(i, i + MAX_PER_RUN), false)
    // Then the ones that broke, those of this run among them; the ones the queue's requests do not reach stay in front.
    for (const a of alone) { if (!more || spent()) break; more = await ask([a], true) }
    // The queue turns: what this run asked for and left queued goes to the back, so a stuck head never starves the tail;
    // what the deadline or the cap on requests left unasked stays in front.
    for (const a of queued) if (state.retry[a] && turned.has(a)) { const q = state.retry[a]; delete state.retry[a]; state.retry[a] = q }
    allow(cap)
  }

  // Kept tokens a run could not time: ask again, a few per run, the least-asked first, so a head the node refuses never
  // starves the tail (audit of #426's delta). One the node refused (not an outage) RETRY_TRIES times is counted in `untimed_stuck`: the
  // entry point raises an ALARM for it.
  // So does one whose time is still that of a newer pool (olderPool below).
  const isUntimed = (t) => t.first_seen_at == null || t.time_due === true
  const untimed = Object.entries(state.tokens).filter(([, t]) => t && isUntimed(t) && t.pool_block != null)
  untimed.sort(([, x], [, y]) => (x.time_tries || 0) - (y.time_tries || 0))
  for (const [, t] of untimed.slice(0, TIME_FILL_PER_RUN)) {
    if (spent() || timeFails >= BLOCK_TIME_FAILS) break
    const { iso, refused } = await timeAsk(t.pool_block)
    // Only a refusal of that block counts toward untimed_stuck; an outage asks again next run, free.
    if (iso) { t.first_seen_at = iso; delete t.time_tries; delete t.time_due; out.timed = (out.timed || 0) + 1 } else if (refused) t.time_tries = (t.time_tries || 0) + 1
  }
  out.untimed_stuck = untimed.filter(([, t]) => isUntimed(t) && (t.time_tries || 0) >= RETRY_TRIES).length

  // A pool older than the one that first named a token (old pools are read after new ones): its block, contract and time
  // are the token's from now on. A time the run cannot ask for is filled by a later run.
  const olderPool = async (named) => {
    for (const [a, { block, id }] of named) {
      const t = state.tokens[a], q = state.retry[a]
      if (q && q.block != null && block < q.block) { q.block = block; q.source = id }
      if (!t || t.pool_block == null || block >= t.pool_block) continue
      t.pool_block = block; t.sources = [`pools:${id}`]
      // Until the older block's time is read, the time that is known stays: a page never loses a date for an hour, and
      // `time_due` has a later run ask again.
      const iso = await timeOf(block)
      if (iso) { t.first_seen_at = iso; delete t.time_due } else if (t.first_seen_at != null) t.time_due = true
      delete t.time_tries
    }
  }
  const sources = poolSources(chain).map((source) => ({ source, s: { from: 0, to: 0, windows: 0, tokens: 0, kept: 0, error: null }, alone: false, ended: false, short: false, stuck: false }))
  const placeOf = (m) => ({ chain, address: m.source.address, head })
  const isNew = (a) => ADDR.test(a) && !regSet.has(a) && !state.tokens[a] && !state.retry[a] && !plain.has(a)
  // One turn of a group: the sources that go on from the same block, asked for in one query (pool-ranges.mjs groupsOf).
  // It reads until the group's end or until its share is used up, at least one window, so every turn moves on or ends.
  // ⚠ What fails for a group of several is asked again source by source in the same run, so one contract, or one token of
  //   one contract, never holds the others. A source that fails alone is left for this run with its cursor where it was.
  const readTurn = async ({ kind, members, next, end }, share) => {
    const callsTo = out.calls + share.calls, readsTo = out.reads + share.reads, timeTo = now() + share.ms
    const several = members.length > 1, first = members[0].source
    const source = several ? { address: members.map((m) => m.source.address), topics: [[...new Set(members.flatMap((m) => m.source.topics[0]))]] } : first
    const byAddress = new Map(members.map((m) => [m.source.address, m]))
    // Whose log it is; null for an event the contract it came from is not read for.
    const contractOf = (l) => (several ? byAddress.get(String(l && l.address).toLowerCase()) : members[0])
    const ownerOf = (l) => { const m = contractOf(l); return !several || m.source.topics[0].includes(l.topics && l.topics[0]) ? m : null }
    const g = { kept: 0, error: null }
    const rangeOf = (m) => (kind === 'fresh' ? m.s : m.s.old)
    const fail = () => {
      if (several) { out.capped -= g.capped || 0; for (const m of members) m.alone = true; return }
      const [m] = members
      m.ended = true; m.s.error = g.error || m.s.error
      if (g.capped) m.s.capped = g.capped
      m.stuck = Boolean(g.capped) || (Boolean(g.error) && !(rangeOf(m).to > rangeOf(m).from))
    }
    for (const m of members) m.short = false
    for (let from = next; from <= end;) {
      // Windows one after another until they name enough new tokens for one full read of their text, so a stretch with few
      // pools costs one read, not one a window. They are passed together, or cut at a block, like one window. The asking
      // stops at half of the time left, so what it named can still be read: a slow node never makes a run pass nothing.
      const logs = [], names = new Set(), askedAt = now(), askTo = askedAt + (timeTo - askedAt) / 2
      let to = from - 1
      try {
        do {
          const want = Math.min(end, to + windowOf(limits, members.length))
          const w = await logsWindow({ fetchImpl, url, source, from: to + 1, to: want, sleep, paceMs, limits })
          out.calls += w.calls
          if (!w.logs.every(contractOf)) throw new RpcError('a log of no contract that was asked for', null, 200)
          to = w.to
          for (const m of members) m.s.windows++
          for (const l of w.logs) if (ownerOf(l)) { logs.push(l); for (const a of tokensOfLog(l)) if (isNew(a)) names.add(a) }
        } while (to < end && logs.length < MAX_WINDOW_LOGS && names.size < Math.min(MAX_PER_RUN, readsTo - out.reads) && out.calls < callsTo && now() < askTo)
      } catch (e) {
        out.calls += (e && e.calls) || 0
        // The windows before the one that failed were answered: they are read and passed, and the next ask says the failure.
        if (to < from && refusedOwn) return
        if (to < from) { g.error = String(e && e.message || e).slice(0, 160); return fail() }
      }
      // Only as much of them as this turn can read in full: the cursor never passes a token it has not read. Each contract
      // is cut for itself. ⚠ In a group nobody reads more than an equal part of what is left, and a contract that needs
      // more moves only up to its first unread token, so the group parts there and the busy one goes on alone: a flood of
      // new pools on one contract never holds the others back (outside review, 28.12).
      const room = readsTo - out.reads, reading = new Set()
      const fits = members.map((m) => {
        const own = several ? logs.filter((l) => ownerOf(l) === m) : logs
        return { m, own, need: new Set(own.flatMap(tokensOfLog).filter(isNew)).size, to }
      }).sort((x, y) => x.need - y.need)
      fits.forEach((x, i) => {
        const fit = fitWindow(x.own, to, (a) => isNew(a) && !reading.has(a), several ? Math.max(i ? 0 : 1, Math.floor(room / members.length)) : Math.max(1, room), i === 0)
        x.to = fit.to
        for (const a of fit.fresh) reading.add(a)
      })
      const toRead = [...reading]
      const named = firstNamed(logs, (l) => ownerOf(l).source.id)
      const idOf = (a) => named.get(a)?.id ?? first.id
      let complete = true
      for (let i = 0; i < toRead.length; i += MAX_PER_RUN) {
        // The deadline between reads: what is left of the window is read again next run.
        if (late() || full()) { complete = false; if (late()) out.deadline = true; break }
        const part = toRead.slice(i, i + MAX_PER_RUN)
        // Nothing read at all: the node is down, not one token. The window waits for the next run.
        const got = await readAndKeep(part, (a) => named.get(a)?.block ?? null, idOf, g, false)
        if (got !== 'ok') { complete = false; break }
        await sleep(paceMs)
      }
      await olderPool(named)
      // Cut by the cap on requests: each contract moves up to its first token that was not read, so a run whose requests go
      // to tokens that cannot be read still passes what it did read, and the next one has less left to ask.
      if (!complete && full() && !late() && !g.error && !g.capped) {
        complete = true
        for (const x of fits) for (const l of x.own) if (tokensOfLog(l).some(isNew)) { const b = parseInt(l.blockNumber, 16); x.to = Math.min(x.to, Number.isFinite(b) ? b - 1 : from - 1) }
      }
      for (const a of toRead) if (!full() || !isNew(a)) { const s = out.sources[idOf(a)]; s.tokens++; if (state.tokens[a]) s.kept++ }
      // A token over the kept-token ceiling: the cursor does not pass it, and the source is named stuck.
      if (g.capped) { complete = false; g.error = `kept-token ceiling ${POOL_MAX_TOKENS} reached: the cursor stays before the window` }
      if (!complete) { save(g); return fail() }
      for (const x of fits) if (x.to >= from) { passed(state, placeOf(x.m), kind, from, x.to + 1); rangeOf(x.m).to = x.to + 1 }
      if (!save(g)) return fail()
      const cut = fits.filter((x) => x.to < to)
      if (cut.length) { for (const x of cut) x.m.short = true; return }
      from = to + 1
      if (out.reads >= readsTo) { for (const m of members) m.short = true; return }
      if (out.calls >= callsTo || late() || full() || now() >= timeTo) return
    }
  }
  // New pools of every source first, less the old pools' part of what the run may still spend; then the old pools with all
  // that is left; then new pools again, if a source is still behind and something is left.
  const groups = (kind) => groupsOf(state, { chain, head, kind, sources })
  const left = (kept = { calls: 0, reads: 0, ms: 0 }) => ({ calls: full() ? 0 : budget.calls - out.calls - kept.calls, reads: budget.reads - out.reads - kept.reads, ms: (deadlineMs == null ? Infinity : deadlineMs - (now() - startedAt)) - kept.ms })
  const read = async (kind, kept) => { for (const m of sources) m.short = false; await takeTurns({ jobs: () => groups(kind), left: () => left(kept), turn: readTurn }) }
  for (const m of sources) {
    out.sources[m.source.id] = m.s
    m.s.from = m.s.to = workOf(state, placeOf(m), 'fresh')?.next ?? head + 1
    const old = workOf(state, placeOf(m), 'old')
    if (old) m.s.old = { from: old.next, to: old.next }
  }
  const all = left(), oldCalls = budget.old ?? Infinity
  if (groups('old').length) {
    allow(less(OLD_SHARE))
    await read('fresh', { calls: Math.min(oldCalls, Math.floor(all.calls * OLD_SHARE)), reads: Math.floor(all.reads * OLD_SHARE), ms: deadlineMs == null ? 0 : all.ms * OLD_SHARE })
    allow(cap)
    await read('old', { calls: Math.max(0, budget.calls - out.calls - oldCalls), reads: 0, ms: 0 })
  }
  await read('fresh')
  for (const m of sources) {
    if (m.s.error || workOf(state, placeOf(m), 'fresh') || workOf(state, placeOf(m), 'old')) out.done = false
    if (m.stuck) out.stuck.push(m.source.id)
  }
  if (late()) out.deadline = true
  // The queue's verdicts, now that the run knows whether the node answered anything.
  if (out.answered) for (const a of [...wholeFailed, ...undecided]) if (state.retry[a]) countTry(state.retry[a])
  for (const a of queued) {
    const q = state.retry[a]
    if (q && q.tries >= RETRY_TRIES) giveUp(a)
  }
  if (retrySource) {
    if (wholeFailed.length && !out.answered) { out.done = false; out.stuck.push('retry') }
    // A queued token the ceiling refuses waits in the queue; the ceiling is named like a pool source's.
    if (retrySource.capped) { out.done = false; if (!out.stuck.includes('retry')) out.stuck.push('retry'); retrySource.error = retrySource.error || `kept-token ceiling ${POOL_MAX_TOKENS} reached: queued tokens wait` }
  }
  out.progress = progressWords(chain, noteProgress(state, { chain, sources: poolSources(chain), head, at: nowIso }))
  noteTextReads(state, stats, nowIso)
  if (stats.fallback) { out.text_reads = stats; out.progress.push(`${stats.fallback} of ${stats.program + stats.fallback} text reads fell back to Multicall3, where one token that burns its gas fails its whole list`) }
  out.no_contract = Object.keys(state.no_contract ?? {}).length
  if (out.no_contract) out.progress.push(`${out.no_contract} address(es) named by pools have no contract; each is looked at again, once a day at the most`)
  if (out.no_contract_dropped) out.progress.push(`${out.no_contract_dropped} address(es) with no contract, the longest known, are not looked at any more: over ${NO_CONTRACT_MAX} of them`)
  save(retrySource || {})
  out.head = head
  out.tokens_kept = Object.keys(state.tokens).length
  out.retry_queue = Object.keys(state.retry).length
  return out
}
