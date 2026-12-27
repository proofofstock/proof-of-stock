// @proofofstock/guard: a pre-trade check for agents that buy tokenized stocks on Base or Robinhood Chain.
//
// Before an agent swaps into a token that claims to be a stock, it asks proofofstock.com whether that exact contract is
// on the issuer's own registry (Coinbase on Base, Robinhood on Robinhood Chain). The guard turns the answer into a
// decision the agent can act on: buy, refuse, or refuse and use the issuer-listed address instead.
//
// ⚠ IT NEVER TRADES. It reads public endpoints (GET /verify) and returns a decision; the swap is the agent's own.
// ⚠ IT FAILS CLOSED. If the registry cannot be read, the answer is "unknown" and the default is not to buy. A guard that
// lets a trade through because it could not look is no guard. `failOpen: true` changes that, on the caller's word.
// ⚠ NO EVIDENCE, NO BUY. A listed answer must carry the issuer list it was decided against (`list_proof`), not stale,
// read within `maxRegistryAgeS`; otherwise it is "unknown".
// ⚠ IT DOES NOT TAKE OUR WORD FOR IT (0.3.0, owner 25.11: the server is the one point every verdict passes through). A
// "listed" answer is believed only if (1) on Base, the address has the form every Coinbase stock token has
// (ISSUER_ADDRESS_PREFIX, pinned here, never read from an answer), and (2) by default, the issuer's own list, read by
// the guard itself, has the address. The issuer is chosen by the chain, never by the answer. A proofofstock.com that
// was broken into can then still refuse a buy, but cannot make one: anything that does not match is "unknown".
// In a browser the issuers' APIs cannot be read (they send no CORS headers), so there crossCheck defaults to off and
// the prefix is the check that stands.
// ⚠ "NOT LISTED" IS NOT "FAKE". A token outside these two registries may be another issuer's genuine token. The guard
// refuses it by default because it cannot vouch for it, and says so in those words.
// ⚠ BAD INPUT IS A REFUSAL, NOT A THROW. beforeBuy never throws: a malformed address or chain is decision invalid_input.
// ⚠ A REFUSAL IS CHECKED TOO (0.4.2, outside audit 08.12). use_instead is the one address the guard hands an agent to
// buy instead, so it is held to what a buy is held to: a well-formed address, the issuer's form on Base, and on the
// issuer's own list as the guard read it itself; otherwise null. And no text of an answer reaches `reason` unless it
// has the shape of what it claims to be (a ticker, an issuer's name, a chain): a reason is read by a model, so a
// server that was broken into must not be able to write into it.
//
// ⚠ ON BASE IT READS THE CHAIN ITSELF (0.5.0, owner 08.12). Before it allows a buy, it reads the token's own pause,
// isPaused(feature) for TRANSFER, MINT and BURN, and Base's sequencer uptime feed (Chainlink), at the latest block of a
// Base RPC (`rpcUrl`). A paused token is decision `paused`, never bought, whatever failOpen says. A sequencer that is not
// known to be up (down, back less than an hour ago, unread, or a chain that could not be read or whose head is not
// current) is `unknown` and never bought either, whatever failOpen says: that is no price, not an outage of a check
// (pre-merge audit, 09.12). A pause that could not be read, with the sequencer up, is `unknown`, and failOpen decides.
// `chainCheck: false` turns the read off; the decision then says nothing of a pause or the sequencer.
//
// ⚠ ON ROBINHOOD CHAIN IT READS THE ISSUER AND THE TOKEN (0.7.0, sourceless-checks audit 15.12). Before it allows a buy
// it reads Robinhood's own asset list (the asset's status and pending multiplier), Robinhood's price list (the share's
// isTradingHalt), and the token's own paused() at the latest block of a Robinhood Chain RPC (`robinhoodRpcUrl`). A
// halt, an asset that is not active, a pending multiplier or paused() true is decision `paused`, never bought, whatever
// failOpen says. A head that is not current (or a chain that could not be read) is `unknown` and never bought either:
// no price is current. One of the four that could not be read is `unknown`, and failOpen decides, as a pause that could
// not be read on Base. In a browser Robinhood's APIs send no CORS headers: the issuer's side is not read there, so a
// Robinhood buy from a page is `unknown` unless failOpen is set.
//
// No dependencies; Node 20.19+ (ESM, also loadable with require()) or any runtime with fetch and WebCrypto.

export const VERSION = '0.7.2'
export const DEFAULT_ENDPOINT = 'https://proofofstock.com'
export const MAX_BATCH = 50
const ADDRESS = /^0x[0-9a-fA-F]{40}$/
/** A ticker as the issuers write them (NVDAc, BRK.B, TSLA): the only shape a symbol from an answer is repeated in. */
export const SYMBOL = /^[A-Za-z0-9.]{1,16}$/
// An issuer's id (coinbase, ondo) and a registry checked (coinbase:base).
const ISSUER_ID = /^[a-z][a-z0-9_-]{0,31}$/
const REGISTRY_ID = /^[a-z][a-z0-9_-]{0,31}:[a-z][a-z0-9_-]{0,31}$/
// A server's reason for no verdict (factory_conflict, not_listed_now): repeated only in this shape.
const REASON_ID = /^[a-z][a-z0-9_]{0,63}$/
const CHAINS = new Set(['base', 'robinhood'])
const CHAIN_ID = Object.freeze({ base: 8453, robinhood: 4663 })
/** Whose list decides on each chain: by the chain, never by what an answer says. */
export const ISSUER_OF = Object.freeze({ base: 'coinbase', robinhood: 'robinhood' })
/**
 * The start every issuer token address has on that chain. Coinbase creates its stock tokens at 0xb2 followed by twenty
 * zero hex digits; a contract of one's own at such an address takes about 2^88 tries. Robinhood's addresses share no
 * start, so it has none. Pinned: if Coinbase changes its scheme, every new token is "unknown" until this is updated.
 */
export const ISSUER_ADDRESS_PREFIX = Object.freeze({ base: '0xb200000000000000000000' })
/** How long the guard keeps an issuer list it read itself: one read per batch, not one per token. */
export const ISSUER_LIST_TTL_MS = 60_000
/** How long a failed read of an issuer's list is kept: a batch of 50 asks once, not 50 times (outside review, 25.11). */
export const ISSUER_FAIL_TTL_MS = 15_000
/** The server's reasons for no verdict that mean the chain contradicts the issuer's list: never bought, failOpen or not. */
// A Set nobody can change: Object.freeze does not freeze a Set's entries, and an importer that cleared it would let
// failOpen buy a contradicted listing (outside review, 12.12).
// Frozen: a caller who empties this Set must not turn a contradicted check into a fail-open.
const frozenSet = (items) => {
  const s = new Set(items)
  for (const m of ['add', 'delete', 'clear']) Object.defineProperty(s, m, { value: () => { throw new TypeError('CONTRADICTED is read-only') } })
  return Object.freeze(s)
}
export const CONTRADICTED = frozenSet(['factory_conflict', 'issuer_prefix_mismatch'])
/**
 * The server's reasons for no verdict that mean a new listing is still in its hold (threat review, 11.12): too new,
 * one of an unusual batch held for the owner, or not yet confirmed on the chain. An answer, not an outage: never bought,
 * failOpen or not. A genuine listing leaves the hold by itself.
 */
export const NEW_LISTING_HELD = frozenSet(['newly_listed', 'listing_burst', 'chain_unconfirmed'])
/** Pages of an issuer's list the guard follows (Coinbase pages at 500), as the server's reader does. */
export const ISSUER_MAX_PAGES = 5
/** Base's public RPC, the default for the guard's own read of the chain (it answers browsers too). */
export const BASE_RPC = 'https://mainnet.base.org'
/** isPaused(uint8) on a Coinbase B20 token; the features in their enum order (docs.base.org, B20 roles and pause). */
export const IS_PAUSED = '0xbc61e733'
export const PAUSE_FEATURES = Object.freeze(['TRANSFER', 'MINT', 'BURN', 'SEIZE'])
/** The features whose pause refuses a buy: TRANSFER (the swap reverts), MINT and BURN (a corporate action). */
export const PAUSE_REFUSES = Object.freeze(['TRANSFER', 'MINT', 'BURN'])
/** Chainlink's L2 sequencer uptime feed on Base, and the hour after it comes back up in which nothing is bought. */
export const SEQUENCER_FEED = '0xbcf85224fc0756b9fa45aa7892530b47e10b6433'
export const SEQUENCER_GRACE_S = 3600
/** A latest block older than this: the head has stopped (the sequencer, or the RPC), and the chain says nothing current. */
export const HEAD_STALE_S = 120
/** How many times a batch is asked when the node says it has not seen the block a call names yet (the first ask included). */
export const RPC_NOT_SEEN_ATTEMPTS = 3
/** Robinhood Chain's public RPC, the default for the guard's own read of paused() there, and its chain id (4663). */
export const ROBINHOOD_RPC = 'https://rpc.mainnet.chain.robinhood.com'
const ROBINHOOD_CHAIN_HEX = '0x1237'
/** paused() (OpenZeppelin Pausable): Robinhood's stock tokens answer one word, 0 or 1. */
export const PAUSED = '0x5c975abb'
/** Robinhood's own lists: the assets (status, multipliers, deployments) and the share quotes (isTradingHalt). */
export const ROBINHOOD_ASSETS = 'https://api.robinhood.com/rhj/assets'
export const ROBINHOOD_PRICES = 'https://api.robinhood.com/rhj/prices'
/** The one asset status under which a Robinhood token is bought; any other (or none) is not active. */
export const ROBINHOOD_ACTIVE = 'ASSET_STATUS_ACTIVE'
/** A Robinhood list dated further than this from the guard's clock (its HTTP Date, or the quote's generatedAt) is not read: 300 s. */
export const ROBINHOOD_LIST_MAX_AGE_S = 300
/** The most bytes of any one answer the guard reads (an issuer's list, proofofstock.com, the RPC): 8 MiB. */
export const MAX_BODY_BYTES = 8 * 1024 * 1024
/**
 * An answer's JSON, read up to MAX_BODY_BYTES: a larger one throws instead of filling memory (pre-merge audit, 09.12).
 * A declared Content-Length over the cap is refused before reading; a streamed body is counted as it comes. A response
 * with no stream (a test's fake) is read with its own json().
 */
export async function readJsonCapped (r, max = MAX_BODY_BYTES) {
  const len = r && r.headers && typeof r.headers.get === 'function' ? Number(r.headers.get('content-length')) : NaN
  if (Number.isFinite(len) && len > max) throw new Error(`answer larger than ${max} bytes`)
  const reader = r && r.body && typeof r.body.getReader === 'function' ? r.body.getReader() : null
  if (!reader) return r.json()
  const chunks = []
  let n = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    n += value.byteLength
    if (n > max) { try { await reader.cancel() } catch (_) {} throw new Error(`answer larger than ${max} bytes`) }
    chunks.push(value)
  }
  const all = new Uint8Array(n)
  let at = 0
  for (const c of chunks) { all.set(c, at); at += c.byteLength }
  return JSON.parse(new TextDecoder().decode(all))
}
/**
 * Every request the guard makes: never answered from a cache (a browser's or a Service Worker's), whose copy of a
 * listed answer would look as fresh as the day it was made, and never redirected, so an answer comes from the host asked
 * (outside review, 12.12).
 */
export const FETCH_FRESH = Object.freeze({ cache: 'no-store', redirect: 'error' })
// A page, or a Web Worker or Service Worker: the issuers' APIs send no CORS headers to any of them (outside review, 25.11).
const IN_BROWSER = (typeof globalThis.window !== 'undefined' && typeof globalThis.document !== 'undefined') || typeof globalThis.WorkerGlobalScope !== 'undefined'

// The issuers' lists, read the way proofofstock.com reads them (evm/core/stocks/list-proof.mjs): the same addresses,
// lowercase, sorted bytewise, one per line, each line ending in "\n", hashed with SHA-256. A test in the repository holds
// the two in step on one fixture.
const ISSUER_LISTS = Object.freeze({
  coinbase: { url: 'https://api.coinbase.com/v1/tokenized-stocks?page_size=500', addresses: (b) => (Array.isArray(b?.tokens) && !b.next_page_token ? b.tokens.map((t) => t.contract_address) : null),
    // Followed page by page by readIssuerList; checkListProof keeps the one-page recipe the proof's `reproduce` names.
    page: (b) => (Array.isArray(b?.tokens) ? { addresses: b.tokens.map((t) => t.contract_address), symbols: b.tokens.map((t) => [t.contract_address, t.symbol]), navs: b.tokens.map((t) => [t.contract_address, t.nav_price]), next: b.next_page_token ? String(b.next_page_token) : null } : null),
    pageUrl: (token) => 'https://api.coinbase.com/v1/tokenized-stocks?page_size=500&page_token=' + encodeURIComponent(token) },
  robinhood: { url: 'https://api.robinhood.com/rhj/assets', addresses: (b) => (Array.isArray(b?.assets) ? b.assets.map((a) => (Array.isArray(a.deployments) ? a.deployments : []).find((d) => String(d.chainId) === String(CHAIN_ID.robinhood))?.contractAddress).filter((x) => x != null) : null),
    symbols: (b) => (Array.isArray(b?.assets) ? b.assets.map((a) => [(Array.isArray(a.deployments) ? a.deployments : []).find((d) => String(d.chainId) === String(CHAIN_ID.robinhood))?.contractAddress, a.tokenSymbol]).filter((x) => x[0] != null) : []) },
})

/** SHA-256 hex of the addresses as proofofstock.com hashes them (list_proof.addresses_sha256). */
export async function addressesSha256 (addresses) {
  const text = addresses.map((a) => String(a).toLowerCase()).sort().map((a) => a + '\n').join('')
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('')
}

/**
 * The issuer's list as the guard reads it itself: { list: Set of lowercase addresses, sha, symbols } or { list: null }.
 * `symbols` maps each address to the symbol the issuer gives it (only one in the shape of a ticker): the guard checks the
 * answer's symbol against it, so a site that calls one listed stock another cannot make a buy (outside audit, 08.12).
 * Never throws.
 */
