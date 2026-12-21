// scripts/attestation-check.test.mjs: the offline attestation check, through its own command line and exit codes.
//
// Exit codes are closed (the trust rules): 0 valid, 1 invalid, 2 expired (--current only), 3 a key that is not ours,
// 4 could not check. The published key is on the host and signs nothing here, so a valid statement is made with the
// test-only key (0x07..07) and checked through run() with that key listed; the command line itself, which cannot be
// given a key list, must answer 3 for the same file.
//
// Run: node scripts/attestation-check.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { run, parseArgs, pick, readCapped, COULD_NOT_CHECK, MAX_FILE_BYTES } from './attestation-check.mjs'
import { attestReceipt, STATUS } from '../evm/core/stocks/eas-attestation.mjs'
import { makeReceipt } from '../evm/core/stocks/receipt.mjs'
import { holdKey } from '../evm/core/stocks/verdict-key.mjs'
import { addressOfKey, checksumAddress } from '../evm/core/stocks/evm-tx.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

const KEY = Buffer.alloc(32, 7)
const KEYS = [{ network: 'base-sepolia', address: checksumAddress(addressOfKey(KEY)), status: 'active', not_before: null, not_after: null }]
const AT = Date.parse('2026-12-17T15:01:33.526Z')
const receipt = makeReceipt({
  body: { chain: 'base', address: '0xb20000000000000000000078ee7ce2fe4908108c', listed: true, symbol: 'NVDAc', valid_until: new Date(AT + 300_000).toISOString(), checked_block: 71646376 },
  proof: { issuer: 'coinbase', addresses: 529, addresses_sha256: '2a'.repeat(32), addresses_url: 'https://proofofstock.com/api/list/' + 'a'.repeat(64) + '/addresses', read_at: new Date(AT - 40_000).toISOString(), stale: false },
  appVersion: '0.11.0', at: AT,
})
const signed = { ...receipt, attestation: attestReceipt({ receipt, signer: holdKey(KEY), network: 'base-sepolia', attesters: KEYS }) }
const answer = { listed: true, receipt: signed, attestation_status: 'signed' }
const o = (over = {}) => ({ ...parseArgs(['x.json']), now: AT + 1000, attesters: KEYS, ...over })

console.log('run()')
check('the receipt is read; a whole answer or an attestation alone is not', pick(answer).whole === true && pick(signed).attestation === signed.attestation && pick(signed.attestation).bare === true)
{
  // Only the receipt is signed. A forged outer verdict around a genuine receipt must never exit 0: the whole answer is
  // refused, genuine or not, and the receipt alone (what the signature covers) is what is checked.
  const notListed = makeReceipt({ body: { chain: 'base', address: '0xb20000000000000000000078ee7ce2fe4908108c', listed: false, impostor: { kind: 'registry_symbol' }, symbol: 'NVDAc', valid_until: new Date(AT + 300_000).toISOString(), checked_block: 71646376 }, proof: { issuer: 'coinbase', addresses: 529, addresses_sha256: '2aa5be5fcd8fb932b21085d4c06827a11519808407241a461809084f8998041d', addresses_url: 'https://proofofstock.com/api/list/' + 'a'.repeat(64) + '/addresses', read_at: new Date(AT - 40_000).toISOString(), stale: false }, appVersion: '0.11.0', at: AT, listsRead: [{ issuer: 'coinbase', read_at: new Date(AT - 40_000).toISOString() }] })
  const genuine = { ...notListed, attestation: attestReceipt({ receipt: notListed, signer: holdKey(KEY), network: 'base-sepolia', attesters: KEYS }) }
  const forged = run({ listed: true, action: 'allow', receipt: genuine }, o({ mode: 'current', expectToken: notListed.address, expectChain: 'base' }))
  check('a forged outer "listed" around a genuine impostor receipt: never 0 (4, whole_answer)', forged.code === COULD_NOT_CHECK && forged.reason === 'whole_answer', JSON.stringify(forged))
  check('...the genuine whole answer is refused the same way, and says to save the receipt', run(answer, o()).code === COULD_NOT_CHECK && /jq \.receipt/.test(run(answer, o()).lines.join('\n')))
  const alone = run(genuine, o({ mode: 'current', expectToken: notListed.address, expectChain: 'base' }))
  check('...the receipt alone: 0, and what it says is the signed verdict (impostor)', alone.code === 0 && /: impostor,/.test(alone.lines.join('\n')), alone.lines.join(' | '))
}
const good = run(signed, o())
{
  const nc = run(signed, o({ now: NaN }))
  check('a clock that is not a number: could not check (4), and the summary says so', nc.code === COULD_NOT_CHECK && nc.reason === 'no_clock' && /could not check/.test(nc.lines.join('\n')))
}
check('valid: exit 0, and it says a signature proves we said it, not that it is true', good.code === 0 && /not that it is true/.test(good.lines.join('\n')) && /checked against the receipt in this file/.test(good.lines.join('\n')))
check('the attestation alone, without its receipt: refused (4, no_receipt), never 0', run(signed.attestation, o()).code === COULD_NOT_CHECK && run(signed.attestation, o()).reason === 'no_receipt' && run(null, o()).code === COULD_NOT_CHECK && run([], o()).code === COULD_NOT_CHECK)
check('an edited receipt: exit 1', run({ ...signed, verdict: 'not_listed', listed: false }, o()).code === STATUS.invalid)
check('expired with --current: exit 2; as a record: 0', run(signed, o({ mode: 'current', now: AT + 3_600_000 })).code === STATUS.expired && run(signed, o({ now: AT + 3_600_000 })).code === 0)
check('--expect-token another token: exit 1', run(signed, o({ expectToken: '0x' + 'ab'.repeat(20) })).code === 1)
check('--expect-chain another chain: exit 1', run(signed, o({ expectChain: 'robinhood' })).code === 1)
check('an unsigned receipt: exit 1, said as unsigned', run(receipt, o()).code === 1 && /unsigned/.test(run(receipt, o()).lines.join('\n')))
check('arguments: a bad token, a bad chain, two files or an unknown flag are not understood', parseArgs(['a', '--expect-token', '0x12']) === null && parseArgs(['a', '--expect-chain', 'eth']) === null && parseArgs(['a', 'b']) === null && parseArgs(['a', '--keys', 'k']) === null && parseArgs([]) === null)

