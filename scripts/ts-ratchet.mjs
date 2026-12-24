#!/usr/bin/env node
// @ts-check
// scripts/ts-ratchet.mjs: new modules are typed, and the old ones only move one way.
//
// Every JavaScript module under apps/, evm/ and scripts/ opts in to the type check with `// @ts-check`
// (scripts/typecheck.mjs), except the ones listed in scripts/ts-unchecked.txt: the ones without it when the ratchet
// started (owner, 22.12). A TypeScript module is typed by what it is and never on the list. Tests and fixtures are out
// of scope. The check fails when
//   - a module outside the list has no `// @ts-check`: a new module, or a typed one that lost the line;
//   - the list names a module that now has the line, or that is gone: take it off the list, so the line can never
//     quietly be dropped again and a deleted name cannot come back unchecked;
//   - the list is out of order or repeats a name;
//   - with --base <rev>: the list names a module that the list at <rev> did not. The list only shrinks; CI compares
//     with the parent of the commit it tests.
//
// Run: node scripts/ts-ratchet.mjs                 check, exit 1 on any problem
//      node scripts/ts-ratchet.mjs --base <rev>    the same, and the list may only have shrunk since <rev>
//      node scripts/ts-ratchet.mjs --shrink        print the names to take off the list
//      node scripts/ts-ratchet.mjs --shrink --write  take them off
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { ROOT, jsFiles, optsIn } from './typecheck.mjs'

export const BASELINE = 'scripts/ts-unchecked.txt'
export const SCOPE = ['apps', 'evm', 'scripts']

/**
 * Is this repository path a module the rule covers: not a test, not a fixture.
 * @param {string} p
 */
export const inScope = (p) => !/\.test\.[cm]?js$/.test(p) && !/(?:^|[/.-])fixtures?(?:[/.-]|$)/.test(p)

/**
 * The names a baseline file lists: one repository path per line; blank lines and # comments ignored.
 * @param {string} text
 * @returns {string[]}
 */
export const parseBaseline = (text) => text.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))

/**
 * The modules in scope that do not opt in.
 * @param {string} [root]
 * @returns {string[]}
 */
export function uncheckedModules (root = ROOT) {
  return jsFiles(root, SCOPE).filter(inScope).filter((p) => !optsIn(fs.readFileSync(path.join(root, p), 'utf8')))
}

/**
 * Compare the tree with the baseline.
 * @param {{ root?: string, baseline?: string[], base?: string[] | null }} [opts] base: the list at an earlier revision
 * @returns {{ unlisted: string[], stale: string[], disorder: string[], grown: string[] }}
 *   unlisted: modules with no `// @ts-check` that the list does not name; stale: names on the list to take off (the
 *   module has the line, or is gone); disorder: names out of order or repeated; grown: names the earlier list lacked
 */
export function ratchet (opts = {}) {
  const root = opts.root || ROOT
  const listed = opts.baseline || parseBaseline(fs.readFileSync(path.join(root, BASELINE), 'utf8'))
  const unchecked = uncheckedModules(root)
  const onList = new Set(listed)
  const isUnchecked = new Set(unchecked)
  /** @type {string[]} */
  const disorder = []
  for (let i = 1; i < listed.length; i++) if (listed[i] <= listed[i - 1]) disorder.push(listed[i])
  const before = opts.base ? new Set(opts.base) : null
  return {
    unlisted: unchecked.filter((p) => !onList.has(p)),
    stale: [...onList].filter((p) => !isUnchecked.has(p)).sort(),
    disorder,
    grown: before ? [...onList].filter((p) => !before.has(p)).sort() : [],
  }
}

/**
 * The baseline as it was at a revision, or null when that revision has none (the list's first commit).
 * @param {string} rev
 * @param {string} [root]
 * @returns {string[] | null}
 */
export function baselineAt (rev, root = ROOT) {
  const r = spawnSync('git', ['show', `${rev}:${BASELINE}`], { cwd: root, encoding: 'utf8' })
  if (r.status !== 0) {
    const known = spawnSync('git', ['rev-parse', '-q', '--verify', `${rev}^{commit}`], { cwd: root, encoding: 'utf8' })
    if (known.status !== 0) throw new Error(`${rev} is not a commit here (a shallow checkout needs fetch-depth: 2)`)
    return null
  }
  return parseBaseline(r.stdout)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2)
  if (argv.includes('--shrink')) {
    const { stale } = ratchet()
    if (!stale.length) { console.log(`nothing to take off ${BASELINE}`); process.exit(0) }
    console.log(`take off ${BASELINE} (the module has // @ts-check now, or is gone):\n${stale.map((p) => '  ' + p).join('\n')}`)
    if (argv.includes('--write')) {
      const drop = new Set(stale)
      const file = path.join(ROOT, BASELINE)
      const kept = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').split('\n').filter((l) => !drop.has(l.trim()))
      fs.writeFileSync(file, kept.join('\n'))
      console.log(`written: ${stale.length} taken off`)
    }
    process.exit(0)
  }
  const at = argv.indexOf('--base')
  const baseRev = at >= 0 ? argv[at + 1] : null
  if (at >= 0 && !baseRev) { console.error('--base needs a revision'); process.exit(2) }
  const base = baseRev ? baselineAt(baseRev) : null
  if (baseRev && !base) console.log(`${baseRev} has no ${BASELINE}: nothing to compare with`)
  const r = ratchet({ base })
  /** @type {[string[], string][]} */
  const problems = [
    [r.unlisted, 'has no // @ts-check on its first line: a new module starts typed (docs/CONTRIBUTING.md)'],
    [r.stale, `is on ${BASELINE} but has // @ts-check now, or is gone: take it off (node scripts/ts-ratchet.mjs --shrink --write)`],
    [r.disorder, `is out of order or repeated in ${BASELINE}`],
    [r.grown, `is on ${BASELINE} but was not on it at ${baseRev}: the list only shrinks`],
  ]
  let bad = 0
  for (const [list, why] of problems) for (const p of list) { bad++; console.log(`FAIL ${p} ${why}`) }
  if (!bad) console.log(`ok   every module under ${SCOPE.join('/, ')}/ has // @ts-check or is on ${BASELINE}`)
  process.exit(bad ? 1 : 0)
}
