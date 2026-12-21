// apps/stocks-stats.mjs: the owner's private dashboard at /stats. Behind a password: nginx asks for it, and the app
// serves the page only to a request that came through that nginx location (the X-Pos-Stats gate, see
// deployment/nginx/proofofstock.xyz.conf). It shows aggregates only, from the same counter as
// scripts/stocks/analytics-report.mjs (no pseudonym, address or user agent), the recorder's last runs and the exam,
// and the Telegram bot's own counts (readBotUsage: the bot's aggregates-only summary, never its hashed chat sets).
// One exception, the owner's (08.12): today's MCP callers' addresses under their names, from the server's memory only
// (apps/stocks-analytics.mjs callersToday), never from or into a file.
// A second, the owner's (21.12): "Wallet scans" (scansCard), how the scan is used, from apps/wallet-scan-log.mjs: counts,
// and a list whose rows hold the last four hex characters of a wallet, never more.
// Every value from data is escaped: MCP client names and page paths come from outside.
//
// KPI tiles, then tabs; the page scrolls and every block is as tall as its content (owner, 11.12: held to one screen,
// blocks could not be seen at 100% zoom; apps/stats-layout-browser.test.mjs). The tabs are radio inputs and CSS (no
// script); the histograms are inline SVG drawn here, with geometry attributes and classes only, since the CSP has no
// 'unsafe-inline' for styles. A table, and a chart on a phone, scrolls sideways in its own .sx-scroll strip.
import fs from 'node:fs'
import path from 'node:path'
import { REAL_BUYERS_NOTE } from './stocks-impostor-buyers.mjs'
import { SCAN_SOURCES, SCAN_CHAINS_KEPT, SCAN_OUTCOMES } from './wallet-scan-log.mjs'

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
const n429Of = (r) => Object.values(r.timing || {}).reduce((n, x) => n + num(x?.n_429), 0)

// 429 answers within an hour, over all of a chain's runs, from which the banner warns: a few are the nodes' normal
// pacing, a burst is a run that was throttled (outside review, 10.12: one run had dozens while the banner said ok).
export const RATE_LIMIT_SPIKE = 20

/**
 * A chain's recorder over the last hour, not its last run (outside review, 10.12: "2/2 ok" from the last run while an
 * earlier run in the hour had stopped). `rs`: lastRuns(), newest first. State:
 *   bad   no run in the hour (the timer runs every 15 minutes), or the latest run stopped;
 *   warn  an earlier run in the hour stopped, a run took 80%+ of its budget, or RATE_LIMIT_SPIKE+ 429s in the hour;
 *   ok    otherwise.
 */
export function recorderHour (rs, now) {
  const from = now - 3600e3
  const runs = (rs || []).filter((r) => { const t = Date.parse(r?.started_at); return Number.isFinite(t) && t >= from && t <= now + 60e3 })
  const stopped = runs.filter((r) => r.aborted).length
  const slow = runs.filter((r) => runState(r) === 'warn').length
  const n429 = runs.reduce((n, r) => n + n429Of(r), 0)
  const spike = n429 >= RATE_LIMIT_SPIKE
  const state = !runs.length || runState(runs[0]) === 'bad' ? 'bad' : stopped || slow || spike ? 'warn' : 'ok'
  return { runs: runs.length, stopped, slow, n429, spike, state, last: (rs || [])[0] || null }
}
/** "4 runs · 1 stopped · 49×429", or "none in the last hour (last 10:07)". */
function hourWords (h) {
  if (!h.runs) return `none in the last hour${h.last ? ` (last ${hhmm(h.last)})` : ''}`
  const bits = [`${h.runs} run${h.runs === 1 ? '' : 's'}`]
  if (h.stopped) bits.push(`${h.stopped} stopped`)
  if (h.slow) bits.push(`${h.slow} slow`)
  if (h.n429) bits.push(`${h.n429}×429`)
  if (bits.length === 1) bits.push('ok')
  return bits.join(' · ')
}

/**
 * "Came from" over the days shown (outside review, 10.12: the 09.12 spike could not be traced). Per host: people whose
 * page ran its script and named it (the beacon's ref_host, `refs`), and visitors of every class whose page load carried
 * it (the server's Referer, `load_refs`, kept since 10.12), each by day. A host only, never a path or a query.
 * `loadsSince`: the first day shown whose summary keeps load referrers, from the data; null when none does.
 */
