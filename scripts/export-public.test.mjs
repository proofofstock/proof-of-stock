// scripts/export-public.test.mjs: the dry run of the public export (`export-public.sh --check`) passes on this tree and
// refuses a planted hit: a deny-listed string in a file, in a file name, an internal-looking doc with no stub, a workflow
// on a self-hosted runner. The deny list is read from the exported commit, not the working tree. On a hit the output
// names files and never the matched text.
//
// Everything happens in a temp clone of this repository; the real deny list is never read or printed here. The planted
// marker is a synthetic pattern added to the clone's deny list, built at runtime so this file itself never matches it.
//
// Run: node scripts/export-public.test.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { billedJobs } from './lib/workflows-free.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  failures.push(line); console.log(line)
}

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
// The export works on a git checkout. A release on the host is a `git archive` with no .git (scripts/deploy.sh runs the
// tests there as its gate): nothing to export from, so this suite says so and passes. CI and a developer's checkout run it.
if (!fs.existsSync(path.join(ROOT, '.git'))) {
  console.log('  skip not a git checkout (a release built from git archive): the export is checked in CI')
  console.log('\n0 passed, 0 failed')
  process.exit(0)
}
// The public copy has no deny list (the export removes it). The suite still runs there: its clone gets a deny list of
// the synthetic marker alone, which is all the checks below plant and look for. A skip here once left the public CI's
// lock on this file green with the code broken (09.12).
const HAS_DENY = fs.existsSync(path.join(ROOT, 'scripts/public-deny.txt'))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'export-check-'))
const repo = path.join(tmp, 'repo')
const ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' }
const git = (...args) => {
  const r = spawnSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd: repo, env: ENV, encoding: 'utf8' })
  if (r.status !== 0) throw new Error('git ' + args.join(' ') + ': ' + r.stderr)
  return r.stdout.trim()
}
let n = 0
const dryRun = (...rest) => {
  const dest = path.join(tmp, 'out' + n++)
  const r = spawnSync('bash', ['scripts/export-public.sh', '--check', dest, ...rest], { cwd: repo, env: ENV, encoding: 'utf8' })
  return { dest, status: r.status, out: (r.stdout || '') + (r.stderr || '') }
}
const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text) }
const commit = (msg) => { git('add', '-A'); git('commit', '-q', '-m', msg); return git('rev-parse', 'HEAD') }

const MARKER = ['zq', 'planted', 'marker', '7f3a'].join('-')
// A changelog fragment in the shape changelog.d/README.md gives it.
const FRAGMENT = '### Fixed\n- a changelog fragment\n'
const DENY = 'scripts/public-deny.txt'
const OWN_FRAGMENT = 'changelog.d/zz-export-fold-check.md'
// The company logos (apps/stocks-logos.mjs): in the private repository only.
const LOGOS = 'apps/stocks-web/logos'
// The lock on the private workflow's closing run: in the private repository only (the public workflow has no closing run).
const CLOSING_LOCK = 'tests/locks/ci-closing-run.mutations.json'
// And the lock of the weight table's cutting, which cannot go red in the public copy (export-public.sh, 30.12).
const CUT_LOCK = 'tests/locks/export-lock-weights.mutations.json'
// Newer detection rules and collectors (owner, 30.12): in the private repository only. The planted names are built at
// runtime, so this file, which is exported, never names one itself.
const PRIV = (area, name) => [area, 'private', name].join('/')
const PRIVATE_LOCK = 'tests/locks/zz-private-rule.mutations.json'
// Which articles wait for code they describe (apps/stocks-articles.mjs): the export leaves those out.
const GATE = 'apps/stocks-articles-gate.mjs'

