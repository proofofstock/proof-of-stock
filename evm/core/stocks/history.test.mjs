// evm/core/stocks/history.test.mjs: the history is append-only and says how each fact was learned (TZ §H1, §H2).
// Run: node evm/core/stocks/history.test.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { replayCases, caseEvents, recordCases, canonicalRegistry, registryHash, recordRegistry, HISTORY_DIR, goneReason, CASE_RULE_VERSION } from './history.mjs'
import { registrySignals } from './signals.mjs'
import { createHistoryStore } from '../../../apps/stocks-history.mjs'
import { eachJsonl } from '../../../scripts/lib/jsonl.mjs'
import { validateV2 } from '../../../schemas/v2/validate.mjs'
import { tempDir } from '../../../scripts/lib/test-tmp.mjs' // removed on exit, red or green (scripts/run-tests.mjs fails a leftover)

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const A = '0x' + 'a1'.repeat(20), B = '0x' + 'b1'.repeat(20), C = '0x' + 'c1'.repeat(20), R = '0x' + 'ee'.repeat(20)
const item = (address, kind = 'registry_symbol', extra = {}) => ({ address, symbol: 'NVDAc', name: 'NVIDIA', kind, ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: R, first_seen_at: '2026-08-01T10:00:00.000Z', deployer: null, ...extra })
const list = (items, extra = {}) => ({ items, torn_files: 0, truncated: false, ...extra })
const T0 = Date.parse('2026-11-10T12:00:00Z'), T1 = T0 + 6 * 3600e3, T2 = T1 + 6 * 3600e3, T3 = T2 + 6 * 3600e3
const newRoot = () => tempDir('stp-history-')
const rowsOf = (root, prefix) => (fs.existsSync(path.join(root, 'stock-peg', HISTORY_DIR)) ? fs.readdirSync(path.join(root, 'stock-peg', HISTORY_DIR)) : []).filter((f) => f.startsWith(prefix)).sort()
  .flatMap((f) => fs.readFileSync(path.join(root, 'stock-peg', HISTORY_DIR, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)))
const run = (root, items, at, registry = new Set([R]), extra = {}) => recordCases({ root, list: list(items, extra), registry, chainId: 8453, at, validate: validateV2 })

console.log('H0: a case the narrowed name rule no longer holds (v3, 26.11)')
{
  const root = newRoot()
  const snap = item(A, 'registry_name', { symbol: 'THANOS', name: 'Snap', ticker: 'SNAP', registry_symbol: 'SNAPc' })
  const nvda = item(B, 'registry_name', { symbol: 'NVDA', name: 'NVIDIA' })
  run(root, [snap, nvda], T0)
  // Make the archive look as v2 wrote it.
  const dir = path.join(root, 'stock-peg', HISTORY_DIR)
  for (const f of fs.readdirSync(dir)) fs.writeFileSync(path.join(dir, f), fs.readFileSync(path.join(dir, f), 'utf8').split(CASE_RULE_VERSION).join('impostor-strong-v2'))
  const logs = []
  const h = recordCases({ root, list: list([nvda]), registry: new Set([R]), chainId: 8453, at: T1, validate: validateV2, log: (m) => logs.push(m) })
  const gone = rowsOf(root, 'cases-').find((r) => r.event === 'gone' && r.address === A)
  check('the close is written: the schema knows rule_narrowed', gone && gone.gone_reason === 'rule_narrowed' && validateV2('stock-case', gone).valid && logs.length === 0, JSON.stringify({ gone, logs, h }))
  check('...under the current rule version', gone && gone.rule_version === CASE_RULE_VERSION)
  const h2 = recordCases({ root, list: list([]), registry: new Set([R]), chainId: 8453, at: T2, validate: validateV2 })
  const later = rowsOf(root, 'cases-').find((r) => r.event === 'gone' && r.address === B)
  check('an old case v3 still holds ("NVIDIA" with NVDA), closing later, is not blamed on the narrowing', later && later.gone_reason === 'no_longer_matches', JSON.stringify({ later, h2 }))
  check('a two-word name under an older rule is not blamed either', goneReason({ kind: 'registry_name', rule_version: 'impostor-strong-v2', name: 'Marvell Technology', symbol: 'PEPE', ticker: 'MRVL', registry_address: '0xr' }, new Set(['0xr'])) === 'no_longer_matches')
}

