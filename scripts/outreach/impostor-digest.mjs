// @ts-check
// scripts/outreach/impostor-digest.mjs: the weekly Impostor Report digest (17.12, owner: "1: the impostor report as the
// main magnet, via a weekly digest plus cards"). It DRAFTS, it never posts: the owner approves each issue.
//
//   node scripts/outreach/impostor-digest.mjs [--origin https://proofofstock.com] [--out <folder>] [--date YYYY-MM-DD [--force]] [--replace]
//   node scripts/outreach/impostor-digest.mjs --publish YYYY-MM-DD [--out <folder>] [--to <site folder>] [--replace]
//     after the owner approved an issue: its summary and X card to the site's digest folder (STP_IMPOSTOR_DIGEST_DIR),
//     from which /impostors/digest renders it. Publishing is a file appearing; the site computes nothing.
//
// It writes, into <out>/<date>/ (--out, else POS_DIGEST_OUT, else ~/pos-impostor-digest; always outside the repository):
//   post-en.md                the post, in English only (owner, 18.12: no Russian on POS)
//   card-x.png                1200 × 675, the X card
//   card-square.png           1080 × 1080, the square card (Telegram, Instagram, LinkedIn)
//   summary.json              the figures this issue was built from, with their time: the next issue's "since last week"
//
// ⚠ EVERY FIGURE IS READ AT BUILD TIME from the live site, never written here: /api/impostors (the chains' totals and
//   the 7-day count) and /impostors (the most copied stocks, from the page's own share text). The issue is stamped with
//   the day it was built, and the post and the cards say the time of the oldest data in it ("as of"). No figure of a run
//   is kept in git: the drafts live outside.
// ⚠ NEVER A LOOK-ALIKE'S OWN TEXT. Its symbol and name are its creator's (evm/core/stocks/untrusted-text.mjs): this script
//   reads only our own fields (counts, dollars) and the issuers' tickers our page names.
// ⚠ A chain whose list could not be read is named, and its figures are left out; with no chain read there is no issue.
//   Every chain the site serves is expected (CHAINS): one the answer leaves out is a chain not read, and so is one whose
//   list is older than MAX_LIST_AGE_MS when the issue is built (outside audit, 17.12).
// ⚠ FAIL CLOSED (review, 22.12). A field the answer lacks never reads as "yes" or as a figure: a missing distinct flag is
//   "not distinct", a missing count refuses the build. A figure that is not a whole number from 0, or a week larger than
//   the list, refuses the build too: a contradictory answer is a broken site, not a post.
// ⚠ A WALLET IS NEVER COUNTED TWICE. The site counts buyers per chain; a wallet on both chains would be two. So the
//   buyers of an issue are the largest chain's, a lower bound ("at least"), never the sum; and only where the chain says
//   its count is of distinct wallets (buyers_distinct, likely_real_distinct: true). Otherwise no buyer count is said,
//   only dollars, which add up. Wallets from one chain beside dollars from all reads high per buyer; both are lower bounds.
// ⚠ ONE DAY, TODAY'S. --date only names today's UTC day; another day needs --force, and a forced issue is never the base
//   of the next "since" (review, 22.12: today's figures under last month's date).
// ⚠ AN ISSUE IS WRITTEN WHOLE OR NOT AT ALL. Everything is drawn into a folder of its own and moved into place last; an
//   issue already there is never overwritten unless --replace says so.
//
// The cards are drawn by a headless Chrome or Edge (CHROME=/path to choose), in the site's own fonts.

import { NO_OS_PASSWORD_PROBE } from '../../apps/demo-browser-launch.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { issueOf, isIssueDay, isCardBody } from '../../apps/stocks-impostor-digest.mjs'
import { floor2, usd, asOfWords, count as countWords, dayWords, oldestTime, CHAIN_LABEL as LABELS, MONTHS as MONTH_NAMES } from '../../apps/impostor-digest-words.mjs'
import { chainsFor } from '../../evm/core/stocks/chains.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const WEB = path.join(ROOT, 'apps', 'stocks-web')
export const DEFAULT_OUT = process.env.POS_DIGEST_OUT || path.join(os.homedir(), 'pos-impostor-digest')
export const DEFAULT_ORIGIN = 'https://proofofstock.com'
const CHAIN_LABEL = LABELS
/** The chains the site serves: each is expected in every answer, and no other is counted. */
// impostors: the digest reports new look-alikes, so the chains with a look-alike list.
export const CHAINS = chainsFor('impostors')

/**
 * One chain as /api/impostors gives it; only these fields are read.
 * `published` is the count after the issuer gate, the number the /impostors page shows; `listed` (the list file's own
 * count, which may still hold a token its issuer has listed since) is never read. The week's count is new_last_7_days,
 * from every chain read, or there is no issue: the old 7-day window (window_days, in_window) is no longer read, as no
 * site answers without the new field. scripts/outreach/impostor-digest-contract.test.mjs pins each name against the route itself:
 * an issue printed "n/a" for the week when only the old names were read (22.12).
 * `bought` is a chain's totals, or `{ fewer_than, note, as_of }` when 1 or 2 look-alikes were bought (no figure is
 * published then, so none is said for the issue), or null before the buyers' count first ran.
 * @typedef {{ [other: string]: unknown, generated_at?: string, published?: number, new_last_7_days?: number, window_days?: number, in_window?: number, error?: string,
 *   bought?: { [other: string]: unknown, buyers?: number, buyers_distinct?: boolean, likely_real_buyers?: number | null, likely_real_usd?: number, likely_real_distinct?: boolean, likely_real_pending?: number, reading_history?: number, fewer_than?: number, as_of?: string | null } | null }} ChainAnswer
 */
