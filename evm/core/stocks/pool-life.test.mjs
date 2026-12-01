// evm/core/stocks/pool-life.test.mjs: a pool's life is born, drop, drained, revived, gone, and doubt writes nothing.
// Run: node evm/core/stocks/pool-life.test.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { poolsOf, stepToken, recordPools, readPoolState, isMajor, eventLine, TRACK_FROM_USD, GONE_AFTER_RUNS, DROP_REPEAT_MS, MAJOR_PEAK_USD, EVENTS_PREFIX, CONFIRM_READINGS, HOLD_MS, HOLD_BOUNCED_MS, BOUNCE_MEMORY_MS, POOL_RULE_VERSION } from './pool-life.mjs'
import { THIN_LIQUIDITY_USD } from './passport.mjs'
import { HISTORY_DIR } from './history.mjs'
import { validateV2 } from '../../../schemas/v2/validate.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const T = '0x' + 'a1'.repeat(20), USDC = '0x' + 'cc'.repeat(20), MEME = '0x' + 'dd'.repeat(20)
const P1 = '0x' + '11'.repeat(20), P2 = '0x' + '22'.repeat(20), V4 = '0x' + '44'.repeat(32)
const REF = new Set([USDC])
const T0 = Date.parse('2026-12-01T10:00:00Z'), RUN = 15 * 60e3
const pair = (addr, usd, quote = USDC, dexId = 'uniswap') => ({ pairAddress: addr, dexId, baseToken: { address: T, symbol: 'NVDAc' }, quoteToken: { address: quote, symbol: 'USDC' }, priceUsd: '180', liquidity: { usd } })
const rd = (pools, complete = true) => ({ token: T, symbol: 'NVDAc', pools, complete })
const p = (pool, usd) => ({ pool, dex_id: 'uniswap', liquidity_usd: usd })
// Readings after the first low one until a drop or a drain has held long enough to be written (HOLD_MS, 15 minutes apart).
const H = Math.ceil(HOLD_MS / RUN)
const lows = (k, mk) => Array.from({ length: k }, (_, i) => mk(i))
const steps = (seq, first = false) => {
  let recs = {}, all = []
  seq.forEach((reading, i) => { const r = stepToken(recs, reading, { at: T0 + i * RUN, chainId: 8453, firstArchive: first && i === 0 }); recs = r.recs; all = all.concat(r.events) })
  return { recs, events: all }
}

console.log('poolsOf: every priced pool against a reference asset, at any depth')
{
  const got = poolsOf(T, [pair(P1, 120000), pair(P2, 50), pair(MEME.slice(0, 42), 999999, MEME), pair(V4, 30000), { pairAddress: 'bad', liquidity: { usd: 1 } }], REF)
  check('a shallow pool is kept (it may be a drained one)', got.some((x) => x.pool === P1) && got.some((x) => x.pool === P2))
  check('a pool against a memecoin is not', !got.some((x) => x.liquidity_usd === 999999))
  check('a Uniswap v4 pool id is kept', got.some((x) => x.pool === V4))
  check('a malformed address is not', got.length === 3, JSON.stringify(got))
  check('null pairs give none', poolsOf(T, null, REF).length === 0)
}

console.log('born')
{
  const { events, recs } = steps([rd([p(P1, 5000)]), rd([p(P1, 20000)])])
  check('a pool below the tracking depth is not tracked', events.length === 1 && events[0].event === 'born' && events[0].at === new Date(T0 + RUN).toISOString())
  check('born carries no before and the depth now', events[0].before_usd === null && events[0].after_usd === 20000 && events[0].source === 'observed')
  check('the only pool is the deepest', events[0].token_deepest === true)
  check('the record is alive with its peak', recs[P1].state === 'alive' && recs[P1].peak_usd === 20000)
  const first = steps([rd([p(P1, 20000)])], true)
  check('on the first archive run it is already_live, not a birth we watched', first.events[0].source === 'already_live' && first.recs[P1].born_source === 'already_live')
}

