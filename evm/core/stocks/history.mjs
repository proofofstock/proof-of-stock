// evm/core/stocks/history.mjs: the passport's history (docs/stocks-truth-layer-tz.md §H): an append-only archive of
// impostor cases (H1) and snapshots of each issuer's registry whenever it changes (H2).
//
// ⚠ APPEND-ONLY. Nothing here edits or deletes a written row. A case's state is the replay of its rows, and a later
//   row that contradicts an earlier one is a new event, never a rewrite.
// ⚠ HOW EACH FACT WAS LEARNED IS ON THE ROW. `observed`: this run saw it. `backfilled`: derived later from older data
//   (the first archive of a chain, from the first_seen_at our collector recorded), never presented as a live observation.
// ⚠ DOUBT WRITES NOTHING. A case only closes as `gone` when the list that lost it was complete (no torn day file, not
//   truncated): a token missing because a file could not be read has not left the list.
//
// Files, under <root>/stock-peg/history/:
//   cases-YYYY-MM-DD.jsonl     one row per change of a case (schemas/v2/stock-case.schema.json)
//   registry-YYYY-MM-DD.jsonl  one row per change of the issuer registry (schemas/v2/stock-registry-snapshot.schema.json)

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { companyName, isMultiWord, symbolBacksTicker, isWordTicker, startsLikeIssuer } from './impostor.mjs'

export const HISTORY_DIR = 'history'
// v2 (11.11.2026): the symbol and name are compared after untrusted-text.mjs normalizeUntrusted() (NFKC, invisible
// characters removed), so a look-alike written with those is now a case. v1 compared the text as written.
// v3 (26.11.2026): a one-word company name (registry_name) counts only when the token's symbol backs it
// (impostor.mjs symbolBacksName). Cases it no longer holds close with gone_reason 'rule_narrowed', never as if the token
// had changed.
// v4 (08.12.2026): a token whose name AND symbol are both a listed stock's ticker or company name (name_and_symbol) is
// a case. Only widens: every v3 case still holds under v4, so nothing closes because of it.
// v5 (24.12.2026): a name and a symbol that are one ordinary word equal to the ticker ("Root"/ROOT) are a borrowed ticker,
// not a case (impostor.mjs isWordTicker), and 'echo' joins the word list. Not on an address that starts like the issuer's
// own (impostor.mjs startsLikeIssuer): there an ordinary word in both fields is a case, as a distinctive ticker is.
// Cases it no longer holds close as 'rule_narrowed'.
export const CASE_RULE_VERSION = 'impostor-strong-v5' // evm/core/stocks/impostor.mjs resemblance(), strong kinds only
/** The rule versions under which a one-word registry_name held without a backing symbol. */
export const RULE_NARROWED_FROM = Object.freeze(['impostor-strong-v1', 'impostor-strong-v2'])
/** The rule versions under which a one-word name equal to its ticker, an ordinary word, was a case. */
export const WORD_TICKER_NARROWED_FROM = Object.freeze(['impostor-strong-v1', 'impostor-strong-v2', 'impostor-strong-v3', 'impostor-strong-v4'])
export const BACKFILL_SOURCE = 'first_seen_at from our collector history (static day files), archived when the case archive began'

const day = (ms) => new Date(ms).toISOString().slice(0, 10)
const histDir = (root) => path.join(root, 'stock-peg', HISTORY_DIR)

// ⚠ An unreadable archive is not an empty one: an empty one would make the next run backfill every open case again.
function readRows (dir, prefix) {
  let names; try { names = fs.readdirSync(dir) } catch (e) { if (e && e.code === 'ENOENT') return []; throw e }
  const rows = []
  for (const f of names.filter((n) => n.startsWith(prefix) && n.endsWith('.jsonl')).sort()) {
    for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      if (!l) continue
      try { rows.push(JSON.parse(l)) } catch { /* a torn last line is skipped; the next run appends after it */ }
    }
  }
  return rows
}
function append (dir, prefix, atMs, rows) {
  if (!rows.length) return
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `${prefix}${day(atMs)}.jsonl`)
  // A run killed mid-write leaves a torn last line with no newline. Appending straight after it would glue the new row
  // onto it and lose the row too; a newline first keeps the torn line apart (readRows skips it) and the new row whole.
  let lead = ''
  try {
    const fd = fs.openSync(file, 'r')
    try { const size = fs.fstatSync(fd).size; if (size > 0) { const b = Buffer.alloc(1); fs.readSync(fd, b, 0, 1, size - 1); if (b[0] !== 0x0a) lead = '\n' } } finally { fs.closeSync(fd) }
  } catch (e) { if (!e || e.code !== 'ENOENT') throw e }
  fs.appendFileSync(file, lead + rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
}