export function cameFrom (days) {
  const hosts = new Map()
  let loadsSince = null
  const at = (h) => { if (!hosts.has(h)) hosts.set(h, { host: h, people: 0, loads: 0, days: new Map() }); return hosts.get(h) }
  for (const { day, summary: s } of days || []) {
    if (!s) continue
    if (Array.isArray(s.load_refs) && !loadsSince) loadsSince = day
    for (const [k, field] of [['people', 'refs'], ['loads', 'load_refs']]) {
      for (const e of Array.isArray(s[field]) ? s[field] : []) {
        if (!Array.isArray(e) || typeof e[0] !== 'string' || !e[0]) continue
        const h = at(e[0]), n = num(e[1])
        h[k] += n
        const d = h.days.get(day) || { people: 0, loads: 0 }
        d[k] += n; h.days.set(day, d)
      }
    }
  }
  const list = [...hosts.values()].sort((a, b) => (b.people + b.loads) - (a.people + a.loads) || a.host.localeCompare(b.host))
    .map((h) => ({ host: h.host, people: h.people, loads: h.loads, days: [...h.days.entries()].sort((a, b) => (b[1].people + b[1].loads) - (a[1].people + a[1].loads) || (a[0] < b[0] ? 1 : -1)).map(([day, v]) => ({ day, ...v })) }))
  return { hosts: list, loadsSince }
}
function cameFromCard (days) {
  const { hosts, loadsSince } = cameFrom(days)
  const dm = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}`
  const body = hosts.length
    ? `<div class="sx-scroll"><table class="sx-table"><thead><tr><th>host</th><th class="n">people</th><th class="n">page loads</th><th>busiest days, people/loads</th></tr></thead><tbody>${hosts.slice(0, 12).map((h) => `<tr><td class="cut" title="${esc(h.host)}">${esc(h.host)}</td><td class="n">${h.people}</td><td class="n">${loadsSince ? h.loads : '·'}</td><td>${esc(h.days.slice(0, 4).map((d) => `${dm(d.day)} ${d.people}/${loadsSince ? d.loads : '·'}`).join(' · '))}</td></tr>`).join('')}</tbody></table></div>${hosts.length > 12 ? `<p class="sx-more">+${hosts.length - 12} more hosts</p>` : ''}`
    : '<p class="sx-none">no referring site in the days shown</p>'
  const span = days && days.length ? `${dm(days[0].day)} to ${dm(days[days.length - 1].day)}` : ''
  const note = loadsSince ? `page loads kept since ${dm(loadsSince)}; before it, people only` : 'page loads not kept on any day shown; people only'
  return card('Came from, by day', body, { sub: `${span} · host only · people: pages that ran their script · page loads: visitors of any class, bots too · ${note}` })
}
const ACTION = { section: 'sections seen', chip: 'headline buttons', search: 'searches', command: 'commands', faq: 'questions opened', copy: 'copied', out: 'links out', tab: 'chain switch', board: 'board rows' }

// A native meter, not a styled span: no style attribute would apply under the CSP.
const meter = (v, max, cls = '') => `<meter class="sx-bar ${cls}" min="0" max="${Math.max(1, num(max))}" value="${Math.max(0, num(v))}"></meter>`

/**
 * Top-N rows `[[key, count]]` as label, bar and count; the rest is counted, not shown. `under(key)`, when given, gives
 * lines `[class, text]` set under that row (a caller's networks and today's addresses), escaped here like the rest.
 */
function topList (rows, { limit = 8, cls = '', under = null } = {}) {
  const a = rows || []
  if (!a.length) return '<p class="sx-none">none</p>'
  const max = Math.max(1, ...a.map(([, v]) => num(v)))
  const lines = (k) => (under ? under(k) : []).filter(([, u]) => u).map(([c, u]) => `<span class="${c === 'sx-ip' ? 'sx-ip' : 'sx-net'}" title="${esc(u)}">${esc(u)}</span>`).join('')
  return `<ul class="sx-top">${a.slice(0, limit).map(([k, v]) => `<li><span class="k" title="${esc(k)}">${esc(k)}</span>${meter(v, max, cls)}<b>${show(v)}</b>${lines(k)}</li>`).join('')}</ul>${a.length > limit ? `<p class="sx-more">+${a.length - limit} more</p>` : ''}`
}

/**
 * What goes under each caller of "Who called a tool" (owner, 08.12), for topList's `under`:
 *   the networks its agents called from, from the day's files: "AS64500 EXAMPLE-CLOUD 2 · AS64501 EXAMPLE-HOSTING 1", in agents;
 *   when the day shown is today, each address it called from, from the server's memory only (apps/stocks-analytics.mjs
 *   callersToday): "203.0.113.5 · AS64500 EXAMPLE-CLOUD · 12 calls", at most IPS_SHOWN of them.
 * A name with nothing known gets no line.
 */
const IPS_SHOWN = 5
const underCaller = (s, callers, dropped = 0) => {
  const m = new Map((s?.mcp_agent_nets || []).filter((e) => Array.isArray(e) && Array.isArray(e[1])).map(([n, nets]) => [n, nets]))
  const ips = new Map()
  for (const c of callers || []) { if (!ips.has(c.name)) ips.set(c.name, []); ips.get(c.name).push(c) }
  return (name) => {
    const out = [['sx-net', (m.get(name) || []).map(([net, n]) => `${net} ${num(n)}`).join(' · ')]]
    const mine = ips.get(name) || []
    for (const c of mine.slice(0, IPS_SHOWN)) out.push(['sx-ip', `${c.ip}${c.net ? ` · ${c.net}` : ''} · ${num(c.calls)} call${num(c.calls) === 1 ? '' : 's'}`])
    if (mine.length > IPS_SHOWN) out.push(['sx-ip', `+${mine.length - IPS_SHOWN} more addresses`])
    if (dropped && name === '(no name)') out.push(['sx-ip', `and ${num(dropped)} callers past today's cap, whose addresses are not held`])
    return out
  }
}

