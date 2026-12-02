// evm/core/stocks/pool-life.mjs: the life of each pool a stock token trades in: when we first saw it deep enough to
// price the token, how deep it got, and when it lost that depth or vanished (owner, 01.12.2026: birth, peak, draining,
// death, with an alert). The recorder (scripts/stocks/stock-peg.mjs) folds every run's pools in; the health check
// (scripts/stocks/health-check.mjs) tells the owner about the big ones; the site serves them (apps/stocks-pools.mjs).
//
// Why not from the reading rows: a row keeps the five deepest eligible pools (peg.mjs TOP_POOLS). A pool that drops out
// of those five may have died, or others may have grown past it; the rows cannot tell which. This module sees every pool
// of the run, before that cut.
//
// ⚠ BORN IS "FIRST SEEN AT DEPTH", NOT A DEPLOY TIME. A pool is tracked from the first reading in which it holds at least
//   TRACK_FROM_USD. born_at is that reading. On a chain's first run nothing is known about before, so what is already
//   deep is written as source "already_live", never as a birth we watched.
// ⚠ DOUBT WRITES NOTHING. A pool missing from a reading is only counted toward "gone" when that reading is complete: the
//   aggregator answered without error and its list was not cut at its cap. GONE_AFTER_RUNS complete misses in a row.
// ⚠ THE DEPTH IS THE READING'S. liquidity_usd as peg.mjs takes it (the chain's where it reads the pool, the aggregator's
//   for Uniswap v4), so a drop here is the same number the passport shows, not a second opinion.
// ⚠ A DEPTH IS COMPARED ONLY ON THE SAME BASIS. The same pool is valued three ways: from the chain with both sides, from
//   the chain with the dollar side only (the issuer gave no price, so the stock side is not counted: onchain-pools.mjs),
//   or by an aggregator (a run where the chain was not read, or Uniswap v4). A switch between them moves the number by
//   up to half with no money moving. A drop is judged only against readings on its own basis: a reading on another one
//   neither confirms nor ends it. A drain is judged on every basis: a pool under the floor however it is valued is under
//   it, and one reading at or above the floor on any basis ends it (with the chain and an aggregator taking turns, a
//   drain judged per basis was never written).
// ⚠ A RISE MUST HOLD TOO (pool-life-v4, 02.12). On 01-02.12 money was put into empty Aerodrome pools for minutes to an hour
//   and taken out again. A rise was written at once and a fall only after its hold, so each
//   visit became a born or a revived, and two hours later a drained, and the owner was told. Now a pool is born, or
//   revived, only when every reading for riseHoldMs (HOLD_MS) has shown it at depth, CONFIRM_READINGS at least: until
//   then it is a candidate (a new pool, kept apart from the tracked ones) or a pending revival. A rise is told late, as a
//   fall is. The first run of a chain's archive is not waited for: what is deep then is already_live.
// ⚠ THE DOLLAR SIDE ALONE CANNOT ALWAYS PLACE A POOL. Valued on the dollar side only (the issuer gave no price), a pool
//   whose dollar side is under the floor may still hold more than the floor with its stock beside it. Such a reading is
//   at depth when the dollar side alone is at the floor, under it when the dollar side is under half of it, and between
//   the two it decides nothing: like a reading with no depth it neither starts, confirms nor ends a fall or a rise, and
//   unlike one it does not end a pending one (outside review, 02.12: with the chain and the dollar side taking turns, a
//   half floor that ended a pending drain hid a real one).
// ⚠ A DEPTH CAN BLINK. Some pools are run by a liquidity manager that takes every dollar out and puts it back seconds to
//   minutes later, all day (seen 01.12 on a Robinhood Chain Uniswap v3 pool). Every reading of the chain is then true,
//   and several of them in a row can still land in the empty windows. So a drop or a drain is written only when it has held on every reading for HOLD_MS, and for HOLD_BOUNCED_MS
//   when the pool has been seen to come back from one within BOUNCE_MEMORY_MS. A real drain stays drained; it is told
//   hours late, and that is the price.
//
// Files, under <root>/stock-peg/:
//   pool-life.json                   working state, one record per tracked pool (rewritten each run, atomically)
//   history/pools-YYYY-MM-DD.jsonl   one row per event, append-only (schemas/v2/stock-pool-event.schema.json)

