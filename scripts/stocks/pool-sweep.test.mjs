// scripts/stocks/pool-sweep.test.mjs: the pool sweep finds a look-alike no provider shows, from the pool contracts'
// own events, and the impostor list then flags it by the same rule as every other source. Synthetic chain, no network.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { keccak256 } from '../../evm/core/stocks/evm-tx.mjs'
import { TOPIC, tokensOfLog, logsWindow, runPoolSweep, readSplitting, readPoolState, poolSources, POOL_SWEEP_ON, START_LOOKBACK, POOL_FILE, CONFIRMATIONS, MAX_SPAN, MAX_WINDOW_LOGS, MAX_RESPONSE_BYTES, RETRY_TRIES, RUN_DEADLINE_MS, POOL_MAX_TOKENS, POOL_SWEEP_UNIT_MS, UNIT_CHAINS, runDeadlineMs, BLOCK_TIME_FAILS, RETRY_MAX, RETRY_PER_RUN } from './pool-sweep.mjs'
import { buildImpostorList } from './impostor-list.mjs'
import { DS_SWEEP_BUDGET, DS_PACE_MS, GECKO_SWEEP_BUDGET, GECKO_PACE_MS } from './symbol-sweep.mjs'
import { RUN_BUDGET as BUYERS_BUDGET } from './impostor-buyers.mjs'
import { logsSpanFor, OPERATOR_LOGS_SPAN } from './rpc-operators.mjs'
import { freshLookback } from './pool-ranges.mjs'

let pass = 0, fail = 0
const check = (label, ok, detail) => { if (ok) pass++; else { fail++; console.log(`  FAIL ${label}${detail ? ': ' + detail : ''}`) } }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pool-sweep-'))
const noSleep = async () => {}

console.log('the creation topics are the events\' real signatures')
{
  const k = (s) => '0x' + keccak256(Buffer.from(s)).toString('hex')
  check('v4 Initialize', TOPIC.v4Initialize === k('Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)'))
  check('v3 PoolCreated', TOPIC.v3PoolCreated === k('PoolCreated(address,address,uint24,int24,address)'))
  check('concentrated-liquidity PoolCreated', TOPIC.clPoolCreated === k('PoolCreated(address,address,int24,address)'))
  check('v2 PairCreated', TOPIC.v2PairCreated === k('PairCreated(address,address,address,uint256)'))
  const src = poolSources('robinhood')
  check('Robinhood: the v4 PoolManager and every factory the pool reader knows', src[0].id === 'uniswap-v4' && src.length >= 6 && src.every((s) => /^0x[0-9a-f]{40}$/.test(s.address)), src.map((s) => s.id).join())
}

const word = (a) => '0x' + '0'.repeat(24) + a.slice(2)
const ID = '0x' + 'ab'.repeat(32)
const T = (n) => '0x' + String(n).repeat(40).slice(0, 40)
console.log('the two tokens of a creation log')
{
  check('v4: the currencies after the pool id', tokensOfLog({ topics: [TOPIC.v4Initialize, ID, word(T(1)), word(T(2))] }).join() === [T(1), T(2)].join())
  check('v3: the first two topics', tokensOfLog({ topics: [TOPIC.v3PoolCreated, word(T(3)), word(T(4)), '0x' + '0'.repeat(63) + '1'] }).join() === [T(3), T(4)].join())
  check('native ETH (the zero address) is not a token', tokensOfLog({ topics: [TOPIC.v4Initialize, ID, word('0x' + '0'.repeat(40)), word(T(5))] }).join() === T(5))
  check('another event of the factory names nothing', tokensOfLog({ topics: ['0x' + 'c6'.repeat(32), word(T(1)), word(T(2))] }).length === 0)
  check('a topic that is not an address names nothing', tokensOfLog({ topics: [TOPIC.v3PoolCreated, '0x' + 'ff'.repeat(32), word(T(2))] }).join() === T(2))
}

// A fake node: eth_blockNumber, eth_getBlockByNumber (a block's time: BLOCK_T0 plus its number in seconds; none for
// a block in `noTime`), and eth_getLogs answering from `logs` (by address and block), refusing a window wider
// than `maxLogs` logs as too large, and 429 for the first `busy` calls.
function fakeNode ({ head, logs, maxLogs = Infinity, busy = 0, broken = false, noTime = new Set(), timeDown = false }) {
  const calls = []
  const fetchImpl = async (_url, init) => {
    const { method, params } = JSON.parse(init.body)
    calls.push({ method, params })
    if (busy > 0) { busy--; return { ok: false, status: 429, json: async () => ({}) } }
    const ans = (result) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) })
    const err = (message) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: -32000, message } }) })
    if (method === 'eth_blockNumber') return ans('0x' + head.toString(16))
    if (method === 'eth_getBlockByNumber' && timeDown) return { ok: false, status: 503, json: async () => ({}) }
    if (method === 'eth_getBlockByNumber') { const b = parseInt(params[0], 16); return noTime.has(b) ? err('header not found') : ans({ number: params[0], timestamp: '0x' + (BLOCK_T0 + b).toString(16) }) }
    if (method === 'eth_getLogs') {
      if (broken) return err('internal error')
      const q = params[0], from = parseInt(q.fromBlock, 16), to = parseInt(q.toBlock, 16)
      const hit = logs.filter((l) => [q.address].flat().includes(l.address) && l.block >= from && l.block <= to && q.topics[0].includes(l.topics[0]))
      if (hit.length > maxLogs) return err(`logs matched by query exceeds limit of ${maxLogs}`)
      return ans(hit.map((l) => ({ address: l.address, topics: l.topics, blockNumber: '0x' + l.block.toString(16) })))
    }
    return err('unknown method')
  }
  return { fetchImpl, calls }
}
const BLOCK_T0 = 1_700_000_000
const timeOfBlock = (b) => new Date((BLOCK_T0 + b) * 1000).toISOString()
const abiString = (s) => { const b = Buffer.from(s, 'utf8'); return '0x' + '20'.padStart(64, '0') + b.length.toString(16).padStart(64, '0') + b.toString('hex').padEnd(Math.ceil(b.length / 32) * 64, '0') }
// The chain's text for each token; a token missing here answers nothing (not an ERC-20).
const fakeText = (texts, { fails = new Set() } = {}) => {
  const asked = []
  const readEvidence = async ({ addresses }) => {
    asked.push(...addresses)
    if (addresses.some((a) => fails.has(a))) return new Map()
    return new Map(addresses.map((a) => [a, { block_number: 7, symbol_return: texts[a] ? abiString(texts[a][0]) : null, name_return: texts[a] ? abiString(texts[a][1]) : null }]))
  }
  return { readEvidence, asked }
}

const PM = poolSources('robinhood')[0].address
const FACT = poolSources('robinhood')[1].address
const LISTED = '0x' + 'd0'.repeat(20)
const REG = [{ issuer: 'robinhood', address: LISTED, symbol: 'NVDA', name: 'NVIDIA • Robinhood Token' }]
const COPY1 = '0x' + 'de'.repeat(20) // "NVDA"/NVDA: both fields the stock's
const COPY2 = '0x' + 'f1'.repeat(20) // "NVIDIA"/NVDA: the company's name, backed by its symbol
const MEME = '0x' + 'aa'.repeat(20) // "Pepe"/PEPE: resembles nothing
const WETH = '0x' + '0b'.repeat(20)
const TEXTS = { [COPY1]: ['NVDA', 'NVDA'], [COPY2]: ['NVDA', 'NVIDIA'], [MEME]: ['PEPE', 'Pepe'], [WETH]: ['WETH', 'Wrapped Ether'] }
const v4 = (block, a, b) => ({ address: PM, block, topics: [TOPIC.v4Initialize, ID, word(a), word(b)] })
const v3 = (block, a, b) => ({ address: FACT, block, topics: [TOPIC.v3PoolCreated, word(a), word(b), '0x' + '0'.repeat(60) + '0bb8'] })

