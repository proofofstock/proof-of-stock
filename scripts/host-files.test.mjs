// scripts/host-files.test.mjs: a release carries the files that live on the host and in no repository.
//
// The one this exists for is the paid-pass module. It is in neither repository on purpose, so it is not in the
// `git archive` a release is built from: on 15.11 it was installed by hand and by the next deploy it was gone from
// the running release, without a sound, because a host without it is a working free service. What is checked here is
// that a deploy carries it, that it is carried BEFORE the gate (so the tests run against what will run), and that
// the status of a host can say which host files the running release has and which it is missing.
//
// Run: node scripts/host-files.test.mjs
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

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = path.join(HERE, 'host-files.sh')
const run = (...args) => {
  const r = spawnSync('sh', [SCRIPT, ...args], { encoding: 'utf8' })
  return { status: r.status, out: (r.stdout || '') + (r.stderr || '') }
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'host-files-'))
const write = (p, text) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p }
const crypto = await import('node:crypto')
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex')
// Every host file needs a pin (outside review, 08.12): the sections that are not about the pin pin what they install.
const pinAll = (base, rel) => {
  const host = path.join(base, 'host'); const lines = []
  const walk = (d) => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else lines.push(`${sha(fs.readFileSync(p))}  ${path.relative(host, p).split(path.sep).join('/')}`) } }
  walk(host)
  write(path.join(rel, 'deployment', 'host-files.sha256'), lines.join('\n') + '\n')
}

console.log('a host with nothing installed')
{
  const base = path.join(tmp, 'bare'); const rel = path.join(base, 'releases', 'aaa')
  fs.mkdirSync(rel, { recursive: true })
  const copy = run('copy', base, rel)
  check('copying nothing is a success, not a failure: most hosts have no host files', copy.status === 0, copy.out)
  const status = run('check', base, rel)
  check('...and the status says so in words, rather than saying nothing', status.status === 0 && /none installed/.test(status.out), status.out.trim())
}

console.log('a host with the module installed')
{
  const base = path.join(tmp, 'live'); const rel = path.join(base, 'releases', 'bbb')
  fs.mkdirSync(rel, { recursive: true })
  write(path.join(base, 'host', 'evm', 'core', 'stocks', 'x402.mjs'), 'export const createX402 = () => ({})\n')
  write(path.join(base, 'host', 'evm', 'core', 'stocks', 'x402.test.mjs'), '// the module brings its own tests\n')
  pinAll(base, rel)
  const copy = run('copy', base, rel)
  const landed = path.join(rel, 'evm', 'core', 'stocks', 'x402.mjs')
  check('every host file lands at the path it must have inside the release', copy.status === 0 && fs.existsSync(landed) && fs.existsSync(path.join(rel, 'evm', 'core', 'stocks', 'x402.test.mjs')), copy.out)
  check('...with its contents, not an empty file or a link to one', fs.readFileSync(landed, 'utf8').includes('createX402'))
  check('...and the deploy log names each one, so a deploy that carried nothing is visible', (copy.out.match(/^host file: /gm) || []).length === 2, copy.out.trim())
  const status = run('check', base, rel)
  check('the status of that release says both are there', /x402\.mjs \(in the release\)/.test(status.out) && /x402\.test\.mjs \(in the release\)/.test(status.out), status.out.trim())
  // The whole point: a release built without the step.
  const fresh = path.join(base, 'releases', 'ccc'); fs.mkdirSync(fresh, { recursive: true }); pinAll(base, fresh)
  const missing = run('check', base, fresh)
  check('...and of a release that never got them, that they are MISSING, loudly', /x402\.mjs MISSING FROM THE RELEASE/.test(missing.out), missing.out.trim())
  // Carrying again over an existing file is how a redeploy of the same release behaves.
  write(landed, 'older\n')
  pinAll(base, rel)
  run('copy', base, rel)
  check('carrying again overwrites what is in the release: the host copy is the one that counts', fs.readFileSync(landed, 'utf8').includes('createX402'))
  check('and nothing is ever written back into the host directory', fs.readFileSync(path.join(base, 'host', 'evm', 'core', 'stocks', 'x402.mjs'), 'utf8').includes('createX402'))
}

