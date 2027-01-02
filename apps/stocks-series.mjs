// apps/stocks-series.mjs: the paid history series (GET /api/history/series): one token on one chain over a range of
// days, by day or by hour, from the summaries scripts/stocks/peg-daily.mjs writes, with the registry changes and the
// look-alike case events of the same days from the archive (apps/stocks-history.mjs).
//
// ⚠ PAID, AND BOUNDED PER PASS. The free one-address-one-day window (/api/archive/at) stays as it is. The series is the
//   archive by the range, which is what nobody can rebuild later (owner, 10.11 and 19.11: "a window, not a download"),
//   so it is sold, never given: every request needs a live x402 pass, and each pass buys SERIES_CREDITS_PER_PASS credits
//   of series, whatever its rate allows. A day costs SERIES_COST_PER_DAY credits (more by the hour than by the day),
//   and only a day whose summary holds readings of the token is billed: a gap in the record costs nothing;
//   a request covers at most SERIES_MAX_DAYS days, and a pass's credits end with it. Buying another pass, even while one
//   is live, buys new credits. What the whole archive costs a scraper is therefore credits per token-day times the
//   pass price, and it grows with the archive.
// ⚠ NOTHING ON THE REQUEST PATH READS A DAY OF READINGS. The day aggregates of every summary are held in memory,
//   refreshed with the site's background refresh (a summary that did not change is not read again); the hourly ones are
//   read from one summary file per day asked, at most SERIES_MAX_DAYS.hour files, and the last few are kept.
// ⚠ EVERY CHECK THAT CAN REFUSE RUNS BEFORE THE PAYMENT. A bad range, an unknown token or a range with no summary is
//   a 4xx before any pass is asked for, so a payment is never taken for an answer that would be empty.
// ⚠ NOT ADVICE, NOT QUOTES. The premium is the deepest eligible pool's price against the issuer's own reference, as we
//   read both every 15 minutes; it is not an exchange quote, not a fill price and not a signal.

import fs from 'node:fs'
import path from 'node:path'
import { DAILY_DIR, DAILY_FORMAT } from '../scripts/stocks/peg-daily.mjs'
import { publicEvent } from './stocks-history.mjs'
import { UNTRUSTED_TEXT_NOTE } from '../evm/core/stocks/untrusted-text.mjs'

export const SERIES_FORMAT = 'proofofstock-series/1'
/** The first day the recorder wrote readings: nothing earlier exists, here or anywhere. */
export const SERIES_SINCE = '2026-11-08'
/** The most days one request covers, by interval. */
export const SERIES_MAX_DAYS = Object.freeze({ day: 31, hour: 7 })
/** Credits a day of series costs, by interval: an hourly day carries 24 points, a daily day one. */
export const SERIES_COST_PER_DAY = Object.freeze({ day: 1, hour: 4 })
/** Credits one pass buys. */
export const SERIES_CREDITS_PER_PASS = 31
/** Days counted as recent, today included. An older day costs SERIES_OLD_FACTOR times the credits of a recent one. */
export const SERIES_FRESH_DAYS = 7
export const SERIES_OLD_FACTOR = 3
/** Older token-days sold in one UTC day, to all buyers and keys together: what more wallets cannot get around. */
export const SERIES_OLD_DAYS_SOLD_PER_DAY = 500
/** Of those, what one address or one key may take, so that no single buyer can empty the day. */
export const SERIES_OLD_DAYS_PER_BUYER = 100
/** How far one pass goes on one token, counting back from today: a week by the hour, or this many days by the day. */
export const SERIES_DAYS_PER_PASS = SERIES_FRESH_DAYS + Math.floor((SERIES_CREDITS_PER_PASS - SERIES_FRESH_DAYS) / SERIES_OLD_FACTOR)
/** The age rule, in the words every public page uses. */
export const SERIES_AGE_RULE = `A day older than the last ${SERIES_FRESH_DAYS} takes ${SERIES_OLD_FACTOR} times the credits. Such token-days are limited each UTC day: ${SERIES_OLD_DAYS_SOLD_PER_DAY} to all buyers together, ${SERIES_OLD_DAYS_PER_BUYER} to one address or key (the count restarts with the server).`
/** Units of the pass's per-minute rate one series request takes, beside its credits: what it costs the server to answer. */
export const SERIES_UNITS = 10
/** Registry changes and case events in one answer, at most each; the answer says when there were more. */
export const SERIES_EVENTS_MAX = 200
/** Parsed hourly summaries kept in memory, per chain. */
const HOURS_CACHE = 8

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const ADDRESS_RE = /^0x[0-9a-f]{40}$/
const FILE_RE = /^peg-daily-(\d{4}-\d{2}-\d{2})\.json$/
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10)
const realDay = (d) => DAY_RE.test(d || '') && !Number.isNaN(Date.parse(d + 'T00:00:00Z')) && dayOf(Date.parse(d + 'T00:00:00Z')) === d
const addDays = (d, n) => dayOf(Date.parse(d + 'T00:00:00Z') + n * 864e5)

