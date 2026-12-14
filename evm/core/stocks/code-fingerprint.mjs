// evm/core/stocks/code-fingerprint.mjs: how long an answer holds, and the code it was about (self-audit, 10.12: an agent
// got ALLOW, bought minutes or hours later, and in between the proxy could be upgraded or the issuer could delist).
//
// Pure. The reads are apps/code-reader.mjs; this file shapes what they found into the fields every verdict carries:
//   valid_until             an ISO time: past it, ask again. The earliest of ANSWER_TTL_S from now, the moment the
//                           issuer list the verdict used stops being fresh, and the moment the code reading does.
//   code_fingerprint        keccak256 of the runtime bytecode at the token's address and, when the token is a proxy of a
//                           kind followed here (PROXY_SLOTS), where its delegate target is kept, that target and
//                           keccak256 of its runtime bytecode, as read at one block, and carried to a later block
//                           (checked_block) only while no proxy upgrade event was emitted in between (apps/code-reader.mjs).
//   code_fingerprint_status 'read' (a fresh fingerprint is served), 'unavailable' (none: a token outside the lists, a
//                           cycle that failed or was skipped, a reading too old) or 'off' (this server reads no code).
//
// ⚠ A FINGERPRINT WE DID NOT READ IS NULL, NEVER GUESSED, AND SAYS SO. code_fingerprint null comes with its status; an
//   answer with no fingerprint is not bound to the token's code, and check_before_buy says it in words
//   (NO_FINGERPRINT_NOTE). The verdict itself is unchanged either way.
// ⚠ IT BINDS, IT DOES NOT JUDGE. The fingerprint never changes listed, impostor or a decision: it names what was checked.
// ⚠ A PROXY WE CANNOT FOLLOW IS NAMED. Code that can DELEGATECALL, with none of PROXY_SLOTS set, is proxy 'unknown': its
//   own code is fingerprinted, the code it runs is not, and the answer says so (UNKNOWN_PROXY_NOTE). Code that cannot
//   DELEGATECALL runs only itself, so its slots are not read.
import { keccak256 } from './evm-tx.mjs'

/** How long any verdict holds at most, in seconds, before it should be asked again. */
export const ANSWER_TTL_S = 300
/** How old a code reading may be and still be served: three refresh cycles of the site (5 minutes each). A reading is
 *  renewed by a cycle that read it again or saw no upgrade event since it (apps/code-reader.mjs), never by a failed one. */
export const CODE_FRESH_S = 900
/** How often the reader reads every slot again, whatever the upgrade events say (apps/code-reader.mjs). */
export const FULL_READ_EVERY_S = 6 * 3600
/**
 * How old the slots behind a fingerprint may be and the fingerprint still served: the whole read's cadence and half an
 * hour (six refresh cycles) for one to fail and be tried again. Past it the fingerprint is not served, however recent
 * its last check for upgrade events: a reader whose whole reads keep failing ages out instead of carrying on.
 */
export const SLOTS_FRESH_S = FULL_READ_EVERY_S + 1800
/** What a fingerprint's `block` rests on: its slots read at that block, or no upgrade event seen since they were. */
export const FINGERPRINT_BASES = Object.freeze(['read', 'no_upgrade_event'])
/** EIP-1967's implementation slot: bytes32(uint256(keccak256('eip1967.proxy.implementation')) - 1). */
export const EIP1967_IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'
/**
 * Where a proxy keeps its delegate target, in the order a reading is resolved: the first slot that names an address
 * decides. EIP-1967 implementation; EIP-1967 beacon (keccak256('eip1967.proxy.beacon') - 1), whose beacon is asked
 * implementation(); EIP-1822 (keccak256('PROXIABLE')); OpenZeppelin's pre-1967 slot
 * (keccak256('org.zeppelinos.proxy.implementation')).
 */
