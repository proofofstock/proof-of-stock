// apps/stocks-listing-hold.mjs: the site's side of the new-listing hold (evm/core/stocks/listing-hold.mjs): when each
// address was first seen, the bursts and the chain checks, per chain and issuer, and the one
// question apps/stocks-web.mjs and apps/stocks-co-issuers.mjs ask of it: is this listed address held, and why?
//
// Where each piece lives, and who writes it:
//   first seen, primary lists   the registry archive (<root>/stock-peg/history/registry-*.jsonl, the recorder's), read
//                               once at start, then this process's reads on top, kept in <dir> too: the recorder
//                               archives on its own clock, and a restart between a read here and its archiving must not
//                               restart a window or turn the next read into a burst. The earlier time wins. Bursts come
//                               from the archive and from the kept file.
//   first seen, co-issuers      <dir>/first-seen-<chain>-<issuer>.json, written here (a co-issuer list has no archive),
//                               with the bursts of those reads.
//   chain checks                <dir>/listing-checks-<chain>.json, written here: a confirmation is never asked twice.
//                               What each check asks about is the factory mirror's record of the creation
//                               (creationOf, from <root>/stock-peg/mirror.json): without one there is nothing to ask.
// Nobody releases a held address by hand (owner, 11.12): a burst waits its longer hold, then the chain check.
// <dir> is the site's own state directory for the issuer lists (STP_CO_ISSUERS_DIR on the host). Without one, first
// seen and checks live in memory, and a restart asks the chain again.
//
// ⚠ A CHECK NEVER HOLDS A REQUEST. Checks run in the background, one at a time per chain, started by the registry
//   refresh; an answer reads the last result. A failed check is tried again after CHECK_RETRY_MS, a contradicted one
//   after CHECK_MISMATCH_RETRY_MS; a confirmed one is kept.
import fs from 'node:fs'
import path from 'node:path'
import { listingTimeline } from '../evm/core/stocks/history.mjs'
import { holdOf, newListingHoldMs, burstHoldMs, listGrowthMax, burstOf, burstsOfTimeline, CHAIN_CHECK_FROM } from '../evm/core/stocks/listing-hold.mjs'
import { checkListingOnChain, LISTING_PATTERNS, WHY_CODES, NODE_ERROR_CODES } from '../evm/core/stocks/listing-chain-check.mjs'
import { isKeptAddress } from '../evm/core/stocks/address.mjs'
import { redactUrls, operatorName } from '../scripts/stocks/rpc-operators.mjs'

export const CHECK_RETRY_MS = 10 * 60e3
export const CHECK_MISMATCH_RETRY_MS = 60 * 60e3
/** How long a read that drops more than the growth cap must stay the same before its drop is taken as removals. */
export const SHRINK_CONFIRM_MS = 60 * 60e3

/**
 * @param {object} o
 * @param {Record<string, string>} o.roots          chain → data root
 * @param {Record<string, string>} o.primary        chain → the issuer whose list is the chain's own (archived)
 * @param {() => number} o.now
 * @param {Function} [o.fetchImpl]
 * @param {Function} [o.log]
 * @param {string|null} [o.dir]                     where first seen (co-issuers) and checks are kept, or null
 * @param {boolean} [o.enabled]                     false: nothing is ever held here (tests about something else)
 * @param {boolean} [o.checks]                      false: no chain check is started (results on disk still read)
 * @param {Record<string, string[]>} [o.rpcUrls]    chain → nodes for the chain check (tests); default the free ones
 * @param {object} [o.env]
 * @param {(chain: string, address: string) => object|null} [o.creationOf]  the factory mirror's record of a creation
 */
