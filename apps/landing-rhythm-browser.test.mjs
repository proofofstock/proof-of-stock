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
//   - the hero (owner, 23.12: "the headline is squeezed"): at 1440 and 1920 the headline takes at most three lines; from
//     1024 up each count's label stands on one line, all three of one height; at every width each count's number and
//     label share a centre within 1 px, labels are 14 px and stand on one line at 768 and 360 too; a number is at least
//     36 px from 1440 up, about 32 at 768 and about 26 on a phone, and from 1024 up the three (owner, 24.12: the agents' count left the strip) stand in a band of at most
//     940 px centred under the hero (owner, 24.12: "it looks silly, make it bigger on desktop"); "How we count" is 24 px
//     tall at least, the kicker is one line from 768 and on a phone breaks before "Base" with no hanging dot (one line ending in
//     "Base" while no-rh hides Robinhood Chain), and no dot
//     before a second line in the card is seen; at 1920, 1440, 1024, 768, 390 and 360
//     nothing runs past the screen's edge;
//   - the counts' roll (owner, 24.12: a roll from zero showed 2,959 for 23,268 for seconds): with numbers in the
//     served page, every number is final within 1 s of the load, no value under 85% of it is ever shown and the roll
//     lasts at most 750 ms; under reduced motion, with the strip off screen at load, or without script, the server's
//     numbers stand and never change;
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
import { chromeEnv, closeBrowser, killOnExit, BROWSER_SPAWN } from './browser-teardown.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'
import { ledgerAnswer } from './landing-ledger.fixture.mjs'
import { trustStripHtml, withTrustStrip } from './stocks-trust-strip.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  const l = '  FAIL ' + label + (detail ? ': ' + detail : '')
  failed++; console.log(l)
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

/** The gap between sections and the footer's cap, by width (the footer had grown taller than a phone's screen). */
// foot at 1280: 360, was 340 (22.12, Integrators added to Company per owner: the Company column's eighth link);
// 380 since 23.12, About added to Company per owner: its ninth link.
const RULES = { 1280: { gap: [112, 128], foot: 380 }, 390: { gap: [64, 72], foot: 600 } }

const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-rhythm-'))
const app = createStocksWeb({ listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null,
  example: { enabled: true, run: async () => ({ status: 200, body: ledgerAnswer() }) } })
const { port } = await app.start(0, '127.0.0.1')
const ORIGIN = `http://127.0.0.1:${port}`
let LANDING = null
for (const p of ['/stocks/', '/']) { const r = await fetch(ORIGIN + p, { headers: { accept: 'text/html' } }); if (r.status === 200 && /id="hero-ev"/.test(await r.text())) { LANDING = ORIGIN + p; break } }

// ── the browser, driven over the DevTools protocol ──────────────────────────────────────────────────────────────────
let profile = null, proc = null, ws = null, nextId = 1
const pending = new Map(), handlers = []
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-rhythm-chrome-'))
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
const dropBrowser = async () => {
  try { ws && ws.close() } catch (_) {}
  ws = null
  await closeBrowser(proc, profile)
}
// A run that ends early (the required line of a lock, a signal) leaves no browser and no profile behind
// (apps/browser-teardown.mjs killOnExit). After dropBrowser this finds nothing left to do.
killOnExit(() => [proc, profile])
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

// The landing's footer since 23.12 is one row of links (apps/stocks-landing-foot.mjs); the other pages keep the columns,
// measured on their own pages. The row: no link wraps inside itself, and it takes at most two lines on a wide screen.
const FOOT_ROW = `(() => {
  const ls = [...document.querySelectorAll('.site-foot .sf-row > .sf-link')].filter((a) => a.getBoundingClientRect().height > 0)
  const box = (a) => { const r = a.getBoundingClientRect(); return { t: Math.round(r.top), h: Math.round(r.height), rects: a.getClientRects().length } }
  const b = ls.map(box)
  return { n: ls.length, lines: [...new Set(b.map((x) => x.t))].length, wrapped: b.filter((x) => x.rects > 1).length, cols: document.querySelectorAll('.site-foot .sf-col').length }
})()`
const footCheck = (w, f) => {
  // A phone gives the row up to five short lines (outside review of #746: tidy at 390 too); a wide screen two.
  const most = w > 640 ? 2 : 5
  check(`${w}: the footer is one row of about a dozen links, none wrapping inside itself, on at most ${most === 2 ? 'two' : 'five'} lines, and no columns`, f.n >= 12 && f.n <= 15 && f.wrapped === 0 && f.lines <= most && f.cols === 0, JSON.stringify(f))
}

