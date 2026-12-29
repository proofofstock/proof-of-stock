// apps/stocks-status.mjs: the status page for people: is each part of the passport up to date, in plain words and
// colours. It reads the same numbers as /api/status (which stays for code) and judges them against the cadence each
// part is meant to keep. Pure: handed the numbers and the time, it returns HTML.

import { siteBar, siteFoot } from './stocks-nav.mjs'
import { PUBLIC_WINDOW_DAYS } from './stocks-impostors-public.mjs'
import { trustStripOf, calledCheckText } from './stocks-trust-strip.mjs'
import { FRESH_S as CORPORATE_ACTIONS_FRESH_S } from '../evm/core/stocks/corporate-actions.mjs'
import { ISSUERS, CO_LIST_EVERY_MS, CO_LIST_FRESH_S, coListEveryMs, coListFreshS, coListCheck } from '../evm/core/stocks/issuers.mjs'

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const ago = (s) => (s == null ? 'never' : s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`)
const CHAIN = { base: 'Base', robinhood: 'Robinhood Chain' }
const ISSUER = { base: 'Coinbase', robinhood: 'Robinhood' }

// What "on time" means for each part: the site re-reads registries every 5 min, the recorder writes every 15 min, the
// impostor list is rebuilt every hour. A part is "Up to date" until one and a half times its schedule and "Running late"
// after (owner, 09.12: the impostor list read "Up to date" at 75 min against "rebuilt every hour"); down is a missed
// beat and more. These are the page's words, and get_data_freshness's: the alerts keep their own thresholds
// (scripts/stocks/health-check.mjs), which these never move.
// The health pass (stp-health) runs every 15 min; past this age the outside watchdog alerts (scripts/watchdog/watchdog.mjs
// SILENT_AFTER_S, kept equal by apps/status-blocks.test.mjs), and the page says not updating at the same age.
export const HEALTH_SILENT_S = 35 * 60
// pool_life: the recorder writes it with every run of readings; code_reader: the code reader's refresh (apps/code-reader.mjs).
export const SCHEDULE_S = Object.freeze({ registry: 300, readings: 900, impostors: 3600, co_list: CO_LIST_EVERY_MS / 1000, b20: 300, health: 900, pool_life: 900, code_reader: 300, corporate_actions: 300 })
const onTime = (k) => Math.round(SCHEDULE_S[k] * 1.5)
export const LIMITS = Object.freeze({ registry: [onTime('registry'), 1800], readings: [onTime('readings'), 3600], impostors: [onTime('impostors'), 3 * 3600], co_list: [onTime('co_list'), CO_LIST_FRESH_S], b20: [onTime('b20'), 1800], health: [onTime('health'), HEALTH_SILENT_S], pool_life: [onTime('pool_life'), 3600], code_reader: [onTime('code_reader'), 1800], corporate_actions: [onTime('corporate_actions'), CORPORATE_ACTIONS_FRESH_S] })
// A co-issuer list keeps its own issuer's cadence (evm/core/stocks/issuers.mjs CO_LIST_CADENCE, 10.12). Dinari's is
// renewed by a change check every 15 min and read in full only on a change or every 23 h, so its row is judged by the
// age of its last good check, against the check's own schedule (on time to one and a half of it, late to its hour); a
// full read past 24 h, or a changed length not read yet, is not fresh and shows as not updating. Ondo's is co_list.
export const coListLimits = (issuer) => { const c = coListCheck(issuer); return c ? [Math.round(c.every_ms / 1000 * 1.5), c.fresh_s] : LIMITS.co_list }
const everyWords = (s) => (s % 3600 === 0 ? `${s / 3600} h` : `${Math.round(s / 60)} min`)
const coListTitle = (name, issuer) => {
  const c = coListCheck(issuer)
  if (!c) return `${name}'s own list, re-read every ${everyWords(coListEveryMs(issuer) / 1000)}; used only while read within the last ${everyWords(coListFreshS(issuer))}.`
  return `${name}'s own list. Its length is checked every ${everyWords(c.every_ms / 1000)}; it is read in full when the length changes, or every ${everyWords(coListEveryMs(issuer) / 1000)}. Used only while checked within the last ${everyWords(c.fresh_s)} and read within the last ${everyWords(coListFreshS(issuer))}.`
}
export const judge = (age, [ok, late]) => (age == null ? 'down' : age <= ok ? 'ok' : age <= late ? 'late' : 'down')
const WORD = { ok: 'Up to date', late: 'Running late', down: 'Not updating' }
const issuerLabel = (i) => ISSUERS[i]?.label || String(i)
const opsPhrase = (xs) => (xs.length ? xs.join(', ') : 'none')

/**
 * The extra rows of a chain (owner, 09.12), each only when /api/status carries its field: the co-issuer lists, the B20
 * transfer rules (Base) and the node operators. A row whose source cannot be read says so with a dash, never a number.
 * `headline: false` keeps a row's "late" out of the page's headline (one node operator is a fact about the chain, not
 * data running late); its "down" still counts. `aside: true` keeps a row out of the headline and out of
 * get_data_freshness's overall whatever its state: no check decides on it. Its own row still says late or not updating.
 */
