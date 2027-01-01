// @ts-check
// apps/terminal-next-page.test.mjs: the new terminal at its preview address, /terminal-next (apps/stocks-terminal-next-page.ts),
// as the site serves it:
//   - off (the default): the page is the 404 any made-up address is; its files are served, the home page's own;
//   - on: noindex in the head and in the headers, under the site's CSP, and named by no page, map, list or service worker;
//   - the frame a program reads: a heading with text, a live answer, labelled controls, no Shadow DOM, no inline script;
//   - the words and bounds in it are the server's own (RULE_WORDS, USD_MIN, USD_MAX), and only the two chains served.
//
// Every fixture is made up. Run: node apps/terminal-next-page.test.mjs
import fs from 'node:fs'
import { createStocksWeb, SECURITY_HEADERS } from './stocks-web.mjs'
import { compareWorld, RUNS_TYPESCRIPT } from './compare.fixture.mjs'
import { loadTerminal } from './stocks-terminal-switch.mjs'
import { RULE_WORDS, FACT_REASONS } from '../evm/core/stocks/unchecked-detail.mjs'
import { USD_MIN, USD_MAX } from '../evm/core/stocks/simulate.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail !== undefined ? ': ' + String(detail).slice(0, 400) : '')) } }
const T = await loadTerminal({ STP_TERMINAL_NEXT: '1' }, console.log)
if (!T) { check('no page without a Node that runs TypeScript', !RUNS_TYPESCRIPT); console.log(`  SKIP the page: it is TypeScript, run as it is from Node 22.18. This is ${process.version}.`) } else {
  const { options, clean } = compareWorld()
  const make = /** @type {(o: any) => any} */ (createStocksWeb)
  /** @param {any} extra */
  const up = async (extra) => {
    const app = make({ ...options, ...extra }), { port } = await app.start(0, '127.0.0.1')
    return { app, ask: async (/** @type {string} */ p) => { const r = await fetch(`http://127.0.0.1:${port}/stocks${p}`, { headers: { accept: 'text/html' } }); return { status: r.status, h: r.headers, body: await r.text() } } }
  }
  const off = await up({}), on = await up({ terminal: T })
  try {
    const made = await off.ask('/made-up'), gone = await off.ask(T.TERMINAL_PATH)
    check('off, the page is the 404 a made-up address is', gone.status === 404 && made.status === 404 && gone.body === made.body)
    const home = await off.ask('/')
    const folder = (home.body.match(/src="(tn\/[0-9a-f]{12}\/)terminal-next\.js"/) ?? [])[1] ?? ''
    const own = Object.keys(T.TERMINAL_FILES).map((n) => '/' + folder + n)

    const r = await on.ask(T.TERMINAL_PATH)
    check('on, the page is served under the site\'s own CSP', r.status === 200 && r.h.get('content-security-policy') === SECURITY_HEADERS['content-security-policy'], r.status)
    check('noindex, in the head and in the headers', r.body.includes('<meta name="robots" content="noindex">') && r.h.get('x-robots-tag') === 'noindex')
    const files = []
    for (const [n, [file, type]] of Object.entries(T.TERMINAL_FILES)) { const f = await off.ask('/' + folder + n); if (f.status !== 200 || f.h.get('content-type') !== type || f.h.get('x-robots-tag') !== 'noindex' || f.h.get('cache-control') !== 'public, max-age=31536000, immutable' || f.body !== fs.readFileSync(new URL(file, import.meta.url), 'utf8')) files.push(n) }
    check('each of its files is served as it is in the repository, at its version, with the switch off', folder !== '' && files.length === 0, files.join())
    const linked = [...r.body.matchAll(/(?:href|src)="(tn\/[^"]*)"/g)].map((m) => '/' + m[1])
    check('the files the page names are the files served', linked.length === 2 && linked.every((p) => own.includes(p)), linked.join())
    const named = []
    for (const p of ['/', '/now', '/token/EXA', '/scan', '/pricing', '/docs/', '/sitemap.xml', '/robots.txt', '/llms.txt', '/llms-full.txt', '/openapi.json', '/sw.js']) if (/terminal-next(?![.\w-])/.test((await on.ask(p)).body)) named.push(p)
    check('no page, map, list or service worker names the preview', named.length === 0, named.join())

    const data = JSON.parse((r.body.match(/<script type="application\/json" id="tn-data">([\s\S]*?)<\/script>/) ?? [])[1] ?? '{}')
    check('the rules\' and the facts\' words and the amount\'s bounds are the server\'s own', JSON.stringify(data.ruleWords) === JSON.stringify(RULE_WORDS) && JSON.stringify(data.factWords) === JSON.stringify(FACT_REASONS) && data.usdMin === USD_MIN && data.usdMax === USD_MAX)
    check('the two chains served, each with its issuer and its explorer', Object.keys(data.chains ?? {}).join() === 'base,robinhood' && data.chains.base.issuer === 'Coinbase' && data.chains.robinhood.issuer === 'Robinhood' && Object.values(data.chains).every((/** @type {any} */ c) => /^https:\/\//.test(c.token) && /^https:\/\//.test(c.explorer)), JSON.stringify(data.chains))
    const main = r.body.slice(r.body.indexOf('<main'), r.body.indexOf('</main>'))
    check('a program reads one heading with text, a live answer and labelled controls', (r.body.match(/<h1/g) ?? []).length === 1 && /<h1[^>]*>[^<]{10,}<\/h1>/.test(main) && /id="tn-out" tabindex="-1" aria-live="polite"/.test(main) && /<input[^>]*aria-label=/.test(main) && /<select[^>]*aria-label=/.test(main))
    check('no inline script, style or handler, which the CSP would stop', !/ style="| on[a-z]+="/.test(main) && [...r.body.matchAll(/<script([^>]*)>/g)].every((m) => /src=|application\/json/.test(m[1])))
    const js = Object.values(T.TERMINAL_FILES).map(([f]) => fs.readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n')
    check('no Shadow DOM, no HTML built from an answer, nothing kept in the browser, no wallet touched', !/attachShadow|innerHTML|insertAdjacentHTML|localStorage|sessionStorage|window\.ethereum|eth_/.test(js))
    // A regex a browser of the last few years cannot read stops the whole script (Safari before 16.4 has no lookbehind).
    check('no lookbehind in the page\'s scripts', !/\(\?<[=!]/.test(js))
    check('the service is never called a checker', !/checker/i.test(main) && !/['"`][^'"`\n]*\bchecker\b[^'"`\n]*['"`]/i.test(js))
  } finally { await off.app.stop(); await on.app.stop(); clean() }
}
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
