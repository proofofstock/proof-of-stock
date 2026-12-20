// @ts-check
// evm/core/stocks/statement.mjs: the signed statement Proof of Stock sells as a Stamp: what it is, the rules every one
// obeys, how it is signed and how anyone checks it. One module for the signer, the verifier and the tests, so the two
// sides can never read the rules differently.
//
// A statement is EIP-712 typed data. Its JSON mirror carries the enums by name, integers as decimal strings and hex in
// lower case; the signed bytes carry the numbers of evm/core/stocks/signed-enums.mjs.
//
// ⚠ EVERY RULE TWICE. The signer refuses to sign a statement that breaks a rule (signStatement throws), and the verifier
//   rejects a signed statement that breaks one (verifyStatement says 1). So a signer bug, or a stolen key, cannot make a
//   statement that a verifier calls valid while it breaks a rule.
// ⚠ NO DEFINITE VERDICT WITHOUT DEFINITE COVERAGE (R1, R2). listed, not_listed and impostor need every issuer list of
//   the chain read fresh. Anything less is unknown.
// ⚠ NO FOREIGN TEXT. The only strings signed are the fixed NOTICE and our own closed ids. A token's name or symbol lives
//   only inside the free receipt, which is signed by its hash.
// ⚠ A SIGNATURE PROVES WE SAID IT, NOT THAT IT IS TRUE.

import { typedDataDigest, signTypedData, recoverSigner, addressOfKey, toHex, fromHex } from './stamp-eip712.mjs'
import {
  VERDICT_NUM, SIGNED_ACTION_NUM, COVERAGE_NUM, SESSION_NUM, CODE_NUM, CHAIN_ISSUERS, DEFINITE_VERDICTS,
  numOf, pairAllowed, issuersAllowed, coverageComplete,
} from './signed-enums.mjs'

/** @typedef {import('./stamp-eip712.mjs').Field} Field */
/** @typedef {{ issuer: string, listHash: string, readAt: string, stale: boolean }} ListReadJson */
/**
 * @typedef {{ verdict: string, code: string, action: string, token: string, blockNumber: string, blockHash: string,
 *   lists: ListReadJson[], listStale: boolean, coverageVerdict: string, policyHash: string, engine: string,
 *   issuedAt: string, expiresAt: string, keyId: string, requestNonce: string, notice: string }} VerdictJson
 */
/** @typedef {{ premiumBps: string, referenceUsdE6: string, dexUsdE6: string, observedAt: string, pool: string, session: string }} ReadingJson */
/** @typedef {{ verdict: VerdictJson, receiptSha256: string, reading: ReadingJson, hasReading: boolean }} StampJson */
/** @typedef {{ name: string, version: string, chainId: number }} Domain */
/** @typedef {{ pos_statement: number, primaryType: 'Stamp', domain: Domain, message: StampJson, signature: string }} Statement */
/** @typedef {{ keyId: string, status: 'active'|'retired'|'revoked', notBefore: string, notAfter: string|null, revokedAt: string|null }} KeyEntry */
/** @typedef {{ version: number, keys: KeyEntry[], issuedAt: string }} KeySet */
/** @typedef {0|1|2|3|4} Status */

/** The fixed notice, signed inside every statement and compared byte for byte. A new wording is a new domain version. */
export const NOTICE = 'Signed by Proof of Stock: what we answered, not a certification, audit or advice. Verify the token address.'
/** The longest a statement may live: today's answer TTL, never longer than a quote it carries. */
export const MAX_TTL_S = 300
/** The oldest an issuer list may be, at issue, for a definite verdict. */
export const MAX_LIST_AGE_S = 900
/** How far a verifier's clock may differ from ours. */
export const MAX_SKEW_S = 30
/** The JSON mirror's own version. */
export const STATEMENT_VERSION = 1

