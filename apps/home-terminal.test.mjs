// @ts-check
// apps/home-terminal.test.mjs: the terminal on the home page, as the site serves it with the preview switch off:
//   - the frame, its data and its files are there, the files in a folder named by their contents and held for good;
//   - every import of a served script lands in that folder, so a release never mixes new HTML with old scripts;
//   - the largest gaps: those against an older issuer price stand apart, and each group runs by the gap it shows;
//   - on a phone the bar takes a row of its own; a row of the look-alikes and an old link open in the terminal.
//
// Every fixture is made up. Run: node apps/home-terminal.test.mjs
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { createStocksWeb } from './stocks-web.mjs'
import { compareWorld } from './compare.fixture.mjs'
import { readTerminalFiles, TERMINAL_FILES } from './stocks-terminal-frame.mjs'
import { gapGroups, pct, multiplierUnknown, tickerOf, factsOf, MULTIPLIER_UNKNOWN } from './stocks-web/terminal-next-model.js'
import { createAsk, LIMITED } from './stocks-web/terminal-next-ask.js'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail !== undefined ? ': ' + String(detail).slice(0, 400) : '')) } }
/** @param {string} f */
const read = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8')

console.log('the home page serves the terminal')
{
  const { options, clean } = compareWorld()
  const app = /** @type {(o: any) => any} */ (createStocksWeb)(options), { port } = await app.start(0, '127.0.0.1')
  const ask = async (/** @type {string} */ p) => { const r = await fetch(`http://127.0.0.1:${port}/stocks${p}`, { headers: { accept: 'text/html' } }); return { status: r.status, h: r.headers, body: await r.text() } }
  try {
    const home = (await ask('/')).body
    const version = readTerminalFiles().version, folder = `tn/${version}/`
    check('the frame is on the page, once, inside #terminal', /<main class="tn-main" id="terminal"[^>]*>[\s\S]*?<div class="tn-shell" id="tn">[\s\S]*?<\/main>/.test(home) && home.split('id="tn-form"').length === 2 && !/<!--terminal(-head)?-->/.test(home))
    check('the price tape stands right above the terminal', /<!--\/tape-->\s*(?:<!--[\s\S]*?-->\s*)*<main class="tn-main" id="terminal"/.test(home) && /id="tape"/.test(home))
    check('its data is on the page', /<script type="application\/json" id="tn-data">\{[^<]*"chains"[^<]*\}<\/script>/.test(home))
    check('the stylesheet and the script are named in the folder of their contents', home.includes(`href="${folder}terminal-next.css"`) && home.includes(`src="${folder}terminal-next.js"`) && !/(?:href|src)="terminal-next/.test(home))
    const links = JSON.parse((home.match(/<script type="application\/json" id="tn-data">([^<]*)<\/script>/) ?? [])[1] ?? '{}').links
    check('the module of swap links, which the script loads by the data, is in that folder too', links === folder + 'terminal-next-links.js', links)
    const bad = []
    for (const name of Object.keys(TERMINAL_FILES)) {
      const r = await ask('/' + folder + name)
      if (r.status !== 200 || r.h.get('cache-control') !== 'public, max-age=31536000, immutable') bad.push(name + ' ' + r.status + ' ' + r.h.get('cache-control'))
      for (const m of r.body.matchAll(/^import [^'"\n]*?from '([^']+)'/gm)) if (!(m[1].startsWith('./') && Object.hasOwn(TERMINAL_FILES, m[1].slice(2)))) bad.push(name + ' imports ' + m[1])
    }
    check('each file is held for good, and each import of it is a file of the same folder', bad.length === 0, bad.join(', '))
    const hash = createHash('sha256')
    for (const [name, [file]] of Object.entries(TERMINAL_FILES)) hash.update(name).update('\0').update(read(file))
    check('the folder\'s name is made of the files\' names and contents, so a changed file has a new address', version === hash.digest('hex').slice(0, 12), version)
    const other = (version[0] === '0' ? '1' : '0') + version.slice(1)
    const gone = await ask(`/tn/${other}/terminal-next.js`), loose = await ask('/terminal-next.js')
    check('another version, or a file outside the folder, is not served', gone.status === 404 && loose.status === 404, `${gone.status} ${loose.status}`)
  } finally { await app.stop(); clean() }
}

console.log('the largest gaps')
{
  /** @type {[string, number, boolean][]} */
  const made = [['AAA', 0.01, false], ['BBB', -0.09, true], ['CCC', -0.05, false], ['DDD', 0.02, true], ['EEE', 0.07, false], ['FFF', -0.001, true]]
  const rows = made.map(([symbol, premium, held]) => ({ symbol, premium, reference_held: held }))
  const g = gapGroups(rows)
  const shown = (/** @type {any[]} */ list) => list.map((r) => Math.abs(Number(pct(r.premium).replace(/[+\u2212%]/g, ''))))
  const falls = (/** @type {number[]} */ n) => n.every((v, i) => i === 0 || v <= n[i - 1])
  check('the gaps against an older price stand apart from the current ones, none lost', g.current.map((r) => r.symbol).join() === 'EEE,CCC,AAA' && g.older.map((r) => r.symbol).join() === 'BBB,DDD,FFF')
  check('within each group the order follows the number the reader sees, whichever its sign', falls(shown(g.current)) && falls(shown(g.older)), JSON.stringify([shown(g.current), shown(g.older)]))
  const screen = read('./stocks-web/terminal-next.js').replaceAll('\r\n', '\n')
  check('the list draws the two groups, the older one under its own subheading', /const g = M\.gapGroups\(rows\)/.test(screen) && /g\.older\.length \? \[h\('h3', \{ class: 'tn-k tn-older' \}, `Against an older \$\{own\} price`\), \.\.\.g\.older\.map/.test(screen))
}

console.log('on a phone, and from the rest of the page')
{
  const css = read('./stocks-web/terminal-next.css'), screen = read('./stocks-web/terminal-next.js')
  const phone = css.slice(css.indexOf('@media (max-width: 760px)'))
  check('the bar takes a row of its own, the whole width', /\.tn-row \{ grid-template-columns: minmax\(0, 1fr\) 62px 62px;/.test(phone) && /\.tn-row:not\(\.tn-fake\) > :nth-child\(2\) \{ grid-column: 1 \/ -1; order: 1; \}/.test(phone))
  check('a look-alike row on the page opens that token in the terminal and brings it into view', /closest\('a\[data-passport\]'\)/.test(screen) && /open\(\{ chain: c, token: addr, symbol: null \}, true\)\n {2}landing\.scrollIntoView\(\{ block: 'start' \}\)/.test(screen))
  check('the old links, ?q=, ?base=NVDAc and ?chain=&address=, are read and start at the terminal', /named \? at\.get\(named\) : at\.get\('q'\) \?\? a0/.test(screen) && /if \(landing && \(isAddress \|\| q0\)\) \{\n {2}landing\.scrollIntoView\(\{ block: 'start' \}\)/.test(screen))
  check('on the home page the list is read when the terminal comes near, not on every visit', /new IntersectionObserver/.test(screen) && /near\.observe\(landing\)/.test(screen))
}

console.log('the home page\'s other script')
{
  // The first thing in it that is not a comment: a directive anywhere later is an ordinary string.
  check('app.js runs in strict mode', read('./stocks-web/app.js').replace(/^(?:\s*\/\/[^\n]*\n)*\s*/, '').startsWith("'use strict'"))
}

console.log('a refused visitor')
{
  const body = { decision: 'allow', quote: { valid_for_s: 14 }, generated_at: '2030-01-01T00:00:00Z', valid_until: '2030-01-01T00:00:14Z' }
  const replies = [{ status: 200, body }, { status: 429, body: { retry_after_s: 34 } }]
  /** @type {any[]} */
  const views = []
  const ask = createAsk({ request: async () => /** @type {any} */ (replies.shift()), show: (v) => views.push(v), now: () => 0, wall: () => 0, later: (f) => f(), cancel: () => {} })
  const q = { chain: 'base', token: '0x' + 'a1'.repeat(20), usd: 100 }
  ask.ask(q); await new Promise((r) => setImmediate(r))
  ask.ask({ ...q, usd: 400 }); await new Promise((r) => setImmediate(r))
  const last = views[views.length - 1]
  check('a refused visitor reads a plain sentence, and what is known stays', LIMITED === 'Many checks right now. Try again in a minute.' && last.state === 'trouble' && last.trouble.message === LIMITED && last.answer?.q.usd === 100, JSON.stringify(last))
  const screen = read('./stocks-web/terminal-next.js').replaceAll('\r\n', '\n')
  check('the sentence is shown as it is, and an earlier answer is not drawn as passed beside it', /t\.limited \? t\.message : t\.message \+ '\.'/.test(screen) && /v\.state === 'trouble' && p\.tone === 'good' \? \{ \.\.\.p, tone: 'wait' \} : p/.test(screen) && /verdictOf\(a, calm\(v, /.test(screen))
}

console.log('a script that never runs')
{
  const css = read('./stocks-web/terminal-next.css'), script = read('./stocks-web/terminal-next.js')
  check('the served frame says after 8 s that the terminal did not load, by markup and CSS alone', /<p class="tn-dim tn-load">Loading…<\/p><p class="tn-stuck">The terminal did not load\. <a class="inline-link" href="">Refresh the page\.<\/a><\/p>/.test(read('./stocks-terminal-frame.mjs')) && /\.tn-stuck \{[^}]*visibility: hidden; animation: tn-stuck-show 0s linear 8s forwards; \}/.test(css) && /@keyframes tn-stuck-show \{ to \{ visibility: visible; \} \}/.test(css))
  check('a script that started takes that line away, last thing at start and not at the first list read', /\} else draw\(\)\s*\/\/[^\n]*\n\$\('tn-out'\)\.querySelector\('\.tn-stuck'\)\?\.remove\(\)\s*$/.test(script))
}

console.log('transfers on the card')
{
  const of = (/** @type {string|undefined} */ value) => factsOf(/** @type {any} */ ({ market: null, quote: null, rules: [{ rule: 'transfers_allow_buyer', ok: null, value }] })).find((f) => f.k === 'Transfers')
  check('the card says whether the token can be transferred, and says when that was not read', of('paused')?.v === 'paused' && of('paused')?.tone === 'bad' && of('restricted')?.tone === 'bad' && of('open')?.v === 'open' && of(undefined)?.v === 'not read' && of(undefined)?.tone !== 'good', JSON.stringify([of('paused'), of(undefined)]))
}

console.log('what the card still says')
{
  check('the badge\'s address is made of the chain and the address alone, never a token\'s own text', /const src = new URL\(`badge\.svg\?chain=\$\{w\.chain\}&address=\$\{w\.token\}`, document\.baseURI\)/.test(read('./stocks-web/terminal-next-more.js')))
  const of = (/** @type {string} */ issuer, /** @type {any} */ evidence) => multiplierUnknown(/** @type {any} */ ({ issuer, rules: [{ rule: 'multiplier_not_pending', ok: null, evidence }] }))
  check('a multiplier the issuer did not give is said to be unknown, for Coinbase and Robinhood', of('Coinbase', { multiplier: null }) && of('Robinhood', { multiplier: null }) && !of('Coinbase', { multiplier: 1 }) && !of('Robinhood', { multiplier: 0 }) && !of('Dinari', { multiplier: null }) && !of('Coinbase', undefined) && MULTIPLIER_UNKNOWN.startsWith('Multiplier unknown'))
  const screen = read('./stocks-web/terminal-next.js').replaceAll('\r\n', '\n')
  check('it is on the card and in the agent view', screen.split('    unknownMultiplier(a),\n').length === 3 && /M\.multiplierUnknown\(a\) \? h\('p', \{ class: 'tn-note tn-b-wait' \}, M\.MULTIPLIER_UNKNOWN\)/.test(screen))
  check('the issuer\'s token links to its share\'s page', tickerOf('NVDAc', 'Coinbase') === 'NVDA' && tickerOf('NVDA', 'Robinhood') === 'NVDA' && tickerOf('a b', 'Robinhood') === null && /sharePage\(a\.symbol, own\)\)/.test(screen) && /href: 'token\/' \+ encodeURIComponent\(t\)/.test(screen))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
