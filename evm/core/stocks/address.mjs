// @ts-check
// evm/core/stocks/address.mjs: one place that says what an address is on each chain, and its canonical form.
//
// The service compares addresses as strings: a token on the issuer's list, a key in a cache, a row of a log. Two
// spellings of one address must become one string, and two different addresses must never become one. On an EVM chain
// hex is case-insensitive, so the canonical form is lowercase. A chain whose addresses are case-sensitive (base58)
// must never be lowercased: two different keys would merge. So the canonical form belongs to the chain, and every
// comparison goes through normAddress(chain, s) instead of its own toLowerCase().
//
// EVM, exactly as verify.mjs did before this module: the input is lowercased first and then must be 0x followed by
// 40 hex characters. So an upper-case "0X" prefix is accepted and becomes "0x"; surrounding spaces are not trimmed.
//
// Solana: base58 that spells exactly 32 bytes (base58.mjs), taken as written. Nothing is changed in it, ever.

import { addressKindOf } from './chains.mjs'
import { decodeKey } from './base58.mjs'

export const EVM_ADDRESS = /^0x[0-9a-f]{40}$/

/**
 * The canonical form of an address on the chain, or null when it is not an address there (or the chain is not served).
 * @param {unknown} chain
 * @param {unknown} s
 * @returns {string | null}
 */
export function normAddress (chain, s) {
  if (typeof s !== 'string') return null
  const kind = addressKindOf(chain)
  if (kind === 'evm') { const a = s.toLowerCase(); return EVM_ADDRESS.test(a) ? a : null }
  if (kind === 'solana') return decodeKey(s) ? s : null
  return null
}

/**
 * An address already known to be one, in its canonical form, where its chain is not at hand: 0x hex lowercase, any other
 * spelling as it is. Never a check: that is normAddress.
 * @param {unknown} s
 * @returns {string}
 */
export function foldAddress (s) {
  const a = String(s ?? '')
  return /^0x/i.test(a) ? a.toLowerCase() : a
}

/**
 * True for an address as a kept list or a log of this service holds it on the chain: canonical there, and lowercase hex on
 * a chain that is not served (a kept file is read by scripts that serve no switched chain).
 * @param {unknown} chain
 * @param {unknown} s
 * @returns {boolean}
 */
export const isKeptAddress = (chain, s) => (addressKindOf(chain) === 'solana' ? isCanonicalAddress(chain, s) : typeof s === 'string' && EVM_ADDRESS.test(s))

/**
 * True when s is already an address of the chain in its canonical form.
 * @param {unknown} chain
 * @param {unknown} s
 * @returns {boolean}
 */
export const isCanonicalAddress = (chain, s) => typeof s === 'string' && normAddress(chain, s) === s

/** Of an address that is a listed one with the case of some letter changed: the words, and their code. */
export const LETTER_CASE_CHANGED = Object.freeze({ reason: 'letter_case_changed', error: 'the letter case of this address was changed: on this chain the case is part of the address, so this is another one, and no answer is given for it. Send the address exactly as its source writes it' })
/**
 * The addresses of a list with their letter case taken away, or null on a chain whose addresses have one form in any case.
 * For one question alone: is an address that is NOT on the list one that is, but for its case. Never a match, never a
 * listing: such an address is refused, and the listed one is not named.
 * @param {unknown} chain
 * @param {ReadonlyArray<{ address: string }>} records
 * @returns {Set<string> | null}
 */
export const caselessOf = (chain, records) => (addressKindOf(chain) === 'solana' ? new Set(records.map((r) => r.address.toLowerCase())) : null)
/** @param {Set<string> | null} caseless @param {string} address  one that is not on the list */
export const isCaseChanged = (caseless, address) => Boolean(caseless && caseless.has(address.toLowerCase()))

/**
 * The sentence a malformed address is refused with, per address kind.
 * @param {unknown} chain
 * @returns {string | null}
 */
export function addressFormOf (chain) {
  const kind = addressKindOf(chain)
  if (kind === 'evm') return '0x followed by 40 hex characters'
  if (kind === 'solana') return 'a Solana address: 32 bytes in base58, its letter case kept'
  return null
}
