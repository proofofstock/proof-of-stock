// evm/core/stocks/impostor.test.mjs: the W2-static radar: resemblances() returns every kind, the three address signals
// fire on what they describe and nothing else, a registry address is never flagged, the full prefix is never an
// impostor, the self-check turns the prefix signals off, and resemblance() answers exactly as before.
// Synthetic addresses only.
//
// Run: node evm/core/stocks/impostor.test.mjs

import {
  registryCompany, symbolBacksName, symbolBacksTicker, isMultiWord, resemblance, resemblances, prefixSelfCheck, addressLookalike, vanityZeros, chainOfRegistry,
  ADDRESS_SIGNAL_KINDS, NEVER_IMPOSTOR_KINDS, RESEMBLANCE_KINDS, FULL_PREFIX_ZEROS, VANITY_MIN_ZEROS, LOOKALIKE_RULES,
} from './impostor.mjs'
import { IMPOSTOR_KINDS, ISSUER_ADDRESS_PREFIX } from './verify.mjs'
import fs from 'node:fs'
import { STRONG_RESEMBLANCE_KINDS, shownAscii, distinctiveTicker, COMMON_WORD_TICKERS, isWordTicker, startsLikeIssuer, VANITY_HEAD, BRAND_WORD_TICKERS } from './impostor.mjs'
import { PUBLISHED_KINDS as DENYLIST_KINDS } from '../../../apps/stocks-denylist.mjs'
import { STRONG_KINDS as LIST_KINDS } from '../../../scripts/stocks/impostor-list.mjs'
import { PUBLISHED_KINDS as REPORT_KINDS } from '../../../scripts/stocks/impostors-report.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  failures.push(line); console.log(line)
}
const kinds = (r) => r.hits.map((h) => h.kind)
const addr = (hex) => { if (hex.length !== 40) throw new Error('bad fixture ' + hex); return '0x' + hex }
const flip = (a, i) => a.slice(0, 2 + i) + (a[2 + i] === '7' ? '8' : '7') + a.slice(3 + i)

// Base: two Coinbase records on the full prefix.
const CB1 = addr('b2' + '0'.repeat(24) + '11aa22bb33cc44')
const CB2 = addr('b2' + '0'.repeat(22) + '9f8e7d6c5b4a3210')
const cb = (address, symbol, name) => ({ issuer: 'coinbase', address, symbol, name })
const BASE = [cb(CB1, 'NVDAc', 'NVIDIA'), cb(CB2, 'TSLAc', 'Tesla')]
// Robinhood: bare-ticker symbols, no prefix pattern.
const RH1 = addr('abcdef' + '1'.repeat(30) + '9876')
const RH = [{ issuer: 'robinhood', address: RH1, symbol: 'TSLA', name: 'Tesla' }]

console.log('the shape and the constants')
{
  check('the address kinds are the three the TZ names', ADDRESS_SIGNAL_KINDS.join() === 'address_lookalike,vanity_prefix_partial,unlisted_full_prefix')
  check('the full prefix is never an impostor kind, nor is a bare ticker', NEVER_IMPOSTOR_KINDS.includes('unlisted_full_prefix') && NEVER_IMPOSTOR_KINDS.includes('ticker'))
  check('no new signal is a published impostor kind', ADDRESS_SIGNAL_KINDS.every((k) => !IMPOSTOR_KINDS.includes(k) && !RESEMBLANCE_KINDS.includes(k)))
  check('the thresholds are 4 and 20 zeros', VANITY_MIN_ZEROS === 4 && FULL_PREFIX_ZEROS === 20)
  check('the chain is read off the issuer', chainOfRegistry(BASE) === 'base' && chainOfRegistry(RH) === 'robinhood' && chainOfRegistry([]) === null)
}

console.log('every kind, not the first')
{
  // A Robinhood token with the issuer's naming AND a borrowed ticker AND a lookalike address.
  const r = resemblances({ address: flip(RH1, 20), symbol: 'tsla', name: 'Tesla Robinhood Token' }, RH)
  check('every matching kind is returned, name kinds first in resemblance() order', kinds(r).join() === 'issuer_name_suffix,ticker,address_lookalike', kinds(r).join())
  check('resemblance() still returns only the strongest', resemblance({ address: flip(RH1, 20), symbol: 'tsla', name: 'Tesla Robinhood Token' }, RH).kind === 'issuer_name_suffix')
  const b = resemblances({ address: flip(CB1, 20), symbol: 'NVDAc', name: 'NVIDIA' }, BASE)
  check('a Base copy carries its symbol, its lookalike tail and its partial prefix at once', kinds(b).join() === 'registry_symbol,registry_name,address_lookalike,vanity_prefix_partial', kinds(b).join())
}

