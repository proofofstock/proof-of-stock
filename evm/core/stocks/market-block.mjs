// evm/core/stocks/market-block.mjs: the `market` block every answer with a price or a gap carries, so the session is
// said wherever a number is shown (Spec C, owner 11.12):
//
//   market: { session, reference_frozen_since, note }
//
// Outside the regular US session the issuer's reference is the last close, while the pools keep trading: a gap between
// the two is expected and is not a depeg. `reference_frozen_since` is that close (ISO), null in the regular session and
// when the calendar does not know the day. `note` is the one plain line an answer's summary puts first; null in the
// regular session.
//
// ⚠ A REFERENCE THE ISSUER KEEPS QUOTING IS NOT FROZEN. Robinhood quotes its tokens around the clock on weekdays, so a
//   reference updated well after the close (more than FROZEN_GRACE_S) is live, and a gap against it is a real gap. With
//   no reference time at all (verify, the landing) the calendar alone decides.
// ⚠ `unknown` IS NEVER RELAXED. A day past the holiday table is not called closed: no gap is excused on a guess.
//
// Pure, no dependencies beyond market-session.mjs.

import { usEquitySession, newYorkClock, NYSE_CALENDAR } from './market-session.mjs'

/** A reference updated this long after the close still counts as the close (the issuer's NAV is published late). */
export const FROZEN_GRACE_S = 3600
/** The reason a gap outside the regular session is a caution, never a block, in simulate_buy and check_before_buy. */
export const REFERENCE_FROZEN = 'reference_frozen'

