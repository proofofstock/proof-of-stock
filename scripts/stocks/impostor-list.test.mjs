// scripts/stocks/impostor-list.test.mjs: the list holds only strong claims, never a registry token, with the official
// contract beside each; weak ticker borrowing is counted, not listed; the file is written whole; GeckoTerminal pools
// come back in DexScreener's shape and merge without duplicates.
//
// Run: node scripts/stocks/impostor-list.test.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { buildImpostorList, writeAtomically, historyNotMigrated, DatasetMissing, INTERNAL_FILE, MAX_INTERNAL_CANDIDATES } from './impostor-list.mjs'
import { geckoToPairs, mergePairs } from './gecko-pools.mjs'
import { COINBASE_URL } from '../../evm/core/stocks/registries.mjs'
import { RUN_BUDGET } from './impostor-buyers.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  failures.push(line); console.log(line)
}
const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'impostors-'))
const A = '0x' + 'aa'.repeat(20), X = '0x' + 'e1'.repeat(20), Y = '0x' + 'e2'.repeat(20), Z = '0x' + 'e3'.repeat(20)
const fetchImpl = async (url) => (String(url).startsWith(COINBASE_URL)
  ? { ok: true, status: 200, json: async () => ({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', multiplier: '1' }] }) }
  : { ok: false, status: 404, json: async () => ({}) })
const write = (rel, rows) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n') }
write('static/token-static-2026-11-01.jsonl', [
  { token_address: X, symbol: 'NVDAc', name: 'NVIDIA', observed_at: '2026-11-01T10:00:00Z', deployer: '0x' + 'd1'.repeat(20) },
  { token_address: Y, symbol: 'nvda', name: 'nvda to the moon', observed_at: '2026-11-01T11:00:00Z' },
  { token_address: Z, symbol: 'PEPE', name: 'Pepe', observed_at: '2026-11-01T12:00:00Z' },
  { token_address: A, symbol: 'NVDAc', name: 'NVIDIA', observed_at: '2026-11-01T09:00:00Z' },
])
write('static/token-static-2026-11-02.jsonl', [{ token_address: X, symbol: 'NVDAc', name: 'NVIDIA', observed_at: '2026-10-30T10:00:00Z' }])

console.log('the impostor list')
{
  const l = await buildImpostorList({ chain: 'base', tokenDataset: tmp, fetchImpl, now: () => Date.parse('2026-11-08T12:00:00Z') })
  check('only the strong claim is listed', l.items.length === 1 && l.items[0].address === X && l.items[0].kind === 'registry_symbol')
  check('it names the official contract it imitates', l.items[0].registry_address === A && l.items[0].registry_symbol === 'NVDAc')
  check('the registry token itself is never listed', !l.items.some((i) => i.address === A))
  check('weak ticker borrowing is counted, not listed', l.counts.ticker === 1 && !l.items.some((i) => i.address === Y))
  check('first seen is the earliest sighting across files', l.items[0].first_seen_at === '2026-10-30T10:00:00.000Z')
  check('the file says a listing is a claim, not a verdict', /not a verdict/.test(l.note))
  check('every resembling token is named from our dataset, ticker borrowers included', l.names[X][0] === 'NVDAc' && l.names[Y][1] === 'nvda to the moon' && !l.names[Z] && !l.names[A])
  const f = path.join(tmp, 'stock-peg', 'impostors.json')
  writeAtomically(f, l)
  check('written whole, with no temporary file left', JSON.parse(fs.readFileSync(f, 'utf8')).items.length === 1 && !fs.readdirSync(path.dirname(f)).some((n) => n.includes('.tmp-')))
}

console.log('a deployer the backfill found later')
{
  const root = path.join(tmp, 'sidecar')
  const w = (rel, rows) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n') }
  w('static/token-static-2026-11-01.jsonl', [{ token_address: X, symbol: 'NVDAc', name: 'NVIDIA', observed_at: '2026-11-01T10:00:00Z' }])
  w('deployers/token-deployer-2026-11-03.jsonl', [{ token_address: X, deployer: null, status: 'miss' }, { token_address: X, deployer: '0x' + 'D2'.repeat(20), status: 'found' }])
  const l = await buildImpostorList({ chain: 'base', tokenDataset: root, fetchImpl, now: () => Date.parse('2026-11-08T12:00:00Z') })
  check('a deployer missing from token-static is taken from the backfill sidecar', l.items[0].deployer === '0x' + 'd2'.repeat(20), String(l.items[0].deployer))
}

console.log('the internal radar signals (W2-static)')
{
  // Synthetic Coinbase registry on the full prefix, so the prefix signals are on.
  const CB = '0xb2' + '0'.repeat(24) + '11aa22bb33cc44'
  const COPY = '0xb2' + '0'.repeat(18) + '70' + '0'.repeat(4) + '11aa22bb33cc44' // one middle char changed, symbol copied
  const VAN = '0xb2' + '0'.repeat(5) + 'f'.repeat(33) // partial vanity prefix only
  const FRESH = '0xb2' + '0'.repeat(21) + '5'.repeat(17) // unlisted full prefix
  const TAIL = '0x' + 'de'.repeat(17) + '33cc44' // lookalike tail, no name at all
  const PLAIN = '0x' + 'e4'.repeat(20)
  const fx = async (url) => (String(url).startsWith(COINBASE_URL)
    ? { ok: true, status: 200, json: async () => ({ tokens: [{ contract_address: CB, symbol: 'NVDAc', name: 'NVIDIA', multiplier: '1' }] }) }
    : { ok: false, status: 404, json: async () => ({}) })
  const root = path.join(tmp, 'radar')
  const w = (rel, rows) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n') }
  w('static/token-static-2026-11-01.jsonl', [
    { token_address: COPY, symbol: 'NVDAc', name: 'NVIDIA', observed_at: '2026-11-01T10:00:00Z' },
    { token_address: VAN, symbol: 'PEPE', name: 'Pepe', observed_at: '2026-11-01T10:00:00Z' },
    { token_address: FRESH, symbol: 'AAPLc', name: 'Apple', observed_at: '2026-11-01T10:00:00Z' },
    { token_address: TAIL, observed_at: '2026-11-01T10:00:00Z' },
    { token_address: PLAIN, symbol: 'nvda', name: 'nvda dog', observed_at: '2026-11-01T10:00:00Z' },
    { token_address: CB, symbol: 'NVDAc', name: 'NVIDIA', observed_at: '2026-11-01T10:00:00Z' },
  ])
  const l = await buildImpostorList({ chain: 'base', tokenDataset: root, fetchImpl: fx, now: () => Date.parse('2026-11-08T12:00:00Z') })
  // names, registry_addresses (for the case archive, TZ §H1) and internal are split off by the entry point before
  // impostors.json is written, so the published file keeps exactly the legacy keys.
  const LEGACY_KEYS = 'generated_at,chain,chain_id,issuer,note,registry_records,tokens_scanned,torn_files,counts,listed,more,truncated,items,names,registry_addresses,internal'
  const ITEM_KEYS = 'address,symbol,name,kind,ticker,registry_symbol,registry_address,first_seen_at,deployer'
  check('the published list keeps today\'s keys; the radar sits only under `internal`', Object.keys(l).join() === LEGACY_KEYS, Object.keys(l).join())
  check('published items keep today\'s fields, with no signals on them', l.items.every((i) => Object.keys(i).join() === ITEM_KEYS))
  check('only the strong claim is published: a new signal adds nothing to items', l.items.length === 1 && l.items[0].address === COPY && l.items[0].kind === 'registry_symbol')
  check('the published counts are today\'s kinds only', Object.keys(l.counts).join() === 'registry_symbol,issuer_name_suffix,registry_name,name_and_symbol,ticker' && l.counts.ticker === 1)
  check('the names file gains no token flagged by an address signal only', !l.names[VAN] && !l.names[FRESH] && !l.names[TAIL])
  const I = l.internal
  check('the self-check is on for a registry on the full prefix', I.prefix_check.active === true)
  check('a published item\'s internal signals are recorded beside it, internally', I.item_signals[COPY].map((s) => s.kind).join() === 'address_lookalike,vanity_prefix_partial')
  const cand = Object.fromEntries(I.internal_candidates.map((c) => [c.address, c.signals.map((s) => s.kind).join()]))
  check('tokens flagged only by a new signal are internal candidates', cand[VAN] === 'vanity_prefix_partial' && cand[FRESH] === 'unlisted_full_prefix' && cand[TAIL] === 'address_lookalike' && !cand[COPY] && !cand[PLAIN])
  check('the registry token is never a candidate', !cand[CB] && !I.item_signals[CB])
  check('signal counts aggregate every token', I.signal_counts.address_lookalike === 2 && I.signal_counts.vanity_prefix_partial === 2 && I.signal_counts.unlisted_full_prefix === 1, JSON.stringify(I.signal_counts))
  check('the internal file is named internal and capped', /internal/.test(INTERNAL_FILE) && I.truncated === false && MAX_INTERNAL_CANDIDATES > 0)
  const off = await buildImpostorList({ chain: 'base', tokenDataset: tmp, fetchImpl, now: () => Date.parse('2026-11-08T12:00:00Z') })
  check('a registry address off the prefix turns the prefix signals off, visibly', off.internal.prefix_check.active === false && off.internal.prefix_check.reason === 'registry_address_without_full_prefix')
}

console.log('GeckoTerminal pools')
{
  const body = { data: [
    { attributes: { address: '0xPOOL' + '0'.repeat(36), name: 'NVDAc / USDC 0.05%', base_token_price_usd: '187.1', reserve_in_usd: '845712.45', volume_usd: { h24: '1000' } }, relationships: { base_token: { data: { id: 'base_' + A } }, quote_token: { data: { id: 'base_0x' + '11'.repeat(20) } }, dex: { data: { id: 'aero-slipstream-base' } } } },
    { attributes: { name: 'broken' }, relationships: {} },
  ] }
  const p = geckoToPairs(body)
  check('a pool comes back in DexScreener shape', p.length === 1 && p[0].baseToken.address === A && p[0].priceUsd === 187.1 && p[0].liquidity.usd === 845712.45 && p[0].quoteToken.symbol === 'USDC' && p[0].dexId === 'aero-slipstream-base')
  check('a pool without an address or base is skipped', p.every((x) => x.pairAddress && x.baseToken.address))
  const q = geckoToPairs({ data: [{ attributes: { address: '0x' + '9'.repeat(40), name: 'USDC / NVDAc', base_token_price_usd: '1', quote_token_price_usd: '187.3', base_token_price_quote_token: '0.00534', reserve_in_usd: '50000' }, relationships: { base_token: { data: { id: 'base_0x' + '11'.repeat(20) } }, quote_token: { data: { id: 'base_' + A } } } }] })
  check('a pool where the token is the quote side carries its own USD price', q[0].quotePriceUsd === 187.3 && q[0].priceNative === 0.00534 && q[0].quoteToken.address === A)
  const merged = mergePairs([{ pairAddress: p[0].pairAddress.toUpperCase().replace('0X', '0x') }], p)
  check('merging drops a pool both sources listed', merged.length === 1)
}

{
  let n = 0
  const pages = async () => { n++; if (n === 1) { const body = { data: Array.from({ length: 20 }, (_, i) => ({ attributes: { address: '0x' + String(i).padStart(40, '0'), base_token_price_usd: '1', reserve_in_usd: '20000' }, relationships: { base_token: { data: { id: 'base_' + A } } } })) }; return { ok: true, status: 200, json: async () => body, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(body)).buffer } }; return { ok: false, status: 429, json: async () => ({}) } }
  const { readGeckoPools } = await import('./gecko-pools.mjs')
  const r = await readGeckoPools(pages, 'base', A, { paceMs: 0 })
  check('a later page refused keeps the pages read and says there may be more', r.pairs.length === 20 && r.more === true)
  let threw = false
  try { await readGeckoPools(async () => ({ ok: false, status: 429, json: async () => ({}) }), 'base', A, { paceMs: 0 }) } catch (_) { threw = true }
  check('a refused first page throws, so the caller keeps the DexScreener list', threw)
}

console.log('the units')
{
  const unit = fs.readFileSync(path.join(ROOT, 'deployment', 'systemd', 'stp-impostors.service'), 'utf8')
  const timer = fs.readFileSync(path.join(ROOT, 'deployment', 'systemd', 'stp-impostors.timer'), 'utf8')
  check('the service runs from the deployed release, both chains, one failure not skipping the other', /WorkingDirectory=\/opt\/stp\/current/.test(unit) && /--chain=base/.test(unit) && /--chain=robinhood/.test(unit) && !/impostor-list\.mjs --chain=base[^;]*&&/.test(unit))
  // Every hour (owner, 06.12): a copy on Robinhood Chain can be bought in six hours. Two runs must never overlap: the
  // service's timeout ends a stuck one before the next hour.
  const timeoutMin = Number((/^TimeoutStartSec=(\d+)min$/m.exec(unit) || [])[1])
  check('the timer fires the service every hour, at minute 23', /^Unit=stp-impostors\.service$/m.test(timer) && /^OnCalendar=\*-\*-\* \*:23:00$/m.test(timer) && /^Persistent=true$/m.test(timer), timer)
  check('a run is ended before the next hour starts another', /^Type=oneshot$/m.test(unit) && timeoutMin > 0 && timeoutMin < 60, String(timeoutMin))
  // 09.12: a slow Robinhood list ate the buyers' time and systemd killed the last step. Each step has its own budget.
  const exec = (/^ExecStart=(.*)$/m.exec(unit) || [])[1] || ''
  const steps = exec.replace(/^\/bin\/sh -c 'rc=0; /, '').replace(/ exit \$\$rc'$/, '').split(/;\s*/).filter(Boolean)
  const budgetOf = (st) => { const m = /^\/usr\/bin\/timeout --kill-after=(\d+)s (\d+)m \/usr\/bin\/node /.exec(st); return m ? { kill: Number(m[1]), min: Number(m[2]) } : null }
  const budgets = steps.map(budgetOf)
  check('four steps (a list of each chain, then its buyers), every one under its own timeout, failing the unit and never the next step', steps.length === 4 && budgets.every(Boolean) && steps.every((st) => / \|\| rc=1$/.test(st)) && /impostor-list\.mjs --chain=base/.test(steps[0]) && /impostor-buyers\.mjs --chain=base/.test(steps[1]) && /impostor-list\.mjs --chain=robinhood/.test(steps[2]) && /impostor-buyers\.mjs --chain=robinhood/.test(steps[3]), JSON.stringify(steps))
  const total = budgets.filter(Boolean).reduce((a, b) => a + b.min + Math.ceil(b.kill / 60), 0)
  check('...the budgets, with their kill grace, sum to less than TimeoutStartSec: systemd never kills a step, a budget does', budgets.every(Boolean) && total < timeoutMin, `${total} ${timeoutMin}`)
  check('...and a buyers step has time past its own run budget', budgets[1] && budgets[3] && budgets[1].min * 60e3 > RUN_BUDGET.ms && budgets[3].min * 60e3 > RUN_BUDGET.ms)
}

console.log('our data root and the token dataset (deployment/CUTOVER.md)')
{
  const ds = path.join(tmp, 'token-dataset'), ours = path.join(tmp, 'pos')
  const put = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text) }
  check('nothing to migrate when the token dataset holds no case archive', historyNotMigrated(ours, ds) === false)
  put(path.join(ds, 'stock-peg', 'history', 'cases-2026-11-10.jsonl'), '{}\n')
  check('a case archive left behind at the old place, none at ours: the history is refused', historyNotMigrated(ours, ds) === true)
  fs.mkdirSync(path.join(ours, 'stock-peg', 'history'), { recursive: true })
  check('...an empty history directory at ours is still not a migrated one', historyNotMigrated(ours, ds) === true)
  put(path.join(ours, 'stock-peg', 'history', 'cases-2026-11-10.jsonl'), '{}\n')
  check('...and once it is copied, the history is written again', historyNotMigrated(ours, ds) === false)
  check('the old single root (both the same) is never refused', historyNotMigrated(ds, ds + path.sep) === false)
  const odd = path.join(tmp, 'unreadable')
  put(path.join(odd, 'stock-peg', 'history'), 'not a directory')
  check('an old history that cannot be read counts as one that may exist: refused', historyNotMigrated(path.join(tmp, 'fresh'), odd) === true)
  put(path.join(ds, 'static', 'token-static-2026-11-01.jsonl'), JSON.stringify({ token_address: X, symbol: 'NVDAc', name: 'NVIDIA', observed_at: '2026-11-01T10:00:00Z' }) + '\n')
  const before = fs.readdirSync(ds, { recursive: true }).sort().join()
  const l = await buildImpostorList({ chain: 'base', tokenDataset: ds, fetchImpl, now: () => Date.parse('2026-11-08T12:00:00Z') })
  check('the list is built from the token dataset and writes nothing into it', l.items.some((i) => i.address === X) && fs.readdirSync(ds, { recursive: true }).sort().join() === before)
  let threw = false
  try { await buildImpostorList({ chain: 'base', fetchImpl }) } catch (e) { threw = /tokenDataset is required/.test(e.message) }
  check('without a token dataset it refuses instead of reading the working directory', threw)
}

