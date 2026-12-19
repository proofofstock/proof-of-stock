// evm/guard/ops/beat.mjs: the PosGuard heartbeat, TESTNET (Base Sepolia). One run = one beat, or none.
//
// A beat says "the recorder is alive and every halt it intends is on chain" (Spec A §5). So before it beats, this run
// reconciles: it reads every intended halt's lease at the SAFE head, on at least two public nodes of two operators,
// and beats only if every answering node shows each one in force with at least the intended end. Anything else is no
// beat: a node that disagrees, too few nodes answering, an intended halt missing (the halters must send it first; this
// key cannot halt), the beater's role not granted, an intended-halts file that cannot be read, gas over the cap, a
// balance too small, a transaction that does not land. Without beats every token reads STALE within MAX_STALENESS
// (30 min) and acquiring stops while exits stay open, so a missed beat fails closed. Each refusal exits non-zero,
// which is an alert (OnFailure=stp-alert@).
//
// KEY. Each beater key is a file of 32 bytes of hex the owner made on this host (scripts/ops/anchor-keygen.mjs
// --file=/etc/pos/posguard-beater-1.key, and -2: two beaters from launch, each its own unit instance
// pos-guard-beat@1 and @2). The unit hands it over by LoadCredential as `posguard-beater`; it is read from
// $CREDENTIALS_DIRECTORY only, never from the environment, a command line or a file path of ours, and never printed.
// The key holds BEATER only: it cannot halt, lift a halt, grant a role or touch identity.
//
// Run (on the host, by the unit): node evm/guard/ops/beat.mjs        --dry-run: everything but the send
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { signTransaction, addressOfKey, checksumAddress } from '../../core/stocks/evm-tx.mjs'
import { BASE_SEPOLIA, PUBLIC_RPCS, BEATER, calldata, decodeLease, decodeGlobal, decodeBool, rpc, ethCall, hostOf, readRecord, refuseOldGuard } from './guard-chain.mjs'

export const KEY_CREDENTIAL = 'posguard-beater'
export const INTENDED_FILE = '/var/lib/posguard/intended-halts.json'
export const STATUS_FILE = '/var/lib/posguard/beat-status.json'
/** A third public node, asked only when one of the two does not answer: two must answer, and every answer must agree. */
export const SPARE_RPC = 'https://base-sepolia.drpc.org'
export const MIN_NODES = 2
/** No testnet beat is worth more than this per gas (1 gwei, about 150x the price seen at launch). */
export const MAX_FEE_PER_GAS = 1_000_000_000n
export const RECEIPT_WAIT_MS = 90_000

/**
 * The intended halts, from the file the recorder (or the operator) writes. Absent: none intended. Present but not
 * this shape: an error, and no beat. Halts whose end has passed are dropped: nothing is owed for them.
 *   { "v": 1, "halts": [ { "scope": "token", "token": "0x…", "reason": 5, "until": 1797600000 },
 *                        { "scope": "issuer", "issuer": 2, "reason": 3, "until": … }, { "scope": "all", "reason": 5, "until": … } ] }
 */
export function parseIntended (text, nowS) {
  if (text == null) return []
  const j = JSON.parse(text)
  if (!j || j.v !== 1 || !Array.isArray(j.halts)) throw new Error('intended halts: not { v: 1, halts: [...] }')
  return j.halts.map((h, i) => {
    const bad = (why) => { throw new Error(`intended halts[${i}]: ${why}`) }
    if (!Number.isInteger(h.until) || h.until <= 0) bad('until is not a unix time in seconds')
    if (!Number.isInteger(h.reason) || h.reason < 1 || h.reason > 65535) bad('reason is not 1..65535')
    if (h.scope === 'token') { if (!/^0x[0-9a-fA-F]{40}$/.test(String(h.token))) bad('token is not an address'); return { scope: 'token', token: h.token.toLowerCase(), reason: h.reason, until: h.until } }
    if (h.scope === 'issuer') { if (![1, 2, 3].includes(h.issuer)) bad('issuer is not 1, 2 or 3'); return { scope: 'issuer', issuer: h.issuer, reason: h.reason, until: h.until } }
    if (h.scope === 'all') return { scope: 'all', reason: h.reason, until: h.until }
    return bad('scope is not token, issuer or all')
  }).filter((h) => h.until > nowS)
}

/** The halts a node's leases do not cover: a lease counts when it ends no earlier than intended (leases only extend). */
export function missingHalts (intended, leaseOf) {
  return intended.filter((h) => { const l = leaseOf(h); return !l || l.until < h.until })
}

/**
 * Whether to beat, from what each node said. `nodes`: [{ host, ok, chainId, code, role, missing, error }].
 * Returns { beat: true } or { beat: false, reason, detail }.
 */
