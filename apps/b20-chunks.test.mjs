// apps/b20-chunks.test.mjs: the B20 reads' chunks (apps/b20-chunks.mjs) through multicallAt (apps/b20-reader.mjs),
// against a synthetic node that counts the calls in each aggregate3 and refuses a chunk past its own cap. A chunk
// refused for its size is asked again as two halves at the same block, each once; any other refusal, a rate limit
// among them, is not halved.
//
// No outside call is made: the node is a function in this file.
//
// Run: node apps/b20-chunks.test.mjs
import { multicallAt } from './b20-reader.mjs'
import { CHUNK, chunksOf, sizeRefusal, isSizeRefused, runSplitting } from './b20-chunks.mjs'
import { encodeAggregate3Result } from '../scripts/stocks/onchain-pools.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
  stopAtExpect(l)
}

const URL_ = 'http://rpc-a.test'
const HASH = '0x' + '11'.repeat(32)
const WORD = '0x' + '00'.repeat(31) + '01'
const callsOf = (n) => Array.from({ length: n }, (_, i) => ({ to: '0x' + (i + 1).toString(16).padStart(40, '0'), data: '0x12345678' }))

/**
 * A node that answers aggregate3 with one word per call, up to `cap` calls; past it, `refuse` (an HTTP status or a
 * JSON-RPC error object). It records each eth_call's count of calls and the block it was asked at.
 */
function node ({ cap = Infinity, refuse = { status: 413 } } = {}) {
  const asked = []
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body)
    const data = body.params[0].data
    // aggregate3(Call3[]): selector, offset word, then the array's length word.
    const n = Number(BigInt('0x' + data.slice(2 + 8 + 64, 2 + 8 + 128)))
    asked.push({ n, block: body.params[1]?.blockHash })
    if (n > cap) {
      if (refuse.status) return { ok: false, status: refuse.status, json: async () => ({}) }
      return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: refuse.error }) }
    }
    return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result: encodeAggregate3Result(Array.from({ length: n }, () => ({ success: true, data: WORD }))) }) }
  }
  return { fetchImpl, asked }
}

console.log('the chunk')
{
  check('a chunk is a thousand calls', CHUNK === 1000)
  check('chunksOf cuts in order, the last one short', JSON.stringify(chunksOf([1, 2, 3, 4, 5], 2)) === '[[1,2],[3,4],[5]]')
  const a = node()
  const r = await multicallAt(a.fetchImpl, URL_, callsOf(2500), HASH)
  check('2,500 calls are three eth_calls of 1000, 1000 and 500, all at the one block', JSON.stringify(a.asked.map((x) => x.n)) === '[1000,1000,500]' && a.asked.every((x) => x.block === HASH) && r.length === 2500, JSON.stringify(a.asked.map((x) => x.n)))
}

console.log('a chunk refused for its size is halved, once')
{
  const words = (m) => ({ error: { code: -32000, message: m } })
  check('an HTTP 413 is a size refusal', sizeRefusal(413, null) && !sizeRefusal(503, null) && !sizeRefusal(429, null))
  check('gas and size words are a size refusal', sizeRefusal(null, { message: 'gas required exceeds allowance' }) && sizeRefusal(null, { message: 'response size exceeded' }) && sizeRefusal(null, { message: 'request entity too large' }))
  check('a rate limit is no size refusal, whatever its words', !sizeRefusal(null, { message: 'rate limit exceeded' }) && !sizeRefusal(null, { message: 'too many requests, limit exceeded' }) && !sizeRefusal(null, { message: 'execution reverted' }))
  check('a per-second limit is no size refusal, though it says "exceeded the limit"', sizeRefusal(null, { message: 'exceeded the limit' }) && !sizeRefusal(null, { message: 'exceeded the limit of 25 requests per second' }) && !sizeRefusal(null, { message: 'exceeds max of 10 per second' }) && !sizeRefusal(null, { message: 'exceeded the limit: 300 request per minute' }))
  check('a failure is a size refusal by its fixed detail only', isSizeRefused({ detail: 'drpc.org:size' }) && isSizeRefused({ detail: 'publicnode.com:413' }) && !isSizeRefused({ detail: 'drpc.org:429' }) && !isSizeRefused({ detail: null }))

  // A node that took 1000 lowers its cap to 600: each 1000 is refused once, then read as two halves of 500.
  for (const [label, refuse] of [['an HTTP 413', { status: 413 }], ['a gas error', words('gas required exceeds allowance (25000000)')]]) {
    const b = node({ cap: 600, refuse })
    let r = []
    try { r = await multicallAt(b.fetchImpl, URL_, callsOf(2500), HASH) } catch (_) {}
    const sizes = b.asked.map((x) => x.n).sort((x, y) => x - y)
    check(`${label} on a 1000-call chunk: its halves are read, the answers whole and in order`, r.length === 2500 && r.every((x) => x.success && x.data === WORD) && JSON.stringify(sizes) === '[500,500,500,500,500,1000,1000]' && b.asked.every((x) => x.block === HASH), JSON.stringify(sizes))
  }
  // Order is kept across the split: the answer of call k is call k's.
  {
    const seen = []
    const out = await runSplitting([0, 1, 2, 3, 4], async (p) => { seen.push(p.length); if (p.length > 3) throw Object.assign(new Error('rpc_error'), { detail: 'x:size' }); return p.map((k) => k * 10) })
    check('the halves join in order', JSON.stringify(out) === '[0,10,20,30,40]' && JSON.stringify(seen) === '[5,3,2]', JSON.stringify(seen))
  }
  // A half refused again fails the read: halved once, never down to one call at a time.
  {
    const c = node({ cap: 100, refuse: { status: 413 } })
    let threw = null
    try { await multicallAt(c.fetchImpl, URL_, callsOf(1000), HASH) } catch (e) { threw = e }
    check('a half refused again fails the read, after one split: three calls, not a cascade', threw && threw.code === 'rpc_http' && c.asked.length <= 3 && c.asked.every((x) => x.n >= 500), JSON.stringify(c.asked.map((x) => x.n)))
  }
  // A size refusal is not asked again whole: the same chunk would be refused again.
  {
    const d = node({ cap: 600, refuse: { status: 413 } })
    await multicallAt(d.fetchImpl, URL_, callsOf(1000), HASH)
    check('a chunk refused for its size is not asked again whole', d.asked.filter((x) => x.n === 1000).length === 1, JSON.stringify(d.asked.map((x) => x.n)))
  }
  // A rate limit is not halved: two halves would be two more calls at a node that asked for fewer.
  {
    const e = node({ cap: 600, refuse: words('rate limit exceeded') })
    let threw = null
    try { await multicallAt(e.fetchImpl, URL_, callsOf(1000), HASH) } catch (x) { threw = x }
    check('a rate-limit error is not halved', threw && e.asked.every((x) => x.n === 1000), JSON.stringify(e.asked.map((x) => x.n)))
  }
  // The provider's text never travels: the failure carries a fixed word.
  {
    const f = node({ cap: 100, refuse: words('gas limit exceeded for 0x' + 'ab'.repeat(20)) })
    let threw = null
    try { await multicallAt(f.fetchImpl, URL_, callsOf(400), HASH) } catch (x) { threw = x }
    check('a size refusal is journaled as a fixed word, never the provider text', threw && threw.message === 'rpc_error' && !String(threw.detail).includes('ab'.repeat(20)) && /size$/.test(String(threw.detail)), String(threw && threw.detail))
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
