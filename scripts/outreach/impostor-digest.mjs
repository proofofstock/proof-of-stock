// @ts-check
// scripts/outreach/impostor-digest.mjs: the weekly Impostor Report digest (17.12, owner: "1: the impostor report as the
// main magnet, via a weekly digest plus cards"). It DRAFTS, it never posts: the owner approves each issue.
//
//   node scripts/outreach/impostor-digest.mjs [--origin https://proofofstock.com] [--out <folder>] [--date YYYY-MM-DD] [--replace]
//
// It writes, into <out>/<date>/ (--out, else POS_DIGEST_OUT, else ~/pos-impostor-digest; always outside the repository):
//   post-en.md, post-ru.md    the post, English first, then Russian (house rule for every post); the Russian words come
//                             from <out>/ru-template.json, kept beside the drafts (this repository's text is Latin only)
//   card-x.png                1200 × 675, the X card
//   card-square.png           1080 × 1080, the square card (Telegram, Instagram, LinkedIn)
//   summary.json              the figures this issue was built from, with their time: the next issue's "since last week"
//
// ⚠ EVERY FIGURE IS READ AT BUILD TIME from the live site, never written here: /api/impostors (the chains' totals and
//   the 7-day count) and /impostors (the most copied stocks, from the page's own share text). The issue is stamped with
//   the day it was built and the time the list was generated. No figure of a run is kept in git: the drafts live outside.
// ⚠ NEVER A LOOK-ALIKE'S OWN TEXT. Its symbol and name are its creator's (evm/core/stocks/untrusted-text.mjs): this script
//   reads only our own fields (counts, dollars) and the issuers' tickers our page names.
// ⚠ A chain whose list could not be read is named, and its figures are left out; with no chain read there is no issue.
//   Every chain the site serves is expected (CHAINS): one the answer leaves out is a chain not read, and so is one whose
//   list is older than MAX_LIST_AGE_MS when the issue is built, whatever --date says (outside audit, 17.12).
// ⚠ A WALLET IS NEVER COUNTED TWICE. The site counts buyers per chain; a wallet on both chains would be two. So the
//   buyers of an issue are the largest chain's, a lower bound ("at least"), never the sum; where a chain counts buys
//   rather than wallets (buyers_distinct: false) no buyer count is said at all, only dollars.
// ⚠ AN ISSUE IS WRITTEN WHOLE OR NOT AT ALL. Everything is drawn into a folder of its own and moved into place last; an
//   issue already there is never overwritten unless --replace says so.
//
// The cards are drawn by a headless Chrome or Edge (CHROME=/path to choose), in the site's own fonts.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const WEB = path.join(ROOT, 'apps', 'stocks-web')
export const DEFAULT_OUT = process.env.POS_DIGEST_OUT || path.join(os.homedir(), 'pos-impostor-digest')
export const DEFAULT_ORIGIN = 'https://proofofstock.com'
const CHAIN_LABEL = Object.freeze(/** @type {Record<string, string>} */ ({ base: 'Base', robinhood: 'Robinhood Chain' }))
/** The chains the site serves: each is expected in every answer. */
export const CHAINS = Object.freeze(['base', 'robinhood'])

/**
 * One chain as /api/impostors gives it; only these fields are read.
 * @typedef {{ generated_at?: string, listed?: number, window_days?: number, in_window?: number, error?: string,
 *   bought?: { buyers?: number, buyers_distinct?: boolean, usd_spent?: number, likely_real_buyers?: number, likely_real_usd?: number, likely_real_pending?: number, as_of?: string } | null }} ChainAnswer
 */
/**
 * The figures of one issue.
 * @typedef {object} Digest
 * @property {string} date            the day it was built, YYYY-MM-DD (UTC)
 * @property {string | null} generatedAt  the newest list's generated_at
 * @property {string[]} read          chains whose list was read
 * @property {string[]} unread        chains whose list was not
 * @property {number} listed          look-alikes on the list
 * @property {number | null} week     flagged in the last 7 days; null when the site's window is not 7 days
 * @property {number | null} buyers   wallets that bought one, on the chain with the most (a lower bound, never a sum)
 * @property {boolean} buyersDistinct false: some chain counts buys, not wallets; then realBuyers is null
 * @property {string} [buyersMethod] how buyers were counted (BUYERS_METHOD); an issue without it summed chains
 * @property {number | null} realBuyers  likely real buyers (no creator, bot or round trip), the largest chain's
 * @property {number | null} realUsd  what the likely real buyers paid, USD
 * @property {string[]} top           the most copied stocks, as cashtags, from the page's own share text
 */

