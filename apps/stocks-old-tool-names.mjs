// apps/stocks-old-tool-names.mjs: how often each MCP tool name from before 08.12.2026 is still called, per UTC day, for the
// owner's dashboard (/stats). It exists to decide when an old name may go (scripts/lib/mcp-tool-aliases.mjs).
//
// ⚠ A NAME AND A DAY, NOTHING ELSE. No address, pseudonym, user agent, key or argument is seen here: the caller hands
//   in the tool name it was asked for, and only one of the old names is ever kept. The file is { since, days: { day:
//   { old_name: count } } }, written whole (temp file, then rename), at most once every few seconds.
// ⚠ COUNTED WHEREVER THE CALL CAME FROM. Unlike the visit counter, our own checks are not left out: a call by an old
//   name from anyone, us included, is a reason to keep it.
// ⚠ A DAY BEFORE `since` IS NOT A DAY WITH NO CALL. The quiet run that the removal rule asks for counts only whole
//   days this counter watched; a day the file did not exist is unknown, never zero.
//
// The removal rule (owner, 08.12): an old name may be removed only when BOTH hold: at least OLD_NAME_MIN_DAYS days
// since the rename, and OLD_NAME_QUIET_DAYS whole days in a row with no call by that name. Never on a date alone.
// Nothing here removes anything: the dashboard shows whether the rule is met, and removal is a release of its own.
import fs from 'node:fs'
import path from 'node:path'
import { TOOL_ALIASES, RENAMED_ON, OLD_NAME_MIN_DAYS, OLD_NAME_QUIET_DAYS } from '../scripts/lib/mcp-tool-aliases.mjs'

export const OLD_NAMES_FILE = 'mcp-old-tool-names.json'
const KEEP_DAYS = 400
const DAY = 864e5
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10)
const isDay = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d))

/** The state as read from disk, kept only where it is well formed: a torn or foreign file starts a fresh count. */
function parse (text) {
  let j
  try { j = JSON.parse(text) } catch (_) { return null }
  if (!j || typeof j !== 'object' || !isDay(j.since) || !j.days || typeof j.days !== 'object') return null
  const days = {}
  for (const [d, row] of Object.entries(j.days)) {
    if (!isDay(d) || !row || typeof row !== 'object') continue
    const kept = {}
    for (const [n, c] of Object.entries(row)) if (Object.hasOwn(TOOL_ALIASES, n) && Number.isInteger(c) && c > 0) kept[n] = c
    days[d] = kept
  }
  return { since: j.since, days }
}

/**
 * Per old name: calls over all the days kept, the last day with a call, the whole quiet days in a row up to yesterday
 * (counted from `since` at the earliest), the days since the rename, and whether the removal rule is met.
 */
export function oldNamesReport (state, nowMs) {
  const today = dayOf(nowMs)
  const sinceRename = Math.floor((Date.parse(today) - Date.parse(RENAMED_ON)) / DAY)
  const names = Object.entries(TOOL_ALIASES).map(([name, use]) => {
    let total = 0, last = null
    for (const [d, row] of Object.entries(state.days)) {
      const c = Object.hasOwn(row, name) ? row[name] : 0
      total += c
      if (c > 0 && (!last || d > last)) last = d
    }
    // Whole days only: today is not over. The run starts the day after the last call, and never before `since`.
    const from = Math.max(Date.parse(state.since), last ? Date.parse(last) + DAY : -Infinity)
    const quiet = Math.max(0, Math.floor((Date.parse(today) - from) / DAY))
    const today_calls = Object.hasOwn(state.days[today] || {}, name) ? state.days[today][name] : 0
    return { name, use, total, today: today_calls, last_call: last, quiet_days: quiet, rule_met: sinceRename >= OLD_NAME_MIN_DAYS && quiet >= OLD_NAME_QUIET_DAYS }
  })
  return { since: state.since, renamed_on: RENAMED_ON, days_since_rename: sinceRename, min_days: OLD_NAME_MIN_DAYS, quiet_days_needed: OLD_NAME_QUIET_DAYS, names }
}

/** The counter. `dir` null keeps it in memory only (tests, a server with no counter directory). */
export function createOldNameCounter ({ dir = null, now = () => Date.now(), log = () => {}, flushMs = 5000 } = {}) {
  const file = dir ? path.join(dir, OLD_NAMES_FILE) : null
  let state = null
  if (file) { try { state = parse(fs.readFileSync(file, 'utf8')) } catch (_) { /* no file yet */ } }
  if (!state) state = { since: dayOf(now()), days: {} }
  let timer = null
  const flush = () => {
    timer = null
    if (!file) return
    try {
      const cut = dayOf(now() - KEEP_DAYS * DAY)
      for (const d of Object.keys(state.days)) if (d < cut) delete state.days[d]
      fs.mkdirSync(dir, { recursive: true })
      const tmp = file + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(state))
      fs.renameSync(tmp, file)
    } catch (e) { log(`[old-tool-names] ${String(e && e.message || e).slice(0, 200)}`) }
  }
  return {
    /** One tools/call by `name`: counted only when it is one of the old names. */
    count (name) {
      if (typeof name !== 'string' || !Object.hasOwn(TOOL_ALIASES, name)) return
      const d = dayOf(now())
      const row = state.days[d] || (state.days[d] = {})
      row[name] = (Object.hasOwn(row, name) ? row[name] : 0) + 1
      if (file && !timer) { timer = setTimeout(flush, flushMs); if (timer.unref) timer.unref() }
    },
    report () { return oldNamesReport(state, now()) },
    flush () { if (timer) clearTimeout(timer); flush() },
  }
}
