// @ts-check
// apps/stocks-impostors-public.mjs: what of the look-alike list may be PUBLISHED, and what stays for subscribers
// (owner, 17.12: publish only how many were found, not whole lists; the last 2 weeks are enough; no Same deployer,
// no Bought by; "show all" leads to the subscription).
//
// ⚠ PUBLICATION SHRINKS, COLLECTION DOES NOT. Every field of every look-alike is still collected and kept (impostors.json,
//   the case archive, the buyers' counts). This module only decides what leaves the process to a reader without a key:
//     - the COUNTS stay public: look-alikes on the list, flagged this week, stocks imitated, the buyers' totals;
//     - a LIST of look-alikes (the report's table, /api/impostors, /denylist.json, the per-share page, a search) names
//       only those first seen in the last PUBLIC_WINDOW_DAYS days;
//     - per look-alike, no deployer field and no buyer field (HIDDEN_ITEM_FIELDS), in a list or in a case;
//     - a partner key (the planned $50 subscription) reaches back SUBSCRIBER_WINDOW_DAYS, never further: the full
//       history since collection began is kept by us and is not served to any key (owner, 17.12: three tiers).
// ⚠ AN ADDRESS ASKED ABOUT IS ALWAYS ANSWERED. /verify, check_before_buy and the passport still say a contract is a
//   look-alike whatever its age: that is the safety function, one address at a time, never a list.
// ⚠ ONE WINDOW FOR EVERY ROUTE. Each list that leaves apps/stocks-web.mjs goes through publicWindow() here, so a route
//   cannot keep an older look-alike or a hidden field that the others drop (apps/impostors-public.test.mjs walks them).
// Pure: items and a clock in, items out.

/** The days a public list reaches back: a look-alike first seen earlier is in the subscription, not in a public list. */
export const PUBLIC_WINDOW_DAYS = 14

/** The days a partner key reaches back (the subscription: a rolling window). Older is never served by the API. */
export const SUBSCRIBER_WINDOW_DAYS = 30

/** The contact for the subscription while there is no checkout (owner, 17.12). */
export const SUBSCRIPTION_CONTACT = 'hello@proofofstock.com'

/** The price asked, in US dollars a month (owner, 17.12). Nothing is billed yet: the page asks readers to write. */
export const SUBSCRIPTION_USD_MONTH = 50

/** What the subscription is to hold, in the words the page and the API use. Planned, not sold yet: said so wherever shown. */
export const SUBSCRIPTION_INCLUDES = Object.freeze([
  `every look-alike of the last ${SUBSCRIBER_WINDOW_DAYS} days, live, with every field`,
  'per look-alike: the same-deployer count and who bought it (wallets, the likely real ones, their dollars, by day)',
  'the dated case events of the same window',
  'a live feed and signed webhooks for the tickers you watch',
  'a weekly report',
])

/** One sentence for an answer that stops at the window: where the rest is. */
export const SUBSCRIBERS_ONLY = `Look-alikes first seen more than ${PUBLIC_WINDOW_DAYS} days ago, and per look-alike the same-deployer count and who bought it, are kept for the subscription (planned, $${SUBSCRIPTION_USD_MONTH} a month, the last ${SUBSCRIBER_WINDOW_DAYS} days in full): write to ${SUBSCRIPTION_CONTACT}. Any one address is still checked free at /verify.`

/** One sentence for a subscriber's answer that stops at its window. */
export const BEYOND_SUBSCRIPTION = `The subscription reaches back ${SUBSCRIBER_WINDOW_DAYS} days; older records are not served through the API. Any one address is still checked at /verify at any age.`

/**
 * The fields a published look-alike never carries without a key: the deployer (an address, or how many others share
 * it) and every count of who bought it (apps/stocks-impostor-buyers.mjs NOT_READ's fields).
 */
export const HIDDEN_ITEM_FIELDS = Object.freeze([
  'deployer', 'same_deployer_impostors', 'same_deployer',
  'buyers', 'buys', 'usd_spent', 'unpriced_buys', 'likely_real_buyers', 'likely_real_buys', 'likely_real_usd', 'likely_real_unpriced_buys',
  'left_out', 'rereading', 'first_buy_at', 'last_buy_at', 'buys_complete', 'pools', 'complete',
])
const HIDDEN = new Set(HIDDEN_ITEM_FIELDS)

/**
 * @typedef {{ address?: unknown, first_seen_at?: unknown, ticker?: unknown, registry_symbol?: unknown, [k: string]: unknown }} Item
 */

/** The earliest first-seen time a public list names, for a clock reading `now` (ms). */
export function windowFloor (/** @type {number} */ now) {
  return now - PUBLIC_WINDOW_DAYS * 86400e3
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
  return Number.isFinite(t) && t >= windowFloor(now)
}

/**
 * Whether a look-alike is inside a partner key's window: first seen in the last SUBSCRIBER_WINDOW_DAYS days.
 * @param {Item | null | undefined} item
 * @param {number} now
 * @returns {boolean}
 */
export function inSubscriberWindow (item, now) {
  const t = item && typeof item.first_seen_at === 'string' ? Date.parse(item.first_seen_at) : NaN
  return Number.isFinite(t) && t >= now - SUBSCRIBER_WINDOW_DAYS * 86400e3
}

/**
 * A look-alike as a public list carries it: every field but the hidden ones.
 * @template {Item} T
 * @param {T} item
 * @returns {Item}
 */
export function publicItem (item) {
  /** @type {Item} */
  const out = {}
  for (const [k, v] of Object.entries(item || {})) if (!HIDDEN.has(k)) out[k] = v
  return out
}

/**
 * The public list from a published one: inside the window, hidden fields dropped. With `subscriber`, the items of
 * the subscriber's window as they are.
 * @param {Item[] | null | undefined} items
 * @param {{ now: number, subscriber?: boolean }} o
 * @returns {Item[]}
 */
export function publicWindow (items, { now, subscriber = false }) {
  const xs = Array.isArray(items) ? items : []
  if (subscriber) return xs.filter((i) => inSubscriberWindow(i, now))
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
