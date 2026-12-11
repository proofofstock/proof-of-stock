// scripts/stocks/health-pools.test.mjs: the pool alerts tell the big pool events once, start quiet, and lose nothing when
// Telegram refuses. Run: node scripts/stocks/health-pools.test.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { poolEventsAfter, poolMessage, sendPoolEvents, evaluate, POOL_BATCH_LINES } from './health-check.mjs'
import { tempDir } from '../lib/test-tmp.mjs' // removed on exit, red or green (scripts/run-tests.mjs fails a leftover)

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const T = '0x' + 'a1'.repeat(20), P = '0x' + '11'.repeat(20)
const ev = (event, extra = {}) => ({ _schema_version: '1.0', chain_id: 8453, event, at: '2026-12-01T10:00:00.000Z', source: 'observed', rule_version: 'pool-life-v1', token_address: T, symbol: 'NVDAc', pool: P, dex_id: 'uniswap', before_usd: 90000, after_usd: 2000, peak_usd: 120000, peak_at: '2026-11-28T00:00:00.000Z', born_at: '2026-11-20T00:00:00.000Z', born_source: 'observed', token_deepest: true, ...extra })
const newRoot = () => tempDir('stp-health-pools-')
const put = (root, day, rows, tail = '') => { const d = path.join(root, 'stock-peg', 'history'); fs.mkdirSync(d, { recursive: true }); fs.appendFileSync(path.join(d, `pools-${day}.jsonl`), rows.map((r) => JSON.stringify(r) + '\n').join('') + tail) }

console.log('poolEventsAfter: a stable cursor')
{
  const root = newRoot()
  put(root, '2026-11-30', [ev('born'), ev('drop')])
  put(root, '2026-12-01', [ev('drained')], '{"torn')
  const all = poolEventsAfter(root, null)
  check('reads every day, leaves a line still being written', all.events.length === 3 && all.end.day === '2026-12-01' && all.end.line === 1, JSON.stringify(all.end))
  check('from a cursor, only what is after it', poolEventsAfter(root, { day: '2026-11-30', line: 1 }).events.map((e) => e.event).join() === 'drop,drained')
  check('at the end, nothing', poolEventsAfter(root, all.end).events.length === 0)
  check('a missing archive is no events and keeps the cursor', poolEventsAfter(newRoot(), { day: 'x', line: 0 }).end.day === 'x')
}

console.log('poolMessage: only major events, capped')
{
  check('a birth alone says nothing', poolMessage({ base: [ev('born')] }) === null)
  check('a small side pool says nothing', poolMessage({ base: [ev('drained', { token_deepest: false, peak_usd: 20000 })] }) === null)
  const m = poolMessage({ base: [ev('drained')], robinhood: [ev('gone', { after_usd: null })] })
  check('both chains, named', m.includes('Base NVDAc') && m.includes('Robinhood Chain NVDAc') && m.includes('not a verdict'), m)
  const many = poolMessage({ base: Array.from({ length: POOL_BATCH_LINES + 4 }, () => ev('drop')) })
  check(`at most ${POOL_BATCH_LINES} lines, the rest counted with where to read them`, many.split('\n').length === POOL_BATCH_LINES + 2 && many.includes('4 more') && many.includes('/api/history/pools?chain=base'), many.split('\n').slice(-1)[0])
}

