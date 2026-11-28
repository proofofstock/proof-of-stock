// scripts/stocks/impostors-report.test.mjs: the report instrument on a synthetic archive. The open set is the replay up
// to the cutoff and not later; a case closed before the cutoff is not open; the registry is the one recorded before the
// cutoff; the sample is reproducible, capped per deployer, and a census when the set is small; the sheet hides the
// signal; Wilson, kappa and the decision bands match hand values; the stop checks fire.
//
// Run: node scripts/stocks/impostors-report.test.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  rng, shuffle, wilson, cohenKappa, band, readStream, openAt, registryAt, collectorSeen, aggregates, capDraw, drawFlagged,
  controlPool, drawControls, buildSheet, parseLabels, splitCsv, score, CUTOFF, CENSUS_MAX, SAMPLE_N, CONTROLS_N,
} from './impostors-report.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  failures.push(line); console.log(line)
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'impostors-report-'))
const addr = (i) => '0x' + i.toString(16).padStart(40, '0')
const REG = '0xb2' + '0'.repeat(38)
const write = (rel, rows, tail = '') => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n' + tail) }
const row = (event, a, at, extra = {}) => ({ _schema_version: '1.0', chain_id: 8453, event, at, source: 'observed', rule_version: 'impostor-strong-v2', address: a,
  kind: 'registry_symbol', registry_symbol: 'NVDAc', registry_address: REG, first_seen_at: at, flagged_at: at, deployer: null, ...extra })

console.log('pure tools')
{
  const a = shuffle([1, 2, 3, 4, 5, 6, 7, 8], rng(7)), b = shuffle([1, 2, 3, 4, 5, 6, 7, 8], rng(7))
  check('the same seed shuffles the same way', JSON.stringify(a) === JSON.stringify(b))
  check('a shuffle keeps every element', a.slice().sort().join() === '1,2,3,4,5,6,7,8')
  const w = wilson(85, 100)
  check('Wilson 85/100 matches the hand value', Math.abs(w.lo - 0.7672) < 0.001 && Math.abs(w.hi - 0.9069) < 0.001, JSON.stringify(w))
  check('Wilson of nothing is null', wilson(0, 0).lo === null)
  check('kappa of identical lists is 1', cohenKappa(['a', 'b', 'a'], ['a', 'b', 'a']) === 1)
  check('kappa is undefined when both give one label to everything', cohenKappa(['a', 'a'], ['a', 'a']) === null)
  const k = cohenKappa(['y', 'y', 'n', 'n'], ['y', 'n', 'n', 'n'])
  check('kappa matches the hand value', Math.abs(k - 0.5) < 1e-9, String(k))
  check('bands: 0.85 publishes, 0.6 flagged only, below stops', band(0.85) === 'publish_flagged_with_precision' && band(0.6) === 'flagged_lookalikes_only' && band(0.59) === 'stop' && band(null) === 'no_measurement')
  check('CSV split handles quotes and commas', JSON.stringify(splitCsv('L001,"a, ""b""",x')) === JSON.stringify(['L001', 'a, "b"', 'x']))
}

console.log('the archive up to the cutoff')
const X = addr(1), Y = addr(2), Z = addr(3), W = addr(4)
const caseRows = [
  row('opened', X, '2026-11-14T00:00:00Z', { deployer: '0x' + 'd1'.repeat(20) }),
  row('opened', Y, '2026-11-15T00:00:00Z'),
  row('gone', Y, '2026-11-20T00:00:00Z', { gone_reason: 'no_longer_matches' }),
  row('opened', Z, '2026-11-28T00:00:00Z'), // after the cutoff
  row('opened', W, '2026-11-10T00:00:00Z', { source: 'backfilled', flagged_at: null, backfill_source: 'x', kind: 'registry_name' }),
  { ...row('opened', addr(9), '2026-11-14T00:00:00Z'), chain_id: 46630 }, // another chain
]
write('history/cases-2026-11-14.jsonl', caseRows, '{"torn')
write('history/registry-2026-11-10.jsonl', [
  { chain_id: 8453, issuer: 'coinbase', fetched_at: '2026-11-10T00:00:00Z', body: [{ address: REG, symbol: 'NVDAc', name: 'NVIDIA Corporation' }] },
  { chain_id: 8453, issuer: 'coinbase', fetched_at: '2026-11-28T00:00:00Z', body: [] },
])
{
  const c = readStream(path.join(tmp, 'history'), 'cases-')
  check('a torn LAST line of the newest file is not counted as damage', c.torn === 0 && c.rows.length === caseRows.length)
  write('history2/cases-2026-11-13.jsonl', [caseRows[0]], '{"torn')
  write('history2/cases-2026-11-14.jsonl', [caseRows[1]])
  check('a torn last line of an older file is damage', readStream(path.join(tmp, 'history2'), 'cases-').torn === 1)
  const withTicker = [...caseRows, row('opened', addr(8), '2026-11-14T00:00:00Z', { kind: 'ticker' })]
  check('an unpublished kind is never flagged', !openAt(withTicker, CUTOFF).has(addr(8)))
  const open = openAt(c.rows, CUTOFF)
  check('open at the cutoff: replay before it, this chain only, closed cases out', [...open.keys()].sort().join() === [X, W].sort().join(), [...open.keys()].join())
  const reg = registryAt(readStream(path.join(tmp, 'history'), 'registry-').rows, CUTOFF)
  check('the registry is the last snapshot before the cutoff', reg.records.length === 1 && reg.records[0].issuer === 'coinbase')
}

