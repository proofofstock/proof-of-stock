// @ts-check
// apps/stocks-trust-strip.mjs: the front page's counts, one compact card in the hero under the agent wire, the
// "trust strip" (owner, 09.12: a number and two to four words each, one "How we count"; the detail in a title).
//
// THREE CELLS SINCE THE HOME CUT (owner, 24.12): checks answered, issuer tokens and open look-alikes. The agents tile
// (2 below) is still worked out here, because /status shows it as its lead through this same function, but the strip
// no longer draws it. While the page hides Robinhood Chain (index.html <body class="no-rh">) the look-alike cell counts
// only the chains the page shows (trustStripOf's lookalikeChains), and the one line under the connect section that names
// the look-alikes says that same number (lookLineHtml below): one figure, said twice, never two.
//
// Each cell is one number the server already holds, written into the landing when it is built: the browser fetches
// nothing for them, and a small script in app.js only rolls briefly up to the number already in the markup (from 88%
// of it, within 650 ms), never under prefers-reduced-motion, never for a strip off screen at load, and not at all
// without script. Nothing numeric is in git: index.html carries the card with a
// dash in every cell, so a copy the server did not build is honest.
//
//   1. Checks answered: MCP tool calls plus API checks over the window (usageOf: tool_calls + api_checks). Our own
//      request logs; there is no on-chain proof of it, and the cell's detail says so.
//   2. AI, bots that ran a check: of the programs GET /api/status/agents counts (apps/stocks-agent-count.mjs, #416:
//      every program that called MCP or the API, once per address and user agent, our own monitors left out), the ones
//      that ran a check (count_called_check). Until 23.12 the number on screen was every program, the check count only
//      in the title (owner, 11.12); an outside review of the live page (23.12) read the larger number as agents checking
//      tokens, when most of it is catalogs and scanners that connected or listed tools. So the number on screen is now
//      the programs that ran a check, and the title gives every program beside it, with its window, and, as small print,
//      how many apps named themselves over the summaries' window (usageOf: apps). The tile keeps the whole count (n) for
//      /status, which shows it as its lead. Before the check count has a whole day, or on a server without it, the cell
//      is a dash with why. Never a number the status did not give.
//   3. Tokens covered: every issuer list we hold, summed (coordinator, 09.12, after the live card summed Base's own list
//      alone): each chain's own issuer list (registry_records, as /api/status gives them) and every co-issuer list on
//      it (co_lists: Dinari on Base, Ondo on Robinhood Chain), whether or not the page shows the chain. A stock on two
//      lists is two tokens, so the label says tokens, not stocks; the title names each list
//      with its own count (outside review, 23.12: the terminal named two lists and the card's sum read as a mismatch).
//   4. Look-alikes flagged: the published lists of every chain (publishedImpostors), as published now, not all-time.
//      The label is short (23.12); the title says "open" and gives each chain's own count (outside review, 23.12: the
//      card's sum of both chains read as a mismatch with the board's open cases on Base alone).
//
// WHEN A SOURCE CANNOT BE READ the tile shows a dash and why, never a number we did not count:
//   1:   no daily summary in the window, or the newest one is more than STALE_DAYS old: "not counted right now".
//   2:   the agent count has no number (its own reason), or its newest day with an agent is more than STALE_DAYS old.
//   3:   any list not fresh or its last read failed: "list not read right now" for the whole tile, since a partial sum
//        would look like a real total.
//   4:   any chain's published list refused (an issuer list it is checked against is stale): "not published right now".
// A number on screen is one read within its freshness limit; the strip's one green dot, beside "How we count", stands
// only while all four are such numbers.

import { AGENT_DEFINITION } from './stocks-agent-count.mjs'
import { ISSUERS } from '../evm/core/stocks/issuers.mjs'

export const WINDOW_DAYS = 30
export const STALE_DAYS = 2
const DASH = '&mdash;'
/** @type {Record<string, string>} */
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
/** @param {unknown} s */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c])
/** @param {unknown} n */
const fmt = (n) => Number(n).toLocaleString('en-US')
/** A whole number, zero or more. @param {unknown} v @returns {v is number} */
const count = (v) => Number.isInteger(v) && /** @type {number} */ (v) >= 0

/** @typedef {{ chain: string, issuer: string, records: number | null, error?: string | null }} IssuerList */
/** @typedef {{ chain: string, items?: number, error?: string }} ImpostorList */
/** How many of the agents ran a check: a number with its days, or none with why. */
/** @typedef {{ n: number | null, days?: number, since?: string | null, atLeast?: boolean, reason?: string }} CalledCheck */
/**
 * One tile of the card: `n` a whole number, or null with `reason`. The other fields belong to one kind of tile.
 * @typedef {{ key: 'checks' | 'agents' | 'tokens' | 'lookalikes', n: number | null, reason?: string, atLeast?: boolean,
 *   days?: number, whole?: boolean, since?: string | null, definition?: string, named?: number | null, known?: string[],
 *   checked?: CalledCheck | null, span?: { days: number, with_data: number } | null, lists?: IssuerList[],
 *   chains?: string[], per?: { chain: string, n: number }[] }} Tile
 */

