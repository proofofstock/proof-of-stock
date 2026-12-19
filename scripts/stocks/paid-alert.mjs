// scripts/stocks/paid-alert.mjs: one Telegram message to the owner for every paid pass (owner, 15.12: whenever
// anyone pays us in USDC, an alert with dollar emoji and the amount).
//
// The route, and why:
//   1. The payment module (evm/core/stocks/x402.mjs) calls `onPaid` once for every pass it grants against USDC that
//      reached payTo: our own settlement, the CDP facilitator's, a payment found on chain (a preemption, a retry), a late
//      settlement reconciled. Never for a payment refused, unknown, or not taken. It hands over the payment's ref, the
//      settled amount in USDC's six decimals, the pass and how it was settled: never the payer or the transaction.
//   2. stp-web appends that event, checked again here (paidEvent), to a local file of its own, STP_X402_PAID_OUTBOX
//      (/var/lib/stp-paid/outbox.jsonl on the host, 0700 for pos). stp-web holds no bot token, and should not: it is the
//      process that faces the internet. Nor can the public /api/status carry it: the time and amount of a payment to
//      payTo name its transaction on chain, and so its payer.
//   3. This script, run every minute by stp-paid-alert.timer as pos, reads the outbox and sends each event it has not
//      sent yet through the owner-alert path the host already has (scripts/lib/alert.mjs sendTelegram: the same bot
//      token credential and chat as stp-health). What it sent is kept by ref in STP_PAID_ALERT_STATE
//      (/var/lib/stp-alerts/paid-sent.json), so a restart, a second line for the same payment or a re-run never says it
//      twice. The ref is written there BEFORE the message goes (outside audit, 15.12): a record that cannot be written
//      sends nothing, so a full or read-only disk can never repeat a payment every minute. The price is the other way
//      round: a process that dies between that write and Telegram loses that one message (the journal names its ref).
//   4. Telegram refusing run after run (no token drop-in, a wrong chat) is an error after PAID_REFUSED_MAX runs in a
//      row (exit 1, so stp-alert@ and stp-health see it), not a green timer for weeks.
//   5. The outbox is trimmed once its lines are sent or past MAX_AGE_MS: it holds only what is still to be said. It is
//      renamed aside first, so a line stp-web appends meanwhile is never lost.
//
// Its own kind, not an alarm: the key x402:paid:<ref> has the level `paid` (💵) in scripts/lib/severity.mjs.
// ⚠ NEVER IN THE TEXT: the payer's address or the transaction hash. The ref is the one the reconcile record shows
//   (scripts/stocks/x402-ref.mjs <ref> finds the payment on the host).
import fs from 'node:fs'
import path from 'node:path'
import { sendTelegram } from '../lib/alert.mjs'
import { emojiOf } from '../lib/severity.mjs'
import { isEntryPoint } from '../lib/invoked-directly.mjs'

export const REF_RE = /^[0-9a-f]{32}$/
export const PAID_VIA = Object.freeze({ own: 'our own settlement', cdp: 'settled by the CDP facilitator', found: 'found on chain', late: 'a late settlement, reconciled', unknown: 'by a route the payment module did not name' })
/** Telegram refusing this many runs in a row is an error (exit 1), so the owner hears that the alert does not reach them. */
export const PAID_REFUSED_MAX = 5
/** An event older than this is not sent any more (the timer was down for a week): it is said in the journal instead. */
export const MAX_AGE_MS = 7 * 86400e3
/** What was sent is remembered this long, longer than MAX_AGE_MS, so nothing is said twice. */
export const KEEP_SENT_MS = 30 * 86400e3
/** At most this many messages a run; the rest go a minute later. */
export const MAX_PER_RUN = 20
export const DEFAULT_STATE = '/var/lib/stp-alerts/paid-sent.json'

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/
/** The named offers the payment module settles beside the pass (owner, 17.12 and 18.12), as the message names them. */
export const PAID_OFFER = Object.freeze({ key30: 'a 30-day key', case: 'a case context call' })

