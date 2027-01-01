// apps/stats-layout-browser.test.mjs: /stats as the owner's spec of 23.12 lays it out (stages 1 to 3; deployment/STATS.md
// "The layout"). It replaces the rule of 11.12 that nothing scrolls inside a card: lists and tables now scroll inside
// their own box, and nothing else does.
//
// The page is apps/stats-layout-fixture.mjs: SYNTHETIC data with every block filled (long names, big numbers, warnings),
// and the same page with no data at all. A headless Chrome (or Edge, or Chromium) opens both under the real CSP at
// 1280x800, 1440x900, 1920x1080, 1024x768 (the middle layout) 390x844 (a phone) and 360x800 (a narrow phone), clicks through every tab and
// System section, and checks:
//   - the tabs start no lower than 320 px at 1440x900 and 700 px at 390x844; at 1440x900 Overview fits 900 px and no
//     tab is taller than 1800 px;
//   - the six tiles are 112 px tall, six a row from 1280 px, three from 700, two below, and at no period does anything
//     spill out of one; Overview shows two charts a
//     row from 1280 px, one below, and its three lists three, two and one a row;
//   - every card is as tall as its content: no more than 48 px empty at its bottom, and nothing hidden inside it;
//   - only lists (.sx-list, up to 280 px) and tables (.sx-tscroll, up to 360 px, the head held) scroll, each a
//     keyboard stop with a shadow cue, none inside another; no list ends in "+N more";
//   - no text is cut short with an ellipsis, none is under 12 px, all of it is 4.5:1 against the page;
//   - every chart shown has a plot at least 120 px tall and as wide as its card, and every value under its bars is in
//     the browser's accessibility tree, the ones left out of sight on a phone too;
//   - the period and a card's views switch with no script; a tab with blocks left out says so in one "No data" line,
//     and the empty page draws no chart and no list;
//   - nothing is wider than the screen; a click on a tab leaves the page where it was; and no error reaches the
//     console (a style the CSP drops is one).
// Each size is checked in the dark scheme and the light one: headless Chrome on the CI host draws light by default, and
// the light palette's green and amber were under 4.5:1 there while a dark desktop Chrome never showed it (12.12).
//
// With no browser the suite says SKIP and passes, and in CI a browser that will not start is a SKIP too
// (apps/demo-browser-launch.mjs), unless POS_BROWSER_TEST=required or --required is given. The lock manifests pass
// --required: on the CI host (12.12) Chrome sometimes took longer than the 10 s this suite waited, every run skipped,
// and every mutation survived as a green run. A lock run with no browser is now red, never green. STATS_SHOTS=<dir>
// also saves a full-page PNG per page, width, scheme and tab there (synthetic data only). Chrome starts with
// CHROME_FLAGS, which carry the flag that stops it probing for a Windows password.
//
// Run: node apps/stats-layout-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { serveStatsFixture } from './stats-layout-fixture.mjs'
import { launchBrowser, CHROME_FLAGS } from './demo-browser-launch.mjs'
import { chromeEnv, closeBrowser, killOnExit, BROWSER_SPAWN } from './browser-teardown.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'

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
const REQUIRED = process.env.POS_BROWSER_TEST === 'required' || process.argv.includes('--required')
if (!BROWSER || typeof WebSocket !== 'function') {
  const why = !BROWSER ? (process.env.POS_BROWSER_TEST === 'off' ? 'POS_BROWSER_TEST=off' : 'no Chrome, Edge or Chromium found (set CHROME_BIN)') : 'this Node has no WebSocket'
  if (REQUIRED) { console.log('  FAIL ' + why); process.exit(1) }
  console.log(`  SKIP the browser test: ${why}\n\n0 passed, 0 failed`)
  process.exit(0)
}

