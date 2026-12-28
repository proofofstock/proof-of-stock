// evm/core/stocks/verify.mjs: the one-bit answer: is this address on the issuer's own list for this chain? And the
// badge that carries that answer into other people's pages (docs/stocks-truth-layer-tz.md, W1).
//
// Pure. It is handed the registry records the site holds, when they were read, the impostor entry for the address if
// there is one, and the time. It fetches nothing.
//
// ⚠ THE ADDRESS DECIDES, NOTHING ELSE. `listed` is true only when the exact address is in the registry. A symbol, a
// name or a vanity prefix never makes a token listed, and a token outside the registry is "not in the registry",
// never "fake": it may be a genuine token of another issuer this site does not cover.
// ⚠ A REGISTRY WE COULD NOT READ IS NO ANSWER. Past REGISTRY_FRESH_S the result is `unavailable`, never `listed:false`:
// a false "not listed" from an old copy would accuse a token we simply failed to look up.
import { mintedOf, mintedBasisOf } from './registries.mjs'
import { assetClassOf } from './issuers.mjs'
import { STRONG_RESEMBLANCE_KINDS } from './impostor.mjs'
import { heldError } from './listing-hold.mjs'
import { normAddress, foldAddress, addressFormOf, LETTER_CASE_CHANGED, EVM_ADDRESS as ADDRESS } from './address.mjs'
import { chainsFor, hasCapability } from './chains.mjs'

export const REGISTRY_FRESH_S = 900
// Only these kinds are called impostors on a badge: the token copies an issuer-listed symbol, or the issuer's own way of
// naming its tokens. Borrowing a bare ticker is common and is not an accusation (evm/core/stocks/impostor.mjs).
export const IMPOSTOR_KINDS = STRONG_RESEMBLANCE_KINDS
export const ISSUER_LABEL = Object.freeze({ coinbase: 'Coinbase', robinhood: 'Robinhood', ondo: 'Ondo', dinari: 'Dinari', xstocks: 'xStocks' })

// An address that starts like the issuer's own (22.11, $BINT on Base: a memecoin at 0xb2000000000000000000…, paired with
// ANTc, read by people as a Coinbase token). Every listed Coinbase stock token shares a long run of leading characters;
// a contract outside the list with the same start is said to be not on the list, in so many words, and never called an
// impostor for it: the start of an address is how tokens are made on that chain, not a claim about a stock.
// The run is read from the list itself, so it follows the issuer; one too short to mean anything is no run.
export const ISSUER_PREFIX_MIN_HEX = 12
/**
 * The start every issuer token address has on that chain, pinned (docs/list-locks-tz.md): Coinbase creates its stock
 * tokens at 0xb2 and twenty zero hex digits, an address a contract of one's own reaches in about 2^88 tries. Robinhood's
 * share no start. Pinned, never derived from a list: one foreign address in a list would collapse a derived prefix to
 * nothing and switch off both the lock and the look-alike label (outside review, 25.11). The guard pins the same.
 */
export const ISSUER_ADDRESS_PREFIX = Object.freeze({ base: '0xb200000000000000000000' })
const prefixCache = new WeakMap()
/**
 * The leading characters every listed address shares ('0x' + hex), or null when they share fewer than
 * ISSUER_PREFIX_MIN_HEX. On a chain with a pinned prefix, that prefix, whatever the list holds.
 */
export function issuerPrefixOf (records, chain = null) {
  if (chain && ISSUER_ADDRESS_PREFIX[chain]) return ISSUER_ADDRESS_PREFIX[chain]
  if (!Array.isArray(records) || records.length < 2) return null
  if (prefixCache.has(records)) return prefixCache.get(records)
  // Hex only: a run of base58 letters is a vanity anyone can pay for in minutes, and says nothing.
  const addrs = records.map((r) => foldAddress(r && r.address)).filter((a) => ADDRESS.test(a))
  let p = addrs.length >= 2 ? addrs[0] : ''
  for (const a of addrs) { let i = 0; while (i < p.length && p[i] === a[i]) i++; p = p.slice(0, i) }
  const out = p.length - 2 >= ISSUER_PREFIX_MIN_HEX ? p : null
  prefixCache.set(records, out)
  return out
}

