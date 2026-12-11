// scripts/stocks/peg-audit.mjs: once a day, stp-health (health-check.mjs) reads the day before's peg readings of each
// chain (<root>/stock-peg/stock-peg-YYYY-MM-DD.jsonl) and tells, in the daily message (alert-digest.mjs), what was
// published that should not have been, or that a reader should know was shown.
//
// Why (peg audit, 05.12): the audit read four weeks of readings at once and found a pool the chain reader could not
// decode giving the site its premium for weeks, quotes shown while the issuer marked trading halted, and the same pool's
// price jumping within half an hour. Each was visible in the readings the day it began; nobody read them. This is the
// part of that audit cheap enough to run every day: one pass over one day file per chain, counters only.
//
// Two kinds of finding:
//   - the recorder's own promises (recorder: true): a premium that is not the DEX price over the reference, a reading
//     with neither a premium nor a refusal, a premium with a refusal beside it, a premium against a quote the peg rule
//     refuses (evm/core/stocks/peg.mjs). None should ever happen; one that does is a recorder bug, told first.
//   - what the market or a source did and the site showed (recorder: false): facts for the owner to look at, not alerts.
//
// EPISODES (peg audit follow-up, 12.12). Four kinds are an anomaly that lasts: a lone pool, a frozen pool, a deepest pool
// apart from the others (pools_disagree), a reference too old while the exchange is open. For these the audit keeps the
// day's tokens, and the daily message says first which of them were not in the day before's audit: a new episode is
// what the owner must look at, one that goes on was told the day it began. The day before's tokens are the health
// check's state (audit.json), symbols only.
//
// It reads row by row and keeps per token only the last DEX price; the message carries counts and symbols, never a row.
// It stops at AUDIT_BUDGET_MS and says so: stp-health has two minutes for everything (deployment/systemd/stp-health.service).
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { MAX_REFERENCE_SPREAD, MAX_POOL_DISAGREEMENT } from '../../evm/core/stocks/peg.mjs'
import { REFERENCE_LAG_OPEN_S } from '../../evm/core/stocks/passport.mjs'
import { usEquitySession } from '../../evm/core/stocks/market-session.mjs'

/** The signal level of premium_above (evm/core/stocks/signals.mjs): a premium this large is what a reader acts on. */
export const AUDIT_SIGNAL_LEVEL = 0.03
/** The same pool's price moving more than this against any reading of it in the AUDIT_JUMP_WINDOW_MS before. */
export const AUDIT_JUMP = 0.10
export const AUDIT_JUMP_WINDOW_MS = 30 * 60e3
/** At most this long per chain, and for all chains together; what was read is told, marked partial. stp-health has two
 * minutes for its whole run, the instant alerts included, and the audit must never cost them. */
export const AUDIT_BUDGET_MS = 20_000
export const AUDIT_TOTAL_MS = 30_000
/** The day before is audited from this hour (UTC): its last run is written by then, and the daily message comes later. */
export const AUDIT_HOUR_UTC = 1
/** Tokens named per finding; the rest are counted. */
export const AUDIT_TOKENS_NAMED = 5
/** The most tokens of one episode kind kept from one chain's day, for the next day's "new" (the state stays small). */
export const EPISODE_TOKENS_KEPT = 300

