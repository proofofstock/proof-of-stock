// @ts-check
// evm/core/stocks/chain-lock.mjs: the consistency lock of a chain served for verify alone (apps/stocks-verify-only.mjs).
//
// The issuer's list alone decides who is listed. This lock only takes a "listed" away: the contract at the listed address
// must exist and carry the symbol the list gives for it. Anyone can deploy a contract with any symbol, so a match proves
// nothing and never lists an address; a mismatch says the list and the chain do not describe one thing, and then the
// answer is no verdict. Pure: it is handed the reading, the record and the clock.
//
//   chain_unread    no reading, one older than LOCK_FRESH_MS, or a contract whose symbol could not be read
//   chain_mismatch  no contract at the address, or another symbol than the list's
//
// On a chain whose issuer publishes its own wallets (Solana), two more, asked only when the caller hands them in:
//   mint_authority_mismatch  who may mint more of the token is not one of those wallets, or nobody may
//   issuer_wallets_unread    those wallets could not be read lately
// Every other authority of a mint may change and holds nothing: an issuer turns its keys, and has done so.
//
// What a reading holds is the chain family's own business (apps/evm-token-reader.mjs reads code and symbol() on an EVM
// chain): `exists` is whether the token's contract or account is there, `symbol` its own symbol.

/** @typedef {{ readonly at: number, readonly exists: boolean, readonly symbol: string | null, readonly mintAuthority?: string | null }} TokenReading */
/** The wallets an issuer publishes as its own, and when they were read. @typedef {{ readonly at: number, readonly has: (address: string) => boolean }} IssuerWallets */
/** @typedef {'chain_unread' | 'chain_mismatch' | 'mint_authority_mismatch' | 'issuer_wallets_unread'} LockReason */

/** How long a good reading backs a listing. */
export const LOCK_FRESH_MS = 24 * 3600e3
/** A good reading is taken again once it is this old: well before it stops counting. */
export const LOCK_REREAD_MS = 12 * 3600e3
/** After a reading that holds the listing, or none, the next try comes this soon. */
export const LOCK_RETRY_MS = 10 * 60e3

/**
 * Why a listed record is held by its own chain, or null when the chain agrees with the list. Every doubt holds.
 * @param {object} p
 * @param {{ symbol?: unknown } | null | undefined} p.record  the issuer's record
 * @param {TokenReading | null | undefined} p.reading
 * @param {number} p.now
 * @param {IssuerWallets | null} [p.wallets]  null: this chain's issuer publishes its wallets and they were not read;
 *   absent: it publishes none, and nobody's authority is asked about
 * @returns {LockReason | null}
 */
export function lockOf ({ record, reading, now, wallets }) {
  if (!reading || !Number.isFinite(reading.at) || !Number.isFinite(now) || now - reading.at > LOCK_FRESH_MS) return 'chain_unread'
  if (reading.exists !== true) return 'chain_mismatch'
  if (typeof reading.symbol !== 'string' || reading.symbol === '') return 'chain_unread'
  // A list that gives no symbol leaves nothing to compare: not backed, so not answered.
  if (!record || typeof record.symbol !== 'string' || record.symbol === '') return 'chain_unread'
  if (reading.symbol !== record.symbol) return 'chain_mismatch'
  if (wallets === undefined) return null
  if (!wallets || !Number.isFinite(wallets.at) || now - wallets.at > LOCK_FRESH_MS) return 'issuer_wallets_unread'
  return typeof reading.mintAuthority === 'string' && wallets.has(reading.mintAuthority) ? null : 'mint_authority_mismatch'
}

/**
 * Whether a listed address is due a reading: none tried yet, one that holds it, or a good one that is getting old. Never
 * sooner than LOCK_RETRY_MS after the last try, so a node that fails is not asked in a loop, and a failed re-read of a
 * good one is tried again long before the good one stops counting.
 * @param {object} p
 * @param {{ symbol?: unknown }} p.record
 * @param {TokenReading | null | undefined} p.reading
 * @param {number | null | undefined} p.triedAt  the last try, read or not
 * @param {number} p.now
 * @param {number} [p.rereadMs]  how old a good one may be, where a sweep is cheap enough to be sooner
 * @returns {boolean}
 */
export function lockDue ({ record, reading, triedAt, now, rereadMs = LOCK_REREAD_MS }) {
  if (triedAt != null && now - triedAt < LOCK_RETRY_MS) return false
  return !reading || lockOf({ record, reading, now }) !== null || now - reading.at >= rereadMs
}
