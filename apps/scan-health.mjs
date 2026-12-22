// @ts-check
// apps/scan-health.mjs: price and health of one original holding on /scan (owner, 19.12: "price and health per
// original"). Pure: it reads the token's passport, the same answer /api/passport, the desk and simulate_buy read, and
// says for the holding:
//
//   value      what the wallet's amount is worth at the issuer's own price per token (Coinbase's NAV, Robinhood's quote)
//   pool_vs_issuer how far the deepest pool's price is above or below that issuer price per token, the passport's latest
//              reading. NOT a premium to the share: it measures the pool against the issuer's own price, and says so
//   reserve    the issuer's last reserve report or attestation date, where one is published machine-readable
//   status     a pause, a trading halt and a multiplier change (a split, or a dividend paid in tokens) the passport knows
//
// ⚠ NO NUMBER WITHOUT ITS SOURCE AND TIME. Every value carries `source` and `at`. A value we cannot give is null with a
//   `why` from a closed list (HEALTH_WHY), never 0: a 0 would read as "worthless" or "exactly at the issuer's price".
// ⚠ THE PASSPORT'S FRESHNESS RULE, NOT A NEW ONE. An issuer price the passport calls held while the market is open
//   (reference_held_market_open: older than evm/core/stocks/passport.mjs REFERENCE_LAG_OPEN_S) gives no value and no
//   premium; a reading the passport calls stale (reading_stale) gives no premium. A price held while the market is
//   closed (reference_held_market_closed) gives no value either, since it cannot say "not halted"; a halt it reports is
//   still said, with its time (outside review, 22.12, round 9).
// ⚠ THE WALLET IS NOT HERE. Only the token, its amount and its passport: nothing in this answer names the wallet.
// ⚠ THE PASSPORT'S OWN WORDS. Every note and refusal read here is one evm/core/stocks/passport.mjs and the price recorder
//   emit; apps/scan-health.test.mjs builds real passports with buildPassport and holds each one to its reason.

import { RECORDER_CADENCE_S } from '../evm/core/stocks/passport.mjs'
import { FUTURE_SKEW_S } from '../evm/core/stocks/chainlink.mjs'

/** Base: the one chain whose token contracts we read a pause from (evm/core/stocks/b20.mjs). */
const BASE_CHAIN_ID = 8453
/** The US market sessions a passport names (evm/core/stocks/market-session.mjs). */
const SESSIONS = Object.freeze(['pre', 'regular', 'post', 'closed', 'unknown'])

/** Why a value is not given: a closed list, each with the words the page shows. */
export const HEALTH_WHY = Object.freeze(/** @type {const} */ ({
  passport_unavailable: 'the token\'s passport could not be read just now',
  scan_out_of_time: 'the scan ran out of time before this token\'s passport was read',
  scan_health_cap: 'this scan already read as many passports as one scan may, so this one was not read',
  judged_late: 'the token was confirmed on the issuer\'s list only at the scan\'s final check, after the passports were read',
  amount_unknown: 'the token did not say how many decimals it has, so the amount is not known',
  not_minted: 'the issuer has not minted this token yet',
  no_reference: 'the issuer gives no price for this token',
  reference_stale: 'the issuer\'s price has not moved for too long while the market is open',
  reference_future: 'the issuer\'s price is dated ahead of our clock, so it is not used',
  no_reading: 'no pool price has been read for this token',
  reading_stale: 'the last pool reading is too old',
  reading_future: 'the last pool reading is dated ahead of our clock, so it is not used',
  pool_inactive: 'the pool has barely traded lately, so its price is not compared',
  reference_age_unknown: 'the issuer\'s price has no age of its own we can check, so it is not used',
  chain_not_supported: 'no on-chain pause is read for this issuer\'s tokens',
  reference_closed: 'the issuer\'s price is held while the market is closed, so no value is given from it; a halt it reports is still said',
  no_dex_price: 'no pool deep enough to price it',
  reference_spread_wide: 'the issuer\'s bid and ask are too far apart to measure against',
  sources_disagree: 'two price sources for the pool disagree',
  pools_disagree: 'its pools disagree on the price',
  pool_price_implausible: 'the pool price is too far from the issuer\'s to be this token\'s',
  pool_frozen: 'the deepest pool has stopped trading',
  not_published: 'the issuer publishes no machine-readable reserve report',
  pause_not_reported: 'the issuer\'s list does not report pauses',
  time_unknown: 'it came with no time, so it is not shown',
  chain_not_read: 'the token contract\'s pause could not be read just now',
  restricted_not_read: 'the token\'s transfer rules were not read past its pause',
  chain_not_read_here: 'we do not read a pause from the token contract on this chain',
  halt_not_reported: 'the issuer\'s price feed does not say whether trading is halted',
  halt_not_current: 'the issuer\'s price feed is not current, so its halt flag is not used',
  split_not_reported: 'the issuer\'s list does not report pending splits',
  no_premium: 'the last pool reading gave no comparison with the issuer\'s price',
  no_reference_at_reading: 'the last pool reading had no issuer price to measure against',
}))
/** @typedef {keyof typeof HEALTH_WHY} HealthWhy */

