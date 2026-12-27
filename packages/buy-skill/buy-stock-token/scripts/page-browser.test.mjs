// packages/buy-skill/buy-stock-token/scripts/page-browser.test.mjs: the signing page, in a real browser, with a fake
// wallet. The page must ask the wallet for Base, sign nothing the check did not build for that account in the last
// minute, approve exactly the amount to the router, buy only once that approve is on chain, and stop on a declined
// request, a changed account or a stale check.
//
// The wallet is a script put into the page before it loads (window.ethereum), recording every request. Nothing leaves
// the machine: the server's network is a fake, and the browser fails every request off the loopback.
//
// With no browser on the machine the suite says SKIP and passes, unless POS_BROWSER_TEST=required. CHROME_BIN names one.
//
// For page-browser-cleanup.test.mjs only, which runs this file to its early exits: POS_BROWSER_TEST_FAIL makes the check
// whose label contains it fail, POS_BROWSER_TEST_WATCHDOG_MS shortens the watchdog, and POS_BROWSER_TEST_BAD_STARTS=n
// makes the first n browser starts fail (a process that exits at once, as a browser that dies on a busy runner does).
// POS_BROWSER_TEST_BAD_PORTS=n makes them write a port that nobody answers on. All four only make a run fail or take the
// retry path.
//
// Run: node packages/buy-skill/buy-stock-token/scripts/page-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createBuyServer } from './buy.mjs'
import { createGrantServer } from './grant.mjs'
import { createDashboard } from './dashboard.mjs'
import { signerFromKey } from './chain.mjs'
import { SEL, SPEND_PERMISSION_MANAGER as MANAGER } from './permission.mjs'
import { world, WALLET } from './fake-world.mjs'
import { KYBER_ROUTER, USDC_BASE } from '../../../proofofstock-guard/examples/agent-buy.mjs'

