// evm/core/stocks/code-fingerprint.test.mjs: an answer expires (valid_until, the earliest of its own limit, the list's
// and the code reading's), and it names the code it was about (code_fingerprint): a proxy upgraded since the check,
// through any slot followed here or through its beacon, or code that changed, does not match. A proxy that cannot be
// followed is named, and an answer with no fingerprint says so.
//
// Run: node evm/core/stocks/code-fingerprint.test.mjs
import { keccak256 } from './evm-tx.mjs'
import { decisionBinding } from './check-before-buy.mjs'
import { QUOTE_TTL_S } from './simulate.mjs'
import { ANSWER_TTL_S, CODE_FRESH_S, EIP1967_IMPLEMENTATION_SLOT, PROXY_SLOTS, PROXY_KINDS, BEACON_IMPLEMENTATION_CALL, FINGERPRINT_SCHEME, NO_FINGERPRINT_NOTE, UNKNOWN_PROXY_NOTE, codeKeccak, hasDelegatecall, implementationOf, resolveProxy, digestOf, fingerprintOf, fingerprintFresh, validUntilOf, bindingOf, matchesFingerprint, earliestValidUntil, carriedFingerprint, FULL_READ_EVERY_S, SLOTS_FRESH_S } from './code-fingerprint.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

const TOKEN = '0x' + 'a1'.repeat(20), IMPL = '0x' + 'b2'.repeat(20), IMPL2 = '0x' + 'c3'.repeat(20), BEACON = '0x' + 'be'.repeat(20)
// A minimal proxy (EIP-1167 shape): PUSH20 <address> ... DELEGATECALL.
const PROXY_CODE = '0x363d3d373d3d3d363d73' + 'b2'.repeat(20) + '5af43d82803e903d91602b57fd5bf3'
const IMPL_CODE = '0x6080604052' + '00'.repeat(40), IMPL2_CODE = '0x6080604052' + '11'.repeat(40)
const word = (a) => '0x' + (a ? a.slice(2) : '').padStart(64, '0')
const t0 = Date.parse('2026-12-10T12:00:00Z')
const kh = (s) => BigInt('0x' + keccak256(Buffer.from(s)).toString('hex'))
const hex32 = (b) => '0x' + b.toString(16).padStart(64, '0')

console.log('the slots and the hashes')
check('the implementation slot is keccak256("eip1967.proxy.implementation") - 1', EIP1967_IMPLEMENTATION_SLOT === hex32(kh('eip1967.proxy.implementation') - 1n) && PROXY_SLOTS.eip1967 === EIP1967_IMPLEMENTATION_SLOT)
check('the beacon slot is keccak256("eip1967.proxy.beacon") - 1', PROXY_SLOTS.eip1967_beacon === hex32(kh('eip1967.proxy.beacon') - 1n))
check('the EIP-1822 slot is keccak256("PROXIABLE")', PROXY_SLOTS.eip1822 === hex32(kh('PROXIABLE')))
check('the legacy OpenZeppelin slot is keccak256("org.zeppelinos.proxy.implementation")', PROXY_SLOTS.oz_legacy === hex32(kh('org.zeppelinos.proxy.implementation')))
check('implementation() is 0x5c60da1b', BEACON_IMPLEMENTATION_CALL === '0x' + keccak256(Buffer.from('implementation()')).toString('hex').slice(0, 8))
check('the slots are resolved in order: 1967, beacon, 1822, legacy', PROXY_KINDS.join() === 'eip1967,eip1967_beacon,eip1822,oz_legacy')
check('codeKeccak is keccak256 of the code bytes', codeKeccak(IMPL_CODE) === '0x' + keccak256(Buffer.from(IMPL_CODE.slice(2), 'hex')).toString('hex'))
check('...a non-hex string has none', codeKeccak('0xzz') === null && codeKeccak('0x1') === null)
check('an empty slot names nothing; a word names its address', implementationOf(word(null)) === null && implementationOf(word(IMPL)) === IMPL)
check('a word that is not an address is undefined, never an address', implementationOf('0x' + 'ff'.repeat(32)) === undefined && implementationOf('nope') === undefined && implementationOf(null) === undefined)
check('DELEGATECALL found as an instruction', hasDelegatecall(PROXY_CODE) === true && hasDelegatecall(IMPL_CODE) === false)
check('...never inside the data of a PUSH', hasDelegatecall('0x73' + 'f4'.repeat(20) + '00') === false && hasDelegatecall('0x7f' + 'f4'.repeat(32)) === false && hasDelegatecall('0x60f4f4') === true)

