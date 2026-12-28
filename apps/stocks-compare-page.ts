// apps/stocks-compare-page.ts: /compare/<TICKER>, one stock's tokens from Coinbase and from Robinhood side by side, for a
// person. Behind a switch, off by default (apps/stocks-compare-switch.mjs). Pure: values in (apps/stocks-compare.ts),
// HTML out; the server only routes.
//
// ⚠ THE TERMS COME FIRST. What a holder holds, and against whom, differs between the issuers for good; the distance of a
//   pool from an issuer's figure is mostly the age of that figure and the pool's own fee. So the terms are the page's
//   main table and the prices follow it, with what they cannot tell said beside them.
// ⚠ SHORT FIRST, SOURCES FOLDED, HOLES NEVER. The page opens with four short rows and folds what backs a cell (native
//   <details>, no script). What a reader must not miss stands in view: a fact not found, a document read for another
//   stock, the closed market, the day the documents were read.
// ⚠ THE KIND OF REFERENCE STANDS WITH THE NUMBER. Coinbase's is a net asset value that carries dividends, Robinhood's the
//   point halfway between a bid and an ask. Each gap is in its own issuer's block, never two gaps in one row.
// ⚠ TWO PRICES SIDE BY SIDE READ AS A RANKING. So the line that they do not say which token costs less stands in view,
//   over them. "Pool" is said in plain words once, before anything on the page leans on it.
// ⚠ NO SIDE IS NAMED BETTER, and no word here says what to do. No script but the site's beacon, no inline style: the
//   site's CSP allows neither. Works with none.

import { siteBar, siteFoot } from './stocks-nav.mjs'
import { escapeHtml, SITE_TITLE } from '../evm/core/stocks/page-meta.mjs'
import { CHAIN_LABEL, ISSUER_LABEL } from './stocks-token-page.mjs'
import { comparisonOf, wordOf } from './stocks-compare.ts'
import { DOCS, TERMS } from './stocks-compare-terms.ts'
import type { Comparison, ListsRead, Side, TokenFacts } from './stocks-compare.ts'
import type { Cell, Doc, IssuerId, Source, TermsRow } from './stocks-compare-terms.ts'

export { comparisonOf, wordOf }
export type { ListsRead }

/** The page's own stylesheet, in apps/stocks-web/: served only while the switch is on. */
export const COMPARE_CSS = 'compare.css'

export interface Assets { css: string, docsCss: string, compareCss: string, beacon: string }

const esc = (s: unknown): string => String(escapeHtml(s))
const label = (map: object, k: string): string => (map as Record<string, string>)[k] ?? k
const who = (i: string): string => label(ISSUER_LABEL, i)
const where = (c: string): string => label(CHAIN_LABEL, c)

const usd = (x: number): string => '$' + (x >= 1000 ? x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : x.toFixed(x >= 1 ? 2 : 4))
const usdWhole = (x: number): string => '$' + Math.round(x).toLocaleString('en-US')
const shares = (x: number): string => x.toLocaleString('en-US', { maximumFractionDigits: 6 })
/** A gap as a signed percent; one that rounds to nothing carries no sign. */
export const signed = (x: number): string => { const p = Math.abs(x * 100).toFixed(2); return p === '0.00' ? '0.00%' : (x > 0 ? '+' : '-') + p + '%' }
const ago = (s: number): string => (s < 90 ? `${Math.round(s)} seconds` : s < 5400 ? `${Math.round(s / 60)} minutes` : s < 172800 ? `${Math.round(s / 3600)} hours` : `${Math.round(s / 86400)} days`)
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** "4 August 2026" of a YYYY-MM-DD day. */
export const dayWords = (d: string): string => { const [y, m, n] = d.split('-').map(Number); return `${n} ${MONTHS[(m ?? 1) - 1]} ${y}` }
/** A moment as text a machine can read too. */
function time (iso: string | null): string {
  const t = iso == null ? NaN : Date.parse(iso)
  if (!Number.isFinite(t)) return 'at an unknown time'
  const z = new Date(t).toISOString()
  return `<time datetime="${esc(z)}">${esc(`${dayWords(z.slice(0, 10))}, ${z.slice(11, 16)} UTC`)}</time>`
}

