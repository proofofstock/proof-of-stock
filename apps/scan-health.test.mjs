// @ts-check
// apps/scan-health.test.mjs: an original holding's price and health on /scan (apps/scan-health.mjs). Checked here:
//   - the value is the amount times the issuer's price per token, with that price's source and time;
//   - the premium is the passport's latest reading, with its pool and time, above or below;
//   - a value not given is null with a reason from the closed list, never 0: no passport, unknown decimals, no issuer
//     price, an issuer price held while the market is open, a stale or refused pool reading;
//   - the reserve date says it is not published when it is not;
//   - pause, halt and a pending multiplier come from the passport, and "not reported" is never "not paused";
//   - nothing in the answer names a wallet; the module passes tsc --strict.
//
// Run: node apps/scan-health.test.mjs
import { PEG_REFUSALS } from '../evm/core/stocks/peg.mjs'
import { PREMIUM_SIGNAL_AT } from '../evm/core/stocks/signals.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { holdingHealth, tokensOf, HEALTH_WHY, REFUSAL_WHY, LAST_MAX_AGE_S } from './scan-health.mjs'
import { FUTURE_SKEW_S } from '../evm/core/stocks/chainlink.mjs'
import { buildPassport, NOTE_CODES, RECORDER_CADENCE_S } from '../evm/core/stocks/passport.mjs'

let passed = 0, failed = 0
const failures = /** @type {string[]} */ ([])
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const NOW = Date.parse('2026-12-18T15:00:00Z')
/** @param {Record<string, any>} [o] */
const passport = (o = {}) => ({
  in_registry: true,
  generated_at: new Date(NOW).toISOString(),
  registry_age_s: 120,
  market_now: { session: 'regular' },
  issuer: { name: 'coinbase', symbol: 'NVDAc', multiplier: 1, multiplier_pending: null, multiplier_pending_at: null, paused: [] },
  reference: { kind: 'nav_total_return', price_usd: 180, updated_at: '2026-12-18T14:50:00Z', age_s: 600, halted: null },
  latest: { observed_at: '2026-12-18T14:45:00Z', dex_price_usd: 180.9, dex_pool: '0x' + 'ab'.repeat(20), premium: 0.005, premium_refused: null },
  notes: [],
  ...o,
})
const TWO = 2n * 10n ** 18n // two tokens at 18 decimals

console.log('value')
{
  const h = holdingHealth(passport(), { raw: TWO, decimals: 18, now: NOW })
  check('two tokens at $180 the token are worth $360', h.value.usd === 360, String(h.value.usd))
  check('the value names the issuer\'s price it rests on and its kind', h.value.price_usd === 180 && /Coinbase/.test(String(h.value.source)) && /net asset value/.test(String(h.value.source)))
  check('the value carries the time the issuer set that price and its age', h.value.at === '2026-12-18T14:50:00.000Z' && h.value.age_s === 600)
  check('the market session is said', h.value.market_open === true)
  check('nothing withheld: no reason', h.value.why === null)
  check('a fraction keeps its cents', tokensOf(1_500_000n, 6) === 1.5)
  check('a large balance stays a number of whole tokens', tokensOf(123_456_789_012n * 10n ** 18n + 5n * 10n ** 17n, 18) === 123_456_789_012.5)
  check('unknown decimals: no amount', tokensOf(5n, null) === null)
  const u = holdingHealth(passport(), { raw: TWO, decimals: null, now: NOW })
  check('unknown decimals: no value, the reason said, never 0', u.value.usd === null && u.value.why === 'amount_unknown' && u.value.price_usd === 180)
  const rh = holdingHealth(passport({ issuer: { name: 'robinhood', multiplier: 1, paused: [] }, reference: { kind: 'token_bid_ask_mid', price_usd: 50, updated_at: '2026-12-18T14:58:00Z', age_s: 120 } }), { raw: TWO, decimals: 18, now: NOW })
  check('Robinhood: the quote\'s middle per token, named so', rh.value.usd === 100 && /Robinhood/.test(String(rh.value.source)) && /bid and ask/.test(String(rh.value.source)))
  // Round 11 (outside review 22.12): a Robinhood mid with no reading in the window has age_s null (currentReference);
  // its updated_at is only when the server answered. check_before_buy calls it reference_age_unknown, and so does this.
  const undated = holdingHealth(passport({ issuer: { name: 'robinhood', multiplier: 1, paused: [] }, reference: { kind: 'token_bid_ask_mid', price_usd: 50, updated_at: '2026-12-18T14:59:58Z', age_s: null, halted: false } }), { raw: TWO, decimals: 18, now: NOW })
  check('a price with no age of its own: no value, no price, no age, no pool figure, reference_age_unknown', undated.value.usd === null && undated.value.price_usd === null && undated.value.age_s === null && undated.value.why === 'reference_age_unknown' && undated.pool_vs_issuer.why === 'reference_age_unknown', JSON.stringify(undated.value))
  check('...and never "not halted" from it', undated.status.halted === null && undated.status.halted_why === 'halt_not_current', JSON.stringify(undated.status))
  const undatedHalt = holdingHealth(passport({ reference: { ...passport().reference, age_s: null, halted: true }, notes: ['trading_halted'] }), { raw: TWO, decimals: 18, now: NOW })
  check('...but a halt it reports is still said, with no time', undatedHalt.status.halted === true && undatedHalt.status.halted_at === null, JSON.stringify(undatedHalt.status))
  check('...and the undated price carries no time or source: its updated_at is only when the server answered', undated.value.at === null && undated.value.source === null, JSON.stringify(undated.value))
  // ...and an unpriced reference never says "not halted" beside "the issuer gives no price" (round 11).
  for (const [label, o] of /** @type {[string, Record<string, any>][]} */ ([['no price', { reference: { ...passport().reference, price_usd: null, halted: false } }], ['not minted', { notes: ['not_minted'], reference: { ...passport().reference, halted: false } }]])) {
    const r = holdingHealth(passport(o), { raw: TWO, decimals: 18, now: NOW })
    check(`a reference with ${label} that says not halted: the halt null, never false`, r.status.halted === null && r.status.halted_why !== null, JSON.stringify(r.status))
  }
  // ...the session by name; a co-issuer's token with no contract read is chain_not_supported, never "just now".
  check('the session is named: pre, post, closed, unknown or regular', holdingHealth(passport({ market_now: { session: 'post' } }), { raw: TWO, decimals: 18, now: NOW }).value.market_session === 'post' && holdingHealth(passport({ market_now: { session: 'bogus' } }), { raw: TWO, decimals: 18, now: NOW }).value.market_session === null)
  const dinari = holdingHealth(passport({ chain_id: 8453, issuer: { name: 'dinari', multiplier: 1, paused: null }, transfers: null }), { raw: TWO, decimals: 18, now: NOW })
  const cbNone = holdingHealth(passport({ chain_id: 8453, transfers: null }), { raw: TWO, decimals: 18, now: NOW })
  check('a co-issuer\'s token on Base with no contract read: chain_not_supported, null, never clear', dinari.status.chain_why === 'chain_not_supported' && dinari.status.transfers_paused === null && dinari.status.paused_on_chain === null && dinari.status.restricted_why === 'chain_not_supported', JSON.stringify(dinari.status))
  check('...a Coinbase token with no read: chain_not_read, a gap now', cbNone.status.chain_why === 'chain_not_read', JSON.stringify(cbNone.status.chain_why))
}

