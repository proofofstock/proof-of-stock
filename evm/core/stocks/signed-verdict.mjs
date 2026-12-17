// evm/core/stocks/signed-verdict.mjs: a signed verdict, built, signed and verified. The standard is
// docs/reference/signed-verdicts.md; this module is the one place its types, enums, notice and rules live.
//
// A signed verdict is a short statement, signed by a Proof of Stock key, that on a named chain, at a named block, a named
// token got a named verdict against named issuer lists, under a named policy and engine, valid until a named time.
//
// ⚠ A SIGNATURE PROVES WE SAID IT, NOT THAT IT IS TRUE. It is never a certification, an audit or advice; the fixed
//   NOTICE says so inside the signed bytes, and a statement without that exact line is invalid.
//
// ⚠ EVERY RULE IS ENFORCED TWICE. signVerdict refuses to sign a statement that breaks a rule, and verifyVerdict rejects
//   a signed statement that breaks one, so a signer bug or a stolen key cannot make a "valid" statement that breaks a
//   rule. Both call ruleFault; the tests sign rule-breaking statements with the raw test key to prove the verifier
//   rejects them on its own.
//
// ⚠ NO TEXT OF ANYONE ELSE'S IS SIGNED. No name, symbol, label, URL or reason prose: the only strings are the fixed
//   notice and the issuer ids, both from closed sets.
//
// Encoding: EIP-712 (evm/core/stocks/eip712.mjs), secp256k1, low-s only. The JSON mirror is never trusted on its own: a
// verifier re-encodes it to EIP-712 and checks the signature over that.
import { typedDataDigest, recoverDigest, keccak256, SIGNATURE_FAULTS } from './eip712.mjs'
import { ACTIONS, ACTION_OF, DECISION_CODES } from './answer-codes.mjs'

export const FORMAT_VERSION = 1
export const DOMAIN_NAME = 'Proof of Stock verdict'
export const DOMAIN_VERSION = '1'
/** The domain's chainId is the TOKEN's chain: a statement for one chain fails its signature on the other. */
export const CHAIN_IDS = Object.freeze({ base: 8453, robinhood: 4663 })
export const CHAIN_OF_ID = Object.freeze(Object.fromEntries(Object.entries(CHAIN_IDS).map(([c, id]) => [id, c])))

export const NOTICE = 'Signed by Proof of Stock: what we answered, not a certification, audit or advice. Verify the token address.'

/** Design values, set before launch and not from any run. */
export const MAX_TTL_S = 300
export const MAX_SKEW_S = 30
export const MAX_KEYSET_CACHE_S = 600
/**
 * How old a list read may be for a definite verdict, per issuer: each list's own freshness bound. The primary lists are
 * read every 5 minutes and fresh for 15 (REGISTRY_FRESH_S); a co-issuer list is fresh for an hour after its last full
 * read or, for Dinari, its last change check (evm/core/stocks/issuers.mjs). readAt is that last confirmation.
 */
export const MAX_LIST_AGE_S = Object.freeze({ coinbase: 900, robinhood: 900, dinari: 3600, ondo: 3600 })
/** Every list a chain's definite coverage needs (the primary issuer and every co-issuer), sorted by id. */
export const REQUIRED_LISTS = Object.freeze({ base: Object.freeze(['coinbase', 'dinari']), robinhood: Object.freeze(['ondo', 'robinhood']) })

// ---- closed enums. Numbers are APPEND-ONLY: never renumbered or reused; a retired value stays reserved. ----

