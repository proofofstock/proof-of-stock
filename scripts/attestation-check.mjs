// scripts/attestation-check.mjs: check the EAS attestation a Proof of Stock receipt carries, offline.
//
//   node scripts/attestation-check.mjs receipt.json [--current] [--expect-token 0x...] [--expect-chain base|robinhood] [--now <unix seconds>]
//
// The file is the receipt (`.receipt` of a /verify?receipt=1 answer), with its attestation inside. An attestation alone
// is refused (exit 4): without the receipt it covers, a pass would say nothing about the receipt in hand. A whole answer
// is refused too (exit 4): everything in it outside the receipt is unsigned, so a forged `listed` or `action` beside a genuine
// receipt would read as checked. Save the receipt: `jq .receipt answer.json > receipt.json`. Nothing is fetched: the
// keys, the schema, the EAS contract and the notice it checks against are the ones published in this repository
// (evm/core/stocks/eas-attestation.mjs), never ones named by the file. It checks, in this order:
//   1. the shape: EAS's offchain format version 2, the EAS domain of the network (name, contract version, chainId,
//      verifying contract), the type list, and its UID recomputed;
//   2. the signature: one form only (low s, v 27 or 28), and the address it recovers;
//   3. that address is our published attester for that network (else exit 3), not revoked;
//   4. the schema UID, the fixed notice (inside the signed data), no recipient, the validity window (at most five
//      minutes, not issued in the future), a definite verdict from a fresh list of that chain's own issuers;
//   5. when the receipt is there too: its own sha256, which the signature covers, and every signed field against it;
//   6. --expect-token and --expect-chain, when given;
//   7. with --current only: not expired.
// A signature proves Proof of Stock said it, and that nobody changed it. It does not prove that it is true.
// For the receipt's own list checks (the frozen list fetched again), run scripts/receipt-check.mjs as well.
//
// Exit codes (closed): 0 valid; 1 invalid; 2 expired, everything else valid (--current only); 3 signed by a key that is
// not ours; 4 could not check (no file, unreadable, a whole answer instead of its receipt, or a bad argument).
import fs from 'node:fs'
import { verifyAttestation, STATUS } from '../evm/core/stocks/eas-attestation.mjs'
import { RECEIPT_FORMAT } from '../evm/core/stocks/receipt.mjs'
import { isEntryPoint } from './lib/invoked-directly.mjs'
import { chainsFor } from '../evm/core/stocks/chains.mjs'
// signed: only chains whose verdicts are attested can be expected in a receipt.
const EXPECT_CHAIN = chainsFor('signed').join('|')

export const COULD_NOT_CHECK = 4

// A file is read up to this size; a receipt is a few kilobytes.
export const MAX_FILE_BYTES = 256 * 1024

/** The receipt and the attestation out of what was saved; `whole` when it is an answer wrapping a receipt. */
export function pick (doc) {
  if (doc && typeof doc === 'object' && !Array.isArray(doc) && Object.hasOwn(doc, 'receipt')) return { whole: true, receipt: null, attestation: null }
  if (doc && doc.format === RECEIPT_FORMAT) return { receipt: doc, attestation: doc.attestation ?? null }
  return { bare: true, receipt: null, attestation: null }
}

/**
 * The file's JSON, read as a regular file of at most MAX_FILE_BYTES: { doc } or { error }. Opened without blocking, so
 * a pipe or a device is refused rather than waited on, and read in pieces that stop past the cap whatever the file
 * claims its size is.
 */
export function readCapped (file) {
  let fd
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0))
    if (!fs.fstatSync(fd).isFile()) return { error: 'not a regular file' }
    const buf = Buffer.alloc(MAX_FILE_BYTES + 1)
    let n = 0
    for (;;) {
      const k = fs.readSync(fd, buf, n, buf.length - n, null)
      if (k === 0) break
      n += k
      if (n > MAX_FILE_BYTES) return { error: 'larger than ' + MAX_FILE_BYTES + ' bytes' }
    }
    return { doc: JSON.parse(buf.subarray(0, n).toString('utf8')) }
  } catch (_) { return { error: 'not readable as JSON' } } finally { if (fd !== undefined) fs.closeSync(fd) }
}

