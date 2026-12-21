// evm/core/stocks/eas-attestation.test.mjs: a receipt signed as an EAS offchain attestation, and every way it must fail.
//
// The first block is checked against bytes we did not write: a vector made by the EAS SDK itself
// (@ethereum-attestation-service/eas-sdk 2.10.0, Offchain version 2, with ethers' Wallet) over a test-only key, the
// 32 bytes 0x07 repeated, which is published here and signs nothing real. If our EIP-712 encoding, the domain, the
// data's ABI encoding or EAS's UID rule were off by one byte, the UID or the signature would differ.
//
// Run: node evm/core/stocks/eas-attestation.test.mjs
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import {
  attestReceipt, verifyAttestation, statementOf, encodeData, decodeData, attestDigest, offchainUid, domainOf, domainSeparator, schemaUid,
  shortId, readShortId, easscanUrl, attestersDocument, SCHEMA, SCHEMA_UID, NOTICE, NOTICE_HASH, MAX_TTL_S, MAX_SKEW_S, MAX_LIST_AGE_S,
  STATUS, REASONS, EAS_ATTESTERS, EAS_NETWORKS, HOW_TO_CHECK, ATTESTATION_FORMAT, MAX_EASSCAN_URL, MAX_EASSCAN_JSON, readEasscanPackage,
} from './eas-attestation.mjs'
import { makeReceipt, receiptHash } from './receipt.mjs'
import { holdKey } from './verdict-key.mjs'
import { addressOfKey, checksumAddress } from './evm-tx.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const clone = (o) => JSON.parse(JSON.stringify(o))

const TEST_KEY = Buffer.alloc(32, 7)
const TEST_ADDR = checksumAddress(addressOfKey(TEST_KEY))
const OTHER_KEY = Buffer.alloc(32, 9)
const NET = 'base-sepolia'
const KEYS = [{ network: NET, address: TEST_ADDR, status: 'active', not_before: null, not_after: null }]