import fs from 'node:fs'
import path from 'node:path'
import { eligiblePools, MIN_POOL_LIQUIDITY_USD } from './peg.mjs'
import { HISTORY_DIR } from './history.mjs'

export const POOL_RULE_VERSION = 'pool-life-v4'
/** A pool is tracked from the first reading at or above this: the depth peg.mjs needs to price a token from it. */
export const TRACK_FROM_USD = MIN_POOL_LIQUIDITY_USD
/** A drop is the depth falling by at least this share of the highest reading within DROP_WINDOW_MS before it. */
export const DROP_SHARE = 0.5
export const DROP_WINDOW_MS = 3600e3
/** One drop event per pool at most this often: a pool bleeding out run after run is one story, not twelve. */
export const DROP_REPEAT_MS = 6 * 3600e3
/** Complete readings in a row without the pool before it is written as gone (4 runs: an hour). */
export const GONE_AFTER_RUNS = 4
/** A drop or a drain is written only when the next reading on the same basis still shows it. Measured over the recorded
 *  history on 01.12: most drops of the deepest pools on Base came back in the very next reading (one venue's pools
 *  flicker), and a flicker is not a drain. */
export const CONFIRM_READINGS = 2
/** ...and only when every same-basis reading since the first one that showed it still shows it, this long after that
 *  first one (pool-life-v2, 01.12: a managed pool read empty several times in a row, and was full again). */
export const HOLD_MS = 2 * 3600e3
/** The hold for a pool that came back from a pending or written drop or drain within BOUNCE_MEMORY_MS: it blinks. */
export const HOLD_BOUNCED_MS = 6 * 3600e3
export const BOUNCE_MEMORY_MS = 7 * 86400e3
/** A candidate not seen in a reading for this long starts again: a single reading after a gap is not a held rise. */
export const CANDIDATE_GAP_MS = 3600e3
/** Where a reading puts a pool against the floor: true under it, false at it, null when the dollar side alone cannot tell. */
export const underFloor = (usd, basis) => (basis === 'chain_dollar_side' && usd >= TRACK_FROM_USD / 2 && usd < TRACK_FROM_USD ? null : usd < TRACK_FROM_USD)
/** An event is worth waking the owner for: a drop of the token's deepest pool; a drain or a disappearance of the
 *  deepest pool or of one that ever held this much. Equal to passport.mjs THIN_LIQUIDITY_USD (a test holds them equal;
 *  imported there would make a cycle). A drop of a side pool is kept and served, not told. */
export const MAJOR_PEAK_USD = 50_000
export const POOL_EVENTS = Object.freeze(['born', 'drop', 'drained', 'revived', 'gone'])
export const STATE_FILE = 'pool-life.json'
export const EVENTS_PREFIX = 'pools-'

const num = (v) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null }
const low = (s) => (typeof s === 'string' ? s.toLowerCase() : null)
const POOL_ID = /^0x[0-9a-f]{40}([0-9a-f]{24})?$/ // a pool contract, or a Uniswap v4 pool id
const day = (ms) => new Date(ms).toISOString().slice(0, 10)

/**
 * Every pool of a reading that prices the token against a reference asset, at any depth: { pool, dex_id, liquidity_usd }.
 * The same pools peg.mjs reads a price from, before its depth floor and its top-five cut. A pool the sources list
 * (the token on one side, a reference asset on the other) but give no depth or price for is kept with liquidity_usd
 * null: it is there, so it is not missing (outside review, 01.12: counted as absent, a pool nobody valued for an hour
 * was written gone with its money in place).
 */
