// evm/core/stocks/eas-attestation.mjs: a receipt of one check, signed as an EAS offchain attestation (testnet first).
//
// The unsigned receipt (receipt.mjs) is checkable by its hashes. This adds a signature: proof that Proof of Stock said
// it, in the Ethereum Attestation Service's own offchain format (version 2), so the EAS SDK and easscan can check it
// as well as our own script (scripts/attestation-check.mjs). A signature proves WE SAID IT, and that nobody changed it
// since. It does not prove that it is true: a wrong issuer list is signed as faithfully as a right one.
//
// The bar is the signed-verdict standard (12.12): EIP-712, secp256k1, low-s only, closed enums, a fixed notice inside
// the signed bytes, a short validity window, the block the facts were read at, and every rule enforced twice: the
// signer refuses to sign a statement that breaks one, and the verifier rejects a signed one that does.
//
// How it relates to the receipt: the attestation rides INSIDE the receipt, as `receipt.attestation`, and is left out of
// the receipt's own sha256, so every receipt hash computed so far still holds. The other way round, the attestation's
// data carries that sha256 (`receiptHash`), so the signature covers the whole receipt, its symbol and look-alike
// details included, without a byte of a token creator's text ever entering the signed fields themselves.
//
// Everything here is pure: bytes in, bytes out. It never holds a key: the caller hands it a held signer
// ({ address, sign(digest) }, verdict-key.mjs holdKey) and gets back only signatures. The EIP-712 hashing, the low-s
// signature and its recovery are the shared core's (eip712.mjs, also behind the signed verdicts): this module only
// says what EAS signs, under EAS's own domain, so neither kind of statement can be read as the other.
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { typedDataDigest, domainSeparator as eip712DomainSeparator, recoverDigest } from './eip712.mjs'
import { keccak256, checksumAddress } from './evm-tx.mjs'
import { receiptHash, RECEIPT_FORMAT } from './receipt.mjs'

export const ATTESTATION_FORMAT = 'proofofstock-eas/1'

// The one network attestations are made for. Testnet only (owner, 17.12): a mainnet network needs its own owner yes
// and its own key, and is not in this table. The EAS contracts on Base Sepolia are the OP-stack predeploys; their
// version is what the EIP-712 domain names, read from the contract itself (version() = "1.4.1-beta.3").
export const EAS_NETWORKS = Object.freeze({
  'base-sepolia': Object.freeze({
    chainId: 84532,
    eas: '0x4200000000000000000000000000000000000021',
    schemaRegistry: '0x4200000000000000000000000000000000000020',
    easVersion: '1.4.1-beta.3',
    easscan: 'https://base-sepolia.easscan.org',
    testnet: true,
  }),
})

// The keys that sign. Published here, at /.well-known/pos-eas-attesters.json and in docs/how-to/keep-a-receipt.md;
// the verifier accepts no key from anywhere else, least of all from the file it is checking. The key itself was made
// on the host and never left it (deployment/EAS-ATTESTATIONS.md). Status: active | retired (with not_after) | revoked.
export const EAS_ATTESTERS = Object.freeze([
  Object.freeze({ network: 'base-sepolia', address: '0xc8257DFfCb079bdd91ffDE8002f6b88E11e776b8', status: 'active', not_before: '2026-12-17T00:00:00Z', not_after: null }),
])

// The schema, in EAS's own notation. Static types only: no string, no dynamic bytes, so the encoding has exactly one
// form and a token creator's text has nowhere to go. Append-only: a changed schema is a new UID, never an edit.
export const SCHEMA = 'uint256 tokenChainId,address token,uint8 verdict,uint64 blockNumber,bytes32 issuer,bytes32 listHash,uint64 listReadAt,bytes32 ruleHash,bytes32 engine,bytes32 receiptHash,bytes32 noticeHash'
export const SCHEMA_RESOLVER = '0x0000000000000000000000000000000000000000'
export const SCHEMA_REVOCABLE = true
const FIELDS = Object.freeze(SCHEMA.split(',').map((f) => { const [type, name] = f.split(' '); return Object.freeze({ type, name }) }))

