// scripts/stocks/impostor-list.mjs: the tokens in our dataset that present themselves as an issuer-listed stock they are
// not, written as one small JSON file the public passport site can show (apps/stocks-web.mjs reads it).
//
// A oneshot on a timer (deployment/systemd/stp-impostors.{service,timer}), every hour: it walks every static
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
//   STP_CO_ISSUERS_DIR: where the site keeps its co-issuer lists (read only here; see readCoListed).
//   --creators-dir: where the buyers step keeps each look-alike's creator read from the chain (impostor-buyers.mjs
//   CREATORS_FILE; default its private state directory). Read only.
//
// ⚠ THE DEPLOYER IS THE CHAIN'S CREATOR WHERE IT IS KNOWN (11.12). The token dataset names a deployer for a minority of
//   tokens, and none for a token found by the symbol or pool sweep, so same_deployer_impostors (apps/stocks-web.mjs)
//   undercounted: a batch of look-alikes from one address showed as unrelated. The buyers step reads the sender of each
//   look-alike's creation transaction once and keeps it privately; this list takes it as `deployer` before the dataset's
//   (where both were known they agreed). Still never published: the site keeps only the count.

import fs from 'node:fs'
import path from 'node:path'
import { isEntryPoint } from '../lib/invoked-directly.mjs'
import { installRpcUsage } from '../lib/rpc-usage.mjs'
import { eachJsonl, dayFiles } from '../lib/jsonl.mjs'
import { resemblances, prefixSelfCheck, RESEMBLANCE_KINDS, ADDRESS_SIGNAL_KINDS, STRONG_RESEMBLANCE_KINDS } from '../../evm/core/stocks/impostor.mjs'
import { CHAINS } from './stock-peg.mjs'
import { recordCases, pendingCaseAddresses, ownRecorded } from '../../evm/core/stocks/history.mjs'
import { readMirror } from './issuer-mirror.mjs'
import { ownGuard, factoryCompleteTo, sightingOf } from './issuers-own.mjs'
import { readCaseEvidence } from './text-read-all.mjs'
import { fillDecimals } from './impostor-decimals.mjs'
import { validateV2 } from '../../schemas/v2/validate.mjs'
import { dataRoot, tokenDataset as tokenDatasetOf } from './data-roots.mjs'
import { runSweep, readSweep, sweptForList } from './symbol-sweep.mjs'
import { runPoolSweep, readPoolState, RUN_BUDGET, BACKFILL_BUDGET, POOL_SWEEP_ON, runDeadlineMs, BACKFILL_DEADLINE_MS, RETRY_TRIES } from './pool-sweep.mjs'
import { CO_ISSUERS } from '../../evm/core/stocks/issuers.mjs'
import { readKeptCoList } from '../../apps/stocks-co-issuers.mjs'
import { readCreators, STATE_ROOT } from './impostor-buyers.mjs'

export const STRONG_KINDS = STRONG_RESEMBLANCE_KINDS
// A safety cap on the file, not a display limit: the site's verify lookup is built from every item (the API pages them).
export const MAX_ITEMS = 20_000
export const MAX_NAMES = 100_000
// The internal radar file (W2-static). Nothing under apps/ reads it; it stays internal until W2c (docs/stocks-truth-layer-tz.md).
export const INTERNAL_FILE = 'impostor-signals.internal.json'
export const MAX_INTERNAL_CANDIDATES = 5_000

/** The token dataset has no day file: the list is not built, and nothing is written. */
export class DatasetMissing extends Error {}

