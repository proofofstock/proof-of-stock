// @ts-check
// evm/core/stocks/token-2022.mjs: what a mint of Solana's Token-2022 program says of itself, from the bytes of its account.
// Pure: it is handed the bytes (apps/solana-mint-reader.mjs reads them) and, for an answer, the clock.
//
// The layout is the program's own: the 82 bytes every mint has, then, on a mint with extensions, zeros up to byte 165, the
// account type (1: a mint) and the extensions, each a type (u16), a length (u16) and that many bytes, little-endian.
//
// ⚠ THREE OUTCOMES, NEVER MIXED. A mint, read whole; `not_a_mint`, said of an account that is plainly something else (a
//   holder's account, a multisig, a mint never initialized); null, for bytes this reader does not understand. Null is
//   "not read": it says nothing about the token.
// ⚠ ALL OR NOTHING. An extension of ours with another length, one that comes twice, a value out of its range or bytes left
//   over make the whole mint null, so no fact is given from an account that was read wrong. An extension this reader does
//   not know is stepped over by its length: it is the program's to add new ones.
// ⚠ WHAT IS HERE PROVES NOTHING ABOUT WHO MADE THE MINT. Anyone can make a mint with any name, and can hand its
//   authorities to anyone's keys without their signature. The issuer's list alone says whose a mint is.
// ⚠ THE SYMBOL COUNTS ONLY WHEN IT IS IN THE MINT ITSELF: the metadata pointer must name this mint, and the metadata must
//   be about it. A pointer to another account is a symbol not read (null).

import { encodeKey } from './base58.mjs'

export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
/** A reading's facts are given for this long; past it each is null, "not read lately". */
export const MINT_FACTS_FRESH_MS = 2 * 3600e3

const BASE_LEN = 82
const TYPE_AT = 165
const MINT_TYPE = 1
const HOLDER_TYPE = 2
const ACCOUNT_LEN = 165
const MULTISIG_LEN = 355
/** The extensions read here: type -> its length, or null where it varies. */
const EXT = Object.freeze({ DEFAULT_STATE: 6, PERMANENT_DELEGATE: 12, TRANSFER_HOOK: 14, METADATA_POINTER: 18, METADATA: 19, SCALED_UI: 25, PAUSABLE: 26 })
/** @type {Readonly<Record<number, number | null>>} */
const LENGTH_OF = Object.freeze({ [EXT.DEFAULT_STATE]: 1, [EXT.PERMANENT_DELEGATE]: 32, [EXT.TRANSFER_HOOK]: 64, [EXT.METADATA_POINTER]: 64, [EXT.METADATA]: null, [EXT.SCALED_UI]: 56, [EXT.PAUSABLE]: 33 })
const SYMBOL_MAX = 200

/**
 * @typedef {object} MintFacts
 * @property {boolean} paused                       every transfer of the token is stopped; false too when it cannot be paused
 * @property {'initialized' | 'frozen'} default_account_state  how a new holder's account starts
 * @property {string | null} transfer_hook          the program every transfer runs through, or null: none
 * @property {string | null} permanent_delegate     the key that can move the token out of any account, or null: none
 * @property {number} multiplier                    shown units per raw unit, before `next_at`; 1 when the mint has no scale
 * @property {number} next_multiplier               and from `next_at` on
 * @property {number} next_at                       unix seconds
 */
/** @typedef {{ mint: true, symbol: string | null, mintAuthority: string | null, facts: MintFacts }} Mint */

/** @param {Uint8Array} b @returns {boolean} */
const allZero = (b) => b.every((x) => x === 0)
/** A key, or null for the 32 zeros that say "none". @param {Uint8Array} b @param {(b: Uint8Array) => string} spell */
const keyOrNone = (b, spell) => (allZero(b) ? null : spell(b))

/**
 * The extensions of a mint's account, by type, or null when they do not add up.
 * @param {Uint8Array} data
 * @returns {Map<number, Uint8Array> | null}
 */
function extensionsOf (data) {
  /** @type {Map<number, Uint8Array>} */
  const out = new Map()
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let at = TYPE_AT + 1
  while (at < data.length) {
    // Type 0 is where the extensions end: nothing but zeros may follow.
    if (at + 4 > data.length || view.getUint16(at, true) === 0) return allZero(data.subarray(at)) ? out : null
    const type = view.getUint16(at, true), length = view.getUint16(at + 2, true)
    if (at + 4 + length > data.length || out.has(type)) return null
    const want = LENGTH_OF[type]
    if (typeof want === 'number' && length !== want) return null
    out.set(type, data.subarray(at + 4, at + 4 + length))
    at += 4 + length
  }
  return out
}

/**
 * The symbol in a mint's own metadata, null when there is none, or undefined when the metadata does not read.
 * @param {Map<number, Uint8Array>} ext
 * @param {Uint8Array} self  the mint's own address
 * @returns {string | null | undefined}
 */
