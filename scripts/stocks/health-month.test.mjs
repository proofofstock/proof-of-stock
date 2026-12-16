// scripts/stocks/health-month.test.mjs: the checks added for a month unattended (outside review, 30.11). The host's free
// space, the daily anchoring, a backup whose check failed beside a fresh success, units systemd restarts after a crash,
// a payments status that stopped answering, and the once-a-day message that says the checks ran.
//
// Run: node scripts/stocks/health-month.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { diskChecks, newestManifestDay, anchorChecks, backupErrorChecks, restartChecks, paymentsReadChecks, heartbeatDue, heartbeatText, canaryChecks, DISK_MIN_FREE_BYTES, ANCHOR_MAX_DAYS } from './health-check.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-health-month-'))
const NOW = Date.parse('2026-12-10T10:00:00Z')
const GiB = 2 ** 30
const one = (xs) => xs[0]

console.log('free space on a shared disk')
{
  check('plenty free: no alert', one(diskChecks({ disks: [{ path: '/var/lib/pos', free: 40 * GiB, total: 120 * GiB }] })).bad === false)
  check('under 10 GiB free: an alert that names the path and the shared disk', (() => { const c = one(diskChecks({ disks: [{ path: '/var/lib/pos', free: 6 * GiB, total: 60 * GiB }] })); return c.bad && c.key === 'disk:/var/lib/pos' && /shared/.test(c.text) })())
  check('...and under 8% of a large disk, even with more than 10 GiB left', one(diskChecks({ disks: [{ path: '/', free: 30 * GiB, total: 1000 * GiB }] })).bad === true)
  check('a disk whose size could not be read is an alert, never a pass', one(diskChecks({ disks: [{ path: '/var/log', error: 'ENOENT' }] })).bad === true && one(diskChecks({ disks: [{ path: '/x', free: 1, total: 0 }] })).bad === true)
  check('the threshold is 10 GiB', DISK_MIN_FREE_BYTES === 10 * GiB)
}

console.log('the daily anchoring')
{
  const dir = path.join(tmp, 'anchors'); fs.mkdirSync(dir)
  for (const f of ['manifest-2026-12-07.json', 'manifest-2026-12-09.json', 'manifest-2026-12-09.json.a-pool.ots', 'mirror-2026-12-10.json', 'manifest-2026-12-08.json']) fs.writeFileSync(path.join(dir, f), '{}')
  check('the newest anchored day is read from the manifests only', newestManifestDay(dir) === '2026-12-09')
  check('yesterday anchored: no alert', one(anchorChecks({ newestDay: '2026-12-09', now: NOW })).bad === false)
  check(`${ANCHOR_MAX_DAYS} days back is still in time, one more is a stop`, one(anchorChecks({ newestDay: '2026-12-08', now: NOW })).bad === false && one(anchorChecks({ newestDay: '2026-12-07', now: NOW })).bad === true)
  check('no anchor at all, or an unreadable directory, is an alert', one(anchorChecks({ newestDay: null, now: NOW })).bad === true && one(anchorChecks({ error: 'EACCES', now: NOW })).bad === true)
}

console.log('a backup that copied and then failed')
{
  const at = (h) => new Date(NOW - h * 3600e3).toISOString()
  // pos-backup.mjs stamps the attempt when a run starts and the success when its copy ends.
  check('the check failed after a fresh success: an alert now, not when the success is a day old', one(backupErrorChecks({ status: { last_success_at: at(1), last_attempt_at: at(1.2), last_error: 'restic check: repository damaged' } })).bad === true)
  check('a clean run: no alert', one(backupErrorChecks({ status: { last_success_at: at(1), last_attempt_at: at(1.2), last_error: null } })).bad === false)
  check('an attempt that never copied (its success is older than its start) is the age check\'s alert, not this one', one(backupErrorChecks({ status: { last_success_at: at(7), last_attempt_at: at(1), last_error: 'repository locked' } })).bad === false)
}

console.log('units restarted after a crash')
{
  check('a count that grew since the last run is an alert', one(restartChecks({ counts: { 'stp-web.service': 3 }, prev: { 'stp-web.service': 1 } })).bad === true)
  check('the same count, or a count reset by a deploy, is not', one(restartChecks({ counts: { 'stp-web.service': 3 }, prev: { 'stp-web.service': 3 } })).bad === false && one(restartChecks({ counts: { 'stp-web.service': 0 }, prev: { 'stp-web.service': 3 } })).bad === false)
  check('a first run has nothing to compare and says nothing bad', one(restartChecks({ counts: { 'stp-web.service': 5 }, prev: {} })).bad === false)
  check('a unit systemd could not report on is left out, not guessed', restartChecks({ counts: { 'stp-tg-bot.service': null } }).length === 0)
}

console.log('a payments status that went quiet')
{
  check('the site up and its payments status silent: an alert', one(paymentsReadChecks({ siteUp: true, answered: false })).bad === true)
  check('the site down: that is the site\'s alert, not this one', one(paymentsReadChecks({ siteUp: false, answered: false })).bad === false)
  const wallet = (w) => paymentsReadChecks({ siteUp: true, answered: true, payments: { enabled: true, settlement_wallet: w } }).find((c) => c.key === 'payments:wallet')
  check('passes on and no settlement wallet named: an alert, since its gas goes unchecked', wallet(undefined).bad === true && wallet('0x' + 'a'.repeat(40)).bad === false)
}

console.log('once a day, the checks say they ran')
{
  check('due after 06:00 UTC (09:00 in Istanbul) on a day not yet told', heartbeatDue({ lastDay: '2026-12-09', now: NOW }) === true)
  check('not twice the same day, and not before 06:00 UTC', heartbeatDue({ lastDay: '2026-12-10', now: NOW }) === false && heartbeatDue({ lastDay: '2026-12-09', now: Date.parse('2026-12-10T05:59:00Z') }) === false)
  const green = heartbeatText([{ key: 'a', bad: false }, { key: 'b', bad: false }])
  const red = heartbeatText([{ key: 'disk:/', bad: true }, { key: 'b', bad: false }])
  check('all green says so, and says that silence means the checks did not run', /all 2 checks green/.test(green) && /did not run/.test(green))
  check('red names what is red', /1 of 2 checks red: disk:\//.test(red))
  check('a check that could not run is named, so all green never hides it', /Not checked this time: the outside canary/.test(heartbeatText([{ key: 'a', bad: false }], ['the outside canary (GitHub: HTTP 403)'])))
}

console.log('the outside canary, watched from the host')
{
  check('a run half a day ago is normal for GitHub: no alert', one(canaryChecks({ newestAt: new Date(NOW - 12 * 3600e3).toISOString(), now: NOW })).bad === false)
  check('a whole day without one completed run: an alert: GitHub may have disabled its schedule', (() => { const c = one(canaryChecks({ newestAt: new Date(NOW - 26 * 3600e3).toISOString(), now: NOW })); return c.bad && /GitHub may have disabled its schedule/.test(c.text) })())
  check('no run at all is an alert too', one(canaryChecks({ newestAt: null, now: NOW })).bad === true)
  check('GitHub not answering is not news: no alert, no clear', canaryChecks({ error: 'HTTP 403', now: NOW }).length === 0)
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
