// apps/stocks-pools.mjs: the life of each pool as the site serves it (evm/core/stocks/pool-life.mjs): the recorder's
// working state (pool-life.json, one record per tracked pool) and its event archive (history/pools-<day>.jsonl).
// Read-only: the site never writes either. Held whole, refreshed with the site's background refresh; a read that fails
// keeps the last good copy and says so.
//
// ⚠ LISTS ARE A WINDOW, A TOKEN IS ALWAYS ANSWERED. As with the case archive (apps/stocks-history.mjs): a list across
//   tokens shows the last BULK_WINDOW_DAYS days, at most BULK_MAX events; one token gets its pools and its last
//   BULK_MAX events whenever they happened.
// ⚠ A DEPTH FACT, NOT A VERDICT. Nothing here changes whether a token is the issuer's; it says how deep its pools are and
//   were, which is what a buyer needs before a trade.

import fs from 'node:fs'
import path from 'node:path'
import { HISTORY_DIR } from '../evm/core/stocks/history.mjs'
import { STATE_FILE, EVENTS_PREFIX, POOL_EVENTS, TRACK_FROM_USD, DROP_SHARE, GONE_AFTER_RUNS, HOLD_MS, HOLD_BOUNCED_MS } from '../evm/core/stocks/pool-life.mjs'
import { BULK_WINDOW_DAYS, BULK_MAX, FULL_ARCHIVE } from './stocks-history.mjs'

/** How far back the site holds pool events in memory: older ones stay on disk. */
export const POOL_KEEP_DAYS = 30
/** What a pool event is, in every answer that carries one. */
export const POOL_RULES = Object.freeze({
  tracked_from_usd: TRACK_FROM_USD,
  born: `first reading with at least $${TRACK_FROM_USD} in the pool (not a deploy time); source already_live: it was that deep when the archive began`,
  drop: `the depth fell by ${DROP_SHARE === 0.5 ? 'half' : Math.round(DROP_SHARE * 100) + '%'} or more of the highest reading in the hour before, and every reading for ${HOLD_MS / 3600e3} hours still showed it (${HOLD_BOUNCED_MS / 3600e3} hours for a pool seen coming back in the last week); at most once per pool in 6 hours`,
  drained: `the depth fell below $${TRACK_FROM_USD}, and every reading for ${HOLD_MS / 3600e3} hours still showed it (${HOLD_BOUNCED_MS / 3600e3} hours for a pool seen coming back in the last week)`,
  hold: 'some pools are run by a manager that takes the money out and puts it back within minutes; a drop or a drain is written only once it has held, and one the pool came back from is no longer a recent warning',
  basis: 'a depth is compared only with readings valued the same way (the chain with both sides, the chain with the dollar side only, or an aggregator)',
  revived: `back at $${TRACK_FROM_USD} or more after drained or gone`,
  gone: `absent from ${GONE_AFTER_RUNS} complete readings in a row (15 minutes apart)`,
  depth: 'both sides of the pool in US dollars, as the reading takes it: the chain\'s where it reads the pool, the aggregator\'s otherwise',
})
const DAY_FILE = new RegExp('^' + EVENTS_PREFIX + '(\\d{4}-\\d{2}-\\d{2})\\.jsonl$')
const rowsOf = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } })

/** What the public sees of an event. */
export const publicPoolEvent = (e) => ({ event: e.event, at: e.at, source: e.source, token: e.token_address, symbol: e.symbol ?? null, pool: e.pool, dex_id: e.dex_id ?? null,
  before_usd: e.before_usd ?? null, after_usd: e.after_usd ?? null, peak_usd: e.peak_usd ?? null, peak_at: e.peak_at ?? null, born_at: e.born_at ?? null, born_source: e.born_source ?? null, token_deepest: e.token_deepest === true })
/** What the public sees of a pool's record. */
export const publicPool = (pool, r) => ({ pool, dex_id: r.dex_id ?? null, state: r.state, born_at: r.born_at, born_source: r.born_source, peak_usd: r.peak_usd, peak_at: r.peak_at, last_usd: r.last_usd, last_at: r.last_at })

/** How many of a token's tracked pools the passport serves the life of (pool_lives), alive and deepest first. */
export const POOL_LIVES_MAX = 20

