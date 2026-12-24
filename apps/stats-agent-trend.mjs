// @ts-check
// apps/stats-agent-trend.mjs: two daily charts on /stats (owner, 23.12: "agent usage, growth or decline; one for all
// agents, one for the regulars that come back").
//
// WHERE THE NUMBERS COME FROM: the 30-day agent store of apps/stocks-agent-count.mjs, read as it is, never written,
// and of it the "ran a check" set (checked-YYYY-MM-DD.txt), the one behind "programs that ran a check": one file a UTC
// day, one 5-hex bucket per line, each bucket once a day. A bucket is HMAC(salt, address + user agent) cut to
// BUCKET_BITS, the identity of the front page's agent count, and a bucket is in the day's checked file only once that
// agent called a check tool over MCP or a check route of the API (CALLED_CHECK_DEFINITION). Connecting, listing the
// tools, catalogs and scanners that only list are not in it (outside review of #753: a line made of catalog pings is
// not use). As apps/stocks-agent-count.mjs reads it, a checked bucket counts only if the same day's agents file holds
// it. Nothing new is stored about a caller, and this module never sees an address, a user agent or the salt.
//
// OURS ARE NOT IN IT. The visit counter (apps/stocks-analytics.mjs) decides what is ours before it asks the agent count:
// the host's own addresses, loopback, the configured addresses and our own programs by name never reach the store, and
// a browser never does either. apps/stats-agent-trend.test.mjs drives that whole path end to end, and
// tests/locks/stats-agent-trend-not-ours.mutations.json breaks it on purpose.
//
// AGENTS THAT RAN A CHECK, a day: the day's checked buckets, as distinct agents (linear counting, `estimate`, as the
// 30-day count).
// RETURNING, a day: of those, the buckets also checked on one of the LOOKBACK_DAYS days before it. A fixed lookback,
// not "any earlier day": the store keeps 30 days, so "any earlier day" would look back 1 day on the store's second day
// and 29 on its thirtieth, and the chart would rise from that alone. Two agents can share a bucket (2^20 of them), so a
// new agent can land in a bucket a different agent filled that week: the share of the lookback's buckets that are
// filled is the chance of that, and the count is corrected for it (`returningOf`).
//
// A DAY NOT KNOWN is not a zero. A day in the store with neither file (not even a connection that day: the counter was
// most likely off) or with a file that cannot be read is unknown (null), and so is the returning number of every day
// whose lookback holds one, or reaches before the first day held. A day with an agents file and no checked file is a
// day on which no one ran a check: zero. A file is read up to MAX_FILE_BYTES (the day's cap of keys, with room).
//
// TODAY IS NOT OVER: its bar is drawn lighter, it is left out of the 7-day average and of the week-over-week change,
// which compares the last full day with the day 7 days before it.
//
// The store keeps WINDOW_DAYS (30) days, so that is all the history there is: the charts show every day held, from
// the set's first day (checked.since) or 29 days ago, whichever is later. Read at most every TREND_CACHE_MS; only the
// counts are kept in memory, never a bucket.
//
// Drawn here as inline SVG with geometry attributes and classes only (the page's CSP has no 'unsafe-inline'); the
// styles are .sx-trend in apps/stocks-web/docs.css.
import fs from 'node:fs'
import path from 'node:path'
import { estimate, BUCKETS, KEYS_PER_DAY, WINDOW_DAYS } from './stocks-agent-count.mjs'
import { esc, fullNum, tableBox } from './stats-parts.mjs'

export const LOOKBACK_DAYS = 7
export const AVG_DAYS = 7
export const TREND_CACHE_MS = 5 * 60e3
export const ALL_TITLE = 'Agents that ran a check, by day'
export const BACK_TITLE = 'Returning agents, by day'
export const ALL_DEFINITION = 'Programs that ran a check that day, our own excluded.'
export const BACK_DEFINITION = `Of those, programs that also ran one on one of the ${LOOKBACK_DAYS} days before.`
/** What "How we count" opens under each chart: the lookback, the store, the shared-key correction, the unknown days. */
export const HOW_WE_COUNT = [
  'A program is one address and user agent, kept only as one of about a million anonymous buckets, the same as the front page\'s agent count; it ran a check when it called a check tool over MCP or a check route of the API. Connecting, listing the tools and catalog pings are not a check, and our own monitors and tests are never counted.',
  `Returning means the program also ran a check on one of the ${LOOKBACK_DAYS} days before, a fixed window, so the line does not rise just because more history is held. A day is drawn only once all ${LOOKBACK_DAYS} days before it are known.`,
  `The store keeps ${WINDOW_DAYS} days and then deletes them, so that is all the history there is.`,
  'Two programs can fall into the same bucket. The share of buckets already taken that week is the chance a new program looks like a returning one, and the returning count is corrected for it.',
  'A day with no record at all, or one that could not be read, is shown as unknown, never as zero.',
]
export const MAX_FILE_BYTES = (KEYS_PER_DAY + 100) * 7
const KEY = /^[0-9a-f]{5}$/
const AGENTS_FILE = /^agents-(\d{4}-\d{2}-\d{2})\.txt$/
const CHECKED_FILE = /^checked-(\d{4}-\d{2}-\d{2})\.txt$/
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 864e5

