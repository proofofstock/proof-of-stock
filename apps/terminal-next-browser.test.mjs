// @ts-check
// apps/terminal-next-browser.test.mjs: the new terminal in a real browser, served by the site and fed made-up answers
// (apps/terminal-next.fixture.mjs). Its clock is the test's: performance.now, Date.now and setTimeout stand still until the
// test moves them, so nothing here waits for wall time.
//   - layout at 360, 390, 980 and 1440 px: no sideways scroll, nothing past an edge, buttons 44 px and inputs 16 px on a
//     phone, the first verdict on the first screen;
//   - what is on the screen is the answer's: the real token, a deny, a look-alike with both addresses and no swap, another
//     issuer's token, a silent source, a limit;
//   - typing: one question 600 ms after the last key, and a late answer never over a newer one; key by key, with the answer
//     landing between two keys, the field, its caret and its focus stand and the amount asked is the one typed;
//   - an allow that has run out, by either clock, is no allow for a person or an agent, and no swap link is blue;
//   - a limit leaves the first verdict standing; a redraw leaves the keyboard where it was;
//   - the keyboard: suggestions, the last words typed, now, impostors and help; a look-alike's name is text;
//   - "All fields" asks for the passport when it is opened and not before; Copy link names the token and its chain.
// With no browser it says SKIP and passes, unless POS_BROWSER_TEST=required or --required is given (the locks give it).
//
// Run: node apps/terminal-next-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createStocksWeb } from './stocks-web.mjs'
import { loadTerminal } from './stocks-terminal-switch.mjs'
import { compareWorld, RUNS_TYPESCRIPT, skipLine } from './compare.fixture.mjs'
import { answer, rule, TOKEN, REAL, NOW, SILENT, HELD, FAKE } from './terminal-next.fixture.mjs'
import { launchBrowser, CHROME_FLAGS } from './demo-browser-launch.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'
import { chromeEnv, closeBrowser, killOnExit, BROWSER_SPAWN } from './browser-teardown.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  console.log(line); stopAtExpect(line)
}
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms))

const REQUIRED = process.env.POS_BROWSER_TEST === 'required' || process.argv.includes('--required')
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
  if (REQUIRED) { console.log('  FAIL ' + why); process.exit(1) }
  console.log(`  SKIP the browser test: ${why}\n\n0 passed, 0 failed`)
  process.exit(0)
}

if (!RUNS_TYPESCRIPT) { console.log(skipLine('the browser test')); process.exit(0) }

const { options, clean } = compareWorld()
// The server's options are read by a file with no types yet, so they are passed as they are.
const makeServer = /** @type {(options: any) => any} */ (createStocksWeb)
const app = makeServer({ ...options, terminal: await loadTerminal({ STP_TERMINAL_NEXT: '1' }) })
const { port } = await app.start(0, '127.0.0.1')
const PAGE = `http://127.0.0.1:${port}/stocks/terminal-next`

