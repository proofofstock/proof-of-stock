// apps/demo-page.test.mjs: /demo, the Demo Agent (owner, 25.11): it searches the market for a stock and lets Proof of
// Stock tell the original from the fakes. The page must run the guard package's own examples (not copies), take its quote
// and dry run from this site's simulate_buy, reach only GeckoTerminal and KyberSwap beyond this site, and only on this
// page, never ask a wallet for anything, dry-run only for the docs' own example address and say so, draw what the
// network says as text only, credit each verdict to Proof of Stock, and tell the run three ways.
//
// Run: node apps/demo-page.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { BASE_RPC } from '../packages/proofofstock-guard/index.mjs'
import { createStocksWeb, SECURITY_HEADERS } from './stocks-web.mjs'
import { demoPage, demoCsp, DEMO_HOSTS, DEMO_STOCKS, DEMO_AMOUNTS, VIEWS, STEPS } from './stocks-demo-page.mjs'
import { TABS } from './stocks-nav.mjs'
import { KYBER } from '../packages/proofofstock-guard/examples/agent-buy.mjs'
import { GECKO } from '../packages/proofofstock-guard/examples/agent-search.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const js = read('./stocks-web/demo.js'), css = read('./stocks-web/demo.css')
const buy = read('../packages/proofofstock-guard/examples/agent-buy.mjs'), search = read('../packages/proofofstock-guard/examples/agent-search.mjs')
const directives = (csp) => Object.fromEntries(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(' ')]))