export const PROXY_SLOTS = Object.freeze({
  eip1967: EIP1967_IMPLEMENTATION_SLOT,
  eip1967_beacon: '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50',
  eip1822: '0xc5f16f0fcc639fa48a6947836d9850f504798523bf8c9a3a87d5876cf622bcf7',
  oz_legacy: '0x7050c9e0f4ca769c69bd3a8ef740bc37934f8e2c036e5a723fd8ee048ed3f8c3',
})
export const PROXY_KINDS = Object.freeze(Object.keys(PROXY_SLOTS))
/** implementation() on a beacon. */
export const BEACON_IMPLEMENTATION_CALL = '0x5c60da1b'
/** The fingerprint's own format name, so a later change of what is hashed is a new name, never a silent one. */
export const FINGERPRINT_SCHEME = 'pos-code/1'
export const FINGERPRINT_STATUSES = Object.freeze(['read', 'unavailable', 'off'])
/** What check_before_buy says when its answer carries no fingerprint. */
export const NO_FINGERPRINT_NOTE = 'No code fingerprint: this answer is not bound to the token\'s code, so a change to the contract since the check would not show. Before signing, read eth_getCode for the token (and its proxy slots) yourself, or check again right before signing.'
/** What it says when the token is a proxy this site cannot follow. */
export const UNKNOWN_PROXY_NOTE = 'The token\'s code can delegate to other code, through no slot this site follows: the fingerprint covers the proxy\'s own code only, not the code it runs. Check again right before signing.'
const ZERO32 = '0x' + '0'.repeat(64)
const HEX32 = /^0x[0-9a-f]{64}$/
const ADDRESS = /^0x[0-9a-f]{40}$/

/** keccak256 of a hex byte string ('0x…'), as '0x' + 64 hex; null when it is not hex bytes. */
export function codeKeccak (hex) {
  const s = String(hex ?? '').toLowerCase()
  if (!/^0x([0-9a-f]{2})*$/.test(s)) return null
  return '0x' + keccak256(Buffer.from(s.slice(2), 'hex')).toString('hex')
}

/**
 * Whether runtime code holds a DELEGATECALL (0xf4) as an instruction: the bytes are walked as opcodes, so a 0xf4 inside
 * the data of a PUSH is not one. Null when the code is not hex bytes.
 */
export function hasDelegatecall (hex) {
  const s = String(hex ?? '').toLowerCase()
  if (!/^0x([0-9a-f]{2})*$/.test(s)) return null
  const b = Buffer.from(s.slice(2), 'hex')
  for (let i = 0; i < b.length; i++) {
    const op = b[i]
    if (op === 0xf4) return true
    if (op >= 0x60 && op <= 0x7f) i += op - 0x5f
  }
  return false
}

/**
 * The address a 32-byte word names: an address, null when the word is zero, or undefined when it is not an address at
 * all (the high 12 bytes are not zero, or it is not a word of up to 32 bytes).
 */
export function implementationOf (word) {
  const s = String(word ?? '').toLowerCase()
  const w = /^0x[0-9a-f]{1,64}$/.test(s) ? '0x' + s.slice(2).padStart(64, '0') : null
  if (!w) return undefined
  if (w === ZERO32) return null
  if (!/^0x0{24}/.test(w)) return undefined
  return '0x' + w.slice(26)
}

/**
 * Where a token's code delegates, from one reading. `delegates`: hasDelegatecall of its code. `slots`: each PROXY_KINDS
 * slot word, by kind. `beaconImplementation`: the word the beacon answered to implementation(), for a beacon proxy.
 * @returns {{ proxy: string|null, slot: string|null, beacon: string|null, implementation: string|null }|undefined}
 *   undefined when the reading cannot say (a malformed slot word, or a beacon that did not answer an address).
 */
export function resolveProxy ({ delegates, slots = {}, beaconImplementation = null }) {
  if (delegates === false) return { proxy: null, slot: null, beacon: null, implementation: null }
  if (delegates !== true) return undefined
  for (const kind of PROXY_KINDS) {
    const a = implementationOf(slots[kind] ?? ZERO32)
    if (a === undefined) return undefined
    if (!a) continue
    if (kind !== 'eip1967_beacon') return { proxy: kind, slot: PROXY_SLOTS[kind], beacon: null, implementation: a }
    const impl = implementationOf(beaconImplementation)
    if (!impl) return undefined
    return { proxy: kind, slot: PROXY_SLOTS[kind], beacon: a, implementation: impl }
  }
  return { proxy: 'unknown', slot: null, beacon: null, implementation: null }
}

