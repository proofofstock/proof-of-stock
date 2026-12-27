// apps/b20-reader.test.mjs: the reads of the B20 transfer rules against a fake pair of nodes (docs/b20-transfers-tz.md
// §1, §5, §7, and the two stress reviews after it). Both RPCs are read at one common `safe` block and compared: a token
// they disagree on, or a cycle one of them did not answer, is `unknown` and moves nothing. Heads must be plausible; a
// lock-out resets loudly. A failed cycle keeps what is still current; a failed chunk is tried again; a cycle has a
// deadline. The baseline is per scope, so a failed binding read never mixes with a new answer. Changes go to a durable
// outbox with sequence ids; a restart loses nothing. The journal carries fixed codes, never a provider's text.
//
// No outside call is made: every request goes to apps/simulate/fake-b20.mjs.
//
// Run: node apps/b20-reader.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createB20Reader, rpcPairOf, rpcSetOf, thirdRpcOf, thirdRefused, THIRD_RPC, walletPolicy, rolesAt, VENUE_ROUTERS, decodeAggregate3Strict, eventId, LOCKOUT_CYCLES, CYCLE_DEADLINE_MS, createRateLimits, createPacer, isRateLimited, CYCLE_PACE_MS, CYCLE_PACE_BURST, RATE_LIMIT_COOL_MS } from './b20-reader.mjs'
import { createB20Chain, b20Node } from './simulate/fake-b20.mjs'
import { transfersOf, ORDINARY_WALLET } from '../evm/core/stocks/b20.mjs'
import { ORACLE_FEEDS, SEQUENCER_FEED, sequencerOf } from '../evm/core/stocks/chainlink.mjs'
import { encodeAggregate3Result } from '../scripts/stocks/onchain-pools.mjs'
import { KYBER_ROUTER } from '../packages/proofofstock-guard/examples/agent-buy.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
  stopAtExpect(l) // under a mutation lock, the required line ends the run (scripts/lib/stop-at-expect.mjs)
}

// Synthetic tokens, pools and ids.
const tok = (n) => '0xb2000000000000000000' + String(n).repeat(20).slice(0, 20)
const T1 = tok(1), T2 = tok(2), T3 = tok(3), T4 = tok(4), T5 = tok(5)
const POOL = '0x' + '9c'.repeat(20)
const A = 'http://rpc-a.test', B = 'http://rpc-b.test'
// The pair alone, as every section before the third RPC's own was written; that section sets C.
const env = { STP_LOGS_RPC_BASE: A, STP_VERIFY_RPC_BASE: B, STP_B20_THIRD_RPC_BASE: 'off' }
const C = 'https://rpc-c.test/'
const env3 = { ...env, STP_B20_THIRD_RPC_BASE: C }
const ECHO = 'ab'.repeat(20) // what the fake's error messages carry, as a provider echoing an address would
let clock = Date.parse('2026-12-01T15:00:00Z')
const now = () => clock
let monoT = 0
const mono = () => monoT
const zero = { sender: '0', receiver: '0', executor: '0' }
const venues = [KYBER_ROUTER, ...VENUE_ROUTERS.aerodromeRouters, POOL, '0x498581ff718922c3f8e6a244956af099b2652b2b']
const tokensOf = () => ({
  [T1]: { policies: zero, paused: false },
  [T2]: { policies: { ...zero, receiver: '9' }, paused: false },
  [T3]: { policies: { ...zero, executor: '4' }, paused: false },
  [T4]: { policies: { ...zero, receiver: '9' }, paused: false },
  [T5]: { policies: { ...zero, receiver: '77' }, paused: false },
})
const kindsOf = () => ({ 9: { type: 'allow', members: venues }, 4: { type: 'block', members: [KYBER_ROUTER] }, 'unknown:77': true })
// Each reader its own 429 memory (a 429 in one test never rests a node in the next) and, unless a test asks, no pace.
function setup ({ dir = null, records = null, env: envOf = env, limits = createRateLimits(), paceMs = 0, paceBurst = 1 } = {}) {
  const chain = createB20Chain({ tokens: tokensOf(), kinds: kindsOf() })
  const node = b20Node(chain, { now })
  const logs = []
  const reader = createB20Reader({ fetchImpl: node.fetchImpl, env: envOf, now, mono, log: (m) => logs.push(m), dir, limits, paceMs, paceBurst })
  const recs = records || [T1, T2, T3, T4, T5].map((address, i) => ({ address, symbol: 'S' + (i + 1) + 'c', paused: [] }))
  const cycle = async (step = 150) => { node.head += step; clock += step * 2000; monoT += step * 2000; await reader.refresh(recs, { poolsOf: () => [POOL] }) }
  return { chain, node, reader, logs, records: recs, cycle, events: () => reader.events(0, 10_000).events }
}
// The oracles' multicall names the sequencer feed in its calldata; no token read does.
const isOracleCall = (b) => JSON.stringify(b.params || []).toLowerCase().includes(SEQUENCER_FEED.proxy.slice(2))
const block = (r, t, listPaused = []) => transfersOf(r.get(t), { now: clock, listPaused, mono: monoT })

console.log('the RPC pair, and the strict decoder')
{
  check('the factory mirror\'s pair: its log source, then its second RPC', JSON.stringify(rpcPairOf(env)) === JSON.stringify([A, B]))
  const good = encodeAggregate3Result([{ success: true, data: '0x' + '00'.repeat(32) }, { success: true, data: '0x' + '00'.repeat(64) }])
  const throws = (h, n) => { try { decodeAggregate3Strict(h, n); return false } catch (_) { return true } }
  check('a well-formed answer decodes; a short one, a bad count or bad hex is refused', decodeAggregate3Strict(good, 2).length === 2 && throws(good.slice(0, -64), 2) && throws(good, 3) && throws('0xzz', 0))
  const zeroWord = '0x' + '00'.repeat(32)
  const three = encodeAggregate3Result([{ success: true, data: zeroWord }, { success: true, data: zeroWord }, { success: true, data: zeroWord }]).slice(2)
  const w = (n) => n.toString(16).padStart(64, '0')
  const o = [0, 1, 2].map((k) => BigInt('0x' + three.slice((2 + k) * 64, (3 + k) * 64)))
  const forged = '0x' + w(0x20) + w(4) + [o[0] + 32n, o[1] + 32n, o[2] + 32n, o[2] + 32n].map(w).join('') + three.slice(5 * 64)
  check('a tuple offset pointing back at another tuple: refused', throws(forged, 4))
}