// The step's deadline (10.12): the Robinhood step ran past its 23-minute timeout and the list was not written for hours.
// The unit gives each chain's list step a timeout (STEP_MS; impostor-list.test.mjs holds it equal to the timeouts in
// deployment/systemd/stp-impostors.service). The tokens are checked until LIST_RESERVE_MS before it; what is left is deferred: those
// tokens keep the previous run's entry, the next run checks them first (DEFERRED_FILE), and no case closes this run.
// So the list is written before the timeout even when the checking is slow. A run that checked NOTHING is a failed run
// (publishOutcome): nothing is written, so the old list goes stale and reads as unknown, never as a fresh list of
// carried entries. Deferring two runs in a row is an ALARM: the step no longer fits its budget.
export const STEP_MS = Object.freeze({ base: 15 * 60_000, robinhood: 23 * 60_000 })
export const LIST_RESERVE_MS = 4 * 60_000
export const DEFERRED_FILE = 'impostor-deferred.json'
/** When the checking must stop, for a step that started at `startedAt`: Infinity for a chain with no step budget. */
export const listDeadline = (chain, startedAt) => (STEP_MS[chain] ? startedAt + STEP_MS[chain] - LIST_RESERVE_MS : Infinity)
// The sweeps run before the checking, in the same step (12.12: on Base the symbol sweep took the whole step at the runs
// where GeckoTerminal was due, so the list checked nothing, was not written, and the unit failed). They now end
// CHECK_MIN_MS before the checking must stop, whatever they still had to ask: the symbol sweep first, by `symbol`, then
// the pool sweep, by `sweeps` (its own part, runDeadlineMs, if that is shorter). What a sweep did not ask, its cursor
// keeps for the next run; the checking is never skipped for it.
export const CHECK_MIN_MS = 3 * 60_000
/** The sweeps' deadlines for a step that started at `startedAt`: { symbol, sweeps } (Infinity for a chain with no step budget). */
export function sweepPlan (chain, startedAt, poolMs = 0) {
  const sweeps = listDeadline(chain, startedAt) - CHECK_MIN_MS
  return { sweeps, symbol: Math.max(startedAt, sweeps - Math.max(0, poolMs || 0)) }
}
// The clock is read once per this many tokens, not per token.
const CLOCK_EVERY = 256

/**
 * What the entry point does with a built list: `write` false when the run checked no token of a non-empty dataset
 * (the deadline came before the loop); `level` 'alarm' for that, and for a second run in a row that deferred tokens.
 */
export function publishOutcome ({ checked, deferred, tokens_scanned: scanned }, deferredBefore = 0) {
  if (scanned > 0 && !checked) return { write: false, level: 'alarm' }
  if (deferred > 0) return { write: true, level: deferredBefore > 0 ? 'alarm' : 'warn' }
  return { write: true, level: 'ok' }
}

/** What a run writes to DEFERRED_FILE. `pool_sweep`: whether the pool sweep was on in this run, so that stp-health tells a
 * list built with the sweep switched off from one before which the sweep did not run (health-check.mjs poolSweepChecks). */
export const deferredRecord = (chain, generatedAt, addresses, env = process.env) => ({ generated_at: generatedAt, chain, addresses, pool_sweep: Boolean(POOL_SWEEP_ON[chain]?.(env)) })

/** The addresses the last run deferred, from <pegDir>/DEFERRED_FILE; empty when there is none or it cannot be read. */
export function readDeferred (pegDir, chain) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(pegDir, DEFERRED_FILE), 'utf8'))
    if (!j || j.chain !== chain || !Array.isArray(j.addresses)) return []
    return j.addresses.map((a) => String(a).toLowerCase()).filter((a) => /^0x[0-9a-f]{40}$/.test(a))
  } catch (_) { return [] }
}

/** The last list this chain published, for the deferred tokens' entries; empty when there is none or it cannot be read. */
export function readPrevious (pegDir) {
  const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(pegDir, f), 'utf8')) } catch (_) { return null } }
  const list = read('impostors.json'), names = read('stock-names.json')
  return { items: Array.isArray(list?.items) ? list.items : [], names: names && typeof names.names === 'object' && names.names ? names.names : {} }
}

