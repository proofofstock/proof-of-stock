// apps/browser-teardown.test.mjs: Chrome's scratch directory keeps its singleton socket path under the Unix limit.
// Under a lock run on the CI host (12.12) a TMPDIR inside the profile made that path too long, Chrome never started,
// and every browser suite skipped in CI. A profile with a short path keeps its scratch inside it; a long one gets a
// short directory of its own, which closeBrowser removes with the profile. Windows has no such limit.
//
// Run: node apps/browser-teardown.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { EventEmitter } from 'node:events'
import { chromeEnv, closeBrowser, killBrowserSync, killOnExit, descendantsOf, groupHasOurHelpers, browserSpawn, BROWSER_SPAWN, SOCKET_PATH_MAX } from './browser-teardown.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const socketPath = (tmp) => path.join(tmp, '.org.chromium.Chromium.XXXXXX', 'SingletonSocket')

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'teardown-'))
const shortRoot = fs.mkdtempSync(path.join(os.tmpdir(), 's-'))
try {
  const short = fs.mkdtempSync(path.join(root, 'p-'))
  const deep = path.join(root, 'a'.repeat(40), 'mutate-lock-run-XXXXXX', 'pos-statslay-chrome-XXXXXX'); fs.mkdirSync(deep, { recursive: true })
  const roomy = shortRoot.length + '/pc-XXXXXX'.length + 46 <= SOCKET_PATH_MAX
  const a = chromeEnv(short, { platform: 'linux', shortRoot })
  const fits = socketPath(path.join(short, 'tmp')).length <= SOCKET_PATH_MAX
  check('a profile whose socket path fits keeps its scratch inside itself, and one that does not gets it outside', fits ? a.TMPDIR === path.join(short, 'tmp') && fs.existsSync(a.TMPDIR) : !a.TMPDIR.startsWith(short), a.TMPDIR)
  await closeBrowser(null, short)
  const b = chromeEnv(deep, { platform: 'linux', shortRoot })
  check('a deep profile gets a short scratch directory of its own, outside it', !b.TMPDIR.startsWith(deep) && b.TMPDIR.startsWith(shortRoot) && fs.existsSync(b.TMPDIR), b.TMPDIR)
  check('...whose socket path is under the limit', !roomy || socketPath(b.TMPDIR).length <= SOCKET_PATH_MAX, socketPath(b.TMPDIR).length)
  check('TMPDIR, TMP and TEMP all name it', b.TMP === b.TMPDIR && b.TEMP === b.TMPDIR)
  const c = chromeEnv(path.join(deep, 'w'), { platform: 'win32', shortRoot })
  check('on Windows the scratch stays in the profile, however deep', c.TMPDIR === path.join(deep, 'w', 'tmp'))
  await closeBrowser(null, deep)
  check('closing removes the profile and its short scratch directory', !fs.existsSync(deep) && !fs.existsSync(b.TMPDIR))
  // On the way out of a process (an exit handler): the browser and every helper under it killed, the profile and its
  // short scratch gone, at once (outside review of #704: SIGKILL to the main process alone left the helpers running).
  check('a process\'s descendants are its children and theirs, never its parent, a sibling or a loop', JSON.stringify(descendantsOf(100, new Map([[200, 100], [300, 200], [310, 200], [400, 999], [100, 50], [500, 400], [600, 600]]))) === '[200,300,310]', JSON.stringify(descendantsOf(100, new Map([[200, 100], [300, 200], [310, 200]]))))
  const exiting = path.join(root, 'b'.repeat(40), 'mutate-lock-run-XXXXXX', 'pos-exit-chrome-XXXXXX'); fs.mkdirSync(exiting, { recursive: true })
  const e = chromeEnv(exiting, { platform: 'linux', shortRoot })
  const killed = []
  killBrowserSync({ pid: 100, exitCode: null, signalCode: null }, exiting, { platform: 'linux', parents: () => new Map([[200, 100], [300, 200], [400, 1]]), kill: (pid, sig) => killed.push(pid + ':' + sig), wait: () => {} })
  check('an exit handler kills a browser still running and every helper under it, its process group first, and removes its profile and short scratch directory', killed.join() === '-100:SIGKILL,100:SIGKILL,200:SIGKILL,300:SIGKILL' && !fs.existsSync(exiting) && !fs.existsSync(e.TMPDIR), JSON.stringify({ killed, profile: fs.existsSync(exiting), scratch: fs.existsSync(e.TMPDIR) }))
  const ran = []
  killBrowserSync({ pid: 100, exitCode: null, signalCode: null }, null, { platform: 'win32', run: (cmd, args) => ran.push([cmd, ...args].join(' ')) })
  check('...on Windows by taskkill of the whole tree', ran.join() === 'taskkill /T /F /PID 100', ran.join())
  killed.length = 0; ran.length = 0
  for (const platform of ['linux', 'win32']) killBrowserSync({ pid: 100, exitCode: 0, signalCode: null }, null, { platform, parents: () => new Map([[200, 100]]), kill: (pid) => killed.push(pid), run: (cmd) => ran.push(cmd) })
  check('...and leaves a browser that already exited alone', killed.length === 0 && ran.length === 0, JSON.stringify({ killed, ran }))
  // closeBrowser of a browser that crashed before the test closed it: its helpers are still in its process group, and
  // that group gets SIGKILL; a group with no live helper, or whose number a newcomer has taken, is left alone (outside
  // review of #704).
  const sent = []
  const crashed = { pid: 100, exitCode: null, signalCode: 'SIGSEGV' }
  await closeBrowser(/** @type {any} */ (crashed), null, { platform: 'linux', groups: () => new Map([[200, 100], [300, 100], [400, 400]]), kill: (pid, sig) => { sent.push(pid + ':' + sig) } })
  check('closing a browser that crashed first kills the helpers left in its process group', sent.join() === '-100:SIGKILL', sent.join())
  sent.length = 0
  await closeBrowser(/** @type {any} */ (crashed), null, { platform: 'linux', groups: () => new Map([[400, 400], [500, 1]]), kill: (pid, sig) => { sent.push(pid + ':' + sig) } })
  await closeBrowser(/** @type {any} */ (crashed), null, { platform: 'linux', groups: () => new Map([[100, 100], [200, 100]]), kill: (pid, sig) => { sent.push(pid + ':' + sig) } })
  await closeBrowser(/** @type {any} */ (crashed), null, { platform: 'win32', groups: () => new Map([[200, 100]]), kill: (pid, sig) => { sent.push(pid + ':' + sig) } })
  check('...and signals no group none of whose helpers lives, none whose number a new process took over, and none on Windows', sent.length === 0, sent.join())
  check('a group is ours to signal only with a live helper in it, or its running browser', groupHasOurHelpers(100, false, new Map([[200, 100]])) && !groupHasOurHelpers(100, false, new Map()) && !groupHasOurHelpers(100, false, new Map([[100, 100], [200, 100]])) && groupHasOurHelpers(100, true, new Map([[100, 100]])) && !groupHasOurHelpers(100, true, new Map([[200, 7]])))
  // And a running browser that a SIGTERM to its group ends: the group is signalled, then swept once the browser is out.
  sent.length = 0
  const live = Object.assign(new EventEmitter(), { pid: 100, exitCode: /** @type {number | null} */ (null), signalCode: null, kill () {} })
  await closeBrowser(/** @type {any} */ (live), null, { platform: 'linux', groups: () => new Map([[200, 100]]), kill: (pid, sig) => { sent.push(pid + ':' + sig); if (sig === 'SIGTERM') { live.exitCode = 0; live.emit('exit', 0) } } })
  check('closing a running browser signals its group, then kills a helper that outlived it', sent.join() === '-100:SIGTERM,-100:SIGKILL', sent.join())
  check('the browser leads a process group of its own off Windows, so one signal reaches every helper', browserSpawn('linux').detached === true && browserSpawn('darwin').detached === true && browserSpawn('win32').detached === false && BROWSER_SPAWN.detached === browserSpawn(process.platform).detached, JSON.stringify({ linux: browserSpawn('linux'), win32: browserSpawn('win32'), here: BROWSER_SPAWN }))
  // killOnExit: on exit, and on each signal a run can be ended by (a lock's timeout sends SIGTERM, and `exit` does not fire on a signal).
  const em = new EventEmitter(), dropped = [], exits = []
  let state = ['P', 'D']
  killOnExit(() => state, { on: em, exit: (c) => exits.push(c), drop: (p, d) => dropped.push(p + d) })
  em.emit('exit'); state = ['Q', 'E']; em.emit('SIGTERM'); em.emit('SIGINT'); em.emit('SIGHUP'); em.emit('SIGTERM')
  check('a suite\'s browser goes on exit and on SIGTERM, SIGINT and SIGHUP, each read as it is then, and a signal exits 128 + its number', dropped.join() === 'PD,QE,QE,QE' && exits.join() === '143,130,129', JSON.stringify({ dropped, exits }))

  // And for real: a suite ended by scripts/lib/stop-at-expect.mjs, its "browser" still up with a helper of its own and a
  // crash handler that left its tree (as chrome_crashpad_handler does: started through a process that exits, it goes to
  // init), every one of them with the profile on its command line, and the scratch outside the profile. Once the suite is
  // gone, nothing of that run is: no process, and off Windows no process anywhere naming the profile (outside review of #704).
  const fakeBrowser = path.join(root, 'fake-browser.mjs')
  fs.writeFileSync(fakeBrowser, `import fs from 'node:fs'; import { spawn } from 'node:child_process'
const [mode, out, profile] = process.argv.slice(2)
const idle = (...a) => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e3)', ...a], { stdio: 'ignore' })
if (mode === 'middle') { fs.writeFileSync(out, String(idle(profile, 'crash-handler').pid)); process.exit(0) }
const helper = idle(profile, 'helper')
spawn(process.execPath, [process.argv[1], 'middle', out + '.crash', profile], { stdio: 'ignore' })
for (let i = 0; i < 200 && !fs.existsSync(out + '.crash'); i++) await new Promise((r) => setTimeout(r, 50))
fs.writeFileSync(out, helper.pid + ' ' + fs.readFileSync(out + '.crash', 'utf8'))
setInterval(() => {}, 1e3)
`)
  const suite = path.join(root, 'stopped-suite.mjs')
  fs.writeFileSync(suite, `import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process'
const { chromeEnv, killOnExit, BROWSER_SPAWN } = await import(process.env.TD_URL)
const { stopAtExpect } = await import(process.env.SAE_URL)
const profile = process.env.TD_PROFILE
fs.mkdirSync(profile, { recursive: true })
const env = chromeEnv(profile, { platform: 'linux', shortRoot: process.env.TD_SHORT })
const pidFile = path.join(profile, 'helpers.pid')
const browser = spawn(process.execPath, [process.env.TD_BROWSER, 'browser', pidFile, profile], { stdio: 'ignore', ...BROWSER_SPAWN })
killOnExit(() => [browser, profile])
for (let i = 0; i < 300 && !fs.existsSync(pidFile); i++) await new Promise((r) => setTimeout(r, 50))
console.log('pids ' + browser.pid + ' ' + fs.readFileSync(pidFile, 'utf8') + ' ' + env.TMPDIR)
const l = '  FAIL the line the lock requires'; console.log(l); stopAtExpect(l)
`)
  const stopped = path.join(root, 'c'.repeat(40), 'mutate-lock-run-XXXXXX', 'pos-stopped-chrome-XXXXXX')
  const r = spawnSync(process.execPath, [suite], { encoding: 'utf8', timeout: 60_000, env: { ...process.env, MUTATE_LOCK_EXPECT: 'FAIL the line the lock requires', TD_URL: pathToFileURL(path.resolve('apps/browser-teardown.mjs')).href, SAE_URL: pathToFileURL(path.resolve('scripts/lib/stop-at-expect.mjs')).href, TD_PROFILE: stopped, TD_SHORT: shortRoot, TD_BROWSER: fakeBrowser } })
  const m = /^pids (\d+) (\d+) (\d+) (.+)$/m.exec(r.stdout || '')
  const alive = (pid) => { try { process.kill(pid, 0); return true } catch (err) { return err.code === 'EPERM' } }
  // Off Windows, every process naming the profile on its command line, whoever its parent is now.
  const naming = () => { if (!fs.existsSync('/proc/self/cmdline')) return []; const out = []; for (const d of fs.readdirSync('/proc')) { if (!/^\d+$/.test(d) || +d === process.pid) continue; try { if (fs.readFileSync(`/proc/${d}/cmdline`, 'utf8').includes(stopped)) out.push(+d) } catch (_) {} } return out }
  let left = m ? [+m[1], +m[2], +m[3]].filter(alive) : [], named = naming()
  for (let i = 0; i < 40 && (left.length || named.length); i++) { await new Promise((res) => setTimeout(res, 50)); left = left.filter(alive); named = naming() }
  check('a suite ended by stop-at-expect leaves no browser, no helper, no crash handler gone to init, no process naming its profile, no profile and no short scratch of that run', r.status === 1 && !!m && left.length === 0 && named.length === 0 && !fs.existsSync(stopped) && !fs.existsSync(m[4]), JSON.stringify({ status: r.status, out: (r.stdout || '').slice(-300), err: (r.stderr || '').slice(-300), left, named, profile: fs.existsSync(stopped), scratch: m && fs.existsSync(m[4]) }))
  for (const pid of [...left, ...named]) { try { process.kill(pid, 'SIGKILL') } catch (_) {} }

  // And for real, off Windows: a "browser" in a group of its own crashes (SIGKILL to it alone) with a helper still up;
  // closeBrowser afterwards leaves no helper.
  if (process.platform !== 'win32') {
    const { spawn } = await import('node:child_process')
    const helperFile = path.join(root, 'crashed-helper.pid')
    const b = spawn(process.execPath, ['-e', `const c = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e3)'], { stdio: 'ignore' }); require('node:fs').writeFileSync(${JSON.stringify(helperFile)}, String(c.pid)); setInterval(() => {}, 1e3)`], { stdio: 'ignore', ...BROWSER_SPAWN })
    for (let i = 0; i < 200 && !fs.existsSync(helperFile); i++) await new Promise((res) => setTimeout(res, 50))
    const helperPid = Number(fs.readFileSync(helperFile, 'utf8'))
    const gone = new Promise((res) => b.once('exit', res)); b.kill('SIGKILL'); await gone
    await closeBrowser(b, null)
    let up = alive(helperPid)
    for (let i = 0; i < 40 && up; i++) { await new Promise((res) => setTimeout(res, 50)); up = alive(helperPid) }
    check('a real browser that crashed first leaves no helper once closed', helperPid > 0 && !up, String(helperPid))
    if (up) { try { process.kill(helperPid, 'SIGKILL') } catch (_) {} }
  }

  const late = path.join(root, 'late-helper')
  fs.mkdirSync(late)
  let lastWrite = 0, scheduled = false
  const rm = fs.rmSync
  let helpers
  fs.rmSync = (p, ...args) => {
    const r = rm(p, ...args)
    if (p === late && !scheduled) {
      scheduled = true
      helpers = Promise.all([150, 700].map((ms) => new Promise((resolve) => setTimeout(() => {
        fs.mkdirSync(late, { recursive: true }); fs.writeFileSync(path.join(late, 'late-write'), 'synthetic'); lastWrite = Date.now(); resolve()
      }, ms))))
    }
    return r
  }
  let closedAt
  try { await closeBrowser(null, late); closedAt = Date.now(); await helpers } finally { fs.rmSync = rm }
  check('a helper that recreates the profile after deletion is cleaned before returning', !fs.existsSync(late))
  check('each helper recreation restarts the quiet interval', closedAt - lastWrite >= 500)
} finally {
  fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(shortRoot, { recursive: true, force: true })
}

