// scripts/verdict-check.mjs: check a Proof of Stock signed verdict, now or later, with nothing of ours but the key file.
//
//   node scripts/verdict-check.mjs <statement.json> [--keys <file|https URL>] [--now <unix seconds>]
//                                  [--expect-token 0x…] [--expect-chain base|robinhood] [--expect-nonce 0x…]
//                                  [--expect-buy-ok] [--allow-test-keys]
//
// Exit 0 is kept for a valid statement whose action is buy_ok. A valid statement with any other action (an impostor,
// do_not_buy, ask_human) is exit 5, so a script that buys on exit 0 fails closed without any flag.
// --expect-buy-ok: a statement whose action is not buy_ok is invalid (exit 1, expect_buy_ok) instead of exit 5.
// --expect-nonce: the nonce you sent with the request; a statement made for another request (or none) is invalid.
// --allow-test-keys: trust a key file whose stage is "test". Without it such a key is unknown (exit 3, test_stage):
// a test key has no standing, and the golden vectors' test key is public. Every key we serve today is a test key.
//
// <statement.json> is the statement itself ({ pos_verdict, domain, message, signature }), a signed_verdict object, or a
// whole answer that carries one. Get one with:
//   curl 'https://proofofstock.com/verify?chain=base&address=0x…&signed=1' > answer.json
//
// The key file is OURS, pinned: https://proofofstock.com/.well-known/pos-verdict-keys.json unless --keys names another
// (a file you saved, or a self-hosted instance). A key URL found inside the statement is never used.
//
// Exit codes (closed; docs/reference/signed-verdicts.md):
//   0  valid: the signature, the key, every rule, not expired
//   1  invalid: malformed, an unknown enum, an extra or missing field, a bad or high-s signature, a wrong notice, a rule
//      broken, a revoked key, issued in the future, or --expect-* not matched
//   2  expired: everything else valid, and now > expiresAt + 30 s
//   3  unknown key: well formed, but the signer is not in the key file, or the key file is stage "test" and
//      --allow-test-keys was not given
//   4  could not check: a bad argument, the file or the key file could not be read, or anything else went wrong
//   5  valid, not a buy: everything as for 0, but the action is not buy_ok (the statement is ours and sound, and it
//      does not allow a buy)
// A signature proves Proof of Stock said it, not that it is true. Node 20 or newer, no dependencies beyond the repo's.
import fs from 'node:fs'
import { verifyVerdict, readKeySet, CHAIN_IDS } from '../evm/core/stocks/signed-verdict.mjs'
import { isEntryPoint } from './lib/invoked-directly.mjs'

export const DEFAULT_KEYS_URL = 'https://proofofstock.com/.well-known/pos-verdict-keys.json'
export const COULD_NOT_CHECK = 4
export const NOT_A_BUY = 5
const KEYS_MAX_BYTES = 64 * 1024

/** The statement inside whatever was saved: the statement, a signed_verdict, or an answer carrying one. */
export function statementOf (j) {
  if (j && typeof j === 'object' && 'pos_verdict' in j) return j
  if (j && j.statement && typeof j.statement === 'object') return j.statement
  if (j && j.signed_verdict && j.signed_verdict.statement) return j.signed_verdict.statement
  return j
}

const VALUED = Object.freeze({ '--keys': 'keys', '--now': 'now', '--expect-token': 'expectToken', '--expect-chain': 'expectChain', '--expect-nonce': 'expectNonce' })
const FLAGS = Object.freeze({ '--expect-buy-ok': 'expectBuyOk', '--allow-test-keys': 'allowTestStage' })
export const USAGE = 'usage: node scripts/verdict-check.mjs <statement.json> [--keys <file|url>] [--now <unix>] [--expect-token 0x…] [--expect-chain base|robinhood] [--expect-nonce 0x…] [--expect-buy-ok] [--allow-test-keys]'

export function parseArgs (argv) {
  const o = { file: null, keys: DEFAULT_KEYS_URL, now: null, expectToken: null, expectChain: null, expectNonce: null, expectBuyOk: false, allowTestStage: false }
  const given = new Set()
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (Object.hasOwn(VALUED, a)) {
      // A flag whose value is missing (the end of the line, another flag, or an empty string from an unset shell
      // variable) is refused, never read as "no expectation": `--expect-token "$T"` with T unset must not pass.
      const v = argv[i + 1]
      if (typeof v !== 'string' || v === '' || v.startsWith('--')) return { error: `${a} needs a value` }
      if (given.has(a)) return { error: `${a} given twice` }
      given.add(a); o[VALUED[a]] = v; i++
    } else if (Object.hasOwn(FLAGS, a)) o[FLAGS[a]] = true
    else if (!a.startsWith('--') && !o.file) o.file = a
    else return { error: `unknown argument ${a.slice(0, 40)}` }
  }
  if (!o.file) return { error: USAGE }
  if (o.now != null && !/^[0-9]{1,12}$/.test(o.now)) return { error: '--now takes unix seconds' }
  if (o.expectToken != null && !/^0x[0-9a-fA-F]{40}$/.test(o.expectToken)) return { error: '--expect-token takes an address' }
  if (o.expectChain != null && !Object.hasOwn(CHAIN_IDS, o.expectChain)) return { error: '--expect-chain takes base or robinhood' }
  if (o.expectNonce != null && !/^0x[0-9a-fA-F]{64}$/.test(o.expectNonce)) return { error: '--expect-nonce takes 0x and 64 hex digits' }
  return o
}

