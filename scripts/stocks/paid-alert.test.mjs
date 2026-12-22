// scripts/stocks/paid-alert.test.mjs: the owner's payment alert (owner, 15.12). One message per paid pass, none for
// anything else, the ref only (never a payer or a transaction), and never twice, a restart included. Synthetic events.
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { appendPaid, appendShared, writeAll, OUTBOX_MODE, formatUsdc, paidEvent, paidText, paidKey, sendPaid, readSent, MAX_AGE_MS, MAX_PER_RUN, PAID_REFUSED_MAX, trimOutbox } from './paid-alert.mjs'
import { levelOf, LEVELS } from '../lib/severity.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ' :: ' + detail : '')) }
}

const NOW = Date.parse('2026-12-15T12:00:00Z')
const PAYER = '0x' + 'a1'.repeat(20)
const TX = '0x' + 'f3'.repeat(32)
const ev = (i, o = {}) => ({ ref: i.toString(16).padStart(32, '0'), atomic: '10000', passMinutes: 10, passRate: 600, via: 'own', at: new Date(NOW - 60e3).toISOString(), ...o })
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'paid-alert-'))
const sender = () => {
  const texts = []
  let fail = false
  const send = async (text) => { if (fail) return { ok: false, why: 'answered 502' }; texts.push(text); return { ok: true, messageId: texts.length } }
  return { texts, send, setFail: (v) => { fail = v } }
}
const quiet = () => {}
const textOf = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '') // a trimmed-out outbox is gone, which reads as empty

console.log('the event and the text')
{
  check('an event keeps its six fields and drops any other', JSON.stringify(Object.keys(paidEvent({ ...ev(1), payer: PAYER, transaction: TX }))) === JSON.stringify(['ref', 'atomic', 'passMinutes', 'passRate', 'via', 'at']))
  check('...and refuses a ref that is not 32 hex, an amount that is not a positive integer, a way it does not know', paidEvent(ev(1, { ref: TX })) === null && paidEvent(ev(1, { atomic: '0' })) === null && paidEvent(ev(1, { atomic: '0.01' })) === null && paidEvent(ev(1, { via: 'gift' })) === null && paidEvent(ev(1, { at: 'yesterday' })) === null && paidEvent(null) === null)
  check('USDC from six decimals: at least two places, no trailing zeros past them', formatUsdc('10000') === '0.01' && formatUsdc('100000') === '0.10' && formatUsdc('1234567') === '1.234567' && formatUsdc('5000000') === '5.00' && formatUsdc('1') === '0.000001')
  const t = paidText(ev(7, { atomic: '100000', via: 'cdp' }))
  check('the text: dollar emoji, the amount, the pass, how it was settled, the ref', t.startsWith('💵💵💵 Payment received: 0.10 USDC, a 10-minute pass (600 units a minute), settled by the CDP facilitator, ref ' + ev(7).ref), t)
  for (const via of ['own', 'cdp', 'found', 'late']) {
    const x = paidText({ ...paidEvent(ev(2, { via })), payer: PAYER, transaction: TX })
    check(`...${via}: no address and no transaction hash in it, whatever the event carried`, !/0x[0-9a-f]{40}/i.test(x) && !x.includes(TX.slice(2)) && !x.includes(PAYER.slice(2)), x)
  }
  check('its own kind in the severity table, not an alarm', levelOf(paidKey(ev(1))) === 'paid' && LEVELS.paid === '💵')
}

