// @ts-check
// evm/core/stocks/base58.mjs: Solana's spelling of 32 bytes. Pure.
//
// ⚠ CASE IS PART OF THE ADDRESS. `A` and `a` are two digits, so two spellings that differ in case are two addresses. Nothing
//   here folds, trims or repairs: a text is the spelling of 32 bytes or it is null.
// ⚠ ONE SPELLING PER ADDRESS. A leading `1` is a leading zero byte, so their numbers must agree: every 32 bytes have one
//   spelling and no other text decodes to them.

const DIGITS = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
/** @type {ReadonlyMap<string, number>} */
const VALUE = new Map([...DIGITS].map((c, i) => [c, i]))
const BYTES = 32
/** The shape alone, for a schema: the right letters and length. Not every such text is 32 bytes. */
export const BASE58_KEY_SHAPE = '[1-9A-HJ-NP-Za-km-z]{32,44}'

/**
 * The 32 bytes a text spells, or null when it spells none, or another number of bytes.
 * @param {unknown} s
 * @returns {Uint8Array | null}
 */
export function decodeKey (s) {
  if (typeof s !== 'string' || s.length < 32 || s.length > 44) return null
  const out = new Uint8Array(BYTES)
  let ones = 0
  while (ones < s.length && s[ones] === '1') ones++
  for (const c of s) {
    let carry = VALUE.get(c)
    if (carry === undefined) return null
    for (let i = BYTES - 1; i >= 0; i--) { carry += out[i] * 58; out[i] = carry & 255; carry >>= 8 }
    if (carry) return null // more than 32 bytes
  }
  let zeros = 0
  while (zeros < BYTES && out[zeros] === 0) zeros++
  return zeros === ones ? out : null
}

/**
 * The spelling of 32 bytes.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function encodeKey (bytes) {
  if (bytes.length !== BYTES) throw new Error('a key is 32 bytes')
  /** @type {number[]} */
  const digits = []
  for (const b of bytes) {
    let carry = b
    for (let i = 0; i < digits.length; i++) { carry += digits[i] << 8; digits[i] = carry % 58; carry = (carry / 58) | 0 }
    while (carry) { digits.push(carry % 58); carry = (carry / 58) | 0 }
  }
  let zeros = 0
  while (zeros < BYTES && bytes[zeros] === 0) zeros++
  return '1'.repeat(zeros) + digits.reverse().map((d) => DIGITS[d]).join('')
}