console.log('one cycle, both RPCs at one safe block')
{
  const s = setup()
  await s.cycle()
  const calls = s.node.requests
  check('each RPC is asked its safe head', ['safe'].every((t) => calls.filter((q) => q.method === 'eth_getBlockByNumber' && q.params[0] === t).length === 2))
  check('every eth_call is aggregate3 at the common block hash, canonical only, on both RPCs', calls.filter((q) => q.method === 'eth_call').every((q) => q.params[1].blockHash && q.params[1].requireCanonical === true) && [A, B].every((u) => calls.some((q) => q.url === u && q.method === 'eth_call')))
  const ex = s.chain.calls.filter((c) => c.kind === 'policyExists'), au = s.chain.calls.filter((c) => c.kind === 'isAuthorized')
  check('policyExists before isAuthorized, once per id per RPC; an unknown id never asked isAuthorized', ex.filter((c) => c.id === '9').length === 2 && Math.max(...ex.map((c) => c.batch)) < Math.max(...au.map((c) => c.batch)) && !au.some((c) => c.id === '77'))
  check('agreed: open, restricted and policy_missing as the chain says, from two sources', block(s.reader, T1).state === 'open' && s.reader.get(T1).sources === 2 && block(s.reader, T2).reason === 'ordinary_wallet_refused' && block(s.reader, T3).reason === 'venue_refused' && block(s.reader, T5).reason === 'policy_missing')
  check('stamped with the block\'s own time', s.reader.get(T1).read_at === Math.floor(clock / 1000) * 1000)
  check('a first cycle has no baseline to compare with: no event', s.events().length === 0 && s.reader.counters.last_ok_at)
}

console.log('one node must not decide')
{
  // The same height on both, different hashes: two chains.
  const f = setup()
  f.node.forks.set(A, 'f0')
  await f.cycle()
  check('two RPCs giving one height two hashes: every token unknown, rpc_disagree, never open', [T1, T2].every((t) => block(f.reader, t).state === 'unknown' && block(f.reader, t).reason === 'rpc_disagree') && f.events().length === 0)
  // The same block, and one RPC says paused where the other says not: that token is unknown.
  const g = setup()
  await g.cycle()
  const other = createB20Chain({ tokens: { ...tokensOf(), [T1]: { policies: zero, paused: true } }, kinds: kindsOf() })
  g.node.chains.set(B, other)
  await g.cycle()
  check('one RPC answers paused, the other not, at the same hash: that token rpc_disagree; the rest agree', block(g.reader, T1).reason === 'rpc_disagree' && block(g.reader, T2).reason === 'ordinary_wallet_refused')
  check('...and no event, and the baseline does not move', g.events().length === 0 && g.reader.lastGood(T1).paused === false)
  g.node.chains.delete(B)
  // A head numbered past 2^53 on one RPC: refused, and the honest heads go on next cycle.
  const h = setup()
  await h.cycle()
  h.node.heads.set(A, 2 ** 53)
  await h.cycle()
  check('a head numbered 2^53: that RPC gives no block, the cycle fails, and only the last agreed reading stands', h.reader.counters.last_error === 'no_block' && block(h.reader, T1).state === 'open' && h.reader.get(T1).sources === 2, JSON.stringify(h.reader.counters))
  h.node.heads.clear()
  await h.cycle()
  check('...and the next cycle reads both again: no lock-out', block(h.reader, T1).state === 'open' && h.reader.counters.last_error === null)
  // A head far ahead with a current time: implausible against its own history and the other RPC.
  h.node.heads.set(A, h.node.head + 9_000_000)
  await h.cycle()
  check('a head far ahead of its time: refused as implausible, never the watermark', h.reader.counters.last_error === 'head_implausible' || h.reader.counters.last_error === 'single_source', h.reader.counters.last_error)
  h.node.heads.clear()
  await h.cycle()
  check('...the honest heads are read the next cycle', block(h.reader, T1).state === 'open' && h.reader.counters.last_error === null)
  // Both RPCs far ahead together, with current times: consistent with each other, not with the last accepted head.
  for (const u of [A, B]) h.node.heads.set(u, h.node.head + 9_000_000)
  await h.cycle()
  check('both heads far ahead of their time together: refused as implausible against the last accepted head', h.reader.counters.last_error === 'head_implausible', h.reader.counters.last_error)
  h.node.heads.clear()
  await h.cycle()
  check('...and the watermark did not move: the honest heads are read next', block(h.reader, T1).state === 'open' && h.reader.counters.last_error === null, h.reader.counters.last_error)
  const ah = setup()
  ah.node.lagS = -3600
  await ah.cycle()
  check('every head an hour ahead of our clock: refused (head_ahead), never fresh for an hour', ah.reader.counters.last_error === 'head_ahead' && block(ah.reader, T1).state === 'unknown', ah.reader.counters.last_error)
  // Both RPCs move back below the watermark (a reset node pair): LOCKOUT_CYCLES cycles, then a loud reset.
  const k = setup()
  await k.cycle()
  for (const u of [A, B]) k.node.heads.set(u, k.node.head - 100_000)
  for (let i = 0; i < LOCKOUT_CYCLES; i++) await k.cycle(0)
  check('every head below the watermark for two cycles: a loud LOCKOUT line, and the watermark is reset', k.logs.some((m) => /LOCKOUT/.test(m)))
  await k.cycle(0)
  check('...after which the lower heads are read', k.reader.counters.last_error === null && block(k.reader, T1).state === 'open', JSON.stringify(k.reader.counters))
}

