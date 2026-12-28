// @ts-check
// scripts/mutate-lock-children.test.mjs: a mutation run ends with everything it started, and takes its temp directory
// with it, on its time limit, when it finishes, on its output cap, on the harness's whole-run deadline and on a SIGTERM
// to the harness. A run ended on its cap is no verdict. All a run printed before process.exit() arrives. The whole-run deadline stays within setTimeout's range.
//
// Why: on the self-hosted CI host a lock's `web-user.sh apply` and the `web-user-walk.py` under it were found alive two
// days after their run. The harness ran each suite with spawnSync and a timeout, which killed the suite and nothing it
// had started. scripts/lib/run-group.mjs now runs each suite in a process group of its own and ends the whole group.
//
// Every case runs scripts/mutate-lock.mjs as CI does, on a fixture lock whose suite starts a grandchild (node, idle for
// ever) and records both pids and its temp directory. Unmutated, the suite passes and exits, leaving the grandchild
// behind. Mutated, both hang, and the suite ignores SIGTERM (in the flood variant it also prints its failure line and
// then prints without end). Afterwards every recorded pid must be gone, every recorded temp directory removed, the
// host's temp directory empty and the fixture restored.
//
// Windows: no process groups. The tree is killed while the suite is alive (time limit, deadline), so those cases run
// there too; a grandchild left by a suite that already exited, and a SIGTERM to the harness, are Linux/macOS cases.
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tempDir } from './lib/test-tmp.mjs'
import { runGroup, activePids, MAX_TIMER_MS, clampTimerMs } from './lib/run-group.mjs'
import { totalLimitMs, deadlineMs, mutateOne, baseline } from './mutate-lock.mjs'
import { stopAtExpect } from './lib/stop-at-expect.mjs'

const WIN = process.platform === 'win32'
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {string} [detail] */
// Under a mutation lock the required FAIL line ends the run (scripts/lib/stop-at-expect.mjs): a mutation that leaves the
// runs unended makes every later case wait out its own limit, and the lock's run would time out before the end, which is
// no verdict (outside review of #793).
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const line = '  FAIL ' + label + (detail ? ': ' + detail : ''); console.log(line); stopAtExpect(line)
}

/** @param {number} pid */
const alive = (pid) => { try { process.kill(pid, 0); return true } catch (e) { return /** @type {NodeJS.ErrnoException} */ (e).code === 'EPERM' } }
/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/**
 * A turn of the event loop, before each case that blocks it (spawnSync). stopAtExpect ends the run from a write callback,
 * and an await that settles at once (allGone with nothing left alive) never lets one run: a run whose required line came
 * early went on through every later case to the end (seen re-timing the locks for #793).
 */
const turn = () => sleep(20)
/**
 * A killed process is visible until it is reaped: give it a moment. What a broken harness left alive is killed here,
 * at once, while it has just been seen alive, and never later: by the time the test exits a pid found here may
 * already have ended and been given to an unrelated process.
 * @param {number[]} pids
 */
async function allGone (pids) {
  // Long enough for a loaded host; a sound run is out at once, so only a broken one ever waits it out.
  const until = Date.now() + 15000
  while (pids.some(alive) && Date.now() < until) await sleep(50)
  const left = pids.filter(alive)
  for (const p of left) { try { process.kill(p, 'SIGKILL') } catch (_) {} }
  return left.length === 0
}
/**
 * The grandchild a green run leaves on purpose, where a case does not assert on it: looked at all the same, so one a
 * broken sweep left alive is killed (by allGone). Linux and macOS only (a green run leaves none on Windows).
 * @param {{ grandchild: number | null } | null} rec
 */
const reapGreen = async (rec) => { if (!WIN && rec && rec.grandchild) await allGone([rec.grandchild]) }

/**
 * A fixture lock in a fresh directory: the target, the suite, the manifest and where the suite records itself.
 * @param {number} timeoutMs the manifest's per-run limit
 * @param {{ flood?: boolean }} [o] flood: the mutated suite prints its failure line, then prints without end
 */
