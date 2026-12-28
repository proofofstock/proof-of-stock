// @ts-check
// apps/solana-mint-reader.test.mjs: many mints from free nodes. An address no node answered for is left out, never "no
// mint". Fake nodes and made-up mints only.
//
// Run: node apps/solana-mint-reader.test.mjs
import { readMints, SOLANA_NODES, ACCOUNTS_PER_CALL, RUN_MAX_MS } from './solana-mint-reader.mjs'
import { TOKEN_2022_PROGRAM } from '../evm/core/stocks/token-2022.mjs'
import { mintBytes, keyOf } from '../scripts/lib/test-mint.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'

let passed = 0, failed = 0
const check = (/** @type {string} */ label, /** @type {unknown} */ cond, /** @type {unknown} */ detail = '') => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + String(detail).slice(0, 300) : '')
  console.log(line); stopAtExpect(line)
}
const nodes = [{ url: 'https://a.example', paceMs: 1, max: 100 }, { url: 'https://b.example', paceMs: 2, max: 4 }, { url: 'https://c.example', paceMs: 3, max: 10 }]
const account = (/** @type {Buffer} */ b, owner = TOKEN_2022_PROGRAM) => ({ data: [b.toString('base64'), 'base64'], executable: false, lamports: 1, owner, rentEpoch: 0, space: b.length })
/** Nodes that answer as `on[host](addresses, body)` says; the default gives each address a mint of its own. @param {Record<string, (keys: string[], body: any) => any>} on */
const net = (on = {}) => {
  /** @type {Array<{ host: string, n: number, redirect: unknown, params: any }>} */
  const asked = []
  const f = async (/** @type {any} */ url, /** @type {any} */ o) => {
    const host = new URL(url).host.split('.')[0], { params } = JSON.parse(o.body), keys = params[0]
    asked.push({ host, n: keys.length, redirect: o.redirect, params: params[1] })
    const body = { jsonrpc: '2.0', id: 1, result: { context: { slot: 500 }, value: keys.map((/** @type {string} */ k) => account(mintBytes(k))) } }
    const r = on[host] ? on[host](keys, body) : body
    return r instanceof Response ? r : new Response(JSON.stringify(r))
  }
  return Object.assign(/** @type {typeof fetch} */ (/** @type {unknown} */ (f)), { asked })
}
/** @type {number[]} */
const sleeps = []
const read = (/** @type {typeof fetch} */ fetchImpl, /** @type {string[]} */ addresses, o = {}) => readMints({ fetchImpl, addresses, nodes, sleep: async (ms) => { sleeps.push(ms) }, ...o })
const keys = Array.from({ length: 23 }, (_, i) => keyOf(i + 20))
const A = keys[0], B = keys[1]
const down = () => new Response('{}', { status: 429 })

console.log('a run')
{
  const f = net(), out = await read(f, keys)
  check('every address is read from one node, a call at a time', out.size === 23 && f.asked.map((x) => `${x.host}${x.n}`).join() === 'a23')
  check('a fact: a mint, its symbol, its authority, its state, the slot and who said it', out.get(A)?.exists === true && out.get(A)?.symbol === 'EXx' && out.get(A)?.mintAuthority === keyOf(7) && out.get(A)?.facts?.paused === false && out.get(A)?.slot === 500 && out.get(A)?.by === 'https://a.example')
  check('finalized state, as bytes, and no redirect followed', f.asked[0].params.commitment === 'finalized' && f.asked[0].params.encoding === 'base64' && f.asked[0].redirect === 'error')
  const g = net(); await read(g, keys, { start: 2 })
  check('the next run begins with the next node, in calls of the size it takes, at its pace', g.asked.map((x) => `${x.host}${x.n}`).join() === 'c10,c10,c3' && sleeps.includes(3))
  const h = net(); await read(h, [A], { start: 0, without: ['https://a.example'] })
  check('a node left out is not asked', h.asked.map((x) => x.host).join() === 'b')
  const m = net(); await read(m, [A], { start: 1, without: ['https://b.example', 'https://a.example'] })
  await read(m, [A], { without: ['https://a.example', 'https://b.example', 'https://c.example'] })
  await read(m, [A], { start: 2, without: ['https://a.example'] })
  check('several left out: the next of the list is asked, or nobody', m.asked.map((x) => x.host).join() === 'c,c', m.asked.map((x) => x.host).join())
  /** @type {number[]} */
  const parts = []
  await read(net(), keys, { start: 2, onFacts: (/** @type {Map<string, unknown>} */ m) => { parts.push(m.size) } })
  check('each call\'s facts are handed over as they come', parts.join() === '10,10,3')
}