console.log('Base (11.12): on with the host\'s node, the v2 factories read, a new source starts a week back')
{
  const k = (s) => '0x' + keccak256(Buffer.from(s)).toString('hex')
  check('Aerodrome v2 PoolCreated, its two tokens the first two topics', TOPIC.aeroV2PoolCreated === k('PoolCreated(address,address,bool,address,uint256)') && tokensOfLog({ topics: [TOPIC.aeroV2PoolCreated, word(T(1)), word(T(2)), '0x' + '0'.repeat(63) + '1'] }).join() === [T(1), T(2)].join())
  const ids = (c) => poolSources(c).map((s) => s.id)
  check('the v2 factories are sources: Uniswap v2 and Aerodrome v2 on Base, Uniswap v2 on Robinhood Chain', ids('base').includes('uniswap-v2') && ids('base').includes('aerodrome-v2') && ids('robinhood').includes('uniswap-v2'), ids('base').join())
  check('...each read for its own creation event only', poolSources('base').find((s) => s.id === 'aerodrome-v2').topics[0].join() === TOPIC.aeroV2PoolCreated && poolSources('base').find((s) => s.id === 'uniswap-v2').topics[0].join() === TOPIC.v2PairCreated)
  check('on Base whenever the host\'s node is given; off without one, or when turned off', POOL_SWEEP_ON.base({ STP_RPC_BASE: 'http://node' }) && !POOL_SWEEP_ON.base({}) && !POOL_SWEEP_ON.base({ STP_RPC_BASE: 'http://node', POS_POOL_SWEEP_BASE: '0' }) && !POOL_SWEEP_ON.base({ STP_RPC_BASE: 'http://node', POS_POOL_SWEEP: '0' }))
  const BREG = [{ issuer: 'coinbase', address: LISTED, symbol: 'NVDAc', name: 'NVIDIA' }]
  const V2 = poolSources('base').find((s) => s.id === 'uniswap-v2').address
  const head = 400_000 + CONFIRMATIONS
  const node = fakeNode({ head, logs: [{ address: V2, block: 399_000, topics: [TOPIC.v2PairCreated, word(COPY1), word(WETH)] }, { address: V2, block: 1_000, topics: [TOPIC.v2PairCreated, word(COPY2), word(WETH)] }] })
  const text = fakeText({ [COPY1]: ['NVDAc', 'NVIDIA'], [COPY2]: ['NVDAc', 'NVIDIA'], [WETH]: ['WETH', 'Wrapped Ether'] })
  const bdir = path.join(tmp, 'base-sweep', 'stock-peg')
  const r = await runPoolSweep({ chain: 'base', dir: bdir, registry: BREG, fetchImpl: node.fetchImpl, env: { STP_RPC_BASE: 'http://node' }, sleep: noSleep, readEvidence: text.readEvidence, budget: { calls: 5_000, reads: 3_000 }, deadlineMs: null, now: () => Date.parse('2026-12-11T12:00:00Z') })
  const st = readPoolState(bdir)
  check('a Base run with the host\'s node: a look-alike in a fresh v2 pair is kept', !r.skipped && Boolean(st.tokens[COPY1]) && st.tokens[COPY1].sources.join() === 'pools:uniswap-v2', JSON.stringify(r).slice(0, 300))
  check('...every source starts START_LOOKBACK blocks under the head, not at its factory\'s first block', START_LOOKBACK.base === 7 * 43_200 && Object.values(r.sources).every((s) => s.from === 400_000 - START_LOOKBACK.base) && !st.tokens[COPY2] && node.calls.filter((c) => c.method === 'eth_getLogs').every((c) => parseInt(c.params[0].fromBlock, 16) >= 400_000 - START_LOOKBACK.base))
  check('...and without one it is skipped, saying why', /STP_RPC_BASE/.test((await runPoolSweep({ chain: 'base', dir: bdir, registry: BREG, env: {} })).skipped || ''))
}

console.log('a window the node calls too large is halved; a busy node is waited out; anything else fails')
{
  const node = fakeNode({ head: 1000, logs: [v4(10, COPY1, WETH), v4(20, MEME, WETH), v4(900, COPY2, WETH)], maxLogs: 2 })
  const src = { address: PM, topics: [[TOPIC.v4Initialize]] }
  let w = null; try { w = await logsWindow({ fetchImpl: node.fetchImpl, url: 'x', source: src, from: 0, to: 1000, sleep: noSleep }) } catch (e) { w = { error: e.message } }
  check('the halved window covers less and says how far', w.to < 1000 && w.logs.length <= 2 && w.calls >= 2, JSON.stringify(w).slice(0, 200))
  const busy = fakeNode({ head: 1000, logs: [v4(10, COPY1, WETH)], busy: 2 })
  const b = await logsWindow({ fetchImpl: busy.fetchImpl, url: 'x', source: src, from: 0, to: 1000, sleep: noSleep })
  check('two 429s, then the answer', b.logs.length === 1 && b.calls === 3)
  const broken = fakeNode({ head: 1000, logs: [], broken: true })
  let threw = null; try { await logsWindow({ fetchImpl: broken.fetchImpl, url: 'x', source: src, from: 0, to: 1000, sleep: noSleep }) } catch (e) { threw = e }
  check('another error is thrown, not taken for an empty window', threw && /internal error/.test(threw.message))
}

console.log('a run keeps the tokens that resemble a listed one, from every pool contract, and moves its cursors')
const dir = path.join(tmp, 'robinhood', 'stock-peg')
{
  const head = 5000 + CONFIRMATIONS
  const node = fakeNode({ head, logs: [v4(100, COPY1, WETH), v4(200, MEME, WETH), v4(300, LISTED, WETH), v3(400, COPY2, WETH)] })
  const text = fakeText(TEXTS)
  const r = await runPoolSweep({ chain: 'robinhood', dir, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence: text.readEvidence, now: () => Date.parse('2026-12-08T12:00:00Z') })
  const st = readPoolState(dir)
  check('the run finished', r.done === true && !r.error, JSON.stringify(r).slice(0, 300))
  check('both copies are kept, the v4 launch and the v3 pool', Boolean(st.tokens[COPY1]) && Boolean(st.tokens[COPY2]))
  check('...with the chain\'s own text, never a provider\'s', st.tokens[COPY1].text_from === 'chain' && st.tokens[COPY1].symbol === 'NVDA' && st.tokens[COPY1].name === 'NVDA' && st.tokens[COPY1].block_number === 7)
  check('...and where it was found', st.tokens[COPY1].sources.join() === 'pools:uniswap-v4' && st.tokens[COPY2].sources[0].startsWith('pools:'))
  check('a token that resembles nothing is not kept', !st.tokens[MEME] && !st.tokens[WETH])
  check('the issuer\'s own token is never even read', !text.asked.includes(LISTED))
  check('every source\'s cursor is past the head less the confirmations', poolSources('robinhood').every((s) => st.cursors[s.address] === 5001), JSON.stringify(st.cursors))
  const again = fakeText(TEXTS)
  await runPoolSweep({ chain: 'robinhood', dir, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence: again.readEvidence })
  check('the next run reads nothing it has read', again.asked.length === 0)
}