console.log('the passport\'s freshness rule')
{
  const held = holdingHealth(passport({ notes: ['reference_held_market_open'] }), { raw: TWO, decimals: 18, now: NOW })
  check('an issuer price held while the market is open: no value, no premium, said why', held.value.usd === null && held.value.why === 'reference_stale' && held.pool_vs_issuer.ratio === null && held.pool_vs_issuer.why === 'reference_stale')
  check('...and its stale price is not offered as a price', held.value.price_usd === null)
  const closed = holdingHealth(passport({ notes: ['reference_held_market_closed'], market_now: { session: 'closed' } }), { raw: TWO, decimals: 18, now: NOW })
  // Round 9 (outside review 22.12): a price held while the market is closed cannot give the halt, so it gives no value
  // either: never a dollar figure beside "halt not checked". Its time is kept, to say how old it is.
  check('market closed, the issuer price held: no value, no price, no pool figure, reference_closed, its time kept', closed.value.usd === null && closed.value.price_usd === null && closed.value.why === 'reference_closed' && closed.pool_vs_issuer.why === 'reference_closed' && closed.value.market_open === false && closed.value.at != null && closed.value.age_s === null, JSON.stringify(closed.value))
  // The last price, apart and named (owner, 22.12): a person sees a dollar figure while the market is closed.
  check('...the issuer\'s last price given apart: issuer_last, its value, its price, its own time', closed.value.last != null && closed.value.last.price_source === 'issuer_last' && closed.value.last.price_usd === passport().reference.price_usd && closed.value.last.value_usd === Math.round(2 * passport().reference.price_usd * 100) / 100 && closed.value.last.as_of === closed.value.at, JSON.stringify(closed.value.last))
  check('...never for a price held while the market is open', held.value.last === null, JSON.stringify(held.value.last))
  const closedUndated = holdingHealth(passport({ notes: ['reference_held_market_closed'], reference: { ...passport().reference, updated_at: null }, market_now: { session: 'closed' } }), { raw: TWO, decimals: 18, now: NOW })
  check('...nor for a last price with no time', closedUndated.value.last === null, JSON.stringify(closedUndated.value))
  const closedAhead = holdingHealth(passport({ notes: ['reference_held_market_closed'], reference: { ...passport().reference, updated_at: new Date(NOW + 3600e3).toISOString() }, market_now: { session: 'closed' } }), { raw: TWO, decimals: 18, now: NOW })
  check('...nor for one dated ahead of our clock', closedAhead.value.last === null, JSON.stringify(closedAhead.value))
  const closedNoAmount = holdingHealth(passport({ notes: ['reference_held_market_closed'], market_now: { session: 'closed' } }), { raw: /** @type {bigint} */ (/** @type {unknown} */ (undefined)), decimals: 18, now: NOW })
  check('...nor with no amount to value', closedNoAmount.value.last === null, JSON.stringify(closedNoAmount.value))
  const at = (/** @type {number} */ ms) => holdingHealth(passport({ notes: ['reference_held_market_closed'], reference: { ...passport().reference, updated_at: new Date(ms).toISOString() }, market_now: { session: 'closed' } }), { raw: TWO, decimals: 18, now: NOW })
  check(`...a last price up to ${LAST_MAX_AGE_S / 86400} days old is given; an older one is a feed that stopped, never given`, at(NOW - LAST_MAX_AGE_S * 1000).value.last != null && at(NOW - LAST_MAX_AGE_S * 1000 - 1000).value.last === null, JSON.stringify(at(NOW - LAST_MAX_AGE_S * 1000 - 1000).value))
  check('...and an open market gives no last price beside its current one', holdingHealth(passport(), { raw: TWO, decimals: 18, now: NOW }).value.last === null)
  const closedHalt = holdingHealth(passport({ notes: ['reference_held_market_closed', 'trading_halted'], market_now: { session: 'closed' } }), { raw: TWO, decimals: 18, now: NOW })
  check('...a halt that held feed reports is still said, with that feed\'s time', closedHalt.status.halted === true && closedHalt.status.halted_at === closedHalt.value.at && /price feed/.test(String(closedHalt.status.halted_source)), JSON.stringify(closedHalt.status))
  const closedNot = holdingHealth(passport({ notes: ['reference_held_market_closed'], reference: { ...passport().reference, halted: false }, market_now: { session: 'closed' } }), { raw: TWO, decimals: 18, now: NOW })
  check('...but never "not halted" from it: null, halt_not_current', closedNot.status.halted === null && closedNot.status.halted_why === 'halt_not_current', JSON.stringify(closedNot.status))
  // A pool note beats a number beside it; a restricted contract is a finding (round 9).
  const frozenClosed = holdingHealth(passport({ notes: ['reference_held_market_closed', 'pool_frozen'], market_now: { session: 'closed' } }), { raw: TWO, decimals: 18, now: NOW })
  check('a frozen pool is said as frozen even when a closed market gives no ratio; a pool not frozen is false', frozenClosed.pool_vs_issuer.frozen === true && frozenClosed.pool_vs_issuer.why === 'reference_closed' && holdingHealth(passport(), { raw: TWO, decimals: 18, now: NOW }).pool_vs_issuer.frozen === false, JSON.stringify(frozenClosed.pool_vs_issuer))
  check('...and no passport read: frozen not known, null', holdingHealth(null, { raw: TWO, decimals: 18, now: NOW }).pool_vs_issuer.frozen === null)
  for (const note of ['pool_frozen', 'pool_inactive']) {
    const r = holdingHealth(passport({ notes: [note] }), { raw: TWO, decimals: 18, now: NOW })
    check(`a finite premium beside the note ${note}: no ratio, the note as the reason`, r.pool_vs_issuer.ratio === null && r.pool_vs_issuer.why === note, JSON.stringify(r.pool_vs_issuer))
  }
  const none = holdingHealth(passport({ reference: null, notes: ['no_reference'] }), { raw: TWO, decimals: 18, now: NOW })
  check('no issuer price: no value, no premium, never 0', none.value.usd === null && none.value.why === 'no_reference' && none.pool_vs_issuer.ratio === null && none.pool_vs_issuer.why === 'no_reference')
  const zero = holdingHealth(passport({ reference: { kind: 'nav_total_return', price_usd: 0, updated_at: '2026-12-18T14:50:00Z' } }), { raw: TWO, decimals: 18, now: NOW })
  check('an issuer price of 0 is no price', zero.value.usd === null && zero.value.why === 'no_reference')
  const nm = holdingHealth(passport({ notes: ['not_minted'] }), { raw: TWO, decimals: 18, now: NOW })
  check('not minted: said so', nm.value.why === 'not_minted')
}

