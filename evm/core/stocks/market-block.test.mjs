// evm/core/stocks/market-block.test.mjs: Spec C (owner 11.12), the `market` block every answer with a price or a gap
// carries, and what reads it: the passport, the receipt, the premium signals. The calendar it stands on is held per
// year (2026, 2027) here too: every holiday a closed day, every early close shut at 13:00.
//
// Run: node evm/core/stocks/market-block.test.mjs
import { marketBlock, lastRegularClose, isFrozen, withMarketLine, FROZEN_GRACE_S, REFERENCE_FROZEN, MARKET_SCHEMA, alertabilityOf, notAlertableLine, NOT_ALERTABLE_REASONS } from './market-block.mjs'
import { usEquitySession, NYSE_CALENDAR } from './market-session.mjs'
import { buildPassport } from './passport.mjs'
import { overview } from './cross-chain.mjs'
import { makeReceipt, receiptHash } from './receipt.mjs'
import { premiumSignals, isAfterHours, gapMayTrip } from './signals.mjs'
import { gapMayTrip as gapMayTripOfBlock, liveOf, sessionOnly } from './market-block.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  failures.push(line); console.log(line)
}
// A reference that last moved long before any close in these checks: the token's own time, frozen since the close.
const OLD_REF = '2025-06-02T20:00:00Z'
const at = (iso, o = { referenceUpdatedAt: OLD_REF }) => marketBlock(Date.parse(iso), o)
const KEYS = ['note', 'reference_frozen_since', 'session']

console.log('the block')
{
  const open = at('2026-12-08T15:00:00Z') // a Tuesday, 10:00 New York
  check('the regular session: no frozen reference, no line', open.session === 'regular' && open.reference_frozen_since === null && open.note === null)
  check('the block has exactly session, reference_frozen_since and note', Object.keys(open).sort().join() === KEYS.join() && Object.keys(at('2026-12-12T15:00:00Z')).sort().join() === KEYS.join())
  const sat = at('2026-12-12T15:00:00Z')
  check('a Saturday: closed, frozen since Friday 16:00 New York', sat.session === 'closed' && sat.reference_frozen_since === '2026-12-11T21:00:00.000Z', JSON.stringify(sat))
  check('...and its line says the price is Friday\'s close and a gap is not a depeg', sat.note === "US market closed: the issuer's price is Friday's close; the pool keeps trading, so a gap is expected and is not a depeg.", sat.note)
  const post = at('2026-12-08T22:00:00Z')
  check('after-hours: frozen since today\'s close', post.session === 'post' && post.reference_frozen_since === '2026-12-08T21:00:00.000Z' && post.note.startsWith('US market in after-hours: the issuer\'s price is today\'s close'), JSON.stringify(post))
  const pre = at('2026-12-14T12:00:00Z') // Monday 07:00 New York
  check('pre-market on a Monday: frozen since Friday\'s close', pre.session === 'pre' && pre.reference_frozen_since === '2026-12-11T21:00:00.000Z' && pre.note.includes('Friday\'s close'), JSON.stringify(pre))
  const night = at('2026-12-09T06:00:00Z') // Wednesday 01:00 New York
  check('overnight on a weekday: closed, frozen since the evening before\'s close', night.session === 'closed' && night.reference_frozen_since === '2026-12-08T21:00:00.000Z' && night.note.includes('Tuesday\'s close'), JSON.stringify(night))
  const xmas = at('2026-12-25T15:00:00Z')
  check('a holiday: closed, named, frozen since the early close the day before (13:00)', xmas.session === 'closed' && xmas.note.startsWith('US market closed for Christmas Day:') && xmas.reference_frozen_since === '2026-12-24T18:00:00.000Z', JSON.stringify(xmas))
  const early = at('2026-11-27T19:00:00Z')
  check('an early-close day after 13:00: after-hours, frozen since 13:00', early.session === 'post' && early.reference_frozen_since === '2026-11-27T18:00:00.000Z')
  const summer = at('2026-07-03T15:00:00Z')
  check('daylight saving: Independence Day (observed) frozen since Thursday 16:00 EDT', summer.reference_frozen_since === '2026-07-02T20:00:00.000Z' && summer.session === 'closed')
  const newYear = at('2027-01-01T15:00:00Z')
  check('across the year: New Year\'s Day 2027 is frozen since 31 December 2026', newYear.reference_frozen_since === '2026-12-31T21:00:00.000Z')
  const unk = at('2028-03-01T15:00:00Z')
  check('past the calendar: unknown, never frozen (nothing is excused on a guess)', unk.session === 'unknown' && unk.reference_frozen_since === null && /unknown/.test(unk.note) && !isFrozen(unk))
  check('a NaN instant is unknown', marketBlock(NaN).session === 'unknown' && marketBlock(NaN).reference_frozen_since === null)
}

