// @ts-check
// apps/pricing-layout-browser.test.mjs: /pricing in a real browser at 1440, 768 and 375 px (coordinator, 22.12, the
// owner's layout, v4 and its glass look): the three tier cards in one row on a wide screen, Free first, and stacked one
// under the other on a tablet and a phone; at every width nothing overlaps (the cards, the calculator, the units fold,
// the three steps, the questions), nothing spills out of its card, the meter's labels fit, and the page has no
// sideways scroll; every text on the translucent tints reads at 4.5:1 or more, in the calculator's pass colour and in
// its "talk to us" colour; the calculator's script runs under the site's CSP, with no error in the console. Each width
// in the dark scheme and the light one, and with prefers-reduced-transparency: solid fills and the same contrast.
// 23.12 (owner: the tier row about half as tall): at 1440 px the row is at most ROW_MAX_1440 high and the key's two
// buttons share one row; on a phone the key card is at most KEY_MAX_PHONE; the key's fold under the row, opened, spills
// nothing and overlaps nothing; the money boxes hold still while both sliders move through their range, for every
// choice (23.12).
// The server is the app with the 30-day key on sale through a payment module stand-in (nothing is paid). A headless
// Chrome (or Edge, or Chromium) loads it on the loopback; every request off the loopback is failed. With no browser the
// suite says SKIP and passes, unless POS_BROWSER_TEST=required or --required is given: the lock manifests pass
// --required. PRICING_SHOTS=<dir> also saves a full-page PNG per width and scheme there.
//
// Run: node apps/pricing-layout-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'
import { launchBrowser, CHROME_FLAGS } from './demo-browser-launch.mjs'
import { chromeEnv, closeBrowser } from './browser-teardown.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return true }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
  return false
}
/** @param {number} ms @returns {Promise<void>} */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** @type {string[]} */
const CANDIDATES = /** @type {string[]} */ ([
  process.env.CHROME_BIN,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean))
