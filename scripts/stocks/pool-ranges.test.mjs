// scripts/stocks/pool-ranges.test.mjs: new pools first. A look-alike whose first pool is on any pool contract is found by
// the next run, however long the history of old pools another contract still has to read; the old pools are read too, on
// every contract; and nothing is lost or passed unread when a run is killed, a file is old, or a release goes back.
// A made-up chain, no network. The numbers below are the test's own.
//
// Run: node scripts/stocks/pool-ranges.test.mjs
import fs from 'node:fs'
import { DEFERRED_FILE, deferredRecord } from './impostor-list.mjs'
import os from 'node:os'
import path from 'node:path'
import { TOPIC, runPoolSweep, readPoolState, poolSources, POOL_FILE, CONFIRMATIONS, MAX_SPAN, RUN_BUDGET, POOL_MAX_TOKENS } from './pool-sweep.mjs'
import { freshLookback, FRESH_DAYS, FRESH_STALE_MS, BLOCKS_PER_DAY, START_LOOKBACK, workOf, groupsOf, passed, takeTurns, sweptRange, noteProgress, noteNoRun, progressWords, poolSweepHealth } from './pool-ranges.mjs'
import { poolSweepChecks, evaluate } from './health-check.mjs'
import { digestKind } from './alert-digest.mjs'

let pass = 0, fail = 0
const check = (label, ok, detail) => { if (ok) pass++; else { fail++; console.log(`  FAIL ${label}${detail ? ': ' + detail : ''}`) } }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pool-ranges-'))
const noSleep = async () => {}

const SRC = poolSources('robinhood')
const V4 = SRC.find((s) => s.id === 'uniswap-v4'), V3 = SRC.find((s) => s.id === 'uniswap'), LAST = SRC.at(-1)
const REG = [{ issuer: 'robinhood', address: '0x' + 'd0'.repeat(20), symbol: 'NVDA', name: 'NVIDIA • Robinhood Token' }]
const WETH = '0x' + '0b'.repeat(20)
const word = (a) => '0x' + '0'.repeat(24) + a.slice(2)
const addr = (n) => '0x' + (0x10000000 + n).toString(16).padStart(40, '0')
const pool = (src, block, token) => ({ address: src.address, block, topics: src === V4 ? [TOPIC.v4Initialize, '0x' + 'ab'.repeat(32), word(token), word(WETH)] : [src.topics[0][0], word(token), word(WETH)] })
const abiString = (s) => { const b = Buffer.from(s, 'utf8'); return '0x' + '20'.padStart(64, '0') + b.length.toString(16).padStart(64, '0') + b.toString('hex').padEnd(Math.ceil(b.length / 32) * 64, '0') }
const timeOfBlock = (b) => new Date((1_700_000_000 + b) * 1000).toISOString()

// The chain: `logs`, answered by contract and block. `dieAt`: from that node call on, nothing is ever answered (the
// process was killed there). `asked`: every log window, by contract.
function chainOf ({ head, logs, dieAt = Infinity, refuseSeveral = false, refuse = () => false, onCall = () => {} }) {
  const asked = [], st = { calls: 0, windows: 0 }
  let died = null
  const dead = new Promise((resolve) => { died = resolve })
  const fetchImpl = async (_url, init) => {
    if (++st.calls >= dieAt) { died('killed'); return new Promise(() => {}) }
    onCall()
    const { method, params } = JSON.parse(init.body)
    const answer = (body) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, ...body }) })
    if (method === 'eth_blockNumber') return answer({ result: '0x' + (head + CONFIRMATIONS).toString(16) })
    if (method === 'eth_getBlockByNumber') return answer({ result: { timestamp: '0x' + (1_700_000_000 + parseInt(params[0], 16)).toString(16) } })
    const q = params[0], from = parseInt(q.fromBlock, 16), to = parseInt(q.toBlock, 16), of = [q.address].flat()
    st.windows++
    if ((refuseSeveral && of.length > 1) || refuse(of, from, to)) return answer({ error: { code: -32000, message: 'internal error' } })
    for (const a of of) asked.push({ address: a, from, to })
    return answer({ result: logs.filter((l) => of.includes(l.address) && l.block >= from && l.block <= to && q.topics[0].includes(l.topics[0])).map((l) => ({ address: l.address, topics: l.topics, blockNumber: '0x' + l.block.toString(16) })) })
  }
  // The text reads are node calls too: a process can die in one.
  const dying = (read) => async (q) => { if (++st.calls >= dieAt) { died('killed'); return new Promise(() => {}) } return read(q) }
  return { fetchImpl, asked, st, dead, dying }
}
// Every token named in `copies` answers NVDA/NVDA, WETH its own name, any other a name that resembles nothing.
const texts = (copies, fails = new Set()) => async ({ addresses }) => (addresses.some((a) => fails.has(a)) ? new Map() : new Map(addresses.map((a) => [a, { block_number: 7, symbol_return: abiString(copies.has(a) ? 'NVDA' : 'PEPE'), name_return: abiString(copies.has(a) ? 'NVDA' : 'Pepe') }])))
const run = (dir, node, readEvidence, more = {}) => runPoolSweep({ chain: 'robinhood', dir, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: noSleep, readEvidence, deadlineMs: null, ...more })
const stateDir = (name, state) => { const d = path.join(tmp, name, 'stock-peg'); fs.mkdirSync(d, { recursive: true }); if (state) fs.writeFileSync(path.join(d, POOL_FILE), JSON.stringify(state)); return d }

