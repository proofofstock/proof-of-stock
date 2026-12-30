// scripts/stocks/pool-sweep-fuzz.test.mjs: the pool sweep's guarantee, on made-up chains with a fixed seed: no look-alike
// is ever lost, and the state file never says that a block was read which was not. Each case is a chain with pools at random
// blocks and an old or an empty state file, swept by runs that go wrong at random: killed at any node call, errors, 429s,
// texts that do not answer, answers cut by the number of logs, a node that refuses several contracts or limits
// addresses x blocks, tokens that burn their gas, a head that goes back. After every run the file is held against what the node really answered; at the
// end calm runs must read everything, with every look-alike's first block and time. (The shape is an outside review's, 28.12.)
//
// Run: node scripts/stocks/pool-sweep-fuzz.test.mjs [cases] [first seed]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TOPIC, CONFIRMATIONS, POOL_FILE, runPoolSweep, readPoolState, poolSources, tokensOfLog } from './pool-sweep.mjs'
import { sweptRange, freshLookback, START_LOOKBACK } from './pool-ranges.mjs'

const CASES = Number(process.argv[2] || 40), FIRST = Number(process.argv[3] || 1)
const REG = [{ issuer: 'robinhood', address: '0x' + 'd0'.repeat(20), symbol: 'NVDA', name: 'NVIDIA • Robinhood Token' }]
const WETH = '0x' + '0b'.repeat(20), KEYED = 'https://lb.drpc.org/not-a-real-key'
const word = (a) => '0x' + '0'.repeat(24) + a.slice(2), addr = (n) => '0x' + (0x10000000 + n).toString(16).padStart(40, '0')
const abi = (s) => '0x' + '20'.padStart(64, '0') + s.length.toString(16).padStart(64, '0') + Buffer.from(s).toString('hex').padEnd(64, '0')
const timeOf = (b) => new Date((1_700_000_000 + b) * 1000).toISOString()
const rng = (s) => () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pool-fuzz-'))
// Tokens whose own call fails while the others are answered (text-batch.mjs): some always, some only when it has a gas limit.
const breaks = (a, whole) => { const k = parseInt(a.slice(-6), 16) % 10; if (whole) seen.whole++; return k === 3 || (k === 7 && !whole) }
const seen = { whole: 0, runs: 0, kills: 0, refused: 0, back: 0, limited: 0 }, bad = {}
const say = (kind, seed, detail) => { (bad[kind] ??= []).push(`seed ${seed}: ${JSON.stringify(detail)}`) }

