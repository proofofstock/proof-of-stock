// @ts-check
// apps/landing-hero-card.test.mjs: the evidence card beside the landing's headline (hero variant C, owner 23.12).
// It is the live $100 answer the page already holds, in seven short rows (apps/stocks-hero-card.mjs). What is held here:
//   - the page as written carries the card's short line, byte for byte, with no figure but the question's size;
//   - every number on the card is the answer's, and a field the answer lacks is said in words, never a zero or a tick;
//   - the card never says a swap was run or anything was signed: the example gives no wallet;
//   - every character is escaped, and only plain codes, hashes and symbols are shown;
//   - the server writes the card only from the answer it holds for the $100 example, and asks nobody for it;
//   - since the home cut (owner, 24.12): its link is a dry run on /demo, and the list's hash, the quote's block and the
//     daily exam sit in a closed "Proof" at its foot;
//   - past EXAMPLE_MAX_AGE_MS the server shows the short line again, and an open page marks the card stale (#746 review);
//   - under the checklist one line names the other chain's own issuer list we read too, with its count, only when that
//     list is held fresh; no second live answer on it (owner, 23.12: we are cross-chain).
// Every body here is synthetic.
//
// Run: node apps/landing-hero-card.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { heroCardHtml, withHeroCard, backWords, alsoLine, FALLBACK, HERO_SLOT } from './stocks-hero-card.mjs'
import { EXAMPLE, EXAMPLE_MAX_AGE_MS, EXAMPLE_TTL_MS } from './stocks-dry-run.mjs'
import { ledgerAnswer, LIST_SHA } from './landing-ledger.fixture.mjs'
import { createStocksWeb } from './stocks-web.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
/** @param {string} p */
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const html = read('./stocks-web/index.html'), css = read('./stocks-web/style.css'), server = read('./stocks-web.mjs'), mod = read('./stocks-hero-card.mjs')
/** @param {string} s */
const text = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, '\'').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
/** @param {string} c @param {string} dt */
const dd = (c, dt) => text((c.match(new RegExp(`<dt>${dt}</dt><dd>([\\s\\S]*?)</dd>`)) || ['', ''])[1])
/** The card's closed Proof, inside. @param {unknown} x */
const pr = (x) => (String(x).match(/<details class="ev-proof"><summary>Proof<\/summary><p>([\s\S]*?)<\/p><\/details>/) || [])[1]
/** @param {Record<string, unknown>} [o] */
const body = (o = {}) => ledgerAnswer({ generated_at: '2030-01-02T03:04:05.000Z', ...o })
// The card never claims what the example does not do: no swap run, nothing signed (the foot's "unsigned" is what a
// wallet would add), no trade made.
const CLAIMS = /\b(?:was|were|is being) (?:dry-)?run\b|\bdry-ran\b|\bsimulated\b|(?<!un)signed\b|\bexecuted\b|\bbought\b|\bguarantee|\bsafe\b/i

