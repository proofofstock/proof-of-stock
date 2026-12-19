// apps/stocks-key-session.mjs: a 30-day key works for one consumer only (owner, 19.12: the key must work for one
// consumer only). The key alone opens nothing: it starts a session, and only with a signature from the wallet that
// paid for it.
//
//   1. POST /api/key30/session with the key in X-POS-Key and no body: a challenge, one message to sign (EIP-191,
//      personal_sign) naming this site, the key's id, a nonce of ours and when the challenge expires (NONCE_MS).
//   2. The same POST with { nonce, signature }: the signer is recovered and compared with the paying wallet's salted hash
//      in the key's record (apps/stocks-key-sale.mjs issueKey30). The same wallet gets a session token for SESSION_MS;
//      any other signer, a nonce used before, expired, of another key or not ours, gets a 401. A nonce is spent by the
//      payer's signature only: another signer's costs the key nothing and is capped per client. Renewing is the same
//      two calls.
//   3. One live session per key. A new one replaces the old at once: its holder is told "session replaced" (401). A
//      replacement from another client (a hashed address) is logged with that hash and the network name only, and
//      counted; the payer renewing from the same client is not. More than FREEZE_AFTER counted replacements within
//      FREEZE_WINDOW_MS read as two consumers fighting over one key: the key is frozen (every session ends, no new one
//      starts), the freeze is written in its record, and the owner gets one alert. Only the owner thaws it, on the host
//      (scripts/stocks/partner-key.mjs thaw).
//
// ⚠ A CHALLENGE IS NEVER STORED (coordinator audit, 19.12). Its nonce carries its own time and an HMAC of this process,
//   so nobody holding the key alone can push the payer's challenge out by asking for many: only spent nonces are kept,
//   until they expire. Challenges are capped per key and client (CHALLENGES_PER_MINUTE), and never count toward a
//   freeze: only a session started with the payer's signature can replace another.
// ⚠ ONLY HASHES. The token is kept as its SHA-256, never the token; the paying wallet as a salted hash in the record;
//   the challenge text holds no address. Sessions live in this process's memory: a restart ends them, and the holder
//   signs again (fail closed, never open).
// ⚠ THE TOKEN TRAVELS AS A KEY. It goes in X-POS-Key like any key (apps/partner-keys.mjs fromRequest reads both), so
//   every route that takes a key takes a session, and nothing else changes for them.
// ⚠ AN ACCOUNT THAT SIGNS: the payer must be able to sign a message with personal_sign (an ordinary wallet, an EOA).
//   A contract wallet (EIP-1271) has no key of its own to recover, so it cannot start a session; the offer says so
//   before payment.

import crypto from 'node:crypto'
import { keccak256, recoverDigest } from '../evm/core/stocks/eip712.mjs'

export const SESSION_PATH = '/api/key30/session'
/** A session lasts an hour; then the holder signs again (owner, 19.12). */
export const SESSION_MS = 60 * 60e3
/** A challenge must be signed within five minutes. */
export const NONCE_MS = 5 * 60e3
/** At most this many challenges a minute for one key from one client. */
export const CHALLENGES_PER_MINUTE = 10
/** More counted replacements than this within FREEZE_WINDOW_MS freeze the key. */
export const FREEZE_AFTER = 6
export const FREEZE_WINDOW_MS = 60 * 60e3
/** How long this process holds a freeze it wrote to the record by itself, before the record (re-read) decides alone. */
export const FREEZE_HOLD_MS = 2 * 60e3
/** pos_ps_<key id: 8 hex>_<43 base64url characters, 32 bytes> */
export const SESSION_RE = /^pos_ps_([0-9a-f]{8})_([A-Za-z0-9_-]{43})$/
/** <16 random hex><12 hex: issued at, ms><32 hex: HMAC of this process over kind, subject, random and time> */
const NONCE_RE = /^([0-9a-f]{16})([0-9a-f]{12})([0-9a-f]{32})$/
const SIG_RE = /^0x[0-9a-fA-F]{130}$/
/** A client's own name for itself, sent with the challenge and signed in it: 16 to 64 of [A-Za-z0-9_-]. */
export const CLIENT_RE = /^[A-Za-z0-9_-]{16,64}$/
/** At most this many spent nonces are held (each for five minutes); past it, sessions wait rather than forget one. */
export const SPENT_MAX = 200_000
/** At most this many spent nonces of one key (or one payment) are held: one key cannot use up SPENT_MAX for all. */
export const SPENT_PER_KEY = 500
/** At most this many signatures that are not the payer's, from one client a minute; past it, 429. */
export const BAD_SIGNATURES_PER_MINUTE = 20
const FROZEN_ERROR = 'this key is frozen: its sessions were replaced too often from different clients, as if two consumers used it. Write to hello@proofofstock.com with the key id'
export const NO_PAYER_ERROR = 'this key has no paying wallet on record (it was issued before keys were bound to their buyer), so no session can start; write to hello@proofofstock.com with the key id'

