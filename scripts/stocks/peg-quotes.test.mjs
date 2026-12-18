// scripts/stocks/peg-quotes.test.mjs: the quote job on a fake chain (no network): what it reads from the recorder, how
// it names each pool's quoter, what one run writes, the daily cap, and that a failure writes a status line and nothing else.
//
// Run: node scripts/stocks/peg-quotes.test.mjs

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runPegQuotes, targetsOf, classifyPool, v4Route, amountIn, v2Out, lastPegRun, sizePrice, QSEL, STABLE, DAILY_CALL_CAP, SUBCALLS_PER_CHUNK, NEGATIVE_RETRY_MS } from './peg-quotes.mjs'
import { decodeAggregate3Calldata, encodeAggregate3Result, args as abi, V2_FACTORIES, SEL } from './onchain-pools.mjs'
import { UNISWAP, V4_KEYS, v4KeyOf, v4PoolId, SELECTORS as UNI } from '../../apps/simulate/quote-uniswap.mjs'
import { SLIPSTREAM } from '../../apps/simulate/quote-aerodrome.mjs'
import { runStockPeg } from './stock-peg.mjs'
import { COINBASE_URL } from '../../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
// The repository's own convention: one line per check, ok or FAIL (the mutation locks read the FAIL lines).
async function test (label, fn) {
  try { await fn(); passed++; console.log('  ok   ' + label) } catch (e) {
    failed++; const l = '  FAIL ' + label + ': ' + String(e && e.message).split('\n')[0].slice(0, 200); failures.push(l); console.log(l)
  }
}

// Every temporary directory a check makes is removed when the suite exits, whatever happened.
const temps = []
const tmp = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); temps.push(d); return d }
process.on('exit', () => { for (const d of temps) { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* already gone */ } } })

const NOW = Date.parse('2026-12-16T12:20:00Z')
const TOKEN = '0x' + 'ab'.repeat(20)
const USDC = STABLE.base.address
const P3 = '0x' + '31'.repeat(20) // uniswap v3
const PM = '0x' + '32'.repeat(20) // aerodrome slipstream v3 (metaquoter)
const P2 = '0x' + '33'.repeat(20) // uniswap v2
const PX = '0x' + '34'.repeat(20) // some other fork
const PF = '0x' + '35'.repeat(20) // a contract that claims Uniswap's v3 factory, which does not name it
const word = (n) => abi.uint(n)
const ok = (hex) => ({ success: true, data: '0x' + hex })
const FAIL = { success: false, data: '0x' }

