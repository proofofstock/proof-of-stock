// @ts-check
// scripts/stocks/pool-ranges.mjs: which blocks of each pool contract the pool sweep (pool-sweep.mjs) has read, whose
// turn it is next, and how far behind each contract is.
//
// Why (28.12): each contract was read from the chain's first block to its head with one cursor, one contract after
// another. On Robinhood Chain a long history of old pools used up every hourly run, so the contracts after it had no
// turn, and a new look-alike with its first pool on any of them was not seen from the chain for days or weeks. New pools
// now come first: a contract far behind is read in two ranges.
//   - THE FRESH RANGE starts FRESH_DAYS under the head and follows the head. Every run reads it first.
//   - THE OLD RANGE goes from the contract's cursor up to the first block of the fresh range, with a part of the run kept
//     for it (OLD_SHARE) and whatever the fresh ranges leave. When it arrives, the two become one, and the cursor is at
//     the head's side again.
// A contract less than FRESH_DAYS behind has one range, as before: its cursor simply follows the head.
//
// In the state file (pool-tokens.json):
//   cursors[address]   as it always was: every block from the contract's start up to this one (not included) was read.
//   fresh[address]     { from, to }: also every block from `from` up to `to` (not included). Only while there is a gap.
//   starts[address]    where a contract began on a chain that does not start at block 0 (START_LOOKBACK).
//   progress           how far behind each contract was at the end of the last run, for the summary and stp-health.
//   text_reads         how the tokens' texts were read in the last run that read any (textReadsHealth), for stp-health.
// ⚠ `fresh` is written once a window of it was read in full, in the same whole-file write as its tokens and its retry
//   queue. A release before this one keeps the keys it does not know and goes on from `cursors`: it reads the fresh
//   range a second time and loses nothing.

/** @typedef {{ from: number, to: number }} Range  from: the first block read; to: the next block to read */
/** @typedef {{ id: string, behind: number, old_left: number, closest: number, closer_at: string }} Lag  in blocks; closer_at: the last run that brought the fresh range to the head, or nearer to it than ever before */
/** @typedef {{ head: number, at: string, sources: Record<string, Lag> }} Progress */
/** @typedef {{ cursors: Record<string, number>, fresh?: Record<string, Range>, starts?: Record<string, number>, progress?: Progress, text_reads?: TextReads, swept_at?: string }} SweepState */
/** @typedef {{ at: string, program: number, fallback: number, runs: number }} TextReads  runs: how many in a row read nothing but by the fallback */
/** @typedef {{ cursors: Record<string, unknown>, fresh?: Record<string, Range>, starts?: Record<string, number> }} ReadState  the file as a reader finds it: every number is checked */
/** @typedef {{ id: string, address: string }} Source */
/** @typedef {'fresh' | 'old'} Kind */
/** @typedef {{ next: number, end: number }} Work  the blocks still to read, both included */
/** @typedef {{ calls: number, reads: number, ms: number }} Budget */

/** Blocks in a day, at most: Base makes one every 2 s, Robinhood Chain one every 0.1 s at its fastest, so a span counted with it is never shorter than its name. */
export const BLOCKS_PER_DAY = Object.freeze(/** @type {Record<string, number>} */ ({ base: 43_200, robinhood: 864_000 }))
/** Where a source with no cursor starts, in blocks under the head: Base, seven days; else block 0. */
export const START_LOOKBACK = Object.freeze(/** @type {Record<string, number>} */ ({ base: 7 * 43_200 }))
/** How far under the head the fresh range starts: /after-the-flag looks back 15 days, and this is a day more. */
export const FRESH_DAYS = 16
/** @param {string} chain */
export const freshLookback = (chain) => FRESH_DAYS * (BLOCKS_PER_DAY[chain] ?? 43_200)
/** Runs in a row whose every text read fell back, for an alert: one may be the node's bad moment. */
export const FALLBACK_RUNS = 2
/** The part of a run kept for the old ranges while any is left, so they do finish however many new pools there are. */
export const OLD_SHARE = 1 / 3
/** A fresh range that has come no nearer to the head for this long is falling behind: an alert (poolSweepChecks). */
export const FRESH_STALE_MS = 6 * 3600_000
/** Hours without a run say nothing of falling behind (the host was down, another release ran): after a gap this long the count of FRESH_STALE_MS starts anew. */
export const RUN_GAP_MS = 3 * 3600_000

