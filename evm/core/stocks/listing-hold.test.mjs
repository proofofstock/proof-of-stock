// evm/core/stocks/listing-hold.test.mjs: the new-listing hold's rule (listing-hold.mjs), the archive's timeline it
// reads (history.mjs listingTimeline) and the chain check's rule and nodes (listing-chain-check.mjs). Pure where the
// modules are; the chain check is run against fake nodes.
//
// Run: node evm/core/stocks/listing-hold.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { holdOf, newListingHoldMs, burstHoldMs, listGrowthMax, burstOf, burstsOfTimeline, heldError, CHAIN_CHECK_FROM, NEW_LISTING_HOLD_H, BURST_HOLD_H, LIST_GROWTH_MAX, HOLD_REASONS, WAITING_REASONS, CONTRADICTED_REASON, chainCheckEvidence } from './listing-hold.mjs'
import { listingTimeline } from './history.mjs'
import { checkListingOnChain, createdByIssuer, creationRecordOk, oldEnough, WHY_CODES, NODE_ERROR_CODES, DEPLOYERS, LISTING_PATTERNS, LISTING_CHECK_RPCS } from './listing-chain-check.mjs'
import { MIRRORS } from '../../../scripts/stocks/issuer-mirror.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const H = 3600e3
const NOW = Date.parse('2026-12-12T12:00:00Z')
const A = '0x' + 'ab'.repeat(20)
const base = { now: NOW, holdMs: 6 * H, needsChainCheck: true }
const confirmed = { status: 'confirmed', at: '2026-12-12T07:00:00Z', operators: ['publicnode.com', 'pocket.network'] }

console.log('the window')
{
  check('the default window is six hours', newListingHoldMs({}) === 6 * H && NEW_LISTING_HOLD_H === 6)
  check('STP_NEW_LISTING_HOLD_H sets it in hours, decimals allowed', newListingHoldMs({ STP_NEW_LISTING_HOLD_H: '12' }) === 12 * H && newListingHoldMs({ STP_NEW_LISTING_HOLD_H: '0.5' }) === 0.5 * H)
  check('a typo never turns the hold off: zero, negative, a word, a month give the default', ['0', '-3', 'off', '', '720', '1e3', '6h'].every((v) => newListingHoldMs({ STP_NEW_LISTING_HOLD_H: v }) === 6 * H))
  const fresh = holdOf({ ...base, firstListedAt: NOW - H })
  check('first seen an hour ago: newly_listed, with listed_since and hold_until', fresh && fresh.reason === 'newly_listed' && fresh.listed_since === new Date(NOW - H).toISOString() && fresh.hold_until === new Date(NOW + 5 * H).toISOString(), JSON.stringify(fresh))
  check('...even when the chain already confirmed it: the window holds anyway', holdOf({ ...base, firstListedAt: NOW - H, chainCheck: confirmed })?.reason === 'newly_listed')
  check('one millisecond before the end: still held', holdOf({ ...base, firstListedAt: NOW - 6 * H + 1, chainCheck: confirmed })?.reason === 'newly_listed')
  check('at the end, confirmed on chain: not held', holdOf({ ...base, firstListedAt: NOW - 6 * H, chainCheck: confirmed }) === null)
  check('an unknown first-seen time is held as new, never listed', holdOf({ ...base, firstListedAt: null })?.reason === 'newly_listed')
  // Outside review 12.12: 0 is no time. A caller's `?? 0` must never read as a 1970 listing, old and listed.
  const zero = holdOf({ ...base, firstListedAt: 0 }), zeroCo = holdOf({ ...base, needsChainCheck: false, firstListedAt: 0 })
  check('time 0 without baselineUnverified is no time: held newly_listed with no hold_until, never listed (chain-checked or not)', zero?.reason === 'newly_listed' && zero.hold_until === null && zeroCo?.reason === 'newly_listed' && zeroCo.hold_until === null, JSON.stringify([zero, zeroCo]))
  check('...and a negative time too', holdOf({ ...base, needsChainCheck: false, firstListedAt: -1 })?.reason === 'newly_listed')
  check('...while 0 with baselineUnverified, confirmed and created on chain long ago, is listed', holdOf({ ...base, firstListedAt: 0, baselineUnverified: true, chainCheck: { ...confirmed, created_at: new Date(NOW - 30 * 24 * H).toISOString() } }) === null)
  // A window that is not a number of ms above zero (left out, hours, NaN) holds, never lists at once (outside review, 12.12).
  check('holdMs left out, NaN, zero or negative: held, never listed at once', [undefined, NaN, 0, -1].every((holdMs) => holdOf({ ...base, needsChainCheck: false, firstListedAt: NOW - 60e3, holdMs })?.reason === 'newly_listed'))
  check('listed before CHAIN_CHECK_FROM and past the window: not held, no check asked', holdOf({ ...base, now: CHAIN_CHECK_FROM + 30 * H, firstListedAt: CHAIN_CHECK_FROM - H }) === null)
}