/** The event as it may be written and sent: these fields only, each checked, or null. */
export function paidEvent (e) {
  if (!e || typeof e !== 'object') return null
  // A 30-day key frozen (apps/stocks-key-session.mjs, owner, 19.12): its own ref (so the payment's own message is not
  // taken for it), the key's id and its payment's ref. No payer, no address, no amount.
  if (e.kind !== undefined) {
    const ref = String(e.ref ?? ''), paidRef = String(e.paid_ref ?? ''), id = String(e.id ?? ''), at = String(e.at ?? '')
    if (e.kind !== 'key30_frozen' || !REF_RE.test(ref) || !REF_RE.test(paidRef) || !/^[0-9a-f]{8}$/.test(id) || !ISO_RE.test(at) || !Number.isFinite(Date.parse(at))) return null
    // written: false when the freeze could not go into the key's record (only the running server holds it).
    if (e.written !== undefined && e.written !== false) return null
    return { kind: 'key30_frozen', ref, paid_ref: paidRef, id, at, ...(e.written === false ? { written: false } : {}) }
  }
  // atomic null: the module did not read the amount from the chain (outside audit, 15.12); said as unknown, never guessed.
  const ref = String(e.ref ?? ''), atomic = e.atomic === null ? null : String(e.atomic ?? ''), via = String(e.via ?? ''), at = String(e.at ?? '')
  const passMinutes = Number(e.passMinutes), passRate = Number(e.passRate)
  if (!REF_RE.test(ref) || (atomic !== null && (!/^[0-9]{1,30}$/.test(atomic) || BigInt(atomic) <= 0n))) return null
  if (!Object.hasOwn(PAID_VIA, via) || !ISO_RE.test(at) || !Number.isFinite(Date.parse(at))) return null
  // A named offer carries its name and no pass terms; a pass carries its terms and no name, exactly as before.
  if (e.offer !== undefined) return Object.hasOwn(PAID_OFFER, e.offer) && e.passMinutes === undefined && e.passRate === undefined ? { ref, atomic, offer: e.offer, via, at } : null
  if (!Number.isSafeInteger(passMinutes) || passMinutes <= 0 || !Number.isSafeInteger(passRate) || passRate <= 0) return null
  return { ref, atomic, passMinutes, passRate, via, at }
}

/** USDC from its six-decimal integer: at least two decimals, no trailing zeros past them ("0.01", "0.10", "1.234567"). */
export function formatUsdc (atomic) {
  const a = BigInt(atomic), whole = a / 1_000_000n
  let frac = (a % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '')
  if (frac.length < 2) frac = frac.padEnd(2, '0')
  return `${whole}.${frac}`
}

export const paidKey = (e) => (e.kind === 'key30_frozen' ? `key30:frozen:${e.ref}` : `x402:paid:${e.ref}`)

/** The message: the amount, what was bought, how it was settled, the ref. Nothing else. */
export function paidText (e) {
  if (e.kind === 'key30_frozen') return `${emojiOf(paidKey(e))} 30-day key ${e.id} frozen: its session was replaced too often within an hour, as if two consumers shared it. Payment ref ${e.paid_ref}. It stays frozen until its frozen_at is cleared in partner-keys.json.${e.written === false ? '. The freeze could not be written to its record: only the running server holds it, and it retries the write; a restart before that ends it' : ''}`
  const coin = emojiOf(paidKey(e))
  const amount = `${e.atomic === null ? 'amount unknown (not read from the chain)' : formatUsdc(e.atomic) + ' USDC'}`
  if (e.offer) return `${coin}${coin}${coin} Payment received: ${amount}, ${PAID_OFFER[e.offer]}, ${PAID_VIA[e.via]}, ref ${e.ref}`
  return `${coin}${coin}${coin} Payment received: ${amount}, a ${e.passMinutes}-minute pass (${e.passRate} units a minute), ${PAID_VIA[e.via]}, ref ${e.ref}`
}

/** stp-web's side: one line to the outbox. Never throws; false when it could not be written (said by the caller). */
export function appendPaid (file, event) {
  const e = paidEvent(event)
  if (!file || !e) return false
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    fs.appendFileSync(file, JSON.stringify(e) + '\n', { mode: 0o600 })
    return true
  } catch (_) { return false }
}

const readText = (file) => { try { return fs.readFileSync(file, 'utf8') } catch (e) { if (e && e.code === 'ENOENT') return ''; throw e } }
function eventsOf (raw) {
  const out = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    let j = null
    try { j = JSON.parse(line) } catch (_) { j = null }
    const e = paidEvent(j)
    if (e) out.push(e)
  }
  return out
}
// The outbox and a trim left half done (renamed aside, its rest not yet written back), read as one.
const readOutbox = (file) => eventsOf(readText(file + '.trim') + '\n' + readText(file))

/**
 * Keep in the outbox only the lines still to be said: not sent, not past MAX_AGE_MS. The file is renamed aside first,
 * so a line stp-web appends meanwhile goes to a fresh file and is kept; what is left of the aside copy is appended back.
 */
export function trimOutbox (file, rec, t) {
  const aside = file + '.trim'
  let dropped = 0
  // Write back what is left to say of the aside copy, then remove it.
  const fold = () => {
    const keep = [], seen = new Set()
    for (const e of eventsOf(readText(aside))) {
      if (rec.sent[e.ref] != null || t - Date.parse(e.at) > MAX_AGE_MS || seen.has(e.ref)) { dropped++; continue }
      seen.add(e.ref); keep.push(JSON.stringify(e) + '\n')
    }
    if (keep.length) fs.appendFileSync(file, keep.join(''), { mode: 0o600 })
    fs.unlinkSync(aside)
  }
  if (fs.existsSync(aside)) fold() // a trim an earlier run left half done
  try { fs.renameSync(file, aside) } catch (e) { if (e && e.code === 'ENOENT') return dropped; throw e }
  fold()
  return dropped
}

