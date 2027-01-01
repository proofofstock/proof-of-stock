// apps/token-page.test.mjs: /token/<TICKER>, one server-rendered page per share for search and answer engines. Pins:
//   - the versions: every issuer list's record of the share (by ticker, widened by ISIN), each with its verdict (listed,
//     paused, held), its full contract, the issuer's price with its age and the chain's gap from a CURRENT reading only;
//   - answer first: a short lead says who lists a token, on which chain, the look-alike count and its time; the paragraph
//     with one plain sentence per version, which token is whose and its contract, stays on the page after the cards;
//   - the FAQ in the JSON-LD is the FAQ on the page, word for word, 3 to 5 questions, with a breadcrumb and dateModified;
//   - a look-alike is its contract and what it copies, never its own symbol or name, never its deployer;
//   - served: any case or an issuer's symbol moves to the ticker in capitals, an unknown ticker is a 404 that points to
//     the search, cached like /now, readable with no script, in the sitemap, linked from the passport and the search;
//   - llms.txt carries example questions, each with a real route or MCP tool, and no live value.
//
// All fixtures here are synthetic. Run: node apps/token-page.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb, SECURITY_HEADERS, EXAMPLE_QUESTIONS, llmsTxt } from './stocks-web.mjs'
import { tokenPage, notFoundPage, versionsOf, lookalikesOf, tokenFaq, dataTime, resolveTicker, tickerOf, titleOf, descriptionOf, othersSentence, uncheckedWords, LOOKALIKES_SHOWN } from './stocks-token-page.mjs'
import { tokenJsonLd, sitemapUrls } from './stocks-seo.mjs'
import { toolsFor } from './stocks-mcp-http.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')

const NOW = Date.parse('2026-11-08T14:00:00Z')
const A = '0x' + 'aa'.repeat(20), R = '0x' + 'cc'.repeat(20), O = '0x' + 'ab'.repeat(20), H = '0x' + 'ad'.repeat(20)
const F1 = '0x' + 'f1'.repeat(20), F2 = '0x' + 'f2'.repeat(20), DEPLOYER = '0x' + 'de'.repeat(20)
const ISIN = 'US67066G1040'
const latest = (addr, iso, premium) => ({ token_address: addr, observed_at: iso, premium, premium_refused: null, dex_price_usd: 181, reference: { kind: 'nav_total_return', price_usd: 180, updated_at: '2026-11-08T12:00:00Z' } })
const rec = (o) => ({ chain_id: 8453, multiplier: 1, paused: [], reference: null, ...o })

console.log('the versions of a share')
const chains = {
  base: {
    trusted: [rec({ issuer: 'coinbase', symbol: 'NVDAc', name: 'NVIDIA', isin: ISIN, address: A, reference: { price_usd: 180, updated_at: '2026-11-08T12:00:00Z' } }), rec({ issuer: 'coinbase', symbol: 'TSLAc', name: 'Tesla', isin: 'US88160R1014', address: '0x' + '0b'.repeat(20) })],
    held: new Map([[H, { reason: 'awaiting_factory_confirmation' }]]),
    raw: null, co: [], window: { byToken: new Map([[A, { latest: latest(A, '2026-11-08T13:45:00Z', 0.0056) }]]) },
  },
  robinhood: {
    trusted: [rec({ issuer: 'robinhood', symbol: 'NVDA', name: 'NVIDIA Robinhood Token', isin: ISIN, address: R })],
    held: new Map(), raw: null,
    co: [{ issuer: 'ondo', at: NOW, records: [rec({ issuer: 'ondo', symbol: 'NVDAon', name: 'NVIDIA (Ondo Tokenized)', isin: ISIN, address: O })] }],
    // A reading an hour old is history: never shown as current.
    window: { byToken: new Map([[R, { latest: latest(R, '2026-11-08T13:00:00Z', 0.02) }]]) },
  },
}
chains.base.raw = [...chains.base.trusted, rec({ issuer: 'coinbase', symbol: 'NVDAc', name: 'NVIDIA', isin: ISIN, address: H })]
chains.robinhood.raw = chains.robinhood.trusted
{
  check('a ticker is the symbol without its issuer\'s own suffix, in capitals', tickerOf({ issuer: 'coinbase', symbol: 'NVDAc' }) === 'NVDA' && tickerOf({ issuer: 'ondo', symbol: 'TSLAon' }) === 'TSLA' && tickerOf({ issuer: 'robinhood', symbol: 'brk.b' }) === 'BRK.B' && tickerOf({ issuer: 'robinhood', symbol: 'ABC' }) === 'ABC')
  check('a word resolves to its ticker: any case, or an issuer\'s symbol', resolveTicker(chains, 'nvda') === 'NVDA' && resolveTicker(chains, 'NVDAc') === 'NVDA' && resolveTicker(chains, 'nvdaon') === 'NVDA' && resolveTicker(chains, 'ZZZZ') === null && resolveTicker(chains, '') === null)
  const v = versionsOf({ ticker: 'NVDA', chains, now: NOW, staleS: 1800 })
  check('every issuer list\'s version: Coinbase, Robinhood, Ondo and the held one, listed first', v.map((x) => `${x.issuer}:${x.status}`).join() === 'coinbase:listed,ondo:listed,robinhood:listed,coinbase:held', v.map((x) => `${x.issuer}:${x.status}`).join())
  check('another share never joins (TSLAc is not NVDA)', !v.some((x) => x.symbol === 'TSLAc'))
  const cb = v[0], rh = v.find((x) => x.issuer === 'robinhood'), on = v.find((x) => x.issuer === 'ondo')
  check('a current reading gives the issuer\'s price with its age, the chain\'s price and the gap', cb.reference_price_usd === 180 && cb.reference_age_s === 7200 && cb.dex_price_usd === 181 && cb.premium === 0.0056 && cb.reading_age_s === 900)
  check('a reading older than the staleness is not current: no chain price, no gap', rh.premium == null && rh.dex_price_usd == null && rh.premium_refused === 'no_current_reading')
  check('a co-issuer\'s version is said unpriced, never 0', on.priced === false && on.premium == null && on.reference_price_usd == null)
  check('a held listing carries its reason and no verdict', v[3].status === 'held' && v[3].held_reason === 'awaiting_factory_confirmation' && v[3].address === H)
  const paused = versionsOf({ ticker: 'NVDA', chains: { base: { ...chains.base, trusted: [{ ...chains.base.trusted[0], paused: ['mint'] }] } }, now: NOW, staleS: 1800 })
  check('an issuer that reports a token paused makes it "paused", with what is paused', paused[0].status === 'paused' && paused[0].paused.join() === 'mint')
  // A list that publishes no pause state (Ondo, Dinari): paused null, unknown, never [] read as "not paused" (owner, 15.12).
  const noPause = versionsOf({ ticker: 'NVDA', chains: { base: { ...chains.base, trusted: [{ ...chains.base.trusted[0], paused: null }] } }, now: NOW, staleS: 1800 })
  check('a list with no pause state keeps paused null (unknown), not [], and is not called paused', noPause[0].paused === null && noPause[0].status === 'listed')
  check('the ISIN widens a share: a record with another symbol but the same ISIN joins', versionsOf({ ticker: 'NVDA', chains: { robinhood: { ...chains.robinhood, co: [{ issuer: 'ondo', records: [rec({ issuer: 'ondo', symbol: 'NVIDIA1', isin: ISIN, address: O })] }] } }, now: NOW, staleS: 1800 }).some((x) => x.symbol === 'NVIDIA1'))
}

