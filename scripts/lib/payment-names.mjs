// scripts/lib/payment-names.mjs: the only names a payment's trigger or a pass's use may carry (apps/payment-context.mjs,
// owner, 22.12; review of #708). A route of the router's, a route family's template, or `mcp:` and a method of the
// protocol or a tool of ours; anything else is `other` or `mcp:other`. One list for the site, which keeps them, and for
// scripts/stocks/paid-alert.mjs, which says them to the owner: a path or a name a caller chose never reaches either.
// apps/payment-context.test.mjs holds ROUTES to the router and MCP_TOOLS to the MCP server's TOOL_ORDER.

/**
 * The routes a trigger or a pass's use may name: the site's own API routes, as its router matches them (review of #708:
 * a path the caller chose, such as /api/claim-airdrop.example.com, must never be kept or reach Telegram, where it would
 * be a link). Anything else is `other`. apps/payment-context.test.mjs holds this list to the router's.
 */
export const ROUTES = Object.freeze(['/api', '/api/archive/at', '/api/check_before_buy', '/api/agent-test', '/api/denylist/decisions', '/api/exam', '/api/exam/badge.json', '/api/find', '/api/history', '/api/history/cases', '/api/history/pools', '/api/history/registry', '/api/history/series', '/api/hit', '/api/impostors', '/api/key30', '/api/key30/session', '/api/matrix', '/api/overview', '/api/pass', '/api/passport', '/api/scan', '/api/scan_wallet', '/api/signals', '/api/signals/webhooks', '/api/simulate', '/api/status', '/api/status/agents', '/api/status/b20', '/api/status/b20/events', '/api/status/faults', '/api/status/heartbeat', '/api/status/limits', '/api/status/payments', '/api/status/signals', '/api/status/sitemap', '/api/status/verify-only', '/api/verify', '/api/widget', '/mcp'])
/** Route families with a caller's value at the end, kept as their template only. */
export const ROUTE_PREFIXES = Object.freeze([['/api/agent-test/', '/api/agent-test/:id'], ['/api/list/', '/api/list/:name'], ['/api/signals/webhooks/', '/api/signals/webhooks/:id']])
/** A request path (the base path taken off) as a route of ROUTES, a family's template, or `other`. Never the path itself. */
export function routeOfPath (p) {
  const s = String(p || '').split('?')[0].split('#')[0]
  const x = s.length > 1 && s.endsWith('/') ? s.slice(0, -1) : s
  if (ROUTES.includes(x)) return x
  for (const [pre, t] of ROUTE_PREFIXES) if (x === pre || (pre.endsWith('/') && x.startsWith(pre) && x.length > pre.length)) return t
  return 'other'
}
/** The MCP methods a trigger may name; any other is `mcp:other` (review of #708). */
export const MCP_METHODS = Object.freeze(['initialize', 'notifications/initialized', 'ping', 'tools/list', 'tools/call', 'prompts/list', 'prompts/get', 'resources/list', 'resources/read', 'resources/templates/list', 'completion/complete', 'logging/setLevel'])
/** Our MCP tools by their own names (apps/stocks-mcp-http.mjs TOOL_ORDER; an old name is made canonical first). */
export const MCP_TOOLS = Object.freeze(['check_before_buy', 'verify_stock_tokens', 'find_stock_token', 'get_stock_passport', 'scan_wallet', 'compare_venues', 'list_recent_impostors', 'verify_anchor', 'simulate_buy', 'list_largest_gaps', 'list_stock_tokens', 'get_address_on_date', 'list_recent_signals', 'get_data_freshness'])
const TEMPLATES = Object.freeze(ROUTE_PREFIXES.map(([, t]) => t))
/** True only for a name on these lists, `other` and `mcp:other`. */
export function isPayName (t) {
  if (typeof t !== 'string') return false
  if (t === 'other' || t === 'mcp:other' || ROUTES.includes(t) || TEMPLATES.includes(t)) return true
  if (!t.startsWith('mcp:')) return false
  const n = t.slice(4)
  return MCP_METHODS.includes(n) || MCP_TOOLS.includes(n)
}