/** The sent record, { sent: { <ref>: <ms> } }. Missing is empty; unreadable throws (nothing is sent twice by guessing). */
export function readSent (file) {
  let raw
  try { raw = fs.readFileSync(file, 'utf8') } catch (e) { if (e && e.code === 'ENOENT') return { sent: {} }; throw e }
  const j = JSON.parse(raw)
  if (!j || typeof j !== 'object' || !j.sent || typeof j.sent !== 'object' || Array.isArray(j.sent)) throw new Error('the sent record is not { sent: {} }')
  const refused = Number.isSafeInteger(j.refusedRuns) && j.refusedRuns > 0 ? j.refusedRuns : 0
  return { sent: { ...j.sent }, ...(refused ? { refusedRuns: refused } : {}) }
}

function writeSent (file, s) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 })
  fs.renameSync(tmp, file)
}

/**
 * Send what the outbox holds and the sent record does not. Returns { sent, skipped, failed, trimmed, error? }.
 * The sent record is proven writable before the first message, and each ref is written to it before its message goes:
 * a record that cannot be written sends nothing (an error, exit 1, so stp-alert@ tells the owner), never the same
 * payment every minute. A message Telegram did not take is taken off the record again and stops the run (tried again
 * next minute); PAID_REFUSED_MAX such runs in a row are an error.
 */
export async function sendPaid ({ outbox, state = DEFAULT_STATE, now = Date.now, send = sendTelegram, log = (m) => process.stderr.write(m + '\n'), env = process.env, writeImpl = writeSent } = {}) {
  const res = { sent: 0, skipped: 0, failed: 0, trimmed: 0 }
  if (!outbox) return { ...res, error: 'no outbox (STP_X402_PAID_OUTBOX)' }
  let rec, events
  try { rec = readSent(state) } catch (e) { return { ...res, error: `the sent record ${state} is unreadable (${String(e && e.message || e).slice(0, 80)}): nothing sent, so nothing is said twice` } }
  try { events = readOutbox(outbox) } catch (e) { return { ...res, error: `the outbox is unreadable (${String(e && e.code || e && e.message || e).slice(0, 40)})` } }
  const t = now()
  for (const [ref, at] of Object.entries(rec.sent)) if (!REF_RE.test(ref) || !Number.isFinite(at) || t - at > KEEP_SENT_MS) delete rec.sent[ref]
  const write = () => { try { writeImpl(state, rec); return null } catch (err) { return String(err && err.code || err && err.message || err).slice(0, 40) } }
  const pending = events.filter((e) => rec.sent[e.ref] == null)
  if (pending.length) {
    const why = write()
    if (why) return { ...res, error: `the sent record ${state} cannot be written (${why}): nothing sent, so nothing is said every minute` }
  }
  for (const e of pending) {
    if (rec.sent[e.ref] != null) continue // a second line for the same payment
    if (t - Date.parse(e.at) > MAX_AGE_MS) { res.skipped++; continue }
    if (res.sent >= MAX_PER_RUN) break
    rec.sent[e.ref] = t
    const before = write()
    if (before) { delete rec.sent[e.ref]; return { ...res, error: `the sent record ${state} cannot be written (${before}): ref ${e.ref} not sent, so nothing is said twice` } }
    // Named before it goes (outside audit, 15.12): a run killed between the record and Telegram leaves this line, the one
    // trace of a message that may not have been said.
    log(`[paid-alert] sending: ref ${e.ref}`)
    const r = await send(paidText(e), { env })
    if (!r || r.ok !== true) {
      res.failed++
      delete rec.sent[e.ref]
      rec.refusedRuns = (rec.refusedRuns || 0) + 1
      const after = write()
      log(`[paid-alert] not sent (${String(r && r.why || 'no answer').slice(0, 60)}); tried again next run: ref ${e.ref}`)
      if (after) return { ...res, error: `Telegram did not take ref ${e.ref}, and the sent record could not be put back (${after}): that payment may not be said; the journal names it` }
      if (rec.refusedRuns >= PAID_REFUSED_MAX) return { ...res, error: `Telegram has not taken a payment alert for ${rec.refusedRuns} runs in a row (the bot token drop-in, or the chat): payments wait in the outbox` }
      break
    }
    res.sent++
    log(`[paid-alert] sent: ref ${e.ref}`)
  }
  if (res.sent && rec.refusedRuns) { delete rec.refusedRuns; const why = write(); if (why) return { ...res, error: `the sent record ${state} cannot be written (${why})` } }
  if (res.skipped) log(`[paid-alert] ${res.skipped} payment(s) on the outbox older than ${MAX_AGE_MS / 86400e3} days were not sent: the alert timer was down. They are dropped from the outbox now`)
  if (events.length > pending.length || res.skipped || res.sent) {
    try { res.trimmed = trimOutbox(outbox, rec, t) } catch (e) { return { ...res, error: `the outbox could not be trimmed (${String(e && e.code || e && e.message || e).slice(0, 40)})` } }
  }
  return res
}

if (isEntryPoint(import.meta.url)) {
  const r = await sendPaid({ outbox: process.env.STP_X402_PAID_OUTBOX || '', state: process.env.STP_PAID_ALERT_STATE || DEFAULT_STATE })
  if (r.error) { process.stderr.write(`[paid-alert] ${r.error}\n`); process.exitCode = 1 }
}
