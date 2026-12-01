// apps/stocks-stats.mjs: the owner's private dashboard at /stats. Behind a password: nginx asks for it, and the app
// serves the page only to a request that came through that nginx location (the X-Pos-Stats gate, see
// deployment/nginx/proofofstock.xyz.conf). It shows aggregates only, from the same counter as
// scripts/stocks/analytics-report.mjs (no pseudonym, address or user agent), the recorder's last runs and the exam.
// Every value from data is escaped: MCP client names and page paths come from outside.
//
// One screen on a desktop: KPI tiles, then tabs. The tabs are radio inputs and CSS (no script); the histograms are
// inline SVG drawn here, with geometry attributes and classes only, since the CSP has no 'unsafe-inline' for styles.
import fs from 'node:fs'
import path from 'node:path'

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const CHAIN = { base: 'Base', robinhood: 'Robinhood Chain' }
const SHORT = { base: 'Base', robinhood: 'Robinhood' }
export const STATS_GATE = 'X-Pos-Stats'

/** The last `n` recorder run rows of a chain, newest first, from today's and yesterday's run files. */
export function lastRuns (root, n = 8, now = Date.now()) {
  const rows = []
  for (const d of [0, 1]) {
    const f = path.join(root, 'stock-peg', `stock-peg-runs-${new Date(now - d * 864e5).toISOString().slice(0, 10)}.jsonl`)
    let text = ''
    try { text = fs.readFileSync(f, 'utf8') } catch (_) { continue }
    for (const l of text.trim().split('\n').reverse()) { try { rows.push(JSON.parse(l)) } catch (_) { /* a torn line */ } if (rows.length >= n) return rows }
  }
  return rows
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)
const show = (v) => (v == null || !Number.isFinite(Number(v)) ? '·' : esc(v))
const sum = (a) => (a || []).reduce((n, [, v]) => n + num(v), 0)
const toolCalls = (s) => (s.mcp_calls || []).filter(([k]) => /^tools\/call /.test(k)).reduce((n, [, v]) => n + num(v), 0)
// Every MCP request of the day. summarise() counts the rows; sum(mcp_calls) is the fallback for a summary that has
// no count of its own, and it can only undercount, since mcp_calls keeps its top 15 keys.
const requests = (s) => (s.mcp_requests != null ? num(s.mcp_requests) : sum(s.mcp_calls))
const hhmm = (r) => String(r.started_at || '').slice(11, 16)
const runState = (r) => (r.aborted ? 'bad' : r.duration_s != null && r.budget_s && r.duration_s / r.budget_s >= 0.8 ? 'warn' : 'ok')
const STATE_WORD = { ok: 'ok', warn: 'slow', bad: 'stopped' }
const ACTION = { section: 'sections seen', chip: 'headline buttons', search: 'searches', command: 'commands', faq: 'questions opened', copy: 'copied', out: 'links out', tab: 'chain switch', board: 'board rows' }

// A native meter, not a styled span: no style attribute would apply under the CSP.
const meter = (v, max, cls = '') => `<meter class="sx-bar ${cls}" min="0" max="${Math.max(1, num(max))}" value="${Math.max(0, num(v))}"></meter>`

/** Top-N rows `[[key, count]]` as label, bar and count; the rest is counted, not shown. */
function topList (rows, { limit = 8, cls = '' } = {}) {
  const a = rows || []
  if (!a.length) return '<p class="sx-none">none</p>'
  const max = Math.max(1, ...a.map(([, v]) => num(v)))
  return `<ul class="sx-top">${a.slice(0, limit).map(([k, v]) => `<li><span class="k" title="${esc(k)}">${esc(k)}</span>${meter(v, max, cls)}<b>${show(v)}</b></li>`).join('')}</ul>${a.length > limit ? `<p class="sx-more">+${a.length - limit} more</p>` : ''}`
}

/**
 * A histogram: one slot per day (or run), bars from the baseline. `slots`: [{ label, title, value, front?, mark?, cls? }].
 * `front` is a part of `value` drawn over it (people who stayed 30 s, tool calls among requests); `mark` is a level
 * drawn as a tick (a run's time budget). The plot stretches to its box; the labels are HTML in as many equal columns,
 * so they line up with the bars at any width.
 */