console.log('the company name as the whole name (registry_name, owner 2026-11-12)')
{
  const X = addr('e2'.repeat(20))
  const RHC = [{ issuer: 'robinhood', address: RH1, symbol: 'MCD', name: "McDonald's " + String.fromCharCode(0x2022) + ' Robinhood Token' }]
  const CBC = [cb(CB1, 'MRVLc', 'Marvell Technology, Inc.')]
  check('the bare company name of a Robinhood token is a strong claim when the symbol backs it', resemblance({ address: X, symbol: 'MCD', name: "McDonald's" }, RHC)?.kind === 'registry_name')
  check('...the company name as the symbol backs it too', resemblance({ address: X, symbol: 'MCDONALDS', name: "McDonald's" }, RHC)?.kind === 'registry_name')
  check('...and so does a symbol that contains the ticker', resemblance({ address: X, symbol: '$MCD2', name: "McDonald's" }, RHC)?.kind === 'registry_name')
  check('a one-word company name with an unrelated symbol is not a claim (outside review 26.11)', resemblance({ address: X, symbol: 'Mc', name: "McDonald's" }, RHC) === null)
  const U = [cb(CB1, 'Uc', 'Unity Software Inc.'), { issuer: 'coinbase', address: CB2, symbol: 'TRONc', name: 'Tron Inc.' }, { issuer: 'coinbase', address: addr('b2' + '0'.repeat(20) + 'cc'.repeat(9)), symbol: 'SNAPc', name: 'Snap Inc.' }]
  check('"Tron" with the symbol TRX is the crypto, not Tron Inc.', resemblance({ address: X, symbol: 'TRX', name: 'Tron' }, U) === null)
  check('"Snap" with the symbol THANOS is a meme, not Snap Inc.', resemblance({ address: X, symbol: 'THANOS', name: 'Snap' }, U) === null)
  check('a one-letter ticker inside a symbol backs nothing', symbolBacksName('PEPEU', 'unity software', U[0]) === false && symbolBacksName('U', 'unity software', U[0]) === true)
  // v5 (24.12): "Snap"/SNAP is one ordinary word as both fields, equal to the ticker: a borrowed ticker, never published.
  check('"Snap" with the symbol SNAP is a borrowed ticker, not Snap Inc. (v5)', resemblance({ address: X, symbol: 'SNAP', name: 'Snap' }, U)?.kind === 'ticker')
  check('a two-word company name needs no backing', resemblance({ address: X, symbol: 'PEPE', name: 'Marvell Technology' }, CBC)?.kind === 'registry_name')
  check('a Cyrillic letter in the symbol does not let a copy through (fails closed)', resemblance({ address: X, symbol: 'NVD' + String.fromCharCode(0x410), name: 'NVIDIA' }, [{ issuer: 'robinhood', address: RH1, symbol: 'NVDA', name: 'NVIDIA ' + String.fromCharCode(0x2022) + ' Robinhood Token' }])?.kind === 'registry_name')
  check('...nor a symbol in another script entirely', symbolBacksTicker(String.fromCharCode(0x82f9, 0x679c), 'apple', 'AAPL') === true)
  check('...while an emoji-only symbol backs nothing', symbolBacksTicker(String.fromCodePoint(0x1f34e), 'apple', 'AAPL') === false)
  const AB = [cb(CB1, 'GOOGLc', 'Alphabet Inc. Class A'), cb(CB2, 'GOOGc', 'Alphabet Inc. Class C')]
  check('a share class the symbol backs is found even when it is not the first record', resemblance({ address: X, symbol: 'GOOG', name: 'Alphabet' }, AB)?.kind === 'registry_name' && resemblance({ address: X, symbol: 'GOOG', name: 'Alphabet' }, AB)?.registry_symbol === 'GOOGc')
  check('a hyphen makes two words: "Coca-Cola" needs no backing', isMultiWord('coca-cola') && resemblance({ address: X, symbol: 'PEPE', name: 'Coca-Cola' }, [cb(CB1, 'KOc', 'Coca-Cola Co')])?.kind === 'registry_name')
  check('a backing symbol is compared after normalization', resemblance({ address: X, symbol: 'M​C​D', name: "McDonald's" }, RHC)?.kind === 'registry_name')
  check('the corporate ending and the case do not hide it', resemblance({ address: X, symbol: 'MRVLB', name: 'marvell technology' }, CBC)?.kind === 'registry_name')
  check('the copy names the listed token it imitates', resemblance({ address: X, symbol: 'MCD', name: "McDonald's" }, RHC)?.registry_symbol === 'MCD')
  check('a name that only contains the company is not the company', resemblance({ address: X, symbol: 'MCF', name: "McDonald's fan club" }, RHC) === null)
  check('the issuer naming stays its own kind, not doubled as a company name', kinds(resemblances({ address: X, symbol: 'ZZZ', name: "McDonald's Robinhood Token" }, RHC)).join() === 'issuer_name_suffix')
  check('the listed token itself is never its own copy', resemblance({ address: RH1, symbol: 'MCD', name: "McDonald's" }, RHC) === null)
  check('a name shorter than three letters is a word, not a company', resemblance({ address: X, symbol: 'NU', name: 'Nu' }, [{ issuer: 'robinhood', address: RH1, symbol: 'NU', name: 'Nu ' + String.fromCharCode(0x2022) + ' Robinhood Token' }])?.kind === 'ticker')
  check('registry_name is a published impostor kind and ranks above the bare ticker', IMPOSTOR_KINDS.includes('registry_name') && RESEMBLANCE_KINDS.indexOf('registry_name') < RESEMBLANCE_KINDS.indexOf('ticker'))
}