// A value under a bar: from 1 000 up its thousands are set apart by a thin space, where it may break when the day's
// column is narrower than the number, so it reads as one number on one line or two (owner, 11.12: the layout pass).
const axisValue = (v) => (v != null && Number.isFinite(Number(v)) && Math.abs(Number(v)) >= 1000 ? esc(Number(v).toLocaleString('en-US').replace(/,/g, String.fromCharCode(0x2009))) : show(v))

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
  const axis = slots.map((s) => `<li class="${esc(s.cls || '')}"><b>${axisValue(s.value)}</b><span>${esc(s.label)}</span></li>`).join('')
  return `<figure class="sx-card sx-chart ${kind}">
      <figcaption class="sx-h"><h2>${esc(title)}</h2><span class="sx-leg">${legend}</span></figcaption>
      <div class="sx-chartbody sx-scroll"><div class="sx-plot"><span class="sx-ymax">${esc(max)}</span>${slots.some((s) => s.value != null) ? '' : '<span class="sx-nodata">no data</span>'}<svg class="sx-svg" viewBox="0 0 ${Math.max(1, slots.length) * step} 100" preserveAspectRatio="none" role="img" aria-label="${esc(aria || title)}"><line class="g0" x1="0" x2="${slots.length * step}" y1="100" y2="100" vector-effect="non-scaling-stroke"/>${grid}${bars}</svg></div>
      <ol class="sx-x">${axis}</ol></div>
    </figure>`
}
const key = (cls, text) => `<i class="sx-k ${cls}"></i>${esc(text)}`

const card = (title, body, { sub = '', cls = '' } = {}) => `<section class="sx-card ${cls}"><div class="sx-h"><h2>${esc(title)}</h2>${sub ? `<span class="sx-leg">${esc(sub)}</span>` : ''}</div>${body}</section>`
const tile = (label, value, foot, cls = '') => `<div class="sx-kpi ${cls}"><span class="sx-kl">${esc(label)}</span><b class="sx-kn">${value}</b><span class="sx-kf">${foot}</span></div>`

const BOT_KINDS = [['address', 'address'], ['ticker', 'ticker or search'], ['check', '/check'], ['start', '/start'], ['help', 'help']]
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0)

/**
 * The Telegram bot's usage summary (scripts/stocks/tg-bot-usage.mjs writes it to STP_TG_USAGE_SUMMARY), read as
 * numbers and day keys only: whatever else the file held is dropped here. Null when there is no readable file.
 */
export function readBotUsage (file) {
  if (!file) return null
  let raw
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (_) { return null }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.days)) return null
  const days = raw.days.filter((d) => d && DAY_RE.test(d.day)).map((d) => ({ day: d.day, checks: count(d.checks), distinct_chats: count(d.distinct_chats), ...Object.fromEntries([...BOT_KINDS.map(([k]) => k), 'other', 'paced'].map((k) => [k, count(d[k])])) }))
  return { since: DAY_RE.test(raw.since) ? raw.since : null, today: DAY_RE.test(raw.today) ? raw.today : null, distinct_chats_30d: count(raw.distinct_chats_30d), updated_at: typeof raw.updated_at === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(raw.updated_at) ? raw.updated_at : null, days }
}