export const VERDICTS = Object.freeze({ listed: 1, not_listed: 2, impostor: 3, unknown: 4 })
export const DEFINITE_VERDICTS = Object.freeze(['listed', 'not_listed', 'impostor'])
export const COVERAGE = Object.freeze({ definite: 1, none: 2 })
/** `action`: answer-codes.mjs ACTIONS, numbered. */
export const ACTION_NUMBERS = Object.freeze({ buy_ok: 1, do_not_buy: 2, ask_again_later: 3, do_not_pay_again: 4, buy_pass: 5, fix_arguments: 6, check_before_buy: 7, ask_human: 8 })
/** `code`: the decision codes of answer-codes.mjs that a statement may carry, numbered. */
export const CODE_NUMBERS = Object.freeze({ issuer_listed: 1, issuer_listed_off_hours: 2, list_stale: 3, imitates: 4, not_listed: 5, cannot_tell: 6, buy_allowed: 7, buy_denied: 8, buy_unknown: 9, buy_unverified: 10 })
/** Decision codes never signed: a search's name match and a bare simulation decide nothing about one token. */
export const UNSIGNED_CODES = Object.freeze(['name_match', 'simulation_only'])
/** R6: the verdicts each code may appear with. Its action is always ACTION_OF[code]. */
export const CODE_VERDICTS = Object.freeze({
  issuer_listed: Object.freeze(['listed']), issuer_listed_off_hours: Object.freeze(['listed']),
  list_stale: Object.freeze(['unknown']), cannot_tell: Object.freeze(['unknown']),
  imitates: Object.freeze(['impostor']), not_listed: Object.freeze(['not_listed']),
  buy_allowed: Object.freeze(['listed']), buy_denied: Object.freeze(['listed', 'not_listed', 'impostor']),
  buy_unknown: Object.freeze(['listed', 'unknown']), buy_unverified: Object.freeze(['listed', 'unknown']),
})
for (const c of Object.keys(CODE_NUMBERS)) if (!CODE_VERDICTS[c] || !ACTION_OF[c]) throw new Error(`decision code ${c} has no verdicts or no action`)
/** Short issuer ids, right-padded ASCII in bytes32. */
export const ISSUER_IDS = Object.freeze(['coinbase', 'dinari', 'ondo', 'robinhood'])

const nameOf = (table, n) => Object.keys(table).find((k) => table[k] === n)
for (const a of ACTIONS) if (!ACTION_NUMBERS[a]) throw new Error(`action ${a} has no number`)
for (const c of DECISION_CODES) if (!CODE_NUMBERS[c] && !UNSIGNED_CODES.includes(c)) throw new Error(`decision code ${c} has no number`)

// ---- types ----

export const TYPES = Object.freeze({
  Verdict: Object.freeze([
    { name: 'verdict', type: 'uint8' }, { name: 'code', type: 'uint16' }, { name: 'action', type: 'uint8' },
    { name: 'token', type: 'address' }, { name: 'blockNumber', type: 'uint64' }, { name: 'blockHash', type: 'bytes32' },
    { name: 'lists', type: 'ListRead[]' }, { name: 'listStale', type: 'bool' }, { name: 'coverageVerdict', type: 'uint8' },
    { name: 'policyHash', type: 'bytes32' }, { name: 'engine', type: 'bytes32' }, { name: 'issuedAt', type: 'uint64' },
    { name: 'expiresAt', type: 'uint64' }, { name: 'keyId', type: 'address' }, { name: 'requestNonce', type: 'bytes32' },
    { name: 'notice', type: 'string' },
  ].map(Object.freeze)),
  ListRead: Object.freeze([
    { name: 'issuer', type: 'bytes32' }, { name: 'listHash', type: 'bytes32' }, { name: 'readAt', type: 'uint64' }, { name: 'stale', type: 'bool' },
  ].map(Object.freeze)),
})
const MESSAGE_KEYS = TYPES.Verdict.map((f) => f.name)
const LIST_KEYS = TYPES.ListRead.map((f) => f.name)
const STATEMENT_KEYS = ['pos_verdict', 'domain', 'message', 'signature']
const DOMAIN_KEYS = ['name', 'version', 'chainId']

export const ZERO32 = '0x' + '0'.repeat(64)
const ZERO_ADDRESS = '0x' + '0'.repeat(40)
const UINT64_MAX = (1n << 64n) - 1n

export const domainOf = (chain) => ({ name: DOMAIN_NAME, version: DOMAIN_VERSION, chainId: CHAIN_IDS[chain] })
export const issuerBytes32 = (id) => '0x' + Buffer.concat([Buffer.from(id, 'ascii'), Buffer.alloc(32 - id.length)]).toString('hex')

