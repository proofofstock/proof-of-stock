#!/usr/bin/env node
// scripts/stocks/peg-quotes.mjs: executable quotes for every stock pool the recorder lists, kept apart from it.
//
// WHY. The 16.12 lab study measured price gaps between two pools of the same stock token on the recorder's per-pool
// prices, and those are the price of each pool's last trade, not what an order gets. This job asks each pool's own
// quoter what $100 and $1,000 would buy and sell for, so the gap can be measured on executable numbers (the study's
// rule was written before the first quote and is kept outside the repository, with its results).
//
// ⚠ APART FROM THE RECORDER. It reads the newest stock-peg day file read-only (the last run's rows: tokens and their
//   pools.top) and writes only under its own directory (--out, default /var/lib/pos/stock-peg-quotes). Nothing the
//   site, the passport, the desk or the guard reads is touched. Folding the quotes into stp-peg is a later decision.
// ⚠ FREE NODES ONLY, AND A HARD DAILY CAP. Each chain's public RPC (ONCHAIN[chain].rpc); STP_RPC_* is deliberately not
//   read, so a keyed node is never spent here. Every request is counted in budget.json first; at DAILY_CALL_CAP for the
//   UTC day the run stops and says cap_reached. One run is one eth_call per chain (a Multicall3 aggregate3 at `latest`),
//   or, when it must be chunked, eth_blockNumber and then every chunk at that block less one, so a line is one block, plus discovery
//   when a pool is new (and once a day for a pool found unquotable, since a lagging node can be wrong once).
// ⚠ ONE SELL SIZE PER TOKEN. Sell legs are sized by the median of the token's listed pool prices in the run, never by a
//   pool's own last trade (which one wash trade could move); every pool of a token is asked to sell the same amount.
// ⚠ FAIL-QUIET. A run that cannot read, ask or decode writes one status line and exits 0; it never retries in a loop.
// ⚠ ONLY POOLS WE CAN NAME A QUOTER FOR. Uniswap v3 (QuoterV2) and hookless v4 (V4Quoter) on both chains, Aerodrome
//   Slipstream (Quoter, Metaquoter) on Base, constant-product v2 pairs by their reserves at the same block (Aerodrome's
//   v2 pools by their own getAmountOut). Each pool's factory() must be one of those deployments; anything else is written
//   with a reason (no_quoter) and never guessed. The contract addresses are the ones simulate_buy already pins and
//   checks (apps/simulate/quote-uniswap.mjs, quote-aerodrome.mjs, onchain-pools.mjs V2_FACTORIES).
// ⚠ ONLY POOLS AGAINST THE CHAIN'S DOLLAR STABLE (USDC on Base, USDG on Robinhood Chain), so a dollar in is a dollar
//   and no ETH price enters. A token is quoted when at least two such pools are listed for it.
// ⚠ A REVERT IS A SKIP, NEVER A ZERO. Only a decoded amount above zero is a quote.
//
// Usage: node scripts/stocks/peg-quotes.mjs [--out=/var/lib/pos/stock-peg-quotes] [--chain=base|robinhood]
//   reads <root>/stock-peg/stock-peg-YYYY-MM-DD.jsonl per chain (scripts/stocks/data-roots.mjs), writes
//   <out>/<chain>/quotes-YYYY-MM-DD.jsonl (one line per run), <out>/status-YYYY-MM-DD.jsonl, <out>/budget.json and
//   <out>/<chain>/pools-meta.json (what discovery learned about each pool).

import fs from 'node:fs'
import path from 'node:path'
import { isEntryPoint } from '../lib/invoked-directly.mjs'
import { installRpcUsage } from '../lib/rpc-usage.mjs'
import { keccak256 } from '../../evm/core/stocks/evm-tx.mjs'
import { ONCHAIN, V2_FACTORIES, MULTICALL3, SEL, encodeAggregate3, decodeAggregate3Result, args as abi } from './onchain-pools.mjs'
import { POS_DATA_ROOT, DATA_ROOT_ENV } from './data-roots.mjs'
import { UNISWAP, V4_KEYS, v4KeyOf, v4PoolId, encodeQuoteV3 as encodeUniV3, encodeQuoteV4 } from '../../apps/simulate/quote-uniswap.mjs'
import { SLIPSTREAM, encodeQuote as encodeSlipQuote, encodeQuoteV3 as encodeMetaQuote } from '../../apps/simulate/quote-aerodrome.mjs'
import { chainsFor } from '../../evm/core/stocks/chains.mjs'