/** @param {unknown} n @returns {n is number} */
const isBlock = (n) => Number.isSafeInteger(n) && Number(n) >= 0
/** @param {ReadState} state @param {string} address @returns {number | null} */
const cursorOf = (state, address) => { const c = state.cursors[address]; return isBlock(c) ? c : null }
/** The fresh range as the file has it, or null when there is none or it makes no sense (its blocks are then read again). @param {ReadState} state @param {string} address @returns {Range | null} */
const freshOf = (state, address) => {
  const f = state.fresh?.[address]
  return f && isBlock(f.from) && isBlock(f.to) && f.from < f.to ? f : null
}

/** Make one range of two that touch: the cursor reached the first block of the fresh range. @param {SweepState} state @param {string} address */
function join (state, address) {
  const f = freshOf(state, address), c = cursorOf(state, address)
  if (!f || c === null || c < f.from) return
  state.cursors[address] = Math.max(c, f.to)
  delete state.fresh?.[address]
}

/** The two ranges of a source at this head: where each goes on, and where it ends. @param {SweepState} state @param {{ chain: string, address: string, head: number }} at @returns {{ fresh: Work & { split: boolean }, old: Work | null }} */
function rangesOf (state, { chain, address, head }) {
  join(state, address)
  const f = freshOf(state, address), c = cursorOf(state, address)
  if (f) return { fresh: { next: f.to, end: head, split: true }, old: { next: c ?? 0, end: f.from - 1 } }
  const next = c ?? (START_LOOKBACK[chain] ? Math.max(0, head - START_LOOKBACK[chain]) : 0)
  const start = head - freshLookback(chain)
  if (next < start) return { fresh: { next: start, end: head, split: true }, old: { next, end: start - 1 } }
  return { fresh: { next, end: head, split: false }, old: null }
}

/** What is left to read of one range of a source, or null. @param {SweepState} state @param {{ chain: string, address: string, head: number }} at @param {Kind} kind @returns {Work | null} */
export function workOf (state, at, kind) {
  const r = rangesOf(state, at)[kind]
  return r && r.next <= r.end ? { next: r.next, end: r.end } : null
}

/** The blocks from `from` up to `to` (not included) of a range were read in full: move it on. `from` is where workOf said it goes on. @param {SweepState} state @param {{ chain: string, address: string, head: number }} at @param {Kind} kind @param {number} from @param {number} to */
export function passed (state, at, kind, from, to) {
  const { address, chain } = at
  if (kind === 'fresh' && rangesOf(state, at).fresh.split) {
    if (!state.fresh || typeof state.fresh !== 'object') state.fresh = {}
    state.fresh[address] = { from: freshOf(state, address)?.from ?? from, to }
    return
  }
  if (START_LOOKBACK[chain] && cursorOf(state, address) === null) state.starts = { ...state.starts, [address]: from }
  state.cursors[address] = to
  join(state, address)
}

/**
 * From which block to which one a pool contract has been read without a gap, both included: the range nearest the head.
 * `from` is null where the file does not say it: a chain that does not start at block 0 (START_LOOKBACK), in a file whose
 * cursor is older than `starts`. Null: nothing of this contract was read.
 * @param {ReadState} state @param {string} chain @param {string} address @returns {{ from: number | null, to: number } | null}
 */
export function sweptRange (state, chain, address) {
  const f = freshOf(state, address), c = cursorOf(state, address)
  const start = START_LOOKBACK[chain] ? (state.starts?.[address] ?? null) : 0
  if (f && (c === null || c < f.from)) return { from: f.from, to: f.to - 1 }
  if (c === null || c === 0) return null
  return { from: start, to: Math.max(c, f?.to ?? 0) - 1 }
}

/**
 * Who reads next, in one range ('fresh' or 'old'): the sources that go on from the same block, as one group, because one
 * log query takes several contracts and costs what one costs (up to a node's limit of addresses x blocks, logs-limits.mjs). A group ends where another one waits, so the two go on
 * together from there: in a day of quiet contracts all are one group. A source with `alone` (its group failed in this run)
 * is a group of its own; one with `ended` has no turn.
 * New pools: the group nearest the head first, so a contract that keeps up is never kept waiting by one that catches up.
 * Old pools: the group furthest behind first. While one of them is `short` (its token reads ran out), only such groups
 * come: a contract with few pools must not use up the few calls that they still need.
 * @template {{ source: Source, alone: boolean, ended: boolean, short: boolean }} M
 * @param {SweepState} state @param {{ chain: string, head: number, kind: Kind, sources: M[] }} p
 * @returns {(Work & { kind: Kind, members: M[] })[]}
 */
