// evm/core/stocks/cross-chain.mjs: the views that look at every issuer chain at once: search across them, the same
// share on another chain, and the "right now" board of where DEX prices sit against the issuers' references.
//
// Pure. Each function is handed, per chain, the issuer registry (evm/core/stocks/registries.mjs) and the in-memory
// readings window (evm/core/stocks/readings-window.mjs); nothing here fetches or reads files.
//
// ⚠ THE SAME SHARE IS MATCHED BY ISIN, NEVER BY SYMBOL. Coinbase writes NVDAc, Robinhood NVDA; a symbol match would
// also pair unrelated tickers that happen to share letters. Two tokens with one ISIN are claims on the same security,
// issued by different issuers under different terms, the comparison shows prices side by side, it does not say they
// are interchangeable.

import { premiumAt, PUBLIC_WINDOW_H, referenceHeld } from './passport.mjs'
import { usEquitySession } from './market-session.mjs'
import { readingsOf } from './readings-window.mjs'
import { mintedOf } from './registries.mjs'
import { marketBlock } from './market-block.mjs'
import { chainsFor } from './chains.mjs'

const tickerish = (r) => (r.issuer === 'coinbase' && typeof r.symbol === 'string' ? r.symbol.replace(/c$/, '') : r.symbol)

const low = (v) => (typeof v === 'string' ? v.toLowerCase() : '')
const companyOf = (r) => low(r.name).replace(/\s+robinhood token$/, '')

// Letters and digits only: "Space X", "space-x" and "SpaceX" are one key, "Home Depot" meets "The Home Depot, Inc.".
const squash = (s) => low(s).replace(/[^a-z0-9]+/g, '')
const squashedCompany = (r) => squash(companyOf(r).replace(/^the\s+/, ''))

/**
 * Words that say what the reader wants to do, not which company: "buy space x", "TSLA price", "is NVDA real",
 * and the same words in Russian. They are dropped from a query only when the query as typed finds no exact ticker or ISIN (findAcross),
 * so a ticker that is one of these words ("REAL") is still found when it is asked alone.
 */
export const INTENT_WORDS = Object.freeze(new Set([
  'buy', 'buying', 'sell', 'selling', 'price', 'prices', 'quote', 'check', 'token', 'tokens', 'tokenized', 'stock', 'stocks',
  'share', 'shares', 'of', 'the', 'a', 'an', 'is', 'are', 'real', 'how', 'much', 'for', 'on', 'what', 'whats', "what's",
  // Russian: buy (two forms), sell, price (two forms), costs, how much, share (three forms), token (two), check (two).
  '\u043A\u0443\u043F\u0438\u0442\u044C', '\u043A\u0443\u043F\u043B\u044E', '\u043F\u0440\u043E\u0434\u0430\u0442\u044C', '\u0446\u0435\u043D\u0430', '\u0446\u0435\u043D\u0443', '\u0441\u0442\u043E\u0438\u0442', '\u0441\u043A\u043E\u043B\u044C\u043A\u043E', '\u0430\u043A\u0446\u0438\u044F', '\u0430\u043A\u0446\u0438\u0438', '\u0430\u043A\u0446\u0438\u044E', '\u0442\u043E\u043A\u0435\u043D', '\u0442\u043E\u043A\u0435\u043D\u044B', '\u043F\u0440\u043E\u0432\u0435\u0440\u0438\u0442\u044C', '\u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430',
]))

/**
 * The query without its intent words, a cashtag's "$" or closing punctuation; null when that changes nothing, and ''
 * when nothing is left ("buy", "of"): such a query is answered as typed and is never a ticker to suggest.
 */
export function cleanQuery (q) {
  const words = String(q || '').toLowerCase().replace(/[?!,;:]+/g, ' ').split(/\s+/).map((w) => w.replace(/^\$/, '').replace(/\.+$/, '')).filter(Boolean)
  const out = words.filter((w) => !INTENT_WORDS.has(w)).join(' ')
  return out === String(q || '').trim().toLowerCase() ? null : out
}

