// evm/core/stocks/registries.mjs: the issuers' own lists of tokenized stocks, read from their public APIs.
//
// Two issuers, one shape out. The chain id is the caller's (from the chain descriptor): this is generic core and names
// no chain itself. Each issuer publishes for one chain:
//   { issuer, chain_id, address, symbol, name, isin, multiplier, multiplier_pending, supplied, paused, reference }
// where `reference` is the issuer's price for ONE TOKEN (see evm/core/stocks/peg.mjs for why that matters):
//   Coinbase on Base     GET https://api.coinbase.com/v1/tokenized-stocks          nav_price (Chainlink, total return)
//   Robinhood chain      GET https://api.robinhood.com/rhj/assets + /rhj/prices    tokenBid / tokenAsk mid
// Neither needs a key.
//
// ⚠ ALL OR NOTHING. A list read halfway (a page that failed, a body that is not the shape) is thrown, never returned
// short: a short list reads downstream as "these tokens are not stocks", which is the error this module exists to
// prevent. A missing PRICE is different, the list is still true, and the token gets a null reference.
//
// ⚠ A MARKET QUOTE IS NOT A REFERENCE (owner, 02.12.2026). Coinbase publishes nav_price for a few of its minted tokens
//   only. For the others the recorder keeps, beside the reading and apart from `reference`, Robinhood's quote for the
//   SAME SHARE (matched by ISIN) scaled by Coinbase's own multiplier: `market_quote`, for orientation. No rule, premium,
//   signal or verdict reads it: it is another issuer's market quote, not the issuer's price, and a check that rested on
//   it would no longer be the check we promise. (On every token with both, the share mid times Coinbase's multiplier
//   matched the NAV: the units are per share, the multiplier shares per token.)
// ⚠ A PAUSE NOT PUBLISHED IS NOT "NOT PAUSED" (owner, 15.12). Coinbase and Robinhood publish a pause state per token
//   (`paused_features`, the asset status): `paused` is an array, empty when nothing is paused. Ondo's CSV and Dinari's
//   factory publish none: `paused` is null there, unknown, and every reader treats it as unknown, never as clear.
//   Coinbase omits a field at its default, and an empty `paused_features` is a default: absent is [] (read on its live
//   list, 15.12: the field is absent on its records). Present but not a list is null, unknown. Robinhood's status is
//   always sent: absent or not a string is null. pausedOf() also reads a stored record of an issuer that publishes no
//   pause (a list kept from before 15.12 says `paused: []`) as null.
// ⚠ ABSENT IS NOT ZERO. Coinbase omits default-valued fields (no `total_supply` means none minted, no `nav_price`
// means no feed). Every number here is null when the field is absent, never 0.

import { keccak_256 } from '@noble/hashes/sha3.js'

export const COINBASE_URL = 'https://api.coinbase.com/v1/tokenized-stocks'
export const ROBINHOOD_ASSETS_URL = 'https://api.robinhood.com/rhj/assets'
export const ROBINHOOD_PRICES_URL = 'https://api.robinhood.com/rhj/prices'
const MAX_PAGES = 50
const TIMEOUT_MS = 20_000

const num = (v) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null }
const low = (s) => (typeof s === 'string' && /^0x[0-9a-fA-F]{40}$/.test(s) ? s.toLowerCase() : null)
const str = (s) => (typeof s === 'string' && s ? s : null)
const iso = (s) => { const t = Date.parse(s); return Number.isFinite(t) ? new Date(t).toISOString() : null }

// The most a list or an RPC answer may be: a body past it is an error, never parsed (pre-merge audit, 08.12). An issuer's
// list is well under a megabyte; Ondo's own reader keeps its cap (ONDO_MAX_BYTES).
const JSON_MAX_BYTES = 8 * 1024 * 1024
const RPC_MAX_BYTES = 1024 * 1024
/**
 * A response's JSON, refused past max bytes: a declared content-length past it is refused unread; a body is read as a
 * stream with a running count and cancelled the moment it passes max, never held whole first (audit of #423, 09.12).
 * A response with no stream (test doubles) is read by text() and counted; one with only json() is measured after it.
 */
export async function cappedJson (r, max, what) {
  const tooBig = () => new Error(`${what}: body larger than expected`)
  const declared = Number(r.headers && typeof r.headers.get === 'function' ? r.headers.get('content-length') : NaN)
  if (Number.isFinite(declared) && declared > max) throw tooBig()
  if (r.body && typeof r.body.getReader === 'function') {
    const reader = r.body.getReader(), parts = []
    let n = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      n += value.byteLength
      if (n > max) { reader.cancel().catch(() => {}); throw tooBig() }
      parts.push(value)
    }
    return JSON.parse(Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength))).toString('utf8'))
  }
  if (typeof r.text === 'function') {
    const t = await r.text()
    if (Buffer.byteLength(t, 'utf8') > max) throw tooBig()
    return JSON.parse(t)
  }
  const j = await r.json()
  if (Buffer.byteLength(JSON.stringify(j) ?? '', 'utf8') > max) throw tooBig()
  return j
}

async function getJson (fetchImpl, url) {
  const r = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } })
  if (!r.ok) throw new Error(`${new URL(url).host}${new URL(url).pathname} answered ${r.status}`)
  return cappedJson(r, JSON_MAX_BYTES, `${new URL(url).host}${new URL(url).pathname}`)
}

/**
 * Whether a listed token is minted on its chain, as far as the issuer SAYS: true or false from Coinbase's total_supply,
 * null for Robinhood, whose API reports no supply (its records carry supplied: true only so the recorder reads them;
 * canonicalRegistry keeps that field, so registry_hash does not move). The one place this is decided.
 */
/** The issuers whose list publishes no pause state: their `paused` is null whatever a stored record says. */
export const PAUSE_UNPUBLISHED = Object.freeze(['ondo', 'dinari'])
/** A record's pause, as every reader must take it: an array (empty: not paused), or null (unknown). */
export const pausedOf = (r) => (!r || PAUSE_UNPUBLISHED.includes(r.issuer) || !Array.isArray(r.paused) ? null : r.paused)
export const mintedOf = (r) => (!r ? null : r.issuer === 'robinhood' || r.supply_known === false ? null : r.supplied !== false)
/**
 * Where `minted` comes from (sourceless-checks audit, 15.12): `reported` when the issuer's list carries supply (Coinbase),
 * `not_reported` when it publishes none (Robinhood, Ondo, Dinari), so a null minted is said for what it is, never a bare
 * null a reader may take for "not minted". null when there is no record.
 */
