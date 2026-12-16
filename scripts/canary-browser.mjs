#!/usr/bin/env node
// scripts/canary-browser.mjs: the outside canary, with a browser (owner, 16.12: "put up watchmen, so that from now on I
// know when something does not work").
//
// scripts/canary.mjs reads the site the way a program does. A page can answer 200 with every right word in it and still
// not work in a browser: on 16.12 the Demo Agent could not check one token for a week, because the page's CSP refused the
// Base node the guard reads, and only the browser's console said so. This runs headless Chrome against the live site and
// does what a visitor does: picks NVIDIA on /demo, opens a passport in the terminal, looks at the pages at two widths.
//
// Each check is its own name, run alone (`node scripts/canary-browser.mjs demo`) so the workflow can give it its own step,
// and stp-health can name the step that failed (scripts/stocks/health-check.mjs canaryFailedSteps). A failed check
// prints one line that names it and the URL, and on GitHub an error annotation with the same words.
//
// A few requests per check, the same any visitor's page makes; no secrets, no wallet, nothing signed. A browser that will
// not start is a failure here, not a skip: a canary that skips says nothing.
//
// Run: node scripts/canary-browser.mjs [demo|terminal|overflow|exam|now ...]   (all, in that order, when none is named)
//      CANARY_BLOCK=mainnet.base.org node scripts/canary-browser.mjs demo   (that host refused: the check must go red)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { launchBrowser, CHROME_FLAGS } from '../apps/demo-browser-launch.mjs'
import { chromeEnv, closeBrowser } from '../apps/browser-teardown.mjs'

export const SITE = 'https://proofofstock.com'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// What the console may say without failing a check: only what is known and decided. Cloudflare's Web Analytics beacon is
// injected at the edge and refused by every page's CSP; it is to be turned off in Cloudflare, and scripts/canary.mjs
// fails on its own check while it is there (CDN_INJECTED_CHECK), so it is not counted twice here.
export const KNOWN_NOISE = Object.freeze([/static\.cloudflareinsights\.com/, /cloudflareinsights\.com\/beacon/])
export const isNoise = (text) => KNOWN_NOISE.some((re) => re.test(String(text || '')))

/** One check's result line. */
export const lineOf = (name, url, ok, detail) => ok ? `  ok   ${name} (${url})` : `  FAIL ${name} (${url})${detail ? ': ' + String(detail).replace(/\s+/g, ' ').slice(0, 500) : ''}`
/** The same failure as a GitHub annotation: the run's page shows it, and the line names the check and the URL. */
export const annotationOf = (name, url, detail) => `::error title=canary: ${name}::${url}${detail ? ' ' + String(detail).replace(/\s+/g, ' ').replace(/::/g, ': ').slice(0, 300) : ''}`

// ── the checks: each gets a driver `b` and returns [{ name, url, ok, detail }] ──────────────────────────────────────────
// Read in a page (outside review of #568: it must go red on the /impostors bug, a table cut by a box that clips): the
// page wider than the window; an element past the window's right edge with no scrolling box between it and the page;
// and, in a table (where data is cut, as /impostors was), an element cut by a box around it that clips (overflow hidden or
// clip), or cutting its own text unless it says so with an ellipsis. A box that scrolls holds what is in it whole.
// Decoration is not read: what is aria-hidden, and the landing's background and ticker tape, which clip by design.
export const OVERFLOW = `(() => {
  const W = innerWidth, out = []
  const name = (e) => e.id ? '#' + e.id : e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className ? '.' + e.className.split(' ')[0] : '')
  const shown = (e, r) => r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'
  for (const e of document.body.querySelectorAll('*')) {
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e)
    if (!shown(e, r) || cs.position === 'fixed' || e.closest('[aria-hidden="true"]')) continue
    const data = !!e.closest('table')
    let held = false, cut = null
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
      const ox = getComputedStyle(p).overflowX
      if (ox === 'auto' || ox === 'scroll') { held = true; break }
      // Outside a table a box that clips holds what is in it on purpose (the tape, a background): not past the window.
      if (!data && (ox === 'hidden' || ox === 'clip')) { held = true; break }
      if (data && (ox === 'hidden' || ox === 'clip')) { const q = p.getBoundingClientRect(); if (q.width > 1 && q.height > 1 && (r.right > q.right + 1 || r.left < q.left - 1)) { cut = name(p); break } }
    }
    if (cut) out.push(name(e) + ' cut by ' + cut)
    else if (!held && r.right > W + 1) out.push(name(e) + ' to ' + Math.round(r.right))
    else if (data && (cs.overflowX === 'hidden' || cs.overflowX === 'clip') && cs.textOverflow !== 'ellipsis' && e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 1 && !e.children.length) out.push(name(e) + ' cuts its own text')
  }
  return { page: document.documentElement.scrollWidth, window: W, out: [...new Set(out)].slice(0, 5), n: out.length }
})()`