/** @param {string} d @param {number} n */
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10)

/**
 * @typedef {{ day: string, keys: Set<string>|null }} StoreDay  keys null: the day is not known
 * @typedef {{ start: string, today: string, days: StoreDay[] }} Store
 * @typedef {{ day: string, all: number|null, back: number|null, partial: boolean, at_least: boolean }} TrendDay
 * @typedef {{ ready: true, since: string, today: string, lookback: number, days: TrendDay[] } | { ready: false, reason: string }} Trend
 */

/**
 * A day file's buckets, read up to MAX_FILE_BYTES. Lines that are not a 5-hex bucket (a torn line, a CR, any older
 * format) are not counted.
 * @param {string} f
 * @returns {Set<string>}
 */
function readKeys (f) {
  const fd = fs.openSync(f, 'r')
  try {
    const buf = Buffer.alloc(MAX_FILE_BYTES)
    const n = fs.readSync(fd, buf, 0, MAX_FILE_BYTES, 0)
    /** @type {Set<string>} */
    const keys = new Set()
    for (const l of buf.subarray(0, n).toString('utf8').split('\n')) { const k = l.trim(); if (KEY.test(k)) keys.add(k) }
    return keys
  } finally { fs.closeSync(fd) }
}

/**
 * The "ran a check" set's days, from its first day (or 29 days ago) to today. A day's keys are its checked buckets
 * that its agents file also holds; a day with neither file, or a file that cannot be read, is unknown (keys null).
 * Read only: with no checked.since (a store from before it) the set starts at its oldest checked file, as
 * apps/stocks-agent-count.mjs reads it. Null when there is no store or no checked file in it.
 * @param {string|null} dir @param {number} now
 * @returns {Store|null}
 */
export function readStore (dir, now) {
  if (!dir) return null
  const today = new Date(now).toISOString().slice(0, 10)
  const from = addDays(today, -(WINDOW_DAYS - 1))
  /** @type {Map<string, string>} */
  const agents = new Map()
  /** @type {Map<string, string>} */
  const checked = new Map()
  for (const n of fs.readdirSync(dir)) {
    const a = AGENTS_FILE.exec(n), c = CHECKED_FILE.exec(n)
    if (a && a[1] >= from && a[1] <= today) agents.set(a[1], n)
    if (c && c[1] >= from && c[1] <= today) checked.set(c[1], n)
  }
  if (!checked.size) return null
  let since = ''
  try { since = fs.readFileSync(path.join(dir, 'checked.since'), 'utf8').trim() } catch { /* a store from before the set */ }
  if (!DAY_RE.test(since)) since = [...checked.keys()].sort()[0]
  const start = since > from ? (since > today ? today : since) : from
  /** @type {StoreDay[]} */
  const days = []
  for (let d = start; d <= today; d = addDays(d, 1)) {
    const a = agents.get(d), c = checked.get(d)
    /** @type {Set<string>|null} */
    let keys = null
    try {
      if (a) {
        const ofDay = readKeys(path.join(dir, a))
        keys = new Set(c ? [...readKeys(path.join(dir, c))].filter((k) => ofDay.has(k)) : [])
      }
    } catch { keys = null }
    days.push({ day: d, keys })
  }
  return { start, today, days }
}

/**
 * Returning agents of a day: `matched` of the day's `n` buckets are in the lookback, whose `filled` buckets out of
 * BUCKETS are what a new agent could land in by chance. Expected matched = r + (n - r) p, so r = (matched - n p) / (1 - p),
 * never below zero.
 * @param {number} n @param {number} matched @param {number} filled
 */
