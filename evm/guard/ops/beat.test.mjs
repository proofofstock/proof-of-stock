// evm/guard/ops/beat.test.mjs: the beat job decides as Spec A §5 says. It beats only when every answering node shows
// every intended halt on chain at the safe head, and a failure never beats. Fake nodes only; no network, no real key
// (the key below is keccak of a published test string).
//
// Run: node evm/guard/ops/beat.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { parseIntended, missingHalts, beatDecision, feesFor, runBeat, KEY_CREDENTIAL, MAX_FEE_PER_GAS } from './beat.mjs'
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

function fakeFetch ({ role = true, lease = 0, chainId = 84532, down = [], revert = false, mined = true } = {}) {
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
    if (method === 'eth_maxPriorityFeePerGas') return ok('0xf4240')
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
const run = async (o, e = env()) => { try { return { r: await runBeat({ env: e, fetchImpl: o, now: () => NOW * 1000, sleep: async () => {} }) } } catch (err) { return { err } } }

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