/** The EIP-712 domain of each kind of statement; chainId is the token's chain. */
export const DOMAINS = Object.freeze({ stamp: Object.freeze({ name: 'Proof of Stock stamp', version: '1' }) })
export const DOMAIN_TYPES = Object.freeze(/** @type {Field[]} */ ([{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }]))

export const TYPES = Object.freeze({
  ListRead: Object.freeze([
    { name: 'issuer', type: 'bytes32' }, { name: 'listHash', type: 'bytes32' }, { name: 'readAt', type: 'uint64' }, { name: 'stale', type: 'bool' },
  ]),
  Verdict: Object.freeze([
    { name: 'verdict', type: 'uint8' }, { name: 'code', type: 'uint16' }, { name: 'action', type: 'uint8' }, { name: 'token', type: 'address' },
    { name: 'blockNumber', type: 'uint64' }, { name: 'blockHash', type: 'bytes32' }, { name: 'lists', type: 'ListRead[]' },
    { name: 'listStale', type: 'bool' }, { name: 'coverageVerdict', type: 'uint8' }, { name: 'policyHash', type: 'bytes32' },
    { name: 'engine', type: 'bytes32' }, { name: 'issuedAt', type: 'uint64' }, { name: 'expiresAt', type: 'uint64' },
    { name: 'keyId', type: 'address' }, { name: 'requestNonce', type: 'bytes32' }, { name: 'notice', type: 'string' },
  ]),
  Reading: Object.freeze([
    { name: 'premiumBps', type: 'int32' }, { name: 'referenceUsdE6', type: 'uint64' }, { name: 'dexUsdE6', type: 'uint64' },
    { name: 'observedAt', type: 'uint64' }, { name: 'pool', type: 'address' }, { name: 'session', type: 'uint8' },
  ]),
  Stamp: Object.freeze([
    { name: 'verdict', type: 'Verdict' }, { name: 'receiptSha256', type: 'bytes32' }, { name: 'reading', type: 'Reading' }, { name: 'hasReading', type: 'bool' },
  ]),
})

/**
 * Why a statement is not valid: one closed list, never free text.
 * shape: malformed, an extra or missing field, an unknown enum name, a value of the wrong form.
 * signature: not 65 bytes, high-s, v outside {27, 28}, or recovers nothing.
 */
export const REASONS = Object.freeze([
  'ok', 'shape', 'signature', 'key_unknown', 'key_revoked', 'key_not_active', 'revoked_unanchored', 'notice', 'key_mismatch',
  'r1_definite_needs_coverage', 'r2_coverage_needs_every_list', 'r3_list_stale', 'r4_r6_pair', 'r7_ttl', 'r9_issuers', 'r10_zero',
  'reading', 'future', 'expect_token', 'expect_chain', 'expect_nonce', 'expired', 'unreachable',
  // Appended 17.12 (outside review): the verifier was called wrongly (no key set, a clock that is not a number, a mode it
  // does not know). Fails closed: never a "valid".
  'bad_call',
])

const ZERO32 = '0x' + '00'.repeat(32)
const ZERO20 = '0x' + '00'.repeat(20)
const DEC = /^(0|[1-9][0-9]*)$/
const SDEC = /^(0|-?[1-9][0-9]*)$/
const H32 = /^0x[0-9a-f]{64}$/
const H20 = /^0x[0-9a-f]{40}$/

/** @param {unknown} o @param {readonly string[]} keys @returns {o is Record<string, unknown>} */
const exactKeys = (o, keys) => !!o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(o, k))
/** @param {Readonly<Record<string, number>>} t @param {unknown} v */
const inEnum = (t, v) => typeof v === 'string' && Object.prototype.hasOwnProperty.call(t, v)
/** @param {unknown} v */
const u64 = (v) => typeof v === 'string' && DEC.test(v) && BigInt(v) < 1n << 64n

/** An issuer id as bytes32: its ASCII, right-padded. @param {string} id */
export function issuerBytes32 (id) {
  const b = new Uint8Array(32)
  for (let i = 0; i < id.length; i++) b[i] = id.charCodeAt(i)
  return toHex(b)
}

