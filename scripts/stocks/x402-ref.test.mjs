// scripts/stocks/x402-ref.test.mjs: the operator's ref lookup finds the payment a public ref names, from the ledger
// alone, and nothing else. A synthetic ledger first; then, where the private payment module is installed, a ledger the
// module itself wrote (outside audit, 15.12: a lookup that read another shape would print "no entry" over a refund owed).
//
// Run: node scripts/stocks/x402-ref.test.mjs
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { refOf, findRef, REF_RE, markResolved, adviceOf, HOLD_REFUND, REFUNDABLE } from './x402-ref.mjs'
import { RECONCILE_ACT, RECONCILE_WHY } from './health-check.mjs'

let failed = 0
const check = (label, cond, detail) => { console.log((cond ? '  ok   ' : '  FAIL ') + label + (cond || !detail ? '' : ': ' + detail)); if (!cond) failed++ }
const here = path.dirname(fileURLToPath(import.meta.url))

const salt = '0123456789abcdef0123456789abcdef'
const payer = '0x' + '11'.repeat(20), nonce = '0x' + '22'.repeat(32), tx = '0x' + '33'.repeat(32)
const key = `${payer}:${nonce}`
const ledger = JSON.stringify({ format: 'pos-x402-ledger/1', salt, owed: [
  [key, { transaction: tx, why: 'no_receipt', at: Date.parse('2026-12-14T10:00:00Z') }],
  ['0x' + '44'.repeat(20) + ':0x' + '55'.repeat(32), { transaction: null, why: 'facilitator_no_answer', at: 0 }],
  ['no-colon-key', { transaction: null, why: 'x', at: 0 }],
  ['0x' + '66'.repeat(20) + ':0x' + '77'.repeat(32), { transaction: null, why: 'odd_time', at: 1e20 }],
] })
const ref = refOf(salt, key)
check('a ref is 32 hex characters (a literal shape) and carries neither the payer nor the nonce', /^[0-9a-f]{32}$/.test(ref) && !ref.includes('1111') && !ref.includes('2222'), ref)
check('...the same for the key in any case, and another salt gives another ref', refOf(salt, key.toUpperCase().replace('0X', '0x')) === ref && refOf('f'.repeat(32), key) !== ref)
const hits = findRef(ledger, ref)
check('the ledger turns the ref back into the payer, nonce and transaction, with why and since', hits.length === 1 && hits[0].payer === payer && hits[0].nonce === nonce && hits[0].transaction === tx && hits[0].why === 'no_receipt' && hits[0].at === '2026-12-14T10:00:00.000Z', JSON.stringify(hits))
check('...a ref of no entry finds nothing', findRef(ledger, 'ab'.repeat(16)).length === 0)
check('...a key with no ":" is skipped, never split into a payer and a nonce', findRef(ledger, refOf(salt, 'no-colon-key')).length === 0)
const odd = findRef(ledger, refOf(salt, '0x' + '66'.repeat(20) + ':0x' + '77'.repeat(32)))
check('...a time out of range prints no time, never a stack trace', odd.length === 1 && odd[0].at === null, JSON.stringify(odd))
check('...a file that is not a ledger throws, never "nothing"', (() => { try { findRef('{"format":"other"}', ref); return false } catch (_) { return true } })())
check('...and a ledger whose record is not a list throws too', (() => { try { findRef(JSON.stringify({ format: 'pos-x402-ledger/1', salt, owed: {} }), ref); return false } catch (_) { return true } })())