function histogram ({ title, legend = '', slots, kind = '', aria, single = false }) {
  const max = Math.max(1, ...slots.map((s) => Math.max(num(s.value), num(s.mark))))
  const top = 92, h = (v) => (num(v) > 0 ? Math.max(1.5, (num(v) / max) * top) : 0)
  const step = 10, bw = 6.2, x0 = (step - bw) / 2
  const grid = [0.25, 0.5, 0.75, 1].map((k) => `<line class="g" x1="0" x2="${slots.length * step}" y1="${(100 - top * k).toFixed(2)}" y2="${(100 - top * k).toFixed(2)}" vector-effect="non-scaling-stroke"/>`).join('')
  const bars = slots.map((s, i) => {
    const x = i * step + x0, hv = h(s.value), hf = single ? hv : Math.min(hv, h(s.front)), hm = h(s.mark)
    return `<g class="sx-s ${esc(s.cls || '')}"><rect class="hit" x="${i * step}" y="0" width="${step}" height="100"/>` +
      (hv && !single ? `<rect class="b0" x="${x}" y="${(100 - hv).toFixed(2)}" width="${bw}" height="${hv.toFixed(2)}"/>` : '') +
      (hf ? `<rect class="b1" x="${x}" y="${(100 - hf).toFixed(2)}" width="${bw}" height="${hf.toFixed(2)}"/>` : '') +
      (hm ? `<line class="mk" x1="${x - 1}" x2="${x + bw + 1}" y1="${(100 - hm).toFixed(2)}" y2="${(100 - hm).toFixed(2)}" vector-effect="non-scaling-stroke"/>` : '') +
      `<title>${esc(s.title)}</title></g>`
  }).join('')
  const axis = slots.map((s) => `<li class="${esc(s.cls || '')}"><b>${show(s.value)}</b><span>${esc(s.label)}</span></li>`).join('')
  return `<figure class="sx-card sx-chart ${kind}">
      <figcaption class="sx-h"><h2>${esc(title)}</h2><span class="sx-leg">${legend}</span></figcaption>
      <div class="sx-plot"><span class="sx-ymax">${esc(max)}</span>${slots.some((s) => s.value != null) ? '' : '<span class="sx-nodata">no data</span>'}<svg class="sx-svg" viewBox="0 0 ${Math.max(1, slots.length) * step} 100" preserveAspectRatio="none" role="img" aria-label="${esc(aria || title)}"><line class="g0" x1="0" x2="${slots.length * step}" y1="100" y2="100" vector-effect="non-scaling-stroke"/>${grid}${bars}</svg></div>
      <ol class="sx-x">${axis}</ol>
    </figure>`
}
const key = (cls, text) => `<i class="sx-k ${cls}"></i>${esc(text)}`

const card = (title, body, { sub = '', cls = '' } = {}) => `<section class="sx-card ${cls}"><div class="sx-h"><h2>${esc(title)}</h2>${sub ? `<span class="sx-leg">${esc(sub)}</span>` : ''}</div>${body}</section>`
const tile = (label, value, foot, cls = '') => `<div class="sx-kpi ${cls}"><span class="sx-kl">${esc(label)}</span><b class="sx-kn">${value}</b><span class="sx-kf">${foot}</span></div>`

const TABS = [['overview', 'Overview'], ['visits', 'Visits'], ['mcp', 'MCP'], ['agents', 'Agents'], ['recorder', 'Recorder'], ['exam', 'Exam'], ['days', 'Days']]

/** The page. `days`: dailySummaries() oldest first; `runs`: { chain: lastRuns() }; `exam`: the /api/exam body or null. */
/**
 * Who leaves no row at all (apps/stocks-analytics.mjs, deployment/STATS.md "Not counting ourselves"): counts and a
 * date, never an address, because a dashboard ends up in a screenshot. `ignoring` is the counter's own summary; null
 * when there is none to show.
 */
