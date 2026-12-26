#!/usr/bin/env node
// scripts/stocks/analytics-report.mjs: the visit counter's daily summary (apps/stocks-analytics.mjs), as markdown.
//   node scripts/stocks/analytics-report.mjs [--dir /var/lib/stp-analytics] [--days 7]
// Aggregates only: no pseudonym, address or user agent is printed.
//
// A PERSON is a pseudonym whose page sent a beacon (its script ran) from a browser user agent. A page the server sent with
// no beacon after it is a bot, a link preview, or a visitor whose browser blocks scripts; those are counted apart.
// Since 25.12 a beacon is not enough on its own: a visitor-day that meets the rule of apps/stocks-automated-visits.mjs
// (the landing page alone, from no link, nothing done, under 10 visible seconds) is an automated browser, counted
// apart as `automated_browsers` and in none of the people's numbers (people, 30 s+, time, pages, countries, referrers,
// passports, actions). The rule reads the fields the rows already hold, so it applies to every day still kept.
// Time on a page is the sum of its visible seconds; a page closed without a hide beacon adds nothing.

import fs from 'node:fs'
import path from 'node:path'
import { isEntryPoint } from '../lib/invoked-directly.mjs'
import { isAnswerCode } from '../../evm/core/stocks/answer-codes.mjs'
import { SOURCE_LABELS, BOT_GROUP, aiRefLabel } from '../../apps/stocks-analytics.mjs'
import { automatedVisitors } from '../../apps/stocks-automated-visits.mjs'

const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
const top = (m, n = 10) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n)
const inc = (m, k, by = 1) => m.set(k, (m.get(k) || 0) + by)

const ACTION_LABEL = { section: 'sections seen (a second on screen)', chip: 'buttons under the headline', search: 'searches (kind:outcome)', command: 'commands typed', faq: 'questions opened', copy: 'copied', out: 'links out', tab: 'chain switch', board: 'board rows opened' }

/**
 * A client that names itself a checker: a catalogue, registry, uptime or health checker, prober, scanner or reviewer
 * (owner, 21.11: "show it without the catalogues"). This is a VIEW, not the split: discovery and use above still go by
 * what an agent did. A name is what a client chose to send, so this undercounts checkers (a new one with a plain name
 * passes as an agent, and so does one that sends no name) and never hides a real agent that names itself plainly. Words,
 * not a list of names, so a new "foo-probe" is caught the day it appears; the few catalogues with no such word are named.
 */
export const CHECKER_NAME = /probe|prober|check|health|liveness|uptime|monitor|beat|catalog|registry|census|crawl|scout|inspector|audit|verif|review|research|rank|playground|incremental|collector|recon|scan|index|^glama\b/i
export const isCheckerName = (name) => typeof name === 'string' && CHECKER_NAME.test(name)

/**
 * One day's product numbers (owner, 08.12; /stats "Product, per week"): which apps called and how often, what the
 * answers that decide about a token said, and which sites embedded an image of ours. Only what a week needs to count
 * distinct apps and hosts across days: labels and counts, no pseudonym.
 *   apps      [[app, calls]]: an MCP tool call or an api row is a call; an app is its `app` label, with the network
 *             label beside it when the row has one, so one name on two networks is two apps. A checker by name
 *             (isCheckerName) and a row with no app (a browser, a crawler) are left out, and so are their verdicts.
 *   verdicts  { class: answers } over the same calls
 *   embeds    [[host, loads]]: one per image and host and day as the row is written
 *   referrals [[label, visitors]] (load rows since 18.12; null for a day whose load rows have no `src`): distinct
 *             browser visitors of the day per label of where they came
 *             from, the page URL's utm_source label (`src`) or, when it has none on the list, the AI assistant whose site
 *             is the Referer's host (aiRefLabel of `ref_host`). One label per load, so a visit that carries both counts
 *             once. A label off the closed lists is not counted: a row is read as written, never trusted.
 *   bots      [[label, loads]]: page loads by a bot, by its crawler label (`bot`, load rows since 18.12)
 */