/**
 * The figures of one issue.
 * @typedef {object} Digest
 * @property {string} date            the day it was built, YYYY-MM-DD (UTC)
 * @property {string} [builtAt]       when it was built (ISO)
 * @property {boolean} [forced]       built with --force under another day: never the base of a "since"
 * @property {string} [origin]        the site it was read from
 * @property {string | null} generatedAt  the oldest generated_at of the lists read: an issue is as old as its oldest list
 * @property {string | null} [boughtAsOf]  the oldest time of the buyers' counts read; null when none is said
 * @property {string | null} [boughtLeftOut]  why no buyer figure is said, when one could have been (stale, few, pending)
 * @property {string[]} read          chains whose list was read
 * @property {string[]} unread        chains whose list was not
 * @property {string[]} [ignored]     chains the answer gives beyond CHAINS: named on stderr, never counted
 * @property {number} listed          look-alikes published on the chains read (after the issuer gate)
 * @property {number | null} week     first flagged in the last 7 days; null only in an issue built before 22.12
 * @property {number | null} buyers   wallets that bought one, on the chain with the most (a lower bound, never a sum)
 * @property {boolean} buyersDistinct false: some chain does not say its buyers are distinct wallets; then no buyer count
 * @property {string} [buyersMethod]  how buyers were counted (BUYERS_METHOD); an issue without it summed chains
 * @property {number | null} realBuyers  likely real buyers (no creator, bot or round trip), the largest chain's
 * @property {number | null} realUsd  what the likely real buyers paid, USD
 * @property {number | null} [readingHistory]  look-alikes whose purchase history is still being read back; null: unknown
 * @property {string[]} top           the most copied stocks, as cashtags, from the page's own share text
 */

/** A count as the site writes one: a whole number from 0. */
const count = (/** @type {unknown} */ x) => (Number.isSafeInteger(x) && /** @type {number} */ (x) >= 0 ? /** @type {number} */ (x) : null)
/** Dollars: a finite amount from 0. */
const dollars = (/** @type {unknown} */ x) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null)
/** A field given but not as a count or dollars: the answer is broken, and no issue is built from it. */
const bad = (/** @type {unknown} */ x, /** @type {(x: unknown) => number | null} */ f) => x !== undefined && x !== null && f(x) === null
/** Is a time within the age an issue allows, judged against the real build time? A time ahead of it (a fast clock) is not. */
const freshAt = (/** @type {unknown} */ at, /** @type {number} */ builtAt) => { const t = Date.parse(String(at)); return Number.isFinite(t) && t <= builtAt + 60e3 && builtAt - t <= MAX_LIST_AGE_MS }
const oldest = oldestTime

/**
 * The figures from /api/impostors's answer and the most copied stocks. Throws when the answer contradicts itself.
 * @param {{ chains?: Record<string, ChainAnswer> }} api
 * @param {string[]} top
 * @param {number} now          the issue's day
 * @param {{ builtAt?: number, chains?: readonly string[] }} [o]  builtAt: the real time of the build, against which
 *   each chain's list age is judged (MAX_LIST_AGE_MS); chains: the chains expected
 * @returns {Digest}
 */
