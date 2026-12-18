// evm/guard/scripts/deploy-testnet.mjs: PosGuard on Base Sepolia, TESTNET ONLY. Dry run, deploy, the test B20 token,
// Sourcify verification and the deployment record, around script/DeployTestnet.s.sol.
//
// KEYS. This script never reads, prints or stores a key or a password. A sending step hands forge or cast the NAME of an
// encrypted keystore (--account) and forge or cast asks for its password on the terminal. On a host, a password file
// from systemd LoadCredential is passed by path (--password-file is set from $CREDENTIALS_DIRECTORY/<account> when that
// file exists); its content is never read here.
//
// Inputs: role addresses in the environment: POS_DEPLOYER and POS_GUARDIAN required; POS_HALTER_1, POS_HALTER_2 and
// POS_BEATER optional (unset = chosen later; the guardian proposes them after the deploy either way).
//
//   node scripts/deploy-testnet.mjs dry-run                       simulate on a Base Sepolia fork; nothing is sent
//   node scripts/deploy-testnet.mjs deploy --account <name>       send, then write deployments/base-sepolia.json
//   node scripts/deploy-testnet.mjs deploy --rpc http://127.0.0.1:8545 --unlocked --out deployments/rehearsal-anvil.json
//                                                                 a rehearsal on a local anvil fork of Base Sepolia (anvil's
//                                                                 unlocked test account; refused for any other node)
//   node scripts/deploy-testnet.mjs b20-token --account <name> [--salt 1]
//                                                                 the stand-in issuer creates a B20 test token on the real
//                                                                 precompile; anyone's anchorCoinbase follows (same key)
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

export const CHAIN_ID = 84532
export const NETWORK = 'base-sepolia'
export const DEFAULT_RPC = 'https://sepolia.base.org'
export const B20_FACTORY = '0xb20f000000000000000000000000000000000000'
export const B20_POLICY_REGISTRY = '0x8453000000000000000000000000000000000002'
export const ROLE_ENV = Object.freeze({ deployer: 'POS_DEPLOYER', guardian: 'POS_GUARDIAN', halter1: 'POS_HALTER_1', halter2: 'POS_HALTER_2', beater: 'POS_BEATER' })
const REQUIRED = new Set(['deployer', 'guardian'])
const SCRIPT = 'script/DeployTestnet.s.sol'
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