/** What each field of a point means, in the answer itself: a buyer's code should not need our docs to read it. */
export const SERIES_FIELDS = Object.freeze({
  readings: 'rows recorded for the token in the bucket; the recorder reads every token once every 15 minutes',
  priced: 'readings with a premium; a premium is refused when no eligible pool, no reference or disagreeing sources (refused)',
  premium: 'the deepest eligible pool\'s price over the issuer\'s reference, minus 1, as a fraction (0.01 is 1% above): median, min, max',
  deepest_pool_liquidity_usd: 'liquidity in USD of the deepest eligible pool, as read with the price: median, min',
  eligible_pools: 'pools deep enough and against a dollar stable or wrapped ETH: median, max',
  reference_age_s: 'seconds since the issuer\'s reference last changed, at reading time (it holds while the exchange is closed): median, max',
  refused: 'readings without a premium, by reason (schemas/v2/stock-peg.schema.json premium_refused)'
})
export const SERIES_NOT = 'Recorded observations, not advice and not exchange quotes: the premium is a DEX pool price against the issuer\'s own reference as we read both, not a price anyone could trade at. Not a trading signal.'

/** A stored aggregate (scripts/stocks/peg-daily.mjs aggregate) in the words of the answer. */
export function pointOf (t, a) {
  if (!a) return null
  return {
    t, readings: a.n, priced: a.priced,
    premium: a.p ? { median: a.p[0], min: a.p[1], max: a.p[2] } : null,
    deepest_pool_liquidity_usd: a.l ? { median: a.l[0], min: a.l[1] } : null,
    eligible_pools: a.e ? { median: a.e[0], max: a.e[1] } : null,
    reference_age_s: a.a ? { median: a.a[0], max: a.a[1] } : null,
    refused: a.r || {}
  }
}

/**
 * The question, checked whole before anything is paid. Returns { status, error } or the parsed query with its cost.
 * @param {URLSearchParams} q
 */
export function parseSeriesQuery (q, { chains, now = Date.now() }) {
  const chain = q.get('chain')
  if (!chains.includes(chain)) return { status: 400, error: `chain must be one of ${chains.join(', ')}` }
  const token = String(q.get('token') || '').toLowerCase()
  if (!ADDRESS_RE.test(token)) return { status: 400, error: 'token must be 0x followed by 40 hex characters' }
  const interval = q.get('interval') || 'day'
  if (!SERIES_MAX_DAYS[interval]) return { status: 400, error: 'interval must be day or hour' }
  const from = q.get('from')
  if (!realDay(from)) return { status: 400, error: 'from must be a real calendar day, YYYY-MM-DD (UTC)' }
  const today = dayOf(now)
  const max = SERIES_MAX_DAYS[interval]
  const to = q.get('to') == null ? [addDays(from, max - 1), today].sort()[0] : q.get('to')
  if (!realDay(to)) return { status: 400, error: 'to must be a real calendar day, YYYY-MM-DD (UTC)' }
  if (to < from) return { status: 400, error: 'to is before from' }
  if (from > today) return { status: 400, error: 'from is in the future' }
  if (to > today) return { status: 400, error: 'to is in the future' }
  if (to < SERIES_SINCE) return { status: 400, error: `the series begins ${SERIES_SINCE}: nothing was recorded before it` }
  const start = from < SERIES_SINCE ? SERIES_SINCE : from
  const days = Math.round((Date.parse(to) - Date.parse(start)) / 864e5) + 1
  if (days > max) return { status: 400, error: `one request covers at most ${max} days by the ${interval}; this range is ${days}` }
  return { chain, token, interval, from: start, to, days, max_cost: days * SERIES_COST_PER_DAY[interval], ...(q.get('to') == null ? { open: true } : {}) }
}