/** A recorder's directory: its rows, and a manifest for each run that finished (`unfinished` names one that has not). */
function pegTree (rows, { day = '2026-12-16', unfinished = [] } = {}) {
  const root = tmp('pq-')
  fs.mkdirSync(path.join(root, 'stock-peg'))
  fs.writeFileSync(path.join(root, 'stock-peg', `stock-peg-${day}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  const runs = [...new Map(rows.filter((r) => !unfinished.includes(r.run_id)).map((r) => [r.run_id, { run_id: r.run_id, started_at: r.observed_at, finished_at: r.observed_at }])).values()]
  fs.writeFileSync(path.join(root, 'stock-peg', `stock-peg-runs-${day}.jsonl`), runs.map((r) => JSON.stringify(r)).join('\n') + '\n')
  return root
}
const pegRow = (run, at, pools, extra = {}) => ({ run_id: run, observed_at: at, token_address: TOKEN, symbol: 'NVDAc', isin: 'US67066G1040', multiplier: 1, pools: { top: pools }, ...extra })
const pool = (addr, quote = 'USDC', extra = {}) => ({ pair_address: addr, dex_id: 'x', quote_symbol: quote, price_usd: 180, liquidity_usd: 50000, ...extra })

/** A fake Base node: answers each aggregate3 subcall from `answer(to, selector, data)`, counting requests. */
function fakeNode (answer, { failRequest = () => false } = {}) {
  const seen = { requests: 0, subcalls: 0, maxChunk: 0, tags: [], asked: [] }
  const fetchImpl = async (_url, init) => {
    seen.requests++
    if (init.redirect !== 'error') throw new Error('a redirect must be refused')
    const body = JSON.parse(init.body)
    if (body.method === 'eth_blockNumber') {
      seen.tags.push('blockNumber')
      if (failRequest(seen.requests)) return { ok: false, status: 502 }
      const text = JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x7c' })
      return { ok: true, headers: new Headers(), text: async () => text }
    }
    seen.tags.push(body.params[1])
    const calls = decodeAggregate3Calldata(body.params[0].data)
    seen.subcalls += calls.length
    seen.maxChunk = Math.max(seen.maxChunk, calls.length)
    seen.asked.push(...calls.map((c) => ({ to: c.to.toLowerCase(), data: c.data.toLowerCase() })))
    if (failRequest(seen.requests)) return { ok: false, status: 502 }
    const res = calls.map((c) => answer(c.to.toLowerCase(), c.data.slice(2, 10), c.data.toLowerCase()) || FAIL)
    const text = JSON.stringify({ jsonrpc: '2.0', id: 1, result: encodeAggregate3Result(res) })
    return { ok: true, headers: new Headers(), text: async () => text }
  }
  return { fetchImpl, seen }
}
const wordAt = (data, i) => data.slice(10 + i * 64, 10 + (i + 1) * 64)
const addrAt = (data, i) => '0x' + wordAt(data, i).slice(24)
const UNIV3 = UNISWAP.base.v3Factory
const META = SLIPSTREAM.find((s) => s.kind === 'metaquoter')
const V2 = V2_FACTORIES.base.find((f) => f.by === 'pair').address
function baseChain (to, s, data = '') {
  const pools = { [P3]: UNIV3, [PF]: UNIV3, [PM]: META.factory, [P2]: V2, [PX]: '0x' + '99'.repeat(20) }
  if (to === UNIV3 && s === SEL.getPoolByFee) return ok(abi.addr(P3))
  if (to === META.factory && s === SEL.getPoolBySpacing) return ok(abi.addr(PM))
  if (to === V2 && s === SEL.getPair) return ok(abi.addr(P2))
  if (pools[to]) {
    if (s === QSEL.factory) return ok(abi.addr(pools[to]))
    if (s === QSEL.token0) return ok(abi.addr(USDC < TOKEN ? USDC : TOKEN))
    if (s === QSEL.token1) return ok(abi.addr(USDC < TOKEN ? TOKEN : USDC))
    if (s === QSEL.fee && (to === P3 || to === PF)) return ok(word(3000))
    if (s === QSEL.tickSpacing && to === PM) return ok(word(100))
    if (s === QSEL.getReserves && to === P2) return ok(word(1_000_000n * 10n ** 6n) + word(5_555n * 10n ** 18n) + word(0))
    return null
  }
  if (s === QSEL.decimals) return ok(word(to === USDC ? 6 : 18))
  if (s === QSEL.getBlockNumber) return ok(word(123))
  // The quoter answers by direction: 42 for the stable in (a buy), 44 for the token in (a sell).
  if (to === UNISWAP.base.quoterV2 && s === UNI.quoteV3) return ok(word(addrAt(data, 0) === USDC ? 42n : 44n) + word(0) + word(0) + word(0))
  if (to === META.quoter) return ok(word(43n) + word(0) + word(0))
  return null
}

await test('targets: two or more pools against the stable, no frozen pool, one entry per pool', () => {
  const rows = [pegRow('r', '2026-12-16T12:10:00Z', [pool(P3), pool(PM), pool(P3), pool(PX, 'WETH'), pool(P2, 'USDC', { frozen: true })])]
  const t = targetsOf('base', rows)
  assert.equal(t.length, 1)
  assert.deepEqual(t[0].pools.map((p) => p.pool), [P3, PM])
  assert.equal(targetsOf('base', [pegRow('r', 'x', [pool(P3), pool(PX, 'WETH')])]).length, 0)
})

await test('last run: only the newest FINISHED run, never one the recorder is still writing; refused when it is stale', () => {
  const root = pegTree([pegRow('old', '2026-12-16T11:55:00Z', [pool(P3)]), pegRow('new', '2026-12-16T12:10:00Z', [pool(P3), pool(PM)]), pegRow('writing', '2026-12-16T12:15:00Z', [pool(P2)])], { unfinished: ['writing'] })
  const r = lastPegRun(root, { now: NOW })
  assert.equal(r.ok, true)
  assert.equal(r.run_id, 'new')
  assert.equal(r.rows.length, 1)
  assert.equal(r.rows[0].observed_at, '2026-12-16T12:10:00Z')
  assert.equal(lastPegRun(root, { now: NOW + 3 * 3600e3 }).reason, 'peg_stale')
  assert.equal(lastPegRun(root, { now: NOW - 3600e3 }).reason, 'peg_future')
  assert.equal(lastPegRun('/no/such/root', { now: NOW }).reason, 'peg_unreadable')
})

await test('last run: read in the middle of a peg run being written, the finished run is taken whole and nothing torn', () => {
  // The quote job starts while stp-peg is still appending (its runs take minutes, its timer is *:7/15): the day file
  // ends in a half-written row of the running run, and its manifest line may be half-written too.
  const root = pegTree([pegRow('new', '2026-12-16T12:10:00Z', [pool(P3), pool(PM)]), pegRow('writing', '2026-12-16T12:15:00Z', [pool(P2)])], { unfinished: ['writing'] })
  const dir = path.join(root, 'stock-peg')
  const half = (o) => JSON.stringify(o).slice(0, 40)
  fs.appendFileSync(path.join(dir, 'stock-peg-2026-12-16.jsonl'), half(pegRow('writing', '2026-12-16T12:16:00Z', [pool(P3)])))
  fs.appendFileSync(path.join(dir, 'stock-peg-runs-2026-12-16.jsonl'), half({ run_id: 'writing', started_at: '2026-12-16T12:15:00Z', finished_at: '2026-12-16T12:18:00Z' }))
  const r = lastPegRun(root, { now: NOW })
  assert.equal(r.ok, true)
  assert.equal(r.run_id, 'new')
  assert.deepEqual(r.rows.map((x) => x.pools.top.map((p) => p.pair_address)), [[P3, PM]])
  // A whole manifest line with no finish (the recorder's run row before it ends) names no run either.
  fs.appendFileSync(path.join(dir, 'stock-peg-runs-2026-12-16.jsonl'), '\n' + JSON.stringify({ run_id: 'writing', started_at: '2026-12-16T12:15:00Z', finished_at: null }) + '\n')
  const r2 = lastPegRun(root, { now: NOW })
  assert.equal(r2.ok, true)
  assert.equal(r2.run_id, 'new')
})

// lastPegRun is safe beside a running stp-peg only because the recorder appends every row of a run BEFORE the run's
// manifest line, on every path: a clean run, and a run that fails half-way (it still writes its manifest, marked
// aborted: "one row per run, ALWAYS"). These run the real recorder and watch the order its appends land in.
async function recorderAppends ({ failOnRow = 0 } = {}) {
  const root = tmp('pq-rec-')
  const toks = ['a1', 'a2', 'a3'].map((h) => '0x' + h.repeat(20))
  const body = (b) => ({ ok: true, status: 200, json: async () => b, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(b)).buffer })
  const coinbase = body({ tokens: toks.map((a, i) => ({ contract_address: a, symbol: `T${i}c`, isin: `US${i}`, multiplier: '1', nav_price: '100', nav_price_updated_at: '2026-12-16T11:00:00Z', total_supply: '10' })) })
  const pair = (a) => ({ pairAddress: '0x' + '12'.repeat(20), dexId: 'aerodrome', baseToken: { address: a }, quoteToken: { address: STABLE.base.address, symbol: 'USDC' }, priceUsd: '101', liquidity: { usd: 2_000_000 }, volume: { h24: 1000 } })
  const fetchImpl = async (url) => {
    const u = String(url)
    if (u.startsWith(COINBASE_URL)) return coinbase
    const m = u.match(/token-pairs\/v1\/[a-z]+\/(0x[0-9a-f]{40})$/)
    if (m) return body([pair(m[1])])
    return { ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) }
  }
  const order = [] // { kind: 'row'|'manifest', run_id, finished_at }
  const real = fs.appendFileSync
  let rowsSeen = 0
  fs.appendFileSync = function (file, data, ...rest) {
    const base = path.basename(String(file))
    if (/^stock-peg-\d{4}-\d{2}-\d{2}\.jsonl$/.test(base)) {
      rowsSeen++
      if (rowsSeen === failOnRow) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
      const r = JSON.parse(String(data)); order.push({ kind: 'row', run_id: r.run_id })
    } else if (/^stock-peg-runs-\d{4}-\d{2}-\d{2}\.jsonl$/.test(base)) {
      const r = JSON.parse(String(data)); order.push({ kind: 'manifest', run_id: r.run_id, finished_at: r.finished_at, aborted: r.aborted ?? null })
    }
    return real.call(this, file, data, ...rest)
  }
  let error = null
  try {
    // Its own env: the private raw store off and pointed inside the temporary root, whatever this process carries.
    await runStockPeg({ chain: 'base', root, now: () => NOW, paceMs: 0, geckoPaceMs: 0, log: () => {}, onHistoryError: () => {}, fetchImpl,
      env: { ...process.env, STP_RAW_SNAPSHOTS: '', STP_RAW_DIR: path.join(root, 'stp-raw') } })
  } catch (e) { error = e } finally { fs.appendFileSync = real }
  return { root, order, error }
}
const manifestAfterRows = (order) => {
  const m = order.findIndex((x) => x.kind === 'manifest')
  return m >= 0 && order.filter((x) => x.kind === 'manifest').length === 1 && order.every((x, i) => x.kind !== 'row' || (i < m && x.run_id === order[m].run_id))
}

await test('the recorder, run for real: every row of a run is appended before its one manifest line, the only line with finished_at', async () => {
  const { root, order, error } = await recorderAppends()
  assert.equal(error, null)
  assert.equal(order.filter((x) => x.kind === 'row').length, 3, JSON.stringify(order))
  assert.ok(manifestAfterRows(order), JSON.stringify(order))
  assert.ok(Number.isFinite(Date.parse(order.at(-1).finished_at)))
  const r = lastPegRun(root, { now: NOW + 60e3 })
  assert.equal(r.ok, true)
  assert.equal(r.rows.length, 3)
})

await test('...and a run that fails half-way (the disk fills on its second row) still writes its manifest only after the rows it did write', async () => {
  const { root, order, error } = await recorderAppends({ failOnRow: 2 })
  assert.equal(error, null, 'a failed write ends the run, it does not escape it')
  assert.equal(order.filter((x) => x.kind === 'row').length, 1, JSON.stringify(order))
  assert.ok(manifestAfterRows(order), JSON.stringify(order))
  assert.match(String(order.at(-1).aborted), /ENOSPC/)
  // The reader takes that run as it stands: its one row, nothing from a run still to come.
  const r = lastPegRun(root, { now: NOW + 60e3 })
  assert.equal(r.ok, true)
  assert.equal(r.rows.length, 1)
})

await test('classify: a pool is quoted only through the deployment its own factory() names', () => {
  const a = (to) => Object.fromEntries(['factory', 'token0', 'token1', 'fee', 'tickSpacing', 'getReserves'].map((s) => [s, baseChain(to, QSEL[s])]))
  assert.equal(classifyPool('base', a(P3), TOKEN).kind, 'univ3')
  assert.equal(classifyPool('base', a(P3), TOKEN).fee, 3000)
  assert.equal(classifyPool('base', a(PM), TOKEN).kind, 'meta')
  assert.equal(classifyPool('base', a(P2), TOKEN).kind, 'univ2')
  assert.equal(classifyPool('base', a(PX), TOKEN).reason, 'no_quoter')
  assert.equal(classifyPool('base', a(P3), '0x' + 'cd'.repeat(20)).reason, 'pair_mismatch')
  assert.equal(classifyPool('base', {}, TOKEN).reason, 'not_a_pool')
})

await test('v4: a listed id is quoted only when it is the hookless pool of a standard key', () => {
  const key = v4KeyOf(TOKEN, USDC, V4_KEYS[1])
  const r = v4Route('base', v4PoolId(key), TOKEN)
  assert.equal(r.kind, 'univ4')
  assert.deepEqual(r.key, key)
  assert.equal(v4Route('base', '0x' + '77'.repeat(32), TOKEN).reason, 'v4_hooked_or_unknown')
})

await test('amounts: dollars of the stable in, or tokens worth that many dollars; v2 output with its 0.3% fee', () => {
  assert.equal(amountIn({ side: 'buy', usd: 100, price: 180, stableDecimals: 6, tokenDecimals: 18 }), 100_000_000n)
  assert.equal(amountIn({ side: 'sell', usd: 1000, price: 200, stableDecimals: 6, tokenDecimals: 18 }), 5n * 10n ** 18n)
  assert.equal(amountIn({ side: 'sell', usd: 100, price: 0, stableDecimals: 6, tokenDecimals: 18 }), null)
  assert.equal(v2Out(1000n, 1_000_000n, 1_000_000n), 996n)
  assert.equal(v2Out(1000n, 0n, 1n), null)
})

await test('a run writes one quotes line per chain, legs per pool, the reasons for the rest (a pool its factory disowns among them), within the budget', async () => {
  const root = pegTree([pegRow('r1', '2026-12-16T12:10:00Z', [pool(P3), pool(PM), pool(P2), pool(PX), pool(PF)])])
  const out = tmp('pqo-')
  const { fetchImpl, seen } = fakeNode(baseChain)
  const [s] = await runPegQuotes({ out, chains: ['base'], roots: { base: root }, fetchImpl, now: () => NOW })
  assert.equal(s.ok, true, JSON.stringify(s))
  assert.equal(seen.requests, 3) // discovery, the factories naming their pools back, then one quote batch
  assert.equal(s.calls, 3)
  const line = JSON.parse(fs.readFileSync(path.join(out, 'base', 'quotes-2026-12-16.jsonl'), 'utf8').trim())
  assert.equal(line.block, 123)
  const byPool = Object.fromEntries(line.tokens[0].pools.map((p) => [p.pool, p]))
  assert.deepEqual(byPool[P3].legs.buy_100, { in: '100000000', out: '42' })
  assert.equal(byPool[PM].legs.sell_1000.out, '43')
  assert.ok(BigInt(byPool[P2].legs.buy_1000.out) > 0n)
  assert.equal(byPool[PX].skip, 'no_quoter')
  assert.equal(byPool[PF].skip, 'factory_disowns')
  assert.deepEqual(byPool[PF].legs, {})
  // A second run asks no discovery: one request.
  const before = seen.requests
  await runPegQuotes({ out, chains: ['base'], roots: { base: root }, fetchImpl, now: () => NOW + 60e3 })
  assert.equal(seen.requests - before, 1)
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'budget.json'), 'utf8')).calls, 4)
  assert.equal(fs.readFileSync(path.join(out, 'status-2026-12-16.jsonl'), 'utf8').trim().split('\n').length, 2)
})

await test('the daily cap stops the run before a request and says so', async () => {
  const root = pegTree([pegRow('r1', '2026-12-16T12:10:00Z', [pool(P3), pool(PM)])])
  const out = tmp('pqc-')
  fs.writeFileSync(path.join(out, 'budget.json'), JSON.stringify({ day: '2026-12-16', calls: DAILY_CALL_CAP }))
  const { fetchImpl, seen } = fakeNode(baseChain)
  const [s] = await runPegQuotes({ out, chains: ['base'], roots: { base: root }, fetchImpl, now: () => NOW })
  assert.equal(s.ok, false)
  assert.equal(s.reason, 'cap_reached')
  assert.equal(seen.requests, 0)
  // A new UTC day starts from zero.
  const [s2] = await runPegQuotes({ out, chains: ['base'], roots: { base: root }, fetchImpl, now: () => NOW + 24 * 3600e3 - 60e3 })
  assert.equal(s2.reason, 'peg_stale')
})

await test('fail-quiet: a node that fails leaves a status line and touches nothing else', async () => {
  const root = pegTree([pegRow('r1', '2026-12-16T12:10:00Z', [pool(P3), pool(PM)])])
  const out = tmp('pqf-')
  const pegBefore = fs.readFileSync(path.join(root, 'stock-peg', 'stock-peg-2026-12-16.jsonl'))
  const fetchImpl = async () => ({ ok: false, status: 503, json: async () => ({}) })
  const [s] = await runPegQuotes({ out, chains: ['base'], roots: { base: root }, fetchImpl, now: () => NOW })
  assert.equal(s.ok, false)
  assert.equal(s.reason, 'error')
  assert.match(s.error, /503/)
  assert.deepEqual(fs.readFileSync(path.join(root, 'stock-peg', 'stock-peg-2026-12-16.jsonl')), pegBefore)
  assert.deepEqual(fs.readdirSync(root).sort(), ['stock-peg'])
  assert.equal(fs.existsSync(path.join(out, 'base', 'quotes-2026-12-16.jsonl')), false)
  assert.equal(fs.readFileSync(path.join(out, 'status-2026-12-16.jsonl'), 'utf8').trim().split('\n').length, 1)
})

await test('selectors: the hex the pools and quoters are asked with is pinned', () => {
  assert.deepEqual({ ...QSEL }, { factory: 'c45a0155', token0: '0dfe1681', token1: 'd21220a7', fee: 'ddca3f43', tickSpacing: 'd0c93a7c', getReserves: '0902f1ac', decimals: '313ce567', poolManager: 'dc4c90d3', stable: '22be3de1', getAmountOut: 'f140a35a', getBlockNumber: '42cbb15c' })
  assert.equal(QSEL.stable, SEL.stable)
})

await test('counterfeit stable: a pool against a token that only calls itself USDC is a pair mismatch', () => {
  const FAKE = '0x' + 'fe'.repeat(20)
  const a = { factory: ok(abi.addr(UNIV3)), token0: ok(abi.addr(TOKEN)), token1: ok(abi.addr(FAKE)), fee: ok(word(3000)) }
  assert.equal(classifyPool('base', a).reason, 'pair_mismatch')
  assert.equal(classifyPool('base', { ...a, token1: ok(abi.addr(TOKEN)) }).reason, 'pair_mismatch')
})

await test('sell size: the median of the token\'s pool prices, so one pool\'s last trade cannot choose it', () => {
  assert.equal(sizePrice([{ price_usd: 180 }, { price_usd: 1800 }, { price_usd: 181 }]), 181)
  assert.equal(sizePrice([{ price_usd: 180 }, { price_usd: 18000 }]), 180)
  assert.equal(sizePrice([{ price_usd: 180 }, { price_usd: 200 }, { price_usd: 1e9 }, { price_usd: 190 }]), 190)
  assert.equal(sizePrice([{ price_usd: 0 }]), null)
  assert.equal(amountIn({ side: 'sell', usd: 1000, price: 1e-301, stableDecimals: 6, tokenDecimals: 18 }), null)
})

// A chain of many tokens: token i's pools are 0x31..i (Uniswap v3) and 0x33..i (Uniswap v2), named back by their factories.
function gridChain (tokens, chain = 'base') {
  const USDC = STABLE[chain].address, UNIV3 = UNISWAP[chain].v3Factory, V2 = V2_FACTORIES[chain].find((f) => f.by === 'pair').address
  const byByte = new Map(tokens.map((t) => [t.slice(-2), t]))
  const poolOf = (k, t) => '0x' + k.repeat(19) + t.slice(-2)
  const order = (t) => (USDC < t ? [USDC, t] : [t, USDC])
  const R_USDC = 1_000_000n * 10n ** 6n, R_TOK = 5_555n * 10n ** 18n
  const v4key = (t) => v4KeyOf(t, USDC, V4_KEYS[1])
  const answer = (to, s, data) => {
    if (to === UNIV3 && s === SEL.getPoolByFee) { const o = addrAt(data, 0) === USDC ? addrAt(data, 1) : addrAt(data, 0); return ok(abi.addr(poolOf('31', o))) }
    if (to === V2 && s === SEL.getPair) { const o = addrAt(data, 0) === USDC ? addrAt(data, 1) : addrAt(data, 0); return ok(abi.addr(poolOf('33', o))) }
    const k = to.slice(2, 4), t = byByte.get(to.slice(-2))
    if (t && (k === '31' || k === '33') && to === poolOf(k, t)) {
      const [a, b] = order(t)
      if (s === QSEL.factory) return ok(abi.addr(k === '31' ? UNIV3 : V2))
      if (s === QSEL.token0) return ok(abi.addr(a))
      if (s === QSEL.token1) return ok(abi.addr(b))
      if (s === QSEL.fee && k === '31') return ok(word(500))
      if (s === QSEL.getReserves && k === '33') return ok((a === USDC ? word(R_USDC) + word(R_TOK) : word(R_TOK) + word(R_USDC)) + word(0))
      return null
    }
    if (s === QSEL.decimals) return ok(word(to === USDC ? 6 : 18))
    if (s === QSEL.getBlockNumber) return ok(word(123))
    if (to === UNISWAP[chain].quoterV2 && s === UNI.quoteV3) return ok(word(addrAt(data, 0) === USDC ? 42n : 44n) + word(0) + word(0) + word(0))
    // V4Quoter: zeroForOne is the key's 6th word after the offset; 45 when the stable goes in.
    if (to === UNISWAP[chain].v4Quoter && s === UNI.quoteV4) { const zfo = BigInt('0x' + wordAt(data, 6)) === 1n; const c0 = addrAt(data, 1); return ok(word((zfo ? c0 : addrAt(data, 2)) === USDC ? 45n : 46n) + word(0)) }
    return null
  }
  return { answer, poolOf, v4id: (t) => v4PoolId(v4key(t)), R_USDC, R_TOK }
}
const tokenAt = (hh, hi = 'ab') => '0x' + hi.repeat(19) + hh

await test('legs: a buy sends the stable in, a sell the token in, the amounts the sizes say; v2 both ways round; v4 by its key', async () => {
  const HIGH = tokenAt('a1'), LOW = tokenAt('a2', '11')
  const g = gridChain([HIGH, LOW])
  const rows = [HIGH, LOW].map((t) => pegRow('r1', '2026-12-16T12:10:00Z', [pool(g.poolOf('31', t)), pool(g.poolOf('33', t), 'USDC', { price_usd: 1800 }), pool(g.v4id(t), 'USDC', { price_usd: 181 })], { token_address: t }))
  const root = pegTree(rows)
  const out = tmp('pql-')
  const { fetchImpl, seen } = fakeNode(g.answer)
  const [s] = await runPegQuotes({ out, chains: ['base'], roots: { base: root }, fetchImpl, now: () => NOW })
  assert.equal(s.ok, true, JSON.stringify(s))
  const line = JSON.parse(fs.readFileSync(path.join(out, 'base', 'quotes-2026-12-16.jsonl'), 'utf8').trim())
  for (const t of [HIGH, LOW]) {
    const tok = line.tokens.find((x) => x.token === t)
    assert.equal(tok.size_price_usd, 181)
    const sell1000 = amountIn({ side: 'sell', usd: 1000, price: 181, stableDecimals: 6, tokenDecimals: 18 })
    const by = Object.fromEntries(tok.pools.map((p) => [p.pool, p]))
    // Every pool of the token sells the same amount, whatever its own last trade says.
    for (const p of tok.pools) assert.equal(p.legs.sell_1000.in, String(sell1000), p.pool)
    const v3 = by[g.poolOf('31', t)].legs
    assert.deepEqual([v3.buy_100.out, v3.sell_100.out], ['42', '44'])
    const v4 = by[g.v4id(t)].legs
    assert.deepEqual([v4.buy_1000.out, v4.sell_1000.out], ['45', '46'])
    const v2 = by[g.poolOf('33', t)].legs
    assert.equal(v2.buy_100.out, String(v2Out(100_000_000n, g.R_USDC, g.R_TOK)))
    assert.equal(v2.sell_1000.out, String(v2Out(sell1000, g.R_TOK, g.R_USDC)))
    // What the v3 quoter was asked: tokenIn, tokenOut and amountIn for both directions.
    const q = seen.asked.filter((c) => c.to === UNISWAP.base.quoterV2 && (addrAt(c.data, 0) === t || addrAt(c.data, 1) === t))
    assert.ok(q.some((c) => addrAt(c.data, 0) === USDC && addrAt(c.data, 1) === t && BigInt('0x' + wordAt(c.data, 2)) === 100_000_000n && BigInt('0x' + wordAt(c.data, 3)) === 500n))
    assert.ok(q.some((c) => addrAt(c.data, 0) === t && addrAt(c.data, 1) === USDC && BigInt('0x' + wordAt(c.data, 2)) === sell1000))
  }
})

await test('a pool listed under a second token is quoted only for the token of its own pair, in either order', async () => {
  const T = tokenAt('b1'), T2 = tokenAt('b2')
  const g = gridChain([T, T2])
  const P = g.poolOf('31', T)
  const root = pegTree([pegRow('r1', '2026-12-16T12:10:00Z', [pool(P), pool(g.poolOf('33', T2))], { token_address: T2 }), pegRow('r1', '2026-12-16T12:10:00Z', [pool(P), pool(g.poolOf('33', T))], { token_address: T })])
  const out = tmp('pqm-')
  const [s] = await runPegQuotes({ out, chains: ['base'], roots: { base: root }, fetchImpl: fakeNode(g.answer).fetchImpl, now: () => NOW })
  assert.equal(s.ok, true, JSON.stringify(s))
  const line = JSON.parse(fs.readFileSync(path.join(out, 'base', 'quotes-2026-12-16.jsonl'), 'utf8').trim())
  const rowOf = (t) => line.tokens.find((x) => x.token === t).pools.find((p) => p.pool === P)
  assert.equal(rowOf(T2).skip, 'pair_mismatch')
  assert.deepEqual(rowOf(T2).legs, {})
  assert.equal(rowOf(T).legs.buy_100.out, '42')
})

await test('chunks: never more than the chunk size, every chunk at one block asked first, a refused chunk skips only its legs', async () => {
  const tokens = Array.from({ length: 60 }, (_, i) => tokenAt((0x40 + i).toString(16)))
  const g = gridChain(tokens)
  const root = pegTree(tokens.map((t) => pegRow('r1', '2026-12-16T12:10:00Z', [pool(g.poolOf('31', t)), pool(g.poolOf('33', t))], { token_address: t })))
  const out = tmp('pqk-')
  const node = fakeNode(g.answer)
  const [s] = await runPegQuotes({ out, chains: ['base'], roots: { base: root }, fetchImpl: node.fetchImpl, now: () => NOW })
  assert.equal(s.ok, true, JSON.stringify(s))
  assert.ok(node.seen.maxChunk <= SUBCALLS_PER_CHUNK)
  assert.equal(s.chunks, 3) // 1 block + 60 × (4 legs + 1 reserves) = 301 subcalls
  assert.deepEqual(node.seen.tags.slice(-4), ['blockNumber', '0x7b', '0x7b', '0x7b'])
  assert.equal(s.block, 123) // one behind the head the node named
  assert.equal(s.quoted_legs, 60 * 8)
  // The next run: the node refuses the second quote chunk; the first chunk's legs are still written.
  const bad = fakeNode(g.answer, { failRequest: (n) => n === 3 })
  const [s2] = await runPegQuotes({ out, chains: ['base'], roots: { base: root }, fetchImpl: bad.fetchImpl, now: () => NOW + 60e3 })
  assert.equal(s2.ok, true, JSON.stringify(s2))
  assert.equal(s2.chunk_errors, 1)
  assert.equal(s2.calls, 3) // block number, chunk 1, the refused chunk 2; the third is never asked
  assert.ok(s2.quoted_legs > 0 && s2.quoted_legs < 60 * 8)
  assert.ok(s2.skipped.leg_not_asked > 0 && !s2.skipped.leg_reverted)
  // Only chunk 1 refused (block number answered): it is the run's first leg batch, so nothing is quoted and nothing written.
  const none = fakeNode(g.answer, { failRequest: (n) => n === 2 })
  const [s4] = await runPegQuotes({ out, chains: ['base'], roots: { base: root }, fetchImpl: none.fetchImpl, now: () => NOW + 90e3 })
  assert.equal(s4.ok, false)
  assert.equal(s4.reason, 'error')
  // No block number, nothing to pin to: nothing is written.
  const first = fakeNode(g.answer, { failRequest: (n) => n === 1 })
  const [s3] = await runPegQuotes({ out, chains: ['base'], roots: { base: root }, fetchImpl: first.fetchImpl, now: () => NOW + 120e3 })
  assert.equal(s3.ok, false)
  assert.equal(fs.readFileSync(path.join(out, 'base', 'quotes-2026-12-16.jsonl'), 'utf8').trim().split('\n').length, 2)
})

await test('a pool found unquotable is asked again after a day; a counter that cannot be read closes the day', async () => {
  const out = tmp('pqn-')
  const node = fakeNode(baseChain)
  await runPegQuotes({ out, chains: ['base'], roots: { base: pegTree([pegRow('r1', '2026-12-16T12:10:00Z', [pool(P3), pool(PF)])]) }, fetchImpl: node.fetchImpl, now: () => NOW })
  const later = NOW + NEGATIVE_RETRY_MS + 60e3
  const day2 = new Date(later).toISOString().slice(0, 10)
  const before = node.seen.requests
  const asked = node.seen.asked.length
  await runPegQuotes({ out, chains: ['base'], roots: { base: pegTree([pegRow('r2', new Date(later - 5 * 60e3).toISOString(), [pool(P3), pool(PF)])], { day: day2 }) }, fetchImpl: node.fetchImpl, now: () => later })
  assert.ok(node.seen.asked.slice(asked).some((c) => c.to === PF && c.data.slice(2, 10) === QSEL.factory), 'the disowned pool is asked again')
  assert.ok(node.seen.requests - before >= 2)
  // On a clock of its own, never the wall clock: a run five minutes before "now" falls on yesterday between 00:00 and
  // 00:05 UTC, and the test failed when CI ran it then (17.12). T3 is a time of day where that cannot happen.
  const t3 = Date.parse(day2 + 'T14:00:00Z'), today = new Date(t3).toISOString().slice(0, 10)
  for (const bad of ['{"calls":', JSON.stringify({ day: today, calls: null }), JSON.stringify({ day: today, calls: -3 })]) {
    fs.writeFileSync(path.join(out, 'budget.json'), bad)
    // The recorder dates an unreadable counter by the file's mtime, so the file is dated on the test's clock too: on the
    // wall clock this check passed only on the day the test was written (failed the 18.12 gate).
    fs.utimesSync(path.join(out, 'budget.json'), new Date(t3 - 60e3), new Date(t3 - 60e3))
    const [s] = await runPegQuotes({ out, chains: ['base'], roots: { base: pegTree([pegRow('r3', new Date(t3 - 5 * 60e3).toISOString(), [pool(P3), pool(PM)])], { day: today }) }, fetchImpl: node.fetchImpl, now: () => t3 })
    assert.equal(s.reason, 'cap_reached', bad)
  }
})

await test('robinhood: a one-chunk line carries no block, since block.number in a call there is the L1 block', async () => {
  const T = tokenAt('c1')
  const g = gridChain([T], 'robinhood')
  const root = pegTree([pegRow('r1', '2026-12-16T12:10:00Z', [pool(g.poolOf('31', T), 'USDG'), pool(g.poolOf('33', T), 'USDG')], { token_address: T })])
  const out = tmp('pqr-')
  const node = fakeNode(g.answer)
  const [s] = await runPegQuotes({ out, chains: ['robinhood'], roots: { robinhood: root }, fetchImpl: node.fetchImpl, now: () => NOW })
  assert.equal(s.ok, true, JSON.stringify(s))
  assert.equal(s.block, null)
  assert.equal(s.quoted_legs, 8)
  const line = JSON.parse(fs.readFileSync(path.join(out, 'robinhood', 'quotes-2026-12-16.jsonl'), 'utf8').trim())
  assert.equal(line.stable.address, STABLE.robinhood.address)
})

await test('tail: a day file larger than the window is flagged only when the window opens inside the run', () => {
  const pad = 'x'.repeat(4000)
  const old = Array.from({ length: 2300 }, (_, i) => pegRow('old', '2026-12-16T11:55:00Z', [pool(P3)], { token_address: '0x' + i.toString(16).padStart(40, '0'), pad }))
  const ok1 = lastPegRun(pegTree([...old, pegRow('new', '2026-12-16T12:10:00Z', [pool(P3)])]), { now: NOW })
  assert.equal(ok1.ok, true)
  assert.equal(ok1.tail_cut, false)
  const big = old.map((r) => ({ ...r, run_id: 'new', observed_at: '2026-12-16T12:10:00Z' }))
  const cut = lastPegRun(pegTree(big), { now: NOW })
  assert.equal(cut.ok, true)
  assert.equal(cut.tail_cut, true)
  assert.ok(cut.rows.length < big.length)
})

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
