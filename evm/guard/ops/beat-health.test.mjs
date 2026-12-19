// evm/guard/ops/beat-health.test.mjs: the two health checks of the PosGuard testnet beat. Pure; no network.
// Run: node evm/guard/ops/beat-health.test.mjs
import { guardBeatChecks, beaterOf, beatersOf, readGuardBeat, BEAT_ALERT_MIN } from './beat-health.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const NOW = 1_800_000_000
const B = '0x' + 'ab'.repeat(20)
const rec = (beater) => ({ testnet: true, chain_id: 84532, contracts: { PosGuard: { address: '0x' + 'cd'.repeat(20) } }, roles: { beater } })
const gwei = 1_000_000_000n

check('no beater named: nothing checked, nothing said', guardBeatChecks({ record: rec(null), read: null, nowS: NOW }).length === 0 && beaterOf({ ...rec(B), testnet: false }) === null)
const fresh = guardBeatChecks({ record: rec(B), read: { lastBeat: NOW - 300, balanceWei: String(10n ** 16n), gasPriceWei: String(gwei / 100n) }, nowS: NOW })
check('a beat 5 min old and a full balance: both clear', fresh.length === 2 && fresh.every((c) => !c.bad))
const old = guardBeatChecks({ record: rec(B), read: { lastBeat: NOW - (BEAT_ALERT_MIN + 1) * 60, balanceWei: '1', gasPriceWei: String(gwei / 100n) }, nowS: NOW })
check('a beat older than the limit: posguard:beat is bad and names the unit', old[0].key === 'posguard:beat' && old[0].bad && /pos-guard-beat/.test(old[0].text))
check('a balance for under 3 days of beats: posguard:balance is bad', old[1].key === 'posguard:balance' && old[1].bad)
check('no beat ever: bad', guardBeatChecks({ record: rec(B), read: { lastBeat: 0, balanceWei: String(10n ** 18n), gasPriceWei: '1' }, nowS: NOW })[0].bad)
check('an unreadable chain: bad, one line', (() => { const c = guardBeatChecks({ record: rec(B), read: { error: 'x: down' }, nowS: NOW }); return c.length === 1 && c[0].bad })())
// 3 days at 0.01 gwei: 3 * 288 * 50000 * 1e7 = 4.32e14 wei.
check('the line is three days at the current price', !guardBeatChecks({ record: rec(B), read: { lastBeat: NOW, balanceWei: String(433n * 10n ** 12n), gasPriceWei: String(gwei / 100n) }, nowS: NOW })[1].bad &&
  guardBeatChecks({ record: rec(B), read: { lastBeat: NOW, balanceWei: String(431n * 10n ** 12n), gasPriceWei: String(gwei / 100n) }, nowS: NOW })[1].bad)
// Two beaters from launch (audit 18.12): the record names both; the poorer one decides and is named.
const B2 = '0x' + 'ef'.repeat(20)
const two = { ...rec(null), roles: { beaters: [B, B2] } }
check('two beaters named: both are read', beatersOf(two).join() === [B, B2].join() && beaterOf(two) === B)
const poor = guardBeatChecks({ record: two, read: { lastBeat: NOW - 60, balances: [String(10n ** 16n), '1'], gasPriceWei: String(gwei / 100n) }, nowS: NOW })
check('...one beater short of test ETH: bad, and it is the one named', poor[1].bad && poor[1].text.includes(B2) && !poor[1].text.includes(B))
check('...both funded: clear', !guardBeatChecks({ record: two, read: { lastBeat: NOW - 60, balances: [String(10n ** 16n), String(10n ** 16n)], gasPriceWei: String(gwei / 100n) }, nowS: NOW })[1].bad)
const down = async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }) }
check('reading with every node down gives an error, never a throw', (await readGuardBeat({ record: rec(B), fetchImpl: down })).error != null)
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
