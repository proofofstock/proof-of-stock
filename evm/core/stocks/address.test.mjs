// evm/core/stocks/address.test.mjs: one canonical form per address on each chain; the EVM form is exactly what verify
// accepted before address.mjs existed (lowercased first, then 0x + 40 hex), and nothing that is not an address passes.
//
// Run: node evm/core/stocks/address.test.mjs

import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { normAddress, isCanonicalAddress, addressFormOf, EVM_ADDRESS } from './address.mjs'
import { CHAIN_IDS } from './chains.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  failures.push(line); console.log(line)
}

const LOW = '0xb200000000000000000000397293cb8cda9a10c5'
const MIXED = '0xB200000000000000000000397293Cb8CdA9a10C5'

// The rule verify.mjs held before this module, kept here verbatim as the reference: the refactor must not move it.
const before = (s) => { const a = String(s || '').toLowerCase(); return /^0x[0-9a-f]{40}$/.test(a) ? a : null }

console.log('EVM chains')
for (const chain of CHAIN_IDS) {
  check(`${chain}: a lowercase address is itself`, normAddress(chain, LOW) === LOW)
  check(`${chain}: a mixed-case address becomes lowercase`, normAddress(chain, MIXED) === LOW)
  check(`${chain}: an upper-case 0X prefix is accepted, as verify always did`, normAddress(chain, '0X' + LOW.slice(2).toUpperCase()) === LOW)
  check(`${chain}: 39 hex characters are no address`, normAddress(chain, LOW.slice(0, -1)) === null)
  check(`${chain}: 41 hex characters are no address`, normAddress(chain, LOW + '0') === null)
  check(`${chain}: a non-hex character is no address`, normAddress(chain, LOW.slice(0, -1) + 'g') === null)
  check(`${chain}: surrounding spaces are not trimmed`, normAddress(chain, ' ' + LOW) === null && normAddress(chain, LOW + '\n') === null)
  check(`${chain}: no 0x prefix is no address`, normAddress(chain, LOW.slice(2) + '00') === null)
  check(`${chain}: a base58 Solana mint is no address here`, normAddress(chain, 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB') === null)
  check(`${chain}: not a string is no address`, [null, undefined, 1, {}, [LOW]].every((x) => normAddress(chain, x) === null))
  check(`${chain}: the refusal sentence is the old one`, addressFormOf(chain) === '0x followed by 40 hex characters')
  check(`${chain}: canonical only when already lowercase`, isCanonicalAddress(chain, LOW) && !isCanonicalAddress(chain, MIXED))
}

console.log('identical to the rule before the refactor')
{
  const inputs = [LOW, MIXED, '0X' + LOW.slice(2), LOW.toUpperCase(), LOW.slice(0, -1), LOW + 'a', '', 'nvda', '0x', ' ' + LOW, '0x' + 'g'.repeat(40), '0x' + 'F'.repeat(40)]
  const differ = inputs.filter((s) => normAddress('base', s) !== before(s))
  check('every probe gives the same answer as verify.mjs did', differ.length === 0, JSON.stringify(differ))
  check('EVM_ADDRESS is the lowercase form', EVM_ADDRESS.test(LOW) && !EVM_ADDRESS.test(MIXED))
}

console.log('chains not served')
{
  check('an unknown chain has no addresses', normAddress('solana', LOW) === null && normAddress('ethereum', LOW) === null)
  check('an inherited name is not a chain', normAddress('__proto__', LOW) === null && normAddress('constructor', LOW) === null)
  check('an unknown chain has no address form', addressFormOf('solana') === null)
}

console.log('typed')
{
  const tsc = fileURLToPath(new URL('../../../node_modules/typescript/bin/tsc', import.meta.url))
  for (const name of ["address.mjs"]) {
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
