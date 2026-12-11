// apps/code-reader.test.mjs: the reads behind code_fingerprint, against a fake node. One head and one batch a cycle in
// steady state, with every proxy slot of a token that can delegate and every known beacon's implementation() in it;
// code read once per chain and address; an upgrade through a slot or a beacon seen at the next cycle; a proxy that
// cannot be followed named; no permit, no call; a failed, partial or backward cycle keeps what was read.
//
// Run: node apps/code-reader.test.mjs
import { createCodeReader } from './code-reader.mjs'
import { PROXY_SLOTS, BEACON_IMPLEMENTATION_CALL, codeKeccak } from '../evm/core/stocks/code-fingerprint.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

const NODE = 'https://node.test/base', RH = 'https://node.test/rh'
const A = (h) => '0x' + h.repeat(20)
const P = A('a1'), T = A('a2'), BAD = A('a3'), EMPTY = A('a4'), BP = A('a5'), U = A('a6'), X = A('a7'), LG = A('a8')
const I1 = A('b1'), I2 = A('b2'), BC = A('bc')
const word = (a) => '0x' + (a ? a.slice(2) : '').padStart(64, '0')
const proxyCode = (tag) => '0x363d3d373d3d3d363d73' + tag.repeat(20) + '5af43d82803e903d91602b57fd5bf3'
const fresh = () => ({
  head: 1000,
  code: { [P]: proxyCode('01'), [T]: '0x6080' + 'cc'.repeat(30), [BAD]: proxyCode('03'), [BP]: proxyCode('05'), [U]: proxyCode('06'), [X]: proxyCode('07'), [LG]: proxyCode('08'), [I1]: '0x6080' + '01'.repeat(30), [I2]: '0x6080' + '02'.repeat(30), [BC]: '0x6080' + 'bc'.repeat(30) },
  slot: { [P]: { eip1967: I1 }, [BAD]: { eip1967: 'bad' }, [BP]: { eip1967_beacon: BC }, [X]: { eip1822: I1 }, [LG]: { oz_legacy: I2 } },
  beacon: { [BC]: I1 },
  failSlotOf: null,
})
const worlds = { [NODE]: fresh(), [RH]: fresh() }
// Robinhood Chain: the same address as Base's implementation holds other code there.
worlds[RH].code[I1] = '0x6080' + 'ee'.repeat(30)
let down = false
const log = [] // every call the node got: { node, method, params }
const httpCalls = []
const fetchImpl = async (url, init) => {
  const w = worlds[String(url)]
  if (!w) return { ok: false, status: 404, json: async () => ({}), text: async () => '' }
  httpCalls.push(url)
  if (down) throw new Error('down')
  const body = JSON.parse(init.body)
  const kindOf = (s) => Object.keys(PROXY_SLOTS).find((k) => PROXY_SLOTS[k] === s)
  const one = (m) => {
    log.push({ node: url, method: m.method, params: m.params })
    const ok = (result) => ({ jsonrpc: '2.0', id: m.id, result })
    if (m.method === 'eth_blockNumber') return ok('0x' + w.head.toString(16))
    if (m.method === 'eth_getStorageAt') {
      if (w.failSlotOf === m.params[0]) return { jsonrpc: '2.0', id: m.id, error: { code: -32000, message: 'state not available' } }
      const v = w.slot[m.params[0]]?.[kindOf(m.params[1])]
      return ok(v === 'bad' ? '0x' + 'ff'.repeat(32) : word(v || null))
    }
    if (m.method === 'eth_getCode') return ok(w.code[m.params[0]] ?? '0x')
    if (m.method === 'eth_call' && m.params[0].data === BEACON_IMPLEMENTATION_CALL && w.beacon[m.params[0].to]) return ok(word(w.beacon[m.params[0].to]))
    return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } }
  }
  const out = Array.isArray(body) ? body.map(one) : one(body)
  return { ok: true, status: 200, json: async () => out, text: async () => JSON.stringify(out) }
}
let t = Date.parse('2026-12-10T12:00:00Z')
let permits = 0, allow = true
const r = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: NODE, STP_RPC_ROBINHOOD: RH }, now: () => t, permit: () => { if (!allow) return false; permits++; return true } })
const ALL = [P, T, BAD, EMPTY, BP, U, X, LG]
const base = (m) => log.filter((x) => x.node === NODE && (!m || x.method === m))

