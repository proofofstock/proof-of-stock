// @ts-check
// apps/browser-teardown.mjs: a test's browser closes, and its profile goes with it, before the test moves on.
//
// The browser tests used to kill() Chrome, wait 200 ms and remove the profile once. On Linux a kill() ends only the main
// process; its helpers hold the profile a while longer, the one rm fails, and the profile stays in /tmp. Chrome also
// writes scratch of its own to TMPDIR (chrome_url_fetcher_*, .org.chromium.Chromium.*), which nothing removed. On the CI
// host, whose /tmp is a RAM tmpfs shared with production, both piled up (10.12). The buy skill's page test already
// closes its browser this way (packages/buy-skill/buy-stock-token/scripts/page-browser.test.mjs); this is the same for
// the tests under apps/.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms))

// Chrome puts its singleton socket in TMPDIR, as .org.chromium.Chromium.XXXXXX/SingletonSocket, and a Unix socket
// path is capped at 108 bytes. Under a lock run the profile already sits two private temp dirs deep, and a TMPDIR
// inside it made that path too long: Chrome never wrote DevToolsActivePort and every browser suite on the CI host
// skipped in CI (12.12, the /stats layout locks). Where it would be too long, the scratch goes to a short directory of
// its own under /tmp instead, removed with the profile by closeBrowser.
export const SOCKET_PATH_MAX = 107
const SOCKET_TAIL = '/.org.chromium.Chromium.XXXXXX/SingletonSocket'.length
/** @type {Map<string, string>} */
const shortScratch = new Map() // profile → the short directory made for it

/** The environment Chrome starts in: its own scratch goes inside the profile, so it is removed with it.
 * @param {string} profile
 * @param {{ platform?: string, shortRoot?: string }} [opts]
 * @returns {NodeJS.ProcessEnv} */
export function chromeEnv (profile, { platform = process.platform, shortRoot = '/tmp' } = {}) {
  let tmp = path.join(profile, 'tmp')
  if (platform !== 'win32' && tmp.length + SOCKET_TAIL > SOCKET_PATH_MAX) {
    tmp = fs.mkdtempSync(path.join(shortRoot, 'pc-'))
    shortScratch.set(profile, tmp)
  } else fs.mkdirSync(tmp, { recursive: true })
  return { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp }
}

/** Every process under pid, from a map of each process to its parent: Chrome's helpers (zygote, renderers, GPU) are
 * its children and grandchildren, and killing the main process alone can leave them running.
 * @param {number} pid
 * @param {Map<number, number>} parents pid → parent pid
 * @returns {number[]} */
export function descendantsOf (pid, parents) {
  /** @type {Map<number, number[]>} */
  const kids = new Map()
  for (const [p, pp] of parents) { if (!kids.has(pp)) kids.set(pp, []); kids.get(pp)?.push(p) }
  /** @type {number[]} */
  const out = []
  const seen = new Set([pid])
  for (let q = [pid]; q.length;) for (const k of kids.get(/** @type {number} */ (q.shift())) || []) if (!seen.has(k)) { seen.add(k); out.push(k); q.push(k) }
  return out
}

/** Each live process and its parent, read without waiting on anything: /proc on Linux, `ps` elsewhere off Windows.
 * @returns {Map<number, number>} pid → parent pid */
function parentsNow () {
  const m = new Map()
  if (fs.existsSync('/proc/self/stat')) {
    for (const d of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(d)) continue
      // "pid (comm) state ppid ...": comm may hold spaces and parentheses, so read after the last ')'.
      try { const st = fs.readFileSync(`/proc/${d}/stat`, 'utf8'); m.set(Number(d), Number(st.slice(st.lastIndexOf(')') + 2).split(' ')[1])) } catch (_) {}
    }
    return m
  }
  const r = spawnSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' })
  for (const l of (r.stdout || '').split('\n')) { const [a, b] = l.trim().split(/\s+/).map(Number); if (a > 0 && b >= 0) m.set(a, b) }
  return m
}