export async function readIssuerList (issuer, { fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {}, seen = {}) {
  const recipe = ISSUER_LISTS[issuer]
  if (!recipe) return { list: null, sha: null, symbols: null }
  const get = async (url) => {
    const r = await fetchImpl(url, { ...FETCH_FRESH, signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json', 'user-agent': `proofofstock-guard/${VERSION}` } })
    // A 429 is remembered, so a refusal can say the issuer throttled us rather than that its list is gone.
    if (r.status === 429) seen.throttled = true
    return r.status === 200 ? readJsonCapped(r) : null
  }
  try {
    let addrs
    const pairs = [], navPairs = []
    if (recipe.page) {
      // A list longer than a page is followed, up to ISSUER_MAX_PAGES; more than that is no list, never half of one.
      addrs = []
      let url = recipe.url
      for (let i = 0; ; i++) {
        const pg = recipe.page(await get(url))
        if (!pg) return { list: null, sha: null, symbols: null }
        addrs.push(...pg.addresses)
        pairs.push(...(pg.symbols || []))
        navPairs.push(...(pg.navs || []))
        if (!pg.next) break
        if (i + 1 >= ISSUER_MAX_PAGES) return { list: null, sha: null, symbols: null }
        url = recipe.pageUrl(pg.next)
      }
    } else {
      const body = await get(recipe.url)
      addrs = recipe.addresses(body)
      if (recipe.symbols) pairs.push(...recipe.symbols(body))
    }
    if (!addrs || !addrs.length) return { list: null, sha: null, symbols: null }
    const symbols = new Map()
    for (const [a, sym] of pairs) if (typeof sym === 'string' && SYMBOL.test(sym)) symbols.set(String(a).toLowerCase(), sym)
    // The issuer's own price per token where it publishes one (Coinbase's nav_price, a Chainlink total-return NAV): a
    // number above zero, or nothing. Absent is not zero (outside audit, 08.12: the price a swap is held to, read from
    // the issuer and not from our answer).
    const navs = new Map()
    for (const [a, v] of navPairs) { const n = typeof v === 'string' && /^\d{1,12}(\.\d{1,18})?$/.test(v) ? Number(v) : typeof v === 'number' ? v : NaN; if (Number.isFinite(n) && n > 0) navs.set(String(a).toLowerCase(), n) }
    return { list: new Set(addrs.map((a) => String(a).toLowerCase())), sha: await addressesSha256(addrs), symbols, navs }
  } catch (_) { return { list: null, sha: null, symbols: null } }
}

/**
 * Check a list_proof against the issuer itself: read the issuer's list now, hash it, and say whether it is the list the
 * verdict used, and whether `address` is on it. Never throws.
 * @returns {Promise<{ status: 'match'|'list_changed'|'issuer_unavailable'|'no_recipe', address_in_issuer_list: boolean|null, issuer_sha256: string|null }>}
 */
export async function checkListProof (proof, { address = null, fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {}) {
  const recipe = proof && ISSUER_LISTS[proof.issuer]
  if (!recipe || !proof.addresses_sha256 || proof.reproduce == null) return { status: 'no_recipe', address_in_issuer_list: null, issuer_sha256: null }
  let list
  try {
    const r = await fetchImpl(recipe.url, { ...FETCH_FRESH, signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json', 'user-agent': `proofofstock-guard/${VERSION}` } })
    if (!r.ok) return { status: 'issuer_unavailable', address_in_issuer_list: null, issuer_sha256: null }
    list = recipe.addresses(await readJsonCapped(r))
  } catch (_) { return { status: 'issuer_unavailable', address_in_issuer_list: null, issuer_sha256: null } }
  if (!list) return { status: 'no_recipe', address_in_issuer_list: null, issuer_sha256: null }
  const sha = await addressesSha256(list)
  const on = address ? list.some((a) => String(a).toLowerCase() === String(address).toLowerCase()) : null
  return { status: sha === proof.addresses_sha256 ? 'match' : 'list_changed', address_in_issuer_list: on, issuer_sha256: sha }
}

// Coinbase's symbols carry a trailing "c" (NVDAc); Robinhood's are the bare ticker (NVDA). A claim of either is the same.
// ⚠ AN ANSWER IS CHECKED BEFORE IT IS BELIEVED. A buy is allowed on `listed === true` for the address asked about, never
// on a truthy field or an answer about another contract; anything malformed is "could not check", and never bought,
// failOpen or not (pre-merge audit, 08.12).
// An answer about another chain than the one asked (its `chain`, or a registry of another chain) is malformed too, like
// one about another address (review, 26.12): a listed answer for Robinhood Chain never decides a buy on Base.
const malformed = (b, address, chain) => {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return 'the answer is not an object'
  if (typeof b.listed !== 'boolean') return 'listed is not true or false'
  if (String(b.address || '').toLowerCase() !== address) return 'the answer is about another address'
  if (!Array.isArray(b.registries_checked) || !b.registries_checked.length || !b.registries_checked.every((r) => typeof r === 'string' && REGISTRY_ID.test(r))) return 'registries_checked is missing or not issuer:chain'
  if ((b.chain != null && b.chain !== chain) || !b.registries_checked.every((r) => r.slice(r.indexOf(':') + 1) === chain)) return 'the answer is about another chain'
  if (b.listed && (typeof b.symbol !== 'string' || !SYMBOL.test(b.symbol))) return 'a listed answer has no symbol in the shape of a ticker'
  if (b.impostor != null && (typeof b.impostor !== 'object' || Array.isArray(b.impostor))) return 'impostor is not an object'
  return null
}
/** What readJsonCapped gave when the body could not be read as JSON at all (empty, cut short, another format). */
const UNREAD = Symbol('unread')
/** The content-types a reason may name; any other is "another type", never the text a server or a proxy sent. */
const NAMED_TYPES = new Set(['text/html', 'text/plain'])
/**
 * The content-type of a response: through headers.get when there is one, otherwise from a plain object, in any case of
 * the key. Null when none is given.
 * @param {unknown} h
 * @returns {string | null}
 */
const contentTypeOf = (h) => {
  if (!h || typeof h !== 'object') return null
  const o = /** @type {Record<string, unknown> & { get?: unknown }} */ (h)
  if (typeof o.get === 'function') { const v = o.get('content-type'); return v == null ? null : String(v) }
  const k = Object.keys(o).find((x) => x.toLowerCase() === 'content-type')
  return k == null || o[k] == null ? null : String(o[k])
}
/**
 * Why a 200 from proofofstock.com carries no verdict, or null when its body was read as JSON (review, 26.12): a
 * content-type that is not JSON (a captive portal's or a proxy's HTML page), a missing one, or a body that could not be
 * read as JSON at all (UNREAD: empty, cut short, another format) or is JSON null. No verdict is an outage, never an
 * answer: failOpen decides it. Anything else that was read is held to the verdict's shape: false, 0, "", true, a
 * number, a string, an object without `listed`, an answer about another address or chain are `malformed`, never bought.
 * Only a response with no headers at all (a test's fake) is not held to the content-type; every fetch gives them. The
 * reason names only text/html, text/plain or missing, never the type as sent (outside review, 26.12).
 * @param {{ headers?: unknown }} r
 * @param {unknown} body  what readJsonCapped read, or UNREAD when it could not
 * @returns {string | null}
 */
const noVerdictOf = (r, body) => {
  const h = r ? r.headers : null
  if (h != null) {
    const type = contentTypeOf(h)
    if (type == null || !/^application\/(?:[\w.-]+\+)?json\s*(?:;|$)/i.test(type)) {
      const base = type == null ? '' : type.split(';')[0].trim().toLowerCase()
      return `content-type ${!base ? 'missing' : NAMED_TYPES.has(base) ? base : 'another type'}, not JSON`
    }
  }
  return body === UNREAD || body === null ? 'the body is not JSON (empty, cut short or another format) or is JSON null' : null
}
// What an answer says, repeated only in its own shape; anything else is said as absent.
const symbolOf = (s) => (typeof s === 'string' && SYMBOL.test(s) ? s : null)
const issuerOf = (s) => (typeof s === 'string' && ISSUER_ID.test(s) ? s : null)
const ticker = (s) => { const t = String(s || '').trim(); return (/^[A-Z0-9.]+c$/.test(t) ? t.slice(0, -1) : t).toUpperCase() }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ── The spending policy (owner, 08.12) ────────────────────────────────────────────────────────────────────────────────
// One object, { maxPerBuyUsd, maxPerDayUsd, allowTickers?, denyTickers?, approveAboveUsd?, maxGapPct? }, held by the guard and by the
// Buy skill's limit mode (spend.mjs) alike. ⚠ IT IS A LOCAL LAYER, NEVER THE CAP. Whoever can write the policy can loosen
// it; what an agent can spend is capped by what the user signed (a spend permission or an allowance on chain), and the
// policy only ever stops a buy that cap would let through.
const POLICY_KEYS = new Set(['maxPerBuyUsd', 'maxPerDayUsd', 'allowTickers', 'denyTickers', 'approveAboveUsd', 'maxGapPct'])
/** A gap is measured on a reading this recent at most (the passport's own `reading_stale` line: two missed runs), in s. */
export const GAP_READING_MAX_AGE_S = 1800
/** The policy's day: a rolling 24 hours, never a calendar day. */
export const POLICY_DAY_MS = 24 * 3600_000
/**
 * How long a buy the policy allowed holds its dollars against the day before recordBuy (or releaseBuy) settles it
 * (self-audit, 10.12: three beforeBuy calls of $60 in parallel under $100 a day were all allowed, since none of them had
 * been recorded yet). A whole policy day (outside review, 12.12): the guard cannot tell "allowed, not bought" from
 * "bought, not reported", so an allow nobody releases counts as spent. Silence only ever over-restricts.
 */
export const POLICY_HOLD_MS = POLICY_DAY_MS
const usdOk = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 1e9
// Both lists keep each entry in upper case, except one written exactly as a ticker plus a lower-case c (NVDAc), kept as
// the ticker (NVDA): case decides, and an upper-case C is never stripped (nvdac and NVDAC are the ticker NVDAC). An
// entry matches the stock a token is (underlyingOf), never a guess (owner, 12.12). An empty allow list would allow
// nothing while looking like no list at all: it is refused.
const tickerList = (given, name, deny = false) => {
  // A copy, read once: the list checked is the list kept.
  const v = Array.isArray(given) ? Array.from(given) : given
  if (!Array.isArray(v) || v.length > 500 || (!deny && !v.length) || !v.every((t) => typeof t === 'string' && /^[A-Za-z0-9.]{1,20}$/.test(t))) throw new Error(`policy_bad_${name}`)
  return Object.freeze([...new Set(v.map(ticker))])
}
/**
 * A policy, checked and frozen; throws a code on anything off (policy_unknown_key, policy_bad_max_per_buy, ...). A key
 * it does not know is refused, never ignored: a typo such as "maxPerDayUSD" would otherwise switch a limit off.
 * maxPerBuyUsd and maxPerDayUsd are required; the rest are optional. Tickers are read as the guard reads a claim:
 * NVDA and NVDAc are the same stock.
 */
export function normalizePolicy (p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('policy_not_object')
  for (const k of Object.keys(p)) if (!POLICY_KEYS.has(k)) throw new Error('policy_unknown_key')
  // Each field is read once, and that value is the one checked and kept: a getter or a Proxy that answers differently
  // the second time cannot slip a NaN past the check (outside review, 12.12).
  const { maxPerBuyUsd, maxPerDayUsd, allowTickers, denyTickers, approveAboveUsd, maxGapPct } = p
  if (!usdOk(maxPerBuyUsd)) throw new Error('policy_bad_max_per_buy')
  if (!usdOk(maxPerDayUsd)) throw new Error('policy_bad_max_per_day')
  const out = { maxPerBuyUsd, maxPerDayUsd }
  if (allowTickers != null) out.allowTickers = tickerList(allowTickers, 'allow_tickers')
  if (denyTickers != null) out.denyTickers = tickerList(denyTickers, 'deny_tickers', true)
  if (approveAboveUsd != null) { if (!(typeof approveAboveUsd === 'number' && Number.isFinite(approveAboveUsd) && approveAboveUsd >= 0)) throw new Error('policy_bad_approve_above'); out.approveAboveUsd = approveAboveUsd }
  // A percent (3 = 3%), above 0 and at most 100: 0 would refuse every buy, and a NaN would compare as never over.
  if (maxGapPct != null) { if (!(typeof maxGapPct === 'number' && Number.isFinite(maxGapPct) && maxGapPct > 0 && maxGapPct <= 100)) throw new Error('policy_bad_max_gap'); out.maxGapPct = maxGapPct }
  return Object.freeze(out)
}
/**
 * The stricter of two policies (either may be null): the smaller of each limit, the intersection of the allowed
 * tickers, the union of the denied ones, the lower approval threshold. Merging can only tighten, so a second policy
 * (a flag, say) never loosens the first.
 */
export function tighterPolicy (a, b) {
  // Each side is checked whole first: a partial one (no limits) throws, never merges into limits of NaN that never fire
  // (outside review, 08.12).
  a = a == null ? null : normalizePolicy(a)
  b = b == null ? null : normalizePolicy(b)
  if (!a) return b
  if (!b) return a
  const min = (x, y) => (x == null ? y : y == null ? x : Math.min(x, y))
  const out = { maxPerBuyUsd: Math.min(a.maxPerBuyUsd, b.maxPerBuyUsd), maxPerDayUsd: Math.min(a.maxPerDayUsd, b.maxPerDayUsd) }
  if (a.allowTickers || b.allowTickers) out.allowTickers = Object.freeze(a.allowTickers && b.allowTickers ? a.allowTickers.filter((t) => b.allowTickers.includes(t)) : (a.allowTickers || b.allowTickers))
  if (a.denyTickers || b.denyTickers) out.denyTickers = Object.freeze([...new Set([...(a.denyTickers || []), ...(b.denyTickers || [])])])
  const ap = min(a.approveAboveUsd, b.approveAboveUsd)
  if (ap != null) out.approveAboveUsd = ap
  const gp = min(a.maxGapPct, b.maxGapPct)
  if (gp != null) out.maxGapPct = gp
  if (out.allowTickers && !out.allowTickers.length) return Object.freeze(out) // two allow lists with nothing in common: nothing is allowed
  return normalizePolicy(out)
}
/**
 * One buy held to a policy, approval aside. Never throws.
 * @param {object} policy  normalizePolicy's
 * @param {object} b       { ticker, usd, spentUsd }: the stock, this buy's dollars, and the dollars already spent in the
 *                         last 24 hours (the caller's own record). `totalUsd`, when several buys are checked as one (a
 *                         basket), is what the day must still hold; `usd` is still held to the per-buy limit.
 * @returns {{ ok: true } | { ok: false, rule: 'no_amount'|'ticker_denied'|'ticker_not_allowed'|'max_per_buy'|'max_per_day', why: string }}
 */
/** The issuers that write a token as its stock's ticker plus a c (Coinbase on Base: NVDAc is NVDA). */
export const SUFFIX_C_ISSUERS = frozenSet(['coinbase'])
/** An issuer's suffixed symbol: an upper-case ticker, then a lower-case c. Case decides; an upper-case C never is one. */
const SUFFIXED = /^[A-Z.]{1,6}c$/
/**
 * The stock a token is, as the ticker the policy's lists hold (owner, 12.12: decided by case, never guessed from an
 * upper-cased string). The answer's underlying ticker when it gives one. Else, for an issuer that writes the c suffix
 * (SUFFIX_C_ISSUERS), its symbol without a lower-case c after an upper-case ticker: Coinbase's NVDAc is NVDA, its BAc
 * is BA. Else the symbol in upper case: BAC is BAC from anyone, and NVDAC from Coinbase is NVDAC. With no issuer (a
 * claim not answered yet, or a caller's own policyCheck) the symbol is read as a list entry is: NVDAc is NVDA, nvdac is
 * NVDAC. Null when there is nothing to read.
 */
/** What a deny also covers beyond underlyingOf: an upper-case ticker plus a lower-case c, without the c, unless the answer names the underlying. */
const denyAlso = (symbol, underlying) => {
  if (symbolOf(underlying) || symbol == null) return []
  const raw = String(symbol).trim()
  return /^[A-Z.]+c$/.test(raw) ? [raw.slice(0, -1)] : []
}
/**
 * Why a deny matched, naming the entry (outside review of #518): the symbol as given, its issuer, and the list entry it
 * was held to. Only a symbol in the shape of a ticker and an issuer in the shape of a name are repeated: a claim's text
 * is not ours to repeat.
 */
function deniedWhy (t, s, via, issuer) {
  const shown = symbolOf(t == null ? null : String(t).trim())
  const from = typeof issuer === 'string' && /^[a-z]{1,20}$/.test(issuer) ? `issuer ${issuer}` : 'no issuer named'
  if (via) return `${shown || via + 'c'} (${from}) is denied under ${via}: a ticker plus a lower-case c is read as that ticker for a deny.`
  if (shown && shown !== s) return `${shown} (${from}) is ${s}, which is on the policy's deny list.`
  return `${s} is on the policy's deny list.`
}
export function underlyingOf (symbol, { issuer = null, underlying = null } = {}) {
  const u = symbolOf(underlying)
  if (u) return u.toUpperCase()
  if (symbol == null) return null
  const raw = String(symbol).trim()
  if (!raw) return null
  if (issuer == null) return ticker(raw)
  if (typeof issuer === 'string' && SUFFIX_C_ISSUERS.has(issuer) && SUFFIXED.test(raw)) return raw.slice(0, -1)
  return raw.toUpperCase()
}
export function policyCheck (policy, { ticker: t, usd, spentUsd = 0, totalUsd = null, issuer = null, underlying = null } = {}) {
  if (!policy) return { ok: true }
  if (!usdOk(usd)) return { ok: false, rule: 'no_amount', why: 'The policy needs the buy\'s dollars, and none were given.' }
  if (!(typeof spentUsd === 'number' && Number.isFinite(spentUsd) && spentUsd >= 0)) return { ok: false, rule: 'max_per_day', why: 'What was spent in the last 24 hours is not known, so the daily limit cannot be held.' }
  if (usd > policy.maxPerBuyUsd) return { ok: false, rule: 'max_per_buy', why: `$${usd} is more than the policy's $${policy.maxPerBuyUsd} a buy.` }
  // A basket's total that is not a number is never "nothing to hold" (outside review, 08.12: x > NaN is false).
  if (totalUsd != null && !(typeof totalUsd === 'number' && Number.isFinite(totalUsd) && totalUsd >= usd)) return { ok: false, rule: 'max_per_day', why: 'The total of the buys checked together is not known, so the daily limit cannot be held.' }
  const day = totalUsd == null ? usd : totalUsd
  // Cents, so $0.1 + $0.2 is held as 30 cents, never as 0.30000000000000004.
  if (Math.round(spentUsd * 100) + Math.round(day * 100) > Math.round(policy.maxPerDayUsd * 100)) return { ok: false, rule: 'max_per_day', why: `$${day} on top of $${Math.round(spentUsd * 100) / 100} spent in the last 24 hours is more than the policy's $${policy.maxPerDayUsd} a day.` }
  // The stock lists last: a caller that ignores a list refusal for a stock it has not named yet (policyGate, before the
  // registry names it) must never skip the dollar limits with it (overnight audit, 09.12).
  // An entry matches the stock this token is (underlyingOf), for both lists. A deny also fails closed on a symbol that
  // is an upper-case ticker plus a lower-case c, from any issuer, named or not (outside review of #518): no listed
  // ticker is written that way, so it is held to the ticker without the c as well. An allow list is never widened.
  const s = underlyingOf(t, { issuer, underlying })
  if (s && policy.denyTickers) {
    const via = policy.denyTickers.includes(s) ? null : denyAlso(t, underlying).find((x) => policy.denyTickers.includes(x))
    if (policy.denyTickers.includes(s) || via) return { ok: false, rule: 'ticker_denied', why: deniedWhy(t, s, via, issuer) }
  }
  if (policy.allowTickers && !(s && policy.allowTickers.includes(s))) return { ok: false, rule: 'ticker_not_allowed', why: `${s || 'This stock'} is not on the policy's allow list (${policy.allowTickers.join(', ') || 'empty'}).` }
  return { ok: true }
}
/** True when a buy of `usd` needs the user's approval under the policy. */
export const needsApproval = (policy, usd) => Boolean(policy && policy.approveAboveUsd != null && usd > policy.approveAboveUsd)

// ── Reason codes (owner, 12.12) ─────────────────────────────────────────────────────────────────────────────────────
/** What a caller does with a decision: buy, do not buy, ask the human, or ask again later (a check that could not run). */
export const REASON_ACTIONS = Object.freeze(['buy_ok', 'do_not_buy', 'ask_human', 'ask_again_later'])
/**
 * Every reason_code a decision can carry, closed, with its action when the buy is refused (an allowed buy is buy_ok
 * whatever its code: failOpen lets an unknown through). Names shared with the server's check_before_buy where the
 * meaning is the same (registry_unavailable, factory_conflict, issuer_prefix_mismatch).
 */
export const REASON_CODES = Object.freeze({
  listed: 'buy_ok',
  // the token, its identity, its listing: buying it is the wrong buy
  impostor: 'do_not_buy', not_listed: 'do_not_buy', wrong_stock: 'do_not_buy', paused: 'do_not_buy', delisted: 'do_not_buy',
  invalid_input: 'do_not_buy', prefix_mismatch: 'do_not_buy', other_issuer: 'do_not_buy', other_issuer_list: 'do_not_buy',
  // Robinhood Chain (0.7.0): the issuer has stopped the share or the token, or a corporate action is pending
  halted: 'do_not_buy', issuer_inactive: 'do_not_buy', multiplier_pending: 'do_not_buy',
  not_on_issuer_list: 'do_not_buy', identity_unreadable: 'do_not_buy', issuer_names_other: 'do_not_buy',
  issuer_contradicts: 'do_not_buy', malformed: 'do_not_buy', factory_conflict: 'do_not_buy', issuer_prefix_mismatch: 'do_not_buy',
  // the spending policy
  no_amount: 'do_not_buy', max_per_buy: 'do_not_buy', max_per_day: 'do_not_buy', ticker_denied: 'do_not_buy',
  ticker_not_allowed: 'do_not_buy', max_gap: 'do_not_buy', needs_approval: 'ask_human',
  // a check that could not run now: nothing is known against the buy, and nothing for it
  registry_unavailable: 'ask_again_later', rate_limited: 'ask_again_later', no_list_proof: 'ask_again_later',
  // a 200 from proofofstock.com with no verdict in it (a portal's page, a body cut short, not JSON): an outage (0.7.2)
  no_verdict: 'ask_again_later',
  list_stale: 'ask_again_later', list_too_old: 'ask_again_later', issuer_list_unconfirmed: 'ask_again_later',
  chain_unreadable: 'ask_again_later', head_ahead: 'ask_again_later', head_stale: 'ask_again_later',
  sequencer_down: 'ask_again_later', sequencer_grace: 'ask_again_later', sequencer_unknown: 'ask_again_later',
  pause_unread: 'ask_again_later', issuer_status_unread: 'ask_again_later',
  // a new listing still in its hold (0.6.9): an answer, not an outage, and never a buy; a genuine listing leaves the
  // hold by itself, so asking again later is the way on
  newly_listed: 'ask_again_later', listing_burst: 'ask_again_later', chain_unconfirmed: 'ask_again_later',
  // a hold this guard has no name for (the server marks every hold `held: true`): a later hold reason is never an outage
  listing_held: 'ask_again_later',
})
/** The reason_code of each source_down (0.6.9): the issuer's own source unread, wherever it was asked. */
const SOURCE_DOWN_CODE = Object.freeze({
  no_list_proof: 'no_list_proof', stale: 'list_stale', too_old: 'list_too_old', unknown_age: 'list_too_old',
  cross_check_throttled: 'issuer_list_unconfirmed', cross_check_unavailable: 'issuer_list_unconfirmed',
  cross_check_no_recipe: 'issuer_list_unconfirmed', registry_unavailable: 'registry_unavailable',
})
/** The action for a decision: buy_ok for an allow, otherwise its code's, and do_not_buy for a code not in the enum. */
export const actionOf = (d) => {
  if (d && d.allow === true) return 'buy_ok'
  const a = d && Object.hasOwn(REASON_CODES, d.reason_code) ? REASON_CODES[d.reason_code] : null
  return a && a !== 'buy_ok' ? a : 'do_not_buy'
}

// ── The decision journal (owner, 12.12) ─────────────────────────────────────────────────────────────────────────────
/** Records the journal keeps in memory by default (the oldest drop out). */
export const JOURNAL_SIZE = 1000
/** A journal file is rotated before it grows past this, in bytes (5 MiB). */
export const JOURNAL_MAX_BYTES = 5 * 1024 * 1024
/** Rotated journal files kept beside the current one (path.1 … path.N). */
export const JOURNAL_KEEP = 3
const intIn = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi
const HEX64 = /^[0-9a-f]{64}$/
const dirOf = (p) => { const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')); return i < 0 ? '.' : i === 0 ? p.slice(0, 1) : p.slice(0, i) }
const hashOrNull = (h) => h === null || (typeof h === 'string' && HEX64.test(h))
/**
 * A journal head (<path>.head) in the form the guard writes it: { v: 1, last, seq, genesis, oldest: { seq, prev } }.
 * last and genesis are null only before the first line; oldest is where the oldest line kept starts.
 */
export const journalHeadOk = (h) => Boolean(h && typeof h === 'object' && h.v === 1 && hashOrNull(h.last) && hashOrNull(h.genesis)
  && Number.isInteger(h.seq) && h.seq >= -1 && h.oldest && typeof h.oldest === 'object' && Number.isInteger(h.oldest.seq)
  && h.oldest.seq >= 0 && hashOrNull(h.oldest.prev) && (h.seq === -1) === (h.last === null) && h.oldest.seq <= h.seq + 1
  && (h.rebuilt === undefined || (typeof h.rebuilt === 'string' && Number.isFinite(Date.parse(h.rebuilt)))))
/**
 * Why verify-journal says a journal does not hold: a closed list, one code per FAIL line. Every one exits 1.
 *   head_missing  <path>.head is not there              head_bad      <path>.head is not the head the guard writes
 *   unreadable    a journal file cannot be read         empty         no records, but the head says some were written
 *   bad_line      a line is not JSON, or not a record   torn_end      the last line was cut mid-write (a stop), not set aside yet
 *   cut_start     the first line is not where the head says the chain starts (or not its genesis)
 *   chain_broken  a line does not follow the one above it (number or link): changed, removed, added or moved
 *   out_of_order  a line dated well before the one above it (a small clock step back is a warning, not this)
 *   end_cut       the last line is not the one the head names, and the head does not name an earlier line the rest chains from
 */
export const JOURNAL_FAILURE_CODES = Object.freeze(['head_missing', 'head_bad', 'unreadable', 'empty', 'bad_line', 'torn_end', 'cut_start', 'chain_broken', 'out_of_order', 'end_cut'])
/** A line dated before the one above it by at most this is a clock step back, said as a warning; beyond it, out_of_order (5 min). */
export const JOURNAL_CLOCK_STEP_MS = 5 * 60 * 1000
/** sha256 of a journal line (its JSON, no newline), hex: what the next record's `prev` names. */
const sha256hex = (c, text) => c.createHash('sha256').update(text, 'utf8').digest('hex')
/**
 * The journal: a ring in memory, a JSONL file when `path` is given (Node only; nothing goes over the network), and the
 * onDecision hook. A record that cannot be written, or a hook that throws, never changes a decision: it is counted,
 * said once on the console, and the guard goes on. `journal: false` keeps no ring; the hook still runs.
 */
function openJournal (opts, onDecision) {
  const off = opts === false
  const o = opts && typeof opts === 'object' ? opts : {}
  if (!off && (opts == null || typeof opts !== 'object' || Array.isArray(opts))) throw new Error('journal must be an object or false')
  for (const k of Object.keys(o)) if (!['size', 'path', 'maxBytes', 'keep'].includes(k)) throw new Error('journal_unknown_key')
  const { size = JOURNAL_SIZE, path = null, maxBytes = JOURNAL_MAX_BYTES, keep = JOURNAL_KEEP } = o
  if (!intIn(size, 1, 100_000)) throw new Error('journal_bad_size')
  if (path != null && !(typeof path === 'string' && path.length > 0)) throw new Error('journal_bad_path')
  if (!intIn(maxBytes, 1024, 1024 ** 3)) throw new Error('journal_bad_max_bytes')
  if (!intIn(keep, 0, 20)) throw new Error('journal_bad_keep')
  const ring = []
  // known: the head's text as this guard last read or wrote it; a head that has changed since (another guard on the
  // same file) is read again before the next line, so a guard opened early never forks the chain.
  let writing = Promise.resolve(), nodeFs = null, nodeCrypto = null, failed = 0, st = null, known = null
  const failure = (what, e) => {
    failed++
    if (failed === 1 || failed % 100 === 0) { try { console.warn(`proofofstock-guard: the decision journal could not ${what} (${(e && e.code) || 'error'}); decisions are not affected (${failed} so far)`) } catch (_) {} }
  }
  // The chain's state, kept in path.head (outside review of #518, 12.12): the last line's sha256 and seq, the genesis
  // line's sha256, and where the oldest line still kept starts (its seq and prev), moved only by retention. A start cut
  // off, or a rotated file removed, then no longer matches it.
  const keptFiles = () => [...Array.from({ length: keep }, (_, i) => `${path}.${keep - i}`), path]
  function startState () {
    try {
      const h = JSON.parse(nodeFs.readFileSync(`${path}.head`, 'utf8'))
      // A head that says no line was written, over files that hold some, is not believed: rebuilt from them below.
      if (journalHeadOk(h) && !(h.last === null && keptLines().length)) return rollForward({ v: 1, last: h.last, seq: h.seq, genesis: h.genesis, oldest: { seq: h.oldest.seq, prev: h.oldest.prev }, ...(h.rebuilt ? { rebuilt: h.rebuilt } : {}) })
    } catch (_) {}
    // No head that can be read: never a new genesis inside a journal that has records (outside review of #518). The
    // head is rebuilt from the files' own first and last lines, and says so (rebuilt), which verify-journal repeats. A
    // journal whose ends cannot be read is not written to at all: each write is a counted failure, the decision stands.
    const lines = keptLines()
    if (!lines.length) return { v: 1, last: null, seq: -1, genesis: null, oldest: { seq: 0, prev: null } }
    return fromFiles(lines)
  }
  // Every kept line, oldest first.
  function keptLines () {
    const lines = []
    for (const f of keptFiles()) { try { for (const l of nodeFs.readFileSync(f, 'utf8').split('\n')) if (l.trim()) lines.push(l.replace(/\r$/, '')) } catch (_) {} }
    return lines
  }
  // A head rebuilt from the files' own first and last lines; throws when they cannot be read as the chain's.
  function fromFiles (lines) {
    const first = JSON.parse(lines[0]), last = JSON.parse(lines[lines.length - 1])
    if (!Number.isInteger(first.seq) || !Number.isInteger(last.seq) || !hashOrNull(first.prev ?? null)) throw new Error('journal_ends_unreadable')
    return { v: 1, last: sha256hex(nodeCrypto, lines[lines.length - 1]), seq: last.seq, genesis: first.seq === 0 ? sha256hex(nodeCrypto, lines[0]) : null, oldest: { seq: first.seq, prev: first.prev ?? null }, rebuilt: new Date().toISOString() }
  }
  // A head left behind by a stop between a line's write and the head's (outside review of #518): when the lines after
  // the one it names chain from it, one by one, the head is moved to the last of them and marked rebuilt. Lines that do
  // not chain from it are left as they are, for verify-journal to fail.
  function rollForward (h) {
    if (h.last === null) return h
    const lines = keptLines()
    let at = -1
    for (let i = lines.length - 1; i >= 0; i--) if (sha256hex(nodeCrypto, lines[i]) === h.last) { at = i; break }
    if (at < 0 || at === lines.length - 1) return h
    let seq = h.seq
    for (let i = at + 1; i < lines.length; i++) {
      let r
      try { r = JSON.parse(lines[i]) } catch (_) { return h }
      if (!r || r.seq !== seq + 1 || r.prev !== sha256hex(nodeCrypto, lines[i - 1])) return h
      seq = r.seq
    }
    return { ...h, last: sha256hex(nodeCrypto, lines[lines.length - 1]), seq, rebuilt: new Date().toISOString() }
  }
  // The head is replaced whole or not at all: a temp file beside it, flushed to disk, then renamed over it. A crash
  // leaves the old head or the new one, never a part.
  function writeHead () {
    const tmp = `${path}.head.tmp-${(globalThis.process && globalThis.process.pid) || 0}`
    try {
      const text = JSON.stringify(st) + '\n'
      const fd = nodeFs.openSync(tmp, 'w', 0o600)
      try { nodeFs.writeSync(fd, text); nodeFs.fsyncSync(fd) } finally { nodeFs.closeSync(fd) }
      nodeFs.renameSync(tmp, `${path}.head`)
      known = text
      // The rename itself made durable, where a directory can be flushed (not on Windows: skipped quietly).
      try { const dfd = nodeFs.openSync(dirOf(path), 'r'); try { nodeFs.fsyncSync(dfd) } finally { nodeFs.closeSync(dfd) } } catch (_) {}
    } catch (e) { try { nodeFs.unlinkSync(tmp) } catch (_) {} throw e }
  }
  // The first line of the oldest file kept, as { seq, prev }; null when none is left.
  function oldestKept () {
    for (const f of keptFiles()) {
      let first
      try { first = nodeFs.readFileSync(f, 'utf8').split('\n').find((l) => l.trim()) } catch (_) { continue }
      if (first) { try { const r = JSON.parse(first); return { seq: r.seq, prev: r.prev } } catch (_) { return null } }
    }
    return null
  }
  // Where `lines` (oldest first) are this guard's own chain under head h: the first starts where h says the oldest kept
  // starts, each next is numbered on and names the line before, and one of them is the line h names, with its number.
  // Returns that line's index, or -1 when any of it does not hold.
  function headLineIn (lines, h) {
    if (!lines.length || h.last === null) return -1
    let at = -1, prevSeq = null
    for (let i = 0; i < lines.length; i++) {
      let r
      try { r = JSON.parse(lines[i]) } catch (_) { return -1 }
      if (!r || typeof r !== 'object' || !Number.isInteger(r.seq)) return -1
      if (i === 0 ? (r.seq !== h.oldest.seq || (r.prev ?? null) !== h.oldest.prev) : (r.seq !== prevSeq + 1 || r.prev !== sha256hex(nodeCrypto, lines[i - 1]))) return -1
      if (sha256hex(nodeCrypto, lines[i]) === h.last) { if (r.seq !== h.seq) return -1; at = i }
      prevSeq = r.seq
    }
    return at
  }
  // A last line cut mid-write (a stop during the append: no newline, and not JSON) is set aside, never left to stop the
  // journal for good: its bytes are appended to <path>.torn, which verify-journal reports, and the file is cut back to
  // its last whole line. Only when the file is shown to be this guard's journal first (outside review of #529): a head in
  // the guard's form, and every whole line kept one chain from where it says the chain starts to exactly the line it
  // names. Anything else is never touched: a file that is not a journal stays byte for byte, and a torn line under a
  // head that names it or a later record (a cut, a .jsonl restored without its .head) is refused (write() will not
  // append after a line with no newline). A last line that is whole JSON but lacks its newline gets one under the same
  // proof (the head names it, or a line it chains from), so the next record is never glued to it.
  function setAsideTorn () {
    let text
    try { text = nodeFs.readFileSync(path, 'utf8') } catch (_) { return }
    if (!text || text.endsWith('\n')) return
    let h = null, headRead = true
    try { h = JSON.parse(nodeFs.readFileSync(`${path}.head`, 'utf8')) } catch (e) { headRead = false; if (!(e && e.code === 'ENOENT')) return }
    const cut = text.lastIndexOf('\n') + 1
    const frag = text.slice(cut), keepBytes = new TextEncoder().encode(text.slice(0, cut)).length
    const lines = keptLines()
    let whole = false
    try { JSON.parse(frag); whole = true } catch (_) {}
    const wholeLines = frag.trim() ? lines.slice(0, -1) : lines
    // The very first record cut mid-write (a stop or a full disk during the first append): nothing was chained yet, so
    // setting it aside loses no proven history, and the next record is record 0. Only when the fragment is all the
    // journal holds (no whole line in any kept file), no head says a line was written (none, or one with last null),
    // and it reads as the start of a record the guard writes ({"at":"…); anything else is never touched.
    const FIRST = '{"at":"'
    const nothingChained = !whole && keepBytes === 0 && !wholeLines.length && (headRead ? journalHeadOk(h) && h.last === null : true)
    // The same for the first line after retention dropped every kept file (keep: 0, or every file rotated away): the
    // head the guard wrote on rotating says the oldest kept starts right after its last line, so no kept line is lost.
    const nothingKept = !whole && keepBytes === 0 && !wholeLines.length && headRead && journalHeadOk(h) && h.last !== null && h.oldest.seq === h.seq + 1 && h.oldest.prev === h.last
    if (!((nothingChained || nothingKept) && (frag.startsWith(FIRST) || FIRST.startsWith(frag)))) {
      if (!headRead || !journalHeadOk(h) || h.last === null) return
      if (whole) {
        if (headLineIn(lines, h) >= 0) nodeFs.appendFileSync(path, '\n', { mode: 0o600 })
        return
      }
      // At least one whole line, and the head names exactly the last of them: never vacuously true over an empty list.
      if (!wholeLines.length || headLineIn(wholeLines, h) !== wholeLines.length - 1) return
    }
    const fd = nodeFs.openSync(`${path}.torn`, 'a', 0o600)
    try { nodeFs.writeSync(fd, JSON.stringify({ at: new Date().toISOString(), after_bytes: keepBytes, line: frag }) + '\n'); nodeFs.fsyncSync(fd) } finally { nodeFs.closeSync(fd) }
    const jfd = nodeFs.openSync(path, 'r+')
    try { nodeFs.ftruncateSync(jfd, keepBytes); nodeFs.fsyncSync(jfd) } finally { nodeFs.closeSync(jfd) }
  }
  // True when the current file is absent, empty, or ends with a newline: a line can be appended without being glued to
  // one that was cut or left without its end.
  function endsWhole () {
    let fd
    try { fd = nodeFs.openSync(path, 'r') } catch (e) { if (e && e.code === 'ENOENT') return true; throw e }
    try {
      const size = nodeFs.fstatSync(fd).size
      if (size === 0) return true
      const b = new Uint8Array(1)
      nodeFs.readSync(fd, b, 0, 1, size - 1)
      return b[0] === 0x0a
    } finally { nodeFs.closeSync(fd) }
  }
  // Open (outside review of #518): set a torn line aside, read the chain's state, and when it differs from the
  // head on disk (rolled forward, rebuilt, or the head lost) write it now, not only at the next decision, so the journal
  // verifies between createGuard and the first beforeBuy. A fresh journal is not touched. A journal whose ends cannot
  // be read is left alone here: the next write tries again and counts the failure.
  function init () {
    setAsideTorn()
    let onDisk = null
    try { onDisk = nodeFs.readFileSync(`${path}.head`, 'utf8') } catch (_) {}
    known = onDisk
    st = null
    st = startState()
    let same = false
    try { same = JSON.stringify(JSON.parse(onDisk)) === JSON.stringify(st) } catch (_) {}
    if (!same && st.seq >= 0) writeHead()
  }
  async function write (rec) {
    if (!nodeFs) { nodeFs = await import('node:fs'); nodeCrypto = await import('node:crypto') }
    if (st) { let now = null; try { now = nodeFs.readFileSync(`${path}.head`, 'utf8') } catch (_) {} if (now !== known) init() }
    if (!st) init()
    // A last line with no newline that could not be set aside (not shown to be this chain's, or the head names it or a
    // later record): refused, a counted failure, until someone looks; never a record glued to it or chained past it.
    // A line torn by this guard's own earlier append is set aside here, under the same proof as at open, not only at the
    // next start.
    if (!endsWhole()) init()
    if (!endsWhole()) throw Object.assign(new Error('journal_torn_end'), { code: 'journal_torn_end' })
    const seq = st.seq + 1
    const chained = JSON.stringify({ ...rec, seq, prev: st.last })
    const line = chained + '\n'
    let bytes = 0
    try { bytes = nodeFs.statSync(path).size } catch (_) {}
    if (bytes > 0 && bytes + new TextEncoder().encode(line).length > maxBytes) {
      // Oldest first: path.keep goes, each path.i becomes path.(i+1), the current file becomes path.1.
      try { nodeFs.unlinkSync(`${path}.${keep}`) } catch (_) {}
      for (let i = keep - 1; i >= 1; i--) { try { nodeFs.renameSync(`${path}.${i}`, `${path}.${i + 1}`) } catch (_) {} }
      if (keep > 0) nodeFs.renameSync(path, `${path}.1`); else nodeFs.unlinkSync(path)
      // What retention dropped is said in the head, so it is not read as a cut: the oldest line kept is now the start.
      st.oldest = oldestKept() || { seq, prev: st.last }
      // ...and said now, before the first line goes into the new file (outside review of #529): a stop during that
      // append then leaves a head whose start is the files' own, so the torn line can be set aside, never a head still
      // naming a start retention has just dropped, which would refuse every write for good.
      writeHead()
    }
    nodeFs.appendFileSync(path, line, { mode: 0o600 })
    const h = sha256hex(nodeCrypto, chained)
    if (seq === 0) st.genesis = h
    st.last = h
    st.seq = seq
    writeHead()
  }
  if (path) {
    // Node 20.16+ hands its built-ins over synchronously, so the head is right when createGuard returns; elsewhere the
    // same step is queued first, before any record (flush() waits for it).
    const builtin = globalThis.process && typeof globalThis.process.getBuiltinModule === 'function' ? (n) => globalThis.process.getBuiltinModule(n) : null
    if (builtin) {
      try { nodeFs = builtin('node:fs'); nodeCrypto = builtin('node:crypto'); init() } catch (_) { st = null }
    } else {
      writing = writing.then(async () => { nodeFs = await import('node:fs'); nodeCrypto = await import('node:crypto'); init() }).catch(() => { st = null })
    }
  }
  return {
    add (rec) {
      const r = Object.freeze(rec)
      if (!off) { ring.push(r); if (ring.length > size) ring.splice(0, ring.length - size) }
      if (onDecision) {
        try { const p = onDecision({ ...r }); if (p && typeof p.then === 'function') p.then(null, (e) => failure('run onDecision', e)) } catch (e) { failure('run onDecision', e) }
      }
      if (path) writing = writing.then(() => write(r)).catch((e) => failure('be written to its file', e))
    },
    read: () => ring.map((r) => ({ ...r })),
    flush: () => writing,
    failures: () => failed,
  }
}

/**
 * @param {object} [o]
 * @param {string} [o.endpoint]         the passport site (default https://proofofstock.com)
 * @param {typeof fetch} [o.fetchImpl]
 * @param {number} [o.timeoutMs]        per request (default 8000)
 * @param {boolean} [o.failOpen]        allow a buy when proofofstock.com cannot be reached (default false); never when the issuer's own list cannot be read
 * @param {number} [o.maxRegistryAgeS]  a listed answer from a list read longer ago than this is unknown (default 900)
 * @param {boolean} [o.crossCheck]      also read the issuer's own list and require the address on it (default true
 *                                      outside a browser, false in one: the issuers' APIs send no CORS headers)
 * @param {boolean} [o.chainCheck]      on Base, read the token's pause and the sequencer from the chain before a buy (default true)
 * @param {string} [o.rpcUrl]           the Base RPC for that read (default https://mainnet.base.org)
 * @param {object} [o.policy]           a spending policy (normalizePolicy): every beforeBuy then needs `usd`, and a buy
 *                                      outside it is refused with decision 'policy' and a named `policy_rule`
 * @param {function} [o.approve]        with a policy's approveAboveUsd: async ({ chain, tokenAddress, symbol, usd }) =>
 *                                      true only once a human said yes. Wire it to a channel the agent does not control
 *                                      (a wallet signature, a button the user presses). Without it, a buy above the
 *                                      threshold is refused ('needs_approval'). There is deliberately no per-call flag:
 *                                      an agent that could pass one could approve itself.
 */
export function createGuard ({ endpoint = DEFAULT_ENDPOINT, fetchImpl = globalThis.fetch, timeoutMs = 8000, failOpen = false, maxRegistryAgeS = 900, crossCheck = !IN_BROWSER, retryDelayMs = 500, now = () => Date.now(), chainCheck = true, rpcUrl = BASE_RPC, robinhoodRpcUrl = ROBINHOOD_RPC, policy: policyIn = null, approve = null, journal: journalIn = {}, onDecision = null } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('no fetch available: pass fetchImpl')
  if (onDecision != null && typeof onDecision !== 'function') throw new Error('onDecision must be a function')
  // The decision journal: every beforeBuy and beforeBuyMany outcome, in memory and optionally in a local file.
  const jr = openJournal(journalIn, onDecision)
  // A policy that cannot be read is a mistake in the setup, so it throws here, once, never a silent "no policy".
  const policy = policyIn == null ? null : normalizePolicy(policyIn)
  if (approve != null && typeof approve !== 'function') throw new Error('approve must be a function')
  // The buys this guard was told of (recordBuy), for the policy's rolling day: in memory, this process only.
  const recorded = []
  // The buys the policy allowed and nobody has recorded or released yet: id -> { usd, at }. Counted into the day the
  // moment the policy lets a buy through, before anything is awaited, so two calls in flight never share the same room.
  const holds = new Map()
  let holdSeq = 0
  const base = endpoint.replace(/\/+$/, '')
  const headers = { accept: 'application/json', 'user-agent': `proofofstock-guard/${VERSION}` }

  // One retry, on a network error or a 503 only: a 429 means the caller is over the limit, and asking again makes it worse.
  async function get (url) {
    for (let attempt = 0; ; attempt++) {
      let r
      try { r = await fetchImpl(url, { ...FETCH_FRESH, signal: AbortSignal.timeout(timeoutMs), headers }) } catch (e) {
        if (attempt === 0) { await sleep(retryDelayMs); continue }
        return { status: 'error', http: null, body: { error: String(e && e.message || e) } }
      }
      const read = await readJsonCapped(r).catch(() => UNREAD)
      if (r.status === 503 && attempt === 0) { await sleep(retryDelayMs); continue }
      // A 200 that carries no JSON verdict (a captive portal's or a proxy's page, a body cut short, an empty one, another
      // content-type) is no verdict: the same as an outage, so failOpen decides, with its own code (review, 26.12).
      if (r.status === 200) {
        const nv = noVerdictOf(r, read)
        if (nv) return { status: 'no_verdict', http: 200, body: { error: `HTTP 200 with no verdict in it: ${nv}` } }
        // Read, and not null: held to the verdict's shape by the caller (false, 0 and "" are malformed, not no verdict).
        return { status: 'ok', http: 200, body: read }
      }
      const body = read === UNREAD ? null : read
      return { status: r.status === 503 ? 'unavailable' : r.status === 429 ? 'rate_limited' : 'error', http: r.status, body: body || { error: `HTTP ${r.status}` } }
    }
  }

  /**
   * The raw verify answer: { status: 'ok'|'unavailable'|'rate_limited'|'no_verdict'|'error', body }. 'no_verdict': a 200
   * that carried no JSON verdict (noVerdictOf). Throws on a chain or address that cannot be.
   */
  async function verify (chain, address) {
    if (!CHAINS.has(chain)) throw new Error(`chain must be base or robinhood, not ${chain}`)
    if (!ADDRESS.test(String(address))) throw new Error('address must be 0x followed by 40 hex characters')
    const a = String(address).toLowerCase()
    const g = await get(`${base}/verify?chain=${chain}&address=${a}`)
    if (g.status !== 'ok') return { status: g.status, http: g.http, body: g.body }
    const bad = malformed(g.body, a, chain)
    return bad ? { status: 'error', malformed: true, body: { error: `malformed answer: ${bad}` } } : { status: 'ok', body: g.body }
  }

  /** Up to any number of addresses, asked MAX_BATCH at a time: { status, body: { results, list_proofs } }. Throws on bad input. */
  async function verifyMany (chain, addresses) {
    if (!CHAINS.has(chain)) throw new Error(`chain must be base or robinhood, not ${chain}`)
    if (!Array.isArray(addresses) || !addresses.length) throw new Error('addresses must be a non-empty list')
    const bad = addresses.findIndex((x) => !ADDRESS.test(String(x)))
    if (bad >= 0) throw new Error(`addresses[${bad}] must be 0x followed by 40 hex characters`)
    const results = [], proofs = []
    for (let i = 0; i < addresses.length; i += MAX_BATCH) {
      const part = addresses.slice(i, i + MAX_BATCH).map((x) => String(x).toLowerCase())
      const g = await get(`${base}/verify?chain=${chain}&addresses=${part.join(',')}`)
      if (g.status !== 'ok') return { status: g.status, http: g.http, body: g.body }
      const rs = g.body.results
      if (!Array.isArray(rs) || rs.length !== part.length) return { status: 'error', malformed: true, body: { error: 'malformed answer: results do not match the addresses asked' } }
      for (let k = 0; k < part.length; k++) {
        const m = malformed(rs[k], part[k], chain)
        if (m) return { status: 'error', malformed: true, body: { error: `malformed answer for ${part[k]}: ${m}` } }
        // A result's own proof wins: a token another issuer lists on this chain carries that issuer's list, and the
        // batch's proof (the chain's own issuer) would make it look listed by the chain's issuer (outside audit, 06.12).
        results.push({ ...rs[k], list_proof: rs[k].list_proof ?? g.body.list_proof ?? null })
      }
      proofs.push(g.body.list_proof ?? null)
    }
    return { status: 'ok', body: { results, list_proofs: proofs } }
  }

  // The issuer's own list, read by the guard itself, kept ISSUER_LIST_TTL_MS: one read serves a whole batch. A failed
  // read is not kept, so the next token asks again.
  const issuerReads = new Map() // issuer -> { at, p }
  function issuerCheck (chain, p, tokenAddress) {
    const issuer = ISSUER_OF[chain]
    const hit = issuerReads.get(issuer)
    let pending = hit && now() - hit.at < (hit.failed ? ISSUER_FAIL_TTL_MS : ISSUER_LIST_TTL_MS) ? hit.p : null
    if (!pending) {
      const seen = {}
      pending = readIssuerList(issuer, { fetchImpl, timeoutMs }, seen).then((r) => (!r.list && seen.throttled ? { ...r, throttled: true } : r))
      const entry = { at: now(), p: pending, failed: false }
      issuerReads.set(issuer, entry)
      // A failed read is kept, but only briefly: a batch asks once, and the next batch asks again.
      pending.then((r) => { if (!r.list) entry.failed = true })
    }
    return pending.then((r) => {
      if (!r.list) return { status: 'issuer_unavailable', address_in_issuer_list: null, issuer_sha256: null, issuer_symbol: null, throttled: r.throttled === true }
      const a = String(tokenAddress).toLowerCase()
      const on = r.list.has(a)
      return { status: p && p.addresses_sha256 === r.sha ? 'match' : 'list_changed', address_in_issuer_list: on, issuer_sha256: r.sha, issuer_symbol: on ? r.symbols?.get(a) ?? null : null }
    })
  }

  /**
   * The address an impostor answer names as the issuer's own contract, as the guard checks it before handing it on:
   * { address } only when it is 0x and 40 hex digits, has the issuer's form on Base (ISSUER_ADDRESS_PREFIX), and is on
   * the issuer's own list as the guard read it itself; otherwise { address: null, why } (null why: nothing was named).
   * Without crossCheck (a browser) the list cannot be read, so nothing is handed on.
   */
  async function useInstead (chain, named, imitates = null, claimed = null) {
    if (named == null || named === '') return { address: null, why: null }
    const a = typeof named === 'string' && ADDRESS.test(named) ? named.toLowerCase() : null
    const skip = 'The answer names an issuer-listed contract the guard could not confirm itself, so none is offered.'
    if (!a) return { address: null, why: skip }
    const prefix = ISSUER_ADDRESS_PREFIX[chain]
    if (prefix && !a.startsWith(prefix)) return { address: null, why: skip }
    if (!crossCheck) return { address: null, why: skip }
    const c = await issuerCheck(chain, null, a)
    if (c.address_in_issuer_list !== true) return { address: null, why: skip }
    // The issuer's own symbol for it must be known and be the stock the look-alike imitates, and the stock asked for
    // when one was named: never another stock, and never a contract whose stock the guard cannot tell (outside review).
    if (!imitates || !c.issuer_symbol || ticker(imitates) !== ticker(c.issuer_symbol)) return { address: null, why: skip }
    if (claimed && ticker(claimed) !== ticker(c.issuer_symbol)) return { address: null, why: skip }
    return { address: a, why: null }
  }

  // A verify answer (with its list_proof) into the decision.
  async function decide (b, { chain, tokenAddress, claimedSymbol }) {
    if (b.listed) {
      // A listed answer that also carries a delisting date (threat model, 12.12): from that time on it is refused, failOpen
      // or not. The server sends delisted_at only for an address it does not list, so this is a second line, not the
      // first; a date that cannot be read is refused too, never read as no date.
      if (b.delisted_at != null) {
        const t = typeof b.delisted_at === 'string' ? Date.parse(b.delisted_at) : NaN
        if (!Number.isFinite(t) || t <= now()) return { allow: false, decision: 'unknown', reason_code: 'delisted', reason: `${tokenAddress} was answered as listed, but also as delisted ${Number.isFinite(t) ? 'since ' + new Date(t).toISOString() : 'at a time that cannot be read'}. Not buying, whatever failOpen says.`, use_instead: null, verify: b }
      }
      // Checked before anything else the answer says: a listed Base address without the issuer's form is not believed.
      const prefix = ISSUER_ADDRESS_PREFIX[chain]
      if (prefix && !String(tokenAddress).toLowerCase().startsWith(prefix)) {
        return { allow: false, decision: 'unknown', reason_code: 'prefix_mismatch', reason: `${tokenAddress} was answered as listed, but it does not have the address form of every ${ISSUER_OF[chain]} stock token (${prefix}…). Not buying: the answer is not believed.`, use_instead: null, verify: b }
      }
      if (b.list_proof && b.list_proof.issuer != null && b.list_proof.issuer !== ISSUER_OF[chain]) {
        return { allow: false, decision: 'unknown', reason_code: 'other_issuer_list', reason: `${tokenAddress} was answered as listed against ${issuerOf(b.list_proof.issuer) || 'another issuer'}'s list, but ${chain} is decided by ${ISSUER_OF[chain]}'s. Not buying.`, use_instead: null, verify: b }
      }
      // Listed by another issuer (Ondo on Robinhood Chain): this guard vouches only for the chain's own issuer's list,
      // and failOpen never turns it into a buy. The answer's issuer decides, whatever proof rides beside it.
      if (b.issuer !== ISSUER_OF[chain]) {
        return { allow: false, decision: 'unknown', reason_code: 'other_issuer', reason: `${tokenAddress} was answered as listed by ${issuerOf(b.issuer) || 'an issuer the answer does not name'}, but ${chain} is decided by ${ISSUER_OF[chain]}'s list. Not buying.`, use_instead: null, verify: b }
      }
      if (claimedSymbol && ticker(claimedSymbol) !== ticker(b.symbol)) {
        return { allow: false, decision: 'wrong_stock', reason_code: 'wrong_stock', reason: `${tokenAddress} is the issuer-listed ${b.symbol}, not ${symbolOf(claimedSymbol) || 'the stock claimed'}. Check which stock was meant.`, use_instead: null, verify: b }
      }
      const p = b.list_proof
      // The issuer's own source unreadable or throttled, wherever it was asked (the server's read, or this guard's own):
      // unknown, never a buy, whatever failOpen says (owner, 11.12, 0.6.9). failOpen covers an outage of proofofstock.com
      // itself, never a list nobody could read.
      // source_down says which (coordinator, 11.12): no_list_proof, stale, too_old, unknown_age, cross_check_throttled,
      // cross_check_unavailable, cross_check_no_recipe. The same code ends the reason, for a reader of the text alone.
      const sourceDown = (code, why, extra = {}) => ({ allow: false, decision: 'unknown', reason_code: SOURCE_DOWN_CODE[code], source_down: code, reason: `${tokenAddress} is listed, but ${why}. Not buying while the issuer's own source cannot be read, whatever failOpen says (source_down: ${code}).`, use_instead: null, verify: b, ...extra })
      // No list_proof: nothing says the issuer's list was read at all, so this is the source unread, not our outage.
      if (!p || !p.addresses_sha256) return sourceDown('no_list_proof', 'the answer carries no list_proof')
      if (p?.stale) return sourceDown('stale', 'the server could not read the issuer list lately (list_proof.stale)')
      const age = Number.isFinite(b.registry_age_s) ? b.registry_age_s : (p?.read_at ? Math.round((now() - Date.parse(p.read_at)) / 1000) : null)
      // Only an age that is a number, not below zero and not past the limit passes: NaN (a read_at that is no date) and
      // a negative age never compare as "too old" (outside review, 12.12). A read_at that does not parse is an unknown time.
      const ageKnown = typeof age === 'number' && Number.isFinite(age)
      if (!(ageKnown && age >= 0) || age > maxRegistryAgeS) return sourceDown(!ageKnown ? 'unknown_age' : 'too_old', `the issuer list was read ${!ageKnown ? 'at an unknown time' : age < 0 ? 'in the future (' + age + ' s)' : age + ' s ago'}, more than ${maxRegistryAgeS} s`)
      if (crossCheck) {
        const c = await issuerCheck(chain, p, tokenAddress)
        // The issuer's own list, read just now, does not have it: that is an answer, not an outage, and failOpen never
        // turns it into a buy (outside review, 25.11). An issuer that could not be read, or answered 429, is no buy either.
        if (c.address_in_issuer_list === false) return { allow: false, decision: 'unknown', reason_code: 'not_on_issuer_list', reason: `${tokenAddress} was answered as listed, but the issuer's own list, read just now, does not have it. Not buying, whatever failOpen says.`, use_instead: null, verify: b, cross_check: c }
        if (c.address_in_issuer_list !== true) return sourceDown(c.throttled ? 'cross_check_throttled' : c.status === 'no_recipe' ? 'cross_check_no_recipe' : 'cross_check_unavailable', `the issuer's own list did not confirm it (${c.throttled ? 'throttled: 429' : c.status})`, { cross_check: c })
        // The answer's symbol against the issuer's own: a site that calls the issuer's TSLAc "CRCLc" cannot sell Tesla
        // for Circle (outside audit, 08.12). A contradiction, not an outage: failOpen never turns it into a buy.
        // The issuer's record for it gives no ticker-shaped symbol: the stock cannot be told, so it is not bought, failOpen
        // or not; skipping the check would let such an address pass as any stock (pre-merge audit, 08.12).
        if (!c.issuer_symbol) return { allow: false, decision: 'unknown', reason_code: 'identity_unreadable', reason: `${tokenAddress} is on the issuer's own list, but its record there gives no ticker, so which stock it is cannot be checked. Not buying, whatever failOpen says.`, use_instead: null, verify: b, cross_check: c }
        if (ticker(c.issuer_symbol) !== ticker(b.symbol)) return { allow: false, decision: 'unknown', reason_code: 'issuer_names_other', reason: `${tokenAddress} was answered as ${b.symbol}, but the issuer's own list, read just now, names it ${c.issuer_symbol}. Not buying, whatever failOpen says.`, use_instead: null, verify: b, cross_check: c }
        if (claimedSymbol && ticker(claimedSymbol) !== ticker(c.issuer_symbol)) return { allow: false, decision: 'wrong_stock', reason_code: 'wrong_stock', reason: `${tokenAddress} is the issuer-listed ${c.issuer_symbol}, not ${symbolOf(claimedSymbol) || 'the stock claimed'}. Check which stock was meant.`, use_instead: null, verify: b, cross_check: c }
        return { allow: true, decision: 'listed', reason_code: 'listed', reason: `${b.symbol} at ${b.address} is on the ${b.registries_checked.join(', ')} registry, confirmed against the issuer's own list (${c.status}).`, use_instead: null, verify: b, cross_check: c }
      }
      return { allow: true, decision: 'listed', reason_code: 'listed', reason: `${b.symbol} at ${b.address} is on the ${b.registries_checked.join(', ')} registry.`, use_instead: null, verify: b }
    }
    if (b.impostor) {
      // An address the issuer's own list has is never called a look-alike here, whatever the answer says (outside
      // audit, 08.12): the answer is contradicted, so no verdict and no buy.
      if (crossCheck) {
        const own = await issuerCheck(chain, null, tokenAddress)
        if (own.address_in_issuer_list === true) return { allow: false, decision: 'unknown', reason_code: 'issuer_contradicts', reason: `${tokenAddress} was answered as a look-alike, but the issuer's own list, read just now, has it. Not buying on an answer the issuer contradicts.`, use_instead: null, verify: b, cross_check: own }
      }
      const imitates = symbolOf(b.impostor.imitates_symbol)
      const what = imitates ? `imitates the issuer-listed ${imitates}` : b.impostor.imitates_symbol == null ? 'copies the issuer\'s naming for an asset it does not list' : 'imitates an issuer-listed token'
      const pointer = await useInstead(chain, b.impostor.listed_address, imitates, claimedSymbol)
      return { allow: false, decision: 'impostor', reason_code: 'impostor', reason: `${tokenAddress} is not on the issuer registry; it ${what}.${pointer.address ? ` The issuer-listed contract is ${pointer.address} (on the issuer's own list, read just now).` : pointer.why ? ` ${pointer.why}` : ''}`, use_instead: pointer.address, verify: b }
    }
    const other = b.listed_on_other_chain
    const elsewhere = other && CHAINS.has(other.chain) && symbolOf(other.symbol) ? ` It is issuer-listed on ${other.chain} as ${other.symbol}: check the chain.` : ''
    return { allow: false, decision: 'not_listed', reason_code: b.delisted_at ? 'delisted' : 'not_listed', reason: `${tokenAddress} is not on the ${b.registries_checked.join(', ')} registry. That does not make it fake (another issuer's token would not be there either), but this guard cannot vouch for it.${elsewhere}`, use_instead: null, verify: b }
  }

  // ── The chain itself, on Base (0.5.0): the token's pause and the sequencer, at one block ──────────────────────────
  // A node that has not seen the block a call names yet: a public RPC is many nodes behind one address, and the head can
  // come from one a block ahead of the node the next request lands on (17.12: "block not found" on 1 in 20 reads from a
  // home line, more from a datacenter). Asked again after a pause, it answers; anything else the node says is its answer.
  // Never when the message is a revert's: a contract's revert string is the contract's to write, and must not steer this.
  const notSeenYet = (e) => !!e && typeof e === 'object' && !/execution reverted/i.test(String(e.message || '')) && (e.code === -32001 || /\b(?:block|header) not found\b|unknown block/i.test(String(e.message || '')))
  async function rpcBatch (calls, url = rpcUrl) {
    for (let attempt = 1; ; attempt++) {
      const r = await fetchImpl(url, { ...FETCH_FRESH, method: 'POST', signal: AbortSignal.timeout(timeoutMs), headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(calls.map((c, i) => ({ jsonrpc: '2.0', id: i + 1, ...c }))) })
      if (!r || !r.ok) throw new Error(`the RPC answered HTTP ${r ? r.status : 'nothing'}`)
      const j = await readJsonCapped(r)
      if (!Array.isArray(j) || j.length !== calls.length) throw new Error('the RPC did not answer every call')
      if (attempt < RPC_NOT_SEEN_ATTEMPTS && j.some((y) => y && notSeenYet(y.error))) { await sleep(Math.max(retryDelayMs, 0)); continue }
      // A call the node answered with an error (a revert) is null: each caller reads null as "could not say".
      return calls.map((_, i) => { const x = j.find((y) => y && y.id === i + 1); if (!x) throw new Error('the RPC did not answer every call'); return x.error || x.result == null ? null : x.result })
    }
  }
  const WORD = /^0x[0-9a-fA-F]{64}$/
  /**
   * The token's pause of every feature and Base's sequencer, at the latest block: { block, block_time, paused, sequencer }
   * or { error }. Never throws.
   */
  async function readChain (token) {
    try {
      const [head] = await rpcBatch([{ method: 'eth_getBlockByNumber', params: ['latest', false] }])
      const h = head && typeof head === 'object' ? head : null
      const block = h && /^0x[0-9a-fA-F]{1,16}$/.test(String(h.number)) ? Number(BigInt(h.number)) : null
      const time = h && /^0x[0-9a-fA-F]{1,16}$/.test(String(h.timestamp)) ? Number(BigInt(h.timestamp)) : null
      if (block == null || time == null) return { error: 'no block' }
      const at = '0x' + block.toString(16)
      const pad = (n) => n.toString(16).padStart(64, '0')
      const rs = await rpcBatch([
        { method: 'eth_chainId', params: [] },
        ...PAUSE_FEATURES.map((_, f) => ({ method: 'eth_call', params: [{ to: token, data: IS_PAUSED + pad(f) }, at] })),
        { method: 'eth_call', params: [{ to: SEQUENCER_FEED, data: '0xfeaf968c' }, at] },
      ])
      if (typeof rs[0] !== 'string') return { error: 'the RPC did not say its chain id' }
      // Only a hex chain id is repeated, never other text of the RPC's answer (pre-merge audit, 09.12).
      if (rs[0].toLowerCase() !== '0x2105') return { error: 'the RPC is not Base (chain id ' + (/^0x[0-9a-fA-F]{1,16}$/.test(rs[0]) ? rs[0].toLowerCase() : 'not a hex number') + ')' }
      const paused = {}
      PAUSE_FEATURES.forEach((f, i) => { const v = rs[1 + i]; paused[f] = typeof v === 'string' && WORD.test(v) && (BigInt(v) === 0n || BigInt(v) === 1n) ? BigInt(v) === 1n : null })
      const sr = rs[1 + PAUSE_FEATURES.length]
      const words = typeof sr === 'string' && /^0x[0-9a-fA-F]{320}$/.test(sr) ? sr.slice(2).match(/.{64}/g).map((x) => BigInt('0x' + x)) : null
      const answer = words ? words[1] : null, started = words ? words[2] : null
      // A round that is not complete (updatedAt 0, or answered in an earlier round) is no status, as the server reads it
      // (chainlink.mjs decodeSequencer; pre-merge audit, 09.12).
      const complete = words ? words[3] > 0n && words[4] >= words[0] : false
      // A head that is not current (stopped, or ahead of this clock) says nothing about the sequencer now: unknown, never
      // `up` (outside review, 08.12). The pauses stay what that block said; the decision is unknown either way.
      const headAge = Math.round(now() / 1000 - time)
      const headCurrent = Math.abs(headAge) <= HEAD_STALE_S
      const sequencer = headCurrent && words && complete && (answer === 0n || answer === 1n) && started > 0n && started <= BigInt(time + HEAD_STALE_S)
        ? { state: answer === 1n ? 'down' : time - Number(started) < SEQUENCER_GRACE_S ? 'grace' : 'up', status_since: new Date(Number(started) * 1000).toISOString() }
        : { state: 'unknown', status_since: null }
      return { block, block_time: new Date(time * 1000).toISOString(), head_age_s: headAge, paused, sequencer }
    } catch (e) { return { error: String(e && e.message || e).replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>').slice(0, 160) } }
  }
  /**
   * A decision that would allow a buy on Base, held to the chain: a paused token is `paused` whatever failOpen says,
   * and so is a sequencer that is not known to be up (down, in its grace hour, unread, or a head that is not current):
   * that is no price, not a check that could not be made (pre-merge audit, 09.12). A pause that could not be read, with
   * the sequencer up, is `unknown`, and failOpen decides it. Any other decision is returned as it is.
   */
  // One read of each Robinhood list in flight at a time, shared by the decisions that ask meanwhile (a batch); dropped
  // the moment it settles, so nothing is kept between buys: a halt can start any minute.
  const listInFlight = new Map()
  function readRobinhoodList (url) {
    let p = listInFlight.get(url)
    if (!p) {
      p = (async () => {
        const r = await fetchImpl(url, { ...FETCH_FRESH, signal: AbortSignal.timeout(timeoutMs), headers })
        if (!r || r.status !== 200) throw new Error(`HTTP ${r ? r.status : 'nothing'}`)
        // The HTTP Date as parsed: NaN when absent or garbled; undatedOrStale decides what that means, in one place.
        const date = r.headers && typeof r.headers.get === 'function' ? Date.parse(r.headers.get('date') || '') : NaN
        return { body: await readJsonCapped(r), date }
      })()
      listInFlight.set(url, p)
      p.then(() => listInFlight.delete(url), () => listInFlight.delete(url))
    }
    return p
  }
  const cleanErr = (e) => String(e && e.message || e).replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>').slice(0, 160)
  // A list is a reading of now only when it says when it was made, and that is within ROBINHOOD_LIST_MAX_AGE_S of this
  // clock either way: no time at all (a cache that dropped the HTTP Date) is no reading of now, never more believed
  // than a dated one (outside review of #541, round 2). null when the list may be read; otherwise why not.
  const undatedOrStale = (ms, what) => {
    // No time, or one that is not a time (a garbled HTTP Date parses to NaN): no reading of now.
    if (!Number.isFinite(ms)) return `${what} carries no time (no HTTP Date${what === 'the price list' ? ', no generatedAt' : ''}), so it is no reading of now`
    const age = Math.round((now() - ms) / 1000)
    return Math.abs(age) > ROBINHOOD_LIST_MAX_AGE_S ? `${what} is dated ${age} s from this clock` : null
  }
  const onRobinhood = (x, token) => x && Array.isArray(x.deployments) && x.deployments.some((d) => d && String(d.chainId) === String(CHAIN_ID.robinhood) && String(d.contractAddress).toLowerCase() === token)
  // Robinhood writes "" for no pending multiplier, and numbers as decimal strings: absent or "" is none; a number is
  // read; anything else is undefined, never "none".
  const multOf = (v) => (v == null || v === '' ? null : typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^\d{1,9}(\.\d{1,18})?$/.test(v) ? Number(v) : undefined)
  /**
   * Robinhood's own word on one token (0.7.0), each list read on its own so one that fails never hides what the other
   * said: { assets, prices }. assets is { status, multiplier, pending, symbol }, { absent: true } (a list read now
   * without the token), or { error }; prices is { halted } (true when any quote for the token says halted, false only
   * for exactly one quote saying not halted, else null) or { error }. A list dated more than ROBINHOOD_LIST_MAX_AGE_S
   * from this clock (its HTTP Date, or the quote's generatedAt), or carrying no time at all, is { error }. Never throws.
   */
  async function readRobinhoodIssuer (token) {
    // Robinhood's APIs send no CORS headers: a page or a worker cannot read them, and says so instead of trying.
    if (IN_BROWSER) { const error = 'Robinhood\'s lists cannot be read from a browser (no CORS headers)'; return { assets: { error }, prices: { error } } }
    const [ra, rp] = await Promise.allSettled([readRobinhoodList(ROBINHOOD_ASSETS), readRobinhoodList(ROBINHOOD_PRICES)])
    let assets
    if (ra.status === 'rejected') assets = { error: `the asset list could not be read (${cleanErr(ra.reason)})` }
    else if (!ra.value.body || !Array.isArray(ra.value.body.assets)) assets = { error: 'the asset list is not the shape the guard reads' }
    else if (undatedOrStale(ra.value.date, 'the asset list')) assets = { error: undatedOrStale(ra.value.date, 'the asset list') }
    else {
      const a = ra.value.body.assets.find((x) => onRobinhood(x, token))
      assets = !a ? { absent: true } : {
        symbol: typeof a.tokenSymbol === 'string' && SYMBOL.test(a.tokenSymbol) ? a.tokenSymbol : null,
        // Only a status of the issuer's own shape is repeated; anything else is no status.
        status: typeof a.status === 'string' && /^[A-Z][A-Z_]{0,63}$/.test(a.status) ? a.status : null,
        multiplier: multOf(a.currentMultiplier) ?? null,
        pending: multOf(a.pendingMultiplier),
      }
    }
    let prices
    if (rp.status === 'rejected') prices = { error: `the price list could not be read (${cleanErr(rp.reason)})` }
    else if (!rp.value.body || !Array.isArray(rp.value.body.quotes)) prices = { error: 'the price list is not the shape the guard reads' }
    else {
      const quotes = rp.value.body.quotes.filter((q) => onRobinhood(q, token))
      // A halt read is a stop, whatever else the list says; "not halted" needs exactly one current quote saying so.
      if (quotes.some((q) => q && q.isTradingHalt === true)) prices = { halted: true }
      else {
        const at = quotes.length === 1 && typeof quotes[0].generatedAt === 'string' && Number.isFinite(Date.parse(quotes[0].generatedAt)) ? Date.parse(quotes[0].generatedAt) : rp.value.date
        prices = undatedOrStale(at, 'the price list') ? { error: undatedOrStale(at, 'the price list') }
          : { halted: quotes.length === 1 && quotes[0].isTradingHalt === false ? false : null }
      }
    }
    return { assets, prices }
  }
  /** The token's own paused() at Robinhood Chain's latest block: { block, block_time, head_age_s, paused } or { error }. */
  async function readRobinhoodChain (token) {
    try {
      const [head] = await rpcBatch([{ method: 'eth_getBlockByNumber', params: ['latest', false] }], robinhoodRpcUrl)
      const h = head && typeof head === 'object' ? head : null
      const block = h && /^0x[0-9a-fA-F]{1,16}$/.test(String(h.number)) ? Number(BigInt(h.number)) : null
      const time = h && /^0x[0-9a-fA-F]{1,16}$/.test(String(h.timestamp)) ? Number(BigInt(h.timestamp)) : null
      if (block == null || time == null) return { error: 'no block' }
      const rs = await rpcBatch([{ method: 'eth_chainId', params: [] }, { method: 'eth_call', params: [{ to: token, data: PAUSED }, '0x' + block.toString(16)] }], robinhoodRpcUrl)
      // Only a hex chain id is read or repeated: an error item, or anything else, is a node that did not say.
      if (typeof rs[0] !== 'string' || !/^0x[0-9a-fA-F]{1,16}$/.test(rs[0])) return { error: 'the RPC did not say its chain id' }
      if (rs[0].toLowerCase() !== ROBINHOOD_CHAIN_HEX) return { error: 'the RPC is not Robinhood Chain (chain id ' + rs[0].toLowerCase() + ')' }
      const v = rs[1]
      const paused = typeof v === 'string' && WORD.test(v) && (BigInt(v) === 0n || BigInt(v) === 1n) ? BigInt(v) === 1n : null
      return { block, block_time: new Date(time * 1000).toISOString(), head_age_s: Math.round(now() / 1000 - time), paused }
    } catch (e) { return { error: cleanErr(e) } }
  }
  /**
   * A decision that would allow a buy on Robinhood Chain, held to the issuer and the token (0.7.0), in this order:
   * what was read against the buy (paused() true, a halt, a token the asset list does not have, an asset not active, a
   * pending multiplier) refuses, whatever failOpen says and whatever else could not be read; then a chain not read or a
   * head not current is `unknown` and never bought (no price is current); only then is a list or a field not read
   * `unknown`, which failOpen decides.
   */
  async function withRobinhood (d, tokenAddress) {
    const token = String(tokenAddress).toLowerCase()
    const [{ assets: A, prices: P }, c] = await Promise.all([readRobinhoodIssuer(token), readRobinhoodChain(token)])
    const onchain = c.error ? { error: c.error } : c
    const errors = [A.error, P.error].filter(Boolean)
    const issuer = { symbol: A.symbol ?? null, status: A.status ?? null, multiplier: A.multiplier ?? null, pending: A.absent || A.error ? null : A.pending, halted: P.error ? null : P.halted, on_asset_list: A.error ? null : !A.absent, errors }
    const at = { onchain, issuer }
    const stop = (code, why) => ({ ...d, ...at, allow: false, decision: 'paused', reason_code: code, reason: `${tokenAddress}${d.decision === 'listed' ? ' is listed, but' : ' (not confirmed as listed):'} ${why}. Not buying, whatever failOpen says.` })
    const noPrice = (why, code) => ({ ...d, ...at, allow: false, decision: 'unknown', reason_code: code, reason: `${tokenAddress}: ${why}. Not buying while Robinhood Chain's head is not known to be current, whatever failOpen says.` })
    const unknown = (why, code) => ({ ...d, ...at, allow: failOpen, decision: 'unknown', reason_code: code, reason: `${tokenAddress}: ${why}. ${failOpen ? 'Allowed because failOpen is set.' : 'Not buying on what could not be read.'}` })
    if (!c.error && c.paused === true) return stop('paused', `the token says it is paused (paused(), read from Robinhood Chain at block ${c.block})`)
    if (P.halted === true) return stop('halted', `Robinhood reports trading in the share halted (isTradingHalt, its price list read now)`)
    // A token Robinhood's own asset list does not have, read now, is the issuer saying it is not theirs: no outage.
    if (A.absent) return { ...d, ...at, allow: false, decision: 'unknown', reason_code: 'not_on_issuer_list', reason: `${tokenAddress} was answered as listed, but Robinhood's own asset list, read just now, does not have it on Robinhood Chain. Not buying, whatever failOpen says.` }
    if (!A.error && A.status !== null && A.status !== ROBINHOOD_ACTIVE) return stop('issuer_inactive', `Robinhood lists the asset as ${A.status}, not active`)
    // Pending as the server reads it (check_before_buy's multiplier_not_pending): set, and not the current one.
    if (!A.error && A.pending != null && A.pending !== A.multiplier) return stop('multiplier_pending', `Robinhood lists a pending multiplier (${A.pending}, now ${A.multiplier ?? 'not given'}): a corporate action is due`)
    if (c.error) return noPrice(`the token's paused() and Robinhood Chain's head could not be read (${c.error})`, 'chain_unreadable')
    if (c.head_age_s < -HEAD_STALE_S) return noPrice(`Robinhood Chain's latest block from the RPC is ${-c.head_age_s} s ahead of this clock: the RPC or the clock is wrong`, 'head_ahead')
    if (c.head_age_s > HEAD_STALE_S) return noPrice(`Robinhood Chain's latest block from the RPC is ${c.head_age_s} s old: the chain or the RPC has stopped, and no price is current`, 'head_stale')
    if (errors.length) return unknown(`Robinhood's ${errors.join('; ')}; a halt not read is not "not halted"`, 'issuer_status_unread')
    const unread = [P.halted === null ? 'isTradingHalt (exactly one quote for the token)' : null, A.status === null ? 'the asset\'s status' : null, A.pending === undefined ? 'the pending multiplier' : null].filter(Boolean)
    if (unread.length) return unknown(`Robinhood's lists did not say ${unread.join(', ')} for ${A.symbol || 'the token'}`, 'issuer_status_unread')
    if (c.paused !== false) return unknown(`paused() did not answer true or false at block ${c.block}; a pause not read is not "not paused"`, 'pause_unread')
    return { ...d, ...at }
  }

  async function withChain (d, { chain, tokenAddress }) {
    if (!chainCheck || !d || d.allow !== true) return d
    if (chain === 'robinhood') return withRobinhood(d, tokenAddress)
    if (chain !== 'base') return d
    const c = await readChain(String(tokenAddress).toLowerCase())
    const onchain = c.error ? { error: c.error } : c
    const unknown = (why, code) => ({ ...d, allow: failOpen, decision: 'unknown', reason_code: code, reason: `${tokenAddress}: ${why}. ${failOpen ? 'Allowed because failOpen is set.' : 'Not buying on a chain that could not say.'}`, onchain })
    const noPrice = (why, code) => ({ ...d, allow: false, decision: 'unknown', reason_code: code, reason: `${tokenAddress}: ${why}. Not buying while Base's sequencer is not known to be up, whatever failOpen says.`, onchain })
    if (c.error) return noPrice(`its pause and Base's sequencer could not be read from the chain (${c.error})`, 'chain_unreadable')
    // A pause read true is the issuer's own word: never bought. It is told before anything the chain could not say.
    const pausedNow = PAUSE_REFUSES.filter((f) => c.paused[f] === true)
    if (pausedNow.length) return { ...d, allow: false, decision: 'paused', reason_code: 'paused', reason: `${tokenAddress}${d.decision === 'listed' ? ' is listed, but the issuer has' : ' (not confirmed as listed) reports'} paused ${pausedNow.join(' and ')} on chain (isPaused, read from Base at block ${c.block}). Not buying, whatever failOpen says.`, onchain }
    if (c.head_age_s < -HEAD_STALE_S) return noPrice(`Base's latest block from the RPC is ${-c.head_age_s} s ahead of this clock: the RPC or the clock is wrong, and nothing current can be said`, 'head_ahead')
    if (c.head_age_s > HEAD_STALE_S) return noPrice(`Base's latest block from the RPC is ${c.head_age_s} s old: the sequencer or the RPC has stopped, and no price is current`, 'head_stale')
    if (c.sequencer.state === 'down') return noPrice(`Base's sequencer is down (Chainlink's uptime feed, since ${c.sequencer.status_since}): no price is current`, 'sequencer_down')
    if (c.sequencer.state === 'grace') return noPrice(`Base's sequencer came back up at ${c.sequencer.status_since}, less than ${SEQUENCER_GRACE_S / 60} minutes ago: prices may still be catching up`, 'sequencer_grace')
    if (c.sequencer.state !== 'up') return noPrice('Base\'s sequencer uptime feed did not answer a complete status', 'sequencer_unknown')
    if (PAUSE_REFUSES.some((f) => c.paused[f] !== false)) return unknown(`isPaused(${PAUSE_REFUSES.filter((f) => c.paused[f] !== false).join(', ')}) did not answer true or false at block ${c.block}; a pause not read is not "not paused"`, 'pause_unread')
    return { ...d, onchain }
  }

  const invalid = (why) => ({ allow: false, decision: 'invalid_input', reason_code: 'invalid_input', reason: why, use_instead: null, verify: null })
  // A 503 that says the chain contradicts the issuer's list for this address (proofofstock.com's list locks) is an
  // answer, not an outage: failOpen never turns it into a buy (outside review, 25.11). Any other 503 is an outage.
  const couldNot = (tokenAddress, chain, v) => {
    const reason = v.body && typeof v.body.reason === 'string' && REASON_ID.test(v.body.reason) ? v.body.reason : null
    // The server holds no issuer list young enough to answer from (verify.mjs, reason registry_unavailable; a server
    // older than 0.6.9 says it only in error). That is the issuer's source unread, not our outage: never a buy, whatever
    // failOpen says (README; review 11.12).
    if (reason === 'registry_unavailable' || (v.body && v.body.error === 'registry unavailable')) {
      return { allow: false, decision: 'unknown', reason_code: 'registry_unavailable', source_down: 'registry_unavailable', reason: `Could not check ${tokenAddress} on ${chain}: the server holds no issuer list read lately (registry_unavailable). Not buying while the issuer's own source cannot be read, whatever failOpen says (source_down: registry_unavailable).`, use_instead: null, verify: null }
    }
    const contradicted = CONTRADICTED.has(reason)
    // The server marks every hold `held: true` (verify.mjs), whatever its reason: a hold this guard has no name for (a
    // reason added after this version) is a hold too, never an outage for failOpen (outside review, 15.12).
    const heldNew = NEW_LISTING_HELD.has(reason) || Boolean(v.body && v.body.held === true)
    // An answer that came back but is malformed (a listed answer without a ticker-shaped symbol, an answer about another
    // address) is not an outage: the server answered, wrongly. failOpen never turns it into a buy (pre-merge audit, 08.12).
    const wrongShape = v.malformed === true
    // failOpen is for an outage, never for an address a listed answer would be refused for (outside review, 12.12): on
    // Base, one without the issuer's form. And a 429 is no outage: it is this caller over its limit, which an agent can
    // bring about on purpose.
    const prefix = ISSUER_ADDRESS_PREFIX[chain]
    const wrongForm = Boolean(prefix) && !String(tokenAddress).toLowerCase().startsWith(prefix)
    const limited = v.status === 'rate_limited'
    // A 200 with no verdict in it (noVerdictOf) takes the outage's path: failOpen decides, under its own code (review, 26.12).
    const noVerdict = v.status === 'no_verdict'
    const allow = contradicted || heldNew || wrongShape || wrongForm || limited ? false : failOpen
    // The server's own error text is not repeated: only its reason code, or what this guard saw (status, HTTP code, and
    // for no verdict the guard's own words on why).
    const saw = noVerdict ? String(v.body && v.body.error || 'HTTP 200 with no verdict in it').replace(/[^\w .,:()'/+-]/g, '').slice(0, 160) : v.http ? `HTTP ${v.http}` : String(v.body && v.body.error || v.status).replace(/[^\w .,:()'-]/g, '').slice(0, 120)
    return { allow, decision: 'unknown', reason_code: contradicted || NEW_LISTING_HELD.has(reason) ? reason : heldNew ? 'listing_held' : wrongShape ? 'malformed' : wrongForm ? 'prefix_mismatch' : limited ? 'rate_limited' : noVerdict ? 'no_verdict' : 'registry_unavailable', reason: `Could not check ${tokenAddress} on ${chain} (${reason ? 'no verdict: ' + reason : saw}). ${contradicted ? 'The chain contradicts the issuer list for it: not buying, whatever failOpen says.' : heldNew ? 'A new listing still in its hold: not buying, whatever failOpen says; a genuine listing leaves the hold by itself.' : wrongShape ? 'The answer is malformed: not buying, whatever failOpen says.' : wrongForm ? `It does not have the address form of every ${ISSUER_OF[chain]} stock token (${prefix}…): not buying, whatever failOpen says.` : limited ? 'The check was refused for the rate limit, which is not an outage: not buying, whatever failOpen says.' : noVerdict ? (allow ? 'No verdict was read; allowed because failOpen is set.' : 'No verdict was read: not buying a token that could not be checked.') : allow ? 'Allowed because failOpen is set.' : 'Not buying a token that could not be checked.'}`, use_instead: null, verify: v.body }
  }

  /**
   * The decision before a buy. Never throws.
   * @param {object} p
   * @param {'base'|'robinhood'} p.chain
   * @param {string} p.tokenAddress     the contract the agent is about to buy
   * @param {string} [p.claimedSymbol]  what the user asked for (NVDA, TSLAc, ...): a listed token of ANOTHER stock is refused too
   */
  async function decideBuy (input) {
    // null, a number or a string is bad input too, answered, never thrown (README: "Never throws on bad input").
    const { chain, tokenAddress, claimedSymbol, usd, spentLast24hUsd = 0 } = input && typeof input === 'object' ? input : {}
    if (!CHAINS.has(chain)) return invalid(`chain must be base or robinhood, not ${String(chain)}`)
    if (!ADDRESS.test(String(tokenAddress))) return invalid('tokenAddress must be 0x followed by 40 hex characters')
    // The policy first, on what was asked: nothing is looked up for a buy the policy refuses anyway.
    const spent = policy ? spentSoFar(spentLast24hUsd) : 0
    if (policy) { const p = policyGate({ symbol: claimedSymbol || null, usd, spent }); if (p) return p }
    // Held against the day now, before the first await: a second call in flight sees these dollars as spent.
    const hold = policy ? holdFor(usd) : null
    try {
      const v = await verify(chain, tokenAddress)
      // An outage allowed by failOpen is held to the chain too: a paused token is never bought.
      // With a policy it is held to it as well: failOpen never skips the stock lists or the human's approval (rebase, 09.12).
      if (v.status !== 'ok') return settleHold(await afterDecide(await withChain(couldNot(tokenAddress, chain, v), { chain, tokenAddress }), { chain, tokenAddress, usd, spent }), hold, usd, spentLast24hUsd)
      return settleHold(await afterDecide(await withChain(await decide(v.body, { chain, tokenAddress, claimedSymbol }), { chain, tokenAddress }), { chain, tokenAddress, usd, spent }), hold, usd, spentLast24hUsd)
    } catch (e) { if (hold != null) holds.delete(hold); throw e }
  }

  // ── the policy, for beforeBuy and beforeBuyMany ──
  const refusedBy = (rule, why, verifyBody = null) => ({ allow: false, decision: 'policy', policy_rule: rule, reason_code: rule, reason: `${why} Not buying: the spending policy refuses it.`, use_instead: null, verify: verifyBody })
  function spentSoFar (extra) {
    const since = now() - POLICY_DAY_MS
    const mine = recorded.filter((r) => r.at > since).reduce((t, r) => t + r.usd, 0)
    return typeof extra === 'number' && Number.isFinite(extra) && extra >= 0 ? mine + heldNow() + extra : NaN
  }
  /** The dollars of the live holds; a hold past POLICY_HOLD_MS is dropped here. */
  function heldNow () {
    const t = now()
    let sum = 0
    for (const [id, h] of holds) { if (t - h.at >= POLICY_HOLD_MS) holds.delete(id); else sum += h.usd }
    return sum
  }
  function holdFor (usd) { const id = 'h' + (++holdSeq); holds.set(id, { usd, at: now() }); return id }
  // A decision keeps its hold only when it allows the buy; any other gives the dollars back at once. An allow is never
  // handed out on a hold that ran out while it was decided (a human's approval can take longer than POLICY_HOLD_MS, and
  // another buy may have taken the room meanwhile; outside review of #472, 11.12): the hold is checked again now. A live
  // one starts its POLICY_HOLD_MS again from the allow; one that ran out is taken again only if the day, as it stands
  // now, still has room for it, and otherwise the buy is refused (max_per_day).
  function settleHold (d, id, usd, extra) {
    if (id == null) return d
    if (!(d && d.allow === true)) { holds.delete(id); return d }
    heldNow()
    const live = holds.get(id)
    if (live) { live.at = now(); return { ...d, hold_id: id } }
    // The dollars only: the stock lists and the approval were held in afterDecide, for this very decision.
    const c = policyCheck(policy, { usd, spentUsd: spentSoFar(extra) })
    if (!c.ok && c.rule !== 'ticker_not_allowed' && c.rule !== 'ticker_denied') return refusedBy(c.rule, `The hold on this buy's dollars ran out while it was decided (${POLICY_HOLD_MS / 60000} minutes), and the day no longer has room for it: ${c.why}`, d.verify)
    return { ...d, hold_id: holdFor(usd) }
  }
  // The amounts, and the ticker as claimed (a missing claim passes here and is held below, to the verified symbol).
  function policyGate ({ symbol, usd, spent, totalUsd = null }) {
    const c = policyCheck(policy, { ticker: symbol, usd, spentUsd: spent, totalUsd })
    if (!c.ok && !(symbol == null && c.rule === 'ticker_not_allowed')) return refusedBy(c.rule, c.why)
    return null
  }
  /**
   * The policy's maxGapPct (owner, 12.12): how far the token's on-chain price is from the issuer's reference, as the
   * passport's latest.premium says it, either way. It fails closed: a gap that cannot be read, a reading or a reference
   * that is not current, and a reference frozen since the close are refusals, each with its own gap_reason. failOpen
   * does not reach here: a limit the caller set is the caller's condition, and an unknown gap does not meet it.
   */
  async function gapCheck (chain, tokenAddress) {
    const limit = policy.maxGapPct
    const no = (reason, why, gap = null) => ({ ok: false, reason, why, gap: { premium: null, limit_pct: limit, ...gap } })
    const v = await get(`${endpoint}/api/passport?chain=${chain}&address=${String(tokenAddress).toLowerCase()}`)
    const b = v.body
    // A rate limit is said as one: an agent (or a human who just said yes) can ask again in a minute (outside review
    // of #508, 12.12: a passport costs 3 units of 60 a minute).
    if (v.status === 'rate_limited') return no('gap_unknown', `The gap to the issuer's price could not be read: proofofstock.com's rate limit (HTTP 429). Ask again in a minute; until then the policy's ${limit}% limit cannot be held.`, { rate_limited: true })
    if (v.status !== 'ok' || !b || typeof b !== 'object') return no('gap_unknown', `The gap to the issuer's price could not be read (${v.http ? 'HTTP ' + v.http : v.status}), so the policy's ${limit}% limit cannot be held.`)
    if (String(b.address).toLowerCase() !== String(tokenAddress).toLowerCase()) return no('gap_unknown', 'The gap answer is about another address, so the policy\'s gap limit cannot be held.')
    const frozen = b.market && typeof b.market.reference_frozen_since === 'string' && Number.isFinite(Date.parse(b.market.reference_frozen_since)) ? new Date(Date.parse(b.market.reference_frozen_since)).toISOString() : null
    if (frozen) return no('reference_frozen', `The issuer's price has been frozen since ${frozen} (the US market is not in its regular session) while the pools trade on, so the gap measures the market moving, not the token: the policy's ${limit}% limit cannot be held until the issuer prices it again.`, { reference_frozen_since: frozen })
    const l = b.latest
    const notes = Array.isArray(b.notes) ? b.notes.filter((n) => typeof n === 'string') : []
    const at = l && typeof l.observed_at === 'string' && Number.isFinite(Date.parse(l.observed_at)) ? new Date(Date.parse(l.observed_at)).toISOString() : null
    if (!l || notes.includes('reading_stale') || !(typeof l.age_s === 'number' && Number.isFinite(l.age_s) && l.age_s >= 0 && l.age_s <= GAP_READING_MAX_AGE_S)) return no('gap_stale', `The newest reading of the gap is ${l && Number.isFinite(l.age_s) ? l.age_s + ' s old' : 'missing'} (at most ${GAP_READING_MAX_AGE_S} s), so the policy's ${limit}% limit cannot be held.`, { observed_at: at })
    const held = notes.find((n) => n === 'no_reference' || n.startsWith('reference_held'))
    if (held) return no('gap_stale', `The issuer's reference is not current (${REASON_ID.test(held) ? held : 'reference_held'}), so the policy's ${limit}% limit cannot be held.`, { observed_at: at })
    const premium = l.premium
    if (!(typeof premium === 'number' && Number.isFinite(premium))) {
      const r = typeof l.premium_refused === 'string' && REASON_ID.test(l.premium_refused) ? l.premium_refused : null
      return no('gap_unknown', `No gap to the issuer's price is measured for it${r ? ' (' + r + ')' : ''}, so the policy's ${limit}% limit cannot be held.`, { observed_at: at, premium_refused: r })
    }
    const gap = { premium, limit_pct: limit, observed_at: at }
    const pct = Math.round(Math.abs(premium) * 10000) / 100
    // Hundredths of a percent, so a limit of 3 holds a gap of 0.03 as within, never as 3.0000000000000004.
    if (Math.round(Math.abs(premium) * 10000) > Math.round(limit * 100)) return { ok: false, reason: 'over_limit', why: `The token's on-chain price is ${pct}% ${premium > 0 ? 'above' : 'below'} the issuer's price, more than the policy's ${limit}%.`, gap }
    return { ok: true, gap }
  }
  // A buy the registry allows is held to the policy again, now by the stock the answer names, then asked of the human
  // above the threshold. A refusal is passed on as it is.
  async function afterDecide (d, { chain, tokenAddress, usd, spent }) {
    if (!policy || !d.allow) return d
    // Only a symbol in the shape of a ticker is held to the lists and repeated (outside review, 12.12): under failOpen the
    // answer may be an error body, and its text is not ours to repeat.
    const sym = d.verify ? symbolOf(d.verify.symbol) : null
    // A stock the answer does not name cannot be held to a list: refused, never let through (outside review, 08.12).
    if (sym == null && (policy.allowTickers || policy.denyTickers)) return refusedBy('ticker_not_allowed', 'The answer does not name the stock, so the stock lists of the policy cannot be held.', d.verify)
    // The answer's symbol is the issuer's, read by its case (an empty issuer is one, never a claim: underlyingOf).
    const c = policyCheck(policy, { ticker: sym, usd, spentUsd: 0, issuer: typeof d.verify.issuer === 'string' ? d.verify.issuer : '', underlying: d.verify.underlying_symbol })
    if (!c.ok && (c.rule === 'ticker_denied' || c.rule === 'ticker_not_allowed')) return refusedBy(c.rule, c.why, d.verify)
    // The gap before the human: nobody is asked to approve a buy the gap refuses anyway.
    if (policy.maxGapPct != null) {
      const g = await gapCheck(chain, tokenAddress)
      if (!g.ok) return { ...refusedBy('max_gap', g.why, d.verify), gap_reason: g.reason, gap: g.gap }
      d = { ...d, gap: g.gap }
    }
    if (needsApproval(policy, usd)) {
      let yes = false, approval = approve ? 'no' : 'unavailable'
      if (approve) { try { yes = (await approve({ chain, tokenAddress: String(tokenAddress).toLowerCase(), symbol: sym, usd, spentLast24hUsd: spent })) === true; approval = yes ? 'yes' : 'no' } catch (_) { yes = false; approval = 'error' } }
      if (!yes) return { ...refusedBy('needs_approval', `$${usd} is above the policy's $${policy.approveAboveUsd}, which needs the user's approval${approve ? ', and it was not given' : ', and this guard has no way to ask for it (createGuard({ approve }))'}.`, d.verify), approval }
      // The human may take any time: the gap read before asking can be past GAP_READING_MAX_AGE_S, or from before the
      // close, by the time they say yes. It is read again now, and the allow goes out on that reading only (outside
      // review of #508, 12.12).
      if (policy.maxGapPct != null) {
        const g = await gapCheck(chain, tokenAddress)
        if (!g.ok) return { ...refusedBy('max_gap', `Approved, but the gap read again after the approval no longer holds: ${g.why}`, d.verify), gap_reason: g.reason, gap: g.gap, approval: 'yes' }
        d = { ...d, gap: g.gap }
      }
      return { ...d, approved: true, approval: 'yes' }
    }
    return d
  }
  /**
   * Tell the guard a buy went through, for the policy's rolling day (this process only). `hold` is the decision's
   * hold_id: that hold becomes the record, and no other hold is touched, even when that one has already ended (outside
   * review of #472, 11.12: a hold that had ended freed another buy's). Without it, the oldest live hold of the same
   * dollars does, so a caller that records by dollars alone never counts one buy twice.
   */
  // `at` is in milliseconds, and never earlier than now: a buy is reported after it is made, and an earlier stamp (seconds
  // taken for milliseconds, a day-old receipt) would drop it out of the day at once (outside review, 12.12). A later one
  // is kept, which only holds the day longer. What a hold held is recorded at least: a smaller usd than the allow's
  // never frees its dollars (outside review, 12.12).
  function recordBuy ({ usd, at = now(), hold = null } = {}) {
    if (!usdOk(usd) || !Number.isFinite(at)) throw new Error('recordBuy needs { usd } in dollars')
    let amount = usd
    if (hold != null) { const h = holds.get(hold); if (h && h.usd > amount) amount = h.usd; holds.delete(hold) }
    else { heldNow(); for (const [id, h] of holds) if (h.usd === usd) { holds.delete(id); break } }
    recorded.push({ usd: amount, at: Math.max(at, now()) })
    const since = now() - POLICY_DAY_MS
    for (let i = recorded.length - 1; i >= 0; i--) if (recorded[i].at <= since) recorded.splice(i, 1)
  }

  /** A buy the guard allowed that will not be made: its dollars go back to the day. Takes the decision or its hold_id. */
  function releaseBuy (d) {
    const id = d && typeof d === 'object' ? d.hold_id : d
    return id != null && holds.delete(id)
  }

  /** beforeBuy for several tokens of one chain, asked in batches. Never throws; one decision per input, in order. */
  async function decideMany (chain, tokens, { spentLast24hUsd = 0 } = {}) {
    if (!CHAINS.has(chain)) return (tokens || []).map(() => invalid(`chain must be base or robinhood, not ${String(chain)}`))
    const list = Array.isArray(tokens) ? tokens : []
    const okIdx = list.map((t, i) => (ADDRESS.test(String(t && t.tokenAddress)) ? i : -1)).filter((i) => i >= 0)
    const out = list.map(() => invalid('tokenAddress must be 0x followed by 40 hex characters'))
    if (!okIdx.length) return out
    // With a policy, each buy is held to it as if the ones before it in the list went through: the day's limit is the
    // whole list's, in order, and a buy refused here is not counted.
    let running = policy ? spentSoFar(spentLast24hUsd) : 0
    const asked = [], held = new Map()
    for (const i of okIdx) {
      const t = list[i]
      if (policy) {
        const p = policyGate({ symbol: t.claimedSymbol || null, usd: t.usd, spent: running })
        if (p) { out[i] = p; continue }
        running += t.usd
        held.set(i, holdFor(t.usd))
      }
      asked.push(i)
    }
    if (!asked.length) return out
    try {
      const v = await verifyMany(chain, asked.map((i) => list[i].tokenAddress))
      for (let k = 0; k < asked.length; k++) {
        const t = list[asked[k]]
        const d = await withChain(v.status !== 'ok' ? couldNot(t.tokenAddress, chain, v) : await decide(v.body.results[k], { chain, tokenAddress: t.tokenAddress, claimedSymbol: t.claimedSymbol }), { chain, tokenAddress: t.tokenAddress })
        out[asked[k]] = settleHold(await afterDecide(d, { chain, tokenAddress: t.tokenAddress, usd: t.usd, spent: running }), held.get(asked[k]), t.usd, spentLast24hUsd)
        held.delete(asked[k])
      }
    } finally { for (const id of held.values()) holds.delete(id) }
    return out
  }

  // ── the journal ──
  // What is kept of an outcome: the question as asked (never a wallet: the guard is not given one) and the answer's
  // stable codes. No reason text, no verify body, no URL: nothing a page or a server wrote, nothing secret.
  function entry (kind, input, d) {
    // Read field by field, each read caught: an input whose getters throw is recorded as far as it can be, never
    // thrown again from here (the journal must not change what the caller gets).
    const src = input && typeof input === 'object' ? input : {}
    const i = {}
    for (const k of ['chain', 'tokenAddress', 'claimedSymbol', 'usd']) { try { i[k] = src[k] } catch (_) { i[k] = undefined } }
    return {
      at: new Date(now()).toISOString(), kind,
      chain: CHAINS.has(i.chain) ? i.chain : null,
      token: ADDRESS.test(String(i.tokenAddress)) ? String(i.tokenAddress).toLowerCase() : null,
      symbol: (d && d.verify && symbolOf(d.verify.symbol)) || symbolOf(i.claimedSymbol) || null,
      usd: usdOk(i.usd) ? i.usd : null,
      allow: Boolean(d && d.allow === true),
      decision: d ? d.decision : 'error',
      code: d ? (typeof d.reason_code === 'string' && REASON_ID.test(d.reason_code) ? d.reason_code : null) : 'error',
      policy_rule: (d && d.policy_rule) || null,
      gap_reason: (d && d.gap_reason) || null,
      fail_open: Boolean(d && d.allow === true && d.decision === 'unknown'),
      hold_id: (d && d.hold_id) || null,
      human: (d && d.approval) || null,
      action: d ? actionOf(d) : 'ask_again_later',
    }
  }
  /** beforeBuy, every outcome recorded in the journal (a throw too, as decision 'error', and thrown on). */
  async function beforeBuy (input) {
    let d
    try { d = await decideBuy(input) } catch (e) { jr.add(entry('beforeBuy', input, null)); throw e }
    d = { ...d, action: actionOf(d) }
    jr.add(entry('beforeBuy', input, d))
    return d
  }
  /** beforeBuyMany, one journal record per token, in the order given. */
  async function beforeBuyMany (chain, tokens, opts) {
    const list = Array.isArray(tokens) ? tokens : []
    let out
    try { out = await decideMany(chain, tokens, opts) } catch (e) { for (const t of list) jr.add(entry('beforeBuyMany', { ...(t && typeof t === 'object' ? t : {}), chain }, null)); throw e }
    out = out.map((d) => ({ ...d, action: actionOf(d) }))
    out.forEach((d, i) => jr.add(entry('beforeBuyMany', { ...(list[i] && typeof list[i] === 'object' ? list[i] : {}), chain }, d)))
    return out
  }
  /** The journal's records, oldest first (copies). journal.flush() waits for the file; journal.failures() counts what could not be written. */
  const journal = () => jr.read()
  journal.flush = () => jr.flush()
  journal.failures = () => jr.failures()

  return { verify, verifyMany, beforeBuy, beforeBuyMany, readChain, recordBuy, releaseBuy, policy, journal }
}
