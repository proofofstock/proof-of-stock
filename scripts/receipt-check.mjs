// scripts/receipt-check.mjs: check a stored Proof of Stock receipt or Stamp, now or months later.
//
//   node scripts/receipt-check.mjs receipt.json
//   node scripts/receipt-check.mjs stamp.json [--current|--record] [--expect-token 0x…] [--expect-chain base|robinhood]
//                                             [--expect-nonce 0x…] [--keys <file>] [--offline] [--now <unix seconds>]
//
// A free receipt (proofofstock-receipt/1): its own SHA-256, the frozen issuer list it names fetched and hashed, and the
// verdict derived again from it. Get one with: curl 'https://proofofstock.com/verify?chain=base&address=0x...&receipt=1'
//
// A Stamp (proofofstock-stamp/1, or the bare signed statement): the signature, the key against the published key set,
// every rule R1 to R10, the expectations, and the expiry (evm/core/stocks/statement.mjs). The free receipt inside it must
// hash to the receiptSha256 the statement signs, and, unless --offline, pass its own checks as above.
//   --current (the default) asks "can I act on this now?": it expires five minutes after issue.
//   --record asks "did Proof of Stock say this, then?": it never expires.
//   The key set is https://proofofstock.com/.well-known/pos-verdict-keys.json, never a URL found in the file. --keys
//   reads a file you chose instead; --offline uses the copy shipped beside this script.
//
// Exit codes, the same for every format:
//   0 valid   1 invalid   2 --current only: expired, everything else valid   3 unknown key
//   4 could not check: a usage error, a file that cannot be read, a key set or a list that cannot be reached, or a
//     format this version does not read.
// Node 20 or newer.
import fs from 'node:fs'
import { checkReceipt, receiptHash } from '../evm/core/stocks/receipt.mjs'
import { verifyStatement, keySetShapeOk } from '../evm/core/stocks/statement.mjs'
import { isEntryPoint } from './lib/invoked-directly.mjs'
import { chainsFor, chainWords } from '../evm/core/stocks/chains.mjs'

/** What is printed when a receipt carries an EAS attestation: the steps in words, with no file name and no command. */
export const ATTESTATION_POINTER = 'This receipt also carries a signed EAS attestation. Its signature is checked by a separate script: in the repository, run scripts/attestation-check.mjs on this same file (see docs/how-to/keep-a-receipt.md).'

export const KEYS_URL = 'https://proofofstock.com/.well-known/pos-verdict-keys.json'
export const STAMP_FORMAT = 'proofofstock-stamp/1'
const CHAIN_IDS = Object.freeze({ base: 8453, robinhood: 4663 })
const BUNDLED_KEYS = new URL('../evm/core/stocks/pos-verdict-keys.json', import.meta.url)

