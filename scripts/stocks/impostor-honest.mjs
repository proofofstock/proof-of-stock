// scripts/stocks/impostor-honest.mjs: of the wallets that bought a look-alike, which are likely real buyers. Pure; the
// buyers step (scripts/stocks/impostor-buyers.mjs) feeds it the trades it reads and publishes what it returns.
//
// Why (11.12): the public counter "N wallets bought this fake for $X" counted every wallet a pool paid out to. A local
// measurement found most of the dollars bought since mid-November were circular: the same wallet buying and selling the
// same look-alike within the hour, again and again. Those wallets are bots, wash trades or the creator's own, not people
// who lost money. So the step publishes two numbers: the wallets that bought (as before), and of them the likely real
// buyers, with the dollar figure for the second only.
//
// A wallet that bought is NOT a likely real buyer when any of these holds (each wallet is counted under the first):
//   1. CREATOR: it is the creator's (kin): the address that sent the look-alike's creation transaction (or, where the
//      node keeps no old state, the transaction of its first mint), the deployer the token dataset names, a wallet the
//      first mint went to, and any wallet one of those sent the look-alike to in a plain transfer (no pool in the
//      transaction). Ether the creator sent to a wallet is not followed: that needs every transaction of the creator,
//      which no log gives; a wallet funded only with ether stays counted.
//   2. BOT: it bought and sold in the same block, or it traded the look-alike more than BOT_TRADES times. No public list
//      of bot or router addresses exists for these chains; a router is never a buyer already (the buyer is the wallet
//      that ends a transaction holding the look-alike, impostor-buyers.mjs buyIn), and these two rules catch the rest.
//   3. ROUND TRIP: it bought and sold the look-alike within ROUND_TRIP_S of each other (either order).
//      ⚠ WHY ONE HOUR. It is the window of the measurement this filter answers (its method was set before the run), so the
//      two read alike. A wash or market-making loop closes in seconds to minutes, well inside it; a person who bought and
//      holds is never caught by it. What it costs: a real buyer who saw the fall and sold inside the hour is left out, so
//      the second number leans low, which is the side a public figure of victims should err on. A liquidity deposit
//      reads like a sale here (only the look-alike's own transfers are read for sales): a wallet that bought and then
//      added liquidity within the hour is left out too.
//   A sale is a transaction where a known pool of the look-alike (or the v4 PoolManager) received it; the seller is the
//   address that ends the transaction holding the most less of it (a router passing it on nets zero).
//
// ⚠ NOTHING HERE IS AN ADDRESS. Wallets are the keyed hashes of impostor-buyers.mjs (keyed); the state is private.

/** Buy and sell this close (seconds, either order) is a round trip. */
export const ROUND_TRIP_S = 3600
/** A wallet with more trades of one look-alike than this is a bot. */
export const BOT_TRADES = 50
/** Wallets kept per look-alike; past this a new buyer is counted as unknown (never as real), a new seller not kept. */
export const WALLETS_MAX = 50_000
/** The creator's wallets kept per look-alike, at most. */
export const KIN_MAX = 5_000
const ZERO = '0x' + '0'.repeat(40)
const round2 = (x) => Math.round(x * 100) / 100

/** A look-alike's state gains its wallets and kin (called on every token, old states included). */
export function ensureHonest (t) {
  if (!t.wallets || typeof t.wallets !== 'object') t.wallets = {}
  if (!Array.isArray(t.kin)) t.kin = []
  if (!Number.isInteger(t.wallets_over_cap)) t.wallets_over_cap = 0
  return t
}

/** Adds a wallet hash to the creator's wallets. */
export function addKin (t, hash, kinSet = null) {
  if (!hash) return
  const set = kinSet || new Set(t.kin)
  if (set.has(hash) || t.kin.length >= KIN_MAX) return
  set.add(hash); t.kin.push(hash)
}

/**
 * One trade of a wallet: side 'buy' (with its dollars, null when unpriced) or 'sell'; ts in seconds (null when unknown).
 * Past BOT_TRADES the wallet keeps its count only.
 */
export function noteTrade (t, hash, side, { ts = null, block = null, usd = null } = {}) {
  let w = t.wallets[hash]
  if (!w) {
    if (Object.keys(t.wallets).length >= WALLETS_MAX) { if (side === 'buy') t.wallets_over_cap++; return false }
    w = t.wallets[hash] = { b: [], s: [], n: 0, nb: 0 }
  }
  w.n++
  if (side === 'buy') w.nb = (w.nb || 0) + 1
  if (w.bot) return true
  if (w.n > BOT_TRADES) { t.wallets[hash] = { n: w.n, nb: w.nb || 0, bot: 1 }; return true }
  if (side === 'buy') w.b.push([Number.isFinite(ts) ? ts : null, usd == null ? null : round2(usd), block])
  else w.s.push([Number.isFinite(ts) ? ts : null, block])
  return true
}

