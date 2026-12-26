// evm/guard/ops/beat-health.mjs: what stp-health says about the PosGuard testnet beat, read from the chain itself
// (not from the beat job's own status file, which a dead job cannot update and the health user cannot read).
//   posguard:beat     the guard's last beat is older than BEAT_ALERT_MIN minutes (or there is none) while a beater is
//                     named in the deployment record. Each failed beat run already alerts by itself (OnFailure); this
//                     one also catches a timer that stopped, a host that is down, a role that was revoked.
//   posguard:balance  a beater has under BALANCE_ALERT_DAYS days of beats left at the current gas price (each of the
//                     two beaters beats every 5 minutes on its own, so each needs its own budget).
//   posguard:anchors  "Anchored token not listed": a token with a stored anchor that clearAnchor would delete now (the
//                     issuer's own read answers "no"). Watched: every token the guard's own Anchored logs name since
//                     its first block, and the tokens the record names. Until someone clears it, the anchor keeps its
//                     time while the token is hidden, so a comeback would skip NEW_IDENTITY (GUARD-OPS §6). Read by
//                     simulating clearAnchor (eth_call): its success is the guard's own definite "no", nothing else.
//                     The scan position is kept in a file beside the alert state (each pass is a new process), at
//                     most MAX_RANGES_PER_PASS ranges and PASS_BUDGET_MS per pass; until it reaches the head the check
//                     is "not checked (catching up)" unless an anchor already found is not holding. A node that fails
//                     makes the check "not checked" for that pass, never an alert; a wrong chain, no contract at the
//                     record's address or no first block in the record is an alert.
// No beater in the record (before the owner grants the role): nothing is checked and nothing is said.
import fs from 'node:fs'
import path from 'node:path'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { PUBLIC_RPCS, BASE_SEPOLIA, calldata, decodeGlobal, rpc, ethCall, readRecord, selector } from './guard-chain.mjs'

export const BEAT_ALERT_MIN = 15
export const BALANCE_ALERT_DAYS = 3
export const BEATS_PER_DAY = 288
/** An upper bound on one beat()'s gas: 21000 base, a role read, one slot written (the first write, 0 to non-zero, is the dearest), an event. */
export const BEAT_GAS = 50_000n

/** The beaters the record names as granted: roles.beaters (two from launch), or the single roles.beater of before. */
export function beatersOf (record) {
  const r = record && record.testnet === true && record.roles
  if (!r) return []
  const list = Array.isArray(r.beaters) ? r.beaters : [r.beater]
  return list.filter((b) => typeof b === 'string' && /^0x[0-9a-fA-F]{40}$/.test(b))
}
export const beaterOf = (record) => beatersOf(record)[0] || null

/** Pure: the two checks from what the chain said. `read` is { lastBeat, balanceWei, gasPriceWei } or { error }. */
export function guardBeatChecks ({ record, read, nowS, beatAlertMin = BEAT_ALERT_MIN, alertDays = BALANCE_ALERT_DAYS }) {
  if (!beaterOf(record)) return []
  const where = 'PosGuard on Base Sepolia (testnet)'
  if (!read || read.error) return [{ key: 'posguard:beat', bad: true, text: `${where}: the beat could not be read from the chain (${String(read && read.error || 'no answer').slice(0, 80)}).` }]
  const out = []
  const ageMin = read.lastBeat > 0 ? Math.floor((nowS - read.lastBeat) / 60) : null
  const stale = ageMin == null || ageMin > beatAlertMin
  out.push({ key: 'posguard:beat', bad: stale, text: stale
    ? `${where}: ${ageMin == null ? 'no beat yet' : `the last beat was ${ageMin} min ago`}; at 30 min every token reads STALE and acquiring stops (journalctl -u 'pos-guard-beat@*').`
    : `${where}: beats again.` })
  // The poorest beater decides. `balances` is one per beater, in the record's order; `balanceWei` the one of before.
  const perDay = BigInt(read.gasPriceWei) * BEAT_GAS * BigInt(BEATS_PER_DAY)
  const beaters = beatersOf(record)
  const balances = (read.balances || [read.balanceWei]).map((b) => BigInt(b))
  let i = 0
  for (let k = 1; k < balances.length; k++) if (balances[k] < balances[i]) i = k
  const daysLeft = perDay > 0n ? Number(balances[i] * 100n / perDay) / 100 : Infinity
  const low = daysLeft < alertDays
  out.push({ key: 'posguard:balance', bad: low, text: low
    ? `${where}: the beater ${beaters[i] || beaters[0]} has ${balances[i]} wei, about ${daysLeft.toFixed(1)} days of beats at the current gas price; top it up with test ETH.`
    : `${where}: every beater has test ETH for ${daysLeft === Infinity ? 'many' : Math.floor(daysLeft)} days or more again.` })
  return out
}

