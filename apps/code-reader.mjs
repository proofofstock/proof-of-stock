// apps/code-reader.mjs: the reads behind code_fingerprint (evm/core/stocks/code-fingerprint.mjs): for every token a
// chain's fresh issuer lists name, keccak256 of its runtime code and, when that code can DELEGATECALL, the proxy slots
// (PROXY_SLOTS: EIP-1967 implementation and beacon, EIP-1822, OpenZeppelin's legacy slot) at one block, the beacon's
// implementation() for a beacon proxy, and keccak256 of the delegate target's code. Run in the site's registry refresh
// cycle (apps/stocks-web.mjs); a request reads the last reading from memory and never calls out.
//
// ⚠ READ-ONLY. eth_blockNumber, eth_getStorageAt, eth_getCode and eth_call (implementation() on a beacon) only. Every
//   outside call goes through the `fetchImpl` handed in, so a test hands in a fake node and npm test makes no call out.
// ⚠ ONE HEAD AND ONE BATCH A CYCLE, IN STEADY STATE. The head is pinned once (eth_blockNumber), and every read of the
//   cycle is made at that number: the proxy slots of every token whose code can delegate, the code of every address not
//   read yet, and implementation() of every beacon seen last cycle, in one JSON-RPC batch (in chunks of CHUNK when the
//   lists are long). Only a beacon or a delegate target seen for the first time costs a follow-up at the same block.
//   Since EIP-6780 (Base and Arbitrum chains both have it) the code at an address that has code does not change, so its
//   hash is read once per chain and address; what an upgrade changes, a slot or a beacon's answer, is read every cycle.
//   Code that cannot DELEGATECALL runs only itself, and its slots are never read. An address with no code is never
//   kept: code can still arrive there.
// ⚠ THROUGH THE NODE CAP. A cycle takes one of simulate_buy's node answers (`permit`, apps/stocks-simulate.mjs
//   NODE_ANSWERS_PER_MIN) before its first call, and asks the host's node simulate_buy asks (rpcUrlOf). No permit, no
//   cycle: the last reading stays and ages out (CODE_FRESH_S), and answers say code_fingerprint_status 'unavailable'.
// ⚠ A FAILED CYCLE CHANGES NOTHING. Readings are replaced only by a whole cycle that answered every slot and code read; a
//   per-call error inside an HTTP 200, or a head behind the last reading's, fails the cycle (outside review, 10.12). A
//   beacon that does not answer leaves its tokens without a fingerprint in that cycle, counted. A failure is logged
//   with a fixed word, never a provider's text.
import { rpcUrlOf, NOT_YET, NOT_YET_TRIES, NOT_YET_PAUSE_MS } from '../scripts/stocks/onchain-pools.mjs'
import { PROXY_SLOTS, PROXY_KINDS, BEACON_IMPLEMENTATION_CALL, codeKeccak, hasDelegatecall, implementationOf, resolveProxy, fingerprintOf } from '../evm/core/stocks/code-fingerprint.mjs'

/** Calls per JSON-RPC batch. */
export const CHUNK = 200
export const RPC_TIMEOUT_MS = 10_000
/** The most bytes one batch answer may be (code answers are the large ones). */
export const MAX_ANSWER_BYTES = 16 * 1024 * 1024
/** The code hashes held, at most (tokens and implementations of every chain together). */
export const CODE_CACHE_MAX = 20_000
const ADDRESS = /^0x[0-9a-f]{40}$/
const QTY = /^0x[0-9a-f]{1,16}$/i
const EMPTY_CODE_KECCAK = codeKeccak('0x')

async function batchCall (fetchImpl, url, calls) {
  let r
  try {
    r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
      body: JSON.stringify(calls.map(([method, params], id) => ({ jsonrpc: '2.0', id, method, params }))) })
  } catch (_) { throw new Error('rpc_unreachable') }
  if (!r || !r.ok) throw new Error('rpc_http')
  const text = await r.text()
  if (text.length > MAX_ANSWER_BYTES) throw new Error('answer_too_large')
  let j
  try { j = JSON.parse(text) } catch (_) { throw new Error('bad_answer') }
  if (!Array.isArray(j)) throw new Error('bad_answer')
  const byId = new Map(j.map((x) => [x && x.id, x]))
  const out = calls.map((_, id) => { const x = byId.get(id); return x && !x.error && typeof x.result === 'string' ? x.result : null })
  // Whether a call failed because this node has not reached the pinned block yet (the next node of a public pool behind
  // the one that named the head): the chunk is then asked again (notYet in createCodeReader).
  out.notYet = j.some((x) => x && x.error && NOT_YET.test(String(x.error.message)))
  return out
}

