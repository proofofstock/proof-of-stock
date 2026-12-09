// scripts/stocks/timer-checks.test.mjs: a timer that silently stopped is an alert at once (owner, 09.12). How systemd's
// answers are read (in the shapes the production host prints, checked there 09.12), and the rule: late past twice its
// interval, a timer never fired measured from its start, an enabled timer that is not active told at once, a disabled
// one not watched, an unreadable schedule neither an alert nor a clear. No systemd here: `run` is injected.
//
// Run: node scripts/stocks/timer-checks.test.mjs
import { spanSeconds, showTime, parseShow, scheduleOf, calendarGaps, timerChecks, readTimers, TIMER_LATE_FACTOR } from './timer-checks.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const NOW = Date.parse('2026-12-09T18:40:00Z')
const MIN = 60e3

console.log('reading systemd')
check('time spans', spanSeconds('15min') === 900 && spanSeconds('1h 30min') === 5400 && spanSeconds('2d') === 172800 && spanSeconds('500ms') === 0.5 && spanSeconds('45') === 45)
check('...and what is not one', spanSeconds('') === null && spanSeconds('soon') === null && spanSeconds('5 parsecs') === null)
check('a timestamp as --timestamp=unix prints it, and as LastTriggerUSec prints it anyway', showTime('@1796298607') === 1796298607000 && showTime('Wed 2026-12-09 18:22:22 UTC') === Date.parse('2026-12-09T18:22:22Z'))
check('...never fired, or another zone, is no time', showTime('') === null && showTime('n/a') === null && showTime('Wed 2026-12-09 18:22:22 CET') === null)
const SHOW = `TimersCalendar={ OnCalendar=*-*-* *:07/15:00 ; next_elapse=@1796841420 }
LastTriggerUSec=Wed 2026-12-09 18:22:22 UTC
Id=stp-peg.timer
ActiveState=active
SubState=waiting
UnitFileState=enabled
ActiveEnterTimestamp=@1796298607

TimersMonotonic={ OnBootUSec=5min ; next_elapse=5min }
TimersCalendar={ OnCalendar=*-*-* *:23:00 ; next_elapse=@1796840580 }
LastTriggerUSec=Wed 2026-12-09 18:23:22 UTC
Id=stp-impostors.timer
ActiveState=active
SubState=running
UnitFileState=enabled
ActiveEnterTimestamp=@1796631475

TimersCalendar={ OnCalendar=*-*-* 04:30:00 ; next_elapse=@1796877000 }
LastTriggerUSec=
Id=stp-invariants.timer
ActiveState=active
SubState=waiting
UnitFileState=enabled
ActiveEnterTimestamp=@1796810792

TimersMonotonic={ OnUnitActiveUSec=10min ; next_elapse=1h }
LastTriggerUSec=Wed 2026-12-09 17:00:00 UTC
Id=pos-other.timer
ActiveState=inactive
SubState=dead
UnitFileState=enabled
ActiveEnterTimestamp=

TimersMonotonic={ OnUnitActiveUSec=6h ; next_elapse=6h }
TimersCalendar={ OnCalendar=*-*-* *:07/15:00 ; next_elapse=@1796841420 }
TimersCalendar={ OnCalendar=*-*-* 04:30:00 ; next_elapse=@1796877000 }
LastTriggerUSec=Wed 2026-12-09 18:37:00 UTC
Id=stp-two.timer
ActiveState=active
SubState=waiting
UnitFileState=enabled
ActiveEnterTimestamp=@1796298607

TimersCalendar={ OnCalendar=*-*-* 00:00:00 ; next_elapse=@1 }
LastTriggerUSec=
Id=stp-lab.timer
ActiveState=inactive
SubState=dead
UnitFileState=disabled
ActiveEnterTimestamp=
`
const units = parseShow(SHOW)
check('systemctl show of several units: one object each', units.map((u) => u.Id[0]).join() === 'stp-peg.timer,stp-impostors.timer,stp-invariants.timer,pos-other.timer,stp-two.timer,stp-lab.timer')
check('the schedule: calendars, and only the repeating monotonic spans (OnBootSec fires once)', scheduleOf(units[0]).calendars.join() === '*-*-* *:07/15:00' && scheduleOf(units[1]).calendars.join() === '*-*-* *:23:00' && scheduleOf(units[1]).spans.length === 0 && scheduleOf(units[3]).spans.join() === '600')
const ANALYZE = `  Original form: *-*-* *:07/15:00
Normalized form: *-*-* *:07/15:00
    Next elapse: Wed 2026-12-09 18:52:00 UTC
       From now: 13min left
   Iteration #2: Wed 2026-12-09 19:07:00 UTC
       From now: 28min left

Normalized form: *-*-* 04:30:00
    Next elapse: Thu 2026-12-10 04:30:00 UTC
       From now: 9h left
   Iteration #2: Fri 2026-12-11 04:30:00 UTC
       From now: 1 day 9h left
`
check('systemd-analyze calendar --iterations=2: the gap of each expression, in order', calendarGaps(ANALYZE).join() === '900,86400', calendarGaps(ANALYZE).join())
check('...an expression with no second elapse has no gap', calendarGaps('Normalized form: 2020-01-01\n    Next elapse: Wed 2026-12-09 18:52:00 UTC\n').join() === '')