console.log('look-alikes: a contract and what it copies, never its own text')
const impostorItems = {
  base: [
    { address: F1, symbol: 'NVDAc-AIRDROP', name: 'Claim free NVDA at evil dot example', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: A, first_seen_at: '2026-11-07T06:00:00Z', deployer: DEPLOYER },
    { address: '0x' + 'f9'.repeat(20), symbol: 'TSLAc', name: 'x', kind: 'registry_symbol', ticker: 'TSLA', registry_symbol: 'TSLAc', registry_address: '0x' + '0b'.repeat(20), first_seen_at: '2026-11-07T06:00:00Z' },
  ],
  robinhood: null,
}
const v = versionsOf({ ticker: 'NVDA', chains, now: NOW, staleS: 1800 })
const la = lookalikesOf({ ticker: 'NVDA', versions: v, impostors: impostorItems })
{
  check('a look-alike of one of the share\'s versions is listed; another share\'s is not', la.items.length === 1 && la.items[0].address === F1)
  check('only our fields leave: address, chain, kind, the issuer symbol it copies, first seen', JSON.stringify(Object.keys(la.items[0]).sort()) === JSON.stringify(['address', 'chain', 'copies', 'first_seen_at', 'kind']))
  check('a chain whose list cannot be given is named, not counted as none', la.unavailable.join() === 'robinhood')
  check('a version\'s own address is never its own look-alike', lookalikesOf({ ticker: 'NVDA', versions: v, impostors: { base: [{ address: A, ticker: 'NVDA', registry_address: A }] } }).items.length === 0)
}

