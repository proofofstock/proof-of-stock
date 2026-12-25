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
import { codeFields } from '../evm/core/stocks/answer-codes.mjs'
import { payerHashOf, newPayerSalt } from './stocks-key-session.mjs'
import { newKey, withKeysLock, readKeysFile, writeKeysFile, hashKey, KEY_RE, KEYS_FILE, SOLD_KEY_DAYS, SOLD_UNITS_PER_MINUTE, SOLD_WEBHOOKS_MAX } from './partner-keys.mjs'

export const KEY30_PATH = '/api/key30'
export const KEY30_DAYS = SOLD_KEY_DAYS
/** The line beside the key, the same in the API answer and on the page. */
export const KEY30_USE_LINE = 'The key works only with a signature from the wallet that paid; one active session at a time. POST it in X-POS-Key to /api/key30/session, sign the message it returns (personal_sign) with that wallet, and send the session token as the X-POS-Key header; a session lasts an hour. Valid 30 days; no renewal.'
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
/**
 * The whole way to use a 30-day key, in its 402's body before payment (coordinator audit, 20.12). The offer's own words
 * stay under the Bazaar's 500 characters and the header under nginx's 4 KB, so the steps ride in the body, which has
 * neither limit; the PAYMENT-REQUIRED header carries the offer alone.
 */
export const KEY30_HOW_TO_USE = Object.freeze([
  'Pay from an ordinary wallet that can sign a message (personal_sign); a contract (smart) wallet cannot use the key. The key works only with a signature from the wallet that paid; one active session at a time.',
  'Send X-POS-Claim with the payment: 64 hex characters, random and kept secret. Keep it, and resend it with the same payment header on every later ask: with it you may ask again from any address; without it, only from the network address it was first sent from. Asking again never shows the key again: until you confirm you have it (the same payment and claim, with the key in X-POS-Key-Received) the answer is 409 not_received, and a new key comes only with X-POS-Reissue: 1, signed for by the paying wallet: the first ask answers 401 with a message to sign (personal_sign), then ask again with X-POS-Reissue-Nonce and X-POS-Reissue-Signature. A reissue works only before the receipt is confirmed; after it, the answer is 409 already_shown.',
  '1. POST /api/key30/session with the key in X-POS-Key and a JSON body {"client": "<id>"} (or no body). client is your own id, 16 to 64 characters of A-Z a-z 0-9 _ -, random: one id per consumer, kept across runs: it is signed in the message, so the same client is the same consumer from any address (dual stack, rotating egress). Without it your network address is. The answer: {nonce, message, expires_at} (five minutes).',
  '2. Sign message (its UTF-8 bytes) with personal_sign (EIP-191) from the paying wallet.',
  '3. POST /api/key30/session again with the key and JSON {"nonce", "signature", "client"}: the signature is 0x and 130 hex (r, s, v; v 27/28 or 0/1), and client the same one, if you sent one. The answer: {session, expires_at, valid_s: 3600, replaced, takeover, takeovers_left}.',
  '4. Send the session as X-POS-Key on the data routes. Renew the same way before the hour ends. A session started by another client (another client id, or without one another address) while one is live is a takeover; more than 6 within an hour freeze the key until the owner thaws it.',
  'The key is in the paid answer, shown once. A key not confirmed received is replaced only on request: X-POS-Reissue: 1, then the reissue message signed by the paying wallet.',
])

