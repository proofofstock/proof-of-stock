// @ts-check
// apps/rule-modes.mjs: the switch every NEW refusal ships behind (owner, 22.12: "the agents we have now must feel
// nothing, while we close our holes"). A rule is `off` (never asked), `shadow` (the call is served as before and the
// refusal it would have been is only counted) or `enforce` (refused, with the reason and the way out). Unset is shadow:
// a rule goes live only when the owner sets enforce on the host, after the shadow counts show who it would have hit.
//
// The counts are per rule, per hour, counts only: no caller, address or wallet reaches them (apps/limit-refusals.mjs
// keeps them; scripts/stocks/limit-alerts.mjs says them in the daily message).
//
//   node_share    a caller past its own share of the minute's node answers, on a contended minute (apps/stocks-simulate.mjs)
//   scan_reserve  an unpaid scan that would take the share of the scans' node budget kept for paid callers
//                 (apps/stocks-wallet-scan.mjs createScanBudget)
//   scan_daily    a sixth distinct wallet scanned from one address in a UTC day (apps/scan-daily-cap.mjs)
//
// Switching scan_daily to enforce on the host: the same day, drop "Being phased in" from the "Five wallets a day"
// paragraphs of docs/reference/http-api.md and docs/reference/tools.md (/pricing follows the switch by itself);
// apps/rule-modes-docs.test.mjs fails if the default or a host file in deployment/ enforces it while they still say it.
/** @typedef {'node_share' | 'scan_reserve' | 'scan_daily'} Rule */
/** @typedef {'off' | 'shadow' | 'enforce'} Mode */
/** @typedef {(rule: string, enforced: boolean) => void} Note */
/** @type {readonly string[]} */
export const RULES = Object.freeze(['node_share', 'scan_reserve', 'scan_daily'])
/** @type {readonly string[]} */
export const MODES = Object.freeze(['off', 'shadow', 'enforce'])
/** @type {Mode} */
export const DEFAULT_MODE = 'shadow'
/** The host's switch for one rule: STP_MODE_NODE_SHARE, STP_MODE_SCAN_RESERVE, STP_MODE_SCAN_DAILY. */
export const envNameOf = (/** @type {string} */ rule) => 'STP_MODE_' + String(rule).toUpperCase()

/**
 * The mode of `rule` from the environment: unset is DEFAULT_MODE; anything not in MODES is refused at start.
 * @param {string} rule
 * @param {Record<string, string | undefined>} [env]
 * @returns {Mode}
 */
export function modeOf (rule, env = process.env) {
  if (!RULES.includes(rule)) throw new Error(`unknown rule: ${rule}`)
  const raw = env[envNameOf(rule)]
  if (raw == null || String(raw).trim() === '') return DEFAULT_MODE
  const m = String(raw).trim().toLowerCase()
  if (!MODES.includes(m)) throw new Error(`${envNameOf(rule)} must be off, shadow or enforce`)
  return /** @type {Mode} */ (m)
}

/**
 * Every rule's mode, checked at start: { node_share: 'shadow', ... }.
 * @param {Record<string, string | undefined>} [env]
 * @returns {Readonly<Record<string, Mode>>}
 */
export function modesOf (env = process.env) {
  return Object.freeze(Object.fromEntries(RULES.map((r) => [r, modeOf(r, env)])))
}

/**
 * What one hit of a rule does under its mode: 'serve' (off, or shadow: counted as would-have-refused) or 'refuse'
 * (enforce: counted as refused). `note(rule, enforced)` counts; off counts nothing.
 * @param {string} mode
 * @param {string} rule
 * @param {Note} [note]
 * @returns {'serve' | 'refuse'}
 */
export function decide (mode, rule, note = () => {}) {
  if (mode === 'enforce') { note(rule, true); return 'refuse' }
  if (mode === 'shadow') note(rule, false)
  return 'serve'
}
