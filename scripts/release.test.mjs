// scripts/release.test.mjs: cutting a release (scripts/release.mjs, deployment/RELEASING.md; owner, 05.12), and the
// guard's shipped files held to the version they were recorded for, so a change npm would ship can never wait behind
// an old version number where no registry check sees it.
//
// Run: node scripts/release.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { below, textHash, guardFiles, guardCheck, notesOf, cutChangelog, addReleaseRow, setGuardVersion, setVersionText, plan, run, after, fragmentFiles, parseEntries, guardLimitsLine, foldUnreleased, foldPlan, SHIPPED, GUARD_DIR, ROOT, FRAGMENTS, SECTIONS } from './release.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const throws = (fn, re) => { try { fn(); return false } catch (e) { return re.test(e.message) } }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-release-'))
const j = (o) => JSON.stringify(o, null, 2) + '\n'

console.log('this repository: the guard\'s shipped files are the ones recorded for its version')
{
  const g = guardCheck()
  check('packages/proofofstock-guard/shipped.json matches every file npm ships, and the version. A change to one of them needs a new guard version: node scripts/release.mjs --guard-bump <x.y.z>', g.ok, JSON.stringify(g))
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, GUARD_DIR, 'package.json'), 'utf8'))
  const rec = JSON.parse(fs.readFileSync(path.join(ROOT, SHIPPED), 'utf8'))
  check('...the record covers package.json and every entry of `files`, nothing else', JSON.stringify(Object.keys(rec.files).sort()) === JSON.stringify(['package.json', ...pkg.files].sort()))
  const idx = fs.readFileSync(path.join(ROOT, GUARD_DIR, 'index.mjs'), 'utf8')
  check('...and VERSION in index.mjs is package.json\'s', idx.includes(`export const VERSION = '${pkg.version}'`))
  check('shipped.json is not itself shipped', !pkg.files.includes('shipped.json'))
  // Owner, 12.12: every guard release states what it does not protect against, in its fragment (or, once released, in
  // CHANGELOG.md). Holds however the version was moved, by --guard-bump or by hand.
  check(`the guard's ${pkg.version} states its known limits: "- **Known limits, guard ${pkg.version}:** ..." in changelog.d/ or CHANGELOG.md`, guardLimitsLine(pkg.version) != null)
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')
  const top = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version
  check('README.md\'s release table has a row for the version in package.json', new RegExp(`^\\| \\d{4}-\\d{2}-\\d{2} \\| ${top.replace(/\./g, '\\.')} \\|`, 'm').test(readme), top)
  const fileOf = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8')
  // A fragment the release cannot read would stop Monday's release; it stops the PR that adds it instead.
  const bad = []
  for (const f of fragmentFiles()) { try { parseEntries(fileOf(FRAGMENTS + '/' + f), FRAGMENTS + '/' + f) } catch (e) { bad.push(e.message) } }
  check('every fragment in changelog.d/ is one the release can collect: "### <section>" headings and "- " entries (changelog.d/README.md)', bad.length === 0, bad.join('; '))
  // With a fragment present the release reads [Unreleased] entry by entry too, so it must hold nothing but entries.
  const ul = fileOf('CHANGELOG.md').replace(/\r\n/g, '\n').split('\n'), ua = ul.findIndex((l) => /^## \[Unreleased\]\s*$/.test(l)), ue = ul.findIndex((l, i) => i > ua && /^## \[/.test(l))
  check('[Unreleased] in CHANGELOG.md reads as entries, so it can be released together with fragments', (() => { try { parseEntries(ul.slice(ua + 1, ue < 0 ? ul.length : ue).join('\n'), '[Unreleased]', { empty: true }); return true } catch (e) { return false } })())
  check('changelog.d/README.md is there, and is never collected', fs.existsSync(path.join(ROOT, FRAGMENTS, 'README.md')) && !fragmentFiles().includes('README.md'))
  check('this repository\'s versions can be bumped by the script: one top-level version line each, the lockfile in standard JSON', ['package.json', 'server.json', GUARD_DIR + '/package.json'].every((p) => JSON.parse(setVersionText(fileOf(p), '99.0.0', p)).version === '99.0.0') && (() => { const t = fileOf('package-lock.json').replace(/\r\n/g, '\n'); return j(JSON.parse(t)) === t })())
}

