// apps/code-reader.test.mjs: the reads behind code_fingerprint, against a fake node. A first cycle reads every proxy
// slot of a token that can delegate and every beacon's implementation(); after it, a cycle is one head and one logs
// batch of the upgrade events, and only a token with an event (on itself or its beacon), with no fingerprint, or of a
// proxy kind that emits none of them, is read again; a carried fingerprint says so and keeps its slots' own read time;
// every slot is read again every FULL_READ_EVERY_MS; a logs read that fails, or comes from a node behind the window,
// never carries a reading forward; code is read once per chain and address; the free nodes are asked before the host's
// node, which alone takes a permit, and a free node's slots are kept only when a second node agrees; calls are counted
// by node and method; a failed, partial or backward cycle keeps what was read.
//
// Run: node apps/code-reader.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { logsAddressesFor, OPERATOR_LOGS_ADDRESSES } from '../scripts/stocks/rpc-operators.mjs'
import { createCodeReader, LOGS_FAILURES, FULL_READ_EVERY_MS, LOGS_GAP_MAX, LOGS_SPAN, REORG_DEPTH, UPGRADE_TOPICS, CODE_FREE_RPCS, CARRIED_PROXY_KINDS, FREE_BATCH, FREE_PACE_MS, LOGS_ALONE_CHAINS, ROBINHOOD_SECOND_FREE_RPC, stateOf } from './code-reader.mjs'
import { operatorOf } from '../scripts/stocks/rpc-operators.mjs'
import { ONCHAIN } from '../scripts/stocks/onchain-pools.mjs'
import { PROXY_SLOTS, BEACON_IMPLEMENTATION_CALL, CODE_FRESH_S, codeKeccak, bindingOf } from '../evm/core/stocks/code-fingerprint.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

const NODE = 'https://node.test/base', RH = 'https://node.test/rh', FREE = 'https://free.test/base', FREE2 = 'https://free2.test/base'
const A = (h) => '0x' + h.repeat(20)
const P = A('a1'), T = A('a2'), BAD = A('a3'), EMPTY = A('a4'), BP = A('a5'), U = A('a6'), X = A('a7'), LG = A('a8'), P2 = A('a9')
const I1 = A('b1'), I2 = A('b2'), BC = A('bc'), BC2 = A('bd')
const word = (a) => '0x' + (a ? a.slice(2) : '').padStart(64, '0')
const hex = (n) => '0x' + n.toString(16)
const proxyCode = (tag) => '0x363d3d373d3d3d363d73' + tag.repeat(20) + '5af43d82803e903d91602b57fd5bf3'
const fresh = () => ({
  head: 1000,
  code: { [P]: proxyCode('01'), [T]: '0x6080' + 'cc'.repeat(30), [BAD]: proxyCode('03'), [BP]: proxyCode('05'), [U]: proxyCode('06'), [X]: proxyCode('07'), [LG]: proxyCode('08'), [P2]: proxyCode('09'), [I1]: '0x6080' + '01'.repeat(30), [I2]: '0x6080' + '02'.repeat(30), [BC]: '0x6080' + 'bc'.repeat(30), [BC2]: '0x6080' + 'bd'.repeat(30) },
  slot: { [P]: { eip1967: I1 }, [P2]: { eip1967: I1 }, [BAD]: { eip1967: 'bad' }, [BP]: { eip1967_beacon: BC }, [X]: { eip1822: I1 }, [LG]: { oz_legacy: I2 } },
  beacon: { [BC]: I1, [BC2]: I2 },
  events: [], // { address, topic, block }
  failSlotOf: null,
  logsFail: false, // every eth_getLogs answers an error
  maxSpan: null, // a window wider than this is refused in dRPC's words
  maxArea: null, // more addresses x blocks than this in one eth_getLogs is refused in dRPC's words...
  areaHttp: false, // ...with HTTP 500 for the whole batch, not an error of the one call
  missingBlock: false, // eth_getBlockByNumber answers null: a node behind
  logsHeadLag: 0, // eth_blockNumber inside a logs batch answers this many blocks behind: a node that has not reached the window
  logsFailFrom: null, // eth_getLogs from this block on answers an error: a later window fails
  lie: null, // { address, kind, value }: this node answers a slot that is not there
  lieCode: null, // { address, code }: this node answers code that is not there
  hideLogs: false, // this node answers every eth_getLogs with no event
  maxAddresses: null, // more addresses than this in one eth_getLogs: HTTP 403 for the whole batch
  logsDepth: null, // an eth_getLogs window starting more than this many blocks below the head is refused (a keyless depth)
  logsOkCalls: null, // this many eth_getLogs answered, every later one an error (a node that turns flaky mid-cycle)
})
const worlds = { [NODE]: fresh(), [RH]: fresh() }
// Robinhood Chain: the same address as Base's implementation holds other code there.
worlds[RH].code[I1] = '0x6080' + 'ee'.repeat(30)
let down = false
const log = [] // every call the node got: { node, method, params }
const methodsAsked = new Set() // every method any node was asked, for the whole run
const httpCalls = []
const fetchImpl = async (url, init) => {
  const w = worlds[String(url)]
  if (!w) return { ok: false, status: 404, json: async () => ({}), text: async () => '' }
  httpCalls.push(url)
  if (down || w.down) throw new Error('down')
  const body = JSON.parse(init.body)
  // An operator that takes at most so many addresses in one eth_getLogs answers a longer list with HTTP 403, batch and all.
  if (w.maxAddresses != null && (Array.isArray(body) ? body : [body]).some((m) => m.method === 'eth_getLogs' && m.params[0].address.length > w.maxAddresses)) {
    return { ok: false, status: 403, json: async () => ({}), text: async () => 'A maximum of 10 addresses is allowed' }
  }
  const areaOf = (m) => m.params[0].address.length * (Number(BigInt(m.params[0].toBlock)) - Number(BigInt(m.params[0].fromBlock)) + 1)
  const tooLarge = (m) => `eth_getLogs on robinhood is limited to ${w.maxArea} addresses x blocks and this request needs ${areaOf(m)}, narrow the fromBlock/toBlock range or filter on fewer addresses`
  if (w.maxArea != null && w.areaHttp) {
    const m = [body].flat().find((x) => x.method === 'eth_getLogs' && areaOf(x) > w.maxArea)
    if (m) { w.refused = (w.refused || 0) + 1; return { ok: false, status: 500, json: async () => ({}), text: async () => JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: 22, message: tooLarge(m) } }) } }
  }
  const kindOf = (s) => Object.keys(PROXY_SLOTS).find((k) => PROXY_SLOTS[k] === s)
  const one = (m) => {
    log.push({ node: url, method: m.method, params: m.params })
    methodsAsked.add(m.method)
    const ok = (result) => ({ jsonrpc: '2.0', id: m.id, result })
    const err = (message) => ({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message } })
    if (m.method === 'eth_blockNumber') return ok(hex(Array.isArray(body) ? w.head - w.logsHeadLag : w.head))
    // A read names its block, by number: 'latest' or any other tag is refused, a block past this node's head not found.
    if (['eth_getStorageAt', 'eth_getCode', 'eth_call'].includes(m.method)) {
      const tag = m.params[m.params.length - 1]
      if (!/^0x[0-9a-f]+$/.test(String(tag))) return err('this fake reads at a block number only')
      if (Number(BigInt(tag)) > w.head) return err('header not found')
    }
    if (m.method === 'eth_getStorageAt') {
      if (w.failSlotOf === m.params[0] || w.failSlotOf === '*') return err('state not available')
      if (w.lie && w.lie.address === m.params[0] && w.lie.kind === kindOf(m.params[1])) return ok(word(w.lie.value))
      const v = w.slot[m.params[0]]?.[kindOf(m.params[1])]
      return ok(v === 'bad' ? '0x' + 'ff'.repeat(32) : word(v || null))
    }
    if (m.method === 'eth_getCode') return ok(w.lieCode && w.lieCode.address === m.params[0] ? w.lieCode.code : (w.code[m.params[0]] ?? '0x'))
    if (m.method === 'eth_call' && m.params[0].data === BEACON_IMPLEMENTATION_CALL && w.beacon[m.params[0].to]) return ok(word(w.beacon[m.params[0].to]))
    if (m.method === 'eth_getBlockByNumber') return ok(w.missingBlock ? null : { number: m.params[0], hash: '0x' + '11'.repeat(32) })
    if (m.method === 'eth_getLogs') {
      if (w.logsFail) return err('internal error')
      if (w.logsNotArray) return ok({ logs: [] })
      if (w.hideLogs) return ok([])
      const q = m.params[0], from = Number(BigInt(q.fromBlock)), to = Number(BigInt(q.toBlock))
      if (w.maxSpan != null && to - from + 1 > w.maxSpan) return err(`range over ${w.maxSpan} blocks is not supported`)
      if (w.maxArea != null && areaOf(m) > w.maxArea) { w.refused = (w.refused || 0) + 1; return err(tooLarge(m)) }
      if (w.logsFailFrom != null && from >= w.logsFailFrom) return err('internal error')
      if (w.logsOkCalls != null && w.logsOkCalls-- <= 0) return err('internal error')
      if (w.logsDepth != null && from < w.head - w.logsDepth) return err('keyless requests are served for the most recent blocks only')
      const topics = q.topics?.[0] || []
      return ok(w.events.filter((e) => q.address.includes(e.address) && e.block >= from && e.block <= to && topics.includes(e.topic)).map((e) => ({ address: e.address, topics: [e.topic, word(I2)], blockNumber: hex(e.block), data: '0x', removed: false })))
    }
    return err('no')
  }
  const out = Array.isArray(body) ? body.map(one) : one(body)
  return { ok: true, status: 200, json: async () => out, text: async () => JSON.stringify(out) }
}
let t = Date.parse('2026-12-10T12:00:00Z')
let permits = 0, allow = true
const r = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: NODE, STP_RPC_ROBINHOOD: RH }, now: () => t, freeRpcs: {}, notYetPauseMs: 0, permit: () => { if (!allow) return false; permits++; return true } })
const ALL = [P, T, BAD, EMPTY, BP, U, X, LG, P2]
const base = (m) => log.filter((x) => x.node === NODE && (!m || x.method === m))
const slotReadsOf = (a, node = NODE) => log.filter((x) => x.node === node && x.method === 'eth_getStorageAt' && x.params[0] === a).length
const logsAddresses = (node = NODE) => [...new Set(log.filter((x) => x.node === node && x.method === 'eth_getLogs').flatMap((x) => x.params[0].address))].sort()