export function productOfRows (rows) {
  const apps = new Map(), verdicts = {}, embeds = new Map(), referrals = new Map(), bots = new Map()
  let labelled = false // a load row of the day has the labels' fields: a day before 18.12 has none, and says so with null
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue
    if (r.kind === 'load') {
      if ('src' in r) labelled = true
      const src = typeof r.src === 'string' && SOURCE_LABELS.includes(r.src) ? r.src : null
      const label = src && src !== 'other' ? src : aiRefLabel(typeof r.ref_host === 'string' ? r.ref_host : '') || src
      // People only: a crawler that follows a link tagged utm_source=chatgpt.com is no referral (outside review, 18.12).
      if (label && r.ua_class === 'browser' && typeof r.visitor === 'string') { if (!referrals.has(label)) referrals.set(label, new Set()); referrals.get(label).add(r.visitor) }
      if (r.ua_class === 'bot' && typeof r.bot === 'string' && Object.hasOwn(BOT_GROUP, r.bot)) inc(bots, r.bot)
      continue
    }
    if (r.kind === 'embed') { if (typeof r.host === 'string' && r.host) embeds.set(r.host, 1); continue } // a host counts once a day
    const call = r.kind === 'api' || (r.kind === 'mcp' && (r.method === 'tools/call' || r.tool != null))
    if (!call || typeof r.app !== 'string' || !r.app || isCheckerName(r.app)) continue
    inc(apps, typeof r.net === 'string' && r.net ? `${r.app} · ${r.net}` : r.app)
    if (r.verdicts && typeof r.verdicts === 'object') for (const [c, n] of Object.entries(r.verdicts)) { const k = Math.floor(Number(n)); if (k > 0) verdicts[c] = (verdicts[c] || 0) + k }
  }
  return { apps: top(apps, 1000), verdicts, embeds: top(embeds, 1000), referrals: labelled ? top(new Map([...referrals].map(([k, v]) => [k, v.size])), 1000) : null, bots: labelled ? top(bots, 1000) : null }
}

/**
 * One day's rows → its summary. Exported for the tests. `complete`: the day is over (dailySummaries passes false for
 * today), which the automated-browser rule needs for a visit that reported no time yet.
 */