const DAY = BLOCKS_PER_DAY.robinhood, BACK = freshLookback('robinhood')
const HEAD = 40_000_000
// A file of the release before: v4 at the head, v3 far behind, the rest never read.
const oldFile = () => ({ cursors: { [V4.address]: HEAD - 30_000, [V3.address]: 5_000_000 }, tokens: {}, retry: {}, swept_at: '2026-12-28T00:00:00Z' })
// v3 has a long history: a pool every 100,000 blocks, all of them old.
const HISTORY = Array.from({ length: 200 }, (_, i) => pool(V3, 5_000_000 + i * 100_000, addr(i)))
const small = { calls: 60, reads: 30, old: 20 }
const COPIES_FLOOD = []

console.log('an older file, a release back and forth, a range that makes no sense')
{
  const at = (address) => ({ chain: 'robinhood', address, head: HEAD })
  const first = [V3, LAST].map((x) => workOf(oldFile(), at(x.address), 'old'))
  check('the file of the release before: old pools go on from its cursor, or from the first block', first[0]?.next === 5_000_000 && first[1]?.next === 0 && first.every((w) => w?.end === HEAD - BACK - 1), JSON.stringify(first))
  const st = { cursors: { [V3.address]: 5_000_000 }, tokens: {}, retry: {}, fresh: { [V3.address]: { from: 30_000_000, to: 39_000_000 } } }
  const back = structuredClone(st)
  back.cursors[V3.address] = 31_000_000 // the release before read on from its cursor, into the new pools' range
  check('the release before went on into the new range: the two are one, and nothing between is asked again', workOf(back, at(V3.address), 'old') === null && workOf(back, at(V3.address), 'fresh')?.next === 39_000_000 && !back.fresh[V3.address] && back.cursors[V3.address] === 39_000_000, JSON.stringify(back))
  const past = structuredClone(st)
  past.cursors[V3.address] = 39_500_000
  check('...and past its end: its own cursor stands', workOf(past, at(V3.address), 'fresh')?.next === 39_500_000)
  const just = structuredClone(st)
  just.cursors[V3.address] = 29_999_999
  check('one block short of the new range they are still two', workOf(just, at(V3.address), 'old')?.next === 29_999_999 && workOf(just, at(V3.address), 'old')?.end === 29_999_999)
  for (const [name, f] of [['turned round', { from: 9, to: 3 }], ['text', { from: '1', to: '40000000' }], ['no end', { from: 30_000_000 }], ['null', null]]) {
    const odd = structuredClone(st)
    odd.fresh[V3.address] = f
    check(`a range that makes no sense (${name}) is not believed: its blocks are read again`, workOf(odd, at(V3.address), 'fresh')?.next === HEAD - BACK && workOf(odd, at(V3.address), 'old')?.next === 5_000_000, JSON.stringify(workOf(odd, at(V3.address), 'fresh')))
  }
  // The file keeps the keys the release before reads, and in its shape.
  const d = stateDir('rollback', oldFile())
  await run(d, chainOf({ head: HEAD, logs: HISTORY }), texts(new Set()), { budget: small })
  const j = JSON.parse(fs.readFileSync(path.join(d, POOL_FILE), 'utf8'))
  check('the cursors a release back goes on from never stand past an unread block', SRC.filter((s) => s !== V4).every((s) => !(j.cursors[s.address] > j.fresh?.[s.address]?.from)), JSON.stringify(j.cursors))
}

console.log('a new pool on the last contract is found by the next run, while a long history is still being read')
{
  const COPY = '0x' + 'c0'.repeat(20)
  const d = stateDir('new-first', oldFile())
  let head = HEAD, r
  for (let i = 0; i < 3; i++, head += 36_000) r = await run(d, chainOf({ head, logs: HISTORY }), texts(new Set()), { budget: small })
  const before = readPoolState(d)
  check('every contract is read up to the head for new pools, with the history far from done', SRC.every((s) => workOf(before, { chain: 'robinhood', address: s.address, head: head - 36_000 }, 'fresh') === null) && workOf(before, { chain: 'robinhood', address: V3.address, head }, 'old') !== null, JSON.stringify(r.progress))
  const node = chainOf({ head, logs: [...HISTORY, pool(LAST, head - 10, COPY)] })
  r = await run(d, node, texts(new Set([COPY])), { budget: small })
  const st = readPoolState(d)
  check('the look-alike whose first pool is on the last contract is kept by the very next run', st.tokens[COPY]?.sources.join() === `pools:${LAST.id}` && st.tokens[COPY].first_seen_at === timeOfBlock(head - 10), JSON.stringify(st.tokens[COPY]))
  check('...and the history is still being read', r.done === false && workOf(st, { chain: 'robinhood', address: V3.address, head }, 'old') !== null && !r.stuck.length, JSON.stringify(r.stuck))
  check('new pools are asked for before any old one', node.asked[0].from > HEAD - DAY && node.asked.findIndex((w) => w.from < HEAD - BACK) >= SRC.length, JSON.stringify(node.asked[0]))
  check('contracts at the same block share one query', new Set(node.asked.slice(0, SRC.length).map((w) => w.address)).size === SRC.length && new Set(node.asked.slice(0, SRC.length).map((w) => w.from)).size === 1)
}

