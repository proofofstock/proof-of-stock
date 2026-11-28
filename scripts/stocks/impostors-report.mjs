// scripts/stocks/impostors-report.mjs: the instrument of the public report on flagged look-alikes of tokenized stocks on
// Base. The method, the window, the sample rule and the decision rule were written BEFORE the run, in the operator's
// pre-registration (outside this repository); this file implements exactly that and nothing else.
//
// ⚠ BASE ONLY. The script refuses any other chain.
// ⚠ AGGREGATES ON STDOUT. The default mode prints counts and shares only: no address, symbol, name or deployer of any
//   token outside the registry. The labelling sheet (--sheet) is a row export: it is written to a file, never printed,
//   and only after the operator has the data owner's permission for it.
// ⚠ "FLAGGED" IS THE ARCHIVE'S WORD, NOT A VERDICT. A flagged token is an open case of the append-only case archive
//   (evm/core/stocks/history.mjs, H1) replayed up to the cutoff: a claim with evidence. Precision comes only from
//   labels (--score).
//
// Modes:
//   node scripts/stocks/impostors-report.mjs --chain=base [--root=<our data root>] [--token-dataset=<dir>]
//       the aggregates and the stop checks, as one JSON object on stdout
//   ... --sheet=<dir>
//       also writes <dir>/sheet.csv (what a labeller sees: no signal, no kind, no date, no deployer) and <dir>/key.json
//       (which rows are flagged and of what kind: kept away from labellers)
//   node scripts/stocks/impostors-report.mjs --score --key=<key.json> --labels-a=<csv> --labels-b=<csv> [--final=<csv>]
//       precision with its Wilson interval, Cohen's kappa, errors by subcode, the decision band
//   A labels CSV is `id,label,subcode` with label confirmed_mimicry | not_mimicry | unsure and subcode empty or
//   other_issuer. --final holds the adjudicated label for the ids where A and B disagree.

import fs from 'node:fs'
import path from 'node:path'
import { isEntryPoint } from '../lib/invoked-directly.mjs'
import { eachJsonl, dayFiles } from '../lib/jsonl.mjs'
import { resemblance } from '../../evm/core/stocks/impostor.mjs'
import { replayCases } from '../../evm/core/stocks/history.mjs'
import { nameLabel, symbolLabel } from '../../evm/core/stocks/untrusted-text.mjs'
import { decodeText } from './text-evidence.mjs'
import { dataRoot, tokenDataset as tokenDatasetOf } from './data-roots.mjs'

// ── Fixed before the run ─────────────────────────────────────────────────────────────────────────────────────────────
export const CHAIN = 'base'
export const CHAIN_ID = 8453
export const CUTOFF = Date.parse('2026-11-27T00:00:00Z')
export const WINDOW_START = Date.parse('2026-11-13T00:00:00Z')
export const SEED = 20261127
export const CENSUS_MAX = 150
export const SAMPLE_N = 100
export const PER_DEPLOYER_CAP = 3
export const CONTROLS_N = 25
export const PUBLISHED_KINDS = Object.freeze(['registry_symbol', 'issuer_name_suffix', 'registry_name'])
export const LABELS = Object.freeze(['confirmed_mimicry', 'not_mimicry', 'unsure'])
export const SUBCODES = Object.freeze(['', 'other_issuer'])
export const MIN_SUBGROUP = 30
export const BANDS = Object.freeze({ publish: 0.85, flagged_only: 0.60 })
const DAY = 86_400_000
const EXPLORER = 'https://basescan.org/token/'

// ── Small pure tools ─────────────────────────────────────────────────────────────────────────────────────────────────

/** A seeded generator (mulberry32): the same seed draws the same sample on any machine. */
export function rng (seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Fisher-Yates on a copy. */
export function shuffle (arr, rand) {
  const a = arr.slice()
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
  return a
}

/** Wilson score interval at 95%. */
export function wilson (k, n, z = 1.959963984540054) {
  if (!n) return { p: null, lo: null, hi: null }
  const p = k / n, z2 = z * z
  const den = 1 + z2 / n, mid = (p + z2 / (2 * n)) / den
  const half = (z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n))) / den
  return { p, lo: Math.max(0, mid - half), hi: Math.min(1, mid + half) }
}