/** keccak256(abi.encodePacked(schema, resolver, revocable)): the SchemaRegistry's own UID rule. */
export function schemaUid (schema = SCHEMA, resolver = SCHEMA_RESOLVER, revocable = SCHEMA_REVOCABLE) {
  return '0x' + keccak256(Buffer.concat([Buffer.from(schema, 'utf8'), hexBytes(resolver, 20), Buffer.from([revocable ? 1 : 0])])).toString('hex')
}
export const SCHEMA_UID = schemaUid()

// The fixed notice (the standard, §1.4), byte for byte. Its keccak-256 is inside the signed data; a statement whose
// noticeHash is anything else is invalid, and a change of wording is a new schema.
export const NOTICE = 'Signed by Proof of Stock: what we answered, not a certification, audit or advice. Verify the token address.'
export const NOTICE_HASH = '0x' + keccak256(Buffer.from(NOTICE, 'utf8')).toString('hex')

// Design values, set before launch and not from any run (the standard, §1.7).
export const MAX_TTL_S = 300
export const MAX_LIST_AGE_S = 900
export const MAX_SKEW_S = 30

// Closed enums. Numbers are append-only. 4 (unknown) is reserved and never signed: no attestation without a definite
// verdict, so "unknown" is simply no attestation.
export const VERDICTS = Object.freeze({ listed: 1, not_listed: 2, impostor: 3 })
export const TOKEN_CHAINS = Object.freeze({ base: 8453, robinhood: 4663 })
export const CHAIN_ISSUERS = Object.freeze({ base: Object.freeze(['coinbase', 'dinari']), robinhood: Object.freeze(['robinhood', 'ondo']) })

/** Where a reader is told to check it. Not signed; the verifier checks it is exactly this. */
export const HOW_TO_CHECK = 'node scripts/attestation-check.mjs receipt.json (https://github.com/proofofstock/proof-of-stock); docs: https://proofofstock.com/docs/how-to/keep-a-receipt'

// The verifier's answers. Exit codes follow the trust rules: 0 valid, 1 invalid, 2 expired (in --current mode only,
// and only when everything else is valid), 3 unknown key, 4 could not check (the verifier's own clock is unusable).
// `reason` is from this closed list, never free text.
export const STATUS = Object.freeze({ valid: 0, invalid: 1, expired: 2, unknown_key: 3, could_not_check: 4 })
export const REASONS = Object.freeze([
  'ok', 'malformed', 'wrong_format', 'wrong_network', 'wrong_domain', 'wrong_types', 'bad_uid', 'bad_signature', 'high_s',
  'unknown_key', 'key_revoked', 'key_not_active', 'attester_mismatch', 'wrong_schema', 'not_canonical', 'wrong_notice',
  'verdict_not_definite', 'issuer_not_for_chain', 'list_stale', 'list_too_old', 'ttl_out_of_bounds', 'future_dated',
  'zero_field', 'recipient_not_zero', 'ref_not_zero', 'not_revocable', 'wrong_version', 'how_to_check', 'easscan_url',
  'receipt_mismatch', 'expect_token', 'expect_chain', 'expired', 'list_after_issue', 'list_expired', 'no_clock',
  'whole_answer', 'no_receipt', 'coverage_not_definite',
])

// The easscan link is checked by inflating its fragment: both the link and what it inflates to are capped, so a
// receipt from anywhere cannot make the verifier allocate without bound. A real link is well under a kilobyte.
export const MAX_EASSCAN_URL = 8192
export const MAX_EASSCAN_JSON = 16384
// The signed data is eleven 32-byte words, always: its exact length is checked before anything reads or hashes it.
export const DATA_HEX_LENGTH = 2 + 11 * 64

// EAS's offchain attestation, version 2: its EIP-712 domain name, primary type and field list, exactly as the SDK
// (@ethereum-attestation-service/eas-sdk, offchain.js OFFCHAIN_ATTESTATION_TYPES[2]) signs and verifies them.
export const OFFCHAIN_VERSION = 2
const DOMAIN_NAME = 'EAS Attestation'
const ATTEST_TYPES = Object.freeze([
  ['version', 'uint16'], ['schema', 'bytes32'], ['recipient', 'address'], ['time', 'uint64'], ['expirationTime', 'uint64'],
  ['revocable', 'bool'], ['refUID', 'bytes32'], ['data', 'bytes'], ['salt', 'bytes32'],
].map(([name, type]) => Object.freeze({ name, type })))
const ZERO32 = '0x' + '0'.repeat(64)
const ZERO_ADDRESS = '0x' + '0'.repeat(40)

