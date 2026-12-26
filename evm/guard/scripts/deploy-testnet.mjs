// evm/guard/scripts/deploy-testnet.mjs: PosGuard on Base Sepolia, TESTNET ONLY. Dry run, deploy, the test B20 token,
// Sourcify verification and the deployment record, around script/DeployTestnet.s.sol.
//
// TWO STEPS (audit 18.12, items 1 and 9). PosGuard's constructor probes every pin, and two pins are node precompiles
// (B20 factory, policy registry) that forge's local simulation does not have. So forge sends only the stand-ins and the
// test dShare; PosGuard is sent with cast, after its creation was simulated by eth_call on the real node (the dry run
// simulates it too, with the stand-ins' code placed at the addresses they will get, the dShare beacon stand-in included:
// the factory stand-in creates it as its first contract). After the send every pin and owner is read back, the test
// dShare is anchored (its IDENTITY_COOLDOWN starts), and a B20 test token is created and anchored: the deploy fails
// unless the Coinbase path proves it. A token anchored here reads NEW_IDENTITY for a day; drills start after that.
//
// KEYS. This script never reads, prints or stores a key or a password. A sending step hands forge or cast the NAME of an
// encrypted keystore (--account) and forge or cast asks for its password on the terminal. On a host, a password file
// from systemd LoadCredential is passed by path (--password-file is set from $CREDENTIALS_DIRECTORY/<account> when that
// file exists); its content is never read here.
//
// Inputs: role addresses in the environment (examples and examples-dry-run take POS_DEPLOYER only: the guard and the
// test dShare come from the record): POS_DEPLOYER and POS_GUARDIAN required; POS_HALTER_1, POS_HALTER_2, POS_BEATER_1
// and POS_BEATER_2 optional (unset = chosen later; the guardian proposes them after the deploy either way). Two
// halters and two beaters from launch (audit 18.12, item 7), every one its own key.
//
//   node scripts/deploy-testnet.mjs dry-run                       simulate on a Base Sepolia fork; nothing is sent
//   node scripts/deploy-testnet.mjs deploy --account <name>       send, then write deployments/base-sepolia.json
//   node scripts/deploy-testnet.mjs deploy --account <name> --supersede
//                                                                 a new deployment: the current record moves to
//                                                                 deployments/superseded/ first (an immutable guard is
//                                                                 replaced, never upgraded)
//   node scripts/deploy-testnet.mjs deploy --rpc http://127.0.0.1:8545 --unlocked --out deployments/rehearsal-anvil.json
//                                                                 a rehearsal on a local anvil fork of Base Sepolia (anvil's
//                                                                 unlocked test account; refused for any other node)
//   node scripts/deploy-testnet.mjs b20-token --account <name> [--salt 1]
//                                                                 the stand-in issuer creates a B20 test token on the real
//                                                                 precompile; anyone's anchorCoinbase follows (same key)
//   node scripts/deploy-testnet.mjs examples-dry-run              the two example consumers (script/DeployExamples.s.sol)
//                                                                 simulated on a Base Sepolia fork; nothing is sent
//   node scripts/deploy-testnet.mjs examples --account <name>     send them, then add an "examples" block to the record
//   node scripts/deploy-testnet.mjs examples --rpc http://127.0.0.1:8545 --unlocked --out deployments/rehearsal-anvil.json
//                                                                 the same as a rehearsal on a local anvil fork (the record
//                                                                 read is --record, the one written is --out)
//   node scripts/deploy-testnet.mjs verify                        Sourcify, no account needed
//   node scripts/deploy-testnet.mjs check                         read-only calls against the live deployment
//   (check, verify and b20-token take --record <file> for another record than deployments/base-sepolia.json)
//
// Run from evm/guard. --rpc <url> overrides the public node (https://sepolia.base.org).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { refuseOldGuard } from '../ops/guard-chain.mjs'

export const CHAIN_ID = 84532
export const NETWORK = 'base-sepolia'
export const DEFAULT_RPC = 'https://sepolia.base.org'
export const B20_FACTORY = '0xb20f000000000000000000000000000000000000'
export const B20_POLICY_REGISTRY = '0x8453000000000000000000000000000000000002'
export const ROLE_ENV = Object.freeze({ deployer: 'POS_DEPLOYER', guardian: 'POS_GUARDIAN', halter1: 'POS_HALTER_1', halter2: 'POS_HALTER_2', beater1: 'POS_BEATER_1', beater2: 'POS_BEATER_2' })
const REQUIRED = new Set(['deployer', 'guardian'])
const SCRIPT = 'script/DeployTestnet.s.sol'
const EXAMPLES_SCRIPT = 'script/DeployExamples.s.sol'
const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const RECORD = path.join(here, 'deployments', `${NETWORK}.json`)
const ADDR = /^0x[0-9a-fA-F]{40}$/
const lc = (s) => String(s).toLowerCase()

/** The role addresses from the environment: the deployer and guardian present, each one given an address, all distinct. */
export function rolesOf (env = process.env) {
  const roles = {}
  for (const [k, name] of Object.entries(ROLE_ENV)) {
    const v = env[name]
    if (!v && !REQUIRED.has(k)) { roles[k] = null; continue }
    if (!v || !ADDR.test(v)) throw new Error(`${name} must be an address (0x and 40 hex characters)`)
    roles[k] = lc(v)
  }
  const seen = new Map()
  for (const [k, a] of Object.entries(roles)) {
    if (a == null) continue
    if (seen.has(a)) throw new Error(`${ROLE_ENV[seen.get(a)]} and ${ROLE_ENV[k]} are the same address: every role needs its own key`)
    seen.set(a, k)
  }
  return roles
}

/** The compiler settings that decide the bytecode, from foundry.toml's default profile. */
export function compilerOf (toml) {
  const prof = (toml.split(/^\[(?!profile\.default\])/m)[0] || '')
  const val = (k) => { const m = prof.match(new RegExp(`^${k}\\s*=\\s*(.+)$`, 'm')); return m ? m[1].trim().replace(/^"|"$/g, '') : null }
  const num = (k) => (val(k) == null ? null : Number(val(k)))
  const bool = (k) => (val(k) == null ? null : val(k) === 'true')
  return { solc: val('solc_version'), evm_version: val('evm_version'), optimizer: bool('optimizer'), optimizer_runs: num('optimizer_runs'), bytecode_hash: val('bytecode_hash'), cbor_metadata: bool('cbor_metadata') }
}