export function returningOf (n, matched, filled) {
  const p = Math.min(filled, BUCKETS - 1) / BUCKETS
  const r = Math.round((matched - n * p) / (1 - p))
  // Never above n: matched is at most n, so (matched - n p) / (1 - p) is too. Never below zero.
  return Math.max(0, r)
}

/**
 * Per day: all agents, returning agents (null while the lookback is not all held), today marked partial.
 * @param {Store} store
 * @returns {TrendDay[]}
 */
export function trendDays (store) {
  return store.days.map((d, i) => {
    const partial = d.day === store.today
    if (!d.keys) return { day: d.day, all: null, back: null, partial, at_least: false }
    const n = d.keys.size
    /** @type {number|null} */
    let back = null
    const lookback = i >= LOOKBACK_DAYS ? store.days.slice(i - LOOKBACK_DAYS, i) : null
    if (lookback && lookback.every((x) => x.keys)) {
      /** @type {Set<string>} */
      const before = new Set()
      for (const x of lookback) for (const k of x.keys || []) before.add(k)
      let matched = 0
      for (const k of d.keys) if (before.has(k)) matched++
      back = returningOf(n, matched, before.size)
    }
    return { day: d.day, all: estimate(n), back, partial, at_least: n >= KEYS_PER_DAY }
  })
}

/**
 * The trend, read from the store at most every TREND_CACHE_MS (and again when the day turns). Only counts are kept.
 * @param {{ dir?: string|null, now?: () => number, log?: (m: string) => void }} [o]
 */
export function createAgentTrend ({ dir = null, now = () => Date.now(), log = (m) => console.log(m) } = {}) {
  /** @type {{ at: number, day: string, body: Trend }|null} */
  let cache = null
  return {
    /** @returns {Trend} */
    get () {
      const t = now(), day = new Date(t).toISOString().slice(0, 10)
      if (cache && cache.day === day && t - cache.at >= 0 && t - cache.at < TREND_CACHE_MS) return cache.body
      /** @type {Trend} */
      let body
      if (!dir) body = { ready: false, reason: 'the agent count is off on this server' }
      else {
        try {
          const store = readStore(dir, t)
          body = store ? { ready: true, since: store.start, today: store.today, lookback: LOOKBACK_DAYS, days: trendDays(store) } : { ready: false, reason: 'no day counted yet' }
        } catch (e) {
          const code = /** @type {any} */ (e)?.code
          body = { ready: false, reason: code === 'ENOENT' ? 'no day counted yet' : 'the agent store could not be read' }
          if (code !== 'ENOENT') log(`[agent-trend] cannot read the store: ${String(code || /** @type {any} */ (e)?.message || e).slice(0, 80)}`)
        }
      }
      cache = { at: t, day, body }
      return body
    },
  }
}

/** @typedef {'all'|'back'} Field */

/**
 * The trailing AVG_DAYS-day average of the full days: null where one of the days is missing (or not over).
 * @param {TrendDay[]} days @param {Field} f
 * @returns {(number|null)[]}
 */
export function average (days, f) {
  return days.map((d, i) => {
    if (i < AVG_DAYS - 1) return null
    const w = days.slice(i - AVG_DAYS + 1, i + 1)
    if (w.some((x) => x.partial || x[f] == null)) return null
    return w.reduce((s, x) => s + /** @type {number} */ (x[f]), 0) / AVG_DAYS
  })
}

/**
 * The last full day and the change against 7 days before it: "▲ 4 vs a week ago", "▼ 2 vs a week ago",
 * "= same as a week ago", or why there is no change yet.
 * @param {TrendDay[]} days @param {Field} f
 * @returns {{ day: string|null, value: number|null, delta: number|null, text: string, dir: 'up'|'down'|'flat'|'none' }}
 */
export function weekChange (days, f) {
  const full = days.filter((d) => !d.partial)
  const last = full.length ? full[full.length - 1] : null
  if (!last) return { day: null, value: null, delta: null, text: 'no full day yet', dir: 'none' }
  const value = last[f]
  const ago = days.find((d) => d.day === addDays(last.day, -7))
  if (value == null) return { day: last.day, value: null, delta: null, text: 'not comparable yet', dir: 'none' }
  if (!ago || ago[f] == null) return { day: last.day, value, delta: null, text: 'no day a week before yet', dir: 'none' }
  const delta = value - /** @type {number} */ (ago[f])
  if (delta > 0) return { day: last.day, value, delta, text: `▲ ${fullNum(delta)} vs a week ago`, dir: 'up' }
  if (delta < 0) return { day: last.day, value, delta, text: `▼ ${fullNum(-delta)} vs a week ago`, dir: 'down' }
  return { day: last.day, value, delta, text: '= same as a week ago', dir: 'flat' }
}