console.log('the pieces')
{
  check('versions compare by number', below('0.9.9', '0.10.0') === true && below('0.10.0', '0.10.0') === false && below('1.0.0', '0.99.0') === false && below('v1.0.0', '1.0.1') === null)
  check('a file hashes the same with CRLF or LF line ends', textHash(Buffer.from('a\r\nb\r\n')) === textHash(Buffer.from('a\nb\n')))
  const cl = '# Changelog\n\n## [Unreleased]\n\n### Added\n- one\n\n### Fixed\n- two\n\n## [1.0.0] - 2026-11-01\n\n- old\n'
  const cut = cutChangelog(cl, '1.1.0', '2026-12-07')
  check('[Unreleased] becomes the release under a new empty [Unreleased]', cut.includes('## [Unreleased]\n\n## [1.1.0] - 2026-12-07\n\n### Added\n- one') && cut.indexOf('## [1.1.0]') < cut.indexOf('## [1.0.0]'), cut)
  check('...and its notes are that section alone', notesOf(cut, '1.1.0') === '### Added\n- one\n\n### Fixed\n- two' && notesOf(cut, '1.0.0') === '- old' && notesOf(cut, '9.9.9') === null)
  check('an empty [Unreleased], none at all, or a version already there is refused', throws(() => cutChangelog('## [Unreleased]\n\n### Added\n\n## [1.0.0] - 2026-11-01\n', '1.1.0', '2026-12-07'), /no entries/) && throws(() => cutChangelog('## [1.0.0] - x\n', '1.1.0', 'd'), /no ## \[Unreleased\]/) && throws(() => cutChangelog(cl, '1.0.0', 'd'), /already has/))
  const rm = '# X\n\n| Date | Release | What shipped |\n|---|---|---|\n| 2026-11-01 | 1.0.0 | First |\n\nAfter.\n'
  const row = addReleaseRow(rm, { version: '1.1.0', date: '2026-12-07', summary: 'Second' })
  check('the README table gets a row after its last', row.includes('| 2026-11-01 | 1.0.0 | First |\n| 2026-12-07 | 1.1.0 | Second |\n\nAfter.'), row)
  check('...never twice, and never without a table', throws(() => addReleaseRow(row, { version: '1.1.0', date: 'd', summary: 's' }), /already has a row/) && throws(() => addReleaseRow('# none\n', { version: '1.1.0', date: 'd', summary: 's' }), /no release table/))
  check('the guard\'s VERSION constant is set, and only when it is there exactly once', setGuardVersion("x\nexport const VERSION = '0.4.0'\ny", '0.4.1') === "x\nexport const VERSION = '0.4.1'\ny" && throws(() => setGuardVersion('no constant', '1.0.0'), /single/))
  check('the steps after include the weekly field sweep, its output kept local', /node scripts\/stocks\/live-field-sweep\.mjs/.test(after({ version: '1.1.0', guardVersion: '0.4.1' })) && /kept local/.test(after({ version: '1.1.0', guardVersion: '0.4.1' })))
  check('the steps after name the release, and ask npm about the guard version even when this run did not bump it', /v1\.1\.0/.test(after({ version: '1.1.0', guardVersion: '0.4.1' })) && /below 0\.4\.1: gh workflow run publish-guard\.yml/.test(after({ version: '1.1.0', guardVersion: '0.4.1' })) && /below 0\.5\.0/.test(after({ version: '1.1.0', guard: '0.5.0' })))
}

// A repository of our shape in a temporary folder.
function repo (name, { unreleased = '- one\n', guardReadme = 'guard readme\n' } = {}) {
  const r = path.join(tmp, name)
  fs.mkdirSync(path.join(r, GUARD_DIR), { recursive: true })
  const w = (p, t) => fs.writeFileSync(path.join(r, p), t)
  w('package.json', j({ name: 'x', version: '1.0.0', private: true }))
  w('package-lock.json', j({ name: 'x', version: '1.0.0', lockfileVersion: 3, packages: { '': { name: 'x', version: '1.0.0' } } }))
  w('server.json', j({ name: 'xyz.example/x', version: '1.0.0', remotes: [{ type: 'streamable-http', url: 'https://example.com/mcp' }] }))
  w('CHANGELOG.md', `# Changelog\n\n## [Unreleased]\n\n### Added\n${unreleased}\n## [1.0.0] - 2026-11-01\n\n- first\n`)
  w('README.md', '# X\n\n| Date | Release | What shipped |\n|---|---|---|\n| 2026-11-01 | 1.0.0 | First |\n')
  w(GUARD_DIR + '/package.json', j({ name: '@x/guard', version: '0.4.0', files: ['index.mjs', 'README.md'] }))
  w(GUARD_DIR + '/index.mjs', "export const VERSION = '0.4.0'\n")
  w(GUARD_DIR + '/README.md', 'guard readme\n')
  w(SHIPPED, j({ version: '0.4.0', files: guardFiles(r).files }))
  if (guardReadme !== 'guard readme\n') w(GUARD_DIR + '/README.md', guardReadme)
  return r
}
const readIn = (r, p) => fs.readFileSync(path.join(r, p), 'utf8')
const fileOfRoot = (p) => readIn(ROOT, p)

console.log('a release, the guard untouched')
{
  const r = repo('plain')
  const files = plan({ version: '1.1.0', date: '2026-12-07', summary: 'Second  release', root: r })
  check('package.json, the lockfile (both places), server.json, the changelog and the README change; the guard does not', JSON.stringify(Object.keys(files).sort()) === JSON.stringify(['CHANGELOG.md', 'README.md', 'package-lock.json', 'package.json', 'server.json']) && JSON.parse(files['package-lock.json']).packages[''].version === '1.1.0' && JSON.parse(files['package-lock.json']).version === '1.1.0' && JSON.parse(files['server.json']).version === '1.1.0', Object.keys(files).join())
  check('...the README row carries the summary on one line', files['README.md'].includes('| 2026-12-07 | 1.1.0 | Second release |'))
  const out = []
  check('a dry run changes nothing', run(['1.1.0', '--summary', 'Second', '--date', '2026-12-07', '--dry-run'], { root: r, print: (s) => out.push(s) }) === 0 && JSON.parse(readIn(r, 'package.json')).version === '1.0.0' && /would change/.test(out[0]))
  check('a run writes them all', run(['1.1.0', '--summary', 'Second', '--date', '2026-12-07'], { root: r, print: () => {} }) === 0 && JSON.parse(readIn(r, 'package.json')).version === '1.1.0' && readIn(r, 'CHANGELOG.md').includes('## [1.1.0] - 2026-12-07') && guardCheck(r).ok)
  const p = []
  check('--notes prints the section for the GitHub release', run(['--notes', '1.1.0'], { root: r, print: (s) => p.push(s) }) === 0 && p.join('\n') === '### Added\n- one')
  const again = []
  check('the same version twice, or one not above, is refused and writes nothing', run(['1.1.0', '--summary', 's'], { root: r, print: (s) => again.push(s) }) === 2 && /not above/.test(again[0]) && run(['1.0.5', '--summary', 's'], { root: r, print: () => {} }) === 2)
}

console.log('what is refused')
{
  const r = repo('refuse')
  check('no summary, or one with a |', throws(() => plan({ version: '1.1.0', date: '2026-12-07', root: r }), /--summary/) && throws(() => plan({ version: '1.1.0', date: '2026-12-07', summary: 'a | b', root: r }), /--summary/))
  check('a bad version or date', throws(() => plan({ version: '1.1', date: '2026-12-07', summary: 's', root: r }), /x\.y\.z/) && throws(() => plan({ version: '1.1.0', date: '7.12', summary: 's', root: r }), /YYYY/))
  check('an empty [Unreleased]', throws(() => plan({ version: '1.1.0', date: '2026-12-07', summary: 's', root: repo('empty', { unreleased: '' }) }), /no entries/))
  const odd = repo('odd'); fs.writeFileSync(path.join(odd, 'server.json'), '{"name":"x","version":"1.0.0"}\n')
  check('a file whose version is not one top-level line is not guessed at', throws(() => plan({ version: '1.1.0', date: '2026-12-07', summary: 's', root: odd }), /server\.json has no single top-level/))
  const hand = '{\n  "name": "x",\n  "version": "1.0.0",\n  "keywords": ["a", "b"],\n  "nested": {\n    "version": "0.0.1"\n  }\n}\n'
  check('a hand-formatted file keeps its form; only the top-level version moves, never a nested one', setVersionText(hand, '1.1.0', 'p') === hand.replace('"version": "1.0.0"', '"version": "1.1.0"'))
  check('a version line that is not the top-level one is refused', throws(() => setVersionText('{\n  "name": "x",\n  "a": {\n  "version": "1.0.0"\n  }\n}\n', '2.0.0', 'p'), /not the top-level|no single/))
  const lockOdd = repo('lockodd'); fs.writeFileSync(path.join(lockOdd, 'package-lock.json'), '{"name":"x","version":"1.0.0"}\n')
  check('a lockfile not in npm\'s own format is not rewritten', throws(() => plan({ version: '1.1.0', date: '2026-12-07', summary: 's', root: lockOdd }), /package-lock\.json is not in the standard/))
  check('usage without exactly one version', run([], { root: r, print: () => {} }) === 2 && run(['1.1.0', '1.2.0', '--summary', 's'], { root: r, print: () => {} }) === 2)
}

console.log('the guard changed')
{
  const r = repo('guard', { guardReadme: 'guard readme, better\n' })
  const g = guardCheck(r)
  check('a shipped file changed under the same version is caught, by name', !g.ok && g.changed.join() === 'README.md' && g.version === '0.4.0' && g.recorded === '0.4.0', JSON.stringify(g))
  const out = []
  check('--guard-check says so and exits 1', run(['--guard-check'], { root: r, print: (s) => out.push(s) }) === 1 && /README\.md/.test(out[0]) && /--guard/.test(out[0]))
  check('a release that leaves it so is refused, asking for --guard', throws(() => plan({ version: '1.1.0', date: '2026-12-07', summary: 's', root: r }), /give --guard <x\.y\.z> above 0\.4\.0/))
  check('...as is a guard version not above its own', throws(() => plan({ version: '1.1.0', guard: '0.4.0', date: '2026-12-07', summary: 's', root: r }), /not above its current/))
  const limits = (root, v, text = 'none new.') => { fs.mkdirSync(path.join(root, FRAGMENTS), { recursive: true }); fs.writeFileSync(path.join(root, FRAGMENTS, 'guard.md'), `### Security\n- **Known limits, guard ${v}:** ${text}\n`) }
  check('a guard version with no known-limits line is refused', throws(() => plan({ version: '1.1.0', guard: '0.4.1', date: '2026-12-07', summary: 's', root: r }), /no known limits for guard 0\.4\.1/))
  limits(r, '0.4.0')
  check('...as is one whose line names another version', throws(() => plan({ version: '1.1.0', guard: '0.4.1', date: '2026-12-07', summary: 's', root: r }), /no known limits for guard 0\.4\.1/))
  limits(r, '0.4.1', '')
  check('...or says nothing after the colon', throws(() => plan({ version: '1.1.0', guard: '0.4.1', date: '2026-12-07', summary: 's', root: r }), /no known limits/))
  limits(r, '0.4.1')
  check('...and "none new" is a statement', guardLimitsLine('0.4.1', r) === '- **Known limits, guard 0.4.1:** none new.')
  check('with --guard: package.json, VERSION and the record move together', run(['1.1.0', '--summary', 's', '--guard', '0.4.1', '--date', '2026-12-07'], { root: r, print: () => {} }) === 0 && JSON.parse(readIn(r, GUARD_DIR + '/package.json')).version === '0.4.1' && readIn(r, GUARD_DIR + '/index.mjs') === "export const VERSION = '0.4.1'\n" && guardCheck(r).ok && JSON.parse(readIn(r, SHIPPED)).version === '0.4.1')
  fs.appendFileSync(path.join(r, GUARD_DIR, 'index.mjs'), '// more\n')
  check('a later change is caught again', guardCheck(r).changed.join() === 'index.mjs')
  const added = repo('added'); const pk = JSON.parse(readIn(added, GUARD_DIR + '/package.json')); pk.files.push('extra.mjs'); fs.writeFileSync(path.join(added, GUARD_DIR, 'package.json'), j(pk)); fs.writeFileSync(path.join(added, GUARD_DIR, 'extra.mjs'), 'x\n')
  check('a file added to `files` (and package.json itself) is a change', JSON.stringify(guardCheck(added).changed) === JSON.stringify(['extra.mjs', 'package.json']))
  const solo = repo('solo', { guardReadme: 'changed\n' })
  const so = []
  check('--guard-bump with no known-limits line is refused, and changes nothing', run(['--guard-bump', '0.4.1'], { root: solo, print: (x) => so.push(x) }) === 2 && /no known limits/.test(so.pop()) && JSON.parse(readIn(solo, GUARD_DIR + '/package.json')).version === '0.4.0')
  limits(solo, '0.4.1', 'an agent that can write the policy file can loosen it.')
  check('--guard-bump moves the guard alone, and the lock is satisfied', run(['--guard-bump', '0.4.1'], { root: solo, print: (x) => so.push(x) }) === 0 && guardCheck(solo).ok && JSON.parse(readIn(solo, 'package.json')).version === '1.0.0' && /changelog\.d\//.test(so[0]))
  check('...and refuses a version not above, or none', run(['--guard-bump', '0.4.1'], { root: solo, print: () => {} }) === 2 && run(['--guard-bump'], { root: solo, print: () => {} }) === 2)
  const bare = repo('bare'); fs.rmSync(path.join(bare, SHIPPED))
  check('no record at all is not ok', guardCheck(bare).ok === false && guardCheck(bare).recorded === null)
  const ver = repo('ver'); fs.writeFileSync(path.join(ver, SHIPPED), j({ ...JSON.parse(readIn(ver, SHIPPED)), version: '0.3.9' }))
  check('a record for another version is not ok, even with the same files', guardCheck(ver).ok === false && guardCheck(ver).changed.length === 0)
}

console.log('fragments: one file per PR in changelog.d/, collected by the release')
{
  check('the sections, in Keep a Changelog\'s order', SECTIONS.join() === 'Added,Changed,Deprecated,Removed,Fixed,Security')
  const e = parseEntries('### Fixed\n- one\n  more of one\n  - a sub-point\n\n- two\n### Added\n- three\n', 'f.md')
  check('a fragment reads as entries by section, an entry keeping its indented lines', JSON.stringify(e) === JSON.stringify({ Fixed: ['- one\n  more of one\n  - a sub-point', '- two'], Added: ['- three'] }), JSON.stringify(e))
  check('a fragment with CRLF line ends reads the same', JSON.stringify(parseEntries('### Added\r\n- x\r\n  y\r\n', 'f.md')) === JSON.stringify({ Added: ['- x\n  y'] }))
  check('what a release cannot place is refused, naming the file: an unknown section, an entry before a heading, a ## heading, a stray line, no entry', throws(() => parseEntries('### Improved\n- x\n', 'a.md'), /^a\.md: "### Improved" is not a section/) && throws(() => parseEntries('- x\n', 'b.md'), /^b\.md: an entry before/) && throws(() => parseEntries('## [1.0.0]\n### Added\n- x\n', 'c.md'), /^c\.md: only "### <section>"/) && throws(() => parseEntries('### Added\n- x\nstray\n', 'd.md'), /^d\.md: a line that is neither/) && throws(() => parseEntries('### Added\n', 'e.md'), /^e\.md: holds no entries/))
  const cl = '# Changelog\n\n## [Unreleased]\n\n### Fixed\n- own fix\n\n## [1.0.0] - 2026-11-01\n\n- old\n'
  const cut = cutChangelog(cl, '1.1.0', '2026-12-14', [{ name: 'a.md', text: '### Added\n- a added\n### Fixed\n- a fixed\n' }, { name: 'b.md', text: '### Fixed\n- b fixed\n  more\n### Security\n- b sec\n' }])
  const want = '# Changelog\n\n## [Unreleased]\n\n## [1.1.0] - 2026-12-14\n\n### Added\n- a added\n\n### Fixed\n- own fix\n- a fixed\n- b fixed\n  more\n\n### Security\n- b sec\n\n## [1.0.0] - 2026-11-01\n\n- old\n'
  check('the release section holds [Unreleased]\'s entries and every fragment\'s, by section in that order, [Unreleased]\'s first and then the fragments in the order given', cut === want, JSON.stringify(cut))
  check('...under a new empty [Unreleased], the older releases untouched', notesOf(cut, '1.0.0') === '- old' && /## \[Unreleased\]\n\n## \[1\.1\.0\]/.test(cut))
  check('fragments alone make a release when [Unreleased] is empty', notesOf(cutChangelog('## [Unreleased]\n\n## [1.0.0] - 2026-11-01\n', '1.1.0', 'd', [{ name: 'a.md', text: '### Added\n- a\n' }]), '1.1.0') === '### Added\n- a')
  check('an empty [Unreleased] and no fragment is still nothing to release', throws(() => cutChangelog('## [Unreleased]\n\n## [1.0.0] - 2026-11-01\n', '1.1.0', 'd', []), /nothing to release/))
  check('a fragment the release cannot read stops the release, by name', throws(() => cutChangelog(cl, '1.1.0', 'd', [{ name: 'bad.md', text: 'no heading\n' }]), /changelog\.d\/bad\.md/))

  const r = repo('fragments', { unreleased: '' })
  fs.mkdirSync(path.join(r, FRAGMENTS))
  const w = (f, t) => fs.writeFileSync(path.join(r, FRAGMENTS, f), t)
  // Written in an order that is not the name order, and README.md beside them.
  w('b-second.md', '### Fixed\n- second\n')
  w('README.md', '# How to write one\n\n- not an entry\n')
  w('a-first.md', '### Fixed\n- first\n### Added\n- first added\n')
  w('notes.txt', '- not a fragment\n')
  check('the fragments are the .md files but README.md, by name', fragmentFiles(r).join() === 'a-first.md,b-second.md')
  check('no changelog.d/ at all is no fragment, not an error', fragmentFiles(path.join(tmp, 'nowhere')).length === 0)
  const files = plan({ version: '1.1.0', date: '2026-12-14', summary: 's', root: r })
  check('the plan writes the collected section and deletes each fragment it collected, README.md and other files kept', files[FRAGMENTS + '/a-first.md'] === null && files[FRAGMENTS + '/b-second.md'] === null && !(FRAGMENTS + '/README.md' in files) && !(FRAGMENTS + '/notes.txt' in files), JSON.stringify(Object.keys(files)))
  check('...in name order, whatever order they were written in', notesOf(files['CHANGELOG.md'], '1.1.0') === '### Added\n- first added\n\n### Fixed\n- first\n- second', notesOf(files['CHANGELOG.md'], '1.1.0'))
  const dry = []
  check('a dry run deletes nothing and says what it would delete', run(['1.1.0', '--summary', 's', '--date', '2026-12-14', '--dry-run'], { root: r, print: (s) => dry.push(s) }) === 0 && fragmentFiles(r).length === 2 && /would delete 2 collected fragment/.test(dry[0]), dry[0])
  const out = []
  check('a run writes the release and deletes the fragments it collected', run(['1.1.0', '--summary', 's', '--date', '2026-12-14'], { root: r, print: (s) => out.push(s) }) === 0 && fragmentFiles(r).length === 0 && notesOf(readIn(r, 'CHANGELOG.md'), '1.1.0') === '### Added\n- first added\n\n### Fixed\n- first\n- second' && /deleted 2 collected fragment/.test(out[0]), out.join(' | '))
  check('...keeping README.md and anything that is not a fragment', fs.existsSync(path.join(r, FRAGMENTS, 'README.md')) && fs.existsSync(path.join(r, FRAGMENTS, 'notes.txt')))
  check('...so the next release has nothing to release again, and no entry twice', throws(() => plan({ version: '1.2.0', date: '2026-12-21', summary: 's', root: r }), /nothing to release/) && readIn(r, 'CHANGELOG.md').split('- first added').length === 2)
  const broken = repo('broken')
  fs.mkdirSync(path.join(broken, FRAGMENTS)); fs.writeFileSync(path.join(broken, FRAGMENTS, 'x.md'), '- no heading\n')
  const bo = []
  check('a broken fragment refuses the whole release and writes nothing', run(['1.1.0', '--summary', 's'], { root: broken, print: (s) => bo.push(s) }) === 2 && /changelog\.d\/x\.md/.test(bo[0]) && JSON.parse(readIn(broken, 'package.json')).version === '1.0.0' && fs.existsSync(path.join(broken, FRAGMENTS, 'x.md')))
}

// Owner, 20.12: the public CHANGELOG.md was weeks behind, because only Monday's release folded the fragments. The export
// now folds them into [Unreleased] on every deploy, and the release must then print exactly what [Unreleased] showed.
console.log('the fold: every fragment in [Unreleased], what the next release will print')
{
  const cl = '# Changelog\n\n## [Unreleased]\n\n### Fixed\n- own fix\n\n## [1.0.0] - 2026-11-01\n\n- old\n'
  const frags = [{ name: 'a.md', text: '### Added\n- a added\n### Fixed\n- a fixed\n' }, { name: 'b.md', text: '### Fixed\n- b fixed\n  more\n### Security\n- b sec\n' }]
  const fold = foldUnreleased(cl, frags)
  const want = '# Changelog\n\n## [Unreleased]\n\n### Added\n- a added\n\n### Fixed\n- own fix\n- a fixed\n- b fixed\n  more\n\n### Security\n- b sec\n\n## [1.0.0] - 2026-11-01\n\n- old\n'
  check('the fold merges every fragment into [Unreleased] by section, [Unreleased]\'s own first, no version cut, older releases untouched', fold === want, JSON.stringify(fold))
  check('with no fragment the fold is the changelog as it is, an empty [Unreleased] too (no error: an export after a release)', (() => { try { return foldUnreleased(cl) === cl && foldUnreleased('## [Unreleased]\n\n## [1.0.0] - d\n', []) === '## [Unreleased]\n\n## [1.0.0] - d\n' && foldUnreleased(cl.replace(/\n/g, '\r\n')) === cl } catch (_) { return false } })())
  check('the fold refuses what the release refuses: no [Unreleased], a fragment it cannot read (by name)', throws(() => foldUnreleased('## [1.0.0] - d\n', frags), /no ## \[Unreleased\]/) && throws(() => foldUnreleased(cl, [{ name: 'bad.md', text: 'no heading\n' }]), /changelog\.d\/bad\.md/))
  // Outside review of the fold, 20.12: a fold in a tree that keeps its fragments (the private checkout, by hand) must
  // not make a second fold or Monday's release print every waiting entry twice.
  check('folding twice is folding once: an entry [Unreleased] already holds is not added again', foldUnreleased(fold, frags) === fold, JSON.stringify(foldUnreleased(fold, frags)))
  check('a release cut after a fold prints each entry once, the same section as without the fold', notesOf(cutChangelog(fold, '1.1.0', 'd', frags), '1.1.0') === notesOf(cutChangelog(cl, '1.1.0', 'd', frags), '1.1.0') && cutChangelog(fold, '1.1.0', 'd', frags).split('- a fixed').length === 2)
  check('...while an entry new to [Unreleased] is still added, and a near copy (other words, other section) is not taken for it', (() => { const f2 = foldUnreleased(fold, [...frags, { name: 'c.md', text: '### Fixed\n- c new\n- a fixed, again\n### Added\n- a fixed\n' }]); return /- b sec\n/.test(f2) && notesOf(f2, 'Unreleased') === '### Added\n- a added\n- a fixed\n\n### Fixed\n- own fix\n- a fixed\n- b fixed\n  more\n- c new\n- a fixed, again\n\n### Security\n- b sec' })())
  // The equality the owner relies on: the release's section is the fold's [Unreleased], word for word, and the release
  // is the fold with the version heading put under [Unreleased]. Checked on synthetic cases and on this repository.
  const same = (text, fs_) => {
    const c = cutChangelog(text, '99.0.0', '2026-12-21', fs_), f = foldUnreleased(text, fs_)
    return notesOf(c, '99.0.0') === notesOf(f, 'Unreleased') && c === f.replace(/^## \[Unreleased\]$/m, '## [Unreleased]\n\n## [99.0.0] - 2026-12-21')
  }
  check('the release\'s section equals the fold\'s [Unreleased], with fragments, with fragments alone, and with [Unreleased] alone', same(cl, frags) && same('## [Unreleased]\n\n## [1.0.0] - 2026-11-01\n', [frags[0]]) && same(cl, []) && same('# C\n\n## [Unreleased]\n\n### Added\n- x\n', frags))
  const fp = foldPlan()
  const real = fileOfRoot('CHANGELOG.md')
  check('...and on this repository\'s own CHANGELOG.md and changelog.d/, as the next release would cut them', (() => { if (!fp.fragments.length && !notesOf(real, 'Unreleased').trim()) return true /* just after a release: nothing waits, nothing to cut */; try { return same(real, fp.fragments.map((name) => ({ name, text: fileOfRoot(FRAGMENTS + '/' + name) }))) } catch (e) { return false } })())
  check('...every fragment\'s entries in the folded [Unreleased]', fp.fragments.every((name) => Object.values(parseEntries(fileOfRoot(FRAGMENTS + '/' + name), name)).flat().every((e) => notesOf(fp.changelog, 'Unreleased').includes(e))))
  check('...and folding this repository a second time changes nothing', (() => { try { return foldUnreleased(fp.changelog, fp.fragments.map((name) => ({ name, text: fileOfRoot(FRAGMENTS + '/' + name) }))) === fp.changelog } catch (e) { return false } })())

  const r = repo('fold')
  fs.mkdirSync(path.join(r, FRAGMENTS))
  fs.writeFileSync(path.join(r, FRAGMENTS, 'b.md'), '### Fixed\n- b\n')
  fs.writeFileSync(path.join(r, FRAGMENTS, 'a.md'), '### Fixed\n- a\n')
  fs.writeFileSync(path.join(r, FRAGMENTS, 'README.md'), '- not an entry\n')
  const before = { pkg: readIn(r, 'package.json'), cl: readIn(r, 'CHANGELOG.md') }
  const dry = []
  check('--fold-unreleased --dry-run writes nothing', run(['--fold-unreleased', '--dry-run'], { root: r, print: (s) => dry.push(s) }) === 0 && readIn(r, 'CHANGELOG.md') === before.cl && /would fold 2 fragment/.test(dry[0]), dry[0])
  const out = []
  check('--fold-unreleased writes CHANGELOG.md alone: the fragments in [Unreleased] in name order, every fragment kept, no version anywhere', run(['--fold-unreleased'], { root: r, print: (s) => out.push(s) }) === 0 && notesOf(readIn(r, 'CHANGELOG.md'), 'Unreleased') === '### Added\n- one\n\n### Fixed\n- a\n- b' && fragmentFiles(r).join() === 'a.md,b.md' && fs.existsSync(path.join(r, FRAGMENTS, 'README.md')) && readIn(r, 'package.json') === before.pkg && !/## \[1\.1\.0\]/.test(readIn(r, 'CHANGELOG.md')), out.join(' | ') + ' ' + JSON.stringify(readIn(r, 'CHANGELOG.md')))
  const once = readIn(r, 'CHANGELOG.md')
  check('--fold-unreleased run a second time in a tree that keeps its fragments changes nothing', run(['--fold-unreleased'], { root: r, print: () => {} }) === 0 && readIn(r, 'CHANGELOG.md') === once && notesOf(once, 'Unreleased').split('- a\n').length === 2)
  const r2 = repo('fold-broken')
  const cl2 = readIn(r2, 'CHANGELOG.md')
  fs.mkdirSync(path.join(r2, FRAGMENTS)); fs.writeFileSync(path.join(r2, FRAGMENTS, 'x.md'), '- no heading\n')
  const bo = []
  check('a fragment it cannot read refuses the fold, naming it, and writes nothing', run(['--fold-unreleased'], { root: r2, print: (s) => bo.push(s) }) === 2 && /^refused: changelog\.d\/x\.md:/.test(bo[0]) && readIn(r2, 'CHANGELOG.md') === cl2, bo[0])
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
