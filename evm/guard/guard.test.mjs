// evm/guard/guard.test.mjs: the on-chain guard's pins agree with the rest of the repository, the read-only live check
// builds the calls the contract makes, and the Solidity suites pass when Foundry is installed.
//
// The Solidity tests (unit, consumers, invariants, selector pins) run with `forge test` in evm/guard. The fork tests
// there run only with POS_FORK=1 and are never run from here: they ask live nodes.
//
// Run: node evm/guard/guard.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { PINS, callData, checkCoinbase, checkRobinhood } from './scripts/live-check.mjs'
import { rolesOf, compilerOf, deploymentOf, guardArgsOf, createAddressOf, sameRuntime, b20ReadProblems, isLocal, CHAIN_ID, hookFlagsOf, examplesInputsOf, examplesOf, testDShareOf, HOOK_FLAGS, CREATE2_DEPLOYER, POOL_MANAGER, WETH, USDC, GUARD_ARGS_SIG, PIN_KEYS } from './scripts/deploy-testnet.mjs'
import { verdict as mutantVerdict, MUTANTS } from './scripts/mutate.mjs'
import { MIRRORS } from '../../scripts/stocks/issuer-mirror.mjs'
import { DINARI_FACTORY } from '../core/stocks/registries.mjs'
import { POLICY_REGISTRY } from '../core/stocks/b20.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const lc = (s) => String(s).toLowerCase()

// 1. Pins: the same addresses the off-chain service reads.
check('Coinbase factory pin is the mirror\'s', PINS.cbFactory === lc(MIRRORS.base.factory))
check('Robinhood factory pin is the mirror\'s', PINS.rhFactory === lc(MIRRORS.robinhood.factory))
check('Dinari factory pin is the registry\'s', PINS.dshareFactory === lc(DINARI_FACTORY[8453]))
check('B20 policy registry pin is b20.mjs\'s', PINS.b20PolicyRegistry === lc(POLICY_REGISTRY))
check('B20 factory pin is the precompile', PINS.b20Factory === '0xb20f000000000000000000000000000000000000')

// The fork tests name the same real contracts.
const forkSrc = lc(fs.readFileSync(path.join(here, 'test/fork/RobinhoodFork.t.sol'), 'utf8') + fs.readFileSync(path.join(here, 'test/fork/BaseFork.t.sol'), 'utf8'))
for (const k of ['rhFactory', 'rhBeacon', 'dshareFactory', 'dshareBeacon']) check(`fork tests use the ${k} pin`, forkSrc.includes(PINS[k].slice(2)))

// 2. Calls: the selectors the contract's interfaces are pinned to (test/Selectors.t.sol).
const selectors = lc(fs.readFileSync(path.join(here, 'test/Selectors.t.sol'), 'utf8'))
check('isB20 call', callData.isB20(PINS.cbFactory).startsWith('0xfa19b927') && selectors.includes('0xfa19b927'))
check('getB20Address call', callData.getB20Address(0x52).startsWith('0x8c30260f') && selectors.includes('0x8c30260f'))
check('tokenAddress call', callData.tokenAddress('0x01').startsWith('0x97bb3ce9') && selectors.includes('0x97bb3ce9'))
check('isB20Initialized, on the identity path, is pinned', selectors.includes('0x6a45ba98'))
// The flags the drills name are the contract's (an off-chain reader that misses a bit reads a refusal as "none").
{
  const src = fs.readFileSync(path.join(here, 'src/PosGuard.sol'), 'utf8')
  const bits = [...src.matchAll(/uint256 public constant ([A-Z_]+) = (\d+);/g)].map((m) => [m[1], Number(m[2])])
  const drill = fs.readFileSync(path.join(here, 'ops/drill.mjs'), 'utf8')
  check('every check() flag of the contract is named by the drills', bits.length === 8 && bits.every(([n, b]) => drill.includes(`${b}: '${n}'`)), JSON.stringify(bits))
}
const g = callData.getB20Address(0x52).slice(10)
check('getB20Address args: variant 0, Coinbase factory, salt', g.length === 192 && /^0{64}$/.test(g.slice(0, 64)) &&
  g.slice(64, 128).endsWith(PINS.cbFactory.slice(2)) && BigInt('0x' + g.slice(128)) === 0x52n)

