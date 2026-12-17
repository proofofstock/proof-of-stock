// evm/core/stocks/eip712.test.mjs: the EIP-712 encoder and signer, against things we did not write.
//
// The first block is the worked example in EIP-712 itself (the "Ether Mail" message signed by keccak256("cow")): its
// type string, type hash, domain separator, digest and signature are published in the EIP and reproduced here byte for
// byte. If our encoding were wrong by one byte, the digest would differ; if our signer were wrong, the signature would.
//
// Run: node evm/core/stocks/eip712.test.mjs
import { encodeType, typeHash, hashStruct, domainSeparator, typedDataDigest, signDigest, recoverDigest, highSTwin, keccak256, HALF_N, SECP256K1_N, SIGNATURE_FAULTS } from './eip712.mjs'
import { holdKey, loadSignerCredential, SIGNER_CREDENTIAL } from './verdict-key.mjs'
import util from 'node:util'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const hex = (b) => Buffer.from(b).toString('hex')
const reasonOf = (f) => { try { f(); return null } catch (e) { return e.reason || e.message } }

console.log('EIP-712 worked example (Ether Mail)')
const types = { Person: [{ name: 'name', type: 'string' }, { name: 'wallet', type: 'address' }], Mail: [{ name: 'from', type: 'Person' }, { name: 'to', type: 'Person' }, { name: 'contents', type: 'string' }] }
const domain = { name: 'Ether Mail', version: '1', chainId: 1, verifyingContract: '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC' }
const message = { from: { name: 'Cow', wallet: '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826' }, to: { name: 'Bob', wallet: '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB' }, contents: 'Hello, Bob!' }
check('encodeType names the dependencies after the primary', encodeType(types, 'Mail') === 'Mail(Person from,Person to,string contents)Person(string name,address wallet)')
check('typeHash', hex(typeHash(types, 'Mail')) === 'a0cedeb2dc280ba39b857546d74f5549c3a1d7bdc2dd96bf881f76108e23dac2')
check('hashStruct(message)', hex(hashStruct(types, 'Mail', message)) === 'c52c0ee5d84264471806290a3f2c4cecfc5490626bf912d01f240d7a274b371e')
check('domainSeparator', hex(domainSeparator(domain)) === 'f2cee375fa42b42143804025fc449deafd50cc031ca257e0b194a650a912090f')
const digest = typedDataDigest({ domain, types, primaryType: 'Mail', message })
check('digest', hex(digest) === 'be609aee343fb3c4b28e1df9e632fca64fcfaede20f02e86244efddf30957bd2')
const cow = keccak256(Buffer.from('cow'))
const sig = signDigest(digest, cow)
check('signature equals the EIP\'s (v 28, r, s)', sig === '0x4355c47d63924e8a72e509b65029052eb6c299d53a04e167c5775fd466751c9d07299936d304c153f6443dfa05f40ff007d72911b6f72307f996231605b915621c', sig)
check('recovers the cow address', recoverDigest(digest, sig) === '0xcd2a3d9f938e13cd947ec05abc7fe734df8dd826')

console.log('signature forms that are refused')
check('high-s twin: signature_high_s', reasonOf(() => recoverDigest(digest, highSTwin(sig))) === 'signature_high_s')
check('v 0', reasonOf(() => recoverDigest(digest, sig.slice(0, -2) + '00')) === 'signature_v')
check('v 1', reasonOf(() => recoverDigest(digest, sig.slice(0, -2) + '01')) === 'signature_v')
check('64 bytes', reasonOf(() => recoverDigest(digest, sig.slice(0, -2))) === 'signature_malformed')
check('66 bytes', reasonOf(() => recoverDigest(digest, sig + '00')) === 'signature_malformed')
check('empty', reasonOf(() => recoverDigest(digest, '0x')) === 'signature_malformed')
check('upper-case hex', reasonOf(() => recoverDigest(digest, sig.toUpperCase().replace('0X', '0x'))) === 'signature_malformed')
check('r = 0', reasonOf(() => recoverDigest(digest, '0x' + '0'.repeat(64) + sig.slice(66))) === 'signature_range')
check('s = 0', reasonOf(() => recoverDigest(digest, sig.slice(0, 66) + '0'.repeat(64) + sig.slice(-2))) === 'signature_range')
check('r = n: signature_range', reasonOf(() => recoverDigest(digest, '0x' + SECP256K1_N.toString(16) + sig.slice(66))) === 'signature_range')
check('r = n + 1 (past the order): signature_range', reasonOf(() => recoverDigest(digest, '0x' + (SECP256K1_N + 1n).toString(16) + sig.slice(66))) === 'signature_range')
// An r in range that is the x of no point on the curve: about half of all x are; the first such small one is found here.
const noPoint = Array.from({ length: 40 }, (_, i) => reasonOf(() => recoverDigest(digest, '0x' + (BigInt(i) + 1n).toString(16).padStart(64, '0') + sig.slice(66))))
check('an r with no point on the curve: signature_unrecoverable, and every small r gives a closed reason or a signer', noPoint.includes('signature_unrecoverable') && noPoint.every((r) => r === null || SIGNATURE_FAULTS.includes(r)), noPoint.join())
check('every refusal reason is from the closed list', ['signature_high_s', 'signature_v', 'signature_malformed', 'signature_range'].every((r) => SIGNATURE_FAULTS.includes(r)))