/** What each reference kind is, in words, for `source`. */
const REFERENCE_WORDS = Object.freeze(/** @type {Record<string, string>} */ ({
  nav_total_return: 'net asset value per token, from the issuer\'s list',
  token_bid_ask_mid: 'middle of the issuer\'s bid and ask per token',
}))
const ISSUER_WORDS = Object.freeze(/** @type {Record<string, string>} */ ({ coinbase: 'Coinbase', robinhood: 'Robinhood', ondo: 'Ondo', dinari: 'Dinari' }))
/**
 * Each refusal the price recorder writes in a reading's premium_refused (scripts/stocks/stock-peg.mjs), and the `why` it
 * is here. One not on this list is said as no_premium, never as a cause it may not be.
 */
export const REFUSAL_WHY = Object.freeze(/** @type {Record<string, HealthWhy>} */ ({
  pairs_unavailable: 'no_dex_price', no_pairs: 'no_dex_price', no_eligible_pool: 'no_dex_price',
  no_reference: 'no_reference_at_reading',
  reference_spread_wide: 'reference_spread_wide', sources_disagree: 'sources_disagree', pools_disagree: 'pools_disagree',
  implausible_vs_reference: 'pool_price_implausible', pool_frozen: 'pool_frozen',
}))
/** An own key of a fixed table: a key like "constructor" is not one. @template T @param {Record<string, T>} t @param {unknown} k @returns {T|undefined} */
const own = (t, k) => (typeof k === 'string' && Object.hasOwn(t, k) ? t[k] : undefined)

