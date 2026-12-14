#!/usr/bin/env node
// scripts/stocks/x402-ref.mjs: which payment on the x402 reconcile record a ref names. For the operator, on the host.
//
// /api/status/payments and the stp-health alert name every payment on the reconcile record by its ref alone: an HMAC
// of the payment's key (payer and authorization nonce) under the ledger's own salt, so nothing public leads to the
// payer, not even a transaction, whose calldata names it (outside audit, 12.12 and 15.12). The ledger holds the salt and
// the keys; this reads it and prints the payer, nonce and transaction of the entry a ref names, which is what a refund
// by hand needs. It prints to this terminal only.
//
// A record stays until the pass is granted, the chain shows nothing was taken, or a person marks it resolved: with
// --resolved, this appends the ref to <ledger>.resolved, which the payment module reads and takes the entry off. The
// module then keeps the ref as closed in its ledger for good, so a replay of the same payment header is never settled or
// granted again; only a payment already granted still answers its own pass, to the same client, while it lasts.
// --resolved writes the file as the ledger's own user (outside audit, 15.12): run as root (sudo), it hands the file to
// the ledger's owner and group, so the module (user pos) can read it. A ref already listed is not appended again.
// The ledger's directory is writable by the service user, so <ledger>.resolved and the ledger itself are opened without
// following a link, and anything but a regular file is refused (second pass): root never writes through a planted link.
// The advice is "do not refund yet" for every reason not named as refundable below, a new or unknown one included.
//
// Run: node scripts/stocks/x402-ref.mjs <ref> [ledger]              (ledger: STP_X402_STATE, else /var/lib/stp-x402/ledger.json)
//      node scripts/stocks/x402-ref.mjs --resolved <ref> [ledger]   (after the refund, or once nothing is owed)
import crypto from 'node:crypto'
import fs from 'node:fs'
import { RECONCILE_WHY } from './health-check.mjs'
import { isEntryPoint } from '../lib/invoked-directly.mjs'

export const REF_RE = /^[0-9a-f]{32}$/
const TX_RE = /^0x[0-9a-f]{64}$/

/** The same ref as the payment module's reconcileRef (evm/core/stocks/x402.mjs), which its own test pins to this. */
export function refOf (salt, key) {
  return crypto.createHmac('sha256', Buffer.from(String(salt), 'utf8')).update('pos-x402-ref/2\n' + String(key).toLowerCase()).digest('hex').slice(0, 32)
}

/**
 * Reasons where a refund must wait for a check (the stp-health alert's RECONCILE_ACT says which check): the USDC may
 * not have moved yet, or the payment may already have bought a pass. x402-ref.test.mjs pins this to RECONCILE_ACT.
 */
export const HOLD_REFUND = Object.freeze(['preempted_after_ledger_loss', 'preempted_sender_unknown', 'preempted_by_our_wallet_unrecorded', 'preempted_found_outside_window', 'reverted_authorization_live'])

/**
 * Reasons where a refund by hand is the usual answer once the chain shows the USDC reached us: every reason the alert
 * has words for, less HOLD_REFUND. Anything else, a reason this does not know included, is held (outside audit, 15.12,
 * second pass: a new reason must never read as "refund it").
 */
export const REFUNDABLE = Object.freeze(Object.keys(RECONCILE_WHY).filter((w) => !HOLD_REFUND.includes(w)))

/** What to do with an entry, by its reason. */
export function adviceOf (h) {
  const look = 'Look on the USDC contract for AuthorizationUsed with this payer and nonce' + (h.transaction ? ', or at the transaction' : '') + '.'
  if (REFUNDABLE.includes(h.why)) return look + ' If it paid us and no pass was given, refund it by hand, then run this again with --resolved.'
  const known = HOLD_REFUND.includes(h.why)
  return look + ` Do not refund yet: ${known ? 'this reason needs a check first, which the stp-health alert for this ref names' : 'this reason is not one this tool knows, so a pass may already have been given; check the site\'s journal for this payment first'}. Run this again with --resolved only once it is settled.`
}

// Open a file without following a link, and only a regular file (O_NOFOLLOW where the platform has it; lstat as well).
const NOFOLLOW = fs.constants.O_NOFOLLOW || 0
function openPlain (file, flags, mode) {
  let st = null
  try { st = fs.lstatSync(file) } catch (e) { if (!e || e.code !== 'ENOENT') throw e }
  if (st && !st.isFile()) throw new Error(`${file} is not a regular file (a link, say): refused`)
  const fd = fs.openSync(file, flags | NOFOLLOW, mode)
  if (!fs.fstatSync(fd).isFile()) { fs.closeSync(fd); throw new Error(`${file} is not a regular file: refused`) }
  return fd
}

