// apps/code-reader.mjs: the reads behind code_fingerprint (evm/core/stocks/code-fingerprint.mjs): for every token a
// chain's fresh issuer lists name, keccak256 of its runtime code and, when that code can DELEGATECALL, the proxy slots
// (PROXY_SLOTS: EIP-1967 implementation and beacon, EIP-1822, OpenZeppelin's legacy slot) at one block, the beacon's
// implementation() for a beacon proxy, and keccak256 of the delegate target's code. Run in the site's registry refresh
// cycle (apps/stocks-web.mjs); a request reads the last reading from memory and never calls out.
//
// ⚠ READ-ONLY. eth_blockNumber, eth_getLogs, eth_getBlockByNumber, eth_getStorageAt, eth_getCode and eth_call
//   (implementation() on a beacon) only. Every outside call goes through the `fetchImpl` handed in, so a test hands in a
//   fake node and npm test makes no call out.
// ⚠ CHECK CHEAPLY AND OFTEN, READ EXPENSIVELY ONLY ON A CHANGE (node budget, 14.12: reading every proxy slot of every
//   listed token every refresh made the code reader most of the host node's bill). Each cycle pins the head once
//   (eth_blockNumber) and asks eth_getLogs, from the block after the last reading to the head, for the proxy upgrade
//   events (UPGRADE_TOPICS: EIP-1967's Upgraded, BeaconUpgraded and AdminChanged, which OpenZeppelin's ERC1967, UUPS and
//   beacon contracts emit) of every listed token whose fingerprint names an EIP-1967 slot (CARRIED_PROXY_KINDS) and of
//   every beacon those tokens named. Only a token with an event, a token whose beacon has one, a token with no
//   fingerprint yet (new, never answered, or whose beacon did not answer) and a token of any other proxy kind (EIP-1822's
//   setter emits CodeUpdated, not these; the pre-1967 slot and an unknown proxy promise no event) has its slots read
//   again, at the pinned block; every other fingerprint is carried to the pinned block (carriedFingerprint: basis
//   'no_upgrade_event', its slots_read_block and slots_read_at kept), because no upgrade event was emitted in between. A
//   whole read of every slot, as every cycle did before, runs at most every FULL_READ_EVERY_MS: it catches a contract
//   that writes a slot without the event. A fingerprint whose slots are older than SLOTS_FRESH_S is not served, so a
//   whole read that keeps failing ages the answers out (code_fingerprint_status 'unavailable').
//   Since EIP-6780 (Base and Arbitrum chains both have it) the code at an address that has code does not change, so its
//   hash is read once per chain and address. Code that cannot DELEGATECALL runs only itself: its slots are never read
//   and it is not watched. An address with no code is never kept: code can still arrive there.
// ⚠ A LOGS READ THAT FAILS CARRIES NOTHING. Readings are moved to a newer block only by a logs read that answered every
//   window, at a node that showed, in the same batch, a head at or past the window's end (eth_blockNumber) and the
//   window's last block (eth_getBlockByNumber): an empty answer from a node that has not reached the window is no
//   evidence. A failed or
//   refused logs read turns the cycle into a whole read on the same node; if that fails too, the next node is asked; if
//   every node fails, the last reading stays and ages out (CODE_FRESH_S), and answers say code_fingerprint_status
//   'unavailable'. A gap wider than LOGS_GAP_MAX blocks (the site was down) is a whole read as well.
// ⚠ FREE NODES FIRST, THE HOST'S NODE LAST (owner, 10.12). A cycle is asked, whole, of one node at a time: the free
//   nodes of the chain (CODE_FREE_RPCS, or STP_CODE_RPC_FREE_<CHAIN>: comma separated https addresses, "off" for none),
//   then the host's own node (rpcUrlOf: STP_RPC_<CHAIN>, the keyed node simulate_buy asks), only when every free one
//   failed. The host's node is any node that is not one of the free ones. A cycle tells a node only the listed tokens'
//   addresses, never a buyer's. Each node's log span is honoured
//   (logs-limits.mjs: at most LOGS_SPAN, and at most what its operator serves for as many addresses as one read names);
//   a refusal of the width halves the window (logsFitting). The site reads no host log-range setting (deployment/layout.test.mjs): LOGS_SPAN is narrow enough
//   for every node asked.
// ⚠ A FREE NODE'S ANSWER IS CONFIRMED (outside review, 14.12). A free node is no one's promise: every slot and code
//   read a free node answers is read again, at the same block, from a second node of another operator (the next free
//   one, else the host's), and kept only when both agree, code and slots alike. A disagreement asks the next free node,
//   then the host's node, whose answer is kept; with no agreed answer nothing is kept and the next node is asked. A
//   logs answer is confirmed the same way by a second free node over the same window (its own head at or past the
//   window's end); the host's node is asked for logs only to settle a disagreement, and on a chain with one free node
//   its logs answer is taken alone, counted (`unconfirmed`), while its slot reads are still confirmed by the host's
//   node. On a chain of LOGS_ALONE_CHAINS (Robinhood Chain, 25.12: a second free node there, of another operator) the
//   first free node's logs answer (the chain's own public node, first in CODE_FREE_RPCS; a list the host names in
//   STP_CODE_RPC_FREE_<CHAIN> must put that public node first, or no answer is taken alone: aloneFor) is taken alone,
//   counted, also when no other free node answers it at all (an error, a refusal, a window older than its operator
//   serves keyless), never when one answers differently, and never the second's answer when the first failed (then
//   every slot is read): an outage of the second node costs what the chain
//   cost with one free node, not a whole read every cycle. With one free node and no host's node nothing is confirmed,
//   so nothing is kept: /api/status says so (free_nodes, host_node). The host's node is not confirmed. Each logs read
//   starts REORG_DEPTH blocks below the last reading.
// ⚠ THROUGH THE NODE CAP, FOR THE HOST'S NODE. Before its first call to the host's node a cycle takes one of
//   simulate_buy's node answers (`permit`, apps/stocks-simulate.mjs NODE_ANSWERS_PER_MIN, as an anonymous caller): the
//   cap guards the host's node, so a cycle the free nodes answered takes none. No permit, no call to it: the last
//   reading stays and ages out.
// ⚠ COUNTED BY NODE AND METHOD. Every call is counted per chain and UTC day, the host's node apart from the free ones,
//   by method (status(), /api/status code_reader), so stp-health can alert on a day's host calls past a budget.
// ⚠ A RESTART CARRIES ON FROM DISK (node budget, 15.12: every restart of stp-web read every slot and code again, and the
//   free nodes refused that whole read, so it fell to the host's paid node, once a deploy). With a state directory
//   (`dir`, STP_CODE_DIR on the host) each chain's reading, the code hashes and the beacons are written after every
//   cycle that answered (`code-reader-<chain>.json`, written whole and renamed into place), and read back once, before
//   the chain's first cycle. A restart then goes on as the next cycle would have: an events read from the kept block,
//   no code read again, a whole read only when FULL_READ_EVERY_MS has passed since the kept one or the gap is wider than
//   LOGS_GAP_MAX. A kept fingerprint is served under the same freshness rules as a new one. A file that is not whole and
//   well formed is not used at all: the cycle reads every slot, as without one.
// ⚠ A WHOLE READ FITS THE FREE NODES (15.12): Base's keyless nodes refuse 200-call batches at a quarter-second pace (429,
//   413, a per-second request limit), measured on a whole read of the Coinbase list. A free node is asked FREE_BATCH
//   calls at a time, at most one batch a FREE_PACE_MS, which two of them answered whole and agreed on.
// ⚠ A FAILED CYCLE CHANGES NOTHING. Readings are replaced only by a cycle that answered every slot and code read; a
//   per-call error inside an HTTP 200, or a head behind the last reading's, fails the cycle at that node (outside review,
//   10.12). A beacon that does not answer leaves its tokens without a fingerprint in that cycle, counted. A failure is
//   logged with a fixed word, never a provider's text.
import fs from 'node:fs'
import path from 'node:path'
import { rpcUrlOf, ONCHAIN, NOT_YET, NOT_YET_TRIES, NOT_YET_PAUSE_MS } from '../scripts/stocks/onchain-pools.mjs'
import { logsAddressesFor, logsFitting, isRangeRefusal } from '../scripts/stocks/rpc-operators.mjs'
import { logsLimitsFor, windowOf } from '../scripts/stocks/logs-limits.mjs'
import { DINARI_RPCS } from '../evm/core/stocks/registries.mjs'
import { keccak256 } from '../evm/core/stocks/evm-tx.mjs'
import { PROXY_SLOTS, PROXY_KINDS, BEACON_IMPLEMENTATION_CALL, FULL_READ_EVERY_S, FINGERPRINT_SCHEME, codeKeccak, hasDelegatecall, implementationOf, resolveProxy, fingerprintOf, carriedFingerprint } from '../evm/core/stocks/code-fingerprint.mjs'

