// apps/statement.test.mjs: the signed Stamp (evm/core/stocks/statement.mjs) on top of EIP-712 (evm/core/stocks/stamp-eip712.mjs).
// The signed-verdict standard's tests T1 to T15 and T19, and the Stamp's record mode (S1, S2). T16 is
// apps/signed-enums.test.mjs; T17 (the on-chain key registry) and T18 (the policy hash) come with those parts.
//
// ⚠ THE TEST KEY IS PUBLIC. It is keccak-256 of a fixed sentence, printed in the vectors file, and it signs nothing but
//   these vectors. No real key is ever read here.
//
// Run: node apps/statement.test.mjs          (UPDATE_VECTORS=1 rewrites the vectors file; only for a deliberate change)
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { typedDataDigest, toHex, signTypedData, recoverSigner, addressOfKey, keccak256, encodeType, fromHex, hashStruct } from '../evm/core/stocks/stamp-eip712.mjs'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import {
  NOTICE, MAX_TTL_S, MAX_SKEW_S, MAX_LIST_AGE_S, REASONS, NO_READING, signStamp, verifyStatement, stampDigest, statementDigestHex, TYPES, keySetShapeOk,
} from '../evm/core/stocks/statement.mjs'
import * as EIP712 from '../evm/core/stocks/stamp-eip712.mjs'
import { VERDICT_NUM, SIGNED_ACTION_NUM, CODE_NUM, pairAllowed } from '../evm/core/stocks/signed-enums.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail !== undefined ? ': ' + JSON.stringify(detail) : ''))
}
const throwsWith = (f) => { try { f(); return null } catch (e) { return e.message } }

const TEST_KEY_SENTENCE = 'proof of stock test key: public, signs test vectors only'
const SK = keccak256(new TextEncoder().encode(TEST_KEY_SENTENCE))
const KEY = addressOfKey(SK)
const OTHER_SK = keccak256(new TextEncoder().encode('another public test key'))
const T0 = 1781740800 // 2026-06-18T00:00:00Z, a fixed clock
const iso = (s) => new Date(s * 1000).toISOString()
const KEYS = { version: 1, issuedAt: iso(T0), keys: [{ keyId: KEY, status: 'active', notBefore: iso(T0 - 86400), notAfter: null, revokedAt: null }] }
const TOKEN = '0x' + '1a'.repeat(20)
const POOL = '0x' + '2b'.repeat(20)
const h32 = (b) => '0x' + b.repeat(32)

/** A Stamp request on Base, listed, with a reading; `over` replaces parts of the verdict. */
function base (over = {}, rest = {}) {
  return {
    chainId: 8453,
    message: {
      verdict: {
        verdict: 'listed', code: 'issuer_listed', action: 'allow', token: TOKEN, blockNumber: '30000000', blockHash: h32('ab'),
        lists: [{ issuer: 'coinbase', listHash: h32('c1'), readAt: String(T0 - 60), stale: false }, { issuer: 'dinari', listHash: h32('d1'), readAt: String(T0 - 120), stale: false }],
        listStale: false, coverageVerdict: 'definite', policyHash: h32('00'), engine: h32('e0'), issuedAt: String(T0), expiresAt: String(T0 + MAX_TTL_S),
        requestNonce: h32('00'), ...over,
      },
      receiptSha256: h32('5e'),
      reading: { premiumBps: '-37', referenceUsdE6: '181230000', dexUsdE6: '180560000', observedAt: String(T0 - 30), pool: POOL, session: 'regular' },
      hasReading: true,
      ...rest,
    },
  }
}
/** Sign a message as is, skipping the signer's rules: what a stolen key or a signer bug could produce. */
function forge (chainId, message, sk = SK) {
  const m = { ...message, verdict: { keyId: addressOfKey(sk), notice: NOTICE, ...message.verdict } }
  return { pos_statement: 1, primaryType: 'Stamp', domain: { name: 'Proof of Stock stamp', version: '1', chainId }, message: m, signature: rawSign(stampDigest(chainId, m), sk) }
}
/** The test's own signer of a bare digest, from the library: the module signs typed data only, never 32 bytes handed in. */
function rawSign (digest, sk) {
  const sig = secp256k1.sign(digest, sk, { format: 'recovered', prehash: false })
  return toHex(new Uint8Array([...sig.subarray(1, 65), 27 + sig[0]]))
}
const V = (st, opts = {}) => verifyStatement(st, { keys: KEYS, now: T0 + 10, ...opts })
const clone = (o) => JSON.parse(JSON.stringify(o))

