#!/usr/bin/env node
// scripts/audit/real-agents.mjs: who the agents counted on the front page are (owner's spec 09.12, stage 2). Reads the
// visit counter's `mcp` and `api` rows (apps/stocks-analytics.mjs) and the 30-day agent store
// (apps/stocks-agent-count.mjs) and says, per day, how many callers only looked, how many asked about a token, and how
// many asked before a trade.
//   node scripts/audit/real-agents.mjs [--dir /var/lib/stp-analytics] [--days 30] [--json]
// Run on the host, read-only, as the service's user. It writes nothing.
//
// ⚠ AGGREGATES ONLY (docs/legal.md). Nothing a caller sent is printed: no pseudonym, no bucket key, no
//   network, no user agent. App names are printed only when they are in KNOWN_APPS (labels many people run); every
//   other label is one line, "unlisted". The output is a result: it goes to the local report folder, never into git.
//
// A CLIENT is one daily pseudonym of the visit counter: sha256(daily salt, address, user agent). It is a day's caller,
// not a person and not an agent across days: the salt changes at UTC midnight and at every restart of the server, so a
// restart (a deploy) splits one caller of that day into two. Browsers are left out (our demo and agent-test pages call
// the MCP endpoint from a browser; the agent count leaves them out too), and so are our own programs by name.
//
// THE GROUPS, decided by what a client did in its day, never by its name:
//   pre_trade  called simulate_buy or check_before_buy (MCP), or the /simulate or /check route, at least once
//   curious    asked for data (any other tool, or any other data route), but never before a trade
//   scanner    only protocol (initialize, ping, tools/list, notifications), or one request and nothing more
// Pre-trade wins over "one request": an agent that asks once, right before its trade, is the use we exist for.
// `/.well-known/*` and the pages leave no mcp or api row, so a client that only read those is not in these rows at all.
// "Returning" (2+ days) cannot be told from these rows: see returning() below for what the agent store can say.

import fs from 'node:fs'
import path from 'node:path'
import { KNOWN_APPS } from '../../apps/stocks-analytics.mjs'
import { isCheckerName } from '../stocks/analytics-report.mjs'
import { isEntryPoint } from '../lib/invoked-directly.mjs'

export const PRE_TRADE_TOOLS = Object.freeze(['simulate_buy', 'check_before_buy'])
export const PRE_TRADE_ROUTES = Object.freeze(['simulate', 'check'])
/** The core lookups the spec names (verify, find, passport), old tool names included: a sub-count of curious. */
export const LOOKUP_TOOLS = Object.freeze(['verify_stock_tokens', 'find_stock_token', 'get_stock_passport', 'stock_passport'])
export const LOOKUP_ROUTES = Object.freeze(['verify', 'find', 'passport'])
export const GROUPS = Object.freeze(['scanner', 'curious', 'pre_trade'])
/** Requests per client, as bucket floors. */
export const CALL_BUCKETS = Object.freeze([1, 2, 6, 21, 101, 1001])
// Our own programs, should a label of theirs be in a day written before IGNORE_UA named them (08.12): left out.
const OURS = /^proofofstock-(?!guard)/i
const DAY_FILE = /^hits-(\d{4}-\d{2}-\d{2})\.jsonl$/
const AGENT_FILE = /^agents-(\d{4}-\d{2}-\d{2})\.txt$/
const KEY = /^[0-9a-f]{5}$/

const bucketOf = (n) => { let b = CALL_BUCKETS[0]; for (const f of CALL_BUCKETS) if (n >= f) b = f; return b }
const bucketLabel = (f) => { const i = CALL_BUCKETS.indexOf(f); const next = CALL_BUCKETS[i + 1]; return next == null ? `${f}+` : next - 1 === f ? `${f}` : `${f}-${next - 1}` }
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

/** An agent's row: mcp from a program, or api (never a browser by construction). */
const agentRow = (r) => r && typeof r === 'object' && typeof r.visitor === 'string' &&
  ((r.kind === 'mcp' && r.ua_class !== 'browser') || r.kind === 'api')

/**
 * One day's rows → one entry per client: { rows, calls, pre, data, lookup, app, checker, ours }. In memory only, never
 * printed: the pseudonym is the map's key and stays inside this function's caller.
 */
export function clientsOf (rows) {
  const by = new Map()
  for (const r of rows) {
    if (!agentRow(r)) continue
    let c = by.get(r.visitor)
    if (!c) by.set(r.visitor, c = { rows: 0, calls: 0, pre: false, data: false, lookup: false, app: null, checker: false, ours: false })
    c.rows++
    const label = typeof r.app === 'string' && r.app ? r.app : null
    if (label && (!c.app || c.app === 'other')) c.app = label
    for (const n of [r.client, r.app]) if (typeof n === 'string' && n) { if (isCheckerName(n)) c.checker = true; if (OURS.test(n)) c.ours = true }
    if (r.kind === 'api') {
      c.calls++
      if (PRE_TRADE_ROUTES.includes(r.route)) c.pre = true
      else { c.data = true; if (LOOKUP_ROUTES.includes(r.route)) c.lookup = true }
    } else if (r.method === 'tools/call' || r.tool != null) {
      c.calls++
      if (PRE_TRADE_TOOLS.includes(r.tool)) c.pre = true
      else { c.data = true; if (LOOKUP_TOOLS.includes(r.tool)) c.lookup = true }
    }
  }
  return [...by.values()]
}