/** Calls per JSON-RPC batch. */
export const CHUNK = 200
export const RPC_TIMEOUT_MS = 10_000
/** How much of an HTTP error's body is read for a node's refusal of a log window. */
const ERROR_BODY_CHARS = 64 * 1024
/** The most bytes one batch answer may be (code answers are the large ones). */
export const MAX_ANSWER_BYTES = 16 * 1024 * 1024
/** The code hashes held, at most (tokens and implementations of every chain together). */
export const CODE_CACHE_MAX = 20_000
/**
 * How often every slot is read whatever the logs say. Six hours: a contract that changes a slot without the standard
 * event is not how any proxy this site follows is written (OpenZeppelin's ERC1967, UUPS, legacy and beacon contracts
 * emit it on every change), so this is a backstop, not the signal; four whole reads a day cost what about an hour of
 * the old every-refresh read did, and six hours is the pool discovery's own cadence (DISCOVERY_EVERY_MS). A change
 * made without the event stays unseen at most this long, which docs/how-to/re-check-before-signing.md says.
 */
export const FULL_READ_EVERY_MS = FULL_READ_EVERY_S * 1000
/** The widest block window one eth_getLogs asks, before a node's own limit (logs-limits.mjs). */
export const LOGS_SPAN = 5_000
/** A gap since the last reading wider than this many blocks is read whole, not through the logs. */
export const LOGS_GAP_MAX = 20_000
/** How far below the last reading each logs read starts, so an event a reorg moved into those blocks is not missed. */
export const REORG_DEPTH = 64
/** Addresses per eth_getLogs (some nodes refuse a longer address list). */
export const LOGS_ADDRESSES = 100
const topicOf = (sig) => '0x' + keccak256(Buffer.from(sig, 'utf8')).toString('hex')
/** The proxy events that mean a slot or a beacon's answer may have changed (EIP-1967). */
export const UPGRADE_TOPICS = Object.freeze({
  Upgraded: topicOf('Upgraded(address)'),
  BeaconUpgraded: topicOf('BeaconUpgraded(address)'),
  AdminChanged: topicOf('AdminChanged(address,address)'),
})
const TOPIC_LIST = Object.values(UPGRADE_TOPICS)
/**
 * The proxy kinds whose fingerprint is carried while no upgrade event is seen: the EIP-1967 slots, set by OpenZeppelin's
 * ERC1967Utils, which emits Upgraded or BeaconUpgraded on every change (a beacon emits Upgraded on its own). Any other
 * kind is read every cycle: EIP-1822's setter emits CodeUpdated, and the pre-1967 slot and an unknown proxy promise none.
 */
export const CARRIED_PROXY_KINDS = Object.freeze(['eip1967', 'eip1967_beacon'])
/**
 * The pause before a logs batch a free node refused as too many requests (HTTP 429) is asked once more (16.12: one such
 * refusal from the second operator made a whole Base cycle read every slot). Asked once more only: a node that stays
 * busy fails the read as before.
 */
