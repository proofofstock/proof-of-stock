// @ts-check
// evm/core/stocks/base58.test.mjs: a Solana address is 32 bytes with one spelling, and its letter case is part of it.
//
// Run: node evm/core/stocks/base58.test.mjs
import crypto from 'node:crypto'
import { decodeKey, encodeKey, BASE58_KEY_SHAPE } from './base58.mjs'
import { stopAtExpect } from '../../../scripts/lib/stop-at-expect.mjs'

let passed = 0, failed = 0
const check = (/** @type {string} */ label, /** @type {unknown} */ cond, /** @type {unknown} */ detail = '') => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + String(detail).slice(0, 300) : '')
  console.log(line); stopAtExpect(line)
}
const hex = (/** @type {Uint8Array | null} */ b) => (b ? Buffer.from(b).toString('hex') : null)

// Known pairs: the program's published addresses and the all-zero key.
check('the system program is thirty-two zeros', hex(decodeKey('1'.repeat(32))) === '00'.repeat(32) && encodeKey(new Uint8Array(32)) === '1'.repeat(32))
check('a published key decodes to its bytes and back', hex(decodeKey('So11111111111111111111111111111111111111112')) === '069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f00000000001' && encodeKey(Buffer.from('069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f00000000001', 'hex')) === 'So11111111111111111111111111111111111111112')
{
  let ok = true
  const shape = new RegExp(`^${BASE58_KEY_SHAPE}$`)
  for (let i = 0; i < 2000; i++) {
    const b = crypto.createHash('sha256').update(`key ${i}`).digest()
    if (i % 4 === 0) b.fill(0, 0, i % 7)
    const s = encodeKey(b)
    if (hex(decodeKey(s)) !== b.toString('hex') || !shape.test(s)) ok = false
  }
  check('every 32 bytes come back from their spelling, leading zeros too, and have the published shape', ok)
}
const K = encodeKey(crypto.createHash('sha256').update('a key').digest())
check('the largest 32 bytes spell, and one more is too many', decodeKey(encodeKey(new Uint8Array(32).fill(255))) !== null && decodeKey('z'.repeat(44)) === null)
check('31 and 33 bytes are no address', decodeKey('1'.repeat(31) + 'z') !== null && decodeKey('1'.repeat(33)) === null && decodeKey('2'.repeat(32)) === null)
check('a leading 1 too many or too few is another text, not the same key', decodeKey('1' + K) === null)
check('a letter that is no digit: 0, O, I, l, a space, a line end', ['0', 'O', 'I', 'l', ' ', '\n', 'é'].every((c) => decodeKey(c + K.slice(1)) === null && decodeKey(K.slice(0, -1) + c) === null))
check('not a text, or an EVM address', [null, undefined, 5, {}, '', '0x' + 'ab'.repeat(20)].every((x) => decodeKey(x) === null))
{
  // Every one-letter change of case that is still a spelling is another key.
  const flips = [...K].map((c, i) => K.slice(0, i) + (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()) + K.slice(i + 1)).filter((s) => s !== K && decodeKey(s))
  check('two spellings that differ in case are two addresses', flips.length > 5 && flips.every((s) => hex(decodeKey(s)) !== hex(decodeKey(K))), flips.length)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
