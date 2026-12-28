// @ts-check
// scripts/trade-evidence.test.mjs: the trade evidence tool (scripts/trade-evidence.mjs), on made-up receipts, verdicts
// and transactions. No network: every node is a function here, and what it was asked is kept and checked.
//
// The keys below are made from fixed words and sign only here. Every address, hash and amount is invented.
//
// Run: node scripts/trade-evidence.test.mjs
// The tool is TypeScript that Node runs as it is, from 22.18. The rest of this repository runs on Node 20, where this
// suite says so and skips: a skip here is never a pass of the tool.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { canRun, NEEDS } from './trade-evidence.mjs'
import { DEFAULT_KEYS_URL } from './verdict-check.mjs'
import { typedFiles } from './typecheck.mjs'
import { makeReceipt, receiptHash } from '../evm/core/stocks/receipt.mjs'
import { attestReceipt } from '../evm/core/stocks/eas-attestation.mjs'
import { buildMessage, signVerdict, keySetFor, digestOf, domainOf } from '../evm/core/stocks/signed-verdict.mjs'
import { holdKey } from '../evm/core/stocks/verdict-key.mjs'
import { keccak256, checksumAddress } from '../evm/core/stocks/evm-tx.mjs'
import { BASE_DESCRIPTOR } from '../evm/chains/base/descriptor.mjs'
import { ROBINHOOD_DESCRIPTOR } from '../evm/chains/robinhood/descriptor.mjs'

if (!canRun()) {
  console.log(`  SKIP the trade evidence suite: ${NEEDS}. This is ${process.version}.`)
  process.exit(0)
}
const { run, evidence, parseArgs } = await import('./lib/trade-evidence/command.ts')
const { DEFAULT_RPCS, MAX_LOGS, CHAIN_ID, independent } = await import('./lib/trade-evidence/chain.ts')
const { TRANSFER, TRANSFER_SINGLE, TRANSFER_CLAIM, readTrade, USER_OPERATION, ENTRY_POINTS, PAYMENT_ASSETS, units } = await import('./lib/trade-evidence/trade.ts')
const { OUTCOMES, WHOSE_REQUEST, OWN_NODES, TWO_CLOCKS, conclude, makeReport } = await import('./lib/trade-evidence/report.ts')
const { toHtml, toText, toJson, plain } = await import('./lib/trade-evidence/render.ts')

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + String(detail).slice(0, 600) : '')) } }
/** @param {any} o */
const clone = (o) => JSON.parse(JSON.stringify(o))

// Nothing here may reach the network: a call past the made-up nodes is counted, refused, and fails the suite below.
let stray = 0
globalThis.fetch = () => { stray++; return Promise.reject(new Error('no network in this suite')) }

const T = 1_800_000_000 // the block's time
const NOW = T + 86_400 // when the tool is run
const HASH = '0x' + 'c7'.repeat(32)
const BLOCK = 50_000_000
const A = (/** @type {string} */ c) => '0x' + c.repeat(20)
const TOKEN = A('ab'), OTHER_TOKEN = A('cd'), WALLET = A('11'), POOL = A('22'), ROUTER = A('33'), FRIEND = A('44'), BUNDLER = A('55'), SAFE = A('66'), IMPL = A('77'), ZERO = A('00')
const [USDC, , , WETH] = PAYMENT_ASSETS.base.map((a) => a.address)
const E18 = 10n ** 18n

// ---- answers ----
const KEY = holdKey(keccak256(Buffer.from('trade evidence test key', 'utf8')))
const OTHER = holdKey(keccak256(Buffer.from('trade evidence other key', 'utf8')))
const keySet = (/** @type {string} */ stage, address = KEY.address) => keySetFor({ address, stage, notBeforeS: T - 1e6, nowS: T })
const blockHashOf = (/** @type {number} */ n) => '0x' + n.toString(16).padStart(64, 'e')
/** @param {any} [o] */
const message = (o = {}) => {
  const at = o.at ?? T - 40, chain = o.chain ?? 'base'
  const ids = chain === 'base' ? ['coinbase', 'dinari'] : ['ondo', 'robinhood']
  const n = o.block ?? BLOCK - 20
  const b = /** @type {any} */ (buildMessage({ chain, code: 'buy_allowed', identity: 'listed', answerDefinite: true, token: TOKEN, blockNumber: n, blockHash: blockHashOf(n), lists: ids.map((issuer) => ({ issuer, listHash: '0x' + 'a1'.repeat(32), readAtMs: (at - 60) * 1000, stale: false })), nowMs: at * 1000, keyId: KEY.address, ...o }))
  if (!b.message) throw new Error(b.refused)
  return b.message
}
/** @param {any} [o] */
const verdict = (o = {}) => signVerdict(o.chain ?? 'base', message(o), KEY)
/** @param {any} [o] */
const receipt = (o = {}) => {
  const at = (o.at ?? T - 40) * 1000
  return /** @type {any} */ (makeReceipt({
    body: { chain: o.chain ?? 'base', address: TOKEN, listed: true, symbol: 'symbol' in o ? o.symbol : 'NVDAc', valid_until: new Date(at + 300_000).toISOString(), checked_block: BLOCK - 20, ...o.body },
    proof: { issuer: 'coinbase', addresses: 3, addresses_sha256: '2a'.repeat(32), addresses_url: 'https://proofofstock.com/api/list/' + 'a'.repeat(64) + '/addresses', read_at: new Date(at - 40_000).toISOString(), stale: false },
    appVersion: '0.12.0', at, listsRead: undefined,
  }))
}

// ---- transactions ----
const word = (/** @type {string} */ a) => '0x' + '0'.repeat(24) + a.slice(2)
const amount = (/** @type {bigint} */ n) => '0x' + n.toString(16).padStart(64, '0')
/** @param {string} token @param {string} from @param {string} to @param {bigint} n */
const move = (token, from, to, n) => ({ address: token, topics: [TRANSFER, word(from), word(to)], data: amount(n) })
/** ETH turned into its wrapped token, as Base's WETH writes it. @param {string} who @param {bigint} n */
const deposit = (who, n) => ({ address: WETH, topics: ['0x' + keccak256(Buffer.from('Deposit(address,uint256)', 'utf8')).toString('hex'), word(who)], data: amount(n) })
/** @param {string} sender @param {string} [entry] */
const userOp = (sender, entry = ENTRY_POINTS[1]) => ({ address: entry, topics: [USER_OPERATION, '0x' + '9a'.repeat(32), word(sender), word(ZERO)], data: '0x' + '00'.repeat(128) })
const BUY = [move(USDC, WALLET, POOL, 100_000_000n), move(TOKEN, POOL, WALLET, 2n * E18)]
/** @typedef {{ from?: string, to?: string | null, value?: bigint, logs?: any[], status?: string, final?: number, time?: number, chainId?: number, answerBlock?: any, patch?: (r: any, t: any) => void }} Tx */

/**
 * One node, answering for one transaction.
 * @param {Tx} [o]
 * @returns {(method: string, params: any[]) => any}
 */
const node = (o = {}) => (method, params) => {
  const blockHash = blockHashOf(BLOCK)
  if (method === 'eth_chainId') return '0x' + (o.chainId ?? CHAIN_ID.base).toString(16)
  const r = { transactionHash: HASH, status: o.status ?? '0x1', blockNumber: '0x' + BLOCK.toString(16), blockHash, from: o.from ?? WALLET, to: o.to === undefined ? ROUTER : o.to, logs: (o.logs ?? BUY).map((l, i) => ({ ...l, logIndex: '0x' + (i + 3).toString(16), transactionHash: HASH, blockHash, removed: false })) }
  const t = { hash: HASH, blockHash, from: r.from, to: r.to, value: '0x' + (o.value ?? 0n).toString(16) }
  if (o.patch) o.patch(r, t)
  if (method === 'eth_getTransactionReceipt') return r
  if (method === 'eth_getTransactionByHash') return t
  if (method === 'eth_getBlockByNumber') {
    if (params[0] === 'finalized') return { number: '0x' + (o.final ?? BLOCK + 500).toString(16), hash: blockHashOf(BLOCK + 500), timestamp: '0x1' }
    const n = Number(params[0])
    if (n === BLOCK) return { number: params[0], hash: blockHash, timestamp: '0x' + (o.time ?? T).toString(16) }
    return o.answerBlock !== undefined ? o.answerBlock : { number: params[0], hash: blockHashOf(n), timestamp: '0x' + (T - 400).toString(16) }
  }
  throw new Error('a method this tool should not call: ' + method)
}

/**
 * A fetch over made-up nodes, in the order of the default list, and our key file. Everything sent is kept in `sent`.
 * @param {(((method: string, params: any[]) => any) | null)[]} nodes null: the node does not answer
 * @param {any} [keys] the key file served at our address; null: it is not served
 * @param {readonly string[]} [urls]
 */
