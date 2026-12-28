// @ts-check
// scripts/lib/run-group.mjs: run one command with everything it starts, and end all of it, every time.
//
// WHY. A mutation lock runs a suite, the suite starts children of its own (a shell script, a Python walker under it,
// a browser), and a mutation can make any of them hang. The harness used to run the suite with spawnSync and a
// timeout: on the timeout Node killed the suite's own process and nothing below it. On the self-hosted CI host a
// lock's `sh web-user.sh apply` and the `web-user-walk.py` it ran were found alive two days after their run had
// ended, reparented to init, still holding what they had open.
//
// WHAT THIS DOES INSTEAD, on Linux and macOS:
//   - the command starts in a process group of its own (spawn's `detached`, which is setsid), so one signal to the
//     group reaches every process under it that did not leave the group on purpose;
//   - on the time limit the group gets SIGTERM (a suite's own handlers can still put things away), then SIGKILL after a
//     grace period. The grace lasts only as long as the suite's own process: once it exits, what is left of its group
//     is SIGKILLed at once (next point), so a grandchild's SIGTERM handler has until the suite itself is gone;
//   - when the command ends, on time or not, whatever is still in its group is killed: a suite that exits leaving a
//     child behind leaves nothing;
//   - the output is capped (maxOutputBytes, 16 MiB by default). spawnSync stopped at 1 MB; an uncapped collector would
//     let a mutation that loops on a print fill the harness's memory before its time limit. Past the cap the group is
//     SIGKILLed and the run's status is 'overflow', which is no verdict, like 'timeout';
//   - the caller's `cleanup` (its temp directory) runs once the group is gone, when the run ends on its own, on its time
//     limit or on the cap. On the harness's own signal or deadline (killAllActive) it runs right after SIGKILL has been
//     sent to the group, without waiting for the kernel to reap it, because the process is about to exit: a process
//     that has been sent SIGKILL runs no more code of its own, but may not have been removed yet;
//   - what the command itself printed before process.exit() arrives: a Node command would lose what the pipe had no room
//     for, so it is started with scripts/lib/whole-output.mjs, which makes its writes wait for the reader. The tail can
//     still be lost when a child that shares its stdio is alive at the end, when a suite runs itself again with that
//     stdio, or when a child's exit cuts one very large write. That can make a caught mutation look uncaught, never the
//     other way round;
//   - every run in flight is listed, so the caller's SIGINT / SIGTERM handler ends them all with killAllActive().
//
// A PID IS ONLY SIGNALLED WHILE IT CANNOT BELONG TO ANYONE ELSE. On Linux a pid is not handed out again while a process
// group still uses it as its id, so the group can be signalled until it is empty; once the sweep after the exit has
// found it empty, the run is marked exited and nothing signals that pid again (killAllActive then only cleans up).
//
// WINDOWS has no process groups in this sense. There the tree is killed with `taskkill /T /F` on the time limit, on
// the cap and on a signal, which reaches every process still descended from the command, and only while the command
// itself is running: once Node has seen it exit its handle is closed, the pid can be given to an unrelated process at
// once, and a `taskkill /T /F` on it would end that process's whole tree. So there is no sweep after the exit there,
// and a run that has exited is only cleaned up by killAllActive. A grandchild whose parent has already
// exited is out of that tree; Node (libuv) on Windows puts the children it starts in a job object that ends them with
// their parent, so a Node suite that exits takes its own children with it. Dev machines only: CI runs Linux.
//
// ASYNC ON PURPOSE. spawnSync blocks the event loop, so a SIGTERM sent to the harness while a suite ran could not run
// its handler until the suite ended on its own, and a child in its own group no longer gets a terminal's Ctrl-C. With
// the loop free, the harness hears the signal at once and ends the group itself.
import { spawn, spawnSync } from 'node:child_process'
import path from 'node:path'

const WIN = process.platform === 'win32'

const WHOLE_OUTPUT = new URL('./whole-output.mjs', import.meta.url).href
/**
 * The environment for `cmd`: a Node command loads scripts/lib/whole-output.mjs first, so its last lines arrive (limits: header).
 * Windows writes to a pipe that way already, and another command's own children must not get it.
 * @param {string} cmd
 * @param {NodeJS.ProcessEnv} env
 * @returns {NodeJS.ProcessEnv}
 */