// 3. The live check against a fake node: counts only, a salt found, a token that is not B20 not counted.
const A = '0x' + 'a1'.repeat(20), B = '0x' + 'b2'.repeat(20), C = '0x' + 'c3'.repeat(20)
const pad = (a) => '0x' + a.slice(2).padStart(64, '0')
const realFetch = globalThis.fetch
globalThis.fetch = async (_url, opts) => {
  const calls = JSON.parse(opts.body)
  const out = calls.map(({ id, params: [{ data }] }) => {
    const s = data.slice(2, 10)
    if (s === '8c30260f') { const salt = Number(BigInt('0x' + data.slice(10 + 128))); return { id, result: pad(salt === 7 ? A : salt === 150 ? B : '0x' + '00'.repeat(20)) } }
    if (s === 'fa19b927') return { id, result: pad(data.endsWith(A.slice(2)) ? '0x01' : '0x00') }
    if (s === '97bb3ce9') return { id, result: pad(data.endsWith('01') ? A : '0x' + '00'.repeat(20)) }
    return { id, error: { code: -32000 } }
  })
  return { ok: true, json: async () => out }
}
try {
  const cb = await checkCoinbase({ url: 'http://node.invalid', maxSalt: 200, fetchList: async () => [A, B, C] })
  check('coinbase: every listed token counted', cb.listed === 3, JSON.stringify(cb))
  check('coinbase: salts found by the factory', cb.salt_found === 2 && cb.max_salt_used === 150, JSON.stringify(cb))
  check('coinbase: a non-B20 not counted', cb.is_b20 === 1, JSON.stringify(cb))
  const rh = await checkRobinhood({ url: 'http://node.invalid', ids: ['0x01', '0x02'] })
  check('robinhood: an unknown id maps to nothing', rh.ids === 2 && rh.mapped === 1, JSON.stringify(rh))
  check('robinhood: no ids, no call', (await checkRobinhood({ url: 'x', ids: [] })).ids === 0)
} finally { globalThis.fetch = realFetch }

