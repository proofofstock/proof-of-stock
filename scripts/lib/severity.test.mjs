// scripts/lib/severity.test.mjs: every alert key the host can send has a level in the one table (scripts/lib/severity.mjs),
// every message starts with its emoji, and an ongoing problem is told once, reminded every 6 h, and resolved once
// (owner, 10.12: the same look-alike alert came every hour for nine hours).
//
// Run: node scripts/lib/severity.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ALERT_LEVELS, LEVELS, levelOf, emojiOf, worstEmoji } from './severity.mjs'
import { alert, REMIND_MS } from './alert.mjs'
import { evaluate } from '../stocks/health-check.mjs'
import { WATCHDOG_EMOJI, watchdogEmoji } from '../watchdog/watchdog.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..')

console.log('every alert key has a level')
{
  // The files that make alert keys. A key is read where it is written: `key: '...'`, `key = '...'`, put('...'),
  // check('...'); the part that varies (${...}, or a string added after a trailing ':') stands as X.
  const EMITTERS = ['scripts/stocks/health-check.mjs', 'scripts/stocks/limit-alerts.mjs', 'scripts/stocks/simulate-probe.mjs', 'scripts/stocks/live-invariants.mjs',
    'scripts/stocks/notify-failure.mjs', 'scripts/stocks/alert-digest.mjs', 'scripts/stocks/timer-checks.mjs', 'scripts/stocks/peg-audit.mjs', 'scripts/canary.mjs', 'scripts/stocks/verify-only-alerts.mjs']
  const keys = new Set()
  for (const f of EMITTERS) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8')
    for (const m of src.matchAll(/(?:\bkey\s*[:=]\s*|\bput\(\s*|\bcheck\(\s*)(['`])([a-z][\w-]*:[^'`\n]*|[a-z][\w-]*)\1/g)) {
      let k = m[2].replace(/\$\{[^}]*\}/g, 'X')
      if (k.endsWith(':')) k += 'X'
      keys.add(k)
    }
  }
  // Keys made in a way the reader above does not see.
  for (const k of ['slow:base', 'slow:robinhood', 'stale:npm-guard', 'stale:mcp-registry', 'stale:github-release', 'disk:/var/lib/pos', 'restarts:stp-web.service', 'mirror-stale:base', 'mirror-revoked:base', 'mirror-unwalked:base', 'mirror-list:base', 'probe:simulate:base', 'probe:check:base', 'watchdog:site', 'watchdog:silent']) keys.add(k)
  // Words the reader matches that are not alert keys (a field, an argument).
  const notKeys = new Set(['checks', 'agents', 'lookalikes', 'tokens', 'other'])
  const all = [...keys].filter((k) => !notKeys.has(k))
  check('the reader finds the keys (a renamed helper would make this test pass on nothing)', all.length >= 60, String(all.length))
  const none = all.filter((k) => !levelOf(k))
  check('every one of them has a level', none.length === 0, none.join(', '))
  check('the table names only the three levels', ALERT_LEVELS.every(([, l]) => l in LEVELS))
  check('no pattern is written twice', new Set(ALERT_LEVELS.map(([p]) => p)).size === ALERT_LEVELS.length)
}

console.log('the levels are the owner\'s (10.12)')
{
  const is = (level, keys) => keys.every((k) => levelOf(k) === level) || keys.filter((k) => levelOf(k) !== level).join(', ')
  const crit = is('critical', ['site:down', 'probe:simulate:base', 'probe:check:robinhood', 'faults:simulate', 'registry:robinhood', 'co-list:robinhood:ondo', 'factory-check:base', 'x402:paused', 'x402:gas', 'x402:late:0xabc', 'payments:unreadable', 'invariants:base'])
  check('critical: the site down, simulate_buy / check_before_buy failing, the issuer list stale, payments failing', crit === true, String(crit))
  const med = is('medium', ['impostors:robinhood', 'impostor-buyers:robinhood', 'run:base', 'canary:failed', 'canary:runs', 'canary', 'invariants:robinhood:errors', 'timer:stp-impostors.timer', 'unit:stp-impostors.service', 'probe:state', 'disk:/var/log'])
  check('medium: the look-alike list hours old, buyers frozen, a collector stuck, the canary red, the live check blind', med === true, String(med))
  const low = is('low', ['shape:base:dexscreener:2026-12-10T00:00:00Z', 'lone-pool:base', 'audit:base:2026-12-09', 'stale:release', 'limit:free'])
  check('low: format changes, pool facts, publishing reminders', low === true, String(low))
  check('emojis: red, yellow, green; a resolved one is always green; an unknown key yellow', emojiOf('site:down') === '🔴' && emojiOf('impostors:base') === '🟡' && emojiOf('shape:base:x:y') === '🟢' && emojiOf('site:down', { ok: true }) === '🟢' && emojiOf('no-such-key') === '🟡')
  check('the worst of several keys; green for none', worstEmoji(['lone-pool:base', 'impostors:base']) === '🟡' && worstEmoji(['impostors:base', 'site:down']) === '🔴' && worstEmoji([]) === '🟢')
  check('the watchdog\'s own copy (it imports nothing) equals the table', WATCHDOG_EMOJI.site === emojiOf('watchdog:site') && WATCHDOG_EMOJI.silent === emojiOf('watchdog:silent') && WATCHDOG_EMOJI.resolved === LEVELS.low &&
    watchdogEmoji({ key: 'site', kind: 'alert' }) === '🔴' && watchdogEmoji({ key: 'site', kind: 'resolved' }) === '🟢')
}

console.log('once, every 6 h while it lasts, and once resolved')
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-severity-'))
  const sent = [], logs = []
  const env = { STP_ALERT_TELEGRAM_TOKEN: 'TOKEN-1', STP_ALERT_TELEGRAM_CHAT: '7', STP_ALERT_STATE: path.join(tmp, 'state.json') }
  const fetchImpl = async (url, init) => { sent.push(JSON.parse(init.body).text); return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: sent.length } }) } }
  const START = Date.parse('2026-12-10T03:00:00Z')
  let t = START
  const o = { env, fetchImpl, now: () => t, log: (m) => logs.push(m) }
  const H = 3600e3
  // The look-alike list as stp-health evaluates it, hour after hour: the age is in the text, never in the key.
  const imp = (ageH) => evaluate({ status: { robinhood: { registry_age_s: 60, newest_reading_age_s: 60, impostors_age_s: ageH * 3600 } }, runs: {}, now: t }).find((c) => c.key === 'impostors:robinhood')
  const a4 = imp(4), a9 = imp(9)
  check('the list 4 h old and 9 h old is the same key, with a different text', a4.key === a9.key && a4.bad && a9.bad && a4.text !== a9.text)
  const tell = (c) => alert({ key: c.key, text: c.text, ok: !c.bad }, o)
  check('first send: told at once, starting with its yellow emoji', (await tell(imp(4))) === 'sent' && sent.length === 1 && sent[0].startsWith('🟡 Proof of Stock: ALERT Robinhood Chain: the look-alike list is 4 h old'), sent[0])
  const hourly = []
  for (let h = 1; h < 6; h++) { t = START + h * H; hourly.push(await tell(imp(4 + h))) }
  check('suppression: the next five hours (a new age in the text each time) send nothing', hourly.every((r) => r === 'suppressed') && sent.length === 1, hourly.join(','))
  t = START + 6 * H
  check('the reminder: after 6 h it is said again, once, as STILL with when it started', (await tell(imp(10))) === 'sent' && sent.length === 2 && sent[1].startsWith('🟡 Proof of Stock: STILL (since 2026-12-10 03:00 UTC) Robinhood Chain: the look-alike list is 10 h old'), sent[1])
  t = START + 7 * H
  check('...and not again in the hour after it', (await tell(imp(11))) === 'suppressed' && sent.length === 2)
  t = START + 12 * H
  check('...the next reminder 6 h later still names the first start', (await tell(imp(16))) === 'sent' && sent[2].includes('STILL (since 2026-12-10 03:00 UTC)'))
  t = START + 12 * H + 15 * 60e3
  check('the resolve: sent once, in green', (await tell(imp(1))) === 'sent' && sent.length === 4 && sent[3] === '🟢 Proof of Stock: RESOLVED Robinhood Chain: the look-alike list is fresh again.', sent[3])
  t += 15 * 60e3
  check('...and only once', (await tell(imp(1))) === 'none' && sent.length === 4)
  t += H
  check('a new problem after the resolve is a new ALERT, told at once', (await tell(imp(4))) === 'sent' && /🟡 Proof of Stock: ALERT /.test(sent[4]))
  // A unit that failed once and went quiet (its next good run resolves it since 12.12; one that never runs again does
  // not): days later it is a new ALERT, not
  // a STILL that claims it lasted all along.
  const unit = { key: 'unit:stp-impostors.service', text: 'stp-impostors.service: the look-alike list was not rebuilt.' }
  check('a unit failure: ALERT', (await alert(unit, o)) === 'sent' && sent[5].startsWith('🟡 Proof of Stock: ALERT stp-impostors'), sent[5])
  t += H
  check('...failing again within 6 h: nothing', (await alert(unit, o)) === 'suppressed')
  t += 3 * 24 * H
  check('...failing again three days later: a fresh ALERT, not a STILL', (await alert(unit, o)) === 'sent' && /ALERT stp-impostors/.test(sent[6]))
  check('a critical key is red', (await alert({ key: 'site:down', text: 'the site does not answer.' }, o)) === 'sent' && sent[7].startsWith('🔴 Proof of Stock: ALERT '))
  check('the default reminder period is 6 hours', REMIND_MS === 6 * H)
  check('a key with no level is sent as yellow and said in the journal', (await alert({ key: 'brand-new:thing', text: 'x' }, o)) === 'sent' && sent[8].startsWith('🟡 ') && logs.some((l) => /brand-new:thing has no level/.test(l)))
  const state = JSON.parse(fs.readFileSync(env.STP_ALERT_STATE, 'utf8'))
  check('the state stays in the one alert state file, with when the problem started', state['impostors:robinhood'] && state['impostors:robinhood'].resolved === false && Number.isFinite(state['impostors:robinhood'].since))
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
