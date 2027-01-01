// apps/stocks-token-page.mjs: /token/<TICKER>, one page per share (NVDA, TSLA …) that gathers every version of it an
// issuer lists, on every chain we read: its symbol, issuer, chain, full contract, our verdict, the issuer's price with
// its age, the chain's price and the gap, and a link to its passport. Then the look-alikes we flagged for that share,
// and how to check a token before buying it. Written for a reader that runs no script: a search engine, an answer
// engine, an agent fetching the page. Pure: handed what the server already holds, it returns HTML.
//
// ⚠ ANSWER FIRST. The page opens with a short lead for a person (apps/stocks-token-lead.mjs): who lists a token, on which
//   chain, the look-alike count and its time. Lower, after the cards, one plain sentence per version ("NVDAc on Base is
//   Coinbase's token; its contract is 0x…") stays on the page, because that sentence is what an answer engine quotes. The FAQ in the JSON-LD says the same things in the
//   same words, built from the same values, and is shown on the page too: structured data must match what a reader sees.
// ⚠ NO NEW NUMBERS AND NO ADVICE. Every price, age and gap comes from the in-memory readings window the passport reads;
//   a reading older than the board's staleness is not shown as current. No word here says what to do with a gap.
// ⚠ NEVER A LOOK-ALIKE'S OWN TEXT, NEVER A DEPLOYER. A look-alike is shown by its contract address, its chain, the
//   issuer's symbol it copies and when it was first seen: its own symbol and name are its creator's words
//   (apps/untrusted-text.test.mjs), and the deployer is the collector's work, which is not published.
// ⚠ THE SAME SHARE IS MATCHED BY TICKER, THEN WIDENED BY ISIN. The ticker of a record is its symbol without the issuer's
//   own suffix (Coinbase NVDAc → NVDA, Ondo TSLAon → TSLA); any other record with the same ISIN is the same security
//   from another issuer and joins it. Nothing outside an issuer's list is ever a version.

import { siteBar, siteFoot, DATA_CREDIT } from './stocks-nav.mjs'
import { tokenLead } from './stocks-token-lead.mjs'
import { escapeHtml as esc, SITE_TITLE } from '../evm/core/stocks/page-meta.mjs'
import { marketBlock } from '../evm/core/stocks/market-block.mjs'
import { gapBadgeHtml } from './stocks-gap-badge.mjs'
import { HOLD_REASONS } from '../evm/core/stocks/listing-hold.mjs'
import { PUBLIC_WINDOW_DAYS } from './stocks-impostors-public.mjs'
import { actionWords } from '../evm/core/stocks/corporate-actions.mjs'

export const CHAIN_LABEL = Object.freeze({ base: 'Base', robinhood: 'Robinhood Chain' })
export const ISSUER_LABEL = Object.freeze({ coinbase: 'Coinbase', robinhood: 'Robinhood', ondo: 'Ondo', dinari: 'Dinari', xstocks: 'xStocks' })
/** The suffix each issuer puts after the share's ticker; an issuer not named here uses the bare ticker. */
const SUFFIX = Object.freeze({ coinbase: /c$/, ondo: /on$/i, dinari: /\.dw$/i })
/** What a ticker in a URL may be: letters, digits, a dot or a hyphen (BRK.B), at most 12. */
export const TICKER_RE = /^[A-Z0-9][A-Z0-9.-]{0,11}$/
/** The most look-alikes listed on one page; the rest are a count and a link to the full list. */
export const LOOKALIKES_SHOWN = 25
const ADDRESS = /^0x[0-9a-f]{40}$/
const ORDER = Object.freeze({ base: 0, robinhood: 1 })
const RANK = Object.freeze({ listed: 0, paused: 1, held: 2 })

/** The share's ticker a record names, upper case: its symbol without its issuer's own suffix. null when it has none. */
export function tickerOf (r) {
  if (!r || typeof r.symbol !== 'string' || !r.symbol) return null
  const s = SUFFIX[r.issuer] ? r.symbol.replace(SUFFIX[r.issuer], '') : r.symbol
  return s ? s.toUpperCase() : null
}