console.log('no answer is no fact')
{
  const f = net({ a: down }), out = await read(f, keys)
  check('a node that fails hands over to the next one', out.size === 23 && f.asked[0].host === 'a' && f.asked.slice(1).every((x) => x.host === 'b'))
  const g = net({ a: down, b: down, c: down }), none = await read(g, keys)
  check('every node down: nothing read, and the run ends', none.size === 0 && g.asked.length <= 9, g.asked.length)
  const wrong = {
    'another number of accounts': (/** @type {string[]} */ _k, /** @type {any} */ b) => { b.result.value.pop(); return b },
    'no slot': (/** @type {string[]} */ _k, /** @type {any} */ b) => { delete b.result.context.slot; return b },
    'an error': () => ({ jsonrpc: '2.0', id: 1, error: { code: -32005, message: 'busy' } }),
    'an account without its owner': (/** @type {string[]} */ _k, /** @type {any} */ b) => { delete b.result.value[0].owner; return b },
    'an account parsed by the node': (/** @type {string[]} */ _k, /** @type {any} */ b) => { b.result.value[0].data = { parsed: {} }; return b },
    'the answer to another call': (/** @type {string[]} */ _k, /** @type {any} */ b) => { b.id = 2; return b },
    'bytes under another encoding\'s name': (/** @type {string[]} */ _k, /** @type {any} */ b) => { b.result.value[0].data[1] = 'base64+zstd'; return b },
    'bytes that are not base64': (/** @type {string[]} */ _k, /** @type {any} */ b) => { b.result.value[0].data[0] = '!' + b.result.value[0].data[0]; return b },
    'not JSON': () => new Response('<html>'),
    'more than the size allowed': () => new Response('"' + 'x'.repeat(3 * 1024 * 1024) + '"'),
  }
  for (const [what, a] of Object.entries(wrong)) {
    const out1 = await read(net({ a, b: down, c: down }), [A, B])
    check(`${what}: not read, never "no mint"`, out1.size === 0, JSON.stringify([...out1]))
  }
  const odd = net({ a: (_k, b) => { b.result.value[0] = account(mintBytes(A).subarray(0, 300)); return b } }), o1 = await read(odd, [A, B])
  check('one account that does not read leaves out itself alone', !o1.has(A) && o1.get(B)?.exists === true)
}

console.log('no mint, said by a node that answered')
{
  const f = net({ a: (_k, b) => { b.result.value = [null, account(mintBytes(B), keyOf(6)), account(Buffer.alloc(165, 1))]; return b } })
  const out = await read(f, keys.slice(0, 3))
  check('no account, another program\'s account, a holder\'s account', out.size === 3 && [...out.values()].every((x) => x.exists === false && x.symbol === null && x.facts === null), JSON.stringify([...out.values()]))
}

console.log('bounds')
{
  let t = 0
  const f = net(); const out = await read(f, keys, { start: 2, clock: () => { t += RUN_MAX_MS / 2; return t } })
  check('a run past its time begins no other call', f.asked.length === 1 && out.size === 10, f.asked.length)
  const g = net({ a: down }); await read(g, Array.from({ length: 200 }, (_, i) => keyOf(i + 1)), { nodes: [{ ...nodes[0], max: 20 }] })
  check('a node that keeps failing is asked three times and no more', g.asked.length === 3, g.asked.length)
  check('three operators or more, over TLS, no key in a URL, none over the method\'s own limit', SOLANA_NODES.length >= 3 && new Set(SOLANA_NODES.map((n) => new URL(n.url).host.split('.').slice(-2).join('.'))).size === SOLANA_NODES.length && SOLANA_NODES.every((n) => /^https:\/\/[a-z0-9.-]+$/.test(n.url) && n.max <= ACCOUNTS_PER_CALL && n.paceMs >= 250))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