let passed = 0, failed = 0
const failures = []
// Under a mutation lock (scripts/mutate-lock.mjs), the line the lock must print ends the run once it is printed: a page
// broken on purpose otherwise runs every scene to its time limit, about a minute a mutation, and a lock of nineteen ran
// past a hosted runner's 30 minutes (09.12). Red with that line is the lock's whole verdict; nothing else stops early.
const STOP_AT = process.env.MUTATE_LOCK_EXPECT || null
const FORCE_FAIL = process.env.POS_BROWSER_TEST_FAIL || null
const WATCHDOG_MS = Number(process.env.POS_BROWSER_TEST_WATCHDOG_MS) || 280000
let badStarts = Number(process.env.POS_BROWSER_TEST_BAD_STARTS) || 0
// This many first starts are a stand-in that makes the port file empty, then writes a port nobody answers on.
let badPorts = Number(process.env.POS_BROWSER_TEST_BAD_PORTS) || 0
const BAD_PORT_JS = "const fs = require('fs'), f = process.argv[1]; fs.writeFileSync(f, ''); setTimeout(() => fs.writeFileSync(f, '1\\n/devtools'), 1500); setTimeout(() => {}, 60000)"
let stopNow = null, stopping = false
const check = (label, cond, detail) => {
  if (stopping) return // the run is being closed: what the scenes still say is the noise of a browser going away
  if (FORCE_FAIL && label.includes(FORCE_FAIL)) cond = false
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
  if (STOP_AT && l.includes(STOP_AT) && stopNow) stopNow()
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

// ── the fake wallet: every request recorded in window.__w.calls; the test sets window.__w's knobs ─────────────────────
const WALLET_JS = `(() => {
  if (location.hash.includes('nowallet')) return
  // connected: whether the wallet has given this page an account already (eth_accounts says it without a window).
  const fresh = () => ({ chain: '0x1', accounts: [${JSON.stringify(WALLET)}], connected: location.hash.includes('connected'), allowance: 0n, calls: [], decline: {}, sendError: {}, noSwitch: false, receipt: '0x1', listeners: {}, n: 0 })
  const err = (code, message) => Object.assign(new Error(message), { code })
  const make = (w) => {
  const fire = (ev, v) => (w.listeners[ev] || []).forEach((f) => f(v))
  return {
    on (ev, f) { (w.listeners[ev] ||= []).push(f) },
    async request ({ method, params }) {
      w.calls.push({ method, params: JSON.parse(JSON.stringify(params || null)) })
      if (method === 'eth_requestAccounts') { w.connected = true; return w.accounts.slice() }
      if (method === 'eth_accounts') return w.connected ? w.accounts.slice() : []
      if (method === 'eth_chainId') return w.chain
      if (method === 'wallet_switchEthereumChain') { if (w.noSwitch) throw err(4001, 'declined'); w.chain = params[0].chainId; fire('chainChanged', w.chain); return null }
      if (method === 'eth_call') return '0x' + w.allowance.toString(16).padStart(64, '0')
      if (method === 'eth_sendTransaction') {
        const tx = params[0]
        const kind = tx.to.toLowerCase() === ${JSON.stringify(USDC_BASE)} ? 'approve' : 'swap'
        if (w.decline[kind]) throw err(4001, 'User rejected the request.')
        if (w.sendError[kind]) throw err(-32603, 'Internal JSON-RPC error.')
        if (kind === 'approve') w.allowance = BigInt('0x' + tx.data.slice(74))
        w.n++
        return '0x' + String(w.n).padStart(64, '0')
      }
      if (method === 'eth_getTransactionReceipt') return { status: w.receipt }
      if (method === 'eth_signTypedData_v4') { if (w.decline.sign) throw err(4001, 'User rejected the request.'); return '0x' + '5a'.repeat(65) }
      throw err(4200, 'unsupported ' + method)
    },
  }
  }
  const w = window.__w = fresh()
  window.ethereum = make(w)
  if (location.hash.includes('two')) {
    // Two wallets that announce themselves (EIP-6963): Alpha (window.__w) and Beta (window.__w2), and window.ethereum is
    // Beta's, as when the last extension installed takes it. Beta's icon is a web address, never to be loaded.
    const A = window.ethereum, w2 = window.__w2 = fresh(), B = make(w2)
    window.ethereum = B
    const announce = () => {
      window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info: { uuid: '1', name: 'Alpha <b>x</b>', icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>', rdns: 'a.example' }, provider: A }) }))
      window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info: { uuid: '2', name: 'Beta', icon: 'https://evil.example/beta.png', rdns: 'b.example' }, provider: B }) }))
    }
    window.addEventListener('eip6963:requestProvider', announce)
  }
  if (location.hash.includes('net')) {
    // The loopback as it may be: a report that never arrives (drop), or an answer that takes its time (hold).
    const f = window.fetch
    const n = window.__net = { drop: {}, hold: null }
    window.fetch = async (u, i) => {
      let kind = ''
      try { kind = JSON.parse((i && i.body) || '{}').kind || '' } catch (_) {}
      if (n.drop[kind]) throw new TypeError('Failed to fetch')
      if (String(u).endsWith('/swap_start') && n.hold) await n.hold
      return f(u, i)
    }
  }
  if (location.hash.includes('tamper')) {
    // An answer changed on the way: a swap to another router, or a larger amount made consistent everywhere it shows.
    const f = window.fetch
    const more = location.hash.includes('amount')
    window.fetch = async (u, i) => {
      const r = await f(u, i)
      if (String(u).endsWith('/ask') && location.hash.includes('grant')) {
        const j = await r.json()
        if (j.typed) j.typed.message.spender = '0x' + '66'.repeat(20)
        if (j.approve) j.approve.data = j.approve.data.slice(0, 74) + (5000000000).toString(16).padStart(64, '0')
        return new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (!String(u).endsWith('/prepare')) return r
      const j = await r.json()
      if (j.tx && !more) j.tx.to = '0x' + '66'.repeat(20)
      if (j.tx && more) { j.amount = '40000000'; j.summary.usd = 40; j.approve.data = j.approve.data.slice(0, 74) + (40000000).toString(16).padStart(64, '0') }
      return new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } })
    }
  }
})()`

// ── the browser, driven over the DevTools protocol ────────────────────────────────────────────────────────────────
// One start: a fresh profile and process. connect() starts it again when it does not come up (see there).
let profile, proc, browserExited
const temps = new Set()
const startBrowser = () => {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-buy-chrome-'))
  temps.add(profile)
  proc = badPorts-- > 0 ? spawn(process.execPath, ['-e', BAD_PORT_JS, path.join(profile, 'DevToolsActivePort')], { stdio: 'ignore' }) : spawn(badStarts-- > 0 ? process.execPath : BROWSER, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--disable-features=AutofillAiWalletPrivatePasses,AutofillAmbientAutofill', 'about:blank'], { stdio: 'ignore' })
  const p = proc
  browserExited = new Promise((resolve) => { p.once('exit', resolve); p.once('error', (e) => { p.failedToSpawn = e; resolve() }) })
}
startBrowser()
let ws = null, nextId = 1

// ── every way out closes the browser first and then removes what the run made under the temp folder ─────────────────
// A profile removed while the browser still writes to it is not removed: the rm fails, and every run that ended so left
// one behind. Mutation locks start this file many times, and on the CI host (10.12) the leftovers filled the /tmp that
// other runners share. So: ask the browser to close (Browser.close, which ends its child processes too; a kill() ends
// only the main one, and on Windows the others hold the profile a while longer), wait for its exit (5 s, then kill,
// 5 s, then SIGKILL), and only then remove, again and again for up to 10 s while a file is still held.
const running = () => proc.exitCode === null && proc.signalCode === null && !proc.failedToSpawn
const within = (p, ms) => new Promise((resolve) => { const t = setTimeout(() => resolve(false), ms); p.then(() => { clearTimeout(t); resolve(true) }) })
const removeTemps = () => { for (const d of temps) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 }) } catch (_) {} } }
let closing = null
const closeBrowser = () => closing ||= (async () => {
  if (running()) {
    try { ws && ws.readyState === 1 && ws.send(JSON.stringify({ id: nextId++, method: 'Browser.close' })) } catch (_) {}
    if (!(await within(browserExited, 5000))) {
      try { proc.kill() } catch (_) {}
      if (!(await within(browserExited, 5000))) { try { proc.kill('SIGKILL') } catch (_) {} await within(browserExited, 2000) }
    }
  }
  try { ws && ws.close() } catch (_) {}
  for (let t = Date.now(); ; await sleep(200)) {
    removeTemps()
    if ([...temps].every((d) => !fs.existsSync(d)) || Date.now() - t > 10000) break
  }
})()
// The last resort, for a way out that skipped the above: synchronous, so best-effort only.
process.on('exit', () => { if (running()) { try { proc.kill('SIGKILL') } catch (_) {} } removeTemps() })
// A lock's own time limit ends the run with SIGTERM; Ctrl-C with SIGINT. Neither runs 'exit' handlers by itself. The run
// says it was stopped and exits 124, as timeout(1) does, so a stopped run is never read as a red one.
for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { if (!stopping) console.log(`\n  stopped by ${sig}, no verdict`); stopping = true; closeBrowser().finally(() => process.exit(124)) })
const pending = new Map(), handlers = []
// On a busy CI runner (many lock runs side by side) a browser can take longer than 10 s to write DevToolsActivePort, or
// die before it does, and the suite then failed on a missing file with no word of why. It now waits up to 30 s while
// the browser runs, and starts a fresh one up to twice more. A browser that never comes up still fails the suite, with
// the reason: a run that never reached the page is never a pass.
const START_ATTEMPTS = 3, START_WAIT_MS = 30000
/** The port the browser wrote, or 0. The file exists before the number is in it: an empty file is not a port yet. */
const devPort = () => { try { return Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]) || 0 } catch (_) { return 0 } }
/** One attempt at a connection to the page: a socket, or the reason there is none (a browser can also die right after). */
async function attach (port) {
  try {
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
    const socket = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('its socket did not open')) })
    return { socket, why: '' }
  } catch (e) { return { socket: null, why: `it wrote its port and did not answer (${e?.cause?.code || e?.message || e})` } }
}
async function connect () {
  for (let attempt = 1; ; attempt++) {
    for (const t = Date.now(); !devPort() && running() && Date.now() - t < START_WAIT_MS;) await sleep(100)
    const port = devPort()
    const got = port ? await attach(port) : { socket: null, why: running() ? `no DevToolsActivePort within ${START_WAIT_MS / 1000} s` : `it exited first (${proc.exitCode ?? proc.signalCode ?? 'did not run'})` }
    if (got.socket) { ws = got.socket; break }
    if (attempt >= START_ATTEMPTS) throw new Error(`the browser did not start in ${attempt} attempts: ${got.why}`)
    console.log(`  retry: the browser did not start (${got.why}), starting a fresh one`)
    try { proc.kill('SIGKILL') } catch (_) {}
    await within(browserExited, 5000)
    startBrowser()
  }
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data)
    if (msg.id && pending.has(msg.id)) { const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id); msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result) }
    else if (msg.method) for (const h of handlers) h(msg)
  }
}
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })) })
const js = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value }
const until = async (expr, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(100) } return false }
const text = (id) => js(`document.getElementById(${JSON.stringify(id)}).textContent`)
const disabled = (id) => js(`document.getElementById(${JSON.stringify(id)}).disabled`)
const hidden = (id) => js(`document.getElementById(${JSON.stringify(id)}).hidden`)
const click = (id) => js(`document.getElementById(${JSON.stringify(id)}).click()`)
const calls = (m) => js(`window.__w.calls.filter((c) => c.method === ${JSON.stringify(m)})`)

