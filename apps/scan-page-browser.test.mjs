// apps/scan-page-browser.test.mjs: /scan in a real browser against a stubbed api/scan (owner, 18.12: pressing Scan said
// "The scan could not reach the server" and scrolled the page down, while the live nginx refused POST /api/scan with
// a 403). This holds:
//   - a refused scan moves nothing: the page stays where it was, and the error is said under the form;
//   - a 403, 404 or 405 from our own route says the scan is not available right now; "could not reach" is kept for a
//     request that never got an answer;
//   - a scan with results shows them, and the page moves only when they are off screen.
// A headless Chrome (or Edge, or Chromium) loads the app on the loopback, as apps/landing-rhythm-browser.test.mjs does;
// every request off the loopback is failed before it is sent. With no browser the suite says SKIP and passes, unless
// POS_BROWSER_TEST=required or --required is given: the lock manifests pass --required, so a runner with no browser
// fails them instead of reading a skip as green.
//
// Run: node apps/scan-page-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createStocksWeb } from './stocks-web.mjs'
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
const REQUIRED = process.env.POS_BROWSER_TEST === 'required' || process.argv.includes('--required')
const BROWSER = process.env.POS_BROWSER_TEST === 'off' ? null : CANDIDATES.find((p) => { try { return fs.statSync(p).isFile() } catch (_) { return false } })
if (!BROWSER || typeof WebSocket !== 'function') {
  const why = !BROWSER ? (process.env.POS_BROWSER_TEST === 'off' ? 'POS_BROWSER_TEST=off' : 'no Chrome, Edge or Chromium found (set CHROME_BIN)') : 'this Node has no WebSocket'
  if (REQUIRED) { console.log('  FAIL ' + why); process.exit(1) }
  console.log(`  SKIP the browser test: ${why}\n\n0 passed, 0 failed`)
  process.exit(0)
}

