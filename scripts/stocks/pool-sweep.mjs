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
//   - For each pool contract, from its own cursor to the head less CONFIRMATIONS: eth_getLogs with the address and the
//     creation topics, in windows of at most MAX_SPAN blocks; a window the node refuses as too large is halved, a 429 is
//     waited out (RETRY_429 times), any other failure ends the source for this run with its cursor where it was.
//   - Every token a window names that is not on the issuer's list and not already kept: symbol() and name() read on
//     chain (text-evidence.mjs, at a pinned block). ⚠ THE TEXT COMES FROM THE CHAIN; a token the chain did not answer
//     is not kept, and its window is read again next run (the cursor does not pass it).
//   - Kept: only a token whose text resembles a listed one in any way (impostor.mjs resemblances(): the name kinds,
//     ticker included). The published rule decides later, in the impostor list, exactly as for every other source.
//   - The cursor moves past a window only once all of its tokens are read. A run stops at its budget (calls and reads)
//     or its deadline, and the next run carries on: the first runs are the backfill, from the pool contract's first block.
//   - A token one read did not answer while its neighbours were answered (a node's moment, a contract that broke the
//     batch) goes into a retry queue (state.retry) that every run reads first. A try counts only when the node answered
//     other reads in that run (an outage counts against no token); after RETRY_TRIES the token is named given up in an
//     ALARM (post-deploy audit, 09.12: before that, the cursor passed it and it was never read again). A token that was
//     read but over the kept-token ceiling stays queued and uses a try (the ceiling is an ALARM of its own). The queue
//     turns every run (what was read and stays goes to the back) and holds at most RETRY_MAX (the oldest given up).
//   - first_seen_at is the time of the block whose log first named the token, read from the chain (asked only for a token
//     that resembles a listed one, inside the run's budget and deadline): a backfill that finds an old copy does not show
//     it as new this week. A token whose block time the node does not give is kept with first_seen_at null and its
//     pool_block, and a later run fills the time; never the run's own time.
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
//   dozen pools an hour across these factories, about five log windows a source an hour (MAX_SPAN).
//   A source with no cursor on Base starts START_LOOKBACK blocks under the head, not at its factory's first block: the
//   years before are the dataset's and the symbol sweep's, and the sweep is there for what is new.
// The v2 factories (onchain-pools.mjs V2_FACTORIES: Uniswap v2's PairCreated, Aerodrome's volatile and stable
// PoolCreated) are sources too (11.12): look-alikes on Base trade in v2 pairs.
//
// State: <root>/stock-peg/pool-tokens.json, written whole after every window (a stopped run loses nothing it read).
// Never on a request path: the impostor list's entry point calls it, on its hourly timer.
import fs from 'node:fs'
import path from 'node:path'
import { readTextEvidence, decodeText, MAX_PER_RUN } from './text-evidence.mjs'
import { ONCHAIN, V2_FACTORIES, rpcUrlOf } from './onchain-pools.mjs'
import { logsSpanFor, redactUrls } from './rpc-operators.mjs'
import { resemblances, RESEMBLANCE_KINDS } from '../../evm/core/stocks/impostor.mjs'
import { V4_POOL_MANAGERS } from '../../apps/simulate/quote-kyberswap.mjs'
import { chainsFor } from '../../evm/core/stocks/chains.mjs'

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
/** Where a source with no cursor starts, in blocks under the head: Base, seven days (a block every 2 s); else block 0. */
export const START_LOOKBACK = Object.freeze({ base: 7 * 43_200 })
/** The widest window asked for. Robinhood's public node allows 10,000,000 blocks with an address filter (08.12); a
 * tenth of that keeps one answer small. A busy window is cut further by MAX_WINDOW_LOGS and MAX_RESPONSE_BYTES. */