console.log('against the EAS SDK (a vector we did not make)')
const SDK = {
  attester: '0x4a62316623ad457F02cDC5D997deD67a383EC569',
  data: '0x0000000000000000000000000000000000000000000000000000000000002105000000000000000000000000b20000000000000000000078ee7ce2fe4908108c00000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000004453ca8636f696e626173650000000000000000000000000000000000000000000000002a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a000000000000000000000000000000000000000000000000000000006b23f9252121212121212121212121212121212121212121212121212121212121212121302e31312e3000000000000000000000000000000000000000000000000000000909090909090909090909090909090909090909090909090909090909090909591406204342b817abba8f1eaf651cafae2f89612803f6e5426a652f5c6712ae',
  uid: '0xeeeaddfd2fa59d669f53e52b4eb5c3e4107339ffc44b70f17461bbcf60f3014e',
  signature: { v: 27, r: '0x29868d3ceda1e51f0d1dca44292939931f1c41cdd15618f8937a71b9d0184170', s: '0x0bc001ac6ba88c53e75bf4defa032d51527e46ba39cd4de4aec48f847604f6f8' },
}
const sdkFields = { tokenChainId: '8453', token: '0xb20000000000000000000078ee7ce2fe4908108c', verdict: '1', blockNumber: '71646376', issuer: shortId('coinbase'), listHash: '0x' + '2a'.repeat(32), listReadAt: '1797519653', ruleHash: '0x' + '21'.repeat(32), engine: shortId('0.11.0'), receiptHash: '0x' + '09'.repeat(32), noticeHash: NOTICE_HASH }
const sdkMsg = { version: 2, schema: SCHEMA_UID, recipient: '0x' + '0'.repeat(40), time: '1797519693', expirationTime: '1797519993', revocable: true, refUID: '0x' + '0'.repeat(64), data: SDK.data, salt: '0x' + '11'.repeat(32) }
check('the test key is the SDK\'s wallet', TEST_ADDR === SDK.attester, TEST_ADDR)
check('the schema UID is the registry\'s rule (keccak of schema, resolver, revocable)', SCHEMA_UID === '0x1264952065c3bdf10b4ee7b0428ba25d1d46bbd154e9c68537e726063080013e' && schemaUid() === SCHEMA_UID && schemaUid(SCHEMA, undefined, false) !== SCHEMA_UID)
check('the data encodes as the SDK\'s SchemaEncoder does', encodeData(sdkFields) === SDK.data)
check('...and decodes back to the same fields', JSON.stringify(decodeData(SDK.data)) === JSON.stringify(sdkFields))
// (The SDK's Offchain.getDomainSeparator() leaves out the EIP712Domain type hash and is not what it signs under, so it
// is not compared; the signature below, which ethers' signTypedData made, is what proves the domain.)
check('the domain is EAS\'s offchain domain for Base Sepolia', JSON.stringify(domainOf(NET)) === JSON.stringify({ name: 'EAS Attestation', version: '1.4.1-beta.3', chainId: '84532', verifyingContract: '0x4200000000000000000000000000000000000021' }) && domainSeparator(domainOf(NET)).length === 32)
check('the offchain UID is the SDK\'s', offchainUid(sdkMsg) === SDK.uid)
{
  const raw = Buffer.from(secp256k1.sign(attestDigest(domainOf(NET), sdkMsg), TEST_KEY, { format: 'recovered', prehash: false }))
  check('the signature is the SDK\'s, byte for byte', 27 + raw[0] === SDK.signature.v && '0x' + raw.subarray(1, 33).toString('hex') === SDK.signature.r && '0x' + raw.subarray(33).toString('hex') === SDK.signature.s)
}
{
  // The easscan link for that attestation, as the SDK's own createOffchainURL made it (pako's deflate, so its bytes
  // differ from node's zlib while inflating to the same text). Fixed here, never made by our encoder: what is compared
  // is the inflated package, and our verifier must accept the SDK's link as it is.
  const SDK_URL = 'https://base-sepolia.easscan.org/offchain/url/#attestation=eNqlU12ulDEI3cs8jxP%2BKc93dBPGB9rCAsw1cfk2X%2BKbJnoHEtqUcoBT%2BvWGD3ngp1nv%2BeDb%2FTZEmc4KP4XgH4TwukwxbGxetRNLsWHjXilCQcERjI1LcO2Najh6BHs6ztiAQ9DhAoG5ADCXzRxjKZfrbNnVCUxbUclLjpNj7XMsWUsOlriBtPW43cmvytOI0Y7JLepfgNbzTZ8Rvutpnjz485taXEmrKvfuTZ0a2yz6JFaaUlMXlyA4c3QvkenQ6GI452qDZkCpCwTJJJTATsjcjXDCyycIjZmkh4xT9zzNS8WyoezlZGAM43TMF8jtjh6uGBb8e3uYuzzv33%2FUxdALQgj6N9%2F841v7OE2soi4JGAhjwWuCH46UM5Yrh7G1hZWRobPpf3OQr%2BlHy7dJ3EFK%2BJoyUDEyHvuxQuI11UABIxAWmgM95%2FmqjZVtiis7z7CMMKQB3FYqZGlKrcscKc%2Bcw52uD%2FOi3L79AljaECA%3D'
  // EAS's Attest type, as the SDK lists it (OFFCHAIN_ATTESTATION_TYPES[2]); written out here, not taken from the module.
  const types = { Attest: [['version', 'uint16'], ['schema', 'bytes32'], ['recipient', 'address'], ['time', 'uint64'], ['expirationTime', 'uint64'], ['revocable', 'bool'], ['refUID', 'bytes32'], ['data', 'bytes'], ['salt', 'bytes32']].map(([name, type]) => ({ name, type })) }
  const sig = { version: 2, uid: SDK.uid, domain: domainOf(NET), primaryType: 'Attest', types, message: sdkMsg, signature: SDK.signature }
  const inflate = (u) => zlib.inflateSync(Buffer.from(decodeURIComponent(u.split('#attestation=')[1]), 'base64')).toString('utf8')
  check('the easscan link inflates to exactly the package the SDK\'s link holds', inflate(easscanUrl(NET, sig, SDK.attester)) === inflate(SDK_URL) && SDK_URL.startsWith('https://base-sepolia.easscan.org/offchain/url/#attestation='))
  const sdkAtt = { format: ATTESTATION_FORMAT, network: NET, schema_uid: SCHEMA_UID, attester: SDK.attester, notice: NOTICE, how_to_check: HOW_TO_CHECK, sig, easscan_url: SDK_URL }
  const r = verifyAttestation(sdkAtt, { attesters: [{ network: NET, address: SDK.attester, status: 'active', not_before: null, not_after: null }], now: 1797519693_000 + 1000 })
  check('...and the verifier accepts the SDK\'s attestation with the SDK\'s own link', r.status === STATUS.valid, JSON.stringify(r))
}
check('the notice hash is keccak-256 of the notice', NOTICE_HASH === '0x591406204342b817abba8f1eaf651cafae2f89612803f6e5426a652f5c6712ae')
check('the published attester is one key, on the testnet only', EAS_ATTESTERS.length === 1 && EAS_ATTESTERS[0].network === 'base-sepolia' && EAS_ATTESTERS[0].status === 'active' && /^0x[0-9a-fA-F]{40}$/.test(EAS_ATTESTERS[0].address) && Object.keys(EAS_NETWORKS).join() === 'base-sepolia' && EAS_NETWORKS[NET].testnet === true)
check('short ids: right-padded ASCII, and nothing else reads as one', readShortId(shortId('coinbase')) === 'coinbase' && readShortId('0x00' + '61'.repeat(31)) === null && readShortId('0x' + '20'.repeat(32)) === null)