try {
  // A temp clone of the committed tree, with this working tree's export script (so the script under test is this one).
  const c = spawnSync('git', ['-c', 'core.autocrlf=false', 'clone', '-q', ROOT, repo], { env: ENV, encoding: 'utf8' })
  if (c.status !== 0) throw new Error('clone: ' + c.stderr)
  fs.copyFileSync(path.join(ROOT, 'scripts/export-public.sh'), path.join(repo, 'scripts/export-public.sh'))
  // The export folds the changelog with the exported revision's own release script: this working tree's, too.
  fs.copyFileSync(path.join(ROOT, 'scripts/release.mjs'), path.join(repo, 'scripts/release.mjs'))
  // The articles gate the export asks: this working tree's, too.
  if (fs.existsSync(path.join(ROOT, GATE))) fs.copyFileSync(path.join(ROOT, GATE), path.join(repo, GATE))
  const realDeny = HAS_DENY ? fs.readFileSync(path.join(repo, DENY), 'utf8') : '# the public copy: the synthetic pattern only\n'
  write(DENY, realDeny.replace(/\n?$/, '\n') + MARKER + '\n')
  // A fragment of the clone's own, so the fold is seen at work whatever the tree holds: none right after a release, and
  // none in the public copy, where the export has folded them already.
  write(OWN_FRAGMENT, '### Added\n- a synthetic entry of the export test\n')
  // The public copy has no logos folder: plant one, so the check that the export drops it means something there too.
  if (!fs.existsSync(path.join(repo, LOGOS))) write(LOGOS + '/synthetic.txt', 'a planted logo\n')
  write(PRIV('apps', 'zz-rule.mjs'), 'export const rule = 1\n')
  write(PRIV('apps', 'zz-rule.test.mjs'), 'process.exit(0)\n')
  write(PRIV('scripts', 'zz-collect.mjs'), 'export const collect = 1\n')
  write(PRIVATE_LOCK, JSON.stringify({ target: PRIV('apps', 'zz-rule.mjs'), runner: ['node', PRIV('apps', 'zz-rule.test.mjs')], mutations: [] }) + '\n')
  const base = commit('test: base with a synthetic deny pattern')

  console.log('the tree as it is')
  {
    const r = dryRun()
    check('the dry run passes', r.status === 0, r.out.slice(-400))
    check('it stops before git init', !fs.existsSync(path.join(r.dest, '.git')))
    check('the deny list is not exported', !fs.existsSync(path.join(r.dest, DENY)))
    check('the company logos are not exported, and the export says nothing of the folder it dropped', !fs.existsSync(path.join(r.dest, LOGOS)) && !r.out.includes(LOGOS))
    check('the private rules and collectors are not exported, their tests and lock neither', !fs.existsSync(path.join(r.dest, 'apps/private')) && !fs.existsSync(path.join(r.dest, 'scripts/private')) && !fs.existsSync(path.join(r.dest, PRIVATE_LOCK)))
    // The deploy ships `git archive` (scripts/ship.sh): the folders must be in it.
    const shipped = spawnSync('git', ['archive', '--format=tar', 'HEAD', 'apps/private', 'scripts/private'], { cwd: repo, maxBuffer: 1 << 26 })
    check('...while the archive a deploy ships carries them', shipped.status === 0 && shipped.stdout.includes(PRIV('apps', 'zz-rule.mjs')) && shipped.stdout.includes(PRIV('scripts', 'zz-collect.mjs')))
    // Every mutation of every exported lock must find its line in the exported tree (run-locks.test runs there): the
    // closing-run lock names lines only the private workflow has.
    check('the closing-run lock of the private workflow is not exported', !fs.existsSync(path.join(r.dest, CLOSING_LOCK)))
    const weighed = Object.keys(JSON.parse(fs.readFileSync(path.join(r.dest, 'scripts/lock-weights.json'), 'utf8')).lock_s)
    const gone = weighed.filter((k) => !fs.existsSync(path.join(r.dest, 'tests/locks', k)))
    check('...and the exported weight table names only locks that are exported', weighed.length > 100 && gone.length === 0, gone.join(', '))
    const pubCi = fs.readFileSync(path.join(r.dest, '.github/workflows/ci.yml'), 'utf8')
    const strayLocks = fs.readdirSync(path.join(r.dest, 'tests/locks')).filter((f) => f.endsWith('.mutations.json')).filter((f) => {
      const j = JSON.parse(fs.readFileSync(path.join(r.dest, 'tests/locks', f), 'utf8'))
      return (j.mutations || []).some((m) => (m.target || j.target) === '.github/workflows/ci.yml' && !pubCi.replace(/\r\n/g, '\n').includes(String(m.find)))
    })
    check('...and every exported lock on the CI file finds its lines in the public workflow', strayLocks.length === 0, strayLocks.join(', '))
    const ci = fs.readFileSync(path.join(r.dest, '.github/workflows/ci.yml'), 'utf8')
    // A tag can be moved to other code; a commit cannot. Both CIs name every action by its commit.
    const usesOf = (y) => [...y.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)].map((m) => m[1])
    const wfs = (dir) => fs.readdirSync(path.join(dir, '.github/workflows')).filter((f) => /\.ya?ml$/.test(f)).map((f) => fs.readFileSync(path.join(dir, '.github/workflows', f), 'utf8'))
    const all = [...wfs(r.dest), ...wfs(repo)].flatMap(usesOf)
    check('every action in every workflow, public and private, is pinned to a commit', all.length >= 6 && all.every((u) => /@[0-9a-f]{40}$/.test(u)), JSON.stringify(all.filter((u) => !/@[0-9a-f]{40}$/.test(u))))
    // The Scorecard badge reads what this workflow publishes. Its publishing API refuses a workflow outside a narrow
    // shape, and a write token here would be the very thing Scorecard marks down.
    const sc = fs.readFileSync(path.join(r.dest, '.github/workflows/scorecard.yml'), 'utf8')
    check('the Scorecard workflow publishes from the public repository only, read-only, with no extra actions',
      /publish_results: true/.test(sc) && /^permissions: read-all$/m.test(sc) && /if: github\.repository == 'proofofstock\/proof-of-stock'/.test(sc) &&
      !/:\s*write/.test(sc.replace(/id-token: write/, '')) && !/^env:/m.test(sc) &&
      usesOf(sc).every((u) => /^(actions\/checkout|ossf\/scorecard-action)@/.test(u)))
    const cq = fs.readFileSync(path.join(r.dest, '.github/workflows/codeql.yml'), 'utf8')
    check('CodeQL runs in the public repository only, on hosted runners, writing nothing but its findings',
      /if: github\.repository == 'proofofstock\/proof-of-stock'/.test(cq) && /runs-on: ubuntu-latest/.test(cq) &&
      /^permissions: read-all$/m.test(cq) && !/:\s*write/.test(cq.replace(/security-events: write/, '')))
    // Dependabot's pull requests would run new package versions' install scripts on whatever runner the CI uses: the
    // public copy's hosted one, never the private repository's own.
    const dep = path.join(r.dest, '.github/dependabot.yml')
    check('Dependabot watches actions and npm in the public copy, and is absent from the private repository',
      fs.existsSync(dep) && /package-ecosystem: github-actions/.test(fs.readFileSync(dep, 'utf8')) && /package-ecosystem: npm/.test(fs.readFileSync(dep, 'utf8')) &&
      // In the public copy the clone is of the public tree, which carries it: only the private repository must not.
      (!HAS_DENY || !fs.existsSync(path.join(repo, '.github/dependabot.yml'))))
    // CodeQL's init and analyze must move together: one pull request per ecosystem, never one per action.
    check('...grouping every update of an ecosystem into one pull request', (fs.readFileSync(dep, 'utf8').match(/patterns: \['\*'\]/g) || []).length === 2)
    // Every workflow of the copy, on a standard runner: a larger one is billed in a public repository too (B244).
    const billed = fs.readdirSync(path.join(r.dest, '.github/workflows')).filter((f) => /\.ya?ml$/.test(f))
      .flatMap((f) => billedJobs(fs.readFileSync(path.join(r.dest, '.github/workflows', f), 'utf8'), { exported: true }).map((p) => f + ': ' + p))
    check('every workflow of the public copy runs on a standard hosted runner', billed.length === 0, billed.join('; '))
    check('the public CI runs on hosted runners', /runs-on: ubuntu-latest/.test(ci) && !/self-hosted/i.test(ci))
    // The public CI runs the same lock shards as the private one: a shard list that drifted would drop locks there.
    const shardList = (y) => (y.match(/shard: \[[^\]]*\]/g) || []).join()
    check('the public CI runs the tests and the private CI\'s lock shards', /\n      - run: npm test\n/.test(ci) && /npm run locks -- --shard \$\{\{ matrix\.shard \}\}/.test(ci) &&
      shardList(ci) !== '' && shardList(ci) === shardList(fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8')))
    // The private .gitignore is a map of what is worth taking (owner, 24.11): the public one is plain patterns only.
    const ign = fs.readFileSync(path.join(r.dest, '.gitignore'), 'utf8')
    const privIgn = fs.readFileSync(path.join(repo, '.gitignore'), 'utf8')
    check('the public .gitignore is plain patterns: no comment, no host path, no money path, no claim', !/^#/m.test(ign) && !/\/etc\/|x402|glama|claim/i.test(ign) && /^node_modules\/$/m.test(ign) && /^\.env$/m.test(ign) && /^\*\.key$/m.test(ign) && /^data\/$/m.test(ign) && (!HAS_DENY || ign !== privIgn))
    for (const f of ['docs/stocks-truth-layer-tz.md', 'docs/stocks-passport-agent.md', 'docs/list-locks-tz.md', 'docs/agent-test-tz.md', 'docs/domain-move-tz.md']) {
      const p = path.join(r.dest, f)
      check(f + ' is the stub', !fs.existsSync(p) || /^# Internal\n\nThis page is internal design notes/.test(fs.readFileSync(p, 'utf8')))
    }
    check('a public tutorial whose name ends in -agent is not taken for an internal doc', fs.existsSync(path.join(r.dest, 'docs/tutorials/connect-an-agent.md')))
  }

  console.log('articles that wait for code')
  if (fs.existsSync(path.join(repo, GATE))) {
    // Two synthetic articles: one that waits for the code a listed token's answer carries, one that waits for nothing.
    const GATED = 'apps/articles/zz-export-gated.md', OPEN = 'apps/articles/zz-export-open.md'
    const art = (slug, req) => `---\nslug: ${slug}\nh1: "A synthetic piece"\ntitle: "A synthetic piece · Proof of Stock"\ndescription: "A synthetic article of the export test, long enough to be one."\npublished: 2030-01-01\nupdated: 2030-01-01\n${req ? `requires: ${req}\n` : ''}---\n\nA synthetic text.\n`
    const CODES = 'evm/core/stocks/answer-codes.mjs'
    const src = fs.readFileSync(path.join(repo, CODES), 'utf8')
    const openHere = /issuer_listed: 'check_before_buy'/.test(src)
    write(GATED, art('zz-export-gated', 'listed-asks-check-before-buy')); write(OPEN, art('zz-export-open'))
    commit('test: a gated and an open article')
    const a = dryRun()
    check(`the waiting article is exported exactly when its gate is open in the exported tree, the other one always (gate ${openHere ? 'open' : 'closed'})`, a.status === 0 && fs.existsSync(path.join(a.dest, GATED)) === openHere && fs.existsSync(path.join(a.dest, OPEN)), a.out.slice(-300))
    // The other state, by the one line the gate reads.
    write(CODES, openHere ? src.replace("issuer_listed: 'check_before_buy'", "issuer_listed: 'buy_ok'") : src.replace("issuer_listed: 'buy_ok'", "issuer_listed: 'check_before_buy'"))
    commit('test: the gate the other way')
    const b = dryRun()
    check(`the waiting article is exported exactly when its gate is open in the exported tree, the other one always (gate ${openHere ? 'closed' : 'open'})`, b.status === 0 && fs.existsSync(path.join(b.dest, GATED)) === !openHere && fs.existsSync(path.join(b.dest, OPEN)), b.out.slice(-300))
    write(CODES, src); fs.rmSync(path.join(repo, GATED)); fs.rmSync(path.join(repo, OPEN))
    commit('test: back to the base')
    // A gate that cannot run stops the export: every article let through would publish the waiting ones.
    const gateSrc = fs.readFileSync(path.join(repo, GATE), 'utf8')
    write(GATE, '#!/usr/bin/env node\nprocess.exit(3)\n')
    commit('test: a gate that fails')
    const c = dryRun()
    check('a gate that fails stops the export, saying so', c.status !== 0 && /articles gate did not run/.test(c.out), `${c.status} ${c.out.slice(-200)}`)
    write(GATE, gateSrc)
    commit('test: the gate back')
  } else console.log('  skip the tree has no articles gate')

  // The public commit is made by `git add -A` under the public .gitignore. A pattern there that drops a file of the tree
  // (the denylist decisions log is a .jsonl, public by design) leaves it out of the public repository, and every test
  // there that reads it fails. So a real export is made here and its commit compared with the tree, file by file.
  console.log('the public commit carries every file of the tree')
  {
    const dest = path.join(tmp, 'real')
    // Given relative to the clone: on Windows a path that starts with a drive letter is taken by tar for a remote host.
    const r = spawnSync('bash', ['scripts/export-public.sh', path.relative(repo, dest).split(path.sep).join('/')], { cwd: repo, env: ENV, encoding: 'utf8' })
    check('a real export finishes', r.status === 0, ((r.stdout || '') + (r.stderr || '')).slice(-400))
    const ls = spawnSync('git', ['-C', dest, 'ls-files', '-z'], { encoding: 'utf8' })
    const committed = new Set((ls.stdout || '').split('\0').filter(Boolean))
    // The changelog fragments are a planned absence too: their text is folded into CHANGELOG.md (owner, 20.12).
    const isFragment = (f) => /^changelog\.d\/[^/]+\.md$/.test(f) && f !== 'changelog.d/README.md'
    const all = git('ls-tree', '-r', '-z', '--name-only', 'HEAD').split('\0').filter(Boolean)
    // So are the articles whose gate is closed in this tree (apps/stocks-articles-gate.mjs), named by that gate.
    const gated = fs.existsSync(path.join(repo, GATE)) ? new Set((spawnSync(process.execPath, [GATE, '--closed', 'apps/articles'], { cwd: repo, encoding: 'utf8' }).stdout || '').split(/\r?\n/).filter(Boolean)) : new Set()
    // A lock that breaks or runs a private module leaves with it (the export's own rule).
    const ofPrivate = (f) => /^tests\/locks\/.+\.mutations\.json$/.test(f) && ((j) => [j.target, ...[].concat(j.runner || [])].some((p) => /^(apps|scripts)\/private\//.test(String(p))))(JSON.parse(git('show', 'HEAD:' + f)))
    const tree = all.filter((f) => f !== DENY && f !== CLOSING_LOCK && f !== CUT_LOCK && f !== PRIVATE_LOCK && !ofPrivate(f) && !/^(apps|scripts)\/private\//.test(f) && !f.startsWith(LOGOS + '/') && !isFragment(f) && !gated.has(f))
    check('the private tree carries the logos the export drops, and the public commit none of them',
      all.some((f) => f.startsWith(LOGOS + '/')) && ![...committed].some((f) => f.startsWith(LOGOS + '/')))
    const lost = tree.filter((f) => !committed.has(f))
    check('every file of the tree is in the public commit, the denylist decisions log among them',
      tree.length > 100 && lost.length === 0 && committed.has('denylist/decisions.jsonl'), lost.slice(0, 10).join(', '))
    console.log('the public changelog is current: every fragment folded into [Unreleased], the fragments left out')
    const frags = all.filter(isFragment)
    const leaked = [...committed].filter(isFragment)
    check('no changelog fragment is in the public commit, and changelog.d/README.md is', leaked.length === 0 && committed.has('changelog.d/README.md'), leaked.slice(0, 5).join(', '))
    const { foldPlan, notesOf } = await import(pathToFileURL(path.join(repo, 'scripts/release.mjs')).href)
    const want = foldPlan(repo).changelog
    const got = fs.readFileSync(path.join(dest, 'CHANGELOG.md'), 'utf8')
    const notesOfUnreleased = (t) => notesOf(t, 'Unreleased') || ''
    check('the public CHANGELOG.md is the fold of the tree\'s CHANGELOG.md and its fragments, as the next release would print them', got === want && frags.includes(OWN_FRAGMENT) && /^- a synthetic entry of the export test$/m.test(notesOfUnreleased(got)), `${frags.length} fragments; ${got.length} vs ${want.length} chars`)
  }

  console.log('an exported file that names a private module')
  {
    const forms = {
      'apps/zz-static.mjs': `import { rule } from './${['private', 'zz-rule.mjs'].join('/')}'\n`,
      'scripts/stocks/zz-dynamic.mjs': `await import('../${['private', 'zz-collect.mjs'].join('/')}')\n`,
      'deployment/zz-unit.txt': `ExecStart=/usr/bin/node ${PRIV('scripts', 'zz-collect.mjs')}\n`,
    }
    for (const [f, t] of Object.entries(forms)) write(f, t)
    commit('name private modules')
    const r = dryRun()
    check('refuses a static import, a dynamic import and a command that names one', r.status === 1 && Object.keys(forms).every((f) => r.out.includes(f)), r.out.slice(-600))
    git('reset', '-q', '--hard', base)
  }
  {
    write('apps/zz-optional.mjs', "import { loadPrivate } from '../scripts/lib/optional-private.mjs'\nexport const rules = await loadPrivate('apps', 'zz-rule.mjs')\n")
    commit('optional load')
    const r = dryRun()
    check('the optional loader passes the export', r.status === 0, r.out.slice(-400))
    const load = async (dir) => (await import(pathToFileURL(path.join(ROOT, 'scripts/lib/optional-private.mjs')).href)).loadPrivate('apps', 'zz-rule.mjs', dir)
    check('...giving the module where the file is, and null in the public copy', (await load(repo))?.rule === 1 && (await load(r.dest)) === null)
    git('reset', '-q', '--hard', base)
  }

  console.log('a deny-listed string in a file')
  {
    write('apps/planted.txt', 'before ' + MARKER + ' after\n')
    commit('plant in contents')
    // The working tree's deny list loses the pattern; the commit's list still has it, and that is the one that counts.
    write(DENY, realDeny)
    const r = dryRun()
    check('refuses', r.status === 1, r.out.slice(-400))
    check('names the file', r.out.includes('apps/planted.txt'))
    check('never prints the matched text', !r.out.includes(MARKER))
    check('stops before git init', !fs.existsSync(path.join(r.dest, '.git')))
    check('an older commit given as <rev> is checked instead, and passes', dryRun(base).status === 0)
    git('reset', '-q', '--hard', base)
  }

  console.log('a deny-listed string in a file name')
  {
    write('docs/' + MARKER + '.md', 'nothing to see\n')
    commit('plant in a name')
    const r = dryRun()
    check('refuses', r.status === 1, r.out.slice(-400))
    check('prints the path with the name redacted', r.out.includes('docs/<redacted>'))
    check('never prints the matched text', !r.out.includes(MARKER))
    git('reset', '-q', '--hard', base)
  }

  console.log('a new internal-looking doc without a stub')
  {
    write('docs/pricing-tz.md', '# design notes\n')
    write('docs/HANDOFF-x.md', '# hand-over\n')
    commit('new internal docs')
    const r = dryRun()
    check('refuses', r.status === 1, r.out.slice(-400))
    check('names both docs', r.out.includes('docs/pricing-tz.md') && r.out.includes('docs/HANDOFF-x.md'))
    git('reset', '-q', '--hard', base)
  }

  console.log('an internal note by its whole name, in any folder, as text or a page (outside audit, 08.12)')
  {
    const notes = ['notes/audit-triage.txt', 'docs/ops/release-handover.md', 'docs/how-to/pricing-notes.html', 'apps/handoff-0812.md']
    for (const f of notes) write(f, 'internal\n')
    write('docs/how-to/check-your-agent.md', '# a public how-to whose name ends in -agent\n')
    commit('internal notes by name')
    const r = dryRun()
    check('refuses', r.status === 1, r.out.slice(-400))
    check('names each of them', notes.every((f) => r.out.includes(f)), r.out.slice(-600))
    check('...and not a public how-to whose name ends in -agent', !r.out.includes('docs/how-to/check-your-agent.md'))
    git('reset', '-q', '--hard', base)
  }

  console.log('instruction files by name in any case; only a changelog fragment named agent-* is exempt (15.12)')
  {
    const internal = ['AGENTS.md', 'docs/AGENT-METHOD.md', 'apps/CLAUDE.md', 'docs/agents.md', 'HANDOFF-1512.md',
      'docs/Claude-rules.md', 'docs/Agent-handbook.md', 'notes/agents-setup.md', 'changelog.d/sub/agent-x.md']
    for (const f of internal) write(f, 'internal\n')
    write('changelog.d/agent-test-store-room.md', FRAGMENT)
    commit('instruction files')
    const r = dryRun()
    check('refuses', r.status === 1, r.out.slice(-400))
    check('names each instruction file, mixed case and suffixed ones too', internal.every((f) => r.out.includes(f)), r.out.slice(-900))
    check('...and not a changelog fragment whose name starts with agent-', !r.out.includes('changelog.d/agent-test-store-room.md'), r.out.slice(-600))
    git('reset', '-q', '--hard', base)
  }
  {
    write('changelog.d/agent-test-store-room.md', FRAGMENT)
    commit('agent- fragment alone')
    const r = dryRun()
    check('a changelog fragment whose name starts with agent- alone is not refused as internal', !/internal-looking/.test(r.out), r.out.slice(-600))
    git('reset', '-q', '--hard', base)
  }

  // The exemption is by name and by shape (outside review of #547, 15.12). An agent-* file in changelog.d/ that is no
  // fragment, and every name off the exempt ones (no hyphen, capitals), are refused whatever they hold.
  console.log('the changelog exemption: a fragment by name and by shape')
  {
    const notFragments = {
      'changelog.d/agent-rules.md': '# Agent rules\n\nAlways do X.\n',
      'changelog.d/claude-notes.md': '- an entry with no section heading\n',
      'changelog.d/handoff-1512.md': '### Fixed\n- an entry\n\n## Next steps\n- more\n',
      'changelog.d/agents-x.md': '### Notes\n- a heading that is no section\n',
      'changelog.d/claude-y.md': '### Fixed\nfree text under the heading\n',
      'changelog.d/agent-z.md': '### Fixed\n',
    }
    const byName = { 'changelog.d/Claude-x.md': FRAGMENT, 'changelog.d/agentnotes.md': FRAGMENT }
    for (const [f, t] of Object.entries({ ...notFragments, ...byName })) write(f, t)
    write('changelog.d/claude-fix-1512.md', '### Fixed\n- **A fix** (15.12). What it means,\n  continued on an indented line.\n  - a sub-point\n\n### Security\n- another entry\n')
    commit('changelog boundary')
    const r = dryRun()
    check('refuses', r.status === 1, r.out.slice(-400))
    check('an agent-/claude-/handoff- file in changelog.d that is no fragment is refused: a heading that is no section, no heading, free text, no entry', Object.keys(notFragments).every((f) => r.out.includes(f)), r.out.slice(-900))
    check('a name that drops the hyphen (agentnotes.md) is refused, though shaped as a fragment', r.out.includes('changelog.d/agentnotes.md'), r.out.slice(-900))
    check('...and so is a name in capitals (Claude-x.md): the exempt names are lower case', r.out.includes('changelog.d/Claude-x.md'), r.out.slice(-900))
    check('...while a fragment with two sections, indented lines and a sub-point passes', !r.out.includes('changelog.d/claude-fix-1512.md'), r.out.slice(-600))
    git('reset', '-q', '--hard', base)
  }
  // One at a time: on a file system that ignores case (Windows, macOS) the two names are one file.
  for (const f of ['changelog.d/AGENTS.md', 'changelog.d/agents.md']) {
    write(f, FRAGMENT)
    commit('instruction file ' + f)
    const r = dryRun()
    check(`${f} is refused, though shaped as a fragment: no hyphen, no exemption`, r.status === 1 && r.out.includes(f), r.out.slice(-600))
    git('reset', '-q', '--hard', base)
  }

  console.log('a changelog fragment the release cannot read')
  {
    // The stray line is no deny-listed word, so only the refusal's own rule (name only, no contents) keeps it out.
    write('changelog.d/zz-broken.md', '### Fixed\nqq81 stray words of the fragment\n')
    commit('broken fragment')
    const r = dryRun()
    check('refuses, as Monday\'s release would', r.status === 1 && /CHANGELOG\.md could not be folded/.test(r.out), r.out.slice(-400))
    check('names the fragment and never prints its contents', r.out.includes('changelog.d/zz-broken.md') && !r.out.includes('qq81'), r.out.slice(-400))
    git('reset', '-q', '--hard', base)
  }

  console.log('a workflow on a self-hosted runner')
  {
    write('.github/workflows/extra.yml', 'jobs:\n  x:\n    runs-on: [self-hosted]\n')
    commit('extra workflow')
    const r = dryRun()
    check('refuses', r.status === 1, r.out.slice(-400))
    check('says why', /self-hosted runner/.test(r.out))
    git('reset', '-q', '--hard', base)
  }

  console.log('nothing to check against')
  {
    write(DENY, '# only a comment\n')
    commit('empty deny list')
    const r = dryRun()
    check('an empty deny list is a refusal, not a pass', r.status === 1, r.out.slice(-400))
    git('reset', '-q', '--hard', base)
  }

  console.log('a non-empty destination')
  {
    const dest = path.join(tmp, 'busy'); fs.mkdirSync(dest); fs.writeFileSync(path.join(dest, 'x'), 'x')
    const r = spawnSync('bash', ['scripts/export-public.sh', '--check', dest], { cwd: repo, env: ENV, encoding: 'utf8' })
    check('is refused', r.status === 2)
  }

  // 16.11: "--check HEAD" reads as "work in ./HEAD", so it made a directory of that name holding the whole tree, in
  // the repository root, where the next "git add -A" committed it. The directory comes first and the revision second;
  // a first argument that names a commit is a mistake rather than a place to work.
  console.log('a revision where the directory goes')
  {
    const run = (...args) => spawnSync('bash', ['scripts/export-public.sh', ...args], { cwd: repo, env: ENV, encoding: 'utf8' })
    const r = run('--check', 'HEAD')
    check('is refused, and nothing of that name is made', r.status === 2 && !fs.existsSync(path.join(repo, 'HEAD')), String(r.status))
    check('...and the refusal says how to ask for that revision instead', /first argument after --check is the directory/.test(r.stderr) && /--check '' HEAD/.test(r.stderr), (r.stderr || '').slice(0, 120))
    const ok = run('--check', '', base)
    check('...which is a way that works, and leaves nothing behind', ok.status === 0 && !fs.existsSync(path.join(repo, base)), ok.stderr.slice(-200))
    // A directory that exists is a directory, whatever it is called: the refusal must not get in the way of one.
    fs.mkdirSync(path.join(tmp, 'HEAD'))
    const named = spawnSync('bash', ['scripts/export-public.sh', '--check', path.join(tmp, 'HEAD')], { cwd: repo, env: ENV, encoding: 'utf8' })
    check('...and a directory that already exists is still allowed to be the one, whatever its name', named.status === 0, named.stderr.slice(-200))
  }
} catch (e) {
  failed++; failures.push('  FAIL ' + e.message); console.log('  FAIL ' + e.message)
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
