// @ts-check
// apps/server-5xx-reasons.mjs: why the server answered a 5xx, from a closed list, so the day file and /stats can say it
// (the status line showed "20 5xx answers today" and nobody could tell why: no access log, no log line).
//
// The answer is tagged where the 5xx is made (tag5xx on the response, or on the { status, body } result a route sends
// later), and the timing hook (apps/stocks-web.mjs, res.once('finish')) reads it back with reasonOfFinished. A 5xx
// nobody tagged is `other`, so a site that was missed still shows up, as a problem. A tag is our own word: anything that
// is not on the list below is `other` too, so nothing a caller sends ever becomes a key of the day file.
//
// The reasons:
//   registry_not_loaded  the issuer's list was never read by this process: no verdict (deliberate)
//   registry_stale       the list was read, but not lately enough to decide on (or it was read again mid-answer)
//   held:<reason>        the record is on the list but held, with the hold's own reason (deliberate); `held` alone
//                        when the reason is not one of HELD_REASONS. factory_check_unavailable is not one: it is the
//                        factory mirror's chain read failing, so it is counted `upstream`
//   restarting           the process is stopping for a deploy and refused a payment it would not see through (deliberate)
//   upstream             a dependency failed or its outcome is unknown (a node, the factory mirror's read, the payment
//                        facilitator)
//   busy                 load shedding: the quote source or the node answers of the minute are used up
//   timeout              simulate_buy's hard deadline: past every part's own deadline, so something no part covers
//                        hung, our own code included. A fault, never by design
//   unhandled            an exception: the route catch's 500, or a non-public throw a route caught and answered 503
//   other                any other 5xx, or one nobody tagged
import { TRUST_REASONS } from '../evm/core/stocks/verify.mjs'
import { OWN_SENTENCE_REASONS } from '../evm/core/stocks/listing-hold.mjs'

/** A hold reason that is a failed chain read, not a decision: counted `upstream` (heldReason). */
const READ_FAILED_HOLD = 'factory_check_unavailable'
/**
 * The reasons a held record can carry and be counted under: the list locks' (verify.mjs trustOf) and the holds'
 * (listing-hold.mjs), but READ_FAILED_HOLD, which is upstream. Closed.
 */
export const HELD_REASONS = Object.freeze([...new Set([...TRUST_REASONS, ...OWN_SENTENCE_REASONS])].filter((r) => r !== READ_FAILED_HOLD))
/** The base reasons, in the order they are shown. */
export const S5XX_REASONS = Object.freeze(/** @type {const} */ (['registry_not_loaded', 'registry_stale', 'held', 'restarting', 'upstream', 'busy', 'timeout', 'unhandled', 'other']))
/**
 * @typedef {typeof S5XX_REASONS[number]} BaseReason
 * @typedef {BaseReason | `held:${string}`} S5xxReason  a held reason is always one of HELD_REASONS (isReason checks it)
 */

/** Whether a value is one of the reasons: a base word, or held:<one of HELD_REASONS>. @param {unknown} v @returns {v is S5xxReason} */
export function isReason (v) {
  if (typeof v !== 'string') return false
  if (/** @type {readonly string[]} */ (S5XX_REASONS).includes(v)) return true
  return v.startsWith('held:') && HELD_REASONS.includes(v.slice(5))
}
/** A value as a reason: itself when it is one, else `other`. @param {unknown} v @returns {S5xxReason} */
export const asReason = (v) => (isReason(v) ? v : 'other')
/** The base word of a reason: `held` for any held:<reason>. @param {S5xxReason} r @returns {BaseReason} */
export const baseOf = (r) => (r.startsWith('held:') ? 'held' : /** @type {BaseReason} */ (r))
/**
 * A hold's reason as a 5xx reason: held:<reason> when it is on the closed list, `upstream` for the factory mirror's
 * failed read, else `held`.
 * @param {unknown} reason @returns {S5xxReason}
 */
export function heldReason (reason) {
  if (reason === READ_FAILED_HOLD) return 'upstream'
  const r = typeof reason === 'string' ? 'held:' + reason : ''
  return isReason(r) ? r : 'held'
}

const TAG = Symbol('pos.s5xx_reason')
/**
 * Tag a response, or a { status, body } result to be sent later, with why it is a 5xx. Not enumerable, so it never
 * goes into a JSON body or a spread copy. A word off the list is `other`. A later tag replaces an earlier one: a route
 * that tagged its answer and then threw is counted by the catch's `unhandled`. Gives back what it was handed.
 * @template {object|null|undefined} T
 * @param {T} target @param {unknown} reason @returns {T}
 */
export function tag5xx (target, reason) {
  if (target && typeof target === 'object') Object.defineProperty(target, TAG, { value: asReason(reason), enumerable: false, configurable: true, writable: true })
  return target
}
/** The tag of a response or a result, or null when it has none. @param {unknown} target @returns {S5xxReason|null} */
export function taggedReason (target) {
  if (!target || typeof target !== 'object') return null
  const v = /** @type {any} */ (target)[TAG]
  return v === undefined ? null : asReason(v)
}
/**
 * Carry the tag of one object over to another (a result to the response that sends it, or to a result built from
 * it). Nothing is set when `from` has no tag. Gives back `to`.
 * @template {object|null|undefined} T
 * @param {unknown} from @param {T} to @returns {T}
 */
export function carry5xx (from, to) {
  const r = taggedReason(from)
  return r ? tag5xx(to, r) : to
}
/**
 * Why a finished response is a 5xx: its tag, or `other` when nobody tagged it. Null for an answer below 500.
 * @param {{ statusCode?: number }} res @returns {S5xxReason|null}
 */