export const mintedBasisOf = (r) => (!r ? null : mintedOf(r) == null ? 'not_reported' : 'reported')

/** The page size the list is read at, and the one its one-line recipe asks for (list-proof.mjs). */
export const COINBASE_PAGE = 500
/** The smaller page a full page with no cursor is read again at, following its cursors. */
export const COINBASE_CROSS_PAGE = 100
/**
 * Coinbase tokenized stocks (on Base). Throws unless every page was read.
 *
 * ⚠ A FULL PAGE WITH NO CURSOR IS NOT AN END. The API answers next_page_token while more pages follow and leaves it out
 *   on the last page (checked 09.12.2026 with a small page size and with the whole list on one page). A page that comes
 *   back full with no cursor may be a list cut at the server's own cap: it is read again at COINBASE_CROSS_PAGE, cursor
 *   by cursor, and kept only when both reads hold the same addresses. Otherwise this throws (`list_may_be_cut`), the
 *   last good copy stays, and the list's staleness is what alerts.
 */
export async function readCoinbase (fetchImpl = fetch, { chainId, onBody = null, pageSize = COINBASE_PAGE, cross = false } = {}) {
  if (!Number.isInteger(chainId)) throw new Error('coinbase: chainId is required')
  const out = []
  let token = null
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = COINBASE_URL + '?page_size=' + pageSize + (token ? '&page_token=' + encodeURIComponent(token) : '')
    const body = await getJson(fetchImpl, url)
    if (onBody) onBody('coinbase:tokenized-stocks', body)
    if (!body || !Array.isArray(body.tokens)) throw new Error('coinbase: body has no tokens array')
    for (const t of body.tokens) {
      const address = low(t.contract_address)
      if (!address) throw new Error('coinbase: a record without a contract address')
      const nav = num(t.nav_price)
      out.push({
        issuer: 'coinbase', chain_id: chainId, address, symbol: str(t.symbol), name: str(t.name), isin: str(t.isin),
        multiplier: num(t.multiplier), multiplier_pending: null, multiplier_pending_at: null,
        supplied: num(t.total_supply) > 0,
        paused: t.paused_features === undefined || t.paused_features === null ? [] : Array.isArray(t.paused_features) ? t.paused_features.map(String) : null,
        reference: { kind: 'nav_total_return', price_usd: nav, bid: null, ask: null, updated_at: iso(t.nav_price_updated_at), halted: null },
      })
    }
    token = str(body.next_page_token)
    // The cross-read is only compared with: its own last page may be full.
    if (!token && !cross && body.tokens.length >= pageSize) {
      const again = await readCoinbase(fetchImpl, { chainId, pageSize: COINBASE_CROSS_PAGE, cross: true })
      const set = (rs) => rs.map((r) => r.address).sort().join()
      if (set(again) !== set(out)) throw new Error(`coinbase: list_may_be_cut: a full page of ${pageSize} with no next_page_token holds ${out.length}, the read at ${COINBASE_CROSS_PAGE} a page ${again.length}`)
      // The same list both ways: it is exactly a full page. Its pages are the cross-read's, so no one-page recipe is offered.
      return Object.defineProperty(out, 'pages', { value: again.pages, enumerable: false })
    }
    // How many pages it took, for the list's proof (evm/core/stocks/list-proof.mjs): its one-page recipe holds only then.
    if (!token) return Object.defineProperty(out, 'pages', { value: page + 1, enumerable: false })
  }
  throw new Error(`coinbase: more than ${MAX_PAGES} pages`)
}

/**
 * Robinhood's quote for each SHARE it tokenizes, by ISIN: { bid, ask, served_at, halted } per share (not per token: the
 * documented bid / ask, not tokenBid / tokenAsk). For a market quote only (see the header). Throws when either answer is
 * not the shape: the caller keeps going without.
 */
export async function readShareQuotes (fetchImpl = fetch) {
  const [assets, prices] = await Promise.all([getJson(fetchImpl, ROBINHOOD_ASSETS_URL), getJson(fetchImpl, ROBINHOOD_PRICES_URL)])
  if (!assets || !Array.isArray(assets.assets) || !prices || !Array.isArray(prices.quotes)) throw new Error('robinhood: share quotes not the shape')
  const bySymbol = new Map(prices.quotes.map((q) => [q.tokenSymbol, q]))
  const out = new Map()
  for (const a of assets.assets) {
    const isin = str(a.isin), q = bySymbol.get(a.tokenSymbol)
    if (!isin || !q || out.has(isin)) continue
    const bid = num(q.bid), ask = num(q.ask)
    if (!(bid > 0 && ask > 0 && ask >= bid)) continue
    // generatedAt is when Robinhood's server answered, not when the quote last changed: served_at, and said so.
    out.set(isin, { bid, ask, served_at: iso(q.generatedAt), halted: typeof q.isTradingHalt === 'boolean' ? q.isTradingHalt : null })
  }
  return out
}

/**
 * The market quote for a record the issuer gives no price for: Robinhood's quote for the same share times the record's
 * own multiplier (shares per token), per token. null when the record has a price, no ISIN, no multiplier, or no quote.
 * For orientation only (see the header): never a reference.
 */
export function marketQuoteOf (rec, quotes) {
  if (!rec || (rec.reference && rec.reference.price_usd > 0) || !quotes) return null
  const q = rec.isin ? quotes.get(rec.isin) : null
  const mult = num(rec.multiplier)
  if (!q || !(mult > 0)) return null
  const bid = q.bid * mult, ask = q.ask * mult
  return { source: 'robinhood', of: 'the same share, by ISIN', price_usd: (bid + ask) / 2, bid, ask, share_bid: q.bid, share_ask: q.ask, multiplier: mult, served_at: q.served_at, halted: q.halted,
    note: 'another issuer\'s market quote for the share, times this token\'s multiplier; not the issuer\'s price, and no check uses it' }
}

/**
 * How far a bid/ask mid must move before its reference counts as moved, as a fraction of the mid it last moved to: one
 * basis point. Robinhood stamps every quote with its server's time, so a reference's age is how long its mid has been
 * unchanged (scripts/stocks/stock-peg.mjs unchangedSince, and the passport). An exact comparison of two floats took a
 * move in the last digits for a new price and dated a held quote minutes old (methodology review, 07.12). Measured
 * against the mid of the last move, not the last run's, so a slow drift still counts once it adds up. A constant we
 * choose, not a measurement. Robinhood's prices answer carries no session flag to read instead (its fields: bid, ask,
 * tokenBid, tokenAsk, isTradingHalt, generatedAt, daily figures).
 */
