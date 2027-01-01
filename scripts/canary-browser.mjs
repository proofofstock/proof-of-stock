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
import { chainsFor } from '../evm/core/stocks/chains.mjs'

export const SITE = 'https://proofofstock.com'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// What the console may say without failing a check: only what is known and decided. Cloudflare's Web Analytics beacon is
// injected at the edge and refused by every page's CSP; it is to be turned off in Cloudflare, and scripts/canary.mjs
// fails on its own check while it is there (CDN_INJECTED_CHECK), so it is not counted twice here. Narrow on purpose
// (outside review of #568): the refusal of that one script, as the browser words it or as the page's own CSP event
// does, and nothing else; a line that names any other host, Base's RPC above all, is never noise.
const BEACON = "https://static\\.cloudflareinsights\\.com/beacon\\.min\\.js(?:/[A-Za-z0-9._-]*)?"
export const KNOWN_NOISE = Object.freeze([
  new RegExp(`^Loading the script '${BEACON}' violates the following Content Security Policy directive: "script-src 'self'"\\.(?:(?!https?:)[^\\n])*$`),
  new RegExp(`^CSP refused script-src(?:-elem)? ${BEACON}$`),
  new RegExp(`^net::ERR_BLOCKED_BY_CLIENT ${BEACON}$|^csp GET ${BEACON}$`),
])
// The page a console line came from is kept after ' @ ' (see the driver) and is not part of what is matched.
export const isNoise = (text) => { const t = String(text || '').trim().replace(/ @ \S+$/, ''); return !!t && !/mainnet\.base\.org/i.test(t) && KNOWN_NOISE.some((re) => re.test(t)) }

// The Demo Agent's market search is GeckoTerminal's, from the visitor's browser, and GeckoTerminal limits how often one
// address may ask (owner's alerts, 17.12: the host shares its address with other projects that ask it too). A limited
// answer carries no CORS header, so the browser logs the refusal. That refusal, of that search only, is not an error
// of our site when the agent said so and fell back to the issuer-listed search (the Found card's data-fallback); then
// the agent's own checks decide. Without the fallback it stays an error, and a line naming Base's RPC is never this.
const GECKO_SEARCH = "https://api\\.geckoterminal\\.com/api/v2/search/pools\\?[^\\s'\"@]*"
export const SEARCH_LIMITED = Object.freeze([
  new RegExp(`^Access to fetch at '${GECKO_SEARCH}' from origin '[^']+' has been blocked by CORS policy: [^\\n]*$`),
  new RegExp(`^Failed to load resource: (?:net::ERR_FAILED|the server responded with a status of 429 \\(\\))? @ ${GECKO_SEARCH}$`),
])
export const isSearchLimited = (text) => { const t = String(text || '').trim(); return !!t && !/mainnet\.base\.org/i.test(t) && SEARCH_LIMITED.some((re) => re.test(t)) }
export const FELL_BACK = 'third-party search limited, fell back to the issuer-listed search'

/** One check's result line; a passing one may carry a note, as when the agent passed by its fallback. */
export const lineOf = (name, url, ok, detail, note) => ok ? `  ok   ${name} (${url})${note ? ' · note: ' + note : ''}` : `  FAIL ${name} (${url})${detail ? ': ' + String(detail).replace(/\s+/g, ' ').slice(0, 500) : ''}`
/** The same failure as a GitHub annotation: the run's page shows it, and the line names the check and the URL. */
export const annotationOf = (name, url, detail) => `::error title=canary: ${name}::${url}${detail ? ' ' + String(detail).replace(/\s+/g, ' ').replace(/::/g, ': ').slice(0, 300) : ''}`