console.log('a failed cycle keeps what is current, and is journaled by code only')
{
  const s = setup()
  await s.cycle()
  s.node.down.add(B)
  await s.cycle()
  check('the second RPC down: the cycle is single_source, and the last agreed reading, still current, stays', s.reader.counters.last_error && block(s.reader, T1).state === 'open')
  s.node.down.add(A)
  await s.cycle()
  check('both down: still the last agreed reading while it is current', block(s.reader, T1).state === 'open')
  await s.cycle(300)
  check('...until it is stale by its own block time', block(s.reader, T1).reason === 'stale' || block(s.reader, T1).reason === 'read_failed')
  check('the journal names codes only: no provider text, no address it echoed', s.logs.filter((m) => m.startsWith('[b20] read failed')).length >= 2 && !s.logs.some((m) => m.includes(ECHO)))
  const named = s.logs.find((m) => m.startsWith('[b20] read failed') && m.includes('('))
  check('...and says which of our RPCs failed and its HTTP status, as fixed words', Boolean(named) && named.includes(new URL(B).host) && /:503\b/.test(named) && !/0x[0-9a-f]{40}/i.test(named), named)
  // A batch read refused with 429 on one RPC: the journal names that RPC and the status, after a paused retry.
  const q = setup()
  let asked = 0
  q.node.downMethods.set(B, (body) => body.method === 'eth_call' && ++asked && 429)
  await q.cycle()
  const qline = q.logs.find((m) => m.startsWith('[b20] read failed'))
  check('a 429 on a batch read: asked again after a pause, then journaled with our RPC host and the status', asked >= 2 && Boolean(qline) && qline.includes(new URL(B).host + ':429') && !/0x[0-9a-f]{40}/i.test(qline), qline)
  // A chunk that fails once is asked again on the same RPC. The oracles' batch runs beside the tokens' and its failure
  // costs the tokens nothing, so the call that fails must be a token read: a failed oracle batch would leave the cycle
  // good with no retry at all, and the check would hold with the retry gone.
  const r = setup()
  let tokenCalls = 0
  r.node.downMethods.set(A, (b) => b.method === 'eth_call' && !isOracleCall(b) && tokenCalls++ === 0)
  await r.cycle()
  check('a chunk that fails once is tried again on the same RPC, and the cycle succeeds', tokenCalls > 1 && block(r.reader, T1).state === 'open' && r.reader.counters.last_error === null)
  // A token chunk refused once for its size (HTTP 413) is read as two halves: the cycle succeeds and the split is
  // counted, as a number only.
  const sp = setup()
  let refused = 0
  sp.node.downMethods.set(A, (b) => b.method === 'eth_call' && !isOracleCall(b) && refused++ === 0 && 413)
  await sp.cycle()
  check('a chunk refused for its size is read in halves, and the split is counted', refused > 1 && block(sp.reader, T1).state === 'open' && sp.reader.counters.last_error === null && sp.reader.counters.chunk_splits === 1, JSON.stringify(sp.reader.counters))
  check('...a reader with no split counts none', r.reader.counters.chunk_splits === 0)
  // A cycle past its deadline is a failed cycle, never a list of stale readings.
  const d = setup()
  let bCalls = 0
  // The last of B's token batches runs past the deadline: no chunk is left to start, the cycle itself must say so. Its
  // number is counted on a good cycle first, and the oracles' batch is not one of them: counted, it would move the
  // jump onto an earlier batch, and a later chunk's own deadline check would answer for the cycle's.
  const c = setup()
  let lastTokenCall = 0
  c.node.downMethods.set(B, (b) => { if (b.method === 'eth_call' && !isOracleCall(b)) lastTokenCall++; return false })
  await c.cycle()
  check('a good cycle reads the tokens on B in more than one batch', lastTokenCall > 1 && c.reader.counters.last_error === null, lastTokenCall)
  d.node.downMethods.set(B, (b) => { if (b.method === 'eth_call' && !isOracleCall(b) && ++bCalls === lastTokenCall) clock += CYCLE_DEADLINE_MS + 1000; return false })
  await d.cycle()
  check('a cycle past its deadline: failed (deadline), no reading published from it', d.reader.counters.last_error === 'deadline' && block(d.reader, T1).state === 'unknown', d.reader.counters.last_error)
}

console.log('the baseline is per scope')
{
  // Sender and receiver both on 9, which allows the probe. Then sender moves to 0, 9 starts refusing the probe, and only
  // the sender's policyId read fails.
  // T2 beside it, read well: a cycle where every agreed reading fails to decode is a failed one (below).
  const recs = [{ address: T1, symbol: 'S1c', paused: [] }, { address: T2, symbol: 'S2c', paused: [] }]
  const s = setup({ records: recs })
  s.chain.tokens[T1].policies = { sender: '9', receiver: '9', executor: '0' }
  s.chain.kinds[9] = { type: 'allow', members: [...venues, ORDINARY_WALLET] }
  await s.cycle()
  s.chain.tokens[T1].policies = { sender: '0', receiver: '9', executor: '0' }
  s.chain.kinds[9] = { type: 'allow', members: venues }
  s.chain.failPolicyId = { token: T1, scope: 'sender' }
  await s.cycle()
  const ev = s.events().filter((e) => e.token === T1)
  check('only the receiver\'s refusal is an event; no false sender denial from the shared policy', ev.length === 1 && ev[0].scope === 'receiver' && ev[0].account === 'ordinary_wallet' && ev[0].from === true && ev[0].to === false, JSON.stringify(ev.map((e) => [e.kind, e.scope, e.account])))
}

console.log('a durable outbox')
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b20-outbox-'))
  const s = setup({ dir })
  await s.cycle()
  s.chain.tokens[T1].paused = true
  await s.cycle()
  const e1 = s.events()
  check('a change is an event with a sequence, a stable id and the block hash', e1.length === 1 && e1[0].seq === 1 && /^b20-1-[0-9a-f]{12}$/.test(e1[0].id) && /^0x[0-9a-f]{64}$/.test(e1[0].block_hash) && e1[0].kind === 'paused')
  check('...written to the outbox file before the cycle ends', fs.readFileSync(path.join(dir, 'b20-state.json'), 'utf8').includes(e1[0].id))
  // The site restarts: a new reader on the same directory keeps the baseline and the sequence.
  const s2 = createB20Reader({ fetchImpl: s.node.fetchImpl, env, now, mono, log: () => {}, dir })
  s.chain.tokens[T1].paused = false
  s.node.head += 150; clock += 300e3; monoT += 300e3
  await s2.refresh(s.records, { poolsOf: () => [POOL] })
  const e2 = s2.events(1, 100).events
  check('after a restart the baseline is the one written: the unpause is an event, seq 2', e2.length === 1 && e2[0].seq === 2 && e2[0].kind === 'paused' && e2[0].to === false)
  check('two events at one height on different hashes, or with other values, have different ids', eventId(5, { token: T1, kind: 'paused', block_hash: '0x' + 'a'.repeat(64), from: false, to: true }) !== eventId(5, { token: T1, kind: 'paused', block_hash: '0x' + 'b'.repeat(64), from: false, to: true }) && eventId(5, { token: T1, kind: 'paused', block_hash: '0xa', from: false, to: true }) !== eventId(5, { token: T1, kind: 'paused', block_hash: '0xa', from: true, to: false }))
  fs.rmSync(dir, { recursive: true, force: true })
  // 201 tokens paused in one cycle, then one unpaused: nothing falls out.
  const many = Array.from({ length: 201 }, (_, i) => '0xb2000000000000000000' + (i + 1).toString(16).padStart(20, '0'))
  const chain = createB20Chain({ tokens: Object.fromEntries(many.map((t) => [t, { policies: zero, paused: false }])), kinds: {} })
  const node = b20Node(chain, { now })
  const rd = createB20Reader({ fetchImpl: node.fetchImpl, env, now, mono, log: () => {} })
  const recs = many.map((address) => ({ address, symbol: null, paused: [] }))
  const go = async () => { node.head += 150; clock += 300e3; monoT += 300e3; await rd.refresh(recs) }
  await go()
  for (const t of many) chain.tokens[t].paused = true
  await go()
  chain.tokens[many[0]].paused = false
  await go()
  const all = rd.events(0, 10_000).events
  check('201 pauses in one cycle and an unpause after: all 202 events kept, the first token\'s both legs among them', all.length === 202 && all.filter((e) => e.token === many[0]).length === 2)
}

