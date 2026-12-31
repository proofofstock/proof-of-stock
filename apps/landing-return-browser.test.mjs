// apps/landing-return-browser.test.mjs: the three blocks the home page took back on 25.12 (owner: "bring them back and
// refresh the motion"), in motion, in a real browser, at 375, 390, 1280 and 1440 px, on a made-up world
// (apps/landing-return.fixture.mjs) with Robinhood Chain hidden, as on the live page. This holds:
//   - the comparison plays once as it comes into view: our column resolves row by row (words slide, marks pop), a
//     highlight runs down the rows, the closing line rises; the scanner's column never moves; it ends whole;
//   - the price tape becomes a seamless loop once it is in view: a second copy of its items, hidden from readers and the
//     keyboard, exactly as wide as the first; it runs while on screen and pauses under the pointer and by its button
//     (aria-pressed); the keyboard stops it, so a focused item is in view, and the loop comes back with no gap; it
//     carries Base's tokens alone, and reads only Base's prices again;
//   - read again, the tape and the look-alikes ask for Base alone and show nothing of Robinhood Chain; every look-alike
//     row is one height, so a row read again moves nothing;
//   - a page painted before motion.js ran, the blocks on screen then replay dimmed, never blank;
//   - this week's look-alikes slide in, five rows, and their counts roll up to their own numbers and end there;
//   - every keyframe is transform or opacity, nothing shifts the layout (CLS 0), nothing runs past a phone's edge;
//   - under prefers-reduced-motion nothing plays and every block shows whole, the tape a still row.
// It waits on the page's own state, never on a fixed sleep (the approach of the ledger motion suite's steadying).
// A headless Chrome (or Edge, or Chromium) loads the app on the loopback; every request off it is failed before it is
// sent. With no browser the suite says SKIP and passes, unless POS_BROWSER_TEST=required.
//
// Run: node apps/landing-return-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createStocksWeb } from './stocks-web.mjs'
import { launchBrowser, CHROME_FLAGS } from './demo-browser-launch.mjs'
import { chromeEnv, closeBrowser, killOnExit, BROWSER_SPAWN } from './browser-teardown.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'
import { ledgerAnswer } from './landing-ledger.fixture.mjs'
import { landingWorld, BASE_TOKENS, BASE_BOUGHT, RH_TOKEN, RH_FAKE } from './landing-return.fixture.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); console.log(l)
  stopAtExpect(l) // under a mutation lock, the required line ends the run (scripts/lib/stop-at-expect.mjs)
}
const tick = (ms) => new Promise((r) => setTimeout(r, ms))

const CANDIDATES = [
  process.env.CHROME_BIN,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean)
const BROWSER = process.env.POS_BROWSER_TEST === 'off' ? null : CANDIDATES.find((p) => { try { return fs.statSync(p).isFile() } catch (_) { return false } })
if (!BROWSER || typeof WebSocket !== 'function') {
  const why = !BROWSER ? (process.env.POS_BROWSER_TEST === 'off' ? 'POS_BROWSER_TEST=off' : 'no Chrome, Edge or Chromium found (set CHROME_BIN)') : 'this Node has no WebSocket'
  if (process.env.POS_BROWSER_TEST === 'required') { console.log('  FAIL ' + why); process.exit(1) }
  console.log(`  SKIP the browser test: ${why}\n\n0 passed, 0 failed`)
  process.exit(0)
}