console.log('the chain check')
{
  const past = NOW - 7 * H
  check('past the window with no check yet: chain_unconfirmed (pending)', holdOf({ ...base, firstListedAt: past })?.reason === 'chain_unconfirmed' && holdOf({ ...base, firstListedAt: past }).evidence.chain_check.status === 'pending')
  check('past the window with a failed check: chain_unconfirmed', holdOf({ ...base, firstListedAt: past, chainCheck: { status: 'failed', why: 'x' } })?.reason === 'chain_unconfirmed')
  check('a check two operators contradicted is factory_conflict at once (the chain contradicts the list, never a wait), inside the window too', holdOf({ ...base, firstListedAt: NOW - H, chainCheck: { status: 'mismatch', why: 'not_from_deployer', operators: ['one.com', 'two.com'] } })?.reason === 'factory_conflict' && CONTRADICTED_REASON === 'factory_conflict' && !HOLD_REASONS.includes('factory_conflict') && !WAITING_REASONS.includes('factory_conflict'))
  check('...a mismatch of one operator (or none named) is no contradiction, but still held: chain_unconfirmed', holdOf({ ...base, firstListedAt: NOW - H, chainCheck: { status: 'mismatch', why: 'x', operators: ['one.com'] } })?.reason === 'chain_unconfirmed' && holdOf({ ...base, firstListedAt: NOW - 2 * H, chainCheck: { status: 'mismatch', operators: ['one.com', 'https://two.com/key'] } })?.reason === 'chain_unconfirmed')
  // The evidence carries only our codes, operator domains and ISO times (outside review, 15.12: a node URL with its key).
  const dirty = holdOf({ ...base, firstListedAt: NOW - H, chainCheck: { status: 'failed', why: 'https://rpc.example/KEY1', at: '<b>KEY2', created_at: 'KEY3', operators: ['https://x.example/KEY4', 'one.com'], node_errors: [{ operator: 'https://y.example/KEY5', code: 'ECONNREFUSED https://z.example/KEY6' }, { operator: 'two.com', code: 'rpc_error' }], extra: 'KEY7' } })
  const ev = JSON.stringify(dirty)
  check('a check\'s text is never copied into evidence: no URL, no key, only closed codes and domains', !/KEY|https?:|example/.test(ev) && dirty.evidence.chain_check.why === 'check_error' && dirty.evidence.chain_check.operators.join() === 'one.com' && dirty.evidence.chain_check.node_errors.map((x) => x.code).join() === 'node_error,rpc_error' && dirty.evidence.chain_check.at === null, ev)
  check('...chainCheckEvidence keeps a clean check whole', JSON.stringify(chainCheckEvidence({ status: 'confirmed', at: '2026-12-12T00:00:00.000Z', operators: ['one.com', 'two.com'], why: null, created_at: '2026-12-11T00:00:00.000Z' })) === JSON.stringify({ status: 'confirmed', at: '2026-12-12T00:00:00.000Z', operators: ['one.com', 'two.com'], why: null, created_at: '2026-12-11T00:00:00.000Z' }))
  check('an issuer with no chain pattern (co-issuers) waits the window only', holdOf({ ...base, needsChainCheck: false, firstListedAt: past }) === null)
}

