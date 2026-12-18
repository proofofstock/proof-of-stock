// apps/signed-verdicts.mjs: the site's side of signed verdicts (evm/core/stocks/signed-verdict.mjs): which answers get
// one, the block hash each statement names, the lists it was decided against, and the published key file.
//
// ⚠ OFF UNLESS THE HOST TURNS IT ON. A signed verdict is given only when the server holds a key (the
//   pos-testnet-signer credential, a root-only file handed over by systemd's ImportCredential=) AND
//   STP_SIGNED_VERDICTS=1, and only to a request that asks for one
//   (?signed=1, or `signed: true` to the MCP tools). A request that does not ask is answered as it was, byte for byte:
//   no field, no header, no schema property is added. A request that asks while this server does not sign is refused
//   with a 400 and the closed reason signing_off, before any payment is taken: never a 200 that looks like the answer
//   it asked for.
//
// ⚠ THE KEY IS THE TEST STAGE ONLY. The key file says "stage": "test" and nothing in this release can say otherwise; a
//   production key needs the owner's own yes and a code change (deployment/SIGNED-VERDICTS.md).
//
// ⚠ NOTHING SECRET LEAVES. The key lives in verdict-key.mjs's closure; this module sees only its address and its sign
//   function. Logs carry the address and closed reasons only.
import { LISTING_CHECK_RPCS } from '../evm/core/stocks/listing-chain-check.mjs'
import {
  buildMessage, signVerdict, keySetFor, policyHashOf, verdictOf, domainOf, TYPES, typedMessageOf, digestOf, CHAIN_IDS, MAX_TTL_S, MAX_KEYSET_CACHE_S, PUBLISHED_TEST_KEY,
} from '../evm/core/stocks/signed-verdict.mjs'
import { domainTypeOf } from '../evm/core/stocks/eip712.mjs'

export const KEYS_PATH = '/.well-known/pos-verdict-keys.json'
export const SIGNED_ENV = 'STP_SIGNED_VERDICTS'
export const KEY_SINCE_ENV = 'STP_VERDICT_KEY_SINCE'
export const KEY_STAGE = 'test'
/** A caller's nonce: 32 bytes, lower-case hex. */
export const NONCE = /^0x[0-9a-f]{64}$/
export const NONCE_ERROR = 'nonce must be 0x and 64 lower-case hex digits'
export const SIGNING_OFF_ERROR = 'this server does not sign verdicts now (signing_off): ask without signed and nonce'
const BLOCK_CACHE = 64
const BLOCK_TIMEOUT_MS = 4000
const BLOCK_MISS_KEEP_MS = 15_000

/** STP_VERDICT_KEY_SINCE: whole unix seconds, unset or empty for 0; anything else is NaN, which keeps signing off. */
export const sinceOf = (v) => (v == null || v === '' ? 0 : /^[0-9]{1,12}$/.test(v) ? Number(v) : NaN)

/**
 * What a query string asks for: { ask, nonce } or { error } (a 400). `signed` is 1 or absent; `nonce` only with
 * signed=1. While this server does not sign, either parameter is refused with signing_off.
 */
export function signedAskOf (params, on) {
  const has = params.has('signed') || params.has('nonce')
  if (!has) return { ask: false, nonce: null }
  // signed=0 alone asks for nothing, on a server that signs or not (outside review, 17.12): never refused as signing_off.
  if (params.get('signed') === '0' && !params.has('nonce') && params.getAll('signed').length === 1) return { ask: false, nonce: null }
  if (!on) return { error: { error: SIGNING_OFF_ERROR, signed_verdict_refused: 'signing_off' } }
  const signed = params.get('signed'), nonce = params.get('nonce')
  if (signed !== '1') return { error: { error: signed == null || signed === '0' ? 'nonce needs signed=1' : 'signed takes 1' } }
  if (nonce != null && !NONCE.test(nonce)) return { error: { error: NONCE_ERROR } }
  return { ask: true, nonce }
}

/**
 * The hash of a block by its number, from nodes not run by the issuer first, cached. Null when no node answers with a
 * block of that number. A node that lies is caught by the consumer, who checks blockHash on a node of its own.
 */