/** Why a statement is refused (signer) or rejected (verifier), closed. Never free text. */
export const REASONS = Object.freeze([
  'ok', 'malformed', 'extra_field', 'missing_field', 'unknown_enum', 'bad_domain', ...SIGNATURE_FAULTS,
  'unknown_key', 'key_revoked', 'key_retired', 'key_not_active', 'keyset_invalid',
  'notice', 'R1_definite_without_coverage', 'R2_coverage', 'R3_list_stale', 'R4_allow_needs_listed', 'R5_unknown_action',
  'R6_code', 'R7_ttl', 'R8_key_id', 'R9_lists', 'R10_values', 'future_dated', 'expect_token', 'expect_chain', 'expired',
  'expect_nonce', 'expect_policy', 'expect_buy_ok', 'test_stage',
  // the signer's own refusals, before any statement exists
  'coverage_not_definite', 'code_not_signed', 'no_block', 'key_mismatch',
  // the site's: a statement was asked for and this server does not sign now
  'signing_off',
])
export const EXIT = Object.freeze({ valid: 0, invalid: 1, expired: 2, unknown_key: 3 })

const fault = (reason) => Object.assign(new Error(reason), { reason })

// ---- the JSON mirror, read strictly ----

const DEC = /^(0|[1-9][0-9]*)$/
const HEX32 = /^0x[0-9a-f]{64}$/
const ADDR = /^0x[0-9a-f]{40}$/
const exactKeys = (o, keys) => {
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw fault('malformed')
  const ks = Object.keys(o)
  if (ks.some((k) => !keys.includes(k))) throw fault('extra_field')
  if (keys.some((k) => !Object.hasOwn(o, k))) throw fault('missing_field')
}
const u64 = (s) => { if (typeof s !== 'string' || s.length > 20 || !DEC.test(s) || BigInt(s) > UINT64_MAX) throw fault('malformed'); return BigInt(s) }
const hex32 = (s) => { if (typeof s !== 'string' || !HEX32.test(s)) throw fault('malformed'); return s }
const addr = (s) => { if (typeof s !== 'string' || !ADDR.test(s)) throw fault('malformed'); return s }
const bool = (b) => { if (typeof b !== 'boolean') throw fault('malformed'); return b }
const enumOf = (table, name) => { if (typeof name !== 'string' || !Object.hasOwn(table, name)) throw fault('unknown_enum'); return table[name] }

/**
 * The mirror's message as EIP-712 values, after a strict read: exact keys, decimal strings for integers, lower-case hex,
 * enums by name. An unknown name is 'unknown_enum', never a default.
 */
export function typedMessageOf (m) {
  exactKeys(m, MESSAGE_KEYS)
  if (!Array.isArray(m.lists)) throw fault('malformed')
  const lists = m.lists.map((l) => {
    exactKeys(l, LIST_KEYS)
    if (typeof l.issuer !== 'string' || !ISSUER_IDS.includes(l.issuer)) throw fault('unknown_enum')
    return { issuer: issuerBytes32(l.issuer), listHash: hex32(l.listHash), readAt: u64(l.readAt), stale: bool(l.stale) }
  })
  if (typeof m.notice !== 'string') throw fault('malformed')
  return {
    verdict: enumOf(VERDICTS, m.verdict), code: enumOf(CODE_NUMBERS, m.code), action: enumOf(ACTION_NUMBERS, m.action),
    token: addr(m.token), blockNumber: u64(m.blockNumber), blockHash: hex32(m.blockHash), lists, listStale: bool(m.listStale),
    coverageVerdict: enumOf(COVERAGE, m.coverageVerdict), policyHash: hex32(m.policyHash), engine: hex32(m.engine),
    issuedAt: u64(m.issuedAt), expiresAt: u64(m.expiresAt), keyId: addr(m.keyId), requestNonce: hex32(m.requestNonce), notice: m.notice,
  }
}

