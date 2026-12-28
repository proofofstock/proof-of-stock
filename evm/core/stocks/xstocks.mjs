// @ts-check
// evm/core/stocks/xstocks.mjs: xStocks' own list of its tokens (Backed), read from its public API for one network.
//
//   GET https://api.backed.fi/api/v2/public/assets?page=N&pageSize=100   no key
//   { nodes: [asset], page: { currentPage, hasNextPage } }      the first page is page=0
//
// One asset carries every network it is deployed on (deployments[]: { network, chainId, address, ... }), so one reader
// serves every chain: the caller names the network (XSTOCKS_NETWORKS), or several at once (readXstocksOn: one pass over
// the pages for all of them), and gets each network's records, in the
// shape evm/core/stocks/registries.mjs gives every issuer's. The list is not signed: it is the issuer's word over TLS.
//
// ⚠ ALL OR NOTHING, as in registries.mjs: a page that failed or is not the shape, a page that is not the one asked for, a
//   page read twice, a short page that says more follow, an asset or an address listed twice, a deployment whose network
//   and chain id do not go together, or two deployments of one asset on the network throws. The caller keeps its last
//   good list. A list returned short would read downstream as "these tokens are not xStocks".
// ⚠ ONE NETWORK'S FAULT IS ITS OWN. In a pass for several, a deployment that is not right fails its network and no other;
//   a page that is not right fails them all.
// ⚠ THE FIRST PAGE IS PROVED, NOT ASSUMED. Begun one page late, every page is still in order and the list is short by a
//   page: nothing in the pages says so. So each read also asks for the list with no page number, and the page the server
//   gives then must be the very page the read began with. Were the numbering ever to begin at 1, page 0 would be refused,
//   answer as another page, or come back twice, and each throws.
// ⚠ THE LIST GIVES NO TOTAL, so a list the server itself cut short cannot be told from a short list by one read.
//   `pageSize` lets a caller read again over other page edges (apps/stocks-verify-only.mjs confirmingLosses).
// ⚠ ONE PAGE IN MEMORY, NEVER THE LIST. An asset carries every network it is on, many times what a record keeps. So each
//   page becomes its records before the next one is asked for, and only the first page's ids are kept to prove it.
// ⚠ AN ASSET WITH NO DEPLOYMENT ON THE NETWORK IS LEFT OUT, and only then: it is counted (`not_deployed`), never guessed.
// ⚠ AN ADDRESS IS WRITTEN AS ITS CHAIN WRITES IT (address.mjs normAddress): lowercase hex on an EVM chain; a base58
//   address is never lowercased, since two different keys would become one.
// ⚠ TWO HALT FIELDS. An asset says whether trading is halted twice, and the two have been seen to differ. They must both
//   be there and agree; otherwise the halt is unknown (null) and says why, never "not halted".
// ⚠ NOT IN THE LIST, SO NOT IN THE RECORD: a price, a multiplier, a supply and a token pause. Each is null, never 0 or 1.

import { cappedJson } from './registries.mjs'
import { normAddress } from './address.mjs'

export const XSTOCKS_URL = 'https://api.backed.fi/api/v2/public/assets'
/** The page size asked for: the most the list gives. */
export const XSTOCKS_PAGE = 100
/** The number of the list's first page. */
export const XSTOCKS_FIRST_PAGE = 0
/** The most pages one read follows, and the most bytes one page may be. */
export const XSTOCKS_MAX_PAGES = 60
export const XSTOCKS_PAGE_MAX_BYTES = 4 * 1024 * 1024
const TIMEOUT_MS = 20_000
const TEXT_MAX = 200

/**
 * How the list names a network. chainId is what its deployments must carry (null for a chain with no EVM id).
 * @typedef {{ readonly network: string, readonly chainId: number | null }} XstocksNetwork
 */
/** Our chain name -> the list's network. A new chain is one line here. @type {Readonly<Record<string, XstocksNetwork>>} */
export const XSTOCKS_NETWORKS = Object.freeze(Object.assign(Object.create(null), {
  bsc: Object.freeze({ network: 'BinanceSmartChain', chainId: 56 }),
  solana: Object.freeze({ network: 'Solana', chainId: null }),
}))

/**
 * @typedef {object} XstocksRecord
 * @property {'xstocks'} issuer
 * @property {number | null} chain_id
 * @property {string} address            in the chain's canonical form
 * @property {string} symbol
 * @property {string | null} name
 * @property {string | null} isin        the xStock's own ISIN, not the share's
 * @property {string | null} underlying_symbol
 * @property {string | null} underlying_isin
 * @property {null} multiplier
 * @property {null} multiplier_pending
 * @property {null} multiplier_pending_at
 * @property {true} supplied             with supply_known false: the list reports no supply
 * @property {false} supply_known
 * @property {null} paused               the list publishes no token pause: unknown
 * @property {null} reference
 * @property {boolean | null} trading_halted
 * @property {HaltBasis} trading_halted_basis
 */
