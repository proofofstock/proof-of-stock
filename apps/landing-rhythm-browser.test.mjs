// apps/landing-rhythm-browser.test.mjs: the landing's rhythm in a real browser, at 390 and 1280 px (owner, 16.12: the
// blocks "run on like a train, with no transitions"; the footer was 1,112 px tall on a phone). This holds:
//   - one gap between top-level sections (.sec): 112-128 px on a wide screen, 64-72 px on a phone, and every gap inside
//     a section smaller than it;
//   - each section opens the same way: a small eyebrow, its heading, a one-line lead; one quiet divider between two,
//     a 1 px line that fades at both ends;
//   - each section below the screen fades and rises in once as it enters view (transform and opacity only), none for
//     prefers-reduced-motion; one is held unseen only just before it comes on screen and for 1.5 s at most, and never
//     for a headless browser, a page opened at a link or a printed page;
//   - nothing runs past the screen's edge and nothing shifts the layout as the page is scrolled through;
//   - the footer stays under its cap: about half of what it was; its long column, at 1280, 1024 and 800, reads down
//     one half and then the other, five and five, each half with a one-column step and no hole, and every column head on one line.
// A headless Chrome (or Edge, or Chromium) loads the app on the loopback, as apps/layout-overflow-browser.test.mjs does;
// every request off the loopback is failed before it is sent. With no browser the suite says SKIP and passes, unless
// POS_BROWSER_TEST=required.
//
// Run: node apps/landing-rhythm-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createStocksWeb } from './stocks-web.mjs'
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

/** The gap between sections and the footer's cap, by width (the footer had grown taller than a phone's screen). */
const RULES = { 1280: { gap: [112, 128], foot: 340 }, 390: { gap: [64, 72], foot: 600 } }

const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-rhythm-'))
const app = createStocksWeb({ listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null,
  example: { enabled: true, run: async () => ({ status: 200, body: ledgerAnswer() }) } })
const { port } = await app.start(0, '127.0.0.1')
const ORIGIN = `http://127.0.0.1:${port}`
let LANDING = null
for (const p of ['/stocks/', '/']) { const r = await fetch(ORIGIN + p, { headers: { accept: 'text/html' } }); if (r.status === 200 && /id="dry-live"/.test(await r.text())) { LANDING = ORIGIN + p; break } }