export function digestOf (api, top, now, { builtAt = Date.now(), chains: expected = CHAINS } = {}) {
  const chains = api && api.chains ? api.chains : {}
  const read = expected.filter((c) => chains[c] && !chains[c].error && freshAt(chains[c].generated_at, builtAt))
  const unread = expected.filter((c) => !read.includes(c))
  const ignored = Object.keys(chains).filter((c) => !expected.includes(c))
  // Fail closed: every chain read must give its published count, and every figure given must be one.
  for (const c of read) {
    const x = chains[c]
    if (count(x.published) === null) throw new Error(`${c}: the answer gives no published count (the field "published"); no issue from it`)
    for (const k of /** @type {const} */ (['new_last_7_days', 'in_window'])) if (bad(x[k], count)) throw new Error(`${c}: ${k} is not a whole number from 0: no issue from it`)
    const b = x.bought
    if (b) {
      for (const k of /** @type {const} */ (['buyers', 'likely_real_buyers', 'likely_real_pending', 'reading_history'])) if (bad(b[k], count)) throw new Error(`${c}: bought.${k} is not a whole number from 0: no issue from it`)
      if (bad(b.likely_real_usd, dollars)) throw new Error(`${c}: bought.likely_real_usd is not an amount from 0: no issue from it`)
      // Both distinct wallets, the likely real are a part of the buyers; summed per look-alike, they may be more.
      if (b.buyers_distinct === true && b.likely_real_distinct === true && count(b.buyers) != null && count(b.likely_real_buyers) != null && /** @type {number} */ (b.likely_real_buyers) > /** @type {number} */ (b.buyers)) throw new Error(`${c}: more likely real buyers than buyers: no issue from it`)
    }
  }
  const sum = (/** @type {(x: ChainAnswer) => number | null} */ f, cs = read) => { const xs = cs.map((c) => f(chains[c])); return xs.every((x) => x != null) && xs.length ? xs.reduce((s, x) => s + /** @type {number} */ (x), 0) : null }
  // Wallets per chain are not additive (one wallet on both chains is two): the largest chain's, a lower bound.
  const most = (/** @type {(x: ChainAnswer) => number | null} */ f) => { const xs = read.map((c) => f(chains[c])); return xs.every((x) => x != null) && xs.length ? Math.max(.../** @type {number[]} */ (xs)) : null }
  const listed = /** @type {number} */ (sum((x) => count(x.published)) ?? 0)
  // The week: new_last_7_days from every chain read, or no issue (never a partial sum, never another window).
  const week = sum((x) => count(x.new_last_7_days))
  if (read.length && week === null) throw new Error('a chain gives no new_last_7_days: no issue without the week')
  for (const c of read) { const w = count(chains[c].new_last_7_days); if (w != null && w > /** @type {number} */ (count(chains[c].published))) throw new Error(`${c}: more flagged this week than published: no issue from it`) }
  // The buyers' counts are written by a step of their own: as old as the lists at most, or no buyer figure is said.
  const bought = read.map((c) => chains[c].bought)
  const boughtUndated = bought.some((b) => b && !Number.isFinite(Date.parse(String(b.as_of))))
  const boughtStale = bought.some((b) => b && !freshAt(b.as_of, builtAt))
  const few = bought.some((b) => b && b.fewer_than !== undefined)
  const counted = !boughtStale && bought.every((b) => b && b.fewer_than === undefined)
  const distinct = counted && read.every((c) => chains[c].bought?.buyers_distinct === true)
  // The likely real count is distinct only when every look-alike shown has its second count (none read again): else the
  // site sums per look-alike, and a wallet in two of them is two (B1, review 22.12).
  const realDistinct = distinct && read.every((c) => chains[c].bought?.likely_real_distinct === true)
  const realUsd = counted ? sum((x) => dollars(x.bought && x.bought.likely_real_usd)) : null
  const realBuyers = realDistinct ? most((x) => count(x.bought && x.bought.likely_real_buyers)) : null
  return {
    date: new Date(now).toISOString().slice(0, 10),
    builtAt: new Date(builtAt).toISOString(),
    generatedAt: oldest(read.map((c) => chains[c].generated_at)),
    boughtAsOf: counted ? oldest(bought.map((b) => b && b.as_of)) : null,
    boughtLeftOut: boughtUndated ? 'a chain\'s buyers\' count has no time' : boughtStale ? 'the buyers\' counts are older than the list allows' : few ? 'a chain had 1 or 2 bought look-alikes, so its totals are not published' : !counted && read.length ? 'a chain has no buyers\' count yet' : realUsd != null && realBuyers == null ? 'a chain does not say its likely real buyers are distinct wallets' : null,
    read, unread, ignored,
    listed,
    week,
    buyers: distinct ? most((x) => count(x.bought && x.bought.buyers)) : null,
    buyersDistinct: distinct,
    buyersMethod: BUYERS_METHOD,
    realBuyers,
    realUsd: realUsd == null ? null : Math.floor(realUsd * 100) / 100,
    readingHistory: counted ? sum((x) => count(x.bought && x.bought.reading_history)) : null,
    top: [...new Set(top.filter((t) => TOP_RE.test(t)))].slice(0, 3),
  }
}
const TOP_RE = /^\$[A-Z0-9][A-Z0-9.-]{0,11}$/

/** The most copied stocks from the /impostors page: its share text, "Most copied: $GME $NVDA $AAPL." (our own words). */
export function topFromPage (/** @type {string} */ html) {
  // Only from the share button's own attribute: no text of a look-alike's creator, wherever it sits on the page, is read.
  const attr = /data-share-text="Impostor Report: [^"]*"/.exec(String(html))
  const m = attr ? /Most copied: ((?:\$[A-Z0-9][A-Z0-9.-]{0,11} ?){1,10})\./.exec(attr[0]) : null
  return m ? m[1].trim().split(/\s+/) : []
}
/** The page's own count of look-alikes, from the same share text ("Impostor Report: 1,234 contracts pose ..."); null without it. */
export function listedFromPage (/** @type {string} */ html) {
  const m = /data-share-text="Impostor Report: ([\d,]+) contracts pose /.exec(String(html))
  return m ? Number(m[1].replace(/,/g, '')) : null
}

/**
 * A list older than this is no week's news: no issue is drafted from it. The list and the buyers' counts are rebuilt
 * hourly (deployment/systemd/stp-impostors.timer); six hours is several runs missed, a broken timer, not a quiet week.
 */