console.log('H1: the case archive')
{
  const root = newRoot()
  const h0 = run(root, [item(A), item(B, 'issuer_name_suffix')], T0)
  let rows = rowsOf(root, 'cases-')
  check('the first archive of a chain is backfilled, never passed off as seen live', h0.written === 2 && rows.every((r) => r.event === 'opened' && r.source === 'backfilled' && r.flagged_at === null && r.backfill_source && r.first_seen_at === '2026-08-01T10:00:00.000Z'))
  check('every row it writes passes its schema', rows.every((r) => validateV2('stock-case', r).valid))

  const h1 = run(root, [item(A), item(B, 'issuer_name_suffix')], T1)
  check('a run with no change writes no row', h1.written === 0 && rowsOf(root, 'cases-').length === 2)

  run(root, [item(A), item(B, 'issuer_name_suffix'), item(C)], T2)
  rows = rowsOf(root, 'cases-')
  const c = rows.find((r) => r.address === C)
  check('a case opened after the archive began is observed, with the run that flagged it', c && c.source === 'observed' && c.flagged_at === new Date(T2).toISOString())

  run(root, [item(A, 'issuer_name_suffix'), item(C)], T3, new Set([R, B]))
  rows = rowsOf(root, 'cases-')
  const last = rows.slice(-2)
  check('a changed signal is a kind_changed row, naming the previous kind', last.some((r) => r.event === 'kind_changed' && r.address === A && r.previous_kind === 'registry_symbol'))
  check('a case the issuer then listed closes as listed, never silently', last.some((r) => r.event === 'listed' && r.address === B))

  const replay = replayCases(rows)
  check('replaying the archive reproduces the current list, as sets', [...replay.keys()].sort().join() === [A, C].sort().join())
  run(root, [item(C)], T3 + 6 * 3600e3)
  check('a case that left a complete list closes as gone', rowsOf(root, 'cases-').some((r) => r.event === 'gone' && r.address === A))
  const gone = rowsOf(root, 'cases-').find((r) => r.event === 'gone' && r.address === A)
  check('...and says why it closed', gone && ['imitated_left_list', 'no_longer_matches'].includes(gone.gone_reason), JSON.stringify(gone && gone.gone_reason))
  check('the reason is the imitated stock leaving the issuer\'s list, or the token no longer copying one', goneReason({ registry_address: '0xr' }, new Set()) === 'imitated_left_list' && goneReason({ registry_address: '0xr' }, new Set(['0xr'])) === 'no_longer_matches' && goneReason({ registry_address: null }, new Set()) === 'no_longer_matches')
  const RN = new Set(['0xr'])
  check('a name-rule case opened under an older rule, stock still listed, closes as rule_narrowed (v3, 26.11)', goneReason({ kind: 'registry_name', rule_version: 'impostor-strong-v2', name: 'Snap', symbol: 'THANOS', ticker: 'SNAP', registry_address: '0xr' }, RN) === 'rule_narrowed')
  check('...the same case under the current rule closes as no longer matching', goneReason({ kind: 'registry_name', rule_version: CASE_RULE_VERSION, name: 'Snap', symbol: 'THANOS', ticker: 'SNAP', registry_address: '0xr' }, RN) === 'no_longer_matches' && CASE_RULE_VERSION === 'impostor-strong-v5')
  // v5 (24.12): "Root"/ROOT, an ordinary word as both fields equal to the ticker, is no longer a case.
  const ROOT = { kind: 'registry_name', rule_version: 'impostor-strong-v4', name: 'Root', symbol: 'ROOT', ticker: 'ROOT', address: '0x' + 'e7'.repeat(20), registry_address: '0xr' }
  check('a Root/ROOT case from v4 closes as rule_narrowed, not no_longer_matches (v5)', goneReason(ROOT, RN) === 'rule_narrowed')
  check('...so does an ECHO/ECHO name_and_symbol case from v4', goneReason({ ...ROOT, kind: 'name_and_symbol', name: 'ECHO', symbol: 'ECHO', ticker: 'ECHO' }, RN) === 'rule_narrowed')
  check('...the same case opened under v5 closes as no longer matching', goneReason({ ...ROOT, rule_version: CASE_RULE_VERSION }, RN) === 'no_longer_matches')
  check('...one on an address that starts like the issuer\'s is not blamed on the narrowing (v5 still holds it)', goneReason({ ...ROOT, address: '0xb2' + '0'.repeat(20) + 'cc69c9e0a59c1037d3' }, RN) === 'no_longer_matches')
  check('...nor "compass"/COMP, whose name is the company\'s, not the ticker', goneReason({ ...ROOT, name: 'compass', symbol: 'COMP', ticker: 'COMP' }, RN) === 'no_longer_matches')
  check('...and a stock that left the list still says so first', goneReason(ROOT, new Set()) === 'imitated_left_list')
  check('..."Root, Inc."/ROOT is not blamed on the narrowing: v5 reads the name as written', goneReason({ ...ROOT, name: 'Root, Inc.' }, RN) === 'no_longer_matches')
  check('...nor a brand word ("Uber"/UBER, owner 24.12)', goneReason({ ...ROOT, name: 'Uber', symbol: 'UBER', ticker: 'UBER' }, RN) === 'no_longer_matches')
  check('...another kind under an older rule is not blamed on the narrowing', goneReason({ kind: 'registry_symbol', rule_version: 'impostor-strong-v2', registry_address: '0xr' }, RN) === 'no_longer_matches')
  check('...and a stock that left the list still says so first', goneReason({ kind: 'registry_name', rule_version: 'impostor-strong-v2', registry_address: '0xr' }, new Set()) === 'imitated_left_list')
}
{
  // Two runs on the same day land in the same file: the second must add to it, not replace it.
  const root = newRoot()
  run(root, [item(A)], T0)
  const file = path.join(root, 'stock-peg', HISTORY_DIR, `cases-${new Date(T0).toISOString().slice(0, 10)}.jsonl`)
  const before = fs.readFileSync(file, 'utf8')
  run(root, [item(A), item(B)], T0 + 3600e3)
  const after = fs.readFileSync(file, 'utf8')
  check('earlier rows are never rewritten: the old file only grows', after.startsWith(before) && after.length > before.length)
}
{
  const open = replayCases([{ event: 'opened', address: A, kind: 'registry_symbol', registry_address: R, flagged_at: null }])
  check('a torn day file closes nothing: a token missing from a partial list has not left it', caseEvents(open, list([], { torn_files: 1 }), { registry: new Set(), at: T0, chainId: 8453, firstArchive: false }).length === 0)
  check('a truncated list closes nothing', caseEvents(open, list([], { truncated: true }), { registry: new Set(), at: T0, chainId: 8453, firstArchive: false }).length === 0)
  check('a list that deferred tokens to its next run (the step deadline) closes nothing', caseEvents(open, list([], { deferred: 5 }), { registry: new Set(), at: T0, chainId: 8453, firstArchive: false }).length === 0)
  check('...when it names them, only their cases stay open; a checked token that is gone closes', caseEvents(open, list([], { deferred: 1, deferred_addresses: [A] }), { registry: new Set(), at: T0, chainId: 8453, firstArchive: false }).length === 0 &&
    caseEvents(open, list([], { deferred: 1, deferred_addresses: ['0x' + '77'.repeat(20)] }), { registry: new Set(), at: T0, chainId: 8453, firstArchive: false })[0]?.event === 'gone')
  check('a listing closes a case even when the list was partial', caseEvents(open, list([], { torn_files: 1 }), { registry: new Set([A]), at: T0, chainId: 8453, firstArchive: false })[0]?.event === 'listed')
  check('the schema refuses a backfilled row that claims a flag time', !validateV2('stock-case', { _schema_version: '1.0', chain_id: 1, event: 'opened', at: new Date(T0).toISOString(), source: 'backfilled', backfill_source: 'x', rule_version: 'v', address: A, kind: 'k', registry_symbol: null, registry_address: null, first_seen_at: null, flagged_at: new Date(T0).toISOString() }).valid)
}

