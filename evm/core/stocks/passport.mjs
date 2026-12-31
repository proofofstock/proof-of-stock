// evm/core/stocks/passport.mjs: what can be said, with its time and source, about one token that is or claims to be a
// tokenized stock: who issued it, what the issuer prices it at and how fresh that price is, where it trades and how
// far from that price, and what the market was doing meanwhile.
//
// Pure. It is handed the issuer registry for the chain (evm/core/stocks/registries.mjs), the peg readings recorded for
// the token (scripts/stocks/stock-peg.mjs, any order), what our dataset knows of the token's name, and the time. It
// fetches nothing and writes nothing. The CLI (scripts/stocks/passport.mjs) and, later, the agent read it.
//
// ⚠ FACTS, NOT ADVICE. There is no score, no "buy" and no "safe" here. Every passport carries
// `not_trading_signal: true`, and every gap is named in `notes` rather than filled.
//
// ⚠ RIGHTS COME FROM THE PROSPECTUS, NOT FROM THE CONTRACT. The passport says who issued the token and points at the
// issuer; it never states what a holder is entitled to.

import { symbolLabel, nameLabel, UNTRUSTED_TEXT_NOTE } from './untrusted-text.mjs'
import { usEquitySession } from './market-session.mjs'
import { marketBlock, alertabilityOf, liveOf } from './market-block.mjs'
import { resemblance } from './impostor.mjs'
import { mintedOf, mintedBasisOf, midMoved, pausedOf } from './registries.mjs'
import { assetClassOf } from './issuers.mjs'
import { noteOf as transfersNote, issuerPauseNoteOf } from './b20.mjs'
import { oraclesBlock } from './chainlink.mjs'

// A reference older than this is "held": the issuer is not updating it right now.
// ── Pool depth (owner, 26.11) ─────────────────────────────────────────────────────────────────────────────────────────
// How much money sits in the deepest pool the recorder found, and a plain flag when that is little. It answers "could I
// get out near this price", which a holder can check on chain today, where the issuer's reserves cannot be checked by us.
// ⚠ IT IS THE POOL'S SIZE, NOT A QUOTE. liquidity_usd is both sides of the pool as the aggregator or the chain reports
//   it, counted no deeper than twice its dollar side (peg.mjs MAX_DEPTH_PER_DOLLAR_SIDE: a pool of the stock token alone
//   is not deep, methodology review, 07.12); what a given trade would cost is simulate_buy's question (docs/simulate-buy-tz.md), not this field's.
// ⚠ THIN IS A FACT, NOT ADVICE: below THIN_LIQUIDITY_USD a trade of a few thousand dollars moves the price by several
//   percent in a constant-product pool (a trade of x moves it by about 2x / depth). The words stay factual (TZ §7 of the
//   agent test applies here too: no "safe", no "avoid").

/** Below this, the deepest pool is called thin. A constant we choose, not a measurement. */
export const THIN_LIQUIDITY_USD = 50_000
/** What liquidity_usd is, said in every answer that carries it. */
export const LIQUIDITY_BASIS = 'the deepest pool we found that pairs this token with a dollar or ETH token: both sides of the pool, in US dollars, as the aggregator or the chain reports it at the last reading, counted no deeper than twice its dollar side (its stablecoin or ETH)'

/** The pool-depth block of a reading's pools, or null when nothing was read. */
export function liquidityOf (pools) {
  if (!pools || typeof pools !== 'object') return null
  const top = Array.isArray(pools.top) ? pools.top : []
  const depths = top.map((p) => (typeof p?.liquidity_usd === 'number' && Number.isFinite(p.liquidity_usd) ? p.liquidity_usd : null)).filter((x) => x != null)
  const deepest = depths.length ? Math.max(...depths) : null
  return {
    deepest_pool_usd: deepest,
    // No pool deep enough to price the token at all (MIN_POOL_LIQUIDITY_USD) is the thinnest case of all.
    thin: deepest == null || deepest < THIN_LIQUIDITY_USD,
    thin_below_usd: THIN_LIQUIDITY_USD,
    basis: LIQUIDITY_BASIS,
  }
}