// ---------------------------------------------------------------------------------------------------------------- H1

/** Replay case rows into the open cases: address → the last state of a case that has not closed. */
export function replayCases (rows) {
  const open = new Map()
  for (const r of rows) {
    if (r.event === 'opened' || r.event === 'kind_changed') open.set(r.address, r)
    else if (r.event === 'listed' || r.event === 'gone') open.delete(r.address)
  }
  return open
}

const caseFields = (it) => ({ address: it.address, symbol: it.symbol ?? null, name: it.name ?? null, kind: it.kind, ticker: it.ticker ?? null,
  registry_symbol: it.registry_symbol ?? null, registry_address: it.registry_address ?? null, first_seen_at: it.first_seen_at ?? null, deployer: it.deployer ?? null })

/**
 * The events that take the archive from `open` to the list just built.
 * @param {Map} open             replayCases() of the archive so far
 * @param {object} list          buildImpostorList() output: items, torn_files, truncated
 * @param {object} p
 * @param {Set<string>} p.registry  every issuer-listed address now
 * @param {number} p.at          this run's time (ms)
 * @param {number} p.chainId
 * @param {boolean} p.firstArchive  the archive of this chain is empty: what the list holds now is backfilled
 * @param {Map<string,string>|null} [p.coListed]  address -> co-issuer, from the co-issuer lists on this chain this run
 *   read (evm/core/stocks/issuers.mjs CO_ISSUERS: Ondo on Robinhood Chain). The look-alike rule knows one issuer per
 *   chain, so another issuer's own token can read as a copy of the primary one: it opens no case, and an open case of
 *   it closes as `listed`, with `listed_by` (outside audit, 08.12). A list this run could not read names nothing here;
 *   the site withholds every claim on the chain while it is not fresh.
 * @param {Set<string>|null} [p.coHeld]  coClosedOf() of the archive, on a run whose co-issuer read failed: they open no case
 * @param {boolean} [p.coFailed]  a co-issuer list of the chain was not read this run: NO case opens and no kind changes,
 *   for any token. The co-issuer's own tokens cannot be told from copies without its list, and coHeld covers only those
 *   its list closed before: a co-issuer token the archive has never seen would open a case, and that past day would
 *   answer `impostor` for good from an archive that cannot be mended (outside audit, 09.12). Closes still go through:
 *   they stand on the primary list or on the token leaving the flags, and a missed open is made up on the next good run.
 */
/** imitated_left_list: the listed contract it imitated is not on the issuer's list any more; no_longer_matches: otherwise. */
export const goneReason = (prev, registry) => {
  if (prev && prev.registry_address && !registry.has(prev.registry_address)) return 'imitated_left_list'
  // The token did not change: our rule did (v3). A case opened as registry_name under an older rule, whose stock is still
  // listed, closes because the rule was narrowed.
  // Decided from the row itself, not only its version: an older registry_name case that v3 still holds ("NVIDIA" with
  // NVDA) and that closes later for another reason is not blamed on the narrowing.
  if (prev && prev.kind === 'registry_name' && RULE_NARROWED_FROM.includes(prev.rule_version)) {
    const own = companyName(prev.name)
    if (!isMultiWord(own) && !symbolBacksTicker(prev.symbol, own, prev.ticker)) return 'rule_narrowed'
  }
  // v5: an ordinary word as both name and symbol, equal to the ticker, opened under an older rule. Never on an address
  // that starts like the issuer's: v5 still holds those, so one that closes did so for another reason.
  if (prev && ['registry_name', 'name_and_symbol'].includes(prev.kind) && WORD_TICKER_NARROWED_FROM.includes(prev.rule_version) &&
    !startsLikeIssuer(prev.address) && isWordTicker(prev.symbol, prev.name, prev.ticker)) return 'rule_narrowed'
  return 'no_longer_matches'
}

