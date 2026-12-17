// apps/stats-layout-browser.test.mjs: every block of /stats can be read at 100% zoom (owner, 11.12: "many blocks I don't
// see unless I zoom in"). The page used to fit one screen with the body clipped, so the tabs' panels got what height was
// left under the weekly block and the tiles: at 1280x800 the Overview charts were 25 px tall and every card under them
// scrolled inside itself. Now the page scrolls and each block takes the height its content needs.
//
// The page is apps/stats-layout-fixture.mjs: SYNTHETIC data with every block filled (long names, big numbers, warnings),
// and the same page with no data at all. A headless Chrome (or Edge, or Chromium) opens both under the real CSP at
// 1280x800, 1440x900, 1920x1080 and 390x844 (a phone), clicks through every tab, and checks:
//   - every block (weekly cards and tiles, the six tiles, each card of the open tab) has a box at least 120x40;
//   - no block hides its content: nothing scrolls or is cut inside a card; a wide table scrolls only inside its own
//     .sx-scroll strip, which shows a cue at its edge, and from 1280 px up no table needs to (the recorder's stop
//     reason sat out of view at the right of its table);
//   - no text is cut short with an ellipsis, and no text is under 12 px;
//   - text has a contrast of 4.5:1 or more against the page;
//   - every chart has a plot at least 120 px tall and as wide as its card;
//   - nothing is wider than the screen; a click on a tab leaves the page where it was (the radios used to sit at the
//     top of the page, and focusing one scrolled up to it); and no error reaches the console (a style the CSP drops
//     is one).
// Each size is checked in the dark scheme and the light one: headless Chrome on the CI host draws light by default, and
// the light palette's green and amber were under 4.5:1 there while a dark desktop Chrome never showed it (12.12).
//
// With no browser the suite says SKIP and passes, and in CI a browser that will not start is a SKIP too
// (apps/demo-browser-launch.mjs), unless POS_BROWSER_TEST=required or --required is given. The lock manifests pass
// --required: on the CI host (12.12) Chrome sometimes took longer than the 10 s this suite waited, every run skipped,
// and every mutation survived as a green run. A lock run with no browser is now red, never green. STATS_SHOTS=<dir>
// also saves a full-page PNG per page, width, scheme and tab there (synthetic data only).
//
// Run: node apps/stats-layout-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { serveStatsFixture } from './stats-layout-fixture.mjs'
import { launchBrowser, CHROME_FLAGS } from './demo-browser-launch.mjs'
import { chromeEnv, closeBrowser } from './browser-teardown.mjs'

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
const REQUIRED = process.env.POS_BROWSER_TEST === 'required' || process.argv.includes('--required')
if (!BROWSER || typeof WebSocket !== 'function') {
  const why = !BROWSER ? (process.env.POS_BROWSER_TEST === 'off' ? 'POS_BROWSER_TEST=off' : 'no Chrome, Edge or Chromium found (set CHROME_BIN)') : 'this Node has no WebSocket'
  if (REQUIRED) { console.log('  FAIL ' + why); process.exit(1) }
  console.log(`  SKIP the browser test: ${why}\n\n0 passed, 0 failed`)
  process.exit(0)
}

const SIZES = [[1280, 800], [1440, 900], [1920, 1080], [390, 844]]
const SCHEMES = ['dark', 'light']
const TABS = ['overview', 'visits', 'mcp', 'agents', 'recorder', 'exam', 'days', 'server']
const SHOTS = process.env.STATS_SHOTS || null
const MIN_FONT = 12, MIN_CONTRAST = 4.5, MIN_PLOT = 120

const fixture = await serveStatsFixture(0)
const ORIGIN = `http://127.0.0.1:${fixture.port}`
const PAGES = [{ name: 'full', url: ORIGIN + '/stats' }, { name: 'empty', url: ORIGIN + '/stats-empty' }]