console.log('the signer is always low-s')
let allLow = true
for (let i = 0; i < 200; i++) {
  const d = keccak256(Buffer.from('digest ' + i))
  const s = signDigest(d, cow)
  if (BigInt('0x' + s.slice(66, 130)) > HALF_N || recoverDigest(d, s) !== '0xcd2a3d9f938e13cd947ec05abc7fe734df8dd826') allLow = false
}
check('200 signatures: every s ≤ n/2 and every one recovers', allLow)
check('the curve order and its half, as published for secp256k1', SECP256K1_N === 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n && HALF_N === 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n)

console.log('the encoder refuses what it cannot show')
check('a field the type does not name', /does not name/.test(reasonOf(() => hashStruct(types, 'Mail', { ...message, extra: 1 }))))
check('a field missing', /missing/.test(reasonOf(() => hashStruct(types, 'Mail', { from: message.from, to: message.to }))))
check('uint8 out of range', /out of range/.test(reasonOf(() => hashStruct({ T: [{ name: 'x', type: 'uint8' }] }, 'T', { x: 256 }))))
check('a negative uint', /out of range/.test(reasonOf(() => hashStruct({ T: [{ name: 'x', type: 'uint64' }] }, 'T', { x: '-1' }))))
check('bytes32 of 31 bytes', /32 bytes/.test(reasonOf(() => hashStruct({ T: [{ name: 'x', type: 'bytes32' }] }, 'T', { x: '0x' + '00'.repeat(31) }))))
check('a bool given as 1', /true or false/.test(reasonOf(() => hashStruct({ T: [{ name: 'x', type: 'bool' }] }, 'T', { x: 1 }))))
check('an unknown type', /unknown type/.test(reasonOf(() => encodeType({ T: [{ name: 'x', type: 'uint7' }] }, 'T'))))
// By hand, from EIP-712's rule and nothing of ours but keccak256: an array of structs is keccak256 of the concatenated
// hashStruct of its items, and each item is keccak256(typeHash ‖ its fields as 32-byte words).
const word = (n) => Buffer.from(n.toString(16).padStart(64, '0'), 'hex')
const tP = keccak256(Buffer.from('P(uint8 a)')), tT = keccak256(Buffer.from('T(P[] xs)P(uint8 a)'))
const item = (a) => keccak256(Buffer.concat([tP, word(a)]))
const byHand = keccak256(Buffer.concat([tT, keccak256(Buffer.concat([item(1), item(2)]))]))
const arrT = { P: [{ name: 'a', type: 'uint8' }], T: [{ name: 'xs', type: 'P[]' }] }
check('a struct array: every item hashed, in order, as EIP-712 says (computed by hand)', hex(hashStruct(arrT, 'T', { xs: [{ a: 1 }, { a: 2 }] })) === hex(byHand))
check('...the first item alone, or the items swapped, give another hash', hex(hashStruct(arrT, 'T', { xs: [{ a: 1 }] })) !== hex(byHand) && hex(hashStruct(arrT, 'T', { xs: [{ a: 2 }, { a: 1 }] })) !== hex(byHand))
check('...an empty array is keccak256 of nothing', hex(hashStruct(arrT, 'T', { xs: [] })) === hex(keccak256(Buffer.concat([tT, keccak256(Buffer.alloc(0))]))))

console.log('the held key: nothing but the address ever shows')
const SECRET = '0x' + hex(cow)
const files = { [`/cred/${SIGNER_CREDENTIAL}`]: SECRET + '\n' }
const readFile = (p) => { const f = files[p.replace(/\\/g, '/')]; if (f == null) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e } return f }
const k = loadSignerCredential({ env: { CREDENTIALS_DIRECTORY: '/cred' }, readFile })
check('the credential is read from $CREDENTIALS_DIRECTORY/pos-testnet-signer', SIGNER_CREDENTIAL === 'pos-testnet-signer' && k && k.address === '0xcd2a3d9f938e13cd947ec05abc7fe734df8dd826')
check('the key in the environment is never read: only the credential file', loadSignerCredential({ env: { STP_VERDICT_KEY: SECRET, EAS_TESTNET_KEY: SECRET }, readFile }) === null)
const shown = [JSON.stringify(k), String(k), util.inspect(k), util.inspect({ k }), `${k}`, JSON.stringify({ k })].join('\n')
check('JSON, string and inspect forms carry no byte of the key', !shown.includes(SECRET.slice(2)) && !shown.toLowerCase().includes(SECRET.slice(2, 18)), shown)
check('it signs as the key would', k.sign(digest) === sig)
check('without 0x, the same key', loadSignerCredential({ env: { CREDENTIALS_DIRECTORY: '/cred' }, readFile: () => SECRET.slice(2) }).address === k.address)
check('no credential directory, or no such file: null', loadSignerCredential({ env: {}, readFile }) === null && loadSignerCredential({ env: { CREDENTIALS_DIRECTORY: '/none' }, readFile }) === null)
const badMsg = reasonOf(() => loadSignerCredential({ env: { CREDENTIALS_DIRECTORY: '/cred' }, readFile: () => 'zz'.repeat(32) }))
check('a malformed key throws without quoting it', /not 64 hex/.test(badMsg) && !badMsg.includes('zz'))
const unreadMsg = reasonOf(() => loadSignerCredential({ env: { CREDENTIALS_DIRECTORY: '/cred' }, readFile: () => { const e = new Error('EACCES ' + SECRET); e.code = 'EACCES'; throw e } }))
check('an unreadable file throws without the error text', /could not be read/.test(unreadMsg) && !unreadMsg.includes(SECRET.slice(2, 18)))
check('the zero key is refused', /not a valid/.test(reasonOf(() => holdKey(Buffer.alloc(32)))))

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