console.log('resemblance() is unchanged')
{
  const X = addr('e1'.repeat(20))
  const cases = [
    [{ address: CB1, symbol: 'NVDAc' }, BASE], [{ address: X, symbol: 'nvda' }, BASE], [{ address: X, symbol: 'NVDAc' }, BASE],
    [{ address: X, symbol: 'TSL4', name: 'Tesla Robinhood Token' }, RH], [{ address: X, symbol: 'TSLA', name: 'tsla to the moon' }, RH],
    [{ address: X, symbol: 'HOOD2', name: 'Robinhood Tokenomics' }, RH], [{ address: X, symbol: 'PEPE' }, BASE], [{ address: null, symbol: 'NVDAc' }, BASE],
    [{ address: flip(CB1, 20), symbol: 'PEPE' }, BASE],
  ]
  const want = ['null', 'ticker', 'registry_symbol', 'issuer_name_suffix', 'ticker', 'null', 'null', 'null', 'null']
  const got = cases.map(([i, reg]) => String(resemblance(i, reg)?.kind ?? null))
  check('resemblance() gives today\'s answers, and ignores the address signals', got.join() === want.join(), got.join())
  const agree = cases.every(([i, reg]) => {
    const one = resemblance(i, reg)
    const first = resemblances(i, reg).hits.find((h) => RESEMBLANCE_KINDS.includes(h.kind)) || null
    return JSON.stringify(one) === JSON.stringify(first)
  })
  check('resemblances()\' first name kind is exactly resemblance()', agree)
}

console.log('a registry address is never flagged')
{
  const r = resemblances({ address: CB1, symbol: 'NVDAc', name: 'NVIDIA' }, BASE)
  check('a listed Base address has no hit at all, though it carries the full prefix', r.listed === true && r.hits.length === 0)
  check('a listed address in mixed case is still listed', resemblances({ address: CB1.toUpperCase().replace('0X', '0x') }, BASE).listed === true)
  check('a listed Robinhood address is not its own lookalike', resemblances({ address: RH1, symbol: 'TSLA' }, RH).hits.length === 0 && addressLookalike(RH1, RH) === null)
  const fresh = addr('b2' + '0'.repeat(21) + '5'.repeat(17))
  check('a fresh full-prefix address is flagged while unlisted', kinds(resemblances({ address: fresh }, BASE)).join() === 'unlisted_full_prefix')
  check('and not once the registry lists it', resemblances({ address: fresh }, [...BASE, cb(fresh, 'AAPLc', 'Apple')]).hits.length === 0)
}

console.log('vanity_prefix_partial and unlisted_full_prefix')
{
  const z = (k) => addr('b2' + '0'.repeat(k) + 'f'.repeat(38 - k))
  check('k zeros are counted after 0xb2', vanityZeros(z(4)) === 4 && vanityZeros(z(19)) === 19 && vanityZeros(addr('b3' + '0'.repeat(38))) === -1)
  check('4 zeros after 0xb2 is a partial vanity prefix', kinds(resemblances({ address: z(4) }, BASE)).join() === 'vanity_prefix_partial')
  check('19 zeros is still partial', kinds(resemblances({ address: z(19) }, BASE)).join() === 'vanity_prefix_partial')
  check('3 zeros is noise, not a signal', resemblances({ address: z(3) }, BASE).hits.length === 0)
  check('zeros after another head are nothing', resemblances({ address: addr('b3' + '0'.repeat(20) + 'f'.repeat(18)) }, BASE).hits.length === 0)
  const full = resemblances({ address: z(20) }, BASE)
  check('20 zeros is the full prefix: unlisted_full_prefix, not partial', kinds(full).join() === 'unlisted_full_prefix' && full.hits[0].zeros === 20)
  check('the full prefix is never an impostor', full.hits.every((h) => !IMPOSTOR_KINDS.includes(h.kind)) && resemblance({ address: z(20) }, BASE) === null)
  check('the prefix signals are Base only', resemblances({ address: z(4) }, RH).hits.length === 0 && resemblances({ address: z(20) }, RH).hits.length === 0)
}

