// scripts/canary-browser.test.mjs: the browser canary's own parts (owner, 16.12: "put up watchmen"), and one run of it
// against this app on the loopback with no data, where /now ranks nothing and the check must say so.
// Nothing here reaches the live site. With no browser the run part says SKIP, unless POS_BROWSER_TEST=required.
// Run: node scripts/canary-browser.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import http from 'node:http'
import { CHECK_NAMES, EXPECTED, KNOWN_NOISE, isNoise, isSearchLimited, lineOf, annotationOf, runBrowserCanary, capWait, settleWait, FIRST_OPEN_MIN_MS } from './canary-browser.mjs'
import { createStocksWeb } from '../apps/stocks-web.mjs'
import { stopAtExpect } from './lib/stop-at-expect.mjs'

let passed = 0, failed = 0
const failures = []
// Under a mutation lock the required line ends the run (scripts/lib/stop-at-expect.mjs): each lock on this suite runs it
// once per mutation, and the browser part is minutes long.
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l); stopAtExpect(l) } }

console.log('the checks and their lines')
check('five checks, the ones the owner asked for, in order', CHECK_NAMES.join() === 'demo,terminal,overflow,exam,now', CHECK_NAMES.join())
check('a failure line names the check and the URL, and says why', lineOf('/now ranks at least one token on base', 'https://proofofstock.com/now#base', false, '0 rows') === '  FAIL /now ranks at least one token on base (https://proofofstock.com/now#base): 0 rows')
const ann = annotationOf('x', 'https://proofofstock.com/demo', 'a::b\nc')
check('...and its GitHub annotation too, on one line, with no second command smuggled in by the detail', ann.startsWith('::error title=canary: x::https://proofofstock.com/demo ') && ann.split('::').length === 3 && !ann.includes('\n'), ann)
const BEACON_LINE = "Loading the script 'https://static.cloudflareinsights.com/beacon.min.js/vce7018' violates the following Content Security Policy directive: \"script-src 'self'\". Note that 'script-src-elem' was not explicitly set, so 'script-src' is used as a fallback. The action has been blocked."
check('only the refusal of Cloudflare\'s beacon is known noise (decided 16.12; scripts/canary.mjs fails on it on its own), as the browser logs it and as the page\'s CSP event says it', isNoise(BEACON_LINE) && isNoise(BEACON_LINE + ' @ https://proofofstock.com/demo') && isNoise('CSP refused script-src-elem https://static.cloudflareinsights.com/beacon.min.js/vce7018') && KNOWN_NOISE.length === 3)
check('...never a refusal of Base\'s RPC, even one that names the beacon too', !isNoise("Connecting to 'https://mainnet.base.org/' violates the following Content Security Policy directive: \"connect-src 'self'\". (cloudflareinsights.com/beacon)") && !isNoise('CSP refused connect-src https://mainnet.base.org/') && !isNoise(BEACON_LINE.replace('The action', 'https://mainnet.base.org/ The action')))
check('...nor a script from any other host, nor the beacon\'s host doing anything but load that script', !isNoise("Loading the script 'https://cdn.example.net/tag.js' violates the following Content Security Policy directive: \"script-src 'self'\".") && !isNoise("Connecting to 'https://static.cloudflareinsights.com/cdn-cgi/rum' violates the following Content Security Policy directive: \"connect-src 'self'\".") && !isNoise("Connecting to 'https://api.coinbase.com/v1/tokenized-stocks' violates") && !isNoise(''))
const LIMITED = "Access to fetch at 'https://api.geckoterminal.com/api/v2/search/pools?query=NVDA&network=base&include=base_token,quote_token' from origin 'https://proofofstock.com' has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource."
check('the market search\'s limited answer, as the browser logs it, is told apart (forgiven only after a fallback, see the demo below), never as known noise', isSearchLimited(LIMITED) && isSearchLimited('Failed to load resource: net::ERR_FAILED @ https://api.geckoterminal.com/api/v2/search/pools?query=NVDA&network=base') && !isNoise(LIMITED))
check('...never a refusal of Base\'s RPC, nor of another of GeckoTerminal\'s paths, nor one that names Base\'s RPC too', !isSearchLimited(LIMITED.replace('api.geckoterminal.com/api/v2/search/pools', 'mainnet.base.org/')) && !isSearchLimited(LIMITED.replace('/search/pools', '/networks/base/pools')) && !isSearchLimited(LIMITED + ' https://mainnet.base.org') && !isSearchLimited('Failed to load resource: net::ERR_FAILED @ https://mainnet.base.org/'))

