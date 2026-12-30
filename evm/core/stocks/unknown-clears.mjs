// @ts-check
// evm/core/stocks/unknown-clears.mjs: what can clear an UNKNOWN of check_before_buy: time, the caller's wallet, or only a
// human. The answer's `code` and `action` (check-before-buy.mjs answerCodeOf) and its `next` steps (next-steps.mjs) both
// read it here, so neither can tell an agent to ask again for something asking again never changes.
//
// ⚠ ADVICE ONLY. Nothing here changes a rule or a decision: it reads the finished rules. An unknown stays an unknown.
// ⚠ A NEW REASON IS CLASSIFIED OR THE TESTS FAIL (unknown-clears.test.mjs holds CLEARED_BY equal to UNKNOWN_REASONS); one
//   that is not in the table is read as time's, the answer every unknown gave before the table.

import { usEquitySession, newYorkClock, NYSE_CALENDAR } from './market-session.mjs'
import { FROZEN_GRACE_S, lastRegularClose, nyInstant } from './market-block.mjs'

/**
 * @typedef {object} RuleLike  one rule of an answer, the fields read here
 * @property {string} [rule]
 * @property {boolean|null} [ok]
 * @property {boolean} [enforced]
 * @property {string} [reason]
 * @property {string} [basis]
 */
/** @typedef {'time'|'human'|'wallet'|'follows'|'none'} ClearedBy */
/**
 * @typedef {object} Clears
 * @property {boolean} human        a rule only a human's decision gets past
 * @property {boolean} otherIssuer  ...because another issuer lists the token (no policy field changes that)
 * @property {boolean} wallet       a rule the same call with the buyer's public address can clear
 * @property {boolean} time         a rule time can clear, or nothing said why
 * @property {string[]} timeReasons the reasons time can clear, in the rules' order
 */

/**
 * Per reason of a rule left unknown, what clears it.
 *   time     asking again can: a source not read now, a price standing still, a pool's state
 *   human    asking again cannot, whatever is sent: another issuer's token, a source that publishes nothing (under strict)
 *   wallet   the same call with `wallet` can, when none was given; with one given it was a read that failed, so time
 *   follows  nothing of its own: the rule was not reached because of another one, which says what clears it
 *   none     not an unknown at all (the policy turned the rule off)
 * @type {Readonly<Record<string, ClearedBy>>}
 */
export const CLEARED_BY = Object.freeze({
  registry_unavailable: 'time', listing_not_backed_yet: 'time', not_reached: 'follows', passport_unavailable: 'time', no_reference: 'time', reference_age_unknown: 'time',
  reference_held: 'time', no_premium: 'time', no_reading: 'time', reading_stale: 'time', quote_unavailable: 'time', no_wallet: 'wallet', dry_run_unknown: 'time',
  sell_leg_unknown: 'time', sell_leg_not_run: 'time', dry_run_missing: 'time',
  no_mid_at_quote: 'time', no_mid: 'time', mid_stale: 'time',
  // A mid read at our own head holds only with this wallet's dry run behind it: without a wallet it never does.
  mid_at_head_unbacked: 'wallet', mid_at_head_stale: 'time', mid_dry_run_apart: 'time',
  transfers_unread: 'time', buyer_unknown: 'wallet', pool_life_unavailable: 'time', pool_not_tracked: 'time', paused_unknown: 'time', not_lookalike_unproven: 'time',
  turned_off: 'none', answer_mismatch: 'time', no_source: 'human', other_issuer: 'human',
  pool_down: 'time', pool_fall_pending: 'time', sell_back_unread: 'time', issuer_record_unavailable: 'time', quote_expired: 'time', pool_life_stale: 'time',
  sequencer_not_up: 'time', head_not_current: 'time', reference_frozen: 'time',
})

/**
 * On a token another issuer lists, these say only that this service does not read it: the recorder, the issuer's record,
 * the reference and the transfer rules are the chain's own issuer's, and simulate_buy refuses a token whose list publishes
 * no pause state. They follow from other_issuer: neither waiting nor a wallet clears them while it stands.
 */
export const FOLLOWS_OTHER_ISSUER = Object.freeze(['not_reached', 'passport_unavailable', 'no_reference', 'no_premium', 'no_reading', 'issuer_record_unavailable',
  'paused_unknown', 'transfers_unread', 'buyer_unknown', 'mid_at_head_unbacked', 'no_wallet', 'no_source'])

/**
 * What can clear the enforced rules left unknown.
 * no_source is the human's only where strict refused a rule with nothing to read (basis not_reported, or no basis said
 * under a strict policy); a `checked` rule with a field missing from a record is a read that may come back.
 * @param {readonly RuleLike[]|null|undefined} rules
 * @param {{ walletGiven?: boolean, strict?: boolean }} [o]
 * @returns {Clears}
 */
