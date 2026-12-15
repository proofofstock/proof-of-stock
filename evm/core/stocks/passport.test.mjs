// evm/core/stocks/passport.test.mjs: a registry token gets its issuer, reference with its age, latest reading and a
// premium series split by market session; a token outside the registry gets no issuer and, if its name claims one, the
// resemblance; every gap is a named note; nothing here is a trading signal.
//
// Run: node evm/core/stocks/passport.test.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadWindow, readingsOf } from './readings-window.mjs'
import { buildPassport, NOTE_CODES, liquidityOf, THIN_LIQUIDITY_USD, LIQUIDITY_BASIS, POOL_INACTIVE_VOLUME_USD, dexStillSince, currentReference } from './passport.mjs'
import { premiumOf } from './simulate.mjs'
import { REFERENCE_MOVE_MIN } from './registries.mjs'
import { resemblance, tickerOf } from './impostor.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  failures.push(line); console.log(line)
}

const A = '0x' + 'aa'.repeat(20), X = '0x' + 'ee'.repeat(20)
const cb = (over = {}) => ({ issuer: 'coinbase', chain_id: 8453, address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: 1.011, multiplier_pending: null, supplied: true, paused: [], reference: { kind: 'nav_total_return', price_usd: 180, bid: null, ask: null, updated_at: '2026-11-06T21:00:00Z', halted: null }, ...over })
const reading = (iso, premium, over = {}) => ({ token_address: A, observed_at: iso, multiplier: 1.011, multiplier_pending: null, paused: [], reference: { kind: 'nav_total_return', price_usd: 180, updated_at: '2026-11-06T21:00:00Z', age_s: Math.round((Date.parse(iso) - Date.parse('2026-11-06T21:00:00Z')) / 1000), halted: null }, pools: { seen: 3, eligible: 2, capped: false, top: [] }, dex_price_usd: premium == null ? null : 180 * (1 + premium), dex_pool: '0xpool', premium, premium_refused: premium == null ? 'no_eligible_pool' : null, ...over })