/** The bot block: checks today, 7 and 30 days; distinct chats a day and over 30 days; the split by kind. */
function botBlock (bot, today) {
  const title = 'Telegram bot @ProofofStockBot'
  if (!bot) return `<div class="sx-row c1 fit">${card(title, '<p class="sx-none">not counting: no summary from the bot on this host</p>')}</div>`
  const byDay = new Map(bot.days.map((d) => [d.day, d]))
  const since = bot.since
  const dayMinus = (n) => new Date(Date.parse(today + 'T00:00:00Z') - n * 864e5).toISOString().slice(0, 10)
  const counted = (d) => since && d >= since
  const sum = (n, k) => { let t = 0; for (let i = 0; i < n; i++) t += (byDay.get(dayMinus(i)) || {})[k] || 0; return t }
  const any = bot.days.some((d) => d.checks > 0 || d.paced > 0)
  const sub = since ? `counting since ${since}${bot.updated_at ? ` · updated ${bot.updated_at.slice(0, 16).replace('T', ' ')} UTC` : ''}` : 'counting'
  // No data yet is said in words: zeros would read as a bot nobody uses.
  if (!any) return `<div class="sx-row c1 fit">${card(title, `<p class="sx-none">counting since ${esc(since || 'its next start')}: no message yet</p>`, { sub: 'a chat is a salted hash on the bot\'s server; never an id, a name or the text' })}</div>`
  // A span that reaches back before counting began says so beside its number: it covers fewer days than its label.
  const part = (n) => (since && dayMinus(n - 1) < since ? ` <small>since ${esc(since)}</small>` : '')
  const t = byDay.get(today) || null
  const row = (k, v) => `<li><span class="k">${esc(k)}</span><span class="v">${v}</span></li>`
  const totals = `<ul class="sx-kv">${[
    row('checks today', String(t ? t.checks : 0)), row('checks, 7 days', sum(7, 'checks') + part(7)), row('checks, 30 days', sum(30, 'checks') + part(30)),
    row('distinct chats today', String(t ? t.distinct_chats : 0)), row('distinct chats, 30 days', bot.distinct_chats_30d + part(30)),
    row('refused, too many a minute', `${sum(30, 'paced')} in 30 days`),
  ].join('')}</ul>`
  const kinds = `<ul class="sx-kv">${BOT_KINDS.map(([k, label]) => row(label, `${t ? t[k] : 0} today · ${sum(30, k)} in 30 days`)).join('')}${row('unreadable', `${t ? t.other : 0} today · ${sum(30, 'other')} in 30 days`)}</ul>`
  const chart = histogram({
    title: 'Bot checks by day', legend: `${key('b0', 'checks')}${key('b1', 'distinct chats')}`, aria: 'Telegram bot checks by day, and the distinct chats that sent them',
    slots: Array.from({ length: 14 }, (_, i) => dayMinus(13 - i)).map((d) => { const v = byDay.get(d); const on = counted(d); return { label: d.slice(8, 10), value: on ? (v ? v.checks : 0) : null, front: on && v ? v.distinct_chats : 0, title: on ? `${d}: ${v ? v.checks : 0} checks from ${v ? v.distinct_chats : 0} chats` : `${d}: before counting began` } }),
  })
  return `<div class="sx-row c3">${chart}${card(title, totals, { sub })}${card('By kind', kinds, { sub: since ? `today · last 30 days, counting since ${since}` : 'today · last 30 days' })}</div>`
}

const TABS = [['overview', 'Overview'], ['visits', 'Visits'], ['mcp', 'MCP'], ['agents', 'Agents'], ['recorder', 'Recorder'], ['exam', 'Exam'], ['days', 'Days'], ['server', 'Server']]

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

/**
 * Calls by the MCP tool names from before 08.12.2026 (apps/stocks-old-tool-names.mjs): per old name, calls today and in
 * all, the last day with a call, the whole quiet days in a row, and whether the removal rule is met (at least
 * `min_days` since the rename AND `quiet_days_needed` quiet days in a row). A name and a day only; null shows unknown.
 */
