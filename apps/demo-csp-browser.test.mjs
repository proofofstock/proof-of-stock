// apps/demo-csp-browser.test.mjs: the Demo Agent runs its whole flow under the page's own CSP, and the browser reports
// no violation (owner, 16.12).
//
// /demo could not check a single token: the guard has read Base itself since 0.5.0 (09.12), and the page's CSP did not
// let it reach Base's RPC, so every listed token came back chain_unreadable, "Could not check", and the agent stopped.
// The page's other tests read its CSP as text; this one lets a headless Chrome enforce it. The app on the loopback
// serves /demo with its real headers; every outside host the page calls (GeckoTerminal, Base's RPC, Coinbase) is answered
// here with made-up data through the DevTools protocol, which sees a request only after the CSP has let it go. A host
// the CSP refuses never arrives here and fires a securitypolicyviolation in the page instead, which fails the run.
//
// Synthetic addresses only; nothing leaves the machine. With no browser the suite says SKIP and passes, unless
// POS_BROWSER_TEST=required. POS_SHOTS_DIR=<dir> saves a screenshot of the run there.
//
// Run: node apps/demo-csp-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { spawn } from 'node:child_process'
import { createStocksWeb } from './stocks-web.mjs'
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

// ── the app, on the loopback, with no network of its own ──────────────────────────────────────────────────────────
const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-demo-csp-'))
// The page names its own assets by the public origin (in production that is 'self'): here the public origin is the
// loopback itself, so the CSP judges the page exactly as it does on the site.
const port = await new Promise((resolve) => { const srv = net.createServer().listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)) }) })
const app = createStocksWeb({ listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, publicOrigin: `http://127.0.0.1:${port}` })
await app.start(port, '127.0.0.1')
const ORIGIN = `http://127.0.0.1:${port}`
let PAGE = null
for (const p of ['/stocks/demo', '/demo']) { const r = await fetch(ORIGIN + p, { headers: { accept: 'text/html' } }); if (r.status === 200 && /id="dm-usd"/.test(await r.text())) { PAGE = ORIGIN + p; break } }

// ── the browser, driven over the DevTools protocol ────────────────────────────────────────────────────────────────
let profile = null, proc = null
let ws = null, nextId = 1
const pending = new Map(), handlers = []
// One attempt: a fresh profile and process; it throws when Chrome does not write DevToolsActivePort or exits first.
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-demo-csp-chrome-'))
  proc = spawn(BROWSER, [...CHROME_FLAGS, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', env: chromeEnv(profile) })
  let exited = null
  proc.on('exit', (c) => { exited = c }); proc.on('error', (e) => { exited = String(e) })
  const file = path.join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 100 && !fs.existsSync(file) && exited === null; i++) await sleep(100)
  if (!fs.existsSync(file)) throw new Error('ENOENT DevToolsActivePort' + (exited !== null ? ` (chrome exited: ${exited})` : ''))
  const devPort = Number(fs.readFileSync(file, 'utf8').split('\n')[0])
  const targets = await (await fetch(`http://127.0.0.1:${devPort}/json/list`)).json()
  const page = targets.find((t) => t.type === 'page')
  ws = new WebSocket(page.webSocketDebuggerUrl)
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
// A person's typing: focus the field, select what is there, and type over it (one input event per character typed).
const typeInto = async (id, text) => { await js(`(() => { const e = document.getElementById(${JSON.stringify(id)}); e.closest('details') && (e.closest('details').open = true); e.focus(); e.select(); })()`); await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); for (const ch of text) await send('Input.insertText', { text: ch }) }
const click = (selector) => js(`document.querySelector(${JSON.stringify(selector)}).click()`)
const load = async () => { await send('Page.navigate', { url: PAGE }); return until(`document.readyState === 'complete' && !!document.getElementById('dm-usd') && document.getElementById('dm-noscript').hidden`) }
const idle = () => until(`!document.getElementById('dm-run').disabled`, 30000)

import { withBaseRpc } from '../packages/proofofstock-guard/examples/fake-base-rpc.mjs'
import { ISSUER_ADDRESS_PREFIX, BASE_RPC } from '../packages/proofofstock-guard/index.mjs'
import { GECKO } from '../packages/proofofstock-guard/examples/agent-search.mjs'