/** The key file, from a path or an https URL (no redirects, at most 64 KB read off the wire, then no more). */
export async function readKeys (where, { fetchImpl = fetch } = {}) {
  if (/^https?:/i.test(where)) {
    if (!/^https:\/\//i.test(where)) throw new Error('a key URL must be https')
    const r = await fetchImpl(where, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
    if (!r.ok) throw new Error(`the key file answered ${r.status}`)
    return JSON.parse(await boundedText(r, KEYS_MAX_BYTES))
  }
  if (fs.statSync(where).size > KEYS_MAX_BYTES) throw new Error('the key file is too large')
  return JSON.parse(fs.readFileSync(where, 'utf8'))
}

/** A response body as text, refused as soon as more than `max` bytes have arrived (not after buffering them all). */
async function boundedText (r, max) {
  if (!r.body || typeof r.body.getReader !== 'function') {
    const t = await r.text()
    if (Buffer.byteLength(t, 'utf8') > max) throw new Error('the key file is too large')
    return t
  }
  const reader = r.body.getReader()
  const parts = []
  let n = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    n += value.byteLength
    if (n > max) { try { await reader.cancel() } catch (_) {} throw new Error('the key file is too large') }
    parts.push(Buffer.from(value))
  }
  return Buffer.concat(parts).toString('utf8')
}

/**
 * Run the check: { exit, lines }. Only closed values and values that passed the checks are ever printed. Anything that
 * throws on the way is exit 4 (could not check), never Node's own exit 1, which means "invalid" here.
 */
export async function run (argv, opts = {}) {
  try { return await check(argv, opts) } catch (_) { return { exit: COULD_NOT_CHECK, lines: ['could not check: an unexpected error'] } }
}

async function check (argv, { fetchImpl = fetch, nowS = () => Math.floor(Date.now() / 1000) } = {}) {
  const o = parseArgs(argv)
  if (o.error) return { exit: COULD_NOT_CHECK, lines: [o.error] }
  let statement, keys
  try { statement = statementOf(JSON.parse(fs.readFileSync(o.file, 'utf8'))) } catch (_) { return { exit: COULD_NOT_CHECK, lines: ['could not read the statement file as JSON'] } }
  try { keys = await readKeys(o.keys, { fetchImpl }) } catch (e) { return { exit: COULD_NOT_CHECK, lines: [`could not read the key file: ${String(e && e.message || e).slice(0, 120)}`] } }
  // A key file that is not one (null, an extra field, an unknown status or stage) says nothing about the statement.
  try { readKeySet(keys) } catch (_) { return { exit: COULD_NOT_CHECK, lines: ['could not check: the key file is not a key file (keyset_invalid)'] } }
  const r = verifyVerdict(statement, { keys, nowS: o.now != null ? Number(o.now) : nowS(), expectToken: o.expectToken, expectChain: o.expectChain, expectNonce: o.expectNonce, expectBuyOk: o.expectBuyOk, allowTestStage: o.allowTestStage })
  // Valid and not buy_ok is its own exit, so exit 0 can only ever mean "valid, and it allows a buy" (outside review,
  // 17.12). The library's own result stays 0 for any valid statement; only this command's exit code says it.
  const exit = r.exit === 0 && statement.message.action !== 'buy_ok' ? NOT_A_BUY : r.exit
  const lines = [`${r.status} (exit ${exit}): ${r.reason}`]
  if (r.signer) lines.push(`signer ${r.signer}${r.reason === 'test_stage' ? ', in a key file of stage "test" (pass --allow-test-keys to trust it)' : r.status === 'unknown_key' ? ', not in the key file' : ''}`)
  if (r.exit === 0 || r.exit === 2) {
    const m = statement.message
    lines.push(`chain ${r.chain}, token ${m.token}: ${m.verdict} (${m.code}, ${m.action}), coverage ${m.coverageVerdict}`)
    lines.push(`block ${m.blockNumber} ${m.blockHash}; issued ${new Date(Number(m.issuedAt) * 1000).toISOString()}, expires ${new Date(Number(m.expiresAt) * 1000).toISOString()}`)
    lines.push(`lists: ${m.lists.map((l) => `${l.issuer} ${l.listHash.slice(0, 18)}… read ${new Date(Number(l.readAt) * 1000).toISOString()}${l.stale ? ' (stale)' : ''}`).join('; ') || 'none'}`)
    if (r.stage === 'test') lines.push('the key file says stage "test": a test key, with no standing beyond showing the format works')
    if (m.action !== 'buy_ok') lines.push(`the statement is sound, and it does not allow a buy: its action is ${m.action}${exit === NOT_A_BUY ? ' (exit 5, never 0)' : ''}`)
    lines.push('A signature proves Proof of Stock said this, not that it is true. Check blockHash on a node of your own.')
  }
  return { exit, lines }
}

if (isEntryPoint(import.meta.url)) {
  const { exit, lines } = await run(process.argv.slice(2))
  for (const l of lines) console.log(l)
  process.exitCode = exit
}