/** Cohen's kappa of two label lists of equal length. */
export function cohenKappa (a, b) {
  const n = a.length
  if (!n || n !== b.length) return null
  const cats = [...new Set([...a, ...b])]
  let agree = 0
  for (let i = 0; i < n; i++) if (a[i] === b[i]) agree++
  const po = agree / n
  let pe = 0
  for (const c of cats) pe += (a.filter((x) => x === c).length / n) * (b.filter((x) => x === c).length / n)
  return pe === 1 ? null : (po - pe) / (1 - pe) // undefined when both label everything alike
}

export function band (lo) {
  if (lo == null) return 'no_measurement'
  if (lo >= BANDS.publish) return 'publish_flagged_with_precision'
  if (lo >= BANDS.flagged_only) return 'flagged_lookalikes_only'
  return 'stop'
}

// ── The archive ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Rows of one archive stream with the count of unreadable lines (history.mjs readRows skips them silently). */
export function readStream (dir, prefix) {
  let names; try { names = fs.readdirSync(dir) } catch (e) { if (e && e.code === 'ENOENT') return { rows: [], torn: 0 }; throw e }
  const rows = []
  let torn = 0
  // Any unreadable line is damage, except a torn LAST line of the newest file: a writer may be appending it right now.
  const files = names.filter((n) => n.startsWith(prefix) && n.endsWith('.jsonl')).sort()
  files.forEach((f, fi) => {
    const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n')
    const newest = fi === files.length - 1
    lines.forEach((l, i) => {
      if (!l) return
      try { rows.push(JSON.parse(l)) } catch { if (!newest || lines.slice(i + 1).some(Boolean)) torn++ }
    })
  })
  return { rows, torn }
}

const before = (iso, ms) => { const t = Date.parse(iso); return Number.isFinite(t) && t < ms }

/** The open cases at `cutoff`: the replay of the rows written before it, of this chain. */
export function openAt (rows, cutoff, chainId = CHAIN_ID) {
  const open = replayCases(rows.filter((r) => r && r.chain_id === chainId && before(r.at, cutoff)))
  for (const [a, c] of open) if (!PUBLISHED_KINDS.includes(c.kind)) open.delete(a) // only the published kinds are flagged
  return open
}

/** The issuer registry as the archive last recorded it before `cutoff`, as records resemblance() accepts. */
export function registryAt (rows, cutoff, chainId = CHAIN_ID) {
  let last = null
  for (const r of rows) if (r && r.chain_id === chainId && before(r.fetched_at, cutoff) && (!last || Date.parse(r.fetched_at) >= Date.parse(last.fetched_at))) last = r
  if (!last || !Array.isArray(last.body)) return null
  return { fetched_at: last.fetched_at, records: last.body.map((x) => ({ address: String(x.address).toLowerCase(), symbol: x.symbol ?? null, name: x.name ?? null, issuer: last.issuer || 'coinbase' })) }
}

// ── The token dataset, read only up to the cutoff ────────────────────────────────────────────────────────────────────

/** Every token the collector saw before `cutoff`: address -> { symbol, name, deployer }. */
export async function collectorSeen (tokenDataset, cutoff) {
  const seen = new Map()
  let torn = 0
  const lastDay = new Date(cutoff - 1).toISOString().slice(0, 10)
  for (const f of dayFiles(tokenDataset, 'static', 'token-static-')) {
    if (path.basename(f).slice('token-static-'.length, 'token-static-'.length + 10) > lastDay) continue
    try {
      torn += await eachJsonl(f, (o) => {
        const a = String(o.token_address || '').toLowerCase()
        if (!/^0x[0-9a-f]{40}$/.test(a) || !before(o.observed_at, cutoff)) return
        let t = seen.get(a)
        if (!t) { t = { symbol: null, name: null, deployer: null }; seen.set(a, t) }
        if (t.symbol == null && o.symbol) t.symbol = String(o.symbol)
        if (t.name == null && o.name) t.name = String(o.name)
        if (t.deployer == null && o.deployer) t.deployer = String(o.deployer).toLowerCase()
      })
    } catch (_) { torn++ }
  }
  return { seen, torn }
}