// STATS_ONLY=1440x900,390x844:dark narrows a run by hand; a lock or CI run never sets it.
const ONLY = (process.env.STATS_ONLY || '').split(':')
const SIZES = [[1280, 800], [1440, 900], [1920, 1080], [1024, 768], [390, 844], [360, 800]].filter(([w, h]) => !ONLY[0] || ONLY[0].split(',').includes(`${w}x${h}`))
const SCHEMES = ['dark', 'light'].filter((s) => !ONLY[1] || ONLY[1] === s)
const TABS = ['overview', 'audience', 'agents', 'product', 'system', 'exam', 'server', 'names', 'counted']
const SHOTS = process.env.STATS_SHOTS || null
const MIN_FONT = 12, MIN_CONTRAST = 4.5, MIN_PLOT = 120, TILE_H = 112, MAX_GAP = 48, LIST_MAX = 280, TABLE_MAX = 360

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
  proc = spawn(BROWSER, [...CHROME_FLAGS, `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], env: chromeEnv(profile), ...BROWSER_SPAWN })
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
// A run that ends early (the required line of a lock, a signal) leaves no browser and no profile behind
// (apps/browser-teardown.mjs killOnExit). After dropBrowser this finds nothing left to do.
killOnExit(() => [proc, profile])
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })) })
const js = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value }
const until = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(100) } return false }
/** The visitor's own theme, as the switch keeps it (theme.js, 'pos-theme'), on every page loaded from here on.
 */
let themeScript = ''
/** @param {string} scheme */
const chooseTheme = async (scheme) => {
  if (themeScript) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: themeScript })
  themeScript = (await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('pos-theme', '${scheme}') } catch (_) {}` })).identifier
}
const THEME = `document.documentElement.getAttribute('data-theme') || 'dark'`

