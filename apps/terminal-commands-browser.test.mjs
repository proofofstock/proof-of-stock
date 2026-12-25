// apps/terminal-commands-browser.test.mjs: the front page terminal's scan, widget and guides commands (owner, 18.12), in a
// real browser against a stubbed api/scan:
//   - scan 0x… sends the wallet to POST api/scan in the JSON body, the route /scan uses, and draws the answer as lines,
//     with a link to /scan; a bad address asks nothing of the server; a busy chain and a refused scan get a clear line;
//   - the wallet reaches no other request: no beacon, no URL of the page, no other route; the counter gets the kind
//     "scan" and nothing more;
//   - widget prints the very snippet /widget shows first, its pinned version and SRI hash included, and links to /widget;
//   - guides lists every guide in GUIDES with its link;
//   - help names the three, and still none of the hidden commands.
// A headless Chrome (or Edge, or Chromium) loads the app on the loopback, as apps/landing-rhythm-browser.test.mjs does;
// every request off the loopback is failed before it is sent. With no browser the suite says SKIP and passes, unless
// POS_BROWSER_TEST=required or --required is given: the lock manifests pass --required, so a runner with no browser
// fails them instead of reading a skip as green (outside review of #637, 18.12).
//
// Run: node apps/terminal-commands-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createStocksWeb } from './stocks-web.mjs'
import { launchBrowser, CHROME_FLAGS } from './demo-browser-launch.mjs'
import { chromeEnv, closeBrowser, killOnExit, BROWSER_SPAWN } from './browser-teardown.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'
import { GUIDES } from './stocks-guides.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); console.log(l)
  stopAtExpect(l) // under a mutation lock, the required line ends the run (scripts/lib/stop-at-expect.mjs)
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
const REQUIRED = process.env.POS_BROWSER_TEST === 'required' || process.argv.includes('--required')
if (!BROWSER || typeof WebSocket !== 'function') {
  const why = !BROWSER ? (process.env.POS_BROWSER_TEST === 'off' ? 'POS_BROWSER_TEST=off' : 'no Chrome, Edge or Chromium found (set CHROME_BIN)') : 'this Node has no WebSocket'
  if (REQUIRED) { console.log('  FAIL ' + why); process.exit(1) }
  console.log(`  SKIP the browser test: ${why}\n\n0 passed, 0 failed`)
  process.exit(0)
}