export const REFERENCE_MOVE_MIN = 1e-4
/** Whether a mid moved from `from` to `to` by more than REFERENCE_MOVE_MIN. A missing mid on either side is a move only when the two differ. */
export function midMoved (from, to) {
  if (!(from > 0) || !(to > 0)) return from !== to
  return Math.abs(to / from - 1) > REFERENCE_MOVE_MIN
}

/** Robinhood stock tokens on its chain, with their token-unit quotes. The list throws; the prices may fail alone.
 *  Only deployments whose chainId equals the caller's are listed. */
export async function readRobinhood (fetchImpl = fetch, { chainId, onBody = null } = {}) {
  if (!Number.isInteger(chainId)) throw new Error('robinhood: chainId is required')
  const body = await getJson(fetchImpl, ROBINHOOD_ASSETS_URL)
  if (onBody) onBody('robinhood:assets', body)
  if (!body || !Array.isArray(body.assets)) throw new Error('robinhood: body has no assets array')
  let quotes = null
  try {
    const q = await getJson(fetchImpl, ROBINHOOD_PRICES_URL)
    if (onBody) onBody('robinhood:prices', q)
    if (Array.isArray(q?.quotes)) quotes = new Map(q.quotes.map((x) => [x.tokenSymbol, x]))
  } catch (_) { /* the list is still true without prices: every reference is null and says so */ }
  const out = []
  for (const a of body.assets) {
    const dep = (Array.isArray(a.deployments) ? a.deployments : []).find((d) => String(d.chainId) === String(chainId))
    if (!dep) continue
    const address = low(dep.contractAddress)
    if (!address) throw new Error('robinhood: a deployment without a contract address')
    const q = quotes ? quotes.get(a.tokenSymbol) : null
    // tokenBid/tokenAsk are the share's quote scaled to one token (measured: tokenBid / bid = currentMultiplier on every
    // token). They are not in Robinhood's published docs, so if they vanish, scale the documented bid/ask ourselves.
    // Both sides from one source: the token pair when it has both, else the share pair scaled. Taken side by side, a
    // quote missing one token side mixed a token price with a scaled share price (methodology review, 07.12).
    const mult = num(a.currentMultiplier)
    const tBid = num(q?.tokenBid), tAsk = num(q?.tokenAsk)
    const tokenPair = tBid != null && tAsk != null
    const bid = tokenPair ? tBid : num(q?.bid) != null && mult > 0 ? num(q.bid) * mult : null
    const ask = tokenPair ? tAsk : num(q?.ask) != null && mult > 0 ? num(q.ask) * mult : null
    const mid = bid > 0 && ask > 0 ? (bid + ask) / 2 : null
    out.push({
      issuer: 'robinhood', chain_id: chainId, address, symbol: str(a.tokenSymbol), name: str(a.tokenName), isin: str(a.isin),
      multiplier: num(a.currentMultiplier), multiplier_pending: num(a.pendingMultiplier),
      // When the pending multiplier takes effect (field added by Robinhood on 20.11.2026; first seen on SNDK, x8 at
      // 14:30Z). Read for the passport only: it is NOT in the canonical list (history.mjs), whose hash it would change.
      multiplier_pending_at: num(a.pendingMultiplier) != null ? iso(a.pendingMultiplierEffectiveTime) : null,
      // Whether THIS record said "none pending" in Robinhood's own words: the empty string. A missing field, null, a 0 or
      // anything else is not "none" (/scan, outside review 21.12, rounds 5 and 6): it says nothing, or may be a bad value.
      // For /scan only, outside the canonical list like the line above, and outside the published passport.
      multiplier_pending_none: Object.hasOwn(a, 'pendingMultiplier') && a.pendingMultiplier === '',
      // Not read: Robinhood reports no supply. true keeps the recorder reading the token; supply_known says it means nothing.
      supplied: true, supply_known: false,
      paused: typeof a.status !== 'string' || !a.status ? null : a.status !== 'ASSET_STATUS_ACTIVE' ? [a.status] : [],
      reference: {
        kind: 'token_bid_ask_mid',
        price_usd: mid,
        bid, ask,
        spread: mid ? (ask - bid) / mid : null,
        // generatedAt is when Robinhood's server answered, not when the quote changed; the recorder turns it into
        // 'unchanged since' across runs (scripts/stocks/stock-peg.mjs).
        updated_at: iso(q?.generatedAt),
        quoted_at: iso(q?.generatedAt),
        halted: typeof q?.isTradingHalt === 'boolean' ? q.isTradingHalt : null,
      },
    })
  }
  return out
}


// ── Ondo Global Markets ("Ondo Stocks") ──────────────────────────────────────────────────────────────────────────────
// Ondo publishes no keyless API of its tokens (api.gm.ondo.finance wants an x-api-key). Its official list is a CSV that
// its own addresses page links (docs.ondo.finance/addresses): one row per token, one "<Chain> Deployed Address" column per
// chain. The link is read from that page on every read, never pinned: it is a file-share link whose query Ondo rotates,
// and the page is the authority for which file is the list. On Robinhood Chain Ondo's tokens are bridged (its docs:
// "Select Ondo Stocks can also be bridged to ... Robinhood Chain"); the column is "Robinhood Chain Deployed Address".
//
// ⚠ ALL OR NOTHING, as above: a page without the link, a body that is not the CSV (a file-share login page answers 200
// with HTML), a missing column, a row of the wrong width or a cell in the chain's column that is not an address throws.
// ⚠ NO REFERENCE. Ondo's prices are behind its key; every record carries reference: null and says so (no_reference).
export const ONDO_ADDRESSES_URL = 'https://docs.ondo.finance/addresses.md'
export const ONDO_COLUMN = Object.freeze({ 1: 'Ethereum Deployed Address', 56: 'BSC Deployed Address', 999: 'HyperEVM Deployed Address', 4663: 'Robinhood Chain Deployed Address' })
const ONDO_MAX_BYTES = 8 * 1024 * 1024
const ONDO_REQUIRED = ['Name', 'Symbol', 'ISIN', 'Stock Ticker']