console.log('where a proxy delegates')
const slots = (o) => Object.fromEntries(PROXY_KINDS.map((k) => [k, word(o[k] || null)]))
check('code that cannot delegate is no proxy, whatever its slots hold', resolveProxy({ delegates: false, slots: slots({ eip1967: IMPL }) })?.proxy === null)
for (const k of ['eip1967', 'eip1822', 'oz_legacy']) {
  const r = resolveProxy({ delegates: true, slots: slots({ [k]: IMPL }) })
  check(`a proxy with its target in the ${k} slot`, r.proxy === k && r.slot === PROXY_SLOTS[k] && r.implementation === IMPL && r.beacon === null, JSON.stringify(r))
}
const rb = resolveProxy({ delegates: true, slots: slots({ eip1967_beacon: BEACON }), beaconImplementation: word(IMPL) })
check('a beacon proxy: the beacon from its slot, the target from implementation()', rb.proxy === 'eip1967_beacon' && rb.beacon === BEACON && rb.implementation === IMPL && rb.slot === PROXY_SLOTS.eip1967_beacon)
check('a beacon that did not answer an address: no reading', resolveProxy({ delegates: true, slots: slots({ eip1967_beacon: BEACON }), beaconImplementation: null }) === undefined)
check('the first slot set decides', resolveProxy({ delegates: true, slots: slots({ eip1967: IMPL, eip1822: IMPL2 }) }).implementation === IMPL)
check('code that delegates through no slot followed here: proxy unknown', resolveProxy({ delegates: true, slots: slots({}) }).proxy === 'unknown')
check('a malformed slot word: no reading', resolveProxy({ delegates: true, slots: { ...slots({}), eip1822: '0x' + 'ff'.repeat(32) } }) === undefined)

console.log('a fingerprint')
const res1 = resolveProxy({ delegates: true, slots: slots({ eip1967: IMPL }) })
const fp1 = fingerprintOf({ address: TOKEN, tokenCodeKeccak: codeKeccak(PROXY_CODE), resolved: res1, implementationCodeKeccak: codeKeccak(IMPL_CODE), block: 100, readAt: t0 })
check('a proxy\'s fingerprint names its scheme, code hash, kind, slot, implementation, that code\'s hash, the block and the time', fp1.scheme === FINGERPRINT_SCHEME && fp1.address === TOKEN && fp1.code_keccak === codeKeccak(PROXY_CODE) && fp1.proxy === 'eip1967' && fp1.slot === EIP1967_IMPLEMENTATION_SLOT && fp1.implementation === IMPL && fp1.implementation_code_keccak === codeKeccak(IMPL_CODE) && fp1.block === 100 && fp1.read_at === '2026-12-10T12:00:00.000Z', JSON.stringify(fp1))
check('...and its digest is keccak256 of the four words', fp1.digest === '0x' + keccak256(Buffer.from(codeKeccak(PROXY_CODE).slice(2) + IMPL.slice(2).padStart(64, '0') + codeKeccak(IMPL_CODE).slice(2) + '0'.repeat(64), 'hex')).toString('hex'))
const plain = fingerprintOf({ address: TOKEN, tokenCodeKeccak: codeKeccak(IMPL_CODE), resolved: resolveProxy({ delegates: false }), block: 100, readAt: t0 })
check('a plain contract: no proxy, no slot, no implementation', plain.proxy === null && plain.slot === null && plain.implementation === null && plain.implementation_code_keccak === null && plain.digest === digestOf({ tokenCodeKeccak: codeKeccak(IMPL_CODE) }))
const unk = fingerprintOf({ address: TOKEN, tokenCodeKeccak: codeKeccak(PROXY_CODE), resolved: resolveProxy({ delegates: true, slots: slots({}) }), block: 100, readAt: t0 })
check('a proxy that cannot be followed: proxy unknown, its own code only', unk.proxy === 'unknown' && unk.implementation === null && unk.slot === null)
check('a proxy whose implementation code was not read has no fingerprint', fingerprintOf({ address: TOKEN, tokenCodeKeccak: codeKeccak(PROXY_CODE), resolved: res1, implementationCodeKeccak: null, block: 100, readAt: t0 }) === null)
check('no code hash, no reading, no block: no fingerprint', fingerprintOf({ address: TOKEN, tokenCodeKeccak: null, resolved: res1, block: 100, readAt: t0 }) === null && fingerprintOf({ address: TOKEN, tokenCodeKeccak: codeKeccak(IMPL_CODE), resolved: undefined, block: 100, readAt: t0 }) === null && fingerprintOf({ address: TOKEN, tokenCodeKeccak: codeKeccak(IMPL_CODE), resolved: plain && resolveProxy({ delegates: false }), block: null, readAt: t0 }) === null)

