// apps/stocks-impostor-buyers.mjs: the server's side of "who bought the fake" (scripts/stocks/impostor-buyers.mjs writes
// <root>/stock-peg/impostor-buyers.json every hour). Pure: the file in, the published fields out.
//
// ⚠ ONLY COUNTS, DOLLARS AND TIMES LEAVE THIS MODULE. The file is keyed by the look-alike's own address, which the list
//   already publishes; each entry is rebuilt field by field from the names below, so nothing else the file might hold
//   (an address above all) can reach /api/impostors or /impostors.

export const BUYERS_FILE = 'impostor-buyers.json'
const ADDR = /^0x[0-9a-f]{40}$/
const count = (x) => (Number.isInteger(x) && x >= 0 ? x : null)
const dollars = (x) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.round(x * 100) / 100 : null)
const iso = (x) => { const t = typeof x === 'string' ? Date.parse(x) : NaN; return Number.isFinite(t) ? new Date(t).toISOString() : null }

/**
 * The fewest wallets a look-alike needs before the days of its first and last purchase are published. With one buyer, a
 * purchase time to the second is that wallet in one lookup on the chain (post-deploy audit, 08.12): under this the times
 * are null, and from it on they are the UTC day only ("2026-12-07"), never the hour.
 */
export const TIMES_MIN_BUYERS = 5
/** "2026-12-07" from a time, or null. */
export const dayOnly = (x) => { const t = iso(x); return t ? t.slice(0, 10) : null }
/** A look-alike's first and last purchase days, as they may be published: null under TIMES_MIN_BUYERS wallets. */
export function buyDays (buyers, first, last) {
  if (!(Number.isInteger(buyers) && buyers >= TIMES_MIN_BUYERS)) return { first_buy_at: null, last_buy_at: null }
  return { first_buy_at: dayOnly(first), last_buy_at: dayOnly(last) }
}

/** What a look-alike that no run has read (no pool found, or not read yet) carries: every field null. */
export const NOT_READ = Object.freeze({ buyers: null, buys: null, usd_spent: null, first_buy_at: null, last_buy_at: null, buys_complete: null })

/** The parsed file → { items: Map(address → fields), totals, as_of }. */
export function buyerStatsOf (j) {
  const items = new Map()
  for (const [a, v] of Object.entries(j && typeof j.items === 'object' && j.items ? j.items : {})) {
    if (!ADDR.test(a) || !v || typeof v !== 'object') continue
    items.set(a, { buyers: count(v.buyers), buys: count(v.buys), usd_spent: dollars(v.usd_spent), ...buyDays(count(v.buyers), v.first_buy_at, v.last_buy_at), buys_complete: v.complete === true })
  }
  const t = j && j.totals && typeof j.totals === 'object' ? j.totals : {}
  return { items, totals: { lookalikes_bought: count(t.lookalikes_bought), buyers: count(t.buyers), buys: count(t.buys), usd_spent: dollars(t.usd_spent) }, as_of: iso(j && j.as_of), ledger_bytes: count(j && j.ledger_bytes) }
}

/** The fields of one look-alike: its counts, or NOT_READ. */
export function boughtOf (stats, address) {
  return (stats && stats.items.get(String(address || '').toLowerCase())) || NOT_READ
}

/**
 * A chain's totals as /api/impostors and /impostors publish them, or null when no run has written the file. Summed over
 * the PUBLISHED look-alikes only (`addresses`: what publishedImpostors gives), never the file's own totals: the file
 * counts every look-alike the list names, and one the issuer (or a co-issuer) has listed since is not shown, so its
 * dollars must not be either (pre-merge audit, 08.12). The file's distinct-wallet total stands only when no look-alike
 * with a purchase was left out; else the per-look-alike counts are summed, a wallet in two of them counted twice, and
 * `buyers_distinct` says so.
 */
export function boughtTotals (stats, addresses) {
  if (!stats) return null
  const shown = new Set([...(addresses || [])].map((a) => String(a || '').toLowerCase()))
  let lookalikes = 0; let buys = 0; let usd = 0; let summed = 0; let leftOut = false
  for (const [a, v] of stats.items) {
    if (!shown.has(a)) { if (v.buyers > 0 || v.buys > 0) leftOut = true; continue }
    if (v.buys > 0) lookalikes++
    buys += v.buys || 0; usd += v.usd_spent || 0; summed += v.buyers || 0
  }
  const distinct = !leftOut && stats.totals.buyers !== null
  return { lookalikes_bought: lookalikes, buyers: distinct ? stats.totals.buyers : summed, buyers_distinct: distinct, buys, usd_spent: Math.round(usd * 100) / 100, as_of: stats.as_of }
}

/** "$1,234" (whole dollars from $10, cents under), for the page and the picture. */
export function usdWords (x) {
  if (!(typeof x === 'number' && Number.isFinite(x))) return '?'
  if (x >= 10) return '$' + Math.round(x).toLocaleString('en-US')
  return '$' + x.toFixed(2)
}

/** "N wallets bought this fake for $X", or null when none did (or nothing was read). */
export function boughtLine (b) {
  if (!b || !(b.buyers > 0)) return null
  return `${b.buyers.toLocaleString('en-US')} wallet${b.buyers === 1 ? '' : 's'} bought this fake for ${usdWords(b.usd_spent ?? 0)}`
}