/**
 * Credits per pass. A pass is named by its client and its end time: buying another pass moves the end, which is a new
 * pass with new credits. Spent passes are forgotten once they end.
 */
export function createSeriesBudget ({ now = () => Date.now(), perPass = SERIES_CREDITS_PER_PASS } = {}) {
  const spent = new Map() // `${client}|${until}` → credits spent
  const keyOf = (client, until) => `${client}|${until}`
  const prune = () => { if (spent.size > 5000) for (const k of spent.keys()) if (Number(k.slice(k.lastIndexOf('|') + 1)) <= now()) spent.delete(k) }
  const left = (client, until) => (until > now() ? perPass - (spent.get(keyOf(client, until)) || 0) : 0)
  return {
    perPass,
    left,
    /** Whether the pass ending at `until` still holds `cost` credits. */
    has: (client, until, cost) => left(client, until) >= cost,
    /** Spends `cost` credits of that pass; false, spending nothing, when it does not hold them. */
    take (client, until, cost) {
      if (left(client, until) < cost) return false
      const k = keyOf(client, until)
      spent.set(k, (spent.get(k) || 0) + cost)
      prune()
      return true
    }
  }
}

/**
 * The day's allowance of older token-days, all buyers together. It is reserved before a payment is taken, so nobody pays
 * for days that are then sold out, and given back when the request ends without an answer. Held in this process: a
 * restart opens the day again.
 */
export function createOldDayCap ({ now = () => Date.now(), perDay = SERIES_OLD_DAYS_SOLD_PER_DAY, perBuyer = SERIES_OLD_DAYS_PER_BUYER } = {}) {
  let day = '', used = 0
  const by = new Map() // buyer → older token-days taken today
  const roll = () => { const d = dayOf(now()); if (d !== day) { day = d; used = 0; by.clear() } }
  return {
    perDay,
    perBuyer,
    /** A function that gives the reservation back, or null when the day's allowance, or this buyer's share, does not hold `n`. */
    reserve (n, buyer = '') {
      roll()
      if (!n) return () => {}
      const mine = by.get(buyer) || 0
      if (used + n > perDay || mine + n > perBuyer) return null
      used += n
      by.set(buyer, mine + n)
      const of = day
      return () => { roll(); if (day !== of) return; used -= n; by.set(buyer, by.get(buyer) - n) }
    }
  }
}

/**
 * The summaries of every chain. refresh() rereads only files whose size or time changed; a file that cannot be read
 * keeps its last good copy.
 */
