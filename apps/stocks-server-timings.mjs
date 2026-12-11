// apps/stocks-server-timings.mjs: how fast the server itself answers, for the owner's /stats (site speed, 08.12).
//
// Per UTC day, in memory, rolled into one small file a day (<dir>/server-YYYY-MM-DD.json, beside the visit counter's):
//   - requests by route group (a fixed word for the path's first segment, never the rest of the path or the query, so
//     no address and no search is ever kept): count, latency histogram, slowest, slow ones (over SLOW_MS), 5xx;
//   - upstream calls (the chain nodes, the aggregators, the issuers' lists) by the host's registrable domain only (no
//     subdomain, which can name a private endpoint, and no path, which can carry a key): count, latency, HTTP errors
//     (and of them, 429 apart from the other 4xx and from 5xx), timeouts, other errors. Read from Node's own fetch events (diagnostics_channel), so no caller changes;
//   - the background refresh's jobs by name: runs, latency;
//   - the server's own caches by name: hits and misses;
//   - the process: event-loop lag (a 100 ms timer's lateness), CPU time, the largest RSS and heap, and, where the
//     service's cgroup is readable, how many of its CPU periods were throttled by the unit's CPUQuota;
//   - when the process started that day (`starts`, UTC times): every deploy restarts it, and the page says so.
// A restart keeps the day: a new process reads the day's file back before it counts (load), and stop() writes it on
// the way out (SIGTERM, apps/stocks-web.mjs). Only what fell between the last flush and a hard kill is lost.
// Latencies go into fixed logarithmic buckets (a quarter of a doubling each), so days merge and the file stays small; a
// percentile is the upper bound of its bucket, at most about a fifth above the true value. No IP, no user agent, no
// query string and no request body is ever seen here.
import fs from 'node:fs'
import path from 'node:path'
import dc from 'node:diagnostics_channel'
import { performance } from 'node:perf_hooks'

const WEBHOOK_HEADER = /(^|[\r\n,])\s*x-pos-signature\b/i
export const SLOW_MS = 1000
export const KEEP_DAYS = 30
const FLUSH_MS = 5 * 60e3
const LAG_TICK_MS = 100
const MAX_KEYS = 80 // per table and day: past it, a new name counts as "other"
const MAX_STARTS = 48 // a day's start times kept; past it, the oldest go (the count of starts goes on)
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/
const BASE = 2 ** 0.25
const MIN_MS = 0.1
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10)

/** The bucket of a latency: 0 for anything up to MIN_MS, then one per quarter of a doubling. */
export const bucketOf = (ms) => (!(ms > MIN_MS) ? 0 : Math.ceil(Math.log(ms / MIN_MS) / Math.log(BASE)))
/** A bucket's upper bound in ms. */
export const bucketMs = (b) => MIN_MS * BASE ** b
/** A percentile (0..1) of a sparse histogram { bucket: count }: the upper bound of the bucket it falls in. */
export function percentile (hist, q) {
  const keys = Object.keys(hist || {}).map(Number).sort((a, b) => a - b)
  const n = keys.reduce((s, k) => s + hist[k], 0)
  if (!n) return null
  let seen = 0
  for (const k of keys) { seen += hist[k]; if (seen >= q * n) return bucketMs(k) }
  return bucketMs(keys[keys.length - 1])
}

// Route groups: a fixed word per kind of path. Only the first segment is looked at.
const PAGES = new Set(['impostors', 'token', 'docs', 'status', 'history', 'now', 'demo', 'api', 'agent-test', 'stats', 'compare-card', 'lab', 'guard', 'list', 'anchors', 'verify'])
const STATIC_EXT = /\.(css|js|png|svg|woff2|webmanifest|ico|txt|xml|json|html)$/
/** The group a request path (under the site's base path, no query) is counted in. A 404 is one group: a scanner's guesses never make new names. */
// The API's own first words (apps/stocks-web.mjs). Anything else under /api/ is "api/other", whatever a caller sends.
const API_ROUTES = new Set(['status', 'passport', 'find', 'overview', 'history', 'list', 'verify', 'impostors', 'matrix', 'archive', 'simulate', 'signals', 'agent-test', 'exam', 'pass', 'hit'])

