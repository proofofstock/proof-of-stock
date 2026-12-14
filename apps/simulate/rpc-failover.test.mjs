// apps/simulate/rpc-failover.test.mjs: a chain's JSON-RPC call moves to the next node only when the node itself failed
// (outside QA and audit, 05.12), and the chain's node list (scripts/stocks/onchain-pools.mjs rpcUrlsOf).
//
// Run: node apps/simulate/rpc-failover.test.mjs
import { nodeFailover, nodeFailure, NODE_COOLDOWN_MS, RETRY_TIMEOUT_MS, FIRST_TRY_TIMEOUT_MS, MAX_ANSWER_BYTES } from './rpc-failover.mjs'
import { rpcUrlsOf, rpcUrlOf, ONCHAIN } from '../../scripts/stocks/onchain-pools.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const A = 'https://a.example', B = 'https://b.example', C = 'https://c.example', OTHER = 'https://aggregator.example/x'
const ok = (result) => ({ status: 200, body: { jsonrpc: '2.0', id: 1, result } })
const err = (code, message) => ({ status: 200, body: { jsonrpc: '2.0', id: 1, error: { code, message } } })
/** A fake network: `plan[url]` is a list of answers given in turn (the last repeats); an Error is thrown. */
function net (plan) {
  const asked = []
  const fetchImpl = async (url, init) => {
    asked.push({ url, signal: init && init.signal })
    const list = plan[url] || [ok('0x0')]
    const a = list.length > 1 ? list.shift() : list[0]
    if (a instanceof Error) throw a
    if (a.raw != null) return { ok: true, status: 200, text: async () => a.raw }
    return { ok: a.status < 400, status: a.status, text: async () => JSON.stringify(a.body), json: async () => a.body }
  }
  return { fetchImpl, asked }
}
const post = (f, url = A) => f(url, { method: 'POST', body: '{}', signal: AbortSignal.timeout(60_000) }).then(async (r) => { const t = await r.text(); let body = null; try { body = JSON.parse(t) } catch (_) { body = { raw: t } } return { status: r.status, body } })

console.log('what is the node failing, and what is an answer')
{
  check('a result, even null, is an answer', nodeFailure({ result: '0x1' }) === null && nodeFailure({ result: null }) === null)
  check('a revert is an answer, whatever its code', nodeFailure({ error: { code: 3, message: 'execution reverted' } }) === null && nodeFailure({ error: { code: -32000, message: 'execution reverted: STF' } }) === null && nodeFailure({ error: { code: -32603, message: 'execution reverted' } }) === null)
  check('a gas answer is an answer', nodeFailure({ error: { code: -32000, message: 'gas required exceeds allowance (0)' } }) === null && nodeFailure({ error: { code: -32000, message: 'insufficient funds for gas * price + value' } }) === null)
  check('invalid params is ours, not the node\'s, even when it says "not supported"', nodeFailure({ error: { code: -32602, message: 'invalid argument 0' } }) === null && nodeFailure({ error: { code: -32602, message: 'invalid argument 1: block tag not supported' } }) === null)
  check('an unknown -32000 is an answer: never another node until one says what we would like', nodeFailure({ error: { code: -32000, message: 'nonce too low' } }) === null)
  check('limit exceeded, internal error, method not found: the node', ['node_error', 'node_error', 'node_error'].join() === [nodeFailure({ error: { code: -32005, message: 'x' } }), nodeFailure({ error: { code: -32603, message: 'boom' } }), nodeFailure({ error: { code: -32601, message: 'eth_simulateV1' } })].join())
  check('a -32000 that says rate limit, busy, header not found or a missing method: the node', ['over rate limit', 'server busy, try later', 'header not found', 'the method eth_simulateV1 does not exist/is not available', 'request timed out'].every((m) => nodeFailure({ error: { code: -32000, message: m } }) === 'node_error'))
  check('no result and no error, or not an object: the node', nodeFailure({ jsonrpc: '2.0', id: 1 }) === 'no_result' && nodeFailure(null) === 'not_json_rpc' && nodeFailure('x') === 'not_json_rpc')
}