/** Reads the chain (one public node, the second if the first fails). Never throws. */
export async function readGuardBeat ({ record, fetchImpl = fetch } = {}) {
  const beaters = beatersOf(record)
  if (!beaters.length) return null
  let last = 'no node'
  for (const url of PUBLIC_RPCS) {
    try {
      const o = { fetchImpl, timeoutMs: 10_000 }
      const g = decodeGlobal(await ethCall(url, record.contracts.PosGuard.address, calldata.global(), 'latest', o))
      const [gasPrice, ...balances] = await Promise.all([rpc(url, 'eth_gasPrice', [], o), ...beaters.map((b) => rpc(url, 'eth_getBalance', [b, 'latest'], o))])
      return { lastBeat: g.lastBeat, balances: balances.map((b) => BigInt(b).toString()), gasPriceWei: BigInt(gasPrice).toString() }
    } catch (e) { last = String(e && e.message || e) }
  }
  return { error: last }
}

/** For stp-health: the checks, or [] when there is no testnet record or no beater named in it. */
/** `notChecked` collects what a node failure kept from being checked this pass (stp-health lists it in its heartbeat). */
/** `notChecked` collects what kept the anchors from being checked this pass (stp-health lists it in its heartbeat).
 *  The beat is read first, so a slow anchors pass never delays it. */
export async function guardHealthChecks ({ now = Date.now(), fetchImpl = fetch, record = readRecord(), notChecked = [], stateFile = anchorScanFile(), clock = Date.now } = {}) {
  if (!beaterOf(record)) return []
  const beat = guardBeatChecks({ record, read: await readGuardBeat({ record, fetchImpl }), nowS: Math.floor(now / 1000) })
  const anchors = await readAnchors({ record, fetchImpl, stateFile, clock })
  if (anchors && anchors.error && !anchors.definite) notChecked.push('the PosGuard testnet anchors (' + String(anchors.error).slice(0, 60) + ')')
  if (anchors && anchors.catchingUp && !anchors.notHolding.length) notChecked.push(`the PosGuard testnet anchors (catching up: block ${anchors.catchingUp.at} of ${anchors.catchingUp.head})`)
  return [...beat, ...guardAnchorChecks({ record, read: anchors })]
}

/** Pure: the tokens the record itself names (the test tokens, and `anchors_watched`), lower-case and once each; none
 *  for the previous guard (it has no clearAnchor) or a superseded record. The watch list is these plus every token the
 *  guard's own Anchored logs name (readAnchoredTokens). */
export function anchorsWatchedOf (record) {
  if (!record || record.testnet !== true || record.pre_audit === true || record.superseded) return []
  const t = record.test_tokens || {}
  const list = [t.dinari_standin?.address, t.coinbase_standin?.address, ...(Array.isArray(record.anchors_watched) ? record.anchors_watched : [])]
  return [...new Set(list.filter((a) => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a)).map((a) => a.toLowerCase()))]
}

/** The guard's first block: where its logs start. */
export const guardBlockOf = (record) => Number(record?.contracts?.PosGuard?.block ?? record?.deployed_at_block)