console.log('drop: half the depth within an hour, at most once per 6 hours')
{
  const { events } = steps([rd([p(P1, 100000)]), rd([p(P1, 90000)]), rd([p(P1, 45000)]), ...lows(H, () => rd([p(P1, 44000)])), rd([p(P1, 20000)])])
  const drops = events.filter((e) => e.event === 'drop')
  check('one drop, held for HOLD_MS, from the hour\'s highest before the fall', drops.length === 1 && drops[0].before_usd === 100000 && drops[0].after_usd === 44000 && drops[0].at === new Date(T0 + (2 + H) * RUN).toISOString(), JSON.stringify(drops))
  check('a drop one reading short of the hold is not written yet', steps([rd([p(P1, 100000)]), rd([p(P1, 45000)]), ...lows(H - 1, () => rd([p(P1, 44000)]))]).events.every((e) => e.event !== 'drop'))
  const flick = steps([rd([p(P1, 100000)]), rd([p(P1, 40000)]), rd([p(P1, 100000)]), rd([p(P1, 40000)]), rd([p(P1, 98000)])])
  check('a flicker (back in the next reading) is not a drop', CONFIRM_READINGS === 2 && flick.events.every((e) => e.event !== 'drop'), flick.events.map((e) => e.event).join())
  check('a slow fall over more than an hour is not a drop', steps([rd([p(P1, 100000)]), ...Array.from({ length: 8 }, (_, i) => rd([p(P1, 100000 * Math.pow(0.9, i + 1))]))]).events.filter((e) => e.event === 'drop').length === 0)
  {
    // Runs were missed: the last reading before is 70 minutes old, outside the hour a drop is measured over.
    const first = steps([rd([p(P1, 100000)])]).recs
    const late = stepToken(first, rd([p(P1, 40000)]), { at: T0 + 70 * 60e3, chainId: 8453 })
    let recs2 = late.recs, laterEvents = []
    for (let i = 1; i <= H + 1; i++) { const s = stepToken(recs2, rd([p(P1, 40000)]), { at: T0 + 70 * 60e3 + i * RUN, chainId: 8453 }); recs2 = s.recs; laterEvents = laterEvents.concat(s.events) }
    check('a fall from a reading more than an hour old is not a drop', ![...late.events, ...laterEvents].some((e) => e.event === 'drop'), JSON.stringify(laterEvents))
  }
  let recs = steps([rd([p(P1, 100000)])]).recs
  const seq = (pairs) => { let evs = []; for (const [usd, ms] of pairs) { const r = stepToken(recs, rd([p(P1, usd)]), { at: ms, chainId: 8453 }); recs = r.recs; evs = evs.concat(r.events) } return evs.filter((e) => e.event === 'drop') }
  const run = (usd, from, k) => lows(k, (i) => [usd, from + i * RUN])
  check('the first drop is written', seq(run(40000, T0 + RUN, H + 1)).length === 1)
  check('a second within 6 hours is not', seq([[100000, T0 + (H + 2) * RUN], ...run(30000, T0 + (H + 3) * RUN, H + 1)]).length === 0)
  {
    // The 6-hour gate on its own, with no bounce to lengthen the hold: a drop written an hour ago, then a halving held.
    let r3 = { [P1]: { ...steps([rd([p(P1, 100000)])]).recs[P1], last_drop_at: new Date(T0).toISOString() } }, d3 = []
    for (const [usd, ms] of [[100000, T0 + 3600e3], ...run(30000, T0 + 3600e3 + RUN, H + 1)]) { const s = stepToken(r3, rd([p(P1, usd)]), { at: ms, chainId: 8453 }); r3 = s.recs; d3 = d3.concat(s.events) }
    check('a second within 6 hours is not, even held', d3.every((e) => e.event !== 'drop'), d3.map((e) => e.event).join())
  }
  const S = T0 + DROP_REPEAT_MS + (2 * H + 6) * RUN
  // The pool came back above the first drop's line, so the next one must hold HOLD_BOUNCED_MS.
  check('a written drop the pool came back from makes it one that comes back', typeof recs[P1].bounced_at === 'string')
  const Hb = Math.ceil(HOLD_BOUNCED_MS / RUN)
  check('one after 6 hours is, once it has held the longer hold', seq([[100000, S - RUN], ...run(30000, S, H + 1)]).length === 0 && seq(run(30000, S + (H + 1) * RUN, Hb - H)).length === 1)
}