const REQUIRED = process.env.POS_BROWSER_TEST === 'required' || process.argv.includes('--required')
const BROWSER = process.env.POS_BROWSER_TEST === 'off' ? null : CANDIDATES.find((p) => { try { return fs.statSync(p).isFile() } catch (_) { return false } })
if (!BROWSER || typeof WebSocket !== 'function') {
  const why = !BROWSER ? (process.env.POS_BROWSER_TEST === 'off' ? 'POS_BROWSER_TEST=off' : 'no Chrome, Edge or Chromium found (set CHROME_BIN)') : 'this Node has no WebSocket'
  if (REQUIRED) { console.log('  FAIL ' + why); process.exit(1) }
  console.log(`  SKIP the browser test: ${why}\n\n0 passed, 0 failed`)
  process.exit(0)
}
const SHOTS = process.env.PRICING_SHOTS || null
// The row was 834 px at 1440 before 23.12, set by the key card's long text; half of it, with a little room for fonts.
const ROW_MAX_1440 = 460
const KEY_MAX_PHONE = 440

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-pricing-'))
const keysDir = path.join(tmp, 'keys')
fs.mkdirSync(keysDir)
/** A stand-in x402 module: passes on, a fixed offer, nothing ever bought. */
const x402 = () => ({
  enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass', settlesV2: 'self',
  pausedUntil: () => 0, passUntil: () => 0, passActive: () => false, passRateOf: () => null,
  accepts: (/** @type {{ resource: string, error: string }} */ { resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
  offers: { pass: { usd: 0.01, atomic: '10000' }, key30: { usd: 50, atomic: '50000000' }, case: { usd: 0.05, atomic: '50000' } },
  network: { v1: 'base', v2: 'eip155:8453', chainId: 8453, testnet: false, usdc: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' },
  payTo: '0x' + 'd6'.repeat(20), offerAcceptsV2: () => null,
  purchase: async () => ({ ok: false, status: 402, error: 'nothing is bought in this test' }),
})
// The issuer lists, offline, at the live sizes of 24.12 (review of #752: the shots had no chain select): a Base scan is
// 8 node calls and a Robinhood Chain scan 14 (chainCalls), so the page renders the chains with their ceilings and what
// the whole site serves, and the sweeps below walk the chain select too. Synthetic records: no real token is named.
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
const listedAt = new Date().toISOString()
for (const c of /** @type {const} */ (['base', 'robinhood'])) { fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true }); fs.writeFileSync(path.join(roots[c], 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: listedAt, chain: c, counts: {}, items: [] })) }
const addrOf = (/** @type {string} */ p, /** @type {number} */ i) => '0x' + p + i.toString(16).padStart(38, '0')
const cbTokens = Array.from({ length: 2289 }, (_, i) => ({ contract_address: addrOf('c1', i), symbol: 'T' + i + 'c', name: 'Token ' + i, isin: 'US' + String(i).padStart(9, '0') + '0', multiplier: '1', nav_price: '100', nav_price_updated_at: listedAt, total_supply: '5' }))
const rhAssets = Array.from({ length: 5070 }, (_, i) => ({ tokenSymbol: 'R' + i, tokenName: 'R' + i + ' Robinhood Token', isin: 'US' + String(i).padStart(9, '0') + '1', currentMultiplier: '1', pendingMultiplier: '', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: addrOf('a1', i) }] }))
/** @param {unknown} url */
const lists = async (url) => {
  const u = String(url), ok = (/** @type {unknown} */ body) => ({ ok: true, status: 200, json: async () => body })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: cbTokens })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: rhAssets })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  throw new Error('offline')
}
// Cast: the server's JSDoc names only some of its options, and this hands it test-only ones (glama, signals).
const app = createStocksWeb(/** @type {any} */ ({ listLocks: false, roots, fetchImpl: lists, listingHold: { enabled: false }, coIssuers: { enabled: false }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module: x402, signals: { dir: keysDir, keysDir: keysDir + '-owner', key30KeysDir: keysDir } }))
const { port } = /** @type {import('node:net').AddressInfo} */ (await app.start(0, '127.0.0.1'))
const ORIGIN = `http://127.0.0.1:${port}`
const PAGE = await (async () => { for (const p of ['/stocks/pricing', '/pricing']) { const r = await fetch(ORIGIN + p, { headers: { accept: 'text/html' } }); if (r.status === 200) return p } return null })()