/** The CSV link on Ondo's addresses page (markdown), as a direct download, or null. Pure. */
export function ondoCsvUrlOf (markdown) {
  // A link to a .csv on Dropbox is the list. The page escapes markdown inside links (\& for &): no backslash is part of
  // a URL, so every one is dropped.
  // ⚠ ONE FILE OR NONE. The page links the list several times; links to two different files are not a list we can
  //   choose between, and the first one found is never taken for the list (it throws instead, like every other doubt).
  const found = [...String(markdown || '').matchAll(/https:\/\/www\.dropbox\.com\/[^\s)"'<>\]]+?\.csv\?[^\s)"'<>\]]*/g)].map((m) => new URL(m[0].replace(/\\/g, '')))
  if (!found.length) return null
  if (new Set(found.map((u) => u.pathname + '?rlkey=' + u.searchParams.get('rlkey'))).size > 1) throw new Error('ondo: the addresses page links more than one CSV file')
  const u = found[0]
  u.searchParams.set('dl', '1')
  return u.toString()
}

/**
 * A string of its own. V8 may make a slice of a long text a view into it, and one such view keeps the whole text alive;
 * trim() may return a view too. UTF-16 both ways, so nothing in the string can change.
 * @param {string} s
 * @returns {string}
 */
const own = (s) => Buffer.from(s, 'utf16le').toString('utf16le')

/**
 * RFC 4180 CSV into rows of strings. Pure. Quoted fields may hold commas, quotes ("") and newlines.
 *
 * Every field is sliced from the text, never built up character by character: the list is read again and again inside
 * the public web process, and a string per character is garbage many times the size of the file. A field may therefore
 * be a view into `text`: a caller that keeps one for long copies it (own, above).
 * @param {unknown} text
 * @returns {string[][]}
 */
export function parseCsv (text) {
  const s = String(text)
  /** @type {string[][]} */
  const rows = []
  /** @type {string[]} */
  let row = []
  // The field so far is f, then the text from `start` to here; f is empty until a quote cuts the field into pieces.
  let f = '', start = 0, q = false
  const lastOfRow = (/** @type {string} */ v) => { row.push(v.endsWith('\r') ? v.slice(0, -1) : v); rows.push(row) }
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (q) {
      if (c !== 34 /* " */) continue
      if (s.charCodeAt(i + 1) === 34) i++ // a doubled quote: the slice below takes the first of the two, never the second
      else q = false
      f += s.slice(start, i)
      start = i + 1
    } else if (c === 34 /* " */) { f += s.slice(start, i); start = i + 1; q = true }
    else if (c === 44 /* , */) { row.push(f + s.slice(start, i)); f = ''; start = i + 1 }
    else if (c === 10 /* \n */) { lastOfRow(f + s.slice(start, i)); row = []; f = ''; start = i + 1 }
  }
  if (q) throw new Error('csv: an unterminated quoted field')
  f += s.slice(start)
  if (f !== '' || row.length) lastOfRow(f)
  return rows.filter((r) => !(r.length === 1 && r[0] === ''))
}

/** Ondo's records for one chain from the CSV text. Throws unless the whole file reads. Pure. */
export function ondoRecordsOf (csvText, chainId) {
  const column = ONDO_COLUMN[chainId]
  if (!column) throw new Error(`ondo: no column for chain ${chainId}`)
  const rows = parseCsv(String(csvText).replace(/^\uFEFF/, ''))
  if (rows.length < 2) throw new Error('ondo: the list has no rows')
  const head = rows[0].map((h) => h.trim())
  const at = (name) => head.indexOf(name)
  const kept = (r, name) => str(own(r[at(name)].trim()))
  for (const h of [...ONDO_REQUIRED, column]) if (at(h) < 0) throw new Error(`ondo: the list has no "${h}" column`)
  const out = []
  const seen = new Set()
  for (const r of rows.slice(1)) {
    if (r.length !== head.length) throw new Error(`ondo: a row of ${r.length} fields under a header of ${head.length}`)
    // Every kept field is a copy (own): a view into the file would keep the whole file with it. Copied before low(), since
    // a regular expression also holds on to the last string it matched.
    const cell = own(r[at(column)].trim())
    if (!cell) continue // the token is not deployed on this chain
    const address = low(cell)
    if (!address) throw new Error('ondo: a cell in the chain column that is not an address')
    if (seen.has(address)) throw new Error('ondo: an address listed twice')
    seen.add(address)
    out.push({
      issuer: 'ondo', chain_id: chainId, address, symbol: kept(r, 'Symbol'), name: kept(r, 'Name'), isin: kept(r, 'ISIN'),
      underlying_symbol: kept(r, 'Stock Ticker'),
      // Ondo's tokens are priced per token through a shares multiplier its list does not carry (its oracle is on Ethereum
      // and BNB Chain only): unknown here, never 1.
      multiplier: null, multiplier_pending: null, multiplier_pending_at: null,
      // The CSV reports no supply: like Robinhood, supplied: true only so code that skips unminted records reads them.
      supplied: true, supply_known: false,
      // The CSV has no pause column: unknown, never "not paused".
      paused: null,
      reference: null,
    })
  }
  return out
}

/** Ondo's tokens on one chain, from the CSV its addresses page links. Throws unless the page and the whole file read. */
export async function readOndo (fetchImpl = fetch, { chainId, onBody = null } = {}) {
  if (!Number.isInteger(chainId)) throw new Error('ondo: chainId is required')
  if (!ONDO_COLUMN[chainId]) throw new Error(`ondo: no column for chain ${chainId}`)
  const text = async (url, accept) => {
    const r = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept }, redirect: 'follow' })
    if (!r.ok) throw new Error(`${new URL(url).host}${new URL(url).pathname} answered ${r.status}`)
    const t = await r.text()
    if (t.length > ONDO_MAX_BYTES) throw new Error('ondo: body larger than expected')
    return t
  }
  const page = await text(ONDO_ADDRESSES_URL, 'text/markdown, text/plain')
  const csvUrl = ondoCsvUrlOf(page)
  if (!csvUrl) throw new Error('ondo: the addresses page links no CSV list')
  const csv = await text(csvUrl, 'text/csv, application/octet-stream')
  if (/^\s*</.test(csv)) throw new Error('ondo: the list link answered HTML, not CSV')
  if (onBody) onBody('ondo:addresses-csv', csv)
  const out = ondoRecordsOf(csv, chainId)
  // Where the list came from, for the proof: the link as read this time (not enumerable, like `pages` above).
  return Object.defineProperty(out, 'source', { value: csvUrl, enumerable: false })
}