export const MAX_LIST_AGE_MS = 6 * 3600e3
/** How `buyers` is counted: the largest chain's wallets. An issue counted otherwise (a sum) is no base for "+N". */
export const BUYERS_METHOD = 'largest-chain'

export { floor2, usd, asOfWords }
const n = countWords
const day = dayWords
/** The time an issue's figures are as of: the oldest of its lists and of the buyers' counts it says. */
const asOfOf = (/** @type {Digest} */ d) => oldest([d.generatedAt, d.boughtAsOf ?? null])

/**
 * The words of the post, with {placeholders} for the figures. English only: POS publishes no Russian (owner, 18.12).
 * @typedef {{ locale: string, months: string[], day: string, and: string,
 *   head: string, listed: string, week: string, paid: string, since: string, top: string, unread: string, cta: string }} Words
 */
/** @type {Words} */
export const EN = Object.freeze({
  locale: 'en-US', months: [...MONTH_NAMES], day: '{month} {d}', and: ' and ',
  // The time of the oldest data in the issue (S6, review 22.12), which also dates it: the week is the seven days before.
  head: 'Impostor Report as of {day}, {time}',
  // The owner's frame (17.12), in the words the token pages use (pos-search, #605): "authorized by the issuer" means on
  // the issuer's own published list; a look-alike is never on it.
  listed: '{listed} look-alike stock tokens on {where}{week}; none authorized.',
  // What is measured is when we first flagged it (first_seen_at in our data), not when it was made: the page's words.
  week: ', {week} flagged this week',
  // A lower bound: the buyers' history is read back only so far (impostor data audit, 17.12).
  // "N+": at least N, in the fewest characters, so the most copied still fit beside it.
  paid: '{buyers}+ likely real buyers paid {usd}+ for them.',
  since: 'Since {since}: +{dusd}, +{dbuyers} buyers.',
  top: 'Most copied: {top}',
  unread: '{chains}: not read, not counted.',
  cta: 'Buy what its issuer authorized: {link}',
})
const fill = (/** @type {string} */ t, /** @type {Record<string, string>} */ v) => t.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m))

/**
 * What changed since the last issue, in figures; null without one (the first issue) or for a figure either lacks.
 * @param {Digest} d @param {Digest | null} prev
 */
export function deltaOf (d, prev) {
  // Only between issues that read the same chains (a chain missing from either would read as a fall or a rise), from an
  // earlier day, and never from an issue forced under another day.
  if (!prev || !Array.isArray(prev.read) || [...prev.read].sort().join() !== [...d.read].sort().join() || !/^\d{4}-\d{2}-\d{2}$/.test(String(prev.date)) || !(prev.date < d.date) || prev.forced === true) return null
  const diff = (/** @type {number | null | undefined} */ a, /** @type {number | null | undefined} */ b) => (a != null && b != null ? a - b : null)
  // While a purchase history is still being read back, in either issue (or unknown, in an issue before 22.12), the
  // dollars grow by old purchases read this week, not by this week's: no "since" for buyers or dollars (S4, review 22.12).
  const settled = d.readingHistory === 0 && prev.readingHistory === 0
  // Wallets are the largest chain's, so a difference is a change in wallets only when one chain is read and both issues
  // counted the same way; across two chains, overlap moves it either way, and no "+N buyers" is said.
  const walletsComparable = settled && d.read.length === 1 && prev.buyersMethod === BUYERS_METHOD && d.buyersMethod === BUYERS_METHOD
  return { since: prev.date, listed: diff(d.listed, prev.listed), buyers: walletsComparable ? diff(d.buyers, prev.buyers) : null, realBuyers: walletsComparable ? diff(d.realBuyers, prev.realBuyers) : null, realUsd: settled ? diff(d.realUsd, prev.realUsd) : null }
}

/**
 * One post in one language, within `limit` characters with the link counted as 23 (X's rule). Our words and the figures
 * only. Throws when even the shortest form is too long: never a post X cuts.
 * @param {Words} w
 * @param {Digest} d
 * @param {ReturnType<typeof deltaOf>} delta
 * @param {string} link
 * @param {{ limit?: number }} [o]  X's 280 by default
 */