function symbolOf (ext, self) {
  const pointer = ext.get(EXT.METADATA_POINTER), meta = ext.get(EXT.METADATA)
  const isSelf = (/** @type {Uint8Array} */ b) => b.every((x, i) => x === self[i])
  if (!pointer || !meta || !isSelf(pointer.subarray(32))) return null
  if (meta.length < 64) return undefined
  if (!isSelf(meta.subarray(32, 64))) return null
  const view = new DataView(meta.buffer, meta.byteOffset, meta.byteLength)
  let at = 64
  /** @returns {Uint8Array | null} */
  const text = () => {
    if (at + 4 > meta.length) return null
    const n = view.getUint32(at, true)
    if (at + 4 + n > meta.length) return null
    const b = meta.subarray(at + 4, at + 4 + n)
    at += 4 + n
    return b
  }
  if (!text()) return undefined // its name
  const symbol = text()
  if (!symbol || symbol.length > SYMBOL_MAX) return undefined
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(symbol) || null } catch (_) { return undefined }
}

/**
 * A mint from the bytes of its account, which the caller found to belong to the Token-2022 program.
 * @param {Uint8Array} data
 * @param {Uint8Array} self   the account's own address, 32 bytes
 * @param {(b: Uint8Array) => string} [spell]  how a key is written; a reader of many hands in one that remembers
 * @returns {Mint | 'not_a_mint' | null}  null: not read (the header)
 */
export function parseMint (data, self, spell = encodeKey) {
  // A holder's account with no extension, and a multisig: the program gives no mint either length.
  if (data.length === ACCOUNT_LEN || data.length === MULTISIG_LEN) return 'not_a_mint'
  if (data.length !== BASE_LEN) {
    if (data.length <= TYPE_AT) return null
    if (data[TYPE_AT] !== MINT_TYPE) return data[TYPE_AT] === HOLDER_TYPE ? 'not_a_mint' : null
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const hasAuthority = view.getUint32(0, true), hasFreeze = view.getUint32(46, true)
  if (data[45] === 0) return 'not_a_mint' // never initialized
  if (data[45] !== 1 || hasAuthority > 1 || hasFreeze > 1 || !allZero(data.subarray(BASE_LEN, TYPE_AT))) return null
  const ext = data.length === BASE_LEN ? new Map() : extensionsOf(data)
  if (!ext) return null
  const symbol = symbolOf(ext, self)
  if (symbol === undefined) return null

  const state = ext.get(EXT.DEFAULT_STATE)?.[0] ?? 1
  if (state !== 1 && state !== 2) return null
  const paused = ext.get(EXT.PAUSABLE)?.[32] ?? 0
  if (paused > 1) return null
  const hook = ext.get(EXT.TRANSFER_HOOK), delegate = ext.get(EXT.PERMANENT_DELEGATE), scale = ext.get(EXT.SCALED_UI)
  let multiplier = 1, next = 1, nextAt = 0
  if (scale) {
    const v = new DataView(scale.buffer, scale.byteOffset, scale.byteLength)
    multiplier = v.getFloat64(32, true); nextAt = Number(v.getBigInt64(40, true)); next = v.getFloat64(48, true)
    if (![multiplier, next].every((x) => Number.isFinite(x) && x > 0)) return null
  }
  return {
    mint: true, symbol, mintAuthority: hasAuthority ? spell(data.subarray(4, 36)) : null,
    facts: {
      paused: paused === 1, default_account_state: state === 2 ? 'frozen' : 'initialized',
      transfer_hook: hook ? keyOrNone(hook.subarray(32), spell) : null, permanent_delegate: delegate ? keyOrNone(delegate, spell) : null,
      multiplier, next_multiplier: next, next_at: nextAt,
    },
  }
}

/** Unix seconds as a time, or null when no date holds it. @param {number} s */
const isoOf = (s) => { const ms = s * 1000; return Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? new Date(ms).toISOString() : null }

/**
 * A listed mint's own state as an answer gives it. Every field is null when it was not read, or not lately: null is never
 * "no". Yes and no are always said apart from who and when (`transfer_hook` false: none is set).
 * @param {{ at: number, slot?: number | null, facts?: MintFacts | null } | null | undefined} reading
 * @param {number} now
 */
export function mintFactsOf (reading, now) {
  const f = reading && reading.facts && now - reading.at <= MINT_FACTS_FRESH_MS ? reading.facts : null
  // The program itself switches to the next multiplier at its time; the old one stays in the account until it is set again.
  const ahead = f ? f.next_at * 1000 > now : false, pending = Boolean(f && ahead && f.next_multiplier !== f.multiplier)
  return {
    read_at: f && reading ? new Date(reading.at).toISOString() : null,
    slot: f ? reading?.slot ?? null : null,
    paused: f ? f.paused : null,
    default_account_state: f ? f.default_account_state : null,
    transfer_hook: f ? f.transfer_hook !== null : null,
    transfer_hook_program: f ? f.transfer_hook : null,
    permanent_delegate: f ? f.permanent_delegate !== null : null,
    permanent_delegate_address: f ? f.permanent_delegate : null,
    multiplier: f ? (ahead ? f.multiplier : f.next_multiplier) : null,
    multiplier_pending: f ? pending : null,
    next_multiplier: f && pending ? f.next_multiplier : null,
    next_multiplier_at: f && pending ? isoOf(f.next_at) : null,
  }
}