console.log('premium')
{
  const h = holdingHealth(passport(), { raw: TWO, decimals: 18, now: NOW })
  check('the premium is the passport\'s latest, with its pool and time', h.pool_vs_issuer.ratio === 0.005 && h.pool_vs_issuer.pool === '0x' + 'ab'.repeat(20) && h.pool_vs_issuer.at === '2026-12-18T14:45:00.000Z' && /deepest pool/.test(String(h.pool_vs_issuer.source)))
  const d = holdingHealth(passport({ latest: { ...passport().latest, premium: -0.012 } }), { raw: TWO, decimals: 18, now: NOW })
  check('a discount is negative, not hidden', d.pool_vs_issuer.ratio === -0.012 && d.pool_vs_issuer.why === null)
  const stale = holdingHealth(passport({ notes: ['reading_stale'] }), { raw: TWO, decimals: 18, now: NOW })
  check('a stale reading: no premium, said why; the value still stands', stale.pool_vs_issuer.ratio === null && stale.pool_vs_issuer.why === 'reading_stale' && stale.value.usd === 360)
  const noRead = holdingHealth(passport({ latest: null }), { raw: TWO, decimals: 18, now: NOW })
  check('no reading: no premium, said why', noRead.pool_vs_issuer.ratio === null && noRead.pool_vs_issuer.why === 'no_reading')
  for (const [refused, why] of /** @type {const} */ ([['pools_disagree', 'pools_disagree'], ['sources_disagree', 'sources_disagree'], ['implausible_vs_reference', 'pool_price_implausible'], ['pool_frozen', 'pool_frozen'], ['no_eligible_pool', 'no_dex_price'], [null, 'no_premium']])) {
    const r = holdingHealth(passport({ latest: { ...passport().latest, premium: null, premium_refused: refused } }), { raw: TWO, decimals: 18, now: NOW })
    check(`a pool refusal ${refused}: no premium, reason ${why}`, r.pool_vs_issuer.ratio === null && r.pool_vs_issuer.why === why)
  }
}

