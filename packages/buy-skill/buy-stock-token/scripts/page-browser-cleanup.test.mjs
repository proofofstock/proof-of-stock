// packages/buy-skill/buy-stock-token/scripts/page-browser-cleanup.test.mjs: page-browser.test.mjs leaves nothing in the
// temp folder on its early exits. Those are the exits that leaked (10.12): the stop at the line a mutation lock expects,
// the watchdog, and SIGTERM from a lock's time limit. The browser test's own last check cannot see them, because it
// never runs on those paths.
//
// Each case runs the browser test as a child with its own empty temp folder (TMPDIR, TEMP, TMP), watches that folder
// while the child runs, and after the child exits asks: did a browser profile appear (so the case meant something),
// and is any pos-buy-chrome-* or pos-grant-page-* folder left?
//
// With no browser on the machine the browser test says SKIP, and so does this one. SIGTERM is checked on POSIX only:
// on Windows a child cannot be sent a signal it can handle.
//
// Run: node packages/buy-skill/buy-stock-token/scripts/page-browser-cleanup.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const TEST = path.join(path.dirname(fileURLToPath(import.meta.url)), 'page-browser.test.mjs')
const OURS = /^pos-(buy-chrome|grant-page)-/
let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Runs the browser test with `env` in a fresh temp folder. `signal(tmp, seen)` may return a signal to send, once. */
async function run (env, { signal = null, limitMs = 150000 } = {}) {
  // Chrome on Linux keeps its singleton socket in a folder under TMPDIR, and a socket path has room for about 108
  // characters. Under a long temp folder (a run directory of its own) the browser would not start at all, so there the
  // child's folder is made in /tmp. Its name starts with pos-buy-chrome-, which the host's daily cleanup also removes.
  let root = os.tmpdir()
  if (process.platform !== 'win32' && (root + '/pos-buy-chrome-tXXXXXX/.org.chromium.Chromium.XXXXXX/SingletonSocket').length > 100) root = '/tmp'
  const tmp = fs.mkdtempSync(path.join(root, 'pos-buy-chrome-t'))
  const base = { ...process.env }
  // A lock running this file passes its own expectation; the children get only the case's.
  for (const k of ['MUTATE_LOCK_EXPECT', 'POS_BROWSER_TEST_FAIL', 'POS_BROWSER_TEST_WATCHDOG_MS', 'POS_BROWSER_TEST_BAD_STARTS', 'POS_BROWSER_TEST_BAD_PORTS']) delete base[k]
  const child = spawn(process.execPath, [TEST], { env: { ...base, TMPDIR: tmp, TEMP: tmp, TMP: tmp, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  child.stdout.on('data', (d) => { out += d }); child.stderr.on('data', (d) => { out += d })
  const exited = new Promise((resolve) => child.once('exit', (code, sig) => resolve({ code, sig })))
  const seen = new Set()
  let done = null, sent = null
  exited.then((r) => { done = r })
  const t0 = Date.now()
  while (!done && Date.now() - t0 < limitMs) {
    try { for (const n of fs.readdirSync(tmp)) if (OURS.test(n)) seen.add(n) } catch (_) {}
    if (signal && !sent) { const s = signal(tmp, seen); if (s) { sent = s; child.kill(s) } }
    await sleep(100)
  }
  if (!done) { child.kill('SIGKILL'); await exited }
  const left = fs.readdirSync(tmp).filter((n) => OURS.test(n))
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch (_) {}
  return { ...done, out, seen, left, timedOut: !done }
}

const profiles = (seen) => [...seen].filter((n) => n.startsWith('pos-buy-chrome-'))

console.log('the stop at the line a mutation lock expects, in the first scene')
{
  const label = 'the page loads with the request and a Connect button'
  const r = await run({ MUTATE_LOCK_EXPECT: 'FAIL ' + label, POS_BROWSER_TEST_FAIL: label })
  if (/SKIP the browser test/.test(r.out)) {
    console.log('  SKIP no browser to run the browser test with\n\n0 passed, 0 failed')
    process.exit(0)
  }
  check('the run stops there, red', r.code === 1 && /stopped at the line the mutation lock expects/.test(r.out), JSON.stringify({ code: r.code, tail: r.out.slice(-300) }))
  check('...a browser profile was made', profiles(r.seen).length === 1, [...r.seen].join(', '))
  check('...and nothing is left in the temp folder', r.left.length === 0, r.left.join(', '))
}

console.log('the same stop on the grant page, with its own temp folder open')
{
  const label = 'the grant page names the limit'
  const r = await run({ MUTATE_LOCK_EXPECT: 'FAIL ' + label, POS_BROWSER_TEST_FAIL: label })
  check('the run stops there, red', r.code === 1 && /stopped at the line the mutation lock expects/.test(r.out), JSON.stringify({ code: r.code, tail: r.out.slice(-300) }))
  check('...the grant folder was made', [...r.seen].some((n) => n.startsWith('pos-grant-page-')), [...r.seen].join(', '))
  check('...and nothing is left in the temp folder', r.left.length === 0, r.left.join(', '))
}

// A browser that dies before it writes DevToolsActivePort (a busy CI runner, 15.12) is started again, from a fresh
// profile; one that never comes up fails the run with the reason, never a skip or a pass.
console.log('a browser that does not start the first time')
{
  const label = 'the page loads with the request and a Connect button'
  const r = await run({ MUTATE_LOCK_EXPECT: 'FAIL ' + label, POS_BROWSER_TEST_FAIL: label, POS_BROWSER_TEST_BAD_STARTS: '1' })
  check('is started again, and the run goes on to the first scene', /retry: the browser did not start/.test(r.out) && r.code === 1 && /stopped at the line the mutation lock expects/.test(r.out), JSON.stringify({ code: r.code, tail: r.out.slice(-300) }))
  check('...from a fresh profile', profiles(r.seen).length === 2, [...r.seen].join(', '))
  check('...and nothing is left in the temp folder', r.left.length === 0, r.left.join(', '))
}
// The port file is there before the number is in it, and a browser can die right after writing it (a CI run, 27.12).
console.log('a browser whose port file is empty at first, and whose port then does not answer')
{
  const label = 'the page loads with the request and a Connect button'
  const r = await run({ MUTATE_LOCK_EXPECT: 'FAIL ' + label, POS_BROWSER_TEST_FAIL: label, POS_BROWSER_TEST_BAD_PORTS: '1' })
  check('an empty port file is waited for, a port that does not answer is a start that failed, and the run goes on', /retry: the browser did not start \(it wrote its port and did not answer/.test(r.out) && r.code === 1 && /stopped at the line the mutation lock expects/.test(r.out), JSON.stringify({ code: r.code, tail: r.out.slice(-300) }))
  check('...and nothing is left in the temp folder', r.left.length === 0, r.left.join(', '))
}
console.log('a browser that never starts')
{
  const r = await run({ POS_BROWSER_TEST: 'required', POS_BROWSER_TEST_BAD_STARTS: '9' })
  check('fails the run, saying so, after three tries', r.code === 1 && /FAIL the browser run completed: Error: the browser did not start in 3 attempts/.test(r.out) && !/SKIP/.test(r.out), JSON.stringify({ code: r.code, tail: r.out.slice(-300) }))
  check('...three profiles were made', profiles(r.seen).length === 3, [...r.seen].join(', '))
  check('...and nothing is left in the temp folder', r.left.length === 0, r.left.join(', '))
}

console.log('the watchdog')
{
  const r = await run({ POS_BROWSER_TEST_WATCHDOG_MS: '4000' })
  check('the run ends red at the watchdog', r.code === 1 && /FAIL the browser stopped answering within 4 s/.test(r.out), JSON.stringify({ code: r.code, tail: r.out.slice(-300) }))
  check('...a browser profile was made', profiles(r.seen).length === 1, [...r.seen].join(', '))
  check('...and nothing is left in the temp folder', r.left.length === 0, r.left.join(', '))
}

if (process.platform === 'win32') {
  console.log('SIGTERM: skipped, Windows cannot send a child a signal it handles')
} else {
  console.log('SIGTERM, as a lock\'s time limit sends it, once the browser is up')
  let upAt = 0
  const r = await run({}, {
    signal: (tmp, seen) => {
      const p = profiles(seen)[0]
      if (!upAt && p && fs.existsSync(path.join(tmp, p, 'DevToolsActivePort'))) upAt = Date.now()
      return upAt && Date.now() - upAt > 1500 ? 'SIGTERM' : null
    },
  })
  check('the run says it was stopped and exits 124, never as a red run', r.code === 124 && /stopped by SIGTERM, no verdict/.test(r.out), JSON.stringify({ code: r.code, sig: r.sig, tail: r.out.slice(-300) }))
  check('...a browser profile was made', profiles(r.seen).length === 1, [...r.seen].join(', '))
  check('...and nothing is left in the temp folder', r.left.length === 0, r.left.join(', '))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