// The other pages' footer (apps/stocks-nav.mjs, siteFootCols), measured on /now with the same style.css. Its long column on a wide screen (owner, 22.12: "the footer looks crooked"): it runs in two halves, filled down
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
const footColCheck = (w, f) => {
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
    const h = s.querySelector('h2')
    const order = eye && h ? !!(eye.compareDocumentPosition(h) & 4) : false
    // the lead: the first line of text after the heading, in the section's group, within a short reach of it
    const lead = h ? [...document.querySelectorAll('.sec-lead, .seal-line')].some((l) => (h.compareDocumentPosition(l) & 4) && group.some((g) => g.contains(l)) && top(l) >= bot(h) - 1 && top(l) - bot(h) < 90) : false
    const after = getComputedStyle(s, '::after')
    out.push({ name: (s.id || s.className).slice(0, 30), foot: s.tagName === 'FOOTER', line: s.classList.contains('cut-line'), gap: p ? Math.round(top(s) - bot(p)) : null, inner, where: where.slice(0, 80), eye: !!eye, order, lead,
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
// The counts as the live page shows them: this server reads no list, so its strip is dashes. A synthetic strip with
// figures of the live page's size (every number made up), put in place of it, so the labels are measured as they read.
const STRIP = trustStripHtml([
  { key: 'checks', n: 23456, span: { days: 30, with_data: 30 } },
  { key: 'agents', n: 321, days: 30, whole: true, since: null, definition: 'x', named: 3, known: [], checked: { n: 54, days: 30, since: null, atLeast: false } },
  { key: 'tokens', n: 1357, lists: [{ chain: 'base', issuer: 'coinbase', records: 400 }, { chain: 'base', issuer: 'dinari', records: 300 }, { chain: 'robinhood', issuer: 'robinhood', records: 557 }, { chain: 'robinhood', issuer: 'ondo', records: 100 }] },
  { key: 'lookalikes', n: 6100, chains: ['base', 'robinhood'], per: [{ chain: 'base', n: 3000 }, { chain: 'robinhood', n: 3100 }] },
])
const HERO = `(() => {
  const t = document.getElementById('trust'); const d = document.createElement('div'); d.innerHTML = ${JSON.stringify(STRIP)}; t.replaceWith(d.firstElementChild)
  const h1 = document.querySelector('.hero .headline'), lh = parseFloat(getComputedStyle(h1).lineHeight)
  const labels = [...document.querySelectorAll('#trust .ts-label')].map((l) => Math.round(l.getBoundingClientRect().height / parseFloat(getComputedStyle(l).lineHeight)))
  const heights = [...document.querySelectorAll('#trust .ts-label')].map((l) => Math.round(l.getBoundingClientRect().height))
  // Where the text itself stands, not its box: the number's and the label's centres in each cell.
  const mid = (e) => { const r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(); return (b.left + b.right) / 2 }
  const off = [...document.querySelectorAll('#trust .ts-cell')].map((c) => Math.round(Math.abs(mid(c.querySelector('.ts-n')) - mid(c.querySelector('.ts-label'))) * 10) / 10)
  const how = document.querySelector('#trust .ts-how').getBoundingClientRect()
  // The kicker: how many lines, and where "Base · Robinhood Chain" starts (lead, 23.12: no dot hanging at a line's end).
  // Both states of the no-rh switch (#169): as shipped (Robinhood Chain hidden) and with the class removed.
  const kick = document.querySelector('.hero .kicker'), chains = kick.querySelector('.kicker-chains'), sep = kick.querySelector('.kicker-sep')
  const kickerNow = () => {
    const k = kick.getBoundingClientRect(), c = chains.getBoundingClientRect()
    return { lines: Math.round(k.height / parseFloat(getComputedStyle(kick).lineHeight)), sep: !!sep && sep.getClientRects().length > 0, ownLine: c.left - k.left < 1 && c.top > k.top + 1, text: kick.innerText.trim() }
  }
  const hidRh = document.body.classList.contains('no-rh')
  const kNoRh = kickerNow()
  document.body.classList.remove('no-rh')
  const kRh = kickerNow()
  if (hidRh) document.body.classList.add('no-rh')
  const seps = [...document.querySelectorAll('.ev .ev-sep')].map((e) => Math.round(e.getBoundingClientRect().width))
  const labelPx = parseFloat(getComputedStyle(document.querySelector('#trust .ts-label')).fontSize)
  const numPx = parseFloat(getComputedStyle(document.querySelector('#trust .ts-n')).fontSize)
  const band = document.getElementById('trust').getBoundingClientRect(), heroBox = document.querySelector('.hero').getBoundingClientRect()
  const strip = { w: Math.round(band.width), centre: Math.round(Math.abs((band.left + band.right) / 2 - (heroBox.left + heroBox.right) / 2) * 10) / 10 }
  // Each number's and label's text inside its own column, and the band inside the screen (the body clips sideways, so
  // the page's scroll width alone would hide a cut).
  const text = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect() }
  const spill = [...document.querySelectorAll('#trust .ts-cell')].flatMap((c) => { const cb = c.getBoundingClientRect(); return [c.querySelector('.ts-n'), c.querySelector('.ts-label')].filter((e) => { const t = text(e); return t.left < cb.left - 1 || t.right > cb.right + 1 }).map((e) => e.className + ':' + e.textContent) })
  const inside = band.left >= -1 && band.right <= innerWidth + 1
  // The card beside the headline, not under it: the hero is the page's wide column (owner, 23.12: "the headline is squeezed").
  const h1r = h1.getBoundingClientRect(), evr = document.getElementById('hero-ev').getBoundingClientRect()
  const beside = { ok: evr.left >= h1r.right - 1 && evr.top < h1r.bottom, hero: Math.round(heroBox.width), card: Math.round(evr.width), mcp: Math.round(document.getElementById('mcp').getBoundingClientRect().width) }
  return { beside, numPx, strip, spill, inside, lines: Math.round(h1.getBoundingClientRect().height / lh), labels, heights, off, how: Math.round(how.height), hidRh, kNoRh, kRh, seps, labelPx, hero: Math.round(document.querySelector('.hero').getBoundingClientRect().height), sw: document.documentElement.scrollWidth, w: innerWidth }
})()`
const FONTS = `Promise.all([...document.fonts].map((f) => f.load().catch(() => null))).then(() => document.fonts.ready).then(() => true)`
// Waits are for the page's own state, never for a length of time: a loaded machine draws frames late, and a fixed sleep
// then measures a page that has not caught up. FRAMES: the page has drawn two frames and run what they queued, so the
// observers have heard of a scroll. SETTLED: the fonts are in and every animation that ends has ended (the pulsing dot
// never does, so it is not waited for).
const FRAMES = `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => r(true), 0))))`
const SETTLED = `(async () => {
  await ${FRAMES}
  await document.fonts.ready
  await Promise.all(document.getAnimations().filter((a) => Number.isFinite(a.effect.getComputedTiming().endTime)).map((a) => a.finished.catch(() => null)))
  return ${FRAMES}
})()`
const SCROLL = `(async () => {
  const h = document.documentElement.scrollHeight
  for (let y = 0; y <= h; y += Math.round(innerHeight * 0.6)) { scrollTo(0, y); await ${FRAMES} }
  await ${SETTLED}
  scrollTo(0, 0)
  return ${SETTLED}
})()`
// The longest hold, as motion.js writes it: its last `var HOLD_MAX_MS`, the value the section waits are armed with.
const HOLD_MS = Number([...fs.readFileSync(new URL('./stocks-web/motion.js', import.meta.url), 'utf8').matchAll(/var HOLD_MAX_MS = (\d+)/g)].pop()?.[1])
// The hold's own clock, for the reading-pace check: motion.js's HOLD_MAX_MS timers run on a clock that moves only when
// the test says so, so the pace read is the pace written however late a frame comes. Every other timer is the browser's.
// __caught counts the timers it took: none would mean the check ran on real time, and fails it.
const HOLD_CLOCK = `(() => {
  const set = window.setTimeout.bind(window), clear = window.clearTimeout.bind(window), held = new Map()
  let now = 0, id = 1e9
  window.__caught = 0
  window.setTimeout = (fn, ms, ...a) => { if (ms !== ${HOLD_MS}) return set(fn, ms, ...a); window.__caught++; held.set(++id, { fn, at: now + ms }); return id }
  window.clearTimeout = (t) => { if (!held.delete(t)) clear(t) }
  window.__advance = (ms) => { now += ms; for (const [t, h] of [...held]) if (h.at <= now && held.delete(t)) h.fn() }
})()`

try {
  check('the app serves the landing', LANDING != null)
  const launched = await launchBrowser({ launch: connect, cleanup: dropBrowser })
  if (launched.skipped && process.env.POS_BROWSER_TEST === 'required') throw new Error('the browser did not start, and POS_BROWSER_TEST=required: ' + (launched.error && launched.error.message))
  if (launched.skipped) { await dropBrowser(); await app.stop(); fs.rmSync(empty, { recursive: true, force: true }); console.log('\n0 passed, 0 failed'); process.exit(0) }
  if (!launched.ok) throw launched.error
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
  // The requests in flight, and when one last started or ended: what quiet() waits out.
  const inFlight = new Map()
  let lastNetwork = Date.now()
  handlers.push((msg) => {
    if (msg.method === 'Network.requestWillBeSent') inFlight.set(msg.params.requestId, msg.params.request.url)
    else if (msg.method === 'Network.loadingFinished' || msg.method === 'Network.loadingFailed') inFlight.delete(msg.params.requestId)
    else return
    lastNetwork = Date.now()
  })
  // Before a layout is read: nothing in flight for NET_QUIET_MS (what a late answer draws has then been drawn), and the
  // page settled. A page that never goes quiet fails by name.
  const NET_QUIET_MS = 1000
  const quiet = async (label) => {
    await js(SETTLED)
    const t = Date.now()
    while ((inFlight.size || Date.now() - lastNetwork < NET_QUIET_MS) && Date.now() - t < 15000) await sleep(50)
    if (inFlight.size || Date.now() - lastNetwork < NET_QUIET_MS) check(`${label}: the network goes quiet`, false, JSON.stringify([...inFlight.values()].slice(0, 5)))
    await js(SETTLED)
  }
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
    if (msg.method !== 'Fetch.requestPaused' || msg.params.responseStatusCode != null) return
    const u = new URL(msg.params.request.url)
    if (u.hostname === '127.0.0.1') send('Fetch.continueRequest', { requestId: msg.params.requestId }).catch(() => {})
    else send('Fetch.failRequest', { requestId: msg.params.requestId, errorReason: 'InternetDisconnected' }).catch(() => {})
  })

  // The hero at the owner's widths (23.12): the headline on at most three lines and each count's label on one line on a
  // wide screen; on a phone a label may wrap; nowhere past the screen's edge.
  for (const [w, h] of [[1920, 910], [1440, 900], [1024, 768], [768, 1024], [390, 844], [360, 800]]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 })
    await send('Page.navigate', { url: LANDING })
    if (!(await until(`document.readyState === 'complete' && !!document.querySelector('#trust')`))) { check(`${w}: the landing loads`, false); continue }
    await js(FONTS)
    const m = await js(HERO)
    if (w >= 1440) {
      check(`${w}: the headline takes at most three lines`, m.lines >= 2 && m.lines <= 3, JSON.stringify(m))
      check(`${w}: the card stands beside the headline, the hero as wide as the page's wide column`, m.beside.ok && Math.abs(m.beside.hero - m.beside.mcp) <= 1, JSON.stringify(m.beside))
    }
    // The counts (lead, 23.12: "uneven, not centred"): every label one line and of one height where the three stand in a
    // row; number and label on one centre line in each column, at every width; the link at least 24 px tall.
    if (w >= 768 || w === 360) check(`${w}: each count's label stands on one line, all three of one height`, m.labels.length === 3 && m.labels.every((n) => n === 1) && new Set(m.heights).size === 1, JSON.stringify({ labels: m.labels, heights: m.heights }))
    check(`${w}: each count's number and label share a centre, within 1 px`, m.off.length === 3 && m.off.every((d) => d <= 1), JSON.stringify(m.off))
    check(`${w}: "How we count" is at least 24 px tall`, m.how >= 24, String(m.how))
    check(`${w}: the labels are 14 px`, m.labelPx === 14, String(m.labelPx))
    // Owner, 24.12: bigger on desktop. About 40 px from 1200 up, about 32 at 768, about 26 on a phone.
    const size = w >= 1440 ? [36, 40] : w >= 1024 ? [32, 40] : w >= 768 ? [30, 34] : [25, 27]
    check(`${w}: each count's number is ${size[0]}-${size[1]} px`, m.numPx >= size[0] && m.numPx <= size[1], String(m.numPx))
    if (w >= 1024) check(`${w}: the counts stand in a band of at most 940 px, centred under the hero`, m.strip.w <= 940 && m.strip.w >= 880 && m.strip.centre <= 1, JSON.stringify(m.strip))
    if (w >= 768) check(`${w}: the kicker is one line, both chains named after a dot`, m.kRh.lines === 1 && m.kRh.sep, JSON.stringify(m.kRh))
    else check(`${w}: the kicker breaks before "Base": "Base · Robinhood Chain" starts the second line and no dot is left at either edge`, m.kRh.lines === 2 && !m.kRh.sep && m.kRh.ownLine && m.kRh.text.split('\n').map((l) => l.trim().toUpperCase()).join('|') === 'RWA: TOKENIZED STOCKS|BASE · ROBINHOOD CHAIN', JSON.stringify(m.kRh))
    check(`${w}: while the page hides Robinhood Chain (as shipped), the kicker is one line ending in "Base", no dot hanging`, m.hidRh && m.kNoRh.lines === 1 && m.kNoRh.text.toUpperCase() === 'RWA: TOKENIZED STOCKS · BASE', JSON.stringify(m.kNoRh))
    check(`${w}: no second line in the card shows its leading dot`, m.seps.every((x) => x <= 1), JSON.stringify(m.seps))
    check(`${w}: the hero runs past neither edge of the screen`, m.sw <= w && m.w === w, JSON.stringify(m))
    check(`${w}: every count's number and label stay inside their own column, and the band inside the screen`, m.spill.length === 0 && m.inside, JSON.stringify({ spill: m.spill, inside: m.inside }))
  }

  // The strip as this server serves it, every cell a dash with "· not counted" (outside review of #757): at 700-800 px,
  // where the three stand in a row in the least room, each longer label stays inside its own column: it may wrap there,
  // onto two lines at most, but never runs into its neighbour.
  for (const w of [700, 768, 800]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false })
    await send('Page.navigate', { url: LANDING })
    if (!(await until(`document.readyState === 'complete' && !!document.querySelector('#trust .ts-off')`))) { check(`${w}: the landing loads with its dash strip`, false); continue }
    await js(FONTS)
    const d = await js(`(() => {
      const text = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect() }
      return [...document.querySelectorAll('#trust .ts-cell')].map((c) => { const l = c.querySelector('.ts-label'), cb = c.getBoundingClientRect(), t = text(l)
        return { label: l.textContent, off: c.classList.contains('ts-off'), spill: t.left < cb.left - 1 || t.right > cb.right + 1, lines: Math.round(l.getBoundingClientRect().height / parseFloat(getComputedStyle(l).lineHeight)) } })
    })()`)
    check(`${w}: each "· not counted" label stays inside its own column, on two lines at most`, d.length === 3 && d.every((x) => x.off && !x.spill && x.lines <= 2), JSON.stringify(d))
  }

  // The counts' roll, on a page the server built with numbers in it (this server reads no list, so the served strip is
  // put in on the way to the browser, the realistic STRIP above). Every change to a number's text is noted with its time.
  console.log('the counts\' roll')
  {
    const ROLL_SPY = `(() => {
      // From DOMContentLoaded on: the parser writing the numbers in is not a change.
      window.__roll = []; let on = false
      document.addEventListener('DOMContentLoaded', () => { on = true })
      new MutationObserver((ms) => { if (on) for (const m of ms) { const el = (m.target.nodeType === 3 ? m.target.parentElement : m.target); if (el && el.matches && el.matches('#trust .ts-n')) window.__roll.push({ i: [...document.querySelectorAll('#trust .ts-n')].indexOf(el), text: el.textContent, t: performance.now() }) } })
        .observe(document, { subtree: true, childList: true, characterData: true })
    })()`
    const spy = (await send('Page.addScriptToEvaluateOnNewDocument', { source: ROLL_SPY })).identifier
    await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true }); await send('Network.setBypassServiceWorker', { bypass: true })
    await send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Document', requestStage: 'Response' }, { urlPattern: '*' }] })
    const rewrite = async (msg) => {
      if (msg.method !== 'Fetch.requestPaused' || msg.params.responseStatusCode == null) return
      const b = await send('Fetch.getResponseBody', { requestId: msg.params.requestId })
      const html = b.base64Encoded ? Buffer.from(b.body, 'base64').toString('utf8') : b.body
      await send('Fetch.fulfillRequest', { requestId: msg.params.requestId, responseCode: msg.params.responseStatusCode, responseHeaders: msg.params.responseHeaders, body: Buffer.from(withTrustStrip(html, STRIP)).toString('base64') }).catch(() => {})
    }
    handlers.unshift(rewrite)
    const ROLL = `(() => {
      const nav = performance.getEntriesByType('navigation')[0]
      const els = [...document.querySelectorAll('#trust .ts-n')]
      return { load: nav ? nav.loadEventEnd : null, now: performance.now(), texts: els.map((e) => e.textContent), ns: els.map((e) => Number(e.getAttribute('data-n'))), roll: window.__roll }
    })()`
    const SERVED = [...STRIP.matchAll(/data-n="(\d+)">([^<]*)</g)].map((x) => x[2])
    const open = async (w, h, url = LANDING) => {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 })
      await send('Page.navigate', { url: 'about:blank' }); await until(`location.href === 'about:blank'`)
      await send('Page.navigate', { url: url + (url.includes('?') ? '&' : '?') + 'roll=' + Date.now() })
      return until(`document.readyState === 'complete' && !!document.querySelector('#trust .ts-n[data-n]')`)
    }
    // On screen at load: a short roll from near the number to it.
    check('the served page carries the three numbers', await open(1440, 900) && SERVED.length === 3)
    await sleep(1500)
    const r = await js(ROLL)
    const shown = r.roll.filter((x) => /^[\d,]+$/.test(x.text))
    const low = shown.filter((x) => Number(x.text.replace(/,/g, '')) < r.ns[x.i] * 0.85)
    const last = r.roll.length ? Math.max(...r.roll.map((x) => x.t)) : null, first = r.roll.length ? Math.min(...r.roll.map((x) => x.t)) : null
    check('1440: the numbers still roll, each from near its number up to it', r.roll.length >= 6 && new Set(r.roll.map((x) => x.i)).size === 3, JSON.stringify(r.roll.slice(0, 6)))
    check('1440: every number ends on the server\'s own text', JSON.stringify(r.texts) === JSON.stringify(SERVED), JSON.stringify({ texts: r.texts, SERVED }))
    check('1440: every number is final within 1 s of the load', last != null && r.load != null && last - r.load <= 1000, JSON.stringify({ load: r.load, last }))
    check('1440: no value under 85% of its number is ever shown', low.length === 0, JSON.stringify(low.slice(0, 4)))
    check('1440: the roll lasts at most 750 ms', last != null && last - first <= 750, String(last - first))
    // Under reduced motion: the numbers stand from the first paint.
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    await open(1440, 900); await sleep(1000)
    const still = await js(ROLL)
    check('under reduced motion the numbers stand at once and never change', still.roll.length === 0 && JSON.stringify(still.texts) === JSON.stringify(SERVED), JSON.stringify(still))
    await send('Emulation.setEmulatedMedia', { features: [] })
    // Off screen at load (a short phone screen): never rolled, not even once it is scrolled to.
    await open(390, 560)
    const below = await js(`document.getElementById('trust').getBoundingClientRect().top > innerHeight`)
    await sleep(300)
    await js(`document.getElementById('trust').scrollIntoView({ block: 'center' }); true`); await sleep(1000)
    const off = await js(ROLL)
    check('a strip off screen at load stands: its numbers never roll, even once scrolled to', below && off.roll.length === 0 && JSON.stringify(off.texts) === JSON.stringify(SERVED), JSON.stringify({ below, roll: off.roll.slice(0, 3), texts: off.texts }))
    // Without script: the server's numbers, never a dash or zero.
    await send('Emulation.setScriptExecutionDisabled', { value: true })
    await open(1440, 900); await sleep(300)
    const nojs = await js(`[...document.querySelectorAll('#trust .ts-n')].map((e) => e.textContent)`)
    check('without script the server\'s numbers stand', JSON.stringify(nojs) === JSON.stringify(SERVED), JSON.stringify(nojs))
    await send('Emulation.setScriptExecutionDisabled', { value: false })
    handlers.splice(handlers.indexOf(rewrite), 1)
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: spy })
  }

  for (const w of [390, 1280]) {
    console.log(`${w} px`)
    const rule = RULES[w]
    // A 390 px phone is 844 tall (iPhone 12 to 15); the bar on a phone has a row for "Scan a wallet" since 17.12.
    const H = w < 768 ? 844 : 800
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: H, deviceScaleFactor: 1, mobile: w < 768 })
    inFlight.clear()
    await send('Page.navigate', { url: LANDING })
    if (!(await until(`document.readyState === 'complete' && !!document.querySelector('#mcp')`))) { check(`${w}: the landing loads`, false); continue }
    await js(FONTS)
    await sleep(150)
    const atLoad = await js(`[...document.querySelectorAll('.sec')].map((s) => ({ top: s.getBoundingClientRect().top, held: s.classList.contains('sec-wait') }))`)
    const onScreen = atLoad.filter((s) => s.top < H), far = atLoad.filter((s) => s.top > H * 1.15)
    check(`${w}: at load a section on screen stands as it is, and one far below is not held either (a program that never scrolls sees it)`, onScreen.every((s) => !s.held) && far.length >= 3 && far.every((s) => !s.held), JSON.stringify(atLoad))
    await js(SCROLL)
    await quiet(`${w}`)
    const m = await js(MEASURE)
    const secs = m.secs, between = secs.filter((s) => s.gap != null)
    check(`${w}: every section stands one gap below the last, ${rule.gap[0]}-${rule.gap[1]} px`, between.length >= 5 && between.every((s) => s.gap >= rule.gap[0] && s.gap <= rule.gap[1]), between.map((s) => `${s.name}:${s.gap}`).join(' '))
    const gap = Math.min(...between.map((s) => s.gap))
    const loose = secs.filter((s) => s.inner >= gap)
    check(`${w}: the gap between sections is larger than any gap inside one`, loose.length === 0, loose.map((s) => `${s.name}: ${s.inner} (${s.where})`).join(' | '))
    // The home cut (owner, 24.12) made the comparison and the look-alikes one line each; the owner brought them back as
    // sections (25.12): no line stands in for a section any more, and each opens as every other does.
    const lines = secs.filter((s) => s.line), open = secs.filter((s) => !s.foot && !s.line)
    check(`${w}: no line of the home cut is left: the comparison and the look-alikes are sections again`, lines.length === 0 && open.some((s) => s.name === 'dry-run') && open.some((s) => s.name === 'findings'), lines.map((s) => s.name).join() + ' / ' + open.map((s) => s.name).join())
    check(`${w}: each section opens the same way: an eyebrow, its heading, a one-line lead`, open.length >= 3 && open.every((s) => s.eye && s.order && s.lead), open.filter((s) => !(s.eye && s.order && s.lead)).map((s) => `${s.name} eye:${s.eye} order:${s.order} lead:${s.lead}`).join(' | '))
    check(`${w}: one quiet divider before each: a 1 px line fading at both ends`, secs.every((s) => s.divider), secs.filter((s) => !s.divider).map((s) => s.name).join())
    check(`${w}: scrolled through, every section has come in and none is held unseen`, await js(`!document.querySelector('.sec-wait') && [...document.querySelectorAll('.sec')].every((s) => getComputedStyle(s).opacity === '1')`))
    const anims = await js('window.__anims')
    const rises = anims.filter((a) => a.el.split(' ').includes('sec'))
    check(`${w}: each came in by fading and rising: transform and opacity only`, rises.length >= 5 && rises.every((a) => a.props.every((p) => ['offset', 'opacity', 'transform', 'easing'].includes(p))), rises.length + ' ' + [...new Set(rises.flatMap((a) => a.props))].join())
    await js(SCROLL)
    await quiet(`${w}, scrolled again`)
    const again = (await js('window.__anims')).filter((a) => a.el.split(' ').includes('sec'))
    check(`${w}: scrolled through a second time, no section fades in again: once only`, again.length === rises.length, `${rises.length} then ${again.length}`)
    check(`${w}: nothing shifts the layout as the page is scrolled through (CLS 0)`, (await js('window.__cls')) === 0, String(await js('window.__cls')) + ' ' + JSON.stringify(await js('window.__shifts')))
    check(`${w}: as wide as the screen, nothing past its edges`, m.inner === w && m.scrollWidth <= w && m.past.length === 0, JSON.stringify({ inner: m.inner, sw: m.scrollWidth, past: m.past }))
    check(`${w}: the footer stays under ${rule.foot} px`, m.foot > 120 && m.foot <= rule.foot, String(m.foot))
    footCheck(w, await js(FOOT_ROW))
  }

  // The footer's row at 1024 and at 800 too, where it has less room.
  for (const w of [1024, 800]) {
    console.log(`${w} px`)
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: false })
    inFlight.clear()
    await send('Page.navigate', { url: LANDING })
    if (!(await until(`document.readyState === 'complete' && !!document.querySelector('#mcp')`))) { check(`${w}: the landing loads`, false); continue }
    await js(FONTS); await js(SCROLL); await quiet(`${w}`); footCheck(w, await js(FOOT_ROW))
  }

  // The column footer of every other page, on /now: under its cap at 1280 and on a phone, and its long column in two
  // halves at 1280, 1024 and 800 (the landing's own footer is the row above).
  const COLS_PAGE = LANDING.replace(/\/$/, '/now')
  for (const w of [1280, 1024, 800, 390]) {
    console.log(`${w} px, /now`)
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: w <= 640 })
    inFlight.clear()
    await send('Page.navigate', { url: COLS_PAGE })
    if (!(await until(`document.readyState === 'complete' && !!document.querySelector('.site-foot .sf-col')`))) { check(`${w}: /now loads with the column footer`, false); continue }
    await js(FONTS); await quiet(`${w}, /now`)
    const cap = RULES[w]?.foot
    if (cap) { const h = await js(`Math.round(document.querySelector('.site-foot').getBoundingClientRect().height)`); check(`${w}: the footer stays under ${cap} px on a page with the columns (/now)`, h > 120 && h <= cap, String(h)) }
    if (w > 640) footColCheck(w, await js(FOOT_COLS))
  }

  // Outside review of #569: a held section must never stay blank for a reader the observer does not serve.
  console.log('never held for long, or for anyone it would leave blank')
  {
    const BAND = `(() => { const s = document.getElementById('faq'); scrollTo(0, s.offsetTop - innerHeight * 1.05); return true })()`
    const faq = `(() => { const s = document.getElementById('faq'); return { held: s.classList.contains('sec-wait'), opacity: getComputedStyle(s).opacity, rose: window.__anims.filter((a) => a.el.split(' ').includes('faq')).length } })()`
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    const fresh = async (url = LANDING) => { await send('Page.navigate', { url: 'about:blank' }); await until(`location.href === 'about:blank'`); await send('Page.navigate', { url }); await until(`document.readyState === 'complete' && !!document.querySelector('#mcp')`); await sleep(150) }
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
    // Owner, 16.12: on a phone, read at a reading pace, the $100 block never played. The block left with the home cut
    // (24.12); the same wait holds every section, so a section read at a reading pace must play: the wait is counted only
    // while some of it shows, and starts again on each scroll, so a reader who keeps scrolling, however slowly, gets it.
    await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true })
    const clock = (await send('Page.addScriptToEvaluateOnNewDocument', { source: HOLD_CLOCK })).identifier
    for (const pxs of [150, 60, 30]) {
      await fresh()
      const from = await js(`(() => { const r = document.getElementById('mcp').getBoundingClientRect(); const y = Math.max(0, r.top + scrollY - innerHeight * 1.4); scrollTo(0, y); return y })()`)
      const to = await js(`Math.round(document.getElementById('mcp').getBoundingClientRect().top + scrollY - innerHeight * 0.66)`)
      await js(FRAMES)
      const STEP_MS = 50, step = pxs * STEP_MS / 1000
      // One step: the scroll, the frames that tell the observers of it, then STEP_MS on the hold's clock.
      for (let y = from; y < to; y += step) { await js(`scrollTo(0, ${Math.round(y)}); ${FRAMES}`); await js(`window.__advance(${STEP_MS}); true`) }
      // The reader stops, for less than the longest hold; then the section has played, or never will.
      await js(`window.__advance(1200); true`)
      await until(`(() => { const s = document.getElementById('mcp'); return !s.classList.contains('sec-wait') && window.__anims.some((a) => a.el.split(' ').includes('agents')) })()`)
      const read = await js(mid), caught = await js('window.__caught')
      check(`375 px at ${pxs} px/s: the hold's timer ran on the test's clock`, caught > 0, JSON.stringify({ HOLD_MS, caught }))
      check(`375 px at ${pxs} px/s: a section read at a reading pace plays, and ends as written`, read.rose > 0 && !read.held, JSON.stringify({ read, from, to }))
    }
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: clock })
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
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
    await until(`document.readyState === 'complete' && !!document.querySelector('#mcp')`)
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