console.log('the next node, only when the node failed')
{
  const cooling = new Map()
  let t = 1000
  const n = net({ [A]: [{ status: 429, body: {} }], [B]: [ok('0xb')] })
  const f = nodeFailover(n.fetchImpl, [A, B], { now: () => t, cooling })
  const r = await post(f)
  check('a 429 from the first node: the second answers, as it answered', r.status === 200 && r.body.result === '0xb' && n.asked.map((x) => x.url).join() === [A, B].join())
  check('...the retry has a timeout of its own, not the spent signal of the first try', n.asked[1].signal && n.asked[1].signal !== n.asked[0].signal)
  check('...and the first node cools down', cooling.get(A) === 1000 + NODE_COOLDOWN_MS && !cooling.has(B))
  n.asked.length = 0
  t += 1000
  await post(f)
  check('while it cools, the next call asks the second node first', n.asked[0].url === B && n.asked.length === 1)
  n.asked.length = 0
  t += NODE_COOLDOWN_MS
  await post(f)
  check('after the cool-down the first node is asked first again', n.asked[0].url === A)

  for (const [what, a] of [['an HTTP 429 whose body reads like an answer', { status: 429, body: { jsonrpc: '2.0', id: 1, result: '0xa' } }], ['a thrown fetch', new Error('ECONNRESET')], ['a 503', { status: 503, body: {} }], ['an answer that is not JSON', { raw: '<html>bad gateway</html>' }], ['a JSON-RPC limit error', err(-32005, 'limit exceeded')], ['header not found', err(-32000, 'header not found')]]) {
    const m = net({ [A]: [a], [B]: [ok('0xb')] })
    const g = nodeFailover(m.fetchImpl, [A, B], { cooling: new Map() })
    const s = await post(g)
    check(`${what} moves the call`, s.body.result === '0xb' && m.asked.length === 2)
  }
  for (const [what, a] of [['a revert', err(3, 'execution reverted')], ['a gas answer', err(-32000, 'gas required exceeds allowance (0)')], ['a result', ok('0xa')]]) {
    const m = net({ [A]: [a], [B]: [ok('0xb')] })
    const g = nodeFailover(m.fetchImpl, [A, B], { cooling: new Map() })
    const s = await post(g)
    check(`${what} is the answer: the second node is never asked`, m.asked.length === 1 && JSON.stringify(s.body) === JSON.stringify(a.body))
  }
}

console.log('when every node fails, and what is not ours')
{
  const m = net({ [A]: [{ status: 429, body: {} }], [B]: [err(-32603, 'internal')], [C]: [{ status: 502, body: { x: 1 } }] })
  const g = nodeFailover(m.fetchImpl, [A, B, C], { cooling: new Map() })
  const r = await g(A, { method: 'POST', body: '{}' })
  check('every node failing: the caller gets the last failure, as one node would have given it', r.status === 502 && !r.ok && m.asked.length === 3)
  const thrown = net({ [A]: [new Error('one')], [B]: [new Error('two')] })
  let e = null
  try { await nodeFailover(thrown.fetchImpl, [A, B], { cooling: new Map() })(A, {}) } catch (x) { e = x }
  check('...a thrown error last: it is thrown', e && e.message === 'two')
  const o = net({})
  const h = nodeFailover(o.fetchImpl, [A, B], { cooling: new Map() })
  await h(OTHER, {}); await h(B, {})
  check('a URL that is not the chain\'s first goes straight through, once', o.asked.map((x) => x.url).join() === [OTHER, B].join())
  const single = net({ [A]: [{ status: 429, body: {} }, ok('0x1')] })
  const one = nodeFailover(single.fetchImpl, [A, A], { cooling: new Map() })
  const sig = AbortSignal.timeout(60_000)
  const s1 = await one(A, { signal: sig })
  const s1b = await one(A, { signal: sig })
  check('one node: asked once a call, nothing moved, its failure and its answer passed on as they came, with the caller\'s own signal', s1.status === 429 && (await s1b.json()).result === '0x1' && single.asked.map((x) => x.url).join() === [A, A].join() && single.asked.every((x) => x.signal === sig))
  const none = net({})
  await nodeFailover(none.fetchImpl, [])(A, {})
  check('...and no node at all: the call goes straight through', none.asked.map((x) => x.url).join() === A)
  const bigOne = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x' + 'ab'.repeat(600) }) })
  let capErr = null
  try { await nodeFailover(bigOne, [A], { maxAnswerBytes: 1_000 })(A, {}) } catch (x) { capErr = x }
  check('one node: an answer past the size cap is refused too, never held whole (outside audit, 09.12)', capErr && capErr.message === 'answer_too_large')
  const sw = []
  const s2 = net({ [A]: [{ status: 429, body: {} }], [B]: [ok('0x1')] })
  await nodeFailover(s2.fetchImpl, [A, B], { cooling: new Map(), onSwitch: (from, to, why) => sw.push([from, to, why].join(' ')) })(A, {})
  check('a switch is reported, from where to where and why', sw.join() === `${A} ${B} http_429`, sw.join())
  check('a retry waits at most RETRY_TIMEOUT_MS, under the default RPC timeouts', RETRY_TIMEOUT_MS <= 10_000)
}

