// @ts-check
// apps/stocks-desk-page.mjs: /desk, tokenized stocks in their Solana pools against the issuer's share price. It only
// reads the file a scheduled collector wrote (scripts/stocks/desk-collect.mjs): no request to anyone is made here.
//
// ⚠ OLD IS NEVER SHOWN AS FRESH. No file: "No data yet". A file older than STALE_S: its date and no numbers.
// ⚠ FACTS, NOT ADVICE: a premium is what a pool's last trade said against the issuer's price, not a price to trade at.
// ⚠ No text from the file is trusted: every value is checked here, a flag is shown only if it is one of FLAGS, and
//   the page's script (apps/stocks-web/desk.js) writes text only, never markup.
// The table, its filters and the token panel are the old desk's (owner), drawn from the data this page carries.
import fs from 'node:fs'
import { siteBar, siteFoot } from './stocks-nav.mjs'

export const DESK_PATH = '/desk'
/** The collector runs hourly and takes a while: past this a run has been missed and the numbers are not shown. */
export const STALE_S = 150 * 60

/** code: [chip label, level, what it says] */
export const FLAGS = Object.freeze({
  issuer_halted: ['halted', 'red', 'The issuer reports trading halted.'],
  mint_paused: ['paused', 'red', 'Transfers of this mint are paused on chain.'],
  mint_unknown: ['mint unread', 'red', 'The mint could not be read on chain, so there is no premium.'],
  no_multiplier: ['no multiplier', 'red', 'The issuer gave no usable multiplier, so there is no premium.'],
  multiplier_mismatch: ['multiplier mismatch', 'red', 'The issuer and the mint give different multipliers, so there is no premium.'],
  no_share_price: ['no share price', 'red', 'No share price to compare with: none was given, or it is older than a multiplier change.'],
  share_price_behind: ['old share price', 'red', 'The US market has traded since this share price was given, so there is no premium against it.'],
  pool_not_read: ['not read', 'red', 'The price source did not answer for this token in this run, so it has no numbers here.'],
  no_deep_pool: ['no deep pool', 'red', 'No pool against a dollar stable or SOL holds $10,000 or more.'],
  multiplier_change_pending: ['multiplier change', 'amber', 'A change of the multiplier is announced on the mint.'],
  issuer_status_unknown: ['issuer status unknown', 'amber', 'The issuer did not say whether trading is halted.'],
  share_price_old: ['old quote', 'amber', 'The share price was more than 15 minutes old while the US market was open.'],
  session_unknown: ['other exchange', 'amber', 'The share is listed outside the US: its market session is not tracked.'],
  thin_pool: ['thin', 'amber', 'The pool holds under $50,000: a large order moves the price.'],
  no_trades_24h: ['no trades 24h', 'amber', 'No trade in this pool in 24 hours: its price is where the last trade left it.'],
  idle_1h: ['idle 1h', 'amber', 'No trade in the last hour: the price is that of the last trade.'],
  pools_disagree: ['pools disagree', 'amber', 'Deep pools of this token are more than 2% apart.'],
  permanent_delegate: ['issuer delegate', 'info', 'The issuer holds a permanent delegate: it can move this token out of any account.'],
})

/** @typedef {{ pool: string, dex: string, other_symbol: string, price_usd: number | null, liquidity_usd: number | null, premium_pct: number | null, tx_h1: number | null, tx_h24: number | null }} PoolRow */
/**
 * One token of the collector's file.
 * @typedef {{ mint: string, symbol: string, name: string, multiplier: number | null, reference: { price: number, age_s: number, held: boolean } | null, headline: PoolRow | null, pools: PoolRow[], all_venue_usd: number | null, issuer_state: { period: string, open_now: boolean | null } | null, flags: string[] }} Row
 */
/** @typedef {{ collected_at: string, session: string, asked: number, rows: Row[] }} Board */

/** @param {unknown} v @returns {number | null} */
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
/** @param {unknown} v @param {number} [max] */
const str = (v, max = 80) => (typeof v === 'string' ? v.slice(0, max) : '')

/** @param {any} p @returns {PoolRow | null} */
const poolOf = (p) => (p && typeof p === 'object'
  ? { pool: str(p.pool), dex: str(p.dex), other_symbol: str(p.other_symbol, 12), price_usd: num(p.price_usd), liquidity_usd: num(p.liquidity_usd), premium_pct: num(p.premium_pct), tx_h1: num(p.tx_h1), tx_h24: num(p.tx_h24) }
  : null)