// peg: quotes are read for the price recorder.
export const CHAINS = chainsFor('peg')
export const DAILY_CALL_CAP = 500
export const SIZES_USD = Object.freeze([100, 1000])
export const SUBCALLS_PER_CHUNK = 150
export const PEG_MAX_AGE_MS = 60 * 60e3
export const RPC_TIMEOUT_MS = 20_000
export const TAIL_BYTES = 8 * 1024 * 1024
export const PEG_FUTURE_SLACK_MS = 5 * 60e3
/** A pool found unquotable (not a pool, not ours, disowned) is asked again after this long: a lagging node can be wrong once. */
export const NEGATIVE_RETRY_MS = 24 * 3600e3
/** A pool the recorder has not listed for this long is dropped from pools-meta.json. */
export const META_FORGET_MS = 30 * 24 * 3600e3
export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024
/** Chains where block.number inside a call is the L1 block (Arbitrum Orbit), not the chain's own. */
const L1_BLOCK_NUMBER = new Set(['robinhood'])
export const DEFAULT_OUT = '/var/lib/pos/stock-peg-quotes'
/** Each chain's dollar stable: the only quote asset of a pool quoted here (ONCHAIN[chain].symbols). */
export const STABLE = Object.freeze({ base: Object.freeze({ address: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', symbol: 'USDC' }), robinhood: Object.freeze({ address: '0x5fc5360d0400a0fd4f2af552add042d716f1d168', symbol: 'USDG' }) })

const sel = (sig) => keccak256(Buffer.from(sig, 'utf8')).subarray(0, 4).toString('hex')
export const QSEL = Object.freeze({
  factory: sel('factory()'), token0: sel('token0()'), token1: sel('token1()'), fee: sel('fee()'), tickSpacing: sel('tickSpacing()'),
  getReserves: sel('getReserves()'), decimals: sel('decimals()'), poolManager: sel('poolManager()'), stable: sel('stable()'),
  getAmountOut: sel('getAmountOut(uint256,address)'), getBlockNumber: sel('getBlockNumber()'),
})
const low = (s) => String(s || '').toLowerCase()
const strip = (h) => String(h || '').replace(/^0x/, '')
const UINT = (h, i) => BigInt('0x' + (strip(h).slice(i * 64, i * 64 + 64) || '0'))
const okWords = (r, n) => Boolean(r && r.success && strip(r.data).length >= n * 64 && /^[0-9a-f]*$/i.test(strip(r.data)))
const addrOf = (r) => (okWords(r, 1) && /^0{24}/.test(strip(r.data)) ? '0x' + strip(r.data).slice(24, 64).toLowerCase() : null)
const isAddr = (s) => /^0x[0-9a-f]{40}$/.test(low(s))
const isPoolId = (s) => /^0x[0-9a-f]{64}$/.test(low(s))
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10)

// ---- what to quote: the newest run of the recorder, read-only

function tailLines (file, cut) {
  const size = fs.statSync(file).size
  if (cut && size > TAIL_BYTES) cut.value = true
  const fd = fs.openSync(file, 'r')
  try { const len = Math.min(size, TAIL_BYTES); const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, size - len); return buf.toString('utf8').split('\n') } finally { fs.closeSync(fd) }
}
const parseLines = (lines) => { const out = []; for (const l of lines) { if (!l.startsWith('{')) continue; try { out.push(JSON.parse(l)) } catch { /* the cut first line or a torn last one */ } } return out }

/**
 * The rows of the recorder's last FINISHED run. ⚠ The recorder takes minutes and appends its rows as it goes, so the
 * tail of its day file can be a run still in progress: the run is named by its manifest (stock-peg-runs-*, written
 * once the run has finished), and only that run's rows are taken. Only the files' tails are read.
 * This, not the timer, is what makes a start beside a peg run safe: stock-peg.mjs appends every row before the run's
 * manifest line, the only line with finished_at, on a failed run too (peg-quotes.test.mjs runs the real recorder and
 * watches its appends; tests/locks/stock-peg-write-order), and a torn line is skipped.
 */
export function lastPegRun (root, { now = Date.now() } = {}) {
  const dir = path.join(root, 'stock-peg')
  let names = []
  try { names = fs.readdirSync(dir) } catch { return { ok: false, reason: 'peg_unreadable' } }
  let manifest = null
  for (const f of names.filter((n) => /^stock-peg-runs-\d{4}-\d{2}-\d{2}\.jsonl$/.test(n)).sort().reverse().slice(0, 2)) {
    try { manifest = parseLines(tailLines(path.join(dir, f))).filter((r) => typeof r.run_id === 'string' && Number.isFinite(Date.parse(r.finished_at))).pop() || null } catch { manifest = null }
    if (manifest) break
  }
  if (!manifest) return { ok: false, reason: 'peg_empty' }
  const finished = Date.parse(manifest.finished_at), started = Date.parse(manifest.started_at)
  if (!(now - finished <= PEG_MAX_AGE_MS)) return { ok: false, reason: 'peg_stale' }
  // A finish in the future is a clock that cannot be trusted to say which run is newest.
  if (finished - now > PEG_FUTURE_SLACK_MS) return { ok: false, reason: 'peg_future' }
  // A run that crossed UTC midnight is read from both days; a start that does not parse reads the day before as well.
  const days = Number.isFinite(started) ? [started, finished] : [finished - 86400e3, finished]
  const byToken = new Map()
  const cut = { value: false }
  for (const d of [...new Set(days.map(dayOf))]) {
    const file = path.join(dir, `stock-peg-${d}.jsonl`)
    // The last row of a token in the run wins (a retried row replaces the first, never doubles it).
    try {
      const c = { value: false }
      const parsed = parseLines(tailLines(file, c))
      // Cut only matters when the window opens inside this run: then rows before it may be missing.
      if (c.value && parsed.length && parsed[0].run_id === manifest.run_id) cut.value = true
      for (const r of parsed) if (r.run_id === manifest.run_id) byToken.set(low(r.token_address), r)
    } catch { /* that day has no file */ }
  }
  const rows = [...byToken.values()]
  if (!rows.length) return { ok: false, reason: 'peg_run_without_rows' }
  // ⚠ Only the tail is read: when a day file is larger than the window, the run's first rows may be outside it, and the
  //   status line says so (peg_tail_cut) instead of quoting fewer tokens in silence.
  return { ok: true, run_id: manifest.run_id, observed_at: new Date(finished).toISOString(), rows, tail_cut: cut.value }
}

/** Tokens with at least two listed pools against the chain's stable, each pool as the recorder named it. */
export function targetsOf (chain, rows) {
  const stable = STABLE[chain]
  const out = []
  for (const r of rows) {
    const token = low(r.token_address)
    if (!isAddr(token)) continue
    const pools = (Array.isArray(r.pools?.top) ? r.pools.top : []).filter((p) => p && p.quote_symbol === stable.symbol && p.frozen !== true && Number(p.price_usd) > 0 && (isAddr(p.pair_address) || isPoolId(p.pair_address)))
      .map((p) => ({ pool: low(p.pair_address), dex_id: typeof p.dex_id === 'string' ? p.dex_id.slice(0, 40) : null, price_usd: Number(p.price_usd), liquidity_usd: Number(p.liquidity_usd) || null }))
    const seen = new Set()
    const uniq = pools.filter((p) => !seen.has(p.pool) && seen.add(p.pool))
    if (uniq.length >= 2) out.push({ token, symbol: typeof r.symbol === 'string' ? r.symbol.slice(0, 24) : null, isin: typeof r.isin === 'string' ? r.isin.slice(0, 12) : null, multiplier: Number(r.multiplier) || 1, pools: uniq })
  }
  return out
}

// ---- discovery: what each pool is, asked once and kept in pools-meta.json
//
// ⚠ A POOL'S OWN WORD IS NOT ENOUGH. A pool listed by an aggregator can be any contract, and any contract can answer
//   factory() with Uniswap's factory. So a route is kept only when that factory, asked in a second batch, names this
//   very pool for the pair and its fee, tick spacing or stable flag (the check simulate_buy makes, quote-aerodrome.mjs).
//   A pool the factory does not name is written as factory_disowns and never quoted.

export const POOL_ASKS = Object.freeze(['factory', 'token0', 'token1', 'fee', 'tickSpacing', 'getReserves', 'stable'])

export function discoveryCalls (pools, tokens) {
  const calls = []
  for (const p of pools) for (const s of POOL_ASKS) calls.push({ to: p, data: '0x' + QSEL[s], key: `${p}|${s}` })
  for (const t of tokens) calls.push({ to: t, data: '0x' + QSEL.decimals, key: `${t}|decimals` })
  return calls
}

/**
 * The quoting route of one pool from its own answers, or a reason it has none. The route belongs to the pool's own pair
 * (the stable and one other token), never to the token it was listed under: the run checks that token against the pair
 * before every quote (an aggregator can list one pool under two tokens). With `token`, the pair must hold it as well.
 */
export function classifyPool (chain, answers, token = null) {
  const stable = STABLE[chain].address
  const factory = addrOf(answers.factory)
  const t0 = addrOf(answers.token0), t1 = addrOf(answers.token1)
  if (!factory || !t0 || !t1) return { kind: null, reason: 'not_a_pool' }
  if (t0 === t1 || (t0 !== stable && t1 !== stable)) return { kind: null, reason: 'pair_mismatch', factory }
  if (token && t0 !== token && t1 !== token) return { kind: null, reason: 'pair_mismatch', factory }
  const base = { factory, token0: t0, token1: t1 }
  const uni = UNISWAP[chain]
  if (factory === uni.v3Factory && okWords(answers.fee, 1)) return { ...base, kind: 'univ3', fee: Number(UINT(answers.fee.data, 0)), quoter: uni.quoterV2 }
  if (chain === 'base') {
    const slip = SLIPSTREAM.find((s) => s.factory === factory)
    if (slip && okWords(answers.tickSpacing, 1)) return { ...base, kind: slip.kind === 'metaquoter' ? 'meta' : 'slip', tickSpacing: Number(BigInt.asIntN(24, UINT(answers.tickSpacing.data, 0))), quoter: slip.quoter }
  }
  const v2 = (V2_FACTORIES[chain] || []).find((f) => f.address === factory)
  if (v2 && v2.by === 'stable' && okWords(answers.stable, 1)) return { ...base, kind: 'aerov2', stable: UINT(answers.stable.data, 0) === 1n }
  if (v2 && v2.by === 'pair' && okWords(answers.getReserves, 2)) return { ...base, kind: 'univ2' }
  return { kind: null, reason: 'no_quoter', factory }
}

/** The factory's own getter that must name the pool back, for a classified route; null when the route has none. */
export function ownershipCall (meta) {
  const pair = abi.addr(meta.token0) + abi.addr(meta.token1)
  switch (meta.kind) {
    case 'univ3': return { to: meta.factory, data: '0x' + SEL.getPoolByFee + pair + abi.uint(meta.fee) }
    case 'slip': case 'meta': return { to: meta.factory, data: '0x' + SEL.getPoolBySpacing + pair + abi.int(meta.tickSpacing) }
    case 'univ2': return { to: meta.factory, data: '0x' + SEL.getPair + pair }
    case 'aerov2': return { to: meta.factory, data: '0x' + SEL.getPoolByStable + pair + abi.uint(meta.stable ? 1 : 0) }
    default: return null
  }
}

/** A v4 pool id the recorder lists: quoted only when it is the hookless pool of a standard fee and tick spacing. */
export function v4Route (chain, poolId, token) {
  for (const k of V4_KEYS) {
    const key = v4KeyOf(token, STABLE[chain].address, k)
    if (v4PoolId(key) === poolId) return { kind: 'univ4', key, quoter: UNISWAP[chain].v4Quoter }
  }
  return { kind: null, reason: 'v4_hooked_or_unknown' }
}

// ---- quotes

const pow10 = (d) => 10n ** BigInt(d)
/** The input amount of one leg: dollars of the stable for a buy, tokens worth that many dollars at the pool's price for a sell. */
export function amountIn ({ side, usd, price, stableDecimals, tokenDecimals }) {
  if (side === 'buy') return BigInt(usd) * pow10(stableDecimals)
  const tokens = usd / price
  if (!(tokens > 0) || !Number.isFinite(tokens * 1e6)) return null
  // Six significant digits are enough for a size; BigInt keeps the decimals exact.
  const scaled = BigInt(Math.round(tokens * 1e6))
  return tokenDecimals >= 6 ? scaled * pow10(tokenDecimals - 6) : scaled / pow10(6 - tokenDecimals)
}

/** The eth_call of one leg, or null for a route with no call of its own (univ2 is priced from its reserves). */
export function quoteCall (chain, meta, { tokenIn, tokenOut, amount, pool }) {
  switch (meta.kind) {
    case 'univ3': return { to: meta.quoter, data: encodeUniV3({ tokenIn, tokenOut, amountIn: amount, fee: meta.fee }) }
    case 'univ4': { const data = encodeQuoteV4({ key: meta.key, zeroForOne: low(tokenIn) === meta.key.currency0, amountIn: amount }); return data ? { to: meta.quoter, data } : null }
    case 'slip': return { to: meta.quoter, data: encodeSlipQuote({ tokenIn, tokenOut, amountIn: amount, tickSpacing: meta.tickSpacing }) }
    case 'meta': return { to: meta.quoter, data: encodeMetaQuote({ pool, tokenIn, amountIn: amount }) }
    case 'aerov2': return { to: pool, data: '0x' + QSEL.getAmountOut + abi.uint(amount) + abi.addr(tokenIn) }
    default: return null
  }
}

/** The two tokens a route trades, lowercased. */
export function pairOf (meta) {
  if (!meta || !meta.kind) return []
  return meta.kind === 'univ4' ? [low(meta.key?.currency0), low(meta.key?.currency1)] : [low(meta.token0), low(meta.token1)]
}

/**
 * The price a token's sell legs are sized by: the median of its listed pools' prices in the run, the same for every pool
 * of the token. ⚠ Not each pool's own price: that is its last trade, and one wash trade on a pool would otherwise choose
 * how many tokens that pool is asked to sell (and the same amount everywhere is what a cross-pool gap compares).
 */
export function sizePrice (pools) {
  const xs = pools.map((p) => p.price_usd).filter((x) => x > 0 && Number.isFinite(x)).sort((a, b) => a - b)
  if (!xs.length) return null
  // The lower median: with two pools (the fewest a token is quoted with) a mean would let one washed price set the size,
  // and a high last trade must never shrink every pool's sell. A low one inflates it visibly instead (impact, revert), and
  // the study already drops a snapshot whose pools disagree by more than its plausibility bound.
  return xs[(xs.length - 1) >> 1]
}

/** Constant-product output with Uniswap v2's 0.3% fee (every by:'pair' factory in V2_FACTORIES is a Uniswap v2). */
export function v2Out (amount, reserveIn, reserveOut) {
  if (!(reserveIn > 0n && reserveOut > 0n && amount > 0n)) return null
  const inFee = amount * 997n
  return (inFee * reserveOut) / (reserveIn * 1000n + inFee)
}

// ---- the run

function budget (out, now) {
  const file = path.join(out, 'budget.json')
  let b = { day: dayOf(now), calls: 0 }
  let st = null
  try { st = fs.statSync(file) } catch { /* a first run */ }
  if (st) {
    let j = null
    try { j = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { /* below */ }
    if (j && j.day === b.day && Number.isInteger(j.calls) && j.calls >= 0) b = j
    // ⚠ A counter that cannot be read but was written today closes the day: it never restarts the count at zero.
    else if (!(j && typeof j.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(j.day) && j.day !== b.day) && dayOf(st.mtimeMs) === b.day) b = { day: b.day, calls: DAILY_CALL_CAP }
  }
  return {
    get calls () { return b.calls },
    take () {
      if (b.calls >= DAILY_CALL_CAP) return false
      b.calls++
      fs.writeFileSync(file + '.tmp', JSON.stringify(b)); fs.renameSync(file + '.tmp', file)
      return true
    },
  }
}

async function rpc (fetchImpl, url, method, params) {
  // The timeout's signal also bounds reading the body; a redirect would be a second, uncounted request, so it is refused.
  const r = await fetchImpl(url, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(RPC_TIMEOUT_MS) })
  if (!r.ok) throw new Error(`rpc answered ${r.status}`)
  if (Number(r.headers?.get?.('content-length')) > MAX_RESPONSE_BYTES) throw new Error('rpc: answer too large')
  const text = await r.text()
  if (text.length > MAX_RESPONSE_BYTES) throw new Error('rpc: answer too large')
  let j = null
  try { j = JSON.parse(text) } catch { throw new Error('rpc: not json') }
  if (!j || j.error || typeof j.result !== 'string') throw new Error('rpc: ' + String(j?.error?.message || 'no result').replace(/[^\x20-\x7e]/g, '').slice(0, 120))
  return j.result
}

async function ethCall (fetchImpl, url, calls, tag = 'latest') {
  const res = decodeAggregate3Result(await rpc(fetchImpl, url, 'eth_call', [{ to: MULTICALL3, data: encodeAggregate3(calls) }, tag]))
  if (res.length !== calls.length) throw new Error('aggregate3: result count')
  return res
}

/**
 * Every call through the budget, chunked; throws cap_reached when the day's cap stops it.
 * `pin`: when the calls take more than one chunk, the chain's block number is asked first (eth_blockNumber, one more
 * request) and every chunk is asked at it, so one line is one block however many chunks it takes (a cross-pool gap must
 * never mix two blocks). ⚠ Not Multicall3's getBlockNumber: on an Arbitrum chain (Robinhood Chain) block.number inside a
 * call is the L1 block, which names no block of the chain itself.
 * `tolerant`: a chunk the node refuses comes back as failed subcalls (its legs are skipped), and so does every chunk
 * after it, without another request; the chunks before it still count.
 */
async function askAll (fetchImpl, url, calls, bud, { pin = false, tolerant = false, info = {} } = {}) {
  const out = []
  let tag = 'latest', lastErr = null
  info.chunks = 0; info.chunk_errors = 0; info.block = null
  if (pin && calls.length > SUBCALLS_PER_CHUNK) {
    if (!bud.take()) throw Object.assign(new Error('cap_reached'), { code: 'cap_reached' })
    const n = await rpc(fetchImpl, url, 'eth_blockNumber', [])
    if (!/^0x[0-9a-f]{1,16}$/i.test(n)) throw new Error('rpc: no block number')
    // One block behind the head: a balanced public RPC can send the next request to a node that has not seen the head yet.
    const b = BigInt(n) > 0n ? BigInt(n) - 1n : 0n
    tag = '0x' + b.toString(16)
    info.block = Number(b)
  }
  for (let i = 0; i < calls.length; i += SUBCALLS_PER_CHUNK) {
    // After one refused chunk the node is not asked again this run: the rest come back failed, uncharged.
    if (lastErr) { out.push(...calls.slice(i, i + SUBCALLS_PER_CHUNK).map(() => ({ success: false, data: '0x', notAsked: true }))); continue }
    if (!bud.take()) throw Object.assign(new Error('cap_reached'), { code: 'cap_reached' })
    const part = calls.slice(i, i + SUBCALLS_PER_CHUNK)
    info.chunks++
    try {
      out.push(...await ethCall(fetchImpl, url, part, tag))
    } catch (e) {
      if (!tolerant) throw e
      lastErr = e; info.chunk_errors++; info.error = e
      out.push(...part.map(() => ({ success: false, data: '0x', notAsked: true })))
    }
  }
  return out
}

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return d } }
const writeJson = (f, v) => { fs.writeFileSync(f + '.tmp', JSON.stringify(v)); fs.renameSync(f + '.tmp', f) }