console.log('bursts')
{
  check('the growth caps per issuer, and STP_LIST_GROWTH_MAX for all', listGrowthMax('coinbase', {}) === LIST_GROWTH_MAX.coinbase && listGrowthMax('robinhood', {}) === LIST_GROWTH_MAX.robinhood && listGrowthMax('dinari', { STP_LIST_GROWTH_MAX: '7' }) === 7 && listGrowthMax('ondo', { STP_LIST_GROWTH_MAX: '0' }) === LIST_GROWTH_MAX.ondo && listGrowthMax('nobody', {}) === 20)
  // The numbers themselves (outside review, 15.12): comparing the function with its own table could not go red when a cap moved.
  check('the caps are pinned: Coinbase 50, Robinhood, Ondo, Dinari and xStocks 20, any other issuer 20', listGrowthMax('coinbase', {}) === 50 && listGrowthMax('robinhood', {}) === 20 && listGrowthMax('ondo', {}) === 20 && listGrowthMax('dinari', {}) === 20 && listGrowthMax('xstocks', {}) === 20 && listGrowthMax('nobody', {}) === 20 && JSON.stringify(LIST_GROWTH_MAX) === '{"coinbase":50,"robinhood":20,"ondo":20,"dinari":20,"xstocks":20}')
  check('an inherited key is no issuer: constructor, toString and __proto__ get the fallback cap, a number', ['constructor', 'toString', '__proto__', 'hasOwnProperty'].every((k) => listGrowthMax(k, {}) === 20))
  check('the burst hold is 24 hours by default, set by STP_LIST_BURST_HOLD_H, never shorter than the window', burstHoldMs({}) === 24 * H && BURST_HOLD_H === 24 && burstHoldMs({ STP_LIST_BURST_HOLD_H: '48' }) === 48 * H && burstHoldMs({ STP_LIST_BURST_HOLD_H: '2' }) === 6 * H && burstHoldMs({ STP_LIST_BURST_HOLD_H: 'off' }) === 24 * H)
  const many = Array.from({ length: 21 }, (_, i) => '0x' + i.toString(16).padStart(40, '0'))
  check('more than the cap in one read, with a baseline: every one of them is a burst', burstOf(many, 20, true).length === 21)
  check('at the cap: no burst', burstOf(many.slice(0, 20), 20, true).length === 0)
  check('no baseline: no burst, whatever the size', burstOf(many, 20, false).length === 0)
  const later = Array.from({ length: 24 }, (_, i) => '0x' + (100 + i).toString(16).padStart(40, '0'))
  const tl = [{ at: 1, addresses: many }, { at: 2, addresses: later.slice(0, 3) }, { at: 3, addresses: later.slice(3) }]
  const b = burstsOfTimeline(tl, 20)
  check('the archive\'s bursts: never its first list, every later list past the cap', b.size === 21 && b.get(later[3]) === 3 && !b.has(many[0]) && !b.has(later[0]))
  const burst = holdOf({ ...base, firstListedAt: NOW - 20 * H, burstAt: NOW - 20 * H, chainCheck: confirmed })
  check('a burst is held for its longer hold, past the 6-hour window, with when it came and when it ends', burst?.reason === 'listing_burst' && burst.evidence.burst_at === new Date(NOW - 20 * H).toISOString() && burst.hold_until === new Date(NOW + 4 * H).toISOString(), JSON.stringify(burst))
  check('...then, with nobody releasing it, the chain check decides like any new listing', holdOf({ ...base, firstListedAt: NOW - 25 * H, burstAt: NOW - 25 * H }) ?.reason === 'chain_unconfirmed' && holdOf({ ...base, firstListedAt: NOW - 25 * H, burstAt: NOW - 25 * H, chainCheck: confirmed }) === null)
  check('...a burst listed before CHAIN_CHECK_FROM is checked on chain all the same', holdOf({ ...base, now: CHAIN_CHECK_FROM + 30 * H, firstListedAt: CHAIN_CHECK_FROM - H, burstAt: CHAIN_CHECK_FROM - H })?.reason === 'chain_unconfirmed')
  check('...and a co-issuer burst (no chain check) is free after its longer hold', holdOf({ ...base, needsChainCheck: false, firstListedAt: NOW - 25 * H, burstAt: NOW - 25 * H }) === null && holdOf({ ...base, needsChainCheck: false, firstListedAt: NOW - 23 * H, burstAt: NOW - 23 * H })?.reason === 'listing_burst')
  check('a contradicted check inside a burst says so at once', holdOf({ ...base, firstListedAt: NOW - H, burstAt: NOW - H, chainCheck: { status: 'mismatch', why: 'no_code', operators: ['one.com', 'two.com'] } })?.reason === 'factory_conflict')
  check('a burst whose time is not a time is still a burst, held with no end (never dropped to the short window)', ['2026-12-01', NaN, -1, 9e15].every((b) => holdOf({ ...base, firstListedAt: NOW - 30 * H, burstAt: b })?.reason === 'listing_burst'))
  check('...and a burst hold that is no number holds too', holdOf({ ...base, firstListedAt: NOW - 30 * H, burstAt: NOW - 30 * H, burstMs: NaN })?.reason === 'newly_listed')
}

console.log('the words')
{
  check('every hold reason has its own sentence, none says listed or not listed', HOLD_REASONS.every((r) => /^no verdict/.test(heldError(r)) && heldError(r) !== heldError('factory_conflict') && !/\bnot listed\b/.test(heldError(r))))
  check('a new listing only waits: it is no conflict', WAITING_REASONS.includes('newly_listed') && !WAITING_REASONS.includes('listing_burst') && !WAITING_REASONS.includes('chain_unconfirmed'))
}