async function oneCase (seed) {
  const R = rng(seed), int = (a, b) => a + Math.floor(R() * (b - a + 1)), pick = (xs) => xs[int(0, xs.length - 1)]
  const chain = R() < 0.75 ? 'robinhood' : 'base', SRC = poolSources(chain), BACK = freshLookback(chain)
  // How the node takes several contracts: as it is asked, never, or up to addresses x blocks (known, or to be learned).
  const several = pick(['any', 'any', 'never', 'area', 'area-unknown'])
  const env = chain === 'base' ? { STP_RPC_BASE: 'https://node.example' } : several === 'area' ? { STP_RPC_ROBINHOOD: KEYED } : several === 'area-unknown' ? { STP_RPC_ROBINHOOD: 'https://node.example' } : {}
  let head = Math.floor(BACK * (chain === 'base' ? 1.2 : 0.5 + R() * 1.6)), top = head, n = 0
  const copies = new Set(), logs = [], answered = new Map(SRC.map((s) => [s.address, []]))
  const put = (s, block, a) => { const t = pick(s.topics[0]), pair = R() < 0.5 ? [word(a), word(WETH)] : [word(WETH), word(a)]; logs.push({ address: s.address, block, topics: t === TOPIC.v4Initialize ? [t, '0x' + 'ab'.repeat(32), ...pair] : [t, ...pair] }) }
  const token = () => { if (n && R() < 0.3) return addr(int(0, n - 1)); const a = addr(n++); if (R() < 0.4) copies.add(a); return a }
  const pools = (from, to, k) => { for (let i = 0; i < k; i++) put(pick(SRC), R() < 0.2 ? pick([from, to, Math.max(from, Math.min(to, head - BACK)), Math.max(from, Math.min(to, head - BACK - 1))]) : int(from, to), token()) }
  pools(0, head, int(5, 200))
  for (let i = 0, s = pick(SRC), b = int(0, head), k = int(0, 60); i < k; i++) put(s, b + int(0, 3), token())
  const dir = path.join(tmp, String(seed)), began = new Map()
  fs.mkdirSync(dir)
  if (R() < 0.7) { // a file of the release before: cursors, and every look-alike up to them
    const cursors = {}, tokens = {}
    for (const s of SRC) if (R() < 0.7) { began.set(s.address, chain === 'base' ? head - START_LOOKBACK.base : 0); cursors[s.address] = R() < 0.4 ? head - int(-1, 3_000) : int(began.get(s.address), head); answered.get(s.address).push([0, cursors[s.address] - 1]) }
    for (const l of logs) if (l.block < (cursors[l.address] ?? 0)) for (const a of tokensOfLog(l)) if (copies.has(a) && !(tokens[a]?.pool_block <= l.block)) tokens[a] = { symbol: 'NVDA', name: 'NVDA', text_from: 'chain', block_number: 1, pool_block: l.block, first_seen_at: timeOf(l.block), last_seen_at: 'x', sources: ['pools:x'] }
    fs.writeFileSync(path.join(dir, POOL_FILE), JSON.stringify({ cursors, tokens, retry: {} }))
  }
  const covered = (address, from, to) => { let at = from; for (const [a, b] of answered.get(address).filter(([a, b]) => b >= from && a <= to).sort((x, y) => x[0] - y[0])) { if (a > at) return false; at = Math.max(at, b + 1) } return at > to }
  const hold = (run) => {
    const st = readPoolState(dir)
    if (!st) return
    for (const s of SRC) {
      const c = st.cursors[s.address], f = st.fresh?.[s.address], w = sweptRange(st, chain, s.address), said = []
      if (c > 0) said.push([st.starts?.[s.address] ?? began.get(s.address) ?? 0, c - 1])
      if (f) said.push([f.from, f.to - 1])
      if (w) said.push([w.from ?? w.to, w.to])
      for (const [a, b] of said) {
        if (b >= a && !covered(s.address, a, b)) say('unread', seed, [run, s.id, a, b])
        for (const l of logs) if (l.address === s.address && l.block >= a && l.block <= b) for (const t of tokensOfLog(l)) if (copies.has(t) && !st.tokens[t] && !st.retry[t] && !st.given_up?.[t]) say('lost', seed, [run, s.id, l.block])
      }
    }
  }
  let clock = 1.8e12
  const sweep = async (calm, budget) => {
    const p = (xs) => (calm ? 0 : pick(xs)), pErr = p([0, 0.02, 0.1, 0.4]), p429 = p([0, 0, 0.1, 0.5]), pText = p([0, 0.05, 0.3, 1]), lat = p([0, 0, 500, 8_000])
    const down = !calm && R() < 0.2 ? pick(SRC).address : null, most = R() < 0.3 ? int(3, 30) : Infinity, dieAt = !calm && R() < 0.4 ? int(2, 60) : Infinity
    const mute = new Set(calm ? [] : Array.from({ length: n }, (_, i) => addr(i)).filter(() => R() < 0.05)), at = head
    let events = 0, die = null, sent = 0
    const dead = new Promise((resolve) => { die = resolve })
    const step = () => { clock += lat; if (++events < dieAt) return null; die('killed'); return new Promise(() => {}) }
    const answer = (body) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, ...body }) }), error = (message) => answer({ error: { code: -32000, message } })
    const fetchImpl = async (_u, init) => {
      await step()
      if (++sent > (budget.requests ?? Infinity)) say('over the cap', seed, [sent, budget.requests])
      if (_u === 'text') return null
      const { method, params } = JSON.parse(init.body)
      if (R() < pErr) { if (R() < 0.5) throw new Error('fetch failed'); return error('internal error') }
      if (R() < p429) return { ok: false, status: 429, json: async () => ({}) }
      if (method === 'eth_blockNumber') return answer({ result: '0x' + (at + CONFIRMATIONS).toString(16) })
      if (method === 'eth_getBlockByNumber') return answer({ result: { timestamp: '0x' + (1_700_000_000 + parseInt(params[0], 16)).toString(16) } })
      const q = params[0], from = parseInt(q.fromBlock, 16), to = parseInt(q.toBlock, 16), of = [q.address].flat(), need = of.length * (to - from + 1)
      if (of.includes(down)) return error('internal error')
      if (several === 'never' && of.length > 1) { seen.refused++; return error(R() < 0.5 ? 'invalid address list' : 'too many addresses') }
      if (several.startsWith('area') && need > 200_000) { seen.limited++; return { ok: false, status: 500, text: async () => JSON.stringify({ error: { code: 22, message: `eth_getLogs on ${chain} is limited to 200000 addresses x blocks and this request needs ${need}, narrow the fromBlock/toBlock range or filter on fewer addresses` } }) } }
      const hit = logs.filter((l) => of.includes(l.address) && l.block >= from && l.block <= to && q.topics[0].includes(l.topics[0]))
      if (hit.length > most && to > from) return error(`logs matched by query exceeds limit of ${most}`)
      for (const a of of) answered.get(a).push([from, to])
      return answer({ result: hit.map((l) => ({ address: R() < 0.5 ? l.address : '0x' + l.address.slice(2).toUpperCase(), topics: l.topics, blockNumber: '0x' + l.block.toString(16) })) })
    }
    // A text read is a request like any other: the run's cap on them may refuse it, and then nothing is read.
    const readEvidence = async ({ addresses, fetchImpl: ask, whole = false }) => { try { await ask('text') } catch (_) { return new Map() } if (R() < pText) throw new Error('text down'); return new Map(addresses.filter((a) => !mute.has(a)).map((a) => [a, breaks(a, whole) ? { block_number: 7, unread: true, symbol_return: null, name_return: null } : { block_number: 7, symbol_return: abi(copies.has(a) ? 'NVDA' : 'PEPE'), name_return: abi(copies.has(a) ? 'NVDA' : 'Pepe') }])) }
    const dated = Object.entries(readPoolState(dir)?.tokens ?? {}).filter(([, t]) => t.first_seen_at)
    const r = await Promise.race([runPoolSweep({ chain, dir, registry: REG, fetchImpl, env, now: () => clock, sleep: async (ms) => { clock += ms; await step() }, readEvidence, budget, deadlineMs: calm ? null : pick([240_000, 20_000, null]) }), dead])
    seen.runs++
    if (r === 'killed') seen.kills++
    const after = readPoolState(dir)
    for (const [a] of dated) if (!after.tokens[a]?.first_seen_at) say('time gone', seed, a)
    return r
  }
  for (let k = 0, runs = int(2, 10); k < runs; k++) {
    await sweep(false, { calls: int(1, 60), reads: int(1, 60), old: int(1, 30), requests: pick([undefined, undefined, int(2, 30), int(30, 120)]) })
    hold(k)
    if (R() < 0.15) { head -= int(1, 2_000); seen.back++ } else head += R() < 0.1 ? int(1, BACK) : int(0, 60_000)
    if (head > top) { pools(top + 1, head, int(0, 25)); top = head }
  }
  let r = null
  for (let k = 0; k < 200 && !(r && r.done && !r.retry_queue); k++) { r = await sweep(true, { calls: 300, reads: 400, old: 100 }); hold(`calm ${k}`) }
  await sweep(true, { calls: 300, reads: 400, old: 100 })
  const st = readPoolState(dir), first = new Map()
  if (!r.done) say('never done', seed, r.progress)
  for (const l of logs) if (l.block <= head && l.block >= (st.starts?.[l.address] ?? began.get(l.address) ?? 0)) for (const a of tokensOfLog(l)) if (copies.has(a) && !(first.get(a) <= l.block)) first.set(a, l.block)
  for (const [a, b] of first) {
    const t = st.tokens[a]
    if (!t) { if (!st.given_up?.[a]) say('lost', seed, ['end', a, b]) } else if (chain === 'base' ? t.pool_block > b : t.pool_block !== b) say('block', seed, [a, t.pool_block, b])
    else if (t.first_seen_at !== timeOf(t.pool_block)) say('time', seed, [a, t.first_seen_at])
  }
  for (const a of Object.keys(st.tokens)) if (!copies.has(a)) say('no look-alike', seed, a)
  fs.rmSync(dir, { recursive: true })
}