console.log('the workflow: one step per check, each run whatever the one before it did')
const wf = fs.readFileSync(new URL('../.github/workflows/canary.yml', import.meta.url), 'utf8')
for (const n of CHECK_NAMES) {
  const m = wf.match(new RegExp(`- name: '(browser: [^'\\n]+)'\\n\\s*if: \\$\\{\\{ !cancelled\\(\\) \\}\\}\\n\\s*timeout-minutes: \\d+\\n\\s*env:\\n\\s*POS_BROWSER_TEST: required\\n\\s*run: node scripts/canary-browser\\.mjs ${n}\\n`))
  check(`${n}: a step named by what it looks at, run even after a failed step, a browser that does not start a failure`, !!m, n)
}
check('...the program\'s own canary is a named step too (stp-health reads the failed steps by name)', /- name: 'site: [^'\n]+'\n\s*run: node scripts\/canary\.mjs\n/.test(wf))
check('...and still no secret in it', !/secrets\./.test(wf))
// The caps on waits are the loopback test's alone: the canary on the live site and on the host waits as written. Read by
// what the waits come out at, not by the source (outside review of #704: a cap defaulted in the helper passes any regex).
check('the waits are capped only when asked: with no cap every wait, the first page\'s too, and every pause is the one written', capWait(0)(20000) === 20000 && capWait(0)(60000, { first: true }) === 60000 && capWait(undefined)(15000) === 15000 && settleWait(0)(800) === 800 && settleWait(undefined)(500) === 500,
  JSON.stringify([capWait(0)(20000), capWait(0)(60000, { first: true }), capWait(undefined)(15000), settleWait(0)(800), settleWait(undefined)(500)]))
check('...under a cap, a wait comes down to it, a shorter one stays, and a browser\'s first page still gets its minimum', capWait(4000)(20000) === 4000 && capWait(4000)(1000) === 1000 && capWait(4000)(20000, { first: true }) === FIRST_OPEN_MIN_MS && capWait(4000)(3000, { first: true }) === 3000 && FIRST_OPEN_MIN_MS >= 6000 && settleWait(100)(800) === 100 && settleWait(100)(50) === 50,
  JSON.stringify([capWait(4000)(20000), capWait(4000)(1000), capWait(4000)(20000, { first: true }), settleWait(100)(800)]))
const own = fs.readFileSync(new URL('./canary-browser.mjs', import.meta.url), 'utf8'), host = fs.readFileSync(new URL('./stocks/host-canary.mjs', import.meta.url), 'utf8')
check('...and none is asked by the canary\'s own run nor by the host canary, nor set by default', /waitCapMs = 0, settleCapMs = 0 \} = \{\}\) \{\n {2}const results/.test(own) && !/(?:waitCapMs|settleCapMs):/.test(own.slice(own.indexOf('if (import.meta.url ==='))) && !/waitCapMs|settleCapMs/.test(host))