export async function runChain ({ chain, root, out, fetchImpl = fetch, now = Date.now, bud }) {
  const t0 = now()
  const status = { at: new Date(t0).toISOString(), chain, ok: false, calls: 0, tokens: 0, pools: 0, quoted_legs: 0, skipped: {} }
  const skip = (why) => { status.skipped[why] = (status.skipped[why] || 0) + 1 }
  const callsBefore = bud.calls
  try {
    const peg = lastPegRun(root, { now: t0 })
    if (!peg.ok) { status.reason = peg.reason; return status }
    status.peg_run_at = peg.observed_at
    const targets = targetsOf(chain, peg.rows)
    status.tokens = targets.length
    if (!targets.length) { status.ok = true; status.reason = 'nothing_to_quote'; return status }
    const dir = path.join(out, chain)
    fs.mkdirSync(dir, { recursive: true })
    const metaFile = path.join(dir, 'pools-meta.json')
    let meta = readJson(metaFile, null)
    const isObj = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x)
    // A file of another shape starts over (and says so) instead of failing every run.
    if (!(isObj(meta) && isObj(meta.pools) && isObj(meta.decimals))) { if (meta !== null) status.meta_reset = true; meta = { pools: {}, decimals: {} } }
    const url = ONCHAIN[chain].rpc
    const stable = STABLE[chain].address
    if (peg.tail_cut) status.peg_tail_cut = true

    // Discovery of what is new: pools by their own answers, decimals of every token and the stable. A v4 id is never
    // kept: its route is derived from the token it is listed under on every run (no call). A pool found unquotable is
    // asked again once NEGATIVE_RETRY_MS has passed; a pool not listed for META_FORGET_MS is forgotten.
    const routes = new Map()
    const newPools = []
    for (const t of targets) for (const p of t.pools) {
      if (isPoolId(p.pool)) { routes.set(`${t.token}|${p.pool}`, v4Route(chain, p.pool, t.token)); continue }
      const known = meta.pools[p.pool]
      const fresh = isObj(known) && (known.kind || (Number.isFinite(known.at) && t0 - known.at < NEGATIVE_RETRY_MS))
      if (fresh) { known.seen = t0; continue }
      if (!newPools.some((x) => x.pool === p.pool)) newPools.push({ pool: p.pool })
    }
    const asking = new Set(newPools.map((x) => x.pool))
    for (const [k, v] of Object.entries(meta.pools)) if (!asking.has(k) && !(isObj(v) && Number.isFinite(v.seen) && t0 - v.seen < META_FORGET_MS)) delete meta.pools[k]
    const newTokens = [...new Set([stable, ...targets.map((t) => t.token)])].filter((t) => !Number.isInteger(meta.decimals[t]))
    if (newPools.length || newTokens.length) {
      const calls = discoveryCalls(newPools.map((p) => p.pool), newTokens)
      const res = await askAll(fetchImpl, url, calls, bud)
      const by = new Map(calls.map((c, i) => [c.key, res[i]]))
      for (const p of newPools) {
        const a = Object.fromEntries(POOL_ASKS.map((s) => [s, by.get(`${p.pool}|${s}`)]))
        meta.pools[p.pool] = { ...classifyPool(chain, a), at: t0, seen: t0 }
      }
      // The second batch: each classified pool's factory must name it back.
      const owned = newPools.map((p) => ({ p, c: meta.pools[p.pool].kind ? ownershipCall(meta.pools[p.pool]) : null })).filter((x) => x.c)
      if (owned.length) {
        const ores = await askAll(fetchImpl, url, owned.map((x) => x.c), bud)
        owned.forEach((x, i) => { if (addrOf(ores[i]) !== x.p.pool) meta.pools[x.p.pool] = { kind: null, reason: 'factory_disowns', factory: meta.pools[x.p.pool].factory, at: t0, seen: t0 } })
      }
      for (const t of newTokens) { const r = by.get(`${t}|decimals`); if (okWords(r, 1)) { const d = Number(UINT(r.data, 0)); if (d >= 0 && d <= 36) meta.decimals[t] = d } }
    }
    writeJson(metaFile, meta)
    const sd = meta.decimals[stable]
    if (!Number.isInteger(sd)) { status.reason = 'stable_decimals_unknown'; return status }

    // The quote batch: the block first, every leg of every quotable pool, the reserves of every v2 pair.
    const calls = [{ to: MULTICALL3, data: '0x' + QSEL.getBlockNumber }]
    const legs = []
    const lines = []
    for (const t of targets) {
      const td = meta.decimals[t.token]
      const sp = sizePrice(t.pools)
      const tok = { token: t.token, symbol: t.symbol, isin: t.isin, multiplier: t.multiplier, token_decimals: Number.isInteger(td) ? td : null, size_price_usd: sp, pools: [] }
      lines.push(tok)
      for (const p of t.pools) {
        const m = (isPoolId(p.pool) ? routes.get(`${t.token}|${p.pool}`) : meta.pools[p.pool]) || { kind: null, reason: 'unknown' }
        const row = { pool: p.pool, dex_id: p.dex_id, kind: m.kind, price_usd: p.price_usd, liquidity_usd: p.liquidity_usd, legs: {} }
        tok.pools.push(row)
        status.pools++
        if (!m.kind) { row.skip = m.reason || 'no_quoter'; skip(row.skip); continue }
        // The route is the pool's own pair: the token it is listed under must be the pair's other side.
        if (t.token === stable || !pairOf(m).includes(t.token)) { row.skip = 'pair_mismatch'; skip(row.skip); continue }
        if (!Number.isInteger(td)) { row.skip = 'token_decimals_unknown'; skip(row.skip); continue }
        let reservesAt = null
        if (m.kind === 'univ2') { reservesAt = calls.length; calls.push({ to: p.pool, data: '0x' + QSEL.getReserves }) }
        for (const usd of SIZES_USD) for (const side of ['buy', 'sell']) {
          const amount = amountIn({ side, usd, price: sp, stableDecimals: sd, tokenDecimals: td })
          const name = `${side}_${usd}`
          if (amount == null || amount <= 0n) { row.legs[name] = null; skip('leg_no_amount'); continue }
          const tokenIn = side === 'buy' ? stable : t.token, tokenOut = side === 'buy' ? t.token : stable
          const c = quoteCall(chain, m, { tokenIn, tokenOut, amount, pool: p.pool })
          if (!c && m.kind !== 'univ2') { row.legs[name] = null; skip('leg_not_encodable'); continue }
          legs.push({ row, name, amount, tokenIn, reservesAt, at: c ? calls.length : null, meta: m })
          if (c) calls.push(c)
        }
      }
    }
    const info = {}
    const res = await askAll(fetchImpl, url, calls, bud, { pin: true, tolerant: true, info })
    // The line's block: the pinned one; else Multicall3's block.number, which is the chain's own only off Arbitrum.
    status.block = info.block ?? (L1_BLOCK_NUMBER.has(chain) || !okWords(res[0], 1) ? null : Number(UINT(res[0].data, 0)))
    status.chunks = info.chunks
    if (info.chunk_errors) status.chunk_errors = info.chunk_errors
    for (const l of legs) {
      let outAmt = null
      if (l.meta.kind === 'univ2') {
        const r = res[l.reservesAt]
        if (okWords(r, 2)) { const r0 = UINT(r.data, 0), r1 = UINT(r.data, 1); const inIs0 = low(l.tokenIn) === l.meta.token0; outAmt = v2Out(l.amount, inIs0 ? r0 : r1, inIs0 ? r1 : r0) }
      } else {
        const r = res[l.at]
        if (okWords(r, 1)) outAmt = UINT(r.data, 0)
      }
      // A leg whose chunk the node refused was never asked: not a revert.
      if (res[l.meta.kind === 'univ2' ? l.reservesAt : l.at]?.notAsked) { l.row.legs[l.name] = null; skip('leg_not_asked'); continue }
      if (outAmt != null && outAmt > 0n) { l.row.legs[l.name] = { in: l.amount.toString(), out: outAmt.toString() }; status.quoted_legs++ } else { l.row.legs[l.name] = null; skip('leg_reverted') }
    }
    // A refused batch with nothing quoted is a failed run, not an empty line.
    if (info.chunk_errors && !status.quoted_legs) throw info.error
    const line = { at: status.at, chain, block: status.block, chunk_errors: info.chunk_errors, peg_run_at: peg.observed_at, stable: { address: stable, decimals: sd }, tokens: lines }
    fs.appendFileSync(path.join(dir, `quotes-${dayOf(t0)}.jsonl`), JSON.stringify(line) + '\n')
    status.ok = true
    return status
  } catch (e) {
    status.reason = e?.code === 'cap_reached' ? 'cap_reached' : 'error'
    status.error = String(e?.message || e).replace(/[^\x20-\x7e]/g, '').slice(0, 160)
    return status
  } finally {
    status.calls = bud.calls - callsBefore
    status.ms = now() - t0
  }
}