export const LOGS_BUSY_PAUSE_MS = 5_000
/** Calls per batch to a free node, and the least pause between two of its batches (see the header). */
export const FREE_BATCH = 20
export const FREE_PACE_MS = 1000
/** The state file's schema. */
export const STATE_VERSION = '1.0'
/**
 * Robinhood Chain's second free node: Blockmachine's keyless endpoint, run by another operator than the chain's own
 * public node and the host's keyed node (25.12). Probed before it was added, against what this reader asks: slots, code
 * and a beacon's implementation() at a block pinned a cycle back, eth_getLogs over a cycle's window with a hundred
 * addresses, FREE_BATCH-call batches FREE_PACE_MS apart, Node's own User-Agent. It serves keyless only the most recent
 * blocks (its refusal says how many): a logs window that starts deeper than that (after an outage of the site or of
 * the reading) is refused there and ends unconfirmed: the public node's answer taken alone, counted `unconfirmed`
 * (LOGS_ALONE_CHAINS), or, when the public node is not the cycle's node, a whole read. Its upstream was checked apart
 * from the chain's public node: its gateway answers web3_clientVersion as itself, its head runs ahead of the public
 * node's, and it serves state the public node no longer holds. The backends behind its gateway are not known (its
 * operator does not name them), which is why its answers count only as a confirmation, never alone. The results stay
 * outside git.
 */
export const ROBINHOOD_SECOND_FREE_RPC = 'https://rpc-robinhood.blockmachine.io'
/**
 * The free nodes a cycle asks first, per chain, in order, each paced (paceMs between two batches) and batched (batch
 * calls a batch). Base: the same keyless nodes the Dinari list reader asks (evm/core/stocks/registries.mjs DINARI_RPCS:
 * publicnode, Pocket, 1RPC, Blast, base.org), FREE_BATCH at a time, at least FREE_PACE_MS apart. Robinhood Chain: its
 * public node, then ROBINHOOD_SECOND_FREE_RPC, FREE_BATCH at a time, at least FREE_PACE_MS apart: two operators, neither
 * the host's keyed node's (code-reader.test.mjs).
 */
export const CODE_FREE_RPCS = Object.freeze({
  base: Object.freeze((DINARI_RPCS[8453] || []).map(({ url, paceMs }) => Object.freeze({ url, paceMs: Math.max(paceMs ?? 0, FREE_PACE_MS), batch: FREE_BATCH }))),
  robinhood: Object.freeze([
    Object.freeze({ url: ONCHAIN.robinhood.rpc, paceMs: 250 }),
    Object.freeze({ url: ROBINHOOD_SECOND_FREE_RPC, paceMs: FREE_PACE_MS, batch: FREE_BATCH }),
  ]),
})
/**
 * The chains whose logs answer from a free node is taken alone, counted (`unconfirmed`), when no other free node answers
 * it and the host's node is set: Robinhood Chain, where it was taken alone with one free node before its second came
 * (see the header). Never when another free node answers differently. Base is not one: five free nodes, and its logs are
 * confirmed or not taken.
 * @type {readonly string[]}
 */
export const LOGS_ALONE_CHAINS = Object.freeze(['robinhood'])
const ADDRESS = /^0x[0-9a-f]{40}$/
/** One address however it is written: no trailing slash, the scheme and host in lower case. */
const sameUrl = (u) => String(u).trim().replace(/\/+$/, '').replace(/^[a-z]+:\/\/[^/]+/i, (h) => h.toLowerCase())
const QTY = /^0x[0-9a-f]{1,16}$/i
const EMPTY_CODE_KECCAK = codeKeccak('0x')

const HEX32 = /^0x[0-9a-f]{64}$/
const isoOk = (x) => typeof x === 'string' && Number.isFinite(Date.parse(x))
const blockOk = (n) => Number.isSafeInteger(n) && n > 0
/** A kept fingerprint as fingerprintOf / carriedFingerprint write it, at or under the reading's block. */
function keptFingerprint (fp, block) {
  if (!fp || typeof fp !== 'object' || fp.scheme !== FINGERPRINT_SCHEME || !ADDRESS.test(String(fp.address)) || !HEX32.test(String(fp.code_keccak)) || typeof fp.digest !== 'string') return false
  if (fp.proxy != null && fp.proxy !== 'unknown' && !PROXY_KINDS.includes(fp.proxy)) return false
  if (fp.implementation != null && (!ADDRESS.test(String(fp.implementation)) || !HEX32.test(String(fp.implementation_code_keccak)))) return false
  if (!blockOk(fp.block) || !blockOk(fp.slots_read_block) || fp.slots_read_block > fp.block || fp.block > block) return false
  return isoOk(fp.read_at) && isoOk(fp.slots_read_at) && typeof fp.basis === 'string'
}
/**
 * A chain's state file as the reader keeps it, or null when any part of it is not what save() writes: then nothing of
 * it is used.
 */
export function stateOf (chain, j) {
  if (!j || typeof j !== 'object' || j._schema_version !== STATE_VERSION || j.chain !== chain) return null
  if (!blockOk(j.block) || !Number.isFinite(j.at) || !Number.isFinite(j.full_at) || j.full_at > j.at || !['full', 'events'].includes(j.mode)) return null
  if (!Array.isArray(j.fingerprints) || !Array.isArray(j.codes) || !Array.isArray(j.beacons)) return null
  if (!j.fingerprints.every((fp) => keptFingerprint(fp, j.block))) return null
  if (!j.codes.every((c) => Array.isArray(c) && c.length === 3 && ADDRESS.test(String(c[0])) && HEX32.test(String(c[1])) && c[1] !== EMPTY_CODE_KECCAK && typeof c[2] === 'boolean')) return null
  if (!j.beacons.every((b) => Array.isArray(b) && b.length === 2 && ADDRESS.test(String(b[0])) && ADDRESS.test(String(b[1])))) return null
  // A fingerprint is kept only beside its token's code hash: a reading whose code is missing is not whole.
  const codeOf = new Map(j.codes.map(([a, h, d]) => [a, { hash: h, delegates: d }]))
  if (!j.fingerprints.every((fp) => codeOf.get(fp.address)?.hash === fp.code_keccak)) return null
  return {
    reading: { block: j.block, at: j.at, fullAt: j.full_at, byAddress: new Map(j.fingerprints.map((fp) => [fp.address, fp])), mode: j.mode, host: Boolean(j.host), everyCycle: Number.isSafeInteger(j.every_cycle) ? j.every_cycle : 0 },
    codes: [...codeOf],
    beacons: j.beacons.map(([a, b]) => [a, b]),
  }
}

