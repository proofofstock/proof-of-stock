// scripts/ops/eas-register-schema.mjs: register the receipt attestation schema in EAS's SchemaRegistry, once per network.
//
//   node scripts/ops/eas-register-schema.mjs                          dry run: the schema, its UID, the calldata, and
//                                                                     whether the network already has it; sends nothing
//   node scripts/ops/eas-register-schema.mjs --send --ephemeral       make a throwaway gas key IN MEMORY, print only its
//                                                                     address, wait (30 min, or --wait-min=N up to two
//                                                                     days) for testnet ETH to reach it, register, and
//                                                                     forget the key
//
// For a person funding it by hand, run it as a transient unit so the key lives only in that process (never in a file):
//   systemd-run --unit=eas-register-schema -p User=pos /usr/bin/node /opt/stp/current/scripts/ops/eas-register-schema.mjs --send --ephemeral --wait-min=2880
//   journalctl -u eas-register-schema     # the address to fund, then the transaction
//
// Testnet only: the one network in evm/core/stocks/eas-attestation.mjs is Base Sepolia. The schema UID does not depend
// on who registers it (keccak of the schema, the resolver and the revocable flag), so the account that pays the gas
// is deliberately NOT the attester key: that key signs attestations and nothing else, and holds no funds. The gas key
// lives only in this process and is never printed or written; whatever dust is left on it is lost with it.
// Registering twice is refused by the registry itself, and this script checks first and sends nothing then.
import crypto from 'node:crypto'
import { SCHEMA, SCHEMA_RESOLVER, SCHEMA_REVOCABLE, SCHEMA_UID, EAS_NETWORKS, schemaUid } from '../../evm/core/stocks/eas-attestation.mjs'
import { keccak256, signTransaction, addressOfKey, checksumAddress } from '../../evm/core/stocks/evm-tx.mjs'
import { isEntryPoint } from '../lib/invoked-directly.mjs'

export const NETWORK = 'base-sepolia'
export const RPC = 'https://sepolia.base.org'
// A ceiling on what one registration may cost: Base Sepolia gas is a fraction of a gwei, so this is never near.
export const MAX_FEE_PER_GAS = 5_000_000_000n

const word = (n) => BigInt(n).toString(16).padStart(64, '0')
const selector = (sig) => keccak256(Buffer.from(sig, 'utf8')).subarray(0, 4).toString('hex')

/** register(string schema, address resolver, bool revocable), ABI-encoded. */
export function registerCalldata (schema = SCHEMA, resolver = SCHEMA_RESOLVER, revocable = SCHEMA_REVOCABLE) {
  const bytes = Buffer.from(schema, 'utf8')
  const padded = Buffer.concat([bytes, Buffer.alloc((32 - (bytes.length % 32)) % 32)])
  return '0x' + selector('register(string,address,bool)') + word(96) + resolver.slice(2).toLowerCase().padStart(64, '0') + word(revocable ? 1 : 0) + word(bytes.length) + padded.toString('hex')
}
/** getSchema(bytes32): the registry answers a record whose first word is the UID, zero when not registered. */
export const getSchemaCalldata = (uid) => '0x' + selector('getSchema(bytes32)') + uid.slice(2)

async function rpc (method, params, fetchImpl = fetch) {
  const res = await fetchImpl(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(20_000) })
  const j = await res.json()
  if (j.error) throw new Error(`${method}: ${String(j.error.message).slice(0, 120)}`)
  return j.result
}

export async function isRegistered (uid = SCHEMA_UID, fetchImpl = fetch) {
  const net = EAS_NETWORKS[NETWORK]
  const out = await rpc('eth_call', [{ to: net.schemaRegistry, data: getSchemaCalldata(uid) }, 'latest'], fetchImpl)
  // The tuple is returned behind one offset word; its first field is the UID.
  return typeof out === 'string' && out.length >= 130 && '0x' + out.slice(66, 130) === uid
}

// After the gas account is funded, a node error must not end the run: the key exists only in this process, so exiting
// would strand whatever reached it. Every step from there on is retried, a fixed number of times a fixed time apart
// (about ten minutes in all), and the one signed transaction is re-sent as it is, which a node takes as the same one.
export const AFTER_FUNDING_TRIES = 40
export const AFTER_FUNDING_WAIT_MS = 15_000

