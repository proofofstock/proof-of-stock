// @ts-check
// scripts/ship-units.test.mjs: scripts/units-drift.sh, the unit-drift stop of scripts/ship.sh (23.12). The installed
// stp-web.service had fallen behind the release's, so a feature was off for a day: ship.sh deploys code and never
// touched a unit. Now a unit that differs, or is missing and not allowlisted in deployment/systemd/NOT-INSTALLED.txt,
// stops a deploy and a gate before deploy.sh. The comparison runs here on a fake release directory and a fake
// /etc/systemd/system; ship.sh's wiring is read as text. Skipped where there is no POSIX sh, awk and cmp.
//
// Run: node scripts/ship-units.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..')
const UNITS = path.join(ROOT, 'deployment', 'systemd')
const DRIFT = path.join(HERE, 'units-drift.sh')
const SHIP = fs.readFileSync(path.join(HERE, 'ship.sh'), 'utf8')
const RELEASING = fs.readFileSync(path.join(ROOT, 'deployment', 'RELEASING.md'), 'utf8')
let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}

/**
 * The allowlist as units-drift.sh reads it: `<unit>: <reason>`, # comments and blank lines skipped.
 * @param {string} text
 * @returns {{ name: string, reason: string }[]}
 */
function allowlist (text) {
  return text.split('\n').filter((l) => !/^\s*(#|$)/.test(l)).map((l) => {
    const i = l.indexOf(':')
    return i < 1 ? { name: l.trim(), reason: '' } : { name: l.slice(0, i), reason: l.slice(i + 1).trim() }
  })
}

console.log('the allowlist')
{
  const text = fs.readFileSync(path.join(UNITS, 'NOT-INSTALLED.txt'), 'utf8')
  const lines = allowlist(text)
  check('NOT-INSTALLED.txt lists the units deliberately not on the site host', ['stp-signer.service', 'watchdog-pos.service', 'watchdog-pos.timer', 'pos-guard-beat@.service', 'pos-guard-beat-1.timer', 'pos-guard-beat-2.timer'].every((n) => lines.some((l) => l.name === n)), lines.map((l) => l.name).join(' '))
  check('every allowlist line has a reason', lines.length > 0 && lines.every((l) => l.reason.length >= 10), lines.filter((l) => l.reason.length < 10).map((l) => l.name).join(' '))
  check('every allowlisted name exists in deployment/systemd', lines.every((l) => l.name !== 'NOT-INSTALLED.txt' && fs.existsSync(path.join(UNITS, l.name))), lines.filter((l) => !fs.existsSync(path.join(UNITS, l.name))).map((l) => l.name).join(' '))
  check('...and no unit is named twice', new Set(lines.map((l) => l.name)).size === lines.length)
}

