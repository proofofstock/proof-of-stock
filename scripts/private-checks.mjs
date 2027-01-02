#!/usr/bin/env node
// @ts-check
// scripts/private-checks.mjs: the tests and locks that only this repository can run, for the short CI run of a pull
// request. The public candidate runs the exported tree with all its tests and locks; what is left is whatever the
// export leaves out or changes. That is found by building the export of HEAD and comparing it with the tree, file by
// file, never by folder names or a list of them:
//   - a suite (*.test.mjs) the export does not carry, or carries changed;
//   - a lock (tests/locks/*.mutations.json) the export does not carry or carries changed, or whose target or runner
//     file is one of those (the private ci.yml is not the public one, so the locks on it run here);
//   - an exported suite whose text names such a file, or a folder at least half of whose files the export removes: it
//     reads something that is not the same in the copy;
// plus the exported suites in ON_THIS_TREE, which read this tree and mean something else, or nothing, in the copy.
// An empty comparison is red: both kinds exist, and none found means the comparison broke, not that all is well.
//
// Run: node scripts/private-checks.mjs          export, compare, run, print how many of what ran
//      node scripts/private-checks.mjs --list   the same selection, nothing run
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Exported suites whose subject is the private tree. The public candidate passes them without looking at what they are
 * for, and the host deploy gate (a git archive: no .git) runs them only at merge, some of their checks skipped.
 */
export const ON_THIS_TREE = [
  'apps/private-rules-mark.test.mjs', // apps/private holds files only here
  'scripts/export-public.test.mjs', // what the export must drop exists only here; skipped without .git
  'scripts/glama-json.test.mjs', // the private .gitignore
  'scripts/run-locks.test.mjs', // the private workflow, and the private locks' lines
  'scripts/text-hygiene.test.mjs', // the files the export removes are read only here
  'scripts/workflows-free.test.mjs' // no private workflow may reach a billed runner
]

/** @param {Buffer} content the id git gives these bytes as a blob */
export const blobId = (content) => createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex')

/**
 * @param {string} root
 * @returns {Map<string, string>} every file of HEAD and its blob id
 */
export function trackedFiles (root) {
  const r = spawnSync('git', ['ls-tree', '-r', '-z', 'HEAD'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 })
  if (r.status !== 0) throw new Error('git ls-tree failed: ' + r.stderr)
  return new Map(r.stdout.split('\0').filter(Boolean).map((l) => {
    const tab = l.indexOf('\t')
    return [l.slice(tab + 1), l.slice(0, tab).split(' ')[2]]
  }))
}

/**
 * @param {Map<string, string>} tracked HEAD's files
 * @param {string} copy the folder the export built
 * @returns {Set<string>} the files of HEAD the copy does not have, or has with other bytes
 */
export function leftOut (tracked, copy) {
  /** @type {Set<string>} */
  const out = new Set()
  for (const [file, id] of tracked) {
    const p = path.join(copy, file)
    if (!fs.existsSync(p) || blobId(fs.readFileSync(p)) !== id) out.add(file)
  }
  return out
}

/**
 * What a suite would write to name something the export leaves out or changes: each such path, and each folder at
 * least half of whose files are removed (changelog.d/, the private folders), with its slash. A changed file does not
 * make its folder count: the stubbed docs would make every mention of docs/ a hit.
 * @param {Map<string, string>} tracked @param {Set<string>} out @param {Set<string>} removed
 * @returns {string[]}
 */
export function names (tracked, out, removed) {
  /** @type {Map<string, [number, number]>} */
  const folders = new Map()
  for (const file of tracked.keys()) {
    const dir = path.posix.dirname(file)
    const [gone, all] = folders.get(dir) || [0, 0]
    folders.set(dir, [gone + (removed.has(file) ? 1 : 0), all + 1])
  }
  return [...out, ...[...folders].filter(([dir, [gone, all]]) => dir !== '.' && gone * 2 >= all).map(([dir]) => dir + '/')]
}