console.log('drained and revived')
{
  const { events, recs } = steps([rd([p(P1, 80000)]), rd([p(P1, 3000)]), ...lows(H, () => rd([p(P1, 2000)])), rd([p(P1, 60000)])])
  const kinds = events.map((e) => e.event)
  check('born, drained once, revived', JSON.stringify(kinds) === JSON.stringify(['born', 'drained', 'revived']), JSON.stringify(kinds))
  const d = events.find((e) => e.event === 'drained')
  check('drained, held for HOLD_MS, says from what to what, and the peak', d && d.before_usd === 80000 && d.after_usd === 2000 && d.peak_usd === 80000 && d.at === new Date(T0 + (1 + H) * RUN).toISOString(), JSON.stringify(d))
  {
    // A halving held for the hold, then one reading under the floor: the drain's own hold starts there (outside review).
    const esc = steps([rd([p(P1, 100000)]), ...lows(H, () => rd([p(P1, 45000)])), rd([p(P1, 3000)]), rd([p(P1, 3000)]), rd([p(P1, 100000)])])
    check('a drop pending that falls under the floor is held again as a drain', esc.events.every((e) => e.event !== 'drained'), esc.events.map((e) => e.event).join())
  }
  check('a drain one reading short of the hold is not written yet', steps([rd([p(P1, 80000)]), rd([p(P1, 3000)]), ...lows(H - 1, () => rd([p(P1, 2000)]))]).events.every((e) => e.event !== 'drained'))
  check('a pool that dips under the floor for one reading is not drained', steps([rd([p(P1, 80000)]), rd([p(P1, 3000)]), rd([p(P1, 70000)])]).events.every((e) => e.event !== 'drained'))
  check('drained is not also a drop', !kinds.includes('drop'))
  check('alive again', recs[P1].state === 'alive')
}

console.log('gone: only after complete readings')
{
  const miss = (complete) => Array.from({ length: GONE_AFTER_RUNS }, () => rd([p(P2, 20000)], complete))
  const g = steps([rd([p(P1, 70000), p(P2, 20000)]), ...miss(true)])
  const gone = g.events.filter((e) => e.event === 'gone')
  check(`gone after ${GONE_AFTER_RUNS} complete misses`, gone.length === 1 && gone[0].pool === P1 && gone[0].after_usd === null && gone[0].before_usd === 70000)
  check('it was the deepest', gone[0].token_deepest === true)
  check('one short is not gone', steps([rd([p(P1, 70000), p(P2, 20000)]), ...miss(true).slice(1)]).events.every((e) => e.event !== 'gone'))
  {
    // Outside review, 01.12: a pool the sources still list, but with no depth (or no price), is there, not missing.
    const listed = poolsOf(T, [{ ...pair(P1, null), priceUsd: null }, { ...pair(P2, null, MEME) }], REF)
    check('a listed pool with no depth or price is kept as present, depth null; one against a memecoin is not', listed.length === 1 && listed[0].pool === P1 && listed[0].liquidity_usd === null, JSON.stringify(listed))
    const unvalued = steps([rd([p(P1, 70000)]), ...Array.from({ length: GONE_AFTER_RUNS * 2 }, () => rd([p(P1, null)], true))])
    check('a pool listed without a depth for many complete readings is not gone, nor drained', unvalued.events.length === 1 && unvalued.recs[P1].state === 'alive', unvalued.events.map((e) => e.event).join())
  }
  check('incomplete readings never make it gone', steps([rd([p(P1, 70000), p(P2, 20000)]), ...miss(false), ...miss(false)]).events.every((e) => e.event !== 'gone'))
  check('nothing read (pools null) changes nothing', steps([rd([p(P1, 70000)]), ...Array.from({ length: 8 }, () => rd(null, true))]).events.length === 1)
  const back = steps([rd([p(P1, 70000)]), ...Array.from({ length: GONE_AFTER_RUNS }, () => rd([], true)), rd([p(P1, 30000)])])
  check('a gone pool that comes back deep is revived', back.events.map((e) => e.event).join() === 'born,gone,revived', back.events.map((e) => e.event).join())
  check('gone is written once', steps([rd([p(P1, 70000)]), ...Array.from({ length: GONE_AFTER_RUNS * 3 }, () => rd([], true))]).events.filter((e) => e.event === 'gone').length === 1)
}

