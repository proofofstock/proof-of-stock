// @ts-check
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
// The layout is the owner's spec of 23.12 (deployment/STATS.md, "The layout"): a header with the page's one period
// switch, a status line that is green or lists the problems, six tiles, then five tabs (Overview, Audience, Agents,
// Product, System). A block is one node in the page and carries the tabs it shows on (Overview surfaces blocks that live
// in the other tabs); a block with no data is not drawn, and each tab says in one "No data" line what it left out and
// why. Lists and tables scroll inside their own box, nothing else does. The tabs, the period and a card's views are
// radio inputs and CSS (no script); the histograms are inline SVG drawn here, with geometry attributes and classes only,
// since the CSP has no 'unsafe-inline' for styles. apps/stats-layout-browser.test.mjs holds the layout.
import fs from 'node:fs'
import path from 'node:path'
import { REAL_BUYERS_NOTE } from './stocks-impostor-buyers.mjs'
import { SCAN_SOURCES, SCAN_CHAINS_KEPT, SCAN_OUTCOMES } from './wallet-scan-log.mjs'
import { esc, num, fullNum, shortNum, spark, kpiParts, card, help, listBox, tableBox, viewCard, perPeriod, PERIODS, DEFAULT_PERIOD } from './stats-parts.mjs'
import { agentTrendBlocks } from './stats-agent-trend.mjs'
import { AUTOMATED_LABEL, AUTOMATED_DWELL_S } from './stocks-automated-visits.mjs'

/** @typedef {import('./stats-parts.mjs').Period} Period */
/** @typedef {{ day: string, summary: any }} Day */

/** @type {Record<string, string>} */
const CHAIN = { base: 'Base', robinhood: 'Robinhood Chain' }
/** @type {Record<string, string>} */
const SHORT = { base: 'Base', robinhood: 'Robinhood' }
export const STATS_GATE = 'X-Pos-Stats'

/**
 * The last `n` recorder run rows of a chain, newest first, from today's and yesterday's run files.
 * @param {string} root @param {number} [n] @param {number} [now]
 * @returns {any[]}
 */
export function lastRuns (root, n = 8, now = Date.now()) {
  /** @type {any[]} */
  const rows = []
  for (const d of [0, 1]) {
    const f = path.join(root, 'stock-peg', `stock-peg-runs-${new Date(now - d * 864e5).toISOString().slice(0, 10)}.jsonl`)
    let text = ''
    try { text = fs.readFileSync(f, 'utf8') } catch (_) { continue }
    for (const l of text.trim().split('\n').reverse()) { try { rows.push(JSON.parse(l)) } catch (_) { /* a torn line */ } if (rows.length >= n) return rows }
  }
  return rows
}

/** @param {unknown} v */
const show = (v) => (v == null || !Number.isFinite(Number(v)) ? '·' : esc(v))
/** @param {[string, number][]|null|undefined} a */
const sum = (a) => (a || []).reduce((n, [, v]) => n + num(v), 0)
/** @param {any} s */
const toolCalls = (s) => (/** @type {[string, number][]} */ (s.mcp_calls || [])).filter(([k]) => /^tools\/call /.test(k)).reduce((n, [, v]) => n + num(v), 0)
// Every MCP request of the day. summarise() counts the rows; sum(mcp_calls) is the fallback for a summary that has
// no count of its own, and it can only undercount, since mcp_calls keeps its top 15 keys.
/** @param {any} s */
const requests = (s) => (s.mcp_requests != null ? num(s.mcp_requests) : sum(s.mcp_calls))
/** @param {any} r */
const hhmm = (r) => String(r.started_at || '').slice(11, 16)
/** @param {any} r */
const runState = (r) => (r.aborted ? 'bad' : r.duration_s != null && r.budget_s && r.duration_s / r.budget_s >= 0.8 ? 'warn' : 'ok')
/** @param {any} r */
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
 * @param {any[]} rs @param {number} now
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
/**
 * "4 runs · 1 stopped · 49×429", or "none in the last hour (last 10:07)".
 * @param {ReturnType<typeof recorderHour>} h
 */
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
 * @param {Day[]} days
 */
export function cameFrom (days) {
  /** @type {Map<string, { host: string, people: number, loads: number, days: Map<string, { people: number, loads: number }> }>} */
  const hosts = new Map()
  /** @type {string|null} */
  let loadsSince = null
  /** @param {string} h */
  const at = (h) => { let x = hosts.get(h); if (!x) { x = { host: h, people: 0, loads: 0, days: new Map() }; hosts.set(h, x) } return x }
  for (const { day, summary: s } of days || []) {
    if (!s) continue
    if (Array.isArray(s.load_refs) && !loadsSince) loadsSince = day
    for (const [k, field] of /** @type {['people'|'loads', string][]} */ ([['people', 'refs'], ['loads', 'load_refs']])) {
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
/** @param {string} d */
const dm = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}`
/** "Came from, by day": every host, in a table that scrolls in its box. '' when no host came up in the days shown. @param {Day[]} days */
function cameFromCard (days) {
  const { hosts, loadsSince } = cameFrom(days)
  if (!hosts.length) return ''
  const body = `<p class="sx-lh">${hosts.length} host${hosts.length === 1 ? '' : 's'}</p>` + tableBox(`<table class="sx-table"><thead><tr><th>host</th><th class="n">people</th><th class="n">page loads</th><th>busiest days, people/loads</th></tr></thead><tbody>${hosts.map((h) => `<tr><td class="cut" title="${esc(h.host)}">${esc(h.host)}</td><td class="n">${h.people}</td><td class="n">${loadsSince ? h.loads : '·'}</td><td>${esc(h.days.slice(0, 4).map((d) => `${dm(d.day)} ${d.people}/${loadsSince ? d.loads : '·'}`).join(' · '))}</td></tr>`).join('')}</tbody></table>`, 'Came from, by host')
  const span = days && days.length ? `${dm(days[0].day)} to ${dm(days[days.length - 1].day)}` : ''
  const note = loadsSince ? `page loads kept since ${dm(loadsSince)}; before it, people only` : 'page loads not kept on any day shown; people only'
  return card('Came from, by day', body, { sub: `${span} · host only · ${note}`, more: 'Over the days shown, not the page\'s period. People: pages that ran their script and named the host. Page loads: visitors of any class whose load carried it, bots too. A host only, never a path or a query.' })
}
/** @type {Record<string, string>} */
const ACTION = { section: 'sections seen', chip: 'headline buttons', search: 'searches', command: 'commands', faq: 'questions opened', copy: 'copied', out: 'links out', tab: 'chain switch', board: 'board rows' }

// A native meter, not a styled span: no style attribute would apply under the CSP.
/** @param {unknown} v @param {unknown} max @param {string} [cls] */
const meter = (v, max, cls = '') => `<meter class="sx-bar ${cls}" min="0" max="${Math.max(1, num(max))}" value="${Math.max(0, num(v))}"></meter>`

/**
 * Rows `[[key, count]]` as label, bar and count, every one of them (the list scrolls in its box). `under(key)`, when
 * given, gives lines `[class, text]` set under that row (a caller's networks and today's addresses), escaped here like
 * the rest. No row: "none".
 * @param {[string, number][]|null|undefined} rows
 * @param {{ cls?: string, under?: ((k: string) => [string, string][])|null }} [o]
 */
function topList (rows, { cls = '', under = null } = {}) {
  const a = rows || []
  if (!a.length) return '<p class="sx-none">none</p>'
  const max = Math.max(1, ...a.map(([, v]) => num(v)))
  /** @param {string} k */
  const lines = (k) => (under ? under(k) : []).filter(([, u]) => u).map(([c, u]) => `<span class="${c === 'sx-ip' ? 'sx-ip' : 'sx-net'}" title="${esc(u)}">${esc(u)}</span>`).join('')
  return `<ul class="sx-top">${a.map(([k, v]) => `<li><span class="k" title="${esc(k)}">${esc(k)}</span>${meter(v, max, cls)}<b>${show(v)}</b>${lines(k)}</li>`).join('')}</ul>`
}

/**
 * What goes under each caller of "Who called a tool" (owner, 08.12), for topList's `under`:
 *   the networks its agents called from, from the day's files: "AS64500 EXAMPLE-CLOUD 2 · AS64501 EXAMPLE-HOSTING 1", in agents;
 *   when the day shown is today, each address it called from, from the server's memory only (apps/stocks-analytics.mjs
 *   callersToday): "203.0.113.5 · AS64500 EXAMPLE-CLOUD · 12 calls", at most IPS_SHOWN of them.
 * A name with nothing known gets no line.
 */
const IPS_SHOWN = 5
/**
 * @param {any} s @param {{ name: string, ip: string, net?: string|null, calls: number }[]|null} callers @param {number} [dropped]
 * @returns {(name: string) => [string, string][]}
 */
const underCaller = (s, callers, dropped = 0) => {
  /** @type {Map<string, [string, number][]>} */
  const m = new Map((s?.mcp_agent_nets || []).filter((/** @type {any} */ e) => Array.isArray(e) && Array.isArray(e[1])).map((/** @type {any} */ [n, nets]) => [n, nets]))
  /** @type {Map<string, NonNullable<typeof callers>>} */
  const ips = new Map()
  for (const c of callers || []) { if (!ips.has(c.name)) ips.set(c.name, []); ips.get(c.name)?.push(c) }
  return (name) => {
    /** @type {[string, string][]} */
    const out = [['sx-net', (m.get(name) || []).map(([net, n]) => `${net} ${num(n)}`).join(' · ')]]
    const mine = ips.get(name) || []
    for (const c of mine.slice(0, IPS_SHOWN)) out.push(['sx-ip', `${c.ip}${c.net ? ` · ${c.net}` : ''} · ${num(c.calls)} call${num(c.calls) === 1 ? '' : 's'}`])
    if (mine.length > IPS_SHOWN) out.push(['sx-ip', `+${mine.length - IPS_SHOWN} more addresses`])
    if (dropped && name === '(no name)') out.push(['sx-ip', `and ${num(dropped)} callers past today's cap, whose addresses are not held`])
    return out
  }
}

