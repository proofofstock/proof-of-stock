// apps/demo-short-browser.test.mjs: the Demo Agent's list of tokens found, short, in a real browser (owner, 17.12: on a
// phone, eighteen rows of the same fake filled a whole screen).
//
// A headless Chrome loads /demo from the app on the loopback and runs the real flow for Circle. Every request the flow
// makes is answered here over the DevTools protocol, before it leaves the browser: the market search gives eighteen
// made-up tokens (the issuer's own sixth by liquidity, a dozen copies of one symbol), Proof of Stock's batch says which
// is which, and a fake Base node (the guard's own test fake) says nothing is paused. Nothing reaches the network.
//
// What is checked: five rows show, the original first, then three fakes with distinct symbols first, then one
// unlisted; the button under them counts the hidden rows by kind and matches them; the card's count is the whole
// list's; Enter on the button shows every row in place and says so (aria-expanded), and again hides them.
//
// With POS_DEMO_SHOTS=<dir>, it also saves the card collapsed at 375 and 1280 px wide, and expanded at 375.
// With no browser on the machine the suite says SKIP and passes, unless POS_BROWSER_TEST=required or --browser-required
// (its lock runs with that: a lock whose suite ran nothing would pass every mutation). CHROME_BIN names one.
//
// Run: node apps/demo-short-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createStocksWeb } from './stocks-web.mjs'
import { launchBrowser, CHROME_FLAGS } from './demo-browser-launch.mjs'
import { chromeEnv, closeBrowser } from './browser-teardown.mjs'
import { withBaseRpc } from '../packages/proofofstock-guard/examples/fake-base-rpc.mjs'
import { GECKO } from '../packages/proofofstock-guard/examples/agent-search.mjs'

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
const REQUIRED = process.env.POS_BROWSER_TEST === 'required' || process.argv.includes('--browser-required')
const BROWSER = process.env.POS_BROWSER_TEST === 'off' ? null : CANDIDATES.find((p) => { try { return fs.statSync(p).isFile() } catch (_) { return false } })
if (!BROWSER || typeof WebSocket !== 'function') {
  const why = !BROWSER ? (process.env.POS_BROWSER_TEST === 'off' ? 'POS_BROWSER_TEST=off' : 'no Chrome, Edge or Chromium found (set CHROME_BIN)') : 'this Node has no WebSocket'
  if (REQUIRED) { console.log('  FAIL ' + why); process.exit(1) }
  console.log(`  SKIP the browser test: ${why}\n\n0 passed, 0 failed`)
  process.exit(0)
}

// ── the made-up market: eighteen tokens carrying CRCL, every address and number invented ───────────────────────────
const addr = (n) => '0x' + n.toString(16).padStart(2, '0').repeat(20)
// The original in the address form of Coinbase's stock tokens (0xb2000…): the guard believes no listed answer without it.
const REAL = '0xb2' + '0'.repeat(20) + 'b2'.repeat(9), USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
// [address, symbol, kind], most liquid first: five CRCLB copies, the original, an unlisted one, six more CRCLB, a CRCLc
// look-alike, another unlisted one, a CRCL look-alike, a last CRCLB and a third unlisted one.
const TOKENS = [
  ...[1, 2, 3, 4, 5].map((i) => [addr(0x10 + i), 'CRCLB', 'fake']), [REAL, 'CRCLc', 'original'], [addr(0x31), 'CRCL.D', 'unlisted'],
  ...[6, 7, 8, 9, 10, 11].map((i) => [addr(0x10 + i), 'CRCLB', 'fake']), [addr(0x41), 'CRCLc', 'fake'], [addr(0x32), 'CRCL2', 'unlisted'],
  [addr(0x42), 'CRCL', 'fake'], [addr(0x1c), 'CRCLB', 'fake'], [addr(0x33), 'CRCL3', 'unlisted'],
]
const KIND = new Map(TOKENS.map(([a, , k]) => [a, k]))
const gecko = () => ({
  data: TOKENS.map(([a], i) => ({ attributes: { reserve_in_usd: String(100000 - i * 1000) }, relationships: { base_token: { data: { id: 'base_' + a } }, quote_token: { data: { id: 'base_' + USDC } } } })),
  included: [...TOKENS.map(([a, s]) => ({ id: 'base_' + a, type: 'token', attributes: { address: a, symbol: s, name: s === 'CRCLc' && a === REAL ? 'Circle Internet Group Inc.' : 'Circle' } })),
    { id: 'base_' + USDC, type: 'token', attributes: { address: USDC, symbol: 'USDC', name: 'USD Coin' } }],
})
const proof = { issuer: 'coinbase', addresses_sha256: 'a'.repeat(64), reproduce: 'curl ...', stale: false }
const answer = (a) => KIND.get(a) === 'original' ? { address: a, listed: true, issuer: 'coinbase', symbol: 'CRCLc', registries_checked: ['coinbase:base'], registry_age_s: 60 }
  : KIND.get(a) === 'fake' ? { address: a, listed: false, registries_checked: ['coinbase:base'], impostor: { kinds: ['registry_symbol'], imitates_symbol: 'CRCLc', listed_address: REAL } }
    : { address: a, listed: false, registries_checked: ['coinbase:base'] }
