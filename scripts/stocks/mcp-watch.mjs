// scripts/stocks/mcp-watch.mjs: the MCP tools, watched for the owner (22.12: when a tool goes wrong, the owner hears it in
// Telegram at once). Run from stp-health every 15 minutes (scripts/stocks/health-check.mjs);
// told through the same alert path (scripts/lib/alert.mjs): once when it starts, again every 6 hours while it lasts,
// once when it clears.
//
// Two halves:
//   1. A probe (runToolProbe): over the public MCP endpoint, initialize, tools/list, then EVERY tool this release names
//      (TOOL_ORDER), each with the first example its own schema publishes, and the two REST answers agents use most
//      (/api/verify, /api/passport). A call fails on a timeout (TOOL_TIMEOUT_MS), an answer that is not JSON-RPC, a
//      JSON-RPC error, a tool error, an error code, or a code outside what that tool should say about a listed token
//      (EXPECT). A tool missing from tools/list fails too. TOOL_FAILED_IN_A_ROW runs in a row before it is told: one
//      failed run can be the network. simulate_buy and check_before_buy reach the quote aggregator and scan_wallet the
//      node (one Base scan of a fixed wallet costs the chain's calls_per_scan, whatever it holds), so they are asked once
//      an hour (SLOW_EVERY_MS); simulate and check's REST routes already have their own probe on every other run
//      (simulate-probe.mjs, about every 30 minutes). The other tools read what the server holds: no node, no aggregator.
//      Without the probe key (or with a site the key may not go to) no tool is called at all, and `mcp-tool:nokey` says
//      so: an anonymous probe shares the free minute and would page on its own 429.
//   2. Real usage (usageChecks), once an hour, from the visit counter's rows: counts only. Real means not a crawler
//      (ua_class bot) and not a self-named checker or catalogue (isCheckerName); our own probes are never written there.
//      An error code a real caller got, a tool refused as bad_arguments on most of its calls, a spike of unknown tool
//      names, and a day with no real call where there usually are some.
//
// ⚠ FIRST-PARTY, AND CHARGED TO ITSELF. Every request carries the user agent PROBE_UA, which the visit counter never
//   writes (apps/stocks-analytics.mjs IGNORE_UA), and the probe's partner key STP_PROBE_KEY as X-POS-Key, so it is
//   charged to its own minute (never the free one, never anyone's). The key goes only to our own site over https
//   (KEY_HOSTS in simulate-probe.mjs) or to this host over loopback, and no redirect is ever followed.
//   Known limit: the visit counter leaves the probe out by its user agent, not by its key, so anyone who sends that
//   user agent is left out of the counts too (as for the other probes in IGNORE_UA). The scan cost stp-health watches
//   (calls_per_scan) is the size of the lists, not a count of scans, so the probe's scan never moves it.
// ⚠ NOTHING OF A CALLER'S IN A MESSAGE. The usage half reads names from closed lists only (a tool of ours, an answer code,
//   a schema field and a rule from apps/mcp-forgiving.mjs); no address, IP, user agent, pseudonym or value is read into a
//   message. The probe's own reasons are this file's closed list (PROBE_WHY), never text from an answer.
import fs from 'node:fs'
import path from 'node:path'
import { TOOL_ORDER } from '../../apps/stocks-mcp-http.mjs'
import { ERROR_CODES, isAnswerCode } from '../../evm/core/stocks/answer-codes.mjs'
import { EXAMPLE_TOKEN } from './passport-mcp.mjs'
import { PROBE_UA, keyAllowed } from './simulate-probe.mjs'
import { isCheckerName } from './analytics-report.mjs'

