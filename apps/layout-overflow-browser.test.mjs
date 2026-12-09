// apps/layout-overflow-browser.test.mjs: nothing on the landing or the docs is wider than the screen, at 320, 375, 768,
// 1280 and 1920 px (owner, 09.12: the connect box "looks very bad on mobile and breaks the layout", its lines cut off
// with side scrollbars on desktop too; the docs' category cards overflowed at 320-375).
//
// The body clips sideways (style.css body { overflow-x: clip }), so document.documentElement.scrollWidth alone would
// hide what is cut. Each width is checked three ways:
//   - the layout viewport is the screen's width: on a phone a page wider than the screen widens innerWidth itself;
//   - no element reaches past either edge unless a box of its own that scrolls or clips holds it (the docs' side links
//     are such a strip, on purpose);
//   - on the landing, no block of the connect box scrolls sideways: every line wraps, the URL included.
// A headless Chrome (or Edge, or Chromium) loads the app on the loopback, as apps/demo-browser.test.mjs does; every
// request off the loopback is failed before it is sent. With no browser the suite says SKIP and passes, unless
// POS_BROWSER_TEST=required.
//
// Run: node apps/layout-overflow-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createStocksWeb } from './stocks-web.mjs'
import { launchBrowser, CHROME_FLAGS } from './demo-browser-launch.mjs'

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
const BROWSER = CANDIDATES.find((p) => { try { return fs.statSync(p).isFile() } catch (_) { return false } })
if (!BROWSER || typeof WebSocket !== 'function') {
  const why = !BROWSER ? 'no Chrome, Edge or Chromium found (set CHROME_BIN)' : 'this Node has no WebSocket'
  if (process.env.POS_BROWSER_TEST === 'required') { console.log('  FAIL ' + why); process.exit(1) }
  console.log(`  SKIP the browser test: ${why}\n\n0 passed, 0 failed`)
  process.exit(0)
}

const WIDTHS = [320, 375, 768, 1280, 1920]

// ── the app, on the loopback, with no network of its own ────────────────────────────────────────────────────────────
const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-overflow-'))
const app = createStocksWeb({ listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
const { port } = await app.start(0, '127.0.0.1')
const ORIGIN = `http://127.0.0.1:${port}`
const found = async (paths, marker) => {
  for (const p of paths) { const r = await fetch(ORIGIN + p, { headers: { accept: 'text/html' } }); if (r.status === 200 && marker.test(await r.text())) return ORIGIN + p }
  return null
}
const PAGES = [
  { name: 'the landing', url: await found(['/stocks/', '/'], /id="mcp-json"/), ready: `!!document.getElementById('mcp-json')`, connect: true },
  { name: 'the docs home', url: await found(['/stocks/docs/', '/docs/'], /class="cats"/), ready: `!!document.querySelector('.cats')` },
  { name: 'a docs page with code', url: await found(['/stocks/docs/tutorials/connect-an-agent.md', '/docs/tutorials/connect-an-agent.md'], /<pre/), ready: `!!document.querySelector('main pre')` },
]

// ── the browser, driven over the DevTools protocol ──────────────────────────────────────────────────────────────────
let profile = null, proc = null, ws = null, nextId = 1
const pending = new Map(), handlers = []
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-overflow-chrome-'))
  proc = spawn(BROWSER, [...CHROME_FLAGS, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' })
  let exited = null
  proc.on('exit', (c) => { exited = c }); proc.on('error', (e) => { exited = String(e) })
  const file = path.join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 100 && !fs.existsSync(file) && exited === null; i++) await sleep(100)
  if (!fs.existsSync(file)) throw new Error('ENOENT DevToolsActivePort' + (exited !== null ? ` (chrome exited: ${exited})` : ''))
  const devPort = Number(fs.readFileSync(file, 'utf8').split('\n')[0])
  const targets = await (await fetch(`http://127.0.0.1:${devPort}/json/list`)).json()
  ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data)
    if (msg.id && pending.has(msg.id)) { const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id); msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result) }
    else if (msg.method) for (const h of handlers) h(msg)
  }
}
const dropBrowser = async () => {
  try { ws && ws.close() } catch (_) {}
  ws = null
  try { proc && proc.kill() } catch (_) {}
  await sleep(200)
  try { profile && fs.rmSync(profile, { recursive: true, force: true }) } catch (_) { /* the browser may still hold a file */ }
}
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })) })
const js = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value }
const until = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(100) } return false }

