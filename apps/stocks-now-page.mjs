// apps/stocks-now-page.mjs: /now, the page of facts for people (owner, 07.12: the site as an app for ordinary people, in
// the safe form). One table per chain of the issuer's own tokens that have a current reading: how far the chain's price
// is from the issuer's, both prices, the issuer price's age (held over a weekend or a holiday: then it is the last
// close the issuer published), the deepest pool, the reading's time and source, and how many look-alikes of that
// token we have flagged. Pure: handed what the server already holds, it returns HTML.
//
// ⚠ FACTS, NOT ADVICE. No word here says what to do with a gap: no "profitable", "buy", "deal", "opportunity",
//   "cheap", "undervalued" (apps/now-page.test.mjs scans the page for them). A gap is the chain's price over the
//   issuer's, with its time; it is not a price someone can trade at, and the page says so.
// ⚠ NO NEW NUMBERS. Every number comes from evm/core/stocks/cross-chain.mjs overview(), the same function /api/overview
//   answers from, with no row limit; the look-alike count is the size of the impostor list's entries that name the
//   token, the same list /api/impostors serves.
// ⚠ NEVER A LOOK-ALIKE'S OWN TEXT. A row is the issuer's token by the issuer's ticker; a look-alike appears only as a
//   count. Its symbol and name are its creator's words (apps/untrusted-text.test.mjs) and never reach this page.
// ⚠ A LINK OPENS ONLY THE ISSUER'S CONTRACT. "Open in" links come from apps/stocks-wallet-links.mjs, built from the
//   row's issuer-list address alone; Robinhood Chain has none, only the address to copy and the reason.

import { siteBar, siteFoot, DATA_CREDIT } from './stocks-nav.mjs'
import { walletLinks, COINBASE_NOTE, ROBINHOOD_NO_LINK } from './stocks-wallet-links.mjs'
import { marketBlock } from '../evm/core/stocks/market-block.mjs'
import { REFERENCE_LAG_OPEN_S } from '../evm/core/stocks/passport.mjs'
import { gapMarkHtml, gapMarked, gapCaptionHtml } from './stocks-gap-badge.mjs'

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const CHAIN = Object.freeze({ base: 'Base', robinhood: 'Robinhood Chain' })
const ISSUER = Object.freeze({ coinbase: 'Coinbase', robinhood: 'Robinhood' })
/** Whose list a chain's table is, when the registry has not said (not loaded yet). */
const CHAIN_ISSUER = Object.freeze({ base: 'coinbase', robinhood: 'robinhood' })
/** An issuer price older than this while the market is closed is the last one the issuer published: "held". */
export const HELD_S = 3600
const ADDRESS = /^0x[0-9a-f]{40}$/

const ago = (s) => (s == null ? 'unknown' : s < 90 ? `${Math.round(s)} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`)
const pct = (x) => (x > 0 ? '+' : x < 0 ? '-' : '') + Math.abs(x * 100).toFixed(2) + '%'
const usd = (x) => (x == null || !Number.isFinite(x) ? 'n/a' : x >= 1000 ? '$' + Math.round(x).toLocaleString('en-US') : '$' + x.toFixed(x >= 1 ? 2 : 4))
const depth = (x) => (x == null || !Number.isFinite(x) ? 'n/a' : x >= 1e6 ? '$' + (x / 1e6).toFixed(1) + 'M' : x >= 1e3 ? '$' + Math.round(x / 1e3) + 'K' : '$' + Math.round(x))
const utc = (iso) => (iso ? new Date(iso).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'n/a')

/** Look-alikes flagged per issuer address, from the impostor list's items (their own text is never read here). */
export function lookalikeCounts (items) {
  const out = new Map()
  for (const i of items || []) {
    const a = String(i && i.registry_address || '').toLowerCase()
    if (ADDRESS.test(a)) out.set(a, (out.get(a) || 0) + 1)
  }
  return out
}

