// apps/landing-ledger-motion-browser.test.mjs: the landing's "$100 of NVDAc on Base" answer in motion, in a real browser,
// at 390 and 1280 px (owner, 16.12: "I saw no animation"). Until the home cut (owner, 24.12) that was the side-by-side
// block further down; it left the page, and its motion went to the hero card, the same answer (owner: the animations
// are how a person understands the page). apps/stocks-web/motion.js plays the card once, as the page opens. This holds:
//   - the figures in the card are the answer's from the first paint, and at every frame each one seen is the answer's
//     whole text: nothing counts up (outside review, 23.12: mid-count the dollars back read as a loss that was not there);
//   - it plays: the rows with the table's stagger (60 ms), then its ticks pop in one by one; every keyframe is transform
//     or opacity; its Live dot pulses;
//   - nothing moves the layout: no layout shift is reported, and every box ends where it started;
//   - a page opened at a link to a place on it, and prefers-reduced-motion, play nothing and show the final state;
//   - a fresh answer (a new time) takes the old card's place, its figures whole at once, its Proof kept open if it was.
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
import { chromeEnv, closeBrowser, killOnExit, BROWSER_SPAWN } from './browser-teardown.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'
import { ledgerAnswer } from './landing-ledger.fixture.mjs'
import { heroCardHtml } from './stocks-hero-card.mjs'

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
for (const p of ['/stocks/', '/']) { const r = await fetch(ORIGIN + p, { headers: { accept: 'text/html' } }); if (r.status === 200 && /id="hero-ev"/.test(await r.text())) { LANDING = ORIGIN + p; break } }

// ── the browser, driven over the DevTools protocol ──────────────────────────────────────────────────────────────────
let profile = null, proc = null, ws = null, nextId = 1
const pending = new Map(), handlers = []
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-motion-chrome-'))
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

// Before the page's own scripts: every Web Animation the page starts is noted (its target, whether it is in the hero
// card, keyframe properties and delay), and every layout shift is summed.
const SPY = `(() => {
  window.__anims = []; window.__cls = 0; window.__shifts = []
  const orig = Element.prototype.animate
  Element.prototype.animate = function (frames, opts) {
    const props = [...new Set((Array.isArray(frames) ? frames : []).flatMap((f) => Object.keys(f)))]
    window.__anims.push({ el: (this.className && typeof this.className === 'string' ? this.className : this.tagName), tag: this.tagName, card: !!(this.closest && this.closest('#hero-ev')), props, delay: (opts && opts.delay) || 0, at: performance.now(), painted: performance.getEntriesByType('paint').length })
    return orig.call(this, frames, opts)
  }
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) { window.__cls += e.value; window.__shifts.push(e.value) } }).observe({ type: 'layout-shift', buffered: true })
  } catch (_) {}
})()`
// Where every box of the card is laid out, against the page: its layout box (offset*), which a transform does not move,
// so a box caught mid-animation is measured where the layout put it. Any change is the layout moving. A tick sits inside
// a row that is itself animating, and Chrome takes a transformed row as the tick's offsetParent while it plays: the sum
// of rounded offsets then differs from the end's by a rounding pixel with nothing moved. A tick is let off that one
// pixel and no more; the rows, which have no such parent, must match exactly.
const BOXES = `(() => [...document.querySelectorAll('#hero-ev .ev-q, #hero-ev dt, #hero-ev dd, #hero-ev .ev-verdict, #hero-ev .ev-ok, #hero-ev .ev-proof')].map((e) => { let x = 0, y = 0; for (let p = e; p; p = p.offsetParent) { x += p.offsetLeft; y += p.offsetTop } return [e.classList.contains('ev-ok') ? 1 : 0, x, y, e.offsetWidth, e.offsetHeight].join(',') }))()`
/** @param {string} a @param {string} b */
const sameBox = (a, b) => { const p = a.split(',').map(Number), q = b.split(',').map(Number); return p[0] === q[0] && p.every((v, i) => i === 0 || Math.abs(v - q[i]) <= (p[0] && (i === 1 || i === 2) ? 1 : 0)) }
// A row of the card, as written.
const DD = (dt) => `(() => { const t = [...document.querySelectorAll('#hero-ev dt')].find((e) => e.textContent === ${JSON.stringify(dt)}); return t ? t.nextElementSibling.innerText.replace(/\\s+/g, ' ').trim() : null })()`
const figures = async () => [await js(DD('You get')), await js(DD('Your fill')), await js(DD('Sell straight back'))]
const FIGS = JSON.stringify(['0.4567 NVDAc', `${PRICE} · +0.67% vs $217.50`, `${BACK} · you'd lose 58¢`])
const LIVE_CARD = `document.readyState === 'complete' && !!document.querySelector('aside.ev#hero-ev:not(.ev-none) time')`
const cardAnims = async () => (await js('window.__anims')).filter((a) => a.card)