// ── the browser, driven over the DevTools protocol ──────────────────────────────────────────────────────────────────
let profile = null, proc = null, ws = null, nextId = 1
const pending = new Map(), handlers = []
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-rhythm-chrome-'))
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
    window.__anims.push({ el: (this.className && typeof this.className === 'string' ? this.className : this.tagName), tag: this.tagName, props, delay: (opts && opts.delay) || 0 })
    return orig.call(this, frames, opts)
  }
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) { window.__cls += e.value; window.__shifts.push(e.value) } }).observe({ type: 'layout-shift', buffered: true })
  } catch (_) {}
})()`
// Where every box of the block is laid out, against the page: its layout box (offset*), which a transform does not move,
// so a box caught mid-animation is measured where the layout put it. Any change is the layout moving.
const BOXES = `(() => [...document.querySelectorAll('#dry-live .cmp-step, #dry-live .cmp-arrow, #dry-live .cmp-big, #dry-live .cmp-big small, #dry-live .cmp-cap, #dry-live .cmp-vs tbody tr, #dry-live .cmp-m')].map((e) => { let x = 0, y = 0; for (let p = e; p; p = p.offsetParent) { x += p.offsetLeft; y += p.offsetTop } return [x, y, e.offsetWidth, e.offsetHeight].join(',') }))()`
// The figure's own text, without the digits laid over it.
const OWN = (k) => `(() => { const v = document.querySelector('[data-roll="${k}"]'); return v ? [...v.childNodes].filter((n) => n.nodeType === 3).map((n) => n.nodeValue).join('') : null })()`
const SHOW = `document.getElementById('dry-live').scrollIntoView({ block: 'start' }); true`

// The footer's long column on a wide screen (owner, 22.12: "the footer looks crooked"): it runs in two halves, filled down
// the first and then down the second, each with the same step between links as a one-column neighbour, and every
// column's head on one line. Filled row by row it zig-zagged, and a long name that wrapped left a hole beside it.
const FOOT_COLS = `(() => {
  const cols = [...document.querySelectorAll('.site-foot .sf-col')]
  const links = (c) => [...c.querySelectorAll(':scope > .sf-link')].filter((a) => !a.hidden && a.getBoundingClientRect().height > 0)
  const long = cols.find((c) => c.children.length >= 10)
  const box = (a) => { const r = a.getBoundingClientRect(); return { t: Math.round(r.top), b: Math.round(r.bottom), l: Math.round(r.left), name: a.textContent.trim() } }
  const gaps = (list) => list.slice(1).map((x, k) => x.t - list[k].b)
  const ls = long ? links(long).map(box) : []
  const lefts = [...new Set(ls.map((x) => x.l))].sort((a, b) => a - b)
  const halves = lefts.map((l) => ls.filter((x) => x.l === l))
  const read = [...ls].sort((a, b) => a.l - b.l || a.t - b.t).map((x) => x.name)
  const one = cols.find((c) => c !== long && links(c).length >= 4)
  return { heads: cols.map((c) => Math.round(c.querySelector('.sf-head').getBoundingClientRect().top)), dom: ls.map((x) => x.name), read,
    halves: halves.map((h) => h.map((x) => x.name)), starts: halves.map((h) => h[0].t), gaps: halves.map(gaps), oneGaps: one ? gaps(links(one).map(box)) : [] }
})()`
// The two halves, as written in apps/stocks-nav.mjs (FOOT_COLUMNS), split by a forced break, not by the browser's balancing.
const HALVES = [['Docs', 'Token list', 'MCP tools', 'Connect your agent', 'Widget'], ['API reference', 'Look-alike list', 'llms.txt', 'Badge', 'Agent test']]
const footCheck = (w, f) => {
  check(`${w}: the footer's column heads stand on one line`, f.heads.length === 4 && Math.max(...f.heads) - Math.min(...f.heads) <= 1, JSON.stringify(f.heads))
  check(`${w}: the long footer column runs in two halves that start on one line, under its head`, f.halves.length === 2 && f.halves.every((h) => h.length >= 4) && Math.abs(f.starts[0] - f.starts[1]) <= 1, JSON.stringify({ halves: f.halves, starts: f.starts }))
  check(`${w}: the long footer column splits five and five, as written: ${HALVES.map((h) => h.join(', ')).join(' | ')}`, JSON.stringify(f.halves) === JSON.stringify(HALVES), JSON.stringify(f.halves))
  check(`${w}: the long footer column reads down the first half, then down the second, in the order it is written`, f.dom.length >= 10 && f.read.join() === f.dom.join(), JSON.stringify({ dom: f.dom, read: f.read }))
  const step = f.oneGaps.length ? Math.min(...f.oneGaps) : NaN, all = f.gaps.flat()
  check(`${w}: each half keeps a one-column step between its links, with no hole (at most 1.5 times the step)`, step >= 3 && all.length >= 8 && all.every((g) => Math.abs(g - step) <= 1 || (g >= step && g <= step * 1.5)), JSON.stringify({ step, gaps: f.gaps }))
}

