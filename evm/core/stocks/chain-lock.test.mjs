// evm/core/stocks/chain-lock.test.mjs: the consistency lock. It only takes a "listed" away; every doubt holds.
//
// Run: node evm/core/stocks/chain-lock.test.mjs
import { lockOf, lockDue, LOCK_FRESH_MS, LOCK_REREAD_MS, LOCK_RETRY_MS } from './chain-lock.mjs'
import { heldError, CHAIN_LOCK_REASONS, HOLD_REASONS, OWN_SENTENCE_REASONS } from './listing-hold.mjs'
import { isAnswerCode } from './answer-codes.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const NOW = Date.parse('2026-12-01T12:00:00Z')
const record = { symbol: 'EXAx' }
const good = { at: NOW, exists: true, symbol: 'EXAx' }
const lock = (reading, r = record, now = NOW) => lockOf({ record: r, reading, now })

console.log('the lock')
check('a contract there with the list\'s symbol: nothing held', lock(good) === null)
check('never read: held as unread', lock(null) === 'chain_unread' && lock(undefined) === 'chain_unread')
check('a reading too old to stand is unread', lock(good, record, NOW + LOCK_FRESH_MS) === null && lock(good, record, NOW + LOCK_FRESH_MS + 1) === 'chain_unread')
check('no contract at the address: a mismatch', lock({ ...good, exists: false }) === 'chain_mismatch')
check('another symbol: a mismatch, letter case included', lock({ ...good, symbol: 'OTHx' }) === 'chain_mismatch' && lock({ ...good, symbol: 'exax' }) === 'chain_mismatch' && lock({ ...good, symbol: 'EXAx ' }) === 'chain_mismatch')
check('a symbol that could not be read: unread, never a match', lock({ ...good, symbol: null }) === 'chain_unread' && lock({ ...good, symbol: '' }) === 'chain_unread')
check('a list that gives no symbol: unread, never a match', lock(good, { symbol: null }) === 'chain_unread' && lock({ ...good, symbol: '' }, { symbol: '' }) === 'chain_unread' && lock(good, null) === 'chain_unread')
check('a clock or a time that is no number holds', lock({ ...good, at: NaN }) === 'chain_unread' && lock(good, record, NaN) === 'chain_unread')

console.log('the issuer\'s own wallets, where the chain asks for them')
{
  const wallets = (at = NOW, ...own) => ({ at, has: (a) => own.includes(a) }), mint = { ...good, mintAuthority: 'K1' }
  const ask = (w, r = mint, now = NOW, rec = record) => lockOf({ record: rec, reading: r, now, wallets: w })
  check('a mint authority the issuer publishes: nothing held', ask(wallets(NOW, 'K0', 'K1')) === null)
  check('one it does not publish, none at all, or none read: held', [mint, { ...good, mintAuthority: null }, good].every((r) => ask(wallets(NOW, 'K0'), r) === 'mint_authority_mismatch') && ask(wallets(NOW, 'k1')) === 'mint_authority_mismatch')
  check('the wallets never read, or too long ago: held as unread', ask(null) === 'issuer_wallets_unread' && ask(wallets(NOW - LOCK_FRESH_MS, 'K1')) === null && ask(wallets(NOW - LOCK_FRESH_MS - 1, 'K1')) === 'issuer_wallets_unread' && ask(wallets(NaN, 'K1')) === 'issuer_wallets_unread')
  check('the right authority lets no wrong token through', ask(wallets(NOW, 'K1'), { ...mint, symbol: 'OTHx' }) === 'chain_mismatch' && ask(wallets(NOW, 'K1'), { ...mint, exists: false }) === 'chain_mismatch' && ask(wallets(NOW, 'K1'), null) === 'chain_unread')
  check('a chain that asks for none holds nothing for want of them', lockOf({ record, reading: good, now: NOW }) === null)
}

console.log('when a contract is read again')
const due = (reading, triedAt, now) => lockDue({ record, reading, triedAt, now })
check('never tried: now', due(null, null, NOW))
check('a good reading: once it is old, well before it stops counting', !due(good, NOW, NOW + LOCK_REREAD_MS - 1) && due(good, NOW, NOW + LOCK_REREAD_MS) && LOCK_REREAD_MS < LOCK_FRESH_MS)
check('one that holds the listing, or a failed try: after the retry wait', !due(null, NOW, NOW + LOCK_RETRY_MS - 1) && due(null, NOW, NOW + LOCK_RETRY_MS) && due({ ...good, symbol: 'OTHx' }, NOW, NOW + LOCK_RETRY_MS))
check('a failed re-read of a good one is tried again after the retry wait, not half a day later', due(good, NOW + LOCK_REREAD_MS, NOW + LOCK_REREAD_MS + LOCK_RETRY_MS))

check('a chain cheap to read may read sooner', lockDue({ record, reading: good, triedAt: NOW, now: NOW + 30 * 60e3, rereadMs: 30 * 60e3 }) && !lockDue({ record, reading: good, triedAt: NOW, now: NOW + 30 * 60e3 - 1, rereadMs: 30 * 60e3 }))

console.log('its sentences')
check('every reason has its own sentence: no verdict, and never the factory\'s', CHAIN_LOCK_REASONS.join() === 'chain_unread,chain_mismatch,mint_authority_mismatch,issuer_wallets_unread' && new Set(CHAIN_LOCK_REASONS.map(heldError)).size === 4 && CHAIN_LOCK_REASONS.every((r) => /^no verdict/.test(heldError(r)) && heldError(r) !== heldError('factory_conflict') && OWN_SENTENCE_REASONS.includes(r)))
check('they are not the new-listing hold\'s reasons', CHAIN_LOCK_REASONS.every((r) => !HOLD_REASONS.includes(r)))
check('the answer code of a held address is one of the closed list', isAnswerCode('cannot_tell'))

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