let fresh = false
try {
  check('the app serves the landing with the hero card in it', LANDING != null)
  let live = false
  for (let i = 0; i < 50 && LANDING && !live; i++) { live = (await (await fetch(LANDING)).text()).includes('<aside class="ev" id="hero-ev"'); if (!live) await sleep(50) }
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
    // The fresh answer, once the test says it has arrived: what the server would give for it, the block then the card.
    if (fresh && u.pathname.endsWith('/live-example')) {
      send('Fetch.fulfillRequest', { requestId: msg.params.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'text/html; charset=utf-8' }, { name: 'cache-control', value: 'no-store' }], body: Buffer.from(ledgerHtml(FRESH) + '\n' + heroCardHtml(FRESH)).toString('base64') }).catch(() => {})
      return
    }
    // A slow motion.js, when the test asks for one: the landing at ?slow names it by an address no cache holds, and that
    // address answers 900 ms late, so the page is drawn before the script runs.
    if (u.searchParams.has('slow') && u.pathname.endsWith('/motion.js')) { setTimeout(() => send('Fetch.continueRequest', { requestId: msg.params.requestId }).catch(() => {}), 900); return }
    if (u.searchParams.get('slow') === 'page') {
      fetch(LANDING).then((r) => r.text()).then((html) => send('Fetch.fulfillRequest', { requestId: msg.params.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'text/html; charset=utf-8' }, { name: 'cache-control', value: 'no-store' }], body: Buffer.from(html.replace(/src="motion\.js(\?v=[0-9a-f]+)?"/, (m, v) => `src="motion.js${v ? v + '&' : '?'}slow=1"`)).toString('base64') })).catch(() => {})
      return
    }
    send('Fetch.continueRequest', { requestId: msg.params.requestId }).catch(() => {})
  })

  for (const w of [390, 1280]) {
    console.log(`${w} px`)
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: w < 768 })
    await send('Page.navigate', { url: 'about:blank' }); await until(`location.href === 'about:blank'`)
    await send('Page.navigate', { url: LANDING })
    if (!(await until(LIVE_CARD))) { check(`${w}: the landing loads`, false); continue }
    // The site's fonts are loaded first, so a font swapping in is not taken for the animation moving the layout.
    await js(`Promise.all([...document.fonts].map((f) => f.load().catch(() => null))).then(() => document.fonts.ready).then(() => true)`)
    const start = await js(BOXES)
    check(`${w}: the card plays as the page opens, and mid-way each figure in it is already the answer's`, (await cardAnims()).length > 0 && JSON.stringify(await figures()) === FIGS, JSON.stringify(await figures()))
    check(`${w}: the side-by-side is not on the page: the card is the one answer`, await js(`!document.querySelector('#dry-live .cmp-vs, .cmp-sim') && document.querySelectorAll('#hero-ev').length === 1`))
    await sleep(2000)
    const anims = await cardAnims()
    const props = [...new Set(anims.flatMap((a) => a.props))].sort()
    check(`${w}: every keyframe moves transform or opacity, nothing else`, anims.length > 10 && props.every((p) => ['offset', 'opacity', 'transform', 'easing'].includes(p)), props.join())
    const rows = [...new Set(anims.filter((a) => !a.el.split(' ').includes('ev-ok')).map((a) => a.delay))].sort((a, b) => a - b)
    const ticks = anims.filter((a) => a.el.split(' ').includes('ev-ok')).map((a) => a.delay)
    // The question, the five lines of the answer (each its name and value together) and the verdict.
    check(`${w}: the rows come in one after another, the table's 60 ms apart, from 250 ms`, rows.length === 7 && rows.every((d, i) => d === 250 + i * 60), rows.join())
    // The card is above the fold: its rows are held unseen only before the page's first paint, never after it, so a row
    // already drawn is never blanked to fade back in (outside review of #777).
    check(`${w}: the rows were held only before the first paint: no row drawn on screen is blanked`, anims.filter((a) => !a.el.split(' ').includes('ev-ok')).every((a) => a.painted === 0), JSON.stringify(anims.map((a) => [a.el, a.painted, Math.round(a.at)])))
    check(`${w}: then its ticks pop in, one by one, after the rows`, ticks.length >= 3 && ticks.every((d, i) => d > rows[rows.length - 1] && (i === 0 || d > ticks[i - 1])), ticks.join())
    const dot = await js(`getComputedStyle(document.querySelector('#hero-ev .ev-live'), '::before').animationName`)
    check(`${w}: its Live dot pulses, as the table's did`, dot === 'cmp-pulse', String(dot))
    const end = await js(BOXES)
    const cls = await js('window.__cls')
    check(`${w}: no layout shift at all (CLS 0)`, cls === 0, String(cls) + ' ' + JSON.stringify(await js('window.__shifts')))
    check(`${w}: every box of the card ends where it started`, start.length > 12 && start.length === end.length && start.every((b, i) => sameBox(b, end[i])), start.filter((b, i) => !sameBox(b, end[i])).slice(0, 5).join(' | ') + ' → ' + end.filter((b, i) => !sameBox(start[i], b)).slice(0, 5).join(' | '))
    check(`${w}: it ends on the page as written: every row and tick shown`, await js(`[...document.querySelectorAll('#hero-ev .ev-q, #hero-ev dt, #hero-ev dd, #hero-ev .ev-verdict, #hero-ev .ev-ok')].every((e) => getComputedStyle(e).opacity === '1')`) && JSON.stringify(await figures()) === FIGS)
  }

  // motion.js is deferred: when the page is drawn before it runs, the card is already on screen, so its rows stay as
  // they are and only the ticks pop and the dot pulses (outside review of #777).
  console.log('a card already drawn')
  {
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await send('Page.navigate', { url: 'about:blank' }); await until(`location.href === 'about:blank'`)
    // The site's service worker (pwa.js) answers the page and its scripts from its own store, past this test's request
    // hook: it is bypassed for this one load.
    await send('Network.enable'); await send('Network.setBypassServiceWorker', { bypass: true })
    await send('Page.navigate', { url: LANDING + '?slow=page' })
    await until(`!!document.querySelector('aside.ev#hero-ev:not(.ev-none) time')`)
    // Sampled every frame from the first paint until the script has run and its ticks are done: a row is never hidden.
    await js(`(() => { window.__rowLow = 1; const f = () => { for (const e of document.querySelectorAll('#hero-ev .ev-q, #hero-ev dt, #hero-ev dd, #hero-ev .ev-verdict')) window.__rowLow = Math.min(window.__rowLow, Number(getComputedStyle(e).opacity)); if (performance.now() < 4000) requestAnimationFrame(f) }; requestAnimationFrame(f); return true })()`)
    await until(LIVE_CARD)
    await sleep(2200)
    await send('Network.setBypassServiceWorker', { bypass: false })
    const a = await cardAnims()
    const rowsPlayed = a.filter((x) => !x.el.split(' ').includes('ev-ok')).length
    const ticksPlayed = a.filter((x) => x.el.split(' ').includes('ev-ok')).length
    const painted = (await js(`performance.getEntriesByType('paint').length`)) > 0
    check('a card drawn before motion.js runs keeps its rows: none is played, and none is ever seen hidden', painted && rowsPlayed === 0 && (await js('window.__rowLow')) === 1, JSON.stringify({ rowsPlayed, painted, low: await js('window.__rowLow'), anims: a.map((x) => [x.el, x.painted, Math.round(x.at)]) }))
    check('...only its ticks pop, at once, and its Live dot pulses', ticksPlayed >= 3 && a.every((x) => x.delay < 400) && (await js(`getComputedStyle(document.querySelector('#hero-ev .ev-live'), '::before').animationName`)) === 'cmp-pulse', JSON.stringify(a.map((x) => [x.el, x.delay])))
    check('...and the tick is drawn as a box that takes the pop (inline-block)', (await js(`getComputedStyle(document.querySelector('#hero-ev .ev-ok')).display`)) === 'inline-block')
  }

  // A page opened at a link to a place on it is not read from its top: nothing of the card is played for it, even when
  // the link names no place and has not moved the page.
  console.log('opened at a link')
  {
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await send('Page.navigate', { url: 'about:blank' }); await until(`location.href === 'about:blank'`)
    await send('Page.navigate', { url: LANDING + '#no-such-place' })
    await until(LIVE_CARD)
    await sleep(600)
    check('a page opened at a link plays nothing on the card, even one that has not moved the page, and the card shows whole', (await cardAnims()).length === 0 && JSON.stringify(await figures()) === FIGS && await js(`[...document.querySelectorAll('#hero-ev dd')].every((e) => getComputedStyle(e).opacity === '1')`))
  }

  console.log('reduced motion')
  for (const w of [390, 1280]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: w < 768 })
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    await send('Page.navigate', { url: 'about:blank' }); await until(`location.href === 'about:blank'`)
    await send('Page.navigate', { url: LANDING })
    await until(LIVE_CARD)
    await sleep(400)
    const s = await js(`(() => ({ anims: window.__anims.length, op: [...document.querySelectorAll('#hero-ev .ev-q, #hero-ev dt, #hero-ev dd, #hero-ev .ev-verdict, #hero-ev .ev-ok')].map((e) => getComputedStyle(e).opacity).filter((o) => o !== '1').length, dot: getComputedStyle(document.querySelector('#hero-ev .ev-live'), '::before').animationName }))()`)
    check(`${w}: under reduced motion nothing plays and the final values show at once`, s.anims === 0 && s.op === 0 && s.dot === 'none' && JSON.stringify(await figures()) === FIGS, JSON.stringify(s))
  }
  await send('Emulation.setEmulatedMedia', { features: [] })

  console.log('a fresh answer')
  {
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await send('Page.navigate', { url: 'about:blank' }); await until(`location.href === 'about:blank'`)
    await send('Page.navigate', { url: LANDING })
    await until(LIVE_CARD)
    await sleep(2200)
    // A reader opened the Proof; the next card keeps it open.
    await js(`(() => { document.querySelector('#hero-ev details.ev-proof').open = true; window.__anims = []; return true })()`)
    const before = await js(`document.querySelector('#hero-ev .ev-top time').getAttribute('datetime')`)
    fresh = true
    // The page asks again only after its interval; move its clock on, then bring the tab back to the front.
    await js(`(() => { const now = Date.now.bind(Date); Date.now = () => now() + 10 * 60e3; document.dispatchEvent(new Event('visibilitychange')); return true })()`)
    const swapped = await until(`document.querySelector('#hero-ev .ev-top time').getAttribute('datetime') !== ${JSON.stringify(before)}`, 5000)
    await sleep(120)
    const card = await js(`(() => { const c = document.getElementById('hero-ev'); return c ? { n: document.querySelectorAll('#hero-ev').length, t: c.querySelector('.ev-top time').getAttribute('datetime'), stale: c.classList.contains('ev-stale'), live: getComputedStyle(c.querySelector('.ev-live')).display, old: getComputedStyle(c.querySelector('.ev-old')).display, open: c.querySelector('details.ev-proof').open } : null })()`)
    check('a new time puts the fresh card in, once, called live, its figures the new answer\'s at once', swapped && !!card && card.n === 1 && card.t === FRESH.generated_at && !card.stale && card.live !== 'none' && card.old === 'none' && (await js(DD('You get'))) === `${GET2} NVDAc`, JSON.stringify(card))
    check('...its Proof still open, as the reader left it', !!card && card.open === true)
    check('...with nothing laid over a figure and nothing played for it', (await js(`!document.querySelector('.cmp-roll, .cmp-glow, .cmp-rolling')`)) && (await js('window.__anims')).length === 0)
    await js(`(() => { const until = Date.parse(document.getElementById('hero-ev').getAttribute('data-stale')); Date.now = () => until + 1000; return true })()`)
    const went = await until(`document.getElementById('hero-ev').classList.contains('ev-stale')`, 17000)
    const st = await js(`(() => { const c = document.getElementById('hero-ev'); return { live: getComputedStyle(c.querySelector('.ev-live')).display, old: getComputedStyle(c.querySelector('.ev-old')).display, o: getComputedStyle(c).opacity } })()`)
    check('...and past its data-stale time with nothing fresher, it is no longer called live and it dims', went && st.live === 'none' && st.old !== 'none' && Number(st.o) < 1, JSON.stringify(st))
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
