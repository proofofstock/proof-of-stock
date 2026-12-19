// evm/core/stocks/b20-derivation.mjs: whether Coinbase's own factory created a Base stock token, recomputed on Base's
// B20 factory precompile, as `base_precompile` on /verify, MCP verify and check, and the passport (owner via the
// coordinator, 18.12: cite Base's infrastructure as a source, and keep our reading beside it). Pure: the pins, the
// calldata, the decoding of what apps/b20-reader.mjs read, the salt table's check and the answer's field. It fetches
// nothing.
//
// What the precompile can and cannot say (docs.base.org/specifications/b20, read 18.12.2026):
//   isB20(token)               the 0xB2 address prefix only; true even for an address nobody created. Never read here.
//   isB20Initialized(token)    the prefix and the bytecode stub createB20 plants: a B20 token was created at this address.
//                              Anyone may call createB20 ("No role required"), so this alone says nothing of the issuer.
//   getB20Address(variant, sender, salt)
//                              the address createB20 assigns to (variant, msg.sender, salt). Never reverts. When it gives
//                              the token's address for sender = Coinbase's factory, that factory created the token: no
//                              other sender can land on that address.
// So the field proves one thing, and its text says exactly that one thing: "created by Coinbase's factory at 0x4bA3…".
// Never "Base confirms the issuer": Base names no issuer, and its docs say so.
//
// ⚠ IT NEVER MAKES A TOKEN LISTED. The issuer's list and the list locks decide listed. This can only take a listing back
//   to "no verdict": a record on Coinbase's list that the precompile, read on two RPCs at one block, says Coinbase's
//   factory did not create is held as `sources_disagree` (apps/stocks-web.mjs listedRecords), never green.
// ⚠ A CONTRADICTION STANDS UNTIL A LATER AGREEMENT LIFTS IT (outside audit of #642, 18.12). apps/b20-reader.mjs keeps
//   it (derivationHold) until two RPCs agree at a later block that the factory did create the address; until then the
//   field stays `sources_disagree`, naming the block it was seen at and, in `last_read`, why the latest read could not
//   check it again.
// ⚠ UNREADABLE IS `unavailable`, AND IT NEVER BLOCKS. A failed read, a stale one, two RPCs that disagree, an answer that
//   does not decode: the verdict stays as it would be without this source, with the field saying why.
// ⚠ THE SALT TABLE IS PINNED HERE, NOT FETCHED. b20-salts.json, built by scripts/stocks/b20-salts.mjs from the
//   precompile itself, held by a test and a mutation lock. A listed token with no salt is `salt_unknown`: the address
//   cannot be recomputed, which says nothing against it, and holds nothing.
// ⚠ A NEW LISTING'S SALT COMES FROM ITS CREATION EVENT, AND IT CAN ONLY AGREE (19.12: ten new listings were
//   salt_unknown until the table was rebuilt). The factory mirror records each creation's salt (scripts/stocks/
//   issuer-mirror.mjs, the event's fourth word); eventSaltsOf gives those the table lacks. Such a salt is a claim, not a
//   pin: if the precompile gives this address for it, the token is `agree`; if not, it is `salt_unknown`
//   (event_salt_not_derived), never `sources_disagree`. Only a pinned salt can contradict a listing.

import fs from 'node:fs'
import { ISSUER_ADDRESS_PREFIX } from './verify.mjs'

/** Base's B20 factory precompile (docs.base.org/specifications/b20/reference/constants, B20_FACTORY_ADDRESS). */
export const B20_FACTORY = '0xb20f000000000000000000000000000000000000'
/** B20Variant.ASSET, the variant of Coinbase's stock tokens: 0 (scripts/stocks/b20-salts.mjs finds every salt with it). */
export const VARIANT_ASSET = 0
/** Coinbase's token factory on Base: the issuer-mirror pin (scripts/stocks/issuer-mirror.mjs MIRRORS.base.factory), the
 *  `token_factory_address` Coinbase's own API names for chain 8453, and the test holds the two equal. */