console.log('reconcile and monotonic expiry')
{
  const s = setup()
  await s.cycle()
  await s.reader.refresh([], {})
  check('an empty trusted list: every token leaves the readings and the baseline', Object.keys(s.reader.snapshots()).length === 0 && s.reader.get(T1) === null)
  const m = setup()
  await m.cycle()
  clock -= 3600e3 // the wall clock moves back an hour
  monoT += 901e3 // while the monotonic clock goes on past the reading's budget
  check('a wall clock moved back cannot make an expired reading current: stale by the monotonic expiry', block(m.reader, T1).reason === 'stale')
  clock += 3600e3
}

console.log('rolesAt and the wallet read')
{
  const s = setup()
  await s.cycle()
  const W = '0x' + '11'.repeat(20)
  // The binding moved since the cycle to policy 5, which exists and refuses the wallet.
  s.chain.tokens[T2].policies = { ...zero, receiver: '5' }
  s.chain.kinds[5] = { type: 'block', members: [W] }
  const r = await walletPolicy({ fetchImpl: s.node.fetchImpl, urls: [A, B], token: T2, wallet: W, now })
  check('the wallet read reads the current bindings first: refused by the policy now bound', r && r.receive === false && r.send === true)
  check('...without a public reading at all (independent of the probe)', (await walletPolicy({ fetchImpl: s.node.fetchImpl, urls: [A, B], token: T5, wallet: W, now })) !== null)
  s.node.lagS = 3600
  check('a head an hour old: nothing is said', (await walletPolicy({ fetchImpl: s.node.fetchImpl, urls: [A, B], token: T2, wallet: W, now })) === null)
  s.node.lagS = -3600
  check('a head an hour ahead of the clock: nothing is said', (await walletPolicy({ fetchImpl: s.node.fetchImpl, urls: [A, B], token: T2, wallet: W, now })) === null)
  // A head 899 s old, and the clock moves two seconds during the reads: checked again after them.
  s.node.lagS = 899
  s.node.downMethods.set(A, (b) => { if (b.method === 'eth_call') clock += 2000; return false })
  check('a head that goes stale while the reads run: nothing is said', (await walletPolicy({ fetchImpl: s.node.fetchImpl, urls: [A, B], token: T2, wallet: W, now })) === null)
  s.node.downMethods.clear(); s.node.lagS = 0
  const dis = createB20Chain({ tokens: { ...tokensOf(), [T3]: { policies: { ...zero, executor: '0' }, paused: false } }, kinds: kindsOf() })
  s.node.chains.set(B, dis)
  check('rolesAt on two RPCs that disagree: nothing is said', (await rolesAt({ fetchImpl: s.node.fetchImpl, urls: [A, B], token: T3, accounts: [{ address: KYBER_ROUTER, scopes: ['executor'] }], now })) === null)
  s.node.chains.delete(B)
  check('...and on one RPC only: nothing is said', (await rolesAt({ fetchImpl: s.node.fetchImpl, urls: [A], token: T3, accounts: [{ address: KYBER_ROUTER, scopes: ['executor'] }], now })) === null)
  const roles = await rolesAt({ fetchImpl: s.node.fetchImpl, urls: [A, B], token: T3, accounts: [{ address: KYBER_ROUTER, scopes: ['executor'] }, { address: POOL, scopes: ['sender', 'executor'] }], now })
  check('rolesAt reads any account at the head: the router refused as executor, the pool allowed', roles.roles[KYBER_ROUTER].executor === false && roles.roles[POOL].sender === true)
}