function notCounted (ignoring) {
  if (!ignoring) return card('Not counted', '<p class="sx-none">unknown</p>')
  const n = num(ignoring.configured)
  // The class goes on the value, not the row: .sx-kv li is display: contents, so a row paints nothing of its own.
  const row = (k, v, cls = '') => `<li><span class="k">${esc(k)}</span><span class="v ${cls}">${esc(v)}</span></li>`
  const ours = ignoring.unreadable ? 'cannot be read, see the journal' : `${num(ignoring.self)} of its own`
  return card('Not counted', `<ul class="sx-kv">${[
    row('ours', n ? `${n} address${n === 1 ? '' : 'es'} or range${n === 1 ? '' : 's'}` : 'nothing set yet', n ? '' : 'warn'),
    row('this server', ours, ignoring.unreadable ? 'warn' : ''),
    row('loopback', 'always'),
    row('our canary', 'by name'),
    num(ignoring.malformed) ? row('skipped', `${num(ignoring.malformed)} entr${num(ignoring.malformed) === 1 ? 'y' : 'ies'} not an address`, 'warn') : '',
  ].join('')}</ul>`, { sub: `since ${ignoring.since} · earlier days still hold ours` })
}

/**
 * Apps that came back (owner, 01.12: "agents that called a tool 2+ days in a row"). By the NAME an MCP client sends,
 * among those that called a tool (checkers left out upstream, `mcp_agent_names`): a visitor is a daily pseudonym
 * (apps/stocks-analytics.mjs), so one agent cannot be followed from one day to the next, and a name is a kind of app,
 * not a person ("claude-code" is many people). A day keeps its ten most active names, so a rare name may be missed.
 * `days` is the page's list, oldest first, a day with no file carrying summary null.
 * @returns {{ perDay: { day, names: number|null, again: number }[], names: { name, days, streak, last }[] }}
 */
export function returningNames (days) {
  const NO_NAME = new Set(['(no name)', 'other', ''])
  const namesOf = (s) => new Set((s?.mcp_agent_names || []).map((e) => String(Array.isArray(e) ? e[0] : '').trim().toLowerCase()).filter((x) => !NO_NAME.has(x)))
  const perDay = [], byName = new Map()
  let prev = null, prevDay = null
  for (const { day, summary } of days) {
    if (!summary) { perDay.push({ day, names: null, again: 0 }); prev = null; prevDay = day; continue }
    const set = namesOf(summary)
    // "The day before" is the calendar day before, with data: a gap in the files breaks a run, it never joins one.
    const consecutive = prev && prevDay && Date.parse(day) - Date.parse(prevDay) === 864e5
    perDay.push({ day, names: set.size, again: consecutive ? [...set].filter((x) => prev.has(x)).length : 0 })
    for (const x of set) {
      const r = byName.get(x) || { name: x, days: 0, streak: 0, run: 0, last: null }
      r.run = consecutive && prev.has(x) ? r.run + 1 : 1
      r.days++; r.streak = Math.max(r.streak, r.run); r.last = day
      byName.set(x, r)
    }
    prev = set; prevDay = day
  }
  const names = [...byName.values()].filter((r) => r.days >= 2)
    .sort((a, b) => b.streak - a.streak || b.days - a.days || (a.last < b.last ? 1 : a.last > b.last ? -1 : 0) || a.name.localeCompare(b.name))
    .map(({ name, days: d, streak, last }) => ({ name, days: d, streak, last }))
  return { perDay, names }
}

