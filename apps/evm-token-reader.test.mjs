// apps/evm-token-reader.test.mjs: code and symbol of many addresses from free nodes. An address no node answered for is
// left out, never "no contract". Fake nodes only.
//
// Run: node apps/evm-token-reader.test.mjs
import { readTokenFacts, TOKENS_PER_BATCH, BSC_NODES, RUN_MAX_MS } from './evm-token-reader.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const addr = (n) => '0x' + n.toString(16).padStart(40, '0')
const word = (n) => n.toString(16).padStart(64, '0')
const abi = (s) => '0x' + word(32) + word(Buffer.byteLength(s)) + Buffer.from(s).toString('hex').padEnd(64, '0')
const nodes = ['a', 'b', 'c'].map((n) => ({ url: `https://${n}.example`, paceMs: 1 }))
/** Nodes that answer as `on[host](calls)` says; the default answers every call for an EXAx token. */
const net = (on = {}) => {
  const asked = []
  const answer = (c) => ({ jsonrpc: '2.0', id: c.id, result: c.method === 'eth_chainId' ? '0x38' : c.method === 'eth_getCode' ? '0x6001' : abi('EXAx') })
  const f = async (url, o) => {
    const host = new URL(url).host.split('.')[0], calls = JSON.parse(o.body)
    asked.push({ host, calls, redirect: o.redirect })
    const r = on[host] ? on[host](calls, answer) : calls.map(answer)
    return r instanceof Response ? r : new Response(JSON.stringify(r))
  }
  f.asked = asked
  return f
}
const sleeps = []
const read = (fetchImpl, addresses, o = {}) => readTokenFacts({ fetchImpl, chainId: 56, addresses, nodes, sleep: async (ms) => { sleeps.push(ms) }, ...o })

{
  const f = net(), list = Array.from({ length: TOKENS_PER_BATCH * 2 + 1 }, (_, i) => addr(i + 1))
  const out = await read(f, list)
  check('every address is read, in batches, each to the next node', out.size === list.length && f.asked.map((x) => x.host).join() === 'a,b,c' && f.asked[0].calls.length === 1 + 2 * TOKENS_PER_BATCH)
  check('a fact: the contract is there and its symbol', out.get(addr(1)).exists === true && out.get(addr(1)).symbol === 'EXAx')
  check('each batch waits its node\'s pace, and no redirect is followed', sleeps.length >= 3 && f.asked.every((x) => x.redirect === 'error'))
  let t = 0
  const slow = net(), cut = await read(slow, list, { clock: () => { t += RUN_MAX_MS / 2; return t } })
  check('a run past its time begins no other batch: what is left is unread, never "no contract"', slow.asked.length === 1 && cut.size === TOKENS_PER_BATCH, slow.asked.length)
  const g = net()
  await read(g, [addr(1)], { start: 1 })
  check('a run may begin at another node', g.asked[0].host === 'b')
}
{
  const swap = (id, over) => (calls, answer) => calls.map((c) => (c.id === id ? { jsonrpc: '2.0', id: c.id, ...over } : answer(c)))
  const empty = await read(net({ a: swap(1, { result: '0x' }) }), [addr(1)])
  check('an empty code, said by a node on this chain, is no contract', empty.get(addr(1)).exists === false)
  const noCode = net({ a: swap(1, { error: { code: -32000, message: 'limit' } }) })
  check('a code read without an answer hands the batch to the next node', (await read(noCode, [addr(1)])).get(addr(1))?.exists === true && noCode.asked.map((x) => x.host).join() === 'a,b')
  const other = net({ a: swap(0, { result: '0x1' }) })
  check('a node on another chain is not believed', (await read(other, [addr(1)])).size === 1 && other.asked.length === 2)
  const noSym = await read(net({ a: swap(2, { error: { code: 3, message: 'reverted' } }) }), [addr(1)])
  check('a symbol that could not be read is null beside the code', noSym.get(addr(1)).exists === true && noSym.get(addr(1)).symbol === null)
  const down = () => new Response('busy', { status: 429 })
  const all = net({ a: down, b: down, c: () => { throw new Error('gone') } })
  check('an address no node answered for is left out, never "no contract"', (await read(all, [addr(1)])).size === 0)
  const one = net({ a: down })
  await read(one, Array.from({ length: TOKENS_PER_BATCH * 12 }, (_, i) => addr(i + 1)))
  check('a node that keeps failing is left out of the rest of the run', one.asked.filter((x) => x.host === 'a').length === 3)
}
{
  const f = net(), batches = []
  const out = await read(f, Array.from({ length: TOKENS_PER_BATCH + 1 }, (_, i) => addr(i + 1)), { without: ['https://a.example'], onFacts: (m) => batches.push(m.size) })
  check('a node left out is never asked, and each fact names the node that gave it', f.asked.map((x) => x.host).join() === 'b,c' && out.get(addr(1)).by === 'https://b.example')
  const g = net()
  await read(g, [addr(1)], { start: 1, without: ['https://b.example', 'https://a.example'] })
  await read(g, [addr(1)], { without: ['https://a.example', 'https://b.example', 'https://c.example'] })
  await read(g, [addr(1)], { start: 2, without: ['https://a.example'] })
  check('several left out: the next of the list is asked, or nobody', g.asked.map((x) => x.host).join() === 'c,c', g.asked.map((x) => x.host).join())
  check('the facts are handed over batch by batch', batches.join() === `${TOKENS_PER_BATCH},1`)
}
check('the nodes are free and carry no key', BSC_NODES.length >= 3 && BSC_NODES.every((n) => /^https:\/\/[a-z0-9.-]+(\/[a-z]+)?$/.test(n.url) && n.paceMs >= 250) && new Set(BSC_NODES.map((n) => new URL(n.url).host)).size === BSC_NODES.length)

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