const ago = (s) => (s == null ? 'unknown' : s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : s < 172800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} days`)
const pct = (x) => (x > 0 ? '+' : x < 0 ? '-' : '') + Math.abs(x * 100).toFixed(2) + '%'
const usd = (x) => (x == null || !Number.isFinite(x) ? 'n/a' : x >= 1000 ? '$' + x.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '$' + x.toFixed(x >= 1 ? 2 : 4))
const utc = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'n/a')
const companyOf = (r) => (typeof r.name === 'string' ? r.name.replace(/\s+Robinhood Token$/i, '').replace(/\s+\(Ondo Tokenized\)$/i, '').replace(/^Wrapped\s+/i, '').replace(/\s+-\s+Dinari$/i, '').trim() : '')

/** Every record of the lists a chain holds, with how we answer for it: listed (trusted), held, or a co-issuer's. */
function recordsOf (chain, o) {
  const out = []
  const trusted = new Set((o.trusted || []).map((r) => r.address))
  for (const r of o.trusted || []) out.push({ r, held: null })
  for (const r of o.raw || []) if (!trusted.has(r.address) && o.held && o.held.has(r.address)) out.push({ r, held: o.held.get(r.address) })
  for (const l of o.co || []) for (const r of l.records || []) out.push({ r: { ...r, issuer: r.issuer || l.issuer }, held: null, co: true })
  // A co-issuer's record still held as new (apps/stocks-co-issuers.mjs answerableOf): named, held, never listed.
  for (const [, h] of o.coHeld || []) if (h && h.record) out.push({ r: { ...h.record, issuer: h.record.issuer || h.issuer }, held: { reason: h.reason }, co: true })
  return out.filter((x) => x.r && ADDRESS.test(String(x.r.address)))
}

/**
 * Which ticker a word from a URL names, or null: a ticker itself (any case), or an issuer's symbol of it (NVDAc, TSLAon),
 * which resolves to its ticker so the page has one address.
 * @param {object} chains  per chain: { trusted, held, raw, co, window }
 */
export function resolveTicker (chains, word) {
  const w = String(word || '').trim().toUpperCase()
  if (!w || w.length > 16) return null
  let bySymbol = null
  for (const [c, o] of Object.entries(chains || {})) {
    for (const { r } of recordsOf(c, o)) {
      const t = tickerOf(r)
      if (t === w) return t
      if (!bySymbol && String(r.symbol).toUpperCase() === w) bySymbol = t
    }
  }
  return bySymbol && TICKER_RE.test(bySymbol) ? bySymbol : null
}

/** A record's reading as the page shows it: the issuer's price with its age, the chain's price and the gap. */
function readingOf (r, window, now, staleS) {
  const e = window && window.byToken ? window.byToken.get(r.address) : null
  const l = e && e.latest
  const seen = l ? Date.parse(l.observed_at) : NaN
  const current = Boolean(l && Number.isFinite(seen) && now - seen <= staleS * 1000)
  const ref = current && l.reference ? l.reference : r.reference || null
  const upd = ref && ref.updated_at ? Date.parse(ref.updated_at) : NaN
  return {
    reference_price_usd: ref && Number.isFinite(ref.price_usd) && ref.price_usd > 0 ? ref.price_usd : null,
    reference_updated_at: Number.isFinite(upd) ? new Date(upd).toISOString() : null,
    reference_age_s: Number.isFinite(upd) ? Math.max(0, Math.round((now - upd) / 1000)) : null,
    dex_price_usd: current && Number.isFinite(l.dex_price_usd) ? l.dex_price_usd : null,
    premium: current && Number.isFinite(l.premium) ? l.premium : null,
    premium_refused: current ? (Number.isFinite(l.premium) ? null : l.premium_refused || 'unknown') : 'no_current_reading',
    observed_at: current ? l.observed_at : null,
    reading_age_s: current ? Math.max(0, Math.round((now - seen) / 1000)) : null,
  }
}

/**
 * Every version of a share on the issuers' lists, listed first, then paused, then held; by chain and symbol within.
 * @param {object} p
 * @param {string} p.ticker
 * @param {object} p.chains  per chain: { trusted, held: Map(address → { reason }), raw, co: [{ issuer, records }], window }
 * @param {number} p.now
 * @param {number} p.staleS  a reading older than this is not current (the board's OVERVIEW_STALE_S)
 */
export function versionsOf ({ ticker, chains, now, staleS }) {
  const T = String(ticker || '').toUpperCase()
  const all = Object.entries(chains || {}).flatMap(([c, o]) => recordsOf(c, o).map((x) => ({ chain: c, window: o.window, ...x })))
  const isins = new Set(all.filter((x) => tickerOf(x.r) === T && x.r.isin).map((x) => x.r.isin))
  const seen = new Set()
  const out = []
  for (const x of all) {
    if (tickerOf(x.r) !== T && !(x.r.isin && isins.has(x.r.isin))) continue
    const key = x.chain + ':' + x.r.address
    if (seen.has(key)) continue
    seen.add(key)
    // null: the issuer's list publishes no pause state (Ondo, Dinari), unknown and said so, never "not paused".
    const paused = Array.isArray(x.r.paused) ? x.r.paused.map(String).filter(Boolean) : null
    const status = x.held ? 'held' : paused && paused.length ? 'paused' : 'listed'
    out.push({
      chain: x.chain, issuer: x.r.issuer, symbol: x.r.symbol, name: companyOf(x.r) || null, isin: x.r.isin || null, address: x.r.address,
      status, held_reason: x.held ? x.held.reason || null : null, paused,
      // A co-issuer's list carries no price the recorder follows (apps/stocks-co-issuers.mjs): said, never shown as 0.
      priced: !x.co,
      ...(x.co ? readingOf({ ...x.r, reference: null }, null, now, staleS) : readingOf(x.r, x.window, now, staleS)),
    })
  }
  return out.sort((a, b) => RANK[a.status] - RANK[b.status] || (ORDER[a.chain] ?? 9) - (ORDER[b.chain] ?? 9) || String(a.issuer).localeCompare(String(b.issuer)) || String(a.symbol).localeCompare(String(b.symbol)))
}

/**
 * The look-alikes flagged for a share: published items (the server's publishedImpostors) that copy one of its versions'
 * addresses or its ticker. Only our own fields leave here: never the item's own symbol, name or deployer.
 * @param {object} p
 * @param {string} p.ticker
 * @param {object[]} p.versions
 * @param {Record<string, object[]|null>} p.impostors  per chain, the published items, or null when the list cannot be given
 */
export function lookalikesOf ({ ticker, versions, impostors }) {
  const T = String(ticker || '').toUpperCase()
  const mine = new Set(versions.map((v) => v.chain + ':' + v.address))
  const items = [], unavailable = []
  for (const [chain, list] of Object.entries(impostors || {})) {
    if (!Array.isArray(list)) { unavailable.push(chain); continue }
    for (const i of list) {
      const a = String(i && i.address || '').toLowerCase()
      if (!ADDRESS.test(a) || mine.has(chain + ':' + a)) continue
      const ra = String(i.registry_address || '').toLowerCase()
      if (!(mine.has(chain + ':' + ra) || String(i.ticker || '').toUpperCase() === T)) continue
      items.push({ chain, address: a, kind: i.kind || null, copies: typeof i.registry_symbol === 'string' ? i.registry_symbol : null, first_seen_at: i.first_seen_at || null })
    }
  }
  items.sort((a, b) => String(b.first_seen_at || '').localeCompare(String(a.first_seen_at || '')) || (ORDER[a.chain] ?? 9) - (ORDER[b.chain] ?? 9) || a.address.localeCompare(b.address))
  return { items, unavailable }
}

const KIND_WORDS = Object.freeze({ registry_symbol: 'uses the issuer\'s symbol', registry_name: 'copies the issuer\'s name', ticker: 'borrows the ticker' })

/** The share's company name, as the issuers write it: Coinbase's first, then any other issuer's. */
export function shareName (versions) {
  const v = versions.find((x) => x.issuer === 'coinbase' && x.name) || versions.find((x) => x.name)
  return v ? v.name : null
}

/** One version as a sentence of the opening answer: who issues it, on which chain, its contract. */
const chainsWords = (cs) => cs.map((c) => CHAIN_LABEL[c] || c).join(' and ')
/**
 * What was not checked, in words: a chain whose own issuer list was not read lately, and a co-issuer's list (Ondo on
 * Robinhood Chain) that was not, on a chain whose own list was. Either may hold a version this page cannot show.
 * @param {string[]} missing                        chains whose issuer list is not fresh
 * @param {{chain: string, issuer: string}[]} staleCo  co-issuer lists not fresh (apps/stocks-co-issuers.mjs freshOf().stale)
 */
export function uncheckedWords (missing = [], staleCo = []) {
  return [...missing.map((c) => CHAIN_LABEL[c] || c),
    ...staleCo.filter((x) => !missing.includes(x.chain)).map((x) => `${ISSUER_LABEL[x.issuer] || x.issuer}'s list on ${CHAIN_LABEL[x.chain] || x.chain}`)]
}
/**
 * What the page may say of every other contract named T. With every issuer list read: none is an issuer's token. With a
 * chain's list not read lately, that chain was not checked, so the page says so and rules out the others only on the
 * chains it did check: an answer engine quotes this sentence as it stands.
 */