console.log('a token dataset that is not there (03.12.2026: a server move left its link out for one run)')
{
  let asked = 0
  const counting = async (...a) => { asked++; return fetchImpl(...a) }
  const refusal = async (dir) => { try { await buildImpostorList({ chain: 'base', tokenDataset: dir, fetchImpl: counting }); return null } catch (e) { return e } }
  const gone = await refusal(path.join(tmp, 'no-such-dataset'))
  check('a missing dataset directory refuses with DatasetMissing', gone instanceof DatasetMissing && /token-static/.test(gone.message), gone && gone.message)
  const bare = path.join(tmp, 'bare-dataset'); fs.mkdirSync(bare, { recursive: true })
  check('...so does one with no static directory', (await refusal(bare)) instanceof DatasetMissing)
  fs.mkdirSync(path.join(bare, 'static')); fs.writeFileSync(path.join(bare, 'static', 'README'), 'not a day file\n')
  check('...and one whose static directory holds no token-static day file', (await refusal(bare)) instanceof DatasetMissing)
  check('...before the issuer registry is even read', asked === 0)
  const empty = path.join(tmp, 'empty-dataset'); fs.mkdirSync(path.join(empty, 'static'), { recursive: true })
  fs.writeFileSync(path.join(empty, 'static', 'token-static-2026-12-03.jsonl'), '')
  const e1 = await refusal(empty)
  check('day files with no token row (a crashed writer left them empty) refuse too', e1 instanceof DatasetMissing && /gave no token row/.test(e1.message), e1 && e1.message)
  // A day file that cannot be read at all: a directory under a day file's name fails every read on every system.
  const unreadable = path.join(tmp, 'unreadable-dataset'); fs.mkdirSync(path.join(unreadable, 'static', 'token-static-2026-12-03.jsonl'), { recursive: true })
  const e2 = await refusal(unreadable)
  check('...and so do day files none of which can be read', e2 instanceof DatasetMissing && /1 could not be read whole/.test(e2.message), e2 && e2.message)
  // A day that saw only issuer-listed tokens is a quiet day, not a missing dataset: it builds, and lists nothing.
  const quiet = path.join(tmp, 'quiet-dataset'); fs.mkdirSync(path.join(quiet, 'static'), { recursive: true })
  fs.writeFileSync(path.join(quiet, 'static', 'token-static-2026-12-03.jsonl'), JSON.stringify({ token_address: A, symbol: 'NVDAc', name: 'NVIDIA', observed_at: '2026-12-03T10:00:00Z' }) + '\n')
  const q = await refusal(quiet)
  check('a dataset whose rows are all issuer-listed tokens still builds', q === null, q && q.message)

  // The entry point, as the unit runs it: nothing it wrote before may change, the history least of all.
  const root = path.join(tmp, 'pos-root'), peg = path.join(root, 'stock-peg')
  const kept = { 'impostors.json': '{"listed":3}', 'stock-names.json': '{"count":5}', [INTERNAL_FILE]: '{"candidates":1}', 'history/cases-2026-12-03.jsonl': '{"event":"opened"}\n' }
  for (const [f, text] of Object.entries(kept)) { fs.mkdirSync(path.dirname(path.join(peg, f)), { recursive: true }); fs.writeFileSync(path.join(peg, f), text) }
  const run = spawnSync(process.execPath, [path.join(HERE, 'impostor-list.mjs'), '--chain=robinhood', `--root=${root}`, `--token-dataset=${path.join(tmp, 'no-such-dataset')}`],
    { encoding: 'utf8', env: { ...process.env, POS_SYMBOL_SWEEP: '0', POS_POOL_SWEEP: '0' }, timeout: 60_000 })
  check('the run fails the unit', run.status === 1, `status ${run.status}`)
  check('...says so in the journal', /ALARM robinhood: no token-static day file/.test(run.stderr) && /history are not written/.test(run.stderr), run.stderr.slice(0, 300))
  check('...and leaves the list, the names, the internal file and the history exactly as they were, with no file added',
    Object.entries(kept).every(([f, text]) => fs.readFileSync(path.join(peg, f), 'utf8') === text) &&
    fs.readdirSync(peg, { recursive: true }).map(String).sort().join() === ['history', ...Object.keys(kept).map((f) => f.split('/').join(path.sep))].sort().join())
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