/** The domain of a mirror, strictly: exact keys, our name and version, a chainId we sign for. Returns the chain. */
export function chainOfDomain (d) {
  exactKeys(d, DOMAIN_KEYS)
  if (d.name !== DOMAIN_NAME || d.version !== DOMAIN_VERSION || !Number.isSafeInteger(d.chainId) || !CHAIN_OF_ID[d.chainId]) throw fault('bad_domain')
  return CHAIN_OF_ID[d.chainId]
}

/** The 32 bytes a statement's signature is over. */
export const digestOf = (chain, mirrorMessage) => typedDataDigest({ domain: domainOf(chain), types: TYPES, primaryType: 'Verdict', message: typedMessageOf(mirrorMessage) })

// ---- the rules (signer and verifier) ----

/**
 * The first rule a mirror message breaks on `chain`, or null. Pure: the same function backs the signer's refusal and the
 * verifier's rejection. R8's signature half (keyId = the recovered signer, low-s) is checked where the signature is.
 */
export function ruleFault (chain, m) {
  if (m.notice !== NOTICE) return 'notice'
  const issuedAt = Number(m.issuedAt), expiresAt = Number(m.expiresAt)
  const definite = DEFINITE_VERDICTS.includes(m.verdict)
  // R10: nothing zero where a value is required, and no list read after the statement was issued.
  if (m.token === ZERO_ADDRESS || m.blockHash === ZERO32 || m.blockNumber === '0' || m.keyId === ZERO_ADDRESS) return 'R10_values'
  if (m.lists.some((l) => Number(l.readAt) > issuedAt + MAX_SKEW_S)) return 'R10_values'
  // R9: lists sorted by issuer id, no duplicates, ids from the chain's own set.
  const ids = m.lists.map((l) => l.issuer)
  if (ids.some((id, i) => i > 0 && !(ids[i - 1] < id)) || ids.some((id) => !REQUIRED_LISTS[chain].includes(id))) return 'R9_lists'
  // R3: listStale is the OR of the lists' own stale.
  if (m.listStale !== m.lists.some((l) => l.stale)) return 'R3_list_stale'
  // R2: definite coverage needs every list the chain requires, present and not stale.
  if (m.coverageVerdict === 'definite' && (m.lists.length === 0 || REQUIRED_LISTS[chain].some((id) => !m.lists.some((l) => l.issuer === id && !l.stale)))) return 'R2_coverage'
  // R1: a definite verdict only with definite coverage, nothing stale, every list read within its own bound.
  if (definite && (m.coverageVerdict !== 'definite' || m.listStale || m.lists.some((l) => l.stale || Number(l.readAt) < issuedAt - MAX_LIST_AGE_S[l.issuer]))) return 'R1_definite_without_coverage'
  // R4: buy_ok only for a listed token.
  if (m.action === 'buy_ok' && m.verdict !== 'listed') return 'R4_allow_needs_listed'
  // R5: no verdict is never "buy" and never a definite "do not buy".
  if (m.verdict === 'unknown' && (m.action === 'buy_ok' || m.action === 'do_not_buy')) return 'R5_unknown_action'
  // R6: the code's own action, and a verdict the code may appear with.
  if (ACTION_OF[m.code] !== m.action || !CODE_VERDICTS[m.code]?.includes(m.verdict)) return 'R6_code'
  // R7: a short, positive life.
  if (!(expiresAt > issuedAt) || expiresAt - issuedAt > MAX_TTL_S) return 'R7_ttl'
  return null
}

// ---- signing ----

/** keccak256 of a policy in its canonical form (keys sorted, numbers as shortest decimal strings, absent omitted). */
export function canonicalPolicy (v) {
  if (v === null) return 'null'
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw new Error('a policy number must be finite'); return JSON.stringify(String(v)) }
  if (typeof v === 'boolean') return String(v)
  if (typeof v === 'string') return JSON.stringify(v)
  if (Array.isArray(v)) return '[' + v.map(canonicalPolicy).join(',') + ']'
  if (typeof v === 'object') return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + canonicalPolicy(v[k])).join(',') + '}'
  throw new Error('a policy holds only objects, arrays, strings, finite numbers, booleans and null')
}
export const policyHashOf = (policy) => policy == null ? ZERO32 : '0x' + keccak256(Buffer.from(canonicalPolicy(policy), 'utf8')).toString('hex')