interface Column { issuer: IssuerId, title: string, sub: string }
interface Row { label: string, note?: string, warn?: boolean, cells: string[] }

/**
 * A table of one column per token or issuer. On a narrow screen the stylesheet sets each row's question over its answers,
 * which strips a table's meaning from the tags, so the roles are written out; the column heads stay at the top of the
 * screen while the table is read.
 */
function table (caption: string, columns: readonly Column[], rows: readonly Row[], short = false): string {
  return `<table class="cp-table${short ? ' cp-short' : ''}" role="table">
  <caption class="sr-only">${esc(caption)}</caption>
  <thead role="rowgroup"><tr role="row"><td role="cell"></td>${columns.map((c) => `<th scope="col" role="columnheader">${esc(c.title)}<span class="nw-sub">${esc(c.sub)}</span></th>`).join('')}</tr></thead>
  <tbody role="rowgroup">
${rows.map((r) => `<tr role="row"><th scope="row" role="rowheader">${esc(r.label)}${r.note ? `<span class="cp-both${r.warn ? ' cp-none' : ''}">${esc(r.note)}</span>` : ''}</th>${r.cells.map((c) => `<td role="cell">${c}</td>`).join('')}</tr>`).join('\n')}
  </tbody>
</table>`
}

const docLink = (d: Doc): string => `<a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">${esc(d.title)}</a>${d.dated ? `, ${esc(dayWords(d.dated))}` : ''}`
const sourceLine = (s: Source): string => `<span class="nw-sub">${docLink(s.doc)}, ${esc(s.where)}. Read ${esc(dayWords(s.doc.read))}.</span>`
/** What a cell rests on, folded; `of` names the cell for a reader who hears the control alone. */
const fold = (of: string, inner: string): string => `<details class="cp-src"><summary>Source<span class="sr-only"> of: ${esc(of)}</span></summary>${inner}</details>`

/**
 * A cell of the terms: the fact, or visibly nothing, with its sources folded under it. In view without opening anything:
 * that a fact was not found (unless its row has said so of both: `said`), and that a document was read for another stock
 * than the page's (the short answer says so in full).
 */
export function termsCell (c: Cell, ticker: string, of: string, said = false): string {
  const docs: readonly Doc[] = c.found ? c.sources.map((s) => s.doc) : c.lookedIn
  const other = docs.find((d) => d.readFor != null && d.readFor !== ticker)?.readFor
  const tag = other != null ? `<span class="cp-other">Read for ${esc(other)}</span> ` : ''
  return c.found
    ? `${esc(c.text)} ${tag}${fold(of, c.sources.map(sourceLine).join(''))}`
    : `${said ? '' : `<span class="cp-none">Not found in the ${docs.length > 1 ? 'documents' : 'document'}.</span> `}${tag}${fold(of, docs.map((d) => `<span class="nw-sub">Looked for in: ${docLink(d)}. Read ${esc(dayWords(d.read))}.</span>`).join(''))}`
}

const tokensOf = (c: Comparison): TokenFacts[] => c.sides.flatMap((s) => s.tokens)
const listing = (c: Comparison): Side[] => c.sides.filter((s) => s.tokens.length > 0)

const columnsOf = (sides: readonly Side[]): Column[] => sides.map((s) => ({ issuer: s.issuer, title: who(s.issuer), sub: `${s.tokens.map((t) => t.symbol).join(', ')} on ${where(s.chain)}` }))
/** The stocks the documents were read for, where one of them is not the page's. */
const readForOther = (ticker: string): string | undefined => Object.values(DOCS).map((d): string | null => d.readFor).find((t): t is string => t != null && t !== ticker)

