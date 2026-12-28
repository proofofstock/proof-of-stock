// scripts/lib/trade-evidence/answer.ts: a saved receipt or signed verdict, read and checked by the verifiers this
// repository already has. Nothing here verifies a hash or a signature of its own.
//
//   a free receipt          evm/core/stocks/receipt.mjs checkReceipt
//   its EAS attestation     evm/core/stocks/eas-attestation.mjs verifyAttestation
//   a signed verdict        evm/core/stocks/signed-verdict.mjs verifyVerdict
//
// ⚠ THE FILE IS A STRANGER'S. It is read up to a size, its text is never printed, and what is quoted from it has first
//   passed a strict form (an address, a hash, a time, a word from a closed list).
// ⚠ NOTHING OF THE FILE GOES OUT. checkReceipt can fetch the frozen issuer list a receipt names; here it is handed a
//   fetch that refuses, and the report says that list was not read again. scripts/receipt-check.mjs does that check.
import { checkReceipt, RECEIPT_FORMAT } from '../../../evm/core/stocks/receipt.mjs'
import { verifyAttestation } from '../../../evm/core/stocks/eas-attestation.mjs'
import { verifyVerdict, readKeySet, digestOf, ZERO32 } from '../../../evm/core/stocks/signed-verdict.mjs'
import { sentenceSymbol } from '../../../evm/core/stocks/untrusted-text.mjs'
import { receiptStatus } from '../../receipt-check.mjs'
import type { Answer, ChainName, Finding, IntactReason, IssuedReason, ReadAnswer } from './types.ts'

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The key file as the caller got it. `pinned`: read from our own address, not from a file somebody chose. */
export type KeyFile = { keys: unknown, pinned: boolean } | null

/** A key file that names nobody: it lets verifyVerdict judge a statement's form when the real one was not read. */
const NO_KEYS = Object.freeze({ version: 1, stage: 'test', keys: [], issuedAt: '0' })

const intact = (word: Finding['word'], reason: IntactReason, ...evidence: string[]): Finding<IntactReason> => ({ word, reason, evidence })
const issued = (word: Finding['word'], reason: IssuedReason, ...evidence: string[]): Finding<IssuedReason> => ({ word, reason, evidence })
const NOT_ASKED = issued('cannot_tell', 'not_asked', 'Not looked at: the answer file does not hold.')
const refused = (word: Finding['word'], reason: IntactReason, why: string): ReadAnswer => ({ intact: intact(word, reason, why), issued: NOT_ASKED, answer: null })

export const UNSIGNED = 'There is no signature. Anyone can write a file like this one, so it does not show that Proof of Stock issued it.'
export const TEST_KEY = 'Signed by a test-stage key. A test key carries no standing: it shows that the format works, not that Proof of Stock stands behind the answer.'

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/
function msOf (v: unknown): number | null {
  if (typeof v !== 'string' || !ISO.test(v)) return null
  const ms = Date.parse(v)
  return Number.isFinite(ms) && ms > 0 ? ms : null
}
const blockOf = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null)
/** A number of seconds from the statement's decimal string, or null past what a date can hold. */
const secondsOf = (v: unknown): number | null => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 && n < 1e11 ? n : null }

const refuseToFetch = (): Promise<never> => Promise.reject(new Error('not fetched here'))

/** Read whatever was saved: a receipt, a signed verdict, or a whole answer that carries exactly one of them. */
export async function readAnswer (doc: unknown, { keyFile, nowS, attesters }: { keyFile: () => Promise<KeyFile>, nowS: number, attesters?: object[] }): Promise<ReadAnswer> {
  if (!isObject(doc)) return refused('cannot_tell', 'format_not_read', 'The file is not a receipt or a signed verdict.')
  if (doc.format === RECEIPT_FORMAT) return readReceipt(doc, nowS, attesters)
  if ('pos_verdict' in doc) return readVerdict(doc, keyFile, nowS)
  // A signed_verdict object on its own: { statement, typed_data, digest, ... }.
  if (isObject(doc.statement) && 'pos_verdict' in doc.statement) return readVerdict(doc.statement, keyFile, nowS)
  if (doc.format === undefined) {
    const sv = isObject(doc.signed_verdict) && isObject(doc.signed_verdict.statement) ? doc.signed_verdict.statement : null
    const rc = isObject(doc.receipt) ? doc.receipt : null
    if (sv && rc) return refused('cannot_tell', 'two_answers', 'The file holds a receipt and a signed verdict. Save the one you mean and run this again.')
    if (sv) return readVerdict(sv, keyFile, nowS)
    if (rc && rc.format === RECEIPT_FORMAT) return readReceipt(rc, nowS, attesters)
  }
  return refused('cannot_tell', 'format_not_read', 'The file is not a receipt or a signed verdict that this version reads.')
}