/** A git commit (40 hex) left-aligned in bytes32, or zero when the build names none. */
export const engineOf = (sha) => typeof sha === 'string' && /^[0-9a-f]{40}$/.test(sha) ? '0x' + sha + '0'.repeat(24) : ZERO32

/**
 * The verdict a statement carries, from an answer's identity and coverage. A definite verdict without definite coverage
 * becomes 'unknown' (§2.4); the code must then allow 'unknown', or nothing is signed.
 */
export function verdictOf ({ listed, impostor }) {
  if (listed === true) return 'listed'
  if (listed === false) return impostor ? 'impostor' : 'not_listed'
  return 'unknown'
}

/**
 * Build the mirror message of a statement, or { refused: reason } when it cannot be signed honestly. Pure.
 * @param {object} o
 * @param {string} o.chain                 base | robinhood
 * @param {string} o.code                  the answer's decision code (answer-codes.mjs)
 * @param {'listed'|'not_listed'|'impostor'|'unknown'} o.identity   what the lists said about the token
 * @param {boolean} o.answerDefinite       the answer's own coverage_verdict === 'definite' and not list_stale
 * @param {string} o.token                 0x address, any case
 * @param {number|null} o.blockNumber
 * @param {string|null} o.blockHash
 * @param {Array<{issuer, listHash, readAtMs, stale}>} o.lists   every list read for the chain (missing ones left out)
 * @param {string} [o.policyHash]
 * @param {string} [o.engine]
 * @param {number} o.nowMs
 * @param {number} [o.ttlS]
 * @param {string} o.keyId
 * @param {string|null} [o.requestNonce]
 */
export function buildMessage ({ chain, code, identity, answerDefinite, token, blockNumber, blockHash, lists, policyHash = ZERO32, engine = ZERO32, nowMs, ttlS = MAX_TTL_S, keyId, requestNonce = null }) {
  if (typeof chain !== 'string' || !Object.hasOwn(CHAIN_IDS, chain)) return { refused: 'bad_domain' }
  if (!Object.hasOwn(CODE_NUMBERS, code)) return { refused: 'code_not_signed' }
  if (!Number.isSafeInteger(blockNumber) || blockNumber <= 0 || typeof blockHash !== 'string' || !HEX32.test(blockHash.toLowerCase())) return { refused: 'no_block' }
  const issuedAt = Math.floor(nowMs / 1000)
  const reads = [...lists].filter((l) => l && ISSUER_IDS.includes(l.issuer)).sort((a, b) => (a.issuer < b.issuer ? -1 : 1)).map((l) => ({
    issuer: l.issuer, listHash: String(l.listHash).toLowerCase(), readAt: String(Math.floor(l.readAtMs / 1000)), stale: l.stale !== false,
  }))
  const listStale = reads.some((l) => l.stale)
  const coverageOk = answerDefinite === true && !listStale && REQUIRED_LISTS[chain].every((id) => reads.some((l) => l.issuer === id)) &&
    reads.every((l) => Number(l.readAt) >= issuedAt - MAX_LIST_AGE_S[l.issuer])
  const verdict = coverageOk ? identity : 'unknown'
  if (!CODE_VERDICTS[code].includes(verdict)) return { refused: DEFINITE_VERDICTS.includes(identity) && !coverageOk ? 'coverage_not_definite' : 'R6_code' }
  return {
    message: {
      verdict, code, action: ACTION_OF[code], token: String(token).toLowerCase(), blockNumber: String(blockNumber), blockHash: blockHash.toLowerCase(),
      lists: reads, listStale, coverageVerdict: coverageOk ? 'definite' : 'none', policyHash: String(policyHash).toLowerCase(), engine: String(engine).toLowerCase(),
      issuedAt: String(issuedAt), expiresAt: String(issuedAt + Math.min(ttlS, MAX_TTL_S)), keyId: String(keyId).toLowerCase(),
      requestNonce: requestNonce == null ? ZERO32 : String(requestNonce).toLowerCase(), notice: NOTICE,
    },
  }
}

