// apps/stocks-simulate-latency.test.mjs: simulate_buy's time (latency audit, 18.12). One pinned block per answer, read
// once and shared by its quotes and by the answers that start within HEAD_REUSE_MS; a quote being read is shared by a
// second answer asking it meanwhile; the sizes stop at their budget and say so; past the hard deadline the answer is a
// typed "could not finish in time" and nothing half made; every 503 says why, from one closed list.
//
// No outside call: every request goes to the fakes in apps/simulate/fake-world.mjs.
//
// Run: node apps/stocks-simulate-latency.test.mjs
import { createSimulator, ANSWER_BUDGET_MS, HARD_GRACE_MS, SIMULATION_TIMEOUT, TIMEOUT_RETRY_S, BUSY_CAUSES, NODE_BUSY, budgetOf } from './stocks-simulate.mjs'
import { parseInput } from '../evm/core/stocks/simulate.mjs'
import { world, T, W } from './simulate/fake-world.mjs'
import { createHeadReader, HEAD_REUSE_MS } from './simulate/head.mjs'
import { sizesOf } from './simulate/sizes.mjs'
import { ERROR_CODES, ACTION_OF } from '../evm/core/stocks/answer-codes.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'
import { taggedReason } from './server-5xx-reasons.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
  stopAtExpect(l)
}
let clock = Date.parse('2026-12-01T15:00:00Z')
const now = () => clock
const ONE_NODE = { STP_RPC_BASE_FALLBACK: 'off', STP_RPC_ROBINHOOD_FALLBACK: 'off' }
function siteData ({ chain = 'base', verdict = 'listed', passport = null } = {}) {
  const snap = {}
  return {
    snapshot: () => snap,
    find: (c) => ({ coverage_verdict: 'definite', lists_unread: [], match: 'exact', matches: [{ chain: c, symbol: 'TSLAc', address: T, match_quality: 'exact' }] }),
    verify: (c, a) => (verdict === 'unavailable' ? { status: 'unavailable', body: { error: 'registry unavailable', registry_age_s: 9999 } } : { status: 'ok', body: { listed: true, chain, address: a, issuer: chain === 'base' ? 'coinbase' : 'robinhood', symbol: 'TSLAc', impostor: null, passport: 'p' } }),
    listProof: () => ({ registry_hash: 'sha256:' + 'ab'.repeat(32) }),
    passport: passport || (async () => ({ status: 200, body: { issuer: { symbol: 'TSLAc', minted: true, paused: [] }, reference: { kind: 'nav', price_usd: 100, updated_at: '2026-12-01T14:59:20Z', age_s: 40, halted: false }, latest: null, notes: [], market_now: { session: 'regular' } } })),
  }
}
const inputOf = (o = {}) => parseInput({ chain: 'base', token: T, usd: 25, ...o }).input
const heads = (wd) => wd.requests.filter((r) => r.kind === 'rpc' && r.method === 'eth_getBlockByNumber').length
const callTags = (wd) => wd.requests.filter((r) => r.kind === 'rpc' && r.method === 'eth_call').map((r) => r.params && r.params[1]).filter((t) => t && typeof t === 'object' && t.blockHash).map((t) => t.blockHash)

console.log('one pinned block per answer')
{
  const wd = world('base')
  const sim = createSimulator({ data: siteData(), fetchImpl: wd.fetchImpl, env: ONE_NODE, now, log: () => {} })
  const r = await sim.run(inputOf(), { client: 'a' })
  const tags = new Set(callTags(wd))
  check('an answer with its sell-back and its sizes reads the head once: two header reads in all', r.status === 200 && heads(wd) === 2, `${heads(wd)} header reads`)
  check('...and every quote of it is read at that one block, by hash', tags.size === 1, JSON.stringify([...tags]))
  const q = r.body.quote
  check('...the block the answer names is the block its quotes were read at', q && q.block && Number.isSafeInteger(q.block.number) && [...tags][0] === q.block.hash, JSON.stringify(q && q.block))
  const wdOff = world('base')
  const off = createSimulator({ data: siteData(), fetchImpl: wdOff.fetchImpl, env: { ...ONE_NODE, STP_SHARE_HEAD: 'off' }, now, log: () => {} })
  const r2 = await off.run(inputOf(), { client: 'a' })
  // The shared head is read as a quote read its own: PIN_BEHIND under latest, a node not there yet asked again.
  const lag = world('base', { notYetOnce: 1 })
  const rl = await createSimulator({ data: siteData(), fetchImpl: lag.fetchImpl, env: ONE_NODE, now, log: () => {}, notYetPauseMs: 1 }).run(inputOf(), { client: 'lag' })
  check('a node not yet at the pinned block (null) is asked again, and the head is still read once for the answer', rl.status === 200 && heads(lag) === 3 && new Set(callTags(lag)).size === 1, `${heads(lag)} header reads`)
  check('STP_SHARE_HEAD=off: each quote reads its own head again, as before (the lever back)', r2.status === 200 && heads(wdOff) > 2, `${heads(wdOff)} header reads`)
  check('...and the answer is the same either way, but for when it was read', r2.body.outcome === r.body.outcome && r2.body.quote.amount_out_base_units === r.body.quote.amount_out_base_units, JSON.stringify([r.body.outcome, r2.body.outcome]))
}