/** Pure: the anchors check from what the chain said. `read` is { notHolding: [token], watched }, the same with
 *  `catchingUp`, { error, definite }, or null. A node failure (no `definite`) is "not checked": it says nothing here
 *  and the caller lists it, since one bad pass of a public node says nothing about the guard. While the logs are not
 *  read up to the head, only an anchor found not holding is said (bad); "every anchor holds" waits for the whole list.
 *  A definite error (no contract at the record's address, another chain, no first block) is bad: every token would
 *  otherwise read as "not listed", or none would be watched. */
export function guardAnchorChecks ({ record, read }) {
  if (!anchorsWatchedOf(record).length || !read) return []
  const where = 'PosGuard on Base Sepolia (testnet)'
  if (read.error) return read.definite ? [{ key: 'posguard:anchors', bad: true, text: `${where}: the anchors cannot be checked: ${String(read.error).slice(0, 120)}.` }] : []
  if (read.catchingUp && !read.notHolding.length) return []
  const bad = read.notHolding.length > 0
  return [{ key: 'posguard:anchors', bad, text: bad
    ? `${where}: Anchored token not listed: ${read.notHolding.join(', ')}. Anyone clears it: cast send <PosGuard> "clearAnchor(address)" <token> (GUARD-OPS §6).`
    : `${where}: every anchored token holds again, or was cleared.` }]
}

const CLEAR = (token) => selector('clearAnchor(address)') + token.slice(2).toLowerCase().padStart(64, '0')
/** keccak256("Anchored(uint8,address,bytes32)"): topic 2 is the token. */
export const ANCHORED_TOPIC = '0x' + Buffer.from(keccak_256(Buffer.from('Anchored(uint8,address,bytes32)'))).toString('hex')
/** The public Base Sepolia node that serves eth_getLogs over a useful range (read 25.12: sepolia.base.org answers
 *  HTTP 413 past a few hundred blocks and drpc's free tier refuses ranges; publicnode serves up to 50 000 blocks). */
export const LOG_RPC = 'https://base-sepolia-rpc.publicnode.com'
export const LOG_CHUNK = 50_000

/** Where the scan position is kept between passes: stp-health runs as a new process every 15 minutes, so it lives in a
 *  file beside the alert state (the unit's StateDirectory), as the other health cursors do. */
export const anchorScanFile = (env = process.env) => env.POSGUARD_ANCHOR_SCAN || path.join(path.dirname(env.STP_ALERT_STATE || '/var/lib/stp-alerts/state.json'), 'posguard-anchors.json')
/** At most this many log ranges, and this long, per pass: a guard far behind is caught up over several passes. */
export const MAX_RANGES_PER_PASS = 10
export const PASS_BUDGET_MS = 45_000

const ADDR_RE = /^0x[0-9a-f]{40}$/

/** The saved scan position { guard, to, tokens }, or null when there is none or it is not one (a corrupt file is
 *  ignored: the scan starts again from the guard's first block). */
export function readScanState (file) {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!s || s.v !== 1 || !ADDR_RE.test(s.guard) || !Number.isInteger(s.to) || s.to < 0 || !Array.isArray(s.tokens) || !s.tokens.every((t) => ADDR_RE.test(t))) return null
    return { guard: s.guard, to: s.to, tokens: s.tokens }
  } catch (_) { return null }
}

/** Writes the scan position atomically (a temporary file, then a rename): true when it landed. */
export function writeScanState (file, { guard, to, tokens }) {
  const tmp = `${file}.${process.pid}.tmp`
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, guard, to, tokens }), { mode: 0o600 })
    fs.renameSync(tmp, file)
    return true
  } catch (_) {
    try { fs.rmSync(tmp, { force: true }) } catch (_) { /* nothing to remove */ }
    return false
  }
}

/** The guard's Anchored logs from where the saved position stopped (or its first block) towards `head`, at most
 *  `maxRanges` ranges of `chunk` blocks and about `budgetMs` per pass; the position is saved after every range, so a
 *  failure keeps what was read. Returns { tokens, to, done }; throws on a failed read (after saving the progress). */
