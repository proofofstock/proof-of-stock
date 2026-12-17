// apps/landing-dry-run.test.mjs: the landing's positioning line ("... We dry-run the trade before you sign it."), the
// side-by-side of a typical token checker and a trade simulation with its picture page, and the section "What
// a real dry run means" (owner, 08.12). Each sentence on the page is held here to the code it describes, so the page
// cannot outgrow the service: what is pinned to a block and what is not, what the dry run overrides and reads back,
// that nothing is signed or sent, and that "run" never means a trade made for the reader. The live card is one real
// answer the server asks of itself (apps/stocks-dry-run.mjs): at most one ask per ten minutes, never from a page view's
// own time, never with a wallet, shown as answered, and not at all once it is old. Every body here is synthetic.
//
// Run: node apps/landing-dry-run.test.mjs
import fs from 'node:fs'
import { exampleHtml, ledgerHtml, roundTripWords, withExample, cardPage, createExample, EXAMPLE, EXAMPLE_CLIENT, EXAMPLE_TTL_MS, EXAMPLE_MAX_AGE_MS, EXAMPLE_SLOT } from './stocks-dry-run.mjs'
import { ledgerAnswer, BUY_HASH, SELL_HASH, LIST_SHA } from './landing-ledger.fixture.mjs'
import { SITE_HEADLINE, SITE_TAGLINE, SITE_DESCRIPTION, HOME_DESCRIPTION } from '../evm/core/stocks/page-meta.mjs'
import { parseInput, blockOf, QUOTE_TTL_S, SIMULATE_UNITS, assemble } from '../evm/core/stocks/simulate.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const html = read('./stocks-web/index.html'), css = read('./stocks-web/style.css'), server = read('./stocks-web.mjs')
const aero = read('./simulate/quote-aerodrome.mjs'), kyber = read('./simulate/quote-kyberswap.mjs'), sim = read('./simulate/sim-evm.mjs'), runner = read('./stocks-simulate.mjs')
const proof = read('../evm/core/stocks/list-proof.mjs'), legal = read('../docs/legal.md'), docsHome = read('./stocks-docs.mjs')
const code = (s) => s.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
// The section as served also carries, since the home cuts (16.12), the steps of what we check in a closed expander and the
// one line each on how it works and on the seal: each is held by its own tests, so the rules below are the dry run's own, read without them.
const section = (html.match(/ {2}<section class="dry sec" id="dry-run"[\s\S]*?\n {2}<\/section>\n/) || [''])[0]
const checksMore = (section.match(/\n {4}<details class="cmp-more cmp-checks" id="checks">[\s\S]*?\n {4}<\/details>/) || [''])[0]
const howLine = (section.match(/\n {4}<p class="how-line">[^\n]*<\/p>/) || [''])[0]
const sealLine = (section.match(/\n {4}<p class="seal-line" id="seal">[^\n]*<\/p>/) || [''])[0]
const block = section.replace(checksMore, '').replace(howLine, '').replace(sealLine, '')
const hero = (html.match(/<p class="hero-run">[\s\S]*?<\/p>/) || [''])[0]
const text = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const says = (s) => text(block).includes(s)
const cmpOf = (s) => (s.match(/<!--cmp-->[\s\S]*?<!--\/cmp-->/) || [''])[0]

