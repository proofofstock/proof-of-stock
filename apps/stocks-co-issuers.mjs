// apps/stocks-co-issuers.mjs: the co-issuer lists the site holds (evm/core/stocks/issuers.mjs says what a co-issuer is),
// read on their own clock, kept in memory, and the hooks apps/stocks-web.mjs calls to answer with them.
//
// The primary lists (stocks-web refreshRegistry) are untouched: a co-issuer list never enters the price recorder, the
// list locks, the archive, /tokenlist.json or a primary list_proof. It only widens /verify and the passport.
//
// ⚠ THE SAME REFUSALS AS A PRIMARY LIST. An empty list, or one that lost more than half its addresses in one read, is a
//   fault on the way, not a mass delisting: refused, the last good list kept until it is no longer fresh.
// ⚠ NO READ HOLDS THE SITE. refresh() is called without await and never runs two reads of one list at once.
// ⚠ A RESTART DOES NOT BLIND THE SITE. Dinari's first read takes about two minutes (two operators, one paced); until it
//   is read /denylist.json is 503 and Base gives no look-alike list. So the last good list of each chain and issuer is
//   kept in `dir` (STP_CO_ISSUERS_DIR on the host), written atomically after every good read, and loaded at start when it
//   is still fresh: the same records, the same stamp, its own read_at. A loaded list is held to every rule a read one is:
//   never fresh past its issuer's window from its read_at (and, for Dinari, its last change check), the base the next
//   read's shrink is measured against, and read again when its issuer's cadence comes round from that read_at, not at
//   the start (a deploy is not a read of Dinari's factory). A file that does not check out (its hash, its chain, a
//   read_at or a check ahead of the clock) is not loaded.
// ⚠ EACH ISSUER ON ITS OWN CLOCK (owner, 10.12; evm/core/stocks/issuers.mjs CO_LIST_CADENCE). Ondo's CSV is read in full
//   every 15 min, fresh for an hour. Dinari's factory gets a change check every 15 min (its two array lengths at one
//   finalized block, CO_CHECKERS); equal lengths renew the list, a changed length makes it not fresh and starts a full
//   read at once. A full read (read and confirmed by two operators) runs only then, with no list, or once the last one
//   is 23 hours old (an hour before it stops being fresh). A check renews only from a node whose finalized block is not
//   behind the last read or check and is at most 45 min old. A failed read or check is tried again after
//   CO_LIST_RETRY_MS, never at once.
import fs from 'node:fs'
import path from 'node:path'
import { readOndo, readDinari, readDinariLengths, DINARI_STORAGE_SLOT, DINARI_RELEASE_URL, pausedOf } from '../evm/core/stocks/registries.mjs'
import { CO_ISSUERS, CO_LIST_RETRY_MS, coListEveryMs, coListFreshS, coListCheck, coListIsFresh, freshCoLists, withCoListing, coListingOf, ISSUERS } from '../evm/core/stocks/issuers.mjs'
import { stampList, listProof } from '../evm/core/stocks/list-proof.mjs'
import { canonicalRegistry } from '../evm/core/stocks/history.mjs'
import { isKeptAddress } from '../evm/core/stocks/address.mjs'
import { addressKindOf } from '../evm/core/stocks/chains.mjs'
import { redactUrls, operatorName } from '../scripts/stocks/rpc-operators.mjs'

// Dinari's nodes: the free public ones first (evm/core/stocks/registries.mjs DINARI_RPCS), then the host's own as a
// reserve (STP_DINARI_RPC_BASE, comma-separated; never logged: a keyed node billed per call, 10.12), which never confirms.
const dinariRpcs = (env) => String(env.STP_DINARI_RPC_BASE || '').split(',').map((s) => s.trim()).filter(Boolean)
export const CO_READERS = Object.freeze({ ondo: readOndo, dinari: (f, o) => readDinari(f, { ...o, rpcUrls: dinariRpcs(process.env) }) })
// The change checks (10.12): an issuer here is read in full only when its check says the list changed (see the header).
export const CO_CHECKERS = Object.freeze({ dinari: (f, o) => readDinariLengths(f, { ...o, rpcUrls: dinariRpcs(process.env) }) })
// The lengths a full read gave ({ dShares, wrapped }), what a change check compares, or null when the reader gave none.
const lengthsOf = (records) => {
  if (Array.isArray(records.dShares) && Array.isArray(records.wrapped)) return { dShares: records.dShares.length, wrapped: records.wrapped.length }
  const l = records.lengths
  return l && Number.isInteger(l.dShares) && Number.isInteger(l.wrapped) ? { dShares: l.dShares, wrapped: l.wrapped } : null
}

