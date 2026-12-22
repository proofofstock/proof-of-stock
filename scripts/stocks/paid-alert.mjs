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
//   6. Each line may also name what the payment was for (apps/payment-context.mjs, owner, 22.12): the route template or
//      MCP tool that asked for it and a client family from a closed list, never a query or a User-Agent. A pass gets a
//      second line when it ends (kind payment_end, its own ref): units used and its top routes; a key30 or case payment
//      one line on how its request was answered.
//
// Its own kind, not an alarm: the key x402:paid:<ref> has the level `paid` (💵) in scripts/lib/severity.mjs.
// ⚠ NEVER IN THE TEXT: the payer's address or the transaction hash. The ref is the one the reconcile record shows
//   (scripts/stocks/x402-ref.mjs <ref> finds the payment on the host).
import fs from 'node:fs'
import path from 'node:path'
import { sendTelegram } from '../lib/alert.mjs'
import { emojiOf } from '../lib/severity.mjs'
import { isEntryPoint } from '../lib/invoked-directly.mjs'
import { isPayName } from '../lib/payment-names.mjs'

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

/**
 * What each payment was for (apps/payment-context.mjs, owner, 22.12): the trigger is a name of
 * scripts/lib/payment-names.mjs (a route of ours, a family's template, an MCP method or tool), the client a family from
 * a closed list kept here, so this script, which runs apart from stp-web, never imports the site to check a line.
 */
export const CLIENT_FAMILIES = Object.freeze(['x402-fetch', 'x402-axios', 'x402-python', 'x402-other', 'mcp-client', 'python-httpx', 'python-requests', 'python-aiohttp', 'python-other', 'node-fetch', 'axios', 'go-http', 'curl', 'wget', 'bot', 'browser', 'none', 'other'])
export const END_OFFERS = Object.freeze({ pass: 'Pass', history: 'History pass', key30: '30-day key payment', case: 'Case context payment' })
const contextOf = (e) => ({
  ...(e.trigger !== undefined && isPayName(e.trigger) ? { trigger: String(e.trigger) } : {}),
  ...(e.client !== undefined && CLIENT_FAMILIES.includes(e.client) ? { client: e.client } : {}),
})
const count = (v) => Number.isSafeInteger(v) && v >= 0 && v <= 1e12
/** A payment's end line (apps/payment-context.mjs): its own ref, the payment's ref, counts and route templates only. */
function endEvent (e) {
  const ref = String(e.ref ?? ''), paidRef = String(e.paid_ref ?? ''), at = String(e.at ?? '')
  if (!REF_RE.test(ref) || !REF_RE.test(paidRef) || ref === paidRef || !ISO_RE.test(at) || !Number.isFinite(Date.parse(at)) || !Object.hasOwn(END_OFFERS, e.offer)) return null
  const o = { kind: 'payment_end', ref, paid_ref: paidRef, at, offer: e.offer, ...(CLIENT_FAMILIES.includes(e.client) ? { client: e.client } : {}), ...(e.own === true ? { own: true } : {}) }
  if (e.offer === 'pass' || e.offer === 'history') {
    if (!count(e.used) || !count(e.calls) || (e.total !== undefined && !(count(e.total) && e.total > 0))) return null
    const routes = Array.isArray(e.routes) ? e.routes.slice(0, 5).filter((x) => Array.isArray(x) && x.length === 2 && isPayName(x[0]) && count(x[1]) && x[1] > 0).map(([k, v]) => [String(k), v]) : []
    return { ...o, used: e.used, ...(e.total !== undefined ? { total: e.total } : {}), calls: e.calls, routes, ...(e.partial === true ? { partial: true } : {}) }
  }
  return { ...o, ...(Number.isInteger(e.status) && e.status >= 100 && e.status <= 599 ? { status: e.status } : {}) }
}