/**
 * Addresses whose last archive event is a close by a co-issuer's own list (`listed` with `listed_by`). On a run that
 * could not read a co-issuer list, these open no new case: the list that closed them is the one not read, so the token
 * would read as a copy of the primary issuer's stock again and a false open day would enter the permanent archive
 * (pre-merge audit of the claim gate, 08.12).
 */
export function coClosedOf (rows) {
  const last = new Map()
  for (const r of rows) if (r && r.address) last.set(r.address, r)
  const out = new Set()
  for (const [a, r] of last) if (r.event === 'listed' && typeof r.listed_by === 'string') out.add(a)
  return out
}

// `own`: the guard of the issuer's own tokens (scripts/stocks/issuers-own.mjs): what the issuer's factory made opens no case, and its open case closes with that reason, whatever the list's completeness.
// `list.undecided_addresses`: tokens this run could not tell from the issuer's own; their cases stay as they are.
export function caseEvents (open, list, { registry, at, chainId, firstArchive, coListed = null, coHeld = null, coFailed = false, own = null }) {
  const atIso = new Date(at).toISOString()
  const base = (event, source) => ({ _schema_version: '1.0', chain_id: chainId, event, at: atIso, source, rule_version: CASE_RULE_VERSION })
  const out = []
  const co = coListed instanceof Map ? coListed : new Map()
  const held = coHeld instanceof Set ? coHeld : new Set()
  const ownOf = (address, x) => (own ? own(address, x.kind, x.first_seen_at ?? x.flagged_at ?? null) : null)
  const undecided = new Set(Array.isArray(list.undecided_addresses) ? list.undecided_addresses : [])
  list = { ...list, items: list.items.filter((it) => !ownOf(it.address, it)) }
  const now = new Map(list.items.filter((it) => !co.has(it.address) && !held.has(it.address)).map((it) => [it.address, it]))
  for (const [a, it] of now) {
    if (coFailed === true) break
    const prev = open.get(a)
    if (!prev) {
      out.push(firstArchive
        ? { ...base('opened', 'backfilled'), ...caseFields(it), flagged_at: null, backfill_source: BACKFILL_SOURCE }
        : { ...base('opened', 'observed'), ...caseFields(it), flagged_at: atIso })
    } else if (prev.kind !== it.kind || prev.registry_address !== (it.registry_address ?? null)) {
      out.push({ ...base('kind_changed', 'observed'), ...caseFields(it), flagged_at: prev.flagged_at ?? null, previous_kind: prev.kind })
    }
  }
  // Tokens the list deferred to its next run (the step deadline) were not checked: their absence proves nothing, so only
  // their cases are held open. A list that says it deferred some without naming them holds every case.
  const deferredHeld = list.deferred ? (Array.isArray(list.deferred_addresses) ? new Set(list.deferred_addresses) : null) : new Set()
  const complete = !list.torn_files && !list.truncated && deferredHeld !== null
  for (const [a, prev] of open) {
    if (now.has(a)) continue
    // Listed by the issuer: we were wrong or early, and that is kept and counted. Checked first, and whatever the
    // list's completeness, because the registry answer stands on its own. A close says why, where it is decided
    // (goneReason): the stock it imitated left the issuer's list (Coinbase pruned 303 entries on 17.11 and two dozen
    // cases closed in one run), or the token no longer copies a listed stock. Without it the archive read as if a
    // look-alike had mended its ways.
    if (registry.has(a)) out.push({ ...base('listed', 'observed'), ...caseFields(prev), flagged_at: prev.flagged_at ?? null })
    else if (co.has(a)) out.push({ ...base('listed', 'observed'), ...caseFields(prev), flagged_at: prev.flagged_at ?? null, listed_by: co.get(a) })
    else if (ownOf(a, prev) === 'issuer_made') out.push({ ...base('gone', 'observed'), ...caseFields(prev), flagged_at: prev.flagged_at ?? null, gone_reason: ownOf(a, prev) })
    // A doubt holds a case only while it rests on the issuer's naming: a case opened for another kind is a claim the token
    // no longer makes, and closes as any other would.
    else if (ownOf(a, prev) || (undecided.has(a) && prev.kind === 'issuer_name_suffix')) continue
    else if (complete && !deferredHeld.has(a)) out.push({ ...base('gone', 'observed'), ...caseFields(prev), flagged_at: prev.flagged_at ?? null, gone_reason: goneReason(prev, registry) })
  }
  return out
}