// A receipt, as /verify?receipt=1 makes it.
const AT = Date.parse('2026-12-17T15:01:33.526Z')
const T = Math.floor(AT / 1000)
const proof = (over = {}) => ({ issuer: 'coinbase', addresses: 529, addresses_sha256: '2aa5be5fcd8fb932b21085d4c06827a11519808407241a461809084f8998041d', addresses_url: 'https://proofofstock.com/api/list/' + 'a'.repeat(64) + '/addresses', read_at: new Date(AT - 40_000).toISOString(), stale: false, ...over })
const body = (over = {}) => ({ chain: 'base', address: '0xb20000000000000000000078ee7ce2fe4908108c', listed: true, symbol: 'NVDAc', valid_until: new Date(AT + MAX_TTL_S * 1000).toISOString(), checked_block: 71646376, ...over })
// A negative verdict's receipt names every list it rests on (lists_read); by default the receipt's own list alone.
const mk = (b = {}, p = {}, lr) => makeReceipt({ body: body(b), proof: proof(p), appVersion: '0.11.0', at: AT, listsRead: lr ?? (b.listed === false ? [{ issuer: proof(p).issuer, read_at: proof(p).read_at }] : undefined) })
const receipt = mk()
const att = attestReceipt({ receipt, signer: holdKey(TEST_KEY), network: NET, attesters: KEYS })
const V = (a, o = {}) => verifyAttestation(a, { attesters: KEYS, now: AT + 1000, ...o })

console.log('a signed receipt')
const ok = V(att, { receipt })
check('a signed receipt verifies, against the receipt it rides in', ok.status === STATUS.valid && ok.reason === 'ok' && ok.statement.verdict === 'listed' && ok.statement.chain === 'base' && ok.statement.block === 71646376, JSON.stringify(ok))
check('...as a record and as current, and alone without its receipt', V(att, { receipt, mode: 'current' }).status === 0 && V(att).status === 0)
check('...its parts: format, network, schema, attester, notice, how to check', att.format === ATTESTATION_FORMAT && att.network === NET && att.schema_uid === SCHEMA_UID && att.attester === TEST_ADDR && att.notice === NOTICE && att.how_to_check === HOW_TO_CHECK && att.sig.message.schema === SCHEMA_UID)
check('...no recipient: never a buyer\'s address', att.sig.message.recipient === '0x' + '0'.repeat(40))
check('...validity is the receipt\'s own five minutes', Number(att.sig.message.expirationTime) - Number(att.sig.message.time) === MAX_TTL_S && Number(att.sig.message.time) === T)
check('...the data carries the receipt\'s sha256, so the signature covers the whole receipt', decodeData(att.sig.message.data).receiptHash === '0x' + receipt.sha256)
check('...riding inside the receipt leaves its sha256 as it was', receiptHash({ ...receipt, attestation: att }) === receipt.sha256)
check('...the easscan link holds the same attestation, in the fragment', att.easscan_url.startsWith('https://base-sepolia.easscan.org/offchain/url/#attestation=') && att.easscan_url === easscanUrl(NET, att.sig, att.attester))
check('...low s, v 27 or 28', BigInt(att.sig.signature.s) <= secp256k1.Point.CURVE().n / 2n && [27, 28].includes(att.sig.signature.v))
check('...two signings differ by their salt, so two UIDs never collide', attestReceipt({ receipt, signer: holdKey(TEST_KEY), network: NET, attesters: KEYS }).sig.uid !== att.sig.uid)
check('...every reason the verifier gives is from the closed list', [ok.reason].every((r) => REASONS.includes(r)))

