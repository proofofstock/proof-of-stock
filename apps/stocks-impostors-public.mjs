// @ts-check
// apps/stocks-impostors-public.mjs: what of the look-alike list may be PUBLISHED, and what needs a key
// (owner, 17.12: publish only how many were found, not whole lists; the last 2 weeks are enough; no Same deployer,
// no Bought by; "show all" leads to the 30-day key, a pass and never a recurring plan: owner, 17.12, option 1).
//
// ⚠ PUBLICATION SHRINKS, COLLECTION DOES NOT. Every field of every look-alike is still collected and kept (impostors.json,
//   the case archive, the buyers' counts). This module only decides what leaves the process to a reader without a key:
//     - the COUNTS stay public: look-alikes on the list, flagged this week, stocks imitated, the buyers' totals;
//     - a LIST of look-alikes (the report's table, /api/impostors, /denylist.json, the per-share page, a search) names
//       only those first seen in the last PUBLIC_WINDOW_DAYS days;
//     - per look-alike, no deployer field and no buyer field (HIDDEN_ITEM_FIELDS), in a list or in a case;
//     - a partner key (the 30-day key, planned at 50 USDC) reaches back KEY_WINDOW_DAYS, never further: the full
//       history since collection began is kept by us and is not served to any key (owner, 17.12: three tiers).
// ⚠ AN ADDRESS ASKED ABOUT IS ALWAYS ANSWERED. /verify, check_before_buy and the passport still say a contract is a
//   look-alike whatever its age: that is the safety function, one address at a time, never a list.
// ⚠ ONE WINDOW FOR EVERY ROUTE. Each list that leaves apps/stocks-web.mjs goes through publicWindow() here, so a route
//   cannot keep an older look-alike or a hidden field that the others drop (apps/impostors-public.test.mjs walks them).
// Pure: items and a clock in, items out.

import { SOLD_UNITS_PER_MINUTE } from './partner-keys.mjs'

/** The days a public list reaches back: a look-alike first seen earlier needs a key, it is not in a public list. */
export const PUBLIC_WINDOW_DAYS = 14

/** The days a partner key reaches back (the 30-day key: a rolling window). Older is never served by the API. */
export const KEY_WINDOW_DAYS = 30

/** The contact for the 30-day key while it is not on sale (owner, 17.12). */
export const KEY_CONTACT = 'hello@proofofstock.com'

/** The price of a 30-day key, in USDC, one payment with no renewal (owner, 17.12, option 1). Not on sale yet: the page asks readers to write. */
export const KEY_PRICE_USDC = 50

/** What a 30-day key opens, in the words the page and the API use: today, and planned, said so wherever shown. */
export const KEY_INCLUDES = Object.freeze([
  `today, with a partner key: /denylist.json and the dated case events of the last ${KEY_WINDOW_DAYS} days`,
  'today, with a partner key: the signal feed without its delay, and signed webhooks for the tickers you watch',
  'not with the key: per look-alike, how many bought it and the same-deployer count; planned as a separate paid call per address (counts, never a wallet)',
])

/**
 * What a 30-day key is, in one sentence every text that names it uses (audit of #617: one credential, one name, where
 * it goes, what it is not). "30 days" is both how long it is valid and how far back it reaches.
 */
export const KEY_TERMS = keyTermsOf(null)

/**
 * The key's terms where the text is written once and served for a long time (the OpenAPI description, the reference
 * docs): true in either sale state, so it never says "planned" while the key is on sale, nor "on sale" before it is.
 */
export const KEY_TERMS_ANY_STATE = `A 30-day key is a partner key sent in the X-POS-Key header, valid for ${KEY_WINDOW_DAYS} days and reaching back ${KEY_WINDOW_DAYS} days, at ${SOLD_UNITS_PER_MINUTE} units a minute shared by every address it is used from, for ${KEY_PRICE_USDC} USDC as one x402 payment with no renewal; /pricing says whether it is on sale now, and while it is not, write to ${KEY_CONTACT}. A pass does not open older records; a partner key you already hold works the same.`