console.log('the caller giving up, and what is let go (outside review, 05.12)')
{
  const ac = new AbortController()
  const cooling = new Map()
  const aborting = { asked: [] }
  const fi = async (url, init) => { aborting.asked.push(url); ac.abort(); const e = new Error('aborted'); e.name = 'AbortError'; throw e }
  let e = null
  try { await nodeFailover(fi, [A, B], { cooling })(A, { signal: ac.signal }) } catch (x) { e = x }
  check('the caller aborted: its abort is thrown, no other node is asked, no node is cooled', e && e.name === 'AbortError' && aborting.asked.join() === A && cooling.size === 0, JSON.stringify([e && e.name, aborting.asked, cooling.size]))
  const ac2 = new AbortController()
  const seen = []
  const n2 = net({ [A]: [{ status: 503, body: {} }], [B]: [ok('0xb')] })
  await nodeFailover(async (u, init) => { seen.push(init.signal); return n2.fetchImpl(u, init) }, [A, B], { cooling: new Map() })(A, { signal: ac2.signal })
  ac2.abort()
  check('...a retry\'s own timeout still follows the caller\'s signal', seen[1] && seen[1] !== ac2.signal && seen[1].aborted === true)
  const cancelled = []
  const body = (tag) => ({ cancel: async () => { cancelled.push(tag) } })
  const fb = async (u) => u === A ? { ok: false, status: 429, body: body('A') } : u === B ? { ok: false, status: 503, body: body('B') } : { ok: true, status: 200, text: async () => JSON.stringify({ result: '0xc' }) }
  const rr = await nodeFailover(fb, [A, B, C], { cooling: new Map() })(A, {})
  check('the failed answers\' bodies are let go once another answers', (await rr.json()).result === '0xc' && cancelled.sort().join() === 'A,B', cancelled.join())
  cancelled.length = 0
  const fl = async (u) => ({ ok: false, status: u === A ? 429 : 503, body: body(u === A ? 'A' : 'B') })
  const rl = await nodeFailover(fl, [A, B], { cooling: new Map() })(A, {})
  check('...and the last failure, which the caller gets, is not', rl.status === 503 && cancelled.join() === 'A', cancelled.join())
  let ne = null
  try { await nodeFailover(async () => undefined, [A, B], { cooling: new Map() })(A, {}) } catch (x) { ne = x }
  check('a fetch that gives nothing is a failure the caller can see, never undefined', ne && ne.message === 'no_response')
  check('revert data is the contract\'s answer, whatever its reason says', nodeFailure({ error: { code: -32000, message: 'Pool temporarily unavailable', data: '0x08c379a0' + '0'.repeat(64) } }) === null && nodeFailure({ error: { code: -32000, message: 'temporarily unavailable', data: 'none' } }) === 'node_error')
  check('a revert whose reason reads like a busy node is still an answer', nodeFailure({ error: { code: 3, message: 'execution reverted: pool busy' } }) === null && nodeFailure({ error: { code: -32000, message: 'execution reverted: capacity reached' } }) === null)
}