console.log('the page itself')
{
  const html = demoPage({ version: '9.9.9', assets: { css: 'style.css', docsCss: 'docs.css', demoCss: 'demo.css', demoJs: 'demo.js' } })
  check('Demo Agent is the first tab (the home cut, owner 24.12), and it is this page\'s', TABS[0].id === 'demo' && TABS[0].href === 'demo' && /<a class="site-tab" href="\.\/demo" aria-current="page">Demo Agent<\/a>/.test(html))
  check('it is called the Demo Agent, never a bare Demo: in the title, the H1 and the tab', /<title>Demo Agent: [^<]*<\/title>/.test(html) && /<h1>Demo Agent /.test(html) && /Demo Agent · live/.test(html) && !/>Demo</.test(html) && !/<title>Demo:/.test(html))
  const views = [...html.matchAll(/<button type="button" class="dm-view" data-view="([a-z]+)" aria-pressed="(true|false)"[^>]*>([^<]+)<\/button>/g)]
  check('one switch, three views in order: Plain, Trader, Developer, Plain first', views.map((m) => m[3]).join() === 'Plain,Trader,Developer' && views.map((m) => m[2]).join() === 'true,false,false' && VIEWS.map((v) => v.id).join() === 'plain,trader,dev')
  const chips = [...html.matchAll(/<button type="button" class="dm-chip" data-query="([^"]+)" data-ticker="([A-Z]+)" aria-pressed="(true|false)">/g)]
  check('no command to type: one button per stock, Circle first and chosen (owner, 25.11)', chips.map((m) => m[1]).join() === 'Circle,Tesla,SanDisk,NVIDIA,Apple,Amazon' && chips.map((m) => m[3]).join() === 'true,false,false,false,false,false' && DEMO_STOCKS[0].ticker === 'CRCL' && /<input id="dm-q" name="q" value="Circle"/.test(html) && !/buy \$20 of/.test(html))
  // Owner, 26.11: quick amounts in small grey type under the field, and a word to clear it.
  const amts = [...html.matchAll(/<button type="button" class="dm-amt" data-usd="(\d+)">([^<]+)<\/button>/g)]
  check('quick amounts $10, $100, $1,000, $10,000 sit beside Amount, then a clear word', amts.map((m) => m[2]).join(' ') === '$10 $100 $1,000 $10,000' && DEMO_AMOUNTS.join() === '10,100,1000,10000' && /<div class="dm-amtrow">\s*<details class="dm-more">[\s\S]*?<div class="dm-amts"[^>]*>.*id="dm-clear">clear<\/button><\/div>\s*<\/div>/.test(html))
  check('an amount writes "<stock> <amount>$" (a random stock if none), clear empties the field', /\$\('dm-q'\)\.value = `\$\{q\} \$\{a\.dataset\.usd\}\$`/.test(js) && /if \(!cleanQuery\(q\)\) q = chips\[Math\.floor\(Math\.random\(\) \* chips\.length\)\]\.dataset\.query/.test(js) && /\$\('dm-clear'\)\.addEventListener\('click', \(\) => \{ \$\('dm-q'\)\.value = ''/.test(js) && /\.dm-amt \{[^}]*color: var\(--faint\)/.test(css))
  check('nothing is handed to the agent: no contract field', !/dm-handed/.test(html) && !/dm-handed/.test(js))
  // Owner, 25.11: the wallet is for developers only. It sits in its own block, apart from the amount everyone may set.
  check('the wallet field sits in a developer-only block, apart from the amount', /<details class="dm-more dm-dev-only" id="dm-wallet">[\s\S]*?<input id="dm-from"[\s\S]*?<\/details>/.test(html) && /<details class="dm-more">\s*<summary>Amount<\/summary>[\s\S]*?<input id="dm-usd"[^>]*>\s*<\/details>/.test(html) && html.indexOf('id="dm-from"') > html.indexOf('id="dm-wallet"'))
  check('a reader that runs no script still reads every step', STEPS.length === 7 && STEPS.every(([t]) => html.includes(t.replace(/'/g, '&#39;'))))
  check('it says what it never does: sign, hold a key, connect a wallet', /Never signs/.test(html) && /No keys, no wallet connection/.test(html))
  check('the script is a module, from this site', /<script type="module" src="demo\.js"><\/script>/.test(html))
}

console.log('the CSP: three more hosts, on this page only')
{
  const base = directives(SECURITY_HEADERS['content-security-policy']), demo = directives(demoCsp(SECURITY_HEADERS['content-security-policy']))
  check('the hosts are the examples\' own, and the guard\'s: GeckoTerminal\'s search, KyberSwap\'s aggregator (the swap built for a wallet) and the Base node the guard reads the pause from', DEMO_HOSTS.join() === [new URL(GECKO).origin, new URL(KYBER).origin, new URL(BASE_RPC).origin].join() && DEMO_HOSTS.every((h) => /^https:\/\/[a-z0-9.-]+$/.test(h)))
  check('connect-src gains exactly those three', demo['connect-src'] === `'self' ${DEMO_HOSTS.join(' ')}`, demo['connect-src'])
  check('...and every other directive is the site\'s, unchanged', Object.keys(base).every((k) => k === 'connect-src' || base[k] === demo[k]) && Object.keys(demo).length === Object.keys(base).length)
}

console.log('the script: the examples themselves, text only, no wallet')
{
  check('it runs searchFlow from the guard\'s example as served, not a copy', /^  import\(new URL\('examples\/agent-search\.mjs', GUARD\)\.href\)\.then\(\(m\) => \{ \(\{ searchFlow, parseIntent \} = m\) \}\),$/m.test(js) && !/async function (searchFlow|buyFlow)/.test(js) && /^import \{ buyFlow \} from '\.\/agent-buy\.mjs'$/m.test(search))
  {
    // Owner, 25.11: a chip clicked while the guard's files were still loading did nothing. The page wires itself up at
    // once, and a run waits for the files before it reads anything; a failed load ends in a stop card, not silence.
    const go = (js.match(/\nasync function go \(\) \{[\s\S]*?\n\}\n/) || [''])[0]
    const waits = go.indexOf('try { await ready }'), reads = go.indexOf('parseIntent(said)')
    check('a stock clicked before the guard\'s files arrive waits for them, it is not lost', !/^const .*= await import\(/m.test(js) && /^const ready = Promise\.all\(\[$/m.test(js) && waits > 0 && reads > waits && /^  if \(busy\) return\n[^]*?  busy = true\n  try \{ await ready \}/m.test(go))
    check('...and if they never arrive, the agent says it stopped', /catch \(_\) \{\n    busy = false\n    log\.replaceChildren\(draw\.stop\(\{ code: 3, outcome: 'unavailable', why: /.test(go))
  }
  check('the reader\'s words go to the example as typed, read by its parseIntent: the amount in them fills the amount', /intent = parseIntent\(said\)/.test(js) && /searchFlow\(\{ query: said,/.test(js) && /if \(intent\.usd != null\) \$\('dm-usd'\)\.value = String\(intent\.usd\)/.test(js) && /Got it: \$\{usd\(e\.usd\)\} of \$\{ctx\.query\} on Base/.test(js))
  check('...from the versioned folder the page names, only if it looks like one', /^const GUARD = new URL\(\/\^guard\\\/\[0-9a-f\]\{12\}\\\/\$\/\.test\(document\.body\.dataset\.guard \|\| ''\) \? document\.body\.dataset\.guard : 'guard\/', location\.href\)$/m.test(js) && !/^import .* from '\.\/guard\//m.test(js))
  check('it never asks a wallet, signs or sends', !/ethereum|eth_send|eth_sign|personal_sign|signTypedData|sendTransaction|privateKey|mnemonic|seed/i.test(js))
  check('what the network says is drawn as text, never as HTML', !/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser/.test(js))
  check('the examples it runs are browser-safe: no process at import time', [buy, search].every((s) => /const isMain = globalThis\.process\?\.argv\?\.\[1\]/.test(s)))
  check('the wallet block shows in the Developer view only, and is read there only', /\.dm:not\(\[data-view="dev"\]\) \.dm-dev-only \{ display: none; \}/.test(css) && /from = document\.body\.dataset\.view === 'dev' \? \$\('dm-from'\)\.value\.trim\(\) \|\| null : null/.test(js) && (js.match(/\$\('dm-from'\)/g) || []).length === 1)
  // Owner, 25.11: the blocks inside the demo look like the main terminal's: its fields with a dotted leader, its card head
  // and its link buttons, by the same classes from style.css, not look-alikes.
  check('the blocks are the main terminal\'s own: fields with a dotted leader, the card head, the link buttons', /h\('div', \{ class: 'field' \}, h\('span', \{ class: 'k' \}, String\(k\)\.toLowerCase\(\)\), h\('span', \{ class: 'dots-fill' \}\)/.test(js) && /h\('span', \{ class: 'chainmark base' \}, 'Base'\)/.test(js) && /class: 'btn link'/.test(js) && !/dm-kv/.test(js + css) && ['.field .dots-fill', '.cardhead h2', '.chainmark', '.plain.ok', '.btn.link', '.actions'].every((c) => read('./stocks-web/style.css').includes(c + ' {') || read('./stocks-web/style.css').includes(c + '{') || read('./stocks-web/style.css').includes(c + ',') || read('./stocks-web/style.css').includes(c + '.')))
  // Outside review, 25.11: an offensive token name came up for Tesla, a featured stock. Names set by token creators are
  // never shown; a symbol only when it reads like the ticker; the market search's raw answer is summed up, not printed.
  check('strangers\' names are never shown, their symbols only when they read like the ticker', /h\('span', \{ class: 'dm-c-name' \}, 'name set by its creator, not shown'\)/.test(js) && /const shownSymbol = /.test(js) && /stranger && \/\^\(name\|symbol\|token_name\)\$\/\.test\(k\)/.test(js) && /const stranger = v\.listed === false$/m.test(js) && /names: 'set by the tokens\\' creators, not shown'/.test(js) && !/c\.name \|\| ''/.test(js))
  // Owner, 25.11: the agent buys by itself and the button goes to the terminal. A page without a wallet cannot buy, so
  // the last step is a simulation, said so in every view, and never a claim that a trade happened.
  check('the last step is a simulated swap, said so in every view, with no swap button and no claim of a trade', /Swap simulated: /.test(js) && /\['Status', 'simulated: nothing sent', 'warn'\]/.test(js) && /the swap is simulated, nothing is signed or sent/.test(js) && /h\('p', \{ class: 'dm-sim' \}, h\('b', \{\}, 'Simulation\. '\), 'No wallet, no key, no money moved\./.test(js) && !/dm-swap/.test(js) && !/(swapped|bought|purchase complete|successfully)/i.test(js))
  check('...and it points to the token\'s passport in the terminal, where a person can buy', /href: `\.\/\?base=\$\{encodeURIComponent\(e\.symbol\)\}`/.test(js))
  check('one telling shows at a time', /\.dm \.v-trader, \.dm \.v-dev \{ display: none; \}/.test(css) && /\.dm\[data-view="trader"\] \.v-trader, \.dm\[data-view="dev"\] \.v-dev \{ display: block; \}/.test(css))
  check('every verdict is credited to Proof of Stock, and a token off the list is not called a look-alike', /'Checked by Proof of Stock'/.test(js) && /found by Proof of Stock/.test(js) && /not_listed: \{ tone: 'grey', badge: \(\) => 'Not on the issuer\\'s list' \}/.test(js) && /is not the same as a look-alike/.test(js))
  // Owner, 25.11: the button opened KyberSwap on Ethereum for a wallet left there. The line stands outside the three
  // tellings, so every view shows it, and the button names the network too.
  check('the example still tells a person the trade is on Base (the terminal\'s button says it too)', /network: BASE_ONLY/.test(buy))
  // Owner, 25.11: the button opens Aerodrome, while the quote is not Aerodrome's own page. The page says whose it is, and
  // gives the highest price to accept there, in plain words and in the trader's view.
  // Owner, 30.11: the demo shows simulate_buy. The quote is Proof of Stock's answer, named by its source, never a price
  // the page or the example worked out from an aggregator on its own.
  check('the quote is simulate_buy\'s, named by its source, and the swap is capped at the issuer\'s price + 3%', /Proof of Stock's simulated buy, quoted from \$\{sourceName\(e\.source\)\}/.test(js) && /\['Quote source', sourceName\(/.test(js) && /\['Asked', 'Proof of Stock · simulate_buy'\]/.test(js) && /at most \$\{usd\(e\.maxPrice\)\} per/.test(js) && /\['Price cap', /.test(js) && /capRef = nav != null \? Math\.min\(ref, nav\) : ref/.test(buy) && /maxPrice = capRef \* \(1 \+ maxPremium\)/.test(buy) && /`\$\{endpoint\}\/api\/simulate`/.test(buy) && !/routeSummary|amountOut|aggregator-api/.test(js))
  // simulate_buy dry-runs a swap only for a wallet, and the page has none: it asks for the example address the route's own
  // docs use, never one made up, and says in every view that it is an example (task, 30.11: "do not make one up").
  {
    const docsWallet = (read('../docs/reference/http-api.md').match(/-X POST https:\/\/proofofstock\.com\/api\/simulate[\s\S]{0,200}?"wallet": "(0x[0-9a-fA-F]{40})"/) || [])[1]
    check('the dry run is for the example address of /api/simulate\'s own docs, handed to the example as such', Boolean(docsWallet) && js.includes(`const EXAMPLE_WALLET = '${docsWallet}'`) && /dryRunWallet: EXAMPLE_WALLET,/.test(js) && /dryRunWallet, maxPremium/.test(search))
    // A guard that does not allow the buy names its reason code in the trader's view, a closed code and never its free text
    // (17.12: a node a block behind read as sequencer_unknown, and the page and the canary could only say "could not check").
    check('the Guard card\'s trader view names the guard\'s reason code when it does not allow, a code and nothing else', /!d\.allow && \/\^\[a-z\]\[a-z0-9_\]\{1,40\}\$\/\.test\(String\(d\.reason_code \|\| ''\)\) \? \['Reason', d\.reason_code\] : null/.test(js))
    check('...said to be an example, nobody\'s wallet, in plain words and in the trader\'s view', /an example address \(\$\{short\(e\.wallet\)\}, from Proof of Stock's docs; nobody's wallet\)/.test(js) && /`\$\{short\(e\.wallet\)\}: example from the docs`/.test(js) && /dry run is for an example address from Proof of Stock\\'s docs/.test(read('./stocks-demo-page.mjs')))
    check('...and a reader\'s own address, typed in the Developer view, takes its place', /dryWallet: from \|\| EXAMPLE_WALLET/.test(js) && /const wallet = onBehalfOf \|\| from \|\| dryRunWallet \|\| null/.test(buy))
  }
  check('a dry run or a quote that cannot tell is drawn with its reason, not as a success', /unknown: \$\{why\(e\.reason\)\}\. Not a pass\./.test(js) && /could not quote \$\{usd\(e\.usd\)\} of it right now: \$\{why\(e\.reason \|\| e\.result\)\}/.test(js) && /e\.result === 'would_succeed' \? 'ok' : e\.result === 'would_revert' \? 'bad' : 'warn'/.test(js) && /build_unverified: /.test(js))
  // Outside review, 30.11: a dry run that cannot confirm the swap ends the buy as unverified (exit 4), not as a pass.
  check('an unverified buy (exit 4) is drawn as unverified, and the dry run\'s unknown is never called a pass', /e\.code === 4 \? 'Unverified' : 'Stopped'/.test(js) && /: \$\{why\(e\.reason\)\}\. Not a pass\.`/.test(js) && /could not confirm this swap: nothing verified, nothing built\./.test(buy) && /\['wallet_mismatch', 'revert_with_success', 'unexpected_result'\]|wallet_mismatch: .*revert_with_success: .*unexpected_result: /s.test(js) && /return \{ \.\.\.stop\(4, 'unverified'/.test(buy))
  check('the token\'s own transfer rules are shown when simulate_buy reads them', /const rulesRow = \(t\) => \(t && t\.state \? \['Transfer rules'/.test(js) && (js.match(/rulesRow\(e\.transfers\)/g) || []).length === 3)
  for (const [step, file] of [['search', search], ['candidates', search], ['verdicts', search], ['pick', search], ['find', buy], ['guard_real', buy], ['passport', buy], ['quote', buy], ['no_quote', buy], ['dry_run', buy], ['link', buy], ['built', buy], ['stop', buy]]) {
    check(`it draws the examples' ${step} step`, new RegExp(`\\b${step}: \\(e\\) =>`).test(js) && file.includes(`step('${step}'`))
  }
  // Owner's alert, 17.12: GeckoTerminal limited the host's address, the search failed in the browser, and the agent
  // stopped. A third party's outage is said, and the agent goes on to the issuer-listed search.
  check('a market search that is out is drawn as out, marked for the canary, and the pick says so', /if \(e\.unavailable\) \{/.test(js) && /node\.dataset\.fallback = 'market_search'/.test(js) && /did not answer this browser: it limits how often one address may ask/.test(js) && /e\.how === 'market_search_unavailable' \? 'the market search did not answer'/.test(js) && /step\('candidates', \{ ticker, candidates: found, unavailable: searchDown \}\)/.test(search) && /searchDown \? 'market_search_unavailable' : 'issuer_search'/.test(search))
}

console.log('the list of tokens found, short (owner, 17.12)')
{
  // The very function the page runs, from its text: it uses nothing outside itself.
  const src = (js.match(/^function shortList \(rows, given, max = 5\) \{[\s\S]*?^\}$/m) || [])[0]
  check('the page shortens the list with one self-contained function', Boolean(src))
  const shortList = src ? new Function(src + '\nreturn shortList')() : () => ({ shown: [], hidden: {}, total: -1, label: '' })
  const V = (address, decision, symbol, allow = decision === 'listed') => ({ address, decision, symbol, allow })
  // 18, most liquid first as the market search lists them: the original sixth, CRCLB repeated, one CRCLc look-alike late.
  const list = [...Array.from({ length: 5 }, (_, i) => V('b' + i, 'impostor', 'CRCLB')), V('real', 'listed', 'CRCLc'), V('u1', 'not_listed', 'CRCL.D'),
    ...Array.from({ length: 6 }, (_, i) => V('c' + i, 'impostor', 'CRCLB')), V('lc', 'impostor', 'crclc'), V('u2', 'wrong_stock', 'CRCLX'), V('d1', 'impostor', 'CRCL'), V('b9', 'impostor', 'CRCLB'), V('u3', 'not_listed', 'CRCL2')]
  const short = (vs, ...more) => shortList(vs.map((v) => v.address), vs, ...more)
  const r = short(list)
  check('at most five rows show', list.length === 18 && r.shown.length === 5, JSON.stringify(r.shown))
  check('...the original first', r.shown[0] === 'real')
  check('...then three fakes, distinct symbols before repeats of one (CRCLc and CRCL before a second CRCLB)', r.shown.slice(1, 4).join() === 'b0,lc,d1', JSON.stringify(r.shown))
  check('...then one that is neither', r.shown[4] === 'u1')
  const hidden = list.filter((v) => !r.shown.includes(v.address))
  check('the hidden count is the hidden rows, by kind, and says so', r.total === 13 && hidden.length === 13 && r.hidden.fake === hidden.filter((v) => v.decision === 'impostor').length && r.hidden.unlisted === 2 && r.label === '+13 more: 11 look-alikes, 2 unlisted', JSON.stringify(r))
  const few = short([V('real', 'listed', 'CRCLc'), V('f', 'impostor', 'CRCLc')])
  check('five or fewer: all show and there is no button', few.shown.length === 2 && few.total === 0 && few.label === '')
  const odd = short([...Array.from({ length: 7 }, (_, i) => V('o' + i, 'listed', 'CRCLc')), V('x', 'unknown', 'CRCL')])
  check('...and the count holds whatever the kinds: originals past five and one not checked are counted too', odd.shown.length === 5 && odd.total === 3 && odd.label === '+3 more: 2 original, 1 not checked', JSON.stringify(odd))
  // The rows decide, not the verdicts: a row with no verdict is counted as not checked, a verdict with no row is not
  // counted at all, and a row judged twice is one row (outside review of #615).
  const rowsOnly = shortList(['real', 'f1', 'f2', 'f3', 'u', 'gone1', 'gone2'], [V('real', 'listed', 'CRCLc'), V('f1', 'impostor', 'A'), V('f2', 'impostor', 'B'), V('f3', 'impostor', 'C'), V('u', 'not_listed', 'D'), V('u', 'not_listed', 'D'), V('ghost', 'impostor', 'E')])
  check('the rows decide: a row with no verdict is counted, a verdict with no row is not, a row judged twice is one', rowsOnly.shown.join() === 'real,f1,f2,f3,u' && rowsOnly.total === 2 && rowsOnly.label === '+2 more: 2 not checked', JSON.stringify(rowsOnly))
  check('...and the page passes the rows it drew', /shortList\(rows\.map\(\(r\) => r\.dataset\.address\), e\.verdicts\)/.test(js))
  const capped = short(list, 3)
  check('the cap is the cap: at three, three show and the rest are counted', capped.shown.length === 3 && capped.total === 15, JSON.stringify(capped))
  check('the list is collapsed with a real button that says what it controls, and the card\'s own count stays the whole list\'s', /h\('button', \{ type: 'button', class: 'dm-more', 'aria-expanded': 'false', 'aria-controls': list\.id \}\)/.test(js) && /\$\{count\(e\.candidates\.length, 'token', 'tokens'\)\} on Base call themselves/.test(js) && /\.dm-cand\[hidden\] \{ display: none; \}/.test(read('stocks-web/demo.css')))
}

console.log('served')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-page-'))
const app = createStocksWeb({ listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
const { port } = await app.start(0, '127.0.0.1')
const origin = `http://127.0.0.1:${port}`
try {
  const r = await fetch(origin + '/stocks/demo')
  const page = await r.text()
  check('/demo answers the page', r.status === 200 && /text\/html/.test(r.headers.get('content-type')) && page.includes('<h1>Demo Agent <em>finds the real stock</em></h1>'))
  check('served /demo lets the browser reach KyberSwap and Base\'s RPC, nothing more', r.headers.get('content-security-policy') === demoCsp(SECURITY_HEADERS['content-security-policy']), r.headers.get('content-security-policy'))
  for (const p of ['/stocks/', '/stocks/api', '/stocks/status']) {
    const o = await fetch(origin + p)
    check(`${p} keeps connect-src 'self'`, directives(o.headers.get('content-security-policy'))['connect-src'] === "'self'")
  }
  // Each file the page loads, and each module those import, resolved the way a browser resolves it.
  const assets = [...page.matchAll(/(?:href|src)="((?:style|docs|demo|beacon)\.(?:css|js)\?v=[0-9a-f]{12})"/g)].map((m) => new URL(m[1], origin + '/stocks/demo').href)
  check('the page loads its two stylesheets of the site, its own, and its script', assets.length >= 4 && assets.some((a) => a.includes('/demo.js?v=')) && assets.some((a) => a.includes('/demo.css?v=')))
  for (const a of assets) check(`${new URL(a).pathname} answers 200`, (await fetch(a)).status === 200)
  // The guard's files, from the folder the page names, resolved the way a browser resolves their imports of one another.
  const folder = (page.match(/<body [^>]*data-guard="(guard\/[0-9a-f]{12}\/)"/) || [])[1]
  check('the page names a versioned folder for the guard\'s files', Boolean(folder), page.match(/<body [^>]*>/)?.[0])
  const base = new URL(folder || 'guard/', origin + '/stocks/demo')
  const search1 = new URL('examples/agent-search.mjs', base).href
  const modules = [[search1, '../packages/proofofstock-guard/examples/agent-search.mjs'], [new URL('./agent-buy.mjs', search1).href, '../packages/proofofstock-guard/examples/agent-buy.mjs'], [new URL('./router-call.mjs', search1).href, '../packages/proofofstock-guard/examples/router-call.mjs'], [new URL('../index.mjs', search1).href, '../packages/proofofstock-guard/index.mjs']]
  for (const [url, file] of modules) {
    const m = await fetch(url)
    const body = await m.text()
    check(`the versioned ${path.basename(file)} is the package's, byte for byte, as JavaScript, kept for good`, m.status === 200 && /javascript/.test(m.headers.get('content-type')) && body === read(file) && /immutable/.test(m.headers.get('cache-control') || ''), `${m.status} ${m.headers.get('cache-control')}`)
    const bare = await fetch(url.replace(folder, 'guard/'))
    check(`the unversioned ${path.basename(file)} is the same file, asked again every time`, bare.status === 200 && (await bare.text()) === read(file) && bare.headers.get('cache-control') === 'no-cache', bare.headers.get('cache-control'))
  }
  const other = await fetch(new URL('guard/000000000000/examples/agent-buy.mjs', origin + '/stocks/demo').href)
  check('another version of the guard is not served: an old page cannot run an old file', other.status === 404)
  check('the examples import the guard by the path the server serves it at', /^import \{ createGuard, DEFAULT_ENDPOINT, readIssuerList, ISSUER_OF, SYMBOL \} from '\.\.\/index\.mjs'$/m.test(buy) && /^import \{ createGuard, DEFAULT_ENDPOINT, MAX_BATCH \} from '\.\.\/index\.mjs'$/m.test(search))
} finally {
  await app.stop()
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