// `takenId`: whether an id is an owner's key (the read-only directory). A sold key never takes one: the site would
// leave it out (apps/partner-keys.mjs soldRecordRefused), and its buyer would hold a key that opens nothing.
export function issueKey30 ({ dir, ref, now, reissue = false, payer = null, isFrozen = () => false, takenId = () => false }) {
  if (!dir) throw new Error('no keys directory')
  if (!REF_RE.test(String(ref))) throw new Error('a payment ref is 32 hex characters')
  // The wallet that paid: the only one that can start the key's sessions (owner, 19.12). Kept as a salted hash.
  if (!/^0x[0-9a-f]{40}$/.test(String(payer))) throw new Error('the paying wallet is not known')
  return withKeysLock(dir, () => {
    let j
    if (fs.existsSync(path.join(dir, KEYS_FILE))) j = readKeysFile(dir)
    else j = { keys: [] }
    const prior = j.keys.find((k) => k && k.paid_ref === ref)
    if (prior && prior.delivered_at) return { already: true, id: String(prior.id) }
    if (prior && !reissue) return { notReceived: true, id: String(prior.id) }
    if (prior) {
      const held = reissueHeld(prior, now, isFrozen)
      if (held) return held
    }
    // A first key, or a new one in place of a key written and never delivered: the 30 days run from the first.
    const first = prior && Number.isFinite(Date.parse(prior.expires_at)) ? prior.expires_at : null
    const expiresAt = first || new Date(now + KEY30_DAYS * 86400e3).toISOString()
    // A replacement keeps the key's id, so its sessions, their count toward a freeze and any freeze stay the key's own,
    // and keeps what the owner noted on it (coordinator audit, 19.12, r6: a reissue must never reset a freeze).
    let made = newKey({ name: `30-day key, x402 ${String(ref).slice(0, 8)}`, unitsPerMinute: SOLD_UNITS_PER_MINUTE, webhooksMax: SOLD_WEBHOOKS_MAX, expiresAt, now, source: 'x402', id: prior ? prior.id : null })
    for (let i = 0; !prior && (takenId(made.record.id) || j.keys.some((k) => k && k.id === made.record.id)); i++) {
      if (i >= 20) throw new Error('no free key id')
      made = newKey({ name: made.record.name, unitsPerMinute: SOLD_UNITS_PER_MINUTE, webhooksMax: SOLD_WEBHOOKS_MAX, expiresAt, now, source: 'x402' })
    }
    const salt = prior && /^[0-9a-f]{32}$/.test(String(prior.payer_salt || '')) ? prior.payer_salt : newPayerSalt()
    const kept = prior ? Object.fromEntries(['created_at', 'revoked_at', 'frozen_at', 'thawed_at'].filter((f) => prior[f] != null).map((f) => [f, prior[f]])) : {}
    const record = { ...made.record, ...kept, paid_ref: ref, payer_salt: salt, payer_hash: payerHashOf(salt, payer), ...(prior ? { reissued_at: new Date(now).toISOString() } : {}) }
    const keys = prior ? j.keys.map((k) => (k === prior ? record : k)) : [...j.keys, record]
    writeKeysFile(dir, { ...j, keys })
    return { key: made.key, record, ...(prior ? { reissued: true } : {}) }
  })
}

/**
 * Why a key written for a payment cannot be replaced now, or null: frozen (in its record or by this process; only the
 * owner thaws it), revoked, or replaced moments ago.
 * @returns {null | { frozen: true, id: string } | { revoked: true, id: string } | { wait: number, id: string }}
 */
function reissueHeld (prior, now, isFrozen) {
  const id = String(prior.id)
  if (prior.revoked_at) return { revoked: true, id }
  if (prior.frozen_at || isFrozen(id)) return { frozen: true, id }
  const last = Date.parse(prior.reissued_at || prior.created_at)
  if (Number.isFinite(last) && now - last < KEY30_REISSUE_GAP_MS) return { wait: Math.ceil((KEY30_REISSUE_GAP_MS - (now - last)) / 1000), id }
  return null
}

/**
 * Whether a reissue of this payment's key could go ahead now, read without the lock and changing nothing: checked
 * before the payer's signature is spent, so a wait or a freeze never costs the buyer a signature (coordinator audit,
 * 19.12, r6). issueKey30 checks the same again under the lock.
 * @param {{ dir: string, ref: string, now: number, isFrozen?: (id: string) => boolean }} p
 * @returns {null | { frozen: true, id: string } | { revoked: true, id: string } | { wait: number, id: string } | { already: true, id: string }}
 */
