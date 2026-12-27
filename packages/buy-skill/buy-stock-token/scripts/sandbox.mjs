// packages/buy-skill/buy-stock-token/scripts/sandbox.mjs: try the limit mode with no money, on a local fork of Base.
//
//   anvil --fork-url https://mainnet.base.org                     (Foundry; or `npx hardhat node --fork ...`)
//   node sandbox.mjs setup [--rpc http://127.0.0.1:8545] [--dir ~/.pos-sandbox] [--usd 100] [--limit 50]
//   node spend.mjs 'buy $5 of NVDA on Base' --sandbox --rpc http://127.0.0.1:8545 --grant ~/.pos-sandbox/grant.json --key-file ~/.pos-sandbox/agent.key
//   node sandbox.mjs approve <id> [--dir ~/.pos-sandbox]          approve a buy above the policy's threshold, as the
//                                                                   sandbox's own "user" (no browser wallet needed)
//
// Why a fork and not a dry mode (owner, 08.12): Base Sepolia has no Coinbase stock tokens and KyberSwap does not route
// there, and a mode that stops before sending is what --check already is. On a fork every step of spend.mjs runs as it
// does for real: the same check against proofofstock.com (whose dry run is for the sandbox wallet on Base itself), the
// same route from KyberSwap, the same pull, exact approve and swap signed by the agent's key, the same receipts and the
// same balance read at the swap's block. Only the chain is the fork's: nothing is sent to Base.
//
// setup makes, in --dir, a fresh agent key, a fresh key for a made-up user wallet, and an allowance grant from that
// wallet to the agent; then, on the fork only, gives the agent ETH for gas, gives the wallet USDC, and sets the wallet's
// USDC allowance to the agent (the storage a real approve would write; the slots are pinned, as simulate_buy pins them,
// and read back). A policy.json can be put beside the grant to try the policy and the approval.
//
// ⚠ IT REFUSES ANYTHING BUT A LOCAL FORK OF BASE. The RPC must be http on 127.0.0.1 or localhost, name chain 8453, and
//   answer a development method (anvil_nodeInfo or hardhat_metadata) that no public Base node answers.
// ⚠ ITS KEYS ARE FOR THE SANDBOX ONLY. They are written in plain text, in --dir, and a `sandbox.json` marks the folder.
//   Never send them anything on Base, and never point the sandbox at a real agent's key: its transactions on the fork
//   are signed for chain 8453 too.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { keccak, fromHex, word, addressWord, rpcClient, ethCall, signerFromFile, BASE_CHAIN_ID } from './chain.mjs'
import { newAgentKey } from './agent-wallet.mjs'
import { USDC_BASE, balanceOfData, usdcAllowanceData, decodeUint } from './permission.mjs'
import { approvalStore, approvalText, personalHash } from './policy.mjs'
import { isLoopbackRpc, forkKind } from './fork.mjs'

export { isLoopbackRpc, forkKind }

export const DEFAULT_SANDBOX_DIR = path.join(os.homedir(), '.pos-sandbox')
export const DEFAULT_FORK_RPC = 'http://127.0.0.1:8545'
/** Base USDC (FiatToken v2.2): balances at slot 9 with the blocklist flag in the high bit, allowances at slot 10
 * (apps/simulate/sim-evm.mjs, found 25.11.2026). Read back after every write: a moved slot is an error, never a guess. */
export const USDC_BALANCE_SLOT = 9n
export const USDC_ALLOWANCE_SLOT = 10n
const HIGH_BIT = 1n << 255n
/** The storage key of mapping(address => uint) at `slot` for `addr`. */
export const mapKey = (addr, slot) => keccak('0x' + addressWord(addr) + word(slot))
/** The storage key of mapping(address => mapping(address => uint)) at `slot` for (owner, spender). */
export const allowanceKey = (owner, spender, slot) => keccak('0x' + addressWord(spender) + mapKey(owner, slot).slice(2))
const hex32 = (v) => '0x' + word(v)