console.log('a registry token')
{
  const now = Date.parse('2026-11-08T14:00:00Z') // Sunday
  const readings = [
    reading('2026-11-06T15:00:00Z', 0.001), // Friday regular
    reading('2026-11-06T22:00:00Z', 0.004), // Friday after hours
    reading('2026-11-07T15:00:00Z', 0.010), // Saturday
    reading('2026-11-08T13:45:00Z', 0.020), // Sunday, latest
  ]
  const p = buildPassport({ address: A.toUpperCase().replace('0X', '0x'), chainId: 8453, registry: [cb()], readings, now })
  check('in the registry, issuer named, ISIN carried', p.in_registry === true && p.issuer.name === 'coinbase' && p.issuer.isin === 'US67066G1040')
  check('never a trading signal', p.not_trading_signal === true)
  check('rights are pointed at the prospectus, never stated', /prospectus/.test(p.issuer.rights))
  check('the latest reading is the newest one', p.latest.premium === 0.02 && p.latest.observed_at === '2026-11-08T13:45:00Z')
  check('a Sunday reference two days old is held, market closed', p.notes.includes('reference_held_market_closed') && !p.notes.includes('reference_held_market_open'), JSON.stringify(p.notes))
  check('the market now is closed for the weekend', p.market_now.session === 'closed' && p.market_now.reason === 'weekend')
  check('the series is split by session', p.series.premium_by_session.regular.n === 1 && p.series.premium_by_session.extended.n === 1 && p.series.premium_by_session.closed.n === 2, JSON.stringify(p.series.premium_by_session))
  check('...with its spread', p.series.premium_by_session.closed.max === 0.02 && p.series.premium_all.n === 4)
  check('every note is a declared code', p.notes.every((n) => NOTE_CODES.includes(n)))

  const old = buildPassport({ address: A, chainId: 8453, registry: [cb()], readings, now, windowH: 24 })
  check('the window bounds the series', old.series.readings === 2 && old.series.first_at === '2026-11-07T15:00:00Z', String(old.series.readings))
  // The owner's rule (11.11): no price older than the window, latest included. A recorder stopped for 48 h shows none.
  const gone = buildPassport({ address: A, chainId: 8453, registry: [cb()], readings: [reading('2026-11-08T12:00:00Z', 0.01)], now: Date.parse('2026-11-10T12:00:00Z'), windowH: 24 })
  check('a newest reading older than the window is not shown: latest is null and the passport says reading_stale', gone.latest === null && gone.notes.includes('reading_stale') && !gone.notes.includes('no_readings') && gone.series.readings === 0, JSON.stringify({ latest: gone.latest && gone.latest.observed_at, notes: gone.notes }))
  const inside = buildPassport({ address: A, chainId: 8453, registry: [cb()], readings: [reading('2026-11-09T13:00:00Z', 0.01)], now: Date.parse('2026-11-10T12:00:00Z'), windowH: 24 })
  check('a reading inside the window is still latest, flagged stale when old', inside.latest && inside.latest.observed_at === '2026-11-09T13:00:00Z' && inside.notes.includes('reading_stale'))

  const open = buildPassport({ address: A, chainId: 8453, registry: [cb()], readings: [reading('2026-11-10T15:00:00Z', 0)], now: Date.parse('2026-11-10T15:05:00Z') })
  check('a reference days old while the exchange is OPEN is flagged as such', open.notes.includes('reference_held_market_open'))

  const none = buildPassport({ address: A, chainId: 8453, registry: [cb({ reference: { kind: 'nav_total_return', price_usd: null, updated_at: null, halted: null } })], readings: [], now })
  check('no NAV and no readings are both named', none.notes.includes('no_reference') && none.notes.includes('no_readings') && none.latest === null)

  const thin = buildPassport({ address: A, chainId: 8453, registry: [cb()], readings: [reading('2026-11-08T13:45:00Z', null, { pools: { seen: 30, eligible: 0, capped: true, top: [] } })], now })
  check('no DEX price and a capped pool list are named', thin.notes.includes('no_dex_price') && thin.notes.includes('pools_capped'))

  const pend = buildPassport({ address: A, chainId: 8453, registry: [cb()], readings: [reading('2026-11-08T13:45:00Z', 0, { multiplier_pending: 1.02 })], now })
  check('a pending multiplier change is named', pend.notes.includes('multiplier_change_pending') && pend.issuer.multiplier_pending === 1.02)
  // Where minted comes from (sourceless-checks audit, 15.12): a null minted is never bare.
  const noSupply = buildPassport({ address: A, chainId: 8453, registry: [cb({ supply_known: false })], readings: [], now })
  check('minted_basis: reported on Coinbase\'s list, not_reported where the list publishes no supply', buildPassport({ address: A, chainId: 8453, registry: [cb()], readings: [], now }).issuer.minted_basis === 'reported' && noSupply.issuer.minted === null && noSupply.issuer.minted_basis === 'not_reported')

  // A list that publishes no pause state (Ondo, Dinari: registries.mjs gives paused null): unknown, said, never [] (owner, 15.12).
  const noPause = buildPassport({ address: A, chainId: 8453, registry: [cb({ paused: null })], readings: [], now })
  check('a list with no pause state: issuer.paused null and the note pause_not_reported, never "paused" or []', noPause.issuer.paused === null && noPause.notes.includes('pause_not_reported') && !noPause.notes.includes('paused'), JSON.stringify([noPause.issuer.paused, noPause.notes]))
  const clear = buildPassport({ address: A, chainId: 8453, registry: [cb({ paused: [] })], readings: [], now })
  // A Dinari record or reading stored before 15.12 says paused: []: read as null by issuer, never "not paused" (audit of #537).
  const oldDinari = buildPassport({ address: A, chainId: 8453, registry: [cb({ issuer: 'dinari', paused: [] })], readings: [reading('2026-11-08T13:45:00Z', 0, { paused: [] })], now })
  check('an issuer that publishes no pause: an old record and reading saying [] are read as null, pause_not_reported', oldDinari.issuer.paused === null && oldDinari.notes.includes('pause_not_reported'), JSON.stringify([oldDinari.issuer.paused, oldDinari.notes]))
  check('...a list that says nothing is paused ([]): no pause note at all', Array.isArray(clear.issuer.paused) && clear.issuer.paused.length === 0 && !clear.notes.includes('pause_not_reported') && !clear.notes.includes('paused'))
  // The live list decides, by the one rule pausedOf (outside review, 15.12): a Coinbase record whose pause could not be
  // read (not an array) is unknown even when the last reading stored [], and a pause on the list now is named even when
  // the reading before it said nothing.
  const unreadNow = buildPassport({ address: A, chainId: 8453, registry: [cb({ paused: 'transfers' })], readings: [reading('2026-11-08T13:45:00Z', 0, { paused: [] })], now })
  check('a live pause that could not be read is unknown, whatever the last reading stored', unreadNow.issuer.paused === null && unreadNow.notes.includes('pause_not_reported') && !unreadNow.notes.includes('paused'), JSON.stringify([unreadNow.issuer.paused, unreadNow.notes]))
  const pausedNowLive = buildPassport({ address: A, chainId: 8453, registry: [cb({ paused: ['transfers'] })], readings: [reading('2026-11-08T13:45:00Z', 0, { paused: [] })], now })
  check('...and a pause on the list now is named over a reading that said none', pausedNowLive.notes.includes('paused') && pausedNowLive.issuer.paused.includes('transfers'), JSON.stringify([pausedNowLive.issuer.paused, pausedNowLive.notes]))
  check('...and the note is in the closed list and the schema', NOTE_CODES.includes('pause_not_reported') && JSON.parse(fs.readFileSync(new URL('../../../docs/reference/passport.schema.json', import.meta.url), 'utf8')).definitions.note.enum.includes('pause_not_reported'))

  // A token with no NAV still has a DEX price: saying "no DEX price" there would contradict the price shown beside it.
  const noNav = buildPassport({ address: A, chainId: 8453, registry: [cb({ reference: { kind: 'nav_total_return', price_usd: null, bid: null, ask: null, updated_at: null, halted: null } })], readings: [reading('2026-11-08T13:45:00Z', null, { premium_refused: 'no_reference', dex_price_usd: 181, reference: { kind: 'nav_total_return', price_usd: null, updated_at: null, age_s: null, halted: null } })], now })
  check('no reference is named as such, never as no DEX price', noNav.notes.includes('no_reference') && !noNav.notes.includes('no_dex_price'), JSON.stringify(noNav.notes))
  const wide = buildPassport({ address: A, chainId: 8453, registry: [cb()], readings: [reading('2026-11-08T13:45:00Z', null, { premium_refused: 'reference_spread_wide', dex_price_usd: 181, dex_inside_quote: true })], now })
  check('a quote too wide to price against is named, not called a missing DEX price', wide.notes.includes('reference_spread_wide') && !wide.notes.includes('no_dex_price') && wide.latest.dex_inside_quote === true)
  const apart = buildPassport({ address: A, chainId: 8453, registry: [cb()], readings: [reading('2026-11-08T13:45:00Z', null, { premium_refused: 'sources_disagree', dex_price_usd: 181 })], now })
  check('two sources that disagree on the price are named, not called a missing DEX price', apart.notes.includes('sources_disagree') && !apart.notes.includes('no_dex_price') && apart.latest.dex_price_usd === 181, JSON.stringify(apart.notes))
  const lonePool = buildPassport({ address: A, chainId: 8453, registry: [cb()], readings: [reading('2026-11-08T13:45:00Z', null, { premium_refused: 'pools_disagree', dex_price_usd: 270 })], now })
  check("a deepest pool apart from the token's other pools is named, not called a missing DEX price", lonePool.notes.includes('pools_disagree') && !lonePool.notes.includes('no_dex_price') && lonePool.latest.dex_price_usd === 270, JSON.stringify(lonePool.notes))
  const notThis = buildPassport({ address: A, chainId: 8453, registry: [cb()], readings: [reading('2026-11-08T13:45:00Z', null, { premium_refused: 'implausible_vs_reference', dex_price_usd: 900 })], now })
  check("a pool that cannot be this token's is named with a declared code", notThis.notes.includes('pool_price_implausible') && notThis.notes.every((n) => NOTE_CODES.includes(n)), JSON.stringify(notThis.notes))
  const stale = buildPassport({ address: A, chainId: 8453, registry: [cb()], readings: [reading('2026-11-08T13:00:00Z', 0.01)], now })
  const series = buildPassport({ address: A, chainId: 8453, registry: [cb({ reference: { kind: 'nav_total_return', price_usd: 180, updated_at: '2026-11-08T13:00:00Z', halted: null } })], readings: [reading('2026-11-08T12:50:00Z', 0.03), reading('2026-11-08T13:05:00Z', -0.001, { reference: { kind: 'nav_total_return', price_usd: 180, updated_at: '2026-11-08T13:00:00Z', halted: null } }), reading('2026-11-08T13:45:00Z', 0.02, { reference: { kind: 'nav_total_return', price_usd: 180, updated_at: '2026-11-08T13:00:00Z', halted: null } })], now })
  check('the premium as of the reference time comes from the first reading after the reference moved', series.latest.premium_at_reference_time && series.latest.premium_at_reference_time.premium === -0.001 && series.latest.premium_at_reference_time.lag_s === 300, JSON.stringify(series.latest.premium_at_reference_time))
  check('the latest says how often the recorder reads', series.latest.cadence_s === 900)
  const openLag = buildPassport({ address: A, chainId: 8453, registry: [cb()], readings: [reading('2026-11-10T15:00:00Z', 0, { reference: { kind: 'nav_total_return', price_usd: 180, updated_at: '2026-11-10T14:25:00Z', halted: null } })], now: Date.parse('2026-11-10T15:05:00Z') })
  check('with the market open, a reference 40 minutes old is already named', openLag.notes.includes('reference_held_market_open'), JSON.stringify(openLag.notes))
  check('the reference age is measured now, not at the reading', stale.reference.age_s === Math.round((now - Date.parse('2026-11-06T21:00:00Z')) / 1000), String(stale.reference.age_s))
  check('a latest reading an hour old says the recorder is behind', stale.notes.includes('reading_stale') && stale.latest.age_s === 3600)
  check('a reading fifteen minutes old does not', !buildPassport({ address: A, chainId: 8453, registry: [cb()], readings: [reading('2026-11-08T13:45:00Z', 0.01)], now }).notes.includes('reading_stale'))
  check('the new notes are declared codes', ['reference_spread_wide', 'reading_stale'].every((c) => NOTE_CODES.includes(c)))

  const unminted = buildPassport({ address: A, chainId: 8453, registry: [cb({ supplied: false, reference: { kind: 'nav_total_return', price_usd: null, updated_at: null, halted: null } })], readings: [], now })
  check('a listed token not minted yet says so once, not as missing readings', unminted.issuer.minted === false && unminted.notes.includes('not_minted') && !unminted.notes.includes('no_readings'), JSON.stringify(unminted.notes))
  check('a minted token is minted', buildPassport({ address: A, chainId: 8453, registry: [cb()], readings: [], now }).issuer.minted === true)

  const halted = buildPassport({ address: A, chainId: 8453, registry: [cb()], readings: [reading('2026-11-08T13:45:00Z', 0, { reference: { kind: 'token_bid_ask_mid', price_usd: 1, age_s: 5, halted: true } })], now })
  check('a trading halt is named', halted.notes.includes('trading_halted'))
}

