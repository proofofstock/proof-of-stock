// scripts/stocks/impostor-list.mjs: the tokens in our dataset that present themselves as an issuer-listed stock they are
// not, written as one small JSON file the public passport site can show (apps/stocks-web.mjs reads it).
//
// A oneshot on a timer (deployment/systemd/stp-impostors.{service,timer}), every 6 hours: it walks every static
// day file of a chain, which takes minutes on Robinhood, so it never runs on a request path.
//
// ⚠ ONLY THE STRONG CLAIMS ARE LISTED (evm/core/stocks/impostor.mjs): the exact issuer symbol (`NVDAc`) and the issuer's
// naming convention ("… Robinhood Token"). A memecoin that borrows a ticker is counted, not listed, publishing it as an
// impostor would accuse it of something it may not be doing.
// ⚠ A LISTED TOKEN IS A CLAIM WITH EVIDENCE, NOT A VERDICT. Each item carries what it imitates and the official
// contract, so a reader can check; the file says the same in `note`.
//
// Output: <root>/stock-peg/impostors.json, and <root>/stock-peg/stock-names.json, the symbol and name, from the token
// dataset, of every token that resembles an issuer token in any way (ticker borrowers included), so the public site can
// name a token outside the registry without asking anyone (apps/stocks-web.mjs makes no outbound call for a name).
// Both are written to a temporary file and renamed, so a reader never sees half of one.
// Usage: node scripts/stocks/impostor-list.mjs --chain=base|robinhood [--root=<our data root>] [--token-dataset=<dir>]
//   --token-dataset is only READ: its static/token-static-* and deployers/token-deployer-* day files, and only the fields
//   in scripts/stocks/data-roots.mjs TOKEN_DATASET_FIELDS. --root receives <root>/stock-peg/. Defaults and env:
//   scripts/stocks/data-roots.mjs (our root /var/lib/pos/<chain>, the token dataset /var/lib/stp/<chain>).

import fs from 'node:fs'
import path from 'node:path'
import { isEntryPoint } from '../lib/invoked-directly.mjs'
import { eachJsonl, dayFiles } from '../lib/jsonl.mjs'
import { resemblance, resemblances, prefixSelfCheck, RESEMBLANCE_KINDS, ADDRESS_SIGNAL_KINDS } from '../../evm/core/stocks/impostor.mjs'
import { CHAINS } from './stock-peg.mjs'
import { recordCases, pendingCaseAddresses } from '../../evm/core/stocks/history.mjs'
import { readTextEvidence } from './text-evidence.mjs'
import { validateV2 } from '../../schemas/v2/validate.mjs'
import { dataRoot, tokenDataset as tokenDatasetOf } from './data-roots.mjs'
import { runSweep, readSweep, sweptForList } from './symbol-sweep.mjs'

export const STRONG_KINDS = Object.freeze(['registry_symbol', 'issuer_name_suffix', 'registry_name'])
// A safety cap on the file, not a display limit: the site's verify lookup is built from every item (the API pages them).
export const MAX_ITEMS = 20_000
export const MAX_NAMES = 100_000
// The internal radar file (W2-static). Nothing under apps/ reads it; it stays internal until W2c (docs/stocks-truth-layer-tz.md).
export const INTERNAL_FILE = 'impostor-signals.internal.json'
export const MAX_INTERNAL_CANDIDATES = 5_000

/** The token dataset has no day file: the list is not built, and nothing is written. */
export class DatasetMissing extends Error {}

