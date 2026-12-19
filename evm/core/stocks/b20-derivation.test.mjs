// evm/core/stocks/b20-derivation.test.mjs: the pins, the salt table and the `base_precompile` field, pure. The served
// routes are apps/b20-derivation-web.test.mjs.
//
// Run: node evm/core/stocks/b20-derivation.test.mjs
import fs from 'node:fs'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { B20_FACTORY, VARIANT_ASSET, ISSUER_FACTORY, SEL_DERIVE, DERIVATION_STATES, DERIVATION_REASONS, DERIVATION_STALE_S, DISAGREE_REASON, deriveCalldata, deriveCalls, decodeDerivation, addressOf, boolWord, validSalts, pinnedSalts, precompileFact, disagrees, eventSaltsOf } from './b20-derivation.mjs'
import { MIRRORS } from '../../../scripts/stocks/issuer-mirror.mjs'
import { PINS } from '../../guard/scripts/live-check.mjs'
import { STALE_S } from './b20.mjs'
import { heldError, OWN_SENTENCE_REASONS } from './listing-hold.mjs'
import { ISSUER_ADDRESS_PREFIX } from './verify.mjs'
import { CONTRADICTED } from './check-before-buy.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const sel = (sig) => Buffer.from(keccak_256(Buffer.from(sig))).toString('hex').slice(0, 8)
const w = (n) => BigInt(n).toString(16).padStart(64, '0')

console.log('the pins')
check('the precompile is the guard\'s B20 factory pin (docs.base.org constants)', B20_FACTORY === PINS.b20Factory)
check('the factory is the issuer mirror\'s Coinbase factory, and the guard\'s', ISSUER_FACTORY === MIRRORS.base.factory && ISSUER_FACTORY === PINS.cbFactory)
check('getB20Address and isB20Initialized selectors recompute from their signatures', SEL_DERIVE.getB20Address === sel('getB20Address(uint8,address,bytes32)') && SEL_DERIVE.isB20Initialized === sel('isB20Initialized(address)'))
check('isB20 (the prefix-only call) is never asked', !Object.values(SEL_DERIVE).includes(sel('isB20(address)')))
check('ASSET is variant 0', VARIANT_ASSET === 0)
check('the stale limit is the B20 reader\'s', DERIVATION_STALE_S === STALE_S)
check('getB20Address calldata: selector, variant, factory, salt', deriveCalldata.getB20Address(82) === '0x8c30260f' + w(0) + w(ISSUER_FACTORY) + w(82))

console.log('decoding')
check('an address word with zero top bytes decodes; a dirty one does not', addressOf({ success: true, data: '0x' + w('0xb2' + '11'.repeat(19)) }) === '0xb2' + '11'.repeat(19) && addressOf({ success: true, data: '0x' + 'f'.repeat(64) }) === null)
check('a failed call or a short answer is null', addressOf({ success: false, data: '0x' + w(1) }) === null && boolWord({ success: true, data: '0x01' }) === null)
check('a bool is exactly 0 or 1', boolWord({ success: true, data: '0x' + w(1) }) === true && boolWord({ success: true, data: '0x' + w(0) }) === false && boolWord({ success: true, data: '0x' + w(2) }) === null)

console.log('the salt table')
const T = JSON.parse(fs.readFileSync(new URL('./b20-salts.json', import.meta.url), 'utf8'))
let salts = null
try { salts = validSalts(T) } catch (e) { check('the pinned table holds', false, e.message) }
check('the pinned table holds, and is not empty', salts && salts.size > 0)
check('pinnedSalts reads the same table', pinnedSalts().size === (salts ? salts.size : -1))
check('its keys are sorted, so a rebuild is a readable diff', JSON.stringify(Object.keys(T.salts)) === JSON.stringify(Object.keys(T.salts).slice().sort()))
const bad = (patch) => { try { validSalts({ ...T, ...patch }); return false } catch (_) { return true } }
check('another precompile, variant or factory is refused', bad({ precompile: '0x' + '00'.repeat(20) }) && bad({ variant: 1 }) && bad({ issuer_factory: MIRRORS.robinhood.factory }))
const PX = (n) => ISSUER_ADDRESS_PREFIX.base + n.toString(16).padStart(42 - ISSUER_ADDRESS_PREFIX.base.length, '0')
check('a good table of two passes; a key without Coinbase\'s pinned prefix (0xb2 alone is not enough), a negative or fractional salt, one salt twice: refused', !bad({ salts: { [PX(1)]: 3, [PX(2)]: 4 } }) && bad({ salts: { ['0x' + 'aa'.repeat(20)]: 1 } }) && bad({ salts: { ['0xb2' + 'ff'.repeat(19)]: 1 } }) && bad({ salts: { [PX(1)]: -1 } }) && bad({ salts: { [PX(1)]: 1.5 } }) && bad({ salts: { [PX(1)]: 3, [PX(2)]: 3 } }))

