// evm/core/stocks/listing-hold.mjs: a newly listed address waits before any answer calls it the issuer's (threat review,
// 11.12.2026, items 2 and 3: an issuer's API broken into, or the issuer's own key, could list a contract that is not its
// stock token, and until now it was "listed" at the next read).
//
// Three holds, on top of the list locks (docs/list-locks-tz.md: prefix and factory, trustOf in verify.mjs). A record the
// locks trust may still be held here; a record they hold keeps their reason. Pure: it is handed the times, the sets and
// the clock, and fetches nothing.
//
//   newly_listed       the address was first seen on the issuer's list less than STP_NEW_LISTING_HOLD_H hours ago
//                      (default 6). No verdict in that window, everywhere: verify, the passport, check_before_buy,
//                      simulate_buy, the guard (a 503 is "unknown" to it) and MCP. A genuine new listing becomes
//                      listed, and buyable, once the window has passed and the chain check below has confirmed it.
//   listing_burst      one read added more never-seen addresses than STP_LIST_GROWTH_MAX allows (per issuer, below).
//                      Every new address of that read gets the longer hold, STP_LIST_BURST_HOLD_H hours (default 24),
//                      and then, on Coinbase and Robinhood, the chain check below like any new listing. Nobody releases
//                      it by hand (owner, 11.12: no manual review anywhere); the host alert (list-burst:<chain>) is
//                      information only.
//   chain_unconfirmed  the address was first listed on or after CHAIN_CHECK_FROM (or came in a burst) and nodes of two
//                      different operators have not both shown the issuer's deployer creating it through the issuer's
//                      factory (evm/core/stocks/listing-chain-check.mjs). Held until they do: a failed or contradicted
//                      check never lets it out.
//
// ⚠ FIRST SEEN SURVIVES A RESTART. For the primary lists it is the registry archive's (history/registry-*.jsonl, append
//   only; history.mjs listingTimeline), and bursts are read from the same archive, so a restart neither restarts a
//   window nor forgets a burst. For a co-issuer list it is kept beside the list (apps/stocks-co-issuers.mjs).
// ⚠ NO BASELINE IS NO EVIDENCE OF AGE (review 11.12). A list read with nothing to compare it with (no archive and
//   nothing kept) cannot tell new from old, so none of it is trusted as old. On Coinbase and Robinhood each address is
//   marked unverified: it must pass the chain check, then waits the window from its creation block (created_at). A
//   co-issuer's addresses (no chain check) are first seen at that read and wait the window from it, with a real
//   hold_until. /api/status says which (first_seen_from: 'first_read').

export const HOLD_REASONS = Object.freeze(['listing_burst', 'chain_unconfirmed', 'newly_listed'])
/**
 * Nodes of two operators showing the creation was not the issuer's is the chain contradicting the list: the same answer
 * as the list locks' factory_conflict (verify.mjs trustOf), which every guard since 0.3.1 and check_before_buy refuse
 * whatever failOpen says (outside review, 15.12: a mismatch answered as chain_unconfirmed read as "wait", and a guard
 * older than 0.6.9 with failOpen bought it). Never a wait.
 */
export const CONTRADICTED_REASON = 'factory_conflict'

/**
 * Every `why` of a chain check, and every code in its `node_errors` (listing-chain-check.mjs gives them): our own fixed
 * words, never text from a node, a token's name or its symbol (agents read them; coordinator, 11.12). A node's own
 * message, and a node's URL with its key, stays out of every answer: holdOf drops anything else from its evidence.
 */
export const WHY_CODES = Object.freeze(new Set([
  // the check
  'no_pattern', 'not_an_address', 'no_creation_record', 'not_two_operators', 'check_error', 'one_node_mismatch', 'nodes_disagree',
  // the creator rule (a mismatch)
  'no_transaction', 'other_transaction', 'not_to_factory', 'not_from_deployer', 'no_receipt', 'other_block', 'tx_failed',
  'no_creation_log', 'log_not_this_token', 'receipt_mismatch', 'no_code',
]))
export const NODE_ERROR_CODES = Object.freeze(new Set(['http_error', 'rpc_error', 'no_result', 'wrong_chain', 'no_creation_time', 'too_recent', 'no_block', 'not_final', 'code_not_hex', 'node_error']))
const CHECK_STATUSES = Object.freeze(['confirmed', 'mismatch', 'failed', 'pending'])
// An operator is named by its domain (rpc-operators.mjs operatorName), never by a URL: a path, a key, a port or a scheme
// makes it null.
const operatorLabel = (op) => { const v = String(op ?? '').toLowerCase(); return /^(?=.{3,64}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v) ? v : null }
const isoOf = (t) => { const ms = typeof t === 'string' ? Date.parse(t) : NaN; return Number.isFinite(ms) && Math.abs(ms) < 8.64e15 ? new Date(ms).toISOString() : null }
/**
 * A chain check as an answer may carry it: closed codes, operator domains, ISO times, nothing else (outside review,
 * 15.12: a check's text copied into `evidence` could carry a node's URL and its key). Pure.
 */