export async function buildImpostorList ({ chain, tokenDataset, fetchImpl = fetch, now = () => Date.now(), sweepState = null, poolState = null,
  deadlineAt = Infinity, clock = Date.now, previous = null, carryFirst = [], creators = {}, own = ownGuard({ chain, mirror: null }) }) {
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
  // The pool sweep (pool-sweep.mjs, 08.12): the tokens of the pools it has read so far from the pool contracts' own
  // events (new pools first, 28.12), kept when the chain text resembles a listed token. The same shape, the same rule.
  const sweptOnly = new Set(), pooledOnly = new Set()
  for (const [st, only] of [[sweepState, sweptOnly], [poolState, pooledOnly]]) {
    for (const [a, t] of sweptForList(st, regSet)) {
      if (tok.has(a)) continue
      tok.set(a, { symbol: t.symbol, name: t.name, first: t.first, deployer: null })
      only.add(a)
    }
  }
  // The creator read from the chain, where the buyers step has it: the deployer, before the dataset's (see the header).
  let fromChain = 0
  for (const [a, c] of Object.entries(creators || {})) {
    const t = tok.get(String(a).toLowerCase()), who = String(c && c.creator || '').toLowerCase()
    if (t && /^0x[0-9a-f]{40}$/.test(who)) { t.deployer = who; fromChain++ }
  }
  const counts = Object.fromEntries(RESEMBLANCE_KINDS.map((k) => [k, 0]))
  const items = []
  const undecided = []
  const spared = (address, kind, seenAt) => { const why = own(address, kind, seenAt); if (why === 'factory_undecided') undecided.push(address); return why !== null }
  const names = {}
  let named = 0
  // W2-static's internal radar (evm/core/stocks/impostor.mjs, resemblances()). ⚠ It changes NOTHING above: the items,
  // counts and names keep coming from resemblance(), and the address signals go only into `internal`, which the entry
  // point writes to its own file that the site never reads, until W2c has measured their precision.
  const prefixCheck = prefixSelfCheck(registry, chain)
  const signalCounts = Object.fromEntries(ADDRESS_SIGNAL_KINDS.map((k) => [k, 0]))
  const itemSignals = {} // address of a published item → the internal signals it also carries
  const candidates = [] // tokens flagged by an internal signal only
  // Last run's deferred tokens first, then the rest in dataset order; each checked once.
  const carried = new Set([...carryFirst].filter((a) => tok.has(a)))
  const order = [...carried]
  for (const a of tok.keys()) if (!carried.has(a)) order.push(a)
  let checked = 0
  for (; checked < order.length; checked++) {
    if (checked % CLOCK_EVERY === 0 && clock() >= deadlineAt) break
    const address = order[checked], t = tok.get(address)
    const all = resemblances({ address, symbol: t.symbol, name: t.name }, registry, { chain, prefixCheck })
    const signals = all.hits.filter((h) => ADDRESS_SIGNAL_KINDS.includes(h.kind))
    for (const s of signals) signalCounts[s.kind]++
    // resemblance() is the first name hit of the same rules (impostor.mjs nameHits); taken from `all`, not computed twice.
    const top = all.hits[0]
    const published = (t.symbol || t.name) && top && RESEMBLANCE_KINDS.includes(top.kind) ? top : null
    if (signals.length) {
      const brief = signals.map((s) => ({ kind: s.kind, registry_symbol: s.registry_symbol, registry_address: s.registry_address, ...(s.zeros != null ? { zeros: s.zeros } : {}) }))
      if (published && STRONG_KINDS.includes(published.kind)) itemSignals[address] = brief
      else candidates.push({ address, symbol: t.symbol, name: t.name, signals: brief, name_kind: published ? published.kind : null,
        first_seen_at: t.first != null ? new Date(t.first).toISOString() : null, deployer: t.deployer })
    }
    const r = published // null for a token with neither symbol nor name, exactly as before
    if (!r) continue
    if (named < MAX_NAMES) { names[address] = [t.symbol, t.name]; named++ }
    // The issuer's own token is no copy, and one that cannot be told from the issuer's own is not said to be one.
    if (spared(address, r.kind, t.first != null ? new Date(t.first).toISOString() : null)) continue
    counts[r.kind]++
    if (!STRONG_KINDS.includes(r.kind)) continue
    items.push({ address, symbol: t.symbol, name: t.name, kind: r.kind, ticker: r.ticker, registry_symbol: r.registry_symbol, registry_address: r.registry_address,
      first_seen_at: t.first != null ? new Date(t.first).toISOString() : null, deployer: t.deployer })
  }
  // The deferred tokens keep what the last published list said of them, so a listed copy stays listed and named.
  const deferred = order.slice(checked)
  if (deferred.length) {
    const prevItems = new Map((previous?.items || []).map((it) => [it?.address, it]))
    const prevNames = previous?.names || {}
    for (const a of deferred) {
      const last = prevItems.get(a), it = last && spared(a, last.kind, sightingOf(last)) ? null : last
      // Not carried: a copy the issuer has listed since, or one of a stock that left the registry (a stale previous list).
      if (it && STRONG_KINDS.includes(it.kind) && !regSet.has(a) && regSet.has(String(it.registry_address || '').toLowerCase())) items.push(it)
      if (Array.isArray(prevNames[a]) && named < MAX_NAMES && !(a in names)) { names[a] = prevNames[a]; named++ }
    }
  }
  // Newest first; a copy whose first time is unknown (null) last, never read as "null" above every date (audit, 09.12).
  items.sort((a, b) => STRONG_KINDS.indexOf(a.kind) - STRONG_KINDS.indexOf(b.kind) || (a.first_seen_at == null) - (b.first_seen_at == null) || String(b.first_seen_at).localeCompare(String(a.first_seen_at)))
  return {
    generated_at: new Date(now()).toISOString(), chain, chain_id: C.chainId, issuer: C.issuer,
    note: 'Tokens outside the issuer registry whose symbol or name claims an issuer token. A claim with evidence, not a verdict.',
    registry_records: registry.length, tokens_scanned: tok.size, torn_files: tornFiles, counts,
    // Tokens not checked this run (the step deadline): they keep the last list's entry, `counts` leaves them out, and no
    // case closes (history.mjs reads a list with deferred tokens as incomplete).
    deferred: deferred.length, checked,
    listed: Math.min(items.length, MAX_ITEMS), more: Math.max(0, items.length - MAX_ITEMS), truncated: items.length > MAX_ITEMS, items: items.slice(0, MAX_ITEMS),
    names,
    registry_addresses: regSet,
    deferred_addresses: deferred,
    // Named the issuer's way while the factory's record does not settle it: not listed, and their cases neither open nor close.
    undecided_addresses: undecided,
    internal: {
      generated_at: new Date(now()).toISOString(), chain, chain_id: C.chainId,
      note: 'INTERNAL. Address-level radar signals, not published until their precision is measured (docs/stocks-truth-layer-tz.md §W2c).',
      prefix_check: prefixCheck, signal_counts: signalCounts, item_signals: itemSignals,
      // How many tokens took their deployer from the chain's creation transaction (a count; the addresses stay unpublished).
      deployers_from_chain: fromChain,
      candidates: candidates.length, truncated: candidates.length > MAX_INTERNAL_CANDIDATES,
      // Coverage of the token dataset: what only the sweep found. A strong look-alike here is one the collector missed.
      sweep: { tokens_only_swept: sweptOnly.size, listed_only_swept: items.filter((it) => sweptOnly.has(it.address)).map((it) => it.address).sort(),
        tokens_only_pooled: pooledOnly.size, listed_only_pooled: items.filter((it) => pooledOnly.has(it.address)).map((it) => it.address).sort() },
      internal_candidates: candidates.slice(0, MAX_INTERNAL_CANDIDATES),
    },
  }
}