/** The test dShare the broadcast created (the createDShare call's new contract), or null. */
export function testDShareOf (run) {
  const call = (run.transactions || []).find((t) => t.transactionType === 'CALL' && t.function === 'createDShare(string,string)')
  const dshare = call && (call.additionalContracts || []).find((a) => a.contractName === 'TestnetDShare')
  return dshare ? lc(dshare.address) : null
}

/** deployments/base-sepolia.json from forge's broadcast record of the stand-ins (run-latest.json), the guard sent with
 *  cast ({ address, tx, block, constructor_args }), the dShare beacon stand-in (read from the factory stand-in), the
 *  B20 test token (or null), the test dShare's anchor (or null) and what this side knows. */
export function deploymentOf ({ run, guard, beacon, b20 = null, dshareAnchor = null, roles, compiler, commit, rpc = DEFAULT_RPC }) {
  if (Number(run.chain) !== CHAIN_ID) throw new Error(`the broadcast is for chain ${run.chain}, not Base Sepolia`)
  const receipts = new Map((run.receipts || []).map((r) => [lc(r.transactionHash), r]))
  const tx = (t) => {
    const r = receipts.get(lc(t.hash || ''))
    if (!t.hash || !r) throw new Error(`no receipt for ${t.contractName} ${t.function || 'creation'}: was it sent?`)
    if (Number(r.status) !== 1) throw new Error(`${t.contractName} ${t.function || 'creation'} failed on chain`)
    return { tx: lc(t.hash), block: Number(r.blockNumber) }
  }
  const created = {}
  for (const t of run.transactions) {
    if (t.transactionType === 'CREATE') created[t.contractName] = { address: lc(t.contractAddress), ...tx(t), constructor_args: t.arguments || [] }
  }
  const call = run.transactions.find((t) => t.transactionType === 'CALL' && t.function === 'createDShare(string,string)')
  const dshare = call && (call.additionalContracts || []).find((a) => a.contractName === 'TestnetDShare')
  for (const k of ['TestnetB20Issuer', 'TestnetDShareFactory']) if (!created[k]) throw new Error(`the broadcast created no ${k}`)
  if (!guard || !ADDR.test(guard.address || '') || !/^0x[0-9a-f]{64}$/.test(lc(guard.tx || '')) || !Number.isInteger(guard.block)) throw new Error('no PosGuard deployment (address, tx, block)')
  created.PosGuard = { address: lc(guard.address), tx: lc(guard.tx), block: guard.block, constructor_args: guard.constructor_args || [] }
  if (!dshare) throw new Error('the broadcast created no test dShare')
  if (!ADDR.test(beacon || '')) throw new Error('no dShare beacon stand-in (the factory stand-in\'s getDShareBeacon())')
  const from = lc(run.transactions[0].transaction.from)
  if (from !== roles.deployer) throw new Error('the broadcast was sent from another account than POS_DEPLOYER')
  return {
    testnet: true,
    notice: 'TESTNET ONLY. Base Sepolia. Not a mainnet deployment; the issuer contracts below are testnet stand-ins, not Coinbase or Dinari.',
    network: NETWORK,
    chain_id: CHAIN_ID,
    rpc,
    commit,
    compiler,
    deployed_at_block: created.PosGuard.block,
    contracts: {
      PosGuard: { ...created.PosGuard, source: 'src/PosGuard.sol' },
      TestnetB20Issuer: { ...created.TestnetB20Issuer, source: 'src/testnet/TestnetIssuers.sol', stands_in_for: 'Coinbase token factory (pinned as CB_FACTORY)' },
      TestnetDShareFactory: { ...created.TestnetDShareFactory, source: 'src/testnet/TestnetIssuers.sol', stands_in_for: 'Dinari DShareFactory (pinned as DSHARE_FACTORY)' },
      TestnetDShareBeacon: { address: lc(beacon), created_by: created.TestnetDShareFactory.address, tx: created.TestnetDShareFactory.tx, block: created.TestnetDShareFactory.block, source: 'src/testnet/TestnetIssuers.sol', stands_in_for: 'Dinari dShare beacon (pinned as DSHARE_BEACON); the test dShares do not delegate through it' },
    },
    pins: { rh_factory: null, rh_beacon: null, b20_factory: B20_FACTORY, b20_policy_registry: B20_POLICY_REGISTRY, cb_factory: created.TestnetB20Issuer.address, dshare_factory: created.TestnetDShareFactory.address, dshare_beacon: lc(beacon) },
    roles: {
      guardian: roles.guardian,
      deployer: roles.deployer,
      halters_intended: [roles.halter1, roles.halter2].filter(Boolean),
      beaters_intended: [roles.beater1, roles.beater2].filter(Boolean),
      note: 'HALTER and BEATER are granted by the guardian through proposeRoles, a HALTER executable 48 hours later and a BEATER 6 hours later, each within 7 days after; none is granted at deployment.',
    },
    test_tokens: {
      dinari_standin: { address: lc(dshare.address), ...tx(call), symbol: 'TESTDS', ...(dshareAnchor ? { anchor_tx: lc(dshareAnchor) } : {}) },
      ...(b20 ? { coinbase_standin: { ...b20, address: lc(b20.address), symbol: 'TESTB20', non_zero_policy_path: NON_ZERO_POLICY_PATH } } : {}),
    },
  }
}

/** The constructor arguments of PosGuard on Base Sepolia, as `cast abi-encode` takes them. */
export function guardArgsOf ({ issuer, factory, beacon, guardian }) {
  for (const a of [issuer, factory, beacon, guardian]) if (!ADDR.test(a || '')) throw new Error('guard args: not an address: ' + a)
  const Z = '0x' + '0'.repeat(40)
  return [GUARD_ARGS_SIG, `(${[Z, Z, B20_FACTORY, B20_POLICY_REGISTRY, lc(issuer), lc(factory), lc(beacon)].join(',')})`, lc(guardian)]
}
/** PosGuard's constructor: Pins (rhFactory, rhBeacon, b20Factory, b20PolicyRegistry, cbFactory, dshareFactory,
 *  dshareBeacon) and the guardian. */
