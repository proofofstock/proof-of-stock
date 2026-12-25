// apps/tg-bot-visible.test.mjs: the Telegram bot is in sight, not only behind the footer's robot icon (owner, 17.12:
// an outside review read the site and concluded there was no bot). Pins:
//   - the landing's hero: a text link beside "Connect your agent", which stays the one filled button;
//   - the Impostor Report's own share row offers the bot; a case's share row does not (it is for passing the case on);
//   - every /token/<TICKER> page links the bot with the ticker as its deep link, and promises no alert it does not send;
//   - the docs' front page names the bot under Quick start;
//   - one username everywhere: @ProofofStockBot, the same as the footer's, opened in a new tab without a referrer;
//   - the deep link works (owner, 17.12): "/start <payload>" is answered exactly as the ticker or address sent as a
//     message; a payload Telegram would not carry, or not ours, gets the help and is never echoed.
// All fixtures here are synthetic. Run: node apps/tg-bot-visible.test.mjs
import fs from 'node:fs'
import { impostorsPage } from './stocks-impostors-page.mjs'
import { tokenPage, botLink } from './stocks-token-page.mjs'
import { replyFor, HELP, fromStartPayload, START_PAYLOAD_RE } from '../scripts/stocks/tg-bot.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const BOT = 'https://t.me/ProofofStockBot'
const NOW = Date.parse('2026-12-08T12:00:00Z')
// Every link to the bot: the username (with a ticker's payload on a token page), a new tab, no opener, no referrer.
const botLinks = (html) => [...html.matchAll(/<a\b[^>]*href="https:\/\/t\.me\/ProofofStockBot[^"]*"[^>]*>/g)].map((m) => m[0])
const wellFormed = (a, start = null) => a.includes(`href="${BOT}${start ? `?start=${start}` : ''}"`) && /target="_blank"/.test(a) && /rel="[^"]*noopener[^"]*noreferrer|rel="[^"]*noreferrer[^"]*noopener/.test(a)

console.log('the landing')
{
  const html = read('./stocks-web/index.html')
  const go = (html.match(/<p class="hero-go">[\s\S]*?<\/p>/) || [''])[0]
  check('the hero row has the bot beside "Connect your agent", after it', /class="hero-cta" id="hero-cta" href="#mcp">Connect your agent/.test(go) && go.indexOf('hero-cta') < go.indexOf('hero-tg') && /class="hero-tg" href="https:\/\/t\.me\/ProofofStockBot"/.test(go))
  check('...in words a person reads, with the robot icon of the footer', /aria-label="Check a token in Telegram"/.test(go) && /<span class="i i-bot" aria-hidden="true"><\/span><span class="wide-only">Check a token in Telegram<\/span>/.test(go))
  check('...and on a phone a short name, so it stays beside the button', /<span class="tg-short" aria-hidden="true">Telegram bot<\/span><\/a>/.test(go))
  check('...as a text link: "Connect your agent" stays the one filled button', (go.match(/class="hero-cta"/g) || []).length === 1 && !/hero-tg[^"]*btn|class="btn/.test(go))
  check('...a new tab without opener or referrer', botLinks(go).length === 1 && botLinks(go).every(wellFormed))
  check('the footer keeps its own link to the bot', /<a class="foot-ic" href="https:\/\/t\.me\/ProofofStockBot"/.test(html))
  const css = read('./stocks-web/style.css')
  check('the link has its style, a 44px target and a visible focus', /\.hero-tg \{[^}]*min-height: 44px/.test(css) && /\.hero-tg:focus-visible \{[^}]*outline/.test(css))
  check('...the short name only under 700px, where .wide-only hides the long one', /\.hero-tg \.tg-short \{ display: none; \}/.test(css) && /@media \(max-width: 700px\) \{[^\n]*\.hero-tg \.tg-short \{ display: inline; \}/.test(css))
}

console.log('the Impostor Report')
{
  const A = '0x' + 'ab'.repeat(20), L = '0x' + 'cd'.repeat(20)
  const row = { chain: 'base', address: A, symbol: 'NVDAx', name: 'x', imitates_symbol: 'NVDA', imitates_ticker: 'NVDA', listed_address: L, kinds: ['symbol'], first_seen_at: '2026-12-01T00:00:00Z', detected_at: '2026-12-01T00:00:00Z' }
  const assets = { css: 'a', docsCss: 'b', irCss: 'c' }
  const page = impostorsPage({ chains: { base: { rows: [row] }, robinhood: { rows: [] } }, origin: 'https://example.test', now: NOW, generatedAt: NOW, assets })
  const bars = [...page.matchAll(/<div class="ir-share"[^>]*aria-label="([^"]*)">([\s\S]*?)<\/div>/g)].map((m) => [m[1], m[2]])
  const report = bars.find(([l]) => l === 'Share the report')
  check('the report\'s share row offers the bot, last', report && /class="ir-btn ir-bot" href="https:\/\/t\.me\/ProofofStockBot"/.test(report[1]) && report[1].trim().endsWith('</a>') && />Check a contract in Telegram<\/a>/.test(report[1]))
  check('...a new tab without opener or referrer', report && botLinks(report[1]).length === 1 && botLinks(report[1]).every(wellFormed))
  check('...beside the share to Telegram, which stays a share', report && /href="https:\/\/t\.me\/share\/url\?/.test(report[1]))
  const one = impostorsPage({ chains: { base: { rows: [row] }, robinhood: { rows: [] } }, row, origin: 'https://example.test', now: NOW, generatedAt: NOW, assets })
  const caseBar = [...one.matchAll(/<div class="ir-share"[^>]*aria-label="Share this case">([\s\S]*?)<\/div>/g)].map((m) => m[1])
  check('a case\'s own share row does not: it passes that case on', caseBar.length === 1 && !caseBar[0].includes('ProofofStockBot'))
  check('the token line has its style in the docs sheet', /\.tk-tg \{[^}]*max-width/.test(read('./stocks-web/docs.css')))
  check('the button has its colour in the report\'s sheet', /\.ir-bot \{[^}]*--accent-hi/.test(read('./stocks-web/impostors.css')))
}

console.log('a token page')
{
  const page = tokenPage({ ticker: 'nvda', versions: [], lookalikes: { items: [], unavailable: [] }, faq: [], dataAt: NOW, now: NOW, assets: { css: 'a', docsCss: 'b' } })
  const look = (page.match(/<section id="lookalikes">[\s\S]*?<\/section>/) || [''])[0]
  const p = (look.match(/<p class="tk-tg">[\s\S]*?<\/p>/) || [''])[0]
  check('the look-alikes section ends with "Check NVDA in Telegram", and says what to send', />Check NVDA in Telegram<\/a>/.test(p) && /Found a contract that calls itself NVDA\? Send it there for the issuer's verdict/.test(p) && /@ProofofStockBot/.test(p))
  check('...its link carries the ticker as the deep link, in a new tab without opener or referrer', botLinks(p).length === 1 && wellFormed(botLinks(p)[0], 'NVDA'), botLinks(p).join(' '))
  check('...and promises no alert: the bot posts none to a person\'s chat', !/alert|notif|subscri/i.test(p))
  const odd = tokenPage({ ticker: 'BRK.B', versions: [], lookalikes: { items: [], unavailable: [] }, faq: [], dataAt: NOW, now: NOW, assets: { css: 'a', docsCss: 'b' } })
  const oddP = (odd.match(/<p class="tk-tg">[\s\S]*?<\/p>/) || [''])[0]
  check('a ticker with a dot is written as it is, and its payload carries _ for the dot (Telegram allows no dot)', /Check BRK\.B in Telegram/.test(oddP) && botLinks(oddP).length === 1 && wellFormed(botLinks(oddP)[0], 'BRK_B'), oddP)
  check('every payload the page writes is one Telegram carries, and the bot reads it back as the ticker', ['NVDA', 'BRK.B', 'BF-B', 'TSLA', 'A'].every((t) => { const u = botLink(t); const q = u.split('?start=')[1]; return q && START_PAYLOAD_RE.test(q) && fromStartPayload(q) === t }))
  check('a ticker Telegram cannot carry gets the bare link, never a broken one', botLink('A B') === BOT && botLink('\u0425') === BOT && botLink('X'.repeat(65)) === BOT && botLink('') === BOT)
}

console.log('the docs')
{
  const md = read('../docs/README.md')
  const quick = md.slice(md.indexOf('## Quick start'), md.indexOf('## Tutorials'))
  check('Quick start names the bot for a person without code', /\[@ProofofStockBot\]\(https:\/\/t\.me\/ProofofStockBot\) on Telegram/.test(quick))
}

console.log('what the links promise, the bot does')
{
  const api = async (p) => {
    if (p.startsWith('/api/find')) return { match: 'exact', matches: [{ chain: 'base', issuer: 'coinbase', symbol: 'NVDA', name: 'NVIDIA', address: '0x' + 'cd'.repeat(20) }] }
    throw new Error('not in this fixture')
  }
  check('a ticker gets the issuer\'s own contract', /Issuer-listed contracts/.test(await replyFor('NVDA', { api })) && (await replyFor('NVDA', { api })).includes('0x' + 'cd'.repeat(20)))
  check('/start alone is the help', (await replyFor('/start', { api })) === HELP && (await replyFor('/start@ProofofStockBot', { api })) === HELP)
  check('the help says what to send', /a contract address/.test(HELP) && /a ticker or company name/.test(HELP))
}

console.log('the deep link: a payload is answered as the message would be')
{
  const asked = []
  const A = '0x' + 'ab'.repeat(20)
  const api = async (p) => {
    asked.push(p)
    if (p.startsWith('/api/find?q=NVDA')) return { match: 'exact', matches: [{ chain: 'base', issuer: 'coinbase', symbol: 'NVDA', name: 'NVIDIA', address: '0x' + 'cd'.repeat(20) }] }
    if (p.startsWith('/api/find')) return { match: 'none', matches: [], did_you_mean: [] }
    if (p.startsWith('/verify')) return { listed: false, impostor: { kinds: ['symbol'], imitates_symbol: 'NVDA', listed_address: '0x' + 'cd'.repeat(20) } }
    throw new Error('not in this fixture')
  }
  check('/start NVDA is answered exactly as NVDA', (await replyFor('/start NVDA', { api })) === (await replyFor('NVDA', { api })))
  check('...and in a group, /start@ProofofStockBot NVDA too', (await replyFor('/start@ProofofStockBot NVDA', { api })) === (await replyFor('NVDA', { api })))
  check('/start <0x address> is answered exactly as the address', (await replyFor('/start ' + A, { api })) === (await replyFor(A, { api })) && /LOOK-ALIKE/.test(await replyFor('/start ' + A, { api })))
  asked.length = 0
  await replyFor('/start BRK_B', { api })
  check('/start BRK_B asks for BRK.B', asked.length === 1 && asked[0] === '/api/find?q=BRK.B', asked.join(' '))
  const unknown = await replyFor('/start ZQXW', { api })
  check('a payload that matches nothing is not echoed either', /No issuer-listed token matches that/.test(unknown) && !unknown.includes('ZQXW'))
  const bad = ['/start <b>x</b>', '/start a.b', '/start ' + 'A'.repeat(65), '/start NVDA extra', '/start \u0422\u0435\u0441\u043b\u0430', '/start a"b', '/start %3Cscript%3E']
  asked.length = 0
  const replies = await Promise.all(bad.map((t) => replyFor(t, { api })))
  check('a payload Telegram would not carry gets the help, asks nothing and echoes nothing', replies.every((r) => r === HELP) && asked.length === 0, replies.map((r, i) => r === HELP ? '' : bad[i]).join('|'))
  check('the payload rule is Telegram\'s: A-Z, a-z, 0-9, _ and -, 1 to 64', START_PAYLOAD_RE.test('A'.repeat(64)) && !START_PAYLOAD_RE.test('A'.repeat(65)) && !START_PAYLOAD_RE.test('') && START_PAYLOAD_RE.test('a_b-C9') && !START_PAYLOAD_RE.test('a.b'))
}

console.log('one username everywhere')
{
  const sources = ['./stocks-web/index.html', './stocks-impostors-page.mjs', './stocks-token-page.mjs', '../docs/README.md'].map(read).join('\n')
  const names = new Set([...sources.matchAll(/t\.me\/([A-Za-z0-9_]+)/g)].map((m) => m[1]).filter((n) => /bot$/i.test(n)))
  check('every bot link is t.me/ProofofStockBot', names.size === 1 && names.has('ProofofStockBot'), [...names].join(','))
  check('only the token page writes a ?start= payload, and only through botLink', !/t\.me\/ProofofStockBot\?/.test(sources) && /\$\{BOT\}\?start=\$\{p\}/.test(read('./stocks-token-page.mjs')))
  check('no "checker" in the new words', !/checker/i.test(sources.match(/Check [^<]{0,30} in Telegram[^<]*/g)?.join(' ') || ''))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log('\nFAILURES:\n' + failures.join('\n')); process.exit(1) }