console.log('the first cycle')
await r.refresh('base', [...ALL, P.toUpperCase().replace('0X', '0x')])
const fp = r.get('base', P)
check('an EIP-1967 proxy: its code hash, its slot, its implementation, that code\'s hash, the head block', fp && fp.code_keccak === codeKeccak(worlds[NODE].code[P]) && fp.proxy === 'eip1967' && fp.slot === PROXY_SLOTS.eip1967 && fp.implementation === I1 && fp.implementation_code_keccak === codeKeccak(worlds[NODE].code[I1]) && fp.block === 1000, JSON.stringify(fp))
check('a beacon proxy: the beacon from its slot, the target from the beacon\'s implementation()', r.get('base', BP)?.proxy === 'eip1967_beacon' && r.get('base', BP)?.beacon === BC && r.get('base', BP)?.implementation === I1)
check('an EIP-1822 proxy and a legacy OpenZeppelin proxy are followed', r.get('base', X)?.proxy === 'eip1822' && r.get('base', X)?.implementation === I1 && r.get('base', LG)?.proxy === 'oz_legacy' && r.get('base', LG)?.implementation === I2)
check('code that delegates through no slot followed here: proxy unknown, never plain', r.get('base', U)?.proxy === 'unknown' && r.get('base', U)?.implementation === null)
check('a plain contract: its code hash, no proxy', r.get('base', T)?.proxy === null && r.get('base', T)?.code_keccak === codeKeccak(worlds[NODE].code[T]))
check('a slot that is not an address: no fingerprint, never a guess', r.get('base', BAD) === null)
check('an address with no code has no fingerprint', r.get('base', EMPTY) === null)
check('every read is at the pinned head', base().filter((x) => x.method !== 'eth_blockNumber').every((x) => x.params[x.params.length - 1] === '0x3e8'))
check('one permit for the cycle', permits === 1, String(permits))
check('the node is asked only to read', base().every((x) => ['eth_blockNumber', 'eth_getStorageAt', 'eth_getCode', 'eth_call'].includes(x.method)))
check('an address asked twice (any case) is read once', base('eth_getStorageAt').filter((x) => x.params[0] === P).length === 4)

console.log('steady state: one head and one batch')
log.length = 0; httpCalls.length = 0; worlds[NODE].head = 1150; t += 300e3
await r.refresh('base', ALL)
check('two requests: the head and one batch', httpCalls.length === 2, String(httpCalls.length))
check('...the four proxy slots of each token that can delegate, and none of a plain contract', base('eth_getStorageAt').filter((x) => x.params[0] === BP).map((x) => x.params[1]).sort().join() === Object.values(PROXY_SLOTS).sort().join() && !base('eth_getStorageAt').some((x) => x.params[0] === T))
check('...the known beacon\'s implementation() in the same batch', base('eth_call').length === 1 && base('eth_call')[0].params[0].to === BC)
check('...and no code but the address that had none: code is read once', base('eth_getCode').map((x) => x.params[0]).join() === EMPTY)
check('the fingerprint is the same code, at the new block', r.get('base', P).block === 1150 && r.get('base', P).digest === fp.digest)

console.log('upgrades')
const bp1 = r.get('base', BP)
worlds[NODE].slot[P] = { eip1967: I2 }; worlds[NODE].beacon[BC] = I2; worlds[NODE].head = 1300; t += 300e3; log.length = 0
await r.refresh('base', ALL)
const up = r.get('base', P)
check('an EIP-1967 upgrade: the next cycle sees the new implementation, and the fingerprint changes', up.implementation === I2 && up.implementation_code_keccak === codeKeccak(worlds[NODE].code[I2]) && up.digest !== fp.digest && up.block === 1300)
check('an upgrade through the beacon: same proxy, same slot, the fingerprint changes', r.get('base', BP).implementation === I2 && r.get('base', BP).beacon === BC && r.get('base', BP).digest !== bp1.digest)
check('...a target already read is not read again', base('eth_getCode').every((x) => x.params[0] === EMPTY))

