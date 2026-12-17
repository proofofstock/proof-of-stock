// apps/demo-csp-browser-skip.test.mjs: what apps/demo-csp-browser.test.mjs says when its browser will not start (outside
// review of #568). Run with a "browser" that is not one (Node itself, which refuses Chrome's flags and exits):
//   - in CI, not required: the browser part is skipped, and the line counts the checks that did run, never "0 passed,
//     0 failed" (a FAIL among them would fail the file);
//   - with POS_BROWSER_TEST=required: a failure, never a skip.
// Run: node apps/demo-csp-browser-skip.test.mjs
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const file = fileURLToPath(new URL('./demo-csp-browser.test.mjs', import.meta.url))
// A real launch failure, and nothing else: the process exited 1 on its own (never killed by the timeout or a buffer, which
// leave status null), a FAIL line says the browser run failed because the browser did not come up, no script error
// crashed it first, and nothing says skip in any case (outside review of #577).
const launchFailed = (status, out) => status === 1 && /^\s*FAIL the browser run[^\n]*(DevToolsActivePort|did not start)/m.test(out) && !/skip/i.test(out) && !/\b(TypeError|ReferenceError|SyntaxError|RangeError)\b/.test(out)
const run = (extra) => {
  const env = { ...process.env, CI: 'true', CHROME_BIN: process.execPath, ...extra }
  if (!extra.POS_BROWSER_TEST) delete env.POS_BROWSER_TEST
  return spawnSync(process.execPath, [file], { env, encoding: 'utf8', timeout: 120_000 })
}

const skipped = run({})
const out = skipped.stdout || ''
check('in CI with a browser that will not start: the browser part is skipped, and says so', /the browser part skipped/.test(out), out.slice(-300))
check('...counting the checks that did run, never "0 passed, 0 failed"', /\n(\d+) passed, 0 failed \(the browser part skipped\)/.test(out) && !/\n0 passed, 0 failed/.test(out), out.slice(-300))
check('...and exits 0 only because none of them failed', skipped.status === 0 && !/\n {2}FAIL /.test(out), `exit ${skipped.status}`)

const required = run({ POS_BROWSER_TEST: 'required' })
check('with POS_BROWSER_TEST=required the same browser is a launch failure, never a skip or a crash', launchFailed(required.status, (required.stdout || '') + (required.stderr || '')), `exit ${required.status}: ${(required.stdout || '').slice(-200)}`)

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