// ── a made-up world: one issuer-listed NVDAc, one look-alike, a Base node that says not paused, sequencer up ──────────
const REAL = ISSUER_ADDRESS_PREFIX.base + '0000000000000000a1', FAKE = '0x' + 'f1'.repeat(20), USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const proof = { issuer: 'coinbase', addresses: 1, addresses_sha256: 'a'.repeat(64), reproduce: 'made up', stale: false, read_at: new Date().toISOString() }
const tok = (address, symbol, name) => ({ id: 'base_' + address, type: 'token', attributes: { address, symbol, name } })
const pool = (base, reserve) => ({ attributes: { reserve_in_usd: String(reserve) }, relationships: { base_token: { data: { id: 'base_' + base } }, quote_token: { data: { id: 'base_' + USDC } } } })
const answer = (a) => (a === REAL ? { address: REAL, listed: true, issuer: 'coinbase', symbol: 'NVDAc', registries_checked: ['coinbase:base'], registry_age_s: 60 }
  : { address: a, listed: false, issuer: null, symbol: null, registries_checked: ['coinbase:base'], registry_age_s: 60, impostor: a === FAKE ? { kinds: ['registry_symbol'], imitates_symbol: 'NVDAc', listed_address: REAL } : null })
const res = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body })
const world = withBaseRpc(async (url) => {
  const u = new URL(String(url))
  if (String(url).startsWith(GECKO + '/search/pools')) return res(200, { data: [pool(REAL, 900000), pool(FAKE, 1200)], included: [tok(REAL, 'NVDAc', 'NVIDIA Corporation'), tok(FAKE, 'NVDAc', 'NVIDIA'), tok(USDC, 'USDC', 'USD Coin')] })
  if (u.host === 'api.coinbase.com') return res(200, { tokens: [{ contract_address: REAL, symbol: 'NVDAc', nav_price: '180' }] })
  if (u.pathname.endsWith('/verify') && u.searchParams.get('addresses')) return res(200, { results: u.searchParams.get('addresses').split(',').map(answer), list_proof: proof })
  if (u.pathname.endsWith('/verify')) return res(200, { ...answer(u.searchParams.get('address')), list_proof: proof })
  if (u.pathname.endsWith('/api/find')) return res(200, { match: 'exact', matches: [{ chain: 'base', symbol: 'NVDAc', name: 'NVIDIA Corporation', address: REAL }] })
  if (u.pathname.endsWith('/api/passport')) return res(200, { issuer: { minted: true, paused: [] }, reference: { price_usd: 180 }, market_now: { session: 'regular' } })
  return res(404, { error: 'not in the made-up world' })
})
// The API paths the page asks the site for; everything else on the loopback (the page, its script, the guard's files)
// is the app's own.
const API = /^\/(?:stocks\/)?(?:verify|api\/(?:find|passport|simulate))$/