// Every section's measures: the gap above it, the largest gap inside it, how it opens, its divider, the footer.
const MEASURE = `(() => {
  const shown = (e) => !e.hidden && getComputedStyle(e).display !== 'none' && e.tagName !== 'SCRIPT' && e.getBoundingClientRect().height > 0
  const top = (e) => e.getBoundingClientRect().top + scrollY, bot = (e) => e.getBoundingClientRect().bottom + scrollY
  const secs = [...document.querySelectorAll('.sec')]
  const out = []
  secs.forEach((s, i) => {
    let p = s.previousElementSibling; while (p && !shown(p)) p = p.previousElementSibling
    // the section's group: the .sec and the siblings after it, up to the next .sec
    const group = [s]; for (let n = s.nextElementSibling; n && !n.classList.contains('sec'); n = n.nextElementSibling) if (shown(n)) group.push(n)
    let inner = 0, where = ''
    const pairs = (list) => { const v = list.filter(shown); for (let k = 1; k < v.length; k++) { const g = Math.round(top(v[k]) - bot(v[k - 1])); if (g > inner) { inner = g; where = String(v[k - 1].className) + ' → ' + String(v[k].className) } } }
    pairs(group)
    const walk = (e, d) => { if (d > 4 || e instanceof SVGElement) return; const kids = [...e.children].filter((k) => !(k instanceof SVGElement)); pairs(kids); kids.forEach((k) => walk(k, d + 1)) }
    group.forEach((g) => walk(g, 0))
    const eye = s.querySelector('.sec-eye') || (s.classList.contains('sec-head') ? null : null)
    const h = s.querySelector('h3')
    const order = eye && h ? !!(eye.compareDocumentPosition(h) & 4) : false
    // the lead: the first line of text after the heading, in the section's group, within a short reach of it
    const lead = h ? [...document.querySelectorAll('.sec-lead, .why-text > p')].some((l) => (h.compareDocumentPosition(l) & 4) && group.some((g) => g.contains(l)) && top(l) >= bot(h) - 1 && top(l) - bot(h) < 90) : false
    const after = getComputedStyle(s, '::after')
    out.push({ name: (s.id || s.className).slice(0, 30), foot: s.tagName === 'FOOTER', gap: p ? Math.round(top(s) - bot(p)) : null, inner, where: where.slice(0, 80), eye: !!eye, order, lead,
      divider: after.content !== 'none' && after.position === 'absolute' && after.height === '1px' && /linear-gradient\\(90deg, rgba\\(0, 0, 0, 0\\)/.test(after.backgroundImage) && /rgba\\(0, 0, 0, 0\\)\\)$/.test(after.backgroundImage) })
  })
  const W = document.documentElement.clientWidth, past = []
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect()
    if (!(r.width > 0 && r.height > 0) || (r.right <= W + 1 && r.left >= -1)) continue
    let q = el.parentElement, held = false
    while (q && q !== document.body) { if (getComputedStyle(q).overflowX !== 'visible') { held = true; break } q = q.parentElement }
    if (!held) past.push(el.tagName.toLowerCase() + '.' + [...el.classList].join('.'))
  }
  return { secs: out, foot: Math.round(document.querySelector('.site-foot').getBoundingClientRect().height), inner: innerWidth, scrollWidth: document.documentElement.scrollWidth, past: past.slice(0, 6) }
})()`
const FONTS = `Promise.all([...document.fonts].map((f) => f.load().catch(() => null))).then(() => document.fonts.ready).then(() => true)`
const SCROLL = `(async () => { const h = document.documentElement.scrollHeight; for (let y = 0; y <= h; y += Math.round(innerHeight * 0.6)) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 90)) } await new Promise((r) => setTimeout(r, 900)); scrollTo(0, 0); return true })()`