console.log('each tamper fails')
// A tampered copy, re-signed by the test key when `resign`, so the rule (not the signature) is what must catch it.
const N = secp256k1.Point.CURVE().n
function resign (a, key = TEST_KEY) {
  const s = a.sig
  s.uid = offchainUid(s.message)
  const raw = Buffer.from(secp256k1.sign(attestDigest(s.domain, s.message), key, { format: 'recovered', prehash: false }))
  s.signature = { v: 27 + raw[0], r: '0x' + raw.subarray(1, 33).toString('hex'), s: '0x' + raw.subarray(33).toString('hex') }
  a.attester = checksumAddress(addressOfKey(key))
  a.easscan_url = easscanUrl(a.network, s, a.attester)
  return a
}
const withData = (over, { sign = false } = {}) => { const a = clone(att); a.sig.message.data = encodeData({ ...decodeData(att.sig.message.data), ...over }); if (sign) return resign(a); a.sig.uid = offchainUid(a.sig.message); a.easscan_url = easscanUrl(NET, a.sig, a.attester); return a }
const notOk = (r) => r.status !== STATUS.valid && r.status !== STATUS.expired
const f0 = decodeData(att.sig.message.data)
const flips = { tokenChainId: '4663', token: '0x' + 'cc'.repeat(20), verdict: '2', blockNumber: '71646377', issuer: shortId('dinari'), listHash: '0x' + '3b'.repeat(32), listReadAt: String(Number(f0.listReadAt) + 1), ruleHash: '0x' + '22'.repeat(32), engine: shortId('0.11.1'), receiptHash: '0x' + '0a'.repeat(32), noticeHash: '0x' + '59'.repeat(32) }
const caught = Object.entries(flips).filter(([k, v]) => notOk(V(withData({ [k]: v }))))
check('a field changed after signing: every one of the eleven fails', caught.length === 11, Object.keys(flips).filter((k) => !caught.some(([c]) => c === k)).join())
check('...a changed field recovers another address, which is not ours (3)', V(withData({ verdict: '2' })).status === STATUS.unknown_key)
check('...and without recomputing the UID, the UID fails first', (() => { const a = clone(att); a.sig.message.data = encodeData({ ...f0, verdict: '2' }); return V(a).reason === 'bad_uid' })())
check('the chain: a Base statement re-labelled Robinhood Chain fails', notOk(V(withData({ tokenChainId: '4663' }))) && notOk(V(withData({ tokenChainId: '4663' }), { expectChain: 'robinhood' })))
check('...and the EAS domain\'s chainId changed fails as the wrong domain', V((() => { const a = clone(att); a.sig.domain.chainId = '8453'; return a })()).reason === 'wrong_domain')
check('...the contract or its version changed fails as the wrong domain', V((() => { const a = clone(att); a.sig.domain.verifyingContract = '0x' + '42'.repeat(20); return a })()).reason === 'wrong_domain' && V((() => { const a = clone(att); a.sig.domain.version = '1.3.0'; return a })()).reason === 'wrong_domain')
check('the schema: another schema UID in the message fails', notOk(V((() => { const a = clone(att); a.sig.message.schema = '0x' + '12'.repeat(32); a.sig.uid = offchainUid(a.sig.message); return a })())))
check('...even when our own key signs it: wrong_schema', V(resign((() => { const a = clone(att); a.sig.message.schema = '0x' + '12'.repeat(32); return a })())).reason === 'wrong_schema')
check('...the schema UID beside it changed: wrong_schema', V({ ...clone(att), schema_uid: '0x' + '12'.repeat(32) }).reason === 'wrong_schema')
check('the signer: signed by a key that is not ours is exit 3', V(resign(clone(att), OTHER_KEY)).status === STATUS.unknown_key && V(resign(clone(att), OTHER_KEY)).reason === 'unknown_key')
check('...the attester field naming us over another key\'s signature: still 3', V({ ...resign(clone(att), OTHER_KEY), attester: TEST_ADDR }).status === STATUS.unknown_key)
check('...our signature with another attester named beside it: attester_mismatch', V({ ...clone(att), attester: checksumAddress(addressOfKey(OTHER_KEY)) }).reason === 'attester_mismatch')
check('...the key list read from the file is never used: the module\'s own list decides', verifyAttestation(att, { now: AT + 1000 }).status === STATUS.unknown_key)
{
  const a = clone(att)
  const s = BigInt(a.sig.signature.s)
  a.sig.signature.s = '0x' + (N - s).toString(16).padStart(64, '0')
  a.sig.signature.v = a.sig.signature.v === 27 ? 28 : 27
  check('high-s: the malleable twin of a valid signature fails as high_s', V(a).reason === 'high_s' && V(a).status === STATUS.invalid)
}
check('signature forms: v 0 or 1, a short r, an r of zero all fail', V((() => { const a = clone(att); a.sig.signature.v = 0; return a })()).reason === 'bad_signature' && V((() => { const a = clone(att); a.sig.signature.r = a.sig.signature.r.slice(0, 64); return a })()).reason === 'bad_signature' && V((() => { const a = clone(att); a.sig.signature.r = '0x' + '0'.repeat(64); return a })()).reason === 'bad_signature')
const exp = Number(att.sig.message.expirationTime) * 1000
check('expiry: current, one second past the window and the skew, is exit 2', V(att, { mode: 'current', now: exp + (MAX_SKEW_S + 1) * 1000 }).status === STATUS.expired)
check('...at the boundary it still holds, and 1 ms past it is expired', V(att, { mode: 'current', now: exp + MAX_SKEW_S * 1000 }).status === STATUS.valid && V(att, { mode: 'current', now: exp + MAX_SKEW_S * 1000 + 1 }).status === STATUS.expired)
check('...a record never expires', V(att, { mode: 'record', now: exp + 86_400_000 * 90 }).status === STATUS.valid)
check('...expired AND invalid is 1, never 2', V(withData({ verdict: '2' }), { mode: 'current', now: exp + 3_600_000 }).status !== STATUS.expired)
check('future-dated: issued more than the skew ahead of now fails', V(att, { now: AT - (MAX_SKEW_S + 2) * 1000 }).reason === 'future_dated')
check('...asked "now", issued even 1 ms after now is not current: no allowance on the issue time', V(att, { mode: 'current', now: T * 1000 - 1 }).reason === 'future_dated' && V(att, { mode: 'current', now: T * 1000 }).status === STATUS.valid && V(att, { mode: 'current', now: T * 1000 - 20_000 }).reason === 'future_dated')
check('...as a record, a clock up to the allowance behind still reads it', V(att, { mode: 'record', now: T * 1000 - 20_000 }).status === STATUS.valid)
{
  const a = clone(att); a.sig.message.expirationTime = String(Number(a.sig.message.time) + MAX_TTL_S + 1)
  check('a validity window one second over five minutes, signed by our key, fails', V(resign(a)).reason === 'ttl_out_of_bounds')
  const b = clone(att); b.sig.message.expirationTime = b.sig.message.time
  check('...and one of zero', V(resign(b)).reason === 'ttl_out_of_bounds')
}
check('the notice: changed inside the signed data, by our key, fails', V(withData({ noticeHash: '0x' + crypto.createHash('sha256').update('x').digest('hex') }, { sign: true })).reason === 'wrong_notice')
check('...the notice text beside it changed by one character, or with a trailing space, fails', V({ ...clone(att), notice: NOTICE.replace('advice', 'Advice') }).reason === 'wrong_notice' && V({ ...clone(att), notice: NOTICE + ' ' }).reason === 'wrong_notice')
check('a definite verdict only: "unknown" (4) signed by our key fails', V(withData({ verdict: '4' }, { sign: true })).reason === 'verdict_not_definite')
check('the issuer must be that chain\'s: Robinhood\'s list behind a Base token fails', V(withData({ issuer: shortId('robinhood') }, { sign: true })).reason === 'issuer_not_for_chain')
check('a list read more than the list age before the statement fails', V(withData({ listReadAt: String(T - MAX_LIST_AGE_S - 1) }, { sign: true })).reason === 'list_too_old')
check('a list read after the statement was issued fails, signed by our key', V(withData({ listReadAt: String(T + 1) }, { sign: true })).reason === 'list_after_issue')
{
  // Signed from a list just inside its age: valid when issued, and "can I act on it now?" must ask the list's age now.
  const old = withData({ listReadAt: String(T - MAX_LIST_AGE_S + 1) }, { sign: true })
  check('a list fresh at issue: current, right after issue, holds', V(old, { mode: 'current', now: AT }).status === STATUS.valid)
  const later = V(old, { mode: 'current', now: (T + 20) * 1000 })
  check('...current, once the list is past its age, inside the five-minute window, is exit 2 (list_expired)', later.status === STATUS.expired && later.reason === 'list_expired', JSON.stringify(later))
  // listReadAt is T - 899: the list is exactly 15 minutes old at T + 1 (in ms, (T + 1) * 1000), past it 1 ms later.
  check('...at exactly the list age it still holds', V(old, { mode: 'current', now: (T + 1) * 1000 }).status === STATUS.valid)
  const past = V(old, { mode: 'current', now: (T + 1) * 1000 + 1 })
  check('...one millisecond past the list age it is expired: no clock allowance, no rounding', past.status === STATUS.expired && past.reason === 'list_expired', JSON.stringify(past))
  check('...as a record it still holds: the list was fresh when we said it', V(old, { mode: 'record', now: (T + 3600) * 1000 }).status === STATUS.valid)
}
check('a network that is not a string is invalid, never a throw', (() => { const a = clone(att); a.network = { toString: null }; const r = V(a); return r.status === STATUS.invalid && r.reason === 'wrong_network' })() && V((() => { const a = clone(att); a.network = ['base-sepolia']; return a })()).reason === 'wrong_network')
check('...and any value that would make a check throw is malformed, never a crash', (() => { const a = clone(att); Object.defineProperty(a.sig, 'message', { get () { throw new Error('boom') }, enumerable: true }); return V(a).reason === 'malformed' })())
check('signed data of any length but the schema\'s is malformed, before it is read', V((() => { const a = clone(att); a.sig.message.data += '00'; return a })()).reason === 'malformed' && V((() => { const a = clone(att); a.sig.message.data = '0x' + '00'.repeat(1 << 20); return a })()).reason === 'malformed')
check('a clock that is not a number is "could not check" (4), never valid, in either mode', [NaN, null, 'x', Infinity, -1, 0].every((now) => ['current', 'record'].every((mode) => { const r = verifyAttestation(att, { attesters: KEYS, now, mode }); return r.status === STATUS.could_not_check && r.reason === 'no_clock' })))
check('an easscan link over the length cap fails before anything is inflated', V({ ...clone(att), easscan_url: att.easscan_url + 'A'.repeat(MAX_EASSCAN_URL) }).reason === 'easscan_url')
{
  // A fragment that inflates far past any real package (a megabyte of spaces deflates to about a kilobyte).
  const bomb = 'https://base-sepolia.easscan.org/offchain/url/#attestation=' + encodeURIComponent(zlib.deflateSync(Buffer.alloc(1 << 20, 32), { level: 9 }).toString('base64'))
  check('...and one that would inflate past the output cap fails, under the length cap', bomb.length < MAX_EASSCAN_URL && V({ ...clone(att), easscan_url: bomb }).reason === 'easscan_url')
  // Valid JSON just past the output cap, in a short link: read as nothing, so the cap (not a parse error) stops it.
  const big = 'https://base-sepolia.easscan.org/offchain/url/#attestation=' + encodeURIComponent(zlib.deflateSync(Buffer.from(JSON.stringify(['x'.repeat(MAX_EASSCAN_JSON)])), { level: 9 }).toString('base64'))
  check('...a package over the output cap is not read at all, while a real link is', big.length < MAX_EASSCAN_URL && readEasscanPackage(big) === null && Array.isArray(readEasscanPackage(att.easscan_url)))
}
check('a zero block fails', V(withData({ blockNumber: '0' }, { sign: true })).reason === 'zero_field')
check('a recipient (somebody\'s address) fails', V(resign((() => { const a = clone(att); a.sig.message.recipient = '0x' + '77'.repeat(20); return a })())).reason === 'recipient_not_zero')
check('a non-canonical encoding (a dirty padding byte) fails', V(resign((() => { const a = clone(att); a.sig.message.data = '0x' + a.sig.message.data.slice(2, 2 + 64) + 'ff' + a.sig.message.data.slice(2 + 66); return a })())).reason === 'not_canonical')
check('an extra field anywhere is invalid', V({ ...clone(att), extra: 1 }).reason === 'malformed' && V((() => { const a = clone(att); a.sig.message.extra = 1; return a })()).reason === 'malformed')
check('a missing field is invalid', V((() => { const a = clone(att); delete a.sig.message.salt; return a })()).reason === 'malformed')
check('integers are decimal strings, never JSON numbers', V((() => { const a = clone(att); a.sig.message.time = Number(a.sig.message.time); return a })()).reason === 'malformed')
check('the easscan link pointing at another attestation fails', V({ ...clone(att), easscan_url: attestReceipt({ receipt, signer: holdKey(TEST_KEY), network: NET, attesters: KEYS }).easscan_url }).reason === 'easscan_url')
check('a revoked key: every statement by it fails', V(att, { attesters: [{ ...KEYS[0], status: 'revoked' }] }).reason === 'key_revoked')
check('a retired key: holds before its not_after, fails after', V(att, { attesters: [{ ...KEYS[0], status: 'retired', not_after: new Date(AT + 60_000).toISOString() }] }).status === 0 && V(att, { attesters: [{ ...KEYS[0], status: 'retired', not_after: new Date(AT - 60_000).toISOString() }] }).reason === 'key_not_active')

