#!/usr/bin/env node
// scripts/release.mjs: cut a release in one command, so that cutting one is never the reason it is late
// (deployment/RELEASING.md; owner, 05.12).
//
//   node scripts/release.mjs 0.11.0 --summary "what shipped, in one line" [--guard 0.4.1] [--date 2026-12-07] [--dry-run]
//       package.json, package-lock.json and server.json take the version together; CHANGELOG.md's [Unreleased] and every
//       fragment in changelog.d/ become "## [0.11.0] - <date>" under a new empty [Unreleased], and the fragments are
//       deleted; README.md's release table gets the summary as a row. With
//       --guard, packages/proofofstock-guard takes its own version (package.json and VERSION in index.mjs) and its
//       shipped.json is written again. Prints what to do after the merge.
//   node scripts/release.mjs --guard-bump 0.4.2 [--dry-run]
//       the guard alone takes a new version, for a PR that changes a file npm ships (CI refuses that change otherwise).
//       Refused until a fragment in changelog.d/ (or CHANGELOG.md) has "- **Known limits, guard 0.4.2:** ..." (owner,
//       12.12: every guard release states what it does not protect against; "none new" is a statement). --guard too.
//   node scripts/release.mjs --notes 0.11.0
//       prints that version's CHANGELOG section, for the GitHub release's notes.
//   node scripts/release.mjs --fold-unreleased [--dry-run]
//       CHANGELOG.md with every fragment merged into [Unreleased], by the release's own rules; no version, no fragment
//       deleted, no other file. scripts/export-public.sh runs it in the exported tree, so the public changelog is
//       current after every deploy, and the next release's section is what [Unreleased] showed (owner, 20.12).
//       Idempotent: an entry [Unreleased] already holds word for word is not added again, here or by the release.
//   node scripts/release.mjs --guard-check
//       exit 1 when the files npm ships for the guard differ from what packages/proofofstock-guard/shipped.json
//       recorded for its version (the same check as packages/proofofstock-guard/shipped.test.mjs).
//
// Why fragments (changelog.d/README.md; owner, 09.12): every PR that wrote into [Unreleased] conflicted with every other
// one, and each conflict cost a merge of main and a full test run. A PR now adds its own file; only the release writes
// CHANGELOG.md.
//
// It refuses a version that is not above the current one, nothing to release ([Unreleased] and changelog.d/ both
// empty), a fragment it cannot read, and a release that leaves the guard's
// shipped files changed under an old guard version. It changes files only; it never commits, pushes or publishes.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const GUARD_DIR = 'packages/proofofstock-guard'
export const SHIPPED = GUARD_DIR + '/shipped.json'
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/
const DATE = /^\d{4}-\d{2}-\d{2}$/

/** a < b for plain x.y.z versions; null when either is not one. */
export function below (a, b) {
  const x = SEMVER.exec(String(a ?? '')), y = SEMVER.exec(String(b ?? ''))
  if (!x || !y) return null
  for (let i = 1; i <= 3; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) < Number(y[i])
  return false
}

/** sha256 of a text file with its line ends made \n, so a Windows checkout hashes as the tarball does. */
export const textHash = (buf) => crypto.createHash('sha256').update(buf.toString('utf8').replace(/\r\n/g, '\n')).digest('hex')

/** The files npm ships for the guard (package.json and its `files`), each with its hash; `over` replaces a file's text. */
export function guardFiles (root = ROOT, over = {}) {
  const read = (f) => (over[f] != null ? Buffer.from(over[f]) : fs.readFileSync(path.join(root, GUARD_DIR, f)))
  const pkg = JSON.parse(read('package.json').toString('utf8'))
  const out = {}
  // package.json goes out with every tarball whatever `files` says: its exports and engines are shipped behaviour too.
  for (const f of ['package.json', ...(pkg.files || [])]) out[f] = textHash(read(f))
  return { version: pkg.version, files: out }
}

