// scripts/browser-off.test.mjs: POS_BROWSER_TEST=off, the deploy gate's setting (scripts/deploy.sh). Every browser
// suite says SKIP and passes under it, whatever is installed: the host has Chrome since 17.12 (for the host canary), and
// its fonts and user are not CI's. Under POS_BROWSER_TEST=required a browser that will not start is still a failure.
// Each suite is run with CHROME_BIN naming a "browser" (Node itself), so only `off` can make it skip.
// Run: node scripts/browser-off.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

// Every test that starts a browser: it names Chrome's flags, the launcher or a Chrome path. The launcher's own unit test
// starts none (it drives a fake), so it is not one.
const files = []
const walk = (d) => { for (const n of fs.readdirSync(d)) { if (n === 'node_modules' || n.startsWith('.')) continue; const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else if (n.endsWith('.test.mjs')) files.push(p.split(path.sep).join('/')) } }
walk('.')
const self = 'scripts/browser-off.test.mjs'
const suites = files.filter((f) => f !== self && f !== 'apps/demo-browser-launch.test.mjs' && /CHROME_FLAGS|launchBrowser|chrome\.exe|google-chrome/.test(fs.readFileSync(f, 'utf8')))
check('the browser suites are found (nine as of 17.12)', suites.length >= 9, suites.join(' '))

const run = (file, extra) => {
  const env = { ...process.env, CHROME_BIN: process.execPath, ...extra }
  for (const k of ['CI', 'POS_BROWSER_TEST']) if (!(k in extra)) delete env[k]
  return spawnSync(process.execPath, [file], { env, encoding: 'utf8', timeout: 60_000 })
}
for (const f of suites) {
  const r = run(f, { POS_BROWSER_TEST: 'off' })
  const out = (r.stdout || '') + (r.stderr || '')
  check(`${f}: POS_BROWSER_TEST=off skips it and passes, with a browser on the path`, r.status === 0 && /SKIP/.test(out) && !/\n {2}FAIL /.test(out), `exit ${r.status}: ${out.slice(-240)}`)
}

const req = run('apps/demo-csp-browser.test.mjs', { POS_BROWSER_TEST: 'required', CI: 'true' })
check('POS_BROWSER_TEST=required with a browser that will not start is still a failure, never a skip', req.status !== 0 && !/SKIP/.test(req.stdout || ''), `exit ${req.status}: ${(req.stdout || '').slice(-200)}`)

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
