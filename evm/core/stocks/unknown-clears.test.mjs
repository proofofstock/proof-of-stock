// @ts-check
// evm/core/stocks/unknown-clears.test.mjs: what can clear an UNKNOWN (time, the wallet, only a human), and how long the
// wait is when an issuer's price stands still until the US market opens. Every date and rule below is made up.
//
// Run: node evm/core/stocks/unknown-clears.test.mjs
import { lastRegularClose } from './market-block.mjs'
import { CLEARED_BY, FOLLOWS_OTHER_ISSUER, UNTIL_OPEN_REASONS, WAIT_MIN_S, WAIT_MAX_S, WAIT_NIGHT_S, clearsOf, nextRegularOpen, waitOf } from './unknown-clears.mjs'
import { UNKNOWN_REASONS, answerCodeOf } from './check-before-buy.mjs'
import { nextOfCheck, NOTE_OF, OTHER_ISSUER_NOTE } from './next-steps.mjs'
import { ACTION_OF } from './answer-codes.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
/** @param {unknown} x */
const J = (x) => JSON.stringify(x)
const A = '0x' + 'a1'.repeat(20)
/** @param {string} reason @param {object} [o] */
const unk = (reason, o = {}) => ({ rule: 'some_rule', enforced: true, ok: null, reason, basis: 'checked', ...o })
/** @param {any[]} rules @param {object} [o] @returns {any[]} */
const next = (rules, o = {}) => nextOfCheck({ decision: 'unknown', chain: 'base', token: A, usd: 50, wallet_checked: true, policy: { strict: false }, rules, ...o })
/** @param {any[]} steps */
const acts = (steps) => steps.map((s) => s.action).join()

console.log('every reason is classified')
check('CLEARED_BY names every reason of UNKNOWN_REASONS and no other: a new reason must say what clears it', J([...UNKNOWN_REASONS].sort()) === J(Object.keys(CLEARED_BY).sort()))
check('the reasons that follow other_issuer, and those that wait for the open, are reasons of the list', [...FOLLOWS_OTHER_ISSUER, ...UNTIL_OPEN_REASONS].every((x) => UNKNOWN_REASONS.includes(x)))

console.log('another issuer lists the token')
{
  const oi = unk('other_issuer')
  const alone = next([oi])
  check('other_issuer alone: ask_human, nothing callable, never ask_again_later', acts(alone) === 'ask_human' && alone[0].tool == null && alone[0].args == null, J(alone))
  check('...its note says no policy field clears it, never that strict stopped it', alone[0].note === OTHER_ISSUER_NOTE && !/strict/.test(OTHER_ISSUER_NOTE) && alone[0].note !== NOTE_OF.ask_human)
  const live = [oi, unk('no_reference'), unk('not_reached'), unk('no_reading'), unk('paused_unknown'), unk('transfers_unread'), unk('no_source'), unk('passport_unavailable'), unk('issuer_record_unavailable')]
  check('...with what follows from it (no reading, no reference, no pause state of another issuer\'s token): still ask_human alone', acts(next(live)) === 'ask_human', J(next(live)))
  check('...and the code says the same: buy_unverified, ask_human', answerCodeOf('unknown', live) === 'buy_unverified' && ACTION_OF[/** @type {'buy_unverified'} */ (answerCodeOf('unknown', live))] === 'ask_human')
  check('...no wallet clears it either: no pass_wallet', acts(next([oi, unk('buyer_unknown')], { wallet_checked: false })) === 'ask_human')
  const mixed = [oi, unk('sequencer_not_up')]
  check('...beside a reason time can clear: ask_human first, then ask_again_later, and the code asks the human', acts(next(mixed)) === 'ask_human,ask_again_later' && answerCodeOf('unknown', mixed) === 'buy_unverified', J(next(mixed)))
}