/**
 * The addresses that would get a new observed event (opened, kind_changed) in this run: the ones whose text the chain is
 * asked for (scripts/stocks/text-read-all.mjs). None on the archive's first run, which is a backfill.
 */
export function pendingCaseAddresses ({ root, list, registry = new Set(), chainId = null, at = Date.now(), coListed = null, coFailed = false, own = null }) {
  const rows = readRows(histDir(root), 'cases-')
  if (!rows.length) return []
  return caseEvents(replayCases(rows), list, { registry, at, chainId, firstArchive: false, coListed, coHeld: coFailed ? coClosedOf(rows) : null, coFailed, own }).filter((e) => e.source === 'observed' && (e.event === 'opened' || e.event === 'kind_changed')).map((e) => e.address)
}

/**
 * H1 for one chain: read the archive, append what changed, return a summary for the journal. `textEvidence` (a Map,
 * optional): what the chain returned for symbol() and name(); a new observed opened or kind_changed event carries its
 * entry, or null when the chain was not read. Older events are never given evidence after the fact. `later` (a Set, optional):
 * addresses whose text is still to be asked; their new events are not written now, so the next run finds them new again.
 */
export function recordCases ({ root, list, registry, chainId, at, validate = null, log = () => {}, textEvidence = undefined, later = new Set(), coListed = null, coFailed = false, own = null }) {
  const dir = histDir(root)
  const rows = readRows(dir, 'cases-')
  const events = caseEvents(replayCases(rows), list, { registry, at, chainId, firstArchive: rows.length === 0, coListed, coHeld: coFailed ? coClosedOf(rows) : null, coFailed, own })
    .filter((e) => !(later.has(e.address) && e.source === 'observed' && (e.event === 'opened' || e.event === 'kind_changed')))
  if (textEvidence !== undefined) for (const e of events) if (e.source === 'observed' && (e.event === 'opened' || e.event === 'kind_changed')) e.text_evidence = textEvidence.get(e.address) ?? null
  const ok = []
  let invalid = 0
  for (const e of events) {
    const v = validate ? validate('stock-case', e) : { valid: true }
    if (v.valid) ok.push(e); else { invalid++; log(`[history] invalid case row ${e.address}: ${JSON.stringify(v.errors).slice(0, 300)}`) }
  }
  append(dir, 'cases-', at, ok)
  const by = {}
  for (const e of ok) by[e.event + (e.source === 'backfilled' ? ':backfilled' : '')] = (by[e.event + (e.source === 'backfilled' ? ':backfilled' : '')] || 0) + 1
  return { written: ok.length, invalid, events: by, open_before: replayCases(rows).size, ...(coFailed ? { opens_withheld: true } : {}) }
}

// ---------------------------------------------------------------------------------------------------------------- H2

/**
 * The registry without what moves every minute (prices), sorted, so the same list hashes the same. The snapshot schema
 * holds `paused` as an array, and registry_hash must not move under a list proof already given: a pause the list does
 * not publish (Ondo, Dinari) or the parser could not read (null) is archived as []. So the archive proves addresses and
 * names, never a pause: no rule or answer reads a pause from here (they read registries.mjs pausedOf). The row beside
 * the body names the addresses whose pause was not read (pauseUnread, outside the hash), so the signals that compare
 * archived pauses never take such an [] for "not paused" (outside review, 15.12).
 */
export function canonicalRegistry (records) {
  return records.map((r) => ({ address: r.address, symbol: r.symbol ?? null, name: r.name ?? null, isin: r.isin ?? null,
    multiplier: r.multiplier ?? null, multiplier_pending: r.multiplier_pending ?? null, supplied: !!r.supplied,
    paused: Array.isArray(r.paused) ? r.paused.slice().sort() : [] }))
    .sort((a, b) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0))
}
/** The addresses, lower case and sorted, whose record carries no pause that was read (null, or not a list). */
export const pauseUnread = (records) => [...new Set(records.filter((r) => r && !Array.isArray(r.paused)).map((r) => String(r.address).toLowerCase()))].sort()
export const registryHash = (canon) => 'sha256:' + crypto.createHash('sha256').update(JSON.stringify(canon)).digest('hex')