export const CHECKS = Object.freeze({
  // The Demo Agent, as the owner ran it on 16.12: NVIDIA, the original found, the buy simulated, nothing refused.
  async demo (b, site) {
    const url = site + '/demo'
    const ok = await b.open(url, `!!document.querySelector('.dm-chip[data-ticker="NVDA"]') && document.getElementById('dm-noscript').hidden`)
    if (!ok) return [{ name: 'the Demo Agent opens', url, ok: false, detail: 'the page did not load its script' }]
    await b.js(`document.querySelector('.dm-chip[data-ticker="NVDA"]').click()`)
    await b.js(`document.getElementById('dm-run').click()`)
    await b.until(`[...document.querySelectorAll('#dm-log li')].some((x) => /simulated buy|Dry run|could not be made|Could not check|stops/i.test(x.textContent))`, 60000)
    await b.until(`!document.getElementById('dm-run').disabled`, 60000)
    await sleep(500)
    const log = await b.js(`document.getElementById('dm-log').innerText`)
    // When the agent stopped, the reason it was given, as the trader view shows it ("could not be read (the RPC answered
    // HTTP 429)", say): the line an alert needs to tell a node's outage from our own.
    let why = ''
    if (/STOPPED|Could not check/i.test(log)) {
      await b.js(`document.querySelector('.dm-view[data-view="trader"]').click()`); await sleep(300)
      why = (await b.js(`document.getElementById('dm-log').innerText`)).split('\n').filter((l) => /could not be read|unreadable|HTTP \d{3}|answered|timed? ?out|Reason/i.test(l)).slice(0, 3).join(' / ')
    }
    const more = [b.refused() && 'requests refused: ' + b.refused(), why && 'reason: ' + why].filter(Boolean).join(' · ')
    return [
      { name: 'the Demo Agent finds NVIDIA\'s original: NVDAc on the issuer\'s list, no "Could not check"', url, ok: /NVDAc/.test(log) && /Original/.test(log) && !/Could not check|could not be made for every token/i.test(log), detail: (more ? more + ' · ' : '') + log.slice(0, 160) },
      { name: 'the Demo Agent reaches the simulated buy', url, ok: /simulated buy|simulate_buy/i.test(log), detail: (more ? more + ' · ' : '') + log.slice(-160) },
      ...b.console(url, 'the Demo Agent'),
    ]
  },
  // The terminal: a passport by link, then one typed, as a visitor would.
  async terminal (b, site) {
    const url = site + '/?base=NVDAc'
    const ok = await b.open(url, `/Issuer-listed/.test(document.body.innerText) && /NVDAc/.test(document.body.innerText)`, 30000)
    const out = [{ name: 'the terminal opens NVDAc\'s passport from a link, Issuer-listed', url, ok, detail: ok ? '' : (await b.js(`document.body.innerText`)).slice(0, 200) }]
    if (ok) {
      await b.js(`(() => { const e = document.getElementById('cmd'); e.focus(); e.value = '' })()`)
      await b.type('TSLA'); await b.enter()
      const t = await b.until(`/TSLAc/.test(document.body.innerText) && /Issuer-listed/.test(document.body.innerText)`, 30000)
      out.push({ name: 'the terminal answers a typed TSLA with TSLAc\'s passport', url, ok: t, detail: t ? '' : 'no TSLAc passport within 30 s' })
    }
    return [...out, ...b.console(url, 'the terminal')]
  },
  // Nothing goes past the window, on the landing and on the Impostor Report, at a laptop's width and a phone's.
  async overflow (b, site) {
    const out = []
    for (const p of ['/', '/impostors']) for (const w of [1280, 390]) {
      const url = site + p
      await b.width(w)
      await b.open(url, `document.readyState === 'complete'`)
      await sleep(800)
      const m = await b.js(OVERFLOW)
      out.push({ name: `${p} fits a ${w} px window: nothing past its right edge`, url, ok: m.page <= m.window + 1 && m.n === 0, detail: `page ${m.page} px in ${m.window}; ${m.out.join(', ')}` })
    }
    await b.width(1280)
    return out
  },
  // The exam chip on the landing: there, filled and shown (hidden means the page had no fresh exam result).
  async exam (b, site) {
    const url = site + '/'
    await b.open(url, `document.readyState === 'complete'`)
    const shown = await b.until(`(() => { const e = document.getElementById('exam-chip'); return !!e && !e.hidden && e.offsetParent !== null && /\\d/.test(e.textContent) })()`, 20000)
    const text = await b.js(`(() => { const e = document.getElementById('exam-chip'); return e ? (e.hidden ? 'hidden: ' : '') + e.textContent.trim() : 'no #exam-chip' })()`)
    return [{ name: 'the exam chip is on the landing, filled and shown', url, ok: shown, detail: text }]
  },
  // /now ranks at least one token on every chain it lists.
  async now (b, site) {
    const url = site + '/now'
    await b.open(url, `document.readyState === 'complete'`)
    const chains = await b.js(`[...document.querySelectorAll('section.nw-chain')].map((s) => [s.id, s.querySelectorAll('table.nw-now tbody tr').length])`)
    return [
      { name: '/now lists both chains', url, ok: ['base', 'robinhood'].every((c) => chains.some(([id]) => id === c)), detail: JSON.stringify(chains) },
      ...['base', 'robinhood'].map((id) => { const c = chains.find(([x]) => x === id); return { name: `/now ranks at least one token on ${id}`, url: url + '#' + id, ok: !!c && c[1] > 0, detail: c ? `${c[1]} rows` : 'no section for it' } }),
    ]
  },
})
export const CHECK_NAMES = Object.freeze(Object.keys(CHECKS))