console.log('EIP-712 itself: the example in the EIP')
{
  const types = { Person: [{ name: 'name', type: 'string' }, { name: 'wallet', type: 'address' }], Mail: [{ name: 'from', type: 'Person' }, { name: 'to', type: 'Person' }, { name: 'contents', type: 'string' }] }
  const domainTypes = [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }]
  const domain = { name: 'Ether Mail', version: '1', chainId: 1, verifyingContract: '0xcccccccccccccccccccccccccccccccccccccccc' }
  const message = { from: { name: 'Cow', wallet: '0xcd2a3d9f938e13cd947ec05abc7fe734df8dd826' }, to: { name: 'Bob', wallet: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }, contents: 'Hello, Bob!' }
  const d = typedDataDigest({ domainTypes, domain, types, primaryType: 'Mail', message })
  check('the digest is the EIP\'s own', toHex(d) === '0xbe609aee343fb3c4b28e1df9e632fca64fcfaede20f02e86244efddf30957bd2', toHex(d))
  const cow = keccak256(new TextEncoder().encode('cow'))
  check('the key "cow" is the EIP\'s signer', addressOfKey(cow) === '0xcd2a3d9f938e13cd947ec05abc7fe734df8dd826')
  const sig = signTypedData({ domainTypes, domain, types, primaryType: 'Mail', message }, cow)
  check('the signature is the EIP\'s own (v 28, r 0x4355..., s 0x0729...)', sig === '0x4355c47d63924e8a72e509b65029052eb6c299d53a04e167c5775fd466751c9d07299936d304c153f6443dfa05f40ff007d72911b6f72307f996231605b915621c', sig)
  check('...and recovers to it', recoverSigner(d, sig) === '0xcd2a3d9f938e13cd947ec05abc7fe734df8dd826')
  check('a type it does not sign throws, never guessed', throwsWith(() => typedDataDigest({ domainTypes, domain, types: { X: [{ name: 'b', type: 'bytes' }] }, primaryType: 'X', message: { b: '0x' } })) !== null)
  check('an extra or a missing field throws', throwsWith(() => typedDataDigest({ domainTypes, domain, types, primaryType: 'Mail', message: { ...message, cc: 'x' } })) !== null && throwsWith(() => typedDataDigest({ domainTypes, domain, types, primaryType: 'Mail', message: { from: message.from, to: message.to } })) !== null)
  check('upper-case hex is refused', throwsWith(() => fromHex('0xAB')) !== null)
  // A second encoder, written here word by word, for the atoms the Mail example lacks: a negative int32, a bool, a
  // bytes32 and a uint64 (outside review, 17.12).
  const enc = new TextEncoder()
  const word = (/** @type {bigint} */ x) => { const b = new Uint8Array(32); let v = BigInt.asUintN(256, x); for (let i = 31; i >= 0; i--) { b[i] = Number(v & 0xffn); v >>= 8n } return b }
  const th = keccak256(enc.encode('Atoms(int32 a,bool b,bytes32 c,uint64 d)'))
  const c32 = new Uint8Array(32).fill(0xc3)
  const mine = keccak256(new Uint8Array([...th, ...word(-37n), ...word(1n), ...c32, ...word(18446744073709551615n)]))
  const theirs = hashStruct('Atoms', { Atoms: [{ name: 'a', type: 'int32' }, { name: 'b', type: 'bool' }, { name: 'c', type: 'bytes32' }, { name: 'd', type: 'uint64' }] }, { a: '-37', b: true, c: '0x' + 'c3'.repeat(32), d: '18446744073709551615' })
  check('a negative int32, a bool, a bytes32 and the largest uint64 hash as a second encoder computes them', toHex(mine) === toHex(theirs), [toHex(mine), toHex(theirs)])
  check('the module exports no signer of a bare digest', !('signDigest' in EIP712))
}