/** Why a wallet that bought is not a likely real buyer: 'creator' | 'bot' | 'round_trip' | null (it is one). */
export function excludedWhy (w, isKin) {
  if (isKin) return 'creator'
  if (!w || w.bot || w.n > BOT_TRADES) return 'bot'
  for (const [, , bb] of w.b) for (const [, sb] of w.s) if (bb != null && sb != null && bb === sb) return 'bot'
  for (const [bt] of w.b) for (const [st] of w.s) if (bt != null && st != null && Math.abs(st - bt) <= ROUND_TRIP_S) return 'round_trip'
  return null
}

/**
 * A look-alike's likely real buyers: { wallets: Set of hashes, buys, usd, unpriced, excluded: { creator, bot, round_trip } }.
 * Only wallets with a buy are judged; a wallet the cap left unkept is in none of them.
 */
export function honestOf (t) {
  const kin = new Set(t.kin || [])
  const out = { wallets: new Set(), buys: 0, usd: 0, unpriced: 0, excluded: { creator: 0, bot: 0, round_trip: 0 } }
  for (const [h, w] of Object.entries(t.wallets || {})) {
    if (!(w.nb > 0)) continue // a seller that never bought here is not judged
    const why = excludedWhy(w, kin.has(h))
    if (why) { out.excluded[why]++; continue }
    out.wallets.add(h)
    for (const [, usd] of w.b) { out.buys++; if (usd == null) out.unpriced++; else out.usd += usd }
  }
  out.usd = round2(out.usd)
  return out
}

/**
 * The sales of a window, from the look-alikes' own Transfer moves (impostor-buyers.mjs transferOf): per transaction and
 * look-alike where a pool received it, the seller (the address with the most negative net, never a pool, the
 * PoolManager, the token or the zero address). Returns [{ token, seller, tx, block, ts }].
 */
export function salesIn (moves, isPool) {
  const byTx = new Map()
  for (const m of moves) {
    const k = m.tx + ':' + m.token
    if (!byTx.has(k)) byTx.set(k, [])
    byTx.get(k).push(m)
  }
  const out = []
  for (const ms of byTx.values()) {
    const token = ms[0].token
    if (!ms.some((m) => isPool(token, m.to))) continue
    const net = new Map()
    for (const m of ms) { net.set(m.from, (net.get(m.from) || 0n) - m.value); net.set(m.to, (net.get(m.to) || 0n) + m.value) }
    let seller = null, worst = 0n
    for (const [a, v] of net) {
      if (v >= 0n || a === ZERO || a === token || isPool(token, a)) continue
      if (v < worst || (v === worst && seller && a < seller)) { seller = a; worst = v }
    }
    if (seller) out.push({ token, seller, tx: ms[0].tx, block: ms[0].block, ts: ms[0].ts })
  }
  return out
}

/**
 * The creator's wallets a window adds, from the same moves: the recipients of the look-alike's first mint (a mint the
 * state has not seen before, `firstMint`), and every recipient of a plain transfer (no pool in the transaction) from a
 * wallet already the creator's. `keyOf(address)` is the keyed hash. Returns the first mint seen, if any, for the caller to keep.
 */
export function kinFrom (moves, t, token, { isPool, keyOf, firstMint = null }) {
  const set = new Set(t.kin)
  const pooled = new Set(moves.filter((m) => m.token === token && (isPool(token, m.from) || isPool(token, m.to))).map((m) => m.tx))
  let mint = firstMint
  for (const m of moves) {
    if (m.token !== token || m.from !== ZERO) continue
    if (!mint || m.block < mint.block) mint = { block: m.block, tx: m.tx }
  }
  const fresh = mint && (!firstMint || mint.block < firstMint.block)
  for (const m of moves) {
    if (m.token !== token || m.to === ZERO || m.to === token || isPool(token, m.to)) continue
    if (m.from === ZERO) { if (fresh && m.tx === mint.tx) addKin(t, keyOf(m.to), set); continue }
    if (pooled.has(m.tx)) continue
    if (set.has(keyOf(m.from))) addKin(t, keyOf(m.to), set)
  }
  return fresh ? mint : null
}