/**
 * The four tiles as data. Each is { key, n } with a whole number, or { key, n: null, reason }.
 * @param {object}   p
 * @param {{ day: string, summary: object | null }[]} [p.days]  dailySummaries() over the window, oldest first
 * @param {Record<string, any> | null} [p.usage]   usageOf(p.days), or null
 * @param {Record<string, any> | null} [p.agents]  the agent count's status(), as GET /api/status/agents gives it, or null
 * @param {IssuerList[]} [p.lists]       every issuer list held (records null: not fresh)
 * @param {ImpostorList[]} [p.impostors] every chain's published look-alike list: { chain, items } or { chain, error }
 * @param {string}   p.today       YYYY-MM-DD (UTC)
 * @param {string[] | null} [p.lookalikeChains]  the chains whose look-alikes are counted (the chains the page shows);
 *   null or absent: every chain given
 * @returns {Tile[]}
 */
export function trustStripOf ({ days = [], usage = null, agents = null, lists = [], impostors = [], today, lookalikeChains = null }) {
  const withData = (Array.isArray(days) ? days : []).filter((d) => d && d.summary && /^\d{4}-\d{2}-\d{2}$/.test(String(d.day)))
  const newest = withData.length ? withData[withData.length - 1].day : null
  const ageDays = newest ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${newest}T00:00:00Z`)) / 86400e3) : Infinity
  const u = usage && Number.isFinite(ageDays) && ageDays <= STALE_DAYS ? usage : null
  const span = u ? { days: u.days, with_data: u.days_with_data } : null
  /** @type {Tile} */
  const checks = u && count(u.tool_calls) && count(u.api_checks)
    ? { key: 'checks', n: u.tool_calls + u.api_checks, span }
    : { key: 'checks', n: null, reason: 'not counted right now' }
  /** @param {unknown} d */
  const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d))
  /** @param {unknown} d */
  const dayAge = (d) => isDay(d) ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86400e3) : Infinity
  /** @type {Record<string, any>} */
  const a = agents || {}
  const win = count(a.window_days) && a.window_days > 0 ? a.window_days : WINDOW_DAYS
  const agentsOk = count(a.count) && count(a.days_counted) && a.days_counted >= 1 && dayAge(a.last_day) <= STALE_DAYS
  /** @type {Tile} */
  const agentsTile = agentsOk
    ? {
        key: 'agents',
        n: a.count,
        atLeast: a.at_least === true,
        days: Math.min(a.days_counted, win),
        whole: a.days_counted >= win,
        since: isDay(a.since) ? a.since : null,
        definition: typeof a.definition === 'string' && a.definition ? a.definition : AGENT_DEFINITION,
        named: u && count(u.apps) ? u.apps : null,
        known: u && Array.isArray(u.apps_known) ? u.apps_known : [],
        checked: calledCheckOf(a),
      }
    : { key: 'agents', n: null, reason: a.count == null && typeof a.reason === 'string' && a.reason ? a.reason : 'not counted right now' }
  const tokens = tokensTileOf(lists)
  const ims = (Array.isArray(impostors) ? impostors.filter(Boolean) : []).filter((i) => !Array.isArray(lookalikeChains) || lookalikeChains.includes(i.chain))
  const impOk = ims.length > 0 && ims.every((i) => count(i.items) && !i.error)
  const per = ims.map((i) => ({ chain: i.chain, n: Number(i.items) }))
  /** @type {Tile} */
  const lookalikes = impOk
    ? { key: 'lookalikes', n: per.reduce((s, i) => s + i.n, 0), chains: ims.map((i) => i.chain), per }
    : { key: 'lookalikes', n: null, reason: 'not published right now' }
  return [checks, agentsTile, tokens, lookalikes]
}

/**
 * How many of the agents ran a check, from the status's count_called_check: { n, days, since, atLeast } with a whole
 * number no larger than the count, { n: null, since } while it is counting its first day, { n: null, reason } when the
 * status says why not, or null when the status has no such field (an older server): then the title says nothing of it.
 * @param {Record<string, any> | null | undefined} a
 * @returns {CalledCheck | null}
 */
export function calledCheckOf (a) {
  if (!a || !('count_called_check' in a)) return null
  const since = /^\d{4}-\d{2}-\d{2}$/.test(String(a.called_check_since)) ? a.called_check_since : null
  if (count(a.count_called_check) && count(a.called_check_days) && a.called_check_days >= 1 && count(a.count) && a.count_called_check <= a.count) {
    return { n: a.count_called_check, days: a.called_check_days, since, atLeast: a.called_check_at_least === true }
  }
  if (a.count_called_check == null && since && /^counting since /.test(String(a.called_check_reason))) return { n: null, since }
  return { n: null, reason: typeof a.called_check_reason === 'string' && a.called_check_reason ? a.called_check_reason : 'not counted right now' }
}

/**
 * The sentence on checks in /status's title (owner, 11.12). The front card drew the check count as its agents cell from
 * 23.12 until the home cut (24.12), which took that cell off the page.
 * @param {CalledCheck | null | undefined} c
 * @param {number} days
 */
export function calledCheckText (c, days) {
  if (!c) return ''
  if (c.n == null) return c.since ? ` Which of them ran a check: counting since ${c.since}.` : ` Which of them ran a check: not counted (${c.reason}).`
  const m = `${c.atLeast ? 'at least ' : ''}${fmt(c.n)}`
  // Checks counted over fewer days than the count: say so, and do not call everyone else discovery.
  return Number(c.days) >= days
    ? ` ${m} of them ran a check; the rest connected or listed tools (catalogs, scanners).`
    : ` ${m} of them ran a check in the ${c.days} day${c.days === 1 ? '' : 's'} checks have been counted${c.since ? ` (since ${c.since})` : ''}; the others connected or listed tools, or came before that.`
}

/**
 * The issuer tokens, summed: THE ONE SUM, for the card's third cell and for /status's issuer lists (owner, 09.12: the
 * two must never differ). Every list fresh and read without error, else no number and why.
 * @param {IssuerList[] | null | undefined} lists
 * @returns {Tile}
 */
export function tokensTileOf (lists) {
  const ls = Array.isArray(lists) ? lists.filter(Boolean) : []
  const listsOk = ls.length > 0 && ls.every((l) => count(l.records) && !l.error)
  return listsOk
    ? { key: 'tokens', n: ls.reduce((s, l) => s + Number(l.records), 0), lists: ls }
    : { key: 'tokens', n: null, reason: 'list not read right now' }
}

/** @type {Record<string, string>} */
const CHAIN_NAME = { base: 'Base', robinhood: 'Robinhood Chain' }
/** @param {string} c */
const chainName = (c) => CHAIN_NAME[c] || String(c)
/** @param {string} i */
const issuerName = (i) => /** @type {Record<string, { label: string }>} */ (ISSUERS)[i]?.label || String(i)
/** "Coinbase's and Dinari's on Base, Robinhood's and Ondo's on Robinhood Chain": the lists, by chain, in the order given. */
/** @param {IssuerList[]} ls */
function listsPhrase (ls) {
  /** @type {Map<string, string[]>} */
  const by = new Map()
  for (const l of ls) { if (!by.has(l.chain)) by.set(l.chain, []); by.get(l.chain)?.push(`${issuerName(l.issuer)}'s${count(l.records) ? ` (${fmt(l.records)})` : ''}`) }
  return [...by].map(([c, names]) => `${names.join(' and ')} on ${chainName(c)}`).join(', ')
}
/** @param {string[]} xs */
const andList = (xs) => xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`

/**
 * "in the last 30 days", or, while the counts do not cover the window, "in the last 12 days we have counts for".
 * @param {{ days: number, with_data: number } | null | undefined} s
 */
function spanText (s) {
  if (!s) return `in the last ${WINDOW_DAYS} days`
  return s.with_data >= s.days ? `in the last ${s.days} days` : `in the last ${s.with_data} day${s.with_data === 1 ? '' : 's'} we have counts for`
}

/** What each cell is, in the words its title and hidden line use: "checks: not counted (...)". */
const TILE_NAME = Object.freeze({ checks: 'checks', tokens: 'issuer tokens', lookalikes: 'open look-alikes' })
/** The short label under each number (owner and lead, 23.12: "it looks uneven, not centred"): one or two words, so
 * every label stands on one line wherever the cells stand in a row. No window in it (owner, 14.12) and no sums: what it
 * counts, over which window, which lists and which chains, is in the cell's title, its hidden line and on /status
 * ("How we count"); the label says nothing those do not. */
const TILE_LABEL = Object.freeze({ checks: 'checks', tokens: 'issuer tokens', lookalikes: 'look-alikes' })
/** The cells the strip draws, in order (owner, 24.12: the agents cell left the home page; /status keeps the count). */
export const STRIP_KEYS = Object.freeze(/** @type {const} */ (['checks', 'tokens', 'lookalikes']))

/**
 * One cell of the card (owner, 09.12: compact, a number and two to four words; the detail is on /status and in the
 * cell's title, and whole for a screen reader in a hidden line). A source not read gives a dash and "not counted".
 * @param {Tile & { key: 'checks' | 'tokens' | 'lookalikes' }} t
 */
function cellHtml (t) {
  if (t.n == null) {
    const why = `${TILE_NAME[t.key]}: not counted (${t.reason}).`
    return `<div class="ts-cell ts-${t.key} ts-off" title="${esc(why)}"><b class="ts-n">${DASH}</b><span class="ts-label" aria-hidden="true">${esc(TILE_LABEL[t.key])} · not counted</span><span class="ts-sr">${esc(why)}</span></div>`
  }
  const short = TILE_LABEL[t.key]
  const said = ({
    checks: `MCP tool calls and API checks answered ${spanText(t.span)}, from our own request logs: not on chain.`,
    tokens: `Tokens on the issuers' own lists, every chain: ${listsPhrase(t.lists || [])}, each read within its freshness limit. A stock on two lists is two tokens.`,
    lookalikes: `Open look-alikes on our published lists, as published now, not all-time: ${andList((t.per || []).map((p) => `${fmt(p.n)} on ${chainName(p.chain)}`))}.`,
  })[t.key]
  // A capped day makes the count a floor: "+" beside the number, "at least" in its title.
  const shown = `${fmt(t.n)}${t.atLeast ? '+' : ''}`
  // The number on screen is hidden from a screen reader (outside review of #757): app.js rolls its digits, and the
  // hidden line after it already says the whole figure, so a reader never hears a partial number, nor the figure twice.
  return `<div class="ts-cell ts-${t.key}" title="${esc(said)}"><b class="ts-n" aria-hidden="true" data-n="${t.n}">${esc(shown)}</b><span class="ts-label" aria-hidden="true">${esc(short)}</span><span class="ts-sr">${esc(shown)}: ${esc(said)}</span></div>`
}