/** The README release table with a row for this release after its last row; throws without a table. */
export function addReleaseRow (text, { version, date, summary }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const row = /^\| \d{4}-\d{2}-\d{2} \| \d+\.\d+\.\d+ \|/
  let last = -1
  lines.forEach((l, i) => { if (row.test(l)) last = i })
  if (last < 0) throw new Error('README.md has no release table')
  if (lines.some((l) => row.test(l) && l.split('|')[2].trim() === version)) throw new Error(`README.md already has a row for ${version}`)
  return [...lines.slice(0, last + 1), `| ${date} | ${version} | ${summary} |`, ...lines.slice(last + 1)].join('\n')
}

/** The guard's index.mjs with its VERSION constant set; throws when the constant is not found exactly once. */
export function setGuardVersion (text, version) {
  const re = /^export const VERSION = '\d+\.\d+\.\d+'$/m
  if ((text.match(new RegExp(re.source, 'gm')) || []).length !== 1) throw new Error("the guard's index.mjs has no single `export const VERSION = 'x.y.z'`")
  return text.replace(re, `export const VERSION = '${version}'`)
}

/**
 * Whether the guard's shipped files are still the ones recorded for its version. `{ ok, changed, version, recorded }`:
 * `changed` lists the files that differ, were added or are gone; a version that does not match the record is not ok.
 */
export function guardCheck (root = ROOT) {
  const now = guardFiles(root)
  let rec = null
  try { rec = JSON.parse(fs.readFileSync(path.join(root, SHIPPED), 'utf8')) } catch (_) { /* said below */ }
  if (!rec || !rec.files || typeof rec.files !== 'object') return { ok: false, changed: Object.keys(now.files), version: now.version, recorded: null }
  const names = new Set([...Object.keys(now.files), ...Object.keys(rec.files)])
  const changed = [...names].filter((f) => now.files[f] !== rec.files[f]).sort()
  return { ok: changed.length === 0 && rec.version === now.version, changed, version: now.version, recorded: rec.version ?? null }
}

/** Where a PR writes its changelog entry, one file per PR, collected by the release. */
export const FRAGMENTS = 'changelog.d'
/** The sections an entry may sit under, in the order a release prints them (Keep a Changelog's own order). */
export const SECTIONS = ['Added', 'Changed', 'Deprecated', 'Removed', 'Fixed', 'Security']