/**
 * KEY_TERMS for an answer that knows whether the key is on sale (#691 follow-up: /pricing's heading said "on sale" over a
 * body still saying "planned" and "until it is on sale"). On sale ({ usd }), the price it is sold at, with no "planned"
 * and no letter to write, and where to buy it (#703 review: an agent handed the 403's with_key learnt the price and
 * nowhere to pay it), marked as the test network when it is one; not on sale (null), KEY_TERMS as every other text says it.
 * @param {{ usd: number|string, path?: string, testnet?: boolean } | null} sale
 */
export function keyTermsOf (sale) {
  const head = `A 30-day key is a partner key sent in the X-POS-Key header, valid for ${KEY_WINDOW_DAYS} days and reaching back ${KEY_WINDOW_DAYS} days, at ${SOLD_UNITS_PER_MINUTE} units a minute shared by every address it is used from`
  return sale
    ? `${head}, and is ${sale.usd} USDC as one x402 payment with no renewal${sale.testnet ? ' (Base Sepolia test network, test USDC)' : ''}: buy it at ${sale.path || '/api/key30'} (or see /pricing); a pass does not open older records. A partner key you already hold works the same.`
    : `${head}, planned at ${KEY_PRICE_USDC} USDC as one x402 payment with no renewal; a pass does not open older records. Until it is on sale, write to ${KEY_CONTACT}; a partner key you already hold works the same.`
}

/** One sentence for an answer that stops at the window: where the rest is. */
export const KEY_ONLY = keyOnlyOf(null)

/**
 * KEY_ONLY with the key's terms as the sale stands (keyTermsOf): what /api/impostors, /denylist.json and the 403 of
 * the case archive say, each handed the server's own sale state (#703 review: no answer says "planned" while /pricing
 * says "on sale").
 * @param {{ usd: number|string } | null} sale
 */
export function keyOnlyOf (sale) {
  return `Look-alikes first seen more than ${PUBLIC_WINDOW_DAYS} days ago are not in the free lists; they need a 30-day key. ${keyTermsOf(sale)} Per look-alike, how many bought it and the same-deployer count are in no list, with or without a key. Any one address is still checked free at /verify, at any age, or up to 50 at once with /api/verify?chain=<chain>&addresses=<a,b,...>.`
}

/** One sentence for a key holder's answer that stops at its window. */
export const BEYOND_KEY = `This 30-day key (X-POS-Key) reaches back ${KEY_WINDOW_DAYS} days; older records are not served through the API to any key. Any one address is still checked at /verify at any age, or up to 50 at once with /api/verify?chain=<chain>&addresses=<a,b,...>.`

/**
 * The fields a published look-alike never carries without a key: the deployer (an address, or how many others share
 * it) and every count of who bought it (apps/stocks-impostor-buyers.mjs NOT_READ's fields).
 */
export const HIDDEN_ITEM_FIELDS = Object.freeze([
  'deployer', 'same_deployer_impostors', 'same_deployer',
  'buyers', 'buys', 'usd_spent', 'unpriced_buys', 'likely_real_buyers', 'likely_real_buys', 'likely_real_usd', 'likely_real_unpriced_buys',
  'left_out', 'rereading', 'first_buy_at', 'last_buy_at', 'buys_complete', 'pools', 'complete',
])

/**
 * The fields a public list may carry, and nothing else (audit of #588: an allowlist, so a field the collector adds later,
 * a deploy transaction or a first buyer, is never published by default). Every field of a real item is either here or
 * in HIDDEN_ITEM_FIELDS; apps/impostors-public.test.mjs fails on one that is in neither.
 */