/**
 * @param {object} o
 * @param {Function} o.fetchImpl
 * @param {object} [o.env]
 * @param {Function} [o.now]
 * @param {Function} [o.permit]   one node answer of the server's cap, or false when they are spent
 * @param {Function} [o.log]
 */
export function createCodeReader ({ fetchImpl, env = process.env, now = Date.now, permit = () => true, log = () => {}, notYetPauseMs = NOT_YET_PAUSE_MS } = {}) {
  const codes = new Map() // chain|address -> { hash, delegates }: non-empty runtime code, immutable since EIP-6780
  const readings = new Map() // chain -> { block, at, byAddress: Map(address -> fingerprint) }
  const beacons = new Map() // chain|token -> its beacon last cycle: asked implementation() in the next cycle's batch
  const running = new Map() // chain -> Promise
  const counters = { cycles: 0, failed: 0, skipped_no_permit: 0, calls: 0, beacon_unanswered: 0, not_yet_retries: 0 }
  const key = (chain, a) => `${chain}|${a}`

  async function cycle (chain, addresses) {
    const url = rpcUrlOf(chain, env).url
    if (!url) return
    const list = [...new Set(addresses.map((a) => String(a).toLowerCase()).filter((a) => ADDRESS.test(a)))]
    if (!list.length) return
    if (!permit()) { counters.skipped_no_permit++; return }
    const call = async (calls) => {
      const out = []
      for (let i = 0; i < calls.length; i += CHUNK) {
        const part = calls.slice(i, i + CHUNK)
        // ⚠ "BLOCK NOT FOUND" IS ASKED AGAIN, A BOUNDED NUMBER OF TIMES (peg audit, 05.12): a public RPC is a pool of nodes,
        //   and the one that gets the batch can be a block behind the one that named the head. NOT_YET_TRIES in all,
        //   notYetPauseMs apart; then the cycle fails as before and the last reading stays.
        let got = null
        for (let attempt = 1; ; attempt++) {
          counters.calls += part.length
          got = await batchCall(fetchImpl, url, part)
          if (!got.notYet || attempt >= NOT_YET_TRIES) break
          counters.not_yet_retries++
          await new Promise((resolve) => setTimeout(resolve, notYetPauseMs))
        }
        out.push(...got)
      }
      return out
    }
    const block = await headNumber(fetchImpl, url)
    const last = readings.get(chain)
    if (last && block < last.block) throw new Error('head_behind')
    const at = '0x' + block.toString(16)
    // The batch. Slots for every token whose code can delegate, or whose code is not read yet (it is read here too).
    const known = (a) => codes.get(key(chain, a))
    const needCode = list.filter((a) => !known(a))
    const slotted = list.filter((a) => !known(a) || known(a).delegates)
    const lastBeacons = [...new Set(slotted.map((a) => beacons.get(key(chain, a))).filter(Boolean))]
    const calls = [
      ...slotted.flatMap((a) => PROXY_KINDS.map((k) => ['eth_getStorageAt', [a, PROXY_SLOTS[k], at]])),
      ...needCode.map((a) => ['eth_getCode', [a, at]]),
      ...lastBeacons.map((b) => ['eth_call', [{ to: b, data: BEACON_IMPLEMENTATION_CALL }, at]]),
    ]
    const res = await call(calls)
    const nSlots = slotted.length * PROXY_KINDS.length
    // Every slot and every code read must have answered: else the cycle failed, and the last reading stays.
    if (res.slice(0, nSlots + needCode.length).some((x) => x == null)) throw new Error('rpc_error')
    const slots = new Map(slotted.map((a, i) => [a, Object.fromEntries(PROXY_KINDS.map((k, j) => [k, res[i * PROXY_KINDS.length + j]]))]))
    needCode.forEach((a, i) => keep(chain, a, res[nSlots + i]))
    const beaconAnswer = new Map(lastBeacons.map((b, i) => [b, res[nSlots + needCode.length + i]]))
    // Follow-ups at the same block, only for what is new: a beacon not asked yet, then targets whose code is not held.
    const beaconOf = (a) => (known(a)?.delegates ? implementationOf(slots.get(a)?.eip1967) ? null : implementationOf(slots.get(a)?.eip1967_beacon) : null)
    const newBeacons = [...new Set(slotted.map(beaconOf).filter((b) => b && !beaconAnswer.has(b)))]
    if (newBeacons.length) { const r2 = await call(newBeacons.map((b) => ['eth_call', [{ to: b, data: BEACON_IMPLEMENTATION_CALL }, at]])); newBeacons.forEach((b, i) => beaconAnswer.set(b, r2[i])) }
    const resolvedOf = (a) => resolveProxy({ delegates: known(a)?.delegates ?? null, slots: slots.get(a) || {}, beaconImplementation: beaconAnswer.get(beaconOf(a)) ?? null })
    const targets = [...new Set(list.map((a) => resolvedOf(a)?.implementation).filter((x) => x && !known(x)))]
    if (targets.length) {
      const r3 = await call(targets.map((a) => ['eth_getCode', [a, at]]))
      if (r3.some((x) => x == null)) throw new Error('rpc_error')
      targets.forEach((a, i) => keep(chain, a, r3[i]))
    }
    const readAt = now()
    const byAddress = new Map()
    for (const a of list) {
      const resolved = resolvedOf(a)
      const b = beaconOf(a)
      if (b) beacons.set(key(chain, a), b); else beacons.delete(key(chain, a))
      if (b && resolved === undefined) counters.beacon_unanswered++
      const fp = fingerprintOf({ address: a, tokenCodeKeccak: known(a)?.hash ?? null, resolved, implementationCodeKeccak: resolved?.implementation ? known(resolved.implementation)?.hash ?? null : null, block, readAt })
      if (fp) byAddress.set(a, fp)
    }
    readings.set(chain, { block, at: readAt, byAddress })
    counters.cycles++
  }
  /** The head's number (eth_blockNumber), the block every read of the cycle is made at. */
  async function headNumber (fetchImpl, url) {
    let r
    try { r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(RPC_TIMEOUT_MS), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }) }) } catch (_) { throw new Error('rpc_unreachable') }
    if (!r || !r.ok) throw new Error('rpc_http')
    let j
    try { j = await r.json() } catch (_) { throw new Error('bad_answer') }
    if (!j || !QTY.test(String(j.result)) || BigInt(j.result) === 0n) throw new Error('bad_answer')
    counters.calls++
    return Number(BigInt(j.result))
  }
  function keep (chain, address, code) {
    const h = typeof code === 'string' ? codeKeccak(code) : null
    if (!h || h === EMPTY_CODE_KECCAK) return
    if (codes.size >= CODE_CACHE_MAX) codes.delete(codes.keys().next().value)
    codes.set(key(chain, address), { hash: h, delegates: hasDelegatecall(code) })
  }

  return {
    /** Read a chain's addresses now; a cycle already running for the chain is not started twice. Never throws. */
    refresh (chain, addresses) {
      if (running.has(chain)) return running.get(chain)
      const p = cycle(chain, addresses || []).catch((e) => { counters.failed++; log(`[code] ${chain}: ${/^[a-z_]+$/.test(String(e && e.message)) ? e.message : 'failed'}`) }).finally(() => running.delete(chain))
      running.set(chain, p)
      return p
    },
    /** The last fingerprint read for an address on a chain, or null. Freshness is the caller's (bindingOf). */
    get (chain, address) { return readings.get(chain)?.byAddress.get(String(address || '').toLowerCase()) || null },
    /** For /api/status and the tests: the last cycle's block and time per chain, and the counters. */
    status () { return { chains: Object.fromEntries([...readings].map(([c, r]) => [c, { block: r.block, read_at: new Date(r.at).toISOString(), tokens: r.byAddress.size }])), codes_held: codes.size, ...counters } },
  }
}