/**
 * @param {object} p
 * @param {string} p.chain            'base' | 'robinhood'
 * @param {string} p.issuer           the issuer whose registry this chain uses
 * @param {string} p.address
 * @param {object[]|null} p.records   the registry, or null when it was never read
 * @param {number|null} p.registryAt  when the records were read (ms)
 * @param {number} p.now
 * @param {object|null} [p.impostor]  the impostor-list entry for this address, if any
 * @param {Array<{chain:string, records:object[]}>} [p.otherChains]
 * @param {{at:number, symbol:string}|null} [p.delisted]  set when this address was listed and has left the registry
 * @returns {{ status: 'ok'|'unavailable'|'bad_address'|'bad_chain', body: object }}
 */
export function verifyToken ({ chain, issuer, address, records, registryAt, now, impostor = null, otherChains = [], delisted = null, freshS = REGISTRY_FRESH_S, held = null }) {
  // The chain's canonical form (address.mjs): lowercase hex on an EVM chain, exactly as before.
  // A chain this service does not verify is its own error, never "bad address": the routes refuse it before here.
  if (!hasCapability(chain, 'verify')) return { status: 'bad_chain', body: { error: `chain must be one of ${chainsFor('verify').join(', ')}` } }
  const addr = normAddress(chain, String(address || ''))
  if (addr == null) return { status: 'bad_address', body: { error: `address must be ${addressFormOf(chain)}` } }
  const ageS = registryAt != null ? Math.max(0, Math.round((now - registryAt) / 1000)) : null
  const checked = `${issuer}:${chain}`
  if (!records || ageS == null || ageS > freshS) {
    // reason: a machine code for "the issuer's list could not be read" (review 11.12): a guard refuses it whatever
    // failOpen says, as it does list_proof.stale. An answer that is only an HTTP 503 is our outage; this one is not.
    return { status: 'unavailable', body: { error: 'registry unavailable', reason: 'registry_unavailable', registries_checked: [checked], chain, address: addr, registry_age_s: ageS, checked_at: new Date(now).toISOString() } }
  }
  // On the issuer's list, but the chain does not back it (trustOf), or it is new (listing-hold.mjs): no verdict, never
  // "listed" and never "not listed". A new listing says when it was first listed and, in its window, when that ends.
  if (held) {
    // held: true on every hold but our own mirror outage (factory_check_unavailable): a guard from 0.6.9 refuses an
    // answer so marked whatever its reason, so a hold reason added later is never fail-opened (outside review, 15.12).
    return { status: 'unavailable', body: { error: heldError(held.reason), reason: held.reason, held: held.reason !== 'factory_check_unavailable', held_since: held.since ?? null, ...(held.listed_since !== undefined ? { listed_since: held.listed_since } : {}), ...(held.hold_until ? { hold_until: held.hold_until } : {}), registries_checked: [checked], chain, address: addr, registry_age_s: ageS, checked_at: new Date(now).toISOString() } }
  }
  const rec = records.find((r) => r.address === addr) || null
  const elsewhere = rec ? null : (otherChains.map((o) => ({ chain: o.chain, r: (o.records || []).find((r) => r.address === addr) })).find((x) => x.r) || null)
  const strong = !rec && impostor && IMPOSTOR_KINDS.includes(impostor.kind)
  const prefix = rec ? null : issuerPrefixOf(records, chain)
  const looksLike = prefix && addr.startsWith(prefix)
  return {
    status: 'ok',
    body: {
      listed: Boolean(rec),
      registries_checked: [checked],
      chain,
      address: addr,
      issuer: rec ? issuer : null,
      // What the listing issuer issues (evm/core/stocks/issuers.mjs): 'stock' today; null when listed nowhere.
      asset_class: rec ? assetClassOf(issuer) : null,
      symbol: rec ? rec.symbol : null,
      name: rec ? rec.name ?? null : null,
      isin: rec ? rec.isin ?? null : null,
      // Robinhood's API reports no supply, so its records all say supplied: true; that is not an answer.
      minted: mintedOf(rec),
      // reported (Coinbase's supply) or not_reported (the issuer publishes no supply): a null minted is never bare.
      minted_basis: mintedBasisOf(rec),
      listed_on_other_chain: elsewhere ? { chain: elsewhere.chain, symbol: elsewhere.r.symbol } : null,
      // On another chain's issuer list, but held there (docs/list-locks-tz.md): said, with no verdict.
      ...(!rec && !elsewhere ? (() => { const h = otherChains.map((o) => ({ chain: o.chain, h: o.held && o.held.get ? o.held.get(addr) : null })).find((x) => x.h); return h ? { listed_on_other_chain_held: { chain: h.chain, reason: h.h.reason } } : {} })() : {}),
      // The original a look-alike copies is named only while it is itself a listed record here (records are the trusted
      // ones, docs/list-locks-tz.md): a held original is never offered as the thing to buy instead.
      impostor: strong ? { kinds: [impostor.kind], imitates_symbol: impostor.registry_symbol ?? null, listed_address: impostor.registry_address && records.some((r) => r.address === impostor.registry_address) ? impostor.registry_address : null } : null,
      delisted_at: !rec && delisted ? new Date(delisted.at).toISOString() : null,
      issuer_like_address: looksLike ? {
        prefix,
        note: `This address starts like the addresses on ${ISSUER_LABEL[issuer] || issuer}'s list, but this contract is not on it: it is not ${ISSUER_LABEL[issuer] || issuer}'s stock token. The start of an address proves nothing.`,
      } : null,
      registry_age_s: ageS,
      checked_at: new Date(now).toISOString(),
    },
  }
}

