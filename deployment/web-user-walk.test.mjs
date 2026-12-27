// deployment/web-user-walk.test.mjs: the walker web-user.sh changes owners and modes with (web-user-walk.py) never
// reaches outside the tree it was given, whatever a process that can write the tree does while it walks.
//
// Review of #702: find -exec chmod and chown -R check an entry and act on its path later; a pos process still running
// can swap a directory on that path for a link to /etc or /usr/bin in between, and root changes what the link names.
// Here the swaps are made at the worst moment by hooking the walker's own calls (after it listed a directory, after it
// lstat'ed an entry, after it opened one), and the file outside the tree must come out exactly as it went in.
//
// Linux only, under fakeroot (the walker refuses a tree whose parent is not root's), with stand-in accounts every
// system has: bin for pos, daemon for stp-web, sys for someone else. CI runs it; elsewhere it says so and skips.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const DEP = path.dirname(fileURLToPath(import.meta.url))
const WALKER = path.join(DEP, 'web-user-walk.py')
let passed = 0, failed = 0
const failures = []
function check (name, ok, detail = '') {
  if (ok) { passed++; console.log(`  ok   ${name}`) } else { failed++; failures.push(`FAIL ${name}${detail ? ': ' + detail : ''}`); console.log(`  FAIL ${name}${detail ? ': ' + detail : ''}`) }
}

