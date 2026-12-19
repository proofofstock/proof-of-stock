// evm/guard/ops/beat-health.mjs: what stp-health says about the PosGuard testnet beat, read from the chain itself
// (not from the beat job's own status file, which a dead job cannot update and the health user cannot read).
//   posguard:beat     the guard's last beat is older than BEAT_ALERT_MIN minutes (or there is none) while a beater is
//                     named in the deployment record. Each failed beat run already alerts by itself (OnFailure); this
//                     one also catches a timer that stopped, a host that is down, a role that was revoked.
//   posguard:balance  a beater has under BALANCE_ALERT_DAYS days of beats left at the current gas price (each of the
//                     two beaters beats every 5 minutes on its own, so each needs its own budget).
// No beater in the record (before the owner grants the role): nothing is checked and nothing is said.
import { PUBLIC_RPCS, calldata, decodeGlobal, rpc, ethCall, readRecord } from './guard-chain.mjs'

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
export async function guardHealthChecks ({ now = Date.now(), fetchImpl = fetch, record = readRecord() } = {}) {
  if (!beaterOf(record)) return []
  return guardBeatChecks({ record, read: await readGuardBeat({ record, fetchImpl }), nowS: Math.floor(now / 1000) })
}
