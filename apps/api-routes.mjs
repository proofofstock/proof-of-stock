// apps/api-routes.mjs: every route the site serves under /api/, one closed list, for the request counter in /stats
// (apps/stocks-server-timings.mjs routeGroup). Each route is its own group, so a slow one is seen by name; anything else
// under /api/ stays the catch-all "api/other".
//
// ⚠ BUILT FROM THE ROUTER, HELD TO IT BY A TEST. apps/api-routes.test.mjs reads apps/stocks-web.mjs and the route
//   constants it imports and fails when a path the router answers is missing here, or when one listed here is answered
//   nowhere. A new route therefore gets its own group in the same change, never "api/other".
// ⚠ ONLY OUR OWN WORDS BECOME A KEY. An exact route is its own path. A route that takes an id in its path (a list by hash,
//   a webhook, an agent test) is counted under its fixed prefix: the id, an address or anything a caller wrote never
//   becomes a key of the table.

/** The routes answered at exactly this path (under the site's base path). */
export const API_EXACT = Object.freeze([
  '/api/status', '/api/status/agents', '/api/status/b20', '/api/status/b20/events', '/api/status/faults', '/api/status/heartbeat',
  '/api/status/limits', '/api/status/payments', '/api/status/signals', '/api/status/sitemap', '/api/status/verify-only',
  '/api/pass', '/api/hit', '/api/exam', '/api/exam/badge.json',
  '/api/verify', '/api/find', '/api/overview', '/api/passport', '/api/impostors', '/api/matrix', '/api/archive/at',
  '/api/history', '/api/history/series', '/api/history/pools', '/api/history/cases', '/api/history/registry',
  '/api/simulate', '/api/check_before_buy', '/api/terminal_check', '/api/scan', '/api/scan_wallet', '/api/widget', '/api/denylist/decisions',
  '/api/signals', '/api/signals/webhooks', '/api/agent-test',
])
/** The routes that answer only while a switch is on; off, each is a 404 like any unknown path, and no public page names it. */
export const API_SWITCHED = Object.freeze(['/api/status/verify-only', '/api/terminal_check'])
/** The routes that take an id after a fixed prefix: counted under the prefix's group. Longest first. */
export const API_PREFIXES = Object.freeze([
  ['/api/signals/webhooks/', 'api/signals/webhooks'],
  ['/api/signals/', 'api/signals'],
  ['/api/agent-test/', 'api/agent-test'],
  ['/api/list/', 'api/list'],
])
const EXACT = new Set(API_EXACT)
/** The group a path under /api/ is counted in: "api/" and its own route, or "api/other". */
export function apiGroupOf (p) {
  const s = String(p || '')
  if (EXACT.has(s)) return s.slice(1)
  for (const [prefix, group] of API_PREFIXES) if (s.startsWith(prefix)) return group
  return 'api/other'
}
/** Every group this list can give, for the tests and the page. */
export const API_GROUPS = Object.freeze([...new Set([...API_EXACT.map((r) => r.slice(1)), ...API_PREFIXES.map(([, g]) => g), 'api/other'])])
