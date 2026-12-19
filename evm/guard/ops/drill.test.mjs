// evm/guard/ops/drill.test.mjs: the drills send exactly what Spec A §5 describes, record what they did, and the public
// page says TESTNET and links every step. Pure, plus fake RPC answers; no network, no key.
// Run: node evm/guard/ops/drill.test.mjs
import { contextOf, sentEntryOf, drillsOf, addEntry, renderPage, describeAnswer, callAt, flagNames, ERRORS } from './drill.mjs'
import fs from 'node:fs'
import { calldata, selector, HALTER, BEATER, readRecord, refuseOldGuard } from './guard-chain.mjs'
import { DRILLS_FILE, PAGE_FILE } from './drill.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const throws = (f) => { try { f(); return false } catch (_) { return true } }
const A = (n) => '0x' + String(n).repeat(40)
const rec = (roles = {}) => ({ testnet: true, chain_id: 84532, contracts: { PosGuard: { address: A(1) } }, test_tokens: { dinari_standin: { address: A(2) } }, examples: { GuardedVault: { address: A(3) } }, roles: { deployer: A(4), guardian: A(5), ...roles } })

check('a record that is not the testnet one is refused', throws(() => contextOf({ ...rec(), testnet: false })) && throws(() => contextOf({ ...rec(), chain_id: 8453 })))
{
  // Review of #660: a record that names no beater (nor halter) still gives a context; those steps say so.
  const none = { ...rec(), roles: { deployer: A(4) } }
  const noRoles = { ...rec() }
  delete noRoles.roles
  check('a record with no beater key: beater null, no throw', !throws(() => contextOf(none)) && contextOf(none).beater === null && contextOf(none).halter === null && contextOf(noRoles).beater === null)
  const step = { what: 'x' }
  const ok = { from: A(4).toUpperCase().replace('0X', '0x'), status: '0x1', transactionHash: '0x' + 'a'.repeat(64), blockNumber: '0x10' }
  check('a sent step is recorded only when it succeeded, from the named account', sentEntryOf(ok, step, 1, 't', A(4)).status === 1 && throws(() => sentEntryOf({ ...ok, status: '0x0' }, step, 1, 't', A(4))) && throws(() => sentEntryOf({ ...ok, from: A(9) }, step, 1, 't', A(4))))
  check('nothing is sent to an old guard: pre_audit and superseded records are refused, a fresh one passes', throws(() => refuseOldGuard({ ...rec(), pre_audit: true })) && throws(() => refuseOldGuard({ ...rec(), superseded: { by: A(9) } })) && refuseOldGuard(rec()).testnet === true)
}
const bare = drillsOf(contextOf(rec()))
check('four drills, as Spec A §5 names them', Object.keys(bare).join() === 'stolen-halter,stolen-beater,dead-recorder,reorg-resend')
check('a step that needs a role the record does not name yet refuses, it does not guess', throws(() => bare['stolen-halter'].steps[0].data()) || throws(() => bare['stolen-halter'].steps[0].from()))
const c = contextOf(rec({ halters: [A(6), A(7)], beater: A(8) }))
check('the drills use halter-2 (the second halter) and the named beater', c.halter === A(7) && c.beater === A(8))
check('...and the intended addresses until the roles are granted', contextOf(rec({ halters_intended: [A(6), A(7)], beater_intended: A(8) })).halter === A(7))
const d = drillsOf(c)
const sh = d['stolen-halter'].steps
check('stolen halter: haltAll(OPERATOR, 15 min) from halter-2, to the guard', sh[0].kind === 'send' && sh[0].from() === A(7) && sh[0].to === A(1) && sh[0].data() === calldata.haltAll(5, 900))
check('...the guardian revokes HALTER from halter-2, then proposes it back; executeRole after the delay', sh[2].kind === 'guardian' && sh[2].data() === calldata.revokeRole(HALTER, A(7)) && sh[5].data() === calldata.proposeRole(HALTER, A(7)) && sh[6].data() === calldata.executeRole(HALTER, A(7)))
check('...and every lease is within MAX_LEASE (6 h)', [sh[0].data()].every((x) => BigInt('0x' + x.slice(74, 138)) <= 21600n))
const sb = d['stolen-beater'].steps
check('stolen beater: reads only, every call from the beater key, beat() among them', sb.length === 1 && sb[0].kind === 'observe' && sb[0].calls().every((x) => x.from === A(8)) && sb[0].calls()[0].data === calldata.beat())
check('...and it tries halt, haltAll, haltIssuer, proposeRole and revokeRole', sb[0].calls().length === 6 && sb[0].calls().some((x) => x.data === calldata.revokeRole(BEATER, A(8))))
const dr = d['dead-recorder'].steps
check('dead recorder: stop the timer, read STALE after 30 min, a real redeem while STALE, start again', dr[3].kind === 'host' && /systemctl stop pos-guard-beat-1\.timer pos-guard-beat-2\.timer/.test(dr[3].cmd) && /31 min/.test(dr[4].wait) && dr[5].kind === 'send' && dr[5].data().startsWith(selector('redeem(uint256,address,address)')) && /systemctl start pos-guard-beat-1\.timer pos-guard-beat-2\.timer/.test(dr[6].cmd))
check('...the deposit and redeem go to the vault from the record', dr[2].to() === A(3) && dr[5].to() === A(3))
const rr = d['reorg-resend'].steps
check('reorg: an intended halt written on the host, no beat, then the halt resent no shorter than intended', rr[0].kind === 'host' && /intended-halts\.json/.test(rr[0].cmd) && /"until\\":'\$\(\( \$\(date \+%s\) \+ 1200 \)\)/.test(rr[0].cmd) && rr[2].data() === calldata.halt([A(2)], 5, 1200))

// The record.
const log = { testnet: true, drills: {} }
addEntry(log, 'stolen-beater', { step: 1, at: '2026-12-20T10:00:00.000Z', what: 'reads', block: 100, answers: [{ label: 'beat()', answer: 'succeeds' }, { label: 'haltAll', answer: 'reverts (MissingRole)' }] })
addEntry(log, 'stolen-halter', { step: 1, at: '2026-12-20T11:00:00.000Z', what: 'halt | all', tx: '0x' + 'aa'.repeat(32), block: 101 })
addEntry(log, 'stolen-halter', { step: 2, at: '2026-12-20T11:01:00.000Z', what: 'x', block: 102, answers: [] })
addEntry(log, 'stolen-halter', { step: 1, at: '2026-12-21T11:00:00.000Z', what: 'again', tx: '0x' + 'bb'.repeat(32), block: 200 })
check('step 1 starts a new run; later steps join the current one', log.drills['stolen-halter'].runs.length === 2 && log.drills['stolen-halter'].runs[0].steps.length === 2)
const page = renderPage(log, d)
check('the page says TESTNET ONLY before anything else', /^# PosGuard drills on Base Sepolia \(testnet\)\n\n> \*\*TESTNET ONLY\.\*\*/.test(page))
check('...links every transaction and every block on the explorer', page.includes('https://base-sepolia.blockscout.com/tx/0x' + 'aa'.repeat(32)) && page.includes('https://base-sepolia.blockscout.com/block/100'))
check('...says "Not run yet." for a drill with no run, and escapes table pipes', /A dead recorder[\s\S]*?Not run yet\./.test(page) && page.includes('halt / all'))
check('...and carries no Cyrillic and no em or en dash', !/[\u0400-\u04FF\u2013\u2014]/.test(page))

// Answers.
const w = (v) => BigInt(v).toString(16).padStart(64, '0')
check('check() decodes with flag names', describeAnswer({ decode: 'check' }, { ok: true, result: '0x' + w(0) + w(6) + w(5) + w(1800000000) }) === 'ok=false, flags 6 [STALE, HALTED], halted until 1800000000')
check('a revert is named by its error', describeAnswer({}, { ok: false, revert: 'MissingRole' }) === 'reverts (MissingRole)' && flagNames(1).join() === 'NOT_LISTED')
const fake = (error) => async () => ({ json: async () => (error ? { error } : { result: '0x' }) })
const sel = selector('MissingRole(bytes32)')
check('callAt keeps a revert selector (both data shapes nodes use)', (await callAt('http://x', { to: A(1), data: '0x' }, 'latest', fake({ message: 'execution reverted', data: sel + '00'.repeat(32) }))).revert === 'MissingRole' &&
  (await callAt('http://x', { to: A(1), data: '0x' }, 'latest', fake({ message: 'execution reverted', data: { data: sel } }))).revert === 'MissingRole' && ERRORS[sel] === 'MissingRole')
check('callAt: a success is ok', (await callAt('http://x', { to: A(1), data: '0x' }, 'latest', fake(null))).ok)
{
  // The public page is the record, rendered: an entry added without `page` is a page that lies by omission.
  let log = { drills: {} }
  try { log = JSON.parse(fs.readFileSync(DRILLS_FILE, 'utf8')) } catch (_) { /* no drill run yet */ }
  check('docs/guard-drills.md is the record, rendered (node evm/guard/ops/drill.mjs page)', fs.readFileSync(PAGE_FILE, 'utf8') === renderPage(log, drillsOf(contextOf(readRecord()))) + '\n')
}
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
