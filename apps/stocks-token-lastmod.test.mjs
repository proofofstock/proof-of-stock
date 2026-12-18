// apps/stocks-token-lastmod.test.mjs: a ticker page's sitemap date is when its listing or verdict changed, never the
// build time, never in the future (search work, 17.12). All fixtures are synthetic.
//
// Run: node apps/stocks-token-lastmod.test.mjs

import { tokenChangedAt, tokenFingerprint, createChangeClock, dayOf, sliceByTicker, dateEach } from './stocks-token-lastmod.mjs'
import { versionsOf, lookalikesOf, tickerOf } from './stocks-token-page.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const NOW = Date.parse('2026-12-17T12:00:00Z')
const H = 3600e3
const A = '0x' + 'aa'.repeat(20), B = '0x' + 'bb'.repeat(20)
const v = (address, status = 'listed', extra = {}) => ({ chain: 'base', issuer: 'coinbase', address, status, paused: [], ...extra })
const seen = (m) => (chain, issuer, address) => m[address]

console.log('the derived time')
{
  const t = tokenChangedAt({ versions: [v(A), v(B, 'held')], lookalikes: { items: [] }, firstSeenOf: seen({ [A]: NOW - 30 * 24 * H, [B]: NOW - 2 * H }), holdMs: 6 * H, now: NOW })
  check('a held version counts from when it was first seen on the list', t === NOW - 2 * H, new Date(t).toISOString())
  const l = tokenChangedAt({ versions: [v(A)], lookalikes: { items: [] }, firstSeenOf: seen({ [A]: NOW - 10 * H }), holdMs: 6 * H, now: NOW })
  check('a listed version counts from the end of its new-listing hold, when its verdict could first turn', l === NOW - 4 * H, new Date(l).toISOString())
  const f = tokenChangedAt({ versions: [v(A)], lookalikes: { items: [{ first_seen_at: '2026-12-16T08:00:00Z' }] }, firstSeenOf: seen({ [A]: NOW - 30 * 24 * H }), holdMs: 6 * H, now: NOW })
  check('a newer look-alike moves the date', f === Date.parse('2026-12-16T08:00:00Z'))
  const d = tokenChangedAt({ versions: [v(A)], lookalikes: null, firstSeenOf: seen({ [A]: NOW - 30 * 24 * H }), holdMs: 6 * H, delistedAt: [NOW - H], now: NOW })
  check('a version that left a list moves the date', d === NOW - H)
  const fut = tokenChangedAt({ versions: [v(A)], lookalikes: { items: [{ first_seen_at: '2027-01-01T00:00:00Z' }] }, firstSeenOf: seen({ [A]: NOW + H }), holdMs: 6 * H, delistedAt: [NOW + 5], now: NOW })
  check('no time after now is ever taken', fut === null, String(fut))
  const none = tokenChangedAt({ versions: [v(A)], lookalikes: { items: [] }, firstSeenOf: seen({ [A]: 0 }), holdMs: 6 * H, now: NOW })
  check('an address only known to be in the first list read gives no date, never the build time', none === null, String(none))
  check('the day is YYYY-MM-DD in UTC; no time, no day', dayOf(Date.parse('2026-12-16T23:59:00Z')) === '2026-12-16' && dayOf(null) === null && dayOf(0) === null)
}

console.log('the fingerprint is the listing and the verdict, never a price')
{
  const base = { versions: [v(A, 'listed', { dex_price_usd: 100, premium: 0.01 })], lookalikes: { items: [], unavailable: [] } }
  const repriced = { versions: [v(A, 'listed', { dex_price_usd: 120, premium: 0.05 })], lookalikes: { items: [], unavailable: [] } }
  check('a price that moved is the same facts', tokenFingerprint(base) === tokenFingerprint(repriced))
  check('a pause is a change', tokenFingerprint(base) !== tokenFingerprint({ ...base, versions: [v(A, 'paused', { paused: ['mint'] })] }))
  check('a new look-alike is a change', tokenFingerprint(base) !== tokenFingerprint({ ...base, lookalikes: { items: [{ chain: 'base', address: B }], unavailable: [] } }))
  check('a version held is a change', tokenFingerprint(base) !== tokenFingerprint({ ...base, versions: [v(A, 'held', { held_reason: 'newly_listed' })] }))
}