/** In the order told: the recorder's promises first. */
export const AUDIT_FINDINGS = Object.freeze([
  Object.freeze({ kind: 'premium_arithmetic', recorder: true, text: 'a premium shown that is not the DEX price over the reference' }),
  Object.freeze({ kind: 'premium_without_reason', recorder: true, text: 'no premium and no refusal reason' }),
  Object.freeze({ kind: 'reason_with_premium', recorder: true, text: 'a premium shown with a refusal reason beside it' }),
  Object.freeze({ kind: 'premium_on_wide_quote', recorder: true, text: 'a premium shown against a quote crossed or wider than the peg rule allows' }),
  Object.freeze({ kind: 'premium_while_halted', recorder: false, text: 'a premium shown while the issuer marked trading halted' }),
  Object.freeze({ kind: 'deepest_off_others', recorder: false, text: "a premium shown from a deepest pool more than 2% from the median of the token's other pools" }),
  Object.freeze({ kind: 'aggregator_only_signal_level', recorder: false, text: 'a premium of 3% or more shown from an aggregator price alone, no chain reading behind it' }),
  Object.freeze({ kind: 'dex_jump_same_pool', recorder: false, text: "a premium shown after the same pool's price moved more than 10% within 30 minutes" }),
  // The episode kinds (see the header): each one's tokens are compared with the day before's.
  Object.freeze({ kind: 'lone_pool', recorder: false, episode: true, text: 'a premium of 3% or more shown from the only eligible pool of its token, with no other pool to check it against' }),
  Object.freeze({ kind: 'frozen_pool', recorder: false, episode: true, text: "a deepest pool frozen: its price stood still for hours while the issuer's reference moved (evm/core/stocks/pool-still.mjs)" }),
  Object.freeze({ kind: 'pools_disagree', recorder: false, episode: true, text: "a deepest pool apart from the token's other pools, its premium refused (pools_disagree)" }),
  Object.freeze({ kind: 'reference_old', recorder: false, episode: true, text: `a premium shown in the regular session against a reference unchanged for more than ${REFERENCE_LAG_OPEN_S / 60} minutes` }),
])
/** The episode kinds, in AUDIT_FINDINGS order. */
export const EPISODE_KINDS = Object.freeze(AUDIT_FINDINGS.filter((f) => f.episode).map((f) => f.kind))

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
// A symbol is the token's own text, set by whoever deployed it: printable ASCII only and short, so it cannot break a line
// of the daily message or fill it (as b20EventLine in health-check.mjs).
const symbolOf = (s) => (typeof s === 'string' && s ? s.replace(/[^\x20-\x7e]/g, '?').slice(0, 16) : null)
function median (xs) {
  const v = [...xs].sort((a, b) => a - b), h = v.length >> 1
  return v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2
}

/** One day's audit, fed row by row (parsed JSON, or null for a line that did not parse). */
export function newAudit () {
  const counts = new Map(AUDIT_FINDINGS.map((f) => [f.kind, { rows: 0, tokens: new Map() }]))
  // token -> its readings with a DEX price in the last AUDIT_JUMP_WINDOW_MS, oldest first: [{ t, pool, dex }]. A ramp of
  // small steps that adds up to a jump within the window is a jump (outside review, 06.12).
  const recent = new Map()
  let rows = 0, shown = 0, unreadable = 0
  const hit = (kind, sym) => { const c = counts.get(kind); c.rows++; c.tokens.set(sym, (c.tokens.get(sym) || 0) + 1) }
  return {
    add (r) {
      if (!r || typeof r !== 'object' || Array.isArray(r)) { unreadable++; return }
      rows++
      const tok = typeof r.token_address === 'string' ? r.token_address.toLowerCase() : null
      const sym = symbolOf(r.symbol) || (tok || '?').slice(0, 10)
      const t = Date.parse(r.observed_at)
      const ref = num(r.reference?.price_usd), dex = num(r.dex_price_usd), prem = num(r.premium)
      const refused = r.premium_refused ?? null
      const isShown = prem != null
      if (isShown) shown++
      // The recorder's promises.
      if (isShown && !(ref > 0 && dex > 0 && Math.abs(prem - (dex / ref - 1)) <= 1e-9)) hit('premium_arithmetic', sym)
      if (!isShown && refused == null) hit('premium_without_reason', sym)
      if (isShown && refused != null) hit('reason_with_premium', sym)
      const spread = num(r.reference?.spread)
      if (isShown && spread != null && (spread < 0 || spread > MAX_REFERENCE_SPREAD)) hit('premium_on_wide_quote', sym)
      // What was shown.
      if (isShown && r.reference?.halted === true) hit('premium_while_halted', sym)
      const top = Array.isArray(r.pools?.top) ? r.pools.top : []
      const others = top.slice(1).map((p) => num(p?.price_usd)).filter((x) => x > 0)
      if (isShown && dex > 0 && others.length && Math.abs(dex / median(others) - 1) > MAX_POOL_DISAGREEMENT) hit('deepest_off_others', sym)
      if (isShown && r.price_evidence?.evidence === 'none' && Math.abs(prem) >= AUDIT_SIGNAL_LEVEL) hit('aggregator_only_signal_level', sym)
      // The episode kinds.
      if (isShown && Math.abs(prem) >= AUDIT_SIGNAL_LEVEL && r.pools?.eligible === 1) hit('lone_pool', sym)
      const deepest = typeof r.dex_pool === 'string' ? top.find((p) => p && p.pair_address === r.dex_pool) : null
      if (refused === 'pool_frozen' || deepest?.frozen === true) hit('frozen_pool', sym)
      if (refused === 'pools_disagree') hit('pools_disagree', sym)
      const age = num(r.reference?.age_s)
      if (isShown && age != null && age > REFERENCE_LAG_OPEN_S && Number.isFinite(t) && usEquitySession(t).session === 'regular') hit('reference_old', sym)
      const seen = (tok && recent.get(tok)) || []
      const before = Number.isFinite(t) ? seen.filter((p) => p.t < t && t - p.t <= AUDIT_JUMP_WINDOW_MS) : []
      if (isShown && r.dex_pool && dex > 0 && before.some((p) => p.pool === r.dex_pool && Math.abs(dex / p.dex - 1) > AUDIT_JUMP)) hit('dex_jump_same_pool', sym)
      // A reading older than the newest one kept adds nothing: it cannot be the base of a later jump it was not before.
      if (tok && Number.isFinite(t) && dex > 0 && typeof r.dex_pool === 'string' && !(seen.length && t < seen[seen.length - 1].t)) {
        recent.set(tok, [...seen.filter((p) => t - p.t <= AUDIT_JUMP_WINDOW_MS), { t, pool: r.dex_pool, dex }])
      }
    },
    /** Only the findings that happened, in AUDIT_FINDINGS order; tokens most often first, then by name. */
    result () {
      const findings = []
      for (const f of AUDIT_FINDINGS) {
        const c = counts.get(f.kind)
        if (!c.rows) continue
        const tokens = [...c.tokens].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        findings.push({ kind: f.kind, recorder: f.recorder, ...(f.episode ? { episode: true, all: tokens.map(([s]) => s).slice(0, EPISODE_TOKENS_KEPT) } : {}), text: f.text, rows: c.rows, token_count: tokens.length, tokens: tokens.slice(0, AUDIT_TOKENS_NAMED) })
      }
      return { rows, shown, unreadable, findings }
    },
  }
}

