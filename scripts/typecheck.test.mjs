// @ts-check
// scripts/typecheck.test.mjs: the type check of every opted-in file, and the ratchet that keeps new modules typed.
//
// The type check needs the devDependency typescript: without it that part says SKIP, unless POS_TYPES_TEST=required
// (CI). The deploy gate installs without dev dependencies and skips it. This is the suite's one tsc run: a suite of a
// typed module checks that its module opts in, and this checks that every opted-in file passes.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { optsIn, ignoredPaths, jsFiles, typedFiles, isBrowserScript, tscPath, typecheck, runTsc, ROOT } from './typecheck.mjs'
import { ratchet, inScope, parseBaseline, uncheckedModules, BASELINE } from './ts-ratchet.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + String(detail) : ''); failures.push(l); console.log(l)
}

/**
 * A throwaway tree of files, removed by the caller.
 * @param {Record<string, string>} files
 */
const tree = (files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-ratchet-'))
  for (const [p, text] of Object.entries(files)) {
    fs.mkdirSync(path.join(dir, path.dirname(p)), { recursive: true })
    fs.writeFileSync(path.join(dir, p), text)
  }
  return dir
}

console.log('the marker')
check('// @ts-check on the first line opts in', optsIn('// @ts-check\nexport const a = 1\n'))
check('...on the second after a shebang too, and with Windows line ends', optsIn('#!/usr/bin/env node\r\n// @ts-check\r\nx\n') && optsIn('\uFEFF// @ts-check\n'))
check('anywhere else it does not: lower down, in a string, after code, or spelled otherwise', !optsIn('// a\n// @ts-check\n') && !optsIn("const s = '// @ts-check'\n") && !optsIn('x; // @ts-check\n') && !optsIn('//@ts-check\n') && !optsIn('// @ts-nocheck\n') && !optsIn('// @ts-check'))
check('a // @ts-nocheck in the opening comments undoes it: tsc would report nothing', !optsIn('// @ts-check\n// @ts-nocheck\nx\n') && !optsIn('// @ts-check\n// a\n\n/* b\n * @ts-nocheck\n */\nx\n') && !optsIn('#!/usr/bin/env node\n// @ts-check\n// @ts-nocheck\n'))
check('...in any letter case, as tsc reads it, and past whitespace tsc skips', !optsIn('// @ts-check\n// @TS-NOCHECK\nx\n') && !optsIn('// @ts-check\n/* @Ts-NoCheck */\nx\n') && !optsIn('// @ts-check\n\u0085\u200B// @ts-nocheck\nx\n'))
check('...past the first code it is only a word: the file stays opted in', optsIn("// @ts-check\n// a\nconst s = '// @ts-nocheck'\n// @ts-nocheck\n"))