export function poolsOf (token, pairs, referenceAssets = null, { tokenPriced = true } = {}) {
  const out = new Map()
  for (const p of Array.isArray(pairs) ? pairs : []) {
    const pool = low(p?.pairAddress), b = low(p?.baseToken?.address), q = low(p?.quoteToken?.address), t = low(token)
    if (!pool || !POOL_ID.test(pool) || out.has(pool)) continue
    const other = b === t ? q : q === t ? b : null
    if (other && (!referenceAssets || referenceAssets.has(other))) out.set(pool, { pool, dex_id: typeof p.dexId === 'string' ? p.dexId : null, liquidity_usd: null, basis: null })
  }
  for (const p of eligiblePools(token, pairs, 0, referenceAssets)) {
    const pool = low(p.pairAddress), usd = num(p?.liquidity?.usd)
    if (!pool || !POOL_ID.test(pool) || usd == null || usd < 0) continue
    // How this depth was valued (see the header): a chain read that gave a liquidity, with or without the stock side.
    const basis = p._onchain && num(p._onchain.liquidityUsd) != null ? (tokenPriced ? 'chain' : 'chain_dollar_side') : 'aggregator'
    // Replaced when unvalued so far or shallower. Not `!(cur >= usd)`: `null >= 0` is true in JS, so a pool drained to
    // exactly $0 kept its null seed and was never drained (outside review, 01.12).
    const cur = out.get(pool)?.liquidity_usd
    if (!out.has(pool) || cur == null || usd > cur) out.set(pool, { pool, dex_id: typeof p.dexId === 'string' ? p.dexId : null, liquidity_usd: usd, basis })
  }
  return [...out.values()]
}

/** Seen to come back from a drop, a drain or a disappearance within BOUNCE_MEMORY_MS: its next one must hold longer. */
const bouncing = (r, at) => Boolean(r.bounced_at) && at - Date.parse(r.bounced_at) < BOUNCE_MEMORY_MS

const deepestOf = (recs) => {
  let best = null
  for (const [pool, r] of Object.entries(recs)) if (r.state === 'alive' && (best == null || r.last_usd > recs[best].last_usd)) best = pool
  return best
}

/**
 * One token's reading folded into its pool records. Pure: returns the new records and the events, changes nothing.
 * @param {object} recs       pool -> record, this token's (from the state; {} for a token never seen)
 * @param {object} reading    { token, symbol, pools: poolsOf() or null, complete: boolean }; a pool without `basis` is one
 *                            basis with every other such pool
 * @param {object} p          { at: ms, chainId, firstArchive: boolean, candidates: { pool: { since, readings } },
 *                            riseHoldMs: how long a rise must hold (HOLD_MS) }
 */