export function beatDecision ({ nodes, minNodes = MIN_NODES }) {
  const answered = nodes.filter((n) => n.ok)
  if (answered.length < minNodes) return { beat: false, reason: 'too_few_nodes', detail: `${answered.length} of ${nodes.length} nodes answered (${nodes.filter((n) => !n.ok).map((n) => n.host + ': ' + n.error).join('; ')})` }
  if (answered.some((n) => n.chainId !== BASE_SEPOLIA)) return { beat: false, reason: 'wrong_chain', detail: answered.map((n) => `${n.host} ${n.chainId}`).join(', ') }
  if (answered.some((n) => !n.code)) return { beat: false, reason: 'no_contract', detail: answered.filter((n) => !n.code).map((n) => n.host).join(', ') }
  if (answered.some((n) => n.role !== true)) return { beat: false, reason: 'no_role', detail: 'the beater key does not hold BEATER on ' + answered.filter((n) => n.role !== true).map((n) => n.host).join(', ') }
  const missing = answered.filter((n) => n.missing.length)
  if (missing.length) return { beat: false, reason: 'halt_missing', detail: missing.map((n) => `${n.host}: ${n.missing.map(describeHalt).join(', ')}`).join('; ') }
  return { beat: true }
}
export const describeHalt = (h) => (h.scope === 'token' ? `token ${h.token}` : h.scope === 'issuer' ? `issuer ${h.issuer}` : 'all') + ` reason ${h.reason} until ${h.until}`

/** Fees for one beat: maxFee covers a base fee that doubles; refused above the cap or past the balance. */
export function feesFor ({ baseFeePerGas, priorityFeePerGas, gas, balance, cap = MAX_FEE_PER_GAS }) {
  const base = BigInt(baseFeePerGas), priority = BigInt(priorityFeePerGas)
  const maxFeePerGas = base * 2n + priority
  const gasLimit = (BigInt(gas) * 5n) / 4n
  if (maxFeePerGas > cap) return { send: false, reason: 'gas_over_cap', detail: `max fee ${maxFeePerGas} wei per gas, cap ${cap}` }
  const worst = maxFeePerGas * gasLimit
  if (BigInt(balance) < worst) return { send: false, reason: 'balance_low', detail: `balance ${balance} wei, one beat may cost ${worst}` }
  return { send: true, maxFeePerGas, maxPriorityFeePerGas: priority, gasLimit }
}

/** One node's answers at the safe head. Never throws: a failure is { ok: false, error }. */
export async function readNode ({ url, guard, beater, intended, fetchImpl = fetch }) {
  const host = hostOf(url)
  try {
    const o = { fetchImpl }
    const chainId = Number(await rpc(url, 'eth_chainId', [], o))
    const code = await rpc(url, 'eth_getCode', [guard, 'safe'], o)
    const role = decodeBool(await ethCall(url, guard, calldata.hasRole(BEATER, beater), 'safe', o))
    const g = decodeGlobal(await ethCall(url, guard, calldata.global(), 'safe', o))
    const leases = new Map()
    for (const h of intended) {
      const k = h.scope === 'token' ? 't:' + h.token : h.scope === 'issuer' ? 'i:' + h.issuer : 'all'
      if (leases.has(k)) continue
      if (h.scope === 'all') leases.set(k, { until: g.allUntil, reason: g.allReason })
      else leases.set(k, decodeLease(await ethCall(url, guard, h.scope === 'token' ? calldata.tokenLease(h.token) : calldata.issuerLease(h.issuer), 'safe', o)))
    }
    const missing = missingHalts(intended, (h) => leases.get(h.scope === 'token' ? 't:' + h.token : h.scope === 'issuer' ? 'i:' + h.issuer : 'all'))
    return { host, ok: true, chainId, code: typeof code === 'string' && code.length > 2, role, missing, lastBeat: g.lastBeat }
  } catch (e) {
    return { host, ok: false, error: String(e && e.message || e).slice(0, 160) }
  }
}

function readKey (env) {
  const dir = env.CREDENTIALS_DIRECTORY
  if (!dir) throw new Error(`no $CREDENTIALS_DIRECTORY: the key reaches this job only as the credential ${KEY_CREDENTIAL}`)
  const text = fs.readFileSync(path.join(dir, KEY_CREDENTIAL), 'utf8').trim().replace(/^0x/i, '')
  if (!/^[0-9a-f]{64}$/i.test(text)) throw new Error('the credential does not hold 32 bytes of hex')
  return Buffer.from(text, 'hex')
}

function writeStatus (file, status) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file + '.tmp', JSON.stringify(status, null, 2) + '\n', { mode: 0o600 })
    fs.renameSync(file + '.tmp', file)
  } catch (e) { console.log(`[beat] status not written: ${e && e.code || e}`) }
}