console.log('a fifo at the outbox')
{
  // A fifo planted where the outbox goes would block openSync until something opened its other end; in stp-web that is
  // the event loop. Each side runs in a child with a deadline, so a block shows as a failure here, never as a hang.
  if (process.platform !== 'win32' && spawnSync('sh', ['-c', 'command -v mkfifo'], { encoding: 'utf8' }).status === 0) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paid-fifo-'))
    try {
      const outbox = path.join(dir, 'outbox.jsonl')
      spawnSync('mkfifo', [outbox])
      const mod = JSON.stringify(new URL('./paid-alert.mjs', import.meta.url).href)
      const child = (body) => spawnSync(process.execPath, ['--input-type=module', '-e', `import * as m from ${mod}; ${body}`], { encoding: 'utf8', timeout: 8000 })
      const w = child(`const ok = m.appendPaid(${JSON.stringify(outbox)}, ${JSON.stringify(ev(1))}); console.log(ok === false ? 'REFUSED' : 'WROTE')`)
      check('stp-web\'s append to a fifo at the outbox returns at once, refused (the site never blocks)', w.status === 0 && /REFUSED/.test(w.stdout), `status ${w.status}, signal ${w.signal}, ${w.stdout}${w.stderr}`.slice(0, 300))
      const r = child(`const r = await m.sendPaid({ outbox: ${JSON.stringify(outbox)}, state: ${JSON.stringify(path.join(dir, 'sent.json'))}, now: () => ${NOW}, send: async () => ({ ok: true }), log: () => {} }); console.log(r.error || 'NO ERROR')`)
      check('...and the alert\'s read of it returns at once with an error that says what it is', r.status === 0 && /is a link or not a plain file/.test(r.stdout), `status ${r.status}, signal ${r.signal}, ${r.stdout}${r.stderr}`.slice(0, 300))
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  }
}