function moreRows (c, s) {
  const rows = []
  for (const l of Array.isArray(s.co_lists) ? s.co_lists : []) {
    const name = issuerLabel(l.issuer)
    const n = Number.isInteger(l.count) && l.fresh ? l.count : null
    const lim = coListLimits(l.issuer)
    const age = coListCheck(l.issuer) && Number.isFinite(l.length_checked_age_s) ? l.length_checked_age_s : l.registry_age_s
    const state = n == null ? 'down' : l.last_read_failed ? 'late' : judge(age, lim)
    const by = l.confirmed_by ? `confirmed by ${l.confirmed_by}` : l.issuer === 'ondo' ? "the issuer's own file" : null
    // Dinari (10.12): when the change check last found the lengths unchanged, and at which block, apart from the full read.
    const lc = l.length_checked_at && Number.isFinite(Date.parse(l.length_checked_at)) ? `; length-checked at ${String(l.length_checked_at).slice(0, 16).replace('T', ' ')} UTC${Number.isInteger(l.length_checked_block) ? `, block ${l.length_checked_block}` : ''}` : ''
    const detail = n == null ? `\u2014 ${l.count == null ? 'not read yet' : l.length_changed ? 'its length changed, waiting for a full read' : 'last read too old to use'}` : `${n} tokens listed${by ? `, ${by}` : ''}${l.from_disk ? ', kept from before a restart' : ''}${lc}`
    const fail = l.last_error ? `Last read failed${l.last_error_at ? ` at ${String(l.last_error_at).slice(0, 16).replace('T', ' ')} UTC` : ''}: ${l.last_error}` : null
    rows.push({ chain: c, key: `co_list_${l.issuer}`, part: `${name} list (co-issuer)`, detail: fail && n != null ? `${detail}; last read failed` : detail, title: fail || coListTitle(name, l.issuer), age, state, limits: lim })
  }
  if (s.b20) {
    const b = s.b20
    const lastOk = Number.isFinite(Date.parse(b.last_ok_at)) ? b.last_ok_at : null
    const t = b.transfers
    const pairOps = (b.heads?.operators || []).filter((o) => o.role === 'pair')
    const pairOk = pairOps.filter((o) => o.ok).length
    const pair = !b.heads ? null : pairOk >= 2 ? 'both RPC operators answer' : `one of the pair answers${(b.heads.operators || []).some((o) => o.role === 'third' && o.ok) ? ', a third stands in' : ''}`
    const split = t ? `${t.open + t.restricted + t.paused + t.unknown} read: ${t.open} open · ${t.restricted} restricted · ${t.paused} paused${t.unknown ? ` · ${t.unknown} unknown` : ''}` : '\u2014 the issuer list is not read right now'
    const state = b.reader !== 'on' ? 'down' : !t ? 'down' : pair && pairOk < 2 && judge(b.last_ok_age_s, LIMITS.b20) === 'ok' ? 'late' : judge(b.last_ok_age_s, LIMITS.b20)
    rows.push({ chain: c, key: 'b20', limits: LIMITS.b20, part: 'B20 transfer rules', detail: b.reader !== 'on' ? '\u2014 the reader is off on this server' : `${split}${pair ? `; ${pair}` : ''}`, title: `Each trusted token's transfer rules, read on chain every ${SCHEDULE_S.b20 / 60} min by two RPC operators that must agree.${b.last_error ? ` Last failed read: ${b.last_error}.` : ''}`, age: lastOk ? b.last_ok_age_s : null, state })
  }
  // Pool life (evm/core/stocks/pool-life.mjs): a recorder that stopped leaves an old updated_at, said as late or down,
  // never hidden behind fresh price readings (sourceless-checks audit, 15.12).
  if (s.pool_life && (s.pool_life.updated_at || s.pool_life.error)) {
    const p = s.pool_life
    const state = p.error ? 'down' : judge(p.age_s, LIMITS.pool_life)
    rows.push({ chain: c, key: 'pool_life', limits: LIMITS.pool_life, part: 'Pool life', detail: p.error ? `\u2014 ${p.error}` : p.updated_at ? `${p.tracked_tokens} tokens' pools tracked, written with every reading` : '\u2014 not written yet', title: `The depth of each token's pools, written by the recorder every ${SCHEDULE_S.pool_life / 60} min; check_before_buy's pool rules and the pool signals read it.`, age: p.age_s ?? null, state })
  }
  // Coinbase's announced dividends and splits (evm/core/stocks/corporate-actions.mjs), Base only: shown in passports, read
  // by no rule, so aside: one failed read, or a site just started, is not "part of the data is not updating".
  if (s.corporate_actions) {
    const a = s.corporate_actions
    const known = a.fresh === true && Number.isInteger(a.announced)
    const extra = `${a.terms_unread ? `, ${a.terms_unread} with terms not read yet` : ''}${a.other_status ? `, ${a.other_status} in a state we do not know` : ''}${a.last_read_failed ? '; last read failed' : ''}`
    rows.push({ chain: c, key: 'corporate_actions', aside: true, limits: LIMITS.corporate_actions, part: 'Dividends and splits', detail: known ? `${a.announced} announced on Coinbase's list${extra}` : `\u2014 ${a.read_age_s == null ? 'not read yet' : 'last read too old to use'}`, title: `The dividends and splits Coinbase has announced, read every ${SCHEDULE_S.corporate_actions / 60} min; a passport shows them, no check decides on them.`, age: a.read_age_s ?? null, state: known ? (a.last_read_failed ? 'late' : judge(a.read_age_s, LIMITS.corporate_actions)) : 'down' })
  }
  // The code reader behind code_fingerprint (apps/code-reader.mjs), when it is on.
  if (s.code_reader) {
    const r = s.code_reader
    const age = Number.isFinite(r.read_age_s) ? r.read_age_s : null
    rows.push({ chain: c, key: 'code_reader', limits: LIMITS.code_reader, part: 'Code reader', detail: r.read_at ? `block ${r.block ?? '\u2014'}, ${r.free_nodes} free node${r.free_nodes === 1 ? '' : 's'}${r.host_node ? ' and the host\'s' : ''}` : '\u2014 not read yet', title: `Each listed token's code and proxy slots, read every ${SCHEDULE_S.code_reader / 60} min: what code_fingerprint binds an answer to.`, age, state: judge(age, LIMITS.code_reader) })
  }
  const fc = s.factory_check
  const headOps = s.b20?.heads ? s.b20.heads.operators.filter((o) => o.ok && o.operator).map((o) => o.operator) : null
  const mirrorOps = fc && fc.state === 'ok' && Array.isArray(fc.operators) ? fc.operators : null
  if (headOps || mirrorOps || fc) {
    const ops = [...new Set([...(headOps || []), ...(mirrorOps || [])])]
    const known = headOps != null || mirrorOps != null
    const state = !known ? 'down' : ops.length >= 2 ? 'ok' : ops.length === 1 ? 'late' : 'down'
    const parts = []
    if (headOps) parts.push(`B20 reader: ${opsPhrase(headOps)}`)
    if (fc) parts.push(`factory check: ${mirrorOps ? opsPhrase(mirrorOps) : fc.state === 'ok' ? `${fc.rpc_sources === 2 ? 2 : 1} source${fc.rpc_sources === 2 ? 's' : ''}` : fc.state}`)
    rows.push({ chain: c, part: 'Node operators', detail: known ? `${ops.length} independent: ${opsPhrase(ops)}` : '\u2014 no node answered a read lately', title: `${parts.join('; ')}. Counted by operator, never by URL: two endpoints of one company are one.`, age: s.b20?.heads ? s.b20.heads.age_s : null, at: mirrorOps ? fc.last_ok_at : null, state, word: known ? `${ops.length} operator${ops.length === 1 ? '' : 's'}` : null, headline: false })
  }
  return rows
}