/**
 * Append a ref to <ledger>.resolved once. Run as root, the file goes to the ledger's owner and group, so the payment
 * module, which runs as that user, can read it. Returns { appended, owner } (owner: [uid, gid] handed over, or null).
 */
export function markResolved (ledgerFile, ref, { isRoot = typeof process.getuid === 'function' && process.getuid() === 0, chown = fs.fchownSync } = {}) {
  if (!REF_RE.test(String(ref))) throw new Error('not a ref')
  const file = ledgerFile + '.resolved'
  const lfd = openPlain(ledgerFile, fs.constants.O_RDONLY)
  let ledgerSt
  try { ledgerSt = fs.fstatSync(lfd) } finally { fs.closeSync(lfd) }
  const fd = openPlain(file, fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_APPEND, 0o600)
  try {
    const listed = fs.readFileSync(fd, 'utf8')
    const appended = !listed.split('\n').map((l) => l.trim()).includes(ref)
    if (appended) fs.writeSync(fd, (listed && !listed.endsWith('\n') ? '\n' : '') + ref + '\n')
    let owner = null
    if (isRoot) { chown(fd, ledgerSt.uid, ledgerSt.gid); owner = [ledgerSt.uid, ledgerSt.gid] }
    return { appended, owner }
  } finally { fs.closeSync(fd) }
}

/** The reconcile entries of a ledger's text a ref names: [{ payer, nonce, transaction, why, at }]. Throws on a ledger it cannot read. */
export function findRef (ledgerText, ref) {
  const j = JSON.parse(ledgerText)
  if (!j || j.format !== 'pos-x402-ledger/1' || typeof j.salt !== 'string') throw new Error('not a pos-x402-ledger/1 ledger')
  if (!Array.isArray(j.owed)) throw new Error('the ledger has no reconcile record (owed) it can read')
  const out = []
  for (const e of j.owed) {
    if (!Array.isArray(e) || typeof e[0] !== 'string') continue
    const i = e[0].lastIndexOf(':')
    if (i <= 0) continue // not a payer:nonce key
    if (refOf(j.salt, e[0]) !== ref) continue
    const at = e[1]?.at
    const when = typeof at === 'number' && Number.isFinite(at) && Math.abs(at) <= 8.64e15 ? new Date(at).toISOString() : null
    out.push({ payer: e[0].slice(0, i), nonce: e[0].slice(i + 1), transaction: TX_RE.test(String(e[1]?.transaction)) ? e[1].transaction : null, why: e[1]?.why ?? null, at: when })
  }
  return out
}

if (isEntryPoint(import.meta.url)) {
  const args = process.argv.slice(2)
  const resolve = args[0] === '--resolved'
  const [ref, file = process.env.STP_X402_STATE || '/var/lib/stp-x402/ledger.json'] = resolve ? args.slice(1) : args
  if (!REF_RE.test(String(ref || ''))) { console.error('usage: node scripts/stocks/x402-ref.mjs [--resolved] <32-hex ref> [ledger]'); process.exit(2) }
  const lfd = (() => { try { return openPlain(file, fs.constants.O_RDONLY) } catch (e) { console.error(String(e.message || e)); process.exit(2) } })()
  const hits = findRef(fs.readFileSync(lfd, 'utf8'), ref)
  fs.closeSync(lfd)
  if (!hits.length) { console.log('no entry on the reconcile record of ' + file + ' has this ref: the pass was granted since, the chain showed nothing was taken, or it was marked resolved'); process.exit(1) }
  if (resolve) {
    for (const h of hits) if (!REFUNDABLE.includes(h.why)) console.log(`note: its reason (${h.why}) needs a check before it is resolved; the alert for this ref names it`)
    const { appended, owner } = markResolved(file, ref)
    console.log((appended ? 'marked resolved' : 'already marked resolved') + ': the payment module takes it off the record at its next request, and never settles or grants a replay of it (a pass it already bought still answers until it ends)' + (owner ? ` (the file is the ledger's owner's, ${owner[0]}:${owner[1]})` : ''))
    process.exit(0)
  }
  for (const h of hits) console.log(`payer       ${h.payer}\nnonce       ${h.nonce}\ntransaction ${h.transaction || '(none known)'}\nwhy         ${h.why}\nsince       ${h.at}\n${adviceOf(h)}`)
}
