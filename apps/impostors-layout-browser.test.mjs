// apps/impostors-layout-browser.test.mjs: the /impostors table fits its box, and the header shows all of itself, at 1280,
// 1440, 1840, 1920, at 1000 (whole since the redesign and the two columns fewer, 17.12) and at 390 px, where each row is a card (owner, 16.12: on a ~1840 px window the "Bought by" column ran off the right edge, cut by
// the table's box, while "Copies" wrapped onto two lines; "Connect your agent" in the header was cut too).
//
// The page is the real one: impostorsPage's markup and the site's own stylesheets, served from the loopback with
// made-up rows as long as the live ones (thousands of wallets, millions of dollars, a company-name copy, long symbols).
// Checked at each width:
//   - nothing reaches past the screen's edges (the page never scrolls sideways);
//   - the table is no wider than its box: on a desktop it fits whole; where it cannot, its box scrolls, never the page,
//     and nothing in it is cut by a box that only clips;
//   - every link and button of the header is whole: inside the screen, and not cut by a box that clips it.
// A headless Chrome (or Edge, or Chromium), as in apps/layout-overflow-browser.test.mjs; every request off the loopback
// is failed before it is sent. With no browser the suite says SKIP and passes, unless POS_BROWSER_TEST=required.
// POS_SHOTS_DIR=<dir> saves a screenshot per width there.
//
// Run: node apps/impostors-layout-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { impostorsPage, reportRows } from './stocks-impostors-page.mjs'
import { launchBrowser, CHROME_FLAGS } from './demo-browser-launch.mjs'
import { chromeEnv, closeBrowser } from './browser-teardown.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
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
// POS_BROWSER_TEST=off: no browser here, whatever is installed (the deploy gate on the host, scripts/deploy.sh).
const BROWSER = process.env.POS_BROWSER_TEST === 'off' ? null : CANDIDATES.find((p) => { try { return fs.statSync(p).isFile() } catch (_) { return false } })
if (!BROWSER || typeof WebSocket !== 'function') {
  const why = !BROWSER ? (process.env.POS_BROWSER_TEST === 'off' ? 'POS_BROWSER_TEST=off' : 'no Chrome, Edge or Chromium found (set CHROME_BIN)') : 'this Node has no WebSocket'
  if (process.env.POS_BROWSER_TEST === 'required') { console.log('  FAIL ' + why); process.exit(1) }
  console.log(`  SKIP the browser test: ${why}\n\n0 passed, 0 failed`)
  process.exit(0)
}

const WIDTHS = process.env.POS_WIDTHS ? process.env.POS_WIDTHS.split(',').map(Number) : [1280, 1366, 1440, 1840, 1920, 1000, 768, 390, 375]

