// evm/core/stocks/issuers.mjs: which issuers this site reads, what they issue, and how a second issuer on one chain is
// answered. Pure: it reads nothing and holds no state.
//
// Each chain has ONE primary issuer (scripts/stocks/stock-peg.mjs CHAINS): its list is the one the price recorder
// follows, the list locks guard, the archive hashes and /tokenlist.json publishes. Nothing about that changes here.
// A chain may also have CO-ISSUERS: other issuers whose own list names tokens on the same chain (Ondo on Robinhood Chain,
// 01.12.2026). A co-issuer's list is read on its own, slower clock, and only widens the yes: an address on a fresh
// co-issuer list is listed, by that issuer. Dinari on Base (08.12): its dShares, read from its own factory on chain.
//
// ⚠ A CO-ISSUER LIST WE COULD NOT READ IS LEFT OUT, NOT GUESSED. registries_checked names exactly the lists the answer was
//   decided against. When a co-issuer list is not fresh, "not listed" is said against the lists that were, which name
//   themselves; it never makes the primary answer unavailable (an outage at one issuer must not silence the chain).
// ⚠ THE ADDRESS DECIDES (evm/core/stocks/verify.mjs). A co-issuer record is matched by exact address only.
// ⚠ asset_class says what the issuer issues, not what the token is worth: 'stock' for every issuer read today. A token
//   that is listed nowhere has asset_class null, never a guess from its name.

import { foldAddress } from './address.mjs'

export const ASSET_CLASSES = Object.freeze(['stock'])

export const ISSUERS = Object.freeze({
  coinbase: Object.freeze({ label: 'Coinbase', asset_class: 'stock' }),
  robinhood: Object.freeze({ label: 'Robinhood', asset_class: 'stock' }),
  ondo: Object.freeze({ label: 'Ondo', asset_class: 'stock' }),
  dinari: Object.freeze({ label: 'Dinari', asset_class: 'stock' }),
  // Read only on a chain behind its switch (VERIFY_ONLY_ISSUERS below).
  xstocks: Object.freeze({ label: 'xStocks', asset_class: 'stock' }),
})

/** What an issuer issues, or null for an issuer this site does not read (and for null). */
export const assetClassOf = (issuer) => (issuer && Object.prototype.hasOwnProperty.call(ISSUERS, issuer) ? ISSUERS[issuer].asset_class : null)

/** How long a co-issuer list counts as fresh, and how often it is read, unless CO_LIST_CADENCE says otherwise for its
 *  issuer. Ondo's file changes by hand, a few times a month. */
// One hour (outside review, 01.12): no factory check backs a co-issuer listing yet, so a wrong row in its list is
// believed for at most this long after the last good read.
export const CO_LIST_FRESH_S = 3600
export const CO_LIST_EVERY_MS = 15 * 60e3
// Per issuer, where it differs from the above (owner, 10.12). Dinari's list is its factory on chain: a full read is
// every dShare and wrapped dShare, read by one node and confirmed by a node of another operator, through the host's
// paid node (STP_DINARI_RPC_BASE) only as a reserve. So it is not read in full every 15 minutes. Instead:
// - every 15 min a CHANGE CHECK reads only the lengths of the factory's two arrays at one finalized block. Lengths equal
//   to the list's renew it (length_checked_at); a length that differs makes the list not fresh and asks a full read.
//   A check renews only from a node whose finalized block is not behind the last read or check, and whose block time is
//   within check_max_lag_s of the clock (Base's finalized block trails the clock by a quarter of an hour or more, so
//   the bound is wider than that, and narrower than the hour a check stays good): a stuck or lagging node says
//   nothing about now, and the next node is asked.
// - a FULL READ runs when a length changed, when there is no list, or when the last full read is 23 hours old: an hour
//   before it stops being fresh, so the daily read (and a retry or two) lands while the list is still in use.
// - FRESH while the last full read is at most 24 hours old AND the last good change check at most an hour old AND no
//   change was seen since the full read. A check never makes a list by itself: only a confirmed full read does.
export const CO_LIST_CADENCE = Object.freeze(Object.assign(Object.create(null), {
  dinari: Object.freeze({ every_ms: 23 * 3600e3, fresh_s: 24 * 3600, check_every_ms: 15 * 60e3, check_fresh_s: 3600, check_max_lag_s: 45 * 60 }),
}))
/** After a failed read a list is tried again this soon (or at its own cadence, if that is sooner): never in a loop. */
export const CO_LIST_RETRY_MS = 15 * 60e3
/** How often an issuer's co-issuer list is read in full. */
export const coListEveryMs = (issuer) => CO_LIST_CADENCE[issuer]?.every_ms ?? CO_LIST_EVERY_MS
/** How long an issuer's co-issuer list counts as fresh after a good full read. */
export const coListFreshS = (issuer) => CO_LIST_CADENCE[issuer]?.fresh_s ?? CO_LIST_FRESH_S
/** The issuer's change check, { every_ms, fresh_s }, or null for an issuer read in full every time (Ondo). */
export const coListCheck = (issuer) => (CO_LIST_CADENCE[issuer]?.check_every_ms ? { every_ms: CO_LIST_CADENCE[issuer].check_every_ms, fresh_s: CO_LIST_CADENCE[issuer].check_fresh_s, max_lag_s: CO_LIST_CADENCE[issuer].check_max_lag_s } : null)

