// evm/core/stocks/address.test.mjs: one canonical form per address on each chain; the EVM form is exactly what verify
// accepted before address.mjs existed (lowercased first, then 0x + 40 hex), and nothing that is not an address passes.
//
// Run: node evm/core/stocks/address.test.mjs

import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { normAddress, isCanonicalAddress, isKeptAddress, foldAddress, addressFormOf, EVM_ADDRESS } from './address.mjs'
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

console.log('Solana, while its switch is on')
{
  const probe = `
    const { normAddress, isCanonicalAddress, isKeptAddress, foldAddress, addressFormOf } = await import('./address.mjs')
    const M = 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB', L = '${LOW}'
    console.log(JSON.stringify({ itself: normAddress('solana', M) === M && isCanonicalAddress('solana', M) && isKeptAddress('solana', M) && foldAddress(M) === M,
      other: [M.toLowerCase(), M.toUpperCase(), ' ' + M, M + ' ', M.slice(1), M.slice(0, 20), L, L.toUpperCase(), '', null, 5].map((x) => normAddress('solana', x)),
      kept: [M.toLowerCase(), L].map((x) => isKeptAddress('solana', x)), base: [normAddress('base', M), isKeptAddress('base', M), normAddress('base', L) === L], form: addressFormOf('solana') }))`
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { cwd: fileURLToPath(new URL('.', import.meta.url)), encoding: 'utf8', env: { ...process.env, STP_CHAIN_SOLANA: '1' } })
  const o = JSON.parse(r.stdout || 'null') || {}
  check('a base58 mint is itself, letter for letter', o.itself === true, r.stderr)
  check('another case, a space, a letter less and a hex address are none', o.other?.length === 11 && o.other.every((/** @type {unknown} */ x) => x === null) && o.kept?.every((/** @type {unknown} */ x) => x === false), JSON.stringify(o))
  check('Base takes hex alone, as before', JSON.stringify(o.base) === '[null,false,true]' && /base58/.test(o.form), JSON.stringify(o))
  check('where the chain is not at hand, hex is folded and nothing else is', foldAddress(MIXED) === LOW && foldAddress('0X' + LOW.slice(2)) === LOW && foldAddress('XsDo') === 'XsDo' && foldAddress(null) === '')
  check('a list kept for a chain not served is hex in lowercase', isKeptAddress('bsc', LOW) && !isKeptAddress('bsc', MIXED) && !isKeptAddress('solana', 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB'))
}

console.log('no letter is lowered on the way to a verdict')
{
  // Base58 lowered is another address, so an answer for a chain served for verify alone lowers nothing outside address.mjs.
  // Each line that does lower something in these files is written here, with why it may.
  const may = {
    'evm/core/stocks/address.mjs': ["if (kind === 'evm') { const a = s.toLowerCase();", 'return /^0x/i.test(a) ? a.toLowerCase() : a',
      // Only to refuse: is an address that is on no list a listed one with its case changed.
      'new Set(records.map((r) => r.address.toLowerCase()))', 'caseless.has(address.toLowerCase())'],
    'evm/core/stocks/verify.mjs': ["const addr = String(address || '').toLowerCase()"], // trustOf: the factory mirrors of Base and Robinhood Chain
    'evm/core/stocks/listing-hold.mjs': ["const v = String(op ?? '').toLowerCase()"], // an operator's host name
  }
  const files = ['evm/core/stocks/address.mjs', 'evm/core/stocks/base58.mjs', 'evm/core/stocks/token-2022.mjs', 'evm/core/stocks/verify.mjs', 'evm/core/stocks/chain-lock.mjs', 'evm/core/stocks/listing-hold.mjs', 'evm/core/stocks/list-proof.mjs', 'evm/core/stocks/xstocks.mjs', 'evm/core/stocks/issuers.mjs', 'evm/core/stocks/next-steps.mjs', 'evm/core/stocks/coverage.mjs',
    'apps/stocks-verify-only.mjs', 'apps/stocks-co-issuers.mjs', 'apps/stocks-listing-hold.mjs', 'apps/solana-mint-reader.mjs', 'apps/next-steps-web.mjs']
  const bare = []
  for (const f of files) {
    const allowed = /** @type {Record<string, string[]>} */ (may)[f] || []
    for (const line of fs.readFileSync(fileURLToPath(new URL('../../../' + f, import.meta.url)), 'utf8').split('\n')) {
      if (!/^\s*(\/\/|\*|\/\*)/.test(line) && /to(Locale)?(Lower|Upper)Case/.test(line) && !allowed.some((x) => line.includes(x))) bare.push(f + ': ' + line.trim().slice(0, 120))
    }
  }
  check('no file on the way lowers or raises a letter anywhere else', bare.length === 0, bare.join(' | '))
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