try {
  check('the app serves the landing', LANDING != null)
  const launched = await launchBrowser({ launch: connect, cleanup: dropBrowser })
  if (launched.skipped && process.env.POS_BROWSER_TEST === 'required') throw new Error('the browser did not start, and POS_BROWSER_TEST=required: ' + (launched.error && launched.error.message))
  if (launched.skipped) { await dropBrowser(); await app.stop(); fs.rmSync(empty, { recursive: true, force: true }); console.log('\n0 passed, 0 failed'); process.exit(0) }
  if (!launched.ok) throw launched.error
  await send('Page.enable'); await send('Runtime.enable')
  await send('Page.addScriptToEvaluateOnNewDocument', { source: SPY })
  // The page holds nothing for a program (motion.js NOT_A_READER), and a headless browser names itself in its user
  // agent: the reader's path is driven with the name a desktop Chrome gives, the program's path with its own.
  const HEADLESS_UA = await js('navigator.userAgent')
  const READER_UA = HEADLESS_UA.replace(/HeadlessChrome/g, 'Chrome').replace(/Headless/gi, '')
  // ...and a browser driven over this protocol says so in navigator.webdriver: the reader's path hides that too.
  let readerScript = null
  const asReader = async () => {
    await send('Emulation.setUserAgentOverride', { userAgent: READER_UA })
    if (!readerScript) readerScript = (await send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false })` })).identifier
  }
  // A program by its name alone (webdriver still hidden), and one by navigator.webdriver alone (a reader's name).
  const asProgram = () => send('Emulation.setUserAgentOverride', { userAgent: HEADLESS_UA })
  const asDriven = async () => {
    await send('Emulation.setUserAgentOverride', { userAgent: READER_UA })
    if (readerScript) { await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: readerScript }); readerScript = null }
  }
  await asReader()
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  handlers.push((msg) => {
    if (msg.method !== 'Fetch.requestPaused') return
    const u = new URL(msg.params.request.url)
    if (u.hostname === '127.0.0.1') send('Fetch.continueRequest', { requestId: msg.params.requestId }).catch(() => {})
    else send('Fetch.failRequest', { requestId: msg.params.requestId, errorReason: 'InternetDisconnected' }).catch(() => {})
  })

  for (const w of [390, 1280]) {
    console.log(`${w} px`)
    const rule = RULES[w]
    // A 390 px phone is 844 tall (iPhone 12 to 15); the bar on a phone has a row for "Scan a wallet" since 17.12.
    const H = w < 768 ? 844 : 800
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: H, deviceScaleFactor: 1, mobile: w < 768 })
    await send('Page.navigate', { url: LANDING })
    if (!(await until(`document.readyState === 'complete' && !!document.querySelector('#dry-live')`))) { check(`${w}: the landing loads`, false); continue }
    await js(FONTS)
    await sleep(150)
    const atLoad = await js(`[...document.querySelectorAll('.sec')].map((s) => ({ top: s.getBoundingClientRect().top, held: s.classList.contains('sec-wait') }))`)
    const onScreen = atLoad.filter((s) => s.top < H), far = atLoad.filter((s) => s.top > H * 1.15)
    check(`${w}: at load a section on screen stands as it is, and one far below is not held either (a program that never scrolls sees it)`, onScreen.length >= 1 && onScreen.every((s) => !s.held) && far.length >= 3 && far.every((s) => !s.held), JSON.stringify(atLoad))
    await js(SCROLL)
    await sleep(200)
    const m = await js(MEASURE)
    const secs = m.secs, between = secs.filter((s) => s.gap != null)
    check(`${w}: every section stands one gap below the last, ${rule.gap[0]}-${rule.gap[1]} px`, between.length >= 7 && between.every((s) => s.gap >= rule.gap[0] && s.gap <= rule.gap[1]), between.map((s) => `${s.name}:${s.gap}`).join(' '))
    const gap = Math.min(...between.map((s) => s.gap))
    const loose = secs.filter((s) => s.inner >= gap)
    check(`${w}: the gap between sections is larger than any gap inside one`, loose.length === 0, loose.map((s) => `${s.name}: ${s.inner} (${s.where})`).join(' | '))
    const open = secs.filter((s) => !s.foot)
    check(`${w}: each section opens the same way: an eyebrow, its heading, a one-line lead`, open.length >= 7 && open.every((s) => s.eye && s.order && s.lead), open.filter((s) => !(s.eye && s.order && s.lead)).map((s) => `${s.name} eye:${s.eye} order:${s.order} lead:${s.lead}`).join(' | '))
    check(`${w}: one quiet divider before each: a 1 px line fading at both ends`, secs.every((s) => s.divider), secs.filter((s) => !s.divider).map((s) => s.name).join())
    check(`${w}: scrolled through, every section has come in and none is held unseen`, await js(`!document.querySelector('.sec-wait') && [...document.querySelectorAll('.sec')].every((s) => getComputedStyle(s).opacity === '1')`))
    const anims = await js('window.__anims')
    const rises = anims.filter((a) => a.el.split(' ').includes('sec'))
    check(`${w}: each came in by fading and rising: transform and opacity only`, rises.length >= 5 && rises.every((a) => a.props.every((p) => ['offset', 'opacity', 'transform', 'easing'].includes(p))), rises.length + ' ' + [...new Set(rises.flatMap((a) => a.props))].join())
    await js(SCROLL)
    await sleep(200)
    const again = (await js('window.__anims')).filter((a) => a.el.split(' ').includes('sec'))
    check(`${w}: scrolled through a second time, no section fades in again: once only`, again.length === rises.length, `${rises.length} then ${again.length}`)
    check(`${w}: nothing shifts the layout as the page is scrolled through (CLS 0)`, (await js('window.__cls')) === 0, String(await js('window.__cls')) + ' ' + JSON.stringify(await js('window.__shifts')))
    check(`${w}: as wide as the screen, nothing past its edges`, m.inner === w && m.scrollWidth <= w && m.past.length === 0, JSON.stringify({ inner: m.inner, sw: m.scrollWidth, past: m.past }))
    check(`${w}: the footer stays under ${rule.foot} px`, m.foot > 120 && m.foot <= rule.foot, String(m.foot))
    if (w > 640) footCheck(w, await js(FOOT_COLS))
  }

  // The footer's long column at 1024 too, where the brand still stands beside the columns and each column is narrower,
  // and at 800, between 641 and 900, where the brand stands above the columns and the long one still spans two.
  for (const w of [1024, 800]) {
    console.log(`${w} px`)
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: false })
    await send('Page.navigate', { url: LANDING })
    if (!(await until(`document.readyState === 'complete' && !!document.querySelector('#dry-live')`))) { check(`${w}: the landing loads`, false); continue }
    await js(FONTS); await js(SCROLL); await sleep(200); footCheck(w, await js(FOOT_COLS))
  }

  // Outside review of #569: a held section must never stay blank for a reader the observer does not serve.
  console.log('never held for long, or for anyone it would leave blank')
  {
    const BAND = `(() => { const s = document.getElementById('faq'); scrollTo(0, s.offsetTop - innerHeight * 1.05); return true })()`
    const faq = `(() => { const s = document.getElementById('faq'); return { held: s.classList.contains('sec-wait'), opacity: getComputedStyle(s).opacity, rose: window.__anims.filter((a) => a.el.split(' ').includes('faq')).length } })()`
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    const fresh = async (url = LANDING) => { await send('Page.navigate', { url: 'about:blank' }); await until(`location.href === 'about:blank'`); await send('Page.navigate', { url }); await until(`document.readyState === 'complete' && !!document.querySelector('#dry-live')`); await sleep(150) }
    await fresh()
    await js(BAND); await sleep(250)
    const near = await js(faq)
    await sleep(1600)
    const unseen = await js(faq)
    // Owner, 16.12: the wait is counted only while some of it shows (a slow reader still gets it played), so held just
    // below the screen it stays held; a sliver of it on screen, with no scroll after, stands 1.5 s later.
    check('a section just below the screen is held, and stays held while none of it shows (nothing blank is on screen)', near.held && unseen.held, JSON.stringify({ near, unseen }))
    await js(`(() => { const s = document.getElementById('faq'); scrollTo(0, s.offsetTop - innerHeight + 30); return true })()`); await sleep(250)
    const sliver = await js(faq)
    await sleep(1600)
    const later = await js(faq)
    check('...and once a sliver of it shows with no scroll after, after 1.5 s it stands, without playing', sliver.held && !later.held && later.opacity === '1' && later.rose === 0, JSON.stringify({ sliver, later }))
    // A section in the middle of the page (the last one cannot be scrolled past), measured where it stands.
    const mid = `(() => { const s = document.getElementById('mcp'); return { held: s.classList.contains('sec-wait'), rose: window.__anims.filter((a) => a.el.split(' ').includes('agents')).length } })()`
    await fresh()
    await js(`(() => { const r = document.getElementById('mcp').getBoundingClientRect(); scrollTo(0, r.top + scrollY - innerHeight * 1.05); return true })()`); await sleep(250)
    const band = await js(mid)
    await js(`(() => { const r = document.getElementById('mcp').getBoundingClientRect(); scrollTo(0, r.bottom + scrollY + 40); return true })()`); await sleep(250)
    const past = await js(mid)
    check('...and one the reader jumps past, above the screen, stands at once, without playing', band.held && !past.held && past.rose === 0, JSON.stringify({ band, past }))
    await fresh()
    await js(BAND); await sleep(250)
    const before = await js(faq)
    await js(`window.dispatchEvent(new Event('beforeprint')); true`)
    check('a page about to be printed lets every held section stand', before.held && !(await js(faq)).held && (await js(`!document.querySelector('.sec-wait')`)), JSON.stringify(before))
    await fresh(LANDING + '#faq')
    await js(`scrollTo(0, 0); true`); await sleep(100)
    await js(BAND); await sleep(250)
    const none = `!document.querySelector('.sec-wait') && window.__anims.filter((a) => a.el.split(' ').includes('sec')).length === 0`
    check('a page opened at a link to a place on it holds nothing, and nothing rises', await js(none))
    await fresh(LANDING + '#no-such-place')
    const top = await js('scrollY')
    await js(BAND); await sleep(250)
    check('...even a link that has not moved the page (the address alone says it was not opened at the top)', top === 0 && (await js(none)), String(top))
    await asProgram()
    await fresh()
    await js(BAND); await sleep(250)
    check('a headless browser (a crawler, a screenshot tool), known by its name, is held nothing, and nothing rises', await js(none))
    await asDriven()
    await fresh()
    await js(BAND); await sleep(250)
    check('...and a browser driven by a program (navigator.webdriver) likewise', await js(none))
    await asReader()
  }

  console.log('reduced motion')
  for (const w of [390, 1280]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: w < 768 })
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    await send('Page.navigate', { url: LANDING })
    await until(`document.readyState === 'complete' && !!document.querySelector('#dry-live')`)
    await sleep(150)
    await js(`document.getElementById('faq').scrollIntoView(); true`)
    await sleep(100)
    check(`${w}: under reduced motion no section waits or moves: every one is there at once`, await js(`!document.querySelector('.sec-wait') && [...document.querySelectorAll('.sec')].every((s) => getComputedStyle(s).opacity === '1') && window.__anims.length === 0`))
  }
  await send('Emulation.setEmulatedMedia', { features: [] })
} catch (e) {
  check('the browser run', false, e && e.message)
} finally {
  await dropBrowser()
  await app.stop()
  try { fs.rmSync(empty, { recursive: true, force: true }) } catch (_) {}
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