// Everything measured in one pass over the page as it stands, for the tab that is open.
const MEASURE = `(() => {
  const W = document.documentElement.clientWidth
  const box = (e) => e.getBoundingClientRect()
  const shown = (e) => { const r = box(e); return r.width > 0 && r.height > 0 }
  const name = (e) => ((e.querySelector('h2, .sx-kl') || e).textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 36)
  const SCROLL = '.sx-list, .sx-tscroll'
  const scrolls = (e) => { const cs = getComputedStyle(e); return /auto|scroll/.test(cs.overflowY + cs.overflowX) }
  const tiles = [...document.querySelectorAll('.sx-main > .sx-kpis > .sx-kpi')]
  const cards = [...document.querySelectorAll('.sx-panels .sx-card')].filter(shown)
  const blocks = [...tiles, ...cards]
  const small = [], hidden = [], cut = [], dim = [], tiny = [], gaps = [], badScroll = [], more = []
  for (const b of blocks) {
    const r = box(b)
    if (!(r.width >= 120 && r.height >= 40)) small.push(name(b) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height))
    if (b.scrollHeight > b.clientHeight + 1 || b.scrollWidth > b.clientWidth + 1) hidden.push(name(b) + ' ' + b.scrollWidth + 'x' + b.scrollHeight + ' in ' + b.clientWidth + 'x' + b.clientHeight)
  }
  // Empty space at a card's bottom: from its last shown child to its inner edge.
  for (const c of cards) {
    const cs = getComputedStyle(c), inner = box(c).bottom - parseFloat(cs.paddingBottom) - parseFloat(cs.borderBottomWidth)
    let last = box(c).top + parseFloat(cs.paddingTop)
    for (const k of c.querySelectorAll('*')) { if (!shown(k) || k.parentElement.closest(SCROLL)) continue; last = Math.max(last, box(k).bottom) }
    if (inner - last > ${MAX_GAP}) gaps.push(name(c) + ' ' + Math.round(inner - last) + ' px')
  }
  // Scrolling: only lists and tables, each a keyboard stop with a cue, none inside another, within its height.
  for (const e of document.querySelectorAll('.sx-main *')) {
    if (!shown(e) || !scrolls(e)) continue
    if (e.matches('.sx-tabs') && W < 700) continue
    if (!e.matches(SCROLL)) { badScroll.push('scrolls but is no list or table: ' + e.tagName.toLowerCase() + '.' + [...e.classList].join('.')); continue }
    const cs = getComputedStyle(e), max = e.matches('.sx-list') ? ${LIST_MAX} : ${TABLE_MAX}
    if (!(parseFloat(cs.maxHeight) <= max) || box(e).height > max + 1) badScroll.push(name(e.closest('.sx-card')) + ' taller than ' + max)
    if (e.tabIndex !== 0) badScroll.push(name(e.closest('.sx-card')) + ' no keyboard stop')
    if (!/gradient/.test(cs.backgroundImage)) badScroll.push(name(e.closest('.sx-card')) + ' no cue at its edge')
    if (e.parentElement.closest(SCROLL) || [...e.querySelectorAll('*')].some((k) => k.matches(SCROLL) || scrolls(k))) badScroll.push(name(e.closest('.sx-card')) + ' a scroll inside a scroll')
    if (e.matches('.sx-tscroll')) for (const th of e.querySelectorAll('thead th')) if (getComputedStyle(th).position !== 'sticky') { badScroll.push(name(e.closest('.sx-card')) + ' table head not held'); break }
  }
  for (const c of cards) if (/\\+\\d+ more(?! addresses)/.test(c.textContent)) more.push(name(c))
  // Text: every element that holds text of its own, in the blocks, the header, the status line and the tabs.
  const lum = (c) => { const m = c.match(/[\\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return { l: 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]), a: m.length > 3 ? m[3] : 1 } }
  const bg = lum(getComputedStyle(document.body).backgroundColor)
  const scope = [document.querySelector('.sx-head'), document.querySelector('.sx-status'), document.querySelector('.sx-tabs'), ...document.querySelectorAll('.sx-panels .sx-nodl, .sx-panels .sx-sysnav'), ...blocks]
  for (const root of scope) {
    if (!root || !shown(root)) continue
    for (const e of [root, ...root.querySelectorAll('*')]) {
      if (!shown(e) || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue
      const cs = getComputedStyle(e), fs = parseFloat(cs.fontSize)
      if (fs < ${MIN_FONT}) tiny.push(name(e) + ' ' + fs + 'px')
      if (!e.closest(SCROLL) && cs.overflowX !== 'visible' && e.scrollWidth > e.clientWidth + 1) cut.push(name(e))
      else if (cs.display !== 'inline' && cs.display !== 'contents' && e.tagName !== 'TD' && e.tagName !== 'TH' && e.scrollWidth > e.clientWidth + 1) cut.push(name(e) + ' (spills)')
      let op = 1; for (let p = e; p; p = p.parentElement) op *= Number(getComputedStyle(p).opacity)
      const fg = lum(cs.color), l = fg.l * fg.a * op + bg.l * (1 - fg.a * op)
      const ratio = (Math.max(l, bg.l) + 0.05) / (Math.min(l, bg.l) + 0.05)
      if (ratio < ${MIN_CONTRAST}) dim.push(name(e) + ' ' + ratio.toFixed(2))
    }
  }
  // Charts: every plot shown is of some height and as wide as its card's content.
  const charts = [...document.querySelectorAll('.sx-panels .sx-chartbody')].filter(shown).map((b) => {
    const c = b.closest('.sx-card'), p = b.querySelector('.sx-plot'), s = b.querySelector('.sx-svg'), r = box(p), sr = box(s)
    return r.height >= ${MIN_PLOT} && sr.height >= ${MIN_PLOT} - 20 && r.width >= c.clientWidth - 40 ? null : name(c) + ' plot ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' svg ' + Math.round(sr.width) + 'x' + Math.round(sr.height)
  }).filter(Boolean)
  const sparks = [...document.querySelectorAll('.px-spark')].filter(shown).filter((c) => { const r = box(c); return !(r.width >= 30 && r.height >= 20) }).map((c) => 'spark ' + Math.round(box(c).width))
  // From 1280 px up no table needs to scroll sideways: every column is in view.
  const scrolled = W >= 1280 ? [...document.querySelectorAll('.sx-panels .sx-tscroll')].filter((s) => shown(s) && s.scrollWidth > s.clientWidth + 1).map((s) => name(s.closest('.sx-card')) + ' ' + s.scrollWidth + '/' + s.clientWidth) : []
  // Nothing past the screen's edges, unless a box of its own that scrolls holds it. A closed <details> keeps a box for
  // what it hides (the header's "?" text, positioned under its button) but draws none of it: that is skipped here, and
  // the popover is measured open, below.
  const out = []
  for (const el of document.querySelectorAll('body *')) {
    const r = box(el)
    if (!(r.width > 0 && r.height > 0) || (r.right <= W + 1 && r.left >= -1)) continue
    if (el.parentElement.closest('details:not([open])') && !el.closest('summary') && !el.checkVisibility()) continue
    let p = el.parentElement, held = false
    while (p && p !== document.body) { if (getComputedStyle(p).overflowX !== 'visible') { held = true; break } p = p.parentElement }
    if (!held) out.push(el.tagName.toLowerCase() + '.' + [...el.classList].join('.') + ' ' + Math.round(r.left) + '..' + Math.round(r.right))
  }
  // Rows: how many tiles, charts and lists share the first row of each.
  const perRow = (els) => { const s = els.filter(shown); if (!s.length) return 0; const t = Math.round(box(s[0]).top); return s.filter((e) => Math.abs(box(e).top - t) < 2).length }
  const chartBlocks = [...document.querySelectorAll('.sx-panels > .sx-blk')].filter((b) => shown(b) && b.querySelector('.sx-chart'))
  const listBlocks = [...document.querySelectorAll('.sx-panels > .sx-blk')].filter((b) => shown(b) && b.classList.contains('w-third'))
  return { inner: innerWidth, scrollWidth: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight,
    tabsTop: Math.round(box(document.querySelector('.sx-tabs')).top + scrollY),
    pageScrolls: getComputedStyle(document.body).overflowY !== 'hidden' && document.body.scrollHeight <= document.body.clientHeight + 1,
    tileH: [...new Set(tiles.map((t) => Math.round(box(t).height)))], tileRow: perRow(tiles), chartRow: perRow(chartBlocks), listRow: perRow(listBlocks),
    start: getComputedStyle(document.querySelector('.sx-panels')).alignItems,
    nodata: [...document.querySelectorAll('.sx-panels .sx-nodl')].filter(shown).length,
    drawn: [...document.querySelectorAll('.sx-panels .sx-chartbody, .sx-panels .sx-list')].filter(shown).length,
    n: blocks.length, small, hidden, gaps, badScroll, more, cut: [...new Set(cut)], tiny: [...new Set(tiny)], dim: [...new Set(dim)], charts: [...charts, ...sparks], scrolled, out: out.slice(0, 6), nOut: out.length }
})()`
const few = (a) => a.slice(0, 6).join('; ') + (a.length > 6 ? ` (+${a.length - 6})` : '')

