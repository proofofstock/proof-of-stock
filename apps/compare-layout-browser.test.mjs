// @ts-check
// apps/compare-layout-browser.test.mjs: /compare/<TICKER> in a real browser, on made-up numbers (apps/compare.fixture.mjs):
//   - no sideways scroll and nothing past an edge at 320, 360, 390, 768 and 1280 px, with every fold closed and open;
//   - on a phone the short answer ends on the first screen, the page stays short, and the issuers' names stay in view over
//     a long table; the tables are still tables to a screen reader, in the browser's own accessibility tree;
//   - every link and fold in view is reached by keyboard in the order it is read, a fold opens with Enter and says what it
//     holds, and the CSP blocks nothing on the page.
// Drives Chrome as apps/layout-overflow-browser.test.mjs does. With no browser it says SKIP and passes, unless
// POS_BROWSER_TEST=required.
//
// Run: node apps/compare-layout-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createStocksWeb } from './stocks-web.mjs'
import { loadCompare } from './stocks-compare-switch.mjs'
import { compareWorld, RUNS_TYPESCRIPT, skipLine } from './compare.fixture.mjs'
import { launchBrowser, CHROME_FLAGS } from './demo-browser-launch.mjs'
import { chromeEnv, closeBrowser } from './browser-teardown.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms))

const CANDIDATES = [
  process.env.CHROME_BIN ?? '',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean)
// POS_BROWSER_TEST=off: no browser here, whatever is installed (the deploy gate on the host, scripts/deploy.sh).
const BROWSER = process.env.POS_BROWSER_TEST === 'off' ? '' : CANDIDATES.find((p) => { try { return fs.statSync(p).isFile() } catch (_) { return false } }) ?? ''
if (!BROWSER || typeof WebSocket !== 'function') {
  const why = !BROWSER ? (process.env.POS_BROWSER_TEST === 'off' ? 'POS_BROWSER_TEST=off' : 'no Chrome, Edge or Chromium found (set CHROME_BIN)') : 'this Node has no WebSocket'
  if (process.env.POS_BROWSER_TEST === 'required') { console.log('  FAIL ' + why); process.exit(1) }
  console.log(`  SKIP the browser test: ${why}\n\n0 passed, 0 failed`)
  process.exit(0)
}

if (!RUNS_TYPESCRIPT) { console.log(skipLine('the browser test')); process.exit(0) }

const { options, clean } = compareWorld()
// The server's options are read by a file with no types yet, so they are passed as they are.
const makeServer = /** @type {(options: any) => any} */ (createStocksWeb)
const app = makeServer({ ...options, compare: await loadCompare({ STP_COMPARE_PAGE: '1' }) })
const { port } = await app.start(0, '127.0.0.1')
const PAGE = (/** @type {string} */ t) => `http://127.0.0.1:${port}/stocks/compare/${t}`

/** @typedef {{ method: string, params: any }} CdpEvent */
let profile = '', nextId = 1
/** @type {import('node:child_process').ChildProcess | null} */
let proc = null
/** @type {WebSocket | null} */
let ws = null
const pending = new Map()
/** @type {((event: CdpEvent) => void)[]} */
const handlers = []
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-compare-chrome-'))
  proc = spawn(BROWSER, [...CHROME_FLAGS, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', env: chromeEnv(profile) })
  let exited = null
  proc.on('exit', (c) => { exited = c }); proc.on('error', (e) => { exited = String(e) })
  const file = path.join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 100 && !fs.existsSync(file) && exited === null; i++) await sleep(100)
  if (!fs.existsSync(file)) throw new Error('ENOENT DevToolsActivePort' + (exited !== null ? ` (chrome exited: ${exited})` : ''))
  const devPort = Number(fs.readFileSync(file, 'utf8').split('\n')[0])
  const targets = await (await fetch(`http://127.0.0.1:${devPort}/json/list`)).json()
  const socket = ws = new WebSocket(targets.find((/** @type {{ type: string }} */ t) => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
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
/** One DevTools command; its answer is whatever that command gives. @param {string} method @param {Record<string, unknown>} [params] @returns {Promise<any>} */
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject }); if (ws) ws.send(JSON.stringify({ id, method, params })) })
const js = async (/** @type {string} */ expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value }

const MEASURE = `(() => {
  const W = document.documentElement.clientWidth, out = []
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect()
    if (!(r.width > 0 && r.height > 0) || (r.right <= W + 1 && r.left >= -1)) continue
    let p = el.parentElement, held = false
    while (p && p !== document.body) { if (getComputedStyle(p).overflowX !== 'visible') { held = true; break } p = p.parentElement }
    if (!held) out.push(el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.classList.length ? '.' + [...el.classList].join('.') : '') + ' ' + Math.round(r.left) + '..' + Math.round(r.right))
  }
  return { inner: innerWidth, scrollWidth: document.documentElement.scrollWidth, out: out.slice(0, 8), n: out.length }
})()`