/** A client's group. See the header. */
export const groupOf = (c) => c.pre ? 'pre_trade' : c.rows <= 1 ? 'scanner' : c.data ? 'curious' : 'scanner'

/** The label as it may be printed: a KNOWN_APPS name, "unlisted" for any other label, "(none)" when there was none. */
export const printableApp = (label) => label == null ? '(none)' : KNOWN_APPS.has(label) && label !== 'other' ? label : 'unlisted'

/** One day's clients → that day's aggregates. Our own (by label) are counted apart and left out of every other number. */
export function dayAggregate (clients) {
  const out = { clients: 0, ours: 0, groups: { scanner: 0, curious: 0, pre_trade: 0 }, one_shot: { scanner: 0, curious: 0, pre_trade: 0 }, curious_lookup: 0, checkers: { scanner: 0, curious: 0, pre_trade: 0 }, calls: { scanner: [], curious: [], pre_trade: [] }, rows: { scanner: [], curious: [], pre_trade: [] }, apps: {} }
  for (const c of clients) {
    if (c.ours) { out.ours++; continue }
    const g = groupOf(c)
    out.clients++
    out.groups[g]++
    if (c.rows <= 1) out.one_shot[g]++
    if (g === 'curious' && c.lookup) out.curious_lookup++
    if (c.checker) out.checkers[g]++
    out.calls[g].push(c.calls)
    out.rows[g].push(c.rows)
    const a = printableApp(c.app)
    const e = out.apps[a] || (out.apps[a] = { scanner: 0, curious: 0, pre_trade: 0 })
    e[g]++
  }
  return out
}

/** Reads the day files of the visit counter, newest `days` of them, one at a time; a malformed line is skipped. */
export function readDays (dir, days = 30) {
  const files = fs.readdirSync(dir).filter((n) => DAY_FILE.test(n)).sort().slice(-days)
  return files.map((n) => {
    const rows = []
    let bad = 0
    for (const l of fs.readFileSync(path.join(dir, n), 'utf8').split('\n')) {
      if (!l) continue
      try { const r = JSON.parse(l); if (r && (r.kind === 'mcp' || r.kind === 'api')) rows.push(r) } catch { bad++ }
    }
    return { day: DAY_FILE.exec(n)[1], agg: dayAggregate(clientsOf(rows)), bad }
  })
}

/**
 * What the 30-day agent store can say about returning (apps/stocks-agent-count.mjs): its keys are buckets of a keyed hash
 * of address and user agent under a salt that is kept, so one key on two days is, nearly always, one caller back. The
 * store keeps no method or tool, so returning cannot be split by group. Two different callers can share a bucket by
 * chance; `chance` is the expected count of such coincidences, to subtract before reading anything into a small number.
 */
export function returning (agentDir) {
  let names = []
  try { names = fs.readdirSync(agentDir).filter((n) => AGENT_FILE.test(n)).sort() } catch (e) { return { readable: false, reason: String(e.code || e.message).slice(0, 40) } }
  let since = null
  try { since = fs.readFileSync(path.join(agentDir, 'agents.since'), 'utf8').trim() } catch { /* an old store */ }
  const daysOf = new Map(), perDay = []
  for (const n of names) {
    const keys = new Set()
    for (const l of fs.readFileSync(path.join(agentDir, n), 'utf8').split('\n')) if (KEY.test(l)) keys.add(l)
    perDay.push(keys.size)
    for (const k of keys) daysOf.set(k, (daysOf.get(k) || 0) + 1)
  }
  const dist = {}
  for (const d of daysOf.values()) { const b = d >= 7 ? '7+' : String(d); dist[b] = (dist[b] || 0) + 1 }
  let chance = 0
  for (let i = 0; i < perDay.length; i++) for (let j = i + 1; j < perDay.length; j++) chance += perDay[i] * perDay[j] / 2 ** 20
  const back = [...daysOf.values()].filter((d) => d >= 2).length
  return { readable: true, since, days: names.length, keys: daysOf.size, on_two_days_or_more: back, chance: Math.round(chance * 10) / 10, days_per_key: dist }
}