console.log('every doubt holds (review 11.12)')
{
  const T = CHAIN_CHECK_FROM - 30 * 24 * H // long before the chain check began: an old listing
  const ok2 = (at) => ({ status: 'confirmed', at: new Date(at).toISOString(), operators: ['one.com', 'two.com'], created_at: new Date(T).toISOString() })
  check('an undefined first-seen time is held', holdOf({ ...base, firstListedAt: undefined })?.reason === 'newly_listed')
  check('a clock that is not a number holds, even an old listing', holdOf({ ...base, firstListedAt: T, now: NaN })?.reason === 'newly_listed' && holdOf({ ...base, firstListedAt: T, now: undefined })?.reason === 'newly_listed')
  check('a recorded mismatch holds even an old listing that needs no check', holdOf({ ...base, firstListedAt: T, needsChainCheck: false, chainCheck: { status: 'mismatch', operators: ['one.com'] } })?.reason === 'chain_unconfirmed')
  const later = { ...base, firstListedAt: NOW - 7 * H }
  check('a confirmation from one operator, or one operator twice, does not release', holdOf({ ...later, chainCheck: { ...ok2(NOW - H), operators: ['one.com'] } })?.reason === 'chain_unconfirmed' && holdOf({ ...later, chainCheck: { ...ok2(NOW - H), operators: ['one.com', 'one.com'] } })?.reason === 'chain_unconfirmed' && holdOf({ ...later, chainCheck: ok2(NOW - H) }) === null)
  check('a confirmation older than the (re-)listing does not release it: it is asked again', holdOf({ ...later, chainCheck: ok2(NOW - 8 * H) })?.reason === 'chain_unconfirmed')
  // A list read first on a host with no archive and nothing kept: no age from the list, so the chain decides.
  const unv = { ...base, firstListedAt: 0, baselineUnverified: true }
  check('no baseline: an issuer address unconfirmed on chain has no verdict', holdOf(unv)?.reason === 'chain_unconfirmed' && holdOf({ ...unv, chainCheck: { status: 'failed' } })?.reason === 'chain_unconfirmed')
  check('...confirmed, created on chain long ago: listed', holdOf({ ...unv, chainCheck: ok2(NOW - H) }) === null)
  const young = { ...ok2(NOW - H), created_at: new Date(NOW - 2 * H).toISOString() }
  check('...confirmed but created on chain within the window: newly_listed until the window from its creation ends', holdOf({ ...unv, chainCheck: young })?.reason === 'newly_listed' && holdOf({ ...unv, chainCheck: young }).hold_until === new Date(NOW + 4 * H).toISOString())
  check('...confirmed with no creation time: no verdict', holdOf({ ...unv, chainCheck: { ...ok2(NOW - H), created_at: undefined } })?.reason === 'chain_unconfirmed')
  check('...and an issuer with no chain check, unvouched, is held', holdOf({ ...unv, needsChainCheck: false })?.reason === 'newly_listed')
  const co = { ...base, needsChainCheck: false, baselineUnverified: true, firstListedAt: NOW - 2 * H }
  check('a co-issuer read with no baseline waits 6h from that read, with a real hold_until', holdOf(co)?.reason === 'newly_listed' && holdOf(co).hold_until === new Date(NOW + 4 * H).toISOString(), JSON.stringify(holdOf(co)))
  check('...and is listed once the 6h from that read have passed', holdOf({ ...co, firstListedAt: NOW - 7 * H }) === null)
}