/**
 * The digest over the parts, so a receipt carries one value: keccak256 of the token's code hash, the implementation
 * address as a 32-byte word, the implementation's code hash and the beacon address as a 32-byte word (zeros where there
 * is none).
 */
export function digestOf ({ tokenCodeKeccak, implementation = null, implementationCodeKeccak = null, beacon = null }) {
  const pad = (a) => (a ? a.slice(2).padStart(64, '0') : '0'.repeat(64))
  const implHash = implementationCodeKeccak ? String(implementationCodeKeccak).slice(2) : '0'.repeat(64)
  return '0x' + keccak256(Buffer.from(String(tokenCodeKeccak).slice(2) + pad(implementation) + implHash + pad(beacon), 'hex')).toString('hex')
}

/**
 * One token's fingerprint from one reading, or null when the reading does not make one.
 * @param {object} p
 * @param {string} p.address                     the token
 * @param {string|null} p.tokenCodeKeccak        keccak256 of its runtime code
 * @param {object} p.resolved                    resolveProxy's answer
 * @param {string|null} [p.implementationCodeKeccak]
 * @param {number} p.block                       the block the reading was made at
 * @param {number} p.readAt                      when (ms)
 */
export function fingerprintOf ({ address, tokenCodeKeccak, resolved, implementationCodeKeccak = null, block, readAt }) {
  return fingerprintAt({ address, tokenCodeKeccak, resolved, implementationCodeKeccak, block, readAt })
}
function fingerprintAt ({ address, tokenCodeKeccak, resolved, implementationCodeKeccak = null, block, readAt }) {
  const addr = String(address || '').toLowerCase()
  if (!ADDRESS.test(addr) || !HEX32.test(String(tokenCodeKeccak)) || !resolved) return null
  const { proxy, slot, beacon, implementation } = resolved
  if (proxy != null && proxy !== 'unknown' && !PROXY_KINDS.includes(proxy)) return null
  if (implementation != null && (!ADDRESS.test(implementation) || !HEX32.test(String(implementationCodeKeccak)))) return null
  if (PROXY_KINDS.includes(proxy) && !implementation) return null
  if (!Number.isSafeInteger(block) || block < 0 || !Number.isFinite(readAt)) return null
  return {
    scheme: FINGERPRINT_SCHEME,
    address: addr,
    code_keccak: tokenCodeKeccak,
    proxy: proxy ?? null,
    slot: slot ?? null,
    beacon: beacon ?? null,
    implementation: implementation ?? null,
    implementation_code_keccak: implementation ? implementationCodeKeccak : null,
    digest: digestOf({ tokenCodeKeccak, implementation, implementationCodeKeccak, beacon }),
    block,
    read_at: new Date(readAt).toISOString(),
    basis: 'read',
    slots_read_block: block,
    slots_read_at: new Date(readAt).toISOString(),
  }
}

/**
 * A fingerprint carried to a later block, because no upgrade event was seen from the block after its slots were read
 * through `block` (apps/code-reader.mjs): `block` and `read_at` move, `basis` says 'no_upgrade_event', and
 * `slots_read_block` / `slots_read_at` keep when the slots were really read. Null for a block behind the slots' read.
 */
export function carriedFingerprint (fp, { block, readAt }) {
  if (!fp || !Number.isSafeInteger(block) || block < fp.slots_read_block || !Number.isFinite(readAt)) return null
  return { ...fp, block, read_at: new Date(readAt).toISOString(), basis: block === fp.slots_read_block ? fp.basis : 'no_upgrade_event' }
}

/**
 * Whether a fingerprint is still fresh enough to be served at `now`: its last check (read_at) within CODE_FRESH_S, and
 * the slots behind it (slots_read_at) within SLOTS_FRESH_S.
 */
