// scripts/stocks/timer-checks.mjs: a timer that silently stopped is an alert at once (owner, 09.12). A unit that fails
// says so through OnFailure=stp-alert@; a timer that no longer fires says nothing at all, and the data it should have
// made just goes old. So every stp-*/pos-* timer on the host is asked when it last fired, and that is held against its
// own schedule: more than TIMER_LATE_FACTOR intervals ago is late.
//
// The schedule is the timer's own, as systemd has it loaded (TimersCalendar, TimersMonotonic), never a table here: a new
// timer is watched the day it is installed. A calendar's interval is the gap between its next two elapses, asked of
// `systemd-analyze calendar --iterations=2`; a monotonic OnUnitActiveSec/OnUnitInactiveSec is read as a time span.
// OnBootSec and OnStartupSec fire once and give no interval. A timer that has never fired is measured from when it was
// started. A timer enabled but not active is told at once; a disabled one is not watched.
//
// Read only: `systemctl show` and `systemd-analyze calendar`, both readable by the unprivileged user stp-health runs as.
import { execFileSync } from 'node:child_process'

export const TIMER_PATTERNS = Object.freeze(['stp-*.timer', 'pos-*.timer'])
/** Late when the last firing is more than this many of its intervals ago. */
export const TIMER_LATE_FACTOR = 2

const SPAN_UNITS = { us: 1e-6, usec: 1e-6, ms: 1e-3, msec: 1e-3, s: 1, sec: 1, second: 1, seconds: 1, m: 60, min: 60, minute: 60, minutes: 60, h: 3600, hr: 3600, hour: 3600, hours: 3600, d: 86400, day: 86400, days: 86400, w: 604800, week: 604800, weeks: 604800 }
/** A systemd time span ("15min", "1h 30min", "2d") in seconds; null when it does not read. */
export function spanSeconds (text) {
  const s = String(text || '').trim()
  if (!s) return null
  let total = 0, any = false
  for (const part of s.split(/\s+/)) {
    const m = /^(\d+(?:\.\d+)?)([a-z]*)$/.exec(part)
    if (!m) return null
    const unit = m[2] || 's'
    if (!(unit in SPAN_UNITS)) return null
    total += Number(m[1]) * SPAN_UNITS[unit]; any = true
  }
  return any ? total : null
}

/** A timestamp as `systemctl show` prints it: "@<unix seconds>" (--timestamp=unix) or "Wed 2026-12-09 18:22:22 UTC". */
export function showTime (v) {
  const s = String(v || '').trim()
  if (!s || s === 'n/a' || s === '0') return null
  const u = /^@(\d+)$/.exec(s)
  if (u) return Number(u[1]) * 1000
  const m = /(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) UTC$/.exec(s)
  return m ? Date.parse(`${m[1]}T${m[2]}Z`) : null
}

/** `systemctl show` of several units: one object per unit, a property seen more than once kept as all its values. */
export function parseShow (text) {
  const out = []
  for (const block of String(text || '').split(/\n\s*\n/)) {
    const u = {}
    for (const line of block.split('\n')) {
      const i = line.indexOf('=')
      if (i <= 0) continue
      const k = line.slice(0, i), v = line.slice(i + 1)
      ;(u[k] ||= []).push(v)
    }
    if (u.Id) out.push(u)
  }
  return out
}

/** The OnCalendar expressions in a timer's TimersCalendar lines, and its repeating monotonic spans in seconds. */
export function scheduleOf (unit) {
  const calendars = (unit.TimersCalendar || []).flatMap((l) => [...l.matchAll(/OnCalendar=([^;]+?)\s*;/g)].map((m) => m[1].trim()))
  const spans = (unit.TimersMonotonic || []).flatMap((l) => [...l.matchAll(/(OnUnitActiveUSec|OnUnitInactiveUSec)=([^;]+?)\s*;/g)].map((m) => spanSeconds(m[2]))).filter((n) => Number.isFinite(n) && n > 0)
  return { calendars, spans }
}