const HEX32 = /^0x[0-9a-f]{64}$/
const ADDRESS = /^0x[0-9a-f]{40}$/
const DEC = /^(0|[1-9][0-9]{0,19})$/
function hexBytes (h, len) {
  const s = String(h).replace(/^0x/i, '')
  if (!/^[0-9a-fA-F]*$/.test(s) || s.length !== len * 2) throw new Error('not ' + len + ' bytes of hex')
  return Buffer.from(s, 'hex')
}
const word = (n) => { const b = Buffer.alloc(32); let v = BigInt(n); for (let i = 31; i >= 0 && v > 0n; i--) { b[i] = Number(v & 0xffn); v >>= 8n } return b }
const leftPad = (b) => Buffer.concat([Buffer.alloc(32 - b.length), b])
const kec = (b) => keccak256(b)

/** A short ASCII id as bytes32, right-padded with zeros (issuer ids, the engine version). */
export function shortId (s) {
  const t = String(s)
  if (!/^[0-9A-Za-z.+_-]{1,32}$/.test(t)) throw new Error('not a short id')
  return '0x' + Buffer.concat([Buffer.from(t, 'ascii'), Buffer.alloc(32 - t.length)]).toString('hex')
}
/** The reverse; null for anything that is not one (a zero inside, a byte outside the set). */
export function readShortId (h) {
  if (!HEX32.test(h)) return null
  const b = Buffer.from(h.slice(2), 'hex')
  let end = 32; while (end > 0 && b[end - 1] === 0) end--
  const t = b.subarray(0, end).toString('latin1')
  return /^[0-9A-Za-z.+_-]{1,32}$/.test(t) ? t : null
}

/** ABI-encode the schema's fields: eleven static words. */
export function encodeData (f) {
  const parts = FIELDS.map(({ type, name }) => {
    const v = f[name]
    if (type === 'address') { if (!ADDRESS.test(v)) throw new Error(name + ' is not a lower-case address'); return leftPad(hexBytes(v, 20)) }
    if (type === 'bytes32') { if (!HEX32.test(v)) throw new Error(name + ' is not 32 bytes of lower-case hex'); return hexBytes(v, 32) }
    const bits = Number(type.slice(4))
    const n = BigInt(v)
    if (n < 0n || n >= (1n << BigInt(bits))) throw new Error(name + ' is out of range for ' + type)
    return word(n)
  })
  return '0x' + Buffer.concat(parts).toString('hex')
}

/** Decode, strictly: exactly eleven words, every padding byte zero, so one statement has one encoding. null if not. */
export function decodeData (hex) {
  if (typeof hex !== 'string' || !/^0x([0-9a-f]{64})*$/.test(hex) || hex.length !== 2 + 64 * FIELDS.length) return null
  const b = Buffer.from(hex.slice(2), 'hex')
  const out = {}
  for (let i = 0; i < FIELDS.length; i++) {
    const { type, name } = FIELDS[i]
    const w = b.subarray(i * 32, i * 32 + 32)
    if (type === 'bytes32') { out[name] = '0x' + w.toString('hex'); continue }
    if (type === 'address') { if (w.subarray(0, 12).some((x) => x)) return null; out[name] = '0x' + w.subarray(12).toString('hex'); continue }
    const bits = Number(type.slice(4))
    const n = BigInt('0x' + w.toString('hex'))
    if (n >= (1n << BigInt(bits))) return null
    out[name] = n.toString()
  }
  return out
}

/** The EIP-712 domain separator EAS uses for offchain attestations on a network (the shared core's). */
export function domainSeparator (domain) { return eip712DomainSeparator(domain) }

/** The EIP-712 digest of an Attest message under EAS's domain, through the shared core. */
export function attestDigest (domain, m) {
  return typedDataDigest({ domain, types: { Attest: ATTEST_TYPES }, primaryType: 'Attest', message: m })
}