export function reasonOfFinished (res) {
  const st = Number(res && res.statusCode)
  if (!(st >= 500)) return null
  return taggedReason(res) ?? 'other'
}
/**
 * The reason of a verify `unavailable` answer (evm/core/stocks/verify.mjs verifyToken): our own body, never a caller's.
 * `registry_unavailable` is the list not loaded or not fresh (which, from `loaded`); any other reason is a hold.
 * @param {any} body @param {boolean} loaded  whether this process holds a read of the list at all
 * @returns {S5xxReason}
 */
export function verifyRefusalReason (body, loaded) {
  const reason = body && typeof body === 'object' ? body.reason : null
  if (reason === 'registry_unavailable') return loaded ? 'registry_stale' : 'registry_not_loaded'
  if (typeof reason === 'string' && reason) return heldReason(reason)
  return 'other'
}
/**
 * The reason of a throw a route caught around the ticker search (resolveTokenArg) and answered 503: the list's reason
 * (`unread()`, not loaded or stale) only for our own `public` error, which says the list could not be read; any other
 * throw (a TypeError, a bug) is `unhandled`, never hidden among the designed refusals (outside review of #751).
 * @param {unknown} e @param {() => unknown} unread @returns {S5xxReason}
 */
export function caughtReason (e, unread) {
  return e && typeof e === 'object' && /** @type {any} */ (e).public === true ? asReason(unread()) : 'unhandled'
}
/**
 * The reason of a refused payment (apps/stocks-web.mjs purchaseOrUnknown's result): `restarting` for a stop under way,
 * `upstream` for an outcome the facilitator left unknown, null for anything else (left untagged).
 * @param {any} r @returns {S5xxReason|null}
 */
export function payFailReason (r) {
  if (!r || typeof r !== 'object') return null
  if (r.restarting === true) return 'restarting'
  if (r.pending === true || r.code === 'payment_unknown') return 'upstream'
  return null
}
// ── Judging a day's 5xx answers, for the /stats status line ─────────────────────────────────────────────────────────
/** The reasons that are the system working as designed: no verdict from a list it cannot trust right now. */
export const DELIBERATE = Object.freeze(/** @type {const} */ (['registry_not_loaded', 'registry_stale', 'held', 'restarting']))
/** The reasons that are someone else's trouble or our load shedding: the caller is told to ask again. */
export const EXTERNAL = Object.freeze(/** @type {const} */ (['upstream', 'busy']))
/** The reasons that are a fault whatever their count. */
export const FAULTS = Object.freeze(/** @type {const} */ (['timeout', 'unhandled', 'other']))
/** The share of a route's requests the designed refusals may reach before they are a problem. */
export const REFUSAL_SHARE = 0.01
/** ...and the count they must reach as well: on a quiet day two refusals of a hundred requests are no outage. */
export const REFUSAL_MIN = 5

/**
 * @typedef {{ group: string, n: number, s5xx: number, by: Record<string, number> }} Route5xx
 * @typedef {{ level: 'bad'|'warn'|null, routes: (Route5xx & { level: 'bad'|'warn'|null })[], s5xx: number, deliberate: number, external: number }} Judged
 */

/**
 * Judge a day's 5xx answers, route group by route group. THE RULE (owner's ask, 23.12):
 *   - `unhandled`, `timeout` or `other`: any count is a problem, red. A crash, a hang, or a 5xx nobody can explain, is
 *     never by design.
 *   - the designed refusals (registry_not_loaded, registry_stale, held:*, restarting): the system working as designed, so no problem
 *     on their own, unless they are many: above REFUSAL_SHARE of that route's requests and at least REFUSAL_MIN of them,
 *     then red. A list stale for long is caught by the same share: every verdict request is refused while it lasts.
 *   - `upstream` and `busy`: the same share rule, amber: the caller is told to ask again, and the cause is outside the
 *     code (an aggregator, a node, the minute's budget).
 * The day's level is the worst route's.
 * @param {Route5xx[]} routes @returns {Judged}
 */
export function judge5xx (routes) {
  let s5xx = 0, deliberate = 0, external = 0
  /** @type {'bad'|'warn'|null} */
  let level = null
  const out = routes.map((r) => {
    const by = r.by || {}
    /** @param {readonly string[]} words */
    const sum = (words) => Object.entries(by).reduce((s, [k, v]) => s + (words.includes(baseOf(asReason(k))) ? v : 0), 0)
    const d = sum(DELIBERATE), e = sum(EXTERNAL), f = sum(FAULTS)
    const many = (/** @type {number} */ c) => c >= REFUSAL_MIN && c > REFUSAL_SHARE * r.n
    /** @type {'bad'|'warn'|null} */
    const lv = f > 0 || many(d) ? 'bad' : many(e) ? 'warn' : null
    s5xx += r.s5xx; deliberate += d; external += e
    if (lv === 'bad' || (lv === 'warn' && level !== 'bad')) level = lv
    return { ...r, level: lv }
  })
  return { level, routes: out, s5xx, deliberate, external }
}

/** A route group as the status line names it: /verify for page/verify, simulate for api/simulate. @param {string} g */
export const routeLabel = (g) => (g.startsWith('page/') ? '/' + g.slice(5) : g.startsWith('api/') ? g.slice(4) : g)
/** "registry_stale 12, held:newly_listed 3": the reasons of one route, most first. @param {Record<string, number>} by */
export const reasonsText = (by) => Object.entries(by).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([k, v]) => `${k} ${v}`).join(', ')