export function clearsOf (rules, { walletGiven = true, strict = false } = {}) {
  const unread = (Array.isArray(rules) ? rules : []).filter((x) => x && x.enforced && x.ok !== true && x.ok !== false)
  const otherIssuer = unread.some((x) => x.reason === 'other_issuer')
  let human = otherIssuer, wallet = false
  /** @type {string[]} */
  const timeReasons = []
  for (const x of unread) {
    const reason = String(x.reason)
    if (reason === 'other_issuer' || (otherIssuer && FOLLOWS_OTHER_ISSUER.includes(reason))) continue
    const by = Object.hasOwn(CLEARED_BY, reason) ? CLEARED_BY[reason] : 'time'
    if (by === 'follows' || by === 'none') continue
    if (by === 'human' && (x.basis === 'not_reported' || (x.basis === undefined && strict))) human = true
    else if (by === 'wallet' && !walletGiven) wallet = true
    else timeReasons.push(reason)
  }
  return { human, otherIssuer, wallet, time: timeReasons.length > 0 || (!human && !wallet), timeReasons }
}

/** The shortest and the longest wait an answer names, in seconds (next's `after_s`). */
export const WAIT_MIN_S = 60
export const WAIT_MAX_S = 86400
/** On a weekday night, for a token whose issuer priced it after the close: it may price it again at any hour. */
export const WAIT_NIGHT_S = 900
/** The regular session's opening, in minutes after midnight New York time. */
const OPEN_MINUTES = 9 * 60 + 30
/** The reasons that stand until the US market opens, while the issuer's price is frozen since the close. */
export const UNTIL_OPEN_REASONS = Object.freeze(['reference_frozen', 'reference_held'])

/**
 * The next opening of the regular US session after `ms` (09:30 New York, no weekend, no holiday), or null when the
 * calendar does not cover the days up to it: never a guess.
 * @param {number} ms
 * @param {typeof NYSE_CALENDAR} [calendar]
 * @returns {number|null}
 */
export function nextRegularOpen (ms, calendar = NYSE_CALENDAR) {
  if (!Number.isFinite(ms)) return null
  for (let k = 0; k <= 12; k++) {
    const day = ms + k * 86400e3
    if (!calendar.years.includes(newYorkClock(day).year)) return null
    const open = nyInstant(day, OPEN_MINUTES)
    if (Number.isFinite(open) && open > ms && usEquitySession(open, calendar).session === 'regular') return open
  }
  return null
}

/**
 * How long to wait before asking again, in whole seconds: until the next regular open when a rule rests on an issuer's
 * price that stands still since the close (the answer's own market block says so: reference_frozen_since), else
 * WAIT_MIN_S. Every rule time can clear must clear, so the longest known wait is the answer's.
 *
 * An issuer that priced the token after that close quotes outside the regular session, so the opening is too late to
 * come back: on a weekday WAIT_NIGHT_S; on a weekend or a holiday the New York midnight that starts the next trading day.
 * In the first hour after a close (FROZEN_GRACE_S) the block dates every price at the close, so it cannot tell yet
 * whether the issuer goes on quoting: WAIT_NIGHT_S too.
 * The market block can be older than generated_at (it is read before the quote): once the session is on, a minute.
 * @param {{ generated_at?: unknown, market?: { reference_frozen_since?: unknown }|null }} answer
 * @param {readonly string[]} timeReasons  clearsOf's
 * @returns {number}
 */
export function waitOf (answer, timeReasons) {
  if (!answer.market?.reference_frozen_since || !timeReasons.some((x) => UNTIL_OPEN_REASONS.includes(x))) return WAIT_MIN_S
  const now = typeof answer.generated_at === 'string' ? Date.parse(answer.generated_at) : NaN
  const { session, reason } = usEquitySession(now)
  const open = session === 'regular' ? null : nextRegularOpen(now)
  if (open == null) return WAIT_MIN_S
  const close = lastRegularClose(now)
  const pricedLate = close != null && Date.parse(String(answer.market.reference_frozen_since)) > close
  const tooEarlyToTell = close != null && now - close <= FROZEN_GRACE_S * 1000
  const dayOff = reason === 'weekend' || reason === 'holiday'
  const until = !pricedLate && !tooEarlyToTell ? open : dayOff ? open - OPEN_MINUTES * 60e3 : Math.min(open, now + WAIT_NIGHT_S * 1000)
  return Math.min(WAIT_MAX_S, Math.max(WAIT_MIN_S, Math.ceil((until - now) / 1000)))
}
