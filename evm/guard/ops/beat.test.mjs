// evm/guard/ops/beat.test.mjs: the beat job decides as Spec A §5 says. It beats only when every answering node shows
// every intended halt on chain at the safe head, and a failure never beats. Fake nodes only; no network, no real key
// (the key below is keccak of a published test string).
//
// Run: node evm/guard/ops/beat.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { parseIntended, missingHalts, beatDecision, feesFor, runBeat, callTimeout, KEY_CREDENTIAL, MAX_FEE_PER_GAS, RECEIPT_WAIT_MS, RPC_TIMEOUT_MS, RUN_BUDGET_MS, SEND_RESERVE_MS } from './beat.mjs'
import { calldata, selector, BEATER, words, decodeGlobal } from './guard-chain.mjs'
import { addressOfKey, checksumAddress } from '../../core/stocks/evm-tx.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const throws = (f) => { try { f(); return false } catch (_) { return true } }
const NOW = 1_800_000_000
const T = '0x' + '11'.repeat(20)

// 1. The intended-halts file.
check('absent file: nothing intended', parseIntended(null, NOW).length === 0)
const file = JSON.stringify({ v: 1, halts: [{ scope: 'token', token: T, reason: 1, until: NOW + 600 }, { scope: 'issuer', issuer: 2, reason: 3, until: NOW + 60 }, { scope: 'all', reason: 5, until: NOW - 1 }] })
const it = parseIntended(file, NOW)
check('a halt whose end has passed is owed nothing', it.length === 2 && it.every((h) => h.until > NOW))
check('a malformed file is an error (no beat), not an empty list', throws(() => parseIntended('{"halts":[]}', NOW)) && throws(() => parseIntended('not json', NOW)) &&
  throws(() => parseIntended(JSON.stringify({ v: 1, halts: [{ scope: 'token', token: '0x12', reason: 1, until: NOW + 1 }] }), NOW)) &&
  throws(() => parseIntended(JSON.stringify({ v: 1, halts: [{ scope: 'all', reason: 0, until: NOW + 1 }] }), NOW)) &&
  throws(() => parseIntended(JSON.stringify({ v: 1, halts: [{ scope: 'issuer', issuer: 7, reason: 1, until: NOW + 1 }] }), NOW)))

// 2. Reconcile: a lease covers a halt when it ends no earlier than intended.
const h = { scope: 'token', token: T, reason: 1, until: NOW + 600 }
check('a lease ending later covers the halt', missingHalts([h], () => ({ until: NOW + 900, reason: 1 })).length === 0)
check('a lease ending earlier does not', missingHalts([h], () => ({ until: NOW + 599, reason: 1 })).length === 1)
check('no lease does not', missingHalts([h], () => ({ until: 0, reason: 0 })).length === 1 && missingHalts([h], () => null).length === 1)

// 3. The decision.
const good = (host) => ({ host, ok: true, chainId: 84532, code: true, role: true, missing: [] })
check('two good nodes: beat', beatDecision({ nodes: [good('a'), good('b')] }).beat === true)
check('one node answering: no beat', beatDecision({ nodes: [good('a'), { host: 'b', ok: false, error: 'x' }] }).reason === 'too_few_nodes')
check('a node on another chain: no beat', beatDecision({ nodes: [good('a'), { ...good('b'), chainId: 8453 }] }).reason === 'wrong_chain')
check('no contract at the address on a node: no beat', beatDecision({ nodes: [good('a'), { ...good('b'), code: false }] }).reason === 'no_contract')
check('the role not granted (or revoked): no beat', beatDecision({ nodes: [good('a'), { ...good('b'), role: false }] }).reason === 'no_role')
check('an intended halt missing on ONE node: no beat', beatDecision({ nodes: [good('a'), { ...good('b'), missing: [h] }] }).reason === 'halt_missing')
check('a failed node does not veto when two others agree', beatDecision({ nodes: [good('a'), { host: 'b', ok: false, error: 'x' }, good('c')] }).beat === true)

// 4. Fees.
const f = feesFor({ baseFeePerGas: '0x1312d00', priorityFeePerGas: '0xf4240', gas: '0x7530', balance: 10n ** 15n })
check('fees: base doubled plus priority, gas with a quarter more', f.send && f.maxFeePerGas === 20_000_000n * 2n + 1_000_000n && f.gasLimit === 37_500n)
check('fees: over the cap is refused', feesFor({ baseFeePerGas: MAX_FEE_PER_GAS, priorityFeePerGas: 0, gas: 30000, balance: 10n ** 18n }).reason === 'gas_over_cap')
check('fees: a balance below one beat is refused', feesFor({ baseFeePerGas: 1_000_000, priorityFeePerGas: 1, gas: 30000, balance: 10 }).reason === 'balance_low')