export const ISSUER_FACTORY = '0x4ba3e29e254f25e94e61c4c9d67b37027331534d'
/** Four-byte selectors, from docs.base.org (IB20Factory), and the test recomputes each from its signature. */
export const SEL_DERIVE = Object.freeze({ getB20Address: '8c30260f', isB20Initialized: '6a45ba98' })
/** A reading older than this is `unavailable` (stale): the B20 reader's own (b20.mjs STALE_S), three refresh cycles. */
export const DERIVATION_STALE_S = 900
/** Every state the field may carry. Closed: a test holds the code to it. */
export const DERIVATION_STATES = Object.freeze(['agree', 'sources_disagree', 'salt_unknown', 'unavailable', 'not_checked'])
/** Every reason an `unavailable` or `not_checked` field may carry. Closed. */
export const DERIVATION_REASONS = Object.freeze(['event_salt_not_derived', 'not_read_yet', 'read_failed', 'single_source', 'rpc_disagree', 'stale', 'bad_answer', 'not_on_issuer_list', 'listed_by_other_issuer', 'not_base'])
/** The hold reason a contradicted listing gets, beside the list locks' (listing-hold.mjs heldError has its sentence). */
export const DISAGREE_REASON = 'sources_disagree'

const ADDRESS = /^0x[0-9a-f]{40}$/
const low = (s) => String(s || '').toLowerCase()
const word = (n) => BigInt(n).toString(16).padStart(64, '0')
const addrWord = (a) => low(a).replace(/^0x/, '').padStart(64, '0')
/** 0x4ba3…534d: an address said short in a sentence. */
export const shortAddr = (a) => (ADDRESS.test(low(a)) ? `${low(a).slice(0, 6)}…${low(a).slice(-4)}` : '?')

export const deriveCalldata = Object.freeze({
  getB20Address: (salt, sender = ISSUER_FACTORY, variant = VARIANT_ASSET) => '0x' + SEL_DERIVE.getB20Address + word(variant) + addrWord(sender) + word(salt),
  isB20Initialized: (token) => '0x' + SEL_DERIVE.isB20Initialized + addrWord(token),
})

/** An address from one returned word: exactly 32 bytes whose top 12 are zero; anything else is null. */
export function addressOf (r) {
  if (!r || !r.success || typeof r.data !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(r.data)) return null
  const d = r.data.toLowerCase()
  return /^0x0{24}/.test(d) ? '0x' + d.slice(26) : null
}
/** A bool from one returned word: exactly 0 or 1, anything else is null. */
export function boolWord (r) {
  if (!r || !r.success || typeof r.data !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(r.data)) return null
  const v = BigInt(r.data)
  return v === 1n ? true : v === 0n ? false : null
}

// ------------------------------------------------------------------------------------------------- the salt table

/** A salt: a non-negative safe integer (Coinbase's are small; scripts/stocks/b20-salts.mjs). */
export const isSalt = (s) => Number.isSafeInteger(s) && s >= 0

/**
 * The salt table, checked whole: { precompile, variant, issuer_factory, salts: { address: salt } } with the pins above,
 * lowercase addresses with Coinbase's prefix and no salt twice. Throws on anything else, so a table that does not hold
 * is never half used.
 */
export function validSalts (t) {
  if (!t || typeof t !== 'object') throw new Error('salt table: not an object')
  if (low(t.precompile) !== B20_FACTORY) throw new Error('salt table: another precompile')
  if (t.variant !== VARIANT_ASSET) throw new Error('salt table: another variant')
  if (low(t.issuer_factory) !== ISSUER_FACTORY) throw new Error('salt table: another factory')
  if (!t.salts || typeof t.salts !== 'object' || Array.isArray(t.salts)) throw new Error('salt table: no salts')
  const out = new Map(), seen = new Set()
  for (const [a, s] of Object.entries(t.salts)) {
    if (!ADDRESS.test(a) || !a.startsWith(ISSUER_ADDRESS_PREFIX.base)) throw new Error('salt table: a key is not a lowercase address with Coinbase\'s pinned prefix')
    if (!isSalt(s)) throw new Error('salt table: a salt is not a non-negative integer')
    if (seen.has(s)) throw new Error('salt table: one salt for two tokens')
    seen.add(s); out.set(a, s)
  }
  return out
}

let pinned = null
/** The pinned table (b20-salts.json beside this file), read once; a table that does not hold is an empty one. */
export function pinnedSalts () {
  if (pinned) return pinned
  try { pinned = validSalts(JSON.parse(fs.readFileSync(new URL('./b20-salts.json', import.meta.url), 'utf8'))) } catch (_) { pinned = new Map() }
  return pinned
}

// ------------------------------------------------------------------------------------------------- the reads

/**
 * The calls for some tokens: isB20Initialized(token) for each, and getB20Address(ASSET, Coinbase's factory, salt) for
 * each that has a salt. Returns { calls, layout }, where layout[i] = { address, salt, init, derive } are call indexes.
 */