console.log('a token outside the registry')
{
  const now = Date.parse('2026-11-08T14:00:00Z')
  const fake = buildPassport({ address: X, chainId: 8453, registry: [cb()], identity: { symbol: 'NVDAc', name: 'NVIDIA' }, now })
  check('not in the registry, no issuer, no reading', fake.in_registry === false && fake.issuer === null && fake.latest === null && fake.notes.includes('not_in_registry'))
  check('the same symbol as a registry token is the strongest resemblance', fake.resembles && fake.resembles.kind === 'registry_symbol' && fake.resembles.registry_address === A)
  const meme = buildPassport({ address: X, chainId: 8453, registry: [cb()], identity: { symbol: 'PEPE', name: 'Pepe' }, now })
  check('a token that resembles nothing says so', meme.resembles === null)
}

console.log('resemblance')
{
  const rh = { issuer: 'robinhood', chain_id: 4663, address: A, symbol: 'TSLA', name: 'Tesla  Robinhood Token' }
  check('Coinbase tickers drop the c suffix', tickerOf(cb()) === 'NVDA' && tickerOf(rh) === 'TSLA')
  check('a registry token resembles nothing: it IS the asset', resemblance({ address: A, symbol: 'NVDAc' }, [cb()]) === null)
  check('the bare ticker is a weak resemblance', resemblance({ address: X, symbol: 'nvda' }, [cb()])?.kind === 'ticker')
  check('the case-sensitive symbol is the strong one', resemblance({ address: X, symbol: 'NVDAc' }, [cb()])?.kind === 'registry_symbol')
  check('the issuer naming convention is recognized', resemblance({ address: X, symbol: 'TSL4', name: 'Tesla Robinhood Token' }, [rh])?.kind === 'issuer_name_suffix')
  check('a bare-ticker issuer symbol (Robinhood GME) is only a weak resemblance', resemblance({ address: X, symbol: 'TSLA', name: 'tsla to the moon' }, [rh])?.kind === 'ticker')
  check('a name merely containing Robinhood is not the convention', resemblance({ address: X, symbol: 'HOOD2', name: 'Robinhood Tokenomics' }, [rh]) === null)
}