console.log('the archive\'s timeline (history.mjs listingTimeline)')
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'listing-tl-'))
  const dir = path.join(tmp, 'stock-peg', 'history')
  fs.mkdirSync(dir, { recursive: true })
  const row = (at, addrs) => JSON.stringify({ fetched_at: at, body: addrs.map((address) => ({ address })) })
  const X = (n) => '0x' + n.toString(16).padStart(40, '0')
  fs.writeFileSync(path.join(dir, 'registry-2026-12-01.jsonl'), [row('2026-12-01T00:00:00Z', [X(1), X(2)]), row('2026-12-01T01:00:00Z', [X(1)]), row('2026-12-01T02:00:00Z', [X(1), X(2), X(3)])].join('\n') + '\n')
  const t = listingTimeline(tmp)
  check('a removed address added back is new again: its time is the re-add, not its first list (review 11.12)', t.firstSeen.get(X(1)) === Date.parse('2026-12-01T00:00:00Z') && t.firstSeen.get(X(2)) === Date.parse('2026-12-01T02:00:00Z') && t.firstSeen.get(X(3)) === Date.parse('2026-12-01T02:00:00Z'))
  check('a batch per list that added anything (a re-add counts), the first list always first; the newest list is present', t.batches.length === 2 && t.batches[0].addresses.length === 2 && t.batches[1].addresses.sort().join() === [X(2), X(3)].join() && t.rows === 3 && [...(t.present || [])].sort().join() === [X(1), X(2), X(3)].join())
  check('no archive (no directory): no rows, no baseline, nothing present', listingTimeline(path.join(tmp, 'none')).rows === 0 && listingTimeline(path.join(tmp, 'none')).present === null)
  // Files read in time order whatever order they come in: a later day named so it sorts first is still later.
  const d2 = path.join(tmp, 'b', 'stock-peg', 'history')
  fs.mkdirSync(d2, { recursive: true })
  fs.writeFileSync(path.join(d2, 'registry-2026-12-01.jsonl'), row('2026-12-05T00:00:00Z', [X(1), X(2)]) + '\n')
  fs.writeFileSync(path.join(d2, 'registry-2026-12-02.jsonl'), row('2026-12-02T00:00:00Z', [X(1)]) + '\n')
  const t2 = listingTimeline(path.join(tmp, 'b'))
  check('lists are put in time order, not file order: the later list added X2', t2.firstSeen.get(X(2)) === Date.parse('2026-12-05T00:00:00Z') && t2.batches[0].at === Date.parse('2026-12-02T00:00:00Z'), JSON.stringify([...t2.firstSeen]))
  // A torn last line of the newest file is a write in progress: left for the next read.
  fs.appendFileSync(path.join(d2, 'registry-2026-12-02.jsonl'), '{"fetched_at":"2026-12-06T00:00:00Z","body":[{"addr')
  let tornRows = null
  try { tornRows = listingTimeline(path.join(tmp, 'b')).rows } catch (_) {}
  check('a torn last line of the newest file is skipped, the rest read', tornRows === 2)
  // A whole line that is not a list throws: the caller holds and reads again, never lists on half an archive.
  const throws = (f) => { try { f(); return false } catch (_) { return true } }
  const d3 = path.join(tmp, 'c', 'stock-peg', 'history')
  fs.mkdirSync(d3, { recursive: true })
  fs.writeFileSync(path.join(d3, 'registry-2026-12-01.jsonl'), row('2026-12-01T00:00:00Z', [X(1)]) + '\n{"torn\n' + row('2026-12-01T02:00:00Z', [X(1)]) + '\n')
  let healed = null
  try { healed = listingTimeline(path.join(tmp, 'c')) } catch (_) {}
  check('a torn line followed by a whole one heals (outside review, 15.12): left out, counted, the rest read', healed && healed.rows === 2 && healed.torn === 1 && healed.firstSeen.get(X(1)) === Date.parse('2026-12-01T00:00:00Z'), JSON.stringify(healed && { rows: healed.rows, torn: healed.torn }))
  // An older writer glued a whole row onto a torn one: the row is read from where it starts.
  const srow = (at, addrs) => JSON.stringify({ _schema_version: '1.0', fetched_at: at, body: addrs.map((address) => ({ address })) })
  fs.writeFileSync(path.join(d3, 'registry-2026-12-01.jsonl'), srow('2026-12-01T00:00:00Z', [X(1)]) + '\n{"_schema_version":"1.0","fetched_at":"2026-12-01T01:00:00Z","bo' + srow('2026-12-01T02:00:00Z', [X(1), X(2)]) + '\n')
  let glued = null
  try { glued = listingTimeline(path.join(tmp, 'c')) } catch (_) {}
  check('...a whole row glued onto a torn one is read from its start', glued && glued.rows === 2 && glued.firstSeen.get(X(2)) === Date.parse('2026-12-01T02:00:00Z'), JSON.stringify(glued && { rows: glued.rows }))
  // A short list is no mass removal (outside review, 15.12): a drop of more than dropMax that the next list takes back is a
  // failed read, and the addresses it dropped keep their first time; a drop the next list confirms is taken.
  const many = (n, from = 1) => Array.from({ length: n }, (_, i) => X(from + i))
  const d4 = path.join(tmp, 'd', 'stock-peg', 'history')
  fs.mkdirSync(d4, { recursive: true })
  fs.writeFileSync(path.join(d4, 'registry-2026-12-01.jsonl'), [row('2026-12-01T00:00:00Z', many(30)), row('2026-12-01T01:00:00Z', many(2)), row('2026-12-01T02:00:00Z', many(31))].join('\n') + '\n')
  const sh = listingTimeline(path.join(tmp, 'd'), { dropMax: 20 })
  check('an empty-ish read between two whole ones: a failed read, nothing re-listed, no burst', sh.shrinks === 1 && sh.firstSeen.get(X(5)) === Date.parse('2026-12-01T00:00:00Z') && sh.batches.length === 2 && sh.batches[1].addresses.join() === X(31), JSON.stringify({ shrinks: sh.shrinks, b: sh.batches.map((b) => b.addresses.length) }))
  check('...the same archive with no bound takes it as removals and re-listings (the control)', listingTimeline(path.join(tmp, 'd')).firstSeen.get(X(5)) === Date.parse('2026-12-01T02:00:00Z'))
  fs.writeFileSync(path.join(d4, 'registry-2026-12-01.jsonl'), [row('2026-12-01T00:00:00Z', many(30)), row('2026-12-01T01:00:00Z', many(2)), row('2026-12-01T02:00:00Z', many(3))].join('\n') + '\n')
  const real = listingTimeline(path.join(tmp, 'd'), { dropMax: 20 })
  check('...a drop the next list confirms is taken: a real delisting', real.shrinks === 0 && [...real.present].length === 3 && real.firstSeen.get(X(3)) === Date.parse('2026-12-01T02:00:00Z'), JSON.stringify({ shrinks: real.shrinks }))
  fs.writeFileSync(path.join(d4, 'registry-2026-12-01.jsonl'), [row('2026-12-01T00:00:00Z', many(30)), row('2026-12-01T01:00:00Z', [])].join('\n') + '\n')
  const last = listingTimeline(path.join(tmp, 'd'), { dropMax: 20 })
  check('...a drop in the newest list waits (nothing after it confirms): the list before it stays present', last.shrinks === 1 && last.present.size === 30 && last.presentAt === Date.parse('2026-12-01T00:00:00Z'))
  // Read once per change: a caller that changes its copy changes nobody else's.
  const m1 = listingTimeline(path.join(tmp, 'd'), { dropMax: 20 })
  m1.firstSeen.clear(); m1.present.clear()
  const m2 = listingTimeline(path.join(tmp, 'd'), { dropMax: 20 })
  check('the timeline is read once per change of the archive, and each caller gets its own copy', m2.firstSeen.size === 30 && m2.present.size === 30)
  fs.writeFileSync(path.join(d3, 'registry-2026-12-01.jsonl'), row('not a time', [X(1)]) + '\n')
  check('a list whose fetched_at does not parse throws', throws(() => listingTimeline(path.join(tmp, 'c'))))
  fs.writeFileSync(path.join(d3, 'registry-2026-12-01.jsonl'), JSON.stringify({ body: [{ address: X(1) }] }) + '\n')
  check('a list with no fetched_at throws', throws(() => listingTimeline(path.join(tmp, 'c'))))
  fs.writeFileSync(path.join(d3, 'registry-2026-12-01.jsonl'), JSON.stringify({ fetched_at: '2026-12-01T00:00:00Z', records: [{ address: X(1) }] }) + '\n')
  check('a list with no body throws', throws(() => listingTimeline(path.join(tmp, 'c'))))
  fs.rmSync(tmp, { recursive: true, force: true })
}

