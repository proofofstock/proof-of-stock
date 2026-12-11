// scripts/lib/test-tmp.mjs: a temp directory for a test that is removed when the test's process ends, however it ends.
//
// A cleanup at the bottom of a suite runs only when the suite gets there: a red suite exits on its failure line first,
// and a mutation lock runs suites red on purpose, thousands of times a pass. Removal on `exit` covers a normal end,
// process.exit() on red and an uncaught throw. scripts/run-tests.mjs fails a suite that leaves anything behind.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const owned = new Set()
let hooked = false

/** fs.mkdtempSync under os.tmpdir(), removed on exit. Remove it earlier with fs.rmSync if the test is done with it. */
export function tempDir (prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  owned.add(dir)
  if (!hooked) {
    hooked = true
    process.on('exit', () => { for (const d of owned) { try { fs.rmSync(d, { recursive: true, force: true }) } catch (_) {} } })
  }
  return dir
}