/**
 * The parts beyond the list, the readings and the look-alikes, for get_data_freshness (apps/stocks-mcp-http.mjs
 * freshnessOf): the same rows /status shows, judged the same way, each with its key and limits.
 */
export const extraParts = (c, s) => moreRows(c, s).filter((r) => r.key)

/**
 * What /denylist.json really holds: the free window's rows (lookalike_feed.in_window, counted by the file's own predicate),
 * out of every open flag (lookalike_feed.listed: the published kinds, the file's own sources.<chain>.listed; items on an
 * older server that does not send it). Never the total as the file's size: without in_window on every chain, the total only.
 * @param {[string, { items?: number | null, listed?: number, in_window?: number }][]} feeds
 * @returns {string}
 */
const feedCount = (feeds) => {
  const all = feeds.reduce((a, [, f]) => a + (Number.isInteger(f.listed) ? /** @type {number} */ (f.listed) : (f.items || 0)), 0)
  const free = feeds.every(([, f]) => Number.isInteger(f.in_window)) ? feeds.reduce((a, [, f]) => a + /** @type {number} */ (f.in_window), 0) : null
  return free == null ? `the last ${PUBLIC_WINDOW_DAYS} days of ${all} open flags` : `${free} addresses first seen in the last ${PUBLIC_WINDOW_DAYS} days, of ${all} open flags`
}