try {
  const launched = await launchBrowser({ launch: connect, cleanup: dropBrowser })
  if (launched.skipped) { await dropBrowser(); await app.stop(); clean(); console.log('\n0 passed, 0 failed'); process.exit(0) }
  if (!launched.ok) throw launched.error
  // The icons and the manifest carry the site's public address, which on the loopback is another origin: that is the
  // test's place, not the page.
  const OWN = /^Loading (the image|a manifest from) 'https:\/\/proofofstock\.com\/(logo\.png|icons\/|manifest\.webmanifest)/
  /** @type {string[]} */
  const blocked = []
  handlers.push((msg) => { if (msg.method === 'Log.entryAdded' && /Content Security Policy/i.test(msg.params.entry.text) && !OWN.test(msg.params.entry.text)) blocked.push(msg.params.entry.text) })
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable'); await send('Accessibility.enable')
  const open = async (/** @type {string} */ t, /** @type {number} */ width) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 700 })
    await send('Page.navigate', { url: PAGE(t) })
    for (let i = 0; i < 150; i++) { if (await js(`document.readyState === 'complete' && location.href === ${JSON.stringify(PAGE(t))} && !!document.querySelector('.cp-main') && getComputedStyle(document.querySelector('.cp-p')).lineHeight !== 'normal'`)) return; await sleep(100) }
    throw new Error('the page did not load')
  }
  for (const [t, name] of [['EXA', 'a stock on both chains'], ['ONE', 'a stock on one']]) {
    for (const width of [320, 360, 390, 768, 1280]) {
      await open(t, width)
      const m = await js(MEASURE)
      await js(`document.querySelectorAll('main details').forEach((d) => { d.open = true }); true`)
      const o = await js(MEASURE)
      check(`${name}, ${width} px: no sideways scroll, nothing past an edge, folds closed or open`, [m, o].every((x) => x.inner === width && x.scrollWidth <= width && x.n === 0), JSON.stringify([m, o]))
    }
  }
  await open('EXA', 360)
  const size = await js(`({ short: Math.round(document.querySelector('#short table').getBoundingClientRect().bottom + scrollY), page: document.documentElement.scrollHeight, foot: Math.round(document.querySelector('.site-foot').getBoundingClientRect().height) })`)
  check('on a phone the short answer ends on the first screen', size.short <= 740, JSON.stringify(size))
  // A stock whose own documents were not read: the longest the page gets, as each such cell says so.
  // The site's footer is every page's and not this one's: since 01.01 it is the brand over three columns, about 800 px at
  // 360 (the old one ran its links on in lines), so it is capped apart from the page's own length.
  check('...and the page with its folds closed is under 3,750 px above the footer, which is under 850', size.page - size.foot < 3750 && size.foot < 850, JSON.stringify(size))
  const heads = await js(`(async () => { const t = document.querySelector('#terms table'); const rows = t.querySelectorAll('tbody tr'); scrollTo(0, rows[5].getBoundingClientRect().top + scrollY - 200); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const at = document.elementsFromPoint(60, 14).map((e) => e.textContent.trim()); return { top: Math.round(t.querySelector('thead').getBoundingClientRect().top), at: at[0] } })()`)
  check('in the middle of the long table the issuers\' names stay at the top of the screen', heads.top === 0 && /^Coinbase/.test(heads.at), JSON.stringify(heads))
  await js('scrollTo(0, 0); true')
  /** @type {{ nodes: { ignored: boolean, role?: { value: string }, name?: { value: string }, properties?: { name: string, value: { value: unknown } }[] }[] }} */
  const { nodes } = await send('Accessibility.getFullAXTree')
  const roles = (/** @type {string} */ r) => nodes.filter((n) => !n.ignored && n.role?.value === r)
  check('on a phone the browser still tells a screen reader of three tables, their column heads and row heads', roles('table').length === 3 && roles('columnheader').length === 6 && roles('rowheader').length >= 18, `${roles('table').length} ${roles('columnheader').length} ${roles('rowheader').length}`)
  check('...with the column head named by the issuer', roles('columnheader').filter((n) => /^Coinbase/.test(n.name?.value || '')).length === 3 && roles('columnheader').filter((n) => /^Robinhood/.test(n.name?.value || '')).length === 3)
  const folds = nodes.filter((n) => !n.ignored && /^Source of: ./.test(n.name?.value || '') && n.properties?.some((p) => p.name === 'expanded' && p.value.value === false))
  check('a screen reader hears each fold as closed, with the name of its cell', folds.length === 18 && new Set(folds.map((n) => n.name?.value)).size === 18, folds.length)
  // The keyboard: Tab from the top of the page walks the links and folds in view, in the order they stand.
  const FOCUS = `[...document.querySelectorAll('main a[href], main summary')].filter((e) => e.checkVisibility()).map((e) => e.href || e.textContent)`
  const want = await js(FOCUS)
  const press = async (/** @type {string} */ key, /** @type {number} */ code, /** @type {string | undefined} */ text = undefined) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: code, text })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: code })
  }
  const focused = () => js(`(() => { const a = document.activeElement, s = getComputedStyle(a); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 ? a.href || a.textContent : null })()`)
  const top = `document.querySelector('main').setAttribute('tabindex', '-1'); document.querySelector('main').focus(); true`
  await js(top)
  const got = []
  for (let i = 0; i < want.length; i++) { await press('Tab', 9); got.push(await focused()) }
  check('Tab reaches every link and fold in view in the order it is read, each with a visible outline', want.length > 20 && got.join() === want.join(), `${want.length} in view, first miss ${got.findIndex((g, i) => g !== want[i])}`)
  await js(top)
  for (let i = 0; i <= want.findIndex((/** @type {string} */ w) => /^Source of/.test(w)); i++) await press('Tab', 9)
  await press('Enter', 13, '\r')
  const opened = await js(`(() => { const d = document.activeElement.parentElement; return { open: d.open === true, first: d.querySelector('a').href } })()`)
  await press('Tab', 9)
  check('Enter opens a fold, and the next Tab is on its document', opened.open && await focused() === opened.first, JSON.stringify(opened))
  check('the CSP blocks nothing on the page', blocked.length === 0, blocked.join('; '))
} catch (e) {
  check('the browser run', false, e instanceof Error ? e.message : e)
} finally {
  await dropBrowser()
  await app.stop()
  clean()
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