const world = (nodes, keys = keySet('production'), urls = DEFAULT_RPCS.base) => {
  /** @type {{ url: string, body: string, redirect: unknown }[]} */
  const sent = []
  const fetchImpl = async (/** @type {any} */ url, /** @type {any} */ init = {}) => {
    sent.push({ url: String(url), body: String(init.body ?? ''), redirect: init.redirect })
    if (String(url) === DEFAULT_KEYS_URL) return keys ? new Response(JSON.stringify(keys)) : new Response('no', { status: 404 })
    const n = nodes[urls.findIndex((u) => new URL(u).href === new URL(String(url)).href)]
    if (!n) throw new Error('connect ECONNREFUSED \u001b[31m' + url)
    const q = JSON.parse(init.body)
    const result = n(q.method, q.params)
    if (result instanceof Response) return result
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: q.id, result }))
  }
  return { sent, fetchImpl: /** @type {typeof fetch} */ (fetchImpl) }
}
/** Two nodes that agree on one transaction. @param {Tx} [o] */
const same = (o) => world([node(o), node(o)])
/** @param {any} doc @param {any} w @param {any} [over] @param {any} [io] */
const ask = (doc, w, over = {}, io = {}) => evidence(doc, { hash: HASH, wallet: null, rpcs: [], keys: null, ...over }, { fetchImpl: w.fetchImpl, nowS: () => NOW, ...io })
/** @param {any} r @param {string} id */
const line = (r, id) => r.lines.find((/** @type {any} */ l) => l.id === id)
/** @param {any} r */
const brief = (r) => `${r.outcome} | ` + r.lines.map((/** @type {any} */ l) => `${l.id}=${l.word}/${l.reason}`).join(' ')
/** @type {any[]} */
const seen = []
/** @param {string} label @param {any} r @param {string} outcome @param {Record<string, string>} [lines] */
const expect = (label, r, outcome, lines = {}) => {
  seen.push(r)
  check(label, r.outcome === outcome && r.exit === OUTCOMES[/** @type {keyof typeof OUTCOMES} */ (outcome)].exit && Object.entries(lines).every(([id, want]) => `${line(r, id).word}/${line(r, id).reason}` === want), brief(r))
}

console.log('the closed list of outcomes')
const good = await ask(verdict(), same())
expect('a signed answer that allowed the buy, in time, and the wallet paid: exit 0', good, 'allowed_before_trade', { intact: 'yes/holds', issued: 'yes/signed', transaction: 'yes/final', received: 'yes/received', paid: 'yes/gave_money', in_time: 'yes/in_time', allowed: 'yes/buy_ok' })
check('exit codes are the documented ones, each once', JSON.stringify(Object.values(OUTCOMES).map((o) => o.exit)) === '[0,1,2,3,4,5,6,7]')
{
  const bad = clone(verdict()); bad.message.expiresAt = String(T + 200)
  expect('a verdict changed after signing still names our key, and its signature is another\'s: exit 1', await ask(bad, same()), 'answer_not_intact', { intact: 'no/not_by_named_key' })
  expect('...known without the key file too', await ask(bad, world([node(), node()], null)), 'answer_not_intact', { intact: 'no/not_by_named_key' })
  const long = message(); long.expiresAt = String(Number(long.issuedAt) + 9000)
  const st = { pos_verdict: 1, domain: domainOf('base'), message: long, signature: KEY.sign(digestOf('base', long)) }
  const w2 = same(), r = await ask(st, w2)
  expect('a verdict that breaks a rule of the format, though our key signed it: exit 1', r, 'answer_not_intact', { intact: 'no/rule_broken', transaction: 'cannot_tell/not_asked' })
  check('...and no node is asked about a file that does not hold', w2.sent.every((s) => s.url === DEFAULT_KEYS_URL))
}
expect('issued after the block: exit 2', await ask(verdict({ at: T + 31, block: BLOCK - 1 }), same()), 'answer_not_in_time', { in_time: 'no/issued_after' })
expect('expired before the block: exit 2', await ask(verdict({ at: T - 331 }), same()), 'answer_not_in_time', { in_time: 'no/expired' })
expect('made at a later block than the transaction, whatever its clock says: exit 2', await ask(verdict({ block: BLOCK + 1 }), same()), 'answer_not_in_time', { in_time: 'no/later_block' })
expect('made at the very block the transaction is in: that block was already there, exit 2', await ask(verdict({ block: BLOCK }), same()), 'answer_not_in_time', { in_time: 'no/later_block' })
expect('no payment: received, exit 5', await ask(verdict(), same({ logs: [BUY[1]] })), 'received_payment_not_shown', { received: 'yes/received', paid: 'no/nothing_left' })
expect('received against an answer that denied it: exit 7', await ask(verdict({ code: 'buy_denied' }), same()), 'answer_did_not_allow', { allowed: 'no/other_action' })
expect('...and the refusal is said even when no payment is shown', await ask(verdict({ code: 'buy_denied' }), same({ logs: [BUY[1]] })), 'answer_did_not_allow', { paid: 'no/nothing_left', allowed: 'no/other_action' })
expect('received on "listed" alone, which is not a go-ahead: exit 7', await ask(verdict({ code: 'issuer_listed' }), same()), 'answer_did_not_allow', { allowed: 'no/other_action' })

console.log('who issued it')
{
  const r = await ask(receipt(), same())
  expect('an unsigned receipt, everything else in place: never evidence that we issued it, exit 3', r, 'issuer_not_shown', { intact: 'yes/holds', issued: 'cannot_tell/unsigned', received: 'yes/received', paid: 'yes/gave_money' })
  check('...it says at the top that anyone can write such a file', /not shown that Proof of Stock issued/.test(r.standing || '') && /Anyone can write a file like this one/.test(r.standing || '') && toText(r).indexOf('Anyone can write') < toText(r).indexOf('1. '))
  check('...its times are the holder\'s word, and a fit is never a yes', `${line(r, 'in_time').word}/${line(r, 'in_time').reason}` === 'cannot_tell/holders_word' && /the word of whoever holds the file/.test(line(r, 'in_time').evidence[0]), brief(r))
  check('...and it says the frozen list was not read again', /was not read again here/.test(line(r, 'intact').evidence.join(' ')))
}
expect('an unsigned receipt that is late by its own word is not in time', await ask(receipt({ at: T + 60, body: { checked_block: BLOCK - 1 } }), same()), 'answer_not_in_time', { in_time: 'no/issued_after' })
{
  const edited = { ...receipt(), verdict: 'not_listed', listed: false }
  expect('an edited receipt: exit 1', await ask(edited, same()), 'answer_not_intact', { intact: 'no/changed_or_malformed' })
  const elsewhere = receipt(); elsewhere.list.addresses_url = 'https://example.com/api/list/' + 'a'.repeat(64) + '/addresses'; elsewhere.sha256 = receiptHash(elsewhere)
  expect('a rehashed receipt that names a list elsewhere: exit 1', await ask(elsewhere, same()), 'answer_not_intact')
}
{
  const r = await ask(verdict(), world([node(), node()], keySet('test')))
  expect('signed by a test-stage key: no standing, exit 3', r, 'issuer_not_shown', { intact: 'yes/holds', issued: 'cannot_tell/test_key', in_time: 'cannot_tell/holders_word', allowed: 'cannot_tell/not_shown_to_be_ours' })
  check('...and the top says a test key carries no standing', /A test key carries no standing/.test(r.standing || ''))
}
expect('signed by a key that is not in the key file: exit 3', await ask(verdict(), world([node(), node()], keySet('production', OTHER.address))), 'issuer_not_shown', { intact: 'cannot_tell/signer_unknown', issued: 'cannot_tell/unknown_key' })
expect('the key file is not served: cannot tell, exit 4', await ask(verdict(), world([node(), node()], null)), 'cannot_tell', { intact: 'cannot_tell/key_file_not_read', issued: 'cannot_tell/key_file_not_read' })
expect('...nor when what is served is not a key file', await ask(verdict(), world([node(), node()], { keys: [] })), 'cannot_tell', { issued: 'cannot_tell/key_file_not_read' })
{
  const revoked = keySet('production'); Object.assign(revoked.keys[0], { status: 'revoked', revokedAt: String(T + 100) })
  expect('a revoked key: exit 1', await ask(verdict(), world([node(), node()], revoked)), 'answer_not_intact', { intact: 'no/key_revoked' })
  expect('an answer from later than this computer\'s clock: the clock may be wrong, cannot tell', await ask(verdict(), same(), {}, { nowS: () => T - 1000 }), 'cannot_tell', { intact: 'cannot_tell/clock_behind' })
}
{
  const KEYS = [{ network: 'base-sepolia', address: checksumAddress(KEY.address), status: 'active', not_before: null, not_after: null }]
  const plainReceipt = /** @type {any} */ (makeReceipt({ body: { chain: 'base', address: TOKEN, listed: true, symbol: 'NVDAc', valid_until: new Date((T + 260) * 1000).toISOString(), checked_block: BLOCK - 20 }, proof: { issuer: 'coinbase', addresses: 3, addresses_sha256: '2a'.repeat(32), addresses_url: 'https://proofofstock.com/api/list/' + 'a'.repeat(64) + '/addresses', read_at: new Date((T - 80) * 1000).toISOString(), stale: false }, appVersion: '0.12.0', at: (T - 40) * 1000, listsRead: undefined }))
  const signed = { ...plainReceipt, attestation: attestReceipt(/** @type {any} */ ({ receipt: plainReceipt, signer: KEY, network: 'base-sepolia', attesters: KEYS })) }
  expect('a receipt with a testnet attestation: a test key, exit 3', await ask(signed, same(), {}, { attesters: KEYS }), 'issuer_not_shown', { intact: 'yes/holds', issued: 'cannot_tell/test_key' })
  expect('...by a key we do not publish: exit 3', await ask(signed, same()), 'issuer_not_shown', { issued: 'cannot_tell/unknown_key' })
  const other = receipt({ at: T - 39 })
  expect('...moved onto another receipt: exit 1', await ask({ ...other, attestation: signed.attestation }, same(), {}, { attesters: KEYS }), 'answer_not_intact', { intact: 'no/rule_broken' })
}
{
  const both = { listed: true, receipt: receipt(), signed_verdict: { statement: verdict() } }
  expect('a whole answer with its signed verdict is read as the verdict', await ask({ listed: false, signed_verdict: { statement: verdict() } }, same()), 'allowed_before_trade')
  expect('a whole answer with its receipt is read as the receipt', await ask({ listed: true, receipt: receipt() }, same()), 'issuer_not_shown')
  expect('one with both is refused, not guessed', await ask(both, same()), 'cannot_tell', { intact: 'cannot_tell/two_answers' })
  for (const [what, doc] of /** @type {[string, any][]} */ ([['a Stamp', { format: 'proofofstock-stamp/1', statement: {}, receipt: receipt() }], ['null', null], ['a list', []], ['a number', 7], ['an empty object', {}]])) expect(`${what} is not a format this step reads: cannot tell`, await ask(doc, same()), 'cannot_tell', { intact: 'cannot_tell/format_not_read' })
}

