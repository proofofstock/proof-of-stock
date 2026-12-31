// apps/now-gap-align-browser.test.mjs: /now's "Chain vs issuer" column in a real browser (owner, 22.12: the column
// "does not look good"; a pill on half the rows pushed their numbers left). At 375 px (the phone's cards) and at 800 and
// 1280 px (the table), every gap's number ends at the same right edge, held rows (marked "*") and quoted rows alike; the
// mark's slot is the same width on every row; no pill is drawn; the session is said once, in the table's caption; and
// in the table the column's head ends where its numbers do.
//
// The page is apps/stocks-now-page.mjs rendered from synthetic rows and served with the site's own CSS on the loopback.
// With no browser the suite says SKIP and passes, unless POS_BROWSER_TEST=required.
//
// Run: node apps/now-gap-align-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { nowPage } from './stocks-now-page.mjs'
import { launchBrowser, CHROME_FLAGS } from './demo-browser-launch.mjs'
import { chromeEnv, closeBrowser } from './browser-teardown.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const CANDIDATES = [
  process.env.CHROME_BIN,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean)
const BROWSER = process.env.POS_BROWSER_TEST === 'off' ? null : CANDIDATES.find((p) => { try { return fs.statSync(p).isFile() } catch (_) { return false } })
if (!BROWSER || typeof WebSocket !== 'function') {
  const why = !BROWSER ? (process.env.POS_BROWSER_TEST === 'off' ? 'POS_BROWSER_TEST=off' : 'no Chrome, Edge or Chromium found (set CHROME_BIN)') : 'this Node has no WebSocket'
  if (process.env.POS_BROWSER_TEST === 'required') { console.log('  FAIL ' + why); process.exit(1) }
  console.log(`  SKIP the browser test: ${why}\n\n0 passed, 0 failed`)
  process.exit(0)
}

// A Monday at 08:00 in New York: pre-market. Three rows' issuer prices stand since Friday's close (held: marked), three
// were quoted minutes ago (not marked); the gaps differ in length (+12.34%, -0.31%, +0.05%).
const NOW = Date.parse('2026-12-21T13:00:00Z')
const HELD = 230000
const A = (n) => '0x' + n.toString(16).padStart(2, '0').repeat(20)
const row = (symbol, i, premium, refAge) => ({ symbol, name: symbol, address: A(i), observed_at: '2026-12-21T12:58:00Z', premium, premium_refused: null, dex_price_usd: 100 * (1 + premium), reference_price_usd: 100, reference_age_s: refAge, liquidity_usd: 2500000 / i })
const rows = [row('NVDAc', 1, 0.0022, HELD), row('TSLAc', 2, -0.012, 240), row('AAPLc', 3, 0.1234, HELD), row('MSFTc', 4, 0.0005, 200), row('AMZNc', 5, -0.0031, HELD), row('GOOGc', 6, 0.031, 180)]
// The table stands in the order of the gap, the largest first, so the marks follow that order, not the rows' above.
const MARKS = [...rows].sort((a, b) => Math.abs(b.premium) - Math.abs(a.premium)).map((r) => (r.reference_age_s === HELD ? '*' : ''))
const HTML = nowPage({ chains: { base: { issuer: 'coinbase', listed: 6, priced: 6, unpriced: 0, stale: 0, rows, newest_reading_at: '2026-12-21T12:58:00Z' } }, market: { session: 'pre' }, impostors: { base: [] }, sources: { base: { registry: '#', reference: 'NAV' } }, dexSource: 'the pools', now: NOW, hideRh: true, assets: { css: 'style.css', docsCss: 'docs.css' } })
const CSS_DIR = new URL('./stocks-web/', import.meta.url)
const server = http.createServer((req, res) => {
  const u = req.url.split('?')[0]
  if (u === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(HTML) }
  if (u === '/style.css' || u === '/docs.css') { res.writeHead(200, { 'content-type': 'text/css' }); return res.end(fs.readFileSync(new URL('.' + u, CSS_DIR))) }
  res.writeHead(404); res.end()
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const PAGE = `http://127.0.0.1:${server.address().port}/`

let profile = null, proc = null, ws = null, nextId = 1
const pending = new Map()
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-nowgap-chrome-'))
  proc = spawn(BROWSER, [...CHROME_FLAGS, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', env: chromeEnv(profile) })
  let exited = null
  proc.on('exit', (c) => { exited = c }); proc.on('error', (e) => { exited = String(e) })
  const file = path.join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 100 && !fs.existsSync(file) && exited === null; i++) await sleep(100)
  if (!fs.existsSync(file)) throw new Error('ENOENT DevToolsActivePort' + (exited !== null ? ` (chrome exited: ${exited})` : ''))
  const devPort = Number(fs.readFileSync(file, 'utf8').split('\n')[0])
  const targets = await (await fetch(`http://127.0.0.1:${devPort}/json/list`)).json()
  ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; setTimeout(() => reject(new Error('the DevTools socket did not open in 10 s')), 10e3) })
  ws.onclose = () => { for (const { reject } of pending.values()) reject(new Error('the DevTools socket closed')); pending.clear() }
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data)
    if (msg.id && pending.has(msg.id)) { const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id); msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result) }
  }
}
const dropBrowser = async () => { try { ws && ws.close() } catch (_) {} ws = null; await closeBrowser(proc, profile) }
const send = (method, params = {}) => new Promise((resolve, reject) => {
  if (!ws || ws.readyState !== 1) { reject(new Error('the DevTools socket is not open')); return }
  const id = nextId++
  const timer = setTimeout(() => { if (pending.delete(id)) reject(new Error(method + ' got no answer in 30 s')) }, 30e3)
  pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v) }, reject: (e) => { clearTimeout(timer); reject(e) } })
  ws.send(JSON.stringify({ id, method, params }))
})
const js = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result.value }
const until = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(50) } return false }