/** `systemd-analyze calendar --iterations=2` of several expressions: the gap in seconds of each, in order. */
export function calendarGaps (text) {
  const gaps = []
  for (const block of String(text || '').split(/(?=^\s*Original form:)|(?=^Normalized form:)/m)) {
    const next = /Next elapse: (.+)$/m.exec(block), second = /Iteration #2: (.+)$/m.exec(block)
    if (!next) continue
    const a = showTime(next[1]), b = second ? showTime(second[1]) : null
    gaps.push(Number.isFinite(a) && Number.isFinite(b) && b > a ? (b - a) / 1000 : null)
  }
  return gaps
}

/**
 * The checks, one per timer: `timer:<id>`, bad when it is enabled and not active, or when it last fired (or, never
 * fired, was started) more than TIMER_LATE_FACTOR intervals ago. A timer whose interval could not be read is returned
 * in `unknown`, neither an alert nor a clear.
 * @param timers [{ id, enabled, active, lastMs, sinceMs, intervalS }]
 */
export function timerChecks ({ timers = [], now, factor = TIMER_LATE_FACTOR }) {
  const checks = [], unknown = []
  for (const t of timers) {
    if (!t || !t.id || !t.enabled) continue
    const key = `timer:${t.id}`
    if (!t.active) {
      checks.push({ key, bad: true, text: `${t.id} is enabled but not active (${t.state || 'stopped'}): it fires no more, and what it runs goes old. On the host: systemctl status ${t.id}; systemctl start ${t.id}.` })
      continue
    }
    if (!Number.isFinite(t.intervalS) || t.intervalS <= 0) { unknown.push(t.id); continue }
    const from = Number.isFinite(t.lastMs) ? t.lastMs : t.sinceMs
    if (!Number.isFinite(from)) { unknown.push(t.id); continue }
    const ageS = (now - from) / 1000
    const late = ageS > factor * t.intervalS
    checks.push({ key, bad: late, text: late
      ? `${t.id} ${Number.isFinite(t.lastMs) ? 'last fired ' + ago(ageS) + ' ago' : 'has not fired once in the ' + ago(ageS) + ' since it started'}, and it should every ${ago(t.intervalS)}: it stopped firing, or its run hangs. On the host: systemctl list-timers ${t.id}; journalctl -u ${t.id.replace(/\.timer$/, '.service')} -n 20.`
      : `${t.id} fires again.` })
  }
  return { checks, unknown }
}
const ago = (s) => (s >= 2 * 86400 ? `${Math.round(s / 86400)} d` : s >= 2 * 3600 ? `${Math.round(s / 3600)} h` : `${Math.max(1, Math.round(s / 60))} min`)

/**
 * The host's timers as timerChecks takes them. `run(cmd, args)` returns stdout (execFileSync by default). Throws when
 * systemctl itself cannot be asked; a calendar it cannot measure leaves that timer's interval null.
 */
export function readTimers ({ run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', timeout: 10_000, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } }), patterns = TIMER_PATTERNS } = {}) {
  const units = parseShow(run('systemctl', ['show', '--timestamp=unix', '-p', 'Id,UnitFileState,ActiveState,SubState,LastTriggerUSec,ActiveEnterTimestamp,TimersCalendar,TimersMonotonic', ...patterns]))
  return units.map((u) => {
    const id = u.Id[0]
    const { calendars, spans } = scheduleOf(u)
    let gaps = []
    if (calendars.length) { try { gaps = calendarGaps(run('systemd-analyze', ['calendar', '--iterations=2', ...calendars])) } catch (_) { gaps = [] } }
    const all = [...gaps, ...spans].filter((n) => Number.isFinite(n) && n > 0)
    // Every calendar must be measured: a missing one could be the most frequent, and a gap too wide misses a late timer.
    const intervalS = all.length && gaps.length === calendars.length && gaps.every((g) => g !== null) ? Math.min(...all) : null
    const state = (u.ActiveState || [''])[0]
    return {
      id,
      enabled: /^(enabled|enabled-runtime)$/.test((u.UnitFileState || [''])[0]),
      active: state === 'active',
      state: state + ((u.SubState || [''])[0] ? '/' + u.SubState[0] : ''),
      lastMs: showTime((u.LastTriggerUSec || [''])[0]),
      sinceMs: showTime((u.ActiveEnterTimestamp || [''])[0]),
      intervalS,
    }
  })
}
