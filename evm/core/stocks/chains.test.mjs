// evm/core/stocks/chains.test.mjs: the chain table answers exactly what the hard-coded lists said before it, and a
// capability that is asked for by a wrong name fails loudly instead of answering "no chains".
//
// Run: node evm/core/stocks/chains.test.mjs

import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { CAPABILITIES, CHAIN_IDS, chainsFor, hasCapability, isChain, addressKindOf, chainAlternation, hasSequencer, chainWords, SWITCHED_CHAIN_IDS, chainSwitchedOn, verifyOnlyChains, missingCapabilities } from './chains.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  failures.push(line); console.log(line)
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

console.log('the chains served today')
check('Base then Robinhood Chain, in that order', same(CHAIN_IDS, ['base', 'robinhood']), JSON.stringify(CHAIN_IDS))
for (const c of CAPABILITIES) check(`${c}: both chains, in order`, same(chainsFor(c), ['base', 'robinhood']), JSON.stringify(chainsFor(c)))
check('every chain writes EVM addresses', CHAIN_IDS.every((c) => addressKindOf(c) === 'evm'))
check('the alternation is the old pattern', chainAlternation('verify') === '(?:base|robinhood)')

console.log('nothing else is a chain')
check('solana is not served (it comes behind its own switch, later)', !isChain('solana') && addressKindOf('solana') === null && !hasCapability('solana', 'verify'))
check('inherited names are not chains', ['__proto__', 'constructor', 'toString', 'hasOwnProperty'].every((c) => !isChain(c)))
check('a non-string is not a chain', [null, undefined, 1, {}].every((c) => !isChain(c)))

console.log('a chain behind a switch is not there until its variable is exactly 1')
{
  check('the test runs with every switch off', SWITCHED_CHAIN_IDS.every((c) => !chainSwitchedOn(c)))
  check('BNB Chain has a switch and is not served', same(SWITCHED_CHAIN_IDS, ['bsc', 'solana']) && !isChain('bsc') && addressKindOf('bsc') === null && !hasCapability('bsc', 'verify') && verifyOnlyChains().length === 0)
  check('only "1" turns it on', chainSwitchedOn('bsc', { STP_CHAIN_BSC: '1' }) && ['', '0', 'true', 'on', 'off', ' 1', '1 ', undefined].every((v) => !chainSwitchedOn('bsc', { STP_CHAIN_BSC: v })) && !chainSwitchedOn('base', { STP_CHAIN_BSC: '1' }) && !chainSwitchedOn('constructor', {}))
  const probe = "import('./chains.mjs').then((m) => console.log(JSON.stringify([m.CHAIN_IDS, Object.fromEntries(m.CAPABILITIES.map((c) => [c, m.chainsFor(c)])), m.verifyOnlyChains(), m.missingCapabilities('bsc'), m.hasSequencer('bsc')])))"
  const run = (/** @type {string} */ v) => JSON.parse(spawnSync(process.execPath, ['--input-type=module', '-e', probe], { cwd: fileURLToPath(new URL('.', import.meta.url)), encoding: 'utf8', env: { ...process.env, STP_CHAIN_BSC: v } }).stdout || 'null')
  const on = run('1'), off = run('true')
  check('on: the last chain, with verify and nothing else', on && same(on[0], ['base', 'robinhood', 'bsc']) && CAPABILITIES.every((c) => same(on[1][c], c === 'verify' ? ['base', 'robinhood', 'bsc'] : ['base', 'robinhood'])) && same(on[2], ['bsc']) && same(on[3], CAPABILITIES.filter((c) => c !== 'verify')) && on[4] === false, JSON.stringify(on))
  check('a wrong value: the two chains of today', off && same(off[0], ['base', 'robinhood']) && same(off[1].verify, ['base', 'robinhood']), JSON.stringify(off))
  // The two switches together: each opens its own chain, and neither the other's.
  const both = (/** @type {string} */ b, /** @type {string} */ s) => JSON.parse(spawnSync(process.execPath, ['--input-type=module', '-e', "import('./chains.mjs').then((m) => console.log(JSON.stringify([m.CHAIN_IDS, m.verifyOnlyChains(), m.CAPABILITIES.filter((c) => c !== 'verify').every((c) => m.chainsFor(c).join() === 'base,robinhood'), m.addressKindOf('solana'), m.addressKindOf('bsc')])))"], { cwd: fileURLToPath(new URL('.', import.meta.url)), encoding: 'utf8', env: { ...process.env, STP_CHAIN_BSC: b, STP_CHAIN_SOLANA: s } }).stdout || 'null')
  check('Solana has a switch of its own: only "1", and only verify', same(both('', '1'), [['base', 'robinhood', 'solana'], ['solana'], true, 'solana', null]) && ['', 'true', ' 1', 'on'].every((v) => same(both('', v), [['base', 'robinhood'], [], true, null, null])), JSON.stringify(both('', '1')))
  check('BNB Chain alone, and both, in the table\'s order', same(both('1', ''), [['base', 'robinhood', 'bsc'], ['bsc'], true, null, 'evm']) && same(both('1', '1'), [['base', 'robinhood', 'bsc', 'solana'], ['bsc', 'solana'], true, 'solana', 'evm']), JSON.stringify(both('1', '1')))
  check('a served chain with everything misses nothing', missingCapabilities('base').length === 0)
}