console.log('the scan')
{
  const none = tree({ 'apps/a.mjs': 'x\n' })
  /** @type {number | string} */
  let n = -1
  try { n = ignoredPaths(none).size } catch (e) { n = String(e) } finally { fs.rmSync(none, { recursive: true, force: true }) }
  check('a tree with no .gitignore ignores nothing, and the scan still runs', n === 0, n)
}
{
  const dir = tree({
    'apps/a.mjs': '// @ts-check\n', 'apps/b.mjs': 'x\n', 'apps/b.test.mjs': 'x\n', 'apps/c.fixture.mjs': 'x\n', 'apps/d-fixture.mjs': 'x\n',
    'apps/stocks-web/page.js': '// @ts-check\n', 'apps/stocks-web/old.js': 'x\n', 'apps/notes.md': '// @ts-check\n',
    'evm/core/e.cjs': 'x\n', 'scripts/s.mjs': '#!/usr/bin/env node\n// @ts-check\n', 'scripts/node_modules/n.mjs': 'x\n', 'scripts/.cache/h.mjs': 'x\n',
    'tests/fixtures/bad.mjs': '// @ts-check\nconst n: number = 1\n', 'packages/p/q.mjs': '// @ts-check\n', 'docs/z.mjs': 'x\n',
    'evm/core/typed.ts': 'export const t: number = 1\n', 'packages/p/index.d.ts': 'export {}\n', 'apps/stocks-web/sw.js': '// @ts-check\n',
  })
  try {
    check('every .mjs, .js and .cjs file, none in node_modules or a dot-directory', JSON.stringify(jsFiles(dir, ['apps', 'evm', 'scripts'])) === JSON.stringify(['apps/a.mjs', 'apps/b.mjs', 'apps/b.test.mjs', 'apps/c.fixture.mjs', 'apps/d-fixture.mjs', 'apps/stocks-web/old.js', 'apps/stocks-web/page.js', 'apps/stocks-web/sw.js', 'evm/core/e.cjs', 'scripts/s.mjs']), jsFiles(dir, ['apps', 'evm', 'scripts']))
    const t = typedFiles(dir)
    check('the typed files are found anywhere but tests/fixtures, a TypeScript module always, a .d.ts never, browser scripts in their own group, the service worker refused', JSON.stringify(t) === JSON.stringify({ node: ['apps/a.mjs', 'evm/core/typed.ts', 'packages/p/q.mjs', 'scripts/s.mjs'], browser: ['apps/stocks-web/page.js'], unchecked: ['apps/stocks-web/sw.js'] }), JSON.stringify(t))
    check('the ratchet covers the JavaScript of apps/, evm/ and scripts/ less tests and fixtures: a TypeScript module is typed', JSON.stringify(uncheckedModules(dir)) === JSON.stringify(['apps/b.mjs', 'apps/stocks-web/old.js', 'evm/core/e.cjs']), uncheckedModules(dir))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  check('a test or a fixture is out of scope; a name that only contains the word is not', !inScope('apps/x.test.mjs') && !inScope('apps/x.fixture.mjs') && !inScope('apps/fixtures/x.mjs') && !inScope('apps/stats-layout-fixture.mjs') && inScope('apps/stocks-agent-test.mjs') && inScope('scripts/lib/test-tmp.mjs'))
  check('a browser script is a .js directly in apps/stocks-web/, the service worker aside', isBrowserScript('apps/stocks-web/motion.js') && !isBrowserScript('apps/stocks-web.mjs') && !isBrowserScript('apps/stocks-web/fonts/x.js') && !isBrowserScript('apps/x.js') && !isBrowserScript('apps/stocks-web/sw.js'))
}

console.log('a module the .gitignore names, copied in on the host')
{
  const dir = tree({
    '.gitignore': '# host files\nevm/core/stocks/host.mjs\nevm/core/stocks/host.test.mjs\n/apps/anchored.mjs\n*.log\nbuild/\napps/glob-*.mjs\napps/back.mjs\n!apps/back.mjs\n',
    'evm/core/stocks/host.mjs': 'export const paid = 1\n', 'evm/core/stocks/host.test.mjs': 'x\n', 'apps/anchored.mjs': 'x\n',
    'apps/glob-a.mjs': 'x\n', 'apps/back.mjs': 'x\n', 'apps/typed.mjs': '// @ts-check\n',
    [BASELINE]: '# c\napps/back.mjs\napps/glob-a.mjs\n',
  })
  try {
    check('the .gitignore names its plain paths; globs, directories and a path taken back with ! are not among them', JSON.stringify([...ignoredPaths(dir)].sort()) === JSON.stringify(['apps/anchored.mjs', 'evm/core/stocks/host.mjs', 'evm/core/stocks/host.test.mjs']), [...ignoredPaths(dir)])
    const r = ratchet({ root: dir })
    check('an ignored module without // @ts-check sitting in the tree is not asked to carry it, as CI never sees it', !r.unlisted.length && !r.stale.length, JSON.stringify(r))
    check('...nor does the type check pick it up', !typedFiles(dir).node.some((p) => p.startsWith('evm/')))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

console.log('the ratchet, on a made-up tree')
{
  const dir = tree({ 'apps/old.mjs': 'x\n', 'apps/typed.mjs': '// @ts-check\n', 'scripts/older.mjs': 'x\n', [BASELINE]: '# c\napps/old.mjs\nscripts/older.mjs\n' })
  try {
    const clean = ratchet({ root: dir })
    check('a tree that matches its list passes', !clean.unlisted.length && !clean.stale.length && !clean.disorder.length && !clean.grown.length, JSON.stringify(clean))
    fs.writeFileSync(path.join(dir, 'apps/new.mjs'), 'export const n = 1\n')
    check('a new module without the line is named', JSON.stringify(ratchet({ root: dir }).unlisted) === '["apps/new.mjs"]')
    fs.rmSync(path.join(dir, 'apps/new.mjs'))
    fs.writeFileSync(path.join(dir, 'apps/typed.mjs'), 'x\n')
    check('a typed module that loses the line is named', JSON.stringify(ratchet({ root: dir }).unlisted) === '["apps/typed.mjs"]')
    fs.writeFileSync(path.join(dir, 'apps/old.mjs'), '// @ts-check\n')
    fs.rmSync(path.join(dir, 'scripts/older.mjs'))
    check('a listed module that gains the line, or is gone, is to come off the list', JSON.stringify(ratchet({ root: dir }).stale) === '["apps/old.mjs","scripts/older.mjs"]')
    check('names out of order or repeated are named', JSON.stringify(ratchet({ root: dir, baseline: ['b', 'a', 'a', 'c'] }).disorder) === '["a","a"]')
    check('a name the earlier list lacked is growth', JSON.stringify(ratchet({ root: dir, baseline: ['apps/old.mjs', 'apps/z.mjs'], base: ['apps/old.mjs'] }).grown) === '["apps/z.mjs"]')
    check('the list reads one name a line, comments and blanks skipped', JSON.stringify(parseBaseline('# x\r\n\r\n a.mjs \nb.mjs\n')) === '["a.mjs","b.mjs"]')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

console.log('the ratchet, on this tree')
{
  const r = ratchet()
  check('every module outside the baseline carries // @ts-check', r.unlisted.length === 0, r.unlisted.join(', ') + ' (a new module starts with // @ts-check: docs/CONTRIBUTING.md)')
  check('the baseline names no module that has // @ts-check now or is gone', r.stale.length === 0, r.stale.join(', ') + ' (node scripts/ts-ratchet.mjs --shrink --write)')
  check('the baseline is in order with no repeats', r.disorder.length === 0, r.disorder.join(', '))
  const listed = parseBaseline(fs.readFileSync(path.join(ROOT, BASELINE), 'utf8'))
  check('the baseline is the list of the old modules, not an empty or lost file', listed.length > 100 && listed.includes('apps/stocks-web.mjs'), listed.length)
}

console.log('the type check')
{
  const files = typedFiles()
  // The scan finds the files that opt in: one that finds nothing would pass anything.
  check('the scan finds the opted-in modules, tests and browser scripts', ['evm/core/stocks/signed-enums.mjs', 'apps/scan-health.test.mjs', 'scripts/typecheck.mjs'].every((f) => files.node.includes(f)) && files.browser.includes('apps/stocks-web/motion.js'), JSON.stringify(files))
  const tsc = tscPath()
  if (!tsc) {
    if (process.env.POS_TYPES_TEST === 'required') check('typescript is installed for the type check (npm ci)', false)
    else console.log('  SKIP the type check: typescript is not installed (npm ci installs it; CI sets POS_TYPES_TEST=required)')
  } else {
    // The check can fail: a file that opts in with a type error is reported, through the same configs.
    const dir = tree({ 'bad.mjs': '// @ts-check\n/** @type {number} */\nexport const n = \'one\'\n' })
    try {
      const bad = runTsc(tsc, path.join(ROOT, 'tsconfig.json'), [path.join(dir, 'bad.mjs')])
      check('a type error in an opted-in file is reported', !bad.ok && /TS2322/.test(bad.output), bad.output.slice(0, 400))
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
    const r = typecheck(tsc)
    check('no file opts in where no config checks it (the service worker)', r.files.unchecked.length === 0, r.files.unchecked.join(', '))
    check('the node files pass tsc --strict (tsconfig.json)', r.node.ok, r.node.output.slice(0, 2400))
    check('the browser scripts pass tsc --strict (tsconfig.browser.json)', r.browser.ok, r.browser.output.slice(0, 2400))
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