const json = (status, body) => ({ status, json: async () => body })
// Proof of Stock's own answers, by path; the buy after the pick may stop wherever it likes: only the list is read.
const world = withBaseRpc(async (url) => {
  const u = new URL(url)
  if (String(url).startsWith(GECKO + '/search/pools')) return json(200, gecko())
  if (/\/verify$/.test(u.pathname) && u.searchParams.get('addresses')) return json(200, { results: u.searchParams.get('addresses').split(',').map(answer), list_proof: proof })
  if (/\/verify$/.test(u.pathname)) return json(200, { ...answer(u.searchParams.get('address')), list_proof: proof })
  // The guard reads Coinbase's own list itself: the original is on it, nothing else.
  if (u.host === 'api.coinbase.com') return json(200, { tokens: [{ contract_address: REAL, symbol: 'CRCLc', nav_price: '46' }] })
  if (/\/api\/find$/.test(u.pathname)) return json(200, { match: 'exact', matches: [{ chain: 'base', symbol: 'CRCLc', name: 'Circle Internet Group Inc.', address: REAL }] })
  return json(404, {})
})

// ── the app, on the loopback, with no network of its own ──────────────────────────────────────────────────────────
const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-demo-short-'))
const app = createStocksWeb({ listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
const { port } = await app.start(0, '127.0.0.1')
const ORIGIN = `http://127.0.0.1:${port}`
let PAGE = null
for (const p of ['/stocks/demo', '/demo']) { const r = await fetch(ORIGIN + p, { headers: { accept: 'text/html' } }); if (r.status === 200 && /id="dm-usd"/.test(await r.text())) { PAGE = ORIGIN + p; break } }
// What the page's own server answers itself (the page, its scripts and styles, the guard's files); the rest is ours.
const OWN = /^\/(?:stocks\/)?(?:demo$|guard\/|(?:fonts\/)?[\w.-]+\.(?:css|js|mjs|svg|png|ico|woff2?)$)/

// ── the browser, driven over the DevTools protocol ─────────────────────────────────────────────────────────────
let profile = null, proc = null, ws = null, nextId = 1
const pending = new Map(), handlers = [], errors = []
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-demo-short-chrome-'))
  // No CORS in this browser only: the guard's read of Base is a JSON POST, whose preflight the DevTools protocol never
  // shows, so it could not be answered here. Every request is answered by this file or never sent: nothing is exposed.
  proc = spawn(BROWSER, [...CHROME_FLAGS, '--disable-web-security', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', env: chromeEnv(profile) })
  let exited = null
  proc.on('exit', (c) => { exited = c }); proc.on('error', (e) => { exited = String(e) })
  const file = path.join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 100 && !fs.existsSync(file) && exited === null; i++) await sleep(100)
  if (!fs.existsSync(file)) throw new Error('ENOENT DevToolsActivePort' + (exited !== null ? ` (chrome exited: ${exited})` : ''))
  const devPort = Number(fs.readFileSync(file, 'utf8').split('\n')[0])
  const page = (await (await fetch(`http://127.0.0.1:${devPort}/json/list`)).json()).find((t) => t.type === 'page')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  ws.onclose = () => { for (const [id, p] of pending) { pending.delete(id); p.reject(new Error('the browser closed')) } }
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data)
    if (msg.id && pending.has(msg.id)) { const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id); msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result) }
    else if (msg.method) for (const h of handlers) h(msg)
  }
}
const dropBrowser = async () => { try { ws && ws.close() } catch (_) {} ws = null; await closeBrowser(proc, profile) }
// Every call settles: answered, or failed after 30 s or once the socket closes (a dead tab must not hang the suite).
const send = (method, params = {}) => new Promise((resolve, reject) => {
  if (!ws || ws.readyState !== 1) { reject(new Error('the browser is gone: ' + method)); return }
  const id = nextId++
  const timer = setTimeout(() => { pending.delete(id); reject(new Error('no answer in 30 s: ' + method)) }, 30000)
  pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v) }, reject: (e) => { clearTimeout(timer); reject(e) } })
  ws.send(JSON.stringify({ id, method, params }))
})
const js = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value }
const until = async (expr, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(100) } return false }
// A key as a person presses it: keyDown with its text (Enter activates a button on it), then keyUp (Space on it).
const key = async (k, code, vk, text) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, text }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }) }
// The list's rows as shown: address, kind, symbol, and whether it is hidden.
const ROWS = `[...document.querySelectorAll('#dm-log .dm-cands .dm-cand')].map((r) => ({ a: r.dataset.address, cls: r.className, sym: r.querySelector('.dm-c-sym').textContent, hidden: r.hidden, shown: r.offsetParent !== null }))`
const shots = process.env.POS_DEMO_SHOTS || ''
async function shoot (name, width) {
  if (!shots) return
  await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: width < 600 ? 2 : 1, mobile: width < 600 })
  await sleep(300)
  const box = await js(`(() => { const li = document.querySelector('#dm-log .dm-cands').closest('li.dm-card'); window.scrollTo(0, li.getBoundingClientRect().top + scrollY - 140); const r = li.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height } })()`)
  const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: Math.max(0, box.x - 12), y: Math.max(0, box.y - 12), width: box.w + 24, height: box.h + 24, scale: 1 } })
  fs.mkdirSync(shots, { recursive: true })
  fs.writeFileSync(path.join(shots, name), Buffer.from(data, 'base64'))
}