console.log('pool depth (owner, 26.11)')
{
  const pools = (...d) => ({ seen: d.length, eligible: d.length, capped: false, top: d.map((x) => ({ liquidity_usd: x })) })
  const deep = liquidityOf(pools(180000, 40000))
  check('the deepest pool is the largest of the eligible pools', deep.deepest_pool_usd === 180000 && deep.thin === false && deep.thin_below_usd === THIN_LIQUIDITY_USD && deep.basis === LIQUIDITY_BASIS)
  check('below the threshold it is thin', liquidityOf(pools(30000)).thin === true)
  check('exactly at the threshold it is not thin', liquidityOf(pools(THIN_LIQUIDITY_USD)).thin === false)
  check('no eligible pool at all is the thinnest case, with no number', (() => { const x = liquidityOf(pools()); return x.deepest_pool_usd === null && x.thin === true })())
  check('a pool with no liquidity figure is not counted as zero', liquidityOf({ seen: 1, eligible: 1, capped: false, top: [{ liquidity_usd: null }, { liquidity_usd: 90000 }] }).deepest_pool_usd === 90000)
  check('nothing read: null', liquidityOf(null) === null)
  check('the threshold is 50,000 USD', THIN_LIQUIDITY_USD === 50000)
  check('the basis says it is the pool\'s size, in dollars', /deepest pool/.test(LIQUIDITY_BASIS) && /US dollars/.test(LIQUIDITY_BASIS))
}