console.log('the transaction, from two operators')
expect('it failed: exit 6', await ask(verdict(), same({ status: '0x0', logs: [] })), 'token_not_received', { transaction: 'no/failed', received: 'no/tx_failed' })
expect('one of the two has not seen it final: cannot tell, and what it moved is not said', await ask(verdict(), world([node(), node({ final: BLOCK - 1 })])), 'cannot_tell', { transaction: 'cannot_tell/not_final', received: 'cannot_tell/not_read', in_time: 'cannot_tell/not_read' })
expect('a failed one that is not final is not a failure yet', await ask(verdict(), same({ status: '0x0', logs: [], final: BLOCK - 1 })), 'cannot_tell', { transaction: 'cannot_tell/not_final' })
for (const [what, b] of /** @type {[string, Tx][]} */ ([['the amount', { logs: [BUY[0], move(TOKEN, POOL, WALLET, 3n * E18)] }], ['the block time', { time: T + 1 }], ['success', { status: '0x0', logs: [] }], ['the sender', { from: FRIEND }], ['the value', { value: 1n }], ['the block the answer names', { answerBlock: { number: '0x' + (BLOCK - 20).toString(16), hash: blockHashOf(BLOCK - 20), timestamp: '0x' + (T - 399).toString(16) } }]])) {
  const r = await ask(verdict(), world([node(), node(b), node()]))
  expect(`two nodes that differ on ${what}: cannot tell, and a third is not asked to outvote one`, r, 'cannot_tell', { transaction: 'cannot_tell/nodes_disagree' })
}
expect('only one node answers: cannot tell', await ask(verdict(), world([node()])), 'cannot_tell', { transaction: 'cannot_tell/too_few_nodes' })
expect('a node that is down is passed over for the next operator', await ask(verdict(), world([null, node(), null, node()])), 'allowed_before_trade')
expect('a node on another chain is not counted', await ask(verdict(), world([node({ chainId: 4663 }), node()])), 'cannot_tell', { transaction: 'cannot_tell/too_few_nodes' })
{
  const absent = (/** @type {string} */ m) => (m === 'eth_chainId' ? '0x2105' : null)
  const r = await ask(verdict(), world([absent, absent]))
  expect('no node has it: cannot tell, never "it does not exist"', r, 'cannot_tell', { transaction: 'cannot_tell/not_found' })
  const one = await ask(verdict(), world([node(), absent, absent]))
  expect('one node has it and two do not: cannot tell', one, 'cannot_tell', { transaction: 'cannot_tell/too_few_nodes' })
  check('...and it does not say that the nodes lack it', /^Only publicnode\.com gave this transaction/.test(line(one, 'transaction').evidence[0]), line(one, 'transaction').evidence[0])
  check('...and it says so', /does not show that it does not exist/.test(line(r, 'transaction').evidence[0]))
}
for (const [what, patch] of /** @type {[string, (r: any, t: any) => void][]} */ ([
  ['another transaction\'s receipt', (r) => { r.transactionHash = '0x' + 'dd'.repeat(32) }], ['a log of another transaction', (r) => { r.logs[0].transactionHash = '0x' + 'dd'.repeat(32) }],
  ['a log taken back', (r) => { r.logs[1].removed = true }], ['the same log twice', (r) => { r.logs[1].logIndex = r.logs[0].logIndex }], ['a status that is neither', (r) => { r.status = '0x2' }],
  ['a block that is not on its own chain', (r, t) => { r.blockHash = t.blockHash = '0x' + 'dd'.repeat(32); for (const l of r.logs) l.blockHash = r.blockHash }], ['logs that are not a list', (r) => { r.logs = {} }], ['an address of the wrong length', (r) => { r.from = '0x12' }], ['one sender in the receipt and another in the transaction', (r, t) => { t.from = FRIEND }],
  ['too many logs', (r) => { r.logs = Array.from({ length: MAX_LOGS + 1 }, (_, i) => ({ ...r.logs[0], logIndex: '0x' + i.toString(16) })) }],
])) expect(`a node that gives ${what} is not counted`, await ask(verdict(), world([node({ patch }), node({ patch })])), 'cannot_tell', { transaction: 'cannot_tell/too_few_nodes' })
for (const [what, o] of /** @type {[string, Tx][]} */ ([['the block', { time: 2 ** 45 }], ['the block the answer names', { answerBlock: { number: '0x' + (BLOCK - 20).toString(16), hash: blockHashOf(BLOCK - 20), timestamp: '0x' + (2 ** 45).toString(16) } }]])) expect(`a time of ${what} past what a date can hold is not a time`, await ask(verdict(), same(o)), 'cannot_tell', { transaction: 'cannot_tell/too_few_nodes' })
expect('a node that gives another block than the one the answer names is not counted', await ask(verdict(), same({ answerBlock: { number: '0x' + (BLOCK - 21).toString(16), hash: blockHashOf(BLOCK - 20), timestamp: '0x1' } })), 'cannot_tell', { transaction: 'cannot_tell/too_few_nodes' })
{
  const huge = () => new Response('{"x":"' + 'a'.repeat(5 * 1024 * 1024) + '"}')
  expect('a reply past the size limit is not read', await ask(verdict(), world([huge, huge])), 'cannot_tell', { transaction: 'cannot_tell/too_few_nodes' })
  const hang = /** @type {typeof fetch} */ ((/** @type {any} */ url, /** @type {any} */ init) => (String(url) === DEFAULT_KEYS_URL ? Promise.resolve(new Response(JSON.stringify(keySet('production')))) : new Promise((resolve, reject) => { init.signal.addEventListener('abort', () => reject(new Error('aborted'))) })))
  const t0 = Date.now(), keep = setInterval(() => {}, 50)
  const r = await ask(verdict(), { fetchImpl: hang }, {}, { requestTimeoutMs: 5000, totalTimeoutMs: 200 })
  clearInterval(keep)
  expect('nodes that never answer: the whole run ends at its limit', r, 'cannot_tell', { transaction: 'cannot_tell/out_of_time' })
  check('...in time', Date.now() - t0 < 3000, Date.now() - t0)
}
check('the default nodes are run by different operators, on both chains', Object.values(DEFAULT_RPCS).every((l) => independent(l).length === l.length && l.length >= 3))
check('two addresses of one operator are one vote, and so is this machine under its names', independent(['https://base.drpc.org', 'https://lb.drpc.live/base/k']).length === 1 && independent(['http://localhost:1', 'http://127.0.0.1:2', 'http://[::1]:3']).length === 1)
check('...and so are all nodes that do not say who runs them', independent(['https://127.0.0.1', 'https://127.0.0.2', 'https://0.0.0.0', 'https://[::ffff:127.0.0.1]', 'https://localhost.', 'https://a.localhost', 'https://203.0.113.5', 'https://203.0.113.6', 'https://mynode']).length === 1 && independent(['https://base.drpc.org', 'https://base.drpc.org.']).length === 1)
{
  const urls = ['https://a.drpc.org/', 'https://b.drpc.live/']
  expect('...so two nodes of one operator are not enough', await ask(verdict(), world([node(), node()], undefined, urls), { rpcs: urls }), 'cannot_tell', { transaction: 'cannot_tell/too_few_nodes' })
}

