// apps/limit-refusals.mjs: who the rate limit refuses, counted in memory and flushed to a small state file that stp-health
// reads (scripts/stocks/limit-alerts.mjs; owner, 09.12.2026: "make an alarm if someone goes over or hits the limits").
// Until this, a partner refused with a 429 was seen by nobody here, and a limit could only be raised after a complaint.
//
// Three caller classes, each by an identity that is not the caller's secret or address:
//   partner  a partner key, by its id (the 8 hex of `pos_pk_<id>_...`, public by design) and the owner's name for it.
//            Its calls, units and peak units in one minute are counted too, so a key that runs close to its limit is
//            seen before it is refused (NEAR_SHARE of its units in a minute, NEAR_MINUTES such minutes in an hour).
//   free     the free minute as a whole: refusals, units asked, and how many distinct callers were refused that UTC
//            day. A caller is its rate-limit key (an address or a /56) hashed with a salt that is drawn at random for
//            each UTC day and kept in memory only: the hashes cannot be joined across days, nor read back to an address.
//   pass     a paid pass (x402) refused past its own rate, by the first 8 hex of the same salted hash.
//
// ⚠ NO ADDRESS AND NO KEY, ANYWHERE. Not in memory beyond the call, not in the file, not in a log line. The file holds
//   counts per UTC hour, a partner's id and name, and per day the distinct count (never the hashes).
// ⚠ BOUNDED. HOURS_KEPT hourly buckets; at most PARTNERS_MAX partners and PASSES_MAX passes in one hour (the rest are
//   summed under OTHER); the day's set of salted hashes stops growing at DISTINCT_MAX and says so (distinct_capped).
// ⚠ A RESTART KEEPS THE COUNTS. The file is read back at start, so an hour's counts survive a deploy. The day's distinct
//   callers cannot be joined across a restart (the salt is gone): what was counted before is added, so a caller seen on
//   both sides counts twice. "At most" is what the number means after a restart.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { RULES } from './rule-modes.mjs'

export const LIMITS_FILE_NAME = 'limits.json'
export const SCHEMA = 1
/** Hourly buckets kept: a full UTC day for the daily message, plus the hour now and a margin. */
export const HOURS_KEPT = 26
/** UTC days whose free-tier distinct count is kept. */
export const DAYS_KEPT = 3
export const PARTNERS_MAX = 200
export const PASSES_MAX = 500
export const DISTINCT_MAX = 100_000
/** A partner minute is near its limit at this share of the key's units a minute. */
export const NEAR_SHARE = 0.8
/** How often the counts are written to the file. */
export const FLUSH_MS = 60e3
/** The name entries past PARTNERS_MAX or PASSES_MAX are summed under. */
export const OTHER = '_other'

const hourOf = (t) => new Date(t).toISOString().slice(0, 13) // 2026-12-09T14
const dayOf = (t) => new Date(t).toISOString().slice(0, 10)
const minuteOf = (t) => Math.floor(t / 60e3)
const int = (v) => (Number.isInteger(v) && v >= 0 ? v : 0)
const ID_RE = /^[0-9a-f]{8}$/
/** A partner's name as the owner wrote it, cut to what a Telegram line and an alert key can carry. Never a key. */
export const nameOf = (s) => String(s == null ? '' : s).replace(/pos_pk_[0-9a-f]{8}_[A-Za-z0-9_-]+/g, '[key]').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60)

// `rules`: the new refusals' counts (apps/rule-modes.mjs), per rule: would (shadow: served, would have been refused) and
// refused (enforced). Counts only, never a caller. Present on every hour the site writes, so a day with none of them is
// told as zeros, not as silence.
const emptyRules = () => Object.fromEntries(RULES.map((r) => [r, { would: 0, refused: 0 }]))
const emptyHour = (hour) => ({ hour, partners: {}, free: { refused: 0, units: 0, limit: 0 }, passes: {}, rules: emptyRules() })