console.log('the reads')
const A = '0xb2' + '00'.repeat(18) + '01', Bx = '0xb2' + '00'.repeat(18) + '02', C = '0xb2' + '00'.repeat(18) + '03'
const S = new Map([[A, 7], [Bx, 8]])
const { calls, layout } = deriveCalls([A, Bx, C, 'nope'], S)
check('a token with a salt: two calls; without: isB20Initialized only; a bad address: none', calls.length === 5 && layout.length === 3 && layout[2].derive === null && calls.every((c) => c.to === B20_FACTORY))
const res = [{ success: true, data: '0x' + w(1) }, { success: true, data: '0x' + w(A) }, { success: true, data: '0x' + w(1) }, { success: true, data: '0x' + w(C) }, { success: false, data: '0x' }]
const dec = decodeDerivation(res, layout)
check('decoded per token: derived address, initialized, salt', dec[A].derived === A && dec[A].initialized === true && dec[A].salt === 7 && dec[Bx].derived === C && dec[C].salt === null && dec[C].initialized === null)

console.log('the field')
const NOW = Date.parse('2026-12-18T12:00:00Z')
const reading = (tokens, extra = {}) => ({ block: 100, block_hash: '0x' + 'ab'.repeat(32), read_at: NOW - 60e3, error: null, source_state: null, tokens, ...extra })
const f = (address, rd, o = {}) => precompileFact({ chain: 'base', address, onIssuerList: true, reading: rd, now: NOW, ...o })
const agree = f(A, reading({ [A]: { salt: 7, derived: A, initialized: true } }))
check('agree: created_by_issuer_factory true, the factory and the block named', agree.state === 'agree' && agree.created_by_issuer_factory === true && agree.block === 100 && agree.factory === ISSUER_FACTORY && /Created by Coinbase's factory at 0x4ba3…534d/.test(agree.says) && /block 100/.test(agree.says))
check('...and it never says Base confirms the issuer', !/confirm|verified|genuine/i.test(JSON.stringify(agree)))
const dis = f(Bx, reading({ [Bx]: { salt: 8, derived: C, initialized: true } }))
check('another address for that salt: sources_disagree, created_by_issuer_factory false', dis.state === DISAGREE_REASON && dis.created_by_issuer_factory === false && disagrees(dis))
const noInit = f(A, reading({ [A]: { salt: 7, derived: A, initialized: false } }))
check('the right address but no B20 stub there: sources_disagree', noInit.state === DISAGREE_REASON && disagrees(noInit))
const salt = f(C, reading({ [C]: { salt: null, derived: null, initialized: true } }))
check('no salt pinned: salt_unknown, which never disagrees', salt.state === 'salt_unknown' && salt.created_by_issuer_factory === null && !disagrees(salt) && /says nothing against it/.test(salt.says))
for (const [name, rd, reason] of [['no reading yet', null, 'not_read_yet'], ['a failed read', reading(null, { error: 'read_failed' }), 'read_failed'], ['one RPC', reading(null, { source_state: 'single_source' }), 'single_source'], ['two RPCs that disagree', reading(null, { source_state: 'rpc_disagree' }), 'rpc_disagree'], ['a stale reading', reading({ [Bx]: { salt: 8, derived: C, initialized: true } }, { read_at: NOW - (DERIVATION_STALE_S + 1) * 1000 }), 'stale'], ['a reading past its monotonic expiry', reading({ [Bx]: { salt: 8, derived: C, initialized: true } }, { expires_mono: 5 }), 'stale'], ['an undecodable answer', reading({ [Bx]: { salt: 8, derived: null, initialized: true } }), 'bad_answer'], ['a token the reading lacks', reading({}), 'not_read_yet']]) {
  const x = precompileFact({ chain: 'base', address: Bx, onIssuerList: true, reading: rd, now: NOW, mono: 10 })
  check(`unreachable (${name}): unavailable, ${reason}, never disagrees`, x.state === 'unavailable' && x.reason === reason && x.created_by_issuer_factory === null && !disagrees(x), JSON.stringify(x).slice(0, 200))
}
check('off Base, off the list, or another issuer\'s token: not_checked', f(A, null, { chain: 'robinhood' }).reason === 'not_base' && f(A, null, { onIssuerList: false }).reason === 'not_on_issuer_list' && f(A, null, { listedBy: 'dinari' }).reason === 'listed_by_other_issuer')
const all = [agree, dis, noInit, salt, f(A, null), f(A, null, { chain: 'robinhood' })]
check('every state and reason is in the closed lists', all.every((x) => DERIVATION_STATES.includes(x.state) && (x.reason === null || DERIVATION_REASONS.includes(x.reason))))
console.log('a standing contradiction')
const H0 = { salt: 8, derived: C, initialized: true, block: 90, block_hash: '0x' + 'cd'.repeat(32), read_at: NOW - 3600e3 }
const heldUn = f(Bx, reading(null, { source_state: 'rpc_disagree' }), { held: H0 })
check('held, and the latest read cannot say: sources_disagree from the block it was seen at, last_read naming why', heldUn.state === DISAGREE_REASON && disagrees(heldUn) && heldUn.block === 90 && heldUn.last_read?.state === 'unavailable' && heldUn.last_read.reason === 'rpc_disagree' && /could not check it again \(rpc_disagree\)/.test(heldUn.says))
check('held, latest stale or no salt: still sources_disagree', disagrees(f(Bx, reading({ [Bx]: { salt: 8, derived: Bx, initialized: true } }, { read_at: NOW - (DERIVATION_STALE_S + 1) * 1000 }), { held: H0 })) && disagrees(f(Bx, reading({ [Bx]: { salt: null, derived: null, initialized: true } }), { held: H0 })))
check('held, but the latest agreed read says created: agree (the reader lifts the hold with that same read)', f(Bx, reading({ [Bx]: { salt: 8, derived: Bx, initialized: true } }), { held: H0 }).state === 'agree')
check('held, but off the list or another issuer\'s: not_checked', f(Bx, null, { held: H0, onIssuerList: false }).state === 'not_checked' && f(Bx, null, { held: H0, listedBy: 'dinari' }).state === 'not_checked')
check('every field carries a sentence', [agree, dis, noInit, salt, heldUn, f(A, null), f(A, null, { chain: 'robinhood' }), f(A, null, { onIssuerList: false })].every((x) => typeof x.says === 'string' && x.says.length > 10))
check('sources_disagree is a contradiction for check_before_buy and has its own held sentence', CONTRADICTED.includes(DISAGREE_REASON) && OWN_SENTENCE_REASONS.includes(DISAGREE_REASON))
check('the hold has its own sentence: no verdict, naming the precompile, never "not listed"', /^no verdict: .*B20 precompile/.test(heldError(DISAGREE_REASON)) && !/not listed/.test(heldError(DISAGREE_REASON)))

console.log('a new listing: the salt its creation event names (19.12)')
{
  const pin = new Map([[A, 7]])
  const ev = eventSaltsOf([{ address: A, salt: 99 }, { address: Bx, salt: 8 }, { address: C, salt: 7 }, { address: '0x' + 'aa'.repeat(20), salt: 5 }, { address: PX(4), salt: -1 }, { address: PX(5), salt: 11 }, { address: PX(6), salt: 11 }, { address: PX(7), salt: 12 }, { address: PX(7), salt: 13 }, { address: PX(8) }], pin)
  check('event salts: only for tokens the table lacks, with Coinbase\'s prefix, a salt no pinned token has, one claimed once', ev.size === 1 && ev.get(Bx) === 8, JSON.stringify([...ev]))
  check('...none from nothing', eventSaltsOf(null, pin).size === 0 && eventSaltsOf([], pin).size === 0)
  const d = deriveCalls([A, Bx, C], pin, new Map([[A, 50], [Bx, 8]]))
  check('deriveCalls: a pinned salt wins over an event\'s; an event salt is marked from_event; no salt, no derive call', d.layout[0].salt === 7 && !d.layout[0].from_event && d.layout[1].salt === 8 && d.layout[1].from_event === true && d.layout[2].salt === null && d.calls.length === 5)
  const dd = decodeDerivation([{ success: true, data: '0x' + w(1) }, { success: true, data: '0x' + w(A) }, { success: true, data: '0x' + w(1) }, { success: true, data: '0x' + w(Bx) }, { success: true, data: '0x' + w(1) }], d.layout)
  check('...and the decoded token carries from_event', dd[Bx].from_event === true && dd[A].from_event === undefined)
  const ok = f(Bx, reading({ [Bx]: { salt: 8, derived: Bx, initialized: true, from_event: true } }))
  check('an event salt that gives the address: agree, salt_from creation_event, said so', ok.state === 'agree' && ok.created_by_issuer_factory === true && ok.salt_from === 'creation_event' && /the salt its creation event names/.test(ok.says))
  const no = f(Bx, reading({ [Bx]: { salt: 8, derived: C, initialized: true, from_event: true } }))
  check('an event salt that gives another address: salt_unknown (event_salt_not_derived), never a contradiction', no.state === 'salt_unknown' && no.reason === 'event_salt_not_derived' && no.created_by_issuer_factory === null && !disagrees(no) && DERIVATION_REASONS.includes(no.reason))
  const noStub = f(Bx, reading({ [Bx]: { salt: 8, derived: Bx, initialized: false, from_event: true } }))
  check('...nor one with no B20 stub there', noStub.state === 'salt_unknown' && !disagrees(noStub))
  check('salt_unknown says "salt not found", never "never created"', /^Salt not found, so .* cannot prove yet/.test(no.says) && !/never created/i.test(no.says) && /^Salt not found/.test(salt.says))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