/**
 * Whether a JSON mirror has exactly the Stamp's shape: every field, no other, each in its form.
 * @param {unknown} m
 * @returns {m is StampJson}
 */
export function stampShapeOk (m) {
  if (!exactKeys(m, ['verdict', 'receiptSha256', 'reading', 'hasReading'])) return false
  const v = m.verdict, r = m.reading
  if (!exactKeys(v, TYPES.Verdict.map((f) => f.name))) return false
  if (!inEnum(VERDICT_NUM, v.verdict) || !inEnum(CODE_NUM, v.code) || !inEnum(SIGNED_ACTION_NUM, v.action) || !inEnum(COVERAGE_NUM, v.coverageVerdict)) return false
  if (typeof v.token !== 'string' || !H20.test(v.token) || typeof v.keyId !== 'string' || !H20.test(v.keyId)) return false
  for (const k of ['blockHash', 'policyHash', 'engine', 'requestNonce']) if (typeof v[k] !== 'string' || !H32.test(/** @type {string} */ (v[k]))) return false
  if (!u64(v.blockNumber) || !u64(v.issuedAt) || !u64(v.expiresAt)) return false
  if (typeof v.listStale !== 'boolean' || typeof v.notice !== 'string') return false
  if (!Array.isArray(v.lists)) return false
  for (const l of v.lists) {
    if (!exactKeys(l, ['issuer', 'listHash', 'readAt', 'stale'])) return false
    if (typeof l.issuer !== 'string' || !/^[a-z]{1,32}$/.test(l.issuer) || typeof l.listHash !== 'string' || !H32.test(l.listHash) || !u64(l.readAt) || typeof l.stale !== 'boolean') return false
  }
  if (typeof m.receiptSha256 !== 'string' || !H32.test(m.receiptSha256) || typeof m.hasReading !== 'boolean') return false
  if (!exactKeys(r, TYPES.Reading.map((f) => f.name))) return false
  if (typeof r.premiumBps !== 'string' || !SDEC.test(r.premiumBps)) return false
  const p = BigInt(r.premiumBps)
  if (p < -(1n << 31n) || p >= 1n << 31n) return false
  if (!u64(r.referenceUsdE6) || !u64(r.dexUsdE6) || !u64(r.observedAt) || typeof r.pool !== 'string' || !H20.test(r.pool) || !inEnum(SESSION_NUM, r.session)) return false
  return true
}

/**
 * The first rule a Stamp's message breaks, as a reason, or null. The same function serves the signer and the verifier.
 * @param {StampJson} m
 * @param {number} chainId
 * @returns {string | null}
 */
