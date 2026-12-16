// apps/landing-dry-run.test.mjs: the landing's positioning line ("... We dry-run the trade before you sign it."), the
// side-by-side of an identity check and a trade simulation with its picture page, and the section "What
// a real dry run means" (owner, 08.12). Each sentence on the page is held here to the code it describes, so the page
// cannot outgrow the service: what is pinned to a block and what is not, what the dry run overrides and reads back,
// that nothing is signed or sent, and that "run" never means a trade made for the reader. The live card is one real
// answer the server asks of itself (apps/stocks-dry-run.mjs): at most one ask per ten minutes, never from a page view's
// own time, never with a wallet, shown as answered, and not at all once it is old. Every body here is synthetic.
//
// Run: node apps/landing-dry-run.test.mjs
import fs from 'node:fs'
import { exampleHtml, withExample, cardPage, createExample, EXAMPLE, EXAMPLE_CLIENT, EXAMPLE_TTL_MS, EXAMPLE_MAX_AGE_MS, EXAMPLE_SLOT } from './stocks-dry-run.mjs'
import { SITE_HEADLINE, SITE_TAGLINE, SITE_DESCRIPTION, HOME_DESCRIPTION } from '../evm/core/stocks/page-meta.mjs'
import { parseInput, blockOf, QUOTE_TTL_S, SIMULATE_UNITS, assemble } from '../evm/core/stocks/simulate.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const html = read('./stocks-web/index.html'), css = read('./stocks-web/style.css'), server = read('./stocks-web.mjs')
const aero = read('./simulate/quote-aerodrome.mjs'), kyber = read('./simulate/quote-kyberswap.mjs'), sim = read('./simulate/sim-evm.mjs'), runner = read('./stocks-simulate.mjs')
const proof = read('../evm/core/stocks/list-proof.mjs'), legal = read('../docs/legal.md'), docsHome = read('./stocks-docs.mjs')
const code = (s) => s.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
const block = (html.match(/ {2}<section class="dry" id="dry-run"[\s\S]*?\n {2}<\/section>\n/) || [''])[0]
const hero = (html.match(/<p class="hero-run">[\s\S]*?<\/p>/) || [''])[0]
const text = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const says = (s) => text(block).includes(s)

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
check('there is one, after how it works and the terminal and before what we check', block && html.split('<section class="dry"').length === 2 && html.indexOf('<section class="flow"') < html.indexOf('id="terminal"') && html.indexOf('id="terminal"') > 0 && html.indexOf('</main>') < html.indexOf(block) && html.slice(html.indexOf(block) + block.length).startsWith('\n  <section class="checks"'))
check('it needs nothing the CSP forbids, and fetches nothing', !/<script|<style|\sstyle=|\son[a-z]+=|https?:|\/\/[a-z]|<img|url\(/i.test(block.replace(/<!--[\s\S]*?-->/g, '')))
check('every class it uses is styled', [...new Set([...(block + hero).matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)))].filter((c) => /^dry|^hero-run|^cmp/.test(c)).every((c) => css.includes('.' + c)))
const unasked = text(block).replace('$100 of NVDAc on Base', '') + text(hero)
check('no figure in it but the size the question names: nothing that could be read as a measurement', !/\d/.test(unasked) && text(block).split('$100').length === 2, (unasked.match(/\S*\d\S*/) || [''])[0])
check('it names the venues it asks and no other service', [...new Set((text(block) + text(hero)).match(/\b[A-Z][a-z]+[A-Z][A-Za-z]+\b/g) || [])].sort().join() === 'KyberSwap', [...new Set((text(block) + text(hero)).match(/\b[A-Z][a-z]+[A-Z][A-Za-z]+\b/g) || [])].join())
// Since 11.12 the section is one short loop (owner: "understood in two or three seconds"): the buy, the run on chain, and
// the two ways it ends. What the four points and the table said stays in one expander, word for word where it is held to
// the code below.
check('one line on top, then the loop: the agent\'s buy, the run on chain, "would fill" or "would revert", as a list a reader without the motion still reads',
  /<h3 id="dry-title">Before your agent signs, we run the exact swap on chain, and show if it would fail\.<\/h3>/.test(block) && /<ol class="dry-anim" aria-label="[^"]+">/.test(block)
  && (block.match(/<li class="dry-step /g) || []).length === 3 && (block.match(/<li class="dry-wire" aria-hidden="true">/g) || []).length === 2
  && /Your agent's buy[\s\S]*Dry run on chain[\s\S]*Would fill[\s\S]*Would revert/.test(text(block)))
check('no grid of cards and no table any more: the details are one closed expander, and the receipt link stays',
  !/<table|dry-points|dry-proof/.test(block) && (block.match(/<details /g) || []).length === 1 && /<details class="dry-more dry-how"><summary>How it works<\/summary>/.test(block)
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

console.log('the live card')
const H = '0x' + 'ab'.repeat(32), SHA = 'cd'.repeat(32)
const proofOf = (o = {}) => ({ issuer: 'coinbase', addresses_sha256: SHA, read_at: '2030-01-02T03:04:05.000Z', stale: false, reproduce: 'curl -fsS \'https://issuer.example/list\' | jq -r \'.tokens[]\' | sort | sha256sum', reproduce_unavailable: null, ...o })
const body = (o = {}) => ({
  summary: 'A synthetic sentence about a quote.', outcome: 'quoted', generated_at: '2030-01-02T03:04:06.000Z', chain: 'base',
  verdict: { listed: true, symbol: 'NVDAc', list_proof: proofOf() },
  quote: { result: 'ok', source: 'aerodrome', tokens_out: 0.5123, effective_price_usd: 195.2, block: { number: 123456, hash: H }, fit: true, unfit: [], route: { text: '<img src=x onerror=1>' } },
  sell_back: { result: 'ok', source: 'aerodrome', usd_back: 99.1, round_trip_cost: 0.009, block: { number: 123457, hash: H } }, ...o })
{
  const c = exampleHtml(body())
  check('a quoted answer shows its sentence, both quotes, its time, the block\'s number and hash, the list\'s hash and the command', c && c.includes('A synthetic sentence about a quote.') && c.includes('0.5123 tokens at $195.20 each, from Aerodrome&#39;s quoter, on chain') && c.includes('block 123456 <code class="dry-hash">' + H) && c.includes('$99.10 back via Aerodrome; the round trip costs 0.90%; block 123457') && c.includes('answered 2030-01-02 03:04 UTC') && c.includes('sha256 <code class="dry-hash">' + SHA) && c.includes('<pre class="dry-cmd">curl -fsS &#39;https://issuer.example/list&#39;'))
  check('it says it is our own server\'s ask, how often, and that with no wallet there is no dry run', c.includes(`by our own server, about every ${EXAMPLE_TTL_MS / 60e3} minutes · no wallet given, so quotes and no dry run`) && c.includes('<b>$100 into NVDAc on Base</b>'))
  check('the card needs nothing the CSP forbids and loads nothing', !/<script|<style|\sstyle=|\son[a-z]+=|<img|<a |src=/i.test(c))
  check('the route\'s text, which a pool\'s creator wrote, is never shown', !c.includes('onerror') && !c.includes('img'))
}
{
  const k = exampleHtml(body({ quote: { result: 'ok', source: 'kyberswap', tokens_out: 0.5, effective_price_usd: 200, block: null, fit: true }, sell_back: { result: 'ok', usd_back: 98, round_trip_cost: 0.02, block: null } }))
  check('a quote whose source names no block says so, twice, and invents none', k.split('this source names no block').length === 3 && !/block \d/.test(k))
  const t = exampleHtml(body({ outcome: 'checked', quote: { result: 'unknown', reason: 'no_fit_quote', source: null, block: null, fit: false, unfit: ['pool_thin', 'sell_back_low'] }, sell_back: { result: 'unknown', reason: 'no_buy_quote' } }))
  check('a thin pool is shown as thin: no price, the reason, and "no" for the size', t.includes('<dd class="t-warn">unknown: no_fit_quote</dd>') && t.includes('<dd class="t-warn">no: pool_thin, sell_back_low</dd>') && t.includes('<dd class="t-warn">unknown: no_buy_quote</dd>') && !/tokens at/.test(t))
  const RULE = { max_pool_impact: 0.05, min_sell_back_share: 0.9, max_divergence: 0.02 }
  const fy = exampleHtml(body({ quote: { ...body().quote, fit_rule: RULE } }))
  check('"fit" names the lines it was held to, from the answer\'s own fit_rule: never a bare yes beside a round trip', fy.includes('<dt>Fit for this size</dt><dd>yes: the round trip costs at most 10%, and the buy is at most 5% over the pool&#39;s own price</dd>'))
  const fl = exampleHtml(body({ outcome: 'checked', quote: { result: 'unknown', reason: 'no_fit_quote', source: null, block: null, fit: false, unfit: ['sell_back_low'], fit_rule: RULE }, sell_back: { result: 'unknown', reason: 'no_buy_quote' } }))
  check('...and a line unfit for its sell-back says the round trip it failed', fl.includes('<dd class="t-warn">no: sell_back_low (the round trip costs more than 10%)</dd>'))
  const n = exampleHtml(body({ outcome: 'checked', quote: { result: 'no_route', source: 'aerodrome', block: null }, sell_back: { result: 'unknown', reason: 'no_buy_quote' } }))
  check('no route is shown as no route', n.includes('<dd class="t-warn">no_route</dd>'))
  const r = exampleHtml(body({ outcome: 'refused', verdict: { listed: true, reason: 'halted', list_proof: proofOf({ reproduce: null, reproduce_unavailable: 'the list spans more than one page; follow next_page_token' }) }, quote: null, sell_back: null }))
  check('a refusal is shown as a refusal with its reason, and a list with no one-line command says why', r.includes('<dd class="t-warn">refused: halted</dd>') && r.includes('No one-line command for this list: the list spans more than one page; follow next_page_token.') && !r.includes('<pre'))
  const x = exampleHtml(body({ summary: '<script>alert(1)</script> & "q"', quote: { result: 'unknown', reason: '<b>x</b>', source: '<i>', block: { number: 1, hash: '<svg onload=1>' } }, verdict: { list_proof: proofOf({ addresses_sha256: '"><script>', reproduce: '</pre><script>1</script>' }) } }))
  check('every character is escaped, and a value that is not a plain code, hash or source is not shown at all', x && !/<script|<b>x|<i>|<svg/.test(x) && x.includes('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;q&quot;') && x.includes('this source names no block') && !x.includes('sha256 <code'))
  check('what is not a simulate answer gives no card', [null, {}, { summary: '' }, { summary: 'x' }, { summary: 'x', generated_at: 'never' }, 'text'].every((b) => exampleHtml(b) === null))
}
const slot = (block.match(EXAMPLE_SLOT) || [''])[0], cmp = (block.match(/<!--cmp-->[\s\S]*?<!--\/cmp-->/) || [''])[0]
check('the side-by-side stands in the section once, and where the answer goes stands a plain list of its fields, with no figure in it', html.split('<!--cmp-live-->').length === 2 && html.split('<!--cmp-->').length === 2 && slot.includes('class="dry-live dry-live-idle" id="dry-live"') && !/\d/.test(text(slot)) && /No live answer is on the page right now; these are the fields it carries\./.test(text(slot)) && withExample(html, null) === html)
check('one question heads both answers', /One question, two kinds of answer\s*\$100 of NVDAc on Base/.test(text(cmp)) && EXAMPLE.usd === 100 && EXAMPLE.token === 'NVDAc' && EXAMPLE.chain === 'base')
{
  const left = text((cmp.match(/<div class="cmp-col cmp-id">[\s\S]*?\n {8}<\/div>/) || [''])[0]).trim()
  check('the left side is an identity check in general: listed, issuer, a price sometimes, and the rows of the simulation it leaves out; it names no one and gives no figure', left === 'An identity check what a token checker typically returns Listed yes ✓ Issuer named Price a reference price, sometimes Your size not asked Sell-back not given Dry run not given Proof not given It says what the token is. What your trade would do, it cannot say.', left)
  check('the right side is headed as ours, and the idle list names the quote, its block, the sell-back, the dry run with a wallet, and the list hash', /A trade simulation\s+our answer to the same question/.test(text(cmp)) && ['Buy quote', 'Read at', 'Sell-back', 'Dry run', 'Issuer list'].every((k) => slot.includes('<dt>' + k + '</dt>')) && /with a wallet address, the very swap run on the chain's node, unsigned/.test(text(slot)))
}
{
  const out = withExample(html, exampleHtml(body({ summary: 'costs $& and $1' })))
  check('with an answer the card takes that place, and a dollar sign in it is only a dollar sign', !out.includes('dry-live-idle') && out.includes('<!--cmp--><div class="cmp"') && out.includes('<div class="dry-live" id="dry-live"><div class="dry-live-head">') && out.includes('costs $&amp; and $1') && out.split(' id="dry-live"').length === 2)
  check('the live card says the dry run is not in it, since it gives no wallet', /<dt>Dry run<\/dt><dd class="dry-na">not in this example: it gives no wallet address\. With one, the very swap is run on the chain&#39;s node, unsigned\.<\/dd>/.test(out))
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
  check('...and keeps the quote and its numbers', cards.every((c) => /of USDC would get/.test(c) && /\$\d/.test(text(c))))
  check('an answer that carries the session but cannot be rebuilt gives no card, not the sentence with the session in it', exampleHtml({ ...body({ summary: 'US market: closed. A sentence.' }), context: { market: { session: 'closed' } } }) === null)
  const why = (html.match(/<section class="why"[\s\S]*?<\/section>/) || [''])[0], art = (why.match(/<svg class="why-art"[\s\S]*?<\/svg>/) || [''])[0]
  check('the dry-run section and the picture of where the gaps open name no session: not in their text, not in a label', block && art && !SESSION_WORDS.test(text(block)) && !SESSION_WORDS.test(text(art)) && !SESSION_WORDS.test((art.match(/aria-label="([^"]*)"/) || [])[1] || ''), (text(art).match(SESSION_WORDS) || [''])[0])
}

console.log('the picture page')
{
  const idle = cardPage(html, { css: 'style.css?v=1', tagline: SITE_TAGLINE, host: 'site.example', liveHtml: null })
  const live = cardPage(html, { css: 'style.css?v=1', tagline: SITE_TAGLINE, host: 'site.example', liveHtml: exampleHtml(body({ summary: 'answer on the card' })) })
  check('it is the landing\'s own side-by-side, alone, under the positioning line', idle && idle.includes('<body class="card-page">') && idle.includes('<h1 class="shot-line">' + SITE_TAGLINE + '</h1>') && idle.includes(cmp.replace('<!--cmp-->', '').replace('<!--/cmp-->', '')) && live.includes('answer on the card') && !live.includes('dry-live-idle'))
  check('it is not indexed, loads only the site\'s stylesheet, and has no script or inline style', /<meta name="robots" content="noindex">/.test(idle) && !/<script|<style|\sstyle=|\son[a-z]+=|<img/i.test(live) && !/https?:|\/\/[a-z]/i.test(idle) && live.split('<link ').length === 2 && live.includes('<link rel="stylesheet" href="style.css?v=1">'))
  check('a host name or a line with markup in it is escaped, and a landing without the block gives no page', cardPage(html, { css: 'a"b', tagline: '<b>', host: '<i>', liveHtml: null }).includes('&lt;b&gt;') && !cardPage(html, { css: 'a"b', tagline: '<b>', host: '<i>', liveHtml: null }).includes('<i>') && cardPage('<p>none</p>', { css: 'x', tagline: 'x', host: 'x', liveHtml: null }) === null)
  check('the stylesheet sizes it 1200 by 675, hides what would not fit, and nothing scrolls', /body\.card-page \{ width: 1200px; height: 675px; min-height: 0; padding: 0; overflow: hidden; \}/.test(css) && /\.shot \.dry-cmd, \.shot \.dry-cmd-say, \.shot \.dry-live-when \{ display: none; \}/.test(css))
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
  const ex = createExample({ enabled: true, now: () => t, log: (l) => logs.push(l), run: async () => { runs++; if (fail) throw new Error('down'); return { status: 200, body: body({ summary: 'answer ' + runs }) } } })
  const first = ex.html()
  check('the first page view gets no card and does not wait: the ask runs on its own', first === null && runs === 0)
  await ex.settled(); await tick()
  check('the next view gets the answer', runs === 1 && ex.html().includes('answer 1'))
  for (let i = 0; i < 500; i++) ex.html()
  t += EXAMPLE_TTL_MS - 1; ex.html(); await ex.settled()
  check('however many read the page, one ask per ten minutes', runs === 1)
  t += 1; ex.html(); await ex.settled(); await tick()
  check('then one more, and the card is the new answer', runs === 2 && ex.html().includes('answer 2'))
  fail = true; t += EXAMPLE_TTL_MS; const during = ex.html(); await ex.settled(); await tick()
  check('a failed ask is a log line: the last answer stays while it is young, and the page never throws', runs === 3 && String(during).includes('answer 2') && String(ex.html()).includes('answer 2') && logs.some((l) => /\[example\] down/.test(l)))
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
  const c = exampleHtml(body({ sell_back: sb }))
  check('the card\'s sell-back names its venue, and the other exit beside it when the two are far apart', c.includes('$98.90 back via KyberSwap; the round trip costs 1.10%; Aerodrome would return $0.40;'), c)
  const near = exampleHtml(body({ sell_back: { ...sb, exits: [{ source: 'aerodrome', result: 'ok', usd_back: 98.5 }, sb.exits[1]] } }))
  check('...and says one exit when the two are near', near.includes('$98.90 back via KyberSwap; the round trip costs 1.10%; this source') && !near.includes('would return'))
  const unreadC = exampleHtml(body({ sell_back: { ...sb, source: 'aerodrome', tokens_of: 'aerodrome', usd_back: 0.4, round_trip_cost: 0.996, exits: [{ source: 'aerodrome', result: 'ok', usd_back: 0.4 }, { source: 'kyberswap', result: 'unknown', reason: 'timed_out' }] } }))
  check('...and says when the other venue\'s exit was not read, so a thin exit is not read as the only one', unreadC.includes('$0.40 back via Aerodrome; the round trip costs 99.60%; KyberSwap&#39;s exit not read;'), unreadC)
  const umC = exampleHtml(body({ quote: { ...body().quote, fit: true, exit_measured: false, fit_rule: { max_pool_impact: 0.05, min_sell_back_share: 0.9, max_divergence: 0.02 } } }))
  check('a fit on the quote alone is never a plain "yes": it says no sell-back was measured', umC.includes('on the quote alone: the buy is at most 5% over the pool&#39;s own price; no sell-back was measured, so the round trip is not known') && !/Fit for this size<\/dt><dd>yes/.test(umC), umC)
  const odd = exampleHtml(body({ sell_back: { ...sb, source: 'elsewhere<b>', exits: [{ source: 'x<i>', result: 'ok', usd_back: 1 }] } }))
  check('...a venue it does not know is not named, and nothing of it is shown', !odd.includes('elsewhere') && !odd.includes('x&lt;i') && !odd.includes(' via ') && !odd.includes('would return'))
}

check('the page is built with whatever card is held, at no cost to the view', /withExample\(withTrustStrip\(withBoard\(injectMeta\([^\n]*landingStrip\(\)\), liveExample\.html\(\)\)/.test(server))
check('the quote source\'s per-client share holds for it as for anyone', /client/.test(runner) && /AGGREGATOR_PER_S_DEFAULT/.test(runner))

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