// One creation on Base as the factory mirror records it, and the transaction and receipt a node gives for it.
const BH = '0x' + 'b1'.repeat(32), TX = '0x' + 'c2'.repeat(32)
const creation = { address: A, block: 16, block_hash: BH, tx: TX, log_index: 2 }
const word = (h) => String(h).replace(/^0x/, '').padStart(64, '0')
const creationLog = (address = A) => ({ address: MIRRORS.base.factory, topics: [MIRRORS.base.topic0, '0x' + word(address.slice(2))], data: '0x' + word('a0') + word('c0') + word('0') + word('0') + word('8') + word('0') + word('0'), logIndex: '0x2', blockNumber: '0x10', blockHash: BH, transactionHash: TX })
const goodTx = (o = {}) => ({ hash: TX, from: DEPLOYERS.base[0], to: MIRRORS.base.factory, ...o })
const goodReceipt = (o = {}) => ({ blockHash: BH, transactionHash: TX, blockNumber: '0x10', status: '0x1', logs: [creationLog()], ...o })

console.log('the rule (listing-chain-check.mjs): created by the issuer, not shaped like it')
{
  check('the pins: each chain\'s factory is the mirror\'s, each has one deployer, an account not the factory', ['base', 'robinhood'].every((c) => LISTING_PATTERNS[c].factory === MIRRORS[c].factory && DEPLOYERS[c].length === 1 && /^0x[0-9a-f]{40}$/.test(DEPLOYERS[c][0]) && DEPLOYERS[c][0] !== MIRRORS[c].factory))
  check('the issuer\'s deployer, straight to the factory, its log for this address: created by the issuer', createdByIssuer('base', creation, goodTx(), goodReceipt()).ok)
  check('sent by anyone else: not the issuer, said as our own code, the sender not repeated', createdByIssuer('base', creation, goodTx({ from: '0x' + '11'.repeat(20) }), goodReceipt()).why === 'not_from_deployer')
  check('sent to another contract (a wrapper calling the factory): not the issuer\'s', !createdByIssuer('base', creation, goodTx({ to: '0x' + '22'.repeat(20) }), goodReceipt()).ok)
  check('a failed transaction, another block, a log for another address, no log: not the issuer\'s', !createdByIssuer('base', creation, goodTx(), goodReceipt({ status: '0x0' })).ok && !createdByIssuer('base', creation, goodTx(), goodReceipt({ blockHash: '0x' + 'ee'.repeat(32) })).ok && !createdByIssuer('base', creation, goodTx(), goodReceipt({ logs: [creationLog('0x' + '33'.repeat(20))] })).ok && !createdByIssuer('base', creation, goodTx(), goodReceipt({ logs: [] })).ok)
  check('another transaction answered: not the issuer\'s', !createdByIssuer('base', creation, goodTx({ hash: '0x' + 'dd'.repeat(32) }), goodReceipt()).ok)
  check('a creation record without its evidence is no record', creationRecordOk(creation, A) && !creationRecordOk({ ...creation, tx: null }, A) && !creationRecordOk(creation, '0x' + '44'.repeat(20)) && !creationRecordOk(null, A))
  check('the nodes: free ones first, the issuer\'s own last, on both chains', LISTING_CHECK_RPCS.base[LISTING_CHECK_RPCS.base.length - 1].includes('mainnet.base.org') && LISTING_CHECK_RPCS.robinhood[LISTING_CHECK_RPCS.robinhood.length - 1].includes('robinhood.com') && new Set(LISTING_CHECK_RPCS.robinhood.map((u) => new URL(u).hostname.split('.').slice(-2).join('.'))).size === 3)
}

console.log('a creation read at the latest state must be old enough, checked by the check itself')
{
  const blk = (sec) => ({ number: '0x1', timestamp: '0x' + sec.toString(16) })
  check('an hour between the creation block and the head and the head: old enough; a minute short of it, or no timestamp: not', oldEnough(3600e3, blk(10_000 + 3600), blk(10_000)) && !oldEnough(3600e3, blk(10_000 + 3540), blk(10_000)) && !oldEnough(3600e3, { number: '0x1' }, blk(10_000)) && !oldEnough(3600e3, blk(10_000), null))
  check('Robinhood Chain, read at latest, needs its hour; Base, read at finalized, needs none', LISTING_PATTERNS.robinhood.state === 'latest' && LISTING_PATTERNS.robinhood.minAgeMs >= 3600e3 && LISTING_PATTERNS.base.state === 'finalized')
}