console.log('the buyer\'s address')
for (const reason of ['buyer_unknown', 'no_wallet', 'mid_at_head_unbacked']) {
  const r = [unk(reason)]
  check(`${reason}, no wallet given: pass_wallet, and the code never says ask again`, acts(next(r, { wallet_checked: false })) === 'pass_wallet' && answerCodeOf('unknown', r, { walletGiven: false }) === 'buy_unverified', J(next(r, { wallet_checked: false })))
  check(`...a wallet given: a read that failed, ask again later`, acts(next(r)) === 'ask_again_later' && answerCodeOf('unknown', r, { walletGiven: true }) === 'buy_unknown')
}
check('no_source under strict beside no wallet: ask_human, then pass_wallet, no ask_again_later', acts(next([unk('no_source', { basis: 'not_reported' }), unk('buyer_unknown')], { wallet_checked: false, policy: { strict: true } })) === 'ask_human,pass_wallet')
check('no_source of a record with a field missing (basis checked) is a read that may come back: ask again later, as its code says', acts(next([unk('no_source')], { policy: { strict: true } })) === 'ask_again_later' && answerCodeOf('unknown', [unk('no_source')]) === 'buy_unknown')

check('what only the wallet clears beside what time clears: ask again later, as before', answerCodeOf('unknown', [unk('buyer_unknown'), unk('quote_expired')], { walletGiven: false }) === 'buy_unknown')

console.log('time')
for (const reason of UNKNOWN_REASONS.filter((x) => CLEARED_BY[x] === 'time')) check(`${reason} alone: ask_again_later, buy_unknown`, acts(next([unk(reason)])) === 'ask_again_later' && answerCodeOf('unknown', [unk(reason)]) === 'buy_unknown')
check('a reason not in the table, or none at all, is time\'s: the answer before the table', clearsOf([unk('a_reason_from_later')]).time && clearsOf([]).time && clearsOf(null).time && clearsOf([unk('not_reached')]).time)
check('a rule turned off, failed or held counts for nothing', J(clearsOf([unk('other_issuer', { enforced: false }), unk('other_issuer', { ok: false }), unk('other_issuer', { ok: true }), unk('quote_expired')])) === J({ human: false, otherIssuer: false, wallet: false, time: true, timeReasons: ['quote_expired'] }))
check('an allow and a deny keep their codes whatever the rules say', answerCodeOf('allow', [unk('other_issuer')]) === 'buy_allowed' && answerCodeOf('deny', [unk('other_issuer')]) === 'buy_denied')

{
  const waits = UNKNOWN_REASONS.filter((x) => CLEARED_BY[x] === 'time')
  const odd = waits.flatMap((x) => waits.map((y) => [unk(x), unk(y)])).filter((r) => answerCodeOf('unknown', r) !== 'buy_unknown' || acts(next(r)) !== 'ask_again_later')
  check('only temporary reasons left, any two of them: still buy_unknown, ask_again_later, and no human in next', odd.length === 0 && ACTION_OF.buy_unknown === 'ask_again_later', J(odd.slice(0, 2)))
}

console.log('the next opening')
for (const [what, from, open] of [
  ['overnight in the week', '2026-12-02T02:00:00Z', '2026-12-02T14:30:00Z'],
  ['before the open, pre-market', '2026-12-02T13:00:00Z', '2026-12-02T14:30:00Z'],
  ['in the session: the next day\'s', '2026-12-02T15:00:00Z', '2026-12-03T14:30:00Z'],
  ['at the opening itself: the next day\'s', '2026-12-02T14:30:00Z', '2026-12-03T14:30:00Z'],
  ['a weekend', '2026-12-05T15:00:00Z', '2026-12-07T14:30:00Z'],
  ['a holiday before a weekend, after an early close', '2026-12-24T19:00:00Z', '2026-12-28T14:30:00Z'],
  ['over the start of daylight saving', '2027-03-12T22:00:00Z', '2027-03-15T13:30:00Z'],
  ['over its end', '2027-11-05T21:00:00Z', '2027-11-08T14:30:00Z'],
]) check(`${what}: ${open}`, nextRegularOpen(Date.parse(from)) === Date.parse(open), String(nextRegularOpen(Date.parse(from))))
check('past the holiday calendar, or no time at all: null, never a guess', nextRegularOpen(Date.parse('2027-12-31T22:00:00Z')) === null && nextRegularOpen(NaN) === null)