export const fingerprintFresh = (fp, now) => Boolean(fp && fp.read_at && fp.slots_read_at &&
  now - Date.parse(fp.read_at) <= CODE_FRESH_S * 1000 && now - Date.parse(fp.read_at) >= -60_000 &&
  now - Date.parse(fp.slots_read_at) <= SLOTS_FRESH_S * 1000)

/**
 * valid_until (ms): the earliest of now + ANSWER_TTL_S, the list's fresh limit and the fingerprint's fresh limit.
 * @param {object} p
 * @param {number} p.now
 * @param {number|null} p.registryAt   when the list the verdict used was read (ms)
 * @param {number|null} [p.codeReadAt] when the fingerprint was last checked (ms), if one is served
 * @param {number|null} [p.slotsReadAt] when its slots were read (ms)
 * @param {number} [p.registryFreshS]
 */
export function validUntilOf ({ now, registryAt, codeReadAt = null, slotsReadAt = null, registryFreshS }) {
  const ends = [now + ANSWER_TTL_S * 1000]
  if (Number.isFinite(registryAt) && Number.isFinite(registryFreshS)) ends.push(registryAt + registryFreshS * 1000)
  if (Number.isFinite(codeReadAt)) ends.push(codeReadAt + CODE_FRESH_S * 1000)
  if (Number.isFinite(slotsReadAt)) ends.push(slotsReadAt + SLOTS_FRESH_S * 1000)
  return Math.max(now, Math.min(...ends))
}

/**
 * The fields a verdict carries: { valid_until, checked_block, code_fingerprint, code_fingerprint_status }. `fp` is the
 * reader's fingerprint for the address (or null); a stale one is not served. `on`: whether this server reads code.
 */
export function bindingOf ({ now, registryAt, registryFreshS, fp = null, on = true }) {
  const served = on && fingerprintFresh(fp, now) ? fp : null
  return {
    valid_until: new Date(validUntilOf({ now, registryAt, codeReadAt: served ? Date.parse(served.read_at) : null, slotsReadAt: served ? Date.parse(served.slots_read_at) : null, registryFreshS })).toISOString(),
    checked_block: served ? served.block : null,
    code_fingerprint: served,
    code_fingerprint_status: !on ? 'off' : served ? 'read' : 'unavailable',
  }
}

/** The earliest of some valid_until values (ISO), for a batch: the batch holds as long as its shortest answer. Null with none. */
export function earliestValidUntil (list) {
  const t = (list || []).map((x) => Date.parse(x)).filter(Number.isFinite)
  return t.length ? new Date(Math.min(...t)).toISOString() : null
}

/**
 * The check an agent makes before it signs, against its own node's answers at the block it will sign on:
 * `code` = eth_getCode(token); `slot` = eth_getStorageAt(token, fingerprint.slot) when the fingerprint names a slot;
 * `beaconImplementation` = eth_call(fingerprint.beacon, implementation()) for a beacon proxy; `implementationCode` =
 * eth_getCode(fingerprint.implementation) when it names one. Pure; the same rule the docs give.
 * @returns {{ ok: boolean, reason: string|null }}
 */
export function matchesFingerprint (fp, { code, slot = null, beaconImplementation = null, implementationCode = null }) {
  if (!fp || fp.scheme !== FINGERPRINT_SCHEME) return { ok: false, reason: 'no_fingerprint' }
  if (codeKeccak(code) !== fp.code_keccak) return { ok: false, reason: 'token_code_changed' }
  if (!fp.slot) return { ok: true, reason: null }
  const named = implementationOf(slot ?? ZERO32)
  if (named === undefined) return { ok: false, reason: 'slot_not_an_address' }
  if (fp.beacon) {
    if (named !== fp.beacon) return { ok: false, reason: 'beacon_changed' }
    if (implementationOf(beaconImplementation) !== fp.implementation) return { ok: false, reason: 'implementation_changed' }
  } else if (named !== fp.implementation) return { ok: false, reason: 'implementation_changed' }
  if (codeKeccak(implementationCode) !== fp.implementation_code_keccak) return { ok: false, reason: 'implementation_code_changed' }
  return { ok: true, reason: null }
}