export function chainCheckEvidence (c) {
  if (!c || typeof c !== 'object') return null
  const ne = Array.isArray(c.node_errors) ? c.node_errors.slice(0, 8).map((x) => ({ operator: operatorLabel(x && x.operator), code: NODE_ERROR_CODES.has(x && x.code) ? x.code : 'node_error' })) : []
  const created = isoOf(c.created_at)
  return {
    status: CHECK_STATUSES.includes(c.status) ? c.status : 'failed',
    at: isoOf(c.at),
    operators: (Array.isArray(c.operators) ? c.operators : []).slice(0, 8).map(operatorLabel).filter(Boolean),
    why: c.why == null ? null : WHY_CODES.has(c.why) ? c.why : 'check_error',
    ...(created ? { created_at: created } : {}),
    ...(ne.length ? { node_errors: ne } : {}),
  }
}
/**
 * The holds of the consistency lock (evm/core/stocks/chain-lock.mjs) on a chain served for verify alone: the listed
 * contract could not be read on its chain, or it is not what the list says; on Solana also a mint whose authority is not
 * one the issuer publishes, or whose issuer's own wallets could not be read. Never "listed" on any.
 */
export const CHAIN_LOCK_REASONS = Object.freeze(['chain_unread', 'chain_mismatch', 'mint_authority_mismatch', 'issuer_wallets_unread'])
/** The reasons that only mean "wait", never "something is wrong": no conflict alert counts them. */
/**
 * The reasons a held answer has a sentence of its own in heldError: the new-listing holds, and Base's B20 precompile
 * contradicting the list (evm/core/stocks/b20-derivation.mjs). Every other reason is the list locks' own sentence.
 */
export const OWN_SENTENCE_REASONS = Object.freeze([...HOLD_REASONS, 'sources_disagree', ...CHAIN_LOCK_REASONS])
export const WAITING_REASONS = Object.freeze(['awaiting_factory_confirmation', 'newly_listed'])

/** N: the hours a new listing waits (published in docs/explanation/methodology.md and the guard's README). */
export const NEW_LISTING_HOLD_H = 6
/** The longer hold of a burst (published beside N and K). */
export const BURST_HOLD_H = 24
const HOLD_H_MAX = 168
const hoursOf = (raw, dflt) => {
  const v = String(raw ?? '').trim()
  if (!/^[0-9]+(\.[0-9]+)?$/.test(v)) return dflt * 3600e3
  const h = Number(v)
  return h > 0 && h <= HOLD_H_MAX ? h * 3600e3 : dflt * 3600e3
}
/**
 * The window, in ms: STP_NEW_LISTING_HOLD_H when it is a number of hours above 0 and at most a week, else the default.
 * A typo never turns the hold off: zero, a negative, a word or a month give the default.
 */
export const newListingHoldMs = (env = process.env) => hoursOf(env.STP_NEW_LISTING_HOLD_H, NEW_LISTING_HOLD_H)
/** A burst's hold, in ms: STP_LIST_BURST_HOLD_H by the same rule, and never shorter than the window itself. */
export const burstHoldMs = (env = process.env) => Math.max(hoursOf(env.STP_LIST_BURST_HOLD_H, BURST_HOLD_H), newListingHoldMs(env))

/**
 * K: how many never-seen addresses one read may add before all of them get the longer hold, per issuer. Above the
 * largest batch each issuer has added in one read since the archive began (measured on the host 11.12.2026, counts in
 * the owner's local report, not here): Coinbase adds tokens in batches of tens now and then, Robinhood a few at a time,
 * Ondo and Dinari had no archive to measure and get Robinhood's. A poisoned list that adds hundreds is the case this
 * exists for; one or two fakes slip under it and meet the window and the chain check instead.
 * xStocks (a chain served for verify alone) gets the low number on purpose: it has no archive to measure either, and no
 * check of who created a contract follows its hold, so the wait is all there is. A larger genuine launch waits the longer
 * hold: late, never wrong.
 */