console.log('a proxy upgraded: the fingerprint changes')
const fp2 = fingerprintOf({ address: TOKEN, tokenCodeKeccak: codeKeccak(PROXY_CODE), resolved: resolveProxy({ delegates: true, slots: slots({ eip1967: IMPL2 }) }), implementationCodeKeccak: codeKeccak(IMPL2_CODE), block: 101, readAt: t0 + 300e3 })
check('the upgraded proxy keeps its own code hash and gets a new implementation and digest', fp2.code_keccak === fp1.code_keccak && fp2.implementation === IMPL2 && fp2.digest !== fp1.digest)
check('...the same implementation address with other code is another digest too', digestOf({ tokenCodeKeccak: fp1.code_keccak, implementation: IMPL, implementationCodeKeccak: codeKeccak(IMPL2_CODE) }) !== fp1.digest)
check('...and the same target through a beacon is another digest', digestOf({ tokenCodeKeccak: fp1.code_keccak, implementation: IMPL, implementationCodeKeccak: codeKeccak(IMPL_CODE), beacon: BEACON }) !== fp1.digest)
const live = { code: PROXY_CODE, slot: word(IMPL), implementationCode: IMPL_CODE }
check('the chain as it was checked matches', matchesFingerprint(fp1, live).ok === true)
check('after the upgrade the old fingerprint does not match: implementation_changed', matchesFingerprint(fp1, { code: PROXY_CODE, slot: word(IMPL2), implementationCode: IMPL2_CODE }).reason === 'implementation_changed')
check('new code at the same implementation: implementation_code_changed', matchesFingerprint(fp1, { ...live, implementationCode: IMPL2_CODE }).reason === 'implementation_code_changed')
check('other code at the token: token_code_changed', matchesFingerprint(fp1, { ...live, code: IMPL_CODE }).reason === 'token_code_changed')
check('a plain contract: its code alone is compared', matchesFingerprint(plain, { code: IMPL_CODE }).ok === true && matchesFingerprint(plain, { code: IMPL2_CODE }).reason === 'token_code_changed')
check('no fingerprint is never a match', matchesFingerprint(null, live).ok === false)

console.log('a beacon proxy upgraded through its beacon')
const fpb = fingerprintOf({ address: TOKEN, tokenCodeKeccak: codeKeccak(PROXY_CODE), resolved: rb, implementationCodeKeccak: codeKeccak(IMPL_CODE), block: 100, readAt: t0 })
const liveB = { code: PROXY_CODE, slot: word(BEACON), beaconImplementation: word(IMPL), implementationCode: IMPL_CODE }
check('a beacon proxy\'s fingerprint names the beacon and the target, and matches the chain as checked', fpb.proxy === 'eip1967_beacon' && fpb.beacon === BEACON && fpb.implementation === IMPL && matchesFingerprint(fpb, liveB).ok)
check('the beacon upgraded (same proxy, same slot): implementation_changed', matchesFingerprint(fpb, { ...liveB, beaconImplementation: word(IMPL2), implementationCode: IMPL2_CODE }).reason === 'implementation_changed')
check('another beacon in the slot: beacon_changed', matchesFingerprint(fpb, { ...liveB, slot: word(IMPL2) }).reason === 'beacon_changed')
for (const k of ['eip1822', 'oz_legacy']) {
  const f = fingerprintOf({ address: TOKEN, tokenCodeKeccak: codeKeccak(PROXY_CODE), resolved: resolveProxy({ delegates: true, slots: slots({ [k]: IMPL }) }), implementationCodeKeccak: codeKeccak(IMPL_CODE), block: 100, readAt: t0 })
  check(`a ${k} proxy upgraded: implementation_changed`, f.slot === PROXY_SLOTS[k] && matchesFingerprint(f, live).ok && matchesFingerprint(f, { ...live, slot: word(IMPL2), implementationCode: IMPL2_CODE }).reason === 'implementation_changed')
}