console.log('what it refuses')
{
  const base = path.join(tmp, 'odd'); const rel = path.join(base, 'releases', 'ddd')
  fs.mkdirSync(rel, { recursive: true })
  write(path.join(base, 'host', 'a file.mjs'), 'x')
  write(path.join(rel, 'deployment', 'host-files.sha256'), `${sha('x')}  a-file.mjs\n`)
  const copy = run('copy', base, rel)
  // Refusing means saying so AND stopping with a status a deploy can see AND leaving nothing behind: a refusal that
  // still copies, or that exits 0, is worse than no check at all (outside review, 16.11).
  check('a host file whose name holds a space is refused, not guessed at', /REFUSED: host file name holds a space/.test(copy.out) && copy.status !== 0 && fs.readdirSync(rel).join() === 'deployment', `status ${copy.status}, left ${fs.readdirSync(rel).join()}`)
  const gone = run('copy', base, path.join(base, 'releases', 'no-such'))
  check('a release directory that is not there is refused', gone.status === 2 && /no release directory/.test(gone.out), gone.out.trim())
  const mode = run('wipe', base, rel)
  check('an unknown mode is refused: this script only ever copies one way', mode.status === 2 && /unknown mode/.test(mode.out), mode.out.trim())
  // A release whose inner directory points outside it would carry a host file out of the release altogether. The
  // release tree is ours, so this is not a likely attack; it is a cheap way to make "into the release" mean it.
  const esc = path.join(tmp, 'escape')
  const relE = path.join(esc, 'releases', 'eee'); const outside = path.join(esc, 'outside')
  fs.mkdirSync(relE, { recursive: true }); fs.mkdirSync(outside, { recursive: true })
  write(path.join(esc, 'host', 'evm', 'x402.mjs'), 'money\n')
  pinAll(esc, relE)
  let linked = true
  try { fs.symlinkSync(outside, path.join(relE, 'evm'), 'junction') } catch (_) { linked = false }
  if (!linked) {
    check('a directory in the release that leaves it (no symlinks available here, skipped)', true)
  } else {
    const out = run('copy', esc, relE)
    check('a directory in the release that leaves it is refused, and nothing lands outside', out.status !== 0 && /outside the release/.test(out.out) && !fs.existsSync(path.join(outside, 'x402.mjs')), out.out.trim())
  }
}