/** The overall state and one row per part per chain. */
export function statusOf (chains) {
  const rows = []
  for (const [c, s] of Object.entries(chains)) {
    rows.push({ chain: c, part: `${ISSUER[c] || c} registry`, detail: s.registry_records != null ? `${s.registry_records} tokens listed${s.registry_minted != null && s.registry_minted < s.registry_records ? `, ${s.registry_minted} minted (tradable on this chain)` : ''}` : 'not loaded', age: s.registry_age_s, state: s.registry_records == null ? 'down' : judge(s.registry_age_s, LIMITS.registry) })
    rows.push({ chain: c, part: 'Price readings', detail: s.readings_tokens != null ? `${s.readings_tokens} tokens tracked, every 15 min${s.readings_priced != null ? `; ${s.readings_priced} with a usable gap now` : ''}${s.registry_minted != null && s.registry_records != null && s.registry_minted < s.registry_records ? `. Only minted tokens have a price to read: ${s.registry_minted} of the ${s.registry_records} listed have supply` : ''}` : 'none yet', age: s.newest_reading_age_s, state: judge(s.newest_reading_age_s, LIMITS.readings) })
    // The list as built, and whether it is published now (/api/impostors, and this chain's share of /denylist.json): a
    // list built but refused at serve time (an issuer list it is checked against is not fresh) is said as not given.
    const feed = s.lookalike_feed
    const refused = feed && !feed.published
    rows.push({ chain: c, part: 'Impostor list', detail: refused ? `\u2014 not published now: ${feed.reason}` : s.impostors_listed != null ? `${feed ? feed.items : s.impostors_listed} flagged, rebuilt every hour` : 'not generated yet', title: feed ? 'Published at /api/impostors and in /denylist.json.' : null, age: s.impostors_age_s, state: refused ? 'down' : judge(s.impostors_age_s, LIMITS.impostors) })
    rows.push(...moreRows(c, s))
  }
  const judged = rows.filter((r) => !r.aside)
  const worst = judged.some((r) => r.state === 'down') ? 'down' : judged.some((r) => r.state === 'late' && r.headline !== false) ? 'late' : 'ok'
  return { overall: worst, rows }
}

/**
 * Use in the last days, from the visit counter's daily summaries (scripts/stocks/analytics-report.mjs dailySummaries):
 * the same split /stats makes. An MCP client counts on a day it CALLED A TOOL; one that only connected and listed the
 * tools (catalogues, health checks) is discovery and is not counted here. Pseudonyms change daily, so agents are
 * summed per day, never deduplicated across days, and the page says so. Tool calls come from the summary's top keys,
 * so they can only undercount. Null when the counter has no file for any of the days.
 */
/**
 * Apps we name on the page when they name themselves (owner, 22.11: show who uses it). A client may send any name, so a
 * name is printed only when it is on this list; every other name is counted and never printed: a stranger's word does
 * not reach our page. Keys are lowercase; the MCP clientInfo name, or our own packages' user agent (API_CLIENT).
 */
export const KNOWN_APPS = Object.freeze(Object.assign(Object.create(null), {
  'claude-code': 'Claude Code', 'claude-ai': 'Claude', claude: 'Claude', 'claude desktop': 'Claude', cursor: 'Cursor',
  'cursor-vscode': 'Cursor', windsurf: 'Windsurf', 'visual studio code': 'VS Code', vscode: 'VS Code', cline: 'Cline',
  'roo-code': 'Roo Code', goose: 'Goose', zed: 'Zed', continue: 'Continue', 'openai-mcp': 'ChatGPT', chatgpt: 'ChatGPT',
  codex: 'Codex', 'codex-mcp-client': 'Codex', 'gemini-cli-mcp-client': 'Gemini CLI', librechat: 'LibreChat',
  guard: 'Proof of Stock guard (npm)', 'bankr-skill': 'Bankr skill',
}))
const NOT_A_NAME = new Set(['(no name)', 'other', ''])

/**
 * The apps that named themselves over the window: MCP clients that called a tool (checkers left out upstream) and
 * programs using our own packages. A name is a kind of app, not a person: many people run "claude-code". `returning`
 * counts names seen on two days or more, which a daily pseudonym cannot show for a person (it changes every day).
 */
export function appsOf (real) {
  const daysByName = new Map()
  for (const d of real) {
    const names = new Set([...(d.summary.mcp_agent_names || []), ...(d.summary.api_named_clients || [])]
      .map((e) => String(Array.isArray(e) ? e[0] : '').trim().toLowerCase()).filter((x) => !NOT_A_NAME.has(x)))
    for (const x of names) daysByName.set(x, (daysByName.get(x) || 0) + 1)
  }
  const known = new Map()
  for (const [x, k] of daysByName) if (KNOWN_APPS[x]) known.set(KNOWN_APPS[x], Math.max(known.get(KNOWN_APPS[x]) || 0, k))
  return {
    apps: daysByName.size,
    apps_returning: [...daysByName.values()].filter((k) => k >= 2).length,
    apps_known: [...known.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name),
  }
}