console.log('the self-check')
{
  const ok = prefixSelfCheck(BASE)
  check('a registry on the full prefix keeps the signals on', ok.active === true && ok.checked === 2)
  const bad = addr('b2' + '0'.repeat(10) + '1'.repeat(28))
  const off = prefixSelfCheck([...BASE, cb(bad, 'AMZNc', 'Amazon')])
  check('one Coinbase address without the full prefix turns them off and says which', off.active === false && off.reason === 'registry_address_without_full_prefix' && off.without_prefix.join() === bad)
  const r = resemblances({ address: addr('b2' + '0'.repeat(6) + 'f'.repeat(32)) }, [...BASE, cb(bad, 'AMZNc', 'Amazon')])
  check('with the self-check off no prefix signal fires, and the caller sees why', r.hits.length === 0 && r.prefix_check.active === false && r.prefix_check.reason === 'registry_address_without_full_prefix')
  check('an empty Base registry turns them off', prefixSelfCheck([], 'base').active === false && prefixSelfCheck([], 'base').reason === 'empty_registry')
  check('on Robinhood the check is not applicable', prefixSelfCheck(RH).reason === 'not_applicable')
}

console.log('address_lookalike')
{
  check('Robinhood compares the first 6 and the last 4; Base the last 6', LOOKALIKE_RULES.robinhood.head === 6 && LOOKALIKE_RULES.robinhood.tail === 4 && LOOKALIKE_RULES.base.head === 0 && LOOKALIKE_RULES.base.tail === 6)
  check('Robinhood: one changed character in the middle is caught', addressLookalike(flip(RH1, 20), RH)?.address === RH1)
  check('Robinhood: a whole different middle with the same head and tail is caught', kinds(resemblances({ address: addr('abcdef' + '2'.repeat(30) + '9876') }, RH)).join() === 'address_lookalike')
  check('Robinhood: a different head is not a lookalike', addressLookalike(addr('abcdee' + '2'.repeat(30) + '9876'), RH) === null)
  check('Robinhood: a different tail is not a lookalike', addressLookalike(addr('abcdef' + '2'.repeat(30) + '9875'), RH) === null)
  check('Robinhood: the tail alone is not enough', addressLookalike(addr('000000' + '2'.repeat(30) + '9876'), RH) === null)
  check('Base: one changed character in the middle is caught', addressLookalike(flip(CB1, 20), BASE)?.address === CB1)
  const t = resemblances({ address: addr('de'.repeat(17) + '33cc44'), symbol: 'PEPE' }, BASE)
  check('Base: the same last 6 hex without the shared head is caught, and names the listed token', kinds(t).join() === 'address_lookalike' && t.hits[0].registry_address === CB1 && t.hits[0].registry_symbol === 'NVDAc')
  check('Base: a different last character is not a lookalike', addressLookalike(addr('de'.repeat(17) + '33cc45'), BASE) === null)
  check('Base: matching only the last 5 is not a lookalike', addressLookalike(addr('de'.repeat(17) + '43cc44'), BASE) === null)
}