/** @param {any} r @returns {Row} */
const rowOf = (r) => {
  const price = num(r.reference?.price)
  return {
    mint: str(r.mint),
    symbol: str(r.symbol, 24),
    name: str(r.name),
    multiplier: num(r.multiplier),
    reference: price == null ? null : { price, age_s: num(r.reference.age_s) ?? 0, held: r.reference.held === true },
    headline: poolOf(r.headline),
    pools: (Array.isArray(r.pools) ? r.pools : []).slice(0, 12).map(poolOf).filter(Boolean),
    all_venue_usd: num(r.all_venue_usd),
    issuer_state: typeof r.issuer_state?.period === 'string' ? { period: str(r.issuer_state.period, 16), open_now: typeof r.issuer_state.open_now === 'boolean' ? r.issuer_state.open_now : null } : null,
    flags: (Array.isArray(r.flags) ? r.flags : []).filter((/** @type {unknown} */ f) => typeof f === 'string' && Object.hasOwn(FLAGS, f)),
  }
}

/**
 * The collector's file, or null when there is none or it is not one this page understands. A collection time in the
 * future (beyond a minute of clock slack) is no collection time.
 * @param {string} file
 * @param {number} now
 * @returns {Board | null}
 */
export function readBoard (file, now) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'))
    const at = Date.parse(j?.collected_at)
    if (j?.v !== 1 || !Number.isFinite(at) || at > now + 60_000 || !Array.isArray(j.rows)) return null
    const rows = j.rows.filter((/** @type {any} */ r) => r && typeof r.symbol === 'string').map(rowOf)
    return { collected_at: new Date(at).toISOString(), session: str(j.session, 16), asked: Math.max(num(j.asked) ?? 0, rows.length), rows }
  } catch (_) { return null }
}

