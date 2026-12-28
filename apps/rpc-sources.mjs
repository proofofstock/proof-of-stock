// @ts-check
// apps/rpc-sources.mjs: which of stp-web's own sources a node call comes from, so its `[rpc-usage]` lines split the
// paid node's bill by source (scripts/lib/rpc-usage.mjs asService): the background readers each under their own name,
// our own probes' requests under one, and every other request in stp-web's own line, as before.
//
// ⚠ A CLOSED SET OF NAMES. Every name here is a fixed word of ours (SERVICE_NAME in scripts/lib/rpc-usage.mjs); nothing
//   from a request, a header or a list ever becomes a name. A request is put under `own-probes` or left where it was.
// ⚠ OUR PROBES SAY WHO THEY ARE IN THEIR USER AGENT. stp-health's simulate probe and mcp-watch send PROBE_UA
//   (scripts/stocks/simulate-probe.mjs), the canaries CANARY_UA and the browser canary's Demo Agent the same word in its
//   browser's agent (scripts/canary.mjs, scripts/canary-browser.mjs), stp-invariants, the field sweep, the exam, the health
//   check and the agent test check their own proofofstock-* names. Anyone can send such a user agent: this decides only which
//   line a call is counted on, never what a caller may do or what it is charged, so a stranger who sends one moves
//   their own calls to our line and gains nothing. The Telegram bot (proofofstock-tg-bot) answers people, so its
//   requests are real traffic and stay in stp-web's line.
// ⚠ THE CONTEXT FOLLOWS THE AWAITS. asService runs on AsyncLocalStorage: whatever the handler awaits (its body read,
//   the MCP call, a quote), and whatever it starts from there, counts under the same name. Work a request only joins
//   (a shared head, a quote another request already asked for) counts under whoever started it.
import { asService } from '../scripts/lib/rpc-usage.mjs'

/** The fixed names stp-web's sources are counted under, each its own `[rpc-usage]` line. */
export const RPC_SOURCE = Object.freeze({
  /** Everything else the 5-minute refresh (refreshAll) starts: the registries, the new-listing hold's chain checks. */
  refresh: 'refresh',
  /** The B20 transfer-rule reader (apps/b20-reader.mjs). */
  b20: 'b20',
  /** The code reader, code_fingerprint (apps/code-reader.mjs). */
  code: 'code-reader',
  /** The co-issuer lists (apps/stocks-co-issuers.mjs). */
  coLists: 'co-lists',
  /** The lists and contracts of the chains served for verify alone (apps/stocks-verify-only.mjs): free public nodes only. */
  verifyOnly: 'verify-only',
  /** A request sent by one of our own probes. */
  ownProbes: 'own-probes',
})

/** The user agents our own probes send. Narrow on purpose: the bot's and the site's own names are not probes. */
export const OWN_PROBE_UA = /proofofstock-(probe|canary|invariants|field-sweep|health|exam|agent-test-check)\b/i
/** A user agent longer than this is read only this far. */
const UA_READ = 512

/**
 * Whether a request's user agent is one of our probes'.
 * @param {unknown} ua the User-Agent header as Node gives it
 * @returns {boolean}
 */
export function ownProbeOf (ua) {
  return typeof ua === 'string' && OWN_PROBE_UA.test(ua.slice(0, UA_READ))
}

/**
 * Runs a request's handler with its node calls counted by source: under `own-probes` for one of our probes, else in the
 * process's own line, as it came. Returns what fn returns.
 * @template T
 * @param {{ headers?: Record<string, string | string[] | undefined> }} req
 * @param {() => T} fn
 * @returns {T}
 */
export function asRequestSource (req, fn) {
  return ownProbeOf(req && req.headers ? req.headers['user-agent'] : undefined) ? asService(RPC_SOURCE.ownProbes, fn) : fn()
}