/** @typedef {'reported' | 'halt_fields_disagree' | 'not_reported'} HaltBasis */
/** @typedef {XstocksRecord[] & { source?: string, pages?: number, not_deployed?: number }} XstocksList */

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
/** A non-empty string of a sane length. @param {unknown} v @returns {v is string} */
const isText = (v) => typeof v === 'string' && v.trim() !== '' && v.length <= TEXT_MAX
/** @param {string} why @returns {Error} */
const bad = (why) => new Error(`xstocks: ${why}`)

/**
 * A text field that may be absent (null) but never of another kind.
 * @param {Record<string, unknown>} o
 * @param {string} key
 * @returns {string | null}
 */
function optionalText (o, key) {
  const v = o[key]
  if (v == null || v === '') return null
  if (!isText(v)) throw bad(`an asset whose ${key} is not a text`)
  return v
}

/**
 * Whether trading in an asset is halted, as the list says it in its two fields: a boolean only when both are booleans and
 * equal. Pure.
 * @param {unknown} asset
 * @returns {{ halted: boolean | null, basis: HaltBasis }}
 */
export function haltOf (asset) {
  const own = isObject(asset) ? asset.isTradingHalted : undefined
  const trading = isObject(asset) && isObject(asset.trading) ? asset.trading.isTradingHalted : undefined
  if (typeof own !== 'boolean' || typeof trading !== 'boolean') return { halted: null, basis: 'not_reported' }
  return own === trading ? { halted: own, basis: 'reported' } : { halted: null, basis: 'halt_fields_disagree' }
}

/**
 * The one deployment of an asset on the network, or null when it has none there. Throws when the entry is not the form
 * this reader knows: guessed at, a renamed network would read as "not deployed".
 * @param {unknown} asset
 * @param {XstocksNetwork} net
 * @returns {Record<string, unknown> | null}
 */
function deploymentOn (asset, net) {
  const list = isObject(asset) ? asset.deployments : null
  if (!Array.isArray(list)) throw bad('an asset without a deployments list')
  /** @type {Record<string, unknown> | null} */
  let found = null
  for (const d of list) {
    if (!isObject(d) || !isText(d.network) || !(d.chainId === null || Number.isInteger(d.chainId))) throw bad('a deployment without a network and a chain id')
    const named = d.network === net.network
    // A network with an EVM id is known by both; one without (null) by its name alone, as others share the null.
    if (named ? d.chainId !== net.chainId : net.chainId !== null && d.chainId === net.chainId) throw bad('a deployment whose network and chain id do not go together')
    if (!named) continue
    if (found) throw bad('an asset deployed twice on the network')
    found = d
  }
  return found
}

/**
 * One page's records for the network. `seen` is carried across the pages of one read.
 * @param {unknown[]} nodes
 * @param {XstocksNetwork} net
 * @param {(address: unknown) => string | null} norm
 * @param {{ ids: Set<string>, addresses: Set<string> }} seen
 * @returns {{ records: XstocksRecord[], notDeployed: number }}
 */
export function xstocksRecordsOf (nodes, net, norm, seen = { ids: new Set(), addresses: new Set() }) {
  /** @type {XstocksRecord[]} */
  const records = []
  let notDeployed = 0
  for (const a of nodes) {
    if (!isObject(a) || !isText(a.id) || !isText(a.symbol)) throw bad('an asset without an id and a symbol')
    // The same asset again: a page served twice, or the list moved under the read. Either way this is not one list.
    if (seen.ids.has(a.id)) throw bad('an asset listed twice: a repeated page, or the list changed during the read')
    seen.ids.add(a.id)
    const d = deploymentOn(a, net)
    if (!d) { notDeployed++; continue }
    const address = norm(d.address)
    if (!address) throw bad('a deployment without an address of its chain')
    if (seen.addresses.has(address)) throw bad('an address listed twice')
    seen.addresses.add(address)
    const halt = haltOf(a)
    records.push({
      issuer: 'xstocks', chain_id: net.chainId, address, symbol: a.symbol, name: optionalText(a, 'name'), isin: optionalText(a, 'isin'),
      underlying_symbol: optionalText(a, 'underlyingSymbol'), underlying_isin: optionalText(a, 'underlyingIsin'),
      multiplier: null, multiplier_pending: null, multiplier_pending_at: null,
      supplied: true, supply_known: false, paused: null, reference: null,
      trading_halted: halt.halted, trading_halted_basis: halt.basis,
    })
  }
  return { records, notDeployed }
}