/**
 * Sign a mirror message with a held key (verdict-key.mjs). Throws an Error with a closed `.reason` and signs nothing
 * when the message breaks a rule or names another key. The statement returned has been verified once before return.
 */
export function signVerdict (chain, message, key) {
  if (!key || typeof key.sign !== 'function' || !ADDR.test(key.address)) throw fault('key_mismatch')
  if (typeof chain !== 'string' || !Object.hasOwn(CHAIN_IDS, chain)) throw fault('bad_domain')
  typedMessageOf(message)
  if (message.keyId !== key.address) throw fault('key_mismatch')
  const broken = ruleFault(chain, message)
  if (broken) throw fault(broken)
  const digest = digestOf(chain, message)
  const signature = key.sign(digest)
  if (recoverDigest(digest, signature) !== key.address) throw fault('R8_key_id')
  return { pos_verdict: FORMAT_VERSION, domain: domainOf(chain), message: JSON.parse(JSON.stringify(message)), signature }
}

// ---- the key set ----

const KEY_STATUS = ['active', 'retired', 'revoked']
/**
 * A key file, read strictly: { version: 1, stage, keys: [{ keyId, status, notBefore, notAfter, revokedAt }], issuedAt }.
 * Times are decimal unix seconds as strings (null where none). Throws 'keyset_invalid'.
 */
export function readKeySet (k) {
  try {
    exactKeys(k, ['version', 'stage', 'keys', 'issuedAt'])
    if (k.version !== 1 || !['test', 'production'].includes(k.stage) || !Array.isArray(k.keys)) throw fault('malformed')
    u64(k.issuedAt)
    const seen = new Set()
    const keys = k.keys.map((e) => {
      exactKeys(e, ['keyId', 'status', 'notBefore', 'notAfter', 'revokedAt'])
      addr(e.keyId)
      if (seen.has(e.keyId) || !KEY_STATUS.includes(e.status)) throw fault('malformed')
      seen.add(e.keyId)
      const nb = u64(e.notBefore), na = e.notAfter === null ? null : u64(e.notAfter), rv = e.revokedAt === null ? null : u64(e.revokedAt)
      if ((e.status === 'revoked') !== (rv !== null) || (e.status === 'retired' && na === null)) throw fault('malformed')
      return { keyId: e.keyId, status: e.status, notBefore: nb, notAfter: na, revokedAt: rv }
    })
    return { stage: k.stage, keys }
  } catch (_) { throw fault('keyset_invalid') }
}

/**
 * The golden vectors' key (evm/core/stocks/verdict-vectors.json): keccak256 of this seed, published so anyone can check
 * the format. Anyone can sign with it, so the site refuses to serve or sign with it (apps/signed-verdicts.mjs).
 */
export const PUBLISHED_TEST_KEY = Object.freeze({ seed: 'Proof of Stock verdict TEST-ONLY key, published, never for real use', address: '0x83155a2dad2d712a7e8bc31481b2adb57ca0aeec' })

/** A key file naming one active key, for the well-known URL. */
export const keySetFor = ({ address, stage, notBeforeS, nowS }) => ({ version: 1, stage, keys: [{ keyId: address, status: 'active', notBefore: String(notBeforeS), notAfter: null, revokedAt: null }], issuedAt: String(nowS) })

// ---- verification ----

/**
 * Verify a statement. Order fixed, so a worse fault is never hidden by a milder one: (1) parse and shape, (2) recover the
 * signer, (3) key known (else unknown_key), (4) key revoked or out of its window, (5) notice, rules R1 to R10, issued in
 * the future, expectations, (6) expiry. An invalid statement is invalid even when also expired.
 * @param {object} statement   the JSON mirror with its signature
 * @param {object} o
 * @param {object} o.keys      a key file (readKeySet's input)
 * @param {number} o.nowS      unix seconds
 * @param {string} [o.expectToken]
 * @param {string} [o.expectChain]
 * @param {string} [o.expectNonce]       the requestNonce the caller sent (bytes32 hex): binds the statement to one request
 * @param {string} [o.expectPolicyHash]  the policyHash of the caller's own policy (policyHashOf)
 * @param {boolean} [o.expectBuyOk]      only a statement whose action is buy_ok is valid
 * @param {boolean} [o.allowTestStage]   a key file of stage "test" is trusted only when this is true. Its keys are not
 *                                       ours to vouch for (the golden-vector key is public), so by default a statement
 *                                       signed by one is unknown_key with reason test_stage.
 * @returns {{ status: 'valid'|'invalid'|'expired'|'unknown_key', exit: number, reason: string, signer: string|null, chain: string|null, stage: string|null }}
 */