/** @param {unknown} x */
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null)

/**
 * The figures from /api/impostors's answer and the most copied stocks.
 * @param {{ chains?: Record<string, ChainAnswer> }} api
 * @param {string[]} top
 * @param {number} now          the issue's day
 * @param {{ builtAt?: number, chains?: readonly string[] }} [o]  builtAt: the real time of the build, against which
 *   each chain's list age is judged (MAX_LIST_AGE_MS); chains: the chains expected
 * @returns {Digest}
 */
export function digestOf (api, top, now, { builtAt = Date.now(), chains: expected = CHAINS } = {}) {
  const chains = api && api.chains ? api.chains : {}
  // A list dated ahead of the build (a fast clock) is not fresh either: it could stay "fresh" while it dies.
  const fresh = (/** @type {ChainAnswer} */ x) => { const t = Date.parse(String(x.generated_at)); return Number.isFinite(t) && t <= builtAt + 60e3 && builtAt - t <= MAX_LIST_AGE_MS }
  const all = [...new Set([...expected, ...Object.keys(chains)])]
  const read = all.filter((c) => chains[c] && !chains[c].error && num(chains[c].listed) != null && fresh(chains[c]))
  const unread = all.filter((c) => !read.includes(c))
  const sum = (/** @type {(x: ChainAnswer) => number | null} */ f) => { const xs = read.map((c) => f(chains[c])); return xs.every((x) => x != null) && xs.length ? xs.reduce((s, x) => s + /** @type {number} */ (x), 0) : null }
  // Wallets per chain are not additive (one wallet on both chains is two): the largest chain's, a lower bound.
  const most = (/** @type {(x: ChainAnswer) => number | null} */ f) => { const xs = read.map((c) => f(chains[c])); return xs.every((x) => x != null) && xs.length ? Math.max(.../** @type {number[]} */ (xs)) : null }
  const distinct = read.every((c) => chains[c].bought?.buyers_distinct !== false)
  const gen = read.map((c) => chains[c].generated_at).filter((x) => typeof x === 'string' && Number.isFinite(Date.parse(x))).sort((a, b) => Date.parse(String(a)) - Date.parse(String(b)))
  return {
    date: new Date(now).toISOString().slice(0, 10),
    generatedAt: gen.length ? /** @type {string} */ (gen[0]) : null,
    read, unread,
    listed: sum((x) => num(x.listed)) ?? 0,
    week: sum((x) => (x.window_days === 7 ? num(x.in_window) : null)),
    buyers: distinct ? most((x) => num(x.bought && x.bought.buyers)) : null,
    buyersDistinct: distinct,
    buyersMethod: BUYERS_METHOD,
    realBuyers: distinct ? most((x) => num(x.bought && x.bought.likely_real_buyers)) : null,
    realUsd: (() => { const s = sum((x) => num(x.bought && x.bought.likely_real_usd)); return s == null ? null : Math.round(s * 100) / 100 })(),
    top: top.filter((t) => TOP_RE.test(t)).slice(0, 3),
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

/** A list older than this is no week's news: no issue is drafted from it. */
export const MAX_LIST_AGE_MS = 48 * 3600e3
/** How `buyers` is counted: the largest chain's wallets. An issue counted otherwise (a sum) is no base for "+N". */
export const BUYERS_METHOD = 'largest-chain'

/** "$3.33M", "$842K", "$950": rounded DOWN, since every figure is said as a lower bound ("$X+"). */
export function usd (/** @type {number} */ x) {
  if (x >= 1e6) return '$' + (Math.floor(x / 1e4) / 100).toFixed(2) + 'M'
  if (x >= 1e3) return '$' + (x >= 1e5 ? Math.floor(x / 1e3) : Math.floor(x / 100) / 10) + 'K'
  return '$' + Math.floor(x)
}
const n = (/** @type {number} */ x) => x.toLocaleString('en-US')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const day = (/** @type {string} */ d) => { const t = new Date(d + 'T00:00:00Z'); return `${MONTHS[t.getUTCMonth()]} ${t.getUTCDate()}` }

/**
 * The words of a post in one language, with {placeholders} for the figures. English is here; the Russian one lives
 * beside the drafts (<out>/ru-template.json), outside the repository, whose text stays Latin (scripts/text-hygiene).
 * @typedef {{ locale: string, months: string[], day: string, and: string, million: string, thousand: string,
 *   head: string, listed: string, week: string, paid: string, since: string, top: string, unread: string, cta: string }} Words
 */
/** @type {Words} */
export const EN = Object.freeze({
  locale: 'en-US', months: MONTHS, day: '{month} {d}', and: ' and ', million: 'M', thousand: 'K',
  head: 'Impostor Report, week of {day}',
  listed: '{listed} look-alike stock tokens on {where}{week}.',
  week: ', {week} new this week',
  // A lower bound: the buyers' history is read back only so far (impostor data audit, 17.12).
  paid: 'At least {buyers} likely real buyers paid {usd}+ for them.',
  since: 'Since {since}: +{dusd}, +{dbuyers} buyers.',
  top: 'Most copied: {top}',
  unread: '{chains}: not read this week, not counted.',
  cta: 'Check the contract, not the name: {link}',
})
const WORDS_KEYS = Object.keys(EN)
const holes = (/** @type {string} */ t) => (t.match(/\{\w+\}/g) || []).sort().join()

/** A language's words from a file; null when it is missing or not whole, or a line lost a {placeholder} the English
 *  one has (then that post is not drafted, rather than drafted without a figure). */
export function wordsFrom (/** @type {unknown} */ j) {
  if (!j || typeof j !== 'object') return null
  const o = /** @type {Record<string, unknown>} */ (j)
  if (!WORDS_KEYS.every((k) => k in o)) return null
  if (!Array.isArray(o.months) || o.months.length !== 12 || !o.months.every((m) => typeof m === 'string')) return null
  const keys = WORDS_KEYS.filter((k) => k !== 'months')
  if (!keys.every((k) => typeof o[k] === 'string')) return null
  if (!keys.every((k) => holes(/** @type {string} */ (o[k])) === holes(/** @type {Record<string, string>} */ (/** @type {unknown} */ (EN))[k]))) return null
  return /** @type {Words} */ (o)
}

const fill = (/** @type {string} */ t, /** @type {Record<string, string>} */ v) => t.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m))