console.log('a head shared within HEAD_REUSE_MS, never past it, never a failed one')
{
  let t = 0
  let reads = 0, fail = false
  const fake = async (url, init) => {
    const b = JSON.parse(init.body)
    reads++
    if (fail) return new Response('{}', { status: 502 })
    const n = b.params[0] === 'latest' ? 100 + Math.floor(t / 2000) : Number(BigInt(b.params[0]))
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { number: '0x' + n.toString(16), hash: '0x' + n.toString(16).padStart(64, '0'), baseFeePerGas: '0x10' } }), { status: 200 })
  }
  const h = createHeadReader({ now: () => t })
  const [a, b] = await Promise.all([h.pinned('base', fake, 'u'), h.pinned('base', fake, 'u')])
  check('the shared head is PIN_BEHIND (2) under latest, and names that very block', a.number === 98 && a.hash === '0x' + (98).toString(16).padStart(64, '0'), JSON.stringify({ n: a.number, h: a.hash }))
  check('...with the base fee its header gives', a.baseFee === 16n, String(a.baseFee))
  check('two answers at once share one read in flight', reads === 2 && a === b, JSON.stringify({ reads }))
  const noFee = await createHeadReader({ now: () => 0 }).pinned('x', async (u, init) => { const n = JSON.parse(init.body).params[0] === 'latest' ? 50 : 48; return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { number: '0x' + n.toString(16), hash: '0x' + n.toString(16).padStart(64, '0') } }), { status: 200 }) }, 'u')
  check('...and none made up when the header has none', noFee.baseFee === null, String(noFee.baseFee))
  t += HEAD_REUSE_MS - 1
  await h.pinned('base', fake, 'u')
  check('...a quote within HEAD_REUSE_MS takes it, with no read', reads === 2 && h.counts.shared === 2)
  t += 1
  const c = await h.pinned('base', fake, 'u')
  check('...at HEAD_REUSE_MS it is read again', reads === 4 && c.number === 98)
  t += 4000; fail = true
  let threw = false
  try { await h.pinned('base', fake, 'u') } catch (_) { threw = true }
  fail = false
  const d = await h.pinned('base', fake, 'u')
  check('a failed read is never handed on: the next caller reads again', threw && reads === 7 && d.number === 100, JSON.stringify({ reads, n: d.number }))
  check('a head is never shared past a clock that went back', (() => { t -= 10_000; return true })() && (h.pinned('base', fake, 'u'), reads === 8))
}

console.log('a quote being read is shared by a second answer, only when it is an answer')
{
  const wd = world('base')
  const sim = createSimulator({ data: siteData(), fetchImpl: wd.fetchImpl, env: { ...ONE_NODE, STP_SIZE_SEARCH: 'off' }, now, log: () => {} })
  const [x, y] = await Promise.all([sim.run(inputOf(), { client: 'x' }), sim.run(inputOf(), { client: 'y' })])
  const one = world('base')
  await createSimulator({ data: siteData(), fetchImpl: one.fetchImpl, env: { ...ONE_NODE, STP_SIZE_SEARCH: 'off' }, now, log: () => {} }).run(inputOf(), { client: 'x' })
  check('two answers at once for the same buy make the calls of one', x.status === 200 && y.status === 200 && wd.requests.length === one.requests.length && sim.counters.quotes_shared > 0, `${wd.requests.length} vs ${one.requests.length}`)
  const noFlag = (q) => JSON.stringify({ ...q, cached: null })
  check('...and give the same answer (the second says its quote was shared)', noFlag(x.body.quote) === noFlag(y.body.quote) && x.body.quote.cached !== y.body.quote.cached)
}

console.log('the sizes stop at their budget and say so')
{
  const asked = { usd: 100, result: 'ok', back: 99, impact: 0.001 }
  const seen = []
  const probe = async (usd) => { seen.push(usd); return { result: 'ok', back: usd * 0.99, impact: 0.001 } }
  const all = await sizesOf({ venue: 'aerodrome', asked, probe })
  check('with time left the search runs as before', all.max_fit.complete === true || all.max_fit.probes.length > 0)
  const firstTwo = seen.slice(0, 2).sort((a, b) => a - b)
  check('...the reference and the first probe up are both asked first, side by side', firstTwo[0] === 10 && firstTwo[1] === 400, JSON.stringify(seen))
  let left = 1
  const cut = await sizesOf({ venue: 'aerodrome', asked, probe, open: () => left-- > 0 })
  check('past the budget no new probe starts, and the answer says it is not complete', cut.max_fit.complete === false, JSON.stringify(cut.max_fit))
  const none = await sizesOf({ venue: 'aerodrome', asked, probe, open: () => false })
  check('...with no time at all, no probe, and no number made up', none.max_fit.complete === false && none.max_fit.probes.length === 0 && none.reference === null, JSON.stringify(none))
  // Two probes read side by side never both fit in one probe's room of the aggregator's budget.
  let calls = 0
  const agg = await sizesOf({ venue: 'kyberswap', asked, probe: async (usd) => { calls += 2; return { result: 'ok', back: usd * 0.99, impact: null, aggregatorCalls: 2 } } })
  check('the aggregator\'s budget holds with the two probes side by side', agg.max_fit.aggregator_calls <= 4 && calls <= 4, JSON.stringify({ calls, n: agg.max_fit.aggregator_calls }))
}

