// scripts/public-candidate.test.mjs: the candidate push (B244) refuses what it must and cannot reach another remote.
// Everything is synthetic: small repositories in a temp directory stand for the private tree, the public repository and
// the private remote; the export is replaced by a copy that leaves the private folder out, as the real one does.
// Run: node scripts/public-candidate.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { tempDir } from './lib/test-tmp.mjs'
import { run, publicRepository, TARGET } from './public-candidate.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const tmp = tempDir('candidate-test-')
const globalConfig = path.join(tmp, 'gitconfig')
fs.writeFileSync(globalConfig, '[user]\n\tname = t\n\temail = t@example.invalid\n[init]\n\tdefaultBranch = main\n')
process.env.GIT_CONFIG_GLOBAL = globalConfig
process.env.GIT_CONFIG_NOSYSTEM = '1'

const git = (cwd, ...args) => {
  // The helper works on the folder it is given, whatever the case under test put in the environment.
  const env = { ...process.env }; delete env.GIT_DIR
  const r = spawnSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd, env, encoding: 'utf8' })
  if (r.status !== 0) throw new Error('git ' + args.join(' ') + ': ' + r.stderr)
  return r.stdout.trim()
}
const write = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text) }
const commit = (dir) => { git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'x') }

const RULE = Array.from({ length: 8 }, (_, i) => `export const syntheticRuleNumber${i} = 'a long synthetic line of a private rule ${i}'`).join('\n') + '\n'
const PRIVATE = ['apps', 'private', 'rule.mjs'].join('/')

// The public repository: its main holds a first version of the tree.
const pub = path.join(tmp, 'public.git'); fs.mkdirSync(pub); git(pub, 'init', '-q', '--bare')
const seed = path.join(tmp, 'seed'); fs.mkdirSync(seed); git(seed, 'init', '-q')
write(seed, 'apps/a.mjs', 'export const a = 1\n'); commit(seed); git(seed, 'push', '-q', pub, 'main')
// The private remote, which must never receive anything.
const secret = path.join(tmp, 'private.git'); fs.mkdirSync(secret); git(secret, 'init', '-q', '--bare')

const STUB = '# Internal\n\nThis page is internal design notes and is not published.\n'
let n = 0
/** A private tree: apps/a.mjs changed, plus the files given. */
const tree = (files = {}) => {
  const root = path.join(tmp, 'root' + n++); fs.mkdirSync(root); git(root, 'init', '-q')
  write(root, 'apps/a.mjs', 'export const a = 2\n')
  write(root, 'docs/readme.md', 'public\n')
  write(root, PRIVATE, RULE)
  write(root, 'scripts/public-deny.txt', 'zq-denied-word\n')
  write(root, ['scripts', 'private', 'README.md'].join('/'), RULE.replaceAll('Rule', 'Readme'))
  write(root, 'docs/plan-tz.md', RULE.replaceAll('Rule', 'Stubbed'))
  write(root, 'apps/logos/mark.bin', 'a short private mark\n')
  write(root, 'scripts/public-candidate-allow.txt', '# synthetic\napps\ndocs\n')
  for (const [f, t] of Object.entries(files)) write(root, f, t)
  git(root, 'remote', 'add', 'origin', secret)
  commit(root)
  return root
}
// As the real export: the tree without the private folder, the deny list and the list, in a repository of its own.
const exportTree = (root, dest) => {
  for (const f of git(root, 'ls-files').split('\n')) {
    if (f.includes('private/') || f.startsWith('scripts/public-') || f.includes('logos/')) continue
    write(dest, f, f === 'docs/plan-tz.md' ? STUB : fs.readFileSync(path.join(root, f), 'utf8'))
  }
  git(dest, 'init', '-q'); git(dest, 'add', '-A'); git(dest, 'commit', '-q', '-m', 'export')
}
// docs/ is a folder the public main has, so a doc of it is one new name.
write(seed, 'docs/readme.md', 'public\n'); write(seed, 'docs/plan-tz.md', STUB); commit(seed); git(seed, 'push', '-q', pub, 'main')
const BASE = ['--branch', 'candidate/one', '--message', 'Candidate', '--no-security-fix']
const go = (root, argv, deps = {}) => {
  const lines = []
  const code = run(argv, { root, target: pub, isPublic: () => true, exportTree, log: (l) => lines.push(l), fetchMain: headOf, prsOf: pr(), ...deps })
  return { code, out: lines.join('\n') }
}
const headOf = (root) => git(root, 'rev-parse', 'HEAD')
/** HEAD's pull request, with these labels. */
const pr = (...labels) => (_root, sha) => [{ state: 'open', head: { sha }, labels: labels.map((name) => ({ name })) }]
const heads = (bare) => git(bare, 'for-each-ref', '--format=%(refname)')

