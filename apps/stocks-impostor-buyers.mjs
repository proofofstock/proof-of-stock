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

/**
 * One line on what "likely real" means, for every place that shows the second count (scripts/stocks/impostor-honest.mjs).
 */
export const REAL_BUYERS_NOTE = "Likely real buyers: wallets that did not buy and sell it within an hour, show no bot pattern, and are not the creator's wallets. Dollars are theirs only."

/** What a look-alike that no run has read (no pool found, or not read yet) carries: every field null. */
export const NOT_READ = Object.freeze({ buyers: null, buys: null, usd_spent: null, likely_real_buyers: null, likely_real_buys: null, likely_real_usd: null, left_out: null, rereading: null, first_buy_at: null, last_buy_at: null, buys_complete: null })

/** The wallets each rule left out of the likely real buyers, counts only; null when not given. */
const leftOut = (x) => (x && typeof x === 'object' && [x.creator, x.bot, x.round_trip].every((n) => Number.isInteger(n) && n >= 0) ? { creator: x.creator, bot: x.bot, round_trip: x.round_trip } : null)

/** The parsed file → { items: Map(address → fields), totals, as_of }. */
export function buyerStatsOf (j) {
  const items = new Map()
  for (const [a, v] of Object.entries(j && typeof j.items === 'object' && j.items ? j.items : {})) {
    if (!ADDR.test(a) || !v || typeof v !== 'object') continue
    // The second count (11.12): null in a file written before it, and while the look-alike is read again for it.
    const rereading = v.rereading === true
    items.set(a, { buyers: count(v.buyers), buys: count(v.buys), usd_spent: dollars(v.usd_spent), likely_real_buyers: rereading ? null : count(v.likely_real_buyers), likely_real_buys: rereading ? null : count(v.likely_real_buys), likely_real_usd: rereading ? null : dollars(v.likely_real_usd), left_out: rereading ? null : leftOut(v.left_out), rereading, ...buyDays(count(v.buyers), v.first_buy_at, v.last_buy_at), buys_complete: v.complete === true })
  }
  const t = j && j.totals && typeof j.totals === 'object' ? j.totals : {}
  return { items, totals: { lookalikes_bought: count(t.lookalikes_bought), buyers: count(t.buyers), buys: count(t.buys), usd_spent: dollars(t.usd_spent), likely_real_buyers: count(t.likely_real_buyers) }, as_of: iso(j && j.as_of), ledger_bytes: count(j && j.ledger_bytes) }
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
  let real = 0; let realBuys = 0; let realUsd = 0; let pending = 0; let unknown = 0; let reading = 0
  const out = { creator: 0, bot: 0, round_trip: 0 }
  for (const [a, v] of stats.items) {
    if (!shown.has(a)) { if (v.buyers > 0 || v.buys > 0) leftOut = true; continue }
    if (v.buys > 0) lookalikes++
    // Its purchase history is still being read back from the chain (the file's `complete` false): the sums are a floor.
    if (v.buys_complete === false) reading++
    buys += v.buys || 0; usd += v.usd_spent || 0; summed += v.buyers || 0
    // The second count: a look-alike with buyers and none yet (read again, or an older file) is pending, never 0.
    if (v.likely_real_buyers == null) { if (v.buyers > 0) { if (v.rereading) pending++; else unknown++ } continue }
    real += v.likely_real_buyers; realBuys += v.likely_real_buys || 0; realUsd += v.likely_real_usd || 0
    if (v.left_out) for (const k of Object.keys(out)) out[k] += v.left_out[k]
  }
  const distinct = !leftOut && stats.totals.buyers !== null
  // The file's distinct total of likely real buyers stands only when every shown look-alike has its count, as above.
  const realDistinct = distinct && !pending && !unknown && stats.totals.likely_real_buyers !== null
  return { lookalikes_bought: lookalikes, buyers: distinct ? stats.totals.buyers : summed, buyers_distinct: distinct, buys, usd_spent: Math.round(usd * 100) / 100,
    likely_real_buyers: pending + unknown === 0 || real > 0 ? (realDistinct ? stats.totals.likely_real_buyers : real) : null, likely_real_distinct: realDistinct, likely_real_buys: realBuys, likely_real_usd: Math.round(realUsd * 100) / 100, likely_real_pending: pending + unknown, left_out: out, reading_history: reading,
    as_of: stats.as_of }
}