export function stepToken (recs, reading, { at, chainId, firstArchive = false, candidates = {}, riseHoldMs = HOLD_MS }) {
  const next = {}
  const rose = (since, k) => riseHoldMs <= 0 || (k >= CONFIRM_READINGS && at - Date.parse(since) >= riseHoldMs)
  // Pools seen at depth and not tracked yet, until the rise has held: { pool: { since, readings, peak_usd, peak_at } }.
  const cand = {}
  for (const [k, c] of Object.entries(candidates || {})) cand[k] = { ...c }
  for (const [k, r] of Object.entries(recs || {})) next[k] = { ...r, recent: (r.recent || []).slice() }
  const events = []
  const atIso = new Date(at).toISOString()
  const prevDeepest = deepestOf(next)
  const ev = (event, pool, r, before, after, extra = {}) => events.push({
    _schema_version: '1.0', chain_id: chainId, event, at: atIso, source: event === 'born' && firstArchive ? 'already_live' : 'observed',
    rule_version: POOL_RULE_VERSION, token_address: reading.token, symbol: reading.symbol ?? null, pool, dex_id: r.dex_id ?? null,
    before_usd: before, after_usd: after, peak_usd: r.peak_usd, peak_at: r.peak_at, born_at: r.born_at, born_source: r.born_source,
    token_deepest: extra.token_deepest === null ? null : extra.token_deepest ?? pool === prevDeepest, // null: decided after the reading (born)
    since: extra.since ?? null, basis: extra.basis ?? null })
  if (!Array.isArray(reading.pools)) return { recs: next, events, candidates: cand } // nothing read: nothing learned, nothing missed
  const seen = new Set()
  for (const p of reading.pools) {
    seen.add(p.pool)
    const usd = p.liquidity_usd
    let r = next[p.pool]
    // Listed but not valued this reading: present (not missing), and nothing is decided about its depth. A pending fall
    // is dropped: "every reading since" cannot be said of a reading that showed nothing (outside review, 01.12).
    // A candidate is restarted by it too: "every reading" cannot be said of it either (outside review, 02.12).
    if (usd == null) { delete cand[p.pool]; if (r) { r.missing_runs = 0; r.missing_since = null; r.pending = null } continue }
    const basis = p.basis ?? null
    const under = underFloor(usd, basis)
    // The dollar side alone between half the floor and the floor: nothing is decided, and nothing pending is ended.
    if (under === null) { if (r) { r.missing_runs = 0; r.missing_since = null } continue }
    if (!r) {
      if (under) { delete cand[p.pool]; continue } // never deep, or not deep for long: not tracked
      // At depth: a candidate until every reading for riseHoldMs has shown it so (see the header). Born at its first
      // reading at depth, written at the reading that completes the hold, with the peak of the readings between.
      // A candidate also keeps its readings of the last hour, so a fall during the hold is judged as a drop once it is born.
      let c = { since: atIso, readings: 1, peak_usd: usd, peak_at: atIso, last_at: atIso, recent: [[at, usd, basis]] }
      const o = cand[p.pool]
      if (o && !(o.last_at && at - Date.parse(o.last_at) > CANDIDATE_GAP_MS)) {
        c = { ...o, readings: o.readings + 1, last_at: atIso, recent: [...(o.recent || []).filter(([t]) => at - t < DROP_WINDOW_MS), [at, usd, basis]],
          ...(usd > (o.peak_usd ?? -1) ? { peak_usd: usd, peak_at: atIso } : {}) }
      }
      if (!firstArchive && !rose(c.since, c.readings)) { cand[p.pool] = c; continue }
      delete cand[p.pool]
      r = next[p.pool] = { dex_id: p.dex_id, born_at: firstArchive ? atIso : c.since, born_source: firstArchive ? 'already_live' : 'observed',
        peak_usd: c.peak_usd ?? usd, peak_at: c.peak_at ?? atIso,
        last_usd: usd, last_at: atIso, last_basis: basis, recent: c.recent.slice(0, -1).concat([[at, usd, basis]]), missing_runs: 0, state: 'alive', last_drop_at: null }
      // Whether it is the token's deepest is decided once the whole reading is folded in (below): a candidate deeper than it
      // is not a pool of the token yet, and a pool born later in this reading is.
      ev('born', p.pool, r, null, usd, { token_deepest: null, basis })
      continue
    }
    const before = r.last_usd
    // The hour's readings on this reading's basis only (a record of v2 kept no basis per reading: they were all its last).
    r.recent = r.recent.map(([t, v, b]) => [t, v, b === undefined ? r.last_basis ?? null : b])
    const windowMax = r.recent.filter(([t, , b]) => at - t <= DROP_WINDOW_MS && b === basis)
      .reduce((m, [, v]) => Math.max(m, v), -Infinity)
    if (usd > r.peak_usd) { r.peak_usd = usd; r.peak_at = atIso }
    // A drop or a drain seen once is pending: written when every reading since still shows it, for HOLD_MS
    // (HOLD_BOUNCED_MS for a pool that blinks) and CONFIRM_READINGS readings at least, with the depth from before the fall
    // and whether the pool was the deepest then. A drop is judged on the basis it was seen on: a reading on another basis
    // leaves it as it is. A drain is under the floor on any basis: a reading under it on either continues the drain, one
    // at or above it on either ends it (outside review, 01.12: with the chain and an aggregator taking turns, a pool
    // falling from $100,000 to $2,000 was never drained, its pending fall reset at every change of basis).
    const pend = r.pending ? { basis: r.last_basis ?? null, ...r.pending } : null // a v2 pending fall was on the last basis
    const n = pend ? pend.readings + 1 : 1
    r.pending = null
    const dropFree = !r.last_drop_at || at - Date.parse(r.last_drop_at) >= DROP_REPEAT_MS
    // Held long enough to be written (HOLD_MS; HOLD_BOUNCED_MS for a pool seen to come back lately), counted from the
    // first reading that showed it.
    const hold = bouncing(r, at) ? HOLD_BOUNCED_MS : HOLD_MS
    const held = (since, k = n) => k >= CONFIRM_READINGS && at - Date.parse(since) >= hold
    const eventsBefore = events.length
    if (r.state === 'gone' || r.state === 'drained') {
      // Deep again on every reading for riseHoldMs: a revival, and a pool that comes back blinks (see the header). A gone
      // pool seen again still shallow is drained.
      if (!under) {
        // The depth before is the drained one, kept in the pending: every reading of the hold overwrites last_usd (outside
        // review, 02.12: a held revival was written "from $25,000 to $25,000").
        const cont = pend && pend.kind === 'revived', k = cont ? n : 1, since = cont ? pend.since : atIso, from = cont ? pend.before : (r.down_usd ?? before)
        if (rose(since, k)) { r.state = 'alive'; r.bounced_at = atIso; r.down_usd = null; ev('revived', p.pool, r, from, usd, { since: r.state_at ?? null, basis }) }
        else r.pending = { kind: 'revived', basis, before: from, readings: k, since, deepest: false }
      } else { if (r.state === 'gone') { r.state = 'drained'; r.state_at = atIso } r.down_usd = usd } // its own since for the revival that ends it; the depth it is down at
    } else if (under) {
      // The hold of a drain counts from the first reading below the floor, also when a drop was pending before it
      // (outside review, 01.12: a halving held for two hours, then one reading under $10,000, was written drained).
      const from = pend ? pend.before : before, cont = pend && pend.kind === 'drained', since = cont ? pend.since : atIso, k = cont ? n : 1
      if (held(since, k)) { r.state = 'drained'; r.state_at = atIso; r.down_usd = usd; ev('drained', p.pool, r, from, usd, { token_deepest: pend ? pend.deepest : p.pool === prevDeepest, since, basis }) }
      else r.pending = { kind: 'drained', basis, before: from, readings: k, since, deepest: pend ? pend.deepest : p.pool === prevDeepest }
    } else if (pend && pend.kind === 'drop' && pend.basis !== basis) {
      r.pending = pend // valued another way: this reading neither confirms nor ends the drop
    } else if (pend && pend.kind === 'drop' && usd <= pend.before * (1 - DROP_SHARE) && dropFree) {
      if (held(pend.since)) { r.last_drop_at = atIso; r.drop_line = pend.before * (1 - DROP_SHARE); r.drop_basis = basis; ev('drop', p.pool, r, pend.before, usd, { token_deepest: pend.deepest, since: pend.since, basis }) }
      else r.pending = { ...pend, readings: n }
    } else if (windowMax > 0 && usd <= windowMax * (1 - DROP_SHARE) && dropFree) {
      if (CONFIRM_READINGS <= 1 && HOLD_MS <= 0) { r.last_drop_at = atIso; ev('drop', p.pool, r, windowMax, usd, { since: atIso, basis }) }
      else r.pending = { kind: 'drop', basis, before: windowMax, readings: 1, since: atIso, deepest: p.pool === prevDeepest }
    }
    // A pending drop or drain the depth came back from: the pool blinks, and its next one must hold longer.
    if (pend && pend.kind !== 'revived' && !r.pending && events.length === eventsBefore) r.bounced_at = atIso
    // So is a written drop the depth came back above, on the drop's basis (outside review, 01.12; a record of v2 kept no
    // basis with its line: its drop was on its last basis).
    if (r.drop_line != null && r.drop_basis === undefined) r.drop_basis = r.last_basis ?? null
    if (r.drop_line != null && r.state === 'alive' && events.length === eventsBefore && basis === r.drop_basis && usd > r.drop_line) { r.bounced_at = atIso; r.drop_line = null }
    if (p.dex_id) r.dex_id = p.dex_id
    r.last_usd = usd; r.last_at = atIso; r.last_basis = basis; r.missing_runs = 0; r.missing_since = null
    r.recent = [...r.recent.filter(([t]) => at - t < DROP_WINDOW_MS), [at, usd, basis]]
  }
  // A pool born in this reading is the token's deepest when no pool tracked alive after it is deeper in this reading.
  const depthNow = new Map(reading.pools.filter((q) => q.liquidity_usd != null).map((q) => [q.pool, q.liquidity_usd]))
  for (const e of events) {
    if (e.event !== 'born' || e.token_deepest !== null) continue
    e.token_deepest = !Object.entries(next).some(([q, r]) => q !== e.pool && r.state === 'alive' && (depthNow.get(q) ?? -1) > e.after_usd)
  }
  // A candidate must be in every complete reading; an incomplete one (a source failed, a list was cut) proves nothing.
  if (reading.complete) for (const pool of Object.keys(cand)) if (!seen.has(pool)) delete cand[pool]
  for (const [pool, r] of Object.entries(next)) {
    if (seen.has(pool)) continue
    r.pending = null // not in this reading: as for a reading with no depth, a pending fall or revival is not held through it
    if (r.state === 'gone') continue
    if (!reading.complete) continue
    // GONE_AFTER_RUNS complete misses in a row; for a pool seen to come back lately, missing for HOLD_BOUNCED_MS too
    // (outside review, 01.12: a gone pool that comes back and vanishes again would be told each time).
    r.missing_runs = (r.missing_runs || 0) + 1
    if (!r.missing_since) r.missing_since = atIso
    if (r.missing_runs >= GONE_AFTER_RUNS && (!bouncing(r, at) || at - Date.parse(r.missing_since) >= HOLD_BOUNCED_MS)) {
      const before = r.last_usd
      r.state = 'gone'; r.state_at = atIso; r.recent = []; r.down_usd = before
      ev('gone', pool, r, before, null, { since: r.missing_since })
    }
  }
  return { recs: next, events, candidates: cand }
}