console.log('the page as written')
{
  const hero = (html.match(/<header class="hero">[\s\S]*?<\/header>/) || [''])[0]
  const slot = (html.match(HERO_SLOT) || [''])[0]
  check('the hero carries the card\'s short line, once, byte for byte: one source for both', slot === FALLBACK && html.split('<!--hero-ev-->').length === 2 && hero.includes(slot))
  check('...beside the headline: the text column, then the card, in one grid', /<div class="hero-grid">\s*<div class="hero-main">[\s\S]*<h1 class="headline">[\s\S]*<\/div>\s*<!--hero-ev-->/.test(hero))
  check('...with no figure but the question\'s size, and a line that says no answer is on the page', !/\d/.test(text(FALLBACK).replace(`$${EXAMPLE.usd}`, '')) && /no live answer on the page right now/.test(FALLBACK) && EXAMPLE.usd === 100 && EXAMPLE.token === 'NVDAc' && EXAMPLE.chain === 'base')
  // The whole answer further down left with the home cut (owner, 24.12): the link is a dry run, on /demo.
  check('...and its one link is "See a dry run", to /demo', JSON.stringify([...FALLBACK.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map((m) => [m[1], m[2]])) === '[["demo","See a dry run"]]' && /if \(sub === '\/demo'\) \{/.test(server))
  check('...claiming nothing: no run, no signature, no trade', !CLAIMS.test(text(FALLBACK)))
  check('the headline is unchanged, and the old paragraph under it is gone', /<h1 class="headline">The pre-trade layer for AI agents <em>buying tokenized stocks\.<\/em><\/h1>/.test(hero) && !/Proof in every answer/.test(hero) && !/class="lede"/.test(hero))
  check('the two buttons: connect your agent, and check a token in Telegram', /<p class="hero-go"><a class="hero-cta" id="hero-cta" href="#mcp">Connect your agent<span[^>]*><\/span><\/a><a class="hero-tg" href="https:\/\/t\.me\/ProofofStockBot"[^>]*aria-label="Check a token in Telegram">/.test(hero))
}

console.log('the card from an answer')
{
  const c = heroCardHtml(body()) || ''
  check('an answer gives a card with its time, in the same slot', c.startsWith('<!--hero-ev--><aside class="ev" id="hero-ev"') && c.endsWith('</aside><!--/hero-ev-->') && /<time datetime="2030-01-02T03:04:05\.000Z">2030-01-02 03:04 UTC<\/time>/.test(c))
  // The home cut (owner, 24.12): the hash and the block went under a closed "Proof" at the card's foot.
  check('the rows, in order: issuer list, you get, your fill, sell straight back, size fits', JSON.stringify([...c.matchAll(/<dt>([^<]+)<\/dt>/g)].map((m) => m[1])) === JSON.stringify(['Issuer list', 'You get', 'Your fill', 'Sell straight back', 'Size fits']))
  check('the issuer list: whose, and no hash in the row', dd(c, 'Issuer list') === '✓ Coinbase', dd(c, 'Issuer list'))
  check('what you get and your fill are the answer\'s, the fill against the issuer\'s price', dd(c, 'You get') === '0.4567 NVDAc' && dd(c, 'Your fill') === '$218.96 · +0.67% vs $217.50', dd(c, 'You get') + ' | ' + dd(c, 'Your fill'))
  check('the sell-back in dollars and in plain words', dd(c, 'Sell straight back') === '$99.42 · you\'d lose 58¢', dd(c, 'Sell straight back'))
  check('the size: how far it fits, as the probe found it', dd(c, 'Size fits') === '✓ up to at least $3,200', dd(c, 'Size fits'))
  check('the proof, closed, last in the card: the issuer list\'s whole hash and the block the quote was read at', pr(c) === `Issuer list sha256 <code>${LIST_SHA}</code> · price at block 4242001` && /<\/p><details class="ev-proof">[\s\S]*<\/details><\/aside><!--\/hero-ev-->$/.test(c) && !/<details class="ev-proof" open/.test(c), pr(c))
  const withExam = heroCardHtml(body(), { exam: true }) || ''
  check('...and, where the server reads the daily exam, a link to its reports, hidden until app.js writes a fresh figure in', pr(withExam) === `Issuer list sha256 <code>${LIST_SHA}</code> · price at block 4242001<span class="ev-exam" hidden> · <a href="https://github.com/proofofstock/proof-of-stock/tree/exam" target="_blank" rel="noopener noreferrer">daily public exam <span class="ev-exam-n"></span></a></span>` && !/ev-exam/.test(c), pr(withExam))
  check('one line sums it up, and the card says it gave no wallet', /<p class="ev-verdict">[^\n]*The issuer&#39;s token, and \$100 fits<\/p>/.test(c) && /quotes for this size · no wallet given/.test(c))
  check('it claims no run and no signature: a wallet would add the dry run, unsigned', !CLAIMS.test(text(c)) && /Add a wallet address and the very swap is dry-run, unsigned\./.test(c))
  check('every mark is hidden from a screen reader, the words beside it speak', [...c.matchAll(/<span class="ev-(?:ok|no|some)"([^>]*)>/g)].every((m) => m[1] === ' aria-hidden="true"'))
  check('the same body gives the same card', heroCardHtml(body()) === c)
}

console.log('a field the answer lacks is said, never shown as a zero or a tick')
{
  const nq = heroCardHtml(body({ quote: { result: 'unknown', reason: 'timed_out' }, sell_back: null, sizes: null })) || ''
  check('no quote: what you get, the fill and the size are words, and no figure is made up', dd(nq, 'You get') === 'no quote for this size' && dd(nq, 'Your fill') === 'no price for this size' && dd(nq, 'Size fits') === 'not judged here' && dd(nq, 'Sell straight back') === 'not available' && !/\$0|✓ up/.test(text(nq)))
  check('...the proof falls back to the list\'s hash, and the sum-up does not say it fits', pr(nq) === `Issuer list sha256 <code>${LIST_SHA}</code>` && /ev-verdict-warn/.test(nq) && !/fits<\/p>/.test(nq), pr(nq))
  const nb = heroCardHtml(body({ quote: { ...ledgerAnswer().quote, block: { number: 5 } }, sell_back: { ...ledgerAnswer().sell_back, block: { number: 6 } } })) || ''
  check('a block named by its number alone is no block: the proof is the list\'s hash', pr(nb) === `Issuer list sha256 <code>${LIST_SHA}</code>`, pr(nb))
  check('...and an answer with neither says so, never an empty proof', pr(heroCardHtml(body({ verdict: { listed: false, symbol: 'NVDAc', list_proof: null }, quote: { result: 'unknown', reason: 'timed_out' }, sell_back: null })) || '') === 'no proof in this answer')
  const nl = heroCardHtml(body({ verdict: { listed: false, symbol: 'NVDAc', list_proof: null } })) || ''
  check('not listed: a cross, said against whose list, never a tick', dd(nl, 'Issuer list') === '✗ not on Coinbase\'s list' && /ev-verdict-bad/.test(nl) && !/<p class="ev-verdict">/.test(nl))
  const buyOnly = heroCardHtml(body({ quote: { ...ledgerAnswer().quote, exit_measured: false } })) || ''
  check('a fit on the buy alone is never a plain tick', dd(buyOnly, 'Size fits') === '~ by the buy alone' && !/<p class="ev-verdict">/.test(buyOnly))
  const unfit = heroCardHtml(body({ quote: { ...ledgerAnswer().quote, fit: false } })) || ''
  check('a size that does not fit is a cross, and the sum-up says so', dd(unfit, 'Size fits') === '✗ not at $100' && /does not fit right now/.test(unfit))
  check('what is not an answer gives no card', [null, undefined, {}, { generated_at: 'never' }].every((b) => heroCardHtml(/** @type {any} */ (b)) === null))
  check('the sell-back said honestly: a loss, a gain, under a cent, or even', backWords(100, 99.42) === 'you\'d lose 58¢' && backWords(100, 98.5) === 'you\'d lose $1.50' && backWords(100, 100.2) === 'you\'d get 20¢ more' && backWords(100, 99.999) === 'you\'d lose less than 1¢' && backWords(100, 100) === 'you\'d get back what you paid')
}

console.log('every character is escaped')
{
  const x = heroCardHtml(body({ generated_at: '2030-01-02T03:04:05.000Z', verdict: { listed: true, symbol: '<b>NV</b>', list_proof: { issuer: '<i>x</i>', addresses_sha256: '"><script>' } } })) || ''
  check('a symbol, an issuer or a hash that is not plain is not shown at all', x && !/<script|<b>NV|<i>x|&lt;b&gt;|&lt;i&gt;/.test(x) && dd(x, 'You get').endsWith(' NVDAc') && dd(x, 'Issuer list') === '✓ Coinbase', dd(x, 'Issuer list'))
  check('a dollar sign in the card is only a dollar sign', withHeroCard('<!--hero-ev-->x<!--/hero-ev-->', '<!--hero-ev-->$& $1<!--/hero-ev-->') === '<!--hero-ev-->$& $1<!--/hero-ev-->')
  check('without a card the page keeps its short line', withHeroCard(html, null) === html)
}

console.log('its chain, and when it stops being live')
{
  const c = heroCardHtml(body()) || '', rh = heroCardHtml(body({ chain: 'robinhood' })) || '', odd = heroCardHtml(body({ chain: '<b>x' })) || ''
  check('the chain is the answer\'s, by its name: Base, or Robinhood Chain; an unknown one reads as the example\'s own', /<p class="ev-q">\$100 of NVDAc on Base</.test(c) && /<p class="ev-q">\$100 of NVDAc on Robinhood Chain</.test(rh) && /aria-label="The \$100 answer: \$100 of NVDAc on Robinhood Chain"/.test(rh) && /<p class="ev-q">\$100 of NVDAc on Base</.test(odd) && !odd.includes('<b>x'), (rh.match(/<p class="ev-q">[^<]*/) || [''])[0])
  check('the card carries the time it stops being live: answered plus EXAMPLE_MAX_AGE_MS, where the server drops it', c.includes(`data-stale="${new Date(Date.parse('2030-01-02T03:04:05.000Z') + EXAMPLE_MAX_AGE_MS).toISOString()}"`) && EXAMPLE_MAX_AGE_MS > EXAMPLE_TTL_MS)
  check('its name for a screen reader never says live, since the card may be stale; the visible label says which', /<aside class="ev" id="hero-ev" data-stale="[^"]+" aria-label="The \$100 answer: \$100 of NVDAc on Base">/.test(c) && !/aria-label="[^"]*\blive\b/i.test(c) && !/aria-label="[^"]*\blive\b/i.test(rh), (c.match(/aria-label="[^"]*"/) || [''])[0])
  check('...and both its labels: "Live answer", and "Earlier answer" for when it is stale', /<div class="ev-top"><span class="ev-live">Live answer<\/span><span class="ev-old">Earlier answer<\/span><time /.test(c))
  check('stale, it is no longer called live, and it dims: by the sheet alone', /^\.ev-old \{ display: none; \}$/m.test(css) && /^\.ev\.ev-stale \.ev-live \{ display: none; \}$/m.test(css) && /^\.ev\.ev-stale \.ev-old \{ display: inline; \}$/m.test(css) && /^\.ev\.ev-stale \{ opacity: 0\.6; \}$/m.test(css))
}

console.log('the other chain, read too')
{
  const lists = [{ chain: 'base', issuer: 'coinbase', records: 400 }, { chain: 'base', issuer: 'dinari', records: 300 }, { chain: 'robinhood', issuer: 'robinhood', records: 1234 }, { chain: 'robinhood', issuer: 'ondo', records: 90 }]
  const c = heroCardHtml(body(), { also: lists }) || ''
  check('under the checklist: "Robinhood Chain: Robinhood\'s list read too", with that list\'s own count, and only it', text(alsoLine(lists, 'base')) === 'Robinhood Chain: Robinhood\'s list read too · 1,234 tokens' && /<\/dl><p class="ev-also">/.test(c) && (c.match(/class="ev-also"/g) || []).length === 1)
  check('a list not held fresh, read with an error or empty gives no line, never a count we did not read', ['', null].includes(alsoLine([{ chain: 'robinhood', issuer: 'robinhood', records: null }], 'base') || null) && alsoLine([{ chain: 'robinhood', issuer: 'robinhood', records: 9, error: 'last read failed' }], 'base') === '' && alsoLine([{ chain: 'robinhood', issuer: 'robinhood', records: 0 }], 'base') === '' && alsoLine(null, 'base') === '' && !(heroCardHtml(body()) || '').includes('ev-also'))
  check('the answer\'s own chain is never named as "read too", and a co-issuer list is not the chain\'s own', alsoLine(lists, 'robinhood').includes('Base: Coinbase') && !alsoLine(lists, 'base').includes('Base:') && !alsoLine(lists, 'robinhood').includes('Robinhood Chain:') && !alsoLine(lists, 'robinhood').includes('Dinari') && !alsoLine(lists, 'base').includes('Ondo'))
  check('while the landing hides Robinhood Chain (no-rh), the card is given no other chain\'s list, so no "read too" line names it', /const hideRh = String\(static_\['\/'\]\.body\)\.includes\('<body class="no-rh">'\)/.test(server) && /\{ also: hideRh \? null : issuerLists\(\), exam: examOn \}/.test(server) && /const examOn = Boolean\(sourceUrl\) && examOpts\.url !== null\n/.test(server) && !(heroCardHtml(body(), { also: null }) || '').includes('ev-also'))
  check('no second live answer: the line holds no price, fill or block', !/\$|block|fill/i.test(text(alsoLine(lists, 'base'))))
  // Lead, 23.12: a quiet second line starts on its own line, so its leading dot would hang there alone: heard and
  // copied, never seen.
  const seps = (c.match(/<em><span class="ev-sep">· <\/span>/g) || []).length
  // (the hash left the row for the Proof with the home cut, 24.12, so three such lines are left)
  check('no second line in the card starts with a dot you can see: the fill\'s premium, the sell-back\'s loss and the list count each keep it hidden', seps === 3 && !/<em>·/.test(c) && /^\.ev-sep \{ position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset\(50%\);/m.test(css) && /^\.ev-also em \{ display: block;/m.test(css), String(seps))
}

console.log('the sheet')
{
  const used = [...new Set([...(heroCardHtml(body()) || '').concat(FALLBACK, heroCardHtml(body({ verdict: { listed: false } })) || '').matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)))]
  check('every class the card uses is styled', used.every((k) => css.includes('.' + k)), used.filter((k) => !css.includes('.' + k)).join())
  check('one column on a phone, the card beside the text from 1000px', /\.hero-grid \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/.test(css) && /@media \(min-width: 1000px\) \{ \.hero-grid \{ grid-template-columns: minmax\(0, 1fr\) minmax\(0, 350px\);/.test(css) && /@media \(min-width: 1200px\) \{ \.hero-grid \{ grid-template-columns: minmax\(0, 1fr\) minmax\(0, 390px\);/.test(css))
  const own = css.split('\n').filter((l) => /^\.ev\b|^\.hero-grid|^ {2}\.ev\b/.test(l)).join('\n')
  // The home cut (owner, 24.12): the comparison's motion is the card's now. The sheet moves only its Live dot (stopped
  // under reduced motion); its rows' appearance is motion.js's (apps/landing-ledger-motion.test.mjs).
  const moving = own.split('\n').filter((l) => /animation|transition/.test(l))
  check('its colours are the theme\'s, and the sheet moves only its Live dot, which stops under reduced motion', own.length > 400 && !/#[0-9a-f]{3,8}\b|rgba?\(/i.test(own) && moving.length === 1 && /^\.ev-live::before \{[^}]*animation: cmp-pulse 2s ease-in-out infinite;/.test(moving[0]) && css.includes('\n@media (prefers-reduced-motion: reduce) { .ev-live::before { animation: none; } }\n') && !/transition/.test(own), moving.join(' | '))
}

console.log('the server writes it from the answer it holds, and asks nobody for it')
{
  check('the card is built only from the body the held $100 block was made from', /return held && exampleBody && exampleBody\.html === held \? heroCardHtml\(exampleBody\.body, \{ also: hideRh \? null : issuerLists\(\), exam: examOn \}\) : null/.test(server) && /if \(r && r\.status === 200\) exampleBody = \{ body: r\.body, html: exampleHtml\(r\.body\) \}/.test(server))
  check('the module fetches nothing and imports no client of anyone', !/fetch\(|import\(|from '\.\/(?:simulate|stocks-simulate|evm)|node:/.test(mod.replace(/^\s*\/\/.*$/gm, '')))
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-card-'))
  let asks = 0
  /** @param {boolean} on */
  const page = async (on) => {
    const app = createStocksWeb({ listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null,
      example: { enabled: on, run: async () => { asks++; return { status: 200, body: body({ generated_at: new Date().toISOString() }) } } } })
    const { port } = /** @type {{ port: number }} */ (await app.start(0, '127.0.0.1'))
    try {
      const get = async () => (await fetch(`http://127.0.0.1:${port}/stocks/`)).text()
      await get()
      await new Promise((r) => setTimeout(r, 150))
      return [await get(), await get()]
    } finally { await app.stop() }
  }
  const [on1, on2] = await page(true)
  // With no exam source on this server (exam.url null), its Proof names no exam.
  check('with the example on, the hero shows the card from the held answer, once, and the comparison below is the short one from the same answer', on1.split('id="hero-ev"').length === 2 && /<aside class="ev" id="hero-ev"/.test(on1) && /<details class="ev-proof"><summary>Proof<\/summary><p>[^<]*<code>[0-9a-f]{64}<\/code> · price at block 4242001<\/p><\/details>/.test(on1) && on1.split('id="dry-live"').length === 2 && /<div class="cmp-sim cmp-short" id="dry-live">[\s\S]*?<span class="cmp-live">Live<\/span>/.test(on1) && !on1.includes('cmp-more') && !/ev-exam/.test(on1), (on1.match(/<details class="ev-proof">[\s\S]*?<\/details>/) || [''])[0])
  check('...and page views ask nothing more: one ask for every view', asks === 1 && on2 === on1, String(asks))
  const [off] = await page(false)
  check('with it off, the hero keeps its short line', off.includes(FALLBACK) && asks === 1)
  // The clock moved past EXAMPLE_MAX_AGE_MS with no fresher answer held: the server shows the short line again.
  {
    let t = Date.parse('2030-01-02T03:00:00.000Z'), fail = false
    const app = createStocksWeb({ listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, now: () => t,
      example: { enabled: true, run: async () => (fail ? { status: 503, body: {} } : { status: 200, body: body({ generated_at: new Date(t).toISOString() }) }) } })
    const { port } = /** @type {{ port: number }} */ (await app.start(0, '127.0.0.1'))
    try {
      const get = async () => (await fetch(`http://127.0.0.1:${port}/stocks/`)).text()
      await get(); await new Promise((r) => setTimeout(r, 150))
      const fresh = await get()
      fail = true
      t += EXAMPLE_MAX_AGE_MS - 60e3
      const late = await get()
      t += 2 * 60e3
      const old = await get(); await new Promise((r) => setTimeout(r, 150))
      const after = await get()
      check('with the clock moved: the card while the answer is younger than EXAMPLE_MAX_AGE_MS', /<aside class="ev" id="hero-ev"/.test(fresh) && /<aside class="ev" id="hero-ev"/.test(late))
      check('...and past it, with no fresher answer, the short line again, on every view', old.includes(FALLBACK) && after.includes(FALLBACK) && !/<aside class="ev" id="hero-ev"/.test(old + after))
    } finally { await app.stop() }
  }
  fs.rmSync(empty, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