/** The answer in four rows: the table's own rows, in fewer words. */
function shortSection (c: Comparison): string {
  const sides = listing(c)
  if (!sides.length) return ''
  const rows = TERMS.filter((r): r is TermsRow & { short: NonNullable<TermsRow['short']> } => r.short != null).map((r) => ({ label: r.label, cells: sides.map((s) => esc(r.short[s.issuer])) }))
  const other = readForOther(c.ticker)
  return `<section id="short" aria-label="In short">
      ${table(`In short: what a holder of each issuer's ${c.ticker} token gets`, columnsOf(sides), rows, true)}
      ${other ? `<p class="cp-note cp-other">We read the documents for ${esc(other)}. Those for ${esc(c.ticker)} may differ.</p>` : ''}
    </section>`
}

/** The days the documents were read, in words. */
const daysRead = (): string => [...new Set(Object.values(DOCS).map((d) => d.read))].sort().map(dayWords).join(' and ')

function termsSection (c: Comparison): string {
  const sides = listing(c)
  if (!sides.length) return ''
  const rows = TERMS.map((r) => {
    // Not found on either side is said once, over the two cells, which then hold only where it was looked for.
    const none = sides.length > 1 && sides.every((s) => !r.cells[s.issuer].found)
    const both = none ? 'we found none in their documents.' : r.both
    return { label: r.label, note: both ? `${sides.length > 1 ? 'Both: ' : ''}${both}` : '', warn: none, cells: sides.map((s) => termsCell(r.cells[s.issuer], c.ticker, `${r.label}, ${who(s.issuer)}`, none)) }
  })
  const has = (i: IssuerId): boolean => sides.some((s) => s.issuer === i)
  const notes = [
    ...(readForOther(c.ticker) && has('coinbase') ? [`Coinbase has a prospectus for each stock: find the one for ${esc(c.ticker)} on ${docLink(DOCS.coinbasePage)}.`] : []),
    ...(has('robinhood') ? ['The stock token in Robinhood\'s EU app is another product, with other terms.'] : []),
  ]
  return `<section id="terms" aria-labelledby="terms-h">
      <h2 id="terms-h">What each token gives you</h2>
      <p class="cp-p">Our words, from the issuers' own documents, read ${esc(daysRead())}. Every cell has its source. The documents decide, not this table.</p>
      ${table(`What a holder of each issuer's ${c.ticker} token gets, by the issuer's own documents`, columnsOf(sides), rows)}
      ${notes.length ? `<p class="cp-note">${notes.join(' ')}</p>` : ''}
    </section>`
}

/** What a pool is, said once on a page, before the word is used. */
const POOL_IS = 'A pool is a shared pot of tokens and dollars that people trade with. Their trades set the price.'

const orWhy = (html: string | null, why: string | null): string => html ?? `<span class="cp-none">${esc(why ?? 'Not known.')}</span>`

/** What stands under the shares in one token: a change since the pool was read, one announced, or that none is ever announced. */
function sharesNote (t: TokenFacts): string {
  const lines = [
    ...(t.readAt != null && t.multiplierAt !== t.readAt ? [`By the issuer's list, read ${time(t.multiplierAt)}.${t.multiplierWas != null ? ` It was ${esc(shares(t.multiplierWas))} when the pool was read.` : ''}`] : []),
    ...(t.multiplierDue && t.multiplierPending != null ? [`The issuer's change to ${esc(shares(t.multiplierPending))} was due ${time(t.multiplierPendingAt)}; its list does not show it yet.`] : t.multiplierPending != null ? [`The issuer has announced a change to ${esc(shares(t.multiplierPending))}${t.multiplierPendingAt != null ? `, from ${time(t.multiplierPendingAt)}` : ', with no date'}.`] : []),
    ...(t.pendingUnsaid ? ['The list does not say if a change is coming.'] : []),
  ]
  return lines.map((l) => `<span class="nw-sub">${l}</span>`).join('')
}

