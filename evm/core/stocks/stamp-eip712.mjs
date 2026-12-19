// @ts-check
// evm/core/stocks/stamp-eip712.mjs: EIP-712 typed-data hashing and secp256k1 signing, for the Stamp and the Exam
// certificate. (The bare signed verdict has its own evm/core/stocks/eip712.mjs, from before this one landed; one of the
// two is to be folded into the other.) Built on the same two audited primitives as evm-tx.mjs: @noble/hashes for
// keccak-256 and @noble/curves for secp256k1. No Buffer, so it type-checks and runs anywhere.
//
// ⚠ ONLY THE TYPES WE USE. Atomic types: uintN, intN, address, bool, bytes32, string; structs; dynamic arrays of
//   structs or atomics. Anything else (bytes, fixed arrays, bytesN other than 32) throws: a type we do not sign is
//   never guessed at.
// ⚠ LOW-S ONLY. A signature whose s is above n/2 is refused when verifying: it is the malleable twin of a valid one.
// ⚠ THE DIGEST, NEVER A MESSAGE. sign() takes typed data and hashes it here; nothing in this module signs a digest it is
//   handed from outside.

import { keccak_256 } from '@noble/hashes/sha3.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'

/** @typedef {{ name: string, type: string }} Field */
/** @typedef {Record<string, readonly Field[]>} Types */

const enc = new TextEncoder()
const N = secp256k1.Point.CURVE().n
const HALF_N = N >> 1n

/** keccak-256 of bytes. @param {Uint8Array} b @returns {Uint8Array} */
export const keccak256 = (b) => keccak_256(b)

/** Lower-case 0x hex of bytes. @param {Uint8Array} b @returns {string} */
export function toHex (b) {
  let s = '0x'
  for (const x of b) s += x.toString(16).padStart(2, '0')
  return s
}

/**
 * Bytes of 0x hex. Upper-case hex is refused: the JSON mirror is lower case, and two spellings of one value are one
 * too many.
 * @param {string} h
 * @returns {Uint8Array}
 */
export function fromHex (h) {
  if (typeof h !== 'string' || !/^0x([0-9a-f]{2})*$/.test(h)) throw new Error('not lower-case 0x hex of whole bytes')
  const out = new Uint8Array((h.length - 2) / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(2 + 2 * i, 4 + 2 * i), 16)
  return out
}

/** @param {readonly Uint8Array[]} parts @returns {Uint8Array} */
function concat (parts) {
  let n = 0
  for (const p of parts) n += p.length
  const out = new Uint8Array(n)
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}

/** A 32-byte big-endian word of a non-negative bigint. @param {bigint} v @returns {Uint8Array} */
function word (v) {
  const out = new Uint8Array(32)
  for (let i = 31; i >= 0 && v > 0n; i--) { out[i] = Number(v & 0xffn); v >>= 8n }
  return out
}

/** @param {unknown} v @returns {bigint} */
function toBig (v) {
  if (typeof v === 'bigint') return v
  if (typeof v === 'number' && Number.isSafeInteger(v)) return BigInt(v)
  if (typeof v === 'string' && /^-?(0|[1-9][0-9]*)$/.test(v)) return BigInt(v)
  throw new Error(`not an integer: ${JSON.stringify(typeof v === 'bigint' ? String(v) : v)}`)
}

/** The struct types a type refers to, itself included. @param {string} primary @param {Types} types @param {Set<string>} [found] */
function dependencies (primary, types, found = new Set()) {
  const base = primary.replace(/\[\]$/, '')
  if (found.has(base) || !types[base]) return found
  found.add(base)
  for (const f of types[base]) dependencies(f.type, types, found)
  return found
}

/**
 * The type string EIP-712 hashes: the primary type, then the types it refers to sorted by name.
 * @param {string} primary
 * @param {Types} types
 * @returns {string}
 */
export function encodeType (primary, types) {
  const deps = [...dependencies(primary, types)].filter((t) => t !== primary).sort()
  return [primary, ...deps].map((t) => `${t}(${types[t].map((f) => `${f.type} ${f.name}`).join(',')})`).join('')
}

/** @param {string} primary @param {Types} types @returns {Uint8Array} */
export const typeHash = (primary, types) => keccak256(enc.encode(encodeType(primary, types)))

/**
 * One field's 32-byte encoding.
 * @param {Types} types
 * @param {string} type
 * @param {unknown} value
 * @returns {Uint8Array}
 */