// ── the app, on the loopback, in a made-up world ────────────────────────────────────────────────────────────────────
const world = landingWorld()
const ANSWER = ledgerAnswer({ generated_at: new Date(world.now - 60e3).toISOString() })
const app = createStocksWeb({ ...world.opts, example: { enabled: true, run: async () => ({ status: 200, body: ANSWER }) } })
const { port } = await app.start(0, '127.0.0.1')
const ORIGIN = `http://127.0.0.1:${port}`
let LANDING = null
for (let i = 0; i < 100 && !LANDING; i++) {
  for (const p of ['/stocks/', '/']) {
    const r = await fetch(ORIGIN + p, { headers: { accept: 'text/html' } })
    const h = r.status === 200 ? await r.text() : ''
    if (/<div class="tape-group">/.test(h) && /class="look-rows"/.test(h) && /cmp-live">Live/.test(h)) { LANDING = ORIGIN + p; break }
  }
  if (!LANDING) await tick(50)
}

// ── the browser, driven over the DevTools protocol ──────────────────────────────────────────────────────────────────
let profile = null, proc = null, ws = null, nextId = 1
const pending = new Map(), handlers = []
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-return-chrome-'))
  proc = spawn(BROWSER, [...CHROME_FLAGS, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', env: chromeEnv(profile), ...BROWSER_SPAWN })
  let exited = null
  proc.on('exit', (c) => { exited = c }); proc.on('error', (e) => { exited = String(e) })
  const file = path.join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 100 && !fs.existsSync(file) && exited === null; i++) await tick(100)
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
// Polls the page's state until it holds (or the time is up): the only way this suite waits.
const until = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await tick(40) } return false }

