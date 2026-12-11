// apps/stocks-trust-strip.mjs: the front page's four counts, one compact card in the hero under the agent wire, the
// "trust strip" (owner, 09.12: a number and two to four words each, one "How we count"; the detail in a title).
//
// Each cell is one number the server already holds, written into the landing when it is built: the browser fetches
// nothing for them, and a small script in app.js only counts up to the number already in the markup, never under
// prefers-reduced-motion and not at all without script. Nothing numeric is in git: index.html carries the card with a
// dash in every cell, so a copy the server did not build is honest.
//
//   1. Checks answered: MCP tool calls plus API checks over the window (usageOf: tool_calls + api_checks). Our own
//      request logs; there is no on-chain proof of it, and the cell's detail says so.
//   2. AI agents: the count GET /api/status/agents gives (apps/stocks-agent-count.mjs, #416): every program that called
//      MCP or the API, once per address and user agent, our own monitors left out (owner, 09.12: the general count, not
//      only the apps that name themselves). This cell is the one place the page shows it: the line that showed it under
//      "Ask it from your agent" was folded in here, so the page cannot show two numbers for one thing. The label says
//      the days counted while the store is younger than the window; the title carries the definition and, as small
//      print, how many apps named themselves over the summaries' window (usageOf: apps). Owner, 11.12: the title (and the
//      hidden line a screen reader reads) also says how many of them ran a check (count_called_check), never on screen:
//      "M of them ran a check, the rest connected or listed tools". Before that count has a whole day it says
//      "counting since <date>"; with no such field it says nothing of checks. Never a number the status did not give.
//   3. Tokens covered: every issuer list we hold, summed (coordinator, 09.12, after the live card summed Base's own list
//      alone): each chain's own issuer list (registry_records, as /api/status gives them) and every co-issuer list on
//      it (co_lists: Dinari on Base, Ondo on Robinhood Chain), whether or not the page shows the chain. A stock on two
//      lists is two tokens, so the label says tokens, not stocks; the title names the lists.
//   4. Look-alikes flagged: the published lists of every chain (publishedImpostors), as published now, not all-time;
//      the title names the chains.
//
// WHEN A SOURCE CANNOT BE READ the tile shows a dash and why, never a number we did not count:
//   1:   no daily summary in the window, or the newest one is more than STALE_DAYS old: "not counted right now".
//   2:   the agent count has no number (its own reason), or its newest day with an agent is more than STALE_DAYS old.
//   3:   any list not fresh or its last read failed: "list not read right now" for the whole tile, since a partial sum
//        would look like a real total.
//   4:   any chain's published list refused (an issuer list it is checked against is stale): "not published right now".
// A number on screen is one read within its freshness limit, and only such a number has the green dot beside it.

import { namesPhrase } from './stocks-status.mjs'
import { AGENT_DEFINITION } from './stocks-agent-count.mjs'
import { ISSUERS } from '../evm/core/stocks/issuers.mjs'

export const WINDOW_DAYS = 30
export const STALE_DAYS = 2
const DASH = '&mdash;'
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const fmt = (n) => Number(n).toLocaleString('en-US')
const count = (v) => Number.isInteger(v) && v >= 0

/**
 * The four tiles as data. Each is { key, n } with a whole number, or { key, n: null, reason }.
 * @param {object}   p
 * @param {object[]} p.days        dailySummaries() over the window, oldest first: { day, summary | null }
 * @param {object}   p.usage       usageOf(p.days), or null
 * @param {object}   p.agents      the agent count's status(), as GET /api/status/agents gives it, or null
 * @param {object[]} p.lists       every issuer list held: { chain, issuer, records: number | null (null: not fresh), error }
 * @param {object[]} p.impostors   every chain's published look-alike list: { chain, items: number } or { chain, error }
 * @param {string}   p.today       YYYY-MM-DD (UTC)
 */