// ── the browser ─────────────────────────────────────────────────────────────────────────────────────────────────────
const CANDIDATES = [process.env.CHROME_BIN, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/opt/google/chrome/chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean)

async function driver ({ block = [] } = {}) {
  const bin = CANDIDATES.find((p) => { try { return fs.statSync(p).isFile() } catch (_) { return false } })
  if (!bin) throw new Error('no Chrome found (set CHROME_BIN)')
  let profile = null, proc = null, ws = null, nextId = 1
  const pending = new Map(), errors = [], requests = new Map(), refused = []
  let current = null, loaded = null // the main frame's loaderId now, and the one whose load event fired
  const connect = async () => {
    profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-canary-chrome-'))
    proc = spawn(bin, [...CHROME_FLAGS, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', env: chromeEnv(profile) })
    let exited = null
    proc.on('exit', (c) => { exited = c }); proc.on('error', (e) => { exited = String(e) })
    const file = path.join(profile, 'DevToolsActivePort')
    for (let i = 0; i < 150 && !fs.existsSync(file) && exited === null; i++) await sleep(100)
    if (!fs.existsSync(file)) throw new Error('chrome wrote no DevToolsActivePort' + (exited !== null ? ` (exited: ${exited})` : ''))
    const port = Number(fs.readFileSync(file, 'utf8').split('\n')[0])
    const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page')
    ws = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data)
      if (msg.id && pending.has(msg.id)) { const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id); msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result); return }
      const p = msg.params || {}
      if (msg.method === 'Page.frameNavigated' && !p.frame.parentId) current = p.frame.loaderId
      else if (msg.method === 'Page.loadEventFired') loaded = current
      else if (msg.method === 'Network.requestWillBeSent') requests.set(p.requestId, p.request.method + ' ' + p.request.url.slice(0, 120))
      else if (msg.method === 'Network.responseReceived' && p.response.status >= 400) refused.push(p.response.status + ' ' + (requests.get(p.requestId) || p.response.url))
      else if (msg.method === 'Network.loadingFailed' && !p.canceled) refused.push((p.blockedReason || p.errorText) + ' ' + (requests.get(p.requestId) || ''))
      else if (msg.method === 'Log.entryAdded' && p.entry.level === 'error') errors.push(p.entry.text + (p.entry.url ? ' ' + p.entry.url : ''))
      else if (msg.method === 'Runtime.exceptionThrown') errors.push('uncaught: ' + (p.exceptionDetails.exception?.description || p.exceptionDetails.text))
      else if (msg.method === 'Runtime.consoleAPICalled' && p.type === 'error') errors.push(p.args.map((a) => a.value ?? a.description ?? '').join(' '))
    }
  }
  const drop = async () => { try { ws && ws.close() } catch (_) {} ws = null; await closeBrowser(proc, profile) }
  // A canary that skips says nothing: the launcher is told this is not CI, so a browser that will not start fails.
  const launched = await launchBrowser({ launch: connect, cleanup: drop, env: {}, log: () => {} })
  if (!launched.ok) throw launched.error
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })) })
  const js = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result.value }
  const until = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await js(expr)) return true } catch (_) {} await sleep(200) } return false }
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable')
  await send('Network.enable')
  // CANARY_BLOCK=mainnet.base.org: the browser refuses that host, to see a check go red the way it would in an outage.
  if (block.length) await send('Network.setBlockedURLs', { urls: block.map((h) => `*${h}*`) })
  ; await send('Network.setUserAgentOverride', { userAgent: (await send('Browser.getVersion')).userAgent.replace('HeadlessChrome', 'Chrome') + ' proofofstock-canary' })
  // Every CSP refusal, from the page's own event too (the browser's log also has it, but not in every version).
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "document.addEventListener('securitypolicyviolation', (e) => console.error('CSP refused ' + e.violatedDirective + ' ' + e.blockedURI))" })
  const key = (type, k, code, vk) => send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, ...(type === 'keyDown' && k === 'Enter' ? { text: '\r' } : {}) })
  return {
    js, until,
    // The new document, not the old one still on screen (outside review of #568): the load event of the frame this
    // navigation started (its loaderId), then the page's own sign that it is ready.
    async open (url, ready, ms = 20000) {
      errors.length = 0; refused.length = 0
      const nav = await send('Page.navigate', { url })
      if (nav.errorText) return false
      const t = Date.now()
      while (Date.now() - t < ms && loaded !== nav.loaderId) await sleep(50)
      if (loaded !== nav.loaderId) return false
      return until(`document.readyState === 'complete' && (${ready})`, Math.max(1000, ms - (Date.now() - t)))
    },
    async width (w) { await send('Emulation.setDeviceMetricsOverride', { width: w, height: w < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: w < 600 }) },
    async type (text) { for (const ch of text) await send('Input.insertText', { text: ch }) },
    async enter () { await key('keyDown', 'Enter', 'Enter', 13); await key('keyUp', 'Enter', 'Enter', 13) },
    // The console since the page opened: no error, and no CSP refusal, other than KNOWN_NOISE.
    console (url, who) { const bad = errors.filter((e) => !isNoise(e)); return [{ name: `${who}: no console error and no CSP refusal`, url, ok: bad.length === 0, detail: bad.slice(0, 3).join(' | ') }] },
    // Requests the page made that were refused or failed since it opened, for a failure's detail.
    refused: () => refused.filter((r) => !isNoise(r)).slice(0, 4).join(' | '),
    close: drop,
  }
}

