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
import { rolesOf, compilerOf, deploymentOf, isLocal, CHAIN_ID } from './scripts/deploy-testnet.mjs'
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
for (const k of ['rhFactory', 'rhBeacon', 'dshareFactory']) check(`fork tests use the ${k} pin`, forkSrc.includes(PINS[k].slice(2)))

// 2. Calls: the selectors the contract's interfaces are pinned to (test/Selectors.t.sol).
const selectors = lc(fs.readFileSync(path.join(here, 'test/Selectors.t.sol'), 'utf8'))
check('isB20 call', callData.isB20(PINS.cbFactory).startsWith('0xfa19b927') && selectors.includes('0xfa19b927'))
check('getB20Address call', callData.getB20Address(0x52).startsWith('0x8c30260f') && selectors.includes('0x8c30260f'))
check('tokenAddress call', callData.tokenAddress('0x01').startsWith('0x97bb3ce9') && selectors.includes('0x97bb3ce9'))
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
  const env = { POS_DEPLOYER: a(0xd0), POS_GUARDIAN: a(0x6a), POS_HALTER_1: a(0xa1), POS_HALTER_2: a(0xa2), POS_BEATER: a(0xb1) }
  const roles = rolesOf(env)
  check('deploy: five distinct role addresses are taken', roles.guardian === a(0x6a) && roles.beater === a(0xb1))
  const throws = (f) => { try { f(); return false } catch (_) { return true } }
  check('deploy: a key in two roles is refused', throws(() => rolesOf({ ...env, POS_BEATER: env.POS_HALTER_1 })))
  check('deploy: the deployer as guardian is refused', throws(() => rolesOf({ ...env, POS_GUARDIAN: env.POS_DEPLOYER })))
  check('deploy: a missing deployer or guardian, or a malformed role, is refused', throws(() => rolesOf({ ...env, POS_GUARDIAN: undefined })) && throws(() => rolesOf({ ...env, POS_DEPLOYER: '' })) && throws(() => rolesOf({ ...env, POS_BEATER: '0x12' })))
  const later = rolesOf({ POS_DEPLOYER: env.POS_DEPLOYER, POS_GUARDIAN: env.POS_GUARDIAN })
  check('deploy: hot keys may come later', later.halter1 === null && later.halter2 === null && later.beater === null)
  check('deploy: no role value looks like a key (an address, 40 hex characters, only)', throws(() => rolesOf({ ...env, POS_DEPLOYER: '0x' + 'ab'.repeat(32) })))
  const comp = compilerOf(fs.readFileSync(path.join(here, 'foundry.toml'), 'utf8'))
  check('deploy: compiler settings read from foundry.toml', comp.solc === '0.8.30' && comp.evm_version === 'cancun' && comp.optimizer === true && comp.optimizer_runs === 10000 && comp.bytecode_hash === 'none' && comp.cbor_metadata === false, JSON.stringify(comp))
  check('deploy: only localhost is a rehearsal node', isLocal('http://127.0.0.1:18545') && !isLocal('https://sepolia.base.org') && !isLocal('http://127.0.0.1.evil.example'))
  const h = (n) => '0x' + n.toString(16).padStart(64, '0')
  const tx = (n, name, extra = {}) => ({ hash: h(n), transactionType: 'CREATE', contractName: name, contractAddress: a(0x100 + n), arguments: [env.POS_DEPLOYER], transaction: { from: env.POS_DEPLOYER }, ...extra })
  const run = {
    chain: CHAIN_ID,
    transactions: [tx(1, 'TestnetB20Issuer'), tx(2, 'TestnetDShareFactory'), tx(3, 'PosGuard'),
      tx(4, 'TestnetDShareFactory', { transactionType: 'CALL', function: 'createDShare(string,string)', additionalContracts: [{ contractName: 'TestnetDShare', address: a(0x999) }] })],
    receipts: [1, 2, 3, 4].map((n) => ({ transactionHash: h(n), blockNumber: '0x' + (100 + n).toString(16), status: '0x1' })),
  }
  const rec = deploymentOf({ run, roles, compiler: comp, commit: 'abc' })
  check('deploy record: labelled testnet, Base Sepolia', rec.testnet === true && rec.chain_id === 84532 && /TESTNET ONLY/.test(rec.notice))
  check('deploy record: addresses, block and tx of each contract', rec.contracts.PosGuard.address === a(0x103) && rec.contracts.PosGuard.block === 103 && rec.deployed_at_block === 103 && rec.contracts.PosGuard.tx === h(3))
  check('deploy record: the pins name the stand-ins and the real precompiles', rec.pins.cb_factory === a(0x101) && rec.pins.dshare_factory === a(0x102) && rec.pins.b20_factory === '0xb20f000000000000000000000000000000000000' && rec.pins.rh_factory === null)
  check('deploy record: roles are intended, not granted', rec.roles.halters_intended.length === 2 && /48 hours/.test(rec.roles.note) && rec.test_tokens.dinari_standin.address === a(0x999))
  check('deploy record: commit and compiler kept', rec.commit === 'abc' && rec.compiler.solc === '0.8.30')
  check('deploy record: refuses another chain', throws(() => deploymentOf({ run: { ...run, chain: 8453 }, roles, compiler: comp, commit: 'abc' })))
  check('deploy record: refuses a failed or unsent transaction', throws(() => deploymentOf({ run: { ...run, receipts: run.receipts.map((r, i) => i === 2 ? { ...r, status: '0x0' } : r) }, roles, compiler: comp, commit: 'abc' })) &&
    throws(() => deploymentOf({ run: { ...run, receipts: run.receipts.slice(0, 3) }, roles, compiler: comp, commit: 'abc' })))
  check('deploy record: refuses a broadcast from another account', throws(() => deploymentOf({ run, roles: { ...roles, deployer: a(0xee) }, compiler: comp, commit: 'abc' })))
  // A kept record, once there is one, says testnet and names a contract that is on Base Sepolia only.
  const kept = path.join(here, 'deployments', 'base-sepolia.json')
  if (fs.existsSync(kept)) {
    const k = JSON.parse(fs.readFileSync(kept, 'utf8'))
    check('kept record: testnet, Base Sepolia, no rehearsal', k.testnet === true && k.chain_id === 84532 && !k.rehearsal && /^0x[0-9a-f]{40}$/.test(k.contracts.PosGuard.address))
  }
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
