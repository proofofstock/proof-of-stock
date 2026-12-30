// evm/core/stocks/answer-codes.mjs: the machine-readable `code` of an answer, one closed list for HTTP and MCP.
//
// An agent decides by a field, never by our prose (follow-up of #511, owner-approved 12.12): every answer that carries a
// decision about a token or an error carries a `code` from this list beside its text. A sentence for an agent is chosen
// from the code (apps/mcp-errors.mjs), so a reworded sentence, or a body with no sentence at all, never turns a payment of
// unknown outcome or a missing verdict into "try again". The list is closed: docs/reference/tools.md and
// docs/reference/passport.schema.json name the same values, and apps/answer-codes.test.mjs holds them equal.

/** Decisions about a token. issuer_listed: on the issuer list read fresh, in the regular US session;
 *  issuer_listed_off_hours: the same outside it (or with the session unknown), when the issuer's price may stand at the
 *  last close; list_stale: on it, but the answer is from the list's last good copy (its latest read failed); imitates:
 *  off it and copying a listed token; not_listed: off the lists read, a definite verdict; cannot_tell: no definite
 *  verdict (no list read, another issuer's list unread, or the answer from a last good copy). */
import { STRONG_RESEMBLANCE_KINDS } from './impostor.mjs'
export const IDENTITY_CODES = Object.freeze(['issuer_listed', 'issuer_listed_off_hours', 'list_stale', 'imitates', 'not_listed', 'cannot_tell'])
/** name_match: a search with matches by brand, company name or ticker prefix and no exact ticker or ISIN: which token
 *  is meant is the agent's to check, never a "not listed". */
/** buy_unverified: check_before_buy's unknown that waiting alone cannot clear (unknown-clears.mjs), even while other rules wait
 *  for time: rules with nothing to read (strict, on by default on Base, owner 15.12), where the human chooses between no buy and the weaker strict: false;
 *  a token another issuer lists; a rule that needs the buyer's address while none was given. */
export const DECISION_CODES = Object.freeze([...IDENTITY_CODES, 'name_match', 'buy_allowed', 'buy_denied', 'buy_unknown', 'buy_unverified', 'simulation_only'])
/** Errors. simulation_timeout: simulate_buy or check_before_buy could not finish in time, and nothing was decided: ask
 *  again in a few seconds. payment_unknown: a payment was sent and its outcome is not known: do not pay again.
 *  pass_no_credits: the pass has nothing left for this request: retrying does not help. payment_required: an HTTP 402,
 *  this request is paid (x402): buy a pass. */
export const ERROR_CODES = Object.freeze(['bad_arguments', 'not_found', 'refused', 'rate_limited', 'unavailable', 'simulation_timeout', 'payment_unknown', 'pass_no_credits', 'payment_required'])
export const ANSWER_CODES = Object.freeze([...DECISION_CODES, ...ERROR_CODES])
/** What the agent should do, one closed list (owner's review, 12.12). buy_ok comes only with buy_allowed, check_before_buy's
 *  allow under the caller's policy. The issuer list says whose contract it is and nothing about price, size or
 *  liquidity, so issuer_listed asks for check_before_buy (audit 24.12, owner's variant A; it was buy_ok before).
 *  One exception, in no answer while every chain has check_before_buy: on a chain served for verify alone the same code
 *  asks for ask_human (apps/stocks-verify-only.mjs; the words to publish with it: deployment/BNB-CHAIN.md). */
export const ACTIONS = Object.freeze(['buy_ok', 'do_not_buy', 'ask_again_later', 'do_not_pay_again', 'buy_pass', 'fix_arguments', 'check_before_buy', 'ask_human'])
/** Each code to exactly one action. */
export const ACTION_OF = Object.freeze({
  issuer_listed: 'check_before_buy', issuer_listed_off_hours: 'check_before_buy', list_stale: 'ask_again_later', imitates: 'do_not_buy', not_listed: 'do_not_buy', cannot_tell: 'ask_again_later',
  name_match: 'check_before_buy', buy_allowed: 'buy_ok', buy_denied: 'do_not_buy', buy_unknown: 'ask_again_later', buy_unverified: 'ask_human', simulation_only: 'check_before_buy',
  bad_arguments: 'fix_arguments', not_found: 'fix_arguments', refused: 'fix_arguments', rate_limited: 'ask_again_later', unavailable: 'ask_again_later', simulation_timeout: 'ask_again_later',
  payment_unknown: 'do_not_pay_again', pass_no_credits: 'buy_pass', payment_required: 'buy_pass',
})
/** The fields an answer carries for a code: the code and its action. */
export const codeFields = (code) => ({ code, action: ACTION_OF[code] })
/** Only the policy's final decision permits a buy; a simulation supplies evidence, never permission. */
export const buyCodeOf = (decision) => decision === 'allow' ? 'buy_allowed' : decision === 'deny' ? 'buy_denied' : 'buy_unknown'
export const simulationCodeOf = (outcome) => outcome === 'refused' ? 'buy_denied' : outcome === 'quoted' || outcome === 'checked' ? 'simulation_only' : 'buy_unknown'
export const isAnswerCode = (c) => typeof c === 'string' && ANSWER_CODES.includes(c)
export const isDecisionCode = (c) => typeof c === 'string' && DECISION_CODES.includes(c)
export const isErrorCode = (c) => typeof c === 'string' && ERROR_CODES.includes(c)