export async function buildImpostorList ({ chain, tokenDataset, fetchImpl = fetch, now = () => Date.now(), sweepState = null }) {
  const C = CHAINS[chain]
  if (!C) throw new Error(`unknown chain ${chain}`)
  if (!tokenDataset) throw new Error('tokenDataset is required: the directory of the token streams this list is built from')
  // A DATASET THAT IS NOT THERE IS NOT AN EMPTY MARKET. dayFiles() answers a missing directory with no files, and the
  // list built from nothing but the sweep would then say almost every look-alike is gone: the history would record each
  // as closed, the signal feed would publish it, and the site would stop flagging them. On 03.12.2026 a server move left
  // the dataset link out for one run and that is what happened. So no day file at all refuses before anything is read,
  // and day files that give no token row at all (empty, unreadable) refuse once read: the same nothing, arrived otherwise.
  const staticFiles = dayFiles(tokenDataset, 'static', 'token-static-')
  if (!staticFiles.length) throw new DatasetMissing(`no token-static day file under ${path.join(tokenDataset, 'static')}: the token dataset is missing or empty, so this list would drop every look-alike it holds`)
  const registry = await C.read(fetchImpl, { chainId: C.chainId })
  const regSet = new Set(registry.map((r) => r.address))
  const tok = new Map() // address → { symbol, name, first, deployer }
  let tornFiles = 0, tokenRows = 0
  for (const f of staticFiles) {
    try {
      // A damaged line in the middle may be a token this list now misses: the file counts as torn, so no case closes.
      const bad = await eachJsonl(f, (o) => {
        const a = String(o.token_address || '').toLowerCase()
        if (!/^0x[0-9a-f]{40}$/.test(a)) return
        tokenRows++
        if (regSet.has(a)) return
        const at = Date.parse(o.observed_at)
        let t = tok.get(a)
        if (!t) { t = { symbol: null, name: null, first: null, deployer: null }; tok.set(a, t) }
        if (t.symbol == null && o.symbol) t.symbol = String(o.symbol)
        if (t.name == null && o.name) t.name = String(o.name)
        if (t.deployer == null && o.deployer) t.deployer = String(o.deployer).toLowerCase()
        if (Number.isFinite(at) && (t.first == null || at < t.first)) t.first = at
      })
      if (bad) tornFiles++
    } catch (_) { tornFiles++ }
  }
  if (!tokenRows) throw new DatasetMissing(`${staticFiles.length} token-static day file(s) under ${path.join(tokenDataset, 'static')} gave no token row (${tornFiles} could not be read whole): the token dataset is empty, so this list would drop every look-alike it holds`)
  // Most tokens reach token-static before their deployer is known; the deployer backfill writes it later to its own
  // sidecar (docs/deployer-backfill-tz.md, deployers/token-deployer-*.jsonl). Only found rows fill a gap; a miss stays null.
  for (const f of dayFiles(tokenDataset, 'deployers', 'token-deployer-')) {
    try {
      await eachJsonl(f, (o) => {
        const t = tok.get(String(o.token_address || '').toLowerCase())
        if (t && t.deployer == null && o.deployer) t.deployer = String(o.deployer).toLowerCase()
      })
    } catch (_) { tornFiles++ }
  }
  // The symbol sweep (symbol-sweep.mjs): tokens the market lists under an issuer symbol that the dataset never saw, with
  // the text their contract returned on chain. They go through exactly the same rule below; nothing else changes.
  const sweptOnly = new Set()
  for (const [a, t] of sweptForList(sweepState, regSet)) {
    if (tok.has(a)) continue
    tok.set(a, { symbol: t.symbol, name: t.name, first: t.first, deployer: null })
    sweptOnly.add(a)
  }
  const counts = Object.fromEntries(RESEMBLANCE_KINDS.map((k) => [k, 0]))
  const items = []
  const names = {}
  let named = 0
  // W2-static's internal radar (evm/core/stocks/impostor.mjs, resemblances()). ⚠ It changes NOTHING above: the items,
  // counts and names keep coming from resemblance(), and the address signals go only into `internal`, which the entry
  // point writes to its own file that the site never reads, until W2c has measured their precision.
  const prefixCheck = prefixSelfCheck(registry, chain)
  const signalCounts = Object.fromEntries(ADDRESS_SIGNAL_KINDS.map((k) => [k, 0]))
  const itemSignals = {} // address of a published item → the internal signals it also carries
  const candidates = [] // tokens flagged by an internal signal only
  for (const [address, t] of tok) {
    const all = resemblances({ address, symbol: t.symbol, name: t.name }, registry, { chain, prefixCheck })
    const signals = all.hits.filter((h) => ADDRESS_SIGNAL_KINDS.includes(h.kind))
    for (const s of signals) signalCounts[s.kind]++
    const published = (t.symbol || t.name) ? resemblance({ address, symbol: t.symbol, name: t.name }, registry) : null
    if (signals.length) {
      const brief = signals.map((s) => ({ kind: s.kind, registry_symbol: s.registry_symbol, registry_address: s.registry_address, ...(s.zeros != null ? { zeros: s.zeros } : {}) }))
      if (published && STRONG_KINDS.includes(published.kind)) itemSignals[address] = brief
      else candidates.push({ address, symbol: t.symbol, name: t.name, signals: brief, name_kind: published ? published.kind : null,
        first_seen_at: t.first != null ? new Date(t.first).toISOString() : null, deployer: t.deployer })
    }
    const r = published // null for a token with neither symbol nor name, exactly as before
    if (!r) continue
    counts[r.kind]++
    if (named < MAX_NAMES) { names[address] = [t.symbol, t.name]; named++ }
    if (!STRONG_KINDS.includes(r.kind)) continue
    items.push({ address, symbol: t.symbol, name: t.name, kind: r.kind, ticker: r.ticker, registry_symbol: r.registry_symbol, registry_address: r.registry_address,
      first_seen_at: t.first != null ? new Date(t.first).toISOString() : null, deployer: t.deployer })
  }
  items.sort((a, b) => STRONG_KINDS.indexOf(a.kind) - STRONG_KINDS.indexOf(b.kind) || String(b.first_seen_at).localeCompare(String(a.first_seen_at)))
  return {
    generated_at: new Date(now()).toISOString(), chain, chain_id: C.chainId, issuer: C.issuer,
    note: 'Tokens outside the issuer registry whose symbol or name claims an issuer token. A claim with evidence, not a verdict.',
    registry_records: registry.length, tokens_scanned: tok.size, torn_files: tornFiles, counts,
    listed: Math.min(items.length, MAX_ITEMS), more: Math.max(0, items.length - MAX_ITEMS), truncated: items.length > MAX_ITEMS, items: items.slice(0, MAX_ITEMS),
    names,
    registry_addresses: regSet,
    internal: {
      generated_at: new Date(now()).toISOString(), chain, chain_id: C.chainId,
      note: 'INTERNAL. Address-level radar signals, not published until their precision is measured (docs/stocks-truth-layer-tz.md §W2c).',
      prefix_check: prefixCheck, signal_counts: signalCounts, item_signals: itemSignals,
      candidates: candidates.length, truncated: candidates.length > MAX_INTERNAL_CANDIDATES,
      // Coverage of the token dataset: what only the sweep found. A strong look-alike here is one the collector missed.
      sweep: { tokens_only_swept: sweptOnly.size, listed_only_swept: items.filter((it) => sweptOnly.has(it.address)).map((it) => it.address).sort() },
      internal_candidates: candidates.slice(0, MAX_INTERNAL_CANDIDATES),
    },
  }
}