export function verifyVerdict (statement, { keys, nowS, expectToken = null, expectChain = null, expectNonce = null, expectPolicyHash = null, expectBuyOk = false, allowTestStage = false }) {
  if (!Number.isSafeInteger(nowS) || nowS < 0) throw new TypeError('nowS must be whole unix seconds')
  let set
  const out = (status, reason, extra = {}) => ({ status, exit: EXIT[status], reason, signer: null, chain: null, stage: set ? set.stage : null, ...extra })
  try { set = readKeySet(keys) } catch (e) { return out('invalid', 'keyset_invalid') }
  // (1) shape
  let chain
  try {
    exactKeys(statement, STATEMENT_KEYS)
    if (statement.pos_verdict !== FORMAT_VERSION) throw fault('malformed')
    chain = chainOfDomain(statement.domain)
    typedMessageOf(statement.message)
  } catch (e) { return out('invalid', REASONS.includes(e.reason) ? e.reason : 'malformed') }
  const m = statement.message
  // (2) the signer
  let signer
  try { signer = recoverDigest(digestOf(chain, m), statement.signature) } catch (e) { return out('invalid', SIGNATURE_FAULTS.includes(e.reason) ? e.reason : 'malformed', { chain }) }
  const ctx = { signer, chain }
  // (3) a key we published?
  const k = set.keys.find((x) => x.keyId === signer)
  if (!k) return out('unknown_key', 'unknown_key', ctx)
  if (set.stage !== 'production' && !allowTestStage) return out('unknown_key', 'test_stage', ctx)
  // (4) only an active or retired key signs anything valid (an allow-list: readKeySet refuses any other status, and this
  //     holds even if it did not); a revoked key never, before or after its revocation; a retired key only before its end.
  const issuedAt = BigInt(m.issuedAt)
  if (k.status !== 'active' && k.status !== 'retired') return out('invalid', 'key_revoked', ctx)
  if (issuedAt < k.notBefore) return out('invalid', 'key_not_active', ctx)
  if (k.notAfter !== null && issuedAt > k.notAfter) return out('invalid', 'key_retired', ctx)
  // (5) R8's key half, the notice and every rule, the clock, and what the caller expects.
  if (m.keyId !== signer) return out('invalid', 'R8_key_id', ctx)
  const broken = ruleFault(chain, m)
  if (broken) return out('invalid', broken, ctx)
  if (issuedAt > BigInt(nowS) + BigInt(MAX_SKEW_S)) return out('invalid', 'future_dated', ctx)
  if (expectToken != null && String(expectToken).toLowerCase() !== m.token) return out('invalid', 'expect_token', ctx)
  if (expectChain != null && expectChain !== chain) return out('invalid', 'expect_chain', ctx)
  if (expectNonce != null && String(expectNonce).toLowerCase() !== m.requestNonce) return out('invalid', 'expect_nonce', ctx)
  if (expectPolicyHash != null && String(expectPolicyHash).toLowerCase() !== m.policyHash) return out('invalid', 'expect_policy', ctx)
  if (expectBuyOk && m.action !== 'buy_ok') return out('invalid', 'expect_buy_ok', ctx)
  // (6) expiry, only for a statement otherwise valid.
  if (BigInt(nowS) > BigInt(m.expiresAt) + BigInt(MAX_SKEW_S)) return out('expired', 'expired', ctx)
  return out('valid', 'ok', ctx)
}

export { nameOf as enumName }