export const LIST_GROWTH_MAX = Object.freeze({ coinbase: 50, robinhood: 20, ondo: 20, dinari: 20, xstocks: 20 })
const GROWTH_FALLBACK = 20
/** STP_LIST_GROWTH_MAX (one whole number from 1 to 1000 for every issuer) when set, else the issuer's own. */
export function listGrowthMax (issuer, env = process.env) {
  const v = String(env.STP_LIST_GROWTH_MAX ?? '').trim()
  if (/^[0-9]+$/.test(v)) { const n = Number(v); if (n >= 1 && n <= 1000) return n }
  // Own keys only (outside review, 12.12): 'constructor' or '__proto__' would give a function, and no burst ever.
  return Object.hasOwn(LIST_GROWTH_MAX, issuer) ? LIST_GROWTH_MAX[issuer] : GROWTH_FALLBACK
}

/**
 * Addresses first listed on or after this need the chain check before they are listed. Everything listed before it was
 * answered as listed for weeks, backed by the factory mirror; asking the chain again for all of it at the deploy would
 * hold every token while hundreds of reads ran.
 */
export const CHAIN_CHECK_FROM = Date.parse('2026-12-11T00:00:00Z')

/**
 * The addresses of one read that count as a burst: the never-seen ones, when they are more than `max` and there was a
 * baseline to compare with. Pure.
 * @param {string[]} fresh   addresses of this read not seen before
 * @param {number} max
 * @param {boolean} baseline whether anything was seen before this read
 * @returns {string[]}
 */
export function burstOf (fresh, max, baseline) {
  return baseline && fresh.length > max ? fresh.slice() : []
}

/**
 * The bursts in an archive's timeline (history.mjs listingTimeline): every batch, after the first, whose never-seen
 * addresses are more than `max`. Returns address -> ms of the batch. Pure.
 */
export function burstsOfTimeline (batches, max) {
  const out = new Map()
  ;(batches || []).forEach((b, i) => {
    if (i === 0 || !Array.isArray(b.addresses) || b.addresses.length <= max) return
    for (const a of b.addresses) out.set(a, b.at)
  })
  return out
}

/**
 * Whether a record the list locks trust is still held here, and why: { reason, since, listed_since, hold_until?, evidence }
 * or null. Pure. Every doubt holds (review 11.12): an unknown time, a clock that is not a number, a baseline nobody could
 * vouch for, a confirmation older than the listing it is about or from fewer than two operators.
 * @param {object} p
 * @param {number|null} p.firstListedAt  when the address was last added to the list (ms); null or undefined: unknown, held
 * @param {number} p.now
 * @param {number} p.holdMs
 * @param {number|undefined} p.burstAt   the time of the burst that added it, if one did
 * @param {number} [p.burstMs]           the burst's longer hold
 * @param {object|null} p.chainCheck     { status: 'confirmed'|'mismatch'|'failed'|'pending', at, operators, created_at? } or null
 * @param {boolean} p.needsChainCheck    whether this issuer's addresses are checked on chain at all
 * @param {boolean} [p.baselineUnverified] on a list first read with no archive and nothing kept (a fresh host, a restore
 *                                       without history): its addresses are no evidence of age, so each must be confirmed
 *                                       on chain, and waits the window from its creation on chain
 */