// Before the page's own scripts: every Web Animation the page starts is noted (its block, its classes, its keyframe
// properties), every layout shift is summed, and each look-alike count's text is sampled every frame.
const SPY = `(() => {
  window.__anims = []; window.__cls = 0; window.__shifts = []; window.__rolled = new Set(); window.__ivals = []
  // The lowest opacity a block's content is drawn at once the page has painted (read on the "drawn before" load only).
  window.__low = 1
  const low = () => { if (performance.getEntriesByType('paint').length) for (const e of document.querySelectorAll('#dry-live .cmp-us > *, #dry-live .cmp-take, #look .look-row')) window.__low = Math.min(window.__low, Number(getComputedStyle(e).opacity)); requestAnimationFrame(low) }
  requestAnimationFrame(low)
  // The page's own asks in flight, so a refresh is waited on, not slept through.
  window.__fetching = 0
  const f = window.fetch
  window.fetch = function (...a) { window.__fetching++; return f.apply(window, a).finally(() => { window.__fetching-- }) }
  const setI = window.setInterval
  window.setInterval = function (fn, ms, ...rest) { window.__ivals.push({ fn, ms, src: String(fn) }); return setI.call(window, fn, ms, ...rest) }
  const orig = Element.prototype.animate
  Element.prototype.animate = function (frames, opts) {
    const props = [...new Set((Array.isArray(frames) ? frames : []).flatMap((f) => Object.keys(f)))]
    const block = this.closest && (this.closest('#dry-live') ? 'cmp' : this.closest('#look') ? 'look' : this.closest('.tape') ? 'tape' : this.closest('#hero-ev') ? 'card' : 'other')
    window.__anims.push({ painted: performance.getEntriesByType('paint').length, block, cls: typeof this.className === 'string' ? this.className : this.tagName, them: !!(this.closest && this.closest('.cmp-them')), props, delay: (opts && opts.delay) || 0, duration: (opts && opts.duration) || 0 })
    return orig.call(this, frames, opts)
  }
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) { window.__cls += e.value; window.__shifts.push([Math.round(e.startTime), e.value.toFixed(5), e.sources.map((s) => (s.node ? (s.node.id || s.node.className || s.node.nodeName) : 'gone') + '@' + Math.round(s.previousRect.y) + '>' + Math.round(s.currentRect.y)).join(' ')]) } }).observe({ type: 'layout-shift', buffered: true }) } catch (_) {}
  const sample = () => { for (const e of document.querySelectorAll('#look .look-roll')) window.__rolled.add(e.parentElement.getAttribute('data-n') + '=' + e.textContent); requestAnimationFrame(sample) }
  requestAnimationFrame(sample)
})()`
const RUNNING = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].flatMap((e) => e.getAnimations()).some((a) => a.playState === 'running' || a.playState === 'pending')`
const anims = async (block) => (await js('window.__anims')).filter((a) => a.block === block)
const scrollTo = (sel) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - innerHeight * 0.3); return true })()`)
const VISIBLE = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].every((e) => getComputedStyle(e).opacity === '1')`

/** @type {string[]} */
const asked = []
let lateMotion = false
try {
  check('the app serves the landing with the three blocks written in', LANDING != null)
  const launched = await launchBrowser({ launch: connect, cleanup: dropBrowser })
  if (launched.skipped && process.env.POS_BROWSER_TEST === 'required') throw new Error('the browser did not start, and POS_BROWSER_TEST=required: ' + (launched.error && launched.error.message))
  if (launched.skipped) { await dropBrowser(); await app.stop(); world.cleanup(); console.log('\n0 passed, 0 failed'); process.exit(0) }
  if (!launched.ok) throw launched.error
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
  // The page is focused from its load, as a reader's tab is: else the first pointer event focuses the window, the
  // terminal's prompt (focused at load) gets a late focusin and opens the terminal, which is not this suite's business.
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  // The site's service worker would answer the page past the request hook: it is bypassed for the whole run.
  await send('Network.setBypassServiceWorker', { bypass: true })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: SPY })
  // motion.js holds nothing for a program: the reader's path is driven with a desktop Chrome's name, webdriver hidden.
  await send('Emulation.setUserAgentOverride', { userAgent: (await js('navigator.userAgent')).replace(/HeadlessChrome/g, 'Chrome') })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false })` })
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  handlers.push((msg) => {
    if (msg.method !== 'Fetch.requestPaused') return
    const u = new URL(msg.params.request.url)
    if (u.hostname !== '127.0.0.1') { send('Fetch.failRequest', { requestId: msg.params.requestId, errorReason: 'InternetDisconnected' }).catch(() => {}); return }
    if (/\/api\/(overview|impostors)$/.test(u.pathname)) asked.push(u.pathname.replace(/^.*\/api\//, '') + u.search)
    // A late motion.js, while the test asks for one: the page as served, drawn before its script runs.
    if (lateMotion && u.pathname.endsWith('/motion.js')) { setTimeout(() => send('Fetch.continueRequest', { requestId: msg.params.requestId }).catch(() => {}), 1200); return }
    send('Fetch.continueRequest', { requestId: msg.params.requestId }).catch(() => {})
  })
  const open = async (w, h = 800) => {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 })
    await send('Page.navigate', { url: 'about:blank' }); await until(`location.href === 'about:blank'`)
    await send('Page.navigate', { url: LANDING })
    const ok = await until(`document.readyState === 'complete' && !!document.querySelector('#dry-live .cmp-vs') && !!document.querySelector('#look .look-row')`)
    await js(`Promise.all([...document.fonts].map((f) => f.load().catch(() => null))).then(() => document.fonts.ready).then(() => true)`)
    // A web font swapping in on the first screen is the hero's matter, not these blocks' (and is taken in hand elsewhere):
    // the count starts once every font is in and drawn, before any of the three blocks has come into view. The terminal's
    // prompt, focused as the page opens, is let go first: the test later focuses a tape item from a script, and the
    // prompt's placeholder moving as it loses the focus (the terminal's own style) is no input a reader made.
    await js(`(() => { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); return true })()`)
    await js(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => { window.__cls = 0; window.__shifts = []; r(true) })))`)
    return ok
  }

  for (const w of [375, 390, 1280, 1440]) {
    console.log(`${w} px`)
    if (!(await open(w))) { check(`${w}: the landing loads`, false); continue }
    // 1. the comparison
    const cmpBox = await js(`JSON.stringify(document.querySelector('#dry-live').getBoundingClientRect())`)
    await scrollTo('#dry-live .cmp-vs')
    const cmpPlayed = await until(`window.__anims.some((a) => a.block === 'cmp')`)
    const cmpDone = cmpPlayed && await until(`!(${RUNNING('#dry-live *')})`, 8000)
    const ca = await anims('cmp')
    const pops = ca.filter((a) => /\bcmp-m\b/.test(a.cls)), beam = ca.filter((a) => /cmp-beam/.test(a.cls)), take = ca.filter((a) => /cmp-take/.test(a.cls))
    check(`${w}: the comparison plays as it comes into view: our five marks pop, one row after another`, cmpPlayed && pops.length === 5 && pops.every((a, i) => i === 0 || a.delay > pops[i - 1].delay), JSON.stringify(pops.map((a) => a.delay)))
    check(`${w}: ...a highlight runs down the rows, then the closing line rises`, beam.length === 1 && take.length === 1 && take[0].delay >= pops[pops.length - 1].delay)
    check(`${w}: ...the scanner's column never moves`, ca.length > 6 && ca.every((a) => !a.them))
    check(`${w}: ...and it ends whole: every cell shown, the highlight gone`, cmpDone && await js(VISIBLE('#dry-live .cmp-us > *, #dry-live .cmp-take')) && await js(`getComputedStyle(document.querySelector('#dry-live .cmp-beam')).opacity === '0' && !document.querySelector('#dry-live.cmp-wait')`))
    // 2. the tape
    await scrollTo('.tape')
    const looped = await until(`document.querySelector('.tape').classList.contains('is-loop') && document.querySelector('.tape').classList.contains('is-on')`)
    const tp = await js(`(() => { const g = [...document.querySelectorAll('#tape > .tape-group')]; const r = document.querySelector('#tape'); return { groups: g.length, w: g.map((e) => e.getBoundingClientRect().width), hidden: g[1] ? g[1].getAttribute('aria-hidden') === 'true' && g[1].hasAttribute('inert') : false, track: document.querySelector('.tape-track').clientWidth, name: getComputedStyle(r).animationName, state: getComputedStyle(r).animationPlayState, chains: [...new Set([...g[0].querySelectorAll('.tape-item')].map((a) => a.getAttribute('data-passport')))], syms: [...new Set([...document.querySelectorAll('#tape .tape-item b')].map((b) => b.textContent))], h: document.querySelector('.tape').getBoundingClientRect().height } })()`)
    check(`${w}: the tape loops once it is in view: a second copy, hidden from readers and the keyboard, exactly as wide as the first`, looped && tp.groups === 2 && tp.hidden && Math.abs(tp.w[0] - tp.w[1]) < 0.5 && tp.w[0] >= tp.track && tp.name === 'tape' && tp.state === 'running', JSON.stringify(tp))
    check(`${w}: ...Base's issuer tokens alone, every one of them`, JSON.stringify(tp.chains) === '["base"]' && BASE_TOKENS.every((t) => tp.syms.includes(t.symbol)), JSON.stringify(tp))
    const moving = await js(`new Promise((res) => { const r = document.querySelector('#tape'); const a = new DOMMatrix(getComputedStyle(r).transform).m41; requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => res(new DOMMatrix(getComputedStyle(r).transform).m41 !== a)))) })`)
    const at = await js(`(() => { const b = document.querySelector('.tape-track').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2] })()`)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at[0], y: at[1] })
    const hoverStop = await until(`getComputedStyle(document.querySelector('#tape')).animationPlayState === 'paused'`, 3000)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 })
    const resumes = await until(`getComputedStyle(document.querySelector('#tape')).animationPlayState === 'running'`, 3000)
    check(`${w}: ...it runs while on screen, and pauses under the pointer`, moving && hoverStop && resumes, JSON.stringify({ moving, hoverStop, resumes }))
    // The keyboard: the last real item focused as a browser does it (scrolling to it), the loop stops and the item is
    // inside the band; the focus gone, the loop runs again from its start, the band's scroll back to 0, no gap.
    await js(`[...document.querySelectorAll('#tape > .tape-group:first-child > .tape-item:not([aria-hidden])')].pop().focus() || true`)
    const kf = await js(`new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => { const r = document.querySelector('#tape'), tr = r.parentElement.getBoundingClientRect(), it = document.activeElement.getBoundingClientRect(); res({ name: getComputedStyle(r).animationName, inside: it.left >= tr.left - 1 && it.right <= tr.right + 1, it: [Math.round(it.left), Math.round(it.right)], tr: [Math.round(tr.left), Math.round(tr.right)], real: !document.activeElement.closest('[aria-hidden]') }) })))`)
    check(`${w}: ...the keyboard stops it: the last item focused is inside the band, its focus ring in view`, kf.name === 'none' && kf.inside && kf.real, JSON.stringify(kf))
    // A switch to another window fires focusout with no next element while the item keeps the focus: its scroll stays,
    // so on return the item is still inside the band.
    const ws = await js(`new Promise((res) => { const it = document.activeElement, tr = it.closest('.tape-track'); const before = tr.scrollLeft; it.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null })); requestAnimationFrame(() => requestAnimationFrame(() => res({ before, after: tr.scrollLeft, still: document.activeElement === it }))) })`)
    check(`${w}: ...a window switch (focusout, the item still focused) keeps the band's scroll`, ws.still && ws.after === ws.before && (w > 400 || ws.before > 0), JSON.stringify(ws))
    // Tab from the last item: the focus goes to the band's pause button, out of the track, so the track's scroll goes
    // back to 0 and the loop runs from its start, with no gap.
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    const onBtn = await until(`!!document.activeElement && document.activeElement.classList.contains('tape-pause')`, 3000)
    const tabbed = onBtn && await until(`getComputedStyle(document.querySelector('#tape')).animationName === 'tape' && getComputedStyle(document.querySelector('#tape')).animationPlayState === 'running'`, 3000)
    // The reset waits a frame (it reads where the focus went), so the scroll is given that frame to go back to 0.
    if (tabbed) await until(`document.querySelector('#tape').parentElement.scrollLeft === 0`, 1000)
    const tg = await js(`(() => { const r = document.querySelector('#tape'), tr = r.parentElement; return { scroll: tr.scrollLeft, lead: Math.round(r.getBoundingClientRect().left - tr.getBoundingClientRect().left) } })()`)
    check(`${w}: ...Tab from the last item reaches the pause button, and the loop runs again from its start, the band's scroll at 0, no gap`, onBtn && tabbed && tg.scroll === 0 && tg.lead <= 15 && tg.lead >= -60, JSON.stringify({ onBtn, tabbed, ...tg }))
    await js(`document.activeElement.blur() || true`)
    // A press of the pointer on an item focuses it, as a click or a tap does: the band stays where it is under the pointer
    // (paused by the hover), never thrown back to its start. Let go off the item, so nothing is opened.
    const ip = await js(`(() => { const it = [...document.querySelectorAll('#tape > .tape-group:first-child > .tape-item:not([aria-hidden])')].find((a) => { const b = a.getBoundingClientRect(), tr = a.closest('.tape-track').getBoundingClientRect(); const c = b.left + b.width / 2; return c > tr.left + 40 && c < tr.right - 40 }); if (!it) return null; const b = it.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2] })()`)
    let pressed = null
    if (ip) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: ip[0], y: ip[1] })
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: ip[0], y: ip[1], button: 'left', clickCount: 1 })
      pressed = await js(`new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => { const r = document.querySelector('#tape'); res({ focused: !!document.activeElement.closest('.tape-track'), name: getComputedStyle(r).animationName, state: getComputedStyle(r).animationPlayState, scroll: r.parentElement.scrollLeft }) })))`)
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2, button: 'left' })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 2, y: 2, button: 'left', clickCount: 1 })
      await js(`document.activeElement.blur() || true`)
    }
    check(`${w}: ...a press of the pointer on an item leaves the band where it is, paused, never thrown back to its start`, !!pressed && pressed.focused && pressed.name === 'tape' && pressed.state === 'paused' && pressed.scroll === 0, JSON.stringify({ ip, pressed }))
    const back = await until(`getComputedStyle(document.querySelector('#tape')).animationName === 'tape' && getComputedStyle(document.querySelector('#tape')).animationPlayState === 'running'`, 3000)
    const gap = await js(`(() => { const r = document.querySelector('#tape'), tr = r.parentElement; return { scroll: tr.scrollLeft, lead: Math.round(r.getBoundingClientRect().left - tr.getBoundingClientRect().left) } })()`)
    check(`${w}: ...the focus gone, the loop runs again from its start, with no gap`, back && gap.scroll === 0 && gap.lead <= 15 && gap.lead >= -60, JSON.stringify({ back, ...gap }))
    const btn = await js(`(() => { const b = document.querySelector('.tape .tape-pause'); return b ? { tag: b.tagName, type: b.type, pressed: b.getAttribute('aria-pressed'), label: b.getAttribute('aria-label'), tab: b.tabIndex, shown: getComputedStyle(b).display !== 'none' } : null })()`)
    await js(`document.querySelector('.tape .tape-pause').click() || true`)
    const paused = await js(`document.querySelector('.tape .tape-pause').getAttribute('aria-pressed') === 'true' && getComputedStyle(document.querySelector('#tape')).animationPlayState === 'paused'`)
    await js(`document.querySelector('.tape .tape-pause').click() || true`)
    const played = await js(`document.querySelector('.tape .tape-pause').getAttribute('aria-pressed') === 'false' && getComputedStyle(document.querySelector('#tape')).animationPlayState === 'running'`)
    await js(`document.activeElement.blur() || true`)
    check(`${w}: ...a labelled button pauses it and plays it again, for a touch screen (aria-pressed)`, !!btn && btn.tag === 'BUTTON' && btn.type === 'button' && btn.pressed === 'false' && btn.label === 'Pause the price tape' && btn.tab === 0 && btn.shown && paused && played, JSON.stringify({ btn, paused, played }))
    check(`${w}: ...a thin band, its height fixed`, tp.h >= 36 && tp.h <= 42, String(tp.h))
    // 3. the look-alikes
    await scrollTo('#look')
    const lookPlayed = await until(`window.__anims.some((a) => a.block === 'look')`)
    const lookDone = lookPlayed && await until(`!(${RUNNING('#look *')}) && !document.querySelector('#look .look-rolling') && [...document.querySelectorAll('#look .look-roll')].every((e) => e.textContent === '')`, 8000)
    const la = await anims('look')
    check(`${w}: this week's look-alikes slide in, five rows one after another`, lookPlayed && la.length === 5 && la.every((a, i) => /look-row/.test(a.cls) && (i === 0 || a.delay > la[i - 1].delay)), JSON.stringify(la.map((a) => [a.cls, a.delay])))
    const rolled = await js('[...window.__rolled]')
    const usd = String(BASE_BOUGHT.likely_real_usd), usdText = '$' + BASE_BOUGHT.likely_real_usd.toLocaleString('en-US')
    check(`${w}: ...their counts roll up, over their own text, and end on their own numbers, the dollars with their sign`, lookDone && rolled.some((r) => r.startsWith(usd + '=$') && r !== usd + '=' + usdText) && !(await js(`!!document.querySelector('#look .look-rolling') || [...document.querySelectorAll('#look .look-roll')].some((e) => e.textContent !== '')`)) && await js(`[...document.querySelectorAll('#look .look-n[data-n]')].every((e) => e.textContent === (e.getAttribute('data-pre') || '') + Number(e.getAttribute('data-n')).toLocaleString('en-US'))`), rolled.slice(0, 6).join(' '))
    check(`${w}: ...and they end whole`, await js(VISIBLE('#look .look-row')) && !(await js(`!!document.querySelector('#look.look-wait')`)))
    const hs = await js(`[...document.querySelectorAll('#look .look-row > a')].map((e) => Math.round(e.getBoundingClientRect().height * 10) / 10)`)
    check(`${w}: ...every row one height, its words on one line, so a row read again moves nothing`, hs.length === 5 && hs.every((h) => h === hs[0]), hs.join())
    // the whole page
    const props = [...new Set((await js('window.__anims')).flatMap((a) => a.props))].sort()
    check(`${w}: every keyframe moves transform or opacity, nothing else`, props.every((p) => ['offset', 'opacity', 'transform', 'easing'].includes(p)), props.join())
    check(`${w}: no layout shift at all (CLS 0)`, (await js('window.__cls')) === 0, String(await js('window.__cls')) + ' ' + JSON.stringify(await js('window.__shifts')).slice(0, 900))
    check(`${w}: nothing runs past the screen's edge`, await js(`document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('#dry-run, .tape, #findings')].every((e) => { const b = e.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth })`))
    check(`${w}: the comparison never moved: its box is where the page put it`, await js(`(() => { const a = ${cmpBox}; const b = document.querySelector('#dry-live').getBoundingClientRect(); return Math.abs(a.top - (b.top + window.scrollY)) < 1 && Math.abs(a.height - b.height) < 1 })()`))
  }

  // Read again (the tape every minute, the look-alikes every five): run now, through the page's own intervals.
  console.log('read again')
  if (await open(1280)) {
    for (const s of ['#dry-live .cmp-vs', '.tape', '#look']) await scrollTo(s)
    await until(`window.__anims.some((a) => a.block === 'look') && !(${RUNNING('#look *')})`, 8000)
    asked.length = 0
    const ran = await js(`window.__ivals.filter((i) => /tapeRefresh|lookRefresh/.test(i.src)).map((i) => { i.fn(); return /tapeRefresh/.test(i.src) ? 'tape' : 'look' }).sort().join()`)
    await until(`window.__fetching === 0`, 8000)
    await js(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`)
    const seen = await js(`({ tape: [...document.querySelectorAll('#tape .tape-item')].map((a) => a.getAttribute('data-key')), look: document.querySelector('#look').innerHTML })`)
    check('the tape and the look-alikes, read again, ask for Base alone', ran === 'look,tape' && asked.includes('overview?chain=base') && asked.some((a) => /^impostors\?chain=base&/.test(a)) && asked.length === 2, JSON.stringify({ ran, asked }))
    check('...and show nothing of Robinhood Chain, its token and its fresher look-alike as they are', seen.tape.length > 0 && seen.tape.every((k) => /^base:/.test(k)) && !seen.tape.some((k) => k.includes(RH_TOKEN.address)) && !seen.look.includes(RH_FAKE.address), JSON.stringify(seen.tape))
  } else check('read again: the landing loads', false)

  // A page painted before motion.js runs (a cold browser, a slow line), tall enough that every block is on screen then:
  // each replays from dimmed, never from blank, and nothing shifts.
  console.log('drawn before the script')
  lateMotion = true
  await send('Network.setCacheDisabled', { cacheDisabled: true })
  if (await open(1280, 4200)) {
    const played = await until(`['card', 'cmp', 'look'].every((b) => window.__anims.some((a) => a.block === b)) && !(${RUNNING('#dry-live *, #look *, #hero-ev *')})`, 10000)
    await js(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`)
    const st = await js(`({ low: window.__low, painted: window.__anims.filter((a) => a.block === 'cmp' || a.block === 'look').every((a) => a.painted > 0), n: window.__anims.filter((a) => a.block === 'cmp' || a.block === 'look').length, cls: window.__cls })`)
    check('the comparison and the look-alikes, on screen when a late script runs, replay dimmed: never under 0.35 opacity', played && st.painted && st.n > 10 && st.low >= 0.35, JSON.stringify(st))
    check('...and nothing shifts (CLS 0), and they end whole', st.cls === 0 && await js(VISIBLE('#dry-live .cmp-us > *, #dry-live .cmp-take, #look .look-row')), JSON.stringify(st))
  } else check('drawn before the script: the landing loads', false)
  lateMotion = false
  await send('Network.setCacheDisabled', { cacheDisabled: false })

  console.log('reduced motion')
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  for (const w of [390, 1280]) {
    if (!(await open(w))) { check(`${w}: the landing loads`, false); continue }
    for (const s of ['#dry-live .cmp-vs', '.tape', '#look']) await scrollTo(s)
    // The page has had every chance to play: the last block is on screen and the browser has drawn it.
    await until(`document.querySelector('#look').getBoundingClientRect().top < innerHeight`)
    await js(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`)
    const s = await js(`(() => ({ anims: window.__anims.filter((a) => a.block !== 'other').length, tape: getComputedStyle(document.querySelector('#tape')).animationName, loop: document.querySelector('.tape').classList.contains('is-loop'), button: !!document.querySelector('.tape .tape-pause'), groups: document.querySelectorAll('#tape > .tape-group').length }))()`)
    check(`${w}: under reduced motion nothing plays, the tape is one still row with no pause button, and every block shows whole`, s.anims === 0 && s.tape === 'none' && !s.loop && !s.button && s.groups === 1 && await js(VISIBLE('#dry-live .cmp-us > *, #dry-live .cmp-take, #look .look-row')), JSON.stringify(s))
    check(`${w}: ...and the counts stand at their numbers from the first frame`, (await js('window.__rolled.size')) === 0)
  }
  await send('Emulation.setEmulatedMedia', { features: [] })
} catch (e) {
  check('the browser run', false, e && e.message)
} finally {
  await dropBrowser()
  await app.stop()
  world.cleanup()
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