console.log('the hard deadline: typed, and nothing half made')
{
  check('the parts\' deadline is under a 10 s agent timeout, the hard one too', ANSWER_BUDGET_MS + HARD_GRACE_MS <= 9_000, String(ANSWER_BUDGET_MS + HARD_GRACE_MS))
  check('simulation_timeout is an error code of the closed list, and asks again later', ERROR_CODES.includes('simulation_timeout') && ACTION_OF.simulation_timeout === 'ask_again_later')
  const wd = world('base')
  // A passport that never comes: nothing a part's own deadline covers. Real time, a short budget.
  const sim = createSimulator({ data: siteData({ passport: () => new Promise(() => {}) }), fetchImpl: wd.fetchImpl, env: ONE_NODE, log: () => {}, budgetMs: 200 })
  const t0 = Date.now()
  const r = await sim.run(inputOf({ wallet: W }), { client: 'late', startedAt: t0 })
  const took = Date.now() - t0
  check('an answer past its deadline is counted timeout among the day\'s 5xx, a fault (apps/server-5xx-reasons.mjs)', taggedReason(r) === 'timeout', taggedReason(r))
  check('past the hard deadline: a 503 coded simulation_timeout, with Retry-After', r.status === 503 && r.body.code === 'simulation_timeout' && r.body.cause === 'simulation_timeout' && !('reason' in r.body) && r.body.error === SIMULATION_TIMEOUT && r.headers['retry-after'] === String(TIMEOUT_RETRY_S) && r.timedOut === true, JSON.stringify(r))
  check('...at the deadline, not after the part that hung', took >= 200 && took < 200 + HARD_GRACE_MS + 500, String(took))
  check('...and nothing half made: no outcome, no quote, no price, no dry run', !('outcome' in r.body) && !('quote' in r.body) && !('simulation' in r.body) && !('premium' in r.body))
  check('...counted', sim.counters.timeouts === 1)
  const fast = createSimulator({ data: siteData(), fetchImpl: world('base').fetchImpl, env: ONE_NODE, log: () => {}, budgetMs: 2000 })
  const ok = await fast.run(inputOf(), { client: 'ok', startedAt: Date.now() })
  check('an answer that finishes in time is never a timeout', ok.status === 200 && fast.counters.timeouts === 0)
  const bad = []
  for (const v of ['1999', '20001', '8s', '-1']) { try { budgetOf({ STP_SIMULATE_BUDGET_MS: v }) } catch (_) { bad.push(v) } }
  check('STP_SIMULATE_BUDGET_MS: 2000 to 20000 ms, anything else refused at start; unset is the default', bad.length === 4 && budgetOf({}) === ANSWER_BUDGET_MS && budgetOf({ STP_SIMULATE_BUDGET_MS: '6000' }) === 6000, JSON.stringify(bad))
}

console.log('every 503 of the server\'s own says why, in cause, never in reason')
{
  const wd = world('base')
  const busy = createSimulator({ data: siteData(), fetchImpl: wd.fetchImpl, env: ONE_NODE, now, log: () => {}, nodeAnswersPerMin: 1 })
  await busy.run(inputOf(), { client: 'b1' })
  const nb = await busy.run(inputOf({ usd: 30 }), { client: 'b2' })
  check('the minute\'s node answers spent: cause node_busy', nb.status === 503 && nb.body.error === NODE_BUSY && nb.body.cause === 'node_busy' && !('reason' in nb.body), JSON.stringify(nb.body))
  const un = await createSimulator({ data: siteData({ verdict: 'unavailable' }), fetchImpl: wd.fetchImpl, env: ONE_NODE, now, log: () => {} }).run(inputOf(), { client: 'u' })
  check('no list read: the verdict\'s own 503, passed on as verify gave it, with no cause', un.status === 503 && !('cause' in un.body), JSON.stringify(un.body))
  const rh = world('robinhood', { kyber: () => ({ status: 429, body: {} }) })
  const ab = await createSimulator({ data: siteData({ chain: 'robinhood' }), fetchImpl: rh.fetchImpl, env: { ...ONE_NODE, STP_UNISWAP_QUOTE: 'off' }, now, log: () => {} }).run(parseInput({ chain: 'robinhood', token: T, usd: 25 }).input, { client: 'k' })
  check('the aggregator busy with nothing else to answer: cause aggregator_busy', ab.status === 503 && ab.body.cause === 'aggregator_busy' && !('reason' in ab.body), JSON.stringify({ s: ab.status, b: ab.body }))
  check('the causes are one closed list', ['node_busy', 'aggregator_busy', 'simulation_timeout'].every((x) => BUSY_CAUSES.includes(x)) && BUSY_CAUSES.length === 3)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
