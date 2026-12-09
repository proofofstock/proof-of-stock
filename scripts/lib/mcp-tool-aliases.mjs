// scripts/lib/mcp-tool-aliases.mjs: the tool names before 08.12.2026, still answered, for both MCP servers (the HTTP one
// in apps/stocks-mcp-http.mjs and the stdio one in scripts/stocks/passport-mcp.mjs).
//
// On 08.12.2026 every tool got a verb-first name (get_, list_, find_, verify_, simulate_, check_, compare_), so an agent
// can guess a name from what it wants done. Clients, the guard's examples and published skills still call the old
// names, so `tools/call` takes them and runs the new tool with the same arguments, the same rate cost and the same
// answer. Only `_meta` says the name is old. `tools/list` never shows an old name: an agent that lists tools learns
// only the new set.
//
// ⚠ AN OLD NAME IS NEVER REMOVED ON A DATE ALONE (owner, 08.12). The HTTP server counts valid calls per old name and day
//   (apps/stocks-old-tool-names.mjs, shown on /stats), and a name may be removed only when BOTH hold: at least
//   OLD_NAME_MIN_DAYS days since RENAMED_ON, and OLD_NAME_QUIET_DAYS whole days in a row with no call by that name.
//   Removal is then a release of its own, with a CHANGELOG line. There is no removal code, and no clock in this file.

export const RENAMED_ON = '2026-12-08'
export const OLD_NAME_MIN_DAYS = 60
export const OLD_NAME_QUIET_DAYS = 30
/** RENAMED_ON + OLD_NAME_MIN_DAYS: the earliest day a removal may be considered, never the day it happens. */
export const EARLIEST_REMOVAL = '2027-02-06'
export const DEPRECATION_META_KEY = 'com.proofofstock/deprecation'

export const TOOL_ALIASES = Object.freeze({
  stock_passport: 'get_stock_passport',
  data_freshness: 'get_data_freshness',
  largest_gaps: 'list_largest_gaps',
  recent_signals: 'list_recent_signals',
  recent_impostors: 'list_recent_impostors',
  address_on_date: 'get_address_on_date',
})

/** The tool a name asks for: an old name gives its new one, any other name is returned as it came. */
export function canonicalTool (name) {
  // Own keys only: `constructor` or `__proto__` sent as a tool name must not reach Object.prototype.
  return typeof name === 'string' && Object.hasOwn(TOOL_ALIASES, name) ? TOOL_ALIASES[name] : name
}

/** A tool result for a call made by an old name: the same result, with `_meta` saying which name to use instead. */
export function withDeprecation (result, asked) {
  if (typeof asked !== 'string' || !Object.hasOwn(TOOL_ALIASES, asked) || !result || typeof result !== 'object') return result
  const use = TOOL_ALIASES[asked]
  return {
    ...result,
    _meta: {
      ...(result._meta || {}),
      [DEPRECATION_META_KEY]: {
        called: asked,
        use,
        not_before: EARLIEST_REMOVAL,
        note: `${asked} is the old name of ${use} and answers the same. It will not be removed before ${EARLIEST_REMOVAL}, and then only after ${OLD_NAME_QUIET_DAYS} days in a row with no call by this name. Call ${use}.`,
      },
    },
  }
}