/**
 * A histogram's body: one slot per day (or run), bars from the baseline, and under each its short value and its label.
 * `slots`: [{ label, title, value, front?, mark?, cls? }]. `front` is a part of `value` drawn over it (people who stayed
 * 30 s, tool calls among requests); `mark` is a level drawn as a tick (a run's time budget). The plot stretches to its
 * box; the labels are HTML in as many equal columns, so they line up with the bars at any width. A value under a bar is
 * short (1.2k, 123k); the exact one is the bar's title and the label's tooltip, on hover or a tap (owner's spec, 23.12).
 * Above the plot, one line: the top of the scale and the legend (`legend`, HTML).
 * @param {{ slots: { label: string, title: string, value: number|null, front?: number, mark?: number, cls?: string }[], kind?: string, aria: string, single?: boolean, legend?: string }} o
 */
function chartBody ({ slots, kind = '', aria, single = false, legend = '' }) {
  const max = Math.max(1, ...slots.map((s) => Math.max(num(s.value), num(s.mark))))
  /** @param {unknown} v */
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
  // A short value may break before its unit ("1.2" over "k") where a day's column is narrower than it, as on a phone.
  const axis = slots.map((s) => `<li class="${esc(s.cls || '')}" tabindex="-1" data-v="${esc(s.title)}"><b>${esc(shortNum(s.value)).replace(/([kMB])$/, '<wbr>$1')}</b><span>${esc(s.label)}</span></li>`).join('')
  return `<div class="sx-chartbody ${esc(kind)}"><div class="sx-ptop"><span class="sx-ymax">${esc(shortNum(max))}</span><span class="sx-leg">${legend}</span></div><div class="sx-plot"><svg class="sx-svg" viewBox="0 0 ${Math.max(1, slots.length) * step} 100" preserveAspectRatio="none" role="img" aria-label="${esc(aria)}"><line class="g0" x1="0" x2="${slots.length * step}" y1="100" y2="100" vector-effect="non-scaling-stroke"/>${grid}${bars}</svg></div>
      <ol class="sx-x">${axis}</ol></div>`
}
/** @param {string} cls @param {string} text */
const key = (cls, text) => `<i class="sx-k ${cls}"></i>${esc(text)}`
/** A chart in a card of its own. @param {string} title @param {string} body @param {string} [cls] */
const chartCard = (title, body, cls = '') => `<figure class="sx-card sx-chart ${cls}"><figcaption class="sx-h"><h2>${esc(title)}</h2></figcaption>${body}</figure>`

const BOT_KINDS = [['address', 'address'], ['ticker', 'ticker or search'], ['check', '/check'], ['start', '/start'], ['help', 'help']]
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
/** @param {unknown} v */
const count = (v) => (Number.isInteger(v) && /** @type {number} */ (v) >= 0 ? /** @type {number} */ (v) : 0)

/**
 * The Telegram bot's usage summary (scripts/stocks/tg-bot-usage.mjs writes it to STP_TG_USAGE_SUMMARY), read as
 * numbers and day keys only: whatever else the file held is dropped here. Null when there is no readable file.
 * @param {string|null|undefined} file
 */
export function readBotUsage (file) {
  if (!file) return null
  let raw
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (_) { return null }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.days)) return null
  const days = raw.days.filter((/** @type {any} */ d) => d && DAY_RE.test(d.day)).map((/** @type {any} */ d) => ({ day: d.day, checks: count(d.checks), distinct_chats: count(d.distinct_chats), ...Object.fromEntries([...BOT_KINDS.map(([k]) => k), 'other', 'paced'].map((k) => [k, count(d[k])])) }))
  return { since: DAY_RE.test(raw.since) ? raw.since : null, today: DAY_RE.test(raw.today) ? raw.today : null, distinct_chats_30d: count(raw.distinct_chats_30d), updated_at: typeof raw.updated_at === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(raw.updated_at) ? raw.updated_at : null, days }
}

const BOT_TITLE = 'Telegram bot @ProofofStockBot'
/**
 * The bot: a chart of checks by day, and one card "Totals / By kind" (checks today, 7 and 30 days; distinct chats a day
 * and over 30 days; the split by kind). Its own spans, never the page's period. No bot, or no message yet: no block, and
 * the reason in words (zeros would read as a bot nobody uses).
 * @param {any} bot  readBotUsage() @param {string} today
 * @returns {{ chart: string, card: string, missing: string|null }}
 */
function botBlock (bot, today) {
  if (!bot) return { chart: '', card: '', missing: 'not counting: no summary from the bot on this host' }
  /** @type {Map<string, any>} */
  const byDay = new Map(bot.days.map((/** @type {any} */ d) => [d.day, d]))
  const since = bot.since
  /** @param {number} n */
  const dayMinus = (n) => new Date(Date.parse(today + 'T00:00:00Z') - n * 864e5).toISOString().slice(0, 10)
  /** @param {string} d */
  const counted = (d) => since && d >= since
  /** @param {number} n @param {string} k */
  const sum = (n, k) => { let t = 0; for (let i = 0; i < n; i++) t += (byDay.get(dayMinus(i)) || {})[k] || 0; return t }
  const any = bot.days.some((/** @type {any} */ d) => d.checks > 0 || d.paced > 0)
  if (!any) return { chart: '', card: '', missing: `counting since ${since || 'its next start'}: no message yet` }
  const sub = since ? `counting since ${since}${bot.updated_at ? ` · updated ${bot.updated_at.slice(0, 16).replace('T', ' ')} UTC` : ''}` : 'counting'
  // A span that reaches back before counting began says so beside its number: it covers fewer days than its label.
  /** @param {number} n */
  const part = (n) => (since && dayMinus(n - 1) < since ? ` <small>since ${esc(since)}</small>` : '')
  const t = byDay.get(today) || null
  /** @param {string} k @param {string} v */
  const row = (k, v) => `<li><span class="k">${esc(k)}</span><span class="v">${v}</span></li>`
  const totals = `<ul class="sx-kv">${[
    row('checks today', String(t ? t.checks : 0)), row('checks, 7 days', sum(7, 'checks') + part(7)), row('checks, 30 days', sum(30, 'checks') + part(30)),
    row('distinct chats today', String(t ? t.distinct_chats : 0)), row('distinct chats, 30 days', bot.distinct_chats_30d + part(30)),
    row('refused, too many a minute', `${sum(30, 'paced')} in 30 days`),
  ].join('')}</ul>`
  const kinds = `<ul class="sx-kv">${BOT_KINDS.map(([k, label]) => row(label, `${t ? t[k] : 0} today · ${sum(30, k)} in 30 days`)).join('')}${row('unreadable', `${t ? t.other : 0} today · ${sum(30, 'other')} in 30 days`)}</ul>`
  const chart = chartCard('Bot checks by day', chartBody({
    legend: `${key('b0', 'checks')}${key('b1', 'distinct chats')}`, aria: 'Telegram bot checks by day, and the distinct chats that sent them',
    slots: Array.from({ length: 14 }, (_, i) => dayMinus(13 - i)).map((d) => { const v = byDay.get(d); const on = counted(d); return { label: d.slice(8, 10), value: on ? (v ? v.checks : 0) : null, front: on && v ? v.distinct_chats : 0, title: on ? `${d}: ${v ? v.checks : 0} checks from ${v ? v.distinct_chats : 0} chats` : `${d}: before counting began` } }),
  }))
  const c = viewCard({ id: 'bot', title: BOT_TITLE, sub, more: 'Its own spans (today, 7 and 30 days), not the page\'s period. A chat is a salted hash on the bot\'s server; never an id, a name or the text.', views: [{ key: 'totals', label: 'Totals', body: totals }, { key: 'kinds', label: 'By kind', body: kinds }] })
  return { chart, card: c, missing: null }
}

/**
 * Who leaves no row at all (apps/stocks-analytics.mjs, deployment/STATS.md "Not counting ourselves"): counts and a
 * date, never an address, because a dashboard ends up in a screenshot. `ignoring` is the counter's own summary; null
 * when there is none to show, and then the card is not drawn (the System section says "unknown" in its "No data" line).
 * @param {any} ignoring
 */