console.log('a clean candidate')
{
  const root = tree()
  const dry = go(root, BASE)
  check('a dry run passes and sends nothing', dry.code === 0 && heads(pub) === 'refs/heads/main', dry.out)
  const main = git(pub, 'rev-parse', 'main')
  const r = go(root, [...BASE, '--push'])
  check('with --push it goes to the candidate branch, one commit on the public main', r.code === 0 && git(pub, 'rev-parse', 'candidate/one~1') === main, r.out)
  check('...the public main is untouched', git(pub, 'rev-parse', 'main') === main)
  write(root, 'apps/a.mjs', 'export const a = 3\n'); commit(root)
  const again = go(root, [...BASE, '--push'])
  check('a second push that would need force is refused', again.code === 1 && git(pub, 'show', 'candidate/one:apps/a.mjs') === 'export const a = 2', again.out)
}

console.log('what is refused')
const refused = (label, r, why) => check(label, r.code === 1 && r.out.includes(why), r.out)
for (const b of ['main', 'candidate/../main', 'refs/heads/main', 'release/x']) {
  refused('the branch ' + b, go(tree(), ['--branch', b, '--message', 'x', '--no-security-fix', '--push']), 'candidate/<name>')
}
refused('no word that it is not a security fix', go(tree(), ['--branch', 'candidate/x', '--message', 'x']), '--no-security-fix is needed')
refused('an option that would name another target', go(tree(), [...BASE, '--remote', secret]), 'unknown option --remote')
{
  const root = tree(); write(root, 'apps/a.mjs', 'uncommitted\n')
  refused('a dirty tree', go(root, BASE), 'not clean')
}
{
  const root = tree({ 'apps/more/b.mjs': 'export const b = 1\n' })
  const r = go(root, BASE)
  refused('a new file and folder with no --new', r, 'need --new')
  check('...both printed by name', /new {12}apps\/more\/\n/.test(r.out) && r.out.includes('apps/more/b.mjs'), r.out)
  refused('...the file alone does not approve its folder', go(root, [...BASE, '--new', 'apps/more/b.mjs']), 'need --new')
  check('...passes with both named', go(root, [...BASE, '--new', 'apps/more/', '--new', 'apps/more/b.mjs']).code === 0)
  refused('--new naming something that is not new', go(root, [...BASE, '--new', 'apps/a.mjs']), 'not new')
}
refused('a top-level name outside the list, even approved', go(tree({ 'notes.txt': 'x\n' }), [...BASE, '--new', 'notes.txt']), 'allowed names')
{
  const renamed = go(tree({ 'apps/renamed.mjs': RULE }), [...BASE, '--new', 'apps/renamed.mjs', '--push'])
  refused('a renamed private rules file', renamed, 'private code in')
  refused('a few private lines pasted into a public file', go(tree({ 'apps/a.mjs': 'export const a = 2\n' + RULE.split('\n').slice(0, 5).join('\n') + '\n' }), BASE), 'private code in')
}
refused('a workflow of the copy on a larger runner', go(tree({ '.github/workflows/x.yml': 'jobs:\n  x:\n    runs-on: ubuntu-latest-8-cores\n' }), [...BASE, '--push']), 'could be billed')
console.log('what the export removes, under another name')
const copied = (files, fresh, deps) => go(tree(files), [...BASE, '--push', ...fresh.flatMap((f) => ['--new', f])], deps)
refused('the private folder README', copied({ 'apps/n.md': RULE.replaceAll('Rule', 'Readme') }, ['apps/n.md']), 'private code in')
refused('a stubbed doc', copied({ 'apps/n.md': RULE.replaceAll('Rule', 'Stubbed') }, ['apps/n.md']), 'private code in')
refused('a removed file with no long line, byte for byte', copied({ 'apps/n.bin': 'a short private mark\n' }, ['apps/n.bin']), 'private code in')
refused('a copy with old line ends', copied({ 'apps/n.mjs': RULE.replaceAll('\n', '\r') }, ['apps/n.mjs']), 'private code in')
refused('a private rule in the index while the working file is clean', go(tree(), [...BASE, '--new', 'apps/i.mjs'], {
  exportTree: (root, dest) => { exportTree(root, dest); write(dest, 'apps/i.mjs', RULE + '// one more line\n'); git(dest, 'add', '-A'); write(dest, 'apps/i.mjs', '1\n') }
}), 'private code in')
refused('an export that keeps the private folder', go(tree(), BASE, {
  exportTree: (root, dest) => { exportTree(root, dest); write(dest, PRIVATE, RULE); write(dest, ['scripts', 'private', 'README.md'].join('/'), 'x\n'); git(dest, 'add', '-A') }
}), 'removed nothing from the private folders')
refused('an export that stubs nothing', go(tree(), BASE, {
  exportTree: (root, dest) => { exportTree(root, dest); write(dest, 'docs/plan-tz.md', 'x\n'); git(dest, 'add', '-A') }
}), 'stubbed no internal doc')
refused('a link in the copy', go(tree(), [...BASE, '--new', 'apps/ln'], {
  exportTree: (root, dest) => { exportTree(root, dest); git(dest, 'update-index', '--add', '--cacheinfo', '120000,' + git(dest, 'rev-parse', 'HEAD:apps/a.mjs') + ',apps/ln') }
}), 'link or a submodule')
refused('a new folder approved does not approve its files', go(tree({ 'apps/more/b.mjs': '1\n' }), [...BASE, '--new', 'apps/more/']), 'need --new')

