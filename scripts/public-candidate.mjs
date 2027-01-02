#!/usr/bin/env node
// @ts-check
// scripts/public-candidate.mjs: send the cleaned public copy of HEAD to a candidate branch of the public repository,
// so its CI runs there on free runners before a release (B244). One command; a dry run unless --push.
//
//   node scripts/public-candidate.mjs --branch candidate/<name> --message "<text>" --no-security-fix
//        [--new <path or folder/>]... [--push]
//
// The target is the constant below and no option or variable changes it. It refuses: a branch outside candidate/;
// a dirty tree; a git setup that rewrites the target's address; a target that is not the public repository; a
// top-level name outside scripts/public-candidate-allow.txt; a file or folder the public main does not have unless it
// is named with --new; a workflow of the copy on anything but a standard runner; lines or whole files of anything the
// export removes or stubs; a commit message or branch name the deny list matches, or a message carrying private lines;
// an export that no longer removes the private folders, the deny list or any stubbed doc. It never forces a push,
// runs no git hook, and every check reads the very commit that is pushed. A security fix never goes to the candidate
// before it is live: --no-security-fix is the author's word for it, and it is also refused when HEAD's pull request is
// labelled "security", or when origin/main (or HEAD) holds a security-labelled merge (the merge script's trailer
// "Merge-Gate: security") that what runs on the host does not contain. Whatever of that cannot be read is a refusal.
//
// KNOWN LIMIT of the private-code check: it compares whole files byte for byte and long lines as they are written
// (leading and trailing space aside). A copy that is re-encoded (UTF-16), re-spaced inside its lines, rewritten, or
// cut into pieces of fewer than SHARED_LINES long lines per file passes it. Only the approval of each new name and a
// reader stand against that.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { billedJobs } from './lib/workflows-free.mjs'

export const TARGET = 'https://github.com/proofofstock/proof-of-stock.git'
export const REPOSITORY = 'proofofstock/proof-of-stock'
// A file sharing this many long lines with a private file is taken for a copy of it.
export const SHARED_LINES = 5
const LONG = 40
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BRANCH = /^candidate\/[a-z0-9][a-z0-9._-]{0,80}$/

class Refused extends Error {}
/** @param {string} why @returns {never} */
const refuse = (why) => { throw new Refused(why) }

const IDENTITY = { name: 'Proof of Stock', email: 'hello@proofofstock.com' }
const STUB_HEAD = '# Internal\n\nThis page is internal design notes'

// Variables that would point git at another repository than the folder it is run in, or gh at another host.
const cleanEnv = () => {
  const env = { ...process.env }
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_COMMON_DIR', 'GIT_NAMESPACE', 'GIT_AUTHOR_DATE', 'GIT_COMMITTER_DATE', 'GH_HOST', 'GH_REPO']) delete env[k]
  return env
}
// These variables beat every git setting, author.email and committer.email included.
const commitEnv = () => ({ ...cleanEnv(), GIT_AUTHOR_NAME: IDENTITY.name, GIT_AUTHOR_EMAIL: IDENTITY.email, GIT_COMMITTER_NAME: IDENTITY.name, GIT_COMMITTER_EMAIL: IDENTITY.email })