export function oldNamesCard (r) {
  if (!r) return card('Old MCP tool names', '<p class="sx-none">unknown</p>')
  const row = (x) => `<li><span class="k" title="${esc(x.name)} → ${esc(x.use)}">${esc(x.name)}</span><span class="v">${num(x.today)} today · ${num(x.total)} in all · ${x.last_call ? `last ${esc(x.last_call)}` : 'no call'} · ${num(x.quiet_days)} quiet days · ${x.rule_met ? 'may be removed' : 'keep'}</span></li>`
  return card('Old MCP tool names', `<ul class="sx-kv">${r.names.map(row).join('')}</ul><p class="sx-more">Still answered as the new tools. One may be removed only when both hold: at least ${num(r.min_days)} days since the rename (${esc(r.renamed_on)}, now ${num(r.days_since_rename)}) and ${num(r.quiet_days_needed)} whole days in a row with no call by that name. Quiet days are counted from ${esc(r.since)}, when this counter started. Removal is a release of its own.</p>`, { sub: 'name and day only, every caller counted' })
}

/**
 * Who bought the look-alikes, per chain (apps/stocks-impostor-buyers.mjs boughtTotals over the published ones): the
 * wallets that bought, and of them the likely real buyers with the dollars they paid, the wallets each rule left out,
 * and one line on the filter (11.12). Counts only. `b`: { chain: totals or null }; null shows unknown.
 */
export function lookalikeBuyersCard (b) {
  const chains = Object.entries(b || {})
  if (!chains.length) return card('Look-alike buyers', '<p class="sx-none">unknown</p>')
  const row = ([c, t]) => {
    if (!t) return `<li><span class="k">${esc(CHAIN[c] || c)}</span><span class="v">no file yet</span></li>`
    const real = t.likely_real_buyers == null ? 'likely real: not counted yet' : `${t.likely_real_distinct ? '' : 'up to '}${num(t.likely_real_buyers)} likely real, paid $${Math.round(num(t.likely_real_usd)).toLocaleString('en-US')}${t.likely_real_pending ? ` · ${num(t.likely_real_pending)} fakes still counted` : ''}`
    const out = t.left_out ? ` · left out: ${num(t.left_out.round_trip)} round trip, ${num(t.left_out.bot)} bot, ${num(t.left_out.creator)} creator` : ''
    return `<li><span class="k">${esc(CHAIN[c] || c)}</span><span class="v">${t.buyers_distinct ? '' : 'up to '}${num(t.buyers)} wallets bought · ${esc(real)}${esc(out)}</span></li>`
  }
  return card('Look-alike buyers', `<ul class="sx-kv">${chains.map(row).join('')}</ul><p class="sx-more">${esc(REAL_BUYERS_NOTE)}</p>`, { sub: 'the published look-alikes, counts only' })
}

const SOURCE_WORD = { site: 'site', api: 'API', mcp: 'MCP' }
const OUTCOME_WORD = { lookalike: 'look-alike found', clean: 'clean', unknown: 'unknown' }
const chainWord = (cs) => (Array.isArray(cs) && cs.length ? cs.map((c) => SHORT[c] || '?').join(' + ') : '?')
/**
 * "Wallet scans" (owner, 21.12): per day the scans by source, chain and outcome, and the distinct wallets; then the
 * latest scans, each only as kept (apps/wallet-scan-log.mjs): the last four hex characters, the day, the source and the
 * chain, our own wallets marked. No outcome per row. `s`: read(); null when nothing is counted here.
 */