/** The names file the site reads: address → [symbol, name] for every token that resembles an issuer token. */
export function namesFile (list) {
  return { generated_at: list.generated_at, chain: list.chain, chain_id: list.chain_id, count: Object.keys(list.names).length, names: list.names }
}

/**
 * True when the token dataset still holds (or may hold: unreadable) a case archive (stock-peg/history/, our pre-12.11 location) and our own root
 * has none: the archive was not copied over (deployment/CUTOVER.md). Writing then would start a second, backfilled
 * history beside the real one, which an append-only archive cannot undo, so the entry point refuses.
 */
export function historyNotMigrated (root, dataset) {
  if (path.resolve(root) === path.resolve(dataset)) return false
  // 'yes', 'no', or 'unknown' when the directory exists but cannot be read: then the answer is not known, so it refuses.
  const has = (dir) => {
    try { return fs.readdirSync(path.join(dir, 'stock-peg', 'history')).some((f) => f.endsWith('.jsonl')) ? 'yes' : 'no' } catch (e) { return e && e.code === 'ENOENT' ? 'no' : 'unknown' }
  }
  return has(dataset) !== 'no' && has(root) !== 'yes'
}

export function writeAtomically (file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  fs.writeFileSync(tmp, JSON.stringify(obj))
  fs.renameSync(tmp, file)
}