export function trustStripOf ({ days = [], usage = null, agents = null, lists = [], impostors = [], today }) {
  const withData = (Array.isArray(days) ? days : []).filter((d) => d && d.summary && /^\d{4}-\d{2}-\d{2}$/.test(String(d.day)))
  const newest = withData.length ? withData[withData.length - 1].day : null
  const ageDays = newest ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${newest}T00:00:00Z`)) / 86400e3) : Infinity
  const usageOk = usage && Number.isFinite(ageDays) && ageDays <= STALE_DAYS
  const span = usageOk ? { days: usage.days, with_data: usage.days_with_data } : null
  const checks = usageOk && count(usage.tool_calls) && count(usage.api_checks)
    ? { key: 'checks', n: usage.tool_calls + usage.api_checks, span }
    : { key: 'checks', n: null, reason: 'not counted right now' }
  const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d))
  const dayAge = (d) => isDay(d) ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86400e3) : Infinity
  const a = agents || {}
  const win = count(a.window_days) && a.window_days > 0 ? a.window_days : WINDOW_DAYS
  const agentsOk = count(a.count) && count(a.days_counted) && a.days_counted >= 1 && dayAge(a.last_day) <= STALE_DAYS
  const agentsTile = agentsOk
    ? {
        key: 'agents',
        n: a.count,
        atLeast: a.at_least === true,
        days: Math.min(a.days_counted, win),
        whole: a.days_counted >= win,
        since: isDay(a.since) ? a.since : null,
        definition: typeof a.definition === 'string' && a.definition ? a.definition : AGENT_DEFINITION,
        named: usageOk && count(usage.apps) ? usage.apps : null,
        known: usageOk && Array.isArray(usage.apps_known) ? usage.apps_known : [],
        checked: calledCheckOf(a),
      }
    : { key: 'agents', n: null, reason: a.count == null && typeof a.reason === 'string' && a.reason ? a.reason : 'not counted right now' }
  const tokens = tokensTileOf(lists)
  const ims = Array.isArray(impostors) ? impostors.filter(Boolean) : []
  const impOk = ims.length > 0 && ims.every((i) => count(i.items) && !i.error)
  const lookalikes = impOk
    ? { key: 'lookalikes', n: ims.reduce((s, i) => s + i.items, 0), chains: ims.map((i) => i.chain) }
    : { key: 'lookalikes', n: null, reason: 'not published right now' }
  return [checks, agentsTile, tokens, lookalikes]
}

/**
 * How many of the agents ran a check, from the status's count_called_check: { n, days, since, atLeast } with a whole
 * number no larger than the count, { n: null, since } while it is counting its first day, { n: null, reason } when the
 * status says why not, or null when the status has no such field (an older server): then the title says nothing of it.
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

/** The title's sentence on checks (owner, 11.12): only in the title and the hidden line, never a second number on screen. */
export function calledCheckText (c, days) {
  if (!c) return ''
  if (c.n == null) return c.since ? ` Which of them ran a check: counting since ${c.since}.` : ` Which of them ran a check: not counted (${c.reason}).`
  const m = `${c.atLeast ? 'at least ' : ''}${fmt(c.n)}`
  // Checks counted over fewer days than the count: say so, and do not call everyone else discovery.
  return c.days >= days
    ? ` ${m} of them ran a check; the rest connected or listed tools (catalogs, scanners).`
    : ` ${m} of them ran a check in the ${c.days} day${c.days === 1 ? '' : 's'} checks have been counted${c.since ? ` (since ${c.since})` : ''}; the others connected or listed tools, or came before that.`
}

/**
 * The issuer tokens, summed: THE ONE SUM, for the card's third cell and for /status's issuer lists (owner, 09.12: the
 * two must never differ). Every list fresh and read without error, else no number and why.
 */
export function tokensTileOf (lists) {
  const ls = Array.isArray(lists) ? lists.filter(Boolean) : []
  const listsOk = ls.length > 0 && ls.every((l) => count(l.records) && !l.error)
  return listsOk
    ? { key: 'tokens', n: ls.reduce((s, l) => s + l.records, 0), lists: ls }
    : { key: 'tokens', n: null, reason: 'list not read right now' }
}

const CHAIN_NAME = { base: 'Base', robinhood: 'Robinhood Chain' }
const chainName = (c) => CHAIN_NAME[c] || String(c)
const issuerName = (i) => ISSUERS[i]?.label || String(i)
/** "Coinbase's and Dinari's on Base, Robinhood's and Ondo's on Robinhood Chain": the lists, by chain, in the order given. */
function listsPhrase (ls) {
  const by = new Map()
  for (const l of ls) { if (!by.has(l.chain)) by.set(l.chain, []); by.get(l.chain).push(`${issuerName(l.issuer)}'s`) }
  return [...by].map(([c, names]) => `${names.join(' and ')} on ${chainName(c)}`).join(', ')
}
const andList = (xs) => xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`

/** "in the last 30 days", or, while the counts do not cover the window, "in the last 12 days we have counts for". */
function spanText (s) {
  if (!s) return `in the last ${WINDOW_DAYS} days`
  return s.with_data >= s.days ? `in the last ${s.days} days` : `in the last ${s.with_data} day${s.with_data === 1 ? '' : 's'} we have counts for`
}
/** The window in the short label: "30 d", or the real number of days with counts. */
const spanShort = (s) => `${s ? Math.min(s.with_data, s.days) : WINDOW_DAYS} d`

/**
 * One cell of the card (owner, 09.12: compact, a number and two to four words; the detail is on /status and in the
 * cell's title, and whole for a screen reader in a hidden line). A source not read gives a dash and "not counted".
 */
function cellHtml (t) {
  if (t.n == null) {
    const name = { checks: 'checks', agents: 'AI, bots', tokens: 'issuer tokens', lookalikes: 'look-alikes now' }[t.key]
    const why = `${name}: not counted (${t.reason}).`
    return `<div class="ts-cell ts-${t.key} ts-off" title="${esc(why)}"><b class="ts-n">${DASH}</b><span class="ts-label" aria-hidden="true">${esc(name)} · not counted</span><span class="ts-sr">${esc(why)}</span></div>`
  }
  const short = { checks: `checks, ${spanShort(t.span)}`, agents: `AI, bots, ${t.days} d`, tokens: 'issuer tokens', lookalikes: 'look-alikes now' }[t.key]
  // The apps that named themselves are small print under the general count (owner, 09.12), over the summaries' window.
  const named = t.named == null ? '' : ` Of them, ${fmt(t.named)} app${t.named === 1 ? '' : 's'} named ${t.named === 1 ? 'itself' : 'themselves'}${t.known && t.known.length ? `, among them ${namesPhrase(t.known)}` : ''}.`
  const window = t.whole ? `in the last ${t.days} days` : `in the ${t.days} day${t.days === 1 ? '' : 's'} counted so far${t.since ? ` (since ${t.since})` : ''}`
  const said = {
    checks: `MCP tool calls and API checks answered ${spanText(t.span)}, from our own request logs: not on chain.`,
    // "AI, bots" (owner, 09.12): the count is every program that called us, not only agents, and the title says so.
    agents: `${t.atLeast ? 'At least this many programs' : 'Programs'} called our API or MCP ${window}: AI agents, catalogs and scanners, counted once per address and user agent; our own monitors left out.${calledCheckText(t.checked, t.days)}${named}`,
    tokens: `Tokens on the issuers' own lists: ${listsPhrase(t.lists || [])}, each read within its freshness limit. A stock on two lists is two tokens.`,
    lookalikes: `Look-alikes on our published lists for ${andList((t.chains || []).map(chainName))}, as published now, not all-time.`,
  }[t.key]
  // A capped day makes the count a floor: "+" beside the number, "at least" in its title.
  const shown = `${fmt(t.n)}${t.atLeast ? '+' : ''}`
  return `<div class="ts-cell ts-${t.key}" title="${esc(said)}"><b class="ts-n" data-n="${t.n}">${esc(shown)}</b><span class="ts-label" aria-hidden="true"><span class="ts-dot"></span>${esc(short)}</span><span class="ts-sr">${esc(shown)}: ${esc(said)}</span></div>`
}

/** The card, whole: replaces the placeholder in index.html. One "How we count" for all four, to /status. */
export function trustStripHtml (tiles) {
  return `<div class="trust" id="trust" role="group" aria-label="Proof of Stock in numbers"><div class="ts-grid">${tiles.map(cellHtml).join('')}</div><a class="ts-how" href="status">How we count</a></div><!--/trust-->`
}

/** The placeholder in index.html, replaced whole up to its closing marker. It already shows a dash in each cell. */
export const STRIP_PLACEHOLDER = /<div class="trust" id="trust"[^>]*>[\s\S]*?<\/div><!--\/trust-->/
export function withTrustStrip (html, stripHtml) {
  return stripHtml ? String(html).replace(STRIP_PLACEHOLDER, () => stripHtml) : html
}