console.log('aggregates and stops')
write('ds/static/token-static-2026-11-14.jsonl', [
  { token_address: X, symbol: 'NVDAc', name: 'x', observed_at: '2026-11-14T00:00:00Z' },
  { token_address: addr(5), symbol: 'nvda', name: 'moon', observed_at: '2026-11-14T00:00:00Z' },
  { token_address: addr(6), symbol: 'nvda', name: 'late', observed_at: '2026-11-27T00:00:01Z' },
])
write('ds/static/token-static-2026-11-27.jsonl', [{ token_address: addr(7), symbol: 'nvda', name: 'after', observed_at: '2026-11-27T01:00:00Z' }])
{
  const rows = readStream(path.join(tmp, 'history'), 'cases-').rows
  const open = openAt(rows, CUTOFF)
  const registry = registryAt(readStream(path.join(tmp, 'history'), 'registry-').rows, CUTOFF)
  const { seen, torn } = await collectorSeen(path.join(tmp, 'ds'), CUTOFF)
  check('the collector is read only before the cutoff', seen.has(X) && seen.has(addr(5)) && !seen.has(addr(6)) && !seen.has(addr(7)) && torn === 0)
  const agg = aggregates({ caseRows: rows, open, registry, seen, currentItems: [{ address: X }, { address: W }, { address: Z }] })
  check('the headline is the open set', agg.open_at_cutoff === 2)
  check('kinds are counted', agg.by_kind.registry_symbol === 1 && agg.by_kind.registry_name === 1)
  check('backfilled and sweep-only shares', agg.backfilled_open === 1 && agg.sweep_only_open === 1)
  check('the flow counts observed openings in the window by week', agg.first_flagged_by_week.length === 2 && agg.first_flagged_by_week[0].collector === 1 && agg.first_flagged_by_week[0].sweep_only === 1)
  check('closures in the window are counted with their reason', agg.closed_in_window.gone.no_longer_matches === 1 && agg.closed_in_window.listed === 0)
  check('replaying the whole archive equals the list on disk', agg.integrity.replay_now_matches_list === true && !agg.stops.s2_replay_mismatch)
  check('a clean synthetic run has no stop', agg.stop === false, JSON.stringify(agg.stops))
  check('the top list names the company from the registry', agg.top_imitated[0].company === 'NVIDIA Corporation')
  const out = JSON.stringify(agg)
  check('the aggregates print no address of a token outside the registry', ![X, Y, Z, W].some((a) => out.includes(a)))
  const bad = aggregates({ caseRows: rows, open: new Map([...open, [REG, { ...row('opened', REG, '2026-11-14T00:00:00Z'), kind: 'issuer_name_suffix' }]]), registry, seen, currentItems: [{ address: X }], archiveTorn: 1 })
  check('an unreadable list is a stop, not a pass', aggregates({ caseRows: rows, open, registry, seen, currentItems: null }).stops.s2_replay_mismatch)
  const closedSuffix = [...rows, row('opened', addr(20), '2026-11-14T00:00:00Z', { kind: 'issuer_name_suffix' }), row('gone', addr(20), '2026-11-15T00:00:00Z', { kind: 'issuer_name_suffix' })]
  check('a suffix case on Base stops the run even when it has closed', aggregates({ caseRows: closedSuffix, open, registry, seen, currentItems: [{ address: X }, { address: W }, { address: Z }] }).stops.s4_issuer_name_suffix_on_base)
  check('stops fire: registry address open, suffix on Base, torn archive, replay mismatch',
    bad.stops.s3_registry_address_open && bad.stops.s5_torn && bad.stops.s2_replay_mismatch && bad.stop)
  const pool = controlPool(seen, registry, open)
  check('controls are ticker-only tokens, never an open case', pool.length === 1 && pool[0].address === addr(5))
}