/**
 * What changed since the last issue, in figures; null without one (the first issue) or for a figure either lacks.
 * @param {Digest} d @param {Digest | null} prev
 */
export function deltaOf (d, prev) {
  // Only between issues that read the same chains: a chain missing from either would read as a fall or a rise.
  if (!prev || !Array.isArray(prev.read) || [...prev.read].sort().join() !== [...d.read].sort().join() || !/^\d{4}-\d{2}-\d{2}$/.test(String(prev.date))) return null
  const diff = (/** @type {number | null} */ a, /** @type {number | null} */ b) => (a != null && b != null ? a - b : null)
  // Wallets are the largest chain's, so a difference is a change in wallets only when one chain is read and both issues
  // counted the same way; across two chains, overlap moves it either way, and no "+N buyers" is said.
  const walletsComparable = d.read.length === 1 && prev.buyersMethod === BUYERS_METHOD && d.buyersMethod === BUYERS_METHOD
  return { since: prev.date, listed: diff(d.listed, prev.listed), buyers: walletsComparable ? diff(d.buyers, prev.buyers) : null, realBuyers: walletsComparable ? diff(d.realBuyers, prev.realBuyers) : null, realUsd: diff(d.realUsd, prev.realUsd) }
}

/**
 * One post in one language, within `limit` characters with the link counted as 23 (X's rule). Our words and the figures only.
 * @param {Words} w
 * @param {Digest} d
 * @param {ReturnType<typeof deltaOf>} delta
 * @param {string} link
 * @param {{ limit?: number }} [o]  X's 280 by default; the Russian post goes to Telegram, which has none
 */