const sha = (s) => 'sha256:' + crypto.createHash('sha256').update(String(s), 'utf8').digest('hex')
/** The paying wallet as the key's record keeps it: a salted SHA-256 of the lower-case address. */
export const payerHashOf = (salt, address) => sha(String(salt) + '\n' + String(address).toLowerCase())
export const newPayerSalt = () => crypto.randomBytes(16).toString('hex')
/** Whether a key's record names its paying wallet (a key sold before binding does not). */
export const hasPayer = (rec) => Boolean(rec) && /^[0-9a-f]{32}$/.test(String(rec.payer_salt || '')) && /^sha256:[0-9a-f]{64}$/.test(String(rec.payer_hash || ''))

/** The EIP-191 digest of a message, as personal_sign signs it. */
export function personalDigest (message) {
  const body = Buffer.from(String(message), 'utf8')
  return keccak256(Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${body.length}`, 'utf8'), body]))
}

/** The signer of an EIP-191 signature, or null. v of 0/1 is read as 27/28 (some wallets sign so). */
export function signerOf (message, signature) {
  if (typeof signature !== 'string' || !SIG_RE.test(signature)) return null
  let s = signature.toLowerCase()
  const v = parseInt(s.slice(130), 16)
  if (v === 0 || v === 1) s = s.slice(0, 130) + (v + 27).toString(16)
  try { return recoverDigest(personalDigest(message), s) } catch (_) { return null }
}

/**
 * The text signed: this site, what it is for, its subject (a key id, or a payment ref for a reissue), our nonce and the
 * challenge's end. Moves no funds.
 */
export function challengeText ({ kind = 'session', host, origin, subject, nonce, issuedAt, expiresAt, client = null }) {
  const head = kind === 'reissue'
    ? [`${host} asks you to sign with the wallet that paid for payment ${subject}, to replace its 30-day key that did not reach you.`,
        'This signature moves no funds and approves nothing. Any earlier key of this payment stops working.',
        '',
        `URI: ${origin}/api/key30`,
        `Payment: ${subject}`]
    : [`${host} asks you to sign in with the wallet that paid for the 30-day key ${subject}.`,
        'This signature moves no funds and approves nothing. It starts one session for this key and ends any other.',
        '',
        `URI: ${origin}${SESSION_PATH}`,
        `Key: ${subject}`]
  return [...head, ...(client ? [`Client: ${client}`] : []), `Nonce: ${nonce}`, `Issued At: ${issuedAt}`, `Expiration Time: ${expiresAt}`].join('\n')
}

/**
 * The sessions of 30-day keys, in memory.
 * @param {object} o
 * @param {string} o.host     the site's host, as the challenge names it (proofofstock.com)
 * @param {string} o.origin   the site's origin and base path, as the challenge's URI names it
 * @param {() => number} [o.now]
 * @param {(line: string) => void} [o.log]
 * @param {(id: string, at: number) => boolean} [o.onFreeze]  writes the freeze to the key's record and alerts the owner;
 *   true when the record now says frozen (this process then defers to the record after FREEZE_HOLD_MS)
 * @param {number} [o.spentMax]  how many spent nonces are held at most (SPENT_MAX; smaller in tests)
 * @param {number} [o.spentPerKey]  how many of one key or payment (SPENT_PER_KEY; smaller in tests)
 */
export function createKey30Sessions ({ host, origin, now = () => Date.now(), log = () => {}, onFreeze = () => false, spentMax = SPENT_MAX, spentPerKey = SPENT_PER_KEY }) {
  if (!host || !origin) throw new Error('the key sessions need the site\'s host and origin')
  const secret = crypto.randomBytes(32)
  // Both maps are kept in time order and swept from the front, so each request costs O(1) amortised (outside review,
  // 19.12, r7): `spent` holds a nonce until five minutes after it was spent (never less than its own life left);
  // `asked` is re-inserted on every use, so its oldest entries come first.
  const spent = new Map() // nonce -> [held until (ms), subject]: a nonce is spent by the payer's signature
  const spentBy = new Map() // `${kind}|${subject}` -> spent nonces held
  const misses = new Map() // ip hash -> times a signature that is not the payer's came from it in the last minute
  const asked = new Map() // `${kind}|${subject}|${ip hash}` -> times asked in the last minute
  const byKey = new Map() // key id -> { hash, exp, client, replaced: [{ hash, exp }], switches: [ms] }
  const frozen = new Map() // key id -> held until (ms); Infinity when the record could not be written
  const unwritten = new Set() // key ids frozen here whose record write failed: retried until it is written
  // The address is hashed with a salt of this process: a log line can say "the same client" or "another", never which.
  const ipSalt = crypto.randomBytes(16).toString('hex')
  const clientOf = (ip) => crypto.createHash('sha256').update(ipSalt + String(ip || '')).digest('hex').slice(0, 12)
  const macOf = (kind, subject, rand, at, client = '') => crypto.createHmac('sha256', secret).update(`${kind}\n${subject}\n${rand}\n${at}\n${client}`).digest('hex').slice(0, 32)
  // Who counts as the same consumer: the client's own signed name when it gives one, else its address (hashed).
  const consumerOf = (client, ip) => (client ? 'c' + crypto.createHash('sha256').update(ipSalt + '\nclient\n' + client).digest('hex').slice(0, 11) : clientOf(ip))

  function sweep (t) {
    for (const [n, [exp, by]] of spent) {
      if (exp > t) break
      spent.delete(n)
      const left = (spentBy.get(by) || 1) - 1
      if (left > 0) spentBy.set(by, left); else spentBy.delete(by)
    }
    for (const [k, list] of asked) { if (t - list[list.length - 1] < 60e3) break; asked.delete(k) }
    for (const [k, list] of misses) { if (t - list[list.length - 1] < 60e3) break; misses.delete(k) }
  }

  const no = (status, error, keyStatus, extra = {}) => ({ ok: false, status, error, key_status: keyStatus, ...extra })

  /**
   * A challenge for a subject the caller has already checked: a key id (kind 'session') or a payment ref ('reissue').
   * @returns {{ ok: true, nonce: string, message: string, expires_at: string } | { ok: false, status: number, error: string, key_status: string, retry_after_s?: number }}
   */
  function challenge ({ kind = 'session', subject, ip = '', client = null }) {
    const t = now()
    sweep(t)
    if (client != null && !CLIENT_RE.test(String(client))) return no(400, 'client must be 16 to 64 characters of A-Z, a-z, 0-9, _ and -', 'bad_client')
    const k = `${kind}|${subject}|${clientOf(ip)}`
    const list = (asked.get(k) || []).filter((x) => t - x < 60e3)
    if (list.length >= CHALLENGES_PER_MINUTE) return no(429, 'too many challenges for this key from here; wait a minute', 'challenge_wait', { retry_after_s: 60 })
    list.push(t)
    asked.delete(k)
    asked.set(k, list)
    if (asked.size > 100_000) asked.delete(asked.keys().next().value)
    const rand = crypto.randomBytes(8).toString('hex'), at = t.toString(16).padStart(12, '0')
    const nonce = rand + at + macOf(kind, subject, rand, at, client || '')
    const message = challengeText({ kind, host, origin, subject, nonce, issuedAt: new Date(t).toISOString(), expiresAt: new Date(t + NONCE_MS).toISOString(), client })
    return { ok: true, nonce, message, expires_at: new Date(t + NONCE_MS).toISOString() }
  }

  /** The signer of a challenge of ours, spent now; or the refusal. */
  // A nonce is spent, and counted against its key's share, only by a signature of the payer (coordinator audit, 20.12):
  // anyone holding the key alone could otherwise burn the payer's share with bad signatures and lock the payer out. A
  // signature that is not the payer's costs nothing of the key's; it is capped per client instead
  // (BAD_SIGNATURES_PER_MINUTE), and the nonce stays good for the payer until it expires.
  function signedBy ({ kind, subject, nonce, signature, client = null, ip = '', isPayer }) {
    const t = now()
    sweep(t)
    const m = NONCE_RE.exec(String(nonce || ''))
    const bad = no(401, 'this challenge is not ours, used or expired (or asked with another client); ask for a new one (POST with no nonce)', 'bad_nonce')
    if (!m) return bad
    if (client != null && !CLIENT_RE.test(String(client))) return bad
    const at = parseInt(m[2], 16)
    const want = Buffer.from(macOf(kind, subject, m[1], m[2], client || '')), got = Buffer.from(m[3])
    if (!crypto.timingSafeEqual(want, got)) return bad
    if (!(at <= t && t < at + NONCE_MS)) return bad
    if (spent.has(m[0])) return bad
    // The signature first, then the client's bucket (coordinator audit, 20.12, r10): only signatures that are not the
    // payer's are counted and refused, so the payer's own goes through even from an address whose bucket others filled
    // (a shared or carrier-grade NAT address).
    const who = clientOf(ip)
    const tries = (misses.get(who) || []).filter((x) => t - x < 60e3)
    const miss = (answer) => {
      if (tries.length >= BAD_SIGNATURES_PER_MINUTE) return no(429, 'too many signatures that are not the paying wallet\'s from here; wait a minute', 'signature_wait', { retry_after_s: 60 })
      tries.push(t); misses.delete(who); misses.set(who, tries); if (misses.size > 100_000) misses.delete(misses.keys().next().value)
      return answer
    }
    const message = challengeText({ kind, host, origin, subject, nonce: m[0], issuedAt: new Date(at).toISOString(), expiresAt: new Date(at + NONCE_MS).toISOString(), client })
    const signer = signerOf(message, signature)
    if (!signer) return miss(no(401, 'the signature does not read: sign the challenge message with personal_sign (EIP-191), from an ordinary wallet (a contract wallet cannot sign one)', 'bad_signature'))
    const payer = isPayer(signer)
    if (payer !== true) return miss(payer || no(401, 'this signature is not from the wallet that paid', 'not_the_payer'))
    // Full: wait rather than forget a spent nonce (a forgotten one could be signed twice).
    const by = `${kind}|${subject}`
    if (spent.size >= spentMax || (spentBy.get(by) || 0) >= spentPerKey) return no(503, 'too many sessions are being started right now; try again in a minute', 'busy', { retry_after_s: 60 })
    // Spent by the payer's signature: never signed twice. Held NONCE_MS from now (never less than its own life left), so
    // the map stays in time order.
    spent.set(m[0], [t + NONCE_MS, by])
    spentBy.set(by, (spentBy.get(by) || 0) + 1)
    return { ok: true, signer }
  }

  const isFrozen = (id) => (frozen.get(String(id)) || 0) > now()

  /**
   * A session for a key, against a signed challenge. `record` is the key's record: its id, payer_salt and payer_hash.
   * @returns {{ ok: true, session: string, expires_at: string, replaced: boolean, takeover: boolean, takeovers_left: number } | { ok: false, status: number, error: string, key_status: string }}
   */
  function open ({ record, nonce, signature, ip = '', network = null, client = null }) {
    const id = String(record && record.id || '')
    if (isFrozen(id) || (record && record.frozen_at)) return no(403, FROZEN_ERROR, 'frozen')
    if (!hasPayer(record)) return no(403, NO_PAYER_ERROR, 'no_payer_on_record')
    const isPayer = (signer) => {
      const a = Buffer.from(payerHashOf(record.payer_salt, signer)), b = Buffer.from(String(record.payer_hash))
      return (a.length === b.length && crypto.timingSafeEqual(a, b)) || no(401, 'this signature is not from the wallet that paid for this key', 'not_the_payer')
    }
    const s = signedBy({ kind: 'session', subject: id, nonce, signature, client, ip, isPayer })
    if (!s.ok) return s
    const t = now(), consumer = consumerOf(client, ip)
    const prev = byKey.get(id)
    const live = prev && prev.exp > t
    const st = { hash: '', exp: t + SESSION_MS, consumer, replaced: [], switches: [] }
    if (prev) {
      st.replaced = [...prev.replaced.filter((r) => r.exp > t), ...(live ? [{ hash: prev.hash, exp: prev.exp }] : [])].slice(-8)
      st.switches = prev.switches.filter((x) => t - x < FREEZE_WINDOW_MS)
    }
    // Only a live session taken over by another consumer counts: the payer renewing as itself never does. A client that
    // names itself in the signed challenge is the same consumer from any address (dual stack, rotating egress).
    if (live && prev.consumer !== consumer) {
      st.switches.push(t)
      const net = typeof network === 'function' ? network(ip) : null
      log(`[key30] session replaced for key ${id} from another client: client ${consumer}${net ? `, network ${String(net).slice(0, 60)}` : ''}, ${st.switches.length} in the last hour`)
      if (st.switches.length > FREEZE_AFTER) {
        byKey.delete(id)
        let written = false
        try { written = onFreeze(id, t) === true } catch (e) { log(`[key30] ALERT the freeze of key ${id} could not be noted: ${String(e && e.message || e).slice(0, 120)}`) }
        // Written, the record decides once this hold ends (a thaw on the host then takes effect); not written, this
        // process holds it and retries the write (retryFreezes) until the record has it.
        frozen.set(id, written ? t + FREEZE_HOLD_MS : Infinity)
        if (!written) unwritten.add(id)
        log(`[key30] ALERT key ${id} frozen: its session was replaced ${st.switches.length} times in an hour from different clients${written ? '' : '; the record could not be written, so only this process holds the freeze'}`)
        return no(403, FROZEN_ERROR, 'frozen')
      }
    }
    const session = `pos_ps_${id}_${crypto.randomBytes(32).toString('base64url')}`
    st.hash = sha(session)
    byKey.set(id, st)
    // `takeover`: this session was counted (another consumer replaced a live one); `takeovers_left`: how many more in the
    // hour before the key freezes, so a client can see it coming (outside review, 19.12, r8).
    const takeover = Boolean(live && prev.consumer !== consumer)
    return { ok: true, session, expires_at: new Date(st.exp).toISOString(), replaced: Boolean(live), takeover, takeovers_left: Math.max(0, FREEZE_AFTER - st.switches.length) }
  }

  /**
   * Whether a reissue of a payment's key is signed by the wallet that paid (the payment module's own payer).
   * @returns {{ ok: true } | { ok: false, status: number, error: string, key_status: string }}
   */
  function proveReissue ({ ref, payer, nonce, signature, ip = '' }) {
    if (!/^0x[0-9a-f]{40}$/.test(String(payer || ''))) return no(403, 'the paying wallet of this payment is not known, so its key cannot be replaced here; write to hello@proofofstock.com with the payment ref', 'no_payer_on_record')
    const s = signedBy({ kind: 'reissue', subject: ref, nonce, signature, ip, isPayer: (signer) => signer === String(payer).toLowerCase() || no(401, 'this signature is not from the wallet that paid for this payment', 'not_the_payer') })
    if (!s.ok) return s
    return { ok: true }
  }

  /**
   * A session token as a request carries it.
   * @returns {{ ok: true, id: string } | { ok: false, status: number, error: string, key_status: string }}
   */
  function verify (token) {
    const m = SESSION_RE.exec(String(token || '').trim())
    if (!m) return no(401, 'X-POS-Key is not a key of this server', 'unknown')
    const id = m[1]
    if (isFrozen(id)) return no(403, FROZEN_ERROR, 'frozen')
    const st = byKey.get(id), h = Buffer.from(sha(String(token).trim()))
    const eq = (x) => { const b = Buffer.from(String(x)); return b.length === h.length && crypto.timingSafeEqual(b, h) }
    if (st && eq(st.hash)) {
      if (st.exp > now()) return { ok: true, id }
      return no(401, `this session expired; start a new one: POST ${SESSION_PATH} with the key and a signature from the wallet that paid`, 'session_expired')
    }
    if (st && st.replaced.some((r) => eq(r.hash))) return no(401, 'session replaced: a newer session was started for this key, and a key works for one consumer at a time', 'session_replaced')
    return no(401, `this session is not known (it ended, or the server restarted); start a new one: POST ${SESSION_PATH}`, 'session_unknown')
  }

  /**
   * Writes again each freeze whose record write failed (coordinator audit, 19.12, r6): once written, the record decides
   * after the usual hold, so the owner's thaw works. The caller runs it on a timer and on each session request.
   * @returns {number} how many are still unwritten
   */
  function retryFreezes () {
    for (const id of [...unwritten]) {
      let ok = false
      try { ok = onFreeze(id, now(), { retry: true }) === true } catch (_) {}
      if (ok) { unwritten.delete(id); frozen.set(id, now() + FREEZE_HOLD_MS); log(`[key30] the freeze of key ${id} is now written to its record`) }
    }
    return unwritten.size
  }

  /**
   * Ends a key's live session at once (its key replaced: the earlier key stops, and so does what it opened), keeping
   * the key's count toward a freeze: the next session is not a takeover, and the count is never reset.
   */
  /** Gives back a reissue nonce whose answer was not written (a 503 or a refusal known after it): good again until its end. */
  function release (nonce) {
    return spent.delete(String(nonce || ''))
  }

  function endSessions (id) {
    const st = byKey.get(String(id)), t = now()
    if (!st || !(st.exp > t)) return false
    st.replaced = [...st.replaced.filter((r) => r.exp > t), { hash: st.hash, exp: st.exp }].slice(-8)
    st.hash = ''
    st.exp = t
    return true
  }

  return { challenge, open, proveReissue, verify, isFrozen, retryFreezes, endSessions, release, frozenError: FROZEN_ERROR }
}