const SHA_RULE = 'addresses_sha256 is the SHA-256 of its addresses for this chain, lowercase, sorted bytewise, one per line, each ending in "\\n".'
// On a chain whose addresses are base58: their case counts, so the lines are hashed as they are.
const SHA_RULE_AS_IS = 'addresses_sha256 is the SHA-256 of its addresses for this chain, as written (base58, whose letter case is part of the address), sorted bytewise, one per line, each ending in "\\n".'
const TAIL = 'This list is not recorded in the archive: ledger is null. stale: true means the latest read failed and this is the last good list.'
// Said in every co-issuer list_proof: what was read, and what cannot be reproduced the way a primary list can.
export const CO_PROOF_NOTES = Object.freeze({
  // xStocks: the primary list of a chain served for verify alone (apps/stocks-verify-only.mjs), kept by this module too.
  xstocks: `Decided against xStocks' own list as read at read_at, every page of the issuer's public API (source is its first page; follow page.hasNextPage), taking each asset's deployment on this chain. The list spans many pages, so there is no one-line reproduce command; ${SHA_RULE} ${TAIL}`,
  ondo: `Decided against this issuer's own list as read at read_at, from the file its addresses page links (source). The list is a CSV, so there is no one-line reproduce command; ${SHA_RULE} ${TAIL}`,
  // Dinari publishes no keyless list (its API wants a key): its own record of its dShares is its factory on chain.
  dinari: `Decided against Dinari's own record of its dShares as read at read_at. Dinari publishes no keyless list, so the set is read on chain from its DShareFactory (source), the factory Dinari's own release file names (${DINARI_RELEASE_URL}, production), at one finalized block, from the factory's storage: the dShares array of DShareFactoryStorage, at slot 0x${DINARI_STORAGE_SLOT.toString(16)} + 5 (ERC-7201), and the wrapped dShares array at + 3. The factory's own isTokenDShare(address) is asked of a sample of what was read, then of every dShare by a node of another operator at the same block (named in reproduce_unavailable), and answers for any one dShare you check; a wrapped dShare (AAPL.dw) is one whose asset() is a dShare of the set, each its own, and the second node reads the same wrapped slots. A symbol or name is shown only where both nodes read it the same. There is no one-line reproduce command; ${SHA_RULE} ${TAIL}`,
})
// What a co-issuer list_proof says in place of a reproduce command.
const CO_NO_RECIPE = Object.freeze({ xstocks: 'the list spans many pages of the issuer\'s API; see note', ondo: 'the list is a CSV file; see note', dinari: 'the list is read from the issuer\'s factory on chain; see note' })
/** Ondo's note, by the name it had when Ondo was the only co-issuer. */
export const CO_PROOF_NOTE = CO_PROOF_NOTES.ondo

// The stamp a list gets, from its records alone: the same for a list read now and one loaded from disk.
const coStampOf = (chainId, issuer, records) => ({ ...stampList({ issuer, chainId, records }), source: records.source || null, reproduce: null, reproduce_unavailable: (CO_NO_RECIPE[issuer] || 'no recipe for this list; see note') + (Number.isInteger(records.block) ? `; read at block ${records.block}` : '') })
/** The file the last good list of a chain and issuer is kept in, under STP_CO_ISSUERS_DIR. */
export const keptCoListFile = (dir, chain, issuer) => path.join(dir, `co-list-${chain}-${issuer}.json`)

/**
 * The kept list of a chain and issuer (written by the site, createCoLists below), if it checks out and is still fresh:
 * { records, at, stamp }, or { why } when it is not there or not taken. Shared by the site at start and by
 * scripts/stocks/impostor-buyers.mjs and impostor-list.mjs, which take the site's lists rather than reading Dinari's
 * factory again (10.12). Fresh is the issuer's own rule (evm/core/stocks/issuers.mjs coListIsFresh: for Dinari its full
 * read within 24 hours, its last change check within the hour, no changed length since); freshS replaces the full-read
 * window only.
 * @param {string} dir
 * @param {string} chain
 * @param {string} issuer
 * @param {{ chainId: number|null, now?: number, freshS?: number }} o  chainId null: a chain with no EVM id
 */