console.log('the upgrade events, pinned')
// Computed once, apart from the code (keccak256 of the event's signature: its types only, never its parameter names).
check('the three topics are the EIP-1967 events\' own', UPGRADE_TOPICS.Upgraded === '0xbc7cd75a20ee27fd9adebab32041f755214dbc6bffa90cc0225b39da2e5c2d3b' && UPGRADE_TOPICS.BeaconUpgraded === '0x1cf3b03a6cf19fa2baba4df148e9dcabedea7f8a5c07840e207e5c089be95d3e' && UPGRADE_TOPICS.AdminChanged === '0x7e644d79422f17c01e4894b5f4f588d331ebfa28653d42ae832dc59e38c9798f' && Object.keys(UPGRADE_TOPICS).length === 3, JSON.stringify(UPGRADE_TOPICS))
check('only the EIP-1967 kinds are carried on no event', JSON.stringify(CARRIED_PROXY_KINDS) === JSON.stringify(['eip1967', 'eip1967_beacon']))

console.log('the first cycle: every slot')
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
check('the first cycle asks no logs: there is no reading to carry', base('eth_getLogs').length === 0)
check('an address asked twice (any case) is read once', base('eth_getStorageAt').filter((x) => x.params[0] === P).length === 4)
check('status: a whole read', r.status().chains.base.mode === 'full' && r.status().full_reads === 1)
check('a fingerprint just read says so: its slots read at its block and time', fp?.basis === 'read' && fp.slots_read_block === 1000 && fp.slots_read_at === fp.read_at)

console.log('an events cycle over carried tokens only reads no slot (toRead regression)')
{
  const rz = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: NODE }, now: () => t, freeRpcs: {} })
  await rz.refresh('base', [P, P2, BP, T])
  const before = log.length
  worlds[NODE].head = 1010
  await rz.refresh('base', [P, P2, BP, T])
  const asked = log.slice(before)
  check('no event: zero slot, code or beacon reads, only the head and the logs batch', asked.length > 0 && asked.every((x) => ['eth_blockNumber', 'eth_getBlockByNumber', 'eth_getLogs'].includes(x.method)) && rz.status().chains.base.mode === 'events', asked.map((x) => x.method).join())
  worlds[NODE].head = 1000
}

console.log('steady state, no event: one head and one logs batch, no slot read of a fingerprinted token')
log.length = 0; httpCalls.length = 0; worlds[NODE].head = 1150; t += 300e3
await r.refresh('base', ALL)
check('the logs window is the blocks after the last reading, less REORG_DEPTH, to the pinned head', REORG_DEPTH === 64 && base('eth_getLogs').every((x) => x.params[0].fromBlock === hex(1001 - REORG_DEPTH) && x.params[0].toBlock === hex(1150)) && base('eth_getLogs').length === 1, JSON.stringify(base('eth_getLogs').map((x) => [x.params[0].fromBlock, x.params[0].toBlock])))
check('...for the three upgrade events', JSON.stringify(base('eth_getLogs')[0]?.params[0].topics) === JSON.stringify([Object.values(UPGRADE_TOPICS)]))
check('...of every EIP-1967 proxy and its beacon, never a plain contract or another kind', logsAddresses().join() === [P, P2, BP, BC].sort().join(), logsAddresses().join())
check('...with the node showing, in the same batch, its head and the window\'s last block', base('eth_getBlockByNumber').length === 1 && base('eth_getBlockByNumber')[0].params[0] === hex(1150) && base('eth_blockNumber').length === 2)
check('no event: no slot of a carried token is read', [P, P2, BP, T].every((a) => slotReadsOf(a) === 0) && !base('eth_call').some((x) => x.params[0].to === BC), base('eth_getStorageAt').map((x) => x.params[0]).join())
check('...an EIP-1822, a pre-1967 and an unknown proxy are read every cycle (they emit none of these events), counted', [U, X, LG].every((a) => slotReadsOf(a) === 4) && r.status().chains.base.read_every_cycle === 3 && r.chainStatus('base').read_every_cycle === 3, JSON.stringify(r.status().chains.base))
check('...a token with no fingerprint yet is read again (the bad slot, the empty address)', slotReadsOf(BAD) === 4 && base('eth_getCode').map((x) => x.params[0]).join() === EMPTY)
check('three requests: the head, the logs batch, and the batch for those two', httpCalls.length === 3, String(httpCalls.length))
check('the fingerprint is the same code, carried to the new block and time', r.get('base', P)?.block === 1150 && r.get('base', P)?.digest === fp.digest && r.get('base', P)?.read_at === new Date(t).toISOString())
check('...and says it was carried: no upgrade event, its slots read at the old block and time', r.get('base', P)?.basis === 'no_upgrade_event' && r.get('base', P)?.slots_read_block === 1000 && r.get('base', P)?.slots_read_at === fp.read_at, JSON.stringify(r.get('base', P)))
check('...a token read again says it was read', r.get('base', X)?.basis === 'read' && r.get('base', X)?.slots_read_block === 1150)
check('status: an event read, the whole read\'s time kept', r.status().chains.base.mode === 'events' && r.status().event_reads === 1 && Date.parse(r.status().chains.base.full_read_at) === t - 300e3)

console.log('upgrades with their events')
const bp1 = r.get('base', BP), lg1 = r.get('base', LG)
worlds[NODE].slot[P] = { eip1967: I2 }; worlds[NODE].beacon[BC] = I2; worlds[NODE].head = 1300; t += 300e3; log.length = 0
worlds[NODE].events.push({ address: P, topic: UPGRADE_TOPICS.Upgraded, block: 1200 }, { address: BC, topic: UPGRADE_TOPICS.Upgraded, block: 1250 })
await r.refresh('base', ALL)
const up = r.get('base', P)
check('an Upgraded event: the token\'s slots are read again, the new implementation seen, the fingerprint changes', slotReadsOf(P) === 4 && up.implementation === I2 && up.implementation_code_keccak === codeKeccak(worlds[NODE].code[I2]) && up.digest !== fp.digest && up.block === 1300)
check('a beacon\'s own Upgraded event: its proxy is read again (beacon asked), the fingerprint changes', slotReadsOf(BP) === 4 && base('eth_call').some((x) => x.params[0].to === BC) && r.get('base', BP)?.implementation === I2 && r.get('base', BP)?.beacon === BC && r.get('base', BP)?.digest !== bp1.digest)
check('...tokens with no event are not read', [P2, T].every((a) => slotReadsOf(a) === 0) && r.get('base', P2)?.block === 1300 && r.get('base', LG)?.digest === lg1.digest)
check('...a target already read is not read again', base('eth_getCode').every((x) => x.params[0] === EMPTY))
check('...counted as re-reads on an event', r.status().reread_on_event === 2, String(r.status().reread_on_event))
// BeaconUpgraded on the token: it moved to another beacon.
worlds[NODE].slot[BP] = { eip1967_beacon: BC2 }; worlds[NODE].head = 1350; t += 300e3; log.length = 0
// Only this event in the window: the earlier ones would re-read BP through the REORG_DEPTH overlap.
worlds[NODE].events = []
worlds[NODE].events.push({ address: BP, topic: UPGRADE_TOPICS.BeaconUpgraded, block: 1340 })
await r.refresh('base', ALL)
check('a BeaconUpgraded event: the token is read again and the new beacon followed and watched', r.get('base', BP)?.beacon === BC2 && r.get('base', BP)?.implementation === I2 && slotReadsOf(BP) === 4)
log.length = 0; worlds[NODE].head = 1360; t += 300e3
await r.refresh('base', ALL)
check('...the next cycle watches the new beacon, not the old one', logsAddresses().includes(BC2) && !logsAddresses().includes(BC), logsAddresses().join())
worlds[NODE].beacon[BC2] = I1; worlds[NODE].events.push({ address: BC2, topic: UPGRADE_TOPICS.Upgraded, block: 1370 }); worlds[NODE].head = 1380; t += 300e3; log.length = 0
await r.refresh('base', ALL)
check('...and its upgrade is caught', r.get('base', BP)?.implementation === I1 && r.get('base', BP)?.beacon === BC2)
worlds[NODE].events.push({ address: P2, topic: UPGRADE_TOPICS.AdminChanged, block: 1390 }); worlds[NODE].head = 1400; t += 300e3; log.length = 0
await r.refresh('base', ALL)
check('an AdminChanged event: the token is read again', slotReadsOf(P2) === 4 && slotReadsOf(P) === 0)
// The events so far are all behind the next windows' REORG_DEPTH from here on.
worlds[NODE].events = []