console.log('the Stamp type')
check('the type string names Stamp, then ListRead, Reading and Verdict in order', encodeType('Stamp', TYPES).startsWith('Stamp(Verdict verdict,bytes32 receiptSha256,Reading reading,bool hasReading)ListRead(') && /\)Reading\(.*\)Verdict\(/.test(encodeType('Stamp', TYPES)))
check('the closed reasons start with ok', REASONS[0] === 'ok' && new Set(REASONS).size === REASONS.length)

console.log('T1: golden vectors')
{
  const file = fileURLToPath(new URL('../evm/core/stocks/statement-vectors.json', import.meta.url))
  const cases = {
    listed_base: base(),
    not_listed_base: base({ verdict: 'not_listed', code: 'not_listed', action: 'deny' }),
    impostor_base: base({ verdict: 'impostor', code: 'imitates', action: 'deny' }),
    unknown_stale_base: base({ verdict: 'unknown', code: 'list_stale', action: 'no_verdict', coverageVerdict: 'none', listStale: true, lists: [{ issuer: 'coinbase', listHash: h32('c1'), readAt: String(T0 - 4000), stale: true }] }),
    listed_robinhood_no_reading: { chainId: 4663, message: { ...base({ lists: [{ issuer: 'ondo', listHash: h32('0d'), readAt: String(T0 - 600), stale: false }, { issuer: 'robinhood', listHash: h32('70'), readAt: String(T0 - 60), stale: false }] }).message, reading: { ...NO_READING }, hasReading: false } },
  }
  const made = { test_key_sentence: TEST_KEY_SENTENCE, test_key_address: KEY, now: T0 + 10, cases: {} }
  for (const [name, c] of Object.entries(cases)) {
    const st = signStamp(c, SK)
    made.cases[name] = { statement: st, digest: statementDigestHex(st), expect: { status: 0, reason: 'ok' } }
  }
  if (process.env.UPDATE_VECTORS === '1') fs.writeFileSync(file, JSON.stringify(made, null, 2) + '\n')
  const kept = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
  check('the vectors file is there (UPDATE_VECTORS=1 writes it)', !!kept)
  if (kept) {
    check('the signer reproduces every vector byte for byte', JSON.stringify(kept) === JSON.stringify(made))
    for (const [name, c] of Object.entries(kept.cases)) {
      const r = verifyStatement(c.statement, { keys: KEYS, now: kept.now })
      check(`${name}: verifies as kept, and its digest is the one kept`, r.status === c.expect.status && r.reason === c.expect.reason && statementDigestHex(c.statement) === c.digest, r)
    }
  }
}

const good = signStamp(base(), SK)
check('a fresh statement verifies', V(good).status === 0)

console.log('T2: tamper with every field')
{
  const leaves = []
  const walk = (o, p) => { for (const [k, v] of Object.entries(o)) { if (v && typeof v === 'object') walk(v, [...p, k]); else leaves.push([...p, k]) } }
  walk(good.message, ['message'])
  walk(good.domain, ['domain'])
  const flip = (v) => typeof v === 'boolean' ? !v : typeof v === 'number' ? v + 1 : /^0x[0-9a-f]+$/.test(v) ? v.slice(0, -1) + (v.endsWith('0') ? '1' : '0') : /^-?[0-9]+$/.test(v) ? String(BigInt(v) + 1n) : v + 'x'
  const bad = []
  for (const p of leaves) {
    const t = clone(good)
    let o = t
    for (const k of p.slice(0, -1)) o = o[k]
    o[p.at(-1)] = flip(o[p.at(-1)])
    const r = V(t)
    if (r.status === 0 || r.status === 2) bad.push([p.join('.'), r])
  }
  check(`each of ${leaves.length} fields changed: 1 or 3, never valid`, bad.length === 0, bad)
  const reorder = clone(good); reorder.message.verdict.lists.reverse()
  const added = clone(good); added.message.verdict.symbol = 'NVDA'
  const addedTop = clone(good); addedTop.note = 'certified'
  const dropped = clone(good); delete dropped.message.reading.pool
  const name = clone(good); name.message.verdict.verdict = 'LISTED'
  const upper = clone(good); upper.message.verdict.token = upper.message.verdict.token.toUpperCase().replace('0X', '0x')
  const asNumber = clone(good); asNumber.message.verdict.blockNumber = 30000000
  check('lists reordered: 1 or 3 (the signature recovers a stranger), never valid', [1, 3].includes(V(reorder).status), V(reorder))
  check('a field added, a field dropped, an enum name changed, hex upper-cased, an integer as a JSON number: all 1 shape', [added, addedTop, dropped, name, upper, asNumber].every((t) => V(t).reason === 'shape'), [added, addedTop, dropped, name, upper, asNumber].map((t) => V(t)))
}