/**
 * One page of the list, checked to be the page asked for; with none asked for (null), the page the server gives first.
 * What `take` makes of its assets is all that outlives it (the header).
 * @template T
 * @param {typeof fetch} fetchImpl
 * @param {number | null} page
 * @param {number} size
 * @param {(nodes: unknown[]) => T} take
 * @returns {Promise<{ got: T, count: number, more: boolean }>}
 */
async function readPage (fetchImpl, page, size, take) {
  const at = page === null ? 'the first page' : `page ${page}`
  // A redirect is refused: the list is this host's word, and no other host's.
  const r = await fetchImpl(`${XSTOCKS_URL}?${page === null ? '' : `page=${page}&`}pageSize=${size}`, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' }, redirect: 'error' })
  if (!r.ok) throw bad(`${at}: the list answered HTTP ${r.status}`)
  /** @type {unknown} */
  const body = await cappedJson(r, XSTOCKS_PAGE_MAX_BYTES, `xstocks: ${at}`)
  if (!isObject(body) || !Array.isArray(body.nodes) || !isObject(body.page) || typeof body.page.hasNextPage !== 'boolean') throw bad(`${at} is not the shape`)
  if (body.page.currentPage !== (page ?? XSTOCKS_FIRST_PAGE)) throw bad(`${at} was asked for and another came`)
  const nodes = body.nodes, more = body.page.hasNextPage
  if (nodes.length > size) throw bad(`${at} holds more than was asked for`)
  if (more && nodes.length !== size) throw bad(`${at} is short and says more follow`)
  return { got: take(nodes), count: nodes.length, more }
}

/** A page's asset ids, in its order, as one text. @param {unknown[]} nodes */
const idsOf = (nodes) => JSON.stringify(nodes.map((a) => (isObject(a) ? a.id : null)))
/**
 * Throws unless the page a read began with is the one the server gives when no page is asked for (the header).
 * @param {typeof fetch} fetchImpl
 * @param {string} began  the ids of the page the read began with
 * @param {number} size
 */
async function proveFirstPage (fetchImpl, began, size) {
  if ((await readPage(fetchImpl, null, size, idsOf)).got !== began) throw bad('the read did not begin at the first page of the list, or the list changed during the read')
}

/** One network's part of a pass, while the pages are read. @typedef {{ net: XstocksNetwork, form: (address: unknown) => string | null, seen: { ids: Set<string>, addresses: Set<string> }, records: XstocksList, notDeployed: number, failed: unknown }} Part */

/**
 * One pass over the whole list for the parts asked. Throws when a page is not right, or when every part has failed; a part
 * that failed alone carries why, and no record.
 * @param {typeof fetch} fetchImpl
 * @param {readonly Part[]} parts
 * @param {number} pageSize
 */
async function passOver (fetchImpl, parts, pageSize) {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > XSTOCKS_PAGE) throw bad('a page size the list does not give')
  const take = (/** @type {unknown[]} */ nodes) => {
    for (const p of parts) {
      if (p.failed) continue
      try {
        const { records, notDeployed } = xstocksRecordsOf(nodes, p.net, p.form, p.seen)
        p.records.push(...records)
        p.notDeployed += notDeployed
      } catch (e) { p.failed = e; p.records = [] }
    }
    const first = parts[0]
    if (parts.every((p) => p.failed)) throw first.failed
    return null
  }
  for (let read = 1; read <= XSTOCKS_MAX_PAGES; read++) {
    const page = XSTOCKS_FIRST_PAGE + read - 1
    const { got, count, more } = await readPage(fetchImpl, page, pageSize, (nodes) => { take(nodes); return read === 1 ? idsOf(nodes) : '' })
    if (read === 1) await proveFirstPage(fetchImpl, got, pageSize)
    if (more) continue
    // A full page that says it is the last may be a list cut at the server's own cap: the next page must then be empty.
    if (count === pageSize && (await readPage(fetchImpl, page + 1, pageSize, () => null)).count) throw bad('a full page said it was the last, and another followed')
    for (const p of parts) {
      Object.defineProperty(p.records, 'source', { value: `${XSTOCKS_URL}?page=${XSTOCKS_FIRST_PAGE}&pageSize=${XSTOCKS_PAGE}`, enumerable: false, writable: true })
      Object.defineProperty(p.records, 'pages', { value: read, enumerable: false })
      Object.defineProperty(p.records, 'not_deployed', { value: p.notDeployed, enumerable: false })
    }
    return
  }
  throw bad(`more than ${XSTOCKS_MAX_PAGES} pages`)
}
/** @param {XstocksNetwork} net @param {Part['form']} form @returns {Part} */
const partOf = (net, form) => ({ net, form, seen: { ids: new Set(), addresses: new Set() }, records: [], notDeployed: 0, failed: null })
/** @param {string | undefined} chain @returns {XstocksNetwork | null} */
const networkOf = (chain) => (chain !== undefined && Object.hasOwn(XSTOCKS_NETWORKS, chain) ? XSTOCKS_NETWORKS[chain] : null)