export const GUARD_ARGS_SIG = 'f((address,address,address,address,address,address,address),address)'
/** The pins of a record, in the constructor's order. */
export const PIN_KEYS = Object.freeze(['rh_factory', 'rh_beacon', 'b20_factory', 'b20_policy_registry', 'cb_factory', 'dshare_factory', 'dshare_beacon'])

/** The code at an address is the code built here: equal keccak256 once the immutable slots (filled by the constructor,
 *  zero in the artifact) are zeroed in both. Equal length alone would pass any look-alike. */
export function sameRuntime (onChainHex, builtHex, immutableReferences = {}) {
  const a = Buffer.from(String(onChainHex).replace(/^0x/, ''), 'hex')
  const b = Buffer.from(String(builtHex).replace(/^0x/, ''), 'hex')
  if (a.length !== b.length || a.length === 0) return false
  for (const refs of Object.values(immutableReferences || {})) for (const { start, length } of refs) { a.fill(0, start, start + length); b.fill(0, start, start + length) }
  return Buffer.from(keccak_256(a)).equals(Buffer.from(keccak_256(b)))
}

/** The address a CREATE from `sender` at `nonce` gets (nonce < 2^56). */
export function createAddressOf (sender, nonce) {
  const n = BigInt(nonce)
  const nb = n === 0n ? Buffer.alloc(0) : Buffer.from(n.toString(16).padStart(n.toString(16).length + (n.toString(16).length % 2), '0'), 'hex')
  const nEnc = n === 0n ? Buffer.from([0x80]) : (nb.length === 1 && nb[0] < 0x80 ? nb : Buffer.concat([Buffer.from([0x80 + nb.length]), nb]))
  const body = Buffer.concat([Buffer.from([0x94]), Buffer.from(lc(sender).slice(2), 'hex'), nEnc])
  return '0x' + Buffer.from(keccak_256(Buffer.concat([Buffer.from([0xc0 + body.length]), body]))).toString('hex').slice(24)
}

// ------------------------------------------------------------------ the example consumers (script/DeployExamples.s.sol)
// The same pins as the script; guard.test.mjs checks that the script names each of them.
export const CREATE2_DEPLOYER = '0x4e59b44847b379578588920ca78fbf26c0b4956c'
export const POOL_MANAGER = '0x05e73354cfdd6745c338b50bcfdfa3aa6fa03408'
export const WETH = '0x4200000000000000000000000000000000000006'
export const USDC = '0x036cbd53842c5426634e7929541ec2318f3dcf7e'
export const HOOK_FLAGS = (1 << 13) | (1 << 11) | (1 << 7)
export const VAULT_NAME = 'PosGuard testnet vault (TESTNET ONLY)'
export const VAULT_SYMBOL = 'tvTESTDS'

/** The low 14 bits of an address: the Uniswap v4 hook permissions it carries. */
export const hookFlagsOf = (addr) => Number(BigInt(addr) & 0x3fffn)

/** What the examples deploy reads from a PosGuard record: the guard and the test dShare. Refuses a record that is not
 *  the Base Sepolia testnet one, or that has its examples already. */
export function examplesInputsOf (rec) {
  if (!rec || rec.testnet !== true || Number(rec.chain_id) !== CHAIN_ID) throw new Error('the record is not a Base Sepolia testnet record')
  if (rec.examples) throw new Error('the record has its examples already')
  refuseOldGuard(rec) // examples over the previous guard would pin the code being replaced
  const guard = rec.contracts && rec.contracts.PosGuard && rec.contracts.PosGuard.address
  const stock = rec.test_tokens && rec.test_tokens.dinari_standin && rec.test_tokens.dinari_standin.address
  if (!ADDR.test(guard || '')) throw new Error('the record names no PosGuard')
  if (!ADDR.test(stock || '')) throw new Error('the record names no test dShare (test_tokens.dinari_standin)')
  return { guard: lc(guard), stock: lc(stock) }
}

/** The "examples" block of the record, from forge's broadcast record of script/DeployExamples.s.sol. */
export function examplesOf ({ run, inputs, deployer, commit }) {
  if (Number(run.chain) !== CHAIN_ID) throw new Error(`the broadcast is for chain ${run.chain}, not Base Sepolia`)
  const receipts = new Map((run.receipts || []).map((r) => [lc(r.transactionHash), r]))
  const sent = (t, what) => {
    const r = receipts.get(lc(t.hash || ''))
    if (!t.hash || !r) throw new Error(`no receipt for the ${what}: was it sent?`)
    if (Number(r.status) !== 1) throw new Error(`the ${what} failed on chain`)
    return { tx: lc(t.hash), block: Number(r.blockNumber) }
  }
  const txs = run.transactions || []
  for (const t of txs) if (lc(t.transaction.from) !== deployer) throw new Error('the broadcast was sent from another account than POS_DEPLOYER')
  const v = txs.find((t) => t.transactionType === 'CREATE' && t.contractName === 'GuardedVault')
  if (!v) throw new Error('the broadcast created no GuardedVault')
  // forge records a call to the CREATE2 deployer as a CREATE2 transaction of the contract it makes, at its address.
  const h = txs.find((t) => t.transactionType === 'CREATE2' && t.contractName === 'PosGuardHook')
  if (!h) throw new Error('the broadcast created no PosGuardHook')
  if (lc(h.transaction.to || '') !== CREATE2_DEPLOYER) throw new Error('the hook was not made through the canonical CREATE2 deployer')
  const input = String(h.transaction.input || h.transaction.data || '')
  if (!/^0x[0-9a-fA-F]{66,}$/.test(input)) throw new Error('the CREATE2 call carries no salt')
  const salt = lc('0x' + input.slice(2, 66))
  if (!ADDR.test(h.contractAddress || '')) throw new Error('the broadcast names no hook address')
  const hook = lc(h.contractAddress)
  if (v.arguments && (lc(v.arguments[0]) !== inputs.guard || lc(v.arguments[1]) !== inputs.stock)) throw new Error('the vault was built over another guard or stock than the record names')
  if (h.arguments && (lc(h.arguments[0]) !== inputs.guard || lc(h.arguments[1]) !== POOL_MANAGER)) throw new Error('the hook was built over another guard or pool manager than the record names')
  if (hookFlagsOf(hook) !== HOOK_FLAGS) throw new Error(`the hook address ${hook} does not carry the flags 0x${HOOK_FLAGS.toString(16)}`)
  const vault = { address: lc(v.contractAddress), ...sent(v, 'GuardedVault creation'), constructor_args: [inputs.guard, inputs.stock, VAULT_NAME, VAULT_SYMBOL] }
  const hk = { address: hook, ...sent(h, 'hook creation') }
  return {
    notice: 'TESTNET ONLY. Example consumers of the testnet PosGuard. Deployment only: no pool was created and no liquidity added.',
    commit,
    deployer,
    deployed_at_block: Math.max(vault.block, hk.block),
    GuardedVault: { ...vault, source: 'src/examples/GuardedVault.sol' },
    PosGuardHook: {
      ...hk,
      constructor_args: [inputs.guard, POOL_MANAGER, WETH, USDC, false],
      salt,
      create2_deployer: CREATE2_DEPLOYER,
      flags: '0x' + HOOK_FLAGS.toString(16),
      flags_named: ['BEFORE_INITIALIZE (1 << 13)', 'BEFORE_ADD_LIQUIDITY (1 << 11)', 'BEFORE_SWAP (1 << 7)'],
      source: 'src/examples/PosGuardHook.sol',
    },
    pins: { pool_manager: POOL_MANAGER, quote_a_weth: WETH, quote_b_usdc: USDC, gate_exits: false },
  }
}

