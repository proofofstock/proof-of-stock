// @ts-check
// apps/compare-page.test.mjs: /compare/<TICKER>, one stock's tokens from two issuers side by side
// (apps/stocks-compare-terms.ts, stocks-compare.ts, stocks-compare-page.ts). Pins its honesty rules:
//   - every filled cell of the terms names its document, the place in it and the day it was read; a fact not found is shown
//     empty; a document read for another stock says so; both show without opening anything;
//   - the short answer at the top is the table's own rows in fewer words, and ranks nobody;
//   - across issuers a price is per share, never per token;
//   - the kind of reference stands in the same line as the gap, each gap is in its own issuer's block, and no word names a
//     cheaper or better side;
//   - a number that cannot be said is a sentence, never a code; a pool our checks refused shows no price;
//   - one ticker with two ISINs is never compared; a list not read is never "has no token".
// The route and its switch are apps/compare-switch.test.mjs.
//
// Every fixture is synthetic: round numbers, made-up addresses. Run: node apps/compare-page.test.mjs
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { RUNS_TYPESCRIPT, skipLine } from './compare.fixture.mjs'
import { PEG_REFUSALS } from '../evm/core/stocks/peg.mjs'
import { matrix, MATRIX_STALE_S } from '../evm/core/stocks/cross-chain.mjs'

if (!RUNS_TYPESCRIPT) { console.log(skipLine('the comparison page\'s suite')); process.exit(0) }
const { comparePage, comparisonOf, wordOf, dayWords, signed, termsCell, REFERENCE_KIND } = await import('./stocks-compare-page.ts')
const { perShare, marketSentence, REFUSALS_IN_WORDS, STALE_S, AHEAD_S } = await import('./stocks-compare.ts')
const { TERMS, DOCS } = await import('./stocks-compare-terms.ts')

/** @typedef {import('./stocks-compare.ts').ListsRead} ListsRead */
/** @typedef {import('./stocks-compare.ts').IssuerRecord} IssuerRecord */

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail !== undefined ? ': ' + String(detail).slice(0, 400) : ''); failures.push(l); console.log(l)
}

// A Sunday: the US market is closed, the last close was on Friday.
const NOW = Date.parse('2026-11-08T14:00:00Z')
// A Tuesday inside the regular session.
const OPEN = Date.parse('2026-11-10T15:00:00Z')
const A = '0x' + 'aa'.repeat(20), R = '0x' + 'cc'.repeat(20), O = '0x' + 'ab'.repeat(20)
const ISIN = 'US0000000001', OTHER_ISIN = 'US0000000002'
const iso = (/** @type {number} */ t) => new Date(t).toISOString()

/** @param {Partial<IssuerRecord>} o @returns {IssuerRecord} */
const rec = (o) => ({ issuer: 'coinbase', symbol: 'EXAc', name: 'Example', address: A, isin: ISIN, multiplier: o.issuer === 'robinhood' ? 1 : 2, paused: [], ...o })
const cb = rec({}), rh = rec({ issuer: 'robinhood', symbol: 'EXA', name: 'Example Robinhood Token', address: R })
/**
 * A reading as the recorder writes one. Coinbase: 2 shares a token, $200 a token against a $199 figure; Robinhood: 1
 * share, $100 against $101. So a token of one costs twice the other's, and a share of each costs the same.
 * @param {'coinbase' | 'robinhood'} who @param {Record<string, unknown>} [o] @param {number} [now]
 */
const reading = (who, o = {}, now = NOW) => {
  const c = who === 'coinbase'
  return {
    token_address: c ? A : R, observed_at: iso(now - 5 * 60e3), multiplier: c ? 2 : 1, dex_price_usd: c ? 200 : 100, dex_pool: '0xp',
    premium: c ? 200 / 199 - 1 : 100 / 101 - 1, premium_refused: null, pools: { top: [{ pair_address: '0xp', liquidity_usd: c ? 500000 : 80000 }] },
    reference: { kind: c ? 'nav_total_return' : 'token_bid_ask_mid', price_usd: c ? 199 : 101, updated_at: iso(now - 40 * 3600e3), halted: null }, ...o,
  }
}
/**
 * @param {{ cb?: IssuerRecord[], rh?: IssuerRecord[], cbRead?: object | null, rhRead?: object | null, missing?: string[],
 *   held?: Record<string, string>, raw?: IssuerRecord[], co?: { issuer: string, records: IssuerRecord[] }[] }} [o]
 * @returns {ListsRead}
 */
const lists = (o = {}) => {
  const win = (/** @type {string} */ a, /** @type {object | null | undefined} */ l) => ({ byToken: new Map(l ? [[a, { latest: l, points: [] }]] : []) })
  const c = o.cb ?? [cb], r = o.rh ?? [rh]
  /** @type {ListsRead['chains']} */
  const chains = {
    base: { trusted: c, held: new Map(Object.entries(o.held ?? {}).map(([a, reason]) => [a, { reason }])), raw: o.raw ?? c, co: [], window: win(A, o.cbRead === undefined ? reading('coinbase') : o.cbRead) },
    robinhood: { trusted: r, held: new Map(), raw: r, co: o.co ?? [], window: win(R, o.rhRead === undefined ? reading('robinhood') : o.rhRead) },
  }
  for (const m of o.missing ?? []) delete chains[/** @type {'base' | 'robinhood'} */ (m)]
  return { chains, missing: o.missing ?? [], staleCo: [], listReadAt: { base: NOW - 60e3, robinhood: NOW - 60e3 } }
}
const assets = { css: '../style.css', docsCss: '../docs.css', compareCss: '../compare.css', beacon: '../beacon.js' }
/** @param {ListsRead} read @param {string} [ticker] @param {number} [now] */
const pageOf = (read, ticker = 'EXA', now = NOW) => comparePage({ ticker, read, now, assets })
/** @param {string} html */
const text = (html) => html.replace(/<title>[\s\S]*?<\/title>/, ' ').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, '\'').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
/** @param {string} html */
const mainOf = (html) => (html.match(/<main[\s\S]*<\/main>/) ?? [''])[0]
/** @param {string} html @param {string} id */
const section = (html, id) => (html.match(new RegExp(`<section id="${id}"[\\s\\S]*?</section>`)) ?? [''])[0]