export function othersSentence (T, missing = [], staleCo = []) {
  const words = uncheckedWords(missing, staleCo)
  if (!words.length) return `Any other contract that calls itself ${T} is not one of these issuers' tokens.`
  const partial = new Set([...missing, ...staleCo.map((x) => x.chain)])
  const checked = Object.keys(CHAIN_LABEL).filter((c) => !partial.has(c))
  return `${words.join(' and ')} ${words.length > 1 ? 'were' : 'was'} not checked: not read lately, so a ${T} token there is neither confirmed nor ruled out here.${checked.length ? ` On ${chainsWords(checked)}, any other contract that calls itself ${T} is not one of these issuers' tokens.` : ''}`
}

function answerOf (v, name) {
  const who = ISSUER_LABEL[v.issuer] || v.issuer
  const where = CHAIN_LABEL[v.chain] || v.chain
  const what = name ? `tokenized ${name} share` : 'stock token'
  // A new listing in its hold (listing-hold.mjs) is said as one: new, waiting, never "the chain does not back it".
  // By reason (outside review, 15.12): only a new listing or a burst waits out a hold; chain_unconfirmed waits for the chain.
  if (v.status === 'held' && (v.held_reason === 'newly_listed' || v.held_reason === 'listing_burst')) return `${v.symbol} on ${where} is on ${who}'s list at ${v.address}, but it was listed only recently and waits out its hold, so we give no verdict on it yet.`
  if (v.status === 'held' && HOLD_REASONS.includes(v.held_reason)) return `${v.symbol} on ${where} is on ${who}'s list at ${v.address}, but the chain has not yet shown ${who} creating it, so we give no verdict on it yet.`
  if (v.status === 'held') return `${v.symbol} on ${where} is on ${who}'s list at ${v.address}, but the chain does not back that listing yet, so we give no verdict on it.`
  return `${v.symbol} on ${where} is ${who}'s ${what}; its contract is ${v.address}${v.status === 'paused' ? `, and ${who} reports it paused (${v.paused.join(', ')})` : v.paused === null ? `; ${who}'s list publishes no pause state for it, so whether it is paused is unknown here` : ''}.`
}