/** The error code a status means when the answer names none. */
export function errorCodeOf (status) {
  if (status === 400 || status === 413 || status === 414 || status === 422) return 'bad_arguments'
  if (status === 404) return 'not_found'
  if (status === 402) return 'payment_required'
  if (status === 429) return 'rate_limited'
  if (!Number.isInteger(status) || status >= 500) return 'unavailable'
  return 'refused'
}

/**
 * ⚠ FAIL CLOSED: only coverage_verdict 'definite' is a verdict about a token off the list (outside review of #511). A
 *   missing or unknown field, an answer from a last good copy (list_stale), or a note saying "No verdict" is none.
 */
export const noVerdict = (x) => !x || x.coverage_verdict !== 'definite' || x.list_stale === true || (typeof x.coverage_note === 'string' && /^No verdict/.test(x.coverage_note))

/**
 * The decision code of one answer about a token: `listed` is whether it is on the issuer list read.
 * ⚠ issuer_listed IS EARNED, NEVER DEFAULTED (answer-code audit, 14.12): a listed answer is issuer_listed only with
 *   coverage_verdict 'definite' (the list read fresh, coverage.mjs) and the answer's own market block in the regular
 *   session. A last good copy is list_stale; no definite verdict is cannot_tell; outside the regular session, with the
 *   session unknown, or with no market block at all, issuer_listed_off_hours (check_before_buy reads the live gap).
 */
export function decisionCodeOf (x, listed) {
  if (listed === true) {
    if (x?.list_stale === true) return 'list_stale'
    if (x?.coverage_verdict !== 'definite') return 'cannot_tell'
    return x.market?.session === 'regular' ? 'issuer_listed' : 'issuer_listed_off_hours'
  }
  if (noVerdict(x)) return 'cannot_tell'
  return x.impostor || STRONG_RESEMBLANCE_KINDS.includes(x.resembles?.kind) ? 'imitates' : 'not_listed'
}

/**
 * The decision code of a search (find_stock_token, /api/find): an exact ticker or ISIN match is decided as a listed
 * answer; then, on a definite verdict only: a look-alike on our list whose symbol is exactly the query is imitates (it
 * outranks name matches on the list: an agent holding that contract must read do_not_buy, review of #528); matches by
 * brand, company name or prefix only (another issuer's list included) are name_match; not_listed only with nothing
 * matched. Anything without a definite verdict is cannot_tell. `matches` is a count or the list itself.
 */
export function searchCodeOf (x, { exact, matches, imitates = false }) {
  const n = Array.isArray(matches) ? matches.length : Number.isInteger(matches) ? matches : 0
  if (exact === true && n > 0) return decisionCodeOf(x, true)
  if (noVerdict(x)) return 'cannot_tell'
  if (imitates === true) return 'imitates'
  return n > 0 ? 'name_match' : 'not_listed'
}

/** The request id said with a payment of unknown outcome: 16 hex, made by the server, never the client's text. */
export const REQUEST_ID = /^[a-f0-9]{16}$/
export const PAYMENT_UNKNOWN_RETRY_S = 30
/**
 * A payment of unknown outcome, worded for an agent: do not pay again, how to find out, whom to write to with what it
 * was given. The same sentence over HTTP and MCP. A request id not in our form is never repeated.
 */
export function paymentUnknownSentence (requestId) {
  const id = typeof requestId === 'string' && REQUEST_ID.test(requestId) ? `request id ${requestId}` : 'the time of the request'
  return `the payment could not be finished and its outcome is not known: the USDC may have moved. Do not pay again. Send the same request again after ${PAYMENT_UNKNOWN_RETRY_S} seconds: it gives the pass if the payment is found. GET /api/pass with no payment answers 200 while a pass is active. If it stays unknown, write to hello@proofofstock.com with ${id}.`
}
export const PASS_NO_CREDITS = 'this pass has no series credits left for this request; buy another pass'
