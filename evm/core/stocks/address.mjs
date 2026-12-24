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

import { addressKindOf } from './chains.mjs'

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
  return null
}

/**
 * True when s is already an address of the chain in its canonical form.
 * @param {unknown} chain
 * @param {unknown} s
 * @returns {boolean}
 */
export const isCanonicalAddress = (chain, s) => typeof s === 'string' && normAddress(chain, s) === s

/**
 * The sentence a malformed address is refused with, per address kind.
 * @param {unknown} chain
 * @returns {string | null}
 */
export function addressFormOf (chain) {
  const kind = addressKindOf(chain)
  if (kind === 'evm') return '0x followed by 40 hex characters'
  return null
}