export const STATUS_URL = 'https://proofofstock.com/status'
/** Where the probe asks: the public site, as an agent does (nginx and Cloudflare included). STP_TOOL_PROBE_SITE overrides. */
export const TOOL_PROBE_SITE = 'https://proofofstock.com'
export const TOOL_TIMEOUT_MS = 10_000
export const TOOL_FAILED_IN_A_ROW = 2
/** The whole probe's budget: a call not reached in it is skipped this run, neither passed nor failed. */
export const TOOL_PROBE_BUDGET_MS = 120_000
export const TOOL_PACE_MS = 300
/** Reach the quote aggregator: asked once an hour, not every run. */
export const SLOW_TOOLS = Object.freeze(['simulate_buy', 'check_before_buy', 'scan_wallet'])
export const SLOW_EVERY_MS = 3600e3
/** More tools failing at once than this is told as one message, not one each. */
export const MAX_TOOL_ALERTS = 4
/**
 * What a tool may answer about the release's example token (EXAMPLE_TOKEN, a listed Base token). A code outside its
 * list is a failure: not_listed or imitates for the issuer's own token is a wrong verdict. list_stale and cannot_tell
 * are no verdict, which the registry alerts already tell, so they pass here. A tool not named takes any code but an
 * error code.
 */
export const EXPECT = Object.freeze({
  verify_stock_tokens: Object.freeze(['issuer_listed', 'issuer_listed_off_hours', 'list_stale', 'cannot_tell']),
  get_stock_passport: Object.freeze(['issuer_listed', 'issuer_listed_off_hours', 'list_stale', 'cannot_tell']),
  find_stock_token: Object.freeze(['issuer_listed', 'issuer_listed_off_hours', 'list_stale', 'cannot_tell', 'name_match']),
  check_before_buy: Object.freeze(['buy_allowed', 'buy_denied', 'buy_unknown', 'buy_unverified']),
  simulate_buy: Object.freeze(['simulation_only', 'buy_denied', 'buy_unknown']),
})
/** The probe's own reasons. `code:<answer code>` carries a code from the closed list, or `none`. */
/** Whether the probe may call tools: only with its key, and only where the key may go. */
export const probeKeyed = (site, key) => Boolean(key) && keyAllowed(String(site).replace(/\/+$/, ''))
export const PROBE_WHY = Object.freeze(['timeout', 'unreachable', 'http', 'not_json', 'malformed', 'rpc_error', 'tool_error', 'code', 'missing_from_list', 'wrong_verdict'])

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const hhmm = (ms) => new Date(ms).toISOString().slice(11, 16) + 'Z'

/** One request: { status, json, ms } or { why } for one of PROBE_WHY. */
async function ask (fetchImpl, url, init, timeoutMs, clock) {
  const t0 = clock()
  let r
  // redirect manual: a redirect is a failure, never followed, so the key header never rides to another host (review of #715).
  try { r = await fetchImpl(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) }) } catch (e) { return { why: e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'timeout' : 'unreachable', ms: clock() - t0 } }
  let json = null
  try { json = await r.json() } catch (_) { return { why: r.ok ? 'not_json' : 'http', status: r.status, ms: clock() - t0 } }
  return { status: r.status, json, ms: clock() - t0 }
}

/** A tools/call answer → null when it is right, else { why, code }. */
export function classifyCall (tool, json) {
  if (!isObj(json) || json.jsonrpc !== '2.0' || (!('result' in json) && !('error' in json))) return { why: 'malformed' }
  if (json.error) { const c = json.error?.data?.code; return { why: 'rpc_error', code: isAnswerCode(c) ? c : null } }
  const res = json.result
  if (!isObj(res) || !Array.isArray(res.content)) return { why: 'malformed' }
  const c = isAnswerCode(res.structuredContent?.code) ? res.structuredContent.code : null
  if (res.isError) return { why: 'tool_error', code: c }
  if (c && ERROR_CODES.includes(c)) return { why: 'code', code: c }
  if (Object.hasOwn(EXPECT, tool) && !EXPECT[tool].includes(c)) return { why: c === 'not_listed' || c === 'imitates' ? 'wrong_verdict' : 'code', code: c }
  return null
}

/**
 * One run: [{ name, ok, why?, code?, ms?, skipped? }]. Names are `mcp:initialize`, `mcp:tools/list`, `tool:<tool>` and
 * `rest:verify`, `rest:passport`. `slowDue`: whether simulate_buy and check_before_buy are asked this run.
 */