/** One hour read from the file, malformed fields dropped. */
function normalHour (h) {
  if (!h || typeof h.hour !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}$/.test(h.hour)) return null
  const o = emptyHour(h.hour)
  if (h.partners && typeof h.partners === 'object') {
    for (const [id, p] of Object.entries(h.partners).slice(0, PARTNERS_MAX + 1)) {
      if (!(ID_RE.test(id) || id === OTHER) || !p || typeof p !== 'object') continue
      o.partners[id] = { name: nameOf(p.name), limit: int(p.limit), calls: int(p.calls), units: int(p.units), refused: int(p.refused), refused_units: int(p.refused_units), peak_units_min: int(p.peak_units_min), near_minutes: int(p.near_minutes) }
    }
  }
  if (h.free && typeof h.free === 'object') o.free = { refused: int(h.free.refused), units: int(h.free.units), limit: int(h.free.limit) }
  if (h.rules && typeof h.rules === 'object') for (const r of RULES) { const v = h.rules[r]; if (v && typeof v === 'object') o.rules[r] = { would: int(v.would), refused: int(v.refused) } }
  else delete o.rules // an hour written before the rules came: not "zero", unknown
  if (h.passes && typeof h.passes === 'object') {
    for (const [id, p] of Object.entries(h.passes).slice(0, PASSES_MAX + 1)) {
      if (!(ID_RE.test(id) || id === OTHER) || !p || typeof p !== 'object') continue
      o.passes[id] = { refused: int(p.refused), units: int(p.units), limit: int(p.limit) }
    }
  }
  return o
}

/** The state file as stp-health reads it: { hours: [...], days: { 'YYYY-MM-DD': { free_distinct, distinct_capped } } }, never trusted as written. */
export function normalState (j) {
  const out = { schema: SCHEMA, updated_at: null, hours: [], days: {} }
  if (!j || typeof j !== 'object') return out
  if (typeof j.updated_at === 'string' && Number.isFinite(Date.parse(j.updated_at))) out.updated_at = j.updated_at
  if (Array.isArray(j.hours)) out.hours = j.hours.map(normalHour).filter(Boolean).sort((a, b) => (a.hour < b.hour ? -1 : 1)).slice(-HOURS_KEPT)
  if (j.days && typeof j.days === 'object') {
    for (const [d, v] of Object.entries(j.days)) if (/^\d{4}-\d{2}-\d{2}$/.test(d) && v && typeof v === 'object') out.days[d] = { free_distinct: int(v.free_distinct), distinct_capped: v.distinct_capped === true }
    out.days = Object.fromEntries(Object.entries(out.days).sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-DAYS_KEPT))
  }
  return out
}

export function readLimitsFile (file) {
  try { return normalState(JSON.parse(fs.readFileSync(file, 'utf8'))) } catch (_) { return null }
}

/**
 * @param {object} p
 * @param {string|null} p.file  where the counts are flushed; null keeps them in memory only
 * @param {() => number} p.now
 * @param {() => Buffer} p.salt a new day's salt (a test hands in its own; the site draws 16 random bytes)
 */