export function summarise (rows, { complete = true } = {}) {
  // Decided first, over the whole day: a visitor-day's class needs all of its rows (apps/stocks-automated-visits.mjs).
  const automated = automatedVisitors(rows, { complete })
  const automatedCountries = new Map(), automatedPlaced = new Set()
  const people = new Set(), loads = new Map(), loadVisitors = new Map()
  const views = new Map(), timeByVisitorPage = new Map(), tokens = new Map(), refs = new Map(), countries = new Map()
  // Where page loads came from, by the Referer's host the server saw (load rows since 10.12): distinct visitors per
  // host, every class (a bot's loads too), so a spike shows its source. Null for a day whose rows predate the field.
  const loadRefs = new Map()
  let loadRefsKept = false
  const mcpCalls = new Map(), mcpClients = new Map(), mcpVisitors = new Set()
  // The answer code of each tool call, as tool:code (apps/stocks-analytics.mjs mcpCodeOf; rows since 15.12). A code off
  // the closed list is not counted: a row is read as written, never trusted.
  const mcpCodes = new Map()
  // Discovery or use, decided by what an agent DID in the day, never by its name: a catalogue or health checker that
  // connects, lists the tools and leaves is discovery; an agent that called a tool is use. A name list would go stale
  // the day a new crawler appears, and a crawler can call itself anything. The client name stays a label only.
  const mcpRows = [], mcpUsers = new Set()
  const apiRows = [], apiRoutes = new Map(), apiNamed = new Map()
  const isToolCall = (r) => r.method === 'tools/call' || r.tool != null
  const actions = new Map() // action → Map(value → people who did it); a person counts once per action and value
  for (const r of rows) {
    if (r.kind === 'api') { apiRows.push(r); inc(apiRoutes, r.route); if (r.client) inc(apiNamed, r.client); continue }
    if (r.kind === 'load') {
      inc(loads, r.ua_class); if (!loadVisitors.has(r.ua_class)) loadVisitors.set(r.ua_class, new Set()); loadVisitors.get(r.ua_class).add(r.visitor)
      if ('ref_host' in r) loadRefsKept = true
      if (typeof r.ref_host === 'string' && r.ref_host) { if (!loadRefs.has(r.ref_host)) loadRefs.set(r.ref_host, new Set()); loadRefs.get(r.ref_host).add(r.visitor) }
    }
    else if ((r.kind === 'view' || r.kind === 'hide' || r.kind === 'act') && automated.has(r.visitor)) {
      // Not people: counted once, by country, and in no number of the people's below.
      if (!automatedPlaced.has(r.visitor) && r.country) { automatedPlaced.add(r.visitor); inc(automatedCountries, r.country) }
    }
    else if ((r.kind === 'view' || r.kind === 'hide') && r.ua_class === 'browser') {
      if (!people.has(r.visitor) && r.country) inc(countries, r.country)
      people.add(r.visitor)
      if (r.kind === 'view') {
        inc(views, r.page)
        if (r.chain && (r.token || r.symbol)) inc(tokens, `${r.chain}:${r.symbol || r.token}`)
        if (r.ref_host) inc(refs, r.ref_host)
      } else {
        const k = r.visitor + ' ' + r.page
        timeByVisitorPage.set(k, (timeByVisitorPage.get(k) || 0) + (r.visible_s || 0))
      }
    } else if (r.kind === 'act' && r.ua_class === 'browser') {
      if (!actions.has(r.action)) actions.set(r.action, new Map())
      const m = actions.get(r.action); if (!m.has(r.value)) m.set(r.value, new Set()); m.get(r.value).add(r.visitor)
    } else if (r.kind === 'mcp') {
      mcpVisitors.add(r.visitor)
      inc(mcpCalls, r.tool ? `tools/call ${r.tool}` : r.method)
      if (r.tool && isAnswerCode(r.code)) inc(mcpCodes, `${r.tool}:${r.code}`)
      if (r.client) inc(mcpClients, r.client)
      mcpRows.push(r)
      if (isToolCall(r)) mcpUsers.add(r.visitor)
    }
  }
  // The view without checkers: an agent is a checker when any of its rows that day sent a checker name.
  const checkers = new Set(mcpRows.filter((r) => isCheckerName(r.client)).map((r) => r.visitor))
  const agentRows = mcpRows.filter((r) => !checkers.has(r.visitor))
  const agentUsers = new Set([...mcpUsers].filter((v) => !checkers.has(v)))
  const agentNames = new Map()
  // Where each of them called from (owner, 08.12: "who is this?"): the network's owner as the row carries it
  // (apps/stocks-asn.mjs), never an address, counted in agents per name, "(no name)" included. An agent with no network
  // on any row (no table on the host, a day before this existed, an address no range holds) is in no network's count.
  const agentNets = new Map()
  for (const v of agentUsers) {
    const name = (mcpRows.find((r) => r.visitor === v && r.client) || {}).client || '(no name)'
    inc(agentNames, name)
    const net = (mcpRows.find((r) => r.visitor === v && typeof r.net === 'string' && r.net) || {}).net
    if (!net) continue
    if (!agentNets.has(name)) agentNets.set(name, new Map())
    inc(agentNets.get(name), net)
  }
  const timeByPage = new Map(), perPerson = new Map()
  for (const [k, s] of timeByVisitorPage) {
    const [v, page] = k.split(' ')
    if (!timeByPage.has(page)) timeByPage.set(page, [])
    timeByPage.get(page).push(s)
    perPerson.set(v, (perPerson.get(v) || 0) + s)
  }
  const totals = [...perPerson.values()]
  const browsersLoaded = loadVisitors.get('browser')?.size || 0
  return {
    people: people.size,
    engaged: totals.filter((s) => s >= 30).length,
    median_visible_s: median(totals),
    // A browser that loaded a page and is neither a person nor an automated browser (both sent beacons).
    browsers_without_beacon: Math.max(0, browsersLoaded - [...(loadVisitors.get('browser') || [])].filter((v) => people.has(v) || automated.has(v)).length),
    automated_browsers: automated.size,
    automated_countries: top(automatedCountries, 5),
    loads: Object.fromEntries(loads), bots: loadVisitors.get('bot')?.size || 0, tools: loadVisitors.get('tool')?.size || 0,
    views: top(views, 15), time_by_page: [...timeByPage.entries()].map(([p, a]) => [p, a.length, median(a), Math.max(...a)]).sort((a, b) => b[1] - a[1]).slice(0, 15),
    tokens: top(tokens, 15), refs: top(refs), countries: top(countries),
    load_refs: loadRefsKept ? top(new Map([...loadRefs].map(([h, v]) => [h, v.size])), 15) : null,
    actions: Object.fromEntries([...actions.entries()].map(([a, m]) => [a, [...m.entries()].map(([v, s]) => [v, s.size]).sort((x, y) => y[1] - x[1])])),
    mcp_clients: mcpVisitors.size, mcp_calls: top(mcpCalls, 15), mcp_client_names: top(mcpClients), mcp_codes: top(mcpCodes, 40),
    // Counted from the rows, not from mcp_calls, which keeps only its top 15 keys and would undercount.
    mcp_requests: mcpRows.length,
    // Programs calling the data routes (apps/stocks-analytics.mjs api): browsers and our own exam leave no row.
    api_requests: apiRows.length,
    api_clients: new Set(apiRows.map((r) => r.visitor)).size,
    api_checks: apiRows.filter((r) => r.route === 'verify').reduce((a, r) => a + (Number(r.n) || 1), 0),
    api_routes: top(apiRoutes, 10),
    api_named_clients: top(apiNamed),
    mcp_use_requests: mcpRows.filter((r) => mcpUsers.has(r.visitor)).length,
    mcp_discovery_requests: mcpRows.filter((r) => !mcpUsers.has(r.visitor)).length,
    mcp_use_agents: mcpUsers.size,
    mcp_discovery_agents: mcpVisitors.size - mcpUsers.size,
    // Without the clients that name themselves checkers (isCheckerName): the same counts, on the rest.
    mcp_checker_agents: checkers.size,
    mcp_agent_clients: mcpVisitors.size - checkers.size,
    mcp_agent_requests: agentRows.length,
    mcp_agent_use_agents: agentUsers.size,
    mcp_agent_use_requests: agentRows.filter((r) => agentUsers.has(r.visitor)).length,
    mcp_agent_tool_calls: agentRows.filter(isToolCall).length,
    mcp_agent_names: top(agentNames),
    // [[name, [[network, agents], ...]], ...] for the names above, in their order: pairs, not an object keyed by a
    // name a client chose ("constructor" is a valid client name).
    mcp_agent_nets: top(agentNames).filter(([n]) => agentNets.has(n)).map(([n]) => [n, top(agentNets.get(n), 5)]),
    product: productOfRows(rows),
  }
}