console.log('a node that hangs, and an answer too large (outside audit, 09.12)')
{
  // AbortSignal.timeout's timers do not hold the process open (the server does): this one does, for this section.
  const keep = setInterval(() => {}, 1_000)
  // A node that hangs: it answers only when the signal it was handed aborts (at once if it already has, as fetch does),
  // with that signal's kind of error.
  const hang = (u, init) => new Promise((_, rej) => {
    const s = init && init.signal
    const out = () => { const x = new Error('aborted'); x.name = s.reason && s.reason.name === 'TimeoutError' ? 'TimeoutError' : 'AbortError'; rej(x) }
    if (s && s.aborted) out(); else if (s) s.addEventListener('abort', out, { once: true })
  })
  const answer = (result) => ({ ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: '2.0', id: 1, result }) })
  const hc = new Map(), hAsked = []
  const hf = async (u, init) => { hAsked.push(u); return u === A ? hang(u, init) : answer('0xb') }
  const t0 = Date.now()
  let hr = null
  try { hr = await nodeFailover(hf, [A, B], { cooling: hc, firstTryMs: 50 })(A, { signal: AbortSignal.timeout(500) }) } catch (_) { /* told below */ }
  check('a first node that hangs: the failover\'s own time runs out first, and the next node answers within the caller\'s time', hr && (await hr.json()).result === '0xb' && hAsked.join() === [A, B].join() && Date.now() - t0 < 1_500, JSON.stringify([hAsked, Date.now() - t0]))
  check('...and the hung node is cooled', hc.get(A) > Date.now())
  check('the first try\'s own time is shorter than the callers\' 5 s, so a hang leaves time for the next node', FIRST_TRY_TIMEOUT_MS < 5_000)
  const tc = new Map()
  let te = null
  try { await nodeFailover(async (u, init) => hang(u, init), [A, B], { cooling: tc, firstTryMs: 5_000 })(A, { signal: AbortSignal.timeout(50) }) } catch (x) { te = x }
  check('the caller\'s own time runs out while a node holds the call: thrown, and that node is cooled, so the next call asks another first', te && tc.get(A) > Date.now() && !tc.has(B), JSON.stringify([te && te.name, [...tc.keys()]]))
  const xc = new Map(), ac3 = new AbortController()
  let xe = null
  setTimeout(() => ac3.abort(), 30)
  try { await nodeFailover(async (u, init) => hang(u, init), [A, B], { cooling: xc, firstTryMs: 5_000 })(A, { signal: ac3.signal }) } catch (x) { xe = x }
  check('...but a cancellation by the caller cools nothing', xe && xe.name === 'AbortError' && xc.size === 0, JSON.stringify([xe && xe.name, xc.size]))

  const big = { jsonrpc: '2.0', id: 1, result: '0x' + 'ab'.repeat(600) }
  const bAsked = []
  const bf = async (u) => { bAsked.push(u); return u === A ? { ok: true, status: 200, text: async () => JSON.stringify(big) } : answer('0xb') }
  const br = await nodeFailover(bf, [A, B], { cooling: new Map(), maxAnswerBytes: 1_000 })(A, {})
  check('an answer past the size cap is the node failing: never held whole, the next node asked', (await br.json()).result === '0xb' && bAsked.join() === [A, B].join())
  const sAsked = []
  const sf = async (u) => { sAsked.push(u); return new Response(JSON.stringify(u === A ? big : { jsonrpc: '2.0', id: 1, result: '0xb' }), { status: 200 }) }
  const sr = await nodeFailover(sf, [A, B], { cooling: new Map(), maxAnswerBytes: 1_000 })(A, {})
  check('...a streamed answer too, cut off at the cap', (await sr.json()).result === '0xb' && sAsked.join() === [A, B].join())
  const under = await nodeFailover(sf, [A, B], { cooling: new Map(), maxAnswerBytes: 10_000 })(A, {})
  check('...and one under the cap is read whole, as it came', (await under.json()).result === big.result)
  check('the default cap is a few megabytes, more than any answer the site asks for', MAX_ANSWER_BYTES >= 1024 * 1024 && MAX_ANSWER_BYTES <= 16 * 1024 * 1024)

  // The caller's own time for the call, said in init.firstTryMs: the first try ends before the caller's timeout.
  const kc = new Map(), kAsked = []
  const kf = async (u, init) => { kAsked.push([u, 'firstTryMs' in init]); return u === A ? hang(u, init) : answer('0xb') }
  let kr = null
  try { kr = await nodeFailover(kf, [A, B], { cooling: kc, firstTryMs: 60_000 })(A, { signal: AbortSignal.timeout(500), firstTryMs: 50 }) } catch (_) { /* told below */ }
  check('a caller that says its own time: the first try gets it, a hang still moves on before the caller\'s timeout', kr && (await kr.json()).result === '0xb' && kAsked.map((x) => x[0]).join() === [A, B].join(), JSON.stringify(kAsked))
  check('...and the hint is not handed on to the fetch', kAsked.every((x) => x[1] === false))

  // A node that is slow but answers, inside a reading bound to it: no next node, so the caller's whole time is its own.
  const slow = (ms, result) => (u, init) => new Promise((resolve, rej) => {
    const s = init && init.signal
    const tm = setTimeout(() => resolve(answer(result)), ms)
    const out = () => { clearTimeout(tm); const x = new Error('aborted'); x.name = s.reason && s.reason.name === 'TimeoutError' ? 'TimeoutError' : 'AbortError'; rej(x) }
    if (s && s.aborted) out(); else if (s) s.addEventListener('abort', out, { once: true })
  })
  let sCall = 0
  const slowF = async (u, init) => (++sCall === 1 ? answer('0xa1') : slow(200, '0xa2')(u, init))
  const sb = nodeFailover(slowF, [A, B], { cooling: new Map(), firstTryMs: 60_000 }).bound()
  await sb(A, { signal: AbortSignal.timeout(5_000), firstTryMs: 30 })
  let slowR = null, sErr = null
  try { slowR = await sb(A, { signal: AbortSignal.timeout(5_000), firstTryMs: 30 }) } catch (x) { sErr = x }
  check('a reading bound to its node: a slow answer within the caller\'s time is taken, not cut at the first try\'s share', slowR && (await slowR.json()).result === '0xa2', String(sErr && sErr.name))

  // The hint never reaches the fetch on the paths that do not fail over: another URL, one node, no node.
  const seenHint = []
  const hf2 = async (u, init) => { seenHint.push('firstTryMs' in init); return answer('0x1') }
  await nodeFailover(hf2, [A, B], { cooling: new Map() })(OTHER, { firstTryMs: 10 })
  await nodeFailover(hf2, [A])(A, { firstTryMs: 10 })
  await nodeFailover(hf2, [])(A, { firstTryMs: 10 })
  check('...nor on a URL that is not the chain\'s, with one node, or with none', seenHint.length === 3 && seenHint.every((x) => x === false), JSON.stringify(seenHint))
  clearInterval(keep)
}