console.log('the rule')
const T = (o) => ({ id: 'stp-peg.timer', enabled: true, active: true, state: 'active/waiting', lastMs: NOW - 10 * MIN, sinceMs: NOW - 86400e3, intervalS: 900, ...o })
const one = (o) => timerChecks({ timers: [T(o)], now: NOW })
check('fired 10 minutes ago, every 15: clear', one({}).checks.length === 1 && one({}).checks[0].key === 'timer:stp-peg.timer' && one({}).checks[0].bad === false)
check(`exactly ${TIMER_LATE_FACTOR} intervals: still clear`, one({ lastMs: NOW - 30 * MIN }).checks[0].bad === false)
const late = one({ lastMs: NOW - 31 * MIN }).checks[0]
check('past twice its interval: an alert, saying how long and how often', late.bad === true && /stp-peg\.timer last fired 31 min ago, and it should every 15 min/.test(late.text) && /journalctl -u stp-peg\.service/.test(late.text), late.text)
check('a daily one is held to its own day, not to 15 minutes', one({ intervalS: 86400, lastMs: NOW - 30 * 3600e3 }).checks[0].bad === false && one({ intervalS: 86400, lastMs: NOW - 49 * 3600e3 }).checks[0].bad === true)
const never = one({ lastMs: null, sinceMs: NOW - 3 * 3600e3, intervalS: 86400 })
check('never fired, started 3 h ago, daily: clear', never.checks[0].bad === false)
const neverLate = one({ lastMs: null, sinceMs: NOW - 3 * 86400e3, intervalS: 86400 }).checks[0]
check('never fired in 3 days since it started, daily: an alert that says it never fired', neverLate.bad === true && /has not fired once in the 3 d since it started/.test(neverLate.text), neverLate.text)
const stopped = one({ active: false, state: 'inactive/dead', lastMs: NOW - MIN }).checks[0]
check('enabled and not active: an alert at once, whatever its last firing', stopped.bad === true && /enabled but not active \(inactive\/dead\)/.test(stopped.text))
check('a disabled timer is not watched', one({ enabled: false, active: false }).checks.length === 0)
const unk = one({ intervalS: null })
check('an interval that could not be read: neither an alert nor a clear, but named', unk.checks.length === 0 && unk.unknown.join() === 'stp-peg.timer')
check('no time at all to measure from: named, not cleared', one({ lastMs: null, sinceMs: null }).unknown.join() === 'stp-peg.timer')