console.log('H2: registry snapshots')
{
  const rec = (address, extra = {}) => ({ address, symbol: 'X', name: 'X Inc', isin: 'US0000000000', multiplier: 1, multiplier_pending: null, supplied: true, paused: [], reference: { price_usd: Math.random() }, ...extra })
  check('the canonical list leaves prices out, so they never make a snapshot', !/price/.test(JSON.stringify(canonicalRegistry([rec(A)]))))
  const root = newRoot()
  const reg = (records, at) => recordRegistry({ root, records, chainId: 8453, issuer: 'coinbase', at, validate: validateV2 })
  const s0 = reg([rec(B), rec(A)], T0)
  check('the first registry read writes a full snapshot', s0.written === 1 && s0.first)
  check('an unchanged registry writes nothing, whatever its prices did', reg([rec(A), rec(B)], T1).written === 0)
  check('the same list in another order hashes the same', registryHash(canonicalRegistry([rec(A), rec(B)])) === registryHash(canonicalRegistry([rec(B), rec(A)])))
  const s2 = reg([rec(A, { multiplier: 1.01 }), rec(B), rec(C)], T2)
  const rows = rowsOf(root, 'registry-')
  check('one change writes one snapshot that names what changed', s2.written === 1 && rows.length === 2 && rows[1]?.added.join() === C && rows[1].changed.join() === A && rows[1].removed.length === 0)
  check('each snapshot chains to the previous one', rows[1]?.prev_hash === rows[0]?.hash && rows[0]?.prev_hash === null)
  check('a snapshot holds no price', !JSON.stringify(rows).includes('price_usd'))
  check('every snapshot passes its schema', rows.every((r) => validateV2('stock-registry-snapshot', r).valid))
  reg([rec(A, { multiplier: 1.01 }), rec(C)], T3)
  check('a token the issuer dropped is named as removed', rowsOf(root, 'registry-')[2]?.removed.join() === B)

  // A pause that was not read is archived as [] in the hashed body; the row names it in pause_unread, so the signals
  // never read that [] as "unpaused" (outside review, 15.12). Through the archive, as the signals read it.
  const pr = newRoot()
  const preg = (records, at) => recordRegistry({ root: pr, records, chainId: 8453, issuer: 'coinbase', at, validate: validateV2 })
  preg([rec(A, { paused: ['transfers'] }), rec(B)], T0)
  preg([rec(A, { paused: null }), rec(B)], T1)
  preg([rec(A, { paused: [] }), rec(B, { paused: ['transfers'] })], T2)
  const prows = rowsOf(pr, 'registry-')
  const sig = registrySignals({ chain: 'base', rows: prows.map((row) => ({ row })), from: 0, origin: 'https://x', trusted: () => true })
  const pauses = sig.filter((x) => x.type === 'pause_changed').map((x) => x.token)
  check('a pause the archive could not read is named in pause_unread, outside the hash, and the row passes its schema', JSON.stringify(prows[1]?.pause_unread) === JSON.stringify([A.toLowerCase()]) && prows[1].hash === registryHash(canonicalRegistry([rec(A, { paused: [] }), rec(B)])) && !('pause_unread' in prows[0]) && prows.every((r) => validateV2('stock-registry-snapshot', r).valid), JSON.stringify(prows.map((r) => r.pause_unread ?? null)))
  check('...so the signals claim no unpause from it, and still name a pause the list did publish', !sig.some((x) => x.type === 'pause_changed' && x.token === A.toLowerCase() && x.at === prows[1].fetched_at) && pauses.includes(B.toLowerCase()), JSON.stringify(pauses))
  // Across the gap (audit of #546, decided 15.12): the next reading is compared with the last one that read the pause.
  // A change is said with from: null and the last reading, never as "from []"; the same flags claim nothing.
  const gap = sig.filter((x) => x.type === 'pause_changed' && x.token === A.toLowerCase())
  check('a pause change across an unread snapshot is said once, from: null, with the last reading and its time', gap.length === 1 && gap[0].at === prows[2].fetched_at && gap[0].data.from === null && JSON.stringify(gap[0].data.to) === '[]' && JSON.stringify(gap[0].data.last_read) === JSON.stringify({ paused: ['transfers'], at: prows[0].fetched_at }) && /could not be read in between/.test(gap[0].summary), JSON.stringify(gap))
  const late = registrySignals({ chain: 'base', rows: prows.map((row) => ({ row })), from: Date.parse(prows[2].fetched_at), origin: 'https://x', trusted: () => true }).filter((x) => x.type === 'pause_changed' && x.token === A.toLowerCase())
  check('...also when the window starts after the last reading: the rows before it are read for it', late.length === 1 && late[0].data.from === null, JSON.stringify(late))
  const sr = newRoot()
  const sreg = (records, at) => recordRegistry({ root: sr, records, chainId: 8453, issuer: 'coinbase', at, validate: validateV2 })
  sreg([rec(A, { paused: ['transfers'] })], T0)
  sreg([rec(A, { paused: null })], T1)
  sreg([rec(A, { paused: ['transfers'] })], T2)
  const srows = rowsOf(sr, 'registry-')
  const same = registrySignals({ chain: 'base', rows: srows.map((row) => ({ row })), from: Date.parse(srows[2].fetched_at), origin: 'https://x', trusted: () => true })
  check('...the same flags on both sides of the gap claim nothing, even with the window starting after the last reading', !same.some((x) => x.type === 'pause_changed'), JSON.stringify(same.map((x) => x.type)))
  const ur = newRoot()
  const ureg = (records, at) => recordRegistry({ root: ur, records, chainId: 8453, issuer: 'coinbase', at, validate: validateV2 })
  ureg([rec(A, { paused: null })], T0)
  ureg([rec(A, { paused: [] })], T1)
  const urows = rowsOf(ur, 'registry-')
  check('...and a first reading after no reading ever claims nothing', !registrySignals({ chain: 'base', rows: urows.map((row) => ({ row })), from: 0, origin: 'https://x', trusted: () => true }).some((x) => x.type === 'pause_changed'))
}