console.log('wrong capability names are errors, not empty lists')
{
  let threw = false
  try { chainsFor('verfiy') } catch (_) { threw = true }
  check('chainsFor of an unknown capability throws', threw)
  threw = false
  try { hasCapability('base', 'verfiy') } catch (_) { threw = true }
  check('hasCapability of an unknown capability throws', threw)
}

console.log('the lists cannot be changed by a caller')
{
  const v = chainsFor('verify')
  check('the same frozen array every time', v === chainsFor('verify') && Object.isFrozen(v) && Object.isFrozen(CHAIN_IDS) && Object.isFrozen(CAPABILITIES))
  let threw = false
  try { 'use strict'; v.push('solana') } catch (_) { threw = true }
  check('pushing a chain into a list fails', threw && !v.includes('solana'))
}

console.log('the sequencer gate and the words')
{
  // Each chain's answer is stated here, not derived: a new chain must be added to this list on purpose.
  const SEQ = { base: true, robinhood: false }
  check('every chain has a stated sequencer answer', same(Object.keys(SEQ), CHAIN_IDS))
  check('the table says the same', CHAIN_IDS.every((c) => hasSequencer(c) === SEQ[/** @type {'base'|'robinhood'} */ (c)]))
  check('an unknown or prototype chain has no sequencer', [undefined, null, '', 'solana', '__proto__', 'constructor'].every((c) => hasSequencer(c) === false))
  check('the source states sequencer: true|false in every entry', (fs.readFileSync(new URL('./chains.mjs', import.meta.url), 'utf8').match(/^\s+\w+: Object\.freeze\(\{ address_kind: '\w+', sequencer: (true|false), capabilities: /gm) || []).length === CHAIN_IDS.length + SWITCHED_CHAIN_IDS.length)
  check('chainWords says the two chains as before', chainWords('verify') === 'base or robinhood' && chainWords('verify', 'and') === 'base and robinhood')
  let threw = false
  try { chainWords('nope') } catch { threw = true }
  check('chainWords of an unknown capability throws', threw)
}

console.log('typed')
{
  const tsc = fileURLToPath(new URL('../../../node_modules/typescript/bin/tsc', import.meta.url))
  for (const name of ["chains.mjs"]) {
    const mod = fileURLToPath(new URL('./' + name, import.meta.url))
    check(`${name} opts in with // @ts-check`, fs.readFileSync(mod, 'utf8').replace(/\r\n/g, '\n').startsWith('// @ts-check\n'))
    if (!fs.existsSync(tsc)) {
      if (process.env.POS_TYPES_TEST === 'required') check('typescript is installed for the type check (npm ci)', false)
      else console.log('  SKIP the type check: typescript is not installed (npm ci installs it; CI sets POS_TYPES_TEST=required)')
      continue
    }
    const r = spawnSync(process.execPath, [tsc, '--noEmit', '--allowJs', '--strict', '--target', 'es2022', '--module', 'nodenext', '--moduleResolution', 'nodenext', '--skipLibCheck', mod], { encoding: 'utf8', env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' } })
    check(`${name} passes tsc --strict`, r.status === 0, (r.stdout + r.stderr).slice(0, 1200))
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