function tokenSection (c: Comparison): string {
  const tokens = tokensOf(c)
  if (!tokens.length) return ''
  const columns = tokens.map((t) => ({ issuer: t.issuer, title: who(t.issuer), sub: `${t.symbol} on ${where(t.chain)}` }))
  const rows: Row[] = [
    {
      label: 'Token', cells: tokens.map((t) => `<b>${esc(t.symbol)}</b> on ${esc(where(t.chain))}<a class="cp-addr" href="../verify?chain=${esc(t.chain)}&amp;address=${esc(t.address)}" rel="nofollow"><code>${esc(t.address)}</code></a><a href="../?chain=${esc(t.chain)}&amp;address=${esc(t.address)}">Token page<span class="sr-only"> of ${esc(t.symbol)}</span></a>${t.paused.length ? `<span class="nw-tag warn">the issuer reports it paused: ${esc(t.paused.join(', '))}</span>` : ''}`),
    },
    {
      label: 'Shares in one token',
      cells: tokens.map((t) => orWhy(t.multiplier != null && t.multiplier > 0 ? `<b>${esc(shares(t.multiplier))}</b>${sharesNote(t)}` : null, 'The issuer\'s list does not say.')),
    },
    { label: 'Pool price of one share', cells: tokens.map((t) => orWhy(t.pricePerShare != null ? `<b>${esc(usd(t.pricePerShare))}</b>` : null, t.priceWhy)) },
    { label: 'Money in that pool', cells: tokens.map((t) => orWhy(t.liquidityUsd != null ? `<b>${esc(usdWhole(t.liquidityUsd))}</b>` : null, t.pricePerToken == null ? 'Not shown without a price.' : 'It was not read.')) },
    { label: 'These numbers were read', cells: tokens.map((t) => time(t.readAt ?? t.multiplierAt)) },
  ]
  return `<section id="tokens" aria-labelledby="tokens-h">
      <h2 id="tokens-h">The tokens and their prices</h2>
      <p class="cp-p">${c.live ? `${POOL_IS} ` : ''}Each price is for one share, from that token's largest pool.</p>
      ${tokens.filter((t) => t.pricePerShare != null).length > 1 ? '<p class="cp-p cp-key">These prices, each read at its own time, from pools of different size and before fees, do not say which token costs less.</p>' : ''}
      ${table(`Each issuer's ${c.ticker} token: contract, chain, shares per token, pool price per share, the money in the pool and when it was read`, columns, rows)}
    </section>`
}

/** What each kind of reference is, by its kind: the words that stand beside the number. */
export const REFERENCE_KIND: Readonly<Record<string, { short: string, what: string, moved: string }>> = {
  nav_total_return: { short: 'net asset value', what: 'A net asset value: what the issuer says one token is worth, with reinvested dividends already in it.', moved: 'published' },
  token_bid_ask_mid: { short: 'price halfway between its buying and selling quotes', what: 'Halfway between the price quoted to buy one token and the price quoted to sell it. Nobody has to trade at that price.', moved: 'unchanged since' },
}
const OTHER_KIND = { short: 'own price', what: 'The issuer\'s own price; the issuer does not say how it is made.', moved: 'from' }

function gapBlock (t: TokenFacts): string {
  const kind = t.reference ? REFERENCE_KIND[t.reference.kind] ?? OTHER_KIND : null
  const name = who(t.issuer)
  const rows: [string, string][] = [
    ...(kind && t.reference ? [
      [`${name}'s figure for one token`, `<b>${esc(usd(t.reference.pricePerToken))}</b><span class="nw-sub">${esc(kind.what)}</span><span class="nw-sub">${esc(kind.moved)} ${time(t.reference.updatedAt)}${t.reference.ageS != null ? `, ${esc(ago(t.reference.ageS))} ago` : ''}</span>`] as [string, string],
    ] : []),
    ['Pool price of one token', orWhy(t.pricePerToken != null ? `<b>${esc(usd(t.pricePerToken))}</b><span class="nw-sub">read ${time(t.readAt)}</span>` : null, t.priceWhy)],
    ['Pool against that figure', orWhy(t.gap != null && kind ? `<b>${esc(signed(t.gap))}</b> against ${esc(name)}'s ${esc(kind.short)}` : null, t.gapWhy)],
  ]
  return `<article class="tk-v cp-gap" data-issuer="${esc(t.issuer)}">
        <h3>${esc(name)}: ${esc(t.symbol)} on ${esc(where(t.chain))}</h3>
        <dl class="cp-kv">${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join('')}</dl>
        ${t.halted ? '<p class="cp-note">The issuer reports that trading in the share is halted.</p>' : ''}${t.gap != null && t.marketNote ? `<p class="cp-note">${esc(t.marketNote)}</p>` : ''}
      </article>`
}

/** Folded, closed at first: a reader who came for the difference between the tokens does not find it in these percents. */
function gapSection (c: Comparison): string {
  const tokens = tokensOf(c)
  if (!tokens.length) return ''
  return `<section id="gap" aria-labelledby="gap-h">
      <details class="cp-fold">
      <summary><h2 id="gap-h">Each pool against its own issuer's figure</h2><span class="nw-sub">Is a pool's price near what that token's issuer says it is worth?</span></summary>
      <p class="cp-p">A small distance is ordinary: the two are read at different moments, and every pool has a fee.${tokens.length > 1 ? ' The figures below are not made the same way or at the same time, so they do not answer which token costs less.' : ''}</p>
      ${tokens.map(gapBlock).join('\n      ')}
      </details>
    </section>`
}