console.log('damage is not emptiness')
{
  // A run killed mid-write left a torn last line with no newline: the next append must not glue its row onto it.
  const root = newRoot()
  run(root, [item(A)], T0)
  const file = path.join(root, 'stock-peg', HISTORY_DIR, fs.readdirSync(path.join(root, 'stock-peg', HISTORY_DIR))[0])
  fs.appendFileSync(file, '{"event":"opened","addr')
  run(root, [item(A), item(B)], T0 + 3600e3)
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
  const good = lines.flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } })
  check('a row appended after a torn tail stays whole and readable', good.some((r) => r.address === B && r.event === 'opened') && lines.length === 3, String(lines.length))

  // An archive directory that cannot be listed (EACCES) is an error, not an empty archive: that would backfill every case.
  const r2 = newRoot()
  run(r2, [item(A)], T0)
  const histPath = path.join(r2, 'stock-peg', HISTORY_DIR)
  const realReaddir = fs.readdirSync
  fs.readdirSync = (p, ...a) => { if (path.resolve(String(p)) === path.resolve(histPath)) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }); return realReaddir(p, ...a) }
  let threw = false
  try { run(r2, [item(A), item(B)], T1) } catch (_) { threw = true } finally { fs.readdirSync = realReaddir }
  check('an unreadable archive stops the run instead of backfilling from scratch', threw && rowsOf(r2, 'cases-').length === 1, String(rowsOf(r2, 'cases-').length))

  // The site's copy: a refresh that cannot list the archive keeps the last good copy and says so.
  const r3 = newRoot()
  run(r3, [item(A)], T0)
  const store = createHistoryStore({ roots: { base: r3 }, now: () => T1 })
  store.refresh('base')
  const before = store.cases('base').counts.opened
  fs.rmSync(path.join(r3, 'stock-peg', HISTORY_DIR), { recursive: true }); fs.writeFileSync(path.join(r3, 'stock-peg', HISTORY_DIR), 'not a directory')
  store.refresh('base')
  const after = store.cases('base')
  check('the site keeps its last good archive when a refresh cannot read it, and says so', before === 1 && after.counts.opened === 1 && typeof after.error === 'string', JSON.stringify({ before, after: after.counts.opened, error: after.error }))

  // A junk line inside a day file is damage; a torn last line is a writer mid-append.
  const f = path.join(newRoot(), 'day.jsonl')
  fs.writeFileSync(f, '{"a":1}\n{"a":2\n{"a":3}\n{"a":4')
  const seen = []
  const bad = await eachJsonl(f, (o) => seen.push(o.a))
  check('eachJsonl counts a damaged middle line, not a torn last one', bad === 1 && seen.join(',') === '1,3', `${bad} ${seen}`)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