console.log('the first time, a contract far behind starts its new pools FRESH_DAYS under the head, and keeps its cursor')
{
  const d = stateDir('first', oldFile())
  const node = chainOf({ head: HEAD, logs: HISTORY })
  await run(d, node, texts(new Set()), { budget: { calls: 4, reads: 30, old: 1 } })
  const st = readPoolState(d)
  check('/after-the-flag looks back 15 days: the range starts further back than that', FRESH_DAYS > 15 && BACK === FRESH_DAYS * DAY)
  check('the new pools start there on a contract that was never read, and its old ones stay unread', st.fresh?.[LAST.address]?.from === HEAD - BACK && !(st.cursors[LAST.address] > MAX_SPAN.robinhood), JSON.stringify(st.fresh))
  check('the cursor of the old file still says what it said: read from the start up to it', st.cursors[V3.address] >= 5_000_000 && st.cursors[V3.address] < HEAD - BACK)
  check('a contract at the head keeps one range', !st.fresh[V4.address] && st.cursors[V4.address] === HEAD + 1)
}

console.log('the old pools get their part, on every contract, and all is read in the end: the two ranges become one')
{
  const d = stateDir('meet', oldFile())
  const COPIES = new Set(), logs = [...HISTORY]
  // A look-alike on every contract at every edge: the first block, the last old one, the first new one, the head.
  let n = 5_000
  for (const s of SRC.filter((x) => x !== V4 && x !== V3)) for (const b of [0, 1, 999_999, 1_000_000, HEAD - BACK - 1, HEAD - BACK, HEAD]) { const a = addr(n++); COPIES.add(a); logs.push(pool(s, b, a)) }
  const node = chainOf({ head: HEAD, logs })
  const r1 = await run(d, node, texts(COPIES), { budget: small })
  const s1 = readPoolState(d)
  check('in the first run no contract with old pools is left without a turn', SRC.filter((s) => s !== V4).every((s) => r1.sources[s.id].old.to > r1.sources[s.id].old.from), JSON.stringify(r1.sources))
  check('...though the new ones alone could use up the run', Object.values(s1.fresh).some((f) => f.to <= HEAD) || r1.reads >= small.reads, JSON.stringify({ f: s1.fresh, reads: r1.reads }))
  let runs = 1, last = r1
  for (; runs < 60 && !last.done; runs++) last = await run(d, node, texts(COPIES), { budget: small })
  const st = readPoolState(d)
  check('it finishes', last.done === true, `${runs} runs, ${JSON.stringify(last.progress)}`)
  check('the ranges met: one cursor at the head for every contract, no second range left', SRC.every((s) => st.cursors[s.address] === HEAD + 1) && Object.keys(st.fresh).length === 0, JSON.stringify({ c: st.cursors, f: st.fresh }))
  check('every look-alike is kept, the ones at the edges of the ranges too', [...COPIES].every((a) => st.tokens[a]), String([...COPIES].filter((a) => !st.tokens[a]).length))
  const holes = SRC.filter((s) => { let at = oldFile().cursors[s.address] ?? 0; for (const w of node.asked.filter((x) => x.address === s.address).sort((a, b) => a.from - b.from)) { if (w.from > at) return true; at = Math.max(at, w.to + 1) } return at !== HEAD + 1 })
  check('no block of any contract was left unasked', holes.length === 0, holes.map((s) => s.id).join())
  const again = chainOf({ head: HEAD + 36_000, logs })
  await run(d, again, texts(COPIES), { budget: small })
  check('once all is read, an hour is one query for all contracts', again.st.windows === 1, String(again.st.windows))
}

console.log('a run killed at any node call loses nothing')
{
  const COPIES = new Set([addr(9_001), addr(9_002), addr(9_003), addr(9_004), addr(9_005)])
  const [a, b, c, e, f] = COPIES
  const logs = [pool(V3, 5_000_000, a), pool(LAST, 10, b), pool(LAST, HEAD - BACK, c), pool(SRC[2], HEAD - BACK - 1, e), pool(V4, HEAD, f), ...HISTORY.slice(0, 20)]
  const whole = chainOf({ head: HEAD, logs })
  await run(stateDir('kill-whole', oldFile()), whole, whole.dying(texts(COPIES)), { budget: small })
  const bad = []
  for (let k = 1; k <= whole.st.calls + 1; k++) {
    const d = stateDir(`kill-${k}`, oldFile())
    const dying = chainOf({ head: HEAD, logs, dieAt: k })
    await Promise.race([run(d, dying, dying.dying(texts(COPIES)), { budget: small }), dying.dead])
    // What the file says was read, was asked for: checked on the dead run's own file.
    const st = readPoolState(d)
    const lied = SRC.some((s) => { const r = sweptRange(st, 'robinhood', s.address); return r && r.to >= (oldFile().cursors[s.address] ?? 0) && !dying.asked.some((w) => w.address === s.address && w.to >= r.to) })
    let r = null
    for (let i = 0; i < 20 && !(r && r.done); i++) r = await run(d, chainOf({ head: HEAD + 100, logs }), texts(COPIES), { budget: { calls: 200, reads: 400 } })
    const end = readPoolState(d)
    if (lied || !r.done || ![...COPIES].every((x) => end.tokens[x])) bad.push(k)
  }
  check('killed at each call in turn, the next runs still find every look-alike, and the file never says more than was read', bad.length === 0, `calls ${bad.join()} of ${whole.st.calls}`)
}