/** Parse the arguments; null when they are not understood. */
export function parseArgs (argv) {
  const o = { file: null, mode: 'record', expectToken: null, expectChain: null, now: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--current') o.mode = 'current'
    else if (a === '--expect-token') { o.expectToken = argv[++i]; if (!/^0x[0-9a-fA-F]{40}$/.test(String(o.expectToken))) return null }
    else if (a === '--expect-chain') { o.expectChain = argv[++i]; if (!chainsFor('signed').includes(o.expectChain)) return null }
    else if (a === '--now') { const n = Number(argv[++i]); if (!Number.isSafeInteger(n) || n <= 0) return null; o.now = n * 1000 }
    else if (a.startsWith('--') || o.file) return null
    else o.file = a
  }
  return o.file ? o : null
}

/** Run the check over a parsed document; the lines to print and the exit code. */
export function run (doc, o) {
  const { whole, bare, receipt, attestation } = pick(doc)
  if (bare) return { code: COULD_NOT_CHECK, reason: 'no_receipt', lines: ['could not check: this is not a receipt. The attestation is checked together with the receipt it covers: give the receipt (`.receipt` of the answer), with the attestation inside it.'] }
  if (whole) return { code: COULD_NOT_CHECK, reason: 'whole_answer', lines: ['could not check: this is a whole answer, and only its receipt is signed; anything beside it (listed, action, ...) is not.', 'Save the receipt alone and check that: jq .receipt answer.json > receipt.json'] }
  if (!attestation) return { code: STATUS.invalid, lines: ['FAIL  no attestation in this file: the receipt was issued unsigned (attestations off, or refused)'] }
  // `attesters` is for tests only (a test-only key); the command line has no way to pass one, so a reader always checks
  // against the published list.
  const res = verifyAttestation(attestation, { receipt, mode: o.mode, expectToken: o.expectToken, expectChain: o.expectChain, now: o.now ?? Date.now(), ...(o.attesters ? { attesters: o.attesters } : {}) })
  const lines = []
  // Only fields the verifier has already checked and parsed are printed: nothing of the file's author beyond that.
  if (res.statement) {
    const s = res.statement
    lines.push(`signed by   ${s.attester} (Proof of Stock, published key)`, `uid         ${s.uid}`, `says        ${s.token} on ${s.chain}: ${s.verdict}, at block ${s.block}`,
      `list        ${s.issuer}, sha256 ${s.list_sha256.slice(0, 16)}..., read ${new Date(s.list_read_at * 1000).toISOString()}`,
      `valid       ${new Date(s.issued_at * 1000).toISOString()} to ${new Date(s.expires_at * 1000).toISOString()}`,
      `receipt     sha256 ${s.receipt_sha256.slice(0, 16)}...${receipt ? ' (checked against the receipt in this file)' : ' (no receipt in this file: not compared)'}`)
  }
  lines.push(res.status === STATUS.valid ? `\nok: the attestation holds (${o.mode === 'current' ? 'current' : 'as a record of what was said'}). A signature proves we said it, not that it is true.`
    : res.status === STATUS.expired ? (res.reason === 'list_expired' ? '\nexpired: everything else holds, but the issuer list it was read from is now more than 15 minutes old; check again for a fresh answer.' : '\nexpired: everything else holds, but it is past its validity window; check again for a fresh answer.')
      : res.status === STATUS.unknown_key ? `\nFAIL: signed by a key that is not ours (${res.reason}).`
        : res.status === STATUS.could_not_check ? `\ncould not check: this machine's clock is unusable (${res.reason}).`
        : `\nFAIL: the attestation does not hold (${res.reason}).`)
  return { code: res.status, lines, reason: res.reason }
}

if (isEntryPoint(import.meta.url)) {
  const o = parseArgs(process.argv.slice(2))
  if (!o) { console.error(`usage: node scripts/attestation-check.mjs receipt.json [--current] [--expect-token 0x...] [--expect-chain ${EXPECT_CHAIN}] [--now <unix seconds>]`); process.exit(COULD_NOT_CHECK) }
  const got = readCapped(o.file)
  if (got.error) { console.error('cannot read the file: ' + got.error + ' (a regular JSON file of at most ' + MAX_FILE_BYTES + ' bytes)'); process.exit(COULD_NOT_CHECK) }
  const r = run(got.doc, o)
  for (const l of r.lines) console.log(l)
  process.exitCode = r.code
}