/** EAS's offchain UID, version 2: solidityPackedKeccak256 of the fields, the schema UID as its own UTF-8 text (as the SDK does). */
export function offchainUid (m) {
  return '0x' + kec(Buffer.concat([
    Buffer.from([0, m.version]), Buffer.from(m.schema, 'utf8'), hexBytes(m.recipient, 20), Buffer.alloc(20),
    word(BigInt(m.time)).subarray(24), word(BigInt(m.expirationTime)).subarray(24), Buffer.from([m.revocable ? 1 : 0]),
    hexBytes(m.refUID, 32), hexBytes(m.data, (String(m.data).length - 2) / 2), hexBytes(m.salt, 32), Buffer.alloc(4),
  ])).toString('hex')
}

/** The domain for a network: what the EAS SDK's Offchain class signs under for that contract. */
export function domainOf (network) {
  const n = EAS_NETWORKS[network]
  if (!n) throw new Error('not a network attestations are made for')
  return { name: DOMAIN_NAME, version: n.easVersion, chainId: String(n.chainId), verifyingContract: n.eas }
}

const secs = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) ? Math.floor(t / 1000) : NaN }

/**
 * When the lists a receipt's verdict rests on were read, in milliseconds: { oldest, newest }, or null when the receipt
 * does not say. A listed verdict rests on the list that names the address (receipt.list). A negative one (impostor,
 * not_listed) rests on every issuer list read on the chain, so the receipt must carry them all in lists_read, its own
 * list among them at the same time: a "not listed" is only as fresh as the oldest list that could have named it.
 */
export function readTimesOf (r) {
  const list = r.list || {}
  const relied = r.verdict === 'listed' ? [list] : r.lists_read
  if (!Array.isArray(relied) || relied.length < 1 || relied.length > 8) return null
  const issuers = new Set()
  for (const l of relied) {
    if (!l || typeof l.issuer !== 'string' || issuers.has(l.issuer) || !CHAIN_ISSUERS[r.chain]?.includes(l.issuer) || typeof l.read_at !== 'string' || !Number.isFinite(Date.parse(l.read_at))) return null
    issuers.add(l.issuer)
  }
  if (!relied.some((l) => l.issuer === list.issuer && l.read_at === list.read_at)) return null
  const times = relied.map((l) => Date.parse(l.read_at))
  return { oldest: Math.min(...times), newest: Math.max(...times) }
}

/**
 * What a receipt says, as the schema's fields, or a refusal. The rules (each also enforced by the verifier):
 *   A1 only a definite verdict: listed, not_listed or impostor, and never from a stale list (R1);
 *   A2 every list the verdict rests on (readTimesOf) was read no longer than MAX_LIST_AGE_S before issue (R1);
 *   A3 the issuer is one of that chain's, from the closed set (R9);
 *   A4 0 < validity <= MAX_TTL_S (R7);
 *   A5 no zero token, block, list hash or receipt hash (R10).
 * @returns {{ fields, time, expirationTime } | { refused: string }}
 */
export function statementOf (receipt) {
  const r = receipt
  if (!r || r.format !== RECEIPT_FORMAT || !HEX32.test('0x' + r.sha256) || receiptHash(r) !== r.sha256) return { refused: 'malformed' }
  if (!Object.hasOwn(TOKEN_CHAINS, r.chain) || !ADDRESS.test(String(r.address))) return { refused: 'malformed' }
  if (!Object.hasOwn(VERDICTS, r.verdict)) return { refused: 'verdict_not_definite' }
  const list = r.list || {}
  if (list.stale !== false) return { refused: 'list_stale' }
  if (!CHAIN_ISSUERS[r.chain].includes(list.issuer)) return { refused: 'issuer_not_for_chain' }
  const time = secs(r.issued_at)
  const expirationTime = secs(r.valid_until)
  const reads = readTimesOf(r)
  if (!reads) return { refused: 'malformed' }
  const listReadAt = Math.floor(reads.oldest / 1000)
  if (!Number.isFinite(time) || !Number.isFinite(listReadAt)) return { refused: 'malformed' }
  // The age at issue of the oldest list the verdict rests on, in milliseconds, before anything is rounded to the seconds
  // the signed data holds: a list 15 minutes and 1 ms old is past 15 minutes, though both times may floor to seconds
  // 900 apart. And no list it rests on may be read after the receipt was issued.
  const ageMs = Date.parse(r.issued_at) - reads.oldest
  if (!(ageMs <= MAX_LIST_AGE_S * 1000) || !(listReadAt >= time - MAX_LIST_AGE_S)) return { refused: 'list_too_old' }
  if (Date.parse(r.issued_at) - reads.newest < 0 || listReadAt > time) return { refused: 'list_after_issue' }
  if (!Number.isFinite(expirationTime) || !(expirationTime - time > 0 && expirationTime - time <= MAX_TTL_S)) return { refused: 'ttl_out_of_bounds' }
  if (!Number.isSafeInteger(r.checked_block) || r.checked_block <= 0 || !/^[0-9a-f]{64}$/.test(String(list.addresses_sha256)) || /^0+$/.test(list.addresses_sha256) || /^0x0{40}$/.test(r.address)) return { refused: 'zero_field' }
  let engine
  try { engine = shortId(r.rule && r.rule.app_version) } catch (_) { return { refused: 'malformed' } }
  const fields = {
    tokenChainId: String(TOKEN_CHAINS[r.chain]),
    token: r.address,
    verdict: String(VERDICTS[r.verdict]),
    blockNumber: String(r.checked_block),
    issuer: shortId(list.issuer),
    listHash: '0x' + list.addresses_sha256,
    listReadAt: String(listReadAt),
    ruleHash: '0x' + crypto.createHash('sha256').update(String(r.rule.verify), 'utf8').digest('hex'),
    engine,
    receiptHash: '0x' + r.sha256,
    noticeHash: NOTICE_HASH,
  }
  return { fields, time, expirationTime }
}