console.log('a window whose text the chain did not give is read again next run')
{
  const d = path.join(tmp, 'retry', 'stock-peg')
  const node = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [v4(100, COPY1, WETH)] })
  // The node gives no text at all, not even of a listed token: it is the node, not COPY1.
  const r1 = await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS, { fails: new Set([COPY1, LISTED]) }).readEvidence })
  const s1 = readPoolState(d)
  check('the run says it is not done, the token is not kept, the cursor did not pass it', r1.done === false && !s1.tokens[COPY1] && !(s1.cursors[PM] > 100), JSON.stringify(s1.cursors))
  await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence })
  check('...and the next run keeps it', Boolean(readPoolState(d).tokens[COPY1]))
}

console.log('one answer stays bounded: too many logs or too many bytes halve the window (pre-merge audit, 08.12)')
{
  const src = { address: PM, topics: [[TOPIC.v4Initialize]] }
  check('a window is at most a tenth of the 10,000,000-block allowance of the node on Robinhood', MAX_SPAN.robinhood <= 1_000_000)
  const many = Array.from({ length: MAX_WINDOW_LOGS + 1 }, (_, i) => v4(i, COPY1, WETH))
  const node = fakeNode({ head: 100_000, logs: many })
  let w = null; try { w = await logsWindow({ fetchImpl: node.fetchImpl, url: 'x', source: src, from: 0, to: MAX_WINDOW_LOGS + 10, sleep: noSleep }) } catch (e) { w = { error: e.message } }
  check('more logs than MAX_WINDOW_LOGS: the window is halved, the answer kept small', w.to < MAX_WINDOW_LOGS && w.logs && w.logs.length <= MAX_WINDOW_LOGS && w.calls >= 2, JSON.stringify({ to: w.to, n: w.logs && w.logs.length, error: w.error }))
  // A streamed body past the byte cap, and one whose content-length says so, are refused unread and the window halved.
  const pad = 'x'.repeat(MAX_RESPONSE_BYTES + 10)
  for (const how of ['stream', 'header']) {
    const big = async (_u, init) => {
      const q = JSON.parse(init.body).params[0], span = parseInt(q.toBlock, 16) - parseInt(q.fromBlock, 16)
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, result: [], pad: span > 500 ? pad : '' })
      if (how === 'stream') return new Response(body, { status: 200 })
      return { ok: true, status: 200, headers: new Headers({ 'content-length': String(Buffer.byteLength(body)) }), json: async () => { if (span > 500) throw new Error('a body past the cap was read'); return JSON.parse(body) } }
    }
    let b = null; try { b = await logsWindow({ fetchImpl: big, url: 'x', source: src, from: 0, to: 1000, sleep: noSleep }) } catch (e) { b = { error: e.message } }
    check(`an answer over MAX_RESPONSE_BYTES (${how}) halves the window`, b.to <= 500 && Array.isArray(b.logs) && b.calls >= 2, JSON.stringify(b).slice(0, 200))
  }
}

console.log('a budget stops a run where it is, and the next one carries on')
{
  const d = path.join(tmp, 'budget', 'stock-peg')
  const node = fakeNode({ head: 30_000_000 + CONFIRMATIONS, logs: [v4(100, COPY1, WETH), v4(25_000_000, COPY2, WETH)] })
  const r1 = await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence, budget: { calls: 1, reads: 100 } })
  const s1 = readPoolState(d)
  const start = 30_000_000 - freshLookback('robinhood')
  check('one call: the first window of the new pools only', r1.done === false && s1.fresh?.[PM]?.from === start && s1.fresh[PM].to === start + MAX_SPAN.robinhood && !(PM in s1.cursors) && !s1.tokens[COPY1] && !s1.tokens[COPY2], JSON.stringify({ f: s1.fresh, c: s1.cursors }))
  await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence, budget: { calls: 1000, reads: 100 } })
  check('...the next run reaches the rest, new and old', Boolean(readPoolState(d).tokens[COPY2]) && Boolean(readPoolState(d).tokens[COPY1]))
}

console.log('a window with more new tokens than a run may read is cut at a block, never passed unread (outside review, 08.12)')
{
  const d = path.join(tmp, 'fit', 'stock-peg')
  const node = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [v4(100, COPY1, WETH), v4(200, MEME, WETH), v4(300, COPY2, WETH)] })
  const r1 = await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence, budget: { calls: 100, reads: 2 } })
  const s1 = readPoolState(d)
  check('two reads: the window stops before the block whose token does not fit', r1.done === false && r1.reads <= 2 && s1.cursors[PM] === 200 && Boolean(s1.tokens[COPY1]) && !s1.tokens[COPY2], JSON.stringify({ c: s1.cursors[PM], reads: r1.reads }))
  await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence, budget: { calls: 100, reads: 100 } })
  check('...and the next run reads the rest', Boolean(readPoolState(d).tokens[COPY2]))
}

console.log('a failure is contained, said, and never moves a cursor')
{
  const d = path.join(tmp, 'contain', 'stock-peg')
  const node = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [v4(100, COPY1, WETH), v3(100, COPY2, WETH)] })
  const throwing = async ({ addresses }) => { if (addresses.includes(COPY1) || addresses.includes(LISTED)) throw new Error('socket hang up'); return fakeText(TEXTS).readEvidence({ addresses }) }
  let r = { sources: {}, stuck: [] }
  try { r = await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence: throwing }) } catch (e) { r = { done: 'threw: ' + e.message, sources: {}, stuck: [] } }
  const s = readPoolState(d)
  check('a text reader that throws does not end the run: the next pool contract is still swept', r.done === false && !s.tokens[COPY1] && Boolean(s.tokens[COPY2]) && !(s.cursors[PM] > 100), JSON.stringify(r.sources['uniswap-v4']))
  check('...and the summary names the stuck source for the alarm', r.stuck.includes('uniswap-v4'), JSON.stringify(r.stuck))
  const busy = fakeNode({ head: 1000, logs: [v4(10, COPY1, WETH)] })
  const f = busy.fetchImpl; let n = 0
  const rpc429 = async (u, init) => (JSON.parse(init.body).method === 'eth_getLogs' && n++ < 2 ? { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: 429, message: 'rate limited' } }) } : f(u, init))
  const b = await logsWindow({ fetchImpl: rpc429, url: 'x', source: { address: PM, topics: [[TOPIC.v4Initialize]] }, from: 0, to: 1000, sleep: noSleep })
  check('a JSON-RPC 429 in a 200 answer is waited out too', b.logs.length === 1 && b.calls === 3)
  const one = fakeNode({ head: 1000, logs: [v4(10, COPY1, WETH), v4(10, COPY2, WETH)], maxLogs: 1 })
  let threw = null; try { await logsWindow({ fetchImpl: one.fetchImpl, url: 'x', source: { address: PM, topics: [[TOPIC.v4Initialize]] }, from: 10, to: 10, sleep: noSleep }) } catch (e) { threw = e }
  check('one block the node still calls too large is an error, not an endless halving', Boolean(threw))
}

