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
 * @param {{ platform?: string, parents?: () => Map<number, number>, kill?: Kill, run?: (cmd: string, args: string[], opts?: object) => unknown, wait?: (ms: number) => unknown }} [opts] for tests */
export function killBrowserSync (proc, profile, { platform = process.platform, parents = parentsNow, kill = (pid, sig) => { process.kill(pid, sig) }, run = spawnSync, wait = sleepSync } = {}) {
  if (proc && proc.pid && proc.exitCode === null && proc.signalCode === null) {
    if (platform === 'win32') { try { run('taskkill', ['/T', '/F', '/PID', String(proc.pid)], { stdio: 'ignore', windowsHide: true }) } catch (_) {} }
    else {
      /** @type {number[]} */
      let tree = []
      try { tree = descendantsOf(proc.pid, parents()) } catch (_) {}
      killGroup(proc.pid, 'SIGKILL', kill)
      for (const pid of [proc.pid, ...tree]) { try { kill(pid, 'SIGKILL') } catch (_) {} }
    }
  }
  if (!profile) return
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

/** End the browser (kill, 5 s; SIGKILL, 2 s), then remove the profile, retrying for up to 10 s while a file is held.
 * Off Windows, a helper of the browser's process group still alive once the browser is gone (a browser that crashed
 * before the test closed it, or a helper slow to follow it out) gets SIGKILL, under the guard of groupHasOurHelpers.
 * @param {import('node:child_process').ChildProcess | null | undefined} proc
 * @param {string | null | undefined} profile
 * @param {{ platform?: string, groups?: () => Map<number, number>, kill?: Kill }} [opts] for tests */
export async function closeBrowser (proc, profile, { platform = process.platform, groups = groupsNow, kill = /** @type {Kill} */ ((pid, sig) => { process.kill(pid, sig) }) } = {}) {
  if (proc && proc.exitCode === null && proc.signalCode === null) {
    const exited = new Promise((resolve) => { proc.once('exit', resolve); proc.once('error', resolve) })
    const within = (/** @type {number} */ ms) => Promise.race([exited.then(() => true), sleep(ms).then(() => false)])
    // The group first, where the browser leads one (BROWSER_SPAWN): its helpers go with it.
    const signal = (/** @type {NodeJS.Signals} */ sig) => { if (!(platform !== 'win32' && proc.pid && killGroup(proc.pid, sig, kill))) { try { proc.kill(sig) } catch (_) {} } }
    signal('SIGTERM')
    if (!(await within(5000))) { signal('SIGKILL'); await within(2000) }
  }
  // The browser is gone now, by our hand or its own crash: whatever of its group outlived it goes too (outside review of #704).
  if (proc && proc.pid && platform !== 'win32') {
    let ours = false
    try { ours = groupHasOurHelpers(proc.pid, proc.exitCode === null && proc.signalCode === null, groups()) } catch (_) {}
    if (ours) killGroup(proc.pid, 'SIGKILL', kill)
  }
  if (!profile) return
  const dirs = [profile, ...(shortScratch.has(profile) ? [String(shortScratch.get(profile))] : [])]
  shortScratch.delete(profile)
  // Helpers can recreate a profile just after the parent exits. Require a quiet interval,
  // rather than returning on the first successful removal.
  let absentSince = null
  for (const t = Date.now(); ; await sleep(200)) {
    if (dirs.some((d) => fs.existsSync(d))) absentSince = null
    for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 }) } catch (_) {} }
    if (dirs.every((d) => !fs.existsSync(d))) {
      absentSince ??= Date.now()
      if (Date.now() - absentSince >= 500) return
    } else absentSince = null
    if (Date.now() - t > 10000) return
  }
}