/** One table row: only the issuer's ticker and address, and numbers from the reading. */
/** The market block a row's gap is measured under: its own reference time decides whether that is frozen. */
const rowMarket = (r, now) => { const refAge = r.reference_age_s ?? null; return marketBlock(now, { referenceUpdatedAt: refAge != null ? new Date(now - refAge * 1000).toISOString() : null }) }

/** The mark under an issuer price older than REFERENCE_LAG_OPEN_S while the US market is open. */
const LAG_MARK = `<span class="nw-sub nw-lag" title="${esc(`The US market is open and the issuer's price is more than ${REFERENCE_LAG_OPEN_S / 60} minutes old`)}">not updated</span>`

function rowOf (chain, r, { now, session, lookalikes }) {
  const address = String(r.address).toLowerCase()
  const refAge = r.reference_age_s ?? null
  const held = session !== 'regular' && refAge != null && refAge > HELD_S
  // The passport's own line for reference_held_market_open: the two pages must never disagree about one token. The mark
  // is a line of its own under the issuer price, so the widest price cell stays as wide as before (now-page.test.mjs).
  const lagging = session === 'regular' && Number.isFinite(refAge) && refAge > REFERENCE_LAG_OPEN_S
  const seen = Date.parse(r.observed_at)
  const n = lookalikes ? lookalikes.get(address) || 0 : 0
  const link = `./?${encodeURIComponent(chain)}=${encodeURIComponent(r.symbol)}`
  return `<tr data-gap="${Math.abs(r.premium)}" data-depth="${Number.isFinite(r.liquidity_usd) ? r.liquidity_usd : 0}" data-ticker="${esc(r.symbol)}" data-time="${Number.isFinite(seen) ? seen : 0}">
  <td class="nw-tok"><a href="${esc(link)}"><b>${esc(r.symbol)}</b></a><span class="nw-addr" title="${esc(address)}">${esc(address.slice(0, 6) + '…' + address.slice(-4))}</span><span class="nw-tag ok">Issuer-listed</span></td>
  <td class="n nw-gap" data-label="Chain vs issuer"><span class="nw-pct">${esc(pct(r.premium))}</span>${gapMarkHtml(rowMarket(r, now))}</td>
  <td class="n nw-px" data-label="On-chain price"><span class="nw-on">${esc(usd(r.dex_price_usd))}</span><span class="nw-sub">read <span class="nw-time" data-at="${Number.isFinite(seen) ? seen : ''}">${esc(ago(Number.isFinite(seen) ? (now - seen) / 1000 : null))}</span></span><span class="nw-sub nw-ref">issuer ${esc(usd(r.reference_price_usd))} · ${held ? 'held, ' : ''}${esc(ago(refAge))}</span>${lagging ? LAG_MARK : ''}</td>
  <td class="n" data-label="Pool depth">${esc(depth(r.liquidity_usd))}</td>
  <td class="nw-open" data-label="Open in">${openCell(chain, address)}</td>
  <td class="nw-look" data-label="Look-alikes">${lookCell(lookalikes, n, link)}</td>
</tr>`
}

/**
 * The "Look-alikes" cell: a count badge, with its words in the title and for a screen reader. A list that is not
 * loaded is "n/a" and says so, never a zero.
 */
function lookCell (lookalikes, n, link) {
  if (lookalikes == null) return '<span class="nw-tag nw-n" title="Look-alike list not loaded">n/a</span>'
  const words = n ? `${n} look-alike${n === 1 ? '' : 's'} flagged` : 'No look-alikes flagged'
  return n
    ? `<a href="${esc(link)}" class="nw-tag nw-n warn" title="${words}; opens the passport" aria-label="${words}">${n}</a>`
    : `<span class="nw-tag nw-n" title="${words}" aria-label="${words}">0</span>`
}

/**
 * The "Open in" cell: the exchange links for the issuer's token on Base; on Robinhood Chain, its address to copy.
 * listed: true is asserted here, not read, because every row on this page is an issuer-list row: overview() builds its
 * rows from the issuer's registry alone (evm/core/stocks/cross-chain.mjs), and nowPage drops a row whose address is not
 * 0x and 40 hex. A row from any other source must not reach this function without its own listed flag.
 */