console.log('the check against nodes')
{
  // A fake node per URL: its chain id, finalized block, the transaction, its receipt and the code at the address.
  const node = ({ chain = '0x2105', fin = '0x20', fail = false, tx = goodTx(), receipt = goodReceipt(), code = '0xef', head = null, made = { number: '0x10', timestamp: '0x' + (NOW / 1000 - 86400).toString(16) } } = {}) => ({ chain, fin, fail, tx, receipt, code, head, made })
  const fetchOf = (nodes, calls = []) => async (url, init) => {
    const n = nodes[url]
    const body = JSON.parse(init.body)
    calls.push([url, body.method])
    if (!n || n.fail) return { ok: false, status: 502, json: async () => ({}) }
    const result = { eth_chainId: n.chain, eth_getBlockByNumber: body.params[0] === 'latest' ? n.head : body.params[0] === 'finalized' ? { number: n.fin } : n.made, eth_blockNumber: n.fin, eth_getTransactionByHash: n.tx, eth_getTransactionReceipt: n.receipt, eth_getCode: n.code }[body.method] ?? null
    return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: body.id, result }) }
  }
  const U = (h) => `https://${h}/secret-key-123`
  const now = () => NOW
  const run = (nodes, urls, o = {}) => checkListingOnChain(fetchOf(nodes), { chain: 'base', address: A, creation, rpcUrls: urls.map(U), now, ...o })
  let r = await run({ [U('a.one.com')]: node(), [U('b.two.com')]: node() }, ['a.one.com', 'b.two.com'])
  check('two operators show the issuer creating it: confirmed, naming both', r.status === 'confirmed' && r.operators.join() === 'one.com,two.com' && r.block === 32, JSON.stringify(r))
  check('...with when the token was created on chain, from its block', r.created_at === new Date(NOW - 86400e3).toISOString(), JSON.stringify(r))
  r = await run({ [U('a.one.com')]: node({ made: { number: '0x10' } }), [U('b.two.com')]: node(), [U('c.three.com')]: node() }, ['a.one.com', 'b.two.com', 'c.three.com'])
  check('a node with no time for the creation block cannot say: the next two confirm', r.status === 'confirmed' && r.operators.join() === 'two.com,three.com', JSON.stringify(r))
  r = await run({ [U('a.one.com')]: node(), [U('b.one.com')]: node() }, ['a.one.com', 'b.one.com'])
  check('two hosts of one operator are one vote: failed', r.status === 'failed' && r.operators.join() === 'one.com', JSON.stringify(r))
  r = await run({ [U('a.one.com')]: node({ tx: goodTx({ from: '0x' + '11'.repeat(20) }) }), [U('b.two.com')]: node(), [U('c.three.com')]: node() }, ['a.one.com', 'b.two.com', 'c.three.com'])
  check('one node showing another sender is one word (outside review, 15.12): two other operators confirm', r.status === 'confirmed' && r.operators.join() === 'two.com,three.com', JSON.stringify(r))
  r = await run({ [U('a.one.com')]: node({ tx: goodTx({ from: '0x' + '11'.repeat(20) }) }), [U('b.two.com')]: node({ tx: goodTx({ from: '0x' + '11'.repeat(20) }) }), [U('c.three.com')]: node() }, ['a.one.com', 'b.two.com', 'c.three.com'])
  check('two operators showing another sender: mismatch, naming both', r.status === 'mismatch' && r.operators.join() === 'one.com,two.com' && r.why === 'not_from_deployer', JSON.stringify(r))
  r = await run({ [U('a.one.com')]: node({ code: '0x' }), [U('b.two.com')]: node({ code: '0x' }), [U('c.three.com')]: node() }, ['a.one.com', 'b.two.com', 'c.three.com'])
  check('created by the issuer but no code there now, on two operators: mismatch', r.status === 'mismatch' && r.why === 'no_code', JSON.stringify(r))
  r = await run({ [U('a.one.com')]: node({ receipt: goodReceipt({ logs: [] }) }), [U('b.two.com')]: node({ fail: true }) }, ['a.one.com', 'b.two.com'])
  check('one flaky node with an empty receipt, the other down: failed (one_node_mismatch), never mismatch', r.status === 'failed' && r.why === 'one_node_mismatch', JSON.stringify(r))
  r = await run({ [U('a.one.com')]: node({ code: '0x' }), [U('b.two.com')]: node() }, ['a.one.com', 'b.two.com'])
  check('one node 0x against one that confirms: failed (nodes_disagree), still held', r.status === 'failed' && r.why === 'nodes_disagree', JSON.stringify(r))
  r = await run({ [U('a.one.com')]: node(), [U('b.two.com')]: node() }, ['a.one.com', 'b.two.com'], { address: A.toUpperCase().replace('0X', '0x'), creation: { ...creation, address: A.toUpperCase().replace('0X', '0x'), tx: TX.toUpperCase().replace('0X', '0x') } })
  check('a checksummed address and record are the same creation: confirmed', r.status === 'confirmed', JSON.stringify(r))
  r = await run({ [U('a.one.com')]: node({ fin: '0x8' }), [U('b.two.com')]: node({ fail: true }), [U('c.three.com')]: node({ chain: '0x1' }), [U('d.four.com')]: node(), [U('e.five.com')]: node() }, ['a.one.com', 'b.two.com', 'c.three.com', 'd.four.com', 'e.five.com'])
  check('not final on a node yet, a node down, a node on another chain: each passes to the next; two others confirm', r.status === 'confirmed' && r.operators.join() === 'four.com,five.com', JSON.stringify(r))
  r = await run({ [U('a.one.com')]: node({ fail: true }), [U('b.two.com')]: node() }, ['a.one.com', 'b.two.com'])
  check('one node alone confirms nothing: failed, and the reason names no URL or key', r.status === 'failed' && !/secret-key|https?:/.test(JSON.stringify(r)), JSON.stringify(r))
  // A fetch that throws its own text (a client error, a proxy's page): a code of ours, never the text.
  const thrower = async () => { throw new Error('<script>steal()</script> at https://x.example/key') }
  r = await checkListingOnChain(thrower, { chain: 'base', address: A, creation, rpcUrls: ['a.one.com', 'b.two.com'].map(U), now })
  check('a fetch that throws its own text: node_error, and the text is not kept', r.status === 'failed' && r.node_errors.length === 2 && r.node_errors.every((x) => x.code === 'node_error') && !/script|steal|example/.test(JSON.stringify(r)), JSON.stringify(r))
  // A node's own words never reach the answer: an error message, a chain id, anything it sends is a code of ours.
  const evil = async (url, init) => { const b = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: b.id, error: { code: -1, message: '<img src=x onerror=alert(1)> TSLA xStock' } }) } }
  r = await checkListingOnChain(evil, { chain: 'base', address: A, creation, rpcUrls: ['a.one.com', 'b.two.com'].map(U), now })
  const said = JSON.stringify(r)
  check('the error text of a node is never in the answer: only our codes (why, node_errors)', r.why === 'not_two_operators' && r.node_errors.every((x) => x.code === 'rpc_error') && !/img|onerror|TSLA|xStock/.test(said), said)
  check('every why and node error code is from the published sets', [...WHY_CODES, ...NODE_ERROR_CODES].every((c) => /^[a-z_]+$/.test(c)) && WHY_CODES.has('not_from_deployer') && NODE_ERROR_CODES.has('rpc_error'))
  const calls = []
  r = await checkListingOnChain(fetchOf({ [U('a.one.com')]: node() }, calls), { chain: 'base', address: A, creation: null, rpcUrls: [U('a.one.com')], now })
  check('no recorded creation by the factory: failed, and no node is asked', r.status === 'failed' && r.why === 'no_creation_record' && calls.length === 0, JSON.stringify(r))
  // Robinhood Chain is read at latest: the check itself wants the creation an hour under the head, by block time.
  const ts = (sec) => '0x' + sec.toString(16)
  const rh = (headSec) => node({ chain: '0x1237', head: { number: '0x20', timestamp: ts(headSec) }, made: { number: '0x10', timestamp: ts(1_000_000) } })
  r = await checkListingOnChain(fetchOf({ [U('a.one.com')]: rh(1_000_000 + 600), [U('b.two.com')]: rh(1_000_000 + 600) }), { chain: 'robinhood', address: A, creation, rpcUrls: ['a.one.com', 'b.two.com'].map(U), now })
  check('Robinhood, live: a creation younger than its hour is not read at all, so not confirmed', r.status === 'failed' && r.why === 'not_two_operators' && r.node_errors.every((x) => x.code === 'too_recent'), JSON.stringify(r))
  r = await checkListingOnChain(fetchOf({ [U('a.one.com')]: rh(1_000_000 + 7200), [U('b.two.com')]: rh(1_000_000 + 7200) }), { chain: 'robinhood', address: A, creation, rpcUrls: ['a.one.com', 'b.two.com'].map(U), now })
  check('...past its hour it is read: here a Base creation, so the creator check refuses it', r.status === 'mismatch', JSON.stringify(r))
  // A valid creation and a node that would answer: only the address check can refuse it (outside review, 12.12).
  const asked = []
  r = await checkListingOnChain(fetchOf({ [U('a.one.com')]: node(), [U('b.two.com')]: node() }, asked), { chain: 'base', address: 'nope', creation, rpcUrls: ['a.one.com', 'b.two.com'].map(U), now })
  check('not an address: failed, not_an_address, no node asked', r.status === 'failed' && r.why === 'not_an_address' && asked.length === 0, JSON.stringify([r, asked.length]))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