console.log('a reference the issuer keeps quoting')
{
  // Robinhood quotes around the clock on weekdays: a reference that moved a minute ago at 01:00 New York is live.
  const live = at('2026-12-09T06:00:00Z', { referenceUpdatedAt: '2026-12-09T05:59:00Z' })
  check('a reference updated after the close and still moving is not frozen: the gap is measured', live.session === 'closed' && live.reference_frozen_since === null && live.note.includes('still quoting'), JSON.stringify(live))
  const stopped = at('2026-12-12T15:00:00Z', { referenceUpdatedAt: '2026-12-12T00:59:00Z' })
  check('one that kept quoting after the close and then stopped is frozen since its own last quote', stopped.reference_frozen_since === '2026-12-12T00:59:00.000Z' && stopped.note.includes('its last quote, from Friday'), JSON.stringify(stopped))
  const nav = at('2026-12-12T15:00:00Z', { referenceUpdatedAt: '2026-12-11T21:20:00Z' })
  check('a NAV published within the grace hour after the close is still the close', nav.reference_frozen_since === '2026-12-11T21:00:00.000Z' && FROZEN_GRACE_S === 3600)
  const old = at('2026-12-12T15:00:00Z', { referenceUpdatedAt: '2026-12-10T21:00:00Z' })
  check('a reference older than the close is frozen since the close', old.reference_frozen_since === '2026-12-11T21:00:00.000Z')
  const given = marketBlock(Date.parse('2026-12-08T15:00:00Z'), { session: { session: 'closed', holiday: null }, referenceUpdatedAt: OLD_REF })
  check('a session the caller already holds is used as given', given.session === 'closed' && given.reference_frozen_since != null)
}

console.log('helpers')
{
  const m = at('2026-12-12T15:00:00Z')
  check('withMarketLine puts the line first, once', withMarketLine(m, 'X.') === m.note + ' X.' && withMarketLine(at('2026-12-08T15:00:00Z'), 'X.') === 'X.' && withMarketLine(null, 'X.') === 'X.')
  check('isFrozen only on a frozen reference', isFrozen(m) && !isFrozen(at('2026-12-08T15:00:00Z')) && !isFrozen(null))
  check('the reason code is reference_frozen', REFERENCE_FROZEN === 'reference_frozen')
  check('the schema fragment requires the three fields and nothing else', MARKET_SCHEMA.required.join() === 'session,reference_frozen_since,note' && MARKET_SCHEMA.additionalProperties === false)
  check('lastRegularClose of an instant in the session is the day before\'s close', lastRegularClose(Date.parse('2026-12-08T15:00:00Z')) === Date.parse('2026-12-07T21:00:00Z'))
  check('lastRegularClose at exactly 16:00 is that close', lastRegularClose(Date.parse('2026-12-08T21:00:00Z')) === Date.parse('2026-12-08T21:00:00Z'))
}

