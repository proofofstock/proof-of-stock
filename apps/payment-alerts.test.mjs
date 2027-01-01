// apps/payment-alerts.test.mjs: the paid-pass alarms reach the owner. The site keeps what stp-health needs in
// /api/status (payments: paused, late settlements, the gas wallet), catching the one alarm the host-only payment module
// can only write to the journal; stp-health turns it into Telegram alerts (scripts/stocks/health-check.mjs).
// A fake payment module stands in for the host-only one, so this runs everywhere.
//
// Run: node apps/payment-alerts.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import crypto from 'node:crypto'
import { paymentChecks, baseBalance, SETTLEMENT_GAS_MIN_WEI, RECONCILE_EVERY_MS, RECONCILE_EACH_MAX, RECONCILE_WHY } from '../scripts/stocks/health-check.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const NOW = Date.parse('2026-11-20T12:00:00Z')
const TX = '0x' + 'f6'.repeat(32), WALLET = '0x' + '02'.repeat(20)

console.log('the site keeps the payment state for stp-health')
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pay-alerts-'))
  let modLog = null, pausedUntil = 0, t = NOW, owed = [], setAside = false, writable = true, degraded = false, full = false, refusedN = 0
  const fake = (opts) => {
    modLog = opts.log
    return { enabled: true, wallet: WALLET, priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass',
      pausedUntil: () => pausedUntil, toReconcile: () => owed, reconcileRefused: () => { if (refusedN instanceof Error) throw refusedN; return refusedN }, reconcileUnreadable: () => { if (setAside instanceof Error) throw setAside; return setAside }, ledgerWritable: () => { if (writable instanceof Error) throw writable; return writable }, confirmDegraded: () => { if (degraded instanceof Error) throw degraded; return degraded }, reconcileFull: () => { if (full instanceof Error) throw full; return full }, refOfTransaction: (tx) => (tx === TX ? 'c1'.repeat(16) : null), passActive: () => false, passRateOf: () => null, accepts: () => null, purchase: async () => ({ ok: false, status: 402, error: 'no' }) }
  }
  const said = []
  const app = createStocksWeb({ listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    now: () => t, log: (m) => said.push(String(m)), analytics: { enabled: false }, exam: { url: null }, x402Module: fake })
  const { port } = await app.start(0, '127.0.0.1')
  const status = async () => await (await fetch(`http://127.0.0.1:${port}/stocks/api/status/payments`)).json()
  try {
    const s0 = await status()
    const chainsOnly = await (await fetch(`http://127.0.0.1:${port}/stocks/api/status`)).json()
    check('/api/status stays per chain: no payments key beside the chains (its readers take every key as a chain)', !('payments' in chainsOnly) && Object.keys(chainsOnly).every((k) => ['base', 'robinhood'].includes(k)), Object.keys(chainsOnly).join())
    check('with passes on, status names the settlement wallet, not paused, nothing late', s0.enabled === true && s0.settlement_wallet === WALLET && s0.paused_until === null && s0.late_settlements.length === 0, JSON.stringify(s0))
    check('...and nothing to reconcile', Array.isArray(s0.to_reconcile) && s0.to_reconcile.length === 0)
    // The module's reconcile record (outside audit, 06.12): shown by its ref, a reason code and a time only. Never its
    // transaction (outside audit, 15.12): a settlement's calldata names the payer.
    const R1 = 'c1'.repeat(16), R2 = 'c2'.repeat(16)
    owed = [{ transaction: TX, ref: R1, why: 'no_receipt', at: new Date(NOW).toISOString(), payer: '0x' + '11'.repeat(20) }, { transaction: null, ref: '<b>', why: 'no_receipt', at: new Date(NOW).toISOString() }, { transaction: '0x' + 'ab'.repeat(32), ref: R2, why: 'Free text, with a line', at: new Date(NOW).toISOString() }]
    const sr = await status()
    check('a payment on the module reconcile record is in the status: its ref, why and when, never the payer or the transaction', sr.to_reconcile.length === 2 && sr.to_reconcile[0].ref === R1 && sr.to_reconcile[0].transaction_known === true && !('transaction' in sr.to_reconcile[0]) && sr.to_reconcile[0].why === 'no_receipt' && !JSON.stringify(sr).includes('11'.repeat(20)) && !JSON.stringify(sr).includes(TX.slice(2)) && !JSON.stringify(sr).includes('ab'.repeat(32)), JSON.stringify(sr.to_reconcile))
    check('...a malformed entry is dropped, and a reason that is not a code is shown as unknown', !JSON.stringify(sr).includes('<b>') && sr.to_reconcile[1]?.why === 'unknown')
    check('...but every entry is counted, the dropped one too, and the record was read', sr.to_reconcile_total === 3 && sr.to_reconcile_unreadable === false, JSON.stringify(sr))
    // Outside review, 06.12: "nothing to reconcile" must never stand for "could not read it".
    owed = [{ transaction: TX, ref: R1, why: 'no_receipt', at: 'Fri, 06 Dec 2026 10:00:00 GMT' }]
    const sn = await status()
    check('a time that is not ISO is shown as ISO, never passed on raw', sn.to_reconcile[0].at === '2026-12-06T10:00:00.000Z', JSON.stringify(sn.to_reconcile))
    owed = { not: 'a list' }
    const sx = await status()
    check('a record that is not a list is said as unreadable, not as empty', sx.to_reconcile_unreadable === true && sx.to_reconcile.length === 0, JSON.stringify(sx))
    // Outside review, 08.12: an entry with no transaction, named by its ref; and a ledger set aside as unreadable.
    const REF = 'ab'.repeat(16)
    owed = [{ transaction: null, ref: REF, why: 'facilitator_no_answer', at: new Date(NOW).toISOString() }, { transaction: null, ref: 'not a ref', why: 'facilitator_no_answer', at: new Date(NOW).toISOString() }]
    const sf = await status()
    check('an entry with no transaction is shown by its ref, and a malformed ref is dropped but counted', sf.to_reconcile.length === 1 && sf.to_reconcile[0].transaction_known === false && sf.to_reconcile[0].ref === REF && sf.to_reconcile[0].why === 'facilitator_no_answer' && sf.to_reconcile_total === 2, JSON.stringify(sf))
    // Outside audit, 12.12 (A3): the format-1 ref carried the raw nonce, which one log lookup turns into the payer. Never
    // shown, even from an older module; still counted.
    owed = [{ transaction: null, ref: 'ab'.repeat(8) + ':0x' + '0c'.repeat(32), why: 'facilitator_no_answer', at: new Date(NOW).toISOString() }]
    const sv1 = await status()
    check('A3: a ref that carries the raw nonce is never shown, and is still counted', sv1.to_reconcile.length === 0 && sv1.to_reconcile_total === 1 && !JSON.stringify(sv1).includes('0c'.repeat(32)), JSON.stringify(sv1))
    // Outside audit, 15.12: an older module names an entry with a transaction by the transaction alone. Never shown.
    owed = [{ transaction: TX, why: 'no_receipt', at: new Date(NOW).toISOString() }]
    const sv2 = await status()
    check('an entry named by its transaction alone (an older module) is never shown, and is still counted', sv2.to_reconcile.length === 0 && sv2.to_reconcile_total === 1 && !JSON.stringify(sv2).includes(TX.slice(2)), JSON.stringify(sv2))
    owed = []
    setAside = true
    const sa = await status()
    check('a module whose ledger was set aside as unreadable: the empty record is said as unreadable, not as nothing owed', sa.to_reconcile_unreadable === true && sa.to_reconcile.length === 0, JSON.stringify(sa))
    setAside = new Error('boom')
    check('...and one that cannot even say whether it was is unreadable too', (await status()).to_reconcile_unreadable === true)
    setAside = false
    // Outside review, 12.12: a ledger that cannot be written refuses every sale, and the status says so.
    const w0 = await status()
    writable = false
    const w1 = await status()
    writable = new Error('boom')
    const w2 = await status()
    writable = true
    check('a ledger that cannot be written is in the status; a writable one is not', w0.ledger_unwritable === false && w1.ledger_unwritable === true && w2.ledger_unwritable === true, JSON.stringify([w0.ledger_unwritable, w1.ledger_unwritable, w2.ledger_unwritable]))
    modLog(`[x402] ALERT late settlement ${TX} still has no receipt after 10 min; reconcile by hand`)
    modLog('[x402] settled 0x' + 'aa'.repeat(32) + ' payer 0x' + '11'.repeat(20) + ' for 0.01 USDC')
    const s1 = await status()
    check('a late settlement the module could only log is kept by the ref the module gives, never its transaction', s1.late_settlements.length === 1 && s1.late_settlements[0].ref === R1 && !JSON.stringify(s1.late_settlements).includes(TX.slice(2)) && s1.late_settlements[0].at === new Date(NOW).toISOString(), JSON.stringify(s1))
    check('...and the confirmer state is in the status: degraded when the module says so', s1.confirm_degraded === false && (degraded = true, (await status()).confirm_degraded === true))
    degraded = 'off'
    const dOdd = (await status()).confirm_degraded
    degraded = new Error('the module broke')
    const dThrow = (await status()).confirm_degraded
    degraded = false
    check('...anything but a plain false is degraded (a reason string), like ledger_unwritable', dOdd === true, String(dOdd))
    check('...and a module that throws is taken as degraded', dThrow === true, String(dThrow))
    check('the record at its bound is in the status, a throw taken as full', s1.to_reconcile_full === false && (full = true, (await status()).to_reconcile_full === true) && (full = new Error('x'), (await status()).to_reconcile_full === true))
    full = false
    const r0 = (await status()).to_reconcile_refused
    refusedN = 3
    const r3 = (await status()).to_reconcile_refused
    refusedN = new Error('x')
    const rT = (await status()).to_reconcile_refused
    refusedN = 0
    check('the payments the record could not take are counted on the status (outside audit, 15.12, third pass)', r0 === 0 && r3 === 3 && rT === 0, JSON.stringify([r0, r3, rT]))
    // Outside audit, 15.12: a late settlement no ref names is never listed, only counted; its transaction stays out.
    const TXU = '0x' + 'e4'.repeat(32)
    modLog(`[x402] ALERT late settlement ${TXU} still has no receipt after 10 min; reconcile by hand`)
    const su = await status()
    check('a late settlement with no ref is not listed on the public status, only counted, and its transaction is nowhere in it', su.late_settlements.length === 1 && su.late_settlements_unnamed === 1 && !JSON.stringify(su).includes(TXU.slice(2)), JSON.stringify(su).slice(0, 300))
    check('...and the line still reaches the journal', said.some((m) => m.includes('ALERT late settlement')))
    pausedUntil = NOW + 30 * 60e3
    check('a pause shows until when', (await status()).paused_until === new Date(NOW + 30 * 60e3).toISOString())
    t = NOW + 25 * 3600e3
    const s2 = await status()
    check('a day later the late settlement has left the status, and the pause is over', s2.late_settlements.length === 0 && s2.paused_until === null)
  } finally { await app.stop?.(); fs.rmSync(root, { recursive: true, force: true }) }
  const app2 = createStocksWeb({ listLocks: false, roots: { base: path.join(os.tmpdir(), 'none-b'), robinhood: path.join(os.tmpdir(), 'none-r') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
  const { port: p2 } = await app2.start(0, '127.0.0.1')
  try {
    const off = await (await fetch(`http://127.0.0.1:${p2}/stocks/api/status/payments`)).json()
    check('with passes off, status says only that', JSON.stringify(off) === '{"enabled":false}')
  } finally { await app2.stop?.() }
}

console.log('stp-health turns it into alerts')
{
  const base = { enabled: true, settlement_wallet: WALLET, paused_until: null, late_settlements: [] }
  const R = 'cd'.repeat(16)
  const keys = (cs) => cs.map((c) => (c.bad ? '!' : '') + c.key).join(' ')
  check('passes off: no check at all', paymentChecks({ payments: { enabled: false }, now: NOW }).length === 0 && paymentChecks({ payments: null, now: NOW }).length === 0)
  const fine = paymentChecks({ payments: base, balanceWei: 10n ** 15n, now: NOW })
  // The node may be the owner's keyed URL (/etc/pos/rpc.env); undici quotes a URL it cannot parse (audit, 09.12).
  const leak = paymentChecks({ payments: base, balanceError: 'Failed to parse URL from https://lb.drpc.live/base/SECRETKEY?dkey=SECRET2', now: NOW }).find((c) => c.key === 'x402:gas')
  check('a gas balance that could not be read is told without the node URL or its key', leak && leak.bad && !/SECRET|drpc\.live|https?:/.test(leak.text) && /<node>/.test(leak.text), leak && leak.text)
  check('all well: the pause and the gas checks are good, so they clear an earlier alert', keys(fine) === 'x402:paused x402:reconcile-more x402:reconcile-full x402:ledger x402:reconcile-unreadable x402:late-unnamed x402:confirm x402:gas', keys(fine))
  const paused = paymentChecks({ payments: { ...base, paused_until: new Date(NOW + 60e3).toISOString() }, balanceWei: 10n ** 15n, now: NOW })
  check('paused: an alert that says until when', paused[0].bad && paused[0].key === 'x402:paused' && paused[0].text.includes(new Date(NOW + 60e3).toISOString()))
  const late = paymentChecks({ payments: { ...base, late_settlements: [{ ref: R, at: new Date(NOW - 5 * 60e3).toISOString() }] }, balanceWei: 10n ** 15n, now: NOW })
  const l = late.find((c) => c.key === 'x402:late:' + R)
  check('a fresh late settlement: one alert of its own, by its ref and the ledger lookup, and what to do', l && l.bad && l.text.includes('x402-ref.mjs ' + R) && !/basescan/.test(l.text) && /refund it by hand/.test(l.text), l && l.text)
  const old = paymentChecks({ payments: { ...base, late_settlements: [{ ref: R, at: new Date(NOW - 60 * 60e3).toISOString() }] }, balanceWei: 10n ** 15n, now: NOW })
  check('...an hour later it is not sent again, and never "resolved": it is a task for a person', !old.some((c) => c.key.startsWith('x402:late:')))
  const malformed = paymentChecks({ payments: { ...base, late_settlements: [{ ref: '<b>', at: new Date(NOW).toISOString() }] }, now: NOW })
  check('a malformed ref in the status is never sent on, nor alerted by its time', !malformed.some((c) => c.text.includes('<b>')) && !malformed.some((c) => c.key.startsWith('x402:late:')))
  const un = paymentChecks({ payments: { ...base, late_settlements_unnamed: 2, late_settlements: [{ transaction: TX, at: new Date(NOW).toISOString() }] }, now: NOW })
  const ua = un.find((c) => c.key === 'x402:late-unnamed')
  check('late settlements no ref names: one alert with their count, with no transaction or address in it', ua && ua.bad && ua.text.startsWith('2 pass payment(s)') && !/0x[0-9a-f]{40}/i.test(ua.key + ua.text) && !(ua.key + ua.text).includes(TX.slice(2)) && !un.some((c) => (c.key + c.text).includes(TX.slice(2))), ua && ua.text)
  const un0 = paymentChecks({ payments: base, now: NOW }).find((c) => c.key === 'x402:late-unnamed')
  check('...and none when there are none', un0 && !un0.bad)
  const fullA = paymentChecks({ payments: { ...base, to_reconcile_full: true }, now: NOW }).find((c) => c.key === 'x402:reconcile-full')
  check('a full reconcile record is an alert that new entries are not recorded, while sales go on', fullA && fullA.bad && /not recorded/.test(fullA.text) && /sales go on/.test(fullA.text), fullA && fullA.text)
  const manyW = paymentChecks({ payments: { ...base, to_reconcile: Array.from({ length: RECONCILE_EACH_MAX + 4 }, (_, i) => ({ ref: i.toString(16).padStart(32, 'a'), transaction_known: false, why: i % 2 ? 'preempted_not_found' : 'no_receipt', at: new Date(NOW).toISOString() })) }, now: NOW })
  const moreA = manyW.find((c) => c.key === 'x402:reconcile-more')
  check('past the ones told, one alert summarises the rest by reason, never an alert each', manyW.filter((c) => c.key.startsWith('x402:reconcile:')).length === RECONCILE_EACH_MAX && moreA.bad && /^4 more/.test(moreA.text) && /by reason, of those listed: /.test(moreA.text) && /preempted_not_found 2/.test(moreA.text) && /no_receipt 2/.test(moreA.text), moreA && moreA.text)
  const low = paymentChecks({ payments: base, balanceWei: SETTLEMENT_GAS_MIN_WEI - 1n, now: NOW }).find((c) => c.key === 'x402:gas')
  check('gas below a day of settlements: an alert naming the wallet and the balance', low.bad && low.text.includes(WALLET) && /top it up/.test(low.text))
  check('...at the threshold it is fine', !paymentChecks({ payments: base, balanceWei: SETTLEMENT_GAS_MIN_WEI, now: NOW }).find((c) => c.key === 'x402:gas').bad)
  const rec = paymentChecks({ payments: { ...base, to_reconcile: [{ ref: R, transaction_known: true, why: 'no_receipt', at: new Date(NOW - 3 * 86400e3).toISOString() }], late_settlements: [{ ref: R, at: new Date(NOW - 5 * 60e3).toISOString() }] }, balanceWei: 10n ** 15n, now: NOW })
  const r = rec.find((c) => c.key === 'x402:reconcile:' + R)
  check('a payment on the reconcile record: an alert by its ref, the ledger lookup and what to do, reminded daily while it is there', r && r.bad && r.everyMs === RECONCILE_EVERY_MS && RECONCILE_EVERY_MS === 24 * 3600e3 && r.text.includes('x402-ref.mjs ' + R) && !/basescan/.test(r.text) && /refund the payer by hand/.test(r.text) && /no answer/.test(r.text), JSON.stringify(r))
  check('...days after it was recorded, still: the record, not a window, decides', Boolean(r))
  check('...and the same payment as a late settlement is not told twice', !rec.some((c) => c.key === 'x402:late:' + R))
  const odd = paymentChecks({ payments: { ...base, to_reconcile: [{ ref: R, transaction_known: true, why: 'Free text', at: new Date(NOW).toISOString() }, { ref: '<b>', why: 'no_receipt', at: new Date(NOW).toISOString() }] }, now: NOW })
  check('a reason it does not know is said as unreadable, never as its raw text; a malformed ref is ignored', odd.filter((c) => c.key.startsWith('x402:reconcile:')).length === 1 && !odd.some((c) => c.text.includes('Free text')) && /could not be read/.test(odd.find((c) => c.key.startsWith('x402:reconcile:')).text))
  const proto = paymentChecks({ payments: { ...base, to_reconcile: [{ ref: R, transaction_known: true, why: 'constructor', at: new Date(NOW).toISOString() }] }, now: NOW })
  check('a reason named like a property of every object is unreadable too, never the text of a function', /could not be read/.test(proto.find((c) => c.key === 'x402:reconcile:' + R).text) && !proto.some((c) => /native code/.test(c.text)))
  const many = Array.from({ length: 8 }, (_, i) => ({ ref: String(10 + i).repeat(16), why: 'no_receipt', at: new Date(NOW).toISOString() }))
  const burst = paymentChecks({ payments: { ...base, to_reconcile: many, to_reconcile_total: 60 }, now: NOW })
  const more = burst.find((c) => c.key === 'x402:reconcile-more')
  check('many payments on the record: one alert each for the first few, never a burst, and the rest counted in one alert', burst.filter((c) => c.key.startsWith('x402:reconcile:')).length === RECONCILE_EACH_MAX && more.bad && more.text.startsWith(String(60 - RECONCILE_EACH_MAX) + ' more'), keys(burst))
  const cut = paymentChecks({ payments: { ...base, to_reconcile: [many[0]], to_reconcile_total: 2 }, now: NOW }).find((c) => c.key === 'x402:reconcile-more')
  check('...an entry the status could not show is counted too, never silently gone', cut.bad && cut.text.startsWith('1 more'), cut.text)
  const REF = 'ab'.repeat(16)
  const noTx = paymentChecks({ payments: { ...base, to_reconcile: [{ ref: REF, transaction_known: false, why: 'facilitator_no_answer', at: new Date(NOW).toISOString() }, { ref: '<b>', why: 'no_receipt', at: new Date(NOW).toISOString() }] }, now: NOW })
  const nr = noTx.find((c) => c.key === 'x402:reconcile:' + REF)
  check('an entry with no transaction gets its own alert by ref, naming the ledger lookup that turns it into the payment, and why, daily', nr && nr.bad && nr.everyMs === RECONCILE_EVERY_MS && nr.text.includes('scripts/stocks/x402-ref.mjs ' + REF) && /facilitator was asked to settle it and gave no answer/.test(nr.text) && !/basescan/.test(nr.text), nr && nr.text)
  check('...a malformed ref is ignored, never an alert keyed by it', noTx.filter((c) => c.key.startsWith('x402:reconcile:')).length === 1)
  for (const code of ['facilitator_failed_on_chain', 'reverted_authorization_used', 'revert_unconfirmed']) {
    const c = paymentChecks({ payments: { ...base, to_reconcile: [{ ref: R, transaction_known: true, why: code, at: new Date(NOW).toISOString() }] }, now: NOW }).find((x) => x.key === 'x402:reconcile:' + R)
    check(`the module's reason ${code} is said in words`, c && !/could not be read/.test(c.text), c && c.text)
  }
  // Every reason the paid-pass module writes has words (post-deploy audit, 08.12). The module is a host file, outside
  // git: read from the copy deployment/host-files.sha256 pins when that copy is here, else from this list, kept by hand
  // from the pinned copy. A copy that is here but is not the pinned one is not read: it may be older or newer.
  const KNOWN_WHY = ['no_receipt', 'receipt_not_the_payment', 'restart_during_watch', 'facilitator_no_answer', 'facilitator_failed_on_chain', 'preempted_found_outside_window', 'reverted_authorization_used', 'reverted_authorization_live', 'revert_unconfirmed', 'unknown_after_broadcast', 'restart_during_settle', 'preempted_lookup_failed', 'preempted_after_ledger_loss', 'preempted_by_our_wallet_unrecorded', 'preempted_sender_unknown', 'preempted_not_found', 'facilitator_settle_failed']
  const modPath = new URL('../evm/core/stocks/x402.mjs', import.meta.url)
  const pin = (fs.readFileSync(new URL('../deployment/host-files.sha256', import.meta.url), 'utf8').match(/^([0-9a-f]{64}) {2}evm\/core\/stocks\/x402\.mjs$/m) || [])[1]
  const modSrc = fs.existsSync(modPath) ? fs.readFileSync(modPath) : null
  const pinned = modSrc && pin && crypto.createHash('sha256').update(modSrc).digest('hex') === pin
  const codes = new Set(KNOWN_WHY)
  if (pinned) for (const line of modSrc.toString('utf8').split('\n')) if (/\bwhy\b|SettleUnreadable\(/.test(line)) for (const m of line.matchAll(/'([a-z]+(?:_[a-z]+)+)'/g)) codes.add(m[1])
  console.log(`  (reason codes from ${pinned ? 'the pinned module and ' : ''}the list in this test: ${codes.size})`)
  for (const code of codes) {
    const c = paymentChecks({ payments: { ...base, to_reconcile: [{ ref: R, transaction_known: true, why: code, at: new Date(NOW).toISOString() }] }, now: NOW }).find((x) => x.key === 'x402:reconcile:' + R)
    check(`every reason the module writes has words: ${code}`, Object.hasOwn(RECONCILE_WHY, code) && c && !c.text.includes('its outcome could not be read'), c && c.text)
  }
  {
    // A reason this release has no words for holds the refund (outside audit, 15.12, third pass), as x402-ref.mjs does;
    // a known one without a check of its own keeps the usual advice.
    const odd = paymentChecks({ payments: { ...base, to_reconcile: [{ ref: R, transaction_known: false, why: 'preempted_something_new', at: new Date(NOW).toISOString() }] }, now: NOW }).find((x) => x.key === 'x402:reconcile:' + R)
    const known = paymentChecks({ payments: { ...base, to_reconcile: [{ ref: R, transaction_known: true, why: 'no_receipt', at: new Date(NOW).toISOString() }] }, now: NOW }).find((x) => x.key === 'x402:reconcile:' + R)
    check('a reason with no words says do not refund yet, never "refund the payer by hand"', odd && /Do not refund yet/.test(odd.text) && !/refund the payer by hand \(/.test(odd.text), odd && odd.text)
    check('...while a known reason with no check of its own keeps the usual refund advice', known && /refund the payer by hand/.test(known.text) && !/Do not refund yet/.test(known.text), known && known.text)
  }
  // A payment found after the ledger was lost, or sent by our own wallet with no record, may already have bought a pass.
  for (const code of ['preempted_after_ledger_loss', 'preempted_by_our_wallet_unrecorded', 'preempted_sender_unknown']) {
    const c = paymentChecks({ payments: { ...base, to_reconcile: [{ ref: R, transaction_known: true, why: code, at: new Date(NOW).toISOString() }] }, now: NOW }).find((x) => x.key === 'x402:reconcile:' + R)
    check(`${code}: do not refund before the journal is checked for a pass sold with it`, /Do not refund yet/.test(c.text) && /journal/.test(c.text) && !/If it succeeded on chain and no pass was given, refund/.test(c.text), c.text)
  }
  // reverted_authorization_live: the USDC has not moved and the signature may still be used. A refund now could pay twice.
  const live = paymentChecks({ payments: { ...base, to_reconcile: [{ ref: R, transaction_known: true, why: 'reverted_authorization_live', at: new Date(NOW).toISOString() }] }, now: NOW }).find((x) => x.key === 'x402:reconcile:' + R)
  check('a reverted payment whose authorization is still valid says do not refund yet, and to check after it expires', /Do not refund yet/.test(live.text) && /after it expires/.test(live.text) && !/If it succeeded on chain and no pass was given, refund/.test(live.text), live.text)
  const after = paymentChecks({ payments: { ...base, to_reconcile: [{ ref: REF, transaction_known: false, why: 'unknown_after_broadcast', at: new Date(NOW).toISOString() }] }, now: NOW }).find((x) => x.key === 'x402:reconcile:' + REF)
  check('a failure after broadcast with no hash says the outcome is unknown, and to refund if it moved', /whether the USDC moved is not known/.test(after.text) && /refund the payer by hand/.test(after.text), after.text)
  // Outside audit, 15.12: neither a ref of the old shape (salted payer hash and raw nonce) nor a raw transaction ever
  // reaches Telegram, whatever the status carries: a second gate on the same data, locked here.
  const OLD = 'ab'.repeat(8) + ':0x' + '0c'.repeat(32)
  const leaky = paymentChecks({ payments: { ...base, to_reconcile: [{ ref: OLD, why: 'facilitator_no_answer', at: new Date(NOW).toISOString() }, { transaction: TX, why: 'no_receipt', at: new Date(NOW).toISOString() }, { transaction: TX, ref: TX, why: 'no_receipt', at: new Date(NOW).toISOString() }], to_reconcile_total: 3, late_settlements: [{ transaction: TX, at: new Date(NOW).toISOString() }, { ref: OLD, at: new Date(NOW).toISOString() }] }, now: NOW })
  check('an old-shape ref and a raw transaction are never sent to Telegram, in a key or a text, and are still counted', !leaky.some((c) => (c.key + ' ' + c.text).includes('0c'.repeat(32)) || (c.key + ' ' + c.text).includes(TX.slice(2))) && !leaky.some((c) => c.key.startsWith('x402:reconcile:')) && leaky.find((c) => c.key === 'x402:reconcile-more').text.startsWith('3 more'), JSON.stringify(leaky).slice(0, 400))
  const deg = paymentChecks({ payments: { ...base, confirm_degraded: true }, now: NOW }).find((c) => c.key === 'x402:confirm')
  check('no independent confirming node is an alert naming the variable and that nothing is written off', deg && deg.bad && /STP_X402_CONFIRM_RPC_BASE/.test(deg.text) && /written off/.test(deg.text), deg && deg.text)
  const stuck = paymentChecks({ payments: { ...base, ledger_unwritable: true }, now: NOW }).find((c) => c.key === 'x402:ledger')
  const ledgerOk = paymentChecks({ payments: base, now: NOW }).find((c) => c.key === 'x402:ledger')
  check('a ledger that cannot be written is an alert that names the refused sales and where to look', stuck && stuck.bad && /refused with 429/.test(stuck.text) && /STP_X402_STATE/.test(stuck.text) && ledgerOk && !ledgerOk.bad, stuck && stuck.text)
  const blind = paymentChecks({ payments: { ...base, to_reconcile: [], to_reconcile_unreadable: true }, now: NOW }).find((c) => c.key === 'x402:reconcile-unreadable')
  check('a record the site could not read is an alert, never silence', blind.bad && blind.everyMs === RECONCILE_EVERY_MS && /could not be read/.test(blind.text))
  const unread = paymentChecks({ payments: base, balanceError: 'timeout', now: NOW }).find((c) => c.key === 'x402:gas')
  check('a balance that cannot be read is an alert, never silence', unread && unread.bad && /could not be read/.test(unread.text))
  const asked = []
  const wei = await baseBalance(WALLET, { env: {}, fetchImpl: async (url, o) => { asked.push([url, JSON.parse(o.body)]); return { json: async () => ({ result: '0x38d7ea4c68000' }) } } })
  check('the balance is read with eth_getBalance from the public Base node by default', wei === 10n ** 15n && asked[0][0] === 'https://mainnet.base.org' && asked[0][1].method === 'eth_getBalance' && asked[0][1].params[0] === WALLET)
  let threw = false
  try { await baseBalance(WALLET, { env: {}, fetchImpl: async () => ({ json: async () => ({ error: { message: 'rate limited' } }) }) }) } catch (e) { threw = /rate limited/.test(e.message) }
  check('...and an RPC error is an error, not a zero balance', threw)
}
const src = fs.readFileSync(new URL('../scripts/stocks/health-check.mjs', import.meta.url), 'utf8')
// The daily reminders only work if stp-health hands each check's everyMs to alert() (outside review, 08.12).
check('stp-health passes a check\'s everyMs on to alert(), so a reminder repeats daily and no faster', /tell: \(ch\) => alert\(\{ key: ch\.key, text: ch\.text, ok: !ch\.bad, parts: ch\.parts \}, ch\.everyMs \? \{ everyMs: ch\.everyMs \} : undefined\)/.test(src))
check('stp-health reads the payment state from its own route and runs the checks on it', src.includes("fetch(site + '/api/status/payments'") && src.includes('checks.push(...paymentChecks({ payments, balanceWei, balanceError, now }))'))
console.log('the owner\'s payment alert: the site writes each paid pass to its outbox, never to the public status')
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pay-outbox-'))
  const outbox = path.join(root, 'paid', 'outbox.jsonl')
  fs.mkdirSync(path.dirname(outbox)) // the host's shared directory (tmpfiles): the site never makes it
  let onPaid = null
  const fake = (opts) => {
    onPaid = opts.onPaid
    return { enabled: true, wallet: WALLET, priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass', pausedUntil: () => 0, toReconcile: () => [], reconcileUnreadable: () => false, ledgerWritable: () => true, confirmDegraded: () => false, refOfTransaction: () => null, passActive: () => false, passRateOf: () => null, accepts: () => null, purchase: async () => ({ ok: false, status: 402, error: 'no' }) }
  }
  const said = []
  const app = createStocksWeb({ listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    now: () => NOW, log: (m) => said.push(String(m)), analytics: { enabled: false }, exam: { url: null }, x402Module: fake, x402: { paidOutbox: outbox } })
  const { port } = await app.start(0, '127.0.0.1')
  try {
    check('the site hands the module an onPaid hook', typeof onPaid === 'function')
    const REF = 'd4'.repeat(16)
    onPaid({ ref: REF, atomic: '10000', passMinutes: 10, passRate: 600, via: 'cdp', at: new Date(NOW).toISOString(), payer: '0x' + '11'.repeat(20), transaction: TX })
    let lines = []
    try { lines = fs.readFileSync(outbox, 'utf8').trim().split('\n') } catch (_) { lines = [] }
    let e = {}
    try { e = JSON.parse(lines[0]) } catch (_) { e = {} }
    check('...each paid pass is one line in the outbox: ref, amount, pass, how; no payer, no transaction', lines.length === 1 && e.ref === REF && e.atomic === '10000' && e.via === 'cdp' && !lines[0].includes('11'.repeat(20)) && !lines[0].includes(TX.slice(2)), String(lines[0]))
    onPaid({ ref: REF, atomic: '10000', passMinutes: 10, passRate: 600, via: 'cdp', at: new Date(NOW).toISOString() })
    check('...the same ref again writes no second line: the site does not rest on the module calling once (outside audit, 15.12)', fs.readFileSync(outbox, 'utf8').trim().split('\n').length === 1)
    const st = await (await fetch(`http://127.0.0.1:${port}/stocks/api/status/payments`)).json()
    check('...and the public payments status names none of it (a payment\'s time and amount would name its payer on chain)', !JSON.stringify(st).includes(REF) && !/paid_|outbox/.test(JSON.stringify(st)), JSON.stringify(st).slice(0, 200))
    fs.rmSync(path.join(root, 'paid'), { recursive: true, force: true })
    fs.writeFileSync(path.join(root, 'paid'), 'a file where the directory should be')
    onPaid({ ref: 'd5'.repeat(16), atomic: '10000', passMinutes: 10, passRate: 600, via: 'own', at: new Date(NOW).toISOString() })
    check('...an outbox that cannot be written is an ALERT in the journal, by ref, and never throws into the grant', said.some((m) => m.startsWith('[x402] ALERT the payment alert outbox could not be written: ref ' + 'd5'.repeat(16))))
  } finally { await app.stop?.(); fs.rmSync(root, { recursive: true, force: true }) }
}

const app = fs.readFileSync(new URL('./stocks-web/app.js', import.meta.url), 'utf8'), canary = fs.readFileSync(new URL('../scripts/canary.mjs', import.meta.url), 'utf8')
check('the site and the canary count only chain entries of a status, never every key', /Object\.values\(st \|\| \{\}\)\.filter\(\(v\) => v && typeof v === 'object' && 'registry_records' in v\)/.test(app) && app.split('Object.values(st').length === 2 && /'registry_age_s' in s/.test(canary))

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