export function usageOf (days) {
  const real = (Array.isArray(days) ? days : []).filter((d) => d && d.summary)
  if (!real.length) return null
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)
  const calls = (s) => (s.mcp_calls || []).filter(([k]) => /^tools\/call /.test(k)).reduce((a, [, v]) => a + n(v), 0)
  return {
    ...appsOf(real),
    days: days.length,
    days_with_data: real.length,
    agent_days: real.reduce((a, d) => a + n(d.summary.mcp_use_agents), 0),
    tool_calls: real.reduce((a, d) => a + calls(d.summary), 0),
    api_requests: real.reduce((a, d) => a + n(d.summary.api_requests), 0),
    api_checks: real.reduce((a, d) => a + n(d.summary.api_checks), 0),
    api_client_days: real.reduce((a, d) => a + n(d.summary.api_clients), 0),
    people_days: real.reduce((a, d) => a + n(d.summary.people), 0)
  }
}

/** The names known apps, as a phrase: "Claude Code, Cursor and Bankr skill". */
export function namesPhrase (names, max = 4) {
  const shown = names.slice(0, max), more = names.length - shown.length
  const list = more > 0 ? [...shown, `${more} more`] : shown
  return list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`
}

/**
 * The apps that named themselves, above the tiles: how many, how many came back, and the known ones by name. Nothing
 * while none named itself. A name is what a program says about itself, so the sentence says so.
 */
function appsLine (u) {
  if (!u || !u.apps) return ''
  const tile = (v, k) => `<div class="st-use-tile"><b>${esc(v)}</b><span>${esc(k)}</span></div>`
  const seen = u.apps_known && u.apps_known.length ? ` Among them: ${esc(namesPhrase(u.apps_known))}.` : ''
  return `<div class="st-use-row">${tile(u.apps, u.apps === 1 ? 'agent app or integration that named itself' : 'agent apps and integrations that named themselves')}${tile(u.apps_returning, 'of them came back on two days or more')}</div><p class="st-detail">An app is the name a client sends about itself: an MCP client that called a tool, or a program using our npm guard or the Bankr skill. A name is a kind of app, not a person, and a client may call itself anything, so only names we recognize are shown.${seen}</p>`
}

/**
 * The one agent count (owner, 09.12), GET /api/status/agents's: AI, bots in N days, N the days counted up to 30. Read
 * through the front card's own function (trustStripOf), so the two can never differ. The front card showed those of
 * them that ran a check from 23.12 until the home cut (owner, 24.12), which took that cell off the page: this page is
 * where both counts are now. A dash and why while it cannot be counted.
 */
function agentsLead (agents, now) {
  if (agents === undefined) return ''
  const t = trustStripOf({ agents, today: new Date(now).toISOString().slice(0, 10) })[1]
  if (t.n == null) return `<div class="st-lead"><b>\u2014</b><span>AI, bots: not counted (${esc(t.reason)})</span></div>`
  const title = `Programs that called our API or MCP in the last ${t.days} days: AI agents, catalogs and scanners, counted once per address and user agent; our own monitors left out.${calledCheckText(t.checked, t.days)}`
  return `<div class="st-lead" title="${esc(title)}"><b>${esc(Number(t.n).toLocaleString('en-US'))}${t.atLeast ? '+' : ''}</b><span>AI, bots, ${esc(t.days)} d: programs that called our API or MCP, as <a href="api/status/agents">/api/status/agents</a> gives it; the title says how many of them ran a check</span></div>`
}

function usageSection (u, agents, now) {
  const lead = agentsLead(agents, now)
  if (!u) return lead ? `<section class="st-use"><h2>Used by AI bots</h2>${lead}</section>` : ''
  const tile = (v, k) => `<div class="st-use-tile"><b>${esc(v)}</b><span>${esc(k)}</span></div>`
  return `<section class="st-use"><h2>Used by AI bots</h2>${lead}<details class="st-more"${lead ? '' : ' open'}><summary>Breakdown, last ${esc(u.days)} days: what each count is</summary>${appsLine(u)}<div class="st-use-row">${tile(u.agent_days, 'agents that called an MCP tool (once a day)')}${tile(u.tool_calls, 'MCP tool calls')}${tile(u.api_client_days, 'programs that called the API (once a day)')}${tile(u.api_requests, 'API calls by programs')}${tile(u.api_checks, 'addresses checked through /verify')}${tile(u.people_days, 'people on the site (once a day)')}</div><p class="st-detail">From our own server's counter. An MCP agent counts on a day it called a tool; catalogues and health checks that only list the tools are left out. API calls are the data routes (/verify, /api/find, /api/passport and the rest) answered to a program: a browser is the site itself and counts as people, and our own daily exam and canary are not counted. People on the site are browsers that ran the page's script, automated browsers left out (the landing page alone, from no link, gone within seconds). Clients are pseudonyms that change every day, so they are counted once a day, not once ever. These are our numbers, not verified onchain. The breakdown counts a client once a day, so its numbers are not the count above, which counts each agent once over its whole window.${u.days_with_data < u.days ? ` ${esc(u.days - u.days_with_data)} of the days have no counter file.` : ''}</p></details></section>`
}

const HASH = /^0x[0-9a-f]{64}$/
const CHAIN_NAMES = { base: 'Base', robinhood: 'Robinhood Chain' }
/**
 * Lists, feeds and the daily seal (owner, 09.12), one row each:
 *   - the issuer tokens, summed by the front card's own function (trustStripOf over issuerLists()), so the card's
 *     "issuer tokens" and this number are one;
 *   - /denylist.json: given only while every chain's look-alike list is published (lookalike_feed);
 *   - the newest daily seal written on Base, its transaction linked, and the same day's Bitcoin proof: pending until
 *     Bitcoin has it, "claimed" until we checked it against a block header, then confirmed.
 * Each row with no source says a dash and why.
 */
function proofsSection ({ chains, lists, anchor, heartbeat, now }) {
  const rows = []
  const row = (state, part, detail, word, title, detailHtml = null) => `<div class="st-row ${state}"${title ? ` title="${esc(title)}"` : ''}><span class="st-dot" aria-hidden="true"></span><div class="st-what"><div class="st-part">${esc(part)}</div><div class="st-detail">${detailHtml ?? esc(detail)}</div></div><div class="st-when"><div class="st-word">${esc(word)}</div></div></div>`
  if (lists !== undefined) {
    const t = trustStripOf({ lists, today: new Date(now).toISOString().slice(0, 10) })[2]
    const by = (lists || []).map((l) => `${issuerLabel(l.issuer)} on ${CHAIN_NAMES[l.chain] || l.chain}: ${Number.isInteger(l.records) ? l.records : '\u2014'}`).join(' · ')
    rows.push(t.n == null ? row('down', 'Issuer tokens', `\u2014 ${t.reason}`, 'Not counted', by) : row('ok', 'Issuer tokens', by, `${t.n} tokens`, 'The sum of every issuer list above, each read within its freshness limit: the number on the front page.'))
  }
  const feeds = Object.entries(chains || {}).map(([c, s]) => [c, s.lookalike_feed]).filter(([, f]) => f)
  if (feeds.length) {
    const off = feeds.filter(([, f]) => !f.published)
    const ages = feeds.map(([, f]) => f.age_s).filter((a) => Number.isFinite(a))
    const oldest = off.length || !ages.length ? null : Math.max(...ages)
    rows.push(off.length
      ? row('down', '/denylist.json', null, 'Not given', 'Given only while every chain\'s look-alike list is checked against fresh issuer lists.', `\u2014 503 now: ${esc(off.map(([c, f]) => `${CHAIN_NAMES[c] || c}: ${f.reason}`).join('; '))}`)
      : row(judge(oldest, LIMITS.impostors), '/denylist.json', null, WORD[judge(oldest, LIMITS.impostors)], `The free file names the look-alikes first seen in the last ${PUBLIC_WINDOW_DAYS} days. /verify answers any one address, at any age.`, `${feedCount(feeds)}, oldest list built ${esc(ago(oldest))} · <a href="denylist.json">open</a>`))
  }
  if (anchor !== undefined) {
    if (!anchor || anchor.error || !HASH.test(String(anchor.base_tx))) rows.push(row('down', 'Daily seal', `\u2014 ${anchor?.error || 'not read'}`, 'Not shown'))
    else {
      const btc = { confirmed: ['ok', `Bitcoin: confirmed${anchor.bitcoin_block ? ` in block ${anchor.bitcoin_block}` : ''}`], claimed: ['late', 'Bitcoin: in a block, not yet checked against its header'], pending: ['late', 'Bitcoin: pending'], unreadable: ['down', 'Bitcoin: proof not readable'] }[anchor.bitcoin] || ['down', 'Bitcoin: unknown']
      const dayAge = Math.round((Date.parse(`${new Date(now).toISOString().slice(0, 10)}T00:00:00Z`) - Date.parse(`${anchor.day}T00:00:00Z`)) / 86400e3)
      const state = dayAge > 2 ? 'down' : btc[0] === 'down' ? 'down' : 'ok'
      const link = `<a href="https://basescan.org/tx/${esc(anchor.base_tx)}">${esc(anchor.base_tx.slice(0, 8))}…${esc(anchor.base_tx.slice(-4))}</a>`
      rows.push(row(state, `Daily seal, ${anchor.day}`, null, anchor.bitcoin === 'confirmed' ? 'Confirmed' : anchor.bitcoin === 'pending' || anchor.bitcoin === 'claimed' ? 'Pending' : 'Not confirmed', `The day's record files, hashed into one manifest: written on Base (${anchor.base_status}) and timestamped into Bitcoin. Pending is normal for a few hours.`, `Base ${link} · ${esc(btc[1])} · <a href="anchors/">all days</a>`))
    }
  }
  if (heartbeat !== undefined) {
    // When our own health pass last finished (GET /api/status/heartbeat); a watchdog on another host reads the same
    // time every 5 min. Neither host is named.
    const age = heartbeat && Number.isFinite(heartbeat.age_s) ? heartbeat.age_s : null
    const title = `Our own checks of every part above run every ${SCHEDULE_S.health / 60} min. A watchdog on another host reads this time every 5 min and alerts when it is older than ${HEALTH_SILENT_S / 60} min.`
    if (age == null) rows.push(row('down', 'Health checks', '\u2014 no finished health pass on record', WORD.down, title))
    else { const st = judge(age, LIMITS.health); rows.push(row(st, 'Health checks', `last health pass ${ago(age)} · watched from another host every 5 min`, WORD[st], title, null)) }
  }
  return rows.length ? `<section class="st-chain st-proofs"><h2>Lists, feeds and proofs</h2>${rows.join('')}</section>` : ''
}