function openCell (chain, address) {
  const links = walletLinks({ chain, address, listed: true })
  if (links.length) return links.map((l) => `<a class="nw-out" href="${esc(l.href)}" target="_blank" rel="noopener noreferrer">${esc(l.venue)}</a>`).join('')
  if (chain !== 'robinhood') return ''
  return `<button type="button" class="nw-copy" data-copy="${esc(address)}" aria-label="Copy the issuer's address ${esc(address)}">Copy address</button>`
}

const SESSION_WORDS = Object.freeze({
  regular: 'The US market is open. An issuer updates its price in steps, not trade by trade: check its age in each row.',
  pre: 'The US market is in its pre-market session: the issuer\'s price may be the last close.',
  post: 'The US market is in its after-hours session: the issuer\'s price may be the last close.',
  closed: 'The US market is closed: the issuer\'s price is the last one it published, marked "held", while the chain trades on.',
})

/**
 * @param {object} p
 * @param {object} p.chains     per chain, overview()'s answer for it, with every priced row (no limit)
 * @param {object} p.market     usEquitySession(now)
 * @param {object} p.impostors  per chain, the impostor list's items (only registry_address is read)
 * @param {object} p.sources    per chain, { registry, reference } in words (the passport's own sources)
 * @param {string} p.dexSource  where an on-chain price comes from, in words
 * @param {number} p.now
 * @param {boolean} [p.hideRh]  the landing's switch: Robinhood Chain hidden (index.html <body class="no-rh">)
 * @param {object} p.assets     { css, docsCss, nowJs, beacon }
 */