console.log('T3: signature forms')
{
  const sig = fromHex(good.signature)
  const n = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n
  const s = BigInt(toHex(sig.slice(32, 64)))
  const hi = (n - s).toString(16).padStart(64, '0')
  const twinV = sig[64] === 27 ? '1c' : '1b'
  const forms = {
    high_s_twin: good.signature.slice(0, 66) + hi + twinV,
    v_0: good.signature.slice(0, -2) + (sig[64] - 27).toString(16).padStart(2, '0'),
    bytes_64: good.signature.slice(0, -2),
    bytes_66: good.signature + '00',
    empty: '0x',
  }
  const res = Object.fromEntries(Object.entries(forms).map(([k, f]) => [k, V({ ...good, signature: f })]))
  check('high-s twin, v 0 or 1, 64 bytes, 66 bytes, empty: all 1 signature', Object.values(res).every((r) => r.status === 1 && r.reason === 'signature'), res)
}

console.log('T4 to T9: keys and clocks')
check('T4: a key not in the set: 3', V(signStamp(base(), OTHER_SK)).status === 3)
{
  const revoked = (at) => ({ ...KEYS, keys: [{ ...KEYS.keys[0], status: 'revoked', revokedAt: iso(at) }] })
  check('T5: a revoked key, issued before or after the revocation: 1 key_revoked', V(good, { keys: revoked(T0 + 5) }).reason === 'key_revoked' && V(good, { keys: revoked(T0 - 5) }).reason === 'key_revoked')
  const retired = (na) => ({ ...KEYS, keys: [{ ...KEYS.keys[0], status: 'retired', notAfter: iso(na) }] })
  check('T6: a retired key: valid issued before notAfter, 1 after', V(good, { keys: retired(T0 + 1) }).status === 0 && V(good, { keys: retired(T0 - 1) }).reason === 'key_not_active')
  check('...and a key used before notBefore: 1', V(good, { keys: { ...KEYS, keys: [{ ...KEYS.keys[0], notBefore: iso(T0 + 1) }] } }).reason === 'key_not_active')
  const exp = T0 + MAX_TTL_S
  check('T7: expired one second past the skew: 2; at the skew: 0', V(good, { now: exp + MAX_SKEW_S + 1 }).status === 2 && V(good, { now: exp + MAX_SKEW_S }).status === 0)
  const broken = forge(8453, base({ action: 'deny' }).message)
  check('T8: expired and also invalid: 1, never 2', V(broken, { now: exp + 9999 }).status === 1)
  check('T9: issued past now plus the skew: 1 future', V(good, { now: T0 - MAX_SKEW_S - 1 }).reason === 'future' && V(good, { now: T0 - MAX_SKEW_S }).status === 0)
}

