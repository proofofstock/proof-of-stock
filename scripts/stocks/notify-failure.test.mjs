// scripts/stocks/notify-failure.test.mjs: a unit's failure is told, its next good run resolves it once, and a unit
// stopped by a deploy or an operator (SIGTERM) is not a failure (12.12: a deploy restart killed stp-impostors mid-run,
// and an alert from the evening before, never resolved, made it "STILL").
//
// Run: node scripts/stocks/notify-failure.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { noticeOf } from './notify-failure.mjs'
import { unitRecoveryChecks } from './health-check.mjs'
import { alert } from '../lib/alert.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..')
const U = 'stp-impostors.service'

console.log('what one start of the alert unit tells')
{
  const fail = noticeOf(U, { MONITOR_SERVICE_RESULT: 'exit-code', MONITOR_EXIT_CODE: 'exited', MONITOR_EXIT_STATUS: '1' })
  check('a unit that exited non-zero: an alert under unit:<name>, with what it means', fail.action === 'alert' && fail.key === 'unit:' + U && /look-alike list was not rebuilt/.test(fail.text))
  check('a success (ok:<unit>): a resolve for the same key', noticeOf('ok:' + U).action === 'resolve' && noticeOf('ok:' + U).key === fail.key)
  for (const status of ['TERM', 'SIGTERM', '15']) {
    const n = noticeOf(U, { MONITOR_SERVICE_RESULT: 'signal', MONITOR_EXIT_CODE: 'killed', MONITOR_EXIT_STATUS: status })
    check(`stopped by SIGTERM (${status}: a stop or a restart, e.g. a deploy): no alert, said in the journal`, n.action === 'skip' && /stopped/.test(n.why))
  }
  check('a start timeout still alerts', noticeOf(U, { MONITOR_SERVICE_RESULT: 'timeout', MONITOR_EXIT_CODE: 'killed', MONITOR_EXIT_STATUS: 'TERM' }).action === 'alert')
  check('...so do the OOM killer and any other signal', noticeOf(U, { MONITOR_SERVICE_RESULT: 'oom-kill', MONITOR_EXIT_STATUS: 'KILL' }).action === 'alert' && noticeOf(U, { MONITOR_SERVICE_RESULT: 'signal', MONITOR_EXIT_STATUS: 'KILL' }).action === 'alert' && noticeOf(U, { MONITOR_SERVICE_RESULT: 'core-dump', MONITOR_EXIT_STATUS: 'SEGV' }).action === 'alert')
  check('...and a failure systemd says nothing about (an older systemd)', noticeOf(U, {}).action === 'alert')
  check('a unit name is cleaned before it is used', noticeOf('ok:x<b>y.service').key === 'unit:xby.service' && noticeOf('').key === 'unit:a unit')
  for (const u of ['stp-web.service', 'stp-tg-bot.service']) {
    check('a persistent unit stopping never resolves its failure', noticeOf('ok:' + u).action === 'skip')
    check('an active persistent unit recovers under its original alert key', unitRecoveryChecks({ states: { [u]: 'active' }, siteUp: true }).some((c) => c.key === 'unit:' + u && c.bad === false))
    for (const state of ['inactive', 'failed', 'activating', null]) check('an inactive or unread persistent unit clears nothing', unitRecoveryChecks({ states: { [u]: state }, siteUp: true }).length === 0)
  }
  check('an active web process without an answering API clears nothing', unitRecoveryChecks({ states: { 'stp-web.service': 'active' }, siteUp: false }).length === 0)
}