const MEASURE = `(() => {
  const r1 = (x) => Math.round(x * 10) / 10
  const cells = [...document.querySelectorAll('.nw-now tbody td.nw-gap')]
  const head = document.querySelector('.nw-now th.nw-gap-h button')
  const cap = document.querySelector('.nw-now caption')
  return {
    rows: cells.length,
    pct: cells.map((c) => r1(c.querySelector('.nw-pct').getBoundingClientRect().right)),
    slot: cells.map((c) => r1(c.querySelector('.nw-mk').getBoundingClientRect().width)),
    marks: cells.map((c) => (c.querySelector('.nw-mk [aria-hidden]') || c.querySelector('.nw-mk')).textContent),
    spoken: cells.map((c) => { const s = c.querySelector('.nw-mk .sr-only'); if (!s) return null; const b = s.getBoundingClientRect(); return { text: s.textContent.trim(), w: b.width, h: b.height } }),
    pills: document.querySelectorAll('.nw-now .mk-badge').length,
    head: head && getComputedStyle(head).display !== 'none' ? r1(head.getBoundingClientRect().right) : null,
    table: getComputedStyle(document.querySelector('.nw-now tbody tr')).display === 'table-row',
    caption: cap && cap.getBoundingClientRect().height > 0 ? cap.textContent.trim() : null,
    scrollWidth: document.documentElement.scrollWidth, inner: innerWidth,
  }
})()`

try {
  const launched = await launchBrowser({ launch: connect, cleanup: dropBrowser })
  if (launched.skipped && process.env.POS_BROWSER_TEST === 'required') throw new Error('the browser did not start, and POS_BROWSER_TEST=required: ' + (launched.error && launched.error.message))
  if (launched.skipped) { await dropBrowser(); server.close(); console.log('\n0 passed, 0 failed'); process.exit(0) }
  if (!launched.ok) throw launched.error
  await send('Page.enable'); await send('Runtime.enable')
  for (const w of [375, 800, 1280]) {
    console.log(`${w} px`)
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 768 })
    await send('Page.navigate', { url: PAGE })
    await until(`document.readyState === 'complete' && document.querySelectorAll('.nw-now tbody td.nw-gap').length === ${rows.length}`)
    await js('document.fonts.ready.then(() => true)')
    const m = await js(MEASURE)
    check(`${w}: every row's gap ends at the same right edge`, m.rows === rows.length && m.pct.every((x) => x === m.pct[0]), JSON.stringify(m.pct))
    check(`${w}: the mark's slot is the same width on every row, marked or not`, m.slot.every((x) => x === m.slot[0] && x > 0), JSON.stringify(m.slot))
    check(`${w}: the held rows carry "*", the quoted rows an empty slot`, JSON.stringify(m.marks) === JSON.stringify(MARKS), JSON.stringify(m.marks))
    check(`${w}: a held row's words for a screen reader are there and take no room`, m.spoken.every((s, i) => (MARKS[i] === '' ? s === null : s && s.text === '(issuer price held)' && s.w <= 1 && s.h <= 1)), JSON.stringify(m.spoken))
    check(`${w}: no session pill in the table`, m.pills === 0, String(m.pills))
    check(`${w}: the session is said once, in the table's caption`, /^\* Pre-market: /.test(m.caption || ''), m.caption)
    if (m.table) check(`${w}: the column's head ends where its numbers do`, m.head != null && Math.abs(m.head - m.pct[0]) <= 1.5, JSON.stringify({ head: m.head, pct: m.pct[0] }))
    else check(`${w}: on the phone's cards the gap ends near the card's right edge`, m.pct[0] > m.inner * 0.75, JSON.stringify({ pct: m.pct[0], inner: m.inner }))
    check(`${w}: nothing runs past the screen`, m.scrollWidth <= m.inner, JSON.stringify({ scrollWidth: m.scrollWidth, inner: m.inner }))
  }
} catch (e) {
  check('the browser run', false, e && e.message || String(e))
} finally {
  await dropBrowser()
  server.close()
}
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