export function readKeptCoList (dir, chain, issuer, { chainId, now = Date.now(), freshS = null }) {
  if (!dir) return { why: 'no directory kept' }
  let raw
  try { raw = fs.readFileSync(keptCoListFile(dir, chain, issuer), 'utf8') } catch (e) { return { why: e && e.code === 'ENOENT' ? 'none kept' : `unreadable (${e && (e.code || e.message)})`, missing: Boolean(e && e.code === 'ENOENT') } }
  let b
  try { b = JSON.parse(raw) } catch (_) { return { why: 'not JSON' } }
  if (!b || b.chain !== chain || b.issuer !== issuer || b.chain_id !== chainId) return { why: 'another chain or issuer' }
  const at = Date.parse(b.read_at)
  if (!Number.isFinite(at)) return { why: 'no read_at' }
  if (at > now + 60e3) return { why: 'read_at is ahead of the clock' }
  if (now - at > (freshS ?? coListFreshS(issuer)) * 1000) return { why: 'older than a fresh list may be' }
  // The change check (Dinari): when it last found the lengths unchanged, and whether it saw them change since the read.
  const checkedAt = b.length_checked_at == null ? null : Date.parse(b.length_checked_at)
  if (checkedAt != null && !Number.isFinite(checkedAt)) return { why: 'a length_checked_at that is not a time' }
  if (checkedAt != null && checkedAt > now + 60e3) return { why: 'length_checked_at is ahead of the clock' }
  if (b.length_changed === true) return { why: 'a changed length was seen since its read' }
  if (!coListIsFresh({ issuer, records: [], at, checked_at: checkedAt ?? undefined }, now, freshS)) return { why: 'its last change check is older than a fresh list may be' }
  if (!Array.isArray(b.records) || !b.records.length) return { why: 'no records' }
  if (!b.records.every((r) => r && isKeptAddress(chain, r.address))) return { why: `a record without ${addressKindOf(chain) === 'solana' ? 'an address of its chain' : 'a lowercase address'}` }
  // A list kept from before 15.12 says `paused: []` for an issuer that publishes no pause: read as null, unknown.
  const records = b.records.map((r) => ({ ...r, paused: pausedOf({ ...r, issuer }) }))
  if (typeof b.source === 'string') records.source = b.source
  if (Number.isInteger(b.block)) records.block = b.block
  // Who confirmed it, kept across a restart; a name only (operatorName), anything else is dropped.
  if (operatorName(b.confirmed_by)) records.confirmed_by = b.confirmed_by
  if (b.lengths && Number.isInteger(b.lengths.dShares) && Number.isInteger(b.lengths.wrapped)) records.lengths = { dShares: b.lengths.dShares, wrapped: b.lengths.wrapped }
  const stamp = coStampOf(chainId, issuer, records)
  if (stamp.registry_hash !== b.registry_hash) return { why: 'its records do not give its registry_hash' }
  return { records, at, stamp, checkedAt: checkedAt ?? at, checkedBlock: Number.isInteger(b.length_checked_block) ? b.length_checked_block : null }
}

/**
 * A failed read, said in public words (/api/status, /status): a kind, never the raw message, which may quote a URL with
 * its key, a path or a system error code. The raw message stays in the log.
 */
export function publicReadError (msg) {
  const m = redactUrls(String(msg || ''))
  if (/disagree/i.test(m)) return 'two nodes disagree'
  if (/shrank/i.test(m)) return 'refused: the list shrank by more than half in one read'
  if (/empty list/i.test(m)) return 'refused: the issuer answered an empty list'
  if (/no node of another operator confirmed|no RPC gave a confirmed list/i.test(m)) return 'no node of another operator confirmed the list'
  if (/\b429\b|rate.?limit/i.test(m)) return 'rate limited'
  if (/time(d)? ?out|TimeoutError|aborted/i.test(m)) return 'timed out'
  const http = /\bHTTP (\d{3})\b/.exec(m)
  if (http) return `the source answered HTTP ${http[1]}`
  return 'the read failed'
}

