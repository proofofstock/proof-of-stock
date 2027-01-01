// apps/layout-overflow-browser.test.mjs: nothing on the landing or the docs is wider than the screen, at 320, 360, 375, 390, 768,
// 1024, 1280, 1440 and 1920 px (owner, 09.12: the connect box "looks very bad on mobile and breaks the layout", its lines cut off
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
import { answer, rule, FAKE, TOKEN, REAL, NOW } from './terminal-next.fixture.mjs'
import { launchBrowser, CHROME_FLAGS } from './demo-browser-launch.mjs'
import { chromeEnv, closeBrowser } from './browser-teardown.mjs'
import { ledgerAnswer } from './landing-ledger.fixture.mjs'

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
// POS_BROWSER_TEST=off: no browser here, whatever is installed (the deploy gate on the host, scripts/deploy.sh).
const BROWSER = process.env.POS_BROWSER_TEST === 'off' ? null : CANDIDATES.find((p) => { try { return fs.statSync(p).isFile() } catch (_) { return false } })
if (!BROWSER || typeof WebSocket !== 'function') {
  const why = !BROWSER ? (process.env.POS_BROWSER_TEST === 'off' ? 'POS_BROWSER_TEST=off' : 'no Chrome, Edge or Chromium found (set CHROME_BIN)') : 'this Node has no WebSocket'
  if (process.env.POS_BROWSER_TEST === 'required') { console.log('  FAIL ' + why); process.exit(1) }
  console.log(`  SKIP the browser test: ${why}\n\n0 passed, 0 failed`)
  process.exit(0)
}

const WIDTHS = [320, 360, 375, 390, 768, 1024, 1280, 1440, 1920]

// ── the app, on the loopback, with no network of its own ────────────────────────────────────────────────────────────
const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-overflow-'))
// The landing's hero card and the picture page's side-by-side (/compare-card; the home cut, owner 24.12, took it off the
// landing) hold a live answer here (16.12: the table and the proof must fit a 390 px phone, and so must the card): a
// synthetic one, with wide numbers and a long command, so the widest the block gets is what is measured.
const WIDE = ledgerAnswer({
  amount_in: { usd: 1000000, asset: 'USDC' },
  quote: { ...ledgerAnswer().quote, tokens_out: 12345.6789, effective_price_usd: 81003.25 },
  sizes: { ...ledgerAnswer().sizes, requested_usd: 1000000, max_fit_usd: 25000000 },
  verdict: { ...ledgerAnswer().verdict, list_proof: { ...ledgerAnswer().verdict.list_proof, reproduce: 'curl -fsS https://issuer.example/' + 'a'.repeat(140) + ' | jq -r .tokens[] | sort | sha256sum', reproduce_unavailable: null } },
})
const app = createStocksWeb({ listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null,
  example: { enabled: true, run: async () => ({ status: 200, body: WIDE }) } })
const { port } = await app.start(0, '127.0.0.1')
const ORIGIN = `http://127.0.0.1:${port}`
const found = async (paths, marker) => {
  for (const p of paths) { const r = await fetch(ORIGIN + p, { headers: { accept: 'text/html' } }); if (r.status === 200 && marker.test(await r.text())) return ORIGIN + p }
  return null
}
const PAGES = [
  { name: 'the landing', url: await found(['/stocks/', '/'], /id="mcp-json"/), ready: `!!document.getElementById('mcp-json') && !!document.querySelector('#hero-ev:not(.ev-none) time')`, connect: true },
  { name: 'the docs home', url: await found(['/stocks/docs/', '/docs/'], /class="cats"/), ready: `!!document.querySelector('.cats')` },
  { name: 'a docs page with code', url: await found(['/stocks/docs/tutorials/connect-an-agent.md', '/docs/tutorials/connect-an-agent.md'], /<pre/), ready: `!!document.querySelector('main pre')` },
]

