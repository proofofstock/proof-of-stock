// @ts-check
// scripts/stocks/issuers-own.mjs: THE ONE GUARD against calling the issuer's own token a look-alike (29.12).
//
// The factory makes tokens the issuer's list does not name (tests, not listed yet, taken off the list): scripts/stocks/
// issuer-mirror.mjs. Such a token is named the way the issuer names its tokens, because the issuer named it, so the
// name rules read it as a copy. Production answered `imitates` beside `issuer_factory.created: true`.
//
// The rule, asked by the site's publication gate (apps/stocks-web.mjs claimGateOf, verifyOf), by the hourly list
// (impostor-list.mjs) and by the case archive (evm/core/stocks/history.mjs caseEvents):
//   issuer_made        the factory's record holds the creation, or our archive closed a case for that reason: never a
//                      look-alike, whatever kind matched. Not "listed" either: the factory is no list.
//                      Having been on an issuer's list is NOT a ground: a wrong or compromised list would clear a copy for
//                      good (review 29.12). The issuer's real tokens are in the factory's record.
//   factory_undecided  only issuer_name_suffix (the issuer's way of naming): the record does not settle it. THE RECORD IS
//                      TAKEN AS COMPLETE UP TO THE TIME OF ITS TARGET BLOCK once the slow reconcile (issuer-mirror.mjs) has
//                      walked the whole range at least once. A token seen before that time and not in it is then not the issuer's. One seen
//                      only after it, or never dated, or any while the record is not taken as complete, may be a creation
//                      the record has not reached. A doubt does not accuse.
//   null               nothing speaks against the claim.
import { MIRRORS, caughtUp } from './issuer-mirror.mjs'

/** @typedef {'issuer_made' | 'factory_undecided'} OwnReason */
/** @typedef {(address: string, kind?: string | null, seenAt?: string | null) => OwnReason | null} OwnGuard  `seenAt`: a time at which the token was already there */
/** @typedef {{ tokens?: Array<{ address: string }>, revoked?: Array<{ address: string }>, last_ok?: { target_block_time: string } | null, scanned_to?: number | null, reconcile?: { at: number | null, finished_at?: string | null } }} Mirror */

/** The kind that says only "named the issuer's way", which the issuer's own tokens are too. */
export const NAMING_KIND = 'issuer_name_suffix'

/**
 * The time up to which the factory's record is taken as complete, in ms, or null: missing, still being built, or never
 * walked again in full (the slow reconcile finds logs the forward scan missed). Listed addresses still awaiting their
 * creation do not count: one record the factory never made would put a whole chain in doubt for as long as it stayed.
 * @param {Mirror | null | undefined} mirror  through validMirror
 */
export function factoryCompleteTo (mirror) {
  const at = mirror?.last_ok ? Date.parse(mirror.last_ok.target_block_time) : NaN
  if (!Number.isFinite(Date.parse(String(mirror?.reconcile?.finished_at ?? '')))) return null
  return caughtUp(mirror) && Number.isFinite(at) ? at : null
}

/** A time at which the token was already there: first seen by our sweeps, else when we flagged it. @param {any} x an item or a case */
export const sightingOf = (x) => x?.first_seen_at ?? x?.flagged_at ?? null

/**
 * @param {object} p
 * @param {string} p.chain
 * @param {Mirror | null | undefined} p.mirror
 * @param {(address: string) => string | null | undefined} [p.recorded]  what our archive says of it (history.mjs ownRecordedOf)
 * @param {(address: string) => boolean} [p.made]  the creation lookup, where the caller has an index of mirror.tokens
 * @param {boolean} [p.doubts]  false: the record is not consulted for what it lacks (a server without the list locks)
 * @returns {OwnGuard}
 */
export function ownGuard ({ chain, mirror, recorded = () => null, made = undefined, doubts = true }) {
  const index = made ? null : new Set((mirror?.tokens || []).map((t) => t.address))
  const has = made || ((/** @type {string} */ a) => Boolean(index?.has(a)))
  // A creation the chain no longer holds: what the archive said on its strength does not stand either.
  const revoked = new Set((mirror?.revoked || []).map((t) => t.address))
  // A chain with no factory record as a source has nothing to settle.
  const asks = doubts && Object.hasOwn(MIRRORS, chain), completeTo = factoryCompleteTo(mirror)
  return (address, kind = null, seenAt = null) => {
    const a = String(address || '').toLowerCase()
    if (has(a)) return 'issuer_made'
    const said = recorded(a)
    if (said === 'issuer_made' && !revoked.has(a)) return said
    if (!asks || kind !== NAMING_KIND) return null
    const seen = seenAt == null ? NaN : Date.parse(seenAt)
    return completeTo !== null && seen <= completeTo ? null : 'factory_undecided'
  }
}
/** Whether the guard's answer says the address is the issuer's own, and not only a doubt. @param {OwnReason | null} r */
export const isIssuersOwn = (r) => r === 'issuer_made'