/** The fragment files: every .md in changelog.d/ but its README.md, sorted by name, so a release is the same everywhere. */
export function fragmentFiles (root = ROOT) {
  let names
  try { names = fs.readdirSync(path.join(root, FRAGMENTS)) } catch (e) { if (e.code === 'ENOENT') return []; throw e }
  return names.filter((f) => f.endsWith('.md') && f !== 'README.md' && fs.statSync(path.join(root, FRAGMENTS, f)).isFile()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

/**
 * The entries of a fragment (or of [Unreleased]'s body) by section: `{ Added: ['- one\n  more'], ... }`. An entry is a
 * "- " line and the indented lines under it; blank lines are dropped. Throws, naming the file, on anything else: a
 * heading that is not "### <section>", an entry before any heading, an unindented line that is no entry, or (unless
 * `empty`) no entry at all. A release never guesses at a fragment it cannot read.
 */
export function parseEntries (text, name, { empty = false } = {}) {
  const out = {}
  let sec = null, entry = null, n = 0
  for (const line of String(text ?? '').replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*$/.test(line)) continue
    const h = /^### (.+?)\s*$/.exec(line)
    if (h) {
      if (!SECTIONS.includes(h[1])) throw new Error(`${name}: "### ${h[1]}" is not a section (${SECTIONS.join(', ')})`)
      sec = h[1]; out[sec] = out[sec] || []; entry = null; continue
    }
    if (/^#/.test(line)) throw new Error(`${name}: only "### <section>" headings belong in an entry`)
    if (/^- /.test(line)) {
      if (!sec) throw new Error(`${name}: an entry before any "### <section>" heading`)
      entry = [line]; out[sec].push(entry); n++; continue
    }
    if (/^\s/.test(line) && entry) { entry.push(line.replace(/\s+$/, '')); continue }
    throw new Error(`${name}: a line that is neither "### <section>", "- entry" nor indented under an entry: ${line.slice(0, 60)}`)
  }
  if (!n && !empty) throw new Error(`${name}: holds no entries`)
  for (const k of Object.keys(out)) out[k] = out[k].map((e) => e.join('\n'))
  return out
}

/** The section of a version in a changelog text, without its heading; null when there is none. */
export function notesOf (changelog, version) {
  const lines = changelog.replace(/\r\n/g, '\n').split('\n')
  const at = lines.findIndex((l) => l.startsWith(`## [${version}]`))
  if (at < 0) return null
  let end = lines.findIndex((l, i) => i > at && /^## \[/.test(l))
  if (end < 0) end = lines.length
  return lines.slice(at + 1, end).join('\n').trim()
}

/**
 * The changelog with [Unreleased] and the fragments made into `version` of `date`, under a new empty [Unreleased].
 * `fragments` is `[{ name, text }]` in the order to print them. With none, [Unreleased] becomes the release as it is
 * written. With fragments, each section of SECTIONS gathers [Unreleased]'s entries first, then each fragment's in turn.
 * Throws when [Unreleased] is missing, when there is nothing to release, or on a fragment that cannot be read.
 */
export function cutChangelog (text, version, date, fragments = []) {
  const { lines, at, end, own } = unreleasedOf(text)
  if (lines.some((l) => l.startsWith(`## [${version}]`))) throw new Error(`CHANGELOG.md already has a section for ${version}`)
  if (!fragments.length) {
    if (!own.some((l) => /^- /.test(l))) throw new Error('[Unreleased] and changelog.d/ hold no entries: there is nothing to release')
    return [...lines.slice(0, at + 1), '', `## [${version}] - ${date}`, ...lines.slice(at + 1)].join('\n')
  }
  return [...lines.slice(0, at + 1), '', `## [${version}] - ${date}`, '', ...mergedBody(own, fragments), ...lines.slice(end)].join('\n')
}

/** The changelog's lines, where [Unreleased] starts and ends, and its body; throws when it has none. */
function unreleasedOf (text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n')
  const at = lines.findIndex((l) => /^## \[Unreleased\]\s*$/.test(l))
  if (at < 0) throw new Error('CHANGELOG.md has no ## [Unreleased] section')
  let end = lines.findIndex((l, i) => i > at && /^## \[/.test(l))
  if (end < 0) end = lines.length
  return { lines, at, end, own: lines.slice(at + 1, end) }
}

/**
 * [Unreleased]'s entries and every fragment's, merged by section in SECTIONS order: [Unreleased]'s first, then each
 * fragment's in the order given. The lines a release prints under its version heading, and the fold under [Unreleased].
 * A fragment's entry that [Unreleased] already holds word for word, in the same section, is not added again (outside
 * review of the fold, 20.12): a fold run in a tree that keeps its fragments, then a second fold or Monday's release,
 * would otherwise print every waiting entry twice. Folding is idempotent, and a release after a fold prints each once.
 */
function mergedBody (own, fragments) {
  const parts = [parseEntries(own.join('\n'), '[Unreleased]', { empty: true }), ...fragments.map((f) => parseEntries(f.text, `${FRAGMENTS}/${f.name}`))]
  const body = []
  for (const sec of SECTIONS) {
    const held = new Set(parts[0][sec] || [])
    const entries = [...(parts[0][sec] || []), ...parts.slice(1).flatMap((p) => (p[sec] || []).filter((e) => !held.has(e)))]
    if (entries.length) body.push(`### ${sec}`, ...entries, '')
  }
  return body
}

/**
 * The changelog as the public reads it between releases (owner, 20.12: "update it on every deploy"): every fragment
 * merged into [Unreleased] by the same rules a release uses, so the next release's section is exactly what [Unreleased]
 * showed. It cuts no version, deletes no fragment and touches no other file. With no fragment the text is returned as
 * it is (line ends made \n). Throws, naming the file, on a fragment the release could not collect.
 */
export function foldUnreleased (text, fragments = []) {
  const { lines, at, end, own } = unreleasedOf(text)
  if (!fragments.length) return lines.join('\n')
  return [...lines.slice(0, at + 1), '', ...mergedBody(own, fragments), ...lines.slice(end)].join('\n')
}

/** CHANGELOG.md of a tree with that tree's fragments folded into [Unreleased], and the fragment names it read. */
export function foldPlan (root = ROOT) {
  const read = (p) => fs.readFileSync(path.join(root, p), 'utf8')
  const frags = fragmentFiles(root)
  return { changelog: foldUnreleased(read('CHANGELOG.md'), frags.map((name) => ({ name, text: read(`${FRAGMENTS}/${name}`) }))), fragments: frags }
}

/** A JSON file's text with `set` applied, refusing a file that would not round-trip unchanged (hand formatting). */
function jsonEdit (text, set, name) {
  const j = JSON.parse(text)
  if (JSON.stringify(j, null, 2) + '\n' !== text.replace(/\r\n/g, '\n')) throw new Error(`${name} is not in the standard 2-space format; edit its version by hand`)
  set(j)
  return JSON.stringify(j, null, 2) + '\n'
}

/**
 * A JSON file's text with its top-level "version" (the one line at two spaces of indent) set, and nothing else touched,
 * so a hand-formatted file keeps its form. Checked by parsing: only `version` may differ afterwards.
 */
export function setVersionText (text, version, name) {
  const t = text.replace(/\r\n/g, '\n')
  const re = /^ {2}"version": "\d+\.\d+\.\d+"(,?)$/m
  if ((t.match(new RegExp(re.source, 'gm')) || []).length !== 1) throw new Error(`${name} has no single top-level "version": "x.y.z" line`)
  const out = t.replace(re, `  "version": "${version}"$1`)
  const a = JSON.parse(t), b = JSON.parse(out)
  if (b.version !== version || JSON.stringify({ ...a, version }) !== JSON.stringify(b)) throw new Error(`${name}: the version line is not the top-level version`)
  return out
}

/**
 * Plan a release: the new text of each file it changes, keyed by path; null for a file it deletes (a collected fragment). Throws with the reason a release is refused.
 * @param {{ version: string, guard?: string|null, date: string, summary: string, root?: string }} o
 */
export function plan ({ version, guard = null, date, summary, root = ROOT }) {
  const read = (p) => fs.readFileSync(path.join(root, p), 'utf8')
  if (!SEMVER.test(String(version))) throw new Error('the version must be x.y.z')
  if (!DATE.test(String(date))) throw new Error('the date must be YYYY-MM-DD')
  const line = String(summary ?? '').replace(/\s+/g, ' ').trim()
  if (!line || line.includes('|')) throw new Error('give --summary "what shipped, in one line" (no | in it), for the README table')
  const cur = JSON.parse(read('package.json')).version
  if (below(cur, version) !== true) throw new Error(`${version} is not above the current ${cur}`)
  const out = {}
  out['package.json'] = setVersionText(read('package.json'), version, 'package.json')
  if (fs.existsSync(path.join(root, 'package-lock.json'))) {
    out['package-lock.json'] = jsonEdit(read('package-lock.json'), (j) => { j.version = version; if (j.packages && j.packages['']) j.packages[''].version = version }, 'package-lock.json')
  }
  out['server.json'] = setVersionText(read('server.json'), version, 'server.json')
  const frags = fragmentFiles(root)
  out['CHANGELOG.md'] = cutChangelog(read('CHANGELOG.md'), version, date, frags.map((name) => ({ name, text: read(`${FRAGMENTS}/${name}`) })))
  // Collected, so gone in the same commit: a fragment left behind would be released a second time next Monday.
  for (const name of frags) out[`${FRAGMENTS}/${name}`] = null
  out['README.md'] = addReleaseRow(read('README.md'), { version, date, summary: line })
  const g = guardCheck(root)
  if (guard != null) Object.assign(out, guardPlan(guard, root))
  else if (!g.ok) throw new Error(`the guard's shipped files changed since ${g.recorded ?? 'no record'} (${g.changed.join(', ') || 'its version differs from the record'}): give --guard <x.y.z> above ${g.version}`)
  return out
}

/** The guard alone at a new version: its package.json, VERSION in index.mjs, and shipped.json recorded again. */
/**
 * The line that states a guard version's known limits (owner, 12.12: every guard release says what it does not protect
 * against): "- **Known limits, guard x.y.z:** ..." in a fragment of changelog.d/ or in CHANGELOG.md, with something after
 * the colon ("none new" is fine). Returns the line, or null.
 */
export function guardLimitsLine (guard, root = ROOT) {
  const re = new RegExp(`known limits,? guard ${String(guard).replace(/\./g, '\\.')}\\b[^:]*:\\**\\s*[^\\s*]`, 'i')
  const texts = fragmentFiles(root).map((f) => fs.readFileSync(path.join(root, FRAGMENTS, f), 'utf8'))
  try { texts.push(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')) } catch (_) {}
  for (const t of texts) for (const l of t.replace(/\r\n/g, '\n').split('\n')) if (re.test(l)) return l.trim()
  return null
}

export function guardPlan (guard, root = ROOT) {
  const read = (p) => fs.readFileSync(path.join(root, p), 'utf8')
  const g = guardCheck(root)
  if (!SEMVER.test(String(guard))) throw new Error('the guard version must be x.y.z')
  if (below(g.version, guard) !== true) throw new Error(`the guard's ${guard} is not above its current ${g.version}`)
  if (!guardLimitsLine(guard, root)) throw new Error(`no known limits for guard ${guard}: add "- **Known limits, guard ${guard}:** ..." (it may say none new) to its fragment in ${FRAGMENTS}/ first`)
  const pkg = setVersionText(read(GUARD_DIR + '/package.json'), guard, GUARD_DIR + '/package.json')
  const index = setGuardVersion(read(GUARD_DIR + '/index.mjs'), guard)
  return {
    [GUARD_DIR + '/package.json']: pkg,
    [GUARD_DIR + '/index.mjs']: index,
    [SHIPPED]: JSON.stringify({ version: guard, files: guardFiles(root, { 'package.json': pkg, 'index.mjs': index }).files }, null, 2) + '\n',
  }
}

/** What is left after the files: the steps of deployment/RELEASING.md with this release's names in them. */
export function after ({ version, guard, guardVersion = guard }) {
  return [
    `Release ${version}${guard ? ` with @proofofstock/guard ${guard}` : ''}: files changed, nothing committed.`,
    'Next (deployment/RELEASING.md):',
    `  1. a PR "Release ${version}" with these files and the deleted fragments (git add -A CHANGELOG.md ${FRAGMENTS}); the owner's go, merge, ship as usual;`,
    '  2. export the deployed commit to proofofstock/proof-of-stock;',
    `  3. node scripts/release.mjs --notes ${version} > notes.md && gh release create v${version} -R proofofstock/proof-of-stock --target main --title ${version} --notes-file notes.md`,
    '  4. the owner, on their own machine: scripts/mcp-registry-publish.sh',
    // The guard may have been bumped before this release, so the question is npm's version, not this run's flag.
    `  5. if npm's @proofofstock/guard (npm view @proofofstock/guard version) is below ${guardVersion ?? "the guard's package.json"}: gh workflow run publish-guard.yml -R proofofstock/proof-of-stock, then the owner releases the staged version on npmjs.com`,
    '  6. the weekly field sweep, read by a person, its output kept local: node scripts/stocks/live-field-sweep.mjs',
    // A model reads tools differently from the scripted agent npm test runs (owner, 15.12).
    '  7. if a tool or the instructions changed: give the agent tasks to a real model, and run node scripts/stocks/agent-task-check.mjs --origin https://proofofstock.com (RELEASING.md step 10)',
  ].join('\n')
}

export function run (argv, { root = ROOT, print = (s) => console.log(s), today = new Date().toISOString().slice(0, 10) } = {}) {
  const args = argv.slice()
  const opt = (name) => { const i = args.indexOf(name); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v ?? '' }
  if (args[0] === '--guard-check') {
    const g = guardCheck(root)
    print(g.ok ? `the guard's shipped files are the ones recorded for ${g.version}` : `the guard's shipped files changed since ${g.recorded ?? 'no record'} (${g.changed.join(', ') || 'its version differs from the record'}): bump it with node scripts/release.mjs <x.y.z> --guard <above ${g.version}>`)
    return g.ok ? 0 : 1
  }
  if (args[0] === '--guard-bump') {
    // A change to what npm ships, in its own PR: the guard takes a new version now, and npm's lag is then an alert.
    let files
    try { files = guardPlan(String(args[1] ?? ''), root) } catch (e) { print('refused: ' + e.message); return 2 }
    if (!args.includes('--dry-run')) for (const [p, t] of Object.entries(files)) fs.writeFileSync(path.join(root, p), t)
    print(`${args.includes('--dry-run') ? '(dry run) would change' : 'changed'}: ${Object.keys(files).join(', ')}. Add an entry in ${FRAGMENTS}/ (its README.md); after the merge and export, step 6 of deployment/RELEASING.md publishes it.`)
    return 0
  }
  if (args[0] === '--fold-unreleased') {
    // The public export runs this in the exported tree, so the public CHANGELOG.md is current after every deploy.
    let f
    try { f = foldPlan(root) } catch (e) { print('refused: ' + e.message); return 2 }
    const dryFold = args.includes('--dry-run')
    if (!dryFold) fs.writeFileSync(path.join(root, 'CHANGELOG.md'), f.changelog)
    print(`${dryFold ? '(dry run) would fold' : 'folded'} ${f.fragments.length} fragment(s) of ${FRAGMENTS}/ into CHANGELOG.md's [Unreleased]; no version cut, no fragment deleted`)
    return 0
  }
  if (args[0] === '--notes') {
    const n = notesOf(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'), String(args[1] ?? ''))
    if (n == null) { print(`CHANGELOG.md has no section for ${args[1]}`); return 2 }
    print(n); return 0
  }
  const dry = args.includes('--dry-run'); if (dry) args.splice(args.indexOf('--dry-run'), 1)
  const guard = opt('--guard'), date = opt('--date') || today, summary = opt('--summary')
  if (args.length !== 1) { print('usage: node scripts/release.mjs <x.y.z> --summary "one line" [--guard <x.y.z>] [--date YYYY-MM-DD] [--dry-run]'); return 2 }
  let files
  try { files = plan({ version: args[0], guard, date, summary, root }) } catch (e) { print('refused: ' + e.message); return 2 }
  if (!dry) for (const [p, t] of Object.entries(files)) { if (t === null) fs.rmSync(path.join(root, p)); else fs.writeFileSync(path.join(root, p), t) }
  const gone = Object.keys(files).filter((p) => files[p] === null)
  print((dry ? '(dry run) would change: ' : 'changed: ') + Object.keys(files).filter((p) => files[p] !== null).join(', ') + (gone.length ? `; ${dry ? 'would delete' : 'deleted'} ${gone.length} collected fragment(s) in ${FRAGMENTS}/` : ''))
  print(after({ version: args[0], guard, guardVersion: guard ?? guardCheck(root).version }))
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = run(process.argv.slice(2))