/** The tiles the strip draws, in STRIP_KEYS order: the agents tile, given or not, is never one of them. @param {Tile[]} tiles */
const drawn = (tiles) => /** @type {(Tile & { key: 'checks' | 'tokens' | 'lookalikes' })[]} */ (STRIP_KEYS.map((k) => tiles.find((t) => t && t.key === k)).filter(Boolean))
/** The card, whole: replaces the placeholder in index.html. One "How we count" for all its cells, to /status, on its own
 * centred line under them; beside it one green dot for the whole strip, only while every number it draws is one read
 * within its freshness limit (lead, 23.12: one dot per column sat at four heights and said nothing more).
 * @param {Tile[]} tiles */
export function trustStripHtml (tiles) {
  const cells = drawn(tiles)
  const dot = cells.length > 0 && cells.every((t) => t.n != null) ? '<span class="ts-dot" title="Every number here was read within its freshness limit" aria-hidden="true"></span>' : ''
  return `<div class="trust" id="trust" role="group" aria-label="Proof of Stock in numbers"><div class="ts-grid">${cells.map(cellHtml).join('')}</div><p class="ts-foot">${dot}<a class="ts-how" href="status">How we count</a></p></div><!--/trust-->`
}

/** Between these two marks in index.html stands the look-alikes line (the home cut, owner 24.12). */
export const LOOK_LINE_SLOT = /<!--look-line-->[\s\S]*?<!--\/look-line-->/
/**
 * The line that stands where the look-alike board was: the strip's own look-alike figure, on the chains it counts, and
 * the way to them. Null while that tile has no number: the page then keeps its line with no figure.
 * @param {Tile[]} tiles  trustStripOf's tiles
 * @returns {string | null}
 */