if (isEntryPoint(import.meta.url)) {
  const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').slice(k.length + 3) || null
  const chain = arg('chain')
  const root = path.resolve(dataRoot(chain, { arg: arg('root') }) || '.')
  const dataset = path.resolve(tokenDatasetOf(chain, { arg: arg('token-dataset') }) || '.')
  const at = Date.now()
  // The symbol sweep first; a failed sweep withholds nothing: the list is built from the dataset and the earlier finds.
  const pegDir = path.join(root, 'stock-peg')
  try { console.log('[stock-impostors] sweep ' + JSON.stringify(await runSweep({ chain, chainCfg: CHAINS[chain], dir: pegDir }))) } catch (e) { console.error('[stock-impostors] WARN symbol sweep failed: ' + String(e && e.message || e).slice(0, 200)) }
  let built
  try { built = await buildImpostorList({ chain, tokenDataset: dataset, now: () => at, sweepState: readSweep(pegDir) }) } catch (e) {
    // The public files, the internal file and the history all stay as the last good run left them (only the sweep, which
    // ran first, has kept its own finds). On Linux and Windows a write to stderr through a pipe is synchronous, so the
    // alarm line is in the journal before the process exits.
    if (e instanceof DatasetMissing) { console.error(`[stock-impostors] ALARM ${chain}: ${e.message}; the list, names, internal file and history are not written`); process.exit(1) }
    throw e
  }
  const { names, internal, registry_addresses: registryAddresses, ...list } = built
  if (internal.sweep.listed_only_swept.length) console.log('[stock-impostors] coverage ' + JSON.stringify({ chain, listed_only_by_sweep: internal.sweep.listed_only_swept.length, tokens_only_swept: internal.sweep.tokens_only_swept }))
  writeAtomically(path.join(root, 'stock-peg', 'impostors.json'), list)
  writeAtomically(path.join(root, 'stock-peg', 'stock-names.json'), namesFile({ ...list, names }))
  writeAtomically(path.join(root, 'stock-peg', INTERNAL_FILE), internal)
  console.log('[stock-impostors] ' + JSON.stringify({ chain, scanned: list.tokens_scanned, counts: list.counts, listed: list.listed, torn_files: list.torn_files,
    prefix_check: internal.prefix_check.active ? 'on' : `off:${internal.prefix_check.reason}` }))
  // The self-check firing on Base means Coinbase changed its deploy pattern: say it loudly in the journal.
  if (chain === 'base' && !internal.prefix_check.active) console.error('[stock-impostors] ALARM prefix signals off: ' + internal.prefix_check.reason)
  // H1: the case archive (docs/stocks-truth-layer-tz.md §H). After the public files, so a failure here never withholds
  // the list; but it fails the unit, because a gap in an append-only history cannot be filled later.
  try {
    if (historyNotMigrated(root, dataset)) throw new Error(`${dataset}/stock-peg/history has a case archive and ${root}/stock-peg/history has none: copy it first (deployment/CUTOVER.md); nothing written to the history`)
    // Spec G: what the chain itself returns for symbol() and name() of each newly flagged contract, at one block.
    const pending = pendingCaseAddresses({ root, list, registry: registryAddresses, chainId: CHAINS[chain].chainId, at })
    const textEvidence = pending.length ? await readTextEvidence({ chain, chainId: CHAINS[chain].chainId, addresses: pending, collector: new Map(list.items.map((it) => [it.address, { symbol: it.symbol, name: it.name }])) }) : new Map()
    const h = recordCases({ root, list, registry: registryAddresses, chainId: CHAINS[chain].chainId, at, validate: validateV2, log: console.error, textEvidence })
    if (pending.length) console.log('[stock-impostors] text evidence ' + JSON.stringify({ chain, asked: pending.length, read: textEvidence.size }))
    console.log('[stock-impostors] history ' + JSON.stringify({ chain, ...h }))
    if (h.invalid) process.exitCode = 1
  } catch (e) { console.error('[stock-impostors] ALARM case archive not written: ' + (e && e.message || e)); process.exitCode = 1 }
}