// What sticks out: every element past an edge with no scrolling or clipping box of its own between it and the body.
const MEASURE = `(() => {
  const W = document.documentElement.clientWidth, out = []
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect()
    if (!(r.width > 0 && r.height > 0) || (r.right <= W + 1 && r.left >= -1)) continue
    let p = el.parentElement, held = false
    while (p && p !== document.body) { if (getComputedStyle(p).overflowX !== 'visible') { held = true; break } p = p.parentElement }
    if (!held) out.push(el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.classList.length ? '.' + [...el.classList].join('.') : '') + ' ' + Math.round(r.left) + '..' + Math.round(r.right))
  }
  const scrolls = [...document.querySelectorAll('#mcp .code pre, #mcp .code .install')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => (e.id || e.className) + ' ' + e.scrollWidth + '/' + e.clientWidth)
  return { inner: innerWidth, scrollWidth: document.documentElement.scrollWidth, out: out.slice(0, 8), n: out.length, scrolls }
})()`

try {
  for (const p of PAGES) check(`the app serves ${p.name}`, p.url != null)
  const launched = await launchBrowser({ launch: connect, cleanup: dropBrowser })
  if (launched.skipped) { await dropBrowser(); await app.stop(); fs.rmSync(empty, { recursive: true, force: true }); console.log('\n0 passed, 0 failed'); process.exit(0) }
  if (!launched.ok) throw launched.error
  await send('Page.enable'); await send('Runtime.enable')
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  handlers.push((msg) => {
    if (msg.method !== 'Fetch.requestPaused') return
    const u = new URL(msg.params.request.url)
    if (u.hostname === '127.0.0.1') send('Fetch.continueRequest', { requestId: msg.params.requestId }).catch(() => {})
    else send('Fetch.failRequest', { requestId: msg.params.requestId, errorReason: 'InternetDisconnected' }).catch(() => {})
  })

  for (const w of WIDTHS) {
    console.log(`${w} px`)
    // Under 768 a phone: its layout viewport widens to fit a page wider than the screen, which is what gives it away.
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 768 })
    for (const p of PAGES.filter((x) => x.url)) {
      await send('Page.navigate', { url: p.url })
      const ok = await until(`document.readyState === 'complete' && ${p.ready}`)
      if (!ok) { check(`${p.name} at ${w}: loads`, false); continue }
      await sleep(150)
      const m = await js(MEASURE)
      check(`${p.name} at ${w}: as wide as the screen, nothing past its edges`, m.inner === w && m.scrollWidth <= w && m.n === 0, JSON.stringify(m))
      if (p.connect) check(`${p.name} at ${w}: no block of the connect box scrolls sideways`, m.scrolls.length === 0, m.scrolls.join(', '))
    }
  }

  // The copy buttons take the whole text, URL and all, though the URL now stands on a line of its own.
  if (PAGES[0].url) {
    await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 900, deviceScaleFactor: 1, mobile: true })
    await send('Page.navigate', { url: PAGES[0].url })
    await until(`document.readyState === 'complete' && !!document.getElementById('mcp-json')`)
    const t = await js(`(() => { const x = (id) => document.getElementById(id).textContent; return { url: x('mcp-url'), cc: x('mcp-cc'), claude: x('mcp-claude-url'), gpt: x('mcp-gpt-url'), json: x('mcp-json') } })()`)
    check('the Claude Code block copies one line: the command, a space, the URL', t.cc === 'claude mcp add --transport http proofofstock ' + t.url && !t.cc.includes('\n'), JSON.stringify(t.cc))
    check('the Claude and ChatGPT buttons copy the URL alone', t.claude === t.url && t.gpt === t.url)
    let parsed = null
    try { parsed = JSON.parse(t.json) } catch (_) {}
    check('mcp.json, now over several lines, is still JSON with that URL', parsed && parsed.mcpServers?.proofofstock?.type === 'http' && parsed.mcpServers.proofofstock.url === t.url)
  }
} catch (e) {
  check('the browser run', false, e && e.message)
} finally {
  await dropBrowser()
  await app.stop()
  try { fs.rmSync(empty, { recursive: true, force: true }) } catch (_) {}
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