// 5. Encoding of the calls.
check('beat() selector', calldata.beat() === selector('beat()') && calldata.beat().length === 10)
check('halt(address[],uint16,uint32): offset, reason, duration, length, items', calldata.halt([T], 5, 3600).slice(10) === '60'.padStart(64, '0') + '5'.padStart(64, '0') + 'e10'.padStart(64, '0') + '1'.padStart(64, '0') + T.slice(2).padStart(64, '0'))
check('global() decodes three words', decodeGlobal('0x' + '1'.padStart(64, '0') + '2'.padStart(64, '0') + '3'.padStart(64, '0')).allReason === 3)
check('a reply that is not whole words is refused', words('0x1234') === null && words(null) === null)

// 6. A whole run against fake nodes.
const key = Buffer.from(keccak_256(Buffer.from('posguard beat TEST-ONLY key, published, never for real use')))
const me = checksumAddress(addressOfKey(key)).toLowerCase()
const GUARD = '0xac9c9e13bb406632a33a928a88c6f9ae19e71933'
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beat-'))
fs.writeFileSync(path.join(dir, KEY_CREDENTIAL), key.toString('hex') + '\n')
const rec = path.join(dir, 'rec.json')
fs.writeFileSync(rec, JSON.stringify({ testnet: true, chain_id: 84532, contracts: { PosGuard: { address: GUARD } } }))
const w = (v) => '0x' + BigInt(v).toString(16).padStart(64, '0')

function fakeFetch ({ role = true, lease = 0, chainId = 84532, down = [], revert = false, mined = true, priority = '0xf4240' } = {}) {
  const sent = []
  const f = async (url, opts) => {
    const host = new URL(url).host
    if (down.includes(host)) throw Object.assign(new Error('down'), { name: 'TimeoutError' })
    const { method, params } = JSON.parse(opts.body)
    const ok = (result) => ({ ok: true, json: async () => ({ result }) })
    if (method === 'eth_chainId') return ok('0x' + chainId.toString(16))
    if (method === 'eth_getCode') return ok('0x6080')
    if (method === 'eth_call') {
      const d = params[0].data
      if (d.startsWith(selector('hasRole(bytes32,address)'))) return ok(w(role ? 1 : 0))
      if (d === calldata.global()) return ok(w(0) + w(0).slice(2) + w(0).slice(2))
      if (d.startsWith(selector('tokenLease(address)'))) return ok(w(lease) + w(1).slice(2))
      return ok(w(0) + w(0).slice(2))
    }
    if (method === 'eth_getTransactionCount') return ok('0x3')
    if (method === 'eth_getBlockByNumber') return ok({ baseFeePerGas: '0x4c4b40' })
    if (method === 'eth_maxPriorityFeePerGas') return ok(priority)
    if (method === 'eth_getBalance') return ok('0x38d7ea4c68000')
    if (method === 'eth_estimateGas') return ok('0x7530')
    if (method === 'eth_sendRawTransaction') { sent.push(params[0]); const { keccak256 } = await import('../../core/stocks/evm-tx.mjs'); return ok('0x' + keccak256(Buffer.from(params[0].slice(2), 'hex')).toString('hex')) }
    if (method === 'eth_getTransactionReceipt') return ok(mined ? { status: revert ? '0x0' : '0x1', blockNumber: '0x10' } : null)
    return { ok: true, json: async () => ({ error: { message: 'unknown ' + method } }) }
  }
  f.sent = sent
  return f
}
const env = (extra = {}) => ({ CREDENTIALS_DIRECTORY: dir, POSGUARD_RECORD: rec, POSGUARD_INTENDED: path.join(dir, 'intended.json'), POSGUARD_STATUS: path.join(dir, 'status.json'), ...extra })
// The clock moves only when the run sleeps (or a slow fake node below moves it): no real waiting.
const run = async (o, e = env()) => { let t = NOW * 1000; try { return { r: await runBeat({ env: e, fetchImpl: o, now: () => t, clock: () => t, sleep: async (ms) => { t += ms } }) } } catch (err) { return { err } } }