console.log('what moved')
expect('a plain transfer from somebody else is received, and nothing was given', await ask(verdict(), same({ from: FRIEND, to: TOKEN, logs: [move(TOKEN, FRIEND, WALLET, E18)] })), 'received_payment_not_shown', { received: 'yes/received', paid: 'no/nothing_left' })
{
  const r = await ask(verdict(), same({ logs: [move(USDC, POOL, WALLET, 100_000_000n), move(TOKEN, WALLET, POOL, E18)] }))
  expect('a sale is not the pool\'s purchase: exit 6', r, 'token_not_received', { received: 'no/sold' })
}
expect('a sale for ETH shows no money in the logs: cannot tell', await ask(verdict(), same({ logs: [move(TOKEN, WALLET, POOL, E18), move(WETH, POOL, ROUTER, E18)] })), 'cannot_tell', { received: 'cannot_tell/wallet_not_shown' })
expect('...nor when the pool is named as the wallet', await ask(verdict(), same({ logs: [move(TOKEN, WALLET, POOL, E18), move(WETH, POOL, ROUTER, E18)] }), { wallet: POOL }), 'received_payment_not_shown', { received: 'yes/received', paid: 'cannot_tell/wallet_did_not_act' })
expect('a Transfer log from another contract does not count', await ask(verdict(), same({ logs: [BUY[0], move(OTHER_TOKEN, POOL, WALLET, E18)] })), 'token_not_received', { received: 'no/only_other_contracts' })
expect('...nor one from the implementation behind a proxy', await ask(verdict(), same({ logs: [BUY[0], move(IMPL, POOL, WALLET, E18)] })), 'token_not_received', { received: 'no/only_other_contracts' })
expect('no Transfer at all: exit 6', await ask(verdict(), same({ logs: [] })), 'token_not_received', { received: 'no/no_transfer' })
expect('a burn brings it to nobody', await ask(verdict(), same({ logs: [move(TOKEN, WALLET, ZERO, E18)] })), 'token_not_received', { received: 'no/burned_or_nothing_kept' })
{
  const r = await ask(verdict(), same({ logs: [BUY[0], move(TOKEN, ZERO, WALLET, E18)] }))
  expect('money for a new token: nobody gave the token up, so who was paid is not shown', r, 'received_payment_not_shown', { received: 'yes/received', paid: 'cannot_tell/no_seller_paid' })
  check('...and is said to be newly created', /newly created \(minted\)/.test(line(r, 'received').evidence[1]))
}
expect('a mint nobody paid for is received', await ask(verdict(), same({ to: TOKEN, from: FRIEND, logs: [move(TOKEN, ZERO, WALLET, E18)] })), 'received_payment_not_shown')
{
  const r = await ask(verdict(), same({ logs: [move(USDC, WALLET, ROUTER, 100_000_000n), move(TOKEN, POOL, ROUTER, 3n * E18), move(TOKEN, ROUTER, WALLET, 2n * E18), move(TOKEN, ROUTER, WALLET, E18), move(USDC, ROUTER, POOL, 60_000_000n), move(USDC, ROUTER, WALLET, 40_000_000n)] }))
  expect('through a router, in two parts, with change: one wallet, net amounts', r, 'allowed_before_trade')
  check('...the amount is in the smallest units, with no guess at the whole ones: the token was not asked', /^Amount: \d+ of the token's smallest units, net of 2 transfers in \(its decimals were not read\)\.$/.test(line(r, 'received').evidence[1]), line(r, 'received').evidence[1])
  check('...the amount is the sum and the price is less the change', /Amount: 3000000000000000000 /.test(line(r, 'received').evidence[1]) && /net of 2 transfers/.test(line(r, 'received').evidence[1]) && /gave 60 USDC/.test(line(r, 'paid').evidence[0]), line(r, 'paid').evidence[0])
}
expect('money that all came back is not a payment', await ask(verdict(), same({ logs: [...BUY, move(USDC, POOL, WALLET, 100_000_000n)] })), 'received_payment_not_shown', { paid: 'no/nothing_left' })
expect('a made-up token leaving the wallet is not a payment', await ask(verdict(), same({ logs: [move(OTHER_TOKEN, WALLET, FRIEND, E18), move(TOKEN, FRIEND, WALLET, E18)] })), 'received_payment_not_shown', { paid: 'cannot_tell/unknown_asset_left' })
expect('somebody else paying is not this wallet giving money', await ask(verdict(), same({ logs: [move(USDC, FRIEND, POOL, 100_000_000n), BUY[1]] })), 'received_payment_not_shown', { paid: 'no/nothing_left' })
{
  const r = await ask(verdict(), same({ value: E18 / 4n, logs: [deposit(ROUTER, E18 / 4n), move(WETH, ROUTER, POOL, E18 / 4n), BUY[1]] }))
  expect('ETH sent with the transaction is a payment', r, 'allowed_before_trade')
  check('...said as "up to", for a refund would not show', /up to 0\.25 ETH \(a refund would not show\)/.test(line(r, 'paid').evidence[0]))
}
{
  const logs = [move(USDC, SAFE, POOL, 100_000_000n), move(TOKEN, POOL, SAFE, E18)]
  const r = await ask(verdict(), same({ from: BUNDLER, to: ENTRY_POINTS[1], value: 5n, logs: [...logs, userOp(SAFE)] }))
  expect('a smart account run by an EntryPoint is the wallet, not the bundler that sent it', r, 'allowed_before_trade')
  check('...named as such, and the bundler\'s ETH is not its payment', r.lines[3].evidence[0].includes(SAFE) && /smart account/.test(r.lines[3].evidence[0]) && !/ETH/.test(line(r, 'paid').evidence[0]))
  expect('a contract that only claims to be an EntryPoint names nobody', await ask(verdict(), same({ from: BUNDLER, to: ROUTER, logs: [...logs, userOp(SAFE, ROUTER)] })), 'cannot_tell', { received: 'cannot_tell/wallet_not_shown' })
  expect('a wallet the transaction does not show can be named: it received, but whether it gave the money is not shown', await ask(verdict(), same({ from: BUNDLER, to: SAFE, logs }), { wallet: SAFE }), 'received_payment_not_shown', { received: 'yes/received', paid: 'cannot_tell/wallet_did_not_act' })
  expect('two smart accounts in one bundle: cannot tell which', await ask(verdict(), same({ from: BUNDLER, logs: [...logs, move(TOKEN, POOL, FRIEND, E18), userOp(SAFE), userOp(FRIEND)] })), 'cannot_tell', { received: 'cannot_tell/several_receivers' })
}
{
  const r = await ask(verdict(), same(), { wallet: FRIEND })
  expect('a named wallet that got none: exit 6', r, 'token_not_received', { received: 'no/named_wallet_got_none' })
  check('...and the headline does not say that nobody got it', /to the wallet named, or to any wallet it shows\.$/.test(r.conclusion), r.conclusion)
}
expect('a named wallet that gave it up: exit 6', await ask(verdict(), same({ from: FRIEND }), { wallet: POOL }), 'token_not_received', { received: 'no/named_wallet_got_none' })
expect('a Transfer of the token that does not parse: cannot tell', await ask(verdict(), same({ logs: [BUY[0], { ...BUY[1], data: '0x' }] })), 'cannot_tell', { received: 'cannot_tell/malformed_logs' })
{
  const [, RWETH] = PAYMENT_ASSETS.robinhood.map((a) => a.address)
  const eth = [move(RWETH, ZERO, ROUTER, E18), move(RWETH, ROUTER, POOL, E18), BUY[1]], at4663 = { chainId: 4663, value: E18, logs: eth }
  expect('Robinhood Chain: ETH sent, wrapped the way its WETH writes it', await ask(verdict({ chain: 'robinhood' }), world([node(at4663), node(at4663)], undefined, DEFAULT_RPCS.robinhood)), 'allowed_before_trade')
  const g = [move(PAYMENT_ASSETS.robinhood[0].address, WALLET, POOL, 5_000_000n), BUY[1]]
  const w = world([node({ chainId: 4663, logs: g }), node({ chainId: 4663, logs: g })], undefined, DEFAULT_RPCS.robinhood)
  const r = await ask(verdict({ chain: 'robinhood' }), w)
  expect('Robinhood Chain: its own nodes, and USDG is money there', r, 'allowed_before_trade')
  check('...and only there', w.sent.every((s) => s.url === DEFAULT_KEYS_URL || DEFAULT_RPCS.robinhood.includes(s.url)))
}
{
  /** @param {any} d */
  const own = (d) => [...d.stableAssets, d.wrappedNative].join()
  check('what counts as money is the chains\' own stables and wrapped native', own(BASE_DESCRIPTOR) === PAYMENT_ASSETS.base.map((a) => a.address).join() && own(ROBINHOOD_DESCRIPTOR) === PAYMENT_ASSETS.robinhood.map((a) => a.address).join())
  check('amounts are written exactly', units(1n, 18) === '0.000000000000000001' && units(1_500_000n, 6) === '1.5' && units(0n, 6) === '0' && units(2n ** 200n, 0) === (2n ** 200n).toString())
}

console.log('money that left, and was not seen to go to whoever gave the token')
/** @param {string} label @param {Tx} tx @param {string} reason @param {string | null} [wallet] */
const open = async (label, tx, reason, wallet = null) => expect(label, await ask(verdict(), same(tx), { wallet }), 'received_payment_not_shown', { received: 'yes/received', paid: `cannot_tell/${reason}` })
await open('a gift to a smart account that pays its paymaster in USDC', { from: BUNDLER, to: ENTRY_POINTS[1], logs: [move(TOKEN, FRIEND, SAFE, E18), move(USDC, SAFE, ROUTER, 50_000n), userOp(SAFE)] }, 'no_seller_paid')
await open('an airdrop claimed with one wei', { value: 1n, logs: [move(TOKEN, ROUTER, WALLET, E18)] }, 'no_seller_paid')
await open('money for another token, while dust of this one arrives', { logs: [move(USDC, WALLET, POOL, 100_000_000n), move(OTHER_TOKEN, POOL, WALLET, E18), move(TOKEN, FRIEND, WALLET, 1n)] }, 'no_seller_paid')
await open('...and when one contract holds both pools', { logs: [move(USDC, WALLET, POOL, 100_000_000n), move(OTHER_TOKEN, POOL, WALLET, E18), move(TOKEN, POOL, WALLET, 1n)] }, 'other_things_received')
await open('...and when the other token is money too', { logs: [move(USDC, WALLET, POOL, 100_000_000n), move(WETH, POOL, WALLET, E18), move(TOKEN, POOL, WALLET, 1n)] }, 'other_things_received')
await open('...and when it is an NFT', { logs: [move(USDC, WALLET, POOL, 100_000_000n), { address: OTHER_TOKEN, topics: [TRANSFER, word(POOL), word(WALLET), amount(7n)], data: '0x' }, move(TOKEN, POOL, WALLET, 1n)] }, 'other_things_received')
await open('a loan repaid in one contract, the collateral back from another', { logs: [move(USDC, WALLET, POOL, 100_000_000n), move(TOKEN, FRIEND, WALLET, E18)] }, 'no_seller_paid')
{
  const r = await ask(verdict(), same({ logs: [move(USDC, WALLET, POOL, 100_000_000n), move(TOKEN, POOL, WALLET, E18)] }))
  expect('a loan repaid and the collateral back from one contract looks like a swap', r, 'allowed_before_trade')
  check('...so the headline says what was seen, and the line says that a loan looks the same', /an address received the token and gave money\.$/.test(r.conclusion) && /A loan repaid.*one person can hold both sides/.test(line(r, 'paid').evidence[0]))
}
await open('an account that calls itself with ETH gives nobody anything', { to: WALLET, value: E18, logs: [move(WETH, FRIEND, POOL, E18), BUY[1]] }, 'eth_would_not_show')
await open('a Safe\'s sale sent by a relayer, with the pool named as the wallet', { from: BUNDLER, to: SAFE, logs: [move(TOKEN, SAFE, POOL, E18), move(USDC, POOL, SAFE, 100_000_000n)] }, 'wallet_did_not_act', POOL)
await open('somebody else pays the pool, and this wallet only a fee', { value: 1n, logs: [move(USDC, FRIEND, POOL, 100_000_000n), BUY[1]] }, 'somebody_else_paid')
await open('...also when the other one gets some of the token', { value: 1n, logs: [move(USDC, FRIEND, POOL, 100_000_000n), BUY[1], move(TOKEN, POOL, FRIEND, E18)] }, 'somebody_else_paid')
await open('another account\'s ETH, which does not show, in the same bundle', { from: BUNDLER, to: ENTRY_POINTS[1], logs: [move(USDC, SAFE, ROUTER, 50_000n), deposit(ROUTER, E18), move(WETH, ROUTER, POOL, E18), move(TOKEN, POOL, SAFE, E18), userOp(SAFE), userOp(FRIEND)] }, 'several_acted')
await open('one account of a bundle sells to another', { from: BUNDLER, to: ENTRY_POINTS[1], logs: [move(USDC, SAFE, FRIEND, 50_000n), move(TOKEN, FRIEND, SAFE, E18), userOp(SAFE), userOp(FRIEND)] }, 'sender_gave_token')
await open('gas paid in USDC, while a router wraps ETH that is not shown to be the wallet\'s', { from: BUNDLER, to: ENTRY_POINTS[1], logs: [move(USDC, SAFE, FRIEND, 50_000n), deposit(ROUTER, E18), move(WETH, ROUTER, POOL, E18), move(TOKEN, POOL, SAFE, E18), userOp(SAFE)] }, 'not_followed_to_seller')
await open('...and when the fee goes to that very router', { from: BUNDLER, to: ENTRY_POINTS[1], logs: [move(USDC, SAFE, ROUTER, 50_000n), deposit(ROUTER, E18), move(WETH, ROUTER, POOL, E18), move(TOKEN, POOL, SAFE, E18), userOp(SAFE)] }, 'not_followed_to_seller')
await open('a claim for one wei, where the contract buys with its own ETH', { value: 1n, logs: [deposit(ROUTER, E18), move(WETH, ROUTER, POOL, E18), BUY[1]] }, 'not_followed_to_seller')
await open('...also when it wraps that in two parts for two pools, each no more than was sent', { value: E18, logs: [deposit(ROUTER, E18), deposit(ROUTER, E18), move(WETH, ROUTER, POOL, E18), move(WETH, ROUTER, SAFE, E18), move(TOKEN, SAFE, WALLET, E18), BUY[1]] }, 'not_followed_to_seller')
await open('a friend pays the pool and is given a made-up token, and this wallet pays a fee', { logs: [move(USDC, WALLET, SAFE, 50_000n), move(USDC, FRIEND, POOL, 100_000_000n), move(OTHER_TOKEN, SAFE, FRIEND, E18), BUY[1]] }, 'not_followed_to_seller')
await open('...and when the fee leads to other money, and that back to a friend\'s dollars', { logs: [move(USDC, WALLET, SAFE, 50_000n), move(WETH, SAFE, FRIEND, 1n), move(USDC, FRIEND, POOL, 100_000_000n), BUY[1]] }, 'not_followed_to_seller')
await open('...and when the two go through one router', { logs: [move(USDC, WALLET, ROUTER, 50_000n), move(USDC, FRIEND, ROUTER, 100_000_000n), move(USDC, ROUTER, POOL, 100_050_000n), move(OTHER_TOKEN, SAFE, FRIEND, E18), BUY[1]] }, 'not_followed_to_seller')
await open('a fee elsewhere, while another swap puts money into the same pool contract', { logs: [move(USDC, WALLET, SAFE, 50_000n), move(WETH, FRIEND, POOL, E18), move(OTHER_TOKEN, POOL, FRIEND, E18), BUY[1]] }, 'not_followed_to_seller')
// PM: one contract that holds the pools of many tokens. BTC: a token this tool does not list. DEX: another pool.
const PM = A('88'), BTC = A('99'), DEX = A('8a'), PAYM = A('9b'), one = move(USDC, WALLET, PM, 1n), sold = move(TOKEN, PM, WALLET, E18)
await open('somebody pays the shared pool in a token not listed here, and this wallet puts in one unit', { logs: [one, move(BTC, FRIEND, PM, E18), sold] }, 'not_followed_to_seller')
await open('...and a paymaster passes its fee on to that pool', { from: BUNDLER, to: ENTRY_POINTS[1], logs: [move(USDC, SAFE, PAYM, 12_000n), move(USDC, PAYM, PM, 12_000n), move(BTC, DEX, PM, E18), move(TOKEN, PM, SAFE, E18), userOp(SAFE)] }, 'not_followed_to_seller')
await open('...and it pays at the first pool of a route', { logs: [one, move(BTC, DEX, PM, E18), move(WETH, PM, POOL, E18), move(TOKEN, POOL, WALLET, E18)] }, 'not_followed_to_seller')
await open('...and in a money that is listed, while a made-up token hides who paid', { logs: [one, move(WETH, FRIEND, PM, E18), move(OTHER_TOKEN, ROUTER, FRIEND, 1n), sold] }, 'not_followed_to_seller')
await open('...and in ETH wrapped at the pool itself', { logs: [one, deposit(PM, E18), sold] }, 'not_followed_to_seller')
/** @param {string} what @param {any} log */
const paidIn = (what, log) => open(`...and in ${what}`, { logs: [one, log, sold] }, 'not_followed_to_seller')
await paidIn('an NFT', { address: BTC, topics: [TRANSFER, word(FRIEND), word(PM), amount(7n)], data: '0x' })
await paidIn('an ERC-1155 token', { address: BTC, topics: [TRANSFER_SINGLE, word(FRIEND), word(FRIEND), word(PM)], data: amount(7n) + amount(1n).slice(2) })
await paidIn('a claim on the pool, given back to it', { address: PM, topics: [TRANSFER_CLAIM, word(FRIEND), word(ZERO), amount(7n)], data: word(FRIEND) + amount(E18).slice(2) })
await paidIn('shares of the pool, burned', move(PM, FRIEND, ZERO, E18))
await paidIn('a token that writes its Transfer in a shape of its own', { address: BTC, topics: [TRANSFER], data: word(FRIEND) + word(PM).slice(2) + amount(E18).slice(2) })
await open('the last pool of a route gets another one\'s money too, more than the first pool gave', { logs: [one, move(WETH, PM, POOL, 1n), move(WETH, DEX, POOL, E18), move(BTC, FRIEND, DEX, E18), move(TOKEN, POOL, WALLET, E18)] }, 'not_followed_to_seller')
await open('the money goes to a seller whose tokens went to somebody else', { logs: [BUY[0], move(TOKEN, POOL, FRIEND, E18), move(TOKEN, SAFE, WALLET, 1n)] }, 'not_followed_to_seller')
await open('somebody\'s wrapped ETH is turned into plain ETH, which may have paid', { logs: [one, move(BTC, FRIEND, DEX, E18), move(WETH, DEX, ROUTER, E18), { ...deposit(ROUTER, E18), topics: ['0x' + keccak256(Buffer.from('Withdrawal(address,uint256)', 'utf8')).toString('hex'), word(ROUTER)] }, sold] }, 'eth_taken_out')
await open('a new token whose price is burned: the zero address is nobody\'s till', { logs: [move(USDC, WALLET, ZERO, 100_000_000n), move(TOKEN, ZERO, WALLET, E18)] }, 'no_seller_paid')
await open('a payment token\'s log that does not parse is not passed over', { logs: [...BUY, { ...move(USDC, WALLET, POOL, 1n), data: '0x' }] }, 'malformed_logs')
await open('...nor a wrapping of ETH that does not', { value: 1n, logs: [...BUY, { ...deposit(ROUTER, 1n), data: '0x' }] }, 'malformed_logs')
{
  const nft = { address: OTHER_TOKEN, topics: [TRANSFER, word(WALLET), word(ZERO), amount(7n)], data: '0x' }
  const r = await ask(verdict(), same({ logs: [nft, BUY[1]] }))
  expect('a liquidity position closed: an NFT left, and it is called one', r, 'received_payment_not_shown', { paid: 'cannot_tell/nft_left' })
  check('...by that name', /^An NFT left the wallet/.test(line(r, 'paid').evidence[0]))
}
expect('ETH unwrapped by the wallet is still its own money', await ask(verdict(), same({ logs: [move(WETH, WALLET, ZERO, E18), BUY[1]] })), 'received_payment_not_shown', { paid: 'no/nothing_left' })
expect('a smart account that sells is the seller: exit 6', await ask(verdict(), same({ from: BUNDLER, to: ENTRY_POINTS[1], logs: [move(TOKEN, SAFE, POOL, E18), move(USDC, POOL, SAFE, 100_000_000n), userOp(SAFE)] })), 'token_not_received', { received: 'no/sold' })
expect('a direct call to the token that pays out to several: cannot tell which', await ask(verdict(), same({ from: FRIEND, to: TOKEN, logs: [move(TOKEN, FRIEND, WALLET, E18), move(TOKEN, FRIEND, SAFE, E18)] })), 'cannot_tell', { received: 'cannot_tell/several_receivers' })
expect('a route over two pools: the pool that gave the token got the money of the last leg', await ask(verdict(), same({ logs: [move(USDC, WALLET, POOL, 100_000_000n), move(WETH, POOL, FRIEND, E18), move(TOKEN, FRIEND, WALLET, E18)] })), 'allowed_before_trade')
await open('...and over a token that is not money: it cannot be told from a token made up to lead there', { logs: [move(USDC, WALLET, POOL, 100_000_000n), move(OTHER_TOKEN, POOL, SAFE, E18), move(WETH, SAFE, FRIEND, E18), move(TOKEN, FRIEND, WALLET, E18)] }, 'not_followed_to_seller')

expect('a router that splits the payment over two pools and takes a fee from it', await ask(verdict(), same({ logs: [move(USDC, WALLET, ROUTER, 100_000_000n), move(USDC, ROUTER, BUNDLER, 1_000_000n), move(USDC, ROUTER, POOL, 60_000_000n), move(USDC, ROUTER, SAFE, 39_000_000n), move(TOKEN, POOL, ROUTER, 6n), move(TOKEN, SAFE, ROUTER, 4n), move(TOKEN, ROUTER, WALLET, 10n)] })), 'allowed_before_trade')
expect('...and a route whose router holds the money between the pools, paid out before it is paid', await ask(verdict(), same({ logs: [move(WETH, POOL, ROUTER, E18), move(USDC, WALLET, ROUTER, 100_000_000n), move(USDC, ROUTER, POOL, 100_000_000n), move(TOKEN, FRIEND, WALLET, E18), move(WETH, ROUTER, FRIEND, E18)] })), 'allowed_before_trade')
expect('a payment split over two first pools that meet again in the last one', await ask(verdict(), same({ logs: [move(USDC, WALLET, ROUTER, 100n), move(USDC, ROUTER, PM, 60n), move(USDC, ROUTER, DEX, 40n), move(WETH, PM, ROUTER, 6n), move(WETH, DEX, ROUTER, 4n), move(WETH, ROUTER, POOL, 10n), BUY[1]] })), 'allowed_before_trade')
expect('a pool paid by the wallet in wrapped ETH and in ETH sent', await ask(verdict(), same({ value: 5n, logs: [deposit(ROUTER, 5n), move(WETH, WALLET, POOL, 7n), move(WETH, ROUTER, POOL, 5n), BUY[1]] })), 'allowed_before_trade')
expect('ETH sent, a fee kept back, the rest wrapped', await ask(verdict(), same({ value: E18, logs: [deposit(ROUTER, E18 - 5n), move(WETH, ROUTER, POOL, E18 - 5n), BUY[1]] })), 'allowed_before_trade')
{
  // Money that only goes round, and a chain of hands longer than any route: both end, and neither is a yes.
  await open('money that goes round between two addresses ends the search', { logs: [move(USDC, WALLET, ROUTER, 9n), move(USDC, ROUTER, SAFE, 9n), move(USDC, SAFE, ROUTER, 9n), move(WETH, FRIEND, POOL, 1n), move(OTHER_TOKEN, POOL, FRIEND, 1n), BUY[1]] }, 'not_followed_to_seller')
  const hand = (/** @type {number} */ i) => '0x' + (0x9000 + i).toString(16).padStart(40, '0')
  const long = Array.from({ length: 40 }, (_, i) => move(USDC, hand(i), hand(i + 1), 9n))
  await open('a chain of forty hands is not followed to its end', { logs: [move(USDC, WALLET, hand(0), 9n), ...long, move(USDC, hand(40), POOL, 9n), BUY[1]] }, 'not_followed_to_seller')
}

{
  // A transaction made to be slow: as many logs as are read, each by another address about another token. What is counted
  // is how often a log is looked at, never seconds.
  const reads = (/** @type {number} */ n) => {
    let count = 0
    const at = (/** @type {number} */ i) => '0x' + (0x9000 + i).toString(16).padStart(40, '0')
    const logs = [...BUY, ...Array.from({ length: Math.floor((n - 2) / 3) }, (_, i) => [move(USDC, at(i), POOL, 1n), move(at(i + 1e5), POOL, at(i), 1n), move(TOKEN, at(i), at(i + 1), 1n)]).flat()]
    const watched = logs.map((l) => ({ get address () { count++; return l.address }, topics: l.topics, data: l.data }))
    readTrade('base', TOKEN, { succeeded: true, block: BLOCK, blockHash: blockHashOf(BLOCK), blockTime: T, from: WALLET, to: ROUTER, value: 0n, logs: watched, final: true, answerBlock: null })
    return count / logs.length
  }
  const [few, many] = [reads(200), reads(MAX_LOGS)]
  check('a transaction made to be slow: each log is looked at a fixed number of times, however many there are', many < 60 && many < few * 1.2, `${few} ${many}`)
}

console.log('the time')
expect('in the same second as the block: two clocks can differ by that much, cannot tell', await ask(verdict({ at: T }), same()), 'cannot_tell', { in_time: 'cannot_tell/clocks_too_close' })
expect('a few seconds after the block: cannot tell either', await ask(verdict({ at: T + 30, block: BLOCK - 1 }), same()), 'cannot_tell', { in_time: 'cannot_tell/clocks_too_close' })
/** The block the answer names, at a time of its own. @param {number} time @returns {Tx} */
const namedAt = (time) => ({ answerBlock: { number: '0x' + (BLOCK - 20).toString(16), hash: blockHashOf(BLOCK - 20), timestamp: '0x' + time.toString(16) } })
for (const [label, o, tx, says] of /** @type {[string, any, Tx, RegExp][]} */ ([
  ['one second before it: in time, by two clocks', { at: T - 1 }, {}, /Only 1 s between them, so this rests on two clocks agreeing/],
  ['at its last second: still valid, by two clocks', { at: T - 300 }, {}, /Only 0 s before it ran out, so this rests on two clocks/],
  ['29 seconds before it: by two clocks', { at: T - 29 }, {}, /Only 29 s between them/],
  ['the block it names is younger than its own time: the later of the two counts', { at: T - 34 }, namedAt(T - 5), /Only 5 s between them/],
])) {
  const r = await ask(verdict(o), same(tx))
  expect(label, r, 'allowed_before_trade', { in_time: 'yes/in_time_by_two_clocks' })
  check('...said in the line and in the headline', says.test(line(r, 'in_time').evidence[2]) && r.conclusion.endsWith(TWO_CLOCKS) && toText(r).replace(/\n/g, ' ').includes(TWO_CLOCKS), line(r, 'in_time').evidence[2] + r.conclusion)
}
{
  const r = await ask(verdict({ at: T - 30 }), same(namedAt(T - 200)))
  expect('30 seconds before it: past what two clocks can differ by', r, 'allowed_before_trade', { in_time: 'yes/in_time' })
  check('...counted from its own time when that is the later one, and the headline has nothing to add', /^30 s between them/.test(line(r, 'in_time').evidence[2]) && !r.conclusion.includes(TWO_CLOCKS), line(r, 'in_time').evidence[2])
  const d = await ask(verdict({ at: T - 5, code: 'buy_denied' }), same())
  check('a refusal that rests on two clocks says so too', d.outcome === 'answer_did_not_allow' && d.conclusion.endsWith(TWO_CLOCKS), d.conclusion)
}
expect('the block it names is as young as the transaction\'s: cannot tell, whatever its own time says', await ask(verdict({ at: T - 20 }), same(namedAt(T))), 'cannot_tell', { in_time: 'cannot_tell/clocks_too_close' })
expect('a receipt half a second past the margin is late: its time is rounded up', await ask(receipt({ at: T + 30.5 }), same()), 'answer_not_in_time', { in_time: 'no/issued_after' })
expect('...and its end is rounded down', await ask(receipt({ at: T - 330.5 }), same()), 'answer_not_in_time', { in_time: 'no/expired' })
expect('just past it: cannot tell', await ask(verdict({ at: T - 301 }), same()), 'cannot_tell', { in_time: 'cannot_tell/clocks_too_close' })
expect('the block it names is not on the chain: cannot tell', await ask(verdict(), same({ answerBlock: { number: '0x' + (BLOCK - 20).toString(16), hash: '0x' + 'dd'.repeat(32), timestamp: '0x1' } })), 'cannot_tell', { in_time: 'cannot_tell/answer_block_not_on_chain' })
expect('...nor known to the nodes: cannot tell', await ask(verdict(), same({ answerBlock: null })), 'cannot_tell', { in_time: 'cannot_tell/answer_block_not_on_chain' })
expect('the block it names is later than its own time: one clock is wrong, cannot tell', await ask(verdict(), same({ answerBlock: { number: '0x' + (BLOCK - 20).toString(16), hash: blockHashOf(BLOCK - 20), timestamp: '0x' + (T - 5).toString(16) } })), 'cannot_tell', { in_time: 'cannot_tell/clocks_disagree' })
check('each time says whose clock it is', /Proof of Stock's clock/.test(line(good, 'in_time').evidence[0]) && /sequencer/.test(line(good, 'in_time').evidence[1]))
expect('a receipt with no end of validity: cannot tell, not "valid"', await ask(receipt({ body: { valid_until: null } }), same()), 'issuer_not_shown', { in_time: 'cannot_tell/no_times' })

console.log('the rule behind the conclusion')
{
  const ids = /** @type {const} */ (['intact', 'issued', 'transaction', 'received', 'paid', 'in_time', 'allowed'])
  let zero = 0, wrong = 0
  for (let n = 0; n < 3 ** ids.length; n++) {
    const w = /** @type {any} */ ({})
    ids.forEach((id, i) => { w[id] = { word: ['yes', 'no', 'cannot_tell'][Math.floor(n / 3 ** i) % 3], reason: 'any' } })
    const out = conclude(w), all = ids.every((id) => w[id].word === 'yes')
    if (out === 'allowed_before_trade') zero++
    if ((out === 'allowed_before_trade') !== all) wrong++
    if (['intact', 'issued', 'transaction', 'received', 'in_time'].every((id) => w[id].word === 'yes') && w.allowed.word === 'no' && out !== 'answer_did_not_allow') wrong++
    if (['allowed_before_trade', 'received_payment_not_shown', 'answer_did_not_allow'].includes(out) && !(['intact', 'issued', 'transaction', 'received', 'in_time'].every((id) => w[id].word === 'yes'))) wrong++
  }
  check('of every combination of answers, only seven times yes is exit 0, and nothing says we signed it without that shown', zero === 1 && wrong === 0, `${zero} ${wrong}`)
}

console.log('what leaves this machine')
{
  const w = same(), r = receipt()
  await ask(r, w)
  const allowed = new Set([HASH, '0x' + BLOCK.toString(16), '0x' + (BLOCK - 20).toString(16), 'finalized', false])
  check('a node is sent the transaction hash and block numbers, nothing else', w.sent.length > 4 && w.sent.every((s) => JSON.parse(s.body).params.every((/** @type {any} */ p) => allowed.has(p))), w.sent.map((s) => s.body).join('\n'))
  check('a node that sends the reader elsewhere is not followed', w.sent.every((s) => s.redirect === 'error'))
  check('for a receipt nobody but the nodes is asked, not even the list it names', w.sent.every((s) => DEFAULT_RPCS.base.includes(s.url)))
  check('no request carries the token, the wallet or the receipt\'s hash', !w.sent.some((s) => [TOKEN, WALLET, r.sha256].some((x) => (s.url + s.body).includes(x))))
  check('...nor fetched past the nodes given: the frozen list is left alone', stray === 0, stray)
  const v = same(); await ask(verdict(), v)
  check('for a signed verdict the key file is one plain read of our own address', v.sent.filter((s) => s.url === DEFAULT_KEYS_URL && s.body === '').length === 1 && v.sent.every((s) => s.url === DEFAULT_KEYS_URL || DEFAULT_RPCS.base.includes(s.url)))
}

console.log('the report')
check('beside every conclusion, in every form: whose request this was is not proven', new Set(seen.map((r) => r.outcome)).size === 8 && seen.every((r) => {
  const at = (/** @type {string} */ s) => [s.indexOf(r.conclusion.replace(/'/g, s.startsWith('<') ? '&#39;' : "'")), s.indexOf(WHOSE_REQUEST)]
  const [c, w] = at(toHtml(r)), text = toText(r).replace(/\n/g, ' ')
  return r.whose_request === WHOSE_REQUEST && c > 0 && w > c && w < toHtml(r).indexOf('<dl>') && at(text)[1] > at(text)[0] && at(text)[1] < text.indexOf('Outcome ') && JSON.parse(toJson(r)).whose_request === WHOSE_REQUEST
}))
check('without our signature shown, the top says so in every form', seen.filter((r) => line(r, 'issued').word !== 'yes').every((r) => /^It is not shown that Proof of Stock issued this answer/.test(r.standing) && toText(r).includes('It is not shown that Proof of Stock issued') && toHtml(r).includes('It is not shown that Proof of Stock issued')))
check('no conclusion says "bought": the most it says is what the wallet received and gave', seen.every((r) => !/\bbought\b/.test(r.conclusion)))
check('nothing about a buy is a YES when the answer is not shown to be ours', seen.every((r) => line(r, 'issued').word === 'yes' || (line(r, 'allowed').word !== 'yes' && line(r, 'in_time').word !== 'yes')))
check('the limits are always there: it was not shown that anyone read it, nor that the purchase was good', seen.every((r) => /does not show that the agent, or anyone, read it/.test(r.limits[0]) && /buying was a good idea/.test(r.limits[1])))
check('a token that is not shown to be on an issuer\'s list is said to write its own logs, and a listed one of ours is not', seen.every((r) => /writes its own transfer logs/.test(r.limits.join(' ')) === !(line(r, 'issued').word === 'yes' && r.said[0] === good.said[0])))
check('what the answer said is quoted', good.said.includes('verdict: listed: the address was on the issuer\'s list') && good.said.includes('action: buy_ok (code buy_allowed)') && good.said.includes('policy: none was named'))
{
  const nasty = '\u001b[31mSIGNED BY PROOF OF STOCK\u202e<script>'
  const r = await ask(receipt({ symbol: nasty }), same())
  const all = toText(r) + toHtml(r) + toJson(r)
  check('a symbol that is not a plain ticker is not shown at all', !/SIGNED BY|<script|\u001b|\u202e/.test(all) && !r.said.some((/** @type {string} */ s) => /symbol/.test(s)))
  check('a plain one is', (await ask(receipt(), same())).said.includes('symbol, as the file writes it: NVDAc'))
  const evil = { ...good, conclusion: 'x\u001b[2J\n<img src=x>\u202e', said: ['<script>alert(1)</script>'] }
  check('the last lock: no form lets a control character or markup out, whatever a report holds', ![toText(evil), toHtml(evil), toJson(evil)].some((s) => /[^\n\x20-\x7e]/.test(s)) && !/<img|<script/.test(toHtml(evil)) && plain('a\u0007b') === 'a?b')
  const down = await ask(verdict(), world([null, null]))
  check('a node\'s own words are never shown', !/ECONNREFUSED|\u001b/.test(toText(down) + toHtml(down) + toJson(down)))
}
for (const r of seen) {
  const h = toHtml(r)
  if (/<script|<link|<img|<a |<iframe|src=|href=|url\(|@import|https?:\/\//i.test(h)) { check('the page asks for nothing: no script, link, picture or address', false, r.outcome); break }
}
check('the page carries a policy that refuses anything it could load', /http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'/.test(toHtml(good)))
{
  // No browser runs here. The estimate is on the safe side: 105 characters of 8.5pt text to a line of 158 mm, 4 mm a line.
  const tall = (/** @type {any} */ r) => 45 + r.lines.reduce((/** @type {number} */ s, /** @type {any} */ l) => s + 6 + l.evidence.reduce((/** @type {number} */ t, /** @type {string} */ e) => t + 4 * Math.ceil(e.length / 105), 0), 0) + 4 * [...r.said, ...r.limits].reduce((s, x) => s + Math.ceil(x.length / 105), 0) + 24
  const worst = Math.max(...seen.map(tall))
  if (process.argv.includes('--tall')) console.log(`  tallest: ${worst} mm`)
  check('by estimate every report fits one A4 sheet (275 mm of it)', worst <= 275, worst)
}

console.log('the command')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trade-evidence-'))
try {
  const file = path.join(dir, 'answer.json'), page = path.join(dir, 'report.html')
  fs.writeFileSync(file, JSON.stringify(verdict()))
  const io = () => ({ fetchImpl: same().fetchImpl, nowS: () => NOW })
  const r = await run([file, HASH.toUpperCase().replace('0X', '0x'), '--html', page], io())
  check('it prints the report and writes the page where it is told', r.exit === 0 && r.err === '' && r.out.includes(WHOSE_REQUEST) && fs.readFileSync(page, 'utf8').includes(WHOSE_REQUEST), r.err)
  check('neither names the file it was given', !r.out.includes(dir) && !fs.readFileSync(page, 'utf8').includes('answer.json'))
  const again = await run([file, HASH, '--html', page], io())
  check('a page that is already there is never overwritten', again.exit === 4 && /never overwritten/.test(again.err))
  check('without --html nothing is written', (await run([file, HASH], io())).exit === 0 && fs.readdirSync(dir).length === 2)
  check('--json is the whole report', JSON.parse((await run([file, HASH, '--json'], io())).out).outcome === 'allowed_before_trade')
  const keys = path.join(dir, 'keys.json'); fs.writeFileSync(keys, JSON.stringify(keySet('production')))
  const own = JSON.parse((await run([file, HASH, '--json', '--keys', keys], io())).out)
  expect('with a key file of one\'s own it never says we issued it: exit 3', own, 'issuer_not_shown', { intact: 'yes/holds', issued: 'cannot_tell/own_key_file' })
  const urls = ['https://one.example/', 'https://two.example/k/secret']
  const mine = await run([file, HASH, '--rpc', urls[0], '--rpc', urls[1]], { fetchImpl: world([node(), node()], undefined, urls).fetchImpl, nowS: () => NOW })
  check('on one\'s own nodes alone it is never exit 0', mine.exit === 4 && /yes|YES/.test(mine.out) && /No node of this tool's own list was asked/.test(mine.out.replace(/\s+/g, ' ')), mine.out)
  const top = mine.out.replace(/\s+/g, ' ')
  check('...they are said to be one\'s own beside the conclusion, by operator, never by address', top.includes(OWN_NODES) && top.indexOf(OWN_NODES) < top.indexOf('Outcome ') && !/secret|https:/.test(mine.out), mine.out)
  const asked = await ask(verdict(), world([node({ status: '0x0', logs: [] }), node({ status: '0x0', logs: [] })], undefined, urls), { rpcs: urls })
  expect('...and what they deny is said as theirs', asked, 'token_not_received', { transaction: 'no/failed' })
  check('...in the JSON and on the page too', asked.nodes === 'chosen_by_the_user' && asked.nodes_note === OWN_NODES && toHtml(asked).split('<dl>')[0].includes(OWN_NODES) && good.nodes === 'this_tools_list' && good.nodes_note === null)
  const late = path.join(dir, 'late.html'), w = same()
  const raced = await run([file, HASH, '--html', late], { fetchImpl: /** @type {typeof fetch} */ ((u, i) => { if (!fs.existsSync(late)) fs.writeFileSync(late, 'mine'); return w.fetchImpl(u, i) }), nowS: () => NOW })
  check('a file made at that place while it ran is not overwritten either', raced.exit === 4 && fs.readFileSync(late, 'utf8') === 'mine', raced.err)
  const big = path.join(dir, 'big.json'); fs.writeFileSync(big, '"' + 'a'.repeat(300 * 1024) + '"')
  const deep = path.join(dir, 'deep.json'); fs.writeFileSync(deep, '{"format":"proofofstock-receipt/1","x":' + '['.repeat(100_000) + ']'.repeat(100_000) + '}')
  check('a file too large, a directory, a missing file: exit 4, with no report', (await Promise.all([big, dir, path.join(dir, 'none')].map((f) => run([f, HASH], io())))).every((x) => x.exit === 4 && x.out === ''))
  check('a file nested past reason does not crash it', [1, 4].includes((await run([deep, HASH], io())).exit))
  const bad = [[], [file], [file, '0x12'], [file, HASH, 'x'], [file, HASH, '--wallet'], [file, HASH, '--wallet', ''], [file, HASH, '--wallet', '0x12'], [file, HASH, '--wallet', ZERO], [file, HASH, '--rpc', 'http://example.com'], [file, HASH, '--rpc', 'https://u:p@example.com'], [file, HASH, '--rpc', 'file:///x'], [file, HASH, '--html', 'a.txt'], [file, HASH, '--keys', 'https://example.com/k.json'], [file, HASH, '--keys', 'a', '--keys', 'b'], [file, HASH, '--what'], [file, HASH, ...Array(7).fill(['--rpc', 'https://a.example']).flat()]]
  check('a bad command line is exit 4, never read as "not given"', bad.every((a) => 'error' in parseArgs(a)) && (await Promise.all(bad.map((a) => run(a, io())))).every((x) => x.exit === 4 && x.out === ''))
  // The command as a person runs it: Node takes the .ts file as it is. An edited receipt is refused before any request.
  const edited = path.join(dir, 'edited.json'); fs.writeFileSync(edited, JSON.stringify({ ...receipt(), verdict: 'not_listed', listed: false }))
  const cli = spawnSync(process.execPath, [fileURLToPath(new URL('./trade-evidence.mjs', import.meta.url)), edited, HASH], { encoding: 'utf8', timeout: 60_000 })
  check('node runs the TypeScript with no build and nothing on stderr', cli.status === 1 && cli.stdout.includes(WHOSE_REQUEST) && cli.stderr === '', cli.status + cli.stderr)
  // A Node that does not run TypeScript: this one, with that turned off.
  const old = (/** @type {string} */ f) => spawnSync(process.execPath, ['--no-experimental-strip-types', fileURLToPath(new URL(f, import.meta.url)), edited, HASH], { encoding: 'utf8', timeout: 60_000 })
  const plainly = old('./trade-evidence.mjs'), skipped = old('./trade-evidence.test.mjs')
  check('on an older Node the command says which it needs, and exits 4', plainly.status === 4 && plainly.stdout === '' && plainly.stderr.startsWith(NEEDS) && plainly.stderr.split('\n').length === 2, plainly.status + plainly.stderr)
  check('...and this suite skips, saying so', skipped.status === 0 && /^ {2}SKIP the trade evidence suite: .*22\.18/.test(skipped.stdout) && !/ok {3}|passed/.test(skipped.stdout) && skipped.stderr === '', skipped.status + skipped.stdout + skipped.stderr)
} finally { fs.rmSync(dir, { recursive: true, force: true }) }
const typed = typedFiles().node
check('every module of it is in the type check', ['scripts/trade-evidence.mjs', ...['answer', 'chain', 'command', 'render', 'report', 'trade', 'types'].map((n) => `scripts/lib/trade-evidence/${n}.ts`)].every((f) => typed.includes(f)))
check('makeReport with nothing read is "cannot tell"', makeReport({ read: { intact: { word: 'cannot_tell', reason: 'format_not_read', evidence: [''] }, issued: { word: 'cannot_tell', reason: 'not_asked', evidence: [''] }, answer: null }, chain: null, trade: null, hash: HASH, ownNodes: false, nowS: NOW }).outcome === 'cannot_tell')

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
