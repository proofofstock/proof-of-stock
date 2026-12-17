// apps/demo-browser.test.mjs: the Demo Agent's amount, in a real browser (outside QA, 05.12).
//
// Two bugs a reader found and the page's other tests could not: they read demo.js as text, and both bugs were in what
// a person does with two fields. A quick amount wrote "Tesla 100$" into the request, and a 2000 typed into Amount
// afterwards was overruled by it at Search. And -10, 0 or "abc" in Amount quietly became $20. Here a headless Chrome
// (or Edge, or Chromium) loads /demo from the app on the loopback and does what the reader did, over the DevTools
// protocol; the amount the agent then says it was given ("Got it: $2,000.00 of …") is the answer.
//
// Nothing leaves the machine: every request to a host other than the loopback is failed by the browser before it is
// sent, so the agent stops right after it says what it was asked.
//
// With no browser on the machine the suite says SKIP and passes, unless POS_BROWSER_TEST=required. CHROME_BIN names one.
// If Chrome is there but does not start, the launch is retried once; in CI (process.env.CI) a second failure prints
// "SKIP: chrome did not start in CI" and passes, elsewhere it fails (apps/demo-browser-launch.mjs).
// CI sets it required, both on our runner (Google Chrome on its host, 05.12) and in the public copy on GitHub's Ubuntu.
//
// Run: node apps/demo-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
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
const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-demo-browser-'))
const app = createStocksWeb({ listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
const { port } = await app.start(0, '127.0.0.1')
const ORIGIN = `http://127.0.0.1:${port}`
let PAGE = null
for (const p of ['/stocks/demo', '/demo']) { const r = await fetch(ORIGIN + p, { headers: { accept: 'text/html' } }); if (r.status === 200 && /id="dm-usd"/.test(await r.text())) { PAGE = ORIGIN + p; break } }

// ── the browser, driven over the DevTools protocol ────────────────────────────────────────────────────────────────
let profile = null, proc = null
let ws = null, nextId = 1
const pending = new Map(), handlers = []
// One attempt: a fresh profile and process; it throws when Chrome does not write DevToolsActivePort or exits first.
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-demo-chrome-'))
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
// What the agent said it was asked: the first card after the reader's own, or null while there is none.
const gotIt = () => js(`(() => { const p = [...document.querySelectorAll('#dm-log p')].map((x) => x.textContent).find((t) => t.startsWith('Got it:')); return p || null })()`)
const idle = () => until(`!document.getElementById('dm-run').disabled`, 30000)

const outside = new Set()
try {
  check('the app serves /demo with its Amount field', PAGE != null)
  const launched = await launchBrowser({ launch: connect, cleanup: dropBrowser })
  if (launched.skipped) { await dropBrowser(); await app.stop(); fs.rmSync(empty, { recursive: true, force: true }); console.log('\n0 passed, 0 failed'); process.exit(0) }
  if (!launched.ok) throw launched.error
  await send('Page.enable'); await send('Runtime.enable')
  // Every request off the loopback fails in the browser, before it is sent.
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  handlers.push((msg) => {
    if (msg.method !== 'Fetch.requestPaused') return
    const u = new URL(msg.params.request.url)
    if (u.hostname === '127.0.0.1') send('Fetch.continueRequest', { requestId: msg.params.requestId }).catch(() => {})
    else { outside.add(u.hostname); send('Fetch.failRequest', { requestId: msg.params.requestId, errorReason: 'InternetDisconnected' }).catch(() => {}) }
  })

  console.log('a quick amount, then another amount typed into Amount')
  check('the page loads, its script running', await load())
  await typeInto('dm-q', 'Tesla')
  await click('.dm-amt[data-usd="100"]')
  check('the $100 button writes the amount into the request and into Amount', await js(`document.getElementById('dm-q').value === 'Tesla 100$' && document.getElementById('dm-usd').value === '100'`), await js(`document.getElementById('dm-q').value + ' / ' + document.getElementById('dm-usd').value`))
  await typeInto('dm-usd', '2000')
  check('typing 2000 into Amount rewrites the request to match', await js(`document.getElementById('dm-q').value`) === 'Tesla 2000$', await js(`document.getElementById('dm-q').value`))
  await click('#dm-run')
  check('Search asks for $2,000, not the $100 of the button', await until(`[...document.querySelectorAll('#dm-log p')].some((x) => x.textContent.startsWith('Got it:'))`) && /^Got it: \$2,000\.00 of Tesla/.test(await gotIt() || ''), await gotIt())
  await idle()

  console.log('an amount typed into the request fills Amount')
  check('reloaded', await load())
  await typeInto('dm-q', 'Tesla 300$')
  await click('#dm-run')
  check('"Tesla 300$" asks for $300 and Amount says 300', await until(`[...document.querySelectorAll('#dm-log p')].some((x) => x.textContent.startsWith('Got it:'))`) && /^Got it: \$300\.00 of Tesla/.test(await gotIt() || '') && await js(`document.getElementById('dm-usd').value`) === '300', await gotIt())
  await idle()

  console.log('an amount that is no amount')
  for (const bad of ['-10', '0', 'abc', '0.5', '2000000']) {
    await load()
    await typeInto('dm-q', 'Tesla')
    await typeInto('dm-usd', bad)
    check(`"${bad}" takes no amount into the request`, await js(`document.getElementById('dm-q').value`) === 'Tesla', await js(`document.getElementById('dm-q').value`))
    await click('#dm-run')
    await sleep(400)
    const state = await js(`({ err: !document.getElementById('dm-usd-err').hidden, invalid: document.getElementById('dm-usd').getAttribute('aria-invalid'), cards: document.querySelectorAll('#dm-log li').length, open: document.getElementById('dm-usd').closest('details').open, focus: document.activeElement && document.activeElement.id })`)
    check(`"${bad}": Search says what an amount is and runs nothing, never $20`, state.err && state.invalid === 'true' && state.cards === 0 && state.open && state.focus === 'dm-usd' && (await gotIt()) === null, JSON.stringify(state))
  }
  await typeInto('dm-usd', '250')
  check('typing an amount again takes the message away and puts it in the request', await js(`document.getElementById('dm-usd-err').hidden && document.getElementById('dm-usd').getAttribute('aria-invalid') === 'false' && document.getElementById('dm-q').value === 'Tesla 250$'`))

  console.log('an empty Amount')
  await load()
  await typeInto('dm-q', 'Tesla')
  await typeInto('dm-usd', '')
  await click('#dm-run')
  check('is the default, $20, as before', await until(`[...document.querySelectorAll('#dm-log p')].some((x) => x.textContent.startsWith('Got it:'))`) && /^Got it: \$20\.00 of Tesla/.test(await gotIt() || ''), await gotIt())
  await idle()

  check('...and nothing reached a host off the loopback (each was failed in the browser)', [...outside].every((h) => h !== '127.0.0.1'), [...outside].join(', '))
} catch (e) {
  check('the browser run completed', false, String(e && e.stack || e).slice(0, 400))
} finally {
  await dropBrowser()
  await app.stop()
  try { fs.rmSync(empty, { recursive: true, force: true }) } catch (_) {}
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