console.log('one token whose text breaks the read is read around, never wedging its window')
{
  const d = path.join(tmp, 'poison', 'stock-peg')
  const node = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [v4(100, COPY1, WETH), v4(100, MEME, COPY2)] })
  const r = await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS, { fails: new Set([MEME]) }).readEvidence })
  const s = readPoolState(d)
  check('both copies beside it are kept, the cursor moves on, and the run counts the one it could not read', Boolean(s.tokens[COPY1]) && Boolean(s.tokens[COPY2]) && s.cursors[PM] === 1001 && r.unreadable === 1 && r.stuck.length === 0, JSON.stringify({ u: r.unreadable, c: s.cursors[PM], e: r.sources['uniswap-v4'] }))
}

console.log('a state it cannot trust stops the sweep, and so does an empty issuer list')
{
  const d = path.join(tmp, 'corrupt', 'stock-peg')
  fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, POOL_FILE), '{"cursors":{"0x')
  const node = fakeNode({ head: 1000, logs: [v4(10, COPY1, WETH)] })
  const r = await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence })
  check('a torn state file: nothing asked, the file left as it is, the run says so', Boolean(r.error) && node.calls.length === 0 && fs.readFileSync(path.join(d, POOL_FILE), 'utf8') === '{"cursors":{"0x')
  const e = path.join(tmp, 'empty-reg', 'stock-peg')
  const r2 = await runPoolSweep({ chain: 'robinhood', dir: e, registry: [], fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence })
  check('an empty issuer list: nothing swept, no cursor written', Boolean(r2.error) && node.calls.length === 0 && !fs.existsSync(path.join(e, POOL_FILE)))
}

console.log('where it is off')
{
  const node = fakeNode({ head: 1000, logs: [] })
  const off = await runPoolSweep({ chain: 'robinhood', dir: path.join(tmp, 'off'), registry: REG, fetchImpl: node.fetchImpl, env: { POS_POOL_SWEEP: '0' }, sleep: noSleep })
  const base = await runPoolSweep({ chain: 'base', dir: path.join(tmp, 'off'), registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep })
  check('POS_POOL_SWEEP=0 asks nothing', Boolean(off.skipped) && node.calls.length === 0)
  check('Base only with a node that serves logs (its public one refuses eth_getLogs)', /STP_RPC_BASE/.test(base.skipped || '') && node.calls.length === 0 && !fs.existsSync(path.join(tmp, 'off', POOL_FILE)))
}

console.log('the impostor list flags what the pool sweep found, by the published rule')
{
  // The token dataset saw neither copy; the pool sweep did. Robinhood's registry from the fake issuer API.
  const ds = path.join(tmp, 'dataset')
  fs.mkdirSync(path.join(ds, 'static'), { recursive: true })
  fs.writeFileSync(path.join(ds, 'static', 'token-static-2026-12-08.jsonl'), JSON.stringify({ token_address: MEME, symbol: 'PEPE', name: 'Pepe', observed_at: '2026-12-08T10:00:00Z' }) + '\n')
  const poolState = readPoolState(dir)
  const { CHAINS } = await import('./stock-peg.mjs')
  const realRead = CHAINS.robinhood.read
  CHAINS.robinhood.read = async () => REG
  try {
    const l = await buildImpostorList({ chain: 'robinhood', tokenDataset: ds, now: () => Date.parse('2026-12-08T12:00:00Z'), poolState })
    const by = Object.fromEntries(l.items.map((i) => [i.address, i.kind]))
    check('"NVDA"/NVDA is listed as name_and_symbol', by[COPY1] === 'name_and_symbol', JSON.stringify(by))
    check('"NVIDIA"/NVDA is listed as registry_name', by[COPY2] === 'registry_name')
    check('...and the coverage record says the pool sweep alone found them', l.internal.sweep.tokens_only_pooled === 2 && l.internal.sweep.listed_only_pooled.length === 2)
    // A copy whose first time is unknown sorts last, never above every dated one as the string "null" (audit, 09.12).
    const NOTIME = '0x' + 'ab'.repeat(20)
    const withNull = { ...poolState, tokens: { [NOTIME]: { symbol: 'NVDA', name: 'NVDA', text_from: 'chain', first_seen_at: null }, ...poolState.tokens } }
    const ln = await buildImpostorList({ chain: 'robinhood', tokenDataset: ds, now: () => Date.parse('2026-12-08T12:00:00Z'), poolState: withNull })
    const order = ln.items.filter((i) => i.kind === 'name_and_symbol').map((i) => i.address)
    check('a copy with no first-seen time is listed after the dated ones of its kind', order.length === 2 && order[0] === COPY1 && order[1] === NOTIME, order.join())
  } finally { CHAINS.robinhood.read = realRead }
}

console.log('a token one read did not answer goes to the retry queue, read first next run, given up after RETRY_TRIES (post-deploy audit, 09.12)')
{
  const d = path.join(tmp, 'requeue', 'stock-peg')
  const node = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [v4(100, COPY1, WETH), v4(200, COPY2, WETH)] })
  const r1 = await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS, { fails: new Set([COPY2]) }).readEvidence })
  const s1 = readPoolState(d)
  check('the cursor passes the window, and the token it could not read waits in the retry queue', s1.cursors[PM] === 1001 && Boolean(s1.retry[COPY2]) && s1.retry[COPY2].block === 200 && !s1.tokens[COPY2] && r1.retry_queue === 1, JSON.stringify({ c: s1.cursors[PM], q: s1.retry }))
  const t2 = fakeText(TEXTS)
  const r2 = await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence: t2.readEvidence })
  const s2 = readPoolState(d)
  check('the next run reads it from the queue, keeps it, and empties the queue', Boolean(s2.tokens[COPY2]) && !s2.retry[COPY2] && t2.asked.includes(COPY2) && r2.retried === 1, JSON.stringify({ q: s2.retry, r: r2.retried }))
  check('a copy kept from the queue keeps the pool contract that named it, not "retry"', s2.tokens[COPY2] && s2.tokens[COPY2].sources.join() === 'pools:uniswap-v4', JSON.stringify(s2.tokens[COPY2] && s2.tokens[COPY2].sources))
  const dn = path.join(tmp, 'requeue-down', 'stock-peg')
  const three = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [v4(100, MEME, WETH), v4(200, COPY1, WETH), v4(300, COPY2, WETH)] })
  await runPoolSweep({ chain: 'robinhood', dir: dn, registry: REG, fetchImpl: three.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS, { fails: new Set([COPY1, COPY2]) }).readEvidence })
  const down = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [] })
  for (let i = 0; i <= RETRY_TRIES; i++) await runPoolSweep({ chain: 'robinhood', dir: dn, registry: REG, fetchImpl: down.fetchImpl, env: {}, sleep: noSleep, readEvidence: async () => new Map() })
  const sd = readPoolState(dn)
  check('a node that answers nothing does not use up the tries of queued tokens', sd.retry[COPY1] && sd.retry[COPY2] && sd.retry[COPY2].tries === 0, JSON.stringify(sd.retry))
  const dg = path.join(tmp, 'giveup', 'stock-peg')
  const gone = fakeText(TEXTS, { fails: new Set([COPY2]) })
  let last = null
  // Each hour a new pool names a token the node does answer: the node is up, so the queued token's failure is its own.
  for (let i = 0; i <= RETRY_TRIES; i++) {
    const fresh = '0x' + (0x5000 + i).toString(16).padStart(40, '0')
    const hourly = fakeNode({ head: 1000 + CONFIRMATIONS + i + 1, logs: [v4(100, COPY1, WETH), v4(200, COPY2, WETH), v4(1001 + i, fresh, WETH)] })
    last = await runPoolSweep({ chain: 'robinhood', dir: dg, registry: REG, fetchImpl: hourly.fetchImpl, env: {}, sleep: noSleep, readEvidence: gone.readEvidence })
  }
  const sg = readPoolState(dg)
  check('a token never answered is named given up after RETRY_TRIES runs, and leaves the queue', last.given_up === 1 && !sg.retry[COPY2] && !sg.tokens[COPY2], JSON.stringify({ g: last.given_up, q: sg.retry }))
}

