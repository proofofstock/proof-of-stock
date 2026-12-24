// evm/core/stocks/chains.test.mjs: the chain table answers exactly what the hard-coded lists said before it, and a
// capability that is asked for by a wrong name fails loudly instead of answering "no chains".
//
// Run: node evm/core/stocks/chains.test.mjs

import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { CAPABILITIES, CHAIN_IDS, chainsFor, hasCapability, isChain, addressKindOf, chainAlternation, hasSequencer, chainWords } from './chains.mjs'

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
  check('the source states sequencer: true|false in every entry', (fs.readFileSync(new URL('./chains.mjs', import.meta.url), 'utf8').match(/^\s+\w+: Object\.freeze\(\{ address_kind: '\w+', sequencer: (true|false), capabilities: /gm) || []).length === CHAIN_IDS.length)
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