export function scansCard (s) {
  if (!s) return card('Wallet scans', '<p class="sx-none">no scans counted on this server</p>', { sub: 'counts kept 360 days' })
  const tot = (f) => s.days.reduce((n, d) => n + f(d), 0)
  // A restart counts a wallet seen on both sides twice (at most); a capped set stops counting new ones (at least).
  const bound = (d) => (d.distinct_restarted && d.distinct_capped ? '<small> about</small>' : d.distinct_restarted ? '<small> at most</small>' : d.distinct_capped ? '<small> at least</small>' : '')
  const kv = (k, v) => `<li><span class="k">${esc(k)}</span><span class="v">${v}</span></li>`
  const head = `<ul class="sx-kv">${[
    kv(`scans, ${s.days.length} days`, String(tot((d) => num(d.scans)))),
    kv('by source', SCAN_SOURCES.map((x) => `${SOURCE_WORD[x]} ${tot((d) => num(d.by_source?.[x]))}`).join(' · ')),
    kv('by chain', SCAN_CHAINS_KEPT.map((x) => `${SHORT[x] || x} ${tot((d) => num(d.by_chain?.[x]))}`).join(' · ')),
    kv('by outcome', SCAN_OUTCOMES.map((x) => `${OUTCOME_WORD[x]} ${tot((d) => num(d.by_outcome?.[x]))}`).join(' · ')),
    kv('our own wallets', `${tot((d) => num(d.own))} scans`),
    kv('days kept', `${num(s.kept_days)}${s.oldest ? ` · since ${esc(s.oldest)}` : ''}`),
  ].join('')}</ul>`
  const days = `<div class="sx-scroll"><table class="sx-table"><thead><tr><th>day</th><th class="n">scans</th><th class="n">wallets</th><th class="n">site</th><th class="n">API</th><th class="n">MCP</th><th class="n">Base</th><th class="n">Robinhood</th><th class="n">look-alike</th><th class="n">clean</th><th class="n">unknown</th><th class="n">own</th></tr></thead><tbody>${[...s.days].reverse().map((d) => `<tr${d.scans ? '' : ' class="sx-empty"'}><td>${esc(d.day)}</td><td class="n">${num(d.scans)}</td><td class="n">${num(d.wallets)}${bound(d)}</td>${SCAN_SOURCES.map((x) => `<td class="n">${num(d.by_source?.[x])}</td>`).join('')}${SCAN_CHAINS_KEPT.map((x) => `<td class="n">${num(d.by_chain?.[x])}</td>`).join('')}${SCAN_OUTCOMES.map((x) => `<td class="n">${num(d.by_outcome?.[x])}</td>`).join('')}<td class="n">${num(d.own)}</td></tr>`).join('')}</tbody></table></div>`
  const rows = s.rows.length
    ? `<div class="sx-scroll"><table class="sx-table"><thead><tr><th>wallet</th><th>day</th><th>source</th><th>chain</th><th></th></tr></thead><tbody>${s.rows.map((r) => `<tr><td><code>…${esc(/^[0-9a-f]{4}$/.test(r.tail) ? r.tail : '????')}</code></td><td>${esc(r.day)}</td><td>${esc(SCAN_SOURCES.includes(r.source) ? SOURCE_WORD[r.source] : '?')}</td><td>${esc(chainWord(r.chains))}</td><td>${r.own ? 'own' : ''}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="sx-none">no scan in the days shown</p>'
  return card('Wallet scans', `${head}<div class="sx-sep"></div>${days}<div class="sx-sep"></div>${rows}`, { sub: `site, API and MCP · kept ${num(s.keep_days)} days · a wallet is its last four characters only; distinct wallets by a day's salt, never stored · latest ${s.rows.length}` })
}

/**
 * `callers`: apps/stocks-analytics.mjs callersToday(), today's MCP callers with their address, from memory only; shown
 * under the names when the day shown is today, and nowhere else.
 */