function encodeValue (types, type, value) {
  if (type.endsWith('[]')) {
    if (!Array.isArray(value)) throw new Error(`${type} needs an array`)
    const inner = type.slice(0, -2)
    return keccak256(concat(value.map((v) => encodeValue(types, inner, v))))
  }
  if (types[type]) return hashStruct(type, types, /** @type {Record<string, unknown>} */ (value))
  if (type === 'string') {
    if (typeof value !== 'string') throw new Error('string needs a string')
    return keccak256(enc.encode(value))
  }
  if (type === 'bool') {
    if (typeof value !== 'boolean') throw new Error('bool needs true or false')
    return word(value ? 1n : 0n)
  }
  if (type === 'address') {
    const b = fromHex(String(value))
    if (b.length !== 20) throw new Error('address needs 20 bytes')
    return concat([new Uint8Array(12), b])
  }
  if (type === 'bytes32') {
    const b = fromHex(String(value))
    if (b.length !== 32) throw new Error('bytes32 needs 32 bytes')
    return b
  }
  const m = /^(u?)int(\d+)$/.exec(type)
  if (m) {
    const bits = Number(m[2])
    if (bits < 8 || bits > 256 || bits % 8) throw new Error(`no such type: ${type}`)
    const v = toBig(value)
    if (m[1]) {
      if (v < 0n || v >= 1n << BigInt(bits)) throw new Error(`${type} out of range`)
      return word(v)
    }
    const lim = 1n << BigInt(bits - 1)
    if (v < -lim || v >= lim) throw new Error(`${type} out of range`)
    return word(v < 0n ? (1n << 256n) + v : v)
  }
  throw new Error(`a type this module does not sign: ${type}`)
}

/**
 * hashStruct(s) = keccak256(typeHash ‖ encodeData(s)). Every field of the type must be present, and no other.
 * @param {string} primary
 * @param {Types} types
 * @param {Record<string, unknown>} data
 * @returns {Uint8Array}
 */
export function hashStruct (primary, types, data) {
  const fields = types[primary]
  if (!fields) throw new Error(`no such type: ${primary}`)
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${primary} needs an object`)
  const names = fields.map((f) => f.name)
  const extra = Object.keys(data).filter((k) => !names.includes(k))
  if (extra.length) throw new Error(`${primary}: fields it does not have: ${extra.join(', ')}`)
  for (const n of names) if (!Object.prototype.hasOwnProperty.call(data, n)) throw new Error(`${primary}: missing ${n}`)
  return keccak256(concat([typeHash(primary, types), ...fields.map((f) => encodeValue(types, f.type, data[f.name]))]))
}

/**
 * The digest that is signed: keccak256(0x19 0x01 ‖ domainSeparator ‖ hashStruct(message)).
 * @param {{ domainTypes: readonly Field[], domain: Record<string, unknown>, types: Types, primaryType: string, message: Record<string, unknown> }} td
 * @returns {Uint8Array}
 */
export function typedDataDigest ({ domainTypes, domain, types, primaryType, message }) {
  const sep = hashStruct('EIP712Domain', { ...types, EIP712Domain: domainTypes }, domain)
  return keccak256(concat([new Uint8Array([0x19, 0x01]), sep, hashStruct(primaryType, types, message)]))
}

/**
 * The address of a 32-byte private key, lower case.
 * @param {Uint8Array} sk
 * @returns {string}
 */
export function addressOfKey (sk) {
  if (!(sk instanceof Uint8Array) || sk.length !== 32) throw new Error('a private key is 32 bytes')
  return toHex(keccak256(secp256k1.getPublicKey(sk, false).subarray(1)).subarray(12))
}

/**
 * Sign typed data, as 65 bytes r ‖ s ‖ v with v in {27, 28}, low-s. The digest is made here, from the typed data:
 * nothing in this module signs 32 bytes handed in from outside (outside review, 17.12).
 * @param {{ domainTypes: readonly Field[], domain: Record<string, unknown>, types: Types, primaryType: string, message: Record<string, unknown> }} td
 * @param {Uint8Array} sk
 * @returns {string}
 */
export function signTypedData (td, sk) {
  return signDigest(typedDataDigest(td), sk)
}

/** @param {Uint8Array} digest @param {Uint8Array} sk @returns {string} */
function signDigest (digest, sk) {
  if (!(digest instanceof Uint8Array) || digest.length !== 32) throw new Error('a digest is 32 bytes')
  if (!(sk instanceof Uint8Array) || sk.length !== 32 || !secp256k1.utils.isValidSecretKey(sk)) throw new Error('shape')
  // lowS is noble's default; prehash is off because the digest is keccak, not sha256.
  const sig = secp256k1.sign(digest, sk, { format: 'recovered', prehash: false })
  return toHex(concat([sig.subarray(1, 65), new Uint8Array([27 + sig[0]])]))
}

/**
 * Who signed a digest, or null for a signature that is malformed, high-s, or has v outside {27, 28}.
 * @param {Uint8Array} digest
 * @param {string} signature 0x hex of 65 bytes
 * @returns {string | null}
 */
export function recoverSigner (digest, signature) {
  let b
  try { b = fromHex(signature) } catch { return null }
  if (b.length !== 65) return null
  const v = b[64]
  if (v !== 27 && v !== 28) return null
  const r = BigInt(toHex(b.subarray(0, 32))), s = BigInt(toHex(b.subarray(32, 64)))
  if (r === 0n || r >= N || s === 0n || s > HALF_N) return null
  try {
    const pub = secp256k1.recoverPublicKey(concat([new Uint8Array([v - 27]), b.subarray(0, 64)]), digest, { prehash: false })
    return toHex(keccak256(secp256k1.Point.fromBytes(pub).toBytes(false).subarray(1)).subarray(12))
  } catch { return null }
}