// ── Dinari dShares ───────────────────────────────────────────────────────────────────────────────────────────────────
// Dinari publishes no keyless list of its tokens: its API (api-enterprise.sbt.dinari.com, market_data/stocks) wants an
// API key and secret. Its own statement of which tokens are dShares is on the chain: the DShareFactory, whose
// isTokenDShare(token) is the check Dinari's own order processor makes before it trades an asset. The factory per chain
// is pinned from Dinari's own release file (github.com/dinaricrypto/sbt-contracts, releases/v0.4.0/dshare_factory.json,
// "production"), never from a third party, and checked on chain (08.12: isTokenDShare of its NVDA dShare is true).
//
// The set is read from the factory's storage, not from getDShares(): that getter walks every wrapped dShare and calls
// it, and it reverts on Base (08.12). The storage is the set itself (sbt-contracts src/DShareFactory.sol, ERC-7201):
//   DShareFactoryStorage at DINARI_STORAGE_SLOT = { dShareBeacon, wrappedDShareBeacon, transferRestrictor,
//   EnumerableSet _wrappedDShares (2 slots), EnumerableSet _dShares (2 slots) }
// so the dShares' array length is at slot+5 and its i-th address at keccak256(slot+5) + i; the wrapped set's at slot+3
// and keccak256(slot+3) + i, and its length must be the same (the contract asserts it). Both sets are Dinari's tokens:
// a wrapped dShare (AAPL.dw) is an ERC-4626 vault over one dShare, traded on its own, and a list without it would leave
// it to the look-alike rules. The factory has no isTokenWrappedDShare (08.12: the call reverts on Base), so each wrapped
// one is checked by its own asset(): a dShare of the set read, each by one wrapped token.
//
// ⚠ ONE BLOCK. Every read is pinned to the chain's `finalized` block, asked once: a public RPC is several nodes, and a
//   list read across blocks is not a list. Never the head: a token added in a block a reorganisation drops is not one.
// ⚠ ALL OR NOTHING, as above: a length that is zero or not the wrapped set's, a slot that is not a clean address, an
//   address twice, a failed or missing answer in a batch, or a sample the factory itself does not call a dShare throws
//   (that last one says the storage layout is no longer the one pinned here: an upgrade, read as no list, never a short
//   one). A token's symbol or name is a label, not the list: one that does not read is null, and the list stands.
// ⚠ WHICH NODE (owner, 10.12: free nodes first). The reads go out as JSON-RPC batches, which some keyless Base nodes
//   refuse (08.12: drpc, tenderly, llamarpc, 1rpc, meowrpc did; a node that refuses is skipped, the next one reads).
//   The free nodes, each its own operator, in turn: publicnode, run by neither Dinari nor an issuer this site judges;
//   Pocket Network's gateway, 1RPC and Blast's public endpoint (10.12: eth_call answered on all three), each paced to
//   about one batch a second; last mainnet.base.org, which is Coinbase's (another issuer on this chain) and allows 25
//   calls a second, so it is paced to one batch a second. Tenderly's keyless gateway is left out (owner, 09.12). Either way the
//   factory's own isTokenDShare is asked of the result (above). The caller may name its own nodes (rpcUrls: the host's
//   STP_DINARI_RPC_BASE, a keyed node that is billed per call): tried after every free one, a reserve, and never a
//   confirmer.
// ⚠ NO REFERENCE, NO SUPPLY: every record carries reference: null and supply_known: false, like Ondo's.
export const DINARI_FACTORY = Object.freeze({ 8453: '0xbce6410a175a1c9b1a25d38d7e1a900f8393bc4d' })
export const DINARI_RELEASE_URL = 'https://github.com/dinaricrypto/sbt-contracts/blob/main/releases/v0.4.0/dshare_factory.json'
export const DINARI_EXPLORER = Object.freeze({ 8453: 'https://basescan.org/address/' })
export const DINARI_RPCS = Object.freeze({ 8453: Object.freeze([
  Object.freeze({ url: 'https://base-rpc.publicnode.com', paceMs: 250 }),
  Object.freeze({ url: 'https://base.api.pocket.network', paceMs: 1000 }),
  Object.freeze({ url: 'https://1rpc.io/base', paceMs: 1100 }),
  Object.freeze({ url: 'https://base-mainnet.public.blastapi.io', paceMs: 1000 }),
  Object.freeze({ url: 'https://mainnet.base.org', paceMs: 1100 }),
]) })
export const DINARI_STORAGE_SLOT = 0x624c7938caaf85453d1e344eb5510e0efc5d0cf6f1e8d4a400187ed89d63af00n
export const DINARI_MAX = 5000
const DINARI_BATCH = 20
const word = (n) => n.toString(16).padStart(64, '0')
const hexWord = (n) => '0x' + word(n)
// keccak256 of a 32-byte word, as a number: where a dynamic array's elements start.
const arrayBase = (slot) => BigInt('0x' + Buffer.from(keccak_256(Buffer.from(word(slot), 'hex'))).toString('hex'))
const selector = (sig) => '0x' + Buffer.from(keccak_256(Buffer.from(sig, 'utf8'))).subarray(0, 4).toString('hex')
const SEL_SYMBOL = selector('symbol()'), SEL_NAME = selector('name()'), SEL_IS_DSHARE = selector('isTokenDShare(address)'), SEL_ASSET = selector('asset()')

/** A storage word that holds an address and nothing else, as lowercase 0x…, or null. Pure. */
export function addressWord (hex) {
  const h = String(hex || '').toLowerCase()
  if (!/^0x[0-9a-f]{64}$/.test(h) || !/^0{24}$/.test(h.slice(2, 26))) return null
  const a = '0x' + h.slice(26)
  return /^0x0{40}$/.test(a) ? null : a
}
/** An ABI-encoded string return, or null when it is not one. Pure. */
export function abiString (hex) {
  const h = String(hex || '')
  if (!/^0x([0-9a-fA-F]{2})*$/.test(h) || h.length < 2 + 128) return null
  const off = Number(BigInt('0x' + h.slice(2, 66)))
  if (off !== 32) return null
  const len = Number(BigInt('0x' + h.slice(66, 130)))
  if (!(len > 0) || len > 256 || h.length < 130 + len * 2) return null
  const s = Buffer.from(h.slice(130, 130 + len * 2), 'hex').toString('utf8')
  // A label for display: printable, no control characters, and none of the invisible ones that reorder or hide text
  // (bidi controls, zero-width marks): a token writes its own name.
  return /^[\x20-\x7e\u00a0-\uffff]+$/.test(s) && !s.includes('\ufffd') && !/[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/.test(s) ? s.trim() || null : null
}
/** A dShare's symbol as a ticker: letters, digits, '.' and '-', up to 16; anything else is no symbol (null). Pure. */
export function tickerShape (s) {
  return typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9.-]{0,15}$/.test(s) ? s : null
}