console.log('one contract, or one token, never holds the others that are read with it')
{
  const COPY = addr(9_100), POISON = addr(9_101)
  const refusing = chainOf({ head: 1_000, logs: [pool(LAST, 500, COPY)], refuseSeveral: true })
  const d = stateDir('refuse-several', null)
  const r = await run(d, refusing, texts(new Set([COPY])))
  check('a node that refuses a query for several contracts is asked for each alone, in the same run', r.done === true && !r.stuck.length && Boolean(readPoolState(d).tokens[COPY]), JSON.stringify(r.sources))
  const one = chainOf({ head: 1_000, logs: [pool(LAST, 500, COPY)], refuse: (of) => of.includes(V3.address) })
  const d1 = stateDir('refuse-one', null)
  const r1 = await run(d1, one, texts(new Set([COPY])))
  check('a contract whose logs fail is named stuck, alone, and its cursor stays', r1.stuck.join() === V3.id && r1.done === false && !(V3.address in readPoolState(d1).cursors) && Boolean(readPoolState(d1).tokens[COPY]), JSON.stringify(r1.stuck))
  const text = async (q) => { if (q.addresses.includes(POISON)) throw new Error('socket hang up'); return texts(new Set([COPY]))(q) }
  const d2 = stateDir('poison', null)
  const r2 = await run(d2, chainOf({ head: 1_000, logs: [pool(LAST, 500, COPY), pool(V3, 100, POISON)] }), text)
  const s2 = readPoolState(d2)
  check('a token whose text breaks the read ends no other contract\'s turn, and waits in the queue under its own contract', Boolean(s2.tokens[COPY]) && s2.cursors[LAST.address] === 1_001 && (s2.retry[POISON]?.source === V3.id || !(V3.address in s2.cursors)), JSON.stringify({ q: s2.retry, c: s2.cursors, s: r2.stuck }))
  // The ceiling holds the contract that named the token, not the ones read with it.
  const full = {}
  for (let i = 0; i < POOL_MAX_TOKENS; i++) full['0x' + i.toString(16).padStart(40, '0')] = { symbol: 'X', name: 'X', text_from: 'chain' }
  const d3 = stateDir('ceiling', { cursors: {}, tokens: full, retry: {} })
  const r3 = await run(d3, chainOf({ head: 1_000, logs: [pool(LAST, 500, COPY)] }), texts(new Set([COPY])))
  const s3 = readPoolState(d3)
  check('a look-alike over the ceiling stops its own contract only, and is counted once', r3.stuck.join() === LAST.id && r3.capped === 1 && !(LAST.address in s3.cursors) && s3.cursors[V3.address] === 1_001 && !s3.tokens[COPY], JSON.stringify({ s: r3.stuck, n: r3.capped, c: s3.cursors }))
  // A log of a contract nobody asked for is no answer to the question: never passed over in silence.
  const foreign = chainOf({ head: 1_000, logs: [pool(LAST, 500, COPY)] })
  const strange = async (u, init) => { const q = JSON.parse(init.body); const x = await foreign.fetchImpl(u, init); if (q.method !== 'eth_getLogs' || !Array.isArray(q.params[0].address)) return x; const j = await x.json(); return { ok: true, status: 200, json: async () => ({ ...j, result: j.result.map(({ address, ...l }) => l) }) } }
  const d4 = stateDir('foreign', null)
  await run(d4, { fetchImpl: strange }, texts(new Set([COPY])))
  check('a log that names no contract of the query: the contracts are asked one by one, the look-alike is kept', Boolean(readPoolState(d4).tokens[COPY]))
}

console.log('a failure on old pools is said, though the new ones move on every hour')
{
  const d = stateDir('old-stuck', oldFile())
  const node = chainOf({ head: HEAD, logs: [], refuse: (of, from) => of.includes(V3.address) && from < HEAD - BACK })
  const r = await run(d, node, texts(new Set()), { budget: { calls: 400, reads: 100 } })
  check('the contract is named stuck for its old pools, with its cursor where it was', r.stuck.join() === V3.id && readPoolState(d).cursors[V3.address] === 5_000_000 && readPoolState(d).fresh[V3.address].to === HEAD + 1, JSON.stringify(r.stuck))
}