console.log('sendPoolEvents')
{
  const root = newRoot(), file = path.join(newRoot(), 'pools-sent.json')
  put(root, '2026-12-01', [ev('born', { source: 'already_live' }), ev('drained')])
  const texts = []
  const ok = async (t) => { texts.push(t); return { ok: true } }
  const a = await sendPoolEvents({ roots: { base: root }, file, send: ok })
  check('the first run starts at the end and tells nothing old', texts.length === 0 && a.told === 0 && JSON.parse(fs.readFileSync(file, 'utf8')).base.line === 2)
  put(root, '2026-12-01', [ev('drop'), ev('born')])
  const b = await sendPoolEvents({ roots: { base: root }, file, send: ok })
  check('then each new major event is told once', texts.length === 1 && b.told === 1 && texts[0].includes('lost half'), JSON.stringify(b))
  await sendPoolEvents({ roots: { base: root }, file, send: ok })
  check('and not again', texts.length === 1)
  put(root, '2026-12-02', [ev('gone', { after_usd: null })])
  const c = await sendPoolEvents({ roots: { base: root }, file, send: async () => ({ ok: false }) })
  check('a refused message keeps the cursor', c.told === 0 && JSON.parse(fs.readFileSync(file, 'utf8')).base.day === '2026-12-01')
  const d = await sendPoolEvents({ roots: { base: root }, file, send: ok })
  check('so the next run tells it, across the day', d.told === 1 && texts[1].includes('is gone') && JSON.parse(fs.readFileSync(file, 'utf8')).base.day === '2026-12-02')
  fs.writeFileSync(file, '{not json')
  const e = await sendPoolEvents({ roots: { base: root }, file, send: ok })
  check('an unreadable cursor stops it and is a health alert', e.checks.some((x) => x.key === 'pools:state' && x.bad) && texts.length === 2)
  const g = await sendPoolEvents({ roots: { base: root }, file: path.join(newRoot(), 'x.json'), send: ok, write: () => false })
  check('a cursor that cannot be written is a health alert', g.checks.some((x) => x.key === 'pools:state' && x.bad))
  {
    // Outside review, 01.12: the cursor was written after the send, so a cursor that could not be written sent again
    // every run. Now it is written first, and nothing goes when it cannot be.
    const r2 = newRoot(), f2 = path.join(newRoot(), 'c.json'), sent2 = []
    put(r2, '2026-12-01', [ev('born')])
    await sendPoolEvents({ roots: { base: r2 }, file: f2, send: ok })
    put(r2, '2026-12-01', [ev('drained')])
    let seenAtSend = null
    await sendPoolEvents({ roots: { base: r2 }, file: f2, send: async (t) => { seenAtSend = JSON.parse(fs.readFileSync(f2, 'utf8')).base.line; sent2.push(t); return { ok: true } } })
    check('the cursor is moved before the message goes', seenAtSend === 2, String(seenAtSend))
    put(r2, '2026-12-01', [ev('gone', { after_usd: null })])
    const w = await sendPoolEvents({ roots: { base: r2 }, file: f2, send: async (t) => { sent2.push(t); return { ok: true } }, write: () => false })
    check('a cursor that cannot be written sends nothing, and is a health alert', sent2.length === 1 && w.told === 0 && w.checks.some((x) => x.key === 'pools:state' && x.bad), JSON.stringify(w))
    const back = await sendPoolEvents({ roots: { base: r2 }, file: f2, send: async () => ({ ok: false }) })
    check('a refused message puts the cursor back', back.told === 0 && JSON.parse(fs.readFileSync(f2, 'utf8')).base.line === 2)
    const thrown = await sendPoolEvents({ roots: { base: r2 }, file: f2, send: async () => { throw new Error('network') } })
    check('so does a send that throws', thrown.told === 0 && JSON.parse(fs.readFileSync(f2, 'utf8')).base.line === 2)
  }
  const bad = newRoot()
  fs.mkdirSync(path.join(bad, 'stock-peg'), { recursive: true }); fs.writeFileSync(path.join(bad, 'stock-peg', 'history'), 'a file, not a directory')
  const h = await sendPoolEvents({ roots: { base: bad }, file: path.join(newRoot(), 'y.json'), send: ok })
  check('an archive that cannot be read is a health alert for that chain', h.checks.some((x) => x.key === 'pools:base:read' && x.bad), JSON.stringify(h.checks))
}

console.log('evaluate: the recorder\'s pool life')
{
  const now = Date.parse('2026-12-01T10:05:00Z')
  const run = (pool_life) => ({ finished_at: '2026-12-01T10:00:00.000Z', registry: {}, tokens_considered: 0, ...(pool_life ? { pool_life } : {}) })
  const of = (r) => evaluate({ status: null, runs: { base: r }, now }).find((x) => x.key === 'pool-life:base')
  check('a run that could not write it is an alert', of(run({ error: 'EACCES' }))?.bad === true)
  check('invalid events are too', of(run({ written: 0, invalid: 2, tracked: 3 }))?.bad === true)
  check('a good one clears it', of(run({ written: 1, invalid: 0, tracked: 3 }))?.bad === false)
  check('a run row from before says nothing', of(run(null)) === undefined)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