// The CLI: prints the payment, and --resolved writes the ref beside the ledger for the module to take it off.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'x402-ref-'))
  const file = path.join(dir, 'ledger.json')
  fs.writeFileSync(file, ledger)
  const cli = path.join(here, 'x402-ref.mjs')
  const printed = execFileSync(process.execPath, [cli, ref, file], { encoding: 'utf8' })
  check('the CLI prints the payer, nonce and transaction of the ref', printed.includes(payer) && printed.includes(nonce) && printed.includes(tx), printed)
  execFileSync(process.execPath, [cli, '--resolved', ref, file], { encoding: 'utf8' })
  check('...and --resolved appends the ref to <ledger>.resolved, the ledger itself untouched', fs.readFileSync(file + '.resolved', 'utf8') === ref + '\n' && fs.readFileSync(file, 'utf8') === ledger)
  execFileSync(process.execPath, [cli, '--resolved', ref, file], { encoding: 'utf8' })
  check('...run again, the ref is not appended a second time', fs.readFileSync(file + '.resolved', 'utf8') === ref + '\n')
  // Run as root (sudo), the file goes to the ledger's owner and group, so the module's user can read it.
  const chowned = []
  const asRoot = markResolved(file, 'ab'.repeat(16), { isRoot: true, chown: (f, u, g) => chowned.push([f, u, g]) })
  const st = fs.statSync(file)
  check('--resolved as root hands <ledger>.resolved to the ledger\'s uid and gid', asRoot.appended === true && chowned.length === 1 && typeof chowned[0][0] === 'number' && chowned[0][1] === st.uid && chowned[0][2] === st.gid, JSON.stringify(chowned))
  const notRoot = []
  markResolved(file, 'cd'.repeat(16), { isRoot: false, chown: (...a) => notRoot.push(a) })
  check('...and not as another user, which writes it as itself', notRoot.length === 0)
  // A link planted at <ledger>.resolved, or at the ledger, by the service user: refused, nothing written through it
  // (outside audit, 15.12, second pass). Where this system cannot make a link, the case is skipped and says so.
  // Anything but a regular file is refused, on every system: a directory stands in where no link can be made.
  fs.rmSync(file + '.resolved'); fs.mkdirSync(file + '.resolved')
  const asDir = (() => { try { markResolved(file, 'ef'.repeat(16), { isRoot: true, chown: () => {} }); return 'written' } catch (e) { return String(e.message) } })()
  check('--resolved refuses anything at <ledger>.resolved that is not a regular file', /not a regular file/.test(asDir), asDir)
  fs.rmSync(file + '.resolved', { recursive: true }); fs.writeFileSync(file + '.resolved', '')
  const target = path.join(dir, 'target')
  fs.writeFileSync(target, 'untouched\n')
  let linked = true
  try { fs.rmSync(file + '.resolved'); fs.symlinkSync(target, file + '.resolved') } catch (_) { linked = false }
  if (!linked) console.log('  skip the planted link: this system cannot make one here')
  else {
    const chownLink = []
    const r = (() => { try { markResolved(file, 'ef'.repeat(16), { isRoot: true, chown: (...a) => chownLink.push(a) }); return 'written' } catch (e) { return String(e.message) } })()
    check('--resolved refuses a link at <ledger>.resolved: nothing written through it, nothing handed over', /not a regular file/.test(r) && fs.readFileSync(target, 'utf8') === 'untouched\n' && chownLink.length === 0, r)
    const cliR = (() => { try { execFileSync(process.execPath, [cli, '--resolved', ref, file], { encoding: 'utf8', stdio: 'pipe' }); return 0 } catch (e) { return e.status } })()
    check('...and the CLI exits non-zero on it', cliR !== 0 && fs.readFileSync(target, 'utf8') === 'untouched\n', String(cliR))
    fs.rmSync(file + '.resolved')
    const real = path.join(dir, 'real.json')
    fs.renameSync(file, real); fs.symlinkSync(real, file)
    const r2 = (() => { try { markResolved(file, 'ef'.repeat(16), { isRoot: true, chown: () => {} }); return 'written' } catch (e) { return String(e.message) } })()
    check('...and a ledger that is a link: refused', /not a regular file/.test(r2) && !fs.existsSync(file + '.resolved'), r2)
  }
  fs.rmSync(dir, { recursive: true, force: true })
}
{
  // The advice follows the reason: the ones whose alert says "Do not refund yet" never print "refund it by hand".
  check('the reasons that hold a refund are exactly the alert\'s RECONCILE_ACT ones', JSON.stringify([...HOLD_REFUND].sort()) === JSON.stringify(Object.keys(RECONCILE_ACT).sort()), JSON.stringify(Object.keys(RECONCILE_ACT)))
  check('...a held reason says not to refund yet, and the others say to refund if it paid us', HOLD_REFUND.every((why) => /Do not refund yet/.test(adviceOf({ why })) && !/refund it by hand/.test(adviceOf({ why }))) && /refund it by hand/.test(adviceOf({ why: 'no_receipt' })))
  check('...every reason the alert has words for is either refundable or held, never both', JSON.stringify([...REFUNDABLE, ...HOLD_REFUND].sort()) === JSON.stringify(Object.keys(RECONCILE_WHY).sort()) && !REFUNDABLE.some((w) => HOLD_REFUND.includes(w)))
  check('...and a reason this does not know, or none, is held: never "refund it by hand" (outside audit, 15.12, second pass)', ['preempted_something_new', null, undefined, 'typo'].every((why) => /Do not refund yet/.test(adviceOf({ why })) && !/refund it by hand/.test(adviceOf({ why }))))
  const odd = (at) => findRef(JSON.stringify({ format: 'pos-x402-ledger/1', salt, owed: [[key, { transaction: null, why: 'no_receipt', at }]] }), ref)[0]?.at
  check('a time that is not a number prints as none, never 1970', [null, '', true, '0'].every((v) => odd(v) === null) && odd(0) === '1970-01-01T00:00:00.000Z')
}