export function routeGroup (sub, status) {
  // Any refusal (400, 402, 404, 405, 429, …) is one group: a path made up by a caller never becomes a key of its own.
  if (status >= 400 && status < 500) return '4xx'
  const p = String(sub || '/')
  if (p === '/') return 'home'
  if (p === '/mcp' || p.startsWith('/mcp/')) return 'mcp'
  if (p === '/badge.svg') return 'badge'
  if (p.startsWith('/.well-known/')) return 'well-known'
  const seg = p.split('/')
  if (seg[1] === 'api' && seg.length > 2) return API_ROUTES.has(seg[2]) ? 'api/' + seg[2] : 'api/other'
  if (seg[1] === 'og' || /\.png$/.test(p)) return 'image'
  if (PAGES.has(seg[1])) return 'page/' + seg[1]
  if (seg.length === 2 && STATIC_EXT.test(p)) return 'static'
  if (seg[1] === 'fonts' || seg[1] === 'icons') return 'static'
  return 'other'
}

/** The label an upstream host is counted under: its last two labels (an IP address is "ip"), lower case. */
export function upstreamLabel (origin) {
  let host = ''
  try { host = new URL(String(origin)).hostname.toLowerCase() } catch (_) { return 'other' }
  if (/^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[')) return 'ip'
  if (host === 'localhost') return 'ip'
  const parts = host.split('.').filter(Boolean)
  return parts.length <= 2 ? parts.join('.') : parts.slice(-2).join('.')
}

/** The class an HTTP error status is counted in: http_429, http_4xx (any other 4xx), http_5xx; null for anything else. */
export function statusClass (status) {
  const n = Number(status)
  if (n === 429) return 'http_429'
  if (n >= 400 && n < 500) return 'http_4xx'
  if (n >= 500 && n < 600) return 'http_5xx'
  return null
}

const isTable = (v) => v != null && typeof v === 'object' && !Array.isArray(v)
// A day file read back: every table a plain object, every entry an object with a histogram; anything else starts empty.
function wellFormed (day, j) {
  const out = emptyDay(day)
  for (const k of ['requests', 'upstream', 'jobs', 'caches']) {
    if (!isTable(j[k])) continue
    for (const [name, v] of Object.entries(j[k])) if (isTable(v) && (k === 'caches' || isTable(v.hist))) out[k][name] = v
  }
  if (isTable(j.lag) && isTable(j.lag.hist)) out.lag = { ...out.lag, ...j.lag }
  if (isTable(j.process)) for (const [k, v] of Object.entries(j.process)) if (Number.isFinite(v)) out.process[k] = v
  if (Array.isArray(j.starts)) out.starts = j.starts.filter((x) => typeof x === 'string' && ISO.test(x)).slice(-MAX_STARTS)
  if (Number.isInteger(j.n_starts) && j.n_starts >= out.starts.length) out.n_starts = j.n_starts
  return out
}
const emptyDay = (day) => ({ day, starts: [], n_starts: 0, requests: {}, upstream: {}, jobs: {}, caches: {}, lag: { hist: {}, max: 0 }, process: { cpu_ms: 0, wall_ms: 0, rss_max: 0, heap_max: 0, periods: 0, throttled: 0, throttled_ms: 0 } })
function slot (table, key, make) {
  if (!table[key]) { if (Object.keys(table).length >= MAX_KEYS) key = 'other'; table[key] ??= make() }
  return table[key]
}
const add = (h, ms) => { const b = bucketOf(ms); h[b] = (h[b] || 0) + 1 }

/** The cgroup v2 cpu.stat of this process, when it can be read: { periods, throttled, throttled_us }. */
export function readCgroupCpu (procSelf = '/proc/self/cgroup', root = '/sys/fs/cgroup') {
  try {
    const line = fs.readFileSync(procSelf, 'utf8').split('\n').find((l) => l.startsWith('0::'))
    if (!line) return null
    const stat = fs.readFileSync(path.join(root, line.slice(3).trim(), 'cpu.stat'), 'utf8')
    const v = (k) => Number((new RegExp('^' + k + ' (\\d+)$', 'm').exec(stat) || [])[1])
    const out = { periods: v('nr_periods'), throttled: v('nr_throttled'), throttled_us: v('throttled_usec') }
    return Object.values(out).every(Number.isFinite) ? out : null
  } catch (_) { return null }
}

/**
 * The recorder. `dir` null keeps it in memory only (tests, a run without the counter's directory). start() begins the
 * lag timer, the minute sampler, the flush and the fetch listener; stop() ends them and writes the day once more.
 */
export function createServerTimings ({ dir = null, now = () => Date.now(), log = () => {}, cgroup = readCgroupCpu, mono = () => performance.now() } = {}) {
  let cur = load(dayOf(now()))
  let timers = [], lastCpu = null, lastCg = null, lastWall = null, subscribed = null
  const pending = new WeakMap() // an undici request → when it started
  const webhooks = new WeakSet() // the requests among them that deliver a signed webhook

  function file (day) { return dir ? path.join(dir, `server-${day}.json`) : null }
  function load (day) {
    const f = file(day)
    if (f) { try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j && j.day === day) return wellFormed(day, j) } catch (_) { /* a first day, or a torn file: start again */ } }
    return emptyDay(day)
  }
  function today () {
    const d = dayOf(now())
    if (cur.day !== d) { flush(); cur = load(d); prune(d) }
    return cur
  }
  function flush () {
    const f = file(cur.day)
    if (!f) return
    try {
      fs.mkdirSync(dir, { recursive: true })
      const tmp = f + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(cur))
      fs.renameSync(tmp, f)
    } catch (e) { log(`[server-timings] ${String(e && e.message || e).slice(0, 160)}`) }
  }
  function prune (d) {
    if (!dir) return
    const cutoff = dayOf(Date.parse(d + 'T00:00:00Z') - KEEP_DAYS * 86400e3)
    try { for (const f of fs.readdirSync(dir)) { const m = /^server-(\d{4}-\d{2}-\d{2})\.json$/.exec(f); if (m && m[1] < cutoff) fs.rmSync(path.join(dir, f), { force: true }) } } catch (_) {}
  }

  function request (group, ms, status) {
    const r = slot(today().requests, group, () => ({ n: 0, hist: {}, max: 0, slow: 0, s5xx: 0 }))
    r.n++; add(r.hist, ms); if (ms > r.max) r.max = Math.round(ms * 10) / 10
    if (ms >= SLOW_MS) r.slow++
    if (status >= 500) r.s5xx++
  }
  // An HTTP error is also counted by its class: 429 (the node's rate limit) apart from the other 4xx and from 5xx, so a
  // node that throttles us is told from one that refuses or breaks (09.12). The status number is the only thing kept.
  function upstream (label, ms, outcome = 'ok', status = null) {
    const u = slot(today().upstream, label, () => ({ n: 0, hist: {}, max: 0, http_error: 0, http_429: 0, http_4xx: 0, http_5xx: 0, timeout: 0, error: 0 }))
    u.n++; add(u.hist, ms); if (ms > u.max) u.max = Math.round(ms * 10) / 10
    if (outcome !== 'ok') u[outcome] = (u[outcome] || 0) + 1
    if (outcome === 'http_error') { const c = statusClass(status); if (c) u[c] = (u[c] || 0) + 1 }
  }
  function job (name, ms) {
    const j = slot(today().jobs, name, () => ({ n: 0, hist: {}, max: 0 }))
    j.n++; add(j.hist, ms); if (ms > j.max) j.max = Math.round(ms * 10) / 10
  }
  function cache (name, hit) {
    const c = slot(today().caches, name, () => ({ hit: 0, miss: 0 }))
    if (hit) c.hit++; else c.miss++
  }
  /** Time a job: a function's run, and the promise it returns, if any. Never throws for the timing's sake. */
  function timed (name, fn) {
    const t0 = mono()
    let out
    try { out = fn() } catch (e) { job(name, mono() - t0); throw e }
    if (out && typeof out.then === 'function') return out.finally(() => job(name, mono() - t0))
    job(name, mono() - t0)
    return out
  }

  function sample () {
    const d = today(), p = d.process
    const cpu = process.cpuUsage(), wall = mono()
    if (lastCpu) { p.cpu_ms += Math.round((cpu.user - lastCpu.user + cpu.system - lastCpu.system) / 1000); p.wall_ms += Math.round(wall - lastWall) }
    lastCpu = cpu; lastWall = wall
    const m = process.memoryUsage()
    p.rss_max = Math.max(p.rss_max, m.rss); p.heap_max = Math.max(p.heap_max, m.heapUsed)
    p.rss_now = m.rss; p.heap_now = m.heapUsed
    const cg = cgroup()
    if (cg && lastCg) { p.periods += Math.max(0, cg.periods - lastCg.periods); p.throttled += Math.max(0, cg.throttled - lastCg.throttled); p.throttled_ms += Math.max(0, Math.round((cg.throttled_us - lastCg.throttled_us) / 1000)) }
    if (cg) lastCg = cg
  }
  function lagTick (expected) {
    const t = mono(), late = Math.max(0, t - expected)
    const l = today().lag
    add(l.hist, late); if (late > l.max) l.max = Math.round(late)
    l.last_minute_max = Math.max(l.last_minute_max || 0, Math.round(late))
    return t + LAG_TICK_MS
  }

  // Node's fetch announces every request: when it starts, when its headers arrive, when it fails.
  // A delivery to a partner's webhook (apps/signals-webhooks.mjs, signed) is counted as "webhook", never by its host:
  // a partner's address is theirs. Those go out through node:https today, which this channel does not see at all.
  const onCreate = ({ request: r }) => { pending.set(r, mono()); if (WEBHOOK_HEADER.test(String(r.headers || ''))) webhooks.add(r) }
  const onHeaders = ({ request: r, response }) => { const t0 = pending.get(r); if (t0 == null) return; pending.delete(r); upstream(webhooks.has(r) ? 'webhook' : upstreamLabel(r.origin), mono() - t0, response && response.statusCode >= 400 ? 'http_error' : 'ok', response && response.statusCode) }
  const onError = ({ request: r, error }) => { const t0 = pending.get(r); if (t0 == null) return; pending.delete(r); upstream(webhooks.has(r) ? 'webhook' : upstreamLabel(r.origin), mono() - t0, error && (error.name === 'AbortError' || error.name === 'TimeoutError' || /timeout/i.test(String(error.code || ''))) ? 'timeout' : 'error') }

  return {
    request, upstream, job, cache, timed, sample, flush,
    /** The day being recorded, as stored. */
    current: () => today(),
    /**
     * The first day this recorder has a file for (the oldest server-*.json kept), or null with no directory or no file
     * yet: from the files, never a date written here, so the panel can tell "not collected yet" from "no record".
     */
    since () {
      if (!dir) return null
      let first = null
      try { for (const f of fs.readdirSync(dir)) { const m = /^server-(\d{4}-\d{2}-\d{2})\.json$/.exec(f); if (m && (!first || m[1] < first)) first = m[1] } } catch (_) {}
      return first
    },
    /** The last `days` UTC days, oldest first: { day, data } with data null for a day with no record. */
    days (days = 7) {
      const t = today(), out = []
      for (let i = days - 1; i >= 0; i--) {
        const d = dayOf(Date.parse(t.day + 'T00:00:00Z') - i * 86400e3)
        if (d === t.day) { out.push({ day: d, data: t }); continue }
        let data = null
        const f = file(d)
        if (f) { try { data = JSON.parse(fs.readFileSync(f, 'utf8')) } catch (_) {} }
        out.push({ day: d, data })
      }
      return out
    },
    start () {
      if (timers.length) return
      // This start, in the day's record and on disk at once: a restart is said on the page, never inferred.
      const d = today()
      d.starts = [...(d.starts || []), new Date(now()).toISOString()].slice(-MAX_STARTS)
      d.n_starts = (d.n_starts || 0) + 1
      flush()
      sample()
      let expected = mono() + LAG_TICK_MS
      const lag = setInterval(() => { expected = lagTick(expected) }, LAG_TICK_MS)
      const minute = setInterval(() => { today().lag.last_minute_max = 0; sample() }, 60e3)
      const fl = setInterval(flush, FLUSH_MS)
      timers = [lag, minute, fl]
      for (const t of timers) t.unref()
      dc.subscribe('undici:request:create', onCreate); dc.subscribe('undici:request:headers', onHeaders); dc.subscribe('undici:request:error', onError)
      subscribed = true
    },
    stop () {
      for (const t of timers) clearInterval(t)
      timers = []
      if (subscribed) { dc.unsubscribe('undici:request:create', onCreate); dc.unsubscribe('undici:request:headers', onHeaders); dc.unsubscribe('undici:request:error', onError); subscribed = null }
      flush()
    },
  }
}