export function deriveCalls (addresses, salts = pinnedSalts(), eventSalts = null) {
  const calls = [], layout = []
  for (const a0 of addresses) {
    const address = low(a0)
    if (!ADDRESS.test(address)) continue
    // A pinned salt first; a creation event's only where none is pinned, and marked so it can never contradict.
    const fromEvent = !salts.has(address) && Boolean(eventSalts && eventSalts.has(address))
    const salt = salts.has(address) ? salts.get(address) : fromEvent ? eventSalts.get(address) : null
    const init = calls.push({ to: B20_FACTORY, data: deriveCalldata.isB20Initialized(address) }) - 1
    const derive = salt == null ? null : calls.push({ to: B20_FACTORY, data: deriveCalldata.getB20Address(salt) }) - 1
    layout.push({ address, salt, init, derive, ...(fromEvent ? { from_event: true } : {}) })
  }
  return { calls, layout }
}

/**
 * Salts read from the factory's creation events (the mirror's tokens: { address, salt }), for the tokens the pinned table
 * lacks: a lowercase address with Coinbase's prefix, a salt that is a non-negative integer, and one no other token has
 * (pinned or not): a salt two tokens claim is neither's. Pure.
 */
export function eventSaltsOf (tokens, pinnedTable = pinnedSalts()) {
  const used = new Set(pinnedTable.values()), byAddress = new Map(), bad = new Set()
  for (const t of Array.isArray(tokens) ? tokens : []) {
    const a = low(t && t.address)
    if (!ADDRESS.test(a) || a.slice(0, ISSUER_ADDRESS_PREFIX.base.length) !== ISSUER_ADDRESS_PREFIX.base || pinnedTable.has(a) || !isSalt(t.salt) || used.has(t.salt)) continue
    if (byAddress.has(a) && byAddress.get(a) !== t.salt) bad.add(a)
    byAddress.set(a, t.salt)
  }
  const claims = new Map()
  for (const s of byAddress.values()) claims.set(s, (claims.get(s) || 0) + 1)
  return new Map([...byAddress].filter(([a, s]) => !bad.has(a) && claims.get(s) === 1))
}

/** What the precompile answered, per token: { address: { salt, derived, initialized } }, null where a call failed. */
export function decodeDerivation (results, layout) {
  const out = {}
  for (const l of layout) {
    out[l.address] = { salt: l.salt, derived: l.derive == null ? null : addressOf(results[l.derive]), initialized: boolWord(results[l.init]), ...(l.from_event ? { from_event: true } : {}) }
  }
  return out
}

// ------------------------------------------------------------------------------------------------- the field

/** The sentence of a field that checked nothing, by state. */
const SAYS = Object.freeze({
  unavailable: (reason) => `No answer from Base's B20 precompile for this token (${reason}): the verdict is what it would be without it.`,
  not_checked: (reason) => (reason === 'listed_by_other_issuer' ? 'Not checked: another issuer lists this token, and Coinbase\'s factory does not make it.' : reason === 'not_base' ? 'Not checked: Base only.' : 'Not checked: this address is not on Coinbase\'s list.'),
})

const SOURCE = 'Base\'s B20 factory precompile: the token\'s address recomputed from Coinbase\'s factory and its salt, read on two RPCs at one block. It proves who created the contract, not who issues the stock'

/**
 * The answer's `base_precompile` field for one address. Pure.
 * @param {object} p
 * @param {string} p.chain
 * @param {string} p.address
 * @param {boolean} p.onIssuerList  the address is on Coinbase's list as read (held or not)
 * @param {string|null} [p.listedBy] another issuer whose list names it (Dinari): the factory does not apply
 * @param {object|null} p.reading   the reader's derivation reading: { block, block_hash, read_at, error, source_state, tokens, expires_mono }
 * @param {number} p.now            ms
 * @param {number} [p.mono]         the monotonic clock now, against reading.expires_mono
 * @param {object|null} [p.held]    the standing contradiction of this address (b20-reader.mjs derivationHold), or null
 */