/**
 * @typedef {object} HealthValue
 * @property {number|null} usd        the amount times the issuer price per token, in dollars; null with `why`
 * @property {number|null} price_usd  the issuer price per token it rests on
 * @property {string|null} source     what that price is and whose
 * @property {string|null} at         when the issuer last set that price (ISO)
 * @property {number|null} age_s      how old it was when the scan ran
 * @property {boolean|null} market_open whether the US market was in its regular session then
 * @property {string|null} market_session the US market session then: regular, pre, post, closed or unknown
 * @property {HealthWhy|null} why
 * @property {HealthLast|null} last  the issuer's last price while the market is closed (why reference_closed): the value
 *                                    a person can be shown beside "market closed", never `usd`, which stays null
 *
 * @typedef {object} HealthLast
 * @property {number} value_usd       the amount times that last price, in dollars
 * @property {number} price_usd       the issuer's last price per token
 * @property {'issuer_last'} price_source  always issuer_last: the price the issuer held when the market closed
 * @property {string} as_of           when the issuer set that price (ISO)
 *
 * @typedef {object} HealthPoolVsIssuer
 * @property {number|null} ratio      the pool price over the issuer price per token, minus one: 0.004 is 0.4% above; null
 *                                    with `why`. Against the issuer's price, never the share's: not a premium to the stock
 * @property {string|null} source
 * @property {string|null} pool       the pool it was read from
 * @property {string|null} at         when it was read (ISO)
 * @property {HealthWhy|null} why
 * @property {boolean|null} frozen   the passport says the deepest pool has stopped trading, whatever else stops the
 *                                    ratio (a closed market, a stale reading); null when no passport was read
 *
 * @typedef {object} HealthReserve
 * @property {string|null} attested_at
 * @property {string|null} source
 * @property {string|null} issuer     whose report it would be, for the words "none machine-readable from <issuer>"
 * @property {HealthWhy|null} why
 *
 * @typedef {object} HealthStatus
 * @property {string[]|null} paused   features the issuer has paused, [] for none, null when the list does not report it
 * @property {HealthWhy|null} paused_why
 * @property {boolean|null} halted    the issuer reports trading in the share halted; false only when its feed says not;
 *                                    null, with halted_why, when it does not say or the passport was not read
 * @property {HealthWhy|null} halted_why
 * @property {string|null} halted_source the price feed the halt is read from, when it is current
 * @property {string|null} halted_at  that feed's own time (ISO), never the list's
 * @property {HealthWhy|null} split_why why multiplier_pending null is not "no pending split": split_not_reported
 * @property {boolean|null} paused_on_chain the issuer has paused minting or burning on chain (Base); false only from a
 *                                    current contract read that says so; null, with chain_why, when it was not read
 * @property {boolean|null} transfers_paused the token's own transfer rule is paused (Base); false and null as above
 * @property {boolean|null} transfers_restricted the token's transfer rules refuse an ordinary wallet or a venue (Base);
 *                                    false only from a current read that found them open; null otherwise
 * @property {HealthWhy|null} restricted_why why transfers_restricted is null: chain_not_read, chain_not_read_here,
 *                                    restricted_not_read (a read that stopped at a pause) or passport_unavailable
 * @property {HealthWhy|null} chain_why why either on-chain pause is null: chain_not_read, chain_not_read_here (a chain
 *                                    whose contracts we read no pause from), or passport_unavailable
 * @property {number|null} multiplier how many shares one token stands for now
 * @property {number|null} multiplier_pending the multiplier the issuer has announced next (a split or a dividend), or null
 * @property {string|null} multiplier_pending_at when it takes effect, if the issuer says
 * @property {string|null} source     the issuer's list: halted, paused and multiplier come from it
 * @property {string|null} at         when the issuer list was read (ISO)
 * @property {HealthChain|null} chain the token contract's own read, for paused_on_chain and transfers_paused: its own
 *                                    source, block and time, never the list's; null when the passport carries no read
 *
 * @property {HealthEarlier|null} chain_earlier a pause an older contract read saw and no current read confirms: a
 *                                    warning with that read's time, never a current true
 *
 * @typedef {object} HealthEarlier
 * @property {boolean} transfers_paused
 * @property {boolean} paused_on_chain
 * @property {boolean} transfers_restricted
 * @property {string|null} at         when that older read was made (ISO), null when not known
 *
 * @typedef {object} HealthChain
 * @property {string} source
 * @property {number|null} block
 * @property {string|null} at         when the contract was read (ISO)
 *
 * @typedef {object} HoldingHealth
 * @property {HealthValue} value
 * @property {HealthPoolVsIssuer} pool_vs_issuer
 * @property {HealthReserve} reserve
 * @property {HealthStatus} status
 */

/** A dollar figure in cents; one above 0 and under a cent is kept as it is. @param {number} x */
const cents = (x) => (x > 0 && x < 0.01 ? x : Math.round(x * 100) / 100)
/** @param {unknown} x @returns {x is number} */
const num = (x) => typeof x === 'number' && Number.isFinite(x)
/** @param {unknown} x @returns {string|null} */
const iso = (x) => (typeof x === 'string' && Number.isFinite(Date.parse(x)) ? new Date(Date.parse(x)).toISOString() : null)

/**
 * The amount as a number of tokens, from the raw balance and decimals. Null when decimals are unknown.
 * @param {bigint} raw
 * @param {number|null} decimals
 * @returns {number|null}
 */
export function tokensOf (raw, decimals) {
  if (typeof raw !== 'bigint' || raw < 0n || !Number.isInteger(decimals) || decimals === null || decimals < 0 || decimals > 36) return null
  const base = 10n ** BigInt(decimals)
  // Whole and fraction apart: the whole tokens are exact up to 2^53, and the fraction adds what a float can hold.
  return Number(raw / base) + Number(raw % base) / Number(base)
}