console.log('the budget of an hour, shared')
{
  // A contract with a dense history and quiet ones: the quiet ones must not use up the calls it needs for its reads.
  const dense = Array.from({ length: 3_000 }, (_, i) => pool(V3, 5_000_000 + i * 1_000, addr(20_000 + i)))
  const d = stateDir('hour', oldFile())
  let r = null
  for (let i = 0; i < 2; i++) r = await run(d, chainOf({ head: HEAD, logs: dense }), texts(new Set()), { budget: { calls: 200, reads: 600, old: 12 } })
  check('the token reads of the hour are used, not left over by contracts that ran out of calls', r.reads >= 600 && r.sources[V3.id].old.to > r.sources[V3.id].old.from, JSON.stringify({ reads: r.reads, calls: r.calls }))
  // New pools without end: the old ones still get their part.
  const flood = Array.from({ length: 500 }, (_, i) => pool(LAST, HEAD - BACK + i * 10, addr(40_000 + i)))
  const busy = await run(stateDir('hour-flood', oldFile()), chainOf({ head: HEAD, logs: [...HISTORY, ...flood] }), texts(new Set()), { budget: small })
  check('new pools that could use up every hour leave the old ones their part, on every contract', busy.reads >= small.reads && SRC.filter((s) => s !== V4).every((s) => busy.sources[s.id].old.to > busy.sources[s.id].old.from), JSON.stringify(busy.sources))
  const quiet = await run(stateDir('hour-quiet', { ...oldFile(), fresh: Object.fromEntries(SRC.filter((s) => s !== V4).map((s) => [s.address, { from: HEAD - BACK, to: HEAD }])) }), chainOf({ head: HEAD, logs: [] }), texts(new Set()), { env: { STP_RPC_ROBINHOOD: 'https://node.example/', STP_LOGS_RANGE_ROBINHOOD: '100000' } })
  check('an hour asks for old pools at most RUN_BUDGET.old times', RUN_BUDGET.calls === 200 && RUN_BUDGET.reads === 3_000 && quiet.calls <= RUN_BUDGET.old + 3 && quiet.calls >= RUN_BUDGET.old, String(quiet.calls))
  const reads10 = []
  const few = async (q) => { reads10.push(q.addresses); return texts(new Set())(q) }
  await run(stateDir('hour-few', null), chainOf({ head: 9_000_000, logs: Array.from({ length: 9 }, (_, i) => pool(LAST, i * 1_000_000 + 5, addr(30_000 + i))) }), few)
  check('windows with few pools share one read of their tokens', reads10.length === 1 && reads10[0].length === 10, JSON.stringify(reads10.map((x) => x.length)))
  reads10.length = 0
  await run(stateDir('hour-shared', oldFile()), chainOf({ head: HEAD, logs: [pool(V4, HEAD - 5, addr(30_100)), pool(LAST, HEAD - 6, addr(30_101)), pool(V3, 6_000_000, addr(30_102))] }), few)
  check('a token most pools share is read once in a run', reads10.length > 1 && reads10.flat().filter((a) => a === WETH).length === 1, JSON.stringify(reads10.map((x) => x.length)))
  // Shares: an equal part each in a round, and round after round.
  const spent = { a: 0, b: 0, c: 0 }, need = { c: 500, a: 2, b: 50 }
  let reads = 300
  await takeTurns({ jobs: () => Object.keys(need).filter((k) => need[k] > 0), left: () => ({ calls: 9, reads, ms: Infinity }), turn: async (k, share) => { const n = Math.min(need[k], share.reads); need[k] -= n; spent[k] += n; reads -= n } })
  check('those that need little get all of it, and the rest goes to the one that needs most', spent.a === 2 && spent.b === 50 && spent.c === 248, JSON.stringify(spent))
  const member = (id, more = {}) => ({ source: SRC.find((s) => s.id === id), alone: false, ended: false, short: false, ...more })
  const st = { cursors: { [V4.address]: 900, [V3.address]: 500, [LAST.address]: 500 }, tokens: {}, retry: {} }
  const g = groupsOf(st, { chain: 'robinhood', head: 1_000, kind: 'fresh', sources: [member(V4.id), member(V3.id), member(LAST.id)] })
  check('a group ends where another one waits, so they go on together', g.length === 2 && g[0].next === 900 && g[1].members.length === 2 && g[1].end === 899, JSON.stringify(g.map((x) => [x.next, x.end, x.members.length])))
  check('a contract that failed with others goes alone, one that failed alone has no turn', groupsOf(st, { chain: 'robinhood', head: 1_000, kind: 'fresh', sources: [member(V4.id), member(V3.id, { alone: true }), member(LAST.id, { ended: true })] }).map((x) => [x.next, x.end, x.members.length]).join('|') === '900,1000,1|500,1000,1')
}

console.log('a flood of new pools on one contract never holds the others back')
{
  // Every contract at the head; then more new tokens an hour on one of them than a run can read, and one copy an hour on
  // each of the others, at the last block of the hour among them.
  const d = stateDir('flood', { cursors: Object.fromEntries(SRC.map((s) => [s.address, HEAD + 1])), tokens: {}, retry: {} })
  const quiet = SRC.filter((s) => s !== V3), logs = [], missed = []
  let head = HEAD, n = 50_000, r = null
  for (let h = 0; h < 6; h++) {
    const from = head + 1, mine = []
    head += 36_000
    for (let i = 0; i < 400; i++) logs.push(pool(V3, from + i * 90, addr(n++)))
    quiet.forEach((s, i) => { const a = addr(n++); mine.push(a); logs.push(pool(s, i % 2 ? head : from + 5_000 * i, a)) })
    COPIES_FLOOD.push(...mine)
    r = await run(d, chainOf({ head, logs }), texts(new Set(COPIES_FLOOD)), { budget: { calls: 200, reads: 150, old: 30 }, env: { STP_RPC_ROBINHOOD: 'https://lb.drpc.org/not-a-real-key' } })
    const st = readPoolState(d)
    missed.push(mine.filter((a) => !st.tokens[a]).length)
  }
  const st = readPoolState(d)
  check('every copy on a quiet contract is kept by the next run, hour after hour', missed.every((x) => x === 0), missed.join())
  check('...the busy one alone is behind, and still reads its part', quiet.every((s) => st.progress.sources[s.address].behind === 0) && st.progress.sources[V3.address].behind > 0 && r.sources[V3.id].tokens > 80, JSON.stringify(r.progress))
  // The first catch-up is the same: the quiet ones do not wait for the busy one.
  const d2 = stateDir('flood-first', oldFile()), dense = Array.from({ length: 6_000 }, (_, i) => pool(V3, HEAD - BACK + i * 2_000, addr(100_000 + i)))
  for (let h = 0; h < 4; h++) await run(d2, chainOf({ head: HEAD, logs: dense }), texts(new Set()), { budget: { calls: 200, reads: 300, old: 30 } })
  const s2 = readPoolState(d2).progress.sources
  check('in the first catch-up the quiet contracts reach the head long before the busy one', quiet.every((s) => s2[s.address].behind === 0) && s2[V3.address].behind > BACK / 2, JSON.stringify(Object.values(s2).map((x) => [x.id, x.behind])))
}