/** The easscan link: the SDK's compacted package, deflated and base64'd into the URL's fragment (never sent to a server). */
export function easscanUrl (network, sig, attester) {
  const json = JSON.stringify(compact(sig, attester))
  return `${EAS_NETWORKS[network].easscan}/offchain/url/#attestation=${encodeURIComponent(zlib.deflateSync(Buffer.from(json, 'utf8'), { level: 9 }).toString('base64'))}`
}
const compact = (sig, signer) => [
  sig.domain.version, sig.domain.chainId, sig.domain.verifyingContract, sig.signature.r, sig.signature.s, sig.signature.v, signer,
  sig.uid, sig.message.schema, sig.message.recipient === ZERO_ADDRESS ? '0' : sig.message.recipient, Number(sig.message.time),
  Number(sig.message.expirationTime), sig.message.refUID === ZERO32 ? '0' : sig.message.refUID, sig.message.revocable,
  sig.message.data, 0, sig.message.version, sig.message.salt,
]

/**
 * Sign a receipt as an EAS offchain attestation. Throws (with `.reason` from REASONS) when a rule refuses it, and when
 * the key is not the published attester for the network: we never sign with a key a reader cannot check against.
 * @param {{ receipt: object, signer: { address: string, sign: (digest: Buffer) => string }, network: string, salt?: string }} p
 */
export function attestReceipt ({ receipt, signer, network, salt, attesters = EAS_ATTESTERS }) {
  const net = EAS_NETWORKS[network]
  if (!net) throw Object.assign(new Error('not a network attestations are made for'), { reason: 'wrong_network' })
  if (!signer || typeof signer.sign !== 'function' || typeof signer.address !== 'string') throw Object.assign(new Error('no held signer'), { reason: 'unknown_key' })
  const attester = checksumAddress(signer.address)
  const entry = attesters.find((k) => k.network === network && k.address.toLowerCase() === attester.toLowerCase())
  if (!entry || entry.status !== 'active') throw Object.assign(new Error('the key is not the published active attester'), { reason: 'unknown_key' })
  const st = statementOf(receipt)
  if (st.refused) throw Object.assign(new Error('refused: ' + st.refused), { reason: st.refused })
  const message = {
    version: OFFCHAIN_VERSION,
    schema: SCHEMA_UID,
    recipient: ZERO_ADDRESS, // never a buyer's address: the statement is about a token, not about whoever asked
    time: String(st.time),
    expirationTime: String(st.expirationTime),
    revocable: true,
    refUID: ZERO32,
    data: encodeData(st.fields),
    salt: salt || '0x' + crypto.randomBytes(32).toString('hex'),
  }
  const domain = domainOf(network)
  const digest = attestDigest(domain, message)
  // The shared core signs low-s, v 27 or 28: '0x' + r ‖ s ‖ v. EAS's JSON carries the three parts apart.
  const raw = String(signer.sign(digest))
  if (!/^0x[0-9a-f]{130}$/.test(raw)) throw Object.assign(new Error('the signer returned no signature'), { reason: 'bad_signature' })
  const signature = { v: parseInt(raw.slice(130, 132), 16), r: '0x' + raw.slice(2, 66), s: '0x' + raw.slice(66, 130) }
  // Never send what does not verify: the signature must recover the attester it claims.
  if (recoverDigest(digest, raw) !== attester.toLowerCase()) throw Object.assign(new Error('the signer is not the attester'), { reason: 'attester_mismatch' })
  const sig = { version: OFFCHAIN_VERSION, uid: offchainUid(message), domain, primaryType: 'Attest', types: { Attest: ATTEST_TYPES.map((t) => ({ ...t })) }, message, signature }
  return { format: ATTESTATION_FORMAT, network, schema_uid: SCHEMA_UID, attester, notice: NOTICE, how_to_check: HOW_TO_CHECK, sig, easscan_url: easscanUrl(network, sig, attester) }
}