for (let seed = FIRST; seed < FIRST + CASES; seed++) await oneCase(seed)
fs.rmSync(tmp, { recursive: true, force: true })

let pass = 0, fail = 0
const check = (label, ok, detail) => { if (ok) pass++; else { fail++; console.log(`  FAIL ${label}${detail ? ': ' + detail : ''}`) } }
const none = (label, kind) => check(label, !bad[kind], bad[kind] && `${bad[kind].length} times, ${bad[kind].slice(0, 3).join(' | ')}`.slice(0, 600))
none('no look-alike is lost: it is kept, waits in the queue, or is named as given up', 'lost')
none('the file never says that a block was read which the node did not answer for', 'unread')
none('calm runs read everything in the end', 'never done')
none('every look-alike has the block of its first pool', 'block')
none('...and that block\'s time', 'time')
none('a time that is known is never taken away', 'time gone')
none('no run sends more requests than its cap', 'over the cap')
none('nothing else is kept', 'no look-alike')
if (CASES >= 40) check('the cases met what they are for: kills, refused lists, the limit, a head that went back', seen.kills > 10 && seen.refused > 10 && seen.limited > 0 && seen.back > 5 && seen.whole > 100, JSON.stringify(seen))
console.log(`\n${pass} passed, ${fail} failed (${CASES} cases, ${seen.runs} runs, ${seen.kills} killed)`)
process.exit(fail ? 1 : 0)