/** A server for one scenario, and the page loaded from it. */
async function scene ({ w = {}, now = Date.now, hash = '', server = {} } = {}) {
  const events = []
  const s = createBuyServer({ request: 'buy $20 of NVDA on Base', fetchImpl: world(w).fetchImpl, endpoint: 'https://pos.example', out: (e) => events.push(e), now, ...server })
  const { url } = await s.start(0)
  await send('Page.navigate', { url: url + hash })
  await until(`document.readyState === 'complete' && /Buy \\$20\\.00 of NVDA/.test(document.getElementById('title').textContent)`)
  return { s, events }
}
const ready = () => until(`!document.getElementById('step-sign').hidden || /Stopped|Nothing to sign/.test(document.getElementById('check-state').textContent) || !document.getElementById('error').hidden`)

// A browser that stops answering fails the suite, never hangs it (280 s: the scenes of a swap not seen in time wait on
// purpose, the wallet picker's scenes come on top, and a page broken by a lock's mutation runs every scene to its
// time limit).
stopNow = () => {
  if (stopping) return
  console.log(`\n${passed} passed, ${failed} failed (stopped at the line the mutation lock expects)`)
  stopping = true
  closeBrowser().finally(() => process.exit(1))
}
const watchdog = setTimeout(() => { console.log(`  FAIL the browser stopped answering within ${WATCHDOG_MS / 1000} s`); stopping = true; closeBrowser().finally(() => process.exit(1)) }, WATCHDOG_MS)
const outside = new Set()
try {
  await connect()
  await send('Page.enable'); await send('Runtime.enable')
  await send('Page.addScriptToEvaluateOnNewDocument', { source: WALLET_JS })
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  handlers.push((msg) => {
    if (msg.method !== 'Fetch.requestPaused') return
    const u = new URL(msg.params.request.url)
    if (u.hostname === '127.0.0.1') send('Fetch.continueRequest', { requestId: msg.params.requestId }).catch(() => {})
    else { outside.add(u.hostname); send('Fetch.failRequest', { requestId: msg.params.requestId, errorReason: 'InternetDisconnected' }).catch(() => {}) }
  })

  console.log('a wallet on another network, a buy from start to end')
  {
    const { s, events } = await scene()
    check('the page loads with the request and a Connect button', !(await disabled('connect')))
    await click('connect')
    await ready()
    const sw = await calls('wallet_switchEthereumChain')
    check('the wallet is asked to switch to Base', sw.length === 1 && sw[0].params[0].chainId === '0x2105')
    check('the check is shown: the contract, the minimum, a dry run that would succeed', !(await hidden('summary')) && /^0x/.test(await text('s-address')) && /NVDAc/.test(await text('s-min')) && (await text('s-dry')) === 'would succeed')
    check('nothing is approved yet: Approve is on, Buy is off', !(await disabled('approve')) && (await disabled('buy')))
    check('nothing was sent to sign before a click', (await calls('eth_sendTransaction')).length === 0)
    await click('approve')
    await until(`!document.getElementById('buy').disabled`)
    const [ap] = await calls('eth_sendTransaction')
    check('the approve: to USDC, exactly $20, to the router, value 0, from the wallet', ap && ap.params[0].to.toLowerCase() === USDC_BASE && ap.params[0].data === '0x095ea7b3' + KYBER_ROUTER.slice(2).padStart(64, '0') + (20e6).toString(16).padStart(64, '0') && ap.params[0].value === '0x0' && ap.params[0].from.toLowerCase() === WALLET, JSON.stringify(ap))
    for (let i = 0; i < 50 && !events.some((e) => e.event === 'approve_sent'); i++) await sleep(100)
    check('...and the agent is told', events.some((e) => e.event === 'approve_sent'))
    const built = s.prepared()
    await click('buy')
    await until(`/Bought/.test(document.getElementById('sign-state').textContent)`)
    const sent = await calls('eth_sendTransaction')
    check('the swap: to the router, the built data, value 0, from the wallet', sent.length === 2 && sent[1].params[0].to.toLowerCase() === KYBER_ROUTER && sent[1].params[0].data === built.tx.data && sent[1].params[0].value === '0x0' && sent[1].params[0].from.toLowerCase() === WALLET)
    check('...both requests name Base, so a wallet moved off it refuses them', sent.every((c) => c.params[0].chainId === '0x2105'))
    check('...the page says bought with a Basescan link, and the agent is told', /Bought/.test(await text('sign-state')) && (await js(`document.querySelector('#sign-state a').href`)).startsWith('https://basescan.org/tx/0x') && events.some((e) => e.event === 'swap_sent'))
    for (let i = 0; i < 50 && !events.some((e) => e.event === 'swap_confirmed'); i++) await sleep(100)
    check('...sent, then confirmed: two lines, so the agent never takes a send for a purchase', events.some((e) => e.event === 'swap_confirmed') && events.findIndex((e) => e.event === 'swap_sent') < events.findIndex((e) => e.event === 'swap_confirmed'))
    await s.stop()
  }

  console.log('a swap not seen on chain in time (outside review, 06.12)')
  {
    const { s, events } = await scene({ server: { receiptWaitMs: 1500, watchMs: 30000 } })
    await js(`window.__w.chain = '0x2105'; window.__w.allowance = 20000000n; window.__w.receipt = null`)
    await click('connect'); await ready()
    await click('buy')
    await until(`/not seen on chain yet/.test(document.getElementById('error').textContent)`)
    check('not seen in time: the page says it may still be included and not to buy again; the agent is told unknown, not failed', /do not buy again/.test(await text('error')) && events.some((e) => e.event === 'swap_unknown') && !events.some((e) => e.event === 'failed'), JSON.stringify(events.map((e) => e.event)))
    await click('connect'); await sleep(1000)
    check('...a new check while it is open makes no second swap to sign', (await calls('eth_sendTransaction')).length === 1 && events.filter((e) => e.event === 'prepared').length === 1)
    await js(`window.__w.receipt = '0x1'`)
    await until(`/Bought/.test(document.getElementById('sign-state').textContent)`, 20000)
    for (let i = 0; i < 50 && !events.some((e) => e.event === 'swap_confirmed'); i++) await sleep(100)
    check('...and when it is included after all, the page says bought and the agent is told confirmed', /Bought/.test(await text('sign-state')) && events.some((e) => e.event === 'swap_confirmed'), (await text('sign-state')) + ' | ' + (await text('error')) + ' | ' + JSON.stringify(events.map((e) => e.event)))
    await s.stop()
  }
  {
    // The page loaded again while the swap is open: its watch is gone, and the server is what refuses a second buy.
    const { s, events } = await scene({ server: { receiptWaitMs: 1500, watchMs: 30000 } })
    await js(`window.__w.chain = '0x2105'; window.__w.allowance = 20000000n; window.__w.receipt = null`)
    await click('connect'); await ready()
    await click('buy')
    await until(`/not seen on chain yet/.test(document.getElementById('error').textContent)`)
    await send('Page.reload')
    await until(`document.readyState === 'complete' && !document.getElementById('connect').disabled`)
    await js(`window.__w.chain = '0x2105'; window.__w.allowance = 20000000n`)
    await click('connect')
    await until(`/outcome is not known/.test(document.getElementById('error').textContent)`)
    check('...a page loaded again cannot check or sign a second buy: the server refuses while the swap is open', /outcome is not known/.test(await text('error')) && events.filter((e) => e.event === 'prepared').length === 1 && (await hidden('step-sign')))
    await s.stop()
  }

  {
    // The watch ends with the swap still not seen: the agent is told again, and the page leaves it to Basescan.
    const { s, events } = await scene({ server: { receiptWaitMs: 1000, watchMs: 2500 } })
    await js(`window.__w.chain = '0x2105'; window.__w.allowance = 20000000n; window.__w.receipt = null`)
    await click('connect'); await ready()
    await click('buy')
    await until(`/still not seen on chain/.test(document.getElementById('sign-state').textContent)`, 20000)
    for (let i = 0; i < 50 && events.filter((e) => e.event === 'swap_unknown').length < 2; i++) await sleep(100)
    const unknown = events.filter((e) => e.event === 'swap_unknown')
    check('the watch over and the swap still not seen: the agent is told again, and the page says to check Basescan first', unknown.length === 2 && /watch ended/.test(unknown[1].why || '') && /Basescan before any other buy/.test(await text('sign-state')), JSON.stringify(unknown))
    await s.stop()
  }
  {
    // The wallet errs after it was asked for the swap: it may have been sent. Not "nothing happened".
    const { s, events } = await scene()
    await js(`window.__w.chain = '0x2105'; window.__w.allowance = 20000000n; window.__w.sendError.swap = true`)
    await click('connect'); await ready()
    await click('buy')
    await until(`/may have been sent/.test(document.getElementById('error').textContent)`)
    check('a wallet error after the swap was asked: unknown, not failed; Buy stays off; the agent is told', events.some((e) => e.event === 'swap_unknown' && /erred/.test(e.why || '')) && !events.some((e) => e.event === 'failed') && (await disabled('buy')), JSON.stringify(events.map((e) => e.event)))
    await click('connect'); await sleep(1500)
    check('...and no new check is made while that swap is open', events.filter((e) => e.event === 'prepared').length === 1 && /outcome is not known/.test(await text('error')))
    await s.stop()
  }

  console.log('USDC already approved')
  {
    const { s } = await scene()
    await js(`window.__w.chain = '0x2105'; window.__w.allowance = 20000000n`)
    await click('connect'); await ready()
    check('Buy is on at once, Approve is off, and no switch was asked', !(await disabled('buy')) && (await disabled('approve')) && (await calls('wallet_switchEthereumChain')).length === 0)
    await s.stop()
  }
  {
    // Another tab started a swap after this one was checked: this page still holds its check, and Buy is on.
    const { s, events } = await scene()
    await js(`window.__w.chain = '0x2105'; window.__w.allowance = 20000000n`)
    await click('connect'); await ready()
    const other = await js(`fetch(location.pathname + 'swap_start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from: ${JSON.stringify(WALLET)} }) }).then((r) => r.status)`)
    await click('buy')
    await until(`!document.getElementById('error').hidden`)
    check('another tab started a swap: this page asks the server first, sends nothing, and says the outcome is not known', other === 200 && (await calls('eth_sendTransaction')).length === 0 && /outcome is not known/.test(await text('error')) && !events.some((e) => e.event === 'swap_sent'), String(other))
    await s.stop()
  }

  console.log('the loopback loses or holds a report')
  {
    // Every report of the send is lost: the server still has the ask, and the outcome, which names it, closes it.
    const { s, events } = await scene({ hash: '#net' })
    await js(`window.__w.chain = '0x2105'; window.__w.allowance = 20000000n; window.__net.drop.swap_sent = true`)
    await click('connect'); await ready()
    await click('buy')
    await until(`/Bought/.test(document.getElementById('sign-state').textContent)`, 30000)
    await click('connect')
    for (let i = 0; i < 100 && events.filter((e) => e.event === 'prepared').length < 2; i++) await sleep(100)
    check('a lost send report: the outcome names the ask and closes it, and a new check is made', !events.some((e) => e.event === 'swap_sent') && events.some((e) => e.event === 'swap_confirmed') && events.filter((e) => e.event === 'prepared').length === 2, JSON.stringify(events.map((e) => e.event)))
    await s.stop()
  }
  {
    // The account changes while the server is asked: nothing goes to the wallet, and the ask is withdrawn.
    const { s, events } = await scene({ hash: '#net' })
    await js(`window.__w.chain = '0x2105'; window.__w.allowance = 20000000n; window.__net.hold = new Promise((r) => { window.__release = r }); true`)
    await click('connect'); await ready()
    await click('buy')
    await sleep(500)
    await js(`window.__w.accounts = ['0x${'dd'.repeat(20)}']; (window.__w.listeners.accountsChanged || []).forEach((f) => f(window.__w.accounts)); window.__release()`)
    for (let i = 0; i < 50 && !events.some((e) => e.event === 'rejected'); i++) await sleep(100)
    const open = await js(`fetch(location.pathname + 'request', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then((r) => r.json()).then((j) => j.swap_open)`)
    check('the account changed while the server was asked: nothing sent, the ask withdrawn, never "may have been sent"', (await calls('eth_sendTransaction')).length === 0 && events.some((e) => e.event === 'rejected' && /dropped/.test(e.why || '')) && !events.some((e) => e.event === 'swap_unknown') && open === null, JSON.stringify(events) + ' ' + open)
    await s.stop()
  }

  console.log('declined in the wallet')
  {
    const { s, events } = await scene()
    await js(`window.__w.chain = '0x2105'; window.__w.allowance = 20000000n; window.__w.decline.swap = true`)
    await click('connect'); await ready()
    await click('buy')
    await until(`/declined/.test(document.getElementById('sign-state').textContent)`)
    // The page tells the agent without waiting for the answer: give the report its moment (it flaked in full runs).
    for (let i = 0; i < 30 && !events.some((e) => e.event === 'rejected'); i++) await sleep(100)
    check('a declined swap: the page says nothing was bought, the agent is told, no swap_sent', /Nothing was bought/.test(await text('sign-state')) && events.some((e) => e.event === 'rejected') && !events.some((e) => e.event === 'swap_sent'))
    await js(`window.__w.decline.swap = false`)
    await click('buy')
    await until(`/Bought/.test(document.getElementById('sign-state').textContent)`, 20000)
    check('...and Buy again after a decline is asked of the wallet: the decline closed its own ask', /Bought/.test(await text('sign-state')))
    await s.stop()
  }
  {
    const { s } = await scene()
    await js(`window.__w.noSwitch = true`)
    await click('connect')
    await until(`!document.getElementById('error').hidden`)
    check('a declined switch to Base: an error, and no check is asked', /another network/.test(await text('error')) && s.prepared() === null && (await hidden('step-check')))
    await s.stop()
  }

  console.log('nothing to sign')
  {
    const { s } = await scene({ w: { dry: 'would_revert' } })
    await js(`window.__w.chain = '0x2105'`)
    await click('connect'); await ready()
    check('a dry run that reverts: stopped, its reason shown, no sign section', /^Stopped:/.test(await text('check-state')) && /revert/.test(await text('check-state')) && (await hidden('step-sign')))
    await s.stop()
  }
  {
    const { s } = await scene({ hash: '#tamper' })
    await js(`window.__w.chain = '0x2105'`)
    await click('connect'); await ready()
    check('a prepared swap to another router (changed on the way): the page refuses it', /not what this page expects/.test(await text('check-state')) && (await hidden('step-sign')))
    await s.stop()
  }
  {
    const { s } = await scene({ hash: '#tamper-amount' })
    await js(`window.__w.chain = '0x2105'`)
    await click('connect'); await ready()
    check('a larger amount (changed on the way, consistent everywhere): the page holds it to the request and refuses it', /not what this page expects/.test(await text('check-state')) && (await hidden('step-sign')))
    await s.stop()
  }
  {
    const { s } = await scene({ hash: '#nowallet' })
    check('no wallet in the browser: it says so, and Connect stays off', /No wallet found/.test(await text('wallet-state')) && (await disabled('connect')))
    await s.stop()
  }

  console.log('several wallets in the browser')
  {
    const { s } = await scene({ hash: '#two' })
    const names = await js(`[...document.querySelectorAll('#wallets button')].map((b) => b.textContent)`)
    check('both wallets are offered by name, and Connect waits for a pick', JSON.stringify(names) === JSON.stringify(['Alpha <b>x</b>', 'Beta']) && (await hidden('connect')) && !(await hidden('wallets')), JSON.stringify(names))
    check('...a name is text, never markup', await js(`document.querySelector('#wallets b') === null`))
    check('...an icon is shown only from a data: image, never fetched from the web', await js(`(() => { const b = document.querySelectorAll('#wallets button'); const a = b[0].querySelector('img'); return Boolean(a && a.src.startsWith('data:image/')) && b[1].querySelector('img') === null })()`))
    await js(`window.__w.chain = '0x2105'; window.__w2.chain = '0x2105'; window.__w2.accounts = ['0x${'ee'.repeat(20)}']`)
    await js(`document.querySelectorAll('#wallets button')[0].click()`); await ready()
    check('the picked wallet is the one asked: Alpha connects and the check is for its account, Beta (window.ethereum) is never asked', (await calls('eth_requestAccounts')).length === 1 && (await js('window.__w2.calls.length')) === 0 && s.prepared() && s.prepared().from.toLowerCase() === WALLET && !(await hidden('step-sign')))
    await js(`document.querySelectorAll('#wallets button')[1].click()`)
    await until(`window.__w2.calls.some((c) => c.method === 'eth_requestAccounts')`)
    await ready()
    check('picking the other wallet throws the check away and checks again for its account', s.prepared().from.toLowerCase() === '0x' + 'ee'.repeat(20) && /0xe{40}/i.test(await text('wallet-state')))
    await js(`window.__w.accounts = ['0x${'dd'.repeat(20)}']; (window.__w.listeners.accountsChanged || []).forEach((f) => f(window.__w.accounts))`)
    check('...and the wallet no longer picked changing its account changes nothing', (await hidden('error')) && !(await hidden('step-sign')))
    await s.stop()
  }

  console.log('things that change between the check and the click')
  {
    const { s } = await scene()
    await js(`window.__w.chain = '0x2105'; window.__w.allowance = 20000000n`)
    await click('connect'); await ready()
    await js(`window.__w.accounts = ['0x${'dd'.repeat(20)}']; (window.__w.listeners.accountsChanged || []).forEach((f) => f(window.__w.accounts))`)
    check('another account: Buy goes off and the page says why', (await disabled('buy')) && /account changed/.test(await text('error')))
    await click('buy'); await sleep(200)
    check('...and nothing is sent', (await calls('eth_sendTransaction')).length === 0)
    await s.stop()
  }
  {
    const { s, events } = await scene({ now: () => Date.now() - 120000 })
    await js(`window.__w.chain = '0x2105'; window.__w.allowance = 20000000n`)
    await click('connect'); await ready()
    await click('buy')
    await until(`(window.__w.calls.filter((c) => c.method === 'eth_sendTransaction').length > 0) || ${'false'}`, 1500)
    check('a check older than a minute: no swap is sent, and the page checks again', (await calls('eth_sendTransaction')).length === 0 && events.filter((e) => e.event === 'prepared').length === 2)
    await s.stop()
  }

  console.log('the grant page')
  const AGENT = '0x' + 'a9'.repeat(20)
  const grantDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-grant-page-'))
  temps.add(grantDir)
  let gn = 0
  /** A grant server on a fake Base that accepts the signature (or, for an allowance, has it once `state.allowance` is set). */
  async function grantScene ({ total = null, hash = '' } = {}) {
    const events = [], state = { allowance: 0n }, outFile = path.join(grantDir, `g${++gn}.json`)
    const W = (v) => '0x' + BigInt(v).toString(16).padStart(64, '0')
    const call = async (method, params) => {
      if (method === 'eth_getCode') return '0x6000'
      const { to, data } = params[0]
      if (to === MANAGER) return W(1)
      if (data.startsWith(SEL.isOwnerAddress)) return W(1)
      if (to === USDC_BASE) return W(state.allowance)
      throw new Error('unexpected')
    }
    const s = createGrantServer({ spender: AGENT, ...(total ? { total } : { usdPerDay: 20, days: 10 }), outFile, call, out: (e) => events.push(e) })
    const { url } = await s.start(0)
    await send('Page.navigate', { url: url + hash })
    await until(`document.readyState === 'complete' && /Let your agent spend/.test(document.getElementById('title').textContent)`)
    return { s, events, state, outFile }
  }
  const grantReady = () => until(`!document.getElementById('step-limit').hidden || !document.getElementById('error').hidden`)
  {
    const { s, events, outFile } = await grantScene()
    check('the grant page names the limit and the most it can ever take before anything is connected', /\$20\.00 a day for 10 days, at most \$200\.00 in all/.test(await text('title')) && !(await disabled('connect')))
    await click('connect'); await grantReady()
    check('the wallet is asked for Base, and the page shows the limit: per day, the agent, the end date', (await calls('wallet_switchEthereumChain')).length === 1 && /\$20\.00 USDC a day/.test(await text('l-amount')) && (await text('l-agent')) === AGENT && /20\d\d/.test(await text('l-until')))
    check('nothing is signed before a click', (await calls('eth_signTypedData_v4')).length === 0)
    await click('sign')
    await until(`/Granted/.test(document.getElementById('sign-state').textContent) || !document.getElementById('error').hidden`)
    const [sg] = await calls('eth_signTypedData_v4')
    const td = sg && JSON.parse(sg.params[1])
    check('the wallet signs the permission for this wallet: this agent, USDC, $20 a day, the manager on Base', sg && sg.params[0].toLowerCase() === WALLET && td.message.spender === AGENT && td.message.token === USDC_BASE && td.message.allowance === '20000000' && td.domain.verifyingContract === MANAGER && td.domain.chainId === 8453)
    check('...the page says granted, the file is written, the agent is told', /Granted/.test(await text('sign-state')) && fs.existsSync(outFile) && events.some((e) => e.event === 'granted'))
    check('...and no transaction was sent: signing a permission moves nothing', (await calls('eth_sendTransaction')).length === 0)
    await s.stop()
  }
  {
    const { s, outFile } = await grantScene({ hash: '#tamper-grant' })
    await js(`window.__w.chain = '0x2105'`)
    await click('connect'); await grantReady()
    check('a permission to another spender (changed on the way): the page refuses it, nothing is signed', /not the one this page shows/.test(await text('error')) && (await hidden('step-limit')) && (await calls('eth_signTypedData_v4')).length === 0 && !fs.existsSync(outFile))
    await s.stop()
  }
  {
    const { s, events, outFile } = await grantScene()
    await js(`window.__w.chain = '0x2105'; window.__w.decline.sign = true`)
    await click('connect'); await grantReady()
    await click('sign')
    await until(`/Declined/.test(document.getElementById('sign-state').textContent)`)
    for (let i = 0; i < 30 && !events.some((e) => e.event === 'rejected'); i++) await sleep(100)
    check('declined in the wallet: nothing granted, the agent is told, no file', /Nothing was granted/.test(await text('sign-state')) && events.some((e) => e.event === 'rejected') && !fs.existsSync(outFile))
    await s.stop()
  }
  {
    const { s } = await grantScene()
    await js(`window.__w.chain = '0x2105'`)
    await click('connect'); await grantReady()
    await js(`window.__w.accounts = ['0x${'dd'.repeat(20)}']; (window.__w.listeners.accountsChanged || []).forEach((f) => f(window.__w.accounts))`)
    check('another account after the limit was shown: Sign goes off at once and the page says why', (await disabled('sign')) && /account changed/.test(await text('error')))
    await click('sign'); await sleep(200)
    check('...and nothing is signed', (await calls('eth_signTypedData_v4')).length === 0)
    await s.stop()
  }
  {
    const { s, state, outFile } = await grantScene({ total: 50 })
    await js(`window.__w.chain = '0x2105'`)
    await click('connect'); await grantReady()
    check('an allowance: the page says $50 in total', /\$50\.00 USDC in total/.test(await text('l-amount')))
    state.allowance = 50000000n
    await click('sign')
    await until(`/Granted/.test(document.getElementById('sign-state').textContent) || !document.getElementById('error').hidden`)
    const [tx] = await calls('eth_sendTransaction')
    check('...the wallet sends one approve: USDC, to the agent, exactly $50, on Base', tx && tx.params[0].to.toLowerCase() === USDC_BASE && tx.params[0].data === SEL.approve + AGENT.slice(2).padStart(64, '0') + (50e6).toString(16).padStart(64, '0') && tx.params[0].chainId === '0x2105', JSON.stringify(tx))
    check('...and once it is on Base the grant is written', /Granted/.test(await text('sign-state')) && fs.existsSync(outFile))
    await s.stop()
  }
  {
    const { s } = await grantScene({ total: 50, hash: '#tamper-grant' })
    await js(`window.__w.chain = '0x2105'`)
    await click('connect'); await grantReady()
    check('an allowance larger than shown (changed on the way): refused, nothing sent', /not the one this page shows/.test(await text('error')) && (await calls('eth_sendTransaction')).length === 0)
    await s.stop()
  }
  {
    const { s, outFile } = await grantScene({ hash: '#two' })
    await js(`window.__w.chain = '0x2105'`)
    check('the grant page offers both wallets too', (await js(`document.querySelectorAll('#wallets button').length`)) === 2 && (await hidden('connect')))
    await js(`document.querySelectorAll('#wallets button')[0].click()`); await grantReady()
    await click('sign')
    await until(`/Granted/.test(document.getElementById('sign-state').textContent) || !document.getElementById('error').hidden`)
    check('...and the picked one signs the limit, window.ethereum (the other) is never asked', (await calls('eth_signTypedData_v4')).length === 1 && (await js('window.__w2.calls.length')) === 0 && fs.existsSync(outFile))
    await s.stop()
  }

  console.log('the dashboard')
  const dashSigner = signerFromKey(new Uint8Array(32).fill(0x11)), DAGENT = dashSigner.address.toLowerCase()
  /** A dashboard on a fake Base: the allowance is `chain.allowance`; the agent's buy is a fake that records its request. */
  async function dashScene ({ hash = '' } = {}) {
    const dir = fs.mkdtempSync(path.join(grantDir, 'd-')), chain = { allowance: 0n, receipt: '0x1' }, buys = []
    const W = (v) => '0x' + BigInt(v).toString(16).padStart(64, '0')
    const call = async (method, params) => {
      if (method === 'eth_getBalance') return '0x' + (10n ** 15n).toString(16)
      if (method === 'eth_getTransactionReceipt') return chain.receipt ? { status: chain.receipt, from: chain.txFrom || WALLET, to: USDC_BASE } : null
      const { to, data } = params[0]
      if (to === USDC_BASE && data.startsWith(SEL.allowance)) return W(chain.allowance)
      if (to === USDC_BASE && data.startsWith(SEL.balanceOf)) return W(12000000n)
      throw new Error('unexpected')
    }
    const spend = async ({ request, grant, out, checkOnly }) => {
      buys.push({ request, account: grant.account, checkOnly: Boolean(checkOnly) })
      out({ event: 'limit', left_usd: 5, cap_usd: 5 })
      out({ event: 'prepared', outcome: 'built', symbol: 'NVDAc', dry_run: 'would_succeed' })
      if (checkOnly) return { code: 0, outcome: 'checked' }
      out({ event: 'bought', symbol: 'NVDAc', usd: 5, min_tokens: 0.03, to: grant.account, hash: '0x' + 'ab'.repeat(32) })
      return { code: 0, outcome: 'bought' }
    }
    const d = createDashboard({ signer: dashSigner, dir, call, spend, stateDir: path.join(dir, 'state') })
    const { url } = await d.start(0)
    await send('Page.navigate', { url: url + hash })
    await until(`document.readyState === 'complete' && document.getElementById('a-address').textContent.startsWith('0x') && /USDC/.test(document.getElementById('a-balance').textContent)`)
    return { d, dir, chain, buys }
  }
  const setValue = (id, v) => js(`(() => { const e = document.getElementById(${JSON.stringify(id)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('change')) })()`)
  {
    const { d, dir, chain, buys } = await dashScene()
    check('the dashboard shows the agent and its balance, and no limit yet', (await text('a-address')) === DAGENT && /12\.00 USDC/.test(await text('a-balance')) && !(await hidden('limits-empty')) && (await disabled('g-give')))
    await js(`window.__w.chain = '0x2105'`)
    await click('connect')
    await until(`!document.getElementById('g-give').disabled && /USDC/.test(document.getElementById('w-balance').textContent)`)
    check('connected: the wallet\'s address and its balance on Base', (await text('w-address')) === WALLET && /USDC/.test(await text('w-balance')), JSON.stringify([await text('w-address'), await text('w-balance'), await text('wallet-state')]))
    check('...and the button says Connected, and rests', (await text('connect')) === 'Connected' && (await disabled('connect')))
    await setValue('g-kind', 'allowance'); await setValue('g-usd', '5')
    chain.allowance = 5000000n; chain.receipt = null
    await click('g-give')
    await until(`/Waiting for Base/.test(document.getElementById('g-state').textContent)`)
    check('while the approve is on its way: no other wallet, account or reconnect can be started', (await disabled('connect')) && (await disabled('switch-account')) && (await disabled('b-self')))
    chain.receipt = '0x1'
    await until(`/Granted/.test(document.getElementById('g-state').textContent) || !document.getElementById('error').hidden`, 8000)
    const [ap] = await calls('eth_sendTransaction')
    check('a new limit: the wallet sends one approve, USDC to the agent, exactly $5, on Base', ap && ap.params[0].to.toLowerCase() === USDC_BASE && ap.params[0].data === SEL.approve + DAGENT.slice(2).padStart(64, '0') + (5e6).toString(16).padStart(64, '0') && ap.params[0].chainId === '0x2105', JSON.stringify(ap))
    await until(`document.querySelectorAll('#limits-body tr').length === 1`)
    check('...and the limit is listed: $5 in total, $5 left, active, with a grant file', /\$5\.00 in total/.test(await js(`document.querySelector('#limits-body tr').textContent`)) && /active/.test(await js(`document.querySelector('#limits-body tr').textContent`)) && fs.readdirSync(dir).filter((n) => n.endsWith('.json')).length === 1)
    await setValue('b-usd', '5'); await setValue('b-ticker', 'nvda')
    await until(`!document.getElementById('b-agent').disabled`)
    await click('b-agent')
    await until(`/Bought/.test(document.getElementById('b-log').textContent) || !document.getElementById('error').hidden`, 15000)
    check('the agent buys within it: the request is the form\'s, for the grant\'s wallet, and the steps are shown', buys.length === 1 && buys[0].request === 'buy $5 of NVDA on Base' && buys[0].account === WALLET && /Bought NVDAc/.test(await text('b-log')) && (await js(`document.querySelector('#b-log a').href`)).startsWith('https://basescan.org/tx/0x'))
    check('...and the wallet was asked for nothing for the buy', (await calls('eth_sendTransaction')).length === 1)
    buys.length = 0
    await click('b-add')
    await js(`(() => { const r = document.querySelectorAll('#b-rows .b-row')[1]; r.querySelector('.b-usd').value = '1.10'; r.querySelector('.b-ticker').value = 'aapl' })()`)
    check('a second stock makes a basket: the page says how it goes, and "I sign it myself" steps aside', /none is bought unless all pass/.test(await text('b-note')) && (await disabled('b-self')))
    await click('b-check')
    await until(`/Check only: it passed/.test(document.getElementById('b-log').textContent) || !document.getElementById('error').hidden`, 15000)
    check('"Check only" on a basket (cents as typed): each stock checked for the agent, none bought', buys.length === 2 && buys.every((b) => b.checkOnly) && buys.map((b) => b.request).join('|') === 'buy $5 of NVDA on Base|buy $1.10 of AAPL on Base' && /AAPL: Checked/.test(await text('b-log')), JSON.stringify([buys, await text('b-log'), await text('error')]))
    buys.length = 0
    await click('b-agent')
    await until(`/Bought the whole basket/.test(document.getElementById('b-log').textContent) || !document.getElementById('error').hidden`, 15000)
    check('the agent buys the basket: both checked first, then both bought', buys.map((b) => b.checkOnly).join() === 'true,true,false,false' && /Bought the whole basket: NVDA, AAPL/.test(await text('b-log')), JSON.stringify(buys))
    await js(`document.querySelector('#b-rows .b-del').click()`)
    check('...and taking the stock out makes it one stock again', (await js(`document.querySelectorAll('#b-rows .b-row').length`)) === 1 && !(await disabled('b-self')))
    await until(`/\\$5\\.00 USDC/.test(document.getElementById('w-allowance').textContent) && !document.getElementById('w-revoke').hidden`)
    check('the wallet card says what the wallet lets the agent take on Base, with a Revoke', true)
    await js(`document.querySelector('#limits-body button').click()`)
    await until(`/Mined|Revoked|not seen|Declined|error/.test(document.getElementById('limits-state').textContent)`, 8000)
    const sent = await calls('eth_sendTransaction')
    check('revoke: the wallet sends an approve of 0 to the agent, built by the page', sent.length === 2 && sent[1].params[0].to.toLowerCase() === USDC_BASE && sent[1].params[0].data === SEL.approve + DAGENT.slice(2).padStart(64, '0') + '0'.repeat(64), JSON.stringify(sent[1]))
    check('...mined, but Base still shows the allowance: the page says so, never "Revoked"', /still shows \$5\.00/.test(await text('limits-state')), await text('limits-state'))
    chain.allowance = 0n
    await js(`document.getElementById('w-revoke').hidden || document.getElementById('w-revoke').click()`)
    await until(`/Revoked:/.test(document.getElementById('limits-state').textContent)`, 8000)
    check('...once Base shows nothing left: "Revoked", and the Revoke goes away', /Revoked:/.test(await text('limits-state')) && await until(`document.getElementById('w-revoke').hidden`, 4000))
    await js(`window.__w.accounts = ['0x${'cc'.repeat(20)}']`)
    check('another account chosen in the wallet, with no event sent: the page follows it by itself', await until(`document.getElementById('w-address').textContent === '0x${'cc'.repeat(20)}' && /Switched/.test(document.getElementById('wallet-note').textContent)`, 6000), await text('w-address'))
    await js(`window.__w.chain = '0x1'`)
    check('...and says when the wallet left Base', await until(`/another network/.test(document.getElementById('w-network').textContent)`, 6000))
    await js(`window.__w.connected = false`)
    check('...and when the wallet disconnected the page: not connected any more', await until(`/no longer connected/.test(document.getElementById('wallet-note').textContent) && document.getElementById('g-give').disabled`, 6000))
    check('...the button offers to connect again', (await text('connect')) === 'Connect wallet' && !(await disabled('connect')))
    await d.stop()
  }
  {
    const { d } = await dashScene({ hash: '#connected' })
    check('a wallet that gave this page an account before: connected at load, with no window asked', await until(`document.getElementById('w-address').textContent === ${JSON.stringify(WALLET)}`, 5000) && (await calls('eth_requestAccounts')).length === 0)
    await d.stop()
  }
  {
    const { d } = await dashScene({ hash: '#two' })
    await js(`window.__w.chain = '0x2105'; window.__w2.chain = '0x2105'`)
    check('two wallets, neither connected: nothing is picked or asked at load', (await text('w-address')) === '' && (await calls('eth_requestAccounts')).length === 0)
    await js(`document.querySelectorAll('#wallets button')[0].click()`)
    await until(`document.getElementById('w-address').textContent === ${JSON.stringify(WALLET)}`)
    await js(`window.__w2.connected = true; window.__w2.accounts = ['0x${'dd'.repeat(20)}']; window.__w.connected = false`)
    check('the picked wallet disconnects while the other is connected: the page moves to the other', await until(`document.getElementById('w-address').textContent === '0x${'dd'.repeat(20)}' && /Beta/.test(document.getElementById('wallet-state').textContent)`, 6000), await text('wallet-state'))
    check('...without asking it for a window', await js(`window.__w2.calls.filter((c) => c.method === 'eth_requestAccounts').length === 0`))
    await d.stop()
  }
  {
    const { d, chain } = await dashScene()
    chain.allowance = 7000000n
    await js(`window.__w.chain = '0x2105'`)
    await click('connect')
    check('an approve to the agent with no limit listed (no grant file): shown, and it can be revoked', await until(`/\\$7\\.00 USDC/.test(document.getElementById('w-allowance').textContent) && !document.getElementById('w-revoke').hidden`, 5000) && !(await hidden('limits-empty')))
    chain.txFrom = '0x' + '12'.repeat(20) // not the fake wallet's address
    await click('w-revoke')
    await until(`/another transaction/.test(document.getElementById('limits-state').textContent)`, 8000)
    check('a hash the wallet gives that is another account\'s transaction: never "Revoked"', /another transaction/.test(await text('limits-state')) && !/Revoked:/.test(await text('limits-state')), JSON.stringify([await text('limits-state'), await text('error'), await text('w-allowance')]))
    chain.txFrom = null
    await js(`window.__w.calls.length = 0`)
    chain.allowance = 0n
    await until(`!document.getElementById('w-revoke').disabled`)
    await click('w-revoke')
    await until(`/Revoked:/.test(document.getElementById('limits-state').textContent) || !document.getElementById('error').hidden`, 8000)
    const sent = await calls('eth_sendTransaction')
    check('...an approve of 0 to the agent, from the connected account', sent.length === 1 && sent[0].params[0].from.toLowerCase() === WALLET && sent[0].params[0].data === SEL.approve + DAGENT.slice(2).padStart(64, '0') + '0'.repeat(64), JSON.stringify(sent))
    await d.stop()
  }
  {
    const { d, dir } = await dashScene({ hash: '#tamper-grant' })
    await js(`window.__w.chain = '0x2105'`)
    await click('connect'); await until(`!document.getElementById('g-give').disabled`)
    await setValue('g-usd', '5')
    await click('g-give')
    await until(`!document.getElementById('error').hidden`)
    check('a limit larger than the form (changed on the way): refused, nothing sent, no file', /not the one in the form/.test(await text('error')) && (await calls('eth_sendTransaction')).length === 0 && fs.readdirSync(dir).length === 0)
    await d.stop()
  }
  try { fs.rmSync(grantDir, { recursive: true, force: true }) } catch (_) {}

  check('...and nothing reached a host off the loopback (each was failed in the browser)', outside.size === 0, [...outside].join(', '))
} catch (e) {
  check('the browser run completed', false, String(e && e.stack || e).slice(0, 400))
} finally {
  clearTimeout(watchdog)
  await closeBrowser()
  if (stopping) process.exit(1)
  const left = [...temps].filter((d) => fs.existsSync(d))
  check('...and the run leaves no browser profile or temp folder behind', left.length === 0, left.join(', '))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