/** The oldest issuer price given as the last price while the market is closed: four days, a holiday weekend and a bit. */
export const LAST_MAX_AGE_S = 4 * 86400

/**
 * The health of one original holding, from its passport.
 * @param {any} passport   the passport body (apps/stocks-web.mjs passportOf, status 200), or null when it was not read
 * @param {{ raw: bigint, decimals: number|null, now: number, outOfTime?: boolean, skip?: HealthWhy|null }} o   outOfTime: the scan's deadline passed before this passport was asked; skip: the passport was not asked, and why
 * @returns {HoldingHealth}
 */
export function holdingHealth (passport, { raw, decimals, now, outOfTime = false, skip = null }) {
  /** @param {HealthWhy} why @returns {HoldingHealth} */
  const none = (why) => ({
    value: { usd: null, price_usd: null, source: null, at: null, age_s: null, market_open: null, market_session: null, why, last: null },
    pool_vs_issuer: { ratio: null, source: null, pool: null, at: null, why, frozen: null },
    reserve: { attested_at: null, source: null, issuer: null, why },
    status: { paused: null, paused_why: why, halted: null, halted_why: why, halted_source: null, halted_at: null, split_why: why, paused_on_chain: null, transfers_paused: null, transfers_restricted: null, restricted_why: why, chain_why: why, chain_earlier: null, multiplier: null, multiplier_pending: null, multiplier_pending_at: null, source: null, at: null, chain: null },
  })
  // The scan's time ran out before this passport was asked: not checked, said so, never a passport that failed.
  if (outOfTime) return none('scan_out_of_time')
  if (skip) return none(skip)
  if (!passport || typeof passport !== 'object' || passport.in_registry !== true) return none('passport_unavailable')
  /** @type {string[]} */
  const notes = Array.isArray(passport.notes) ? passport.notes : []
  const has = (/** @type {string} */ n) => notes.includes(n)
  const ref = passport.reference && typeof passport.reference === 'object' ? passport.reference : null
  const iss = passport.issuer && typeof passport.issuer === 'object' ? passport.issuer : {}
  // The issuer's own word when it is not one of ours (a new co-issuer): a plain short name, never a table's own key.
  const issuerName = own(ISSUER_WORDS, iss.name) || (typeof iss.name === 'string' && /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,31}$/.test(iss.name) && !(iss.name in Object.prototype) ? iss.name : 'the issuer')
  const marketOpen = passport.market_now && typeof passport.market_now === 'object' ? passport.market_now.session === 'regular' : null
  // The session by name, so a value is never labelled "market closed" in pre-market or after hours (round 11).
  const session = passport.market_now && typeof passport.market_now === 'object' && SESSIONS.includes(passport.market_now.session) ? passport.market_now.session : null
  // When the issuer list was read: the passport's own time less the list's age then, not the scan's clock.
  const builtAt = iso(passport.generated_at)
  const listAt = builtAt && num(passport.registry_age_s) ? new Date(Date.parse(builtAt) - passport.registry_age_s * 1000).toISOString() : null

  // ---- value ----
  const price = ref && num(ref.price_usd) && ref.price_usd > 0 ? ref.price_usd : null
  const refAt = ref ? iso(ref.updated_at) : null
  const tokens = tokensOf(raw, decimals)
  // ⚠ A feed dated more than FUTURE_SKEW_S (the feed skew chainlink.mjs allows) ahead of now is a clock we do not trust:
  //   not current for ANY use, value, price per token, pool comparison and halt alike (outside review, 21.12, round 6).
  const refFuture = refAt != null && Date.parse(refAt) - now > FUTURE_SKEW_S * 1000
  // ⚠ THE PASSPORT'S OWN AGE, NOT updated_at ALONE. currentReference gives age_s null when it cannot date the price (a
  //   Robinhood bid/ask mid with no reading in the window): updated_at is then only when the server answered.
  //   check_before_buy calls that reference_age_unknown; so does this: no value, no age, no "not halted" (round 11).
  /** @type {HealthWhy|null} */
  const refWhy = has('not_minted') ? 'not_minted' : price == null ? 'no_reference' : has('reference_held_market_open') ? 'reference_stale' : has('reference_held_market_closed') ? 'reference_closed' : !refAt ? 'time_unknown' : refFuture ? 'reference_future' : !num(ref.age_s) ? 'reference_age_unknown' : null
  const valueWhy = refWhy ?? (tokens == null ? 'amount_unknown' : null)
  /** @type {HealthValue} */
  const value = {
    // In cents, no float dust; under a cent it stays as it is, so a dust holding is never $0.00.
    usd: valueWhy || price == null || tokens == null ? null : cents(tokens * price),
    price_usd: refWhy ? null : price,
    // ⚠ A refused price carries no age: an age of 0 would read as fresh (a future-dated feed clamps to 0). A price
    //   dated ahead of our clock carries no source or time either; a held one keeps them, since its time is what
    //   says how old it is (outside review, 22.12, round 8).
    source: price != null && !refFuture && refWhy !== 'reference_age_unknown' ? `${issuerName}: ${own(REFERENCE_WORDS, ref.kind) || 'price per token, from the issuer\'s list'}` : null,
    // A price with no age of its own: its updated_at is only when the server answered, so no time is said (follow-up).
    at: refFuture || refWhy === 'reference_age_unknown' ? null : refAt,
    age_s: refAt && !refWhy ? Math.max(0, Math.round((now - Date.parse(refAt)) / 1000)) : null,
    market_open: marketOpen,
    market_session: session,
    why: valueWhy,
    // ⚠ THE LAST PRICE, NAMED AS THAT (owner, 22.12: a dollar figure on every original). While the market is closed the
    //   issuer holds its price, so `usd` stays null (it cannot say "not halted"), and the last price is given apart, as
    //   issuer_last with its own time: a dated, priced, current-clock feed and a known amount only. Never for a price held
    //   while the market is open (reference_stale), one dated ahead of our clock, one with no time, or one older than
    //   LAST_MAX_AGE_S (the longest closed stretch is a holiday weekend; an older price is a feed that stopped).
    last: refWhy === 'reference_closed' && price != null && refAt != null && !refFuture && tokens != null && now - Date.parse(refAt) <= LAST_MAX_AGE_S * 1000
      ? { value_usd: cents(tokens * price), price_usd: price, price_source: 'issuer_last', as_of: refAt }
      : null,
  }

  // ---- the pool against the issuer's price (not a premium to the share) ----
  const latest = passport.latest && typeof passport.latest === 'object' ? passport.latest : null
  /** @type {HealthWhy|null} */
  let premWhy = null
  if (refWhy) premWhy = refWhy
  else if (!latest) premWhy = has('reading_stale') ? 'reading_stale' : 'no_reading'
  // The reading's own time is judged before anything it says: one with no time, or dated ahead of our clock, is not
  // used, and says so, never a refusal reason it carries (outside review, 21.12 round 7; 22.12 round 8).
  else if (!iso(latest.observed_at)) premWhy = 'time_unknown'
  else if (Date.parse(latest.observed_at) - now > FUTURE_SKEW_S * 1000) premWhy = 'reading_future'
  else if (has('reading_stale')) premWhy = 'reading_stale'
  // The passport's own word on the pool beats a number beside it: a frozen or idle pool gives no ratio (round 9).
  else if (has('pool_frozen')) premWhy = 'pool_frozen'
  else if (has('pool_inactive')) premWhy = 'pool_inactive'
  else if (!num(latest.premium)) premWhy = own(REFUSAL_WHY, latest.premium_refused) || 'no_premium'
  /** @type {HealthPoolVsIssuer} */
  const poolVsIssuer = {
    ratio: premWhy ? null : latest.premium,
    // A reading dated ahead of our clock carries no source or time, as for the issuer's price (round 9).
    source: latest && premWhy !== 'reading_future' ? `the deepest pool's price against the issuer's price per token, read every ${RECORDER_CADENCE_S / 60} minutes` : null,
    pool: latest && premWhy !== 'reading_future' && typeof latest.dex_pool === 'string' ? latest.dex_pool : null,
    at: latest && premWhy !== 'reading_future' ? iso(latest.observed_at) : null,
    why: premWhy,
    // A finding for a holder who wants to sell, said even when a closed market or a stale reading gives no ratio.
    frozen: has('pool_frozen'),
  }

  // ---- reserve ----
  // No issuer on the chains /scan reads publishes a machine-readable reserve report today (Coinbase and Robinhood publish
  // none; Ondo's are documents; xStocks, which has one, is on no chain /scan reads): said so by name, never left blank and
  // never drawn as a missing check. A date comes here only once a reader of it exists and the passport carries it.
  /** @type {HealthReserve} */
  const reserve = { attested_at: null, source: null, issuer: issuerName, why: 'not_published' }

  // ---- status ----
  const paused = Array.isArray(iss.paused) ? iss.paused.map(String) : null
  // The on-chain pauses come from the token contract (evm/core/stocks/b20.mjs), read at its own block and time: they are
  // said with that read, never with the list's time, which can be older than the pause.
  const tr = passport.transfers && typeof passport.transfers === 'object' ? passport.transfers : null
  /** @type {HealthChain|null} */
  const chain = tr ? { source: 'the token contract, read from Base', block: Number.isInteger(tr.block) ? tr.block : null, at: iso(tr.checked_at) } : null
  // ⚠ FAIL CLOSED. A pause is true or false only from a CURRENT contract read (b20.mjs transfersOf: current, and
  //   pause.chain / pause.issuer_paused set only then). No read, a failed, stale or disputed one: null with chain_why,
  //   "not checked" on the page, never false and never "not paused" (outside review, 21.12).
  // ⚠ A PAUSE NOTE IS NOT A CURRENT READ. A note the passport carries with no current read to confirm it is an older
  //   observation: it stays a warning (the safe direction), carried apart in `chain_earlier` with that read's own time
  //   and said as "not re-read", while the field itself stays null (outside review, 21.12, round 3).
  const cur = tr != null && tr.current === true && tr.pause && typeof tr.pause === 'object' ? tr.pause : null
  // ⚠ FALSE ONLY FROM A READ WHOSE STATE IS KNOWN. A current read that came out with state unknown (undecodable,
  //   policy_missing, read_failed: b20.mjs transfersOf) can still carry false pause bits; check_before_buy treats it as
  //   unread, and so does this: a pause it says true is kept (the warning direction), false is not (round 10).
  const known = cur != null && tr != null && (tr.state === 'open' || tr.state === 'paused' || tr.state === 'restricted')
  /** @param {unknown} v @returns {boolean|null} */
  const pauseOf = (v) => (v === true ? true : known && v === false ? false : null)
  const transfersPaused = cur ? pauseOf(cur.chain) : null
  // ⚠ RESTRICTED IS A FINDING. A current read whose rules refuse an ordinary wallet or a venue (b20.mjs state
  //   restricted, note transfers_restricted) is said, never hidden behind "no pause"; false only from a current read whose
  //   state is open; null otherwise (outside review, 22.12, round 9).
  //   It comes from the current read's own state (restricted: true, open: false); a note with no current read is an
  //   older observation, carried in chain_earlier with that read's time like a pause, never a current refusal.
  const transfersRestricted = known ? (tr.state === 'restricted' ? true : tr.state === 'open' ? false : null) : null
  const pausedOnChain = cur ? pauseOf(cur.issuer_paused) : null
  // ⚠ Only a field with NO current read takes an earlier note. A current read answering true or false is the newest
  //   word on it; a note beside it is that same read, never "seen earlier" (outside review, 22.12, round 8).
  const earlierTransfers = has('transfers_paused') && transfersPaused === null
  const earlierRestricted = has('transfers_restricted') && transfersRestricted === null
  const earlierIssuer = has('issuer_paused') && pausedOnChain === null
  /** @type {HealthEarlier|null} */
  const chainEarlier = earlierTransfers || earlierIssuer || earlierRestricted ? { transfers_paused: earlierTransfers, paused_on_chain: earlierIssuer, transfers_restricted: earlierRestricted, at: tr ? iso(tr.checked_at) : null } : null
  // ⚠ The halt comes from the issuer's price feed, said with THAT feed's time, never the list's. A feed that is not
  //   current (held past the passport's rule, or with no time) gives no halt: null with halt_not_current (outside
  //   review, 21.12, round 4). A current feed: true when it says so, false only when it says not, null otherwise.
  //   A feed time more than FUTURE_SKEW_S (the feed skew chainlink.mjs allows) ahead of now is a clock we do not trust:
  //   not current either (round 5).
  // Current means usable: priced, dated by its own age, neither held nor ahead (refWhy null). Only such a feed says
  //   "not halted"; no price beside "no halt reported" (round 11).
  const feedCurrent = ref != null && refWhy === null
  // ⚠ A price held while the market is closed gives no value (reference_closed) and so no "halt not checked" beside a
  //   dollar figure; a halt it reports is still said, with that feed's time, the warning direction only (round 9).
  const saysHalted = has('trading_halted') || (ref != null && ref.halted === true)
  // ⚠ A REPORTED HALT IS ALWAYS SAID (the warning direction), whatever is wrong with the feed: held, undated, unpriced,
  //   not minted or dated ahead. "Not halted" comes only from a priced, current feed. The halt's time is given only
  //   when the feed is dated by its own age and not ahead; otherwise it is null (follow-up review of #683).
  const halted = saysHalted ? true : feedCurrent && ref.halted === false ? false : null
  const haltDated = ref != null && refAt != null && !refFuture && num(ref.age_s)
  /** @type {HealthWhy|null} */
  const haltedWhy = halted !== null ? null : ref == null ? 'halt_not_reported' : !feedCurrent ? 'halt_not_current' : 'halt_not_reported'
  // ⚠ A pending split is "none" only when THIS token's own record said none in the list's own words (registries.mjs
  //   multiplier_pending_none: Robinhood's ''): an issuer's name proves nothing; a missing field, a 0 or anything else is
  //   split_not_reported (outside review, 21.12, rounds 4 to 6).
  const pendingNow = has('multiplier_change_pending') && num(iss.multiplier_pending) ? iss.multiplier_pending : null
  /** @type {HealthWhy|null} */
  const splitWhy = pendingNow != null || (iss.multiplier_pending_none === true && iss.multiplier_pending == null) ? null : 'split_not_reported'
  // No contract read at all on Base: Coinbase's tokens are B20 contracts, read for their pauses (a gap now is
  //   chain_not_read); another issuer's (Dinari, Ondo...) never is, said as such, never as "could not be read just now"
  //   (round 11). Never clear either way.
  const ownIssuer = iss.name === 'coinbase'
  /** @type {HealthWhy|null} */
  const chainWhy = transfersPaused !== null && pausedOnChain !== null ? null : tr ? 'chain_not_read' : passport.chain_id !== BASE_CHAIN_ID ? 'chain_not_read_here' : ownIssuer ? 'chain_not_read' : 'chain_not_supported'
  // transfers_restricted null always says why: the read's own reason, or, on a read that stopped at a pause, that the
  // rules for an ordinary wallet and the venues were not read past it (round 10).
  /** @type {HealthWhy|null} */
  const restrictedWhy = transfersRestricted !== null ? null : chainWhy ?? (known ? 'restricted_not_read' : 'chain_not_read')
  /** @type {HealthStatus} */
  const status = {
    paused,
    paused_why: paused ? null : 'pause_not_reported',
    halted,
    halted_why: haltedWhy,
    halted_source: feedCurrent || halted === true ? `${issuerName}'s price feed` : null,
    // The feed's own time only when its age is known; a time that is only when the server answered is not said.
    halted_at: (feedCurrent || halted === true) && haltDated ? refAt : null,
    paused_on_chain: pausedOnChain,
    transfers_paused: transfersPaused,
    transfers_restricted: transfersRestricted,
    restricted_why: restrictedWhy,
    chain_why: chainWhy,
    chain_earlier: chainEarlier,
    multiplier: num(iss.multiplier) ? iss.multiplier : null,
    multiplier_pending: pendingNow,
    split_why: splitWhy,
    multiplier_pending_at: has('multiplier_change_pending') ? iso(iss.multiplier_pending_at) : null,
    source: `${issuerName}'s own list`,
    at: listAt,
    chain,
  }
  return { value, pool_vs_issuer: poolVsIssuer, reserve, status }
}