/**
 * @param {Map<string, string>} tracked
 * @param {Set<string>} out from leftOut
 * @param {Set<string>} removed those of them the copy does not have at all
 * @param {(file: string) => string} read a file of the tree
 * @returns {{ suites: string[], locks: string[], naming: string[] }} what differs, and the exported suites naming it
 */
export function select (tracked, out, removed, read) {
  const files = [...tracked.keys()].sort()
  const suites = files.filter((f) => f.endsWith('.test.mjs') && out.has(f))
  const locks = files.filter((f) => {
    if (!/^tests\/locks\/[^/]+\.mutations\.json$/.test(f)) return false
    if (out.has(f)) return true
    const j = JSON.parse(read(f))
    return [j.target, ...(j.mutations || []).map((/** @type {{ target?: string }} */ m) => m.target), ...[].concat(j.runner || [])]
      .some((p) => out.has(String(p)))
  })
  const named = names(tracked, out, removed)
  const naming = files.filter((f) => f.endsWith('.test.mjs') && !out.has(f) && ((text) => named.some((n) => text.includes(n)))(read(f)))
  return { suites, locks, naming }
}

/** @param {string} root @param {string} dest build the export of HEAD there (its refusal checks run too) */
function exportCheck (root, dest) {
  const r = spawnSync('bash', ['scripts/export-public.sh', '--check', dest.split(path.sep).join('/'), 'HEAD'], { cwd: root, stdio: 'inherit' })
  if (r.status !== 0) throw new Error('the export check failed')
}

/** @param {string} root @param {string[]} args @returns {boolean} */
function node (root, args) {
  return spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' }).status === 0
}

/**
 * The parts a test replaces are parameters of this function only.
 * @param {string[]} argv
 * @param {{ root?: string, exportTree?: (root: string, dest: string) => void, exec?: (root: string, args: string[]) => boolean, onThisTree?: string[], log?: (line: string) => void }} [deps]
 * @returns {number} 0 when everything selected ran and passed
 */
export function run (argv, deps = {}) {
  const { root = ROOT, exportTree = exportCheck, exec = node, onThisTree = ON_THIS_TREE, log = console.log } = deps
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-private-'))
  let found, tracked
  try {
    const copy = path.join(tmp, 'copy')
    exportTree(root, copy)
    tracked = trackedFiles(root)
    const out = leftOut(tracked, copy)
    const removed = new Set([...out].filter((f) => !fs.existsSync(path.join(copy, f))))
    found = select(tracked, out, removed, (f) => fs.readFileSync(path.join(root, f), 'utf8'))
  } catch (e) {
    log('FAIL ' + (e instanceof Error ? e.message : String(e)))
    return 1
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
  if (!found.suites.length || !found.locks.length) {
    log(`FAIL the comparison with the export found ${found.suites.length} suite(s) and ${found.locks.length} lock(s): an empty list is a broken comparison`)
    return 1
  }
  const missing = onThisTree.filter((f) => !tracked.has(f))
  if (missing.length) { log('FAIL ON_THIS_TREE names a suite that is not in the tree: ' + missing.join(' ')); return 1 }
  const suites = [...new Set([...found.suites, ...found.naming, ...onThisTree])].sort()
  log(`left out or changed by the export: ${found.suites.length} suite(s), ${found.locks.length} lock(s); and ${suites.length - found.suites.length} exported suite(s) that name such a file or read this tree`)
  for (const f of suites) log('  suite ' + f)
  for (const f of found.locks) log('  lock  ' + f)
  if (argv.includes('--list')) return 0

  const suitesOk = exec(root, ['scripts/run-tests.mjs', ...suites])
  let held = 0
  for (const f of found.locks) if (exec(root, ['scripts/mutate-lock.mjs', 'tests/locks/' + f.slice('tests/locks/'.length)])) held++
  else log('FAIL ' + f)
  log(`private checks: ran ${suites.length} suite(s), ${suitesOk ? 'all passed' : 'NOT all passed'}; ran ${found.locks.length} lock(s), ${held} held`)
  return suitesOk && held === found.locks.length ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(run(process.argv.slice(2)))
