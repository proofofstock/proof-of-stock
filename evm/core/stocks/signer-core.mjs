// @ts-check
// evm/core/stocks/signer-core.mjs: what the signer process (scripts/stocks/stamp-signer.mjs) decides, with no I/O. It
// holds the key in memory, takes one structured request at a time, and answers a signed statement or a refusal.
//
// ⚠ A STRUCTURED REQUEST, NEVER A DIGEST. The only request is { v: 1, kind: 'stamp', chainId, message }. Anything with
//   another shape is refused, so whoever reaches the socket (a taken web process included) can only ask for a statement
//   that obeys every rule, never for a signature over bytes of its choosing.
// ⚠ THE RULES AGAIN, HERE. signStamp re-checks R1 to R10 itself; on top, the statement must be issued now (within
//   MAX_SKEW_S of the signer's own clock), so the key cannot be used to backdate or pre-date a statement.
// ⚠ A CAP ACROSS EVERYTHING. At most perMin signatures in any 60 seconds, whoever asks.
// ⚠ THE LOG HOLDS FOUR FIELDS. The day, the digest, the key and the issue time: nothing about the token, the buyer or the
//   request. The day's lines are what the transparency record's Merkle root is taken over.

import { signStamp, statementDigestHex, MAX_SKEW_S, CHAIN_IDS, REASONS } from './statement.mjs'
import { addressOfKey } from './stamp-eip712.mjs'

/** The design cap of signatures a minute, across every product (TZ §0.4). */
export const SIGN_PER_MIN = 120
/** The largest request the signer reads, in bytes. */
export const MAX_REQUEST_BYTES = 16384
/** Why the signer refused, beside the rule reasons of statement.mjs: one closed list. */
export const SIGNER_REASONS = Object.freeze(['shape', 'clock', 'rate_limited', 'too_large', 'unavailable'])

/** @typedef {import('./statement.mjs').Statement} Statement */
/** @typedef {{ day: string, digest: string, keyId: string, issuedAt: string }} LogLine */
/** @typedef {{ ok: true, statement: Statement, digest: string, log: LogLine } | { ok: false, reason: string }} Answer */

/**
 * @param {{ sk: Uint8Array, now?: () => number, perMin?: number }} opts now in milliseconds
 */
export function createSignerCore ({ sk, now = () => Date.now(), perMin = SIGN_PER_MIN }) {
  const address = addressOfKey(sk)
  /** @type {number[]} */
  const recent = []

  /**
   * Answer one request.
   * @param {unknown} req
   * @returns {Answer}
   */
  function handle (req) {
    if (!req || typeof req !== 'object' || Array.isArray(req)) return { ok: false, reason: 'shape' }
    const r = /** @type {Record<string, unknown>} */ (req)
    const keys = Object.keys(r).sort().join()
    if (keys !== 'chainId,kind,message,v' || r.v !== 1 || r.kind !== 'stamp' || !Number.isSafeInteger(r.chainId) || !CHAIN_IDS.includes(/** @type {number} */ (r.chainId))) return { ok: false, reason: 'shape' }
    const message = /** @type {any} */ (r.message)
    const t = now()
    const issuedAt = message && message.verdict && typeof message.verdict.issuedAt === 'string' && /^[0-9]{1,12}$/.test(message.verdict.issuedAt) ? Number(message.verdict.issuedAt) : NaN
    if (!Number.isFinite(issuedAt)) return { ok: false, reason: 'shape' }
    if (Math.abs(issuedAt - Math.floor(t / 1000)) > MAX_SKEW_S) return { ok: false, reason: 'clock' }
    while (recent.length && recent[0] <= t - 60e3) recent.shift()
    if (recent.length >= perMin) return { ok: false, reason: 'rate_limited' }
    /** @type {Statement} */
    let statement
    try {
      statement = signStamp({ chainId: /** @type {number} */ (r.chainId), message }, sk)
    } catch (e) {
      // Only a reason of the closed list leaves the signer (outside review, 17.12).
      const reason = e instanceof Error ? e.message : 'shape'
      return { ok: false, reason: REASONS.includes(reason) ? reason : 'shape' }
    }
    recent.push(t)
    const digest = statementDigestHex(statement)
    return { ok: true, statement, digest, log: { day: new Date(issuedAt * 1000).toISOString().slice(0, 10), digest, keyId: address, issuedAt: String(issuedAt) } }
  }

  return { address, handle }
}