console.log('a slow node: a run still passes what it asked for')
{
  let clock = Date.parse('2026-12-28T12:00:00Z')
  const node = chainOf({ head: HEAD, logs: [pool(LAST, HEAD - BACK + 10, addr(9_200))], onCall: () => { clock += 20_000 } })
  const d = stateDir('slow', oldFile())
  const r = await run(d, node, texts(new Set([addr(9_200)])), { now: () => clock, deadlineMs: 240_000 })
  const st = readPoolState(d)
  check('the asking stops in time to read what it named: the new pools move on', r.deadline === true && st.fresh?.[LAST.address]?.to > HEAD - BACK && Boolean(st.tokens[addr(9_200)]), JSON.stringify({ f: st.fresh, dl: r.deadline }))
  check('...and the old ones too, in the time kept for them', SRC.some((s) => (st.cursors[s.address] ?? 0) > (oldFile().cursors[s.address] ?? 0) && s !== V4), JSON.stringify(st.cursors))
}

console.log('a look-alike met first in a newer pool takes the block and the time of the older one')
{
  const COPY = addr(9_300), WAITS = addr(9_301)
  const logs = [pool(V4, HEAD - 5, COPY), pool(LAST, 2_000_000, COPY), pool(V4, HEAD - 4, WAITS), pool(SRC[2], 3_000_000, WAITS)]
  const d = stateDir('older', oldFile())
  await run(d, chainOf({ head: HEAD, logs }), texts(new Set([COPY]), new Set([WAITS])), { budget: { calls: 3, reads: 30, old: 0 } })
  const s1 = readPoolState(d)
  check('found in its new pool first, with that pool\'s time', s1.tokens[COPY]?.pool_block === HEAD - 5 && s1.tokens[COPY].first_seen_at === timeOfBlock(HEAD - 5) && s1.retry[WAITS]?.block === HEAD - 4, JSON.stringify({ t: s1.tokens[COPY], q: s1.retry }))
  let r = null
  for (let i = 0; i < 20 && !(r && r.done); i++) r = await run(d, chainOf({ head: HEAD, logs }), texts(new Set([COPY]), new Set([WAITS])), { budget: { calls: 100, reads: 100 } })
  const s2 = readPoolState(d)
  check('...then the older pool on another contract gives its block, its time and its name', s2.tokens[COPY].pool_block === 2_000_000 && s2.tokens[COPY].first_seen_at === timeOfBlock(2_000_000) && s2.tokens[COPY].sources.join() === `pools:${LAST.id}`, JSON.stringify(s2.tokens[COPY]))
  check('...and a token that waits in the retry queue keeps its oldest pool too', s2.retry[WAITS]?.block === 3_000_000 && s2.retry[WAITS].source === SRC[2].id, JSON.stringify(s2.retry[WAITS]))
}

console.log('a time that is known is never lost, and a token given up on is still named')
{
  const COPY = addr(9_400), known = timeOfBlock(HEAD - 5)
  const kept = (more = {}) => ({ symbol: 'NVDA', name: 'NVDA', text_from: 'chain', block_number: 7, pool_block: HEAD - 5, first_seen_at: known, last_seen_at: 'x', sources: [`pools:${V4.id}`], ...more })
  const d = stateDir('known-time', { ...oldFile(), tokens: { [COPY]: kept() } })
  const node = chainOf({ head: HEAD, logs: [pool(LAST, 2_000_000, COPY)] })
  let noTimes = true
  const flaky = { fetchImpl: async (u, init) => (noTimes && JSON.parse(init.body).method === 'eth_getBlockByNumber' ? { ok: false, status: 503, text: async () => '' } : node.fetchImpl(u, init)) }
  for (let i = 0; i < 20 && readPoolState(d).tokens[COPY].pool_block !== 2_000_000; i++) await run(d, flaky, texts(new Set([COPY])), { budget: { calls: 100, reads: 100 } })
  const t1 = readPoolState(d).tokens[COPY]
  check('the older pool is known, its time is not: the time that was known stays', t1.pool_block === 2_000_000 && t1.first_seen_at === known && t1.time_due === true, JSON.stringify(t1))
  noTimes = false
  const r = await run(d, flaky, texts(new Set([COPY])))
  const t2 = readPoolState(d).tokens[COPY]
  check('...and the next run asks again and has it', t2.first_seen_at === timeOfBlock(2_000_000) && !('time_due' in t2) && r.timed === 1, JSON.stringify(t2))

  const LOST = addr(9_401), copies = new Set([LOST]), unread = new Set([LOST])
  const d2 = stateDir('given-up', { ...oldFile(), retry: { [LOST]: { block: 3_000_000, source: LAST.id, tries: 23, since: '2026-12-27T00:00:00Z' } } })
  const r2 = await run(d2, chainOf({ head: HEAD, logs: [pool(V4, HEAD - 9, addr(9_402))] }), texts(copies, unread), { budget: { calls: 100, reads: 100 } })
  const s2 = readPoolState(d2)
  check('a token given up on keeps its address, contract and block in the file', r2.given_up === 1 && !s2.retry[LOST] && s2.given_up?.[LOST]?.block === 3_000_000 && s2.given_up[LOST].source === LAST.id, JSON.stringify(s2.given_up))
  await run(d2, chainOf({ head: HEAD + 100, logs: [pool(V4, HEAD + 50, LOST)] }), texts(copies), { budget: { calls: 100, reads: 100 } })
  const s3 = readPoolState(d2)
  check('...a newer pool names it and it is read: kept as first seen in its older pool, and no longer given up', s3.tokens[LOST]?.pool_block === 3_000_000 && s3.tokens[LOST].sources.join() === `pools:${LAST.id}` && !s3.given_up[LOST], JSON.stringify([s3.tokens[LOST], s3.given_up]))
}