// ── Aggregates (prereg §6) and stop checks (§7) ──────────────────────────────────────────────────────────────────────

const share = (k, n) => (n ? k / n : null)

export function aggregates ({ caseRows, open, registry, seen, currentItems = null, archiveTorn = 0, datasetTorn = 0, cutoff = CUTOFF, windowStart = WINDOW_START }) {
  const cases = [...open.values()]
  const n = cases.length
  const regSet = new Set((registry?.records || []).map((r) => r.address))
  const company = new Map((registry?.records || []).map((r) => [r.symbol, r.name]))

  const byKind = {}
  for (const c of cases) byKind[c.kind] = (byKind[c.kind] || 0) + 1

  const bySym = new Map()
  for (const c of cases) { const k = c.registry_symbol || '(none)'; bySym.set(k, (bySym.get(k) || 0) + 1) }
  const top = [...bySym].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10)
    .map(([sym, cnt]) => ({ registry_symbol: sym, company: company.get(sym) ?? null, in_registry_at_cutoff: company.has(sym), open_cases: cnt }))

  const byDep = new Map()
  let noDeployer = 0
  for (const c of cases) { if (!c.deployer) { noDeployer++; continue } byDep.set(c.deployer, (byDep.get(c.deployer) || 0) + 1) }
  const topDep = Math.max(0, ...byDep.values())

  const sweepOnly = (a) => !seen.has(a)
  const inWindow = (r) => before(r.at, cutoff) && !before(r.at, windowStart) && r.chain_id === CHAIN_ID
  const weeks = []
  for (let s = windowStart; s < cutoff; s += 7 * DAY) weeks.push({ from: new Date(s).toISOString(), to: new Date(Math.min(s + 7 * DAY, cutoff)).toISOString(), collector: 0, sweep_only: 0 })
  const closed = { listed: 0, gone: {} }
  for (const r of caseRows) {
    if (!inWindow(r)) continue
    if (r.event === 'opened' && r.source === 'observed' && PUBLISHED_KINDS.includes(r.kind)) {
      const w = weeks[Math.floor((Date.parse(r.at) - windowStart) / (7 * DAY))]
      if (w) w[sweepOnly(r.address) ? 'sweep_only' : 'collector']++
    } else if (r.event === 'listed') closed.listed++
    else if (r.event === 'gone') { const k = r.gone_reason || 'unstated'; closed.gone[k] = (closed.gone[k] || 0) + 1 }
  }

  const firstRegName = caseRows.filter((r) => r.chain_id === CHAIN_ID && r.kind === 'registry_name').map((r) => r.at).sort()[0] || null
  const backfilled = cases.filter((c) => c.source === 'backfilled').length
  const sweepOpen = cases.filter((c) => sweepOnly(c.address)).length

  // Integrity (§7.2): the whole archive replayed now equals the list on disk now, as sets.
  let replayMatches = null
  if (currentItems) {
    const now = replayCases(caseRows.filter((r) => r.chain_id === CHAIN_ID))
    const cur = new Set(currentItems.map((it) => String(it.address).toLowerCase()))
    replayMatches = now.size === cur.size && [...now.keys()].every((a) => cur.has(a))
  }

  const baseRows = caseRows.filter((r) => r.chain_id === CHAIN_ID && before(r.at, cutoff))
  const stops = {
    s2_replay_mismatch: replayMatches !== true, // an unreadable list is no proof of equality
    s3_registry_address_open: cases.some((c) => regSet.has(c.address)),
    s4_issuer_name_suffix_on_base: baseRows.some((r) => r.kind === 'issuer_name_suffix'), // anywhere in the archive, closed cases too
    s5_torn: archiveTorn > 0 || datasetTorn > 0,
    unpublished_kind_in_archive: baseRows.some((r) => !PUBLISHED_KINDS.includes(r.kind)),
    no_registry_at_cutoff: !registry,
  }

  return {
    chain: CHAIN, cutoff: new Date(cutoff).toISOString(), window_start: new Date(windowStart).toISOString(),
    registry_fetched_at: registry?.fetched_at ?? null, registry_records: registry?.records.length ?? null,
    open_at_cutoff: n,
    by_kind: byKind,
    backfilled_open: backfilled, backfilled_share: share(backfilled, n),
    sweep_only_open: sweepOpen, sweep_only_share: share(sweepOpen, n),
    top_imitated: top,
    deployers: { distinct: byDep.size, open_without_deployer: noDeployer, top_deployer_cases: topDep, top_deployer_share: share(topDep, n) },
    first_flagged_by_week: weeks,
    closed_in_window: closed,
    registry_name_first_event_at: firstRegName,
    integrity: { replay_now_matches_list: replayMatches, archive_torn_lines: archiveTorn, dataset_torn: datasetTorn },
    stops, stop: Object.values(stops).some(Boolean),
    sample_plan: n <= CENSUS_MAX ? { mode: 'census', n } : { mode: 'random', n: SAMPLE_N, per_deployer_cap: PER_DEPLOYER_CAP, seed: SEED },
  }
}