console.log('the fresher reference: the last reading\'s or the issuer\'s list now (methodology review, 07.12)')
{
  // Tuesday, regular session. The recorder read the NAV at the start of a run; the site's list has read a newer one since.
  const now = Date.parse('2026-11-10T15:00:00Z')
  const nav = (price, at) => ({ kind: 'nav_total_return', price_usd: price, bid: null, ask: null, updated_at: at, halted: null })
  const r = reading('2026-11-10T14:50:00Z', 0.001, { reference: { ...nav(180, '2026-11-10T14:20:00Z'), age_s: 1800 } })
  const fresh = buildPassport({ address: A, chainId: 8453, registry: [cb({ reference: nav(181, '2026-11-10T14:55:00Z') })], readings: [r], now })
  check('a NAV the list updated after the reading\'s is the one shown, aged from its own time', fresh.reference.price_usd === 181 && fresh.reference.age_s === 300 && fresh.reference.read_from === 'issuer_list', JSON.stringify(fresh.reference))
  check('...and it is not called held while the exchange is open', !fresh.notes.includes('reference_held_market_open'), JSON.stringify(fresh.notes))
  check('...while the reading itself is kept as recorded', fresh.latest.premium === 0.001)
  check("...and the premium at reference time is still dated from the reading's own reference", fresh.latest.premium_at_reference_time && fresh.latest.premium_at_reference_time.premium === 0.001 && fresh.latest.premium_at_reference_time.lag_s === 1800, JSON.stringify(fresh.latest.premium_at_reference_time))
  const ownOnly = buildPassport({ address: A, chainId: 8453, registry: [cb({ reference: nav(180, '2026-11-10T14:20:00Z') })], readings: [r], now })
  check('the same NAV in both: the reading\'s, aged now', ownOnly.reference.read_from === 'reading' && ownOnly.reference.age_s === 2400 && ownOnly.notes.includes('reference_held_market_open'), JSON.stringify([ownOnly.reference, ownOnly.notes]))
  const listOlder = currentReference(r, cb({ reference: nav(179, '2026-11-10T13:00:00Z') }), now)
  check('a list older than the reading does not replace it', listOlder.read_from === 'reading' && listOlder.ref.price_usd === 180)
  const listBlank = currentReference(r, cb({ reference: nav(null, '2026-11-10T14:59:00Z') }), now)
  check('a list without a price does not replace the reading', listBlank.read_from === 'reading' && listBlank.ref.price_usd === 180)
  const otherKind = currentReference(r, cb({ reference: { kind: 'token_bid_ask_mid', price_usd: 181, bid: 180.9, ask: 181.1, updated_at: '2026-11-10T14:59:00Z', quoted_at: '2026-11-10T14:59:00Z', halted: false } }), now)
  check('two kinds of reference are never mixed', otherKind.read_from === 'reading' && otherKind.ref.kind === 'nav_total_return')
  const noRef = currentReference(reading('2026-11-10T14:50:00Z', null, { reference: null }), cb({ reference: nav(181, '2026-11-10T14:55:00Z') }), now)
  check('a reading without a reference: the list\'s', noRef.read_from === 'issuer_list' && noRef.age_s === 300)
  const none = currentReference(null, cb({ reference: nav(181, '2026-11-10T14:55:00Z') }), now)
  check('no reading: the list\'s, as before', none.read_from === 'issuer_list' && none.age_s === 300)

  // The premium check of simulate_buy and check_before_buy reads the passport's reference.
  const prem = premiumOf(181 * 1.01, fresh, now)
  check('simulate_buy measures the premium against the fresher reference', prem.reference_usd === 181 && Math.abs(prem.effective_premium - 0.01) < 1e-12 && prem.reference_age_s === 300, JSON.stringify(prem))

  // Robinhood: the list's quote time is only when its server answered; the recorder dates the mid from when it moved.
  const H = '0x' + 'bb'.repeat(20)
  const rh = (mid, at, over = {}) => ({ kind: 'token_bid_ask_mid', price_usd: mid, bid: mid - 0.05, ask: mid + 0.05, spread: 0.1 / mid, updated_at: at, quoted_at: at, halted: false, ...over })
  const rhRec = (ref) => ({ issuer: 'robinhood', chain_id: 4663, address: H, symbol: 'TSLA', name: 'Tesla', isin: 'US88160R1014', multiplier: 1, multiplier_pending: null, supplied: true, paused: [], reference: ref })
  // The reading's mid has not moved since 13:00; the recorder asked at 14:45.
  const rr = { ...reading('2026-11-10T14:46:00Z', 0.001), token_address: H, reference: rh(400, '2026-11-10T13:00:00Z', { quoted_at: '2026-11-10T14:45:00Z', age_s: 6300 }) }
  const same = buildPassport({ address: H, chainId: 4663, registry: [rhRec(rh(400 * (1 + REFERENCE_MOVE_MIN / 2), '2026-11-10T14:59:50Z'))], readings: [rr], now })
  check('a Robinhood mid that has not moved past the threshold: the reading\'s, aged from when it last moved', same.reference.read_from === 'reading' && same.reference.price_usd === 400 && same.reference.age_s === 7200 && same.notes.includes('reference_held_market_open'), JSON.stringify([same.reference, same.notes]))
  const moved = buildPassport({ address: H, chainId: 4663, registry: [rhRec(rh(402, '2026-11-10T14:59:50Z'))], readings: [rr], now })
  check('a Robinhood mid that moved since the reading: the list\'s, at most as old as the reading\'s quote', moved.reference.read_from === 'issuer_list' && moved.reference.price_usd === 402 && moved.reference.updated_at === '2026-11-10T14:45:00.000Z' && moved.reference.age_s === 900 && !moved.notes.includes('reference_held_market_open'), JSON.stringify([moved.reference, moved.notes]))
  check('...never aged from the server\'s answer', moved.reference.age_s !== 10)
  const rrBlank = { ...rr, reference: rh(null, null) }
  const unknown = currentReference(rrBlank, rhRec(rh(402, '2026-11-10T14:59:50Z')), now)
  check('a Robinhood reading without a mid: the list\'s, its age unknown', unknown.read_from === 'issuer_list' && unknown.age_s === null)
  const noQuote = currentReference({ ...rr, reference: { ...rr.reference, quoted_at: null } }, rhRec(rh(402, '2026-11-10T14:59:50Z')), now)
  check("a moved mid with no quote time to bound it: the reading's, never seconds old", noQuote.read_from === 'reading' && noQuote.age_s === 7200, JSON.stringify(noQuote))
  // The site's list read at 14:40, before the recorder asked at 14:45, with another mid: it is not newer.
  const stale = buildPassport({ address: H, chainId: 4663, registry: [rhRec(rh(402, '2026-11-10T14:40:00Z'))], readings: [rr], now })
  check("a list quote older than the reading's ask is not taken for newer, whatever its mid", stale.reference.read_from === 'reading' && stale.reference.price_usd === 400 && stale.reference.age_s === 7200 && stale.notes.includes('reference_held_market_open'), JSON.stringify([stale.reference, stale.notes]))
  const halt = buildPassport({ address: H, chainId: 4663, registry: [rhRec(rh(400, '2026-11-10T14:59:50Z', { halted: true }))], readings: [rr], now })
  check('a halt in the newer list is said, while the mid has not moved', halt.reference.halted === true && halt.reference.read_from === 'reading' && halt.notes.includes('trading_halted'), JSON.stringify([halt.reference, halt.notes]))
  const resumed = currentReference({ ...rr, reference: { ...rr.reference, halted: true } }, rhRec(rh(400, '2026-11-10T14:59:50Z', { halted: false })), now)
  check('...and so is its end', resumed.ref.halted === false)
  const oldHalt = currentReference(rr, rhRec(rh(400, '2026-11-10T14:40:00Z', { halted: true })), now)
  check('...but not from a list older than the reading', oldHalt.ref.halted === false)
  const navOverRh = currentReference(rr, rhRec({ kind: 'nav_total_return', price_usd: 401, bid: null, ask: null, updated_at: '2026-11-10T14:59:00Z', halted: null }), now)
  check('...nor a later NAV taken over a Robinhood reading', navOverRh.read_from === 'reading' && navOverRh.ref.kind === 'token_bid_ask_mid')
  const noReading = currentReference(null, rhRec(rh(402, '2026-11-10T14:59:50Z')), now)
  check('no Robinhood reading: the list\'s, its age unknown, as before', noReading.read_from === 'issuer_list' && noReading.age_s === null)
}