// record (optional): the HTML of the freshness history and the accuracy lab (apps/stocks-record.mjs statusRecordPart).
export function statusPage ({ chains, now, version, assets, usage = null, lists = undefined, anchor = undefined, agents = undefined, heartbeat = undefined, record = '' }) {
  const { overall, rows } = statusOf(chains)
  // A row left aside that is not on time: the headline then speaks of what a check reads, not of everything.
  const headline = { ok: rows.some((r) => r.aside && r.state !== 'ok') ? 'Everything a check reads is up to date' : 'All systems up to date', late: 'Some data is running late', down: 'Part of the data is not updating' }[overall]
  const sub = { ok: 'Issuer lists, prices, transfer rules and the impostor lists are all within their schedule.', late: 'The passport still answers; some numbers are older than usual.', down: 'The passport still answers, with older data where a part has stopped. Each answer carries its own age.' }[overall]
  const byChain = Object.keys(chains).map((c) => `<section class="st-chain"><h2>${esc(CHAIN[c] || c)}</h2>` + rows.filter((r) => r.chain === c).map((r) => ({ ...r, age: r.age ?? (Number.isFinite(Date.parse(r.at)) ? Math.max(0, Math.round((now - Date.parse(r.at)) / 1000)) : null) })).map((r) =>
    `<div class="st-row ${r.state}"${r.title ? ` title="${esc(r.title)}"` : ''}><span class="st-dot" aria-hidden="true"></span><div class="st-what"><div class="st-part">${esc(r.part)}</div><div class="st-detail">${esc(r.detail)}</div></div><div class="st-when"><div class="st-word">${esc(r.word || WORD[r.state])}</div><div class="st-age">${r.age == null && r.state === 'down' ? 'no read' : `updated ${esc(ago(r.age))}`}</div></div></div>`).join('') + '</section>').join('')
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Data freshness: registries, prices, impostor list · Proof of Stock</title>
  <meta name="theme-color" content="#050608" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f4f6f9" media="(prefers-color-scheme: light)">
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2080%2092%22%20width%3D%2280%22%20height%3D%2292%22%20role%3D%22img%22%20aria-label%3D%22Proof%20of%20Stock%20guard%22%3E%3Ctitle%3EProof%20of%20Stock%20guard%3C%2Ftitle%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22g-plate%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%220.35%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%231B2742%22%2F%3E%3Cstop%20offset%3D%220.45%22%20stop-color%3D%22%230D1526%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23070C18%22%2F%3E%3C%2FlinearGradient%3E%3ClinearGradient%20id%3D%22g-rim%22%20x1%3D%220.1%22%20y1%3D%220%22%20x2%3D%220.9%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%23A9C8FF%22%2F%3E%3Cstop%20offset%3D%220.35%22%20stop-color%3D%22%234B87FF%22%2F%3E%3Cstop%20offset%3D%220.75%22%20stop-color%3D%22%231E4FD8%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%2315347F%22%2F%3E%3C%2FlinearGradient%3E%3ClinearGradient%20id%3D%22g-disc%22%20x1%3D%220.2%22%20y1%3D%220%22%20x2%3D%220.8%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%239CC0FF%22%2F%3E%3Cstop%20offset%3D%220.4%22%20stop-color%3D%22%234B87FF%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%232A5FD8%22%2F%3E%3C%2FlinearGradient%3E%3ClinearGradient%20id%3D%22g-gloss%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%220%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%23FFFFFF%22%20stop-opacity%3D%220.26%22%2F%3E%3Cstop%20offset%3D%220.55%22%20stop-color%3D%22%23FFFFFF%22%20stop-opacity%3D%220.06%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23FFFFFF%22%20stop-opacity%3D%220%22%2F%3E%3C%2FlinearGradient%3E%3CradialGradient%20id%3D%22g-glow%22%20cx%3D%220.5%22%20cy%3D%220.42%22%20r%3D%220.6%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%234B87FF%22%20stop-opacity%3D%220.35%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%234B87FF%22%20stop-opacity%3D%220%22%2F%3E%3C%2FradialGradient%3E%3Cpath%20id%3D%22g-shape%22%20d%3D%22M40%204%2072%2013v30c0%2018.5-12.8%2032.4-32%2041.6C20.8%2075.4%208%2061.5%208%2043V13z%22%2F%3E%3CclipPath%20id%3D%22g-clip%22%3E%3Cuse%20href%3D%22%23g-shape%22%2F%3E%3C%2FclipPath%3E%3Cfilter%20id%3D%22f-drop%22%20x%3D%22-30%25%22%20y%3D%22-25%25%22%20width%3D%22160%25%22%20height%3D%22160%25%22%3E%3CfeDropShadow%20dx%3D%220%22%20dy%3D%223%22%20stdDeviation%3D%223.2%22%20flood-color%3D%22%2304070F%22%20flood-opacity%3D%220.75%22%2F%3E%3C%2Ffilter%3E%3Cfilter%20id%3D%22f-emboss%22%20x%3D%22-40%25%22%20y%3D%22-20%25%22%20width%3D%22180%25%22%20height%3D%22140%25%22%3E%3CfeOffset%20in%3D%22SourceAlpha%22%20dx%3D%220%22%20dy%3D%221.4%22%20result%3D%22o%22%2F%3E%3CfeGaussianBlur%20in%3D%22o%22%20stdDeviation%3D%221.1%22%20result%3D%22b%22%2F%3E%3CfeFlood%20flood-color%3D%22%2304070F%22%20flood-opacity%3D%220.55%22%2F%3E%3CfeComposite%20in2%3D%22b%22%20operator%3D%22in%22%20result%3D%22sh%22%2F%3E%3CfeMerge%3E%3CfeMergeNode%20in%3D%22sh%22%2F%3E%3CfeMergeNode%20in%3D%22SourceGraphic%22%2F%3E%3C%2FfeMerge%3E%3C%2Ffilter%3E%3C%2Fdefs%3E%3Cg%20filter%3D%22url%28%23f-drop%29%22%3E%3Cuse%20href%3D%22%23g-shape%22%20fill%3D%22url%28%23g-plate%29%22%2F%3E%3Cg%20clip-path%3D%22url%28%23g-clip%29%22%3E%3Crect%20x%3D%220%22%20y%3D%220%22%20width%3D%2280%22%20height%3D%2292%22%20fill%3D%22url%28%23g-glow%29%22%2F%3E%3Cpath%20d%3D%22M8%2013%2040%204l32%209v16c-10%206.5-22%2010-32%2010S18%2035.5%208%2029z%22%20fill%3D%22url%28%23g-gloss%29%22%2F%3E%3Cg%20filter%3D%22url%28%23f-emboss%29%22%20transform%3D%22translate%2840%2043%29%20scale%282.55%29%20translate%28-8%20-8%29%22%3E%3Ccircle%20cx%3D%228%22%20cy%3D%228%22%20r%3D%227%22%20fill%3D%22url%28%23g-disc%29%22%2F%3E%3Cpath%20d%3D%22M1%208h5V6h4v2h5A7%207%200%200%201%2014.928%209H9V7H7v2H1.072A7%207%200%200%201%201%208z%22%20fill%3D%22%230B1020%22%20fill-opacity%3D%220.92%22%2F%3E%3C%2Fg%3E%3C%2Fg%3E%3Cuse%20href%3D%22%23g-shape%22%20fill%3D%22none%22%20stroke%3D%22url%28%23g-rim%29%22%20stroke-width%3D%223%22%20stroke-linejoin%3D%22round%22%2F%3E%3Cuse%20href%3D%22%23g-shape%22%20fill%3D%22none%22%20stroke%3D%22%23FFFFFF%22%20stroke-opacity%3D%220.18%22%20stroke-width%3D%221%22%20stroke-linejoin%3D%22round%22%20transform%3D%22translate%280%201.1%29%20scale%280.985%29%20translate%280.6%200%29%22%2F%3E%3C%2Fg%3E%3C%2Fsvg%3E">
  <meta http-equiv="refresh" content="60">
  <link rel="stylesheet" href="${assets.css}">
  <link rel="stylesheet" href="${assets.docsCss}">
  ${assets.beacon ? `<script src="${assets.beacon}" defer></script>` : ''}
</head>
<body class="dx">
  ${siteBar({ current: 'status' })}
  <main class="st-main">
    <div class="st-hero ${overall}"><span class="st-dot big" aria-hidden="true"></span><div><h1>${esc(headline)}</h1><p>${esc(sub)}</p></div></div>
    <div class="st-grid">${byChain}</div>
    ${proofsSection({ chains, lists, anchor, heartbeat, now })}
    ${record}
    ${usageSection(usage, agents, now)}
    <p class="st-note">Checked ${esc(new Date(now).toISOString().slice(0, 16).replace('T', ' '))} UTC · refreshes every minute · v${esc(version)} · for code: <a href="api/status">/api/status</a></p>
  </main>
  ${siteFoot()}
</body>
</html>`
}