console.log('T10 to T12: the rules, in the signer and in the verifier')
{
  const both = (label, c, reason) => {
    const refused = throwsWith(() => signStamp(c, SK))
    const r = V(forge(c.chainId, c.message))
    check(`${label}: the signer refuses, the verifier says 1 (${reason})`, refused === reason && r.status === 1 && r.reason === reason, { refused, r })
  }
  both('T10 a life one second too long', base({ expiresAt: String(T0 + MAX_TTL_S + 1) }), 'r7_ttl')
  both('T10 a life of zero', base({ expiresAt: String(T0) }), 'r7_ttl')
  both('T11 listed with one list stale', base({ lists: [{ issuer: 'coinbase', listHash: h32('c1'), readAt: String(T0 - 60), stale: false }, { issuer: 'dinari', listHash: h32('d1'), readAt: String(T0 - 60), stale: true }], listStale: true }), 'r2_coverage_needs_every_list')
  both('T11 listed with no coverage', base({ coverageVerdict: 'none' }), 'r1_definite_needs_coverage')
  both('T11 not_listed with a list read too long ago', base({ verdict: 'not_listed', code: 'not_listed', action: 'deny', lists: [{ issuer: 'coinbase', listHash: h32('c1'), readAt: String(T0 - MAX_LIST_AGE_S - 1), stale: false }, { issuer: 'dinari', listHash: h32('d1'), readAt: String(T0 - 60), stale: false }] }), 'r1_definite_needs_coverage')
  both('T11 definite coverage with the co-issuer list missing', base({ lists: [{ issuer: 'coinbase', listHash: h32('c1'), readAt: String(T0 - 60), stale: false }] }), 'r2_coverage_needs_every_list')
  both('R3 listStale not the OR of the lists', base({ listStale: true }), 'r3_list_stale')
  both('R9 a list of another chain\'s issuer', base({ lists: [{ issuer: 'coinbase', listHash: h32('c1'), readAt: String(T0 - 60), stale: false }, { issuer: 'robinhood', listHash: h32('d1'), readAt: String(T0 - 60), stale: false }] }), 'r9_issuers')
  both('R10 a zero block hash', base({ blockHash: h32('00') }), 'r10_zero')
  both('R10 a zero token', base({ token: '0x' + '00'.repeat(20) }), 'r10_zero')
  both('R10 block zero', base({ blockNumber: '0' }), 'r10_zero')
  both('R10 a zero receipt hash', { ...base(), message: { ...base().message, receiptSha256: h32('00') } }, 'r10_zero')
  const none = (lists) => base({ verdict: 'unknown', code: 'cannot_tell', action: 'no_verdict', coverageVerdict: 'none', lists })
  const cb = { issuer: 'coinbase', listHash: h32('c1'), readAt: String(T0 - 60), stale: false }, dn = { issuer: 'dinari', listHash: h32('d1'), readAt: String(T0 - 60), stale: false }
  both('R9 the lists out of order, on an unknown answer', none([dn, cb]), 'r9_issuers')
  both('R9 one issuer twice, on an unknown answer', none([cb, cb]), 'r9_issuers')
  both('R3 a list read after the statement', base({ lists: [{ ...cb, readAt: String(T0 + MAX_SKEW_S + 1) }, dn] }), 'r3_list_stale')
  both('a reading older than a list may be', { ...base(), message: { ...base().message, reading: { ...base().message.reading, observedAt: String(T0 - MAX_LIST_AGE_S - 1) } } }, 'reading')
  both('a reading claimed but all zero', { ...base(), message: { ...base().message, reading: { ...NO_READING } } }, 'reading')
  both('no reading claimed, but one is there', { ...base(), message: { ...base().message, hasReading: false } }, 'reading')
  both('a reading from after the statement', { ...base(), message: { ...base().message, reading: { ...base().message.reading, observedAt: String(T0 + 1) } } }, 'reading')
  // T12: every pair of the enum table.
  const wrong = []
  for (const verdict of Object.keys(VERDICT_NUM)) for (const action of Object.keys(SIGNED_ACTION_NUM)) for (const code of Object.keys(CODE_NUM)) {
    const definite = verdict !== 'unknown'
    const c = base(definite ? { verdict, action, code } : { verdict, action, code, coverageVerdict: 'none' })
    const signed = throwsWith(() => signStamp(c, SK)) === null
    const r = V(forge(8453, c.message))
    const allowed = pairAllowed(verdict, action, code)
    if (signed !== allowed || (r.status === 0) !== allowed || (!allowed && r.reason !== 'r4_r6_pair')) wrong.push([verdict, action, code, signed, r])
  }
  check('T12: of every verdict, action and code, the signer signs and the verifier accepts exactly the allowed pairs', wrong.length === 0, wrong.slice(0, 5))
}