console.log('answer first, and the FAQ the page shows')
const faq = tokenFaq({ ticker: 'NVDA', versions: v, lookalikes: la, missing: [], staleCo: [] })
const dataAt = dataTime({ versions: v, listsReadAt: [NOW - 60e3] })
const page = tokenPage({ ticker: 'NVDA', versions: v, lookalikes: la, faq, dataAt, missing: [], staleCo: [], now: NOW, assets: { css: '../style.css?v=1', docsCss: '../docs.css?v=1' } })
{
  // The look-alikes are the public window only (owner, 17.12): the page never says "none" for longer than it covers.
  const empty = { items: [], unavailable: [] }
  const ans = (tokenFaq({ ticker: 'NVDA', versions: v, lookalikes: empty, missing: [], staleCo: [] }).find((x) => x.q.endsWith('tokens not authorized by the issuer?')) || {}).a || ''
  const ansSome = (tokenFaq({ ticker: 'NVDA', versions: v, lookalikes: { items: la.items, unavailable: [] }, missing: [], staleCo: [] }).find((x) => x.q.endsWith('tokens not authorized by the issuer?')) || {}).a || ''
  const emptyPage = tokenPage({ ticker: 'NVDA', versions: v, lookalikes: empty, faq, dataAt, missing: [], staleCo: [], now: NOW, assets: { css: 'a', docsCss: 'b' } })
  check('no look-alike in the window: the answer and the page say "in the last 14 days", never "right now"', /^None flagged in the last 14 days; an older look-alike can still be traded\./.test(ans) && emptyPage.includes('None flagged in the last 14 days.') && !/None flagged right now/.test(ans + emptyPage), ans)
  check('...and a count says its window too', la.items.length === 1 && ansSome.startsWith('In the last 14 days we have flagged'), ansSome)
  // A caller that passes neither list field has not read the lists (outside audit, 18.12): no "none flagged", and the
  // "which are real" answer rules nothing out.
  const blind = tokenFaq({ ticker: 'NVDA', versions: v, lookalikes: empty })
  const blindReal = (blind.find((x) => x.q.startsWith('Which')) || {}).a || ''
  check('no list field given: no look-alike answer at all, and no other contract ruled out', !blind.some((x) => x.q.startsWith('Are there fake')) && /were not checked/.test(blindReal) && !/Any other contract/.test(blindReal) && !/On (Base|Robinhood Chain), any other/.test(blindReal), blindReal)
  const blindPage = tokenPage({ ticker: 'NVDA', versions: v, lookalikes: empty, faq: blind, dataAt, now: NOW, assets: { css: 'a', docsCss: 'b' } })
  check('...and the page given no list field says the lists were not read', /were not checked/.test(blindPage) && !/Any other contract that calls itself NVDA/.test(blindPage))
  // Only one of the two given (outside audit of #618, 18.12): the other is of unknown state, so still nothing is clean.
  for (const [label, given] of [['staleCo left out', { missing: [] }], ['missing left out', { staleCo: [] }]]) {
    const f = tokenFaq({ ticker: 'NVDA', versions: v, lookalikes: empty, ...given })
    const real = (f.find((x) => x.q.startsWith('Which')) || {}).a || ''
    check(`${label}: no look-alike answer, nothing ruled out`, !f.some((x) => x.q.startsWith('Are there')) && /were not checked/.test(real) && !/Any other contract/.test(real), real)
    const pg = tokenPage({ ticker: 'NVDA', versions: v, lookalikes: empty, faq: f, dataAt, ...given, now: NOW, assets: { css: 'a', docsCss: 'b' } })
    check(`...and the page with ${label} says the lists were not read`, /were not checked/.test(pg) && !/Any other contract that calls itself NVDA/.test(pg))
  }
}
{
  const first = (page.match(/<section id="in-words">\s*<h2>[^<]*<\/h2>\s*<p class="tk-answer">([\s\S]*?)<\/p>/) || [])[1] || ''
  check('the paragraph kept on the page answers which tokens are real, with each full contract', first.startsWith(`NVDA&#39;s tokens authorized by their issuers are NVDAc by Coinbase on Base at ${A}, `) && first.includes(`NVDA by Robinhood on Robinhood Chain at ${R}`) && first.includes(`by Ondo on Robinhood Chain at ${O}`) && / \(on the issuer&#39;s own published list, checked 8 Nov 2026, 13:59 UTC\); 1 look-alike flagged in the last 14 days, not authorized by the issuer, copies NVDA on Base, the only chains whose look-alikes could be counted\./.test(first) && first.includes(`NVDAc on Base is Coinbase&#39;s tokenized NVIDIA share; its contract is ${A}.`) && first.includes(`NVDA on Robinhood Chain is Robinhood&#39;s tokenized NVIDIA share; its contract is ${R}.`) && first.includes(O), first.slice(0, 300))
  check('the held listing is said held, never as the issuer\'s token', first.includes(`is on Coinbase&#39;s list at ${H}, but the chain does not back that listing yet`))
  check('3 to 5 questions', faq.length >= 3 && faq.length <= 5, String(faq.length))
  check('the questions ask is it real, its contract and its gap', faq.some((f) => /^Which NVDA stock tokens are authorized by their issuer\?$/.test(f.q)) && faq.some((f) => /^What is the contract address of NVDAc on Base\?$/.test(f.q)) && faq.some((f) => /^How far is NVDAc from its reference price\?$/.test(f.q)))
  // Owner, 17.12: the question asked is "was it issued with the issuer's permission?". "Authorized" only for a token on the
  // issuer's own published list, saying that this is what it means; never for a held listing.
  const auth = faq.find((f) => f.q === 'Is NVDAc on Base authorized by Coinbase?')
  check('it asks whether a token is authorized by its issuer, and says authorized means on the issuer\'s own published list', auth && auth.a.startsWith(`Yes, at ${A}: that exact contract is on Coinbase's own published list, which is what authorized by the issuer means here.`) && /which is what authorized by the issuer means here/.test(faq[0].a), auth && auth.a)
  // Whole answers (outside review, 17.12): the only answer that may name the held address is the "Yes" one, word for word.
  const heldYes = `Yes, at ${A}: that exact contract is on Coinbase's own published list, which is what authorized by the issuer means here. Coinbase's list on Base also names ${H} (held for now with no verdict). A token with the same symbol at an address not on that list is not authorized by Coinbase.`
  check('a held listing is never called authorized', !first.split(/(?<=\.) /).some((x) => x.includes(H) && /authorized/.test(x)) && faq.every((f) => !f.a.includes(H) || f.a === heldYes), faq.map((f) => f.a).filter((a) => a.includes(H)).join(' | '))
  check('the gap answer is the reading\'s own numbers', faq.find((f) => /How far/.test(f.q)).a === 'On Base, NVDAc trades at $181.00, +0.56% against Coinbase\'s reference price of $180.00 (the reference is 2 h old; read 15 min ago).')
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  check('every question and answer is on the page, in the same words', faq.every((f) => page.includes(`<h3>${esc(f.q)}</h3>`) && page.includes(`<p>${esc(f.a)}</p>`)))
  check('each version is a card with its full contract, copyable, its verdict and its passport link', page.includes(`<code class="tk-addr">${A}</code>`) && page.includes(`href="../?chain=base&amp;address=${A}"`) && /Issuer-listed<\/span>/.test(page) && /Held: no verdict/.test(page))
  check('a reading that is not current says so', page.includes('no current reading'))
  check('no look-alike\'s own symbol, name or deployer reaches the page', !page.includes('AIRDROP') && !page.includes('evil') && !page.includes(DEPLOYER) && page.includes(F1))
  check('the check-before-you-buy steps name the tools that do it', /How to check a token of NVDA before you buy/.test(page) && page.includes('verify_stock_tokens') && page.includes('simulate_buy'))
  check('readable with no script: no script but the beacon, no inline style or handler', !/<script(?![^>]*src=)|<style|\sstyle=|\son[a-z]+=/.test(page))
  const ADVICE = /\b(profit\w*|deals?|bargain\w*|cheap\w*|opportunit\w*|arbitrage\w*|undervalued|overvalued|recommend\w*|upside)\b/i
  check('no word of advice', !ADVICE.test(page.replace(/<[^>]+>/g, ' ')), (page.replace(/<[^>]+>/g, ' ').match(ADVICE) || [])[0])
  const many = lookalikesOf({ ticker: 'NVDA', versions: v, impostors: { base: Array.from({ length: LOOKALIKES_SHOWN + 3 }, (_, i) => ({ address: '0x' + String(i).padStart(40, '7'), ticker: 'NVDA', registry_address: A, kind: 'registry_symbol' })) } })
  const big = tokenPage({ ticker: 'NVDA', versions: v, lookalikes: many, faq, dataAt, now: NOW, assets: { css: 'a', docsCss: 'b' } })
  check(`at most ${LOOKALIKES_SHOWN} look-alikes listed, the rest a count and a link`, (big.match(/<tr><td>Base<\/td>/g) || []).length === LOOKALIKES_SHOWN && big.includes('3 more in <a href="../impostors">the Impostor Report</a> and <a href="../api/impostors">'))
  const ld = tokenJsonLd({ site: 'https://s.example', url: 'https://s.example/token/NVDA', ticker: 'NVDA', title: 't', description: 'd', logo: 'l', faq, dateModified: new Date(dataAt).toISOString() })
  const g = ld['@graph']
  const fp = g.find((n) => n['@type'] === 'FAQPage'), bc = g.find((n) => n['@type'] === 'BreadcrumbList'), wp = g.find((n) => n['@type'] === 'WebPage')
  check('JSON-LD: a FAQPage of the same questions and answers', fp && fp.mainEntity.length === faq.length && fp.mainEntity.every((q, i) => q['@type'] === 'Question' && q.name === faq[i].q && q.acceptedAnswer.text === faq[i].a))
  check('JSON-LD: a breadcrumb home → ticker', bc && bc.itemListElement.map((x) => x.name + '@' + x.item).join() === 'Proof of Stock@https://s.example/,NVDA@https://s.example/token/NVDA')
  check('JSON-LD: dateModified is the newest data behind the page', wp.dateModified === '2026-11-08T13:59:00.000Z' && wp.breadcrumb['@id'] === bc['@id'])
}

console.log('the short lead at the top')
{
  const leadOf = (o) => {
    const p = tokenPage({ ticker: 'NVDA', versions: v, lookalikes: la, faq, dataAt, missing: [], staleCo: [], now: NOW, assets: { css: 'a', docsCss: 'b' }, ...o })
    return ((p.match(/<\/h1>\s*<div class="tk-lead">([\s\S]*?)<\/div>/) || [])[1] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  }
  const all = { items: la.items, unavailable: [] }
  const whole = leadOf({ lookalikes: all })
  check('the lead: issuers and chains, the held listing, the count and its time, no address', whole === '3 issuers list a token of NVIDIA: Coinbase on Base, Ondo on Robinhood Chain and Robinhood on Robinhood Chain. 1 more listing is held with no verdict yet. 1 look-alike flagged in the last 14 days. Checked 8 Nov 2026, 13:59 UTC. Full contracts are on the cards below.', whole)
  check('the lead comes before the cards, and the full paragraph after them', page.indexOf('class="tk-lead"') < page.indexOf('id="versions"') && page.indexOf('id="versions"') < page.indexOf('class="tk-answer"'))
  const one = leadOf({ lookalikes: all, versions: v.filter((x) => x.issuer === 'coinbase' && x.status !== 'held') })
  check('one issuer is said in the singular', one.startsWith('1 issuer lists a token of NVIDIA: Coinbase on Base. '), one)
  const partial = leadOf({})
  check('the lead says on which chains the look-alikes were counted', partial.includes('1 look-alike flagged in the last 14 days on Base, the only chains that could be counted.'), partial)
  const unreadLists = leadOf({ lookalikes: { items: [], unavailable: ['base', 'robinhood'] } })
  check('look-alike lists not read are never a zero in the lead', unreadLists.includes('Look-alikes could not be counted right now.') && !unreadLists.includes('No look-alike'), unreadLists)
  const staleAll = leadOf({ missing: ['base', 'robinhood'] })
  check('lists not read lately: the lead names no issuer and says what was not checked', staleAll.startsWith('No token of NVIDIA is confirmed on an issuer&#39;s list right now: the list was not read lately.') && staleAll.includes('Not checked right now: Base and Robinhood Chain.'.replace(/'/g, '&#39;')) && !/Coinbase on Base/.test(staleAll), staleAll)
}

console.log('the sitemap')
{
  const urls = sitemapUrls({ site: 'https://s.example', docs: [], symbols: { base: ['NVDAc'] }, tickers: ['NVDA', 'TSLA', 'NVDA'] }).map((u) => u.loc)
  check('one /token page per ticker, once; the passports by short link are not listed (a query URL, SEO structure 12.12)', urls.filter((u) => u === 'https://s.example/token/NVDA').length === 1 && urls.includes('https://s.example/token/TSLA') && !urls.some((u) => u.includes('?')))
  check('a ticker is percent-encoded in its URL', sitemapUrls({ site: 'x', docs: [], tickers: ['A&B'] }).some((u) => u.loc === 'x/token/A%26B'))
}

console.log('llms.txt: example questions')
{
  const t = llmsTxt(new Map([['README.md', '# x']]), 'https://s.example', '0.0.0')
  const sec = (t.split('## Example questions\n')[1] || '').split('\n## ')[0]
  const lines = sec.split('\n').filter((l) => l.startsWith('- '))
  check('5 to 8 questions, each with its answer after an arrow', lines.length >= 5 && lines.length <= 8 && lines.every((l) => / → /.test(l)), String(lines.length))
  check('the first asks which tokens are real and answers with the ticker page', /^- Which NVDA stock tokens are real, and what are their contracts\? → GET https:\/\/s\.example\/token\/NVDA/.test(lines[0]))
  const tools = new Set(toolsFor(24).map((x) => x.name))
  const named = [...sec.matchAll(/MCP ([a-z_]+)/g)].map((m) => m[1])
  check('every MCP tool it names exists', named.length >= 4 && named.every((n) => tools.has(n)), named.filter((n) => !tools.has(n)).join())
  check('no live value: no price, percentage or real address in the answers', !/\$\d+\.\d|\d+(\.\d+)?%|0x[0-9a-f]{40}/i.test(sec) && EXAMPLE_QUESTIONS.length === lines.length)
}

console.log('the 404 page')
{
  const nf = notFoundPage({ word: 'ZZQ<x>', suggest: ['ZQ'], assets: { css: 'a', docsCss: 'b' } })
  check('it says no issuer lists it, points to the search and the nearest tickers, and is not indexed', nf.includes('No issuer lists a token for “ZZQ&lt;x&gt;”') && nf.includes('href="../?q=ZZQ%3Cx%3E"') && nf.includes('<a href="ZQ">ZQ</a>') && nf.includes('<meta name="robots" content="noindex">') && !nf.includes('<x>'))
}

console.log('a chain not checked: no answer rules out what it may hold')
{
  const vb = v.filter((x) => x.chain === 'base')
  const lb = lookalikesOf({ ticker: 'NVDA', versions: vb, impostors: { base: impostorItems.base } })
  const fm = tokenFaq({ ticker: 'NVDA', versions: vb, lookalikes: lb, missing: ['robinhood'], staleCo: [] })
  const real = fm.find((f) => /authorized by their issuer\?$/.test(f.q)).a
  check('the "which are real" answer names the chain not checked, and rules out others only on the chains read', real.includes('Robinhood Chain was not checked') && real.includes('On Base, any other contract that calls itself NVDA is not one of these issuers\' tokens.') && !real.includes('Any other contract'), real)
  check('no "none flagged" answer while a chain is not checked', !fm.some((f) => /not authorized/.test(f.q)))
  const none = tokenFaq({ ticker: 'TSLA', versions: [], lookalikes: { items: [], unavailable: [] }, missing: ['robinhood'], staleCo: [] })[0].a
  check('with nothing found on the chains read, the answer still says a chain was not checked', none.includes('Robinhood Chain was not checked'), none)
  const pm = tokenPage({ ticker: 'NVDA', versions: vb, lookalikes: lb, faq: fm, dataAt, missing: ['robinhood'], staleCo: [], now: NOW, assets: { css: 'a', docsCss: 'b' } })
  const first = (pm.match(/<p class="tk-answer">([\s\S]*?)<\/p>/) || [])[1] || ''
  check('the first paragraph says so too, never the unqualified sentence', first.includes('Robinhood Chain was not checked') && !first.includes('Any other contract'), first)
  const listedB = vb.filter((x) => x.status !== 'held')
  check('the title says which chains were read', titleOf('NVDA', 'NVIDIA', listedB, ['robinhood']).startsWith('NVDA (NVIDIA) stock tokens on Base: ') && !titleOf('NVDA', 'NVIDIA', listedB).includes(' on Base:'))
  check('the description names the chain not checked', descriptionOf('NVDA', 'NVIDIA', listedB, ['robinhood']).includes('Robinhood Chain not checked right now.') && !descriptionOf('NVDA', 'NVIDIA', listedB).includes('not checked'))
  check('with every list read, the sentence is the plain one', othersSentence('NVDA', []) === 'Any other contract that calls itself NVDA is not one of these issuers\' tokens.')
}

console.log('a co-issuer list not read lately is a list not checked')
{
  const vb = v.filter((x) => x.chain === 'base')
  const lb = lookalikesOf({ ticker: 'NVDA', versions: vb, impostors: { base: impostorItems.base } })
  const ONDO_STALE = [{ chain: 'robinhood', issuer: 'ondo' }]
  const fc = tokenFaq({ ticker: 'NVDA', versions: vb, lookalikes: lb, staleCo: ONDO_STALE, missing: [] })
  const real = fc.find((f) => /authorized by their issuer\?$/.test(f.q)).a
  check('the "which are real" answer names the co-issuer list not checked, and rules out others only where every list was read', real.includes('Ondo\'s list on Robinhood Chain was not checked') && real.includes('On Base, any other contract') && !real.includes('Any other contract'), real)
  check('no "none flagged" answer while a co-issuer list is not checked', !fc.some((f) => /not authorized/.test(f.q)))
  const none = tokenFaq({ ticker: 'AMD', versions: [], lookalikes: { items: [], unavailable: [] }, staleCo: ONDO_STALE, missing: [] })[0].a
  check('with nothing found, the answer still names the co-issuer list not checked', none.includes('Ondo\'s list on Robinhood Chain was not checked'), none)
  const pc = tokenPage({ ticker: 'NVDA', versions: vb, lookalikes: lb, faq: fc, dataAt, staleCo: ONDO_STALE, missing: [], now: NOW, assets: { css: 'a', docsCss: 'b' } })
  const first = (pc.match(/<p class="tk-answer">([\s\S]*?)<\/p>/) || [])[1] || ''
  check('the first paragraph names it too', first.includes('Ondo&#39;s list on Robinhood Chain was not checked') && !first.includes('Any other contract'), first)
  check('the description names it', descriptionOf('NVDA', 'NVIDIA', vb, [], ONDO_STALE).includes('Ondo\'s list on Robinhood Chain not checked right now.'))
  // Outside review, 17.12: the first sentence is the one an answer engine quotes; a chain whose co-issuer list was not
  // read lately is not a chain whose look-alikes were counted.
  check('the lead never counts look-alikes on a chain whose co-issuer list was not read lately', first.includes('copies NVDA on Base, the only chains whose look-alikes could be counted'), first.slice(0, 400))
  // Its count too: a look-alike on that chain may be the co-issuer's new contract, so it is not counted as not authorized.
  const lr = lookalikesOf({ ticker: 'NVDA', versions: vb, impostors: { base: impostorItems.base, robinhood: [{ address: '0x' + 'e1'.repeat(20), ticker: 'NVDA', registry_address: R, kind: 'registry_symbol', first_seen_at: '2026-11-07T07:00:00Z' }] } })
  const pr = tokenPage({ ticker: 'NVDA', versions: vb, lookalikes: lr, faq: fc, dataAt, staleCo: ONDO_STALE, missing: [], now: NOW, assets: { css: 'a', docsCss: 'b' } })
  const firstR = (pr.match(/<p class="tk-answer">([\s\S]*?)<\/p>/) || [])[1] || ''
  check('the lead counts only the look-alikes on the chains it names as counted', lr.items.length === 2 && firstR.includes('1 look-alike flagged in the last 14 days, not authorized by the issuer, copies NVDA on Base, the only chains'), firstR.slice(0, 500))
  check('a chain not read at all is named once, not again for its co-issuer list', uncheckedWords(['robinhood'], ONDO_STALE).join('|') === 'Robinhood Chain')
}

console.log('another address: "not authorized" only where that list was read and names nothing else')
{
  const vb = v.filter((x) => x.chain === 'base' && x.status !== 'held')
  const yes = (f) => f.find((x) => /^Is NVDAc on Base authorized by Coinbase\?$/.test(x.q)).a
  const fresh = yes(tokenFaq({ ticker: 'NVDA', versions: vb, lookalikes: null, missing: [], staleCo: [] }))
  check('with Coinbase\'s list read and nothing held, another address is not authorized', fresh.endsWith('A token with the same symbol at any other address is not on Coinbase\'s list, so it is not authorized by Coinbase.'), fresh)
  const asked = (o) => tokenFaq({ ticker: 'NVDA', versions: vb, lookalikes: null, missing: [], staleCo: [], ...o }).some((x) => /^Is NVDAc on Base authorized by Coinbase\?$/.test(x.q))
  check('no "Yes, authorized" from a list not read lately', asked({}) && !asked({ staleCo: [{ chain: 'base', issuer: 'coinbase' }] }) && !asked({ missing: ['base'] }))
  const held = yes(tokenFaq({ ticker: 'NVDA', versions: v, lookalikes: null, missing: [], staleCo: [] }))
  check('with a held listing of the same issuer, the answer names it and rules out only addresses off the list', held.includes(`Coinbase's list on Base also names ${H} (held for now with no verdict).`) && !held.includes('any other address'), held)
  // An issuer can list two contracts on one chain: the second is on its list whatever its status, never "not authorized".
  const B2 = '0x' + 'b2'.repeat(20)
  const two = yes(tokenFaq({ ticker: 'NVDA', versions: [...vb, { ...vb[0], address: B2 }], lookalikes: null, missing: [], staleCo: [] }))
  check('a second listed contract of the same issuer is named, never ruled out', two.includes(`Coinbase's list on Base also names ${B2}.`) && !two.includes('any other address'), two)
  // Outside review, 18.12: the lead and the "which are authorized" answer say "authorized" only from a list read lately.
  for (const o of [{ missing: ['base'], staleCo: [] }, { missing: [], staleCo: [{ chain: 'base', issuer: 'coinbase' }] }]) {
    const f = tokenFaq({ ticker: 'NVDA', versions: vb, lookalikes: null, ...o })
    const lead = tokenPage({ ticker: 'NVDA', versions: vb, lookalikes: { items: [], unavailable: [] }, faq: f, dataAt, ...o, now: NOW, assets: { css: 'a', docsCss: 'b' } }).match(/<p class="tk-answer">([\s\S]*?)<\/p>/)[1]
    check(`no "authorized" from a list not read lately, in the lead or the first answer (${o.missing.length ? 'chain not read' : 'issuer list stale'})`, lead.startsWith('NVDA has no token confirmed as authorized by its issuer right now: the issuer list it is on was not read lately') && !/tokens? authorized by (its|their) issuers? (is|are)/.test(lead) && f[0].a.startsWith('No NVDA token is confirmed as authorized by its issuer right now.') && !/which is what authorized/.test(f[0].a), lead.slice(0, 200) + ' | ' + f[0].a)
  }
  const all = { items: [], unavailable: [] }
  const noneOf = (vs) => tokenFaq({ ticker: 'NVDA', versions: vs, lookalikes: all, missing: [], staleCo: [] }).find((f) => /not authorized by the issuer\?$/.test(f.q))?.a || ''
  const whole = noneOf(v.filter((x) => x.status !== 'held'))
  check('"none flagged" speaks for the lists only when no listing is held', whole.includes('The issuer lists we read name no NVDA token at an address not on this page.') && noneOf(v).startsWith('None flagged in the last 14 days;') && !noneOf(v).includes('issuer lists we read'), noneOf(v))
  check('"none flagged" never rules on a contract it has not seen', !/not authorized|is on none of/.test(whole) && whole.includes('A contract we have not seen is neither cleared nor flagged here.'), whole)
  const flagged = { items: [{ chain: 'base', address: '0x' + 'f7'.repeat(20) }], unavailable: [] }
  const someOf = (vs) => tokenFaq({ ticker: 'NVDA', versions: vs, lookalikes: flagged, missing: [], staleCo: [] }).find((f) => /not authorized by the issuer\?$/.test(f.q))?.a || ''
  check('flagged look-alikes: "none is authorized" only when no listing is held', someOf(v.filter((x) => x.status !== 'held')).endsWith('so none is authorized by the issuer.') && someOf(v).startsWith('In the last 14 days we have flagged 1 look-alike') && !/authorized|issuer's published list/.test(someOf(v)), someOf(v))
}

console.log('served')
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'token-page-'))
  const baseRoot = path.join(root, 'base'), rhRoot = path.join(root, 'rh')
  fs.mkdirSync(path.join(baseRoot, 'stock-peg'), { recursive: true })
  fs.mkdirSync(path.join(rhRoot, 'stock-peg'), { recursive: true })
  const peg = (addr, iso, premium) => ({ token_address: addr, observed_at: iso, multiplier: 1, multiplier_pending: null, paused: [], reference: { kind: 'nav_total_return', price_usd: 180, updated_at: '2026-11-08T12:00:00Z', age_s: 6300, halted: null }, pools: { seen: 1, eligible: 1, capped: false, top: [{ pair_address: '0xp', dex_id: 'uniswap', quote_symbol: 'USDC', price_usd: 181, liquidity_usd: 2e6, volume_h24_usd: 5e5 }] }, dex_price_usd: 181, dex_pool: '0xp', premium, premium_refused: null })
  fs.writeFileSync(path.join(baseRoot, 'stock-peg', 'stock-peg-2026-11-08.jsonl'), JSON.stringify(peg(A, '2026-11-08T13:45:00Z', 0.0056)) + '\n')
  fs.writeFileSync(path.join(baseRoot, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-11-08T12:00:00Z', chain: 'base', items: impostorItems.base }))
  fs.writeFileSync(path.join(rhRoot, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-11-08T12:00:00Z', chain: 'robinhood', items: [] }))
  const fetchImpl = async (url) => {
    const u = String(url)
    const ok = (body) => ({ ok: true, status: 200, json: async () => body })
    if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: ISIN, multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-11-08T12:00:00Z', total_supply: '5' }] })
    if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla  Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
    if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
    return { ok: false, status: 404, json: async () => ({}) }
  }
  const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: baseRoot, robinhood: rhRoot }, fetchImpl, now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false } })
  const { port } = await app.start(0, '127.0.0.1')
  const get = (p) => fetch(`http://127.0.0.1:${port}/stocks${p}`, { redirect: 'manual', headers: { accept: 'text/html' } })
  try {
    const r = await get('/token/NVDA')
    const html = await r.text()
    check('GET /token/NVDA: 200, a page under the site\'s CSP, cached like /now', r.status === 200 && /text\/html/.test(r.headers.get('content-type')) && r.headers.get('content-security-policy') === SECURITY_HEADERS['content-security-policy'] && r.headers.get('cache-control') === 'public, max-age=60', `${r.status} ${r.headers.get('cache-control')}`)
    check('its title, description, canonical and preview name the ticker and the issuer\'s symbol', /<title>NVDA \(NVIDIA\) stock tokens: NVDAc, the issuer contracts · Proof of Stock<\/title>/.test(html) && html.includes('<link rel="canonical" href="https://proofofstock.com/token/NVDA">') && /<meta property="og:title" content="NVDA \(NVIDIA\)/.test(html) && /<meta name="description" content="Which NVIDIA \(NVDA\) stock tokens are issuer-listed: NVDAc by Coinbase on Base\./.test(html))
    check('the body is server-rendered: the answer and the full contract, from memory', html.includes(`its contract is ${A}.`) && html.includes('+0.56%'))
    const ld = JSON.parse((html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/) || [])[1] || '{}')
    check('its JSON-LD holds the FAQPage and the breadcrumb, with the data\'s time', ld['@graph'].some((n) => n['@type'] === 'FAQPage') && ld['@graph'].some((n) => n['@type'] === 'BreadcrumbList') && ld['@graph'].find((n) => n['@type'] === 'WebPage').dateModified === '2026-11-08T14:00:00.000Z')
    check('the site\'s assets are named one folder up, at their version', /href="\.\.\/style\.css\?v=[0-9a-f]{12}"/.test(html) && /href="\.\.\/docs\.css\?v=[0-9a-f]{12}"/.test(html) && /<a class="site-brand" href="\.\.\/"/.test(html))
    const lower = await get('/token/nvda')
    check('any case moves to the ticker in capitals (301)', lower.status === 301 && lower.headers.get('location') === '/token/NVDA')
    const sym = await get('/token/NVDAc')
    check('an issuer\'s symbol moves to its ticker (301)', sym.status === 301 && sym.headers.get('location') === '/token/NVDA')
    const rh = await get('/token/TSLA')
    check('a Robinhood-only share has its page', rh.status === 200 && (await rh.text()).includes(R))
    const nf = await get('/token/NVDQ')
    const nfHtml = await nf.text()
    check('an unknown ticker is a 404 page that points to the search and the nearest ticker, never cached', nf.status === 404 && nf.headers.get('cache-control') === 'no-store' && nfHtml.includes('href="../?q=NVDQ"') && nfHtml.includes('<a href="NVDA">NVDA</a>'))
    check('the same unknown word, asked again, gets the same suggestions', (await (await get('/token/NVDQ')).text()) === nfHtml)
    for (let i = 0; i < 600; i++) await get(`/token/ZZ${i}`)
    const after = await get('/token/NVDQ')
    check('past the bound of remembered words, an unknown ticker is still a 404 with its suggestion', after.status === 404 && (await after.text()).includes('<a href="NVDA">NVDA</a>'))
    const irCase = await get(`/impostors?chain=base&token=${F1}`)
    check('an Impostor Report case links the ticker page of the share', irCase.status === 200 && (await irCase.text()).includes('href="./token/NVDA"'))
    check('a word that is no ticker at all is a 404 too', (await get('/token/%3Cscript%3E')).status === 404 && (await get('/token/')).status === 404 && (await get('/token')).status === 404)
    const sm = await (await get('/sitemap.xml')).text()
    check('the sitemap lists one page per listed share, and no passport by its query link', sm.includes('<loc>https://proofofstock.com/token/NVDA</loc>') && sm.includes('<loc>https://proofofstock.com/token/TSLA</loc>') && !sm.includes('?base='))
    const llms = await (await get('/llms.txt')).text()
    check('llms.txt as served carries the example questions with the site\'s own address', llms.includes('## Example questions') && llms.includes('→ GET https://proofofstock.com/token/NVDA'))
  } finally {
    await app.stop()
  }
  // Base's list read, Robinhood Chain's not: a share listed on Robinhood Chain alone must not be called unlisted.
  const half = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: baseRoot, robinhood: rhRoot }, fetchImpl: async (url) => (String(url).startsWith(COINBASE_URL) ? fetchImpl(url) : { ok: false, status: 503, json: async () => ({}) }), now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false } })
  const h = await half.start(0, '127.0.0.1')
  try {
    const getH = (p) => fetch(`http://127.0.0.1:${h.port}/stocks${p}`, { redirect: 'manual' })
    const t = await getH('/token/TSLA')
    check('a ticker not found while a chain\'s list is not read is a 503 to retry, not a 404', t.status === 503 && t.headers.get('retry-after') === '60' && t.headers.get('cache-control') === 'no-store', `${t.status} ${t.headers.get('cache-control')}`)
    check('...a word that is no ticker at all is still a 404', (await getH('/token/%3Cscript%3E')).status === 404)
    const n = await getH('/token/NVDA')
    const nh = await n.text()
    const ldh = JSON.parse((nh.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/) || [])[1] || '{}')
    const answers = (ldh['@graph'].find((x) => x['@type'] === 'FAQPage')?.mainEntity || []).map((q) => q.acceptedAnswer.text)
    check('a share found on the chain read is served, and its JSON-LD names the chain not checked', n.status === 200 && answers.some((a) => a.includes('Robinhood Chain was not checked')) && !answers.some((a) => a.includes('Any other contract')), answers.join(' | '))
    check('...and its title, description and JSON-LD description say which chains were read', /<title>NVDA \(NVIDIA\) stock tokens on Base: /.test(nh) && /<meta name="description" content="[^"]*Robinhood Chain not checked right now\./.test(nh) && /<meta property="og:description" content="[^"]*Robinhood Chain not checked right now\./.test(nh) && /Robinhood Chain not checked right now\./.test(ldh['@graph'].find((x) => x['@type'] === 'WebPage')?.description || ''))
  } finally {
    await half.stop()
  }
  // Every primary list read, Ondo's on Robinhood Chain not (its address page answers 404 here): a share only Ondo
  // lists must not be called unlisted, and no answer may rule out an Ondo token.
  const coDown = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: baseRoot, robinhood: rhRoot }, fetchImpl, now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, b20: { enabled: false } })
  const cd = await coDown.start(0, '127.0.0.1')
  try {
    const getC = (p) => fetch(`http://127.0.0.1:${cd.port}/stocks${p}`, { redirect: 'manual' })
    const t = await getC('/token/AMD')
    check('a ticker not found while a co-issuer list is not read is a 503 to retry, not a 404', t.status === 503 && t.headers.get('retry-after') === '60' && t.headers.get('cache-control') === 'no-store', `${t.status}`)
    const nh = await (await getC('/token/NVDA')).text()
    const ldc = JSON.parse((nh.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/) || [])[1] || '{}')
    const answers = (ldc['@graph'].find((x) => x['@type'] === 'FAQPage')?.mainEntity || []).map((q) => q.acceptedAnswer.text)
    check('...and a served page\'s JSON-LD names Ondo\'s list as not checked, with no unqualified answer', answers.some((a) => /Ondo's list on Robinhood Chain (was|were) not checked/.test(a)) && !answers.some((a) => a.includes('Any other contract') || a.startsWith('None flagged')), answers.join(' | '))
    check('...and its meta description names it too', /<meta name="description" content="[^"]*Ondo&#39;s list on Robinhood Chain not checked right now\./.test(nh))
  } finally {
    await coDown.stop()
  }
  // Ondo's list read, then not: a page built while it was fresh is not served once it is stale, even within the cache.
  // Read 30 s into a minute, so it goes stale (60 s) inside the next one: the page generation's minute does not move.
  let clock = NOW + 30e3, ondoUp = true
  const ondoReader = async () => { if (!ondoUp) throw new Error('down'); return [{ issuer: 'ondo', chain_id: 4663, address: O, symbol: 'NVDAon', name: 'NVIDIA (Ondo Tokenized)', isin: ISIN, multiplier: null, paused: null, reference: null, supplied: true, supply_known: false }] }
  const flip = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: baseRoot, robinhood: rhRoot }, fetchImpl, now: () => clock, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { readers: { ondo: ondoReader }, freshS: 60 }, b20: { enabled: false } })
  const fp = await flip.start(0, '127.0.0.1')
  try {
    const getF = async (p) => (await fetch(`http://127.0.0.1:${fp.port}/stocks${p}`)).text()
    clock = NOW + 80e3; ondoUp = false
    const fresh = await getF('/token/NVDA')
    clock = NOW + 100e3
    const stale = await getF('/token/NVDA')
    check('the page says Ondo\'s list publishes no pause state for its token: unknown, not "not paused"', fresh.includes('Ondo&#39;s list publishes no pause state for it, so whether it is paused is unknown here'), fresh.slice(0, 0))
    check('a page built with every list read is not served once a list is stale (the cache key holds what was not checked)', !fresh.includes('not checked') && stale.includes('Ondo&#39;s list on Robinhood Chain was not checked'), `${fresh.includes('not checked')} ${stale.includes('not checked')}`)
  } finally {
    await flip.stop()
  }
  // No fresh issuer list: nothing to call a ticker unknown against, so never a 404 (and never a cached page).
  const down = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: baseRoot, robinhood: rhRoot }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }), now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false }, b20: { enabled: false } })
  const d = await down.start(0, '127.0.0.1')
  try {
    const r = await fetch(`http://127.0.0.1:${d.port}/stocks/token/NVDA`)
    check('with no issuer list read lately, a ticker page is a 503 to retry, not a 404', r.status === 503 && r.headers.get('retry-after') === '60' && r.headers.get('cache-control') === 'no-store')
  } finally {
    await down.stop()
    fs.rmSync(root, { recursive: true, force: true })
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