// ------------------------------------------------------------------ the side that touches the network and the tools
const argOf = (argv, k, d = null) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d }
function tool (name) {
  const exe = process.platform === 'win32' ? name + '.exe' : name
  const p = [path.join(os.homedir(), '.foundry', 'bin', exe), ...String(process.env.PATH || '').split(path.delimiter).map((d) => path.join(d, exe))]
    .find((f) => { try { return fs.statSync(f).isFile() } catch (_) { return false } })
  if (!p) throw new Error(`${name} is not installed (Foundry)`)
  return p
}
function run (name, args, { inherit = false, env = process.env } = {}) {
  const r = spawnSync(tool(name), args, { cwd: here, encoding: 'utf8', env, stdio: inherit ? 'inherit' : 'pipe', timeout: 900_000 })
  if (r.status !== 0) throw new Error(`${name} ${args[0]} failed${r.stderr ? ': ' + r.stderr.trim().slice(-600) : ''}`)
  return (r.stdout || '').trim()
}
/** The keystore by name; a systemd credential by path when one is there. Never the key or the password itself. */
function signerArgs (argv) {
  const account = argOf(argv, '--account')
  if (!account || !/^[A-Za-z0-9_.-]{1,64}$/.test(account)) throw new Error('give --account <keystore name> (the name only)')
  const cred = process.env.CREDENTIALS_DIRECTORY && path.join(process.env.CREDENTIALS_DIRECTORY, account)
  return cred && fs.existsSync(cred) ? ['--account', account, '--password-file', cred] : ['--account', account]
}
function commitOf () {
  const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: here, encoding: 'utf8' })
  const dirty = spawnSync('git', ['status', '--porcelain', '--', 'src', 'script', 'foundry.toml'], { cwd: here, encoding: 'utf8' })
  return { commit: (r.stdout || '').trim(), dirty: Boolean((dirty.stdout || '').trim()) }
}

/** Before anything is sent: the node is Base Sepolia and the B20 precompile answers there. */
export const isLocal = (rpc) => /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(String(rpc))

function preflight (rpc) {
  const id = Number(run('cast', ['chain-id', '--rpc-url', rpc]))
  if (id !== CHAIN_ID) throw new Error(`the node is chain ${id}, not Base Sepolia (${CHAIN_ID}): refusing`)
  if (isLocal(rpc)) { console.log(`  ok   chain ${id} (a local fork: the precompile cannot run here, not asked)`); return }
  const derived = run('cast', ['call', B20_FACTORY, 'getB20Address(uint8,address,bytes32)(address)', '0', B20_POLICY_REGISTRY, '0x' + '0'.repeat(63) + '1', '--rpc-url', rpc])
  if (!ADDR.test(derived) || !lc(derived).startsWith('0xb2')) throw new Error('the B20 precompile did not answer getB20Address: is B20 active on this node?')
  console.log(`  ok   chain ${id}, B20 precompile answers`)
}

/** Before the examples are sent: Base Sepolia, and every address they point at has code there. */
function preflightExamples (rpc, inputs) {
  const id = Number(run('cast', ['chain-id', '--rpc-url', rpc]))
  if (id !== CHAIN_ID) throw new Error(`the node is chain ${id}, not Base Sepolia (${CHAIN_ID}): refusing`)
  const named = { guard: inputs.guard, 'test dShare': inputs.stock, 'pool manager': POOL_MANAGER, weth: WETH, usdc: USDC, 'create2 deployer': CREATE2_DEPLOYER }
  for (const [what, a] of Object.entries(named)) {
    if (run('cast', ['code', a, '--rpc-url', rpc]).replace(/^0x/, '') === '') throw new Error(`no code at the ${what} ${a} on this node`)
  }
  console.log(`  ok   chain ${id}; guard, test dShare, pool manager, WETH, USDC and the CREATE2 deployer have code`)
}

