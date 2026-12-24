// apps/route-faults.mjs: the faults simulate_buy and check_before_buy served, counted in memory, for stp-health to tell
// (scripts/stocks/health-check.mjs faultChecks; owner, 05.12.2026: a crash on chain=constructor was served for hours and
// only the analytics, read by hand, showed it). The site holds no bot token; it only counts, and stp-health reads the
// counts from /api/status/faults every 15 minutes.
//
// What counts, per route (`simulate`, `check_before_buy`, the two MCP tools as `mcp:simulate_buy`, `mcp:check_before_buy`,
// and `mcp`, the /mcp endpoint itself: a throw or a 5xx there, before or around any tool, breaks both tools for agents):
//   exception     the handler threw (the site answers 500, or nothing if it had begun to answer)
//   server_error  any 5xx served, except the two answers the site gives on purpose
//   unavailable   a 503 that carries Retry-After: "the quote source is busy" and "registry unavailable" are designed
//                 answers that say when to ask again; they are counted, and their own checks (the registry's, the probe's)
//                 say when they last
// ⚠ COUNTS ONLY. No request, answer, error message or stack is kept here: they go to the journal, as before.
import { isReason, taggedReason, baseOf, DELIBERATE, EXTERNAL } from './server-5xx-reasons.mjs'
/** The base reasons a tagged 503 is the site's own answer under. */
const CALM = Object.freeze([...DELIBERATE, ...EXTERNAL])

export const FAULT_ROUTES = Object.freeze(['simulate', 'check_before_buy', 'mcp:simulate_buy', 'mcp:check_before_buy', 'mcp'])
export const FAULT_KINDS = Object.freeze(['exception', 'server_error', 'unavailable'])
/** The kinds that are an alert. */
export const ALERT_KINDS = Object.freeze(['exception', 'server_error'])

/**
 * The kind of a finished answer: null for anything below 500. `reason` is the answer's 5xx tag, when it has one
 * (apps/server-5xx-reasons.mjs taggedReason), and splits as /stats does: a 503 tagged as a designed refusal (the list
 * not loaded or not fresh, a held record, a restart) or a dependency's trouble (upstream, busy) is `unavailable`, an
 * exception is a server error, whatever the headers say. A tagged 500 or 502 always alerts. With no tag, or any other
 * (other, timeout), the headers decide, as before.
 */
export function faultKindOf (status, retryAfter = null, reason = null) {
  if (!Number.isInteger(status) || status < 500) return null
  if (reason === 'unhandled') return 'server_error'
  if (status === 503 && typeof reason === 'string' && isReason(reason) && CALM.includes(baseOf(reason))) return 'unavailable'
  return status === 503 && retryAfter != null && String(retryAfter) !== '' ? 'unavailable' : 'server_error'
}

/** @returns {{ note(route, kind, status?), status(): object }} */
export function createFaultLog ({ now = Date.now } = {}) {
  const since = new Date(now()).toISOString()
  const counts = Object.fromEntries(FAULT_ROUTES.map((r) => [r, Object.fromEntries(FAULT_KINDS.map((k) => [k, 0]))]))
  let last = null
  return {
    note (route, kind, status = null) {
      if (!counts[route] || !FAULT_KINDS.includes(kind)) return
      counts[route][kind]++
      if (ALERT_KINDS.includes(kind)) last = { route, kind, status: Number.isInteger(status) ? status : null, at: new Date(now()).toISOString() }
    },
    /** `since` is this process's start: a count that went down is a restart, not a fix. */
    status () {
      const alerting = Object.values(counts).reduce((n, c) => n + ALERT_KINDS.reduce((m, k) => m + c[k], 0), 0)
      return { since, alerting, routes: JSON.parse(JSON.stringify(counts)), last }
    },
  }
}

/**
 * Run one route's handler and count what it served: an exception when it throws (rethrown, for the site's own 500), else
 * the kind of the status it finished with.
 */
export async function watched (faults, route, res, fn) {
  let thrown = false
  res.once('finish', () => { if (!thrown) { const k = faultKindOf(res.statusCode, res.getHeader('retry-after'), taggedReason(res)); if (k) faults.note(route, k, res.statusCode) } })
  try { return await fn() } catch (e) { thrown = true; faults.note(route, 'exception'); throw e }
}
