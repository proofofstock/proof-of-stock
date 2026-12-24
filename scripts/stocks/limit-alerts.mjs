// scripts/stocks/limit-alerts.mjs: stp-health's rules for the rate limit (owner, 09.12.2026: "make an alarm if someone
// goes over or hits the limits"). It reads the counts the site flushes (apps/limit-refusals.mjs) and turns them into
// checks for the usual alert path (scripts/lib/alert.mjs: one message per key an hour, and one when it clears), and into
// the lines of the daily message.
//
//   limit:partner:<name>       a partner key was refused (429) in the hour now or the hour before. Told at once: a
//                              partner must never be refused without the owner knowing.
//   limit:partner-near:<name>  a partner key spent NEAR_SHARE (80%) of its units in NEAR_MINUTES or more minutes of one of
//                              those hours. Not refused yet: the time to raise its limit is now.
//   limit:free                 the free minute refused more than FREE_REFUSALS_PER_HOUR calls in one of those hours.
//
// <name> is the owner's name for the key with its 8-hex id (the id is in the key's own text, not its secret part):
// `limit:partner:bankr-1a2b3c4d`. ⚠ No address and no key reach any text here: the file holds none, and the texts are
// built from counts, hours, names and ids only.
import fs from 'node:fs'
import { readLimitsFile, NEAR_SHARE, OTHER } from '../../apps/limit-refusals.mjs'
import { RULES } from '../../apps/rule-modes.mjs'

/** Minutes of one hour at NEAR_SHARE of a key's units or more that make "near the limit". */
export const NEAR_MINUTES = 5
/**
 * Free-minute refusals in one UTC hour above which the owner is told. A constant, not a figure read from traffic: one
 * client retrying once a second past its minute for a whole hour is 3600 refusals and is no news; a scraper. 1000 is
 * the point where the free minute is refusing at a steady rate for most of an hour, worth a look at who and whether the
 * free minute or nginx's limit should change.
 */
export const FREE_REFUSALS_PER_HOUR = 1000
/** The counts are flushed every minute; a file older than this means the site stopped writing it. */
export const STALE_S = 30 * 60

export const limitsFile = (env = process.env) => env.STP_LIMITS_FILE || '/var/lib/stp-analytics/limits/limits.json'

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
/** The alert key's name part for a partner: its name's slug and its id, so two keys of one name never share an alert. */
export const partnerKeyName = (id, name) => (slug(name) ? slug(name) + '-' : '') + id
const label = (id, name) => (name ? `"${name}" (${id})` : id)
const hourText = (h) => `${h.slice(0, 10)} ${h.slice(11, 13)}:00-${String((Number(h.slice(11, 13)) + 1) % 24).padStart(2, '0')}:00 UTC`
const hourOf = (t) => new Date(t).toISOString().slice(0, 13)

/** The two hours the alerts look at: the one now and the one before, from the newest. */
function recentHours (state, now) {
  const hNow = hourOf(now), hPrev = hourOf(now - 3600e3)
  return (state?.hours || []).filter((h) => h.hour === hNow || h.hour === hPrev).sort((a, b) => (a.hour < b.hour ? 1 : -1))
}

/**
 * @param {object} p
 * @param {object|null} p.state      the file, normalised (readLimitsFile); null when it could not be read
 * @param {boolean} p.missing        no file at all (the site has refused nobody since the counter came, or it is off)
 * @param {object} p.alertState      scripts/lib/alert.mjs's state, so a partner alert still open is cleared when its key
 *                                   has left the file
 * @returns {{ key, bad, text }[]}
 */
