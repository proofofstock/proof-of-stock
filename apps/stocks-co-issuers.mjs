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
//   never fresh past CO_LIST_FRESH_S from its read_at, the base the next read's shrink is measured against, and read
//   again at once. A file that does not check out (its hash, its chain, a read_at ahead of the clock) is not loaded.
import fs from 'node:fs'
import path from 'node:path'
import { readOndo, readDinari, DINARI_STORAGE_SLOT, DINARI_RELEASE_URL } from '../evm/core/stocks/registries.mjs'
import { CO_ISSUERS, CO_LIST_EVERY_MS, CO_LIST_FRESH_S, freshCoLists, withCoListing, coListingOf, ISSUERS } from '../evm/core/stocks/issuers.mjs'
import { stampList, listProof } from '../evm/core/stocks/list-proof.mjs'
import { canonicalRegistry } from '../evm/core/stocks/history.mjs'
import { redactUrls, operatorName } from '../scripts/stocks/rpc-operators.mjs'

// Dinari's nodes: the host's own first (STP_DINARI_RPC_BASE, comma-separated; never logged), then the public ones.
const dinariRpcs = (env) => String(env.STP_DINARI_RPC_BASE || '').split(',').map((s) => s.trim()).filter(Boolean)
export const CO_READERS = Object.freeze({ ondo: readOndo, dinari: (f, o) => readDinari(f, { ...o, rpcUrls: dinariRpcs(process.env) }) })

const SHA_RULE = 'addresses_sha256 is the SHA-256 of its addresses for this chain, lowercase, sorted bytewise, one per line, each ending in "\\n".'
const TAIL = 'This list is not recorded in the archive: ledger is null. stale: true means the latest read failed and this is the last good list.'
// Said in every co-issuer list_proof: what was read, and what cannot be reproduced the way a primary list can.
export const CO_PROOF_NOTES = Object.freeze({
  ondo: `Decided against this issuer's own list as read at read_at, from the file its addresses page links (source). The list is a CSV, so there is no one-line reproduce command; ${SHA_RULE} ${TAIL}`,
  // Dinari publishes no keyless list (its API wants a key): its own record of its dShares is its factory on chain.
  dinari: `Decided against Dinari's own record of its dShares as read at read_at. Dinari publishes no keyless list, so the set is read on chain from its DShareFactory (source), the factory Dinari's own release file names (${DINARI_RELEASE_URL}, production), at one finalized block, from the factory's storage: the dShares array of DShareFactoryStorage, at slot 0x${DINARI_STORAGE_SLOT.toString(16)} + 5 (ERC-7201), and the wrapped dShares array at + 3. The factory's own isTokenDShare(address) is asked of a sample of what was read, then of every dShare by a node of another operator at the same block (named in reproduce_unavailable), and answers for any one dShare you check; a wrapped dShare (AAPL.dw) is one whose asset() is a dShare of the set, each its own, and the second node reads the same wrapped slots. A symbol or name is shown only where both nodes read it the same. There is no one-line reproduce command; ${SHA_RULE} ${TAIL}`,
})
// What a co-issuer list_proof says in place of a reproduce command.
const CO_NO_RECIPE = Object.freeze({ ondo: 'the list is a CSV file; see note', dinari: 'the list is read from the issuer\'s factory on chain; see note' })
/** Ondo's note, by the name it had when Ondo was the only co-issuer. */
export const CO_PROOF_NOTE = CO_PROOF_NOTES.ondo

// The stamp a list gets, from its records alone: the same for a list read now and one loaded from disk.
const coStampOf = (chainId, issuer, records) => ({ ...stampList({ issuer, chainId, records }), source: records.source || null, reproduce: null, reproduce_unavailable: (CO_NO_RECIPE[issuer] || 'no recipe for this list; see note') + (Number.isInteger(records.block) ? `; read at block ${records.block}` : '') })
/** The file the last good list of a chain and issuer is kept in, under STP_CO_ISSUERS_DIR. */
export const keptCoListFile = (dir, chain, issuer) => path.join(dir, `co-list-${chain}-${issuer}.json`)

