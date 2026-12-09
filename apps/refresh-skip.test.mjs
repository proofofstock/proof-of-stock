// apps/refresh-skip.test.mjs: the site's five-minute refresh rereads an archive only when one of its files changed.
//
// Why (site speed, 08.12): every five minutes the server reparsed the case history, the pool events and the visit
// counter's day files on its one thread, though they had not changed since the last read; requests waited behind it.
// Each store now keeps its last good read while every file keeps its size and time. Synthetic files only.
//
// Run: node apps/refresh-skip.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHistoryStore } from './stocks-history.mjs'
import { createPoolStore } from './stocks-pools.mjs'
import { dailySummaries } from '../scripts/stocks/analytics-report.mjs'
import { HISTORY_DIR } from '../evm/core/stocks/history.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

// Count whole-file reads under a directory.
let reads = 0, under = null
const readFileSync = fs.readFileSync
fs.readFileSync = (f, ...a) => { if (under && String(f).startsWith(under)) reads++; return readFileSync(f, ...a) }

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-skip-'))
under = root
const A = '0x' + 'a1'.repeat(20), R = '0x' + 'b2'.repeat(20)

console.log('the case history')
{
  const dir = path.join(root, 'base', 'stock-peg', HISTORY_DIR)
  fs.mkdirSync(dir, { recursive: true })
  const opened = (at) => JSON.stringify({ event: 'opened', address: A, at, symbol: 'NVDA', kind: 'registry_symbol', imitates_symbol: 'NVDA', registry_address: R }) + '\n'
  fs.writeFileSync(path.join(dir, 'cases-2026-12-01.jsonl'), opened('2026-12-01T10:00:00.000Z'))
  fs.writeFileSync(path.join(dir, 'registry-2026-12-01.jsonl'), JSON.stringify({ hash: 'sha256:aa', fetched_at: '2026-12-01T09:00:00.000Z', prev_hash: null, records: 1, added: [R], removed: [], changed: [] }) + '\n')
  const h = createHistoryStore({ roots: { base: path.join(root, 'base') }, now: () => Date.parse('2026-12-02T00:00:00Z') })
  reads = 0; h.refresh('base')
  check('the first refresh reads every file', reads === 2 && h.raw('base').events.length === 1, String(reads))
  reads = 0; h.refresh('base')
  check('nothing changed: the next refresh reads nothing and keeps what it had', reads === 0 && h.raw('base').events.length === 1 && !h.raw('base').error, String(reads))
  fs.appendFileSync(path.join(dir, 'cases-2026-12-01.jsonl'), opened('2026-12-01T11:00:00.000Z').replace(A, '0x' + 'c3'.repeat(20)))
  reads = 0; h.refresh('base')
  check('a file grew: the archive is read again, and the new case is in', reads === 2 && h.raw('base').events.length === 2, `${reads} ${h.raw('base').events.length}`)
  fs.writeFileSync(path.join(dir, 'cases-2026-12-02.jsonl'), opened('2026-12-02T01:00:00.000Z').replace(A, '0x' + 'd4'.repeat(20)))
  reads = 0; h.refresh('base')
  check('a new file: read again', reads === 3 && h.raw('base').events.length === 3, String(reads))
}

console.log('the pool events')
{
  const sp = path.join(root, 'robinhood', 'stock-peg'), dir = path.join(sp, HISTORY_DIR)
  fs.mkdirSync(dir, { recursive: true })
  let clock = Date.parse('2026-12-02T12:00:00Z')
  const ev = (at) => JSON.stringify({ event: 'drop', token_address: A, pool: '0x' + 'e5'.repeat(20), at }) + '\n'
  fs.writeFileSync(path.join(sp, 'pool-life.json'), JSON.stringify({ started_at: '2026-12-01T00:00:00.000Z', tokens: {} }))
  fs.writeFileSync(path.join(dir, 'pools-2026-12-02.jsonl'), ev('2026-12-02T10:00:00.000Z'))
  const p = createPoolStore({ roots: { robinhood: path.join(root, 'robinhood') }, now: () => clock })
  reads = 0; p.refresh('robinhood')
  const n0 = p.token('robinhood', A).events.length
  check('the first refresh reads the state and the day file', reads === 2 && n0 === 1, `${reads} ${n0}`)
  reads = 0; p.refresh('robinhood')
  check('nothing changed: nothing is read', reads === 0 && p.token('robinhood', A).events.length === 1, String(reads))
  fs.appendFileSync(path.join(dir, 'pools-2026-12-02.jsonl'), ev('2026-12-02T11:00:00.000Z'))
  reads = 0; p.refresh('robinhood')
  check('a day file grew: read again, the new event is in', reads === 2 && p.token('robinhood', A).events.length === 2, String(reads))
  fs.writeFileSync(path.join(sp, 'pool-life.json'), JSON.stringify({ started_at: '2026-12-01T00:00:00.000Z', tokens: {}, note: 'rewritten' }))
  reads = 0; p.refresh('robinhood')
  check('the state file changed: read again', reads === 2, String(reads))
  clock += 40 * 86400e3
  reads = 0; p.refresh('robinhood')
  check('the keep window moved past the day file: read again, and its events are gone', reads === 1 && p.token('robinhood', A).events.length === 0, `${reads} ${p.token('robinhood', A).events.length}`)
}

console.log('the visit counter\'s day summaries')
{
  const dir = path.join(root, 'analytics')
  fs.mkdirSync(dir)
  const hit = (v) => JSON.stringify({ kind: 'load', at: '2026-12-01T10:00:00.000Z', visitor: v, path: '/', class: 'browser' }) + '\n'
  fs.writeFileSync(path.join(dir, 'hits-2026-12-01.jsonl'), hit('v1') + hit('v2'))
  fs.writeFileSync(path.join(dir, 'hits-2026-12-02.jsonl'), hit('v3'))
  reads = 0
  const a = dailySummaries({ dir, days: 3, today: '2026-12-02' })
  check('the first call reads each day file', reads === 2 && a.length === 3 && a[0].summary === null && a[1].summary && a[2].summary, String(reads))
  reads = 0
  const b = dailySummaries({ dir, days: 3, today: '2026-12-02' })
  check('nothing changed: nothing is read, and the summaries are the same', reads === 0 && JSON.stringify(b) === JSON.stringify(a), String(reads))
  b[1].summary.mutated_by_a_caller = true
  check('...each caller gets its own copy: one that changes its copy changes nobody else\'s', !('mutated_by_a_caller' in dailySummaries({ dir, days: 3, today: '2026-12-02' })[1].summary))
  fs.appendFileSync(path.join(dir, 'hits-2026-12-02.jsonl'), hit('v4'))
  reads = 0
  const c = dailySummaries({ dir, days: 3, today: '2026-12-02' })
  check('today\'s file grew: only it is read again', reads === 1 && JSON.stringify(c[1]) === JSON.stringify(a[1]) && JSON.stringify(c[2]) !== JSON.stringify(a[2]), String(reads))
}

fs.readFileSync = readFileSync
fs.rmSync(root, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