export const REFERENCE_HELD_S = 3600
// While the exchange is open the issuer's reference should move; one older than this, against an on-chain price read
// minutes ago, compares two different moments and is named.
export const REFERENCE_LAG_OPEN_S = 1800
/**
 * Whether the issuer's price is too old to rely on: the one line the passport's notes and the largest-gaps board share.
 * An unknown age is not "held" here: it has a reason of its own (reference_age_unknown). The board, which has one boolean,
 * counts it as too old (cross-chain.mjs overview).
 * @param {number|null|undefined} ageS @param {string|null|undefined} session usEquitySession's own
 */
export const referenceHeld = (ageS, session) => ageS != null && ageS > (session === 'regular' ? REFERENCE_LAG_OPEN_S : REFERENCE_HELD_S)
// How often the recorder reads (deployment/systemd/stp-peg.timer): "latest" is at most this old when it runs.
export const RECORDER_CADENCE_S = 900
// The recorder runs every 15 minutes; a latest reading older than two runs means it has stopped, and what the passport
// shows is history, not now.
export const READING_STALE_S = 1800
export const DEFAULT_WINDOW_H = 72
// The most a public answer shows: the site and MCP passport (PUBLIC_HOURS in apps/stocks-web.mjs) and the matrix cells
// built to equal it (evm/core/stocks/cross-chain.mjs). One number, so the same value never differs by route.
export const PUBLIC_WINDOW_H = 24
export const NOTE_CODES = Object.freeze([
  'not_in_registry', 'no_readings', 'no_reference', 'reference_held_market_closed', 'reference_held_market_open',
  'trading_halted', 'paused', 'no_dex_price', 'pools_capped', 'multiplier_change_pending', 'calendar_unknown',
  'reference_spread_wide', 'reading_stale', 'not_minted', 'sources_disagree', 'pools_disagree', 'pool_price_implausible',
  'transfers_restricted', 'transfers_paused', 'pool_inactive', 'issuer_paused', 'sequencer_not_up', 'pool_frozen',
  'pause_not_reported',
])
/**
 * `pool_inactive`: the deepest pool's price has stood still for at least POOL_INACTIVE_S of readings, and its trading
 * over 24 hours is under POOL_INACTIVE_VOLUME_USD (or unknown). Its premium is real chain state, not a market: it moves
 * only with the issuer's reference (peg audit, 05.12). A note, not a refusal: the premium stays.
 */
export const POOL_INACTIVE_S = 3600
export const POOL_INACTIVE_VOLUME_USD = 1000
/** Whether a reading's deepest pool price stood still since the reading before: the window's flag, else the two rows. */
function stillAt (rows, i) {
  const r = rows[i]
  if (typeof r.dex_still === 'boolean') return r.dex_still
  const prev = i > 0 ? rows[i - 1] : null
  return Boolean(prev && r.dex_price_usd > 0 && prev.dex_price_usd === r.dex_price_usd && prev.dex_pool === r.dex_pool)
}
/** Since when the latest reading's deepest pool price has stood still, as ms, or null when it moved at the latest one. */
export function dexStillSince (rows) {
  let i = rows.length - 1
  if (i < 1 || !stillAt(rows, i)) return null
  while (i > 0 && stillAt(rows, i)) i--
  return Date.parse(rows[i].observed_at)
}
// The refusals that mean no DEX price was found; the others (no_reference, reference_spread_wide, sources_disagree,
// pools_disagree, implausible_vs_reference) have a DEX price and lack a usable reference, or a price the sources or the
// token's other pools agree on, or a price that can be this token's at all, and get their own note.
const NO_DEX_PRICE = new Set(['pairs_unavailable', 'no_pairs', 'no_eligible_pool'])