export async function readAnchoredTokens ({ guard, fromBlock, head, url = LOG_RPC, fetchImpl = fetch, chunk = LOG_CHUNK, maxRanges = MAX_RANGES_PER_PASS, budgetMs = PASS_BUDGET_MS, stateFile, clock = Date.now }) {
  if (!Number.isInteger(fromBlock) || fromBlock < 0) throw new Error('the record names no first block for the guard')
  const key = guard.toLowerCase()
  const saved = stateFile ? readScanState(stateFile) : null
  const start = saved && saved.guard === key && saved.to >= fromBlock - 1 ? saved : { to: fromBlock - 1, tokens: [] }
  const o = { fetchImpl, timeoutMs: 15_000 }
  const tokens = new Set(start.tokens)
  let to = start.to
  const t0 = clock()
  for (let n = 0; n < maxRanges && to < head && clock() - t0 < budgetMs; n++) {
    const from = to + 1
    const end = Math.min(head, from + chunk - 1)
    const logs = await rpc(url, 'eth_getLogs', [{ address: guard, topics: [ANCHORED_TOPIC], fromBlock: '0x' + from.toString(16), toBlock: '0x' + end.toString(16) }], o)
    for (const l of logs || []) if (l && Array.isArray(l.topics) && l.topics[2]) tokens.add('0x' + String(l.topics[2]).slice(-40).toLowerCase())
    to = end
    if (stateFile) writeScanState(stateFile, { guard: key, to, tokens: [...tokens] })
  }
  return { tokens: [...tokens], to, done: to >= head }
}

/** One pass: the chain and the guard's code checked once, the watch list (the record's tokens and every Anchored
 *  token read so far), then clearAnchor simulated per token (a revert is "keep", a success is "clear it"). Never
 *  throws. Returns { notHolding, watched } once the logs are read up to the head; { catchingUp: { at, head },
 *  notHolding, watched } while they are not (a partial list never says "every anchor holds"); { error } for a node
 *  failure; { error, definite: true } for a wrong chain, no contract at the record's address, or no first block in the
 *  record. The logs come from LOG_RPC only (the other public nodes do not serve the range). */
export async function readAnchors ({ record, fetchImpl = fetch, stateFile = anchorScanFile(), clock = Date.now } = {}) {
  const named = anchorsWatchedOf(record)
  if (!named.length) return null
  try {
    const guard = String(record.contracts.PosGuard.address).toLowerCase()
    if (!ADDR_RE.test(guard)) return { error: 'the record names no guard address', definite: true }
    const fromBlock = guardBlockOf(record)
    if (!Number.isInteger(fromBlock) || fromBlock < 0) return { error: 'the record names no first block for the guard', definite: true }
    const o = { fetchImpl, timeoutMs: 10_000 }
    const [chainId, code, head] = await Promise.all([rpc(LOG_RPC, 'eth_chainId', [], o), rpc(LOG_RPC, 'eth_getCode', [guard, 'latest'], o), rpc(LOG_RPC, 'eth_blockNumber', [], o)])
    if (Number(chainId) !== BASE_SEPOLIA) return { error: `the node is on chain ${Number(chainId)}, not Base Sepolia`, definite: true }
    if (!code || code === '0x') return { error: `no contract at the record's guard address ${guard}`, definite: true }
    const scan = await readAnchoredTokens({ guard, fromBlock, head: Number(head), fetchImpl, stateFile, clock })
    const watched = [...new Set([...named, ...scan.tokens])]
    const notHolding = []
    for (const t of watched) {
      const cleared = await ethCall(LOG_RPC, guard, CLEAR(t), 'latest', o).then(() => true, (e) => {
        if (e && /revert/i.test(String(e.message || e))) return false
        throw e
      })
      if (cleared) notHolding.push(t)
    }
    return scan.done ? { notHolding, watched } : { catchingUp: { at: scan.to, head: Number(head) }, notHolding, watched }
  } catch (e) { return { error: String(e && e.message || e) } }
}