export function createListingHold ({ roots, primary, now, fetchImpl = fetch, log = () => {}, dir = null, enabled = true, checks = true, rpcUrls = {}, env = process.env, checker = checkListingOnChain, creationOf = () => null }) {
  const holdMs = newListingHoldMs(env), burstMs = burstHoldMs(env)
  const lists = new Map() // `${chain}:${issuer}` → { firstSeen: Map, bursts: Map(addr → ms), baseline: 'archive'|'kept'|'first_read'|null, loaded }
  const keyOf = (chain, issuer) => `${chain}:${issuer}`
  let version = 0
  const bump = () => { version++ }

  // ── First seen and bursts ─────────────────────────────────────────────────────────────────────────────────────────
  const firstSeenFile = (chain, issuer) => path.join(dir, `first-seen-${chain}-${issuer}.json`)
  function load (chain, issuer) {
    const k = keyOf(chain, issuer)
    // An archive that could not be read is read again a minute later, not left unread for the life of the process
    // (outside review, 11.12); until then nothing on the list is answered as listed (observe sets no baseline).
    if (lists.has(k)) { const c = lists.get(k); if (!(c.error && now() >= c.retryAt)) return c; lists.delete(k); bump() }
    // present: the addresses of the latest read (a removed one added back is new again); unverified: addresses of a
    // baseline read with no archive and nothing kept, which the chain must vouch for (review 11.12).
    const s = { firstSeen: new Map(), bursts: new Map(), baseline: null, error: null, present: null, presentAt: null, unverified: new Set() }
    if (primary[chain] === issuer) {
      try {
        // A list that drops more than the growth cap is a failed read there too (history.mjs: no mass re-listing).
        const t = listingTimeline(roots[chain], { dropMax: listGrowthMax(issuer, env) })
        // Both pieces, or neither (outside review, 15.12): first-seen times without their bursts would release a burst early.
        const bursts = burstsOfTimeline(t.batches, listGrowthMax(issuer, env))
        s.firstSeen = t.firstSeen
        s.bursts = bursts
        if (t.rows > 0) { s.baseline = 'archive'; s.present = t.present; s.presentAt = t.presentAt }
        if (t.torn || t.shrinks) log(`[listing-hold] ${k}: the registry archive has ${t.torn} torn line(s) and ${t.shrinks} short list(s), left out`)
      } catch (e) { s.error = 'the registry archive could not be read'; s.retryAt = now() + 60e3; log(`[listing-hold] ${k}: ${redactUrls(String(e && e.message || e)).slice(0, 200)}`) }
    }
    if (dir) {
      try {
        const b = JSON.parse(fs.readFileSync(firstSeenFile(chain, issuer), 'utf8'))
        if (b && b.chain === chain && b.issuer === issuer && b.first_seen && typeof b.first_seen === 'object') {
          // The later of the two times wins (a re-listing is the newer time; every doubt holds longer, review 11.12).
          for (const [a, t] of Object.entries(b.first_seen)) { const ms = Date.parse(t); if (isKeptAddress(chain, a) && Number.isFinite(ms) && !(s.firstSeen.get(a) >= ms)) s.firstSeen.set(a, ms) }
          // The newer of the two reads is the one a new address is compared with: the archive lags the server's reads.
          const keptAt = Date.parse(b.present_at)
          if (Array.isArray(b.present) && (!s.present || (Number.isFinite(keptAt) && !(s.presentAt >= keptAt)))) { s.present = new Set(b.present.filter((a) => isKeptAddress(chain, a))); s.presentAt = Number.isFinite(keptAt) ? keptAt : null }
          // Vouched for by nobody when kept; an archive that has the address now gives it a real time.
          for (const a of Array.isArray(b.unverified) ? b.unverified : []) if (isKeptAddress(chain, a) && !(s.baseline === 'archive' && s.firstSeen.get(a) > 0)) s.unverified.add(a)
          for (const [a, t] of Object.entries(b.bursts || {})) { const ms = Date.parse(t); if (isKeptAddress(chain, a) && Number.isFinite(ms) && !s.bursts.has(a)) s.bursts.set(a, ms) }
          if (s.firstSeen.size && !s.baseline) s.baseline = 'kept'
        }
      } catch (e) { if (!(e && e.code === 'ENOENT')) log(`[listing-hold] ${k}: the kept first-seen file is not read (${String(e && (e.code || e.message)).slice(0, 80)})`) }
    }
    lists.set(k, s)
    return s
  }
  function save (chain, issuer, s) {
    if (!dir) return
    const f = firstSeenFile(chain, issuer), tmp = `${f}.${process.pid}.tmp`
    const iso = (m) => Object.fromEntries([...m].map(([a, t]) => [a, new Date(t).toISOString()]))
    try {
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(tmp, JSON.stringify({ _schema_version: '1.0', chain, issuer, first_seen: iso(s.firstSeen), bursts: iso(s.bursts), present: s.present ? [...s.present] : null, present_at: Number.isFinite(s.presentAt) ? new Date(s.presentAt).toISOString() : null, unverified: [...s.unverified] }), { mode: 0o600 })
      fs.renameSync(tmp, f)
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }) } catch (_) {}
      log(`[listing-hold] ${chain}:${issuer}: first seen could not be kept (${String(e && (e.code || e.message)).slice(0, 80)})`)
    }
  }

  /** When an address was first seen on a list, as ms (0: before any baseline), or undefined. */
  const firstSeenOf = (chain, issuer, address) => load(chain, issuer).firstSeen.get(address)
  /** The first-seen map of a list (read-only use: trustOf's firstListedAt). */
  const firstSeenMap = (chain, issuer) => load(chain, issuer).firstSeen

  /**
   * A good read of a list (never a refused one). An address not on the previous read is new: never seen, or removed and
   * added back (review 11.12: a re-listing starts a new hold and, on Coinbase and Robinhood, a new chain check). With no
   * baseline (no archive, nothing kept, no earlier read) nothing on the read is trusted for its age: an issuer with a
   * chain check has each address vouched for on chain (unverified), any other waits the window from now.
   */
  function observe (chain, issuer, records) {
    const s = load(chain, issuer)
    // The archive unread and nothing kept: this read is no baseline. Its addresses stay with no time, so held, until the
    // archive reads (outside review, 11.12: a read failure must not turn the hold off).
    if (s.error && !s.baseline) return
    const cur = new Set()
    for (const r of records) { const a = r && r.address; if (isKeptAddress(chain, a)) cur.add(a) }
    // A read that drops more addresses than the growth cap is a failed read, not removals (outside review, 15.12): a short
    // or empty 200 from the issuer would otherwise make every missing token "removed", then re-listed and held as new on
    // the next good read. It throws, and the caller refuses the read. The same list read again SHRINK_CONFIRM_MS later is
    // a real delisting and is taken.
    if (s.present) {
      const dropMax = listGrowthMax(issuer, env)
      let dropped = 0
      for (const a of s.present) if (!cur.has(a)) dropped++
      if (dropped > dropMax) {
        const sig = [...cur].sort().join()
        const p = s.pendingShrink
        if (!(p && p.sig === sig && now() - p.since >= SHRINK_CONFIRM_MS)) {
          if (!p || p.sig !== sig) s.pendingShrink = { sig, since: now() }
          throw Object.assign(new Error(`${chain}:${issuer}: one read dropped ${dropped} addresses, more than ${dropMax}: a failed read, not removals, until the same list is read ${SHRINK_CONFIRM_MS / 60e3} min later`), { code: 'list_shrank' })
        }
        log(`[listing-hold] ${chain}:${issuer}: ${dropped} addresses left the list, read the same ${SHRINK_CONFIRM_MS / 60e3} min apart: taken as removed`)
      }
    }
    s.pendingShrink = null
    const fresh = [...cur].filter((a) => !s.firstSeen.has(a) || (s.present && !s.present.has(a)))
    const changed = !s.present || s.present.size !== cur.size || fresh.length > 0
    s.present = cur
    s.presentAt = now()
    if (!fresh.length) { if (changed) save(chain, issuer, s); return }
    const baseline = s.firstSeen.size > 0
    const t = now()
    if (!baseline) {
      s.baseline = 'first_read'
      if (needsCheck(chain, issuer)) { for (const a of fresh) { s.firstSeen.set(a, 0); s.unverified.add(a) } } else for (const a of fresh) s.firstSeen.set(a, t)
      log(`[listing-hold] ${chain}:${issuer}: no earlier list to compare with: this read of ${fresh.length} has no age, so ${needsCheck(chain, issuer) ? 'each is checked on chain before it is answered' : 'each waits the window'}`)
    } else {
      const back = fresh.filter((a) => s.firstSeen.has(a))
      for (const a of fresh) { s.firstSeen.set(a, t); s.unverified.delete(a) }
      // A re-listing is asked about again: an earlier confirmation was about an earlier listing.
      if (back.length) {
        if (needsCheck(chain, issuer)) { for (const a of back) { resultsOf(chain).delete(a); triedAt.delete(`${chain}:${a}`) } saveResults(chain) }
        log(`[listing-hold] ${chain}:${issuer}: ${back.length} removed address(es) added back: each held as new`)
      }
      const burst = burstOf(fresh, listGrowthMax(issuer, env), true)
      if (burst.length) {
        for (const a of burst) s.bursts.set(a, t)
        log(`[listing-hold] ${chain}:${issuer}: one read added ${burst.length} new addresses, more than ${listGrowthMax(issuer, env)}: each held ${burstMs / 3600e3} h, then checked on chain`)
      }
    }
    save(chain, issuer, s)
    bump()
  }

  // ── Chain checks ──────────────────────────────────────────────────────────────────────────────────────────────────
  const results = new Map() // chain → Map(address → result)
  const queue = new Map() // chain → { running, wanted: Set }
  const triedAt = new Map() // `${chain}:${addr}` → ms
  const checksFile = (chain) => path.join(dir, `listing-checks-${chain}.json`)
  function resultsOf (chain) {
    if (results.has(chain)) return results.get(chain)
    const m = new Map()
    if (dir) {
      try {
        const b = JSON.parse(fs.readFileSync(checksFile(chain), 'utf8'))
        // Only a confirmation is kept across a restart: anything else is asked again.
        for (const [a, r] of Object.entries(b && b.chain === chain && b.results ? b.results : {})) {
          if (isKeptAddress(chain, a) && r && r.status === 'confirmed' && Array.isArray(r.operators) && r.operators.length === 2) m.set(a, { status: 'confirmed', at: r.at ?? null, operators: r.operators.map(operatorName).filter(Boolean), block: Number.isInteger(r.block) ? r.block : null, why: null, ...(typeof r.created_at === 'string' ? { created_at: r.created_at } : {}) })
        }
      } catch (e) { if (!(e && e.code === 'ENOENT')) log(`[listing-hold] ${chain}: the kept chain checks are not read (${String(e && (e.code || e.message)).slice(0, 80)})`) }
    }
    results.set(chain, m)
    return m
  }
  function saveResults (chain) {
    if (!dir) return
    const f = checksFile(chain), tmp = `${f}.${process.pid}.tmp`
    try {
      fs.mkdirSync(dir, { recursive: true })
      const keep = Object.fromEntries([...resultsOf(chain)].filter(([, r]) => r.status === 'confirmed'))
      fs.writeFileSync(tmp, JSON.stringify({ _schema_version: '1.0', chain, results: keep }), { mode: 0o600 })
      fs.renameSync(tmp, f)
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }) } catch (_) {}
      log(`[listing-hold] ${chain}: chain checks could not be kept (${String(e && (e.code || e.message)).slice(0, 80)})`)
    }
  }
  const checkOf = (chain, address) => resultsOf(chain).get(address) || null
  const needsCheck = (chain, issuer) => Boolean(LISTING_PATTERNS[chain] && LISTING_PATTERNS[chain].issuer === issuer)

  /** Ask the chain about the addresses of a list that still need it. Returns at once; the checks run one by one. */
  function want (chain, issuer, addresses) {
    if (!enabled || !checks || !needsCheck(chain, issuer)) return
    const q = queue.get(chain) || { running: null, wanted: new Set() }
    queue.set(chain, q)
    for (const a of addresses) {
      const t = firstSeenOf(chain, issuer, a)
      // A burst and an unvouched baseline are checked whenever they came; anything else listed before CHAIN_CHECK_FROM is not.
      const ls = load(chain, issuer)
      if (!Number.isFinite(t) || (t < CHAIN_CHECK_FROM && !ls.bursts.has(a) && !ls.unverified.has(a))) continue
      // Where the chain's nodes keep only the latest state, a listing is asked about once it is old enough to be final.
      if (now() - t < (LISTING_PATTERNS[chain].minAgeMs || 0)) continue
      const r = checkOf(chain, a)
      // A confirmation stands for the listing it was about: one older than the (re-)listing is asked again.
      if (r && r.status === 'confirmed' && Date.parse(r.at) >= t) continue
      const last = triedAt.get(`${chain}:${a}`)
      if (last != null && now() - last < (r && r.status === 'mismatch' ? CHECK_MISMATCH_RETRY_MS : CHECK_RETRY_MS)) continue
      q.wanted.add(a)
    }
    if (!q.running && q.wanted.size) q.running = drain(chain, q).finally(() => { q.running = null })
  }
  async function drain (chain, q) {
    while (q.wanted.size) {
      const a = q.wanted.values().next().value
      q.wanted.delete(a)
      triedAt.set(`${chain}:${a}`, now())
      let r, creation = null
      try { creation = creationOf(chain, a) || null } catch (_) { creation = null }
      try { r = await checker(fetchImpl, { chain, address: a, creation, rpcUrls: rpcUrls[chain] || null, now }) } catch (e) { r = { status: 'failed', at: new Date(now()).toISOString(), operators: [], block: null, why: 'check_error' } }
      // Only our own codes reach an answer (coordinator, 11.12): a why outside WHY_CODES, or a node_errors entry outside
      // NODE_ERROR_CODES, is replaced, never passed on.
      const ne = Array.isArray(r.node_errors) ? r.node_errors.slice(0, 8).map((x) => ({ operator: operatorName(x && x.operator), code: NODE_ERROR_CODES.has(x && x.code) ? x.code : 'node_error' })) : []
      r = { status: r.status, at: r.at, operators: (r.operators || []).map(operatorName).filter(Boolean), block: Number.isInteger(r.block) ? r.block : null, why: r.why == null ? null : WHY_CODES.has(r.why) ? r.why : 'check_error', ...(ne.length ? { node_errors: ne } : {}), ...(typeof r.created_at === 'string' && Number.isFinite(Date.parse(r.created_at)) ? { created_at: new Date(Date.parse(r.created_at)).toISOString() } : {}) }
      const prev = checkOf(chain, a)
      resultsOf(chain).set(a, r)
      // Which node said what, in our own codes and operator domains only (never a URL or a node's text): without it a
      // failed check cannot be told from a rate limit, a timeout or a node that does not keep the transaction.
      if (r.status !== 'confirmed') log(`[listing-hold] ${chain} ${a}: chain check ${r.status}: ${r.why}${ne.length ? ` (${ne.map((x) => `${x.operator || 'unnamed'}: ${x.code}`).join(', ')})` : ''}`)
      if (r.status === 'confirmed') saveResults(chain)
      if (!prev || prev.status !== r.status) bump()
    }
  }
  /** Wait for the checks under way (tests). */
  const settled = async () => { for (const q of queue.values()) if (q.running) await q.running }

  // ── The question ──────────────────────────────────────────────────────────────────────────────────────────────────
  /** Whether a listed address of a list is held, and why: holdOf's answer, or null. */
  function holdFor (chain, issuer, address) {
    if (!enabled) return null
    const s = load(chain, issuer)
    const t = s.firstSeen.get(address)
    return holdOf({ firstListedAt: Number.isFinite(t) ? t : null, now: now(), holdMs, burstAt: s.bursts.get(address), burstMs, chainCheck: checkOf(chain, address), needsChainCheck: needsCheck(chain, issuer), baselineUnverified: s.unverified.has(address) })
  }
  /** A number that moves whenever an answer of holdFor may have moved, other than with the clock. */
  const versionOf = () => version

  /** How many of each, for /api/status (our own codes and operator domains only). */
  const countsOf = (xs) => { const o = {}; for (const x of xs) if (x != null) o[x] = (o[x] || 0) + 1; return o }
  /** For /api/status: where first seen came from, the bursts still held, and the chain checks. */
  function status (chain, issuer) {
    const s = load(chain, issuer)
    const res = [...resultsOf(chain).values()]
    return {
      enabled,
      hold_h: holdMs / 3600e3,
      growth_max: listGrowthMax(issuer, env),
      first_seen_from: s.baseline,
      first_seen_error: s.error,
      burst_hold_h: burstMs / 3600e3,
      bursts_held: [...s.bursts.values()].filter((t) => now() - t < burstMs).length,
      chain_check: needsCheck(chain, issuer) ? { pattern: LISTING_PATTERNS[chain].what, confirmed: res.filter((r) => r.status === 'confirmed').length, failed: res.filter((r) => r.status === 'failed').length, mismatch: res.filter((r) => r.status === 'mismatch').length, queued: queue.get(chain)?.wanted.size || 0, failed_why: countsOf(res.filter((r) => r.status === 'failed').map((r) => r.why)), node_errors: countsOf(res.filter((r) => r.status !== 'confirmed').flatMap((r) => (r.node_errors || []).map((x) => `${x.operator || 'unnamed'}: ${x.code}`))) } : null,
    }
  }

  return { holdFor, observe, want, firstSeenOf, firstSeenMap, versionOf, status, settled, holdMs, burstMs }
}