console.log('a pool that does not trade')
{
  const now = Date.parse('2026-11-10T16:00:00Z') // Tuesday, regular session
  const top = (vol) => ({ seen: 1, eligible: 1, capped: false, top: [{ pair_address: '0xpool', dex_id: 'uniswap', quote_symbol: 'USDC', price_usd: 190, liquidity_usd: 100_000, volume_h24_usd: vol }] })
  // Every 15 minutes the same pool price; the premium moves only because the reference moves.
  const row = (iso, ref, over = {}) => reading(iso, 190 / ref - 1, { dex_price_usd: 190, reference: { kind: 'nav_total_return', price_usd: ref, updated_at: iso, age_s: 0, halted: null }, pools: top(20), ...over })
  const series = (n, step = 900e3, end = now - 60e3) => Array.from({ length: n }, (_, i) => new Date(end - (n - 1 - i) * step).toISOString())
  const still = series(6).map((iso, i) => row(iso, 180 + i))
  const pass = (readings) => buildPassport({ address: A, chainId: 8453, registry: [cb()], readings, now })
  const p = pass(still)
  check('the deepest pool at one price for over an hour, with almost no volume: pool_inactive, the premium kept', p.notes.includes('pool_inactive') && p.latest.premium != null, JSON.stringify(p.notes))
  check('...and it is the last note', p.notes[p.notes.length - 1] === 'pool_inactive')
  check('under an hour: not yet', !pass(still.slice(-4)).notes.includes('pool_inactive'))
  const traded = still.map((r, i) => (i === still.length - 1 ? { ...r, dex_price_usd: 191 } : r))
  check('the pool moved at the latest reading: no note', !pass(traded).notes.includes('pool_inactive'))
  const moved = still.map((r, i) => (i === 2 ? { ...r, dex_price_usd: 189 } : r))
  check('...moved within the hour: no note', !pass(moved).notes.includes('pool_inactive'))
  const busy = still.map((r) => ({ ...r, pools: top(POOL_INACTIVE_VOLUME_USD) }))
  check(`a 24 h volume of $${POOL_INACTIVE_VOLUME_USD} or more: no note`, !pass(busy).notes.includes('pool_inactive'))
  const unknownVol = still.map((r) => ({ ...r, pools: top(null) }))
  check('an unknown volume: the still price decides', pass(unknownVol).notes.includes('pool_inactive'))
  const otherTop = { ...top(20), top: [{ ...top(20).top[0], pair_address: '0xother' }] }
  const otherPool = still.map((r, i) => (i === still.length - 1 ? { ...r, dex_pool: '0xother', pools: otherTop } : r))
  check('the same price from another pool is no still pool', !pass(otherPool).notes.includes('pool_inactive'))
  // The window's own flag (readings-window.mjs) decides where it is given, over the rows' prices.
  const flagged = still.map((r, i) => ({ token_address: A, observed_at: r.observed_at, premium: r.premium, dex_still: i > 0 }))
  flagged[flagged.length - 1] = { ...still[still.length - 1], dex_still: true }
  check('the window\'s flags: the same answer from compact points', pass(flagged).notes.includes('pool_inactive'))
  flagged[2] = { ...flagged[2], dex_still: false }
  check('...a point flagged as moved within the hour: no note', !pass(flagged).notes.includes('pool_inactive'))
  flagged[2] = { ...flagged[2], dex_still: null }
  check('...a point with no DEX price breaks the run too', !pass(flagged).notes.includes('pool_inactive'))
  // End to end: the day file through the window (loadWindow, readingsOf) to the passport, as the site builds it.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'passport-still-'))
  fs.mkdirSync(path.join(root, 'stock-peg'))
  const viaWindow = async (rows) => {
    fs.writeFileSync(path.join(root, 'stock-peg', 'stock-peg-2026-11-10.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
    const w = await loadWindow(root, now, 24)
    return pass(readingsOf(w.byToken.get(A), A))
  }
  check('through the window: a still pool gets the note', (await viaWindow(still)).notes.includes('pool_inactive'))
  check('...and a pool that moved within the hour does not', !(await viaWindow(moved)).notes.includes('pool_inactive'))
  fs.rmSync(root, { recursive: true, force: true })
  check('since when: the reading that set the price', dexStillSince(still) === Date.parse(still[0].observed_at) && dexStillSince(moved) === Date.parse(moved[3].observed_at) && dexStillSince(traded) === null)
  const schema = JSON.parse(fs.readFileSync(new URL('../../../docs/reference/passport.schema.json', import.meta.url), 'utf8'))
  check('the note is a known code, and in the schema', NOTE_CODES.includes('pool_inactive') && JSON.stringify(schema).includes('"pool_inactive"'))
}

console.log('the frozen flag (peg audit follow-up, 12.12)')
{
  const now = Date.parse('2026-11-10T16:00:00Z')
  const pools = (frozen) => ({ seen: 1, eligible: 1, capped: false, top: [{ pair_address: '0xpool', dex_id: 'uniswap', quote_symbol: 'USDC', price_usd: 190, liquidity_usd: 100_000, volume_h24_usd: 50_000, still_since: '2026-11-10T08:00:00.000Z', frozen }] })
  const one = (over) => buildPassport({ address: A, chainId: 8453, registry: [cb()], readings: [reading('2026-11-10T15:59:00Z', null, { dex_price_usd: 190, dex_pool: '0xpool', ...over })], now })
  const refused = one({ premium_refused: 'pool_frozen', pools: pools(true) })
  check('a premium refused as pool_frozen: the note pool_frozen, and no "no DEX price"', refused.notes.includes('pool_frozen') && !refused.notes.includes('no_dex_price'), JSON.stringify(refused.notes))
  const backed = one({ premium: 0.02, premium_refused: null, pools: pools(true) })
  check('a frozen deepest pool a live pool backs: the premium kept, the note said', backed.notes.includes('pool_frozen') && backed.latest.premium === 0.02)
  check('a pool not frozen: no note', !one({ premium: 0.02, premium_refused: null, pools: pools(false) }).notes.includes('pool_frozen'))
  check('the pool entry keeps since when and whether it is frozen', backed.latest.pools.top[0].frozen === true && backed.latest.pools.top[0].still_since === '2026-11-10T08:00:00.000Z')
  const schema = JSON.parse(fs.readFileSync(new URL('../../../docs/reference/passport.schema.json', import.meta.url), 'utf8'))
  check('the note and the refusal are in the schema', NOTE_CODES.includes('pool_frozen') && schema.definitions.note.enum.includes('pool_frozen') && JSON.stringify(schema.definitions.pool.properties.frozen) === '{"type":"boolean"}')
}


console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