export async function runBrowserCanary ({ names = CHECK_NAMES, site = SITE, block = [], log = console.log, annotate = !!process.env.GITHUB_ACTIONS } = {}) {
  const results = []
  let b = null
  try {
    b = await driver({ block })
    await b.width(1280)
    for (const n of names) {
      try { results.push(...await CHECKS[n](b, site)) } catch (e) { results.push({ name: `${n}: the check ran to its end`, url: site, ok: false, detail: String(e && e.message || e) }) }
    }
  } catch (e) {
    results.push({ name: 'the browser starts', url: site, ok: false, detail: String(e && e.message || e) })
  } finally { if (b) await b.close() }
  for (const r of results) { log(lineOf(r.name, r.url, r.ok, r.detail)); if (!r.ok && annotate) log(annotationOf(r.name, r.url, r.detail)) }
  return results
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const names = process.argv.slice(2)
  const unknown = names.filter((n) => !CHECK_NAMES.includes(n))
  if (unknown.length) { console.error(`unknown check: ${unknown.join(', ')} (known: ${CHECK_NAMES.join(', ')})`); process.exit(2) }
  const t = Date.now()
  const results = await runBrowserCanary({ names: names.length ? names : CHECK_NAMES, site: process.env.CANARY_SITE || SITE, block: (process.env.CANARY_BLOCK || '').split(',').filter(Boolean) })
  const bad = results.filter((r) => !r.ok)
  console.log(`\n${results.length - bad.length} passed, ${bad.length} failed, ${((Date.now() - t) / 1000).toFixed(0)} s`)
  process.exit(bad.length ? 1 : 0)
}