// ------------------------------------------------------------------------------------------------- the list locks

/** How long a listing the factory has not been seen creating is "awaiting" before it is a "conflict" (labels only). */
export const CONFIRM_MS = 30 * 60e3
export const TRUST_REASONS = Object.freeze(['issuer_prefix_mismatch', 'factory_check_unavailable', 'factory_conflict', 'awaiting_factory_confirmation'])

/**
 * May a record on the issuer's list be called listed? docs/list-locks-tz.md (v3), the rule fixed before building. Pure.
 * @param {object} p
 * @param {string} p.chain
 * @param {string} p.address           a record on the issuer's (fresh) list
 * @param {object|null} p.mirror       the factory mirror, already through validMirror (null: missing or untrusted)
 * @param {number|null} p.firstListedAt when the address first appeared on the issuer's list (ms), from the archive
 * @param {number} p.now
 * @returns {{ trusted: boolean, reason: string|null, evidence: object|null }}
 */
export function trustOf ({ chain, address, mirror, firstListedAt = null, now }) {
  const addr = String(address || '').toLowerCase()
  // 1. The pinned prefix: needs nothing else, always checked.
  const prefix = ISSUER_ADDRESS_PREFIX[chain]
  if (prefix && !addr.startsWith(prefix)) return { trusted: false, reason: 'issuer_prefix_mismatch', evidence: { prefix } }
  // 2. No mirror this code trusts, or one that never reached a finalized block.
  if (!mirror || !mirror.last_ok) return { trusted: false, reason: 'factory_check_unavailable', evidence: null }
  // 3. Created by the factory (and, where a second RPC exists, confirmed by it): trusted, however far behind the mirror is.
  const t = (mirror.tokens || []).find((x) => x.address === addr)
  if (t) {
    if (mirror.sources === 2 && !t.second_at) return { trusted: false, reason: 'awaiting_factory_confirmation', evidence: { created: { block: t.block, tx: t.tx }, second_rpc: 'pending' } }
    return { trusted: true, reason: null, evidence: { block: t.block, tx: t.tx } }
  }
  // A creation the chain no longer holds is a conflict at once.
  const gone = (mirror.revoked || []).find((x) => x.address === addr)
  if (gone) return { trusted: false, reason: 'factory_conflict', evidence: { revoked_at: gone.revoked_at, why: gone.why } }
  // 4. Not created, and a successful scan covered the time the address was first seen: a conflict, after CONFIRM_MS.
  const ok = mirror.last_ok
  const started = Date.parse(ok.started_at), targetTime = Date.parse(ok.target_block_time), at = Date.parse(ok.at)
  const covered = Number.isFinite(firstListedAt) && started >= firstListedAt && targetTime >= firstListedAt
  if (covered && at - firstListedAt >= CONFIRM_MS) return { trusted: false, reason: 'factory_conflict', evidence: { checked_to_block: ok.target_block, as_of: ok.at } }
  // 5. Otherwise: a new listing, or a mirror behind it.
  return { trusted: false, reason: 'awaiting_factory_confirmation', evidence: { checked_to_block: ok.target_block, as_of: ok.at } }
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]))
const short = (a) => (ADDRESS.test(String(a)) || normAddress('solana', a) ? `${a.slice(0, 6)}…${a.slice(-4)}` : '')
const STATES = Object.freeze({
  listed: { fill: '#0b7a43', mark: '✓' },
  not_listed: { fill: '#4a5366', mark: '•' },
  impostor: { fill: '#b3261e', mark: '✗' },
  unavailable: { fill: '#8a6d1d', mark: '?' },
})