console.log('a change without the event: caught by the whole read every FULL_READ_EVERY_MS')
worlds[NODE].slot[P2] = { eip1967: I2 }; worlds[NODE].slot[LG] = { oz_legacy: I1 }; worlds[NODE].head = 1450; t += 300e3; log.length = 0
await r.refresh('base', ALL)
check('no event: not seen yet on an EIP-1967 proxy (the old target is carried)', r.get('base', P2)?.implementation === I1 && slotReadsOf(P2) === 0)
check('...seen at once on a pre-1967 proxy, read every cycle', r.get('base', LG)?.implementation === I1 && slotReadsOf(LG) === 4)
const fullAt = Date.parse(r.status().chains.base.full_read_at)
t = fullAt + FULL_READ_EVERY_MS; worlds[NODE].head = 1500; log.length = 0
await r.refresh('base', ALL)
check('six hours after the last whole read: every slot is read, the silent change seen', r.get('base', P2)?.implementation === I2 && slotReadsOf(P2) === 4 && slotReadsOf(P) === 4 && base('eth_getLogs').length === 0 && r.status().chains.base.mode === 'full')

check('...the four proxy slots of each token that can delegate, and none of a plain contract (its code is held)', slotReadsOf(BP) === 4 && slotReadsOf(T) === 0)

console.log('a logs read that fails never carries a reading')
worlds[NODE].logsFail = true; worlds[NODE].head = 1550; t += 300e3; log.length = 0
await r.refresh('base', ALL)
check('logs fail: the cycle reads every slot instead, and only then is the reading at the new block', slotReadsOf(P) === 4 && slotReadsOf(X) === 4 && r.get('base', P)?.block === 1550 && r.status().logs_failed === 1 && r.status().chains.base.mode === 'full')
const heldAt = r.get('base', P)?.read_at
worlds[NODE].failSlotOf = '*'; worlds[NODE].head = 1600; t += 300e3; log.length = 0
await r.refresh('base', ALL)
check('logs fail and the slots fail: the reading stays at its block and time, to age out', r.get('base', P)?.block === 1550 && r.get('base', P)?.read_at === heldAt && r.status().logs_failed === 2)
worlds[NODE].logsFail = false; worlds[NODE].failSlotOf = null; worlds[NODE].missingBlock = true; worlds[NODE].head = 1650; t += 300e3; log.length = 0
await r.refresh('base', ALL)
check('a node that does not hold the window\'s last block (asked three times): its logs are not believed, every slot is read instead', base('eth_getBlockByNumber').length === 3 && slotReadsOf(P) === 4 && r.status().chains.base.mode === 'full' && r.status().logs_failed === 3 && r.get('base', P)?.block === 1650, String(base('eth_getBlockByNumber').length))
worlds[NODE].missingBlock = false
worlds[NODE].logsHeadLag = 10; worlds[NODE].head = 1660; t += 300e3; log.length = 0
await r.refresh('base', ALL)
check('a node whose own head, in the logs batch, is short of the window\'s end: its empty answer is no evidence, every slot is read', slotReadsOf(P) === 4 && r.status().chains.base.mode === 'full' && r.status().logs_failed === 4 && r.get('base', P)?.block === 1660)
worlds[NODE].logsHeadLag = 0

console.log('a logs read that does not cover the window carries nothing, and a failed whole read after it ends failed')
{
  const was = r.get('base', P), failedBefore = r.status().failed
  const tryLogs = async (setup, label) => {
    worlds[NODE].failSlotOf = '*'; setup(); t += 300e3; log.length = 0
    const lf = r.status().logs_failed, f = r.status().failed
    await r.refresh('base', ALL)
    check(label, r.get('base', P)?.block === was.block && r.get('base', P)?.read_at === was.read_at && r.status().logs_failed === lf + 1 && r.status().failed === f + 1, JSON.stringify({ block: r.get('base', P)?.block, lf: r.status().logs_failed - lf, f: r.status().failed - f }))
  }
  await tryLogs(() => { worlds[NODE].head = 1665; worlds[NODE].logsFail = true }, 'a refused logs read: nothing carried, the cycle failed')
  worlds[NODE].logsFail = false
  await tryLogs(() => { worlds[NODE].head = 1660 + LOGS_SPAN + 100; worlds[NODE].logsFailFrom = 1661 - REORG_DEPTH + LOGS_SPAN }, 'the first window answered, a later one failed: nothing carried, the cycle failed')
  worlds[NODE].logsFailFrom = null
  await tryLogs(() => { worlds[NODE].head = 1660 + LOGS_SPAN + 110; worlds[NODE].maxSpan = 0 }, 'a window refused down to one block: nothing carried, the cycle failed')
  worlds[NODE].maxSpan = null
  await tryLogs(() => { worlds[NODE].head = 1660 + LOGS_SPAN + 115; worlds[NODE].logsNotArray = true }, 'a logs answer that is not a list: nothing carried, the cycle failed')
  worlds[NODE].logsNotArray = false; worlds[NODE].failSlotOf = null
  check('...four cycles failed in all', r.status().failed === failedBefore + 4)
}

console.log('a node\'s log span')
t += 300e3; worlds[NODE].head = 1660 + LOGS_SPAN + 120
await r.refresh('base', ALL)
const spanFrom = worlds[NODE].head + 1
worlds[NODE].maxSpan = 40; worlds[NODE].head = spanFrom + 49; t += 300e3; log.length = 0
await r.refresh('base', ALL)
check('a window refused as too wide is halved until it fits, and the logs read goes on to the head', r.get('base', P)?.block === spanFrom + 49 && r.status().chains.base.mode === 'events' && (() => { const fit = base('eth_getLogs').filter((x) => Number(BigInt(x.params[0].toBlock)) - Number(BigInt(x.params[0].fromBlock)) + 1 <= 40); return fit.length >= 2 && fit[0].params[0].fromBlock === hex(spanFrom - REORG_DEPTH) && Number(BigInt(fit[fit.length - 1].params[0].toBlock)) === spanFrom + 49 })(), JSON.stringify(base('eth_getLogs').map((x) => [x.params[0].fromBlock, x.params[0].toBlock])))
worlds[NODE].maxSpan = null
worlds[NODE].head = spanFrom + 49 + LOGS_GAP_MAX + 1; t += 300e3; log.length = 0
await r.refresh('base', ALL)
check('a gap wider than LOGS_GAP_MAX: a whole read, no logs', base('eth_getLogs').length === 0 && slotReadsOf(P) === 4 && r.status().chains.base.mode === 'full')
const headNow = worlds[NODE].head

console.log("the host's node on Robinhood Chain limits addresses times blocks (28.12)")
{
  // Every free node fails, so the host's node is asked; sixty proxies are watched, all in one eth_getLogs.
  const many = Array.from({ length: 60 }, (_, i) => '0x' + (0xc0de0000 + i).toString(16).padStart(40, '0'))
  for (const [name, url, areaHttp, known] of [['its known limit', 'https://lb.drpc.live/robinhood/not-a-real-key', true, true], ['a limit not known, HTTP 500', 'https://area.test/rh', true, false], ['a limit not known, an error of the one call', 'https://area2.test/rh', false, false]]) {
    const w = worlds[url] = { ...fresh(), head: 9_000, maxArea: 200_000, areaHttp }
    for (const a of many) { w.code[a] = proxyCode('0a'); w.slot[a] = { eip1967: I1 } }
    let at = 1e12
    const reader = createCodeReader({ fetchImpl, env: { STP_RPC_ROBINHOOD: url }, now: () => at, paceMs: 0, notYetPauseMs: 0, freeRpcs: { robinhood: [] } })
    await reader.refresh('robinhood', many)
    w.head += 4_500; at += 300e3; log.length = 0
    w.slot[many[7]] = { eip1967: I2 }; w.events.push({ address: many[7], topic: UPGRADE_TOPICS.Upgraded, block: 9_001 })
    await reader.refresh('robinhood', many)
    const wide = log.filter((x) => x.node === url && x.method === 'eth_getLogs')
    check(`${name}: the logs are read in windows that fit, and an upgrade among them is seen`, reader.status().chains.robinhood?.mode === 'events' && reader.get('robinhood', many[0])?.block === 13_500 && reader.get('robinhood', many[7])?.implementation === I2 && wide.length > 0, JSON.stringify({ s: reader.status().chains, n: wide.length, refused: w.refused }))
    check(`...${known ? 'and no request is spent on a refusal' : 'after a refusal'}`, known ? !w.refused : w.refused > 0, String(w.refused))
  }
}

console.log('per chain')
await r.refresh('robinhood', [P])
check('the same address on another chain is read there: its own code hash', r.get('robinhood', P)?.implementation_code_keccak === codeKeccak(worlds[RH].code[I1]) && r.get('robinhood', P).implementation_code_keccak !== fp.implementation_code_keccak)