export async function runBeat ({ env = process.env, fetchImpl = fetch, dryRun = false, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const statusFile = env.POSGUARD_STATUS || STATUS_FILE
  const at = new Date(now()).toISOString()
  const fail = (reason, detail) => { writeStatus(statusFile, { at, ok: false, reason, detail }); const e = new Error(`${reason}: ${detail}`); e.reason = reason; throw e }

  const rec = readRecord(env.POSGUARD_RECORD || undefined)
  if (!rec || rec.testnet !== true || rec.chain_id !== BASE_SEPOLIA) fail('no_record', 'no Base Sepolia testnet deployment record')
  try { refuseOldGuard(rec) } catch (e) { fail('old_guard', e.message) }
  const guard = rec.contracts.PosGuard.address
  const key = readKey(env)
  const beater = checksumAddress(addressOfKey(key))

  let intended
  try {
    const file = env.POSGUARD_INTENDED || INTENDED_FILE
    let text = null
    try { text = fs.readFileSync(file, 'utf8') } catch (e) { if (e.code !== 'ENOENT') throw e }
    intended = parseIntended(text, Math.floor(now() / 1000))
  } catch (e) { fail('intended_unreadable', String(e && e.message || e).slice(0, 160)) }

  const urls = [...PUBLIC_RPCS]
  const nodes = []
  for (const url of urls) nodes.push(await readNode({ url, guard, beater, intended, fetchImpl }))
  if (nodes.filter((n) => n.ok).length < MIN_NODES) nodes.push(await readNode({ url: SPARE_RPC, guard, beater, intended, fetchImpl }))
  const d = beatDecision({ nodes })
  if (!d.beat) fail(d.reason, d.detail)

  // The send goes to Base's own endpoint, which hands it to the sequencer: there is no public mempool on Base.
  const url = PUBLIC_RPCS[0]
  const o = { fetchImpl }
  const [nonce, block, priority, balance, gas] = await Promise.all([
    rpc(url, 'eth_getTransactionCount', [beater, 'pending'], o),
    rpc(url, 'eth_getBlockByNumber', ['latest', false], o),
    rpc(url, 'eth_maxPriorityFeePerGas', [], o),
    rpc(url, 'eth_getBalance', [beater, 'latest'], o),
    rpc(url, 'eth_estimateGas', [{ from: beater, to: guard, data: calldata.beat() }], o),
  ]).catch((e) => fail('rpc', String(e && e.message || e)))
  if (!block || block.baseFeePerGas == null) fail('rpc', 'the latest block has no base fee')
  const fees = feesFor({ baseFeePerGas: block.baseFeePerGas, priorityFeePerGas: priority, gas, balance })
  if (!fees.send) fail(fees.reason, fees.detail)
  const tx = { chainId: BASE_SEPOLIA, nonce: BigInt(nonce), maxPriorityFeePerGas: fees.maxPriorityFeePerGas, maxFeePerGas: fees.maxFeePerGas, gasLimit: fees.gasLimit, to: guard, value: 0n, data: calldata.beat() }
  const signed = signTransaction(tx, key)
  if (signed.from.toLowerCase() !== beater.toLowerCase()) fail('signer', 'signed as another account')
  if (dryRun) { const s = { at, ok: true, dry_run: true, beater, intended: intended.length, nodes: nodes.map((n) => n.host) }; console.log('[beat] dry run: ' + JSON.stringify(s)); return s }

  const hash = await rpc(url, 'eth_sendRawTransaction', [signed.raw], o).catch((e) => fail('send', String(e && e.message || e)))
  if (String(hash).toLowerCase() !== signed.hash) fail('send', 'the node returned another hash')
  let receipt = null
  for (let waited = 0; waited <= RECEIPT_WAIT_MS; waited += 2000) {
    receipt = await rpc(url, 'eth_getTransactionReceipt', [signed.hash], o).catch(() => null)
    if (receipt) break
    await sleep(2000)
  }
  if (!receipt) fail('not_mined', `${signed.hash} not in a block after ${RECEIPT_WAIT_MS / 1000} s`)
  if (Number(receipt.status) !== 1) fail('reverted', signed.hash)
  const status = { at, ok: true, tx: signed.hash, block: Number(receipt.blockNumber), beater, intended: intended.length, nodes: nodes.filter((n) => n.ok).map((n) => n.host), balance_wei: String(balance) }
  writeStatus(statusFile, status)
  console.log(`[beat] ok ${signed.hash} block ${status.block}, ${intended.length} intended halt(s) on chain`)
  return status
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  runBeat({ dryRun: process.argv.includes('--dry-run') }).catch((e) => { console.error('[beat] no beat: ' + (e && e.message || e)); process.exit(1) })
}