console.log('a depth is compared only on the same basis')
{
  const onchain = { ...pair(P1, 120000), _onchain: { liquidityUsd: 120000 } }
  check('poolsOf names the basis: the chain with both sides, the dollar side only, an aggregator', poolsOf(T, [onchain], REF)[0].basis === 'chain' && poolsOf(T, [onchain], REF, { tokenPriced: false })[0].basis === 'chain_dollar_side' && poolsOf(T, [pair(P1, 1)], REF)[0].basis === 'aggregator')
  const b = (pool, usd, basis) => ({ pool, dex_id: 'uniswap', liquidity_usd: usd, basis })
  const sw = steps([rd([b(P1, 100000, 'chain')]), rd([b(P1, 45000, 'chain_dollar_side')]), ...lows(H + 1, () => rd([b(P1, 44000, 'chain_dollar_side')]))])
  check('halving when the issuer price went missing is not a drop', sw.events.every((e) => e.event !== 'drop'), sw.events.map((e) => e.event).join())
  const dr = steps([rd([b(P1, 30000, 'chain')]), rd([b(P1, 8000, 'aggregator')])])
  check('nor is falling below the floor on another basis a drain', dr.events.every((e) => e.event !== 'drained'))
  const dr2 = steps([rd([b(P1, 30000, 'chain')]), rd([b(P1, 8000, 'aggregator')]), rd([b(P1, 7000, 'aggregator')]), rd([b(P1, 6000, 'chain')]), rd([b(P1, 5000, 'chain')]), ...lows(H, () => rd([b(P1, 4000, 'chain')]))])
  check('a real drain is still written once one basis holds for the readings it needs', dr2.events.filter((e) => e.event === 'drained').length === 1 && dr2.events.find((e) => e.event === 'drained').after_usd === 4000,dr2.events.map((e) => `${e.event}:${e.after_usd}`).join())
  const same = steps([rd([b(P1, 100000, 'chain')]), ...lows(H + 1, () => rd([b(P1, 40000, 'chain')]))])
  check('on the same basis a halving is a drop', same.events.some((e) => e.event === 'drop'))
}

console.log('a blinking pool (01.12, Robinhood Chain META, Uniswap v3): a manager takes every dollar out and back, all day')
{
  // The shape (synthetic numbers): deep when the manager's position is in, a few thousand dollars (other LPs) when it is
  // out; the recorder read it out several times in a row, and v1 wrote it drained and told the owner.
  const IN = 200000, OUT = 8000
  const v1 = steps([...lows(5, () => rd([p(P1, IN)])), ...lows(4, () => rd([p(P1, OUT)])), ...lows(3, () => rd([p(P1, IN)]))])
  check('several empty readings in a row then full again: no drain, no drop', v1.events.every((e) => e.event === 'born'), v1.events.map((e) => e.event).join())
  check('and the pool is remembered as one that comes back', v1.recs[P1].state === 'alive' && typeof v1.recs[P1].bounced_at === 'string')
  // After it came back, a drain must hold HOLD_BOUNCED_MS: an empty stretch of HOLD_MS is not enough.
  const Hb = Math.ceil(HOLD_BOUNCED_MS / RUN)
  const again = steps([...lows(5, () => rd([p(P1, IN)])), rd([p(P1, OUT)]), rd([p(P1, IN)]), ...lows(H + 2, () => rd([p(P1, OUT)]))])
  check('a pool that came back lately: the ordinary hold is not enough', again.events.every((e) => e.event !== 'drained'), again.events.map((e) => e.event).join())
  const real = steps([...lows(5, () => rd([p(P1, IN)])), rd([p(P1, OUT)]), rd([p(P1, IN)]), ...lows(Hb + 1, () => rd([p(P1, OUT)]))])
  check('but a drain that holds the longer hold is still written', real.events.filter((e) => e.event === 'drained').length === 1, real.events.map((e) => e.event).join())
  const forgot = stepToken({ [P1]: { ...v1.recs[P1], recent: [[T0 - RUN, IN]], bounced_at: new Date(T0 - BOUNCE_MEMORY_MS - RUN).toISOString() } }, rd([p(P1, OUT)]), { at: T0, chainId: 8453 })
  let r2 = forgot.recs, ev2 = []
  for (let i = 1; i <= H; i++) { const s = stepToken(r2, rd([p(P1, OUT)]), { at: T0 + i * RUN, chainId: 8453 }); r2 = s.recs; ev2 = ev2.concat(s.events) }
  check('a bounce older than BOUNCE_MEMORY_MS is forgotten', ev2.filter((e) => e.event === 'drained').length === 1, ev2.map((e) => e.event).join())
  // A written drain the pool comes back from is a bounce too.
  const back = steps([rd([p(P1, IN)]), ...lows(H + 1, () => rd([p(P1, OUT)])), rd([p(P1, IN)])])
  check('a revival marks the pool as one that comes back', back.events.map((e) => e.event).join() === 'born,drained,revived' && typeof back.recs[P1].bounced_at === 'string', back.events.map((e) => e.event).join())
  check('events carry rule v2', POOL_RULE_VERSION === 'pool-life-v2' && back.events.every((e) => e.rule_version === 'pool-life-v2'))
}

