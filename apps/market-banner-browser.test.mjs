// apps/market-banner-browser.test.mjs: Spec C (owner 11.12) in a real browser, with the clock fixed. The site's clock is
// set to a Saturday, then to a Tuesday morning in the session; the landing and the token page are loaded in a headless
// Chrome (or Edge, or Chromium) on the loopback. On the Saturday the thin banner is on screen (displayed, inside the
// page's width, with the session's line); on the Tuesday it is not there at all. The banner is written by the server
// from its own clock, so the browser's clock cannot move it; the page's time is fixed too, for good measure.
//
// Every request off the loopback is failed before it is sent. With no browser the suite says SKIP and passes, unless
// POS_BROWSER_TEST=required.
//
// Run: node apps/market-banner-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createStocksWeb } from './stocks-web.mjs'
import { launchBrowser, CHROME_FLAGS } from './demo-browser-launch.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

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

// ── the app, on the loopback, with a clock of its own ───────────────────────────────────────────────────────────────
const SATURDAY = Date.parse('2026-12-12T15:00:00Z') // 10:00 New York, the market closed for the weekend
const TUESDAY = Date.parse('2026-12-15T15:00:00Z') // 10:00 New York, the regular session
const LISTED = '0xb200000000000000000000' + 'ab'.repeat(9)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-mkt-banner-'))
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const c of ['base', 'robinhood']) fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true })
const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
let t = SATURDAY
const fetchImpl = async (url) => {
  const u = String(url)
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: LISTED, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-11T21:00:00Z', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  throw new Error('offline')
}
const newApp = () => createStocksWeb({ listLocks: false, b20: { enabled: false }, roots, fetchImpl, now: () => t, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at'), code: { enabled: false } })

// ── the browser, driven over the DevTools protocol ──────────────────────────────────────────────────────────────────
let profile = null, proc = null, ws = null, nextId = 1
const pending = new Map(), handlers = []
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-mkt-banner-chrome-'))
  proc = spawn(BROWSER, [...CHROME_FLAGS, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' })
  let exited = null
  proc.on('exit', (c) => { exited = c }); proc.on('error', (e) => { exited = String(e) })
  const file = path.join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 100 && !fs.existsSync(file) && exited === null; i++) await sleep(100)
  if (!fs.existsSync(file)) throw new Error('ENOENT DevToolsActivePort' + (exited !== null ? ` (chrome exited: ${exited})` : ''))
  const devPort = Number(fs.readFileSync(file, 'utf8').split('\n')[0])
  const targets = await (await fetch(`http://127.0.0.1:${devPort}/json/list`)).json()
  ws = new WebSocket(targets.find((x) => x.type === 'page').webSocketDebuggerUrl)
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
const until = async (expr, ms = 15000) => { const s = Date.now(); while (Date.now() - s < ms) { if (await js(expr)) return true; await sleep(100) } return false }

// What the reader sees of the banner: there, displayed, inside the page's width, and its words.
const BANNER = `(() => {
  const b = document.querySelector('.mk-banner')
  if (!b) return { present: false }
  const r = b.getBoundingClientRect(), cs = getComputedStyle(b)
  return { present: true, shown: cs.display !== 'none' && cs.visibility !== 'hidden' && r.height > 0 && r.width > 0, inside: r.left >= -1 && r.right <= document.documentElement.clientWidth + 1, session: b.dataset.session, text: b.textContent, top: Math.round(r.top) }
})()`

let app = null
try {
  const launched = await launchBrowser({ launch: connect, cleanup: dropBrowser })
  if (launched.skipped) { await dropBrowser(); fs.rmSync(tmp, { recursive: true, force: true }); console.log('\n0 passed, 0 failed'); process.exit(0) }
  if (!launched.ok) throw launched.error
  await send('Page.enable'); await send('Runtime.enable')
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  handlers.push((msg) => {
    if (msg.method !== 'Fetch.requestPaused') return
    const u = new URL(msg.params.request.url)
    if (u.hostname === '127.0.0.1') send('Fetch.continueRequest', { requestId: msg.params.requestId }).catch(() => {})
    else send('Fetch.failRequest', { requestId: msg.params.requestId, errorReason: 'InternetDisconnected' }).catch(() => {})
  })
  for (const w of [375, 1280]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 768 })
    for (const [when, at, expect] of [['a Saturday', SATURDAY, true], ['a Tuesday in the session', TUESDAY, false]]) {
      t = at
      // A fresh app per clock: nothing it built at one time (a cached page) is served at the other.
      if (app) await app.stop()
      app = newApp()
      const { port } = await app.start(0, '127.0.0.1')
      // The page's own clock as well, so nothing in it can read another day.
      await send('Emulation.setVirtualTimePolicy', { policy: 'advance', initialVirtualTime: at / 1000 }).catch(() => {})
      for (const [name, p, ready] of [['the landing', '/stocks/', `!!document.getElementById('mcp-json')`], ['the token page', '/stocks/token/NVDA', `!!document.querySelector('.tk-main')`]]) {
        await send('Page.navigate', { url: `http://127.0.0.1:${port}${p}` })
        const loaded = await until(`document.readyState === 'complete' && ${ready}`)
        if (!loaded) { check(`${name}, ${when}, ${w} px: loads`, false); continue }
        const b = await js(BANNER)
        if (expect) check(`${name}, ${when}, ${w} px: the banner is on screen, inside the page, with the session's line`, b.present && b.shown && b.inside && b.session === 'closed' && /^closed\s*US market closed: a stock token's pool keeps trading while its issuer's price may stand at the last close; each token's own market block says whether its price is frozen\.$/.test(b.text.trim()), JSON.stringify(b))
        else check(`${name}, ${when}, ${w} px: no banner`, !b.present, JSON.stringify(b))
      }
    }
  }
} catch (e) {
  check('the browser run', false, e && e.message)
} finally {
  await dropBrowser()
  if (app) await app.stop()
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch (_) {}
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