export function stampRuleFault (m, chainId) {
  const v = m.verdict
  const issuedAt = BigInt(v.issuedAt), expiresAt = BigInt(v.expiresAt)
  // R10: nothing zero that names a token or a block.
  if (v.token === ZERO20 || v.blockHash === ZERO32 || BigInt(v.blockNumber) === 0n || m.receiptSha256 === ZERO32) return 'r10_zero'
  // R9: the lists are this chain's issuers, sorted by id, each once.
  if (!issuersAllowed(chainId, v.lists.map((l) => l.issuer))) return 'r9_issuers'
  // R3: listStale is the OR of the lists' own flags.
  if (v.listStale !== v.lists.some((l) => l.stale)) return 'r3_list_stale'
  // R2: definite coverage needs every list the chain's issuers require, each fresh.
  if (v.coverageVerdict === 'definite') {
    // Every issuer list of the chain (coverageComplete, the one place that says so), and none of them stale.
    if (!coverageComplete(chainId, v.lists.map((l) => l.issuer)) || v.lists.some((l) => l.stale)) return 'r2_coverage_needs_every_list'
  }
  // R1: a definite verdict needs definite coverage, no stale list, and every list read recently enough.
  if (/** @type {readonly string[]} */ (DEFINITE_VERDICTS).includes(v.verdict)) {
    if (v.coverageVerdict !== 'definite' || v.listStale || v.lists.some((l) => l.stale || BigInt(l.readAt) + BigInt(MAX_LIST_AGE_S) < issuedAt)) return 'r1_definite_needs_coverage'
  }
  // R3, its other half: a list is never read after the statement that names it (outside review, 17.12).
  if (v.lists.some((l) => BigInt(l.readAt) > issuedAt + BigInt(MAX_SKEW_S))) return 'r3_list_stale'
  // R4 to R6: the verdict, the action and the code go together.
  if (!pairAllowed(v.verdict, v.action, v.code)) return 'r4_r6_pair'
  // R7: a short, positive life.
  if (!(expiresAt > issuedAt && expiresAt - issuedAt <= BigInt(MAX_TTL_S))) return 'r7_ttl'
  // A reading is all zero exactly when there is none, and never from after the statement.
  const r = m.reading
  const zero = r.premiumBps === '0' && r.referenceUsdE6 === '0' && r.dexUsdE6 === '0' && r.observedAt === '0' && r.pool === ZERO20 && r.session === 'unknown'
  if (m.hasReading ? zero || r.pool === ZERO20 || BigInt(r.observedAt) === 0n || BigInt(r.observedAt) > issuedAt || BigInt(r.observedAt) + BigInt(MAX_LIST_AGE_S) < issuedAt : !zero) return 'reading'
  return null
}

/** The reading of a statement with no reading: all zero, session unknown. */
export const NO_READING = Object.freeze(/** @type {ReadingJson} */ ({ premiumBps: '0', referenceUsdE6: '0', dexUsdE6: '0', observedAt: '0', pool: ZERO20, session: 'unknown' }))

/** The typed message of a mirror: enum names to numbers, issuer ids to bytes32. @param {StampJson} m */
function typedStamp (m) {
  const v = m.verdict
  return {
    verdict: {
      ...v,
      verdict: numOf(VERDICT_NUM, v.verdict), code: numOf(CODE_NUM, v.code), action: numOf(SIGNED_ACTION_NUM, v.action),
      coverageVerdict: numOf(COVERAGE_NUM, v.coverageVerdict),
      lists: v.lists.map((l) => ({ ...l, issuer: issuerBytes32(l.issuer) })),
    },
    receiptSha256: m.receiptSha256,
    reading: { ...m.reading, session: numOf(SESSION_NUM, m.reading.session) },
    hasReading: m.hasReading,
  }
}

/**
 * The digest a Stamp's signature is over.
 * @param {number} chainId
 * @param {StampJson} m
 * @returns {Uint8Array}
 */
export function stampDigest (chainId, m) {
  return typedDataDigest(stampTypedData(chainId, m))
}
/** The typed data of a Stamp, as EIP-712 hashes it. @param {number} chainId @param {StampJson} m */
function stampTypedData (chainId, m) {
  return { domainTypes: DOMAIN_TYPES, domain: { ...DOMAINS.stamp, chainId }, types: TYPES, primaryType: 'Stamp', message: typedStamp(m) }
}

/** The chains a statement may be about. */
export const CHAIN_IDS = Object.freeze(Object.keys(CHAIN_ISSUERS).map(Number))

/**
 * Sign a Stamp. The key's address and the notice are set here; every rule is checked first, and a statement that
 * breaks one is refused with its reason (an Error whose message is the reason).
 * @param {{ chainId: number, message: Omit<StampJson, 'verdict'> & { verdict: Omit<VerdictJson, 'keyId'|'notice'> } }} req
 * @param {Uint8Array} sk
 * @returns {Statement}
 */