function fixture (timeoutMs, o = {}) {
  const dir = tempDir('mutate-lock-children-')
  const target = path.join(dir, 'flag.txt')
  fs.writeFileSync(target, 'flag = true\n')
  const record = path.join(dir, 'record')
  fs.mkdirSync(record)
  const suite = path.join(dir, 'hang.test.mjs')
  fs.writeFileSync(suite, `import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
const on = fs.readFileSync(${JSON.stringify(target)}, 'utf8').includes('true')
// Green leaves a grandchild behind as it exits (not on Windows, where nothing could find it once its parent is gone).
const leave = on ? process.platform !== 'win32' : true
const g = leave ? spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' }) : null
fs.writeFileSync(path.join(os.tmpdir(), 'left-behind'), 'x')
fs.writeFileSync(path.join(${JSON.stringify(record)}, on ? 'green.json' : 'red.json'), JSON.stringify({ child: process.pid, grandchild: g ? g.pid : null, tmp: os.tmpdir() }))
if (on) { console.log('  ok   the flag is true'); process.exit(0) }
process.on('SIGTERM', () => {})
setInterval(() => {}, 1000)
if (${o.flood ? 'true' : 'false'}) {
  process.stdout.on('error', () => {})
  // The failure line, as a lock prints it, and then that line without end: a run that kept it as a verdict would be
  // a catch.
  const line = 'FAIL the flag is true\\n'
  const chunk = line.repeat(Math.ceil(16384 / line.length))
  setInterval(() => process.stdout.write(chunk), 20)
}
`)
  const manifest = path.join(dir, 'hang.mutations.json')
  fs.writeFileSync(manifest, JSON.stringify({
    target, runner: [process.execPath, suite], timeoutMs,
    mutations: [{ name: 'the flag is off', find: 'true', replace: 'false', expect: 'FAIL the flag is true' }],
  }))
  const host = tempDir('mutate-lock-children-host-')
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, TMPDIR: host, TMP: host, TEMP: host, STP_MUTATION_MARKER: path.join(dir, 'marker') }
  delete env.MUTATE_LOCK_EXPECT
  delete env.MUTATE_LOCK_TOTAL_MS
  delete env.MUTATE_LOCK_MAX_OUTPUT_BYTES
  /** @param {'green' | 'red'} tag @returns {{ child: number, grandchild: number | null, tmp: string } | null} */
  const read = (tag) => {
    try { return JSON.parse(fs.readFileSync(path.join(record, tag + '.json'), 'utf8')) } catch (_) { return null }
  }
  return { target, manifest, host, env, read }
}

const HARNESS = path.join(ROOT, 'scripts', 'mutate-lock.mjs')

// 0. The limits, as functions. The whole-run deadline is every run at its full limit plus slack, and never past what
//    setTimeout can wait: past 2^31-1 ms it fires after 1 ms and would end a sound run at once.
{
  const dir = tempDir('mutate-lock-limits-')
  const m = path.join(dir, 'two.mutations.json')
  fs.writeFileSync(m, JSON.stringify({ timeoutMs: 1000, mutations: [{}, {}] }))
  const huge = path.join(dir, 'huge.mutations.json')
  fs.writeFileSync(huge, JSON.stringify({ timeoutMs: 1e10, mutations: [{}] }))
  // A minute, plus three runs (baseline and two mutations) each at 1000 ms and 15000 ms of slack.
  check('the whole-run limit is every run at its full limit, plus slack and a minute', totalLimitMs([m]) === 60000 + 3 * 16000, String(totalLimitMs([m])))
  check('an unreadable manifest adds nothing to the whole-run limit', totalLimitMs([path.join(dir, 'missing.json')]) === 60000, String(totalLimitMs([path.join(dir, 'missing.json')])))
  check('setTimeout\'s longest delay is 2^31-1 ms', MAX_TIMER_MS === 2147483647 && clampTimerMs(5) === 5 && clampTimerMs(1e12) === MAX_TIMER_MS)
  check('the deadline is the computed limit when MUTATE_LOCK_TOTAL_MS is not set', deadlineMs([m], undefined) === totalLimitMs([m]), String(deadlineMs([m], undefined)))
  check('MUTATE_LOCK_TOTAL_MS sets the deadline', deadlineMs([m], '5000') === 5000, String(deadlineMs([m], '5000')))
  check('a computed deadline past setTimeout\'s range is clamped to it', deadlineMs([huge], undefined) === MAX_TIMER_MS, String(deadlineMs([huge], undefined)))
  check('a MUTATE_LOCK_TOTAL_MS past setTimeout\'s range is clamped to it', deadlineMs([m], '1e12') === MAX_TIMER_MS, String(deadlineMs([m], '1e12')))
  fs.rmSync(dir, { recursive: true, force: true })
}