export async function runToolProbe ({ site = TOOL_PROBE_SITE, key = null, fetchImpl = globalThis.fetch, clock = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), slowDue = true, expected = TOOL_ORDER, timeoutMs = TOOL_TIMEOUT_MS, budgetMs = TOOL_PROBE_BUDGET_MS, paceMs = TOOL_PACE_MS } = {}) {
  const base = String(site).replace(/\/+$/, '')
  const keyed = probeKeyed(base, key)
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'user-agent': PROBE_UA, ...(keyed ? { 'x-pos-key': key } : {}) }
  const start = clock()
  const out = []
  let id = 0
  const rpc = (method, params) => ask(fetchImpl, base + '/mcp', { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, ...(params ? { params } : {}) }) }, timeoutMs, clock)
  const failed = (name, r, extra = {}) => out.push({ name, ok: false, why: r.why || (r.status !== 200 ? 'http' : 'malformed'), ...(Number.isInteger(r.status) && r.status !== 200 ? { status: r.status } : {}), ms: r.ms, ...extra })
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: PROBE_UA, version: '1' } })
  if (init.why || init.status !== 200 || !isObj(init.json?.result) || typeof init.json.result.protocolVersion !== 'string') { failed('mcp:initialize', init); return out }
  out.push({ name: 'mcp:initialize', ok: true, ms: init.ms })
  const list = await rpc('tools/list')
  const tools = list.status === 200 && Array.isArray(list.json?.result?.tools) ? list.json.result.tools : null
  if (!tools) { failed('mcp:tools/list', list); return out }
  out.push({ name: 'mcp:tools/list', ok: true, ms: list.ms })
  // No key: initialize and tools/list only (two light calls a run); every tool waits for the key (mcp-tool:nokey).
  if (!keyed) return out
  const byName = new Map(tools.filter(isObj).map((t) => [t.name, t]))
  for (const name of expected) {
    const t = byName.get(name)
    if (!t) { out.push({ name: `tool:${name}`, ok: false, why: 'missing_from_list' }); continue }
    if (SLOW_TOOLS.includes(name) && !slowDue) continue
    if (clock() - start > budgetMs) { out.push({ name: `tool:${name}`, ok: true, skipped: true }); continue }
    await sleep(paceMs)
    const args = isObj(t.inputSchema?.examples?.[0]) ? t.inputSchema.examples[0] : {}
    const r = await rpc('tools/call', { name, arguments: args })
    if (r.why || r.status !== 200) { failed(`tool:${name}`, r); continue }
    const bad = classifyCall(name, r.json)
    out.push(bad ? { name: `tool:${name}`, ok: false, ...bad, ms: r.ms } : { name: `tool:${name}`, ok: true, ms: r.ms })
  }
  // The REST answers agents call most, for the same listed token: 200 and the issuer's own token said to be listed.
  const rest = [
    ['rest:verify', `/api/verify?chain=${EXAMPLE_TOKEN.chain}&address=${EXAMPLE_TOKEN.address}`, (j) => j?.listed === true],
    ['rest:passport', `/api/passport?chain=${EXAMPLE_TOKEN.chain}&address=${EXAMPLE_TOKEN.address}`, (j) => j?.in_registry === true],
  ]
  for (const [name, p, right] of rest) {
    if (clock() - start > budgetMs) { out.push({ name, ok: true, skipped: true }); continue }
    await sleep(paceMs)
    const r = await ask(fetchImpl, base + p, { headers: { accept: 'application/json', 'user-agent': PROBE_UA, ...(headers['x-pos-key'] ? { 'x-pos-key': headers['x-pos-key'] } : {}) } }, timeoutMs, clock)
    if (r.why || r.status !== 200) failed(name, r)
    else out.push(right(r.json) ? { name, ok: true, ms: r.ms } : { name, ok: false, why: 'wrong_verdict', ms: r.ms })
  }
  return out
}