/** The event as it may be written and sent: these fields only, each checked, or null. */
export function paidEvent (e) {
  if (!e || typeof e !== 'object') return null
  if (e.kind === 'payment_end') return endEvent(e)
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
  if (e.offer !== undefined) return Object.hasOwn(PAID_OFFER, e.offer) && e.passMinutes === undefined && e.passRate === undefined ? { ref, atomic, offer: e.offer, via, at, ...contextOf(e) } : null
  if (!Number.isSafeInteger(passMinutes) || passMinutes <= 0 || !Number.isSafeInteger(passRate) || passRate <= 0) return null
  return { ref, atomic, passMinutes, passRate, via, at, ...contextOf(e) }
}

/** USDC from its six-decimal integer: at least two decimals, no trailing zeros past them ("0.01", "0.10", "1.234567"). */
export function formatUsdc (atomic) {
  const a = BigInt(atomic), whole = a / 1_000_000n
  let frac = (a % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '')
  if (frac.length < 2) frac = frac.padEnd(2, '0')
  return `${whole}.${frac}`
}

export const paidKey = (e) => (e.kind === 'key30_frozen' ? `key30:frozen:${e.ref}` : `x402:paid:${e.ref}`) // a payment_end line is paid too

/** A route template as the end line names it: `/api/simulate` as `simulate`, `mcp:scan_wallet` as `mcp scan_wallet`. */
export const routeLabel = (t) => (t.startsWith('mcp:') ? 'mcp ' + t.slice(4) : t.startsWith('/api/') ? t.slice(5) : t)
const contextText = (e) => (e.trigger ? `. Trigger: ${e.trigger}` : '') + (e.client ? `. Client: ${e.client}` : '')

/** A payment's end line: what the pass was used for, or how a key30 or case request was answered. */
export function endText (e) {
  const coin = emojiOf(paidKey(e))
  const client = `Client: ${e.client || 'unknown'}${e.own ? ', our own wallet' : ''}`
  if (e.offer === 'pass' || e.offer === 'history') {
    const routes = e.routes.length ? ': ' + e.routes.map(([k, v]) => `${v} ${routeLabel(k)}`).join(', ') : ''
    const partial = e.partial ? ' (counted up to a restart: the last minute before it may be missing)' : ''
    return `${coin} ${END_OFFERS[e.offer]} ended: used ${e.used}${e.total ? ` of ${e.total}` : ''} units over ${e.calls} call${e.calls === 1 ? '' : 's'}${routes}${partial}. ${client}. Payment ref ${e.paid_ref}`
  }
  return `${coin} ${END_OFFERS[e.offer]}: the paid request was answered ${e.status ? e.status : 'with a status not known'}. ${client}. Payment ref ${e.paid_ref}`
}

/** The message: the amount, what was bought, how it was settled, the ref, and what triggered it. Nothing else. */
export function paidText (e) {
  if (e.kind === 'payment_end') return endText(e)
  if (e.kind === 'key30_frozen') return `${emojiOf(paidKey(e))} 30-day key ${e.id} frozen: its session was replaced too often within an hour, as if two consumers shared it. Payment ref ${e.paid_ref}. It stays frozen until its frozen_at is cleared in partner-keys.json.${e.written === false ? '. The freeze could not be written to its record: only the running server holds it, and it retries the write; a restart before that ends it' : ''}`
  const coin = emojiOf(paidKey(e))
  const amount = `${e.atomic === null ? 'amount unknown (not read from the chain)' : formatUsdc(e.atomic) + ' USDC'}`
  if (e.offer) return `${coin}${coin}${coin} Payment received: ${amount}, ${PAID_OFFER[e.offer]}, ${PAID_VIA[e.via]}, ref ${e.ref}${contextText(e)}`
  return `${coin}${coin}${coin} Payment received: ${amount}, a ${e.passMinutes}-minute pass (${e.passRate} units a minute), ${PAID_VIA[e.via]}, ref ${e.ref}${contextText(e)}`
}