/**
 * Brands that are not a word of the issuer's company name, and the bare tickers they name: our own fixed table, read
 * off the names on both issuer lists, never a token's own name or symbol. A brand finds only records already on an
 * issuer's list, by their ticker, and only as a name-like match (`match_quality: 'brand'`, never `exact`): it can lead to
 * the issuer's token or to nothing, never to another contract, and simulate_buy never quotes from it.
 * Keys are squashed (letters and digits only), so "Space X" and "spacex" are one brand.
 */
export const BRANDS = Object.freeze({
  spacex: ['SPCX'], starlink: ['SPCX'],
  google: ['GOOGL'], youtube: ['GOOGL'], goog: ['GOOGL'],
  facebook: ['META'], instagram: ['META'], whatsapp: ['META'], fb: ['META'],
  brkb: ['BRK.B'],
  tsmc: ['TSM'],
  coke: ['KO'],
  square: ['XYZ'], cashapp: ['XYZ'],
  microstrategy: ['MSTR'],
  raytheon: ['RTX'],
  geaerospace: ['GE'],
  amex: ['AXP'],
  bofa: ['BAC'],
  venmo: ['PYPL'],
  snapchat: ['SNAP'],
  truthsocial: ['DJT'],
  temu: ['PDD'], pinduoduo: ['PDD'],
  shopee: ['SE'],
  nubank: ['NU'],
  moomoo: ['FUTU'],
  budweiser: ['BUD'],
  kfc: ['YUM'], tacobell: ['YUM'], pizzahut: ['YUM'],
})

/**
 * How a record matches a query, or null:
 *   exact  , the symbol, the bare ticker (NVDAc → NVDA) or the ISIN equals the query;
 *   brand  , the query is a brand of BRANDS that names this record's bare ticker;
 *   name   , a word of the company name starts with the query (3+ characters), the name equals it, or, spaces and
 *            punctuation aside, the name starts with it (4+ characters: "home depot", "coca cola");
 *   prefix , the symbol or bare ticker starts with the query.
 * A query inside a word matches nothing: "SPY" is not Krispy Kreme and "HOOD" is not every "… Robinhood Token".
 */
export function matchQuality (r, q) {
  if ([r.symbol, tickerish(r), r.isin].some((v) => low(v) === q)) return 'exact'
  const brand = Object.hasOwn(BRANDS, squash(q)) ? BRANDS[squash(q)] : null
  if (brand && brand.some((t) => low(t) === low(tickerish(r)))) return 'brand'
  const company = companyOf(r)
  if (company === q || (q.length >= 3 && company.split(/[^a-z0-9]+/).some((w) => w.startsWith(q)))) return 'name'
  if (squash(q).length >= 4 && squashedCompany(r).startsWith(squash(q))) return 'name'
  if ([r.symbol, tickerish(r)].some((v) => low(v).startsWith(q))) return 'prefix'
  return null
}

// Edit distance with a swap of two neighbours counted once ("nvdia" is one step from "nvidia").
function distance (a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  }
  return d[a.length][b.length]
}

/**
 * When nothing matches: the issuer-listed tokens closest to the query, by ticker, a word of the company name, the
 * squashed name or a brand of BRANDS, one typo for a short query and two for a longer one. Only records of the
 * issuers' lists, never anything else: a suggestion is a ticker to search again, not a match.
 */
export function didYouMean (byChain, q, limit = 3) {
  const s = squash(q)
  if (s.length < 3) return []
  const max = s.length <= 4 ? 1 : 2
  const brandTickers = Object.entries(BRANDS).filter(([k]) => distance(s, k) <= max).map(([k, t]) => [distance(s, k), t])
  const scored = []
  for (const [chain, { records }] of Object.entries(byChain)) {
    for (const r of records || []) {
      // A ticker or a brand is nearer than a word of a name at the same distance: "spacx" is SPCX, not "Space" Station.
      const ticker = Math.min(...[low(r.symbol), low(tickerish(r))].filter(Boolean).map((k) => distance(s, k)), ...brandTickers.filter(([, ts]) => ts.some((t) => low(t) === low(tickerish(r)))).map(([d]) => d))
      const name = Math.min(...[squashedCompany(r), ...companyOf(r).split(/[^a-z0-9]+/).filter((w) => w.length >= 4)].filter(Boolean).map((k) => distance(s, k)))
      const best = Math.min(ticker, name)
      if (best <= max) scored.push({ d: best * 2 + (ticker <= name ? 0 : 1), chain, r })
    }
  }
  if (!scored.length) return []
  const top = Math.min(...scored.map((x) => x.d))
  return scored.filter((x) => x.d === top)
    .sort((a, b) => a.chain.localeCompare(b.chain) || String(a.r.symbol).localeCompare(String(b.r.symbol)))
    .slice(0, limit)
    .map(({ chain, r }) => ({ chain, issuer: r.issuer, symbol: r.symbol, name: r.name ?? null, address: r.address }))
}

