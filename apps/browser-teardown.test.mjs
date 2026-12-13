// apps/browser-teardown.test.mjs: Chrome's scratch directory keeps its singleton socket path under the Unix limit.
// Under a lock run on the CI host (12.12) a TMPDIR inside the profile made that path too long, Chrome never started,
// and every browser suite skipped in CI. A profile with a short path keeps its scratch inside it; a long one gets a
// short directory of its own, which closeBrowser removes with the profile. Windows has no such limit.
//
// Run: node apps/browser-teardown.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromeEnv, closeBrowser, SOCKET_PATH_MAX } from './browser-teardown.mjs'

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

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