/** The words for a failure: ours only. */
export function whyWords (r) {
  switch (r.why) {
    case 'timeout': return `timeout ${Math.round(TOOL_TIMEOUT_MS / 1000)}s`
    case 'unreachable': return 'no connection'
    case 'http': return `HTTP ${Number.isInteger(r.status) ? r.status : 'error'}`
    case 'not_json': return 'answer not JSON'
    case 'malformed': return 'malformed JSON-RPC answer'
    case 'rpc_error': return `JSON-RPC error${r.code ? ' ' + r.code : ''}`
    case 'tool_error': return `tool error${r.code ? ' ' + r.code : ''}`
    case 'code': return `answered ${r.code || 'no code'}`
    case 'missing_from_list': return 'missing from tools/list'
    case 'wrong_verdict': return `wrong verdict for the example token${r.code ? ' (' + r.code + ')' : ''}`
    default: return 'failed'
  }
}

/**
 * The probe's alerts and its next state. state.tools: { name: { fails, since, why, code } }. A name told only after
 * TOOL_FAILED_IN_A_ROW runs in a row; a passing run clears it. A skipped call changes nothing. More than MAX_TOOL_ALERTS
 * at once is one message, `mcp-tool:many`.
 */
export function toolProbeChecks ({ results, state = {}, now = Date.now(), keyed = true }) {
  const prev = isObj(state.tools) ? state.tools : {}
  const tools = { ...prev }
  for (const r of results) {
    if (r.skipped) continue
    if (r.ok) { delete tools[r.name]; continue }
    const p = prev[r.name]
    tools[r.name] = { fails: (p?.fails || 0) + 1, since: p?.since || now, why: PROBE_WHY.includes(r.why) ? r.why : 'malformed', code: isAnswerCode(r.code) ? r.code : null, status: Number.isInteger(r.status) ? r.status : null }
  }
  const label = (n) => n.replace(/^tool:/, '').replace(/^mcp:/, 'MCP ').replace(/^rest:/, '/api/')
  const failing = Object.entries(tools).filter(([, v]) => v.fails >= TOOL_FAILED_IN_A_ROW)
  const checks = [keyed
    ? { key: 'mcp-tool:nokey', bad: false, text: 'MCP watch: the probe has its key again; every tool is called.' }
    : { key: 'mcp-tool:nokey', bad: true, text: 'MCP watch: no probe key (STP_PROBE_KEY in /etc/pos/probe.env), or a site it may not go to: only initialize and tools/list are checked, no tool is called.' }]
  // More than MAX_TOOL_ALERTS at once is one message, and it stays the one message until none fails: while it stands,
  // no tool's own alert or recovery is sent, so one outage never reads as a burst of lines.
  const many = failing.length > MAX_TOOL_ALERTS || (state.many === true && failing.length > 0)
  if (many) {
    const since = Math.min(...failing.map(([, v]) => v.since))
    checks.push({ key: 'mcp-tool:many', bad: true, text: `MCP: ${failing.length} tools failing ${TOOL_FAILED_IN_A_ROW}+ runs in a row since ${hhmm(since)} (${failing.map(([n]) => label(n)).join(', ')}). ${STATUS_URL}` })
    return { checks, state: { ...state, tools, many: true } }
  }
  checks.push({ key: 'mcp-tool:many', bad: false, text: 'MCP: the tools answer again.' })
  for (const [n, v] of failing) checks.push({ key: `mcp-tool:${n.replace(/^tool:/, '')}`, bad: true, text: `MCP ${label(n)}: ${v.fails} failures in a row (${whyWords(v)}) since ${hhmm(v.since)}. ${STATUS_URL}` })
  // Every name that answered this run clears its alert (sent only when one was sent).
  for (const r of results) if (r.ok && !r.skipped) checks.push({ key: `mcp-tool:${r.name.replace(/^tool:/, '')}`, bad: false, text: `MCP ${label(r.name)} recovered: it answers again.` })
  return { checks, state: { ...state, tools, many: false } }
}