export const MAX_SPAN = Object.freeze({ robinhood: 1_000_000, base: 10_000 })
/** A window answering more logs than this is halved and asked again (pre-merge audit, 08.12): one answer stays bounded. */
export const MAX_WINDOW_LOGS = 2_000
/** An answer larger than this is not read: the window is halved instead (a node's own cap may be far above it). */
export const MAX_RESPONSE_BYTES = 4 * 1024 * 1024
/** Blocks under the head the sweep stops at, so a reorganised block is never the cursor's last word. */
export const CONFIRMATIONS = 64
/** One hourly run: at most this many eth_getLogs calls and this many token reads. A backfill run passes more. */
export const RUN_BUDGET = Object.freeze({ calls: 200, reads: 3_000 })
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
/** At most this many retries read per run, before the windows. */
export const RETRY_PER_RUN = 500
/** The retry queue's ceiling: past it the oldest entry is given up (counted in given_up, so an ALARM). */
export const RETRY_MAX = 5_000
/** Block-time reads that fail in one run before the run stops asking (a busy node is not hammered). */
export const BLOCK_TIME_FAILS = 3
/** Kept tokens without a block time whose time a run asks again, at most. */
export const TIME_FILL_PER_RUN = 50
const TIMEOUT_MS = 30_000
const ADDR = /^0x[0-9a-f]{40}$/
const ZERO = '0x' + '0'.repeat(40)
const TOO_MANY = /exceeds limit|too many|query returned more than|response size|range too large|block range|only \d+ are allowed|limit exceeded|range over \d+ blocks is not supported/i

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
  //   JSON-RPC error (code 22, "range over 100000 blocks is not supported"): its words are kept, so the window is halved
  //   (TOO_MANY) instead of the source ending. A body that is no JSON-RPC error stays "answered <status>".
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
 * One window of logs, halved while the node says it is too large. Returns { logs, to, calls }: `to` is the last block the
 * logs cover (may be below the asked end, when the window was halved). Throws on anything else, a busy node after
 * RETRY_429 waits, and a single block the node still calls too large (the run's summary then names the source stuck).
 */
export async function logsWindow ({ fetchImpl, url, source, from, to, sleep, paceMs = PACE_MS }) {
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
      if (e && TOO_MANY.test(e.message) && end > from) { end = from + Math.floor((end - from) / 2); await sleep(paceMs); continue }
      throw e
    }
  }
}

/**
 * The part of a window a run can read in full: whole blocks, from the first, while their new tokens fit in `room`
 * reads (the first block always, however many it names). Returns { to, fresh }. A window that fits is returned whole.
 */
export function fitWindow (logs, to, isNew, room) {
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
    if (i > 0 && fresh.size + n > room) return { to: blocks[i] - 1, fresh: [...fresh] }
    for (const a of add) fresh.add(a)
  }
  return { to, fresh: [...fresh] }
}

/**
 * Read a chunk's text; a chunk the reader cannot answer (it returns fewer, or throws) is halved, down to single tokens.
 * Returns { evidence, unreadable: [addresses no read answered], skipped: [addresses `stop` left unasked], error }. All
 * unreadable means the node, not a token.
 */
export async function readSplitting ({ part, read, sleep, paceMs = PACE_MS, stop = () => false }) {
  const evidence = new Map(), unreadable = [], skipped = []
  let error = null
  const go = async (list) => {
    // Past the deadline no read is started: what is left is neither read nor unreadable, it waits for the next run.
    if (stop()) { skipped.push(...list); return }
    let ev
    try { ev = await read(list) } catch (e) { ev = new Map(); error = String(e && e.message || e).slice(0, 120) }
    if (ev.size >= list.length) { for (const [a, x] of ev) evidence.set(a, x); return }
    if (list.length === 1) { unreadable.push(list[0]); return }
    // Before splitting, stop early if the first try of a big chunk failed whole and a probe of one token fails too:
    // that is an outage, and halving it would only spend calls.
    if (!ev.size && evidence.size === 0 && list === part) {
      let probe
      try { probe = await read([list[0]]) } catch (_) { probe = new Map() }
      if (!probe.size) { unreadable.push(...list); return }
      for (const [a, x] of probe) evidence.set(a, x)
      list = list.slice(1)
      if (!list.length) return
    }
    await sleep(paceMs)
    const mid = Math.ceil(list.length / 2)
    await go(list.slice(0, mid)); await go(list.slice(mid))
  }
  await go(part)
  return { evidence, unreadable, skipped, error }
}