console.log('the receipt it rides in')
check('an edited receipt no longer matches its attestation', V(att, { receipt: { ...receipt, verdict: 'not_listed', listed: false, sha256: receiptHash({ ...receipt, verdict: 'not_listed', listed: false }) } }).reason === 'receipt_mismatch')
check('...nor one whose symbol was changed and rehashed (the symbol is covered through the receipt hash)', V(att, { receipt: (() => { const r = { ...receipt, symbol: 'NVDA' }; r.sha256 = receiptHash(r); return r })() }).reason === 'receipt_mismatch')
check('...nor an attestation moved onto another receipt', V(att, { receipt: mk({ address: '0x' + 'ab'.repeat(20) }) }).reason === 'receipt_mismatch')
check('expect-token: a valid statement about another token fails', V(att, { expectToken: '0x' + 'ab'.repeat(20) }).reason === 'expect_token' && V(att, { expectToken: receipt.address.toUpperCase().replace('0X', '0x') }).status === 0)
check('expect-chain: a Base statement expected as Robinhood Chain fails', V(att, { expectChain: 'robinhood' }).reason === 'expect_chain' && V(att, { expectChain: 'base' }).status === 0)

console.log('the signer refuses')
const refused = (r) => { try { attestReceipt({ receipt: r, signer: holdKey(TEST_KEY), network: NET, attesters: KEYS }); return null } catch (e) { return e.reason } }
check('a list from its last good copy (stale)', refused(mk({}, { stale: true })) === 'list_stale' && statementOf(mk({}, { stale: true })).refused === 'list_stale')
check('a list read too long before the receipt', refused(mk({}, { read_at: new Date(AT - (MAX_LIST_AGE_S + 5) * 1000).toISOString() })) === 'list_too_old')
check('a list read after the receipt was issued', refused(mk({}, { read_at: new Date(AT + 2000).toISOString() })) === 'list_after_issue')
{
  // AT is ...33.526: read at AT - 15 min - 1 ms is ...33.525, which floors to the same second as an exact 15 minutes.
  const at15 = mk({}, { read_at: new Date(AT - MAX_LIST_AGE_S * 1000).toISOString() })
  const past = mk({}, { read_at: new Date(AT - MAX_LIST_AGE_S * 1000 - 1).toISOString() })
  check('a list exactly 15 minutes old at issue is signed; 1 ms older is refused, though the seconds are the same', refused(at15) === null && refused(past) === 'list_too_old' && statementOf(past).refused === 'list_too_old')
  const late = mk({}, { read_at: new Date(AT + 1).toISOString() })
  check('...and a list read 1 ms after issue is refused', refused(late) === 'list_after_issue')
  // The verifier, given the receipt, holds the same line: our key signing that receipt anyway still fails.
  const forced = (() => { const a = attestReceipt({ receipt: at15, signer: holdKey(TEST_KEY), network: NET, attesters: KEYS }); return a })()
  const pastAtt = clone(forced); pastAtt.sig.message.data = encodeData({ ...decodeData(forced.sig.message.data), receiptHash: '0x' + past.sha256, listReadAt: String(Math.floor(Date.parse(past.list.read_at) / 1000)) })
  const vr = V(resign(pastAtt), { receipt: past })
  check('...and the verifier, given that receipt, fails it as list_too_old even when our key signed it', vr.reason === 'list_too_old', JSON.stringify(vr))
  // Asked "now", the list's age comes from the receipt's own milliseconds.
  check('...asked now, the list age is the receipt\'s to the millisecond', V(forced, { receipt: at15, mode: 'current', now: AT }).status === STATUS.valid && V(forced, { receipt: at15, mode: 'current', now: AT + 1 }).reason === 'list_expired')
}
check('an issuer that is not that chain\'s', refused(mk({}, { issuer: 'robinhood' })) === 'issuer_not_for_chain')
check('no block', refused(mk({ checked_block: null })) === 'zero_field')
check('a validity window over five minutes, or none', refused(mk({ valid_until: new Date(AT + (MAX_TTL_S + 2) * 1000).toISOString() })) === 'ttl_out_of_bounds' && refused(mk({ valid_until: null })) === 'ttl_out_of_bounds')
check('a receipt edited after it was made', refused({ ...receipt, verdict: 'impostor' }) === 'malformed')
check('a key that is not the published attester', (() => { try { attestReceipt({ receipt, signer: holdKey(OTHER_KEY), network: NET, attesters: KEYS }); return false } catch (e) { return e.reason === 'unknown_key' } })())
check('...nor the module\'s own key list, for the test key', (() => { try { attestReceipt({ receipt, signer: holdKey(TEST_KEY), network: NET }); return false } catch (e) { return e.reason === 'unknown_key' } })())
check('a network it does not sign for (mainnet is not in the table)', (() => { try { attestReceipt({ receipt, signer: holdKey(TEST_KEY), network: 'base', attesters: [{ ...KEYS[0], network: 'base' }] }); return false } catch (e) { return e.reason === 'wrong_network' } })())
check('no foreign text in the signed bytes: the symbol is nowhere in them', !Buffer.from(att.sig.message.data.slice(2), 'hex').includes(Buffer.from('NVDAc')) && !JSON.stringify(att.sig).includes('NVDAc'))
check('an impostor is signed as impostor, a not-listed token as not listed', decodeData(attestReceipt({ receipt: mk({ listed: false, impostor: { of: 'x' } }), signer: holdKey(TEST_KEY), network: NET, attesters: KEYS }).sig.message.data).verdict === '3' && decodeData(attestReceipt({ receipt: mk({ listed: false }), signer: holdKey(TEST_KEY), network: NET, attesters: KEYS }).sig.message.data).verdict === '2')
{
  // A negative verdict rests on every list read on the chain. Base: Coinbase's list read 40 s before issue, Dinari's
  // 14 min 59 s before. An impostor signed then is current at issue and expired 2 s later, with or without its receipt.
  const din = { issuer: 'dinari', read_at: new Date(AT - 899_000).toISOString() }
  const own = { issuer: 'coinbase', read_at: proof().read_at }
  const imp = mk({ listed: false, impostor: { of: 'x' } }, {}, [own, din])
  const a = attestReceipt({ receipt: imp, signer: holdKey(TEST_KEY), network: NET, attesters: KEYS })
  check('a negative verdict is as fresh as its oldest list: Dinari 14m59 old, Coinbase fresh, impostor current at issue', V(a, { receipt: imp, mode: 'current', now: AT }).status === STATUS.valid && V(a, { mode: 'current', now: AT }).status === STATUS.valid && Number(decodeData(a.sig.message.data).listReadAt) === Math.floor((AT - 899_000) / 1000))
  check('...and expired 2 s later, with its receipt and without', V(a, { receipt: imp, mode: 'current', now: AT + 2000 }).reason === 'list_expired' && V(a, { mode: 'current', now: AT + 2000 }).reason === 'list_expired')
  check('...a co-issuer list 15 min + 1 ms old at issue is refused, however fresh the receipt\'s own list', refused(mk({ listed: false }, {}, [own, { issuer: 'dinari', read_at: new Date(AT - 900_001).toISOString() }])) === 'list_too_old')
  check('...a negative receipt that does not name its lists, or leaves out its own, or names another chain\'s issuer, is refused', refused(makeReceipt({ body: body({ listed: false }), proof: proof(), appVersion: '0.11.0', at: AT })) === 'malformed' && refused(mk({ listed: false }, {}, [din])) === 'malformed' && refused(mk({ listed: false }, {}, [own, { issuer: 'ondo', read_at: own.read_at }])) === 'malformed' && refused(mk({ listed: false }, {}, [own, own])) === 'malformed')
  check('...and a list it names read after issue is refused', refused(mk({ listed: false }, {}, [own, { issuer: 'dinari', read_at: new Date(AT + 1).toISOString() }])) === 'list_after_issue')
}
check('the key is never in what it returns', !JSON.stringify(att).toLowerCase().includes(TEST_KEY.toString('hex')))