// A day's summary, kept while its file keeps its size and time. A past day's file never changes, so /status, the front
// page's apps sentence and /stats summarise it once per process instead of on every rebuild (site speed, 08.12: seven
// day files reparsed on the request thread). Each caller gets its own copy.
const summaryCache = new Map() // file → { stamp, summary }
const SUMMARY_CACHE_MAX = 64

/** The last `days` UTC days to `today`, oldest first: { day, summary } with summary null for a day with no file. */
export function dailySummaries ({ dir, days = 7, today = new Date().toISOString().slice(0, 10) }) {
  const out = []
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(Date.parse(today + 'T00:00:00Z') - i * 86400e3).toISOString().slice(0, 10)
    const f = dir ? path.join(dir, `hits-${day}.jsonl`) : null
    let st = null
    try { st = f ? fs.statSync(f) : null } catch (_) { /* no file that day */ }
    if (!st) { out.push({ day, summary: null }); continue }
    // Today is not finished: its summary is kept apart from the same file read as a past day (the automated-browser
    // rule waits for a finished day on a visit that reported no time), so midnight reclassifies it.
    const complete = day < today
    const stamp = `${st.size}:${st.mtimeMs}:${complete}`
    let c = summaryCache.get(f)
    if (!c || c.stamp !== stamp) {
      const rows = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } })
      c = { stamp, summary: summarise(rows, { complete }) }
      summaryCache.delete(f); summaryCache.set(f, c)
      while (summaryCache.size > SUMMARY_CACHE_MAX) summaryCache.delete(summaryCache.keys().next().value)
    }
    out.push({ day, summary: structuredClone(c.summary) })
  }
  return out
}