console.log('first_seen_at is the time of the block that first named the token, never the run (post-deploy audit, 09.12)')
{
  const d = path.join(tmp, 'blocktime', 'stock-peg')
  const node = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [v4(100, COPY1, WETH), v3(300, COPY1, WETH), v4(150, MEME, WETH), v4(200, COPY2, WETH)], noTime: new Set([200]) })
  await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence, now: () => Date.parse('2026-12-09T12:00:00Z') })
  const s1 = readPoolState(d)
  check('a backfilled copy carries its pool block time, not the run time', s1.tokens[COPY1] && s1.tokens[COPY1].first_seen_at === timeOfBlock(100) && s1.tokens[COPY1].pool_block === 100, s1.tokens[COPY1] && s1.tokens[COPY1].first_seen_at)
  check('a block time is asked only for a token that resembles a listed one (pre-merge audit of #426)', node.calls.filter((c) => c.method === 'eth_getBlockByNumber').every((c) => [100, 200].includes(parseInt(c.params[0], 16))), JSON.stringify(node.calls.filter((c) => c.method === 'eth_getBlockByNumber').map((c) => parseInt(c.params[0], 16))))
  check('a block whose time the node did not give: the copy is kept with no time and its pool block, never the run time, and not queued', s1.tokens[COPY2] && s1.tokens[COPY2].first_seen_at === null && s1.tokens[COPY2].pool_block === 200 && !s1.retry[COPY2], JSON.stringify(s1.tokens[COPY2]))
  const fixed = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [] })
  const r2 = await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: fixed.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence })
  const s2 = readPoolState(d)
  check('...and a later run fills its block time once the node answers', s2.tokens[COPY2] && s2.tokens[COPY2].first_seen_at === timeOfBlock(200) && r2.timed === 1, JSON.stringify(s2.tokens[COPY2]))
  // A node that refuses block times is asked BLOCK_TIME_FAILS times in a run, then no more; the reads go on.
  const many = Array.from({ length: 6 }, (_, k) => '0x' + (0x7100 + k).toString(16).padStart(40, '0'))
  const manyTexts = Object.fromEntries(many.map((a) => [a, ['NVDA', 'NVIDIA']]))
  const refusing = fakeNode({ head: 1000 + CONFIRMATIONS, logs: many.map((a, k) => v4(500 + k, a, WETH)), noTime: new Set(many.map((_, k) => 500 + k)) })
  const dr = path.join(tmp, 'blocktime-refused', 'stock-peg')
  await runPoolSweep({ chain: 'robinhood', dir: dr, registry: REG, fetchImpl: refusing.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText({ ...TEXTS, ...manyTexts }).readEvidence })
  const asked = refusing.calls.filter((c) => c.method === 'eth_getBlockByNumber').length
  check('a node that refuses block times is asked BLOCK_TIME_FAILS times in a run, and every copy is still kept', asked === BLOCK_TIME_FAILS && many.every((a) => readPoolState(dr).tokens[a]), `${asked}`)
  // Block-time reads count in the run's call budget: a run out of calls asks none.
  const dbud = path.join(tmp, 'blocktime-budget', 'stock-peg')
  const bud = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [v4(100, COPY1, WETH)] })
  await runPoolSweep({ chain: 'robinhood', dir: dbud, registry: REG, fetchImpl: bud.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence, budget: { calls: 1, reads: 100 } })
  check('a block time is not asked past the call budget', bud.calls.filter((c) => c.method === 'eth_getBlockByNumber').length === 0 && readPoolState(dbud).tokens[COPY1] && readPoolState(dbud).tokens[COPY1].first_seen_at === null)
}

console.log('one deadline per run: past it the run stops, keeps its cursor, and the next run finishes (post-deploy audit, 09.12)')
{
  // The unit runs every chain in turn (symbol sweep, pool sweep and list, then the buyers) under ONE TimeoutStartSec
  // (pre-merge audit of #426). The sum over its chains of each step's bound must fit, with every chain's sweep on: the
  // symbol sweep at its paced budget (DexScreener and GeckoTerminal calls times their pace), the pool sweep at its share,
  // the buyers at their RUN_BUDGET.ms, and LIST_BUILD_MS for reading the dataset and writing the list.
  const unit = fs.readFileSync(new URL('../../deployment/systemd/stp-impostors.service', import.meta.url), 'utf8')
  const limitMs = Number((unit.match(/^TimeoutStartSec=(\d+)min\s*$/m) || [])[1]) * 60_000
  const exec = (unit.match(/^ExecStart=(.*)$/m) || [])[1] || ''
  const unitChains = [...exec.matchAll(/impostor-list\.mjs --chain=([a-z]+)/g)].map((m) => m[1])
  const allOn = { POS_POOL_SWEEP_BASE: '1', STP_RPC_BASE: 'http://node' }
  const LIST_BUILD_MS = 3 * 60_000
  const perChain = (c) => DS_SWEEP_BUDGET * DS_PACE_MS + (GECKO_SWEEP_BUDGET[c] || 0) * GECKO_PACE_MS + runDeadlineMs(allOn) + BUYERS_BUDGET.ms + LIST_BUILD_MS
  const sum = unitChains.reduce((t, c) => t + perChain(c), 0)
  check('the unit runs the chains UNIT_CHAINS names, in its order', unitChains.join() === UNIT_CHAINS.join(), unitChains.join())
  check('every step of every chain fits in the TimeoutStartSec of the unit, with every pool sweep on', limitMs > 0 && sum <= limitMs, `${Math.round(sum / 60_000)}min vs ${limitMs / 60_000}min`)
  check('each chain where the sweep is on gets an equal part of the share', runDeadlineMs(allOn) === POOL_SWEEP_UNIT_MS / 2 && runDeadlineMs({}) === POOL_SWEEP_UNIT_MS && runDeadlineMs({ POS_POOL_SWEEP: '0' }) === POOL_SWEEP_UNIT_MS)
  // The entry point passes it: a run without it would sweep until its budget, however long that takes.
  const entry = fs.readFileSync(new URL('./impostor-list.mjs', import.meta.url), 'utf8')
  check('the impostor list entry point passes the deadline to the sweep', /deadlineMs: backfill \? BACKFILL_DEADLINE_MS : Math\.max\(0, Math\.min\(runDeadlineMs\(process\.env\), plan\.sweeps - Date\.now\(\)\)\)/.test(entry))
  const d = path.join(tmp, 'deadline', 'stock-peg')
  const head = 3 * MAX_SPAN.robinhood + CONFIRMATIONS
  const node = fakeNode({ head, logs: [v4(100, COPY1, WETH), v4(MAX_SPAN.robinhood + 100, COPY2, WETH)] })
  // Every answer of the node takes a minute.
  let clock = Date.parse('2026-12-09T12:00:00Z')
  const slowly = async (u, init) => { clock += 60_000; return node.fetchImpl(u, init) }
  const r1 = await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: slowly, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence, now: () => clock, deadlineMs: 5 * 60_000 })
  const s1 = readPoolState(d)
  check('the run stops at its deadline, says so, and is not done', r1.deadline === true && r1.done === false && !(s1.cursors[PM] > head - CONFIRMATIONS), JSON.stringify({ d: r1.deadline, c: s1.cursors }))
  check('...the cursor keeps what it read: it is past the start', s1.cursors[PM] > 0 || s1.cursors[FACT] > 0)
  const r2 = await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence, deadlineMs: null })
  const s2 = readPoolState(d)
  check('...the next run carries on to the head and keeps both copies', r2.done === true && Boolean(s2.tokens[COPY1]) && Boolean(s2.tokens[COPY2]), JSON.stringify({ done: r2.done, c: s2.cursors }))
}