// ── Real usage ──────────────────────────────────────────────────────────────────────────────────────────────────────
export const USAGE_EVERY_MS = 3600e3
export const BAD_ARGS_WINDOW_MS = 6 * 3600e3
export const BAD_ARGS_MIN_CALLS = 3
export const BAD_ARGS_SHARE = 0.8
export const ERROR_WINDOW_MS = 3600e3
/** The codes that say the server failed the caller (not the caller's arguments, not a limit). */
export const SERVER_CODES = Object.freeze(['unavailable', 'simulation_timeout'])
/** One server error is told only when another came in the hour before (it persists across two hourly checks); two in an hour at once. */
export const ERROR_MIN = 2
export const UNKNOWN_WINDOW_MS = 6 * 3600e3
export const UNKNOWN_MIN = 5
export const UNKNOWN_SPIKE = 3
export const SILENT_WINDOW_MS = 24 * 3600e3
export const SILENT_MEDIAN_MIN = 5

const DAY = 86400e3
/**
 * The visit counter's tool calls over the last `days` days: [{ t, tool, code, real, arg_field, arg_rule, near_tool }],
 * names from closed lists only. Every line is parsed; one that is not a tools/call row is skipped.
 */
export function readUsageRows ({ dir = process.env.STP_ANALYTICS_DIR || '/var/lib/stp-analytics', now = Date.now(), days = 9, toolNames = TOOL_ORDER } = {}) {
  const rows = []
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now - i * DAY).toISOString().slice(0, 10)
    let text
    try { text = fs.readFileSync(path.join(dir, `hits-${d}.jsonl`), 'utf8') } catch (_) { continue }
    for (const line of text.split('\n')) {
      if (!line) continue
      let r
      try { r = JSON.parse(line) } catch (_) { continue }
      const t = Date.parse(r.at)
      if (r.kind !== 'mcp' || r.method !== 'tools/call' || !Number.isFinite(t)) continue
      rows.push({
        t,
        tool: toolNames.includes(r.tool) ? r.tool : 'other',
        code: isAnswerCode(r.code) ? r.code : null,
        real: r.ua_class !== 'bot' && !isCheckerName(r.app) && !isCheckerName(r.client),
        arg_field: typeof r.arg_field === 'string' && /^[a-z_]{1,24}$/.test(r.arg_field) ? r.arg_field : null,
        arg_rule: typeof r.arg_rule === 'string' && /^[a-z_]{1,24}$/.test(r.arg_rule) ? r.arg_rule : null,
        near_tool: toolNames.includes(r.near_tool) ? r.near_tool : null,
      })
    }
  }
  return rows
}

const median = (a) => { const b = [...a].sort((x, y) => x - y); return b.length ? (b.length % 2 ? b[(b.length - 1) / 2] : (b[b.length / 2 - 1] + b[b.length / 2]) / 2) : 0 }
const countsLine = (m) => Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => `${k} ×${n}`).join(', ')