/**
 * Make the sandbox in `dir` and fund it on the fork. Returns { agent, wallet, grantFile, usd, limit }.
 * Keys already in a sandbox folder (sandbox.json) are kept; a folder with a key and no marker is refused.
 */
export async function setupSandbox ({ call, dir = DEFAULT_SANDBOX_DIR, usd = 100, limit = 50, out = () => {} }) {
  if (!(Number.isFinite(usd) && usd > 0 && usd <= 1e6) || !(Number.isFinite(limit) && limit > 0 && limit <= usd)) throw new Error('bad_amount')
  const kind = await forkKind(call)
  fs.mkdirSync(dir, { recursive: true })
  const marker = path.join(dir, 'sandbox.json'), agentFile = path.join(dir, 'agent.key'), userFile = path.join(dir, 'user.key'), grantFile = path.join(dir, 'grant.json')
  if (!fs.existsSync(marker) && (fs.existsSync(agentFile) || fs.existsSync(userFile))) throw new Error('not_a_sandbox_folder')
  // A grant.json that is not a sandbox's (a real one, or one that cannot be read) is never written over, marker or not.
  if (fs.existsSync(grantFile)) {
    let old = null
    try { old = JSON.parse(fs.readFileSync(grantFile, 'utf8')) } catch (_) {}
    if (!old || old.sandbox !== true) throw new Error('not_a_sandbox_folder')
  }
  fs.writeFileSync(marker, JSON.stringify({ format: 'buy-stock-token-sandbox/1', note: 'Keys for a local fork only. Never send them anything on Base.' }, null, 1) + '\n')
  if (!fs.existsSync(agentFile)) newAgentKey(agentFile) // plain text: a sandbox key, made here, never sealed
  if (!fs.existsSync(userFile)) newAgentKey(userFile)
  const agent = signerFromFile(agentFile).address.toLowerCase()
  const wallet = signerFromFile(userFile).address.toLowerCase()
  const cap = BigInt(Math.round(limit * 1e6)), funds = BigInt(Math.round(usd * 1e6))
  const set = kind === 'anvil' ? { balance: 'anvil_setBalance', storage: 'anvil_setStorageAt' } : { balance: 'hardhat_setBalance', storage: 'hardhat_setStorageAt' }
  // ETH for gas, to both (the wallet needs none to be bought for, but a little lets a builder try a revoke by hand).
  await call(set.balance, [agent, '0x' + (10n ** 18n).toString(16)])
  await call(set.balance, [wallet, '0x' + (10n ** 17n).toString(16)])
  // The wallet's USDC, keeping the blocklist bit of its word as it is; then its allowance to the agent.
  const balKey = mapKey(wallet, USDC_BALANCE_SLOT)
  const was = BigInt(await call('eth_getStorageAt', [USDC_BASE, balKey, 'latest']) || '0x0')
  await call(set.storage, [USDC_BASE, balKey, hex32((was & HIGH_BIT) | funds)])
  await call(set.storage, [USDC_BASE, allowanceKey(wallet, agent, USDC_ALLOWANCE_SLOT), hex32(cap)])
  const bal = decodeUint(await ethCall(call, USDC_BASE, balanceOfData(wallet)))
  const allowed = decodeUint(await ethCall(call, USDC_BASE, usdcAllowanceData(wallet, agent)))
  if (bal !== funds || allowed !== cap) throw new Error('usdc_layout_changed')
  const grant = { kind: 'allowance', chain_id: BASE_CHAIN_ID, account: wallet, spender: agent, token: USDC_BASE, cap: String(cap), sandbox: true }
  fs.writeFileSync(grantFile, JSON.stringify(grant, null, 1) + '\n')
  out({ event: 'sandbox_ready', fork: kind, agent, wallet, usdc: usd, limit_usd: limit, grant: grantFile, key_file: agentFile })
  return { agent, wallet, grantFile, agentFile, usd, limit }
}

