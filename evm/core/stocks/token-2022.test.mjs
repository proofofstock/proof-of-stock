// @ts-check
// evm/core/stocks/token-2022.test.mjs: a mint read from its bytes, whole or not at all. Made-up mints only
// (scripts/lib/test-mint.mjs).
//
// Run: node evm/core/stocks/token-2022.test.mjs
import { parseMint, mintFactsOf, MINT_FACTS_FRESH_MS } from './token-2022.mjs'
import { decodeKey } from './base58.mjs'
import { mintBytes, keyOf, ext } from '../../../scripts/lib/test-mint.mjs'
import { stopAtExpect } from '../../../scripts/lib/stop-at-expect.mjs'

let passed = 0, failed = 0
const check = (/** @type {string} */ label, /** @type {unknown} */ cond, /** @type {unknown} */ detail = '') => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + String(detail).slice(0, 300) : '')
  console.log(line); stopAtExpect(line)
}
const SELF = keyOf(3)
const self = /** @type {Uint8Array} */ (decodeKey(SELF))
const parse = (/** @type {Uint8Array} */ b) => parseMint(b, self)
const read = (/** @type {Parameters<typeof mintBytes>[1]} */ o) => { const m = parse(mintBytes(SELF, o)); return m && m !== 'not_a_mint' ? m : null }
/** A copy with some bytes changed. @param {Buffer} b @param {(b: Buffer) => void} f */
const but = (b, f) => { const c = Buffer.from(b); f(c); return c }

console.log('a mint')
{
  const m = read({ symbol: 'EX1x' })
  check('its symbol and mint authority', m?.symbol === 'EX1x' && m.mintAuthority === keyOf(7), JSON.stringify(m))
  check('its state: not paused, accounts open, no hook, a delegate', m?.facts.paused === false && m.facts.default_account_state === 'initialized' && m.facts.transfer_hook === null && m.facts.permanent_delegate === keyOf(9))
  const o = read({ paused: true, state: 2, hook: keyOf(5), delegate: null })
  check('paused, accounts frozen, a hook, no delegate', o?.facts.paused === true && o.facts.default_account_state === 'frozen' && o.facts.transfer_hook === keyOf(5) && o.facts.permanent_delegate === null)
  check('a mint nobody may mint more of has no authority', read({ mintAuthority: null })?.mintAuthority === null && read({ mintAuthority: null }) !== null)
  const bare = parse(mintBytes(SELF).subarray(0, 82))
  check('a mint with no extension is read: no symbol, nothing that holds a transfer', bare !== null && bare !== 'not_a_mint' && bare.symbol === null && bare.facts.paused === false && bare.facts.multiplier === 1)
  check('an extension this reader does not know is stepped over', read({ more: [ext(28, Buffer.alloc(40, 1))] })?.symbol === 'EXx')
  check('zeros after the last extension are nothing', parse(Buffer.concat([mintBytes(SELF), Buffer.alloc(9)])) !== null)
}

console.log('the symbol is the mint\'s own, or not read')
{
  check('metadata said to be elsewhere: no symbol, whatever is written here', read({ pointer: keyOf(4) })?.symbol === null)
  check('no metadata: no symbol', read({ symbol: null })?.symbol === null && read({ symbol: '' })?.symbol === null)
  const other = mintBytes(SELF, { symbol: 'EX1x' }), at = other.lastIndexOf(Buffer.from(self))
  check('metadata about another mint: no symbol', /** @type {any} */ (parse(but(other, (b) => { b[at] ^= 1 }))).symbol === null)
}

console.log('not a mint, said only of what is plainly something else')
{
  const b = mintBytes(SELF)
  check('a holder\'s account, plain or extended, a multisig, a mint never initialized', [Buffer.alloc(165, 1), but(b, (x) => { x[165] = 2 }), Buffer.alloc(355, 1), but(b, (x) => { x[45] = 0 })].every((x) => parse(x) === 'not_a_mint'))
  check('bytes cut short or of no known kind are not read, never "no mint"', [b.subarray(0, 40), b.subarray(0, 120), b.subarray(0, 160), but(b, (x) => { x[165] = 7 })].every((x) => parse(x) === null))
}