const SESSION_HEAD = Object.freeze({ closed: 'US market closed', post: 'US market in after-hours', pre: 'US market in pre-market' })
const DAY = Object.freeze({ Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' })

/** The instant `hh:mm` New York time falls on, on the New York date of `ms` (daylight saving included). */
export function nyInstant (ms, minutes) {
  const c = newYorkClock(ms)
  const [y, m, d] = c.date.split('-').map(Number)
  for (const off of [4, 5]) {
    const t = Date.UTC(y, m - 1, d, Math.floor(minutes / 60) + off, minutes % 60)
    const k = newYorkClock(t)
    if (k.date === c.date && k.minutes === minutes) return t
  }
  return NaN
}

/**
 * The last regular-session close at or before `ms` (13:00 on an early-close day, else 16:00, New York), or null when
 * the calendar does not cover the days looked at.
 */
export function lastRegularClose (ms, calendar = NYSE_CALENDAR) {
  if (!Number.isFinite(ms)) return null
  for (let k = 0; k <= 12; k++) {
    const day = ms - k * 86400e3
    for (const minutes of [16 * 60, 13 * 60]) {
      const close = nyInstant(day, minutes)
      if (!Number.isFinite(close) || close > ms) continue
      const before = usEquitySession(close - 60e3, calendar), at = usEquitySession(close, calendar)
      if (before.session === 'unknown') return null
      if (before.session === 'regular' && at.session !== 'regular') return close
    }
  }
  return null
}

/**
 * The block.
 * @param {number} now  epoch ms
 * @param {object} [o]
 * @param {string|null} [o.referenceUpdatedAt]  when the issuer's reference last moved (ISO), when the answer has one
 * @param {object} [o.session]                  usEquitySession(now), when the caller already has it
 * @returns {{ session: string, reference_frozen_since: string|null, note: string|null }}
 */
const SESSION_ONLY_TAIL = "a stock token's pool keeps trading while its issuer's price may stand at the last close; each token's own market block says whether its price is frozen."

export function marketBlock (now, { referenceUpdatedAt = null, session = null, calendar = NYSE_CALENDAR } = {}) {
  const s = session && session.session ? session : usEquitySession(now, calendar)
  if (s.session === 'regular') return { session: 'regular', reference_frozen_since: null, note: null }
  if (!SESSION_HEAD[s.session]) return { session: 'unknown', reference_frozen_since: null, note: 'US market session unknown (past our holiday calendar): a gap is read as in the regular session.' }
  const close = lastRegularClose(now, calendar)
  const head = SESSION_HEAD[s.session] + (s.session === 'closed' && s.holiday ? ` for ${s.holiday}` : '')
  const tail = 'the pool keeps trading, so a gap is expected and is not a depeg.'
  const dayOf = (t) => (newYorkClock(now).date === newYorkClock(t).date ? 'today\'s' : `${DAY[newYorkClock(t).weekday]}'s`)
  const ref = referenceUpdatedAt ? Date.parse(referenceUpdatedAt) : NaN
  // ⚠ FROZEN IS PER TOKEN, NEVER PER CLOCK (#489 audit): an issuer may keep quoting after the close (Robinhood's weekday
  //   hours), so with no reference time of this token's own nothing is called frozen; the line names the session only.
  if (!Number.isFinite(ref)) return { session: s.session, reference_frozen_since: null, note: `${head}: ${SESSION_ONLY_TAIL}` }
  if (close == null) return { session: s.session, reference_frozen_since: null, note: `${head}: the issuer's price is the last close; ${tail}` }
  if (Number.isFinite(ref) && ref > close + FROZEN_GRACE_S * 1000) {
    // The issuer kept quoting after the close (Robinhood's weekday hours): while it still is, the gap is measured.
    if (now - ref <= FROZEN_GRACE_S * 1000) return { session: s.session, reference_frozen_since: null, note: `${head}: the issuer is still quoting this token after the close, so a gap is measured against a live price.` }
    // It stopped since (the weekend): its last quote is what stands still now.
    return { session: s.session, reference_frozen_since: new Date(ref).toISOString(), note: `${head}: the issuer's price is its last quote, from ${dayOf(ref).replace("'s", '')}; ${tail}` }
  }
  return { session: s.session, reference_frozen_since: new Date(close).toISOString(), note: `${head}: the issuer's price is ${dayOf(close)} close; ${tail}` }
}

/** Whether a gap in this answer is against a frozen reference: the only case a gap alone is a caution, not a block. */
export const isFrozen = (m) => Boolean(m && m.reference_frozen_since)

/**
 * Whether a gap, or an alert on a gap, may raise an alarm, and why not (Spec C addendum, 11.12): outside the regular
 * US session (after_hours), against an issuer's price frozen since the close (reference_frozen), or from a reading or
 * a reference too old to stand for now (stale_reading). A session the calendar does not know is never a reason:
 * nothing is excused on a guess. The record keeps its numbers either way; this only says whether they are an alarm.
 */
export const NOT_ALERTABLE_REASONS = Object.freeze(['after_hours', 'reference_frozen', 'stale_reading'])
const AFTER_HOURS = new Set(['pre', 'post', 'closed'])
const sessionName = (s) => (typeof s === 'string' ? s : (s && s.session) || null)
/**
 * Whether a gap seen at that session may trip a gap alert (Spec C §4): everywhere but pre, post and closed. A session
 * the calendar does not know, or none at all, is read as the regular one: normal rules, alertable, may trip.
 */
export const gapMayTrip = (s) => !AFTER_HOURS.has(sessionName(s))
/**
 * Whether the issuer still quotes this token outside the regular session: its reference moved more than the grace hour
 * after the close and within the last hour (the market block then says "still quoting", reference_frozen_since null).
 * Then a gap is measured against a live price: normal rules, no after_hours excuse.
 */
export const liveOf = (m, referenceAgeS) => Boolean(m && AFTER_HOURS.has(m.session) && !isFrozen(m)
  && Number.isFinite(referenceAgeS) && referenceAgeS >= 0 && referenceAgeS <= FROZEN_GRACE_S)
export function alertabilityOf ({ session = null, market = null, stale = false, live = false } = {}) {
  const s = sessionName(session) || (market && market.session) || null
  const why = []
  if (!gapMayTrip(s) && live !== true) why.push('after_hours')
  if (isFrozen(market)) why.push('reference_frozen')
  if (stale === true) why.push('stale_reading')
  return { alertable: why.length === 0, not_alertable_reasons: why }
}
const NOT_ALERTABLE_WORDS = Object.freeze({
  after_hours: 'outside the regular US session',
  reference_frozen: "the issuer's price is frozen since the close",
  stale_reading: 'the reading or the reference is too old to stand for now',
})
/** The plain sentence of why a record is not alertable; '' when it is. */
export const notAlertableLine = (a) => (a && a.alertable === false && a.not_alertable_reasons.length
  ? `Not alertable (${a.not_alertable_reasons.join(', ')}): ${a.not_alertable_reasons.map((r) => NOT_ALERTABLE_WORDS[r]).join('; ')}.`
  : '')

/** The session's block with no token's reference in it: for a body that answers about many tokens (a batch, a board). */
export const sessionOnly = (m) => (m && m.session ? {
  session: m.session, reference_frozen_since: null,
  note: m.note && AFTER_HOURS.has(m.session) ? `${String(m.note).split(':')[0]}: ${SESSION_ONLY_TAIL}` : m.note ?? null,
} : null)

/** A summary with the session's line first, when there is one. */
export const withMarketLine = (m, summary) => (m && m.note ? `${m.note} ${summary || ''}`.trim() : summary)

/** The block as a JSON Schema fragment, for the schemas that carry it. */
export const MARKET_SCHEMA = Object.freeze({
  type: 'object',
  required: ['session', 'reference_frozen_since', 'note'],
  additionalProperties: false,
  properties: {
    session: { enum: ['pre', 'regular', 'post', 'closed', 'unknown'] },
    reference_frozen_since: { type: ['string', 'null'] },
    note: { type: ['string', 'null'] },
  },
})