console.log('the change clock')
{
  let t = NOW
  const c = createChangeClock({ now: () => t })
  check('the first sight is no change', c.note('NVDA', 'x') === null)
  t += H
  check('the same facts again are no change', c.note('NVDA', 'x') === null)
  t += H
  check('new facts are a change at the time they were seen', c.note('NVDA', 'y') === NOW + 2 * H)
  t += H
  check('...and it keeps that time while they stay', c.note('NVDA', 'y') === NOW + 2 * H)
  const small = createChangeClock({ now: () => t, max: 2 })
  small.note('A', '1'); small.note('B', '1'); small.note('C', '1')
  check('it holds a bounded number of keys', small.size() === 2)
}

console.log('one slice per ticker gives the same page facts as the whole lists')
{
  const hex = (i, p) => '0x' + p + i.toString(16).padStart(38, '0')
  const T = Array.from({ length: 60 }, (_, i) => 'T' + i)
  const base = { trusted: T.map((t, i) => ({ address: hex(i, 'b2'), symbol: t + 'c', issuer: 'coinbase', isin: 'US' + i, paused: [] })), raw: [], held: new Map(), co: [], window: null }
  // a held record (raw, not trusted), an Ondo record under another symbol with the same ISIN, a co-issuer record held
  const heldRec = { address: hex(900, 'b2'), symbol: 'T3c', issuer: 'coinbase', isin: 'US3', paused: [] }
  base.raw = [...base.trusted, heldRec]; base.held = new Map([[heldRec.address, { reason: 'newly_listed' }]])
  const rh = { trusted: T.slice(0, 30).map((t, i) => ({ address: hex(i, 'cc'), symbol: t, issuer: 'robinhood', isin: 'US' + i, paused: [] })), raw: [], held: new Map(),
    co: [{ issuer: 'ondo', records: [{ address: hex(1, 'dd'), symbol: 'OTHER1on', isin: 'US1' }, { address: hex(2, 'dd'), symbol: 'T2on', isin: 'US2' }] }],
    coHeld: new Map([[hex(5, 'dd'), { issuer: 'ondo', reason: 'newly_listed', record: { address: hex(5, 'dd'), symbol: 'T5on', isin: 'US5' } }]]), window: null }
  const imp = { base: [{ address: hex(1, 'ee'), ticker: 'T1', registry_address: hex(1, 'b2'), first_seen_at: '2026-12-01T00:00:00Z' }, { address: hex(2, 'ee'), ticker: 'ZZZ', registry_address: hex(4, 'b2') }], robinhood: null }
  const chains = { base, robinhood: rh }
  const slice = sliceByTicker(chains, imp, tickerOf)
  const facts = (t, c, i) => { const v = versionsOf({ ticker: t, chains: c, now: NOW, staleS: 1800 }); return JSON.stringify([v, lookalikesOf({ ticker: t, versions: v, impostors: i })]) }
  const differ = [...T, 'OTHER1', 'NOPE'].filter((t) => { const s = slice(t); return facts(t, chains, imp) !== facts(t, s.chains, s.impostors) })
  check('every ticker: the same versions and look-alikes from its slice as from the whole lists', differ.length === 0, differ.join(' '))
  check('...and the slices hold what makes it hard: a held record, an ISIN from another symbol, a co-issuer hold, a look-alike by registry address', facts('T1', chains, imp).includes('OTHER1on') && facts('T3', chains, imp).includes('held') && facts('T5', chains, imp).includes('T5on') && facts('T4', chains, imp).includes(hex(2, 'ee')))
}

console.log('a ticker that cannot be dated is counted, not silent')
{
  const ok = dateEach(['A', 'B'], (T) => (T === 'A' ? '2026-12-01' : null))
  check('every ticker dated: none undated, no error', ok.undated === 0 && ok.error === null && ok.dates.get('A') === '2026-12-01' && ok.dates.get('B') === null && ok.dates.size === 2)
  const one = dateEach(['A', 'B', 'C'], (T) => { if (T === 'B') throw new TypeError('bad ' + '0x' + 'ab'.repeat(20)); return '2026-12-01' })
  check('one that throws gets no date; the rest keep theirs', one.dates.get('B') === null && one.dates.get('A') === '2026-12-01' && one.dates.get('C') === '2026-12-01')
  check('...and is counted, with the error\'s class, never its message', one.undated === 1 && one.error === 'TypeError', JSON.stringify(one))
  const all = dateEach(['A', 'B', 'C', 'D'], () => { throw new RangeError('x') })
  check('a throw for every ticker is a count of all of them', all.undated === 4 && all.error === 'RangeError' && [...all.dates.values()].every((d) => d === null))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
