// @ts-check
// scripts/private-checks.test.mjs: what is selected when the export leaves something out or changes it, on a synthetic
// tree with the export stood in for.
// Run: node scripts/private-checks.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { run } from './private-checks.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {boolean} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'private-checks-'))
const root = path.join(tmp, 'repo')
/** @param {string} rel @param {string} text */
const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text) }
/** @param {object} o */
const lock = (o) => JSON.stringify({ mutations: [], ...o }) + '\n'
const FILES = {
  'kept.mjs': 'kept\n',
  'kept.test.mjs': '// exported as is\n',
  'reads-tree.test.mjs': '// exported as is, about this tree\n',
  'ci.yml': 'private\n',
  'hidden/rule.mjs': 'rule\n',
  'elsewhere/rule.test.mjs': '// not exported, in a folder with no telling name\n',
  'changed.test.mjs': '// exported with other bytes\n',
  'names-file.test.mjs': '// reads ci.yml\n',
  'names-folder.test.mjs': '// reads every fragment in notes.d/\n',
  'notes.d/README.md': 'kept\n',
  'notes.d/one.md': 'folded\n',
  'stubs.d/a.md': 'stubbed\n',
  'names-stubbed-folder.test.mjs': '// mentions stubs.d/ only\n',
  'tests/locks/kept.mutations.json': lock({ target: 'kept.mjs', runner: ['node', 'kept.test.mjs'] }),
  'tests/locks/on-changed.mutations.json': lock({ target: 'ci.yml', runner: ['node', 'kept.test.mjs'] }),
  'tests/locks/on-removed-runner.mutations.json': lock({ target: 'kept.mjs', runner: ['node', 'elsewhere/rule.test.mjs'] }),
  'tests/locks/mutation-target.mutations.json': lock({ runner: ['node', 'kept.test.mjs'], mutations: [{ target: 'hidden/rule.mjs' }] }),
  'tests/locks/removed.mutations.json': lock({ target: 'kept.mjs', runner: ['node', 'kept.test.mjs'] })
}
for (const [f, t] of Object.entries(FILES)) write(f, t)
for (const args of [['init', '-q'], ['config', 'core.autocrlf', 'false'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'x']]) spawnSync('git', args, { cwd: root })

/** The export stood in for: a copy without some files and with others changed. @param {string[]} drop @param {string[]} change */
const exporting = (drop, change) => (/** @type {string} */ _root, /** @type {string} */ dest) => {
  for (const [f, t] of Object.entries(FILES)) {
    if (drop.includes(f)) continue
    const p = path.join(dest, f)
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, change.includes(f) ? t + 'public\n' : t)
  }
}
const usual = exporting(['hidden/rule.mjs', 'elsewhere/rule.test.mjs', 'notes.d/one.md', 'tests/locks/removed.mutations.json'], ['ci.yml', 'changed.test.mjs', 'stubs.d/a.md'])
/** @param {Parameters<typeof run>[1]} deps @param {string[]} [argv] @param {(args: string[]) => boolean} [verdict] */
const go = (deps, argv = [], verdict = () => true) => {
  /** @type {string[]} */
  const said = []
  /** @type {string[][]} */
  const ran = []
  const status = run(argv, { root, exportTree: usual, onThisTree: ['reads-tree.test.mjs'], log: (l) => said.push(l), exec: (_r, args) => { ran.push(args); return verdict(args) }, ...deps })
  return { status, said: said.join('\n'), ran }
}

{
  const r = go({})
  check('it passes when all it selected passes', r.status === 0, r.said)
  check('the suites: dropped or changed, exported ones that name such a file or folder, the ones about this tree, no other', JSON.stringify(r.ran[0]) === JSON.stringify(['scripts/run-tests.mjs', 'changed.test.mjs', 'elsewhere/rule.test.mjs', 'names-file.test.mjs', 'names-folder.test.mjs', 'reads-tree.test.mjs']), JSON.stringify(r.ran[0]))
  const locks = r.ran.slice(1).map((a) => a[1])
  check('the locks: dropped ones, and ones whose target, mutation target or runner the export drops or changes', JSON.stringify(locks) === JSON.stringify(['tests/locks/mutation-target.mutations.json', 'tests/locks/on-changed.mutations.json', 'tests/locks/on-removed-runner.mutations.json', 'tests/locks/removed.mutations.json']), JSON.stringify(locks))
  check('it prints how many of what it ran', /private checks: ran 5 suite\(s\), all passed; ran 4 lock\(s\), 4 held/.test(r.said), r.said)
}
{
  const r = go({ exportTree: exporting([], []), onThisTree: ['reads-tree.test.mjs'] })
  check('an export that leaves nothing out is red, whatever the fixed suites', r.status === 1 && /empty list/.test(r.said) && r.ran.length === 0, r.said)
  const noLocks = go({ exportTree: exporting([], ['changed.test.mjs']), onThisTree: [] })
  check('suites found and no lock at all is red too', noLocks.status === 1 && /1 suite\(s\) and 0 lock\(s\)/.test(noLocks.said), noLocks.said)
  const gone = go({ onThisTree: ['no-such.test.mjs'] })
  check('a fixed suite that is not in the tree is red', gone.status === 1 && /not in the tree/.test(gone.said), gone.said)
  const broken = go({ exportTree: () => { throw new Error('the export check failed') } })
  check('a failed export is red', broken.status === 1 && broken.ran.length === 0, broken.said)
}
{
  const s = go({}, [], (a) => a[0] !== 'scripts/run-tests.mjs')
  check('a red suite is red, and the locks still run', s.status === 1 && s.ran.length === 5, s.said)
  const l = go({}, [], (a) => !String(a[1]).includes('removed.mutations'))
  check('a lock that does not hold is red', l.status === 1 && /4 lock\(s\), 3 held/.test(l.said), l.said)
  const list = go({}, ['--list'])
  check('--list runs nothing', list.status === 0 && list.ran.length === 0, list.said)
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