// ── The Server tab on /stats ─────────────────────────────────────────────────────────────────────────────────────────
const ms = (v) => (v == null ? '·' : v >= 1000 ? (v / 1000).toFixed(v >= 10e3 ? 0 : 1) + ' s' : v >= 10 ? Math.round(v) + ' ms' : v.toFixed(1) + ' ms')
const mb = (b) => (b ? Math.round(b / 1048576) + ' MB' : '·')
const pct = (a, b) => (b ? (100 * a / b).toFixed(a / b < 0.1 ? 1 : 0) + '%' : '·')
const card = (title, body, sub = '') => `<section class="sx-card"><div class="sx-h"><h2>${esc(title)}</h2>${sub ? `<span class="sx-leg">${esc(sub)}</span>` : ''}</div>${body}</section>`
const table = (head, rows) => rows.length ? `<div class="sx-scroll"><table class="sx-table"><thead><tr>${head.map((h, i) => `<th${i ? ' class="n"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${i ? ' class="n"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="sx-none">nothing yet today</p>'
const merged = (tables) => { const h = {}; let n = 0, max = 0, slow = 0, s5xx = 0; for (const r of tables) { n += r.n; max = Math.max(max, r.max || 0); slow += r.slow || 0; s5xx += r.s5xx || 0; for (const [k, v] of Object.entries(r.hist || {})) h[k] = (h[k] || 0) + v } return { n, hist: h, max, slow, s5xx } }

const ddmm = (day) => `${day.slice(8, 10)}.${day.slice(5, 7)}`
/** "3 starts today (07:02, 09:15, 11:40 UTC)": the day's restarts, from its record. Empty when none is recorded. */
export function startsLine (data, what = 'today') {
  const st = (data && Array.isArray(data.starts) ? data.starts : []).filter((x) => typeof x === 'string')
  const n = Math.max(st.length, Number.isInteger(data?.n_starts) ? data.n_starts : 0)
  if (!n) return ''
  const shown = st.slice(-6).map((x) => x.slice(11, 16)).join(', ')
  return `${n} start${n === 1 ? '' : 's'} ${what} (${n > 6 ? 'last: ' : ''}${shown} UTC)`
}

/**
 * The Server panel: today's route groups, upstreams, jobs and caches, the process now, and the last days. `since` is
 * the first day with a file (createServerTimings().since()): a day before it says it was not collected yet, a day
 * after it with no record says only that.
 */
export function serverPanel (days, { now = Date.now(), uptimeS = null, since = null } = {}) {
  const t = days.length ? days[days.length - 1].data : null
  if (!t) return `<div class="sx-row c1 fit">${card('Server', '<p class="sx-none">no timings recorded yet</p>')}</div>`
  // A percentile is its bucket's upper bound, which can be above the slowest one seen: never show it above that.
  const q = (h, p, max) => { const v = percentile(h, p); return v == null ? null : max ? Math.min(v, max) : v }
  const byN = (o) => Object.entries(o || {}).sort((a, b) => b[1].n - a[1].n)
  const routes = table(['route group', 'requests', 'p50', 'p95', 'p99', 'max', `≥${SLOW_MS / 1000} s`, '5xx'],
    byN(t.requests).map(([k, r]) => [k, r.n, ms(q(r.hist, 0.5, r.max)), ms(q(r.hist, 0.95, r.max)), ms(q(r.hist, 0.99, r.max)), ms(r.max), r.slow, r.s5xx]))
  // HTTP errors by class: 429 (rate limited), any other 4xx, 5xx. A day file written before the classes were kept has
  // only the total, so the classes can sum to less than it.
  const ups = table(['upstream', 'calls', 'p50', 'p95', 'max', 'HTTP errors', '429', 'other 4xx', '5xx', 'timeouts', 'errors'],
    byN(t.upstream).map(([k, u]) => [k, u.n, ms(q(u.hist, 0.5, u.max)), ms(q(u.hist, 0.95, u.max)), ms(u.max), u.http_error || 0, u.http_429 || 0, u.http_4xx || 0, u.http_5xx || 0, u.timeout || 0, u.error || 0]))
  const jobs = table(['background job', 'runs', 'p50', 'max'], byN(t.jobs).map(([k, j]) => [k, j.n, ms(q(j.hist, 0.5, j.max)), ms(j.max)]))
  const caches = table(['cache', 'hits', 'misses', 'hit rate'], Object.entries(t.caches || {}).sort((a, b) => (b[1].hit + b[1].miss) - (a[1].hit + a[1].miss)).map(([k, c]) => [k, c.hit, c.miss, pct(c.hit, c.hit + c.miss)]))
  const p = t.process || {}
  const procRows = [
    ['loop lag p50', ms(q(t.lag?.hist, 0.5, t.lag?.max))],
    ['loop lag p99', ms(q(t.lag?.hist, 0.99, t.lag?.max))],
    ['loop lag, worst', ms(t.lag?.max ?? null)],
    ['loop lag, worst this minute', ms(t.lag?.last_minute_max ?? null)],
    ['CPU, of one core', pct(p.cpu_ms, p.wall_ms)],
    ['periods throttled', p.periods ? `${pct(p.throttled, p.periods)} of ${p.periods}` : 'not readable'],
    ['time held by the quota', p.periods ? ms(p.throttled_ms) : '·'],
    ['RSS now / largest', `${mb(p.rss_now)} / ${mb(p.rss_max)}`],
    ['heap now / largest', `${mb(p.heap_now)} / ${mb(p.heap_max)}`],
    ...(uptimeS != null ? [['up for', uptimeS >= 86400 ? `${Math.floor(uptimeS / 86400)} d ${Math.floor(uptimeS % 86400 / 3600)} h` : `${Math.floor(uptimeS / 3600)} h ${Math.floor(uptimeS % 3600 / 60)} min`]] : []),
  ]
  const proc = `<div class="sx-scroll"><table class="sx-table"><tbody>${procRows.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${esc(v)}</td></tr>`).join('')}</tbody></table></div>`
  const dayRows = [...days].reverse().map(({ day, data }) => {
    if (!data) return [day, since && day < since ? `not collected before ${ddmm(since)}` : 'no record', '·', '·', '·', '·', '·', '·', '·', '·', '·']
    const all = merged(Object.values(data.requests || {}))
    const pr = data.process || {}
    const starts = Math.max(Array.isArray(data.starts) ? data.starts.length : 0, Number.isInteger(data.n_starts) ? data.n_starts : 0)
    return [day, all.n, ms(q(all.hist, 0.5, all.max)), ms(q(all.hist, 0.95, all.max)), ms(q(all.hist, 0.99, all.max)), ms(all.max), all.slow, ms(q(data.lag?.hist, 0.99, data.lag?.max)), pct(pr.cpu_ms, pr.wall_ms), pr.periods ? pct(pr.throttled, pr.periods) : '·', Array.isArray(data.starts) ? starts : '·']
  })
  const byDay = table(['day', 'requests', 'p50', 'p95', 'p99', 'max', `≥${SLOW_MS / 1000} s`, 'lag p99', 'CPU', 'throttled', 'starts'], dayRows)
  // Every deploy restarts the process. The day's counts are kept across a restart (the file is read back); what is
  // the process's own (RSS now, the lag this minute) starts again, and the cards say from when.
  const restarts = startsLine(t)
  const procSince = uptimeS != null ? new Date(now - uptimeS * 1000).toISOString() : null
  return `<div class="sx-row c2">${card('Requests today', routes, `by route group, ${t.day} UTC${restarts ? ` · ${restarts}, counts kept across them` : ''}`)}${card('Upstream today', ups, 'by host, to the first byte')}</div>`
    + `<div class="sx-row c3">${card('Process', proc, `${new Date(now).toISOString().slice(11, 16)} UTC${procSince ? ` · this process since ${procSince.slice(0, 10) === t.day ? '' : procSince.slice(0, 10) + ' '}${procSince.slice(11, 16)} UTC${procSince.slice(0, 10) === t.day && restarts ? ' (restart)' : ''}` : ''}`)}${card('Background jobs today', jobs, 'the five-minute refresh')}${card('Caches today', caches)}</div>`
    + `<div class="sx-row c1 fit">${card('By day', byDay, `all requests, newest first${since ? ` · collected since ${ddmm(since)}` : ''}`)}</div>`
}