// ── made-up rows, as long as the live ones ────────────────────────────────────────────────────────────────────────────
const NOW = Date.parse('2026-12-16T12:00:00Z')
const REAL = '0xb200000000000000000000' + 'a1'.repeat(9)
const TICKERS = ['NVDA', 'TSLA', 'GOOGL', 'BRK.B', 'AAPL', 'AMZN', 'MSFT', 'COIN', 'HOOD', 'CRCL', 'SNDK', 'PLTR']
const items = TICKERS.map((t, i) => ({ address: '0x' + (i + 16).toString(16).padStart(2, '0').repeat(20), symbol: i % 3 === 0 ? `${t}c-OFFICIAL-TOKEN` : `${t}c`, name: i % 2 ? 'A long company name, Incorporated, Class A Common Stock' : t, kind: ['registry_symbol', 'registry_name', 'issuer_prefix'][i % 3], ticker: t, registry_symbol: `${t}c`, registry_address: REAL, first_seen_at: new Date(NOW - i * 86400e3).toISOString(), same_deployer_impostors: i % 4 ? 12 : 0 }))
const bought = (a) => {
  const i = items.findIndex((x) => x.address === a)
  return { buyers: [7777, 41, 1, 0, 12034, 250][i % 6], buyers_distinct: true, buys: 9000, usd_spent: 3e6, lookalikes_bought: 1, likely_real_buyers: [5555, 30, 1, 0, 9876, null][i % 6], likely_real_distinct: true, likely_real_usd: [3333333.33, 1234.5, 3.2, 0, 12345678.9, null][i % 6], first_buy_at: '2026-12-01', last_buy_at: '2026-12-16', buys_complete: true }
}
const rows = reportRows({ chain: 'base', items, records: [{ address: REAL, symbol: 'NVDAc', name: 'NVIDIA' }], originalOf: () => ({ listed_address: REAL }), bought })
// Robinhood Chain holds other rows, shorter, so a table sized by its rows would set its columns elsewhere on each tab.
const RH = ['AMD', 'META', 'NFLX', 'SPY', 'QQQ', 'V'].map((t, i) => ({ address: '0x' + (i + 64).toString(16).padStart(2, '0').repeat(20), symbol: t, name: t + ' Inc', kind: ['registry_symbol', 'registry_name'][i % 2], ticker: t, registry_symbol: t, registry_address: REAL, first_seen_at: new Date(NOW - i * 43200e3).toISOString() }))
const rhRows = reportRows({ chain: 'robinhood', items: RH, records: [{ address: REAL, symbol: 'AMD', name: 'AMD' }], originalOf: () => ({ listed_address: REAL }) })
const assets = { css: 'style.css', docsCss: 'docs.css', irCss: 'impostors.css', irJs: 'impostors.js', qrJs: 'key-qr.js', buyJs: 'buy-key.js', beacon: 'beacon.js' }
const keySale = { usd: 50, payTo: REAL, chainId: 8453, usdc: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', path: '/api/key30' }
const WEB = fileURLToPath(new URL('./stocks-web/', import.meta.url))
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x')
  if (u.pathname === '/impostors') {
    const html = impostorsPage({ chains: { base: { rows }, robinhood: { rows: rhRows } }, chain: u.searchParams.get('chain') || null, origin: 'https://example.test', now: NOW, generatedAt: NOW, assets, keySale })
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(html)
  }
  // The page's own path under stocks-web/, folders kept: its fonts are in fonts/ (17.12: a basename dropped the folder,
  // the fonts 404ed, and each machine measured its own fallback font, so Linux CI failed where Windows passed).
  const file = path.join(WEB, path.normalize(decodeURIComponent(u.pathname)).replace(/^([/\\])+/, ''))
  if (file.startsWith(WEB) && /\.(css|js|svg|woff2)$/.test(file) && fs.existsSync(file)) {
    res.writeHead(200, { 'content-type': file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : file.endsWith('.svg') ? 'image/svg+xml' : 'font/woff2' }); return res.end(fs.readFileSync(file))
  }
  res.writeHead(404); res.end()
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const PAGE = `http://127.0.0.1:${server.address().port}/impostors`

// ── the browser, driven over the DevTools protocol ──────────────────────────────────────────────────────────────────
let profile = null, proc = null, ws = null, nextId = 1
const pending = new Map(), handlers = []
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-impostors-chrome-'))
  proc = spawn(BROWSER, [...CHROME_FLAGS, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', env: chromeEnv(profile) })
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
  await closeBrowser(proc, profile)
}
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })) })
const js = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value }
const until = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(100) } return false }