const exactKeys = (o, keys) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k))

/**
 * Check an attestation, offline. The order is fixed, so a worse fault is never hidden by a milder one: shape, then the
 * signature and who made it, then every rule, the receipt it rides in and the caller's expectations, and expiry last.
 * @param {object} att  receipt.attestation
 * @param {{ receipt?: object, now?: number, mode?: 'record'|'current', expectToken?: string, expectChain?: string, attesters?: Array }} o
 * @returns {{ status: number, reason: string, statement?: object }}
 */
export function verifyAttestation (att, o = {}) {
  // Whatever a file holds, the answer is a closed status: a value that makes a check throw is malformed, never a crash.
  try { return verifyChecked(att, o) } catch (_) { return { status: STATUS.invalid, reason: 'malformed' } }
}

function verifyChecked (att, { receipt = null, now = Date.now(), mode = 'record', expectToken = null, expectChain = null, attesters = EAS_ATTESTERS } = {}) {
  const bad = (reason) => ({ status: reason === 'unknown_key' ? STATUS.unknown_key : STATUS.invalid, reason })
  // 0. The verifier's own clock. Not a number (or not after 1970) would make every time comparison below false, and so
  // pass a stale or future-dated statement: that is "could not check", never valid.
  // Every comparison with the clock below is in milliseconds, never rounded: 15 minutes and 1 ms is past 15 minutes.
  const nowMs = Number(now)
  const nowS = Math.floor(nowMs / 1000)
  if (!Number.isSafeInteger(nowS) || nowS <= 0) return { status: STATUS.could_not_check, reason: 'no_clock' }
  // 1. Shape: every object has exactly its keys, every value its one form.
  if (!exactKeys(att, ['format', 'network', 'schema_uid', 'attester', 'notice', 'how_to_check', 'sig', 'easscan_url'])) return bad('malformed')
  if (att.format !== ATTESTATION_FORMAT) return bad('wrong_format')
  // A string first: an object here would be coerced (and could throw) inside the lookup.
  const net = typeof att.network === 'string' && Object.hasOwn(EAS_NETWORKS, att.network) ? EAS_NETWORKS[att.network] : null
  if (!net) return bad('wrong_network')
  const s = att.sig
  if (!exactKeys(s, ['version', 'uid', 'domain', 'primaryType', 'types', 'message', 'signature'])) return bad('malformed')
  if (s.version !== OFFCHAIN_VERSION) return bad('wrong_version')
  const d = s.domain, want = domainOf(att.network)
  if (!exactKeys(d, ['name', 'version', 'chainId', 'verifyingContract']) || Object.keys(want).some((k) => d[k] !== want[k])) return bad('wrong_domain')
  if (s.primaryType !== 'Attest' || !exactKeys(s.types, ['Attest']) || !Array.isArray(s.types.Attest) || s.types.Attest.length !== ATTEST_TYPES.length ||
    !s.types.Attest.every((t, i) => exactKeys(t, ['name', 'type']) && t.name === ATTEST_TYPES[i].name && t.type === ATTEST_TYPES[i].type)) return bad('wrong_types')
  const m = s.message
  if (!exactKeys(m, ATTEST_TYPES.map((t) => t.name)) || m.version !== OFFCHAIN_VERSION || !HEX32.test(m.schema) || !ADDRESS.test(m.recipient) ||
    typeof m.time !== 'string' || !DEC.test(m.time) || typeof m.expirationTime !== 'string' || !DEC.test(m.expirationTime) || typeof m.revocable !== 'boolean' ||
    !HEX32.test(m.refUID) || !HEX32.test(m.salt) || typeof m.data !== 'string' || m.data.length !== DATA_HEX_LENGTH || !/^0x([0-9a-f]{2})*$/.test(m.data)) return bad('malformed')
  if (BigInt(m.time) >= 1n << 64n || BigInt(m.expirationTime) >= 1n << 64n) return bad('malformed')
  if (!HEX32.test(s.uid) || s.uid !== offchainUid(m)) return bad('bad_uid')
  // 2. The signature: one form only (v 27 or 28, r and s in range, s in the lower half), then who signed it. The shared
  // core's recoverDigest refuses every other form; its closed fault maps onto ours.
  const g = s.signature
  if (!exactKeys(g, ['v', 'r', 's']) || (g.v !== 27 && g.v !== 28) || !HEX32.test(g.r) || !HEX32.test(g.s)) return bad('bad_signature')
  let signer
  try {
    signer = recoverDigest(attestDigest(d, m), '0x' + g.r.slice(2) + g.s.slice(2) + g.v.toString(16))
  } catch (e) { return bad(e && e.reason === 'signature_high_s' ? 'high_s' : 'bad_signature') }
  // 3. Is that one of our published keys for this network? Never a key named by the file itself.
  const key = attesters.find((k) => k.network === att.network && k.address.toLowerCase() === signer)
  if (!key) return bad('unknown_key')
  if (typeof att.attester !== 'string' || att.attester.toLowerCase() !== signer) return bad('attester_mismatch')
  // 4. Revoked: every statement by it is invalid, issued before the revocation or after (the standard, §2.3).
  if (key.status === 'revoked') return bad('key_revoked')
  const time = Number(m.time), exp = Number(m.expirationTime)
  if (key.status !== 'active' && key.status !== 'retired') return bad('key_not_active')
  if (key.not_before && time < secs(key.not_before)) return bad('key_not_active')
  if (key.status === 'retired' && !(key.not_after && time <= secs(key.not_after))) return bad('key_not_active')
  // 5. The schema, the notice and every rule, on the signed bytes themselves.
  if (m.schema !== SCHEMA_UID || att.schema_uid !== SCHEMA_UID) return bad('wrong_schema')
  if (att.notice !== NOTICE) return bad('wrong_notice')
  if (att.how_to_check !== HOW_TO_CHECK) return bad('how_to_check')
  if (m.recipient !== ZERO_ADDRESS) return bad('recipient_not_zero')
  if (m.refUID !== ZERO32) return bad('ref_not_zero')
  if (m.revocable !== true) return bad('not_revocable')
  const f = decodeData(m.data)
  if (!f) return bad('not_canonical')
  if (f.noticeHash !== NOTICE_HASH) return bad('wrong_notice')
  const chain = Object.keys(TOKEN_CHAINS).find((c) => String(TOKEN_CHAINS[c]) === f.tokenChainId)
  if (!chain) return bad('malformed')
  const verdict = Object.keys(VERDICTS).find((v) => String(VERDICTS[v]) === f.verdict)
  if (!verdict) return bad('verdict_not_definite')
  const issuer = readShortId(f.issuer)
  if (!issuer || !CHAIN_ISSUERS[chain].includes(issuer)) return bad('issuer_not_for_chain')
  if (!readShortId(f.engine)) return bad('malformed')
  if (f.token === ZERO_ADDRESS || f.blockNumber === '0' || f.listHash === ZERO32 || f.receiptHash === ZERO32 || f.ruleHash === ZERO32) return bad('zero_field')
  if (!(exp - time > 0 && exp - time <= MAX_TTL_S)) return bad('ttl_out_of_bounds')
  const listReadAt = Number(f.listReadAt)
  if (!(listReadAt >= time - MAX_LIST_AGE_S)) return bad('list_too_old')
  // A list read after the statement was issued cannot be the list it was issued from.
  if (listReadAt > time) return bad('list_after_issue')
  // As a record, a clock up to the allowance behind ours is tolerated; asked "now", nothing issued after now is current.
  if (time * 1000 > nowMs + (mode === 'current' ? 0 : MAX_SKEW_S * 1000)) return bad('future_dated')
  if (!String(att.easscan_url).startsWith(`${net.easscan}/offchain/url/#attestation=`) || !easscanMatches(att.easscan_url, s, att.attester)) return bad('easscan_url')
  // 6. The receipt it rides in, when given: the signature covers that receipt's sha256, and the fields agree with it.
  if (receipt) {
    const st = statementOf(receipt)
    // The receipt holds the times to the millisecond: a list past its age there is past it, whatever the seconds say.
    if (st.refused === 'list_too_old' || st.refused === 'list_after_issue') return bad(st.refused)
    if (st.refused || st.time !== time || st.expirationTime !== exp || Object.keys(st.fields).some((k) => st.fields[k] !== f[k])) return bad('receipt_mismatch')
  }
  // 7. What the caller expected: a valid statement about token A shown while buying token B is the likeliest misuse.
  if (expectToken != null && String(expectToken).toLowerCase() !== f.token) return bad('expect_token')
  if (expectChain != null && expectChain !== chain) return bad('expect_chain')
  const statement = { chain, token: f.token, verdict, block: Number(f.blockNumber), issuer, list_sha256: f.listHash.slice(2), list_read_at: Number(f.listReadAt), engine: readShortId(f.engine), receipt_sha256: f.receiptHash.slice(2), issued_at: time, expires_at: exp, attester: checksumAddress(signer), uid: s.uid }
  // 8. Expiry last, and only when asked "can I act on this now?". A record ("did they say this, then?") never expires.
  // "Now" also asks whether the list is still fresh NOW, not only when the statement was issued: a statement issued
  // from a list 14 minutes old is past the list's age a minute later, inside its own five-minute window. The clock
  // allowance is for expiry only, never added to the list's age or the issue time: 15 minutes means 15 minutes.
  if (mode === 'current' && nowMs > (exp + MAX_SKEW_S) * 1000) return { status: STATUS.expired, reason: 'expired', statement }
  // With the receipt beside it, the oldest list the verdict rests on, to the millisecond; without, the signed seconds
  // (the same oldest list, rounded down, so it only ever reads as older, never fresher).
  const listReadMs = receipt ? readTimesOf(receipt).oldest : listReadAt * 1000
  if (mode === 'current' && nowMs - listReadMs > MAX_LIST_AGE_S * 1000) return { status: STATUS.expired, reason: 'list_expired', statement }
  return { status: STATUS.valid, reason: 'ok', statement }
}

