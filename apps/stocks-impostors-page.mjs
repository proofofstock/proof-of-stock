// apps/stocks-impostors-page.mjs: /impostors, the Impostor Report (owner, 08.12): the contracts that pose as an issuer's
// stock token, as one page to open, share and cite. A masthead with its date, four figures, a ranked table that fits a
// screen, the methodology in numbered notes, and one case at a time side by side with the issuer's own token
// (?token=0x…), each with its own link preview (apps/stocks-impostor-card.mjs). Made for the press and for reposts.
//
// Pure: handed what the server already publishes, it returns HTML and the words a link preview and a share carry.
//
// ⚠ ONLY THE PUBLISHED LIST. The rows come from publishedImpostors() in apps/stocks-web.mjs, the one way the list leaves
//   the process (an address the issuer lists since, or another issuer lists, is already dropped; a list not checked
//   against a fresh issuer list is an error, said as one here). No new collector, no new figure: every count is a count
//   of those rows.
// ⚠ THE LAST PUBLIC_WINDOW_DAYS DAYS ONLY, AND NO DEPLOYER OR BUYER FIELD PER LOOK-ALIKE (owner, 17.12;
//   apps/stocks-impostors-public.mjs). The table and the cases name only look-alikes first seen in the window, with no
//   same-deployer count and no "bought by". The figures stay counts of the whole list, from `tally` (no address in it),
//   and the buyers' totals stay as /api/impostors publishes them. Older cases, and the per-look-alike fields, need a
//   key: the page says so where "Show all" was, and a link to an older case gets a stub, noindex.
// ⚠ NO BUYER ADDRESS. Who bought the fakes is the chains' totals only (apps/stocks-impostor-buyers.mjs).
// ⚠ A LOOK-ALIKE'S OWN TEXT ONLY AS DATA, IN THE TABLE AND THE CASE. Its symbol and name are its creator's words
//   (evm/core/stocks/untrusted-text.mjs): shown as their labels, escaped, marked as the creator's, and never in a sentence
//   of ours: not in the title, the description, the share text, the picture or the JSON-LD (apps/impostors-page.test.mjs).
// ⚠ NOTHING ADVERTISES A FAKE. A look-alike links to its case here and to its passport, which warns; never to an
//   explorer, a pool or an exchange.

import { siteBar, siteFoot } from './stocks-nav.mjs'
import { cashtag, copiesWords, stamp } from './stocks-impostor-card.mjs'
import { usdWords, REAL_BUYERS_NOTE, boughtFew, boughtSumShown, BOUGHT_MIN_LOOKALIKES } from './stocks-impostor-buyers.mjs'
import { KEY_OPENS_PASS } from './key-opens.mjs'
import { PUBLIC_WINDOW_DAYS, KEY_CONTACT, KEY_PRICE_USDC } from './stocks-impostors-public.mjs'

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
export const CHAIN_LABEL = Object.freeze({ base: 'Base', robinhood: 'Robinhood Chain' })
export const ISSUER_LABEL = Object.freeze({ base: 'Coinbase', robinhood: 'Robinhood' })
const ADDRESS = /^0x[0-9a-f]{40}$/
/** Rows the table shows: the newest of the public window; the rest needs a key. */
export const ROWS_SHOWN = 12
/** What "new" means in the figures, as /api/impostors's window. */
export const WEEK_DAYS = 7
export const SORTS = Object.freeze(['recent', 'reach'])
/** The list older than this reads as stale on the page (deployment/... health-check alarms at the same age). */
export const LIST_STALE_S = 3 * 3600
/** Who bought the fakes, not moved on for this long, reads as stale (health-check's impostor_buyers_age_s). */
export const BUYERS_STALE_S = 6 * 3600

const short = (a) => (ADDRESS.test(String(a)) ? `${a.slice(0, 6)}…${a.slice(-4)}` : '?')
const day = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : 'unknown' }
const utc = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'

/**
 * The rows of one chain, from the published list.
 * @param {object} p
 * @param {string} p.chain
 * @param {object[]} p.items      the public window of publishedImpostors(chain).items: labels already, no deployer
 * @param {object[]} [p.records]  the chain's fresh issuer records, for the real token's symbol and name
 * @param {function} p.originalOf (chain, address) → { listed_address }: the original, only while it is listed now
 */
export function reportRows ({ chain, items, records = [], originalOf }) {
  const byAddress = new Map((records || []).map((r) => [String(r.address).toLowerCase(), r]))
  return (items || []).filter((i) => i && ADDRESS.test(String(i.address))).map((i) => {
    const listed = i.registry_address ? originalOf(chain, i.registry_address).listed_address : null
    const rec = listed ? byAddress.get(listed) : null
    return {
      chain, chain_label: CHAIN_LABEL[chain] || chain, issuer_label: ISSUER_LABEL[chain] || chain,
      address: i.address, symbol: i.symbol ?? null, name: i.name ?? null, kind: i.kind,
      imitates: i.registry_symbol ?? null, ticker: i.ticker ?? null,
      real: rec ? { address: rec.address, symbol: rec.symbol ?? null, name: rec.name ?? null } : null,
      first_seen_at: i.first_seen_at ?? null,
    }
  })
}