console.log('the line in the hero')
check('the headline says what it is, once, and the h1 is that sentence (owner, 09.12)', (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/g) || []).length === 1 && text((html.match(/<h1 class="headline">([\s\S]*?)<\/h1>/) || [])[1] || '').trim() === SITE_HEADLINE && SITE_HEADLINE === 'The pre-trade layer for AI agents buying tokenized stocks.')
check('the old question is the one the agent asks in the hero card, and the main button is "Connect your agent" to the setup', /<span class="wire-title" aria-hidden="true">Is this stock token the real one\?<\/span>/.test(html) && /aria-label="Is this stock token the real one\? /.test(html) && /<a class="hero-cta" href="#mcp">Connect your agent</.test(html) && html.indexOf('class="hero-cta"') < html.indexOf('class="wire"') && !html.includes('Others tell you what a token is'))
check('the positioning line is there once, right under the headline and above the lede, and says dry-run: never "we run the trade" alone', hero && html.split('<p class="hero-run">').length === 2 && hero.includes('<b>' + SITE_TAGLINE + '</b>') && /<\/h1><\/div>\n {4}<p class="hero-run">[^\n]*<\/p>\n {4}<p class="lede">/.test(html) && SITE_TAGLINE === 'We prove the token, quote your size, dry-run the swap and hold your limits, before anything is signed.')
check('the same words open the page description (cut to 160 characters, as written in the file), the app description and the first line of llms.txt', SITE_DESCRIPTION.startsWith(SITE_HEADLINE + ' ' + SITE_TAGLINE + ' ') && HOME_DESCRIPTION.startsWith(SITE_HEADLINE + ' We prove the token, quote your size, dry-run the swap and hold your limits') && HOME_DESCRIPTION.length <= 160 && html.includes('<meta name="description" content="' + HOME_DESCRIPTION + '">') && /`> \$\{SITE_HEADLINE\} \$\{SITE_TAGLINE\} Tokenized stocks/.test(server) && !/['"<>&]/.test(SITE_DESCRIPTION))
check('under it, one short line, not paragraphs (owner, 09.12): proof in every answer, the list by its hash, the pool at a pinned block, a buy never signed', hero === '<p class="hero-run"><b>' + SITE_TAGLINE + '</b></p>' && (html.match(/<p class="lede">([^<]*)<\/p>/) || [])[1] === 'Proof in every answer: the issuer\'s own list by its hash, the pool\'s quote at a pinned block, a buy simulated unsigned.' && html.split('<p class="lede">').length === 2)
check('the eyebrow is one short line that names no chain the page hides: Robinhood Chain only where the page shows it, and no second "Base" beside the footer\'s', /<p class="kicker">RWA: tokenized stocks · Base<span class="rh-only"> · Robinhood Chain<\/span><\/p>/.test(html) && /\.no-rh \.rh-only \{ display: none !important; \}/.test(css) && !/<p class="kicker">[^\n]*Built on Base/.test(html))
check('nowhere does the page say it trades, buys or executes for the reader', !/\bwe (?:run|execute|place|make) your (?:trade|order|swap)\b|\bwe (?:buy|trade|swap) for you\b/i.test(text(html)))
// Since the Buy skill (owner, 08.12): our servers never trade for you, and the site, its API and its MCP tools enable no trading.
check('the docs still promise our servers will never trade for you, and the legal page that the site and its tools enable no trading', docsHome.includes('Our servers never trade for you or touch your money.') && /The site, its API and its MCP tools enable no\s+trading/.test(legal) &&/signs, sends and returns no transaction/.test(legal))

console.log('the section on the page')
check('there is one, after how it works and the terminal and before the look-alikes, with what we check folded in it, a link to how it works and the seal in one line each', section && checksMore && howLine && sealLine && html.split('<section class="dry sec"').length === 2 && html.indexOf('<section class="flow sec"') > 0 && html.indexOf('<section class="flow sec"') < html.indexOf('id="terminal"') && html.indexOf('id="terminal"') > 0 && html.indexOf('</main>') < html.indexOf(section) && /^\n {2}<section class="board sec"/.test(html.slice(html.indexOf(section) + section.length)) && html.split('<section class="checks"').length === 2 && section.includes('<section class="checks"') && /<summary>What we check, step by step<\/summary>/.test(checksMore))
check('it needs nothing the CSP forbids, and fetches nothing', !/<script|<style|\sstyle=|\son[a-z]+=|https?:|\/\/[a-z]|<img|url\(/i.test(block.replace(/<!--[\s\S]*?-->/g, '')))
check('every class it uses is styled', [...new Set([...(block + hero).matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)))].filter((c) => /^dry|^hero-run|^cmp/.test(c)).every((c) => css.includes('.' + c)))
const unasked = text(block).replaceAll('$100', '').replaceAll('&#8212;', '') + text(hero)
check('no figure in it but the size the question names: nothing that could be read as a measurement', !/\d/.test(unasked) && text(block).split('$100').length === 3, (unasked.match(/\S*\d\S*/) || [''])[0])
check('it names the venues it asks and no other service', [...new Set((text(block) + text(hero)).match(/\b[A-Z][a-z]+[A-Z][A-Za-z]+\b/g) || [])].sort().join() === 'KyberSwap', [...new Set((text(block) + text(hero)).match(/\b[A-Z][a-z]+[A-Z][A-Za-z]+\b/g) || [])].join())
// Since 11.12 the section is one short loop (owner: "understood in two or three seconds"): the buy, the run on chain, and
// the two ways it ends. What the four points and the table said stays in one expander, word for word where it is held to
// the code below.
check('one line on top, then the loop: the agent\'s buy, the run on chain, "would fill" or "would revert", as a list a reader without the motion still reads',
  /<h3 id="dry-title">Before your agent signs, we run the exact swap on chain, and show if it would fail\.<\/h3>/.test(block) && /<ol class="dry-anim" aria-label="[^"]+">/.test(block)
  && (block.match(/<li class="dry-step /g) || []).length === 3 && (block.match(/<li class="dry-wire" aria-hidden="true">/g) || []).length === 2
  && /Your agent's buy[\s\S]*Dry run on chain[\s\S]*Would fill[\s\S]*Would revert/.test(text(block)))
check('no grid of cards and no table any more: the details are one closed expander, and the receipt link stays',
  !/<table|dry-points|dry-proof/.test(block.replace(cmpOf(block), '')) && (block.replace(cmpOf(block), '').match(/<details /g) || []).length === 1 && /<details class="dry-more dry-how"><summary>How it works<\/summary>/.test(block)
  && /<p class="dry-foot"><b>Never signed, never sent\.<\/b>[^\n]*<a class="inline-link" href="docs\/how-to\/keep-a-receipt\.md">Keep a receipt<\/a><\/p>/.test(block))
check('"would revert" names only what the run stops on, and the line under the loop promises a block only for a read on chain',
  says('token paused, or wallet refused') && says('a pause or a refused wallet stops the dry run') && says('Proof in every answer: the issuer list\'s hash and, for a read on chain, the block\'s number and hash'))
check('its links stay on this site and the pages exist', [...block.matchAll(/href="([^"]*)"/g)].length > 0 && [...block.matchAll(/href="([^"]*)"/g)].every((m) => /^docs\/[a-z0-9/-]+\.md$/.test(m[1]) && fs.existsSync(new URL('../' + m[1], import.meta.url))))
check('a phone gets the loop as a column, the dot running down instead of across', /@media \(max-width: 860px\) \{\n {2}\.dry-anim \{ grid-template-columns: 1fr;[\s\S]*?\.dry-anim \.dry-dot \{ animation-name: dry-down; \} \.dry-anim \.dry-dot-2 \{ animation-name: dry-down-2; \}/.test(css))
{
  const own = css.split('\n').filter((l) => /^\.dry|^\.hero-run|^ {2}\.dry/.test(l)).join('\n')
  check('its colours are the theme\'s', own.length > 800 && !/#[0-9a-f]{3,8}\b|rgba?\(/i.test(own))
  const frames = [...css.matchAll(/^@keyframes (dry-[\w-]+) \{([^\n]*)\}$/gm)]
  const props = [...new Set(frames.flatMap((m) => [...m[2].matchAll(/([a-z-]+):/g)].map((x) => x[1])))]
  const named = [...css.matchAll(/animation(?:-name)?: (dry-[\w-]+)/g)].map((m) => m[1])
  check('its loop moves only transform and opacity, and every animation it names has its frames', frames.length === 7 && props.every((p) => p === 'transform' || p === 'opacity') && named.length >= 7 && named.every((n) => frames.some((f) => f[1] === n)) && !/transition/.test(own), props.join())
  check('under reduced motion nothing in it moves, and it stands on its last frame: both ends lit, no dot', /@media \(prefers-reduced-motion: reduce\) \{ \.dry-anim \.dry-dot, \.dry-anim \.dry-dot-2, \.dry-step-run \.dry-ico::after, \.dry-out-ok, \.dry-out-no \{ animation: none; \} \.dry-dot \{ opacity: 0; \} \.dry-out-ok, \.dry-out-no \{ opacity: 1; \} \}/.test(css))
}

console.log('each sentence, against the code')
check('"Aerodrome\'s own quoter contract is called on chain, pinned to one block": the read is pinned by the head\'s hash',
  says('Aerodrome\'s own quoter contract is called on chain, pinned to one block') && /tag = \{ blockHash: String\(head\.hash\)\.toLowerCase\(\), requireCanonical: true \}/.test(aero) && /quoteExactInputSingle/.test(aero))
check('"the answer carries that block\'s number and hash": the adapter hands both on, and the answer shows them only together',
  says('the answer carries that block\'s number and hash') && /block_hash: tag\.blockHash/.test(aero) && /block_number:/.test(aero)
  && JSON.stringify(blockOf({ block_number: 5, block_hash: '0x' + 'a'.repeat(64) })) === JSON.stringify({ number: 5, hash: '0x' + 'a'.repeat(64) }) && blockOf({ block_number: 5 }) === null && blockOf({ block_hash: '0x' + 'a'.repeat(64) }) === null)
check('"KyberSwap\'s router is asked beside it; it names no block": its adapter is an HTTP API and hands on no block',
  says('KyberSwap\'s router is asked beside it; it names no block, and the answer says so') && /KYBER_API = 'https:\/\/aggregator-api\.kyberswap\.com'/.test(kyber) && !/block_hash|block_number/.test(code(kyber)))
check('"The buy and the sell-back are each quoted": the sell-back is a quote of its own, of the tokens the buy gave',
  says('The buy and the sell-back are each quoted for the dollar amount you name') && /aeroQ\(address, stable, BigInt\(q\.amountOut\), false\)/.test(runner) && /kyberQ\(address, stable, BigInt\(q\.amountOut\)\)/.test(runner))
{
  const methods = [...new Set(code(sim).match(/eth_[A-Za-z0-9]+|personal_[A-Za-z]+/g) || [])].sort()
  check('"the exact swap that wallet would sign is built and run on the chain\'s node": by call, gas estimate and simulate, and by nothing that sends',
    says('the exact swap that wallet would sign is built and run on the chain\'s node at the latest block') && ['eth_call', 'eth_estimateGas', 'eth_simulateV1'].every((m) => methods.includes(m))
    && methods.every((m) => ['eth_blockNumber', 'eth_call', 'eth_estimateGas', 'eth_getBalance', 'eth_getBlockByNumber', 'eth_getStorageAt', 'eth_simulateV1'].includes(m)), methods.join())
  check('"no transaction is signed, sent or handed back": no key, no signing and no sending anywhere in the path',
    says('There is no key in that path: no transaction is signed, sent or handed back') && [sim, runner, aero, kyber].every((s) => !/sendRawTransaction|sendTransaction|eth_sign|signTransaction|privateKey|PRIVATE_KEY|secp256k1/.test(code(s))))
}
check('"Where no quote fits your size, or the issuer\'s rules refuse the wallet, no swap is run"',
  says('Where no quote fits your size, or the issuer\'s rules refuse the wallet, no swap is run and the answer says why') && /noRun\('no_quote'\)/.test(runner) && /wallet_not_allowed_by_issuer/.test(runner))
check('"The stock token\'s contract runs exactly as deployed": its account is never in the override',
  says('The stock token\'s contract runs exactly as deployed') && /if \(Object\.hasOwn\(override, low\(token\)\)\) \{ delete override\[low\(token\)\]/.test(sim) && !/override\[low\(token\)\] = /.test(code(sim)) && !/override\[token\] = /.test(code(sim)))
check('"Only the dollars and gas the wallet lacks are put in": each override is behind its own "not enough"',
  says('Only the dollars and gas the wallet lacks are put in for the run') && /if \(!state\.stable_balance_enough\) \{ stateDiff\[/.test(sim) && /if \(!state\.allowance_enough\) \{ stateDiff\[/.test(sim) && /if \(!state\.gas_balance_enough\) \{ override\[low\(wallet\)\] = \{ balance:/.test(sim))
check('"the dollar balance and allowance are read back before the swap": and no more is claimed than that',
  says('the dollar balance and allowance are read back before the swap') && !/every override is read back/i.test(text(block)) && /SEL\.balanceOf \+ abi\.addr\(wallet\), wallet, tag, ov\)/.test(sim) && /SEL\.allowance \+ abi\.addr\(wallet\) \+ abi\.addr\(router\), wallet, tag, ov\)/.test(sim) && /override_unverified/.test(sim))
check('"that public address goes to the quote source and the chain\'s node": the page says where a wallet is sent, as the legal page does',
  says('With a wallet, that public address goes to the quote source and the chain\'s node, for that one answer') && /sent that wallet address\) and the chain's node/.test(legal.replace(/\s+/g, ' ')))
check('"a quote holds for seconds, and the answer says how many are left"', says('a quote holds for seconds, and the answer says how many are left') && QUOTE_TTL_S > 0 && QUOTE_TTL_S < 60 && /valid_for_s:/.test(read('../evm/core/stocks/simulate.mjs')))
check('"where one command can do it, gives the command": the proof names the list by its hash, and the command can be absent',
  says('by the hash of its sorted addresses and, where one command can do it, gives the command that computes the same hash from the issuer\'s own API') && /addresses_sha256: addressesSha256\(records\)/.test(proof) && /reproduce: `curl -fsS /.test(proof) && /reproduce: null, reproduce_unavailable:/.test(proof))
check('the table promises a revert only with a wallet address, and says what neither can know', says('With a wallet address they execute: a pause or a refused wallet stops the dry run') && says('What neither can know') && !/\bguarantee|\bsafe\b|\balways\b|\bnever fails\b/i.test(text(block)))

console.log('the live block: what you pay, get and sell back; seven plain questions; the proof, collapsed')
const tx = (s) => text(s).replace(/&#39;/g, '\'').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&#8212;/g, '\u2014').replace(/ ([.;,])/g, '$1').trim()
const H = '0x' + 'ab'.repeat(32), SHA = 'cd'.repeat(32)
const proofOf = (o = {}) => ({ issuer: 'coinbase', addresses_sha256: SHA, read_at: '2030-01-02T03:04:05.000Z', stale: false, reproduce: 'curl -fsS \'https://issuer.example/list\' | jq -r \'.tokens[]\' | sort | sha256sum', reproduce_unavailable: null, ...o })
const body = (o = {}) => ledgerAnswer(o)
const QS = ['Is it listed?', 'Who issues it?', 'What price would I get?', 'Does my size fit?', 'Can I sell it back?', 'Can I test the exact trade?', 'Can I verify it?']
const heroOf = (c) => (String(c).match(/<div class="cmp-hero">[\s\S]*?<\/div><\/div><\/div>(?=<table)/) || [''])[0]
const rowOf = (c, q) => (String(c).match(new RegExp(`<tr><th scope="row">${q.replace(/[$()*+.?[\\\]^{|}]/g, '\\$&')}</th>[\\s\\S]*?</tr>`)) || [''])[0]
const usOf = (c, q) => { const r = rowOf(c, q); return r.slice(r.indexOf('<td class="cmp-us">')) }
const sec = (c, h) => (String(c).match(new RegExp(`<section class="cmp-sec"><h4>${h}</h4><div>[\\s\\S]*?</div></section>(?=<section|</details>)`)) || [''])[0]
const marks = (c, side) => QS.map((q) => { const r = rowOf(c, q); const cell = side === 'them' ? r.slice(r.indexOf('<td class="cmp-them">'), r.indexOf('<td class="cmp-us">')) : usOf(c, q); return ((cell.match(/<span class="cmp-m [^"]+" aria-hidden="true">([^<]+)<\/span>/) || [])[1] || '').replace('&#8212;', '\u2014') || (cell.includes('cmp-wallet') ? 'wallet' : '') })
{
  const c = exampleHtml(body())
  check('a quoted answer gives three layers in order: the hero, the table with its line under it, and the proof, closed, then the small print', c && /^<!--cmp-live--><div class="cmp-sim" id="dry-live"><div class="cmp-hero">[\s\S]*<\/div><table class="cmp-vs">[\s\S]*<\/table><p class="cmp-take">A checker tells you what the token is\. <b>We tell you what your trade will do\.<\/b><\/p><details class="cmp-more"><summary>Show the proof<\/summary>[\s\S]*<\/details><p class="cmp-fine">Facts with their time and source, not advice\.<\/p><\/div><!--\/cmp-live-->$/.test(c) && !/<details[^>]* open/.test(c))
  const hero = heroOf(c)
  check('the hero: you pay, you get with how far that is from the real share price, you sell straight back and what you\'d lose', tx(hero) === '› $100 of NVDAc on Base Live answered 2030-01-02 03:04 UTC You pay $100 You get 0.4567 NVDAc That\'s 0.67% above the real share price, which is $217.50 Sell straight back $99.42 You\'d lose 58¢', tx(hero))
  check('...with the Live pill and the time the answer was made, as a machine reads it too', hero.includes('<span class="cmp-live">Live</span><span class="cmp-when">answered <time datetime="2030-01-02T03:04:06.000Z">2030-01-02 03:04 UTC</time></span>'))
  check('the table is a real table: a caption, three column heads, and the seven plain questions as row heads, in order', /<table class="cmp-vs"><caption class="cmp-hide">[^<]+<\/caption><thead><tr><th scope="col" class="cmp-ask">Before you buy<\/th><th scope="col" class="cmp-them">Typical token checker<\/th><th scope="col" class="cmp-us">Proof of Stock<\/th><\/tr><\/thead><tbody>/.test(c) && JSON.stringify([...c.matchAll(/<th scope="row">([^<]+)<\/th>/g)].map((m) => m[1])) === JSON.stringify(QS))
  check('a typical checker: ✓ ✓ ~ and four dashes, each with its word for a screen reader', JSON.stringify(marks(c, 'them')) === JSON.stringify(['✓', '✓', '~', '\u2014', '\u2014', '\u2014', '\u2014']) && JSON.stringify(QS.map((q) => tx(rowOf(c, q).slice(rowOf(c, q).indexOf('<td class="cmp-them">'), rowOf(c, q).indexOf('<td class="cmp-us">'))))) === JSON.stringify(['✓ yes', '✓ named', '~ sometimes', '\u2014 not asked', '\u2014 not given', '\u2014 not given', '\u2014 not given']))
  check('ours: a tick with a short answer from this answer, and "with a wallet" where no wallet was given', JSON.stringify(QS.map((q) => tx(usOf(c, q)))) === JSON.stringify(['✓ on Coinbase\'s list', '✓ from the issuer list', '✓ $218.96 each', '✓ yes, $100 fits', '✓ $99.42 back', 'with a wallet', '✓ proof on chain']) && JSON.stringify(marks(c, 'us')) === JSON.stringify(['✓', '✓', '✓', '✓', '✓', 'wallet', '✓']), JSON.stringify(QS.map((q) => tx(usOf(c, q)))))
  check('every mark is hidden from a screen reader, whose words stand beside it', [...c.matchAll(/<span class="cmp-m [^"]+"([^>]*)>/g)].every((m) => m[1] === ' aria-hidden="true"') && [...c.matchAll(/<span class="cmp-m /g)].length === 13)
  check('the proof is five sections: price, your size, sell-back, dry run, proof', JSON.stringify([...c.matchAll(/<section class="cmp-sec"><h4>([^<]+)<\/h4>/g)].map((m) => m[1])) === JSON.stringify(['Price', 'Your size', 'Sell-back', 'Dry run', 'Proof']))
  const price = sec(c, 'Price')
  check('Price: the size, the tokens and the price, from the source that quoted it, how long before the answer, at which block', /\$100\.00 of USDC → 0\.4567 NVDAc at effective \$218\.96 each/.test(tx(price)) && tx(price).includes('from Aerodrome\'s quoter, on chain · quoted 2 s before the answer · block 4242001 · one pool'))
  check('...the ruler says in words where the fill sits against the reference and the limit, once (prototype nit: no second sentence under it)', tx(price).includes('$218.96 your fill · +0.67% over Coinbase\'s reference · within the 3.00% default limit') && tx(c).split('within the 3.00%').length === 2 && tx(price).split('reference').length === 3 && tx(price).includes('$217.50 reference · updated 7 min ago'))
  check('...the drawing is hidden from a screen reader, whose words stand beside it, and puts the fill where the answer does', /<svg class="cmp-ruler"[^>]* aria-hidden="true" focusable="false">/.test(price) && price.includes(`x="${(500 + (0.0067 / 0.03) * 400 - 2).toFixed(1)}"`))
  check('...every venue as the answer carries it: the price, the line beside it, and a line not read as its code, never as a zero', /cmp-v cmp-v-used"><span class="cmp-v-name">Aerodrome<\/span><span class="cmp-v-val">0\.4567 NVDAc<\/span>/.test(price) && /Uniswap<\/span><span class="cmp-v-val">0\.4531 NVDAc<\/span><span class="cmp-v-why">best single pool would give/.test(price) && /cmp-v cmp-v-unk"><span class="cmp-v-name">KyberSwap<\/span><span class="cmp-v-val">venue_unchecked<\/span><span class="cmp-v-why">line not read/.test(price))
  check('...and only there: the hero and the table use no code', !/venue_unchecked|_/.test(tx(heroOf(c))) && !/[a-z]_[a-z]/.test(tx(c.slice(c.indexOf('<table'), c.indexOf('</table>')))))
  check('Your size: fit, the rule it was held to from the answer\'s own fit_rule, and the largest size probed to fit', tx(sec(c, 'Your size')).includes('fits Fit for this size: yes Quote rule: round trip costs at most 10%, buy at most 5% over the pool\'s own price.') && tx(sec(c, 'Your size')).includes('$100 · this trade fits up to at least $3,200'))
  check('Sell-back: where from, the dollars back, its cost and its block', tx(sec(c, 'Sell-back')) === 'Sell-back Sell-back now via Aerodrome returns $99.42 Round trip costs 0.58%. Sell-back read at block 4242003.', tx(sec(c, 'Sell-back')))
  check('Dry run: not in this example, said, in a hollow slot', sec(c, 'Dry run').includes('<p class="cmp-slot"><b>not in this example</b>: it gives no wallet address.'))
  const proof = sec(c, 'Proof')
  check('Proof: each quote\'s block and hash and the list\'s hash, as chips a keyboard reaches, whose name holds the whole hash', [BUY_HASH, SELL_HASH, LIST_SHA].every((h) => new RegExp(`<button type="button" class="cmp-hash" aria-expanded="false" aria-label="[^"]*${h}\\. Show in full and copy">`).test(proof)) && tx(proof).includes('buy quote · block 4242001') && tx(proof).includes('sell-back · block 4242003') && proof.includes('No one-line command for this list: the list spans more than one page; follow next_page_token.'))
  check('...the issuer list: whose, when it was read, and its hash once on the whole block (prototype nit)', tx(proof).includes('issuer list · Coinbase · read 2030-01-02 03:03 UTC · sha256') && c.split(LIST_SHA).length === 2)
  check('...the last line says it is our own server\'s ask, how often, when, and that with no wallet there is no dry run', tx(proof).endsWith(`answered 2030-01-02 03:04 UTC by our own server, about every ${EXAMPLE_TTL_MS / 60e3} minutes · no wallet given, so quotes and no dry run`))
  check('...a chip shows the hash cut in the middle until opened, and the whole of it is in the page', proof.includes(`<span class="cmp-hash-a">${BUY_HASH.slice(0, 8)}</span><span class="cmp-hash-m">${BUY_HASH.slice(8, -6)}</span><span class="cmp-hash-z">${BUY_HASH.slice(-6)}</span>`) && /\.cmp-hash\[aria-expanded="false"\] \.cmp-hash-m \{ display: none; \}/.test(css))
  check('the block needs nothing the CSP forbids and loads nothing', !/<script|<style|\sstyle=|\son[a-z]+=|<img|<a |src=/i.test(c))
  check('the route\'s text, which a pool\'s creator wrote, is never shown, nor the answer\'s sentence', !c.includes('onerror') && !c.includes('img') && !c.includes('A synthetic sentence'))
  const withCmd = exampleHtml(body({ verdict: { ...body().verdict, list_proof: proofOf() } }))
  check('a list with a one-line command gives it under Proof', withCmd.includes('Compute that hash from the issuer yourself:</p><pre class="dry-cmd">curl -fsS'))
}
console.log('every number is the answer\'s')
{
  // The prototype was one answer at 14:42 UTC; none of its numbers may stand in the code or the page.
  const PROTO = ['123.19', '122.99', '0.8117', '0.8094', '6,400', '6400', '99.75', '0.25%', '0.16%', '25¢', '71208741', '71208743', '2aa5be5f', '74dff2', '9e396f', '14:42']
  const sources = [read('./stocks-dry-run.mjs'), html, css, read('./stocks-web/app.js')]
  const has = (src, n) => new RegExp('(?<![0-9.,])' + n.replace(/[.$]/g, '\\$&') + '(?![0-9])').test(src)
  check('none of the prototype\'s numbers is in the renderer, the page, its stylesheet or its script', PROTO.every((n) => sources.every((s) => !has(s, n))), PROTO.filter((n) => sources.some((s) => has(s, n))).join())
  const b = body()
  const b2 = body({ amount_in: { usd: 250, asset: 'USDC' }, quote: { ...b.quote, tokens_out: 0.9134, effective_price_usd: 301.07, age_s: 5, block: { number: 5151, hash: H } }, premium: { ...b.premium, reference_usd: 298.11, effective_premium: -0.0121, reference_age_s: 30 }, premium_check: { limit: 0.05, limit_source: 'caller', within: true }, sell_back: { ...b.sell_back, usd_back: 247.3, round_trip_cost: 0.0108, block: { number: 5152, hash: H } }, sizes: { ...b.sizes, requested_usd: 250, max_fit_usd: 900 } })
  const c2 = exampleHtml(b2)
  check('another answer gives its own hero: what was paid, the tokens, below the real price, the dollars back and the loss worked out from them', tx(heroOf(c2)).endsWith('You pay $250 You get 0.9134 NVDAc That\'s 1.21% below the real share price, which is $298.11 Sell straight back $247.30 You\'d lose $2.70'), tx(heroOf(c2)))
  check('...its own short answers in the table', JSON.stringify(['What price would I get?', 'Does my size fit?', 'Can I sell it back?'].map((q) => tx(usOf(c2, q)))) === JSON.stringify(['✓ $301.07 each', '✓ yes, $250 fits', '✓ $247.30 back']))
  const want = ['$250.00 of USDC', '0.9134 NVDAc', '$301.07', '$298.11 reference · updated 30 s ago', '−1.21% over', 'within the 5.00% limit given', '−5.00%', '+5.00%', 'returns $247.30', '1.08%', 'block 5151', 'block 5152', '$250 · this trade', 'fits up to at least $900']
  check('...and its own numbers everywhere in the proof: size, tokens, price, reference, gap, limit, sell-back, cost, blocks, probe', want.every((s) => tx(c2).includes(s)), want.filter((s) => !tx(c2).includes(s)).join(' | '))
  check('...and none of the first answer\'s', ['0.4567', '218.96', '217.50', '99.42', '0.58%', '58¢', '4242001', '3,200'].every((s) => !tx(c2).includes(s)))
  const words = (paid, back) => tx(roundTripWords(paid, back))
  check('what the round trip leaves is said honestly: a loss in cents or dollars, a gain as a gain, a rounding as less than a cent', words(100, 99.42) === 'You\'d lose 58¢' && words(100, 97.5) === 'You\'d lose $2.50' && words(100, 100.31) === 'You\'d get 31¢ more than you paid' && words(100, 99.996) === 'You\'d lose less than 1¢' && words(100, 100.004) === 'You\'d get less than 1¢ more than you paid' && words(100, 100) === 'You\'d get back what you paid')
  const gain = exampleHtml(body({ sell_back: { ...b.sell_back, usd_back: 100.31, round_trip_cost: -0.0031 } }))
  check('...in the hero too: a sell-back above what was paid is not a loss', tx(heroOf(gain)).endsWith('Sell straight back $100.31 You\'d get 31¢ more than you paid') && !tx(heroOf(gain)).includes('lose'))
  const flat = exampleHtml(body({ premium: { ...b.premium, effective_premium: 0.00001 } }))
  check('...and a gap that rounds to nothing is "about the real share price", not "0.00% above"', tx(heroOf(flat)).includes('That\'s about the real share price, which is $217.50') && !tx(heroOf(flat)).includes('0.00%'))
}
console.log('a field the answer lacks is said, never shown as a zero or a tick')
{
  const zero = (c) => /\$0\.00|\b0 NVDAc|>0<\/span>|\$0\b/.test(c)
  const noSell = exampleHtml(body({ sell_back: null }))
  check('no sell-back: the hero says "sell-back not available", not $0; no tick in the table; the proof says so and has no sell chip', tx(heroOf(noSell)).includes('Sell straight back sell-back not available') && !/You'd (lose|get)/.test(tx(heroOf(noSell))) && tx(usOf(noSell, 'Can I sell it back?')) === '\u2014 not available' && tx(sec(noSell, 'Sell-back')) === 'Sell-back no sell-back in this answer.' && !zero(noSell) && !noSell.includes(SELL_HASH))
  const sbDown = exampleHtml(body({ sell_back: { result: 'unknown', reason: 'timed_out', source: 'aerodrome' } }))
  check('a sell-back not read: the same in the hero and the table, and its code only in the proof', tx(heroOf(sbDown)).includes('sell-back not available') && !heroOf(sbDown).includes('timed_out') && sec(sbDown, 'Sell-back').includes('no sell-back: <b>unknown: timed_out</b>.') && !zero(sbDown))
  const sim = exampleHtml(body({ simulation: { result: 'would_succeed', head_block: 777 } }))
  check('a wallet\'s dry run, when an answer has one: a tick in the table, and the result as it came in the proof', tx(usOf(sim, 'Can I test the exact trade?')) === '✓ it would go through' && !sim.includes('cmp-wallet') && tx(sec(sim, 'Dry run')).includes('would_succeed at block 777'))
  const fails = exampleHtml(body({ simulation: { result: 'would_revert', reason: 'paused' } }))
  check('...and one that would fail is a cross, never a tick', tx(usOf(fails, 'Can I test the exact trade?')) === '✗ it would fail')
  const unchecked = exampleHtml(body({ venues: { aerodrome: { link: null }, uniswap: { result: 'unknown', reason: 'venue_unchecked' }, kyberswap: { result: 'no_route' } } }))
  check('a venue not checked or with no route: its code and why, in the proof, never a zero', /Uniswap<\/span><span class="cmp-v-val">venue_unchecked<\/span><span class="cmp-v-why">line not read/.test(unchecked) && /KyberSwap<\/span><span class="cmp-v-val">no_route<\/span><span class="cmp-v-why">no route for this size/.test(unchecked) && !zero(unchecked))
  const noVenues = exampleHtml(body({ venues: undefined }))
  check('...and a venue the answer did not ask is not drawn at all', !/Uniswap|KyberSwap/.test(sec(noVenues, 'Price')))
  const noPrem = exampleHtml(body({ premium: { reference_usd: null, effective_premium: null, premium_refused: 'no_reference' }, premium_check: null }))
  check('no premium: the hero says there is no real price to compare with, no ruler, and the reason in the proof', tx(heroOf(noPrem)).includes('You get 0.4567 NVDAc No real share price to compare it with right now') && !/above|below/.test(tx(heroOf(noPrem))) && !noPrem.includes('cmp-ruler') && tx(sec(noPrem, 'Price')).includes('No premium over Coinbase\'s reference is computed (no_reference), so there is no ruler.'))
  const notCompared = exampleHtml(body({ premium_check: { limit: 0.03, limit_source: 'default', within: null, within_refused: 'reference_held' } }))
  check('a gap not compared with the limit says so, without the session\'s reason', tx(sec(notCompared, 'Price')).includes('not compared with the 3.00% default limit') && !notCompared.includes('reference_held'))
  const outside = exampleHtml(body({ premium: { ...body().premium, effective_premium: 0.09 }, premium_check: { limit: 0.03, limit_source: 'default', within: false } }))
  check('a fill outside the limit is said, and its mark stays on the drawing', tx(sec(outside, 'Price')).includes('+9.00% over Coinbase\'s reference · outside the 3.00% default limit') && outside.includes('x="994.0"') && tx(heroOf(outside)).includes('9.00% above'))
  const noSizes = exampleHtml(body({ sizes: undefined }))
  check('no size probe: said, and no meter', !noSizes.includes('cmp-meter') && tx(sec(noSizes, 'Your size')).includes('No size probe in this answer, so the largest size that fits is not shown.'))
  const between = exampleHtml(body({ sizes: { ...body().sizes, max_fit_usd: 800, max_fit: { bound: 'between', next_unfit_usd: 1600, probes: [], complete: false, aggregator_calls: 0 } } }))
  check('a probe that found the edge gives both sides of it, and says when it was cut short', tx(sec(between, 'Your size')).includes('fits up to $800; $1,600 did not (the probes were cut short)'))
  const below = exampleHtml(body({ sizes: { ...body().sizes, max_fit_usd: null, max_fit: { bound: 'below_smallest', probes: [], complete: true, aggregator_calls: 0 } } }))
  const unknown = exampleHtml(body({ sizes: { ...body().sizes, max_fit_usd: null, max_fit: { bound: 'unknown', probes: [], complete: true, aggregator_calls: 0 } } }))
  check('...and one that found none, or could not tell, says that and draws no meter', tx(below).includes('Even the smallest size probed did not fit the quote rule.') && tx(unknown).includes('The largest size that fits is not known.') && !below.includes('cmp-meter') && !unknown.includes('cmp-meter'))
  const noProof = exampleHtml(body({ verdict: { listed: true, symbol: 'NVDAc', list_proof: null } }))
  check('no list proof: no tick for the issuer, the proof says so, and no list chip', tx(usOf(noProof, 'Who issues it?')) === '\u2014 no issuer list here' && tx(sec(noProof, 'Proof')).includes('issuer list its proof is not in this answer') && !noProof.includes('sha256 of its sorted addresses'))
  const k = exampleHtml(body({ quote: { result: 'ok', source: 'kyberswap', tokens_out: 0.5, effective_price_usd: 200, block: null, fit: true }, sell_back: { result: 'ok', usd_back: 98, round_trip_cost: 0.02, block: null } }))
  check('a source that names no block says so, in the price, the sell-back and the proof, and invents none', tx(sec(k, 'Price')).includes('this source names no block') && tx(sec(k, 'Sell-back')).includes('from a source that names no block') && tx(sec(k, 'Proof')).split('this source names no block').length === 3 && !/block \d/.test(tx(k)))
  const kNoList = exampleHtml(body({ quote: { result: 'ok', source: 'kyberswap', tokens_out: 0.5, effective_price_usd: 200, block: null, fit: true }, sell_back: { result: 'ok', usd_back: 98, round_trip_cost: 0.02, block: null }, verdict: { listed: true, symbol: 'NVDAc', list_proof: null } }))
  check('...and with no block and no list, "Can I verify it?" gets no tick', tx(usOf(kNoList, 'Can I verify it?')) === '\u2014 no proof here')
  const half = exampleHtml(body({ quote: { ...body().quote, block: { number: 9, hash: 'not-a-hash' } }, sell_back: { ...body().sell_back, block: { number: 10, hash: '0x12' } } }))
  check('a block named by its number alone is no block: said so, and its number is not shown', !/block 9\b|block 10\b/.test(tx(half)) && tx(sec(half, 'Price')).includes('this source names no block') && tx(sec(half, 'Sell-back')).includes('from a source that names no block'))
  const t = exampleHtml(body({ outcome: 'checked', quote: { result: 'unknown', reason: 'no_fit_quote', source: null, block: null, fit: false, unfit: ['pool_thin', 'sell_back_low'] }, sell_back: { result: 'unknown', reason: 'no_buy_quote' } }))
  check('a thin pool is shown as thin: no quote in the hero, no tick for the price, the size or the sell-back, the reason in the proof', tx(heroOf(t)).includes('You get no quote for this size') && JSON.stringify(['What price would I get?', 'Does my size fit?', 'Can I sell it back?'].map((q) => tx(usOf(t, q)))) === JSON.stringify(['\u2014 no price for this size', '\u2014 no price, so no fit', '\u2014 not available']) && tx(sec(t, 'Price')).includes('unknown: no_fit_quote no price for this size.') && !t.includes('cmp-ruler') && !t.includes('cmp-v-used') && !zero(t))
  const RULE = { max_pool_impact: 0.05, min_sell_back_share: 0.9, max_divergence: 0.02 }
  const fl = exampleHtml(body({ quote: { ...body().quote, fit: false, unfit: ['sell_back_low'], fit_rule: RULE } }))
  check('a size that does not fit is a cross, and the proof says the round trip it failed', tx(usOf(fl, 'Does my size fit?')) === '✗ no, not at $100' && tx(sec(fl, 'Your size')).includes('no sell_back_low (the round trip costs more than 10%)'))
  const um = exampleHtml(body({ quote: { ...body().quote, fit: true, exit_measured: false } }))
  check('a fit on the quote alone is never a plain "yes": not a tick, and the proof says no sell-back was measured', tx(usOf(um, 'Does my size fit?')) === '~ by the buy alone' && tx(sec(um, 'Your size')).includes('on the quote alone no sell-back was measured, so the round trip is not known.') && !tx(sec(um, 'Your size')).includes('Fit for this size: yes'))
  const n = exampleHtml(body({ outcome: 'checked', quote: { result: 'no_route', source: 'aerodrome', block: null }, sell_back: { result: 'unknown', reason: 'no_buy_quote' } }))
  check('no route is shown as no route', tx(sec(n, 'Price')).includes('no_route no price for this size.'))
  const r = exampleHtml(body({ outcome: 'refused', verdict: { listed: true, reason: 'halted', list_proof: proofOf({ reproduce: null, reproduce_unavailable: 'the list spans more than one page; follow next_page_token' }) }, quote: null, sell_back: null, premium: null, premium_check: null, venues: undefined, sizes: undefined }))
  check('a refusal is shown as a refusal: no quote in the hero, its reason in the proof, and a list with no command says why', tx(heroOf(r)).includes('You get no quote the answer refused this trade; why is in the proof') && tx(sec(r, 'Price')).includes('refused: halted no quote is given.') && r.includes('No one-line command for this list') && !r.includes('<pre') && !zero(r))
  const unlisted = exampleHtml(body({ outcome: 'checked', verdict: { listed: false, symbol: 'NVDAc', list_proof: proofOf() }, quote: null, sell_back: null }))
  check('a token not on the list: a cross in the table, the hero says so, and no price is given', tx(usOf(unlisted, 'Is it listed?')) === '✗ not on Coinbase\'s list' && tx(heroOf(unlisted)).includes('You get not on Coinbase\'s list so no quote is given') && tx(heroOf(unlisted)).includes('sell-back not available'))
  const x = exampleHtml(body({ summary: '<script>alert(1)</script> & "q"', verdict: { listed: true, symbol: '<b>NV</b>', list_proof: proofOf({ addresses_sha256: '"><script>', reproduce: '</pre><script>1</script>' }) }, quote: { result: 'unknown', reason: '<b>x</b>', source: '<i>', block: { number: 1, hash: '<svg onload=1>' } }, venues: { kyberswap: { result: 'unknown', reason: '<u>' } } }))
  check('every character is escaped, and a value that is not a plain code, hash, symbol or source is not shown at all', x && !/<script|<b>x|<b>NV|<i>|<svg o|<u>/.test(x) && !x.includes('&lt;b&gt;NV') && !x.includes('&lt;u&gt;') && tx(sec(x, 'Price')).includes('unknown no price'))
  const xv = exampleHtml(body({ venues: { kyberswap: { result: 'unknown', reason: '<u>x</u>' }, uniswap: { result: 'ok', tokens_out: 1, fit: false, unfit: ['<s>y</s>'] } } }))
  check('...and a venue\'s own words are never written into the page: a reason or an unfit that is not a plain code is left out', !/<u>|<s>|&lt;u&gt;|&lt;s&gt;/.test(xv) && /KyberSwap<\/span><span class="cmp-v-val">unknown<\/span>/.test(xv) && /Uniswap<\/span><span class="cmp-v-val">1 NVDAc<\/span><span class="cmp-v-why">not the price: unfit<\/span>/.test(xv))
  check('what is not a simulate answer gives no block', [null, {}, { summary: '' }, { summary: 'x' }, { summary: 'x', generated_at: 'never' }, 'text'].every((b) => exampleHtml(b) === null))
}
console.log('the block without an answer')
const slot = (block.match(EXAMPLE_SLOT) || [''])[0], cmp = (block.match(/<!--cmp-->[\s\S]*?<!--\/cmp-->/) || [''])[0]
check('the page carries the block the renderer gives without an answer, byte for byte: one source for both', slot === ledgerHtml(null) && html.split('<!--cmp-live-->').length === 2 && html.split('<!--cmp-->').length === 2)
check('...with no figure in it but the question\'s size, the seven questions, and a line that says no answer is on the page', !/\d/.test(tx(slot).replaceAll('$100', '')) && JSON.stringify([...slot.matchAll(/<th scope="row">([^<]+)<\/th>/g)].map((m) => m[1])) === JSON.stringify(QS) && tx(slot).includes('no live answer on the page right now') && !slot.includes('cmp-live"'))
check('one question heads the block: the hero asks it', /^› \$100 of NVDAc on Base no live answer/.test(tx(heroOf(slot))) && EXAMPLE.usd === 100 && EXAMPLE.token === 'NVDAc' && EXAMPLE.chain === 'base')
check('...and says what an answer would give, in words: the tokens, how far from the real price, the dollars back and the cost', tx(heroOf(slot)).endsWith('You pay $100 You get the tokens, quoted live and how far that is from the real share price Sell straight back the dollars back and what the round trip would cost you'), tx(heroOf(slot)))
check('the checker\'s side is a typical checker in general: it names no one and gives no figure', JSON.stringify(marks(slot, 'them')) === JSON.stringify(['✓', '✓', '~', '\u2014', '\u2014', '\u2014', '\u2014']) && !/[A-Z][a-z]+[A-Z]/.test(tx(slot.slice(slot.indexOf('<tbody>'), slot.indexOf('</tbody>')))))
check('ours names what the answer carries, without a tick it has not earned', JSON.stringify(QS.map((q) => tx(usOf(slot, q)))) === JSON.stringify(['on the issuer’s own list, or not', 'from the issuer list', 'the price for your size', 'yes or no, and up to what size', 'the dollars you’d get back', 'with a wallet', 'proof on chain']) && !usOf(slot, 'Is it listed?').includes('cmp-m'))
check('...and the proof, closed, names what each section holds', ['the issuer’s reference and the limit, on each venue asked', 'the largest size probed that does', 'what the round trip costs', 'With a wallet address, the very swap run on the chain’s node, unsigned', 'the issuer list’s hash with the command that computes it again'].every((s) => tx(slot).includes(s)))
{
  const out = withExample(html, exampleHtml(body()))
  check('with an answer the block takes that place, once, and a dollar sign in it is only a dollar sign', out.includes('<span class="cmp-live">Live</span>') && out.split(' id="dry-live"').length === 2 && !out.includes('no live answer on the page') && withExample('<!--cmp-live-->x<!--/cmp-live-->', '<!--cmp-live-->$& $1<!--/cmp-live-->') === '<!--cmp-live-->$& $1<!--/cmp-live-->')
}
console.log('reading it without the pictures')
{
  check('on a phone the checker\'s words leave the screen but stay for a screen reader; nothing in the table is display: none', /\.cmp-them \.cmp-w \{ position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset\(50%\);/.test(css) && !/\.cmp-(vs|them|us|w|m)(?![\w-])[^{]*\{[^}]*display: none/.test(css) && /\.cmp-hide \{ position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset\(50%\);/.test(css))
  check('the proof opens from the keyboard: a native details and summary, outlined when focused, marker drawn in words', /<details class="cmp-more"><summary>Show the proof<\/summary>/.test(ledgerHtml(null)) && /\.cmp-more > summary:focus-visible \{ outline: 2px solid var\(--accent-hi\);/.test(css))
  check('the chips open and copy on a click, Enter or Space: a real button, handled in app.js; a focused chip is outlined', /closest\('\.cmp-hash'\)/.test(read('./stocks-web/app.js')) && /b\.setAttribute\('aria-expanded', String\(open\)\)/.test(read('./stocks-web/app.js')) && /\.cmp-hash:focus-visible \{ outline: 2px solid var\(--accent-hi\);/.test(css))
  check('the Live dot is the one thing that moves, and it stops under reduced motion', /@keyframes cmp-pulse \{ 50% \{ opacity: \.25; \} \}/.test(css) && /@media \(prefers-reduced-motion: reduce\) \{ \.cmp-live::before \{ animation: none; \} \}/.test(css) && (css.match(/animation: cmp-/g) || []).length === 1 && !/\.cmp[^{]*\{[^}]*transition/.test(css))
  check('the block\'s rules use the site\'s fonts and colours, and no size of their own', (() => { const own = css.split('\n').filter((l) => /^\s*\.cmp/.test(l)).join('\n'); return own.length > 3000 && !/#[0-9a-f]{3,8}\b|rgba?\(|system-ui|ui-monospace|Menlo|Consolas/i.test(own) && !/font-size: \d|font: [^;]*\d+px/.test(own) })())
  check('mono text in it wraps rather than running past a phone\'s edge', /\.cmp-vs th, \.cmp-vs td \{[^}]*min-width: 0; overflow-wrap: anywhere;/.test(css) && /\.cmp-big \{[^}]*overflow-wrap: anywhere;/.test(css) && /\.cmp-hash \{[^}]*overflow-wrap: anywhere; word-break: break-all;/.test(css) && /\.cmp-sec > div \{[^}]*min-width: 0;[^}]*overflow-wrap: anywhere;/.test(css))
}
console.log('no session words on the landing (owner, 12.12)')
{
  // A whole answer, assembled as the service assembles one, at a closed market, after hours and before the open. Every
  // number is made up. The API and MCP keep the session in their summary; the card on the landing does not.
  const NOW = Date.parse('2026-12-01T15:00:02Z'), A = '0xb2000000000000000000001e800a7f5189430cd0'
  const USDC = { symbol: 'USDC', address: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', decimals: 6 }
  const SEQ = { state: 'up', reason: null, status_since: '2026-01-01T00:00:00.000Z', grace_until: null, grace_s: 3600, block: 1, source: 's' }
  const answer = (session, notes = []) => assemble({
    input: parseInput({ chain: 'base', token: A, usd: 25 }).input, sequencer: SEQ, stable: USDC, decimals: 8, now: NOW,
    verify: { listed: true, chain: 'base', address: A, issuer: 'coinbase', symbol: 'TSLAc', impostor: null },
    passport: { issuer: { symbol: 'TSLAc', minted: true, paused: [] }, reference: { kind: 'nav_total_return', price_usd: 100, updated_at: '2026-12-01T14:59:22Z', age_s: 40, halted: false, bid: null, ask: null, spread: null },
      latest: { dex_price_usd: 100.3, age_s: 300, premium: 0.003, premium_refused: null, pools: { eligible: 1 }, liquidity: { deepest_pool_usd: 2e6, thin: false, thin_below_usd: 50000, basis: 'b' } },
      notes, market_now: { session, reason: session === 'closed' ? 'weekend' : null, holiday: null, early_close: null } },
    quote: { result: 'ok', source: 'aerodrome', amountIn: '25000000', amountOut: '24900000', quotedAt: NOW - 2000, gasUnits: 120000, gasUsd: 0.01, route: { kind: 'single_pool', pools: ['aerodrome-cl-10'], hops: 1, tick_spacing: 10 } },
    sellBack: { result: 'ok', source: 'aerodrome', amountIn: '24900000', amountOut: '24950000', quotedAt: NOW },
  })
  const SESSION_WORDS = /\bclosed\b|after-hours|pre-market|reference (?:is )?held|US market|outside the regular/i
  const all = [answer('closed', ['reference_held_market_closed']), answer('post'), answer('pre')]
  const cards = all.map((a) => exampleHtml(a))
  check('the answers carry the session in their own summary, as the API and MCP send it', all.every((a) => SESSION_WORDS.test(a.summary)))
  check('the card shows none of it, at a closed market, after hours or before the open: no "closed", after-hours, pre-market or reference held', cards.every((c) => c && !SESSION_WORDS.test(text(c))), cards.map((c) => (text(c || '').match(SESSION_WORDS) || [''])[0]).join())
  check('...and keeps the quote and its numbers', cards.every((c) => /of USDC →/.test(text(c)) && /\$\d/.test(text(c))))
  check('the answer\'s sentence, which carries the session, is never on the ledger', cards.every((c, i) => !text(c).includes(all[i].summary.slice(0, 40))))
  const why = (html.match(/<section class="why sec"[\s\S]*?<\/section>/) || [''])[0], art = (why.match(/<svg class="why-art"[\s\S]*?<\/svg>/) || [''])[0]
  check('the dry-run section and the picture of where the gaps open name no session: not in their text, not in a label', block && art && !SESSION_WORDS.test(text(block)) && !SESSION_WORDS.test(text(art)) && !SESSION_WORDS.test((art.match(/aria-label="([^"]*)"/) || [])[1] || ''), (text(art).match(SESSION_WORDS) || [''])[0])
}

console.log('the picture page')
{
  const idle = cardPage(html, { css: 'style.css?v=1', tagline: SITE_TAGLINE, host: 'site.example', liveHtml: null })
  const live = cardPage(html, { css: 'style.css?v=1', tagline: SITE_TAGLINE, host: 'site.example', liveHtml: exampleHtml(body({ generated_at: '2030-01-02T07:08:00.000Z' })) })
  check('it is the landing\'s own side-by-side, alone, under the positioning line', idle && idle.includes('<body class="card-page">') && idle.includes('<h1 class="shot-line">' + SITE_TAGLINE + '</h1>') && idle.includes(cmp.replace('<!--cmp-->', '').replace('<!--/cmp-->', '')) && live.includes('07:08 UTC') && !live.includes('dry-live-idle'))
  check('it is not indexed, loads only the site\'s stylesheet, and has no script or inline style', /<meta name="robots" content="noindex">/.test(idle) && !/<script|<style|\sstyle=|\son[a-z]+=|<img/i.test(live) && !/https?:|\/\/[a-z]/i.test(idle) && live.split('<link ').length === 2 && live.includes('<link rel="stylesheet" href="style.css?v=1">'))
  check('a host name or a line with markup in it is escaped, and a landing without the block gives no page', cardPage(html, { css: 'a"b', tagline: '<b>', host: '<i>', liveHtml: null }).includes('&lt;b&gt;') && !cardPage(html, { css: 'a"b', tagline: '<b>', host: '<i>', liveHtml: null }).includes('<i>') && cardPage('<p>none</p>', { css: 'x', tagline: 'x', host: 'x', liveHtml: null }) === null)
  check('the stylesheet sizes it 1200 by 675, hides what would not fit, and nothing scrolls', /body\.card-page \{ width: 1200px; height: 675px; min-height: 0; padding: 0; overflow: hidden; \}/.test(css) && /\.shot \.cmp-take, \.shot \.cmp-more, \.shot \.cmp-fine \{ display: none; \}/.test(css))
  {
    // 08.12: the picture page's rules were written on .card, the class of the terminal's passport card, which then took the
    // picture's 1200 by 675. The picture has names of its own, and the passport card's rule is the only one on .card.
    const picture = css.slice(css.indexOf('body.card-page {'), css.indexOf('\n.why {'))
    const bare = css.split('\n').filter((l) => /^\.card[ {]/.test(l))
    check('the picture page borrows no class of the terminal: nothing in its rules names .card, and its markup has none', picture.length > 400 && !/\.card(?![-\w])/.test(picture) && !/\.card-(?!page)/.test(picture) && !/class="card[" ]/.test(idle) && idle.includes('<main class="shot">'))
    check('the passport card keeps its one rule, with no size of the picture in it', bare.length === 1 && /^\.card \{ border: 1px solid var\(--line\);/.test(bare[0]) && !/1200px|675px|width:|height:/.test(bare[0]), bare.map((l) => l.slice(0, 60)).join(' | '))
  }
  check('the server gives it the answer held for the landing and never asks for one; not indexed, not kept', /if \(sub === '\/compare-card'\) \{\n[^\n]*liveHtml: liveExample\.held\(\) \}\)\n[^\n]*\n[^\n]*'cache-control': 'no-store', 'x-robots-tag': 'noindex'/.test(server))
  check('a script renders the picture from that page, to a file the caller names', fs.existsSync(new URL('../scripts/og/render-card.sh', import.meta.url)) && /--window-size=1200,675/.test(read('../scripts/og/render-card.sh')))
}
{
}

console.log('how the example is asked')
{
  const p = parseInput({ ...EXAMPLE }, { fromText: false })
  check('it asks for one token on Base and a round sum, with no wallet: nobody\'s address is sent for it', !p.error && p.input.chain === 'base' && p.input.usd === 100 && !p.input.wallet && !Object.hasOwn(EXAMPLE, 'wallet'), p.error)
  check('ten minutes between asks, thirty before an answer is too old to show', EXAMPLE_TTL_MS === 10 * 60e3 && EXAMPLE_MAX_AGE_MS === 30 * 60e3 && SIMULATE_UNITS > 0)
}
const tick = () => new Promise((resolve) => setImmediate(resolve))
{
  let t = 1e12, runs = 0, fail = false, logs = []
  const ex = createExample({ enabled: true, now: () => t, log: (l) => logs.push(l), run: async () => { runs++; if (fail) throw new Error('down'); return { status: 200, body: body({ generated_at: `2030-01-02T03:0${runs}:00.000Z` }) } } })
  const first = ex.html()
  check('the first page view gets no card and does not wait: the ask runs on its own', first === null && runs === 0)
  await ex.settled(); await tick()
  check('the next view gets the answer', runs === 1 && ex.html().includes('03:01 UTC'))
  for (let i = 0; i < 500; i++) ex.html()
  t += EXAMPLE_TTL_MS - 1; ex.html(); await ex.settled()
  check('however many read the page, one ask per ten minutes', runs === 1)
  t += 1; ex.html(); await ex.settled(); await tick()
  check('then one more, and the card is the new answer', runs === 2 && ex.html().includes('03:02 UTC'))
  fail = true; t += EXAMPLE_TTL_MS; const during = ex.html(); await ex.settled(); await tick()
  check('a failed ask is a log line: the last answer stays while it is young, and the page never throws', runs === 3 && String(during).includes('03:02 UTC') && String(ex.html()).includes('03:02 UTC') && logs.some((l) => /\[example\] down/.test(l)))
  t += EXAMPLE_TTL_MS; ex.html(); await ex.settled(); await tick()
  t += EXAMPLE_TTL_MS; const old = ex.html(); await ex.settled(); await tick()
  check('an answer thirty minutes old is not shown as live', old === null && ex.html() === null)
  const busy = createExample({ enabled: true, now: () => t, run: async () => ({ status: 503, body: { error: 'busy' } }) })
  busy.html(); await busy.settled(); await tick()
  check('a busy or refused ask shows nothing rather than an error', busy.html() === null)
  let slow = 0; const hang = createExample({ enabled: true, now: () => t, run: () => { slow++; return new Promise(() => {}) } })
  hang.html(); await tick(); t += 10 * EXAMPLE_TTL_MS; hang.html(); await tick()
  check('an ask still in flight is never doubled', slow === 1)
  let off = 0; const none = createExample({ now: () => t, run: async () => { off++ } })
  none.html(); await none.settled(); await tick()
  check('a server built without it asks no one: a test or a script never calls out', off === 0 && none.html() === null)
  let h = 0; const quiet = createExample({ enabled: true, now: () => t, run: async () => { h++; return { status: 200, body: body() } } })
  const before = quiet.held(); await quiet.settled(); await tick(); const asksByHeld = h
  quiet.html(); await quiet.settled(); await tick()
  check('held() never starts an ask, and gives the card once a page view has had one made', before === null && asksByHeld === 0 && h === 1 && typeof quiet.held() === 'string' && quiet.held() === quiet.html())
}
check('the server asks through the same simulator as every caller, under a client key of its own, and only when told to',
  /let exampleOn = exampleOpts\.enabled === true\n\s+liveExample = createExample\(\{ enabled: \(\) => exampleOn, now, log, run: exampleOpts\.run \|\| \(\(\) => \{\n\s+const p = parseSimulate\(\{ \.\.\.EXAMPLE \}, \{ fromText: false \}\)\n\s+if \(p\.error\) throw new Error\(p\.error\)\n\s+return simulator\.run\(p\.input, \{ client: EXAMPLE_CLIENT \}\)/.test(server) && EXAMPLE_CLIENT === 'landing-example')
check('the running service turns it on, and one setting on the host turns it off', /\n  const app = createStocksWeb\((\{ errorReport \})?\)\n  app\.example\(process\.env\.STP_LANDING_EXAMPLE !== '0'\)\n/.test(server) && /example \(on\) \{ exampleOn = on === true \},/.test(server))
{
  // The best exit (09.12): the venue of each leg is named, and the other exit is shown beside it when far apart.
  const sb = { result: 'ok', source: 'kyberswap', tokens_of: 'aerodrome', usd_back: 98.9, round_trip_cost: 0.011, block: null, exits: [{ source: 'aerodrome', result: 'ok', usd_back: 0.4 }, { source: 'kyberswap', result: 'ok', usd_back: 98.9 }] }
  const full = exampleHtml(body({ sell_back: sb })), c = tx(sec(full, 'Sell-back'))
  check('the sell-back names its venue, and the other exit beside it when the two are far apart; the buy\'s venue is named under Price', tx(sec(full, 'Price')).includes('from Aerodrome\'s quoter') && c.includes('Sell-back now via KyberSwap returns $98.90 Round trip costs 1.10%. Aerodrome would return $0.40.'), c)
  const near = tx(sec(exampleHtml(body({ sell_back: { ...sb, exits: [{ source: 'aerodrome', result: 'ok', usd_back: 98.5 }, sb.exits[1]] } })), 'Sell-back'))
  check('...and says one exit when the two are near', near.includes('Round trip costs 1.10%. Sell-back read') && !near.includes('would return'))
  const unreadC = tx(sec(exampleHtml(body({ sell_back: { ...sb, source: 'aerodrome', tokens_of: 'aerodrome', usd_back: 0.4, round_trip_cost: 0.996, exits: [{ source: 'aerodrome', result: 'ok', usd_back: 0.4 }, { source: 'kyberswap', result: 'unknown', reason: 'timed_out' }] } })), 'Sell-back'))
  check('...and says when the other venue\'s exit was not read, so a thin exit is not read as the only one', unreadC.includes('Round trip costs 99.60%. KyberSwap\'s exit not read.'), unreadC)
  const odd = exampleHtml(body({ sell_back: { ...sb, source: 'elsewhere<b>', exits: [{ source: 'x<i>', result: 'ok', usd_back: 1 }] } }))
  check('...a venue it does not know is not named, and nothing of it is shown', !odd.includes('elsewhere') && !odd.includes('x&lt;i') && !odd.includes('would return') && tx(sec(odd, 'Sell-back')).includes('Sell-back now returns $98.90'))
}

check('the page is built with whatever card is held, at no cost to the view', /withExample\(withTrustStrip\(withBoard\(injectMeta\([^\n]*landingStrip\(\)\), liveExample\.html\(\)\)/.test(server))
check('the quote source\'s per-client share holds for it as for anyone', /client/.test(runner) && /AGGREGATOR_PER_S_DEFAULT/.test(runner))

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