/** What changed between two canonical lists, by address. */
export function registryDiff (prev, next) {
  const p = new Map((prev || []).map((r) => [r.address, JSON.stringify(r)]))
  const n = new Map(next.map((r) => [r.address, JSON.stringify(r)]))
  return {
    added: [...n.keys()].filter((a) => !p.has(a)),
    removed: [...p.keys()].filter((a) => !n.has(a)),
    changed: [...n.keys()].filter((a) => p.has(a) && p.get(a) !== n.get(a)),
  }
}

/**
 * What the archive itself says of an issuer's own tokens: every case closed as the factory's own ('issuer_made').
 * Append-only, so it holds when the factory's record is missing. Pure. Nothing that only says an issuer's list once named
 * the address (registry snapshots, `listed` closes): a wrong list would clear a copy for good (review 29.12).
 * @param {Iterable<any>} caseRows
 * @returns {Map<string, 'issuer_made'>}
 */
export function ownRecordedOf (caseRows) {
  const out = new Map()
  for (const e of caseRows) {
    if (typeof e?.address !== 'string') continue
    if (e.event === 'gone' && e.gone_reason === 'issuer_made') out.set(e.address.toLowerCase(), 'issuer_made')
  }
  return out
}
/** The same, read from the archive of one chain. Throws when the archive cannot be read: unknown is not "never listed". */
export const ownRecorded = (root) => ownRecordedOf(readRows(histDir(root), 'cases-'))

/**
 * When each address first appeared on the issuer's list, from the registry archive (append-only, so stable across a
 * restart and not reset by a removal and re-add): address -> ms. docs/list-locks-tz.md: firstListedAt.
 */
export function firstListedTimes (root) {
  const out = new Map()
  let rows = []
  try { rows = readRows(histDir(root), 'registry-') } catch (_) { return out }
  for (const r of rows) {
    const at = Date.parse(r && r.fetched_at)
    if (!Number.isFinite(at) || !Array.isArray(r.body)) continue
    for (const x of r.body) { const a = String(x && x.address || '').toLowerCase(); if (/^0x[0-9a-f]{40}$/.test(a) && !out.has(a)) out.set(a, at) }
  }
  return out
}

/**
 * The archive's listing timeline (evm/core/stocks/listing-hold.mjs): when each address was last added to the list (its
 * first appearance, or its latest return after a removal: a re-listed address is new again, review 11.12), and, per
 * archived list in time order, the addresses it added: [{ at, addresses }], one entry per list that added any, the first
 * (the baseline) always. `present`: the addresses of the newest list taken, or null with no list. `rows`: how many lists
 * the archive holds, 0 when it holds none (no baseline). `torn`: lines left out as torn writes; `shrinks`: lists left out
 * as failed reads (below).
 *
 * Strict where a doubt could list (review 11.12): a whole line with no parseable fetched_at or no body throws (the caller
 * holds, and reads again later). A line that is not JSON is a write a killed run left torn, anywhere in the archive (append
 * puts a newline after it, so the next row stands whole on its own line): left out and counted, never fatal for good
 * (outside review, 15.12: a torn line followed by a whole one held every listing until the archive was edited by hand). A
 * row glued onto a torn one by an older writer is read from where it starts. A missing directory is no archive (rows 0).
 *
 * A SHORT LIST IS NO MASS REMOVAL (outside review, 15.12). A list that drops more than `dropMax` addresses of the one
 * before it is taken as a failed read, unless the list after it confirms the drop (brings back at most `dropMax` of them):
 * an issuer answering 200 with a short or empty list must not make every missing token "removed", then "re-listed" and
 * held as new on the next good read. The newest list has nothing after it, so a drop there waits (the live reads decide).
 * Read once per change of the archive: the files' names, sizes and times are the key, and each caller gets its own copies.
 */