// What is cut: an element past the screen, or past a box of its own that clips (overflow hidden or clip). A box that
// scrolls holds what is in it whole, so it cuts nothing.
const MEASURE = `(() => {
  const W = document.documentElement.clientWidth
  const name = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.classList.length ? '.' + [...el.classList].join('.') : '')
  const clippedBy = (el) => {
    const r = el.getBoundingClientRect()
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const ox = getComputedStyle(p).overflowX
      if (ox === 'visible') continue
      if (ox === 'auto' || ox === 'scroll') return null
      const q = p.getBoundingClientRect()
      if (r.left < q.left - 1 || r.right > q.right + 1) return name(p)
    }
    return null
  }
  const page = []
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect()
    if (!(r.width > 0 && r.height > 0) || (r.right <= W + 1 && r.left >= -1)) continue
    // Decoration is not read, as in the canary (scripts/canary-browser.mjs OVERFLOW): the home page's background (.bg, 17.12)
    // is aria-hidden, fixed and clips its glows by design; the page's own width is measured above all the same.
    if (el.closest('[aria-hidden="true"]')) continue
    let p = el.parentElement, held = false
    while (p && p !== document.body) { const ox = getComputedStyle(p).overflowX; if (ox === 'auto' || ox === 'scroll') { held = true; break } p = p.parentElement }
    if (!held) page.push(name(el) + ' ' + Math.round(r.left) + '..' + Math.round(r.right))
  }
  const wrap = document.querySelector('.ir-wrap'), table = document.querySelector('.ir-table')
  const wox = wrap ? getComputedStyle(wrap).overflowX : null
  const cells = [...document.querySelectorAll('.ir-table td, .ir-table th, .ir-table td *')]
  // Cut by a box around it, or by itself: a box that clips whose own content is wider than it (text cut at its edge).
  // An ellipsis is a cut that says so (the creator's own name, .ir-theirs, with the whole of it in its title): not counted.
  const cut = [...cells.map((el) => [el, clippedBy(el)]).filter(([, c]) => c).map(([el, c]) => name(el) + ' cut by ' + c),
    ...cells.filter((el) => { const cs = getComputedStyle(el), ox = cs.overflowX; return ox !== 'visible' && ox !== 'auto' && ox !== 'scroll' && cs.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 1 }).map((el) => name(el) + ' cuts its own text')]
  // No "Bought by" or "Same deployer" column since 17.12 (owner: counts are public, not who bought each look-alike).
  const perRow = document.querySelectorAll('.ir-bought, .ir-dep').length
  const keyBox = document.querySelector('#key30')
  const details = keyBox.querySelector('details')
  const detailsClosed = !details.open
  details.open = true
  const subWhole = keyBox.getBoundingClientRect().right <= W + 1 && keyBox.scrollWidth <= keyBox.clientWidth + 1
  details.open = !detailsClosed
  const phone = keyBox.querySelector('[data-key-qr]')
  const qr = { drawn: !phone.hidden, visible: phone.getBoundingClientRect().width > 0 }
  const bar = document.querySelector('header') || document.body
  const head = [...bar.querySelectorAll('a, button')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' })
  const headCut = head.map((el) => { const r = el.getBoundingClientRect(); return r.left < -1 || r.right > W + 1 ? name(el) + ' past the screen' : clippedBy(el) ? name(el) + ' cut by ' + clippedBy(el) : el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible' ? name(el) + ' text cut' : null }).filter(Boolean)
  // In a table of set column widths a cell's content may run on into the next column without widening the table.
  const spill = [...document.querySelectorAll('.ir-table td, .ir-table th')].filter((el) => el.offsetParent && el.scrollWidth > el.clientWidth + 1).map((el) => name(el) + ' +' + (el.scrollWidth - el.clientWidth))
  return { spill: spill.slice(0, 6), perRow, subWhole, detailsClosed, qr, inner: innerWidth, scrollWidth: document.documentElement.scrollWidth, page: page.slice(0, 6), n: page.length, fits: table && wrap ? table.getBoundingClientRect().width <= wrap.clientWidth + 1 : null, wox, cut: cut.slice(0, 6), head: head.length, headCut, kindLines: [...document.querySelectorAll('.ir-table td.ir-kind')].some((el) => { const rg = document.createRange(); rg.selectNodeContents(el); return new Set([...rg.getClientRects()].filter((q) => q.width > 0).map((q) => Math.round(q.top))).size > 1 }) }
})()`