console.log('failures keep the last reading')
allow = false; httpCalls.length = 0
await r.refresh('base', ALL)
check('no permit: the node is not asked, the reading stays', httpCalls.length === 0 && r.get('base', P)?.block === headNow && r.status().skipped_no_permit === 1)
allow = true; down = true
const failed0 = r.status().failed
await r.refresh('base', ALL)
check('a node that fails: the reading stays, the failure is counted', r.get('base', P)?.block === headNow && r.status().failed === failed0 + 1)
down = false; worlds[NODE].head = headNow + 10; worlds[NODE].failSlotOf = BAD
await r.refresh('base', ALL)
check('one call answering an error inside an HTTP 200: the cycle failed, the reading stays', r.get('base', P)?.block === headNow && r.status().failed === failed0 + 2)
worlds[NODE].failSlotOf = null; worlds[NODE].head = headNow - 100
await r.refresh('base', ALL)
check('a head behind the last reading\'s: the cycle failed, the reading stays', r.get('base', P)?.block === headNow && r.status().failed === failed0 + 3)
worlds[NODE].head = 0
await r.refresh('base', ALL)
check('a head behind, even zero, keeps the reading', r.get('base', P)?.block === headNow && r.status().failed === failed0 + 4)
// A reader with no reading yet: a head of zero is no head, so it makes no reading at block 0.
const r0 = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: NODE }, now: () => t, freeRpcs: {} })
await r0.refresh('base', [P])
check('a head of zero: the cycle failed, no reading at block 0', r0.get('base', P) === null && r0.status().failed === 1, JSON.stringify(r0.status()))
worlds[NODE].head = headNow + 50; delete worlds[NODE].beacon[BC2]; t = Date.parse(r.status().chains.base.full_read_at) + FULL_READ_EVERY_MS
await r.refresh('base', ALL)
check('a beacon that does not answer: its proxy has no fingerprint, the others do, counted', r.get('base', BP) === null && r.get('base', P)?.block === headNow + 50 && r.status().beacon_unanswered >= 1)
check('status names the chain\'s block and time', r.status().chains.base?.block === headNow + 50)
worlds[NODE].beacon[BC2] = I1

console.log('the free nodes first, the host\'s node last')
{
  worlds[FREE] = fresh(); worlds[FREE2] = fresh(); worlds[FREE].head = worlds[FREE2].head = worlds[NODE].head = 3000
  let pf = 0
  const rf = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: NODE }, now: () => t, notYetPauseMs: 0, paceMs: 0, freeRpcs: { base: [{ url: FREE }, { url: FREE2 }] }, permit: () => { pf++; return true } })
  log.length = 0
  await rf.refresh('base', ALL)
  check('a free node answers, a second free node confirms: the host\'s node is never asked, and no permit is taken', log.some((x) => x.node === FREE && x.method === 'eth_getStorageAt') && log.some((x) => x.node === FREE2 && x.method === 'eth_getStorageAt') && !log.some((x) => x.node === NODE) && pf === 0 && rf.get('base', P)?.block === 3000 && rf.status().confirmed === 1)
  check('...the free nodes\' calls are counted apart, the host\'s are none, and the reading is not the host\'s', rf.status().usage.base.host_calls === 0 && rf.status().usage.base.free_calls === log.length && rf.status().usage.base.free_calls_by_method.eth_getStorageAt > 0 && rf.chainStatus('base').last_by_host === false)
  worlds[FREE].down = true; worlds[FREE].head = worlds[FREE2].head = worlds[NODE].head = 3100; t += 300e3; log.length = 0
  await rf.refresh('base', ALL)
  check('the first free node down: the next free one reads, the host\'s node confirms what it read again (one permit)', log.some((x) => x.node === FREE2 && x.method === 'eth_getLogs') && !log.some((x) => x.node === NODE && x.method === 'eth_getLogs') && log.some((x) => x.node === NODE && x.method === 'eth_getStorageAt') && pf === 1 && rf.get('base', P)?.block === 3100)
  worlds[FREE2].down = true; worlds[NODE].head = 3200; t += 300e3; log.length = 0
  await rf.refresh('base', ALL)
  check('every free node down: the host\'s node reads, after a permit', log.some((x) => x.node === NODE) && pf === 2 && rf.get('base', P)?.block === 3200 && rf.chainStatus('base').last_by_host === true)
  const u = rf.status().usage.base
  check('...its calls counted by method: the heads and the logs batch', u.host_calls_by_method.eth_blockNumber === 2 && u.host_calls_by_method.eth_getLogs >= 1 && u.host_calls_by_method.eth_getBlockByNumber === 1 && u.host_calls === Object.values(u.host_calls_by_method).reduce((s, n) => s + n, 0), JSON.stringify(u))
  check('chainStatus gives the same for /api/status', rf.chainStatus('base').host_calls === u.host_calls && rf.chainStatus('base').block === 3200 && rf.chainStatus('base').last_by_host === true)
  t = Date.parse(new Date(t).toISOString().slice(0, 10) + 'T00:00:00Z') + 86400e3 + 60e3
  check('...a new UTC day starts at zero', rf.chainStatus('base').host_calls === 0 && rf.chainStatus('base').day === new Date(t).toISOString().slice(0, 10))
  const ro = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: NODE, STP_CODE_RPC_FREE_BASE: 'off' }, now: () => t, freeRpcs: { base: [{ url: FREE2 }] } })
  log.length = 0; worlds[FREE2].down = false
  await ro.refresh('base', [P])
  check('STP_CODE_RPC_FREE_BASE=off: the host\'s node alone', log.length > 0 && log.every((x) => x.node === NODE))
  check('the built-in free nodes: Base\'s keyless five, then Robinhood Chain\'s public node and its second', CODE_FREE_RPCS.base.length === 5 && CODE_FREE_RPCS.base[0].url === 'https://base-rpc.publicnode.com' && CODE_FREE_RPCS.robinhood.length === 2 && CODE_FREE_RPCS.robinhood[0].url === 'https://rpc.mainnet.chain.robinhood.com' && CODE_FREE_RPCS.robinhood[1].url === ROBINHOOD_SECOND_FREE_RPC)
  // The host's node is any node that is not a free one, whatever its label: the chain's public node, set as
  // STP_RPC_BASE with a trailing slash, is still a free one, and asked once.
  const F1 = 'https://f1.test/base', F2 = 'https://f2.test/base'
  worlds[F1] = fresh(); worlds[F2] = fresh()
  let pp = 0
  const rp = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: F2 + '/' }, now: () => t, paceMs: 0, freeRpcs: { base: [{ url: F1 }, { url: F2 }] }, permit: () => { pp++; return true } })
  await rp.refresh('base', [P])
  // One free node and the same node as STP_RPC_BASE: no second node, so nothing is confirmed, and no host is there.
  const r1 = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: F1 + '/' }, now: () => t, paceMs: 0, freeRpcs: { base: [{ url: F1 }] }, permit: () => { pp++; return true } })
  await r1.refresh('base', [P])
  check('a node in the free list is free, however STP_RPC_BASE writes it: no permit, nothing counted as the host\'s', pp === 0 && rp.status().failed === 0 && rp.chainStatus('base').host_calls === 0 && rp.get('base', P) != null && r1.chainStatus('base').host_calls === 0 && r1.get('base', P) === null, JSON.stringify({ pp, rp: rp.status(), r1: r1.status() }))
}

console.log('a free node that lies')
{
  const L = 'https://liar.test/base', H = 'https://honest.test/base', HOST = 'https://host.test/base'
  for (const u of [L, H, HOST]) { worlds[u] = fresh(); worlds[u].head = 4000 }
  worlds[L].lie = { address: P, kind: 'eip1967', value: I2 }
  let pl = 0
  const rl = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: HOST }, now: () => t, paceMs: 0, notYetPauseMs: 0, freeRpcs: { base: [{ url: L }, { url: H }] }, permit: () => { pl++; return true } })
  log.length = 0
  await rl.refresh('base', [P, T])
  check('a free node answers a slot that is not there, the second free node disagrees: the host\'s node is read, and its answer kept', rl.get('base', P)?.implementation === I1 && rl.status().disagreed === 1 && log.some((x) => x.node === HOST && x.method === 'eth_getStorageAt') && pl === 1, JSON.stringify({ fp: rl.get('base', P), s: rl.status() }))
  // The lie is not kept anywhere: the next cycle (events, nothing to read) carries the host's reading.
  worlds[L].head = worlds[H].head = worlds[HOST].head = 4010; t += 300e3
  await rl.refresh('base', [P, T])
  check('...the next cycle carries the host\'s reading, not the lie', rl.get('base', P)?.implementation === I1 && rl.get('base', P)?.basis === 'no_upgrade_event')
  const r2 = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: HOST }, now: () => t, paceMs: 0, notYetPauseMs: 0, freeRpcs: { base: [{ url: L }] }, permit: () => true })
  await r2.refresh('base', [P])
  check('a lying free node confirmed by the host\'s node: the host\'s answer is kept', r2.get('base', P)?.implementation === I1 && r2.status().disagreed === 1)
  const r3 = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: HOST }, now: () => t, paceMs: 0, notYetPauseMs: 0, freeRpcs: { base: [{ url: L }, { url: H }] }, permit: () => false })
  await r3.refresh('base', [P])
  check('free nodes that disagree, and no permit for the host\'s node: nothing is kept (each asked first in turn)', r3.get('base', P) === null && r3.status().disagreed === 2 && r3.status().skipped_no_permit === 1 && r3.status().failed === 1, JSON.stringify(r3.status()))
  const r4 = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: 'https://nowhere.test/base' }, now: () => t, paceMs: 0, notYetPauseMs: 0, freeRpcs: { base: [{ url: H }] }, permit: () => true })
  await r4.refresh('base', [P])
  check('a free node with no second node that answers: nothing is kept, the cycle failed', r4.get('base', P) === null && r4.status().confirm_failed === 1 && r4.status().failed === 1, JSON.stringify(r4.status()))
}