/** The usage alerts from rows (readUsageRows): every key, bad or not, so a cleared one is told as recovered. */
export function usageChecks ({ rows, now = Date.now(), toolNames = TOOL_ORDER }) {
  const real = rows.filter((r) => r.real && r.t <= now)
  const within = (ms) => real.filter((r) => r.t > now - ms)
  const checks = []
  // 1. Real callers got server errors: ERROR_MIN in the last hour, or one now and one in the hour before. A single
  // error alone is a blip, not a page.
  const errs = within(ERROR_WINDOW_MS).filter((r) => SERVER_CODES.includes(r.code))
  const before = real.filter((r) => SERVER_CODES.includes(r.code) && r.t <= now - ERROR_WINDOW_MS && r.t > now - 2 * ERROR_WINDOW_MS)
  for (const tool of toolNames) {
    const mine = errs.filter((r) => r.tool === tool)
    const byCode = {}
    for (const r of mine) byCode[r.code] = (byCode[r.code] || 0) + 1
    checks.push(mine.length >= ERROR_MIN || (mine.length && before.some((r) => r.tool === tool))
      ? { key: `mcp-usage:error:${tool}`, bad: true, text: `MCP ${tool}: ${mine.length} real call${mine.length === 1 ? '' : 's'} in the last hour answered ${countsLine(byCode)}. ${STATUS_URL}` }
      : { key: `mcp-usage:error:${tool}`, bad: false, text: `MCP ${tool}: no server errors for real callers in the last hour.` })
  }
  // 2. A tool refused on most of its real calls.
  const six = within(BAD_ARGS_WINDOW_MS)
  for (const tool of toolNames) {
    const mine = six.filter((r) => r.tool === tool)
    const bad = mine.filter((r) => r.code === 'bad_arguments')
    const fire = mine.length >= BAD_ARGS_MIN_CALLS && bad.length / mine.length >= BAD_ARGS_SHARE
    const fields = {}
    for (const r of bad) { const k = r.arg_field ? `${r.arg_field} ${r.arg_rule || ''}`.trim() : r.arg_rule || 'not recorded'; fields[k] = (fields[k] || 0) + 1 }
    checks.push(fire
      ? { key: `mcp-usage:bad-args:${tool}`, bad: true, text: `MCP ${tool}: ${bad.length} of ${mine.length} real calls in 6 h refused as bad_arguments (fields: ${countsLine(fields)}). ${STATUS_URL}` }
      : { key: `mcp-usage:bad-args:${tool}`, bad: false, text: `MCP ${tool}: real calls are no longer mostly refused as bad_arguments.` })
  }
  // 3. Unknown tool names, against the week before.
  const unk = within(UNKNOWN_WINDOW_MS).filter((r) => r.tool === 'other')
  const usualN = real.filter((r) => r.tool === 'other' && r.t <= now - UNKNOWN_WINDOW_MS && r.t > now - UNKNOWN_WINDOW_MS - 7 * DAY).length
  const usual = usualN / (7 * DAY / UNKNOWN_WINDOW_MS)
  const near = {}
  for (const r of unk) if (r.near_tool) near[r.near_tool] = (near[r.near_tool] || 0) + 1
  checks.push(unk.length >= UNKNOWN_MIN && unk.length >= UNKNOWN_SPIKE * Math.max(usual, 1)
    ? { key: 'mcp-usage:unknown-tools', bad: true, text: `MCP: ${unk.length} real calls to tool names we do not have in 6 h (usually ${usual.toFixed(1)})${Object.keys(near).length ? `; nearest: ${countsLine(near)}` : ''}. ${STATUS_URL}` }
    : { key: 'mcp-usage:unknown-tools', bad: false, text: 'MCP: calls to unknown tool names are back to usual.' })
  // 4. A day without a real call, where a usual day has some.
  const last = within(SILENT_WINDOW_MS).length
  const daily = []
  for (let i = 1; i <= 7; i++) daily.push(real.filter((r) => r.t <= now - i * DAY && r.t > now - (i + 1) * DAY).length)
  const med = median(daily)
  checks.push(last === 0 && med >= SILENT_MEDIAN_MIN
    ? { key: 'mcp-usage:silent', bad: true, text: `MCP: no real tool call in 24 h (a usual day has ${med}). The endpoint may be unreachable for agents. ${STATUS_URL}` }
    : { key: 'mcp-usage:silent', bad: false, text: 'MCP: real tool calls are coming in again.' })
  return checks
}

/** Whether the hourly half is due, from the state's last run. */
export const usageDue = (state, now) => !Number.isFinite(state?.usageAt) || now - state.usageAt >= USAGE_EVERY_MS - 5 * 60e3
/** Whether simulate_buy and check_before_buy are asked this run. */
export const slowDue = (state, now) => !Number.isFinite(state?.slowAt) || now - state.slowAt >= SLOW_EVERY_MS - 5 * 60e3

export const toolStateFile = (env = process.env) => env.STP_TOOL_PROBE_STATE || '/var/lib/stp-alerts/mcp-watch.json'
export function readToolState (file) { try { const s = JSON.parse(fs.readFileSync(file, 'utf8')); return isObj(s) ? s : {} } catch (_) { return {} } }
export function writeToolState (file, s) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 }); fs.renameSync(tmp, file); return true } catch (_) { return false }
}
/** One journal line: counts and names only. */
export const toolProbeLine = (results) => '[mcp-watch] ' + JSON.stringify({ ok: results.filter((r) => r.ok && !r.skipped).length, failed: results.filter((r) => !r.ok).map((r) => `${r.name}:${r.why}`), skipped: results.filter((r) => r.skipped).length })
