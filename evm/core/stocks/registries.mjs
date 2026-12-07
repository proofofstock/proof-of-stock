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
// ⚠ ABSENT IS NOT ZERO. Coinbase omits default-valued fields (no `total_supply` means none minted, no `nav_price`
// means no feed). Every number here is null when the field is absent, never 0.

export const COINBASE_URL = 'https://api.coinbase.com/v1/tokenized-stocks'
export const ROBINHOOD_ASSETS_URL = 'https://api.robinhood.com/rhj/assets'
export const ROBINHOOD_PRICES_URL = 'https://api.robinhood.com/rhj/prices'
const MAX_PAGES = 50
const TIMEOUT_MS = 20_000

const num = (v) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null }
const low = (s) => (typeof s === 'string' && /^0x[0-9a-fA-F]{40}$/.test(s) ? s.toLowerCase() : null)
const str = (s) => (typeof s === 'string' && s ? s : null)
const iso = (s) => { const t = Date.parse(s); return Number.isFinite(t) ? new Date(t).toISOString() : null }

async function getJson (fetchImpl, url) {
  const r = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } })
  if (!r.ok) throw new Error(`${new URL(url).host}${new URL(url).pathname} answered ${r.status}`)
  return r.json()
}

/**
 * Whether a listed token is minted on its chain, as far as the issuer SAYS: true or false from Coinbase's total_supply,
 * null for Robinhood, whose API reports no supply (its records carry supplied: true only so the recorder reads them;
 * canonicalRegistry keeps that field, so registry_hash does not move). The one place this is decided.
 */
export const mintedOf = (r) => (!r ? null : r.issuer === 'robinhood' || r.supply_known === false ? null : r.supplied !== false)

/** Coinbase tokenized stocks (on Base). Throws unless every page was read. */
export async function readCoinbase (fetchImpl = fetch, { chainId, onBody = null } = {}) {
  if (!Number.isInteger(chainId)) throw new Error('coinbase: chainId is required')
  const out = []
  let token = null
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = COINBASE_URL + '?page_size=500' + (token ? '&page_token=' + encodeURIComponent(token) : '')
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
        paused: Array.isArray(t.paused_features) && t.paused_features.length > 0 ? t.paused_features.map(String) : [],
        reference: { kind: 'nav_total_return', price_usd: nav, bid: null, ask: null, updated_at: iso(t.nav_price_updated_at), halted: null },
      })
    }
    token = str(body.next_page_token)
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
      // Not read: Robinhood reports no supply. true keeps the recorder reading the token; supply_known says it means nothing.
      supplied: true, supply_known: false,
      paused: a.status && a.status !== 'ASSET_STATUS_ACTIVE' ? [String(a.status)] : [],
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

/** RFC 4180 CSV into rows of strings. Pure. Quoted fields may hold commas, quotes ("") and newlines. */
export function parseCsv (text) {
  const rows = []
  let row = [], f = '', q = false
  const s = String(text)
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++ } else q = false } else f += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(f); f = '' }
    else if (c === '\n') { row.push(f.endsWith('\r') ? f.slice(0, -1) : f); rows.push(row); row = []; f = '' }
    else f += c
  }
  if (q) throw new Error('csv: an unterminated quoted field')
  if (f !== '' || row.length) { row.push(f.endsWith('\r') ? f.slice(0, -1) : f); rows.push(row) }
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
  for (const h of [...ONDO_REQUIRED, column]) if (at(h) < 0) throw new Error(`ondo: the list has no "${h}" column`)
  const out = []
  const seen = new Set()
  for (const r of rows.slice(1)) {
    if (r.length !== head.length) throw new Error(`ondo: a row of ${r.length} fields under a header of ${head.length}`)
    const cell = r[at(column)].trim()
    if (!cell) continue // the token is not deployed on this chain
    const address = low(cell)
    if (!address) throw new Error('ondo: a cell in the chain column that is not an address')
    if (seen.has(address)) throw new Error('ondo: an address listed twice')
    seen.add(address)
    out.push({
      issuer: 'ondo', chain_id: chainId, address, symbol: str(r[at('Symbol')].trim()), name: str(r[at('Name')].trim()), isin: str(r[at('ISIN')].trim()),
      underlying_symbol: str(r[at('Stock Ticker')].trim()),
      // Ondo's tokens are priced per token through a shares multiplier its list does not carry (its oracle is on Ethereum
      // and BNB Chain only): unknown here, never 1.
      multiplier: null, multiplier_pending: null, multiplier_pending_at: null,
      // The CSV reports no supply: like Robinhood, supplied: true only so code that skips unminted records reads them.
      supplied: true, supply_known: false,
      paused: [],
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