/** A chain's (or several chains') totals of who bought the fakes, summed; null when no chain has any. */
export function boughtSum (list) {
  const xs = (list || []).filter(Boolean)
  if (!xs.length) return null
  const add = (k) => xs.reduce((s, x) => s + (Number.isFinite(x[k]) ? x[k] : 0), 0)
  // The likely real buyers (11.12): null when no chain has the count yet; "pending" counts look-alikes still without it.
  const real = xs.filter((x) => Number.isFinite(x.likely_real_buyers))
  return { buyers: add('buyers'), buyers_distinct: xs.every((x) => x.buyers_distinct !== false), buys: add('buys'), usd_spent: Math.round(add('usd_spent') * 100) / 100, lookalikes_bought: add('lookalikes_bought'),
    likely_real_buyers: real.length ? add('likely_real_buyers') : null, likely_real_distinct: real.length === xs.length && xs.every((x) => x.likely_real_distinct === true), likely_real_usd: Math.round(add('likely_real_usd') * 100) / 100, likely_real_pending: add('likely_real_pending'),
    reading_history: add('reading_history'), as_of: xs.map((x) => x.as_of).filter((t) => Number.isFinite(Date.parse(t))).sort()[0] || null }
}

/** The stock a row imitates, as one key: its ticker, else the issuer symbol; null for "the issuer's naming" alone. */
const target = (r) => r.ticker || r.imitates || null

/** The figures: rows on the list, new in the window, stocks imitated, the most copied. */
export function reportSummary (rows, { now }) {
  const from = now - WEEK_DAYS * 86400e3
  const counts = new Map()
  for (const r of rows) { const t = target(r); if (t) counts.set(t, (counts.get(t) || 0) + 1) }
  const top = [...counts].map(([ticker, count]) => ({ ticker, count })).sort((a, b) => b.count - a.count || a.ticker.localeCompare(b.ticker))
  return {
    listed: rows.length,
    week: rows.filter((r) => Date.parse(r.first_seen_at) >= from).length,
    stocks: counts.size,
    top: top.slice(0, 5),
    counts,
  }
}

/**
 * The rows in an order. recent: first seen, newest first. reach: the most copied stocks first (how many listed
 * look-alikes imitate the same stock, over the whole list), then the newest. Nothing orders by who bought it or by
 * deployer: those need a key (owner, 17.12).
 */
export function sortRows (rows, sort, counts) {
  const seen = (r) => { const t = Date.parse(r.first_seen_at); return Number.isFinite(t) ? t : 0 }
  const recent = (a, b) => seen(b) - seen(a) || a.address.localeCompare(b.address)
  if (sort !== 'reach') return [...rows].sort(recent)
  const size = (r) => counts.get(target(r)) || 0
  return [...rows].sort((a, b) => size(b) - size(a) || String(target(a)).localeCompare(String(target(b))) || recent(a, b))
}

/** A page link: chain filter, order, one case. */
export function reportHref ({ chain = null, sort = 'recent', token = null } = {}) {
  const q = []
  if (chain) q.push(`chain=${encodeURIComponent(chain)}`)
  if (sort && sort !== 'recent') q.push(`sort=${encodeURIComponent(sort)}`)
  if (token) q.push(`token=${encodeURIComponent(token)}`)
  return 'impostors' + (q.length ? '?' + q.join('&') : '')
}

/**
 * The words a link preview carries. Never a look-alike's own text: its address and the issuer's symbol only.
 * `read` is the chains whose list was read: the count is said only for them, and with none read no count is said at
 * all, so an outage is never published as "0 contracts" (overnight audit, 09.12).
 */
export function reportMeta ({ summary, row = null, chains, read = chains }) {
  const where = chains.map((c) => CHAIN_LABEL[c] || c).join(' and ')
  const readWhere = read.map((c) => CHAIN_LABEL[c] || c).join(' and ')
  if (row) {
    const tag = cashtag(row.ticker || row.imitates)
    return {
      title: `Look-alike of ${tag} on ${row.chain_label}: not the issuer's token · Impostor Report`,
      description: `Contract ${short(row.address)} on ${row.chain_label} copies ${copiesWords(row.kind, row.imitates)}. It is not on ${row.issuer_label}'s list${row.real ? `; the issuer's token is ${short(row.real.address)}` : ''}. First seen ${day(row.first_seen_at)}.`,
      imageAlt: `Impostor Report: a look-alike of ${tag} on ${row.chain_label} beside the issuer's token`,
    }
  }
  const most = summary.top.slice(0, 3).map((t) => cashtag(t.ticker)).join(', ')
  // A search result shows about 160 characters: the most copied names stay only while the sentence fits (SEO structure, 12.12).
  const withinSnippet = (head, mid, tail) => (head + mid + tail).length <= 160 ? head + mid + tail : head + tail
  return {
    title: `Impostor Report: look-alike stock tokens on ${where} · Proof of Stock`,
    description: read.length
      ? withinSnippet(`${summary.listed.toLocaleString('en-US')} contracts pose as an issuer's stock token on ${readWhere}`, most ? `; most copied: ${most}` : '', '. Ranked and dated, each beside the issuer\'s real contract.')
      : `Contracts that pose as an issuer's stock token on ${where}, ranked and dated beside the real one. The list cannot be checked right now.`,
    imageAlt: `Impostor Report: look-alike stock tokens on ${where}, ranked and dated`,
  }
}