// ── the calendar, per year (Spec C §5): every holiday a closed day, every early close shut at 13:00 ──────────────────
const nyNoon = (d) => { const t = Date.parse(d + 'T17:00:00Z'); return usEquitySession(t).session === 'closed' || usEquitySession(t).session === 'regular' ? t : Date.parse(d + 'T16:00:00Z') }
for (const year of [2026, 2027]) {
  console.log(`the calendar of ${year}`)
  const hol = Object.entries(NYSE_CALENDAR.holidays).filter(([d]) => d.startsWith(String(year)))
  check(`${year}: ten full-day holidays in the table`, hol.length === 10, String(hol.length))
  for (const [d, name] of hol) {
    const s = usEquitySession(nyNoon(d))
    check(`${year}: ${d} (${name}) is closed at noon, named`, s.session === 'closed' && s.reason === 'holiday' && s.holiday === name, JSON.stringify(s))
    const m = marketBlock(nyNoon(d), { referenceUpdatedAt: OLD_REF })
    // The first day of the table: the close before it is in a year the table does not hold, so no time is made up.
    if (year === NYSE_CALENDAR.years[0] && d.endsWith('-01-01')) check(`${year}: ${d} is closed, its close before the table unknown (null, not a guess)`, m.session === 'closed' && m.reference_frozen_since === null && m.note.includes(name))
    else check(`${year}: ${d} answers frozen since the last trading day's close`, m.session === 'closed' && m.reference_frozen_since != null && Date.parse(m.reference_frozen_since) < nyNoon(d) && m.note.includes(name))
  }
  const early = Object.keys(NYSE_CALENDAR.earlyCloses).filter((d) => d.startsWith(String(year)))
  check(`${year}: its early closes are in the table`, early.length >= 1)
  for (const d of early) {
    const s1230 = usEquitySession(Date.parse(d + 'T17:30:00Z')), s1330 = usEquitySession(Date.parse(d + 'T18:30:00Z'))
    check(`${year}: ${d} is regular at 12:30 and after-hours at 13:30 New York`, s1230.session === 'regular' && s1230.early_close === true && s1330.session === 'post')
  }
}
check('2026: the day after Thanksgiving and Christmas Eve close early', ['2026-11-27', '2026-12-24'].every((d) => d in NYSE_CALENDAR.earlyCloses))
check('2027: Juneteenth is observed on Friday 18 June and Independence Day on Monday 5 July', usEquitySession(Date.parse('2027-06-18T16:00:00Z')).reason === 'holiday' && usEquitySession(Date.parse('2027-07-05T16:00:00Z')).reason === 'holiday')
check('2027: Good Friday is 26 March', NYSE_CALENDAR.holidays['2027-03-26'] === 'Good Friday')
check('an ordinary Wednesday of each year is regular at 11:00 New York', usEquitySession(Date.parse('2026-03-11T15:00:00Z')).session === 'regular' && usEquitySession(Date.parse('2027-03-10T16:00:00Z')).session === 'regular')

