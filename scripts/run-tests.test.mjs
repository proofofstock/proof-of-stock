// scripts/run-tests.test.mjs: no test leaves a temp directory behind on the host, green or red, and one that does is red.
//
// The CI host's /tmp is a RAM tmpfs shared with production. On 10.12 test leftovers, about 20k entries a day and mostly
// from mutation runs (red on purpose, so they exit before their own cleanup), filled it to 2.1 GB and pushed the host into
// swap. Two runners stand between a test and that /tmp, and each is checked here with fixture suites:
//   scripts/run-tests.mjs    every suite in a private TMPDIR; a green suite that leaves anything there is FAIL, by name;
//   scripts/mutate-lock.mjs  every run in a private TMPDIR, removed after it, so a red run's leftovers go with it.
// Both are run as the CI runs them, with the host's temp directory pointed at an empty one of this test's own, which must
// still be empty afterwards.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { tempDir } from './lib/test-tmp.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const fixtures = tempDir('run-tests-fixtures-')
const hostTmp = () => tempDir('run-tests-host-')
const asHost = (dir) => ({ ...process.env, TMPDIR: dir, TMP: dir, TEMP: dir })
const run = (args, host, extra = {}) => spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', env: { ...asHost(host), ...extra } })

// A suite takes a temp dir from os.tmpdir() and removes it only when it gets to the end green: the pattern that leaked.
const suite = (name, body) => { const f = path.join(fixtures, name); fs.writeFileSync(f, body); return f }
const head = "import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'\nconst d = fs.mkdtempSync(path.join(os.tmpdir(), 'fixture-'))\n"
const clean = suite('clean.test.mjs', head + "fs.rmSync(d, { recursive: true })\nconsole.log('1 passed, 0 failed')\n")
const leaky = suite('leaky.test.mjs', head + "console.log('1 passed, 0 failed')\n")
const red = suite('red.test.mjs', head + "console.log('  FAIL something'); process.exit(1)\n")
const leakyTalks = suite('leaky-talks.test.mjs', head + "console.error('closeBrowser: still there after 30000 ms (last error EBUSY)')\nconsole.log('1 passed, 0 failed')\n")

{
  const host = hostTmp()
  const r = run(['scripts/run-tests.mjs', clean], host)
  check('a suite that removes its temp dir passes', r.status === 0, r.stdout)
  check('...and the host temp directory is left empty', fs.readdirSync(host).length === 0, fs.readdirSync(host).join(', '))
}
{
  const host = hostTmp()
  const r = run(['scripts/run-tests.mjs', leaky], host)
  check('a green suite that leaves a temp dir is FAIL', r.status === 1 && /^FAIL .*leaky\.test\.mjs/m.test(r.stdout), r.stdout)
  check('...and the report names what it left', /left 1 entry in its temp directory: fixture-/.test(r.stdout), r.stdout)
  check('...and the leftover does not stay on the host', fs.readdirSync(host).length === 0, fs.readdirSync(host).join(', '))
}
{
  const host = hostTmp()
  const r = run(['scripts/run-tests.mjs', leakyTalks, leaky], host)
  check('a green suite that leaves a temp dir has its stderr shown, which says why', /^\s+stderr: closeBrowser: still there after 30000 ms \(last error EBUSY\)$/m.test(r.stdout), r.stdout)
  check('...and a silent one shows no stderr lines', (r.stdout.match(/stderr:/g) || []).length === 1, r.stdout)
}
{
  const host = hostTmp()
  const r = run(['scripts/run-tests.mjs', red], host)
  check('a red suite is FAIL for being red, and its leftovers are removed too', r.status === 1 && fs.readdirSync(host).length === 0, fs.readdirSync(host).join(', '))
}

// tempDir() (scripts/lib/test-tmp.mjs) is what the suites use instead: gone after a red exit too.
{
  const host = hostTmp()
  const helper = JSON.stringify(new URL('./lib/test-tmp.mjs', import.meta.url).href)
  const owned = suite('owned.test.mjs', `import { tempDir } from ${helper}\ntempDir('owned-')\nconsole.log('  FAIL something'); process.exit(1)\n`)
  run([owned], host)
  check('a temp dir from tempDir is gone after a red exit', fs.readdirSync(host).length === 0, fs.readdirSync(host).join(', '))
}

// A mutation lock on a fixture: green unmutated (and clean), red with the mutation (and leaking, as real suites did).
{
  const target = path.join(fixtures, 'flag.txt')
  fs.writeFileSync(target, 'flag = true\n')
  const lockSuite = suite('flag.test.mjs', head + `const on = fs.readFileSync(${JSON.stringify(target)}, 'utf8').includes('true')
if (!on) { console.log('  FAIL the flag is true'); process.exit(1) }
fs.rmSync(d, { recursive: true }); console.log('  ok   the flag is true')\n`)
  const manifest = path.join(fixtures, 'flag.mutations.json')
  fs.writeFileSync(manifest, JSON.stringify({ target, runner: [process.execPath, lockSuite], mutations: [{ name: 'the flag is off', find: 'true', replace: 'false', expect: 'FAIL the flag is true' }] }))
  const host = hostTmp()
  const r = run(['scripts/mutate-lock.mjs', manifest], host, { STP_MUTATION_MARKER: path.join(fixtures, 'marker') })
  check('the fixture lock catches its mutation', r.status === 0 && /caught/.test(r.stdout), r.stdout + r.stderr)
  check('a red mutation run leaves nothing in the host temp directory', fs.readdirSync(host).length === 0, fs.readdirSync(host).join(', '))
  check('...and the target is back as it was', fs.readFileSync(target, 'utf8') === 'flag = true\n')
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