export function statsPage ({ days, runs, exam, now, version, assets, ignoring = null }) {
  const today = new Date(now).toISOString().slice(0, 10)
  const real = days.filter((d) => d.summary)
  const t = real.length ? real[real.length - 1] : null
  const ts = t && t.summary
  const prevDay = real.length > 1 ? real[real.length - 2] : null
  const prev = prevDay && Date.parse(t.day) - Date.parse(prevDay.day) === 864e5 ? prevDay.summary : null
  const when = t ? (t.day === today ? 'today' : t.day) : 'latest day'
  const dd = (d) => d.slice(8, 10)

  // The day histograms.
  const people = histogram({
    title: 'People by day', legend: `${key('b0', 'people')}${key('b1', '30 s+')}`, aria: 'People by day, and those who stayed 30 seconds or more',
    slots: days.map(({ day, summary: s }) => ({ label: dd(day), value: s ? s.people : null, front: s ? s.engaged : 0, title: s ? `${day}: ${s.people} people, ${s.engaged} stayed 30 s+` : `${day}: no data` })),
  })
  // MCP: discovery apart from use (owner, 13.11). Most of what connects is catalogues and health checkers indexing
  // the registry entry, so one bar of "requests" reads as demand when it is not. The split is what an agent did in
  // the day, never its name: requests count as use when the agent that sent them called a tool that day.
  const mcpReq = histogram({
    title: 'MCP requests by day', kind: 'mcp', legend: `${key('b0', 'discovery')}${key('b1', 'use')}`, aria: 'MCP requests by day: discovery, and those from agents that called a tool',
    slots: days.map(({ day, summary: s }) => ({ label: dd(day), value: s ? requests(s) : null, front: s ? num(s.mcp_use_requests) : 0, title: s ? `${day}: ${requests(s)} requests, ${num(s.mcp_discovery_requests)} discovery and ${num(s.mcp_use_requests)} from agents that called a tool` : `${day}: no data` })),
  })
  const mcpClients = histogram({
    title: 'MCP agents by day', kind: 'mcp', legend: `${key('b0', 'connected')}${key('b1', 'called a tool')}`, aria: 'MCP agents by day, and those that called a tool',
    slots: days.map(({ day, summary: s }) => ({ label: dd(day), value: s ? s.mcp_clients : null, front: s ? num(s.mcp_use_agents) : 0, title: s ? `${day}: ${s.mcp_clients} agents, ${num(s.mcp_use_agents)} called a tool` : `${day}: no data` })),
  })
  const median = histogram({
    title: 'Median time on site by day', kind: 'alt', legend: key('b1', 'seconds per person'), aria: 'Median visible seconds per person by day', single: true,
    slots: days.map(({ day, summary: s }) => ({ label: dd(day), value: s ? s.median_visible_s : null, title: s ? `${day}: median ${s.median_visible_s ?? 'none'} s` : `${day}: no data` })),
  })

  // The tiles.
  const avg = real.length ? Math.round(real.reduce((n, d) => n + num(d.summary.people), 0) / real.length * 10) / 10 : null
  const delta = ts && prev ? ts.people - prev.people : null
  const chains = Object.entries(runs)
  const lastState = chains.map(([c, rs]) => [c, rs[0] ? runState(rs[0]) : 'none', rs[0]])
  const worst = lastState.some(([, s]) => s === 'bad' || s === 'none') ? 'bad' : lastState.some(([, s]) => s === 'warn') ? 'warn' : 'ok'
  const examCls = exam ? (num(exam.failures_total) === 0 ? 'ok' : 'warn') : ''
  const tiles = [
    tile(`People, ${when}`, show(ts?.people), delta == null ? 'no data for the day before' : `${delta > 0 ? '+' : ''}${delta} vs the day before`),
    tile('Per day, 14 days', show(avg), `average over ${real.length} day${real.length === 1 ? '' : 's'} with data`),
    tile(`Stayed 30 s+, ${when}`, show(ts?.engaged), ts ? `median ${show(ts.median_visible_s)} s per person` : 'no data'),
    tile(`MCP agents, ${when}`, ts ? `${show(ts.mcp_use_agents)}<small>/${show(ts.mcp_clients)} called a tool</small>` : '·', ts ? `${num(ts.mcp_discovery_requests)} discovery requests · ${num(ts.mcp_use_requests)} use` : 'no data', 'mcp'),
    tile('Public exam', exam ? `${show(exam.passed)}<small>/${show(exam.total)}</small>` : '·', exam ? `${esc(exam.day)} · ${show(exam.failures_total)} failure${num(exam.failures_total) === 1 ? '' : 's'}` : 'no report from the last 36 h', examCls),
    tile('Recorder, last runs', chains.length ? `${lastState.filter(([, s]) => s === 'ok').length}<small>/${chains.length} ok</small>` : '·', lastState.map(([c, s, r]) => `${esc(SHORT[c] || c)} ${r ? `${esc(hhmm(r))} ${STATE_WORD[s]}` : 'none'}`).join(' · ') || 'no chains', chains.length ? worst : ''),
  ].join('')

  // Overview.
  const overview = `<div class="sx-row c2">${people}${mcpReq}</div>
    <div class="sx-row c4">${card('Pages', topList(ts?.views, { limit: 7 }), { sub: when })}${card('Countries', topList(ts?.countries, { limit: 7 }), { sub: when })}${card('MCP calls', topList(ts?.mcp_calls, { limit: 7, cls: 'mcp' }), { sub: when })}${notCounted(ignoring)}</div>`

  // Visits.
  const actions = ts && Object.keys(ts.actions || {}).length
    ? `<ul class="sx-kv">${Object.entries(ts.actions).map(([a, v]) => { const line = (v || []).map(([k, n]) => `${k} ${n}`).join(' · '); return `<li><span class="k">${esc(ACTION[a] || a)}</span><span class="v" title="${esc(line)}">${esc(line)}</span></li>` }).join('')}</ul>`
    : '<p class="sx-none">none</p>'
  const notPeople = ts ? `<ul class="sx-kv"><li><span class="k">no beacon</span><span class="v">${show(ts.browsers_without_beacon)} browsers</span></li><li><span class="k">bots</span><span class="v">${show(ts.bots)}</span></li><li><span class="k">tools</span><span class="v">${show(ts.tools)}</span></li></ul>` : '<p class="sx-none">none</p>'
  const visits = `<div class="sx-row c2">${people}${median}</div>
    <div class="sx-row c4">${card('Pages', topList(ts?.views, { limit: 7 }), { sub: when })}${card('Countries · came from', `${topList(ts?.countries, { limit: 3 })}<div class="sx-sep"></div>${topList(ts?.refs, { limit: 3 })}`, { sub: when })}${card('Passports · not people', `${topList(ts?.tokens, { limit: 3 })}<div class="sx-sep"></div>${notPeople}`, { sub: when })}${card('Actions', actions, { sub: `${when}, people` })}</div>`

  // MCP.
  const split = ts
    ? `<ul class="sx-kv"><li><span class="k">connected</span><span class="v">${show(ts.mcp_clients)} agents</span></li><li><span class="k">called a tool</span><span class="v">${show(ts.mcp_use_agents)}</span></li><li><span class="k">discovery</span><span class="v">${num(ts.mcp_discovery_requests)} requests</span></li><li><span class="k">use</span><span class="v">${num(ts.mcp_use_requests)} requests</span></li></ul><p class="sx-more">An agent counts as use once it calls a tool that day, whatever it calls itself; a probe that calls one counts too.</p>`
    : '<p class="sx-none">none</p>'
  const mcp = `<div class="sx-row c2">${mcpReq}${mcpClients}</div>
    <div class="sx-row c3">${card('Discovery and use', split, { sub: `${when} · by what an agent did, not by its name` })}${card('Calls', topList(ts?.mcp_calls, { limit: 7, cls: 'mcp' }), { sub: ts ? `${when} · ${toolCalls(ts)} tool calls of ${requests(ts)}` : when })}${card('Who connected', topList(ts?.mcp_client_names, { limit: 7, cls: 'mcp' }), { sub: `${when} · the name a client sends, a label only` })}</div>`

  // Agents: the MCP tab without the clients that name themselves checkers (owner, 21.11: "without the catalogues").
  // A view by name, beside the split by behaviour, never instead of it: a checker with a plain name still shows here.
  const agentReq = histogram({
    title: 'Requests without checkers', kind: 'mcp', legend: `${key('b0', 'requests')}${key('b1', 'from agents that called a tool')}`, aria: 'MCP requests by day from clients that do not name themselves checkers',
    slots: days.map(({ day, summary: s }) => ({ label: dd(day), value: s ? num(s.mcp_agent_requests) : null, front: s ? num(s.mcp_agent_use_requests) : 0, title: s ? `${day}: ${num(s.mcp_agent_requests)} requests without checkers, ${num(s.mcp_agent_use_requests)} from agents that called a tool` : `${day}: no data` })),
  })
  const agentClients = histogram({
    title: 'Agents without checkers', kind: 'mcp', legend: `${key('b0', 'connected')}${key('b1', 'called a tool')}`, aria: 'MCP agents by day that do not name themselves checkers, and those that called a tool',
    slots: days.map(({ day, summary: s }) => ({ label: dd(day), value: s ? num(s.mcp_agent_clients) : null, front: s ? num(s.mcp_agent_use_agents) : 0, title: s ? `${day}: ${num(s.mcp_agent_clients)} agents without checkers, ${num(s.mcp_agent_use_agents)} called a tool` : `${day}: no data` })),
  })
  const agentSplit = ts
    ? `<ul class="sx-kv"><li><span class="k">agents</span><span class="v">${num(ts.mcp_agent_clients)} of ${show(ts.mcp_clients)}</span></li><li><span class="k">checkers</span><span class="v">${num(ts.mcp_checker_agents)} hidden</span></li><li><span class="k">called a tool</span><span class="v">${num(ts.mcp_agent_use_agents)}</span></li><li><span class="k">tool calls</span><span class="v">${num(ts.mcp_agent_tool_calls)}</span></li></ul><p class="sx-more">Hidden: clients whose name says probe, check, health, catalog, registry, scan, review and the like. A name is what a client chose to send, so a checker with a plain name or no name still counts here.</p>`
    : '<p class="sx-none">none</p>'
  // An empty "Who called a tool" says why (owner, 21.11: "why is there no data?"): no tool call at all, or only checkers,
  // counted. A day written before this view existed has no agent fields and keeps the plain "none".
  const checkerUsers = ts ? Math.max(0, num(ts.mcp_use_agents) - num(ts.mcp_agent_use_agents)) : 0
  const whoCalled = ts && ts.mcp_agent_use_agents != null && !(ts.mcp_agent_names || []).length
    ? `<p class="sx-none">${checkerUsers ? `only checkers called a tool ${esc(when)}: ${checkerUsers}, hidden here` : `no tool call ${esc(when)}`}</p>`
    : topList(ts?.mcp_agent_names, { limit: 7, cls: 'mcp' })
  const agentTotals = real.reduce((a, { summary: s }) => ({ calls: a.calls + num(s.mcp_agent_tool_calls), days: a.days + (num(s.mcp_agent_use_agents) > 0 ? 1 : 0) }), { calls: 0, days: 0 })
  // Apps that came back, by name (returningNames above): the chart is the names that called a tool each day and how
  // many of them also called the day before; the list is every name with a call on two days or more.
  const back = returningNames(days)
  const backChart = histogram({
    title: 'Apps that called a tool, by name', kind: 'mcp', legend: `${key('b0', 'names')}${key('b1', 'also the day before')}`, aria: 'Client names that called a tool by day, and those that also called the day before',
    slots: back.perDay.map(({ day, names, again }) => ({ label: dd(day), value: names, front: again, title: names == null ? `${day}: no data` : `${day}: ${names} names called a tool, ${again} of them also the day before` })),
  })
  const backList = back.names.length
    ? `<ul class="sx-kv">${back.names.slice(0, 8).map((r) => `<li><span class="k" title="${esc(r.name)}">${esc(r.name)}</span><span class="v">${r.streak >= 2 ? `${r.streak} days in a row · ` : ''}${r.days} days · last ${esc(dd(r.last))}</span></li>`).join('')}</ul>${back.names.length > 8 ? `<p class="sx-more">and ${back.names.length - 8} more</p>` : ''}`
    : '<p class="sx-none">no name called a tool on two days yet</p>'
  const agents = `<div class="sx-row c2">${agentReq}${agentClients}</div>
    <div class="sx-row c2">${backChart}${card('Came back', backList, { sub: 'by the name a client sends · a name is an app, not a person' })}</div>
    <div class="sx-row c3">${card('Without checkers', agentSplit, { sub: `${when} · by the name a client sends` })}${card('Who called a tool', whoCalled, { sub: `${when} · checkers hidden` })}${card('Over the days shown', `<ul class="sx-kv"><li><span class="k">tool calls</span><span class="v">${agentTotals.calls}</span></li><li><span class="k">days with a call</span><span class="v">${agentTotals.days} of ${real.length}</span></li></ul>`, { sub: 'checkers hidden' })}</div>`

  // Recorder: per chain, a chart of the last runs' time against their budget, and the table.
  const recorder = `<div class="sx-row c2 rec">${chains.map(([c, rs]) => {
    const old = [...rs].reverse()
    const chart = rs.length ? histogram({
      title: `${CHAIN[c] || c}, run time`, kind: 'rec', legend: `${key('ok', 'ok')}${key('warn', '80%+ of budget')}${key('bad', 'stopped')}${key('mk', 'budget')}`, aria: `${CHAIN[c] || c}: the last runs' time against their budget`, single: true,
      slots: old.map((r) => ({ label: hhmm(r), value: r.duration_s ?? null, mark: r.budget_s ?? 0, cls: runState(r), title: `${String(r.started_at || '').slice(0, 16).replace('T', ' ')} UTC: ${r.duration_s ?? '?'} s${r.budget_s ? ` of ${r.budget_s}` : ''}, written ${r.rows_written ?? '?'}/${r.tokens_considered ?? '?'}${r.aborted ? `, stopped: ${String(r.aborted).slice(0, 80)}` : ''}` })),
    }) : ''
    const table = rs.length ? `<table class="sx-table"><thead><tr><th>started UTC</th><th class="n">took</th><th class="n">written</th><th class="n">top-ups</th><th class="n">429</th><th>chain</th><th>stopped</th></tr></thead><tbody>${rs.map((r) => {
      const n429 = Object.values(r.timing || {}).reduce((n, x) => n + num(x?.n_429), 0)
      const took = r.duration_s != null ? `${r.duration_s} s${r.budget_s ? ` of ${r.budget_s}` : ''}` : ''
      const st = runState(r)
      return `<tr class="${st === 'ok' ? '' : st}"><td>${esc(hhmm(r))}</td><td class="n">${esc(took)}</td><td class="n">${show(r.rows_written)}/${show(r.tokens_considered)}</td><td class="n">${show(r.supplemented ?? 0)}${r.supplement_errors ? ` (${show(r.supplement_errors)} failed)` : ''}</td><td class="n">${n429}</td><td>${esc(r.onchain ? (r.onchain.breaker ? 'breaker open' : r.onchain.error ? 'unreachable' : `${r.onchain.tokens_read} read`) : '')}</td><td class="cut" title="${esc(r.aborted ? String(r.aborted) : '')}">${esc(r.aborted ? String(r.aborted).slice(0, 60) : '')}</td></tr>`
    }).join('')}</tbody></table>` : '<p class="sx-none">no run today or yesterday</p>'
    return `<div class="sx-col">${chart}${card(`Recorder, ${CHAIN[c] || c}`, table, { sub: rs.length ? `last ${rs.length} runs, newest first` : '' })}</div>`
  }).join('')}</div>`

  // Exam: the score as one stacked bar, the set, and the metrics the summary carries.
  let examPanel = `<div class="sx-row c1 fit">${card('Public exam', '<p class="sx-none">no exam report from the last 36 h</p>')}</div>`
  if (exam) {
    const total = Math.max(1, num(exam.total)), m = exam.metrics || {}
    const refused = num(m.refused), failed = num(exam.failures_total), passed = num(exam.passed)
    const seg = [['ok', passed, 'passed'], ['warn', refused, 'refused'], ['bad', failed, 'failures']]
    let x = 0
    const stack = `<svg class="sx-stack" viewBox="0 0 100 10" preserveAspectRatio="none" role="img" aria-label="${esc(`${passed} passed, ${refused} refused, ${failed} failures of ${num(exam.total)}`)}">${seg.map(([c, v, w]) => { const wd = Math.min(100 - x, (v / total) * 100); const r = wd > 0 ? `<rect class="${c}" x="${x.toFixed(2)}" y="0" width="${wd.toFixed(2)}" height="10"><title>${esc(`${v} ${w}`)}</title></rect>` : ''; x += Math.max(0, wd); return r }).join('')}</svg>`
    const counts = exam.set?.counts || {}
    const row = (k, v) => `<li><span class="k">${esc(k)}</span><span class="v">${v}</span></li>`
    const yes = (b) => (b === true ? 'match' : b === false ? 'no match' : '·')
    examPanel = `<div class="sx-row c2 fit">
      ${card('Public exam', `<p class="sx-big">${show(exam.passed)}<small>/${show(exam.total)} passed</small></p>${stack}<p class="sx-leg sx-legrow">${seg.map(([c, v, w]) => `${key(c, `${w} ${v}`)}`).join('')}</p><div class="sx-sep"></div>${topList(Object.entries(counts).map(([k, v]) => [`set ${k}`, v]), { limit: 4 })}`, { sub: `${exam.day} · set ${String(exam.set?.sha256 || '').slice(0, 12)}` })}
      ${card('Metrics', `<ul class="sx-kv two">${[
        row('asked', show(m.asked)), row('false listed', show(m.false_listed)), row('false not listed', show(m.false_not_listed)), row('real called fake', show(m.real_called_fake)),
        row('lookalikes caught', `${show(m.lookalikes_caught)}/${show(m.lookalikes)}`), row('minted wrong', show(m.minted_wrong)), row('refused', show(m.refused)), row('failures', show(exam.failures_total)),
        row('list proof, Base', yes(m.list_proof?.base)), row('list proof, Robinhood', yes(m.list_proof?.robinhood)),
        row('price, onchain', `${show(m.price_evidence?.onchain)}/${show(m.price_evidence?.tried)}`), row('price, same bytes', `${show(m.price_evidence?.same_bytes)}/${show(m.price_evidence?.tried)}`),
        row('price, no evidence', show(m.price_evidence?.none)), row('verify ms', `p50 ${show(m.verify_ms?.p50)} · p95 ${show(m.verify_ms?.p95)}`),
      ].join('')}</ul>`, { sub: exam.finished_at ? `finished ${String(exam.finished_at).slice(0, 16).replace('T', ' ')} UTC` : '' })}
    </div>`
  }

  // Days: every number by day, as a table.
  const dayRows = [...days].reverse().map(({ day, summary: s }) => s
    ? `<tr><td>${esc(day)}</td><td class="n">${show(s.people)}</td><td class="n">${show(s.engaged)}</td><td class="n">${show(s.median_visible_s)}</td><td class="n">${show(s.browsers_without_beacon)}</td><td class="n">${show(s.bots)}</td><td class="n">${show(s.tools)}</td><td class="n">${show(s.mcp_clients)}</td><td class="n">${num(s.mcp_use_agents)}</td><td class="n">${toolCalls(s)}</td><td class="n">${requests(s)}</td></tr>`
    : `<tr class="sx-empty"><td>${esc(day)}</td><td colspan="10">no data</td></tr>`).join('')
  const dayTable = `<div class="sx-row c1 fit">${card('By day', `<table class="sx-table"><thead><tr><th>day</th><th class="n">people</th><th class="n">30 s+</th><th class="n">median s</th><th class="n">no beacon</th><th class="n">bots</th><th class="n">tools</th><th class="n">MCP agents</th><th class="n">called a tool</th><th class="n">tool calls</th><th class="n">MCP requests</th></tr></thead><tbody>${dayRows}</tbody></table>`, { sub: 'newest first, UTC' })}</div>`

  const panels = { overview, visits, mcp, agents, recorder, exam: examPanel, days: dayTable }
  const range = days.length ? `${days[0].day} to ${days[days.length - 1].day} UTC` : ''
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <meta name="color-scheme" content="dark light">
  <title>Stats · Proof of Stock</title>
  <meta name="theme-color" content="#050608">
  <link rel="stylesheet" href="${assets.css}">
  <link rel="stylesheet" href="${assets.docsCss}">
</head>
<body class="dx sx">
  <header class="dx-bar">
    <a class="dx-brand" href="./"><span class="dx-logo" aria-hidden="true"></span><span>Proof of Stock</span><span class="dx-docs">Stats</span></a>
    <span></span><nav class="dx-links"><a href="status">Status</a><a href="history">History</a></nav><span></span>
  </header>
  <main class="sx-main">
    <div class="sx-top-line"><h1>Stats</h1><p class="sx-sub">Private · aggregates only, no address, no user agent · a person counts once a day · ${esc(range)}</p><span class="sx-built">built ${esc(new Date(now).toISOString().slice(0, 16).replace('T', ' '))} UTC · v${esc(version)}</span></div>
    <div class="sx-kpis">${tiles}</div>
    ${TABS.map(([id], i) => `<input class="sx-r sr" type="radio" name="sx-tab" id="sx-t-${id}"${i === 0 ? ' checked' : ''}>`).join('')}
    <nav class="sx-tabs" aria-label="Sections">${TABS.map(([id, label]) => `<label for="sx-t-${id}">${esc(label)}</label>`).join('')}</nav>
    <div class="sx-panels">${TABS.map(([id, label]) => `<section class="sx-panel sx-p-${id}" aria-label="${esc(label)}">${panels[id]}</section>`).join('')}</div>
  </main>
</body>
</html>`
}