console.log('the passport carries it')
{
  const A = '0x' + 'aa'.repeat(20)
  const rec = { issuer: 'coinbase', chain_id: 8453, address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: 1, multiplier_pending: null, supplied: true, paused: [], reference: { kind: 'nav_total_return', price_usd: 180, bid: null, ask: null, updated_at: '2026-12-11T21:05:00Z', halted: null } }
  const sat = buildPassport({ address: A, chainId: 8453, registry: [rec], readings: [], now: Date.parse('2026-12-12T15:00:00Z') })
  check('a listed passport on a Saturday: market closed, frozen since Friday\'s close', sat.market && sat.market.session === 'closed' && sat.market.reference_frozen_since === '2026-12-11T21:00:00.000Z' && Object.keys(sat.market).sort().join() === KEYS.join(), JSON.stringify(sat.market))
  check('...and market_now is still there, as before', sat.market_now && sat.market_now.session === 'closed' && sat.market_now.reason === 'weekend')
  const tue = buildPassport({ address: A, chainId: 8453, registry: [rec], readings: [], now: Date.parse('2026-12-08T15:00:00Z') })
  check('in the regular session: market regular, no line', tue.market.session === 'regular' && tue.market.note === null)
  const stranger = buildPassport({ address: '0x' + 'ee'.repeat(20), chainId: 8453, registry: [rec], readings: [], now: Date.parse('2026-12-12T15:00:00Z') })
  check('a passport of an address off the list carries it too', stranger.market && stranger.market.session === 'closed')
  // Alertable (Spec C addendum): the latest gap says whether it may be an alarm now, and why not.
  const reading = (iso, refAt) => ({ token_address: A, observed_at: iso, multiplier: 1, multiplier_pending: null, paused: [], reference: { kind: 'nav_total_return', price_usd: 180, updated_at: refAt, age_s: Math.round((Date.parse(iso) - Date.parse(refAt)) / 1000), halted: null }, pools: { seen: 3, eligible: 2, capped: false, top: [] }, dex_price_usd: 181, dex_pool: '0xpool', premium: 0.0055, premium_refused: null })
  const satR = buildPassport({ address: A, chainId: 8453, registry: [rec], readings: [reading('2026-12-12T14:55:00Z', '2026-12-11T21:05:00Z')], now: Date.parse('2026-12-12T15:00:00Z') })
  check('a listed passport on a Saturday: latest is not alertable (after_hours, reference_frozen)', satR.latest && satR.latest.alertable === false && satR.latest.not_alertable_reasons.join() === 'after_hours,reference_frozen' && satR.latest.premium === 0.0055, JSON.stringify(satR.latest && [satR.latest.alertable, satR.latest.not_alertable_reasons]))
  const tueRec = { ...rec, reference: { ...rec.reference, updated_at: '2026-12-08T14:59:00Z' } }
  const tueR = buildPassport({ address: A, chainId: 8453, registry: [tueRec], readings: [reading('2026-12-08T14:58:00Z', '2026-12-08T14:57:00Z')], now: Date.parse('2026-12-08T15:00:00Z') })
  check('in the regular session with a fresh reading: latest is alertable, no reasons', tueR.latest && tueR.latest.alertable === true && tueR.latest.not_alertable_reasons.length === 0, JSON.stringify(tueR.latest && tueR.latest.not_alertable_reasons))
  const oldR = buildPassport({ address: A, chainId: 8453, registry: [tueRec], readings: [reading('2026-12-08T14:00:00Z', '2026-12-08T13:59:00Z')], now: Date.parse('2026-12-08T15:00:00Z') })
  check('in the regular session with a stale reading: not alertable (stale_reading)', oldR.latest && oldR.notes.includes('reading_stale') ? oldR.latest.alertable === false && oldR.latest.not_alertable_reasons.join() === 'stale_reading' : !oldR.latest, JSON.stringify(oldR.latest && oldR.latest.not_alertable_reasons))
}

console.log('alertable: whether a gap may be an alarm, and why not')
{
  const sat = at('2026-12-12T15:00:00Z')
  const a = alertabilityOf({ market: sat })
  check('alertable: outside the regular session is not alertable (after_hours), against a frozen reference (reference_frozen)', a.alertable === false && a.not_alertable_reasons.join() === 'after_hours,reference_frozen', JSON.stringify(a))
  check('alertable: the regular session is alertable, with no reasons', JSON.stringify(alertabilityOf({ market: at('2026-12-08T15:00:00Z') })) === '{"alertable":true,"not_alertable_reasons":[]}')
  check('alertable: a session the calendar does not know excuses nothing', alertabilityOf({ market: at('2031-07-01T15:00:00Z') }).alertable === true && alertabilityOf({ session: 'unknown' }).alertable === true && alertabilityOf({ session: { session: 'unknown' } }).alertable === true)
  check('alertable: a stale reading is not alertable (stale_reading)', JSON.stringify(alertabilityOf({ session: 'regular', stale: true })) === '{"alertable":false,"not_alertable_reasons":["stale_reading"]}')
  check('alertable: a session given as a string or as usEquitySession\'s answer reads the same', alertabilityOf({ session: 'post' }).not_alertable_reasons.join() === 'after_hours' && alertabilityOf({ session: { session: 'pre' } }).not_alertable_reasons.join() === 'after_hours')
  check('frozen is per token: no reference time of its own, nothing frozen, the line names the session only', marketBlock(Date.parse('2026-12-12T15:00:00Z')).reference_frozen_since === null && marketBlock(Date.parse('2026-12-12T15:00:00Z')).note.startsWith('US market closed: a stock token') && marketBlock(Date.parse('2026-12-12T15:00:00Z'), { referenceUpdatedAt: 'not a time' }).reference_frozen_since === null)
  check('sessionOnly keeps the session, drops the token\'s freeze', JSON.stringify(sessionOnly(sat)) === JSON.stringify(marketBlock(Date.parse('2026-12-12T15:00:00Z'))) && sessionOnly(null) === null && sessionOnly(at('2026-12-08T15:00:00Z')).note === null)
  const liveBlock = at('2026-12-12T01:00:00Z', { referenceUpdatedAt: '2026-12-12T00:59:00Z' })
  check('liveOf: a reference the issuer still quotes is live and excuses no gap', liveOf(liveBlock, 60) && !liveOf(marketBlock(Date.parse('2026-12-12T15:00:00Z')), null) && !liveOf(liveBlock, 7200) && !liveOf(sat, 60) && !liveOf(at('2026-12-08T15:00:00Z'), 60) && alertabilityOf({ market: liveBlock, live: liveOf(liveBlock, 60) }).alertable === true)
  check('alertable: nothing known is alertable (no excuse on a guess)', alertabilityOf().alertable === true && alertabilityOf({ stale: 'yes' }).alertable === true)
  check('alertable: every reason is in the fixed list', NOT_ALERTABLE_REASONS.join() === 'after_hours,reference_frozen,stale_reading' && Object.isFrozen(NOT_ALERTABLE_REASONS))
  check('alertable: the line says why in words, and nothing when alertable', notAlertableLine(a) === "Not alertable (after_hours, reference_frozen): outside the regular US session; the issuer's price is frozen since the close." && notAlertableLine({ alertable: true, not_alertable_reasons: [] }) === '' && notAlertableLine(null) === '', notAlertableLine(a))
}