/** The peg day file of one chain: <root>/stock-peg/stock-peg-<day>.jsonl, as the recorder writes it (stock-peg.mjs). */
export const pegDayFile = (root, day) => path.join(root, 'stock-peg', `stock-peg-${day}.jsonl`)

/**
 * Read one day file through the audit. { missing: true } when there is no file, { error } when it cannot be read;
 * partial: true when the budget ran out first (what was read is counted).
 */
export async function auditDayFile (file, { budgetMs = AUDIT_BUDGET_MS, clock = () => Date.now() } = {}) {
  const a = newAudit()
  const t0 = clock()
  let partial = false
  try {
    fs.accessSync(file, fs.constants.R_OK)
  } catch (e) { return e && e.code === 'ENOENT' ? { missing: true } : { error: String((e && e.code) || e) } }
  const input = fs.createReadStream(file)
  const rl = readline.createInterface({ input, crlfDelay: Infinity })
  try {
    for await (const l of rl) {
      if (!l) continue
      let o = null
      try { o = JSON.parse(l) } catch (_) { /* a torn line: counted as unreadable */ }
      a.add(o)
      if (clock() - t0 > budgetMs) { partial = true; break }
    }
  } catch (e) { return { error: String((e && e.code) || e) } } finally { rl.close(); input.destroy() }
  return { ...a.result(), partial }
}

/** The day to audit now (the UTC day before), or null when it was already audited or it is before AUDIT_HOUR_UTC. */
export function auditDue ({ lastDay, now, hour = AUDIT_HOUR_UTC }) {
  const d = new Date(now)
  if (d.getUTCHours() < hour) return null
  const day = new Date(now - 864e5).toISOString().slice(0, 10)
  return lastDay === day ? null : day
}

/**
 * The daily message's entry for one chain's day: a one-off event (alert-digest.mjs DIGEST_EVENTS), keyed by chain and
 * day, given only when there is something to tell. A clean day says nothing: the heartbeat already says the checks ran.
 */
