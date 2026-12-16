// apps/landing-ledger-motion.test.mjs: the motion of the landing's "$100 of NVDAc on Base" block (owner, 16.12), outside a
// browser. apps/stocks-web/motion.js plays the block once and ticks a fresh answer in; what it moves is checked in
// a real browser by apps/landing-ledger-motion-browser.test.mjs. This holds the rest:
//   - the figures it counts are in the page as text from the first paint, each the answer's own;
//   - the script is a file of its own, versioned, kept by the worker, typed (tsc --checkJs, strict), and asks nothing but
//     our own /live-example; it writes no markup from text and its keyframes name transform and opacity only;
//   - /live-example serves the same block the landing carries, or 204, never indexed; a minute's public cache and an
//     ETag (an unchanged block is a 304), a cap per address; the page asks only while shown, less often when nothing changes;
//   - the stylesheet holds a part unseen only until it plays, shows everything at once under reduced motion, lays the
//     count's digits out of the flow and uses the theme's colours.
//
// The type check needs the devDependency typescript: without it this part says SKIP, unless POS_TYPES_TEST=required (CI).
//
// Run: node apps/landing-ledger-motion.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { ledgerHtml } from './stocks-dry-run.mjs'
import { ledgerAnswer } from './landing-ledger.fixture.mjs'
import { createStocksWeb } from './stocks-web.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const html = read('./stocks-web/index.html'), css = read('./stocks-web/style.css'), js = read('./stocks-web/motion.js'), server = read('./stocks-web.mjs'), worker = read('./stocks-web/sw.js')
const code = js.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')