const checkedWords = (ms) => (Number.isFinite(ms) ? new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' }) + ' UTC' : null)

/**
 * The page's first sentence, the one an answer engine quotes (search work, 17.12): which tokens are authorized by their
 * issuer, at which contracts, when that was checked, and how many look-alikes we flagged. The question people ask is
 * "was this token issued with the issuer's permission?" (owner, 17.12). "Authorized" is said only of a token on the
 * issuer's own published list, and the sentence says that this is what it means. A count of look-alikes is given as a
 * whole only when every chain's list was read; otherwise it says on which chains it was counted.
 */
export function leadSentence ({ ticker, versions, lookalikes, dataAt = null, missing: missingIn = null, staleCo: staleCoIn = null }) {
  // As in tokenFaq (listsRead): either list state left out is lists of unknown state, so every chain counts as not read.
  const { missing, staleCo } = listsRead(missingIn, staleCoIn)
  const T = String(ticker).toUpperCase()
  // "Authorized"" only from a list read lately (outside review, 18.12): a list not read lately confirms nothing.
  const listed = versions.filter((v) => v.status !== 'held')
  const authorized = listed.filter((v) => listReadLately(v, missing, staleCo))
  const when = checkedWords(dataAt)
  const checked = when ? `checked ${when}` : ''
  const head = authorized.length
    ? `${T}'s ${authorized.length === 1 ? 'token' : 'tokens'} authorized by ${authorized.length === 1 ? 'its issuer is' : 'their issuers are'} ${authorized.map((v) => `${v.symbol} by ${ISSUER_LABEL[v.issuer] || v.issuer} on ${CHAIN_LABEL[v.chain] || v.chain} at ${v.address}`).reduce((acc, x, i, a) => acc + (i === 0 ? '' : i === a.length - 1 ? (a.length > 2 ? ', and ' : ' and ') : ', ') + x, '')} (on the issuer's own published list${checked ? `, ${checked}` : ''})`
    : listed.length
      ? `${T} has no token confirmed as authorized by its issuer right now: the issuer list${listed.length === 1 ? ' it is' : 's they are'} on ${listed.length === 1 ? 'was' : 'were'} not read lately${checked ? ` (${checked})` : ''}`
      : `${T} has no token authorized by its issuer with a verdict right now${checked ? ` (${checked})` : ''}`
  if (!lookalikes) return head + '.'
  const { whole, read, n } = countedLookalikes(lookalikes, missing, staleCo)
  const count = n === 0 ? `no look-alike of ${T} was flagged in the last ${PUBLIC_WINDOW_DAYS} days` : `${n} look-alike${n === 1 ? '' : 's'} flagged in the last ${PUBLIC_WINDOW_DAYS} days, not authorized by the issuer, cop${n === 1 ? 'ies' : 'y'} ${T}`
  if (!whole && !read.length) return `${head}; no chain's look-alikes could be counted.`
  return `${head}; ${count}${whole ? '' : ` on ${chainsWords(read)}, the only chains whose look-alikes could be counted`}.`
}

/** The look-alikes that can be counted now, and on which chains: one rule for the lead and the full paragraph. */
function countedLookalikes (lookalikes, missing, staleCo) {
  const whole = !lookalikes.unavailable.length && !uncheckedWords(missing, staleCo).length
  const read = Object.keys(CHAIN_LABEL).filter((c) => !lookalikes.unavailable.includes(c) && !missing.includes(c) && !staleCo.some((x) => x.chain === c))
  // Counted only on the chains named as counted (outside review, 17.12): a look-alike on a chain with a list not read
  // lately may be that issuer's new contract, so it is neither counted nor called not authorized here.
  const n = lookalikes.items.filter((i) => read.includes(i.chain)).length
  return { whole, read, n }
}

/** Whether an issuer's list on a chain was read lately: neither the chain's lists nor that co-issuer's list is stale. */
const listReadLately = (v, missing = [], staleCo = []) => !missing.includes(v.chain) && !staleCo.some((x) => x.chain === v.chain && x.issuer === v.issuer)

/**
 * What the FAQ may say of the same symbol at another address (outside review, 17.12). Asked only of a list read lately.
 * "Not authorized" is said only of an address that list does not name: every other contract it names for the ticker,
 * listed or held, is named first (an issuer can list two contracts on one chain; a held one is on the list too).
 */
function otherAddressWords (v, versions) {
  const who = ISSUER_LABEL[v.issuer] || v.issuer
  const where = CHAIN_LABEL[v.chain] || v.chain
  const others = versions.filter((x) => x !== v && x.chain === v.chain && x.issuer === v.issuer && x.address !== v.address)
  if (others.length) return `${who}'s list on ${where} also names ${others.map((x) => x.status === 'held' ? `${x.address} (held for now with no verdict)` : x.address).join(' and ')}. A token with the same symbol at an address not on that list is not authorized by ${who}.`
  return `A token with the same symbol at any other address is not on ${who}'s list, so it is not authorized by ${who}.`
}

/** The gap of a version in words, or why there is none. */
function gapWords (v) {
  const who = ISSUER_LABEL[v.issuer] || v.issuer
  if (!v.priced) return `${who} publishes no price for ${v.symbol} that we read, so there is no gap to show.`
  if (v.premium == null) return `${v.symbol} has no current on-chain price against ${who}'s reference${v.reference_price_usd != null ? ` (${usd(v.reference_price_usd)}, ${ago(v.reference_age_s)} old)` : ''}: ${v.premium_refused === 'no_current_reading' ? 'no reading in the last half hour' : 'no pool deep enough to price it'}.`
  return `On ${CHAIN_LABEL[v.chain] || v.chain}, ${v.symbol} trades at ${usd(v.dex_price_usd)}, ${pct(v.premium)} against ${who}'s reference price of ${usd(v.reference_price_usd)} (the reference is ${ago(v.reference_age_s)} old; read ${ago(v.reading_age_s)} ago).`
}

/**
 * What a caller says of the lists, read fail-closed (outside audit, 18.12): only when it gives both, `missing` (issuer
 * lists not read) and `staleCo` (co-issuer lists not fresh), are they taken as given. Either one left out is a list of
 * unknown state, so every chain counts as not read and nothing is ruled out or called clean.
 * @param {unknown} missingIn @param {unknown} staleCoIn
 * @returns {{ missing: string[], staleCo: { chain: string, issuer: string }[] }}
 */
export function listsRead (missingIn, staleCoIn) {
  if (!Array.isArray(missingIn) || !Array.isArray(staleCoIn)) return { missing: Object.keys(CHAIN_LABEL), staleCo: [] }
  return { missing: missingIn, staleCo: staleCoIn }
}

/**
 * The questions the page answers, in the words the page shows: 3 to 5, from the values above. The same list becomes the
 * FAQPage in the JSON-LD (apps/stocks-seo.mjs tokenJsonLd).
 */
export function tokenFaq ({ ticker, versions, lookalikes, missing: missingIn = null, staleCo: staleCoIn = null }) {
  const { missing, staleCo } = listsRead(missingIn, staleCoIn)
  const T = String(ticker).toUpperCase()
  const name = shareName(versions)
  const listed = versions.filter((v) => v.status !== 'held')
  // "Authorized" only from a list read lately (outside review, 18.12), here as in the lead and the "Yes" below.
  const authorized = listed.filter((v) => listReadLately(v, missing, staleCo))
  const out = []
  out.push({
    q: `Which ${T} stock tokens are authorized by their issuer?`,
    a: authorized.length
      ? `${authorized.length === 1 ? 'One token is' : `${authorized.length} tokens are`} on an issuer's own published list, which is what authorized by the issuer means here: ${authorized.map((v) => `${v.symbol} by ${ISSUER_LABEL[v.issuer] || v.issuer} on ${CHAIN_LABEL[v.chain] || v.chain} (${v.address})`).join('; ')}. ${othersSentence(T, missing, staleCo)}`
      : listed.length
        ? `No ${T} token is confirmed as authorized by its issuer right now. ${othersSentence(T, missing, staleCo)}`
        : `No ${T} token is on an issuer's list with a verdict right now${versions.length ? '; the listings named are held: new, or not backed by the chain yet' : ''}.${uncheckedWords(missing, staleCo).length ? ` ${othersSentence(T, missing, staleCo)}` : ''}`,
  })
  const first = authorized[0] || listed[0]
  if (first) {
    out.push({ q: `What is the contract address of ${first.symbol} on ${CHAIN_LABEL[first.chain] || first.chain}?`, a: answerOf(first, name) })
    const who = ISSUER_LABEL[first.issuer] || first.issuer
    // "Yes" only from a list read lately (outside review, 17.12): a list not read lately confirms nothing.
    if (listReadLately(first, missing, staleCo)) out.push({ q: `Is ${first.symbol} on ${CHAIN_LABEL[first.chain] || first.chain} authorized by ${who}?`, a: `Yes, at ${first.address}: that exact contract is on ${who}'s own published list, which is what authorized by the issuer means here. ${otherAddressWords(first, versions)}` })
    const priced = listed.find((v) => v.premium != null) || first
    out.push({ q: `How far is ${priced.symbol} from its reference price?`, a: gapWords(priced) })
  }
  // "None flagged" holds only where every chain was read: a chain not checked has no look-alike list to speak for it.
  // It speaks for the lists and what we flagged, never for a contract we have not seen (outside review, 18.12).
  if (lookalikes && !lookalikes.unavailable.length && !uncheckedWords(missing, staleCo).length) {
    // A listing held with no verdict leaves the lists' answer open, flagged or not (outside review, 18.12): no ruling then.
    const n = lookalikes.items.length, held = versions.some((v) => v.status === 'held')
    out.push({ q: `Are there ${T} tokens not authorized by the issuer?`, a: n ? `In the last ${PUBLIC_WINDOW_DAYS} days we have flagged ${n} look-alike${n === 1 ? '' : 's'}: contract${n === 1 ? '' : 's'} that cop${n === 1 ? 'ies' : 'y'} the symbol or name of one of ${T}'s issuer tokens.${held ? '' : ` None of them is on an issuer's published list, so none is authorized by the issuer.`}` : `None flagged in the last ${PUBLIC_WINDOW_DAYS} days; an older look-alike can still be traded.${held ? '' : ` The issuer lists we read name no ${T} token at an address not on this page. A contract we have not seen is neither cleared nor flagged here.`}` })
  }
  return out.slice(0, 5)
}

/** The newest time behind the page's numbers: the newest current reading, or the newest list read. */
export function dataTime ({ versions, listsReadAt = [] }) {
  const t = [...versions.map((v) => Date.parse(v.observed_at)), ...listsReadAt].filter(Number.isFinite)
  return t.length ? Math.max(...t) : null
}

const STATUS = Object.freeze({
  listed: ['ok', 'Issuer-listed'],
  paused: ['warn', 'Issuer-listed, paused'],
  held: ['warn', 'Held: no verdict'],
})

/**
 * What Coinbase has announced for this token (evm/core/stocks/corporate-actions.mjs), as the card's row: each action with
 * a link to Coinbase's own entry. A list not read lately is said so, never "none".
 */
function announcedRow (b) {
  if (b.state !== 'read' || !b.announced) return 'unknown: Coinbase\'s list was not read lately'
  const read = `Coinbase's list, read ${esc(utc(Date.parse(b.read_at)))}`
  const odd = b.other_status ? `<span class="nw-sub">${esc(b.other_status)} ${b.other_status === 1 ? 'entry' : 'entries'} in a state we do not know</span>` : ''
  if (!b.announced.length) return `${odd ? 'none marked announced' : 'none announced'}${odd}<span class="nw-sub">${read}</span>`
  const items = b.announced.slice(0, 3).map((a) => { const w = actionWords(a).replace(/^an? /, ''); return `${esc(w[0].toUpperCase() + w.slice(1))} <a href="${esc(a.source)}" target="_blank" rel="noopener noreferrer nofollow">source</a>` })
  const count = b.announced_count ?? b.announced.length
  const more = count > items.length ? `<span class="nw-sub">and ${count - items.length} more</span>` : ''
  return `${items.join('<br>')}${more}${odd}<span class="nw-sub">announced, new multiplier not given. ${read}</span>`
}

function versionCard (v) {
  const [cls, label] = STATUS[v.status]
  const who = ISSUER_LABEL[v.issuer] || v.issuer
  const passport = `../?chain=${encodeURIComponent(v.chain)}&address=${v.address}`
  const rows = [
    ['Issuer', esc(who)],
    ['Chain', esc(CHAIN_LABEL[v.chain] || v.chain)],
    ['Contract', `<code class="tk-addr">${esc(v.address)}</code>`],
    ['Verdict', `<span class="nw-tag ${cls}">${esc(label)}</span>${v.status === 'held' ? `<span class="nw-sub">${esc(v.held_reason || 'not backed by the chain yet')}</span>` : ''}`],
    ['Issuer price', v.priced ? (v.reference_price_usd != null ? `${esc(usd(v.reference_price_usd))}<span class="nw-sub">${esc(ago(v.reference_age_s))} old</span>` : 'none published') : `none: ${esc(who)} publishes no price we read`],
    ['On-chain price', v.dex_price_usd != null ? `${esc(usd(v.dex_price_usd))}<span class="nw-sub">read ${esc(ago(v.reading_age_s))} ago</span>` : v.priced ? 'no current reading' : 'not followed'],
    // Spec C: a gap against a reference frozen since the close carries its session's badge.
    ['Gap', v.premium != null ? `<b class="nw-gap">${esc(pct(v.premium))}</b>${gapBadgeHtml(v.market)}<span class="nw-sub">chain over issuer price</span>` : 'n/a'],
    ...(v.corporate_actions ? [['Dividends and splits', announcedRow(v.corporate_actions)]] : []),
  ]
  return `<article class="tk-v" id="${esc(v.chain + '-' + v.symbol)}">
  <h3><b>${esc(v.symbol)}</b> <span class="nw-issuer">${esc(who)} · ${esc(CHAIN_LABEL[v.chain] || v.chain)}</span></h3>
  <dl class="tk-kv">${rows.map(([k, val]) => `<dt>${k}</dt><dd>${val}</dd>`).join('')}</dl>
  <p class="tk-more"><a href="${esc(passport)}">Full passport of ${esc(v.symbol)}</a> · <a href="../verify?chain=${esc(v.chain)}&amp;address=${esc(v.address)}" rel="nofollow">verdict as JSON</a></p>
</article>`
}

function lookalikeTable (ticker, lookalikes) {
  const { items, unavailable } = lookalikes
  const missing = unavailable.length ? `<p class="nw-count">The look-alike list for ${esc(unavailable.map((c) => CHAIN_LABEL[c] || c).join(' and '))} cannot be given right now: the issuer list it is checked against was not read lately.</p>` : ''
  // The list is the public window only (owner, 17.12): the words never claim more than it covers (outside audit, 17.12).
  if (!items.length) return `${missing}<p class="nw-empty">None flagged${unavailable.length ? ' on the other chains' : ''} in the last ${PUBLIC_WINDOW_DAYS} days. Any address can still be checked on its own.</p>`
  const shown = items.slice(0, LOOKALIKES_SHOWN)
  return `${missing}<div class="nw-wrap"><table class="nw-table tk-fakes">
  <thead><tr><th scope="col">Chain</th><th scope="col">Contract (not the issuer's)</th><th scope="col">What it copies</th><th scope="col">First seen</th></tr></thead>
  <tbody>
${shown.map((i) => `<tr><td>${esc(CHAIN_LABEL[i.chain] || i.chain)}</td><td><a href="../?chain=${esc(i.chain)}&amp;address=${esc(i.address)}"><code>${esc(i.address)}</code></a></td><td>${esc(KIND_WORDS[i.kind] || 'resembles a listed token')}${i.copies ? ` ${esc(i.copies)}` : ''}</td><td>${esc(i.first_seen_at ? String(i.first_seen_at).slice(0, 10) : 'n/a')}</td></tr>`).join('\n')}
  </tbody>
</table></div>${items.length > shown.length ? `<p class="nw-count">${items.length - shown.length} more in <a href="../impostors">the Impostor Report</a> and <a href="../api/impostors">/api/impostors</a>.</p>` : ''}`
}

// The bot's deep link for a ticker (owner, 17.12): the bot answers "/start <payload>" as if the ticker were sent
// (scripts/stocks/tg-bot.mjs, fromStartPayload). Telegram allows A-Z, a-z, 0-9, _ and - only, so a dot goes as _; a
// ticker that still does not fit gets the bare link.
export const BOT = 'https://t.me/ProofofStockBot'
export function botLink (ticker) {
  const p = String(ticker ?? '').replace(/\./g, '_')
  return /^[A-Za-z0-9_-]{1,64}$/.test(p) ? `${BOT}?start=${p}` : BOT
}

/** How to check a token before buying it: the same checks the passport makes, in steps a person can run. */
function checkBlock (ticker) {
  const T = esc(ticker)
  return `<section class="tk-check" id="check">
  <h2>How to check a token of ${T} before you buy</h2>
  <ol>
    <li>Compare the contract address, all of it, with the addresses above. The symbol and the name prove nothing: anyone can deploy a token called ${T}.</li>
    <li>Open its passport here, or ask <code>verify_stock_tokens</code> over MCP, for the issuer's verdict against the issuer's own list, read in the last minutes.</li>
    <li>Look at the gap: the chain's price against the issuer's price, with both times. While the US market is closed the issuer's price is the last one it published.</li>
    <li>Dry-run the purchase for your size with <code>simulate_buy</code>, or <code>check_before_buy</code> under your own limits: a quote and a simulated swap, nothing signed.</li>
  </ol>
</section>`
}

/**
 * The page.
 * @param {object} p
 * @param {string} p.ticker
 * @param {object[]} p.versions    versionsOf()
 * @param {object} p.lookalikes    lookalikesOf()
 * @param {object[]} p.faq         tokenFaq()
 * @param {number|null} p.dataAt   dataTime()
 * @param {string[]} [p.missing]   chains whose issuer list is not fresh: their versions cannot be shown
 * @param {object[]} [p.staleCo]   co-issuer lists not fresh, { chain, issuer }: their versions cannot be shown either
 * @param {number} p.now
 * @param {object} p.assets        { css, docsCss, beacon }
 */
export function tokenPage ({ ticker, versions, lookalikes, faq, dataAt, missing: missingIn = null, staleCo: staleCoIn = null, now, assets }) {
  const { missing, staleCo } = listsRead(missingIn, staleCoIn)
  const T = String(ticker).toUpperCase()
  // The session (Spec C): the page's banner from the clock, each version's badge from its own reference's time.
  versions = versions.map((v) => ({ ...v, market: marketBlock(now, { referenceUpdatedAt: Number.isFinite(v.reference_age_s) ? new Date(now - v.reference_age_s * 1000).toISOString() : null }) }))
  const name = shareName(versions)
  const listed = versions.filter((v) => v.status !== 'held')
  const head = name ? `${esc(name)} (${esc(T)})` : esc(T)
  const answer = `<p class="tk-answer">${esc(leadSentence({ ticker: T, versions, lookalikes, dataAt, missing, staleCo }))} ${versions.map((v) => esc(answerOf(v, name))).join(' ')} ${esc(othersSentence(T, missing, staleCo))}</p>`
  // The short lead: the same "listed" and "counted" rules as the paragraph, without the addresses.
  const named = listed.filter((v) => listReadLately(v, missing, staleCo))
  const counted = lookalikes ? countedLookalikes(lookalikes, missing, staleCo) : null
  const lead = tokenLead({
    share: name || T,
    tokens: named.map((v) => ({ issuer: ISSUER_LABEL[v.issuer] || v.issuer, chain: CHAIN_LABEL[v.chain] || v.chain, paused: v.status === 'paused' })),
    unread: !named.length && listed.length > 0,
    held: versions.length - listed.length,
    unchecked: uncheckedWords(missing, staleCo),
    lookalikes: counted && { n: counted.n, on: counted.whole ? null : counted.read.map((c) => CHAIN_LABEL[c] || c) },
    days: PUBLIC_WINDOW_DAYS,
    checked: checkedWords(dataAt),
    cards: versions.length > 0,
  })
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${esc(titleOf(T, name, listed, missing))}</title>
  <meta name="description" content="${esc(descriptionOf(T, name, listed, missing, staleCo))}">
  <meta name="theme-color" content="#050608">
  <link rel="stylesheet" href="${esc(assets.css)}">
  <link rel="stylesheet" href="${esc(assets.docsCss)}">
  ${assets.beacon ? `<script src="${esc(assets.beacon)}" defer></script>` : ''}
</head>
<body class="dx">
  ${siteBar({ current: null, root: '../' })}
  <main class="nw-main tk-main">
    <nav class="tk-crumbs" aria-label="Breadcrumb"><a href="../">${esc(SITE_TITLE)}</a> › <span aria-current="page">${esc(T)}</span></nav>
    <h1>${head}: the issuers' tokens and their contracts</h1>
    ${lead}
    ${missing.length ? `<p class="nw-market">${esc(missing.map((c) => CHAIN_LABEL[c] || c).join(' and '))}: the issuer list was not read lately, so its versions are not shown.</p>` : ''}
    <section id="versions">
      <h2>Every version on an issuer's list</h2>
      <div class="tk-grid">
${versions.map(versionCard).join('\n')}
      </div>
      ${versions.some((v) => v.dex_price_usd != null || v.premium != null) ? DATA_CREDIT : ''}
    </section>
    <section id="in-words">
      <h2>${esc(T)} in words, with full contracts</h2>
      ${answer}
    </section>
    <section id="lookalikes">
      <h2>Known look-alikes of ${esc(T)}</h2>
      <p class="nw-count">Contracts we flagged because their symbol or name copies one of ${esc(T)}'s issuer tokens. None of them is on an issuer's list. Their own names are not repeated here.</p>
      ${lookalikeTable(T, lookalikes)}
      <p class="tk-tg"><a href="${esc(botLink(T))}" target="_blank" rel="noopener noreferrer">Check ${esc(T)} in Telegram</a>: @ProofofStockBot answers with the issuer's own contract. Found a contract that calls itself ${esc(T)}? Send it there for the issuer's verdict.</p>
    </section>
    ${checkBlock(T)}
    <section class="tk-faq" id="faq">
      <h2>Questions</h2>
${faq.map((f) => `      <h3>${esc(f.q)}</h3>\n      <p>${esc(f.a)}</p>`).join('\n')}
    </section>
    <p class="nw-never">Facts with their time and source, not advice. Proof of Stock never trades, never asks for a wallet, and never says whether a stock is a good buy.</p>
    <p class="st-note">Data as of ${esc(utc(dataAt))} · page built ${esc(utc(now))} · for code: <a href="../api/find?q=${esc(encodeURIComponent(T))}">/api/find?q=${esc(T)}</a>, MCP <code>find_stock_token</code></p>
  </main>
  ${siteFoot({ root: '../' })}
</body>
</html>`
}

export function titleOf (T, name, listed, missing = []) {
  const syms = [...new Set(listed.map((v) => v.symbol))].slice(0, 4).join(', ')
  const on = missing.length ? ` on ${chainsWords(Object.keys(CHAIN_LABEL).filter((c) => !missing.includes(c)))}` : ''
  return `${T}${name ? ` (${name})` : ''} stock tokens${on}: ${syms ? `${syms}, the issuer contracts` : 'issuer contracts'} · ${SITE_TITLE}`
}
export function descriptionOf (T, name, listed, missing = [], staleCo = []) {
  const unchecked = uncheckedWords(missing, staleCo)
  const parts = listed.slice(0, 4).map((v) => `${v.symbol} by ${ISSUER_LABEL[v.issuer] || v.issuer} on ${CHAIN_LABEL[v.chain] || v.chain}`)
  return `Which ${name || T} (${T}) stock tokens are issuer-listed${parts.length ? `: ${parts.join(', ')}` : ''}. Full contract addresses, the issuer's price with its age, the on-chain gap, and known look-alikes.${unchecked.length ? ` ${unchecked.join(' and ')} not checked right now.` : ''} Not advice.`
}

/**
 * The page for a ticker no issuer lists: a 404 that points to the search, and to the nearest listed tickers.
 * @param {object} p
 * @param {string} p.word         what was asked, as typed (escaped here)
 * @param {string[]} [p.suggest]  tickers one or two typos away, from the issuers' lists only
 */
export function notFoundPage ({ word, suggest = [], assets }) {
  const w = String(word || '').slice(0, 32)
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>No issuer lists ${esc(w)} · ${esc(SITE_TITLE)}</title>
  <meta name="description" content="No issuer we read lists a stock token for this ticker. Search by company name or ISIN instead.">
  <meta name="robots" content="noindex">
  <meta name="theme-color" content="#050608">
  <link rel="stylesheet" href="${esc(assets.css)}">
  <link rel="stylesheet" href="${esc(assets.docsCss)}">
</head>
<body class="dx">
  ${siteBar({ current: null, root: '../' })}
  <main class="nw-main tk-main">
    <h1>No issuer lists a token for “${esc(w)}”</h1>
    <p class="tk-answer">Neither Coinbase on Base nor Robinhood or Ondo on Robinhood Chain lists a stock token whose ticker is ${esc(w)}. A token that calls itself ${esc(w)} is not one of these issuers' tokens.</p>
    ${suggest.length ? `<p>Did you mean ${suggest.map((t) => `<a href="${esc(encodeURIComponent(t))}">${esc(t)}</a>`).join(' or ')}?</p>` : ''}
    <p><a href="../?q=${esc(encodeURIComponent(w))}">Search for “${esc(w)}”</a> by company name, ticker or ISIN, or paste a contract address on the <a href="../">home page</a> to check it.</p>
  </main>
  ${siteFoot({ root: '../' })}
</body>
</html>`
}