// Chrome is started in a process group of its own off Windows (BROWSER_SPAWN, `detached`), so one signal to the group
// reaches every helper it starts (zygote, renderers, utility, crashpad), even one that left the browser's tree. On
// Windows taskkill /T takes the tree, and Node's job object ends the browser with the test anyway.
/** @param {string} platform */
export const browserSpawn = (platform) => Object.freeze({ detached: platform !== 'win32' })
export const BROWSER_SPAWN = browserSpawn(process.platform)
/** @typedef {(pid: number, sig: NodeJS.Signals) => void} Kill */
/** @param {number} pid @param {NodeJS.Signals} sig @param {Kill} kill @returns {boolean} */
const killGroup = (pid, sig, kill) => { try { kill(-pid, sig); return true } catch (_) { return false } }
/** @typedef {(cmd: string, args: string[], opts?: object) => unknown} Run */
/** Windows: the browser and every process under it (renderers, GPU, network and storage utilities, crashpad), by
 * `taskkill /T /F`. Only for a browser Node has not yet seen exit: until then Node holds its handle, and Windows hands
 * a pid out again only once no handle to it is left, so the pid is still the browser's.
 * @param {number} pid @param {Run} run */
const killTreeWin = (pid, run) => { try { run('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore', windowsHide: true, timeout: 30000 }) } catch (_) {} }

// Windows: what is left that names the profile, once the browser is gone. taskkill /T reads the tree and then ends it,
// and a browser still alive in between starts its services again (StorageService, Unzipper, ProcessorMetrics,
// Quarantine were found alive after demo-browser had exited, 26.12, their parent gone): they are out of any tree by
// then, and they held and wrote the profile after closeBrowser had removed it. Every Chrome process carries the profile
// path on its command line, and the profile is a fresh mkdtemp of this run, so a process naming it is one of ours
// whoever its parent is now. Only such a path is swept: absolute, its last part a test profile's name (PROFILE_NAME).
// The profile goes to PowerShell in the environment, not on its command line, so the query never finds itself. Bounded
// (30 s), as the taskkill above is: a CIM query that hangs must not hold a suite's teardown or exit handler for ever.
const SWEEP_PS = "$p = $env:POS_BROWSER_PROFILE; if ($p) { Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.Contains($p) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $_.ProcessId } }"
/** A test profile's directory name: pos-<suite>-…, then the six characters mkdtemp adds. */
export const PROFILE_NAME = /^pos-[a-z0-9-]+-[A-Za-z0-9]{6}$/
/** Whether a profile may be swept by its path: absolute, and named as the suites name their profiles.
 * @param {string} profile */
export const sweepable = (profile) => path.isAbsolute(profile) && PROFILE_NAME.test(path.basename(profile))
/** @param {string} profile @param {Run} run @param {(line: string) => void} log */
const killNamingWin = (profile, run, log) => {
  if (!sweepable(profile)) return
  /** @type {any} */ let r
  try { r = run('powershell', ['-NoProfile', '-NonInteractive', '-Command', SWEEP_PS], { stdio: 'ignore', windowsHide: true, timeout: 30000, env: { ...process.env, POS_BROWSER_PROFILE: profile } }) } catch (e) { r = { error: e } }
  // A stand-in run (tests) returns nothing; a real one returns spawnSync's result.
  if (r && (r.error || r.status !== 0)) log(`  closeBrowser: the sweep of processes naming ${profile} failed (${r.error ? (r.error.code || r.error.message) : `exit ${r.status}`})`)
}

/** Each live process (zombies left out) and its process group, read without waiting: /proc on Linux, `ps` elsewhere.
 * @returns {Map<number, number>} pid → process group id */
function groupsNow () {
  const m = new Map()
  if (fs.existsSync('/proc/self/stat')) {
    for (const d of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(d)) continue
      // After the last ')': state ppid pgrp ...
      try { const st = fs.readFileSync(`/proc/${d}/stat`, 'utf8'); const f = st.slice(st.lastIndexOf(')') + 2).split(' '); if (f[0] !== 'Z') m.set(Number(d), Number(f[2])) } catch (_) {}
    }
    return m
  }
  const r = spawnSync('ps', ['-A', '-o', 'pid=,pgid=,stat='], { encoding: 'utf8' })
  for (const l of (r.stdout || '').split('\n')) { const [a, b, s] = l.trim().split(/\s+/); if (+a > 0 && +b > 0 && !String(s).startsWith('Z')) m.set(+a, +b) }
  return m
}

/** Whether the browser's process group may be signalled: only when a read finds a live helper in it (a process of the
 * group other than its leader). A group none of whose members lives is not signalled at all, and once the browser has
 * exited, a live process whose pid is the group's number is a newcomer that took the number over (it can, once the
 * group is empty), so that group is not ours and is left alone.
 * @param {number} pgid the browser's pid, which is its group's number (BROWSER_SPAWN)
 * @param {boolean} browserRunning whether the browser itself is still running
 * @param {Map<number, number>} groups pid → process group id, as groupsNow reads them
 * @returns {boolean} */