export function wholeOutputEnv (cmd, env) {
  if (WIN || (cmd !== process.execPath && path.basename(cmd) !== 'node')) return env
  return { ...env, NODE_OPTIONS: `${env.NODE_OPTIONS === undefined ? '' : env.NODE_OPTIONS + ' '}--import=${WHOLE_OUTPUT}` }
}

/** setTimeout's longest delay. A longer one overflows, and Node then fires it after 1 ms. */
export const MAX_TIMER_MS = 2 ** 31 - 1
/** A delay setTimeout keeps: `ms`, or the longest it can wait. @param {number} ms */
export const clampTimerMs = (ms) => Math.min(ms, MAX_TIMER_MS)

/** The output a run may write before it is ended: 16 MiB, against spawnSync's 1 MB. */
export const DEFAULT_MAX_OUTPUT_BYTES = 16 * 1024 * 1024

/**
 * @typedef {object} RunGroupOptions
 * @property {string} [cwd]
 * @property {NodeJS.ProcessEnv} [env]
 * @property {number} timeoutMs           the run's time limit
 * @property {number} [graceMs]           SIGTERM to SIGKILL on the time limit; ends early if the command itself exits
 * @property {number} [closeWaitMs]       how long to wait for the output pipes after the group is gone
 * @property {number} [maxOutputBytes]    stdout and stderr together; past it the group is SIGKILLed, status 'overflow'
 * @property {() => void} [cleanup]       runs exactly once: after the group is gone, or the spawn failed, or right
 *                                        after killAllActive() sent it SIGKILL
 */

/**
 * @typedef {object} RunGroupResult
 * @property {number | null | 'timeout' | 'overflow'} status   exit code; null when killed by a signal or not started;
 *                                                 'timeout' on the time limit; 'overflow' past maxOutputBytes
 * @property {NodeJS.Signals | null} signal
 * @property {string} out                          stdout then stderr, as spawnSync's two buffers joined (up to the cap)
 * @property {number | undefined} pid
 * @property {boolean} [spawnError]
 */

/**
 * Runs in flight: pid -> its cleanup, and whether the run has exited (its pid is then never signalled again).
 * @type {Map<number, { cleanup: () => void, exited: boolean }>}
 */
const active = new Map()

/**
 * Send `signal` to the whole group led by `pid` (Linux, macOS), or kill the process tree (Windows). A group or tree
 * that is already gone is not an error.
 * @param {number} pid
 * @param {NodeJS.Signals} signal
 */
export function killGroup (pid, signal) {
  if (WIN) {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    return
  }
  try { process.kill(-pid, signal) } catch (_) { /* ESRCH: nothing left in the group */ }
}

/**
 * Is any process left in the group led by `pid`? On Windows, only the process itself can be asked about.
 * @param {number} pid
 */
export function groupAlive (pid) {
  try { process.kill(WIN ? pid : -pid, 0); return true } catch (e) {
    return /** @type {NodeJS.ErrnoException} */ (e).code === 'EPERM'
  }
}

/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Kill what is left of the group and wait, briefly, until the kernel says it is empty (a killed process stays
 * visible until it is reaped).
 * @param {number} pid
 * @param {number} waitMs
 */
async function sweep (pid, waitMs) {
  if (!groupAlive(pid)) return
  killGroup(pid, 'SIGKILL')
  const until = Date.now() + waitMs
  while (groupAlive(pid) && Date.now() < until) await sleep(20)
}

/**
 * End every run in flight, now, and run its cleanup. Synchronous, for signal and exit handlers, where the event loop
 * is not coming back round. A run that has already exited (waiting for its pipes) is only cleaned up: its pid may be
 * someone else's by now.
 */
export function killAllActive () {
  for (const [pid, a] of [...active]) {
    active.delete(pid)
    // Never a pid whose run has exited: see "A PID IS ONLY SIGNALLED..." in the header.
    if (!a.exited) killGroup(pid, 'SIGKILL')
    a.cleanup()
  }
}

/** Pids of the runs in flight (for tests and reports). */
export const activePids = () => [...active.keys()]

/**
 * Run `cmd args` in a process group of its own, collect its output, and end the whole group on the time limit and
 * when the command ends.
 * @param {string} cmd
 * @param {string[]} args
 * @param {RunGroupOptions} opts
 * @returns {Promise<RunGroupResult>}
 */