console.log('the schema registration (scripts/ops/eas-register-schema.mjs)')
{
  const { registerCalldata, getSchemaCalldata } = await import('../../../scripts/ops/eas-register-schema.mjs')
  const { keccak256 } = await import('./evm-tx.mjs')
  // Pinned from ethers' Interface.encodeFunctionData over the same three arguments.
  check('register(string,address,bool) calldata is ethers\' own', '0x' + keccak256(Buffer.from(registerCalldata().slice(2), 'hex')).toString('hex') === '0x2d318ce20f3b45436ff791dd05a455a5f4d99f2de8bca9d76094551777358237')
  check('getSchema(bytes32) asks for our UID', getSchemaCalldata(SCHEMA_UID) === '0xa2ea7c6e' + SCHEMA_UID.slice(2))
}
{
  // After funding, a node error must not end the run and strand the key's funds: each step is retried, and a re-send
  // the node already has counts as sent.
  const { withRetries, alreadySent, coversCost, txCost, requiredBalance, l1FeeCalldata, L1_FEE_ALLOWANCE, AFTER_FUNDING_TRIES, AFTER_FUNDING_WAIT_MS } = await import('../../../scripts/ops/eas-register-schema.mjs')
  let calls = 0
  const slept = []
  let got = null
  try { got = await withRetries(async () => { if (++calls < 4) throw new Error('fetch failed'); return 'ok' }, { sleep: async (ms) => { slept.push(ms) } }) } catch (_) {}
  check('after funding: node errors are retried until it answers', got === 'ok' && calls === 4 && slept.length === 3)
  let n = 0, last = null
  try { await withRetries(async () => { n++; throw new Error('down ' + n) }, { tries: 3, sleep: async () => {} }) } catch (e) { last = e }
  check('...a bounded number of times, then the last error', n === 3 && last && last.message === 'down 3')
  check('...about ten minutes in all, never a single try', AFTER_FUNDING_TRIES * AFTER_FUNDING_WAIT_MS >= 5 * 60_000 && AFTER_FUNDING_TRIES > 1)
  check('...a re-send the node already has counts as sent; any other error does not', alreadySent(new Error('eth_sendRawTransaction: already known')) && alreadySent(new Error('nonce too low')) && !alreadySent(new Error('insufficient funds')) && !alreadySent(null))
  check('...but "unknown transaction" is a rejection, never read as sent', !alreadySent(new Error('eth_sendRawTransaction: unknown transaction')) && !alreadySent(new Error('unknown transaction type')) && alreadySent(new Error('known transaction: 0xab')))
  const tx = { gasLimit: 60_000n, maxFeePerGas: 2_000_000n }
  // Twice the L2 cost plus the L1 data fee (twice what the oracle says, never under the fixed allowance).
  const need = 2n * 120_000_000_000n + L1_FEE_ALLOWANCE
  check('the wait ends only on a balance that covers twice the L2 cost plus the L1 data fee allowance', txCost(tx) === 120_000_000_000n && requiredBalance(tx) === need && coversCost(need, tx) && !coversCost(need - 1n, tx) && !coversCost(txCost(tx), tx) && !coversCost(undefined, tx))
  const l1 = L1_FEE_ALLOWANCE // an oracle answer that, doubled, is over the allowance
  check('...an L1 fee read from the oracle counts twice when that is more than the allowance', requiredBalance(tx, l1) === 2n * txCost(tx) + 2n * l1 && !coversCost(need, tx, l1) && requiredBalance(tx, 1n) === need)
  check('...getL1Fee(bytes) calldata is the selector, the offset, the length and the padded bytes', l1FeeCalldata('0x0102') === '0x49948e0e' + '20'.padStart(64, '0') + '2'.padStart(64, '0') + '0102'.padEnd(64, '0'))
}