export function groupsOf (state, { chain, head, kind, sources }) {
  /** @type {(Work & { kind: Kind, members: M[] })[]} */
  const groups = []
  for (const m of sources) {
    const w = m.ended ? null : workOf(state, { chain, address: m.source.address, head }, kind)
    if (!w) continue
    const g = m.alone ? null : groups.find((x) => x.next === w.next && !x.members[0].alone)
    if (g) { g.members.push(m); g.end = Math.min(g.end, w.end) } else groups.push({ ...w, kind, members: [m] })
  }
  groups.sort((a, b) => a.next - b.next)
  const together = groups.filter((g) => !g.members[0].alone)
  together.forEach((g, i) => { if (i + 1 < together.length) g.end = Math.min(g.end, together[i + 1].next - 1) })
  if (kind === 'fresh') groups.reverse()
  const short = kind === 'old' ? groups.filter((g) => g.members.some((m) => m.short)) : []
  return short.length ? short : groups
}

/**
 * Give every job a turn, and share what a run may still spend among them: in each round an equal part each, so none
 * starves, and round after round until no job has work or nothing is left. `jobs()`: who has work now. `left()`: what may
 * still be spent. `turn(job, share)` must read something or take its job out, or the rounds would never end.
 * @template J
 * @param {{ jobs: () => J[], left: () => Budget, turn: (job: J, share: Budget) => Promise<void> }} p
 */
export async function takeTurns ({ jobs, left, turn }) {
  for (let round = jobs(); round.length; round = jobs()) {
    const at = left(), n = round.length
    /** @param {number} now @param {number} then */
    const part = (now, then) => Math.min(now, Math.ceil(then / n))
    for (const job of round) {
      const b = left()
      if (!(b.calls > 0 && b.reads > 0 && b.ms > 0)) return
      await turn(job, { calls: part(b.calls, at.calls), reads: part(b.reads, at.reads), ms: part(b.ms, at.ms) })
    }
  }
}

/** Whether so long passed since the last run that it says nothing of falling behind. @param {SweepState} state @param {string} at */
const afterGap = (state, at) => !(Date.parse(at) - Date.parse(state.progress?.at ?? '') <= RUN_GAP_MS)

/** A run that could not start (the node gave no head): it counts as one that came no nearer. False when there is nothing to note it in. @param {SweepState} state @param {string} at */
export function noteNoRun (state, at) {
  const p = state.progress
  if (!p || !p.sources) return false
  if (afterGap(state, at)) for (const s of Object.values(p.sources)) s.closer_at = at
  p.at = at
  return true
}

/** Write into the state how far behind every source is at the end of a run. @param {SweepState} state @param {{ chain: string, sources: Source[], head: number, at: string }} p @returns {Progress} */
export function noteProgress (state, { chain, sources, head, at }) {
  const before = state.progress?.sources ?? {}, anew = afterGap(state, at)
  /** @type {Record<string, Lag>} */
  const lags = {}
  for (const { id, address } of sources) {
    const r = rangesOf(state, { chain, address, head }), was = before[address]
    const behind = Math.max(0, head + 1 - r.fresh.next)
    const closer = behind === 0 || !was || anew || !(behind >= was.closest)
    lags[address] = { id, behind, old_left: r.old ? r.old.end + 1 - r.old.next : 0, closest: closer ? behind : was.closest, closer_at: closer ? at : was.closer_at }
  }
  state.progress = { head, at, sources: lags }
  return state.progress
}

/** Write into the state how a run's texts were read (text-batch.mjs Stats). A run that read none says nothing. @param {SweepState} state @param {{ program: number, fallback: number }} stats @param {string} at */
export function noteTextReads (state, { program, fallback }, at) {
  if (program + fallback > 0) state.text_reads = { at, program, fallback, runs: program ? 0 : (state.text_reads?.runs ?? 0) + 1 }
}