try {
  check('the app serves /demo', PAGE != null)
  const launched = await launchBrowser({ launch: connect, cleanup: dropBrowser })
  if (launched.skipped && REQUIRED) throw new Error('the browser could not start, and this run requires one')
  if (launched.skipped) { await dropBrowser(); await app.stop(); fs.rmSync(empty, { recursive: true, force: true }); console.log('\n0 passed, 0 failed'); process.exit(0) }
  if (!launched.ok) throw launched.error
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable')
  // At a reading pace of zero: the page draws at once when the reader asks for less motion.
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  handlers.push((msg) => {
    if (msg.method === 'Runtime.exceptionThrown') errors.push('uncaught: ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text))
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '))
  })
  // Every request: the page's own files from the app; everything else answered here, never sent.
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  const CORS = [{ name: 'access-control-allow-origin', value: '*' }, { name: 'access-control-allow-headers', value: '*' }, { name: 'access-control-allow-methods', value: 'GET, POST, OPTIONS' }]
  handlers.push(async (msg) => {
    if (msg.method !== 'Fetch.requestPaused') return
    const { requestId, request } = msg.params
    const u = new URL(request.url)
    try {
      if (u.hostname === '127.0.0.1' && OWN.test(u.pathname)) { await send('Fetch.continueRequest', { requestId }); return }
      if (request.method === 'OPTIONS') { await send('Fetch.fulfillRequest', { requestId, responseCode: 204, responseHeaders: CORS }); return }
      // A browser writes the node's bare origin with a slash; the fake node is the guard's BASE_RPC, without one.
      const r = await world(request.url.replace(/^(https:\/\/mainnet\.base\.org)\/$/, '$1'), { method: request.method, body: request.postData, headers: request.headers })
      const body = Buffer.from(JSON.stringify(await r.json())).toString('base64')
      await send('Fetch.fulfillRequest', { requestId, responseCode: r.status, responseHeaders: [{ name: 'content-type', value: 'application/json' }, ...CORS], body })
    } catch (e) { send('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {}) }
  })

  await send('Page.navigate', { url: PAGE })
  check('the page loads, its script running', await until(`document.readyState === 'complete' && document.getElementById('dm-noscript').hidden && !!document.querySelector('.dm-chip')`))
  await js(`(() => { const q = document.getElementById('dm-q'); q.value = 'Circle'; q.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  await js(`document.getElementById('dm-run').click()`)
  const done = await until(`(() => { const s = document.querySelector('#dm-log .dm-sum'); return !!s && !s.hidden && !!document.querySelector('#dm-log .dm-more') })()`, 30000)
  check('the run reaches the checked list', done, await js(`document.getElementById('dm-log').innerText.slice(0, 300)`))
  await sleep(300)

  console.log('collapsed')
  let rows = await js(ROWS)
  const shown = rows.filter((r) => r.shown)
  check('all eighteen rows are in the list, five of them shown', rows.length === 18 && shown.length === 5 && rows.filter((r) => r.hidden).length === 13, JSON.stringify(shown))
  check('...the original first, on screen, marked as the original', shown[0] && shown[0].a === REAL && /\bok\b/.test(shown[0].cls), JSON.stringify(shown[0]))
  check('...then three fakes, CRCLc and CRCL before the first of the dozen CRCLB', shown.slice(1, 4).every((r) => /\bbad\b/.test(r.cls)) && shown.slice(1, 4).map((r) => r.a).join() === [addr(0x11), addr(0x41), addr(0x42)].join(), JSON.stringify(shown.slice(1, 4)))
  check('...then one unlisted', shown[4] && shown[4].a === addr(0x31) && /\bgrey\b/.test(shown[4].cls), JSON.stringify(shown[4]))
  const more = await js(`(() => { const b = document.querySelector('#dm-log .dm-more'); const l = document.getElementById(b.getAttribute('aria-controls')); return { text: b.textContent, tag: b.tagName, type: b.type, expanded: b.getAttribute('aria-expanded'), controls: !!l && l.classList.contains('dm-cands') } })()`)
  const hiddenFake = rows.filter((r) => r.hidden && /\bbad\b/.test(r.cls)).length, hiddenGrey = rows.filter((r) => r.hidden && /\bgrey\b/.test(r.cls)).length
  check('the button counts the hidden rows by kind, and they add up', more.text === `+13 more: ${hiddenFake} look-alikes, ${hiddenGrey} unlisted` && hiddenFake === 11 && hiddenGrey === 2, JSON.stringify(more))
  check('...a real button, collapsed, that names the list it controls', more.tag === 'BUTTON' && more.type === 'button' && more.expanded === 'false' && more.controls, JSON.stringify(more))
  check('the card still counts the whole list', /^18 tokens on Base call themselves CRCL\. Which one is real\?/.test(await js(`[...document.querySelectorAll('#dm-log p')].map((p) => p.textContent).find((t) => /call themselves/.test(t)) || ''`)))
  await shoot('demo-short-375-collapsed.png', 375)
  await shoot('demo-short-1280-collapsed.png', 1280)

  console.log('expanded, by the keyboard')
  await js(`document.querySelector('#dm-log .dm-more').focus()`)
  await key('Enter', 'Enter', 13, '\r')
  await sleep(200)
  rows = await js(ROWS)
  check('Enter on the button shows every row, in place, the original still first', rows.length === 18 && rows.every((r) => r.shown) && rows[0].a === REAL, JSON.stringify(rows.filter((r) => !r.shown)))
  check('...and says so', await js(`document.querySelector('#dm-log .dm-more').getAttribute('aria-expanded')`) === 'true' && await js(`document.activeElement === document.querySelector('#dm-log .dm-more')`))
  await shoot('demo-short-375-expanded.png', 375)
  await key(' ', 'Space', 32, ' ')
  await sleep(200)
  rows = await js(ROWS)
  check('Space hides them again, back to the same five', rows.filter((r) => r.shown).map((r) => r.a).join() === shown.map((r) => r.a).join() && await js(`document.querySelector('#dm-log .dm-more').getAttribute('aria-expanded')`) === 'false')
  check('no error on the page', errors.length === 0, errors.slice(0, 3).join(' | '))
} catch (e) {
  check('the browser run completed', false, String(e && e.stack || e).slice(0, 400))
} finally {
  await dropBrowser()
  await app.stop()
  try { fs.rmSync(empty, { recursive: true, force: true }) } catch (_) {}
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
