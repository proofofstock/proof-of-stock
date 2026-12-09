// scripts/long-running.test.mjs: a deploy restarts every long-running stp unit, not only the site (owner, 08.12).
// stp-tg-bot kept running from a pruned release for five days because deploy.sh restarted stp-web alone.
//   1. scripts/long-running.sh finds the long-running units in a release (Type=simple, no timer, not the site).
//   2. It restarts the installed and enabled ones, skips the others with a line, and reports a unit that does not
//      start loudly (exit 5) without anything else failing.
//   3. Its status names the release each unit's process runs from, and marks a stale one.
//   4. deploy.sh calls it after the site is healthy and outside the rollback, and --status shows it. A mutation lock:
//      the order check itself is run on broken copies of deploy.sh and must catch each one.
//
// Run: node scripts/long-running.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SCRIPT = path.join(ROOT, 'scripts', 'long-running.sh')
const posix = (p) => p.split(path.sep).join('/')

/** What is wrong with where deploy.sh restarts the long-running units; empty when nothing is. */
export function deployOrderProblems (deploy) {
  const out = []
  const call = deploy.indexOf('long-running.sh" restart')
  if (call < 0) return ['deploy.sh never calls long-running.sh restart']
  if ((deploy.match(/long-running\.sh" restart/g) || []).length !== 1) out.push('long-running.sh restart is called more than once')
  const sw = deploy.indexOf('mv -T "$BASE/current.new" "$BASE/current"')
  // The health check is the rollback's condition; a failed restart falls to it too (outside audit, 08.12).
  const healthy = deploy.search(/if (\[ "\$RESTARTED" != 1 \] \|\| )?! wait_healthy/)
  const rollbackEnd = deploy.indexOf('ROLLBACK FAILED')
  const ok = deploy.indexOf('echo "deployed OK')
  if (!(sw > 0 && call > sw)) out.push('the units are restarted before the switch')
  if (!(healthy > 0 && call > healthy && call > rollbackEnd)) out.push('the units are restarted before the site is known healthy, or inside the rollback')
  if (!(ok > call)) out.push('deployed OK is printed before the units are restarted')
  // Its failure must not end the script under set -e (no prune, no "deployed OK") nor roll the site back.
  const line = deploy.slice(deploy.lastIndexOf('\n', call) + 1, deploy.indexOf('\n', call))
  if (!/\|\|\s*LR=\$\?/.test(line)) out.push('a failed unit restart is not caught: `|| LR=$?` missing')
  if (!/if \[ "\$LR" != 0 \]; then .*exit 5; fi\s*$/.test(deploy)) out.push('a failed unit restart is not reported at the end with exit 5')
  if (!/long-running\.sh" status/.test(deploy.slice(0, deploy.indexOf('exit 0')))) out.push('--status does not show the long-running units')
  return out
}

const sh = spawnSync('sh', ['-c', 'echo ok'], { encoding: 'utf8' })
if (sh.status !== 0) { check('a POSIX sh to run long-running.sh with', false, String(sh.error || sh.stderr)); process.exit(1) }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-longrun-'))
const bin = path.join(tmp, 'bin'); fs.mkdirSync(bin)
const log = path.join(tmp, 'systemctl.log')
// systemctl, as far as this script uses it: cat (installed?), is-enabled, restart, is-active, show -p MainPID.
fs.writeFileSync(path.join(bin, 'systemctl'), `#!/bin/sh
echo "$*" >> "${posix(log)}"
has () { case " $1 " in *" $2 "*) return 0 ;; esac; return 1; }
case "$1" in
  cat) has "$SC_INSTALLED" "$2" ;;
  is-enabled) if has "$SC_ENABLED" "$2"; then echo enabled; else echo disabled; exit 1; fi ;;
  restart) has "$SC_RESTART_FAIL" "$2" && exit 1; exit 0 ;;
  is-active) if has "$SC_ACTIVE" "$2"; then echo active; else echo failed; exit 3; fi ;;
  show) echo "\${SC_PID:-0}" ;;
esac
`, { mode: 0o755 })
const sep = process.platform === 'win32' ? ';' : ':'
const run = (args, env = {}) => {
  fs.rmSync(log, { force: true })
  const r = spawnSync('sh', [posix(SCRIPT), ...args], { encoding: 'utf8', env: { ...process.env, PATH: bin + sep + process.env.PATH, UNIT_SETTLE_S: '0', SC_INSTALLED: '', SC_ENABLED: '', SC_ACTIVE: '', SC_RESTART_FAIL: '', ...env } })
  return { status: r.status, out: r.stdout + r.stderr, calls: fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [] }
}

// A synthetic release: one of each kind of unit.
const rel = path.join(tmp, 'rel'); const units = path.join(rel, 'deployment', 'systemd'); fs.mkdirSync(units, { recursive: true })
const unit = (name, body) => fs.writeFileSync(path.join(units, name), `[Service]\n${body}\n`)
unit('stp-web.service', 'Type=simple\nWorkingDirectory=/opt/stp/current')
unit('stp-bot-a.service', 'Type=simple\nWorkingDirectory=/opt/stp/current')
unit('stp-bot-b.service', 'Type=simple\nWorkingDirectory=/opt/stp/current')
unit('stp-bot-c.service', 'Type=simple\nWorkingDirectory=/opt/stp/current')
unit('stp-job.service', 'Type=oneshot\nWorkingDirectory=/opt/stp/current')
unit('stp-timed.service', 'Type=simple\nWorkingDirectory=/opt/stp/current'); fs.writeFileSync(path.join(units, 'stp-timed.timer'), '[Timer]\n')
unit('stp-alert@.service', 'Type=simple\nWorkingDirectory=/opt/stp/current')
unit('other.service', 'Type=simple\nWorkingDirectory=/srv/elsewhere')
fs.writeFileSync(path.join(units, 'stp-web.socket'), '[Socket]\n')

console.log('which units are long-running')
{
  const r = run(['list', posix(rel)])
  check('Type=simple, no timer, not the site, not a template, in /opt/stp/current', r.out.trim().split('\n').join(',') === 'stp-bot-a.service,stp-bot-b.service,stp-bot-c.service', r.out)
  const real = run(['list', posix(ROOT)])
  check('in this repository: stp-tg-bot, and it is among them', real.status === 0 && real.out.trim().split('\n').includes('stp-tg-bot.service'), real.out)
  check('...and never the site, a timer\'s service or a template', !/stp-web|stp-peg|stp-impostors|@/.test(real.out), real.out)
}

console.log('restart after a deploy')
{
  let r = run(['restart', posix(rel)], { SC_INSTALLED: 'stp-bot-a.service stp-bot-b.service', SC_ENABLED: 'stp-bot-a.service', SC_ACTIVE: 'stp-bot-a.service' })
  check('an installed, enabled unit is restarted and found active', r.status === 0 && /restarted stp-bot-a\.service/.test(r.out) && r.calls.includes('restart stp-bot-a.service'), r.out)
  check('an installed but disabled unit is skipped with a line, not restarted', /skipped stp-bot-b\.service: disabled/.test(r.out) && !r.calls.includes('restart stp-bot-b.service'), r.out)
  check('a unit not installed is skipped with a line, not restarted', /skipped stp-bot-c\.service: not installed/.test(r.out) && !r.calls.includes('restart stp-bot-c.service'), r.out)
  check('...and skipping is not a failure (exit 0)', r.status === 0)
  check('the site is never restarted here (deploy.sh does it, with its health check)', !r.calls.some((c) => /restart stp-web/.test(c)), r.calls.join(' | '))

  const all = 'stp-bot-a.service stp-bot-b.service stp-bot-c.service'
  r = run(['restart', posix(rel)], { SC_INSTALLED: all, SC_ENABLED: all, SC_ACTIVE: 'stp-bot-a.service stp-bot-c.service' })
  check('a unit that does not stay up is reported loudly and the exit is 5', r.status === 5 && /!!! stp-bot-b\.service DID NOT START \(state: failed\)/.test(r.out), r.status + ' ' + r.out)
  check('...the others are still restarted after it', /restarted stp-bot-a\.service/.test(r.out) && /restarted stp-bot-c\.service/.test(r.out), r.out)
  r = run(['restart', posix(rel)], { SC_INSTALLED: all, SC_ENABLED: all, SC_ACTIVE: all, SC_RESTART_FAIL: 'stp-bot-a.service' })
  check('a restart that systemctl refuses is reported loudly, exit 5, and the rest go on', r.status === 5 && /!!! stp-bot-a\.service FAILED TO RESTART/.test(r.out) && /restarted stp-bot-c\.service/.test(r.out), r.out)
}

console.log('status: the release each unit runs from')
{
  const base = path.join(tmp, 'base'); fs.mkdirSync(base)
  const r = run(['status', posix(rel), posix(base)], { SC_ACTIVE: 'stp-web.service' })
  check('every long-running unit and the site get a line', ['stp-web.service', 'stp-bot-a.service', 'stp-bot-b.service', 'stp-bot-c.service'].every((u) => r.out.includes(u)) && r.status === 0, r.out)
  check('a unit with no process says none, not stale', /stp-bot-a\.service\s+failed\s+none\s*$/m.test(r.out), r.out)
  const text = fs.readFileSync(SCRIPT, 'utf8')
  check('the release is the process\'s working directory (/proc/<pid>/cwd), compared with current', /readlink "\/proc\/\$pid\/cwd"/.test(text) && /STALE/.test(text) && /readlink -f "\$BASE\/current"/.test(text))
}

console.log('deploy.sh restarts them after the site is healthy (and the check catches each way to break that)')
{
  const deploy = fs.readFileSync(path.join(ROOT, 'scripts', 'deploy.sh'), 'utf8')
  const p = deployOrderProblems(deploy)
  check('deploy.sh as it is: restart once, after the switch and the health check, outside the rollback, caught, reported', p.length === 0, p.join('; '))
  const call = 'sh "$BASE/current/scripts/long-running.sh" restart "$BASE/current" || LR=$?\n'
  const mutants = {
    'the call removed': deploy.replace(call, ''),
    'the call before the switch': deploy.replace(call, '').replace('PREV=$(readlink', call + 'PREV=$(readlink'),
    'the call not caught under set -e': deploy.replace(call, 'sh "$BASE/current/scripts/long-running.sh" restart "$BASE/current"\n'),
    'the final exit 5 removed': deploy.replace(/\nif \[ "\$LR" != 0 \].*\n?$/, '\n'),
    'the status line removed': deploy.replace(/.*long-running\.sh" status.*\n/, ''),
  }
  for (const [name, text] of Object.entries(mutants)) {
    check(`mutant caught: ${name}`, text !== deploy && deployOrderProblems(text).length > 0, text === deploy ? 'the mutation did not apply' : '')
  }
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