async function rpcCall (url, method, params) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(30_000) })
  const j = await r.json()
  if (j.error) { const e = new Error(`${method}: ${j.error.message || j.error.code}`); e.data = j.error.data; throw e }
  return j.result
}
const artifact = (file, name) => JSON.parse(fs.readFileSync(path.join(here, 'out', file, name + '.json'), 'utf8'))
const runtimeOf = (file, name) => artifact(file, name).deployedBytecode.object
function guardInitCode ({ issuer, factory, beacon, guardian }) {
  return artifact('PosGuard.sol', 'PosGuard').bytecode.object + run('cast', ['abi-encode', ...guardArgsOf({ issuer, factory, beacon, guardian })]).slice(2)
}
/** On a local fork only: the precompiles stood in by the test mocks (anvil has neither). */
function precompileMocks () {
  return { [B20_FACTORY]: { code: runtimeOf('Mocks.sol', 'MockB20Factory') }, [B20_POLICY_REGISTRY]: { code: runtimeOf('Mocks.sol', 'MockPolicyRegistry') } }
}
/** eth_call of a creation: the runtime code it would leave, or an error naming the revert. */
async function simulateCreate (rpc, from, data, overrides) {
  let code
  try {
    code = await rpcCall(rpc, 'eth_call', Object.keys(overrides).length ? [{ from, data }, 'latest', overrides] : [{ from, data }, 'latest'])
  } catch (e) {
    const sel = typeof e.data === 'string' ? e.data.slice(0, 10) : ''
    const why = sel === BAD_PINS ? ' (BadPins: a pin did not answer its probe)' : sel ? ` (${sel})` : ` (${String(e.message).slice(0, 120)})`
    throw new Error(`the guard's creation reverts on the node${why}: nothing sent`)
  }
  if (!code || code === '0x') throw new Error('the guard\'s creation leaves no code: nothing sent')
  return code
}
const BAD_PINS = '0x' + Buffer.from(keccak_256(Buffer.from('BadPins()'))).toString('hex').slice(0, 8)
/** Audit 18.12, item 9: a guardian with no code is an EOA. This tool deploys to Base Sepolia only (preflight refuses any
 *  other chain), where an EOA guardian is accepted and said; a mainnet guardian is a multisig, by another tool. */
function guardianNotice (code) {
  if (code && code !== '0x') { console.log('  ok   the guardian is a contract'); return }
  console.log('  NOTE the guardian is an EOA (the owner\'s wallet). Accepted on this testnet only: a mainnet guardian is a Safe.')
}
const call = (rpc, to, sig, ...args) => run('cast', ['call', to, sig, ...args, '--rpc-url', rpc]).split(/\s+/)
/** After the send: every pin, the guardian, the code watches, no role at birth, the test dShare listed. */
async function readBack (rpc, g, { issuer, factory, beacon, roles }) {
  const Z = '0x' + '0'.repeat(40)
  const want = { 'guardian()(address)': roles.guardian, 'B20_FACTORY()(address)': B20_FACTORY, 'B20_POLICY_REGISTRY()(address)': B20_POLICY_REGISTRY, 'CB_FACTORY()(address)': issuer, 'DSHARE_FACTORY()(address)': factory, 'DSHARE_BEACON()(address)': beacon, 'RH_FACTORY()(address)': Z, 'RH_BEACON()(address)': Z, 'BEATER_GRANT_DELAY()(uint256)': '21600', 'GRANT_GRACE()(uint256)': '604800', 'IDENTITY_COOLDOWN()(uint256)': '86400' }
  for (const [sig, v] of Object.entries(want)) if (lc(call(rpc, g, sig)[0]) !== lc(v)) throw new Error(`read back: ${sig} is not ${v}`)
  if (lc(call(rpc, g, 'codeWatch(uint8)(address,address,uint64)', '1')[0]) !== Z) throw new Error('read back: Robinhood code accepted on a chain without Robinhood')
  const dsCode = lc(call(rpc, beacon, 'implementation()(address)')[0])
  if (dsCode === Z || lc(call(rpc, g, 'codeWatch(uint8)(address,address,uint64)', '3')[0]) !== dsCode) throw new Error('read back: the dShare beacon\'s code is not the accepted code')
  const [halter, beater] = [call(rpc, g, 'HALTER()(bytes32)')[0], call(rpc, g, 'BEATER()(bytes32)')[0]]
  for (const a of [roles.deployer, roles.guardian, roles.halter1, roles.halter2, roles.beater1, roles.beater2].filter(Boolean)) {
    for (const r of [halter, beater]) if (call(rpc, g, 'hasRole(bytes32,address)(bool)', r, a)[0] !== 'false') throw new Error('read back: a role exists at birth')
  }
  console.log('  ok   read back: guardian, every pin, no Robinhood code accepted, the dShare beacon\'s code accepted, no role at birth')
}
/** check() flags that, on a token the deploy itself just created and anchored, mean a token-level B20 read failed.
 *  NEW_IDENTITY (128) is not one of them: a token anchored this block waits IDENTITY_COOLDOWN, as it should. */
export const B20_READ_FLAGS = Object.freeze({ PAUSED: 8n, NOT_LISTED: 1n, IDENTITY_UNREADABLE: 64n, ZERO_ADDRESS: 32n })
/**
 * The token-level reads no constructor probe can make (second review of #649, item 2): isPaused and policyId are
 * answered by the B20 token on the real precompile. A fresh, anchored, unpaused test token must read none of
 * B20_READ_FLAGS, and its receiver rule must read (known, allowed): a fresh token carries policy 0, "always allow"
 * (review of #660, S1). STALE, HALTED and NEW_IDENTITY are the guard's own state and allowed here. Returns the problems, empty when
 * the reads hold.
 */
export function b20ReadProblems (flags, recipientKnown, recipientAllowed) {
  const f = BigInt(flags)
  const out = Object.entries(B20_READ_FLAGS).filter(([, bit]) => (f & bit) !== 0n).map(([name]) => `check() flags ${name}`)
  if (recipientKnown !== 'true') out.push('recipientAllowed() is unknown')
  else if (recipientAllowed !== 'true') out.push('recipientAllowed() refuses under policy 0')
  return out
}
/**
 * What the deploy cannot show: the receiver path with a NON-ZERO policy (policyExists and isAuthorized answered by the
 * real registry precompile). The stand-in issuer has no call that sets a token policy; doing it would take the token
 * admin's own transactions against the registry's write functions. Recorded in the deploy record, so it is not taken
 * as covered.
 */
