// @ts-check
// apps/impostor-digest-words.mjs: how the weekly Impostor Report says its figures, in one place for the digest script
// (scripts/outreach/impostor-digest.mjs, the post and the cards) and the site's digest pages
// (apps/stocks-impostor-digest.mjs): a figure reads the same in the post and on the page that archives it.

export const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'])
/** The chains the digest knows, by their names. */
export const CHAIN_LABEL = Object.freeze(/** @type {Record<string, string>} */ ({ base: 'Base', robinhood: 'Robinhood Chain' }))

/**
 * A lower bound kept to two figures, rounded DOWN, since it is said as "at least" or "X+": a count that moves by a few
 * as buyers are reclassified still holds on the day it is read (8,764 → 8,700).
 */
export function floor2 (/** @type {number} */ x) {
  if (!Number.isFinite(x) || x < 0) throw new RangeError(`not an amount from 0: ${x}`)
  if (x < 100) return Math.floor(x)
  const step = 10 ** (Math.floor(Math.log10(x)) - 1)
  return Math.floor(x / step) * step
}
/** "$2.5B", "$3.3M", "$840K", "$9.4K", "$950": two figures, rounded DOWN, since every one is said as a lower bound ("$X+"). */
export function usd (/** @type {number} */ x) {
  const v = floor2(x)
  const short = (/** @type {number} */ k) => String(Math.round(v / k * 10) / 10)
  if (v >= 1e9) return '$' + short(1e9) + 'B'
  if (v >= 1e6) return '$' + short(1e6) + 'M'
  if (v >= 1e3) return '$' + short(1e3) + 'K'
  return '$' + v
}
/** "8,764". */
export const count = (/** @type {number} */ x) => x.toLocaleString('en-US')
/** "Dec 22" from "2026-12-22". */
export const dayWords = (/** @type {string} */ d) => { const t = new Date(d + 'T00:00:00Z'); return `${MONTHS[t.getUTCMonth()]} ${t.getUTCDate()}` }
/** "13:05 UTC" on the issue's day, "Dec 21 23:40 UTC" before it. */
export function asOfWords (/** @type {string} */ at, /** @type {string} */ date) {
  const t = new Date(at)
  const hm = `${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')} UTC`
  return t.toISOString().slice(0, 10) === date ? hm : `${dayWords(t.toISOString().slice(0, 10))} ${hm}`
}
/** The oldest of some times (ISO strings), or null. */
export const oldestTime = (/** @type {unknown[]} */ xs) => /** @type {string[]} */ (xs.filter((x) => typeof x === 'string' && Number.isFinite(Date.parse(x)))).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null