/**
 * The fewest bought look-alikes a chain needs before its totals are published (owner, 18.12, "hide below 3"). A sum over
 * one look-alike is that look-alike's own figure, and over two nearly so; under this a chain says "fewer than 3" and no
 * figure. A chain where none was bought keeps its zeros: they say nothing about any one look-alike.
 */
export const BOUGHT_MIN_LOOKALIKES = 3
export const BOUGHT_FEW_NOTE = `Fewer than ${BOUGHT_MIN_LOOKALIKES} look-alikes on this chain were bought, so its totals are not shown: a sum over one or two would be their own figures.`

/** True when a chain's totals are over 1 or 2 bought look-alikes, so not published. */
export function boughtFew (b) {
  return Boolean(b) && Number.isInteger(b.lookalikes_bought) && b.lookalikes_bought > 0 && b.lookalikes_bought < BOUGHT_MIN_LOOKALIKES
}

/** A chain's totals as published: as they are, or "fewer than 3" with no figure in it. */
export function boughtPublic (b) {
  if (!boughtFew(b)) return b
  return { fewer_than: BOUGHT_MIN_LOOKALIKES, note: BOUGHT_FEW_NOTE, as_of: b.as_of ?? null }
}

/**
 * Whether the sum over several chains may be published. It may not when the chains hidden as few add up to 1 or 2
 * bought look-alikes: the sum less the chains shown would be their figure again. So the overall total stays whenever
 * no chain is hidden, or the hidden ones together pass the same floor.
 */
export function boughtSumShown (list) {
  const few = (list || []).filter(boughtFew).reduce((s, b) => s + b.lookalikes_bought, 0)
  return few === 0 || few >= BOUGHT_MIN_LOOKALIKES
}

/** "$1,234" (whole dollars from $10, cents under), for the page and the picture. */
export function usdWords (x) {
  if (!(typeof x === 'number' && Number.isFinite(x))) return '?'
  if (x >= 10) return '$' + Math.round(x).toLocaleString('en-US')
  return '$' + x.toFixed(2)
}

/** "N wallets", "1 wallet". */
const wallets = (n) => `${n.toLocaleString('en-US')} wallet${n === 1 ? '' : 's'}`

/**
 * The two counts in words (11.12), or null when no wallet bought it (or nothing was read): "N wallets bought this look-alike;
 * of them, M likely real buyers paid $X". The dollars are the likely real buyers' only: what every wallet paid counts
 * round trips, and is not a loss. While the second count is not known yet, it says so, with no dollars.
 */
export function boughtLine (b) {
  if (!b || !(b.buyers > 0)) return null
  const head = `${wallets(b.buyers)} bought this look-alike`
  if (b.likely_real_buyers == null) return `${head}; likely real buyers not counted yet`
  if (!(b.likely_real_buyers > 0)) return `${head}; of them, no likely real buyer`
  return `${head}; of them, ${b.likely_real_buyers.toLocaleString('en-US')} likely real buyer${b.likely_real_buyers === 1 ? '' : 's'} paid ${usdWords(b.likely_real_usd ?? 0)}`
}

/** The same in a few words, for the case picture: the likely real buyers and their dollars when known. */
export function boughtShort (b) {
  if (!b || !(b.buyers > 0)) return null
  if (b.likely_real_buyers == null) return `${wallets(b.buyers)} bought this look-alike`
  if (!(b.likely_real_buyers > 0)) return `${wallets(b.buyers)} bought, none likely real`
  return `${b.likely_real_buyers.toLocaleString('en-US')} likely real buyer${b.likely_real_buyers === 1 ? '' : 's'} paid ${usdWords(b.likely_real_usd ?? 0)}`
}