console.log('the figures are in the page before any motion')
{
  const a = ledgerAnswer()
  const live = ledgerHtml(a)
  const roll = (k) => (live.match(new RegExp(`<span class="cmp-val" data-roll="${k}">([^<]*)</span>`)) || [])[1]
  check('the tokens you get are written as text, the answer\'s own figure', roll('get') === '0.4567', roll('get'))
  check('the dollars back are written as text, the answer\'s own figure', roll('back') === '$99.42', roll('back'))
  check('the dollars you pay are written as text', /<div class="cmp-step cmp-step-pay"><p class="cmp-lbl">You pay<\/p><p class="cmp-big cmp-num">\$100<\/p>/.test(live))
  check('"You\'d lose N¢" is written as text, in the sell-back step', /<div class="cmp-step cmp-step-back">[\s\S]*?<p class="cmp-cap">You&#39;d <b>lose 58¢<\/b>|<div class="cmp-step cmp-step-back">[\s\S]*?<p class="cmp-cap">You'd <b>lose 58¢<\/b>/.test(live), (live.match(/cmp-step-back[\s\S]{0,200}/) || [''])[0])
  const big = ledgerAnswer({ amount_in: { usd: 1000000, asset: 'USDC' }, quote: { ...a.quote, tokens_out: 12345.6789 }, sell_back: { ...a.sell_back, usd_back: 987654.32 } })
  const wide = ledgerHtml(big)
  check('a wide figure is written whole, separators and all', wide.includes('data-roll="get">12,345.6789</span>') && wide.includes('data-roll="back">$987,654.32</span>'))
  const none = ledgerHtml(ledgerAnswer({ quote: { result: 'unknown', reason: 'aggregator_busy' }, sell_back: null }))
  check('a figure the answer lacks is never a count: words, no data-roll', !none.includes('data-roll'))
  check('the page without an answer carries no count either', !ledgerHtml(null).includes('data-roll') && !html.includes('data-roll'))
  check('every step names its place in the story', ['cmp-step-pay', 'cmp-step-get', 'cmp-step-back'].every((c) => live.includes(`class="cmp-step ${c}"`) && ledgerHtml(null).includes(`class="cmp-step ${c}"`)))
}

console.log('the script')
check('served as its own file, versioned in the page, kept by the worker, never inline', /'\/motion\.js': \['motion\.js'/.test(server) && server.includes("replace('src=\"motion.js\"'") && html.includes('<script src="motion.js" defer></script>') && worker.includes('|motion\\.js|'))
check('it is type-checked: // @ts-check on its first line', js.startsWith('// @ts-check\n'))
check('it asks only our own /live-example: no other address, no storage, no socket', (code.match(/fetch\(/g) || []).length === 1 && /new URL\('live-example', document\.baseURI\)/.test(code) && !/XMLHttpRequest|WebSocket|EventSource|sendBeacon|import\(|localStorage|sessionStorage|cookie|https?:/.test(code))
check('it writes no markup from text: no innerHTML, no eval', !/innerHTML|outerHTML|insertAdjacent|document\.write|eval\(|new Function/.test(code))
check('it takes back only the block it asked for: div#dry-live.cmp-sim, parsed inert', /parseFromString\(html, 'text\/html'\)/.test(code) && /getElementById\('dry-live'\)/.test(code) && /classList\.contains\('cmp-sim'\) \|\| got\.tagName !== 'DIV'/.test(code))
{
  const frames = [...code.matchAll(/\[\{ (?:opacity|transform)[^\]]*\]/g)].map((m) => m[0])
  const keys = [...new Set(frames.flatMap((f) => [...f.matchAll(/(\w+):/g)].map((m) => m[1])))].sort()
  check('its keyframes name transform and opacity only', frames.length >= 6 && keys.every((k) => ['offset', 'opacity', 'transform'].includes(k)), keys.join())
}
check('the count\'s digits are aria-hidden and laid over the figure, never written into it', /roll\.setAttribute\('aria-hidden', 'true'\)/.test(code) && /val\.appendChild\(roll\)/.test(code) && !/val\.textContent =/.test(code) && !/\.nodeValue =/.test(code))
check('it asks only while the tab is shown, at first every POLL_MS, and doubles the wait each time nothing is new, up to POLL_MAX_MS', /if \(asking \|\| document\.hidden \|\|/.test(code) && /var POLL_MS = 120e3/.test(code) && /var POLL_MAX_MS = 15 \* 60e3/.test(code) && /if \(Date\.now\(\) - lastAsk < wait\) return/.test(code) && /wait = fresh \? POLL_MS : Math\.min\(wait \* 2, POLL_MAX_MS\)/.test(code) && /cache: 'no-cache'/.test(code))
// Lead, 16.12: a line that says what a counted figure means is never shown beside the figure still counting, and its
// words are the server's: held unseen from the count's start, faded in on the frame it ends, never written here.
check('the step\'s line on its figure waits for the count: held from its start, shown on the frame it ends', /var cap = step \? step\.querySelector\('\.cmp-cap'\) : null\n\s*if \(cap\) cap\.classList\.add\('cmp-settling'\)/.test(code) && /val\.classList\.remove\('cmp-rolling'\)\n\s*if \(cap\) \{\n\s*cap\.classList\.remove\('cmp-settling'\)\n\s*play\(cap, /.test(code))
check('...and its words are never touched here: no text is written into it, none worked out from a figure', !/cap\.(?:textContent|innerText|nodeValue|data)\s*=|cap\.(?:append|prepend|replaceChildren|insertBefore|appendChild)\(/.test(code) && (code.match(/\.textContent = /g) || []).length === 2)
check('nothing plays for prefers-reduced-motion', /if \(!canMove \|\| still\.matches\) return/.test(code) && (code.match(/still\.matches/g) || []).length >= 2)

{
  const tsc = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url))
  if (!fs.existsSync(tsc)) {
    if (process.env.POS_TYPES_TEST === 'required') check('typescript is installed for the type check (npm ci)', false)
    else console.log('  SKIP the type check: typescript is not installed (npm ci installs it; CI sets POS_TYPES_TEST=required)')
  } else {
    // tsc turns on Node's compile cache, which would leave a directory in the suite's temp dir: off for this run.
    const r = spawnSync(process.execPath, [tsc, '--noEmit', '--allowJs', '--checkJs', '--strict', '--target', 'es2022', '--lib', 'es2022,dom,dom.iterable', '--skipLibCheck', fileURLToPath(new URL('./stocks-web/motion.js', import.meta.url))], { encoding: 'utf8', env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' } })
    check('it passes tsc --checkJs --strict', r.status === 0, (r.stdout + r.stderr).slice(0, 800))
  }
}

console.log('the stylesheet')
{
  const own = css.split('\n').filter((l) => /\.cmp-(?:roll|glow|val|wait-|rolling)|cmp-step-get|cmp-step-back/.test(l)).join('\n')
  check('a part waits unseen only under .cmp-wait-*, which the script adds and takes away', /\.cmp-wait-hero \.cmp-step, \.cmp-wait-hero \.cmp-arrow, \.cmp-wait-table \.cmp-vs tbody tr \{ opacity: 0; \}/.test(css) && /classList\.add\(cls\)/.test(code) && /classList\.remove\(cls\)/.test(code))
  check('under reduced motion everything shows at once and no digits are laid over', /@media \(prefers-reduced-motion: reduce\) \{ \.cmp-wait-hero \.cmp-step, \.cmp-wait-hero \.cmp-arrow, \.cmp-wait-table \.cmp-vs tbody tr \{ opacity: 1; \} \.cmp-roll, \.cmp-glow \{ display: none; \} \.cmp-val\.cmp-rolling \{ color: inherit; \} \.cmp-cap\.cmp-settling \{ opacity: 1; \} \}/.test(css))
  check('a line on what a counted figure means is held unseen while it counts', /\n\.cmp-cap\.cmp-settling \{ opacity: 0; \}/.test(css))
  check('the digits and the glow sit out of the flow, so nothing shifts', /\.cmp-roll \{ position: absolute;/.test(css) && /\.cmp-glow \{ position: absolute;/.test(css) && /\.cmp-val \{ position: relative; display: inline-block; \}/.test(css))
  check('the arrows draw from their start: across on a wide screen, down on a phone', /\.cmp-arrow \{ transform-origin: left center; \}/.test(css) && /\.cmp-arrow \{ width: 2px; height: 20px; margin: 10px 0 10px 8px; transform-origin: center top; \}/.test(css))
  check('its colours are the theme\'s, never one of its own', own.length > 200 && !/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(own) && !/#[0-9a-f]{3,8}\b|rgba?\(/i.test(code))
  check('it animates nothing in the stylesheet: the script plays it, once', !/animation/.test(own))
}

console.log('/live-example')
{
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-motion-'))
  const opts = { listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null }
  const off = createStocksWeb(opts)
  const on = createStocksWeb({ ...opts, example: { enabled: true, run: async () => ({ status: 200, body: ledgerAnswer() }) } })
  try {
    const a = await off.start(0, '127.0.0.1'), b = await on.start(0, '127.0.0.1')
    const find = async (port) => { for (const p of ['/stocks/live-example', '/live-example']) { const r = await fetch(`http://127.0.0.1:${port}${p}`); if (r.status !== 404) return r } return null }
    const r0 = await find(a.port)
    check('with no answer held it says 204, kept a minute, not indexed', r0 && r0.status === 204 && r0.headers.get('cache-control') === 'public, max-age=60' && r0.headers.get('x-robots-tag') === 'noindex', r0 && r0.status)
    let r1 = null
    for (let i = 0; i < 50; i++) { r1 = await find(b.port); if (r1 && r1.status === 200) break; await new Promise((r) => setTimeout(r, 30)) }
    const body = r1 && r1.status === 200 ? await r1.text() : ''
    check('with one it serves the very block the landing carries, as HTML, kept a minute with its ETag, not indexed', body === ledgerHtml(ledgerAnswer()) && /^text\/html/.test(r1.headers.get('content-type')) && r1.headers.get('cache-control') === 'public, max-age=60' && /^"le-[0-9a-f]{20}"$/.test(r1.headers.get('etag') || '') && r1.headers.get('x-robots-tag') === 'noindex', String(r1 && r1.status))
    const path1 = new URL(r1.url).pathname
    const r304 = await fetch(`http://127.0.0.1:${b.port}${path1}`, { headers: { 'if-none-match': r1.headers.get('etag') } })
    check('...and asked again with that ETag, a 304 with no body', r304.status === 304 && (await r304.text()) === '' && r304.headers.get('etag') === r1.headers.get('etag'))
    const other = await fetch(`http://127.0.0.1:${b.port}${path1}`, { headers: { 'if-none-match': '"le-00000000000000000000"' } })
    check('...while an old ETag gets the block', other.status === 200 && (await other.text()) === body)
    const pages = await Promise.all(['/stocks/', '/'].map(async (p) => (await fetch(`http://127.0.0.1:${b.port}${p}`)).text()))
    check('...the same block as the landing\'s', body !== '' && pages.some((p) => p.includes(body)))
  } finally {
    await off.stop(); await on.stop()
    fs.rmSync(empty, { recursive: true, force: true })
  }
}

console.log('/live-example, asked too often')
{
  const { askCounter, LIVE_EXAMPLE_PER_MIN } = await import('./stocks-web.mjs')
  let t = 0
  const c = askCounter(LIVE_EXAMPLE_PER_MIN, 60e3, () => t)
  const first = Array.from({ length: LIVE_EXAMPLE_PER_MIN }, () => c.over('1.2.3.4'))
  check('an address may ask LIVE_EXAMPLE_PER_MIN times a minute, more than an open page ever does', LIVE_EXAMPLE_PER_MIN >= 2 && LIVE_EXAMPLE_PER_MIN <= 30 && first.every((x) => x === false))
  check('...and the next ask in that minute is over', c.over('1.2.3.4') === true && c.over('5.6.7.8') === false)
  t = 60e3
  check('...and a new minute starts afresh', c.over('1.2.3.4') === false)
  check('the server answers an ask over it with a 429 that says when to come back', /if \(liveAsks\.over\(clientIp\(req\)\)\) return send\(res, 429, [^\n]*'retry-after': '60'/.test(server))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