/**
 * Why an events read failed, in a closed word: the node behind the window (logs_behind), an answer that is not a list of
 * logs (bad_answer), no second node agreeing (unconfirmed), two answers that differ (nodes_disagree), or a node's error
 * or refusal (node_error). Never a node's own words, which may carry its address.
 */
export const LOGS_FAILURES = Object.freeze(['logs_behind', 'bad_answer', 'unconfirmed', 'nodes_disagree', 'node_error'])
export const logsFailureOf = (e) => { const m = String(e?.message ?? ''); return LOGS_FAILURES.includes(m) ? m : 'node_error' }

/** One JSON-RPC batch: each call's result (null on an error or no answer), with the errors' own words beside them. */
async function batchCall (fetchImpl, url, calls) {
  let r
  try {
    r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
      body: JSON.stringify(calls.map(([method, params], id) => ({ jsonrpc: '2.0', id, method, params }))) })
  } catch (_) { throw new Error('rpc_unreachable') }
  if (!r || !r.ok) {
    // ⚠ A refusal of a log window's width can come with an HTTP error (dRPC, 500 and code 22): its words are kept, so
    //   logsFitting narrows the window. Any other HTTP error is one, whatever it says.
    let words = null
    try { words = [JSON.parse((await r.text()).slice(0, ERROR_BODY_CHARS))].flat().map((x) => String(x?.error?.message ?? '')).find(isRangeRefusal) } catch (_) {}
    throw Object.assign(new Error(words ?? 'rpc_http'), { status: r ? r.status : null })
  }
  const text = await r.text()
  if (text.length > MAX_ANSWER_BYTES) throw new Error('answer_too_large')
  let j
  try { j = JSON.parse(text) } catch (_) { throw new Error('bad_answer') }
  if (!Array.isArray(j)) throw new Error('bad_answer')
  const byId = new Map(j.map((x) => [x && x.id, x]))
  const out = calls.map((_, id) => { const x = byId.get(id); return x && !x.error && x.result != null ? x.result : null })
  // The errors' words, for a caller that reads them (a log window too wide); never logged or shown.
  out.errors = calls.map((_, id) => { const x = byId.get(id); return x && x.error ? String(x.error.message ?? '') : null })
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
 * @param {Function} [o.permit]   one node answer of the server's cap, or false when they are spent (the host's node only)
 * @param {Function} [o.log]
 * @param {object} [o.freeRpcs]   chain -> [{ url, paceMs }]: the free nodes, asked first (CODE_FREE_RPCS)
 * @param {number|null} [o.paceMs] replaces every free node's own pause between batches (tests)
 * @param {string|null} [o.dir]    where each chain's reading is kept across restarts (STP_CODE_DIR), or null
 */