const outside = new Map(), apiSeen = []
let rpcCalls = 0
try {
  check('the app serves /demo with its Amount field', PAGE != null)
  const csp = PAGE ? (await fetch(PAGE)).headers.get('content-security-policy') : null
  check('...under a CSP whose connect-src names Base\'s RPC', !!csp && new RegExp(`connect-src [^;]*${new URL(BASE_RPC).origin.replace(/[.]/g, '\\.')}`).test(csp), csp)
  const launched = await launchBrowser({ launch: connect, cleanup: dropBrowser })
  // A skip (CI, a browser that would not start, not required) skips only the browser part: the checks above it stand,
  // and a FAIL among them fails the file (outside review of #568: it printed 0/0 and exited 0 over two FAIL lines).
  if (launched.skipped) {
    await dropBrowser(); await app.stop(); fs.rmSync(empty, { recursive: true, force: true })
    for (const l of failures) console.log(l)
    console.log(`\n${passed} passed, ${failed} failed (the browser part skipped)`); process.exit(failed ? 1 : 0)
  }
  if (!launched.ok) throw launched.error
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable')
  // Every CSP refusal the page meets, from the page's own event and from the browser's log.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI))" })
  const logged = []
  handlers.push((msg) => {
    if (msg.method === 'Log.entryAdded' && /Content Security Policy|violates/i.test(msg.params.entry.text || '')) logged.push(msg.params.entry.text)
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.args.some((a) => /Content Security Policy/i.test(String(a.value || '')))) logged.push(String(msg.params.args[0].value))
  })
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  const b64 = (s) => Buffer.from(s).toString('base64')
  handlers.push(async (msg) => {
    if (msg.method !== 'Fetch.requestPaused') return
    const { requestId, request } = msg.params
    const u = new URL(request.url)
    const local = u.hostname === '127.0.0.1'
    if (local && !API.test(u.pathname)) return send('Fetch.continueRequest', { requestId }).catch(() => {})
    const cors = [{ name: 'access-control-allow-origin', value: '*' }, { name: 'access-control-allow-headers', value: '*' }, { name: 'access-control-allow-methods', value: 'GET, POST, OPTIONS' }]
    if (request.method === 'OPTIONS') return send('Fetch.fulfillRequest', { requestId, responseCode: 204, responseHeaders: cors }).catch(() => {})
    if (local) apiSeen.push(u.pathname); else outside.set(u.hostname, (outside.get(u.hostname) || 0) + 1)
    if (u.origin === new URL(BASE_RPC).origin) rpcCalls++
    let status = 502, body = { error: 'made-up world failed' }
    try {
      const r = await world(u.origin === new URL(BASE_RPC).origin ? BASE_RPC : request.url, { method: request.method, body: request.postData })
      status = r.status; body = await r.json()
    } catch (_) { /* answered 502 */ }
    send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: [{ name: 'content-type', value: 'application/json' }, ...cors], body: b64(JSON.stringify(body)) }).catch(() => {})
  })

  console.log('NVIDIA, as the owner picked it on 16.12')
  check('the page loads, its script running', await load())
  await click('.dm-chip[data-ticker="NVDA"]')
  await click('#dm-run')
  const decided = await until(`[...document.querySelectorAll('#dm-log li')].some((x) => /Original|Could not check|could not be made/.test(x.textContent))`, 30000)
  await idle()
  await sleep(300)
  const page = await js(`document.getElementById('dm-log').innerText`)
  const csp1 = await js('window.__csp')
  if (process.env.POS_SHOTS_DIR) {
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false })
    await js(`document.getElementById('dm-log').scrollIntoView()`)
    await sleep(200)
    const shot = await send('Page.captureScreenshot', { format: 'png' })
    fs.mkdirSync(process.env.POS_SHOTS_DIR, { recursive: true })
    fs.writeFileSync(path.join(process.env.POS_SHOTS_DIR, `demo-${process.env.POS_SHOTS_TAG || 'shot'}-nvidia.png`), Buffer.from(shot.data, 'base64'))
  }
  check('the guard rules on the search\'s tokens', decided, page.slice(0, 300))
  check('...the issuer\'s own NVDAc is the original, read on Base too: no "Could not check"', /Original · Coinbase's list/.test(page) && !/Could not check/.test(page) && !/The check could not be made for every token/.test(page), page.slice(0, 400))
  check('...the look-alike is called a look-alike', /Look-alike · copies/.test(page), page.slice(0, 400))
  check('the guard\'s own read of Base reached Base\'s RPC (it was let through the CSP)', rpcCalls > 0, JSON.stringify([...outside]))
  check('no CSP violation in the whole run, from the page\'s event or the browser\'s log', csp1.length === 0 && logged.length === 0, JSON.stringify([...csp1, ...logged]).slice(0, 400))
  check('...and every outside host the page reached is one the page names', [...outside.keys()].every((h) => ['api.geckoterminal.com', 'mainnet.base.org', 'api.coinbase.com', 'aggregator-api.kyberswap.com'].includes(h)), JSON.stringify([...outside]))
} catch (e) {
  check('the browser run completed', false, String(e && e.stack || e).slice(0, 400))
} finally {
  await dropBrowser()
  await app.stop()
  try { fs.rmSync(empty, { recursive: true, force: true }) } catch (_) {}
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