export async function runPegQuotes ({ out = DEFAULT_OUT, chains = CHAINS, roots = {}, fetchImpl = fetch, now = Date.now } = {}) {
  fs.mkdirSync(out, { recursive: true })
  const bud = budget(out, now())
  const statuses = []
  for (const chain of chains) {
    const root = roots[chain] || process.env[DATA_ROOT_ENV[chain]] || POS_DATA_ROOT[chain]
    const s = await runChain({ chain, root, out, fetchImpl, now, bud })
    fs.appendFileSync(path.join(out, `status-${dayOf(now())}.jsonl`), JSON.stringify(s) + '\n')
    statuses.push(s)
  }
  return statuses
}

if (isEntryPoint(import.meta.url)) {
  // The provider dossier's counters: one line of RPC requests by node when the job exits.
  installRpcUsage({ service: 'stp-peg-quotes', script: 'peg-quotes' })
  const arg = (k) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : null }
  const chain = arg('chain')
  const chains = chain ? [chain] : CHAINS
  if (!chains.every((c) => CHAINS.includes(c))) { console.error('--chain takes base or robinhood'); process.exit(2) }
  try {
    const st = await runPegQuotes({ out: arg('out') || process.env.POS_PEG_QUOTES_DIR || DEFAULT_OUT, chains })
    // One line per chain on stderr, counts only (deployment/STATS.md: every job says one line when it exits).
    for (const s of st) console.error(`peg-quotes ${s.chain}: ${s.ok ? 'ok' : 'failed'} ${s.reason || ''} tokens=${s.tokens} pools=${s.pools} legs=${s.quoted_legs} calls=${s.calls}`.replace(/ +/g, ' '))
  } catch (e) {
    console.error('peg-quotes: could not run:', String(e?.message || e).slice(0, 160))
  }
  process.exit(0)
}