// ── the browser, driven over the DevTools protocol ──────────────────────────────────────────────────────────────────
let profile = null, proc = null, ws = null, nextId = 1
const pending = new Map(), handlers = []
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-overflow-chrome-'))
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
  // The first view starts the example's ask and does not wait; a later one carries the answer.
  let liveLedger = false
  for (let i = 0; i < 50 && PAGES[0].url && !liveLedger; i++) { liveLedger = (await (await fetch(PAGES[0].url)).text()).includes('<aside class="ev" id="hero-ev"'); if (!liveLedger) await sleep(50) }
  check('the landing carries a live answer in its hero card, so the widths below measure the instrument too', liveLedger)
  const CARD_PAGE = await found(['/stocks/compare-card', '/compare-card'], /<span class="cmp-live">Live<\/span>/)
  check('the picture page carries the side-by-side with the same answer', CARD_PAGE != null)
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

  // The hero card at 390 px with its Proof open: the list's whole hash wraps inside the card and the screen, and a
  // keyboard opens it.
  if (PAGES[0].url) {
    console.log('the hero card at 390 px, Proof open')
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 900, deviceScaleFactor: 1, mobile: true })
    await send('Page.navigate', { url: PAGES[0].url })
    await until(`document.readyState === 'complete' && !!document.querySelector('#hero-ev details.ev-proof')`)
    check('the card\'s Proof starts closed', await js(`!document.querySelector('#hero-ev details.ev-proof').open`))
    await js(`document.querySelector('#hero-ev details.ev-proof > summary').focus(); true`)
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    await sleep(100)
    check('...and opens on Enter from the keyboard', await js(`document.querySelector('#hero-ev details.ev-proof').open === true`))
    const m = await js(MEASURE)
    check('...open, the page is still as wide as the screen and nothing is past its edges', m.inner === 390 && m.scrollWidth <= 390 && m.n === 0, JSON.stringify(m))
    const cut = await js(`(() => { const box = document.getElementById('hero-ev'); const L = box.getBoundingClientRect(); return [...box.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > L.right + 1 || r.left < L.left - 1) }).slice(0, 5).map((e) => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right) + '/' + Math.round(L.right)) })()`)
    check('...and nothing in the hero\'s card runs past its own edge, where it would be cut', cut.length === 0, cut.join(', '))
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    await sleep(50)
    check('under reduced motion the card\'s Live dot stands still', (await js(`getComputedStyle(document.querySelector('#hero-ev .ev-live'), '::before').animationName`)) === 'none')
    await send('Emulation.setEmulatedMedia', { features: [] })
  }

  // The terminal's card at 390 px, at its widest: the issuer's token with the unknown-multiplier line, and a look-alike
  // whose own name is one long word. The site's answers are put in before the page's scripts.
  if (PAGES[0].url) {
    console.log('the terminal\'s card at 390 px')
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 900, deviceScaleFactor: 1, mobile: true })
    const cards = [
      ['the issuer\'s token with the multiplier line', TOKEN, answer({ rules: [rule('multiplier_not_pending', null, { reason: 'no_source', evidence: { multiplier: null } })] }), /Multiplier unknown/],
      ['a look-alike with the longest name', '0x' + 'a1'.repeat(10) + 'ff'.repeat(10), answer({ rules: FAKE, token: '0x' + 'a1'.repeat(10) + 'ff'.repeat(10), symbol: null }), /calls itself W{24}/],
    ]
    for (const [name, address, said, mark] of cards) {
      const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
        const real = window.fetch.bind(window), from = performance.now()
        Date.now = () => ${NOW} + Math.round(performance.now() - from)
        const give = (b) => Promise.resolve(new Response(JSON.stringify(b), { status: 200 }))
        window.fetch = (u, o) => { const s = String(u)
          if (s.startsWith('api/terminal_check')) return give(${JSON.stringify(said)})
          if (s.startsWith('api/passport')) return give({ identity: { symbol: 'W'.repeat(64) }, issuer_factory: { created: false, checked_to_block: 123456789 }, impostor_listing: { first_seen_at: '2026-11-08T10:00:00Z' } })
          if (s.startsWith('verify?')) return give({ listed: ${JSON.stringify(address)} === ${JSON.stringify(TOKEN)}, name: 'W'.repeat(64), symbol: 'EXAc', issuer: 'coinbase', coverage_verdict: 'definite', checked_issuers: ['coinbase'], impostor: null, issuer_like_address: null })
          return real(u, o) }
      })()` })
      await send('Page.navigate', { url: 'about:blank' })
      await send('Page.navigate', { url: `${PAGES[0].url}?chain=base&address=${address}` })
      const ok = await until(`document.readyState === 'complete' && ${mark}.test(document.querySelector('#tn-out')?.innerText ?? '')`)
      check(`the card of ${name} is drawn at 390`, ok, ok ? '' : String(await js(`document.querySelector('#tn-out')?.innerText`)).slice(0, 300))
      await sleep(150)
      const m = await js(MEASURE)
      const cut = await js(`(() => [...document.querySelectorAll('#tn-out .tn-head, #tn-out .tn-card, #tn-out .tn-vs, #tn-out .tn-act')].flatMap((box) => { const L = box.getBoundingClientRect(); return [...box.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > L.right + 1 || r.left < L.left - 1) }).map((e) => e.tagName.toLowerCase() + '.' + e.className) }).slice(0, 8))()`)
      check(`...${name}: nothing past the screen or its own box`, m.inner === 390 && m.scrollWidth <= 390 && m.n === 0 && cut.length === 0, JSON.stringify({ m, cut }))
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
    }
  }

  // The side-by-side left the landing with the home cut (owner, 24.12): no reader meets it on a phone any more, only the
  // picture page, a fixed 1200 px frame a renderer photographs (scripts/og/render-card.sh). There, with the widest answer,
  // the page is no wider than its frame and nothing in the table runs past the table's rounded edge, where it would be cut.
  // (Its chips and proof are the renderer's, held in apps/landing-dry-run.test.mjs; the card's Proof is held above.)
  if (CARD_PAGE) {
    console.log('the side-by-side on the picture page')
    await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 675, deviceScaleFactor: 1, mobile: false })
    await send('Page.navigate', { url: CARD_PAGE })
    await until(`document.readyState === 'complete' && !!document.querySelector('.cmp-live')`)
    const m = await js(MEASURE)
    check('the picture page is as wide as its frame, nothing past its edges', m.inner === 1200 && m.scrollWidth <= 1200 && m.n === 0, JSON.stringify(m))
    const box = await js(`(() => { const r = document.getElementById('dry-live').getBoundingClientRect(); return { l: r.left, r: r.right, w: document.documentElement.clientWidth } })()`)
    check('...and the side-by-side itself sits inside it', box.l >= 0 && box.r <= box.w, JSON.stringify(box))
    const cut = await js(`(() => { const box = document.querySelector('.cmp-vs'); const L = box.getBoundingClientRect(); return [...box.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > L.right + 1 || r.left < L.left - 1) }).slice(0, 5).map((e) => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right) + '/' + Math.round(L.right)) })()`)
    check('...and nothing in the table runs past its own edge, where it would be cut', cut.length === 0, cut.join(', '))
  }

  // The copy buttons take the whole text, URL and all, though the URL now stands on a line of its own.
  if (PAGES[0].url) {
    await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 900, deviceScaleFactor: 1, mobile: true })
    await send('Page.navigate', { url: PAGES[0].url })
    await until(`document.readyState === 'complete' && !!document.getElementById('mcp-json')`)
    const t = await js(`(() => { const x = (id) => document.getElementById(id).textContent; return { url: x('mcp-url'), cc: x('mcp-cc'), gpt: x('mcp-gpt-url'), json: x('mcp-json') } })()`)
    check('the Claude Code block copies one line: the command, a space, the URL', /^https?:\/\/\S+\/mcp$/.test(t.url) && t.cc === 'claude mcp add --transport http proofofstock ' + t.url && !t.cc.includes('\n'), JSON.stringify(t.cc))
    check('the Claude desktop and ChatGPT buttons copy the URL alone', /data-copy="mcp-url">copy URL/.test(await js('document.querySelector(".ctab-claude").innerHTML')) && t.gpt === t.url)
    // The client tabs (23.12) on a phone: CSS alone, so a tap on a label shows its panel and hides the one before.
    const shown = `(() => ['claude', 'gpt', 'cursor', 'code'].filter((k) => getComputedStyle(document.querySelector('.ctab-' + k)).display !== 'none'))()`
    const first = await js(shown)
    await js(`document.querySelector('label[for="ct-gpt"]').click(); true`)
    const afterGpt = await js(shown)
    await js(`document.querySelector('label[for="ct-code"]').click(); true`)
    const afterCode = await js(shown)
    const tabsFit = await js(`(() => { const l = document.querySelector('.ctab-list').getBoundingClientRect(); return l.right <= innerWidth && l.left >= 0 })()`)
    check('at 320 px the client tabs fit the screen, Claude shows first, and a tap on a tab shows its panel alone', tabsFit && first.join() === 'claude' && afterGpt.join() === 'gpt' && afterCode.join() === 'code', JSON.stringify({ tabsFit, first, afterGpt, afterCode }))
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