console.log('the board: each row its own block')
{
  const now = Date.parse('2026-12-12T01:00:00Z') // Friday 20:00 New York: after-hours
  const row = (address, refAt) => [address, { latest: { observed_at: '2026-12-12T00:55:00Z', premium: 0.02, premium_refused: null, dex_price_usd: 102, reference: { price_usd: 100, updated_at: refAt, age_s: 60, halted: null }, pools: { top: [{ liquidity_usd: 1e6 }] } } }]
  const A = '0x' + 'a1'.repeat(20), B = '0x' + 'b2'.repeat(20)
  const board = overview({ robinhood: { records: [{ address: A, symbol: 'AAPL', isin: 'X1' }, { address: B, symbol: 'MSFT', isin: 'X2' }], window: { byToken: new Map([row(A, '2026-12-12T00:59:00Z'), row(B, '2026-12-11T21:00:00Z')]) } } }, { now })
  const rows = board.robinhood.rows, still = rows.find((r) => r.address === A), stopped = rows.find((r) => r.address === B)
  check('the board: a row the issuer still quotes is not frozen, a row stopped at the close is: one block per row, never per clock', rows.length === 2 && still?.market?.reference_frozen_since === null && String(still?.market?.note).includes('still quoting') && stopped?.market?.reference_frozen_since === '2026-12-11T21:00:00.000Z', JSON.stringify(rows.map((r) => r.market ?? null)))
}

console.log('the receipt keeps it inside its hash')
{
  const proof = { issuer: 'coinbase', addresses: 3, addresses_sha256: 'ab'.repeat(32), addresses_url: 'https://proofofstock.com/api/list/' + 'cd'.repeat(32) + '/addresses', read_at: '2026-12-12T14:59:00Z', stale: false }
  const body = { chain: 'base', address: '0x' + 'aa'.repeat(20), listed: true, symbol: 'NVDAc' }
  const m = at('2026-12-12T15:00:00Z')
  const with_ = makeReceipt({ body: { ...body, market: m }, proof, appVersion: '0.11.0', at: Date.parse('2026-12-12T15:00:00Z') })
  const without = makeReceipt({ body, proof, appVersion: '0.11.0', at: Date.parse('2026-12-12T15:00:00Z') })
  check('a receipt of an answer with market carries it, and its hash covers it', JSON.stringify(with_.market) === JSON.stringify(m) && receiptHash(with_) === with_.sha256 && receiptHash({ ...with_, market: { ...m, session: 'regular' } }) !== with_.sha256)
  check('a receipt of an answer without market has no field: old receipts hash as they did', !('market' in without) && receiptHash(without) === without.sha256)
}