// The outbox is written by two users (deployment/WEB-USER.md): stp-web appends and stp-paid-alert (pos) trims, which
// renames the file aside and writes a fresh one. Their shared group, stp-paid, is the directory's (setgid, 2770), so a
// file either of them makes is the group's; this gives it the group's read and write (0660) whatever the process umask
// (stp-web's is 0077), so the other user can still append to it or trim it. Set by fchmod on the file it has just
// made, never on one it found: a user cannot chmod the other's file. The group holds these two units and no user.
export const OUTBOX_MODE = 0o660
// ⚠ EACH USER CAN WRITE THE DIRECTORY, SO EACH IS A THREAT TO THE OTHER (pre-merge review of #702). A stp-web taken over
//   could put outbox.jsonl or outbox.jsonl.trim there as a link to a file of pos (the sent record, the heartbeat): the
//   alert would follow it and append into pos's state, or read it as an outbox. So every open of the outbox refuses to
//   follow a link (O_NOFOLLOW: ELOOP) and checks what it opened (fstat): a regular file with one name, or it is refused
//   (ENOTREG), and the run fails loudly (exit 1, stp-alert@). A hard link to pos's file is refused by its link count
//   (and by the kernel's protected_hardlinks, which keeps a user from linking a file it does not own).
const NOFOLLOW = fs.constants.O_NOFOLLOW || 0
// ⚠ AND NEVER BLOCKS (review of #702). A fifo planted at the name would hold openSync until something opened the other
//   end, and in stp-web that is the event loop: the site would stop answering. O_NONBLOCK opens a fifo at once (or
//   fails, ENXIO, for writing with no reader), and the fstat below refuses it. On a regular file it changes nothing.
const NONBLOCK = fs.constants.O_NONBLOCK || 0
const notPlain = (file) => Object.assign(new Error(`${path.basename(file)} is not a plain file of its own (a link?): refused`), { code: 'ENOTREG' })
/** Open the outbox (or its aside copy) by flags, never through a link, and only when it is a regular file with one name. */
export function openPlain (file, flags, mode) {
  const fd = fs.openSync(file, flags | NOFOLLOW | NONBLOCK, mode)
  let st
  try { st = fs.fstatSync(fd) } catch (e) { fs.closeSync(fd); throw e }
  if (!st.isFile() || st.nlink !== 1) { fs.closeSync(fd); throw notPlain(file) }
  return fd
}
const { O_WRONLY, O_APPEND, O_CREAT, O_EXCL, O_RDONLY } = fs.constants
/** Write all of data to fd: writeSync may write less than it was given (a full disk, a signal), and the rest is not lost. */
export function writeAll (fd, data, write = fs.writeSync) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8')
  let off = 0
  while (off < buf.length) {
    const n = write(fd, buf, off, buf.length - off)
    if (!(n > 0)) throw Object.assign(new Error(`the outbox took ${off} of ${buf.length} bytes and then none`), { code: 'ESHORTWRITE' })
    off += n
  }
  return off
}
// io: the calls a test replaces (write, fchmod) and this process's uid (null where there is none: Windows).
const myUid = () => (typeof process.getuid === 'function' ? process.getuid() : null)
export function appendShared (file, data, { write = fs.writeSync, fchmod = fs.fchmodSync, uid = myUid() } = {}) {
  let fd = null, made = false
  try {
    // O_EXCL never follows a link: one planted at the name is EEXIST, and the open below refuses it.
    fd = openPlain(file, O_WRONLY | O_APPEND | O_CREAT | O_EXCL, OUTBOX_MODE)
    made = true
  } catch (e) {
    if (!e || e.code !== 'EEXIST') throw e
    fd = openPlain(file, O_WRONLY | O_APPEND)
  }
  try {
    // On every open, the file made now and the one found: a file this user owns is put back to the group's read-write
    // whatever made it (a 0077 umask, an older release). Only one failure is let pass: EPERM on a file this process
    // found and does not own, the other user's, whose owner sets it at its own next open. Any other (on a file made
    // now, on one of its own, or any error but EPERM) is thrown before a byte is written: a line in a file the other
    // unit cannot read is a payment unsaid, so appendPaid says false and the site logs an ALERT.
    try { fchmod(fd, OUTBOX_MODE) } catch (e) {
      const theirs = !made && e && e.code === 'EPERM' && uid !== null && fs.fstatSync(fd).uid !== uid
      if (!theirs) throw Object.assign(new Error(`the outbox's mode could not be set (${(e && e.code) || e}): nothing written, the other unit might not read it`), { code: 'EMODE', cause: e })
    }
    writeAll(fd, data, write)
  } finally { fs.closeSync(fd) }
}