export const NON_ZERO_POLICY_PATH = 'untested: the stand-in sets no receiver policy, so only policy 0 is read on the real precompile'
/** Asks the live guard about the anchored test token; throws when a token-level read fails. */
function assertB20Reads (rpc, guard, token) {
  const flags = call(rpc, guard, 'check(address,uint32)(bool,uint256,uint16,uint64)', token, '1800')[1]
  const [known, allowed] = call(rpc, guard, 'recipientAllowed(address,address)(bool,bool)', token, '0x000000000000000000000000000000000000dEaD')
  const bad = b20ReadProblems(flags, known, allowed)
  if (bad.length) throw new Error(`the B20 test token's own reads fail on the real precompile: ${bad.join(', ')}`)
  console.log('  ok   B20 test token: isPaused and the receiver policy read on the real precompile')
}
/** The stand-in creates a B20 on the real precompile; it is not listed until anchored, and listed as Coinbase after. */
async function b20Token (rpc, { guard, issuer, salt, signer }) {
  const s32 = '0x' + salt.toString(16).padStart(64, '0')
  const created = JSON.parse(run('cast', ['send', issuer, 'create(bytes32,string,string)', s32, 'PosGuard testnet B20 (TESTNET ONLY)', 'TESTB20', '--rpc-url', rpc, '--json', ...signer]))
  if (Number(created.status) !== 1) throw new Error('the B20 test token was not created')
  const token = lc(call(rpc, B20_FACTORY, 'getB20Address(uint8,address,bytes32)(address)', '0', issuer, s32)[0])
  if (call(rpc, guard, 'isIssuerToken(address)(bool,uint8)', token).join(' ') !== 'false 0') throw new Error('the B20 test token is listed before its anchor')
  const anchor = JSON.parse(run('cast', ['send', guard, 'anchorCoinbase(address,bytes32)', token, s32, '--rpc-url', rpc, '--json', ...signer]))
  if (Number(anchor.status) !== 1) throw new Error('anchorCoinbase failed on chain')
  const after = call(rpc, guard, 'isIssuerToken(address)(bool,uint8)', token).join(' ')
  if (after !== 'true 2') throw new Error(`the Coinbase path does not prove a token its stand-in created (isIssuerToken: ${after})`)
  console.log(`  ok   B20 test token ${token}: not listed before its anchor, listed as Coinbase after`)
  assertB20Reads(rpc, guard, token)
  return { address: token, salt: s32, tx: lc(created.transactionHash), block: Number(created.blockNumber), anchor_tx: lc(anchor.transactionHash) }
}

function readRecord (file = RECORD) { return JSON.parse(fs.readFileSync(file, 'utf8')) }
function writeRecord (rec, file = RECORD) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(rec, null, 2) + '\n') }