// ── The sample (prereg §4) ───────────────────────────────────────────────────────────────────────────────────────────

/** Draw up to `n` from `pool` (sorted by address first), at most `cap` per deployer; a null deployer is its own. */
export function capDraw (pool, n, cap, rand) {
  const sorted = pool.slice().sort((a, b) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0))
  const per = new Map()
  const out = []
  for (const it of shuffle(sorted, rand)) {
    if (out.length >= n) break
    const d = it.deployer || `self:${it.address}`
    if ((per.get(d) || 0) >= cap) continue
    per.set(d, (per.get(d) || 0) + 1)
    out.push(it)
  }
  return out
}

export function drawFlagged (open, seed = SEED) {
  const pool = [...open.values()]
  if (pool.length <= CENSUS_MAX) return pool.slice().sort((a, b) => (a.address < b.address ? -1 : 1))
  return capDraw(pool, SAMPLE_N, PER_DEPLOYER_CAP, rng(seed))
}

/** Controls: tokens the collector saw that resemble a listed stock by ticker only, not flagged. */
export function controlPool (seen, registry, open) {
  const out = []
  for (const [address, t] of seen) {
    if (open.has(address) || !(t.symbol || t.name)) continue
    const r = resemblance({ address, symbol: t.symbol, name: t.name }, registry.records)
    if (r && r.kind === 'ticker') out.push({ address, symbol: t.symbol, name: t.name, deployer: t.deployer, registry_symbol: r.registry_symbol })
  }
  return out
}

export function drawControls (pool, seed = SEED) {
  return capDraw(pool, CONTROLS_N, PER_DEPLOYER_CAP, rng(seed ^ 0x5bd1e995))
}

const textOf = (c) => {
  const ev = c.text_evidence
  const s = ev ? decodeText(ev.symbol_return) : null
  const nm = ev ? decodeText(ev.name_return) : null
  if (s != null || nm != null) return { symbol: s, name: nm, source: 'chain' }
  return { symbol: c.symbol ?? null, name: c.name ?? null, source: 'collector' }
}

const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }

/** The sheet a labeller sees and the key kept from them. Flagged and controls are mixed in one seeded order. */
export function buildSheet (flagged, controls, registry, seed = SEED) {
  const company = new Map(registry.records.map((r) => [r.symbol, r.name]))
  const items = [
    ...flagged.map((c) => ({ c, group: 'flagged', text: textOf(c) })),
    ...controls.map((c) => ({ c, group: 'control', text: { symbol: c.symbol, name: c.name, source: 'collector' } })),
  ].sort((a, b) => (a.c.address < b.c.address ? -1 : 1))
  const mixed = shuffle(items, rng(seed ^ 0x9e3779b9))
  // No text source column: only flagged rows can carry chain text, so it would tell the group. The key keeps it.
  const header = ['id', 'address', 'symbol', 'name', 'nearest_listed_symbol', 'nearest_company', 'explorer', 'label', 'subcode']
  const lines = [header.join(',')]
  const key = {}
  mixed.forEach((it, i) => {
    const id = 'L' + String(i + 1).padStart(3, '0')
    const sym = it.c.registry_symbol || null
    lines.push([id, it.c.address, symbolLabel(it.text.symbol), nameLabel(it.text.name), sym, company.get(sym) ?? '', EXPLORER + it.c.address, '', ''].map(csvCell).join(','))
    key[id] = { group: it.group, text_source: it.text.source, kind: it.group === 'flagged' ? it.c.kind : null,
      out_of_sample: it.group === 'flagged' && it.c.source === 'observed' && it.c.flagged_at != null && !before(it.c.flagged_at, WINDOW_START) }
  })
  return { csv: lines.join('\n') + '\n', key }
}

// ── Scoring (prereg §4.5, §4.6, §5) ──────────────────────────────────────────────────────────────────────────────────

export function parseLabels (csv) {
  const rows = csv.split(/\r?\n/).filter(Boolean)
  const head = rows.shift().split(',').map((s) => s.trim())
  const iId = head.indexOf('id'), iL = head.indexOf('label'), iS = head.indexOf('subcode')
  if (iId < 0 || iL < 0) throw new Error('labels CSV needs id and label columns')
  const out = new Map()
  for (const r of rows) {
    // ids and labels never contain commas; a quoted name column is skipped by taking the last columns from the header
    const cells = splitCsv(r)
    const label = (cells[iL] || '').trim(), sub = iS >= 0 ? (cells[iS] || '').trim() : ''
    if (!LABELS.includes(label)) throw new Error(`bad label for ${cells[iId]}: ${label.slice(0, 40)}`)
    if (!SUBCODES.includes(sub)) throw new Error(`bad subcode for ${cells[iId]}: ${sub.slice(0, 40)}`)
    out.set(cells[iId].trim(), { label, subcode: sub })
  }
  return out
}

export function splitCsv (line) {
  const out = []
  let cur = '', q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += ch }
    else if (ch === '"') q = true
    else if (ch === ',') { out.push(cur); cur = '' }
    else cur += ch
  }
  out.push(cur)
  return out
}