export function postOf (w, d, delta, link, { limit = 280 } = {}) {
  const exact = (/** @type {number} */ x) => x.toLocaleString(w.locale).replace(/[\u00a0\u202f]/g, ' ')
  const atLeast = (/** @type {number} */ x) => exact(floor2(x))
  const dayOf = (/** @type {string} */ x) => { const t = new Date(x + 'T00:00:00Z'); return fill(w.day, { month: w.months[t.getUTCMonth()], d: String(t.getUTCDate()) }) }
  const chains = (/** @type {string[]} */ cs) => cs.map((c) => CHAIN_LABEL[c] || c).join(w.and)
  const at = asOfOf(d) ?? `${d.date}T00:00:00Z`
  const out = [fill(w.head, { day: dayOf(at.slice(0, 10)), time: asOfWords(at, at.slice(0, 10)) }), '']
  out.push(fill(w.listed, { listed: exact(d.listed), where: chains(d.read), week: d.week != null ? fill(w.week, { week: exact(d.week) }) : '' }))
  // "N+ likely real buyers": said from two up (the words are plural) and only for dollars paid.
  if (d.realBuyers != null && d.realUsd != null && d.realBuyers > 1 && d.realUsd >= 1) out.push(fill(w.paid, { buyers: atLeast(d.realBuyers), usd: usd(d.realUsd) }))
  // "+N buyers" only for a rise: buyers reclassified as bots since are no news, and never a "+-3".
  if (delta && delta.realUsd != null && delta.realUsd >= 1 && delta.realBuyers != null && delta.realBuyers >= 0) out.push(fill(w.since, { since: dayOf(delta.since), dusd: usd(delta.realUsd), dbuyers: atLeast(delta.realBuyers) }))
  if (d.top.length) out.push(fill(w.top, { top: d.top.join(' ') }))
  if (d.unread.length) out.push(fill(w.unread, { chains: chains(d.unread) }))
  out.push('', fill(w.cta, { link }))
  // X counts a link as 23 characters. Too long, the "since" line goes first, then the most copied (outside review, 17.12).
  const len = (/** @type {string[]} */ xs) => xs.join('\n').replace(link, 'x'.repeat(23)).length
  for (const drop of [w.since, w.top]) {
    if (len(out) <= limit) break
    const head = drop.split('{')[0]
    const i = out.findIndex((l) => head && l.startsWith(head))
    if (i >= 0) out.splice(i, 1)
  }
  if (len(out) > limit) throw new Error(`the post is ${len(out)} characters with nothing left to drop, over ${limit}`)
  return out.join('\n')
}

