// scripts/canary-browser.test.mjs: the browser canary's own parts (owner, 16.12: "put up watchmen"), and one run of it
// against this app on the loopback with no data, where /now ranks nothing and the check must say so.
// Nothing here reaches the live site. With no browser the run part says SKIP, unless POS_BROWSER_TEST=required.
// Run: node scripts/canary-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import http from 'node:http'
import { CHECK_NAMES, KNOWN_NOISE, isNoise, lineOf, annotationOf, runBrowserCanary } from './canary-browser.mjs'
import { createStocksWeb } from '../apps/stocks-web.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l) } }

console.log('the checks and their lines')
check('five checks, the ones the owner asked for, in order', CHECK_NAMES.join() === 'demo,terminal,overflow,exam,now', CHECK_NAMES.join())
check('a failure line names the check and the URL, and says why', lineOf('/now ranks at least one token on base', 'https://proofofstock.com/now#base', false, '0 rows') === '  FAIL /now ranks at least one token on base (https://proofofstock.com/now#base): 0 rows')
const ann = annotationOf('x', 'https://proofofstock.com/demo', 'a::b\nc')
check('...and its GitHub annotation too, on one line, with no second command smuggled in by the detail', ann.startsWith('::error title=canary: x::https://proofofstock.com/demo ') && ann.split('::').length === 3 && !ann.includes('\n'), ann)
check('only Cloudflare\'s beacon is known noise (decided 16.12: turned off at the edge; scripts/canary.mjs fails on it on its own)', KNOWN_NOISE.length === 2 && isNoise("Loading the script 'https://static.cloudflareinsights.com/beacon.min.js/v1' violates") && !isNoise("Connecting to 'https://mainnet.base.org/' violates") && !isNoise("Connecting to 'https://api.coinbase.com/v1/tokenized-stocks' violates") && !isNoise("Loading the script 'https://cdn.example.net/tag.js' violates the following Content Security Policy directive: \"script-src 'self'\""))

console.log('the workflow: one step per check, each run whatever the one before it did')
const wf = fs.readFileSync(new URL('../.github/workflows/canary.yml', import.meta.url), 'utf8')
for (const n of CHECK_NAMES) {
  const m = wf.match(new RegExp(`- name: '(browser: [^'\\n]+)'\\n\\s*if: \\$\\{\\{ !cancelled\\(\\) \\}\\}\\n\\s*timeout-minutes: \\d+\\n\\s*env:\\n\\s*POS_BROWSER_TEST: required\\n\\s*run: node scripts/canary-browser\\.mjs ${n}\\n`))
  check(`${n}: a step named by what it looks at, run even after a failed step, a browser that does not start a failure`, !!m, n)
}
check('...the program\'s own canary is a named step too (stp-health reads the failed steps by name)', /- name: 'site: [^'\n]+'\n\s*run: node scripts\/canary\.mjs\n/.test(wf))
check('...and still no secret in it', !/secrets\./.test(wf))

console.log('a run against this app with no data')
const CANDIDATES = [process.env.CHROME_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean)
// POS_BROWSER_TEST=off: no browser here, whatever is installed (the deploy gate on the host, scripts/deploy.sh).
const hasBrowser = process.env.POS_BROWSER_TEST !== 'off' && CANDIDATES.some((p) => { try { return fs.statSync(p).isFile() } catch (_) { return false } }) && typeof WebSocket === 'function'
if (!hasBrowser) {
  if (process.env.POS_BROWSER_TEST === 'required') check('a browser to run the canary in', false, 'none found (set CHROME_BIN)')
  else console.log(`  SKIP ${process.env.POS_BROWSER_TEST === 'off' ? 'POS_BROWSER_TEST=off' : 'no Chrome, Edge or Chromium found (set CHROME_BIN)'}`)
} else {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-canary-browser-'))
  const port = await new Promise((resolve) => { const srv = net.createServer().listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)) }) })
  const app = createStocksWeb({ listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, publicOrigin: `http://127.0.0.1:${port}` })
  await app.start(port, '127.0.0.1')
  try {
    const lines = []
    const res = await runBrowserCanary({ names: ['now'], site: `http://127.0.0.1:${port}`, log: (l) => lines.push(l), annotate: true })
    const empties = res.filter((r) => /ranks at least one token/.test(r.name))
    check('with no readings, /now ranks nothing, and the canary fails on every chain', empties.length === 2 && empties.every((r) => !r.ok), JSON.stringify(res))
    check('...each failure line naming the chain\'s URL, with an annotation under it', lines.some((l) => /^ {2}FAIL \/now ranks at least one token on base \(http:\/\/127\.0\.0\.1:\d+\/now#base\): no section for it$/.test(l)) && lines.some((l) => l.startsWith('::error title=canary: /now ranks at least one token on robinhood::')), lines.join('\n'))
    check('...and that the page lists neither chain', res.some((r) => r.name === '/now lists both chains' && !r.ok && r.detail === '[]'), JSON.stringify(res))
    // The /impostors bug of 16.12, made small: a table wider than its box, the box clipping it. Then the fix: the box scrolls.
    let wrap = 'hidden'
    const rows = Array.from({ length: 4 }, (_, i) => `<tr><td>row ${i}</td><td style="white-space:nowrap">${'6,668 wallets · 4,109 real · $2,267,874.12 '.repeat(3)}</td></tr>`).join('')
    const page = (p) => p === '/impostors'
      ? `<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body style="margin:0"><main style="max-width:900px;margin:auto"><div class="ir-wrap" style="overflow-x:${wrap}"><table class="ir-table">${rows}</table></div></main></body></html>`
      : '<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body><p>home</p></body></html>'
    const site = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(page(new URL(req.url, 'http://x').pathname)) })
    await new Promise((r) => site.listen(0, '127.0.0.1', r))
    const base = `http://127.0.0.1:${site.address().port}`
    try {
      const cutRun = await runBrowserCanary({ names: ['overflow'], site: base, log: () => {} })
      const imp = cutRun.filter((r) => r.url.endsWith('/impostors'))
      check('the overflow check goes red on a table cut by its box (the /impostors bug), at both widths, naming the box', imp.length === 2 && imp.every((r) => !r.ok && /cut by div\.ir-wrap/.test(r.detail)), JSON.stringify(imp))
      check('...while a page with nothing cut stays green', cutRun.filter((r) => r.url === base + '/').every((r) => r.ok), JSON.stringify(cutRun))
      wrap = 'auto'
      const held = await runBrowserCanary({ names: ['overflow'], site: base, log: () => {} })
      check('...and the same table in a box that scrolls is held whole: green', held.every((r) => r.ok), JSON.stringify(held))
    } finally { site.close() }
  } finally {
    await app.stop()
    try { fs.rmSync(empty, { recursive: true, force: true }) } catch (_) {}
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