export function statsPage ({ days, runs, exam, now, version, assets, ignoring = null, callers = null, bot = null, server = null, product = '', oldNames = null, restarts = '', lookalikes = null, scans = null }) {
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
  const hours = chains.map(([c, rs]) => [c, recorderHour(rs, now)])
  const worst = hours.some(([, h]) => h.state === 'bad') ? 'bad' : hours.some(([, h]) => h.state === 'warn') ? 'warn' : 'ok'
  const examCls = exam ? (num(exam.failures_total) === 0 ? 'ok' : 'warn') : ''
  const tiles = [
    tile(`People, ${when}`, show(ts?.people), delta == null ? 'no data for the day before' : `${delta > 0 ? '+' : ''}${delta} vs the day before`),
    tile('Per day, 14 days', show(avg), `average over ${real.length} day${real.length === 1 ? '' : 's'} with data`),
    tile(`Stayed 30 s+, ${when}`, show(ts?.engaged), ts ? `median ${show(ts.median_visible_s)} s per person` : 'no data'),
    tile(`MCP agents, ${when}`, ts ? `${show(ts.mcp_use_agents)}<small>/${show(ts.mcp_clients)} called a tool</small>` : '·', ts ? `${num(ts.mcp_discovery_requests)} discovery requests · ${num(ts.mcp_use_requests)} use` : 'no data', 'mcp'),
    tile('Public exam', exam ? `${show(exam.passed)}<small>/${show(exam.total)}</small>` : '·', exam ? `${esc(exam.day)} · ${show(exam.failures_total)} failure${num(exam.failures_total) === 1 ? '' : 's'}` : 'no report from the last 36 h', examCls),
    tile('Recorder, last hour', chains.length ? `${hours.filter(([, h]) => h.state === 'ok').length}<small>/${chains.length} ok</small>` : '·', hours.map(([c, h]) => `${esc(SHORT[c] || c)} ${esc(hourWords(h))}`).join(' · ') || 'no chains', chains.length ? worst : ''),
  ].join('')

  // Overview.
  const overview = `<div class="sx-row c2">${people}${mcpReq}</div>
    <div class="sx-row c4">${card('Pages', topList(ts?.views, { limit: 7 }), { sub: when })}${card('Countries', topList(ts?.countries, { limit: 7 }), { sub: when })}${card('MCP calls', topList(ts?.mcp_calls, { limit: 7, cls: 'mcp' }), { sub: when })}${notCounted(ignoring)}</div>
    ${botBlock(bot, today)}`

  // Visits.
  const actions = ts && Object.keys(ts.actions || {}).length
    ? `<ul class="sx-kv">${Object.entries(ts.actions).map(([a, v]) => { const line = (v || []).map(([k, n]) => `${k} ${n}`).join(' · '); return `<li><span class="k">${esc(ACTION[a] || a)}</span><span class="v" title="${esc(line)}">${esc(line)}</span></li>` }).join('')}</ul>`
    : '<p class="sx-none">none</p>'
  const notPeople = ts ? `<ul class="sx-kv"><li><span class="k">no beacon</span><span class="v">${show(ts.browsers_without_beacon)} browsers</span></li><li><span class="k">bots</span><span class="v">${show(ts.bots)}</span></li><li><span class="k">tools</span><span class="v">${show(ts.tools)}</span></li></ul>` : '<p class="sx-none">none</p>'
  const visits = `<div class="sx-row c2">${people}${median}</div>
    <div class="sx-row c4">${card('Pages', topList(ts?.views, { limit: 7 }), { sub: when })}${card('Countries · came from', `${topList(ts?.countries, { limit: 3 })}<div class="sx-sep"></div>${topList(ts?.refs, { limit: 3 })}`, { sub: when })}${card('Passports · not people', `${topList(ts?.tokens, { limit: 3 })}<div class="sx-sep"></div>${notPeople}`, { sub: when })}${card('Actions', actions, { sub: `${when}, people` })}</div>
    <div class="sx-row c1 fit">${scansCard(scans)}</div>
    <div class="sx-row c1 fit">${cameFromCard(days)}</div>`

  // MCP.
  const split = ts
    ? `<ul class="sx-kv"><li><span class="k">connected</span><span class="v">${show(ts.mcp_clients)} agents</span></li><li><span class="k">called a tool</span><span class="v">${show(ts.mcp_use_agents)}</span></li><li><span class="k">discovery</span><span class="v">${num(ts.mcp_discovery_requests)} requests</span></li><li><span class="k">use</span><span class="v">${num(ts.mcp_use_requests)} requests</span></li></ul><p class="sx-more">An agent counts as use once it calls a tool that day, whatever it calls itself; a probe that calls one counts too.</p>`
    : '<p class="sx-none">none</p>'
  const mcp = `<div class="sx-row c2">${mcpReq}${mcpClients}</div>
    <div class="sx-row c1 fit">${oldNamesCard(oldNames)}</div>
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
    : topList(ts?.mcp_agent_names, { limit: 7, cls: 'mcp', under: underCaller(ts, when === 'today' && callers && callers.day === today ? callers.callers : null, when === 'today' && callers && callers.day === today ? num(callers.dropped) : 0) })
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
    <div class="sx-row c3">${card('Without checkers', agentSplit, { sub: `${when} · by the name a client sends` })}${card('Who called a tool', whoCalled, { sub: `${when} · checkers hidden · under each, its networks${when === 'today' && callers && callers.day === today ? ` and addresses, held in memory since ${String(callers.since).slice(11, 16)} UTC${callers.restart ? ' (restart)' : ''}, never stored` : ''}` })}${card('Over the days shown', `<ul class="sx-kv"><li><span class="k">tool calls</span><span class="v">${agentTotals.calls}</span></li><li><span class="k">days with a call</span><span class="v">${agentTotals.days} of ${real.length}</span></li></ul>`, { sub: 'checkers hidden' })}</div>`

  // Recorder: per chain, a chart of the last runs' time against their budget, and the table.
  const recorder = `<div class="sx-row c2 rec">${chains.map(([c, rs]) => {
    const old = [...rs].reverse()
    const chart = rs.length ? histogram({
      title: `${CHAIN[c] || c}, run time`, kind: 'rec', legend: `${key('ok', 'ok')}${key('warn', '80%+ of budget')}${key('bad', 'stopped')}${key('mk', 'budget')}`, aria: `${CHAIN[c] || c}: the last runs' time against their budget`, single: true,
      slots: old.map((r) => ({ label: hhmm(r), value: r.duration_s ?? null, mark: r.budget_s ?? 0, cls: runState(r), title: `${String(r.started_at || '').slice(0, 16).replace('T', ' ')} UTC: ${r.duration_s ?? '?'} s${r.budget_s ? ` of ${r.budget_s}` : ''}, written ${r.rows_written ?? '?'}/${r.tokens_considered ?? '?'}${r.aborted ? `, stopped: ${String(r.aborted).slice(0, 80)}` : ''}` })),
    }) : ''
    const table = rs.length ? `<div class="sx-scroll"><table class="sx-table"><thead><tr><th>started UTC</th><th class="n">took</th><th class="n">written</th><th class="n">top-ups</th><th class="n">429</th><th>chain</th><th>stopped</th></tr></thead><tbody>${rs.map((r) => {
      const n429 = n429Of(r)
      const took = r.duration_s != null ? `${r.duration_s} s${r.budget_s ? ` of ${r.budget_s}` : ''}` : ''
      const st = runState(r)
      return `<tr class="${st === 'ok' ? '' : st}"><td>${esc(hhmm(r))}</td><td class="n">${esc(took)}</td><td class="n">${show(r.rows_written)}/${show(r.tokens_considered)}</td><td class="n">${show(r.supplemented ?? 0)}${r.supplement_errors ? ` (${show(r.supplement_errors)} failed)` : ''}</td><td class="n">${n429}</td><td>${esc(r.onchain ? (r.onchain.breaker ? 'breaker open' : r.onchain.error ? 'unreachable' : `${r.onchain.tokens_read} read`) : '')}</td><td class="cut" title="${esc(r.aborted ? String(r.aborted) : '')}">${esc(r.aborted ? String(r.aborted).slice(0, 60) : '')}</td></tr>`
    }).join('')}</tbody></table></div>` : '<p class="sx-none">no run today or yesterday</p>'
    return `<div class="sx-col">${chart}${card(`Recorder, ${CHAIN[c] || c}`, table, { sub: rs.length ? `last ${rs.length} runs, newest first · last hour: ${hourWords(recorderHour(rs, now))}` : '' })}</div>`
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
  const dayTable = `<div class="sx-row c1 fit">${card('By day', `<div class="sx-scroll"><table class="sx-table"><thead><tr><th>day</th><th class="n">people</th><th class="n">30 s+</th><th class="n">median s</th><th class="n">no beacon</th><th class="n">bots</th><th class="n">tools</th><th class="n">MCP agents</th><th class="n">called a tool</th><th class="n">tool calls</th><th class="n">MCP requests</th></tr></thead><tbody>${dayRows}</tbody></table></div>`, { sub: 'newest first, UTC' })}</div>`

  // Server: how fast the server answers, its upstreams, jobs, caches and process (apps/stocks-server-timings.mjs), built
  // there as HTML from aggregates only.
  const panels = { overview, visits, mcp, agents, recorder, exam: examPanel + `
    <div class="sx-row c1 fit">${lookalikeBuyersCard(lookalikes)}</div>`, days: dayTable, server: server || '<div class="sx-row c1 fit"><section class="sx-card"><p class="sx-none">no server timings on this page</p></section></div>' }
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
    <div class="sx-top-line"><h1>Stats</h1><p class="sx-sub">Private · aggregates only, no visitor's address, no user agent · a scanned wallet as its last four characters · a person counts once a day · ${esc(range)}</p><span class="sx-built">built ${esc(new Date(now).toISOString().slice(0, 16).replace('T', ' '))} UTC · v${esc(version)}${restarts ? ` · ${esc(restarts)}; the day's counts are read from files and kept across them` : ''}</span></div>
    ${product}
    <div class="sx-kpis">${tiles}</div>
    <div class="sx-tabbed">${TABS.map(([id], i) => `<input class="sx-r sr" type="radio" name="sx-tab" id="sx-t-${id}"${i === 0 ? ' checked' : ''}>`).join('')}
    <nav class="sx-tabs" aria-label="Sections">${TABS.map(([id, label]) => `<label for="sx-t-${id}">${esc(label)}</label>`).join('')}</nav>
    <div class="sx-panels">${TABS.map(([id, label]) => `<section class="sx-panel sx-p-${id}" aria-label="${esc(label)}">${panels[id]}</section>`).join('')}</div></div>
  </main>
</body>
</html>`
}