/** Dinari's dShares on one chain, from its DShareFactory's storage at one finalized block, read by one node and
 *  confirmed by a node of another operator. Throws unless the whole set reads and is confirmed. paceMs, when given,
 *  replaces every node's own pause between batches (tests). */
export async function readDinari (fetchImpl = fetch, { chainId, onBody = null, rpcUrls = null, paceMs = null } = {}) {
  if (!Number.isInteger(chainId)) throw new Error('dinari: chainId is required')
  const factory = DINARI_FACTORY[chainId]
  if (!factory) throw new Error(`dinari: no factory for chain ${chainId}`)
  // A node is named in errors by a label, never its URL: the host's own node URL may carry a key, so it is "the host's
  // node #i"; a public one is its host. Its operator is its registrable domain (operatorOf): two hosts of one domain are
  //   one operator, and one never confirms the other.
  const opOf = (url) => { try { return operatorOf(new URL(url).hostname) } catch (_) { return url } }
  // The free nodes first, the host's keyed node last (owner, 10.12): it reads only when no free node gave a confirmed list.
  const nodes = [
    ...(DINARI_RPCS[chainId] || []).map(({ url, paceMs }) => ({ url, paceMs, label: new URL(url).hostname, op: opOf(url) })),
    ...(rpcUrls || []).filter(Boolean).map((url, i) => ({ url, paceMs: 250, label: `the host's node #${i + 1}`, op: opOf(url), host: true })),
  ]
  if (!nodes.length) throw new Error(`dinari: no RPC for chain ${chainId}`)
  const errors = []
  const why = (node, e) => `${node.label}: ${scrubUrls(String(e && e.message || e)).slice(0, 160)}`
  for (const node of nodes) {
    let out
    try {
      out = await readDinariFrom(fetchImpl, node.url, { chainId, factory, onBody, paceMs: paceMs ?? node.paceMs })
    } catch (e) { errors.push(why(node, e)); continue }
    // ⚠ TWO OPERATORS. One node decides nothing: a node of another operator must give, at the same block, the same
    //   lengths, isTokenDShare of every dShare and the same wrapped set, or there is no list (stale, "cannot tell"). A
    //   node that disagrees ends the read at once; one that does not answer passes the question to the next. It reads
    //   the labels too, and a label the two read differently is null.
    // ⚠ A PUBLIC NODE CONFIRMS. The host's own node (STP_DINARI_RPC_BASE, a keyed dRPC node) may read, never confirm: the
    //   confirmation is always a free node (DINARI_RPCS) of another operator than the reader, so a list read at
    //   publicnode is confirmed by Pocket, 1RPC, Blast or base.org, never by drpc.org.
    const confirmers = nodes.filter((x) => !x.host && x.op !== node.op)
    for (const c of confirmers) {
      try {
        const theirs = await confirmDinariAt(fetchImpl, c.url, { chainId, factory, at: out.blockHex, dShares: out.dShares, wrapped: out.wrapped, paceMs: paceMs ?? c.paceMs })
        // A label is a token's own text, read by one node: shown only where the second node read the same, else null.
        for (const r of out) {
          const t = theirs.get(r.address)
          if (!t || t.symbol !== r.symbol) r.symbol = null
          if (!t || t.name !== r.name) r.name = null
        }
        // Who read and who confirmed, by operator name only (never a URL: the host's node may carry a key), for /status.
        Object.defineProperty(out, 'confirmed_by', { value: c.op, enumerable: false, writable: true })
        return out
      } catch (e) {
        if (e && e.disagrees) throw new Error(`dinari: ${node.label} and ${c.label} disagree (${scrubUrls(e.message).slice(0, 160)})`)
        errors.push('confirm ' + why(c, e))
      }
    }
    // Not confirmed (the others down, or this node behind them): the next node reads, never this list on its own word.
    errors.push(`${node.label} read the list and no node of another operator confirmed it`)
  }
  throw new Error(`dinari: no RPC gave a confirmed list (${errors.join('; ')})`)
}

/**
 * The cheap change check (owner, 10.12): the lengths of the factory's two arrays, dShares (slot + 5) and wrapped dShares
 * (slot + 3), at one finalized block, by the first node that answers: the free ones in turn, the host's own last.
 * No confirmation: it never makes a list, it only says whether the confirmed list read before still has the same
 * lengths (apps/stocks-co-issuers.mjs decides what that renews). Throws when no node answers both.
 * A node that is stuck or behind is passed over, and the next one asked (outside audit, 10.12): its finalized block
 * below minBlock (the last read or check), or that block's time (from the same answer) more than maxLagS before the
 * clock. One node is never taken at its word about a time it cannot show.
 * @returns {Promise<{ dShares: number, wrapped: number, block: number, time: number }>} time: the block's, in ms
 */
export async function readDinariLengths (fetchImpl = fetch, { chainId, rpcUrls = null, minBlock = null, maxLagS = null, now = Date.now } = {}) {
  if (!Number.isInteger(chainId)) throw new Error('dinari: chainId is required')
  const factory = DINARI_FACTORY[chainId]
  if (!factory) throw new Error(`dinari: no factory for chain ${chainId}`)
  const nodes = [
    ...(DINARI_RPCS[chainId] || []).map(({ url }) => ({ url, label: new URL(url).hostname })),
    ...(rpcUrls || []).filter(Boolean).map((url, i) => ({ url, label: `the host's node #${i + 1}` })),
  ]
  const errors = []
  for (const node of nodes) {
    try {
      const batch = batcher(fetchImpl, node.url, 0)
      const [cid, fin] = await batch([['eth_chainId', []], ['eth_getBlockByNumber', ['finalized', false]]])
      chainIdOk(cid, chainId)
      const at = fin.result && fin.result.number, ts = fin.result && fin.result.timestamp
      if (fin.error || !/^0x[0-9a-f]+$/i.test(String(at || ''))) throw new Error('no finalized block')
      if (!/^0x[0-9a-f]+$/i.test(String(ts || ''))) throw new Error('no time on its finalized block')
      const block = Number(BigInt(at)), time = Number(BigInt(ts)) * 1000
      if (Number.isInteger(minBlock) && block < minBlock) throw new Error('its finalized block is behind the last read or check')
      if (Number.isFinite(maxLagS) && now() - time > maxLagS * 1000) throw new Error('its finalized block is too old: a stuck or lagging node')
      const [lenD, lenW] = await batch([['eth_getStorageAt', [factory, hexWord(DINARI_STORAGE_SLOT + 5n), at]], ['eth_getStorageAt', [factory, hexWord(DINARI_STORAGE_SLOT + 3n), at]]])
      const n = BigInt(okResult(lenD, 'dShares length')), nw = BigInt(okResult(lenW, 'wrapped length'))
      if (n > BigInt(DINARI_MAX) || nw > BigInt(DINARI_MAX)) throw new Error('a length past any list read here')
      return { dShares: Number(n), wrapped: Number(nw), block, time }
    } catch (e) { errors.push(`${node.label}: ${scrubUrls(String(e && e.message || e)).slice(0, 160)}`) }
  }
  throw new Error(`dinari: no RPC gave the factory's lengths (${errors.join('; ')})`)
}

