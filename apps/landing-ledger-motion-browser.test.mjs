// apps/landing-ledger-motion-browser.test.mjs: the landing's "$100 of NVDAc on Base" block in motion, in a real browser, at
// 390 and 1280 px (owner, 16.12: "I saw no animation"). apps/stocks-web/motion.js plays it once, when it scrolls
// into view. This holds:
//   - the figures in the page are the answer's from the first paint, and at every frame each one seen is the answer's
//     whole text: nothing counts up (outside review, 23.12: mid-count the dollars back read as a loss that was not there);
//   - it plays: the rows with a short stagger, then our marks one by one; every keyframe is transform or opacity (the
//     pay / get / sell-back row it once played is the hero's card alone since 23.12, owner: shown twice it read as a
//     repeat);
//   - nothing moves the layout: no layout shift is reported, and every box ends where it started;
//   - under prefers-reduced-motion nothing plays and the final state shows at once;
//   - a fresh answer (a new time) takes the old one's place, its figures whole at once, and the hero's card with it.
// A headless Chrome (or Edge, or Chromium) loads the app on the loopback, as apps/layout-overflow-browser.test.mjs does;
// every request off the loopback is failed before it is sent. With no browser the suite says SKIP and passes, unless
// POS_BROWSER_TEST=required.
//
// Run: node apps/landing-ledger-motion-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createStocksWeb } from './stocks-web.mjs'
import { ledgerHtml } from './stocks-dry-run.mjs'
import { launchBrowser, CHROME_FLAGS } from './demo-browser-launch.mjs'
import { chromeEnv, closeBrowser } from './browser-teardown.mjs'
import { ledgerAnswer } from './landing-ledger.fixture.mjs'
import { heroCardHtml } from './stocks-hero-card.mjs'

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

// ── the app, on the loopback, with no network of its own, holding a synthetic answer ────────────────────────────────
const ANSWER = ledgerAnswer()
const PRICE = '$218.96', BACK = '$99.42'
// The fresh answer: a new time and a new token amount.
const FRESH = ledgerAnswer({ generated_at: '2030-01-02T03:14:06.000Z', quote: { ...ANSWER.quote, tokens_out: 0.4612 } })
const GET2 = '0.4612'
const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-motion-b-'))
const app = createStocksWeb({ listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null,
  example: { enabled: true, run: async () => ({ status: 200, body: ANSWER }) } })
const { port } = await app.start(0, '127.0.0.1')
const ORIGIN = `http://127.0.0.1:${port}`
let LANDING = null
for (const p of ['/stocks/', '/']) { const r = await fetch(ORIGIN + p, { headers: { accept: 'text/html' } }); if (r.status === 200 && /id="dry-live"/.test(await r.text())) { LANDING = ORIGIN + p; break } }

// ── the browser, driven over the DevTools protocol ──────────────────────────────────────────────────────────────────
let profile = null, proc = null, ws = null, nextId = 1
const pending = new Map(), handlers = []
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-motion-chrome-'))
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

// Before the page's own scripts: every Web Animation the page starts is noted (its target, keyframe properties and
// delay), and every layout shift is summed.
const SPY = `(() => {
  window.__anims = []; window.__cls = 0; window.__shifts = []
  const orig = Element.prototype.animate
  Element.prototype.animate = function (frames, opts) {
    const props = [...new Set((Array.isArray(frames) ? frames : []).flatMap((f) => Object.keys(f)))]
    window.__anims.push({ el: (this.className && typeof this.className === 'string' ? this.className : this.tagName), tag: this.tagName, props, delay: (opts && opts.delay) || 0, at: performance.now() })
    return orig.call(this, frames, opts)
  }
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) { window.__cls += e.value; window.__shifts.push(e.value) } }).observe({ type: 'layout-shift', buffered: true })
  } catch (_) {}
})()`
// Where every box of the block is laid out, against the page: its layout box (offset*), which a transform does not move,
// so a box caught mid-animation is measured where the layout put it. Any change is the layout moving.
const BOXES = `(() => [...document.querySelectorAll('#dry-live .cmp-asked, #dry-live .cmp-vs tbody tr, #dry-live .cmp-m, #dry-live .cmp-w')].map((e) => { let x = 0, y = 0; for (let p = e; p; p = p.offsetParent) { x += p.offsetLeft; y += p.offsetTop } return [x, y, e.offsetWidth, e.offsetHeight].join(',') }))()`
// Our answer in a row of the table, as written.
const US = (q) => `(() => { const r = [...document.querySelectorAll('#dry-live .cmp-vs tbody tr')].find((tr) => tr.querySelector('th').textContent === ${JSON.stringify(q)}); return r ? r.querySelector('.cmp-us').innerText.replace(/\\s+/g, ' ').trim() : null })()`
const TABLE = `(() => { const t = document.querySelector('#dry-live .cmp-vs'); return t })()`
const SHOW = `document.querySelector('#dry-live .cmp-vs').scrollIntoView({ block: 'start' }); true`
const figures = async () => [await js(US('What price would I get?')), await js(US('Can I sell it back?'))]
const FIGS = JSON.stringify([`✓${PRICE} each`, `✓${BACK} back`])