// ---------------------------------------------------------------------------------------------------------------- files

const histDir = (root) => path.join(root, 'stock-peg', HISTORY_DIR)
const statePath = (root) => path.join(root, 'stock-peg', STATE_FILE)

/** The working state, or null when there is none yet. An unreadable or torn state throws: read as empty, every deep pool
 *  would be "born" again. */
export function readPoolState (root) {
  let text
  try { text = fs.readFileSync(statePath(root), 'utf8') } catch (e) { if (e && e.code === 'ENOENT') return null; throw e }
  const s = JSON.parse(text)
  if (!s || typeof s !== 'object' || !s.tokens || typeof s.tokens !== 'object') throw new Error('pool-life state has no tokens')
  return s
}

function writeState (root, state) {
  const file = statePath(root), tmp = file + '.tmp'
  fs.mkdirSync(path.dirname(file), { recursive: true })
  // Flushed before the rename: after a power loss the rename may otherwise land before the data, leaving an empty state
  // that every later run refuses (outside review, 01.12).
  const fd = fs.openSync(tmp, 'w')
  try { fs.writeSync(fd, JSON.stringify(state)); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  fs.renameSync(tmp, file)
}

/** What makes an event the same event when a run is repeated: the rule, the token, the pool, the kind, and the first
 *  reading the event stands on (`since`), never the run's own time. The rule keeps a row of an older rule (no `since`)
 *  from standing for a new event whose `since` is unknown (outside review: a v2 `revived` row hid the first revival
 *  after the upgrade). */
export const eventKey = (e) => `${e.rule_version}|${e.token_address}|${e.pool}|${e.event}|${e.since ?? ''}`

/** The keys of the events already written today and yesterday (a repeated run lands within minutes of the first). */
function writtenKeys (root, at) {
  const keys = new Set()
  for (const d of [day(at - 86400e3), day(at)]) {
    let raw
    try { raw = fs.readFileSync(path.join(histDir(root), `${EVENTS_PREFIX}${d}.jsonl`), 'utf8') } catch (e) { if (e && e.code === 'ENOENT') continue; throw e }
    for (const line of raw.split('\n')) { if (!line) continue; try { keys.add(eventKey(JSON.parse(line))) } catch (_) { /* a torn line */ } }
  }
  return keys
}

function appendEvents (root, at, all) {
  // Events are written before the state. A run killed between the two is folded in again next run from the old state, and
  // finds the same events with the same keys: they are written once (outside review, 01.12).
  const have = all.length ? writtenKeys(root, at) : new Set()
  const rows = all.filter((e) => !have.has(eventKey(e)))
  if (!rows.length) return rows
  const dir = histDir(root)
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `${EVENTS_PREFIX}${day(at)}.jsonl`)
  // A torn last line (a run killed mid-write) is kept apart by a newline, as in history.mjs.
  let lead = ''
  try {
    const fd = fs.openSync(file, 'r')
    try { const size = fs.fstatSync(fd).size; if (size > 0) { const b = Buffer.alloc(1); fs.readSync(fd, b, 0, 1, size - 1); if (b[0] !== 0x0a) lead = '\n' } } finally { fs.closeSync(fd) }
  } catch (e) { if (!e || e.code !== 'ENOENT') throw e }
  fs.appendFileSync(file, lead + rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  return rows
}

/**
 * One run of one chain: fold each token's reading in, append the events, then save the state. Events go first: a run
 * killed between the two writes finds them again next run, and the ones already written are not written twice
 * (eventKey). A token whose record cannot be folded is counted invalid and keeps its old record; the others go on.
 * @param {object[]} readings  [{ token, symbol, pools, complete }], the tokens this run read
 * @returns {{ written: number, invalid: number, events: object, tracked: number, first: boolean }}
 */
export function recordPools ({ root, readings, chainId, at, validate = null, log = () => {}, riseHoldMs = HOLD_MS }) {
  const prev = readPoolState(root)
  const firstArchive = prev == null
  const state = prev || { _schema_version: '1.0', chain_id: chainId, started_at: new Date(at).toISOString(), tokens: {} }
  const ok = []
  let invalid = 0
  for (const rd of readings) {
    const token = low(rd.token)
    if (!token) continue
    let step
    try { step = stepToken(state.tokens[token] || {}, { ...rd, token }, { at, chainId, firstArchive, candidates: state.candidates?.[token], riseHoldMs }) } catch (e) {
      // One bad record stopped the pool life of the whole chain (outside review, 01.12).
      invalid++; log(`[pool-life] token ${token} not folded: ${String(e && e.message || e).slice(0, 200)}`); continue
    }
    const { recs, events, candidates } = step
    if (Object.keys(recs).length) state.tokens[token] = recs
    // Candidates live apart from the tracked pools: every reader of the state counts only those.
    if (Object.keys(candidates).length) (state.candidates ||= {})[token] = candidates
    else if (state.candidates) delete state.candidates[token]
    for (const e of events) {
      const v = validate ? validate('stock-pool-event', e) : { valid: true }
      if (v.valid) ok.push(e); else { invalid++; log(`[pool-life] invalid event ${e.pool}: ${JSON.stringify(v.errors).slice(0, 300)}`) }
    }
  }
  state.updated_at = new Date(at).toISOString()
  const fresh = appendEvents(root, at, ok)
  writeState(root, state)
  const by = {}
  for (const e of fresh) { const k = e.event + (e.source === 'already_live' ? ':already_live' : ''); by[k] = (by[k] || 0) + 1 }
  const tracked = Object.values(state.tokens).reduce((n, t) => n + Object.keys(t).length, 0)
  return { written: fresh.length, invalid, events: by, tracked, first: firstArchive }
}

/** Whether the owner should hear about this event now (scripts/stocks/health-check.mjs). A revival of a pool that once
 *  held MAJOR_PEAK_USD is told too: its drain or disappearance was, and the owner should not be left believing it (a
 *  deepest pool that never held that much is not: a revived pool is not the deepest of its reading). */
export const isMajor = (e) => Boolean(e) && (e.event === 'drop' ? e.token_deepest === true
  : e.event === 'revived' ? num(e.peak_usd) >= MAJOR_PEAK_USD
  : (e.event === 'drained' || e.event === 'gone') && (e.token_deepest === true || num(e.peak_usd) >= MAJOR_PEAK_USD))

const usdShort = (v) => (v == null ? '?' : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${Math.round(v / 1e3)}k` : `$${Math.round(v)}`)
const shortAddr = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '?')
/** One line of an alert. The symbol is the issuer's (the recorder reads it from the registry), never a token's own text. */
export function eventLine (e, chainName = '') {
  const what = { drop: 'lost half its depth within an hour', drained: 'drained below the depth we price from', gone: 'is gone from every source', revived: 'is deep again', born: 'appeared' }[e.event] || e.event
  const move = e.event === 'gone' ? `last ${usdShort(e.before_usd)}` : `${usdShort(e.before_usd)} → ${usdShort(e.after_usd)}`
  return `${chainName ? chainName + ' ' : ''}${e.symbol || shortAddr(e.token_address)}: ${e.token_deepest ? 'its deepest pool' : 'a pool'} (${e.dex_id || 'dex?'} ${shortAddr(e.pool)}) ${what}, ${move}, peak ${usdShort(e.peak_usd)} on ${String(e.peak_at || '').slice(0, 10)}`
}