export function groupHasOurHelpers (pgid, browserRunning, groups) {
  let helper = false
  for (const [pid, g] of groups) {
    if (g !== pgid) continue
    if (pid === pgid) { if (!browserRunning) return false } else helper = true
  }
  return helper || (browserRunning && groups.get(pgid) === pgid)
}
const sleepSync = (/** @type {number} */ ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/** On a process's way out (an `exit` or signal handler, where nothing can be awaited, as when scripts/lib/stop-at-expect.mjs
 * ends a run under a mutation lock and the suite's own `finally` never comes): the browser and every helper killed, then
 * its profile and the short scratch made for it (under /tmp, outside the lock's private temp directory) removed, the
 * removal retried until it stays gone, since a helper still letting go can write one back. Off Windows: the tree is read
 * first (a helper whose parent died goes to init and is no longer found from the browser), then the browser's process
 * group and each process of the tree get SIGKILL.
 * @param {{ pid?: number, exitCode: number | null, signalCode: NodeJS.Signals | string | null } | null | undefined} proc
 * @param {string | null | undefined} profile
 * @param {{ platform?: string, parents?: () => Map<number, number>, groups?: () => Map<number, number>, kill?: Kill, run?: Run, wait?: (ms: number) => unknown, log?: (line: string) => void }} [opts] for tests */
export function killBrowserSync (proc, profile, { platform = process.platform, parents = parentsNow, groups = groupsNow, kill = (pid, sig) => { process.kill(pid, sig) }, run = spawnSync, wait = sleepSync, log = (line) => { console.error(line) } } = {}) {
  if (proc && proc.pid) {
    const running = proc.exitCode === null && proc.signalCode === null
    if (platform === 'win32') { if (running) killTreeWin(proc.pid, run) }
    else {
      // The group outlives its leader: a browser that crashed first still has its helpers in it, so the group is killed
      // whatever became of the browser (outside review of #704), but only when a read of the process groups finds a live
      // helper in it (groupHasOurHelpers): with every member gone its number can be handed out again, and a signal to it
      // could reach an unrelated process. The browser's pid and tree only while it runs: once it is gone its pid may name
      // another process. Callers start the browser with BROWSER_SPAWN, so the group is the browser's own
      // (browser-teardown.test reads that).
      /** @type {number[]} */
      let tree = []
      if (running) { try { tree = descendantsOf(proc.pid, parents()) } catch (_) {} }
      let ours = running
      try { ours = groupHasOurHelpers(proc.pid, running, groups()) } catch (_) {}
      if (ours) killGroup(proc.pid, 'SIGKILL', kill)
      if (running) for (const pid of [proc.pid, ...tree]) { try { kill(pid, 'SIGKILL') } catch (_) {} }
    }
  }
  if (!profile) return
  if (platform === 'win32') killNamingWin(profile, run, log)
  const scratch = shortScratch.get(profile) ?? ''
  shortScratch.delete(profile)
  const dirs = [profile, scratch].filter(Boolean)
  // Gone, then still gone 200 ms later, or ten tries (about two seconds).
  for (let i = 0; i < 10; i++) {
    for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }) } catch (_) {} }
    if (dirs.some((d) => fs.existsSync(d))) { wait(200); continue }
    wait(200)
    if (dirs.every((d) => !fs.existsSync(d))) return
  }
}

/** A suite's browser, killed with its helpers and its profile removed however the run ends: on `exit` (stop-at-expect's
 * process.exit skips the suite's `finally`) and on SIGTERM, SIGINT or SIGHUP (a lock's timeout sends SIGTERM, and on a
 * signal `exit` never fires). `get` returns [proc, profile] as they are at that moment.
 * @param {() => [any, string | null | undefined]} get
 * @param {{ on?: { on: (ev: string, fn: () => void) => unknown, once: (ev: string, fn: () => void) => unknown }, exit?: (code: number) => void, drop?: (proc: any, profile: string | null | undefined) => void }} [opts] for tests */
export function killOnExit (get, { on = process, exit = (code) => process.exit(code), drop = killBrowserSync } = {}) {
  const end = () => { const [proc, profile] = get(); drop(proc, profile) }
  on.on('exit', end)
  for (const [sig, n] of /** @type {[string, number][]} */ ([['SIGTERM', 15], ['SIGINT', 2], ['SIGHUP', 1]])) on.once(sig, () => { end(); exit(128 + n) })
}

/** How long closeBrowser keeps trying to remove a profile that a file in it still holds (EBUSY, EPERM, ENOTEMPTY). */
export const PROFILE_REMOVE_MS = 30000