console.log('name_and_symbol: both the name and the symbol are the listed stock\'s own (08.12)')
{
  const RHR = [{ issuer: 'robinhood', address: addr('d0'.repeat(20)), symbol: 'NVDA', name: 'NVIDIA • Robinhood Token' }, { issuer: 'robinhood', address: addr('d1'.repeat(20)), symbol: 'F', name: 'Ford Motor • Robinhood Token' }]
  const CBR = [{ issuer: 'coinbase', address: addr('b2' + '0'.repeat(30) + 'ab'.repeat(4)), symbol: 'NVDAc', name: 'NVIDIA Corporation' }]
  const X = addr('ee'.repeat(20))
  const kind = (symbol, name, reg = RHR) => resemblance({ address: X, symbol, name }, reg)?.kind ?? null
  check('"NVDA"/NVDA, both fields the ticker: name_and_symbol', kind('NVDA', 'NVDA') === 'name_and_symbol')
  check('...case and spacing aside ("nvda "/nvda)', kind('nvda', ' nvda ') === 'name_and_symbol')
  check('...the company name as the symbol too ("nvda"/NVIDIA); "NVIDIA"/NVIDIA is registry_name first', kind('NVIDIA', 'nvda') === 'name_and_symbol' && kind('NVIDIA', 'NVIDIA') === 'registry_name')
  check('...on Coinbase\'s list, by the ticker behind NVDAc', kind('NVDA', 'NVDA', CBR) === 'name_and_symbol')
  check('...a Cyrillic A drawn as the Latin one is the same copy', kind('NVDA', 'NVD\u0410') === 'name_and_symbol' && shownAscii('NVD\u0410') === 'nvda')
  check('a name of its own with the ticker as symbol stays a borrowed ticker', kind('NVDA', 'NVDA Dog') === 'ticker' && kind('NVDA', 'Pepe') === 'ticker')
  check('the ticker as name with a symbol of its own is nothing', kind('PEPE', 'NVDA') === null)
  check('a name in another script is not taken for the ticker', kind('NVDA', '英伟达') === 'ticker')
  check('...nor one that adds a letter outside ASCII to the ticker ("NVDA" + a CJK letter)', kind('NVDA', 'NVDA英') === 'ticker')
  check('...while lower-case Greek and Cyrillic look-alikes read as Latin (alpha, ka)', kind('NVDA', 'nvd\u03B1') === 'name_and_symbol' && shownAscii('N\u043ADA') === 'nkda')
  check('a one-letter ticker in both fields stays a word ("F"/F)', kind('F', 'F') === 'ticker')
  check('both fields must name the SAME stock', kind('F', 'NVDA') === 'ticker')
  check('the issuer\'s own token is never a look-alike', resemblance({ address: RHR[0].address, symbol: 'NVDA', name: 'NVDA' }, RHR) === null)
  check('it ranks below registry_name and above the bare ticker, and is not a never-impostor kind', RESEMBLANCE_KINDS.indexOf('registry_name') < RESEMBLANCE_KINDS.indexOf('name_and_symbol') && RESEMBLANCE_KINDS.indexOf('name_and_symbol') < RESEMBLANCE_KINDS.indexOf('ticker') && !NEVER_IMPOSTOR_KINDS.includes('name_and_symbol'))
}

console.log('name_and_symbol: a name that is only a word-like ticker is a memecoin, not a claim (pre-merge audit, 08.12)')
{
  const R = [['COIN', 'Coinbase Global'], ['BULL', 'Webull Corp'], ['HOOD', 'Robinhood Markets'], ['META', 'Meta Platforms'], ['GME', 'GameStop Corp.'], ['F', 'Ford Motor'], ['NVDA', 'NVIDIA']]
    .map(([t, n], i) => ({ issuer: 'robinhood', address: addr((10 + i).toString(16).padStart(2, '0').repeat(20)), symbol: t, name: `${n} • Robinhood Token` }))
  const X = addr('ef'.repeat(20))
  const kind = (symbol, name) => resemblance({ address: X, symbol, name }, R)?.kind ?? null
  for (const [sym, name] of [['COIN', 'Coin'], ['BULL', 'Bull'], ['HOOD', 'Hood'], ['META', 'Meta'], ['GME', 'GME'], ['F', 'F'], ['coin', 'COIN'], ['Meta', 'META']]) {
    check(`"${name}"/${sym} stays a borrowed ticker, never published`, kind(sym, name) === 'ticker', kind(sym, name))
  }
  check('a distinctive ticker in both fields is still a look-alike ("NVDA"/NVDA)', kind('NVDA', 'NVDA') === 'name_and_symbol')
  check('the company name with the word-like ticker still claims the share ("Meta Platforms"/META, "GameStop"/GME)', kind('META', 'Meta Platforms') === 'registry_name' && kind('GME', 'GameStop') === 'registry_name')
  check('distinctiveTicker: 4+ characters and not a word', distinctiveTicker('NVDA') && distinctiveTicker('TSLA') && !distinctiveTicker('COIN') && !distinctiveTicker('Hood') && !distinctiveTicker('GME') && !distinctiveTicker('F') && !distinctiveTicker(''))
  // Post-deploy audit, 09.12: the list checked against both registries' 4+ tickers, and the words a listing could become.
  check('listed tickers that are words, names or a stablecoin are not distinctive (USDE, SATS, YETI, LULU, ONTO, SERV)', ['USDE', 'SATS', 'YETI', 'LULU', 'ONTO', 'SERV', 'SOFI', 'MARA'].every((t) => !distinctiveTicker(t)))
  check('words a listing could become are not distinctive (SPOT, BARK, GRAB, ALLY), nor a coin ticker (LINK, USDC)', ['SPOT', 'BARK', 'GRAB', 'ALLY', 'LINK', 'USDC'].every((t) => !distinctiveTicker(t)))
  {
    const S = [['SPOT', 'Spotify Technology'], ['NVDA', 'NVIDIA']].map(([t, n], i) => ({ issuer: 'robinhood', address: addr((40 + i).toString(16).padStart(2, '0').repeat(20)), symbol: t, name: `${n} • Robinhood Token` }))
    const k = (symbol, name) => resemblance({ address: X, symbol, name }, S)?.kind ?? null
    check('"Spot"/SPOT stays a borrowed ticker once SPOT is listed; "Spotify"/SPOT still claims the share', k('SPOT', 'Spot') === 'ticker' && k('SPOT', 'Spotify Technology') === 'registry_name', `${k('SPOT', 'Spot')} ${k('SPOT', 'Spotify Technology')}`)
  }
  check('every word-like ticker on the list is lower-case letters and digits, 4+ long', [...COMMON_WORD_TICKERS].every((w) => /^[a-z0-9]{4,}$/.test(w)))
}