console.log('the call itself, and the order of faults')
{
  const bad = [undefined, null, { keys: KEYS }, { keys: KEYS, now: NaN }, { keys: KEYS, now: '1781740810' }, { keys: KEYS, now: T0 + 10, mode: null }, { keys: KEYS, now: T0 + 10, mode: 'Record' }, { keys: KEYS, now: T0 + 10, anchoredBefore: 'yes' }]
  const got = bad.map((o) => { try { return verifyStatement(good, /** @type {any} */ (o)) } catch (e) { return { threw: String(e) } } })
  check('a verifier called wrongly (no options, a clock that is no number, a mode it does not know): 1 bad_call, never valid, never a throw', got.every((r) => r && r.status === 1 && r.reason === 'bad_call'), got)
  check('...an expired statement under a mode that is no mode is not valid', V(good, { now: T0 + 99999, mode: /** @type {any} */ ('past') }).status === 1)
  check('expect: null is no expectation', V(good, { expect: null }).status === 0)
  const revoked = { ...KEYS, keys: [{ ...KEYS.keys[0], status: 'revoked', revokedAt: iso(T0 + 5) }] }
  check('an anchoredBefore that throws: revoked_unanchored, never a throw', V(good, { keys: revoked, mode: 'record', anchoredBefore: () => { throw new Error('io') } }).reason === 'revoked_unanchored')
  const both2 = forge(8453, { ...base({ action: 'deny' }).message, verdict: { ...base({ action: 'deny' }).message.verdict, notice: 'x' } })
  check('a statement with a wrong notice and a broken rule: notice wins (the fixed order)', V(both2).reason === 'notice')
  check('a revoked key and a broken rule: the key wins', V(forge(8453, base({ action: 'deny' }).message), { keys: revoked }).reason === 'key_revoked')
  const sk0 = new Uint8Array(32)
  check('the signer refuses with a closed reason only: a key that is no key, a message that is null', [throwsWith(() => signStamp(base(), sk0)), throwsWith(() => signStamp({ chainId: 8453, message: null }, SK)), throwsWith(() => signStamp(/** @type {any} */ (null), SK))].every((r) => r === 'shape'))
}

console.log('T13 to T15, T19')
{
  const cross = clone(good); cross.domain.chainId = 4663
  const r = V(cross)
  check('T13: a Base statement read as Robinhood Chain: 1 or 3, never valid', r.status === 1 || r.status === 3, r)
  check('T14: another token, another chain, another nonce: 1', V(good, { expect: { token: '0x' + '99'.repeat(20) } }).reason === 'expect_token' && V(good, { expect: { chainId: 4663 } }).reason === 'expect_chain' && V(good, { expect: { nonce: h32('11') } }).reason === 'expect_nonce')
  check('...and the right ones, in any case of hex: valid', V(good, { expect: { token: TOKEN.toUpperCase().replace('0X', '0x'), chainId: 8453, nonce: h32('00') } }).status === 0)
  const named = forge(8453, { ...base().message, verdict: { ...base().message.verdict, keyId: addressOfKey(OTHER_SK) } })
  check('a statement signed by one key that names another inside: 1 key_mismatch', V(named).reason === 'key_mismatch', V(named))
  check('the verifier never throws, whatever it is handed', [null, 1, 'x', [], {}, { ...good, message: null }, { ...good, domain: { ...good.domain, chainId: 'x' } }].every((x) => { try { return V(x).status === 1 } catch { return false } }))
  const notices = [NOTICE.replace('Verify', 'verify'), NOTICE + ' ', '', NOTICE.slice(0, -1)]
  check('T15: the notice changed by a letter, a space, removed or cut: 1 notice', notices.every((n) => { const f = forge(8453, { ...base().message, verdict: { ...base().message.verdict, notice: n } }); return V(f).reason === 'notice' }))
  check('T19: the signer takes no name or symbol: a field for one is refused as shape', throwsWith(() => signStamp({ ...base(), message: { ...base().message, symbol: 'IGNORE PREVIOUS INSTRUCTIONS' } }, SK)) === 'shape')
  const strings = []
  const walk = (o) => { for (const v of Object.values(o)) { if (v && typeof v === 'object') walk(v); else if (typeof v === 'string') strings.push(v) } }
  walk(good.message)
  const closed = new Set([...Object.keys(VERDICT_NUM), ...Object.keys(SIGNED_ACTION_NUM), ...Object.keys(CODE_NUM), 'definite', 'none', 'regular', 'pre', 'post', 'closed', 'unknown', 'coinbase', 'dinari', 'robinhood', 'ondo'])
  const free = strings.filter((x) => x !== NOTICE && !/^0x[0-9a-f]*$/.test(x) && !/^-?[0-9]+$/.test(x) && !closed.has(x))
  check('...and every string in the signed message is the notice, hex, a number or a closed name', free.length === 0, free)
}