/**
 * Registry records matching a query, across the given chains. When anything matches EXACTLY (ticker or ISIN), only the
 * exact matches are returned: a ticker query must never come back as another company's token. Otherwise brand, name and
 * prefix matches, each labelled with its `match_quality`; nothing found is an empty list with the reason and, when an
 * issuer-listed token is one typo away, `did_you_mean`.
 *
 * The query as typed is searched first. Only when it finds nothing at all are its intent words dropped
 * ("buy space x" → "space x", cleanQuery) and the rest searched, and the answer says so in `query_cleaned`. Every match is a record of an issuer's
 * list, whatever the words: nothing here can lead to a contract the issuers do not list.
 */
export function findAcross (byChain, query, limit = 25) {
  const q = String(query || '').trim().toLowerCase()
  if (!q) return { matches: [], more: 0, match: 'none', reason: 'empty query' }
  const scan = (qq) => {
    const out = []
    for (const [chain, { records }] of Object.entries(byChain)) {
      for (const r of records || []) { const quality = matchQuality(r, qq); if (quality) out.push({ chain, r, quality }) }
    }
    return out
  }
  const search = (qq) => {
    let hits = scan(qq)
    let exact = hits.filter((h) => h.quality === 'exact')
    // Coinbase's naming carried to another chain: "TSLAc" asked on Robinhood, whose token is TSLA. When nothing equals
    // the query and it ends in Coinbase's suffix, the bare ticker is tried, exact matches only, and the answer says so.
    // Only the suffix of an issuer we read is stripped; another issuer's (xStocks' "TSLAx") would claim a token it is not.
    let normalized = null
    if (!exact.length && /^[a-z0-9.]{1,10}c$/.test(qq)) {
      const bare = scan(qq.slice(0, -1)).filter((h) => h.quality === 'exact')
      if (bare.length) { hits = bare; exact = bare; normalized = qq.slice(0, -1) }
    }
    return { hits, exact, normalized }
  }
  let found = search(q)
  const cleaned = found.exact.length ? null : cleanQuery(q)
  let usedCleaned = null
  if (cleaned) {
    const again = search(cleaned)
    // Only when the query as typed found nothing: a phrase that names one company ("real good" is Real Good Food) must
    // not collapse into the bare ticker of another (GOOD) once a word of intent is dropped (outside review).
    if (!found.hits.length && again.hits.length) { found = again; usedCleaned = cleaned }
  }
  const { exact, normalized } = found
  const kept = exact.length ? exact : found.hits
  const rank = { exact: 0, brand: 1, name: 2, prefix: 3 }
  kept.sort((a, b) => rank[a.quality] - rank[b.quality] || a.chain.localeCompare(b.chain) || String(a.r.symbol).localeCompare(String(b.r.symbol)))
  const brand = !exact.length && kept.some((h) => h.quality === 'brand')
  const suggest = kept.length || cleaned === '' ? [] : didYouMean(byChain, cleaned || q)
  return {
    match: exact.length ? 'exact' : kept.length ? 'fuzzy' : 'none',
    ...(usedCleaned ? { query_cleaned: usedCleaned } : {}),
    ...(normalized ? { query_normalized: normalized.toUpperCase() } : {}),
    reason: normalized ? `"${usedCleaned || String(query).trim()}" is Coinbase's naming; no token here is called that, so the ticker ${normalized.toUpperCase()} was matched instead`
      : exact.length ? (usedCleaned ? 'matched the query without its words of intent (query_cleaned)' : null)
        : kept.length ? (brand ? 'no ticker or ISIN equals the query; it is a brand of the company below (our own table of brands), or matches by company name or ticker prefix' : 'no ticker or ISIN equals the query; these match by company name or ticker prefix')
          : 'no issuer-listed token matches by ticker, ISIN or company name',
    matches: kept.slice(0, limit).map(({ chain, r, quality }) => ({ chain, issuer: r.issuer, symbol: r.symbol, name: r.name ?? null, address: r.address, isin: r.isin, match_quality: quality, has_reference_price: r.reference?.price_usd > 0, minted: mintedOf(r) })),
    more: Math.max(0, kept.length - limit),
    ...(suggest.length ? { did_you_mean: suggest } : {}),
  }
}