console.log('after_s')
{
  /** @param {number|null} ms */
  const iso = (ms) => (ms == null ? null : new Date(ms).toISOString())
  // Frozen at the close itself unless a case says otherwise, as the market block dates it.
  /** @param {string} at @param {string|null} [since] */
  const ans = (at, since = iso(lastRegularClose(Date.parse(at))) ?? '2027-12-31T21:00:00.000Z') => ({ generated_at: at, market: { session: 'closed', reference_frozen_since: since, note: null } })
  const held = ['reference_held']
  check('a price frozen since the close, overnight: the seconds to the next opening', waitOf(ans('2026-12-02T02:00:00.000Z'), held) === 45000, String(waitOf(ans('2026-12-02T02:00:00.000Z'), held)))
  check('...a part of a second is rounded up, never before the opening', waitOf(ans('2026-12-02T14:28:00.500Z'), held) === 120)
  check('...over a weekend: no more than a day', waitOf(ans('2026-12-05T15:00:00.000Z'), held) === WAIT_MAX_S && WAIT_MAX_S === 86400)
  check('...seconds before the opening: never sooner than a minute', waitOf(ans('2026-12-02T14:29:50.000Z'), held) === WAIT_MIN_S && WAIT_MIN_S === 60)
  check('...past the holiday calendar: a minute', waitOf(ans('2027-12-31T22:00:00.000Z'), held) === 60)
  check('a held price the answer does not call frozen (the session is on): a minute', waitOf(ans('2026-12-02T16:00:00.000Z', null), held) === 60 && waitOf({ generated_at: '2026-12-02T02:00:00.000Z' }, held) === 60)
  check('a frozen price while only something else is unread: a minute', waitOf(ans('2026-12-02T02:00:00.000Z'), ['quote_unavailable', 'pool_not_tracked']) === 60)
  const pre = '2026-12-01T21:00:00.000Z'
  check('the market block read before the opening, the answer dated at it: a minute, not a day', waitOf(ans('2026-12-02T14:30:00.000Z', pre), held) === 60 && waitOf(ans('2026-12-02T14:30:03.000Z', pre), held) === 60)
  check('...and a second before it: a minute too', waitOf(ans('2026-12-02T14:29:59.000Z', pre), held) === 60)
  const late = '2026-12-02T00:30:00.000Z'
  check('an issuer that priced the token after the close, on a weekday night: a quarter of an hour, not the opening', waitOf(ans('2026-12-02T02:00:00.000Z', late), held) === WAIT_NIGHT_S && WAIT_NIGHT_S === 900)
  check('...near the opening: the opening', waitOf(ans('2026-12-02T14:25:00.000Z', late), held) === 300)
  check('...on a Sunday: the New York midnight that starts Monday', waitOf(ans('2026-12-06T18:00:00.000Z', '2026-12-05T00:59:00.000Z'), held) === 11 * 3600, String(waitOf(ans('2026-12-06T18:00:00.000Z', '2026-12-05T00:59:00.000Z'), held)))
  check('...on a holiday in the week: the midnight after it', waitOf(ans('2026-11-26T18:00:00.000Z', '2026-11-26T02:00:00.000Z'), held) === 11 * 3600)
  check('half an hour after a close nobody can tell yet whether the issuer goes on: a quarter of an hour', waitOf(ans('2026-12-14T21:30:00.000Z'), held) === 900 && waitOf(ans('2026-12-14T22:00:00.000Z'), held) === 900)
  check('...and an hour and a minute after it, frozen at the close: the opening', waitOf(ans('2026-12-14T22:01:00.000Z'), held) === 16.5 * 3600 - 60, String(waitOf(ans('2026-12-14T22:01:00.000Z'), held)))
  check('an answer with no time of its own: a minute', waitOf({ market: { reference_frozen_since: 'x' } }, held) === 60)
  const n = next([unk('reference_frozen'), unk('quote_expired'), unk('no_source', { basis: 'not_reported' })], { ...ans('2026-12-02T02:00:00.000Z'), policy: { strict: true } })
  check('next carries it: ask_human, then ask_again_later with the wait until the opening', acts(n) === 'ask_human,ask_again_later' && n[1].after_s === 45000, J(n))
  check('...and a weekend\'s step is not dropped by the step\'s own bound', next([unk('reference_held')], ans('2026-12-05T15:00:00.000Z'))[0]?.after_s === 86400)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