{
  // Given up on, then kept or listed by another way: no longer named.
  const KEPT = addr(9_410), LISTED = REG[0].address.toLowerCase(), STILL = addr(9_411), g = { block: 3, source: V4.id, at: 'x' }
  const d = stateDir('given-up-known', { ...oldFile(), tokens: { [KEPT]: { symbol: 'NVDA', name: 'NVDA', text_from: 'chain', block_number: 7, pool_block: 2, first_seen_at: timeOfBlock(2), last_seen_at: 'x', sources: [`pools:${V4.id}`] } }, given_up: { [KEPT]: g, [LISTED]: g, [STILL]: g } })
  await run(d, chainOf({ head: HEAD, logs: [] }), texts(new Set()), { budget: { calls: 20, reads: 100 } })
  check('a token given up on that is kept or listed by now is no longer named; another still is', Object.keys(readPoolState(d).given_up).join() === STILL, JSON.stringify(readPoolState(d).given_up))
}

console.log('sweptRange: from which block to which one a contract was read without a gap')
{
  const is = (st, chain, address, want, label) => { const r = sweptRange(st, chain, address); check(label, JSON.stringify(r) === JSON.stringify(want), JSON.stringify(r)) }
  const A = V3.address
  is({ cursors: {} }, 'robinhood', A, null, 'never read: nothing')
  is({ cursors: { [A]: 0 } }, 'robinhood', A, null, 'a cursor at the first block: nothing was read')
  is({ cursors: { [A]: 501 } }, 'robinhood', A, { from: 0, to: 500 }, 'one cursor: from the first block to the block before it')
  is({ cursors: { [A]: 501 }, fresh: { [A]: { from: 900, to: 1_000 } } }, 'robinhood', A, { from: 900, to: 999 }, 'two ranges: the one nearest the head, not the gap before it')
  is({ cursors: {}, fresh: { [A]: { from: 900, to: 1_000 } } }, 'robinhood', A, { from: 900, to: 999 }, 'only new pools read so far')
  is({ cursors: { [A]: 950 }, fresh: { [A]: { from: 900, to: 1_000 } } }, 'robinhood', A, { from: 0, to: 999 }, 'two that touch are one')
  is({ cursors: { [A]: 501 } }, 'base', A, { from: null, to: 500 }, 'on Base an older file does not say where it began')
  is({ cursors: { [A]: 501 }, starts: { [A]: 100 } }, 'base', A, { from: 100, to: 500 }, '...and a file of this release does')
  const st = { cursors: {}, tokens: {}, retry: {} }, at = { chain: 'base', address: A, head: 1_000_000 }
  const from = workOf(st, at, 'fresh').next
  passed(st, at, 'fresh', from, from + 10)
  passed(st, at, 'fresh', from + 10, from + 20)
  is(st, 'base', A, { from: 1_000_000 - START_LOOKBACK.base, to: from + 19 }, '...the block its first run began at, kept as it goes on')
}