console.log('one signer (the shared core)')
{
  const fs = await import('node:fs')
  const src = fs.readFileSync(new URL('./eas-attestation.mjs', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '')
  check('the attestation hashes, signs and recovers through eip712.mjs, and holds no curve of its own', /from '\.\/eip712\.mjs'/.test(src) && /typedDataDigest\(/.test(src) && /recoverDigest\(/.test(src) && !/@noble\/curves/.test(src) && !/secp256k1\./.test(src) && !/addressOfKey/.test(src))
  const signer = (await import('../../../apps/eas-signer.mjs'))
  const ssrc = fs.readFileSync(new URL('../../../apps/eas-signer.mjs', import.meta.url), 'utf8')
  check('...and the site holds its key through the shared holdKey, under the shared credential', /holdKey\(bytes\)/.test(ssrc) && signer.EAS_KEY_CREDENTIAL === 'pos-testnet-signer')
}

console.log('the published document')
const doc = attestersDocument()
check('/.well-known/pos-eas-attesters.json: the schema, its UID, the notice and the key list, nothing else secret', doc.schema === SCHEMA && doc.schema_uid === SCHEMA_UID && doc.notice === NOTICE && doc.keys.length === EAS_ATTESTERS.length && doc.networks[NET].eas === EAS_NETWORKS[NET].eas && /not that it is true/.test(doc.limits))

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