/**
 * Whether the node still takes the gas-limited read (text-batch.mjs), for stp-health. Where it refuses it every time, the
 * sweep goes on by Multicall3, and one token that burns its gas fails its whole list again: nothing else would show that.
 * Null: the last run's reads did not all fall back.
 * @param {{ name: string, state: SweepState | null }} p @returns {{ bad: boolean, text: string } | null}
 */
export function textReadsHealth ({ name, state }) {
  const r = state?.text_reads
  if (!r || !(r.runs > 0)) return null
  return { bad: r.runs >= FALLBACK_RUNS, text: `${name}: the node refused the gas-limited read of token texts in every read of the pool sweep's last ${r.runs === 1 ? 'run' : `${r.runs} runs`}, so they were read by Multicall3, where one token that burns its gas fails its whole list. A flood of such tokens can hold new look-alikes back; see the stp-impostors journal.` }
}

/** Blocks as a stretch of the chain's own time. @param {string} chain @param {number} blocks */
function spanWords (chain, blocks) {
  const hours = blocks / (BLOCKS_PER_DAY[chain] ?? 43_200) * 24
  return hours < 1 ? 'under an hour' : hours < 48 ? `about ${Math.round(hours)} h` : `about ${Math.round(hours / 24)} days`
}

/** How far behind each contract is, one line each, for new pools and for old ones. @param {string} chain @param {Progress} progress @returns {string[]} */
export function progressWords (chain, progress) {
  return Object.values(progress.sources).map((s) => `${s.id}: new pools ${s.behind ? `are read up to ${spanWords(chain, s.behind)} behind the head` : 'are read up to the head'}; ${s.old_left ? `old pools, ${spanWords(chain, s.old_left)} of the chain still to read` : 'no old pools left to read'}`)
}

/**
 * The pool sweep of one chain, for stp-health: `state` is what readPoolState gave (null: the file cannot be read).
 * Bad only when the file cannot be read, when runs of FRESH_STALE_MS brought the fresh range of a contract no nearer to the
 * head, or when the look-alike list was built for that long with no sweep before it (`listAt`, null when not known, or
 * when that list was built with the sweep switched off). The hours are counted between runs, never up to now: a host that
 * was down, or a release back and forth, is no alert.
 * Old pools still being read are told in `words`, never an alert. Null: a file of a release before this check, or none yet.
 * @param {{ chain: string, name: string, state: SweepState | null, listAt?: number | null }} p
 * @returns {{ bad: boolean, text: string, words: string[] } | null}
 */
export function poolSweepHealth ({ chain, name, state, listAt = null }) {
  if (!state) return { bad: true, text: `${name}: the pool sweep's file cannot be read, so no new pool is read and no new look-alike is found from the chain's own pools. See the stp-impostors journal.`, words: [] }
  const p = state.progress
  if (!p || !p.sources) return null
  const words = progressWords(chain, p)
  // The release before this one writes swept_at and leaves `progress` as it was: that is a sweep that ran, too.
  const ran = Math.max(Date.parse(p.at) || 0, Date.parse(state.swept_at ?? '') || 0)
  if (listAt != null && listAt - ran > FRESH_STALE_MS) return { bad: true, text: `${name}: the pool sweep has not run, though the look-alike list was built (${Math.floor((listAt - ran) / 3600_000)} h after the last sweep). A new look-alike is not found from the chain's own pools; see the stp-impostors journal.`, words }
  // `!(<=)`, not `>`: a time that cannot be read is behind, never fine.
  const now = Date.parse(p.at)
  const late = Object.values(p.sources).filter((s) => !(now - Date.parse(s.closer_at) <= FRESH_STALE_MS))
  if (!late.length) return { bad: false, text: `${name}: the pool sweep keeps up with new pools. ${words.join('. ')}.`, words }
  const each = late.map((s) => `${s.id} (${Number.isFinite(Date.parse(s.closer_at)) ? `for ${Math.floor((now - Date.parse(s.closer_at)) / 3600_000)} h` : 'since a time the file does not give'})`)
  return { bad: true, text: `${name}: the pool sweep is falling behind on new pools of ${each.join(', ')}. A new look-alike with its first pool there is not found from the chain until it catches up; see the stp-impostors journal.`, words }
}