console.log('one reading, one node (outside audit, 09.12)')
{
  // A reading of several calls (a block pinned, then read in chunks) is one node's: once a node answered, the reading's
  // later calls go to it alone, and its failure fails the reading rather than moving.
  const n = net({ [A]: [ok('0xa1'), { status: 503, body: {} }, ok('0xa3')], [B]: [ok('0xb')] })
  const f = nodeFailover(n.fetchImpl, [A, B], { cooling: new Map() })
  const r = f.bound()
  const a1 = await post(r), a2 = await post(r)
  check('a node answered the reading\'s first call: its later failure is the reading\'s, the next node is never asked', a1.body.result === '0xa1' && a2.status === 503 && n.asked.map((x) => x.url).join() === [A, A].join(), JSON.stringify(n.asked.map((x) => x.url)))
  const m = net({ [A]: [{ status: 429, body: {} }], [B]: [ok('0xb1'), ok('0xb2')] })
  const g = nodeFailover(m.fetchImpl, [A, B], { cooling: new Map() }).bound()
  const b1 = await post(g), b2 = await post(g)
  check('the first call moved to the next node: the whole reading stays there, the first node not asked again', b1.body.result === '0xb1' && b2.body.result === '0xb2' && m.asked.map((x) => x.url).join() === [A, B, B].join(), JSON.stringify(m.asked.map((x) => x.url)))
  const p = net({ [A]: [ok('0xa1'), { status: 503, body: {} }], [B]: [ok('0xb')] })
  const h = nodeFailover(p.fetchImpl, [A, B], { cooling: new Map() })
  await post(h.bound()); const free = await post(h)
  check('...while the plain fetch, outside a reading, still moves on', free.body.result === '0xb')
  const two = nodeFailover(net({}).fetchImpl, [A, B], { cooling: new Map() })
  check('each reading is its own: a new bound() starts free', two.bound() !== two.bound())
  // bound(node): a reading that reuses another reading's block starts on that node (stock-peg PIN_REUSE_MS, 14.12).
  const q = net({ [A]: [ok('0xa')], [B]: [{ status: 503, body: {} }, ok('0xb')] })
  const qf = nodeFailover(q.fetchImpl, [A, B], { cooling: new Map() })
  const qb = qf.bound(B)
  check('bound(node): the reading starts on that node and names it, and its failure there is the reading\'s, never a move', qb.node() === B && (await post(qb)).status === 503 && q.asked.map((x) => x.url).join() === B)
  const qa = qf.bound()
  check('...a reading bound to no node names none until one answered, then that one', qa.node() === null && (await post(qa)).body.result === '0xa' && qa.node() === A)
  check('...a node not in the list binds nothing', qf.bound('https://elsewhere.test').node() === null)
  const single = nodeFailover(net({}).fetchImpl, [A])
  check('one node or none: bound() is the plain fetch', single.bound() === single && nodeFailover(net({}).fetchImpl, []).bound)
  check('...one node names it, none names nothing (a reused block then stays on the one node there is)', single.node?.() === A && single.bound().node?.() === A && nodeFailover(net({}).fetchImpl, []).node === undefined)
}