// ── the checks: each gets a driver `b` and returns [{ name, url, ok, detail }] ──────────────────────────────────────────
// Read in a page (outside review of #568: it must go red on the /impostors bug, a table cut by a box that clips): the
// page wider than the window; an element past the window's right edge with no scrolling box between it and the page;
// and, in a table (where data is cut, as /impostors was), an element cut by a box around it that clips (overflow hidden or
// clip), or cutting its own text unless it says so with an ellipsis. A box that scrolls holds what is in it whole.
// Decoration is not read: what is aria-hidden, and the landing's background and ticker tape, which clip by design.
export const OVERFLOW = `(() => {
  // The device's width: a phone's browser widens its layout to fit a page that is too wide, so innerWidth can grow with
  // the very overflow measured here.
  const W = Math.min(innerWidth, screen.width || innerWidth), out = []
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

// Every check's name, the ones each group must answer (scripts/stocks/host-canary.mjs counts one that is missing as a
// failure: a group that says nothing has not passed). The console lines come on top of these.
const N = Object.freeze({
  demoOpens: 'the Demo Agent opens',
  demoOriginal: 'the Demo Agent finds NVIDIA\'s original: NVDAc on the issuer\'s list, no "Could not check"',
  demoBuy: 'the Demo Agent reaches the simulated buy: a good quote, then the swap simulated',
  termLink: 'the terminal opens NVDAc from a link as the issuer\'s own',
  termList: 'a typed TSLA lists TSLAc and TSLA and opens neither',
  termTyped: 'the terminal answers a typed TSLAc with TSLAc',
  fits: (p, w) => `${p} fits a ${w} px window: nothing past its right edge`,
  exam: 'the exam chip is on the landing, filled and shown',
  nowBoth: '/now lists both chains',
  nowRanks: (id) => `/now ranks at least one token on ${id}`,
  console: (who) => `${who}: no console error and no CSP refusal`,
})
const FIT_PAGES = Object.freeze([['/', `!!document.getElementById('tn-q')`, 'the terminal\'s field'], ['/impostors', `!!document.querySelector('table.ir-table tbody tr')`, 'the report\'s table with a row'],
  // The wallet scan (owner, 17.12): its page with its address field, at both widths. The canary scans nothing: a scan
  // would ask the host's node for a wallet's balances on every run.
  ['/scan', `!!document.getElementById('sc-wallet')`, 'the scan\'s address field']])
const FIT_WIDTHS = Object.freeze([1280, 390])
// peg: the browser canary opens the live price board of each chain the recorder prices.
const CHAINS = chainsFor('peg')
export const EXPECTED = Object.freeze({
  // The console checks too: a passing group answers every name here and no other (outside review of #577).
  demo: [N.demoOriginal, N.demoBuy, N.console('the Demo Agent')],
  terminal: [N.termLink, N.termList, N.termTyped, N.console('the terminal')],
  overflow: FIT_PAGES.flatMap(([p]) => FIT_WIDTHS.map((w) => N.fits(p, w))),
  exam: [N.exam],
  now: [N.nowBoth, ...CHAINS.map(N.nowRanks)],
})
// What is on screen when a page did not come up, for the failure's detail.
const SCREEN = `(document.title || 'no title') + ' · ' + location.href + ' · ' + (document.body ? document.body.innerText.slice(0, 120) : '')`
// A card of the Demo Agent's conversation, by who speaks and its tone (apps/stocks-web/demo.js card()).
const CARDS = `[...document.querySelectorAll('#dm-log li.dm-card')].map((li) => [((li.querySelector('.dm-who') || {}).textContent || '').trim(), li.className])`

export const CHECKS = Object.freeze({
  // The Demo Agent, as the owner ran it on 16.12: NVIDIA, the original found, the buy simulated, nothing refused.
  async demo (b, site) {
    const url = site + '/demo'
    const ok = await b.open(url, `!!document.querySelector('.dm-chip[data-ticker="NVDA"]') && document.getElementById('dm-noscript').hidden`)
    if (!ok) return [{ name: N.demoOpens, url, ok: false, detail: 'the page did not load its script: ' + await b.js(SCREEN) }]
    await b.js(`document.querySelector('.dm-chip[data-ticker="NVDA"]').click()`)
    await b.js(`document.getElementById('dm-run').click()`)
    await b.until(`[...document.querySelectorAll('#dm-log li')].some((x) => /simulated buy|Dry run|could not be made|Could not check|stops/i.test(x.textContent))`, 60000)
    await b.until(`!document.getElementById('dm-run').disabled`, 60000)
    await b.settle(500)
    const log = await b.js(`document.getElementById('dm-log').innerText`)
    const cards = await b.js(CARDS)
    // When the agent stopped, the reason it was given, as the trader view shows it ("could not be read (the RPC answered
    // HTTP 429)", say): the line an alert needs to tell a node's outage from our own.
    let why = ''
    if (/STOPPED|Could not check/i.test(log) || cards.some(([w]) => w === 'Stopped' || w === 'Unverified')) {
      await b.js(`document.querySelector('.dm-view[data-view="trader"]')?.click()`); await b.settle(300)
      // The guard's reason code too (its "reason" field, whose value may sit on the line after the label: 17.12, a node a
      // block behind showed as sequencer_unknown, and nothing here said so).
      const lines = (await b.js(`document.getElementById('dm-log').innerText`)).split('\n').map((l) => l.trim()).filter(Boolean)
      why = lines.flatMap((l, k) => (/^reason$/i.test(l) && lines[k + 1] ? ['reason ' + lines[k + 1]] : /could not be read|unreadable|HTTP \d{3}|answered|timed? ?out|Reason/i.test(l) ? [l] : [])).slice(0, 3).join(' / ')
    }
    const more = [b.refused() && 'requests refused: ' + b.refused(), why && 'reason: ' + why].filter(Boolean).join(' · ')
    const has = (who, tone) => cards.some(([w, c]) => w === who && (!tone || c.split(/\s+/).includes(tone)))
    // Success only, by the cards the page draws for it (outside review of #568: "The simulated buy could not be made"
    // holds the words too): the Original card found, a Quote card inside the limit, the Swap card simulated, and no
    // card that stops the agent.
    const stopped = has('Stopped') || has('Unverified')
    // The market search out and said so: the original comes from the issuer-listed search, the Original card is a warn
    // that says so, and the rest of the run decides (outside the fallback, the Original card must be ok).
    const fellBack = await b.js(`!!document.querySelector('#dm-log li.dm-card[data-fallback="market_search"]')`)
    return [
      { name: N.demoOriginal, url, note: fellBack ? FELL_BACK : null, ok: (has('Original', 'ok') || (fellBack && has('Original', 'warn'))) && /NVDAc/.test(log) && !/Could not check|could not be made for every token/i.test(log), detail: (more ? more + ' · ' : '') + log.slice(0, 160) },
      { name: N.demoBuy, url, ok: has('Quote', 'ok') && has('Swap', 'sim') && !stopped, detail: (more ? more + ' · ' : '') + 'cards: ' + cards.map(([w, c]) => w + '(' + c.replace(/^dm-card\s*/, '') + ')').join(' ') + ' · ' + log.slice(-120) },
      ...b.console(url, 'the Demo Agent', fellBack ? isSearchLimited : null),
    ]
  },
  // The terminal: a token by link, then one typed, as a visitor would. Read from what is on the screen: the open tab names
  // the token, and the first verdict under it is the good one, which the terminal gives to the issuer's own contract only.
  async terminal (b, site) {
    const url = site + '/?base=NVDAc'
    const answer = (sym) => `(() => { const t = document.querySelector('#tn-hist [aria-pressed=true]'), v = document.querySelector('#tn-out .tn-vd'); return !!t && t.textContent.trim() === ${JSON.stringify(sym)} && !!v && v.classList.contains('tn-b-good') })()`
    const shown = `((document.getElementById('tn-out') || {}).innerText || 'no answer on the screen').slice(0, 200)`
    const ok = await b.open(url, answer('NVDAc'), 30000)
    const out = [{ name: N.termLink, url, ok, detail: ok ? '' : await b.js(shown) }]
    if (ok) {
      await b.js(`(() => { const e = document.getElementById('tn-q'); e.focus(); e.value = '' })()`)
      // TSLA is two issuers' ticker: both are named and the reader chooses; the terminal opens neither by itself.
      await b.type('TSLA'); await b.enter()
      const listed = await b.until(`(() => { const r = [...document.querySelectorAll('#tn-sug [role=option]')].map((x) => x.textContent); return r.some((x) => /TSLAc.*Coinbase/.test(x)) && r.some((x) => /TSLA(?!c).*Dinari/.test(x)) })()`, 30000)
      await b.settle(2000)
      const opened = await b.js(`[...document.querySelectorAll('#tn-hist [data-k]')].some((x) => /^TSLA/.test(x.textContent.trim()))`)
      out.push({ name: N.termList, url, ok: listed && !opened, detail: listed && !opened ? '' : (opened ? 'a token opened by itself: ' : 'no such list: ') + await b.js(shown) })
      await b.js(`(() => { const e = document.getElementById('tn-q'); e.focus(); e.value = '' })()`)
      await b.type('TSLAc'); await b.enter()
      const t = await b.until(answer('TSLAc'), 30000)
      out.push({ name: N.termTyped, url, ok: t, detail: t ? '' : await b.js(shown) })
    }
    return [...out, ...b.console(url, 'the terminal')]
  },
  // Nothing goes past the window, on the landing and on the Impostor Report, at a laptop's width and a phone's. Measured
  // only on the page itself, come up with what it is for (outside review of #568: an error page, a blank one or the
  // page before it fits any window).
  async overflow (b, site) {
    const out = []
    for (const [p, ready, what] of FIT_PAGES) for (const w of FIT_WIDTHS) {
      const url = site + p
      await b.width(w)
      if (!await b.open(url, ready)) { out.push({ name: N.fits(p, w), url, ok: false, detail: `the page did not come up with ${what}: ` + await b.js(SCREEN) }); continue }
      await b.settle(800)
      const m = await b.js(OVERFLOW)
      out.push({ name: N.fits(p, w), url, ok: m.page <= Math.min(m.window, w) + 1 && m.n === 0, detail: `page ${m.page} px in ${Math.min(m.window, w)}; ${m.out.join(', ')}` })
    }
    await b.width(1280)
    return out
  },
  // The exam chip on the landing: there, filled and shown (hidden means the page had no fresh exam result). Since the
  // home cut (owner, 24.12) the "chip" is a line in the hero card's Proof (#hero-ev .ev-exam), which stays closed: the
  // line is read by its hidden attribute and its figure, not by being drawn. A card with no live answer has no Proof
  // line, so a landing without the live $100 answer is red here too, saying so: a red exam check can mean there is no
  // live card, not only no fresh exam. A card that arrives later (motion.js) has its line filled at once (pos:card).
  // ⚠ The chip hides when api/exam is refused: it is a metered call, and the checks before this one (the site's reads,
  // the Demo Agent, the terminal, the overflow pages) spend the runner's free minute, so a run that came here straight
  // after them got HTTP 402 and a hidden chip while the exam was fresh (found 19.12: red on every run since 17.12, green
  // alone from a quiet address). A refusal of that kind is waited out once, a minute, and the page opened again; any
  // other reason for a hidden chip, and a second refusal, stay red, with what was refused in the detail.
  async exam (b, site) {
    const url = site + '/'
    const READY = `!!document.getElementById('tn-q')`
    const SHOWN = `(() => { const e = document.querySelector('#hero-ev .ev-exam'); return !!e && !e.hidden && /\\d/.test(e.textContent) })()`
    const TEXT = `(() => { const e = document.querySelector('#hero-ev .ev-exam'); return e ? (e.hidden ? 'hidden: ' : '') + e.textContent.trim() : (document.querySelector('#hero-ev.ev-none') ? 'no exam line: the hero card has no live answer' : 'no #hero-ev .ev-exam') })()`
    let waited = false
    for (let attempt = 0; ; attempt++) {
      if (!await b.open(url, READY)) return [{ name: N.exam, url, ok: false, detail: 'the landing did not come up: ' + await b.js(SCREEN) }]
      const shown = await b.until(SHOWN, 20000)
      const text = await b.js(TEXT)
      const refused = b.refused()
      if (shown) return [{ name: N.exam, url, ok: true, detail: text + (waited ? ' (shown at the second try: the first was refused with 402, the free minute spent)' : '') }]
      if (attempt === 0 && /(^|\s)402 /.test(refused)) { waited = true; await sleep(Number(process.env.CANARY_EXAM_RETRY_MS) || 65000); continue }
      return [{ name: N.exam, url, ok: false, detail: text + (refused ? ' · requests refused: ' + refused : '') + (waited ? ' · refused again after a minute' : '') }]
    }
  },
  // /now ranks at least one token on every chain it lists.
  async now (b, site) {
    const url = site + '/now'
    const up = await b.open(url, `!!document.querySelector('main')`)
    const chains = up ? await b.js(`[...document.querySelectorAll('section.nw-chain')].map((s) => [s.id, s.querySelectorAll('table.nw-now tbody tr').length])`) : []
    return [
      { name: N.nowBoth, url, ok: up && CHAINS.every((c) => chains.some(([id]) => id === c)), detail: up ? JSON.stringify(chains) : 'the page did not come up: ' + await b.js(SCREEN) },
      ...CHAINS.map((id) => { const c = chains.find(([x]) => x === id); return { name: N.nowRanks(id), url: url + '#' + id, ok: !!c && c[1] > 0, detail: c ? `${c[1]} rows` : 'no section for it' } }),
    ]
  },
})
export const CHECK_NAMES = Object.freeze(Object.keys(CHECKS))

// ── the browser ─────────────────────────────────────────────────────────────────────────────────────────────────────
const CANDIDATES = [process.env.CHROME_BIN, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/opt/google/chrome/chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean)

// waitCapMs / settleCapMs: the most any one wait, and any pause for a page to settle, may take. Unset (the canary, on the
// live site and on the host) every wait is the one written at its check. Set only by scripts/canary-browser.test.mjs,
// whose made-up pages on the loopback come up at once and whose red cases wait for what never comes: there each full
// wait was spent for nothing, under every mutation of every lock on this file. A browser's first page gets at least
// FIRST_OPEN_MIN_MS even under a cap: a cold Chrome on a busy runner is slow to its first load.
export const FIRST_OPEN_MIN_MS = 8000
/** The wait a check asked for, under the cap if one is set (0: none, the wait as written). */
export const capWait = (capMs) => (ms, { first = false } = {}) => capMs > 0 ? Math.min(ms, first ? Math.max(capMs, FIRST_OPEN_MIN_MS) : capMs) : ms
/** The pause for a page to settle, under the cap if one is set (0: none, the pause as written). */
export const settleWait = (capMs) => (ms) => capMs > 0 ? Math.min(ms, capMs) : ms
async function driver ({ block = [], waitCapMs = 0, settleCapMs = 0 } = {}) {
  const cap = capWait(waitCapMs), settleFor = settleWait(settleCapMs)
  let opened = false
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
      else if (msg.method === 'Log.entryAdded' && p.entry.level === 'error') errors.push(p.entry.text + (p.entry.url ? ' @ ' + p.entry.url : ''))
      else if (msg.method === 'Runtime.exceptionThrown') errors.push('uncaught: ' + (p.exceptionDetails.exception?.description || p.exceptionDetails.text))
      else if (msg.method === 'Runtime.consoleAPICalled' && p.type === 'error') errors.push(p.args.map((a) => a.value ?? a.description ?? '').join(' '))
    }
  }
  const drop = async () => { try { ws && ws.close() } catch (_) {} ws = null; await closeBrowser(proc, profile) }
  // A canary that skips says nothing: the launcher is told this is not CI, so a browser that will not start fails.
  const launched = await launchBrowser({ launch: connect, cleanup: drop, env: {}, log: () => {} })
  if (!launched.ok) throw launched.error || new Error('the browser did not start (' + (launched.skipped ? 'the launcher skipped it' : 'no reason') + ')')
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })) })
  const js = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result.value }
  const waitFor = async (expr, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await js(expr)) return true } catch (_) {} await sleep(200) } return false }
  const until = (expr, ms = 15000) => waitFor(expr, cap(ms))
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
    // The waits this driver comes out at, for scripts/canary-browser.test.mjs to read (outside review of #704).
    waits: Object.freeze({ cap, settle: settleFor }),
    settle: (ms) => sleep(settleFor(ms)),
    // The new document, not the old one still on screen (outside review of #568): the load event of the frame this
    // navigation started (its loaderId), then the page's own sign that it is ready.
    async open (url, ready, ms = 20000) {
      ms = cap(ms, { first: !opened }); opened = true
      errors.length = 0; refused.length = 0
      const nav = await send('Page.navigate', { url })
      if (nav.errorText) return false
      const t = Date.now()
      while (Date.now() - t < ms && loaded !== nav.loaderId) await sleep(50)
      if (loaded !== nav.loaderId) return false
      return waitFor(`document.readyState === 'complete' && (${ready})`, Math.max(1000, ms - (Date.now() - t)))
    },
    async width (w) { await send('Emulation.setDeviceMetricsOverride', { width: w, height: w < 600 ? 844 : 900, screenWidth: w, screenHeight: w < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: w < 600 }) },
    async type (text) { for (const ch of text) await send('Input.insertText', { text: ch }) },
    async enter () { await key('keyDown', 'Enter', 'Enter', 13); await key('keyUp', 'Enter', 'Enter', 13) },
    // The console since the page opened: no error, and no CSP refusal, other than KNOWN_NOISE.
    console (url, who, also = null) { const bad = errors.filter((e) => !isNoise(e) && !(also && also(e))); return [{ name: N.console(who), url, ok: bad.length === 0, detail: bad.slice(0, 3).join(' | ') }] },
    // Requests the page made that were refused or failed since it opened, for a failure's detail.
    refused: () => refused.filter((r) => !isNoise(r)).slice(0, 4).join(' | '),
    close: drop,
  }
}

export async function runBrowserCanary ({ names = CHECK_NAMES, site = SITE, block = [], log = console.log, annotate = !!process.env.GITHUB_ACTIONS, inspect = null, waitCapMs = 0, settleCapMs = 0 } = {}) {
  const results = []
  let b = null
  try {
    b = await driver({ block, waitCapMs, settleCapMs })
    if (inspect) inspect(b) // the test's look at the driver, before any check runs
    await b.width(1280)
    for (const n of names) {
      try { results.push(...await CHECKS[n](b, site)) } catch (e) { results.push({ name: `${n}: the check ran to its end`, url: site, ok: false, detail: String(e && e.message || e) }) }
    }
  } catch (e) {
    results.push({ name: 'the browser starts', url: site, ok: false, detail: String(e && e.message || e) })
  } finally { if (b) await b.close() }
  for (const r of results) { log(lineOf(r.name, r.url, r.ok, r.detail, r.note)); if (!r.ok && annotate) log(annotationOf(r.name, r.url, r.detail)) }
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