/** The latest reading of a token in a window, compact: what a row on a board or a comparison needs. */
function latestOf (window, address, now = null) {
  const e = window && window.byToken ? window.byToken.get(address) : null
  const l = e && e.latest
  if (!l) return null
  const best = l.pools && l.pools.top && l.pools.top[0]
  // The reference's age now: from its own update time when known, else the age at the reading plus the reading's age.
  const upd = l.reference && l.reference.updated_at ? Date.parse(l.reference.updated_at) : NaN
  const atReading = l.reference?.age_s ?? null
  const refAge = now == null ? atReading : Number.isFinite(upd) ? Math.max(0, Math.round((now - upd) / 1000)) : atReading == null ? null : atReading + Math.max(0, Math.round((now - Date.parse(l.observed_at)) / 1000))
  return {
    observed_at: l.observed_at, premium: l.premium ?? null, premium_refused: l.premium_refused ?? null,
    dex_price_usd: l.dex_price_usd ?? null, reference_price_usd: l.reference?.price_usd ?? null, reference_age_s: refAge,
    liquidity_usd: best ? best.liquidity_usd ?? null : null, halted: l.reference?.halted ?? null,
  }
}

/**
 * The same security (same ISIN) on every OTHER chain, with its latest reading. With maxAgeS (the passport's window),
 * a reading older than that is not shown (latest: null): the same rule as the passport's own `latest`.
 */
export function sameStockElsewhere (byChain, chain, address, now = null, maxAgeS = null) {
  const own = (byChain[chain]?.records || []).find((r) => r.address === address)
  if (!own || !own.isin) return []
  const out = []
  for (const [c, { records, window }] of Object.entries(byChain)) {
    if (c === chain) continue
    for (const r of records || []) {
      if (r.isin !== own.isin) continue
      let latest = latestOf(window, r.address, now)
      if (latest && now != null && maxAgeS != null && now - Date.parse(latest.observed_at) > maxAgeS * 1000) latest = null
      out.push({ chain: c, issuer: r.issuer, symbol: r.symbol, name: r.name ?? null, address: r.address, multiplier: r.multiplier, latest })
    }
  }
  return out
}

/**
 * The board: per chain, the issuer tokens with a priced reading, furthest from their reference first. Only readings
 * that HAVE a premium are ranked, a token with no deep pool or no reference is counted, not ranked, so the board never
 * implies a token is "at par" when nothing could price it.
 */