console.log('the review of the hardening')
{
  // One RPC stamps the common block with another time: one block has one header, so this is a disagreement.
  const tm = setup()
  await tm.cycle()
  tm.node.lags.set(A, 1)
  await tm.cycle()
  check('the same hash with two header times: rpc_disagree (time_mismatch), the watermark not moved', tm.reader.counters.last_error === 'time_mismatch' && block(tm.reader, T1).state === 'open', tm.reader.counters.last_error)
  tm.node.lags.clear()
  await tm.cycle()
  check('...and the next agreeing cycle reads', tm.reader.counters.last_error === null)
  // Every head implausible against the watermark for two cycles: reset, loudly.
  const ip = setup()
  await ip.cycle()
  for (let i = 0; i < LOCKOUT_CYCLES; i++) { for (const u of [A, B]) ip.node.heads.set(u, ip.node.head + 9_000_000); await ip.cycle(0) }
  check('every head implausible for two cycles: a loud LOCKOUT line, the watermark reset', ip.logs.some((m) => /LOCKOUT: every head implausible/.test(m)))
  // Every token disagreed: no comparison succeeded, so no last_ok_at, and the cycle counts as failed.
  const dg = setup()
  const other = createB20Chain({ tokens: Object.fromEntries(Object.entries(tokensOf()).map(([t, v]) => [t, { ...v, paused: true }])), kinds: kindsOf() })
  dg.node.chains.set(B, other)
  await dg.cycle()
  check('total disagreement: a failed cycle, no last_ok_at, last_error rpc_disagree', dg.reader.counters.last_ok_at === null && dg.reader.counters.last_error === 'rpc_disagree' && dg.reader.counters.failed === 1)
  // Two RPCs that agree only in not decoding: no reading, a failed cycle (bad_answer), no last_ok_at.
  const ud = setup()
  ud.chain.garbage = true
  await ud.cycle()
  check('every agreed reading undecodable: a failed cycle, bad_answer, no last_ok_at', ud.reader.counters.last_error === 'bad_answer' && ud.reader.counters.last_ok_at === null)
  // The outbox's epoch: kept in its file, served with the events; a new file is a new epoch.
  const edir = fs.mkdtempSync(path.join(os.tmpdir(), 'b20-epoch-'))
  const e1 = setup({ dir: edir })
  await e1.cycle()
  const ep1 = e1.reader.events(0, 0).epoch
  const e2 = createB20Reader({ fetchImpl: e1.node.fetchImpl, env, now, mono, log: () => {}, dir: edir })
  check('the epoch is kept across a restart, and a lost file makes a new one', /^[0-9a-f]{16}$/.test(ep1) && e2.events(0, 0).epoch === ep1 && createB20Reader({ fetchImpl: e1.node.fetchImpl, env, now, mono, log: () => {} }).events(0, 0).epoch !== ep1)
  fs.rmSync(edir, { recursive: true, force: true })
  // A write that fails commits nothing: the same change is seen next cycle and committed once.
  let writes = 0, fails = 1
  const wr = setup()
  const recs = wr.records
  const rd = createB20Reader({ fetchImpl: wr.node.fetchImpl, env, now, mono, log: () => {}, write: () => { writes++; return !(writes > 1 && fails-- > 0) } })
  const go = async () => { wr.node.head += 150; clock += 300e3; monoT += 300e3; await rd.refresh(recs, { poolsOf: () => [POOL] }) }
  await go()
  wr.chain.tokens[T1].paused = true
  await go()
  check('the outbox write failed: no event, the baseline not moved, and the status says outbox_write_failed', rd.events(0, 100).events.length === 0 && rd.lastGood(T1).paused === false && rd.counters.last_error === 'outbox_write_failed')
  await go()
  const ev = rd.events(0, 100).events
  check('...the next cycle commits the change once, with seq 1', ev.length === 1 && ev[0].seq === 1 && ev[0].kind === 'paused' && rd.counters.last_error === null)
  // The high-water mark never goes down, even when old rows are dropped.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b20-hw-'))
  fs.writeFileSync(path.join(dir, 'b20-state.json'), JSON.stringify({ hw: 9000, events: [], baseline: {} }))
  const hw = setup({ dir })
  await hw.cycle()
  hw.chain.tokens[T1].paused = true
  await hw.cycle()
  check('a high-water mark held with no rows left: the next event is seq 9001, never 1', hw.events()[0]?.seq === 9001 && hw.reader.events(0, 0).last === 9001, JSON.stringify(hw.events()[0]))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('a third RPC stands in for one of the pair, and never outvotes')
{
  check('the third: built in unless set, https only, `off` keeps the pair, one of the pair is not asked twice',
    thirdRpcOf({}) === THIRD_RPC && /^https:\/\//.test(THIRD_RPC) && thirdRpcOf({ STP_B20_THIRD_RPC_BASE: 'https://rpc-c.test' }) === C &&
    thirdRpcOf({ STP_B20_THIRD_RPC_BASE: 'http://rpc-c.test' }) === null && thirdRpcOf({ STP_B20_THIRD_RPC_BASE: 'not a url' }) === null &&
    JSON.stringify(rpcSetOf(env)) === JSON.stringify([A, B]) && JSON.stringify(rpcSetOf(env3)) === JSON.stringify([A, B, C]) &&
    JSON.stringify(rpcSetOf({ STP_LOGS_RPC_BASE: C, STP_VERIFY_RPC_BASE: B, STP_B20_THIRD_RPC_BASE: C })) === JSON.stringify([C, B]))
  // One operator written two ways is one node: a third on the host of one of the pair is left out.
  check('a third on the host of one of the pair (a slash, capitals, a path, a port) is left out: one node never stands as two',
    ['https://RPC-C.test', 'https://rpc-c.test/x', 'https://rpc-c.test:8443/'].every((v) => JSON.stringify(rpcSetOf({ STP_LOGS_RPC_BASE: 'https://rpc-c.test', STP_VERIFY_RPC_BASE: B, STP_B20_THIRD_RPC_BASE: v })) === JSON.stringify(['https://rpc-c.test', B])))
  const said = []
  createB20Reader({ fetchImpl: async () => { throw new Error('no call') }, env: { ...env, STP_B20_THIRD_RPC_BASE: 'http://key-in-here.test' }, log: (m) => said.push(m) })
  check('a refused third is said once, by the variable\'s name, never its value', thirdRefused({ STP_B20_THIRD_RPC_BASE: 'http://x.test' }) && !thirdRefused({ STP_B20_THIRD_RPC_BASE: 'off' }) && !thirdRefused({}) &&
    said.length === 1 && said[0].includes('STP_B20_THIRD_RPC_BASE') && !said[0].includes('key-in-here'), JSON.stringify(said))
  const callsTo = (s, u) => s.node.requests.filter((q) => q.url === u && q.method === 'eth_call').length
  // Both of the pair usable: the third is asked its head and nothing else.
  const p = setup({ env: env3 })
  await p.cycle()
  check('both of the pair usable: read from the pair, the third asked its head only, never counted as standing in', block(p.reader, T1).state === 'open' && callsTo(p, A) > 0 && callsTo(p, B) > 0 && callsTo(p, C) === 0 && p.reader.counters.third_stood_in === 0)
  // One gateway's safe head lags past STALE_S (the blind reader of 04.12): the third takes its place.
  const st = setup({ env: env3 })
  await st.cycle()
  st.node.lags.set(A, 2 * 3600)
  const beforeA = callsTo(st, A)
  await st.cycle()
  check('one of the pair with a stale head: the cycle reads the other and the third, and succeeds from two sources', st.reader.counters.last_error === null && block(st.reader, T1).state === 'open' && st.reader.get(T1).sources === 2 && callsTo(st, A) === beforeA && callsTo(st, C) > 0 && st.reader.counters.third_stood_in === 1, JSON.stringify(st.reader.counters))
  st.node.lags.delete(A)
  st.chain.tokens[T1].paused = true
  st.node.down.add(B)
  await st.cycle()
  check('one of the pair down: the third stands in, and a change it agrees on is an event', st.reader.counters.last_error === null && st.events().some((e) => e.token === T1 && e.kind === 'paused') && st.reader.counters.third_stood_in === 2, JSON.stringify(st.reader.counters))
  check('...two cycles in a row: the streak says so', st.reader.counters.third_streak === 2)
  st.node.down.delete(B)
  await st.cycle()
  check('...and both of the pair back: the streak is 0, the count stays', st.reader.counters.third_streak === 0 && st.reader.counters.third_stood_in === 2 && st.reader.counters.last_error === null, JSON.stringify(st.reader.counters))
  // Never a tie-breaker: the pair answered and disagrees; the third, which agrees with one of them, is not asked.
  const g = setup({ env: env3 })
  await g.cycle()
  g.node.chains.set(B, createB20Chain({ tokens: { ...tokensOf(), [T1]: { policies: zero, paused: true } }, kinds: kindsOf() }))
  await g.cycle()
  check('the pair answered and disagrees on a token: rpc_disagree, the third never asked for a reading to outvote', block(g.reader, T1).reason === 'rpc_disagree' && callsTo(g, C) === 0 && g.reader.counters.third_stood_in === 0 && g.events().length === 0)
  const f = setup({ env: env3 })
  f.node.forks.set(A, 'f0')
  await f.cycle()
  check('the pair giving one height two hashes: rpc_disagree, whatever the third says', block(f.reader, T1).reason === 'rpc_disagree' && callsTo(f, C) === 0)
  // The third must agree as the pair would: a third on another chain standing in is a disagreement, never a reading.
  const x = setup({ env: env3 })
  x.node.down.add(B)
  x.node.forks.set(C, 'f1')
  await x.cycle()
  check('a third on another chain standing in: hash_mismatch, rpc_disagree, nothing open', x.reader.counters.last_error === 'hash_mismatch' && block(x.reader, T1).state === 'unknown' && x.events().length === 0, JSON.stringify(x.reader.counters))
  const y = setup({ env: env3 })
  await y.cycle()
  y.node.chains.set(C, createB20Chain({ tokens: { ...tokensOf(), [T1]: { policies: zero, paused: true } }, kinds: kindsOf() }))
  y.node.down.add(B)
  await y.cycle()
  check('the third standing in answers a token otherwise: that token rpc_disagree, no event', block(y.reader, T1).reason === 'rpc_disagree' && block(y.reader, T2).reason === 'ordinary_wallet_refused' && y.events().length === 0)
  // One node never decides, the third included.
  const o = setup({ env: env3 })
  o.node.down.add(A); o.node.down.add(B)
  await o.cycle()
  check('both of the pair down, the third up: single_source, nothing open', o.reader.counters.last_error === 'rpc_http' && block(o.reader, T1).state === 'unknown' && callsTo(o, C) === 0, JSON.stringify(o.reader.counters))
  // A pair configured as one RPC stays single_source: the third fills a gap in a cycle, not in the configuration.
  const one = setup({ env: { STP_LOGS_RPC_BASE: A, STP_VERIFY_RPC_BASE: A, STP_B20_THIRD_RPC_BASE: C } })
  await one.cycle()
  check('a pair configured as one RPC: single_source with the third up, nothing read', one.reader.counters.last_error === 'single_source' && block(one.reader, T1).state === 'unknown' && one.node.requests.length === 0, JSON.stringify(one.reader.counters))
  // The lock-out is the pair's: both below the watermark resets it, with the third up or down.
  for (const thirdDown of [false, true]) {
    const k = setup({ env: env3 })
    await k.cycle()
    for (const u of [A, B]) k.node.heads.set(u, k.node.head - 100_000)
    if (thirdDown) k.node.down.add(C)
    for (let i = 0; i < LOCKOUT_CYCLES; i++) await k.cycle(0)
    check(`both of the pair below the watermark, the third ${thirdDown ? 'down' : 'up'}: the same loud LOCKOUT`, k.logs.some((m) => /LOCKOUT/.test(m)) && k.reader.counters.third_stood_in === 0)
  }
  const im = setup({ env: env3 })
  await im.cycle()
  for (const u of [A, B]) im.node.heads.set(u, im.node.head + 9_000_000)
  for (let i = 0; i < LOCKOUT_CYCLES; i++) await im.cycle()
  check('both of the pair implausible, the third up: the same loud LOCKOUT, the third never stands in', im.logs.some((m) => /LOCKOUT: every head implausible/.test(m)) && im.reader.counters.third_stood_in === 0 && callsTo(im, C) === 0)
}

console.log('every feature\'s pause, and the oracles at the same block (owner, 08.12)')
{
  const NV = ORACLE_FEEDS.find((f) => f.kind === 'nav')
  const feedsAt = (answer) => ({ [NV.proxy]: { answer, updatedAt: Math.floor(clock / 1000) - 300, roundId: 3 } })
  const mk = ({ t1 = {}, oracles = { feeds: feedsAt(100_00000000n), sequencer: { answer: 0, startedAt: Math.floor(clock / 1000) - 86400 } } } = {}) =>
    createB20Chain({ tokens: { ...tokensOf(), [T1]: { policies: zero, paused: false, ...t1 } }, kinds: kindsOf(), oracles })
  const s = setup()
  s.node.chain = mk()
  await s.cycle()
  const asked = s.node.chain.calls.filter((c) => c.kind === 'isPaused' && c.token === T1).map((c) => c.feature)
  check('isPaused is asked for every feature, TRANSFER to SEIZE, on both RPCs', JSON.stringify([...new Set(asked)].sort()) === '[0,1,2,3]' && asked.length === 8, JSON.stringify(asked))
  check('every feature false: open, issuer_paused false', block(s.reader, T1).state === 'open' && block(s.reader, T1).pause.issuer_paused === false && Object.values(block(s.reader, T1).pause.features).every((v) => v === false))
  const o = s.reader.oracles()
  check('the oracles read at the same block, agreed by both: the sequencer up, the nav feed priced', o && o.block === s.reader.get(T1).block && o.sources === 2 && o.oracles.sequencer.answer === 0 && o.oracles.feeds[NV.proxy].price_usd === 100 && sequencerOf(o, { now: clock, mono: monoT }).state === 'up')
  check('...a feed the node does not answer: no price, call_failed, the cycle unharmed', o.oracles.feeds[ORACLE_FEEDS.at(-1).proxy].refused === 'call_failed' && s.reader.counters.last_error === null)
  // MINT paused on both: issuer_paused, and the change goes to the outbox.
  s.node.chain = mk({ t1: { features: { MINT: true } } })
  await s.cycle()
  check('MINT paused on both RPCs: issuer_paused true, the transfers still open', block(s.reader, T1).pause.issuer_paused === true && block(s.reader, T1).state === 'open')
  check('...one event for the alert, feature_paused MINT false -> true', s.events().some((e) => e.token === T1 && e.kind === 'feature_paused' && e.scope === 'MINT' && e.from === false && e.to === true))
  // One RPC says BURN paused, the other not: that token is rpc_disagree, never "not paused".
  s.node.chains.set(B, mk({ t1: { features: { MINT: true, BURN: true } } }))
  await s.cycle()
  check('one RPC says BURN paused, the other not: that token rpc_disagree, issuer_paused null; the others agree', block(s.reader, T1).reason === 'rpc_disagree' && block(s.reader, T1).pause.issuer_paused === null && block(s.reader, T2).reason === 'ordinary_wallet_refused')
  s.node.chains.delete(B)
  // A feature whose read reverts on both: unknown, undecodable.
  s.node.chain = mk({ t1: { features: { BURN: 'fail' } } })
  await s.cycle()
  check('isPaused(BURN) reverting on both: unknown, undecodable, issuer_paused null', block(s.reader, T1).state === 'unknown' && block(s.reader, T1).reason === 'undecodable' && block(s.reader, T1).pause.issuer_paused === null)
  // The oracles: the two RPCs give two prices for one feed at one block: the oracle reading is rpc_disagree, at once.
  s.node.chain = mk()
  await s.cycle()
  s.node.chains.set(B, mk({ oracles: { feeds: feedsAt(101_00000000n), sequencer: { answer: 0, startedAt: Math.floor(clock / 1000) - 86400 } } }))
  await s.cycle()
  check('two prices for one feed at one block: the oracle reading rpc_disagree at once, not the last agreed one; the sequencer unknown', s.reader.oracles().source_state === 'rpc_disagree' && sequencerOf(s.reader.oracles(), { now: clock, mono: monoT }).state === 'unknown')
  check('...and the tokens, which agree, are unharmed', block(s.reader, T1).state === 'open')
  s.node.chains.delete(B)
  // The sequencer down, on both.
  s.node.chain = mk({ oracles: { feeds: feedsAt(100_00000000n), sequencer: { answer: 1, startedAt: Math.floor(clock / 1000) - 60 } } })
  await s.cycle()
  check('the sequencer down on both: down', sequencerOf(s.reader.oracles(), { now: clock, mono: monoT }).state === 'down')
  // Back up two minutes ago: grace.
  s.node.chain = mk({ oracles: { feeds: feedsAt(100_00000000n), sequencer: { answer: 0, startedAt: Math.floor(clock / 1000) - 120 } } })
  await s.cycle()
  check('back up two minutes ago: grace', sequencerOf(s.reader.oracles(), { now: clock, mono: monoT }).state === 'grace')
  // A failed cycle: the oracle reading stays while current, then is unknown.
  s.node.chain = mk()
  await s.cycle()
  s.node.down.add('*')
  await s.cycle(10)
  check('a failed cycle keeps an oracle reading that is still current', sequencerOf(s.reader.oracles(), { now: clock, mono: monoT }).state === 'up')
  clock += 1000e3; monoT += 1000e3
  await s.cycle(10)
  check('...and past the staleness it is unknown, never up', sequencerOf(s.reader.oracles(), { now: clock, mono: monoT }).state === 'unknown')
  s.node.down.clear()
}

console.log('a node that says 429: it rests, the third stands in, and the cycle is paced (09.12)')
{
  // The 429 memory: by host, for RATE_LIMIT_COOL_MS, and only for a 429.
  let t = 0
  const lim = createRateLimits({ clock: () => t })
  const e429 = Object.assign(new Error('rpc_http'), { code: 'rpc_http', detail: new URL(B).host + ':429' })
  const e503 = Object.assign(new Error('rpc_http'), { code: 'rpc_http', detail: new URL(B).host + ':503' })
  check('isRateLimited: a 429 is one, a 503 or a timeout is not', isRateLimited(e429) && !isRateLimited(e503) && !isRateLimited(new Error('x')) && !isRateLimited(null))
  check('noteError notes a 429 only', !lim.noteError(e503) && !lim.cooling(B) && lim.noteError(e429) && lim.cooling(B) && lim.cooling(B + '/any/path') && !lim.cooling(A))
  t = RATE_LIMIT_COOL_MS - 1
  check('...the node rests for RATE_LIMIT_COOL_MS', lim.cooling(B))
  t = RATE_LIMIT_COOL_MS
  check('...and is asked again after it', !lim.cooling(B))

  // The pace: one RPC's chunks start CYCLE_PACE_MS apart; another RPC is not held by it.
  let pt = 0
  const waits = []
  const pace = createPacer(CYCLE_PACE_MS, { burst: 3, clock: () => pt, sleep: async (ms) => { waits.push(ms) } })
  for (let i = 0; i < 5; i++) await pace(A)
  await pace(B)
  check('the pace: a burst at once, then CYCLE_PACE_MS apart on the same RPC; another RPC is not held by it', JSON.stringify(waits) === JSON.stringify([CYCLE_PACE_MS, 2 * CYCLE_PACE_MS]) && CYCLE_PACE_MS >= 100 && CYCLE_PACE_BURST <= 10, JSON.stringify(waits))
  pt = 10 * CYCLE_PACE_MS
  await pace(A); await pace(A)
  check('...and the burst comes back once the node has had its rest', waits.length === 2)

  // The cycle paced for real: its batch reads on one RPC never start closer than the pace.
  const pc = setup({ paceMs: 60, paceBurst: 1 })
  const starts = []
  // The fake node's per-method hook sees each request as it arrives. The slots are counted from the first batch read's
  // turn, which comes after the head was read; that read itself can arrive late on a busy host, so its arrival is no
  // start to count from: the last head request before it is, and it is never later than the turn.
  let headAt = NaN
  pc.node.downMethods.set(A, (b) => { if (b.method === 'eth_call') starts.push(performance.now()); else if (!starts.length) headAt = performance.now(); return false })
  await pc.cycle()
  // A timer can fire late, never early (2 ms for its rounding).
  const offs = starts.map((x) => x - headAt)
  check('a paced cycle: the k-th batch read on one RPC starts no sooner than k paces after its head was asked', starts.length >= 3 && offs.every((o, k) => o >= k * 60 - 2), JSON.stringify(offs.map(Math.round)))
  check('...and the cycle still reads', block(pc.reader, T1).state === 'open')

  // The cycle: a 429 on one of the pair's head rests it; the next cycle does not ask it, and the third stands in.
  const shared = createRateLimits()
  const rc = setup({ env: env3, limits: shared })
  await rc.cycle()
  rc.node.downMethods.set(B, () => 429)
  await rc.cycle()
  check('a 429 on a pair RPC is remembered by its host', shared.cooling(B) && !shared.cooling(A) && !shared.cooling(C))
  rc.node.downMethods.clear()
  const askedB = rc.node.requests.filter((q) => q.url === B).length
  const stoodBefore = rc.reader.counters.third_stood_in
  await rc.cycle()
  check('...the next cycle, inside the rest, never asks it: the third stands in and the cycle reads from two sources', rc.node.requests.filter((q) => q.url === B).length === askedB && rc.reader.counters.third_stood_in === stoodBefore + 1 && block(rc.reader, T1).state === 'open', JSON.stringify(rc.reader.counters))
  // Both of the pair resting: both are asked, since the third alone decides nothing.
  const both = createRateLimits(); both.note(A); both.note(B)
  const bc = setup({ env: env3, limits: both })
  await bc.cycle()
  check('both of the pair resting: both asked, the third never decides alone', bc.node.requests.some((q) => q.url === A) && bc.node.requests.some((q) => q.url === B) && bc.reader.counters.third_stood_in === 0 && block(bc.reader, T1).state === 'open')
  // Without a third, a resting one of the pair is asked as before.
  const solo = createRateLimits(); solo.note(B)
  const sc = setup({ env, limits: solo })
  await sc.cycle()
  check('without a third, a resting pair RPC is asked as before', sc.node.requests.some((q) => q.url === B && q.method === 'eth_call') && block(sc.reader, T1).state === 'open')

  // The user-facing read (rolesAt, walletPolicy): the third stands in for a pair RPC that said 429.
  const u = setup({ env: env3 })
  await u.cycle()
  const W = '0x' + '22'.repeat(20)
  const acts = [{ address: KYBER_ROUTER, scopes: ['executor'] }, { address: POOL, scopes: ['sender', 'executor'] }]
  const ul = createRateLimits()
  check('rolesAt without a third: one RPC answering 429 gives nothing (as before)', await (async () => { u.node.downMethods.set(B, () => 429); const r = await rolesAt({ fetchImpl: u.node.fetchImpl, urls: [A, B], token: T3, accounts: acts, now, limits: createRateLimits() }); return r === null })())
  const cAsked = () => u.node.requests.filter((q) => q.url === C).length
  const r1 = await rolesAt({ fetchImpl: u.node.fetchImpl, urls: [A, B], third: C, token: T3, accounts: acts, now, limits: ul })
  check('rolesAt with a third: a pair RPC answering 429 on its head is replaced, and the venue is read (router refused, pool allowed)', r1 && r1.roles[KYBER_ROUTER].executor === false && r1.roles[POOL].sender === true && cAsked() > 0, JSON.stringify(r1))
  check('...and that RPC rests', ul.cooling(B))
  u.node.downMethods.set(B, (b) => (b.method === 'eth_call' ? 429 : false))
  const r1b = await rolesAt({ fetchImpl: u.node.fetchImpl, urls: [A, B], third: C, token: T3, accounts: acts, now, limits: createRateLimits() })
  check('...a 429 on its batch read (after the paused retry) is replaced the same way', r1b && r1b.roles[KYBER_ROUTER].executor === false)
  u.node.downMethods.clear()
  const beforeB = u.node.requests.filter((q) => q.url === B).length
  const r2 = await walletPolicy({ fetchImpl: u.node.fetchImpl, urls: [A, B], third: C, token: T2, wallet: W, now, limits: ul })
  check('while it rests, the next user read never asks it: the one that answered and the third read, at one head', r2 && r2.receive !== undefined && u.node.requests.filter((q) => q.url === B).length === beforeB, JSON.stringify(r2))
  // Never an outvote: the pair answered and disagrees, the third is not asked to settle it.
  const dis = createB20Chain({ tokens: { ...tokensOf(), [T3]: { policies: { ...zero, executor: '0' }, paused: false } }, kinds: kindsOf() })
  u.node.chains.set(B, dis)
  const cBefore = cAsked()
  check('the pair answered and disagrees: nothing is said, and the third is never asked to break the tie', (await rolesAt({ fetchImpl: u.node.fetchImpl, urls: [A, B], third: C, token: T3, accounts: acts, now, limits: createRateLimits() })) === null && cAsked() === cBefore)
  u.node.chains.delete(B)
  // Both of the pair silent: the third alone decides nothing.
  u.node.downMethods.set(A, () => 429); u.node.downMethods.set(B, () => 429)
  check('both of the pair silent: nothing is said, the third alone never decides', (await rolesAt({ fetchImpl: u.node.fetchImpl, urls: [A, B], third: C, token: T3, accounts: acts, now, limits: createRateLimits() })) === null)
  u.node.downMethods.clear()
  // The third that disagrees with the pair RPC that answered: nothing is said (a stand-in is one of two that must agree).
  u.node.chains.set(C, dis); u.node.downMethods.set(B, () => 429)
  check('a stand-in that disagrees with the one that answered: nothing is said', (await rolesAt({ fetchImpl: u.node.fetchImpl, urls: [A, B], third: C, token: T3, accounts: acts, now, limits: createRateLimits() })) === null)
  u.node.chains.delete(C); u.node.downMethods.clear()
  // A third on the host of one of the pair is the same operator: it stands in for nobody.
  u.node.downMethods.set(B, () => 429)
  check('a third on the host of one of the pair stands in for nobody', (await rolesAt({ fetchImpl: u.node.fetchImpl, urls: [A, B], third: A + '/other', token: T3, accounts: acts, now, limits: createRateLimits() })) === null)
  u.node.downMethods.clear()
}

console.log('one operator, one vote: no Tenderly gateway, the keyed node and its public endpoint are one (owner, 09.12)')
{
  const KEYED = 'https://lb.drpc.live/base/KEY'
  const d = rpcPairOf({}), ds = rpcSetOf({})
  const host = (u) => new URL(u).hostname
  check('the default pair: the keyless dRPC endpoint and publicnode; the third: Base own public node; no Tenderly', JSON.stringify(d.map(host)) === JSON.stringify(['base.drpc.org', 'base-rpc.publicnode.com']) && host(ds[2]) === 'mainnet.base.org' && ds.length === 3 && !JSON.stringify(ds).includes('tenderly'), JSON.stringify(ds))
  const k = rpcPairOf({ STP_LOGS_RPC_BASE: KEYED })
  check('the keyed node of the owner takes the first place, publicnode stays second', k[0] === KEYED && host(k[1]) === 'base-rpc.publicnode.com' && rpcSetOf({ STP_LOGS_RPC_BASE: KEYED }).length === 3)
  check('a second of the operator of the keyed node is no second: the pair is one RPC, and reads nothing alone', rpcPairOf({ STP_LOGS_RPC_BASE: KEYED, STP_VERIFY_RPC_BASE: 'https://base.drpc.org' }).length === 1)
  check('a third of the operator of one of the pair is left out of the set', rpcSetOf({ STP_LOGS_RPC_BASE: KEYED, STP_B20_THIRD_RPC_BASE: 'https://base.drpc.org' }).length === 2)
  // The cycle with a pair of one operator under two URLs: single_source, never a reading.
  const one = setup({ env: { STP_LOGS_RPC_BASE: A, STP_VERIFY_RPC_BASE: A + '/again', STP_B20_THIRD_RPC_BASE: 'off' } })
  await one.cycle()
  check('a cycle whose pair is one operator under two URLs reads nothing: single_source', one.reader.get(T1)?.source_state === 'single_source' && !one.node.requests.some((q) => q.method === 'eth_call'), JSON.stringify(one.reader.get(T1)))
  // rolesAt with a stand-in of the operator of the RPC that answered: it stands in for nobody.
  const u = setup({ env: env3 })
  await u.cycle()
  u.node.downMethods.set(B, () => 429)
  check('rolesAt: a third of the operator of the pair RPC that answered stands in for nobody', (await rolesAt({ fetchImpl: u.node.fetchImpl, urls: [A, B], third: 'http://api.rpc-a.test', token: T3, accounts: [{ address: KYBER_ROUTER, scopes: ['executor'] }], now, limits: createRateLimits() })) === null)
  u.node.downMethods.clear()
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