// ── the browser, driven over the DevTools protocol ──────────────────────────────────────────────────────────────────
let profile = null, proc = null, ws = null, nextId = 1
const pending = new Map(), handlers = []
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-statslay-chrome-'))
  // Chrome's own words, kept for a start that fails (its D-Bus complaints on a host without a session bus left out).
  let said = ''
  proc = spawn(BROWSER, [...CHROME_FLAGS, `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], env: chromeEnv(profile) })
  proc.stderr.on('data', (d) => { said = (said + String(d).split(/\r?\n/).filter((l) => l && !/dbus/i.test(l)).join(' ') + ' ').slice(-600) })
  let exited = null
  proc.on('exit', (c) => { exited = c }); proc.on('error', (e) => { exited = String(e) })
  const file = path.join(profile, 'DevToolsActivePort')
  // Up to 30 s: on a loaded CI host a first start can take longer than 10 s.
  for (let i = 0; i < 300 && !fs.existsSync(file) && exited === null; i++) await sleep(100)
  if (!fs.existsSync(file)) throw new Error('ENOENT DevToolsActivePort' + (exited !== null ? ` (chrome exited: ${exited})` : '') + (said.trim() ? `; chrome said: ${said.trim().slice(-300)}` : ''))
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

// Everything measured in one pass over the page as it stands, for the tab that is open.
const MEASURE = (tab) => `(() => {
  const W = document.documentElement.clientWidth
  const box = (e) => e.getBoundingClientRect()
  const shown = (e) => { const r = box(e); return r.width > 0 && r.height > 0 }
  const name = (e) => ((e.querySelector('h2, .sx-kl') || e).textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 36)
  const inScroll = (e) => !!e.closest('.sx-scroll')
  const panel = document.querySelector('.sx-p-${tab}')
  const blocks = [...document.querySelectorAll('.px .sx-card, .px .sx-kpi, .sx-main > .sx-kpis > .sx-kpi'), ...panel.querySelectorAll('.sx-card')]
  const small = [], hidden = [], cut = [], dim = [], tiny = []
  for (const b of blocks) {
    const r = box(b)
    if (!(r.width >= 120 && r.height >= 40)) small.push(name(b) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height))
    if (b.scrollHeight > b.clientHeight + 1 || b.scrollWidth > b.clientWidth + 1) hidden.push(name(b) + ' ' + b.scrollWidth + 'x' + b.scrollHeight + ' in ' + b.clientWidth + 'x' + b.clientHeight)
  }
  // Text: every element that holds text of its own, in the blocks and on the page's top line.
  const lum = (c) => { const m = c.match(/[\\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return { l: 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]), a: m.length > 3 ? m[3] : 1 } }
  const bg = lum(getComputedStyle(document.body).backgroundColor)
  const scope = [document.querySelector('.sx-top-line'), document.querySelector('.sx-tabs'), ...blocks]
  for (const root of scope) {
    if (!root) continue
    for (const e of [root, ...root.querySelectorAll('*')]) {
      if (!shown(e) || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue
      const cs = getComputedStyle(e), fs = parseFloat(cs.fontSize)
      if (fs < ${MIN_FONT}) tiny.push(name(e) + ' ' + fs + 'px')
      // Cut: a box that clips its text. Spilled: a block whose text runs out of it into its neighbour's (a value
      // under a chart's bar wider than its day).
      if (!inScroll(e) && cs.overflowX !== 'visible' && e.scrollWidth > e.clientWidth + 1) cut.push(name(e))
      else if (cs.display !== 'inline' && cs.display !== 'contents' && e.tagName !== 'TD' && e.tagName !== 'TH' && e.scrollWidth > e.clientWidth + 1) cut.push(name(e) + ' (spills)')
      let op = 1; for (let p = e; p; p = p.parentElement) op *= Number(getComputedStyle(p).opacity)
      const fg = lum(cs.color), l = fg.l * fg.a * op + bg.l * (1 - fg.a * op)
      const ratio = (Math.max(l, bg.l) + 0.05) / (Math.min(l, bg.l) + 0.05)
      if (ratio < ${MIN_CONTRAST}) dim.push(name(e) + ' ' + ratio.toFixed(2))
    }
  }
  // Charts: a plot of some height, as wide as its card's content.
  const charts = [...document.querySelectorAll('.px-spark'), ...panel.querySelectorAll('.sx-chart')].map((c) => {
    if (c.classList.contains('px-spark')) { const r = box(c); return r.width >= 60 && r.height >= 20 ? null : 'spark ' + Math.round(r.width) + 'x' + Math.round(r.height) }
    const p = c.querySelector('.sx-plot'), s = c.querySelector('.sx-svg'), r = box(p), sr = box(s)
    return r.height >= ${MIN_PLOT} && sr.height >= ${MIN_PLOT} - 20 && r.width >= c.clientWidth - 40 ? null : name(c) + ' plot ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' svg ' + Math.round(sr.width) + 'x' + Math.round(sr.height)
  }).filter(Boolean)
  // A wide strip must say it scrolls: the cue class is set where it is wider than its box.
  const strips = [...panel.querySelectorAll('.sx-scroll')].filter((s) => shown(s) && s.scrollWidth > s.clientWidth + 1 && getComputedStyle(s).overflowX !== 'auto').map(name)
  // From 1280 px up no table needs its strip: every column, the recorder's stop reason included, is in view.
  const scrolled = W >= 1280 ? [...panel.querySelectorAll('.sx-scroll')].filter((s) => shown(s) && s.scrollWidth > s.clientWidth + 1).map((s) => name(s.closest('.sx-card')) + ' ' + s.scrollWidth + '/' + s.clientWidth) : []
  // Nothing past the screen's edges, unless a box of its own that scrolls holds it.
  const out = []
  for (const el of document.querySelectorAll('body *')) {
    const r = box(el)
    if (!(r.width > 0 && r.height > 0) || (r.right <= W + 1 && r.left >= -1)) continue
    let p = el.parentElement, held = false
    while (p && p !== document.body) { if (getComputedStyle(p).overflowX !== 'visible') { held = true; break } p = p.parentElement }
    if (!held) out.push(el.tagName.toLowerCase() + '.' + [...el.classList].join('.') + ' ' + Math.round(r.left) + '..' + Math.round(r.right))
  }
  return { inner: innerWidth, scrollWidth: document.documentElement.scrollWidth, pageScrolls: getComputedStyle(document.body).overflowY !== 'hidden' && document.body.scrollHeight <= document.body.clientHeight + 1,
    n: blocks.length, small, hidden, cut: [...new Set(cut)], tiny: [...new Set(tiny)], dim: [...new Set(dim)], charts, strips, scrolled, out: out.slice(0, 6), nOut: out.length }
})()`
const few = (a) => a.slice(0, 6).join('; ') + (a.length > 6 ? ` (+${a.length - 6})` : '')

const errors = []
try {
  // Required: a browser that will not start is a failure here, even in CI, where the launcher would skip.
  const launched = await launchBrowser({ launch: connect, cleanup: dropBrowser, env: REQUIRED ? {} : process.env })
  if (launched.skipped) { await dropBrowser(); await fixture.close(); console.log('\n0 passed, 0 failed'); process.exit(0) }
  if (!launched.ok) throw launched.error
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable')
  handlers.push((msg) => {
    if (msg.method === 'Runtime.exceptionThrown') errors.push('exception: ' + (msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text))
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push('console.error: ' + msg.params.args.map((a) => a.value ?? a.description).join(' '))
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') errors.push('log: ' + msg.params.entry.text + ' ' + (msg.params.entry.url || ''))
  })
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })

  for (const scheme of SCHEMES) for (const [w, h] of SIZES) {
    console.log(`${w}x${h} ${scheme}`)
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 })
    for (const p of PAGES) {
      errors.length = 0
      await send('Page.navigate', { url: p.url })
      if (!await until(`document.readyState === 'complete' && !!document.querySelector('.sx-panels') && document.fonts.status === 'loaded'`)) { check(`${p.name} at ${w}: loads`, false); continue }
      await sleep(100)
      const bad = { small: [], hidden: [], cut: [], tiny: [], dim: [], charts: [], strips: [], scrolled: [] }
      let page = null
      for (const tab of TABS) {
        await js(`document.querySelector('label[for="sx-t-${tab}"]').click()`)
        await sleep(60)
        const m = await js(MEASURE(tab))
        if (!page) page = m
        for (const k of Object.keys(bad)) for (const x of m[k]) bad[k].push(`${tab}: ${x}`)
        if (m.nOut) page = { ...page, out: [...(page.out || []), ...m.out.map((x) => `${tab}: ${x}`)], nOut: (page.nOut || 0) + m.nOut }
        if (m.scrollWidth > w) page = { ...page, scrollWidth: Math.max(page.scrollWidth, m.scrollWidth) }
        if (SHOTS && (p.name === 'full' || tab === 'overview')) {
          const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
          fs.writeFileSync(path.join(SHOTS, `${p.name}-${w}-${scheme}-${tab}.png`), Buffer.from(shot.data, 'base64'))
        }
      }
      // A tab clicked further down the page leaves the page where it was (or as far down as a shorter panel allows).
      const jump = await js(`(async () => { document.querySelector('label[for="sx-t-overview"]').click(); const t = document.querySelector('.sx-tabs'); scrollTo(0, t.getBoundingClientRect().top + scrollY - 40); const y0 = scrollY; document.querySelector('label[for="sx-t-visits"]').click(); await new Promise((r) => setTimeout(r, 150)); return { y0, y1: scrollY, max: document.documentElement.scrollHeight - innerHeight } })()`)
      const at = `${p.name} page at ${w}${scheme === 'light' ? ' (light)' : ''}`
      check(`${at}: a click on a tab keeps the page where it is`, Math.abs(jump.y1 - Math.min(jump.y0, jump.max)) <= 2, JSON.stringify(jump))
      check(`${at}: the page scrolls, it is not clipped to one screen`, page.pageScrolls)
      check(`${at}: every block has a box of at least 120x40`, bad.small.length === 0, few(bad.small))
      check(`${at}: no block hides content inside itself`, bad.hidden.length === 0, few(bad.hidden))
      check(`${at}: no text is cut short`, bad.cut.length === 0, few(bad.cut))
      check(`${at}: no text under ${MIN_FONT} px`, bad.tiny.length === 0, few(bad.tiny))
      check(`${at}: text contrast ${MIN_CONTRAST}:1 or more`, bad.dim.length === 0, few(bad.dim))
      check(`${at}: every chart has a plot at least ${MIN_PLOT} px tall, as wide as its card`, bad.charts.length === 0, few(bad.charts))
      check(`${at}: a wide table scrolls in its own strip`, bad.strips.length === 0, few(bad.strips))
      if (w >= 1280) check(`${at}: every table fits its card whole, no column out of view`, bad.scrolled.length === 0, few(bad.scrolled))
      check(`${at}: as wide as the screen, nothing past its edges`, page.inner === w && page.scrollWidth <= w && !page.nOut, JSON.stringify({ inner: page.inner, scrollWidth: page.scrollWidth, out: page.out }))
      check(`${at}: no error in the console`, errors.length === 0, few(errors))
    }
  }
} catch (e) {
  check('the browser run', false, e && e.message)
} finally {
  await dropBrowser()
  await fixture.close()
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