console.log('a free node that lies about code, or hides an event')
{
  const L = 'https://liar2.test/base', H = 'https://honest2.test/base', HOST = 'https://host2.test/base'
  for (const u of [L, H, HOST]) { worlds[u] = fresh(); worlds[u].head = 4500 }
  // BAD has no fingerprint (its slot is not an address), so only its code tells the liar apart: a code hash kept from
  // the liar would be BAD's fingerprint once its slot names an address.
  worlds[L].lieCode = { address: BAD, code: proxyCode('77') }
  const rc = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: HOST }, now: () => t, paceMs: 0, notYetPauseMs: 0, freeRpcs: { base: [{ url: L }, { url: H }] }, permit: () => true })
  await rc.refresh('base', [P, BAD])
  for (const u of [L, H, HOST]) worlds[u].head = 4510
  t += 300e3
  await rc.refresh('base', [P, BAD])
  worlds[L].lieCode = null
  for (const u of [L, H, HOST]) { worlds[u].slot[BAD] = { eip1967: I1 }; worlds[u].head = 4520 }
  t += 300e3
  await rc.refresh('base', [P, BAD])
  check('a free node that lies about code alone: a disagreement, and the code kept is the chain\'s, never the liar\'s', rc.get('base', BAD)?.code_keccak === codeKeccak(worlds[H].code[BAD]) && rc.status().disagreed >= 1 && rc.get('base', P)?.implementation === I1, JSON.stringify({ bad: rc.get('base', BAD), s: rc.status() }))
  // An upgrade with its event, which the liar hides: the second free node shows it, the host's node settles it.
  for (const u of [L, H, HOST]) { worlds[u].slot[P] = { eip1967: I2 }; worlds[u].head = 4600 }
  for (const u of [H, HOST]) worlds[u].events.push({ address: P, topic: UPGRADE_TOPICS.Upgraded, block: 4590 })
  worlds[L].hideLogs = true
  const d0 = rc.status().disagreed
  t += 300e3
  await rc.refresh('base', [P, BAD])
  check('a free node that hides an upgrade event: its empty answer is not believed, the upgrade is read', rc.get('base', P)?.implementation === I2 && rc.status().disagreed > d0, JSON.stringify({ fp: rc.get('base', P), s: rc.status() }))
  worlds[L].hideLogs = false
  // Two honest free nodes outvote a lying one: the host's node is not asked.
  const H2 = 'https://honest3.test/base'
  worlds[H2] = fresh(); worlds[H2].head = 4500; worlds[L].head = worlds[H].head = worlds[HOST].head = 4500
  worlds[L].lie = { address: P, kind: 'eip1967', value: I2 }; worlds[H].slot[P] = { eip1967: I1 }
  let pv = 0
  const rv = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: HOST }, now: () => t, paceMs: 0, notYetPauseMs: 0, freeRpcs: { base: [{ url: L }, { url: H }, { url: H2 }] }, permit: () => { pv++; return true } })
  await rv.refresh('base', [P])
  check('a lying free node outvoted by two free nodes: their answer kept, the host\'s node not asked', rv.get('base', P)?.implementation === I1 && rv.status().disagreed === 1 && pv === 0, JSON.stringify({ pv, s: rv.status() }))
  worlds[L].lie = null
  // A confirmer that has not reached the pinned block: asked again, then the next node; not a disagreement.
  const L3 = 'https://ahead.test/base', B3 = 'https://behind.test/base', H3 = 'https://host3.test/base'
  for (const u of [L3, B3, H3]) { worlds[u] = fresh(); worlds[u].head = 7000 }
  worlds[B3].head = 6990
  const rb = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: H3 }, now: () => t, paceMs: 0, notYetPauseMs: 0, freeRpcs: { base: [{ url: L3 }, { url: B3 }] }, permit: () => true })
  log.length = 0
  await rb.refresh('base', [P])
  check('a confirmer behind the pinned block: asked again, then the next node confirms; no disagreement', rb.get('base', P)?.block === 7000 && rb.status().disagreed === 0 && rb.status().confirm_failed === 1 && rb.status().confirmed === 1 && log.some((x) => x.node === H3 && x.method === 'eth_getStorageAt'), JSON.stringify(rb.status()))
  check('...every read of every node at the pinned block, never at a tag', log.filter((x) => ['eth_getStorageAt', 'eth_getCode'].includes(x.method)).every((x) => x.params[x.params.length - 1] === hex(7000)))
}

console.log('one free node: Robinhood Chain\'s shape')
{
  const S = 'https://single.test/rh', SH = 'https://single-host.test/rh'
  for (const u of [S, SH]) { worlds[u] = fresh(); worlds[u].head = 8000 }
  let ps = 0
  const rs = createCodeReader({ fetchImpl, env: { STP_RPC_ROBINHOOD: SH }, now: () => t, paceMs: 0, notYetPauseMs: 0, freeRpcs: { robinhood: [{ url: S }] }, permit: () => { ps++; return true } })
  await rs.refresh('robinhood', [P, T])
  check('the whole read: the free node reads, the host\'s node confirms', rs.get('robinhood', P)?.block === 8000 && ps === 1 && rs.status().confirmed === 1)
  for (const u of [S, SH]) worlds[u].head = 8010
  t += 300e3; log.length = 0
  await rs.refresh('robinhood', [P, T])
  check('...an events cycle with nothing to read: the free node\'s logs alone, counted; the host\'s node not asked', rs.get('robinhood', P)?.block === 8010 && ps === 1 && !log.some((x) => x.node === SH) && rs.status().unconfirmed === 1 && rs.chainStatus('robinhood').free_nodes === 1 && rs.chainStatus('robinhood').host_node === true)
  // The host's node unset after a reading: the chain's public node is its one free node and there is no other node,
  // so its events answer is not taken alone.
  const PUB0 = ONCHAIN.robinhood.rpc
  worlds[PUB0] = fresh(); worlds[PUB0].head = worlds[SH].head = 8010
  const envS = { STP_RPC_ROBINHOOD: SH }
  const ru = createCodeReader({ fetchImpl, env: envS, now: () => t, paceMs: 0, notYetPauseMs: 0, freeRpcs: { robinhood: [{ url: PUB0 }] }, permit: () => true })
  await ru.refresh('robinhood', [P, T])
  delete envS.STP_RPC_ROBINHOOD
  worlds[PUB0].head = 8020
  t += 300e3
  await ru.refresh('robinhood', [P, T])
  check('one free node, the host\'s node unset: its events answer is not taken, nothing is carried', ru.get('robinhood', P)?.block === 8010 && ru.status().unconfirmed === 0 && ru.status().failed === 1 && ru.chainStatus('robinhood').host_node === false && bindingOf({ now: t + CODE_FRESH_S * 1000, registryAt: t, registryFreshS: 3600, fp: ru.get('robinhood', P) }).code_fingerprint_status === 'unavailable', JSON.stringify({ b: ru.get('robinhood', P)?.block, s: ru.status() }))
  const PUB = ONCHAIN.robinhood.rpc
  worlds[PUB] = fresh(); worlds[PUB].head = 8000
  const rn = createCodeReader({ fetchImpl, env: {}, now: () => t, paceMs: 0, notYetPauseMs: 0, freeRpcs: { robinhood: [{ url: PUB }] } })
  await rn.refresh('robinhood', [P])
  check('one free node and no host\'s node: nothing confirmed, nothing kept, and /api/status says why', rn.get('robinhood', P) === null && rn.status().failed === 1 && rn.chainStatus('robinhood').free_nodes === 1 && rn.chainStatus('robinhood').host_node === false)
  delete worlds[PUB]
}