console.log('premium signals are flagged after_hours')
{
  const A = '0x' + '01'.repeat(20)
  const t0 = Date.parse('2026-12-12T15:00:00Z')
  // The issuer's reference stands at Friday's close (21:00Z) at every reading: frozen.
  const ageAt = (t) => Math.round((t - Date.parse('2026-12-11T21:00:00Z')) / 1000)
  const pts = [[t0, 0.001, false, ageAt(t0)], [t0 + 900e3, 0.04, false, ageAt(t0 + 900e3)], [t0 + 1800e3, 0.045, false, ageAt(t0 + 1800e3)]]
  const runOf = (points, session) => premiumSignals({ chain: 'base', byToken: new Map([[A, { points }]]), records: [{ address: A, symbol: 'OKc' }], from: 0, origin: 'https://x', session })
  const run = (session) => runOf(pts, session)
  const closed = run(() => ({ session: 'closed' }))
  check('a crossing outside the regular session: data.after_hours true and said in the summary', closed.length === 1 && closed[0].data.after_hours === true && closed[0].summary.includes('(after_hours)') && closed[0].summary.includes('not a depeg'), JSON.stringify(closed[0] && closed[0].data))
  const open = run(() => ({ session: 'regular' }))
  check('the same crossing in the regular session: after_hours false, no such words', open[0].data.after_hours === false && !open[0].summary.includes('after_hours'))
  const unk = run(() => ({ session: 'unknown' }))
  check('a session the calendar does not know is not after hours', unk[0].data.after_hours === false)
  const none = run(null)
  check('no session handed in: not after hours', none[0].data.after_hours === false && none[0].data.market === null)
  check('a crossing outside the regular session: alertable false with after_hours', closed[0].data.alertable === false && closed[0].data.not_alertable_reasons.join() === 'after_hours,reference_frozen', JSON.stringify(closed[0].data))
  check('a crossing outside the regular session: the summary says why it is not alertable', closed[0].summary.includes("Not alertable (after_hours, reference_frozen): outside the regular US session; the issuer's price is frozen since the close."), closed[0].summary)
  check('the same crossing in the regular session: alertable, no reasons, no such words', open[0].data.alertable === true && open[0].data.not_alertable_reasons.length === 0 && !open[0].summary.includes('Not alertable'))
  check('a session the calendar does not know: alertable', unk[0].data.alertable === true)
  // The issuer still quoting after the close (a reference a minute old at each reading): live, normal rules (#489 audit).
  const live = runOf(pts.map(([t, p, s]) => [t, p, s, 60]), () => ({ session: 'closed' }))
  check('a crossing against a reference the issuer still quotes after the close: alertable, said live, not called no depeg', live[0].data.after_hours === true && live[0].data.alertable === true && live[0].data.not_alertable_reasons.length === 0 && live[0].summary.includes('still quoting') && !live[0].summary.includes('not a depeg'), JSON.stringify([live[0].data, live[0].summary]))
  check('a daily reference in the regular session is no stale_reading: the reading is fresh, the alarm stands', open[0].data.alertable === true && open[0].data.reference_age_s > 3600)
  check('pre, post and closed are after hours; regular and unknown are not', ['pre', 'post', 'closed'].every((s) => isAfterHours({ session: s })) && !isAfterHours({ session: 'regular' }) && !isAfterHours({ session: 'unknown' }) && !isAfterHours(null))
  check('a gap trips everywhere but pre, post and closed: an unknown session or none is normal rules', gapMayTrip({ session: 'regular' }) && gapMayTrip({ session: 'unknown' }) && gapMayTrip(null) && !['pre', 'post', 'closed'].some((s) => gapMayTrip({ session: s })))
  check('gapMayTrip, isAfterHours and alertable agree on every session', gapMayTrip === gapMayTripOfBlock && ['regular', 'pre', 'post', 'closed', 'unknown', null].every((s) => gapMayTrip(s && { session: s }) === !isAfterHours(s && { session: s }) && gapMayTrip(s && { session: s }) === !alertabilityOf({ session: s }).not_alertable_reasons.includes('after_hours')))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