console.log('the message, the branch and the identity')
const said = (message, branch = 'candidate/x') => go(tree(), ['--branch', branch, '--message', message, '--no-security-fix', '--push'])
refused('a denied word on a later line', said('fine\n\nzq-denied-word'), 'deny list')
refused('a denied word in the branch name', said('fine', 'candidate/zq-denied-word'), 'deny list')
refused('a private line in the message', said('fine\n' + RULE.split('\n')[0]), 'private code or names')
refused('a private module named in the message', said('moves ' + PRIVATE), 'private code or names')
{
  const root = tree(); write(root, 'scripts/public-deny.txt', '# nothing\n'); commit(root)
  refused('an empty deny list', go(root, BASE), 'deny list is empty')
}
{
  const hooks = path.join(tmp, 'hooks'); fs.mkdirSync(hooks)
  write(hooks, 'prepare-commit-msg', '#!/bin/sh\necho added-by-a-hook >> "$1"\n'); fs.chmodSync(path.join(hooks, 'prepare-commit-msg'), 0o755)
  write(hooks, 'pre-push', '#!/bin/sh\nexit 1\n'); fs.chmodSync(path.join(hooks, 'pre-push'), 0o755)
  const original = fs.readFileSync(globalConfig, 'utf8')
  fs.writeFileSync(globalConfig, original + '[author]\n\temail = owner@private.invalid\n[committer]\n\temail = owner@private.invalid\n')
  const keys = { GIT_AUTHOR_NAME: 'Owner', GIT_AUTHOR_EMAIL: 'owner@private.invalid', GIT_COMMITTER_EMAIL: 'owner@private.invalid', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: hooks.replace(/\\/g, '/'), GIT_DIR: secret }
  const root = tree()
  Object.assign(process.env, keys)
  const r = go(root, ['--branch', 'candidate/who', '--message', 'x', '--no-security-fix', '--push'])
  for (const k of Object.keys(keys)) delete process.env[k]
  fs.writeFileSync(globalConfig, original)
  check('a personal identity, hooks and GIT_DIR around it: the push still goes', r.code === 0, r.out)
  const who = r.code === 0 ? git(pub, 'log', '-1', '--format=%an <%ae> %cn <%ce> %B', 'candidate/who') : ''
  check('...with the public identity on both sides and no hook', who === 'Proof of Stock <hello@proofofstock.com> Proof of Stock <hello@proofofstock.com> x', who)
}
{
  const old = git(pub, 'rev-parse', 'main~1'); git(pub, 'update-ref', 'refs/tags/main', old)
  const r = go(tree(), ['--branch', 'candidate/tag', '--message', 'x', '--no-security-fix', '--push'])
  check('a tag named main is not taken for the public main', r.code === 0 && git(pub, 'rev-parse', 'candidate/tag~1') === git(pub, 'rev-parse', 'refs/heads/main'), r.out)
  git(pub, 'update-ref', '-d', 'refs/tags/main')
}