export function precompileFact ({ chain, address, onIssuerList, listedBy = null, reading, now, mono = null, held = null }) {
  const cur = currentFact({ chain, address, onIssuerList, listedBy, reading, now, mono })
  // A standing contradiction is said while the latest read cannot check it again (unavailable, salt_unknown): never
  // lifted by silence. A current agreed `sources_disagree` speaks for itself; a current `agree` means it was lifted.
  if (!held || (cur.state !== 'unavailable' && cur.state !== 'salt_unknown')) return cur
  const block = Number.isInteger(held.block) ? held.block : null
  return { state: DISAGREE_REASON, created_by_issuer_factory: false, b20_initialized: held.initialized ?? null, salt: held.salt ?? null, block, block_hash: held.block_hash ?? null, read_at: Number.isFinite(held.read_at) ? new Date(held.read_at).toISOString() : null, reason: null, source: SOURCE, precompile: B20_FACTORY, factory: ISSUER_FACTORY, variant: 'ASSET',
    last_read: { state: cur.state, reason: cur.reason ?? null, block: cur.block ?? null },
    says: `Not created by Coinbase's factory at ${shortAddr(ISSUER_FACTORY)} by Base's B20 precompile at block ${block}, while Coinbase's list names it. The latest read could not check it again (${cur.reason || cur.state}): no verdict until two RPCs agree that factory created it.` }
}

/** salt_unknown, said the same everywhere: it proves nothing either way, and holds nothing. */
const SALT_NOT_FOUND = 'Salt not found, so Base\'s B20 precompile cannot prove yet that Coinbase\'s factory created this token. That says nothing against it: the verdict is what it would be without this check.'

/** The field from the latest reading alone. */
function currentFact ({ chain, address, onIssuerList, listedBy = null, reading, now, mono = null }) {
  const addr = low(address)
  const base = { source: SOURCE, precompile: B20_FACTORY, factory: ISSUER_FACTORY, variant: 'ASSET' }
  const none = (state, reason, extra = {}) => ({ state, created_by_issuer_factory: null, b20_initialized: null, salt: null, block: null, block_hash: null, read_at: null, reason, ...base, says: SAYS[state] ? SAYS[state](reason) : '', ...extra })
  if (chain !== 'base') return none('not_checked', 'not_base')
  if (listedBy) return none('not_checked', 'listed_by_other_issuer')
  if (!onIssuerList) return none('not_checked', 'not_on_issuer_list')
  const salt = pinnedOrGiven(addr)
  if (!reading) return none('unavailable', 'not_read_yet', { salt })
  const at = { block: reading.block ?? null, block_hash: reading.block_hash ?? null, read_at: Number.isFinite(reading.read_at) ? new Date(reading.read_at).toISOString() : null }
  if (reading.source_state || reading.error || !reading.tokens) return none('unavailable', reading.source_state || 'read_failed', { salt, ...at })
  const stale = !Number.isFinite(reading.read_at) || now - reading.read_at > DERIVATION_STALE_S * 1000 || (Number.isFinite(reading.expires_mono) && Number.isFinite(mono) && mono > reading.expires_mono)
  if (stale) return none('unavailable', 'stale', { salt, ...at })
  const t = reading.tokens[addr]
  if (!t) return none('unavailable', 'not_read_yet', { salt, ...at })
  if (t.salt == null) return { ...none('salt_unknown', null, at), b20_initialized: t.initialized ?? null, says: SALT_NOT_FOUND }
  if (t.initialized == null || (t.derived == null)) return none('unavailable', 'bad_answer', { salt: t.salt, ...at })
  const made = t.initialized === true && t.derived === addr
  // A salt from the creation event that does not give this address is no salt: never a contradiction (see the top).
  if (!made && t.from_event) return { ...none('salt_unknown', 'event_salt_not_derived', at), b20_initialized: t.initialized, says: SALT_NOT_FOUND }
  const fields = { created_by_issuer_factory: made, b20_initialized: t.initialized, salt: t.salt, ...at, ...base }
  return made
    ? { state: 'agree', ...fields, ...(t.from_event ? { salt_from: 'creation_event' } : {}), reason: null, says: `Created by Coinbase's factory at ${shortAddr(ISSUER_FACTORY)}: Base's B20 precompile gives this address for that factory and salt ${t.salt}${t.from_event ? ' (the salt its creation event names)' : ''}, at block ${at.block}.` }
    : { state: DISAGREE_REASON, ...fields, reason: null, says: `Not created by Coinbase's factory at ${shortAddr(ISSUER_FACTORY)} by Base's B20 precompile at block ${at.block}, while Coinbase's list names it: no verdict until the two agree.` }
}
// The salt the field names is the reading's own; before any reading, the pinned one.
const pinnedOrGiven = (addr) => (pinnedSalts().has(addr) ? pinnedSalts().get(addr) : null)

/** Does this field contradict a listing: two RPCs at one current block say Coinbase's factory did not create it. */
export const disagrees = (fact) => Boolean(fact && fact.state === DISAGREE_REASON && fact.created_by_issuer_factory === false)