/** @param {string} d */
const dm = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}`

/**
 * One chart: a title, the last full day's value, the week-over-week change, today so far, bars per day with the 7-day
 * average over them, the axis's first and last day, the definition, a screen reader summary and the daily numbers.
 * @param {TrendDay[]} days @param {Field} f
 * @param {{ title: string, definition: string, cls?: string, note?: string }} o
 */
export function trendChart (days, f, { title, definition, cls = '', note = '' }) {
  const what = f === 'all' ? 'agents' : 'returning agents'
  const ch = weekChange(days, f)
  const avg = average(days, f)
  const todayRow = days.find((d) => d.partial)
  const has = days.some((d) => d[f] != null)
  const head = `<p class="sx-tr-head"><b class="sx-tr-n">${ch.value == null ? '·' : fullNum(ch.value)}</b><span class="sx-tr-on">${ch.day ? `on ${esc(dm(ch.day))}, the last full day` : 'no full day yet'}</span><span class="sx-tr-ch ${ch.dir}">${esc(ch.text)}</span>${todayRow && todayRow[f] != null ? `<span class="sx-tr-today">today so far ${fullNum(todayRow[f])}</span>` : ''}</p>`
  // "How we count" opens here, under the chart: the public /status page says nothing about these two charts.
  const foot = `<p class="sx-more">${esc(definition)}${note ? ` ${esc(note)}` : ''}</p><details class="sx-tr-t sx-tr-how"><summary>How we count</summary>${HOW_WE_COUNT.map((t) => `<p class="sx-more">${esc(t)}</p>`).join('')}</details>`
  if (!has) return `<figure class="sx-card sx-chart sx-trend ${esc(cls)}"><figcaption class="sx-h"><h2>${esc(title)}</h2><span class="sx-leg">every day held</span></figcaption>${head}<p class="sx-none">${f === 'back' ? `needs ${LOOKBACK_DAYS} earlier days known; the first day it can be drawn is ${esc(days.length ? addDays(days[0].day, LOOKBACK_DAYS) : '·')} at the earliest` : 'no day known yet'}</p>${foot}</figure>`
  const vals = days.map((d) => d[f])
  const max = Math.max(1, ...vals.map((v) => (v == null ? 0 : v)), ...avg.map((v) => (v == null ? 0 : v)))
  const step = 10, bw = 7, x0 = (step - bw) / 2, top = 92
  /** @param {number} v */
  const y = (v) => (100 - (v / max) * top).toFixed(2)
  const grid = [0.5, 1].map((k) => `<line class="g" x1="0" x2="${days.length * step}" y1="${(100 - top * k).toFixed(2)}" y2="${(100 - top * k).toFixed(2)}" vector-effect="non-scaling-stroke"/>`).join('')
  const bars = days.map((d, i) => {
    const v = d[f]
    const capped = f === 'all' && d.at_least
    const tip = v == null ? `${d.day}: ${d.all == null ? 'not known' : `not known, its ${LOOKBACK_DAYS} days before are not all known`}` : `${d.day}: ${fullNum(v)} ${what}${capped ? ' at least' : ''}${d.partial ? ', today so far' : ''}`
    const hv = v == null || v <= 0 ? 0 : Math.max(1.5, (v / max) * top)
    return `<g class="sx-s${d.partial ? ' part' : ''}${v == null ? ' nil' : ''}"><rect class="hit" x="${i * step}" y="0" width="${step}" height="100"/>${hv ? `<rect class="b1" x="${i * step + x0}" y="${(100 - hv).toFixed(2)}" width="${bw}" height="${hv.toFixed(2)}"/>` : ''}<title>${esc(tip)}</title></g>`
  }).join('')
  // The average as runs of points: a gap where it is null, never a line drawn across one.
  /** @type {string[][]} */
  const runs = [[]]
  avg.forEach((v, i) => { if (v == null) { if (runs[runs.length - 1].length) runs.push([]) } else runs[runs.length - 1].push(`${(i * step + step / 2).toFixed(1)},${y(v)}`) })
  const avgLines = runs.filter((r) => r.length > 1).map((r) => `<polyline class="avg" points="${r.join(' ')}" vector-effect="non-scaling-stroke"/>`).join('')
  const anyAvg = runs.some((r) => r.length > 1)
  const legend = `<span class="sx-leg"><i class="sx-k b1"></i>${esc(what)}${anyAvg ? `<i class="sx-k avg"></i>${AVG_DAYS}-day average` : ` · the ${AVG_DAYS}-day average needs ${AVG_DAYS} full days`}${todayRow ? '<i class="sx-k part"></i>today, not over' : ''}</span>`
  const first = days[0].day, lastDay = days[days.length - 1].day
  // The screen reader's summary is the plot's own name: a visually hidden paragraph would read as cut text to the
  // layout test, and a plot with a name is what the page's other charts are.
  const sr = esc(`${title}, ${days.length} days from ${first} to ${lastDay} UTC. ${ch.value == null ? 'No full day yet.' : `${fullNum(ch.value)} on ${ch.day}, the last full day; ${ch.text}.`}${todayRow && todayRow[f] != null ? ` Today so far ${fullNum(todayRow[f])}.` : ''} The daily numbers are in the table below.`)
  const rows = [...days].reverse().map((d, i) => { const a = avg[days.length - 1 - i]; return `<tr${d.partial ? ' class="sx-empty"' : ''}><td>${esc(d.day)}${d.partial ? ' (today)' : ''}</td><td class="n">${d[f] == null ? 'unknown' : `${fullNum(d[f])}${f === 'all' && d.at_least ? '+' : ''}`}</td><td class="n">${a == null ? '·' : esc((Math.round(a * 10) / 10).toFixed(1))}</td></tr>` }).join('')
  const table = `<details class="sx-tr-t"><summary>Daily numbers</summary>${tableBox(`<table class="sx-table"><thead><tr><th>day</th><th class="n">${esc(what)}</th><th class="n">${AVG_DAYS}-day avg</th></tr></thead><tbody>${rows}</tbody></table>`, `${title}, daily numbers`)}${f === 'all' && days.some((d) => d.at_least) ? `<p class="sx-more">${esc(`+ the day reached the counter's cap of ${fullNum(KEYS_PER_DAY)} programs, so at least this many.`)}</p>` : ''}</details>`
  return `<figure class="sx-card sx-chart sx-trend ${esc(cls)}"><figcaption class="sx-h"><h2>${esc(title)}</h2><span class="sx-leg">${days.length} day${days.length === 1 ? '' : 's'} held · not the period</span></figcaption>${head}<div class="sx-ptop"><span class="sx-ymax">${esc(fullNum(Math.round(max)))}</span>${legend}</div><div class="sx-plot"><svg class="sx-svg" viewBox="0 0 ${days.length * step} 100" preserveAspectRatio="none" role="img" aria-label="${sr}"><line class="g0" x1="0" x2="${days.length * step}" y1="100" y2="100" vector-effect="non-scaling-stroke"/>${grid}${bars}${avgLines}</svg></div><p class="sx-tr-x"><span>${esc(dm(first))}</span><span>${esc(dm(lastDay))}</span></p>${foot}${table}</figure>`
}

/**
 * Both charts for /stats, or why there are none: { all, back, missing: [what, why][] }.
 * @param {Trend|null|undefined} t
 */
export function agentTrendBlocks (t) {
  if (!t || !t.ready) {
    const why = t && !t.ready ? t.reason : 'not on this page'
    return { all: '', back: '', missing: /** @type {[string, string][]} */ ([[ALL_TITLE, why], [BACK_TITLE, why]]) }
  }
  const note = t.since > addDays(t.today, -(WINDOW_DAYS - 1)) ? `Counted since ${t.since}.` : `The store keeps ${WINDOW_DAYS} days.`
  return {
    all: trendChart(t.days, 'all', { title: ALL_TITLE, definition: ALL_DEFINITION, cls: 'mcp', note }),
    back: trendChart(t.days, 'back', { title: BACK_TITLE, definition: BACK_DEFINITION, cls: 'mcp', note: `A day is drawn once its ${LOOKBACK_DAYS} days before are all known.` }),
    missing: /** @type {[string, string][]} */ ([]),
  }
}