// 0b. The output cap, on runGroup alone: a command that prints without end is ended on the cap, before its time limit,
//     reported as 'overflow', with no more than the cap kept, and its cleanup has run.
//     Waited for on the run itself, never on a clock of its own. This check used to require the run over within 10 s
//     and race it against 25 s, and on a loaded Windows PC a node start plus a taskkill took longer than that (26.12):
//     a sound run, reported as still running. The only clock now is the run's own time limit, long enough that only a
//     cap that does not end the run reaches it; the flood is slow enough that what an uncapped run would collect in
//     that time stays well inside what a string can hold.
{
  const CAP_RUN_LIMIT_MS = 40000
  let cleaned = 0
  const t0 = Date.now()
  // It ignores a broken pipe, so it is the cap's kill that ends it, not its own write error.
  const flood = "process.stdout.on('error', () => {}); const c = 'x'.repeat(16384); setInterval(() => process.stdout.write(c), 20)"
  const before = new Set(activePids())
  const pending = runGroup(process.execPath, ['-e', flood], { timeoutMs: CAP_RUN_LIMIT_MS, maxOutputBytes: 100000, cleanup: () => { cleaned++ } })
  // Bounded here as well, past the run's own limit: a runGroup that could reach neither the group nor the command would
  // otherwise wait for ever. The command is then killed by its own pid, which is still its own while it runs.
  /** @type {NodeJS.Timeout | undefined} */ let bound
  const r = await Promise.race([pending, new Promise((resolve) => { bound = setTimeout(() => resolve(null), CAP_RUN_LIMIT_MS + 15000) })])
  clearTimeout(bound)
  const took = Date.now() - t0
  // Only a run still pending is killed, and only while it is alive: a run that has finished is out of activePids().
  if (r === null) for (const p of activePids()) if (!before.has(p) && alive(p)) { try { process.kill(p, 'SIGKILL') } catch (_) {} }
  // Before its time limit: a cap that only marks the run, and leaves it to the limit, ends it there, reported as
  // 'overflow' all the same.
  check('a run past its output cap is ended and reported as overflow', !!r && r.status === 'overflow' && took < CAP_RUN_LIMIT_MS, `${r ? r.status : 'still running'} after ${took} ms`)
  check('...with no more than the cap kept', !!r && Buffer.byteLength(r.out) <= 100000 && r.out.length > 0, r ? String(Buffer.byteLength(r.out)) : 'still running')
  check('...and its cleanup run once', !!r && cleaned === 1, String(cleaned))
  check('...and nothing left of it', !!r && r.pid !== undefined && await allGone([r.pid]), r ? String(r.pid) : 'still running')
}

// 0b'. A time limit past setTimeout's range is kept as the longest it can wait, not turned into 1 ms.
{
  const r = await runGroup(process.execPath, ['-e', "setTimeout(() => console.log('done'), 300)"], { timeoutMs: 2 ** 32 })
  check('a time limit past setTimeout\'s range does not end the run at once', r.status === 0 && r.out.includes('done'), `${r.status}: ${r.out.slice(-200)}`)
}