/** The package an easscan link carries, or null: the link and what it inflates to are both capped. */
export function readEasscanPackage (url) {
  try {
    if (typeof url !== 'string' || url.length > MAX_EASSCAN_URL) return null
    const frag = decodeURIComponent(url.split('#attestation=')[1] || '')
    return JSON.parse(zlib.inflateSync(Buffer.from(frag, 'base64'), { maxOutputLength: MAX_EASSCAN_JSON }).toString('utf8'))
  } catch (_) { return null }
}

function easscanMatches (url, sig, attester) {
  const got = readEasscanPackage(url)
  return got !== null && JSON.stringify(got) === JSON.stringify(compact(sig, attester))
}

/** The public key file, /.well-known/pos-eas-attesters.json. */
export function attestersDocument () {
  return {
    version: 1,
    format: ATTESTATION_FORMAT,
    networks: Object.fromEntries(Object.entries(EAS_NETWORKS).map(([k, n]) => [k, { chain_id: n.chainId, eas: n.eas, schema_registry: n.schemaRegistry, eas_version: n.easVersion, easscan: n.easscan, testnet: n.testnet }])),
    schema: SCHEMA,
    schema_uid: SCHEMA_UID,
    schema_resolver: SCHEMA_RESOLVER,
    schema_revocable: SCHEMA_REVOCABLE,
    notice: NOTICE,
    notice_keccak256: NOTICE_HASH,
    verdicts: VERDICTS,
    token_chains: TOKEN_CHAINS,
    max_ttl_s: MAX_TTL_S,
    max_list_age_s: MAX_LIST_AGE_S,
    max_skew_s: MAX_SKEW_S,
    keys: EAS_ATTESTERS.map((k) => ({ ...k })),
    how_to_check: HOW_TO_CHECK,
    limits: 'A signature proves we said it, not that it is true. Testnet only: these attestations are signed for Base Sepolia.',
  }
}