{
  const fx = fakeFetch()
  const { r, err } = await run(fx)
  check('run: nothing intended, role held, two nodes agree: one beat sent', !err && r.ok && fx.sent.length === 1, err && err.message)
  check('run: the transaction is to the guard, beat(), signed by the beater, chain 84532', fx.sent[0] && fx.sent[0].startsWith('0x02') && r.beater.toLowerCase() === me)
  const st = JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8'))
  check('run: the status file names the tx and no key', st.ok && st.tx === r.tx && !JSON.stringify(st).includes(key.toString('hex')))
}
{
  fs.writeFileSync(path.join(dir, 'intended.json'), JSON.stringify({ v: 1, halts: [{ scope: 'token', token: T, reason: 1, until: NOW + 600 }] }))
  const fx = fakeFetch({ lease: NOW + 300 })
  const { err } = await run(fx)
  check('run: an intended halt not on chain: NO beat, reason halt_missing', err && err.reason === 'halt_missing' && fx.sent.length === 0, err && err.message)
  const fx2 = fakeFetch({ lease: NOW + 600 })
  check('run: once the halt is on chain the beat goes', !(await run(fx2)).err && fx2.sent.length === 1)
  fs.writeFileSync(path.join(dir, 'intended.json'), '{ broken')
  const fx3 = fakeFetch()
  const r3 = await run(fx3)
  check('run: an unreadable intended file: no beat', r3.err && r3.err.reason === 'intended_unreadable' && fx3.sent.length === 0)
  fs.unlinkSync(path.join(dir, 'intended.json'))
}
{
  const fx = fakeFetch({ role: false })
  const { err } = await run(fx)
  check('run: role not granted: no beat', err && err.reason === 'no_role' && fx.sent.length === 0)
  const fx2 = fakeFetch({ down: ['sepolia.base.org', 'base-sepolia-rpc.publicnode.com'] })
  check('run: two nodes down (spare alone): no beat', (await run(fx2)).err?.reason === 'too_few_nodes' && fx2.sent.length === 0)
  const fx3 = fakeFetch({ down: ['base-sepolia-rpc.publicnode.com'] })
  check('run: one node down, the spare stands in: beat', !(await run(fx3)).err && fx3.sent.length === 1)
  const fx4 = fakeFetch({ revert: true })
  check('run: a reverted beat is a failure', (await run(fx4)).err?.reason === 'reverted')
  const fx5 = fakeFetch({ mined: false })
  check('run: a beat not mined in time is a failure', (await run(fx5)).err?.reason === 'not_mined')
  const r6 = await run(fakeFetch(), env({ CREDENTIALS_DIRECTORY: '' }))
  check('run: no credential directory: no beat (the key comes only as a credential)', r6.err && /CREDENTIALS_DIRECTORY/.test(r6.err.message))
  const fx7 = fakeFetch()
  const r7 = await runBeat({ env: env(), fetchImpl: fx7, now: () => NOW * 1000, dryRun: true })
  check('run: dry run sends nothing', r7.dry_run && fx7.sent.length === 0)
}
// 7. The run by the clock (26.12): RPC calls take time too. A slow or hanging node used to stretch the 90 s mined wait,
// which counted only its 2 s sleeps, past the unit's TimeoutStartSec=4min; systemd then killed the run before it wrote
// its status file. A fake node here moves an injected clock by the time each call takes, cut at the timeout the call was
// given, as a real abort would be: AbortSignal.timeout is swapped for one that only records its milliseconds.
{
  // The unit's own TimeoutStartSec, read from the unit file, not copied here.
  const unit = fs.readFileSync(new URL('../../../deployment/systemd/pos-guard-beat@.service', import.meta.url), 'utf8')
  const tm = unit.match(/^TimeoutStartSec=(\d+)(min|s)?$/m)
  const unitTimeoutMs = tm ? Number(tm[1]) * (tm[2] === 'min' ? 60_000 : 1_000) : NaN
  check('the run budget, every timeout in it, ends 20 s or more before the unit\'s TimeoutStartSec', unitTimeoutMs > 0 && RUN_BUDGET_MS + 20_000 <= unitTimeoutMs, `TimeoutStartSec ${tm && tm[0]}`)
  check('the send reserve holds the fee reads, the send and the whole mined wait', SEND_RESERVE_MS >= 2 * RPC_TIMEOUT_MS + RECEIPT_WAIT_MS && SEND_RESERVE_MS < RUN_BUDGET_MS)
  check('a call gets at most 15 s, and no more than the deadline leaves', callTimeout(100_000, () => 0) === RPC_TIMEOUT_MS && callTimeout(100_000, () => 95_000) === 5_000)
  check('no call starts past the deadline', throws(() => callTimeout(100_000, () => 99_500)) && throws(() => callTimeout(100_000, () => 120_000)))

  const realTimeout = AbortSignal.timeout
  AbortSignal.timeout = (ms) => /** @type {any} */ ({ aborted: false, ms, addEventListener () {}, removeEventListener () {} })
  /**
   * A fake node whose calls take `slow(method)` ms on the clock `clock.t`; a call slower than its timeout is cut there
   * and fails as a TimeoutError, unless `overrun` (a node that answers late anyway, so the clock jumps past the timeout).
   * The first `pending` receipt calls answer "not mined yet". Every call is recorded with its start, timeout and end.
   */
  const slowFetch = (clock, slow, { pending = 0, overrun = false, ...opts } = {}) => {
    const inner = fakeFetch(opts)
    const calls = []
    const f = async (url, init) => {
      const { method } = JSON.parse(init.body)
      const ms = init.signal.ms, start = clock.t, takes = slow(method, calls.length)
      clock.t += overrun ? takes : Math.min(takes, ms)
      calls.push({ method, start, ms, end: clock.t })
      if (takes > ms && !overrun) throw Object.assign(new Error('timeout'), { name: 'TimeoutError' })
      if (method === 'eth_getTransactionReceipt' && calls.filter((c) => c.method === method).length <= pending) return { ok: true, json: async () => ({ result: null }) }
      return inner(url, init)
    }
    f.sent = inner.sent
    f.calls = calls
    return f
  }
  const runAt = async (fx, clock) => { try { return { r: await runBeat({ env: env(), fetchImpl: fx, now: () => clock.t, clock: () => clock.t, sleep: async (ms) => { clock.t += ms } }) } } catch (err) { return { err } } }
  const T0 = NOW * 1000
  const statusNow = () => JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8'))
  try {
    // (a) The receipt calls hang to their full timeout and the beat is never mined.
    {
      const clock = { t: T0 }
      const fx = slowFetch(clock, (m) => m === 'eth_getTransactionReceipt' ? 60_000 : 0, { mined: false })
      const { err } = await runAt(fx, clock)
      const sentAt = fx.calls.find((c) => c.method === 'eth_sendRawTransaction')?.end
      const rc = fx.calls.filter((c) => c.method === 'eth_getTransactionReceipt')
      check('hanging receipt calls: the wait gives up at 90 s by the clock, no later', err?.reason === 'not_mined' && sentAt != null && clock.t <= sentAt + RECEIPT_WAIT_MS && clock.t >= sentAt + RECEIPT_WAIT_MS - 2_000, err && err.message + ` waited ${sentAt != null ? (clock.t - sentAt) / 1000 : '?'} s`)
      check('...each receipt call ends by the wait\'s deadline, the last one given only what was left', rc.length > 1 && rc.every((c) => c.start + c.ms <= sentAt + RECEIPT_WAIT_MS && c.ms <= RPC_TIMEOUT_MS) && rc[rc.length - 1].ms < RPC_TIMEOUT_MS, JSON.stringify(rc.map((c) => [c.start - sentAt, c.ms])))
      check('...the whole run ends well inside the unit\'s 4 minutes', clock.t - T0 <= RUN_BUDGET_MS)
      const st = statusNow()
      check('...and the status file says so: not_mined, the hash, the wait by the clock, the last call\'s error', st.ok === false && st.reason === 'not_mined' && /^0x[0-9a-f]{64} not in a block \d+ s after the send \(the wait is 90 s by the clock\); last receipt call: .*eth_getTransactionReceipt failed \(TimeoutError\)/.test(st.detail), st.detail)
    }
    // (b) Slow calls, and the beat is mined within the wait: still ok.
    {
      const clock = { t: T0 }
      const fx = slowFetch(clock, (m) => m === 'eth_getTransactionReceipt' ? 10_000 : 500, { pending: 3 })
      const { r, err } = await runAt(fx, clock)
      const receipts = fx.calls.filter((c) => c.method === 'eth_getTransactionReceipt').length
      check('slow calls, a beat mined on the 4th receipt call inside the wait: ok, one beat', !err && r?.ok === true && fx.sent.length === 1 && receipts === 4, err && err.message)
      check('...and the status file is ok with the tx', statusNow().ok === true && statusNow().tx === r?.tx)
    }
    // (c) Every node slow on every call: the run still ends, and writes why, long before the unit's timeout.
    {
      const clock = { t: T0 }
      const fx = slowFetch(clock, () => 14_000)
      const { err } = await runAt(fx, clock)
      const lastEnd = Math.max(...fx.calls.map((c) => c.start + c.ms))
      check('every call slow: no beat, a status file with the reason, every call ended inside the run budget', !!err && fx.sent.length === 0 && statusNow().ok === false && statusNow().reason === err.reason && lastEnd - T0 <= RUN_BUDGET_MS && clock.t - T0 <= RUN_BUDGET_MS, err && err.message)
      check('...reconcile reads stop where the send reserve starts', fx.calls.every((c) => c.start + c.ms <= T0 + RUN_BUDGET_MS - SEND_RESERVE_MS))
    }
    // (d) Receipt calls answer fast, "not mined yet", to the end: the wait ends on the last real answer, and the reason
    // never reads "out of time" (review of #797: the last sleep landed on the deadline and a refused call overwrote it).
    {
      const clock = { t: T0 }
      const fx = slowFetch(clock, () => 0, { mined: false })
      const { err } = await runAt(fx, clock)
      const sentAt = fx.calls.find((c) => c.method === 'eth_sendRawTransaction')?.end
      const st = statusNow()
      check('fast "not mined" answers: not_mined after the 90 s wait, the reason not "out of time"', err?.reason === 'not_mined' && st.reason === 'not_mined' && !/out of time/.test(st.detail) && sentAt != null && clock.t >= sentAt + RECEIPT_WAIT_MS - 2_000 && clock.t <= sentAt + RECEIPT_WAIT_MS, st.detail)
    }
    // (e) A reconcile that overruns its time (a node answering after its timeout): no beat, out_of_time, a status file.
    {
      const clock = { t: T0 }
      const fx = slowFetch(clock, (m, i) => i === 7 ? 20_000 : 12_000, { overrun: true })
      const { err } = await runAt(fx, clock)
      check('a reconcile that leaves too little time for the send and the wait: no beat, out_of_time', err?.reason === 'out_of_time' && fx.sent.length === 0 && statusNow().reason === 'out_of_time', err && err.message)
    }
  } finally {
    AbortSignal.timeout = realTimeout
  }
}
// 8. A failure no check names still writes a status file (review of #797): never the previous ok left standing.
{
  const statusFile = path.join(dir, 'status.json')
  const okBefore = () => fs.writeFileSync(statusFile, JSON.stringify({ at: 'before', ok: true, tx: '0xold' }))
  const after = () => JSON.parse(fs.readFileSync(statusFile, 'utf8'))
  okBefore()
  const r1 = await run(fakeFetch(), env({ CREDENTIALS_DIRECTORY: '' }))
  check('no credential: the status file says error, not the last ok', !!r1.err && after().ok === false && after().reason === 'error' && /CREDENTIALS_DIRECTORY/.test(after().detail), JSON.stringify(after()))
  okBefore()
  const bare = path.join(dir, 'rec-bare.json')
  fs.writeFileSync(bare, JSON.stringify({ testnet: true, chain_id: 84532 }))
  const r2 = await run(fakeFetch(), env({ POSGUARD_RECORD: bare }))
  check('a record without the guard\'s address: the status file says error', !!r2.err && after().ok === false && after().reason === 'error', JSON.stringify(after()))
  okBefore()
  const fx3 = fakeFetch({ priority: null })
  const r3 = await run(fx3)
  check('a node answer of the wrong shape (no priority fee): no beat, the status file says error', !!r3.err && fx3.sent.length === 0 && after().ok === false && after().reason === 'error' && after().detail.length <= 160, JSON.stringify(after()))
  okBefore()
  const r4 = await run(fakeFetch({ role: false }))
  check('...while a named refusal keeps its own reason', r4.err?.reason === 'no_role' && after().reason === 'no_role')
}
check('BEATER is keccak("BEATER")', BEATER === '0x' + Buffer.from(keccak_256(Buffer.from('BEATER'))).toString('hex'))
// The source never reads the key from the environment or a path argument.
const src = fs.readFileSync(new URL('./beat.mjs', import.meta.url), 'utf8')
{
  // GUARD-OPS §2: nothing is sent to the previous guard (review of #660).
  for (const [label, extra] of [['pre_audit', { pre_audit: true }], ['superseded', { superseded: { by: GUARD } }]]) {
    const old = path.join(dir, `rec-${label}.json`)
    fs.writeFileSync(old, JSON.stringify({ testnet: true, chain_id: 84532, contracts: { PosGuard: { address: GUARD } }, ...extra }))
    const fx = fakeFetch()
    const { err } = await run(fx, env({ POSGUARD_RECORD: old }))
    check(`run: a ${label} record is refused before any call, no beat`, err && err.reason === 'old_guard' && fx.sent.length === 0, err && err.message)
  }
}
check('the key is read only from $CREDENTIALS_DIRECTORY', /CREDENTIALS_DIRECTORY/.test(src) && !/env\.[A-Z_]*KEY\b/.test(src) && !/console\.(log|error)\([^)]*\bkey\b/.test(src))
fs.rmSync(dir, { recursive: true, force: true })

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