export function key30ReissueHeld ({ dir, ref, now, isFrozen = () => false }) {
  if (!fs.existsSync(path.join(dir, KEYS_FILE))) return null
  const prior = readKeysFile(dir).keys.find((k) => k && k.paid_ref === ref)
  if (!prior) return null
  if (prior.delivered_at) return { already: true, id: String(prior.id) }
  return reissueHeld(prior, now, isFrozen)
}

/**
 * Notes that a key's answer was handed to the connection whole: from then on it is never shown or issued again. Only the
 * record this answer wrote (its id), and only once. Throws when the lock or the file cannot be had: the key then stays
 * "not delivered", and the same buyer's same payment would issue a new one in its place.
 * A replaced key keeps its id, so the record is matched by its key's hash too: a late finish of the earlier key's
 * answer never notes the new key delivered.
 * @param {{ dir: string, ref: string, id: string, hash: string, now: number }} p
 * @returns {boolean} whether it was noted now
 */
export function markKey30Delivered ({ dir, ref, id, hash, now }) {
  return withKeysLock(dir, () => {
    const j = readKeysFile(dir)
    const rec = j.keys.find((k) => k && k.paid_ref === ref && String(k.id) === String(id) && k.hash === hash)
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

/**
 * Freezes a 30-day key (its sessions fought over, apps/stocks-key-session.mjs): frozen_at in its record, under the keys
 * lock, so a restart keeps it frozen. Only the owner clears it. Returns the key's payment ref, or null without a record.
 * @param {{ dir: string, id: string, now: number }} p
 */
export function freezeKey30 ({ dir, id, now }) {
  return withKeysLock(dir, () => {
    const j = readKeysFile(dir)
    const rec = j.keys.find((k) => k && k.id === id && k.source === 'x402')
    if (!rec) return null
    if (!rec.frozen_at) writeKeysFile(dir, { ...j, keys: j.keys.map((k) => (k === rec ? { ...rec, frozen_at: new Date(now).toISOString() } : k)) })
    return String(rec.paid_ref || '')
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
    return { status: 409, body: { error: 'this payment\'s key was issued and its receipt was not confirmed. If you have it, it works: send it back in X-POS-Key-Received. If you do not, ask again with X-POS-Reissue: 1 for a new key; the one issued before then stops working', ...codeFields('refused'), key_status: 'not_received', ref } }
  }
  if ('frozen' in issued) {
    return { status: 403, body: { error: `this payment's key is frozen (its sessions were fought over), and a frozen key is not replaced; write to ${KEY30_HELP} with the ref, and the owner looks at it`, ...codeFields('refused'), key_status: 'frozen', ref } }
  }
  if ('revoked' in issued) {
    return { status: 403, body: { error: `this payment's key was revoked, and a revoked key is not replaced; write to ${KEY30_HELP} with the ref`, ...codeFields('refused'), key_status: 'revoked', ref } }
  }
  if ('wait' in issued) {
    return { status: 429, body: { error: 'a key for this payment was issued moments ago; a new one can be asked for shortly', ...codeFields('rate_limited'), key_status: 'reissue_wait', ref, retry_after_s: issued.wait }, retryAfterS: issued.wait }
  }
  if ('already' in issued) {
    return { status: 409, body: { error: `this payment's key was already shown once and is never shown again; if it was lost, write to ${KEY30_HELP} with the ref`, ...codeFields('refused'), key_status: 'already_shown', ref } }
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
  return { status: 503, body: { error: `your payment is settled (ref ${ref}), and the key could not be written right now. Do not sign a new payment: send the same request with the same payment header again in a minute, and the key is written then, once`, ...codeFields('payment_unknown'), key_status: 'not_written', ref, retry_after_s: 60 } }
}