/**
 * The co-issuer lists on this chain: address -> issuer. Each is the copy the site keeps (stp-web, STP_CO_ISSUERS_DIR,
 * apps/stocks-co-issuers.mjs readKeptCoList), taken only while fresh by its issuer's own window, the same checks the
 * site applies at start (for Dinari: its full read within 24 hours, its change check within the hour, no change seen
 * since). Nothing is read live here (owner, 10.12): Dinari's list is its factory on chain, read through the host's paid
 * node, and this hourly run must not be a second reader of it; the site's copy is the list the site itself serves, so
 * the cases and the site's answers agree.
 * A list with no fresh kept copy names nothing and is reported in `failed`: its tokens keep their cases until a run takes
 * it, and the site withholds every look-alike claim on the chain meanwhile (apps/stocks-web.mjs claimGateOf). A kept
 * copy with no records is never taken (readKeptCoList), as an empty answer is a failed read on the site.
 */
export async function readCoListed ({ chain, chainId, keptDir = process.env.STP_CO_ISSUERS_DIR || null, now = Date.now, issuers = CO_ISSUERS[chain] || [] }) {
  const coListed = new Map(), failed = []
  for (const issuer of issuers) {
    const kept = readKeptCoList(keptDir, chain, issuer, { chainId, now: now() })
    if (!kept.records) { failed.push(`${issuer}: no fresh copy kept by the site (${kept.why})`); continue }
    for (const r of kept.records) { const a = String(r && r.address || '').toLowerCase(); if (/^0x[0-9a-f]{40}$/.test(a) && !coListed.has(a)) coListed.set(a, issuer) }
  }
  return { coListed, failed }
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

/**
 * What the chain says of the tokens whose case opens or changes kind this run, and the journal's lines about it. A token that
 * was not read is named there, all of them: its case goes in with `text_evidence: null`, and none is added later. `later`: the
 * tokens past what one run asks alone; their cases go in with the next run that asks them, not with a null for good.
 */
export async function caseTexts ({ chain, chainId, pending, items, registry, ...io }) {
  if (!pending.length) return { evidence: new Map(), later: new Set(), lines: [] }
  const { evidence, not_read: notRead, later } = await readCaseEvidence({ chain, chainId, addresses: pending, known: [...registry], collector: new Map(items.map((it) => [it.address, { symbol: it.symbol, name: it.name }])), ...io })
  const lines = [{ level: 'log', text: '[stock-impostors] text evidence ' + JSON.stringify({ chain, asked: pending.length, read: evidence.size }) }]
  if (notRead.length) lines.push({ level: 'error', text: `[stock-impostors] WARN ${chain} text evidence: ${notRead.length} new case(s) go in with none, the token's own text was not read: ${notRead.join(', ')}` })
  if (later.length) lines.push({ level: 'error', text: `[stock-impostors] WARN ${chain} text evidence: ${later.length} new case(s) wait for the next run, their tokens broke and had no turn alone: ${later.join(', ')}` })
  return { evidence, later: new Set(later), lines }
}

export function writeAtomically (file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  fs.writeFileSync(tmp, JSON.stringify(obj))
  fs.renameSync(tmp, file)
}

if (isEntryPoint(import.meta.url)) {
  // Every JSON-RPC call this run makes, by method, paid node or free (scripts/lib/rpc-usage.mjs): one [rpc-usage] line when it exits.
  installRpcUsage({ service: 'stp-impostors', script: 'impostor-list' })
  const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').slice(k.length + 3) || null
  const chain = arg('chain')
  const root = path.resolve(dataRoot(chain, { arg: arg('root') }) || '.')
  const dataset = path.resolve(tokenDatasetOf(chain, { arg: arg('token-dataset') }) || '.')
  const at = Date.now()
  // The symbol sweep first; a failed sweep withholds nothing: the list is built from the dataset and the earlier finds.
  const pegDir = path.join(root, 'stock-peg')
  const poolOn = Boolean(POOL_SWEEP_ON[chain] && POOL_SWEEP_ON[chain](process.env))
  const plan = sweepPlan(chain, at, poolOn ? runDeadlineMs(process.env) : 0)
  try { console.log('[stock-impostors] sweep ' + JSON.stringify(await runSweep({ chain, chainCfg: CHAINS[chain], dir: pegDir, deadlineAt: plan.symbol }))) } catch (e) { console.error('[stock-impostors] WARN symbol sweep failed: ' + String(e && e.message || e).slice(0, 200)) }
  // The pool sweep next, the same way: a failure withholds nothing. --pool-backfill gives it the backfill budget (by hand).
  // One deadline per run (post-deploy audit, 09.12): the list below waits for the sweep, so the sweep stops in time and
  // its cursor carries on next hour. The unit runs every chain in turn, so each chain where the sweep is on gets an equal
  // part of POOL_SWEEP_UNIT_MS (runDeadlineMs); the backfill, run by hand, gets a longer one.
  try {
    const on = poolOn
    const registry = on ? await CHAINS[chain].read(fetch, { chainId: CHAINS[chain].chainId }) : []
    const backfill = process.argv.includes('--pool-backfill')
    const r = await runPoolSweep({ chain, dir: pegDir, registry, chainId: CHAINS[chain].chainId, budget: backfill ? BACKFILL_BUDGET : RUN_BUDGET, deadlineMs: backfill ? BACKFILL_DEADLINE_MS : Math.max(0, Math.min(runDeadlineMs(process.env), plan.sweeps - Date.now())) })
    console.log('[stock-impostors] pool sweep ' + JSON.stringify(r))
    for (const l of r.progress ?? []) console.log(`[stock-impostors] pool sweep ${chain}: ${l}`)
    // A sweep that could not start, or a pool contract that failed without moving its cursor, stops seeing new copies
    // until someone looks: say it as an alarm, not only in the summary.
    // A token no read answered in RETRY_TRIES runs is out of the queue for good: say that too.
    // Copies the node would not give a block time for in RETRY_TRIES asks stay without a first-seen time: say that too.
    if (r.untimed_stuck) console.error(`[stock-impostors] ALARM ${chain} pool sweep: ${r.untimed_stuck} kept token(s) with no block time after ${RETRY_TRIES} asks`)
    if (r.given_up) console.error(`[stock-impostors] ALARM ${chain} pool sweep: ${r.given_up} token(s) unread after ${RETRY_TRIES} runs, given up (or the retry queue was full)`)
    if (!r.skipped && (r.error || (r.stuck && r.stuck.length))) console.error(`[stock-impostors] ALARM ${chain} pool sweep: ${r.error || `no progress on ${r.stuck.join(', ')}: ${r.stuck.map((id) => r.sources[id]?.error).join('; ')}`}`)
  } catch (e) { console.error('[stock-impostors] WARN pool sweep failed: ' + String(e && e.message || e).slice(0, 200)) }
  // The issuer's own tokens (issuers-own.mjs): the factory's record, and the cases we already closed as the issuer's own. An
  // archive that cannot be read fails the run here: it would close and open cases on what it cannot see.
  const mirror = readMirror(pegDir, chain, at)
  let recorded
  try { recorded = ownRecorded(root) } catch (e) {
    console.error(`[stock-impostors] ALARM ${chain}: the archive could not be read (${String(e && e.message || e).slice(0, 200)}); the list, names, internal file and history are not written`)
    process.exit(1)
  }
  const own = ownGuard({ chain, mirror, recorded: (a) => recorded.get(a) })
  if (factoryCompleteTo(mirror) === null) console.error(`[stock-impostors] ALARM ${chain}: the record of the issuer's factory (mirror.json) is missing, being built, or never walked again in full: no token is flagged for its naming alone this run, and no such case opens or closes`)
  let built
  const deferredBefore = readDeferred(pegDir, chain)
  try {
    built = await buildImpostorList({ chain, tokenDataset: dataset, now: () => at, sweepState: readSweep(pegDir), poolState: readPoolState(pegDir),
      deadlineAt: listDeadline(chain, at), previous: readPrevious(pegDir), carryFirst: deferredBefore,
      own, creators: readCreators(path.resolve(arg('creators-dir') || path.join(STATE_ROOT, chain)), chain) })
  } catch (e) {
    // The public files, the internal file and the history all stay as the last good run left them (only the sweep, which
    // ran first, has kept its own finds). On Linux and Windows a write to stderr through a pipe is synchronous, so the
    // alarm line is in the journal before the process exits.
    if (e instanceof DatasetMissing) { console.error(`[stock-impostors] ALARM ${chain}: ${e.message}; the list, names, internal file and history are not written`); process.exit(1) }
    throw e
  }
  const { names, internal, registry_addresses: registryAddresses, deferred_addresses: deferredAddresses, undecided_addresses: undecidedAddresses, ...list } = built
  const outcome = publishOutcome(list, deferredBefore.length)
  if (!outcome.write) {
    console.error(`[stock-impostors] ALARM ${chain}: the step deadline came before any token was checked ` + JSON.stringify({ checked: 0, deferred: list.deferred }) + '; the list, names, internal file and history are not written')
    process.exit(1)
  }
  if (internal.sweep.listed_only_swept.length) console.log('[stock-impostors] coverage ' + JSON.stringify({ chain, listed_only_by_sweep: internal.sweep.listed_only_swept.length, tokens_only_swept: internal.sweep.tokens_only_swept }))
  writeAtomically(path.join(root, 'stock-peg', 'impostors.json'), list)
  writeAtomically(path.join(root, 'stock-peg', 'stock-names.json'), namesFile({ ...list, names }))
  writeAtomically(path.join(root, 'stock-peg', INTERNAL_FILE), internal)
  // Written every run, empty when nothing waits, so a carried-over token is never checked first twice.
  writeAtomically(path.join(root, 'stock-peg', DEFERRED_FILE), deferredRecord(chain, list.generated_at, deferredAddresses))
  // The decimals of the window's look-alikes, for /tokenlist-impostors.json (scripts/stocks/impostor-decimals.mjs): a
  // bounded read each run. A failure here costs the token list only, never this run: a warning, not an alarm.
  try {
    const d = await fillDecimals({ root, chain, items: list.items })
    console[d.error ? 'error' : 'log']('[stock-impostors] ' + (d.error ? 'WARN ' : '') + 'decimals ' + JSON.stringify({ chain, ...d }))
  } catch (e) { console.error('[stock-impostors] WARN decimals not read: ' + String(e && e.message || e).slice(0, 200)) }
  if (list.deferred) console.error(`[stock-impostors] ${outcome.level === 'alarm' ? 'ALARM' : 'WARN'} ${chain}: the step deadline came first` + (outcome.level === 'alarm' ? ' a second run in a row' : '') + '; ' + JSON.stringify({ checked: list.checked, deferred: list.deferred }) + ' token(s) keep the last entry and are checked first next run; their cases stay open')
  console.log('[stock-impostors] ' + JSON.stringify({ chain, scanned: list.tokens_scanned, deferred: list.deferred, counts: list.counts, listed: list.listed, torn_files: list.torn_files, deployers_from_chain: internal.deployers_from_chain,
    prefix_check: internal.prefix_check.active ? 'on' : `off:${internal.prefix_check.reason}` }))
  // The self-check firing on Base means Coinbase changed its deploy pattern: say it loudly in the journal.
  if (chain === 'base' && !internal.prefix_check.active) console.error('[stock-impostors] ALARM prefix signals off: ' + internal.prefix_check.reason)
  // H1: the case archive (docs/stocks-truth-layer-tz.md §H). After the public files, so a failure here never withholds
  // the list; but it fails the unit, because a gap in an append-only history cannot be filled later.
  try {
    if (historyNotMigrated(root, dataset)) throw new Error(`${dataset}/stock-peg/history has a case archive and ${root}/stock-peg/history has none: copy it first (deployment/CUTOVER.md); nothing written to the history`)
    // Spec G: what the chain itself returns for symbol() and name() of each newly flagged contract, at one block.
    // Another issuer's own tokens on this chain (Ondo on Robinhood Chain) close their cases and open none.
    const { coListed, failed: coFailed } = await readCoListed({ chain, chainId: CHAINS[chain].chainId })
    // Not a warning: no case opens on any token this run (history.mjs caseEvents, coFailed), so the unit fails and the
    // journal says it, until the site's copy is fresh again (outside audit, 09.12). Kept as an alarm when the copy is the
    // source (10.12): it is not one node's rate limit any more but a list the site itself does not hold fresh (Dinari:
    // no good change check for an hour, a changed length not yet read, or no full read in 24 hours), the same fault
    // stp-health names as co-list:<chain>:<issuer>, seen here from the case archive's side, which gains no new case
    // until it clears.
    if (coFailed.length) { console.error('[stock-impostors] ALARM co-issuer list not fresh: no case opens or changes kind this run, closes still go in: ' + coFailed.join('; ')); process.exitCode = 1 }
    // The history holds open only the deferred tokens' cases, so it is given their addresses (not published).
    const caseList = { ...list, deferred_addresses: deferredAddresses, undecided_addresses: undecidedAddresses }
    const pending = pendingCaseAddresses({ root, list: caseList, registry: registryAddresses, chainId: CHAINS[chain].chainId, at, coListed, coFailed: coFailed.length > 0, own })
    const texts = await caseTexts({ chain, chainId: CHAINS[chain].chainId, pending, items: list.items, registry: registryAddresses })
    const textEvidence = texts.evidence
    const h = recordCases({ root, list: caseList, registry: registryAddresses, chainId: CHAINS[chain].chainId, at, validate: validateV2, log: console.error, textEvidence, later: texts.later, coListed, coFailed: coFailed.length > 0, own })
    for (const l of texts.lines) console[l.level](l.text)
    console.log('[stock-impostors] history ' + JSON.stringify({ chain, ...h }))
    if (h.invalid) process.exitCode = 1
  } catch (e) { console.error('[stock-impostors] ALARM case archive not written: ' + (e && e.message || e)); process.exitCode = 1 }
}