console.log('ship.sh stops on drift and never installs a unit')
{
  const drift = SHIP.indexOf('sh \\$D/units-drift.sh \\$D/deployment/systemd /etc/systemd/system')
  const deploy = SHIP.indexOf('sh \\$D/deploy.sh $FULL $IN $RUNNING $HASH $GATE')
  check('ship.sh runs units-drift.sh on the host, on the release\'s units against /etc/systemd/system', drift > 0)
  check('...before deploy.sh, so before the switch and before "gate OK"', drift > 0 && deploy > drift)
  check('...for a gate too: the drift step does not depend on the mode', drift > 0 && !/\[ "\$MODE" (!=|=) --gate-only \][^\n]*units-drift/.test(SHIP))
  const onFail = (SHIP.match(/< "\$DRIFT" \|\| \{\n([\s\S]*?)\n\}\n/) || ['', ''])[1]
  const stopAt = onFail.indexOf('echo "STOPPED before deploy.sh: '), cleanAt = onFail.indexOf('ssh "$HOST" "rm -rf $IN $IN.tar"')
  check('...a drift stops ship.sh with the step\'s exit code and cleans the upload', /^  RC=\$\?$/m.test(onFail) && stopAt > 0 && cleanAt > 0 && /ssh "\$HOST" "rm -rf \$IN \$IN\.tar" \|\| true; exit "\$RC"$/m.test(onFail), onFail)
  check('...the STOPPED line comes before the cleanup, so it is never lost', stopAt > 0 && cleanAt > stopAt)
  const rb = onFail.match(/  if \[ "\$MODE" = --rollback \] && \[ "\$RC" = 4 \]; then\n    echo "WARNING: [^"]*"\n  else\n/)
  check('a rollback goes on past a unit drift, with a WARNING', !!rb && /echo "WARNING: rolling back to \$SHORT with the unit drift above; [^"]*"/.test(onFail), onFail)
  check('...only past a drift (exit 4): a hash or upload failure still stops a rollback', !!rb && !/--rollback \] \|\|/.test(onFail))
  check('...and only a rollback: a deploy and a gate on drift stop', !!rb && onFail.indexOf('exit "$RC"') > onFail.indexOf('  else\n'))
  check('...the units come out of the archive after its hash is checked', /units-drift\.sh arrived[^\n]*sha256sum -c --status -[^\n]*tar -x -C \\\$D -f \$IN\.tar deployment\/systemd && sh \\\$D\/units-drift\.sh/.test(SHIP))
  check('...a missing units-drift.sh here is a refusal, not a skipped check', /\[ -s "\$DRIFT" \] \|\| \{ echo "REFUSED: [^"]*"; exit 2; \}/.test(SHIP))
  check('ship.sh passes POS_UNITS_DRIFT_UNKNOWN to the host only as warn or nothing', /^case "\$UNKNOWN" in ''\|warn\) ;; \*\) echo "REFUSED: [^"]*"; exit 2 ;; esac$/m.test(SHIP) && /cat > \\\$D\/units-drift\.sh; POS_UNITS_DRIFT_UNKNOWN=\$UNKNOWN; export POS_UNITS_DRIFT_UNKNOWN;/.test(SHIP))
  check('ship.sh never copies a unit into /etc/systemd', !/(cp|install|mv|tee|>)[^\n]*\/etc\/systemd/.test(SHIP.replace(/^#.*$/gm, '').replace(/units-drift\.sh \\\$D\/deployment\/systemd \/etc\/systemd\/system/g, '')) && !/systemctl (daemon-reload|enable|link)/.test(SHIP))
  const driftCode = fs.readFileSync(DRIFT, 'utf8').replace(/^#.*$/gm, '').replace(/(?:echo|printf '%s\\n') "[^"]*"/g, '')
  check('units-drift.sh never copies, links or reloads a unit', !/\b(cp|install|ln|mv|tee)\b/.test(driftCode) && !/\b(daemon-reload|reload|enable|disable|start|stop|restart|link|mask|edit|set-property)\b/.test(driftCode))
  check('...its one systemctl call is a read-only show', (driftCode.match(/\$SYSTEMCTL /g) || []).length === 1 && /\$SYSTEMCTL show -p NeedDaemonReload --value "\$1"/.test(driftCode))
  check('RELEASING.md says how to clear the stop', /### A deploy stopped on unit drift/.test(RELEASING) && /daemon-reload/.test(RELEASING) && /NOT-INSTALLED\.txt/.test(RELEASING))
  check('...the order for a PR that changes a unit: install by hand first, then gate, push, deploy', /#### A PR that changes a unit/.test(RELEASING) && /Install the PR's unit on the host by hand first/.test(RELEASING) && /2\. Gate \(`sh scripts\/ship\.sh <sha> --gate-only`/.test(RELEASING))
  check('...that drop-ins are not compared', /\*\*Drop-ins are not compared\.\*\*/.test(RELEASING))
  check('...and what a rollback does on drift', /\*\*On `--rollback`\*\* a drift does not stop/.test(RELEASING))
}

const hasTools = ['sh', 'awk', 'cmp'].every((t) => spawnSync(t, t === 'sh' ? ['-c', 'exit 0'] : ['--version'], { stdio: 'ignore' }).error === undefined)
if (!hasTools) {
  console.log('  SKIP the comparison runs: they need a POSIX sh, awk and cmp')
} else {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-units-'))
  try {
    let k = 0
    /**
     * A fake release unit directory and a fake /etc/systemd/system.
     * @param {Record<string, string>} release file name -> content
     * @param {Record<string, string>} installed file name -> content
     * @param {string} [allow] NOT-INSTALLED.txt, if any
     * @param {string[]} [stale] units the fake systemctl says need a daemon-reload
     * @param {{ loaded?: string[], fail?: string[], odd?: string[], noisy?: Record<string, string>, unknown?: string }} [sys]
     *   instances systemd has in memory (what a pattern matches); names or patterns the fake systemctl fails on; names it
     *   answers neither yes nor no for; names it answers with the given lines on stdout plus one line on stderr;
     *   POS_UNITS_DRIFT_UNKNOWN for the run
     */
    const run = (release, installed, allow, stale = [], sys = {}) => {
      const base = path.join(tmp, String(k++))
      const rel = path.join(base, 'release', 'deployment', 'systemd'); const etc = path.join(base, 'etc')
      fs.mkdirSync(rel, { recursive: true }); fs.mkdirSync(etc, { recursive: true })
      for (const [n, c] of Object.entries(release)) fs.writeFileSync(path.join(rel, n), c)
      for (const [n, c] of Object.entries(installed)) fs.writeFileSync(path.join(etc, n), c)
      if (allow !== undefined) fs.writeFileSync(path.join(rel, 'NOT-INSTALLED.txt'), allow)
      const slash = (/** @type {string} */ p) => p.split(path.sep).join('/')
      const stub = path.join(base, 'systemctl.sh')
      // `show -p NeedDaemonReload --value <unit or pattern>` as systemd 255 answers it: a bare template name is refused
      // (it is no unit), a pattern matches the instances in memory, one value each, a blank line between them.
      fs.writeFileSync(stub, [
        '#!/bin/sh',
        'u=$5',
        'case " $STUB_FAIL " in *" $u "*) echo "Failed to get properties: Access denied" >&2; exit 1 ;; esac',
        'case " $STUB_ODD " in *" $u "*) echo maybe; exit 0 ;; esac',
        'if [ -n "$STUB_NOISY" ] && [ "$u" = "$STUB_NOISY_UNIT" ]; then printf "%b" "$STUB_NOISY"; echo "Warning: something on stderr" >&2; exit 0; fi',
        'stale () { case " $STUB_STALE " in *" $1 "*) echo yes ;; *) echo no ;; esac; }',
        'case $u in',
        '  *@.*) echo "Failed to get properties: Unit name $u is not valid." >&2; exit 1 ;;',
        "  *'*'*) first=1; for i in $STUB_LOADED; do case $i in $u) [ $first = 1 ] || echo; first=0; stale \"$i\" ;; esac; done ;;",
        '  *) stale "$u" ;;',
        'esac',
        '',
      ].join('\n'))
      const r = spawnSync('sh', [slash(DRIFT), slash(rel), slash(etc)], { encoding: 'utf8', env: { ...process.env, UNITS_SYSTEMCTL: 'sh ' + slash(stub), STUB_STALE: stale.join(' '), STUB_LOADED: (sys.loaded || []).join(' '), STUB_FAIL: (sys.fail || []).join(' '), STUB_ODD: (sys.odd || []).join(' '), STUB_NOISY_UNIT: Object.keys(sys.noisy || {})[0] || '', STUB_NOISY: Object.values(sys.noisy || {})[0] || '', POS_UNITS_DRIFT_UNKNOWN: sys.unknown || '' } })
      return { status: r.status, out: (r.stdout || '') + (r.stderr || '') }
    }
    const WEB = '[Service]\nEnvironment=STP_ON_BEHALF_DIR=/var/lib/stp-on-behalf\nStateDirectory=stp-on-behalf\n'
    const OLD = '[Service]\n'
    const T = '[Timer]\nOnCalendar=hourly\n'

    console.log('the comparison')
    {
      const r = run({ 'stp-web.service': WEB, 'stp-x.timer': T }, { 'stp-web.service': WEB, 'stp-x.timer': T })
      check('identical units pass', r.status === 0 && /^units OK: 2 in the release, 0 not installed by design/m.test(r.out), r.out)
    }
    {
      const r = run({ 'stp-web.service': WEB, 'stp-x.timer': T }, { 'stp-web.service': OLD, 'stp-x.timer': T })
      check('one unit that differs fails', r.status === 4, r.out)
      check('...and the unit is named, as differing', /^unit drift: stp-web\.service differs from /m.test(r.out) && !/stp-x\.timer/.test(r.out), r.out)
      check('...and the operator is told to review and install it by hand', /^REFUSED: the units installed on the host differ from the release's/m.test(r.out) && /install it by hand with a backup, systemctl daemon-reload/.test(r.out) && /ship\.sh never installs a unit/.test(r.out), r.out)
    }
    {
      const r = run({ 'stp-web.service': WEB, 'stp-new.service': OLD }, { 'stp-web.service': WEB })
      check('a unit missing and not allowlisted fails, named as not installed', r.status === 4 && /^unit drift: stp-new\.service not installed in /m.test(r.out), r.out)
    }
    {
      const r = run({ 'stp-web.service': WEB, 'stp-signer.service': OLD }, { 'stp-web.service': WEB }, '# comment\n\nstp-signer.service: needs the owner\n')
      check('a unit missing but allowlisted passes', r.status === 0 && /^units OK: 2 in the release, 1 not installed by design/m.test(r.out), r.out)
    }
    {
      const r = run({ 'stp-web.service': WEB, 'stp-signer.service': WEB }, { 'stp-web.service': WEB, 'stp-signer.service': OLD }, 'stp-signer.service: needs the owner\n')
      check('an allowlisted unit that is installed and differs fails', r.status === 4 && /^unit drift: stp-signer\.service differs from /m.test(r.out), r.out)
    }
    {
      const r = run({ 'stp-web.service': WEB, 'stp-x.timer': T }, { 'stp-web.service': WEB, 'stp-x.timer': T }, undefined, ['stp-web.service'])
      check('a unit installed but not reloaded fails, named as not reloaded', r.status === 4 && /^unit drift: stp-web\.service installed but not reloaded/m.test(r.out) && !/stp-x\.timer/.test(r.out), r.out)
    }
    // Template units (26.12): `systemctl show pos-guard-beat@.service` is refused by systemd, and the old `|| true` took
    // that for "no reload needed", so a template copied in but not reloaded passed. Its loaded instances answer now.
    const BEAT = 'pos-guard-beat@.service'
    const both = { [BEAT]: WEB, 'stp-web.service': WEB }
    {
      const r = run(both, both, undefined, ['pos-guard-beat@2.service'], { loaded: ['pos-guard-beat@1.service', 'pos-guard-beat@2.service'] })
      check('a template whose loaded instance needs a reload fails, named as not reloaded', r.status === 4 && /^unit drift: pos-guard-beat@\.service installed but not reloaded/m.test(r.out) && !/stp-web\.service/.test(r.out), r.out)
    }
    {
      const r = run(both, both, undefined, [], { loaded: ['pos-guard-beat@1.service', 'pos-guard-beat@2.service'] })
      check('a template whose loaded instances are reloaded passes, with no warning', r.status === 0 && /^units OK: 2 in the release, 0 not installed by design \(NOT-INSTALLED\.txt\)$/m.test(r.out) && !/WARNING/.test(r.out), r.out)
    }
    {
      const r = run(both, both)
      check('a template with no instance loaded passes: nothing runs the old file', r.status === 0 && !/WARNING/.test(r.out), r.out)
    }
    {
      const r = run(both, both, undefined, ['stp-web-other@1.service'], { loaded: ['pos-guard-beat@1.service', 'stp-web-other@1.service'] })
      check('...an instance of another template does not count for it', r.status === 0 && !/WARNING/.test(r.out), r.out)
    }
    {
      // An unknown answer stops a deploy and a gate like drift (exit 4: a --rollback goes on with its WARNING).
      const r = run(both, both, undefined, [], { fail: ['stp-web.service'] })
      check('systemctl failing stops like drift (exit 4), naming the unit and why', r.status === 4 && /^unit drift: could not tell whether systemd has reloaded stp-web\.service \(systemctl show stp-web\.service failed: Failed to get properties: Access denied\); check it by hand/m.test(r.out) && /^REFUSED: /m.test(r.out), r.out)
    }
    {
      const r = run(both, both, undefined, [], { fail: ['stp-web.service'], unknown: 'warn' })
      check('...with POS_UNITS_DRIFT_UNKNOWN=warn it is a WARNING naming the unit, never a silent pass', r.status === 0 && /^WARNING: could not tell whether systemd has reloaded stp-web\.service \(systemctl show stp-web\.service failed: Failed to get properties: Access denied\); check it by hand \(POS_UNITS_DRIFT_UNKNOWN=warn\)$/m.test(r.out), r.out)
      check('...and the last line counts it', /^units OK: 2 in the release, 0 not installed by design \(NOT-INSTALLED\.txt\); 1 whose reload systemd did not answer \(WARNING above\)$/m.test(r.out), r.out)
    }
    {
      const r = run(both, both, undefined, [], { odd: ['stp-web.service'] })
      check('an answer that is neither yes nor no stops like drift', r.status === 4 && /^unit drift: could not tell whether systemd has reloaded stp-web\.service \(systemctl show said "maybe"\)/m.test(r.out), r.out)
    }
    {
      const r = run(both, both, undefined, [], { fail: ['pos-guard-beat@*.service'] })
      check('a template whose instances systemctl cannot list stops like drift', r.status === 4 && /^unit drift: could not tell whether systemd has reloaded pos-guard-beat@\.service \(systemctl show pos-guard-beat@\*\.service failed: /m.test(r.out), r.out)
    }
    {
      // Review of #797: stderr was read as part of the answer, and an odd line outranked a yes.
      const r = run(both, both, undefined, [], { noisy: { 'stp-web.service': 'no\\n\\nyes\\n' } })
      check('no, a blank line, yes, and a line on stderr: drift (a yes wins; stderr is not the answer)', r.status === 4 && /^unit drift: stp-web\.service installed but not reloaded/m.test(r.out), r.out)
    }
    {
      const r = run(both, both, undefined, [], { noisy: { 'stp-web.service': 'something else\\nyes\\n' } })
      check('a yes beside a line that is neither yes nor no is drift, not a lesser unknown', r.status === 4 && /^unit drift: stp-web\.service installed but not reloaded/m.test(r.out), r.out)
    }
    {
      const r = run(both, both, undefined, [], { noisy: { 'stp-web.service': 'no\\n' } })
      check('...and no with a line on stderr passes', r.status === 0 && !/WARNING|unit drift/.test(r.out), r.out)
    }
    {
      const r = run(both, both, undefined, [], { unknown: 'maybe' })
      check('POS_UNITS_DRIFT_UNKNOWN other than warn is refused', r.status === 2 && /^REFUSED: POS_UNITS_DRIFT_UNKNOWN is warn or unset, not maybe/m.test(r.out), r.out)
    }
    {
      const r = run({ 'stp-a.service': OLD }, {}, 'stp-a.service.bak: a name that only starts like it\nstp-a: a prefix\n')
      check('only the exact name is allowlisted, not a prefix or a longer name', r.status === 4 && /stp-a\.service not installed/.test(r.out), r.out)
    }
    // A backslash in a file name is refused on Windows; the host and CI run it. Under awk -v the file name `a\tb.service`
    // (a backslash and a t) would have become a tab and matched the allowlist line naming `a<tab>b.service`.
    if (process.platform !== 'win32') {
      const r = run({ 'a\\tb.service': OLD }, {}, 'a\tb.service: a tab, not the backslash and t of the file name\n')
      check('a name is matched as written, never through an escape', r.status === 4 && /a\\tb\.service not installed/.test(r.out), r.out)
    }
    {
      const r = run({ 'stp-a.service': OLD }, {}, 'stp-a.service:\n')
      check('an allowlist line with no reason is refused', r.status === 2 && /^REFUSED: NOT-INSTALLED\.txt has a line with no reason: stp-a\.service:/m.test(r.out), r.out)
    }
    {
      const r = run({ 'stp-a.service': OLD, 'stp-b.service': OLD }, { 'stp-a.service': WEB })
      check('every drifting unit is named, not only the first', r.status === 4 && /stp-a\.service differs/.test(r.out) && /stp-b\.service not installed/.test(r.out), r.out)
    }
    {
      const r = run({}, {}, 'stp-signer.service: needs the owner\n')
      check('NOT-INSTALLED.txt itself is no unit', r.status === 0 && /units OK: 0 in the release/.test(r.out), r.out)
    }
    {
      const r = spawnSync('sh', [DRIFT.split(path.sep).join('/'), path.join(tmp, 'nowhere').split(path.sep).join('/'), tmp.split(path.sep).join('/')], { encoding: 'utf8' })
      check('a release with no unit directory is refused, not a pass', r.status === 2 && /REFUSED: the release has no unit directory/.test(r.stdout), r.stdout)
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