export function score (key, A, B, final = new Map()) {
  const ids = Object.keys(key).sort()
  const missing = ids.filter((id) => !A.has(id) || !B.has(id))
  if (missing.length) throw new Error(`labels missing for ${missing.length} ids`)
  const finalOf = (id) => {
    const a = A.get(id), b = B.get(id)
    if (a.label === b.label) return { label: a.label, subcode: a.subcode || b.subcode }
    return final.get(id) || { label: 'unsure', subcode: '' }
  }
  const kappa = cohenKappa(ids.map((id) => A.get(id).label), ids.map((id) => B.get(id).label))
  const flagged = ids.filter((id) => key[id].group === 'flagged')
  const precisionOf = (sel) => {
    const f = sel.map(finalOf)
    const conf = f.filter((x) => x.label === 'confirmed_mimicry').length
    const unsure = f.filter((x) => x.label === 'unsure').length
    return { n: sel.length, confirmed: conf, primary: wilson(conf, sel.length), excluding_unsure: wilson(conf, sel.length - unsure) }
  }
  const primary = precisionOf(flagged)
  const byKind = {}
  for (const k of new Set(flagged.map((id) => key[id].kind))) {
    const sel = flagged.filter((id) => key[id].kind === k)
    byKind[k] = sel.length >= MIN_SUBGROUP ? precisionOf(sel) : { n: sel.length, reported: false }
  }
  const oos = flagged.filter((id) => key[id].out_of_sample)
  const errors = {}
  for (const id of flagged) { const f = finalOf(id); if (f.label !== 'confirmed_mimicry') { const k = f.label + (f.subcode ? ':' + f.subcode : ''); errors[k] = (errors[k] || 0) + 1 } }
  const controls = ids.filter((id) => key[id].group === 'control')
  return {
    labelled: ids.length, flagged: flagged.length, controls: controls.length,
    disagreements: ids.filter((id) => A.get(id).label !== B.get(id).label).length,
    adjudicated: ids.filter((id) => A.get(id).label !== B.get(id).label && final.has(id)).length,
    kappa,
    precision: primary,
    by_kind: byKind,
    out_of_sample: oos.length >= MIN_SUBGROUP ? precisionOf(oos) : { n: oos.length, reported: false },
    errors_by_label: errors,
    controls_labelled_mimicry_internal: controls.filter((id) => finalOf(id).label === 'confirmed_mimicry').length,
    band: band(primary.primary.lo),
  }
}

// ── Entry point ──────────────────────────────────────────────────────────────────────────────────────────────────────

if (isEntryPoint(import.meta.url)) {
  const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').slice(k.length + 3) || null
  const flag = (k) => process.argv.includes(`--${k}`)
  const run = async () => {
    if (flag('score')) {
      const key = JSON.parse(fs.readFileSync(arg('key'), 'utf8'))
      const A = parseLabels(fs.readFileSync(arg('labels-a'), 'utf8'))
      const B = parseLabels(fs.readFileSync(arg('labels-b'), 'utf8'))
      const F = arg('final') ? parseLabels(fs.readFileSync(arg('final'), 'utf8')) : new Map()
      console.log(JSON.stringify(score(key, A, B, F), null, 2))
      return
    }
    const chain = arg('chain')
    if (chain !== CHAIN) throw new Error('this report is Base only: pass --chain=base')
    const root = path.resolve(dataRoot(chain, { arg: arg('root') }) || '.')
    const dataset = path.resolve(tokenDatasetOf(chain, { arg: arg('token-dataset') }) || '.')
    const hist = path.join(root, 'stock-peg', 'history')
    const cases = readStream(hist, 'cases-')
    const reg = readStream(hist, 'registry-')
    const registry = registryAt(reg.rows, CUTOFF)
    const open = openAt(cases.rows, CUTOFF)
    const { seen, torn } = await collectorSeen(dataset, CUTOFF)
    let currentItems = null
    try { currentItems = JSON.parse(fs.readFileSync(path.join(root, 'stock-peg', 'impostors.json'), 'utf8')).items } catch (_) { /* reported as null */ }
    const agg = aggregates({ caseRows: cases.rows, open, registry, seen, currentItems, archiveTorn: cases.torn + reg.torn, datasetTorn: torn })
    const out = arg('sheet')
    if (out && agg.stop) { agg.sheet = { refused: 'a stop check fired: no sample is drawn' }; process.exitCode = 2 }
    else if (out && registry) {
      const flagged = drawFlagged(open)
      const controls = drawControls(controlPool(seen, registry, open))
      const { csv, key } = buildSheet(flagged, controls, registry)
      fs.mkdirSync(out, { recursive: true })
      fs.writeFileSync(path.join(out, 'sheet.csv'), csv)
      fs.writeFileSync(path.join(out, 'key.json'), JSON.stringify(key, null, 2))
      agg.sheet = { dir: out, rows: Object.keys(key).length, flagged: flagged.length, controls: controls.length }
    }
    console.log(JSON.stringify(agg, null, 2))
  }
  run().catch((e) => { console.error('[impostors-report] ' + (e && e.message || e)); process.exitCode = 1 })
}