export const PUBLIC_ITEM_FIELDS = Object.freeze(['address', 'symbol', 'name', 'kind', 'ticker', 'registry_symbol', 'registry_address', 'first_seen_at'])
const PUBLIC = new Set(PUBLIC_ITEM_FIELDS)

/** A clock before 2026 is a broken one: a floor computed from it would put every look-alike ever seen in the window. */
const EARLIEST_NOW = Date.UTC(2026, 0, 1)
/** A first-seen time this far ahead of the clock is a broken one too: it is never "recent" for weeks to come. */
const FUTURE_SKEW_MS = 86400e3
const sane = (/** @type {number} */ now) => { if (!(typeof now === 'number' && Number.isFinite(now) && now >= EARLIEST_NOW)) throw new Error('the public window needs a real clock'); return now }

/**
 * @typedef {{ address?: unknown, first_seen_at?: unknown, ticker?: unknown, registry_symbol?: unknown, [k: string]: unknown }} Item
 */

/** The earliest first-seen time a public list names, for a clock reading `now` (ms). */
export function windowFloor (/** @type {number} */ now) {
  return sane(now) - PUBLIC_WINDOW_DAYS * 86400e3
}

/**
 * Whether a look-alike may be named in a public list now: first seen inside the window. One with no readable
 * first-seen time is not (its age is unknown, so it is not shown as recent).
 * @param {Item | null | undefined} item
 * @param {number} now
 * @returns {boolean}
 */
export function inPublicWindow (item, now) {
  const t = item && typeof item.first_seen_at === 'string' ? Date.parse(item.first_seen_at) : NaN
  return Number.isFinite(t) && t >= windowFloor(now) && t <= now + FUTURE_SKEW_MS
}

/**
 * Whether a look-alike is inside a partner key's window: first seen in the last KEY_WINDOW_DAYS days.
 * @param {Item | null | undefined} item
 * @param {number} now
 * @returns {boolean}
 */
export function inKeyWindow (item, now) {
  const t = item && typeof item.first_seen_at === 'string' ? Date.parse(item.first_seen_at) : NaN
  return Number.isFinite(t) && t >= sane(now) - KEY_WINDOW_DAYS * 86400e3 && t <= now + FUTURE_SKEW_MS
}

/**
 * A look-alike as a public list carries it: the allowed fields only (PUBLIC_ITEM_FIELDS), never a hidden one.
 * @template {Item} T
 * @param {T} item
 * @returns {Item}
 */
export function publicItem (item) {
  /** @type {Item} */
  const out = {}
  for (const [k, v] of Object.entries(item || {})) if (PUBLIC.has(k)) out[k] = v
  return out
}

/**
 * The public list from a published one: inside the window, hidden fields dropped. With `keyed`, the items of
 * a key's window, hidden fields dropped too: no list carries them, with or without a key (audit of #617).
 * @param {Item[] | null | undefined} items
 * @param {{ now: number, keyed?: boolean }} o
 * @returns {Item[]}
 */
export function publicWindow (items, { now, keyed = false }) {
  const xs = Array.isArray(items) ? items : []
  if (keyed) return xs.filter((i) => inKeyWindow(i, now)).map(publicItem)
  return xs.filter((i) => inPublicWindow(i, now)).map(publicItem)
}

/**
 * What the figures are counted from: per look-alike, the stock it imitates and when it was first seen, and nothing
 * else (no address), so a page handed it cannot print the full list by mistake.
 * @param {Item[] | null | undefined} items
 * @returns {{ ticker: string | null, imitates: string | null, first_seen_at: string | null }[]}
 */
export function tallyOf (items) {
  return (Array.isArray(items) ? items : []).map((i) => ({
    ticker: typeof i?.ticker === 'string' ? i.ticker : null,
    imitates: typeof i?.registry_symbol === 'string' ? i.registry_symbol : (typeof i?.imitates === 'string' ? i.imitates : null),
    first_seen_at: typeof i?.first_seen_at === 'string' ? i.first_seen_at : null,
  }))
}
