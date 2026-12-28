// @ts-check
// scripts/lib/test-mint.mjs: made-up mints of Solana's Token-2022 program for the tests, byte by byte as the program lays an
// account out. Every key here is made up too: thirty-two times one byte.
import { decodeKey, encodeKey } from '../../evm/core/stocks/base58.mjs'

/** A made-up address: 32 times `n`. @param {number} n */
export const keyOf = (n) => encodeKey(new Uint8Array(32).fill(n))
/** @param {string | null | undefined} k */
const raw = (k) => { const b = k == null ? new Uint8Array(32) : decodeKey(k); if (!b) throw new Error('a test key that is none'); return Buffer.from(b) }
/** @param {number} n */
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b }
/** @param {string} s */
const text = (s) => Buffer.concat([u32(Buffer.byteLength(s)), Buffer.from(s)])
/** One extension: its type, its length, its bytes. @param {number} type @param {Buffer} data */
export const ext = (type, data) => { const h = Buffer.alloc(4); h.writeUInt16LE(type, 0); h.writeUInt16LE(data.length, 2); return Buffer.concat([h, data]) }

/**
 * The bytes of a mint. Undefined leaves an extension at its usual value, null leaves it out.
 * @param {string} self  the mint's own address
 * @param {object} [o]
 * @param {string | null} [o.symbol]
 * @param {string | null} [o.mintAuthority]
 * @param {boolean | null} [o.paused]
 * @param {number | null} [o.state]        1 initialized, 2 frozen
 * @param {string | null} [o.hook]         the hook's program; null: the extension with none set
 * @param {string | null} [o.delegate]
 * @param {{ now: number, next: number, at: bigint } | null} [o.scale]
 * @param {string} [o.pointer]             where the metadata is said to be
 * @param {Buffer[]} [o.more]              extensions after the usual ones
 */
export function mintBytes (self, { symbol = 'EXx', mintAuthority = keyOf(7), paused = false, state = 1, hook = null, delegate = keyOf(9), scale = { now: 1, next: 1, at: 0n }, pointer = self, more = [] } = {}) {
  const base = Buffer.alloc(166)
  if (mintAuthority !== null) { base.writeUInt32LE(1, 0); raw(mintAuthority).copy(base, 4) }
  base.writeBigUInt64LE(1000n, 36)
  base[44] = 8; base[45] = 1; base[165] = 1
  const parts = [base, ext(18, Buffer.concat([raw(keyOf(9)), raw(pointer)]))]
  if (delegate !== null) parts.push(ext(12, raw(delegate)))
  if (state !== null) parts.push(ext(6, Buffer.from([state])))
  if (scale) { const b = Buffer.alloc(56); b.writeDoubleLE(scale.now, 32); b.writeBigInt64LE(scale.at, 40); b.writeDoubleLE(scale.next, 48); parts.push(ext(25, b)) }
  if (paused !== null) parts.push(ext(26, Buffer.concat([raw(keyOf(8)), Buffer.from([paused ? 1 : 0])])))
  parts.push(ext(14, Buffer.concat([raw(keyOf(9)), raw(hook)])))
  if (symbol !== null) parts.push(ext(19, Buffer.concat([raw(keyOf(9)), raw(self), text('Example xStock'), text(symbol), text('https://example.test/m.json'), u32(0)])))
  return Buffer.concat([...parts, ...more])
}
