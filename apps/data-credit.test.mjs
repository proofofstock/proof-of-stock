// @ts-check
// apps/data-credit.test.mjs: GeckoTerminal's terms: the pages that show pool numbers it may be a source of (the home
// page's tape and terminal, the preview terminal, /now and the /token pages) credit it, visibly and with a link. CoinGecko is a source of no
// number there, so it is not named. Which views of the preview show the line is terminal-next-browser.test.mjs's.
// Run: node apps/data-credit.test.mjs
import fs from 'node:fs'
import { nowPage } from './stocks-now-page.mjs'
import { tokenPage } from './stocks-token-page.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { loadTerminal } from './stocks-terminal-switch.mjs'
import { compareWorld, RUNS_TYPESCRIPT } from './compare.fixture.mjs'
import { tapeHtml } from './stocks-home-blocks.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const CREDIT = /<p class="(data-credit|tn-credit)"[^>]*>On-chain data provided by <a [^>]*href="https:\/\/www\.geckoterminal\.com\/"[^>]*>GeckoTerminal<\/a><\/p>/
/** The smallest font size the class's own rules give it, in px. @param {string} file @param {string} cls */
const sizeOf = (file, cls) => {
  const css = fs.readFileSync(new URL('./stocks-web/' + file, import.meta.url), 'utf8')
  const steps = Object.fromEntries([...fs.readFileSync(new URL('./stocks-web/style.css', import.meta.url), 'utf8').matchAll(/(--fs-[\w-]+):\s*([\d.]+)rem;/g)].map((m) => [m[1], parseFloat(m[2]) * 16]))
  const sizes = [...css.matchAll(new RegExp(`\\.${cls}\\b[^{}]*\\{([^}]*)\\}`, 'g'))].flatMap((m) => /font-size:\s*var\((--fs-[\w-]+)\)/.exec(m[1])?.slice(1).map((n) => steps[n] ?? 0) ?? [])
  return sizes.length ? Math.min(...sizes) : 0
}
check('both credits are 11px or larger', sizeOf('style.css', 'data-credit') >= 11 && sizeOf('terminal-next.css', 'tn-credit') >= 11, `${sizeOf('style.css', 'data-credit')} ${sizeOf('terminal-next.css', 'tn-credit')}`)

// The terminal's line is in its frame and stays: no view, state or rule takes it away (which views were seen with it in a
// browser is terminal-next-browser.test.mjs's). The price tape carries its own, right under the band, wherever it stands.
const text = (/** @type {string} */ f) => fs.readFileSync(new URL('./stocks-web/' + f, import.meta.url), 'utf8')
const scripts = ['terminal-next.js', 'terminal-next-ask.js', 'terminal-next-dom.js', 'terminal-next-more.js'].map(text).join('\n')
check('no script of the terminal touches its credit', !scripts.includes('tn-credit'))
check('no rule of its stylesheet hides it', ![...text('terminal-next.css').matchAll(/\.tn-credit\b[^{}]*\{([^}]*)\}/g)].some((m) => /display:\s*none|visibility:\s*hidden|opacity:\s*0\b/.test(m[1])))
const TAPE_CREDIT = /<div class="tape(?: tape-none)?" [\s\S]*?<\/div><\/div><\/div><p class="tape-src">Price data: <a href="https:\/\/www\.geckoterminal\.com\/"[^>]*>GeckoTerminal<\/a><\/p><!--\/tape-->/
const priced = tapeHtml([{ chain: 'base', symbol: 'EXAc', address: '0x' + 'a1'.repeat(20), premium: 0.01, old: false }])
check('the price tape carries the credit, with prices and as the page is written without them', TAPE_CREDIT.test(priced) && TAPE_CREDIT.test(tapeHtml([])) && TAPE_CREDIT.test(text('index.html')))
const style = text('style.css')
check('...shown with every price, 11px or larger: only a band with no price has none', sizeOf('style.css', 'tape-src') >= 11 && [...style.matchAll(/([^{}\n]*\.tape-src\b[^{}]*)\{([^}]*)\}/g)].filter((m) => /display:\s*none|visibility:\s*hidden/.test(m[2])).map((m) => m[1].trim()).join() === '.tape-none + .tape-src', String(sizeOf('style.css', 'tape-src')))

// A page with no pool number carries no credit.
const emptyNow = nowPage(/** @type {any} */ ({ chains: { base: { rows: [] } }, market: { session: 'regular' }, now: 0, assets: {} }))
const emptyToken = tokenPage(/** @type {any} */ ({ ticker: 'NONE', versions: [], lookalikes: { items: [], unavailable: [] }, faq: [], dataAt: 0, now: 0, assets: {} }))
check('/now and a token page with no pool number name no source of one', !CREDIT.test(emptyNow) && !CREDIT.test(emptyToken))

if (RUNS_TYPESCRIPT) {
  const { options, clean } = compareWorld()
  const make = /** @type {(o: any) => any} */ (createStocksWeb)
  const app = make({ ...options, terminal: await loadTerminal({ STP_TERMINAL_NEXT: '1' }) })
  const { port } = await app.start(0, '127.0.0.1')
  try {
    for (const [name, path] of [['the home page', '/'], ['the preview terminal', '/terminal-next'], ['/now', '/now'], ['a token page', '/token/EXA']]) {
      const html = await (await fetch(`http://127.0.0.1:${port}/stocks${path}`)).text()
      check(`${name} credits GeckoTerminal with a link`, CREDIT.test(html))
      if (path === '/') check(`${name}'s price tape is served with its credit`, TAPE_CREDIT.test(html))
      check(`${name} names no CoinGecko price data`, !/Price data by CoinGecko/.test(html))
    }
  } finally { await app.stop(); clean() }
}
console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