/** Which of the four badge states a verify result is. */
export function badgeState (result) {
  if (!result || result.status !== 'ok') return 'unavailable'
  const b = result.body
  return b.listed ? 'listed' : b.impostor ? 'impostor' : 'not_listed'
}

/**
 * The badge, as SVG text. It prints the address it vouches for and the time it was checked, so it cannot be lifted onto
 * a page about another token; it never shows a price. Every value is XML-escaped; there is no script and no link.
 */
export function badgeSvg (result, { address } = {}) {
  const state = badgeState(result)
  const b = result && result.body ? result.body : {}
  const addr = short(b.address || address)
  const head = state === 'listed' ? `Issuer-listed · ${b.symbol} · ${ISSUER_LABEL[b.issuer] || b.issuer}`
    : state === 'impostor' ? (b.impostor.imitates_symbol ? `Imitates ${b.impostor.imitates_symbol}` : 'Copies the issuer\'s naming')
      : state === 'not_listed' ? `Not in the ${(b.registries_checked || []).map((x) => ISSUER_LABEL[x.split(':')[0]] || x).join(' / ')} registry`
        : b.reason === LETTER_CASE_CHANGED.reason ? 'Address letter case changed' : 'Registry unavailable'
  const foot = `${addr}${b.checked_at ? ' · checked ' + b.checked_at.slice(0, 16).replace('T', ' ') + 'Z' : ''} · proofofstock.com`
  const s = STATES[state]
  const w = Math.max(220, Math.ceil(Math.max(head.length * 7.2, foot.length * 5.9)) + 44)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="40" viewBox="0 0 ${w} 40" role="img" aria-label="${esc(head + '. ' + foot)}">` +
    `<title>${esc(head + '. ' + foot)}</title>` +
    `<rect width="${w}" height="40" rx="7" fill="${s.fill}"/>` +
    `<text x="14" y="25" font-family="ui-sans-serif,system-ui,Segoe UI,Roboto,sans-serif" font-size="16" font-weight="700" fill="#fff">${esc(s.mark)}</text>` +
    `<text x="34" y="17" font-family="ui-sans-serif,system-ui,Segoe UI,Roboto,sans-serif" font-size="12.5" font-weight="600" fill="#fff">${esc(head)}</text>` +
    `<text x="34" y="31" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="10" fill="#ffffffcc">${esc(foot)}</text>` +
    '</svg>'
}