console.log('the kept-token ceiling stops the cursor and names the source stuck, never drops a token quietly (post-deploy audit, 09.12)')
{
  const d = path.join(tmp, 'ceiling', 'stock-peg')
  const full = {}
  for (let i = 0; i < POOL_MAX_TOKENS; i++) full['0x' + i.toString(16).padStart(40, '0')] = { symbol: 'X', name: 'X', text_from: 'chain' }
  fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(d, POOL_FILE), JSON.stringify({ cursors: {}, tokens: full }))
  const node = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [v4(100, COPY1, WETH)] })
  const r = await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence })
  const st = readPoolState(d)
  check('the copy over the ceiling is not kept, the cursor stays before it, the source is stuck', !st.tokens[COPY1] && !(st.cursors[PM] > 100) && r.stuck.includes('uniswap-v4') && r.capped === 1, JSON.stringify({ c: st.cursors[PM], s: r.stuck, cap: r.capped }))
  // The same ceiling for a token read from the retry queue: it stays queued, and the queue is named stuck.
  const dq = path.join(tmp, 'ceiling-queue', 'stock-peg')
  fs.mkdirSync(dq, { recursive: true })
  fs.writeFileSync(path.join(dq, POOL_FILE), JSON.stringify({ cursors: Object.fromEntries(poolSources('robinhood').map((x) => [x.address, 1001])), tokens: full, retry: { [COPY1]: { block: 100, source: 'uniswap-v4', tries: 0, since: '2026-12-09T00:00:00Z' } } }))
  const rq = await runPoolSweep({ chain: 'robinhood', dir: dq, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence })
  const sq = readPoolState(dq)
  check('a queued copy over the ceiling stays in the queue and the queue is named stuck (review, 09.12)', !sq.tokens[COPY1] && Boolean(sq.retry[COPY1]) && rq.stuck.includes('retry'), JSON.stringify({ s: rq.stuck, q: Object.keys(sq.retry) }))
  check('...and uses a try each run, so it is given up with an ALARM in the end, never queued forever', sq.retry[COPY1] && sq.retry[COPY1].tries === 1, JSON.stringify(sq.retry[COPY1]))
}

console.log('the retry queue turns, holds at most RETRY_MAX, and the deadline stops a read part-way (pre-merge audit of #426)')
{
  const addrOf = (k) => '0x' + (0x900000 + k).toString(16).padStart(40, '0')
  const n = RETRY_PER_RUN + 1
  const stuckQ = {}
  for (let k = 0; k < n; k++) stuckQ[addrOf(k)] = { block: 10, source: 'uniswap-v4', tries: 0, since: '2026-12-09T00:00:00Z' }
  const d = path.join(tmp, 'turns', 'stock-peg')
  fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(d, POOL_FILE), JSON.stringify({ cursors: Object.fromEntries(poolSources('robinhood').map((x) => [x.address, 1001])), tokens: {}, retry: stuckQ }))
  const quiet = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [] })
  const fails = new Set(Object.keys(stuckQ))
  await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: quiet.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS, { fails }).readEvidence })
  const keys = Object.keys(readPoolState(d).retry)
  check('what a run read and left queued goes to the back: the tail it did not reach is first next run', keys[0] === addrOf(RETRY_PER_RUN) && keys.length === n, keys[0])

  const full = {}
  for (let k = 0; k < RETRY_MAX; k++) full[addrOf(k)] = { block: 10, source: 'uniswap-v4', tries: 0, since: '2026-12-09T00:00:00Z' }
  const dc = path.join(tmp, 'queue-cap', 'stock-peg')
  fs.mkdirSync(dc, { recursive: true })
  fs.writeFileSync(path.join(dc, POOL_FILE), JSON.stringify({ cursors: {}, tokens: {}, retry: full }))
  const one = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [v4(100, COPY1, WETH), v4(200, COPY2, WETH)] })
  const rc = await runPoolSweep({ chain: 'robinhood', dir: dc, registry: REG, fetchImpl: one.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS, { fails: new Set([...Object.keys(full), COPY2]) }).readEvidence })
  const qc = readPoolState(dc).retry
  check('a queue at RETRY_MAX takes a new token by giving up its oldest, counted for the ALARM', Object.keys(qc).length === RETRY_MAX && Boolean(qc[COPY2]) && rc.given_up >= 1, JSON.stringify({ n: Object.keys(qc).length, g: rc.given_up }))

  // The deadline inside a read: the clock passes it after the first read call, mid-part.
  const dd = path.join(tmp, 'deadline-inside', 'stock-peg')
  const lots = Array.from({ length: 8 }, (_, k) => '0x' + (0x7300 + k).toString(16).padStart(40, '0'))
  const nodeD = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [v4(100, COPY1, WETH), ...lots.map((a, k) => v4(110 + k, a, WETH))] })
  let clock = Date.parse('2026-12-09T12:00:00Z'), reads = 0
  const slow = fakeText(TEXTS, { fails: new Set([lots[3]]) })
  const readD = async (args) => { reads++; if (reads >= 2) clock += 10 * 60_000; return slow.readEvidence(args) }
  const rd = await runPoolSweep({ chain: 'robinhood', dir: dd, registry: REG, fetchImpl: nodeD.fetchImpl, env: {}, sleep: noSleep, readEvidence: readD, now: () => clock, deadlineMs: 5 * 60_000 })
  const sd = readPoolState(dd)
  check('a deadline reached inside a read stops the read: the cursor stays before the window, nothing left is queued', rd.deadline === true && !(sd.cursors[PM] > 100) && Object.keys(sd.retry).length <= 1, JSON.stringify({ d: rd.deadline, c: sd.cursors[PM], q: Object.keys(sd.retry).length, reads }))
}