let fresh = false
try {
  check('the app serves the landing with the block in it', LANDING != null)
  let live = false
  for (let i = 0; i < 50 && LANDING && !live; i++) { live = (await (await fetch(LANDING)).text()).includes('<span class="cmp-live">Live</span>'); if (!live) await sleep(50) }
  check('the landing carries a live answer, so there are figures to show', live)
  const launched = await launchBrowser({ launch: connect, cleanup: dropBrowser })
  if (launched.skipped && process.env.POS_BROWSER_TEST === 'required') throw new Error('the browser did not start, and POS_BROWSER_TEST=required: ' + (launched.error && launched.error.message))
  if (launched.skipped) { await dropBrowser(); await app.stop(); fs.rmSync(empty, { recursive: true, force: true }); console.log('\n0 passed, 0 failed'); process.exit(0) }
  if (!launched.ok) throw launched.error
  await send('Page.enable'); await send('Runtime.enable')
  await send('Page.addScriptToEvaluateOnNewDocument', { source: SPY })
  // motion.js holds nothing for a program: a headless browser names itself in its user agent and in
  // navigator.webdriver, so the reader's path is driven with a desktop Chrome's name and webdriver hidden.
  await send('Emulation.setUserAgentOverride', { userAgent: (await js('navigator.userAgent')).replace(/HeadlessChrome/g, 'Chrome') })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false })` })
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  handlers.push((msg) => {
    if (msg.method !== 'Fetch.requestPaused') return
    const u = new URL(msg.params.request.url)
    if (u.hostname !== '127.0.0.1') { send('Fetch.failRequest', { requestId: msg.params.requestId, errorReason: 'InternetDisconnected' }).catch(() => {}); return }
    // The fresh answer, once the test says it has arrived: the same block the server would give for it.
    if (fresh && u.pathname.endsWith('/live-example')) {
      send('Fetch.fulfillRequest', { requestId: msg.params.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'text/html; charset=utf-8' }, { name: 'cache-control', value: 'no-store' }], body: Buffer.from(ledgerHtml(FRESH) + '\n' + heroCardHtml(FRESH)).toString('base64') }).catch(() => {})
      return
    }
    send('Fetch.continueRequest', { requestId: msg.params.requestId }).catch(() => {})
  })

  for (const w of [390, 1280]) {
    console.log(`${w} px`)
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: w < 768 })
    await send('Page.navigate', { url: LANDING })
    if (!(await until(`document.readyState === 'complete' && !!document.querySelector('#dry-live .cmp-live')`))) { check(`${w}: the landing loads`, false); continue }
    await sleep(100)
    check(`${w}: far below the screen the block is not held (a program that never scrolls sees it), its figures already the answer's`, !(await js(`document.getElementById('dry-live').classList.contains('cmp-wait-table')`)) && JSON.stringify(await figures()) === FIGS && (await js('window.__anims.filter((a) => !a.el.split(" ").includes("sec")).length')) === 0, JSON.stringify(await figures()))
    check(`${w}: the block has no pay / get / sell-back row: those figures are the hero card's alone`, await js(`!document.querySelector('#dry-live .cmp-step, #dry-live .cmp-flow, #dry-live .cmp-hero') && !!document.querySelector('#hero-ev dl')`))
    await js(`(() => { const h = ${TABLE}; scrollTo(0, h.getBoundingClientRect().top + scrollY - innerHeight * 1.05); return true })()`)
    await sleep(200)
    // (the section around it may already be rising in: only the block's own animations count here)
    const own = `window.__anims.filter((a) => !a.el.split(' ').includes('sec')).length`
    check(`${w}: just below the screen it waits, held unseen, nothing of it played yet`, (await js(`document.getElementById('dry-live').classList.contains('cmp-wait-table')`)) && (await js(own)) === 0, String(await js(own)))
    // The site's fonts are loaded first, so a font swapping in is not taken for the animation moving the layout.
    await js(`Promise.all([...document.fonts].map((f) => f.load().catch(() => null))).then(() => document.fonts.ready).then(() => true)`)
    const start = await js(BOXES)
    await js(SHOW)
    await sleep(300)
    check(`${w}: it plays when scrolled to, and mid-way each figure in it is already the answer's`, (await js(own)) > 0 && JSON.stringify(await figures()) === FIGS, JSON.stringify(await figures()))
    await sleep(1800)
    const anims = (await js('window.__anims')).filter((a) => !a.el.split(' ').includes('sec'))
    const props = [...new Set(anims.flatMap((a) => a.props))].sort()
    check(`${w}: every keyframe moves transform or opacity, nothing else`, anims.length > 10 && props.every((p) => ['offset', 'opacity', 'transform', 'easing'].includes(p)), props.join())
    const rows = anims.filter((a) => a.tag === 'TR').map((a) => a.delay)
    const marks = anims.filter((a) => a.el.split(' ').includes('cmp-m')).map((a) => a.delay)
    check(`${w}: the rows come in one after another, about 60 ms apart`, rows.length === 7 && rows.every((d, i) => d === i * 60), rows.join())
    check(`${w}: then our marks pop in, one by one, after the rows`, marks.length >= 6 && marks.every((d, i) => d > rows[rows.length - 1] && (i === 0 || d > marks[i - 1])), marks.join())
    const end = await js(BOXES)
    const cls = await js('window.__cls')
    check(`${w}: no layout shift at all (CLS 0)`, cls === 0, String(cls) + ' ' + JSON.stringify(await js('window.__shifts')))
    check(`${w}: every box of the block ends where it started`, start.length > 20 && JSON.stringify(start) === JSON.stringify(end), start.filter((b, i) => b !== end[i]).slice(0, 5).join(' | ') + ' → ' + end.filter((b, i) => b !== start[i]).slice(0, 5).join(' | '))
    check(`${w}: it ends on the page as written: nothing held unseen`, await js(`!document.querySelector('.cmp-wait-table') && [...document.querySelectorAll('#dry-live .cmp-vs tbody tr, #dry-live .cmp-m')].every((e) => getComputedStyle(e).opacity === '1' || e.classList.contains('cmp-m-none'))`) && JSON.stringify(await figures()) === FIGS)
  }

  console.log('reduced motion')
  for (const w of [390, 1280]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: w < 768 })
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    await send('Page.navigate', { url: LANDING })
    await until(`document.readyState === 'complete' && !!document.querySelector('#dry-live .cmp-live')`)
    await sleep(100)
    await js(SHOW)
    await sleep(80)
    const s = await js(`(() => ({ anims: window.__anims.length, waiting: !!document.querySelector('.cmp-wait-table'), op: [...document.querySelectorAll('#dry-live .cmp-vs tbody tr')].map((e) => getComputedStyle(e).opacity).filter((o) => o !== '1').length, dot: getComputedStyle(document.querySelector('.cmp-live'), '::before').animationName }))()`)
    check(`${w}: under reduced motion nothing plays and the final values show at once`, s.anims === 0 && !s.waiting && s.op === 0 && s.dot === 'none' && JSON.stringify(await figures()) === FIGS, JSON.stringify(s))
  }
  await send('Emulation.setEmulatedMedia', { features: [] })

  console.log('a fresh answer')
  {
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await send('Page.navigate', { url: LANDING })
    await until(`document.readyState === 'complete' && !!document.querySelector('#dry-live .cmp-live')`)
    await js(SHOW)
    await sleep(2800)
    await js(`window.__anims = []; true`)
    const before = await js(`document.querySelector('#dry-live .cmp-when time').getAttribute('datetime')`)
    fresh = true
    // The page asks again only after its interval; move its clock on, then bring the tab back to the front.
    await js(`(() => { const now = Date.now.bind(Date); Date.now = () => now() + 10 * 60e3; document.dispatchEvent(new Event('visibilitychange')); return true })()`)
    const swapped = await until(`document.querySelector('#dry-live .cmp-when time').getAttribute('datetime') !== ${JSON.stringify(before)}`, 5000)
    await sleep(120)
    check('a new time puts the fresh block in, its figures the new answer\'s at once', swapped && (await js(`document.getElementById('dry-live').textContent.includes('${GET2}')`)) && JSON.stringify(await figures()) === FIGS)
    check('...with nothing laid over a figure and nothing played for it', (await js(`!document.querySelector('.cmp-roll, .cmp-glow, .cmp-rolling')`)) && (await js('window.__anims')).length === 0)
    // Outside review of #746: the hero's card comes with the fresh block, and goes stale on its own if none follows.
    const card = await js(`(() => { const c = document.getElementById('hero-ev'); return c ? { n: document.querySelectorAll('#hero-ev').length, t: c.querySelector('time').getAttribute('datetime'), stale: c.classList.contains('ev-stale'), live: getComputedStyle(c.querySelector('.ev-live')).display, old: getComputedStyle(c.querySelector('.ev-old')).display, until: c.getAttribute('data-stale'), get: c.textContent.includes('${GET2} NVDAc') } : null })()`)
    check('the hero card is the fresh answer\'s too, once, called live, with the new figure', !!card && card.n === 1 && card.t === FRESH.generated_at && !card.stale && card.live !== 'none' && card.old === 'none' && card.get, JSON.stringify(card))
    await js(`(() => { const until = Date.parse(document.getElementById('hero-ev').getAttribute('data-stale')); Date.now = () => until + 1000; return true })()`)
    const went = await until(`document.getElementById('hero-ev').classList.contains('ev-stale')`, 17000)
    const st = await js(`(() => { const c = document.getElementById('hero-ev'); return { live: getComputedStyle(c.querySelector('.ev-live')).display, old: getComputedStyle(c.querySelector('.ev-old')).display, o: getComputedStyle(c).opacity } })()`)
    check('...and past its data-stale time with nothing fresher, it is no longer called live and it dims', went && st.live === 'none' && st.old !== 'none' && Number(st.o) < 1, JSON.stringify(st))
  }
  // Owner, 16.12: "on the phone, no animation in how it works". At 375x812, read at a reading pace, the $100 block
  // never played: it had to show 40% of itself within 1.5 s of coming close. Now 120 px of it or its share, whichever
  // first, and the wait is counted only while some of it shows and the reader is not scrolling.
  console.log('a phone, read at a reading pace')
  // 30 px/s too (23.12): the table alone is short, so only a slow reader shows that a scroll starts the wait again.
  for (const pxs of [150, 60, 30]) {
    await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true })
    await send('Page.navigate', { url: 'about:blank' }); await until(`location.href === 'about:blank'`)
    await send('Page.navigate', { url: LANDING })
    if (!(await until(`document.readyState === 'complete' && !!document.querySelector('#dry-live .cmp-live')`))) { check(`${pxs} px/s: the landing loads`, false); continue }
    await sleep(100)
    // From well above the table, scroll down in small steps at this pace until its top is a third of the way up.
    const from = await js(`(() => { const h = ${TABLE}; const y = Math.max(0, h.getBoundingClientRect().top + scrollY - innerHeight * 1.4); scrollTo(0, y); return y })()`)
    const to = await js(`Math.round(${TABLE}.getBoundingClientRect().top + scrollY - innerHeight * 0.66)`)
    await sleep(120)
    const STEP_MS = 50, step = pxs * STEP_MS / 1000
    for (let y = from; y < to; y += step) { await js(`scrollTo(0, ${Math.round(y)}); true`); await sleep(STEP_MS) }
    await sleep(2600)
    const rows = await js(`window.__anims.filter((a) => a.tag === 'TR').length`)
    const done = await js(`!document.querySelector('.cmp-wait-table')`)
    check(`375 px at ${pxs} px/s: the table plays, each row coming in, and it ends as written`, rows >= 7 && done, JSON.stringify({ rows, from, to }))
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