const titleText = (c: Comparison): string => {
  const sides = listing(c).map((s) => who(s.issuer))
  const stock = c.name ? `${c.name} (${c.ticker})` : c.ticker
  return sides.length === 2 ? `${stock}: the ${sides.join(' and ')} tokens side by side` : `${stock}: comparing stock tokens`
}

function opening (c: Comparison): string {
  const sides = listing(c)
  if (c.identity !== 'same' || !sides.length) return ''
  const share = c.name ?? c.ticker
  return `<p class="tk-answer">${esc(sides.length === 2 ? `Both follow the same ${share} share. Neither is the share itself, and they are not the same thing to hold.` : `Only one of the two issuers compared here has a token of ${share} that can be shown now. It is not the share itself.`)}</p>`
}

/** The heading: short, so that the answer under it is on a phone's first screen. */
const heading = (c: Comparison): string => (listing(c).length === 2 ? `${c.ticker}: the Coinbase and Robinhood tokens` : `${c.ticker}: comparing stock tokens`)

/** The page of one known stock. */
export function comparePage ({ ticker, read, now, assets }: { ticker: string, read: ListsRead, now: number, assets: Assets }): string {
  const c = comparisonOf(ticker, read, now)
  const title = titleText(c), T = esc(c.ticker)
  const tokenPage = `../token/${esc(encodeURIComponent(c.ticker))}`
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${esc(title)} · ${esc(SITE_TITLE)}</title>
  <meta name="description" content="${esc(`What a holder of each issuer's ${c.ticker} token holds, dividends, votes and redemption, with each document linked, and each pool against its own issuer's figure. Not investment advice.`)}">
  <meta name="robots" content="noindex">
  <meta name="theme-color" content="#050608">
  <link rel="stylesheet" href="${esc(assets.css)}">
  <link rel="stylesheet" href="${esc(assets.docsCss)}">
  <link rel="stylesheet" href="${esc(assets.compareCss)}">
  <script src="${esc(assets.beacon)}" defer></script>
</head>
<body class="dx">
  ${siteBar({ current: null, root: '../' })}
  <main class="nw-main tk-main cp-main">
    <nav class="tk-crumbs" aria-label="Breadcrumb"><a href="../">${esc(SITE_TITLE)}</a> › <a href="${tokenPage}">${T}</a> › <span aria-current="page">Compare</span></nav>
    <h1>${esc(heading(c))}</h1>
    ${opening(c)}
    ${shortSection(c)}
    ${c.live ? '' : `<div class="cp-missing" id="missing"><h2>What is missing here</h2>
      <p>Prices stand side by side here only when Coinbase's token on Base and Robinhood's on Robinhood Chain both have one now. ${POOL_IS}</p>
      <ul>${c.missing.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>`}
    <p class="nw-market">${esc(c.market)}</p>
    ${termsSection(c)}
    ${tokenSection(c)}
    ${gapSection(c)}
    ${c.others.length ? `<p class="cp-p" id="others">Also on an issuer's list: ${c.others.map((o) => `${esc(o.symbol)} by ${esc(who(o.issuer))} on ${esc(where(o.chain))}`).join('; ')}. No price is read for ${c.others.length === 1 ? 'it' : 'them'} here, so ${c.others.length === 1 ? 'it is' : 'they are'} not compared.</p>` : ''}
    <p class="cp-p">Every ${T} token on an issuer's list${c.isin ? ` (ISIN ${esc(c.isin)})` : ''}, and tokens by others that only copy its name: <a href="${tokenPage}">the ${T} page</a>.</p>
    <p class="nw-never">Not investment, legal or tax advice. Proof of Stock never trades and never says whether a stock or a token is a good buy.</p>
    <p class="st-note">Page built ${time(new Date(now).toISOString())}. Pools are read every 15 minutes.</p>
  </main>
  ${siteFoot({ root: '../' })}
</body>
</html>`
}