export function createBlockHashes ({ fetchImpl = fetch, rpcs = LISTING_CHECK_RPCS, max = BLOCK_CACHE, timeoutMs = BLOCK_TIMEOUT_MS, missKeepMs = BLOCK_MISS_KEEP_MS, nowMs = Date.now } = {}) {
  // One promise per chain and block, shared by every request that names it while it is pending or kept: a block is
  // asked of the nodes once however many signed answers name it, so the outbound reads follow the chain's block rate,
  // not the request rate.
  const cache = new Map() // `${chain}:${n}` → Promise<string|null>
  async function ask (url, n) {
    const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(timeoutMs), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getBlockByNumber', params: ['0x' + n.toString(16), false] }) })
    if (!r.ok) return null
    const j = await r.json()
    const b = j && j.result
    if (!b || typeof b.hash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(b.hash) || typeof b.number !== 'string' || BigInt(b.number) !== BigInt(n)) return null
    return b.hash.toLowerCase()
  }
  return function blockHashOf (chain, n) {
    if (!Number.isSafeInteger(n) || n <= 0 || !rpcs[chain]) return Promise.resolve(null)
    const k = `${chain}:${n}`
    if (cache.has(k)) return cache.get(k)
    const p = (async () => {
      for (const url of rpcs[chain]) { try { const h = await ask(url, n); if (h) return h } catch (_) {} }
      return null
    })()
    cache.set(k, p)
    // A miss is kept for missKeepMs, so nodes that are down are not asked again by every signed call meanwhile; then it
    // is dropped and asked again. A hit is kept until it is among the oldest.
    p.then((h) => { if (!h) { const at = nowMs(); const t = setTimeout(() => { if (cache.get(k) === p) cache.delete(k) }, Math.max(0, missKeepMs - (nowMs() - at))); t.unref?.() } })
    while (cache.size > max) cache.delete(cache.keys().next().value)
    return p
  }
}

/** The EIP-712 form of a statement, for a wallet or a library that verifies typed data itself. */
export function typedDataOf (statement) {
  const chain = Object.keys(CHAIN_IDS).find((c) => CHAIN_IDS[c] === statement.domain.chainId)
  const t = typedMessageOf(statement.message)
  const message = { ...t, verdict: t.verdict, code: t.code, action: t.action, blockNumber: String(t.blockNumber), issuedAt: String(t.issuedAt), expiresAt: String(t.expiresAt), lists: t.lists.map((l) => ({ ...l, readAt: String(l.readAt) })) }
  return { domain: domainOf(chain), types: { EIP712Domain: domainTypeOf(domainOf(chain)), ...TYPES }, primaryType: 'Verdict', message }
}

/** The identity a /verify body states: listed, impostor, not listed, or nothing to state. */
export const identityOfBody = (b) => verdictOf({ listed: b && typeof b.listed === 'boolean' ? b.listed : null, impostor: Boolean(b && b.impostor) })

/**
 * @param {object} o
 * @param {{address: string, sign: function}|null} o.key   verdict-key.mjs's held key, or null
 * @param {boolean} o.enabled                               STP_SIGNED_VERDICTS=1
 * @param {function} o.now                                  ms clock
 * @param {function} o.listsOf                              (chain) → every list read for the chain, as buildMessage takes them
 * @param {function} o.blockHashOf                          (chain, n) → Promise<hash|null>
 * @param {string|null} [o.engine]                          the release's commit (40 hex), or null
 * @param {number} [o.sinceS]                               when the key became active (unix seconds)
 * @param {string} o.keysUrl
 */