// Every browser suite a lock can end early (it uses scripts/lib/stop-at-expect.mjs and starts Chrome itself) starts it in a
// process group of its own and takes it down on exit and on a signal. Read from the suites' source: the run that would
// show it is a lock's, and a suite that dropped the line stays green by itself (outside review of #704).
{
  const files = []
  const walk = (d) => { for (const n of fs.readdirSync(d)) { if (n === 'node_modules' || n.startsWith('.')) continue; const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else if (n.endsWith('.test.mjs')) files.push(p.split(path.sep).join('/')) } }
  walk('.')
  const stoppable = files.map((f) => f.replace(/^\.\//, '')).filter((f) => { const t = fs.readFileSync(f, 'utf8'); return /stopAtExpect\(/.test(t) && /spawn\([^\n]*CHROME_FLAGS/.test(t) })
  const KNOWN = ['apps/landing-ledger-motion-browser.test.mjs', 'apps/scan-page-browser.test.mjs', 'apps/terminal-commands-browser.test.mjs']
  check('every browser suite stop-at-expect can end is found, the ones known on 22.12 among them', KNOWN.every((k) => stoppable.includes(k)), stoppable.join(' '))
  for (const f of stoppable) {
    const t = fs.readFileSync(f, 'utf8')
    check(`${f}: stopped by a lock, it still takes its browser down (killOnExit, and the browser in its own process group)`, /^killOnExit\(\(\) => \[proc, profile\]\)$/m.test(t) && /spawn\([^\n]*CHROME_FLAGS[^\n]*\.\.\.BROWSER_SPAWN \}\)/.test(t))
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
