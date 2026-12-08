// scripts/release.test.mjs: cutting a release (scripts/release.mjs, deployment/RELEASING.md; owner, 05.12), and the
// guard's shipped files held to the version they were recorded for, so a change npm would ship can never wait behind
// an old version number where no registry check sees it.
//
// Run: node scripts/release.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { below, textHash, guardFiles, guardCheck, notesOf, cutChangelog, addReleaseRow, setGuardVersion, setVersionText, plan, run, after, SHIPPED, GUARD_DIR, ROOT } from './release.mjs'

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
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')
  const top = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version
  check('README.md\'s release table has a row for the version in package.json', new RegExp(`^\\| \\d{4}-\\d{2}-\\d{2} \\| ${top.replace(/\./g, '\\.')} \\|`, 'm').test(readme), top)
  const fileOf = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8')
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
  check('with --guard: package.json, VERSION and the record move together', run(['1.1.0', '--summary', 's', '--guard', '0.4.1', '--date', '2026-12-07'], { root: r, print: () => {} }) === 0 && JSON.parse(readIn(r, GUARD_DIR + '/package.json')).version === '0.4.1' && readIn(r, GUARD_DIR + '/index.mjs') === "export const VERSION = '0.4.1'\n" && guardCheck(r).ok && JSON.parse(readIn(r, SHIPPED)).version === '0.4.1')
  fs.appendFileSync(path.join(r, GUARD_DIR, 'index.mjs'), '// more\n')
  check('a later change is caught again', guardCheck(r).changed.join() === 'index.mjs')
  const added = repo('added'); const pk = JSON.parse(readIn(added, GUARD_DIR + '/package.json')); pk.files.push('extra.mjs'); fs.writeFileSync(path.join(added, GUARD_DIR, 'package.json'), j(pk)); fs.writeFileSync(path.join(added, GUARD_DIR, 'extra.mjs'), 'x\n')
  check('a file added to `files` (and package.json itself) is a change', JSON.stringify(guardCheck(added).changed) === JSON.stringify(['extra.mjs', 'package.json']))
  const solo = repo('solo', { guardReadme: 'changed\n' })
  const so = []
  check('--guard-bump moves the guard alone, and the lock is satisfied', run(['--guard-bump', '0.4.1'], { root: solo, print: (x) => so.push(x) }) === 0 && guardCheck(solo).ok && JSON.parse(readIn(solo, 'package.json')).version === '1.0.0' && /CHANGELOG/.test(so[0]))
  check('...and refuses a version not above, or none', run(['--guard-bump', '0.4.1'], { root: solo, print: () => {} }) === 2 && run(['--guard-bump'], { root: solo, print: () => {} }) === 2)
  const bare = repo('bare'); fs.rmSync(path.join(bare, SHIPPED))
  check('no record at all is not ok', guardCheck(bare).ok === false && guardCheck(bare).recorded === null)
  const ver = repo('ver'); fs.writeFileSync(path.join(ver, SHIPPED), j({ ...JSON.parse(readIn(ver, SHIPPED)), version: '0.3.9' }))
  check('a record for another version is not ok, even with the same files', guardCheck(ver).ok === false && guardCheck(ver).changed.length === 0)
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
