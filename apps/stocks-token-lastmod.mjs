// apps/stocks-token-lastmod.mjs: when a ticker page (/token/<TICKER>) last changed in what it says, for the sitemap's
// lastmod (search work, 17.12). Not when its prices moved (they move all day, and a lastmod that is always today
// teaches a search engine to ignore it), but when its issuer listing or its verdict did:
//
//   - a version was added to an issuer's list: the day it was first seen there (the registry archive's time, which
//     survives a restart: apps/stocks-listing-hold.mjs firstSeenOf), and for a version now listed, the end of its
//     new-listing hold, the earliest its verdict could have turned to "listed";
//   - a look-alike of it was first seen (the published look-alike list's first_seen_at);
//   - a version left an issuer's list (the server's delisted map: this process's reads);
//   - anything else in the page's facts changed while this process ran (a pause, a hold ending, a version or a
//     look-alike gone): the change clock below notes the time it saw the facts change.
//
// ⚠ NEVER LATER THAN NOW, NEVER MADE UP. A time in the future is dropped; a page with no known time gets no date (the
//   sitemap then carries no lastmod for it), never the build time. The change clock starts empty at each start, so a
//   change it saw before a restart falls back to the times above: a lastmod may go back, never forward past a change.
// Pure but for the clock's own memory: handed the page's facts and the times, it reads nothing.

const ms = (v) => (typeof v === 'number' ? v : Date.parse(v))
const ok = (t, now) => Number.isFinite(t) && t > 0 && t <= now

/**
 * The newest time a ticker page's listing or verdict is known to have changed, from data that survives a restart.
 * @param {object} p
 * @param {{ chain: string, issuer: string, address: string, status: string }[]} p.versions  versionsOf()
 * @param {{ items: { first_seen_at?: string|null }[] }|null} p.lookalikes  lookalikesOf()
 * @param {(chain: string, issuer: string, address: string) => number|undefined} p.firstSeenOf  ms; 0 is "in the first list read"
 * @param {number} p.holdMs   the new-listing hold
 * @param {number[]} [p.delistedAt]  ms of each of its versions that left a list
 * @param {number} p.now
 * @returns {number|null} ms
 */
export function tokenChangedAt ({ versions = [], lookalikes = null, firstSeenOf, holdMs = 0, delistedAt = [], now }) {
  const times = []
  for (const v of versions) {
    const t = firstSeenOf ? firstSeenOf(v.chain, v.issuer, v.address) : undefined
    if (!ok(t, now)) continue
    times.push(t)
    // Listed now, so its hold has ended: the verdict turned at the hold's end or later. Never past now.
    if (v.status !== 'held' && Number.isFinite(holdMs) && holdMs > 0 && t + holdMs <= now) times.push(t + holdMs)
  }
  for (const i of (lookalikes && lookalikes.items) || []) { const t = ms(i.first_seen_at); if (ok(t, now)) times.push(t) }
  for (const t of delistedAt) if (ok(t, now)) times.push(t)
  return times.length ? Math.max(...times) : null
}

/** What a ticker page says that is a listing or a verdict: its versions and their state, and its look-alikes. No price. */
export function tokenFingerprint ({ versions = [], lookalikes = null }) {
  const v = versions.map((x) => [x.chain, x.issuer, x.address, x.status, x.held_reason || '', Array.isArray(x.paused) ? x.paused.join('+') : String(x.paused)].join(':')).sort()
  const l = ((lookalikes && lookalikes.items) || []).map((i) => `${i.chain}:${i.address}`).sort()
  const u = ((lookalikes && lookalikes.unavailable) || []).slice().sort()
  return JSON.stringify([v, l, u])
}

/**
 * The change clock: per key, the facts last seen and when they were seen to change. The first sight of a key is no
 * change (nothing to compare with): it says nothing until the facts differ from the ones it holds.
 * @param {{ now: () => number, max?: number }} p
 */
export function createChangeClock ({ now, max = 20000 }) {
  const seen = new Map() // key → { fp, at: ms|null }
  return {
    /** Notes the facts of `key` and returns when they last changed in this process (ms), or null. */
    note (key, fp) {
      const hit = seen.get(key)
      if (!hit) {
        if (seen.size >= max) seen.delete(seen.keys().next().value)
        seen.set(key, { fp, at: null })
        return null
      }
      if (hit.fp !== fp) { hit.fp = fp; hit.at = now() }
      return hit.at
    },
    size: () => seen.size,
  }
}

/** YYYY-MM-DD of a time in ms, or null. */
export const dayOf = (t) => (Number.isFinite(t) && t > 0 ? new Date(t).toISOString().slice(0, 10) : null)

/**
 * For the sitemap, which dates every ticker page in one build: each ticker's share of what the server read, so that
 * versionsOf and lookalikesOf (apps/stocks-token-page.mjs) see a few records per ticker instead of every list. The
 * share is a superset of what they keep (every record whose ticker is T, and every record sharing an ISIN with one of
 * those), so their answers are the same as on the whole; they still do all the matching.
 * @param {object} chains   per chain: { trusted, held, raw, co, coHeld, window } (the token page's tokenChains().chains)
 * @param {Record<string, object[]|null>} impostors  per chain, the published look-alikes, or null
 * @param {(r: object) => string|null} tickerOf
 * @returns {(T: string) => { chains: object, impostors: object }}
 */