const errors = []
// Walks every switch on the page by clicking its labels, as a reader would: each view card through each of its views
// (a two-switch card through each pair), each period on each tab, each System section. Returns what went wrong.
const SWEEP = `(async () => {
  const wait = () => new Promise((r) => setTimeout(r, 30))
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const pvSeen = (e) => [...e.children].some(seen)
  const click = async (id) => { document.querySelector('label[for="' + id + '"]').click(); await wait() }
  const TABS = ${JSON.stringify(TABS)}, SYS = TABS.slice(4), PER = ['today', 'yday', 'd7', 'd14']
  const out = { cards: 0, choices: 0, views: [], groups: 0, periods: [], sections: 0, system: [] }
  const done = new Set()
  for (const tab of TABS) {
    await click('sx-t-' + tab)
    for (const card of document.querySelectorAll('.sx-views, .sx-views2')) {
      if (done.has(card) || !seen(card)) continue
      done.add(card); out.cards++
      const name = card.getAttribute('aria-label') || '?'
      const radios = [...card.querySelectorAll(':scope > input[type=radio]')]
      const views = [...card.querySelectorAll(':scope > .sx-vs > .sx-v')]
      const two = card.classList.contains('sx-views2')
      const picks = two ? [[0, 2], [0, 3], [1, 2], [1, 3]] : radios.length ? radios.map((_, i) => [i]) : [[]]
      if (views.length !== picks.length) out.views.push(name + ': ' + views.length + ' views for ' + picks.length + ' choices')
      for (const [n, pick] of picks.entries()) {
        for (const i of pick) await click(radios[i].id)
        out.choices++
        const open = views.map((v, i) => (seen(v) ? i : -1)).filter((i) => i >= 0)
        if (open.length !== 1 || open[0] !== n) out.views.push(name + ' choice ' + (n + 1) + ': views ' + JSON.stringify(open.map((i) => i + 1)) + ' open')
      }
      for (const i of picks[0]) await click(radios[i].id)
    }
    for (const p of PER) {
      await click('sx-per-' + p)
      const groups = new Set([...document.querySelectorAll('.sx-pv')].map((e) => e.parentElement).filter(seen))
      if (p === 'today') out.groups += groups.size
      for (const g of groups) {
        // A view can serve several periods (one div, all their classes): it must carry the chosen one.
        const open = [...g.children].filter((e) => e.classList.contains('sx-pv') && pvSeen(e)).map((e) => [...e.classList].filter((c) => c.startsWith('pv-')).join(' '))
        if (open.length !== 1 || !open[0].split(' ').includes('pv-' + p)) out.periods.push(tab + ' ' + p + ' ' + (g.className || g.tagName) + ': ' + JSON.stringify(open))
      }
    }
    await click('sx-per-d14')
    if (SYS.includes(tab)) {
      out.sections++
      const shown = [...document.querySelectorAll('.sx-panels .sx-blk')].filter(seen)
      const own = shown.filter((b) => b.classList.contains('t-' + tab))
      const other = shown.filter((b) => !b.classList.contains('t-' + tab) && !b.classList.contains('t-sys'))
      if (!own.length) out.system.push(tab + ': none of its blocks shown')
      if (other.length) out.system.push(tab + ': shows ' + other.map((b) => b.className).join(', '))
      if (!shown.some((b) => b.classList.contains('t-sys'))) out.system.push(tab + ': no section switch')
    }
  }
  await click('sx-t-overview')
  return out
})()`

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
    // Light is the visitor's own choice since 01.01.2027 (theme.js), never the device's: the scheme is set the way
    // the switch sets it, or the light run would draw the dark page a second time.
    await chooseTheme(scheme)
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 })
    for (const p of PAGES) {
      errors.length = 0
      await send('Page.navigate', { url: p.url })
      if (!await until(`document.readyState === 'complete' && !!document.querySelector('.sx-panels') && document.fonts.status === 'loaded'`)) { check(`${p.name} at ${w}: loads`, false); continue }
      await sleep(100)
      if (await js(THEME) !== scheme) check(`${p.name} at ${w}: drawn in the ${scheme} theme`, false)
      const bad = { small: [], hidden: [], gaps: [], badScroll: [], more: [], cut: [], tiny: [], dim: [], charts: [], scrolled: [], tall: [], nodata: [] }
      let page = null
      for (const tab of TABS) {
        await js(`document.querySelector('label[for="sx-t-${tab}"]').click()`)
        await sleep(60)
        const m = await js(MEASURE)
        if (!page) page = m
        for (const k of ['small', 'hidden', 'gaps', 'badScroll', 'more', 'cut', 'tiny', 'dim', 'charts', 'scrolled']) for (const x of m[k]) bad[k].push(`${tab}: ${x}`)
        if (w === 1440 && m.height > 1800) bad.tall.push(`${tab}: ${m.height} px`)
        if (p.name === 'empty' && (!m.nodata || m.drawn)) bad.nodata.push(`${tab}: ${m.nodata} No data lines, ${m.drawn} charts or lists drawn`)
        if (m.nOut) page = { ...page, out: [...(page.out || []), ...m.out.map((x) => `${tab}: ${x}`)], nOut: (page.nOut || 0) + m.nOut }
        if (m.scrollWidth > w) page = { ...page, scrollWidth: Math.max(page.scrollWidth, m.scrollWidth) }
        if (SHOTS && (p.name === 'full' || tab === 'overview')) {
          const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
          fs.writeFileSync(path.join(SHOTS, `${p.name}-${w}-${scheme}-${tab}.png`), Buffer.from(shot.data, 'base64'))
        }
      }
      const at = `${p.name} page at ${w}${scheme === 'light' ? ' (light)' : ''}`
      // The spec's acceptance, measured on Overview as the page opens.
      if (w === 1440) check(`${at}: the tabs start no lower than 320 px`, page.tabsTop <= 320, `${page.tabsTop} px`)
      if (w === 390) check(`${at}: the tabs start no lower than 700 px`, page.tabsTop <= 700, `${page.tabsTop} px`)
      if (w === 1440 && p.name === 'full') check(`${at}: Overview fits one screen of 900 px`, page.height <= 900, `${page.height} px`)
      if (w === 1440) check(`${at}: no tab is taller than 1800 px`, bad.tall.length === 0, few(bad.tall))
      check(`${at}: the six tiles are ${TILE_H} px tall`, page.tileH.length === 1 && Math.abs(page.tileH[0] - TILE_H) <= 1, JSON.stringify(page.tileH))
      const cols = w >= 1280 ? [6, 2, 3] : w >= 700 ? [3, 1, 2] : [2, 1, 1]
      check(`${at}: ${cols[0]} tiles a row`, page.tileRow === cols[0], String(page.tileRow))
      if (p.name === 'full') check(`${at}: Overview has ${cols[1]} chart(s) and ${cols[2]} list(s) a row`, page.chartRow === cols[1] && page.listRow === cols[2], `${page.chartRow} charts, ${page.listRow} lists`)
      check(`${at}: cards are as tall as their content (align-items: start)`, page.start === 'start')
      check(`${at}: no card has more than ${MAX_GAP} px empty at its bottom`, bad.gaps.length === 0, few(bad.gaps))
      check(`${at}: the page scrolls, it is not clipped to one screen`, page.pageScrolls)
      check(`${at}: every block has a box of at least 120x40`, bad.small.length === 0, few(bad.small))
      check(`${at}: no block hides content inside itself`, bad.hidden.length === 0, few(bad.hidden))
      check(`${at}: only lists and tables scroll, in their own box with a cue, none inside another`, bad.badScroll.length === 0, few(bad.badScroll))
      check(`${at}: a list shows every row, no "+N more"`, bad.more.length === 0, few(bad.more))
      check(`${at}: no text is cut short`, bad.cut.length === 0, few(bad.cut))
      check(`${at}: no text under ${MIN_FONT} px`, bad.tiny.length === 0, few(bad.tiny))
      check(`${at}: text contrast ${MIN_CONTRAST}:1 or more`, bad.dim.length === 0, few(bad.dim))
      check(`${at}: every chart has a plot at least ${MIN_PLOT} px tall, as wide as its card`, bad.charts.length === 0, few(bad.charts))
      if (w >= 1280) check(`${at}: every table fits its box sideways, no column out of view`, bad.scrolled.length === 0, few(bad.scrolled))
      if (p.name === 'empty') check(`${at}: every tab says "No data" in one line and draws no empty chart or list`, bad.nodata.length === 0, few(bad.nodata))
      // The switches, with no script: the period changes the tiles, a card's view changes what it shows.
      if (p.name === 'full') {
        const sw = await js(`(async () => {
          const tag = () => [...document.querySelectorAll('.sx-kpis .sx-kt')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.textContent).join('|')
          document.querySelector('label[for="sx-t-overview"]').click()
          const t0 = tag(); document.querySelector('label[for="sx-per-d7"]').click(); await new Promise((r) => setTimeout(r, 60)); const t1 = tag()
          document.querySelector('label[for="sx-per-d14"]').click()
          // theme.js is every page's head (the server adds it); the page itself still has no script of its own.
          return { t0, t1, scripts: [...document.scripts].filter((s) => !s.src.includes('/theme.js')).length }
        })()`)
        // The page opens on 14 days (owner, 24.12).
        check(`${at}: the page opens on 14 days and the period switch works with no script (tiles say 7 days)`, sw.scripts === 0 && /· 14 days/.test(sw.t0) && !/· (today|7 days)/.test(sw.t0) && /7 days/.test(sw.t1) && !/14 days/.test(sw.t1), JSON.stringify(sw))
        // Every period's tiles, not only the one the page opens on (review of #768: over 7 days a phone's tile ran
        // past its bottom, and only 14 days was measured).
        const per = await js(`(async () => { const over = []
          for (const p of ${JSON.stringify(['today', 'yday', 'd7', 'd14'])}) {
            document.querySelector('label[for="sx-per-' + p + '"]').click(); await new Promise((r) => setTimeout(r, 60))
            for (const t of document.querySelectorAll('.sx-main > .sx-kpis > .sx-kpi')) if (t.scrollHeight > t.clientHeight + 1 || t.scrollWidth > t.clientWidth + 1) over.push(p + ' ' + ((t.querySelector('.sx-kl') || t).textContent || '').trim().slice(0, 30) + ' ' + t.scrollWidth + 'x' + t.scrollHeight + ' in ' + t.clientWidth + 'x' + t.clientHeight)
          }
          document.querySelector('label[for="sx-per-d14"]').click()
          return over })()`)
        check(`${at}: in every period no tile's content runs past its box`, per.length === 0, few(per))
      }
      // The values under the bars, on Overview as it opens (14 days, owner 24.12): none runs into the next, each on one line.
      if (p.name === 'full') {
        const xs = await js(`(() => { document.querySelector('label[for="sx-t-overview"]').click(); const bad = []; let n = 0
          for (const ol of document.querySelectorAll('.sx-x')) {
            if (!ol.getBoundingClientRect().width) continue
            const bs = [...ol.querySelectorAll('li > b')].filter((b) => getComputedStyle(b).visibility !== 'hidden' && getComputedStyle(b).clipPath === 'none' && b.textContent.trim() && b.getBoundingClientRect().width)
            const rs = bs.map((b) => { const r = document.createRange(); r.selectNodeContents(b); return { rect: r.getBoundingClientRect(), lines: r.getClientRects().length, text: b.textContent } })
            n += rs.length
            rs.forEach((r, i) => { if (r.rect.height > parseFloat(getComputedStyle(bs[i]).lineHeight) * 1.5) bad.push(r.text + ' wraps'); if (i && r.rect.left < rs[i - 1].rect.right + 2) bad.push(rs[i - 1].text + ' runs into ' + r.text) })
          }
          return { n, bad } })()`)
        check(`${at}: the values under the bars do not run into each other and sit on one line`, xs.n > 0 && xs.bad.length === 0, `${xs.n} values; ${few(xs.bad)}`)
        // Every value under the bars stays in the accessibility tree, those left out of sight on a phone too (site audit,
        // 24.12: visibility: hidden took every other value from a screen reader). Read from the browser's own tree: the
        // first text of each value on a chart shown must not be ignored.
        const sel = '.sx-panels .sx-x li > b'
        const shownAt = await js(`[...document.querySelectorAll('${sel}')].map((b) => b.closest('.sx-x').getBoundingClientRect().width > 0)`)
        await send('DOM.enable'); await send('Accessibility.enable')
        const { root } = await send('DOM.getDocument', { depth: 0 })
        const { nodeIds } = await send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: sel })
        const lost = []
        let read = 0
        for (let i = 0; i < nodeIds.length; i++) {
          if (!shownAt[i]) continue
          const { node } = await send('DOM.describeNode', { nodeId: nodeIds[i], depth: 1 })
          const text = (node.children || []).find((c) => c.nodeType === 3)
          if (!text) { lost.push(`value ${i}: no text`); continue }
          const { nodes } = await send('Accessibility.getPartialAXTree', { backendNodeId: text.backendNodeId, fetchRelatives: false })
          read++
          if (!nodes.length || nodes[0].ignored) lost.push(`value ${i} "${text.nodeValue}": ${(nodes[0]?.ignoredReasons || []).map((r) => r.name).join(',') || 'not in the tree'}`)
        }
        await send('Accessibility.disable'); await send('DOM.disable')
        check(`${at}: every value under the bars is in the accessibility tree, the ones out of sight too`, read > 0 && lost.length === 0, `${read} values read; ${few(lost)}`)
      }
      // Every switch through every choice (outside review of #743: one card's first view showed nothing, its second
      // the first, and nothing measured it). Each choice must show exactly one view, the one it names.
      const sweep = await js(SWEEP)
      check(`${at}: every view card shows exactly one view, the chosen one, for every choice`, (sweep.cards > 0 || p.name === 'empty') && sweep.views.length === 0, `${sweep.cards} cards, ${sweep.choices} choices; ${few(sweep.views)}`)
      check(`${at}: every period shows exactly one of its views wherever the page follows the period`, (sweep.groups > 0 || p.name === 'empty') && sweep.periods.length === 0, `${sweep.groups} groups; ${few(sweep.periods)}`)
      check(`${at}: every System section shows its own blocks and none of another's`, sweep.sections === 5 && sweep.system.length === 0, `${sweep.sections} sections; ${few(sweep.system)}`)
      // A tab clicked further down the page leaves the page where it was (or as far down as a shorter panel allows).
      const jump = await js(`(async () => { document.querySelector('label[for="sx-t-overview"]').click(); const t = document.querySelector('.sx-tabs'); scrollTo(0, t.getBoundingClientRect().top + scrollY - 40); const y0 = scrollY; document.querySelector('label[for="sx-t-audience"]').click(); await new Promise((r) => setTimeout(r, 150)); return { y0, y1: scrollY, max: document.documentElement.scrollHeight - innerHeight } })()`)
      check(`${at}: a click on a tab keeps the page where it is`, Math.abs(jump.y1 - Math.min(jump.y0, jump.max)) <= 2, JSON.stringify(jump))
      check(`${at}: as wide as the screen, nothing past its edges`, page.inner === w && page.scrollWidth <= w && !page.nOut, JSON.stringify({ inner: page.inner, scrollWidth: page.scrollWidth, out: page.out }))
      // The header's "?" opened: its text is on the screen whole (at 360 px the button wraps to the left edge, and the
      // text, held to the button's right edge, opened 276 px past the screen's left).
      const pop = await js(`(() => { const d = document.querySelector('.sx-head .sx-about'); if (!d) return null; d.open = true; const r = d.querySelector('p').getBoundingClientRect(); d.open = false; return { left: Math.round(r.left), right: Math.round(r.right), W: document.documentElement.clientWidth } })()`)
      check(`${at}: the header's "?" opens on the screen, nothing past its edges`, pop && pop.left >= 0 && pop.right <= pop.W, JSON.stringify(pop))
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
