// apps/stocks-key-sale.mjs: the 30-day key on sale (owner, 17.12 "pass, not subscription"; 18.12 "x402 + Buy button").
// One x402 payment of exactly 50 USDC on GET /api/key30 settles through the same payment module as the pass
// (evm/core/stocks/x402.mjs, offer `key30`), and the paid response carries a partner key (apps/partner-keys.mjs) valid
// for 30 days. An agent pays it with its own x402 client; a person pays it from the Buy button on /impostors, which
// signs the same payment in the person's own wallet (apps/stocks-web/buy-key.js). There is one way to pay and one price.
//
// ⚠ THE KEY IS WRITTEN ONLY AFTER THE SETTLEMENT IS CONFIRMED. The module answers ok only from a confirmed settlement
//   (its grant); pending, unknown or refused, no key is written and the buyer is told to send the same header again.
// ⚠ ONE KEY PER PAYMENT, SHOWN ONCE. The key's record carries the payment's ref (the reconcile record's salted ref, never
//   the payer), and it is written under the keys lock (withKeysLock): a payment has one live key in the file. The same
//   buyer's retry of a payment whose key could not be written (the lock busy, a disk error) writes it then.
// ⚠ A KEY NEVER DELIVERED IS ISSUED AGAIN, NEVER LOST (coordinator audit, 18.12). The record says when it was delivered
//   (delivered_at). A payment made with the buyer's claim (X-POS-Claim) counts as delivered only when the buyer sends the
//   key back once (X-POS-Key-Received, checked against its hash): an answer handed to a connection proves nothing (a
//   reload, a proxy that does not pass the abort on: the Base Sepolia run of 18.12 lost a key that way). Without a claim,
//   the answer handed to the connection whole ('finish', on a connection still open) is the delivery. A key not
//   delivered is replaced only when the buyer asks for it (X-POS-Reissue: 1, the same payment), at most once per
//   KEY30_REISSUE_GAP_MS: a plain retry is told the key was issued and not received (409 not_received) and the file is
//   not touched, so a retry loop cannot rewrite it, and a key the buyer may hold dies only on the buyer's own word
//   (coordinator audit, 18.12, second round). The new key takes the same record: the payment still has one key. A
//   delivered key is never shown again (409). The key itself is never on disk, so re-issue is the only way back.
// ⚠ NEVER LOGGED. The key is in the response body and nowhere else: not a log line, not a header, not the ledger. The
//   keys file keeps its SHA-256 only, as for every partner key.

import fs from 'node:fs'
import path from 'node:path'
import { newKey, withKeysLock, readKeysFile, writeKeysFile, hashKey, KEY_RE, KEYS_FILE, DEFAULT_UNITS_PER_MINUTE } from './partner-keys.mjs'

export const KEY30_PATH = '/api/key30'
export const KEY30_DAYS = 30
/** The line beside the key, the same in the API answer and on the page. */
export const KEY30_USE_LINE = 'Send it as the X-POS-Key header; valid 30 days; no renewal.'
export const KEY30_HELP = 'hello@proofofstock.com'
const REF_RE = /^[0-9a-f]{32}$/

/** The shortest time between two keys for one payment: a re-issue asked sooner is told to wait. */
export const KEY30_REISSUE_GAP_MS = 2 * 60e3
/** The header a buyer asks for a new key in, for a key issued and not received: `1`. */
export const KEY30_REISSUE_HEADER = 'x-pos-reissue'

/**
 * @typedef {{ key: string, record: { id: string, expires_at: string, units_per_minute: number }, reissued?: true }} Issued
 * @typedef {{ already: true, id: string }} Already
 * @typedef {{ notReceived: true, id: string }} NotReceived
 * @typedef {{ wait: number, id: string }} Wait
 */

/**
 * Writes the key for one settled payment, or says why not: delivered before; issued and not received (no write unless
 * `reissue`); or a re-issue asked too soon. Under the keys lock, so two retries at once cannot both write one. Throws when
 * the lock or the file cannot be had: the caller says "send the same request again".
 * @param {{ dir: string, ref: string, now: number, reissue?: boolean }} p
 * @returns {Issued | Already | NotReceived | Wait}
 */
export function issueKey30 ({ dir, ref, now, reissue = false }) {
  if (!dir) throw new Error('no keys directory')
  if (!REF_RE.test(String(ref))) throw new Error('a payment ref is 32 hex characters')
  return withKeysLock(dir, () => {
    let j
    if (fs.existsSync(path.join(dir, KEYS_FILE))) j = readKeysFile(dir)
    else j = { keys: [] }
    const prior = j.keys.find((k) => k && k.paid_ref === ref)
    if (prior && prior.delivered_at) return { already: true, id: String(prior.id) }
    if (prior && !reissue) return { notReceived: true, id: String(prior.id) }
    if (prior) {
      const last = Date.parse(prior.reissued_at || prior.created_at)
      if (Number.isFinite(last) && now - last < KEY30_REISSUE_GAP_MS) return { wait: Math.ceil((KEY30_REISSUE_GAP_MS - (now - last)) / 1000), id: String(prior.id) }
    }
    // A first key, or a new one in place of a key written and never delivered: the 30 days run from the first.
    const first = prior && Number.isFinite(Date.parse(prior.expires_at)) ? prior.expires_at : null
    const expiresAt = first || new Date(now + KEY30_DAYS * 86400e3).toISOString()
    const made = newKey({ name: `30-day key, x402 ${String(ref).slice(0, 8)}`, unitsPerMinute: DEFAULT_UNITS_PER_MINUTE, expiresAt, now, source: 'x402' })
    const record = { ...made.record, paid_ref: ref, ...(prior ? { reissued_at: new Date(now).toISOString() } : {}) }
    const keys = prior ? j.keys.map((k) => (k === prior ? record : k)) : [...j.keys, record]
    writeKeysFile(dir, { ...j, keys })
    return { key: made.key, record, ...(prior ? { reissued: true } : {}) }
  })
}