export function signStamp (req, sk) {
  // Every refusal is one of REASONS, never a library's own text (outside review, 17.12).
  /** @type {string | null} */
  let refusal = null
  try {
    const { chainId, message } = req
    if (!CHAIN_IDS.includes(chainId)) { refusal = 'r9_issuers'; throw new Error(refusal) }
    if (!message || typeof message !== 'object' || !message.verdict || typeof message.verdict !== 'object') { refusal = 'shape'; throw new Error(refusal) }
    /** @type {StampJson} */
    const m = { ...message, verdict: { ...message.verdict, keyId: addressOfKey(sk), notice: NOTICE } }
    if (!stampShapeOk(m)) { refusal = 'shape'; throw new Error(refusal) }
    refusal = stampRuleFault(m, chainId)
    if (refusal) throw new Error(refusal)
    return { pos_statement: STATEMENT_VERSION, primaryType: 'Stamp', domain: { ...DOMAINS.stamp, chainId }, message: m, signature: signTypedData(stampTypedData(chainId, m), sk) }
  } catch (_) {
    throw new Error(refusal && REASONS.includes(refusal) ? refusal : 'shape')
  }
}

/** @param {string} iso @returns {number} unix seconds, or NaN */
const unix = (iso) => (typeof iso === 'string' ? Math.floor(Date.parse(iso) / 1000) : NaN)

/**
 * Check a signed statement. The order is fixed, so a worse fault is never hidden by a milder one: shape, signature,
 * key known (else 3), key state, notice and rules and expectations, then expiry.
 *
 * mode 'current' asks "can I act on this now?": it expires (2) after expiresAt + MAX_SKEW_S, and a revoked key fails.
 * mode 'record' asks "did Proof of Stock say this, then?": it never expires, and a key revoked since stays good only for
 * a statement proven in a manifest anchored before the revocation (anchoredBefore), else revoked_unanchored.
 *
 * @param {unknown} st
 * @param {{ keys: KeySet, now: number, mode?: 'current'|'record', expect?: { token?: string, chainId?: number, nonce?: string },
 *   anchoredBefore?: (digestHex: string, revokedAtUnix: number) => boolean }} opts
 * @returns {{ status: Status, reason: string }}
 */