console.log('an ordinary word as name and symbol, equal to the ticker, is a borrowed ticker (v5, 24.12)')
{
  const CBW = [['ROOTc', 'Root, Inc.'], ['SNAPc', 'Snap Inc.'], ['VALEc', 'Vale S.A.'], ['ECHOc', 'EchoStar Corporation'], ['COMPc', 'Compass, Inc.'], ['AVGOc', 'Broadcom Inc.'], ['NVDAc', 'NVIDIA Corporation']]
    .map(([symbol, name], i) => cb(addr('b2' + '0'.repeat(20) + (0x60 + i).toString(16).repeat(9)), symbol, name))
  const X = addr('e7'.repeat(20))
  // An address that starts like Coinbase's own (/verify's issuer_like_address), outside the list.
  const LIKE = addr('b2' + '0'.repeat(20) + 'cc69c9e0a59c1037d3')
  const kind = (symbol, name, address = X) => resemblance({ address, symbol, name }, CBW)?.kind ?? null
  // The owner's table (site audit task, PR 2, 24.12).
  for (const [symbol, name, want] of [['ROOT', 'Root', 'ticker'], ['SNAP', 'Snap', 'ticker'], ['VALE', 'Vale', 'ticker'], ['ECHO', 'ECHO', 'ticker'],
    ['COMP', 'compass', 'registry_name'], ['AVGO', 'Broadcom Inc', 'registry_name'], ['NVDA', 'NVDA', 'name_and_symbol'], ['ROOTc', 'Root', 'registry_symbol']]) {
    check(`${symbol} / ${name}: ${want}`, kind(symbol, name) === want, kind(symbol, name))
  }
  check('"Root"/ROOT is caught by neither registry_name nor name_and_symbol', kinds(resemblances({ address: X, symbol: 'ROOT', name: 'Root' }, CBW, { chain: 'base' })).filter((k) => STRONG_RESEMBLANCE_KINDS.includes(k)).length === 0)
  check('isWordTicker: one ordinary word as both fields, equal to the ticker', isWordTicker('ROOT', 'root', 'ROOT') && isWordTicker('Snap', 'snap', 'SNAP') && !isWordTicker('COMP', 'compass', 'COMP') && !isWordTicker('NVDA', 'nvda', 'NVDA') && !isWordTicker('ROOTc', 'root', 'ROOT') && !isWordTicker('', '', ''))
  check('echo is on the word list', COMMON_WORD_TICKERS.has('echo') && !distinctiveTicker('ECHO'))
  // Review of #770: the name is compared AS WRITTEN, never with its corporate ending dropped.
  check('"Root, Inc."/ROOT still claims Root, Inc.', kind('ROOT', 'Root, Inc.') === 'registry_name', kind('ROOT', 'Root, Inc.'))
  check('"Snap Inc."/SNAP still claims Snap Inc.', kind('SNAP', 'Snap Inc.') === 'registry_name', kind('SNAP', 'Snap Inc.'))
  check('isWordTicker reads the name as written', !isWordTicker('ROOT', 'Root, Inc.', 'ROOT') && !isWordTicker('SNAP', 'Snap Inc.', 'SNAP'))
  // A confusable copy fails closed: a Cyrillic O (U+041E) in the name or the symbol keeps the case.
  check('a name "ROOT" written with Cyrillic O, U+041E and the symbol ROOT stays a case', STRONG_RESEMBLANCE_KINDS.includes(kind('ROOT', 'R\u041E\u041ET')), kind('ROOT', 'R\u041E\u041ET'))
  check('...and so does the symbol "ROOT" written with Cyrillic O, the name Root', STRONG_RESEMBLANCE_KINDS.includes(kind('R\u041E\u041ET', 'Root')), kind('R\u041E\u041ET', 'Root'))
  check('...and a symbol that adds a Cyrillic letter to the word ("ROOT" + U+0439) is not read as the bare word', STRONG_RESEMBLANCE_KINDS.includes(kind('ROOT\u0439', 'Root')), kind('ROOT\u0439', 'Root'))
  check('...isWordTicker fails closed on a letter outside ASCII', !isWordTicker('ROOT', 'R\u041E\u041ET', 'ROOT') && !isWordTicker('R\u041E\u041ET', 'Root', 'ROOT'))
  // Owner, 24.12: brand words stay published.
  {
    const RHB = [['UBER', 'Uber'], ['YETI', 'Yeti'], ['DAVE', 'Dave'], ['SNAP', 'Snap']].map(([t, n], i) => ({ issuer: 'robinhood', address: addr((0x70 + i).toString(16).repeat(20)), symbol: t, name: `${n} \u2022 Robinhood Token` }))
    const k = (symbol, name) => resemblance({ address: X, symbol, name }, RHB)?.kind ?? null
    check('brand words stay published: "Uber"/UBER, "Yeti"/YETI, "Dave"/DAVE', k('UBER', 'Uber') === 'registry_name' && k('YETI', 'Yeti') === 'registry_name' && k('DAVE', 'Dave') === 'registry_name', [k('UBER', 'Uber'), k('YETI', 'Yeti'), k('DAVE', 'Dave')].join())
    check('...while a plain word on the same list closes ("Snap"/SNAP)', k('SNAP', 'Snap') === 'ticker')
    check('the brand set is uber, yeti and dave, each on the word list', [...BRAND_WORD_TICKERS].sort().join() === 'dave,uber,yeti' && [...BRAND_WORD_TICKERS].every((w) => COMMON_WORD_TICKERS.has(w)) && !isWordTicker('UBER', 'Uber', 'UBER'))
    // startsLikeIssuer is read on any chain (documented): a Robinhood-chain token ground to Coinbase's start keeps its case.
    check('startsLikeIssuer holds on any chain: "Snap"/SNAP on Robinhood Chain at the issuer-like start stays a case', resemblance({ address: LIKE, symbol: 'SNAP', name: 'Snap' }, RHB)?.kind === 'registry_name')
  }
  // Coordinator correction, 24.12: the ECHO look-alike on Base sits on an address that copies the issuer's start.
  check('ECHO/ECHO on an issuer-like address stays name_and_symbol', kind('ECHO', 'ECHO', LIKE) === 'name_and_symbol', kind('ECHO', 'ECHO', LIKE))
  check('...ECHO/ECHO on an ordinary address is a borrowed ticker', kind('ECHO', 'ECHO') === 'ticker')
  check('...and "Root"/ROOT on an issuer-like address stays a case', kind('ROOT', 'Root', LIKE) === 'registry_name', kind('ROOT', 'Root', LIKE))
  check('startsLikeIssuer is the start /verify calls issuer_like_address', startsLikeIssuer(LIKE) && !startsLikeIssuer(X) && !startsLikeIssuer(addr('b2' + '0'.repeat(19) + '1'.repeat(19))) && !startsLikeIssuer(null) &&
    '0x' + VANITY_HEAD + '0'.repeat(FULL_PREFIX_ZEROS) === ISSUER_ADDRESS_PREFIX.base)
}