/** The command line, or a usage error. */
export function parseArgs (argv) {
  const out = { file: null, mode: 'current', expect: {}, keys: null, offline: false, now: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const val = () => { const v = argv[++i]; if (v === undefined) throw new Error(`${a} needs a value`); return v }
    if (a === '--current' || a === '--record') out.mode = a.slice(2)
    else if (a === '--offline') out.offline = true
    else if (a === '--keys') out.keys = val()
    else if (a === '--now') { const v = val(); if (!/^[0-9]{1,12}$/.test(v)) throw new Error('--now is unix seconds'); out.now = Number(v) }
    else if (a === '--expect-token') { const v = val(); if (!/^0x[0-9a-fA-F]{40}$/.test(v)) throw new Error('--expect-token is an address'); out.expect.token = v.toLowerCase() }
    else if (a === '--expect-chain') { const v = val(); if (!Object.prototype.hasOwnProperty.call(CHAIN_IDS, v)) throw new Error(`--expect-chain is ${chainWords('signed')}`); out.expect.chainId = CHAIN_IDS[v] }
    else if (a === '--expect-nonce') { const v = val(); if (!/^0x[0-9a-fA-F]{64}$/.test(v)) throw new Error('--expect-nonce is 32 bytes of hex'); out.expect.nonce = v.toLowerCase() }
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}`)
    else if (out.file === null) out.file = a
    else throw new Error('one file at a time')
  }
  if (!out.file) throw new Error('which file?')
  return out
}

/** The published key set: from --keys, the shipped copy (--offline), or the pinned URL. Null when it cannot be had. */
export async function loadKeys ({ keys, offline }, { fetchImpl = fetch } = {}) {
  try {
    let ks
    if (keys) ks = JSON.parse(fs.readFileSync(keys, 'utf8'))
    else if (offline) ks = JSON.parse(fs.readFileSync(BUNDLED_KEYS, 'utf8'))
    else {
      const r = await fetchImpl(KEYS_URL, { redirect: 'error', signal: AbortSignal.timeout(15000) })
      if (!r.ok) return null
      ks = await r.json()
    }
    return keySetShapeOk(ks) ? ks : null
  } catch { return null }
}

/**
 * Check a Stamp (the paid answer, or the bare statement). Returns { status, lines }.
 * @param {any} doc
 */
export async function checkStamp (doc, { mode = 'current', expect = {}, keys, offline = false, now = Math.floor(Date.now() / 1000), fetchReceipt = checkReceipt } = {}) {
  const lines = []
  // The paid answer carries the statement as `statement`; otherwise the document is the statement (its `pos_statement`
  // field is the statement's own version marker, not a wrapper).
  const st = doc && doc.format === STAMP_FORMAT ? doc.statement : doc
  if (!keys) return { status: 4, lines: ['FAIL  key set: could not be read, so nothing was checked'] }
  const v = verifyStatement(st, { keys, now, mode, expect })
  lines.push(`${v.status === 0 ? 'ok  ' : 'FAIL'}  statement (${mode}): ${v.reason}`)
  // Expired (2) is "valid, and past its time": everything else is still checked, so "was valid" is said only of a Stamp
  // whose receipt binding holds too (outside review, 17.12).
  if (v.status !== 0 && v.status !== 2) return { status: v.status, lines }
  const done = (/** @type {number} */ s) => ({ status: s === 0 ? v.status : s, lines })
  if (doc && doc.format === STAMP_FORMAT) {
    const r = doc.receipt
    const hashOk = !!r && typeof r === 'object' && typeof r.sha256 === 'string' && receiptHash(r) === r.sha256 && '0x' + r.sha256 === st.message.receiptSha256
    lines.push(`${hashOk ? 'ok  ' : 'FAIL'}  the free receipt inside hashes to the one the statement signs`)
    if (!hashOk) return done(1)
    const sameToken = String(r.address).toLowerCase() === st.message.verdict.token && CHAIN_IDS[r.chain] === st.domain.chainId
    lines.push(`${sameToken ? 'ok  ' : 'FAIL'}  the receipt and the statement name the same token on the same chain`)
    if (!sameToken) return done(1)
    // The statement says what the receipt says (outside review, 18.12): a definite verdict is the receipt's own. Before,
    // a taken site process could have a "listed, allow" Stamp signed over the hash of a truthful receipt saying
    // "impostor", and the whole Stamp held. unknown says less than the receipt, never the opposite, so it may stand
    // beside any receipt. The action follows: allow is signed only with listed (rule R4, checked by verifyStatement), so
    // an allow here stands beside a receipt that says listed.
    const sv = st.message.verdict.verdict
    const sameVerdict = sv === 'unknown' || sv === r.verdict
    lines.push(`${sameVerdict ? 'ok  ' : 'FAIL'}  the statement's verdict, and so its action, agree with the receipt's verdict`)
    if (!sameVerdict) return done(1)
    if (!offline) {
      const res = await fetchReceipt(r)
      for (const c of res.checks) lines.push(`${c.ok ? 'ok  ' : 'FAIL'}  receipt ${c.check}: ${c.detail}`)
      if (!res.ok) return done(receiptStatus(res))
    } else lines.push('skip  the free receipt\'s frozen list was not fetched (--offline)')
  }
  return done(0)
}

/**
 * A free receipt's result as an exit status: 0 holds; 4 when the only failures are lists that could not be reached
 * (could not check, never "invalid"); 1 otherwise. The same rule for a receipt alone and inside a Stamp.
 * @param {{ ok: boolean, checks: { ok: boolean, unreachable?: boolean }[] }} res
 */
export function receiptStatus (res) {
  if (res.ok) return 0
  const bad = res.checks.filter((c) => !c.ok)
  return bad.length && bad.every((c) => c.unreachable === true) ? 4 : 1
}

if (isEntryPoint(import.meta.url)) {
  let args
  try { args = parseArgs(process.argv.slice(2)) } catch (e) {
    console.error(`${e.message}\nusage: node scripts/receipt-check.mjs <file> [--current|--record] [--expect-token 0x…] [--expect-chain ${chainsFor('signed').join('|')}] [--expect-nonce 0x…] [--keys <file>] [--offline] [--now <unix>]`)
    process.exit(4)
  }
  let doc
  try { doc = JSON.parse(fs.readFileSync(args.file, 'utf8')) } catch (e) { console.error('cannot read ' + args.file + ': ' + e.message); process.exit(4) }
  if (doc && typeof doc.format === 'string' && doc.format !== STAMP_FORMAT && doc.format !== 'proofofstock-receipt/1') {
    // A format named and not ours to read (agentward-receipt/1, whatever else it carries): could not check.
    console.error('a format this version does not read (agentward-receipt/1 comes in a later version)')
    process.exitCode = 4
  } else if (doc && (doc.format === STAMP_FORMAT || doc.pos_statement !== undefined)) {
    const keys = await loadKeys(args)
    const res = await checkStamp(doc, { mode: args.mode, expect: args.expect, keys, offline: args.offline, now: args.now ?? Math.floor(Date.now() / 1000) })
    for (const l of res.lines) console.log(l)
    // Nothing from the file is printed: every line above is ours, from closed reasons.
    console.log(res.status === 0 ? '\nThe Stamp holds: Proof of Stock signed this statement, as it reads. A signature proves we said it, not that it is true.'
      : res.status === 2 ? '\nThe Stamp was valid and has expired: as a record of what was said, check it with --record.'
        : res.status === 3 ? '\nThe Stamp is not signed by a key Proof of Stock publishes: signed by another key, or changed after it was signed.'
          : res.status === 4 ? '\nThe Stamp could not be checked.' : '\nThe Stamp does not hold.')
    process.exitCode = res.status
  } else {
    let r = doc
    if (r && r.receipt && !r.format) r = r.receipt
    const res = await checkReceipt(r)
    for (const c of res.checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'}  ${c.check}: ${c.detail}`)
    // Every field printed here passed checkReceipt's own form checks first (address, chain, verdict), so nothing of the
    // receipt's author reaches the terminal beyond what those allow.
    const what = r.verdict === 'listed' ? 'on' : r.verdict === 'impostor' ? 'not on (and flagged by the service as an impostor at the time)' : 'not on'
    const status = receiptStatus(res)
    console.log(status === 0 ? `\nThe receipt holds: ${r.address} on ${r.chain} was ${what} the issuer list it names.` : status === 4 ? '\nThe receipt could not be checked: a list it names could not be reached.' : '\nThe receipt does not hold.')
    // A receipt may also carry a signed EAS attestation (evm/core/stocks/eas-attestation.mjs). Its signature is checked by
    // its own script, which needs the repository's two pinned libraries.
    // Plain steps, never a command to paste: a file name inside a printed command is a quoting problem on every shell
    // (and no quoting is safe on all of them), so the name is not printed at all.
    if (r && r.attestation) console.log(ATTESTATION_POINTER)
    process.exitCode = status
  }
}