const DINARI = '0x' + 'd1'.repeat(20), COPY = REAL.slice(0, 22) + 'ff'.repeat(10), RH = '0x' + 'e5'.repeat(20)
// A look-alike's name is written by its creator: this one is markup, and must reach the screen as text.
const EVIL = '<img src=x onerror=globalThis.__evil=1>'
/** What the site's other routes answer, by the start of their path. */
const READS = {
  'api/overview': { market_now: { session: 'regular' }, chains: {
    base: { issuer: 'coinbase', listed: 9, minted: 5, priced: 2, newest_reading_at: '2026-11-10T14:50:00Z', rows: [{ symbol: 'EXAc', name: 'Example Corp', address: TOKEN, premium: 0.012, liquidity_usd: 500000, reference_held: true, reference_updated_at: '2026-11-10T14:00:00.000Z' }, { symbol: 'TWOc', name: 'Two', address: REAL, premium: -0.004, liquidity_usd: null, reference_held: false, reference_updated_at: '2026-11-10T14:58:00.000Z' }, { symbol: 'NOPc', name: 'None', address: DINARI, premium: null, liquidity_usd: null }] },
    robinhood: { issuer: 'robinhood', listed: 3, priced: 1, newest_reading_at: '2026-11-10T14:51:00Z', rows: [{ symbol: 'EXA', name: 'Example • Robinhood Token', address: RH, premium: 0.001, liquidity_usd: 90000 }] } } },
  'api/find': { match: 'exact', matches: [{ chain: 'base', issuer: 'coinbase', symbol: 'EXAc', name: 'Example Corp', address: TOKEN, minted: true }], co_issuer_matches: [{ chain: 'base', issuer: 'dinari', symbol: 'EXA', name: null, address: DINARI }], impostor_matches: [{ chain: 'base', address: COPY, imitates_symbol: 'EXAc' }] },
  'api/impostors': { chains: { base: { items: [{ address: COPY, symbol: EVIL, name: EVIL, kind: 'registry_symbol', registry_symbol: 'EXAc', first_seen_at: '2026-11-08T10:00:00Z' }] }, robinhood: { items: [] } } },
  'api/passport': { in_registry: true, identity: { symbol: EVIL }, issuer: { name: 'coinbase', symbol: 'EXAc', isin: 'US0000000001', multiplier: 1.25 }, issuer_factory: { created: false, checked_to_block: 1234567 }, impostor_listing: { first_seen_at: '2026-11-08T10:00:00Z' },
    latest: { dex_price_usd: 201, premium: 0.005, pools: { seen: 7, capped: false, top: [{ dex_id: 'aerodrome', quote_symbol: 'USDC', price_usd: 201, liquidity_usd: 400000, volume_h24_usd: 1000 }] } },
    series: { window_h: 24, premium_by_session: { regular: { n: 4, median: 0.002, min: -0.001, max: 0.004 }, closed: { n: 9, median: 0.004, min: 0.001, max: 0.012 } } }, series_points: [[NOW - 7200e3, 0.004, 'c'], [NOW - 3600e3, -0.002, 'r'], [NOW, 0.005, 'r']],
    same_stock_elsewhere: [{ chain: 'robinhood', issuer: 'robinhood', symbol: 'EXA', address: RH, multiplier: 1, latest: { dex_price_usd: 160, premium: 0.001 } }] },
  verify: { listed: true, issuer: 'coinbase', symbol: 'EXAc', name: 'Example Corp', code: 'issuer_listed', coverage_verdict: 'definite', checked_issuers: ['coinbase'], impostor: null, issuer_like_address: null },
}
// Put in before the page's own scripts: a clock that stands still, and the site's answers. The checks wait for the test.
const FAKED = `(() => {
  let t = 1000, id = 0, slept = 0
  const timers = new Map(), READS = ${JSON.stringify(READS)}
  performance.now = () => t
  Date.now = () => ${NOW} + t - 1000 + slept
  window.__sleep = (ms) => { slept += ms }
  window.setTimeout = (f, ms = 0) => { timers.set(++id, { at: t + ms, f }); return id }
  window.clearTimeout = (n) => { timers.delete(n) }
  window.__pass = async (ms) => { const end = t + ms; for (;;) { const next = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; t = Math.max(t, next[1].at); timers.delete(next[0]); next[1].f() } t = end; await __settle() }
  window.__settle = () => new Promise((r) => { const c = new MessageChannel(); let n = 8; c.port1.onmessage = () => (--n ? c.port2.postMessage(0) : r(true)); c.port2.postMessage(0) })
  window.__asked = []; window.__reads = []
  window.fetch = (u) => {
    const s = String(u)
    if (s.startsWith('api/terminal_check')) return new Promise((resolve, reject) => { const p = new URLSearchParams(s.split('?')[1]); __asked.push({ chain: p.get('chain'), token: p.get('token'), usd: Number(p.get('usd')), reply: (status, body, headers) => resolve(new Response(JSON.stringify(body), { status, headers })), fail: () => reject(new Error('down')) }) })
    const k = Object.keys(READS).find((x) => s.startsWith(x))
    window.__reads.push(s)
    // A full list, held until the check lets it go: a row for every place the list has, two of them against an older price.
    if (k === 'api/overview' && location.search.includes('full=1')) return new Promise((r) => { window.__release = () => r(new Response(JSON.stringify({ market_now: { session: 'closed' }, chains: { base: { issuer: 'coinbase', listed: 90, minted: 60, priced: 40, newest_reading_at: '2026-11-10T14:50:00Z', rows: Array.from({ length: 13 }, (_, i) => ({ symbol: 'ROW' + i + 'c', name: 'Row ' + i, address: '0x' + String(i + 10).repeat(20), premium: (i % 2 ? -1 : 1) * (0.05 - i / 1000), liquidity_usd: 1234567, reference_held: i > 10, reference_updated_at: '2026-11-09T21:00:00.000Z' })) } } }), { status: 200 })) })
    return Promise.resolve(new Response(JSON.stringify(!k ? { error: 'not here' } : k === 'api/passport' && !s.includes('series=1') ? { ...READS[k], series_points: undefined } : READS[k]), { status: k ? 200 : 404 }))
  }
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (x) => { window.__copied = x } } })
})()`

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
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-terminal-chrome-'))
  proc = spawn(BROWSER, [...CHROME_FLAGS, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', env: chromeEnv(profile), ...BROWSER_SPAWN })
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
killOnExit(() => [proc, profile])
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
  if (launched.skipped && REQUIRED) throw new Error('the browser did not start, and the browser test is required')
  if (launched.skipped) { await dropBrowser(); await app.stop(); clean(); console.log('\n0 passed, 0 failed'); process.exit(0) }
  if (!launched.ok) throw launched.error
  const OWN = /^Loading (the image|a manifest from) 'https:\/\/proofofstock\.com\/(logo\.png|icons\/|manifest\.webmanifest)/
  /** @type {string[]} */
  const broken = []
  handlers.push((msg) => {
    if (msg.method === 'Log.entryAdded' && /Content Security Policy/i.test(msg.params.entry.text) && !OWN.test(msg.params.entry.text)) broken.push(msg.params.entry.text)
    if (msg.method === 'Runtime.exceptionThrown') broken.push(String(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text))
  })
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable')
  await send('Page.addScriptToEvaluateOnNewDocument', { source: FAKED })
  const at = (/** @type {number} */ width) => send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 700 })
  const load = async (/** @type {string} */ q) => {
    await send('Page.navigate', { url: 'about:blank' })
    await send('Page.navigate', { url: PAGE + q })
    for (let i = 0; i < 150; i++) { if (await js(`document.readyState === 'complete' && !!window.__settle && !/Loading/.test(document.querySelector('#tn-out')?.textContent ?? 'Loading')`)) { await js('__settle()'); return } await sleep(100) }
    throw new Error('the page did not load')
  }
  const reply = (/** @type {number} */ n, /** @type {any} */ body, status = 200, headers = {}) => js(`__asked[${n}].reply(${status}, ${JSON.stringify(body)}, ${JSON.stringify(headers)}); __settle()`)
  const text = () => js(`document.querySelector('#tn-out').innerText`)
  const heads = () => js(`[...document.querySelectorAll('#tn-out h2')].map((x) => x.textContent)`)
  const links = () => js(`[...document.querySelectorAll('#tn-out a')].map((x) => x.href)`)
  const press = async (/** @type {string} */ key, /** @type {string | undefined} */ t = undefined) => { const code = /** @type {Record<string, number>} */ ({ Enter: 13, ArrowUp: 38, ArrowDown: 40, Escape: 27, Tab: 9 })[key]; await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: code, text: t }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: code }); await js('__settle()') }
  const type = async (/** @type {string} */ sel, /** @type {string} */ s) => { await js(`(() => { const i = document.querySelector('${sel}'); i.focus(); i.select() })()`); await send('Input.insertText', { text: s }); await js('__settle()') }
  /** One key at a time, where the caret is. @param {string} s */
  const keys = async (s) => { for (const c of s) await send('Input.insertText', { text: c }); await js('__settle()') }
  const back = async () => { for (const kind of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type: kind, key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); await js('__settle()') }
  const cardOf = () => js(`document.querySelector('.tn-get')?.innerText ?? ''`)
  const swapsNow = () => js(`[...document.querySelectorAll('#tn-out .tn-act a')].filter((x) => /aerodrome|uniswap/.test(x.href)).map((x) => x.textContent + (x.matches('.tn-main-b') ? ' (blue)' : '')).join()`)
  const T1 = `?chain=base&address=${TOKEN}`

  console.log('the room the list takes')
  for (const [width, height] of [[360, 800], [390, 844], [700, 900], [761, 900], [1280, 4200], [1440, 900]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 700 })
    await send('Page.navigate', { url: 'about:blank' })
    await send('Page.navigate', { url: PAGE + '?full=1' })
    for (let i = 0; i < 150 && !await js(`document.readyState === 'complete' && !!window.__release`); i++) await sleep(100)
    const tall = () => js(`Math.round(document.getElementById('tn-out').getBoundingClientRect().height)`)
    const before = await tall()
    await js(`(window.__release(), __settle())`)
    const after = await tall(), rows = await js(`document.querySelectorAll('.tn-gap').length`)
    check(`${width} x ${height}: the frame is as tall before the list as with it`, rows === 13 && before === after, `${before} -> ${after}, ${rows} rows`)
  }
  console.log('the layout')
  /** @type {[string, string, any][]} */
  const views = [['the real token', T1, answer({ rules: [...HELD, ...SILENT], market: { session: 'closed' } })], ['a look-alike', `?chain=base&address=${COPY}`, answer({ rules: FAKE, token: COPY, symbol: null, issuer: null, quote: null })], ['the largest gaps', '', null]]
  for (const [name, q, a] of views) {
    const bad = []
    for (const width of [360, 390, 980, 1440]) {
      await at(width); await load(q)
      if (a) await reply(0, a)
      for (const who of ['human', 'agent']) {
        await js(`document.querySelector('[data-who=${who}]').click(); document.querySelectorAll('#tn-out details').forEach((d) => { d.open = true }); __settle()`)
        const m = await js(MEASURE)
        if (m.inner !== width || m.scrollWidth > width || m.n) bad.push(`${width} ${who} ${JSON.stringify(m)}`)
        if (width < 700) {
          const small = await js(`[...document.querySelectorAll('#tn button, #tn a, #tn input, #tn select, #tn summary')].filter((x) => { const r = x.getBoundingClientRect(); return r.width && !x.matches('.tn-link') && (r.height < 44 || (x.matches('input, select') && parseFloat(getComputedStyle(x).fontSize) < 16)) }).map((x) => x.className + ' ' + x.textContent.slice(0, 20) + ' ' + x.getBoundingClientRect().height)`)
          if (small.length) bad.push(`${width} ${who} small: ${small.join(' | ')}`)
        }
      }
    }
    check(`${name}, 360 to 1440 px, for a person and an agent: no sideways scroll, nothing past an edge, 44 px and 16 px on a phone`, bad.length === 0, bad.join('\n'))
  }
  const tight = []
  for (const width of [360, 390]) for (const [chain, issuer] of [['base', 'Coinbase'], ['robinhood', 'Robinhood']]) {
    await at(width); await load(`?chain=${chain}&address=${TOKEN}`); await reply(0, answer({ chain, issuer, rules: HELD, market: { session: 'closed' } }))
    const m = await js(`(() => { const [a, b, c] = ['.tn-end', '.tn-ref', '.tn-end.tn-right'].map((s) => { const r = document.createRange(), el = document.querySelector('.tn-gauge ' + s); r.selectNodeContents(el); return { ...r.getBoundingClientRect().toJSON(), lines: r.getClientRects().length, text: el.textContent } }); return { text: b.text, lines: b.lines, left: b.left - a.right, right: c.left - b.right } })()`)
    if (!m.text.startsWith(issuer + "'s last $") || m.lines !== 1 || m.left < 4 || m.right < 4) tight.push(`${width} ${JSON.stringify(m)}`)
    await js(`document.querySelector('[data-who=agent]').click(); __settle()`)
    if (await js(`[...document.querySelectorAll('.tn-code header button')].some((x) => { const r = document.createRange(); r.selectNodeContents(x); return r.getClientRects().length !== 1 })`)) tight.push(`${width} a copy button on two lines`)
  }
  check('on a phone the scale names the issuer\'s last price on one line, clear of both ends, and each copy button keeps to one', tight.length === 0, tight.join('; '))
  await at(390); await load(T1); await reply(0, views[0][2])
  const low = await js(`[...document.querySelectorAll('.tn-vd')].map((x) => Math.round(x.getBoundingClientRect().bottom))`)
  check('on a phone both verdicts are on the first screen', low.length === 2 && low[0] <= 400 && low[1] <= 640, low.join())

  console.log('what the screen says is what the answer says')
  await at(1440); await load(T1)
  check('an opened link asks once, for that token, on its chain', await js(`__asked.length === 1 && __asked[0].chain === 'base' && __asked[0].token === '${TOKEN}' && __asked[0].usd === 100`))
  await reply(0, answer())
  let t = await text(), l = await links()
  check('an allow: real, passed, what the amount gets, the full address in the text', (await heads()).join('|') === 'This is the real EXAc|The checks passed' && t.includes('0.498 EXAc') && t.includes(TOKEN) && t.includes('Example Corp'), t)
  check('the swap links lead to the exchanges\' own pages for this very contract, the quote\'s first', l.filter((/** @type {string} */ x) => x.includes('aerodrome.finance') || x.includes('uniswap.org')).length === 2 && l[0].startsWith('https://aerodrome.finance/swap') && l[0].toLowerCase().includes(TOKEN) && await swapsNow() === 'Swap on Aerodrome (blue),Open Uniswap', `${l.join()} ${await swapsNow()}`)
  await js('__pass(14100)')
  t = await text()
  check('once the quote has run out an allow is no longer shown as one', !t.includes('The checks passed\n') && /quote has run out/.test(t) && await swapsNow() === 'Open Aerodrome,Open Uniswap', t)
  await js(`document.querySelector('[data-who=agent]').click(); __settle()`)
  const spent = await js(`document.querySelector('.tn-decision').className + ' ' + document.querySelector('.tn-dec').innerText`)
  check('nor for an agent: not green, and no leave to buy', !/tn-c-good/.test(spent) && /run out/.test(spent) && !/may buy/.test(spent), spent)
  await load(T1); await reply(0, answer())
  // Asleep: the page's own clock stands still, the wall clock goes on, and no timer has fired yet.
  await js(`__sleep(3600e3); dispatchEvent(new Event('focus')); __settle()`)
  t = await text()
  check('after an hour asleep an allow is over, though the page\'s own clock stood still', !t.includes('The checks passed\n') && /quote has run out/.test(t) && !/blue/.test(await swapsNow()), t)
  await load(T1); await reply(0, answer({ quote: { ...answer().quote, source: 'kyberswap' } }))
  check('a quote from elsewhere makes no exchange\'s link the one to swap on', await swapsNow() === 'Open Aerodrome,Open Uniswap', await swapsNow())
  await load(T1); await reply(0, answer({ rules: SILENT }))
  check('nor does an answer that is no allow', await swapsNow() === 'Open Aerodrome,Open Uniswap', await swapsNow())
  await load(T1); await reply(0, answer({ quote: null, rules: [rule('simulated_buy', null, { reason: 'quote_unavailable' })] }))
  l = await links()
  check('with no quote there is no swap link: the chart, the contract and the share\'s page stay', await swapsNow() === '' && l.length === 3 && l[2].endsWith('/token/EXA'), l.join())
  await load(T1); await reply(0, answer())

  await type('#tn-usd', '10000'); await js('__pass(600)')
  await reply(1, answer({ usd: 10000, rules: [rule('max_price_impact', false, { reason: 'over_limit', value: 0.071, limit: 0.02 })] }))
  l = await links()
  check('a deny: not this amount, and no swap', (await heads())[1] === "Don't buy for $10,000" && !l.some((/** @type {string} */ x) => /aerodrome|uniswap/.test(x)), l.join())

  await load(`?chain=base&address=${COPY}`); await reply(0, answer({ rules: FAKE, token: COPY, symbol: null, issuer: null, quote: null })); await js('__settle()')
  t = await text(); l = await links()
  check('a look-alike: not real, both addresses in full, the evidence, no price and no way to buy', (await heads())[0] === 'This is not the real EXAc' && t.includes(REAL) && t.includes(COPY) && /never created it/.test(t) && /since 8 Nov 2026/.test(t) && !/You (pay|get)/.test(t) && l.length === 0, t)
  check('its creator\'s name is text on the screen, never markup', t.includes('<img src=x') && await js(`window.__evil === undefined && !document.querySelector('#tn-out img[src="x"]')`))
  await js(`[...document.querySelectorAll('.tn-guarded button')][0].click()`)
  check('its page opens only after it was said what it is', /Not EXAc: open it anyway/.test(await text()) && (await links()).length === 1)
  await js(`document.querySelector('.tn-head .tn-main-b').click(); __settle()`)
  check('the button leads to the real one', await js(`__asked.at(-1).token === '${REAL}'`))

  await load(`?chain=base&address=${DINARI}`); await reply(0, answer({ token: DINARI, issuer: 'Dinari', symbol: 'EXA', quote: null, rules: [rule('issuer_listed', null, { reason: 'other_issuer' })] })); await js('__settle()')
  t = await text()
  check('another issuer\'s token: whose it is, never a fake, and the chain\'s own token beside it', /This is Dinari's EXA, not Coinbase's/.test(t) && !/not real|fake|look-alike/i.test(t) && /Open Coinbase's EXAc/.test(t) && !(await links()).some((/** @type {string} */ x) => /swap/.test(x)), t)
  await load(T1); await reply(0, answer({ quote: null, market: null, rules: [rule('simulated_buy', null, { reason: 'unread' }), rule('max_premium', null, { reason: 'unread' }), rule('max_price_impact', null, { reason: 'unread' }), rule('min_liquidity', null, { reason: 'unread' })] }))
  t = await text()
  check('a silent source: said as such, with no price made up', /Price can't be confirmed now/.test(t) && /no quote/.test(t) && /not read/.test(t) && !/your price/.test(t), t)

  await load(T1); await reply(0, answer({ symbol: null, quote: null, rules: [rule('issuer_listed', false, { reason: 'listing_contradicted', evidence: { held_reason: 'factory_conflict' } })] }))
  t = await text()
  check('a listing the chain contradicts: both verdicts say so, and nothing leads to a buy', (await heads()).join('|') === "The blockchain contradicts this listing|Don't buy it now" && !/on no issuer list|fake|You pay/.test(t) && await swapsNow() === '', t)
  await load('?chain=constructor')
  check('a chain no address bar should name leaves the page as it opens', /Furthest from Coinbase's price/.test(await text()))

  console.log('typing an amount')
  await load(T1); await reply(0, answer())
  for (const s of ['2', '25', '250']) { await type('#tn-usd', s); await js('__pass(300)') }
  await js('__pass(299)')
  const before = await js('__asked.length')
  await js('__pass(1)')
  check('one question, 600 ms after the last key', before === 1 && await js('__asked.length === 2 && __asked[1].usd === 250'), before)
  await type('#tn-usd', '400'); await js('__pass(600)')
  await reply(2, answer({ usd: 400, quote: { ...answer().quote, tokens_out: 4.44 } }))
  await reply(1, answer({ usd: 250, quote: { ...answer().quote, tokens_out: 2.22 } }))
  t = await text()
  check('a late answer to the old amount does not replace the newer one', t.includes('4.44 EXAc') && !t.includes('2.22'), t)
  // As the review found it: the answer lands between two keys.
  await load(T1); await reply(0, answer())
  await js(`document.querySelector('#tn-usd').focus(); document.querySelector('#tn-usd').select()`)
  await keys('12'); await js('__pass(600)'); await keys('.'); await reply(1, answer({ usd: 12 })); await keys('5'); await js('__pass(600)')
  check('12, the answer, then .5 asks $12.50 and not $125', await js(`__asked.length === 3 && __asked[2].usd === 12.5 && document.querySelector('#tn-usd').value === '12.5'`), await js(`__asked.map((x) => x.usd).join() + ' ' + document.querySelector('#tn-usd').value`))
  await reply(2, answer({ usd: 12.5 }))
  await type('#tn-usd', '500'); await js(`document.querySelector('#tn-usd').setSelectionRange(0, 0)`)
  await keys('1'); await js('__pass(600)'); await reply(3, answer({ usd: 1500 })); await keys('2'); await js('__pass(600)')
  check('typed before 500, with an answer in between, 12 asks $12,500: the caret stays where it was', await js(`__asked.at(-1).usd === 12500 && document.querySelector('#tn-usd').value === '12500'`), await js(`__asked.map((x) => x.usd).join() + ' ' + document.querySelector('#tn-usd').value`))
  await type('#tn-usd', '500000'); await js('__pass(600)'); await reply(5, answer({ usd: 500000 })); await keys('0'); await js('__pass(600)')
  t = await text()
  check('5,000,000 typed over an answer for $500,000 asks nothing, says why, and the card names its own amount', await js(`__asked.length === 6 && document.querySelector('#tn-usd').value === '5000000'`) && /From \$1 to \$1,000,000/.test(t) && /^For \$500,000 you get/.test(await cardOf()), t)
  await type('#tn-usd', '700'); await js('__pass(300)'); await keys('x'); await js('__pass(5000)')
  check('an amount that stops being one is not asked after all', await js('__asked.length === 6') && /^For \$500,000 you get/.test(await cardOf()), await cardOf())
  await type('#tn-usd', '12,50'); await js('__pass(600)')
  check('a comma for cents is said to be none, and never asks $1,250', await js('__asked.length === 6') && /Cents take a dot/.test(await text()))
  await type('#tn-usd', '1600'); await js(`document.querySelector('#tn-usd').blur(); __settle()`)
  check('the field is written tidily once it is left, and not before', await js(`document.querySelector('#tn-usd').value === '1,600'`))
  await js('__pass(600)'); await reply(6, answer({ usd: 1600 }))
  await js(`document.querySelector('#tn-usd').focus(); document.querySelector('#tn-usd').setSelectionRange(4, 4)`)
  const bare = await js(`document.querySelector('#tn-usd').value`)
  await back(); const cut = await js(`document.querySelector('#tn-usd').value`); await back(); await js('__pass(300)')
  check('deleting from a tidied 1,600 leaves 160 and 16, never 1,6 read as $16', bare === '1600' && cut === '160' && await js(`document.querySelector('#tn-usd').value === '16' && __asked.length === 7`), `${bare} ${cut}`)
  await type('#tn-usd', '1,6'); await js('__pass(5000)')
  check('a 1,6 of someone\'s own asks nothing, and says why', await js('__asked.length === 7') && /only between thousands/.test(await text()), await text())
  await js(`document.querySelectorAll('.tn-chip')[1].focus()`); await press('Enter', '\r'); await reply(7, answer({ usd: 1000 }))
  check('a redraw leaves the keyboard on the button it was on', await js(`document.activeElement.matches('.tn-chip') && __asked.at(-1).usd === 1000`))
  await js(`document.querySelector('.tn-all summary').focus(); __pass(14100)`)
  const stay = [await js(`document.activeElement.textContent`)]
  await js(`[...document.querySelectorAll('.tn-asof button')][0].focus()`); await press('Enter', '\r')
  stay.push(await js(`document.activeElement.id`)); await reply(8, answer({ usd: 1000 }))
  await js(`[...document.querySelectorAll('.tn-act a')][0].focus(); __pass(14100)`)
  stay.push(await js(`document.activeElement.textContent`))
  check('on "All fields", on a link whose words change, and never at the top of the page', stay.join('|') === 'All fields|tn-out|Open Aerodrome', stay.join('|'))

  await load(T1); await reply(0, answer()); await type('#tn-usd', '400'); await js('__pass(600)'); await reply(1, answer({ usd: 400, quote: { ...answer().quote, tokens_out: 4.44 } }))
  const quoted = await swapsNow()
  await type('#tn-usd', '4000'); const held = [await swapsNow()]
  await js('__pass(600)'); held.push(await swapsNow())
  check('nor has one that waits to be asked, or is asked: the last amount\'s links go with the first key', quoted === 'Swap on Aerodrome (blue),Open Uniswap' && held.join('|') === '|', `${quoted} / ${held.join('|')}`)
  await load(T1); await reply(0, answer()); await type('#tn-usd', '12,50')
  const none = await swapsNow(); t = await text()
  check('what is no amount has no links, and the answer beside it says it is for $100', none === '' && /Least you get for \$100/.test(t) && /For \$100, under/.test(t) && /^For \$100 you get/.test(await cardOf()), `${none} ${t}`)
  await type('#tn-usd', '100')
  check('they are back with the amount they were quoted for, and nothing is asked', await swapsNow() === 'Swap on Aerodrome (blue),Open Uniswap' && await js('__asked.length === 1') && !/for \$100/.test(await text()), await swapsNow())
  await load(T1); await reply(0, answer({ rules: SILENT })); await type('#tn-usd', '12,50')
  t = await text()
  check('a reason that names no amount says which one it is for', /For \$100: Coinbase's list does not say/.test(t), t)

  await load(T1); await reply(0, answer()); await type('#tn-usd', '250'); await js('__pass(600)')
  await js(`document.querySelector('[data-who=agent]').click(); __settle()`)
  const early = await js(`document.querySelector('.tn-decision').className + ' ' + document.querySelector('.tn-dec').innerText`); t = await text()
  check('an agent, while another amount is asked: each part says it is for $100, and no green', !/tn-c-good/.test(early) && /may buy for \$100,/.test(early) && /Request for \$100/i.test(t) && /Response for \$100/i.test(t) && /Checking \$250/.test(t), t)
  await js('__pass(14100)')
  const late = await js(`document.querySelector('.tn-dec').innerText`)
  check('an answer runs out for an agent while another amount is asked', /run out/.test(late) && !/may buy/.test(late), late)
  await load(T1); await reply(0, answer()); await type('#tn-usd', '250'); await js('__pass(600)'); await js(`document.querySelector('[data-who=agent]').click(); __settle()`)
  await js(`__sleep(3600e3); dispatchEvent(new Event('focus')); __settle()`)
  check('and after an hour asleep, at once', !/may buy/.test(await js(`document.querySelector('.tn-dec').innerText`)))
  await load(T1); await reply(0, answer()); await type('#tn-usd', '250'); await js('__pass(600)'); await js('__pass(20000)')
  t = await text()
  check('for a person too: nothing of the old answer stands as passed', !/The checks passed/.test(t) && /Checking \$250/.test(t) && await swapsNow() === '', t)

  await load(T1); await reply(0, answer()); await type('#tn-usd', '400'); await js('__pass(600)'); await reply(1, answer({ usd: 400, quote: { ...answer().quote, tokens_out: 4.44 } }))
  check('the field keeps what was typed, and the focus', await js(`document.activeElement.id === 'tn-usd' && document.activeElement.value === '400'`))
  await type('#tn-usd', '500'); await js('__pass(600)')
  await reply(2, { error: 'x', code: 'rate_limited', retry_after_s: 34 }, 429, { 'retry-after': '34' })
  t = await text()
  check('a refused amount leaves no other amount\'s answer under it: whose token it is stays, and the price for it waits', (await heads()).join('|') === 'This is the real EXAc|The price for $500 has to wait' && /Many checks right now\. Try again in a minute\./.test(t) && !/4\.44|For \$400/.test(t), t)
  check('a refused amount has no quote: no link to an exchange', await swapsNow() === '', await swapsNow())
  const againBtn = `[...document.querySelectorAll('#tn-out button')].find((x) => x.textContent === 'Try again')`
  check('the button waits until then', await js(`${againBtn}.disabled`) && await js(`__pass(34000).then(() => !${againBtn}.disabled && __asked.length === 3)`))
  await type('#tn-usd', '0.5'); await js('__pass(600)')
  check('an amount out of bounds is said at the field, and not asked', /From \$1 to \$1,000,000/.test(await text()) && await js(`__asked.length === 3 && document.querySelector('#tn-usd').getAttribute('aria-invalid') === 'true'`))
  await load(T1); await reply(0, answer()); await js('__pass(14100)'); await js(`document.querySelector('.tn-asof button').click(); __settle()`)
  await reply(1, { error: 'x', code: 'rate_limited', retry_after_s: 34 }, 429, { 'retry-after': '34' }); t = await text()
  check('on a limit the same amount\'s last answer stays, with its amount and its time', /This is the answer for \$100 from 15:00:0\d UTC/.test(t) && /For \$100 you get/.test(t), t)
  await load(T1); await reply(0, { error: 'x', code: 'rate_limited', limit: 'site', retry_after_s: 34 }, 429, { 'retry-after': '34' }); await js('__settle()')
  t = await text()
  check('a limit on the first check: still whose token it is, by the free answer, and only the price waits', (await heads()).join('|') === 'This is the real EXAc|The price for $100 has to wait' && t.includes(TOKEN) && await swapsNow() === '' && await js(`__reads.some((x) => x.startsWith('verify?'))`), t)
  await js('__pass(34000)'); await js(`[...document.querySelectorAll('#tn-out button')].find((x) => x.textContent === 'Try again').click(); __settle()`)
  check('it stays while the price is asked for again', (await heads()).join('|') === 'This is the real EXAc|Checking $100\u2026' && await js('__asked.length === 2'), (await heads()).join('|'))
  await reply(1, { error: 'x', code: 'rate_limited', retry_after_s: 34 }, 429, { 'retry-after': '34' }); await js(`document.querySelector('[data-who=agent]').click(); __settle()`)
  t = await text()
  check('an agent reads the limit, and the request it can make itself', /Many checks right now\. Try again in a minute\./.test(t) && /check_before_buy/.test(t) && !await js(`!!document.querySelector('.tn-decision')`), t)

  console.log('the frame keeps its room while an answer is on its way')
  // Where the block under the frame stands, in the page: the credit line under the answer.
  const below = () => js(`Math.round(document.getElementById('tn-credit').getBoundingClientRect().top + scrollY)`)
  const seen = () => text()
  for (const width of [1440, 980, 390]) {
    await at(width); await load(T1); await reply(0, answer())
    // A late web font moves lines on its own: measured once the fonts are in.
    await js(`document.fonts.ready.then(() => __settle())`)
    let n = 0
    const parts = () => js(`[...document.querySelectorAll('#tn-out > *, .tn-two > * > *')].map((e) => e.className.split(' ')[0] + ':' + Math.round(e.getBoundingClientRect().height)).join(' ')`)
    for (const usd of [1000, 10000]) {
      const before = await below(), stood = await parts()
      await js(`document.querySelector('.tn-chip[data-usd="${usd}"]').click(); __settle()`)
      const during = await below(), shown = await seen()
      check(`${width}: $${usd} asked: nothing under the frame moves, and no number of the last amount is read`, during === before && !/2\.22|For \$100 you|The checks passed/.test(shown) && shown.includes(`Checking $${usd.toLocaleString('en-US')}`), `${before} -> ${during} [${stood}] [${await parts()}] ${shown}`)
      await reply(++n, answer({ usd }))
      const after = await below()
      check(`${width}: ...and an answer of the same shape leaves it where it was`, Math.abs(after - before) <= 2, `${before} -> ${after}`)
    }
    // Clicks faster than the answers: the late answer to an older click is never drawn.
    await js(`__sleep(20e3); document.querySelector('.tn-chip[data-usd="1000"]').click(); document.querySelector('.tn-chip[data-usd="10000"]').click(); __settle()`)
    await reply(n + 1, answer({ usd: 1000, quote: { ...answer().quote, tokens_out: 7.77 } }))
    check(`${width}: a late answer to an older click is not painted`, !/7\.77/.test(await text()) && (await seen()).includes('Checking $10,000'), await text())
    // Another token: a shape with nothing of the old one in it, and the room held.
    const before = await below()
    await js(`(() => { document.querySelector('#tn-q').value = '${DINARI}'; document.querySelector('#tn-form').requestSubmit() })(); __settle()`)
    const during = await below(), shown = await seen()
    check(`${width}: another token asked: nothing under the frame moves up, and nothing of the last one is read`, during >= before - 2 && !/This is the real|you get|2\.22/.test(shown) && /Checking/.test(shown), `${before} -> ${during} ${shown}`)
    // No answer: slow words and a way to ask again after 6 s, and in the end the room is given back.
    const asked = await js('__asked.length')
    await js('__pass(6000)')
    check(`${width}: after 6 s without an answer it is said, with a way to ask again`, /No answer after 6 seconds/.test(await text()), await text())
    await js(`[...document.querySelectorAll('#tn-out button')].find((x) => x.textContent === 'Try again').click(); __settle()`)
    check(`${width}: ...which asks again`, await js(`__asked.length === ${asked} + 1`))
    await js('__pass(30000)')
    check(`${width}: a request that never ends is given up on, and no placeholder or held height stays`, await js(`(() => { const o = document.getElementById('tn-out'); return !o.querySelector('[aria-busy], .tn-ph') && o.style.minHeight === '' && !o.hasAttribute('data-loading') })()`) && /did not answer in time/.test(await text()), await text())
  }

  console.log('a script that is refused')
  const stuck = () => js(`(() => { const x = document.querySelector('.tn-stuck'), l = document.querySelector('.tn-load'), see = (e) => !!e && getComputedStyle(e).visibility === 'visible' && e.getBoundingClientRect().height > 0; return { there: !!x, stuck: see(x), loading: see(l), same: x?.querySelector('a').href === location.href } })()`)
  await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*/terminal-next.js'] })
  await send('Page.navigate', { url: 'about:blank' }); await send('Page.navigate', { url: PAGE + T1 }); await sleep(1500)
  let f = await stuck()
  check('a refused script: Loading at first', f.there && !f.stuck && f.loading, JSON.stringify(f))
  await sleep(7500); f = await stuck()
  check('...and after 8 s the frame says it did not load, with a link to the same page', f.stuck && !f.loading && f.same, JSON.stringify(f))
  await send('Network.setBlockedURLs', { urls: [] })
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 200, deviceScaleFactor: 1, mobile: true })
  await send('Page.navigate', { url: PAGE.replace('terminal-next', '') })
  for (let i = 0; i < 100 && !await js(`document.readyState === 'complete' && !!document.querySelector('.tn-load') && !document.querySelector('.tn-stuck')`); i++) await sleep(100)
  await sleep(9000); f = await stuck()
  check('on the home page, not scrolled to: the list is not read, and the line never shows', !f.there && f.loading && !await js(`__reads.some((x) => x.startsWith('api/overview'))`), JSON.stringify(f))
  await at(390)

  console.log('a link to the home page lands at the terminal')
  await at(390)
  await send('Page.navigate', { url: 'about:blank' })
  await send('Page.navigate', { url: PAGE.replace('terminal-next', '') + '?base=exa&full=1' })
  for (let i = 0; i < 150 && !await js(`document.readyState === 'complete' && !!window.__settle && !!document.getElementById('terminal')`); i++) await sleep(100)
  const grow = () => js(`(() => { const d = document.createElement('div'); d.style.height = '900px'; document.getElementById('terminal').before(d); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(Math.round(document.getElementById('terminal').getBoundingClientRect().top))))) })()`)
  // The gaps are read slower than the search here: released only now.
  await js('__settle()'); await js('__settle()'); await js('(window.__release(), __settle())'); await js('__settle()')
  const behind = await js(`({ text: document.getElementById('tn-out').innerText.slice(0, 80), rows: document.querySelectorAll('.tn-gap').length, list: !document.getElementById('tn-sug').hidden })`)
  check('a link that opens nothing shows its list, and the list of gaps read at the same time does not take the place of that answer', behind.list && behind.rows === 0 && /Nothing opened for .exa./.test(behind.text), JSON.stringify(behind))
  let top = await grow()
  check('what grows above after the link landed does not push the terminal off the screen', top >= 0 && top < 200, String(top))
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Shift' })
  top = await grow()
  check('...and once the reader does anything, the page is theirs', top > 700, String(top))
  console.log('the line')
  await load(''); await type('#tn-q', 'exac'); await js('__pass(250)'); await press('Enter', '\r')
  check('a symbol typed whole, in any case, opens on Enter', await js(`__asked.length === 1 && __asked[0].token === '${TOKEN}'`), await js('JSON.stringify(__asked)'))
  await load(''); await js(`document.querySelector('#tn [data-chain=all]').click()`); await type('#tn-q', 'exac'); await js('__pass(250)'); await press('Enter', '\r')
  check('...and with both chains shown', await js(`__asked.length === 1 && __asked[0].token === '${TOKEN}'`), await js('JSON.stringify(__asked)'))
  await load(''); await type('#tn-q', REAL); await press('Enter', '\r'); await reply(0, answer())
  const shown = await js(`(() => { const e = document.querySelector('#tn-q'); e.value = 'exa'; document.getElementById('tn-form').requestSubmit(); return document.getElementById('tn-out').innerText })()`)
  check('while words are looked up the earlier card is gone', /Checking exa/.test(shown) && !/This is the real/.test(shown), shown.slice(0, 120))
  await js('__pass(250)')
  check('...and words that open nothing leave no card as their answer', await js(`/Nothing opened for .exa./.test(document.getElementById('tn-out').innerText) && !/This is the real/.test(document.getElementById('tn-out').innerText)`), await js(`document.getElementById('tn-out').innerText.slice(0, 160)`))
  await js(`document.querySelector('#tn-q').focus()`); await js('__pass(250)'); await press('Escape')
  check('...and closing the list brings the card back', await js(`/This is the real/.test(document.getElementById('tn-out').innerText)`))
  await js(`document.querySelector('#tn-q').value = ''`); await type('#tn-q', 'exa'); await js('__pass(250)')
  const clicked = await js(`(() => { document.querySelectorAll('.tn-hit')[1].click(); return document.getElementById('tn-out').innerText })()`)
  check('a row clicked in the list: the earlier card is gone at once', !/This is the real/.test(clicked), clicked.slice(0, 120))
  await load(''); await type('#tn-q', REAL); await press('Enter', '\r'); await reply(0, answer())
  const pasted = await js(`(() => { const e = document.querySelector('#tn-q'); e.value = '${DINARI}'; document.getElementById('tn-form').requestSubmit(); return document.getElementById('tn-out').innerText })()`)
  check('while a pasted address is looked up the earlier card is gone', !/This is the real/.test(pasted), pasted.slice(0, 120))
  await load(''); await type('#tn-q', 'exa'); await js('__pass(250)')
  const rows = await js(`[...document.querySelectorAll('.tn-hit')].map((x) => x.innerText.replace(/\\s+/g, ' '))`)
  check('both issuers of one ticker, each by name, and the look-alike marked', rows.length === 3 && /EXAc Example Corp · Coinbase/.test(rows[0]) && /EXA Dinari/.test(rows[1]) && !/not real/.test(rows[0] + rows[1]) && /Look-alike of EXAc.*not real/.test(rows[2]), rows.join(' | '))
  await press('Enter', '\r')
  check('Enter opens neither of two issuers\' tokens by itself', await js('__asked.length === 0'))
  await press('ArrowDown'); await press('ArrowDown'); await press('Enter', '\r')
  check('the arrows and Enter open the one chosen', await js(`__asked.length === 1 && __asked[0].token === '${DINARI}'`))
  check('the keyboard stays on the token\'s tab when its answer lands', await reply(0, answer({ token: DINARI, issuer: 'Dinari', symbol: 'EXA', quote: null, rules: [rule('issuer_listed', null, { reason: 'other_issuer' })] })) && await js(`document.activeElement.matches('.tn-tab[aria-pressed=true]') && document.activeElement.textContent === 'EXA'`))
  await type('#tn-q', 'exa'); await js('__pass(250)'); await press('ArrowDown'); await press('ArrowDown')
  await keys('x'); await press('Enter', '\r')
  check('a row marked for the old words is not what Enter opens for the new ones', await js(`__asked.length === 1 && __reads.filter((x) => !x.includes('api/hit')).at(-1).includes('q=exax')`), await js(`__asked.length + ' ' + __reads.join()`))
  await js(`document.querySelector('#tn-q').value = ''`)
  await type('#tn-q', 'now'); await press('Enter', '\r')
  check('now: the largest gaps', /Furthest from Coinbase's price/.test(await text()) && /2 of the 9 tokens on Coinbase's list have a price, 5 are minted so far/.test(await text()), await text())
  const gapRows = await js(`[...document.querySelectorAll('.tn-gap')].map((x) => x.innerText.replace(/\\s+/g, ' ') + (x.classList.contains('tn-old') ? ' [old]' : ''))`)
  check('now: each gap says the time of the issuer\'s price, and one against an old price is marked', /TWOc.*Coinbase's price of 14:58:00 UTC$/.test(gapRows[0]) && /EXAc.*Coinbase's price of 14:00:00 UTC, too old to rely on \[old\]/.test(gapRows[1]), gapRows.join(' | '))
  const credit = () => js(`(() => { const p = document.querySelector('#tn-credit'), a = p.querySelector('a'), r = p.getBoundingClientRect(); return { shown: r.height > 0 && getComputedStyle(p).visibility === 'visible', size: parseFloat(getComputedStyle(p).fontSize), text: p.innerText, href: a.href } })()`)
  const under = await credit()
  const credited = (/** @type {{ shown: boolean, size: number, text: string, href: string }} */ c) => c.shown && c.size >= 11 && c.text === 'On-chain data provided by GeckoTerminal' && c.href === 'https://www.geckoterminal.com/'
  check('now: GeckoTerminal is credited under the gaps, visibly, with a link', credited(under), JSON.stringify(under))
  await type('#tn-q', 'impostors'); await press('Enter', '\r')
  check('the credit stays on the look-alike list', credited(await credit()), JSON.stringify(await credit()))
  check('impostors: the list, its names as text', /Newest look-alikes on Base/.test(await text()) && (await text()).includes('<img src=x') && await js('window.__evil === undefined'))
  await type('#tn-q', 'help'); await press('Enter', '\r')
  check('help: what the line takes', /What the line takes/.test(await text()) && /impostors/.test(await text()))
  check('...with the credit', credited(await credit()), JSON.stringify(await credit()))
  await js(`document.querySelector('#tn-q').focus(); __settle()`); await press('ArrowUp'); await press('ArrowUp')
  const older = await js(`document.querySelector('#tn-q').value`)
  await press('ArrowDown')
  check('the arrows bring back what was typed', older === 'impostors' && await js(`document.querySelector('#tn-q').value === 'help'`), older)
  await js(`document.querySelector('#tn-q').value = ''`); await type('#tn-q', 'both'); await press('Enter', '\r'); await type('#tn-q', 'now'); await press('Enter', '\r')
  check('both chains: Robinhood\'s tokens too', /Furthest from Robinhood's price/.test(await text()))
  await load('?q=EXAc')
  check('an old ?q= link searches', await js(`document.querySelectorAll('.tn-hit').length === 3`))

  console.log('the credit on a token, and a list that is refused')
  const uncredited = /** @type {string[]} */ ([])
  const look_ = async (/** @type {string} */ state) => { if (!credited(await credit())) uncredited.push(state) }
  await load(T1); await look_('loading')
  await reply(0, answer()); await look_('a token')
  await js(`document.querySelector('[data-who=agent]').click(); __settle()`); await look_('the agent view')
  await load(T1); await reply(0, { error: 'x', code: 'rate_limited', retry_after_s: 34 }, 429, { 'retry-after': '34' }); await js('__settle()'); await look_('a refused check')
  check('the credit is there while a token loads, on its card, for an agent and when its check is refused', uncredited.length === 0, uncredited.join())
  // api/overview answers 429, as the site does over its limit.
  const refusing = (await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const f = window.fetch; window.fetch = (u) => String(u).startsWith('api/overview') ? Promise.resolve(new Response('{"error":"rate_limited"}', { status: 429 })) : f(u) })()` })).identifier
  const SAID = 'Too many requests in a minute. Wait a minute and try again.'
  await load('')
  t = await text()
  check('a refused list leaves the preview terminal its plain sentence, with the credit', t.trim() === SAID && credited(await credit()), t)
  await send('Page.navigate', { url: 'about:blank' }); await send('Page.navigate', { url: PAGE.replace('terminal-next', '') })
  for (let i = 0; i < 150 && !await js(`document.readyState === 'complete' && !!document.querySelector('#tn-out') && !document.querySelector('.tn-stuck')`); i++) await sleep(100)
  await js(`document.querySelector('#terminal').scrollIntoView(); true`)
  for (let i = 0; i < 100 && /Loading/.test(await text()); i++) await sleep(100)
  t = await text()
  check('a refused list leaves the home terminal its plain sentence, not an empty frame', t.trim() === SAID && credited(await credit()), t)
  const tape = await js(`(() => { const a = document.querySelector('.tape + .tape-src a'), r = a.getBoundingClientRect(); return { priced: !document.querySelector('.tape').classList.contains('tape-none'), shown: r.width > 0 && r.left >= 0 && r.right <= innerWidth, size: parseFloat(getComputedStyle(a).fontSize) } })()`)
  check('on a phone the price tape above it shows its credit whenever it shows a price', tape.priced ? tape.shown && tape.size >= 11 : !tape.shown, JSON.stringify(tape))
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: refusing })

  console.log('all fields, and the link')
  await load(T1); await reply(0, answer())
  check('closed, and the passport not asked for', await js(`!document.querySelector('.tn-all').open && !__reads.some((x) => x.startsWith('api/passport'))`))
  await js(`document.querySelector('.tn-all summary').click(); true`)
  for (let i = 0; i < 50 && !/Token details/.test(await text()); i++) await js('new Promise((r) => requestAnimationFrame(() => __settle().then(r)))')
  t = await text()
  check('opened: the day, the other chain as a separate token, the pools, the badge, the details', /last 24 hours/.test(t) && /two separate tokens/.test(t) && /1 deepest of 7/.test(t) && /Copy HTML/.test(t) && /US0000000001/.test(t) && await js(`!!document.querySelector('.tn-chart path') && __reads.filter((x) => x.startsWith('api/passport')).length === 1`), t)
  await js('__pass(14100)')
  check('it stays open, and is not read again, when the quote runs out', await js(`document.querySelector('.tn-all').open && __reads.filter((x) => x.startsWith('api/passport')).length === 1`))
  await js(`[...document.querySelectorAll('#tn-out button')].find((x) => x.textContent === 'Copy link').click(); __settle()`)
  const copied = await js('window.__copied')
  check('Copy link gives the site\'s own address for this token and chain', copied === `http://127.0.0.1:${port}/stocks/?chain=base&address=${TOKEN}`, copied)
  check('the CSP blocked nothing, and nothing was thrown', broken.length === 0, broken.join('; '))
} catch (e) {
  check('the browser run', false, e instanceof Error ? e.stack : e)
} finally {
  await dropBrowser()
  await app.stop()
  clean()
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
