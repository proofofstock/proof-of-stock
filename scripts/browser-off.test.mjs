// scripts/browser-off.test.mjs: POS_BROWSER_TEST=off, the deploy gate's setting (scripts/deploy.sh). Every browser
// suite says SKIP and passes under it, whatever is installed: the host has Chrome since 17.12 (for the host canary), and
// its fonts and user are not CI's. Under POS_BROWSER_TEST=required a browser that will not start is still a failure.
// Each suite is run with CHROME_BIN naming a "browser" that will not start (Node itself): under off it skips and says
// why; with neither setting, and in CI under required, it fails and never skips.
// Run: node scripts/browser-off.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { stopAtExpect } from './lib/stop-at-expect.mjs'

let passed = 0, failed = 0
// Under a mutation lock the required line ends the run (scripts/lib/stop-at-expect.mjs): every browser suite is run
// three times here, and the rest of them only spend the lock shard's time.
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); console.log(l); stopAtExpect(l) } }

// Every test that starts a browser: it names Chrome's flags, the launcher or a Chrome path. The launcher's own unit test
// starts none (it drives a fake), so it is not one.
const files = []
const walk = (d) => { for (const n of fs.readdirSync(d)) { if (n === 'node_modules' || n.startsWith('.')) continue; const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else if (n.endsWith('.test.mjs')) files.push(p.split(path.sep).join('/')) } }
walk('.')
const self = 'scripts/browser-off.test.mjs'
// Found by any way of driving a browser (Chrome's flags, the launcher, a browser's path or name, the DevTools protocol),
// not by one spelling (outside review of #578), and never fewer than the ones known on 17.12.
const DRIVES = /CHROME_FLAGS|launchBrowser|chrome\.exe|google-chrome|chromium|msedge|DevToolsActivePort|webSocketDebuggerUrl|remote-debugging|puppeteer|playwright/i
// Not suites: the launcher's and the teardown's unit tests drive fakes; the two skip tests run a suite as a child.
const NOT_SUITES = new Set([self, 'apps/browser-launch-flags.test.mjs', 'apps/demo-browser-launch.test.mjs', 'apps/browser-teardown.test.mjs', 'apps/demo-csp-browser-skip.test.mjs', 'packages/buy-skill/buy-stock-token/scripts/page-browser-cleanup.test.mjs'])
const suites = files.filter((f) => !NOT_SUITES.has(f) && DRIVES.test(fs.readFileSync(f, 'utf8')))
const KNOWN = ['apps/demo-browser.test.mjs', 'apps/demo-csp-browser.test.mjs', 'apps/impostors-layout-browser.test.mjs', 'apps/landing-ledger-motion-browser.test.mjs', 'apps/landing-rhythm-browser.test.mjs', 'apps/layout-overflow-browser.test.mjs', 'apps/stats-layout-browser.test.mjs', 'packages/buy-skill/buy-stock-token/scripts/page-browser.test.mjs', 'scripts/canary-browser.test.mjs']
check('every browser suite known on 17.12 is found, and any new one with them', KNOWN.every((k) => suites.includes(k)), suites.join(' '))

// A real launch failure, and nothing else: the process exited 1 on its own (never killed by the timeout or a buffer, which
// leave status null), a FAIL line says the browser run failed because the browser did not come up, no script error
// crashed it first, and nothing says skip in any case (outside review of #577).
const launchFailed = (status, out) => status === 1 && /^\s*FAIL the browser run[^\n]*(DevToolsActivePort|did not start)/m.test(out) && !/skip/i.test(out) && !/\b(TypeError|ReferenceError|SyntaxError|RangeError)\b/.test(out)
const run = (file, extra) => {
  const env = { ...process.env, CHROME_BIN: process.execPath, ...extra }
  for (const k of ['CI', 'POS_BROWSER_TEST']) if (!(k in extra)) delete env[k]
  delete env.MUTATE_LOCK_EXPECT // the lock's line is this suite's, never a suite it runs
  const r = spawnSync(process.execPath, [file], { env, encoding: 'utf8', timeout: 120_000 })
  return { status: r.status, out: (r.stdout || '') + (r.stderr || '') }
}
for (const f of suites) {
  // Under off: skipped for that reason and no other (a skip for any other reason is red here, outside review of #578).
  const off = run(f, { POS_BROWSER_TEST: 'off' })
  check(`${f}: POS_BROWSER_TEST=off skips it, saying so, and passes, with a browser on the path`, off.status === 0 && /SKIP[^\n]*POS_BROWSER_TEST=off/.test(off.out) && !/\n {2}FAIL /.test(off.out), `exit ${off.status}: ${off.out.slice(-240)}`)
  // A browser that will not start, outside CI: a failure, never a skip; nothing but off makes it skip.
  const dead = run(f, {})
  check(`${f}: ...with neither, a browser that will not start fails it as a launch failure, never a skip or a crash`, launchFailed(dead.status, dead.out), `exit ${dead.status}: ${dead.out.slice(-240)}`)
  // ...and in CI under required, the same.
  const req = run(f, { POS_BROWSER_TEST: 'required', CI: 'true' })
  check(`${f}: ...in CI under POS_BROWSER_TEST=required too`, launchFailed(req.status, req.out), `exit ${req.status}: ${req.out.slice(-240)}`)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