// ── the browser, driven over the DevTools protocol ──────────────────────────────────────────────────────────────────
/** @type {string | null} */
let profile = null
/** @type {import('node:child_process').ChildProcess | null} */
let proc = null
/** @type {WebSocket | null} */
let ws = null
let nextId = 1
/** @type {Map<number, { resolve: (v: any) => void, reject: (e: Error) => void }>} */
const pending = new Map()
/** @type {((msg: any) => void)[]} */
const handlers = []
/** Starts the browser (with the autofill flag) and opens the DevTools socket to its page. @returns {Promise<void>} */
async function connect () {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-pricing-chrome-'))
  const child = spawn(/** @type {string} */ (BROWSER), [...CHROME_FLAGS, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', env: chromeEnv(profile) })
  proc = child
  /** @type {number | string | null} */
  let exited = null
  child.on('exit', (c) => { exited = c }); child.on('error', (e) => { exited = String(e) })
  const file = path.join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 100 && !fs.existsSync(file) && exited === null; i++) await sleep(100)
  if (!fs.existsSync(file)) throw new Error('ENOENT DevToolsActivePort' + (exited !== null ? ` (chrome exited: ${exited})` : ''))
  const devPort = Number(fs.readFileSync(file, 'utf8').split('\n')[0])
  const targets = await (await fetch(`http://127.0.0.1:${devPort}/json/list`)).json()
  const sock = new WebSocket(targets.find((/** @type {any} */ t) => t.type === 'page').webSocketDebuggerUrl)
  ws = sock
  await new Promise((resolve, reject) => { sock.onopen = resolve; sock.onerror = reject; setTimeout(() => reject(new Error('the DevTools socket did not open in 10 s')), 10e3) })
  sock.onclose = () => { for (const { reject } of pending.values()) reject(new Error('the DevTools socket closed')); pending.clear() }
  sock.onmessage = (m) => {
    const msg = JSON.parse(m.data)
    const waiting = msg.id ? pending.get(msg.id) : undefined
    if (waiting) { const { resolve, reject } = waiting; pending.delete(msg.id); msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result) }
    else if (msg.method) for (const h of handlers) h(msg)
  }
}
/** Closes the socket and the browser, and removes its profile. @returns {Promise<void>} */
const dropBrowser = async () => {
  try { ws && ws.close() } catch (_) {}
  ws = null
  await closeBrowser(proc, profile)
}
/** One DevTools command, answered by id. @param {string} method @param {object} [params] @returns {Promise<any>} */
const send = (method, params = {}) => new Promise((resolve, reject) => {
  if (!ws || ws.readyState !== 1) { reject(new Error('the DevTools socket is not open')); return }
  const id = nextId++
  const timer = setTimeout(() => { if (pending.delete(id)) reject(new Error(method + ' got no answer in 30 s')) }, 30e3)
  pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v) }, reject: (e) => { clearTimeout(timer); reject(e) } })
  ws.send(JSON.stringify({ id, method, params }))
})
/** The visitor's own theme, as the switch keeps it (theme.js, 'pos-theme'), on every page loaded from here on.
 */