/** The whole report as data: per day, totals over the last 7 days, apps, calls per client, returning. */
export function report ({ days, agents = null }) {
  const last7 = days.slice(-7)
  const sum = (list, f) => list.reduce((s, d) => s + f(d.agg), 0)
  const totals = (list) => ({
    days: list.length,
    client_days: sum(list, (a) => a.clients),
    ...Object.fromEntries(GROUPS.map((g) => [g, sum(list, (a) => a.groups[g])])),
    pre_trade_not_checker: sum(list, (a) => a.groups.pre_trade - a.checkers.pre_trade),
  })
  const apps = {}
  for (const d of last7) for (const [a, e] of Object.entries(d.agg.apps)) { const t = apps[a] || (apps[a] = { scanner: 0, curious: 0, pre_trade: 0 }); for (const g of GROUPS) t[g] += e[g] }
  const topApps = Object.entries(apps).filter(([a]) => a !== 'unlisted' && a !== '(none)').map(([a, e]) => [a, e, e.scanner + e.curious + e.pre_trade]).sort((x, y) => y[2] - x[2]).slice(0, 10)
  const callDist = {}, callMedian = {}
  for (const g of GROUPS) {
    const all = days.flatMap((d) => d.agg.rows[g])
    const calls = days.flatMap((d) => d.agg.calls[g])
    callDist[g] = Object.fromEntries(CALL_BUCKETS.map((f) => [bucketLabel(f), all.filter((n) => bucketOf(n) === f).length]))
    callMedian[g] = { requests: median(all), data_calls: median(calls) }
  }
  return {
    per_day: days.map((d) => ({ day: d.day, clients: d.agg.clients, ...d.agg.groups, one_shot: d.agg.one_shot, curious_lookup: d.agg.curious_lookup, checkers: d.agg.checkers, ours_left_out: d.agg.ours, bad_lines: d.bad })),
    last7: totals(last7),
    all: totals(days),
    top_apps_7d: topApps.map(([a, e, n]) => ({ app: a, clients: n, ...e })),
    other_apps_7d: { unlisted: apps.unlisted || null, none: apps['(none)'] || null },
    requests_per_client: callDist,
    median_per_client: callMedian,
    returning: agents,
  }
}

export function markdown (r) {
  const L = []
  L.push('## Per day (clients = daily pseudonyms, browsers and our own programs left out)', '',
    '| day | clients | scanner | curious | of which lookup | pre-trade | one-request (s/c/p) | self-named checkers (s/c/p) | ours left out |',
    '|---|---|---|---|---|---|---|---|---|')
  for (const d of r.per_day) L.push(`| ${d.day} | ${d.clients} | ${d.scanner} | ${d.curious} | ${d.curious_lookup} | ${d.pre_trade} | ${d.one_shot.scanner}/${d.one_shot.curious}/${d.one_shot.pre_trade} | ${d.checkers.scanner}/${d.checkers.curious}/${d.checkers.pre_trade} | ${d.ours_left_out} |`)
  L.push('', '## Totals (client-days: one client on two days is two)', '', '| window | days | client-days | scanner | curious | pre-trade | pre-trade, not a self-named checker |', '|---|---|---|---|---|---|---|')
  for (const [k, t] of [['last 7 days', r.last7], ['all days read', r.all]]) L.push(`| ${k} | ${t.days} | ${t.client_days} | ${t.scanner} | ${t.curious} | ${t.pre_trade} | ${t.pre_trade_not_checker} |`)
  L.push('', '## Top-10 known apps, last 7 days (KNOWN_APPS only)', '', '| app | client-days | scanner | curious | pre-trade |', '|---|---|---|---|---|')
  for (const a of r.top_apps_7d) L.push(`| ${a.app} | ${a.clients} | ${a.scanner} | ${a.curious} | ${a.pre_trade} |`)
  for (const [k, e] of Object.entries(r.other_apps_7d)) if (e) L.push(`| *${k}* | ${e.scanner + e.curious + e.pre_trade} | ${e.scanner} | ${e.curious} | ${e.pre_trade} |`)
  L.push('', '## Requests per client-day (all days read)', '', `| group | ${Object.keys(r.requests_per_client.scanner).join(' | ')} | median requests | median data calls |`, `|---|${Object.keys(r.requests_per_client.scanner).map(() => '---').join('|')}|---|---|`)
  for (const g of GROUPS) L.push(`| ${g} | ${Object.values(r.requests_per_client[g]).join(' | ')} | ${r.median_per_client[g].requests ?? '-'} | ${r.median_per_client[g].data_calls ?? '-'} |`)
  L.push('', '## Returning (the 30-day agent store)', '')
  const a = r.returning
  if (!a) L.push('not read')
  else if (!a.readable) L.push(`not readable: ${a.reason}`)
  else L.push(`store since ${a.since}, ${a.days} day file(s), ${a.keys} keys; on 2+ days: ${a.on_two_days_or_more} (chance coincidences expected: ${a.chance}); days per key: ${JSON.stringify(a.days_per_key)}`)
  return L.join('\n') + '\n'
}

if (isEntryPoint(import.meta.url)) {
  const args = process.argv.slice(2)
  const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d }
  const dir = opt('--dir', process.env.STP_ANALYTICS_DIR || '/var/lib/stp-analytics')
  const days = readDays(dir, Math.max(1, Number(opt('--days', 30)) || 30))
  const r = report({ days, agents: returning(path.join(dir, 'agents')) })
  process.stdout.write(args.includes('--json') ? JSON.stringify(r, null, 2) + '\n' : markdown(r))
}