/**
 * @param {object} o
 * @param {Record<string, number|null>} o.chainIds   chain name → chain id (null: it has none), for the chains this site serves
 * @param {Function} o.fetchImpl
 * @param {() => number} o.now
 * @param {Function} [o.log]
 * @param {Record<string, Function>} [o.readers]  issuer → reader (tests); default CO_READERS
 * @param {Record<string, Function>} [o.checkers] issuer → change check (tests); default CO_CHECKERS
 * @param {boolean} [o.enabled]  false: no co-issuer list is read, every answer is the primary one
 * @param {string} [o.listBase]  where /api/list serves a list by hash, or null
 * @param {string|null} [o.dir]   where the last good list of each chain and issuer is kept across restarts, or null (memory only)
 * @param {number|null} [o.everyMs]  one cadence for every list (tests); null: each issuer's own (coListEveryMs)
 * @param {number|null} [o.freshS]   one fresh window for every list (tests); null: each issuer's own (coListFreshS)
 * @param {number} [o.retryMs]       how soon a failed read is tried again, at most its issuer's cadence
 * @param {(chain: string) => readonly string[]} [o.issuersOf]  the issuers whose lists are kept for a chain; default CO_ISSUERS
 * @param {readonly string[]} [o.together]  issuers whose one list names tokens on several chains, read for all of them at
 *                                   once: when it is due for one chain it is read for each
 * @param {object|null} [o.hold]     the new-listing hold (apps/stocks-listing-hold.mjs): told of every good list, asked
 *                                   whether a co-listed address is held. null: nothing is held (tests)
 */