// -c beats the config files and GIT_CONFIG_COUNT alike: no hook runs and nothing is signed with a personal key.
const SAFE = ['-c', 'core.autocrlf=false', '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'push.gpgSign=false']

/** @param {string} cwd @param {string[]} args @param {NodeJS.ProcessEnv} env */
function gitWith (cwd, args, env) {
  const r = spawnSync('git', [...SAFE, ...args], { cwd, env, encoding: 'utf8', maxBuffer: 1 << 28 })
  if (r.status !== 0) refuse('git ' + args[0] + ' failed: ' + String(r.stderr).trim().split('\n').pop())
  return r.stdout
}
/** @param {string} cwd @param {...string} args */
const git = (cwd, ...args) => gitWith(cwd, args, cleanEnv())
const listed = (/** @type {string} */ out) => out.split('\0').filter(Boolean)

/** @param {string} dir @param {string} rev */
const treeOf = (dir, rev) => listed(git(dir, 'ls-tree', '-r', '-z', rev)).map((l) => {
  const tab = l.indexOf('\t'); const [mode, , blob] = l.slice(0, tab).split(' ')
  return { mode, blob, file: l.slice(tab + 1) }
})

const longLines = (/** @type {string} */ text) => text.split(/\r\n|\r|\n/).map((l) => l.trim()).filter((l) => l.length >= LONG)

/**
 * Everything the export keeps out of the copy, read from what it did and not from how its script is written: a tracked
 * file the copy does not have, or has only as a stub. The changelog fragments are left out: their text is public, folded
 * into CHANGELOG.md.
 * @param {string} root @param {{ blob: string, file: string }[]} copy @param {(file: string) => string} read
 */
function privateSources (root, copy, read) {
  const inCopy = new Map(copy.map((s) => [s.file, s.blob]))
  const own = treeOf(root, 'HEAD').filter((s) => !/^changelog\.d\/[^/]*\.md$/.test(s.file))
  const removed = own.filter((s) => !inCopy.has(s.file))
  const stubbed = own.filter((s) => inCopy.has(s.file) && inCopy.get(s.file) !== s.blob && read(s.file).startsWith(STUB_HEAD))
  // An empty class means the export changed under this check, or the folder was renamed: refuse, never pass unread.
  if (!removed.some((s) => /^(apps|scripts)\/private\//.test(s.file))) refuse('the export removed nothing from the private folders')
  if (!removed.some((s) => s.file === 'scripts/public-deny.txt')) refuse('the export did not remove the deny list')
  if (!stubbed.length) refuse('the export stubbed no internal doc')
  return [...removed, ...stubbed]
}

/** @param {string} root @param {string} dest */
function exportWithScript (root, dest) {
  const r = spawnSync('bash', ['scripts/export-public.sh', dest.split(path.sep).join('/'), 'HEAD'], { cwd: root, env: cleanEnv(), encoding: 'utf8', maxBuffer: 1 << 26 })
  if (r.status !== 0) refuse('the export refused:\n' + String(r.stderr).trim().split('\n').slice(-12).join('\n'))
}

/**
 * @param {string} dir
 * @param {typeof spawnSync} [spawn]
 */
export function publicRepository (dir, spawn = spawnSync) {
  const r = spawn('gh', ['api', '--hostname', 'github.com', 'repos/' + REPOSITORY, '--jq', '.full_name + " " + .visibility'], { cwd: dir, env: cleanEnv(), encoding: 'utf8' })
  return r.status === 0 && String(r.stdout).trim() === REPOSITORY + ' public'
}

/**
 * The patterns go in by file and the text by stdin: an argument with a line break is split on its way through bash.
 * @param {string} dir a folder to write the patterns in @param {string} deny @param {string} text
 */
function denied (dir, deny, text) {
  const patterns = path.join(dir, 'deny.txt')
  fs.writeFileSync(patterns, deny)
  const r = spawnSync('bash', ['-c', 'grep -qiE -f "$1"', 'deny', patterns.split(path.sep).join('/')], { input: text + '\n', env: cleanEnv(), encoding: 'utf8' })
  if (r.status !== 0 && r.status !== 1) refuse('the deny list could not be checked')
  return r.status === 0
}

/** @typedef {{ state: string, head: { sha: string }, labels: { name: string }[] }} PullRequest */

/** @param {string} root */
function fetchOriginMain (root) {
  git(root, 'fetch', '-q', '--no-tags', 'origin', 'refs/heads/main')
  return git(root, 'rev-parse', 'FETCH_HEAD').trim()
}

/** @param {string} root @param {string} sha @returns {PullRequest[]} the private repository's pull requests with it */
function pullRequestsOf (root, sha) {
  const r = spawnSync('gh', ['api', '--hostname', 'github.com', 'repos/{owner}/{repo}/commits/' + sha + '/pulls'], { cwd: root, env: cleanEnv(), encoding: 'utf8' })
  if (r.status !== 0) refuse('the pull request of HEAD could not be read, so neither could its labels')
  return JSON.parse(r.stdout)
}

/** The commit that runs on the host, read as scripts/ship.sh reads it. @param {string} root */
function liveCommit (root) {
  const host = process.env.STP_HOST || spawnSync('git', ['config', '--get', 'stp.host'], { cwd: root, env: cleanEnv(), encoding: 'utf8' }).stdout.trim()
  if (!host || host.startsWith('-')) refuse('a security merge is on main and no host is set to read what is live (STP_HOST or git config stp.host)')
  const r = spawnSync('bash', ['-c', 'ssh -o BatchMode=yes -o ConnectTimeout=15 "$1" "cat /opt/stp/current/.release-sha"', 'live', host], { encoding: 'utf8', timeout: 60000 })
  const sha = String(r.stdout).trim()
  if (r.status !== 0 || !/^[0-9a-f]{40}$/.test(sha)) refuse('a security merge is on main and the live commit could not be read')
  return sha
}

/**
 * Refuse while publishing HEAD could publish a security fix that is not live.
 * @param {string} root
 * @param {{ fetchMain: (root: string) => string, prsOf: (root: string, sha: string) => PullRequest[], liveSha: (root: string) => string }} read
 */
function holdSecurity (root, { fetchMain, prsOf, liveSha }) {
  const ancestor = (/** @type {string} */ a, /** @type {string} */ b) => spawnSync('git', ['merge-base', '--is-ancestor', a, b], { cwd: root, env: cleanEnv() }).status === 0
  const head = git(root, 'rev-parse', 'HEAD').trim()
  const main = fetchMain(root)
  const own = prsOf(root, head).filter((p) => p.state === 'open' || p.head.sha === head)
  if (!own.length && !ancestor(head, main)) refuse('HEAD is not on origin/main and has no pull request: its labels cannot be read')
  if (own.some((p) => p.labels.some((l) => l.name.toLowerCase() === 'security'))) refuse('the pull request of HEAD is labelled security: it gets no candidate')
  const marked = git(root, 'log', '--format=%H', '--grep=^Merge-Gate: security$', main, head).split('\n').filter(Boolean)
  if (!marked.length) return
  const live = liveSha(root)
  const waiting = marked.filter((m) => !ancestor(m, live))
  if (waiting.length) refuse('a security fix on main is not live yet (' + waiting.map((m) => m.slice(0, 8)).join(' ') + '): deploy it first')
}

/** @param {string[]} argv */
function options (argv) {
  const o = { branch: '', message: '', push: false, noSecurityFix: false, fresh: /** @type {string[]} */ ([]) }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const value = () => argv[++i] || refuse(a + ' needs a value')
    if (a === '--branch') o.branch = value()
    else if (a === '--message') o.message = value()
    else if (a === '--new') o.fresh.push(value())
    else if (a === '--push') o.push = true
    else if (a === '--no-security-fix') o.noSecurityFix = true
    else refuse('unknown option ' + a)
  }
  if (!BRANCH.test(o.branch) || o.branch.includes('..') || o.branch.endsWith('.lock')) refuse('the branch must be candidate/<name>, never main')
  if (!o.message.trim()) refuse('--message is needed')
  if (!o.noSecurityFix) refuse('--no-security-fix is needed: a security fix goes public only once it is live')
  return o
}

/**
 * The parts a test replaces are parameters of this function only: the command line and the environment cannot set them.
 * @param {string[]} argv
 * @param {{ root?: string, target?: string, isPublic?: (dir: string) => boolean, exportTree?: (root: string, dest: string) => void, log?: (line: string) => void,
 *   fetchMain?: (root: string) => string, prsOf?: (root: string, sha: string) => PullRequest[], liveSha?: (root: string) => string }} [deps]
 * @returns {number} 0 when the candidate passed (and was pushed with --push), 1 when refused
 */
export function run (argv, deps = {}) {
  const { root = ROOT, target = TARGET, isPublic = publicRepository, exportTree = exportWithScript, log = console.log } = deps
  const { fetchMain = fetchOriginMain, prsOf = pullRequestsOf, liveSha = liveCommit } = deps
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-candidate-'))
  const dest = path.join(tmp, 'public')
  try {
    const o = options(argv)
    if (git(root, 'status', '--porcelain').trim()) refuse('the tree is not clean: what is exported must be what is committed')
    holdSecurity(root, { fetchMain, prsOf, liveSha })
    exportTree(root, dest)

    // The address first, before anything talks to it: url.*.insteadOf and pushInsteadOf can point it elsewhere.
    git(dest, 'remote', 'add', 'public', target)
    for (const kind of [[], ['--push']]) {
      const real = git(dest, 'remote', 'get-url', ...kind, '--all', 'public').trim()
      if (real !== target) refuse('this git setup rewrites the public address; nothing was sent')
    }
    if (!isPublic(dest)) refuse('the target could not be confirmed as the public repository ' + REPOSITORY)

    // refs/heads/main by its full name: a tag named main would otherwise be taken for it.
    git(dest, 'fetch', '-q', '--no-tags', 'public', 'refs/heads/main')
    const main = git(dest, 'rev-parse', 'FETCH_HEAD').trim()
    git(dest, 'reset', '-q', '--soft', main)
    if (!git(dest, 'diff', '--cached', '--name-only', main).trim()) refuse('nothing differs from the public main')
    gitWith(dest, ['commit', '-q', '--no-verify', '-m', o.message], commitEnv())

    // From here every check reads this commit, and it is the one pushed.
    const sha = git(dest, 'rev-parse', 'HEAD').trim()
    if (git(dest, 'rev-list', '--parents', '-n', '1', sha).trim() !== sha + ' ' + main) refuse('the candidate is not one commit on the public main')
    const [an, ae, cn, ce, said] = git(dest, 'log', '-1', '--format=%an%x00%ae%x00%cn%x00%ce%x00%B', sha).split('\0')
    if (an !== IDENTITY.name || cn !== IDENTITY.name || ae !== IDENTITY.email || ce !== IDENTITY.email) refuse('the commit does not carry the public identity')
    const read = (/** @type {string} */ file) => git(dest, 'show', sha + ':' + file)
    const copy = treeOf(dest, sha)

    // The copy's workflows run on the public repository: a larger runner is billed there too.
    const billed = copy.filter((s) => /^\.github\/workflows\/[^/]*\.ya?ml$/.test(s.file))
      .flatMap((s) => billedJobs(read(s.file), { exported: true }).map((p) => s.file + ': ' + p))
    if (billed.length) refuse('a workflow of the copy could be billed:\n  ' + billed.join('\n  '))

    const sources = privateSources(root, copy, read)

    const changes = listed(git(dest, 'diff', '--name-status', '--no-renames', '-z', main, sha))
    /** @type {{ status: string, file: string }[]} */
    const diff = []
    for (let i = 0; i < changes.length; i += 2) diff.push({ status: changes[i], file: changes[i + 1] })

    const allow = new Set(fs.readFileSync(path.join(root, 'scripts/public-candidate-allow.txt'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')))
    const unknown = copy.filter((s) => !allow.has(s.file.split('/')[0])).map((s) => s.file)
    if (unknown.length) refuse('not on the list of allowed names:\n  ' + unknown.slice(0, 20).join('\n  '))
    const odd = copy.filter((s) => s.mode !== '100644' && s.mode !== '100755').map((s) => s.file)
    if (odd.length) refuse('a link or a submodule:\n  ' + odd.join('\n  '))

    // New against the public main: every new file and every new folder by name, each with its own --new.
    const publicFolders = new Set(listed(git(dest, 'ls-tree', '-r', '-d', '-z', '--name-only', main)))
    const added = diff.filter((d) => d.status === 'A').map((d) => d.file)
    const folders = new Set()
    for (const f of added) {
      const parts = f.split('/')
      for (let i = 1; i < parts.length; i++) { const dir = parts.slice(0, i).join('/'); if (!publicFolders.has(dir)) folders.add(dir + '/') }
    }
    const fresh = [...[...folders].sort(), ...added.sort()]
    const changed = diff.filter((d) => d.status !== 'A' && d.status !== 'D')
    const removed = diff.filter((d) => d.status === 'D')
    log('public main ' + main.slice(0, 8) + ': ' + changed.length + ' changed, ' + added.length + ' new, ' + removed.length + ' removed')
    for (const d of changed) log('  changed        ' + d.file)
    for (const f of fresh) log((o.fresh.includes(f) ? '  new, approved  ' : '  new            ') + f)
    for (const d of removed) log('  removed        ' + d.file)
    const unapproved = fresh.filter((f) => !o.fresh.includes(f))
    const stale = o.fresh.filter((f) => !fresh.includes(f))
    if (stale.length) refuse('--new names something that is not new:\n  ' + stale.join('\n  '))

    // The private check reads every changed file, not only the new ones: a private rule can be pasted into an old one.
    const privateBlobs = new Set(sources.map((s) => s.blob))
    const privateLines = new Set(sources.flatMap((s) => longLines(git(root, 'cat-file', 'blob', s.blob))))
    const hits = []
    for (const d of diff) {
      if (d.status === 'D') continue
      const blob = copy.find((s) => s.file === d.file)?.blob || ''
      // Lines the public file already holds are public; only what this candidate adds counts.
      const before = d.status === 'A' ? new Set() : new Set(longLines(git(dest, 'show', main + ':' + d.file)))
      const shared = new Set(longLines(read(d.file)).filter((l) => privateLines.has(l) && !before.has(l)))
      if (privateBlobs.has(blob) || shared.size >= SHARED_LINES) hits.push(d.file)
    }
    if (hits.length) refuse('private code in:\n  ' + hits.join('\n  '))

    // The message and the branch name go public too: one private line or one private module's path is enough there.
    const modules = sources.map((s) => /(?:^|\/)(private\/[^/]+)$/.exec(s.file)?.[1]).filter((m) => m && !m.endsWith('.md'))
    if (longLines(said).some((l) => privateLines.has(l)) || modules.some((m) => said.includes(String(m)))) refuse('the message carries private code or names a private module')
    const deny = git(root, 'show', 'HEAD:scripts/public-deny.txt').split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).join('\n')
    if (!deny) refuse('the deny list is empty')
    if (denied(tmp, deny, said + '\n' + o.branch)) refuse('the message or the branch name matches the deny list')
    if (unapproved.length) refuse(unapproved.length + ' new name(s) above need --new <name> each')

    if (!o.push) { log('dry run: passed, nothing sent. Add --push to send it to ' + o.branch); return 0 }
    git(dest, 'push', '-q', '--no-verify', '--no-follow-tags', 'public', sha + ':refs/heads/' + o.branch)
    log('pushed ' + sha.slice(0, 8) + ' to ' + REPOSITORY + ' ' + o.branch)
    return 0
  } catch (e) {
    if (!(e instanceof Refused)) throw e
    log('refused: ' + e.message)
    return 1
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(run(process.argv.slice(2)))