console.log('how far behind, in words; an alert only when new pools fall behind for hours')
{
  const T0 = Date.parse('2026-12-28T00:00:00Z'), iso = (h) => new Date(T0 + h * 3600_000).toISOString()
  const one = [SRC[2]], A = one[0].address
  const st = { cursors: {}, tokens: {}, retry: {}, fresh: { [A]: { from: HEAD - BACK, to: HEAD - 3 * DAY } } }
  const health = (listAt = null) => poolSweepHealth({ chain: 'robinhood', name: 'Robinhood Chain', state: st, listAt })
  const note = (h, to, head = HEAD) => { st.fresh[A].to = to; st.swept_at = iso(h); return noteProgress(st, { chain: 'robinhood', sources: one, head, at: iso(h) }) }
  const w = progressWords('robinhood', note(0, HEAD - 3 * DAY))
  check('the words name the contract, its new pools and its old ones', w.length === 1 && w[0] === `${one[0].id}: new pools are read up to about 3 days behind the head; old pools, about 30 days of the chain still to read`, w[0])
  check('catching up is no alert, and says how far it is', health().bad === false && /about 3 days behind the head/.test(health().text))
  for (let h = 1; h <= 9; h++) note(h, HEAD - 3 * DAY + h * 1000)
  check('...nor hours later, while it comes nearer', health().bad === false)
  for (let h = 10; h <= 15; h++) note(h, HEAD - 2 * DAY, HEAD + (h - 9) * DAY)
  check('...nor when it has come no nearer for less than the limit', health().bad === false, health().text)
  note(16, HEAD - 2 * DAY, HEAD + 7 * DAY)
  check('hourly runs brought it no nearer for longer than the limit: an alert that names the contract and what it means', health().bad === true && health().text.includes(`falling behind on new pools of ${one[0].id} (for 7 h)`) && /not found from the chain/.test(health().text), health().text)
  note(17, HEAD + 1)
  check('at the head: green, though old pools are left', health().bad === false && health().words[0].startsWith(`${one[0].id}: new pools are read up to the head; old pools, about`), health().words[0])
  // Down for a day, or a day on the release before (which leaves `progress` as it was): the hours without a run count for nothing.
  check('a host that was down for hours: no alert at the first check, before a run', health(T0 + 17 * 3600_000).bad === false)
  note(41, HEAD - DAY, HEAD)
  check('...nor after the first run, which is behind and has to catch up', health(T0 + 41 * 3600_000).bad === false, health().text)
  for (let h = 42; h <= 48; h++) note(h, HEAD - DAY, HEAD + (h - 41) * 36_000)
  check('...but when the runs after it come no nearer: an alert', health().bad === true)
  note(49, HEAD + 1)
  check('runs that cannot start (no head from the node) come no nearer either', [50, 51, 52, 53, 54, 55].every((h) => noteNoRun(st, iso(h))) && health().bad === false && noteNoRun(st, iso(56)) && health().bad === true, health().text)
  note(57, HEAD + 1)
  check('...one of them after a long gap is no alert', noteNoRun(st, iso(80)) && health().bad === false && !noteNoRun({ cursors: {} }, iso(80)))
  note(81, HEAD + 1)
  check('the list is built, hour after hour, with no sweep before it: an alert once the limit has passed', health(T0 + 87 * 3600_000).bad === false && health(T0 + 88 * 3600_000).bad === true && /has not run/.test(health(T0 + 88 * 3600_000).text), health(T0 + 88 * 3600_000).text)
  st.swept_at = iso(88)
  check('...the release before this one swept: no alert, before or after this one runs', health(T0 + 88 * 3600_000).bad === false)
  st.cursors[A] = HEAD - BACK
  check('nothing left: said so', progressWords('robinhood', note(89, HEAD + 1))[0] === `${one[0].id}: new pools are read up to the head; no old pools left to read`)
  st.progress.sources[A].closer_at = 'yesterday'
  check('a time that cannot be read is behind, never fine', health().bad === true)
  check('a file of the release before, or none: no check', poolSweepHealth({ chain: 'robinhood', name: 'x', state: { cursors: {}, tokens: {}, retry: {} } }) === null)

  // stp-health reads the file itself.
  const root = path.join(tmp, 'health'), dir = path.join(root, 'stock-peg')
  const roots = { base: path.join(tmp, 'health-base'), robinhood: root }
  check('stp-health: no file yet, no check', poolSweepChecks({ roots, env: {} }).checks.length === 0)
  fs.mkdirSync(dir, { recursive: true })
  const r = await run(dir, chainOf({ head: HEAD, logs: HISTORY }), texts(new Set()), { budget: small })
  check("the run's own summary says it for every contract", r.progress.length === SRC.length && SRC.every((s) => r.progress.some((l) => l.startsWith(s.id + ': new pools '))), JSON.stringify(r.progress))
  const h = poolSweepChecks({ roots, env: {} })
  check('...after a run: green, with the line for the journal and the daily message', h.checks.length === 2 && h.checks[0].key === 'pool-sweep:robinhood' && h.checks[0].bad === false && h.lines.length === 1 && h.lines[0].startsWith('Pool sweep, Robinhood Chain: uniswap-v4: new pools') && /old pools, about \d+ days of the chain still to read/.test(h.lines[0]), JSON.stringify(h))
  const built = (ms, env = {}) => fs.writeFileSync(path.join(dir, DEFERRED_FILE), JSON.stringify(deferredRecord('robinhood', new Date(Date.now() + ms).toISOString(), [], env)))
  built(3600_000)
  check('...a list built an hour later: green', poolSweepChecks({ roots, env: {} }).checks[0].bad === false)
  built(FRESH_STALE_MS + 60_000)
  check('...a list built hours after the last sweep: red', poolSweepChecks({ roots, env: {} }).checks[0].bad === true)
  // Switched off for a day, then on: the last list was built with the sweep off, so the first sweep comes before any alert.
  built(24 * 3600_000, { POS_POOL_SWEEP: '0' })
  check('...switched off for a day, then on: no alert before the first sweep', poolSweepChecks({ roots, env: {} }).checks[0].bad === false)
  fs.writeFileSync(path.join(dir, DEFERRED_FILE), JSON.stringify({ generated_at: new Date(Date.now() + 24 * 3600_000).toISOString(), chain: 'robinhood', addresses: [] }))
  check('...nor after a list of the release before, which does not say', poolSweepChecks({ roots, env: {} }).checks[0].bad === false)
  check('...the list\'s entry point writes that record', /writeAtomically\(path\.join\(root, 'stock-peg', DEFERRED_FILE\), deferredRecord\(chain, list\.generated_at, deferredAddresses\)\)/.test(fs.readFileSync(new URL('./impostor-list.mjs', import.meta.url), 'utf8')))
  check('...where the sweep is off: no check', poolSweepChecks({ roots, env: { POS_POOL_SWEEP: '0' } }).checks.length === 0)
  fs.writeFileSync(path.join(dir, POOL_FILE), '{"cursors":{"0x')
  const torn = poolSweepChecks({ roots, env: {} })
  check('...a torn file: red, and it says so', torn.checks[0].bad === true && /cannot be read/.test(torn.checks[0].text) && torn.lines.length === 0)
  check('it is told at once, not in the daily message', digestKind('pool-sweep:robinhood') === null && typeof evaluate === 'function')
  const entry = fs.readFileSync(new URL('./health-check.mjs', import.meta.url), 'utf8')
  check('stp-health runs it, and puts its lines in the journal and the daily message', /const sweep = poolSweepChecks\(\{ roots \}\)\n {2}checks\.push\(\.\.\.sweep\.checks\)\n {2}for \(const l of sweep\.lines\) console\.log/.test(entry) && /limitDigestLines\(limits\.state, now\), \.\.\.sweep\.lines\]/.test(entry))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