export function auditChecks ({ chain, name = chain, day, result, prev = null }) {
  const key = `audit:${chain}:${day}`
  const head = `${name}, readings of ${day}`
  if (!result) return []
  if (result.skipped) return [{ key, bad: true, text: `${head}: not audited, the audit's time for the day was spent on the chains before it.` }]
  if (result.missing) return [{ key, bad: true, text: `${head}: no readings file; the recorder wrote nothing that day.` }]
  if (result.error) return [{ key, bad: true, text: `${head}: the readings could not be read (${result.error}); not audited.` }]
  const lines = result.findings.map((f) => `- ${f.recorder ? 'recorder: ' : ''}${f.text}: ${f.rows} reading(s), ${f.token_count} token(s) (${f.tokens.map(([s, n]) => `${s} ${n}`).join(', ')}${f.token_count > f.tokens.length ? ', ...' : ''}).`)
  // New episodes first: tokens of an episode kind that the day before's audit did not name. Without the day before's
  // tokens (the first audit, a state that was lost) nothing is called new: it would call every one new.
  const fresh = prev ? newEpisodes(result, prev) : []
  if (fresh.length) lines.unshift(...fresh.map((e) => `- NEW ${e.kind.replace(/_/g, ' ')}: ${e.tokens.slice(0, AUDIT_TOKENS_NAMED).join(', ')}${e.tokens.length > AUDIT_TOKENS_NAMED ? `, and ${e.tokens.length - AUDIT_TOKENS_NAMED} more` : ''}.`))
  if (result.unreadable) lines.push(`- ${result.unreadable} line(s) were not JSON.`)
  if (!result.rows && !result.unreadable && !result.partial) lines.push('- the readings file is empty: the recorder wrote no reading that day.')
  if (!lines.length && !result.partial) return []
  const tail = result.partial ? ` Read stopped at the time budget: only the first ${result.rows} reading(s) were audited.` : ''
  return [{ key, bad: true, text: `${head} (${result.rows} read, ${result.shown} with a premium${fresh.length ? `, ${fresh.reduce((a, e) => a + e.tokens.length, 0)} new episode(s)` : ''}):${tail}\n${lines.join('\n')}`.trimEnd() }]
}

/** The day's tokens of each episode kind, as the next day's `prev` takes them: { kind: [symbol, ...] }. */
export function episodesOf (result) {
  const out = {}
  for (const f of (result && Array.isArray(result.findings) ? result.findings : [])) if (f.episode && Array.isArray(f.all)) out[f.kind] = f.all
  return out
}

/** The episode kinds with tokens the day before did not have: [{ kind, tokens }], in AUDIT_FINDINGS order. */
export function newEpisodes (result, prev) {
  const out = []
  for (const [kind, tokens] of Object.entries(episodesOf(result))) {
    const before = new Set(Array.isArray(prev?.[kind]) ? prev[kind] : [])
    const fresh = tokens.filter((s) => !before.has(s))
    if (fresh.length) out.push({ kind, tokens: fresh })
  }
  return out
}

/**
 * `prev`: the day before's episode tokens per chain ({ chain: { kind: [symbol] } }), or null; `episodes`, when given, is
 * filled with this day's, for the next.
 * Every chain's audit of one day within AUDIT_TOTAL_MS together: a chain gets at most AUDIT_BUDGET_MS and what is left;
 * one that gets nothing is said, not audited. Never throws: an audit that fails is one line.
 * @param {{ chain: string, name?: string, root: string }[]} chains
 */
export async function auditAll ({ chains, day, totalMs = AUDIT_TOTAL_MS, budgetMs = AUDIT_BUDGET_MS, clock = () => Date.now(), read = auditDayFile, prev = null, episodes = null }) {
  const until = clock() + totalMs
  const out = []
  for (const { chain, name, root } of chains) {
    const left = Math.min(budgetMs, until - clock())
    let result
    if (left <= 0) result = { skipped: true }
    else result = await Promise.resolve().then(() => read(pegDayFile(root, day), { budgetMs: left, clock })).catch((e) => ({ error: String((e && e.code) || e) }))
    // A partial day is not compared: its missing tokens would be called gone, and named new tomorrow.
    const p = prev && prev[chain] && !result?.partial ? prev[chain] : null
    out.push(...auditChecks({ chain, name, day, result, prev: p }))
    // The day's episode tokens, for the next day's audit; a chain that was not read keeps the day before's.
    if (episodes) episodes[chain] = result && Array.isArray(result.findings) && !result.partial ? episodesOf(result) : (prev?.[chain] ?? null)
  }
  return out
}
