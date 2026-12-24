// scripts/deploy.test.mjs: scripts/deploy.sh on a fake host (outside audit, 08.12). The release is built only from the
// archive ship.sh hashed, checked before it is unpacked; a failed restart, or one after which the unit runs the same
// process, is rolled back and never reported as deployed, even while the old process still answers /healthz.
// systemctl, curl, npm and flock are stubs on PATH; the archive is a real tar. Skipped where there is no POSIX sh, tar
// and sha256sum (it runs on the host's gate and in CI).
//
// Run: node scripts/deploy.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}

const DEPLOY = fs.readFileSync(path.join(HERE, 'deploy.sh'), 'utf8')
const SHIP = fs.readFileSync(path.join(HERE, 'ship.sh'), 'utf8')
const RELEASING = fs.readFileSync(path.join(HERE, '..', 'deployment', 'RELEASING.md'), 'utf8')

console.log('ship.sh proves the tree: hashed here, checked there before it is unpacked')
{
  const hashAt = SHIP.indexOf('sha256sum "$TAR"'), upAt = SHIP.indexOf('cat > $IN.tar'), checkAt = SHIP.indexOf('sha256sum -c --status'), untarAt = SHIP.indexOf('tar -x -C $IN -f $IN.tar')
  check('the archive is hashed where the repository is, before it is uploaded', hashAt > 0 && upAt > hashAt, `${hashAt} ${upAt}`)
  check('the archive is uploaded as a file, not streamed into tar', upAt > 0 && !/git archive "\$FULL" \| ssh/.test(SHIP))
  // On the line that unpacks: the unit-drift step (scripts/units-drift.sh, 23.12) checks the hash on a line of its own too.
  const untarLine = SHIP.split('\n').find((l) => l.includes('tar -x -C $IN -f $IN.tar')) || ''
  check('on the host the hash is checked before a byte is unpacked', checkAt > upAt && untarAt > checkAt && /sha256sum -c --status - \|\| \{ echo 'REFUSED: the archive on the host does not hash to the one sent'; exit 3; \}; mkdir -p \$IN && tar -x -C \$IN -f \$IN\.tar/.test(untarLine), `${checkAt} ${untarAt}`)
  check('deploy.sh is handed the hash', /deploy\.sh \$FULL \$IN \$RUNNING \$HASH/.test(SHIP))
  // Pre-merge audit, 08.12: the script that checks the tree does not come from the directory it checks.
  check('deploy.sh is sent from this repository into a private directory and run from there, never from incoming', /git show "\$FULL:scripts\/deploy\.sh" \| ssh/.test(SHIP) && /D=\\\$\(mktemp -d\)/.test(SHIP) && /sh \\\$D\/deploy\.sh \$FULL/.test(SHIP) && !/sh \$IN\/scripts\/deploy\.sh/.test(SHIP))
  // Pre-merge audit, 08.12: a commit with no deploy.sh, or an empty one arriving, is a failed ship, never a silent success.
  check('a commit without deploy.sh is refused before the upload, and an empty one is refused on the host', SHIP.indexOf('git cat-file -e "$FULL:scripts/deploy.sh" 2>/dev/null || { echo "REFUSED: $SHORT has no scripts/deploy.sh"') > 0 && SHIP.indexOf('git cat-file -e "$FULL:scripts/deploy.sh" 2>/dev/null || { echo "REFUSED: $SHORT has no scripts/deploy.sh"') < SHIP.indexOf('cat > $IN.tar') && /cat > \\\$D\/deploy\.sh; \[ -s \\\$D\/deploy\.sh \] \|\| \{ echo 'REFUSED: no deploy\.sh arrived/.test(SHIP))
  check('...its stdin is not the rest of anything, and the archive and tree are removed after a deploy that went through', /\$HASH \$GATE <\/dev\/null"/.test(SHIP) && /\nssh "\$HOST" "rm -rf \$IN \$IN\.tar"\n/.test(SHIP))
}

console.log('deploy.sh, statically')
{
  check('the gate runs npm test with POS_BROWSER_TEST=off: no browser suite on the host, even one that has Chrome (17.12)', /\( cd "\$REL\.tmp" && POS_BROWSER_TEST=off npm test \)/.test(DEPLOY) && DEPLOY.split('\n').filter((l) => !/^\s*(#|echo )/.test(l) && /npm test/.test(l)).every((l) => /POS_BROWSER_TEST=off npm test/.test(l)))
  check('...and says why, and that a host with a browser must not change it', /a host that has a\n#\s+browser must not change the gate/.test(DEPLOY))
  check('a release is unpacked from the checked archive, never copied from the incoming directory', !/cp -a "\$SRC"/.test(DEPLOY) && DEPLOY.indexOf('sha256sum -c --status - || { rm -rf "$PRIV"') > 0 && DEPLOY.indexOf('sha256sum -c --status - || { rm -rf "$PRIV"') < DEPLOY.indexOf('tar -x -C "$REL.tmp" -f "$PRIV/archive.tar"'))
  check('...and the private copy is removed however the script ends', DEPLOY.indexOf(`trap '[ -z "$PRIV" ] || rm -rf "$PRIV"; unmark' EXIT`) > 0 && DEPLOY.indexOf(`trap '[ -z "$PRIV" ] || rm -rf "$PRIV"; unmark' EXIT`) < DEPLOY.indexOf('PRIV=$(mktemp -d'))
  check('...from one private copy, the same bytes checked and unpacked', /PRIV=\$\(mktemp -d "\$BASE\/\.archive\.XXXXXX"\)\n  cp "\$TAR" "\$PRIV\/archive\.tar"\n/.test(DEPLOY) && /sha256sum -c --status - \|\| \{ rm -rf "\$PRIV"/.test(DEPLOY) && !/tar -x -C "\$REL\.tmp" -f "\$TAR"/.test(DEPLOY))
  check('a failed restart, or one that leaves the same process, falls to the rollback', /RESTART FAILED: \$WEB_UNIT did not restart"; RESTARTED=0/.test(DEPLOY) && /\[ "\$PID_AFTER" = "\$PID_BEFORE" \]/.test(DEPLOY) && /if \[ "\$RESTARTED" != 1 \] \|\| ! wait_healthy; then/.test(DEPLOY))
}

console.log('gate first, push second (outside audit of the coordinator, 22.12)')
{
  const at = (t) => SHIP.indexOf(t)
  check('ship.sh: a commit not on origin/main is refused, unless --gate-only, which says so and never switches', /else\n  git merge-base --is-ancestor "\$FULL" origin\/main 2>\/dev\/null \|\| \{ echo "REFUSED: \$SHORT is not on origin\/main"; exit 2; \}\nfi/.test(SHIP) && /if \[ "\$MODE" = --gate-only \]; then\n  git merge-base --is-ancestor "\$FULL" origin\/main 2>\/dev\/null \|\| echo "gate only: \$SHORT is not on origin\/main; it is gated, never switched"/.test(SHIP))
  check('...an unknown option is refused (a typo must not deploy)', /case "\$MODE" in ''\|--rollback\|--gate-only\) ;; \*\) echo "REFUSED: unknown option \$MODE"; exit 2 ;; esac/.test(SHIP) && /case "\$\{5:-\}" in --gate-only\) GATE_ONLY=1 ;; ''\) GATE_ONLY=0 ;; \*\) echo "REFUSED: unknown option \$\{5\}"; exit 3 ;; esac/.test(DEPLOY))
  check('...a gate runs only a deploy.sh that knows --gate-only (an older one would deploy), from its own incoming name', /grep -q -- '--gate-only\) GATE_ONLY=1' \|\| \{ echo "REFUSED: the deploy\.sh of \$SHORT has no --gate-only; it would deploy"; exit 2; \}/.test(SHIP) && /IN=\/opt\/stp\/incoming\/\$SHORT\.gate; GATE=--gate-only;/.test(SHIP) && at('IN=/opt/stp/incoming/$SHORT.gate') < at('cat > $IN.tar'))
  // deploy.sh: the gate-only branch ends (exit 0 / 1 / 3) before the running release is even compared, and nothing in it
  // names current, releases, a marker or systemctl.
  const g0 = DEPLOY.indexOf('if [ "$GATE_ONLY" = 1 ]; then'), g1 = DEPLOY.indexOf('\nfi\n', g0), branch = DEPLOY.slice(g0, g1)
  check('deploy.sh --gate-only: under the deploy\'s lock, and it ends before anything a deploy changes', DEPLOY.indexOf('flock -n 9') > 0 && g0 > DEPLOY.indexOf('flock -n 9') && g0 < DEPLOY.indexOf('mark deploying') && g0 < DEPLOY.indexOf('[ "$(running_sha)" = "$EXPECT" ]') && /\n  echo "gate OK \$FULL"\n  exit 0$/.test(branch) && !/current|releases|\bmark\b|systemctl|long-running|REL\b/.test(branch.replace(/^\s*#.*$/gm, '')), branch.slice(0, 80))
  check('...keeps its tree outside releases/, marked with the full sha only after the gate, and removes its incoming', /mv "\$G\/tree" "\$GATED\/\$FULL"/.test(branch) && branch.indexOf('> "$G/tree/.release-sha"') > branch.indexOf('npm test )') && /trap 'rm -rf "\$G" "\$SRC" "\$TAR"' EXIT/.test(branch) && /^GATED="\$BASE\/gated"$/m.test(DEPLOY))
  check('...a deploy takes a gated tree only of the same full sha and the same archive hash, and empties gated/ either way', /\[ "\$\(cat "\$GT\/\.release-sha"\)" = "\$FULL" \] && \[ "\$\(cat "\$GT\/\.release-archive-sha256" 2>\/dev\/null\)" = "\$ARCHIVE_SHA" \]/.test(DEPLOY) && /\nrm -rf "\$GATED"\nif \[ ! -f "\$REL\/\.release-sha" \]; then/.test(DEPLOY))
  // Host, 23.12: a 0700 build directory kept the gate's web-user.test, re-run as nobody, out of its own tree.
  check('...the gate\'s build directory and gated/ are 0755, so a test re-run as nobody can enter them', /G=\$\(mktemp -d "\$GATED\/\.build\.XXXXXX"\)\n  trap 'rm -rf "\$G" "\$SRC" "\$TAR"' EXIT\n(  #.*\n)*  chmod 0755 "\$GATED" "\$G"\n  cp "\$TAR"/.test(branch))
  check('...a failed gate names its failing suites, each from its own log', /gate_failed \(\) \{ grep '\^FAIL ' "\$1" \| head -40/.test(DEPLOY) && /\{ gate_failed "\$BASE\/gate-only-\$SHORT\.log"; echo "GATE FAILED/.test(branch) && /\{ gate_failed "\$BASE\/gate-\$SHORT\.log"; echo "GATE FAILED: nothing switched"/.test(DEPLOY))
  // Review of #728: a gate's log never overwrites a deploy's gate-<sha7>.log.
  check('...a gate writes gate-only-<sha7>.log, never the deploy\'s gate-<sha7>.log', !/gate-\$SHORT\.log/.test(branch) && /> "\$BASE\/gate-only-\$SHORT\.log" 2>&1/.test(branch))
  // Review of #728: a gate older than 24 h is not taken; the time is stamped only once the gate passed.
  check('...a gated tree is taken only if its gate passed under 24 h ago', /age=\$\(\( \$\(date \+%s\) - t \)\); \[ "\$age" -ge 0 \] && \[ "\$age" -lt 86400 \]/.test(DEPLOY) && /\n  if gate_fresh "\$GT"; then\n    echo "taking the gated tree/.test(DEPLOY) && branch.indexOf('date +%s > "$G/tree/.gated-at"') > branch.indexOf('npm test )'))
  // Review of #728: a deploy refused after the lock empties gated/ too, not only one that gets to the build.
  check('...a deploy refused after the lock empties gated/ as well', /\[ "\$\(running_sha\)" = "\$EXPECT" \] \|\| \{ rm -rf "\$GATED"; echo "REFUSED: running is/.test(DEPLOY) && /  rm -rf "\$GATED"; echo "REFUSED: \$REL was built from/.test(DEPLOY))
  // Review of #728: a stray argument is refused, not ignored.
  check('...a stray argument is refused: at most 5 for deploy.sh, 2 for ship.sh', /\n\[ \$# -le 5 \] \|\| \{ echo "REFUSED: \$# arguments, at most 5"; exit 3; \}\nFULL=/.test(DEPLOY) && /\n\[ \$# -le 2 \] \|\| \{ echo "REFUSED: \$# arguments, at most 2"; exit 2; \}\n/.test(SHIP) && SHIP.indexOf('[ $# -le 2 ]') < SHIP.indexOf('FULL=$(git rev-parse'))
  // Review of #728: a gate runs the commit's own code as root on production, so only an audited commit is gated. Said
  // where it is run (ship.sh, its output too), where it runs (deploy.sh) and in the release steps.
  check('...a gate is said to run the commit\'s own code as root on production: in ship.sh, its output, deploy.sh and RELEASING.md', /A GATE RUNS THE TARGET COMMIT'S OWN CODE AS ROOT ON PRODUCTION/.test(SHIP) && /\n  echo "gate only: the deploy\.sh, npm ci and npm test of \$SHORT run as root on the host; gate only an audited commit"\n/.test(SHIP) && /A GATE RUNS THE COMMIT'S OWN CODE AS ROOT ON PRODUCTION/.test(DEPLOY) && /A gate runs the commit's own deploy\.sh, `npm ci` scripts and `npm test` as root\s+on the production host/.test(RELEASING))
}

// The host canary's markers (owner, 17.12: a deploy must not page the owner): read by scripts/stocks/host-canary.mjs.
{
  const lines = DEPLOY.split('\n'), at = (re) => lines.findIndex((l) => re.test(l))
  check('the markers are written whole: a temporary file, then a rename', /mark \(\) \{ \{ printf '%s %s\\n' "\$\(date \+%s\)" "\$\{SHORT:-none\}" > "\$BASE\/\.\$1\.tmp" && chmod 0644 "\$BASE\/\.\$1\.tmp" && mv -f "\$BASE\/\.\$1\.tmp" "\$BASE\/\.\$1"; \}/.test(DEPLOY))
  check('...and one that cannot be written is said, never a failed deploy', /2>\/dev\/null \|\| echo "note: the \$1 marker could not be written"; \}/.test(DEPLOY))
  check('"deploying" is set once the deploy starts changing things, after every refusal of the arguments, and goes however it ends', at(/^mark deploying$/) > at(/move it away by hand and re-run"; exit 3/) && at(/^trap 'unmark' EXIT$/) === at(/^mark deploying$/) + 1 && /trap '\[ -z "\$PRIV" \] \|\| rm -rf "\$PRIV"; unmark' EXIT/.test(DEPLOY) && /unmark \(\) \{ rm -f "\$BASE\/\.deploying"/.test(DEPLOY))
  check('"last-switch" is written each time current moves: the switch, and the rollback', lines.filter((l) => /^\s*mark last-switch$/.test(l)).length === 2 && /^mark last-switch$/.test(lines[at(/^ln -sfn "\$REL" "\$BASE\/current\.new"/) + 1]) && /^\s+mark last-switch$/.test(lines[at(/ln -sfn "\$PREV" "\$BASE\/current\.new"/) + 1]))
}

const have = (cmd, args) => { try { return spawnSync(cmd, args, { encoding: 'utf8' }).status === 0 } catch (_) { return false } }
if (process.platform === 'win32' || !have('sh', ['-c', 'true']) || !have('tar', ['--version']) || !have('sha256sum', ['--version'])) {
  console.log('  SKIP the fake-host runs: they need a POSIX sh, tar, sha256sum and symlinks (Linux: the host gate and CI)')
} else {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-deploy-'))
  const bin = path.join(tmp, 'bin'); fs.mkdirSync(bin)
  const stub = (name, body) => { fs.writeFileSync(path.join(bin, name), '#!/bin/sh\n' + body + '\n'); fs.chmodSync(path.join(bin, name), 0o755) }
  // systemctl: `restart` exits $RESTART_RC; MainPID moves on a restart unless $PID_STAYS; `cat` says the unit exists.
  stub('systemctl', `S="$STUB_STATE"
case "$1" in
  cat) exit 0 ;;
  is-active) echo active; exit 0 ;;
  show) cat "$S/pid" 2>/dev/null || echo 100; exit 0 ;;
  restart) [ "\${RESTART_RC:-0}" = 0 ] || exit "$RESTART_RC"; [ -n "\${PID_STAYS:-}" ] || echo $(( $(cat "$S/pid" 2>/dev/null || echo 100) + 1 )) > "$S/pid"; echo restart >> "$S/log"; exit 0 ;;
esac
exit 0`)
  stub('curl', '[ "${HEALTHY:-1}" = 1 ]')
  stub('flock', 'exit "${FLOCK_RC:-0}"')
  stub('npm', '[ -z "${STUB_STATE:-}" ] || echo "npm $1" >> "$STUB_STATE/log"; [ "$1" != test ] || [ -z "${STUB_STATE:-}" ] || echo test-dirs $(stat -c %a .. ../..) >> "$STUB_STATE/log"; if [ "$1" = test ] && [ "${NPM_TEST_RC:-0}" != 0 ]; then echo "FAIL apps/broken.test.mjs  0 passed, 1 failed"; exit "$NPM_TEST_RC"; fi; echo "1/1 suites passed"; exit 0')

  const SHA = 'a'.repeat(40)
  function host () {
    const base = path.join(tmp, 'host-' + crypto.randomBytes(4).toString('hex'))
    fs.mkdirSync(path.join(base, 'releases', 'old'), { recursive: true })
    fs.writeFileSync(path.join(base, 'releases', 'old', '.release-sha'), 'b'.repeat(40) + '\n')
    fs.symlinkSync(path.join(base, 'releases', 'old'), path.join(base, 'current'))
    fs.mkdirSync(path.join(base, 'state'))
    // The archive as ship.sh makes it: this deploy.sh, and a host-files.sh and a long-running.sh that do nothing. deploy.sh
    // runs the release's long-running.sh after the switch; without it a fake deploy ends "DID NOT RESTART", exit 5.
    const tree = path.join(base, 'tree'); fs.mkdirSync(path.join(tree, 'scripts'), { recursive: true })
    fs.copyFileSync(path.join(HERE, 'deploy.sh'), path.join(tree, 'scripts', 'deploy.sh'))
    fs.writeFileSync(path.join(tree, 'scripts', 'host-files.sh'), '#!/bin/sh\nexit 0\n')
    fs.writeFileSync(path.join(tree, 'scripts', 'long-running.sh'), '#!/bin/sh\nexit 0\n')
    fs.writeFileSync(path.join(tree, 'package.json'), '{"name":"x"}\n')
    const inc = path.join(base, 'incoming', SHA.slice(0, 7)); fs.mkdirSync(path.dirname(inc), { recursive: true })
    spawnSync('tar', ['-c', '-f', inc + '.tar', '-C', tree, '.'])
    fs.mkdirSync(inc); spawnSync('tar', ['-x', '-C', inc, '-f', inc + '.tar'])
    const hash = crypto.createHash('sha256').update(fs.readFileSync(inc + '.tar')).digest('hex')
    return { base, inc, hash }
  }
  const run = (h, { hash = h.hash, env = {}, extra = [], expect = 'b'.repeat(40) } = {}) => {
    const r = spawnSync('sh', [path.join(h.inc, 'scripts', 'deploy.sh'), SHA, h.inc, expect, hash, ...extra], { encoding: 'utf8',
      env: { ...process.env, PATH: bin + ':' + process.env.PATH, STP_BASE: h.base, STUB_STATE: path.join(h.base, 'state'), HEALTH_WAIT_S: '2', ...env } })
    return { status: r.status, out: r.stdout + r.stderr }
  }
  const current = (h) => fs.readFileSync(path.join(h.base, 'current', '.release-sha'), 'utf8').trim()

  console.log('the archive is the one sent')
  {
    const h = host(); const r = run(h)
    check('a release whose archive hashes to what ship.sh sent is built, switched and reported', r.status === 0 && /deployed OK/.test(r.out) && current(h) === SHA, r.out.slice(-400))
    check('...and it keeps the archive hash', fs.readFileSync(path.join(h.base, 'current', '.release-archive-sha256'), 'utf8').trim() === h.hash)
  }
  {
    const h = host(); fs.appendFileSync(h.inc + '.tar', 'tampered')
    const r = run(h)
    check('an archive that does not hash to what was sent builds nothing and switches nothing', r.status === 3 && /does not hash/.test(r.out) && current(h) === 'b'.repeat(40) && !fs.existsSync(path.join(h.base, 'releases', SHA.slice(0, 7))), r.out.slice(-300))
  }
  {
    const h = host()
    fs.writeFileSync(path.join(h.inc, 'scripts', 'host-files.sh'), '#!/bin/sh\necho INJECTED > "$2/injected"\n')
    const r = run(h)
    check('a file changed in the incoming directory after the upload does not reach the release', r.status === 0 && !fs.existsSync(path.join(h.base, 'current', 'injected')), r.out.slice(-300))
  }
  for (const bad of ['', 'xyz', 'A'.repeat(64), 'a'.repeat(63)]) {
    const h = host(); const r = run(h, { hash: bad })
    check(`an archive hash that is not 64 lowercase hex digits is refused (${JSON.stringify(bad.slice(0, 8))})`, r.status !== 0 && !/deployed OK/.test(r.out) && current(h) === 'b'.repeat(40), r.out.slice(-200))
  }

  console.log('a restart that did not happen is not a deploy')
  {
    const h = host(); const r = run(h, { env: { RESTART_RC: '1', HEALTHY: '1' } })
    check('a failed restart, with the old process still answering /healthz, is rolled back and fails', r.status === 1 && !/deployed OK/.test(r.out) && /RESTART FAILED/.test(r.out) && /ROLLED BACK/.test(r.out) && current(h) === 'b'.repeat(40), r.out.slice(-400))
  }
  {
    const h = host(); const r = run(h, { env: { PID_STAYS: '1', HEALTHY: '1' } })
    check('a restart after which the unit runs the same process is rolled back and fails', r.status === 1 && !/deployed OK/.test(r.out) && /runs no new process/.test(r.out) && current(h) === 'b'.repeat(40), r.out.slice(-400))
  }
  {
    const h = host(); const r = run(h, { env: { HEALTHY: '0' } })
    check('control: a release that never gets healthy is rolled back, as before', r.status !== 0 && /HEALTH FAILED/.test(r.out) && current(h) === 'b'.repeat(40), r.out.slice(-300))
  }
  console.log('the canary\'s markers on the fake host')
  {
    const h = host(); const r = run(h)
    const sw = fs.existsSync(path.join(h.base, '.last-switch')) ? fs.readFileSync(path.join(h.base, '.last-switch'), 'utf8') : ''
    const t = Number(sw.split(' ')[0])
    check('a deploy leaves .last-switch with the time and the release, and no .deploying behind it', r.status === 0 && /^\d{10} aaaaaaa\n$/.test(sw) && Math.abs(t - Date.now() / 1000) < 120 && !fs.existsSync(path.join(h.base, '.deploying')) && !fs.readdirSync(h.base).some((n) => n.endsWith('.tmp')), sw + r.out.slice(-200))
  }
  {
    const h = host(); const r = run(h, { env: { HEALTHY: '0' } })
    check('...a rolled-back deploy says its switch back too, and its .deploying is gone', r.status !== 0 && /^\d{10} /.test(fs.readFileSync(path.join(h.base, '.last-switch'), 'utf8')) && !fs.existsSync(path.join(h.base, '.deploying')), r.out.slice(-200))
  }
  {
    const h = host(); const r = run(h, { hash: 'f'.repeat(64) })
    check('...and an archive refused before anything changed leaves no .deploying behind', r.status === 3 && !fs.existsSync(path.join(h.base, '.deploying')) && !fs.existsSync(path.join(h.base, '.last-switch')), r.out.slice(-200))
  }
  console.log('gate only: built and tested, nothing switched')
  const reupload = (h) => {
    const tree = path.join(h.base, 'tree')
    fs.mkdirSync(h.inc, { recursive: true }); spawnSync('tar', ['-c', '-f', h.inc + '.tar', '-C', tree, '.']); spawnSync('tar', ['-x', '-C', h.inc, '-f', h.inc + '.tar'])
  }
  const snapshot = (h) => [fs.readlinkSync(path.join(h.base, 'current')), fs.readdirSync(path.join(h.base, 'releases')).join(','), fs.existsSync(path.join(h.base, '.deploying')), fs.existsSync(path.join(h.base, '.last-switch'))].join('|')
  const npmLog = (h) => { try { return fs.readFileSync(path.join(h.base, 'state', 'log'), 'utf8') } catch (_) { return '' } }
  {
    const h = host(); const before = snapshot(h)
    const r = run(h, { extra: ['--gate-only'] })
    check('a gate-only run builds and tests the release, says "gate OK <sha>", and current, releases/, the markers and the units are untouched', r.status === 0 && new RegExp(`gate OK ${SHA}`).test(r.out) && snapshot(h) === before && !/restart/.test(npmLog(h)) && /npm test/.test(npmLog(h)), r.out.slice(-300))
    const dirs = (npmLog(h).match(/^test-dirs (.*)$/m) || [])[1]
    check('...its test runs in a tree whose build directory and gated/ are 0755 (a test re-run as nobody can enter them)', dirs === '755 755', dirs)
    const ww = spawnSync('find', [path.join(h.base, 'gated'), '-perm', '-o+w'], { encoding: 'utf8' }).stdout.trim()
    check('...and nothing under gated/ is writable by others', ww === '', ww)
    check('...its tree is kept outside releases/, under gated/<full sha>, with the sha and the archive hash; the upload is removed', fs.readFileSync(path.join(h.base, 'gated', SHA, '.release-sha'), 'utf8').trim() === SHA && fs.readFileSync(path.join(h.base, 'gated', SHA, '.release-archive-sha256'), 'utf8').trim() === h.hash && fs.readdirSync(path.join(h.base, 'gated')).join() === SHA && !fs.existsSync(h.inc) && !fs.existsSync(h.inc + '.tar'))
    // The deploy that follows, of the same commit and the same archive: takes the gated tree, does not test again.
    reupload(h); fs.writeFileSync(path.join(h.base, 'state', 'log'), '')
    const d = run(h)
    check('...the deploy of the same commit and archive takes the gated tree without a second gate, and empties gated/', d.status === 0 && /taking the gated tree/.test(d.out) && /deployed OK/.test(d.out) && current(h) === SHA && !/npm test/.test(npmLog(h)) && !fs.existsSync(path.join(h.base, 'gated')), d.out.slice(-300))
  }
  {
    const h = host(); run(h, { extra: ['--gate-only'] })
    // Another archive of the same commit (the tree changed): gated again, never the kept tree.
    fs.writeFileSync(path.join(h.base, 'tree', 'extra.txt'), 'x'); reupload(h)
    const hash2 = crypto.createHash('sha256').update(fs.readFileSync(h.inc + '.tar')).digest('hex')
    fs.writeFileSync(path.join(h.base, 'state', 'log'), '')
    const d = run(h, { hash: hash2 })
    check('...a deploy whose archive hashes otherwise gates again, and the kept tree is gone', d.status === 0 && !/taking the gated tree/.test(d.out) && /npm test/.test(npmLog(h)) && fs.existsSync(path.join(h.base, 'current', 'extra.txt')) && !fs.existsSync(path.join(h.base, 'gated')), d.out.slice(-300))
  }
  {
    const h = host(); run(h, { extra: ['--gate-only'] })
    check('...a gate logs to gate-only-<sha7>.log and leaves no gate-<sha7>.log of a deploy', fs.existsSync(path.join(h.base, `gate-only-${SHA.slice(0, 7)}.log`)) && !fs.existsSync(path.join(h.base, `gate-${SHA.slice(0, 7)}.log`)))
    // A gate that passed 25 h ago: the deploy gates again.
    fs.writeFileSync(path.join(h.base, 'gated', SHA, '.gated-at'), String(Math.floor(Date.now() / 1000) - 25 * 3600) + '\n')
    reupload(h); fs.writeFileSync(path.join(h.base, 'state', 'log'), '')
    const d = run(h)
    check('...a gate older than 24 h is not taken: the deploy gates again', d.status === 0 && !/taking the gated tree/.test(d.out) && /24 h old or more/.test(d.out) && /npm test/.test(npmLog(h)) && current(h) === SHA && !fs.existsSync(path.join(h.base, 'gated')), d.out.slice(-300))
  }
  {
    const h = host(); run(h, { extra: ['--gate-only'] }); reupload(h)
    const d = run(h, { expect: 'c'.repeat(40) })
    check('...a deploy refused after the lock (the running release is not the one expected) empties gated/ too', d.status === 3 && /REFUSED: running is/.test(d.out) && !fs.existsSync(path.join(h.base, 'gated')) && current(h) === 'b'.repeat(40), d.out.slice(-300))
  }
  {
    const h = host(); const before = snapshot(h)
    const r = run(h, { extra: ['--gate-only', 'stray'] })
    check('a sixth argument is refused before anything', r.status === 3 && /6 arguments, at most 5/.test(r.out) && snapshot(h) === before && !fs.existsSync(path.join(h.base, 'gated')), r.out.slice(-200))
  }
  {
    const h = host(); const before = snapshot(h)
    const r = run(h, { extra: ['--gate-only'], env: { NPM_TEST_RC: '1' } })
    check('a gate-only run that fails names the failing suites, exits 1, keeps nothing and changes nothing', r.status === 1 && /FAIL apps\/broken\.test\.mjs/.test(r.out) && new RegExp(`GATE FAILED ${SHA}`).test(r.out) && snapshot(h) === before && fs.readdirSync(path.join(h.base, 'gated')).length === 0 && !fs.existsSync(h.inc + '.tar'), r.out.slice(-300))
  }
  {
    const h = host(); const before = snapshot(h)
    const r = run(h, { extra: ['--gate-only'], env: { FLOCK_RC: '1' } })
    check('a gate-only run while a deploy holds the lock is refused before anything', r.status === 3 && /another deploy is running/.test(r.out) && snapshot(h) === before && !fs.existsSync(path.join(h.base, 'gated')), r.out.slice(-200))
  }
  {
    const h = host(); const r = run(h, { extra: ['--deploy-anyway'] })
    check('an unknown fifth argument is refused, nothing built', r.status === 3 && /unknown option/.test(r.out) && current(h) === 'b'.repeat(40) && !fs.existsSync(path.join(h.base, 'releases', SHA.slice(0, 7))), r.out.slice(-200))
  }
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