/**
 * Whether one co-issuer list may decide an answer now. A list: { issuer, records, at, checked_at?, changed? }; at is its
 * last good full read. An issuer with a change check (coListCheck) also needs a good check within its window
 * (checked_at; a full read counts as one) and no changed length seen since. freshS replaces the full-read window (tests).
 */
export function coListIsFresh (l, now, freshS = null) {
  if (!l || !Array.isArray(l.records) || !Number.isFinite(l.at)) return false
  if (now - l.at > (freshS ?? coListFreshS(l.issuer)) * 1000) return false
  const chk = coListCheck(l.issuer)
  if (!chk) return true
  if (l.changed) return false
  const checked = Math.max(l.at, Number.isFinite(l.checked_at) ? l.checked_at : -Infinity)
  return now - checked <= chk.fresh_s * 1000
}

/** The co-issuers per chain, by name. The reader is the app's to wire (apps/stocks-web.mjs), so this stays pure. */
export const CO_ISSUERS = Object.freeze(Object.assign(Object.create(null), { robinhood: Object.freeze(['ondo']), base: Object.freeze(['dinari']) }))

/**
 * The issuers of the chains that answer `verify` alone (evm/core/stocks/chains.mjs verifyOnlyChains), served by
 * apps/stocks-verify-only.mjs: the primary, whose list decides, and the co-issuers, whose lists only widen the yes. Kept
 * apart from CO_ISSUERS, which names the chains of the price recorder: nothing that loops over those sees these.
 */
export const VERIFY_ONLY_ISSUERS = Object.freeze(Object.assign(Object.create(null), {
  bsc: Object.freeze({ primary: 'xstocks', co: Object.freeze(['ondo']) }),
  solana: Object.freeze({ primary: 'xstocks', co: Object.freeze([]) }),
}))
/** Issuers known to have tokens on a chain whose own list is not read there: named in the coverage note of a "not listed". */
export const UNREAD_ISSUERS = Object.freeze(Object.assign(Object.create(null), { solana: Object.freeze(['ondo']) }))

/**
 * The co-issuer lists of one chain that may decide an answer now.
 * @param {Array<{issuer:string, records:object[]|null, at:number|null}>} lists
 * @returns {{ fresh: Array<{issuer, records, at}>, stale: string[] }}  stale: issuers whose list is old or never read
 */
export function freshCoLists (lists, now, freshS = null) {
  const fresh = [], stale = []
  for (const l of lists || []) {
    // freshS: one full-read window for every list (tests), or null for each issuer's own (coListIsFresh).
    if (coListIsFresh(l, now, freshS)) fresh.push(l)
    else if (l && l.issuer) stale.push(l.issuer)
  }
  return { fresh, stale }
}

/** The co-issuer record for an address, from fresh lists only: { issuer, record, at } or null. */
export function coListingOf (address, fresh) {
  const a = foldAddress(address)
  for (const l of fresh || []) {
    const r = l.records.find((x) => x.address === a)
    if (r) return { issuer: l.issuer, record: r, at: l.at }
  }
  return null
}

/**
 * A verify body (evm/core/stocks/verify.mjs verifyToken, status ok) widened by the chain's co-issuer lists. Returns a new
 * body; the primary answer is never changed when the primary list has the address.
 * - every fresh co-issuer list is added to registries_checked as "<issuer>:<chain>";
 * - an address on a fresh co-issuer list is listed, by that issuer: the look-alike labels the primary answer may carry
 *   (impostor, issuer_like_address) are dropped, since the issuer's own list names the address;
 * - co_registries_unavailable names the co-issuer lists that were not fresh, so a "not listed" says what it did not see.
 */
export function withCoListing (body, { chain, fresh = [], stale = [], now }) {
  const checked = [...(body.registries_checked || []), ...fresh.map((l) => `${l.issuer}:${chain}`)]
  const out = { ...body, registries_checked: checked, co_registries_unavailable: stale.map((i) => `${i}:${chain}`) }
  if (body.listed) return out
  // A co-issuer list not fresh could list this very address: no "impostor" claim then (post-deploy audit, 08.12).
  if (stale.length) out.impostor = null
  const hit = coListingOf(body.address, fresh)
  if (!hit) return out
  const r = hit.record
  const { listed_on_other_chain_held: _held, ...rest } = out
  return {
    ...rest,
    listed: true,
    issuer: hit.issuer,
    asset_class: assetClassOf(hit.issuer),
    symbol: r.symbol ?? null,
    name: r.name ?? null,
    isin: r.isin ?? null,
    minted: null,
    // Ondo's CSV and Dinari's factory publish no supply: said, never a bare null.
    minted_basis: 'not_reported',
    listed_on_other_chain: null,
    impostor: null,
    delisted_at: null,
    issuer_like_address: null,
    // The age of the co-issuer list that listed it; registry_age_s stays the primary list's.
    co_registry_age_s: Number.isFinite(now) ? Math.max(0, Math.round((now - hit.at) / 1000)) : null,
  }
}