const esc = (/** @type {string} */ s) => String(s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/**
 * A card as a page, to photograph: 'x' is 1200 × 675, 'square' 1080 × 1080.
 * @param {Digest} d @param {'x' | 'square'} kind @param {string} host
 */
export function cardHtml (d, kind, host) {
  const [w, h] = kind === 'x' ? [1200, 675] : [1080, 1080]
  const font = (/** @type {string} */ f) => `data:font/woff2;base64,${fs.readFileSync(path.join(WEB, 'fonts', f)).toString('base64')}`
  const logo = `data:image/svg+xml;base64,${fs.readFileSync(path.join(WEB, 'favicon.svg')).toString('base64')}`
  const where = d.read.map((c) => CHAIN_LABEL[c] || c).join(' and ')
  const lead = d.realUsd != null && d.realUsd >= 1 && d.realBuyers != null && d.realBuyers > 1 ? { big: usd(d.realUsd) + '+', small: `paid by at least ${n(floor2(d.realBuyers))} likely real buyers on ${where} for stock tokens not authorized by their issuers` } : { big: n(d.listed), small: `contracts pose as issuer stock tokens on ${where}` }
  // A figure the issue does not have is no tile: never an "n/a" on a public card.
  const tiles = /** @type {[string, string][]} */ ([
    [n(d.listed), 'Look-alikes, none authorized'],
    [d.week != null ? n(d.week) : '', 'Flagged in the last 7 days'],
    [d.buyers != null ? n(floor2(d.buyers)) : '', 'Buyer wallets, at least'],
    [d.realBuyers != null ? n(floor2(d.realBuyers)) : '', 'Likely real buyers, at least'],
  ]).filter(([v]) => v !== '')
  const at = asOfOf(d)
  const sq = kind === 'square'
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Onest'; font-weight: 400 700; src: url('${font('onest-latin.woff2')}') format('woff2'); }
@font-face { font-family: 'Martian Mono'; font-weight: 300 600; src: url('${font('martian-mono-latin.woff2')}') format('woff2'); }
html, body { margin: 0; width: ${w}px; height: ${h}px; overflow: hidden; background: #08090c; color: #f2f4f8; font-family: Onest, sans-serif; }
body { position: relative; box-sizing: border-box; padding: ${sq ? 72 : 56}px; display: flex; flex-direction: column; }
.grid { position: absolute; inset: 0; background-image: linear-gradient(#ffffff07 1px, transparent 1px), linear-gradient(90deg, #ffffff07 1px, transparent 1px); background-size: 40px 40px; }
.glow { position: absolute; border-radius: 50%; filter: blur(110px); width: 620px; height: 400px; right: -180px; top: -190px; background: #ff6b6b30; }
.bar { position: absolute; left: 0; right: 0; top: 0; height: 5px; background: #ff6b6b; }
.top, .foot { position: relative; display: flex; justify-content: space-between; align-items: center; font: 600 16px 'Martian Mono'; letter-spacing: 1.6px; }
.top img { width: 30px; height: 35px; margin-right: 14px; vertical-align: middle; }
.top .asof { display: block; margin-top: 6px; font: 400 12px 'Martian Mono'; letter-spacing: 1.2px; text-align: right; }
.red { color: #ff6b6b; } .dim { color: #8b94a8; } .faint { color: #788194; }
.lead { position: relative; margin-top: ${sq ? 90 : 44}px; }
.big { font: 700 ${sq ? 150 : 124}px Onest; letter-spacing: -3px; line-height: 1; color: #ff6b6b; }
.small { font: 500 ${sq ? 34 : 30}px Onest; color: #f2f4f8; max-width: ${sq ? 920 : 980}px; margin-top: 14px; line-height: 1.25; }
.tiles { position: relative; display: grid; grid-template-columns: repeat(${sq ? 2 : tiles.length}, 1fr); gap: 16px; margin-top: ${sq ? 64 : 36}px; }
.tile { border: 1px solid #1d2433; border-radius: 14px; background: #0e1015e6; padding: 20px 22px; }
.tile b { display: block; font: 700 ${sq ? 56 : 44}px Onest; }
.tile span { display: block; margin-top: 8px; font: 600 14px 'Martian Mono'; letter-spacing: 1.4px; text-transform: uppercase; color: #788194; }
.most { position: relative; margin-top: ${sq ? 48 : 26}px; font: 500 24px 'Martian Mono'; }
.foot { margin-top: auto; padding-top: 22px; border-top: 1px solid #1d2433; font: 400 21px Onest; letter-spacing: 0; }
.foot .url { font: 500 22px 'Martian Mono'; color: #4d8bff; }
</style></head><body><div class="grid"></div><div class="glow"></div><div class="bar"></div>
<div class="top"><div><img src="${logo}" alt="">PROOF OF STOCK <span class="faint">&nbsp;/&nbsp;</span> <span class="red">IMPOSTOR REPORT</span></div><div class="dim">WEEK TO ${esc(day(d.date).toUpperCase())} ${esc(d.date.slice(0, 4))}${at ? `<span class="asof faint">AS OF ${esc(asOfWords(at, d.date).toUpperCase())}</span>` : ''}</div></div>
<div class="lead"><div class="big">${esc(lead.big)}</div><div class="small">${esc(lead.small)}</div></div>
<div class="tiles">${tiles.map(([v, l]) => `<div class="tile"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('')}</div>
${d.top.length ? `<div class="most"><span class="faint">MOST COPIED&nbsp;&nbsp;</span>${esc(d.top.join('  '))}</div>` : ''}
${d.unread.length ? `<div class="most red">${esc(d.unread.map((c) => CHAIN_LABEL[c] || c).join(' and '))} not read: not counted</div>` : ''}
<div class="foot"><span class="dim">Buy what its issuer authorized.</span><span class="url">${esc(host)}/impostors</span></div>
</body></html>`
}


/** @returns {string} */
function chromePath () {
  if (process.env.CHROME) return process.env.CHROME
  const known = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome']
  return known.find((p) => fs.existsSync(p)) || 'chrome'
}

/** The folder of one issue, or of a draft of one. */
const ISSUE_FILES = Object.freeze(['post-en.md', 'card-x.png', 'card-square.png', 'summary.json'])

/**
 * Photograph each card with a headless browser: a profile of its own (never the user's open one), a time limit, and
 * each PNG checked to exist and be new, or a throw (outside audit, 17.12).
 * @param {Digest} d @param {string} dir @param {string} host
 */
export function drawCards (d, dir, host) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-digest-'))
  try {
    for (const [kind, file, size] of /** @type {const} */ ([['x', 'card-x.png', '1200,675'], ['square', 'card-square.png', '1080,1080']])) {
      const html = path.join(tmp, kind + '.html'), png = path.join(dir, file)
      fs.writeFileSync(html, cardHtml(d, kind, host))
      execFileSync(chromePath(), ['--headless=new', NO_OS_PASSWORD_PROBE, '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--virtual-time-budget=8000', `--user-data-dir=${path.join(tmp, 'profile')}`, `--window-size=${size}`, `--screenshot=${png}`, pathToFileURL(html).href], { stdio: 'ignore', timeout: 90e3 })
      if (!fs.existsSync(png) || fs.statSync(png).size < 1000) throw new Error(`the browser wrote no ${file}`)
    }
  } finally {
    // Chrome's helpers can hold the profile a moment after exit (Windows): retried, and a leftover only warned about,
    // never the failure of cards already drawn.
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) } catch (e) { console.warn(`left ${tmp}: ${String(e && /** @type {Error} */ (e).message || e)}`) }
  }
}

/** Is `out` inside the repository? Compared after resolving links, and without case where the file system ignores it. */
export function insideRepo (/** @type {string} */ out, root = ROOT, platform = process.platform) {
  const real = (/** @type {string} */ p) => { let x = path.resolve(p); const rest = []; while (!fs.existsSync(x) && path.dirname(x) !== x) { rest.unshift(path.basename(x)); x = path.dirname(x) } try { x = fs.realpathSync.native(x) } catch (_) { /* as is */ } return path.join(x, ...rest) }
  const fold = (/** @type {string} */ p) => (platform === 'win32' || platform === 'darwin' ? p.toLowerCase() : p)
  const o = fold(real(out) + path.sep), r = fold(real(root) + path.sep)
  return o.startsWith(r)
}

/**
 * Write one issue whole: drafted into <out>/.draft-<date>-<pid>, then moved to <out>/<date>. An issue already there is
 * refused unless `replace`. `draw` photographs the cards (drawCards; a test passes its own).
 * @param {{ d: Digest, out: string, origin: string, replace?: boolean, draw?: (d: Digest, dir: string, host: string) => void }} p
 * @returns {string} the issue's folder
 */
export function writeIssue ({ d, out, origin, replace = false, draw = drawCards }) {
  const dir = path.join(out, d.date)
  if (fs.existsSync(dir) && !replace) throw new Error(`${dir} already holds an issue; --replace to draw it again`)
  fs.mkdirSync(out, { recursive: true })
  const draft = path.join(out, `.draft-${d.date}-${process.pid}`)
  fs.rmSync(draft, { recursive: true, force: true })
  fs.mkdirSync(draft)
  try {
    const link = `${origin}/impostors`
    const delta = deltaOf(d, previousOf(out, d.date))
    fs.writeFileSync(path.join(draft, 'post-en.md'), postOf(EN, d, delta, link) + '\n')
    draw(d, draft, new URL(origin).host)
    // Last: the next issue's "since" is measured from an issue whose every file was written.
    fs.writeFileSync(path.join(draft, 'summary.json'), JSON.stringify(d, null, 2) + '\n')
    if (!ISSUE_FILES.every((f) => fs.existsSync(path.join(draft, f)))) throw new Error('the draft is not whole')
  } catch (e) { fs.rmSync(draft, { recursive: true, force: true }); throw e }
  // Never a delete before the new issue is in place: without `replace` the rename alone, which fails on an issue that
  // appeared meanwhile; with it, the old one set aside, the draft moved in, the old one put back if that fails.
  if (!replace || !fs.existsSync(dir)) {
    if (fs.existsSync(dir)) { fs.rmSync(draft, { recursive: true, force: true }); throw new Error(`${dir} already holds an issue; --replace to draw it again`) }
    try { fs.renameSync(draft, dir) } catch (e) { fs.rmSync(draft, { recursive: true, force: true }); throw e }
    return dir
  }
  const aside = path.join(out, `.old-${d.date}-${process.pid}`)
  fs.renameSync(dir, aside)
  try { fs.renameSync(draft, dir) } catch (e) { fs.renameSync(aside, dir); fs.rmSync(draft, { recursive: true, force: true }); throw e }
  try { fs.rmSync(aside, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch (_) { /* a leftover beside the issues, never one of them */ }
  return dir
}

/** The last issue before `date` in `out`, for "since last week"; null when there is none. An issue forced under another day is skipped. */
export function previousOf (/** @type {string} */ out, /** @type {string} */ date) {
  let dirs = []
  try { dirs = fs.readdirSync(out).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x) && x < date).sort() } catch (_) { return null }
  for (const x of dirs.reverse()) {
    try {
      const s = /** @type {Digest} */ (JSON.parse(fs.readFileSync(path.join(out, x, 'summary.json'), 'utf8')))
      if (s.forced === true || s.date !== x) continue
      return s
    } catch (_) { /* next */ }
  }
  return null
}

/**
 * Publish an issue the owner approved to the site: its summary.json as <to>/<date>.json and its X card as <to>/<date>.png,
 * each written beside and renamed into place, so the site sees a whole file or none. The site renders the digest pages
 * from these files only (apps/stocks-impostor-digest.mjs, STP_IMPOSTOR_DIGEST_DIR). An issue forced under another day is
 * never published, and one already published is replaced only with `replace`. The issue must pass the page's own check
 * (issueOf), so nothing is "published" that the page would hide, and it must have its card: a replaced issue never keeps
 * the card of the one before it (#735 review).
 * @param {{ out: string, date: string, to: string, replace?: boolean }} p
 * @returns {string[]} the files written
 */
export function publishIssue ({ out, date, to, replace = false }) {
  if (!isIssueDay(date)) throw new Error('--publish: a real day, YYYY-MM-DD')
  const dir = path.join(out, date)
  let d
  try { d = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8')) } catch (_) { throw new Error(`${dir} holds no issue to publish`) }
  if (d.date !== date) throw new Error(`${dir}/summary.json is dated ${d.date}, not ${date}`)
  if (d.forced === true) throw new Error(`the ${date} issue was built under another day (--force): it is never published`)
  if (!Array.isArray(d.read) || !d.read.length || typeof d.week !== 'number') throw new Error(`the ${date} issue predates the published count and the week: build it again`)
  if (!issueOf(d, date)) throw new Error(`the ${date} issue does not pass the page's check (apps/stocks-impostor-digest.mjs issueOf): the page would not show it, so it is not published`)
  const card = path.join(dir, 'card-x.png')
  let cardBody
  try { cardBody = fs.readFileSync(card) } catch (_) { throw new Error(`${card} is missing: an issue is published with its card`) }
  if (!isCardBody(cardBody)) throw new Error(`${card} is not a card the page serves (a PNG of a sane size)`)
  fs.mkdirSync(to, { recursive: true })
  const json = path.join(to, `${date}.json`), png = path.join(to, `${date}.png`)
  if (!replace && fs.existsSync(json)) throw new Error(`${json} is already published; --replace to publish it again`)
  /** @type {string[]} */
  const wrote = []
  const put = (/** @type {string} */ file, /** @type {Buffer | string} */ body) => { const tmp = `${file}.tmp-${process.pid}`; fs.writeFileSync(tmp, body, { mode: 0o644 }); fs.renameSync(tmp, file); wrote.push(file) }
  // The card first: the page that names it appears with the issue's JSON, last.
  put(png, cardBody)
  put(json, JSON.stringify(d, null, 2) + '\n')
  return wrote
}

/** Today's day (UTC) of a clock, YYYY-MM-DD. */
const today = (/** @type {number} */ t) => new Date(t).toISOString().slice(0, 10)

/**
 * The command. Exported so a test can run it against a local server: `fetchImpl`, `draw`, `clock` and `timeoutMs` are
 * the network, the browser, the real time and the wait for each answer. Throws, writing nothing, on any answer that is
 * not a whole, fresh, consistent one.
 * @param {string[]} argv
 * @param {{ fetchImpl?: typeof fetch, draw?: (d: Digest, dir: string, host: string) => void, clock?: () => number, timeoutMs?: number, warn?: (s: string) => void }} [o]
 * @returns {Promise<string>} the issue's folder
 */
export async function main (argv, { fetchImpl = fetch, draw = drawCards, clock = Date.now, timeoutMs = 20000, warn = console.warn } = {}) {
  const arg = (/** @type {string} */ k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined }
  // --publish DATE: copy an approved issue to the site's digest folder (--to, else STP_IMPOSTOR_DIGEST_DIR); nothing is read.
  const pub = arg('--publish')
  if (pub !== undefined) {
    const to = arg('--to') || process.env.STP_IMPOSTOR_DIGEST_DIR
    if (!to) throw new Error('--publish needs --to <folder> or STP_IMPOSTOR_DIGEST_DIR')
    const outDir = path.resolve(arg('--out') || DEFAULT_OUT)
    const wrote = publishIssue({ out: outDir, date: pub, to: path.resolve(to), replace: argv.includes('--replace') })
    return wrote[wrote.length - 1]
  }
  const origin = (arg('--origin') || DEFAULT_ORIGIN).replace(/\/$/, '')
  if (!/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin)) throw new Error('--origin: an http(s) origin, no path')
  const out = path.resolve(arg('--out') || DEFAULT_OUT)
  if (insideRepo(out)) throw new Error('--out: the drafts never go inside the repository')
  const builtAt = clock()
  const date = arg('--date')
  if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('--date: YYYY-MM-DD')
  // A day that is no day (2026-02-30) is refused, never turned into another.
  if (date !== undefined && (!Number.isFinite(Date.parse(date + 'T12:00:00Z')) || today(Date.parse(date + 'T12:00:00Z')) !== date)) throw new Error(`--date: ${date} is no day`)
  // The figures are today's: under another day only with --force, and such an issue is never the base of a "since".
  const forced = date !== undefined && date !== today(builtAt)
  if (forced && !argv.includes('--force')) throw new Error(`--date: the figures are read now, on ${today(builtAt)} (UTC); ${date} needs --force, and its issue is never the base of the next "since"`)
  const now = date ? Date.parse(date + 'T12:00:00Z') : builtAt
  const get = async (/** @type {string} */ p) => {
    const r = await fetchImpl(origin + p, { headers: { 'user-agent': 'pos-impostor-digest' }, signal: AbortSignal.timeout(timeoutMs) })
    if (!r.ok) throw new Error(`${p}: ${r.status}`)
    return r.text()
  }
  const body = await get('/api/impostors')
  let api
  try { api = JSON.parse(body) } catch (_) { throw new Error('/api/impostors: the answer is not JSON') }
  if (!api || typeof api !== 'object' || !api.chains || typeof api.chains !== 'object') throw new Error('/api/impostors: no chains in the answer')
  const page = await get('/impostors')
  const d = digestOf(api, topFromPage(page), now, { builtAt })
  if (!d.read.length) throw new Error(`no chain's look-alike list was read, or each is older than ${MAX_LIST_AGE_MS / 3600e3} hours: no issue this week`)
  if (d.ignored && d.ignored.length) warn(`not counted, not a chain this digest knows: ${d.ignored.join(', ')}`)
  // The count the post says is the one the page it links to shows: read once from each, they must agree (S2, review 22.12).
  if (!d.unread.length) {
    const onPage = listedFromPage(page)
    if (onPage !== d.listed) throw new Error(`/impostors shows ${onPage ?? 'no'} look-alikes, /api/impostors ${d.listed}: read again in a minute`)
  }
  const issue = { ...d, origin, ...(forced ? { forced: true } : {}) }
  if (d.boughtLeftOut) warn(`no buyer figure is said: ${d.boughtLeftOut}`)
  return writeIssue({ d: issue, out, origin, replace: argv.includes('--replace'), draw })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((dir) => console.log(fs.statSync(dir).isDirectory() ? `wrote ${dir}: ${fs.readdirSync(dir).sort().join(', ')}` : `published ${dir}`), (e) => { console.error(String(e && e.message || e)); process.exit(1) })
}
