// scripts/lib/severity.mjs: how bad each alert is, in one table (owner, 10.12: "colour them: green low, yellow medium,
// red critical"). Every message the host sends to Telegram starts with the emoji of its level, so the owner sees at a
// glance whether to stop what they are doing.
//
//   🔴 critical  a user-facing answer is wrong or missing: the site or MCP down, simulate_buy / check_before_buy failing,
//                the issuer list unreadable or stale past its limit (no verdict), payments failing or needing a person.
//   🟡 medium    the data behind a page is aging or degraded, but the answers still hold: the look-alike list hours old,
//                who-bought frozen, a collector or timer stuck, the canary red, the daily live check blind, a backup.
//   🟢 low       informational: format changes, pool depth facts, came-and-went items, publishing reminders, RESOLVED.
//
// Patterns are the alert keys with `*` for the part that varies (a chain, a unit, a transaction): `*` matches one or
// more characters. The first pattern that matches wins. A key no pattern names is sent as medium and said in the
// journal; scripts/lib/severity.test.mjs fails the suite before that can reach the host.

// 💵 paid is not a level of trouble: a pass was paid for (owner, 15.12). Its own kind, ranked with low, never an alarm.
export const LEVELS = Object.freeze({ critical: '🔴', medium: '🟡', low: '🟢', paid: '💵' })
const RANK = { low: 0, paid: 0, medium: 1, critical: 2 }