console.log('who says the target is public')
const gh = (status, stdout, seen) => (cmd, args, opts) => { if (seen) seen.push(opts.env); return { status, stdout } }
check('the public repository passes', publicRepository(tmp, gh(0, 'proofofstock/proof-of-stock public\n')))
for (const [label, status, out] of [['private', 0, 'proofofstock/proof-of-stock private'], ['internal', 0, 'proofofstock/proof-of-stock internal'], ['another name', 0, 'someone/else public'], ['no answer', 1, 'proofofstock/proof-of-stock public']]) {
  check('...not: ' + label, !publicRepository(tmp, gh(status, out)))
}
{
  const seen = []; process.env.GH_HOST = 'elsewhere.invalid'; process.env.GH_REPO = 'a/b'
  publicRepository(tmp, gh(0, '', seen)); delete process.env.GH_HOST; delete process.env.GH_REPO
  check('...and the question cannot be pointed at another host', !('GH_HOST' in seen[0]) && !('GH_REPO' in seen[0]))
}

refused('a denied word in the message', go(tree(), ['--branch', 'candidate/x', '--message', 'zq-denied-word', '--no-security-fix']), 'deny list')
refused('a target that is not confirmed public', go(tree(), [...BASE, '--push'], { isPublic: () => false }), 'could not be confirmed')

console.log('the private remote cannot be reached')
const before = heads(pub)
for (const [label, key] of [['insteadOf', 'insteadOf'], ['pushInsteadOf', 'pushInsteadOf']]) {
  const original = fs.readFileSync(globalConfig, 'utf8')
  fs.writeFileSync(globalConfig, original + `[url "${secret.replace(/\\/g, '/')}"]\n\t${key} = ${TARGET}\n`)
  const r = go(tree(), ['--branch', 'candidate/two', '--message', 'x', '--no-security-fix', '--push'], { target: TARGET })
  fs.writeFileSync(globalConfig, original)
  refused('a ' + label + ' rule that points the public address at it', r, 'rewrites the public address')
}
check('the private remote received nothing', heads(secret) === '', heads(secret))
check('...and nothing more reached the public one', heads(pub) === before)
check('the command line names no other target', TARGET === 'https://github.com/proofofstock/proof-of-stock.git')

console.log('a security fix that is not live')
{
  const fails = () => { throw new Error('boom') }
  const held = (label, deps, why, root = tree()) => refused(label, go(root, ['--branch', 'candidate/sec', '--message', 'x', '--no-security-fix', '--push'], deps), why)
  held('HEAD\'s pull request labelled security', { prsOf: pr('Security') }, 'labelled security')
  held('no pull request and HEAD not on origin/main', { prsOf: () => [], fetchMain: (root) => git(root, 'commit-tree', 'HEAD^{tree}', '-m', 'elsewhere') }, 'labels cannot be read')
  check('no pull request for a commit that is on origin/main passes', go(tree(), BASE, { prsOf: () => [] }).code === 0)
  // main holds a security merge, as the merge script marks it; "before" is what ran on the host until then.
  const merged = () => {
    const root = tree(); const before = headOf(root)
    write(root, 'apps/fix.mjs', 'export const fix = 1\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'fix', '-m', 'Merge-Gate: security')
    return { root, before }
  }
  const a = merged()
  held('a security merge the host does not run yet', { liveSha: () => a.before }, 'not live yet', a.root)
  held('...or a live commit that cannot be read', { liveSha: () => 'f'.repeat(40) }, 'not live yet', a.root)
  const live = go(a.root, [...BASE, '--new', 'apps/fix.mjs'], { liveSha: headOf })
  check('...and passes once the host runs it', live.code === 0, live.out)
  const b = merged()
  let threw = false
  try { threw = go(b.root, BASE, { liveSha: fails }).code !== 0 } catch (_) { threw = true }
  check('a reader that fails never lets it through', threw && !heads(pub).includes('candidate/sec'), heads(pub))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
