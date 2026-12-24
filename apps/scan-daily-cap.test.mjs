// apps/scan-daily-cap.test.mjs: the day's cap of distinct wallets scanned from one caller (owner, 22.12), and the
// switch every new refusal ships behind (apps/rule-modes.mjs).
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createScanDailyCap, dailyCapText, SCAN_DAILY_WALLETS, CLIENTS_MAX } from './scan-daily-cap.mjs'
import { modeOf, modesOf, decide, RULES, DEFAULT_MODE, envNameOf } from './rule-modes.mjs'

let passed = 0, failed = 0
const failures = []
function check (name, ok, detail = '') {
  if (ok) { passed++; console.log('  ok   ' + name) } else { failed++; const l = '  FAIL ' + name + (detail ? ': ' + detail : ''); failures.push(l); console.log(l) }
}
const W = (i) => '0x' + String(i).padStart(40, 'a')
const IP = '203.0.113.7'

console.log('the cap: five distinct wallets a UTC day from one caller')
{
  let t = Date.parse('2026-12-22T10:00:00Z')
  const cap = createScanDailyCap({ now: () => t })
  const five = [1, 2, 3, 4, 5].map((i) => cap.take(IP, W(i)))
  check('five a day by default, each new one counted', SCAN_DAILY_WALLETS === 5 && five.every((r) => r.ok && r.added === true), JSON.stringify(five))
  const sixth = cap.take(IP, W(6))
  check('the sixth distinct wallet is refused, with the reset at the next 00:00 UTC and the seconds until it', sixth.ok === false && sixth.resetAt === '2026-12-23T00:00:00.000Z' && sixth.retryS === 14 * 3600, JSON.stringify(sixth))
  const again = cap.take(IP, W(3))
  check('a wallet of today\'s five may be scanned again, and is not counted twice', again.ok === true && again.added === false && cap.sizes().wallets === 5)
  check('...in any letter case', cap.take(IP, W(3).toUpperCase().replace('0X', '0x')).ok === true)
  check('another caller has its own five', cap.take('198.51.100.1', W(6)).ok === true)
  cap.giveBack(IP, W(5))
  check('a wallet given back (a scan that read no chain) frees its place', cap.take(IP, W(6)).ok === true && cap.take(IP, W(7)).ok === false)
  t = Date.parse('2026-12-23T00:00:01Z')
  check('the next UTC day starts empty', cap.take(IP, W(7)).ok === true && cap.sizes().wallets === 1)
  check('the words: the limit, the reset at 00:00 UTC and the way out', dailyCapText() === '5 wallets a day from one address; this one resets at 00:00 UTC. A pass lifts it.')
}

console.log('a caller is the rate limit\'s key: IPv6 by its /56, so one /56 shares five')
{
  // The cap is handed the limiter's key, never the raw address: stocks-web clientKey masks IPv6 to its /56.
  const { clientKey } = await import('./stocks-web.mjs')
  const k1 = clientKey('2001:db8:1:ab00::1'), k2 = clientKey('2001:db8:1:abff:ffff::9'), k3 = clientKey('2001:db8:1:ac00::1')
  check('two addresses in one /56 are one key, a neighbouring /56 another', k1 === k2 && k1 !== k3, JSON.stringify([k1, k2, k3]))
  const cap = createScanDailyCap()
  for (let i = 1; i <= 5; i++) cap.take(k1, W(i))
  check('...so five wallets from one /56 spend the five of every address in it', cap.take(k2, W(9)).ok === false && cap.take(k3, W(9)).ok === true)
}