console.log('the alert state: told once, resolved once, silent when nothing is open')
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-'))
  const sent = []
  const fetchImpl = async (_u, o) => { sent.push(JSON.parse(o.body).text); return { status: 200, json: async () => ({ ok: true, result: { message_id: sent.length } }) } }
  let t = Date.parse('2026-12-11T20:41:00Z')
  const o = { env: { STP_ALERT_STATE: path.join(tmp, 'state.json'), STP_ALERT_TELEGRAM_TOKEN: 'x', STP_ALERT_TELEGRAM_CHAT: '1' }, fetchImpl, now: () => t, log: () => {} }
  const tell = (instance, env = {}) => { const n = noticeOf(instance, env); return n.action === 'skip' ? 'skip' : alert({ key: n.key, text: n.text, ok: n.action === 'resolve' }, o) }
  check('the hourly success of a unit that never failed sends nothing', (await tell('ok:' + U)) === 'none' && sent.length === 0)
  check('a failure is told', (await tell(U, { MONITOR_SERVICE_RESULT: 'exit-code', MONITOR_EXIT_STATUS: '1' })) === 'sent' && /ALERT stp-impostors/.test(sent[0]))
  t += 3600e3
  check('the next good run resolves it, once', (await tell('ok:' + U)) === 'sent' && /RESOLVED stp-impostors\.service ran fine again/.test(sent[1]) && (await tell('ok:' + U)) === 'none' && sent.length === 2, sent.join(' | '))
  for (let i = 0; i < 3; i++) {
    t += 15 * 60e3
    check('a flapping failure stays in the journal inside the reminder window', (await tell(U)) === 'suppressed' && sent.length === 2)
    t += 15 * 60e3
    check('a flapping recovery stays in the journal too', (await tell('ok:' + U)) === 'suppressed' && sent.length === 2)
  }
  t += 9 * 3600e3
  check('a deploy that kills a run the next morning sends nothing', (await tell(U, { MONITOR_SERVICE_RESULT: 'signal', MONITOR_EXIT_STATUS: 'TERM' })) === 'skip' && sent.length === 2)
  check('a real failure after a resolve is a new ALERT, never STILL since the evening before', (await tell(U, { MONITOR_SERVICE_RESULT: 'exit-code', MONITOR_EXIT_STATUS: '1' })) === 'sent' && /ALERT stp-impostors/.test(sent[2]) && !/STILL/.test(sent[2]), sent[2])
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log('every unit that alerts on failure also resolves on success')
{
  const dir = path.join(ROOT, 'deployment', 'systemd')
  const units = fs.readdirSync(dir).filter((n) => n.endsWith('.service') && !n.includes('@')).map((n) => [n, fs.readFileSync(path.join(dir, n), 'utf8')])
  const failing = units.filter(([, s]) => /^OnFailure=stp-alert@%n\.service$/m.test(s))
  const missing = failing.filter(([, s]) => /^Type=oneshot$/m.test(s) && !/^OnSuccess=stp-alert@ok:%n\.service$/m.test(s)).map(([n]) => n)
  check('OnSuccess=stp-alert@ok:%n.service beside every OnFailure=stp-alert@%n.service', failing.length >= 10 && missing.length === 0, missing.join())
  check('persistent services have no shutdown-based success hook', failing.some(([,s]) => !/^Type=oneshot$/m.test(s)) && failing.filter(([,s]) => !/^Type=oneshot$/m.test(s)).every(([,s]) => !/^OnSuccess=/m.test(s)))
  check('...and the alert unit hands its instance (ok:<unit> or <unit>) to notify-failure', /^ExecStart=\/usr\/bin\/node scripts\/stocks\/notify-failure\.mjs %i$/m.test(fs.readFileSync(path.join(dir, 'stp-alert@.service'), 'utf8')))
}

console.log('the health entry point uses actual observations')
{
  const src = fs.readFileSync(path.join(ROOT, 'scripts/stocks/health-check.mjs'), 'utf8')
  check('health wires persistent recovery to its API observation', src.includes('checks.push(...unitRecoveryChecks({ states: activeStates, siteUp: Boolean(status) }))'))
  check('health reads actual active state and treats a failed read as unknown', src.includes("activeStates[u] = execFileSync('systemctl', ['is-active', u]") && src.includes('catch (_) { activeStates[u] = null }'))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