console.log('a run against this app with no data')
const CANDIDATES = [process.env.CHROME_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean)
// POS_BROWSER_TEST=off: no browser here, whatever is installed (the deploy gate on the host, scripts/deploy.sh).
const hasBrowser = process.env.POS_BROWSER_TEST !== 'off' && CANDIDATES.some((p) => { try { return fs.statSync(p).isFile() } catch (_) { return false } }) && typeof WebSocket === 'function'
if (!hasBrowser) {
  if (process.env.POS_BROWSER_TEST === 'required') check('a browser to run the canary in', false, 'none found (set CHROME_BIN)')
  else console.log(`  SKIP ${process.env.POS_BROWSER_TEST === 'off' ? 'POS_BROWSER_TEST=off' : 'no Chrome, Edge or Chromium found (set CHROME_BIN)'}`)
} else {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-canary-browser-'))
  const port = await new Promise((resolve) => { const srv = net.createServer().listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)) }) })
  const app = createStocksWeb({ listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, publicOrigin: `http://127.0.0.1:${port}` })
  await app.start(port, '127.0.0.1')
  // Pages on the loopback come up at once, and a red case waits for what never comes: each wait is capped, each pause for
  // a page to settle cut short (the canary's own defaults stay as written; see driver() in canary-browser.mjs).
  const FAST = { waitCapMs: 4000, settleCapMs: 100 }
  try {
    const lines = []
    // The app's own pages are under BASE_PATH (/stocks); the proxy maps the domain's root there.
    const res = await runBrowserCanary({ names: ['now'], site: `http://127.0.0.1:${port}/stocks`, log: (l) => lines.push(l), annotate: true, ...FAST })
    // A browser that did not start is a launch failure, said as one, never a crash further down (outside review of #577).
    const dead = res.find((r) => r.name === 'the browser starts')
    if (dead) throw Object.assign(new Error(dead.detail), { browserDead: true })
    // The waits a real driver comes out at, with no cap asked (the canary on the live site and on the host) and with the
    // loopback's: read from the driver itself, so a cap defaulted anywhere on the way to it goes red (outside review of #704).
    const used = async (opts) => { let w = null; await runBrowserCanary({ names: [], site: `http://127.0.0.1:${port}/stocks`, log: () => {}, inspect: (b) => { w = [b.waits.cap(20000), b.waits.cap(60000, { first: true }), b.waits.cap(15000), b.waits.settle(800)] }, ...opts }); return JSON.stringify(w) }
    const asWritten = await used({})
    check('the canary run with no cap asked waits as written: every wait, the first page\'s, and every pause', asWritten === '[20000,60000,15000,800]', asWritten)
    const capped = await used(FAST)
    check('...and the loopback\'s run, asked for its caps, comes out at them', capped === '[4000,8000,4000,100]', capped)
    const empties = res.filter((r) => /ranks at least one token/.test(r.name))
    check('with no readings, /now ranks nothing, and the canary fails on every chain', empties.length === 2 && empties.every((r) => !r.ok), JSON.stringify(res))
    check('...each failure line naming the chain\'s URL, with an annotation under it', lines.some((l) => /^ {2}FAIL \/now ranks at least one token on base \(http:\/\/127\.0\.0\.1:\d+\/stocks\/now#base\): no section for it$/.test(l)) && lines.some((l) => l.startsWith('::error title=canary: /now ranks at least one token on robinhood::')), lines.join('\n'))
    // The page itself, come up with no chain on it: never a page that did not come up (the app's routes are under
    // BASE_PATH, /stocks; at the bare /now it answers a JSON 404, and this passed on that alone until outside review of #704).
    check('...and that the page came up and lists neither chain', res.some((r) => r.name === '/now lists both chains' && !r.ok && !/^the page did not come up/.test(r.detail)), JSON.stringify(res))
    // A made-up site on the loopback, small copies of the pages the checks read, each way a check must go red, and the
    // way it stays green. Every lock on a check's rule is reachable from here (outside review of #568).
    const mode = { exam: 'shown', home: 'fine', impostors: 'clipped', now: 'one-empty', demo: 'good', typed: 'good', list: 'good' }
    const head = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>fixture</title></head><body style="margin:0">'
    const wide = '7,777 wallets · 5,555 real · $3,333,333.33 '.repeat(6)
    // The terminal as the check reads it: the open tab, and the verdict under it.
    const tab = (sym) => `<button type="button" class="tn-tab" data-k="${sym}" aria-pressed="true">${sym}</button>`
    const verdictCard = (sym) => `<div class="tn-vd tn-b-good"><h2>This is the real ${sym} · made up</h2></div>`
    const pages = {
      '/': () => head + `<main><div id="tn-hist"></div><div id="tn-out"></div><form id="tn-form"><input id="tn-q"></form><div id="tn-sug"></div><aside class="ev" id="hero-ev"><details class="ev-proof"><summary>Proof</summary><p>price at block 1${mode.exam === 'shown' ? '<span class="ev-exam"> · <a href="x">daily public exam <span class="ev-exam-n">7777/7777</span></a></span>' : '<span class="ev-exam" hidden> · <a href="x">daily public exam <span class="ev-exam-n"></span></a></span><script>fetch("/api/exam").then((r) => { if (!r.ok) throw new Error(r.status); const c = document.querySelector("#hero-ev .ev-exam"); c.querySelector(".ev-exam-n").textContent = "851/851"; c.hidden = false }).catch(() => {})</script>'}</p></details></aside>`
        + (mode.home === 'wide' ? '<div style="width:2000px;height:10px">wide</div>' : '')
        + (mode.home === 'self-cut' ? `<table><tr><td style="display:block;max-width:200px;overflow:hidden;white-space:nowrap">${wide}</td></tr></table>` : '')
        + `<script>
          const hist = document.getElementById('tn-hist'), out = document.getElementById('tn-out'), q = new URLSearchParams(location.search).get('base')
          const show = (t, v) => { hist.innerHTML = t; out.innerHTML = v }
          if (q) show(${JSON.stringify(tab('NVDAc'))}, ${JSON.stringify(verdictCard('NVDAc'))})
          document.getElementById('tn-form').addEventListener('submit', (e) => { e.preventDefault()
            if (document.getElementById('tn-q').value === 'TSLA') {
              document.getElementById('tn-sug').innerHTML = '<div role="option">TSLAc Tesla Inc. \u00b7 Coinbase</div><div role="option">TSLA Dinari</div>'
              if (${JSON.stringify(mode.list)} === 'auto') show(${JSON.stringify(tab('TSLAc'))}, ${JSON.stringify(verdictCard('TSLAc'))})
              return }
            if (${JSON.stringify(mode.typed)} === 'good') show(${JSON.stringify(tab('TSLAc'))}, ${JSON.stringify(verdictCard('TSLAc'))})
            else out.insertAdjacentHTML('afterbegin', '<div class="tn-note"><p>TSLAc could not be read (HTTP 429)</p></div>') })
        </script></main></body></html>`,
      '/impostors': () => mode.impostors === 'down' ? null
        : head + `<main style="max-width:900px;margin:auto"><div class="ir-wrap" style="overflow-x:${mode.impostors === 'clipped' ? 'hidden' : 'auto'}"><table class="ir-table"><tbody>${Array.from({ length: 4 }, (_, i) => `<tr><td>row ${i}</td><td style="white-space:nowrap">${wide}</td></tr>`).join('')}</tbody></table></div></main></body></html>`,
      '/scan': () => head + '<main style="max-width:880px;margin:auto"><form><input id="sc-wallet"></form></main></body></html>',
      '/now': () => head + '<main>' + [['base', 2], ['robinhood', mode.now === 'one-empty' ? 0 : 1]].map(([id, n]) => `<section class="nw-chain" id="${id}"><table class="nw-now"><tbody>${'<tr><td>x</td></tr>'.repeat(n)}</tbody></table></section>`).join('') + '</main></body></html>',
      '/demo': () => head + `<main><p id="dm-noscript">needs script</p><button class="dm-chip" data-ticker="NVDA">NVIDIA</button><button id="dm-run">run</button><button class="dm-view" data-view="trader">trader</button><ul id="dm-log"></ul><script>
          document.getElementById('dm-noscript').hidden = true
          const card = (who, tone, text) => '<li class="dm-card ' + tone + '"><span class="dm-who">' + who + '</span><div class="dm-body"><p>' + text + '</p></div></li>'
          const m = ${JSON.stringify(mode.demo)}, fell = m.startsWith('fell-back')
          document.getElementById('dm-run').addEventListener('click', (e) => { e.target.disabled = true; setTimeout(() => {
            // GeckoTerminal's limited answer, as the browser logs it: no CORS header (or, where noted, a line naming Base's RPC).
            if (fell || m === 'limited-no-fallback') console.error("Access to fetch at 'https://api.geckoterminal.com/api/v2/search/pools?query=NVDA&network=base&include=base_token,quote_token' from origin 'https://proofofstock.com' has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource.")
            if (m === 'fell-back-rpc') console.error("Access to fetch at 'https://mainnet.base.org/' from origin 'https://proofofstock.com' has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource.")
            document.getElementById('dm-log').insertAdjacentHTML('beforeend', (fell ? '<li class="dm-card warn" data-fallback="market_search"><span class="dm-who">Found</span><div class="dm-body"><p>The market search did not answer this browser.</p></div></li>'
                + card('Original', 'warn', 'With the market search out, I ask the issuer-listed search.') + (m === 'fell-back-stopped' ? card('Stopped', 'warn', 'The issuer-listed search could not be read, so I do not buy.') : card('Passport', 'ok', 'NVDAc, Issuer-listed.'))
              : m === 'warn-original' ? card('Original', 'warn', 'The search missed the issuer\\'s own NVDA, so I ask the issuer-listed search.') + card('Passport', 'ok', 'NVDAc, Issuer-listed.')
              : card('Original', 'ok', 'The original: NVDAc, found by Proof of Stock.'))
              + (m === 'good' || m === 'limited-no-fallback' || m === 'fell-back' || m === 'fell-back-rpc' || m === 'warn-original' ? card('Quote', 'ok', 'Proof of Stock\\'s simulated buy: inside my limit.') + card('Swap', 'sim', 'Swap simulated.')
                : card('Guard', 'warn', 'I could not check it.<div class="fields" style="display:grid"><div class="field" style="display:flex"><span class="k">reason</span><span class="dots-fill"></span><span class="v">sequencer_unknown</span></div></div>') + card('Quote', 'warn', 'The simulated buy could not be made: busy.') + card('Stopped', 'warn', 'I stop here.')))
            e.target.disabled = false }, 200) })
        </script></main></body></html>`,
    }
    let examCalls = 0
    const site = http.createServer((req, res) => {
      const p = new URL(req.url, 'http://x').pathname, body = pages[p] ? pages[p]() : null
      if (p === '/api/exam') { examCalls++; const ok = mode.exam === 'refused-once' ? examCalls > 1 : mode.exam === 'hidden-ok' ? false : mode.exam !== 'refused-always'; res.writeHead(ok ? 200 : mode.exam === 'hidden-ok' ? 503 : 402, { 'content-type': 'application/json' }); res.end('{}'); return }
      if (p === '/impostors' && !body) { res.writeHead(502, { 'content-type': 'text/html' }); res.end('<!doctype html><title>502</title><h1>502 Bad Gateway</h1>'); return }
      res.writeHead(body ? 200 : 204, body ? { 'content-type': 'text/html' } : {}); res.end(body || '')
    })
    await new Promise((r) => site.listen(0, '127.0.0.1', r))
    const base = `http://127.0.0.1:${site.address().port}`
    const quiet = (names) => runBrowserCanary({ names, site: base, log: () => {}, ...FAST })
    const at = (rs, re) => rs.filter((r) => re.test(r.name))
    try {
      let r = await quiet(['overflow'])
      check('the overflow check goes red on a table cut by its box (the /impostors bug), at both widths, naming the box', at(r, /^\/impostors fits/).length === 2 && at(r, /^\/impostors fits/).every((x) => !x.ok && /cut by div\.ir-wrap/.test(x.detail)), JSON.stringify(r))
      check('...while a page with nothing cut stays green', at(r, /^\/ fits/).length === 2 && at(r, /^\/ fits/).every((x) => x.ok), JSON.stringify(r))
      mode.impostors = 'scrolls'
      r = await quiet(['overflow'])
      check('...and the same table in a box that scrolls is held whole: green', r.length === 6 && r.every((x) => x.ok), JSON.stringify(r))
      mode.home = 'wide'
      r = await quiet(['overflow'])
      check('...a page wider than the window is red, naming the element past the edge', at(r, /^\/ fits a 390/).every((x) => !x.ok && /page \d+ px in 390; div to 2000/.test(x.detail)) && at(r, /^\/ fits a 1280/).every((x) => !x.ok), JSON.stringify(at(r, /^\/ fits/)))
      mode.home = 'self-cut'
      r = await quiet(['overflow'])
      check('...a table cell that cuts its own text, with no ellipsis to say so, is red', at(r, /^\/ fits a 1280/).every((x) => !x.ok && /td cuts its own text/.test(x.detail)), JSON.stringify(at(r, /^\/ fits/)))
      mode.home = 'fine'; mode.impostors = 'down'
      r = await quiet(['overflow'])
      check('...and a page that answers an error, never the page it measures, is red too: "did not come up"', at(r, /^\/impostors fits/).length === 2 && at(r, /^\/impostors fits/).every((x) => !x.ok && /did not come up with the report's table/.test(x.detail)), JSON.stringify(r))
      r = await quiet(['now'])
      check('/now with a section whose table has no rows is red for that chain, green for the one with rows', at(r, /ranks at least one token on base/).every((x) => x.ok) && at(r, /ranks at least one token on robinhood/).every((x) => !x.ok && x.detail === '0 rows') && r.find((x) => x.name === '/now lists both chains').ok, JSON.stringify(r))
      r = await quiet(['demo'])
      check('the Demo Agent with the quote, the swap simulated and nothing stopped: green', r.length === 3 && r.every((x) => x.ok), JSON.stringify(r))
      mode.demo = 'fell-back'
      let printed = []
      r = await runBrowserCanary({ names: ['demo'], site: base, log: (l) => printed.push(l), ...FAST })
      check('the market search limited, said, and the issuer-listed search instead: green, its refusal in the console forgiven, the line noting the fallback', r.length === 3 && r.every((x) => x.ok) && printed.some((l) => /^ {2}ok {3}the Demo Agent finds NVIDIA's original.* · note: third-party search limited, fell back to the issuer-listed search$/.test(l)), JSON.stringify(r) + printed.join('\n'))
      mode.demo = 'fell-back-stopped'
      r = await quiet(['demo'])
      check('...but when the fallback stops too, the original and the buy are red: our own search is no third party', at(r, /finds NVIDIA's original/).every((x) => !x.ok) && at(r, /reaches the simulated buy/).every((x) => !x.ok), JSON.stringify(r))
      mode.demo = 'limited-no-fallback'
      r = await quiet(['demo'])
      check('...and the same refusal with no fallback said is a console error', at(r, /no console error/).length === 1 && at(r, /no console error/).every((x) => !x.ok && /geckoterminal/.test(x.detail)), JSON.stringify(r))
      mode.demo = 'fell-back-rpc'
      r = await quiet(['demo'])
      check('...and after a fallback, a refusal of Base\'s RPC is still an error: only the search\'s own is forgiven', at(r, /no console error/).every((x) => !x.ok && /mainnet\.base\.org/.test(x.detail)), JSON.stringify(r))
      // A warn Original card is a pass only after the market search fell back (outside review of #603): without the
      // fallback's mark, the original was not found by the search, and the rest of the run going well does not change that.
      mode.demo = 'warn-original'
      r = await quiet(['demo'])
      check('...a warn Original card with no fallback said is red, though NVDAc shows later and the buy is simulated', at(r, /finds NVIDIA's original/).length === 1 && at(r, /finds NVIDIA's original/).every((x) => !x.ok) && at(r, /reaches the simulated buy/).length === 1 && at(r, /reaches the simulated buy/).every((x) => x.ok), JSON.stringify(r))
      mode.demo = 'refused'
      r = await quiet(['demo'])
      check('...the guard unable to check, "The simulated buy could not be made", then a stop: the buy is red, words or not, and says the guard\'s reason code, the value on its own line', at(r, /reaches the simulated buy/).length === 1 && at(r, /reaches the simulated buy/).every((x) => !x.ok && /reason: reason sequencer_unknown/.test(x.detail)), JSON.stringify(r))
      r = await quiet(['terminal'])
      check('the terminal: the linked token and the typed one, each read from its own answer: green', at(r, /the terminal (opens|answers)|typed TSLA lists/).length === 3 && r.every((x) => x.ok), JSON.stringify(r))
      mode.list = 'auto'
      r = await quiet(['terminal'])
      check('...a terminal that opens a token for the shared ticker by itself is red', at(r, /typed TSLA lists/).length === 1 && at(r, /typed TSLA lists/).every((x) => !x.ok && /opened by itself/.test(x.detail)), JSON.stringify(r))
      mode.list = 'good'
      mode.typed = 'unreadable'
      r = await quiet(['terminal'])
      check('...a typed TSLAc that could not be read is red, though the NVDAc verdict is still on the screen', at(r, /typed TSLAc/).length === 1 && at(r, /typed TSLAc/).every((x) => !x.ok && /could not be read/.test(x.detail)), JSON.stringify(r))
      // The exam chip hides when api/exam is refused (HTTP 402, the free minute spent by the checks before it). One refusal
      // is waited out and the page opened again; a second refusal, or a chip hidden for any other reason, stays red.
      process.env.CANARY_EXAM_RETRY_MS = '50'
      mode.exam = 'refused-once'; examCalls = 0
      r = await quiet(['exam'])
      check('the exam chip refused once with 402 and shown at the second try is green, and says it took two', at(r, /exam chip/).length === 1 && at(r, /exam chip/)[0].ok && /second try/.test(at(r, /exam chip/)[0].detail) && examCalls === 2, JSON.stringify(r))
      mode.exam = 'refused-always'; examCalls = 0
      r = await quiet(['exam'])
      check('...refused again after the wait it is red, naming the refusal', at(r, /exam chip/).every((x) => !x.ok && /402/.test(x.detail) && /refused again/.test(x.detail)) && examCalls === 2, JSON.stringify(r))
      mode.exam = 'hidden-ok'; examCalls = 0
      r = await quiet(['exam'])
      check('...a chip hidden by an answer that is not a 402 is red at once, with no wait', at(r, /exam chip/).every((x) => !x.ok && /hidden/.test(x.detail)) && examCalls === 1, JSON.stringify(r))
      mode.exam = 'shown'
      mode.demo = 'good'; mode.typed = 'good'; mode.impostors = 'scrolls'; mode.now = 'both'
      // Each group on its own, all green: it answers every name it owes, and no name it does not owe, so a check that
      // stopped answering cannot go unseen by the host canary, which counts only what EXPECTED lists (outside review of #577).
      const byGroup = {}
      for (const g of CHECK_NAMES) byGroup[g] = await quiet([g])
      const owed = Object.entries(EXPECTED).flatMap(([g, names]) => names.filter((n) => !byGroup[g] || !byGroup[g].some((x) => x.name === n)).map((n) => g + ': ' + n))
      check('every name a group must answer is one its check gives (host-canary counts the rest missing)', owed.length === 0 && Object.keys(EXPECTED).join() === CHECK_NAMES.join(), JSON.stringify(owed))
      const unlisted = CHECK_NAMES.flatMap((g) => byGroup[g].filter((x) => !(EXPECTED[g] || []).includes(x.name)).map((x) => g + ': ' + x.name))
      check('...and every name a passing group gives is one it owes, the console checks among them', unlisted.length === 0 && CHECK_NAMES.every((g) => byGroup[g].every((x) => x.ok)), JSON.stringify({ unlisted, red: CHECK_NAMES.flatMap((g) => byGroup[g].filter((x) => !x.ok).map((x) => x.name)) }))
    } finally { site.close() }
  } catch (e) {
    if (!e.browserDead) throw e
    check('the browser run: the browser starts', false, e.message)
  } finally {
    await app.stop()
    try { fs.rmSync(empty, { recursive: true, force: true }) } catch (_) {}
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
