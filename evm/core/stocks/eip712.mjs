// evm/core/stocks/eip712.mjs: EIP-712 typed data, hashed and signed by hand, on the two pinned primitives the anchor
// writer already trusts (evm/core/stocks/evm-tx.mjs): @noble/hashes for keccak-256 and @noble/curves for secp256k1.
//
// Shared core. The signed verdicts (evm/core/stocks/signed-verdict.mjs) and the EAS offchain attestations hash and sign
// through these functions; neither writes a second encoder or a second signer.
//
// Everything here is pure: bytes in, bytes out, no clock, no network, no file. A key arrives as 32 bytes, is used and is
// never kept or written by this module.
//
// ⚠ LOW-S ONLY, BOTH WAYS. signDigest always returns the low-s form, and recoverDigest refuses a high-s signature, a v
//   other than 27 or 28, and any length but 65 bytes: a valid signature has no malleable twin that also verifies.
import { keccak256 } from './evm-tx.mjs'
import { secp256k1 } from '@noble/curves/secp256k1.js'

export { keccak256 }

/** The curve order n, and n/2: s above it is the high-s twin. */
export const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n
export const HALF_N = SECP256K1_N >> 1n

const ATOMIC = /^(address|bool|string|bytes|bytes([1-9]|[12][0-9]|3[0-2])|u?int(8|16|24|32|40|48|56|64|72|80|88|96|104|112|120|128|136|144|152|160|168|176|184|192|200|208|216|224|232|240|248|256)?)$/
const ARRAY = /^(.+)\[(\d*)\]$/

const hexBytes = (h, what = 'value') => {
  if (typeof h !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(h)) throw new Error(`${what} must be 0x and whole hex bytes`)
  return Buffer.from(h.slice(2), 'hex')
}

/**
 * A type without its array suffixes (P[2][] → P), in one pass from the end: no regex that backtracks on a long run of
 * brackets, so a wallet-style types object cannot make it slow.
 */
function baseOf (t) {
  let i = t.length
  while (i > 0 && t[i - 1] === ']') {
    let j = i - 2
    while (j >= 0 && t[j] >= '0' && t[j] <= '9') j--
    if (j < 0 || t[j] !== '[') break
    i = j
  }
  return t.slice(0, i)
}

/** The types a struct refers to, itself first, then the rest sorted by name (EIP-712 encodeType). */
function dependencies (types, primary, found = new Set()) {
  if (found.has(primary) || !types[primary]) return found
  found.add(primary)
  for (const f of types[primary]) {
    const base = baseOf(f.type)
    if (types[base]) dependencies(types, base, found)
  }
  return found
}

function checkTypes (types) {
  if (!types || typeof types !== 'object') throw new Error('types must be an object')
  for (const [name, fields] of Object.entries(types)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`bad type name ${name}`)
    if (!Array.isArray(fields)) throw new Error(`type ${name} must list its fields`)
    const seen = new Set()
    for (const f of fields) {
      if (!f || typeof f.name !== 'string' || typeof f.type !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(f.name)) throw new Error(`bad field in ${name}`)
      if (seen.has(f.name)) throw new Error(`field ${f.name} twice in ${name}`)
      seen.add(f.name)
      const base = baseOf(f.type)
      if (!ATOMIC.test(base) && !types[base]) throw new Error(`unknown type ${f.type} in ${name}`)
    }
  }
}

export function encodeType (types, primary) {
  checkTypes(types)
  if (!types[primary]) throw new Error(`no type ${primary}`)
  const [first, ...rest] = [...dependencies(types, primary)]
  return [first, ...rest.sort()].map((t) => `${t}(${types[t].map((f) => `${f.type} ${f.name}`).join(',')})`).join('')
}

export const typeHash = (types, primary) => keccak256(Buffer.from(encodeType(types, primary), 'utf8'))

const word = (big) => Buffer.from(big.toString(16).padStart(64, '0'), 'hex')

function toBigInt (v, what) {
  if (typeof v === 'bigint') return v
  if (typeof v === 'number') { if (!Number.isSafeInteger(v)) throw new Error(`${what} is not a safe integer`); return BigInt(v) }
  if (typeof v === 'string' && /^(0|-?[1-9][0-9]*)$/.test(v)) return BigInt(v)
  if (typeof v === 'string' && /^0x[0-9a-fA-F]+$/.test(v)) return BigInt(v)
  throw new Error(`${what} is not an integer`)
}

/** One field's 32-byte word in encodeData. */
function encodeValue (types, type, value, what) {
  if (types[type]) return hashStruct(types, type, value)
  const arr = ARRAY.exec(type)
  if (arr) {
    if (!Array.isArray(value)) throw new Error(`${what} must be an array`)
    if (arr[2] !== '' && value.length !== Number(arr[2])) throw new Error(`${what} must have ${arr[2]} items`)
    return keccak256(Buffer.concat(value.map((v, i) => encodeValue(types, arr[1], v, `${what}[${i}]`))))
  }
  if (type === 'string') { if (typeof value !== 'string') throw new Error(`${what} must be a string`); return keccak256(Buffer.from(value, 'utf8')) }
  if (type === 'bytes') return keccak256(hexBytes(value, what))
  if (type === 'bool') { if (typeof value !== 'boolean') throw new Error(`${what} must be true or false`); return word(value ? 1n : 0n) }
  if (type === 'address') {
    if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value)) throw new Error(`${what} must be an address`)
    return word(BigInt(value))
  }
  const bn = /^bytes(\d+)$/.exec(type)
  if (bn) {
    const b = hexBytes(value, what)
    if (b.length !== Number(bn[1])) throw new Error(`${what} must be ${bn[1]} bytes`)
    return Buffer.concat([b, Buffer.alloc(32 - b.length)])
  }
  const int = /^(u?)int(\d*)$/.exec(type)
  if (int) {
    const bits = BigInt(int[2] || 256)
    const n = toBigInt(value, what)
    if (int[1] === 'u') {
      if (n < 0n || n >= (1n << bits)) throw new Error(`${what} is out of range for ${type}`)
      return word(n)
    }
    const lim = 1n << (bits - 1n)
    if (n < -lim || n >= lim) throw new Error(`${what} is out of range for ${type}`)
    return word(n < 0n ? (1n << 256n) + n : n)
  }
  throw new Error(`unknown type ${type}`)
}