export function createSignedVerdicts ({ key, enabled, now, listsOf, blockHashOf, engine = null, sinceS = 0, keysUrl, log = () => {} }) {
  const held = Boolean(key && typeof key.sign === 'function')
  // The golden vectors' key is public: anyone can sign with it, so it is never served and never signs here.
  const published = held && String(key.address).toLowerCase() === PUBLISHED_TEST_KEY.address
  const sinceOk = Number.isSafeInteger(sinceS) && sinceS >= 0
  const on = Boolean(enabled && held && !published && sinceOk)
  const engineHash = engine && /^[0-9a-f]{40}$/.test(engine) ? '0x' + engine + '0'.repeat(24) : '0x' + '0'.repeat(64)
  if (on) log(`[signed-verdicts] on: key ${key.address}, stage ${KEY_STAGE}`)
  else if (enabled && !held) log('[signed-verdicts] STP_SIGNED_VERDICTS is 1 but no key is loaded: signing is off')
  else if (enabled && published) log('[signed-verdicts] the key is the published test key of the golden vectors: signing is off')
  else if (enabled && !sinceOk) log('[signed-verdicts] STP_VERDICT_KEY_SINCE is not whole unix seconds: signing is off')
  else if (held && !enabled) log('[signed-verdicts] a key is set but signing is off (STP_SIGNED_VERDICTS is not 1)')

  /** The key file, as served at KEYS_PATH. */
  const keySet = () => keySetFor({ address: key.address, stage: KEY_STAGE, notBeforeS: sinceS, nowS: Math.floor(now() / 1000) })

  /**
   * The fields a signed answer adds: { signed_verdict } or { signed_verdict: null, signed_verdict_refused: <reason> }.
   * Never throws: anything that goes wrong on the way (a nonce of the wrong form, a list record that does not fit the
   * message, a node's answer) is a closed refusal, so a request already charged gets its answer and a reason.
   * @param {object} a  { chain, token, code, identity, definite, blockNumber, policy, nonce, lists }
   *                    lists: the reads the answer was decided against (listsOf(chain, snapshot)); read now when absent
   */
  async function sign ({ chain, token, code, identity, definite, blockNumber, policy = null, nonce = null, lists = null }) {
    if (!on) return {}
    const refused = (reason) => ({ signed_verdict: null, signed_verdict_refused: reason })
    try {
      if (typeof chain !== 'string' || !Object.hasOwn(CHAIN_IDS, chain) || typeof token !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(token)) return refused('malformed')
      if (nonce != null && (typeof nonce !== 'string' || !NONCE.test(nonce))) return refused('malformed')
      const blockHash = Number.isSafeInteger(blockNumber) && blockNumber > 0 ? await blockHashOf(chain, blockNumber) : null
      const b = buildMessage({ chain, code, identity, answerDefinite: definite, token, blockNumber, blockHash, lists: lists || listsOf(chain), policyHash: policyHashOf(policy), engine: engineHash, nowMs: now(), ttlS: MAX_TTL_S, keyId: key.address, requestNonce: nonce })
      if (b.refused) return refused(b.refused)
      const statement = signVerdict(chain, b.message, key)
      return { signed_verdict: { statement, typed_data: typedDataOf(statement), digest: '0x' + digestOf(chain, statement.message).toString('hex'), keys_url: keysUrl, key_cache_max_s: MAX_KEYSET_CACHE_S, stage: KEY_STAGE } }
    } catch (e) {
      const reason = e && typeof e.reason === 'string' ? e.reason : 'malformed'
      log(`[signed-verdicts] refused: ${reason}`)
      return refused(reason)
    }
  }

  /** A signed verdict for one /verify body (status ok), against `lists` (one snapshot's reads) or the lists read now. */
  const forVerifyBody = (chain, body, nonce, lists = null) => sign({ chain, token: body.address, code: body.code, identity: identityOfBody(body), definite: body.coverage_verdict === 'definite' && body.list_stale !== true, blockNumber: body.checked_block, nonce, lists })
  /** Each body of a batch signed on its own, every one against the same lists: those of the batch's one snapshot. */
  async function forVerifyBodies (chain, bodies, nonce, snapshot) {
    let lists = null
    try { lists = listsOf(chain, snapshot) } catch (_) { lists = [] }
    const out = []
    for (const b of bodies) out.push(await forVerifyBody(chain, b, nonce, lists))
    return out
  }

  return { on, address: on ? key.address : null, keySet, sign, forVerifyBody, forVerifyBodies, listsOf }
}