/** fn(), again on any error, up to `tries` times `waitMs` apart; the last error if every try failed. */
export async function withRetries (fn, { tries = AFTER_FUNDING_TRIES, waitMs = AFTER_FUNDING_WAIT_MS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onError = () => {} } = {}) {
  let last
  for (let i = 0; i < tries; i++) {
    try { return await fn() } catch (e) { last = e; onError(e, i + 1); if (i + 1 < tries) await sleep(waitMs) }
  }
  throw last
}

/** A node's answer to a re-send of a transaction it already has: the send went through. Whole words only, so a
 * rejection such as "unknown transaction" is never read as "known transaction". */
export const alreadySent = (e) => /\b(already known|nonce too low|known transaction|already imported)\b/i.test(String(e && e.message)) && !/\bunknown transaction\b/i.test(String(e && e.message))

/** What the transaction can cost at most on Base Sepolia's own chain (L2 execution). */
export const txCost = (tx) => tx.gasLimit * tx.maxFeePerGas
// Base also charges an L1 data fee for posting the transaction to Ethereum, which eth_estimateGas leaves out. It is
// asked of the chain's GasPriceOracle (getL1Fee over the signed bytes) and, if that cannot be read, a fixed allowance
// stands in for it, ten times more than such a transaction has cost on the testnet.
export const GAS_PRICE_ORACLE = '0x420000000000000000000000000000000000000F'
export const L1_FEE_ALLOWANCE = 10_000_000_000_000n // 0.00001 ETH
/** The balance to wait for: twice the L2 cost, plus twice the L1 fee read (never less than the fixed allowance). */
export const requiredBalance = (tx, l1Fee = null) => {
  const l1 = typeof l1Fee === 'bigint' && l1Fee * 2n > L1_FEE_ALLOWANCE ? l1Fee * 2n : L1_FEE_ALLOWANCE
  return 2n * txCost(tx) + l1
}
export const coversCost = (balance, tx, l1Fee = null) => typeof balance === 'bigint' && balance >= requiredBalance(tx, l1Fee)
/** getL1Fee(bytes) calldata. */
export function l1FeeCalldata (raw) {
  const bytes = Buffer.from(String(raw).replace(/^0x/, ''), 'hex')
  const padded = Buffer.concat([bytes, Buffer.alloc((32 - (bytes.length % 32)) % 32)])
  return '0x' + selector('getL1Fee(bytes)') + word(32) + word(bytes.length) + padded.toString('hex')
}