export function createCoLists ({ chainIds, fetchImpl, now, log = () => {}, readers = CO_READERS, checkers = readers === CO_READERS ? CO_CHECKERS : {}, enabled = true, everyMs = null, freshS = null, retryMs = CO_LIST_RETRY_MS, listBase = null, dir = null, hold = null, issuersOf = (c) => CO_ISSUERS[c] || [], together = [] }) {
  // An issuer with a change check, and its cadence, or null: read in full on its own clock (Ondo). An issuer whose rule
  // has a check but that was given no check function (tests with a reader of their own) is read in full at the check's pace.
  const checkOf = (issuer) => (typeof checkers?.[issuer] === 'function' ? coListCheck(issuer) : null)
  const everyOf = (issuer) => everyMs ?? (!checkOf(issuer) && coListCheck(issuer) ? coListCheck(issuer).every_ms : coListEveryMs(issuer))
  const freshOfIssuer = (issuer) => freshS ?? coListFreshS(issuer)
  const state = new Map() // `${chain}:${issuer}` → { chain, issuer, records, at, error, stamp, triedAt, busy, loaded }
  const byHash = new Map() // registry_hash hex → canonical list, the last 8, for /api/list
  const pairs = () => (enabled ? Object.keys(chainIds).flatMap((c) => issuersOf(c).filter((i) => readers[i]).map((i) => [c, i])) : [])
  const startedAt = now()

  function remember (chain, stamp, records) {
    byHash.set(stamp.registry_hash.slice(7), { chain, canonical: canonicalRegistry(records) })
    while (byHash.size > 8) byHash.delete(byHash.keys().next().value)
  }
  const stampOf = (chain, issuer, records) => coStampOf(chainIds[chain], issuer, records)

  // ── Kept across restarts ─────────────────────────────────────────────────────────────────────────────────────────
  const fileOf = (chain, issuer) => keptCoListFile(dir, chain, issuer)
  function save (s) {
    if (!dir) return
    const f = fileOf(s.chain, s.issuer), tmp = `${f}.${process.pid}.tmp`
    try {
      const body = { _schema_version: '1.0', chain: s.chain, chain_id: chainIds[s.chain], issuer: s.issuer, read_at: new Date(s.at).toISOString(),
        registry_hash: s.stamp.registry_hash, source: s.records.source || null, block: Number.isInteger(s.records.block) ? s.records.block : null, confirmed_by: operatorName(s.records.confirmed_by),
        lengths: s.lengths || null, length_checked_at: s.checkedAt != null ? new Date(s.checkedAt).toISOString() : null, length_checked_block: Number.isInteger(s.checkedBlock) ? s.checkedBlock : null, length_changed: s.changed === true,
        records: s.records.map((r) => ({ ...r })) }
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(tmp, JSON.stringify(body), { mode: 0o600 })
      fs.renameSync(tmp, f)
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }) } catch (_) {}
      log(`[co-issuer] ${s.chain}:${s.issuer}: the list could not be kept on disk (${String(e && e.code || e && e.message || e).slice(0, 80)})`)
    }
  }
  /** The kept list of a chain and issuer, if it checks out and is still fresh: { records, at, stamp } or null, with why. */
  function load (chain, issuer) {
    if (!dir) return null
    const k = readKeptCoList(dir, chain, issuer, { chainId: chainIds[chain], now: now(), freshS: freshOfIssuer(issuer) })
    if (k.records) return k
    if (!k.missing) log(`[co-issuer] ${chain}:${issuer}: the kept list is not loaded: ${k.why}`)
    return null
  }
  for (const [chain, issuer] of pairs()) {
    const kept = load(chain, issuer)
    if (!kept) continue
    // A list kept from before is a list seen: with no first-seen kept, the new-listing hold holds it its window (no age).
    // Seen by the hold before it is used (outside review, 15.12): a kept list the hold refuses is not loaded at all.
    if (hold) {
      try { hold.observe(chain, issuer, kept.records) } catch (e) { log(`[co-issuer] ${chain}:${issuer}: the kept list is not loaded: ${redactUrls(String(e && e.message || e)).slice(0, 200)}`); continue }
    }
    // Due again when its cadence comes round from its own read_at (and its check from its last check), as if this
    // process had read and checked it then.
    state.set(`${chain}:${issuer}`, { chain, issuer, records: kept.records, at: kept.at, error: null, stamp: kept.stamp, triedAt: kept.at, pending: null, loaded: true,
      lengths: lengthsOf(kept.records), checkedAt: kept.checkedAt, checkedBlock: kept.checkedBlock, checkTriedAt: kept.checkedAt, changed: false, checkError: null })
    remember(chain, kept.stamp, kept.records)
    log(`[co-issuer] ${chain}:${issuer}: the kept list is loaded (${kept.records.length} records, read ${Math.round((now() - kept.at) / 60e3)} min ago)`)
  }

  /** Whether a list read in full on its own clock is due: never read, or its wait is over (a failed read's is shorter). */
  const dueNow = (s, issuer) => s?.triedAt == null || now() - s.triedAt >= (s.error ? Math.min(retryMs, everyOf(issuer)) : everyOf(issuer))
  function readOne (chain, issuer, withOthers = false) {
    const k = `${chain}:${issuer}`
    const s = state.get(k) || { chain, issuer, records: null, at: null, error: null, stamp: null, triedAt: null, pending: null, loaded: false }
    state.set(k, s)
    // A read under way is waited for, never started twice; a list read recently is not read again, and a failed read
    // is tried again after retryMs (or the issuer's cadence, if that is sooner).
    if (s.pending) return s.pending
    const t = now(), chk = checkOf(issuer)
    if (!chk) {
      if (!withOthers && !dueNow(s, issuer)) return Promise.resolve()
      return start(s, () => full(s, k))
    }
    // With a change check: a full read when there is no list, a length changed, the lengths to compare are unknown, or
    // the last full read is due; never twice within one check interval (or one retry after a failure).
    const needFull = !s.records || s.changed || !s.lengths || t - s.at >= everyOf(issuer)
    if (needFull) {
      if (s.triedAt != null && t - s.triedAt < Math.min(s.error ? retryMs : chk.every_ms, everyOf(issuer))) return Promise.resolve()
      return start(s, () => full(s, k))
    }
    if (s.checkTriedAt != null && t - s.checkTriedAt < (s.checkError ? Math.min(retryMs, chk.every_ms) : chk.every_ms)) return Promise.resolve()
    return start(s, () => check(s, k))
  }
  function start (s, job) {
    s.pending = job().finally(() => { s.pending = null })
    return s.pending
  }
  function full (s, k) { s.triedAt = now(); return readInto(s, k) }
  // The change check: the lengths at one finalized block against the list's. Equal renews the list; changed makes it not
  // fresh (and is kept on disk, so the collectors see it too) and reads it in full at once. A check never makes a list.
  async function check (s, k) {
    s.checkTriedAt = now()
    const chk = checkOf(s.issuer)
    // A node behind the last read or the last check, or whose finalized block is too old, says nothing about now (outside
    // audit, 10.12): the change check passes such a node over and asks the next; one that still comes back here is refused,
    // and nothing is stamped from it.
    const minBlock = Math.max(...[s.records.block, s.checkedBlock].filter(Number.isInteger), -1)
    let got
    try {
      got = await checkers[s.issuer](fetchImpl, { chainId: chainIds[s.chain], minBlock: minBlock >= 0 ? minBlock : null, maxLagS: chk.max_lag_s ?? null, now })
      if (!got || !Number.isInteger(got.dShares) || !Number.isInteger(got.wrapped) || !Number.isInteger(got.block) || !Number.isFinite(got.time)) throw new Error('the check gave no lengths')
      if (got.block < minBlock) throw new Error(`the node's finalized block is behind the last read or check`)
      if (Number.isFinite(chk.max_lag_s) && now() - got.time > chk.max_lag_s * 1000) throw new Error(`the node's finalized block is too old: a stuck or lagging node`)
    } catch (e) {
      s.checkError = redactUrls(String(e && e.message || e)).slice(0, 200)
      s.checkErrorAt = now()
      log(`[co-issuer] ${k}: change check failed: ${s.checkError}`)
      return
    }
    s.checkError = null; s.checkErrorAt = null
    if (got.dShares === s.lengths.dShares && got.wrapped === s.lengths.wrapped) {
      Object.assign(s, { checkedAt: now(), checkedBlock: got.block })
      save(s)
      return
    }
    s.changed = true
    log(`[co-issuer] ${k}: the factory's lengths changed at block ${got.block}: the list is not used until it is read in full`)
    save(s)
    return full(s, k)
  }
  async function readInto (s, k) {
    const { chain, issuer } = s
    let read = null
    try {
      const records = read = await readers[issuer](fetchImpl, { chainId: chainIds[chain], chain })
      if (!records.length) throw new Error(`${issuer} on ${chain}: the issuer answered an empty list`)
      if (s.records && records.length * 2 < s.records.length) {
        s.shrunk = { from: s.records.length, to: records.length }
        throw new Error(`${issuer} on ${chain}: the list shrank from ${s.records.length} to ${records.length} in one read`)
      }
      // The new-listing hold sees every good read, never a refused one: its never-seen addresses wait from now. One that
      // drops more than the growth cap throws here, and is refused like any failed read.
      if (hold) hold.observe(chain, issuer, records)
      const stamp = stampOf(chain, issuer, records)
      remember(chain, stamp, records)
      // A full read is also a change check, at its own block.
      Object.assign(s, { records, at: now(), error: null, errorAt: null, shrunk: null, refused: null, stamp, loaded: false, lengths: lengthsOf(records), checkedAt: now(), checkedBlock: Number.isInteger(records.block) ? records.block : null, changed: false, checkError: null, checkErrorAt: null })
      save(s)
    } catch (e) {
      s.error = redactUrls(String(e && e.message || e)).slice(0, 200)
      s.errorAt = now()
      // A whole answer that was not taken because too much of the list was gone: read, and not a failed read (the alerts).
      s.refused = read?.length && (e?.code === 'list_shrank' || (s.records && read.length * 2 < s.records.length)) ? { from: s.records?.length ?? null, to: read.length } : null
      log(`[co-issuer] ${k}: ${s.error}`)
    }
  }

  /**
   * Read every co-issuer list that is due. Resolves when they are read, or, for a caller that asks for one chain, when that
   * chain's are; callers need not wait. A list being read is waited for, never read twice.
   * @param {string | null} [only]
   */
  const refresh = (only = null) => {
    const all = pairs(), shared = new Set(together.filter((i) => !checkOf(i) && all.some(([c, x]) => x === i && dueNow(state.get(`${c}:${i}`), i))))
    const reads = all.map(([c, i]) => readOne(c, i, shared.has(i)))
    return Promise.all(only === null ? reads : reads.filter((_, n) => all[n][0] === only))
  }

  // checked_at: the last good change check (a full read is one), or the read itself where no change check runs; changed: a
  // length seen to differ since the read (evm/core/stocks/issuers.mjs coListIsFresh).
  const listsOf = (chain) => pairs().filter(([c]) => c === chain).map(([c, i]) => {
    const st = state.get(`${c}:${i}`)
    return st ? { ...st, checked_at: checkOf(i) ? st.checkedAt : st.at, changed: st.changed === true } : { issuer: i, records: null, at: null }
  })
  /** The co-issuer lists of a chain that may decide an answer now, and the ones that may not. */
  const freshOf = (chain) => freshCoLists(listsOf(chain), now(), freshS)

  const noteOf = (chain, note) => (addressKindOf(chain) === 'solana' ? note.replace(SHA_RULE, SHA_RULE_AS_IS) : note)
  /** The proof a co-listed answer carries, shaped like evm/core/stocks/list-proof.mjs listProof. */
  function proofOf (chain, issuer) {
    const s = state.get(`${chain}:${issuer}`)
    if (!s || !s.stamp) return null
    return { ...listProof(s.stamp, { readAt: s.at, stale: Boolean(s.error || s.checkError), ledgerUrl: null, listBase }), note: noteOf(chain, CO_PROOF_NOTES[issuer] || CO_PROOF_NOTE) }
  }

  /** A verify body (status ok) widened by the chain's fresh co-issuer lists, with its own list_proof when co-listed. */
  function widenVerify (chain, body) {
    const { fresh, stale } = freshOf(chain)
    if (!fresh.length && !stale.length) return body
    const out = withCoListing(body, { chain, fresh, stale, now: now() })
    if (out.listed && !body.listed) out.list_proof = proofOf(chain, out.issuer)
    return out
  }

  /** The co-issuer listing of an address on a chain, from fresh lists: { issuer, record, at, records } or null. */
  function listingOf (chain, address) {
    const { fresh } = freshOf(chain)
    const hit = coListingOf(address, fresh)
    return hit ? { ...hit, records: fresh.find((l) => l.issuer === hit.issuer).records } : null
  }

  /**
   * Whether the co-issuer listing of an address is held as new (evm/core/stocks/listing-hold.mjs): { reason, since,
   * listed_since, hold_until? } or null. Only the listing's own issuer is asked. A held address is still named by
   * addressesOf: no look-alike claim is made about it either.
   */
  function heldOf (chain, address) {
    if (!hold) return null
    const hit = coListingOf(address, freshOf(chain).fresh)
    return hit ? hold.holdFor(chain, hit.issuer, hit.record.address) : null
  }

  /**
   * The fresh co-issuer lists of a chain as an answer that says "listed" may read them: { fresh, stale, held }. `fresh`
   * holds each list with its records still held as new taken out, `held` maps each of those addresses to { issuer,
   * record, reason, since, listed_since, hold_until? }.
   * ⚠ CO-ISSUER HOLD BYPASS (15.12): /verify and the passport asked heldOf, but search, the ticker page and the sitemap
   *   read freshOf and named a co-issuer's new listing as listed during its hold. Everything that names a co-issuer
   *   record as listed reads this; freshOf stays for coverage (which lists were read) and addressesOf (no look-alike
   *   claim about a held address either).
   */
  function answerableOf (chain) {
    const { fresh, stale } = freshOf(chain)
    const held = new Map()
    if (!hold) return { fresh, stale, held }
    const out = fresh.map((l) => {
      const keep = []
      for (const r of l.records || []) {
        const h = hold.holdFor(chain, l.issuer, r.address)
        if (h) held.set(r.address, { ...h, issuer: l.issuer, record: r })
        else keep.push(r)
      }
      return keep.length === (l.records || []).length ? l : { ...l, records: keep }
    })
    return { fresh: out, stale, held }
  }

  /**
   * Each co-issuer list of a chain as a signed verdict names it (evm/core/stocks/signed-verdict.mjs ListRead): the hash of
   * its addresses, when it was last confirmed (a full read, or for an issuer with a change check its last good check),
   * and stale when it may not decide an answer now. A list never read is left out (a missing list is never definite).
   */
  function readsOf (chain) {
    const { fresh } = freshOf(chain)
    return pairs().filter(([c]) => c === chain).map(([c, i]) => {
      const s = state.get(`${c}:${i}`)
      if (!s || !s.stamp || !Number.isFinite(s.at)) return null
      const confirmed = checkOf(i) && Number.isFinite(s.checkedAt) ? Math.max(s.at, s.checkedAt) : s.at
      return { issuer: i, listHash: '0x' + s.stamp.addresses_sha256, readAtMs: confirmed, stale: Boolean(s.error || s.checkError) || !fresh.some((l) => l.issuer === i) }
    }).filter(Boolean)
  }

  /** Every address any fresh co-issuer list names on a chain: a look-alike list never publishes one of these. */
  function addressesOf (chain) {
    const set = new Set()
    for (const l of freshOf(chain).fresh) for (const r of l.records) set.add(r.address)
    return set
  }

  /** For /api/status: each co-issuer list, its age and whether its last read failed. */
  function status () {
    return pairs().map(([c, i]) => {
      const s = state.get(`${c}:${i}`)
      return { chain: c, issuer: i, label: ISSUERS[i]?.label ?? i, asset_class: ISSUERS[i]?.asset_class ?? null, count: s?.records ? s.records.length : null,
        registry_age_s: s?.at != null ? Math.round((now() - s.at) / 1000) : null, fresh: freshOf(c).fresh.some((l) => l.issuer === i), last_read_failed: Boolean(s?.error || s?.checkError),
        // from_disk: the list in use was kept from before the restart and not read again yet. uptime_s: how long these lists
        // have been held, for stp-health's grace after a start (scripts/stocks/health-check.mjs CO_LIST_START_GRACE_S).
        from_disk: Boolean(s?.loaded), uptime_s: Math.round((now() - startedAt) / 1000),
        // For /status (owner, 09.12): when the list in use was read, who confirmed it (Dinari: a public node of another
        // operator, by its operator name; Ondo: null, its CSV is the issuer's own file), and the last read's failure, its
        // URLs replaced, while the latest read failed.
        read_at: s?.at != null ? new Date(s.at).toISOString() : null, confirmed_by: operatorName(s?.records?.confirmed_by),
        last_error: s?.error ? publicReadError(s.error) : s?.checkError ? publicReadError(s.checkError) : null,
        last_error_at: s?.error ? (s.errorAt != null ? new Date(s.errorAt).toISOString() : null) : s?.checkError && s.checkErrorAt != null ? new Date(s.checkErrorAt).toISOString() : null,
        // The change check (Dinari, 10.12): when and at which block it last found the factory's lengths unchanged (a full
        // read counts as one), and whether it saw them change since; null for a list read in full every time (Ondo).
        length_checked_at: checkOf(i) && s?.checkedAt != null ? new Date(s.checkedAt).toISOString() : null,
        length_checked_block: checkOf(i) && Number.isInteger(s?.checkedBlock) ? s.checkedBlock : null,
        length_checked_age_s: checkOf(i) && s?.checkedAt != null ? Math.round((now() - s.checkedAt) / 1000) : null,
        length_changed: checkOf(i) ? s?.changed === true : null }
    })
  }

  /**
   * The lists of a chain that were read and refused for what is gone from them, by issuer. `shrunk`: less than half of the one
   * held, { from, to }, until a whole one is read; null for a list that is not, undefined for one never read here.
   * `refused`: what the last read alone was refused for, { from, to }, from null with none held; null when it was taken or
   * failed. For the alerts alone (apps/verify-only-health.mjs).
   */
  const shrunkOf = (chain) => new Map(pairs().filter(([c]) => c === chain).map(([c, i]) => { const s = state.get(`${c}:${i}`); return [i, { shrunk: s?.records ? s.shrunk ?? null : undefined, refused: s?.refused ?? null }] }))

  /** A co-issuer list by the hex of its registry_hash, for /api/list, or null. */
  const listByHash = (hex) => byHash.get(hex) || null

  return { refresh, freshOf, answerableOf, proofOf, widenVerify, listingOf, heldOf, addressesOf, readsOf, status, shrunkOf, listByHash }
}