export function report ({ dir, days = 7, today = new Date().toISOString().slice(0, 10) }) {
  const out = [`# Visit counter, last ${days} days to ${today}`, '', 'People: pages that ran their script in a browser. Pseudonyms change daily, so a person counts once per day.', '']
  for (const { day: d, summary: s } of dailySummaries({ dir, days, today })) {
    if (!s) { out.push(`## ${d}`, '', 'no file', ''); continue }
    const list = (a, f2 = ([k, v]) => `${k} ${v}`) => a.length ? a.map(f2).join(', ') : 'none'
    out.push(`## ${d}`, '',
      // A day whose pages have not reported their time yet (the morning of a day, mostly) has no median. It used to
      // print "median visible time per person: ,  s", which reads as a bug in the counter rather than as no data.
      `- **people:** ${s.people}; spent 30 s or more: ${s.engaged}; ${s.median_visible_s == null ? 'median visible time per person: not yet, no page has reported its time' : `median visible time per person: ${s.median_visible_s} s`}`,
      `- **not counted as people:** automated browsers (the landing alone, from no link, nothing done, a short stay) ${s.automated_browsers ?? 0}${(s.automated_countries || []).length ? ` (${list(s.automated_countries)})` : ''}, browsers that loaded a page and sent no beacon ${s.browsers_without_beacon}, bots ${s.bots}, tools ${s.tools}; page loads by class: ${list(Object.entries(s.loads))}`,
      `- **pages viewed:** ${list(s.views)}`,
      `- **time on page** (people, median s, longest s): ${list(s.time_by_page, ([p, n, m, x]) => `${p} ${n} people, ${m} s, ${x} s`)}`,
      `- **passports opened:** ${list(s.tokens)}`,
      `- **came from:** ${list(s.refs)}${s.load_refs ? `; page loads, by visitors (bots too): ${list(s.load_refs)}` : ''}`,
      `- **countries (people):** ${list(s.countries)}`,
      ...['section', 'chip', 'search', 'command', 'faq', 'copy', 'out', 'tab'].map((a) => `- **${ACTION_LABEL[a]}** (people): ${list(s.actions[a] || [])}`),
      `- **MCP:** ${s.mcp_clients} agents, ${s.mcp_use_agents} of them called a tool; requests ${s.mcp_requests}, of which ${s.mcp_discovery_requests} discovery and ${s.mcp_use_requests} use; calls: ${list(s.mcp_calls)}; client names (a label, not the split): ${list(s.mcp_client_names)}`,
      `- **MCP answer codes** (tool:code, tool calls): ${list(s.mcp_codes || [])}`,
      `- **MCP without checkers** (clients naming themselves probes, catalogues, health checkers; a view, not the split): ${s.mcp_agent_clients} agents, ${s.mcp_agent_use_agents} of them called a tool; requests ${s.mcp_agent_requests}, tool calls ${s.mcp_agent_tool_calls}; who called a tool: ${list(s.mcp_agent_names, ([k, v]) => { const nets = (s.mcp_agent_nets || []).find(([n]) => n === k)?.[1] || []; return `${k} ${v}${nets.length ? ` (${nets.map(([a, b]) => `${a} ${b}`).join(', ')})` : ''}` })}`, '')
  }
  return out.join('\n')
}

if (isEntryPoint(import.meta.url)) {
  const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d }
  console.log(report({ dir: arg('--dir', process.env.STP_ANALYTICS_DIR || '/var/lib/stp-analytics'), days: Number(arg('--days', 7)) }))
}