console.log('times, cents, unknown words')
{
  const noTime = holdingHealth(passport({ reference: { kind: 'nav_total_return', price_usd: 180 } }), { raw: TWO, decimals: 18, now: NOW })
  check('an issuer price with no time: no value, no premium, said why', noTime.value.usd === null && noTime.value.why === 'time_unknown' && noTime.pool_vs_issuer.why === 'time_unknown')
  const badTime = holdingHealth(passport({ latest: { ...passport().latest, observed_at: 'nope' } }), { raw: TWO, decimals: 18, now: NOW })
  check('a pool reading with no time: no premium, said why', badTime.pool_vs_issuer.ratio === null && badTime.pool_vs_issuer.why === 'time_unknown' && badTime.value.usd === 360)
  const cents = holdingHealth(passport({ reference: { ...passport().reference, price_usd: 3 } }), { raw: 100_000n, decimals: 6, now: NOW })
  check('a value is in cents, no float dust', cents.value.usd === 0.3, String(cents.value.usd))
  const t = (/** @type {Record<string, any>} */ over) => holdingHealth(passport(over), { raw: TWO, decimals: 18, now: NOW })
  const n1 = t({ reference: { ...passport().reference, updated_at: null } })
  check('an issuer price whose time is null: no value, no premium', n1.value.usd === null && n1.value.why === 'time_unknown' && n1.pool_vs_issuer.why === 'time_unknown')
  const n2 = t({ latest: { ...passport().latest, observed_at: null } })
  check('a pool reading whose time is null: no premium', n2.pool_vs_issuer.ratio === null && n2.pool_vs_issuer.why === 'time_unknown')
  check('a passport whose own time is null: the list is not dated', t({ generated_at: null }).status.at === null)
  const n4 = t({ issuer: { ...passport().issuer, multiplier_pending: 8, multiplier_pending_at: null }, notes: ['multiplier_change_pending'] })
  check('a pending split with no date carries no date, never 1970', n4.status.multiplier_pending === 8 && n4.status.multiplier_pending_at === null)
  const dust = holdingHealth(passport({ reference: { ...passport().reference, price_usd: 3 } }), { raw: 5n, decimals: 6, now: NOW })
  check('a dust holding under a cent keeps its value, never 0', dust.value.usd != null && dust.value.usd > 0 && dust.value.usd < 0.01, String(dust.value.usd))
  const named = t({ issuer: { ...passport().issuer, name: 'backed' } })
  check('an issuer outside our table is named by its own word', /^backed: /.test(String(named.value.source)) && named.status.source === "backed's own list", String(named.value.source))
  const onChain = t({ notes: ['issuer_paused', 'transfers_paused'] })
  // A note with no current read is an older observation (outside review, 21.12, round 3): a warning carried apart, the
  // fields themselves null, never a current true.
  check('a pause note with no current read: kept as an earlier sighting, never a current pause', onChain.status.paused_on_chain === null && onChain.status.transfers_paused === null && onChain.status.chain_earlier?.paused_on_chain === true && onChain.status.chain_earlier.transfers_paused === true, JSON.stringify(onChain.status))
  // Fail closed (outside review, 21.12): an on-chain pause is false only from a current contract read that says so.
  check('no contract read on Base: not checked, null with its reason, never false', t({ chain_id: 8453 }).status.paused_on_chain === null && t({ chain_id: 8453 }).status.transfers_paused === null && t({ chain_id: 8453 }).status.chain_why === 'chain_not_read', JSON.stringify(t({ chain_id: 8453 }).status))
  const readOf = (/** @type {any} */ o) => ({ state: 'open', current: true, checked_at: '2026-12-18T14:59:30Z', block: 4242, pause: { chain: false, issuer_paused: false }, ...o })
  const failed = t({ chain_id: 8453, transfers: readOf({ state: 'unknown', reason: 'read_failed', current: false, pause: { chain: null, issuer_paused: null } }) })
  check('the contract read failed: null and chain_not_read, never "not paused"', failed.status.paused_on_chain === null && failed.status.transfers_paused === null && failed.status.chain_why === 'chain_not_read', JSON.stringify(failed.status))
  const staleRead = t({ chain_id: 8453, transfers: readOf({ current: false }) })
  check('a stale read that once said false: still null, not false', staleRead.status.paused_on_chain === null && staleRead.status.transfers_paused === null && staleRead.status.chain_why === 'chain_not_read', JSON.stringify(staleRead.status))
  const halfRead = t({ chain_id: 8453, transfers: readOf({ pause: { chain: false, issuer_paused: null } }) })
  check('one feature unread: that one null, the reason said', halfRead.status.transfers_paused === false && halfRead.status.paused_on_chain === null && halfRead.status.chain_why === 'chain_not_read', JSON.stringify(halfRead.status))
  const clear = t({ chain_id: 8453, transfers: readOf({}) })
  check('a current read that says not paused: false, no reason', clear.status.paused_on_chain === false && clear.status.transfers_paused === false && clear.status.chain_why === null, JSON.stringify(clear.status))
  check('a chain we read no pause on: null, said as not read here', t({ chain_id: 46630 }).status.transfers_paused === null && t({ chain_id: 46630 }).status.chain_why === 'chain_not_read_here')
  check('a passport not read: the on-chain pause null, passport_unavailable', holdingHealth(null, { raw: TWO, decimals: 18, now: NOW }).status.chain_why === 'passport_unavailable')
  check('the premium names the recorder\'s own cadence', String(t({}).pool_vs_issuer.source).includes(`read every ${RECORDER_CADENCE_S / 60} minutes`))
  const odd = holdingHealth(passport({ latest: { ...passport().latest, premium: null, premium_refused: 'never_seen_before' } }), { raw: TWO, decimals: 18, now: NOW })
  check('a refusal we do not know is "no premium", not a cause it may not be', odd.pool_vs_issuer.why === 'no_premium')
  const proto = holdingHealth(passport({ issuer: { ...passport().issuer, name: 'constructor' }, reference: { ...passport().reference, kind: 'toString' }, latest: { ...passport().latest, premium: null, premium_refused: '__proto__' } }), { raw: TWO, decimals: 18, now: NOW })
  check('a key like constructor is no issuer, kind or refusal', /^the issuer: price per token/.test(String(proto.value.source)) && proto.pool_vs_issuer.why === 'no_premium', String(proto.value.source))
}