console.log('the host, read')
{
  const calls = []
  const run = (cmd, args) => {
    calls.push([cmd, ...args].join(' '))
    if (cmd === 'systemctl') return SHOW
    if (cmd === 'systemd-analyze') {
      const exprs = args.slice(2)
      if (exprs.join() === '*-*-* *:07/15:00') return ANALYZE.split('\n\n')[0]
      if (exprs.join() === '*-*-* *:23:00') return 'Normalized form: *-*-* *:23:00\n    Next elapse: Wed 2026-12-09 19:23:00 UTC\n   Iteration #2: Wed 2026-12-09 20:23:00 UTC\n'
      if (exprs.join() === '*-*-* 04:30:00') return ANALYZE.split('\n\n')[1]
      if (exprs.join() === '*-*-* *:07/15:00,*-*-* 04:30:00') return ANALYZE
      throw new Error('unexpected ' + exprs.join())
    }
    throw new Error('unexpected ' + cmd)
  }
  const timers = readTimers({ run })
  const by = Object.fromEntries(timers.map((t) => [t.id, t]))
  check('asks systemctl for the stp-* and pos-* timers, in unix time', calls[0].startsWith('systemctl show --timestamp=unix -p ') && calls[0].endsWith(' stp-*.timer pos-*.timer'), calls[0])
  check('each calendar measured by systemd itself', calls.filter((c) => c.startsWith('systemd-analyze calendar --iterations=2 ')).length === 5, calls.join(' | '))
  check('intervals: 15 min, an hour, a day; a monotonic span as it is', by['stp-peg.timer'].intervalS === 900 && by['stp-impostors.timer'].intervalS === 3600 && by['stp-invariants.timer'].intervalS === 86400 && by['pos-other.timer'].intervalS === 600, JSON.stringify(timers.map((t) => t.intervalS)))
  check('several calendars and a span: the most frequent of them, 15 min', by['stp-two.timer'].intervalS === 900, String(by['stp-two.timer'].intervalS))
  check('last firing and start read in both shapes', by['stp-peg.timer'].lastMs === Date.parse('2026-12-09T18:22:22Z') && by['stp-invariants.timer'].lastMs === null && by['stp-invariants.timer'].sinceMs === 1796810792000)
  check('enabled, active and state as systemd says', by['pos-other.timer'].enabled && !by['pos-other.timer'].active && by['pos-other.timer'].state === 'inactive/dead' && !by['stp-lab.timer'].enabled)
  const tc = timerChecks({ timers, now: NOW })
  check('together: the stopped one is the only alert, the disabled one is not there', tc.checks.filter((c) => c.bad).map((c) => c.key).join() === 'timer:pos-other.timer' && !tc.checks.some((c) => c.key === 'timer:stp-lab.timer'), JSON.stringify(tc.checks.map((c) => [c.key, c.bad])))
  const noAnalyze = readTimers({ run: (cmd, args) => { if (cmd === 'systemctl') return SHOW; throw new Error('no systemd-analyze') } })
  check('systemd-analyze failing leaves a calendar timer without an interval (named, not cleared), the monotonic one measured', noAnalyze.find((t) => t.id === 'stp-peg.timer').intervalS === null && noAnalyze.find((t) => t.id === 'pos-other.timer').intervalS === 600 && noAnalyze.find((t) => t.id === 'stp-two.timer').intervalS === null)
  let threw = false
  try { readTimers({ run: () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }) } }) } catch (_) { threw = true }
  check('systemctl itself failing throws: the run says the timers were not checked', threw)
}

console.log('wired into stp-health')
{
  const fs = await import('node:fs')
  const src = fs.readFileSync(new URL('./health-check.mjs', import.meta.url), 'utf8')
  check('the health check pushes the timer checks and says when they could not be read', /checks\.push\(\.\.\.tc\.checks\)/.test(src) && /notChecked\.push\('the timers \(systemctl show failed/.test(src))
  const digest = fs.readFileSync(new URL('./alert-digest.mjs', import.meta.url), 'utf8')
  check('...and they are told at once, never left for the daily message', !/timer:/.test(digest))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failures.length) console.log(failures.join('\n'))
process.exit(failed ? 1 : 0)