console.log('two free nodes on Robinhood Chain (25.12)')
{
  // The built-in list: two operators, neither the host's keyed node's (dRPC), the second keyless, https, batched and paced.
  const rh = CODE_FREE_RPCS.robinhood
  const ops = rh.map((n) => operatorOf(n.url))
  check('Robinhood Chain\'s free nodes are run by two operators, neither of them the host\'s node\'s', ops.length === 2 && new Set(ops).size === 2 && ops.every((o) => o && o !== 'drpc.org' && o !== operatorOf('https://lb.drpc.live/x')), JSON.stringify(ops))
  check('...the second is keyless https, FREE_BATCH calls a batch, at least FREE_PACE_MS apart', /^https:\/\/[a-z0-9.-]+\/?$/.test(ROBINHOOD_SECOND_FREE_RPC) && rh[1].batch === FREE_BATCH && rh[1].paceMs >= FREE_PACE_MS)
  check('only Robinhood Chain takes a logs answer alone when its other free node does not answer', JSON.stringify(LOGS_ALONE_CHAINS) === JSON.stringify(['robinhood']))
  const S1 = 'https://pub.test/rh', S2 = 'https://second.test/rh', SH = 'https://keyed.test/rh'
  for (const u of [S1, S2, SH]) { worlds[u] = fresh(); worlds[u].head = 9000 }
  let ps = 0
  const rr = createCodeReader({ fetchImpl, env: { STP_RPC_ROBINHOOD: SH }, now: () => t, paceMs: 0, notYetPauseMs: 0, freeRpcs: { robinhood: [{ url: S1 }, { url: S2 }] }, permit: () => { ps++; return true } })
  log.length = 0
  await rr.refresh('robinhood', [P, T, BP])
  check('the whole read: the public node reads, the second free node confirms; the host\'s node not asked, no permit', rr.get('robinhood', P)?.block === 9000 && rr.get('robinhood', BP)?.beacon === BC && ps === 0 && !log.some((x) => x.node === SH) && rr.status().confirmed === 1 && rr.chainStatus('robinhood').free_nodes === 2, JSON.stringify({ ps, s: rr.status() }))
  for (const u of [S1, S2, SH]) worlds[u].head = 9010
  t += 300e3; log.length = 0
  await rr.refresh('robinhood', [P, T, BP])
  check('...an events cycle: the logs confirmed by the second free node, not taken alone; the host\'s node not asked', rr.get('robinhood', P)?.block === 9010 && rr.status().chains.robinhood.mode === 'events' && rr.status().confirmed === 2 && rr.status().unconfirmed === 0 && ps === 0 && log.some((x) => x.node === S2 && x.method === 'eth_getLogs') && !log.some((x) => x.node === SH), JSON.stringify(rr.status()))
  // The second free node down: the public node's logs answer is taken alone, counted, as with one free node; the cycle
  // stays an events read, so no whole read lands on the host's node.
  worlds[S2].down = true
  for (const u of [S1, S2, SH]) worlds[u].head = 9020
  t += 300e3; log.length = 0
  await rr.refresh('robinhood', [P, T, BP])
  check('the second free node down: the logs taken alone, counted; still an events read, the host\'s node not asked', rr.get('robinhood', P)?.block === 9020 && rr.status().chains.robinhood.mode === 'events' && rr.status().unconfirmed === 1 && rr.status().logs_failed === 0 && ps === 0 && !log.some((x) => x.node === SH), JSON.stringify(rr.status()))
  // The second free node refuses the logs only (a window older than its operator serves keyless): the same.
  worlds[S2].down = false; worlds[S2].logsFail = true
  for (const u of [S1, S2, SH]) worlds[u].head = 9030
  t += 300e3
  await rr.refresh('robinhood', [P, T, BP])
  check('...its logs refused: taken alone again, counted, still an events read', rr.get('robinhood', P)?.block === 9030 && rr.status().chains.robinhood.mode === 'events' && rr.status().unconfirmed === 2 && rr.status().logs_failed === 0, JSON.stringify(rr.status()))
  worlds[S2].logsFail = false
  // The public node refuses the logs and the second answers: the second's answer is never taken alone; the cycle reads
  // every slot on the public node, the second confirming them, and the host's node is still not asked.
  worlds[S1].logsFail = true
  for (const u of [S1, S2, SH]) worlds[u].head = 9035
  t += 300e3; log.length = 0
  await rr.refresh('robinhood', [P, T, BP])
  check('the public node refusing the logs: the second\'s answer not taken alone, every slot read, the host\'s node not asked', rr.get('robinhood', P)?.block === 9035 && rr.status().chains.robinhood.mode === 'full' && rr.status().unconfirmed === 2 && rr.status().logs_failed === 1 && ps === 0 && !log.some((x) => x.node === SH), JSON.stringify({ ps, s: rr.status() }))
  worlds[S1].logsFail = false
  // The second free node answers otherwise: never taken alone. The public node hides an upgrade the second sees; the
  // host's node settles, and the upgrade is read.
  for (const u of [S1, S2, SH]) { worlds[u].slot[P] = { eip1967: I2 }; worlds[u].head = 9040 }
  for (const u of [S2, SH]) worlds[u].events.push({ address: P, topic: UPGRADE_TOPICS.Upgraded, block: 9035 })
  worlds[S1].hideLogs = true
  const d0 = rr.status().disagreed, u0 = rr.status().unconfirmed
  t += 300e3
  await rr.refresh('robinhood', [P, T, BP])
  check('two free nodes that disagree on the logs: never taken alone, the host\'s node settles, the upgrade is read', rr.get('robinhood', P)?.implementation === I2 && rr.status().disagreed > d0 && rr.status().unconfirmed === u0 && ps === 1, JSON.stringify({ fp: rr.get('robinhood', P), s: rr.status(), ps }))
  worlds[S1].hideLogs = false
  // A disagreement with no permit for the host's node: nothing settles it, so it is never taken alone; the cycle reads
  // every slot instead (the two free nodes agree on the slots).
  const S3 = 'https://pub3.test/rh', S4 = 'https://second4.test/rh', SH4 = 'https://keyed4.test/rh'
  for (const u of [S3, S4, SH4]) { worlds[u] = fresh(); worlds[u].head = 9000 }
  const rq = createCodeReader({ fetchImpl, env: { STP_RPC_ROBINHOOD: SH4 }, now: () => t, paceMs: 0, notYetPauseMs: 0, freeRpcs: { robinhood: [{ url: S3 }, { url: S4 }] }, permit: () => false })
  await rq.refresh('robinhood', [P, T])
  for (const u of [S3, S4, SH4]) worlds[u].head = 9010
  worlds[S4].events.push({ address: P, topic: UPGRADE_TOPICS.AdminChanged, block: 9005 })
  t += 300e3
  await rq.refresh('robinhood', [P, T])
  check('two free nodes that disagree and no permit for the host\'s node: not taken alone, every slot read', rq.status().chains.robinhood.mode === 'full' && rq.status().unconfirmed === 0 && rq.status().logs_failed === 1 && rq.chainStatus('robinhood').logs_failed_last?.reason === 'nodes_disagree', JSON.stringify(rq.status()))
  for (const u of [S3, S4, SH4]) delete worlds[u]
  // The second free node down and no host's node (STP_RPC_ROBINHOOD unset: the chain's public node is the first free
  // one, so there is no host's node): nothing is taken alone, nothing is carried.
  const PUB = ONCHAIN.robinhood.rpc
  worlds[PUB] = fresh(); worlds[S2] = fresh(); worlds[PUB].head = worlds[S2].head = 9040
  const rz = createCodeReader({ fetchImpl, env: {}, now: () => t, paceMs: 0, notYetPauseMs: 0, freeRpcs: { robinhood: [{ url: PUB }, { url: S2 }] } })
  await rz.refresh('robinhood', [P])
  worlds[S2].down = true
  for (const u of [PUB, S2]) worlds[u].head = 9050
  t += 300e3
  await rz.refresh('robinhood', [P])
  check('the second free node down and no host\'s node: the logs not taken alone, nothing carried', rz.get('robinhood', P)?.block === 9040 && rz.chainStatus('robinhood').host_node === false && rz.status().unconfirmed === 0 && rz.status().failed === 1, JSON.stringify({ b: rz.get('robinhood', P)?.block, s: rz.status() }))
  worlds[S2].down = false
  delete worlds[PUB]
  // The public node fails the cycle (wholly down, its head behind the last reading, or a slot read after its logs
  // answered, its logs failing when asked again): the cycle falls through to the second free node, whose events answer
  // is never taken alone. It hides an upgrade the public node and the host's node hold: the cycle reads every slot, the
  // host's node confirms, the upgrade is read.
  const fallThroughs = [
    ['wholly down', (w) => { w.down = true }],
    ['its head behind the last reading', (w) => { w.head = 9000 }],
    ['failing a slot read after its logs', (w) => { w.failSlotOf = '*'; w.logsOkCalls = 1 }],
  ]
  for (const [what, breakPublic] of fallThroughs) {
    const W1 = 'https://w1.test/rh', W2 = 'https://w2.test/rh', WH = 'https://wh.test/rh'
    for (const u of [W1, W2, WH]) { worlds[u] = fresh(); worlds[u].head = 9100 }
    let pw = 0
    const rw = createCodeReader({ fetchImpl, env: { STP_RPC_ROBINHOOD: WH }, now: () => t, paceMs: 0, notYetPauseMs: 0, freeRpcs: { robinhood: [{ url: W1 }, { url: W2 }] }, permit: () => { pw++; return true } })
    await rw.refresh('robinhood', [P, T])
    for (const u of [W1, W2, WH]) { worlds[u].slot[P] = { eip1967: I2 }; worlds[u].head = 9110 }
    for (const u of [W1, WH]) worlds[u].events.push({ address: P, topic: UPGRADE_TOPICS.Upgraded, block: 9105 })
    worlds[W2].hideLogs = true
    breakPublic(worlds[W1])
    const u0 = rw.status().unconfirmed
    t += 300e3; log.length = 0
    await rw.refresh('robinhood', [P, T])
    check(`the public node ${what}, the second hides an upgrade: never taken alone, the host's node confirms, the upgrade is read`, rw.get('robinhood', P)?.implementation === I2 && rw.get('robinhood', P)?.basis !== 'no_upgrade_event' && rw.status().unconfirmed === u0 && rw.status().chains.robinhood.mode === 'full' && pw === 1 && log.some((x) => x.node === WH), JSON.stringify({ fp: rw.get('robinhood', P), s: rw.status(), pw }))
    for (const u of [W1, W2, WH]) delete worlds[u]
  }
  // A free list the host names: the logs are taken alone only from the chain's own public node, and only when it is
  // listed first.
  {
    const PUB = ONCHAIN.robinhood.rpc, E2 = 'https://e2.test/rh', EH = 'https://eh.test/rh'
    for (const [order, first, takenAlone] of [[`${E2},${PUB}`, E2, false], [`${PUB},${E2}`, PUB, true]]) {
      for (const u of [PUB, E2, EH]) { worlds[u] = fresh(); worlds[u].head = 9200 }
      const re = createCodeReader({ fetchImpl, env: { STP_RPC_ROBINHOOD: EH, STP_CODE_RPC_FREE_ROBINHOOD: order }, now: () => t, paceMs: 0, notYetPauseMs: 0, permit: () => true })
      await re.refresh('robinhood', [P, T])
      worlds[first === PUB ? E2 : PUB].down = true
      for (const u of [PUB, E2, EH]) worlds[u].head = 9210
      t += 300e3
      await re.refresh('robinhood', [P, T])
      const s = re.status()
      check(`STP_CODE_RPC_FREE_ROBINHOOD with ${first === PUB ? 'the public node' : 'another node'} first, the other free node down: ${takenAlone ? 'taken alone, an events read' : 'not taken alone, every slot read'}`, takenAlone ? s.unconfirmed === 1 && s.chains.robinhood.mode === 'events' : s.unconfirmed === 0 && s.chains.robinhood.mode === 'full' && s.logs_failed === 1, JSON.stringify(s))
      for (const u of [PUB, E2, EH]) delete worlds[u]
    }
  }
  // A window deeper than the second node serves keyless (after an outage): refused there, so the public node's answer
  // ends unconfirmed, taken alone and counted, an events read; the next short window is confirmed there again.
  {
    const D1 = 'https://d1.test/rh', D2 = 'https://d2.test/rh', DH = 'https://dh.test/rh'
    for (const u of [D1, D2, DH]) { worlds[u] = fresh(); worlds[u].head = 9000 }
    worlds[D2].logsDepth = 200
    let pd = 0
    const rd = createCodeReader({ fetchImpl, env: { STP_RPC_ROBINHOOD: DH }, now: () => t, paceMs: 0, notYetPauseMs: 0, freeRpcs: { robinhood: [{ url: D1 }, { url: D2 }] }, permit: () => { pd++; return true } })
    await rd.refresh('robinhood', [P, T])
    for (const u of [D1, D2, DH]) worlds[u].head = 9500
    t += 300e3
    await rd.refresh('robinhood', [P, T])
    check('a window deeper than the second node serves keyless: refused there, the public node\'s answer unconfirmed, taken alone, an events read', rd.get('robinhood', P)?.block === 9500 && rd.status().chains.robinhood.mode === 'events' && rd.status().unconfirmed === 1 && rd.status().confirm_failed >= 1 && pd === 0, JSON.stringify(rd.status()))
    const c0 = rd.status().confirmed
    for (const u of [D1, D2, DH]) worlds[u].head = 9510
    t += 300e3
    await rd.refresh('robinhood', [P, T])
    check('...the next short window is confirmed there again', rd.get('robinhood', P)?.block === 9510 && rd.status().confirmed === c0 + 1 && rd.status().unconfirmed === 1, JSON.stringify(rd.status()))
    for (const u of [D1, D2, DH]) delete worlds[u]
  }
  // Base keeps its rule: two free nodes, the second down, the logs are not taken alone, the cycle reads every slot.
  const B1 = 'https://b1.test/base', B2 = 'https://b2.test/base', BH = 'https://bh.test/base'
  for (const u of [B1, B2, BH]) { worlds[u] = fresh(); worlds[u].head = 9000 }
  const rb2 = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: BH }, now: () => t, paceMs: 0, notYetPauseMs: 0, freeRpcs: { base: [{ url: B1 }, { url: B2 }] }, permit: () => true })
  await rb2.refresh('base', [P, T])
  worlds[B2].logsFail = true
  for (const u of [B1, B2, BH]) worlds[u].head = 9010
  t += 300e3
  await rb2.refresh('base', [P, T])
  check('Base, its other free node refusing the logs: not taken alone, the cycle reads every slot', rb2.status().chains.base.mode === 'full' && rb2.status().unconfirmed === 0 && rb2.status().logs_failed === 1 && rb2.chainStatus('base').logs_failed_last?.reason === 'unconfirmed', JSON.stringify(rb2.status()))
  for (const u of [S1, S2, SH, B1, B2, BH]) delete worlds[u]
}

