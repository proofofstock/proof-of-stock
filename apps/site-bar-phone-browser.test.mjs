// apps/site-bar-phone-browser.test.mjs: the site bar on a phone (owner, 19.12). "Scan a wallet" was a full-width pill
// with a gradient rim on a row of its own under the tabs, too loud. On a phone it is now one more item in the tabs' row,
// in their type and colour with a small radar: no rim, no pill, no extra row. In a real browser, at 320, 362, 375 and 390 px, on
// the landing, /now, /impostors and a docs page (the bar with the search box):
//   - the bar is no taller than its two rows of brand and call, then tabs, with the scan entry taken out (the bar before
//     the entry was added);
//   - nothing wraps or spills: the tabs and the scan share one row, inside the bar, and the page has no sideways scroll;
//   - the entry has no rim and no gradient, and the tabs' type size;
// and on a desktop (1366 px) the entry keeps its pill beside the button.
// On /scan itself (owner, 19.12, an iPhone screenshot) the bar has no scan entry at all, the page's form being the scan,
// and on a phone the wallet field is the form's main element: at 375 and 390 px it is at least 44 px tall and at least
// 40% of the field and button block, in 16px type (iOS zooms in on a smaller one), with a rim of its own and the button
// under it, the whole width; the placeholder says what to paste.
// 23.12 (Pricing, the fifth tab): every width from 320 to 1600 px in steps of 10, on every page with the bar, /scan too:
// the tabs never wrap or scroll inside their row, no item of the bar overlaps another or leaves it, no sideways scroll.
// A headless Chrome (or Edge, or Chromium) loads the app on the loopback, as apps/scan-page-browser.test.mjs does; every
// request off the loopback is failed. With no browser the suite says SKIP and passes, unless POS_BROWSER_TEST=required or
// --required is given: the lock manifest passes --required.
//
// Run: node apps/site-bar-phone-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createStocksWeb } from './stocks-web.mjs'
import { TABS } from './stocks-nav.mjs'
// Five tabs since 23.12 (Pricing), read from the bar's own list.
const TAB_COUNT = TABS.length
import { launchBrowser, CHROME_FLAGS } from './demo-browser-launch.mjs'
import { chromeEnv, closeBrowser } from './browser-teardown.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return true }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
  return false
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
const REQUIRED = process.env.POS_BROWSER_TEST === 'required' || process.argv.includes('--required')
const BROWSER = process.env.POS_BROWSER_TEST === 'off' ? null : CANDIDATES.find((p) => { try { return fs.statSync(p).isFile() } catch (_) { return false } })
if (!BROWSER || typeof WebSocket !== 'function') {
  const why = !BROWSER ? (process.env.POS_BROWSER_TEST === 'off' ? 'POS_BROWSER_TEST=off' : 'no Chrome, Edge or Chromium found (set CHROME_BIN)') : 'this Node has no WebSocket'
  if (REQUIRED) { console.log('  FAIL ' + why); process.exit(1) }
  console.log(`  SKIP the browser test: ${why}\n\n0 passed, 0 failed`)
  process.exit(0)
}

const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-sitebar-'))
const app = createStocksWeb({ listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
const { port } = await app.start(0, '127.0.0.1')
const ORIGIN = `http://127.0.0.1:${port}`
// The pages the bar is on, as this server serves them (under /stocks/ or at the root).
const PAGES = []
for (const pre of ['/stocks/', '/']) {
  for (const p of ['', 'now', 'scan', 'impostors', 'docs/']) {
    const r = await fetch(ORIGIN + pre + p, { headers: { accept: 'text/html' } })
    if (r.status === 200 && /class="site-bar/.test(await r.text())) PAGES.push(pre + p)
  }
  if (PAGES.length) break
}

// ── the browser, driven over the DevTools protocol ──────────────────────────────────────────────────────────────────
let profile = null, proc = null, ws = null, nextId = 1
const pending = new Map(), handlers = []
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-sitebar-chrome-'))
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
    else if (msg.method) for (const h of handlers) h(msg)
  }
}
const dropBrowser = async () => {
  try { ws && ws.close() } catch (_) {}
  ws = null
  await closeBrowser(proc, profile)
}
const send = (method, params = {}) => new Promise((resolve, reject) => {
  if (!ws || ws.readyState !== 1) { reject(new Error('the DevTools socket is not open')); return }
  const id = nextId++
  const timer = setTimeout(() => { if (pending.delete(id)) reject(new Error(method + ' got no answer in 30 s')) }, 30e3)
  pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v) }, reject: (e) => { clearTimeout(timer); reject(e) } })
  ws.send(JSON.stringify({ id, method, params }))
})
const js = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value }
const until = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(50) } return false }