await turn()
// What a suite prints right before process.exit() arrives, also when the reader is late (on Linux a pipe holds a few
// hundred short lines, and the rest used to be thrown away with the process).
{
  const dir = tempDir('whole-output-')
  const suite = path.join(dir, 'suite.mjs')
  fs.writeFileSync(suite, `import { spawnSync } from 'node:child_process'
const child = spawnSync(process.execPath, ['-p', 'process.env.NODE_OPTIONS || "none"'], { encoding: 'utf8' }).stdout.trim()
for (let i = 0; i < 3000; i++) console.log('  ok   line ' + i)
console.log('options here: ' + (process.env.NODE_OPTIONS || 'none') + ', in its child: ' + child)
console.log('  FAIL the last line')
process.exit(1)
`)
  const run = runGroup(process.execPath, [suite], { env: { ...process.env, NODE_OPTIONS: '--no-deprecation  --trace-uncaught' }, timeoutMs: 60000 })
  // The reader is this event loop, and it is late: longer than the suite needs to print it all.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500)
  const r = await run
  check('all a suite printed before process.exit() arrives, its last line too', r.status === 1 && r.out.split('\n').length === 3003 && r.out.endsWith('  FAIL the last line\n'), `exit ${r.status}, ${r.out.split('\n').length - 1} lines, the end: ${r.out.slice(-80)}`)
  check('...and the suite and what it starts keep the NODE_OPTIONS they were given, and no more', r.out.includes('options here: --no-deprecation  --trace-uncaught, in its child: --no-deprecation  --trace-uncaught\n'), r.out.slice(-300))
}

// 0c. An overflow is no verdict, in mutateOne and in the baseline, even when what was kept holds the expected line.
{
  const dir = tempDir('mutate-lock-overflow-')
  const target = path.join(dir, 'flag.txt')
  fs.writeFileSync(target, 'flag = true\n')
  const manifest = { target, runner: ['none'], timeoutMs: 1000, mutations: [{ name: 'off', find: 'true', replace: 'false', expect: 'FAIL the flag is true' }] }
  const run = async () => ({ status: 'overflow', out: 'FAIL the flag is true\n'.repeat(4) })
  const m = await mutateOne(manifest, manifest.mutations[0], { run })
  check('a mutated run ended on its output cap is not caught, it is an overflow', !!m && !m.ok && m.kind === 'overflow', JSON.stringify(m))
  check('...and the target is restored', fs.readFileSync(target, 'utf8') === 'flag = true\n')
  const b = await baseline(manifest, { run })
  check('a baseline ended on its output cap is reported as such, not as red', !b.ok && b.kind === 'baseline-overflow', JSON.stringify(b))
  fs.rmSync(dir, { recursive: true, force: true })
}

await turn()
// 1. The time limit: the mutated suite and its grandchild hang; both are gone after it, with its temp directory.
//    The limit covers the green baseline too, so it leaves room for a node start on a busy host.
{
  const f = fixture(6000)
  // A deadline well past the run's limit: a harness that could not end the group still finishes, and fails here. Past
  // what a loaded host takes for the harness, the baseline and the run at its limit (30 s was reached on 26.12).
  const r = spawnSync(process.execPath, [HARNESS, f.manifest], { cwd: ROOT, encoding: 'utf8', env: { ...f.env, MUTATE_LOCK_TOTAL_MS: '60000' } })
  const out = (r.stdout || '') + (r.stderr || '')
  const green = f.read('green'), red = f.read('red')
  check('a hung run is reported as a timeout, and the harness exits 1', r.status === 1 && /FAIL \[the flag is off\] timeout:/.test(out), `exit ${r.status}: ${out.slice(-600)}`)
  check('a hung run\'s child and grandchild are both gone after its time limit',
    !!red && !!red.grandchild && await allGone([red.child, red.grandchild]), JSON.stringify(red))
  check('a hung run\'s temp directory is removed', !!red && !fs.existsSync(red.tmp), red ? red.tmp : 'no record')
  if (!WIN) {
    check('a grandchild left by a run that finished is gone', !!green && !!green.grandchild && await allGone([green.grandchild]), JSON.stringify(green))
  }
  check('a finished run\'s temp directory is removed', !!green && !fs.existsSync(green.tmp), green ? green.tmp : 'no record')
  check('nothing is left in the host temp directory', fs.readdirSync(f.host).length === 0, fs.readdirSync(f.host).join(', '))
  check('the fixture is back as it was after a timeout', fs.readFileSync(f.target, 'utf8') === 'flag = true\n')
}