/** The read tokens whose chain text resembles a listed token: address -> { symbol, name }. */
export function resemblingOf (evidence, registry, chain) {
  const out = new Map()
  for (const [a, ev] of evidence) {
    const symbol = ev.symbol_return != null ? decodeText(ev.symbol_return) : null
    const name = ev.name_return != null ? decodeText(ev.name_return) : null
    if (symbol == null && name == null) continue
    if (!resemblances({ address: a, symbol, name }, registry, { chain }).hits.some((h) => NAME_KINDS.has(h.kind))) continue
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

/** The first block each token is named in, over a window's logs. */
export function firstBlocks (logs) {
  const out = new Map()
  for (const l of logs) {
    const b = parseInt(l.blockNumber, 16)
    if (!Number.isFinite(b)) continue
    for (const a of tokensOfLog(l)) if (!out.has(a) || b < out.get(a)) out.set(a, b)
  }
  return out
}
const NAME_KINDS = new Set(RESEMBLANCE_KINDS)

/**
 * One pool sweep for a chain. Returns a summary for the journal. Never throws: a source that fails keeps its cursor,
 * and the next source still runs. `registry`: the issuer's records for the chain (read once by the caller).
 * `budget`: { calls, reads }. `deadlineMs`: the run's wall-clock limit, from its start (`deadline: true` in the summary
 * when it ended the run). In the summary, `stuck` names every source that failed without moving its cursor, or stopped
 * at the kept-token ceiling; `given_up` counts retries dropped after RETRY_TRIES: the entry point raises an ALARM for both.
 */
export async function runPoolSweep ({ chain, dir, registry, fetchImpl = fetch, env = process.env, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  readEvidence = readTextEvidence, budget = RUN_BUDGET, chainId = null, paceMs = PACE_MS, deadlineMs = RUN_DEADLINE_MS, split = readSplitting }) {
  if (!POOL_SWEEP_ON[chain] || !POOL_SWEEP_ON[chain](env)) return { chain, skipped: chain === 'base' ? 'Base needs STP_RPC_BASE serving eth_getLogs (and POS_POOL_SWEEP_BASE not 0)' : 'POS_POOL_SWEEP=0' }
  // ⚠ An empty registry is an issuer list that did not load, not a chain with no stocks: swept against it, every token
  //   would resemble nothing and the cursors would pass them for good.
  if (!Array.isArray(registry) || !registry.length) return { chain, done: false, error: 'the issuer list is empty or was not read: nothing swept, no cursor moved', stuck: [] }
  const state = readPoolState(dir)
  if (!state) return { chain, done: false, error: `${POOL_FILE} is there but cannot be read: nothing swept, the file left as it is`, stuck: [] }
  const startedAt = now()
  const { url, label } = rpcUrlOf(chain, env)
  // Each window at most what this node's operator serves (rpc-operators.mjs logsSpanFor; the host's own node also by
  // STP_LOGS_RANGE_<CHAIN>): the keyed drpc.org node refuses Robinhood logs over 100,000 blocks (10.12).
  const span = logsSpanFor(chain, url, MAX_SPAN[chain] || 10_000, { own: label === 'custom', env })
  const regSet = new Set(registry.map((r) => String(r.address).toLowerCase()))
  const nowIso = new Date(startedAt).toISOString()
  const out = { chain, calls: 0, reads: 0, kept: 0, capped: 0, retried: 0, given_up: 0, sources: {}, done: true, stuck: [] }
  const save = (s) => { try { writePoolState(dir, { ...state, swept_at: nowIso }); return true } catch (e) { s.error = `state: ${String(e && e.message || e).slice(0, 120)}`; return false } }
  let head
  try { head = parseInt(await rpc(fetchImpl, url, 'eth_blockNumber', []), 16) - CONFIRMATIONS } catch (e) { return { ...out, done: false, error: `head: ${String(e.message).slice(0, 120)}` } }
  if (!(head > 0)) return { ...out, done: false, error: 'head: no block' }
  const late = () => deadlineMs != null && now() - startedAt >= deadlineMs
  const spent = () => out.calls >= budget.calls || out.reads >= budget.reads || late()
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
  const toRetry = (a, block, sourceId, counted) => {
    const prev = state.retry[a]
    if (!prev) {
      const keys = Object.keys(state.retry)
      if (keys.length >= RETRY_MAX) {
        let oldest = keys[0]
        for (const k of keys) if (String(state.retry[k].since) < String(state.retry[oldest].since)) oldest = k
        delete state.retry[oldest]; out.given_up++
      }
    }
    state.retry[a] = { block: prev?.block ?? block ?? null, source: prev?.source ?? sourceId, tries: (prev ? prev.tries : 0) + (prev && counted ? 1 : 0), since: prev?.since ?? nowIso }
  }
  // Read a list of tokens and keep the resembling ones. A token no read answered goes to the retry queue; one the
  // ceiling refuses too, only from the queue (in a window the cursor holds instead). Returns 'none' when nothing at all
  // was read (the node, not a token), 'cut' when the deadline left some unasked, 'ok' otherwise.
  const readAndKeep = async (list, blockOf, sourceOf, s, fromQueue) => {
    const r = await split({ part: list, read: (addresses) => readEvidence({ chain, chainId, addresses, fetchImpl, env }), sleep, paceMs, stop: late })
    if (!r.evidence.size && !r.skipped.length) { s.error = `text: none of ${list.length} read${r.error ? ` (${r.error})` : ''}`; return 'none' }
    if (r.evidence.size) out.answered = true
    out.reads += list.length - r.skipped.length
    out.unreadable = (out.unreadable || 0) + r.unreadable.length
    // A try counts only when this read answered others. When it answered none (the deadline cut it before one did), it is
    // the node or the tokens: decided at the end of the run, like a part no read answered (audit of #426's delta).
    const answeredHere = r.evidence.size > 0
    for (const a of r.unreadable) toRetry(a, blockOf(a), sourceOf(a), answeredHere)
    if (!answeredHere && fromQueue) undecided.push(...r.unreadable)
    const times = new Map()
    for (const a of resemblingOf(r.evidence, registry, chain).keys()) if (!state.tokens[a]) times.set(a, await timeOf(blockOf(a)))
    const k = keepResembling(state, r.evidence, registry, chain, nowIso, sourceOf, (a) => times.get(a) || null, blockOf)
    if (fromQueue) for (const a of k.over) toRetry(a, blockOf(a), sourceOf(a), true)
    const over = new Set(k.over)
    for (const a of r.evidence.keys()) if (!(fromQueue && over.has(a)) && state.retry[a]) delete state.retry[a]
    s.kept += k.kept; out.kept += k.kept; out.capped += k.capped
    s.capped = (s.capped || 0) + k.capped
    if (r.skipped.length) { out.deadline = true; return 'cut' }
    return 'ok'
  }

  // The retry queue first: tokens an earlier read did not answer.
  for (const a of Object.keys(state.retry)) if (state.tokens[a] || regSet.has(a)) delete state.retry[a]
  const queued = Object.keys(state.retry).slice(0, RETRY_PER_RUN)
  // Parts of the queue no read answered at all: the node or the tokens? Decided at the end of the run: if any other read
  // of this run was answered, the node was up and each of their tries counts; if none was, nothing is counted.
  const wholeFailed = [], undecided = []
  let retrySource = null
  if (queued.length) {
    retrySource = out.sources.retry = { queued: queued.length, kept: 0, error: null }
    for (let i = 0; i < queued.length && !spent(); i += MAX_PER_RUN) {
      const part = queued.slice(i, i + MAX_PER_RUN)
      const got = await readAndKeep(part, (a) => state.retry[a]?.block ?? null, (a) => state.retry[a]?.source ?? 'retry', retrySource, true)
      if (got === 'none') { wholeFailed.push(...part); continue }
      out.retried += part.length
      if (got === 'cut') break
      await sleep(paceMs)
    }
    // The queue turns: what this run read and left queued goes to the back, so a stuck head never starves the tail.
    for (const a of queued) if (state.retry[a]) { const q = state.retry[a]; delete state.retry[a]; state.retry[a] = q }
  }

  // Kept tokens a run could not time: ask again, a few per run, the least-asked first, so a head the node refuses never
  // starves the tail (audit of #426's delta). One the node refused (not an outage) RETRY_TRIES times is counted in `untimed_stuck`: the
  // entry point raises an ALARM for it.
  const untimed = Object.entries(state.tokens).filter(([, t]) => t && t.first_seen_at == null && t.pool_block != null)
  untimed.sort(([, x], [, y]) => (x.time_tries || 0) - (y.time_tries || 0))
  for (const [, t] of untimed.slice(0, TIME_FILL_PER_RUN)) {
    if (spent() || timeFails >= BLOCK_TIME_FAILS) break
    const { iso, refused } = await timeAsk(t.pool_block)
    // Only a refusal of that block counts toward untimed_stuck; an outage asks again next run, free.
    if (iso) { t.first_seen_at = iso; delete t.time_tries; out.timed = (out.timed || 0) + 1 } else if (refused) t.time_tries = (t.time_tries || 0) + 1
  }
  out.untimed_stuck = untimed.filter(([, t]) => t.first_seen_at == null && (t.time_tries || 0) >= RETRY_TRIES).length

  for (const source of poolSources(chain)) {
    const s = out.sources[source.id] = { from: state.cursors[source.address] ?? Math.max(0, head - (START_LOOKBACK[chain] || head)), windows: 0, tokens: 0, kept: 0, error: null }
    let from = s.from
    while (from <= head && !spent()) {
      const want = Math.min(head, from + span - 1)
      let w
      try { w = await logsWindow({ fetchImpl, url, source, from, to: want, sleep, paceMs }) } catch (e) { s.error = String(e && e.message || e).slice(0, 160); break }
      out.calls += w.calls
      // Only as much of the window as this run can read in full: the cursor never passes a token it has not read.
      const fit = fitWindow(w.logs, w.to, (a) => ADDR.test(a) && !regSet.has(a) && !state.tokens[a] && !state.retry[a], Math.max(1, budget.reads - out.reads))
      const blocks = firstBlocks(w.logs)
      let complete = true
      for (let i = 0; i < fit.fresh.length; i += MAX_PER_RUN) {
        // The deadline between reads: what is left of the window is read again next run.
        if (late()) { complete = false; out.deadline = true; break }
        const part = fit.fresh.slice(i, i + MAX_PER_RUN)
        // Nothing read at all: the node is down, not one token. The window waits for the next run.
        const got = await readAndKeep(part, (a) => blocks.get(a) ?? null, () => source.id, s, false)
        if (got !== 'ok') { complete = false; break }
        await sleep(paceMs)
      }
      s.tokens += fit.fresh.length; s.windows++
      // A token over the kept-token ceiling: the cursor does not pass it, and the source is named stuck below.
      if (s.capped) { complete = false; s.error = `kept-token ceiling ${POOL_MAX_TOKENS} reached: the cursor stays before the window` }
      if (!complete) { save(s); break }
      from = fit.to + 1
      state.cursors[source.address] = from
      if (!save(s)) break
    }
    s.to = state.cursors[source.address] ?? s.from
    if (s.error) out.done = false
    if ((s.error && s.to === s.from) || s.capped) out.stuck.push(source.id)
    if (from <= head) out.done = false
    if (late()) out.deadline = true
    if (spent()) break
  }
  // The queue's verdicts, now that the run knows whether the node answered anything.
  if (out.answered) for (const a of [...wholeFailed, ...undecided]) if (state.retry[a]) state.retry[a].tries++
  for (const a of queued) {
    const q = state.retry[a]
    if (q && q.tries >= RETRY_TRIES) { delete state.retry[a]; out.given_up++ }
  }
  if (retrySource) {
    if (wholeFailed.length && !out.answered) { out.done = false; out.stuck.push('retry') }
    // A queued token the ceiling refuses waits in the queue; the ceiling is named like a pool source's.
    if (retrySource.capped) { out.done = false; if (!out.stuck.includes('retry')) out.stuck.push('retry'); retrySource.error = retrySource.error || `kept-token ceiling ${POOL_MAX_TOKENS} reached: queued tokens wait` }
  }
  save(retrySource || {})
  out.head = head
  out.tokens_kept = Object.keys(state.tokens).length
  out.retry_queue = Object.keys(state.retry).length
  return out
}