/**
 * The reference a passport shows, and simulate_buy and check_before_buy measure the premium against: the fresher of the
 * recorder's last reading and the issuer's list as the caller read it now (the site re-reads it every few minutes; the
 * recorder reads it once, at the start of a run every 15 minutes). The reading's reference alone was up to a run old,
 * and older still when the run was long (methodology review, 07.12).
 *
 * - A reference with its own update time (Coinbase's NAV): the later of the two.
 * - A Robinhood bid/ask mid, whose list time is only when Robinhood's server answered: the reading's, aged from when its
 *   mid last moved (the recorder tracks that), while the list's mid has not moved past REFERENCE_MOVE_MIN from it. Once
 *   it has, the list's quote, aged from the reading's quote time: the mid moved after that, so it is at most that old.
 *   An upper bound, never a fresh-looking held price. Only a list quote from after the recorder asked for the reading's
 *   is newer at all; an older one leaves the reading's. The newer list's `halted` stands either way.
 * - No reading in the window: the list's, as before (a Robinhood mid's age is then unknown, not seconds).
 * - The list without a price, or of another kind than the reading's: the reading's. Two kinds are never mixed.
 *
 * @returns {{ ref: object|null, age_s: number|null, read_from: 'reading'|'issuer_list'|null }}
 */
export function currentReference (latest, rec, now) {
  const priced = (r) => Boolean(r && r.price_usd > 0)
  const ageOf = (r) => (r && r.updated_at && Number.isFinite(Date.parse(r.updated_at)) ? Math.max(0, Math.round((now - Date.parse(r.updated_at)) / 1000)) : (r?.age_s ?? null))
  const a = latest ? latest.reference || null : null, b = rec ? rec.reference || null : null
  const list = (r, age) => ({ ref: r, age_s: age, read_from: r ? 'issuer_list' : null })
  const reading = { ref: a, age_s: ageOf(a), read_from: a ? 'reading' : null }
  if (!latest) return list(b, b && b.kind === 'token_bid_ask_mid' ? null : ageOf(b))
  if (!priced(b) || (a && a.kind !== b.kind)) return reading
  if (!priced(a)) return list(b, b.kind === 'token_bid_ask_mid' ? null : ageOf(b))
  if (b.kind === 'token_bid_ask_mid') {
    // Only a list quote from after the recorder asked for the reading's says anything newer (outside review, 07.12: a
    // list read before that, with another mid, would have been dated as if newer than it is).
    const q = Date.parse(a.quoted_at), tb = Date.parse(b.quoted_at ?? b.updated_at)
    if (!(Number.isFinite(q) && Number.isFinite(tb) && tb >= q)) return reading
    // A halt is a state now, and a halt holds the mid still: the newer list's word on it stands whatever the mid did.
    const held = typeof b.halted === 'boolean' ? { ...reading, ref: { ...a, halted: b.halted } } : reading
    if (!midMoved(a.price_usd, b.price_usd)) return held
    const bound = new Date(q).toISOString()
    return list({ ...b, updated_at: bound }, ageOf({ updated_at: bound }))
  }
  const ta = Date.parse(a.updated_at), tb = Date.parse(b.updated_at)
  return Number.isFinite(tb) && (!Number.isFinite(ta) || tb > ta) ? list(b, ageOf(b)) : reading
}

const quantile = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : null)
function stats (xs) {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  if (!s.length) return { n: 0, median: null, p10: null, p90: null, min: null, max: null }
  return { n: s.length, median: quantile(s, 0.5), p10: quantile(s, 0.1), p90: quantile(s, 0.9), min: s[0], max: s[s.length - 1] }
}
export function premiumAt (rows, iso) {
  const t = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(t)) return null
  const r = rows.find((x) => Date.parse(x.observed_at) >= t && x.premium != null)
  // Only a reading close to the reference's own time is "of the same moment": within two recorder runs. A reference that
  // moved before the window began has no such reading, and the answer is null, not the oldest reading we hold.
  if (!r || Date.parse(r.observed_at) - t > 2 * RECORDER_CADENCE_S * 1000) return null
  return { observed_at: r.observed_at, premium: r.premium, lag_s: Math.round((Date.parse(r.observed_at) - t) / 1000) }
}
const SESSION_GROUP = Object.freeze({ regular: 'regular', pre: 'extended', post: 'extended', closed: 'closed', unknown: 'unknown' })