// 4. The testnet deploy wrapper (scripts/deploy-testnet.mjs): roles, compiler settings and the record, from a synthetic
//    forge broadcast. No network, no key: the wrapper itself never reads one.
{
  const a = (n) => '0x' + n.toString(16).padStart(40, '0')
  const env = { POS_DEPLOYER: a(0xd0), POS_GUARDIAN: a(0x6a), POS_HALTER_1: a(0xa1), POS_HALTER_2: a(0xa2), POS_BEATER_1: a(0xb1), POS_BEATER_2: a(0xb2) }
  const roles = rolesOf(env)
  check('deploy: six distinct role addresses are taken (two halters, two beaters)', roles.guardian === a(0x6a) && roles.beater1 === a(0xb1) && roles.beater2 === a(0xb2))
  const throws = (f) => { try { f(); return false } catch (_) { return true } }
  check('deploy: a key in two roles is refused', throws(() => rolesOf({ ...env, POS_BEATER_1: env.POS_HALTER_1 })) && throws(() => rolesOf({ ...env, POS_BEATER_2: env.POS_BEATER_1 })))
  check('deploy: the deployer as guardian is refused', throws(() => rolesOf({ ...env, POS_GUARDIAN: env.POS_DEPLOYER })))
  check('deploy: a missing deployer or guardian, or a malformed role, is refused', throws(() => rolesOf({ ...env, POS_GUARDIAN: undefined })) && throws(() => rolesOf({ ...env, POS_DEPLOYER: '' })) && throws(() => rolesOf({ ...env, POS_BEATER_2: '0x12' })))
  const later = rolesOf({ POS_DEPLOYER: env.POS_DEPLOYER, POS_GUARDIAN: env.POS_GUARDIAN })
  check('deploy: hot keys may come later', later.halter1 === null && later.halter2 === null && later.beater1 === null && later.beater2 === null)
  check('deploy: no role value looks like a key (an address, 40 hex characters, only)', throws(() => rolesOf({ ...env, POS_DEPLOYER: '0x' + 'ab'.repeat(32) })))
  const comp = compilerOf(fs.readFileSync(path.join(here, 'foundry.toml'), 'utf8'))
  check('deploy: compiler settings read from foundry.toml', comp.solc === '0.8.30' && comp.evm_version === 'cancun' && comp.optimizer === true && comp.optimizer_runs === 10000 && comp.bytecode_hash === 'none' && comp.cbor_metadata === false, JSON.stringify(comp))
  check('deploy: only localhost is a rehearsal node', isLocal('http://127.0.0.1:18545') && !isLocal('https://sepolia.base.org') && !isLocal('http://127.0.0.1.evil.example'))
  const h = (n) => '0x' + n.toString(16).padStart(64, '0')
  const tx = (n, name, extra = {}) => ({ hash: h(n), transactionType: 'CREATE', contractName: name, contractAddress: a(0x100 + n), arguments: [env.POS_DEPLOYER], transaction: { from: env.POS_DEPLOYER }, ...extra })
  const run = {
    chain: CHAIN_ID,
    transactions: [tx(1, 'TestnetB20Issuer'), tx(2, 'TestnetDShareFactory'),
      tx(4, 'TestnetDShareFactory', { transactionType: 'CALL', function: 'createDShare(string,string)', additionalContracts: [{ contractName: 'TestnetDShare', address: a(0x999) }] })],
    receipts: [1, 2, 4].map((n) => ({ transactionHash: h(n), blockNumber: '0x' + (100 + n).toString(16), status: '0x1' })),
  }
  // The guard is sent by the wrapper with cast (step 2), not by forge: it comes in beside the broadcast.
  const guard = { address: a(0x103), tx: h(3), block: 103, constructor_args: ['(…)', a(0x6a)] }
  const b20 = { address: a(0xb20), salt: h(1), tx: h(5), block: 105, anchor_tx: h(6) }
  const beacon = a(0xbea)
  const rec = deploymentOf({ run, guard, beacon, b20, dshareAnchor: h(7), roles, compiler: comp, commit: 'abc' })
  check('deploy record: the dShare beacon stand-in pinned and recorded, the test dShare anchored', rec.pins.dshare_beacon === beacon && rec.contracts.TestnetDShareBeacon.address === beacon && rec.contracts.TestnetDShareBeacon.created_by === a(0x102) && rec.test_tokens.dinari_standin.anchor_tx === h(7) && testDShareOf(run) === a(0x999) && testDShareOf({ transactions: [] }) === null)
  check('deploy record: refuses a missing dShare beacon', throws(() => deploymentOf({ run, guard, b20, roles, compiler: comp, commit: 'abc' })))
  check('deploy record: the pins in the constructor\'s order, seven of them', PIN_KEYS.length === 7 && PIN_KEYS.every((k) => k in rec.pins) && /\(address,address,address,address,address,address,address\),address/.test(GUARD_ARGS_SIG))
  check('deploy record: labelled testnet, Base Sepolia', rec.testnet === true && rec.chain_id === 84532 && /TESTNET ONLY/.test(rec.notice))
  check('deploy record: addresses, block and tx of each contract', rec.contracts.PosGuard.address === a(0x103) && rec.contracts.PosGuard.block === 103 && rec.deployed_at_block === 103 && rec.contracts.PosGuard.tx === h(3))
  check('deploy record: the pins name the stand-ins and the real precompiles', rec.pins.cb_factory === a(0x101) && rec.pins.dshare_factory === a(0x102) && rec.pins.b20_factory === '0xb20f000000000000000000000000000000000000' && rec.pins.rh_factory === null)
  check('deploy record: roles are intended, not granted', rec.roles.halters_intended.length === 2 && rec.roles.beaters_intended.length === 2 && /48 hours/.test(rec.roles.note) && /BEATER 6 hours/.test(rec.roles.note) && rec.test_tokens.dinari_standin.address === a(0x999))
  check('deploy record: the B20 test token, anchored at deploy', rec.test_tokens.coinbase_standin.address === a(0xb20) && rec.test_tokens.coinbase_standin.anchor_tx === h(6) && /^untested: /.test(rec.test_tokens.coinbase_standin.non_zero_policy_path) && !deploymentOf({ run, guard, beacon, roles, compiler: comp, commit: 'abc' }).test_tokens.coinbase_standin)
  check('deploy record: refuses a missing or malformed guard', throws(() => deploymentOf({ run, beacon, roles, compiler: comp, commit: 'abc' })) && throws(() => deploymentOf({ run, guard: { ...guard, tx: '0x12' }, beacon, roles, compiler: comp, commit: 'abc' })))
  const ga = guardArgsOf({ issuer: a(0x101), factory: a(0x102), beacon: a(0x1b), guardian: a(0x6a) })
  check('deploy: the guard\'s constructor args pin the real precompiles, the stand-ins, the beacon stand-in and no Robinhood', ga[0] === GUARD_ARGS_SIG && ga[1] === `(${a(0)},${a(0)},0xb20f000000000000000000000000000000000000,0x8453000000000000000000000000000000000002,${a(0x101)},${a(0x102)},${a(0x1b)})` && ga[2] === a(0x6a) && throws(() => guardArgsOf({ issuer: a(0x101), factory: a(0x102), guardian: a(0x6a) })))
  check('deploy: the dShare beacon stand-in is the factory stand-in\'s first CREATE (nonce 1)', createAddressOf(a(0x102), 1) !== createAddressOf(a(0x102), 0))
  // Known CREATE addresses (the deterministic-deployment and anvil defaults), nonce 0, 1 and a two-byte nonce.
  check('deploy: CREATE address from sender and nonce', createAddressOf('0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266', 0) === '0x5fbdb2315678afecb367f032d93f642f64180aa3' &&
    createAddressOf('0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266', 1) === '0xe7f1725e7734ce288f8367e1bb143e90bb3f0512')
  // Audit of #649, S3: the runtime is compared by hash, immutables masked; one byte elsewhere differs, it is not ours.
  {
    const built = '0x6080' + '00'.repeat(32) + 'aabbcc'
    const refs = { 7: [{ start: 2, length: 32 }] }
    const deployed = '0x6080' + 'ee'.repeat(32) + 'aabbcc'
    check('mutants: a compile error, a red run without a named failure and a failure of another test are not kills', mutantVerdict({ status: 1, failing: [], broken: true }) === 'BROKEN' && mutantVerdict({ status: 1, failing: [] }) === 'UNCLEAR' && mutantVerdict({ status: 0, failing: [] }) === 'SURVIVED' && mutantVerdict({ status: 1, failing: ['T.test_a()'] }, 'test_b') === 'WRONG KILL' && mutantVerdict({ status: 1, failing: ['T.test_b()'] }, 'test_b') === 'killed' && MUTANTS.every((m) => m.length === 4 || m.length === 6))
    check('deploy: a freshly anchored B20 must read none of PAUSED, NOT_LISTED, IDENTITY_UNREADABLE, ZERO_ADDRESS, and its receiver rule (known, allowed)', b20ReadProblems('0', 'true', 'true').length === 0 && b20ReadProblems('2', 'true', 'true').length === 0 && b20ReadProblems('4', 'true', 'true').length === 0 && b20ReadProblems('8', 'true', 'true').join() === 'check() flags PAUSED' && b20ReadProblems('65', 'true', 'true').length === 2 && b20ReadProblems('32', 'true', 'true').join() === 'check() flags ZERO_ADDRESS' && b20ReadProblems('130', 'true', 'true').length === 0 && b20ReadProblems('0', 'false', 'false').join() === 'recipientAllowed() is unknown' && b20ReadProblems('0', 'true', 'false').join() === 'recipientAllowed() refuses under policy 0')
    check('deploy: the code at the guard is the code built here (immutables masked, the rest by keccak)', sameRuntime(deployed, built, refs) && !sameRuntime('0x6080' + 'ee'.repeat(32) + 'aabbcd', built, refs) && !sameRuntime(deployed, built, {}) && !sameRuntime('0x', '0x', {}))
  }
  check('deploy record: commit and compiler kept', rec.commit === 'abc' && rec.compiler.solc === '0.8.30')
  check('deploy record: refuses another chain', throws(() => deploymentOf({ run: { ...run, chain: 8453 }, guard, beacon, roles, compiler: comp, commit: 'abc' })))
  check('deploy record: refuses a failed or unsent transaction', throws(() => deploymentOf({ run: { ...run, receipts: run.receipts.map((r, i) => i === 1 ? { ...r, status: '0x0' } : r) }, guard, beacon, roles, compiler: comp, commit: 'abc' })) &&
    throws(() => deploymentOf({ run: { ...run, receipts: run.receipts.slice(0, 2) }, guard, beacon, roles, compiler: comp, commit: 'abc' })))
  check('deploy record: refuses a broadcast from another account', throws(() => deploymentOf({ run, guard, beacon, roles: { ...roles, deployer: a(0xee) }, compiler: comp, commit: 'abc' })))
  // A kept record, once there is one, says testnet and names a contract that is on Base Sepolia only.
  const kept = path.join(here, 'deployments', 'base-sepolia.json')
  if (fs.existsSync(kept)) {
    const k = JSON.parse(fs.readFileSync(kept, 'utf8'))
    check('kept record: testnet, Base Sepolia, no rehearsal', k.testnet === true && k.chain_id === 84532 && !k.rehearsal && /^0x[0-9a-f]{40}$/.test(k.contracts.PosGuard.address))
    // The record of the guard before the fixes of 18.12 says so until a redeploy replaces it; a record written by this
    // wrapper (no pre_audit) must have the shape it writes: two beaters, the 6-hour note, the anchored B20 token.
    if (k.pre_audit === true) {
      check('kept record: the pre-audit guard is labelled as the previous version, to be replaced', /PREVIOUS VERSION/.test(k.status || '') && /to be replaced/.test(k.status || ''))
    } else {
      check('kept record: written by this wrapper (two beaters, the 6-hour BEATER note, the B20 token anchored)', Array.isArray(k.roles.beaters_intended) && /BEATER 6 hours/.test(k.roles.note || '') && /^0x[0-9a-f]{40}$/.test(k.test_tokens.coinbase_standin?.address || '') && /^0x[0-9a-f]{64}$/.test(k.test_tokens.coinbase_standin?.anchor_tx || '') && /^untested: /.test(k.test_tokens.coinbase_standin?.non_zero_policy_path || ''))
    }
  }
}