async function main () {
  const net = EAS_NETWORKS[NETWORK]
  if (schemaUid() !== SCHEMA_UID) throw new Error('the schema UID does not match the schema')
  console.log(`network   ${NETWORK} (chain ${net.chainId}), SchemaRegistry ${net.schemaRegistry}`)
  console.log(`schema    ${SCHEMA}`)
  console.log(`uid       ${SCHEMA_UID}`)
  const already = await isRegistered()
  console.log(`state     ${already ? 'already registered' : 'not registered yet'}`)
  console.log(`easscan   ${net.easscan}/schema/view/${SCHEMA_UID}`)
  if (already || !process.argv.includes('--send')) { if (!already) console.log('\ndry run: nothing sent (add --send --ephemeral to register)'); return }
  if (!process.argv.includes('--ephemeral')) throw new Error('--send needs --ephemeral: the gas key is made in memory, never read from a file')
  let key
  for (;;) { key = crypto.randomBytes(32); const n = BigInt('0x' + key.toString('hex')); if (n > 0n && n < 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n) break }
  const from = checksumAddress(addressOfKey(key))
  console.log(`\nthrowaway gas address (send it a little Base Sepolia ETH): ${from}`)
  const data = registerCalldata()
  const waitArg = process.argv.find((a) => a.startsWith('--wait-min='))
  const waitMin = waitArg ? Number(waitArg.slice('--wait-min='.length)) : 30
  if (!Number.isSafeInteger(waitMin) || waitMin < 1 || waitMin > 2880) { key.fill(0); throw new Error('--wait-min is 1 to 2880') }
  const deadline = Date.now() + waitMin * 60_000
  // Gas, fee and nonce, together; throws when the node does not answer or the fee is out of line.
  const quote = async () => {
    const gas = BigInt(await rpc('eth_estimateGas', [{ from, to: net.schemaRegistry, data }]))
    const block = await rpc('eth_getBlockByNumber', ['latest', false])
    const priority = 1_000_000n
    const maxFee = BigInt(block.baseFeePerGas) * 2n + priority
    if (maxFee > MAX_FEE_PER_GAS) throw new Error('gas price out of line')
    const nonce = BigInt(await rpc('eth_getTransactionCount', [from, 'pending']))
    return { chainId: net.chainId, nonce, maxPriorityFeePerGas: priority, maxFeePerGas: maxFee, gasLimit: gas + gas / 5n, to: net.schemaRegistry, value: 0, data }
  }
  // Wait until the balance covers what the transaction can cost, not just until something arrives: a send that cannot
  // pay would fail after the key is gone. A node error while waiting is retried, never fatal.
  let tx = null
  for (;;) {
    let bal = 0n
    try { bal = BigInt(await rpc('eth_getBalance', [from, 'latest'])) } catch (_) {}
    if (bal > 0n) {
      try { tx = await quote() } catch (_) { tx = null }
      // The L1 fee is asked over the bytes this very transaction would be (signed here, sent nowhere).
      let l1 = null
      if (tx) { try { l1 = BigInt(await rpc('eth_call', [{ to: GAS_PRICE_ORACLE, data: l1FeeCalldata(signTransaction(tx, key).raw) }, 'latest'])) } catch (_) { l1 = null } }
      if (tx && coversCost(bal, tx, l1)) { console.log(`funded: ${bal} wei, enough for the ${requiredBalance(tx, l1)} wei asked (twice the L2 cost ${txCost(tx)}, plus the L1 data fee ${l1 === null ? 'allowance' : l1 + ' x 2'})`); break }
      if (tx) console.log(`balance ${bal} wei is below the ${requiredBalance(tx, l1)} wei needed (twice the L2 cost ${txCost(tx)} wei, plus the L1 data fee ${l1 === null ? 'allowance ' + L1_FEE_ALLOWANCE : l1 + ' x 2'} wei); waiting for more`)
    }
    if (Date.now() > deadline) { key.fill(0); throw new Error(`not funded enough within ${waitMin} minutes; nothing sent`) }
    await new Promise((r) => setTimeout(r, 30_000))
  }
  const say = (e, n) => console.log(`node error (try ${n} of ${AFTER_FUNDING_TRIES}), retrying: ${String(e && e.message).slice(0, 120)}`)
  // Signed once; from here the signed bytes are all that is needed, so the key goes.
  const signed = signTransaction(tx, key)
  key.fill(0)
  const hash = await withRetries(async () => {
    try { return await rpc('eth_sendRawTransaction', [signed.raw]) } catch (e) { if (alreadySent(e)) return signed.hash; throw e }
  }, { onError: say })
  console.log(`sent      ${hash}`)
  for (let i = 0; i < 100; i++) {
    let rcpt = null
    try { rcpt = await rpc('eth_getTransactionReceipt', [hash]) } catch (_) {}
    if (rcpt) { console.log(`status    ${rcpt.status === '0x1' ? 'ok' : 'reverted'} in block ${BigInt(rcpt.blockNumber)}`); break }
    await new Promise((r) => setTimeout(r, 3000))
  }
  // The registry itself decides: anything but registered is a failure, so automation never proceeds without the schema.
  let registered = false
  try { registered = await withRetries(() => isRegistered(), { tries: 5 }) } catch (_) {}
  console.log(`state     ${registered ? 'registered' : 'NOT registered'}`)
  if (!registered) throw new Error('the schema is not registered after the send')
}

if (isEntryPoint(import.meta.url)) main().catch((e) => { console.error('error: ' + String(e && e.message || e).slice(0, 200)); process.exitCode = 1 })