export function verifyStatement (st, opts) {
  /** @param {Status} status @param {string} reason */
  const out = (status, reason) => ({ status, reason })
  // The call itself first: a clock that is not a number would make every comparison false, so every statement valid;
  // a mode it does not know would skip expiry. Either is refused, never a "valid" (outside review, 17.12).
  if (!opts || typeof opts !== 'object') return out(1, 'bad_call')
  const { keys, now, mode = 'current', anchoredBefore } = opts
  const expect = opts.expect == null ? {} : opts.expect
  if (!Number.isSafeInteger(now) || now <= 0 || (mode !== 'current' && mode !== 'record') || typeof expect !== 'object') return out(1, 'bad_call')
  if (anchoredBefore !== undefined && typeof anchoredBefore !== 'function') return out(1, 'bad_call')
  // 1. Shape: the envelope, the domain, the message.
  if (!exactKeys(st, ['pos_statement', 'primaryType', 'domain', 'message', 'signature'])) return out(1, 'shape')
  if (st.pos_statement !== STATEMENT_VERSION || st.primaryType !== 'Stamp' || typeof st.signature !== 'string') return out(1, 'shape')
  const d = st.domain
  if (!exactKeys(d, ['name', 'version', 'chainId']) || d.name !== DOMAINS.stamp.name || d.version !== DOMAINS.stamp.version || typeof d.chainId !== 'number' || !CHAIN_IDS.includes(d.chainId)) return out(1, 'shape')
  const m = st.message
  if (!stampShapeOk(m)) return out(1, 'shape')
  const chainId = d.chainId
  // 2. Who signed it. A verifier never throws on what it is handed: a message the typed encoder refuses is malformed.
  let digest
  try { digest = stampDigest(chainId, m) } catch { return out(1, 'shape') }
  const signer = recoverSigner(digest, st.signature)
  if (!signer) return out(1, 'signature')
  // 3. A key we publish?
  const key = keys && Array.isArray(keys.keys) ? keys.keys.find((k) => k && k.keyId === signer) : undefined
  if (!key) return out(3, 'key_unknown')
  // 4. The key's state at issue, and now.
  const issuedAt = Number(m.verdict.issuedAt), expiresAt = Number(m.verdict.expiresAt)
  if (key.status === 'revoked') {
    if (mode !== 'record') return out(1, 'key_revoked')
    const at = unix(String(key.revokedAt))
    let anchored = false
    try { anchored = Boolean(anchoredBefore && anchoredBefore(toHex(digest), at)) } catch (_) { anchored = false }
    if (!Number.isFinite(at) || issuedAt >= at || !anchored) return out(1, 'revoked_unanchored')
  } else if (key.status !== 'active' && key.status !== 'retired') return out(1, 'key_not_active')
  const nb = unix(key.notBefore), na = key.notAfter == null ? Infinity : unix(key.notAfter)
  if (!Number.isFinite(nb) || issuedAt < nb || !(issuedAt <= na)) return out(1, 'key_not_active')
  // 5. The notice, the key named inside, every rule, the caller's expectations.
  if (m.verdict.notice !== NOTICE) return out(1, 'notice')
  if (m.verdict.keyId !== signer) return out(1, 'key_mismatch')
  const fault = stampRuleFault(m, chainId)
  if (fault) return out(1, fault)
  if (issuedAt > now + MAX_SKEW_S) return out(1, 'future')
  if (expect.token !== undefined && String(expect.token).toLowerCase() !== m.verdict.token) return out(1, 'expect_token')
  if (expect.chainId !== undefined && expect.chainId !== chainId) return out(1, 'expect_chain')
  if (expect.nonce !== undefined && String(expect.nonce).toLowerCase() !== m.verdict.requestNonce) return out(1, 'expect_nonce')
  // 6. Expiry, for an answer to act on now. A record does not expire.
  if (mode === 'current' && now > expiresAt + MAX_SKEW_S) return out(2, 'expired')
  return out(0, 'ok')
}

/** The digest of a statement, as hex: what the transparency log and the stamp's link are keyed by. @param {Statement} st */
export const statementDigestHex = (st) => toHex(stampDigest(st.domain.chainId, st.message))

/**
 * Whether a published key set has its exact shape: version 1, an ISO issue time, and keys each with a lower-case address,
 * a closed status, an ISO notBefore, notAfter null or ISO, revokedAt set exactly when revoked, each address once.
 * @param {unknown} ks
 * @returns {ks is KeySet}
 */
export function keySetShapeOk (ks) {
  const isoOk = (/** @type {unknown} */ v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(v) && Number.isFinite(Date.parse(v))
  if (!exactKeys(ks, ['version', 'issuedAt', 'keys']) || ks.version !== 1 || !isoOk(ks.issuedAt) || !Array.isArray(ks.keys)) return false
  const seen = new Set()
  for (const k of ks.keys) {
    if (!exactKeys(k, ['keyId', 'status', 'notBefore', 'notAfter', 'revokedAt'])) return false
    if (typeof k.keyId !== 'string' || !H20.test(k.keyId) || k.keyId === ZERO20 || seen.has(k.keyId)) return false
    seen.add(k.keyId)
    if (!['active', 'retired', 'revoked'].includes(/** @type {string} */ (k.status)) || !isoOk(k.notBefore)) return false
    if (!(k.notAfter === null || isoOk(k.notAfter)) || (k.status === 'retired') !== (k.notAfter !== null)) return false
    if ((k.status === 'revoked') !== (k.revokedAt !== null) || !(k.revokedAt === null || isoOk(k.revokedAt))) return false
  }
  return true
}

/** For tests and tools: bytes of a hex private key. @param {string} h */
export const keyBytes = (h) => fromHex(h)