console.log('the command line')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'att-check-'))
try {
  const file = path.join(tmp, 'receipt.json')
  fs.writeFileSync(file, JSON.stringify(signed))
  const cli = (...a) => spawnSync(process.execPath, [new URL('./attestation-check.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), ...a], { encoding: 'utf8', timeout: 30_000 })
  const r3 = cli(file, '--now', String(Math.floor(AT / 1000) + 1))
  check('signed by a key that is not the published one (the test key): exit 3', r3.status === STATUS.unknown_key && /not ours/.test(r3.stdout), r3.stdout + r3.stderr)
  check('no such file: exit 4, could not check', cli(path.join(tmp, 'none.json')).status === COULD_NOT_CHECK)
  check('bad arguments: exit 4', cli(file, '--expect-chain', 'eth').status === COULD_NOT_CHECK && cli().status === COULD_NOT_CHECK)
  fs.writeFileSync(path.join(tmp, 'bad.json'), '{not json')
  check('not JSON: exit 4', cli(path.join(tmp, 'bad.json')).status === COULD_NOT_CHECK)
  fs.writeFileSync(path.join(tmp, 'big.json'), JSON.stringify({ pad: 'x'.repeat(MAX_FILE_BYTES) }))
  check('a file over the size cap: exit 4, not read', cli(path.join(tmp, 'big.json')).status === COULD_NOT_CHECK)
  check('the capped reader: a receipt reads; a directory, a missing file or one over the cap does not', JSON.stringify(readCapped(file).doc) === JSON.stringify(signed) && readCapped(tmp).error === 'not a regular file' && !!readCapped(path.join(tmp, 'none.json')).error && /larger than/.test(readCapped(path.join(tmp, 'big.json')).error))
  check('...a directory given to the command line: exit 4', cli(tmp).status === COULD_NOT_CHECK)
  if (process.platform !== 'win32' && spawnSync('mkfifo', [path.join(tmp, 'pipe')]).status === 0) {
    // A named pipe with no writer: a blocking open would wait forever. It must come back at once, refused.
    const t0 = Date.now(), rp = cli(path.join(tmp, 'pipe'))
    check('...a named pipe is refused at once (4), never waited on or read', rp.status === COULD_NOT_CHECK && Date.now() - t0 < 10_000 && /regular file/.test(rp.stderr))
  }
} finally { fs.rmSync(tmp, { recursive: true, force: true }) }

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