console.log('no address and no wallet is kept')
{
  const cap = createScanDailyCap()
  for (let i = 1; i <= 5; i++) cap.take(IP, W(i))
  const held = cap.dump()
  check('the table holds digests only: no wallet, no address, no part of either', !held.includes(IP) && !held.includes('203.0.113') && [1, 2, 3, 4, 5].every((i) => !held.toLowerCase().includes(W(i).slice(2, 12))), held.slice(0, 120))
  let n = 0
  const salts = []
  const cap2 = createScanDailyCap({ now: () => Date.parse('2026-12-22T00:00:00Z') + n * 86_400_000, salt: () => { const b = Buffer.alloc(32, n + 1); salts.push(b); return b } })
  cap2.take(IP, W(1)); const d1 = cap2.dump()
  n = 1; cap2.take(IP, W(1)); const d2 = cap2.dump()
  check('a new day draws a new salt: one wallet\'s digest of yesterday is not today\'s', salts.length === 2 && d1 !== d2)
}

console.log('bounded: past CLIENTS_MAX callers in a day the cap stops asking new ones')
{
  const cap = createScanDailyCap({ clientsMax: 3 })
  for (let i = 1; i <= 3; i++) cap.take('10.0.0.' + i, W(1))
  const past = cap.take('10.0.0.9', W(1))
  check('a new caller past the table is served and counted as capped, never sharing anyone\'s five', CLIENTS_MAX === 100_000 && past.ok === true && cap.sizes().clients === 3 && cap.sizes().capped === 1)
  let bad = 0
  for (const m of [0, -1, 2.5]) { try { createScanDailyCap({ max: m }) } catch (_) { bad++ } }
  check('a cap below 1 or not whole is refused at start', bad === 3)
}

console.log('the switch: off, shadow (the default) or enforce, for every new rule')
{
  check('the rules and their host switches', RULES.join() === 'node_share,scan_reserve,scan_daily' && envNameOf('scan_daily') === 'STP_MODE_SCAN_DAILY' && DEFAULT_MODE === 'shadow')
  check('unset or blank is shadow; any case of a known mode is taken', modeOf('scan_daily', {}) === 'shadow' && modeOf('scan_daily', { STP_MODE_SCAN_DAILY: ' ' }) === 'shadow' && modeOf('scan_daily', { STP_MODE_SCAN_DAILY: 'Enforce' }) === 'enforce' && modesOf({ STP_MODE_NODE_SHARE: 'off' }).node_share === 'off')
  let bad = 0
  for (const v of ['on', 'true', '1', 'enforced']) { try { modeOf('scan_daily', { STP_MODE_SCAN_DAILY: v }) } catch (_) { bad++ } }
  check('a value not in the list stops the start, never read as a default', bad === 4)
  const notes = []
  const note = (r, e) => notes.push([r, e])
  check('enforce refuses and counts a refusal; shadow serves and counts a would-have-refused; off serves and counts nothing', decide('enforce', 'scan_daily', note) === 'refuse' && decide('shadow', 'scan_daily', note) === 'serve' && decide('off', 'scan_daily', note) === 'serve' && JSON.stringify(notes) === '[["scan_daily",true],["scan_daily",false]]', JSON.stringify(notes))
}

console.log('typed: both modules opt in to // @ts-check and pass tsc --checkJs --strict (docs/CONTRIBUTING.md)')
{
  const files = ['./scan-daily-cap.mjs', './rule-modes.mjs'].map((f) => fileURLToPath(new URL(f, import.meta.url)))
  for (const f of files) check(`${f.split(/[\\/]/).pop()} opts in with // @ts-check`, fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').startsWith('// @ts-check\n'))
  const tsc = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url))
  if (!fs.existsSync(tsc)) {
    if (process.env.POS_TYPES_TEST === 'required') check('typescript is installed for the type check (npm ci)', false)
    else console.log('  SKIP the type check: typescript is not installed (npm ci installs it; CI sets POS_TYPES_TEST=required)')
  } else {
    const r = spawnSync(process.execPath, [tsc, '--noEmit', '--allowJs', '--checkJs', '--strict', '--target', 'es2022', '--module', 'nodenext', '--moduleResolution', 'nodenext', '--skipLibCheck', '--types', 'node', ...files], { encoding: 'utf8', env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' } })
    check('they pass tsc --checkJs --strict', r.status === 0, (r.stdout + r.stderr).slice(0, 1600))
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