console.log('a whole read that keeps failing ages the answers out')
{
  const AG = 'https://age.test/base'
  worlds[AG] = fresh(); worlds[AG].head = 5000
  let ta = t
  const ra = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: AG }, now: () => ta, freeRpcs: {} })
  await ra.refresh('base', [P])
  const read0 = ra.get('base', P)
  ta += FULL_READ_EVERY_MS - 600e3; worlds[AG].head = 5100
  await ra.refresh('base', [P])
  check('an events cycle before the whole read is due: carried, served', ra.get('base', P)?.basis === 'no_upgrade_event' && bindingOf({ now: ta, registryAt: ta, registryFreshS: 3600, fp: ra.get('base', P) }).code_fingerprint_status === 'read')
  ta += 900e3; worlds[AG].head = 5200; worlds[AG].failSlotOf = '*'
  await ra.refresh('base', [P])
  check('the whole read is due and fails: the reading is not carried on', ra.get('base', P)?.block === 5100 && ra.status().chains.base.mode === 'events')
  ta += CODE_FRESH_S * 1000 + 1000
  check('...and the answers say unavailable once it ages out, though the logs still answer', bindingOf({ now: ta, registryAt: ta, registryFreshS: 3600, fp: ra.get('base', P) }).code_fingerprint_status === 'unavailable' && read0.slots_read_at === ra.get('base', P).slots_read_at)
}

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
  const rl = createCodeReader({ fetchImpl: lagging, env: { STP_RPC_BASE: NODE }, now: () => t, notYetPauseMs: 0, freeRpcs: {} })
  behind = 2
  await rl.refresh('base', [P, T])
  check('two batches answered "block not found", the third read: a reading, the retries counted', rl.get('base', T)?.block === worlds[NODE].head && rl.status().not_yet_retries === 2 && rl.status().failed === 0, JSON.stringify(rl.status()))
  const r3 = createCodeReader({ fetchImpl: lagging, env: { STP_RPC_BASE: NODE }, now: () => t, notYetPauseMs: 0, freeRpcs: {} })
  behind = 99; batches = 0
  await r3.refresh('base', [P, T])
  check('a node that stays behind: three tries in all, then the cycle fails as before', batches === 3 && r3.get('base', T) === null && r3.status().failed === 1, JSON.stringify({ batches, s: r3.status() }))
  behind = 0
}

console.log('a restart carries on from the reading kept on disk (node budget, 15.12)')
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'code-reader-'))
  worlds[FREE] = fresh(); worlds[FREE2] = fresh(); worlds[FREE].head = worlds[FREE2].head = worlds[NODE].head = 5000
  const make = (o = {}) => createCodeReader({ fetchImpl, env: { STP_RPC_BASE: NODE }, now: () => t, notYetPauseMs: 0, paceMs: 0, freeRpcs: { base: [{ url: FREE }, { url: FREE2 }] }, dir, ...o })
  const first = make()
  await first.refresh('base', ALL)
  const file = path.join(dir, 'code-reader-base.json')
  check('a cycle that answered writes the chain\'s reading, code hashes and beacons, whole', fs.existsSync(file) && !fs.existsSync(file + '.tmp') && stateOf('base', JSON.parse(fs.readFileSync(file, 'utf8'))) !== null && first.status().chains.base.mode === 'full')
  // The restart: a new reader on the same directory, a few blocks later, every node up.
  worlds[FREE].head = worlds[FREE2].head = worlds[NODE].head = 5020; t += 60e3; log.length = 0
  const again = make()
  check('...a new reader serves the kept fingerprints before its first cycle', again.get('base', P) === null || again.get('base', P)?.block === 5000)
  await again.refresh('base', ALL)
  const asked = (m, node = null) => log.filter((x) => x.method === m && (node == null || x.node === node)).length
  check('a restart with the reading on disk makes no eth_getStorageAt and no eth_getCode call on the host\'s paid node', asked('eth_getStorageAt', NODE) === 0 && asked('eth_getCode', NODE) === 0 && again.status().usage.base.host_calls === 0, JSON.stringify(again.status().usage.base))
  // Only what a running reader's events cycle reads: the proxies of a kind that emits no upgrade event (every cycle), and
  // an address with no code (never kept). No carried token's slots, and no code that was read before.
  const neverCarried = new Set([X, LG, BAD, EMPTY, U])
  const slotOf = log.filter((x) => x.method === 'eth_getStorageAt').map((x) => x.params[0])
  const codeOf = log.filter((x) => x.method === 'eth_getCode').map((x) => x.params[0])
  check('...nor on any node, beyond what a running reader\'s events cycle reads: an events read from the kept block, no carried slot, no code read again', slotOf.every((a) => neverCarried.has(a)) && codeOf.every((a) => a === EMPTY) && !slotOf.includes(P) && !slotOf.includes(BP) && again.status().chains.base.mode === 'events' && again.get('base', P)?.block === 5020 && again.get('base', P)?.basis === 'no_upgrade_event', JSON.stringify({ s: [...new Set(slotOf)], c: [...new Set(codeOf)], st: again.status().chains.base }))
  // Whole again once FULL_READ_EVERY_MS has passed since the kept whole read, restart or not.
  t += FULL_READ_EVERY_MS; worlds[FREE].head = worlds[FREE2].head = worlds[NODE].head = 5040; log.length = 0
  const later = make()
  await later.refresh('base', ALL)
  check('a restart past FULL_READ_EVERY_MS since the kept whole read reads every slot, as a running reader would', later.status().chains.base.mode === 'full' && log.some((x) => x.method === 'eth_getStorageAt' && x.params[0] === P) && log.filter((x) => x.method === 'eth_getCode').every((x) => x.params[0] === EMPTY))
  // A file that is not whole or not well formed is not used at all: a whole read, as with none.
  const kept = JSON.parse(fs.readFileSync(file, 'utf8'))
  const bad = [
    ['cut short', fs.readFileSync(file, 'utf8').slice(0, 200)],
    ['another schema', JSON.stringify({ ...kept, _schema_version: '0.9' })],
    ['another chain', JSON.stringify({ ...kept, chain: 'robinhood' })],
    ['a fingerprint dated past the reading', JSON.stringify({ ...kept, fingerprints: kept.fingerprints.map((fp, i) => (i ? fp : { ...fp, block: kept.block + 1 })) })],
    ['a fingerprint without its code hash', JSON.stringify({ ...kept, codes: kept.codes.filter(([a]) => a !== P) })],
    ['an empty code kept', JSON.stringify({ ...kept, codes: [...kept.codes, [EMPTY, codeKeccak('0x'), false]] })],
  ]
  for (const [what, text] of bad) {
    fs.writeFileSync(file, text); log.length = 0
    const lines = []
    const r = make({ log: (l) => lines.push(l) })
    worlds[FREE].head = worlds[FREE2].head = worlds[NODE].head += 10; t += 60e3
    await r.refresh('base', ALL)
    check(`a state file ${what}: not used, every slot read, said with a fixed word`, r.status().chains.base.mode === 'full' && asked('eth_getStorageAt') > 0 && lines.includes('[code] base: state_unreadable'), JSON.stringify(lines))
  }
  const none = createCodeReader({ fetchImpl, env: { STP_RPC_BASE: NODE }, now: () => t, notYetPauseMs: 0, paceMs: 0, freeRpcs: { base: [{ url: FREE }, { url: FREE2 }] } })
  log.length = 0
  await none.refresh('base', ALL)
  check('without a directory nothing is kept or read back: a first cycle reads every slot, as before', none.status().chains.base.mode === 'full' && asked('eth_getStorageAt') > 0)
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('a free node is asked in batches it answers whole (15.12)')
{
  check('Base\'s free nodes: FREE_BATCH calls a batch, at least FREE_PACE_MS apart', CODE_FREE_RPCS.base.every((n) => n.batch === FREE_BATCH && n.paceMs >= FREE_PACE_MS) && FREE_BATCH <= 25 && FREE_PACE_MS >= 1000)
  worlds[FREE] = fresh(); worlds[FREE2] = fresh(); worlds[FREE].head = worlds[FREE2].head = 6000
  const sizes = []
  const sized = async (url, init) => { const b = JSON.parse(init.body); if (Array.isArray(b) && String(url) === FREE) sizes.push(b.length); return fetchImpl(url, init) }
  const rb = createCodeReader({ fetchImpl: sized, env: { STP_RPC_BASE: NODE }, now: () => t, notYetPauseMs: 0, paceMs: 0, freeRpcs: { base: [{ url: FREE, batch: 3 }, { url: FREE2 }] } })
  await rb.refresh('base', ALL)
  check('...a node\'s own batch size is kept to: no batch to it is larger', sizes.length > 1 && sizes.every((n) => n <= 3) && rb.status().chains.base.mode === 'full', JSON.stringify(sizes))
}