const timelineMemo = new Map()
const ROW_START = '{"_schema_version"'
export function listingTimeline (root, { dropMax = Infinity } = {}) {
  const dir = histDir(root)
  let names
  try { names = fs.readdirSync(dir) } catch (e) { if (e && e.code === 'ENOENT') return { firstSeen: new Map(), batches: [], rows: 0, present: null, presentAt: null, torn: 0, shrinks: 0 }; throw e }
  const files = names.filter((n) => n.startsWith('registry-') && n.endsWith('.jsonl')).sort()
  const key = JSON.stringify([dir, dropMax, files.map((f) => { const st = fs.statSync(path.join(dir, f)); return [f, st.size, st.mtimeMs] })])
  const hit = timelineMemo.get(dir)
  const copy = (t) => ({ ...t, firstSeen: new Map(t.firstSeen), batches: t.batches.map((b) => ({ at: b.at, addresses: b.addresses.slice() })), present: t.present ? new Set(t.present) : null })
  if (hit && hit.key === key) return copy(hit.value)
  const lists = []
  let torn = 0
  files.forEach((f) => {
    const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n')
    lines.forEach((l, li) => {
      if (!l) return
      let r
      try { r = JSON.parse(l) } catch (_) {
        const at = l.lastIndexOf(ROW_START)
        try { if (at > 0) r = JSON.parse(l.slice(at)) } catch (_) { r = undefined }
        torn++
        if (r === undefined) return
      }
      const at = Date.parse(r && r.fetched_at)
      if (!Number.isFinite(at) || !Array.isArray(r.body)) throw new Error(`registry archive ${f} line ${li + 1} has no fetched_at or no body`)
      lists.push({ at, body: r.body })
    })
  })
  lists.sort((a, b) => a.at - b.at)
  const sets = lists.map((r) => { const cur = new Set(); for (const x of r.body) { const a = String(x && x.address || '').toLowerCase(); if (/^0x[0-9a-f]{40}$/.test(a)) cur.add(a) } return cur })
  const firstSeen = new Map(), batches = []
  let prev = null, presentAt = null, shrinks = 0
  sets.forEach((cur, i) => {
    if (prev) {
      const dropped = [...prev].filter((a) => !cur.has(a))
      if (dropped.length > dropMax) {
        const next = sets[i + 1]
        const back = next ? dropped.filter((a) => next.has(a)).length : Infinity
        if (back > dropMax) { shrinks++; return }
      }
    }
    const added = []
    for (const a of cur) if (!prev || !prev.has(a)) { firstSeen.set(a, lists[i].at); added.push(a) }
    // The first list is the baseline: kept as a batch (index 0), which no burst rule reads.
    if (added.length || batches.length === 0) batches.push({ at: lists[i].at, addresses: added })
    prev = cur
    presentAt = lists[i].at
  })
  const value = { firstSeen, batches, rows: lists.length, present: prev, presentAt, torn, shrinks }
  timelineMemo.set(dir, { key, value })
  return copy(value)
}

/** H2 for one chain: append a snapshot when the registry differs from the last one written. */
export function recordRegistry ({ root, records, chainId, issuer, at, validate = null, log = () => {} }) {
  const dir = histDir(root)
  const rows = readRows(dir, 'registry-')
  const last = rows.length ? rows[rows.length - 1] : null
  const body = canonicalRegistry(records)
  const hash = registryHash(body)
  if (last && last.hash === hash) return { written: 0, hash }
  const d = registryDiff(last ? last.body : null, body)
  const unread = pauseUnread(records)
  const row = { _schema_version: '1.0', chain_id: chainId, issuer, fetched_at: new Date(at).toISOString(), hash, prev_hash: last ? last.hash : null,
    records: body.length, added: d.added, removed: d.removed, changed: d.changed, ...(unread.length ? { pause_unread: unread } : {}), body }
  const v = validate ? validate('stock-registry-snapshot', row) : { valid: true }
  if (!v.valid) { log(`[history] invalid registry snapshot: ${JSON.stringify(v.errors).slice(0, 300)}`); return { written: 0, hash, invalid: 1 } }
  append(dir, 'registry-', at, [row])
  return { written: 1, hash, first: !last, added: d.added.length, removed: d.removed.length, changed: d.changed.length }
}