async function readReceipt (r: Json, nowS: number, attesters?: object[]): Promise<ReadAnswer> {
  let status = 1
  try { status = receiptStatus(await checkReceipt(r, { fetchImpl: refuseToFetch as unknown as typeof fetch })) } catch { status = 1 }
  // 4 is "everything that could be checked holds, and the frozen list was not read": the only pass there is here.
  if (status !== 4) return refused('no', 'changed_or_malformed', 'The receipt does not match its own SHA-256, or its fields are malformed or contradict each other.')
  const issuedMs = msOf(r.issued_at), untilMs = msOf(r.valid_until)
  const answer: Answer = {
    kind: 'receipt', chain: r.chain as ChainName, token: r.address as string,
    issuedAt: issuedMs === null ? null : Math.ceil(issuedMs / 1000), validUntil: untilMs === null ? null : Math.floor(untilMs / 1000),
    block: blockOf(r.checked_block), blockHash: null, verdict: r.verdict as string, code: null, action: null, policyHash: null, requestNonce: null,
    symbol: sentenceSymbol(r.symbol), id: r.sha256 as string, signer: null,
  }
  const held = intact('yes', 'holds',
    'The receipt matches its own SHA-256 and its fields agree. That shows it was not edited after it was written, not who wrote it.',
    'The issuer list it names was not read again here: scripts/receipt-check.mjs does that.')
  if (r.attestation === undefined || r.attestation === null) return { intact: held, issued: issued('cannot_tell', 'unsigned', UNSIGNED), answer }
  const a = verifyAttestation(r.attestation as object, { receipt: r, now: nowS * 1000, mode: 'record', ...(attesters ? { attesters } : {}) })
  if (a.status === 3) return { intact: held, issued: issued('cannot_tell', 'unknown_key', 'It carries a signature by a key that Proof of Stock does not publish.'), answer }
  if (a.status !== 0) return refused('no', 'rule_broken', 'The signature the receipt carries does not hold for this receipt.')
  // Every network attestations are made for is a testnet (EAS_NETWORKS): a mainnet one needs its own look here first.
  return { intact: held, issued: issued('cannot_tell', 'test_key', TEST_KEY), answer: { ...answer, kind: 'attested_receipt', signer: (a.statement as { attester: string }).attester.toLowerCase() } }
}

async function readVerdict (st: Json, keyFile: () => Promise<KeyFile>, nowS: number): Promise<ReadAnswer> {
  const got = await keyFile().catch(() => null)
  let usable = got
  try { if (got) readKeySet(got.keys) } catch { usable = null }
  // allowTestStage: a test key's signature is still checked. What it is worth is said below, and is never a yes.
  let v: ReturnType<typeof verifyVerdict>
  try { v = verifyVerdict(st, { keys: usable ? usable.keys as object : NO_KEYS, nowS, allowTestStage: true }) } catch { return refused('no', 'changed_or_malformed', 'The signed verdict is malformed.') }
  // Our own clock is the one thing here that is not in the file: when the answer is from "the future", ask about it first.
  if (v.reason === 'future_dated') return refused('cannot_tell', 'clock_behind', 'The answer is dated later than this computer\'s clock. Check the clock and run this again.')
  if (v.reason === 'key_revoked') return refused('no', 'key_revoked', 'It is signed by a key that Proof of Stock has since revoked. Nothing signed by a revoked key counts, whenever it was signed.')
  if (v.status === 'invalid') return refused('no', 'rule_broken', `The signed verdict is invalid: ${v.reason}.`)
  const m = st.message as Record<string, string>
  // A changed field makes the signature come out as some other key's, while the file still names the first one.
  if (v.signer !== m.keyId) return refused('no', 'not_by_named_key', 'The signature is not by the key the file itself names: a field was changed after signing, or somebody else wrote it.')
  const answer: Answer = {
    kind: 'signed_verdict', chain: v.chain as ChainName, token: m.token,
    issuedAt: secondsOf(m.issuedAt), validUntil: secondsOf(m.expiresAt), block: blockOf(Number(m.blockNumber)), blockHash: m.blockHash,
    verdict: m.verdict, code: m.code, action: m.action, policyHash: m.policyHash === ZERO32 ? null : m.policyHash, requestNonce: m.requestNonce === ZERO32 ? null : m.requestNonce,
    symbol: null, id: digestOf(v.chain, m).toString('hex'), signer: v.signer,
  }
  if (!usable) {
    return {
      intact: intact('cannot_tell', 'key_file_not_read', 'The key file could not be read, so the signature could not be tied to a key.'),
      issued: issued('cannot_tell', 'key_file_not_read', 'The key file at proofofstock.com could not be read. It is served only while signing is on; a copy you saved can be given with --keys.'), answer,
    }
  }
  if (v.status === 'unknown_key') {
    return {
      intact: intact('cannot_tell', 'signer_unknown', 'It is signed by the key it names, but that key is not one of Proof of Stock\'s, so its rules were not looked at.'),
      issued: issued('cannot_tell', 'unknown_key', 'The key that signed it is not in the key file. Anyone can sign a file like this one.'), answer,
    }
  }
  // valid, or expired by now and otherwise valid: as a record of what was said, both hold.
  const held = intact('yes', 'holds', 'The signature covers every field, and every rule of the format holds.')
  if (v.stage !== 'production') return { intact: held, issued: issued('cannot_tell', 'test_key', TEST_KEY), answer }
  if (!usable.pinned) return { intact: held, issued: issued('cannot_tell', 'own_key_file', 'The key file came from whoever ran this tool, not from proofofstock.com, so the key in it could be anybody\'s.'), answer }
  return { intact: held, issued: issued('yes', 'signed', `Signed by ${v.signer}, a key in the key file at proofofstock.com.`), answer }
}