console.log('the deepest pool is the one before the reading')
{
  // P1 falls first; P2, the deepest left once P1 is down, falls a reading later. Each is decided as it stood before its fall.
  const { events } = steps([rd([p(P1, 70000), p(P2, 20000)]), rd([p(P1, 1000), p(P2, 20000)]), ...lows(H + 1, () => rd([p(P1, 1000), p(P2, 2000)]))])
  const d = events.filter((e) => e.event === 'drained')
  check('P1 drained as the deepest', d[0].pool === P1 && d[0].token_deepest === true)
  check('P2, deepest after P1 left, drained as the deepest too', d[1].pool === P2 && d[1].token_deepest === true)
}

console.log('every event passes its schema; the schema refuses the wrong shapes')
{
  const all = [...steps([rd([p(P1, 80000)]), ...lows(H + 1, () => rd([p(P1, 30000)])), ...lows(H + 1, () => rd([p(P1, 3000)])), rd([p(P1, 60000)]), ...Array.from({ length: GONE_AFTER_RUNS }, () => rd([], true))]).events, ...steps([rd([p(V4, 20000)])], true).events]
  check('five kinds seen', new Set(all.map((e) => e.event)).size === 5, all.map((e) => e.event).join())
  const bad = all.filter((e) => !validateV2('stock-pool-event', e).valid)
  check('all valid', bad.length === 0, JSON.stringify(bad.map((e) => validateV2('stock-pool-event', e).errors)))
  const born = all.find((e) => e.event === 'born')
  check('a born with a before is refused', !validateV2('stock-pool-event', { ...born, before_usd: 5 }).valid)
  const gone = all.find((e) => e.event === 'gone')
  check('a gone with an after is refused', !validateV2('stock-pool-event', { ...gone, after_usd: 5 }).valid)
  check('an already_live drain is refused', !validateV2('stock-pool-event', { ...all.find((e) => e.event === 'drained'), source: 'already_live' }).valid)
}

console.log('recordPools: files, first run, torn state')
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-pool-life-'))
  const a = recordPools({ root, readings: [rd([p(P1, 80000)])], chainId: 8453, at: T0, validate: validateV2 })
  check('the first run is already_live', a.first && a.events['born:already_live'] === 1 && a.tracked === 1, JSON.stringify(a))
  const b = recordPools({ root, readings: [rd([p(P1, 2000), p(P2, 15000)])], chainId: 8453, at: T0 + RUN, validate: validateV2 })
  const b1 = recordPools({ root, readings: [rd([p(P1, 2000), p(P2, 15000)])], chainId: 8453, at: T0 + 2 * RUN, validate: validateV2 })
  const b2 = recordPools({ root, readings: [rd([p(P1, 2000), p(P2, 15000)])], chainId: 8453, at: T0 + RUN + HOLD_MS, validate: validateV2 })
  check('the next runs observe; a pending drain survives in the saved state and is written once it has held', !b.first && b.events.born === 1 && !b.events.drained && !b1.events.drained && b2.events.drained === 1, JSON.stringify([b, b1, b2]))
  const files = fs.readdirSync(path.join(root, 'stock-peg', HISTORY_DIR)).filter((f) => f.startsWith(EVENTS_PREFIX))
  const rows = files.flatMap((f) => fs.readFileSync(path.join(root, 'stock-peg', HISTORY_DIR, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)))
  check('three events on disk, in order', rows.map((r) => r.event).join() === 'born,born,drained')
  check('the state is saved', readPoolState(root).tokens[T][P2].state === 'alive')
  fs.writeFileSync(path.join(root, 'stock-peg', 'pool-life.json'), '{"tok')
  let threw = false
  try { recordPools({ root, readings: [rd([p(P1, 80000)])], chainId: 8453, at: T0 + 2 * RUN }) } catch { threw = true }
  check('a torn state throws instead of reading as empty (no re-birth of every pool)', threw)
  const c = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-pool-life-'))
  const logs = []
  const r = recordPools({ root: c, readings: [rd([p(P1, 80000)])], chainId: 8453, at: T0, validate: () => ({ valid: false, errors: ['x'] }), log: (m) => logs.push(m) })
  check('an invalid event is counted and logged, not written', r.invalid === 1 && r.written === 0 && logs.length === 1)
}