await turn()
// 1b. The output cap, through the harness: the mutated suite prints the very line the lock expects and then prints
//     without end. That is ended on the cap, long before the run's time limit, and is no verdict: not caught, exit 1.
//     Waited for on the harness's exit. The run's limit and the whole-run deadline are there only to end a harness
//     that does not cap (it then reports a timeout, not an overflow), and are far past what a sound run takes on a
//     loaded host: a 45 s deadline once ended a sound run before its mutated suite had even started (26.12).
{
  const f = fixture(40000, { flood: true })
  const r = spawnSync(process.execPath, [HARNESS, f.manifest], { cwd: ROOT, encoding: 'utf8', env: { ...f.env, MUTATE_LOCK_TOTAL_MS: '120000', MUTATE_LOCK_MAX_OUTPUT_BYTES: '262144' } })
  const out = (r.stdout || '') + (r.stderr || '')
  const red = f.read('red')
  await reapGreen(f.read('green'))
  check('a run past its output cap is no verdict: reported as overflow, and the harness exits 1', r.status === 1 && /FAIL \[the flag is off\] overflow:/.test(out), `exit ${r.status}: ${out.slice(-600)}`)
  check('a run past its output cap is ended, child and grandchild',
    !!red && !!red.grandchild && await allGone([red.child, red.grandchild]), JSON.stringify(red))
  check('...and its temp directory removed', !!red && !fs.existsSync(red.tmp), red ? red.tmp : 'no record')
  check('...and the fixture restored', fs.readFileSync(f.target, 'utf8') === 'flag = true\n')
}

await turn()
// 2. The whole-run deadline: well past the baseline and the mutated run's start, well short of that run's own limit,
//    so it is the deadline that ends it.
{
  const f = fixture(40000)
  const r = spawnSync(process.execPath, [HARNESS, f.manifest], { cwd: ROOT, encoding: 'utf8', env: { ...f.env, MUTATE_LOCK_TOTAL_MS: '10000' } })
  const out = (r.stdout || '') + (r.stderr || '')
  const red = f.read('red')
  await reapGreen(f.read('green'))
  check('the whole-run deadline ends the harness with 124', r.status === 124 && /DEADLINE/.test(out), `exit ${r.status}: ${out.slice(-600)}`)
  check('the whole-run deadline ends the run in flight, child and grandchild',
    !!red && !!red.grandchild && await allGone([red.child, red.grandchild]), JSON.stringify(red))
  check('...and removes its temp directory', !!red && !fs.existsSync(red.tmp), red ? red.tmp : 'no record')
  check('...and restores the fixture', fs.readFileSync(f.target, 'utf8') === 'flag = true\n')
}

await turn()
// 3. A SIGTERM to the harness alone (a cancelled job, `kill <pid>`): the run in flight is in its own group and does not
//    get the signal itself, so the harness has to end it. Node on Windows cannot deliver a catchable SIGTERM.
if (!WIN) {
  const f = fixture(60000)
  const h = spawn(process.execPath, [HARNESS, f.manifest], { cwd: ROOT, env: f.env, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  h.stdout.on('data', (c) => { out += c }); h.stderr.on('data', (c) => { out += c })
  const exited = new Promise((resolve) => h.on('exit', (code) => resolve(code)))
  const until = Date.now() + 40000
  while (!f.read('red') && Date.now() < until) await sleep(50)
  const red = f.read('red')
  await reapGreen(f.read('green'))
  if (h.pid) process.kill(h.pid, 'SIGTERM')
  const code = await Promise.race([exited, sleep(15000).then(() => 'still running')])
  if (code === 'still running') h.kill('SIGKILL')
  check('a SIGTERM to the harness ends it with 143', code === 143, `exit ${code}: ${out.slice(-600)}`)
  check('a SIGTERM to the harness ends the run in flight, child and grandchild',
    !!red && !!red.grandchild && await allGone([red.child, red.grandchild]), JSON.stringify(red))
  check('...and removes its temp directory', !!red && !fs.existsSync(red.tmp), red ? red.tmp : 'no record')
  check('...and restores the fixture', fs.readFileSync(f.target, 'utf8') === 'flag = true\n')
} else {
  console.log('  skip a SIGTERM to the harness (win32: no catchable SIGTERM)')
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