/**
 * hashStruct(s) = keccak256(typeHash ‖ encodeData(s)). Every field the type names must be present; a field the type
 * does not name is refused (no silent drop: what is signed is exactly what is shown).
 */
export function hashStruct (types, primary, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${primary} must be an object`)
  const fields = types[primary]
  if (!fields) throw new Error(`no type ${primary}`)
  const extra = Object.keys(value).filter((k) => !fields.some((f) => f.name === k))
  if (extra.length) throw new Error(`${primary} has fields its type does not name: ${extra.join(', ')}`)
  const parts = [typeHash(types, primary)]
  for (const f of fields) {
    if (!Object.hasOwn(value, f.name) || value[f.name] === undefined) throw new Error(`${primary}.${f.name} is missing`)
    parts.push(encodeValue(types, f.type, value[f.name], `${primary}.${f.name}`))
  }
  return keccak256(Buffer.concat(parts))
}

const DOMAIN_FIELDS = Object.freeze([
  { name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' }, { name: 'salt', type: 'bytes32' },
])

/** The EIP712Domain fields a domain object uses, in the standard's order. */
export const domainTypeOf = (domain) => DOMAIN_FIELDS.filter((f) => domain && Object.hasOwn(domain, f.name))

export function domainSeparator (domain) {
  const fields = domainTypeOf(domain)
  if (!fields.length) throw new Error('a domain needs at least one field')
  return hashStruct({ EIP712Domain: fields }, 'EIP712Domain', domain)
}

/** The 32 bytes that are signed: keccak256(0x19 0x01 ‖ domainSeparator ‖ hashStruct(message)). */
export function typedDataDigest ({ domain, types, primaryType, message }) {
  const own = Object.fromEntries(Object.entries(types).filter(([k]) => k !== 'EIP712Domain'))
  return keccak256(Buffer.concat([Buffer.from([0x19, 0x01]), domainSeparator(domain), hashStruct(own, primaryType, message)]))
}

/** Sign a 32-byte digest: '0x' + r ‖ s ‖ v (65 bytes), v 27 or 28, s always low. */
export function signDigest (digest, privateKey) {
  const d = Buffer.from(digest)
  const sk = Buffer.from(privateKey)
  if (d.length !== 32) throw new Error('a digest is 32 bytes')
  if (sk.length !== 32) throw new Error('a private key is 32 bytes')
  // noble signs low-s by default; prehash off because the digest is already keccak.
  const sig = Buffer.from(secp256k1.sign(d, sk, { format: 'recovered', prehash: false, lowS: true }))
  const rs = sig.subarray(1, 65)
  if (BigInt('0x' + rs.subarray(32).toString('hex')) > HALF_N) throw new Error('signer produced a high-s signature')
  return '0x' + Buffer.concat([rs, Buffer.from([27 + sig[0]])]).toString('hex')
}

/** Why a signature is refused, closed. */
export const SIGNATURE_FAULTS = Object.freeze(['signature_malformed', 'signature_v', 'signature_high_s', 'signature_range', 'signature_unrecoverable'])

/**
 * The address that signed `digest`, lower case. Throws an Error whose `.reason` is one of SIGNATURE_FAULTS for any form
 * but 65 bytes with v 27/28, 0 < r < n and 0 < s ≤ n/2.
 */
export function recoverDigest (digest, signature) {
  const fail = (reason) => Object.assign(new Error(reason), { reason })
  const d = Buffer.from(digest)
  if (d.length !== 32) throw fail('signature_malformed')
  if (typeof signature !== 'string' || !/^0x[0-9a-f]{130}$/.test(signature)) throw fail('signature_malformed')
  const b = Buffer.from(signature.slice(2), 'hex')
  const v = b[64]
  if (v !== 27 && v !== 28) throw fail('signature_v')
  const r = BigInt('0x' + b.subarray(0, 32).toString('hex'))
  const s = BigInt('0x' + b.subarray(32, 64).toString('hex'))
  if (r === 0n || r >= SECP256K1_N || s === 0n || s >= SECP256K1_N) throw fail('signature_range')
  if (s > HALF_N) throw fail('signature_high_s')
  let pub
  try {
    pub = secp256k1.recoverPublicKey(Buffer.concat([Buffer.from([v - 27]), b.subarray(0, 64)]), d, { prehash: false, format: 'recovered' })
  } catch (_) { throw fail('signature_unrecoverable') }
  const full = Buffer.from(secp256k1.Point.fromBytes(pub).toBytes(false))
  return '0x' + keccak256(full.subarray(1)).subarray(12).toString('hex')
}

/** The high-s twin of a signature: (r, n - s, v flipped). For tests and the docs' example of what is refused. */
export function highSTwin (signature) {
  const b = Buffer.from(signature.slice(2), 'hex')
  const s = BigInt('0x' + b.subarray(32, 64).toString('hex'))
  const twin = Buffer.concat([b.subarray(0, 32), word(SECP256K1_N - s), Buffer.from([b[64] === 27 ? 28 : 27])])
  return '0x' + twin.toString('hex')
}