console.log('Base carries by events: each operator asked in the groups it takes (16.12)')
{
  // Base every cycle in whole: publicnode.com refused the logs in groups of a hundred (HTTP 403, ten at most), and that
  // refusal ended the events read before any other free node was asked.
  const PN = 'https://base-rpc.publicnode.com', F3 = 'https://free3.test/base'
  const many = Array.from({ length: 35 }, (_, i) => '0x' + (0xc000 + i).toString(16).padStart(40, '0'))
  const world = () => { const w = fresh(); for (const a of many) { w.code[a] = proxyCode('01'); w.slot[a] = { eip1967: I1 } } w.head = 7000; return w }
  worlds[PN] = world(); worlds[PN].maxAddresses = 10; worlds[FREE2] = world(); worlds[F3] = world()
  const pnBatches = [] // the size of every logs batch publicnode got
  const sized = async (url, init) => { const b = JSON.parse(init.body); if (String(url) === PN && Array.isArray(b) && b.some((m) => m.method === 'eth_getLogs')) pnBatches.push(b.length); return fetchImpl(url, init) }
  const make = () => createCodeReader({ fetchImpl: sized, env: { STP_RPC_BASE: NODE }, now: () => t, notYetPauseMs: 0, paceMs: 0, freeRpcs: { base: [{ url: PN, batch: 5 }, { url: FREE2 }, { url: F3 }] } })
  const step = async (r, list) => { for (const u of [PN, FREE2, F3, NODE]) worlds[u].head += 100; t += 300e3; log.length = 0; pnBatches.length = 0; await r.refresh('base', list) }
  check('publicnode.com and pocket.network: ten addresses an eth_getLogs, every other operator the caller\'s own cap', logsAddressesFor(PN, 100) === 10 && logsAddressesFor(FREE2, 100) === 100 && OPERATOR_LOGS_ADDRESSES['publicnode.com'] === 10 && logsAddressesFor('https://base.api.pocket.network', 100) === 10)
  const r = make()
  worlds[NODE].head = 7000
  await r.refresh('base', many)
  await step(r, many)
  const pnLogs = log.filter((x) => x.node === PN && x.method === 'eth_getLogs')
  check('a cycle after a whole read carries by events on Base, no slot read, nothing asked of the host\'s node', r.status().chains.base.mode === 'events' && r.status().logs_failed === 0 && !log.some((x) => x.method === 'eth_getStorageAt') && !log.some((x) => x.node === NODE), JSON.stringify({ m: r.status().chains.base.mode, f: r.status().logs_failed, last: r.chainStatus('base').logs_failed_last }))
  check('...publicnode asked every watched token, ten at most in one eth_getLogs, its batches no larger than its own', pnLogs.length === 4 && pnLogs.every((x) => x.params[0].address.length <= 10) && new Set(pnLogs.flatMap((x) => x.params[0].address)).size === many.length && pnBatches.length === 2 && pnBatches.every((n) => n <= 5), JSON.stringify(pnBatches))
  check('...and confirmed by a second operator: the empty answer of one node is not taken alone', log.some((x) => x.node === FREE2 && x.method === 'eth_getLogs') && r.status().confirmed > 0)
  check('...an upgrade event on a watched token is still seen through the groups of ten', await (async () => { for (const u of [PN, FREE2, F3]) worlds[u].events.push({ address: many[33], topic: UPGRADE_TOPICS[0] ?? Object.values(UPGRADE_TOPICS).flat()[0], block: worlds[u].head + 50 }); await step(r, many); return log.some((x) => x.method === 'eth_getStorageAt' && x.params[0] === many[33]) && !log.some((x) => x.method === 'eth_getStorageAt' && x.params[0] === many[0]) })())
  // The confirming operator answers one logs batch "too many requests": that batch is asked once more, still by events.
  let busyLeft = 1, busyStatus = 429, logsAsked2 = 0
  const busyFetch = async (url, init) => { const b = JSON.parse(init.body); if (String(url) === FREE2 && busyLeft > 0 && Array.isArray(b) && b.some((m) => m.method === 'eth_getLogs')) { busyLeft--; logsAsked2++; return { ok: false, status: busyStatus, json: async () => ({}), text: async () => '' } } return sized(url, init) }
  const rb2 = createCodeReader({ fetchImpl: busyFetch, env: { STP_RPC_BASE: NODE }, now: () => t, notYetPauseMs: 0, paceMs: 0, freeRpcs: { base: [{ url: PN, batch: 5 }, { url: FREE2 }] } })
  await rb2.refresh('base', many)
  await step(rb2, many)
  check('a logs batch refused as too many requests (429) is asked once more: still by events, confirmed, the retry counted', rb2.status().chains.base.mode === 'events' && rb2.status().busy_retries === 1 && rb2.status().logs_failed === 0 && busyLeft === 0, JSON.stringify({ m: rb2.status().chains.base.mode, b: rb2.status().busy_retries, last: rb2.chainStatus('base').logs_failed_last }))
  busyLeft = 2
  await step(rb2, many)
  check('...once only: a node still busy fails the read, and with no other operator the cycle reads every slot', rb2.status().chains.base.mode === 'full' && rb2.status().busy_retries === 2 && rb2.chainStatus('base').logs_failed_last?.reason === 'unconfirmed')
  busyLeft = 2; busyStatus = 503; logsAsked2 = 0
  await step(rb2, many)
  check('...and only a 429: any other HTTP refusal (503) is not asked again, the read fails as before', logsAsked2 === 1 && busyLeft === 1 && rb2.status().busy_retries === 2 && rb2.status().chains.base.mode === 'full', JSON.stringify({ logsAsked2, b: rb2.status().busy_retries }))
  // The cycle's node fails the logs read: the next free node answers it, and a third must agree.
  worlds[PN].logsFail = true
  await step(r, many)
  check('the cycle\'s node fails the events read: the next free node answers, a third confirms, still by events', r.status().chains.base.mode === 'events' && log.some((x) => x.node === F3 && x.method === 'eth_getLogs') && r.status().logs_failed === 0, JSON.stringify(r.chainStatus('base').logs_failed_last))
  // Only one free node left that answers: nothing is taken alone, the cycle reads in whole and says why.
  worlds[F3].logsFail = true
  await step(r, many)
  const last = r.chainStatus('base').logs_failed_last
  check('one free node answering alone: not taken, every slot read, and chainStatus says why in closed words', r.status().chains.base.mode === 'full' && r.status().logs_failed === 1 && last && last.reason === 'unconfirmed' && last.confirm === 'node_error' && LOGS_FAILURES.includes(last.reason) && !/https?:|test\//.test(JSON.stringify(last)), JSON.stringify(last))
  check('...a node\'s own words never become a reason', ['logs_behind', 'bad_answer', 'unconfirmed', 'nodes_disagree', 'node_error'].join() === LOGS_FAILURES.join())
  worlds[PN].logsFail = false; worlds[F3].logsFail = false
  delete worlds[PN]; delete worlds[F3]
}

console.log('read-only')
check('the nodes were asked only the six read-only methods', [...methodsAsked].every((m) => ['eth_blockNumber', 'eth_getLogs', 'eth_getBlockByNumber', 'eth_getStorageAt', 'eth_getCode', 'eth_call'].includes(m)) && methodsAsked.size === 6, [...methodsAsked].join())

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