console.log('isMajor and the alert line')
{
  const base = { event: 'drained', token_deepest: false, peak_usd: 20000, before_usd: 20000, after_usd: 100, symbol: 'NVDAc', pool: P1, dex_id: 'uniswap', peak_at: '2026-11-28T00:00:00.000Z', token_address: T }
  check('MAJOR_PEAK_USD is the passport\'s thin line', MAJOR_PEAK_USD === THIN_LIQUIDITY_USD)
  check('a small side pool is not major', !isMajor(base))
  check(`a drop of a side pool is not, even one that held ${MAJOR_PEAK_USD}`, !isMajor({ ...base, event: 'drop', peak_usd: 500000 }))
  check('a drop of the deepest is', isMajor({ ...base, event: 'drop', token_deepest: true }))
  check('the deepest is', isMajor({ ...base, token_deepest: true }))
  check(`a pool that once held ${MAJOR_PEAK_USD} is`, isMajor({ ...base, peak_usd: MAJOR_PEAK_USD }))
  check('a birth never is', !isMajor({ ...base, event: 'born', token_deepest: true }))
  check('a revival of a small pool is not', !isMajor({ ...base, event: 'revived', token_deepest: true }))
  check(`a revival of one that once held ${MAJOR_PEAK_USD} is: the owner was told of its drain`, isMajor({ ...base, event: 'revived', peak_usd: MAJOR_PEAK_USD }))
  const line = eventLine({ ...base, token_deepest: true, before_usd: 82000, after_usd: 3000, peak_usd: 120000 }, 'Base')
  check('the line names chain, symbol, depth before and after, peak', line.includes('Base NVDAc') && line.includes('$82k → $3k') && line.includes('peak $120k on 2026-11-28') && line.includes('deepest'), line)
  check('TRACK_FROM_USD is the pricing floor', TRACK_FROM_USD === 10000)
}

// A pair a source lists with no liquidity object at all (first prod run, 01.12: the sort in eligiblePools threw on it and
// the whole token's pool life was skipped). It is kept as present with no depth, and its neighbours are still read.
{
  const T = '0x' + 'a'.repeat(40), U = '0x' + 'b'.repeat(40), P = (d) => '0x' + d.repeat(40)
  const pair = (addr, liq) => ({ pairAddress: addr, dexId: 'x', baseToken: { address: T }, quoteToken: { address: U }, priceUsd: '10', ...(liq === undefined ? {} : { liquidity: liq }) })
  let got = null, err = null
  try { got = poolsOf(T, [pair(P('1'), undefined), pair(P('2'), { usd: 50000 }), pair(P('3'), {})], new Set([U])) } catch (e) { err = e }
  check('a pair with no liquidity does not throw, and the deep one beside it is still read', !err && got && got.find((p) => p.pool === P('2'))?.liquidity_usd === 50000, err ? err.message : JSON.stringify(got))
  check('...and the pairs without depth are kept as present, with liquidity_usd null', Boolean(got) && ['1', '3'].every((d) => got.find((p) => p.pool === P(d))?.liquidity_usd === null))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