console.log('the chain\'s nodes')
{
  // A dry run with a wallet tells the node the buyer's address: no node the host did not name is ever on the list.
  check('Base: the public node alone, no built-in second node of another operator', rpcUrlsOf('base', {}).join() === 'https://mainnet.base.org' && ONCHAIN.base.fallback.length === 0, rpcUrlsOf('base', {}).join())
  check('Robinhood Chain: one node unless the host names more (none public is known)', rpcUrlsOf('robinhood', {}).join() === 'https://rpc.mainnet.chain.robinhood.com' && ONCHAIN.robinhood.fallback.length === 0)
  const keyed = 'https://base-mainnet.example/v1/k'
  check('a custom node alone: the public node is not put behind it', rpcUrlsOf('base', { STP_RPC_BASE: keyed }).join() === keyed && rpcUrlOf('base', { STP_RPC_BASE: keyed }).url === keyed)
  check('...and the host\'s fallbacks after it, in their order, nothing more', rpcUrlsOf('base', { STP_RPC_BASE: keyed, STP_RPC_BASE_FALLBACK: 'https://b2.example,https://b3.example' }).join() === [keyed, 'https://b2.example', 'https://b3.example'].join())
  check('STP_RPC_<CHAIN>_FALLBACK adds nodes in its order, https only, no duplicates', rpcUrlsOf('robinhood', { STP_RPC_ROBINHOOD_FALLBACK: ' https://r2.example , http://plain.example, https://r2.example,https://rpc.mainnet.chain.robinhood.com' }).join() === ['https://rpc.mainnet.chain.robinhood.com', 'https://r2.example'].join())
  check('"off" keeps the chain on its one node, in any case', rpcUrlsOf('base', { STP_RPC_BASE_FALLBACK: 'off' }).join() === 'https://mainnet.base.org' && rpcUrlsOf('base', { STP_RPC_BASE_FALLBACK: ' OFF ' }).join() === 'https://mainnet.base.org' && rpcUrlsOf('base', { STP_RPC_BASE: keyed, STP_RPC_BASE_FALLBACK: 'off' }).join() === keyed)
  check('a chain it does not know has no nodes', rpcUrlsOf('solana', {}).length === 0)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