try {
  const launched = await launchBrowser({ launch: connect, cleanup: dropBrowser })
  if (launched.skipped) { await dropBrowser(); server.close(); console.log('\n0 passed, 0 failed'); process.exit(0) }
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
    const desktop = w >= 1280
    // From 1000 up the table fits its box whole (17.12: the redesign brings the cells closer between 861 and 1100).
    const whole = w >= 1000
    console.log(`${w} px`)
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 1000, deviceScaleFactor: 1, mobile: w < 768 })
    await send('Page.navigate', { url: PAGE })
    if (!await until(`document.readyState === 'complete' && !!document.querySelector('.ir-table tbody tr')`)) { check(`/impostors at ${w}: loads`, false); continue }
    await js('document.fonts ? document.fonts.ready.then(() => true) : true')
    // Measured in the site's own fonts, the same on every machine, never a machine's fallback.
    // Each family declared by the page (@font-face) with a face loaded: document.fonts.check() alone is true for a family
    // with no face at all (outside review of #580), so a stylesheet that stopped declaring them would pass.
    const faces = await js(`[...document.fonts].map((x) => [x.family.replace(/["']/g, ''), x.status])`)
    const own = ['Onest', 'Martian Mono'].every((fam) => faces.some(([f, st]) => f === fam && st === 'loaded'))
    check(`/impostors at ${w}: in the site's own fonts (Onest, Martian Mono), declared and loaded`, own && !faces.some(([, st]) => st === 'error'), JSON.stringify(faces))
    await sleep(200)
    const m = await js(MEASURE)
    check(`/impostors at ${w}: as wide as the screen, nothing past its edges`, m.inner === w && m.scrollWidth <= w && m.n === 0, JSON.stringify({ inner: m.inner, sw: m.scrollWidth, page: m.page }))
    check(`/impostors at ${w}: nothing in the table is cut by its box`, m.cut.length === 0, m.cut.join('; '))
    if (whole) check(`/impostors at ${w}: the table fits its box whole`, m.fits === true, JSON.stringify({ fits: m.fits, wox: m.wox }))
    else check(`/impostors at ${w}: the table fits its box, or its box scrolls`, m.fits === true || m.wox === 'auto' || m.wox === 'scroll', JSON.stringify({ fits: m.fits, wox: m.wox }))
    if (desktop) check(`/impostors at ${w}: "Copies" stays on one line`, m.kindLines === false)
    // At every width: on a phone the rows are grids and the colgroup sets nothing, but a cell can still run past its box.
    check(`/impostors at ${w}: no cell's content is wider than its column`, m.spill.length === 0, m.spill.join('; '))
    check(`/impostors at ${w}: no "Bought by" or "Same deployer" cell`, m.perRow === 0, String(m.perRow))
    check(`/impostors at ${w}: the 30-day key box is whole`, m.subWhole && m.detailsClosed)
    check(`/impostors at ${w}: the QR is drawn and visible only above 600 px`, m.qr.drawn && m.qr.visible === (w > 600), JSON.stringify(m.qr))
    check(`/impostors at ${w}: every link and button of the header is whole`, m.head > 0 && m.headCut.length === 0, `${m.head} links; ` + m.headCut.join('; '))
    // The columns stand still across the chain tabs (owner, 18.12: "Look-alike" began at about x=375 on Robinhood Chain and
    // x=388 on Base, and "Copies" and "First seen" moved too). Each head's left edge, on All chains, Base and Robinhood Chain.
    if (w > 860) {
      const edges = {}
      for (const c of ['', 'base', 'robinhood']) {
        await send('Page.navigate', { url: PAGE + (c ? '?chain=' + c : '') })
        if (!await until(`document.readyState === 'complete' && !!document.querySelector('.ir-table tbody tr')`)) { edges[c || 'all'] = null; continue }
        await js('document.fonts ? document.fonts.ready.then(() => true) : true')
        await sleep(100)
        edges[c || 'all'] = await js(`[...document.querySelectorAll('.ir-table thead th')].map((th) => Math.round(th.getBoundingClientRect().left * 2) / 2).join(',')`)
      }
      const vals = Object.values(edges)
      check(`/impostors at ${w}: the columns stand still on All chains, Base and Robinhood Chain`, vals.every((v) => v && v === vals[0]), JSON.stringify(edges))
    }
    // Should a row ever be wider than its box (a longer name, a bigger number): the table is made wider than its box on
    // purpose, and the box must scroll it whole, holding its hidden labels inside, with the page still as wide as the
    // screen. Since the redesign the table fits from 1000 up, so without this the scroll box went untested (17.12).
    if (w > 860) {
      await js(`(() => { const t = document.querySelector('.ir-table'), b = document.querySelector('.ir-wrap'); t.style.minWidth = (b.clientWidth + 400) + 'px'; return true })()`)
      await sleep(100)
      const s = await js(MEASURE)
      check(`/impostors at ${w}, a row wider than its box: the box scrolls it, nothing in the table is cut`, s.fits === false && (s.wox === 'auto' || s.wox === 'scroll') && s.cut.length === 0, JSON.stringify({ fits: s.fits, wox: s.wox, cut: s.cut }))
      check(`/impostors at ${w}, a row wider than its box: the page stays as wide as the screen`, s.inner === w && s.scrollWidth <= w && s.n === 0, JSON.stringify({ inner: s.inner, sw: s.scrollWidth, page: s.page }))
      await js(`(() => { document.querySelector('.ir-table').style.minWidth = ''; return true })()`)
    }
    if (process.env.POS_SHOTS_DIR) {
      const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
      fs.mkdirSync(process.env.POS_SHOTS_DIR, { recursive: true })
      fs.writeFileSync(path.join(process.env.POS_SHOTS_DIR, `impostors-${process.env.POS_SHOTS_TAG || 'shot'}-${w}.png`), Buffer.from(shot.data, 'base64'))
      await js(`document.getElementById('table') ? document.getElementById('table').scrollIntoView() : document.querySelector('.ir-wrap').scrollIntoView()`)
      await sleep(150)
      const t = await send('Page.captureScreenshot', { format: 'png' })
      fs.writeFileSync(path.join(process.env.POS_SHOTS_DIR, `impostors-${process.env.POS_SHOTS_TAG || 'shot'}-${w}-table.png`), Buffer.from(t.data, 'base64'))
    }
  }
} catch (e) {
  check('the browser run completed', false, String(e && e.stack || e).slice(0, 400))
} finally {
  await dropBrowser()
  server.close()
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