/**
 * @param {object} p
 * @param {string} p.address
 * @param {number} p.chainId
 * @param {object[]} p.registry   issuer records for this chain
 * @param {object[]} [p.readings] stock-peg rows for this address
 * @param {{symbol?: string, name?: string}} [p.identity]  what our dataset knows of the token
 * @param {number} p.now
 * @param {number} [p.windowH]
 * @param {object|null} [p.transfers]  the token's B20 transfer rules (evm/core/stocks/b20.mjs transfersOf), Base only;
 *   null elsewhere. It adds a note and `latest.transfers`, and never touches in_registry, issuer or resembles.
 * @param {object|null} [p.oracles]  Base only: { reading, mono }, the B20 reader's oracle reading (apps/b20-reader.mjs),
 *   made into `oracles` (evm/core/stocks/chainlink.mjs oraclesBlock) against this passport's reference. null elsewhere.
 */
export function buildPassport ({ address, chainId, registry, readings = [], identity = {}, now, windowH = DEFAULT_WINDOW_H, transfers = null, oracles = null }) {
  const addr = String(address || '').toLowerCase()
  const rec = (registry || []).find((r) => r.address === addr) || null
  const notes = []
  const session = usEquitySession(now)
  if (session.session === 'unknown') notes.push('calendar_unknown')
  const base = {
    address: addr, chain_id: chainId, generated_at: new Date(now).toISOString(), not_trading_signal: true,
    market_now: { session: session.session, reason: session.reason, holiday: session.holiday, early_close: session.early_close },
    // Spec C: the session in the words every answer with a price carries; a listed passport dates it by its reference.
    market: marketBlock(now, { session }),
  }

  if (!rec) {
    notes.push('not_in_registry')
    return { ...base, in_registry: false, issuer: null, asset_class: null, resembles: resemblance({ address: addr, ...identity }, registry),
      // ⚠ The creator's own text: shown as a label (one line, cut), never as written. resemblance() above reads the full text.
      untrusted_text: UNTRUSTED_TEXT_NOTE, identity: { symbol: symbolLabel(identity.symbol), name: nameLabel(identity.name) }, latest: null, series: null, notes }
  }

  // Coinbase lists many tokens before any is minted on Base: no supply, no NAV, no pool, and the recorder skips them.
  // That is one fact, said once, not three gaps.
  const minted = rec.supplied !== false
  if (!minted) notes.push('not_minted')
  const own = (readings || []).filter((r) => r && r.token_address === addr).sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at))
  // ⚠ NO PRICE OLDER THAN THE WINDOW. A passport shows windowH hours of readings (24 in public), `latest` included: when the
  //   recorder has stopped for longer, the last reading it left is not shown; the passport says reading_stale instead.
  const from = now - windowH * 3600e3
  const last = own.length ? own[own.length - 1] : null
  const latest = last && Date.parse(last.observed_at) >= from ? last : null
  // The fresher of the last reading's reference and the issuer's list now (currentReference), with its age NOW. A reading
  // stores its age as of the reading, which a stopped recorder would leave looking fresh.
  const current = currentReference(latest, rec, now)
  const ref = current.ref, refAge = current.age_s
  if (!ref || !(ref.price_usd > 0)) notes.push('no_reference')
  else if (referenceHeld(refAge, session.session)) notes.push(session.session === 'regular' ? 'reference_held_market_open' : 'reference_held_market_closed')
  if (ref && ref.halted === true) notes.push('trading_halted')
  // The issuer's list now, by the one rule every reader uses (registries.mjs pausedOf): an issuer that publishes no pause,
  // or a pause that could not be read, is null, whatever a reading stored before (outside review, 15.12: a reading's
  // stored [] stood in for a live pause that could not be read, and read as "not paused").
  const pausedNow = pausedOf(rec)
  if (pausedNow?.length) notes.push('paused')
  // The issuer's list publishes no pause state (Ondo, Dinari: evm/core/stocks/registries.mjs): `issuer.paused` is null,
  // unknown, and said so; never read as "not paused".
  else if (!Array.isArray(pausedNow)) notes.push('pause_not_reported')
  if (!latest) { if (last) notes.push('reading_stale'); else if (minted) notes.push('no_readings') }
  else {
    if (now - Date.parse(latest.observed_at) > READING_STALE_S * 1000) notes.push('reading_stale')
    if (latest.premium == null && NO_DEX_PRICE.has(latest.premium_refused)) notes.push('no_dex_price')
    if (latest.premium_refused === 'reference_spread_wide') notes.push('reference_spread_wide')
    // The chain and an aggregator priced the deepest pool more than 2% apart: there is a price (the chain's) and no premium.
    if (latest.premium_refused === 'sources_disagree') notes.push('sources_disagree')
    // The deepest pool's price stands apart from the token's other pools, which agree among themselves: a misread pool,
    // not the market. Its price is in the answer; there is no premium.
    if (latest.premium_refused === 'pools_disagree') notes.push('pools_disagree')
    // The deepest pool we found prices this token so far from the issuer that the two cannot be the same thing: the
    // pool is not this token's (16.11). There is a price, it is in the answer, and it is not a premium.
    if (latest.premium_refused === 'implausible_vs_reference') notes.push('pool_price_implausible')
    if (latest.pools?.capped) notes.push('pools_capped')
  }
  // The issuer's own B20 rule on chain (docs/b20-transfers-tz.md §3): a fact beside the list, never a verdict.
  const tn = transfersNote(transfers)
  if (tn) notes.push(tn)
  // The issuer's pause of MINT or BURN on chain (isPaused(feature)): Coinbase pauses during a corporate action.
  const ipn = issuerPauseNoteOf(transfers)
  if (ipn) notes.push(ipn)
  const pending = latest ? latest.multiplier_pending : rec.multiplier_pending
  if (pending != null && pending !== (latest ? latest.multiplier : rec.multiplier)) notes.push('multiplier_change_pending')
  const referenceBlock = ref ? { kind: ref.kind, price_usd: ref.price_usd, updated_at: ref.updated_at, age_s: refAge, halted: ref.halted, bid: ref.bid ?? null, ask: ref.ask ?? null, spread: ref.spread ?? null, read_from: current.read_from } : null
  // Chainlink's feeds for this token and Base's sequencer (Base only), against this passport's reference.
  const oraclesOut = oracles ? oraclesBlock(oracles.reading ?? null, { token: addr, reference: referenceBlock, now, mono: oracles.mono ?? null }) : null
  if (oraclesOut && oraclesOut.sequencer.state !== 'up') notes.push('sequencer_not_up')
  // Last of the notes: the deepest pool has not traded for an hour of readings and hardly in a day.
  if (latest && latest.dex_price_usd > 0) {
    const since = dexStillSince(own.filter((r) => Date.parse(r.observed_at) >= from))
    const top = (latest.pools?.top || []).find((p) => p && p.pair_address === latest.dex_pool)
    const vol = top && Number.isFinite(top.volume_h24_usd) ? top.volume_h24_usd : null
    if (since != null && Date.parse(latest.observed_at) - since >= POOL_INACTIVE_S * 1000 && (vol == null || vol < POOL_INACTIVE_VOLUME_USD)) notes.push('pool_inactive')
  }
  // The recorder's own flag (evm/core/stocks/pool-still.mjs): the deepest pool's price has not moved for hours while the
  // issuer's reference did. Refused as pool_frozen when no live pool backs it; named either way, since the premium of a
  // frozen pool another pool agrees with is still that pool's price, not a trade.
  if (latest && (latest.premium_refused === 'pool_frozen' || (latest.pools?.top || []).some((p) => p && p.pair_address === latest.dex_pool && p.frozen === true))) notes.push('pool_frozen')

  const inWindow = own.filter((r) => Date.parse(r.observed_at) >= from)
  const bySession = {}
  for (const r of inWindow) {
    const g = SESSION_GROUP[usEquitySession(Date.parse(r.observed_at)).session]
    ;(bySession[g] ||= []).push(r.premium)
  }
  const series = {
    window_h: windowH,
    readings: inWindow.length,
    with_premium: inWindow.filter((r) => r.premium != null).length,
    first_at: inWindow[0]?.observed_at ?? null,
    premium_all: stats(inWindow.map((r) => r.premium)),
    premium_by_session: Object.fromEntries(Object.entries(bySession).map(([g, xs]) => [g, stats(xs)])),
  }

  const market = marketBlock(now, { session, referenceUpdatedAt: referenceBlock ? referenceBlock.updated_at : null })
  return {
    ...base,
    market,
    in_registry: true,
    resembles: null,
    // What the issuer issues (evm/core/stocks/issuers.mjs): 'stock' for every issuer read today.
    asset_class: assetClassOf(rec.issuer),
    issuer: {
      name: rec.issuer, symbol: rec.symbol, token_name: rec.name ?? null, isin: rec.isin, minted: mintedOf(rec), minted_basis: mintedBasisOf(rec),
      multiplier: latest ? latest.multiplier : rec.multiplier, multiplier_pending: pending ?? null,
      multiplier_pending_at: pending != null ? (rec.multiplier_pending_at ?? null) : null,
      paused: Array.isArray(pausedNow) ? pausedNow : null,
      rights: 'set by the issuer\'s prospectus, not by the token contract',
    },
    identity: { symbol: identity.symbol ?? rec.symbol, name: identity.name ?? rec.name ?? null },
    reference: referenceBlock,
    latest: latest ? {
      observed_at: latest.observed_at, dex_price_usd: latest.dex_price_usd, dex_pool: latest.dex_pool,
      premium: latest.premium, premium_refused: latest.premium_refused, dex_inside_quote: latest.dex_inside_quote ?? null,
      // Whether this gap may be an alarm now, and why not (Spec C addendum): after_hours, reference_frozen, stale_reading.
      ...alertabilityOf({ market, stale: notes.includes('reading_stale'), live: liveOf(market, referenceBlock && referenceBlock.updated_at ? (now - Date.parse(referenceBlock.updated_at)) / 1000 : null) }),
      // What the DEX price rests on (scripts/stocks/stock-peg.mjs priceEvidence): the pool read at a block, or evidence:
      // none. A row recorded before the chain was read has no field, and says none rather than nothing.
      price_evidence: latest.price_evidence ?? (latest.dex_price_usd != null ? { evidence: 'none' } : null),
      reference_evidence: latest.reference_evidence ?? 'issuer_api_not_reproducible',
      age_s: Math.round((now - Date.parse(latest.observed_at)) / 1000),
      cadence_s: RECORDER_CADENCE_S,
      // The premium as of the reference's own time: the first reading at or after the reference was last updated, so both
      // prices are of one moment. Null when that moment is outside the window or there is no reading since.
      // Dated from the reading's own reference: it describes the readings, and a newer list (currentReference) has no
      // reading after it yet, which would make it null whenever the list is ahead (outside review, 07.12).
      premium_at_reference_time: premiumAt(inWindow, latest.reference ? latest.reference.updated_at : null),
      pools: { seen: latest.pools.seen, eligible: latest.pools.eligible, capped: latest.pools.capped, top: latest.pools.top },
      liquidity: liquidityOf(latest.pools),
      transfers: transfers ?? null,
      // Where the issuer gives no price: another issuer's market quote for the same share, for orientation only. Never the
      // reference: no premium, note or rule reads it (evm/core/stocks/registries.mjs).
      market_quote: latest.market_quote ? { ...latest.market_quote, age_s: latest.market_quote.served_at ? Math.round((now - Date.parse(latest.market_quote.served_at)) / 1000) : null } : null,
    } : null,
    // The B20 rules on their own, whether or not there is a price reading (a token listed today has none yet); the same
    // object as latest.transfers when there is one.
    transfers: transfers ?? null,
    // Base only (null on Robinhood Chain): which Chainlink feed gives which price for this token, of what kind, per token
    // or per share, and how old; and whether Base's sequencer is up. Shown beside the reference; no verdict reads a feed.
    oracles: oraclesOut,
    series,
    notes,
  }
}
