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
// The tests of a fall start from a pool tracked at its first reading: riseHoldMs 0 (the tests of v4 pass the real hold).
const steps = (seq, first = false, riseHoldMs = 0) => {
  let recs = {}, all = [], cand = {}
  seq.forEach((reading, i) => { const r = stepToken(recs, reading, { at: T0 + i * RUN, chainId: 8453, firstArchive: first && i === 0, candidates: cand, riseHoldMs }); recs = r.recs; cand = r.candidates; all = all.concat(r.events) })
  return { recs, events: all, candidates: cand }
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
  check('events carry rule v4', POOL_RULE_VERSION === 'pool-life-v4' && back.events.every((e) => e.rule_version === 'pool-life-v4'))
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
  const all = [...steps([rd([p(P1, 80000)]), ...lows(H + 1, () => rd([p(P1, 30000)])), ...lows(H + 1, () => rd([p(P1, 3000)])), rd([p(P1, 60000)]), ...Array.from({ length: Math.ceil(HOLD_BOUNCED_MS / RUN) + 1 }, () => rd([], true))]).events, ...steps([rd([p(V4, 20000)])], true).events]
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
  const a = recordPools({ riseHoldMs: 0, root, readings: [rd([p(P1, 80000)])], chainId: 8453, at: T0, validate: validateV2 })
  check('the first run is already_live', a.first && a.events['born:already_live'] === 1 && a.tracked === 1, JSON.stringify(a))
  const b = recordPools({ riseHoldMs: 0, root, readings: [rd([p(P1, 2000), p(P2, 15000)])], chainId: 8453, at: T0 + RUN, validate: validateV2 })
  const b1 = recordPools({ riseHoldMs: 0, root, readings: [rd([p(P1, 2000), p(P2, 15000)])], chainId: 8453, at: T0 + 2 * RUN, validate: validateV2 })
  const b2 = recordPools({ riseHoldMs: 0, root, readings: [rd([p(P1, 2000), p(P2, 15000)])], chainId: 8453, at: T0 + RUN + HOLD_MS, validate: validateV2 })
  check('the next runs observe; a pending drain survives in the saved state and is written once it has held', !b.first && b.events.born === 1 && !b.events.drained && !b1.events.drained && b2.events.drained === 1, JSON.stringify([b, b1, b2]))
  const files = fs.readdirSync(path.join(root, 'stock-peg', HISTORY_DIR)).filter((f) => f.startsWith(EVENTS_PREFIX))
  const rows = files.flatMap((f) => fs.readFileSync(path.join(root, 'stock-peg', HISTORY_DIR, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)))
  check('three events on disk, in order', rows.map((r) => r.event).join() === 'born,born,drained')
  check('the state is saved', readPoolState(root).tokens[T][P2].state === 'alive')
  fs.writeFileSync(path.join(root, 'stock-peg', 'pool-life.json'), '{"tok')
  let threw = false
  try { recordPools({ riseHoldMs: 0, root, readings: [rd([p(P1, 80000)])], chainId: 8453, at: T0 + 2 * RUN }) } catch { threw = true }
  check('a torn state throws instead of reading as empty (no re-birth of every pool)', threw)
  const c = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-pool-life-'))
  const logs = []
  const r = recordPools({ riseHoldMs: 0, root: c, readings: [rd([p(P1, 80000)])], chainId: 8453, at: T0, validate: () => ({ valid: false, errors: ['x'] }), log: (m) => logs.push(m) })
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

console.log('outside review of the deployed pool life (01.12)')
{
  const b = (pool, usd, basis) => ({ pool, dex_id: 'uniswap', liquidity_usd: usd, basis })
  // 1. A pool drained to exactly $0: `null >= 0` kept the unvalued seed, and it was never drained.
  const zero = poolsOf(T, [pair(P1, 0)], REF)
  check('poolsOf keeps a pool at $0 with its depth, not as unvalued', zero.length === 1 && zero[0].liquidity_usd === 0, JSON.stringify(zero))
  const z = steps([rd(poolsOf(T, [pair(P1, 80000)], REF)), ...lows(H + 1, () => rd(poolsOf(T, [pair(P1, 0)], REF)))])
  check('...and through stepToken it is drained', z.events.filter((e) => e.event === 'drained').length === 1 && z.recs[P1].state === 'drained', z.events.map((e) => e.event).join())
  // 2. The chain and an aggregator taking turns while the pool falls from $100,000 to $2,000 over 40 readings.
  const falling = Array.from({ length: 40 }, (_, i) => rd([b(P1, Math.round(100000 * Math.pow(0.02, i / 39)), i % 2 ? 'aggregator' : 'chain')]))
  const alt = steps(falling)
  check('a real drain with the basis alternating is written', alt.events.filter((e) => e.event === 'drained').length === 1, alt.events.map((e) => e.event).join())
  const altBlink = steps([rd([b(P1, 200000, 'chain')]), ...lows(H * 2, (i) => rd([i % 2 ? b(P1, 200000, 'aggregator') : b(P1, 8000, 'chain')]))])
  check('but a reading at depth on either basis ends a drain', altBlink.events.every((e) => e.event === 'born'), altBlink.events.map((e) => e.event).join())
  const altDrop = steps([rd([b(P1, 100000, 'chain')]), rd([b(P1, 100000, 'aggregator')]), ...lows(H * 2 + 2, (i) => rd([i % 2 ? b(P1, 90000, 'aggregator') : b(P1, 40000, 'chain')]))])
  check('a drop is judged on its own basis: the other one\'s readings neither confirm nor end it', altDrop.events.filter((e) => e.event === 'drop').length === 1, altDrop.events.map((e) => e.event).join())
  const v2rec = { ...steps([rd([b(P1, 100000, 'chain')])]).recs[P1], recent: [[T0, 100000]], last_basis: 'chain' }
  const mig = stepToken({ [P1]: v2rec }, rd([b(P1, 40000, 'chain')]), { at: T0 + RUN, chainId: 8453 })
  check('a v2 record\'s readings (no basis each) count as its last basis', mig.recs[P1].pending?.kind === 'drop' && mig.recs[P1].pending.basis === 'chain', JSON.stringify(mig.recs[P1].pending))
  const v2pend = { ...v2rec, recent: [[T0, 100000], [T0 + RUN, 40000]], pending: { kind: 'drop', before: 100000, readings: 1, since: new Date(T0 + RUN).toISOString(), deepest: true } }
  let r2 = { [P1]: v2pend }, e2 = []
  for (let i = 2; i <= H + 3; i++) { const s = stepToken(r2, rd([b(P1, i % 2 ? 90000 : 40000, i % 2 ? 'aggregator' : 'chain')]), { at: T0 + i * RUN, chainId: 8453 }); r2 = s.recs; e2 = e2.concat(s.events) }
  check('a v2 pending drop (no basis) is judged on the record\'s last basis', e2.filter((e) => e.event === 'drop').length === 1, e2.map((e) => e.event).join())
  const dl = steps([rd([b(P1, 100000, 'chain_dollar_side')]), ...lows(H + 1, () => rd([b(P1, 40000, 'chain_dollar_side')])), rd([b(P1, 80000, 'chain')])])
  check('a written drop is not come back from on another basis', dl.events.some((e) => e.event === 'drop') && dl.recs[P1].bounced_at == null && dl.recs[P1].drop_line != null, JSON.stringify([dl.events.map((e) => e.event), dl.recs[P1].bounced_at]))
  // 3. A pending fall is not held through a reading that does not show the pool.
  const unv = steps([rd([p(P1, 80000)]), rd([p(P1, 3000)]), rd([p(P1, null)]), ...lows(H - 1, () => rd([p(P1, 3000)]))])
  check('a reading with no depth ends a pending fall: its hold starts again', unv.events.every((e) => e.event !== 'drained'), unv.events.map((e) => e.event).join())
  const uns = steps([rd([p(P1, 80000), p(P2, 20000)]), rd([p(P1, 3000), p(P2, 20000)]), rd([p(P2, 20000)], false), ...lows(H - 1, () => rd([p(P1, 3000), p(P2, 20000)]))])
  check('so does a reading without the pool, complete or not', uns.events.every((e) => e.event !== 'drained'), uns.events.map((e) => e.event).join())
  // 4. A gone pool that comes back blinks: it must be missing longer before it is gone again.
  const Hb = Math.ceil(HOLD_BOUNCED_MS / RUN)
  const flap = steps([rd([p(P1, 70000)]), ...lows(GONE_AFTER_RUNS, () => rd([], true)), rd([p(P1, 70000)]), ...lows(GONE_AFTER_RUNS + 1, () => rd([], true))])
  check('a pool back from gone is one that comes back, and is not gone again within the longer hold', typeof flap.recs[P1].bounced_at === 'string' && flap.events.filter((e) => e.event === 'gone').length === 1, flap.events.map((e) => e.event).join())
  const flap2 = steps([rd([p(P1, 70000)]), ...lows(GONE_AFTER_RUNS, () => rd([], true)), rd([p(P1, 70000)]), ...lows(Hb + 1, () => rd([], true))])
  check('...but is once it has been missing that long', flap2.events.filter((e) => e.event === 'gone').length === 2, flap2.events.map((e) => e.event).join())
  // 6. Every event carries the first reading it stands on: its identity with the token, the pool and the kind.
  check('events carry since', z.events.find((e) => e.event === 'drained').since === new Date(T0 + RUN).toISOString() && z.events[0].since === null)
}

console.log('recordPools: one bad record, a repeated run')
{
  // 5. One token's record that cannot be folded is counted invalid; the other tokens go on.
  const T2 = '0x' + 'b2'.repeat(20)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-pool-life-'))
  recordPools({ riseHoldMs: 0, root, readings: [rd([p(P1, 80000)]), { ...rd([p(P2, 80000)]), token: T2 }], chainId: 8453, at: T0 })
  const sp = path.join(root, 'stock-peg', 'pool-life.json')
  const st = JSON.parse(fs.readFileSync(sp, 'utf8')); st.tokens[T][P1].recent = 5; fs.writeFileSync(sp, JSON.stringify(st))
  const logs = []
  let r
  try { r = recordPools({ riseHoldMs: 0, root, readings: [rd([p(P1, 80000)]), { ...rd([p(P2, 80000), p(P1, 30000)]), token: T2 }], chainId: 8453, at: T0 + RUN, log: (m) => logs.push(m) }) } catch (e) { r = { threw: String(e) } }
  check('a token that cannot be folded is invalid, the next token is folded', r.invalid === 1 && r.written === 1 && logs.some((m) => m.includes(T)), JSON.stringify(r))
  check('...and the bad record is kept as it was, not lost', readPoolState(root).tokens[T][P1].recent === 5)
  // 6. A run killed after its events and before its state is repeated from the old state: its events are not written twice.
  const c = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-pool-life-'))
  for (let i = 0; i <= H; i++) recordPools({ riseHoldMs: 0, root: c, readings: [rd([p(P1, i ? 2000 : 80000)])], chainId: 8453, at: T0 + i * RUN })
  const cp = path.join(c, 'stock-peg', 'pool-life.json'), saved = fs.readFileSync(cp)
  const w1 = recordPools({ riseHoldMs: 0, root: c, readings: [rd([p(P1, 2000)])], chainId: 8453, at: T0 + (H + 1) * RUN })
  fs.writeFileSync(cp, saved) // the state as if the run had died before writing it
  const w2 = recordPools({ riseHoldMs: 0, root: c, readings: [rd([p(P1, 2000)])], chainId: 8453, at: T0 + (H + 2) * RUN })
  const rows = fs.readdirSync(path.join(c, 'stock-peg', HISTORY_DIR)).flatMap((f) => fs.readFileSync(path.join(c, 'stock-peg', HISTORY_DIR, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)))
  check('the drain is written once, the repeat counted as nothing written', w1.written === 1 && w2.written === 0 && !w2.events.drained && rows.filter((e) => e.event === 'drained').length === 1, JSON.stringify([w1, w2, rows.map((e) => e.event)]))
  // A row of an older rule has no since: it must not stand for a new event whose since is unknown (outside review).
  const o = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-pool-life-'))
  recordPools({ riseHoldMs: 0, root: o, readings: [rd([p(P1, 80000)])], chainId: 8453, at: T0 })
  const op = path.join(o, 'stock-peg', 'pool-life.json'), os2 = JSON.parse(fs.readFileSync(op, 'utf8'))
  os2.tokens[T][P1].state = 'drained'; fs.writeFileSync(op, JSON.stringify(os2)) // drained by v2: no state_at
  const hd = path.join(o, 'stock-peg', HISTORY_DIR), hf = path.join(hd, fs.readdirSync(hd)[0])
  fs.appendFileSync(hf, JSON.stringify({ rule_version: 'pool-life-v2', token_address: T, pool: P1, event: 'revived' }) + '\n')
  const rv = recordPools({ riseHoldMs: 0, root: o, readings: [rd([p(P1, 80000)])], chainId: 8453, at: T0 + RUN })
  check('a v2 revived row does not hide the first revival after the upgrade', rv.written === 1 && rv.events.revived === 1, JSON.stringify(rv))
}

console.log('pool-life-v4: a rise must hold too, and the dollar side is half a pool (02.12)')
{
  const b = (pool, usd, basis = 'chain') => ({ pool, dex_id: 'aerodrome', liquidity_usd: usd, basis })
  const names = (x) => x.events.map((e) => e.event).join()
  const held = (seq) => steps(seq, false, HOLD_MS) // the real rise hold
  // An empty pool, money put in for under an hour and taken out again; twice.
  const visit = held([rd([b(P1, 0)]), ...lows(3, () => rd([b(P1, 25000)])), ...lows(H + 2, () => rd([b(P1, 0)])), ...lows(3, () => rd([b(P1, 25000)])), ...lows(H + 2, () => rd([b(P1, 0)]))])
  check('money in a pool for under an hour is never born, nor drained after', visit.events.length === 0 && !visit.recs[P1], names(visit))
  check('...and leaves no candidate behind', !visit.candidates[P1], JSON.stringify(visit.candidates))
  const stays = held(lows(H + 1, () => rd([b(P1, 30000)])))
  check('a pool at depth on every reading for HOLD_MS is born then, with that reading\'s depth and basis', stays.events.length === 1 && stays.events[0].event === 'born' && stays.events[0].at === new Date(T0 + H * RUN).toISOString() && stays.events[0].after_usd === 30000 && stays.events[0].basis === 'chain', names(stays))
  check('...not a reading earlier', held(lows(H, () => rd([b(P1, 30000)]))).events.length === 0)
  const gap = held([rd([b(P1, 30000)]), rd([]), ...lows(H, () => rd([b(P1, 30000)]))])
  check('a reading without it starts the rise again', gap.events.length === 0, names(gap))
  const dip = held([rd([b(P1, 30000)]), rd([b(P1, 3000)]), ...lows(H, () => rd([b(P1, 30000)]))])
  check('...so does a reading under the floor', dip.events.length === 0, names(dip))
  check('the first run of an archive is not waited for: already_live at once', held([rd([b(P1, 30000)])]).events.length === 0 && steps([rd([b(P1, 30000)])], true, HOLD_MS).events[0]?.source === 'already_live')
  // A drained pool: a visit does not revive it; staying does.
  const drained = steps([rd([b(P1, 60000)]), ...lows(H + 1, () => rd([b(P1, 0)]))])
  check('(set-up) the pool is drained', drained.recs[P1].state === 'drained', names(drained))
  const after = (seq) => { let recs = drained.recs, evs = []; seq.forEach((reading, i) => { const s2 = stepToken(recs, reading, { at: T0 + (H + 3 + i) * RUN, chainId: 8453 }); recs = s2.recs; evs = evs.concat(s2.events) }); return { recs, events: evs } }
  const brief = after([...lows(3, () => rd([b(P1, 25000)])), rd([b(P1, 0)])])
  check('a visit does not revive a drained pool', brief.events.length === 0 && brief.recs[P1].state === 'drained' && !brief.recs[P1].pending, names(brief))
  const back = after(lows(H + 1, () => rd([b(P1, 25000)])))
  check('money that stays for HOLD_MS revives it, with the drain it ends', back.events.length === 1 && back.events[0].event === 'revived' && back.events[0].at === new Date(T0 + (2 * H + 3) * RUN).toISOString() && back.events[0].since === drained.recs[P1].state_at, names(back))
  // A deep pool, then valued on the dollar side alone: its dollar side is under the floor, its stock beside it is not counted.
  const mu = steps([rd([b(P1, 90000)]), ...lows(H + 2, () => rd([b(P1, 8000, 'chain_dollar_side')]))])
  check('the dollar side over half the floor is not a drain', mu.events.every((e) => e.event !== 'drained'), names(mu))
  const muLow = steps([rd([b(P1, 90000)]), ...lows(H + 2, () => rd([b(P1, 3000, 'chain_dollar_side')]))])
  check('...under half of it, it is', muLow.events.filter((e) => e.event === 'drained').length === 1 && muLow.events.find((e) => e.event === 'drained').basis === 'chain_dollar_side', names(muLow))
  // Outside review of v4 (02.12).
  const muAlt = steps([rd([b(P1, 90000)]), ...lows(H + 4, (i) => rd([i % 2 ? b(P1, 8000, 'chain_dollar_side') : b(P1, 7000)]))])
  check('the chain under the floor and the dollar side between half and whole taking turns: the drain is written', muAlt.events.filter((e) => e.event === 'drained').length === 1, names(muAlt))
  const muRise = held([rd([b(P1, 30000)]), rd([b(P1, 8000, 'chain_dollar_side')]), ...lows(H, () => rd([b(P1, 30000)]))])
  check('...nor does such a reading end a rise', muRise.events.length === 1 && muRise.events[0].event === 'born', names(muRise))
  const backFrom = after(lows(H + 1, () => rd([b(P1, 25000)])))
  check('a held revival says the depth it came back from, not the first reading of the hold', backFrom.events[0]?.before_usd === 0 && backFrom.events[0]?.after_usd === 25000, JSON.stringify(backFrom.events[0]))
  const age = held([...lows(H, () => rd([b(P1, 30000)])), rd([b(P1, 40000)])])
  check('born_at is the first reading at depth; the row is the reading that completed the hold; the peak is the hold\'s', age.events[0]?.born_at === new Date(T0).toISOString() && age.events[0]?.at === new Date(T0 + H * RUN).toISOString() && age.events[0]?.peak_usd === 40000, JSON.stringify(age.events[0]))
  const deep = held([rd([b(P2, 12000)]), ...lows(H + 1, (i) => rd([b(P2, 12000), b(P1, 30000), ...(i >= 4 ? [b(V4, 50000)] : [])]))])
  const bornP1 = deep.events.find((e) => e.pool === P1)
  check('a candidate deeper than a newly born pool does not make it "not the deepest"', bornP1?.token_deepest === true, JSON.stringify(bornP1))
  const unvalued = held([rd([b(P1, 30000)]), rd([b(P1, null)]), ...lows(H - 1, () => rd([b(P1, 30000)]))])
  check('a reading that lists a candidate without a depth starts its rise again', unvalued.events.length === 0, names(unvalued))
  const flaky = held([rd([b(P1, 30000)]), { ...rd([]), complete: false }, ...lows(H - 1, () => rd([b(P1, 30000)]))])
  check('an incomplete reading without it does not', flaky.events.length === 1 && flaky.events[0].event === 'born', names(flaky))
  {
    // A gone pool: deep, then missing for most of the hold, then deep again.
    let recs = { [P1]: { ...drained.recs[P1], state: 'gone', state_at: new Date(T0).toISOString() } }, evs = []
    const go = (reading, i) => { const s2 = stepToken(recs, reading, { at: T0 + (H + 3 + i) * RUN, chainId: 8453 }); recs = s2.recs; evs = evs.concat(s2.events) }
    go(rd([b(P1, 25000)]), 0)
    for (let i = 1; i < H; i++) go(rd([]), i)
    go(rd([b(P1, 25000)]), H)
    check('a gone pool\'s pending revival does not survive readings without it', evs.length === 0 && recs[P1].state === 'gone', evs.map((e) => e.event).join())
    go(rd([b(P1, 3000)]), H + 1)
    check('a gone pool seen shallow is drained from then, its own since for a later revival', recs[P1].state === 'drained' && recs[P1].state_at === new Date(T0 + (2 * H + 4) * RUN).toISOString(), JSON.stringify([recs[P1].state, recs[P1].state_at]))
  }
  // Second outside review of v4 (02.12).
  const broken = after([rd([b(P1, 25000)]), rd([]), ...lows(H + 1, () => rd([b(P1, 25000)]))])
  check('a revival whose hold was broken still says the depth it was down at', broken.events.length === 1 && broken.events[0].event === 'revived' && broken.events[0].before_usd === 0, JSON.stringify(broken.events[0]))
  const firstRun = steps([rd([b(P1, 20000), b(P2, 50000)])], true, HOLD_MS)
  check('on the first run the shallower pool listed first is not the deepest; the deeper one is', firstRun.events.find((e) => e.pool === P1)?.token_deepest === false && firstRun.events.find((e) => e.pool === P2)?.token_deepest === true, JSON.stringify(firstRun.events.map((e) => [e.pool.slice(0, 4), e.token_deepest])))
  {
    let recs = {}, cand = {}, evs = []
    const at = (ms, reading) => { const s2 = stepToken(recs, reading, { at: ms, chainId: 8453, candidates: cand }); recs = s2.recs; cand = s2.candidates; evs = evs.concat(s2.events) }
    at(T0, rd([b(P1, 30000)]))
    at(T0 + 4 * 86400e3, rd([b(P1, 30000)]))
    check('a candidate seen once, then again after a long gap, starts its rise again', evs.length === 0 && cand[P1]?.readings === 1, JSON.stringify(cand[P1]))
  }
  const fallInHold = held([...lows(H - 1, () => rd([b(P1, 100000)])), ...lows(2 * H + 2, () => rd([b(P1, 40000)]))])
  check('the hold keeps its readings: a halving in the last hour before birth is written as a drop', fallInHold.events.some((e) => e.event === 'born') && fallInHold.events.some((e) => e.event === 'drop' && e.before_usd === 100000), names(fallInHold))
  // The state keeps candidates apart from the tracked pools, and recordPools holds a rise by default.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-pool-v4-'))
  try {
    recordPools({ root, readings: [rd([b(P2, 80000)])], chainId: 8453, at: T0, validate: validateV2 })
    const r1 = recordPools({ root, readings: [rd([b(P2, 80000), b(P1, 25000)])], chainId: 8453, at: T0 + RUN, validate: validateV2 })
    const st = readPoolState(root)
    check('a new pool waits as a candidate, apart and not counted as tracked', r1.written === 0 && r1.tracked === 1 && !st.tokens[T][P1] && st.candidates[T][P1]?.readings === 1, JSON.stringify(st.candidates))
    let last
    for (let i = 2; i <= H + 1; i++) last = recordPools({ root, readings: [rd([b(P2, 80000), b(P1, 25000)])], chainId: 8453, at: T0 + i * RUN, validate: validateV2 })
    const st2 = readPoolState(root)
    check('...held, it is born, written valid, and the candidate is gone', last.written === 1 && last.invalid === 0 && last.events.born === 1 && st2.tokens[T][P1]?.state === 'alive' && !st2.candidates?.[T], JSON.stringify(last))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