/** End the browser (kill, 5 s; SIGKILL, 2 s), then remove the profile, retrying with a growing pause for up to
 * PROFILE_REMOVE_MS while a file is held. Off Windows, a helper of the browser's process group still alive once the
 * browser is gone (a browser that crashed before the test closed it, or a helper slow to follow it out) gets SIGKILL,
 * under the guard of groupHasOurHelpers. On Windows the first kill is taskkill of the whole tree: a kill() there ends
 * the main process alone, and its helpers went on holding and writing the profile after it had been removed, so on a
 * busy PC the suite was red for a profile left in its temp directory (26.12). Once the browser is gone, every process
 * still naming the profile on its command line is ended as well (killNamingWin): services it started again during the
 * kill are out of its tree by then.
 * Resolves true once the profile is gone and has stayed gone; false, with a line on stderr naming it and the last
 * error, when it is still there after PROFILE_REMOVE_MS. It is then left for the runner's leftover check to name.
 * @param {import('node:child_process').ChildProcess | null | undefined} proc
 * @param {string | null | undefined} profile
 * @param {{ platform?: string, groups?: () => Map<number, number>, kill?: Kill, run?: Run, removeMs?: number, quietMs?: number, log?: (line: string) => void }} [opts] for tests
 * @returns {Promise<boolean>} */
export async function closeBrowser (proc, profile, { platform = process.platform, groups = groupsNow, kill = /** @type {Kill} */ ((pid, sig) => { process.kill(pid, sig) }), run = spawnSync, removeMs = PROFILE_REMOVE_MS, quietMs = 500, log = (line) => { console.error(line) } } = {}) {
  if (proc && proc.exitCode === null && proc.signalCode === null) {
    const exited = new Promise((resolve) => { proc.once('exit', resolve); proc.once('error', resolve) })
    const within = (/** @type {number} */ ms) => Promise.race([exited.then(() => true), sleep(ms).then(() => false)])
    // The group first, where the browser leads one (BROWSER_SPAWN): its helpers go with it. On Windows the tree, while
    // the browser still runs; a kill() of the browser alone is the fallback.
    const signal = (/** @type {NodeJS.Signals} */ sig) => {
      if (platform === 'win32' && proc.pid && sig === 'SIGTERM') { killTreeWin(proc.pid, run); return }
      if (!(platform !== 'win32' && proc.pid && killGroup(proc.pid, sig, kill))) { try { proc.kill(sig) } catch (_) {} }
    }
    signal('SIGTERM')
    if (!(await within(5000))) { signal('SIGKILL'); await within(2000) }
  }
  // The browser is gone now, by our hand or its own crash: whatever of its group outlived it goes too (outside review of #704).
  if (proc && proc.pid && platform !== 'win32') {
    let left = false
    try { left = groupHasOurHelpers(proc.pid, proc.exitCode === null && proc.signalCode === null, groups()) } catch (_) {}
    if (left) killGroup(proc.pid, 'SIGKILL', kill)
  }
  if (!profile) return true
  // Windows: a service the browser started again while taskkill ended its tree is out of the tree by now (killNamingWin).
  if (platform === 'win32') killNamingWin(profile, run, log)
  const dirs = [profile, ...(shortScratch.has(profile) ? [String(shortScratch.get(profile))] : [])]
  shortScratch.delete(profile)
  // Helpers can recreate a profile just after the parent exits. Require a quiet interval,
  // rather than returning on the first successful removal.
  let absentSince = null
  // While a file is held (a helper still letting go, a scanner reading it), the pause grows: 200 ms, doubled up to 2 s.
  let pause = 200
  let lastError = ''
  for (const t = Date.now(); ; await sleep(pause)) {
    if (dirs.some((d) => fs.existsSync(d))) absentSince = null
    for (const d of dirs) {
      try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 }) } catch (e) { lastError = String(/** @type {NodeJS.ErrnoException} */ (e).code || e) }
    }
    if (dirs.every((d) => !fs.existsSync(d))) {
      absentSince ??= Date.now()
      if (Date.now() - absentSince >= quietMs) return true
      pause = 200
    } else { absentSince = null; pause = Math.min(pause * 2, 2000) }
    if (Date.now() - t > removeMs) {
      const left = dirs.filter((d) => fs.existsSync(d))
      if (!left.length) return true
      log(`  closeBrowser: ${left.join(', ')} still there after ${removeMs} ms${lastError ? ` (last error ${lastError})` : ''}`)
      return false
    }
  }
}