/**
 * Notes that a key's answer was handed to the connection whole: from then on it is never shown or issued again. Only the
 * record this answer wrote (its id), and only once. Throws when the lock or the file cannot be had: the key then stays
 * "not delivered", and the same buyer's same payment would issue a new one in its place.
 * @param {{ dir: string, ref: string, id: string, now: number }} p
 * @returns {boolean} whether it was noted now
 */
export function markKey30Delivered ({ dir, ref, id, now }) {
  return withKeysLock(dir, () => {
    const j = readKeysFile(dir)
    const rec = j.keys.find((k) => k && k.paid_ref === ref && String(k.id) === String(id))
    if (!rec || rec.delivered_at) return false
    writeKeysFile(dir, { ...j, keys: j.keys.map((k) => (k === rec ? { ...rec, delivered_at: new Date(now).toISOString() } : k)) })
    return true
  })
}

/**
 * The buyer confirms it holds the key: the key sent back is this payment's live key (its hash), and the record is noted
 * delivered. False when it is not this payment's key (an earlier one replaced, or another). Throws when the lock or the
 * file cannot be had.
 * @param {{ dir: string, ref: string, key: string, now: number }} p
 * @returns {boolean}
 */
export function confirmKey30Received ({ dir, ref, key, now }) {
  if (!KEY_RE.test(String(key))) return false
  return withKeysLock(dir, () => {
    const j = readKeysFile(dir)
    const rec = j.keys.find((k) => k && k.paid_ref === ref && k.hash === hashKey(key))
    if (!rec) return false
    if (!rec.delivered_at) writeKeysFile(dir, { ...j, keys: j.keys.map((k) => (k === rec ? { ...rec, delivered_at: new Date(now).toISOString() } : k)) })
    return true
  })
}

/** The header a buyer sends its key back in, once, to say it was received (with the same payment and claim). */
export const KEY30_RECEIVED_HEADER = 'x-pos-key-received'

/** Whether the keys file, if there is one, reads whole: a sale whose keys could not be written is no sale. */
export function keysFileReads (dir) {
  if (!dir) return false
  try { return !fs.existsSync(path.join(dir, KEYS_FILE)) || Array.isArray(readKeysFile(dir).keys) } catch (_) { return false }
}

/** Whether a keys directory can be written now: no key is sold that could not be written. */
export function keysDirWritable (dir) {
  if (!dir) return false
  try { fs.mkdirSync(dir, { recursive: true }); fs.accessSync(dir, fs.constants.W_OK); return true } catch (_) { return false }
}

/**
 * The paid answer: the key once, or why there is none.
 * @param {Issued | Already | NotReceived | Wait} issued
 * @param {string} ref
 */
export function key30Answer (issued, ref) {
  if ('notReceived' in issued) {
    return { status: 409, body: { error: 'this payment\'s key was issued and its receipt was not confirmed. If you have it, it works: send it back in X-POS-Key-Received. If you do not, ask again with X-POS-Reissue: 1 for a new key; the one issued before then stops working', code: 'refused', key_status: 'not_received', ref } }
  }
  if ('wait' in issued) {
    return { status: 429, body: { error: 'a key for this payment was issued moments ago; a new one can be asked for shortly', code: 'rate_limited', key_status: 'reissue_wait', ref, retry_after_s: issued.wait }, retryAfterS: issued.wait }
  }
  if ('already' in issued) {
    return { status: 409, body: { error: `this payment's key was already shown once and is never shown again; if it was lost, write to ${KEY30_HELP} with the ref`, code: 'refused', key_status: 'already_shown', ref } }
  }
  return {
    status: 200,
    body: {
      key: issued.key,
      header: 'X-POS-Key',
      use: KEY30_USE_LINE,
      expires_at: issued.record.expires_at,
      valid_days: KEY30_DAYS,
      renewal: false,
      units_per_minute: issued.record.units_per_minute,
      ref,
      shown_once: true,
      ...(issued.reissued ? { reissued: true } : {}),
    },
  }
}

/** The header a buyer names itself by on /api/key30: 64 hex characters it chose, sent with the payment and with every
 *  retry of it. With it, the same payment is answered from any address (the module's CLAIM_RE). */
export const KEY30_CLAIM_HEADER = 'x-pos-claim'

/** The answer when the payment settled and the key could not be written right now: the same header writes it later.
 *  Its code is payment_unknown (do not pay again) from the closed list (evm/core/stocks/answer-codes.mjs); key_status
 *  says which. */
export function key30NotWritten (ref) {
  return { status: 503, body: { error: `your payment is settled (ref ${ref}), and the key could not be written right now. Do not sign a new payment: send the same request with the same payment header again in a minute, and the key is written then, once`, code: 'payment_unknown', key_status: 'not_written', ref, retry_after_s: 60 } }
}