console.log('every surface publishes the same strong kinds')
{
  const same = (a) => [...a].join() === STRONG_RESEMBLANCE_KINDS.join()
  check('/verify, the denylist, the impostor list and the report all use STRONG_RESEMBLANCE_KINDS', same(IMPOSTOR_KINDS) && same(DENYLIST_KINDS) && same(LIST_KINDS) && same(REPORT_KINDS), [IMPOSTOR_KINDS, DENYLIST_KINDS, LIST_KINDS, REPORT_KINDS].map((k) => k.join('|')).join(' / '))
  check('the strong kinds are every resemblance kind but the bare ticker', same(RESEMBLANCE_KINDS.filter((k) => !NEVER_IMPOSTOR_KINDS.includes(k))))
  const skill = fs.readFileSync(new URL('../../../packages/bankr-skill/proof-of-stock/scripts/check.mjs', import.meta.url), 'utf8')
  const page = fs.readFileSync(new URL('../../../apps/stocks-web/app.js', import.meta.url), 'utf8')
  check('the Bankr skill and the page script know every strong kind', STRONG_RESEMBLANCE_KINDS.every((k) => skill.includes(`'${k}'`) && page.includes(`'${k}'`)))
  // The four surfaces import the one list, never a copy that a new kind could miss (post-deploy audit, 09.12).
  check('/verify, the denylist, the impostor list and the report hold the one list itself, not a copy', [IMPOSTOR_KINDS, DENYLIST_KINDS, LIST_KINDS, REPORT_KINDS].every((k) => k === STRONG_RESEMBLANCE_KINDS))
  // The Bankr skill ships alone, so its copy is held equal here: exactly the strong kinds, no more, no fewer.
  const skillLine = (skill.match(/^const STRONG = new Set\(\[(.*)\]\)\s*$/m) || [])[1] || ''
  const skillKinds = [...skillLine.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
  check('the Bankr skill copy is exactly the strong kinds', skillKinds.length > 0 && [...skillKinds].sort().join() === [...STRONG_RESEMBLANCE_KINDS].sort().join(), skillLine)
  // The page's own verdict line (render(): `const strong = ...`) must name each strong kind and nothing else: the string
  // somewhere else in the file (the board's labels) does not make the page call a look-alike one (pre-merge audit, 08.12).
  const strongLine = (page.match(/^\s*const strong = r && \((.*)\)\s*$/m) || [])[1] || ''
  const named = [...strongLine.matchAll(/r\.kind === '([a-z_]+)'/g)].map((m) => m[1])
  check('render() in the page script: its strong set is exactly the strong kinds', named.length > 0 && [...named].sort().join() === [...STRONG_RESEMBLANCE_KINDS].sort().join(), strongLine)
  const schema = JSON.parse(fs.readFileSync(new URL('../../../docs/reference/passport.schema.json', import.meta.url), 'utf8'))
  check('the passport schema names every resemblance kind', JSON.stringify(schema).includes(JSON.stringify(RESEMBLANCE_KINDS)))
}

console.log('the forms kept per registry record (speed, 10.12) never differ from fresh ones')
{
  const rec = { address: '0x' + 'ab'.repeat(20), symbol: 'TSLA', name: 'Tesla • Robinhood Token', issuer: 'robinhood' }
  const reg = [rec]
  const tok = { address: '0x' + 'cd'.repeat(20), symbol: 'TSLAx', name: 'Tesla' }
  check('a record is read as before', registryCompany(rec) === 'tesla' && resemblance(tok, reg)?.kind === 'registry_name')
  rec.name = 'Rivian Automotive, Inc. • Robinhood Token'
  check('a record whose name changed is read again, not from the kept form', registryCompany(rec) === 'rivian automotive' && resemblance(tok, reg) === null)
  rec.symbol = 'tslax'
  check('...and one whose symbol changed too', resemblance({ address: tok.address, symbol: 'TSLAX', name: 'x' }, reg)?.kind === 'ticker')
  check('a record that is not an object is read as empty, as before', registryCompany(null) === '' && registryCompany(undefined) === '')
  // The same answers, token by token, from the kept forms and from fresh copies of every record (nothing kept).
  const recs = [{ address: '0x' + '11'.repeat(20), symbol: 'NVDAc', name: 'NVIDIA Corporation', issuer: 'coinbase' },
    { address: '0x' + '22'.repeat(20), symbol: 'MCD', name: "McDonald's • Robinhood Token", issuer: 'robinhood' }]
  const toks = [['NVDAc', 'x'], ['NVDA', 'NVIDIA'], ['mcd', "McDonald's"], ['MCD', 'Anything Robinhood Token'], ['nvda', 'moon'], ['', ''], ['PEPE', 'Pepe']]
    .map(([symbol, name], i) => ({ address: '0x' + (i + 50).toString(16).padStart(40, '0'), symbol, name }))
  const warm = toks.map((t) => JSON.stringify(resemblances(t, recs, { chain: 'robinhood' })))
  const fresh = toks.map((t) => JSON.stringify(resemblances(t, recs.map((r) => ({ ...r })), { chain: 'robinhood' })))
  check('every answer from the kept forms equals the answer from fresh records', warm.join() === fresh.join())
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