console.log('the walker, read')
{
  const src = fs.readFileSync(WALKER, 'utf8')
  const code = src.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')
  check('it acts only through a descriptor: fchown and fchmod, never chown, chmod, lchown or a path', /os\.fchown\(fd, /.test(code) && /os\.fchmod\(fd, /.test(code) && !/os\.(chown|chmod|lchown)\(/.test(code) && !/shutil|subprocess|os\.system/.test(code))
  check('...every entry opened from its directory\'s descriptor, without following a link, a file without blocking', /os\.open\(name, flags, dir_fd=dfd\)/.test(code) && /O_DIR = os\.O_RDONLY \| os\.O_DIRECTORY \| os\.O_NOFOLLOW/.test(code) && /O_FILE = os\.O_RDONLY \| os\.O_NOFOLLOW \| os\.O_NONBLOCK \| os\.O_NOCTTY/.test(code))
  check('...and decided by the opened descriptor\'s own fstat: the same inode, the same filesystem, one name', /f = os\.fstat\(fd\)/.test(code) && /\(f\.st_ino, f\.st_dev\) == \(st\.st_ino, st\.st_dev\)/.test(code) && /f\.st_dev != dev/.test(code) && /stat\.S_ISREG\(f\.st_mode\) and f\.st_nlink == 1/.test(code))
  check('...the tree itself opened from a parent only root can change', /pst\.st_uid != 0 or pst\.st_mode & 0o022/.test(code) && /tfd = os\.open\(base, O_DIR, dir_fd=pfd\)/.test(code))
  check('...a mode only where the owner is one it gave', /if now not in targets:/.test(code))
  check("...'*' refused anywhere but /var/lib/stp-<name>, and no line to stdout can stop the walk", /if anyone is not None and not star_allowed\(parent, base\):\n\s*die\(/.test(code) && /STAR_NAME = re\.compile\(r'stp-\[a-z0-9\]\[a-z0-9\._-\]\*'\)/.test(code) && /lib = os\.environ\.get\('STP_LIB'\) if os\.environ\.get\('STP_WEB_USER_WALK_TEST'\) == '1' else None/.test(code) && /STAR_NAME\.fullmatch\(base\)/.test(code) && !/^\s*print\('(STRAY|LEFT)/m.test(code) && /except OSError:\n\s*STDOUT_GONE = True/.test(code) && /sys\.stderr\.write\(line \+ '\\n'\)/.test(code) && /sys\.exit\(1 if DROPPED and not rc else rc\)/.test(code))
  check('...another filesystem refused before it is opened, an entry it cannot stat a stray, a depth limit', /if st\.st_dev != dev:\n\s*out\('STRAY %s \(another filesystem\)' % p\)\n\s*continue/.test(code) && /st = os\.stat\(name, dir_fd=dfd, follow_symlinks=False\)\n\s*except FileNotFoundError:\n\s*continue\n\s*except OSError as e:\n\s*out\('STRAY %s \(%s\)' % \(p, e\.strerror\)\)/.test(code) && /^MAX_DEPTH = 64$/m.test(code) && /if depth >= MAX_DEPTH:/.test(code))
}

const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).status === 0
const accounts = () => ['daemon', 'bin', 'sys'].every((a) => spawnSync('id', ['-nG', a], { encoding: 'utf8' }).stdout.trim() === a)

console.log('the walker, run: swaps at the worst moment (Linux, fakeroot)')
if (process.platform !== 'linux') {
  console.log('  skip not Linux: the walker runs on the host, and CI runs this suite')
} else if (!has('fakeroot') || !has('python3') || !accounts()) {
  check('fakeroot, python3 and the stand-in accounts (daemon, bin, sys) are there, as on the CI host', false, `fakeroot ${has('fakeroot')}, python3 ${has('python3')}, accounts ${accounts()}`)
} else {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'walk-'))
  const STATE = path.join(tmp, 'fakeroot.state')
  fs.writeFileSync(STATE, '')
  const fr = (cmd) => { const r = spawnSync('fakeroot', ['-i', STATE, '-s', STATE, '--', 'sh', '-c', cmd], { encoding: 'utf8', timeout: 30000 }); return { code: r.status, out: (r.stdout || '') + (r.stderr || '') } }
  // A harness that loads the walker and hooks one of its calls: HOOK is the name of the os function, AFTER a shell
  // command run (as the attacker) right after its first call that matches WHEN.
  const harness = `
import importlib.util, os, subprocess, sys
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('walk', sys.argv[1]); walk = importlib.util.module_from_spec(spec); spec.loader.exec_module(walk)
hook, when, after = sys.argv[2], sys.argv[3], sys.argv[4]
real = getattr(os, hook, None); done = []
def hooked(*a, **k):
    r = real(*a, **k)
    if not done and when in repr(a):
        done.append(1); subprocess.run(['sh', '-c', after], check=True)
    return r
if hook != 'none': setattr(os, hook, hooked)
sys.exit(walk.main(sys.argv[5:]))
`
  fs.writeFileSync(path.join(tmp, 'harness.py'), harness)
  const run = (hook, when, after, args) => fr(`python3 -I '${path.join(tmp, 'harness.py')}' '${WALKER}' '${hook}' '${when}' '${after}' ${args}`)
  const T = path.join(tmp, 'lib'), OUT = path.join(tmp, 'outside')
  // The tree: lib (root's, as /var/lib) / tree (pos's) / sub / f, and a file outside it, a stand-in for /etc/passwd.
  const fresh = () => fr(`set -e; cd '${tmp}'; rm -rf lib outside; mkdir -p lib/tree/sub outside; echo f > lib/tree/sub/f; echo f > lib/tree/g; echo secret > outside/secret; chmod 600 lib/tree/sub/f lib/tree/g outside/secret; chmod 700 lib/tree lib/tree/sub; chown -R bin:bin lib/tree; chown root:root outside/secret; chmod 755 lib`)
  const look = (p) => fr(`stat -c '%U:%G %a' '${p}'`).out.trim()
  const ARGS = `'${path.join(T, 'tree')}' --map bin:bin=bin:daemon --file-mode 0640`
  try {
    fresh()
    let r = run('none', '-', 'true', ARGS)
    check('a plain walk gives each directory and file the new owner pair and each file the mode', r.code === 0 && look(path.join(T, 'tree/sub/f')) === 'bin:daemon 640' && look(path.join(T, 'tree/sub')) === 'bin:daemon 700' && look(path.join(T, 'tree')) === 'bin:daemon 700', r.out)
    check('...and nothing outside', look(path.join(OUT, 'secret')) === 'root:root 600')

    // 1. sub swapped for a link to outside right after the walker listed tree: its lstat sees the link.
    fresh()
    r = run('listdir', '', `cd '${T}/tree' && mv sub sub.old && ln -s '${OUT}' sub`, ARGS)
    check('a directory swapped for a link after the listing: named a stray, never followed, outside untouched', r.code === 0 && /STRAY .*\/tree\/sub \(not a regular file or a directory\)/.test(r.out) && look(path.join(OUT, 'secret')) === 'root:root 600', r.out)
    // 2. Swapped after its lstat said directory, before the open: O_NOFOLLOW refuses the link.
    fresh()
    r = run('stat', "'sub'", `cd '${T}/tree' && mv sub sub.old && ln -s '${OUT}' sub`, ARGS)
    check('...swapped between its lstat and its open: the open refuses the link, outside untouched', r.code === 0 && /STRAY .*\/tree\/sub \(/.test(r.out) && look(path.join(OUT, 'secret')) === 'root:root 600', r.out)
    // 3. Swapped after the open: the walk goes on in the directory it opened (now sub.old), never in the link.
    fresh()
    r = run('open', "'sub'", `cd '${T}/tree' && mv sub sub.old && ln -s '${OUT}' sub`, ARGS)
    check('...swapped after it was opened: the walk changes the directory it opened, by descriptor, and nothing outside', r.code === 0 && look(path.join(T, 'tree/sub.old/f')) === 'bin:daemon 640' && look(path.join(OUT, 'secret')) === 'root:root 600', r.out)
    // 4. A file swapped for a link to outside between its lstat and its open.
    fresh()
    r = run('stat', "'g'", `cd '${T}/tree' && rm g && ln -s '${OUT}/secret' g`, ARGS)
    check('a file swapped for a link between its lstat and its open: refused, the file outside untouched', r.code === 0 && /STRAY .*\/tree\/g \(/.test(r.out) && look(path.join(OUT, 'secret')) === 'root:root 600', r.out)
    // 5. A file swapped for another directory's file (a rename) after the lstat: a different inode, refused.
    fresh()
    r = run('stat', "'g'", `cd '${T}/tree' && mv g g.old && mkdir g`, ARGS)
    check('...or swapped for something else meanwhile: the inode differs, refused', r.code === 0 && /STRAY .*\/tree\/g \(swapped while it was read\)/.test(r.out), r.out)
    // 6. A fifo where a file was: no hang (O_NONBLOCK), refused by its fstat.
    fresh()
    r = run('stat', "'g'", `cd '${T}/tree' && rm g && mkfifo g`, ARGS)
    check('...or for a fifo: the open does not block, and the fifo is refused', r.code === 0 && /STRAY .*\/tree\/g \(/.test(r.out), r.out)
    // 7. A hard link to the file outside (as root here: protected_hardlinks keeps pos from it on the host).
    fresh()
    fr(`ln '${OUT}/secret' '${T}/tree/h'`)
    r = run('none', '-', 'true', ARGS)
    check('a second name of a file outside: a stray, and the file is not changed through it', /STRAY .*\/tree\/h \(a second name: 2 links\)/.test(r.out) && look(path.join(OUT, 'secret')) === 'root:root 600', r.out)
    // 8. A file of someone else in the tree: left, named, no mode.
    fresh()
    fr(`chown sys:sys '${T}/tree/g'`)
    r = run('none', '-', 'true', ARGS)
    check('a file of another owner is left as it is, named, and its mode untouched', /LEFT .*\/tree\/g \(sys:sys\)/.test(r.out) && look(path.join(T, 'tree/g')) === 'sys:sys 600', r.out)
    // 9. --list changes nothing. It takes no --map or mode, so nothing could change even if it went on to the change
    // step; what shows that it stopped short is its output: the strays only, never a LEFT line for each entry, which the
    // change step prints for an owner it was given no target for (with --list, every owner).
    fresh()
    fr(`ln -s '${OUT}' '${T}/tree/peek'`)
    r = run('none', '-', 'true', `'${path.join(T, 'tree')}' --list`)
    check('--list names the strays, only them, and changes nothing', r.code === 0 && /STRAY .*\/tree\/peek/.test(r.out) && !/^LEFT /m.test(r.out) && look(path.join(T, 'tree/sub/f')) === 'bin:bin 600' && look(path.join(T, 'tree')) === 'bin:bin 700', r.out)
    // 10. A tree whose parent is not root's alone: its entry could be swapped, so it is refused whole.
    fresh()
    fr(`chown bin:bin '${T}'`)
    r = run('none', '-', 'true', ARGS)
    check('a tree whose parent another user can change is refused (exit 2), nothing changed', r.code === 2 && /could be swapped; refused/.test(r.out) && look(path.join(T, 'tree/sub/f')) === 'bin:bin 600', r.out)
    // 11. The tree itself a link.
    fresh()
    fr(`cd '${T}' && mv tree tree.old && ln -s '${OUT}' tree`)
    r = run('none', '-', 'true', ARGS)
    check('the tree itself a link: a stray, nothing changed', r.code === 0 && /STRAY .*\/tree \(not a directory\)/.test(r.out) && look(path.join(OUT, 'secret')) === 'root:root 600', r.out)
    // 12. A tree restored from a backup: '*' takes every owner the old host left, --dir-mode sets the directories under
    // the top; a second name is still a stray.
    fresh()
    fr(`chown sys:sys '${T}/tree/g' && chown 4321:4321 '${T}/tree/sub' && ln '${OUT}/secret' '${T}/tree/h'`)
    // '*' only for STP_LIB/stp-<name>: the same tree as lib/tree is refused, untouched, and as lib/stp-restored walked.
    const starRun = (top, args) => fr(`STP_WEB_USER_WALK_TEST=1 STP_LIB='${T}' python3 -I '${path.join(tmp, 'harness.py')}' '${WALKER}' none - true '${top}' ${args}`)
    r = starRun(path.join(T, 'tree'), "--map '*=daemon:daemon'")
    check("'*' on a directory not named /var/lib/stp-<name> is refused, nothing changed", r.code === 2 && /only for a directory/.test(r.out) && look(path.join(T, 'tree/g')) === 'sys:sys 600', r.out)
    r = fr(`python3 -I '${path.join(tmp, 'harness.py')}' '${WALKER}' none - true '${T}' --map '*=daemon:daemon'`)
    check("...nor on the parent itself (a /var/lib typo)", r.code === 2 && look(T).startsWith('root:root'), r.out)
    fr(`mv '${T}/tree' '${T}/stp-restored'`)
    const R = path.join(T, 'stp-restored')
    r = starRun(R, '--map \'*=daemon:daemon\' --top-mode 0755 --dir-mode 0750 --file-mode 0600')
    check("'*' gives every owner the target, the top and the directories under it their modes, a second name still a stray", r.code === 0 && look(R) === 'daemon:daemon 755' && look(path.join(R, 'sub')) === 'daemon:daemon 750' && look(path.join(R, 'g')) === 'daemon:daemon 600' && look(path.join(R, 'sub/f')) === 'daemon:daemon 600' && /STRAY .*\/stp-restored\/h/.test(r.out) && look(path.join(OUT, 'secret')) === 'root:root 600', r.out)
    r = starRun(R, "--map '*=daemon:daemon' --map bin:bin=sys:sys")
    check("...and '*' with another --map is refused", r.code === 2, r.out)
    // 12b. The reader of its output gone before its first line: the lines go to stderr, the walk runs to the end (the
    // entries after the first line given their owner) and exits 0. 'a' (another owner: LEFT) is the first line, 'h' (a
    // second name: STRAY) the next; sub/f comes after both.
    const PIPE_RC = path.join(tmp, 'pipe.rc'), PIPE_ERR = path.join(tmp, 'pipe.err')
    const seed = () => { fresh(); fr(`cd '${T}/tree' && echo a > a && chown sys:sys a && ln '${OUT}/secret' h`) }
    seed()
    fr(`{ sleep 0.5; python3 -I '${WALKER}' '${path.join(T, 'tree')}' --map bin:bin=bin:daemon --file-mode 0640 2> '${PIPE_ERR}'; echo "rc=$?" > '${PIPE_RC}'; } | true`)
    const perr = fs.readFileSync(PIPE_ERR, 'utf8')
    check('a reader of its output gone: its lines go to stderr, the walk runs to the end, exit 0', /^rc=0$/m.test(fs.readFileSync(PIPE_RC, 'utf8')) && /^LEFT .*\/tree\/a \(sys:sys\)$/m.test(perr) && /^STRAY .*\/tree\/h /m.test(perr) && look(path.join(T, 'tree/sub/f')) === 'bin:daemon 640' && look(path.join(T, 'tree/g')) === 'bin:daemon 640' && look(path.join(OUT, 'secret')) === 'root:root 600', perr)
    // ...and with stderr gone too: nothing to say them on, the walk still ends, and the exit is 1.
    seed()
    fr(`{ sleep 0.5; python3 -I '${WALKER}' '${path.join(T, 'tree')}' --map bin:bin=bin:daemon --file-mode 0640 2>&1; echo "rc=$?" > '${PIPE_RC}'; } | true`)
    check('...with stderr gone as well: the walk still runs to the end, and exits 1 (lines dropped)', /^rc=1$/m.test(fs.readFileSync(PIPE_RC, 'utf8')) && look(path.join(T, 'tree/sub/f')) === 'bin:daemon 640', fs.readFileSync(PIPE_RC, 'utf8'))
    // 13. Deeper than the limit: named, not walked, and no traceback half way.
    fresh()
    fr(`cd '${T}/tree' && d=.; for i in $(seq 1 70); do d=$d/d; done; mkdir -p "$d" && chown -R bin:bin .`)
    r = run('none', '-', 'true', ARGS)
    check('a tree deeper than the limit: the deep part named a stray, the rest done, no traceback', r.code === 0 && /STRAY .*\(deeper than 64 levels: not walked\)/.test(r.out) && !/Traceback/.test(r.out) && look(path.join(T, 'tree/sub/f')) === 'bin:daemon 640', r.out.slice(0, 300))
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