export function createCodeReader ({ fetchImpl, env = process.env, now = Date.now, permit = () => true, log = () => {}, notYetPauseMs = NOT_YET_PAUSE_MS, freeRpcs = CODE_FREE_RPCS, paceMs = null, dir = null } = {}) {
  const codes = new Map() // chain|address -> { hash, delegates }: non-empty runtime code, immutable since EIP-6780
  const readings = new Map() // chain -> { block, at, fullAt, byAddress: Map(address -> fingerprint) }
  const beacons = new Map() // chain|token -> its beacon last cycle: asked implementation() in the next read of the token
  const running = new Map() // chain -> Promise
  // Why a chain's last events read failed, in a closed word (LOGS_FAILURES), and why its confirmation failed when it was
  // not confirmed: shown in chainStatus, so a chain that reads in whole every cycle says why.
  const logsFailure = new Map()
  const counters = { cycles: 0, full_reads: 0, event_reads: 0, failed: 0, node_failed: 0, logs_failed: 0, skipped_no_permit: 0, calls: 0, beacon_unanswered: 0, not_yet_retries: 0, busy_retries: 0, reread_on_event: 0, confirmed: 0, confirm_failed: 0, disagreed: 0, unconfirmed: 0 }
  const usage = new Map() // chain -> { day, host: { method: n }, free: { method: n } }
  const key = (chain, a) => `${chain}|${a}`
  const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10)

  function count (chain, node, method, n = 1) {
    counters.calls += n
    const day = dayOf(now())
    let u = usage.get(chain)
    if (!u || u.day !== day) { u = { day, host: {}, free: {} }; usage.set(chain, u) }
    const side = node.host ? u.host : u.free
    side[method] = (side[method] || 0) + n
  }

  /** The nodes of a chain, in the order they are asked: the free ones, then the host's own. */
  function nodesOf (chain) {
    const raw = env[`STP_CODE_RPC_FREE_${String(chain).toUpperCase()}`]
    const free = raw == null || raw === ''
      ? (freeRpcs[chain] || []).map((n) => ({ url: n.url, paceMs: n.paceMs ?? 250, batch: n.batch ?? CHUNK }))
      : String(raw).trim() === 'off' ? [] : String(raw).split(',').map((x) => x.trim()).filter((x) => /^https:\/\/[^\s,]+$/.test(x)).map((url) => ({ url, paceMs: FREE_PACE_MS, batch: FREE_BATCH, fromEnv: true }))
    const own = rpcUrlOf(chain, env)
    const nodes = []
    const seen = new Set()
    for (const n of free) if (n.url && !seen.has(sameUrl(n.url))) { seen.add(sameUrl(n.url)); nodes.push({ ...n, host: false }) }
    // The host's node: any node that is not a free one (STP_RPC_<CHAIN>, billed per call), asked last. Unset, the
    // chain's own public node is a free one already.
    if (own.url && !seen.has(sameUrl(own.url))) nodes.push({ url: own.url, paceMs: 0, host: true })
    return nodes
  }

  /** A chain's state file. */
  const stateFile = (chain) => path.join(dir, `code-reader-${chain}.json`)
  const loaded = new Set()
  /**
   * The chain's kept reading, read once, before its first cycle: kept only when every part of it is well formed, else
   * nothing of it (the cycle then reads every slot). Never throws.
   */
  function load (chain) {
    if (!dir || loaded.has(chain)) return
    loaded.add(chain)
    let j
    try { j = JSON.parse(fs.readFileSync(stateFile(chain), 'utf8')) } catch (e) { if (e && e.code !== 'ENOENT') log(`[code] ${chain}: state_unreadable`); return }
    const st = stateOf(chain, j)
    if (!st) { log(`[code] ${chain}: state_unreadable`); return }
    for (const [a, e] of st.codes) if (!codes.has(key(chain, a))) keepEntry(chain, a, e)
    for (const [a, b] of st.beacons) if (!beacons.has(key(chain, a))) beacons.set(key(chain, a), b)
    if (!readings.has(chain)) readings.set(chain, st.reading)
  }
  /** Write the chain's reading, its code hashes and its beacons, whole: a temporary file renamed into place. Never throws. */
  function save (chain) {
    if (!dir) return
    const r = readings.get(chain)
    if (!r) return
    const pre = chain + '|'
    const body = {
      _schema_version: STATE_VERSION, chain, block: r.block, at: r.at, full_at: r.fullAt, mode: r.mode, host: r.host, every_cycle: r.everyCycle,
      fingerprints: [...r.byAddress.values()],
      codes: [...codes].filter(([k]) => k.startsWith(pre)).map(([k, e]) => [k.slice(pre.length), e.hash, e.delegates]),
      beacons: [...beacons].filter(([k]) => k.startsWith(pre)).map(([k, b]) => [k.slice(pre.length), b]),
    }
    const f = stateFile(chain), tmp = f + '.tmp'
    try {
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(tmp, JSON.stringify(body))
      fs.renameSync(tmp, f)
    } catch (_) { log(`[code] ${chain}: state_unwritten`) }
  }

  async function cycle (chain, addresses) {
    load(chain)
    const list = [...new Set(addresses.map((a) => String(a).toLowerCase()).filter((a) => ADDRESS.test(a)))]
    if (!list.length) return
    const nodes = nodesOf(chain)
    if (!nodes.length) return
    // The cap guards the host's node: a permit is taken right before it is first asked in a cycle, and never for a free
    // node; refused, the host's node is not asked in that cycle.
    let hostAsk = null
    const ctx = { nodes, mayAskHost: () => { if (hostAsk == null) { hostAsk = Boolean(permit()); if (!hostAsk) counters.skipped_no_permit++ } return hostAsk } }
    let lastError = null
    for (const node of nodes) {
      if (node.host && !ctx.mayAskHost()) { if (lastError) throw lastError; return }
      try { await cycleOn(chain, list, node, ctx); return } catch (e) {
        lastError = e
        counters.node_failed++
      }
    }
    throw lastError
  }

  /** A node's batched caller: CHUNK calls a batch, paced, each counted, "not yet" asked again. */
  function callerOf (chain, node) {
    const url = node.url
    const pause = paceMs ?? node.paceMs ?? 0
    const size = Math.max(1, Math.min(CHUNK, node.batch ?? CHUNK))
    return async (calls) => {
      const out = []
      for (let i = 0; i < calls.length; i += size) {
        if (i > 0 && pause > 0) await new Promise((resolve) => setTimeout(resolve, pause))
        const part = calls.slice(i, i + size)
        // ⚠ "BLOCK NOT FOUND" IS ASKED AGAIN, A BOUNDED NUMBER OF TIMES (peg audit, 05.12): a public RPC is a pool of nodes,
        //   and the one that gets the batch can be a block behind the one that named the head. NOT_YET_TRIES in all,
        //   notYetPauseMs apart; then the cycle fails as before and the last reading stays.
        let got = null
        for (let attempt = 1; ; attempt++) {
          for (const [m] of part) count(chain, node, m)
          got = await batchCall(fetchImpl, url, part)
          if (!got.notYet || attempt >= NOT_YET_TRIES) break
          counters.not_yet_retries++
          await new Promise((resolve) => setTimeout(resolve, notYetPauseMs))
        }
        out.push(...got)
      }
      return out
    }
  }

  /**
   * Whether `node`'s logs answer may be taken alone on `chain` (LOGS_ALONE_CHAINS): only when it is the cycle's node and
   * the chain's first free node, so a cycle the first one failed (its head, a head behind, a slot read) falls through to
   * the next free node, whose answer never is; and, for a free list the host names (STP_CODE_RPC_FREE_<CHAIN>), only when
   * that first node is the chain's own public node (ONCHAIN): a list that puts another node first takes none alone.
   * @param {string} chain
   * @param {{ url: string, host: boolean, fromEnv?: boolean }} node
   * @param {{ nodes: Array<{ url: string, host: boolean }> }} ctx
   * @returns {boolean}
   */
  function aloneFor (chain, node, ctx) {
    if (!LOGS_ALONE_CHAINS.includes(chain) || node !== ctx.nodes.find((n) => !n.host)) return false
    const pub = ONCHAIN[chain]?.rpc
    return !node.fromEnv || (pub != null && sameUrl(node.url) === sameUrl(pub))
  }

  async function cycleOn (chain, list, node, ctx) {
    const block = await headNumber(chain, node)
    const last = readings.get(chain)
    if (last && block < last.block) throw new Error('head_behind')
    const at = '0x' + block.toString(16)
    const known = (a) => codes.get(key(chain, a))
    // Which tokens are read now: every one in a whole read; else those the logs name, and those with no fingerprint.
    let full = !last || now() - last.fullAt >= FULL_READ_EVERY_MS || block - last.block > LOGS_GAP_MAX
    let toRead = list
    if (!full) {
      // Carried while no event is seen: a token with a fingerprint whose code runs only itself, or whose fingerprint names
      // an EIP-1967 slot. Every other token is read again.
      const carried = (a) => { const c = known(a); const fp = last.byAddress.get(a); return Boolean(c && fp && (!c.delegates || CARRIED_PROXY_KINDS.includes(fp.proxy))) }
      const watchedTokens = list.filter((a) => known(a)?.delegates && carried(a))
      const watched = [...new Set([...watchedTokens, ...watchedTokens.map((a) => beacons.get(key(chain, a))).filter(Boolean)])]
      let changed = null
      // ⚠ The window starts REORG_DEPTH blocks below the last reading, so an event a reorg moved is still seen; an
      //   empty answer is confirmed by a second free node (agreed): one lying node cannot hide an upgrade.
      const from = Math.max(1, last.block + 1 - REORG_DEPTH)
      const why = {}
      try { changed = await agreed(chain, node, ctx, (n) => upgradeEvents(chain, n, watched, from, block), (s) => JSON.stringify([...s].sort()), { hostConfirms: false, why, firstFromAny: true, alone: aloneFor(chain, node, ctx) }) } catch (e) {
        // ⚠ No logs, no carrying: this cycle reads every slot instead, so no reading is moved on unread.
        counters.logs_failed++
        logsFailure.set(chain, { reason: logsFailureOf(e), confirm: why.confirm ? logsFailureOf(why.confirm) : null, at: now() })
        full = true
      }
      if (!full) {
        const pick = new Set(list.filter((a) => {
          if (!carried(a)) return true
          const b = beacons.get(key(chain, a))
          return changed.has(a) || (b != null && changed.has(b))
        }))
        toRead = list.filter((a) => pick.has(a))
        counters.reread_on_event += list.filter((a) => carried(a) && pick.has(a)).length
      }
    }
    const readSet = new Set(toRead)
    const read = toRead.length ? await confirmedRead(chain, toRead, at, block, node, ctx) : new Map()
    const readAt = now()
    const byAddress = new Map()
    for (const a of list) {
      if (readSet.has(a)) { const fp = read.get(a); if (fp) byAddress.set(a, fp); continue }
      // No upgrade event since the last reading: the same fingerprint holds at the pinned block, and says so.
      const fp = carriedFingerprint(last.byAddress.get(a), { block, readAt })
      if (fp) byAddress.set(a, fp)
    }
    // Fingerprints of a kind that is never carried: read every cycle, so few is the point (status, /api/status).
    const everyCycle = [...byAddress.values()].filter((fp) => fp.proxy && !CARRIED_PROXY_KINDS.includes(fp.proxy)).length
    readings.set(chain, { block, at: readAt, fullAt: full ? readAt : last.fullAt, byAddress, mode: full ? 'full' : 'events', host: node.host, everyCycle })
    save(chain)
    counters.cycles++
    if (full) counters.full_reads++; else counters.event_reads++
  }

  /**
   * The watched addresses that emitted an upgrade event in [from, to], as a Set. Throws when any window is not read
   * whole: an error, a refusal that cannot be narrowed, an answer that is not a list of logs, or a node that does not
   * hold the window's last block.
   */
  async function upgradeEvents (chain, node, watched, from, to) {
    const changed = new Set()
    if (from > to || !watched.length) return changed
    // ⚠ Groups as wide as the node's operator takes (logsAddressesFor: publicnode.com ten, 16.12), and batches no larger
    //   than the node's own (its head and the window's block in each, so every part is checked against the window).
    const per = logsAddressesFor(node.url, LOGS_ADDRESSES)
    // The host's node on Robinhood Chain limits addresses times blocks (28.12): the more addresses, the narrower the window.
    const span = windowOf(logsLimitsFor(chain, node.url, LOGS_SPAN), Math.min(per, watched.length))
    const groups = []
    for (let i = 0; i < watched.length; i += per) groups.push(watched.slice(i, i + per))
    const room = Math.max(1, (node.batch ?? CHUNK) - 2)
    const pause = paceMs ?? node.paceMs ?? 0
    const ask = async (f, t) => {
      const logs = []
      for (let i = 0; i < groups.length; i += room) {
        if (i > 0 && pause > 0) await new Promise((resolve) => setTimeout(resolve, pause))
        logs.push(...await askPart(f, t, groups.slice(i, i + room)))
      }
      return logs
    }
    const askPart = async (f, t, groups) => {
      const hex = (n) => '0x' + n.toString(16)
      const calls = [['eth_blockNumber', []], ['eth_getBlockByNumber', [hex(t), false]], ...groups.map((g) => ['eth_getLogs', [{ fromBlock: hex(f), toBlock: hex(t), address: g, topics: [TOPIC_LIST] }]])]
      const headOf = (x) => (QTY.test(String(x)) ? Number(BigInt(x)) : -1)
      let got
      let busy = false
      for (let attempt = 1; ; attempt++) {
        for (const [m] of calls) count(chain, node, m)
        try { got = await batchCall(fetchImpl, node.url, calls) } catch (e) {
          if (e.status !== 429 || busy) throw e
          busy = true
          counters.busy_retries++
          await new Promise((resolve) => setTimeout(resolve, paceMs ?? LOGS_BUSY_PAUSE_MS))
          for (const [m] of calls) count(chain, node, m)
          got = await batchCall(fetchImpl, node.url, calls)
        }
        // A refusal is not asked again (a window too wide is narrowed by logsFitting); a node behind the window is.
        const refused = got.errors.some((m) => m != null && !NOT_YET.test(m))
        const behind = got.notYet || got[1] == null || headOf(got[0]) < t
        if (refused || !behind || attempt >= NOT_YET_TRIES) break
        counters.not_yet_retries++
        await new Promise((resolve) => setTimeout(resolve, notYetPauseMs))
      }
      const refusal = got.errors.find((m) => m != null)
      if (refusal != null) throw new Error(refusal)
      // ⚠ An empty answer counts only from a node whose own head, in the same batch, is at or past the window's end.
      if (headOf(got[0]) < t) throw new Error('logs_behind')
      if (!got[1] || typeof got[1] !== 'object' || Number(BigInt(String(got[1].number ?? '0x0'))) !== t) throw new Error('logs_behind')
      const logs = []
      for (let i = 2; i < got.length; i++) {
        if (!Array.isArray(got[i])) throw new Error('bad_answer')
        logs.push(...got[i])
      }
      return logs
    }
    let cursor = from
    while (cursor <= to) {
      const end = Math.min(to, cursor + span - 1)
      const { logs, to: readTo } = await logsFitting(ask, cursor, end)
      if (!(readTo >= cursor && readTo <= end)) throw new Error('bad_answer')
      for (const l of logs) {
        const a = String(l?.address ?? '').toLowerCase()
        if (!ADDRESS.test(a) || !Array.isArray(l.topics)) throw new Error('bad_answer')
        if (l.removed === true) continue
        if (TOPIC_LIST.includes(String(l.topics[0]).toLowerCase())) changed.add(a)
      }
      cursor = readTo + 1
    }
    return changed
  }

  /**
   * The fingerprints of `list` read on a node and, for a free node, confirmed on a second one (see the header). Kept
   * (codes, beacons) only once confirmed. Throws when no second node answers, or nodes disagree with no host to settle it.
   */
  async function confirmedRead (chain, list, at, block, node, ctx) {
    const r = await agreed(chain, node, ctx, (n) => readSlots(chain, list, at, block, callerOf(chain, n)), readingSig)
    commit(chain, r)
    return r.fps
  }
  /**
   * One answer two nodes agree on (see the header): `read(node)` on `node`, then on the others, free ones first, until
   * a second node of another operator gives the same answer (`sig`). A disagreement asks the next free node, then the
   * host's node, whose answer is kept. The host's node's own answer needs no second. `hostConfirms` false: the host's
   * node is asked only to settle a disagreement, and a free node with no other free node on its chain is taken alone,
   * counted (the logs on a chain with one free node). `alone` (with hostConfirms false): the cycle's own node's answer
   * taken alone, counted, also when other free nodes are there but none of them answered (LOGS_ALONE_CHAINS); never the
   * answer of a next free node that stood in for it (`alone` is not passed on). Throws when no answer is agreed.
   * @param {string} chain
   * @param {{ url: string, host: boolean }} node
   * @param {{ nodes: Array<{ url: string, host: boolean }>, mayAskHost: () => boolean }} ctx
   * @param {(node: { url: string, host: boolean }) => Promise<any>} read
   * @param {(answer: any) => string} sig
   * @param {{ hostConfirms?: boolean, why?: { first?: unknown, confirm?: unknown }, firstFromAny?: boolean, alone?: boolean }} [opts]
   * @returns {Promise<any>}
   */
  async function agreed (chain, node, ctx, read, sig, { hostConfirms = true, why = {}, firstFromAny = false, alone = false } = {}) {
    // `firstFromAny`: when the cycle's node fails this read, the next free node that answers it is the first answer
    // instead (16.12: one node's refusal of the logs made every Base cycle read in whole). It still needs a second.
    let first
    try { first = await read(node) } catch (e) {
      const next = firstFromAny && !node.host ? ctx.nodes.slice(ctx.nodes.indexOf(node) + 1).find((n) => !n.host) : null
      if (!next) throw e
      why.first = e
      return agreed(chain, next, ctx, read, sig, { hostConfirms, why, firstFromAny })
    }
    if (node.host) return first
    const i = ctx.nodes.indexOf(node)
    const others = [...ctx.nodes.slice(i + 1), ...ctx.nodes.slice(0, i)].sort((x, y) => Number(x.host) - Number(y.host))
    const answers = [[sig(first), first]]
    for (const other of others) {
      if (other.host && !hostConfirms && answers.length === 1) continue
      if (other.host && !ctx.mayAskHost()) continue
      let r
      try { r = await read(other) } catch (e) { counters.confirm_failed++; why.confirm = e; continue }
      const s = sig(r)
      if (other.host) { if (answers.some(([x]) => x === s)) counters.confirmed++; else { counters.disagreed++; log(`[code] ${chain}: nodes_disagree`) } return r }
      const same = answers.find(([x]) => x === s)
      if (same) { counters.confirmed++; return same[1] }
      counters.disagreed++
      log(`[code] ${chain}: nodes_disagree`)
      answers.push([s, r])
    }
    // Alone only beside a host's node: with no other node at all there is no one to settle anything, so nothing is taken.
    // One answer here means no other free node answered (an answer that differs is a second one): on a chain of
    // LOGS_ALONE_CHAINS that is taken as on a chain with one free node.
    if (answers.length === 1 && !hostConfirms && others.some((n) => n.host) && (others.every((n) => n.host) || alone)) { counters.unconfirmed++; return first }
    throw new Error(answers.length > 1 ? 'nodes_disagree' : 'unconfirmed')
  }
  /** What a slot reading says, for agreed(): every token's fingerprint, the code read for it, and the beacons named. */
  function readingSig (r) {
    return JSON.stringify([
      [...r.fps].map(([a, fp]) => [a, fp.digest, fp.proxy, fp.slot, fp.block]).sort(),
      [...r.staged].map(([a, e]) => [a, e.hash, e.delegates]).sort(),
      [...r.beaconsOf].sort(),
    ])
  }
  /** Keep a confirmed reading's new code and the beacons its tokens named. */
  function commit (chain, r) {
    for (const [a, e] of r.staged) keepEntry(chain, a, e)
    for (const [a, b] of r.beaconsOf) { if (b) beacons.set(key(chain, a), b); else beacons.delete(key(chain, a)) }
    counters.beacon_unanswered += r.unanswered
  }

  /**
   * The fingerprints of `list` read at one block: slots, new code, beacons, then targets not held. Throws on a gap.
   * Changes nothing it holds: the new code and the beacons come back staged, for commit().
   */
  async function readSlots (chain, list, at, block, call) {
    const staged = new Map()
    const known = (a) => staged.get(a) || codes.get(key(chain, a))
    const keep = (_chain, a, code) => { const e = codeEntry(code); if (e) staged.set(a, e) }
    // The batch. Slots for every token whose code can delegate, or whose code is not read yet (it is read here too).
    const needCode = list.filter((a) => !known(a))
    const slotted = list.filter((a) => !known(a) || known(a).delegates)
    const lastBeacons = [...new Set(slotted.map((a) => beacons.get(key(chain, a))).filter(Boolean))]
    const calls = [
      ...slotted.flatMap((a) => PROXY_KINDS.map((k) => ['eth_getStorageAt', [a, PROXY_SLOTS[k], at]])),
      ...needCode.map((a) => ['eth_getCode', [a, at]]),
      ...lastBeacons.map((b) => ['eth_call', [{ to: b, data: BEACON_IMPLEMENTATION_CALL }, at]]),
    ]
    const res = calls.length ? await call(calls) : []
    const nSlots = slotted.length * PROXY_KINDS.length
    // Every slot and every code read must have answered: else the cycle failed, and the last reading stays.
    if (res.slice(0, nSlots + needCode.length).some((x) => typeof x !== 'string')) throw new Error('rpc_error')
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
      if (r3.some((x) => typeof x !== 'string')) throw new Error('rpc_error')
      targets.forEach((a, i) => keep(chain, a, r3[i]))
    }
    const readAt = now()
    const fps = new Map()
    const beaconsOf = new Map()
    let unanswered = 0
    for (const a of list) {
      const resolved = resolvedOf(a)
      const b = beaconOf(a)
      beaconsOf.set(a, b || null)
      if (b && resolved === undefined) unanswered++
      const fp = fingerprintOf({ address: a, tokenCodeKeccak: known(a)?.hash ?? null, resolved, implementationCodeKeccak: resolved?.implementation ? known(resolved.implementation)?.hash ?? null : null, block, readAt })
      if (fp) fps.set(a, fp)
    }
    return { fps, staged, beaconsOf, unanswered }
  }
  /** The head's number (eth_blockNumber), the block every read of the cycle is made at. */
  async function headNumber (chain, node) {
    let r
    count(chain, node, 'eth_blockNumber')
    try { r = await fetchImpl(node.url, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(RPC_TIMEOUT_MS), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }) }) } catch (_) { throw new Error('rpc_unreachable') }
    if (!r || !r.ok) throw new Error('rpc_http')
    let j
    try { j = await r.json() } catch (_) { throw new Error('bad_answer') }
    if (!j || !QTY.test(String(j.result)) || BigInt(j.result) === 0n) throw new Error('bad_answer')
    return Number(BigInt(j.result))
  }
  /** What is held of non-empty code: its hash and whether it can delegate; null for no code. */
  function codeEntry (code) {
    const h = typeof code === 'string' ? codeKeccak(code) : null
    if (!h || h === EMPTY_CODE_KECCAK) return null
    return { hash: h, delegates: hasDelegatecall(code) }
  }
  function keepEntry (chain, address, e) {
    if (codes.size >= CODE_CACHE_MAX && !codes.has(key(chain, address))) codes.delete(codes.keys().next().value)
    codes.set(key(chain, address), e)
  }
  /** A chain's calls today (UTC), the host's node by method and in all, and the free nodes'. */
  function usageOf (chain) {
    const day = dayOf(now())
    const u = usage.get(chain)
    const live = u && u.day === day ? u : { day, host: {}, free: {} }
    const sum = (o) => Object.values(o).reduce((s, n) => s + n, 0)
    return { day, host_calls: sum(live.host), host_calls_by_method: { ...live.host }, free_calls: sum(live.free), free_calls_by_method: { ...live.free } }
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
    /** One chain for /api/status: its last reading and today's calls, by node and method. */
    chainStatus (chain) {
      const logsOut = (c) => { const f = logsFailure.get(c); return f ? { reason: f.reason, confirm: f.confirm, at: new Date(f.at).toISOString() } : null }
      const r = readings.get(chain)
      // Which nodes there are, never their addresses: with one free node and no host's node, no reading is confirmed.
      const nodes = nodesOf(chain)
      return { free_nodes: nodes.filter((n) => !n.host).length, host_node: nodes.some((n) => n.host), block: r ? r.block : null, read_at: r ? new Date(r.at).toISOString() : null, full_read_at: r ? new Date(r.fullAt).toISOString() : null, last_mode: r ? r.mode : null, last_by_host: r ? r.host : null, read_every_cycle: r ? r.everyCycle : null, logs_failed_last: logsOut(chain), ...usageOf(chain) }
    },
    /** For the tests: the last cycle's block and time per chain, today's calls, and the counters. */
    status () { return { chains: Object.fromEntries([...readings].map(([c, r]) => [c, { block: r.block, read_at: new Date(r.at).toISOString(), full_read_at: new Date(r.fullAt).toISOString(), mode: r.mode, tokens: r.byAddress.size, read_every_cycle: r.everyCycle }])), usage: Object.fromEntries([...usage.keys()].map((c) => [c, usageOf(c)])), codes_held: codes.size, ...counters } },
  }
}