console.log('the time backfill turns, the queue gives up its oldest, untimed copies end in an ALARM (audit of #426, 09.12)')
{
  const addrOf = (k) => '0x' + (0xa00000 + k).toString(16).padStart(40, '0')
  const cursorsAtHead = Object.fromEntries(poolSources('robinhood').map((x) => [x.address, 1001]))
  // Five kept copies without a time; the node refuses the blocks of the first three.
  const tokens = {}
  for (let k = 0; k < 5; k++) tokens[addrOf(k)] = { symbol: 'NVDA', name: 'NVDA', text_from: 'chain', pool_block: 300 + k, first_seen_at: null, sources: ['pools:uniswap-v4'] }
  const d = path.join(tmp, 'time-turns', 'stock-peg')
  fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(d, POOL_FILE), JSON.stringify({ cursors: cursorsAtHead, tokens, retry: {} }))
  const refusing = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [], noTime: new Set([300, 301, 302]) })
  const run = () => runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: refusing.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence })
  await run(); await run()
  const s2 = readPoolState(d)
  check('a refused head goes behind: the next run times the tail', s2.tokens[addrOf(3)].first_seen_at === timeOfBlock(303) && s2.tokens[addrOf(4)].first_seen_at === timeOfBlock(304), JSON.stringify([3, 4].map((k) => s2.tokens[addrOf(k)].first_seen_at)))
  let last = null
  for (let i = 0; i < RETRY_TRIES; i++) last = await run()
  check('copies the node never times are counted after RETRY_TRIES asks, for the ALARM', last.untimed_stuck === 3, String(last.untimed_stuck))
  const entry = fs.readFileSync(new URL('./impostor-list.mjs', import.meta.url), 'utf8')
  check('the entry point raises an ALARM for them', /if \(r\.untimed_stuck\) console\.error\(`\[stock-impostors\] ALARM/.test(entry))

  // A full queue gives up the entry first queued, wherever the turning put it.
  const full = {}
  for (let k = 0; k < RETRY_MAX; k++) full[addrOf(100 + k)] = { block: 10, source: 'uniswap-v4', tries: 0, since: k === 2000 ? '2026-12-01T00:00:00Z' : '2026-12-09T00:00:00Z' }
  const dq = path.join(tmp, 'queue-oldest', 'stock-peg')
  fs.mkdirSync(dq, { recursive: true })
  fs.writeFileSync(path.join(dq, POOL_FILE), JSON.stringify({ cursors: {}, tokens: {}, retry: full }))
  const one = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [v4(100, COPY1, WETH), v4(200, COPY2, WETH)] })
  await runPoolSweep({ chain: 'robinhood', dir: dq, registry: REG, fetchImpl: one.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS, { fails: new Set([...Object.keys(full), COPY2]) }).readEvidence })
  const q = readPoolState(dq).retry
  check('the queue at RETRY_MAX gives up the entry queued first, not its first key', !q[addrOf(2100)] && Boolean(q[addrOf(100)]) && Boolean(q[COPY2]), JSON.stringify({ oldest: Boolean(q[addrOf(2100)]), first: Boolean(q[addrOf(100)]) }))
}

console.log('a queue read the deadline cut, that the node did not answer, spends a try only if the node answered another read (audit of #431, 09.12)')
{
  const QA = '0x' + 'c1'.repeat(20), QB = '0x' + 'c2'.repeat(20)
  const cursorsAtHead = Object.fromEntries(poolSources('robinhood').map((x) => [x.address, 1001]))
  const queue = { [QA]: { block: 10, source: 'uniswap-v4', tries: 0, since: '2026-12-09T00:00:00Z' }, [QB]: { block: 11, source: 'uniswap-v4', tries: 0, since: '2026-12-09T00:00:00Z' } }
  // The split a deadline cuts mid-way: QA was asked and not answered, QB never asked. Any other read goes through as usual.
  const split = (args) => args.part.includes(QA) ? { evidence: new Map(), unreadable: [QA], skipped: args.part.filter((a) => a !== QA), error: null } : readSplitting(args)
  const d = path.join(tmp, 'undecided', 'stock-peg')
  fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(d, POOL_FILE), JSON.stringify({ cursors: cursorsAtHead, tokens: {}, retry: queue }))
  const quiet = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [] })
  await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: quiet.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence, split })
  const q1 = readPoolState(d).retry
  check('the node answered no read in the run: the cut read spends no try', q1[QA] && q1[QA].tries === 0 && q1[QB] && q1[QB].tries === 0, JSON.stringify(q1))
  const live = fakeNode({ head: 1002 + CONFIRMATIONS, logs: [v4(1002, MEME, WETH)] })
  await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: live.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence, split })
  const q2 = readPoolState(d).retry
  check('the node answered another read in the run: the token it did not answer spends a try, the one never asked does not', q2[QA] && q2[QA].tries === 1 && q2[QB] && q2[QB].tries === 0, JSON.stringify(q2))
}

console.log('a block time the node is down for spends no time try; a block it refuses does (audit of #431, 09.12)')
{
  const T1 = '0x' + 'd7'.repeat(20)
  const cursorsAtHead = Object.fromEntries(poolSources('robinhood').map((x) => [x.address, 1001]))
  const d = path.join(tmp, 'time-outage', 'stock-peg')
  fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(d, POOL_FILE), JSON.stringify({ cursors: cursorsAtHead, tokens: { [T1]: { symbol: 'NVDA', name: 'NVDA', text_from: 'chain', pool_block: 400, first_seen_at: null, sources: ['pools:uniswap-v4'] } }, retry: {} }))
  const down = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [], timeDown: true })
  await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: down.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence })
  check('a node that is down for block times: the copy spends no time try', !(readPoolState(d).tokens[T1].time_tries > 0), JSON.stringify(readPoolState(d).tokens[T1]))
  const refuses = fakeNode({ head: 1000 + CONFIRMATIONS, logs: [], noTime: new Set([400]) })
  await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: refuses.fetchImpl, env: {}, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence })
  check('a node that refuses that block: the copy spends one', readPoolState(d).tokens[T1].time_tries === 1, JSON.stringify(readPoolState(d).tokens[T1]))
}


// The keyed drpc.org node (10.12): Robinhood logs over DRPC_SPAN blocks are refused with HTTP 500 and code 22. A stand-in,
// answering as the real one does; KEYED is a made-up URL of that operator (never a real key).
const DRPC_SPAN = 100_000
const KEYED = 'https://lb.drpc.live/robinhood/not-a-real-key'
const drpcLike = (node) => {
  const windows = []
  const fetchImpl = async (url, init) => {
    const { method, params } = JSON.parse(init.body)
    if (method === 'eth_getLogs') {
      const q = params[0], from = parseInt(q.fromBlock, 16), to = parseInt(q.toBlock, 16)
      windows.push(to - from + 1)
      if (to - from + 1 > DRPC_SPAN) {
        const body = JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: 22, message: 'eth_getLogs range over 100000 blocks is not supported on robinhood, request a narrower fromBlock/toBlock range' } })
        return { ok: false, status: 500, text: async () => body }
      }
    }
    return node.fetchImpl(url, init)
  }
  return { fetchImpl, windows }
}

console.log("a node's own log span: no window wider than its operator serves (10.12: the keyed node refused every Robinhood window)")
{
  check('drpc.org serves Robinhood logs over 100,000 blocks at most, a tenth of the sweep\'s window', OPERATOR_LOGS_SPAN['drpc.org'].robinhood === DRPC_SPAN && MAX_SPAN.robinhood > DRPC_SPAN)
  check('...so a window to its node is cut to that, under either of its names', logsSpanFor('robinhood', KEYED, MAX_SPAN.robinhood) === DRPC_SPAN && logsSpanFor('robinhood', 'https://robinhood.drpc.org', MAX_SPAN.robinhood) === DRPC_SPAN)
  check("...the chain's own public node keeps the sweep's window, and so does that operator on a chain it serves wider", logsSpanFor('robinhood', 'https://rpc.mainnet.chain.robinhood.com', MAX_SPAN.robinhood) === MAX_SPAN.robinhood && logsSpanFor('base', 'https://lb.drpc.live/base/k', MAX_SPAN.base) === MAX_SPAN.base)
  check("the host's own node is also held to STP_LOGS_RANGE_<CHAIN>, never widened by it", logsSpanFor('robinhood', 'https://other.example/rpc', MAX_SPAN.robinhood, { own: true, env: { STP_LOGS_RANGE_ROBINHOOD: '50000' } }) === 50_000 && logsSpanFor('robinhood', KEYED, MAX_SPAN.robinhood, { own: true, env: { STP_LOGS_RANGE_ROBINHOOD: '5000000' } }) === DRPC_SPAN)
  check("...and never widens a narrower window the caller asks for", logsSpanFor('robinhood', 'https://other.example/rpc', 10_000, { own: true, env: { STP_LOGS_RANGE_ROBINHOOD: '50000' } }) === 10_000)
  check("...and a public node is not", logsSpanFor('robinhood', 'https://other.example/rpc', MAX_SPAN.robinhood, { env: { STP_LOGS_RANGE_ROBINHOOD: '50000' } }) === MAX_SPAN.robinhood)

  const head = 3 * DRPC_SPAN + CONFIRMATIONS
  const own = fakeNode({ head, logs: [] }), ownWindows = []
  const ownFetch = async (url, init) => {
    const { method, params } = JSON.parse(init.body)
    if (method === 'eth_getLogs') ownWindows.push(parseInt(params[0].toBlock, 16) - parseInt(params[0].fromBlock, 16) + 1)
    return own.fetchImpl(url, init)
  }
  await runPoolSweep({ chain: 'robinhood', dir: path.join(tmp, 'own-range', 'stock-peg'), registry: REG, fetchImpl: ownFetch, env: { STP_RPC_ROBINHOOD: 'https://other.example/rpc', STP_LOGS_RANGE_ROBINHOOD: '50000' }, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence, budget: { calls: 1000, reads: 100 } })
  check("a whole run on the host's own node of another operator: its windows are STP_LOGS_RANGE_ROBINHOOD wide", ownWindows.length > 0 && ownWindows.every((w) => w <= 50_000) && ownWindows.includes(50_000), JSON.stringify(ownWindows.slice(0, 3)))

  const d = path.join(tmp, 'keyed', 'stock-peg')
  const node = drpcLike(fakeNode({ head, logs: [v4(100, COPY1, WETH), v4(2 * DRPC_SPAN + 100, COPY2, WETH)] }))
  const r = await runPoolSweep({ chain: 'robinhood', dir: d, registry: REG, fetchImpl: node.fetchImpl, env: { STP_RPC_ROBINHOOD: KEYED }, sleep: noSleep, readEvidence: fakeText(TEXTS).readEvidence, budget: { calls: 1000, reads: 100 } })
  const st = readPoolState(d)
  check('a whole run on the keyed node: no window wider than it serves, no source stuck, both copies found', node.windows.length > 0 && node.windows.every((w) => w <= DRPC_SPAN) && Object.values(r.sources).every((x) => !x.error) && Boolean(st.tokens[COPY1]) && Boolean(st.tokens[COPY2]), JSON.stringify({ w: node.windows.slice(0, 4), e: Object.values(r.sources).map((x) => x.error) }))
}

console.log('a refusal that comes with HTTP 500 still halves the window (10.12: dRPC, code 22), a bare 500 still fails')
{
  const node = drpcLike(fakeNode({ head: 2_000_000, logs: [v4(10, COPY1, WETH), v4(60_000, COPY2, WETH)] }))
  let w = null; try { w = await logsWindow({ fetchImpl: node.fetchImpl, url: KEYED, source: { address: PM, topics: [[TOPIC.v4Initialize]] }, from: 0, to: 999_999, sleep: noSleep }) } catch (e) { w = { error: e.message } }
  check('the window is halved until the node serves it, and its logs are read', !w.error && w.to < DRPC_SPAN && w.logs.length === 2 && node.windows[0] === 1_000_000, JSON.stringify({ e: w.error, to: w.to, n: node.windows.length }))
  // dRPC's own words alone, without the "toBlock range" tail another pattern already reads, are enough.
  const terse = async (url, init) => {
    const q = JSON.parse(init.body).params[0]
    if (parseInt(q.toBlock, 16) - parseInt(q.fromBlock, 16) + 1 > DRPC_SPAN) return { ok: false, status: 500, text: async () => JSON.stringify({ error: { code: 22, message: 'eth_getLogs range over 100000 blocks is not supported on robinhood' } }) }
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: '2.0', id: 1, result: [] }), json: async () => ({ jsonrpc: '2.0', id: 1, result: [] }) }
  }
  let t = null; try { t = await logsWindow({ fetchImpl: terse, url: KEYED, source: { address: PM, topics: [[TOPIC.v4Initialize]] }, from: 0, to: 999_999, sleep: noSleep }) } catch (e) { t = { error: e.message } }
  check("...dRPC's words alone ('range over N blocks is not supported') are read as too large", !t.error && t.to < DRPC_SPAN, JSON.stringify(t))
  let bareCalls = 0
  const bare = async () => { bareCalls++; return { ok: false, status: 500, text: async () => '<html>bad gateway</html>' } }
  let threw = null; try { await logsWindow({ fetchImpl: bare, url: KEYED, source: { address: PM, topics: [[TOPIC.v4Initialize]] }, from: 0, to: 999_999, sleep: noSleep }) } catch (e) { threw = e }
  check('...a 500 with no such words still ends the source at once, named as before', Boolean(threw) && /^answered 500$/.test(threw.message) && bareCalls === 1, JSON.stringify({ m: threw && threw.message, calls: bareCalls }))
  const leaky = async () => ({ ok: false, status: 500, text: async () => JSON.stringify({ error: { code: -32000, message: 'upstream https://lb.drpc.live/robinhood/not-a-real-key failed' } }) })
  let leak = null; try { await logsWindow({ fetchImpl: leaky, url: KEYED, source: { address: PM, topics: [[TOPIC.v4Initialize]] }, from: 0, to: 10, sleep: noSleep }) } catch (e) { leak = e }
  check("...and a node's words never repeat a URL (a keyed one carries its key)", Boolean(leak) && !/not-a-real-key|https?:/.test(leak.message) && /answered 500: upstream <node> failed/.test(leak.message), leak && leak.message)
  // The same words in an HTTP 200 answer (some nodes answer every error that way) are redacted too, and words that are
  // no text (an object, a number) are read as text, never thrown as something else.
  const ok200 = (error) => async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: '2.0', id: 1, error }) })
  let leak200 = null; try { await logsWindow({ fetchImpl: ok200({ code: -32000, message: 'upstream https://lb.drpc.live/robinhood/not-a-real-key failed' }), url: KEYED, source: { address: PM, topics: [[TOPIC.v4Initialize]] }, from: 0, to: 10, sleep: noSleep }) } catch (e) { leak200 = e }
  check("...in an HTTP 200 error answer as well", Boolean(leak200) && !/not-a-real-key|https?:/.test(leak200.message) && /^upstream <node> failed$/.test(leak200.message), leak200 && leak200.message)
  let odd = null; try { await logsWindow({ fetchImpl: ok200({ code: -32000, message: { at: 'https://lb.drpc.live/robinhood/not-a-real-key' } }), url: KEYED, source: { address: PM, topics: [[TOPIC.v4Initialize]] }, from: 0, to: 10, sleep: noSleep }) } catch (e) { odd = e }
  check("...and words that are no text are read as text, redacted", Boolean(odd) && typeof odd.message === 'string' && !/not-a-real-key/.test(odd.message), odd && String(odd.message))
}
fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