function notCounted (ignoring) {
  if (!ignoring) return ''
  const n = num(ignoring.configured)
  // The class goes on the value, not the row: .sx-kv li is display: contents, so a row paints nothing of its own.
  /** @param {string} k @param {string} v @param {string} [cls] */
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
 * @param {Day[]} days
 * @returns {{ perDay: { day: string, names: number|null, again: number }[], names: { name: string, days: number, streak: number, last: string }[] }}
 */
export function returningNames (days) {
  const NO_NAME = new Set(['(no name)', 'other', ''])
  /** @param {any} s */
  const namesOf = (s) => new Set((s?.mcp_agent_names || []).map((/** @type {any} */ e) => String(Array.isArray(e) ? e[0] : '').trim().toLowerCase()).filter((/** @type {string} */ x) => !NO_NAME.has(x)))
  /** @type {{ day: string, names: number|null, again: number }[]} */
  const perDay = []
  /** @type {Map<string, { name: string, days: number, streak: number, run: number, last: string }>} */
  const byName = new Map()
  /** @type {Set<string>|null} */
  let prev = null
  /** @type {string|null} */
  let prevDay = null
  for (const { day, summary } of days) {
    if (!summary) { perDay.push({ day, names: null, again: 0 }); prev = null; prevDay = day; continue }
    const set = namesOf(summary)
    // "The day before" is the calendar day before, with data: a gap in the files breaks a run, it never joins one.
    const consecutive = Boolean(prev && prevDay && Date.parse(day) - Date.parse(prevDay) === 864e5)
    const before = prev
    perDay.push({ day, names: set.size, again: consecutive && before ? [...set].filter((x) => before.has(x)).length : 0 })
    for (const x of set) {
      const r = byName.get(x) || { name: x, days: 0, streak: 0, run: 0, last: day }
      r.run = consecutive && before && before.has(x) ? r.run + 1 : 1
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
 * `min_days` since the rename AND `quiet_days_needed` quiet days in a row). A name and a day only; null draws no card.
 * @param {any} r
 */
export function oldNamesCard (r) {
  if (!r) return ''
  /** @param {any} x */
  const row = (x) => `<li><span class="k" title="${esc(x.name)} → ${esc(x.use)}">${esc(x.name)}</span><span class="v">${num(x.today)} today · ${num(x.total)} in all · ${x.last_call ? `last ${esc(x.last_call)}` : 'no call'} · ${num(x.quiet_days)} quiet days · ${x.rule_met ? 'may be removed' : 'keep'}</span></li>`
  return card('Old MCP tool names', `<ul class="sx-kv">${r.names.map(row).join('')}</ul><p class="sx-more">Still answered as the new tools. One may be removed only when both hold: at least ${num(r.min_days)} days since the rename (${esc(r.renamed_on)}, now ${num(r.days_since_rename)}) and ${num(r.quiet_days_needed)} whole days in a row with no call by that name. Quiet days are counted from ${esc(r.since)}, when this counter started. Removal is a release of its own.</p>`, { sub: 'name and day only, every caller counted' })
}

/**
 * Who bought the look-alikes, per chain (apps/stocks-impostor-buyers.mjs boughtTotals over the published ones): the
 * wallets that bought, and of them the likely real buyers with the dollars they paid, the wallets each rule left out,
 * and one line on the filter (11.12). Counts only. `b`: { chain: totals or null }; '' when there is nothing to show.
 * On the Product tab since 23.12: it is about the look-alikes' buyers, not the exam.
 * @param {Record<string, any>|null|undefined} b
 */
export function lookalikeBuyersCard (b) {
  const chains = Object.entries(b || {})
  if (!chains.length) return ''
  /** @param {[string, any]} e */
  const row = ([c, t]) => {
    if (!t) return `<li><span class="k">${esc(CHAIN[c] || c)}</span><span class="v">no file yet</span></li>`
    const real = t.likely_real_buyers == null ? 'likely real: not counted yet' : `${t.likely_real_distinct ? '' : 'up to '}${num(t.likely_real_buyers)} likely real, paid $${Math.round(num(t.likely_real_usd)).toLocaleString('en-US')}${t.likely_real_pending ? ` · ${num(t.likely_real_pending)} fakes still counted` : ''}`
    const out = t.left_out ? ` · left out: ${num(t.left_out.round_trip)} round trip, ${num(t.left_out.bot)} bot, ${num(t.left_out.creator)} creator` : ''
    return `<li><span class="k">${esc(CHAIN[c] || c)}</span><span class="v">${t.buyers_distinct ? '' : 'up to '}${num(t.buyers)} wallets bought · ${esc(real)}${esc(out)}</span></li>`
  }
  return card('Look-alike buyers', `<ul class="sx-kv">${chains.map(row).join('')}</ul>`, { sub: 'the published look-alikes, counts only', more: REAL_BUYERS_NOTE })
}

/** @type {Record<string, string>} */
const SOURCE_WORD = { site: 'site', api: 'API', mcp: 'MCP' }
/** @type {Record<string, string>} */
const OUTCOME_WORD = { lookalike: 'look-alike found', clean: 'clean', unknown: 'unknown' }
/** @param {unknown} cs */
const chainWord = (cs) => (Array.isArray(cs) && cs.length ? cs.map((c) => SHORT[c] || '?').join(' + ') : '?')
/**
 * "Wallet scans" (owner, 21.12): per day the scans by source, chain and outcome, and the distinct wallets; then the
 * latest scans, each only as kept (apps/wallet-scan-log.mjs): the last four hex characters, the day, the source and the
 * chain, our own wallets marked. No outcome per row. `s`: read(); '' when nothing is counted here. Two views, "By day"
 * and "Latest", each a table that scrolls in its box.
 * @param {any} s
 */
export function scansCard (s) {
  if (!s) return ''
  /** @param {(d: any) => number} f */
  const tot = (f) => s.days.reduce((/** @type {number} */ n, /** @type {any} */ d) => n + f(d), 0)
  // A restart counts a wallet seen on both sides twice (at most); a capped set stops counting new ones (at least).
  /** @param {any} d */
  const bound = (d) => (d.distinct_restarted && d.distinct_capped ? '<small> about</small>' : d.distinct_restarted ? '<small> at most</small>' : d.distinct_capped ? '<small> at least</small>' : '')
  /** @param {string} k @param {string} v */
  const kv = (k, v) => `<li><span class="k">${esc(k)}</span><span class="v">${v}</span></li>`
  const head = `<ul class="sx-kv">${[
    kv(`scans, ${s.days.length} days`, String(tot((d) => num(d.scans)))),
    kv('by source', SCAN_SOURCES.map((x) => `${SOURCE_WORD[x]} ${tot((d) => num(d.by_source?.[x]))}`).join(' · ')),
    kv('by chain', SCAN_CHAINS_KEPT.map((x) => `${SHORT[x] || x} ${tot((d) => num(d.by_chain?.[x]))}`).join(' · ')),
    kv('by outcome', SCAN_OUTCOMES.map((x) => `${OUTCOME_WORD[x]} ${tot((d) => num(d.by_outcome?.[x]))}`).join(' · ')),
    kv('our own wallets', `${tot((d) => num(d.own))} scans`),
    kv('days kept', `${num(s.kept_days)}${s.oldest ? ` · since ${esc(s.oldest)}` : ''}`),
  ].join('')}</ul>`
  const days = `<p class="sx-lh">${s.days.length} days</p>` + tableBox(`<table class="sx-table"><thead><tr><th>day</th><th class="n">scans</th><th class="n">wallets</th><th class="n">site</th><th class="n">API</th><th class="n">MCP</th><th class="n">Base</th><th class="n">Robinhood</th><th class="n">look-alike</th><th class="n">clean</th><th class="n">unknown</th><th class="n">own</th></tr></thead><tbody>${[...s.days].reverse().map((d) => `<tr${d.scans ? '' : ' class="sx-empty"'}><td>${esc(d.day)}</td><td class="n">${num(d.scans)}</td><td class="n">${num(d.wallets)}${bound(d)}</td>${SCAN_SOURCES.map((x) => `<td class="n">${num(d.by_source?.[x])}</td>`).join('')}${SCAN_CHAINS_KEPT.map((x) => `<td class="n">${num(d.by_chain?.[x])}</td>`).join('')}${SCAN_OUTCOMES.map((x) => `<td class="n">${num(d.by_outcome?.[x])}</td>`).join('')}<td class="n">${num(d.own)}</td></tr>`).join('')}</tbody></table>`, 'Wallet scans by day')
  const rows = s.rows.length
    ? `<p class="sx-lh">latest ${s.rows.length}</p>` + tableBox(`<table class="sx-table"><thead><tr><th>wallet</th><th>day</th><th>source</th><th>chain</th><th></th></tr></thead><tbody>${s.rows.map((/** @type {any} */ r) => `<tr><td><code>…${esc(/^[0-9a-f]{4}$/.test(r.tail) ? r.tail : '????')}</code></td><td>${esc(r.day)}</td><td>${esc(SCAN_SOURCES.includes(r.source) ? SOURCE_WORD[r.source] : '?')}</td><td>${esc(chainWord(r.chains))}</td><td>${r.own ? 'own' : ''}</td></tr>`).join('')}</tbody></table>`, 'Latest wallet scans')
    : '<p class="sx-none">no scan in the days shown</p>'
  return viewCard({ id: 'scans', title: 'Wallet scans', sub: `site, API and MCP · kept ${num(s.keep_days)} days`, more: 'A wallet is its last four characters only; distinct wallets by a day\'s salt, never stored. No outcome per row. Its own days, not the page\'s period.', top: `<aside class="sx-vtop">${head}</aside>`, views: [{ key: 'days', label: 'By day', body: days }, { key: 'latest', label: 'Latest', body: rows }] })
}

// The day lists keep only their top rows (summarise in scripts/stocks/analytics-report.mjs): the page says "top".
/** @type {Record<string, number>} */
const DAY_TOP = { views: 15, countries: 10, refs: 10, tokens: 15, mcp_calls: 15, mcp_client_names: 10, mcp_agent_names: 10 }
/** @type {Record<Period, string>} */
const PERIOD_WORD = { today: 'today', yday: 'yesterday', d7: '7 days', d14: '14 days' }
const TABS = /** @type {const} */ ([['overview', 'Overview'], ['audience', 'Audience'], ['agents', 'Agents'], ['product', 'Product'], ['system', 'System']])
// The System tab's sections, each its own radio in the tabs' group, so a problem in the status line opens its section.
const SYSTEM = /** @type {const} */ ([['system', 'Recorder'], ['exam', 'Exam'], ['server', 'Server'], ['names', 'Old MCP tool names'], ['counted', 'Not counted']])

/** @param {string} d @param {number} n */
const dayMinus = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') - n * 864e5).toISOString().slice(0, 10)
/** The days a period covers, oldest first. @param {Period} p @param {string} today */
const windowOf = (p, today) => (p === 'today' ? [today] : p === 'yday' ? [dayMinus(today, 1)] : Array.from({ length: p === 'd7' ? 7 : 14 }, (_, i) => dayMinus(today, (p === 'd7' ? 6 : 13) - i)))
/**
 * An arrow and a difference. `short`: the difference as a tile's one line holds it (0.4, 891, 1.2k), the exact one in
 * the span's title. A tile of 112 px has room for one line here, and "+890.5" with its words wrapped to two at 390 and
 * 1280 px and pushed the bottom line out of the tile (site audit, 24.12).
 * @param {number} d @param {string} what @param {{ short?: boolean }} [o]
 */
const arrow = (d, what, { short = false } = {}) => {
  const a = Math.abs(d), sign = d > 0 ? '+' : d < 0 ? '−' : '±'
  const shown = short && a >= 10 ? shortNum(Math.round(a)) : fullNum(a)
  const title = shown !== fullNum(a) ? ` title="${sign}${esc(fullNum(a))} ${esc(what)}"` : ''
  return `<span class="px-tr ${d > 0 ? 'up' : d < 0 ? 'down' : 'flat'}"${title}>${d > 0 ? '▲' : d < 0 ? '▼' : '='} ${sign}${esc(shown)} ${what}</span>`
}

/** @param {string} tabs  space separated tab keys @param {string} w  half, third, full @param {string} html */
const blk = (tabs, w, html) => (html ? `<div class="sx-blk w-${w} ${tabs.split(' ').map((t) => `t-${t}`).join(' ')}">${html}</div>` : '')

/**
 * A card of two switches (what × whose), four views: the agents chart ("Requests / Agents", "All / Without probes").
 * @param {{ id: string, title: string, a: [string, string][], b: [string, string][], views: string[], more?: string, cls?: string }} o
 */
function viewCard2 ({ id, title, a, b, views, more = '', cls = '' }) {
  const radios = [...a.map(([k], i) => `<input class="sx-r sr" type="radio" name="sx-v-${id}-a" id="sx-v-${id}-${k}"${i === 0 ? ' checked' : ''}>`), ...b.map(([k], i) => `<input class="sx-r sr" type="radio" name="sx-v-${id}-b" id="sx-v-${id}-${k}"${i === 0 ? ' checked' : ''}>`)].join('')
  /** @param {[string, string][]} g @param {string} label */
  const nav = (g, label) => `<nav class="sx-vt" aria-label="${esc(label)}">${g.map(([k, l]) => `<label for="sx-v-${id}-${k}">${esc(l)}</label>`).join('')}</nav>`
  return `<section class="sx-card sx-views2 ${cls}" aria-label="${esc(title)}">${radios}<header class="sx-h"><h2>${esc(title)}</h2>${help(more)}${nav(a, `${title}: what`)}${nav(b, `${title}: whose`)}</header><div class="sx-vs">${views.map((v) => `<div class="sx-v">${v}</div>`).join('')}</div></section>`
}

/**
 * The page. `days`: dailySummaries() oldest first; `runs`: { chain: lastRuns() }; `exam`: the /api/exam body or null.
 * `product`: productBlock() (apps/stocks-product.mjs), or '' / null where it could not be built. `health`: today's
 * requests and 5xx (apps/stocks-server-timings.mjs serverToday), or null. `callers`: apps/stocks-analytics.mjs
 * callersToday(), today's MCP callers with their address, from memory only; shown under the names on today's view of
 * "Who called a tool", and nowhere else. `agentTrend`: apps/stats-agent-trend.mjs createAgentTrend().get(), or null.
 * @param {{ days: Day[], runs: Record<string, any[]>, exam: any, now: number, version: string, assets: { css: string, docsCss: string },
 *   ignoring?: any, callers?: any, bot?: any, server?: string|null, product?: any, oldNames?: any, restarts?: string,
 *   lookalikes?: Record<string, any>|null, scans?: any, health?: { s5xx: number, requests: number, level?: 'bad'|'warn'|null, text?: string, summary?: string, calm?: string }|null,
 *   agentTrend?: import('./stats-agent-trend.mjs').Trend|null }} o
 */
export function statsPage ({ days, runs, exam, now, version, assets, ignoring = null, callers = null, bot = null, server = null, product = null, oldNames = null, restarts = '', lookalikes = null, scans = null, health = null, agentTrend = null }) {
  const today = new Date(now).toISOString().slice(0, 10)
  /** @type {Map<string, any>} */
  const byDay = new Map(days.filter((d) => d.summary).map((d) => [d.day, d.summary]))
  const real = days.filter((d) => d.summary)
  const prod = product && typeof product === 'object' ? product : null
  /** @type {Record<string, [string, string][]>} the blocks each tab left out, with why */
  const missing = Object.fromEntries([...TABS, ...SYSTEM].map(([k]) => [k, []]))
  /** @param {string} tabs @param {string} what @param {string} why */
  const miss = (tabs, what, why) => { for (const t of tabs.split(' ')) missing[t].push([what, why]) }
  /** @param {Period} p */
  const daysOf = (p) => windowOf(p, today).map((d) => byDay.get(d)).filter(Boolean)
  /** @param {Period} p */
  const single = (p) => p === 'today' || p === 'yday'
  // Full days only: today is still running, so an average with it in would be low (owner's spec, 23.12).
  const fullDays = real.filter((d) => d.day < today)
  /** @param {(s: any) => unknown} f @param {any[]} ss */
  const avg = (f, ss) => (ss.length ? Math.round(ss.reduce((n, s) => n + num(f(s)), 0) / ss.length * 10) / 10 : null)
  /** @param {(s: any) => unknown} f @param {any[]} ss */
  const total = (f, ss) => ss.reduce((n, s) => n + num(f(s)), 0)
  /** The full days of a window that have data. @param {string[]} win */
  const fullOf = (win) => win.filter((d) => d < today).map((d) => byDay.get(d)).filter(Boolean)

  // ── The tiles: two that follow the period, four of the week (apps/stocks-product.mjs).
  /**
   * A tile that follows the period. Today is never set against a whole yesterday: "day not finished", no arrow, until
   * the counter keeps hours. Yesterday against the day before; 7 days against the 7 before, per full day; 14 days,
   * the full-day average. Over 7 and 14 days a person is counted once a day: person-days.
   * @param {{ label: string, f: (s: any) => unknown, unit: string, spark: string, foot: (p: Period, ss: any[]) => string, cls?: string }} o
   */
  const dayTile = ({ label, f, unit, spark: sparkLabel, foot, cls = '' }) => `<div class="sx-kpi ${cls}">${perPeriod((p) => {
    const ss = daysOf(p)
    const s = single(p) ? ss[0] : null
    const value = single(p) ? (s ? fullNum(f(s)) : '·') : ss.length ? fullNum(total(f, ss)) : '·'
    let change = ''
    if (p === 'today') change = s ? '<span class="px-tr">day not finished</span>' : 'no data today'
    else if (p === 'yday') { const b = byDay.get(dayMinus(today, 2)); change = s && b ? arrow(num(f(s)) - num(f(b)), 'vs the day before') : 'no data for the day before' }
    else if (p === 'd7') {
      const a = avg(f, fullOf(windowOf('d7', today))), b = avg(f, fullOf(Array.from({ length: 7 }, (_, i) => dayMinus(today, 13 - i))))
      change = a != null && b != null ? arrow(Math.round((a - b) * 10) / 10, 'a day vs 7 before', { short: true }) : 'no 7 days before to compare'
    } else { const a = avg(f, fullOf(windowOf('d14', today))); change = a != null ? `avg ${fullNum(a)} a full day` : 'no full day' }
    // Over 7 and 14 days the sum takes in today as far as it has gone (review of #743): the tile's tag says so. In the
    // tag, not the bottom line: the page opens on 14 days (owner, 24.12), and a tile of 112 px on a phone has room for
    // one line that wraps, which the tag already is.
    const sofar = !single(p) && byDay.has(today) ? ' incl. today' : ''
    const line = spark(days.map((d) => (d.summary ? num(f(d.summary)) : null)), sparkLabel, { partial: byDay.has(today) && days[days.length - 1]?.day === today })
    return kpiParts({ label, tag: single(p) ? PERIOD_WORD[p] : `${PERIOD_WORD[p]}${sofar}, ${unit}-days`, value, change, line, foot: ss.length ? foot(p, ss) : '' })
  })}</div>`
  const avgPeople = avg((s) => s.people, fullDays.map((d) => d.summary))
  const tiles = [
    dayTile({ label: 'People', f: (s) => s.people, unit: 'person', spark: 'People by day, the days shown',
      foot: (p, ss) => `${single(p) ? `avg ${avgPeople == null ? '·' : shortNum(avgPeople)} a full day · ` : ''}30 s+ ${fullNum(total((s) => s.engaged, ss))}` }),
    dayTile({ label: 'Agents with calls', f: (s) => s.mcp_use_agents, unit: 'agent', spark: 'MCP agents that called a tool, by day', cls: 'mcp',
      foot: (p, ss) => `of ${fullNum(total((s) => s.mcp_clients, ss))} connected` }),
    ...(prod ? prod.tiles : ['Calling apps', 'Warning share', 'Embedding sites', 'External payers'].map((l) => `<div class="sx-kpi px-kpi">${kpiParts({ label: l, tag: 'week', value: '·', line: '', change: 'not on this page', foot: '' })}</div>`)),
  ].join('')

  // ── The status line: green, or each problem with a link to its System section (owner's spec, 23.12).
  const chains = Object.entries(runs)
  const hours = chains.map(([c, rs]) => /** @type {[string, ReturnType<typeof recorderHour>]} */ ([c, recorderHour(rs, now)]))
  /** @type {{ cls: string, to: string, text: string }[]} */
  const problems = []
  for (const [c, h] of hours) if (h.state !== 'ok') problems.push({ cls: h.state, to: 'system', text: `Recorder, ${SHORT[c] || c}: ${hourWords(h)}` })
  for (const [c, rs] of chains) { const o = rs[0]?.onchain; if (o && (o.breaker || o.error)) problems.push({ cls: 'warn', to: 'system', text: `Recorder, ${SHORT[c] || c}: chain ${o.breaker ? 'breaker open' : 'unreachable'} on the last run` }) }
  if (!exam) problems.push({ cls: 'bad', to: 'exam', text: 'Exam: no report from the last 36 h' })
  else if (num(exam.failures_total)) problems.push({ cls: 'warn', to: 'exam', text: `Exam: ${num(exam.failures_total)} failure${num(exam.failures_total) === 1 ? '' : 's'} of ${num(exam.total)}` })
  // 5xx answers (apps/server-5xx-reasons.mjs judge5xx, through serverToday): a crash, a hang or an unexplained 5xx is
  // always a problem (red); the designed refusals (a list not loaded or not fresh, a held record, a restart) only when they are many, more
  // than 1% of the route's requests and at least 5 (red); upstream and busy by the same share, amber. Under that the
  // all-clear line names them. A health without a level (no reasons known) keeps the old rule: any 5xx is red.
  const judged = Boolean(health && 'level' in health)
  if (health && num(health.s5xx) && (!judged || health.level)) problems.push({ cls: judged && health.level === 'warn' ? 'warn' : 'bad', to: 'server', text: judged && health.text ? health.text : `Server: ${fullNum(health.s5xx)} 5xx answer${num(health.s5xx) === 1 ? '' : 's'} today` })
  if (prod && prod.chain && prod.chain.state === 'error') problems.push({ cls: 'warn', to: 'server', text: `Payments: ${prod.chain.text}` })
  if (ignoring && ignoring.unreadable) problems.push({ cls: 'warn', to: 'counted', text: 'Not counted: this server cannot read its own addresses' })
  const okBits = [chains.length ? `recorder ${hours.filter(([, h]) => h.state === 'ok').length}/${chains.length} ok` : '', exam ? `exam ${show(exam.passed)}/${show(exam.total)} passed` : '', health ? (num(health.s5xx) ? health.calm || `5xx today: ${fullNum(health.s5xx)}` : 'no 5xx today') : '']
  const status = problems.length
    ? `<div class="sx-status bad" role="status"><span class="sx-dot ${problems.some((p) => p.cls === 'bad') ? 'bad' : 'warn'}" aria-hidden="true"></span><span class="sx-st-h">${problems.length} problem${problems.length === 1 ? '' : 's'}:</span>${problems.map((p) => `<label class="sx-prob ${p.cls}" for="sx-t-${p.to}">${esc(p.text)}</label>`).join('')}</div>`
    : `<div class="sx-status ok" role="status"><span class="sx-dot ok" aria-hidden="true"></span><span class="sx-st-h">All clear</span><span class="sx-st-ok">${esc(okBits.filter(Boolean).join(' · '))}</span></div>`

  // ── Charts. A chart follows the period by its span: 7 days shows the last 7, every other period the 14 shown.
  /** @param {(ds: Day[]) => string} f */
  const byWindow = (f) => perPeriod((p) => f(p === 'd7' ? days.slice(-7) : days), [['today', 'yday', 'd14'], ['d7']])
  /** @param {string} d */
  const dd = (d) => d.slice(8, 10)
  /** @param {string} d */
  const partial = (d) => (d === today ? ', day not finished' : '')
  const peopleChart = real.length ? viewCard({
    id: 'people', title: 'People by day', cls: 'sx-chart', more: 'A person counts once a day; automated browsers are not people (Audience, Not people). 7 days shows the last 7 days, every other period the 14 shown; today is not finished. A value\'s exact number shows on hover or a tap.',
    views: [
      { key: 'people', label: 'People', body: byWindow((ds) => chartBody({ legend: `${key('b0', 'people')}${key('b1', '30 s+')}`, aria: 'People by day, and those who stayed 30 seconds or more', slots: ds.map(({ day, summary: s }) => ({ label: dd(day), value: s ? s.people : null, front: s ? s.engaged : 0, title: s ? `${day}: ${fullNum(s.people)} people, ${fullNum(s.engaged)} stayed 30 s+${partial(day)}` : `${day}: no data` })) })) },
      { key: 'time', label: 'Time', body: byWindow((ds) => chartBody({ legend: key('b1', 'median seconds per person'), kind: 'alt', single: true, aria: 'Median time on site by day: visible seconds per person', slots: ds.map(({ day, summary: s }) => ({ label: dd(day), value: s ? s.median_visible_s : null, title: s ? `${day}: median ${s.median_visible_s ?? 'none'} s${partial(day)}` : `${day}: no data` })) })) },
    ],
  }) : ''
  if (!real.length) miss('overview audience', 'People by day', 'no day file in the 14 days shown')
  // MCP: discovery apart from use (owner, 13.11). Most of what connects is catalogues and health checkers indexing
  // the registry entry, so one bar of "requests" reads as demand when it is not. The split is what an agent did in
  // the day, never its name: requests count as use when the agent that sent them called a tool that day. "Without
  // checkers" (owner, 21.11) is a view by name beside it, never instead of it: a checker with a plain name still shows.
  // On the page that view reads "Without probes": public text never says "checker" (owner rule), see stats-redesign.test.
  /** @param {string} title @param {string} legend @param {(s: any) => number} v @param {(s: any) => number} fr @param {(day: string, s: any) => string} t */
  const agentView = (title, legend, v, fr, t) => byWindow((ds) => chartBody({ legend: `<b class="sx-vh">${esc(title)}</b>${legend}`, kind: 'mcp', aria: title, slots: ds.map(({ day, summary: s }) => ({ label: dd(day), value: s ? v(s) : null, front: s ? fr(s) : 0, title: s ? t(day, s) + partial(day) : `${day}: no data` })) }))
  const agentsChart = real.length ? viewCard2({
    id: 'ag', title: 'Agents by day', cls: 'sx-chart',
    more: 'Discovery is what connects and lists the tools; use is every request from an agent that called a tool that day, whatever it calls itself. Without probes hides the clients whose name says probe, check, health, catalog, registry, scan, review and the like.',
    a: [['req', 'Requests'], ['agents', 'Agents']], b: [['all', 'All'], ['named', 'Without probes']],
    views: [
      agentView('MCP requests by day', `${key('b0', 'discovery')}${key('b1', 'use')}`, (s) => requests(s), (s) => num(s.mcp_use_requests), (day, s) => `${day}: ${requests(s)} requests, ${num(s.mcp_discovery_requests)} discovery and ${num(s.mcp_use_requests)} from agents that called a tool`),
      agentView('Requests without probes', `${key('b0', 'requests')}${key('b1', 'from agents that called a tool')}`, (s) => num(s.mcp_agent_requests), (s) => num(s.mcp_agent_use_requests), (day, s) => `${day}: ${num(s.mcp_agent_requests)} requests without probes, ${num(s.mcp_agent_use_requests)} from agents that called a tool`),
      agentView('MCP agents by day', `${key('b0', 'connected')}${key('b1', 'called a tool')}`, (s) => num(s.mcp_clients), (s) => num(s.mcp_use_agents), (day, s) => `${day}: ${s.mcp_clients} agents, ${num(s.mcp_use_agents)} called a tool`),
      agentView('Agents without probes', `${key('b0', 'connected')}${key('b1', 'called a tool')}`, (s) => num(s.mcp_agent_clients), (s) => num(s.mcp_agent_use_agents), (day, s) => `${day}: ${num(s.mcp_agent_clients)} agents without probes, ${num(s.mcp_agent_use_agents)} called a tool`),
    ],
  }) : ''
  if (!real.length) miss('overview agents', 'Agents by day', 'no day file in the 14 days shown')

  // ── Lists that follow the period. One day: its top rows as kept. 7 or 14 days: the day tops summed, approximate,
  // since a row under a day's top was not kept that day.
  /** @param {Period} p @param {string} field @returns {[string, number][]|null} */
  const topsOf = (p, field) => {
    const ss = daysOf(p)
    if (!ss.length) return null
    if (single(p)) return ss[0][field] || []
    /** @type {Map<string, number>} */
    const m = new Map()
    for (const s of ss) for (const [k, v] of s[field] || []) m.set(k, (m.get(k) || 0) + num(v))
    return [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
  }
  /** @param {Period} p @param {string} field */
  const topWord = (p, field) => (single(p) ? `top ${DAY_TOP[field] || ''}`.replace(/ $/, '') : 'day tops summed, approximate')
  /** A list view: per period, the row count and what it covers, then every row in its box. @param {string} field @param {string} title @param {{ cls?: string, note?: (p: Period, ss: any[]) => string }} [o] */
  const listView = (field, title, { cls = '', note } = {}) => perPeriod((p) => {
    const rows = topsOf(p, field)
    if (rows == null) return `<p class="sx-none">no data for ${PERIOD_WORD[p]}</p>`
    const extra = note ? note(p, daysOf(p)) : ''
    return `<p class="sx-lh">${rows.length} row${rows.length === 1 ? '' : 's'} · ${topWord(p, field)}${extra ? ` · ${extra}` : ''}</p>` + listBox(topList(rows, { cls }), `${title}, ${PERIOD_WORD[p]}`)
  })
  /** @param {string} field */
  const anyOf = (field) => real.some((d) => Array.isArray(d.summary[field]) && d.summary[field].length)
  // Audience: one card, six views (owner's spec, 23.12: Pages, Countries, Came from, Passports, Actions, Not people).
  /** @type {{ key: string, label: string, body: string }[]} */
  const audViews = []
  /** @param {string} k @param {string} label @param {string} field */
  const audList = (k, label, field) => { if (anyOf(field)) audViews.push({ key: k, label, body: listView(field, label) }); else if (real.length) miss('overview audience', label, 'none in the days shown') }
  audList('pages', 'Pages', 'views')
  audList('countries', 'Countries', 'countries')
  audList('refs', 'Came from', 'refs')
  audList('tokens', 'Passports', 'tokens')
  if (real.some((d) => Object.keys(d.summary.actions || {}).length)) {
    audViews.push({ key: 'actions', label: 'Actions', body: perPeriod((p) => {
      const ss = daysOf(p)
      if (!ss.length) return `<p class="sx-none">no data for ${PERIOD_WORD[p]}</p>`
      /** @type {Map<string, Map<string, number>>} */
      const m = new Map()
      for (const s of ss) for (const [a, v] of Object.entries(s.actions || {})) { const x = m.get(a) || new Map(); for (const [k, n] of v || []) x.set(k, (x.get(k) || 0) + num(n)); m.set(a, x) }
      if (!m.size) return '<p class="sx-none">none</p>'
      return `<p class="sx-lh">${m.size} kind${m.size === 1 ? '' : 's'} · people${single(p) ? '' : ' · summed by day'}</p>` + listBox(`<ul class="sx-kv">${[...m].map(([a, x]) => { const line = [...x].sort((q, r) => r[1] - q[1]).map(([k, n]) => `${k} ${n}`).join(' · '); return `<li><span class="k">${esc(ACTION[a] || a)}</span><span class="v" title="${esc(line)}">${esc(line)}</span></li>` }).join('')}</ul>`, `Actions, ${PERIOD_WORD[p]}`)
    }) })
  } else if (real.length) miss('overview audience', 'Actions', 'none in the days shown')
  /**
   * "automated browsers: N · CN 120, US 3": visitor-days that ran the script but met the rule of
   * apps/stocks-automated-visits.mjs, with their countries (each day's top five, summed). A day summarised before the
   * rule has no field and adds nothing.
   * @param {any[]} ss
   */
  const automatedRow = (ss) => {
    /** @type {Map<string, number>} */
    const cs = new Map()
    for (const s of ss) for (const e of Array.isArray(s.automated_countries) ? s.automated_countries : []) if (Array.isArray(e) && typeof e[0] === 'string') cs.set(e[0], (cs.get(e[0]) || 0) + num(e[1]))
    const where = [...cs].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 5).map(([k, n]) => `${k} ${fullNum(n)}`).join(', ')
    return `<li><span class="k" title="${esc(`landing page only, from no link, no recorded action, under ${AUTOMATED_DWELL_S} s`)}">${esc(AUTOMATED_LABEL)}</span><span class="v">${fullNum(total((s) => s.automated_browsers, ss))}${where ? ` · ${esc(where)}` : ''}</span></li>`
  }
  if (real.length) {
    audViews.push({ key: 'notpeople', label: 'Not people', body: perPeriod((p) => {
      const ss = daysOf(p)
      if (!ss.length) return `<p class="sx-none">no data for ${PERIOD_WORD[p]}</p>`
      // Automated browsers first (owner, 25.12): a wave of them is what made "People" jump, so it is shown, not dropped.
      return `<p class="sx-lh">4 rows${single(p) ? '' : ' · summed by day'}</p><ul class="sx-kv">${automatedRow(ss)}<li><span class="k">no beacon</span><span class="v">${fullNum(total((s) => s.browsers_without_beacon, ss))} browsers</span></li><li><span class="k">bots</span><span class="v">${fullNum(total((s) => s.bots, ss))}</span></li><li><span class="k">tools</span><span class="v">${fullNum(total((s) => s.tools, ss))}</span></li></ul>`
    }) })
  }
  const audienceCard = viewCard({ id: 'aud', title: 'Audience', more: 'Follows the period. One day shows that day\'s top rows as kept; 7 or 14 days add the day tops up, which is approximate (a row under a day\'s top was not kept that day) and counts a person once per day.', views: audViews })

  // Agents: one card of lists (MCP calls, Who connected, Who called a tool, Came back).
  /** @type {{ key: string, label: string, body: string }[]} */
  const agViews = []
  if (anyOf('mcp_calls')) agViews.push({ key: 'calls', label: 'MCP calls', body: listView('mcp_calls', 'MCP calls', { cls: 'mcp', note: (p, ss) => `${shortNum(total(toolCalls, ss))} tool calls of ${shortNum(total(requests, ss))}` }) })
  else if (real.length) miss('overview agents', 'MCP calls', 'no MCP request in the days shown')
  if (anyOf('mcp_client_names')) agViews.push({ key: 'conn', label: 'Who connected', body: listView('mcp_client_names', 'Who connected', { cls: 'mcp', note: () => 'the name a client sends, a label only' }) })
  else if (real.length) miss('overview agents', 'Who connected', 'no MCP client in the days shown')
  // "Who called a tool": checkers hidden by name. An empty one says why (owner, 21.11): no tool call at all, or only
  // checkers. A day written before this view existed has no agent fields and keeps the plain "none". Under each name,
  // a single day's networks; on today's view, the addresses held in memory (owner, 08.12).
  const held = callers && callers.day === today ? callers : null
  if (real.length) {
    agViews.push({ key: 'called', label: 'Who called a tool', body: perPeriod((p) => {
      const ss = daysOf(p)
      if (!ss.length) return `<p class="sx-none">no data for ${PERIOD_WORD[p]}</p>`
      const ts = single(p) ? ss[0] : null
      const when = PERIOD_WORD[p]
      const checkerUsers = ts ? Math.max(0, num(ts.mcp_use_agents) - num(ts.mcp_agent_use_agents)) : 0
      const memo = p === 'today' && held ? ` and addresses, held in memory since ${esc(String(held.since).slice(11, 16))} UTC${held.restart ? ' (restart)' : ''}, never stored` : ''
      if (ts && ts.mcp_agent_use_agents != null && !(ts.mcp_agent_names || []).length) return `<p class="sx-none">${checkerUsers ? `only probes called a tool ${esc(when)}: ${checkerUsers}, hidden here` : `no tool call ${esc(when)}`}</p>`
      const rows = topsOf(p, 'mcp_agent_names') || []
      const under = ts ? underCaller(ts, p === 'today' && held ? held.callers : null, p === 'today' && held ? num(held.dropped) : 0) : null
      return `<p class="sx-lh">${rows.length} row${rows.length === 1 ? '' : 's'} · ${topWord(p, 'mcp_agent_names')} · probes hidden${ts ? ` · under each, its networks${memo}` : ''}</p>` + listBox(topList(rows, { cls: 'mcp', under }), `Who called a tool, ${when}`)
    }) })
  }
  // Apps that came back, by name (returningNames above): the chart is the names that called a tool each day and how
  // many of them also called the day before; the list is every name with a call on two days or more.
  const back = returningNames(days)
  if (back.names.length) agViews.push({ key: 'back', label: 'Came back', body: `<p class="sx-lh">${back.names.length} name${back.names.length === 1 ? '' : 's'} · over the days shown · by the name a client sends · a name is an app, not a person</p>` + listBox(`<ul class="sx-kv">${back.names.map((r) => `<li><span class="k" title="${esc(r.name)}">${esc(r.name)}</span><span class="v">${r.streak >= 2 ? `${r.streak} days in a row · ` : ''}${r.days} days · last ${esc(dd(r.last))}</span></li>`).join('')}</ul>`, 'Came back, over the days shown') })
  else if (real.length) miss('agents', 'Came back', 'no name called a tool on two days yet')
  const agentLists = viewCard({ id: 'agl', title: 'Agents, lists', more: 'Follows the period, but Came back, which is over the days shown. One day shows that day\'s top rows as kept; 7 or 14 days add the day tops up, which is approximate.', views: agViews })
  const backChart = real.length ? chartCard('Apps that called a tool, by name', byWindow((ds) => { const r = returningNames(ds); return chartBody({ legend: `${key('b0', 'names')}${key('b1', 'also the day before')}`, kind: 'mcp', aria: 'Client names that called a tool by day, and those that also called the day before', slots: r.perDay.map(({ day, names, again }) => ({ label: dd(day), value: names, front: again, title: names == null ? `${day}: no data` : `${day}: ${names} names called a tool, ${again} of them also the day before` })) }) }), 'mcp') : ''
  if (!real.length) miss('agents', 'Agents, in numbers', 'no day file in the 14 days shown')
  if (!real.length) miss('agents', 'Agents, lists', 'no day file in the 14 days shown')

  // Agents: one row of six numbers (owner's spec, 23.12: discovery and use, without probes, over the days shown).
  const agentNumbers = real.length ? card('Agents, in numbers', perPeriod((p) => {
    const ss = daysOf(p)
    if (!ss.length) return `<p class="sx-none">no data for ${PERIOD_WORD[p]}</p>`
    const unit = single(p) ? '' : ', agent-days'
    /** @param {string} k @param {string} v */
    const cell = (k, v) => `<li><span class="k">${esc(k)}</span><span class="v">${v}</span></li>`
    return `<ul class="sx-stats">${[
      cell(`connected / called a tool${unit}`, `${fullNum(total((s) => s.mcp_clients, ss))} / ${fullNum(total((s) => s.mcp_use_agents, ss))} agents`),
      cell('discovery / use', `${fullNum(total((s) => s.mcp_discovery_requests, ss))} / ${fullNum(total((s) => s.mcp_use_requests, ss))} requests`),
      cell('without probes', `${fullNum(total((s) => s.mcp_agent_clients, ss))} of ${fullNum(total((s) => s.mcp_clients, ss))} agents · ${fullNum(total((s) => s.mcp_checker_agents, ss))} hidden`),
      cell('called a tool, without probes', fullNum(total((s) => s.mcp_agent_use_agents, ss))),
      cell('tool calls', fullNum(total((s) => s.mcp_agent_tool_calls, ss))),
      cell('days with a call', `${ss.filter((s) => num(s.mcp_agent_use_agents) > 0).length} of ${ss.length}`),
    ].join('')}</ul>`
  }), { sub: 'follows the period · agents and tool calls without probes', more: 'An agent counts as use once it calls a tool that day, whatever it calls itself; a probe that calls one counts too. Hidden: clients whose name says probe, check, health, catalog, registry, scan, review and the like. A name is what a client chose to send, so a probe with a plain name or no name still counts here.' }) : ''

  // Agents: all and returning agents by day, over every day the agent store holds (apps/stats-agent-trend.mjs).
  const trend = agentTrendBlocks(agentTrend)
  for (const [w, why] of trend.missing) miss('agents', w, why)

  // ── Audience: every number by day, folded at the bottom.
  const dayRows = [...days].reverse().map(({ day, summary: s }) => s
    ? `<tr><td>${esc(day)}</td><td class="n">${show(s.people)}</td><td class="n">${show(s.engaged)}</td><td class="n">${show(s.median_visible_s)}</td><td class="n">${show(s.automated_browsers)}</td><td class="n">${show(s.browsers_without_beacon)}</td><td class="n">${show(s.bots)}</td><td class="n">${show(s.tools)}</td><td class="n">${show(s.mcp_clients)}</td><td class="n">${num(s.mcp_use_agents)}</td><td class="n">${toolCalls(s)}</td><td class="n">${requests(s)}</td></tr>`
    : `<tr class="sx-empty"><td>${esc(day)}</td><td colspan="11">no data</td></tr>`).join('')
  const dayTable = real.length ? `<details class="sx-card sx-fold"><summary class="sx-h"><h2>By day</h2><span class="sx-leg">every number by day, newest first, UTC · ${days.length} rows</span></summary>${tableBox(`<table class="sx-table"><thead><tr><th>day</th><th class="n">people</th><th class="n">30 s+</th><th class="n">median s</th><th class="n">automated</th><th class="n">no beacon</th><th class="n">bots</th><th class="n">tools</th><th class="n">MCP agents</th><th class="n">called a tool</th><th class="n">tool calls</th><th class="n">MCP requests</th></tr></thead><tbody>${dayRows}</tbody></table>`, 'Every number by day')}</details>` : ''
  if (!real.length) miss('audience', 'By day', 'no day file in the 14 days shown')
  const came = cameFromCard(days)
  if (!came && real.length) miss('audience', 'Came from, by day', 'no referring site in the days shown')

  // ── Product: the week's lists and the AI assistants (apps/stocks-product.mjs), the bot, the scans, the look-alikes.
  if (!prod) miss('overview product', 'Product, per week', 'not built on this page')
  for (const [w, why] of prod ? prod.missing : []) miss('product', w, why)
  const b = botBlock(bot, today)
  if (b.missing) miss('product', BOT_TITLE, b.missing)
  const scansHtml = scansCard(scans)
  if (!scansHtml) miss('product', 'Wallet scans', 'no scans counted on this server')
  const lookHtml = lookalikeBuyersCard(lookalikes)
  if (!lookHtml) miss('product', 'Look-alike buyers', 'unknown: no report on this page')

  // ── System: the recorder, the exam, the server, the old MCP tool names, who is not counted.
  const recCharts = chains.filter(([, rs]) => rs.length).map(([c, rs]) => chartCard(`${CHAIN[c] || c}, run time`, chartBody({
    legend: `${key('ok', 'ok')}${key('warn', '80%+ of budget')}${key('bad', 'stopped')}${key('mk', 'budget')}`, kind: 'rec', single: true, aria: `${CHAIN[c] || c}: the last runs' time against their budget`,
    slots: [...rs].reverse().map((r) => ({ label: hhmm(r), value: r.duration_s ?? null, mark: r.budget_s ?? 0, cls: runState(r), title: `${String(r.started_at || '').slice(0, 16).replace('T', ' ')} UTC: ${r.duration_s ?? '?'} s${r.budget_s ? ` of ${r.budget_s}` : ''}, written ${r.rows_written ?? '?'}/${r.tokens_considered ?? '?'}${r.aborted ? `, stopped: ${String(r.aborted).slice(0, 80)}` : ''}` })),
  }), 'rec'))
  const recTables = chains.filter(([, rs]) => rs.length).map(([c, rs]) => card(`Recorder, ${CHAIN[c] || c}`, `<p class="sx-lh">${rs.length} run${rs.length === 1 ? '' : 's'}</p>` + tableBox(`<table class="sx-table"><thead><tr><th>started UTC</th><th class="n">took</th><th class="n">written</th><th class="n">top-ups</th><th class="n">429</th><th>chain</th><th>stopped</th></tr></thead><tbody>${rs.map((r) => {
    const took = r.duration_s != null ? `${r.duration_s} s${r.budget_s ? ` of ${r.budget_s}` : ''}` : ''
    const st = runState(r)
    return `<tr class="${st === 'ok' ? '' : st}"><td>${esc(hhmm(r))}</td><td class="n">${esc(took)}</td><td class="n">${show(r.rows_written)}/${show(r.tokens_considered)}</td><td class="n">${show(r.supplemented ?? 0)}${r.supplement_errors ? ` (${show(r.supplement_errors)} failed)` : ''}</td><td class="n">${n429Of(r)}</td><td>${esc(r.onchain ? (r.onchain.breaker ? 'breaker open' : r.onchain.error ? 'unreachable' : `${r.onchain.tokens_read} read`) : '')}</td><td class="cut" title="${esc(r.aborted ? String(r.aborted) : '')}">${esc(r.aborted ? String(r.aborted).slice(0, 60) : '')}</td></tr>`
  }).join('')}</tbody></table>`, `Recorder runs, ${CHAIN[c] || c}`), { sub: `newest first · last hour: ${hourWords(recorderHour(rs, now))}` }))
  for (const [c, rs] of chains) if (!rs.length) miss('system', `Recorder, ${CHAIN[c] || c}`, 'no run today or yesterday')
  if (!chains.length) miss('system', 'Recorder', 'no chain on this page')

  let examCards = ''
  if (exam) {
    const tot = Math.max(1, num(exam.total)), m = exam.metrics || {}
    const refused = num(m.refused), failed = num(exam.failures_total), passed = num(exam.passed)
    const seg = /** @type {[string, number, string][]} */ ([['ok', passed, 'passed'], ['warn', refused, 'refused'], ['bad', failed, 'failures']])
    let x = 0
    const stack = `<svg class="sx-stack" viewBox="0 0 100 10" preserveAspectRatio="none" role="img" aria-label="${esc(`${passed} passed, ${refused} refused, ${failed} failures of ${num(exam.total)}`)}">${seg.map(([c, v, w]) => { const wd = Math.min(100 - x, (v / tot) * 100); const r = wd > 0 ? `<rect class="${c}" x="${x.toFixed(2)}" y="0" width="${wd.toFixed(2)}" height="10"><title>${esc(`${v} ${w}`)}</title></rect>` : ''; x += Math.max(0, wd); return r }).join('')}</svg>`
    const counts = exam.set?.counts || {}
    /** @param {string} k @param {string} v */
    const row = (k, v) => `<li><span class="k">${esc(k)}</span><span class="v">${v}</span></li>`
    /** @param {unknown} v */
    const yes = (v) => (v === true ? 'match' : v === false ? 'no match' : '·')
    examCards = blk('exam', 'half', card('Public exam', `<p class="sx-big">${show(exam.passed)}<small>/${show(exam.total)} passed</small></p>${stack}<p class="sx-leg sx-legrow">${seg.map(([c, v, w]) => `${key(c, `${w} ${v}`)}`).join('')}</p><div class="sx-sep"></div>${topList(Object.entries(counts).map(([k, v]) => [`set ${k}`, num(v)]))}`, { sub: `${exam.day} · set ${String(exam.set?.sha256 || '').slice(0, 12)}` }))
      + blk('exam', 'half', card('Metrics', `<ul class="sx-kv two">${[
        row('asked', show(m.asked)), row('false listed', show(m.false_listed)), row('false not listed', show(m.false_not_listed)), row('real called fake', show(m.real_called_fake)),
        row('lookalikes caught', `${show(m.lookalikes_caught)}/${show(m.lookalikes)}`), row('minted wrong', show(m.minted_wrong)), row('refused', show(m.refused)), row('failures', show(exam.failures_total)),
        row('list proof, Base', yes(m.list_proof?.base)), row('list proof, Robinhood', yes(m.list_proof?.robinhood)),
        row('price, onchain', `${show(m.price_evidence?.onchain)}/${show(m.price_evidence?.tried)}`), row('price, same bytes', `${show(m.price_evidence?.same_bytes)}/${show(m.price_evidence?.tried)}`),
        row('price, no evidence', show(m.price_evidence?.none)), row('verify ms', `p50 ${show(m.verify_ms?.p50)} · p95 ${show(m.verify_ms?.p95)}`),
      ].join('')}</ul>`, { sub: exam.finished_at ? `finished ${String(exam.finished_at).slice(0, 16).replace('T', ' ')} UTC` : '' }))
  } else miss('exam', 'Public exam', 'no exam report from the last 36 h')
  // Server: how fast the server answers, its upstreams, jobs, caches and process (apps/stocks-server-timings.mjs), built
  // there as HTML from aggregates only; with how the page's chain reads stand.
  if (!server) miss('server', 'Server', 'no timings recorded yet')
  const chainReads = card('Chain reads', `<ul class="sx-kv">${[
    ...chains.map(([c, rs]) => { const o = rs[0]?.onchain; return `<li><span class="k">recorder, ${esc(SHORT[c] || c)}</span><span class="v${o && (o.breaker || o.error) ? ' warn' : ''}">${esc(!rs.length ? 'no run' : !o ? 'not on the last run' : o.breaker ? 'breaker open' : o.error ? 'unreachable' : `${o.tokens_read} read on the last run`)}</span></li>` }),
    `<li><span class="k">payments, Base</span><span class="v${prod && prod.chain.state === 'error' ? ' warn' : ''}">${esc(prod ? prod.chain.text : 'not on this page')}</span></li>`,
  ].join('')}</ul>`, { sub: 'what the page reads from the chains' })

  const oldNamesHtml = oldNamesCard(oldNames), notCountedHtml = notCounted(ignoring)
  if (!oldNamesHtml) miss('names', 'Old MCP tool names', 'unknown: the counter is not on this page')
  if (!notCountedHtml) miss('counted', 'Not counted', 'unknown: the counter\'s summary is not on this page')
  const noData = (/** @type {string} */ t) => (missing[t].length ? `<p class="sx-blk w-full t-${t} sx-nodl">No data: ${missing[t].map(([w, why]) => `${esc(w)} (${esc(why)})`).join(' · ')}</p>` : '')
  const sysNav = `<nav class="sx-blk w-full t-sys sx-sysnav" aria-label="System sections">${SYSTEM.map(([k, l]) => `<label for="sx-t-${k}">${esc(l)}</label>`).join('')}</nav>`
  // One node per block, in an order that reads right on every tab it shows on (hidden blocks take no cell).
  const blocks = [
    sysNav, ...TABS.map(([k]) => noData(k)), ...SYSTEM.filter(([k]) => k !== 'system').map(([k]) => noData(k)),
    blk('agents', 'full', agentNumbers),
    blk('agents', 'half', trend.all),
    blk('agents', 'half', trend.back),
    blk('overview audience', 'half', peopleChart),
    blk('overview agents', 'half', agentsChart),
    blk('agents', 'half', backChart),
    blk('overview audience', 'third', audienceCard),
    blk('overview agents', 'third', agentLists),
    blk('overview product', 'third', prod ? prod.weekCard : ''),
    blk('product', 'third', prod ? prod.aiCard : ''),
    blk('product', 'third', b.card),
    blk('product', 'half', b.chart),
    blk('product', 'half', lookHtml),
    blk('product', 'full', scansHtml),
    blk('audience', 'full', came),
    blk('audience', 'full', dayTable),
    ...recCharts.map((h) => blk('system', 'half', h)),
    ...recTables.map((h) => blk('system', 'full', h)),
    examCards,
    blk('server', 'full', server || ''),
    blk('server', 'third', chainReads),
    blk('names', 'full', oldNamesHtml),
    blk('counted', 'third', notCountedHtml),
  ].join('\n    ')

  const range = days.length ? `${days[0].day} to ${days[days.length - 1].day} UTC` : ''
  const about = `Private · aggregates only, no visitor's address, no user agent · a scanned wallet as its last four characters · a person counts once a day · ${range}${restarts ? ` · ${restarts}; the day's counts are read from files and kept across them` : ''}`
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
  <main class="sx-main">
    ${PERIODS.map(([id]) => `<input class="sx-r sr" type="radio" name="sx-per" id="sx-per-${id}"${id === DEFAULT_PERIOD ? ' checked' : ''}>`).join('')}
    ${[...TABS, ...SYSTEM.filter(([k]) => k !== 'system')].map(([id], i) => `<input class="sx-r sr" type="radio" name="sx-tab" id="sx-t-${id}"${i === 0 ? ' checked' : ''}>`).join('')}
    <header class="sx-head">
      <h1>Stats · <a href="./">Proof of Stock</a></h1>
      <nav class="sx-period" aria-label="Period">${PERIODS.map(([id, label]) => `<label for="sx-per-${id}">${esc(label)}</label>`).join('')}</nav>
      <span class="sx-built">built ${esc(new Date(now).toISOString().slice(0, 16).replace('T', ' '))} UTC · v${esc(version)}</span>
      <details class="sx-q sx-about"><summary aria-label="About this page">?</summary><p>${esc(about)}</p></details>
      <nav class="sx-links" aria-label="Site"><a href="status">Status</a><a href="history">History</a></nav>
    </header>
    ${status}
    <div class="sx-kpis">${tiles}</div>
    <nav class="sx-tabs" aria-label="Sections">${TABS.map(([id, label]) => `<label for="sx-t-${id}">${esc(label)}</label>`).join('')}</nav>
    <div class="sx-panels">
    ${blocks}
    </div>
  </main>
</body>
</html>`
}