/** The text a post on X starts with: cashtags of the stocks copied, never a look-alike's own text. */
export function shareText ({ summary, row = null, chains, read = chains }) {
  if (row) return `A look-alike of ${cashtag(row.ticker || row.imitates)} on ${row.chain_label}: not the issuer's token. The look-alike and the real contract, side by side:`
  if (!read.length) return `Impostor Report: contracts that pose as issuer stock tokens on ${chains.map((c) => CHAIN_LABEL[c] || c).join(' and ')}, each beside the real contract. Check the contract, not the name.`
  const where = read.map((c) => CHAIN_LABEL[c] || c).join(' and ')
  const most = summary.top.slice(0, 3).map((t) => cashtag(t.ticker)).join(' ')
  return `Impostor Report: ${summary.listed.toLocaleString('en-US')} contracts pose as issuer stock tokens on ${where}.${most ? ` Most copied: ${most}.` : ''} Check the contract, not the name.`
}

// The report's own row also offers the bot (owner, 17.12): a reader with an address in hand checks it there in one
// message. A case's row does not: it is for passing that case on.
export const BOT_URL = 'https://t.me/ProofofStockBot'

function shareBar ({ url, text, label, bot = false }) {
  const x = `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`
  const tg = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`
  return `<div class="ir-share" role="group" aria-label="${esc(label)}">
      <a class="ir-btn ir-x" href="${esc(x)}" target="_blank" rel="noopener noreferrer"><span class="i i-x" aria-hidden="true"></span>Post on X</a>
      <a class="ir-btn" href="${esc(tg)}" target="_blank" rel="noopener noreferrer"><span class="i i-tg" aria-hidden="true"></span>Telegram</a>
      <button type="button" class="ir-btn" data-copy-link="${esc(url)}"><span class="i i-copy" aria-hidden="true"></span><span>Copy link</span></button>
      <button type="button" class="ir-btn ir-native" data-share-url="${esc(url)}" data-share-text="${esc(text)}" hidden>Share…</button>${bot ? `
      <a class="ir-btn ir-bot" href="${BOT_URL}" target="_blank" rel="noopener noreferrer"><span class="i i-bot" aria-hidden="true"></span>Check a contract in Telegram</a>` : ''}
    </div>`
}

/** A look-alike's own text, shown as data: escaped, marked, never translated or read as ours. */
const theirs = (s) => (s ? `<span class="ir-theirs" translate="no" title="Written by the token's creator">${esc(s)}</span>` : '<span class="ir-none">none</span>')

/** A footnote marker: a link to the numbered note of the methodology that defines the thing. */
const note = (n) => `<a class="ir-fn" href="#m-${n}" aria-label="Note ${n}">${n}</a>`

/** A ticker /token/<T> can serve (apps/stocks-token-page.mjs TICKER_RE). */
const TICKER = /^[A-Z0-9][A-Z0-9.-]{0,11}$/

function caseFile ({ row, url, text }) {
  const tag = cashtag(row.ticker || row.imitates)
  const real = row.real
  return `<section class="ir-case" id="case" aria-labelledby="case-title">
    <div class="ir-case-head">
      <div><p class="ir-kicker bad">Case file · look-alike on ${esc(row.chain_label)}</p>
      <h2 id="case-title" class="ir-case-tag">${esc(tag)}</h2></div>
      <p class="ir-stampbox" aria-label="Verdict">Not the issuer's token</p>
    </div>
    <div class="ir-vs">
      <article class="ir-side fake" aria-label="The look-alike">
        <h3><span class="i i-cross" aria-hidden="true"></span>Look-alike</h3>
        <dl>
          <div><dt>Symbol</dt><dd>${theirs(row.symbol)}</dd></div>
          <div><dt>Name</dt><dd>${theirs(row.name)}</dd></div>
          <div><dt>Contract</dt><dd><code class="ir-addr">${esc(row.address)}</code><button type="button" class="ir-copy" data-copy="${esc(row.address)}" aria-label="Copy the look-alike's address">Copy</button></dd></div>
          <div><dt>Copies</dt><dd>${esc(copiesWords(row.kind, row.imitates))}</dd></div>
          <div><dt>Chain</dt><dd>${esc(row.chain_label)}</dd></div>
          <div><dt>First seen</dt><dd><time datetime="${esc(row.first_seen_at || '')}">${esc(day(row.first_seen_at))}</time></dd></div>
        </dl>
        <a class="ir-open" href="./?chain=${esc(row.chain)}&amp;address=${esc(row.address)}">Its passport: what it is not <span class="i i-arrow" aria-hidden="true"></span></a>
      </article>
      <article class="ir-side real" aria-label="The issuer's token">
        <h3><span class="i i-check" aria-hidden="true"></span>Issuer's token</h3>
        ${real ? `<dl>
          <div><dt>Symbol</dt><dd>${esc(real.symbol || '?')}</dd></div>
          <div><dt>Name</dt><dd>${esc(real.name || '?')}</dd></div>
          <div><dt>Contract</dt><dd><code class="ir-addr">${esc(real.address)}</code><button type="button" class="ir-copy" data-copy="${esc(real.address)}" aria-label="Copy the issuer's address">Copy</button></dd></div>
          <div><dt>Listed by</dt><dd>${esc(row.issuer_label)}, on its own list now</dd></div>
          <div><dt>Chain</dt><dd>${esc(row.chain_label)}</dd></div>
        </dl>
        <a class="ir-open" href="./?${esc(row.chain)}=${esc(encodeURIComponent(real.symbol || ''))}">Its passport: price and proof <span class="i i-arrow" aria-hidden="true"></span></a>${TICKER.test(String(row.ticker || '')) ? `
        <a class="ir-open" href="./token/${esc(encodeURIComponent(row.ticker))}">Every issuer version of ${esc(row.ticker)}, on one page <span class="i i-arrow" aria-hidden="true"></span></a>` : ''}`
        : `<p class="ir-empty">${row.imitates ? `${esc(row.imitates)} is not on ${esc(row.issuer_label)}'s list right now, so no issuer contract is named here.` : `It copies ${esc(row.issuer_label)}'s naming without naming one listed token.`}</p>`}
      </article>
    </div>
    <p class="ir-foot-note">The look-alike's symbol and name are what its creator wrote into the contract, shown as data. ${shareBar({ url, text, label: 'Share this case' })}</p>
  </section>`
}

function tableRow (r, n) {
  const tag = cashtag(r.ticker || r.imitates)
  const href = reportHref({ chain: r.chain, token: r.address })
  return `<tr id="t-${esc(r.address)}" data-chain="${esc(r.chain)}">
      <td class="ir-n">${n}</td>
      <td class="ir-imit"><a href="${esc(href)}#case"><b>${esc(r.imitates ? tag : 'naming')}</b>${r.imitates ? `<span class="ir-sub">${esc(r.imitates)}</span>` : `<span class="ir-sub">${esc(r.issuer_label)}'s naming</span>`}</a></td>
      <td class="ir-fake">${theirs(r.symbol)}<code title="${esc(r.address)}">${esc(short(r.address))}</code></td>
      <td class="ir-chain"><span class="ir-dot ${esc(r.chain)}" aria-hidden="true"></span>${esc(r.chain_label)}</td>
      <td class="ir-kind">${esc(copiesWords(r.kind, r.imitates).replace(/^the /, ''))}</td>
      <td class="ir-seen"><time datetime="${esc(r.first_seen_at || '')}">${esc(day(r.first_seen_at))}</time></td>
      <td class="ir-go"><a href="${esc(href)}#case" aria-label="Case file: look-alike of ${esc(tag)} on ${esc(r.chain_label)}">Case <span class="i i-chev" aria-hidden="true"></span></a></td>
    </tr>`
}

/** "3 h", "45 min": an age in words. */
const ageWords = (s) => (s >= 5400 ? `${Math.round(s / 3600)} h` : `${Math.max(1, Math.round(s / 60))} min`)

/** Keep #key usable for existing links to the card. */
const KEY_BOX_HEAD = `<section class="ir-key" id="key30" aria-labelledby="key-title">
      <span id="key"></span>
      <h2 id="key-title">30-day key: older look-alikes</h2>`

/** The words beside the key once it is bought: the same line the API answer carries (apps/stocks-key-sale.mjs). */
export const BUY_USE_LINE = 'The key works only with a signature from the wallet that paid; one active session at a time. POST it in X-POS-Key to /api/key30/session, sign the message it returns (personal_sign) with that wallet, and send the session token as the X-POS-Key header; a session lasts an hour. Valid 30 days; no renewal.'

/**
 * The key box with the Buy button (owner, 18.12: "x402 + Buy button"): the price and the payee before any wallet opens,
 * the person's own wallet signs one x402 payment, and the key is shown here once (apps/stocks-web/buy-key.js). No email
 * or account. hello@ stays as the help line.
 * @param {{ usd: number, payTo: string, testnet: boolean, chainId: number, usdc?: string, path: string }} sale
 * @param {string} pageUrl
 */
function keyBuyBox (sale, pageUrl) {
  const net = sale.testnet ? 'Base Sepolia' : 'Base'
  const atomic = String(Math.round(sale.usd * 1e6))
  // Folded until asked for (owner, 20.12: "on request, not for everyone"). The link #key30 (the QR's) and a payment
  // already signed in this tab open it (buy-key.js); without JavaScript the summary still opens it.
  return `<details class="ir-key-offer" id="key30" data-key-offer>
    <summary class="ir-key-offer-open">Older look-alikes: get a 30-day key, ${esc(String(sale.usd))} USDC</summary>
    ${KEY_BOX_HEAD.replace(' id="key30"', '')}
      <p>Names and cases older than ${PUBLIC_WINDOW_DAYS} days, for 30 days</p>
      <p class="ir-key-opens">${esc(KEY_OPENS_PASS)}</p>
      ${sale.testnet ? '<p class="ir-testnet">Test network: Base Sepolia, test USDC only. Nothing here costs real money.</p>' : ''}
      <div class="ir-order-checkout">
        <div class="ir-order">
          <dl class="ir-order-summary">
            <div><dt>Price</dt><dd>${esc(String(sale.usd))} USDC</dd></div>
            <div><dt>Network</dt><dd>${net}</dd></div>
            <div><dt>Renewal</dt><dd>None</dd></div>
            <div><dt>Account</dt><dd>None</dd></div>
          </dl>
          <ol class="ir-order-steps">
            <li>Connect a plain wallet <span>(MetaMask, Rabby, Coinbase Wallet). The key works only with signatures from the wallet that paid: a smart (contract) wallet can't use it.</span></li>
            <li>Sign the ${esc(String(sale.usd))} USDC payment</li>
            <li>Copy your key <span>(shown once)</span></li>
          </ol>
        </div>
        <div class="ir-buy" data-buy-key="${esc(sale.path.replace(/^\//, ''))}" data-pay-to="${esc(sale.payTo)}" data-atomic="${esc(atomic)}" data-chain="${esc(String(sale.chainId))}" data-asset="${esc(String(sale.usdc || '').toLowerCase())}">
          <button type="button" class="ir-buy-go" data-buy>Buy for ${esc(String(sale.usd))} USDC</button>
          <p class="ir-buy-payee">Pays to <code>${esc(sale.payTo)}</code> on ${net}</p>
          <p class="ir-buy-status" data-buy-status role="status" aria-live="polite" hidden></p>
          <div class="ir-buy-out" data-buy-out hidden>
            <code class="ir-buy-key" data-key></code>
            <button type="button" class="ir-buy-copy" data-copy-key>Copy key</button>
            <p>${esc(BUY_USE_LINE)} It is shown once: keep it now.</p>
            <button type="button" class="ir-buy-session" data-start-session>Start a 1-hour session with this wallet</button>
            <div class="ir-buy-session-out" data-session-out hidden>
              <code class="ir-buy-key" data-session></code>
              <button type="button" class="ir-buy-copy" data-copy-session>Copy session</button>
              <p>Send it as the X-POS-Key header for the next hour. A new session, from here or anywhere, ends this one.</p>
            </div>
          </div>
          <noscript><p>The Buy button needs JavaScript and a wallet in this browser. Agents buy the same key over x402.</p></noscript>
        </div>
        <figure class="ir-order-phone" data-key-qr="${esc(pageUrl)}" hidden>
          <figcaption>Pay on your phone</figcaption>
          <canvas role="img" aria-label="QR code: open this page on your phone"></canvas>
        </figure>
      </div>
      <details class="ir-order-details">
        <summary>Details</summary>
        <p>Agents buy the same key over x402 at <code>${esc(sale.path)}</code>.</p>
        <p>Help: <a href="mailto:${esc(KEY_CONTACT)}?subject=${encodeURIComponent('Impostor Report 30-day key')}">${esc(KEY_CONTACT)}</a>.</p>
        <p>Any contract is checked free on the <a href="./">home page</a>, up to 50 at once with <code>/api/verify?addresses=</code>.</p>
      </details>
    </section>
    </details>`
}

/** Where "Show all" was: what a 30-day key opens, and whom to write to (owner, 17.12). */
function keyBox () {
  return `${KEY_BOX_HEAD}
      <p>The names and cases older than ${PUBLIC_WINDOW_DAYS} days, for 30 days: ${KEY_PRICE_USDC} USDC, one x402 payment with no renewal, not on sale yet. Write to <a href="mailto:${esc(KEY_CONTACT)}?subject=${encodeURIComponent('Impostor Report 30-day key')}">${esc(KEY_CONTACT)}</a>.</p>
      <p>Any contract is checked free on the <a href="./">home page</a>, and up to 50 at once with <code>/api/verify?addresses=</code>.</p>
    </section>`
}

/**
 * @param {object} p
 * @param {object} p.chains     per chain: { rows, tally, bought } or { error } (the order of keys is the order of the
 *                              tabs). rows: the public window only (reportRows). tally: tallyOf() of the WHOLE list, the
 *                              figures' source, with no address in it. bought: the chain's buyers' totals.
 * @param {string} [p.chain]    the chain filter, or null for every chain
 * @param {string} [p.sort]     'recent' | 'reach'
 * @param {object} [p.row]      the case to open, when the link names a look-alike in the window
 * @param {boolean} [p.olderToken] `row` is a look-alike first seen before the window: its verdict, and a line saying why it is not in the table
 * @param {boolean} [p.unknownToken] the link named an address that is not on the list
 * @param {boolean} [p.tokenUnread] the link named an address that is not a case, and a chain it could be on was not read
 * @param {string} p.origin     the site, for the share links
 * @param {number} p.now
 * @param {number} [p.generatedAt] the oldest list's time
 * @param {object} p.assets     { css, docsCss, irCss, irJs, qrJs, buyJs, beacon, ripples }
 * @param {object} [p.keySale]  the 30-day key on sale ({ usd, payTo, testnet, chainId, usdc, path }), or null: the Buy button only then
 */
export function impostorsPage ({ chains, chain = null, sort = 'recent', row = null, olderToken = false, unknownToken = false, tokenUnread = false, origin, now, generatedAt = null, assets, keySale = null }) {
  const names = Object.keys(chains)
  const shown = chain && chains[chain] ? [chain] : names
  const errors = shown.filter((c) => chains[c].error)
  // The chains whose list was read. With none, every figure is unknown, never 0: an outage is not "no look-alike"
  // (overnight audit, 09.12).
  const listed = shown.filter((c) => !chains[c].error)
  const blind = !listed.length
  const rows = shown.flatMap((c) => chains[c].rows || [])
  // The figures count the whole list (its tally, no address), the table names the window only (owner, 17.12).
  const summary = reportSummary(shown.flatMap((c) => chains[c].tally || chains[c].rows || []), { now })
  const ordered = sortRows(rows, SORTS.includes(sort) ? sort : 'recent', summary.counts)
  const limit = ROWS_SHOWN
  const url = `${origin}/${reportHref({ chain })}`
  const caseUrl = row ? `${origin}/${reportHref({ chain: row.chain, token: row.address })}` : null
  const tabs = [[null, 'All chains'], ...names.map((c) => [c, CHAIN_LABEL[c] || c])]
  const top = summary.top[0]
  const figures = blind
    ? [['unknown', 'Look-alikes on the list', ''], ['unknown', `Flagged in the last ${WEEK_DAYS} days`, ''], ['unknown', 'Stocks imitated', ''], ['unknown', 'Most copied', '']]
    : [
    [summary.listed.toLocaleString('en-US'), 'Look-alikes on the list', ''],
    [summary.week.toLocaleString('en-US'), `Flagged in the last ${WEEK_DAYS} days`, summary.week ? 'bad' : ''],
    [summary.stocks.toLocaleString('en-US'), 'Stocks imitated', ''],
    [top ? cashtag(top.ticker) : 'none', top ? `Most copied: ${top.count} look-alike${top.count === 1 ? '' : 's'}` : 'Most copied', ''],
  ]
  // A list time is used only when it is a number of this era and not ahead of the page's clock by more than an hour
  // (audit of #611): a string, a 2030 time from a jumped clock or 0 is unknown, never a fresh-looking date.
  const listTimeOk = typeof generatedAt === 'number' && Number.isFinite(generatedAt) && generatedAt >= Date.UTC(2026, 0, 1) && generatedAt <= now + 3600e3
  const asOf = listTimeOk ? generatedAt : now
  // Freshness, said on the page (owner, 17.12: the data must always be new and current): the list's own time, and a
  // notice when it or the buyers' counts have not moved on for as long as health-check alarms at.
  const listAge = listTimeOk ? Math.max(0, Math.round((now - generatedAt) / 1000)) : null
  // Only the chains whose purchases were read are named: a chain with no file yet adds nothing to the sum (audit, 08.12).
  const read = shown.filter((c) => chains[c].bought)
  // Hide below 3 (owner, 18.12): a chain with 1 or 2 bought look-alikes gives no figure, and neither does a sum from
  // which the chains shown could be taken away to leave one (apps/stocks-impostor-buyers.mjs boughtSumShown).
  const few = read.filter((c) => boughtFew(chains[c].bought))
  const lost = boughtSumShown(read.map((c) => chains[c].bought)) ? boughtSum(read.map((c) => chains[c].bought)) : null
  const buyersAt = lost && lost.as_of ? Date.parse(lost.as_of) : NaN
  const buyersAge = Number.isFinite(buyersAt) ? Math.max(0, Math.round((now - buyersAt) / 1000)) : null
  const stale = [
    ...(listAge != null && listAge > LIST_STALE_S ? [`The look-alike list was last rebuilt ${ageWords(listAge)} ago. It is rebuilt every hour, so its collection is behind and the figures are as of then.`] : []),
    ...(lost && buyersAge != null && buyersAge > BUYERS_STALE_S ? [`Who bought the look-alikes was last read ${ageWords(buyersAge)} ago. It is read every hour, so those counts are behind.`] : []),
    // An unreadable time fails closed (audit of #588): never today's date over figures of unknown age.
    ...(!listTimeOk && shown.some((c) => !chains[c].error) ? ['The time of the look-alike list cannot be read, so how current it is is not known; the date above is the time of this page, not of the list.'] : []),
    ...(lost && !Number.isFinite(buyersAt) ? ['The time of the last purchase read cannot be read, so how current the buyers\' counts are is not known.'] : []),
  ]
  const where = read.map((c) => CHAIN_LABEL[c] || c).join(' and ')
  // Two counts (11.12): the wallets that bought, and of them the likely real buyers, the dollars for the second only.
  const realWords = (l) => {
    if (l.likely_real_buyers == null) return 'likely real buyers not counted yet'
    const n = l.likely_real_buyers
    const more = l.likely_real_pending > 0 ? ` (${l.likely_real_pending.toLocaleString('en-US')} look-alike${l.likely_real_pending === 1 ? '' : 's'} still being counted)` : ''
    return `of them, ${l.likely_real_distinct ? '' : 'up to '}${n.toLocaleString('en-US')} likely real buyer${n === 1 ? '' : 's'} paid ${usdWords(l.likely_real_usd)}${more}`
  }
  // The counts are a floor while the chain's history of purchases is still being read (audit, 17.12): said.
  const floor = lost && lost.reading_history > 0
    ? ` <span class="ir-sub ir-floor">A lower bound: the purchase history of ${esc(lost.reading_history.toLocaleString('en-US'))} look-alike${lost.reading_history === 1 ? ' is' : 's is'} still being read back from the chain.</span>`
    : ''
  const fewWhere = few.map((c) => CHAIN_LABEL[c] || c).join(' and ')
  const fewLine = few.length && !lost
    ? `<p class="ir-lost ir-few">Fewer than ${BOUGHT_MIN_LOOKALIKES} look-alikes were bought on ${esc(fewWhere)}, so who bought them is not shown as a total here: a sum over one or two would be their own figures.${few.length < read.length ? ' Each other chain\'s totals are on its own tab.' : ''}</p>`
    : ''
  const fewSub = few.length && lost ? ` <span class="ir-sub ir-few">Fewer than ${BOUGHT_MIN_LOOKALIKES} were bought on each of ${esc(fewWhere)}, so their own totals are not shown; they are in this sum.</span>` : ''
  const lostLine = !lost ? fewLine : lost.buyers > 0
    ? `<p class="ir-lost"><b>${lost.buyers_distinct ? '' : 'up to '}${esc(lost.buyers.toLocaleString('en-US'))} wallet${lost.buyers === 1 ? '' : 's'} bought look-alikes on ${esc(where)}; ${esc(realWords(lost))}</b>: ${esc(lost.buys.toLocaleString('en-US'))} purchase${lost.buys === 1 ? '' : 's'} of ${esc(lost.lookalikes_bought.toLocaleString('en-US'))} look-alike${lost.lookalikes_bought === 1 ? '' : 's'}, read from the chain${Number.isFinite(buyersAt) ? `, as of ${esc(utc(buyersAt))}` : ''}. <span class="ir-sub">${esc(REAL_BUYERS_NOTE)}</span>${fewSub}${floor}</p>`
    : ''
  const table = ordered.length
    ? `<div class="ir-wrap"><table class="ir-table">
    <caption class="sr">Look-alike stock tokens first seen in the last ${PUBLIC_WINDOW_DAYS} days${chain ? ` on ${esc(CHAIN_LABEL[chain] || chain)}` : ''}, ${sort === 'reach' ? 'by reach' : 'newest first'}</caption>
    <colgroup><col class="c-n"><col class="c-imit"><col class="c-fake"><col class="c-chain"><col class="c-kind"><col class="c-seen"><col class="c-go"></colgroup>
    <thead><tr><th scope="col" class="ir-n">#</th><th scope="col">Imitates${note(2)}</th><th scope="col">Look-alike${note(2)}</th><th scope="col">Chain</th><th scope="col">Copies${note(2)}</th><th scope="col">First seen${note(3)}</th><th scope="col"><span class="sr">Case</span></th></tr></thead>
    <tbody>
    ${ordered.slice(0, limit).map((r, i) => tableRow(r, i + 1)).join('\n    ')}
    </tbody>
  </table></div>`
    : `<p class="ir-empty">${errors.length === shown.length ? 'The list cannot be shown right now: it is checked against a fresh issuer list first, and none is fresh.' : `No look-alike was first seen in the last ${PUBLIC_WINDOW_DAYS} days.`}</p>`
  const more = '<a href="#key">Show all: a 30-day key</a>'
  const meta = reportMeta({ summary, row, chains: names, read: listed })
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${esc(meta.title)}</title>
  <meta name="description" content="${esc(meta.description)}">
  <meta name="theme-color" content="#08090c" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f7f8fa" media="(prefers-color-scheme: light)">
  <link rel="alternate" type="application/json" href="api/impostors" title="The look-alike list (JSON)">
  <link rel="stylesheet" href="${esc(assets.css)}">
  <link rel="stylesheet" href="${esc(assets.docsCss)}">
  <link rel="stylesheet" href="${esc(assets.irCss)}">
  <link rel="alternate" type="application/atom+xml" title="Impostor Report: the weekly digest" href="impostors/digest.xml">
  ${assets.irJs ? `<script src="${esc(assets.irJs)}" defer></script>` : ''}
  ${keySale && assets.qrJs ? `<script src="${esc(assets.qrJs)}" defer></script>` : ''}
  ${keySale && assets.buyJs ? `<script src="${esc(assets.buyJs)}" defer></script>` : ''}
  ${assets.beacon ? `<script src="${esc(assets.beacon)}" defer></script>` : ''}
  ${assets.ripples ? `<script src="${esc(assets.ripples)}" defer></script>` : ''}
</head>
<body class="dx ir-page">
  <!-- The home page's background (style.css .bg; owner, 17.12: "bring back the background"), with its rings along the
       cursor (ripples.js). Decoration only. -->
  <div class="bg" aria-hidden="true"><div class="bg-grid"></div><div class="bg-glow a"></div><div class="bg-glow b"></div><div class="bg-scan"></div></div>
  ${siteBar({ current: 'impostors' })}
  <main class="ir">
    <header class="ir-mast">
      <p class="ir-kicker"><span>Proof of Stock Research</span><span aria-hidden="true">/</span><span class="bad">Impostor Report</span></p>
      <div class="ir-mast-row">
        <div>
          <h1>Impostor Report</h1>
          <p class="ir-dek">Contracts that pose as an issuer's stock token on ${esc(names.map((c) => CHAIN_LABEL[c] || c).join(' and '))}. None is on the issuer's own list; each copies a listed token's symbol, its name or the issuer's naming. Ranked, dated, and set beside the real contract. Each week's figures: <a href="impostors/digest">the weekly digest</a>.</p>
          <p class="ir-meta"><span><b>Data as of</b><i>${esc(stamp(asOf))}, ${esc(utc(asOf).slice(11))}</i></span><span><b>Method</b><i>each contract against the issuer's own list, rebuilt every hour${note(1)}</i></span><span><b>Sources</b><i>${esc(names.map((c) => ISSUER_LABEL[c] || c).join(' and '))} issuer lists; reads from the chain</i></span></p>
        </div>
        <p class="ir-date"><span>As of</span><time datetime="${esc(new Date(asOf).toISOString())}">${esc(stamp(asOf))}</time><span>${esc(utc(asOf).slice(11))}</span>${listAge != null ? `<span class="ir-age">list rebuilt ${esc(ageWords(listAge))} ago</span>` : ''}</p>
      </div>
      ${stale.map((x) => `<p class="ir-notice ir-stale" role="status">${esc(x)}</p>`).join('\n      ')}
      ${lostLine}
      ${shareBar({ url, text: shareText({ summary, chains: names, read: listed }), label: 'Share the report', bot: true })}
    </header>
    ${row ? caseFile({ row, url: caseUrl, text: shareText({ summary, row, chains: names }) }) : ''}
    ${olderToken ? `<p class="ir-notice ir-older">First seen more than ${PUBLIC_WINDOW_DAYS} days ago, so it is not in the table, which names the last ${PUBLIC_WINDOW_DAYS} days. The verdict above stands at any age; its dated case events need <a href="#key">a 30-day key</a>, and who bought it is in no list.</p>` : ''}
    ${unknownToken ? '<p class="ir-notice">That address is not on the look-alike list right now. Not being on it proves nothing: check the contract itself on the home page.</p>' : ''}
    ${tokenUnread ? '<p class="ir-notice">That address cannot be checked against the look-alike list right now: the list of the chain it could be on is not shown. Check the contract itself on the home page.</p>' : ''}
    <section class="ir-figs" aria-label="Figures">
      ${figures.map(([v, l, c]) => `<div class="ir-fig"><b class="${c}">${esc(v)}</b><span>${esc(l)}</span></div>`).join('\n      ')}
    </section>
    <div class="ir-controls" id="table">
      <nav class="ir-tabs" aria-label="Chain">${tabs.map(([c, l]) => `<a href="${esc(reportHref({ chain: c, sort }))}#table"${(c || null) === (chain && chains[chain] ? chain : null) ? ' aria-current="page"' : ''}>${esc(l)}</a>`).join('')}</nav>
      <nav class="ir-sort" aria-label="Order"><span>Sort</span>${[['recent', 'Newest'], ['reach', 'Reach']].map(([s, l]) => `<a href="${esc(reportHref({ chain, sort: s }))}#table"${s === (SORTS.includes(sort) ? sort : 'recent') ? ' aria-current="true"' : ''}>${l}</a>`).join('')}</nav>
    </div>
    ${errors.length && errors.length < shown.length ? `<p class="ir-notice">${esc(errors.map((c) => CHAIN_LABEL[c] || c).join(' and '))}: not shown right now. The list is checked against a fresh issuer list first.</p>` : ''}
    ${table}
    <p class="ir-more">${ordered.length ? `${esc(Math.min(limit, ordered.length).toLocaleString('en-US'))} of the ${esc(ordered.length.toLocaleString('en-US'))} first seen in the last ${PUBLIC_WINDOW_DAYS} days shown${sort === 'reach' ? ', most copied stocks first' : ', newest first'}. ` : ''}${more}</p>
    ${keySale ? keyBuyBox(keySale, `${origin}/impostors#key30`) : keyBox()}
    <section class="ir-method" aria-labelledby="method-title">
      <h2 id="method-title">Methodology</h2>
      <ol>
        <li id="m-1">Each token contract is checked against the issuer's own list (Coinbase on Base, Robinhood on Robinhood Chain), rebuilt every hour.</li>
        <li id="m-2">Listed when it is off that list and copies a listed symbol, the issuer's naming or a company's name: a claim with evidence, not a verdict on intent.</li>
        <li id="m-3"><b>First seen</b>: when our collector saw it; the table names the last ${PUBLIC_WINDOW_DAYS} days, the figures count all. <b>Reach</b>: the most copied stocks first.</li>
        <li id="m-4"><b>Who bought them</b>: wallets that bought from a DEX pool, and the likely real ones; fewer than 3 bought on a chain, no totals. No wallet address is published, and no count per look-alike.</li>
      </ol>
      <p>The full rules: <a href="docs/explanation/methodology.md#how-impostors-are-detected">how impostors are detected</a>.</p>
    </section>
    <section class="ir-data" aria-label="Data and citation">
      <p><b>Data</b> <a href="api/impostors">/api/impostors</a> (JSON) · <a href="denylist.json">/denylist.json</a>: the last ${PUBLIC_WINDOW_DAYS} days, free to reuse with a link.</p>
      <p><b>Case archive</b> <a href="history">History</a>, dated, append-only.</p>
      <p><b>Cite as</b> Proof of Stock, <i>Impostor Report</i>, ${esc(stamp(asOf).toLowerCase().replace(/^(\d+) (\w)/, (m, d, c) => `${Number(d)} ${c.toUpperCase()}`))}, ${esc(url.replace(/^https?:\/\//, ''))}</p>
    </section>
    <p class="st-note">Built ${esc(utc(now))} · rebuilt every few minutes · facts with their time and source, not advice. Proof of Stock never trades${keySale ? ', and asks a wallet only to sign: the 30-day key\'s payment when you press Buy, then messages that move no funds (personal_sign) to start or renew a session of that key or to replace a key that did not reach you' : ' and never asks for a wallet'}.</p>
  </main>
  ${siteFoot()}
</body>
</html>`
}