console.log('the sample')
{
  const small = new Map(Array.from({ length: CENSUS_MAX }, (_, i) => [addr(100 + i), { address: addr(100 + i), deployer: null }]))
  check('at the census size every case is taken', drawFlagged(small).length === CENSUS_MAX)
  const big = new Map(Array.from({ length: CENSUS_MAX + 50 }, (_, i) => [addr(1000 + i), { address: addr(1000 + i), deployer: i < 100 ? '0x' + 'dd'.repeat(20) : null }]))
  const s1 = drawFlagged(big), s2 = drawFlagged(big)
  check('above it a random sample of the fixed size', s1.length === SAMPLE_N)
  check('the draw is reproducible', s1.map((x) => x.address).join() === s2.map((x) => x.address).join())
  check('at most 3 per deployer', s1.filter((x) => x.deployer).length <= 3)
  const capped = capDraw(Array.from({ length: 10 }, (_, i) => ({ address: addr(i), deployer: 'same' })), 5, 3, rng(1))
  check('when the cap prevents n the draw returns what it could', capped.length === 3)
  const ctl = drawControls(Array.from({ length: 60 }, (_, i) => ({ address: addr(5000 + i), deployer: null })))
  check('controls drawn at their fixed size', ctl.length === CONTROLS_N)
}

console.log('the sheet and the score')
{
  const registry = { records: [{ address: REG, symbol: 'NVDAc', name: 'NVIDIA Corporation', issuer: 'coinbase' }] }
  const hex = (s) => '0x' + (32).toString(16).padStart(64, '0') + s.length.toString(16).padStart(64, '0') + Buffer.from(s).toString('hex').padEnd(64, '0')
  const flagged = [{ ...row('opened', X, '2026-11-14T00:00:00Z'), text_evidence: { symbol_return: hex('NVDAc'), name_return: hex('Chain Name') } },
    { ...row('opened', W, '2026-11-10T00:00:00Z', { source: 'backfilled', flagged_at: null, kind: 'registry_name' }), name: 'Collector, "Name"' }]
  const controls = [{ address: addr(5), symbol: 'nvda', name: 'moon', deployer: null, registry_symbol: 'NVDAc' }]
  const { csv, key } = buildSheet(flagged, controls, registry)
  const head = csv.split('\n')[0]
  check('the sheet shows no kind, group, date or deployer', !/kind|group|flagged|deployer|first_seen/.test(head), head)
  check('text from the chain is preferred, and its source stays in the key, not the sheet', csv.includes('Chain Name') && !/,chain,|,collector,/.test(csv) && Object.values(key).some((k) => k.text_source === 'chain'))
  check('collector text is quoted safely', csv.includes('"Collector, ""Name"""'))
  check('the key holds group, kind and out-of-sample', Object.values(key).filter((k) => k.group === 'flagged').length === 2 &&
    Object.values(key).some((k) => k.out_of_sample) && Object.values(key).some((k) => k.group === 'flagged' && !k.out_of_sample))
  const ids = Object.keys(key).sort()
  const mk = (labels) => 'id,label,subcode\n' + ids.map((id, i) => `${id},${labels[i]}`).join('\n') + '\n'
  const A = parseLabels(mk(['confirmed_mimicry,', 'not_mimicry,other_issuer', 'unsure,']))
  const B = parseLabels(mk(['confirmed_mimicry,', 'confirmed_mimicry,', 'unsure,']))
  const s = score(key, A, B)
  check('a disagreement without adjudication becomes unsure', s.disagreements === 1 && s.adjudicated === 0)
  check('unsure counts against precision in the primary figure', s.precision.n === Object.values(key).filter((k) => k.group === 'flagged').length)
  const F = parseLabels(`id,label,subcode\n${ids[1]},not_mimicry,other_issuer\n`)
  const s2 = score(key, A, B, F)
  check('adjudication is used where given', s2.adjudicated === 1)
  check('subgroups under the minimum are not reported', s2.by_kind.registry_symbol.reported === false && s2.out_of_sample.reported === false)
  let threw = false
  try { parseLabels('id,label\nL001,scam\n') } catch (_) { threw = true }
  check('a label outside the rubric is refused', threw)
  threw = false
  try { score(key, A, parseLabels('id,label\n' + ids[0] + ',unsure\n')) } catch (_) { threw = true }
  check('missing labels are refused', threw)
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