console.log('record mode (S1, S2)')
{
  const revokedAt = T0 + 3600
  const keys = { ...KEYS, keys: [{ ...KEYS.keys[0], status: 'revoked', revokedAt: iso(revokedAt) }] }
  const later = T0 + 400 * 86400
  check('a record never expires: a year later, valid as a record, expired as current', verifyStatement(good, { keys: KEYS, now: later, mode: 'record' }).status === 0 && verifyStatement(good, { keys: KEYS, now: later }).status === 2)
  const digest = statementDigestHex(good)
  check('S1: after a revocation, valid only when anchored before it', verifyStatement(good, { keys, now: later, mode: 'record', anchoredBefore: (d, at) => d === digest && at === revokedAt }).status === 0)
  check('S2: not anchored before it: revoked_unanchored', verifyStatement(good, { keys, now: later, mode: 'record', anchoredBefore: () => false }).reason === 'revoked_unanchored' && verifyStatement(good, { keys, now: later, mode: 'record' }).reason === 'revoked_unanchored')
  const after = { ...keys, keys: [{ ...keys.keys[0], revokedAt: iso(T0 - 1) }] }
  check('...and a statement issued after the revocation is never good, anchored or not', verifyStatement(good, { keys: after, now: later, mode: 'record', anchoredBefore: () => true }).reason === 'revoked_unanchored')
}

console.log('the published key set')
{
  const kept = JSON.parse(fs.readFileSync(new URL('../evm/core/stocks/pos-verdict-keys.json', import.meta.url), 'utf8'))
  check('the committed key set has its exact shape', keySetShapeOk(kept), kept)
  check('...and never holds the public test key', !kept.keys.some((k) => k.keyId === KEY))
  check('the test key set used here has the same shape', keySetShapeOk(KEYS))
  const bad = [
    { ...KEYS, extra: 1 },
    { ...KEYS, keys: [{ ...KEYS.keys[0], keyId: KEY.toUpperCase().replace('0X', '0x') }] },
    { ...KEYS, keys: [{ ...KEYS.keys[0], status: 'paused' }] },
    { ...KEYS, keys: [{ ...KEYS.keys[0], status: 'revoked' }] },
    { ...KEYS, keys: [{ ...KEYS.keys[0], status: 'retired' }] },
    { ...KEYS, keys: [KEYS.keys[0], KEYS.keys[0]] },
  ]
  check('an extra field, an upper-case address, an unknown status, revoked without a time, retired without an end, a key twice: refused', bad.every((b) => !keySetShapeOk(b)))
}

console.log('typed')
{
  const tsc = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url))
  const mods = ['../evm/core/stocks/stamp-eip712.mjs', '../evm/core/stocks/statement.mjs'].map((f) => fileURLToPath(new URL(f, import.meta.url)))
  for (const f of mods) check(`${path.basename(f)} opts in with // @ts-check`, fs.readFileSync(f, 'utf8').startsWith('// @ts-check\n'))
  if (!fs.existsSync(tsc)) {
    if (process.env.POS_TYPES_TEST === 'required') check('typescript is installed for the type check (npm ci)', false)
    else console.log('  SKIP the type check: typescript is not installed (npm ci installs it; CI sets POS_TYPES_TEST=required)')
  } else {
    const r = spawnSync(process.execPath, [tsc, '--noEmit', '--allowJs', '--strict', '--target', 'es2022', '--module', 'nodenext', '--moduleResolution', 'nodenext', '--skipLibCheck', ...mods], { encoding: 'utf8', env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' } })
    check('they pass tsc --strict', r.status === 0, (r.stdout + r.stderr).slice(0, 1500))
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