console.log('the outbox mode cannot be set')
{
  // A file whose mode could not be set may stay 0600 (stp-web's umask is 0077), and the other unit could not read it:
  // nothing is written and appendPaid says false (the site logs an ALERT). Only EPERM on a file found and owned by the
  // other user passes: its owner sets the mode at its own next open.
  const dir = tmp(), outbox = path.join(dir, 'outbox.jsonl')
  const fail = (code) => () => { throw Object.assign(new Error(code), { code }) }
  const OTHER = 424242
  check('a file made now whose mode fails (EIO): false, nothing written', appendPaid(outbox, ev(1), { fchmod: fail('EIO') }) === false && fs.readFileSync(outbox, 'utf8') === '')
  fs.rmSync(outbox)
  check('...nor EPERM on a file made now', appendPaid(outbox, ev(1), { fchmod: fail('EPERM'), uid: OTHER }) === false && fs.readFileSync(outbox, 'utf8') === '')
  check('...and appendShared says why (EMODE)', (() => { try { appendShared(outbox, 'x\n', { fchmod: fail('EIO') }); return false } catch (e) { return e.code === 'EMODE' } })())
  const own = (() => { try { return fs.statSync(outbox).uid } catch (_) { return 0 } })()
  check('a file found and owned by this process, EPERM: false, nothing written', appendPaid(outbox, ev(2), { fchmod: fail('EPERM'), uid: own }) === false && fs.readFileSync(outbox, 'utf8') === '')
  check('...a file found, any error but EPERM: false', appendPaid(outbox, ev(2), { fchmod: fail('EIO'), uid: OTHER }) === false && fs.readFileSync(outbox, 'utf8') === '')
  if (process.platform !== 'win32') {
    check('a file found and owned by the other user, EPERM: written (its owner sets the mode)', appendPaid(outbox, ev(3), { fchmod: fail('EPERM'), uid: OTHER }) === true && fs.readFileSync(outbox, 'utf8').split('\n').filter(Boolean).length === 1)
  }
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('a short write')
{
  // writeSync may take less than it is given; the rest is written, not dropped, and a write that takes nothing throws.
  const dir = tmp(), outbox = path.join(dir, 'outbox.jsonl')
  const line = JSON.stringify(paidEvent(ev(1))) + '\n'
  let calls = 0
  const dribble = (fd, buf, off, len) => { calls++; return fs.writeSync(fd, buf, off, Math.min(len, 7)) }
  appendShared(outbox, line, { write: dribble })
  check('a write taken 7 bytes at a time still puts the whole line', fs.readFileSync(outbox, 'utf8') === line && calls === Math.ceil(Buffer.byteLength(line) / 7), String(calls))
  check('...and one that takes nothing throws, never says done', (() => { try { appendShared(outbox, line, { write: () => 0 }); return false } catch (e) { return e.code === 'ESHORTWRITE' } })())
  check('writeAll counts bytes, not characters', writeAll(fs.openSync(path.join(dir, 'u'), 'w'), '💵') === 4)
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('the outbox')
{
  const dir = tmp(), outbox = path.join(dir, 'sub', 'outbox.jsonl')
  // The directory is the host's (tmpfiles, 2770 stp-web:stp-paid): never made by stp-web, whose own would be 0700.
  check('a missing outbox directory is not made: false, so the caller says the line was lost', appendPaid(outbox, ev(1)) === false && !fs.existsSync(path.dirname(outbox)))
  fs.mkdirSync(path.dirname(outbox))
  check('stp-web appends a checked event', appendPaid(outbox, { ...ev(1), payer: PAYER, transaction: TX }) === true)
  const line = fs.readFileSync(outbox, 'utf8')
  check('...the line on disk has no payer and no transaction', !line.includes(PAYER.slice(2)) && !line.includes(TX.slice(2)) && line.endsWith('\n'), line)
  check('...an event that does not check is not written', appendPaid(outbox, ev(2, { ref: 'nope' })) === false && fs.readFileSync(outbox, 'utf8') === line)
  check('...no file named: nothing, no throw', appendPaid('', ev(3)) === false)
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('sending: one each, never twice')
{
  const dir = tmp(), outbox = path.join(dir, 'outbox.jsonl'), state = path.join(dir, 'alerts', 'paid-sent.json')
  const s = sender()
  const r0 = await sendPaid({ outbox, state, now: () => NOW, send: s.send, log: quiet })
  check('no outbox yet: nothing sent, no error', r0.sent === 0 && !r0.error && s.texts.length === 0, JSON.stringify(r0))
  appendPaid(outbox, ev(1)); appendPaid(outbox, ev(2, { via: 'late' }))
  fs.appendFileSync(outbox, 'not json\n' + JSON.stringify({ ...ev(9), ref: 'bad' }) + '\n')
  const r1 = await sendPaid({ outbox, state, now: () => NOW, send: s.send, log: quiet })
  check('one message per payment, a broken line ignored', r1.sent === 2 && s.texts.length === 2 && s.texts[0].includes(ev(1).ref) && s.texts[1].includes(ev(2).ref), JSON.stringify(r1))
  const r2 = await sendPaid({ outbox, state, now: () => NOW + 60e3, send: s.send, log: quiet })
  check('...the next run sends nothing again', r2.sent === 0 && s.texts.length === 2)
  appendPaid(outbox, ev(1))
  const r3 = await sendPaid({ outbox, state, now: () => NOW + 120e3, send: s.send, log: quiet })
  check('...a second line for the same payment (ref) is not said twice', r3.sent === 0 && s.texts.length === 2)
  // A restart is a new process: all it has is the sent record on disk.
  const fresh = sender()
  const r4 = await sendPaid({ outbox, state, now: () => NOW + 180e3, send: fresh.send, log: quiet })
  check('...nor after a restart: the sent record is on disk, by ref', r4.sent === 0 && fresh.texts.length === 0 && Object.keys(readSent(state).sent).length === 2)
  appendPaid(outbox, ev(3))
  const r5 = await sendPaid({ outbox, state, now: () => NOW + 240e3, send: fresh.send, log: quiet })
  check('...and a new payment after it is sent once', r5.sent === 1 && fresh.texts.length === 1 && fresh.texts[0].includes(ev(3).ref))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('sending: failures')
{
  const dir = tmp(), outbox = path.join(dir, 'outbox.jsonl'), state = path.join(dir, 'paid-sent.json')
  const s = sender()
  appendPaid(outbox, ev(1)); appendPaid(outbox, ev(2))
  s.setFail(true)
  const r1 = await sendPaid({ outbox, state, now: () => NOW, send: s.send, log: quiet })
  check('Telegram refusing: nothing recorded as sent, the run stops, the refusal counted', r1.sent === 0 && r1.failed === 1 && !r1.error && Object.keys(readSent(state).sent).length === 0 && readSent(state).refusedRuns === 1, JSON.stringify([r1, readSent(state)]))
  s.setFail(false)
  const r2 = await sendPaid({ outbox, state, now: () => NOW + 60e3, send: s.send, log: quiet })
  check('...and the next run sends both, the count of refusals cleared', r2.sent === 2 && s.texts.length === 2 && !readSent(state).refusedRuns)
  fs.writeFileSync(state, '{ broken')
  appendPaid(outbox, ev(3))
  const r3 = await sendPaid({ outbox, state, now: () => NOW + 120e3, send: s.send, log: quiet })
  check('an unreadable sent record: nothing sent (never twice by guessing), an error for stp-alert@', r3.sent === 0 && /unreadable/.test(r3.error || '') && s.texts.length === 2, JSON.stringify(r3))
  fs.rmSync(dir, { recursive: true, force: true })
}
{
  const dir = tmp(), outbox = path.join(dir, 'outbox.jsonl'), state = path.join(dir, 'paid-sent.json')
  const s = sender()
  appendPaid(outbox, ev(1, { at: new Date(NOW - MAX_AGE_MS - 60e3).toISOString() }))
  for (let i = 2; i < MAX_PER_RUN + 5; i++) appendPaid(outbox, ev(i))
  const r = await sendPaid({ outbox, state, now: () => NOW, send: s.send, log: quiet })
  check('a payment older than a week is not sent late; at most MAX_PER_RUN a run', r.skipped === 1 && r.sent === MAX_PER_RUN && !s.texts.some((t) => t.includes(ev(1).ref)), JSON.stringify(r))
  const r2 = await sendPaid({ outbox, state, now: () => NOW + 60e3, send: s.send, log: quiet })
  check('...the rest go the next run', r2.sent === MAX_PER_RUN + 5 - 2 - MAX_PER_RUN && s.texts.length === MAX_PER_RUN + 3)
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('sending: a record that cannot be written, refusals in a row, the outbox trimmed (outside audit, 15.12)')
{
  const dir = tmp(), outbox = path.join(dir, 'outbox.jsonl'), state = path.join(dir, 'paid-sent.json')
  const s = sender()
  appendPaid(outbox, ev(1))
  const full = () => { const e = new Error('no space left'); e.code = 'ENOSPC'; throw e }
  const runs = []
  for (let i = 0; i < 3; i++) runs.push(await sendPaid({ outbox, state, now: () => NOW + i * 60e3, send: s.send, log: quiet, writeImpl: full }))
  check('a sent record that cannot be written: nothing sent, run after run, and an error each time (exit 1)', s.texts.length === 0 && runs.every((r) => r.sent === 0 && /cannot be written .*nothing sent/.test(r.error || '')), JSON.stringify(runs))
  // The probe passes, the ref's own write fails: still nothing sent.
  let n = 0
  const second = (f, r) => { if (++n > 1) full(); fs.writeFileSync(f, JSON.stringify(r)) }
  const r2 = await sendPaid({ outbox, state, now: () => NOW, send: s.send, log: quiet, writeImpl: second })
  check('...and when only the write before the message fails, the message is not sent either', s.texts.length === 0 && /not sent/.test(r2.error || ''), JSON.stringify(r2))
  const ok = await sendPaid({ outbox, state, now: () => NOW, send: s.send, log: quiet })
  check('...once the record writes, it goes once', ok.sent === 1 && s.texts.length === 1)
  fs.rmSync(dir, { recursive: true, force: true })
}
{
  const dir = tmp(), outbox = path.join(dir, 'outbox.jsonl'), state = path.join(dir, 'paid-sent.json')
  const s = sender()
  appendPaid(outbox, ev(1))
  s.setFail(true)
  const runs = []
  for (let i = 0; i < PAID_REFUSED_MAX; i++) runs.push(await sendPaid({ outbox, state, now: () => NOW + i * 60e3, send: s.send, log: quiet }))
  check('Telegram refusing PAID_REFUSED_MAX runs in a row is an error (exit 1), the runs before it are not', runs.slice(0, -1).every((r) => !r.error) && /in a row/.test(runs.at(-1).error || '') && PAID_REFUSED_MAX === 5, JSON.stringify(runs.map((r) => r.error || null)))
  s.setFail(false)
  const back = await sendPaid({ outbox, state, now: () => NOW + 600e3, send: s.send, log: quiet })
  check('...and one taken message clears the count', back.sent === 1 && !back.error && !readSent(state).refusedRuns, JSON.stringify(back))
  fs.rmSync(dir, { recursive: true, force: true })
}
{
  const dir = tmp(), outbox = path.join(dir, 'outbox.jsonl'), state = path.join(dir, 'paid-sent.json')
  const s = sender()
  appendPaid(outbox, ev(1, { at: new Date(NOW - MAX_AGE_MS - 60e3).toISOString() }))
  appendPaid(outbox, ev(2)); appendPaid(outbox, ev(2)); appendPaid(outbox, ev(3))
  const r = await sendPaid({ outbox, state, now: () => NOW, send: s.send, log: quiet })
  check('the outbox is trimmed once its lines are sent or a week old: empty after this run', r.sent === 2 && r.skipped === 1 && textOf(outbox) === '' && !fs.existsSync(outbox + '.trim'), JSON.stringify([r, textOf(outbox)]))
  const r2 = await sendPaid({ outbox, state, now: () => NOW + 60e3, send: s.send, log: quiet })
  check('...so a week-old line is said in the journal once, not every run', r2.skipped === 0 && r2.sent === 0)
  // A trim left half done, and a line stp-web wrote after the rename: both kept, sent once.
  fs.writeFileSync(outbox + '.trim', JSON.stringify(ev(4)) + '\n' + JSON.stringify(ev(2)) + '\n')
  appendPaid(outbox, ev(5))
  const r3 = await sendPaid({ outbox, state, now: () => NOW + 120e3, send: s.send, log: quiet })
  check('...a trim left half done is read and finished: its unsent line goes, nothing twice, nothing lost', r3.sent === 2 && s.texts.length === 4 && s.texts.some((t) => t.includes(ev(4).ref)) && s.texts.some((t) => t.includes(ev(5).ref)) && !fs.existsSync(outbox + '.trim') && textOf(outbox) === '', JSON.stringify(r3))
  // Unsent lines (past MAX_PER_RUN, or Telegram down) stay.
  appendPaid(outbox, ev(6))
  const kept = trimOutbox(outbox, readSent(state), NOW + 180e3)
  check('...and a line not yet said stays in the outbox', kept === 0 && textOf(outbox).includes(ev(6).ref))
  fs.renameSync(outbox, outbox + '.trim'); appendPaid(outbox, ev(8))
  trimOutbox(outbox, readSent(state), NOW + 180e3)
  check('...also through a trim left half done: both lines not yet said stay, once each', textOf(outbox).split('\n').filter(Boolean).length === 2 && textOf(outbox).includes(ev(6).ref) && textOf(outbox).includes(ev(8).ref), textOf(outbox))
  // Outside audit, 15.12: an amount the module did not read is said as unknown, never a number; and a ref is in the
  // journal before its message goes, so a run killed in between still names it.
  const un = paidEvent(ev(9, { atomic: null }))
  check('an amount not read is kept as unknown, and the text says so with no number', un && un.atomic === null && /amount unknown/.test(paidText(un)) && !/[0-9]\.[0-9]{2}/.test(paidText(un)) && paidEvent(ev(9, { atomic: undefined })) === null, un && paidText(un))
  const said = []
  let seenAtSend = false
  appendPaid(outbox, ev(10))
  await sendPaid({ outbox, state, now: () => NOW + 240e3, send: async () => { seenAtSend = said.some((m) => m.includes('sending: ref ' + ev(10).ref)); return { ok: true } }, log: (m) => said.push(m) })
  check('...and the ref is in the journal before its message goes', seenAtSend, said.join(' | '))
  check('a route the module did not name is said as such, never as our own settlement', paidText(paidEvent(ev(7, { via: 'unknown' }))).includes('a route the payment module did not name'))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('the named offers: a 30-day key and a case context call (owner, 17.12 and 18.12)')
{
  const k = paidEvent({ ref: 'ab'.repeat(16), atomic: '50000000', offer: 'key30', via: 'own', at: '2026-12-18T12:00:00.000Z' })
  check('a 30-day key event keeps its five fields, names the offer and no pass terms', k && JSON.stringify(Object.keys(k)) === JSON.stringify(['ref', 'atomic', 'offer', 'via', 'at']) && k.offer === 'key30', JSON.stringify(k))
  check('...and its message says 50.00 USDC, a 30-day key, never a pass', /Payment received: 50\.00 USDC, a 30-day key, our own settlement, ref ab/.test(paidText(k)) && !/pass/.test(paidText(k)), paidText(k))
  const c = paidEvent({ ref: 'cd'.repeat(16), atomic: '50000', offer: 'case', via: 'cdp', at: '2026-12-18T12:00:00.000Z' })
  check('a case context event: 0.05 USDC, a case context call', c && /0\.05 USDC, a case context call/.test(paidText(c)), c && paidText(c))
  check('an offer it does not know, or a named offer with pass terms, is refused', paidEvent({ ref: 'ab'.repeat(16), atomic: '1', offer: 'gold', via: 'own', at: '2026-12-18T12:00:00.000Z' }) === null && paidEvent({ ref: 'ab'.repeat(16), atomic: '1', offer: 'key30', passMinutes: 10, passRate: 600, via: 'own', at: '2026-12-18T12:00:00.000Z' }) === null)
}

{
  // A 30-day key frozen (apps/stocks-key-session.mjs): its own ref, the key's id and the payment ref; nothing else.
  const fz = { kind: 'key30_frozen', ref: 'cd'.repeat(16), paid_ref: 'ab'.repeat(16), id: 'a1b2c3d4', at: '2026-12-19T12:00:00.000Z' }
  const e = paidEvent({ ...fz, payer: '0x' + '11'.repeat(20), ip: '1.2.3.4' })
  check('a frozen key is an event of its own: kind, ref, paid_ref, id and time, nothing else carried', e && Object.keys(e).sort().join() === 'at,id,kind,paid_ref,ref', JSON.stringify(e))
  check('...its message names the key id and the payment ref and says frozen, never a payment received', e && /30-day key a1b2c3d4 frozen/.test(paidText(e)) && paidText(e).includes('ab'.repeat(16)) && !/Payment received/.test(paidText(e)))
  check('...its alert key is its own, so the payment\'s own message never hides it', e && paidKey(e) === 'key30:frozen:' + 'cd'.repeat(16) && levelOf(paidKey(e)) === 'critical' && levelOf('x402:paid:' + 'cd'.repeat(16)) === 'paid')
  const nw = paidEvent({ ...fz, written: false })
  check('...a freeze its record could not take says so: only the running server holds it, a restart before the write ends it', nw && nw.written === false && /could not be written to its record/.test(paidText(nw)) && /restart/.test(paidText(nw)) && !/could not be written/.test(paidText(e)))
  check('...and "written" is only ever false (anything else refused)', paidEvent({ ...fz, written: true }) === null && paidEvent({ ...fz, written: 'no' }) === null)
  check('...and a malformed one is refused', paidEvent({ ...fz, id: 'zz' }) === null && paidEvent({ ...fz, kind: 'key30_thawed' }) === null && paidEvent({ ...fz, paid_ref: 'x' }) === null)
}

{
  // Two users write the outbox (deployment/WEB-USER.md): stp-web appends, stp-paid-alert renames it aside and writes a
  // fresh one. Each file is made group read-write (0660) whatever the umask (stp-web's is 0077), or the other user could
  // no longer append to it or trim it, and payments would go unsaid.
  if (process.platform !== 'win32') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paid-mode-'))
    const outbox = path.join(dir, 'outbox.jsonl')
    const before = process.umask(0o077)
    try {
      const modeOf = (f) => (fs.statSync(f).mode & 0o777).toString(8)
      check('the outbox mode is group read-write', OUTBOX_MODE === 0o660)
      check('stp-web\'s first line makes the outbox 0660 under a 0077 umask', appendPaid(outbox, ev(1)) && modeOf(outbox) === '660', modeOf(outbox))
      trimOutbox(outbox, { sent: {} }, NOW)
      check('...and so does the fresh file a trim writes back', fs.existsSync(outbox) && modeOf(outbox) === '660', fs.existsSync(outbox) ? modeOf(outbox) : 'no outbox')
      fs.chmodSync(outbox, 0o600)
      appendShared(outbox, '\n')
      check('...an append to its own file found 0600 (an older release, a 0077 umask) puts it back to 0660', modeOf(outbox) === '660', modeOf(outbox))
      check('...and appends, never truncates', fs.readFileSync(outbox, 'utf8').split('\n').filter(Boolean).length === 1)
    } finally { process.umask(before); fs.rmSync(dir, { recursive: true, force: true }) }
  }
}

{
  // A link planted where the outbox or its aside copy goes (pre-merge review of #702): stp-web and the alert can each
  // write the directory, so either could aim the other at its own files. Nothing is read or written through a link, a
  // second name is refused too, and the run fails loudly; the file it pointed at is untouched.
  if (process.platform !== 'win32') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paid-link-'))
    try {
      const outbox = path.join(dir, 'outbox.jsonl'), state = path.join(dir, 'sent.json'), victim = path.join(dir, 'victim.json')
      const VICTIM = '{"sent":{}}'
      const fresh = () => { for (const f of [outbox, outbox + '.trim', victim, state]) fs.rmSync(f, { force: true }); fs.writeFileSync(victim, VICTIM) }
      const quietLog = () => {}
      const s = sender()
      fresh(); fs.symlinkSync(victim, outbox)
      check('stp-web\'s append refuses a link at the outbox, and writes nothing through it', appendPaid(outbox, ev(2)) === false && fs.readFileSync(victim, 'utf8') === VICTIM)
      const r1 = await sendPaid({ outbox, state, now: () => NOW, send: s.send, log: quietLog })
      check('the alert refuses a link at the outbox: an error that says so, nothing sent, the target untouched', /is a link or not a plain file \(ELOOP\)/.test(r1.error || '') && r1.sent === 0 && fs.readFileSync(victim, 'utf8') === VICTIM, r1.error)
      fresh(); appendPaid(outbox, ev(3)); fs.symlinkSync(victim, outbox + '.trim')
      const r2 = await sendPaid({ outbox, state, now: () => NOW, send: s.send, log: quietLog })
      check('...and a link at the aside copy: refused at the read, its target neither read as an outbox nor written', /is a link or not a plain file/.test(r2.error || '') && fs.readFileSync(victim, 'utf8') === VICTIM, r2.error)
      fresh(); fs.writeFileSync(outbox, JSON.stringify(ev(4)) + '\n'); fs.symlinkSync(victim, outbox + '.trim')
      check('...and the trim\'s write-back never follows one either', (() => { try { trimOutbox(outbox, { sent: {} }, NOW); return false } catch (e) { return e.code === 'ELOOP' } })() && fs.readFileSync(victim, 'utf8') === VICTIM)
      fresh(); fs.linkSync(victim, outbox)
      const r3 = await sendPaid({ outbox, state, now: () => NOW, send: s.send, log: quietLog })
      check('...and a second name for another file (a hard link) is refused by its link count', /not a plain file \(ENOTREG\)/.test(r3.error || '') && appendPaid(outbox, ev(5)) === false && fs.readFileSync(victim, 'utf8') === VICTIM, r3.error)
      fresh(); fs.mkdirSync(outbox)
      check('...and so is a directory', appendPaid(outbox, ev(6)) === false)
      fs.rmSync(outbox, { recursive: true, force: true })
      fresh(); appendPaid(outbox, ev(7))
      const r4 = await sendPaid({ outbox, state, now: () => NOW, send: s.send, log: quietLog })
      check('...while a plain outbox is read, sent and trimmed as before', !r4.error && r4.sent === 1, JSON.stringify(r4))
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exitCode = 1
