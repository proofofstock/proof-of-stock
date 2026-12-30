// @ts-check
// scripts/lib/test-memory-files.mjs: a directory for a test that is kept in memory, for code that writes its files through
// `node:fs`. A suite that plays days of a five-minute timer writes the same few small files tens of thousands of times: on
// a disk that is nearly all of its time. How a file is written (whole or not at all, a full disk) is for a test on a real
// directory (scripts/lib/test-tmp.mjs).
//
// Only the calls named here, only for paths under a directory given out here; every other path goes to the disk as before.
// A call of `node:fs` that is not here finds nothing there, so a test that needs one fails rather than passes.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ROOT = path.join(os.tmpdir(), `memory-files-${process.pid}`) + path.sep
/** @type {Map<string, { text: string, at: number }>} */
const files = new Map()
/** The open ones: made by openSync(file, 'wx'), as a lock file is. @type {Map<number, string>} */
const open = new Map()
let patched = false, dirs = 0, fds = -1000

const keyOf = (/** @type {unknown} */ p) => (typeof p === 'string' && path.resolve(p).startsWith(ROOT) ? path.resolve(p) : null)
const fault = (/** @type {string} */ code, /** @type {string} */ p) => Object.assign(new Error(`${code}: ${p}`), { code })
const have = (/** @type {string} */ k) => { const f = files.get(k); if (!f) throw fault('ENOENT', k); return f }

function patch () {
  patched = true
  const real = /** @type {any} */ (fs)
  /** @param {string} name @param {(k: string, ...rest: any[]) => unknown} own */
  const on = (name, own) => {
    const disk = real[name]
    real[name] = (/** @type {any[]} */ ...a) => { const k = keyOf(a[0]); return k === null ? disk.apply(fs, a) : own(k, ...a.slice(1)) }
  }
  on('mkdirSync', () => undefined)
  on('writeFileSync', (k, text) => { files.set(k, { text: String(text), at: Date.now() }) })
  on('readFileSync', (k) => have(k).text)
  on('existsSync', (k) => files.has(k))
  on('statSync', (k) => { const f = have(k); return { size: Buffer.byteLength(f.text), mtimeMs: f.at } })
  on('unlinkSync', (k) => { have(k); files.delete(k) })
  on('rmSync', (k, o) => { if (!o?.force) have(k); files.delete(k) })
  on('renameSync', (k, to) => { const f = have(k), into = keyOf(to); if (into === null) throw fault('EXDEV', String(to)); files.delete(k); files.set(into, f) })
  on('openSync', (k, flag) => { if (flag !== 'wx') throw fault('ENOSYS', k); if (files.has(k)) throw fault('EEXIST', k); files.set(k, { text: '', at: Date.now() }); open.set(--fds, k); return fds })
  const write = real.writeSync, close = real.closeSync
  real.writeSync = (/** @type {number} */ fd, /** @type {any[]} */ ...a) => { const k = open.get(fd); if (k === undefined) return write.call(fs, fd, ...a); have(k).text += String(a[0]); return String(a[0]).length }
  real.closeSync = (/** @type {number} */ fd) => { if (!open.delete(fd)) close.call(fs, fd) }
}

/** A new directory in memory, empty. @returns {string} */
export function memoryDir () {
  if (!patched) patch()
  return path.join(ROOT, String(++dirs))
}