export function createSeriesStore ({ roots, log = () => {} }) {
  const state = new Map() // chain → { days: Map(day → { stamp, built_at, complete, source, tokens: Map(addr → { s, d }) }), seen: Set(addr), error }
  const hourCache = new Map() // chain → Map(day → { stamp, tokens: { addr: h[] } }), insertion order = age

  const dirOf = (chain) => path.join(roots[chain], 'stock-peg', DAILY_DIR)
  function refresh (chain) {
    const prev = state.get(chain) || { days: new Map(), seen: new Set(), error: null }
    let names
    try { names = fs.readdirSync(dirOf(chain)) } catch (e) {
      if (e && e.code === 'ENOENT') { state.set(chain, { days: new Map(), seen: new Set(), error: null }); return }
      state.set(chain, { ...prev, error: 'the daily summaries could not be read' }); log(`[series ${chain}] ${String(e && e.message || e).slice(0, 300)}`); return
    }
    const days = new Map()
    let error = null
    for (const f of names.sort()) {
      const m = FILE_RE.exec(f)
      if (!m) continue
      const file = path.join(dirOf(chain), f)
      let st; try { st = fs.statSync(file) } catch (_) { continue }
      const stamp = `${st.size}:${st.mtimeMs}`
      const old = prev.days.get(m[1])
      if (old && old.stamp === stamp) { days.set(m[1], old); continue }
      try {
        const j = JSON.parse(fs.readFileSync(file, 'utf8'))
        if (j.format !== DAILY_FORMAT || j.day !== m[1] || !j.tokens || typeof j.tokens !== 'object') throw new Error(`${f} is not a ${DAILY_FORMAT} summary of its day`)
        const tokens = new Map(Object.entries(j.tokens).map(([a, v]) => [a, { s: v.s ?? null, d: v.d ?? null }]))
        days.set(m[1], { stamp, built_at: j.built_at, complete: j.complete === true, source: j.source || null, tokens })
      } catch (e) {
        if (old) days.set(m[1], old)
        error = 'a daily summary could not be read'
        log(`[series ${chain}] ${String(e && e.message || e).slice(0, 300)}`)
      }
    }
    const seen = new Set()
    for (const v of days.values()) for (const a of v.tokens.keys()) seen.add(a)
    state.set(chain, { days, seen, error })
  }
  const of = (chain) => state.get(chain) || { days: new Map(), seen: new Set(), error: 'not loaded yet' }

  /**
   * The hourly aggregates of one token on one day, with the summary they were read from (built_at, complete, source),
   * so an hourly answer never pairs one summary's hours with another's description. Checked as refresh() checks a
   * summary; cached by the stamp of the file as it was when read.
   */
  async function hoursOf (chain, day, token) {
    if (!of(chain).days.has(day)) return null
    let cache = hourCache.get(chain)
    if (!cache) { cache = new Map(); hourCache.set(chain, cache) }
    const file = path.join(dirOf(chain), `peg-daily-${day}.json`)
    const st = await fs.promises.stat(file)
    const stamp = `${st.size}:${st.mtimeMs}`
    let hit = cache.get(day)
    if (!hit || hit.stamp !== stamp) {
      const j = JSON.parse(await fs.promises.readFile(file, 'utf8'))
      if (j.format !== DAILY_FORMAT || j.day !== day || !j.tokens || typeof j.tokens !== 'object') throw new Error(`peg-daily-${day}.json is not a ${DAILY_FORMAT} summary of its day`)
      hit = { stamp, built_at: j.built_at, complete: j.complete === true, source: j.source || null,
        tokens: Object.fromEntries(Object.entries(j.tokens).map(([a, v]) => [a, Array.isArray(v.h) && v.h.length === 24 ? v.h : null])) }
    }
    cache.delete(day)
    cache.set(day, hit)
    while (cache.size > HOURS_CACHE) cache.delete(cache.keys().next().value)
    return { hours: hit.tokens[token] || null, built_at: hit.built_at, complete: hit.complete, source: hit.source }
  }

  /**
   * What can be known before payment. A day is billed only when a summary of it holds readings of the token: a day not
   * summarised, or without the token, is in the answer and costs nothing. Returns { status, error } (503 nothing
   * loaded; 404 a token never summarised on that chain, or no billable day in the range; 400 a range one pass cannot pay
   * for) or { billable, old, cost }.
   */
  function precheck ({ chain, token, from, to, interval, open = false }, now = Date.now()) {
    const s = of(chain)
    if (!s.days.size) return { status: 503, error: 'no daily summary is loaded on this server yet' }
    if (!s.seen.has(token)) return { status: 404, error: 'no reading of this token was ever summarized on this chain: it is not on the issuer\'s list, or has never been read' }
    const oldBefore = addDays(dayOf(now), 1 - SERIES_FRESH_DAYS)
    let billable = 0, old = 0, end = to
    for (let d = from; d <= to; d = addDays(d, 1)) {
      if (!s.days.get(d)?.tokens.has(token)) continue
      const more = d < oldBefore ? 1 : 0
      // A question with no `to` ends where one pass's credits end; one that names a dearer range is refused below.
      if (open && (billable + 1 + (old + more) * (SERIES_OLD_FACTOR - 1)) * SERIES_COST_PER_DAY[interval] > SERIES_CREDITS_PER_PASS) { end = addDays(d, -1); break }
      billable++
      old += more
    }
    if (!billable) return { status: 404, error: 'no summary of this range holds readings of this token yet' }
    const cost = (billable + old * (SERIES_OLD_FACTOR - 1)) * SERIES_COST_PER_DAY[interval]
    if (cost > SERIES_CREDITS_PER_PASS) return { status: 400, error: `this range takes ${cost} series credits and a pass buys ${SERIES_CREDITS_PER_PASS}: ask for fewer days (a day older than the last ${SERIES_FRESH_DAYS} takes ${SERIES_OLD_FACTOR} times the credits)` }
    return { billable, old, cost, to: end }
  }

  return { refresh, of, hoursOf, precheck }
}