export function holdOf ({ firstListedAt, now, holdMs, burstAt, burstMs = BURST_HOLD_H * 3600e3, chainCheck = null, needsChainCheck = false, baselineUnverified = false }) {
  // Only a time after 1970 is a time (outside review, 12.12): a caller's `?? 0` or `|| 0` must never read as a listing
  // from 1970, old and listed. 0 means something only with baselineUnverified: an unvouched baseline, which the chain
  // vouches for below.
  // A time a Date can hold (outside review, 15.12: a corrupt archive value must hold, never throw out of here).
  const known = Number.isFinite(firstListedAt) && firstListedAt > 0 && firstListedAt < 8.64e15
  const since = known ? new Date(firstListedAt).toISOString() : null
  const check = chainCheckEvidence(chainCheck)
  if (!Number.isFinite(now)) return { reason: 'newly_listed', since, listed_since: since, hold_until: null, evidence: null }
  // Nodes of two operators showed the creation was not the issuer's (listing-chain-check.mjs: one node alone never makes
  // a mismatch): the chain contradicts the list. Held at once, whatever else is known, as a contradiction, never a wait.
  if (check && check.status === 'mismatch' && check.operators.length >= 2) return { reason: CONTRADICTED_REASON, since, listed_since: since, evidence: { chain_check: check } }
  // A mismatch two operators did not both give (kept from an older check, or a caller's): no contradiction, still held.
  if (check && check.status === 'mismatch') return { reason: 'chain_unconfirmed', since, listed_since: since, evidence: { chain_check: check } }
  // A burst with a time that is no time is still a burst (outside review, 15.12): it is held from now, never dropped.
  const burst = burstAt !== undefined && burstAt !== null
  if (burst && !(Number.isFinite(burstAt) && burstAt > 0 && burstAt < 8.64e15)) return { reason: 'listing_burst', since, listed_since: since, hold_until: null, evidence: needsChainCheck ? { chain_check: check || { status: 'pending' } } : null }
  const unverified = baselineUnverified === true
  // An hour count, or nothing, is no window (outside review, 12.12): `now - x < undefined` is false, which would list at once.
  if (!(Number.isFinite(holdMs) && holdMs > 0) || !(Number.isFinite(burstMs) && burstMs > 0)) return { reason: 'newly_listed', since, listed_since: since, hold_until: null, evidence: null }
  // A burst, a baseline nobody vouched for and anything listed since CHAIN_CHECK_FROM are checked on chain.
  const mustCheck = needsChainCheck && (burst || !known || unverified || firstListedAt >= CHAIN_CHECK_FROM)
  // A confirmation counts when two distinct operators gave it, after the address was (last) added to the list.
  const ops = new Set(check && Array.isArray(check.operators) ? check.operators : [])
  const confirmed = Boolean(check && check.status === 'confirmed' && ops.size >= 2 && Date.parse(check.at) >= (known ? firstListedAt : unverified && firstListedAt === 0 ? 0 : Infinity))
  const pending = { chain_check: check || { status: 'pending' } }
  if (burst && now - burstAt < burstMs) return { reason: 'listing_burst', since, listed_since: since, hold_until: new Date(burstAt + burstMs).toISOString(), evidence: { burst_at: new Date(burstAt).toISOString(), ...(mustCheck ? pending : {}) } }
  // Unverified only means something where the chain is asked; a co-issuer with no baseline is first seen at that read
  // (firstListedAt) and waits the window from it below, with a real hold_until.
  // Without even that read's time there is nothing to count from: held below (`known` is false), never taken as old.
  if (unverified && needsChainCheck) {
    // No age from the list: the creation on chain says how new it is. Unconfirmed, it has no verdict at all.
    if (!confirmed) return { reason: 'chain_unconfirmed', since: null, listed_since: null, evidence: pending }
    const made = Date.parse(check.created_at)
    if (!Number.isFinite(made)) return { reason: 'chain_unconfirmed', since: null, listed_since: null, evidence: pending }
    if (now - made < holdMs) return { reason: 'newly_listed', since: null, listed_since: null, hold_until: new Date(made + holdMs).toISOString(), evidence: pending }
    return null
  }
  if (!known || now - firstListedAt < holdMs) return { reason: 'newly_listed', since, listed_since: since, hold_until: known ? new Date(firstListedAt + holdMs).toISOString() : null, evidence: mustCheck ? pending : null }
  if (mustCheck && !confirmed) return { reason: 'chain_unconfirmed', since, listed_since: since, evidence: pending }
  return null
}

/** What a held answer says, by reason: never "listed" and never "not listed". */
export function heldError (reason) {
  if (reason === 'newly_listed') return 'no verdict yet: the issuer listed this address only recently, and a new listing is held before it is answered as listed'
  if (reason === 'listing_burst') return 'no verdict yet: this address came with an unusually large batch of new listings, which waits longer before it is answered as listed'
  if (reason === 'chain_unconfirmed') return 'no verdict: the chain has not shown, on two operators\' nodes, that the issuer created this address through its own factory'
  if (reason === 'sources_disagree') return 'no verdict: Coinbase\'s list names this address, but Base\'s B20 precompile, read on two RPCs at one block, does not give it for Coinbase\'s factory and its salt'
  if (reason === 'chain_unread') return 'no verdict yet: the issuer list names this address, but its contract could not be read on the chain lately'
  if (reason === 'chain_mismatch') return 'no verdict: the issuer list names this address, but the contract there does not carry the symbol the list gives'
  if (reason === 'mint_authority_mismatch') return 'no verdict: the issuer list names this address, but its mint authority is not among the wallets the issuer publishes as its own'
  if (reason === 'issuer_wallets_unread') return 'no verdict yet: the issuer list names this address, but the wallets the issuer publishes as its own could not be read lately'
  return 'no verdict: the issuer list names this address, but the chain does not back it'
}
