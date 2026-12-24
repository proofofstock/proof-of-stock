// deployment/web-user.test.mjs: stp-web runs as its own user, stp-web, and nothing of pos is left in its unit
// (deployment/WEB-USER.md, owner 22.12). Pinned here:
//   - the unit: its user and group, the one extra group (stp-paid), and the hardening it had;
//   - what it writes: the host script gives stp-web exactly the directories the unit writes (plus the payment ledger of
//     the host drop-in and the owner's partner keys, which it reads), and nothing wider;
//   - the two directories shared with a pos unit: by group, never a StateDirectory, made by the tmpfiles line, and the
//     code writes their files group-readable;
//   - the units that read past file modes cannot see stp-web's credentials;
//   - the script: every chown is --from, through find, on directories and one-name regular files only; a hard link
//     or a special file refuses apply; nothing deleted but its own files; a plan that changes nothing.
//
// Run: node deployment/web-user.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { OUTBOX_MODE } from '../scripts/stocks/paid-alert.mjs'
import { SUMMARY_MODE } from '../scripts/stocks/tg-bot-usage.mjs'

// As real root (the deploy gate on the host runs npm test as root): the file runs again as nobody, the user CI runs it
// as. Its cases are written for a user that is not root: "plan/apply refuse a user that is not root" need one, and the
// end-to-end run needs fakeroot's view of owners, which a real root's chown would turn into real changes. Never
// skipped: a root that cannot become nobody fails here.
if (typeof process.getuid === 'function' && process.getuid() === 0) {
  const self = fileURLToPath(import.meta.url)
  const dropped = process.env.STP_WEB_USER_TEST_AS === 'nobody'
  const r = dropped ? null : spawnSync('runuser', ['-u', 'nobody', '--', process.execPath, self, ...process.argv.slice(2)], { stdio: 'inherit', cwd: '/', env: { ...process.env, STP_WEB_USER_TEST_AS: 'nobody', TMPDIR: '/tmp', HOME: '/tmp' } })
  if (dropped || !r || r.error || r.status === null) {
    console.log(`  FAIL run as root, and it could not run again as nobody (runuser -u nobody): ${dropped ? 'still root after runuser' : (r && r.error ? r.error.message : 'signal ' + (r && r.signal))}`)
    console.log('0 passed, 1 failed')
    process.exit(1)
  }
  process.exit(r.status)
}

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEP = path.join(ROOT, 'deployment')
const UNITS_DIR = path.join(DEP, 'systemd')
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8')
const units = Object.fromEntries(fs.readdirSync(UNITS_DIR).filter((f) => f.endsWith('.service')).map((f) => [f, fs.readFileSync(path.join(UNITS_DIR, f), 'utf8')]))
// A directive as systemd reads it: any spacing around "=", comments left out.
const values = (text, key) => [...text.matchAll(new RegExp(`^\\s*${key}\\s*=(.*)$`, 'gm'))].map((m) => m[1].trim())
const words = (text, key) => values(text, key).flatMap((v) => v.split(/\s+/)).filter(Boolean)
const lib = (p) => p.replace(/^-/, '').replace(/^\/var\/lib\//, '')
const SCRIPT = path.join(DEP, 'web-user.sh')
const script = fs.readFileSync(SCRIPT, 'utf8')
const code = script.split('\n').filter((l) => !/^\s*#/.test(l))
const shVar = (name) => (script.match(new RegExp(`^${name}="([^"]*)"$`, 'm')) || [])[1]?.split(/\s+/).filter(Boolean) || []
const web = units['stp-web.service']

console.log('the unit')
{
  check('stp-web.service runs as stp-web, group stp-web, each said once', values(web, 'User').join() === 'stp-web' && values(web, 'Group').join() === 'stp-web')
  check('...no pos left in it: not its user, group or an extra group, and no dynamic user', !/^\s*(User|Group|SupplementaryGroups)\s*=.*\bpos\b/m.test(web) && !values(web, 'DynamicUser').length, [...values(web, 'User'), ...values(web, 'Group'), ...values(web, 'SupplementaryGroups')].join())
  check('...its one extra group is the payment outbox\'s, stp-paid', words(web, 'SupplementaryGroups').join() === 'stp-paid', words(web, 'SupplementaryGroups').join())
  check('...the hardening it had: umask 0077, no new privileges, read-only system, no capability, other processes invisible',
    values(web, 'UMask').join() === '0077' && values(web, 'NoNewPrivileges').join() === 'true' && values(web, 'ProtectSystem').join() === 'strict' &&
    values(web, 'CapabilityBoundingSet').join() === '' && values(web, 'AmbientCapabilities').join() === '' && values(web, 'ProtectProc').join() === 'invisible')
  check('...and it still cannot see the owner\'s files, the bot\'s state or the buyers ledger', ['-/etc/pos', '-/etc/stp', '-/var/lib/stp-tg-bot', '-/var/lib/stp-impostor-buyers', '-/var/lib/stp-raw'].every((p) => words(web, 'InaccessiblePaths').includes(p)))
  check('...nor the wallet watch\'s store, and verify checks it: the bot\'s user, 0700, never entered by the site, hidden from it', words(web, 'InaccessiblePaths').includes('-/var/lib/stp-wallet-watch') &&
    script.includes('[ "$(owner "$LIB/stp-wallet-watch")" = "$OLD:$OLD 700" ]') && script.includes('$(can "$WEB" -x "$LIB/stp-wallet-watch")') && script.includes('grep -qx "$LIB/stp-wallet-watch" && ok "stp-web hides') && !/\bOWNED="[^"]*stp-wallet-watch/.test(script))
  check('...and does not hide its own credentials', !words(web, 'InaccessiblePaths').some((p) => /^-?\/run\/credentials(\/stp-web\.service)?\/?$/.test(p)))
  const others = Object.entries(units).filter(([n, t]) => n !== 'stp-web.service' && values(t, 'User').includes('stp-web')).map(([n]) => n)
  check('no other unit runs as stp-web', others.length === 0, others.join())
  const extra = Object.entries(units).filter(([, t]) => words(t, 'SupplementaryGroups').some((g) => g === 'pos' || g === 'stp-web')).map(([n]) => n)
  check('no unit takes pos or stp-web as an extra group', extra.length === 0, extra.join())
}

console.log('what it writes')
{
  const writes = [...words(web, 'StateDirectory'), ...words(web, 'ReadWritePaths').map(lib)]
  const shared = ['stp-paid']
  // The host drop-in for paid passes (deployment/PUBLISHING.md) adds the ledger; the owner's partner keys are read only.
  const dropin = read('deployment', 'PUBLISHING.md')
  check('the payment ledger is a state directory of the host drop-in', /^\s*StateDirectory=stp-x402$/m.test(dropin) && /^\s*ReadWritePaths=\/var\/lib\/stp-x402$/m.test(dropin))
  const expected = [...new Set([...writes.filter((d) => !shared.includes(d)), 'stp-x402', 'stp-partner-keys'])].sort()
  const owned = shVar('OWNED')
  check('the script gives stp-web exactly what its unit writes, the ledger and the partner keys', owned.slice().sort().join() === expected.join(), `script ${owned.slice().sort().join()} / unit ${expected.join()}`)
  check('...each a directory under /var/lib by name, never /var/lib itself or a wildcard', owned.length > 5 && owned.every((d) => /^stp-[a-z0-9-]+$/.test(d)), owned.join())
  check('...and none of the shared ones, the bot\'s, the buyers\' or our data root', !owned.some((d) => ['stp-paid', 'stp-tg-bot', 'stp-tg-bot-stats', 'stp-impostor-buyers', 'pos', 'stp-alerts', 'stp-anchors'].includes(d)))
  check('the payment outbox is written by stp-web and the alert, and is nobody\'s StateDirectory', ['stp-web.service', 'stp-paid-alert.service'].every((n) => words(units[n], 'ReadWritePaths').includes('-/var/lib/stp-paid')) && Object.values(units).every((t) => !words(t, 'StateDirectory').includes('stp-paid')))
  check('...and only those two take its group', Object.entries(units).filter(([, t]) => words(t, 'SupplementaryGroups').includes('stp-paid')).map(([n]) => n).sort().join() === 'stp-paid-alert.service,stp-web.service')
  const tg = units['stp-tg-bot.service']
  check('the bot\'s summary directory is the bot\'s to write, nobody\'s StateDirectory', words(tg, 'ReadWritePaths').includes('-/var/lib/stp-tg-bot-stats') && Object.values(units).every((t) => !words(t, 'StateDirectory').includes('stp-tg-bot-stats')))
  // The digest's published issues: the site reads them and never writes them (#735 review).
  check('the digest folder is set for stp-web, which reads it only: in no unit\'s ReadWritePaths or StateDirectory, nor the script\'s', values(web, 'Environment').includes('STP_IMPOSTOR_DIGEST_DIR=/var/lib/stp-impostor-digest') && Object.values(units).every((t) => !words(t, 'ReadWritePaths').some((d) => lib(d) === 'stp-impostor-digest') && !words(t, 'StateDirectory').includes('stp-impostor-digest')) && !shVar('OWNED').includes('stp-impostor-digest'))
  check('...and the runbook says who makes it, owned by pos, 0755', /install -d -o pos -g pos -m 0755 \/var\/lib\/stp-impostor-digest/.test(read('deployment', 'WEB-USER.md')))
  check('...and the bot still runs as pos, with no extra group', values(tg, 'User').join() === 'pos' && !values(tg, 'SupplementaryGroups').length)
  check('the site reads the summary there', values(web, 'Environment').includes('STP_TG_USAGE_SUMMARY=/var/lib/stp-tg-bot-stats/usage-summary.json'))
}

console.log('the shared directories')
{
  const conf = read('deployment', 'tmpfiles.d', 'stp-web-user.conf')
  const lines = conf.split('\n').filter((l) => l.trim() && !l.startsWith('#'))
  check('the tmpfiles line makes exactly the two, setgid, with no age', lines.join('|') === 'd /var/lib/stp-paid 2770 stp-web stp-paid -|d /var/lib/stp-tg-bot-stats 2750 pos stp-web -', lines.join('|'))
  check('the outbox files are made group read-write (0660), the summary group-readable (0640)', OUTBOX_MODE === 0o660 && SUMMARY_MODE === 0o640)
  const paid = read('scripts', 'stocks', 'paid-alert.mjs')
  check('...both the append and the trim\'s write-back go through appendShared, and nothing else writes the outbox', /appendShared\(file, JSON\.stringify\(e\) \+ '\\n', io\)/.test(paid) && /if \(keep\.length\) appendShared\(file, keep\.join\(''\)\)/.test(paid) && !/appendFileSync\(/.test(paid))
  check('...which sets the mode on every open, through the file it opened (fchmod, never chmod of a name), writes nothing when it cannot (but for EPERM on the other user\'s file), and writes each line whole', /openPlain\(file, O_WRONLY \| O_APPEND \| O_CREAT \| O_EXCL, OUTBOX_MODE\)/.test(paid) && /\n    try \{ fchmod\(fd, OUTBOX_MODE\) \} catch \(e\) \{\n\s*const theirs = !made && e && e\.code === 'EPERM' && uid !== null && fs\.fstatSync\(fd\)\.uid !== uid\n\s*if \(!theirs\) throw [^\n]*\n    \}\n    writeAll\(fd, data, write\)\n/.test(paid) && /fchmod = fs\.fchmodSync/.test(paid) && !/fs\.chmodSync\(/.test(paid) && !/mkdirSync\(path\.dirname\(file\)[^\n]*\n\s*appendShared/.test(paid))
  // Either user can write the directory, so neither may be led by a link into the other's files (pre-merge review of #702).
  check('...and every open of the outbox follows no link, never blocks (a fifo), and takes only a plain file with one name', /fs\.openSync\(file, flags \| NOFOLLOW \| NONBLOCK, mode\)/.test(paid) && /const NONBLOCK = fs\.constants\.O_NONBLOCK/.test(paid) && /if \(!st\.isFile\(\) \|\| st\.nlink !== 1\)/.test(paid) && /fd = openPlain\(file, O_WRONLY \| O_APPEND\)/.test(paid) && /fd = openPlain\(file, O_RDONLY\)/.test(paid) && !/fs\.readFileSync\(file/.test(paid.slice(0, paid.indexOf('export function readSent'))))
  const usage = read('scripts', 'stocks', 'tg-bot-usage.mjs')
  check('...the summary is written with SUMMARY_MODE, the salt and the counts without it', /writePrivate\(summaryFile, [^\n]*, SUMMARY_MODE\)/.test(usage) && (usage.match(/SUMMARY_MODE\)/g) || []).length === 1)
}

console.log('credentials')
{
  const readers = Object.entries(units).filter(([, t]) => words(t, 'AmbientCapabilities').includes('CAP_DAC_READ_SEARCH')).map(([n]) => n).sort()
  check('the units that read past file modes are the three we know', readers.join() === 'pos-backup.service,stp-health.service,stp-impostors.service', readers.join())
  // Hidden once, at the reader's start; with MountFlags=private no credentials mount made later (stp-web started again by
  // a deploy) reaches it uncovered (pre-merge review of #702). The two without a credential of their own hide all of it.
  const hides = (n) => words(units[n], 'InaccessiblePaths')
  const blind = readers.filter((n) => !(hides(n).includes('-/run/credentials') || (n === 'stp-health.service' && hides(n).includes('-/run/credentials/stp-web.service'))))
  check('...and stp-web\'s credentials do not exist for any of them', blind.length === 0, blind.join())
  check('...the two with no credential of their own hide all of /run/credentials', ['stp-impostors.service', 'pos-backup.service'].every((n) => hides(n).includes('-/run/credentials')))
  const open = readers.filter((n) => values(units[n], 'MountFlags').join() !== 'private')
  check('...and none of them takes a mount made after it started (MountFlags=private)', open.length === 0, open.join())
  const scriptReaders = (script.match(/^READERS="([^"]*)"$/m) || [])[1] || ''
  check('...the script probes each with its own setting', scriptReaders === 'stp-health.service:/run/credentials/stp-web.service stp-impostors.service:/run/credentials pos-backup.service:/run/credentials')
  check('...with a control the probe must see first, and a failure, not a skip, when stp-web runs with a credential and has none there',
    /probe -p MountFlags=private -p InaccessiblePaths="-\$hide"/.test(script) && /case \$\(probe\) in \*READABLE\*\) ok "the probe sees/.test(script) && /fail "stp-web runs with a credential, but \/run\/credentials\/stp-web\.service is missing or empty"/.test(script) && /head -c 0/.test(script))
  // A probe, a runuser or an nsenter that did not run prints nothing, and nothing is not a pass (review of #702).
  check('...every probe, runuser and nsenter says it ran (RAN), and one that did not is a failure, never a pass',
    /\/bin\/sh -c 'echo RAN; for f in \/run\/credentials/.test(script) && /\*RAN\*\) ok "\$unit's settings hide/.test(script) && /\*\) fail "the probe with \$unit's settings did not run/.test(script) &&
    /runuser -u "\$1" -- \/bin\/sh -c 'echo RAN;/.test(script) && /\*\) echo ERR ;;/.test(script) && !/runuser -u "\$(WEB|OLD)" -- test/.test(script) &&
    /nsenter -t "\$pid" -m -- \/bin\/sh -c 'echo RAN; ls -A/.test(script) && /\*\) fail "nsenter into/.test(script))
  check('...and stp-web counts as having credentials by any of the five settings, or by a credentials directory that holds anything',
    /-p SetCredential -p SetCredentialEncrypted --value stp-web\.service/.test(script) && /\[ -n "\$creds" \] \|\| \[ -z "\$\(ls -A \/run\/credentials\/stp-web\.service 2>\/dev\/null\)" \] \|\| creds=present/.test(script))
  check('stp-web reads no env file of the owner itself: systemd does, as root, and the sandbox hides /etc/pos', words(web, 'InaccessiblePaths').includes('-/etc/pos') && values(web, 'EnvironmentFile').every((f) => /^-\/etc\/pos\/[a-z0-9-]+\.env$/.test(f)))
}

console.log('the script')
{
  check('it is POSIX sh, strict', script.startsWith('#!/bin/sh\n') && /^set -eu$/m.test(script))
  // Root acting on a path that pos can change is root acting on whatever pos points it at (review of #702): no chown,
  // chmod or find -exec in the script below $LIB; every change of owner or mode there is the walker's, by descriptor.
  const chowns = code.filter((l) => /\b(chown|chmod|chgrp)\s+-?[0-9a-zA-Z]/.test(l) && !/^\s*say |die \d/.test(l))
  check('no chown, chmod or chgrp in the script: owners and modes under $LIB are changed by the walker only', chowns.length === 0, chowns.join(' | '))
  check('...nor any find -exec', !code.some((l) => /-exec\b/.test(l)))
  check('...which runs from beside the script, isolated, and is required', /^HERE=\$\(cd "\$\(dirname "\$0"\)" && pwd\)$/m.test(script) && /^walk \(\) \{ python3 -I "\$HERE\/web-user-walk\.py" "\$@"; \}$/m.test(script) && /command -v python3 >\/dev\/null 2>&1 && \[ -f "\$HERE\/web-user-walk\.py" \] \|\| die 2/.test(script))
  const walks = code.filter((l) => /\$\(walk "/.test(l))
  check('...each walk names one directory under $LIB and the owner pairs it changes from', walks.length === 6 && walks.every((l) => /walk "\$LIB\/[^"]+"( --map "\$[A-Z_]+:\$[A-Z_]+=\$[A-Z_]+:\$[A-Z_]+")+/.test(l)), walks.join(' | '))
  check('apply refuses a hard link or anything not a directory or regular file, in every directory it changes, before it keeps or stops anything, and again once the writers are stopped',
    /^strays \(\) \{ walk "\$1" --list \|\| echo "STRAY \$1/m.test(script) && /^TREES="\$OWNED stp-paid stp-tg-bot-stats"$/m.test(script) &&
    (script.match(/st=\$\(for d in \$TREES; do strays "\$LIB\/\$d" \| head -5; done\)/g) || []).length === 2 && /\[ -z "\$st" \] \|\| die 3 "a file with a second name/.test(script) && /\[ -z "\$st" \] \|\| die 3 "made while apply was stopping/.test(script) &&
    script.indexOf('|| die 3 "a file with a second name') < script.indexOf('if [ ! -d "$BACKUP/before" ]') && script.indexOf('  trap on_exit EXIT\n  stop_all') < script.indexOf('|| die 3 "made while apply was stopping') && script.indexOf('|| die 3 "made while apply was stopping') < script.indexOf('  CHANGED=1'))
  check('...verify fails on one, as either user', /for d in \$TREES; do\n\s*left=\$\(strays "\$LIB\/\$d"[^\n]*\n\s*\[ -z "\$left" \] \|\| fail /.test(script))
  check('verify checks exact modes, not "at least"', /! -perm 0660 \\\)/.test(script) && /! -perm 0640 \\\)/.test(script) && !/-perm -0/.test(script))
  check('a signal is an exit: the EXIT trap starts what was stopped (dash runs none on a signal by itself)', /^trap 'exit 130' INT$/m.test(script) && /^trap 'exit 143' TERM$/m.test(script) && /^trap 'exit 129' HUP$/m.test(script))
  check('...and a stop before any change says that nothing changed', /STOPPED before any change/.test(script) && /if \[ "\$DONE" != 1 \] && \[ "\$CHANGED" != 1 \]; then/.test(script))
  check('a copy of before left by an apply that a rollback undid is moved aside, never deleted, when the host runs the old user again', /if \[ -d "\$BACKUP\/before" \] && \{ \[ ! -f "\$UNITDIR\/stp-web\.service" \] \|\| grep -qx "User=\$OLD" "\$UNITDIR\/stp-web\.service"; \}; then/.test(script) && /mv "\$BACKUP\/before" "\$aside"/.test(script))
  const touching = code.filter((l) => /\b(chown|chmod|chgrp|find|install -d|rm|walk|strays)\b/.test(l) && /"\$LIB"(\s|$)/.test(l))
  check('...and none touches /var/lib itself', touching.length === 0, touching.join(' | '))
  check('...no chmod -R, no setfacl', !code.some((l) => /chmod\s+-R|setfacl/.test(l)))
  const rms = code.filter((l) => /(^|[\s;&|(])rm\s/.test(l)).map((l) => l.trim())
  check('it deletes only its own files: a copy of the units it was cut short making, and on rollback the tmpfiles line and a unit the host did not have before', rms.length === 3 && rms[0] === 'rm -rf -- "$BACKUP/before.tmp"' && rms[1] === 'rm -f "$TMPDIR_CONF/$TMPFILES"' && rms[2] === 'else rm -f "$UNITDIR/$u"; fi', rms.join(' | '))
  check('...never a user, a group or data', !code.some((l) => /^\s*(userdel|groupdel|deluser|delgroup)\b|\bshred\b|\btruncate\b/.test(l) || (/rm -r/.test(l) && l.trim() !== 'rm -rf -- "$BACKUP/before.tmp"')))
  check('...the copy of before is made in a scratch directory, filled anew, and named "before" only whole (a rename)', /rm -rf -- "\$BACKUP\/before\.tmp"\n\s*install -d -m 0700 "\$BACKUP\/before\.tmp"/.test(script) && /mv "\$BACKUP\/before\.tmp" "\$BACKUP\/before"/.test(script))
  check('it reads no env file and sources nothing', !code.some((l) => /(^|\s)(\.|source)\s+\/|cat\s+\/etc\/pos|EnvironmentFile/.test(l)))
  check('it makes a system user with its own group, no home, no shell', /useradd --system --user-group --no-create-home --home-dir \/nonexistent --shell \/usr\/sbin\/nologin "\$WEB"/.test(script) && /^WEB=stp-web$/m.test(script) && /^PAID_GROUP=stp-paid$/m.test(script) && /^OLD=pos$/m.test(script) && /^if \[ "\$NO_SYSTEMD" = 1 \]; then WEB=\$\{STP_WEB_USER_WEB/m.test(script))
  check('...and refuses a user that is in any other group', /\[ "\$\(id -nG "\$WEB"\)" = "\$WEB" \] \|\| die 3/.test(script))
  // The units it installs are the ones this change touches: the site, the two that share a directory with it, and the
  // three that hide its credentials.
  const touched = Object.entries(units).filter(([n, t]) => n === 'stp-web.service' || words(t, 'SupplementaryGroups').includes('stp-paid') || words(t, 'ReadWritePaths').includes('-/var/lib/stp-tg-bot-stats') || values(t, 'MountFlags').includes('private')).map(([n]) => n).sort()
  check('it installs exactly the units this change touches', shVar('UNITS').slice().sort().join() === touched.join(), `${shVar('UNITS').slice().sort().join()} / ${touched.join()}`)
  check('...keeps the host\'s copies once, before anything changes, and rollback puts those back', /if \[ ! -d "\$BACKUP\/before" \]/.test(script) && script.indexOf('$BACKUP/before') < script.indexOf('  stop_all\n') && /install -m 0644 "\$BACKUP\/before\/\$u" "\$UNITDIR\/\$u"/.test(script))
  check('...checks that the kept stp-web.service is the old user\'s, at apply and at rollback', (script.match(/grep -qx "User=\$OLD" "\$BACKUP\/before[^"]*\/stp-web\.service" \|\| die 3/g) || []).length === 2)
  check('...and refuses to undo a later change to a unit without --force, showing the diff', /diff -u "\$BACKUP\/applied\/\$u" "\$UNITDIR\/\$u"/.test(script) && /\[ "\$later" = 0 \] \|\| \[ "\$FORCE" = 1 \] \|\| die 3/.test(script))
  check('...and a run cut short says so, with the way out, from the trap', /trap on_exit EXIT/.test(script) && /NOT FINISHED/.test(script) && /re-run|it resumes/.test(script))
  const apply = script.slice(script.indexOf('if [ "$MODE" = apply ]; then\n  # 1.'), script.indexOf('# ----', script.indexOf('if [ "$MODE" = apply ]; then\n  # 1.')))
  const rollback = script.slice(script.indexOf('if [ "$MODE" = rollback ]; then'))
  check('apply gives every listed directory to stp-web from pos:pos, rollback every one back', /for d in \$OWNED; do\n\s*out=\$\(walk "\$LIB\/\$d" --map "\$OLD:\$OLD=\$WEB:\$WEB"\)/.test(apply) && /for d in \$OWNED; do\n\s*out=\$\(walk "\$LIB\/\$d" --map "\$WEB:\$WEB=\$OLD:\$OLD"\)/.test(rollback))
  check('...the shared directories get their owner and mode, directory and files, and rollback takes them back to pos:pos 0700 (a whole mode: setgid off), files 0600',
    /walk "\$LIB\/stp-paid" --map "\$OLD:\$OLD=\$WEB:\$PAID_GROUP" --map "\$WEB:\$WEB=\$WEB:\$PAID_GROUP" --top-mode 2770 --file-mode 0660/.test(apply) && /walk "\$LIB\/stp-tg-bot-stats" --map "\$OLD:\$OLD=\$OLD:\$WEB" --top-mode 2750 --file-mode 0640/.test(apply) &&
    /walk "\$LIB\/stp-paid" --map "\$WEB:\$PAID_GROUP=\$OLD:\$OLD" --map "\$OLD:\$PAID_GROUP=\$OLD:\$OLD" --map "\$WEB:\$WEB=\$OLD:\$OLD" --top-mode 0700 --file-mode 0600/.test(rollback) && /walk "\$LIB\/stp-tg-bot-stats" --map "\$OLD:\$WEB=\$OLD:\$OLD" --top-mode 0700 --file-mode 0600/.test(rollback))
  check('...the units go in only after the user and the directories', apply.indexOf('useradd') < apply.indexOf('install_units') && apply.indexOf('walk "$LIB/$d"') < apply.indexOf('install_units') && apply.indexOf('install_units') < apply.indexOf('daemon-reload'))
  check('...a reader run in flight is waited for before anything stops and again once its timer is stopped, never restarted, and one still running stops apply',
    /wait_readers \|\| die 3 "a reader's run is in flight[\s\S]*?trap on_exit EXIT\n\s*stop_all\n[\s\S]*?wait_readers \|\| die 3 "a reader's run began/.test(apply) && /\[ -z "\$late" \] \|\| \{ say "still running:\$late"; return 1; \}/.test(script) && /stp-health\.timer stp-impostors\.timer pos-backup\.timer"$/m.test(script) && !/(restart|try-restart)\b/.test(code.join('\n')))
  check('verify looks inside a reader\'s run in flight, in its own mount namespace', /nsenter -t "\$pid" -m -- \/bin\/sh -c 'echo RAN; ls -A \/run\/credentials\/stp-web\.service/.test(script) && /RAN\*\) fail "\$unit's run in flight \(\$pid\) sees stp-web's credentials/.test(script))
  check('...the site is stopped first, by socket and service, and started again on any exit', /trap on_exit EXIT\n\s*stop_all/.test(apply) && /on_exit \(\) \{\n\s*rc=\$\?\n(\s*#[^\n]*\n)*\s*set \+e\n\s*trap '' INT TERM HUP PIPE\n\s*start_all/.test(script) && /sysd stop stp-web\.socket stp-web\.service/.test(script))
  check('...every output is one that cannot stop the script (a terminal gone), and the start goes on past a unit that fails', /^say \(\) \{ printf '%s\\n' "\$\*" 2>\/dev\/null \|\| true; \}$/m.test(script) && /^fail \(\) \{ printf [^\n]*2>\/dev\/null \|\| true; bad=1; \}$/m.test(script) && /for u in \$WAS; do\n\s*sysd start "\$u" 2>\/dev\/null \|\| say/.test(script))
  check('...SIGPIPE ignored from the top, with INT, TERM and HUP', /^trap 'exit 129' HUP\n(#[^\n]*\n)*trap '' PIPE$/m.test(script))
  check('...and stop_all stops every timer it lists, the readers\' too', /for u in \$STOP; do\n\s*case "\$u" in \*\.timer\) sysd stop "\$u"/.test(script))
  check('apply refuses a release older than this change', /grep -qx "User=stp-web"/.test(script) && /export function openPlain/.test(script) && /SUMMARY_MODE/.test(script))
  check('apply verifies: user, process, health, owners, what it must and must not read, and the journal', ['systemctl show -p User --value stp-web.service', 'ps -o user= -p', '$HEALTH', 'can "$WEB" -r', 'can "$OLD" -r', 'journalctl'].every((s) => script.includes(s)))
}

console.log('the docs')
{
  const runbook = read('deployment', 'WEB-USER.md')
  check('WEB-USER.md runs apply as a unit of its own, where a dropped SSH session cannot cut it short', /sudo systemd-run --unit=web-user-apply --wait --collect -p Type=exec sh \/opt\/stp\/current\/deployment\/web-user\.sh apply/.test(runbook) && /under `systemd-run` as above, or in `tmux`/.test(runbook))
  check('WEB-USER.md gives the four modes and warns against copying the units by hand', ['web-user.sh plan', 'web-user.sh apply', 'web-user.sh verify', 'web-user.sh rollback'].every((m) => runbook.includes(m)) && /Never copy the six unit files/.test(runbook))
  const md = fs.readdirSync(DEP).filter((f) => f.endsWith('.md')).map((f) => [f, fs.readFileSync(path.join(DEP, f), 'utf8')])
  // No runbook installs one of the six units by hand: it is apply's alone (pre-merge review of #702).
  const SIX = shVar('UNITS')
  const byHand = md.flatMap(([f, t]) => t.split('\n').filter((l) => /\b(cp|install|ln|rsync|mv)\b/.test(l) && /\/etc\/systemd\/system/.test(l) && (SIX.some((u) => l.includes('systemd/' + u)) || (/systemd\/(stp-|pos-)?\*\.service/.test(l) && !(/\bcase\b/.test(l) && SIX.every((u) => l.includes(u)))))).map((l) => `${f}: ${l.trim().slice(0, 90)}`))
  check('no runbook copies one of the six units by hand, or all of them by a wildcard', byHand.length === 0, byHand.join(' | '))
  const cut = fs.readFileSync(path.join(DEP, 'CUTOVER.md'), 'utf8')
  const step4 = cut.slice(cut.indexOf('## 4. Install the units'), cut.indexOf('## 5.'))
  const viaScript = ['ALERTS.md', 'BACKUP.md', 'STATS.md'].filter((f) => !fs.readFileSync(path.join(DEP, f), 'utf8').includes('deployment/web-user.sh apply')).concat(/^sh deployment\/web-user\.sh apply$/m.test(step4) ? [] : ['CUTOVER.md step 4'])
  check('...the runbooks that installed them call web-user.sh apply instead', viaScript.length === 0, viaScript.join())
  // A recursive chown or chmod acts on every name, a second name of a file included, and through a link swapped in
  // while it runs (review of #702): no runbook gives one as a command. The restore of BACKUP.md uses the walker.
  const recursive = md.flatMap(([f, t]) => t.split('\n').filter((l) => /\b(chown|chmod|chgrp)\s+(-[a-zA-Z]*R[a-zA-Z]*|--recursive)\s+[^\s`]/.test(l)).map((l) => `${f}: ${l.trim().slice(0, 90)}`))
  check('no runbook runs chown -R, chmod -R or chgrp -R', recursive.length === 0, recursive.join(' | '))
  const backup = md.find(([f]) => f === 'BACKUP.md')[1]
  check('...BACKUP.md gives the restored trees their owners with the walker', ['/var/lib/stp-agent-test --map \'*=stp-web:stp-web\' --top-mode 0700', '/var/lib/stp-x402 --map \'*=stp-web:stp-web\' --top-mode 0700', '/var/lib/stp-impostor-buyers --map \'*=pos:pos\' --top-mode 0755 --dir-mode 0700 --file-mode 0600'].every((l) => backup.includes('sudo python3 -I $W ' + l)) && backup.includes('W=/opt/stp/current/deployment/web-user-walk.py'))
  const asPos = md.filter(([, t]) => /sudo -u pos[^\n`']*(partner-key|x402-ref)\.mjs/.test(t)).map(([f]) => f)
  check('no runbook runs the tools of stp-web\'s directories as pos', asPos.length === 0, asPos.join())
  const unit = web.split('\n').filter((l) => /^#/.test(l)).join('\n')
  check('the unit\'s own comments no longer give its directories to pos', !/-o pos -g pos|sudo -u pos|readable by pos/.test(unit))
  const pk = read('scripts', 'stocks', 'partner-key.mjs').split('\n').filter((l) => l.startsWith('//')).join('\n')
  check('...nor does the partner key tool\'s usage', !/sudo -u pos/.test(pk) && /sudo -u stp-web node scripts\/stocks\/partner-key\.mjs issue/.test(pk))
}

console.log('the script run: plan, apply, apply again, a run cut short, rollback (Linux, fakeroot)')
// The script itself, run end to end on a throwaway tree the way the host runs it, systemd left out
// (STP_WEB_USER_NO_SYSTEMD=1). It changes owners, so it needs root: fakeroot gives it a pretend one, and accounts every
// system has stand in for the three (daemon for stp-web, bin for pos, sys for stp-paid). A wrong --from pair, owner or
// mode goes red here (pre-merge review of #702).
const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).status === 0
const accounts = () => ['daemon', 'bin', 'sys'].every((a) => spawnSync('id', ['-nG', a], { encoding: 'utf8' }).stdout.trim() === a)
if (process.platform !== 'linux') {
  console.log('  skip not Linux: the script runs on the host, and CI runs this suite')
} else if (!has('fakeroot') || !accounts()) {
  check('fakeroot and the stand-in accounts (daemon, bin, sys, each in its own group only) are there, as on the CI host', false, `fakeroot ${has('fakeroot')}, accounts ${accounts()}`)
} else {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'web-user-'))
  try {
    const LIB = path.join(tmp, 'lib'), UNITS = path.join(tmp, 'units'), TMPF = path.join(tmp, 'tmpfiles'), STATE = path.join(tmp, 'fakeroot.state')
    fs.mkdirSync(UNITS); fs.mkdirSync(TMPF); fs.writeFileSync(STATE, '')
    // The host before: five of the six units, stp-web's as the old user; pos-backup's not installed yet.
    for (const u of ['stp-web', 'stp-paid-alert', 'stp-tg-bot', 'stp-health', 'stp-impostors']) fs.writeFileSync(path.join(UNITS, u + '.service'), '[Service]\nUser=bin\n')
    const env = { ...process.env, STP_RELEASE: ROOT, STP_LIB: LIB, STP_SYSTEMD_DIR: UNITS, STP_TMPFILES_DIR: TMPF, STP_WEB_USER_BACKUP: path.join(tmp, 'backup'), STP_WEB_USER_NO_SYSTEMD: '1', STP_WEB_USER_SYSTEMCTL_LOG: path.join(tmp, 'systemctl.log'), STP_WEB_USER_WEB: 'daemon', STP_WEB_USER_OLD: 'bin', STP_WEB_USER_PAID: 'sys' }
    const fr = (cmd, extra = {}) => { const r = spawnSync('fakeroot', ['-i', STATE, '-s', STATE, '--', 'sh', '-c', cmd], { env: { ...env, ...extra }, encoding: 'utf8' }); return { code: r.status, out: (r.stdout || '') + (r.stderr || '') } }
    const run = (args, extra) => fr(`sh '${SCRIPT}' ${args}`, extra)
    fr(`set -e; cd '${tmp}'; for d in stp-analytics stp-analytics/limits stp-agent-test stp-x402 stp-partner-keys stp-key30-keys stp-paid stp-tg-bot-stats pos/base stp-alerts; do mkdir -p lib/$d; echo '{}' > lib/$d/f.json; chmod 600 lib/$d/f.json; done; chmod 700 lib/stp-paid lib/stp-tg-bot-stats lib/stp-x402; chown -R bin:bin lib/*`)
    const snap = () => fr(`cd '${LIB}' && find . -printf '%u:%g %m %y %p\\n' | LC_ALL=C sort`).out
    const before = snap()
    check('the tree is there, owned by the stand-in for pos', /^bin:bin 600 f \.\/stp-x402\/f\.json$/m.test(before), before.slice(0, 200))
    const plan = run('plan')
    check('plan exits 0 and changes nothing', plan.code === 0 && snap() === before && !fs.existsSync(path.join(tmp, 'backup')), plan.out.slice(-300))
    check('...names each directory it would give, the absent ones as absent, and the shared ones as they will be', /\/lib\/stp-analytics {2}now bin:bin/.test(plan.out) && /\/lib\/stp-b20 {2}absent/.test(plan.out) && /stp-paid {10}-> daemon:sys 2770, files 0660/.test(plan.out) && /pos-backup\.service {2}not installed: a first install/.test(plan.out))
    const nr = spawnSync('sh', [SCRIPT, 'plan'], { env, encoding: 'utf8' })
    check('plan as a user that is not root says it cannot count, instead of a wrong count', nr.status === 0 && /not root: the directories are 0700/.test(nr.stdout) && /entries of bin:bin/.test(nr.stdout) && / \? entries/.test(nr.stdout), nr.stdout.slice(0, 300))
    // A link or a second name in a directory apply changes: refused, nothing changed, each named.
    fr(`cd '${LIB}' && ln pos/base/f.json stp-tg-bot-stats/salt && ln -s ../pos/base/f.json stp-analytics/peek`)
    const withLinks = snap()
    const planL = run('plan')
    check('plan names a hard link and a symbolic link in the directories apply changes', /REFUSED by apply/.test(planL.out) && /stp-tg-bot-stats\/salt/.test(planL.out) && /stp-analytics\/peek/.test(planL.out), planL.out.slice(-400))
    const refusedL = run('apply')
    check('apply refuses them before anything changes (exit 3), naming each; the file linked to is still pos\'s', refusedL.code === 3 && /a file with a second name/.test(refusedL.out) && /stp-tg-bot-stats\/salt/.test(refusedL.out) && /stp-analytics\/peek/.test(refusedL.out) && snap() === withLinks && !fs.existsSync(path.join(tmp, 'backup', 'before')), refusedL.out.slice(-400))
    fs.unlinkSync(path.join(LIB, 'stp-tg-bot-stats', 'salt')); fs.unlinkSync(path.join(LIB, 'stp-analytics', 'peek'))
    // A copy of the units cut short by a kill: never taken for whole.
    fs.mkdirSync(path.join(tmp, 'backup', 'before.tmp'), { recursive: true })
    fs.writeFileSync(path.join(tmp, 'backup', 'before.tmp', 'stp-health.service.absent'), '')
    const LOG = path.join(tmp, 'systemctl.log')
    fs.writeFileSync(LOG, '')
    const a1 = run('apply')
    const after = snap()
    // What it stops and starts (systemd left out: the calls are written to a log, every unit counted as running).
    const calls = fs.readFileSync(LOG, 'utf8').split('\n')
    const at = (c) => calls.indexOf('systemctl ' + c)
    const TIMERS = ['stp-paid-alert.timer', 'stp-health.timer', 'stp-impostors.timer', 'pos-backup.timer']
    check('apply stops every timer of the list, the readers\' included, before the site, and the site before any change', TIMERS.every((t) => at('stop ' + t) >= 0 && at('stop ' + t) < at('stop stp-web.socket stp-web.service')) && at('stop stp-tg-bot.service') > 0 && at('stop stp-web.socket stp-web.service') < at('daemon-reload'), calls.join(' | '))
    check('...and starts each of them again, one by one, after the units are installed', [...TIMERS, 'stp-web.socket', 'stp-web.service', 'stp-tg-bot.service'].every((u) => at('start ' + u) > at('daemon-reload')), calls.join(' | '))
    check('...a copy of before cut short is made anew, not kept', fs.existsSync(path.join(tmp, 'backup', 'before', 'stp-health.service')) && !fs.existsSync(path.join(tmp, 'backup', 'before', 'stp-health.service.absent')) && !fs.existsSync(path.join(tmp, 'backup', 'before.tmp')))
    check('apply succeeds and verifies', a1.code === 0 && /done: stp-web runs as daemon/.test(a1.out), a1.out.slice(-400))
    const LISTED = ['stp-analytics', 'stp-analytics/limits', 'stp-agent-test', 'stp-x402', 'stp-partner-keys', 'stp-key30-keys']
    const listedOk = (d) => new RegExp(`^daemon:daemon \\d+ d \\./${d}$`, 'm').test(after) && new RegExp(`^daemon:daemon 600 f \\./${d}/f\\.json$`, 'm').test(after)
    // On a miss: the lines of the listed directories as they are, and what apply said of the walk (a host run shows
    // only this line).
    const missed = LISTED.filter((d) => !listedOk(d))
    check('...every listed directory and its files are the new user\'s, modes kept', missed.length === 0, `missed ${missed.join(' ')} | now: ${after.split('\n').filter((l) => missed.some((d) => l.endsWith(' ./' + d) || l.endsWith(' ./' + d + '/f.json'))).join(' ; ')} | apply said: ${a1.out.split('\n').filter((l) => /LEFT|STRAY|walk|REFUSED|FAIL|Traceback|Error/.test(l)).slice(0, 12).join(' ; ') || a1.out.slice(-600).replace(/\n/g, ' ; ')}`)
    check('...the outbox directory is stp-web:stp-paid 2770, its file 0660', /^daemon:sys 2770 d \.\/stp-paid$/m.test(after) && /^daemon:sys 660 f \.\/stp-paid\/f\.json$/m.test(after))
    check('...the summary directory is pos:stp-web 2750, its file 0640', /^bin:daemon 2750 d \.\/stp-tg-bot-stats$/m.test(after) && /^bin:daemon 640 f \.\/stp-tg-bot-stats\/f\.json$/m.test(after))
    check('...what it only reads is untouched', ['pos/base/f.json', 'stp-alerts/f.json'].every((f) => new RegExp(`^bin:bin 600 f \\./${f.replace(/\//g, '\\/')}$`, 'm').test(after)))
    check('...the six units and the tmpfiles line are installed, the old ones kept, the absent one marked', fs.readFileSync(path.join(UNITS, 'stp-web.service'), 'utf8') === read('deployment', 'systemd', 'stp-web.service') && fs.existsSync(path.join(UNITS, 'pos-backup.service')) && fs.existsSync(path.join(TMPF, 'stp-web-user.conf')) && fs.readFileSync(path.join(tmp, 'backup', 'before', 'stp-web.service'), 'utf8') === '[Service]\nUser=bin\n' && fs.existsSync(path.join(tmp, 'backup', 'before', 'pos-backup.service.absent')))
    const a2 = run('apply')
    check('a second apply changes nothing and keeps the copies of before', a2.code === 0 && snap() === after && fs.readFileSync(path.join(tmp, 'backup', 'before', 'stp-web.service'), 'utf8') === '[Service]\nUser=bin\n', a2.out.slice(-200))
    // A second name made after apply (a pos process, meanwhile): verify fails, rollback leaves it as it is and says so.
    fr(`cd '${LIB}' && ln pos/base/f.json stp-paid/salt`)
    const v = run('verify')
    check('verify fails on a hard link made after apply, naming it', v.code === 1 && /stp-paid\/salt/.test(v.out), v.out.slice(-300))
    fs.unlinkSync(path.join(LIB, 'stp-paid', 'salt'))
    // A run cut short half way: the tmpfiles directory is a file, so step 5 fails after the owners changed.
    fs.rmSync(TMPF, { recursive: true }); fs.writeFileSync(TMPF, '')
    const cut = run('apply')
    check('a run cut short fails and says it is not finished, with the way out', cut.code !== 0 && /NOT FINISHED \(apply stopped part way/.test(cut.out) && /it resumes/.test(cut.out) && /rollback/.test(cut.out), cut.out.slice(-300))
    // The same cut, with the terminal gone (an SSH session dropped): every write fails, and the trap still starts all.
    fs.writeFileSync(LOG, '')
    const dead = fr(`sh '${SCRIPT}' apply >/dev/full 2>/dev/full; echo "rc=$?" > '${path.join(tmp, 'dead.rc')}'`)
    const deadCalls = fs.readFileSync(LOG, 'utf8')
    check('with every write failing, a run cut short still starts again everything it stopped', /rc=[1-9]/.test(fs.readFileSync(path.join(tmp, 'dead.rc'), 'utf8')) && ['stp-web.service', 'stp-web.socket', 'stp-health.timer', 'stp-tg-bot.service'].every((u) => deadCalls.includes('systemctl start ' + u)), deadCalls.replace(/\n/g, ' | ') + dead.out)
    // The same cut, with the reader of its output gone (apply | tee, tee killed): SIGPIPE ignored, the trap still runs.
    fs.writeFileSync(LOG, '')
    const piped = fr(`{ sleep 0.3; sh '${SCRIPT}' apply 2>&1; echo "rc=$?" > '${path.join(tmp, 'pipe.rc')}'; } | true`)
    const pipeCalls = fs.readFileSync(LOG, 'utf8')
    check('with the reader of its output gone, a run cut short still starts again everything it stopped', /rc=[1-9]/.test(fs.readFileSync(path.join(tmp, 'pipe.rc'), 'utf8')) && ['stp-web.service', 'stp-web.socket', 'stp-health.timer', 'stp-tg-bot.service'].every((u) => pipeCalls.includes('systemctl start ' + u)), pipeCalls.replace(/\n/g, ' | ') + piped.out)
    fs.rmSync(TMPF); fs.mkdirSync(TMPF)
    const resumed = run('apply')
    check('...and apply run again finishes it', resumed.code === 0 && snap() === after && fs.existsSync(path.join(TMPF, 'stp-web-user.conf')), resumed.out.slice(-300))
    // A change made after apply is not undone without --force.
    fs.appendFileSync(path.join(UNITS, 'stp-health.service'), '# a later change\n')
    const refused = run('rollback')
    check('rollback shows a unit changed after apply and refuses without --force, changing nothing', refused.code === 3 && /stp-health\.service changed after apply/.test(refused.out) && /\+# a later change/.test(refused.out) && snap() === after, refused.out.slice(-300))
    const rb = run('rollback --force')
    check('rollback --force puts every owner, group and mode back exactly', rb.code === 0 && snap() === before, rb.out.slice(-300) + '\n' + snap())
    check('...the units of before back, the one the host did not have removed, the tmpfiles line removed', fs.readFileSync(path.join(UNITS, 'stp-web.service'), 'utf8') === '[Service]\nUser=bin\n' && !fs.existsSync(path.join(UNITS, 'pos-backup.service')) && !fs.existsSync(path.join(TMPF, 'stp-web-user.conf')))
    check('...and the data is all there', ['stp-x402/f.json', 'stp-paid/f.json', 'stp-tg-bot-stats/f.json', 'stp-partner-keys/f.json'].every((f) => fs.readFileSync(path.join(LIB, f), 'utf8') === '{}\n'))
    // A later release for the old user, after a rollback: the next apply keeps those units, not the stale copy, and a
    // rollback after it puts them back (the stale copy moved aside, never deleted).
    fs.appendFileSync(path.join(UNITS, 'stp-health.service'), '# newer, for the old user\n')
    const again = run('apply')
    const asides = fs.readdirSync(path.join(tmp, 'backup')).filter((n) => /^before\.\d{8}T\d{6}Z\.\d+$/.test(n))
    check('apply after a rollback moves the stale copy of before aside and keeps the host\'s units as they are now', again.code === 0 && /moved the copy of an earlier apply aside/.test(again.out) && asides.length === 1 && fs.readFileSync(path.join(tmp, 'backup', 'before', 'stp-health.service'), 'utf8').includes('# newer') && !fs.readFileSync(path.join(tmp, 'backup', asides[0], 'stp-health.service'), 'utf8').includes('# newer'), again.out.slice(-300))
    const back = run('rollback')
    check('...and a rollback after it puts back the newer units, not the stale ones', back.code === 0 && fs.readFileSync(path.join(UNITS, 'stp-health.service'), 'utf8').includes('# newer') && snap() === before, back.out.slice(-300))
    // A kept stp-web.service that is not the old user's is not the host before: refused at rollback.
    fs.writeFileSync(path.join(tmp, 'backup', 'before', 'stp-web.service'), '[Service]\nUser=daemon\n')
    const wrong = run('rollback')
    check('rollback refuses a kept stp-web.service that does not run as the old user', wrong.code === 3 && /does not run as bin/.test(wrong.out), wrong.out.slice(-200))
    const nonroot = spawnSync('sh', [SCRIPT, 'apply'], { env, encoding: 'utf8' })
    check('apply refuses a user that is not root, before any change', nonroot.status === 2 && /REFUSED: run as root/.test(nonroot.stderr))
    check('an unknown mode is refused', spawnSync('sh', [SCRIPT, 'nothing'], { env, encoding: 'utf8' }).status === 2)
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