console.log('reserve and status')
{
  const h = holdingHealth(passport(), { raw: TWO, decimals: 18, now: NOW })
  check('no reserve report read: said so, no date', h.reserve.attested_at === null && h.reserve.why === 'not_published')
  check('...and whose report it would be, by name', h.reserve.issuer === 'Coinbase', String(h.reserve.issuer))
  check('the pool figure is named for what it is, never "premium"', 'pool_vs_issuer' in h && !('premium' in h) && /issuer's price per token/.test(String(h.pool_vs_issuer.source)))
  check('the price per token the value rests on is given', h.value.price_usd === 180 && h.value.usd === 360)
  // An on-chain pause: the contract's own read, at its block and time, never the list's (outside review, 21.12).
  const ocTr = { state: 'paused', current: true, pause: { chain: true, issuer_paused: true }, checked_at: '2026-12-18T14:59:30Z', block: 4242, source: 'b20' }
  const oc = holdingHealth(passport({ notes: ['transfers_paused', 'issuer_paused'], transfers: ocTr }), { raw: TWO, decimals: 18, now: NOW })
  check('a current read confirms the pause: true, nothing carried as earlier', oc.status.transfers_paused === true && oc.status.paused_on_chain === true && oc.status.chain_earlier === null, JSON.stringify(oc.status))
  const oldTr = { ...ocTr, current: false, checked_at: '2026-12-18T09:00:00Z', pause: { chain: null, issuer_paused: null } }
  const old = holdingHealth(passport({ notes: ['transfers_paused', 'issuer_paused'], transfers: oldTr }), { raw: TWO, decimals: 18, now: NOW })
  check('a pause note from a stale read: null now, the sighting kept with that read\'s own time', old.status.transfers_paused === null && old.status.paused_on_chain === null && old.status.chain_why === 'chain_not_read' && old.status.chain_earlier?.at === '2026-12-18T09:00:00.000Z' && old.status.chain_earlier.transfers_paused === true, JSON.stringify(old.status))
  // Round 8: a note beside a current read that answers is that same read, never an earlier sighting.
  const clearTr = { ...ocTr, state: 'open', pause: { chain: false, issuer_paused: false } }
  const clearNow = holdingHealth(passport({ notes: ['transfers_paused', 'issuer_paused'], transfers: clearTr }), { raw: TWO, decimals: 18, now: NOW })
  check('a note beside a current read that says not paused: the read stands, nothing carried as earlier', clearNow.status.transfers_paused === false && clearNow.status.paused_on_chain === false && clearNow.status.chain_earlier === null, JSON.stringify(clearNow.status))
  // Round 10 (outside review 22.12): a CURRENT read whose state came out unknown carries false pause bits that prove
  // nothing (check_before_buy treats it as unread). Never "no pause": null, with the reason, the rules too.
  for (const reason of ['undecodable', 'policy_missing', 'read_failed']) {
    const u = holdingHealth(passport({ transfers: { ...ocTr, state: 'unknown', reason, pause: { chain: false, issuer_paused: false } } }), { raw: TWO, decimals: 18, now: NOW })
    check(`a current read with state unknown (${reason}): both pauses null with chain_not_read, never false`, u.status.transfers_paused === null && u.status.paused_on_chain === null && u.status.chain_why === 'chain_not_read' && u.status.transfers_restricted === null && u.status.restricted_why === 'chain_not_read', JSON.stringify(u.status))
  }
  const uTrue = holdingHealth(passport({ transfers: { ...ocTr, state: 'unknown', reason: 'undecodable', pause: { chain: true, issuer_paused: false } } }), { raw: TWO, decimals: 18, now: NOW })
  check('...a pause such a read says true is still said (the warning direction)', uTrue.status.transfers_paused === true && uTrue.status.paused_on_chain === null, JSON.stringify(uTrue.status))
  const stopped = holdingHealth(passport({ notes: ['transfers_paused'], transfers: { ...ocTr, state: 'paused', pause: { chain: true, issuer_paused: false } } }), { raw: TWO, decimals: 18, now: NOW })
  check('a read that stopped at a transfer pause: the rules null, restricted_not_read', stopped.status.transfers_restricted === null && stopped.status.restricted_why === 'restricted_not_read' && stopped.status.chain_why === null, JSON.stringify(stopped.status))
  // Follow-up of #683: restricted comes from the current read's own state; a note with no current read is an earlier sighting.
  const restrNoNote = holdingHealth(passport({ transfers: { ...ocTr, state: 'restricted', pause: { chain: false, issuer_paused: false } } }), { raw: TWO, decimals: 18, now: NOW })
  check('a current read with state restricted and no note: restricted, true', restrNoNote.status.transfers_restricted === true, JSON.stringify(restrNoNote.status))
  const restrOld = holdingHealth(passport({ notes: ['transfers_restricted'], transfers: { ...ocTr, current: false, checked_at: '2026-12-18T09:00:00Z', state: 'restricted', pause: { chain: null, issuer_paused: null } } }), { raw: TWO, decimals: 18, now: NOW })
  check('a restricted note with no current read: never a current refusal; an earlier sighting with that read\'s time', restrOld.status.transfers_restricted === null && restrOld.status.chain_earlier?.transfers_restricted === true && restrOld.status.chain_earlier.at === '2026-12-18T09:00:00.000Z', JSON.stringify(restrOld.status))
  const restrTr = { ...ocTr, state: 'restricted', pause: { chain: false, issuer_paused: false } }
  const restr = holdingHealth(passport({ notes: ['transfers_restricted'], transfers: restrTr }), { raw: TWO, decimals: 18, now: NOW })
  check('a current read with the pauses clear but transfers restricted: restricted said, true', restr.status.transfers_restricted === true && restr.status.transfers_paused === false, JSON.stringify(restr.status))
  check('...open from a current read: false; no read: null', clearNow.status.transfers_restricted === false && holdingHealth(passport({ transfers: { ...ocTr, state: 'open', pause: { chain: false, issuer_paused: false } } }), { raw: TWO, decimals: 18, now: NOW }).status.transfers_restricted === false && old.status.transfers_restricted === null)
  check('an on-chain pause carries the contract read: its block and its own time', oc.status.chain?.block === 4242 && oc.status.chain.at === '2026-12-18T14:59:30.000Z' && /token contract/.test(oc.status.chain.source), JSON.stringify(oc.status.chain))
  check('...a time that is not the list\'s', oc.status.chain?.at !== oc.status.at)
  check('no contract read in the passport: no chain block, never the list\'s time in its place', h.status.chain === null)
  check('not paused: an empty list, and the list read is dated', Array.isArray(h.status.paused) && h.status.paused.length === 0 && h.status.paused_why === null && h.status.at === new Date(NOW - 120_000).toISOString())
  const p = holdingHealth(passport({ issuer: { ...passport().issuer, paused: ['MINT'] }, notes: ['paused'] }), { raw: TWO, decimals: 18, now: NOW })
  check('a pause the issuer reports is named', p.status.paused?.[0] === 'MINT')
  const nr = holdingHealth(passport({ issuer: { name: 'ondo', paused: null }, notes: ['pause_not_reported'] }), { raw: TWO, decimals: 18, now: NOW })
  check('a list that does not report pauses is "not reported", never "not paused"', nr.status.paused === null && nr.status.paused_why === 'pause_not_reported')
  const halt = holdingHealth(passport({ notes: ['trading_halted'] }), { raw: TWO, decimals: 18, now: NOW })
  check('a halt is said', halt.status.halted === true && halt.status.halted_why === null)
  // Fail closed (outside review, 21.12, round 3): a feed that does not say is no "not halted".
  check('a feed that does not say whether trading is halted: null with its reason, never false', h.status.halted === null && h.status.halted_why === 'halt_not_reported', JSON.stringify(h.status))
  const notHalted = holdingHealth(passport({ reference: { ...passport().reference, halted: false } }), { raw: TWO, decimals: 18, now: NOW })
  check('a feed that says not halted: false', notHalted.status.halted === false && notHalted.status.halted_why === null)
  check('no reference at all: the halt null too', holdingHealth(passport({ reference: null }), { raw: TWO, decimals: 18, now: NOW }).status.halted === null)
  // Round 4 (outside review, 21.12): a halt only from a current feed, with the feed's own time; a split clear only where reported.
  const staleHalt = holdingHealth(passport({ reference: { ...passport().reference, halted: true }, notes: ['trading_halted', 'reference_held_market_open'] }), { raw: TWO, decimals: 18, now: NOW })
  // Follow-up of #683: a reported halt is always said (the warning direction), with the feed's own time when it is dated.
  check('a halt flag from a feed held while the market is open: said, true, with that feed\'s own (old) time', staleHalt.status.halted === true && staleHalt.status.halted_why === null && staleHalt.status.halted_at === '2026-12-18T14:50:00.000Z', JSON.stringify(staleHalt.status))
  for (const [label, o, dated] of /** @type {[string, Record<string, any>, boolean][]} */ ([
    ['no price', { reference: { ...passport().reference, price_usd: null, halted: true } }, true],
    ['not minted', { notes: ['not_minted', 'trading_halted'], reference: { ...passport().reference, halted: true } }, true],
    ['no time', { reference: { ...passport().reference, updated_at: null, halted: true } }, false],
    ['a time ahead of our clock', { reference: { ...passport().reference, updated_at: new Date(NOW + 3600e3).toISOString(), halted: true } }, false],
  ])) {
    const r = holdingHealth(passport(o), { raw: TWO, decimals: 18, now: NOW })
    check(`a halt reported on a feed with ${label}: said, true; its time ${dated ? 'given' : 'null'}`, r.status.halted === true && (dated ? r.status.halted_at !== null : r.status.halted_at === null), JSON.stringify(r.status))
  }
  const closedHeld = holdingHealth(passport({ reference: { ...passport().reference, halted: false }, notes: ['reference_held_market_closed'] }), { raw: TWO, decimals: 18, now: NOW })
  check('...held past its rule while closed: not current either', closedHeld.status.halted === null && closedHeld.status.halted_why === 'halt_not_current')
  check('a current feed\'s halt is dated with the feed\'s own time, never the list\'s', notHalted.status.halted_at === '2026-12-18T14:50:00.000Z' && notHalted.status.halted_at !== notHalted.status.at && /price feed/.test(String(notHalted.status.halted_source)), JSON.stringify(notHalted.status))
  const cbSplit = holdingHealth(passport(), { raw: TWO, decimals: 18, now: NOW })
  check('a list that does not report splits: no pending split is "not reported", never clear', cbSplit.status.multiplier_pending === null && cbSplit.status.split_why === 'split_not_reported', JSON.stringify(cbSplit.status))
  // Round 5: the token's own record decides, never the issuer's name.
  const rhName = holdingHealth(passport({ issuer: { ...passport().issuer, name: 'robinhood' } }), { raw: TWO, decimals: 18, now: NOW })
  check('an issuer\'s name alone never clears the split: a record without the field is not reported, Robinhood\'s too', rhName.status.split_why === 'split_not_reported', JSON.stringify(rhName.status))
  const rhSaid = holdingHealth(passport({ issuer: { ...passport().issuer, name: 'robinhood', multiplier_pending: null, multiplier_pending_none: true } }), { raw: TWO, decimals: 18, now: NOW })
  check('a record that said none in the list\'s words: clear', rhSaid.status.multiplier_pending === null && rhSaid.status.split_why === null)
  // Round 6: a 0 is no "none": it may be a bad value.
  const rhZero = holdingHealth(passport({ issuer: { ...passport().issuer, multiplier_pending: 0, multiplier_pending_none: true } }), { raw: TWO, decimals: 18, now: NOW })
  check('a pending multiplier of 0 never clears the split, whatever the flag', rhZero.status.split_why === 'split_not_reported', JSON.stringify(rhZero.status))
  // A feed clock ahead of ours (round 5): more than FUTURE_SKEW_S ahead is not current.
  const ahead = holdingHealth(passport({ reference: { ...passport().reference, halted: false, updated_at: new Date(NOW + (FUTURE_SKEW_S + 60) * 1000).toISOString() } }), { raw: TWO, decimals: 18, now: NOW })
  check('a feed dated ahead of now past the skew: its halt not current, never "not halted"', ahead.status.halted === null && ahead.status.halted_why === 'halt_not_current' && ahead.status.halted_at === null, JSON.stringify(ahead.status))
  const nearly = holdingHealth(passport({ reference: { ...passport().reference, halted: false, updated_at: new Date(NOW + 30_000).toISOString() } }), { raw: TWO, decimals: 18, now: NOW })
  check('...a few seconds ahead, inside the skew: current', nearly.status.halted === false)
  // Round 6: a feed past the skew is not current for any use, never a value or a pool figure beside "halt not current".
  check('a feed dated ahead past the skew: no value, no price per token, no pool figure, each with the reason', ahead.value.usd === null && ahead.value.price_usd === null && ahead.value.why === 'reference_future' && ahead.pool_vs_issuer.ratio === null && ahead.pool_vs_issuer.why === 'reference_future', JSON.stringify({ v: ahead.value, p: ahead.pool_vs_issuer }))
  check('...inside the skew: the value stands', nearly.value.usd === 360 && nearly.value.why === null)
  // Round 7: a pool reading dated ahead of our clock is not used, beside a current issuer price.
  const readAhead = holdingHealth(passport({ latest: { ...passport().latest, observed_at: new Date(NOW + (FUTURE_SKEW_S + 60) * 1000).toISOString() } }), { raw: TWO, decimals: 18, now: NOW })
  check('a pool reading dated ahead past the skew: no pool figure, reading_future; the value stands', readAhead.pool_vs_issuer.ratio === null && readAhead.pool_vs_issuer.why === 'reading_future' && readAhead.value.usd === 360, JSON.stringify(readAhead.pool_vs_issuer))
  // Round 8: the reading's time is judged before its refusal reason; a refused price has no age that reads as fresh.
  const aheadFrozen = holdingHealth(passport({ notes: ['pool_frozen'], latest: { ...passport().latest, premium: null, premium_refused: 'pool_frozen', observed_at: new Date(NOW + (FUTURE_SKEW_S + 60) * 1000).toISOString() } }), { raw: TWO, decimals: 18, now: NOW })
  check('a pool reading dated ahead that also says frozen: reading_future, never pool_frozen', aheadFrozen.pool_vs_issuer.why === 'reading_future', JSON.stringify(aheadFrozen.pool_vs_issuer))
  check('...and carries no source or time, as for the issuer\'s price', aheadFrozen.pool_vs_issuer.at === null && aheadFrozen.pool_vs_issuer.source === null && readAhead.pool_vs_issuer.at === null, JSON.stringify(aheadFrozen.pool_vs_issuer))
  check('a price dated ahead: no age, no time and no source, so nothing reads as fresh', ahead.value.age_s === null && ahead.value.at === null && ahead.value.source === null, JSON.stringify(ahead.value))
  const pend = holdingHealth(passport({ issuer: { ...passport().issuer, multiplier_pending: 8 }, notes: ['multiplier_change_pending'] }), { raw: TWO, decimals: 18, now: NOW })
  check('a pending split said, whoever reports it', pend.status.multiplier_pending === 8 && pend.status.split_why === null)
  const refHalt = holdingHealth(passport({ reference: { ...passport().reference, halted: true } }), { raw: TWO, decimals: 18, now: NOW })
  check('a halt the reference carries is said even without the note', refHalt.status.halted === true)
  const late = holdingHealth(passport({ generated_at: '2026-12-18T14:00:00Z', registry_age_s: 120 }), { raw: TWO, decimals: 18, now: NOW })
  check('the list read is dated from the passport\'s own time, not the scan\'s clock', late.status.at === '2026-12-18T13:58:00.000Z', String(late.status.at))
  const undated = holdingHealth(passport({ generated_at: 'nonsense' }), { raw: TWO, decimals: 18, now: NOW })
  check('...and with no time of its own, not dated at all', undated.status.at === null)
  const m = holdingHealth(passport({ issuer: { ...passport().issuer, multiplier_pending: 8, multiplier_pending_at: '2026-12-22T14:30:00Z' }, notes: ['multiplier_change_pending'] }), { raw: TWO, decimals: 18, now: NOW })
  check('a pending multiplier (a split or a dividend) is said, with when', m.status.multiplier_pending === 8 && m.status.multiplier_pending_at === '2026-12-22T14:30:00.000Z')
  const same = holdingHealth(passport({ issuer: { ...passport().issuer, multiplier_pending: 1 } }), { raw: TWO, decimals: 18, now: NOW })
  check('a pending value the passport does not call a change is no change', same.status.multiplier_pending === null)
}

console.log('no passport')
{
  for (const [label, p] of /** @type {const} */ ([['null', null], ['not in the registry', { in_registry: false }], ['not an object', 'x']])) {
    const h = holdingHealth(p, { raw: TWO, decimals: 18, now: NOW })
    check(`${label}: every number withheld with passport_unavailable, never 0`, h.value.usd === null && h.pool_vs_issuer.ratio === null && h.value.why === 'passport_unavailable' && h.pool_vs_issuer.why === 'passport_unavailable')
    check(`${label}: halt and pauses unknown, never "not halted"`, h.status.halted === null && h.status.paused === null && h.status.paused_on_chain === null && h.status.transfers_paused === null && h.status.source === null)
  }
}

console.log('closed reasons, no wallet')
{
  const reasons = new Set(Object.keys(HEALTH_WHY))
  const all = [
    holdingHealth(passport(), { raw: TWO, decimals: 18, now: NOW }),
    holdingHealth(null, { raw: TWO, decimals: 18, now: NOW }),
    holdingHealth(passport({ notes: ['reference_held_market_open'] }), { raw: TWO, decimals: null, now: NOW }),
    holdingHealth(passport({ issuer: { paused: null } }), { raw: TWO, decimals: 18, now: NOW }),
  ]
  const whys = all.flatMap((h) => [h.value.why, h.pool_vs_issuer.why, h.reserve.why, h.status.paused_why]).filter((x) => x != null)
  check('every reason is on the closed list', whys.every((w) => reasons.has(/** @type {string} */ (w))), whys.join(','))
  check('every reason has words a person can read', Object.values(HEALTH_WHY).every((w) => typeof w === 'string' && w.length > 10 && !/[\u0400-\u04ff]/.test(w)))
  check('the answer has no field named for a wallet', !/wallet|owner|holder/i.test(JSON.stringify(all)))
}

console.log('against real passports (evm/core/stocks/passport.mjs buildPassport)')
{
  const A = '0x' + 'cd'.repeat(20)
  const POOL = { seen: 1, eligible: 1, capped: false, top: [] }
  /** @param {Record<string, any>} [r] */
  const rec = (r = {}) => ({ issuer: 'coinbase', chain_id: 8453, address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: 1, multiplier_pending: null, multiplier_pending_at: null, supplied: true, paused: [],
    reference: { kind: 'nav_total_return', price_usd: 180, bid: null, ask: null, updated_at: '2026-12-18T14:55:00Z', halted: null }, ...r })
  /** @param {Record<string, any>} [r] */
  const reading = (r = {}) => ({ token_address: A, observed_at: '2026-12-18T14:50:00Z', dex_price_usd: 180.9, dex_pool: '0x' + 'ab'.repeat(20), premium: 0.005, premium_refused: null, multiplier: 1, multiplier_pending: null,
    reference: { kind: 'nav_total_return', price_usd: 180, updated_at: '2026-12-18T14:55:00Z', halted: null }, pools: POOL, ...r })
  /** @param {any} registryRec @param {any[]} readings @param {number} [now] */
  const real = (registryRec, readings, now = NOW) => ({ ...buildPassport({ address: A, chainId: 8453, registry: [registryRec], readings, now, windowH: 24 }), registry_age_s: 60 })
  const h = (/** @type {any} */ p) => holdingHealth(p, { raw: TWO, decimals: 18, now: NOW })
  const ok = h(real(rec(), [reading()]))
  check('a healthy real passport: value and premium, nothing withheld', ok.value.usd === 360 && ok.pool_vs_issuer.ratio === 0.005 && ok.value.why === null && ok.pool_vs_issuer.why === null, JSON.stringify(ok))
  check('...a halt the feed does not report is not checked, not paused on the list\'s word, dated', ok.status.halted === null && ok.status.halted_why === 'halt_not_reported' && Array.isArray(ok.status.paused) && ok.status.paused.length === 0 && typeof ok.status.at === 'string')
  // The site's /scan hook adds the record's flag beside the passport (apps/stocks-web.mjs health): as it does here.
  const withFlag = (/** @type {any} */ p) => ({ ...p, issuer: { ...p.issuer, multiplier_pending_none: true } })
  const rr = h(withFlag(real({ ...rec(), issuer: 'robinhood' }, [reading()])))
  check('a real passport carries the record\'s field flag through: a Robinhood record that said none is clear', rr.status.split_why === null, JSON.stringify(rr.status))
  check('...a record that did not: not reported', h(real(rec(), [reading()])).status.split_why === 'split_not_reported')
  const halted = h(real(rec({ reference: { ...rec().reference, halted: true } }), [reading({ reference: { ...reading().reference, halted: true } })]))
  check('a real passport over a halted share: halted', halted.status.halted === true)
  const paused = h(real(rec({ paused: ['MINT'] }), [reading()]))
  check('a real passport over a paused listing: the pause named', paused.status.paused?.[0] === 'MINT')
  const ondo = h(real(rec({ issuer: 'ondo', paused: null }), [reading()]))
  check('a real passport of an issuer that reports no pauses: not reported, never not paused', ondo.status.paused === null && ondo.status.paused_why === 'pause_not_reported')
  const split = h(real(rec({ multiplier_pending: 8, multiplier_pending_at: '2026-12-22T14:30:00Z' }), [reading({ multiplier_pending: 8 })]))
  check('a real passport with a split pending: said, with when', split.status.multiplier_pending === 8 && split.status.multiplier_pending_at === '2026-12-22T14:30:00.000Z', JSON.stringify(split.status))
  const stale = h(real(rec(), [reading({ observed_at: '2026-12-18T14:00:00Z' })]))
  check('a real passport with an old reading: no premium, reading_stale', stale.pool_vs_issuer.ratio === null && stale.pool_vs_issuer.why === 'reading_stale')
  const heldRef = { kind: 'nav_total_return', price_usd: 180, updated_at: '2026-12-18T13:50:00Z', halted: null }
  const held = h(real(rec({ reference: heldRef }), [reading({ reference: heldRef })]))
  check('a real passport with the issuer price held while open: no value, no premium', held.value.usd === null && held.value.why === 'reference_stale' && held.pool_vs_issuer.why === 'reference_stale', JSON.stringify(held.value))
  const nm = h(real(rec({ supplied: false }), []))
  check('a real passport of a token not minted: said so', nm.value.why === 'not_minted')
  // Every refusal the price recorder writes, from its own closed list (PEG_REFUSALS, the passport schema's enum), so a
  // code added there fails here until the module maps it (outside review, 22.12, round 8). RECORDER says what each means.
  /** @type {Record<string, string>} */
  const RECORDER = { pairs_unavailable: 'no_dex_price', no_pairs: 'no_dex_price', no_eligible_pool: 'no_dex_price', no_reference: 'no_reference_at_reading', reference_spread_wide: 'reference_spread_wide', sources_disagree: 'sources_disagree', pools_disagree: 'pools_disagree', implausible_vs_reference: 'pool_price_implausible', pool_frozen: 'pool_frozen' }
  check('the module\'s table holds every refusal on the recorder\'s own list, and no other', JSON.stringify(Object.keys(REFUSAL_WHY).sort()) === JSON.stringify([...PEG_REFUSALS].sort()), Object.keys(REFUSAL_WHY).join(','))
  check('...and this test\'s meanings cover that same list', JSON.stringify(Object.keys(RECORDER).sort()) === JSON.stringify([...PEG_REFUSALS].sort()), Object.keys(RECORDER).join(','))
  for (const code of PEG_REFUSALS) {
    const why = RECORDER[code]
    const r = h(real(rec(), [reading({ premium: null, premium_refused: code })]))
    check(`a real reading refused ${code}: no premium, ${why}`, r.pool_vs_issuer.ratio === null && r.pool_vs_issuer.why === why, JSON.stringify(r.pool_vs_issuer))
  }
  // Every note this module reads is one the passport emits.
  const src = fs.readFileSync(new URL('./scan-health.mjs', import.meta.url), 'utf8')
  const read = [...src.matchAll(/has\('([a-z_]+)'\)/g)].map((m) => m[1])
  check('every note read is one the passport emits', read.length >= 7 && read.every((n) => NOTE_CODES.includes(n)), read.filter((n) => !NOTE_CODES.includes(n)).join(','))
}

console.log('the page and the reasons')
{
  // /scan's card says no reason (owner, 22.12: one row, a line only for something found): the reasons stay in the
  // Passport and the API. Its deviation line is the signal feed's own, word for word.
  const js = fs.readFileSync(new URL('./stocks-web/scan.js', import.meta.url), 'utf8')
  check('scan.js carries no copy of the reasons', !/HEALTH_WHY|healthOf/.test(js))
  const at = Number((js.match(/const DEVIATION_AT = ([0-9.]+)/) || [])[1])
  check('the card\'s deviation line is the signal feed\'s (PREMIUM_SIGNAL_AT)', at === PREMIUM_SIGNAL_AT, String(at))
  // The API reference lists the closed reasons word for word, no more and no fewer (outside review 21.12, round 7).
  const apiDoc = fs.readFileSync(new URL('../docs/reference/http-api.md', import.meta.url), 'utf8')
  const listed = ((apiDoc.match(/a reason from a closed list \(([^)]*)\)/) || [])[1] || '').split(',').map((x) => x.trim().replace(/`/g, ''))
  check('docs/reference/http-api.md lists every reason the module gives, and no other', JSON.stringify([...listed].sort()) === JSON.stringify(Object.keys(HEALTH_WHY).sort()), listed.join(','))
}

console.log('typed')
{
  const tsc = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url))
  if (!fs.existsSync(tsc)) {
    if (process.env.POS_TYPES_TEST === 'required') check('typescript is installed for the type check (npm ci)', false)
    else console.log('  SKIP the type check: typescript is not installed (npm ci installs it; CI sets POS_TYPES_TEST=required)')
  } else {
    const files = ['./scan-health.mjs', './scan-health.test.mjs'].map((f) => fileURLToPath(new URL(f, import.meta.url)))
    for (const f of files) check(`${path.basename(f)} opts in with // @ts-check`, fs.readFileSync(f, 'utf8').startsWith('// @ts-check\n'))
    const r = spawnSync(process.execPath, [tsc, '--noEmit', '--allowJs', '--strict', '--target', 'es2022', '--module', 'nodenext', '--moduleResolution', 'nodenext', '--skipLibCheck', '--types', 'node', ...files], { encoding: 'utf8', env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' } })
    check('they pass tsc --strict', r.status === 0, (r.stdout + r.stderr).slice(0, 1600))
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