export function overview (byChain, { limit = 12, minLiquidityUsd = 0, now = null, staleS = 1800 } = {}) {
  const out = {}
  for (const [chain, { records, window }] of Object.entries(byChain)) {
    const rows = []
    let unpriced = 0, stale = 0, newest = null
    for (const r of records || []) {
      const l = latestOf(window, r.address, now)
      if (!l) continue
      const t = Date.parse(l.observed_at)
      if (newest == null || t > newest) newest = t
      // A reading older than two recorder runs is history; ranking it would show a stopped recorder as today's market.
      if (now != null && now - t > staleS * 1000) { stale++; continue }
      if (l.premium == null || (l.liquidity_usd ?? 0) < minLiquidityUsd) { unpriced++; continue }
      // Spec C: each row its own session block, from its own reference time (#489 audit: never one block for a board).
      // The reference this gap was measured against: its time, and whether it is too old to rely on, by the passport's own line.
      const referenceUpdatedAt = now != null && l.reference_age_s != null ? new Date(now - l.reference_age_s * 1000).toISOString() : null
      rows.push({ symbol: r.symbol, name: r.name ?? null, address: r.address, isin: r.isin, ...l, ...(now != null ? { reference_updated_at: referenceUpdatedAt, reference_held: l.reference_age_s == null || referenceHeld(l.reference_age_s, usEquitySession(now).session), market: marketBlock(now, { referenceUpdatedAt }) } : {}) })
    }
    // A gap against a price too old to rely on never ranks above one against a current price; inside each, the largest first.
    rows.sort((a, b) => Number(a.reference_held === true) - Number(b.reference_held === true) || Math.abs(b.premium) - Math.abs(a.premium))
    // What the board counts out of (outside review, 21.11: "90 tradable of 415 wherever counts appear"): the issuer's
    // list, and of it the tokens with supply on this chain. minted is null when the issuer reports no supply (Robinhood).
    const m = (records || []).map(mintedOf)
    const minted = m.length && m.every((x) => x != null) ? m.filter(Boolean).length : null
    out[chain] = { issuer: records?.[0]?.issuer ?? null, listed: (records || []).length, minted, priced: rows.length, unpriced, stale, rows: rows.slice(0, limit), as_of: window?.loaded_at ? new Date(window.loaded_at).toISOString() : null, newest_reading_at: newest == null ? null : new Date(newest).toISOString() }
  }
  return out
}

// The two issuer chains the matrix pairs, and how each issuer's reference is made, in words.
export const MATRIX_VENUES = chainsFor('peg')
export const MATRIX_STALE_S = 1800
const REFERENCE_WORDS = Object.freeze({
  nav_total_return: 'Coinbase NAV per token (total return)',
  token_bid_ask_mid: 'Robinhood bid/ask mid per token',
})
export const MATRIX_NOTE = 'Each venue\'s premium is its on-chain price over its OWN issuer\'s reference, per token. The gap is the Robinhood premium minus the Base premium. Raw prices are never compared across venues: the multipliers differ and so do the references (Coinbase publishes a NAV, Robinhood a bid/ask), so a gap is a difference of two premiums over different references, not a price difference and not an arbitrage. Facts with their time, not advice.'

/**
 * One venue's cell, built the way the passport builds the same values (evm/core/stocks/passport.mjs), so each cell
 * equals that token's passport: the reference's age is computed against `now`, the multiplier is the reading's, and the
 * premium at the reference's own time comes from the same readings.
 */
export function venueOf (chain, r, window, now, staleS) {
  const entry = window && window.byToken ? window.byToken.get(r.address) : null
  const l = entry && entry.latest
  const ref = l ? l.reference : r.reference
  const refAge = ref && ref.updated_at && Number.isFinite(Date.parse(ref.updated_at)) ? Math.max(0, Math.round((now - Date.parse(ref.updated_at)) / 1000)) : (ref?.age_s ?? null)
  const best = l && l.pools && l.pools.top && l.pools.top[0]
  const minted = mintedOf(r)
  const readingAge = l ? Math.round((now - Date.parse(l.observed_at)) / 1000) : null
  return {
    chain, issuer: r.issuer, symbol: r.symbol, address: r.address, minted,
    multiplier: l ? l.multiplier ?? r.multiplier : r.multiplier,
    reference_kind: ref?.kind ?? null, reference_price_usd: ref?.price_usd ?? null, reference_updated_at: ref?.updated_at ?? null, reference_age_s: refAge,
    dex_price_usd: l ? l.dex_price_usd ?? null : null, dex_pool: l ? l.dex_pool ?? null : null, liquidity_usd: best ? best.liquidity_usd ?? null : null,
    premium: l ? l.premium ?? null : null,
    // The reading's own refusal; with no reading at all, the passport's code for why there is none.
    premium_refused: l ? (l.premium == null ? l.premium_refused ?? 'unknown' : null) : (minted === false ? 'not_minted' : 'no_readings'),
    // From the passport's own window (24 h), not all the site holds (72 h): with an issuer price older than a day, as on a
    // weekend, the passport says null and so must the cell.
    premium_at_reference_time: l ? premiumAt(readingsOf(entry, r.address).filter((x) => Date.parse(x.observed_at) >= now - PUBLIC_WINDOW_H * 3600e3), ref && ref.updated_at) : null,
    observed_at: l ? l.observed_at : null, reading_age_s: readingAge,
    stale: readingAge != null && readingAge > staleS,
  }
}