/**
 * The kept list of a chain and issuer (written by the site, createCoLists below), if it checks out and is still fresh:
 * { records, at, stamp }, or { why } when it is not there or not taken. Shared by the site at start and by
 * scripts/stocks/impostor-buyers.mjs, which takes the site's lists rather than reading Dinari's factory again (10.12).
 * @param {string} dir
 * @param {string} chain
 * @param {string} issuer
 * @param {{ chainId: number, now?: number, freshS?: number }} o
 */
export function readKeptCoList (dir, chain, issuer, { chainId, now = Date.now(), freshS = CO_LIST_FRESH_S }) {
  if (!dir) return { why: 'no directory kept' }
  let raw
  try { raw = fs.readFileSync(keptCoListFile(dir, chain, issuer), 'utf8') } catch (e) { return { why: e && e.code === 'ENOENT' ? 'none kept' : `unreadable (${e && (e.code || e.message)})`, missing: Boolean(e && e.code === 'ENOENT') } }
  let b
  try { b = JSON.parse(raw) } catch (_) { return { why: 'not JSON' } }
  if (!b || b.chain !== chain || b.issuer !== issuer || b.chain_id !== chainId) return { why: 'another chain or issuer' }
  const at = Date.parse(b.read_at)
  if (!Number.isFinite(at)) return { why: 'no read_at' }
  if (at > now + 60e3) return { why: 'read_at is ahead of the clock' }
  if (now - at > freshS * 1000) return { why: 'older than a fresh list may be' }
  if (!Array.isArray(b.records) || !b.records.length) return { why: 'no records' }
  if (!b.records.every((r) => r && typeof r.address === 'string' && /^0x[0-9a-f]{40}$/.test(r.address))) return { why: 'a record without a lowercase address' }
  const records = b.records.map((r) => ({ ...r }))
  if (typeof b.source === 'string') records.source = b.source
  if (Number.isInteger(b.block)) records.block = b.block
  // Who confirmed it, kept across a restart; a name only (operatorName), anything else is dropped.
  if (operatorName(b.confirmed_by)) records.confirmed_by = b.confirmed_by
  const stamp = coStampOf(chainId, issuer, records)
  if (stamp.registry_hash !== b.registry_hash) return { why: 'its records do not give its registry_hash' }
  return { records, at, stamp }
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
 * @param {Record<string, number>} o.chainIds   chain name → chain id, for the chains this site serves
 * @param {Function} o.fetchImpl
 * @param {() => number} o.now
 * @param {Function} [o.log]
 * @param {Record<string, Function>} [o.readers]  issuer → reader (tests); default CO_READERS
 * @param {boolean} [o.enabled]  false: no co-issuer list is read, every answer is the primary one
 * @param {string} [o.listBase]  where /api/list serves a list by hash, or null
 * @param {string|null} [o.dir]   where the last good list of each chain and issuer is kept across restarts, or null (memory only)
 */
export function createCoLists ({ chainIds, fetchImpl, now, log = () => {}, readers = CO_READERS, enabled = true, everyMs = CO_LIST_EVERY_MS, freshS = CO_LIST_FRESH_S, listBase = null, dir = null }) {
  const state = new Map() // `${chain}:${issuer}` → { chain, issuer, records, at, error, stamp, triedAt, busy, loaded }
  const byHash = new Map() // registry_hash hex → canonical list, the last 8, for /api/list
  const pairs = () => (enabled ? Object.keys(chainIds).flatMap((c) => (CO_ISSUERS[c] || []).filter((i) => readers[i]).map((i) => [c, i])) : [])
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
        registry_hash: s.stamp.registry_hash, source: s.records.source || null, block: Number.isInteger(s.records.block) ? s.records.block : null, confirmed_by: operatorName(s.records.confirmed_by), records: s.records.map((r) => ({ ...r })) }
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
    const k = readKeptCoList(dir, chain, issuer, { chainId: chainIds[chain], now: now(), freshS })
    if (k.records) return k
    if (!k.missing) log(`[co-issuer] ${chain}:${issuer}: the kept list is not loaded: ${k.why}`)
    return null
  }
  for (const [chain, issuer] of pairs()) {
    const kept = load(chain, issuer)
    if (!kept) continue
    state.set(`${chain}:${issuer}`, { chain, issuer, records: kept.records, at: kept.at, error: null, stamp: kept.stamp, triedAt: null, pending: null, loaded: true })
    remember(chain, kept.stamp, kept.records)
    log(`[co-issuer] ${chain}:${issuer}: the kept list is loaded (${kept.records.length} records, read ${Math.round((now() - kept.at) / 60e3)} min ago)`)
  }

  function readOne (chain, issuer) {
    const k = `${chain}:${issuer}`
    const s = state.get(k) || { chain, issuer, records: null, at: null, error: null, stamp: null, triedAt: null, pending: null, loaded: false }
    state.set(k, s)
    // A read under way is waited for, never started twice; a list read recently is not read again.
    if (s.pending) return s.pending
    if (s.triedAt != null && now() - s.triedAt < everyMs) return Promise.resolve()
    s.triedAt = now()
    s.pending = readInto(s, k).finally(() => { s.pending = null })
    return s.pending
  }
  async function readInto (s, k) {
    const { chain, issuer } = s
    try {
      const records = await readers[issuer](fetchImpl, { chainId: chainIds[chain] })
      if (!records.length) throw new Error(`${issuer} on ${chain}: the issuer answered an empty list`)
      if (s.records && records.length * 2 < s.records.length) throw new Error(`${issuer} on ${chain}: the list shrank from ${s.records.length} to ${records.length} in one read`)
      const stamp = stampOf(chain, issuer, records)
      remember(chain, stamp, records)
      Object.assign(s, { records, at: now(), error: null, errorAt: null, stamp, loaded: false })
      save(s)
    } catch (e) {
      s.error = redactUrls(String(e && e.message || e)).slice(0, 200)
      s.errorAt = now()
      log(`[co-issuer] ${k}: ${s.error}`)
    }
  }

  /** Read every co-issuer list that is due. Resolves when they are read; callers need not wait. */
  const refresh = () => Promise.all(pairs().map(([c, i]) => readOne(c, i)))

  const listsOf = (chain) => pairs().filter(([c]) => c === chain).map(([c, i]) => state.get(`${c}:${i}`) || { issuer: i, records: null, at: null })
  /** The co-issuer lists of a chain that may decide an answer now, and the ones that may not. */
  const freshOf = (chain) => freshCoLists(listsOf(chain), now(), freshS)

  /** The proof a co-listed answer carries, shaped like evm/core/stocks/list-proof.mjs listProof. */
  function proofOf (chain, issuer) {
    const s = state.get(`${chain}:${issuer}`)
    if (!s || !s.stamp) return null
    return { ...listProof(s.stamp, { readAt: s.at, stale: Boolean(s.error), ledgerUrl: null, listBase }), note: CO_PROOF_NOTES[issuer] || CO_PROOF_NOTE }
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
        registry_age_s: s?.at != null ? Math.round((now() - s.at) / 1000) : null, fresh: freshOf(c).fresh.some((l) => l.issuer === i), last_read_failed: Boolean(s?.error),
        // from_disk: the list in use was kept from before the restart and not read again yet. uptime_s: how long these lists
        // have been held, for stp-health's grace after a start (scripts/stocks/health-check.mjs CO_LIST_START_GRACE_S).
        from_disk: Boolean(s?.loaded), uptime_s: Math.round((now() - startedAt) / 1000),
        // For /status (owner, 09.12): when the list in use was read, who confirmed it (Dinari: a public node of another
        // operator, by its operator name; Ondo: null, its CSV is the issuer's own file), and the last read's failure, its
        // URLs replaced, while the latest read failed.
        read_at: s?.at != null ? new Date(s.at).toISOString() : null, confirmed_by: operatorName(s?.records?.confirmed_by),
        last_error: s?.error ? publicReadError(s.error) : null, last_error_at: s?.error && s.errorAt != null ? new Date(s.errorAt).toISOString() : null }
    })
  }

  /** A co-issuer list by the hex of its registry_hash, for /api/list, or null. */
  const listByHash = (hex) => byHash.get(hex) || null

  return { refresh, freshOf, proofOf, widenVerify, listingOf, addressesOf, status, listByHash }
}