export function createLimitLog ({ file = null, now = Date.now, log = () => {}, salt = () => crypto.randomBytes(16), flushMs = FLUSH_MS } = {}) {
  const prev = file ? readLimitsFile(file) : null
  const hours = new Map((prev ? prev.hours : []).map((h) => [h.hour, h]))
  const days = new Map(Object.entries(prev ? prev.days : {}).map(([d, v]) => [d, { before: v.free_distinct, capped: v.distinct_capped, set: new Set() }]))
  let saltDay = null, saltBytes = null
  const minutes = new Map() // partner id -> { minute, units, limit }: the minute now, for the peak and the near-limit count
  let timer = null

  function hourNow () {
    const k = hourOf(now())
    let h = hours.get(k)
    if (!h) {
      h = emptyHour(k)
      hours.set(k, h)
      if (hours.size > HOURS_KEPT) for (const old of [...hours.keys()].sort().slice(0, hours.size - HOURS_KEPT)) hours.delete(old)
    }
    return h
  }
  /** The caller's rate-limit key, salted with today's salt and hashed: 16 hex, never the key. */
  function hashOf (clientKey) {
    const d = dayOf(now())
    if (saltDay !== d) { saltDay = d; saltBytes = salt() }
    return crypto.createHmac('sha256', saltBytes).update(String(clientKey)).digest('hex').slice(0, 16)
  }
  function dayNow () {
    const d = dayOf(now())
    let v = days.get(d)
    if (!v) {
      v = { before: 0, capped: false, set: new Set() }
      days.set(d, v)
      if (days.size > DAYS_KEPT) for (const old of [...days.keys()].sort().slice(0, days.size - DAYS_KEPT)) days.delete(old)
    }
    return v
  }
  function partnerOf (h, key) {
    const id = ID_RE.test(String(key && key.id)) ? key.id : OTHER
    let p = h.partners[id]
    if (!p) {
      if (id !== OTHER && Object.keys(h.partners).length >= PARTNERS_MAX) return partnerOf(h, { id: OTHER })
      p = h.partners[id] = { name: id === OTHER ? 'other keys' : nameOf(key.name), limit: 0, calls: 0, units: 0, refused: 0, refused_units: 0, peak_units_min: 0, near_minutes: 0 }
    }
    if (key && Number.isInteger(key.units_per_minute) && id !== OTHER) p.limit = key.units_per_minute
    return p
  }
  /** A partner minute that has ended is folded into its hour: its units, and whether it was near the limit. */
  function closeMinute (id, m) {
    if (!m || !(m.units > 0)) return
    const k = hourOf(m.minute * 60e3)
    const h = hours.get(k) || (k === hourOf(now()) ? hourNow() : null)
    if (!h) return
    const p = h.partners[id] || h.partners[OTHER]
    if (!p) return
    if (m.limit > 0 && m.units >= NEAR_SHARE * m.limit) p.near_minutes++
  }
  function minuteUnits (key, units) {
    const id = ID_RE.test(String(key && key.id)) ? key.id : OTHER
    const mi = minuteOf(now())
    let m = minutes.get(id)
    if (m && m.minute !== mi) { closeMinute(id, m); m = null }
    if (!m) {
      if (minutes.size >= PARTNERS_MAX * 2) for (const [k, v] of minutes) if (v.minute !== mi) { closeMinute(k, v); minutes.delete(k) }
      m = { minute: mi, units: 0, limit: Number.isInteger(key && key.units_per_minute) ? key.units_per_minute : 0 }
      minutes.set(id, m)
    }
    m.units += units
    return m.units
  }
  /** Close every partner minute that has ended: before a flush and before a read, so a quiet key's last minute counts. */
  function settle () {
    const mi = minuteOf(now())
    for (const [id, m] of minutes) if (m.minute !== mi) { closeMinute(id, m); minutes.delete(id) }
  }

  return {
    /** A partner key's call that was served: its units are charged to its own minute. */
    partnerServed (key, units = 1) {
      const u = int(units) || 1
      const h = hourNow(), p = partnerOf(h, key)
      p.calls++; p.units += u
      const inMinute = minuteUnits(key, u)
      if (inMinute > p.peak_units_min) p.peak_units_min = inMinute
    },
    /** Units of a served call given back to the key (a refused or failed call). The minute's peak stands as it was reached. */
    partnerReturned (key, units) {
      const u = int(units)
      if (!u) return
      const p = partnerOf(hourNow(), key)
      p.units = Math.max(0, p.units - u)
      const m = minutes.get(ID_RE.test(String(key && key.id)) ? key.id : OTHER)
      if (m && m.minute === minuteOf(now())) m.units = Math.max(0, m.units - u)
    },
    /** A partner key refused for its rate (the 429): never a wrong or revoked key, which is a 401 and not a limit. */
    partnerRefused (key, units = 1) {
      const u = int(units) || 1
      const p = partnerOf(hourNow(), key)
      p.refused++; p.refused_units += u
    },
    /** The free minute refused a caller (429, or 402 where passes are sold). `clientKey` is hashed here, never kept. */
    freeRefused (clientKey, units = 1, limit = 0) {
      const h = hourNow()
      h.free.refused++; h.free.units += int(units) || 1
      if (int(limit)) h.free.limit = int(limit)
      const d = dayNow()
      if (d.set.size < DISTINCT_MAX) d.set.add(hashOf(clientKey)); else if (!d.set.has(hashOf(clientKey))) d.capped = true
    },
    /** A paid pass refused past its own rate. The pass is named by 8 hex of the salted hash of its caller, never the address. */
    passRefused (clientKey, units = 1, limit = 0) {
      const h = hourNow()
      let id = hashOf(clientKey).slice(0, 8)
      if (!h.passes[id] && Object.keys(h.passes).length >= PASSES_MAX) id = OTHER
      const p = h.passes[id] || (h.passes[id] = { refused: 0, units: 0, limit: 0 })
      p.refused++; p.units += int(units) || 1
      if (int(limit)) p.limit = int(limit)
    },
    /** A new rule's hit (apps/rule-modes.mjs): enforced is a refusal, else a would-have-refused. Never the caller. */
    ruleHit (rule, enforced) {
      if (!RULES.includes(rule)) return
      const h = hourNow()
      if (!h.rules) h.rules = emptyRules()
      h.rules[rule][enforced === true ? 'refused' : 'would']++
    },
    /** What the file holds: counts only. */
    snapshot () {
      settle()
      return {
        schema: SCHEMA,
        updated_at: new Date(now()).toISOString(),
        hours: [...hours.values()].sort((a, b) => (a.hour < b.hour ? -1 : 1)).map((h) => JSON.parse(JSON.stringify(h))),
        days: Object.fromEntries([...days.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([d, v]) => [d, { free_distinct: v.before + v.set.size, distinct_capped: v.capped }])),
      }
    },
    /** Totals for the public status route: no partner's name or id, no pass id. */
    totals () {
      const s = this.snapshot(), h = s.hours.find((x) => x.hour === hourOf(now())) || emptyHour(hourOf(now()))
      const sum = (o, k) => Object.values(o).reduce((n, v) => n + (v[k] || 0), 0)
      return { hour: h.hour, partner_refused: sum(h.partners, 'refused'), free_refused: h.free.refused, pass_refused: sum(h.passes, 'refused'), updated_at: s.updated_at }
    },
    flush () {
      if (!file) return false
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
        const tmp = `${file}.${process.pid}.tmp`
        fs.writeFileSync(tmp, JSON.stringify(this.snapshot()), { mode: 0o600 })
        fs.renameSync(tmp, file)
        return true
      } catch (e) { log(`[limits] the counts could not be written: ${String((e && e.code) || e).slice(0, 40)}`); return false }
    },
    // Written every minute even when nothing moved: stp-health takes a file that stopped moving for a site that stopped
    // counting (limit:state), so a quiet hour must still touch it.
    start () { if (file && !timer) { this.flush(); timer = setInterval(() => this.flush(), flushMs); timer.unref?.() } },
    stop () { if (timer) { clearInterval(timer); timer = null } if (file) this.flush() },
    /** For the tests: how much the log holds in memory. */
    sizes: () => ({ hours: hours.size, days: days.size, minutes: minutes.size, distinct: [...days.values()].reduce((n, v) => n + v.set.size, 0) }),
  }
}

/** Where the site writes the counts: STP_LIMITS_FILE, else a folder of its own inside the visit counter's directory. */
export function limitsFileOf (env = process.env, analyticsDir = env.STP_ANALYTICS_DIR) {
  if (env.STP_LIMITS_FILE) return env.STP_LIMITS_FILE
  return analyticsDir ? path.join(analyticsDir, 'limits', LIMITS_FILE_NAME) : null
}