try {
  check('the app serves the landing, /now, /scan, /impostors and a docs page with the bar', PAGES.length === 5, JSON.stringify(PAGES))
  const SCAN = PAGES.find((p) => p.endsWith('scan')), BAR = PAGES.filter((p) => p !== SCAN)
  check('...one of them with the search box beside the tabs', (await Promise.all(PAGES.map(async (p) => /class="site-bar has-extra"/.test(await (await fetch(ORIGIN + p, { headers: { accept: 'text/html' } })).text())))).some(Boolean))
  const launched = await launchBrowser({ launch: connect, cleanup: dropBrowser })
  if (launched.skipped && REQUIRED) throw new Error('the browser did not start, and the browser test is required: ' + (launched.error && launched.error.message))
  if (launched.skipped) { await dropBrowser(); await app.stop(); fs.rmSync(empty, { recursive: true, force: true }); console.log('\n0 passed, 0 failed'); process.exit(0) }
  if (!launched.ok) throw launched.error
  await send('Page.enable'); await send('Runtime.enable')
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  handlers.push((msg) => {
    if (msg.method !== 'Fetch.requestPaused') return
    const { requestId, request } = msg.params
    if (new URL(request.url).hostname !== '127.0.0.1') { send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' }).catch(() => {}); return }
    send('Fetch.continueRequest', { requestId }).catch(() => {})
  })
  // What the bar looks like, measured in the page: with the scan entry, and with it taken out.
  const MEASURE = `(() => {
    const bar = document.querySelector('.site-bar'), scan = bar.querySelector('.site-scan'), cta = bar.querySelector('.site-cta')
    const tabs = [...bar.querySelectorAll('.site-tab')], b = bar.getBoundingClientRect(), s = scan.getBoundingClientRect(), cs = getComputedStyle(scan), tcs = getComputedStyle(tabs[0])
    const nav = bar.querySelector('.site-tabs'), last = tabs[tabs.length - 1].getBoundingClientRect()
    const apart = last.right <= s.left + 0.5 && nav.scrollWidth <= nav.clientWidth + 1
    const row = [...tabs, scan].map((e) => Math.round(e.getBoundingClientRect().top))
    const singleLine = [bar.querySelector('.site-brand'), ...tabs, scan, cta].every((e) => e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().height < 2 * parseFloat(getComputedStyle(e).fontSize) + 20)
    const h = b.height
    // Through the CSSOM: the page's CSP refuses a style element (one would change nothing, and the check would pass blind).
    scan.style.setProperty('display', 'none', 'important'); bar.style.setProperty('grid-template-areas', '"brand theme cta cta" "tabs tabs tabs tabs" "extra extra extra extra"', 'important')
    const without = bar.getBoundingClientRect().height, hid = getComputedStyle(scan).display === 'none'
    scan.style.removeProperty('display'); bar.style.removeProperty('grid-template-areas')
    return { h, without, hid, apart, rowSpread: Math.max(...row) - Math.min(...row), inside: s.left >= b.left - 0.5 && s.right <= b.right + 0.5, sideways: document.documentElement.scrollWidth - innerWidth, singleLine,
      border: cs.borderTopWidth, bg: cs.backgroundImage, size: cs.fontSize, tabSize: tcs.fontSize, ctaTop: Math.round(cta.getBoundingClientRect().top), scanTop: Math.round(s.top) }
  })()`
  for (const w of [320, 362, 375, 390]) { // 375 and 390 the owner's phones; 320 and 362 the radar alone
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: true })
    for (const p of BAR) {
      await send('Page.navigate', { url: ORIGIN + p })
      if (!(await until(`document.readyState === 'complete' && !!document.querySelector('.site-bar .site-cta')`))) throw new Error(p + ' did not load')
      await sleep(150)
      const at = `${w} px, ${p}`
      if (!check(`${at}: the bar has its scan entry`, await js("!!document.querySelector('.site-bar .site-scan')"))) continue
      const m = await js(MEASURE)
      check(`${at}: the bar is no taller than without the scan entry`, m.hid && m.h <= m.without + 0.5, JSON.stringify({ h: m.h, without: m.without, hid: m.hid }))
      check(`${at}: nothing wraps, spills or overlaps: the tabs and then the scan on one row, inside the bar, no sideways scroll`, m.singleLine && m.apart && m.rowSpread <= 2 && m.inside && m.sideways <= 0, JSON.stringify(m))
      check(`${at}: the scan is a quiet item: no rim, no gradient, the tabs' type size`, m.border === '0px' && m.bg === 'none' && m.size === m.tabSize, JSON.stringify({ border: m.border, bg: m.bg, size: m.size, tab: m.tabSize }))
    }
  }
  // /scan: no entry in the bar, at a phone's width and a desktop's; on a phone the field first.
  const FORM = `(() => {
    const i = document.getElementById('sc-wallet'), g = document.getElementById('sc-go'), r = i.getBoundingClientRect(), b = g.getBoundingClientRect(), cs = getComputedStyle(i)
    const block = Math.max(r.bottom, b.bottom) - Math.min(r.top, b.top)
    return { entry: !!document.querySelector('.site-bar .site-scan'), tabs: document.querySelectorAll('.site-bar .site-tab').length, h: r.height, share: r.height / block, below: b.top >= r.bottom - 0.5,
      full: Math.abs(r.width - b.width) <= 1 && r.width >= innerWidth - 80, font: parseFloat(cs.fontSize), rim: parseFloat(cs.borderTopWidth), ground: cs.backgroundColor, ph: i.placeholder, sideways: document.documentElement.scrollWidth - innerWidth }
  })()`
  for (const w of [375, 390]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: true })
    await send('Page.navigate', { url: ORIGIN + SCAN })
    if (!(await until(`document.readyState === 'complete' && !!document.getElementById('sc-wallet')`))) throw new Error(SCAN + ' did not load')
    await sleep(150)
    const f = await js(FORM)
    const at = `${w} px, ${SCAN}`
    check(`${at}: no "Scan a wallet" in the bar, the tabs still there`, !f.entry && f.tabs === TAB_COUNT, JSON.stringify({ entry: f.entry, tabs: f.tabs }))
    check(`${at}: the field at least 44 px tall and at least 40% of the field and button block`, f.h >= 44 && f.share >= 0.4, JSON.stringify({ h: f.h, share: f.share }))
    check(`${at}: the field the whole width, the button under it`, f.full && f.below && f.sideways <= 0, JSON.stringify({ full: f.full, below: f.below, sideways: f.sideways }))
    check(`${at}: 16px type, so iOS does not zoom in on focus`, f.font >= 16, String(f.font))
    check(`${at}: a rim and a ground of its own, and a placeholder that says what to paste`, f.rim >= 1 && f.ground !== 'rgba(0, 0, 0, 0)' && f.ph === 'Paste a wallet address (0x…)', JSON.stringify({ rim: f.rim, ground: f.ground, ph: f.ph }))
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 800, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url: ORIGIN + SCAN })
  await until(`document.readyState === 'complete' && !!document.getElementById('sc-wallet')`)
  const ds = await js(FORM)
  check('1366 px, /scan: no "Scan a wallet" in the bar on a desktop either', !ds.entry && ds.tabs === TAB_COUNT, JSON.stringify({ entry: ds.entry, tabs: ds.tabs }))
  // Every width, every page with the bar (23.12, five tabs): measured on the bar's own items.
  {
    const SWEEP = `(() => { const bar = document.querySelector('.site-bar'), b = bar.getBoundingClientRect(), nav = bar.querySelector('.site-tabs')
      const items = [bar.querySelector('.site-brand'), ...bar.querySelectorAll('.site-tab'), bar.querySelector('.site-scan'), bar.querySelector('.site-theme'), bar.querySelector('.site-cta'), bar.querySelector('.site-extra')].filter((e) => e && e.getBoundingClientRect().width)
      const R = items.map((e) => e.getBoundingClientRect()), o = []
      for (let i = 0; i < R.length; i++) { if (R[i].left < b.left - 0.5 || R[i].right > b.right + 0.5) o.push('out ' + items[i].className); for (let j = i + 1; j < R.length; j++) if (Math.min(R[i].right, R[j].right) - Math.max(R[i].left, R[j].left) > 0.5 && Math.min(R[i].bottom, R[j].bottom) - Math.max(R[i].top, R[j].top) > 0.5) o.push(items[i].className + ' x ' + items[j].className) }
      const tops = [...bar.querySelectorAll('.site-tab')].map((e) => Math.round(e.getBoundingClientRect().top))
      if (Math.max(...tops) - Math.min(...tops) > 2) o.push('tabs wrap')
      if (nav.scrollWidth > nav.clientWidth + 1) o.push('tabs scroll')
      if (document.documentElement.scrollWidth > innerWidth) o.push('sideways')
      return o })()`
    /** @type {string[]} */
    const bad = []
    for (const p of PAGES) {
      await send('Page.navigate', { url: ORIGIN + p })
      if (!(await until(`document.readyState === 'complete' && !!document.querySelector('.site-bar .site-cta')`))) throw new Error(p + ' did not load')
      for (let w = 320; w <= 1600; w += 10) {
        await send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: w < 768 })
        await sleep(30)
        const o = await js(SWEEP)
        if (o.length) bad.push(`${p} ${w}: ${o.join('; ')}`)
      }
    }
    check('every width from 320 to 1600 px, every page with the bar: the tabs never wrap or scroll, nothing overlaps or leaves the bar', bad.length === 0, bad.slice(0, 6).join(' | '))
  }
  await send('Page.navigate', { url: ORIGIN + PAGES[1] })
  await until(`document.readyState === 'complete' && !!document.querySelector('.site-bar .site-scan')`)
  const d = await js(MEASURE)
  check('1366 px: the desktop keeps the pill with its rim, beside the button', /linear-gradient/.test(d.bg) && Math.abs(d.scanTop - d.ctaTop) <= 2, JSON.stringify({ bg: d.bg.slice(0, 40), scan: d.scanTop, cta: d.ctaTop }))
} catch (e) {
  check('the browser run', false, e && e.message)
} finally {
  await dropBrowser()
  await app.stop()
  try { fs.rmSync(empty, { recursive: true, force: true }) } catch (_) {}
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