/** stp-web's side: one line to the outbox. Never throws; false when it could not be written (said by the caller). */
export function appendPaid (file, event, io) {
  const e = paidEvent(event)
  if (!file || !e) return false
  try {
    // The directory is never made here: it is shared by group (2770 stp-web:stp-paid, deployment/tmpfiles.d/
    // stp-web-user.conf), and one made by this process would be 0700 and its own, so the alert could not read it while
    // this said true. Missing, the line is not written and the caller logs an ALERT.
    appendShared(file, JSON.stringify(e) + '\n', io)
    return true
  } catch (_) { return false }
}

// The outbox and its aside copy only: read through openPlain, never through a link.
const readText = (file) => {
  let fd
  try { fd = openPlain(file, O_RDONLY) } catch (e) { if (e && e.code === 'ENOENT') return ''; throw e }
  try { return fs.readFileSync(fd, 'utf8') } finally { fs.closeSync(fd) }
}
// Whether a name is there at all, a link included (existsSync follows a link, and says no for one that points nowhere).
const present = (file) => { try { fs.lstatSync(file); return true } catch (e) { if (e && e.code === 'ENOENT') return false; throw e } }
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
    if (keep.length) appendShared(file, keep.join(''))
    fs.unlinkSync(aside)
  }
  if (present(aside)) fold() // a trim an earlier run left half done (a link there is refused by fold's read)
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
// A link or a second name where the outbox should be: said as what it is, since only a process that can write the
// directory (stp-web or this unit) can have put it there.
const refusedLink = (e) => (e && (e.code === 'ELOOP' || e.code === 'ENOTREG' || e.code === 'ENXIO') ? `the outbox or its aside copy is a link or not a plain file (${e.code}): refused, nothing read or written through it; look at the outbox directory (STP_X402_PAID_OUTBOX) and its .trim` : null)

export async function sendPaid ({ outbox, state = DEFAULT_STATE, now = Date.now, send = sendTelegram, log = (m) => process.stderr.write(m + '\n'), env = process.env, writeImpl = writeSent } = {}) {
  const res = { sent: 0, skipped: 0, failed: 0, trimmed: 0 }
  if (!outbox) return { ...res, error: 'no outbox (STP_X402_PAID_OUTBOX)' }
  let rec, events
  try { rec = readSent(state) } catch (e) { return { ...res, error: `the sent record ${state} is unreadable (${String(e && e.message || e).slice(0, 80)}): nothing sent, so nothing is said twice` } }
  try { events = readOutbox(outbox) } catch (e) { return { ...res, error: refusedLink(e) || `the outbox is unreadable (${String(e && e.code || e && e.message || e).slice(0, 40)})` } }
  const t = now()
  for (const [ref, at] of Object.entries(rec.sent)) if (!REF_RE.test(ref) || !Number.isFinite(at) || t - at > KEEP_SENT_MS) delete rec.sent[ref]
  const write = () => { try { writeImpl(state, rec); return null } catch (err) { return String(err && err.code || err && err.message || err).slice(0, 40) } }
  // Payment lines first, a pass's end line after them (review of #708): the run's MAX_PER_RUN is spent on payments, and
  // an end line waits a minute rather than a payment.
  const unsent = events.filter((e) => rec.sent[e.ref] == null)
  const pending = [...unsent.filter((e) => e.kind !== 'payment_end'), ...unsent.filter((e) => e.kind === 'payment_end')]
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
    try { res.trimmed = trimOutbox(outbox, rec, t) } catch (e) { return { ...res, error: refusedLink(e) || `the outbox could not be trimmed (${String(e && e.code || e && e.message || e).slice(0, 40)})` } }
  }
  return res
}

if (isEntryPoint(import.meta.url)) {
  const r = await sendPaid({ outbox: process.env.STP_X402_PAID_OUTBOX || '', state: process.env.STP_PAID_ALERT_STATE || DEFAULT_STATE })
  if (r.error) { process.stderr.write(`[paid-alert] ${r.error}\n`); process.exitCode = 1 }
}