export function lookLineHtml (tiles) {
  const t = (Array.isArray(tiles) ? tiles : []).find((x) => x && x.key === 'lookalikes')
  if (!t || t.n == null || !Array.isArray(t.chains) || !t.chains.length) return null
  return `<!--look-line--><p class="cut-line cut-look sec" id="findings"><span class="old-anchor" id="board-title"></span><b>${esc(fmt(t.n))}</b> open look-alike${t.n === 1 ? '' : 's'} on ${esc(andList(t.chains.map(chainName)))}, each with its evidence. <a class="inline-link" href="impostors">See them on Look-alikes →</a></p><!--/look-line-->`
}
/** @param {unknown} html @param {string | null | undefined} lineHtml */
export function withLookLine (html, lineHtml) {
  return lineHtml ? String(html).replace(LOOK_LINE_SLOT, () => lineHtml) : String(html)
}

/** The placeholder in index.html, replaced whole up to its closing marker. It already shows a dash in each cell. */
export const STRIP_PLACEHOLDER = /<div class="trust" id="trust"[^>]*>[\s\S]*?<\/div><!--\/trust-->/
/** @param {unknown} html @param {string | null | undefined} stripHtml */
export function withTrustStrip (html, stripHtml) {
  return stripHtml ? String(html).replace(STRIP_PLACEHOLDER, () => stripHtml) : html
}