const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-term-'))
const app = createStocksWeb({ listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
const { port } = await app.start(0, '127.0.0.1')
const ORIGIN = `http://127.0.0.1:${port}`
let LANDING = null
for (const p of ['/stocks/', '/']) { const r = await fetch(ORIGIN + p, { headers: { accept: 'text/html' } }); if (r.status === 200 && /id="prompt"/.test(await r.text())) { LANDING = ORIGIN + p; break } }
// What /widget shows first, as text: the snippet the terminal must print exactly.
const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
const widgetHtml = LANDING ? await (await fetch(new URL('widget', LANDING))).text() : ''
const SNIPPET = unesc((widgetHtml.match(/<pre id="wg-ex-1"><code>([\s\S]*?)<\/code><\/pre>/) || [])[1] || '')

// Three wallets, one answer each from the stubbed route.
const W_LOOK = '0x' + 'a1'.repeat(20), W_BUSY = '0x' + 'b2'.repeat(20), W_LIMIT = '0x' + 'c3'.repeat(20)
const W_STALELIST = '0x' + 'e1'.repeat(20), W_CHANGED = '0x' + 'e2'.repeat(20)
const W_HALF = '0x' + 'e5'.repeat(20), W_UNREAD = '0x' + 'f6'.repeat(20), W_CUT = '0x' + 'a7'.repeat(20), W_NOCOUNT = '0x' + 'b8'.repeat(20), W_EMPTY = '0x' + 'c9'.repeat(20), W_CLEAN = '0x' + 'da'.repeat(20)
const W_NOUNREAD = '0x' + 'e7'.repeat(20), W_ZEROCHAIN = '0x' + 'f8'.repeat(20), W_READZERO = '0x' + 'a9'.repeat(20), W_TOTALZERO = '0x' + 'b0'.repeat(20)
const W_MISSCHAIN = '0x' + 'c1'.repeat(20), W_CHAINUNREAD = '0x' + 'd2'.repeat(20), W_HITSHORT = '0x' + 'e3'.repeat(20), W_OLDCHAIN = '0x' + 'f4'.repeat(20)
const T_REAL = '0x' + '11'.repeat(20), T_FAKE = '0x' + '22'.repeat(20)
const SCANS = {
  [W_LOOK]: { status: 200, lines: [
    { t: 'chain', chain: 'base', targets: 3 },
    { t: 'read', chain: 'base', done: 3, of: 3, hits: [0, 2] },
    { t: 'holding', chain: 'base', address: T_REAL, state: 'original', symbol: 'NVDAc', name: 'NVIDIA', issuer: 'Coinbase', passport: `./?chain=base&address=${T_REAL}` },
    { t: 'holding', chain: 'base', address: T_FAKE, state: 'lookalike', imitates: 'NVDA', original: T_REAL, original_passport: 'javascript:alert(1)', report: `./impostors?chain=base&token=${T_FAKE}`, passport: `./?chain=base&address=${T_FAKE}` },
    { t: 'done', original: 1, lookalike: 1, unlisted: 0, unknown: 0, read: 3, unread: 0, unread_lookalikes: 0, chains: { base: { read: 3, held: 2, unread: 0 } } },
  ] },
  [W_BUSY]: { status: 200, lines: [
    { t: 'chain_error', chain: 'base', error: 'busy' },
    { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 0, unread: 0, chains: { base: { error: 'busy' } } },
  ] },
  [W_LIMIT]: { status: 429, body: { error: 'rate_limited' } },
  ['0x' + 'd4'.repeat(20)]: { status: 403, body: { error: 'forbidden' } },
  // The verdict's fail-closed branches (outside review of #637, 18.12): nothing not read is ever called clean or empty.
  [W_HALF]: { status: 200, lines: [ // both chains asked, Base read with nothing held, Robinhood Chain busy
    { t: 'chain', chain: 'base', targets: 3 }, { t: 'read', chain: 'base', done: 3, of: 3, hits: [] },
    { t: 'chain_error', chain: 'robinhood', error: 'busy' },
    { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 3, unread: 0, chains: { base: { read: 3, held: 0, unread: 0 }, robinhood: { error: 'busy' } } },
  ] },
  [W_UNREAD]: { status: 200, lines: [ // one chain, nothing held among what was read, two tokens that did not answer
    { t: 'chain', chain: 'base', targets: 5 },
    { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 3, unread: 2, unread_lookalikes: 1, chains: { base: { read: 3, held: 0, unread: 2 } } },
  ] },
  [W_CUT]: { status: 200, lines: [ // the stream ends before its summary
    { t: 'chain', chain: 'base', targets: 3 }, { t: 'read', chain: 'base', done: 3, of: 3, hits: [] },
  ] },
  [W_NOCOUNT]: { status: 200, lines: [ // a summary missing a count
    { t: 'chain', chain: 'base', targets: 3 }, { t: 'done', original: 0, lookalike: 0, unlisted: 0, read: 3, unread: 0, chains: { base: { read: 3, held: 0, unread: 0 } } },
  ] },
  [W_EMPTY]: { status: 200, lines: [ // read in full, nothing held
    { t: 'chain', chain: 'base', targets: 3 }, { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 3, unread: 0, chains: { base: { read: 3, held: 0, unread: 0 } } },
  ] },
  [W_NOUNREAD]: { status: 200, lines: [ // a summary with no unread count (an older server)
    { t: 'chain', chain: 'base', targets: 3 }, { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 3, chains: { base: { read: 3, held: 0, unread: 0 } } },
  ] },
  [W_ZEROCHAIN]: { status: 200, lines: [ // Robinhood Chain sent no error but read none of its contracts
    { t: 'chain', chain: 'base', targets: 3 }, { t: 'chain', chain: 'robinhood', targets: 4 }, { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 3, unread: 0, chains: { base: { read: 3, held: 0, unread: 0 }, robinhood: { read: 0, held: 0, unread: 0 } } },
  ] },
  [W_READZERO]: { status: 200, lines: [ // a complete summary that read nothing on either chain
    { t: 'chain', chain: 'base', targets: 0 }, { t: 'chain', chain: 'robinhood', targets: 0 }, { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 0, unread: 0, chains: { base: { read: 0, held: 0, unread: 0 }, robinhood: { read: 0, held: 0, unread: 0 } } },
  ] },
  // Outside review of #654, 18.12.
  [W_MISSCHAIN]: { status: 200, lines: [ // both chains announced, the summary names Base alone
    { t: 'chain', chain: 'base', targets: 3 }, { t: 'chain', chain: 'robinhood', targets: 4 },
    { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 3, unread: 0, chains: { base: { read: 3, held: 0, unread: 0 } } },
  ] },
  [W_CHAINUNREAD]: { status: 200, lines: [ // the chain says two did not answer, the total says none
    { t: 'chain', chain: 'base', targets: 5 },
    { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 3, unread: 0, chains: { base: { read: 3, held: 0, unread: 2 } } },
  ] },
  [W_HITSHORT]: { status: 200, lines: [ // a look-alike found, and a summary missing a count
    { t: 'chain', chain: 'base', targets: 3 },
    { t: 'holding', chain: 'base', address: T_FAKE, state: 'lookalike', imitates: 'NVDA', report: `./impostors?chain=base&token=${T_FAKE}` },
    { t: 'done', original: 0, lookalike: 1, unlisted: 0, read: 3, unread: 0, chains: { base: { read: 3, held: 1, unread: 0 } } },
  ] },
  [W_OLDCHAIN]: { status: 200, lines: [ // an older server: chain entries with no unread count
    { t: 'chain', chain: 'base', targets: 3 },
    { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 3, unread: 0, chains: { base: { read: 3, held: 0 } } },
  ] },
  [W_TOTALZERO]: { status: 200, lines: [ // the chain says it read its three, the summary's total says none: not an answer
    { t: 'chain', chain: 'base', targets: 3 }, { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 0, unread: 0, chains: { base: { read: 3, held: 0, unread: 0 } } },
  ] },
  // Read in full with nothing held, but the list behind it past its last successful read (round 18): not the whole answer.
  [W_STALELIST]: { status: 200, lines: [
    { t: 'chain', chain: 'base', targets: 3 }, { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 3, unread: 0, list_stale: 0, chains: { base: { targets: 3, read: 3, held: 0, unread: 0, list_stale: true } } },
  ] },
  // ...and one whose list changed during the scan, its holding said unknown for it.
  [W_CHANGED]: { status: 200, lines: [
    { t: 'chain', chain: 'base', targets: 3 },
    { t: 'holding', chain: 'base', address: T_REAL, state: 'unknown', reason: 'inventory_changed', passport: `./?chain=base&address=${T_REAL}` },
    { t: 'done', original: 0, lookalike: 0, unlisted: 0, unknown: 1, read: 3, unread: 0, list_stale: 0, chains: { base: { targets: 3, read: 3, held: 1, unread: 0, inventory_changed: true } } },
  ] },
  [W_CLEAN]: { status: 200, lines: [ // read in full, one original held
    { t: 'chain', chain: 'base', targets: 3 },
    { t: 'holding', chain: 'base', address: T_REAL, state: 'original', symbol: 'NVDAc', name: 'NVIDIA', issuer: 'Coinbase', passport: `./?chain=base&address=${T_REAL}` },
    { t: 'done', original: 1, lookalike: 0, unlisted: 0, unknown: 0, read: 3, unread: 0, chains: { base: { read: 3, held: 1, unread: 0 } } },
  ] },
}

// ── the browser, driven over the DevTools protocol ──────────────────────────────────────────────────────────────────
let profile = null, proc = null, ws = null, nextId = 1
const pending = new Map(), handlers = []
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-term-chrome-'))
  proc = spawn(BROWSER, [...CHROME_FLAGS, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', env: chromeEnv(profile), ...BROWSER_SPAWN })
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
// A run ended there or by a signal, with the browser still up, takes the browser and its helpers with it, and its profile
// and short /tmp scratch (apps/browser-teardown.mjs killOnExit). After dropBrowser this finds nothing left to do.
killOnExit(() => [proc, profile])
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
  check('the app serves the landing, and /widget its snippet', LANDING != null && /^<script src="[^"]+\/widget@1\.js" integrity="sha384-[A-Za-z0-9+/=]+"/.test(SNIPPET), SNIPPET.slice(0, 80))
  const launched = await launchBrowser({ launch: connect, cleanup: dropBrowser })
  if (launched.skipped && REQUIRED) throw new Error('the browser did not start, and the browser test is required: ' + (launched.error && launched.error.message))
  if (launched.skipped) { await dropBrowser(); await app.stop(); fs.rmSync(empty, { recursive: true, force: true }); console.log('\n0 passed, 0 failed'); process.exit(0) }
  if (!launched.ok) throw launched.error
  await send('Page.enable'); await send('Runtime.enable')
  const ua = (await js('navigator.userAgent')).replace(/HeadlessChrome/g, 'Chrome').replace(/Headless/gi, '')
  await send('Emulation.setUserAgentOverride', { userAgent: ua })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false })` })
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  // Every request is seen: the scans are answered from SCANS, the counter's beacons are kept and answered 204, the rest
  // of the loopback goes on, and nothing leaves it.
  const seen = [], scans = []
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  handlers.push((msg) => {
    if (msg.method !== 'Fetch.requestPaused') return
    const { requestId, request } = msg.params
    const u = new URL(request.url)
    seen.push({ url: request.url, method: request.method, body: request.postData || '' })
    const reply = (status, body, type) => send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: [{ name: 'content-type', value: type }], body: Buffer.from(body).toString('base64') }).catch(() => {})
    if (u.hostname !== '127.0.0.1') { send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' }).catch(() => {}); return }
    if (u.pathname.endsWith('/api/hit')) return reply(204, '', 'text/plain')
    if (u.pathname.endsWith('/api/scan') && request.method === 'POST') {
      let w = null; try { w = JSON.parse(request.postData || '{}').wallet } catch (_) {}
      scans.push(JSON.parse(request.postData || '{}'))
      const s = SCANS[w]
      if (!s) return reply(400, JSON.stringify({ error: 'unknown wallet in the stub' }), 'application/json')
      return s.lines ? reply(s.status, s.lines.map((l) => JSON.stringify(l)).join('\n') + '\n', 'application/x-ndjson') : reply(s.status, JSON.stringify(s.body), 'application/json')
    }
    send('Fetch.continueRequest', { requestId }).catch(() => {})
  })
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url: LANDING })
  if (!(await until(`document.readyState === 'complete' && !!document.querySelector('#prompt input')`))) throw new Error('the landing did not load')
  await sleep(400)
  const type = (text) => js(`(() => { const f = document.querySelector('#prompt'); f.querySelector('input').value = ${JSON.stringify(text)}; f.requestSubmit(); return document.querySelectorAll('#log .block').length })()`)
  const last = `(() => { const b = [...document.querySelectorAll('#log .block')].pop(); return b ? b.querySelector('.out') : null })()`
  const lastText = () => js(`(${last} || {}).innerText || ''`)
  const settle = async () => { await until(`(() => { const o = ${last}; return o && !o.querySelector('.typing') && o.children.length > 0 })()`, 15000); await sleep(60) }

  console.log('help')
  await type('help'); await settle()
  const help = await lastText()
  check('help names scan, widget and guides', /scan 0x…/.test(help) && /\bwidget\b/.test(help) && /\bguides\b/.test(help), help)
  check('...and still none of the hidden commands', !/sudo|cowsay|fortune|xyzzy|whoami/.test(help))

  console.log('scan')
  const before = scans.length
  await type('scan 0x123'); await settle()
  check('a bad address gets a clear line and asks nothing of the server', /That is not a wallet address/.test(await lastText()) && scans.length === before)
  await type('scan'); await settle()
  check('scan alone asks for the wallet', /Give the wallet to scan/.test(await lastText()) && scans.length === before)
  await type('scan ' + W_LOOK); await settle()
  const look = await lastText()
  check('scan 0x… sends the wallet to api/scan in the body, for both chains by default', scans.length === before + 1 && scans[scans.length - 1].wallet === W_LOOK && scans[scans.length - 1].chain === 'both', JSON.stringify(scans[scans.length - 1]))
  check('...and draws the verdict, each holding and its chain', /A look-alike is in this wallet/.test(look) && /NVDAc/.test(look) && /original, on Coinbase's list/.test(look) && /imitates NVDA/.test(look) && /Base/.test(look), look)
  const hrefs = await js(`[...(${last}).querySelectorAll('a')].map((a) => a.getAttribute('href'))`)
  check('...with the server\'s links, a link to /scan for the full view, and no link the server named that is not a page of the site', hrefs.includes('scan') && hrefs.includes(`./impostors?chain=base&token=${T_FAKE}`) && hrefs.includes(`./?chain=base&address=${T_REAL}`) && !hrefs.some((h) => /^javascript:/i.test(h || '')), JSON.stringify(hrefs))
  await type('scan ' + W_BUSY + ' base'); await settle()
  const busy = await lastText()
  check('a busy chain gets a clear line, and nothing is called clean', /Base was not scanned: the chain reader is busy; try again in a minute/.test(busy) && /We could not scan right now/.test(busy) && scans[scans.length - 1].chain === 'base', busy)
  await type('scan ' + W_LIMIT); await settle()
  check('a refused scan (past the free minute) gets a clear line', /A few scans a minute are free, and this one is past them/.test(await lastText()))
  await type('scan 0x' + 'd4'.repeat(20)); await settle()
  check('a route of ours that refuses (403) is not available right now, not a connection that failed', /The scan is not available right now; try again later/.test(await lastText()))
  await type('scan ' + W_LOOK + ' mars'); await settle()
  check('an unknown chain after the wallet is refused here, not sent', /That is not a wallet address/.test(await lastText()) && scans.length === before + 4)

  console.log('scan: nothing not read is called clean')
  const verdictOf = () => js(`(() => { const o = ${last}; const l = o && o.querySelector('.line'); return l ? l.innerText : '' })()`)
  await type('scan ' + W_HALF); await settle()
  const half = await lastText(), halfV = await verdictOf()
  check('one of two chains busy: not the whole answer, never "no tokenized stocks here"', /Not the whole answer/.test(halfV) && !/No tokenized stocks here/.test(half) && /Robinhood Chain was not scanned: the chain reader is busy/.test(half), halfV + ' | ' + half)
  await type('scan ' + W_UNREAD); await settle()
  const unread = await lastText(), unreadV = await verdictOf()
  check('tokens that did not answer: not the whole answer, and the line says a flagged look-alike may be among them', /Not the whole answer/.test(unreadV) && !/No tokenized stocks here/.test(unread) && /2 tokens did not answer the chain read/.test(unread) && /A look-alike we flagged is among them/.test(unread), unreadV + ' | ' + unread)
  await type('scan ' + W_CUT); await settle()
  check('a stream that ends before its summary: we could not scan, nothing is called clean', /We could not scan right now\. Nothing was read/.test(await verdictOf()) && !/No tokenized stocks here|Everything here is original/.test(await lastText()), await lastText())
  await type('scan ' + W_NOCOUNT); await settle()
  check('a summary missing a count: we could not scan, not "no tokenized stocks here"', /We could not scan right now/.test(await verdictOf()) && !/No tokenized stocks here/.test(await lastText()), await lastText())
  await type('scan ' + W_NOUNREAD); await settle()
  check('a summary with no unread count: we could not scan, never called clean', /We could not scan right now/.test(await verdictOf()) && !/No tokenized stocks here/.test(await lastText()), await lastText())
  await type('scan ' + W_ZEROCHAIN); await settle()
  const zc = await lastText(), zcV = await verdictOf()
  check('a chain that read none of its contracts is not named as scanned: not the whole answer', /Not the whole answer/.test(zcV) && !/No tokenized stocks here/.test(zc) && /Read 3 contracts on Base at one block/.test(zc) && !/on Base and Robinhood Chain/.test(zc), zcV + ' | ' + zc)
  await type('scan ' + W_READZERO); await settle()
  check('a complete summary that read nothing: we could not scan, not "none of the 0"', /We could not scan right now\. Nothing was read/.test(await verdictOf()) && !/none of the 0/.test(await lastText()), await lastText())
  await type('scan ' + W_MISSCHAIN); await settle()
  const mc = await lastText()
  check('a chain its own line announced and the summary left out: not the whole answer, never "no tokenized stocks here"', /Not the whole answer/.test(await verdictOf()) && !/No tokenized stocks here/.test(mc), mc)
  await type('scan ' + W_CHAINUNREAD); await settle()
  check('a chain that says tokens did not answer while the total says none: not the whole answer', /Not the whole answer/.test(await verdictOf()) && !/No tokenized stocks here/.test(await lastText()), await lastText())
  await type('scan ' + W_HITSHORT); await settle()
  check('a look-alike found outranks a summary that came back incomplete: the hit is said, never hidden', /A look-alike is in this wallet/.test(await verdictOf()), await lastText())
  await type('scan ' + W_OLDCHAIN); await settle()
  check('chain entries with no unread count, three read: incomplete, never "nothing was read"', /the answer came back incomplete/.test(await verdictOf()) && !/Nothing was read/.test(await lastText()), await lastText())
  await type('scan ' + W_TOTALZERO); await settle()
  check('a summary whose total read is none: we could not scan, whatever a chain says', /We could not scan right now\. Nothing was read/.test(await verdictOf()) && !/No tokenized stocks here/.test(await lastText()), await lastText())
  await type('scan ' + W_EMPTY); await settle()
  check('read in full with nothing held: no tokenized stocks here, with what was read', /^No tokenized stocks here: none of the 3 stock tokens and look-alikes we know on Base\./.test(await verdictOf()), await verdictOf())
  await type('scan ' + W_STALELIST); await settle()
  const sl = await lastText(), slV = await verdictOf()
  check('a list past its last successful read: not the whole answer, why said, never "no tokenized stocks here"', /Not the whole answer/.test(slV) && !/No tokenized stocks here/.test(sl) && /The issuer list on Base is past its last successful read, not current/.test(sl), slV + ' | ' + sl)
  await type('scan ' + W_CHANGED); await settle()
  const ch = await lastText(), chV = await verdictOf()
  check('a list changed during the scan: not the whole answer, why said, the holding unknown for it', /Not the whole answer/.test(chV) && !/Nothing we can vouch for|No tokenized stocks here/.test(chV) && /The issuer list on Base changed during the scan/.test(ch) && /the issuer's list changed during the scan, scan again/.test(ch), chV + ' | ' + ch)
  await type('scan ' + W_CLEAN); await settle()
  check('read in full with one original held: everything here is original', /^Everything here is original: 1 tokenized stock, each on its issuer's own list\./.test(await verdictOf()), await verdictOf())

  console.log('widget')
  await type('widget'); await settle()
  const code = await js(`((${last}).querySelector('.embed-code code') || {}).textContent || ''`)
  check('widget prints the snippet /widget shows first, exactly: its pinned version and SRI hash', code.length > 0 && code === SNIPPET, code.slice(0, 120))
  check('...and links to /widget', (await js(`[...(${last}).querySelectorAll('a')].map((a) => a.getAttribute('href'))`)).includes('widget'))

  console.log('guides')
  await type('guides'); await settle()
  const links = await js(`[...(${last}).querySelectorAll('.field a')].map((a) => [a.getAttribute('href'), a.textContent])`)
  check('guides lists every guide in GUIDES, by its question, with its link', links.length === GUIDES.length && GUIDES.length >= 6 && GUIDES.every((g, i) => links[i][0] === 'guides/' + g.slug && links[i][1] === g.h1), JSON.stringify(links))

  console.log('what the counter and the page are told')
  await sleep(500)
  const wallets = Object.keys(SCANS).map((w) => w.slice(2).toLowerCase())
  const carries = (r) => { const t = (decodeURIComponent(r.url) + ' ' + r.body).toLowerCase(); return wallets.some((w) => t.includes(w)) }
  const hits = seen.filter((r) => /\/api\/hit\?/.test(r.url))
  const acts = hits.map((r) => new URL(r.url).searchParams).filter((q) => q.get('k') === 'act').map((q) => q.get('x') + ':' + q.get('v'))
  check('the counter is told the kinds scan, widget and guides, and nothing more about a scan', acts.filter((a) => a === 'command:scan').length === 23 && acts.includes('command:widget') && acts.includes('command:guides') && !acts.some((a) => a.startsWith('scan:')), JSON.stringify(acts))
  check('no beacon carries a wallet', hits.length > 0 && !hits.some(carries), JSON.stringify(hits.filter(carries).map((r) => r.url)))
  check('...nor any request but the scan\'s own POST body', !seen.filter((r) => !(r.method === 'POST' && /\/api\/scan$/.test(new URL(r.url).pathname))).some(carries) && seen.filter((r) => r.method === 'POST' && /\/api\/scan$/.test(new URL(r.url).pathname)).every((r) => !wallets.some((w) => r.url.toLowerCase().includes(w))), JSON.stringify(seen.filter(carries).map((r) => r.method + ' ' + r.url)))
  const href = String(await js('location.href')).toLowerCase()
  check('...nor the page\'s address', !wallets.some((w) => href.includes(w)), href)
} catch (e) {
  check('the browser run', false, e && e.message)
} finally {
  await dropBrowser()
  await app.stop()
  try { fs.rmSync(empty, { recursive: true, force: true }) } catch (_) {}
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