// The real module's ledger, where the private module is installed (it is not in the public repository).
const modulePath = path.join(here, '..', '..', 'evm', 'core', 'stocks', 'x402.mjs')
if (!fs.existsSync(modulePath)) console.log('  skip the module-written ledger: the private payment module is not installed here')
else {
  const m = await import('../../evm/core/stocks/x402.mjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'x402-ref-mod-'))
  const stateFile = path.join(dir, 'ledger.json')
  fs.writeFileSync(stateFile, JSON.stringify({ format: 'pos-x402-ledger/1', at: Date.now(), salt: crypto.randomBytes(16).toString('hex') }))
  const TXM = '0x' + 'a7'.repeat(32)
  const x = m.createX402({ payTo: '0x' + '99'.repeat(20), key: crypto.randomBytes(32), stateFile, log: () => {}, rpcImpl: async () => { throw new Error('no chain here') },
    settleImpl: async ({ onBroadcast }) => { onBroadcast({ worstCaseWei: 0n, hash: TXM }); throw new Error('the node went away') }, findPreemptedImpl: async () => null })
  const pay = m.buildPayment({ payerKey: crypto.randomBytes(32), payTo: '0x' + '99'.repeat(20), valueAtomic: x.requiredAtomic, now: Date.now(), ttlS: 120 })
  await x.purchase(pay.header, 'client')
  const rec = x.toReconcile()
  const found = rec.length === 1 ? findRef(fs.readFileSync(stateFile, 'utf8'), rec[0].ref) : []
  check('a ledger the module wrote: its public ref is found, with the payer, nonce and transaction it holds', found.length === 1 && found[0].payer === pay.payer.toLowerCase() && found[0].nonce === String(pay.auth.nonce).toLowerCase() && found[0].transaction === TXM, JSON.stringify([rec, found]).slice(0, 300))
  fs.appendFileSync(stateFile + '.resolved', rec[0].ref + '\n')
  await x.purchase(m.buildPayment({ payerKey: crypto.randomBytes(32), payTo: '0x' + '99'.repeat(20), valueAtomic: x.requiredAtomic, now: Date.now(), ttlS: 120 }).header, 'other')
  check('...and once marked resolved, the module takes it off the record', !x.toReconcile().some((o) => o.ref === rec[0].ref), JSON.stringify(x.toReconcile()).slice(0, 200))
  const replay = await x.purchase(pay.header, 'client')
  check('...and a replay of the same header afterwards is refused as resolved, neither settled nor granted', replay.ok === false && /resolved by hand/.test(replay.error) && !x.passActive('client'), JSON.stringify(replay).slice(0, 200))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed')
process.exit(failed ? 1 : 0)