// The pin (outside audit, 06.12): an older copy of the module sat in the operator's checkout, one install away from
// replacing the one in production, and nothing in a release said which copy it expects.
console.log('the pin: which copy of a host file a release expects')
{
  const LIVE = 'export const createX402 = () => ({ live: true })\n'
  const OLD = 'export const createX402 = () => ({ old: true })\n'
  const MOD = path.join('evm', 'core', 'stocks', 'x402.mjs')
  const setup = (name, hostText, pinText) => {
    const base = path.join(tmp, name); const rel = path.join(base, 'releases', 'fff')
    fs.mkdirSync(rel, { recursive: true })
    if (hostText != null) write(path.join(base, 'host', MOD), hostText)
    write(path.join(base, 'host', 'evm', 'core', 'stocks', 'x402.test.mjs'), '// its tests\n')
    write(path.join(rel, 'deployment', 'host-files.sha256'), pinText)
    return { base, rel }
  }
  const pinLine = `# a comment\n\n${sha(LIVE)}  evm/core/stocks/x402.mjs\n${sha('// its tests\n')}  evm/core/stocks/x402.test.mjs\n`

  let t = setup('pin-ok', LIVE, pinLine)
  let r = run('copy', t.base, t.rel)
  check('the pinned copy is carried, and the log says it matches its pin', r.status === 0 && fs.readFileSync(path.join(t.rel, MOD), 'utf8') === LIVE && /x402\.mjs \(pinned sha256 matches\)/.test(r.out), r.out.trim())
  check('...and so are its tests, pinned as well', /x402\.test\.mjs \(pinned sha256 matches\)/.test(r.out), r.out.trim())
  r = run('check', t.base, t.rel)
  check('...and the status says the running copy is the pinned one', /x402\.mjs \(in the release\) pinned sha256 matches/.test(r.out) && /x402\.test\.mjs \(in the release\) pinned sha256 matches/.test(r.out), r.out.trim())
  fs.writeFileSync(path.join(t.rel, MOD), OLD)
  r = run('check', t.base, t.rel)
  check('a release running another copy than its pin: the status says it DIFFERS', /x402\.mjs \(in the release\) DIFFERS FROM ITS PIN/.test(r.out), r.out.trim())

  // A host file with no pin (outside review, 08.12): it would land over whatever the release has at its path, a
  // reviewed file or the pin file itself. It is refused before anything at all is copied.
  t = setup('pin-stray', LIVE, pinLine)
  write(path.join(t.rel, 'apps', 'stocks-web.mjs'), 'reviewed\n')
  write(path.join(t.base, 'host', 'apps', 'stocks-web.mjs'), 'not reviewed\n')
  r = run('copy', t.base, t.rel)
  check('a host file with no pin is refused, and nothing is copied', r.status === 2 && /REFUSED: host file\(s\) with no pin.*apps\/stocks-web\.mjs/.test(r.out) && fs.readFileSync(path.join(t.rel, 'apps', 'stocks-web.mjs'), 'utf8') === 'reviewed\n' && !fs.existsSync(path.join(t.rel, MOD)), r.out.trim())
  fs.rmSync(path.join(t.base, 'host', 'apps'), { recursive: true })
  write(path.join(t.base, 'host', 'deployment', 'host-files.sha256'), `${sha(OLD)}  evm/core/stocks/x402.mjs\n`)
  r = run('copy', t.base, t.rel)
  check('...the pin file itself among them: a host cannot re-pin its own copy', r.status === 2 && /no pin.*deployment\/host-files\.sha256/.test(r.out) && fs.readFileSync(path.join(t.rel, 'deployment', 'host-files.sha256'), 'utf8') === pinLine, r.out.trim())
  r = run('check', t.base, t.rel)
  check('...and the status calls it NOT PINNED, saying a deploy refuses it', /host-files\.sha256 MISSING FROM THE RELEASE|host-files\.sha256 \(in the release\) NOT PINNED \(a deploy refuses it\)/.test(r.out), r.out.trim())
  t = setup('pin-none', LIVE, '# a release that pins nothing\n')
  r = run('copy', t.base, t.rel)
  check('a release that pins nothing refuses every host file', r.status === 2 && /no pin/.test(r.out) && !fs.existsSync(path.join(t.rel, 'evm')), r.out.trim())

  t = setup('pin-old', OLD, pinLine)
  r = run('copy', t.base, t.rel)
  check('a host module that is not the pinned copy is refused, and nothing is copied', r.status === 2 && /REFUSED: .*not the copy this release pins/.test(r.out) && !fs.existsSync(path.join(t.rel, 'evm')), r.out.trim())
  check('...the refusal names both hashes, so the operator sees which copy is which', r.out.includes(sha(OLD)) && r.out.includes(sha(LIVE)), r.out.trim())

  t = setup('pin-absent', null, pinLine)
  r = run('copy', t.base, t.rel)
  check('a pinned file not installed at all is said loudly but not refused: a rebuilt host still deploys the free service', r.status === 0 && /x402\.mjs PINNED BUT NOT INSTALLED/.test(r.out), r.out.trim())
  r = run('check', t.base, t.rel)
  check('...and the status names it too, not only the deploy log (outside review, 06.12)', r.status === 0 && /x402\.mjs PINNED BUT NOT INSTALLED/.test(r.out), r.out.trim())
  fs.rmSync(path.join(t.base, 'host'), { recursive: true, force: true })
  r = run('check', t.base, t.rel)
  check('...also on a host with no host directory at all', r.status === 0 && /none installed/.test(r.out) && /x402\.mjs PINNED BUT NOT INSTALLED/.test(r.out), r.out.trim())

  // Nit G (outside review, 08.12): the host has no copy, the release has one of its own at the pinned path.
  for (const [name, text, ok] of [['rel-old', OLD, false], ['rel-live', LIVE, true]]) {
    t = setup('pin-' + name, null, pinLine)
    write(path.join(t.rel, 'evm/core/stocks/x402.mjs'), text)
    r = run('copy', t.base, t.rel)
    if (ok) check('a release whose own copy at a pinned path is the pinned one: deployed, and said', r.status === 0 && /x402\.mjs \(the release's own copy\) pinned sha256 matches/.test(r.out), r.out.trim())
    else check('a release whose own copy at a pinned path is not the pinned one, and no host copy: refused', r.status === 2 && /REFUSED: .*x402\.mjs is not the copy this release pins, and the host has none/.test(r.out), r.out.trim())
    r = run('check', t.base, t.rel)
    check(`...and the status says which (${name})`, r.status === 0 && (ok ? /release's own copy\) pinned sha256 matches/ : /release's own copy\) DIFFERS FROM ITS PIN/).test(r.out), r.out.trim())
    fs.rmSync(path.join(t.base, 'host'), { recursive: true, force: true })
    r = run('copy', t.base, t.rel)
    check(`...the same with no host directory at all (${name})`, ok ? r.status === 0 : r.status === 2, r.out.trim())
  }

  t = setup('pin-bad', LIVE, `${sha(LIVE).slice(0, 40)}  evm/core/stocks/x402.mjs\n`)
  r = run('copy', t.base, t.rel)
  check('a pin file with a line that is not <sha256>  <path> is refused, not skipped', r.status === 2 && /REFUSED: .*not '<sha256>  <path>'/.test(r.out) && !fs.existsSync(path.join(t.rel, 'evm')), r.out.trim())

  t = setup('pin-escape', LIVE, `${pinLine}${sha(LIVE)}  ../../etc/passwd\n`)
  r = run('copy', t.base, t.rel)
  check('a pinned path that leaves the host directory is refused', r.status === 2 && /pinned path leaves/.test(r.out), r.out.trim())

  const own = fs.readFileSync(path.join(HERE, '..', 'deployment', 'host-files.sha256'), 'utf8').split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'))
  check('this repository pins the paid-pass module and its tests, in the form the script reads', own.some((l) => /^[0-9a-f]{64} {2}evm\/core\/stocks\/x402\.mjs$/.test(l)) && own.some((l) => /^[0-9a-f]{64} {2}evm\/core\/stocks\/x402\.test\.mjs$/.test(l)) && own.every((l) => /^[0-9a-f]{64} {2}[A-Za-z0-9._/-]+$/.test(l)), own.join(' | '))
}

console.log('the deploy actually calls it, and before the gate')
{
  const deploy = fs.readFileSync(path.join(HERE, 'deploy.sh'), 'utf8')
  const carry = deploy.indexOf('host-files.sh" copy')
  const npmci = deploy.indexOf('npm ci --omit=dev')
  const gate = deploy.indexOf('POS_BROWSER_TEST=off npm test )')
  check('the build copies the host files in', carry > 0)
  check('...before the gate runs, so the tests see what will run', carry < npmci && carry < gate, `copy ${carry}, ci ${npmci}, gate ${gate}`)
  check('...and the status of a host reports them, with a word when it cannot', /host-files\.sh" check/.test(deploy) && /COULD NOT BE READ/.test(deploy))
  // A release already on disk is reused as it is, so the copy cannot live only in the branch that builds one: a host
  // file installed after that release was built would never reach it (outside review, 16.11).
  // Three copies: a gate-only build (scripts/deploy.sh --gate-only, which tests what would run too), a fresh build,
  // and the release about to be switched in, whether built now, taken from a gate, or found on disk.
  const copies = (deploy.match(/host-files\.sh" copy/g) || []).length
  const buildEnd = deploy.indexOf('mv "$REL.tmp" "$REL"')
  check('...and a release reused from disk is carried into as well, not only a fresh build', copies === 3 && /sh "\$G\/tree\/scripts\/host-files\.sh" copy "\$BASE" "\$G\/tree"\n  \( cd "\$G\/tree" && npm ci/.test(deploy) && deploy.lastIndexOf('host-files.sh" copy') > buildEnd, `${copies} copy calls`)
  // A release is built from this archive, so the script itself must be in it: it is called from the release tree.
  check('the script is in the repository, so every release has it', fs.existsSync(SCRIPT) && /host-files\.sh/.test(deploy))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