export function nowPage ({ chains, market, impostors = {}, sources = {}, dexSource = '', now, hideRh = true, assets }) {
  const session = market && market.session
  const sections = Object.entries(chains || {}).map(([chain, o]) => {
    // A list that is not loaded is said so, never shown as "none flagged" (outside review, 07.12).
    const lookalikes = Array.isArray(impostors[chain]) ? lookalikeCounts(impostors[chain]) : null
    const issuer = ISSUER[(o && o.issuer) || CHAIN_ISSUER[chain]] || (o && o.issuer) || 'issuer'
    const rows = (o && Array.isArray(o.rows) ? o.rows : []).filter((r) => r && Number.isFinite(r.premium) && ADDRESS.test(String(r.address).toLowerCase()))
      // The terminal's order (owner's staleness rule of 01.01): rows against a current issuer price by the gap, then the
      // ones against an old price, under their own subheading. A click on a column sorts them all plainly (now.js).
      .sort((a, b) => Number(a.reference_held === true) - Number(b.reference_held === true) || Math.abs(b.premium) - Math.abs(a.premium))
    const firstOld = rows.findIndex((r) => r.reference_held === true)
    const older = `<tr class="nw-older"><th colspan="6" scope="colgroup">Against an older ${esc(issuer)} price</th></tr>\n`
    const notShown = o ? (o.unpriced || 0) + (o.stale || 0) : 0
    // The session once, for the table, and only when a row's gap is against a held price (its mark says which rows).
    const marked = rows.map((r) => rowMarket(r, now)).find(gapMarked)
    // Rows whose issuer price is older than the passport's reference_held_market_open line, counted under the heading.
    const lag = session === 'regular' ? rows.filter((r) => Number.isFinite(r.reference_age_s) && r.reference_age_s > REFERENCE_LAG_OPEN_S).length : 0
    const body = rows.length
      ? `<div class="nw-wrap"><table class="nw-table nw-now" data-sortable>${marked ? '\n  ' + gapCaptionHtml(marked.session) : ''}
  <thead><tr><th scope="col"><button type="button" data-sort="ticker">Token</button></th><th scope="col" class="n nw-gap-h"${firstOld < 0 ? ' aria-sort="descending"' : ''}><button type="button" data-sort="gap">Chain vs issuer</button>${firstOld < 0 ? '' : '<span class="nw-sub nw-order">fresh first</span>'}</th><th scope="col" class="n"><span class="nw-th-t">On-chain price</span><span class="nw-sub"><span class="nw-th-t">issuer price under it · </span><button type="button" data-sort="time" title="Sort by when the on-chain price was read">Read</button></span></th><th scope="col" class="n"><button type="button" data-sort="depth">Pool depth</button></th><th scope="col" class="nw-nosort">Open in</th><th scope="col" class="nw-nosort" title="Contracts we flagged for copying this token's symbol or name">Look-alikes</th></tr></thead>
  <tbody>
${rows.map((r, i) => (i === firstOld ? older : '') + rowOf(chain, r, { now, session, lookalikes })).join('\n')}
  </tbody>
</table></div>`
      : '<p class="nw-empty">No current reading on this chain right now.</p>'
    return `<section class="nw-chain${chain === 'robinhood' ? ' rh-only' : ''}" id="${esc(chain)}">
  <h2>${esc(CHAIN[chain] || chain)} <span class="nw-issuer">${esc(issuer)} tokens</span></h2>
  <p class="nw-count">${rows.length} with a current price${o && o.listed != null ? ` of ${o.listed} on the issuer's list` : ''}${notShown ? `; not ranked: ${notShown} more, whose reading has no usable price or is old` : ''}. Readings up to ${esc(utc(o && o.newest_reading_at))}.${lag ? ` For ${lag} of ${rows.length}, the issuer's price is more than ${REFERENCE_LAG_OPEN_S / 60} minutes old: part of the gap may be the market moving since.` : ''}</p>
  ${body}
  ${rows.length ? `<p class="nw-wallet">${esc(chain === 'base' ? COINBASE_NOTE : ROBINHOOD_NO_LINK)}</p>` : ''}
  <p class="nw-source">Issuer list: <a href="${esc(sources[chain]?.registry || '#')}" rel="noopener">${esc(issuer)}</a>. Issuer price: ${esc(sources[chain]?.reference || '')}. On-chain price: ${esc(dexSource)}.</p>
</section>`
  }).join('\n')
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Issuer tokens against the chain, live · Proof of Stock</title>
  <meta name="description" content="Every issuer-listed stock token with a current reading: the chain's price against the issuer's, pool depth, and when and where each was read. Not advice.">
  <meta name="theme-color" content="#050608">
  <meta http-equiv="refresh" content="300">
  <link rel="stylesheet" href="${esc(assets.css)}">
  <link rel="stylesheet" href="${esc(assets.docsCss)}">
  ${assets.nowJs ? `<script src="${esc(assets.nowJs)}" defer></script>` : ''}
  ${assets.beacon ? `<script src="${esc(assets.beacon)}" defer></script>` : ''}
</head>
<body class="dx${hideRh ? ' no-rh' : ''}">
  ${siteBar({ current: 'now' })}
  <main class="nw-main">
    <h1>Now: the issuer's tokens against the chain</h1>
    <p class="nw-lede">Each row is an issuer's own token, read from the issuer's list. The gap is the chain's price over the issuer's price for the same token: what the pools say against what the issuer says, at the times shown. It is not a price you can trade at, and a large one most often means the issuer's price is held while the market is closed.</p>
    <p class="nw-market">${esc(SESSION_WORDS[session] || 'The US market\'s session is unknown right now.')}</p>
    ${sections}
    ${Object.values(chains || {}).some((o) => (o?.rows || []).some((r) => Number.isFinite(r?.premium))) ? DATA_CREDIT : ''}
    <p class="nw-never">Facts with their time and source, not advice. Proof of Stock never trades, never asks for a wallet, and never says whether a stock is a good buy.</p>
    <p class="st-note">Built ${esc(utc(new Date(now).toISOString()))} · refreshes every 5 minutes · for code: <a href="api/overview">/api/overview</a> and <a href="api/impostors">/api/impostors</a></p>
  </main>
  ${siteFoot()}
</body>
</html>`
}