/**
 * Every xStock on each of several chains, by one pass over the list: chain -> its records, as readXstocks gives them, or
 * the error that is that chain's alone. Throws when the pass itself is no whole list.
 * @param {typeof fetch} fetchImpl
 * @param {readonly string[]} chains
 * @param {{ pageSize?: number }} [o]
 * @returns {Promise<Map<string, XstocksList | Error>>}
 */
export async function readXstocksOn (fetchImpl, chains, { pageSize = XSTOCKS_PAGE } = {}) {
  const parts = chains.map((c) => {
    const net = networkOf(c)
    if (!net) throw bad('no network of the list for this chain')
    return partOf(net, (a) => normAddress(c, a))
  })
  if (!parts.length) throw bad('no chain asked for')
  await passOver(fetchImpl, parts, pageSize)
  return new Map(chains.map((c, i) => [c, parts[i].failed ? (parts[i].failed instanceof Error ? /** @type {Error} */ (parts[i].failed) : bad('the network could not be read')) : parts[i].records]))
}

/** The issuer's published wallets: its own list of the addresses it mints and deploys with, each with its network's kind. */
export const XSTOCKS_WALLETS_URL = 'https://api.backed.fi/api/v2/public/system/wallets'
const WALLETS_MAX = 1000
const WALLETS_MAX_BYTES = 256 * 1024
/** Our chain name -> the kind the wallets list gives it. @type {Readonly<Record<string, string>>} */
const WALLET_KIND = Object.freeze(Object.assign(Object.create(null), { solana: 'Svm' }))

/**
 * The wallets the issuer publishes as its own on a chain. Throws unless the whole list reads and names at least one there:
 * a shape this reader does not know, a next page, an entry without its kind or an address its chain does not take.
 * @param {typeof fetch} fetchImpl
 * @param {string} chain
 * @returns {Promise<Set<string>>}
 */
export async function readXstocksWallets (fetchImpl, chain) {
  const kind = WALLET_KIND[chain]
  if (!kind) throw bad('no wallets of the list for this chain')
  const r = await fetchImpl(XSTOCKS_WALLETS_URL, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' }, redirect: 'error' })
  if (!r.ok) throw bad(`the wallets list answered HTTP ${r.status}`)
  /** @type {unknown} */
  const body = await cappedJson(r, WALLETS_MAX_BYTES, 'xstocks: the wallets list')
  if (!isObject(body) || !Array.isArray(body.nodes) || body.nodes.length > WALLETS_MAX || (isObject(body.page) && body.page.hasNextPage !== false)) throw bad('the wallets list is not the shape')
  /** @type {Set<string>} */
  const out = new Set()
  for (const w of body.nodes) {
    if (!isObject(w) || !isText(w.networkType) || !isText(w.address)) throw bad('a wallet without an address and a network')
    if (w.networkType !== kind) continue
    const a = normAddress(chain, w.address)
    if (!a) throw bad('a wallet without an address of its chain')
    out.add(a)
  }
  if (!out.size) throw bad('the wallets list names none on this chain')
  return out
}

/**
 * Every xStock on one network. Throws unless the whole list was read (the header). The result carries, not enumerable,
 * `source`, `pages` and `not_deployed`.
 * @param {typeof fetch} [fetchImpl]
 * @param {object} [o]
 * @param {string} [o.chain]             our name of the chain: gives the network and the address form
 * @param {number} [o.chainId]           checked against the network's, when given (the co-issuer readers' argument)
 * @param {XstocksNetwork} [o.network]   the network itself, in place of the table's
 * @param {(address: unknown) => string | null} [o.norm]  the address form, in place of the chain's own
 * @param {number} [o.pageSize]  a smaller page, to read again over other page edges
 * @returns {Promise<XstocksList>}
 */
export async function readXstocks (fetchImpl = fetch, { chain, chainId, network, norm, pageSize = XSTOCKS_PAGE } = {}) {
  const net = network || networkOf(chain)
  if (!net) throw bad('no network of the list for this chain')
  if (chainId !== undefined && chainId !== net.chainId) throw bad('the chain id is not the network\'s')
  const part = partOf(net, norm || ((/** @type {unknown} */ a) => normAddress(chain, a)))
  await passOver(fetchImpl, [part], pageSize)
  return part.records
}