export function runGroup (cmd, args, opts) {
  const graceMs = opts.graceMs ?? 3000
  const closeWaitMs = opts.closeWaitMs ?? 2000
  const maxOutputBytes = opts.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES
  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    if (opts.cleanup) opts.cleanup()
  }

  return new Promise((resolve) => {
    /** @type {import('node:child_process').ChildProcess} */
    let child
    try {
      child = spawn(cmd, args, { cwd: opts.cwd, env: wholeOutputEnv(cmd, opts.env ?? process.env), detached: !WIN, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (e) {
      cleanup()
      resolve({ status: null, signal: null, out: String(/** @type {Error} */ (e).message), pid: undefined, spawnError: true })
      return
    }
    const pid = child.pid
    const entry = { cleanup, exited: false }
    /** @type {Buffer[]} */ const stdout = []
    /** @type {Buffer[]} */ const stderr = []
    let bytes = 0
    let overflowed = false
    /** @param {Buffer[]} into */
    const collect = (into) => (/** @type {Buffer} */ c) => {
      if (overflowed) return
      bytes += c.length
      if (bytes <= maxOutputBytes) { into.push(c); return }
      // Past the cap: what came before it is kept, the run is ended now, and its pipes are dropped so nothing else
      // piles up. A run that has already exited is not signalled here (see the header); the sweep has it.
      overflowed = true
      // The pid-reuse rule in the header ("A PID IS ONLY SIGNALLED..."): an exited run is left to the sweep.
      if (pid !== undefined && !entry.exited) killGroup(pid, 'SIGKILL')
      child.stdout?.destroy(); child.stderr?.destroy()
    }
    child.stdout?.on('data', collect(stdout))
    child.stderr?.on('data', collect(stderr))

    let timedOut = false
    // The pipes' end, awaited without polling: on the common path it comes in the same moment as the exit, and a poll
    // would add its interval to each of the thousands of runs in a lock pass.
    const closed = new Promise((resolve) => child.on('close', () => resolve(true)))
    /** @type {NodeJS.Timeout | undefined} */ let graceTimer
    const limitTimer = pid === undefined
      ? undefined
      : setTimeout(() => {
        timedOut = true
        killGroup(pid, 'SIGTERM')
        graceTimer = setTimeout(() => killGroup(pid, 'SIGKILL'), clampTimerMs(graceMs))
      }, clampTimerMs(opts.timeoutMs))
    if (pid !== undefined) active.set(pid, entry)

    let settled = false
    /** @param {RunGroupResult} r */
    const finish = (r) => {
      if (settled) return
      settled = true
      clearTimeout(limitTimer)
      clearTimeout(graceTimer)
      if (pid !== undefined) active.delete(pid)
      cleanup()
      resolve(r)
    }

    child.on('error', (e) => {
      // A spawn that failed (ENOENT, EACCES) never gets a pid and never exits.
      if (pid === undefined) finish({ status: null, signal: null, out: String(e.message), pid, spawnError: true })
    })
    child.on('exit', async (code, signal) => {
      // The grace ends here: what is left of the group is SIGKILLed by the sweep below, SIGTERM handled or not.
      clearTimeout(limitTimer)
      clearTimeout(graceTimer)
      // Windows: Node has closed the handle, the pid is free to be reused, so it is not touched again (header: "A PID
      // IS ONLY SIGNALLED..." and WINDOWS).
      if (WIN) entry.exited = true
      else if (pid !== undefined) await sweep(pid, closeWaitMs)
      // The group is empty (or a member left it on purpose): from here its pid is not ours to signal.
      entry.exited = true
      // The pipes close once the last process holding them is gone. One that left the group on purpose (its own
      // setsid) can still hold them: it is not waited for past closeWaitMs.
      /** @type {NodeJS.Timeout | undefined} */ let waitTimer
      const gaveUp = new Promise((resolve) => { waitTimer = setTimeout(() => resolve(false), closeWaitMs) })
      const didClose = await Promise.race([closed, gaveUp])
      clearTimeout(waitTimer)
      if (!didClose) { child.stdout?.destroy(); child.stderr?.destroy() }
      const out = Buffer.concat(stdout).toString('utf8') + Buffer.concat(stderr).toString('utf8')
      finish({ status: overflowed ? 'overflow' : timedOut ? 'timeout' : code, signal, out, pid })
    })
  })
}
