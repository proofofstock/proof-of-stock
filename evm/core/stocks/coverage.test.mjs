// evm/core/stocks/coverage.test.mjs: the sentence a not-listed answer carries (evm/core/stocks/coverage.mjs). Synthetic only.
//
// Run: node evm/core/stocks/coverage.test.mjs
import { coverageNote, coverageFields, issuersOf } from './coverage.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}

check('the issuers come from registries_checked, once each, in order', issuersOf(['coinbase:base', 'dinari:base', 'coinbase:base']).join() === 'coinbase,dinari')
check('nothing read, nothing named', issuersOf(null).length === 0 && issuersOf([]).length === 0)
const base = coverageFields({ chain: 'base', registriesChecked: ['coinbase:base', 'dinari:base'], listed: false })
check('Base, both lists read: the sentence names exactly those lists, and that it is not "fake"', base.coverage_note === 'Not on the issuer lists we check for Base (Coinbase, Dinari). A token from another issuer is not covered; this alone does not mean it is fake.', base.coverage_note)
check('...and checked_issuers is the same list', base.checked_issuers.join() === 'coinbase,dinari')
const rh = coverageFields({ chain: 'robinhood', registriesChecked: ['robinhood:robinhood', 'ondo:robinhood'], listed: false })
check('Robinhood Chain: its own lists and its own name', rh.coverage_note.startsWith('Not on the issuer lists we check for Robinhood Chain (Robinhood, Ondo).'), rh.coverage_note)
const only = coverageFields({ chain: 'base', registriesChecked: ['coinbase:base'], listed: false })
check('a list not read is not named as checked: Coinbase alone', /\(Coinbase\)\./.test(only.coverage_note) && !/Dinari/.test(only.coverage_note), only.coverage_note)
const unread = coverageFields({ chain: 'base', registriesChecked: ['coinbase:base'], unread: ['dinari:base'], listed: false })
check('an unread co-issuer list is no verdict, named, with no "not on the lists" and no "not fake" claim', /^No verdict: the Dinari list on Base was not read lately and may name this address\.$/.test(unread.coverage_note) && !/Not on the issuer lists|does not mean it is fake/.test(unread.coverage_note), unread.coverage_note)
// A (outside review of #510): nothing read, so nothing is claimed, and never an empty "()".
const none = coverageFields({ chain: 'base', registriesChecked: [], listed: false })
check('A: no list read at all: no verdict, no coverage claim, never an empty "()"', /^No verdict: no issuer list was read/.test(none.coverage_note) && !/\(\)|Not on the issuer lists/.test(none.coverage_note) && none.checked_issuers.length === 0, none.coverage_note)
check('A: an unknown outcome (listed null) is no verdict whatever lists were named', /^No verdict/.test(coverageFields({ chain: 'base', registriesChecked: ['coinbase:base'], listed: null }).coverage_note))
// B: the list's last read failed, the answer is from its last good copy: it does not confirm absence.
const stale = coverageFields({ chain: 'base', registriesChecked: ['coinbase:base', 'dinari:base'], stale: true, listed: false })
check('B: a failed latest read is no verdict, never "Not on the issuer lists"', /^No verdict: the latest read of the issuer list for Base failed/.test(stale.coverage_note) && !/Not on the issuer lists|does not mean it is fake/.test(stale.coverage_note), stale.coverage_note)
check('B: ...even for a look-alike', /^No verdict/.test(coverageFields({ chain: 'base', registriesChecked: ['coinbase:base'], stale: true, listed: false, imitatesSymbol: 'NVDAc' }).coverage_note))
const copy = coverageFields({ chain: 'base', registriesChecked: ['coinbase:base', 'dinari:base'], listed: false, imitatesSymbol: 'NVDAc' })
check('a look-alike stays its own case: it copies X, and is not the issuer\'s X (readable when the copy has the same symbol)', / It copies NVDAc's symbol or name, but it is not the issuer's NVDAc\.$/.test(copy.coverage_note) && !/does not mean it is fake/.test(copy.coverage_note), copy.coverage_note)
const naming = coverageFields({ chain: 'base', registriesChecked: ['coinbase:base'], listed: false, imitatesSymbol: null })
check('a copy of the issuer\'s naming with no symbol says so without a symbol', / It copies the way an issuer names its tokens, but it is not an issuer's token\.$/.test(naming.coverage_note), naming.coverage_note)
const listed = coverageFields({ chain: 'base', registriesChecked: ['coinbase:base'], listed: true })
check('a listed answer carries checked_issuers and no coverage_note', listed.checked_issuers.join() === 'coinbase' && !('coverage_note' in listed))
check('the note is built from the lists, never a fixed text: a new issuer appears in it', coverageNote({ chain: 'base', issuers: ['coinbase', 'dinari', 'xyz'] }).includes('(Coinbase, Dinari, xyz)'))

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