console.log('per chain')
await r.refresh('robinhood', [P])
check('the same address on another chain is read there: its own code hash', r.get('robinhood', P)?.implementation_code_keccak === codeKeccak(worlds[RH].code[I1]) && r.get('robinhood', P).implementation_code_keccak !== fp.implementation_code_keccak)

console.log('failures keep the last reading')
allow = false; httpCalls.length = 0
await r.refresh('base', ALL)
check('no permit: the node is not asked, the reading stays', httpCalls.length === 0 && r.get('base', P)?.block === 1300 && r.status().skipped_no_permit === 1)
allow = true; down = true
await r.refresh('base', ALL)
check('a node that fails: the reading stays, the failure is counted', r.get('base', P)?.block === 1300 && r.status().failed === 1)
down = false; worlds[NODE].head = 1400; worlds[NODE].failSlotOf = X
await r.refresh('base', ALL)
check('one call answering an error inside an HTTP 200: the cycle failed, the reading stays', r.get('base', P)?.block === 1300 && r.status().failed === 2)
worlds[NODE].failSlotOf = null; worlds[NODE].head = 1200
await r.refresh('base', ALL)
check('a head behind the last reading\'s: the cycle failed, the reading stays', r.get('base', P)?.block === 1300 && r.status().failed === 3)
worlds[NODE].head = 0
await r.refresh('base', ALL)
check('a head behind, even zero, keeps the reading', r.get('base', P)?.block === 1300 && r.status().failed === 4)
// A reader with no reading yet: a head of zero is no head, so it makes no reading at block 0.
const r0 = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: NODE }, now: () => t })
await r0.refresh('base', [P])
check('a head of zero: the cycle failed, no reading at block 0', r0.get('base', P) === null && r0.status().failed === 1, JSON.stringify(r0.status()))
worlds[NODE].head = 1500; delete worlds[NODE].beacon[BC]
await r.refresh('base', ALL)
check('a beacon that does not answer: its proxy has no fingerprint, the others do, counted', r.get('base', BP) === null && r.get('base', P)?.block === 1500 && r.status().beacon_unanswered >= 1)
check('status names the chain\'s block and time', r.status().chains.base?.block === 1500)

console.log('a node behind the head: asked again, a bounded number of times (peg audit follow-up, 12.12)')
{
  let behind = 0, batches = 0
  const lagging = async (url, init) => {
    const body = JSON.parse(init.body)
    if (Array.isArray(body)) {
      batches++
      if (behind > 0) { behind--; const out = body.map((m) => ({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: 'block not found' } })); return { ok: true, status: 200, json: async () => out, text: async () => JSON.stringify(out) } }
    }
    return fetchImpl(url, init)
  }
  const rl = createCodeReader({ fetchImpl: lagging, env: { STP_RPC_BASE: NODE }, now: () => t, notYetPauseMs: 0 })
  behind = 2
  await rl.refresh('base', [P, T])
  check('two batches answered "block not found", the third read: a reading, the retries counted', rl.get('base', T)?.block === worlds[NODE].head && rl.status().not_yet_retries === 2 && rl.status().failed === 0, JSON.stringify(rl.status()))
  const r3 = createCodeReader({ fetchImpl: lagging, env: { STP_RPC_BASE: NODE }, now: () => t, notYetPauseMs: 0 })
  behind = 99; batches = 0
  await r3.refresh('base', [P, T])
  check('a node that stays behind: three tries in all, then the cycle fails as before', batches === 3 && r3.get('base', T) === null && r3.status().failed === 1, JSON.stringify({ batches, s: r3.status() }))
  behind = 0
}


console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