export function createPoolStore ({ roots, now = () => Date.now(), log = () => {} }) {
  const state = new Map() // chain -> { tokens, events (oldest first), byToken: Map, startedAt, error }

  function refresh (chain) {
    const base = path.join(roots[chain], 'stock-peg')
    try {
      // Unchanged files and the same cut-off day: the last good read stands (site speed, 08.12: reparsed every five minutes).
      const dir = path.join(base, HISTORY_DIR)
      let names = []
      try { names = fs.readdirSync(dir) } catch (e) { if (!(e && e.code === 'ENOENT')) throw e }
      const from = new Date(now() - POOL_KEEP_DAYS * 86400e3).toISOString().slice(0, 10)
      const kept = names.map((f) => f.match(DAY_FILE)).filter((m) => m && m[1] >= from).map((m) => m[0]).sort()
      const statOf = (f) => { try { const st = fs.statSync(f); return `${st.size}:${st.mtimeMs}` } catch (e) { if (e && e.code === 'ENOENT') return 'none'; throw e } }
      const stamp = [from, statOf(path.join(base, STATE_FILE)), ...kept.map((f) => `${f}:${statOf(path.join(dir, f))}`)].join('|')
      const prev = state.get(chain)
      if (prev && !prev.error && prev.stamp === stamp) return
      let tokens = {}, startedAt = null, updatedAt = null
      try { const s = JSON.parse(fs.readFileSync(path.join(base, STATE_FILE), 'utf8')); tokens = s && s.tokens && typeof s.tokens === 'object' ? s.tokens : {}; startedAt = s?.started_at ?? null; updatedAt = typeof s?.updated_at === 'string' && Number.isFinite(Date.parse(s.updated_at)) ? s.updated_at : null } catch (e) { if (!(e && e.code === 'ENOENT')) throw e }
      const events = kept
        .flatMap((f) => rowsOf(path.join(dir, f))).filter((e) => e && POOL_EVENTS.includes(e.event) && typeof e.token_address === 'string')
      const byToken = new Map()
      for (const e of events) { if (!byToken.has(e.token_address)) byToken.set(e.token_address, []); byToken.get(e.token_address).push(e) }
      state.set(chain, { tokens, events, byToken, startedAt, updatedAt, error: null, stamp })
    } catch (e) {
      const prev = state.get(chain)
      state.set(chain, { ...(prev || { tokens: {}, events: [], byToken: new Map(), startedAt: null }), error: 'the pool archive could not be read' })
      log(`[pools ${chain}] ${String(e && e.message || e).slice(0, 300)}`)
    }
  }
  const of = (chain) => state.get(chain) || { tokens: {}, events: [], byToken: new Map(), startedAt: null, error: 'not loaded yet' }

  /** One token: its tracked pools, deepest first, and its last BULK_MAX events, newest first. */
  function token (chain, address) {
    const s = of(chain)
    const recs = s.tokens[address] || {}
    // Alive pools first, deepest first; then the drained and gone ones, latest seen first.
    const pools = Object.entries(recs).map(([p, r]) => publicPool(p, r))
      .sort((a, b) => (b.state === 'alive') - (a.state === 'alive') || (a.state === 'alive' ? b.last_usd - a.last_usd : String(b.last_at).localeCompare(String(a.last_at))))
    const ev = (s.byToken.get(address) || []).slice(-BULK_MAX).reverse().map(publicPoolEvent)
    return { chain, token: address, tracking_started_at: s.startedAt, rules: POOL_RULES, pools, events: ev, events_kept_days: POOL_KEEP_DAYS, error: s.error }
  }

  /** Events across tokens in the last BULK_WINDOW_DAYS days, newest first, at most BULK_MAX; count says how many. */
  function list (chain, { since = null, event = null, limit = BULK_MAX } = {}) {
    const s = of(chain)
    const from = now() - BULK_WINDOW_DAYS * 86400e3
    const t = Math.max(from, since ? Date.parse(since) : from)
    limit = Math.min(BULK_MAX, Math.max(1, limit))
    const all = s.events.filter((e) => (!event || e.event === event) && Date.parse(e.at) >= t).reverse()
    const counts = {}
    for (const e of all) counts[e.event] = (counts[e.event] || 0) + 1
    const tracked = Object.values(s.tokens).reduce((n, r) => n + Object.keys(r).length, 0)
    return { chain, tracking_started_at: s.startedAt, tracked, rules: POOL_RULES, window_days: BULK_WINDOW_DAYS, window_from: new Date(from).toISOString(), count: all.length, counts, events: all.slice(0, limit).map(publicPoolEvent), older: FULL_ARCHIVE, error: s.error }
  }

  /**
   * The deepest alive pool of a token in the recorder's state, with its life, for the passport; every tracked pool of
   * the token with its life (`pools`, alive and deepest first, at most POOL_LIVES_MAX), so check_before_buy can judge
   * each pool of a route that trades the stock (owner, 15.12, option 2); and the token's
   * drop/drained/gone events within `withinMs`, for simulate_buy. Null pool when nothing is tracked. `error` is the
   * last refresh's (null when it read): a failed one keeps the last good copy, and a fall written since is not in it.
   */
  function lifeOf (chain, address, { pool = null, withinMs = 86400e3 } = {}) {
    const s = of(chain)
    const recs = s.tokens[address] || {}
    let key = pool && recs[pool] ? pool : null
    if (!key) for (const [p, r] of Object.entries(recs)) if (r.state === 'alive' && (!key || r.last_usd > recs[key].last_usd)) key = p
    const evs = s.byToken.get(address) || []
    const lastOf = (p) => { for (let i = evs.length - 1; i >= 0; i--) if (evs[i].pool === p) return { event: evs[i].event, at: evs[i].at }; return null }
    const since = now() - withinMs
    // An event the pool has since come back from is history, not a warning (01.12: a managed pool read empty, then full):
    // a drain or a disappearance followed by its revival, a drop whose pool holds more than the drop's line again.
    const back = (e, i) => evs.slice(i + 1).some((x) => x.pool === e.pool && x.event === 'revived') ||
      (e.event === 'drop' && recs[e.pool]?.state === 'alive' && Number(e.before_usd) > 0 && recs[e.pool].last_usd > e.before_usd * (1 - DROP_SHARE))
    const recent = evs.map((e, i) => [e, i]).filter(([e, i]) => ['drop', 'drained', 'gone'].includes(e.event) && Date.parse(e.at) >= since && !back(e, i)).map(([e]) => publicPoolEvent(e))
    // A fall seen but not yet held long enough to be written (pool-life.mjs, HOLD_MS): no event yet, and no all-clear
    // either. check_before_buy takes no silence from a pool with one (methodology review, 07.12).
    const pendOf = (p) => { const pend = recs[p].pending; return pend && (pend.kind === 'drop' || pend.kind === 'drained') ? { kind: pend.kind, since: pend.since ?? null } : null }
    const lifeOfPool = (p) => ({ ...publicPool(p, recs[p]), last_event: lastOf(p), pending_fall: pendOf(p) })
    // Alive first, deepest first; then drained and gone, latest seen first (as token() lists them).
    const pools = Object.keys(recs)
      .sort((a, b) => (recs[b].state === 'alive') - (recs[a].state === 'alive') || (recs[a].state === 'alive' ? recs[b].last_usd - recs[a].last_usd : String(recs[b].last_at).localeCompare(String(recs[a].last_at))))
      .slice(0, POOL_LIVES_MAX).map(lifeOfPool)
    return { pool: key ? lifeOfPool(key) : null, pools, recent, error: s.error ?? null }
  }

  /**
   * For /api/status and get_data_freshness: when the recorder last wrote pool life (its state file's updated_at), how
   * many pools it tracks, and whether the site could read it. A stalled recorder shows as an old updated_at, never as "ok".
   */
  function status (chain) {
    const s = of(chain)
    const t = s.updatedAt ? Date.parse(s.updatedAt) : NaN
    return { updated_at: s.updatedAt ?? null, age_s: Number.isFinite(t) ? Math.max(0, Math.round((now() - t) / 1000)) : null, tracked_tokens: Object.keys(s.tokens || {}).length, error: s.error ?? null }
  }

  return { refresh, token, list, lifeOf, status, raw: of }
}