/** [pattern, level]: every alert key the host sends. Keep it in one place. */
export const ALERT_LEVELS = Object.freeze([
  // The site and its answers.
  ['site:down', 'critical'],
  ['registry:*', 'critical'], // past its limit the site answers "registry unavailable": no verdict
  ['co-list:*:*', 'critical'], // /denylist.json is 503 and no look-alike list
  // The chains served for verify alone (scripts/stocks/verify-only-alerts.mjs), while one is on.
  ['verify-list:*:*', 'critical'], // no verdict on the chain, or a genuine token of the second issuer not said to be listed
  ['verify-shrunk:*:*', 'critical'], // the same within the hour, and until a restart
  ['verify-held:*:*', 'critical'], // no verdict for most listed tokens
  ['verify-split:*', 'medium'], // what was read before stands, and may be old
  ['verify-old:*:*', 'medium'],
  ['verify-wallets:*', 'medium'],
  ['verify-only:silent', 'medium'], // these alerts are blind
  ['verify-waiting:*:*', 'low'], // informational: a window that ends by itself
  ['factory-check:*', 'critical'], // every record of the chain is held: no verdict
  ['list-conflict:*', 'critical'], // verdicts withheld for records the chain contradicts
  ['mirror-list:*', 'critical'], // verdicts withheld for tokens the factory never made
  ['list-unconfirmed:*', 'medium'], // a new listing past its window the chain has not confirmed: no verdict for it
  ['list-burst:*', 'low'], // informational: a burst of new listings is on its longer automatic hold
  ['probe:state', 'medium'], // the probe cannot keep its counts: its own alerts are blind
  ['mcp-tool:nokey', 'medium'], // the MCP tool watch runs without its key: it calls no tool
  ['mcp-tool:state', 'medium'], // the MCP tool watch cannot keep its counts: its own alerts are blind
  ['mcp-tool:*', 'critical'], // an MCP tool failed the probe twice in a row (scripts/stocks/mcp-watch.mjs)
  ['mcp-usage:error:*', 'critical'], // a real caller got a server error from a tool
  ['mcp-usage:silent', 'medium'], // no real tool call in a day where a usual day has some
  ['mcp-usage:*', 'medium'], // a tool refused on most real calls, a spike of unknown tool names
  ['probe:*', 'critical'], // simulate_buy / check_before_buy failed the live probe
  ['faults:simulate', 'critical'], // callers got an error instead of an answer
  ['invariants:*:errors', 'medium'], // the daily live check is blind
  ['invariants:*:nodes', 'medium'],
  ['invariants:*', 'critical'], // served answers break their own rules
  // Payments.
  ['x402:paused', 'critical'],
  ['x402:reconcile-more', 'critical'],
  ['x402:reconcile-unreadable', 'critical'],
  ['x402:ledger', 'critical'], // a ledger that cannot be written refuses every sale (outside review, 12.12)
  ['x402:confirm', 'critical'], // no independent node confirms an expiry: nothing is written off, refunds wait (15.12)
  ['x402:reconcile:*', 'critical'],
  ['x402:late:*', 'critical'],
  ['x402:late-unnamed', 'critical'], // a late settlement no ref names, counted (15.12)
  ['x402:reconcile-full', 'critical'], // the record at its bound refuses new sales (15.12)
  ['x402:unknown:*', 'critical'],
  ['x402:gas', 'critical'], // below a day's gas the settlement stops
  ['payments:unreadable', 'critical'],
  ['payments:wallet', 'medium'],
  ['key30:frozen:*', 'critical'], // a 30-day key's sessions fought over, the key frozen (apps/stocks-key-session.mjs)
  ['x402:paid:*', 'paid'], // a pass was paid for, one message each (scripts/stocks/paid-alert.mjs)
  // Data aging or degraded; the answers still hold (they say stale or unknown).
  ['readings:*', 'medium'],
  ['run:*', 'medium'],
  ['list-awaiting:*', 'medium'],
  ['mirror-stale:*', 'medium'],
  ['mirror-revoked:*', 'medium'],
  ['mirror-unwalked:*', 'medium'],
  ['impostors:*', 'medium'],
  ['pool-sweep:*', 'medium'], // new pools of a contract unread for hours: a new look-alike may be found late
  ['pool-sweep-reads:*', 'medium'], // the node refuses the gas-limited read of token texts: one bad token fails a whole list again
  ['impostor-buyers:*', 'medium'],
  ['impostor-buyers-ledger:*', 'medium'],
  ['impostor-decimals:*', 'medium'], // the impostor token list stops growing; /denylist.json still names them
  // The code reader's day on the host's node past its budget (scripts/stocks/health-check.mjs): the bill, not a verdict.
  ['code-reader-budget:*', 'medium'],
  // The wallet scan (scripts/stocks/health-check.mjs): a scan grown past its share of the node budget, or a token whose
  // balanceOf does not answer. Scans then say busy or incomplete, never a wrong clean: degraded, not wrong.
  ['scan-cost:*', 'medium'],
  ['scan-unread:*', 'medium'],
  ['dexscreener:*', 'medium'],
  ['rpc:*', 'medium'],
  ['disagree:*', 'medium'],
  ['pool-life:*', 'medium'],
  ['pools:*', 'medium'], // pools:state, pools:restore, pools:<chain>:read
  ['b20:base:blind', 'medium'], // passports say unknown until a read succeeds
  ['b20:base:pair', 'medium'],
  ['b20:base:derivation', 'critical'], // a listing Base's B20 precompile contradicts: held as sources_disagree
  ['b20:base:derivation-dark', 'medium'], // the precompile reads nothing: holds stand, new contradictions go unseen
  ['b20:base:salts', 'low'], // a listed record with no salt pinned: the table wants a rebuild
  ['corporate-actions:*', 'medium'], // passports say not read; no verdict rests on it
  ['b20:state', 'medium'],
  ['b20:undelivered:*', 'medium'],
  ['token-streams:*', 'medium'],
  ['probe-source:*', 'medium'],
  ['probe-quote:*', 'medium'],
  ['limit:state', 'medium'],
  ['limit:partner:*', 'medium'],
  ['canary', 'medium'], // the outside check itself (scripts/canary.mjs)
  ['canary:runs', 'medium'],
  ['canary:failed', 'medium'],
  ['host-canary:stale', 'medium'], // the browser canary on the host (scripts/stocks/host-canary.mjs) stopped
  ['host-canary:failed', 'medium'], // ...or a page of the live site does not work in a browser
  ['exam:stale', 'medium'], // the public exam (scripts/exam.mjs): no report past 36 h, the site hides it
  ['exam:failed', 'medium'],
  ['timer:*', 'medium'],
  ['unit:*', 'medium'], // a unit failed (scripts/stocks/notify-failure.mjs)
  ['restarts:*', 'medium'],
  ['disk:*', 'medium'],
  ['backup:*', 'medium'],
  ['anchor:daily', 'medium'],
  ['nginx:config', 'medium'], // the live nginx site file is not the release's: a route it added may answer 403
  ['digest:state', 'medium'],
  ['watchdog:site', 'critical'], // scripts/watchdog/watchdog.mjs, from the other host
  ['watchdog:silent', 'medium'],
  // Informational.
  ['lone-pool:*', 'low'],
  ['slow:*', 'low'],
  ['shape:*', 'low'],
  ['audit:*', 'low'],
  ['stale:*', 'low'], // publishing is the owner's own step
  ['limit:partner-near:*', 'low'],
  ['limit:free', 'low'],
])

const toRegExp = (p) => new RegExp('^' + p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.+') + '$')
const COMPILED = ALERT_LEVELS.map(([p, level]) => [toRegExp(p), level, p])

/** The level of an alert key ('critical' | 'medium' | 'low'), or null when no pattern names it. */
export function levelOf (key) {
  const k = typeof key === 'string' ? key : ''
  for (const [re, level] of COMPILED) if (re.test(k)) return level
  return null
}
/** The emoji a message for `key` starts with. A resolved condition is always green; an unknown key is yellow. */
export function emojiOf (key, { ok = false } = {}) {
  if (ok) return LEVELS.low
  return LEVELS[levelOf(key) || 'medium']
}
/** The emoji of the worst of several keys (green when there are none). */
export function worstEmoji (keys) {
  let worst = 'low'
  for (const k of keys || []) { const l = levelOf(k) || 'medium'; if (RANK[l] > RANK[worst]) worst = l }
  return LEVELS[worst]
}