/**
 * Approve a waiting request as the sandbox's user: its key signs the request's text, as the dashboard's wallet would.
 * Only a request for the sandbox's own wallet: a real wallet's approval needs that wallet.
 */
export function approveInSandbox ({ dir = DEFAULT_SANDBOX_DIR, stateDir = path.join(dir, 'state'), id, now = Date.now }) {
  if (!fs.existsSync(path.join(dir, 'sandbox.json'))) throw new Error('not_a_sandbox_folder')
  const user = signerFromFile(path.join(dir, 'user.key')).address.toLowerCase()
  const agent = signerFromFile(path.join(dir, 'agent.key')).address.toLowerCase()
  const store = approvalStore(stateDir, agent, { now })
  const a = store.get(id)
  if (!a) throw new Error('no_approval')
  if (a.request.account !== user) throw new Error('not_the_sandbox_wallet')
  const key = fromHex(fs.readFileSync(path.join(dir, 'user.key'), 'utf8').trim())
  const s = secp256k1.Signature.fromBytes(secp256k1.sign(personalHash(approvalText(a.request)), key, { prehash: false, format: 'recovered' }), 'recovered')
  key.fill(0)
  const sig = '0x' + s.r.toString(16).padStart(64, '0') + s.s.toString(16).padStart(64, '0') + (27 + s.recovery).toString(16)
  if (!store.sign(id, sig)) throw new Error('signed_already')
  return { id, wallet: user }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
// Exit codes go out through process.exitCode, never process.exit(): on Windows process.exit() right after a fetch can
// crash Node with 0xC0000409 (see the command line of agent-wallet.mjs).
/** @param {string[]} args @returns {Promise<number>} the exit code */
async function cli (args) {
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] ?? '' : null }
  const rpc = opt('--rpc') || DEFAULT_FORK_RPC, dir = opt('--dir') || DEFAULT_SANDBOX_DIR, u = opt('--usd'), l = opt('--limit')
  const print = (e) => console.log(JSON.stringify(e))
  const [cmd, id] = args
  if (cmd === 'setup' && isLoopbackRpc(rpc)) {
    try {
      const s = await setupSandbox({ call: rpcClient(rpc), dir, usd: u == null ? 100 : Number(u), limit: l == null ? 50 : Number(l), out: print })
      console.error(`Ready. Try: node spend.mjs 'buy $5 of NVDA on Base' --sandbox --rpc ${rpc} --grant ${s.grantFile} --key-file ${s.agentFile}`)
    } catch (e) {
      const why = { not_a_fork: 'The RPC is not a local development fork (it answers neither anvil_nodeInfo nor hardhat_metadata). Start one: anvil --fork-url https://mainnet.base.org', not_base: 'The fork is not of Base (chain 8453).', rpc_unavailable: `Nothing answers at ${rpc}. Start the fork first: anvil --fork-url https://mainnet.base.org`, usdc_layout_changed: 'USDC on the fork does not keep its balances where the sandbox writes them. Nothing to try with.', not_a_sandbox_folder: `${dir} holds a key that the sandbox did not make. Pick another --dir.`, bad_amount: '--usd and --limit must be positive, the limit no more than the USDC.' }
      print({ event: 'stopped', outcome: e.message, why: why[e.message] || e.message })
      return e.message === 'rpc_unavailable' ? 3 : 2
    }
  } else if (cmd === 'approve' && /^[0-9a-f]{32}$/.test(String(id || ''))) {
    try { print({ event: 'approval_given', ...approveInSandbox({ dir, id }) }) } catch (e) { print({ event: 'stopped', outcome: e.message }); return 2 }
  } else {
    console.error('usage: node sandbox.mjs setup [--rpc http://127.0.0.1:8545] [--dir ~/.pos-sandbox] [--usd 100] [--limit 50]\n       node sandbox.mjs approve <id> [--dir ~/.pos-sandbox]')
    return 2
  }
  return 0
}
if (isMain) process.exitCode = await cli(process.argv.slice(2))
