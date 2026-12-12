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

// 4. The Solidity suites, when Foundry is here (it is not installed on every host).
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