/** @param {unknown} s */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
/** @param {number} s seconds */
const ago = (s) => (s < 5400 ? `${Math.max(0, Math.round(s / 60))} min` : s < 172800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} days`)
/** @param {string} iso */
const utc = (iso) => iso.slice(0, 16).replace('T', ' ') + ' UTC'

/** The session when the run started; a row whose share price was older than 15 minutes says its own age. @param {string} session */
const marketLine = (session) => (session === 'regular' ? 'US market open when collected.'
  : session === 'pre' || session === 'post' ? 'US market in extended hours when collected: the share price moves on thin volume.'
    : session === 'closed' ? 'US market closed when collected: share prices are the last we received from the issuer, and a row says how old.' : 'US market session unknown.')

/** The board's data for the page's script: JSON in a script element that is never run. @param {Board} board */
const dataBlock = (board) => `<script type="application/json" id="dk-data">${JSON.stringify({ asked: board.asked, rows: board.rows, flags: FLAGS }).replace(/</g, '\\u003c')}</script>`

/** @param {Board} board @param {number} ageS */
function boardHtml (board, ageS) {
  const read = board.rows.filter((r) => !r.flags.includes('pool_not_read')).length
  const part = read < board.asked ? ` ${read} of ${board.asked} tokens were read in that run.` : ''
  return `<p class="dk-status"><span>Collected ${esc(utc(board.collected_at))}, ${ago(ageS)} ago.${part}</span><span>${esc(marketLine(board.session))}</span></p>
    <div class="dk-tabs" role="tablist">
      <button type="button" role="tab" aria-selected="true" data-tab="board">Board</button>
      <button type="button" role="tab" aria-selected="false" data-tab="method">How to read it</button>
    </div>
    <section id="dk-board-tab">
      <noscript><p class="dk-empty">The table needs JavaScript.</p></noscript>
      <section id="dk-traps" class="dk-traps" aria-labelledby="dk-traps-title" hidden>
        <h2 id="dk-traps-title">Caught on this board</h2>
        <p>The same data, read the obvious way, would mislead here. Click one to see it on a token.</p>
        <div class="dk-traps-grid"></div>
        <button type="button" class="dk-more" hidden></button>
      </section>
      <div class="dk-toolbar">
        <label><input type="checkbox" id="dk-hide-red"> Hide rows with a red flag</label>
        <label><input type="checkbox" id="dk-only-deep" checked> Only tokens with a pool over $10k</label>
        <span id="dk-meta" class="dk-meta"></span>
      </div>
      <div class="dk-wrap">
        <table id="dk-table" class="dk-table" aria-label="Tokenized stocks on Solana: pool price, share price times multiplier, premium, pool depth and flags">
          <colgroup><col class="dk-c-token"><col class="dk-c-pool"><col class="dk-c-share"><col class="dk-c-prem"><col class="dk-c-depth"><col class="dk-c-flags"></colgroup>
          <thead><tr>
            <th scope="col">Token</th>
            <th scope="col" class="n">Pool price<span class="dk-src"><a href="https://www.geckoterminal.com" rel="noopener">GeckoTerminal</a></span></th>
            <th scope="col" class="n" title="The share price, times how many shares one token holds.">Share x multiplier<span class="dk-src">issuer (Backed)</span></th>
            <th scope="col" class="n dk-prem"><button type="button" id="dk-sort" title="How far the pool price is from the share price. Click to change the order.">Premium <span id="dk-sort-mark" class="dk-src">reliable first</span></button></th>
            <th scope="col" class="n" title="Dollars in the pool the premium is read from. Deeper means steadier.">Pool depth<span class="dk-src"><a href="https://www.geckoterminal.com" rel="noopener">GeckoTerminal</a></span></th>
            <th scope="col" class="dk-flags" title="What could make this premium wrong.">Flags</th>
          </tr></thead>
          <tbody></tbody>
        </table>
      </div>
      <div id="dk-legend" class="dk-legend" aria-label="Flag legend"></div>
    </section>
    <section id="dk-method-tab" class="dk-prose" hidden>
      <h2>What the premium is</h2>
      <p><code>premium = pool price of one token / (share price x multiplier) - 1</code></p>
      <p>The pool price is that of the token in its deepest Solana pool against a dollar stable or SOL that holds $10,000 or more and traded in the last hour. With no such pool, the deepest one is used and flagged <em>idle 1h</em>. The share price is the issuer's own quote, and the multiplier, how many shares one token stands for, is checked against the mint on chain. A share price the US market has traded past gives no premium: the row shows the price, its age and <em>old share price</em>.</p>
      <h2>The order of the board</h2>
      <p><em>Reliable first</em>: rows with nothing against their price come first, then rows that only hold an earlier share price, then those with a red flag, an old share price, or a thin, idle or disagreeing pool; in each group the largest premium first. The Premium header cycles to absolute, highest first and lowest first.</p>
      <h2>Which tokens</h2>
      <p>Tokens on the issuer's own list, taken by trading volume. The numbers are collected once an hour.</p>
      <h2>What this is not</h2>
      <p>Not advice. It is not a price you can trade at, a premium can persist, and a pool can be drained.</p>
    </section>
    <aside id="dk-detail" class="dk-detail" hidden aria-label="Token detail">
      <button type="button" class="dk-close" aria-label="Close">x</button>
      <div id="dk-detail-body"></div>
    </aside>
    ${dataBlock(board)}`
}

/**
 * @param {object} p
 * @param {Board | null} p.board
 * @param {number} p.now
 * @param {boolean} [p.solanaVerify]  the site's Solana switch (STP_CHAIN_SOLANA): changes what the page says it covers
 * @param {{ css: string, docsCss: string, deskCss: string, deskJs: string, beacon?: string }} p.assets
 */
export function deskPage ({ board, now, solanaVerify = false, assets }) {
  const ageS = board ? Math.max(0, (now - Date.parse(board.collected_at)) / 1000) : null
  const fresh = board && ageS != null && ageS <= STALE_S
  const body = !board || ageS == null ? '<p class="dk-empty" role="status">No data yet. Nothing has been collected, so there is nothing to show.</p>'
    : !fresh ? `<p class="dk-empty" role="status">The last collection was ${esc(utc(board.collected_at))}, ${ago(ageS)} ago. Those numbers are too old to show.</p>`
      : boardHtml(board, ageS)
  const covers = solanaVerify
    ? 'Prices only. Proof of Stock\'s pre-trade check covers Base and Robinhood Chain; for a Solana token it says only whether the issuer lists it.'
    : 'Prices only. Proof of Stock\'s issuer check covers Base and Robinhood Chain, not Solana tokens.'
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Tokenized stocks on Solana against the real share · Proof of Stock</title>
  <meta name="description" content="What a tokenized stock costs in its Solana pools against the share it stands for, and what could make that number wrong. Not advice.">
  <meta name="theme-color" content="#050608" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f4f6f9" media="(prefers-color-scheme: light)">
  <meta http-equiv="refresh" content="300">
  <link rel="stylesheet" href="${esc(assets.css)}">
  <link rel="stylesheet" href="${esc(assets.docsCss)}">
  <link rel="stylesheet" href="${esc(assets.deskCss)}">
  ${fresh ? `<script src="${esc(assets.deskJs)}" defer></script>` : ''}
  ${assets.beacon ? `<script src="${esc(assets.beacon)}" defer></script>` : ''}
</head>
<body class="dx">
  ${siteBar({ current: null })}
  <main class="nw-main dk-main">
    <p class="dk-kicker">Desk · Solana</p>
    <h1>Tokenized stocks on Solana <span>against the real share</span></h1>
    <p class="nw-lede">What a tokenized stock costs in its Solana pools against the share it stands for, and what could make that number wrong.</p>
    <p class="dk-covers">${esc(covers)}</p>
    ${body}
    <p class="dk-source">On-chain data provided by <a href="https://www.geckoterminal.com" rel="noopener">GeckoTerminal</a>. Price data by <a href="https://www.coingecko.com" rel="noopener">CoinGecko</a>. Tokens, share prices and multipliers: <a href="https://xstocks.fi/" rel="noopener">xStocks</a>, from their issuer Backed. Mint state from Solana. Not advice.</p>
  </main>
  ${siteFoot()}
</body>
</html>`
}