/** What stands on the page with every fold closed. @param {string} html */
const inView = (html) => html.replace(/<details[^>]*>\s*(<summary>[\s\S]*?<\/summary>)[\s\S]*?<\/details>/g, '$1')

console.log('the terms: every filled cell has a source and a date, and an empty one shows')
{
  const DAY = /^20\d\d-[01]\d-[0-3]\d$/
  const HOSTS = { coinbase: ['assets.ctfassets.net', 'www.coinbase.com'], robinhood: ['cdn.robinhood.com'] }
  /** @type {string[]} */
  const bad = []
  let filled = 0, empty = 0
  for (const issuer of /** @type {const} */ (['coinbase', 'robinhood'])) {
    for (const [id, cell] of TERMS.map((r) => /** @type {const} */ ([r.id, r.cells[issuer]]))) {
      const at = `${id}/${issuer}`
      const docs = cell.found ? cell.sources.map((s) => s.doc) : cell.lookedIn
      if (cell.found) { filled++; if (cell.text.trim().length < 3) bad.push(at + ' has no text') } else empty++
      if (!docs.length) bad.push(at + ' has no source')
      if (cell.found && cell.sources.some((s) => !/^(PDF pages? \d|on the page itself$)/.test(s.where))) bad.push(at + ' does not say where')
      for (const d of docs) {
        if (!DAY.test(d.read)) bad.push(at + ' has no date read')
        if (d.dated !== null && !(DAY.test(d.dated) && d.dated <= d.read)) bad.push(at + ' has a document date after the day it was read')
        const u = new URL(d.url)
        if (u.protocol !== 'https:' || !HOSTS[issuer].includes(u.host)) bad.push(at + ' is not from the issuer\'s own address')
      }
    }
  }
  check('every filled cell names a document of that issuer, a place in it and the day it was read', bad.length === 0 && filled >= 15, bad.join('; '))
  check('a fact not found is a cell of its own, not left out', empty >= 1, empty)
  check('the table asks what is held, against whom, dividends, votes and redemption', ['hold', 'claim', 'dividends', 'votes', 'redemption'].every((id) => TERMS.some((r) => r.id === id)))
  check('paraphrase only: no cell quotes a document', TERMS.every((r) => Object.values(r.cells).every((c) => !c.found || !/["\u201c\u201d]/.test(c.text))))
  const none = termsCell({ found: false, lookedIn: [DOCS.coinbaseProspectus] }, 'NVDA', 'Smallest amount, Coinbase')
  check('an empty cell says so, with the document it was looked for in', none.includes('Not found in the document.') && none.includes(`href="${DOCS.coinbaseProspectus.url}"`) && none.includes('Read 27 December 2026'), none)
  const nones = termsCell({ found: false, lookedIn: [DOCS.robinhoodProspectus, DOCS.robinhoodFinalTerms] }, 'EXA', 'x')
  check('...and with every document when it was more than one', nones.includes('Not found in the documents.') && [DOCS.robinhoodProspectus, DOCS.robinhoodFinalTerms].every((d) => nones.includes(`href="${d.url}"`)), nones)
  const terms = section(pageOf(lists()), 'terms')
  const links = [...terms.matchAll(/href="(https:[^"]+)"/g)].map((m) => m[1])
  check('on the page every cell carries its link and the day it was read', TERMS.every((r) => terms.includes(`>${r.label}<`)) && (terms.match(/Read 27 December 2026/g) ?? []).length >= TERMS.length * 2 && links.length >= TERMS.length * 2)
  const cells = [...terms.matchAll(/<td role="cell">([\s\S]*?)<\/td>/g)].map((m) => m[1] ?? '').filter(Boolean)
  check('every cell folds its source, closed, under a control that names the cell', cells.length === TERMS.length * 2 && cells.every((c) => /<details class="cp-src"><summary>Source<span class="sr-only"> of: [^<]+, (Coinbase|Robinhood)<\/span><\/summary><span class="nw-sub">/.test(c)) && new Set(cells.map((c) => c.match(/ of: ([^<]+)/)?.[1])).size === cells.length)
  check('without opening anything the page says once that every cell has its source, and when the documents were read', (text(inView(terms)).match(/read 27 December 2026\. Every cell has its source\./g) ?? []).length === 1 && !/pages? \d/.test(text(inView(terms))))
  const seen = [...inView(terms).matchAll(/<td role="cell">([\s\S]*?)<\/td>/g)].map((m) => m[1] ?? '').filter(Boolean)
  const headsOf = (/** @type {string} */ h) => [...h.matchAll(/<th scope="row"[^>]*>([\s\S]*?)<\/th>/g)].map((m) => text(m[1] ?? '').trim())
  const wanted = TERMS.flatMap((r) => [r.cells.coinbase, r.cells.robinhood])
  check('a fact not found shows without opening anything', /^Smallest amount you can cash in Both: we found none in their documents\.$/.test(headsOf(inView(terms))[TERMS.findIndex((r) => r.id === 'smallest')] ?? '') && !/Not found/.test(text(terms)) && /<span class="cp-both cp-none">/.test(terms) && TERMS.filter((r) => r.id === 'smallest').every((r) => !r.cells.coinbase.found && !r.cells.robinhood.found))
  const apart = [lists({ rh: [] }), lists({ cb: [] })].map((l) => text(inView(section(pageOf(l), 'terms'))))
  check('...and with one issuer on the page its own cell says so', /Not found in the document\./.test(apart[0] ?? '') && /Not found in the documents\./.test(apart[1] ?? '') && apart.every((t) => !/we found none/.test(t)), apart.join(' | '))
  check('a document read for one stock says so on another stock\'s page, in every cell it backs, without opening anything', wanted.every((c, i) => (c.found ? c.sources.map((s) => s.doc) : c.lookedIn).some((d) => d.readFor === 'NVDA') === /Read for NVDA</.test(seen[i] ?? '')) && /We read the documents for NVDA\. Those for EXA may differ\./.test(text(inView(section(pageOf(lists()), 'short')))))
  const nv = lists({ cb: [rec({ symbol: 'NVDAc' })], rh: [rec({ issuer: 'robinhood', symbol: 'NVDA', address: R })] })
  check('...and not on its own', !/Read for NVDA|may differ/.test(mainOf(pageOf(nv, 'NVDA'))))
  const cell = (/** @type {string} */ id, /** @type {'coinbase' | 'robinhood'} */ who) => { const c = TERMS.find((r) => r.id === id)?.cells[who]; return c?.found ? c.text : '' }
  const both = (/** @type {string} */ id) => TERMS.find((r) => r.id === id)?.both ?? ''
  check('short as they are, the rows keep what would mislead if missing', /nothing else it owns/.test(both('claim')) && /after taxes and costs/.test(both('claim')) && /nobody promises/.test(both('redemption')) && /only approved institutions/.test(cell('redemption', 'coinbase')) && /Sell before it is passed on and you get none of it/.test(cell('dividends', 'robinhood')) && /does not promise it/.test(cell('votes', 'coinbase')) && /if the share leaves the stock exchange/.test(both('ending')) && /may choose to, with at least 30 days' notice/.test(both('ending')) && /In some cases it must, and then no notice ahead is promised/.test(cell('ending', 'robinhood')) && /You carry the risk that it fails/.test(cell('claim', 'robinhood')) && /may lend them out/.test(cell('hold', 'robinhood')) && /may not lend them/.test(cell('hold', 'coinbase')) && /you may lose it/.test(cell('ending', 'coinbase')) && /creditors may ask a court/.test(cell('claim', 'coinbase')))
  check('a cell is at most four short sentences', TERMS.every((r) => [r.both ?? '', ...Object.values(r.cells).map((c) => (c.found ? c.text : ''))].every((t) => t.length <= 165 && (t.match(/[.;](\s|$)/g) ?? []).length <= 4)), TERMS.flatMap((r) => Object.values(r.cells)).filter((c) => c.found && c.text.length > 165).map((c) => c.found && c.text).join(' | '))
  const heads = headsOf(terms)
  check('what both documents say stands once, over the two cells, in view', TERMS.every((r, k) => heads[k] === (r.both ? `${r.label} Both: ${r.both}` : r.id === 'smallest' ? `${r.label} Both: we found none in their documents.` : r.label)), heads.join(' | '))
  const alone = section(pageOf(lists({ rh: [] })), 'terms')
  check('...and with one issuer on the page it is not called both', TERMS.every((r) => !r.both || text(alone).includes(` ${r.label} ${r.both} `)) && !text(alone).includes('Both:'))
  check('each issuer is named by its legal name', /Coinbase Onchain SPV Ltd/.test(cell('claim', 'coinbase')) && /Robinhood Assets \(Jersey\) Limited/.test(cell('claim', 'robinhood')))
  check('a day is written out', dayWords('2026-08-04') === '4 August 2026')
}

console.log('the terms, word for word: a changed figure, page or date is a change made on purpose')
{
  const CP = 'coinbaseProspectus', CW = 'coinbasePage', RP = 'robinhoodProspectus', RF = 'robinhoodFinalTerms'
  /** Each row as written: what both say, then each issuer's words and [document, place] pairs. @type {Record<string, [string, string | null, [string, string][], string | null, [string, string][]]>} */
  const PINNED = {
    hold: ['It is not the share itself, and it is not for US persons.',
      'A part of a trust that holds the shares. It is not a debt. The firm that keeps the shares may not lend them.', [[CP, 'PDF pages 14, 16, 18, 39, 51, 72 and 106']],
      'The issuer\'s debt to you, backed by shares. It follows their price and gives no right in them. The issuer may lend them out and hold other assets instead.', [[RP, 'PDF pages 96, 97, 100 and 152'], [RF, 'PDF page 5']]],
    claim: ['You can claim only what the issuer holds for this token, after taxes and costs, and nothing else it owns.',
      'Coinbase Onchain SPV Ltd, Abu Dhabi. If it goes bankrupt, its creditors may ask a court for that too.', [[CP, 'PDF pages 12, 17, 33, 39, 47, 90 and 106']],
      'Robinhood Assets (Jersey) Limited. You carry the risk that it fails; the shares set aside for you lower that risk.', [[RP, 'PDF pages 54, 55, 77, 96, 152, 171 and 172']]],
    dividends: ['What is left after tax, fees and costs buys more shares for each token. No time is promised.',
      'Normally no cash. The issuer may set the day that decides who gets it.', [[CP, 'PDF pages 18, 87, 88 and 89']],
      'No cash. Sell before it is passed on and you get none of it.', [[RP, 'PDF pages 81, 82 and 163'], [RF, 'PDF page 5']]],
    'dividend-tax': ['US tax, and the issuer does not make up for it.',
      'Currently 30% for holders outside the US unless a treaty lowers it. Then a fee: 5% of the dividend before tax.', [[CP, 'PDF pages 18, 66 and 94']],
      'Generally 30%, whatever treaty your country has. Then fees and costs: we found no figure.', [[RF, 'PDF pages 5, 7 and 8']]],
    votes: ['',
      'Only for holders who passed its checks, on a written request in time and at their cost. The issuer says it will try, and does not promise it.', [[CP, 'PDF pages 15, 57, 58 and 89']],
      'None.', [[RP, 'PDF pages 81, 96 and 152']]],
    redemption: ['Only after checks, and nobody promises that you will pass them.',
      'The prospectus: holders who passed the issuer\'s checks. Coinbase\'s page: only approved institutions.', [[CP, 'PDF pages 15 to 18, 22, 85 and 86'], [CW, 'on the page itself']],
      'Normally only through a firm the issuer approved. Directly only if no such firm is left or the issuer announces it.', [[RP, 'PDF pages 71, 97, 98, 148, 159 and 160']]],
    fees: ['0.05% to cash in, and no yearly fee named now. The issuer can raise or add fees with 30 days\' notice.',
      'Shares, US dollars or a stablecoin. We found no upper limit for the fees. Costs can lower how many shares stand behind each token.', [[CP, 'PDF pages 18, 46, 66, 85 and 86']],
      'Cash: a holder cannot ask for shares. At most 2.50% to cash in and 0.50% a year. The firm may add its own fee. Costs can lower how many tokens you hold.', [[RP, 'PDF pages 75, 98, 152 and 153'], [RF, 'PDF pages 2 and 3']]],
    smallest: ['',
      null, [[CP, '']],
      null, [[RP, ''], [RF, '']]],
    ending: ['It may choose to, with at least 30 days\' notice, for example if the share leaves the stock exchange. It pays those who pass its checks in time.',
      'You get your part of what is left after costs. Late, you may lose it.', [[CP, 'PDF pages 17, 26, 27, 84 and 89 to 91']],
      'In some cases it must, and then no notice ahead is promised. The issuer works out the payout. Late, you lose it.', [[RP, 'PDF pages 72, 73, 98 and 158 to 161']]],
  }
  const nameOf = (/** @type {unknown} */ d) => Object.entries(DOCS).find(([, v]) => v === d)?.[0] ?? '?'
  const asWritten = (/** @type {(typeof TERMS)[number]['cells']['coinbase']} */ c) => (c.found ? [c.text, c.sources.map((x) => [nameOf(x.doc), x.where])] : [null, c.lookedIn.map((d) => [nameOf(d), ''])])
  const off = TERMS.filter((r) => JSON.stringify([r.both ?? '', ...asWritten(r.cells.coinbase), ...asWritten(r.cells.robinhood)]) !== JSON.stringify(PINNED[r.id]))
  check('every row says what it is pinned to say, from the pages it is pinned to', off.length === 0 && TERMS.map((r) => r.id).join() === Object.keys(PINNED).join(), off.map((r) => r.id).join() || TERMS.map((r) => r.id).join())
  check('each document is the one read, by its date, the day read and the stock it was read for', JSON.stringify(Object.entries(DOCS).map(([k, d]) => [k, d.dated, d.read, d.readFor, d.url.split('/').pop()])) === JSON.stringify([
    [CP, '2026-08-04', '2026-12-27', 'NVDA', 'Coinbase_Onchain_SPV_Ltd_-_Prospectus__NVDA__-_FSRA_VERSION.pdf'], [CW, null, '2026-12-27', null, 'tokenize'],
    [RP, '2026-11-09', '2026-12-27', null, 'rhj_base_prospectus_supplement_09_november_2026.pdf'], [RF, '2026-06-25', '2026-12-27', 'NVDA', 'rhj_final_terms_for_tokenised_debt_securities_linked_to_nvidia.pdf']]), JSON.stringify(DOCS))
  // As shown: each issuer's words under its own name, with their document and place in the fold.
  const shown = [...section(pageOf(lists()), 'terms').matchAll(/<tr role="row"><th scope="row"[\s\S]*?<\/tr>/g)].map((m) => [...m[0].matchAll(/<td role="cell">([\s\S]*?)<\/td>/g)].map((x) => text(x[1] ?? '').trim()))
  const heads = [...section(pageOf(lists()), 'terms').matchAll(/role="columnheader">(\w+)/g)].map((m) => m[1])
  const wrong = Object.entries(PINNED).flatMap(([id, p], k) => [[p[1], p[2], shown[k]?.[0] ?? ''], [p[3], p[4], shown[k]?.[1] ?? '']].filter(([t, src, got]) => !String(got).startsWith(String(t ?? '')) || !(/** @type {[string, string][]} */ (src)).every(([, w]) => String(got).includes(w))).map(() => id))
  check('the table shows each issuer\'s words, with the place they are from, under that issuer', wrong.length === 0 && heads.join() === 'Coinbase,Robinhood', wrong.join() + heads.join())
}

console.log('the short answer at the top')
{
  const html = pageOf(lists()), short = section(html, 'short'), rows = TERMS.filter((r) => r.short != null)
  check('four rows: what you hold, dividends, votes, money back from the issuer', rows.map((r) => r.id).join() === 'hold,dividends,votes,redemption' && (short.match(/<th scope="row"/g) ?? []).length === 4 && rows.every((r) => short.includes(`>${r.label}<`)))
  check('a few plain words for each issuer, never a cell that was not found', rows.every((r) => /** @type {const} */ (['coinbase', 'robinhood']).every((i) => r.cells[i].found && (r.short?.[i] ?? '').length > 3 && (r.short?.[i] ?? '').length <= 50 && short.includes(r.short?.[i].replace(/'/g, '&#39;') ?? '-'))))
  /** @type {Record<string, [string, string]>} */
  const SHORT = {
    'What you hold': ['A part of a trust that holds the shares', 'The issuer\'s debt to you, backed by shares'],
    Dividends: ['Normally reinvested, not paid in cash', 'Reinvested, not paid in cash'],
    Votes: ['Only on request, for holders it approved', 'None'],
    'Getting money back from the issuer': ['Only for holders it approved', 'Normally only through a firm it approved'],
  }
  const heads = [...short.matchAll(/role="columnheader">(\w+)/g)].map((m) => m[1]).join()
  const got = Object.fromEntries([...short.matchAll(/<tr role="row"><th scope="row"[^>]*>([^<]*)<\/th>([\s\S]*?)<\/tr>/g)].map((m) => [m[1], [...(m[2] ?? '').matchAll(/<td role="cell">([\s\S]*?)<\/td>/g)].map((x) => text(x[1] ?? '').trim())]))
  check('cell by cell, each issuer\'s answer stands under that issuer', heads === 'Coinbase,Robinhood' && JSON.stringify(got) === JSON.stringify(SHORT), heads + JSON.stringify(got))
  check('it stands above everything but the title and one sentence, and nothing in it is folded', html.indexOf('id="short"') < html.indexOf('id="terms"') && html.indexOf('id="short"') < html.indexOf('class="nw-market"') && !/<details/.test(short))
}

console.log('a price across issuers is per share')
{
  check('two tokens of different multipliers: the price per token differs, per share it is the same', perShare(200, 2) === 100 && perShare(100, 1) === 100)
  check('a multiplier below one, or a long one, divides the same way', perShare(50, 0.5) === 100 && Math.abs((perShare(101.1, 1.011) ?? 0) - 100) < 1e-9)
  check('no multiplier, a zero one or no price gives no price per share', perShare(200, null) === null && perShare(200, 0) === null && perShare(null, 1) === null && perShare(200, NaN) === null)
  const c = comparisonOf('EXA', lists(), NOW)
  const [a, b] = c.sides.map((s) => s.tokens[0])
  check('the comparison carries both, and they are equal per share', a?.pricePerToken === 200 && b?.pricePerToken === 100 && a.pricePerShare === 100 && b.pricePerShare === 100, JSON.stringify([a, b]))
  const html = pageOf(lists()), tokens = section(html, 'tokens')
  check('the side-by-side table shows the price of one share and never the price of one token', (tokens.match(/<b>\$100\.00<\/b>/g) ?? []).length === 2 && !tokens.includes('$200.00') && /Pool price of one share/.test(tokens), text(tokens))
  check('...with the shares in one token beside it', /<b>2<\/b>/.test(tokens) && /<b>1<\/b>/.test(tokens) && /Shares in one token/.test(tokens))
  const noMult = comparisonOf('EXA', lists({ cb: [rec({ multiplier: null })], cbRead: reading('coinbase', { multiplier: null }) }), NOW).sides[0].tokens[0]
  check('with no multiplier the price per share is a sentence, and the gap still stands', noMult?.pricePerShare === null && /how many shares one token stands for/.test(noMult?.priceWhy ?? '') && noMult?.gap != null)
}

console.log('the gap: its own issuer\'s reference, named beside it')
{
  const read = lists(), c = comparisonOf('EXA', read, NOW), html = pageOf(read), gap = section(html, 'gap')
  const m = matrix(/** @type {any} */ ({ base: { records: [cb], window: read.chains.base?.window }, robinhood: { records: [rh], window: read.chains.robinhood?.window } }), /** @type {any} */ ({ now: NOW })).rows[0]
  check('each gap is the matrix\'s own for that token', c.sides[0].tokens[0]?.gap === m?.base.premium && c.sides[1].tokens[0]?.gap === m?.robinhood.premium && STALE_S === MATRIX_STALE_S)
  const blocks = [...gap.matchAll(/<article[^>]*data-issuer="(\w+)"[\s\S]*?<\/article>/g)].map((x) => ({ who: x[1], t: text(x[0]) }))
  const coin = blocks.find((b) => b.who === 'coinbase')?.t ?? '', robin = blocks.find((b) => b.who === 'robinhood')?.t ?? ''
  check('Coinbase\'s gap says in the same line that it is against a net asset value', /\+0\.50% against Coinbase's net asset value/.test(coin), coin)
  check('Robinhood\'s gap says in the same line that it is against the point between a bid and an ask', /-0\.99% against Robinhood's price halfway between its buying and selling quotes/.test(robin), robin)
  check('what each figure is stands beside it: dividends in the one, a bid and an ask in the other', /with reinvested dividends already in it/.test(coin) && /Halfway between the price quoted to buy one token and the price quoted to sell it/.test(robin) && Object.keys(REFERENCE_KIND).length === 2)
  check('the gaps are folded, closed, under a heading that says what is inside; the closed market is not', /<details class="cp-fold">\s*<summary><h2 id="gap-h">Each pool against its own issuer's figure<\/h2>/.test(gap) && !/[+-]\d+\.\d\d%/.test(text(inView(html))) && /The US market is closed for the weekend\./.test(text(inView(html))))
  check('each gap is in its own issuer\'s block and in no table', blocks.length === 2 && !/<table/.test(gap) && !/%/.test(text(section(html, 'tokens'))) && !blocks.some((b) => (b.t.match(/[+-]\d+\.\d\d%/g) ?? []).length !== 1), JSON.stringify(blocks.map((b) => b.t)))
  check('the page says the two figures are not made alike, and gives no difference of the gaps', /not made the same way or at the same time/.test(text(gap)) && !text(html).includes('1.49%') && !/difference of the two|gap between the two/i.test(text(html)))
  check('the age and the time of each figure stand with it', /published 6 November 2026, 22:00 UTC , 40 hours ago/.test(coin) && /unchanged since 6 November 2026, 22:00 UTC , 40 hours ago/.test(robin), coin)
  check('while the US market is closed the page says so, and so does each gap', /The US market is closed for the weekend\./.test(text(html)) && /not in its regular hours\. The issuer's price has stood still/.test(coin) && /not in its regular hours\. The issuer's price has stood still/.test(robin), coin)
  const open = lists({ cbRead: reading('coinbase', {}, OPEN), rhRead: reading('robinhood', {}, OPEN) })
  check('in the regular session it says the market is open, with no closed-market line', /The US market is open\./.test(text(pageOf(open, 'EXA', OPEN))) && !/regular hours|hours or days old/.test(text(pageOf(open, 'EXA', OPEN))))
  check('pre-market, after hours, night, a holiday by its name and a day past the calendar are each said as what they are', /pre-market/.test(marketSentence(Date.parse('2026-11-10T10:00:00Z'))) && /after-hours/.test(marketSentence(Date.parse('2026-11-10T22:00:00Z'))) && /closed for the night/.test(marketSentence(Date.parse('2026-11-10T03:00:00Z'))) && /^The US market is closed \(Thanksgiving Day\)\. /.test(marketSentence(Date.parse('2026-11-26T16:00:00Z'))) && /not known here/.test(marketSentence(Date.parse('2031-03-04T15:00:00Z'))))
  check('a gap that rounds to nothing carries no sign', signed(0.00001) === '0.00%' && signed(-0.00001) === '0.00%' && signed(0.005) === '+0.50%' && signed(-0.005) === '-0.50%')
  const banned = /\b(cheap\w*|better|best|worse|worst|bargain\w*|deals?|discount\w*|arbitrage\w*|opportunit\w*|undervalued|overvalued|recommend\w*|winner|prefer\w*|safer?|safest|checker\w*)\b/i
  const pages = [html, pageOf(open, 'EXA', OPEN), pageOf(lists({ rh: [] })), pageOf(lists({ cbRead: null }))]
  check('no word names a cheaper or better side or gives advice', pages.every((p) => !banned.test(text(p))), pages.map((p) => text(p).match(banned)?.[0]).join())
  const warned = 'These prices, each read at its own time, from pools of different size and before fees, do not say which token costs less.'
  const tokensInView = text(inView(section(html, 'tokens')))
  check('over the two prices, in view, it says they do not tell which token costs less, being before fees', tokensInView.includes(warned) && tokensInView.indexOf(warned) < tokensInView.indexOf('$100.00'), tokensInView)
  check('...and only when two prices stand there', [lists({ rh: [] }), lists({ rhRead: null }), lists({ cbRead: null, rhRead: null })].every((l) => { const t = text(section(pageOf(l), 'tokens')); return t.length > 100 && !t.includes('which token costs less') }))
  const POOL = 'A pool is a shared pot of tokens and dollars that people trade with.'
  check('a pool is explained once, before the word is used', pages.every((p) => { const t = text(inView(mainOf(p))); return t.split(POOL).length === 2 && !/\bpools?\b/i.test(t.slice(0, t.indexOf(POOL))) }), pages.map((p) => text(inView(mainOf(p))).search(/\bpools?\b/i)).join())
  const trade = /\b(depeg|secured|deepest|pledged|bid|(?:the|an) ask|delisting|look-alikes?|liquidity)\b/i
  check('no trade word a first buyer would have to look up', pages.every((p) => !trade.test(text(mainOf(p)))), pages.map((p) => text(mainOf(p)).match(trade)?.[0]).join())
  const find = 'Coinbase has a prospectus for each stock: find the one for EXA on '
  check('it says where the stock\'s own prospectus is, only when another stock\'s was read', text(inView(section(html, 'terms'))).includes(find) && inView(section(html, 'terms')).includes(`href="${DOCS.coinbasePage.url}"`) && !text(pageOf(lists({ cb: [] }))).includes('find the one for') && !text(pageOf(lists({ cb: [rec({ symbol: 'NVDAc' })], rh: [rec({ issuer: 'robinhood', symbol: 'NVDA', address: R })] }), 'NVDA')).includes('find the one for'))
  check('the EU app\'s token is said to be another product, only when Robinhood has one here', /The stock token in Robinhood's EU app is another product, with other terms\./.test(text(inView(html))) && !/EU app/.test(text(pageOf(lists({ rh: [] })))))
  const halt = pageOf(lists({ rhRead: reading('robinhood', { reference: { kind: 'token_bid_ask_mid', price_usd: 101, updated_at: iso(NOW - 3600e3), halted: true } }) }))
  check('a halt the issuer reports is said in that issuer\'s block alone', (halt.match(/The issuer reports that trading in the share is halted\./g) ?? []).length === 1 && halt.indexOf('is halted.') > halt.indexOf('data-issuer="robinhood"') && !/halted/.test(html))
  check('it says it is not investment advice', pages.every((p) => /Not investment, legal or tax advice/.test(text(mainOf(p)))))
}

console.log('a number that cannot be said is a sentence')
{
  check('every refusal of the recorder has its own words here', PEG_REFUSALS.every((/** @type {string} */ r) => REFUSALS_IN_WORDS.has(r)), PEG_REFUSALS.filter((/** @type {string} */ r) => !REFUSALS_IN_WORDS.has(r)).join())
  /** @param {string} code @param {Record<string, unknown>} [o] */
  const refused = (code, o = {}) => lists({ cbRead: reading('coinbase', { premium: null, premium_refused: code, ...o }) })
  for (const code of ['sources_disagree', 'implausible_vs_reference', 'pools_disagree', 'pool_frozen']) {
    const c = comparisonOf('EXA', refused(code), NOW), t = c.sides[0].tokens[0]
    check(`${code}: the pool's price is not shown, and the stock is not called live`, t?.pricePerToken === null && t.pricePerShare === null && t.gap === null && t.liquidityUsd === null && !c.live && c.missing.length === 1 && !text(pageOf(refused(code))).includes('$200'))
  }
  const said = (/** @type {string} */ code) => comparisonOf('EXA', refused(code), NOW).sides[0].tokens[0]?.priceWhy ?? ''
  check('each refusal says its own reason: a pool nobody trades in is not called no pool', /^Nobody has traded in its largest pool for hours/.test(said('pool_frozen')) && /^No pool trades this token\./.test(said('no_pairs')) && new Set(PEG_REFUSALS.map(said)).size >= PEG_REFUSALS.filter((/** @type {string} */ r) => !['no_reference', 'reference_spread_wide'].includes(r)).length, PEG_REFUSALS.map(said).join(' | '))
  const odd = comparisonOf('EXA', refused('a_refusal_added_later'), NOW).sides[0].tokens[0]
  check('a refusal this page does not know shows no price', odd?.pricePerToken === null && odd.gap === null && (odd.priceWhy ?? '').length > 20)
  const noRef = refused('no_reference', { reference: { kind: 'nav_total_return', price_usd: null, updated_at: null } })
  const nr = comparisonOf('EXA', noRef, NOW)
  check('no issuer price: the pool\'s price stands, the gap is a sentence, and the stock is still live', nr.sides[0].tokens[0]?.pricePerShare === 100 && nr.sides[0].tokens[0].gap === null && nr.live && /publishes no price for this token right now/.test(text(section(pageOf(noRef), 'gap'))))
  const wide = comparisonOf('EXA', lists({ rhRead: reading('robinhood', { premium: null, premium_refused: 'reference_spread_wide' }) }), NOW).sides[1].tokens[0]
  check('a quote too wide: the pool\'s price stands, the gap is a sentence', wide?.pricePerShare === 100 && wide.gap === null && /bid and ask are too far apart/.test(wide.gapWhy ?? ''))
  const old = lists({ rhRead: reading('robinhood', { observed_at: iso(NOW - (STALE_S + 60) * 1000) }) }), oc = comparisonOf('EXA', old, NOW)
  check('a reading past half an hour is not the price now: no price, no gap, not live', oc.sides[1].tokens[0]?.pricePerToken === null && oc.sides[1].tokens[0].gap === null && !oc.live && /more than half an hour old/.test(text(pageOf(old))))
  const soon = AHEAD_S * 1000
  for (const [how, at] of /** @type {[string, unknown][]} */ ([['missing', null], ['unreadable', 'yesterday'], ['three hours ahead', iso(NOW + 3 * 3600e3)], ['just past the allowance', iso(NOW + soon + 1000)]])) {
    const l = lists({ cbRead: reading('coinbase', { observed_at: at }) }), c = comparisonOf('EXA', l, NOW), t = c.sides[0].tokens[0], seen = text(mainOf(pageOf(l)))
    check(`a reading whose time is ${how}: no price, no gap, not live, and no other time in its place`, t?.pricePerToken === null && t.pricePerShare === null && t.gap === null && t.liquidityUsd === null && t.readAt === null && t.multiplierAt === iso(NOW - 60e3) && !c.live && /The time of its last reading is missing or cannot be right/.test(seen) && !/\$200|unknown time/.test(seen), JSON.stringify(t))
    const f = lists({ cbRead: reading('coinbase', { reference: { kind: 'nav_total_return', price_usd: 199, updated_at: at } }) }), g = comparisonOf('EXA', f, NOW), u = g.sides[0].tokens[0], gap = text(section(pageOf(f), 'gap'))
    check(`an issuer's figure whose time is ${how}: no figure and no gap, and the pool's price stands`, u?.reference === null && u.gap === null && u.pricePerShare === 100 && g.live && /The time of the issuer's price is missing or cannot be right/.test(gap) && !/\$199|0 seconds/.test(gap), JSON.stringify(u))
  }
  check('two clocks a minute apart are not a time that cannot be', comparisonOf('EXA', lists({ cbRead: reading('coinbase', { observed_at: iso(NOW + 60e3) }) }), NOW).live)
  const zero = comparisonOf('EXA', lists({ cbRead: reading('coinbase', { dex_price_usd: 0 }) }), NOW).sides[0].tokens[0]
  check('a price of zero is no price', zero?.pricePerToken === null && zero.pricePerShare === null && zero.gap === null && (zero.priceWhy ?? '').length > 20)
  const split = lists({ cb: [rec({ multiplier: 20 })] }), sc = comparisonOf('EXA', split, NOW), sp = sc.sides[0].tokens[0], st = text(section(pageOf(split), 'tokens'))
  check('a split since the pool was read: no price of a share, and it says why', sp?.pricePerShare === null && sp.multiplier === 20 && sp.multiplierWas === 2 && !sc.live && /The number of shares in one token has changed, so the price of one share waits for the next reading\./.test(st) && /It was 2 when the pool was read/.test(st) && (st.match(/\$100\.00/g) ?? []).length === 1, st)
  check('...and the gap, both sides of it per token and from one reading, stands', sp?.gap === 200 / 199 - 1 && sp.pricePerToken === 200)
  for (const [how, m] of /** @type {[string, number][]} */ ([['a reverse split', 0.2], ['a change of a tenth of a percent', 2.002], ['a cut of a tenth of a percent', 1.998]])) {
    const t = comparisonOf('EXA', lists({ cb: [rec({ multiplier: m })] }), NOW).sides[0].tokens[0]
    check(`${how} is a change too: no price of a share`, t?.pricePerShare === null && t.multiplier === m && t.multiplierWas === 2 && /has changed/.test(t.priceWhy ?? ''), JSON.stringify(t))
  }
  check('...and the last digit of a long fraction is none', comparisonOf('EXA', lists({ cb: [rec({ multiplier: 2 + 1e-12 })] }), NOW).sides[0].tokens[0]?.pricePerShare === 100)
  // An announced change whose time has passed while the list still names the old number.
  const announced = (/** @type {string | null} */ at, /** @type {Record<string, unknown>} */ o = {}, /** @type {Partial<IssuerRecord>} */ p = {}) => lists({ rh: [rec({ issuer: 'robinhood', symbol: 'EXA', address: R, multiplier_pending: 10, multiplier_pending_at: at, ...p })], rhRead: reading('robinhood', { observed_at: iso(NOW - 90e3), dex_price_usd: 1000, premium: null, premium_refused: 'no_reference', ...o }) })
  const ten = 'due 8 November 2026, 13:55 UTC'
  const late = announced(iso(NOW - 300e3)), lc = comparisonOf('EXA', late, NOW), lt = lc.sides[1].tokens[0], ls = text(section(pageOf(late), 'tokens'))
  check('an announced split whose time has passed, the list still old: no price of a share, and it says why', lt?.pricePerShare === null && lt.multiplier === 1 && !lc.live && !ls.includes('$1,000') && /The number of shares in one token has changed, so the price of one share waits/.test(ls) && ls.includes(ten) && /its list does not show it yet\./.test(ls) && !/has announced a change/.test(ls), ls)
  const ahead = comparisonOf('EXA', announced(iso(NOW + 300e3)), NOW).sides[1].tokens[0], undated = comparisonOf('EXA', announced(null), NOW).sides[1].tokens[0]
  check('...and before its time, or with no date, the price stands beside the announcement', ahead?.pricePerShare === 1000 && ahead.multiplierPending === 10 && !ahead.multiplierDue && undated?.pricePerShare === 1000 && !undated.multiplierDue)
  const done = comparisonOf('EXA', announced(iso(NOW - 300e3), { multiplier: 10 }, { multiplier: 10 }), NOW).sides[1].tokens[0]
  check('...and once the list and the reading both carry it, the price is back', done?.pricePerShare === 100 && done.multiplierPending === null && !done.multiplierDue)
  const first = announced(iso(NOW - 300e3), { multiplier: 10 }), fs = text(section(pageOf(first), 'tokens'))
  check('...and a reading that has it before the list is not called what the token was', comparisonOf('EXA', first, NOW).sides[1].tokens[0]?.pricePerShare === null && !/It was 10/.test(fs) && fs.includes(ten), fs)
  const codes = [...PEG_REFUSALS, 'no_readings', 'not_minted'].map((/** @type {string} */ r) => refused(r))
  check('no code of ours reaches a reader', codes.every((l) => !/[a-z]+_[a-z]+/.test(text(mainOf(pageOf(l))))), codes.map((l) => text(mainOf(pageOf(l))).match(/[a-z]+_[a-z_]+/)?.[0]).join())
}

console.log('a stock without a pool price on both chains')
{
  const one = lists({ rh: [] }), t1 = text(mainOf(pageOf(one)))
  check('on one list only: said in words, with that issuer\'s terms alone', /What is missing here/.test(t1) && /Robinhood's list on Robinhood Chain has no token of this stock\./.test(t1) && /A part of a trust/.test(t1) && !/debt to you/.test(t1), t1)
  const none = lists({ rhRead: null }), t2 = text(mainOf(pageOf(none)))
  check('on both lists with no pool read: says which token has no price and why', /EXA on Robinhood Chain has no price here\. No pool of this token has been read yet\./.test(t2), t2)
  const unread = comparisonOf('EXA', lists({ missing: ['robinhood'] }), NOW)
  check('a list not read lately is said as not known, never as "has no token"', /was not read lately, so whether it has a token of this stock is not known/.test(unread.missing.join()) && !/has no token/.test(unread.missing.join()), unread.missing.join())
  const held = comparisonOf('EXA', lists({ cb: [], raw: [cb], held: { [A]: 'newly_listed' } }), NOW)
  check('a listing held is said as new or not confirmed, and its address is not shown', /new or not confirmed on the chain yet/.test(held.missing.join()) && !pageOf(lists({ cb: [], raw: [cb], held: { [A]: 'newly_listed' } })).includes(A), held.missing.join())
  const two = lists({ rh: [rec({ issuer: 'robinhood', symbol: 'EXA', address: R, isin: OTHER_ISIN })] }), tw = comparisonOf('EXA', two, NOW), t3 = pageOf(two)
  check('one ticker, two ISINs: two securities, so nothing is compared', tw.identity === 'different' && !tw.live && tw.sides.every((s) => s.tokens.length === 0) && !/<table/.test(t3) && /two different securities/.test(text(t3)), tw.missing.join())
  const unsure = comparisonOf('EXA', lists({ rh: [rec({ issuer: 'robinhood', symbol: 'EXA', address: R, isin: null })] }), NOW)
  check('a list that gives no ISIN: not certain it is one share, so nothing is compared', unsure.identity === 'unconfirmed' && !unsure.live && unsure.sides.every((s) => s.tokens.length === 0))
  const renamed = comparisonOf('EXA', lists({ rh: [rec({ issuer: 'robinhood', symbol: 'EXAMPLE', address: R })] }), NOW)
  check('the same ISIN under another symbol is the same share', renamed.live && renamed.sides[1].tokens[0]?.symbol === 'EXAMPLE')
  const ondo = lists({ co: [{ issuer: 'ondo', records: [rec({ issuer: 'ondo', symbol: 'EXAon', address: O })] }] })
  check('another issuer\'s token of the stock is named as not compared', /Also on an issuer's list: EXAon by Ondo on Robinhood Chain\. No price is read for it here, so it is not compared\./.test(text(pageOf(ondo))))
  const paused = text(pageOf(lists({ cb: [rec({ paused: ['mint'] })], rh: [rec({ issuer: 'robinhood', symbol: 'EXA', address: R, multiplier: 1, multiplier_pending: 8, multiplier_pending_at: '2026-11-10T14:30:00Z' })] })))
  check('a pause and an announced change of the multiplier are said', /the issuer reports it paused: mint/.test(paused) && /announced a change to 8, from 10 November 2026, 14:30 UTC\s?\./.test(paused), paused)
  const unsaid = text(section(pageOf(lists({ rh: [rec({ issuer: 'robinhood', symbol: 'EXA', address: R, multiplier_pending_none: true })] })), 'tokens'))
  check('a list that never announces a change says so, beside its own token alone', (unsaid.match(/The list does not say if a change is coming\./g) ?? []).length === 1, unsaid)
}

console.log('a word in the address')
{
  const read = lists()
  check('any case or an issuer\'s symbol moves to the ticker; an unknown word is unknown', wordOf('EXA', read).is === 'ticker' && wordOf('exa', read).is === 'moved' && wordOf('EXAc', read).is === 'moved' && wordOf('ZZZ', read).is === 'unknown' && wordOf('<b>', read).is === 'unknown' && wordOf('', read).is === 'unknown')
  const w = wordOf('ZZZ', lists({ missing: ['robinhood'] }))
  check('with a list unread an unknown word cannot be called unknown', w.is === 'unread' && w.lists.includes('Robinhood Chain'))
}

console.log('for a keyboard, a screen reader and the CSP')
{
  const html = pageOf(lists()), main = mainOf(html)
  check('no inline script, style or handler; the one script is the site\'s beacon', !/<script(?![^>]*\ssrc=)|<style|\sstyle=|\son[a-z]+=/.test(html) && (html.match(/<script/g) ?? []).length === 1)
  check('one h1, and every section is named by its own heading', (html.match(/<h1/g) ?? []).length === 1 && [...main.matchAll(/<section id="[a-z]+" aria-labelledby="([a-z-]+)"/g)].length === 3 && main.includes('<section id="short" aria-label="In short">') && [...main.matchAll(/aria-labelledby="([a-z-]+)"/g)].every((m) => main.includes(`<h2 id="${m[1]}">`)))
  const tables = main.match(/<table[\s\S]*?<\/table>/g) ?? []
  check('each table has a caption, a head per column and per row, and its roles written out', tables.length === 3 && tables.every((t) => /role="table"/.test(t) && /<caption class="sr-only">[^<]{20,}/.test(t) && (t.match(/<th scope="col" role="columnheader">/g) ?? []).length === 2 && !/<tr>|<td>|<th>/.test(t) && [...t.matchAll(/<tr role="row">(?=<th scope="row" role="rowheader">)/g)].length >= 4))
  check('every number in the table of the tokens has the time its pool was read in the same column, and so has the pool in its gap', (section(html, 'tokens').match(/These numbers were read<\/th><td role="cell"><time datetime="2026-11-08T13:55:00\.000Z">8 November 2026, 13:55 UTC<\/time><\/td><td role="cell"><time datetime="2026-11-08T13:55:00\.000Z">/g) ?? []).length === 1 && (text(section(html, 'gap')).match(/read 8 November 2026, 13:55 UTC/g) ?? []).length === 2)
  check('the terms come before the prices', main.indexOf('id="terms"') > 0 && main.indexOf('id="terms"') < main.indexOf('id="tokens"') && main.indexOf('id="tokens"') < main.indexOf('id="gap"'))
  check('noindex, in English, with the address linked to our check', html.includes('<meta name="robots" content="noindex">') && html.includes('<html lang="en">') && main.includes(`href="../verify?chain=base&amp;address=${A}"`))
  const nasty = pageOf(lists({ cb: [rec({ name: '<img src=x onerror=1>', address: A })] }))
  check('a name from a list is text, never markup', !nasty.includes('<img src=x') && nasty.includes('&lt;img'))
}

{
  const old = spawnSync(process.execPath, ['--no-experimental-strip-types', fileURLToPath(import.meta.url)], { encoding: 'utf8' })
  check('on a Node that runs no TypeScript this suite skips, saying so', old.status === 0 && /^ {2}SKIP the comparison page's suite: .*22\.18/.test(old.stdout) && !/ok {3}|passed/.test(old.stdout), old.stdout + old.stderr)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