console.log('valid_until: the earliest limit')
const L = (x) => new Date(x).toISOString()
check(`a fresh list and a fresh reading: ${ANSWER_TTL_S} s from now`, validUntilOf({ now: t0, registryAt: t0, codeReadAt: t0, registryFreshS: 900 }) === t0 + ANSWER_TTL_S * 1000)
check('a list near its fresh limit: the answer expires with the list', validUntilOf({ now: t0, registryAt: t0 - 800e3, registryFreshS: 900 }) === t0 + 100e3)
check('a code reading near its fresh limit: the answer expires with the reading', validUntilOf({ now: t0, registryAt: t0, codeReadAt: t0 - (CODE_FRESH_S - 30) * 1000, registryFreshS: 900 }) === t0 + 30e3)
check('never before now', validUntilOf({ now: t0, registryAt: t0 - 10_000e3, registryFreshS: 900 }) === t0)
const b1 = bindingOf({ now: t0 + 60e3, registryAt: t0, registryFreshS: 900, fp: fp1 })
check('a binding: valid_until, checked_block, the fingerprint, status read', b1.valid_until === L(t0 + 60e3 + ANSWER_TTL_S * 1000) && b1.checked_block === 100 && b1.code_fingerprint === fp1 && b1.code_fingerprint_status === 'read', JSON.stringify(b1))
const late = bindingOf({ now: t0 + (CODE_FRESH_S + 1) * 1000, registryAt: t0 + CODE_FRESH_S * 1000, registryFreshS: 900, fp: fp1 })
check('an expired code reading is not served: null fingerprint and block, status unavailable', late.code_fingerprint === null && late.checked_block === null && late.code_fingerprint_status === 'unavailable' && fingerprintFresh(fp1, t0 + (CODE_FRESH_S + 1) * 1000) === false && late.valid_until === L(t0 + (CODE_FRESH_S + 1) * 1000 + ANSWER_TTL_S * 1000))
check('no fingerprint: null fields, status unavailable, still a valid_until', bindingOf({ now: t0, registryAt: t0, registryFreshS: 900 }).code_fingerprint_status === 'unavailable' && bindingOf({ now: t0, registryAt: t0, registryFreshS: 900 }).valid_until === L(t0 + ANSWER_TTL_S * 1000))
check('a server that reads no code: status off, nothing served even if held', bindingOf({ now: t0, registryAt: t0, registryFreshS: 900, fp: fp1, on: false }).code_fingerprint_status === 'off' && bindingOf({ now: t0, registryAt: t0, registryFreshS: 900, fp: fp1, on: false }).code_fingerprint === null)
check('a batch holds as long as its shortest answer', earliestValidUntil([L(t0 + 5e3), L(t0 + 1e3), null]) === L(t0 + 1e3) && earliestValidUntil([]) === null)