// 4b. The examples deploy (scripts/deploy-testnet.mjs examples): the hook's flags, the inputs from the record and the
//     "examples" block, from a synthetic forge broadcast shaped like forge's own.
{
  const a = (n) => '0x' + n.toString(16).padStart(40, '0')
  const h = (n) => '0x' + n.toString(16).padStart(64, '0')
  const throws = (f) => { try { f(); return false } catch (_) { return true } }
  const exSrc = lc(fs.readFileSync(path.join(here, 'script/DeployExamples.s.sol'), 'utf8'))
  check('examples: the wrapper\'s pins are the script\'s', [CREATE2_DEPLOYER, POOL_MANAGER, WETH, USDC].every((x) => exSrc.includes(x.slice(2))) && HOOK_FLAGS === 0x2880)
  check('examples: the hook source requires the same flags', /flags = \(1 << 13\) \| \(1 << 11\) \| \(1 << 7\)/.test(lc(fs.readFileSync(path.join(here, 'src/examples/PosGuardHook.sol'), 'utf8'))))
  check('examples: hook flags are the low 14 bits', hookFlagsOf('0xba1dbdc46943eb4730ea1d37afa60fa90213e880') === 0x2880 && hookFlagsOf(a(0x4000)) === 0 && hookFlagsOf(a(0x3fff)) === 0x3fff)
  const guard = a(0x6001), stock = a(0x7001), deployer = a(0xd0)
  const base = { testnet: true, chain_id: CHAIN_ID, contracts: { PosGuard: { address: guard } }, test_tokens: { dinari_standin: { address: stock } } }
  const inputs = examplesInputsOf(base)
  check('examples: guard and test dShare read from the record', inputs.guard === guard && inputs.stock === stock)
  check('examples: refuses a record of another chain, with examples already, or without a dShare', throws(() => examplesInputsOf({ ...base, chain_id: 8453 })) &&
    throws(() => examplesInputsOf({ ...base, examples: {} })) && throws(() => examplesInputsOf({ ...base, test_tokens: {} })))
  check('examples: refuses the previous guard (a pre_audit or superseded record): nothing is sent to it', throws(() => examplesInputsOf({ ...base, pre_audit: true })) && throws(() => examplesInputsOf({ ...base, superseded: { by: base.contracts.PosGuard.address } })))
  const hookAddr = '0x' + 'ab'.repeat(18) + 'e880'
  const salt = h(0xa2d)
  const run = {
    chain: CHAIN_ID,
    transactions: [
      { hash: h(1), transactionType: 'CREATE', contractName: 'GuardedVault', contractAddress: a(0x501), arguments: [guard, stock, 'n', 's'], transaction: { from: deployer, to: null, input: '0x60' } },
      { hash: h(2), transactionType: 'CREATE2', contractName: 'PosGuardHook', contractAddress: hookAddr, arguments: [guard, POOL_MANAGER, WETH, USDC, 'false'], transaction: { from: deployer, to: CREATE2_DEPLOYER, input: salt + '6101' } },
    ],
    receipts: [1, 2].map((n) => ({ transactionHash: h(n), blockNumber: '0x' + (200 + n).toString(16), status: '0x1' })),
  }
  const ex = examplesOf({ run, inputs, deployer, commit: 'abc' })
  check('examples block: vault address, tx, block and arguments', ex.GuardedVault.address === a(0x501) && ex.GuardedVault.tx === h(1) && ex.GuardedVault.block === 201 && ex.GuardedVault.constructor_args[1] === stock)
  check('examples block: hook address, salt, flags and deployer', ex.PosGuardHook.address === hookAddr && ex.PosGuardHook.salt === salt && ex.PosGuardHook.flags === '0x2880' && ex.PosGuardHook.create2_deployer === CREATE2_DEPLOYER && ex.deployed_at_block === 202)
  check('examples block: labelled testnet, no pool', /TESTNET ONLY/.test(ex.notice) && /no pool/.test(ex.notice) && ex.pins.gate_exits === false)
  const withHook = (o) => ({ ...run, transactions: [run.transactions[0], { ...run.transactions[1], ...o }] })
  check('examples block: refuses a hook address without the flags', throws(() => examplesOf({ run: withHook({ contractAddress: a(0x1) }), inputs, deployer, commit: 'abc' })))
  check('examples block: refuses a hook not made by the CREATE2 deployer', throws(() => examplesOf({ run: withHook({ transaction: { from: deployer, to: a(0x2), input: salt } }), inputs, deployer, commit: 'abc' })))
  check('examples block: refuses another chain, another sender, a failed tx, another guard', throws(() => examplesOf({ run: { ...run, chain: 8453 }, inputs, deployer, commit: 'abc' })) &&
    throws(() => examplesOf({ run, inputs, deployer: a(0xee), commit: 'abc' })) &&
    throws(() => examplesOf({ run: { ...run, receipts: [run.receipts[0], { ...run.receipts[1], status: '0x0' }] }, inputs, deployer, commit: 'abc' })) &&
    throws(() => examplesOf({ run, inputs: { ...inputs, guard: a(0x6002) }, deployer, commit: 'abc' })))
}

// 5. The Solidity suites, when Foundry is here (it is not installed on every host).
const exe = process.platform === 'win32' ? 'forge.exe' : 'forge'
const forge = [path.join(os.homedir(), '.foundry', 'bin', exe), ...String(process.env.PATH || '').split(path.delimiter).map((d) => path.join(d, exe))]
  .find((p) => { try { return fs.statSync(p).isFile() } catch (_) { return false } })
if (!forge) console.log('  skip forge test: Foundry is not installed here')
else {
  const env = { ...process.env }
  delete env.POS_FORK
  const r = spawnSync(forge, ['test', '--offline'], { cwd: here, encoding: 'utf8', env, timeout: 600_000 })
  const tail = (r.stdout || '').trim().split('\n').slice(-3).join(' | ')
  check('forge test', r.status === 0, tail + (r.stderr ? ' ' + r.stderr.slice(-500) : ''))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