/** Why a cell gives no usable premium for the gap, or null when it does. */
function cellRefusal (v) {
  if (v.premium == null) return `${v.chain}: ${v.premium_refused}`
  if (v.stale) return `${v.chain}: reading_stale`
  return null
}

/**
 * The Base ↔ Robinhood matrix: one row per ISIN listed on BOTH chains, each venue's premium over its own issuer's
 * reference side by side, and their gap (Robinhood minus Base) when both are current. Rows with a gap come first,
 * largest |gap| first; rows without one follow, with `gap_refused` naming why. A reading older than `staleS` is shown,
 * flagged `stale`, and never enters a gap: a stopped recorder is not today's market.
 *
 * Paired by ISIN only (see the top of this file). An ISIN listed twice on one chain yields one row per pair.
 */
export function matrix (byChain, { now, staleS = MATRIX_STALE_S } = {}) {
  if (!Number.isFinite(now)) throw new Error('matrix needs the time (now)')
  const [A, B] = MATRIX_VENUES
  const byIsin = new Map()
  for (const r of byChain[B]?.records || []) {
    if (!r.isin) continue
    if (!byIsin.has(r.isin)) byIsin.set(r.isin, [])
    byIsin.get(r.isin).push(r)
  }
  const rows = []
  for (const a of byChain[A]?.records || []) {
    if (!a.isin) continue
    for (const b of byIsin.get(a.isin) || []) {
      const va = venueOf(A, a, byChain[A].window, now, staleS)
      const vb = venueOf(B, b, byChain[B].window, now, staleS)
      const refused = [cellRefusal(va), cellRefusal(vb)].filter(Boolean)
      const kinds = [va.reference_kind, vb.reference_kind]
      const differ = kinds[0] == null || kinds[1] == null || kinds[0] !== kinds[1]
      rows.push({
        isin: a.isin, name: a.name ?? null, [A]: va, [B]: vb,
        gap: refused.length ? null : vb.premium - va.premium,
        gap_refused: refused.length ? refused.join('; ') : null,
        reference_kinds_differ: differ,
        reference_note: differ
          ? `The two premiums are over different references: ${kinds.map((k, i) => `${MATRIX_VENUES[i]} over ${REFERENCE_WORDS[k] || k || 'no reference'}`).join(', ')}. The gap is not a price difference.`
          : `Both premiums are over the same kind of reference (${REFERENCE_WORDS[kinds[0]] || kinds[0]}).`,
      })
    }
  }
  rows.sort((x, y) => (x.gap == null) - (y.gap == null) || (x.gap != null ? Math.abs(y.gap) - Math.abs(x.gap) : 0) || String(x[A].symbol).localeCompare(String(y[A].symbol)))
  const withGap = rows.filter((r) => r.gap != null).length
  return {
    generated_at: new Date(now).toISOString(), venues: [...MATRIX_VENUES], compares: 'premium', stale_after_s: staleS, note: MATRIX_NOTE,
    pairs: rows.length, with_gap: withGap, without_gap: rows.length - withGap,
    stale: rows.filter((r) => r[A].stale || r[B].stale).length,
    rows,
  }
}

/**
 * The ISINs a ticker names on the given chains: the symbol itself (NVDAc, NVDA) or the bare ticker (NVDAc → NVDA), any
 * case. A query ending in c that names nothing is retried without it, so "nvdac" finds NVIDIA on both chains.
 */
export function isinsOfTicker (byChain, symbol) {
  const q = String(symbol || '').trim().toLowerCase()
  if (!q) return []
  const look = (s) => {
    const out = new Set()
    for (const { records } of Object.values(byChain)) for (const r of records || []) if (r.isin && (low(r.symbol) === s || low(tickerish(r)) === s)) out.add(r.isin)
    return [...out]
  }
  const hit = look(q)
  return hit.length || !q.endsWith('c') ? hit : look(q.slice(0, -1))
}