export function sliceByTicker (chains, impostors, tickerOf) {
  const buckets = new Map() // ticker → chain → { trusted, raw, co: Map(issuer → records), coHeld }
  const isinTickers = new Map() // isin → Set(ticker)
  const tickerIsins = new Map() // ticker → Set(isin)
  const bucket = (T, c) => {
    if (!buckets.has(T)) buckets.set(T, new Map())
    const b = buckets.get(T)
    if (!b.has(c)) b.set(c, { trusted: [], raw: [], co: new Map(), coHeld: [] })
    return b.get(c)
  }
  const note = (T, r) => {
    if (!r.isin) return
    if (!isinTickers.has(r.isin)) isinTickers.set(r.isin, new Set())
    isinTickers.get(r.isin).add(T)
    if (!tickerIsins.has(T)) tickerIsins.set(T, new Set())
    tickerIsins.get(T).add(r.isin)
  }
  for (const [c, o] of Object.entries(chains || {})) {
    for (const r of o.trusted || []) { const T = tickerOf(r); if (T) { bucket(T, c).trusted.push(r); note(T, r) } }
    for (const r of o.raw || []) { const T = tickerOf(r); if (T) { bucket(T, c).raw.push(r); note(T, r) } }
    for (const l of o.co || []) for (const r of l.records || []) { const T = tickerOf({ ...r, issuer: r.issuer || l.issuer }); if (!T) continue; const b = bucket(T, c); if (!b.co.has(l.issuer)) b.co.set(l.issuer, { ...l, records: [] }); b.co.get(l.issuer).records.push(r); note(T, r) }
    for (const e of o.coHeld || []) { const h = e && e[1]; const r = h && h.record; const T = r ? tickerOf({ ...r, issuer: r.issuer || h.issuer }) : null; if (T) { bucket(T, c).coHeld.push(e); note(T, r) } }
  }
  const fakes = {}
  for (const [c, list] of Object.entries(impostors || {})) {
    if (!Array.isArray(list)) { fakes[c] = null; continue }
    const byTicker = new Map(), byRegistry = new Map()
    const add = (m, k, i) => { if (!m.has(k)) m.set(k, []); m.get(k).push(i) }
    for (const i of list) { add(byTicker, String(i && i.ticker || '').toUpperCase(), i); add(byRegistry, String(i && i.registry_address || '').toLowerCase(), i) }
    fakes[c] = { byTicker, byRegistry }
  }
  return (T) => {
    const tickers = new Set([T])
    for (const isin of tickerIsins.get(T) || []) for (const t of isinTickers.get(isin) || []) tickers.add(t)
    const out = {}
    for (const [c, o] of Object.entries(chains || {})) {
      const parts = [...tickers].map((t) => buckets.get(t)?.get(c)).filter(Boolean)
      const co = new Map()
      for (const p of parts) for (const [iss, l] of p.co) { if (!co.has(iss)) co.set(iss, { ...l, records: [] }); co.get(iss).records.push(...l.records) }
      out[c] = { ...o, trusted: parts.flatMap((p) => p.trusted), raw: parts.flatMap((p) => p.raw), co: [...co.values()], coHeld: parts.flatMap((p) => p.coHeld) }
    }
    const imps = {}
    for (const [c, f] of Object.entries(fakes)) {
      if (!f) { imps[c] = null; continue }
      const addrs = new Set(Object.values(out).length && out[c] ? [...out[c].trusted, ...out[c].raw, ...out[c].co.flatMap((l) => l.records), ...out[c].coHeld.map((e) => e[1].record)].map((r) => String(r.address).toLowerCase()) : [])
      const seen = new Set(), items = []
      for (const i of [...(f.byTicker.get(T) || []), ...[...addrs].flatMap((a) => f.byRegistry.get(a) || [])]) if (!seen.has(i)) { seen.add(i); items.push(i) }
      imps[c] = items
    }
    return { chains: out, impostors: imps }
  }
}

/**
 * Each ticker's day through dateOf, for the sitemap. A ticker whose dating throws gets null rather than failing the
 * build; how many did, and the first error's class (never its message, which may carry an address), come back with
 * the dates, so a throw for every ticker is told, not silent (outside review, 18.12).
 * @returns {{ dates: Map<string, string|null>, undated: number, error: string|null }}
 */
export function dateEach (tickers, dateOf) {
  let undated = 0, error = null
  const dates = new Map(tickers.map((T) => {
    try { return [T, dateOf(T)] } catch (e) {
      undated++; error ??= String(e && e.name || 'Error').replace(/[^\w]/g, '').slice(0, 40) || 'Error'
      return [T, null]
    }
  }))
  return { dates, undated, error }
}