/** Registry changes that touched the token, and case events of tokens imitating it (or of it), within the range. */
export function eventsOf (history, { chain, token, from, to }) {
  const lo = Date.parse(from + 'T00:00:00Z'), hi = Date.parse(to + 'T00:00:00Z') + 864e5
  const inRange = (at) => { const t = Date.parse(at); return t >= lo && t < hi }
  const raw = history.raw(chain)
  const registry = []
  for (const r of raw.registry || []) {
    if (!inRange(r.fetched_at) || !r.row) continue
    const change = (r.row.added || []).includes(token) ? 'added' : (r.row.removed || []).includes(token) ? 'removed' : (r.row.changed || []).includes(token) ? 'changed' : null
    if (change) registry.push({ at: r.fetched_at, change, registry_hash: r.hash, prev_hash: r.prev_hash ?? null })
  }
  const cases = (raw.events || []).filter((e) => (e.registry_address === token || e.address === token) && inRange(e.at)).map(publicEvent)
  return { registry, cases }
}

/**
 * The answer to a paid, prechecked query.
 * @param {object} p
 * @param {object} p.store    createSeriesStore()
 * @param {object} p.history  apps/stocks-history.mjs store
 * @param {(day: string) => object|null} p.anchorOf  the day's anchor, as /api/archive/at names it
 */
export async function seriesAnswer ({ store, history, anchorOf = () => null, query, credits = null, now = Date.now() }) {
  const { chain, token, interval, from, to } = query
  const s = store.of(chain)
  const days = []
  const points = []
  let symbol = null
  for (let d = from; d <= to; d = addDays(d, 1)) {
    let meta = s.days.get(d)
    const entry = meta ? meta.tokens.get(token) : null
    if (entry && entry.s) symbol = entry.s
    // By the hour, the day is described by the very file its hours came from.
    let hours = null
    if (entry && interval === 'hour') { const h = await store.hoursOf(chain, d, token); hours = h ? h.hours : null; if (h) meta = h }
    const a = anchorOf(d)
    days.push({
      day: d,
      status: !meta ? 'not_summarized' : !entry ? 'no_readings' : meta.complete ? 'complete' : 'partial',
      billed: Boolean(entry),
      source: meta && meta.source ? { file: meta.source.file, bytes: meta.source.bytes, sha256: meta.source.sha256 } : null,
      built_at: meta ? meta.built_at : null,
      anchor: a ? { sha256: a.sha256, manifest_url: a.manifest_url } : null
    })
    if (!entry) continue
    if (interval === 'day') {
      const p = pointOf(d, entry.d)
      if (p) points.push(p)
    } else {
      (hours || []).forEach((h, i) => { const p = pointOf(`${d}T${String(i).padStart(2, '0')}:00:00Z`, h); if (p) points.push(p) })
    }
  }
  const ev = eventsOf(history, { chain, token, from, to })
  return {
    format: SERIES_FORMAT,
    chain, token, symbol, interval, from, to,
    generated_at: new Date(now).toISOString(),
    cadence: 'one reading per issuer-listed token every 15 minutes; a point aggregates the readings of its UTC hour or day',
    fields: SERIES_FIELDS,
    points,
    days,
    registry_changes: ev.registry.slice(0, SERIES_EVENTS_MAX),
    case_events: ev.cases.slice(0, SERIES_EVENTS_MAX),
    ...(ev.registry.length > SERIES_EVENTS_MAX || ev.cases.length > SERIES_EVENTS_MAX ? { events_truncated: { registry_changes: ev.registry.length, case_events: ev.cases.length } } : {}),
    evidence: 'Each day names the day file its numbers were built from (size and SHA-256) and that day\'s anchor: the same hash is in the anchor manifest, committed to Bitcoin. A day still partial is rebuilt once it settles. The issuer\'s reference is an API answer nobody can replay; the pool price of a reading read on chain names its block in the day file.',
    not: SERIES_NOT,
    untrusted_text: UNTRUSTED_TEXT_NOTE,
    ...(credits ? { credits } : {}),
    ...(s.error ? { error: s.error } : {})
  }
}