/** deployments/base-sepolia.json from forge's broadcast record (run-latest.json) and what this side knows. */
export function deploymentOf ({ run, roles, compiler, commit, rpc = DEFAULT_RPC }) {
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
  for (const k of ['PosGuard', 'TestnetB20Issuer', 'TestnetDShareFactory']) if (!created[k]) throw new Error(`the broadcast created no ${k}`)
  if (!dshare) throw new Error('the broadcast created no test dShare')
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
    },
    pins: { rh_factory: null, rh_beacon: null, b20_factory: B20_FACTORY, b20_policy_registry: B20_POLICY_REGISTRY, cb_factory: created.TestnetB20Issuer.address, dshare_factory: created.TestnetDShareFactory.address },
    roles: {
      guardian: roles.guardian,
      deployer: roles.deployer,
      halters_intended: [roles.halter1, roles.halter2].filter(Boolean),
      beater_intended: roles.beater || null,
      note: 'HALTER and BEATER are granted by the guardian through proposeRole, executable 48 hours later; none is granted at deployment.',
    },
    test_tokens: {
      dinari_standin: { address: lc(dshare.address), ...tx(call), symbol: 'TESTDS' },
    },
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
    if (cmd === 'dry-run') {
      run('forge', ['script', SCRIPT, '--fork-url', rpc, '--sender', roles.deployer], { inherit: true })
      console.log('\n  dry run only: nothing was sent')
      return
    }
    const local = isLocal(rpc)
    if ((argv.includes('--unlocked') || argOf(argv, '--out')) && !local) throw new Error('--unlocked and --out are for a local rehearsal only')
    const out = local ? path.resolve(here, argOf(argv, '--out', 'deployments/rehearsal-anvil.json')) : RECORD
    if (local && !/^rehearsal-[a-z0-9-]+\.json$/.test(path.basename(out))) throw new Error('a rehearsal record is named deployments/rehearsal-<name>.json')
    const { commit, dirty } = commitOf()
    if (dirty && !local) throw new Error('evm/guard has uncommitted changes in src, script or foundry.toml: commit first, so the record names the source deployed')
    if (fs.existsSync(out)) throw new Error(`${path.relative(here, out)} exists: this network has a deployment already`)
    const bal = BigInt(run('cast', ['balance', roles.deployer, '--rpc-url', rpc]))
    if (bal === 0n) throw new Error('POS_DEPLOYER has no Base Sepolia ETH')
    const signer = local && argv.includes('--unlocked') ? ['--unlocked'] : signerArgs(argv)
    run('forge', ['script', SCRIPT, '--rpc-url', rpc, '--broadcast', '--slow', '--sender', roles.deployer, ...signer], { inherit: true })
    const runFile = path.join(here, 'broadcast', path.basename(SCRIPT), String(CHAIN_ID), 'run-latest.json')
    const compiler = compilerOf(fs.readFileSync(path.join(here, 'foundry.toml'), 'utf8'))
    const rec = deploymentOf({ run: JSON.parse(fs.readFileSync(runFile, 'utf8')), roles, compiler, commit, rpc: local ? 'local anvil fork (rehearsal)' : DEFAULT_RPC })
    if (local) rec.rehearsal = true
    writeRecord(rec, out)
    console.log(`\n  PosGuard (testnet) ${rec.contracts.PosGuard.address}, block ${rec.deployed_at_block}; record written`)
    return
  }
  if (cmd === 'b20-token') {
    const rec = readRecord(recFile)
    const salt = '0x' + BigInt(argOf(argv, '--salt', '1')).toString(16).padStart(64, '0')
    const issuer = rec.contracts.TestnetB20Issuer.address
    const signer = signerArgs(argv)
    const out = JSON.parse(run('cast', ['send', issuer, 'create(bytes32,string,string)', salt, 'PosGuard testnet B20 (TESTNET ONLY)', 'TESTB20', '--rpc-url', rpc, '--json', ...signer]))
    if (Number(out.status) !== 1) throw new Error('create failed on chain')
    const token = lc(run('cast', ['call', B20_FACTORY, 'getB20Address(uint8,address,bytes32)(address)', '0', issuer, salt, '--rpc-url', rpc]))
    const anchor = JSON.parse(run('cast', ['send', rec.contracts.PosGuard.address, 'anchorCoinbase(address,bytes32)', token, salt, '--rpc-url', rpc, '--json', ...signer]))
    if (Number(anchor.status) !== 1) throw new Error('anchorCoinbase failed on chain')
    rec.test_tokens.coinbase_standin = { address: token, salt, tx: lc(out.transactionHash), block: Number(out.blockNumber), anchor_tx: lc(anchor.transactionHash), symbol: 'TESTB20' }
    writeRecord(rec, recFile)
    console.log(`  B20 test token ${token}, anchored; record updated`)
    return
  }
  if (cmd === 'verify') {
    const rec = readRecord(recFile)
    const c = rec.contracts
    const enc = (sig, ...a) => run('cast', ['abi-encode', sig, ...a])
    const jobs = [
      [c.TestnetB20Issuer.address, 'src/testnet/TestnetIssuers.sol:TestnetB20Issuer', enc('f(address)', rec.roles.deployer)],
      [c.TestnetDShareFactory.address, 'src/testnet/TestnetIssuers.sol:TestnetDShareFactory', enc('f(address)', rec.roles.deployer)],
      [c.PosGuard.address, 'src/PosGuard.sol:PosGuard', enc('f((address,address,address,address,address,address),address)',
        `(${['rh_factory', 'rh_beacon', 'b20_factory', 'b20_policy_registry', 'cb_factory', 'dshare_factory'].map((k) => rec.pins[k] || '0x' + '0'.repeat(40)).join(',')})`, rec.roles.guardian)],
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