/** Domains of one operator, by the name it is counted under: dRPC's keyed nodes (drpc.live) and its public ones
 *  (drpc.org) are one operator, and one never confirms the other. scripts/stocks/rpc-operators.mjs counts by this. */
export const OPERATOR_ALIASES = Object.freeze({ 'drpc.live': 'drpc.org' })

/** Who runs a host, as its registrable domain: base-rpc.publicnode.com and base.publicnode.com are one (publicnode.com);
 *  a two-letter country domain under co, com, net, org, ac, gov or edu keeps three labels (node.example.co.uk →
 *  example.co.uk); an IP address is itself; an alias above is resolved. Lower case. Pure. */
export function operatorOf (host) {
  const h = String(host || '').toLowerCase().replace(/\.$/, '')
  if (/^[0-9.]+$/.test(h) || h.includes(':')) return h
  const p = h.split('.')
  if (p.length <= 2) return OPERATOR_ALIASES[h] || h
  const [sld, tld] = p.slice(-2)
  const reg = tld.length === 2 && /^(co|com|net|org|ac|gov|edu)$/.test(sld) ? p.slice(-3).join('.') : p.slice(-2).join('.')
  return OPERATOR_ALIASES[reg] || reg
}

/** Text with every URL in it replaced: a fetch error may quote the URL it failed on. Pure. */
export function scrubUrls (s) {
  return String(s).replace(/[a-z][a-z0-9+.-]*:\/\/[^\s)'"]+/gi, '<url>')
}

// How long one node may take for the whole read (labels included) or the whole confirmation: a node that answers each
// batch just inside its timeout must not hold the read for an hour.
export const DINARI_NODE_DEADLINE_MS = 180_000
// How far the second node's finalized block may be ahead of the one read, in blocks (Base: two seconds a block, so
// twenty minutes). The reading node names the block; a node that lags (a cache, a stuck replica: 08.12, one of
// publicnode's backends answered a finalized block about an hour old) would have the second node confirm an old list
// honestly, and a dShare created since would be read as not Dinari's. So a reader behind is not confirmed and the next
// node reads. A second node behind the reader is no harm: it is asked of the reader's newer block, and answers or fails.
export const DINARI_BLOCK_SKEW = 600

// One JSON-RPC batch; every answer must be there, by id. Paced: public nodes count batch items.
function batcher (fetchImpl, url, paceMs) {
  let first = true
  const deadline = Date.now() + DINARI_NODE_DEADLINE_MS
  return async (calls) => {
    if (!first && paceMs > 0) await new Promise((r) => setTimeout(r, paceMs))
    first = false
    if (Date.now() > deadline) throw new Error('the node took too long')
    const r = await fetchImpl(url, { method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(calls.map(([method, params], id) => ({ jsonrpc: '2.0', id, method, params }))) })
    if (!r.ok) throw new Error(`answered ${r.status}`)
    const j = await cappedJson(r, RPC_MAX_BYTES, 'a batch')
    if (!Array.isArray(j)) throw new Error('a batch answered with no list')
    const byId = new Map(j.map((x) => [x && x.id, x]))
    return calls.map((_, id) => {
      const x = byId.get(id)
      if (!x) throw new Error('a batch answer is missing')
      return x
    })
  }
}
const okResult = (x, what) => { if (x.error || typeof x.result !== 'string') throw new Error(`${what}: ${x.error ? String(x.error.message || 'error').slice(0, 80) : 'no result'}`); return x.result }
const chainIdOk = (x, chainId) => { const c = okResult(x, 'chain id'); if (!/^0x[0-9a-f]+$/i.test(c) || Number(BigInt(c)) !== chainId) throw new Error(`the node is on chain ${c}, not ${chainId}`) }

/** A second node's word on a list read elsewhere: its chain, both lengths, isTokenDShare of every dShare and the wrapped
 *  set's slots, all at the block the list was read at; and its own reading of every label (address → { symbol, name }).
 *  Throws; an error with disagrees: true when the node answered and the answer differs. */
async function confirmDinariAt (fetchImpl, url, { chainId, factory, at, dShares, wrapped, paceMs }) {
  const batch = batcher(fetchImpl, url, paceMs)
  const slot = DINARI_STORAGE_SLOT
  const [cid, fin, lenD, lenW] = await batch([['eth_chainId', []], ['eth_getBlockByNumber', ['finalized', false]], ['eth_getStorageAt', [factory, hexWord(slot + 5n), at]], ['eth_getStorageAt', [factory, hexWord(slot + 3n), at]]])
  chainIdOk(cid, chainId)
  const differ = (msg) => Object.assign(new Error(msg), { disagrees: true })
  const mine = fin.result && fin.result.number
  if (fin.error || !/^0x[0-9a-f]+$/i.test(String(mine || ''))) throw new Error('no finalized block')
  const skew = Number(BigInt(mine) - BigInt(at))
  if (skew > DINARI_BLOCK_SKEW) throw new Error(`its finalized block is ${skew} blocks past the one read: the reader lags`)
  const n = Number(BigInt(okResult(lenD, 'dShares length'))), nw = Number(BigInt(okResult(lenW, 'wrapped length')))
  if (n !== dShares.length || nw !== wrapped.length) throw differ(`it holds ${n} dShares and ${nw} wrapped at the same block`)
  for (let i = 0; i < dShares.length; i += DINARI_BATCH) {
    const part = await batch(dShares.slice(i, i + DINARI_BATCH).map((a) => ['eth_call', [{ to: factory, data: SEL_IS_DSHARE + a.slice(2).padStart(64, '0') }, at]]))
    for (const x of part) if (BigInt(okResult(x, 'isTokenDShare')) !== 1n) throw differ('the factory there does not call a read address a dShare')
  }
  // Its own dShare slots, compared one by one, as the wrapped set's are: a reader's list of the same size whose every
  // address the factory calls a dShare is still not the set unless the slots say so (outside review, 09.12).
  const theirDShares = await readSet(batch, factory, slot + 5n, n, at, 'a dShare slot')
  if (theirDShares.some((a, i) => a !== dShares[i])) throw differ('its dShare set is not the one read')
  const theirWrapped = await readSet(batch, factory, slot + 3n, nw, at, 'a wrapped dShare slot')
  if (theirWrapped.some((a, i) => a !== wrapped[i])) throw differ('its wrapped set is not the one read')
  return readLabels(batch, [...dShares, ...wrapped], at)
}

// One storage array of the factory at one block: n addresses, each a clean one.
async function readSet (batch, factory, lenSlot, n, at, what) {
  const base = arrayBase(lenSlot)
  const out = []
  for (let i = 0; i < n; i += DINARI_BATCH) {
    const part = await batch(Array.from({ length: Math.min(DINARI_BATCH, n - i) }, (_, k) => ['eth_getStorageAt', [factory, hexWord(base + BigInt(i + k)), at]]))
    for (const x of part) {
      const a = addressWord(okResult(x, what))
      if (!a) throw new Error(`${what} that is not an address`)
      out.push(a)
    }
  }
  return out
}

// Labels: symbol and name, per token, at one block. A label that does not read is null.
async function readLabels (batch, addresses, at) {
  const labels = new Map()
  for (let i = 0; i < addresses.length; i += DINARI_BATCH / 2) {
    const chunk = addresses.slice(i, i + DINARI_BATCH / 2)
    const part = await batch(chunk.flatMap((a) => [['eth_call', [{ to: a, data: SEL_SYMBOL }, at]], ['eth_call', [{ to: a, data: SEL_NAME }, at]]]))
    chunk.forEach((a, k) => labels.set(a, { symbol: part[2 * k].error ? null : tickerShape(abiString(part[2 * k].result)), name: part[2 * k + 1].error ? null : abiString(part[2 * k + 1].result) }))
  }
  return labels
}

async function readDinariFrom (fetchImpl, url, { chainId, factory, onBody, paceMs }) {
  const batch = batcher(fetchImpl, url, paceMs)
  const ok = okResult

  const [cid, fin] = await batch([['eth_chainId', []], ['eth_getBlockByNumber', ['finalized', false]]])
  chainIdOk(cid, chainId)
  const blockHex = fin.result && fin.result.number
  if (fin.error || !/^0x[0-9a-f]+$/i.test(String(blockHex || ''))) throw new Error('no finalized block')
  const at = String(blockHex)
  const slot = DINARI_STORAGE_SLOT
  const [lenD, lenW] = await batch([['eth_getStorageAt', [factory, hexWord(slot + 5n), at]], ['eth_getStorageAt', [factory, hexWord(slot + 3n), at]]])
  const n = Number(BigInt(ok(lenD, 'dShares length'))), nw = Number(BigInt(ok(lenW, 'wrapped length')))
  if (!(n > 0) || n > DINARI_MAX) throw new Error(`the factory holds ${n} dShares`)
  if (n !== nw) throw new Error(`the factory holds ${n} dShares and ${nw} wrapped dShares: not the layout pinned here`)
  const addresses = await readSet(batch, factory, slot + 5n, n, at, 'a dShare slot')
  const wrapped = await readSet(batch, factory, slot + 3n, nw, at, 'a wrapped dShare slot')
  if (new Set([...addresses, ...wrapped]).size !== addresses.length + wrapped.length) throw new Error('an address listed twice')
  // The factory itself must call the first, middle and last of them a dShare: else the slots are not the set.
  const sample = [...new Set([0, n >> 1, n - 1])].map((i) => addresses[i])
  const checks = await batch(sample.map((a) => ['eth_call', [{ to: factory, data: SEL_IS_DSHARE + a.slice(2).padStart(64, '0') }, at]]))
  for (const x of checks) if (BigInt(ok(x, 'isTokenDShare')) !== 1n) throw new Error('the factory does not call a read dShare a dShare: the storage layout is not the one pinned here')
  // Every wrapped dShare wraps a dShare of the set, each its own: else the wrapped slots are not the wrapped set.
  const dSet = new Set(addresses), wrapsOf = new Set()
  for (let i = 0; i < wrapped.length; i += DINARI_BATCH) {
    const part = await batch(wrapped.slice(i, i + DINARI_BATCH).map((a) => ['eth_call', [{ to: a, data: SEL_ASSET }, at]]))
    for (const x of part) {
      const u = addressWord(ok(x, 'asset'))
      if (!u || !dSet.has(u) || wrapsOf.has(u)) throw new Error('a wrapped dShare that does not wrap a dShare of the set, or two that wrap one: the storage layout is not the one pinned here')
      wrapsOf.add(u)
    }
  }
  const labels = await readLabels(batch, [...addresses, ...wrapped], at)
  if (onBody) onBody('dinari:factory-storage', { factory, block: at, addresses, wrapped })
  const out = [...addresses, ...wrapped].map((address) => ({
    issuer: 'dinari', chain_id: chainId, address, symbol: labels.get(address).symbol, name: labels.get(address).name, isin: null,
    // A dShare is one share per token (Dinari's docs, "What are dShares"); the factory says nothing of a multiplier, so
    // none is claimed here.
    multiplier: null, multiplier_pending: null, multiplier_pending_at: null,
    supplied: true, supply_known: false,
    // The factory publishes no pause state per dShare: unknown, never "not paused".
    paused: null,
    reference: null,
  }))
  // Where the list came from, for the proof: the factory on an explorer (not enumerable, like Ondo's `source`).
  Object.defineProperty(out, 'source', { value: (DINARI_EXPLORER[chainId] || 'https://basescan.org/address/') + factory })
  Object.defineProperty(out, 'blockHex', { value: at })
  Object.defineProperty(out, 'dShares', { value: addresses })
  Object.defineProperty(out, 'wrapped', { value: wrapped })
  return Object.defineProperty(out, 'block', { value: Number(BigInt(at)) })
}