const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-scanpage-'))
const app = createStocksWeb({ listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
const { port } = await app.start(0, '127.0.0.1')
const ORIGIN = `http://127.0.0.1:${port}`
let PAGE = null
for (const p of ['/stocks/scan', '/scan']) { const r = await fetch(ORIGIN + p, { headers: { accept: 'text/html' } }); if (r.status === 200 && /id="sc-form"/.test(await r.text())) { PAGE = ORIGIN + p; break } }

// One answer per wallet from the stubbed route; 'drop' is a request that never gets an answer.
const W = (b) => '0x' + b.repeat(20)
const T_REAL = W('11')
const BIG = { base: 2039, robinhood: 4210 }
const SCANS = {
  [W('a1')]: { status: 403, body: '<html>403 Forbidden</html>', type: 'text/html' },
  [W('a2')]: { status: 404, body: '{"error":"not found"}', type: 'application/json' },
  [W('a3')]: { status: 405, body: '', type: 'text/plain' },
  [W('a4')]: 'drop',
  [W('a5')]: { status: 502, body: 'bad gateway', type: 'text/plain' },
  [W('b2')]: { status: 200, type: 'application/x-ndjson', body: [
    { t: 'chain_error', chain: 'base', error: 'busy' },
    { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 0, unread: 0, chains: { base: { error: 'busy' } } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n' },
  [W('b1')]: { status: 200, type: 'application/x-ndjson', body: [
    { t: 'chain', chain: 'base', targets: 3 },
    { t: 'read', chain: 'base', done: 3, of: 3, hits: [0] },
    { t: 'holding', chain: 'base', address: T_REAL, state: 'original', symbol: 'NVDAc', name: 'NVIDIA', issuer: 'Coinbase', passport: `./?chain=base&address=${T_REAL}` },
    { t: 'done', original: 1, lookalike: 0, unlisted: 0, unknown: 0, read: 3, unread: 0, unread_lookalikes: 0, chains: { base: { read: 3, held: 1, unread: 0 } } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n' },
  // Every contract we know on both chains, about as many as live (owner, 18.12: a cell per contract made the page screens
  // long): five holdings, read in batches as the server reads them.
  [W('c1')]: { status: 200, type: 'application/x-ndjson', body: bigScan().map((l) => JSON.stringify(l)).join('\n') + '\n' },
}
function bigScan () {
  const out = [], of = { base: BIG.base, robinhood: BIG.robinhood }, held = { base: [7, 1500, 2030], robinhood: [12, 4000] }
  for (const chain of ['base', 'robinhood']) {
    out.push({ t: 'chain', chain, targets: of[chain] })
    for (let done = 0; done < of[chain];) { const from = done; done = Math.min(of[chain], done + 400); out.push({ t: 'read', chain, done, of: of[chain], hits: held[chain].filter((i) => i >= from && i < done) }) }
    for (const i of held[chain]) { const a = '0x' + String(i).padStart(40, '7'); out.push({ t: 'holding', chain, address: a, state: 'original', symbol: 'T' + i + 'c', name: 'Token ' + i, issuer: chain === 'base' ? 'Coinbase' : 'Robinhood', passport: `./?chain=${chain}&address=${a}` }) }
  }
  out.push({ t: 'done', original: 5, lookalike: 0, unlisted: 0, unknown: 0, read: BIG.base + BIG.robinhood, unread: 0, unread_lookalikes: 0, chains: { base: { read: BIG.base, held: 3, unread: 0 }, robinhood: { read: BIG.robinhood, held: 2, unread: 0 } } })
  return out
}

// ── the browser, driven over the DevTools protocol ──────────────────────────────────────────────────────────────────
let profile = null, proc = null, ws = null, nextId = 1
const pending = new Map(), handlers = []
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-scanpage-chrome-'))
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
  check('the app serves /scan', PAGE != null)
  const launched = await launchBrowser({ launch: connect, cleanup: dropBrowser })
  if (launched.skipped && REQUIRED) throw new Error('the browser did not start, and the browser test is required: ' + (launched.error && launched.error.message))
  if (launched.skipped) { await dropBrowser(); await app.stop(); fs.rmSync(empty, { recursive: true, force: true }); console.log('\n0 passed, 0 failed'); process.exit(0) }
  if (!launched.ok) throw launched.error
  await send('Page.enable'); await send('Runtime.enable')
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  // Every way the page can move itself is noted, so a scroll that had nowhere to go is still seen.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { window.__scrolls = []; const note = (k) => function (...a) { window.__scrolls.push(k); return this === window ? orig[k].apply(window, a) : origEl.apply(this, a) }; const orig = { scrollTo: window.scrollTo, scrollBy: window.scrollBy }; const origEl = Element.prototype.scrollIntoView; window.scrollTo = note('scrollTo'); window.scrollBy = note('scrollBy'); Element.prototype.scrollIntoView = note('scrollIntoView') })()` })
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  handlers.push((msg) => {
    if (msg.method !== 'Fetch.requestPaused') return
    const { requestId, request } = msg.params
    const u = new URL(request.url)
    if (u.hostname !== '127.0.0.1') { send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' }).catch(() => {}); return }
    if (u.pathname.endsWith('/api/hit')) return send('Fetch.fulfillRequest', { requestId, responseCode: 204, body: '' }).catch(() => {})
    if (u.pathname.endsWith('/api/scan') && request.method === 'POST') {
      let w = null; try { w = JSON.parse(request.postData || '{}').wallet } catch (_) {}
      const s = SCANS[w]
      if (s === 'drop' || !s) return send('Fetch.failRequest', { requestId, errorReason: 'ConnectionRefused' }).catch(() => {})
      return send('Fetch.fulfillRequest', { requestId, responseCode: s.status, responseHeaders: [{ name: 'content-type', value: s.type }], body: Buffer.from(s.body).toString('base64') }).catch(() => {})
    }
    send('Fetch.continueRequest', { requestId }).catch(() => {})
  })
  // A phone: the form near the top, the results below the screen.
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 640, deviceScaleFactor: 1, mobile: true })
  const load = async () => { await send('Page.navigate', { url: PAGE }); if (!(await until(`document.readyState === 'complete' && !!document.getElementById('sc-form')`))) throw new Error('/scan did not load'); await sleep(200) }
  const scan = async (wallet) => {
    await js(`(() => { scrollTo(0, 0); window.__scrolls = []; window.__scope = { h: 0, box: 0, cells: 0 }; if (!window.__seen) { window.__seen = new MutationObserver(() => { const s = document.getElementById('sc-scope'); window.__scope.h = Math.max(window.__scope.h, s.getBoundingClientRect().height); for (const b of s.querySelectorAll('.sc-chain-scope')) window.__scope.box = Math.max(window.__scope.box, b.getBoundingClientRect().height); for (const g of s.querySelectorAll('.sc-grid')) window.__scope.cells = Math.max(window.__scope.cells, g.children.length) }); window.__seen.observe(document.getElementById('sc-stage'), { subtree: true, childList: true, attributes: true, characterData: true }) } const i = document.getElementById('sc-wallet'); i.value = ${JSON.stringify(wallet)}; document.getElementById('sc-form').requestSubmit(); return true })()`)
    await until(`!document.getElementById('sc-go').disabled`, 15000)
    await sleep(300)
    return js(`({ moves: window.__scrolls.length, y: scrollY, err: document.getElementById('sc-err').hidden ? '' : document.getElementById('sc-err').textContent, verdict: document.getElementById('sc-verdict').hidden ? '' : document.getElementById('sc-verdict').innerText, vtop: document.getElementById('sc-verdict').getBoundingClientRect().top, vbot: document.getElementById('sc-verdict').getBoundingClientRect().bottom, h: innerHeight, scope: window.__scope, rowsTop: document.getElementById('sc-rows').getBoundingClientRect().top + scrollY, rows: [...document.querySelectorAll('#sc-rows .sc-row')].filter((r) => r.querySelector('a.sc-link')).length, count: document.getElementById('sc-count').textContent, scopeShown: document.getElementById('sc-scope').getBoundingClientRect().height })`)
  }
  await load()
  console.log('refused')
  for (const [b, st] of [['a1', 403], ['a2', 404], ['a3', 405]]) {
    const r = await scan(W(b))
    check(`a ${st} from our route: "not available right now", and the page did not move`, r.err === 'The scan is not available right now; try again later.' && r.y === 0 && r.moves === 0, JSON.stringify(r))
  }
  const net = await scan(W('a4'))
  check('a request that never got an answer: "could not reach", and the page did not move', /^The scan could not reach the server/.test(net.err) && net.y === 0 && net.moves === 0, JSON.stringify(net))
  const gw = await scan(W('a5'))
  check('another failure from the server: neither of those, and the page did not move', gw.err === 'The scan did not work just now; try again in a minute.' && gw.y === 0 && gw.moves === 0, JSON.stringify(gw))
  const none = await scan(W('b2'))
  check('a scan that read no chain says so in its verdict, and the page did not move', /We could not scan right now/.test(none.verdict) && none.y === 0 && none.moves === 0, JSON.stringify(none))
  console.log('results')
  const ok = await scan(W('b1'))
  check('a scan with results shows its verdict on screen, the page brought down to it', /Everything here is original/.test(ok.verdict) && ok.y > 0 && ok.vtop >= -1 && ok.vbot <= ok.h + 1, JSON.stringify(ok))
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 2400, deviceScaleFactor: 1, mobile: false })
  await load()
  const tall = await scan(W('b1'))
  check('...and on a screen where the results are already in view, the page does not move', /Everything here is original/.test(tall.verdict) && tall.y === 0 && tall.moves === 0, JSON.stringify(tall))

  // Every contract we know on both chains (owner, 18.12): the strips keep a small fixed height whatever the count, fold
  // away when the scan ends, and the verdict comes up under the form, on screen without a scroll on a laptop.
  console.log('a scan of every contract we know')
  for (const [w, hgt, perChain, label] of [[1366, 768, 160, 'a 1366×768 laptop'], [390, 640, 120, 'a phone']]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: hgt, deviceScaleFactor: 1, mobile: w < 768 })
    await load()
    const big = await scan(W('c1'))
    const all = new RegExp('Base ' + BIG.base + ' / ' + BIG.base + ' · Robinhood Chain ' + BIG.robinhood + ' / ' + BIG.robinhood)
    check(`${label}: the strips stay small while they fill (at most 96 cells a chain, ${perChain} px a chain)`, big.scope.cells > 0 && big.scope.cells <= 96 && big.scope.box > 0 && big.scope.box <= perChain && big.scope.h <= 2 * perChain, JSON.stringify(big.scope))
    check(`${label}: once done the strips fold away and one line keeps every count`, big.scopeShown === 0 && all.test(big.count), JSON.stringify({ shown: big.scopeShown, count: big.count }))
    check(`${label}: the five holdings are a list of rows, each with its link`, big.rows === 5, String(big.rows))
    check(`${label}: the holdings start within 1.5 screens of the top`, big.rowsTop < 1.5 * big.h, JSON.stringify({ rowsTop: big.rowsTop, h: big.h }))
    if (w === 1366) check(`${label}: the verdict is on screen with no scroll`, /Everything here is original/.test(big.verdict) && big.y === 0 && big.vbot <= big.h, JSON.stringify({ y: big.y, vbot: big.vbot, h: big.h }))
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