export function limitChecks ({ state, missing = false, now, alertState = {}, freeMax = FREE_REFUSALS_PER_HOUR, nearMinutes = NEAR_MINUTES }) {
  const out = []
  const put = (key, bad, text) => out.push({ key, bad: Boolean(bad), text })
  if (!state) {
    if (!missing) put('limit:state', true, 'the rate-limit counts cannot be read (' + limitsFile() + '): a partner refused for its limit would not be told.')
    return out
  }
  const age = state.updated_at ? (now - Date.parse(state.updated_at)) / 1000 : Infinity
  put('limit:state', age > STALE_S, age > STALE_S
    ? `the rate-limit counts have not been written for ${Number.isFinite(age) ? Math.round(age / 60) + ' min' : 'ever'}: a partner refused for its limit would not be told. Is the site up, and can it write ${limitsFile()}?`
    : 'the rate-limit counts are written again.')
  const recent = recentHours(state, now)
  // Every partner the file knows of, in any hour kept, gets a check: one that turned quiet clears its alert.
  const known = new Map()
  for (const h of state.hours || []) for (const [id, p] of Object.entries(h.partners || {})) if (id !== OTHER) known.set(id, p.name || known.get(id) || '')
  for (const [id, name] of known) {
    const k = partnerKeyName(id, name)
    const refusedIn = recent.find((h) => h.partners?.[id]?.refused > 0)
    if (refusedIn) {
      const p = refusedIn.partners[id]
      put(`limit:partner:${k}`, true, `partner key ${label(id, name)} was refused ${p.refused} time(s) for its rate in ${hourText(refusedIn.hour)}: it asked for ${p.refused_units} unit(s) over its ${p.limit || '?'} a minute (peak ${p.peak_units_min} in one minute). Raise its limit (scripts/stocks/partner-key.mjs) or ask the partner to slow down.`)
    } else put(`limit:partner:${k}`, false, `partner key ${label(id, name)} is no longer refused for its rate.`)
    const nearIn = recent.find((h) => (h.partners?.[id]?.near_minutes || 0) >= nearMinutes)
    if (nearIn) {
      const p = nearIn.partners[id]
      put(`limit:partner-near:${k}`, true, `partner key ${label(id, name)} spent ${Math.round(NEAR_SHARE * 100)}% or more of its ${p.limit || '?'} units a minute in ${p.near_minutes} minutes of ${hourText(nearIn.hour)} (peak ${p.peak_units_min}). Not refused yet: suggest raising its limit (scripts/stocks/partner-key.mjs) before it is.`)
    } else put(`limit:partner-near:${k}`, false, `partner key ${label(id, name)} runs below ${Math.round(NEAR_SHARE * 100)}% of its limit again.`)
  }
  // A partner alert still open for a key no hour in the file names any more is cleared, not left open for ever.
  for (const [key, v] of Object.entries(alertState || {})) {
    if (!/^limit:partner(-near)?:/.test(key) || !v || v.resolved || out.some((c) => c.key === key)) continue
    put(key, false, `${key.startsWith('limit:partner-near:') ? 'a partner key near its limit' : 'a refused partner key'} (${key.split(':').pop()}) has had no calls counted for a day; the alert is closed.`)
  }
  const freeIn = recent.find((h) => (h.free?.refused || 0) > freeMax)
  put('limit:free', freeIn, freeIn
    ? `the free minute refused ${freeIn.free.refused} call(s) in ${hourText(freeIn.hour)} (over ${freeMax} an hour; ${freeIn.free.units} unit(s) asked over ${freeIn.free.limit || '?'} a minute). Someone may be scraping, or the free minute is too small for real use: look at /stats and the journal, and raise the free minute (STP_FREE_PER_MINUTE with STP_FREE_UNTIL) or leave it.`
    : `the free minute refuses ${freeMax} calls an hour or fewer again.`)
  return out
}

/**
 * The daily message's lines for the UTC day before `now`: per partner key its calls, peak units in a minute and
 * refusals; for the free minute its refusals and distinct callers refused. Counts only. Empty when there is nothing.
 */
export function limitDigestLines (state, now) {
  if (!state) return []
  const day = new Date(now - 86400e3).toISOString().slice(0, 10)
  const hours = (state.hours || []).filter((h) => h.hour.startsWith(day))
  const partners = new Map()
  let freeRefused = 0, passRefused = 0, ruled = false
  const would = Object.fromEntries(RULES.map((r) => [r, 0])), refused = Object.fromEntries(RULES.map((r) => [r, 0]))
  for (const h of hours) {
    if (h.rules) { ruled = true; for (const r of RULES) { would[r] += h.rules[r]?.would || 0; refused[r] += h.rules[r]?.refused || 0 } }
    freeRefused += h.free?.refused || 0
    for (const p of Object.values(h.passes || {})) passRefused += p.refused || 0
    for (const [id, p] of Object.entries(h.partners || {})) {
      const a = partners.get(id) || { name: p.name, limit: 0, calls: 0, peak: 0, refused: 0 }
      a.name = p.name || a.name; a.limit = p.limit || a.limit; a.calls += p.calls || 0; a.peak = Math.max(a.peak, p.peak_units_min || 0); a.refused += p.refused || 0
      partners.set(id, a)
    }
  }
  const d = state.days?.[day]
  const lines = []
  for (const [id, a] of [...partners].sort((x, y) => y[1].calls - x[1].calls)) lines.push(`- partner ${id === OTHER ? 'other keys' : label(id, a.name)}: ${a.calls} call(s), peak ${a.peak}${a.limit ? '/' + a.limit : ''} units a minute, ${a.refused} refused`)
  if (freeRefused || (d && d.free_distinct)) lines.push(`- free minute: ${freeRefused} refused, ${d ? d.free_distinct + (d.distinct_capped ? '+' : '') : '?'} distinct caller(s) refused`)
  if (passRefused) lines.push(`- passes: ${passRefused} refused past their own rate`)
  // The new rules (apps/rule-modes.mjs), every day the site counted them, zeros too: the owner switches a rule from
  // shadow to enforce on these counts.
  // Counts of calls, never of callers: one address past the daily cap scanning ten more wallets is ten.
  if (ruled) lines.push(`- would-have-refused (calls, not callers): ${RULES.map((r) => `${r} ${would[r]}`).join(', ')}`)
  if (RULES.some((r) => refused[r])) lines.push(`- refused by the new rules (calls): ${RULES.map((r) => `${r} ${refused[r]}`).join(', ')}`)
  if (!lines.length) return []
  return [`Rate limits on ${day} (UTC):`, ...lines]
}

/** Read the file for stp-health: { state, missing }. A file that is there and does not read is state null, not missing. */
export function readLimits (file = limitsFile()) {
  if (!fs.existsSync(file)) return { state: null, missing: true }
  return { state: readLimitsFile(file), missing: false }
}