console.log('a fingerprint carried with no upgrade event says so, and its slots age out')
check('a fresh reading: basis read, its slots read at its own block and time', fp1.basis === 'read' && fp1.slots_read_block === 100 && fp1.slots_read_at === fp1.read_at)
const tc = t0 + (FULL_READ_EVERY_S - 60) * 1000
const carried = carriedFingerprint(fp1, { block: 900, readAt: tc })
check('carried: the new block and check time, basis no_upgrade_event, the slots\' own block and time kept, the same digest', carried.block === 900 && carried.read_at === L(tc) && carried.basis === 'no_upgrade_event' && carried.slots_read_block === 100 && carried.slots_read_at === fp1.slots_read_at && carried.digest === fp1.digest)
check('carried to a block behind its slots\' read: none', carriedFingerprint(fp1, { block: 99, readAt: tc }) === null && carriedFingerprint(null, { block: 900, readAt: tc }) === null)
check('a carried fingerprint checked a minute ago, its slots within the bound: served', bindingOf({ now: tc + 60e3, registryAt: tc, registryFreshS: 900, fp: carried }).code_fingerprint_status === 'read')
const tLate = t0 + (SLOTS_FRESH_S + 1) * 1000
const stale = carriedFingerprint(fp1, { block: 2000, readAt: tLate - 60e3 })
check('slots read longer ago than SLOTS_FRESH_S: not served, however recent the check for events', fingerprintFresh(stale, tLate) === false && bindingOf({ now: tLate, registryAt: tLate, registryFreshS: 900, fp: stale }).code_fingerprint_status === 'unavailable')
check('SLOTS_FRESH_S: the whole read\'s cadence and half an hour', SLOTS_FRESH_S === FULL_READ_EVERY_S + 1800 && FULL_READ_EVERY_S === 6 * 3600)
check('valid_until never runs past the slots\' own limit', validUntilOf({ now: t0 + (SLOTS_FRESH_S - 30) * 1000, registryAt: t0 + (SLOTS_FRESH_S - 30) * 1000, codeReadAt: t0 + (SLOTS_FRESH_S - 30) * 1000, slotsReadAt: t0, registryFreshS: 900 }) === t0 + SLOTS_FRESH_S * 1000)
check('a fingerprint with no slots_read_at is not served', fingerprintFresh({ ...fp1, slots_read_at: undefined }, t0) === false)

console.log('check_before_buy: the verdict\'s limit, cut to the quote\'s life, and no fingerprint said in words')
const vd = { valid_until: L(t0 + 200e3), checked_block: 100, code_fingerprint: fp1, code_fingerprint_status: 'read' }
const db = decisionBinding({ verdict: vd, quote: { quoted_at: L(t0 - 10e3) }, bound: true, now: t0 })
check('a decision with a quote holds until the quote ends when that is first', db.valid_until === L(t0 - 10e3 + QUOTE_TTL_S * 1000) && db.checked_block === 100 && db.code_fingerprint === fp1 && db.code_fingerprint_status === 'read' && db.code_fingerprint_note === null, JSON.stringify(db))
check('...and until the verdict ends when that is first', decisionBinding({ verdict: { ...vd, valid_until: L(t0 + 5e3) }, quote: { quoted_at: L(t0) }, bound: true, now: t0 }).valid_until === L(t0 + 5e3))
check('no quote: the verdict\'s limit', decisionBinding({ verdict: vd, quote: null, bound: true, now: t0 }).valid_until === L(t0 + 200e3))
const unbound = decisionBinding({ verdict: vd, quote: null, bound: false, now: t0 })
check('an answer not bound to the token names no fingerprint and holds at most ANSWER_TTL_S', unbound.code_fingerprint === null && unbound.checked_block === null && unbound.valid_until === L(t0 + ANSWER_TTL_S * 1000))
const none = decisionBinding({ verdict: { ...vd, code_fingerprint: null, checked_block: null, code_fingerprint_status: 'unavailable' }, quote: null, bound: true, now: t0 })
check('no fingerprint: status unavailable, and the note says the answer is not bound to the code', none.code_fingerprint_status === 'unavailable' && none.code_fingerprint_note === NO_FINGERPRINT_NOTE && /not bound to the token's code/.test(none.code_fingerprint_note) && /eth_getCode/.test(none.code_fingerprint_note) && /check again right before signing/.test(none.code_fingerprint_note))
check('...the reader off: status off, the same note', (() => { const x = decisionBinding({ verdict: { ...vd, code_fingerprint: null, code_fingerprint_status: 'off' }, quote: null, bound: true, now: t0 }); return x.code_fingerprint_status === 'off' && x.code_fingerprint_note === NO_FINGERPRINT_NOTE })())
check('a proxy that cannot be followed: read, and the note says only the proxy\'s own code is covered', (() => { const x = decisionBinding({ verdict: { ...vd, code_fingerprint: unk }, quote: null, bound: true, now: t0 }); return x.code_fingerprint_status === 'read' && x.code_fingerprint_note === UNKNOWN_PROXY_NOTE && /proxy's own code only/.test(UNKNOWN_PROXY_NOTE) })())

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