let themeScript = ''
/** @param {string} scheme */
const chooseTheme = async (scheme) => {
  if (themeScript) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: themeScript })
  themeScript = (await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('pos-theme', '${scheme}') } catch (_) {}` })).identifier
}
const THEME = `document.documentElement.getAttribute('data-theme') || 'dark'`
/** An expression run in the page, its value returned. @param {string} expr @returns {Promise<any>} */
const js = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value }
/** Waits until an expression in the page is true, or the time is up. @param {string} expr @param {number} [ms] @returns {Promise<boolean>} */
const until = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(50) } return false }

// Measured in the page: the blocks that must not overlap, the cards' places, what spills out of a card, the meter's
// labels, and the contrast of every piece of text on the glass. A tint is translucent, so each text's background is
// worked out the way the browser paints it: every background from the page down to the text, composited in order
// (colours read through a canvas, which resolves color-mix and color(srgb …) alike). The glows behind the page are
// left out: a faint blur, under a tenth of a colour, which changes no ratio here by more than a hair.
const MEASURE = `(() => {
  const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top + scrollY, r: r.right, b: r.bottom + scrollY, w: r.width, h: r.height } }
  const cards = ['free', 'pass', 'key'].map((id) => document.getElementById(id))
  const blocks = [...cards, document.querySelector('.pr-who'), document.querySelector('.pr-calc'), ...document.querySelectorAll('.pr-fold'), ...document.querySelectorAll('.pr-steps li'), ...document.querySelectorAll('.pr-q')].filter(Boolean)
  const B = blocks.map(box)
  const overlaps = []
  for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) {
    const a = B[i], b = B[j]
    if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0.5 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0.5) overlaps.push([blocks[i].id || blocks[i].className, blocks[j].id || blocks[j].className])
  }
  // Anything inside a card wider than the card, or poking out of its sides.
  const spills = []
  for (const c of [...cards, document.querySelector('.pr-calc'), document.querySelector('.pr-keyfold')].filter(Boolean)) {
    const cb = c.getBoundingClientRect()
    for (const e of c.querySelectorAll('*')) {
      const r = e.getBoundingClientRect()
      // Out of the card's sides, or text wider than its own box (a block keeps the card's width while its words run out).
      const over = e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible'
      if (r.width && (r.left < cb.left - 0.5 || r.right > cb.right + 0.5 || over)) spills.push((c.id || c.className) + ' > ' + e.tagName + '.' + e.className)
    }
  }
  // The meter's labels are clipped by their segment, so "fits" is measured on the text itself.
  const cut = [...document.querySelectorAll('.pr-seg')].filter((e) => { const rg = document.createRange(); rg.selectNodeContents(e); const t = rg.getBoundingClientRect(), r = e.getBoundingClientRect(), pad = parseFloat(getComputedStyle(e).paddingRight); return t.right > r.right - pad + 0.5 }).map((e) => e.textContent)
  const cv = document.createElement('canvas'); cv.width = cv.height = 1
  const cx = cv.getContext('2d', { willReadFrequently: true })
  const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255] }
  const over = (top, under) => { const a = top[3]; return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1] }
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]) }
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
  const bgOf = (e) => { const chain = []; for (let n = e; n; n = n.parentElement) chain.unshift(n); let c = rgba(getComputedStyle(document.documentElement).backgroundColor); if (c[3] < 1) c = over(c, [255, 255, 255, 1]); for (const n of chain) { const b = rgba(getComputedStyle(n).backgroundColor); if (b[3] > 0) c = over(b, c) } return c }
  const low = []
  const scope = '.pr-hero, .pr-tier, .pr-calc, .pr-fold, .pr-steps li, .pr-q'
  const go = [...document.querySelectorAll('#key .pr-key-go .pr-go')].map(box)
  for (const e of document.querySelectorAll(scope.split(', ').map((s) => s + ', ' + s + ' *').join(', '))) {
    if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue
    const r = e.getBoundingClientRect(); if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden') continue
    if (e.closest('[hidden], details:not([open]) > :not(summary)')) continue
    const bg = bgOf(e), fg = over(rgba(getComputedStyle(e).color), bg), k = ratio(fg, bg)
    if (k < 4.5) low.push(e.tagName + '.' + e.className + ' "' + e.textContent.trim().slice(0, 24) + '" ' + k.toFixed(2))
  }
  const C = cards.map(box)
  const form = document.querySelector('[data-calc]')
  return { n: cards.filter(Boolean).length, C, row: box(document.querySelector('.pr-tiers')).h, go, overlaps, spills: spills.slice(0, 5), cut, low: low.slice(0, 8), lowN: low.length, sideways: document.documentElement.scrollWidth - innerWidth,
    calcShown: !!form && !form.hidden && form.getBoundingClientRect().height > 40, fit: (document.querySelector('[data-calc-fit]') || {}).textContent || '',
    zone: (document.querySelector('[data-calc-result]') || { getAttribute: () => null }).getAttribute('data-zone'),
    freeBig: getComputedStyle(document.querySelector('.pr-big')).fontSize, main: document.querySelector('main').getBoundingClientRect().width }
})()`
// Past the pass: a simulated buy with a wallet (the toggle, 23.12), 120 calls a minute. The answer and the meter move to "talk to us", the marker inside it.
const TALK = `(() => {
  const k = document.querySelector('input[name=kind][value=simulate]'); k.checked = true
  const w = document.querySelector('input[name=wallet]'); w.checked = true
  const r = document.getElementById('calc-calls'); r.value = '120'; r.dispatchEvent(new Event('input', { bubbles: true }))
  const bar = document.querySelector('.pr-meter-bar').getBoundingClientRect(), m = document.querySelector('[data-calc-marker]').getBoundingClientRect(), talk = document.querySelector('[data-seg=talk]').getBoundingClientRect()
  return { zone: document.querySelector('[data-calc-result]').getAttribute('data-zone'), on: document.querySelector('[data-seg=talk]').classList.contains('on'), inTalk: m.left >= talk.left - 2 && m.right <= bar.right + 2, day: document.querySelector('[data-calc-day]').textContent }
})()`

// No jumping (owner, 23.12): every choice, its own toggle (24.12: batches, the wallet, the chains) and several addresses
// (and their count) on and off, each slider through its whole range; the two money boxes keep their place and their size.
const STILL = `(() => {
  const boxes = () => [...document.querySelectorAll('.pr-money p')].map((e) => { const r = e.getBoundingClientRect(); return [Math.round((r.top + scrollY) * 2) / 2, Math.round(r.height * 2) / 2].join() }).join(' ')
  const calls = document.getElementById('calc-calls'), hours = document.getElementById('calc-hours'), wallet = document.querySelector('input[name=wallet]'), several = document.querySelector('input[name=several]'), batch = document.querySelector('input[name=batch]'), chain = document.querySelector('select[name=chain]'), count = document.querySelector('select[name=addresses]')
  const go = (el, v) => { el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })) }
  const seen = new Set(), at = {}
  const chains = chain ? [...chain.options].map((o) => o.value) : ['both']
  for (const k of document.querySelectorAll('input[name=kind]')) for (const wOn of [false, true]) for (const sOn of [false, true]) for (const ch of (k.value === 'scan' ? chains : [chains[0]])) {
    k.checked = true; wallet.checked = wOn; batch.checked = wOn; several.checked = sOn; if (chain) chain.value = ch; count.value = sOn ? '10' : '2'; k.dispatchEvent(new Event('change', { bubbles: true }))
    go(hours, 4); for (let c = 1; c <= 120; c++) { go(calls, c); const b = boxes(); if (!seen.has(b)) { seen.add(b); at[b] = k.value + ' ' + c + '/min' } }
    go(calls, 120); for (let h = 1; h <= 24; h++) { go(hours, h); const b = boxes(); if (!seen.has(b)) { seen.add(b); at[b] = k.value + ' ' + h + ' h' } }
  }
  document.querySelector('input[name=kind][value=check]').checked = true; wallet.checked = false; batch.checked = false; several.checked = false; if (chain) chain.value = chains[0]; count.value = '2'; go(calls, 20); go(hours, 4)
  return { n: seen.size, at }
})()`

/** @type {string[]} */
const errors = []
const SITE_HEAD = /^Loading (?:the image|a manifest from) 'https:\/\/proofofstock\.com\/[^']*' violates the following Content Security Policy directive: "(?:img|manifest)-src 'self'/
/** The page's console errors that are not the site head's own. @returns {string[]} */
const own = () => errors.filter((e) => !SITE_HEAD.test(e))
try {
  check('the app serves /pricing', Boolean(PAGE))
  const launched = await launchBrowser({ launch: connect, cleanup: dropBrowser })
  if (launched.skipped && REQUIRED) throw new Error('the browser did not start, and the browser test is required: ' + (launched.error instanceof Error ? launched.error.message : String(launched.error)))
  if (launched.skipped) { await dropBrowser(); await app.stop(); fs.rmSync(tmp, { recursive: true, force: true }); console.log('\n0 passed, 0 failed'); process.exit(0) }
  if (!launched.ok) throw launched.error
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable')
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  handlers.push((msg) => {
    if (msg.method === 'Fetch.requestPaused') {
      const { requestId, request } = msg.params
      if (new URL(request.url).hostname !== '127.0.0.1') { send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' }).catch(() => {}); return }
      send('Fetch.continueRequest', { requestId }).catch(() => {})
      return
    }
    // A style or script the CSP refuses is a console error; a failed off-loopback request is this test's own doing, and so
    // is the head's icon, logo and manifest at https://proofofstock.com (the site's own origin, 'self' in production,
    // another origin on the loopback: every page of this server logs them here).
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.text)
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error' && !/ERR_INTERNET_DISCONNECTED|net::ERR_FAILED/.test(msg.params.entry.text) && new URL(msg.params.entry.url || ORIGIN).hostname === '127.0.0.1') errors.push(msg.params.entry.text)
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(String(msg.params.args?.[0]?.value))
  })
  // No transparency asked for (prefers-reduced-transparency): solid fills, no blur, and the same contrast.
  for (const scheme of ['dark', 'light']) {
    await chooseTheme(scheme)
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-transparency', value: 'reduce' }] })
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
    await send('Page.navigate', { url: ORIGIN + PAGE })
    if (!(await until(`document.readyState === 'complete' && !!document.getElementById('key')`))) throw new Error(PAGE + ' did not load')
    await sleep(200)
    check(`reduced transparency: the page is drawn in the ${scheme} theme`, await js(THEME) === scheme)
    const solid = await js(`(() => ({ blur: getComputedStyle(document.getElementById('free')).backdropFilter, glows: getComputedStyle(document.querySelector('.pr-glows')).display, alpha: getComputedStyle(document.getElementById('free')).backgroundColor }))()`)
    const m = await js(MEASURE)
    check(`reduced transparency, ${scheme}: no blur, no glows, and every text on the cards reads at 4.5:1 or more`, solid.blur === 'none' && solid.glows === 'none' && m.lowN === 0, JSON.stringify({ solid, low: m.low }))
  }
  for (const scheme of ['dark', 'light']) {
    await chooseTheme(scheme)
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }] })
    for (const w of [1440, 768, 375]) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 768 })
      errors.length = 0
      await send('Page.navigate', { url: ORIGIN + PAGE })
      if (!(await until(`document.readyState === 'complete' && !!document.getElementById('key')`))) throw new Error(PAGE + ' did not load')
      await sleep(200)
      const m = await js(MEASURE)
      const at = `${w} px, ${scheme}`
      check(`${at}: the page is drawn in that theme`, await js(THEME) === scheme)
      check(`${at}: three tier cards, Free first`, m.n === 3 && m.C[0].t <= m.C[1].t + 0.5 && (m.C[0].l <= m.C[1].l || m.C[0].t < m.C[1].t), JSON.stringify(m.C))
      if (w >= 1440) check(`${at}: the three cards share one row, left to right`, Math.abs(m.C[0].t - m.C[1].t) < 1 && Math.abs(m.C[1].t - m.C[2].t) < 1 && m.C[0].r <= m.C[1].l && m.C[1].r <= m.C[2].l, JSON.stringify(m.C))
      else check(`${at}: the cards stack one under the other, each the full width`, m.C[0].b <= m.C[1].t && m.C[1].b <= m.C[2].t && m.C.every((/** @type {any} */ c) => Math.abs(c.w - m.C[0].w) < 1 && c.w >= m.main - 60), JSON.stringify(m.C))
      if (w >= 1440) check(`${at}: the tier row is short: at most ${ROW_MAX_1440} px, and the key's two buttons share one row`, m.row <= ROW_MAX_1440 && m.go.length === 2 && Math.abs(m.go[0].t - m.go[1].t) < 1, JSON.stringify({ row: m.row, go: m.go }))
      else check(`${at}: the key card is short: at most ${KEY_MAX_PHONE} px`, m.C[2].h <= KEY_MAX_PHONE, JSON.stringify(m.C[2]))
      check(`${at}: nothing overlaps: the cards, the key's fold, the calculator, the units fold, the steps, the questions`, m.overlaps.length === 0, JSON.stringify(m.overlaps))
      check(`${at}: nothing spills out of a card, and the page has no sideways scroll`, m.spills.length === 0 && m.sideways <= 0, JSON.stringify({ spills: m.spills, sideways: m.sideways }))
      check(`${at}: the meter's labels fit their segments`, m.cut.length === 0, JSON.stringify(m.cut))
      check(`${at}: every text on the glass reads at 4.5:1 or more`, m.lowN === 0, JSON.stringify(m.low))
      check(`${at}: the calculator's script ran under the CSP: its form shown, an answer in it, no console error`, m.calcShown && m.fit === 'Free. Fits in 60 units a minute.' && m.zone === 'free' && own().length === 0, JSON.stringify({ fit: m.fit, errors: own() }))
      await js(`document.getElementById('key-how').open = true`)
      const mo = await js(MEASURE)
      check(`${at}: the key's fold, opened: nothing overlaps, nothing spills, every text reads at 4.5:1 or more`, mo.overlaps.length === 0 && mo.spills.length === 0 && mo.lowN === 0, JSON.stringify({ overlaps: mo.overlaps, spills: mo.spills, low: mo.low }))
      await js(`document.getElementById('key-how').open = false`)
      const st = await js(STILL)
      check(`${at}: the money boxes never move or change size while the sliders move, whatever is chosen`, st.n === 1, JSON.stringify(st.at))
      const t = await js(TALK)
      check(`${at}: past the pass the answer and the meter say talk to us, the marker in its segment`, t.zone === 'talk' && t.on && t.inTalk && t.day === 'Let’s talk', JSON.stringify(t))
      const m2 = await js(MEASURE)
      check(`${at}: ...and in that colour too every text reads at 4.5:1 or more, nothing spills`, m2.lowN === 0 && m2.spills.length === 0 && m2.cut.length === 0, JSON.stringify({ low: m2.low, spills: m2.spills, cut: m2.cut }))
      if (SHOTS) {
        await send('Page.navigate', { url: ORIGIN + PAGE })
        await until(`document.readyState === 'complete' && !!document.getElementById('key')`)
        await sleep(300)
        fs.mkdirSync(SHOTS, { recursive: true })
        const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: await js('document.documentElement.scrollHeight'), scale: 1 } })
        fs.writeFileSync(path.join(SHOTS, `pricing-${w}-${scheme}.png`), Buffer.from(data, 'base64'))
      }
    }
  }
  // Each choice's own toggle on its row at every width (review of #744, 23.12; 24.12): a loose item, the wallet toggle
  // broke onto the next row at 1440 and read as the wallet scan's option.
  {
    await send('Emulation.setEmulatedMedia', { features: [] })
    await send('Page.navigate', { url: ORIGIN + PAGE })
    if (!(await until(`document.readyState === 'complete' && !!document.querySelector('[data-wallet-toggle]')`))) throw new Error(PAGE + ' did not load')
    /** @type {string[]} */
    const off = []
    for (let w = 320; w <= 1600; w += 20) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 768 })
      await sleep(30)
      const r = await js(`(() => [['check', '[data-batch-toggle]'], ['simulate', '[data-wallet-toggle]'], ['scan', 'select[name=chain]']].map(([kind, sel]) => {
        const c = document.querySelector('input[name=kind][value=' + kind + ']').closest('label').getBoundingClientRect(), el = document.querySelector(sel)
        if (!el) return null
        const t = (el.closest('label') || el).getBoundingClientRect(), mid = t.top + t.height / 2
        return mid > c.top && mid < c.bottom && t.left >= c.right - 0.5 ? null : kind + ' ' + JSON.stringify({ c: [Math.round(c.top), Math.round(c.right)], t: [Math.round(t.top), Math.round(t.left)] })
      }).filter(Boolean))()`)
      if (r.length) off.push(w + ': ' + r.join(' '))
    }
    const chains = await js(`[...document.querySelectorAll('select[name=chain] option')].map((o) => o.value).join() + ' ' + document.querySelector('form[data-calc]').getAttribute('data-scan-cap') + '/' + document.querySelector('form[data-calc]').getAttribute('data-scan-site')`)
    check('the lists loaded: the chain select offers both chains, Base and Robinhood Chain, and the form carries a ceiling and the site figure', chains === 'both,base,robinhood 6/27', chains)
    check('every width from 320 to 1600 px: each choice\'s own toggle sits on its row, right after it (batches, the wallet, the chains)', off.length === 0, off.slice(0, 4).join(' | '))
  }
} catch (e) {
  check('the browser run', false, e instanceof Error ? e.message : String(e))
} finally {
  await dropBrowser()
  await app.stop()
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch (_) {}
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