async function main (argv) {
  const cmd = argv[0] || 'dry-run'
  const rpc = argOf(argv, '--rpc', DEFAULT_RPC)
  // --record: another record than deployments/base-sepolia.json, e.g. a rehearsal's (check, verify, b20-token).
  const recFile = path.resolve(here, argOf(argv, '--record', RECORD))
  if (cmd === 'dry-run' || cmd === 'deploy') {
    const roles = rolesOf()
    preflight(rpc)
    const local = isLocal(rpc)
    run('forge', ['build'], {})
    if (cmd === 'dry-run') {
      run('forge', ['script', SCRIPT, '--fork-url', rpc, '--sender', roles.deployer], { inherit: true })
      // Step 2 on the real node: the stand-ins' code placed where they will be, then the guard's creation simulated.
      const nonce = Number(await rpcCall(rpc, 'eth_getTransactionCount', [roles.deployer, 'latest']))
      const issuer = createAddressOf(roles.deployer, nonce), factory = createAddressOf(roles.deployer, nonce + 1)
      // The factory stand-in's first CREATE (a contract's nonce starts at 1) is the dShare beacon stand-in; its
      // implementation (storage slot 0) is the factory, as the constructor sets it. The factory names it in its own
      // slot 0 (getDShareBeacon), which the guard's constructor reads.
      const beacon = createAddressOf(factory, 1)
      const slot0 = '0x' + '0'.repeat(64), word = (a) => '0x' + a.slice(2).padStart(64, '0')
      // The guard is the deployer's fourth transaction (issuer, factory, createDShare, guard): its nonce moves on too,
      // or the simulated creation lands on the stand-in's address (CreateCollision).
      const overrides = { [issuer]: { code: runtimeOf('TestnetIssuers.sol', 'TestnetB20Issuer') }, [factory]: { code: runtimeOf('TestnetIssuers.sol', 'TestnetDShareFactory'), stateDiff: { [slot0]: word(beacon) } }, [beacon]: { code: runtimeOf('TestnetIssuers.sol', 'TestnetDShareBeacon'), stateDiff: { [slot0]: word(factory) } }, [roles.deployer]: { nonce: '0x' + (nonce + 3).toString(16) } }
      if (local) Object.assign(overrides, precompileMocks())
      const code = await simulateCreate(rpc, roles.deployer, guardInitCode({ issuer, factory, beacon, guardian: roles.guardian }), overrides)
      console.log(`  ok   the guard's creation simulated on the node (its constructor probed every pin): ${(code.length - 2) / 2} bytes of code`)
      guardianNotice(await rpcCall(rpc, 'eth_getCode', [roles.guardian, 'latest']))
      console.log('\n  dry run only: nothing was sent')
      return
    }
    if ((argv.includes('--unlocked') || argOf(argv, '--out')) && !local) throw new Error('--unlocked and --out are for a local rehearsal only')
    const out = local ? path.resolve(here, argOf(argv, '--out', 'deployments/rehearsal-anvil.json')) : RECORD
    if (local && !/^rehearsal-[a-z0-9-]+\.json$/.test(path.basename(out))) throw new Error('a rehearsal record is named deployments/rehearsal-<name>.json')
    const { commit, dirty } = commitOf()
    if (dirty && !local) throw new Error('evm/guard has uncommitted changes in src, script or foundry.toml: commit first, so the record names the source deployed')
    if (fs.existsSync(out)) {
      if (local || !argv.includes('--supersede')) throw new Error(`${path.relative(here, out)} exists: this network has a deployment already (--supersede to replace it)`)
    }
    const bal = BigInt(run('cast', ['balance', roles.deployer, '--rpc-url', rpc]))
    if (bal === 0n) throw new Error('POS_DEPLOYER has no Base Sepolia ETH')
    guardianNotice(await rpcCall(rpc, 'eth_getCode', [roles.guardian, 'latest']))
    const signer = local && argv.includes('--unlocked') ? ['--unlocked'] : signerArgs(argv)
    if (local) for (const [a, o] of Object.entries(precompileMocks())) await rpcCall(rpc, 'anvil_setCode', [a, o.code])
    // Step 1: the stand-ins and the test dShare.
    run('forge', ['script', SCRIPT, '--rpc-url', rpc, '--broadcast', '--slow', '--sender', roles.deployer, ...signer], { inherit: true })
    const runFile = path.join(here, 'broadcast', path.basename(SCRIPT), String(CHAIN_ID), 'run-latest.json')
    const runRec = JSON.parse(fs.readFileSync(runFile, 'utf8'))
    const standIn = (name) => lc((runRec.transactions.find((t) => t.transactionType === 'CREATE' && t.contractName === name) || {}).contractAddress || '')
    const issuer = standIn('TestnetB20Issuer'), factory = standIn('TestnetDShareFactory')
    const beacon = lc(call(rpc, factory, 'getDShareBeacon()(address)')[0])
    if (!ADDR.test(beacon) || run('cast', ['code', beacon, '--rpc-url', rpc]) === '0x') throw new Error('the factory stand-in names no dShare beacon with code')
    // Step 2: the guard, simulated on the node first, then sent.
    const init = guardInitCode({ issuer, factory, beacon, guardian: roles.guardian })
    await simulateCreate(rpc, roles.deployer, init, {})
    console.log('  ok   the guard\'s creation simulated on the node; sending it')
    // forge create, not cast send --create: the initcode is longer than a Windows command line may be. forge estimates
    // the gas on the node itself (where the precompiles are), and the code it sends is the one simulated above.
    const args = guardArgsOf({ issuer, factory, beacon, guardian: roles.guardian })
    const created = run('forge', ['create', 'src/PosGuard.sol:PosGuard', '--rpc-url', rpc, '--broadcast', ...(local && argv.includes('--unlocked') ? ['--unlocked', '--from', roles.deployer] : signer), '--constructor-args', ...args.slice(1)])
    const at = (created.match(/Deployed to:\s*(0x[0-9a-fA-F]{40})/) || [])[1]
    const hash = (created.match(/Transaction hash:\s*(0x[0-9a-fA-F]{64})/) || [])[1]
    if (!at || !hash) throw new Error('forge create named no address or transaction')
    const receipt = JSON.parse(run('cast', ['receipt', hash, '--rpc-url', rpc, '--json']))
    if (Number(receipt.status) !== 1 || lc(receipt.contractAddress || '') !== lc(at)) throw new Error('the guard\'s creation failed on chain')
    if (lc(receipt.from) !== roles.deployer) throw new Error('the guard was sent from another account than POS_DEPLOYER')
    const built = artifact('PosGuard.sol', 'PosGuard').deployedBytecode
    if (!sameRuntime(run('cast', ['code', at, '--rpc-url', rpc]), built.object, built.immutableReferences)) throw new Error('the code at the guard is not the code built here')
    const guard = { address: lc(at), tx: lc(hash), block: Number(receipt.blockNumber), constructor_args: args.slice(1) }
    await readBack(rpc, guard.address, { issuer, factory, beacon, roles, runRec })
    // The test dShare's first-seen time: anyone may anchor it; done here so its IDENTITY_COOLDOWN starts with the guard.
    const dshare = testDShareOf(runRec)
    if (!dshare) throw new Error('the broadcast created no test dShare')
    const dsAnchor = JSON.parse(run('cast', ['send', guard.address, 'anchorDinari(address)', dshare, '--rpc-url', rpc, '--json', ...(local && argv.includes('--unlocked') ? ['--unlocked', '--from', roles.deployer] : signer)]))
    if (Number(dsAnchor.status) !== 1) throw new Error('anchorDinari failed on chain')
    console.log(`  ok   test dShare ${dshare} anchored: NEW_IDENTITY for a day, then acquirable`)
    // The Coinbase path, end to end on the real precompile: a token the stand-in creates is listed only once anchored.
    let b20 = null
    if (local) console.log('  --   B20 test token skipped: a local fork has no createB20')
    else b20 = await b20Token(rpc, { guard: guard.address, issuer, salt: 1n, signer })
    const compiler = compilerOf(fs.readFileSync(path.join(here, 'foundry.toml'), 'utf8'))
    const rec = deploymentOf({ run: runRec, guard, beacon, b20, dshareAnchor: dsAnchor.transactionHash, roles, compiler, commit, rpc: local ? 'local anvil fork (rehearsal)' : DEFAULT_RPC })
    if (local) rec.rehearsal = true
    if (fs.existsSync(out)) {
      const old = readRecord(out)
      const dir = path.join(path.dirname(out), 'superseded')
      fs.mkdirSync(dir, { recursive: true })
      writeRecord({ ...old, superseded: { by: guard.address, at: new Date().toISOString(), why: 'an immutable guard is replaced, never upgraded' } }, path.join(dir, `${NETWORK}-${old.deployed_at_block}.json`))
      rec.supersedes = old.contracts.PosGuard.address
    }
    writeRecord(rec, out)
    console.log(`\n  PosGuard (testnet) ${rec.contracts.PosGuard.address}, block ${rec.deployed_at_block}; record written`)
    return
  }
  if (cmd === 'examples-dry-run' || cmd === 'examples') {
    const deployer = lc(process.env.POS_DEPLOYER || '')
    if (!ADDR.test(deployer)) throw new Error('POS_DEPLOYER must be an address (0x and 40 hex characters)')
    const base = readRecord(recFile)
    const inputs = examplesInputsOf(base)
    preflightExamples(rpc, inputs)
    const env = { ...process.env, POS_DEPLOYER: deployer, POS_GUARD: inputs.guard, POS_TESTDS: inputs.stock }
    if (cmd === 'examples-dry-run') {
      run('forge', ['script', EXAMPLES_SCRIPT, '--fork-url', rpc, '--sender', deployer], { inherit: true, env })
      console.log('\n  dry run only: nothing was sent')
      return
    }
    const local = isLocal(rpc)
    if ((argv.includes('--unlocked') || argOf(argv, '--out')) && !local) throw new Error('--unlocked and --out are for a local rehearsal only')
    const out = local ? path.resolve(here, argOf(argv, '--out', 'deployments/rehearsal-anvil.json')) : recFile
    if (local && !/^rehearsal-[a-z0-9-]+\.json$/.test(path.basename(out))) throw new Error('a rehearsal record is named deployments/rehearsal-<name>.json')
    if (!local && base.rehearsal) throw new Error('the record is a rehearsal: examples on the real chain go into the real record')
    const { commit, dirty } = commitOf()
    if (dirty && !local) throw new Error('evm/guard has uncommitted changes in src, script or foundry.toml: commit first, so the record names the source deployed')
    if (local && out !== recFile && fs.existsSync(out)) throw new Error(`${path.relative(here, out)} exists`)
    const bal = BigInt(run('cast', ['balance', deployer, '--rpc-url', rpc]))
    if (bal === 0n) throw new Error('POS_DEPLOYER has no Base Sepolia ETH')
    const signer = local && argv.includes('--unlocked') ? ['--unlocked'] : signerArgs(argv)
    run('forge', ['script', EXAMPLES_SCRIPT, '--rpc-url', rpc, '--broadcast', '--slow', '--sender', deployer, ...signer], { inherit: true, env })
    const runFile = path.join(here, 'broadcast', path.basename(EXAMPLES_SCRIPT), String(CHAIN_ID), 'run-latest.json')
    const ex = examplesOf({ run: JSON.parse(fs.readFileSync(runFile, 'utf8')), inputs, deployer, commit })
    const rec = { ...base, examples: ex }
    if (local) rec.rehearsal = true
    writeRecord(rec, out)
    console.log(`\n  GuardedVault ${ex.GuardedVault.address}; PosGuardHook ${ex.PosGuardHook.address} (salt ${ex.PosGuardHook.salt}); record written`)
    return
  }
  if (cmd === 'b20-token') {
    const rec = refuseOldGuard(readRecord(recFile))
    const salt = '0x' + BigInt(argOf(argv, '--salt', '1')).toString(16).padStart(64, '0')
    const issuer = rec.contracts.TestnetB20Issuer.address
    const signer = signerArgs(argv)
    const out = JSON.parse(run('cast', ['send', issuer, 'create(bytes32,string,string)', salt, 'PosGuard testnet B20 (TESTNET ONLY)', 'TESTB20', '--rpc-url', rpc, '--json', ...signer]))
    if (Number(out.status) !== 1) throw new Error('create failed on chain')
    const token = lc(run('cast', ['call', B20_FACTORY, 'getB20Address(uint8,address,bytes32)(address)', '0', issuer, salt, '--rpc-url', rpc]))
    const anchor = JSON.parse(run('cast', ['send', rec.contracts.PosGuard.address, 'anchorCoinbase(address,bytes32)', token, salt, '--rpc-url', rpc, '--json', ...signer]))
    if (Number(anchor.status) !== 1) throw new Error('anchorCoinbase failed on chain')
    assertB20Reads(rpc, rec.contracts.PosGuard.address, token)
    rec.test_tokens.coinbase_standin = { address: token, salt, tx: lc(out.transactionHash), block: Number(out.blockNumber), anchor_tx: lc(anchor.transactionHash), symbol: 'TESTB20', non_zero_policy_path: NON_ZERO_POLICY_PATH }
    writeRecord(rec, recFile)
    console.log(`  B20 test token ${token}, anchored; record updated`)
    return
  }
  if (cmd === 'verify') {
    // The previous guard (6 pins, no dShare beacon) was verified with the source it was built from.
    const rec = refuseOldGuard(readRecord(recFile))
    const c = rec.contracts
    const enc = (sig, ...a) => run('cast', ['abi-encode', sig, ...a])
    const jobs = [
      [c.TestnetB20Issuer.address, 'src/testnet/TestnetIssuers.sol:TestnetB20Issuer', enc('f(address)', rec.roles.deployer)],
      [c.TestnetDShareFactory.address, 'src/testnet/TestnetIssuers.sol:TestnetDShareFactory', enc('f(address)', rec.roles.deployer)],
      [c.TestnetDShareBeacon.address, 'src/testnet/TestnetIssuers.sol:TestnetDShareBeacon', enc('f(address,address)', rec.roles.deployer, c.TestnetDShareFactory.address)],
      [c.PosGuard.address, 'src/PosGuard.sol:PosGuard', enc(GUARD_ARGS_SIG,
        `(${PIN_KEYS.map((k) => rec.pins[k] || '0x' + '0'.repeat(40)).join(',')})`, rec.roles.guardian)],
      [rec.test_tokens.dinari_standin.address, 'src/testnet/TestnetIssuers.sol:TestnetDShare', enc('f(address,string,string)', rec.roles.deployer, 'PosGuard testnet dShare (TESTNET ONLY)', 'TESTDS')],
    ]
    for (const [addr, id, args] of jobs) {
      run('forge', ['verify-contract', addr, id, '--verifier', 'sourcify', '--chain', String(CHAIN_ID), '--constructor-args', args, '--watch'], { inherit: true })
    }
    return
  }
  if (cmd === 'check') {
    const rec = readRecord(recFile)
    const g = rec.contracts.PosGuard.address
    const ask = (t) => run('cast', ['call', g, 'check(address,uint32)(bool,uint256,uint16,uint64)', t, '1800', '--rpc-url', rpc]).split(/\s+/).slice(0, 2).join(' ')
    const listed = (t) => run('cast', ['call', g, 'isIssuerToken(address)(bool,uint8)', t, '--rpc-url', rpc]).split(/\s+/).join(' ')
    for (const [name, t] of Object.entries(rec.test_tokens)) console.log(`  ${name} ${t.address}: isIssuerToken ${listed(t.address)}; check ok/flags ${ask(t.address)}`)
    console.log(`  a stranger (the guard itself): isIssuerToken ${listed(g)}; check ok/flags ${ask(g)}`)
    return
  }
  throw new Error(`unknown command ${cmd}`)
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main(process.argv.slice(2)).catch((e) => { console.error('  ' + e.message); process.exit(1) })
}