export function postOf (w, d, delta, link, { limit = 280 } = {}) {
  const num = (/** @type {number} */ x) => x.toLocaleString(w.locale).replace(/[\u00a0\u202f]/g, ' ')
  const money = (/** @type {number} */ x) => usd(x).replace(/M$/, w.million).replace(/K$/, w.thousand)
  const dayOf = (/** @type {string} */ x) => { const t = new Date(x + 'T00:00:00Z'); return fill(w.day, { month: w.months[t.getUTCMonth()], d: String(t.getUTCDate()) }) }
  const chains = (/** @type {string[]} */ cs) => cs.map((c) => CHAIN_LABEL[c] || c).join(w.and)
  const out = [fill(w.head, { day: dayOf(d.date) }), '']
  out.push(fill(w.listed, { listed: num(d.listed), where: chains(d.read), week: d.week != null ? fill(w.week, { week: num(d.week) }) : '' }))
  // "At least N likely real buyers": said from two up (the words are plural) and only for dollars paid.
  if (d.realBuyers != null && d.realUsd != null && d.realBuyers > 1 && d.realUsd >= 1) out.push(fill(w.paid, { buyers: num(d.realBuyers), usd: money(d.realUsd) }))
  // "+N buyers" only for a rise: buyers reclassified as bots since are no news, and never a "+-3".
  if (delta && delta.realUsd != null && delta.realUsd >= 1 && delta.realBuyers != null && delta.realBuyers >= 0) out.push(fill(w.since, { since: dayOf(delta.since), dusd: money(delta.realUsd), dbuyers: num(delta.realBuyers) }))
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
  const lead = d.realUsd != null && d.realUsd >= 1 && d.realBuyers != null && d.realBuyers > 1 ? { big: usd(d.realUsd) + '+', small: `paid by at least ${n(d.realBuyers)} likely real buyers for stock tokens that are not the issuer's` } : { big: n(d.listed), small: `contracts pose as issuer stock tokens on ${where}` }
  const tiles = [
    [n(d.listed), 'Look-alikes on the list'],
    [d.week != null ? n(d.week) : 'n/a', 'New in the last 7 days'],
    [d.buyers != null ? n(d.buyers) : 'n/a', 'Buyer wallets, at least'],
    [d.realBuyers != null ? n(d.realBuyers) : 'n/a', 'Likely real buyers'],
  ]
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
.red { color: #ff6b6b; } .dim { color: #8b94a8; } .faint { color: #788194; }
.lead { position: relative; margin-top: ${sq ? 90 : 44}px; }
.big { font: 700 ${sq ? 150 : 124}px Onest; letter-spacing: -3px; line-height: 1; color: #ff6b6b; }
.small { font: 500 ${sq ? 34 : 30}px Onest; color: #f2f4f8; max-width: ${sq ? 920 : 980}px; margin-top: 14px; line-height: 1.25; }
.tiles { position: relative; display: grid; grid-template-columns: repeat(${sq ? 2 : 4}, 1fr); gap: 16px; margin-top: ${sq ? 64 : 36}px; }
.tile { border: 1px solid #1d2433; border-radius: 14px; background: #0e1015e6; padding: 20px 22px; }
.tile b { display: block; font: 700 ${sq ? 56 : 44}px Onest; }
.tile span { display: block; margin-top: 8px; font: 600 14px 'Martian Mono'; letter-spacing: 1.4px; text-transform: uppercase; color: #788194; }
.most { position: relative; margin-top: ${sq ? 48 : 26}px; font: 500 24px 'Martian Mono'; }
.foot { margin-top: auto; padding-top: 22px; border-top: 1px solid #1d2433; font: 400 21px Onest; letter-spacing: 0; }
.foot .url { font: 500 22px 'Martian Mono'; color: #4d8bff; }
</style></head><body><div class="grid"></div><div class="glow"></div><div class="bar"></div>
<div class="top"><div><img src="${logo}" alt="">PROOF OF STOCK <span class="faint">&nbsp;/&nbsp;</span> <span class="red">IMPOSTOR REPORT</span></div><div class="dim">WEEK OF ${esc(day(d.date).toUpperCase())} ${esc(d.date.slice(0, 4))}</div></div>
<div class="lead"><div class="big">${esc(lead.big)}</div><div class="small">${esc(lead.small)}</div></div>
<div class="tiles">${tiles.map(([v, l]) => `<div class="tile"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('')}</div>
${d.top.length ? `<div class="most"><span class="faint">MOST COPIED&nbsp;&nbsp;</span>${esc(d.top.join('  '))}</div>` : ''}
${d.unread.length ? `<div class="most red">${esc(d.unread.map((c) => CHAIN_LABEL[c] || c).join(' and '))} not read: not counted</div>` : ''}
<div class="foot"><span class="dim">Check the contract, not the name.</span><span class="url">${esc(host)}/impostors</span></div>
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
      execFileSync(chromePath(), ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--virtual-time-budget=8000', `--user-data-dir=${path.join(tmp, 'profile')}`, `--window-size=${size}`, `--screenshot=${png}`, pathToFileURL(html).href], { stdio: 'ignore', timeout: 90e3 })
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
 * @param {{ d: Digest, out: string, origin: string, ru: Words | null, replace?: boolean, draw?: (d: Digest, dir: string, host: string) => void }} p
 * @returns {string} the issue's folder
 */
export function writeIssue ({ d, out, origin, ru, replace = false, draw = drawCards }) {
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
    if (ru) fs.writeFileSync(path.join(draft, 'post-ru.md'), postOf(ru, d, delta, link, { limit: Infinity }) + '\n')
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

/** The last issue before `date` in `out`, for "since last week"; null when there is none. */
export function previousOf (/** @type {string} */ out, /** @type {string} */ date) {
  let dirs = []
  try { dirs = fs.readdirSync(out).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x) && x < date).sort() } catch (_) { return null }
  for (const x of dirs.reverse()) {
    try { return /** @type {Digest} */ (JSON.parse(fs.readFileSync(path.join(out, x, 'summary.json'), 'utf8'))) } catch (_) { /* next */ }
  }
  return null
}

/** @param {string[]} argv */
async function main (argv) {
  const arg = (/** @type {string} */ k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined }
  const origin = (arg('--origin') || DEFAULT_ORIGIN).replace(/\/$/, '')
  if (!/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin)) throw new Error('--origin: an http(s) origin, no path')
  const out = path.resolve(arg('--out') || DEFAULT_OUT)
  if (insideRepo(out)) throw new Error('--out: the drafts never go inside the repository')
  const date = arg('--date')
  if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('--date: YYYY-MM-DD')
  const now = date ? Date.parse(date + 'T12:00:00Z') : Date.now()
  const get = async (/** @type {string} */ p) => { const r = await fetch(origin + p, { headers: { 'user-agent': 'pos-impostor-digest' }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r }
  const api = await (await get('/api/impostors')).json()
  const top = topFromPage(await (await get('/impostors')).text())
  // Each chain's list age is judged against now, the real time of this build, whatever day --date stamps.
  const d = digestOf(api, top, now, { builtAt: Date.now() })
  if (!d.read.length) throw new Error(`no chain's look-alike list was read, or each is older than ${MAX_LIST_AGE_MS / 3600e3} hours: no issue this week`)
  let ru = null
  try { ru = wordsFrom(JSON.parse(fs.readFileSync(path.join(out, 'ru-template.json'), 'utf8'))) } catch (_) { ru = null }
  if (!ru) console.log(`no whole ${path.join(out, 'ru-template.json')}: the Russian post is not drafted`)
  const dir = writeIssue({ d, out, origin, ru, replace: argv.includes('--replace') })
  console.log(`wrote ${dir}: ${fs.readdirSync(dir).sort().join(', ')} (chains read: ${d.read.join(', ')}${d.unread.length ? `; not read: ${d.unread.join(', ')}` : ''})`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { console.error(String(e && e.message || e)); process.exit(1) })
}
