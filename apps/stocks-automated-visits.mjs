// @ts-check
// apps/stocks-automated-visits.mjs: which of a day's "people" were automated browsers (owner, 25.12).
//
// A PERSON on /stats is a daily pseudonym whose page ran its script in a browser (scripts/stocks/analytics-report.mjs).
// A program that drives a real browser runs the script too, sends a browser user agent and passes the bot rules
// (apps/stocks-analytics.mjs BOT_UA). Such a wave loads the landing page alone, from no link, and leaves within
// seconds. This module names those visitor-days, so the summary counts them under "Not people" as AUTOMATED_LABEL and
// the dashboard shows the wave instead of counting it as readers.
//
// THE DECISION RULE (written down here and in deployment/STATS.md "Automated browsers" before any count relied on it).
// A visitor-day is an automated browser when ALL of these hold over that UTC day's rows of its pseudonym:
//   1. it would otherwise be a person: at least one view or hide beacon from a browser user agent;
//   2. landing only: every row of it (page loads, beacons, actions) is for LANDING_PAGE, "/", and nothing else;
//   3. no link: no row carries a Referer host (`ref_host` on a load row, the beacon's own `ref_host`), no load row
//      carries a utm_source label (`src`, "other" included), and no view names a passport (`symbol` or `token`: a
//      shared link such as /?base=TSLA, opened from an app that sends no Referer, is still a link);
//   4. no recorded action: none but a passive one (PASSIVE_ACTIONS: a section that stayed on screen), and no row of any
//      other kind (an MCP call from the page). Only the actions the page reports count (apps/stocks-analytics.mjs
//      ACTIONS); a click it does not report is not seen;
//   5. a short stay: its hide beacons add up to less than AUTOMATED_DWELL_S visible seconds. A visitor-day with no hide
//      beacon at all reported no time: on a finished day that is a stay of no reported time and counts as short; on
//      the day still running (`complete: false`) the page may still be open, so it stays a person until the day is
//      over.
// Anything that fails one of these stays a person.
//
// What it does NOT read: the country, the user agent, the address. A country is never a reason (a real visitor from
// the same country as a wave, with a link, a second page, a click or a longer stay, still counts), the user agent is
// already judged by the bot rules, and the address is never stored. The network (ASN) is not recorded for page rows,
// so it is not used: the rule is behaviour only. Nothing new is stored for it; it reads the fields the rows already hold,
// so it applies to every day the counter still keeps, from the day's file, when the summary is computed.
//
// Its cost, said plainly:
//   - a real person who came from no link (typed the address, a bookmark, an app that sends no Referer), saw only the
//     landing page, did nothing the page records and left within AUTOMATED_DWELL_S seconds counts here too. That visit
//     read nothing either;
//   - the day still running is judged on the hides so far: a visitor who switched tabs after a few seconds (one short
//     hide) and came back counts as automated until a later hide brings it over the threshold, and stays so if that
//     later hide is lost;
//   - a page left open across midnight with no hide yet reported no time on the earlier day, so it counts as automated
//     there;
//   - before 18.12 load rows carry no `src`, so a utm-tagged visit with no Referer from those days is judged on the
//     other conditions alone.

/** The class's name on /stats, under "Not people". */
export const AUTOMATED_LABEL = 'automated browsers'
/** Under this many visible seconds in the day, summed over its hide beacons, a stay is short (condition 5). */
export const AUTOMATED_DWELL_S = 10
/** The only page an automated visitor-day may have touched (condition 2). */
export const LANDING_PAGE = '/'
/** Actions the page reports without a click: a section stayed half on screen for a second (apps/stocks-web/beacon.js). */
export const PASSIVE_ACTIONS = Object.freeze(new Set(['section']))

const PAGE_KINDS = new Set(['load', 'view', 'hide', 'act'])

/**
 * What one visitor-day did, as far as the rule needs.
 * @typedef {{ beacon: boolean, otherPage: boolean, referred: boolean, tagged: boolean, acted: boolean, hides: number, visible: number }} Trace
 */

/** @param {unknown} v */
const seconds = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0 }

/**
 * Each visitor-day's trace over one day's rows. A row is read as written, never trusted: one without a pseudonym is
 * skipped.
 * @param {Iterable<any>} rows
 * @returns {Map<string, Trace>}
 */
export function traces (rows) {
  /** @type {Map<string, Trace>} */
  const out = new Map()
  for (const r of rows) {
    if (!r || typeof r !== 'object' || typeof r.visitor !== 'string' || !r.visitor) continue
    let t = out.get(r.visitor)
    if (!t) { t = { beacon: false, otherPage: false, referred: false, tagged: false, acted: false, hides: 0, visible: 0 }; out.set(r.visitor, t) }
    if (!PAGE_KINDS.has(r.kind)) { t.acted = true; continue }
    if (r.page !== LANDING_PAGE) t.otherPage = true
    if (typeof r.ref_host === 'string' && r.ref_host) t.referred = true
    if (r.kind === 'load' && r.src != null) t.tagged = true
    // A view of a passport came from a link to it (a bare landing names none): a link, even with no Referer.
    if (r.kind === 'view' && (r.symbol || r.token)) t.referred = true
    if (r.kind === 'act' && !PASSIVE_ACTIONS.has(r.action)) t.acted = true
    if ((r.kind === 'view' || r.kind === 'hide') && r.ua_class === 'browser') t.beacon = true
    if (r.kind === 'hide') { t.hides++; t.visible += seconds(r.visible_s) }
  }
  return out
}

/**
 * Does this visitor-day meet the rule? `complete`: the day is over, so a day with no hide beacon reported no time.
 * @param {Trace} t @param {boolean} complete
 */
export function isAutomated (t, complete) {
  if (!t.beacon || t.otherPage || t.referred || t.tagged || t.acted) return false
  return t.hides ? t.visible < AUTOMATED_DWELL_S : complete
}

/**
 * The pseudonyms of one day's automated browsers (the rule above). `complete: false` for the day still running.
 * @param {Iterable<any>} rows @param {{ complete?: boolean }} [o]
 * @returns {Set<string>}
 */
export function automatedVisitors (rows, { complete = true } = {}) {
  const out = new Set()
  for (const [v, t] of traces(rows)) if (isAutomated(t, complete)) out.add(v)
  return out
}