console.log('all or nothing')
{
  const b = mintBytes(SELF)
  /** Where the extension of a type starts. @param {number} type */
  const where = (type) => { let at = 166; while (b.readUInt16LE(at) !== type) at += 4 + b.readUInt16LE(at + 2); return at }
  const none = (/** @type {Buffer} */ x) => parse(x) === null
  check('cut inside its last extension', none(b.subarray(0, b.length - 3)))
  check('an extension longer than the account', none(but(b, (x) => { x.writeUInt16LE(60000, where(19) + 2) })))
  check('an extension of ours with another length', none(Buffer.concat([mintBytes(SELF, { paused: null }), ext(26, Buffer.alloc(34))])))
  check('an extension twice', none(Buffer.concat([b, ext(26, Buffer.alloc(33))])))
  check('something after the end', none(Buffer.concat([b, Buffer.alloc(4), Buffer.from([1])])))
  check('something between the mint and its extensions', none(but(b, (x) => { x[100] = 1 })))
  check('a paused or a default state that is neither', none(but(b, (x) => { x[where(26) + 4 + 32] = 2 })) && none(but(b, (x) => { x[where(6) + 4] = 3 })) && none(but(b, (x) => { x[where(6) + 4] = 0 })))
  check('an authority or a freeze flag that is neither set nor unset', [0, 46].every((at) => [2, 256, 0x01000001].every((v) => none(but(b, (x) => { x.writeUInt32LE(v, at) })))))
  check('a symbol longer than a symbol may be', read({ symbol: 'X'.repeat(200) })?.symbol === 'X'.repeat(200) && read({ symbol: 'X'.repeat(201) }) === null)
  check('a multiplier that is no positive number', [0, -1, NaN, Infinity].every((v) => read({ scale: { now: v, next: 1, at: 0n } }) === null && read({ scale: { now: 1, next: v, at: 0n } }) === null))
  check('metadata that runs past its end, or a symbol that is no text', none(but(b, (x) => { x.writeUInt32LE(5000, where(19) + 4 + 64) })) && none(but(b, (x) => { x[b.indexOf('EXx')] = 0xff })))
}

console.log('the facts of an answer')
{
  const NOW = Date.parse('2026-12-01T12:00:00Z'), S = NOW / 1000
  const facts = (/** @type {Parameters<typeof mintBytes>[1]} */ o, at = NOW) => mintFactsOf({ at, slot: 9, facts: read(o)?.facts }, NOW)
  const f = facts({ hook: keyOf(5) })
  check('each as read, with when and as of which slot', f.read_at === '2026-12-01T12:00:00.000Z' && f.slot === 9 && f.paused === false && f.transfer_hook === true && f.transfer_hook_program === keyOf(5) && f.permanent_delegate === true && f.permanent_delegate_address === keyOf(9))
  check('no hook and no delegate are said, not left out', facts({ delegate: null }).transfer_hook === false && facts({ delegate: null }).permanent_delegate === false)
  const p = facts({ scale: { now: 1.5, next: 3, at: BigInt(S + 60) } })
  check('a multiplier set for later is pending: the one in force, the next and its time', p.multiplier === 1.5 && p.multiplier_pending === true && p.next_multiplier === 3 && p.next_multiplier_at === new Date(NOW + 60e3).toISOString(), JSON.stringify(p))
  const d = facts({ scale: { now: 1.5, next: 3, at: BigInt(S) } })
  check('from its time on the next one is in force, and nothing is pending', d.multiplier === 3 && d.multiplier_pending === false && d.next_multiplier === null && d.next_multiplier_at === null, JSON.stringify(d))
  check('a time ahead with the same multiplier is no change', facts({ scale: { now: 2, next: 2, at: BigInt(S + 60) } }).multiplier_pending === false)
  const far = facts({ scale: { now: 1, next: 2, at: 2n ** 62n } })
  check('a time no date holds: pending, with no date', far.multiplier_pending === true && far.next_multiplier_at === null)
  const unread = [mintFactsOf(null, NOW), mintFactsOf(undefined, NOW), mintFactsOf({ at: NOW, facts: null }, NOW), facts({}, NOW - MINT_FACTS_FRESH_MS - 1)]
  check('not read, or not lately: every field null, never "no"', unread.every((x) => Object.keys(x).length === Object.keys(f).length && Object.values(x).every((v) => v === null)), JSON.stringify(unread))
  check('...and still given at the last moment it is fresh', facts({}, NOW - MINT_FACTS_FRESH_MS).paused === false)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
