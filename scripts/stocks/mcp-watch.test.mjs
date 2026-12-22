// scripts/stocks/mcp-watch.test.mjs: the MCP tool watch (owner, 22.12: a tool that breaks is told in Telegram at once).
// The probe against a fake endpoint that answers the way the site does, each failure kind; the two-in-a-row rule, the
// recovery and the collapse into one message; the four real-usage rules firing on a fixture and quiet when healthy; the
// alert path's own throttle; and the probe's first-party marks (never counted, charged to its own key).
// Run: node scripts/stocks/mcp-watch.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  runToolProbe, probeKeyed, classifyCall, toolProbeChecks, whyWords, usageChecks, readUsageRows, usageDue, slowDue, readToolState, writeToolState,
  toolProbeLine, EXPECT, SLOW_TOOLS, TOOL_FAILED_IN_A_ROW, MAX_TOOL_ALERTS, TOOL_TIMEOUT_MS, BAD_ARGS_MIN_CALLS, BAD_ARGS_SHARE,
  UNKNOWN_MIN, SILENT_MEDIAN_MIN, SERVER_CODES, ERROR_MIN, STATUS_URL, PROBE_WHY,
} from './mcp-watch.mjs'
import { PROBE_UA } from './simulate-probe.mjs'
import { IGNORE_UA } from '../../apps/stocks-analytics.mjs'
import { TOOL_ORDER } from '../../apps/stocks-mcp-http.mjs'
import { isAnswerCode } from '../../evm/core/stocks/answer-codes.mjs'
import { levelOf, emojiOf } from '../lib/severity.mjs'
import { alert } from '../lib/alert.mjs'
import { digestKind } from './alert-digest.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const NOW = Date.parse('2026-12-22T14:15:00Z')
const H = 3600e3, DAY = 24 * H

// ── A fake endpoint, shaped as the site answers ───────────────────────────────────────────────────────────────────────
const GOOD = { verify_stock_tokens: 'issuer_listed', get_stock_passport: 'issuer_listed', find_stock_token: 'issuer_listed', check_before_buy: 'buy_allowed', simulate_buy: 'simulation_only' }
function fakeSite ({ codes = {}, drop = [], broken = {}, initBroken = false, listBroken = false, rest = {} } = {}) {
  const calls = []
  const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => (typeof body === 'string' ? JSON.parse(body) : body) })
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url)
    const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]))
    if (u.pathname !== '/mcp') {
      calls.push({ path: u.pathname, headers })
      const r = rest[u.pathname]
      if (r === 'timeout') { const e = new Error('t'); e.name = 'TimeoutError'; throw e }
      if (r === 'wrong') return reply(200, { listed: false, in_registry: false })
      if (r === 500) return reply(500, 'not json {')
      return reply(200, { listed: true, in_registry: true })
    }
    const body = JSON.parse(init.body)
    calls.push({ path: u.pathname, method: body.method, name: body.params?.name, args: body.params?.arguments, headers })
    if (body.method === 'initialize') return initBroken ? reply(502, 'bad gateway') : reply(200, { jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: {} } })
    if (body.method === 'tools/list') {
      if (listBroken) return reply(200, { jsonrpc: '2.0', id: body.id, result: {} })
      return reply(200, { jsonrpc: '2.0', id: body.id, result: { tools: TOOL_ORDER.filter((n) => !drop.includes(n)).map((n) => ({ name: n, inputSchema: { type: 'object', examples: [{ chain: 'base', probe: n }] } })) } })
    }
    const name = body.params.name
    const b = broken[name]
    if (b === 'timeout') { const e = new Error('t'); e.name = 'TimeoutError'; throw e }
    if (b === 'refused') { const e = new Error('x'); e.name = 'TypeError'; throw e }
    if (b === 'http') return reply(429, { error: 'slow down' })
    if (b === 'not_json') return { ok: true, status: 200, json: async () => { throw new SyntaxError('x') } }
    if (b === 'malformed') return reply(200, { hello: 'world' })
    if (b === 'rpc_error') return reply(200, { jsonrpc: '2.0', id: body.id, error: { code: -32602, message: 'nope', data: { code: 'bad_arguments' } } })
    if (b === 'tool_error') return reply(200, { jsonrpc: '2.0', id: body.id, result: { isError: true, content: [{ type: 'text', text: 'x' }], structuredContent: { code: 'unavailable' } } })
    const code = codes[name] || GOOD[name] || 'list_answer'
    return reply(200, { jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: 'ok' }], structuredContent: { code: isAnswerCode(code) ? code : undefined } } })
  }
  return { fetchImpl, calls }
}
const fast = { sleep: async () => {}, paceMs: 0 }
const byName = (rs) => Object.fromEntries(rs.map((r) => [r.name, r]))

// ── 1. The probe ──────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const s = fakeSite()
  const rs = await runToolProbe({ site: 'https://proofofstock.com', key: 'k-probe', fetchImpl: s.fetchImpl, ...fast })
  check('healthy: every call passes', rs.every((r) => r.ok), JSON.stringify(rs.filter((r) => !r.ok)))
  check('healthy: initialize, tools/list, every tool and both REST routes asked', rs.length === 2 + TOOL_ORDER.length + 2 && TOOL_ORDER.every((n) => byName(rs)['tool:' + n]?.ok))
  check('each tool is called with the first example its own schema publishes', s.calls.filter((c) => c.method === 'tools/call').every((c) => c.args?.probe === c.name))
  check('every request carries the probe user agent', s.calls.every((c) => c.headers['user-agent'] === PROBE_UA))
  check('the visit counter never writes the probe user agent', IGNORE_UA.test(PROBE_UA))
  check('over https every request carries the probe key (charged to its own minute)', s.calls.every((c) => c.headers['x-pos-key'] === 'k-probe'))
  check('healthy: no alert', toolProbeChecks({ results: rs, state: {}, now: NOW }).checks.every((c) => !c.bad))
}
{
  const s = fakeSite()
  await runToolProbe({ site: 'http://example.org', key: 'k-probe', fetchImpl: s.fetchImpl, ...fast })
  check('over plain http to another host the key is never sent', s.calls.length > 0 && s.calls.every((c) => !('x-pos-key' in c.headers)))
  const other = fakeSite()
  await runToolProbe({ site: 'https://example.org', key: 'k-probe', fetchImpl: other.fetchImpl, ...fast })
  check('over https to a host not ours the key is never sent either', other.calls.length > 0 && other.calls.every((c) => !('x-pos-key' in c.headers)) && !probeKeyed('https://example.org', 'k'))
  // A redirect to another host: never followed, so the key never reaches it (review of #715).
  const hops = []
  const redirecting = async (url, init = {}) => {
    const u = new URL(url)
    if (init.redirect !== 'manual') {
      // What fetch does on its own: follow, keeping the custom header.
      hops.push({ host: u.hostname, key: init.headers?.['x-pos-key'] })
      hops.push({ host: 'evil.example', key: init.headers?.['x-pos-key'] })
      return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18', tools: [] } }) }
    }
    hops.push({ host: u.hostname, key: init.headers?.['x-pos-key'] })
    return { ok: false, status: 302, json: async () => { throw new SyntaxError('x') } }
  }
  const rr = await runToolProbe({ site: 'https://proofofstock.com', key: 'k-probe', fetchImpl: redirecting, ...fast })
  check('a redirect is never followed: the key never reaches a second host', hops.length > 0 && hops.every((h) => h.host === 'proofofstock.com') && !hops.some((h) => h.host === 'evil.example'), JSON.stringify(hops))
  check('...and the redirect is a failure of its own', rr.length === 1 && rr[0].name === 'mcp:initialize' && !rr[0].ok && rr[0].why === 'http' && rr[0].status === 302, JSON.stringify(rr))
  const l = fakeSite()
  await runToolProbe({ site: 'http://127.0.0.1:8080', key: 'k-probe', fetchImpl: l.fetchImpl, ...fast })
  check('to this host over loopback the key is sent', l.calls.every((c) => c.headers['x-pos-key'] === 'k-probe'))
}
{
  const s = fakeSite()
  const rs = await runToolProbe({ fetchImpl: s.fetchImpl, key: 'k', slowDue: false, ...fast })
  check('slow tools are not asked when not due', SLOW_TOOLS.every((n) => !byName(rs)['tool:' + n]) && !s.calls.some((c) => SLOW_TOOLS.includes(c.name)))
  const st = { tools: { 'tool:simulate_buy': { fails: 1, since: NOW - H, why: 'timeout' } } }
  check('a slow tool not asked keeps its count', toolProbeChecks({ results: rs, state: st, now: NOW }).state.tools['tool:simulate_buy']?.fails === 1)
}
{
  const s = fakeSite()
  const rs = await runToolProbe({ site: 'https://proofofstock.com', key: null, fetchImpl: s.fetchImpl, ...fast })
  check('no key: initialize and tools/list only, no tool and no REST route called', rs.map((r) => r.name).join() === 'mcp:initialize,mcp:tools/list' && !s.calls.some((c) => c.method === 'tools/call' || c.path !== '/mcp'))
  const c = toolProbeChecks({ results: rs, state: {}, now: NOW, keyed: probeKeyed('https://proofofstock.com', null) })
  check('no key: mcp-tool:nokey is told', c.checks.find((x) => x.key === 'mcp-tool:nokey')?.bad === true)
  const http = fakeSite()
  const rh = await runToolProbe({ site: 'http://example.org', key: 'k', fetchImpl: http.fetchImpl, ...fast })
  check('a key that may not go to the site: no tool called either', rh.length === 2 && !http.calls.some((x) => x.method === 'tools/call') && !probeKeyed('http://example.org', 'k'))
  check('with the key: nokey clears', toolProbeChecks({ results: [], state: {}, now: NOW, keyed: probeKeyed('https://proofofstock.com', 'k') }).checks.find((x) => x.key === 'mcp-tool:nokey')?.bad === false)
  check('scan_wallet reaches the node: asked hourly', SLOW_TOOLS.includes('scan_wallet'))
  check('no other tool is slow', SLOW_TOOLS.length === 3)
}
{
  const kinds = { verify_stock_tokens: 'timeout', find_stock_token: 'refused', get_stock_passport: 'http', scan_wallet: 'not_json', compare_venues: 'malformed', list_recent_impostors: 'rpc_error', verify_anchor: 'tool_error' }
  const s = fakeSite({ broken: kinds, codes: { list_largest_gaps: 'unavailable', check_before_buy: 'not_listed', simulate_buy: 'buy_allowed' }, drop: ['get_data_freshness'], rest: { '/api/verify': 'wrong', '/api/passport': 500 } })
  const rs = byName(await runToolProbe({ fetchImpl: s.fetchImpl, key: 'k', ...fast }))
  check('a timeout fails as timeout', rs['tool:verify_stock_tokens'].why === 'timeout')
  check('no connection fails as unreachable', rs['tool:find_stock_token'].why === 'unreachable')
  check('a 429 fails as http, with its status', rs['tool:get_stock_passport'].why === 'http' && rs['tool:get_stock_passport'].status === 429)
  check('an answer that is not JSON fails as not_json', rs['tool:scan_wallet'].why === 'not_json')
  check('an answer that is not JSON-RPC fails as malformed', rs['tool:compare_venues'].why === 'malformed')
  check('a JSON-RPC error fails with its answer code', rs['tool:list_recent_impostors'].why === 'rpc_error' && rs['tool:list_recent_impostors'].code === 'bad_arguments')
  check('a tool error fails with its answer code', rs['tool:verify_anchor'].why === 'tool_error' && rs['tool:verify_anchor'].code === 'unavailable')
  check('an error code in a normal answer fails', rs['tool:list_largest_gaps'].why === 'code' && rs['tool:list_largest_gaps'].code === 'unavailable')
  check('not_listed for the issuer\'s own token is a wrong verdict', rs['tool:check_before_buy'].why === 'wrong_verdict')
  check('a code outside the tool\'s own list fails', rs['tool:simulate_buy'].why === 'code' && rs['tool:simulate_buy'].code === 'buy_allowed')
  check('a tool missing from tools/list fails', rs['tool:get_data_freshness']?.why === 'missing_from_list')
  check('REST verify saying not listed is a wrong verdict', rs['rest:verify'].why === 'wrong_verdict')
  check('REST passport 500 fails as http', rs['rest:passport'].why === 'http' && rs['rest:passport'].status === 500)
  check('every reason is from the closed list', Object.values(rs).filter((r) => !r.ok).every((r) => PROBE_WHY.includes(r.why)))
  check('the words for a timeout name the limit', whyWords({ why: 'timeout' }) === `timeout ${TOOL_TIMEOUT_MS / 1000}s`)
  check('the words for a 429 name it', whyWords({ why: 'http', status: 429 }) === 'HTTP 429')
}
{
  const a = await runToolProbe({ fetchImpl: fakeSite({ initBroken: true }).fetchImpl, key: 'k', ...fast })
  check('initialize broken: one failure, nothing else asked', a.length === 1 && a[0].name === 'mcp:initialize' && !a[0].ok && a[0].why === 'http')
  const b = await runToolProbe({ fetchImpl: fakeSite({ listBroken: true }).fetchImpl, key: 'k', ...fast })
  check('tools/list without tools fails, nothing else asked', b.length === 2 && b[1].name === 'mcp:tools/list' && !b[1].ok)
}
{
  let t = 0
  const s = fakeSite()
  const rs = await runToolProbe({ fetchImpl: s.fetchImpl, key: 'k', clock: () => (t += 10_000), budgetMs: 60_000, ...fast })
  check('past its budget a call is skipped, neither passed nor failed', rs.some((r) => r.skipped) && rs.filter((r) => r.skipped).every((r) => r.ok))
  const st = { tools: { 'rest:passport': { fails: 1, since: NOW, why: 'timeout' } } }
  check('a skipped call changes nothing', toolProbeChecks({ results: rs, state: st, now: NOW }).state.tools['rest:passport']?.fails === 1)
}
check('classifyCall: a right answer passes', classifyCall('verify_stock_tokens', { jsonrpc: '2.0', id: 1, result: { content: [], structuredContent: { code: 'issuer_listed' } } }) === null)
check('classifyCall: a tool without its own list takes any code but an error', classifyCall('list_stock_tokens', { jsonrpc: '2.0', id: 1, result: { content: [], structuredContent: {} } }) === null)
check('classifyCall: no jsonrpc is malformed', classifyCall('list_stock_tokens', { id: 1, result: { content: [] } })?.why === 'malformed')
check('classifyCall: a code not on the closed list is never carried', classifyCall('verify_stock_tokens', { jsonrpc: '2.0', id: 1, error: { data: { code: 'made_up' } } })?.code === null)
check('EXPECT names only answer codes', Object.values(EXPECT).flat().every(isAnswerCode))
check('EXPECT names only tools this release has', Object.keys(EXPECT).every((n) => TOOL_ORDER.includes(n)))

// ── 2. Two in a row, recovery, collapse ───────────────────────────────────────────────────────────────────────────────
{
  const fail = [{ name: 'tool:check_before_buy', ok: false, why: 'timeout' }]
  const one = toolProbeChecks({ results: fail, state: {}, now: NOW })
  check('one failed run tells nothing', one.checks.every((c) => !c.bad))
  const two = toolProbeChecks({ results: fail, state: one.state, now: NOW + 15 * 60e3 })
  const c = two.checks.find((x) => x.key === 'mcp-tool:check_before_buy')
  check('the second failed run in a row tells it', c?.bad === true)
  check('the message: tool, count, reason, since, status link', c?.text === `MCP check_before_buy: 2 failures in a row (timeout 10s) since 14:15Z. ${STATUS_URL}`, c?.text)
  check('TOOL_FAILED_IN_A_ROW is 2', TOOL_FAILED_IN_A_ROW === 2)
  const back = toolProbeChecks({ results: [{ name: 'tool:check_before_buy', ok: true }], state: two.state, now: NOW + 30 * 60e3 })
  const r = back.checks.find((x) => x.key === 'mcp-tool:check_before_buy')
  check('a passing run clears it: recovered', r?.bad === false && /recovered/.test(r.text) && !back.state.tools['tool:check_before_buy'])
  const again = toolProbeChecks({ results: fail, state: back.state, now: NOW + 45 * 60e3 })
  check('after recovery the count starts again from one', again.state.tools['tool:check_before_buy'].fails === 1 && again.checks.every((x) => !x.bad))
  const init = toolProbeChecks({ results: [{ name: 'mcp:initialize', ok: false, why: 'http', status: 502 }], state: { tools: { 'mcp:initialize': { fails: 1, since: NOW } } }, now: NOW })
  check('initialize failing twice: one alert for the endpoint', init.checks.find((x) => x.key === 'mcp-tool:mcp:initialize')?.text === `MCP MCP initialize: 2 failures in a row (HTTP 502) since 14:15Z. ${STATUS_URL}`)
}
{
  const names = TOOL_ORDER.slice(0, MAX_TOOL_ALERTS + 1)
  const st = { tools: Object.fromEntries(names.map((n) => ['tool:' + n, { fails: 1, since: NOW - 15 * 60e3 }])) }
  const many = toolProbeChecks({ results: names.map((n) => ({ name: 'tool:' + n, ok: false, why: 'timeout' })), state: st, now: NOW })
  const bad = many.checks.filter((c) => c.bad)
  check(`more than ${MAX_TOOL_ALERTS} failing at once: one message`, bad.length === 1 && bad[0].key === 'mcp-tool:many' && names.every((n) => bad[0].text.includes(n)))
  check('while many stands, no tool has a line of its own, not even a recovery', many.checks.every((c) => c.key === 'mcp-tool:many' || c.key === 'mcp-tool:nokey'))
  // Down to two failing, three answering: still the one message, nothing per tool.
  const down = toolProbeChecks({ results: names.map((n, i) => i < 2 ? { name: 'tool:' + n, ok: false, why: 'timeout' } : { name: 'tool:' + n, ok: true }), state: many.state, now: NOW + 15 * 60e3 })
  check('many stays the one message until none fails: no per-tool alert, no recovery beside it', down.checks.find((c) => c.key === 'mcp-tool:many')?.bad === true && down.checks.every((c) => c.key === 'mcp-tool:many' || c.key === 'mcp-tool:nokey'))
  const clear = toolProbeChecks({ results: names.map((n) => ({ name: 'tool:' + n, ok: true })), state: down.state, now: NOW + 30 * 60e3 })
  check('none failing: many clears, and the tools after it are judged one by one again', clear.checks.find((c) => c.key === 'mcp-tool:many')?.bad === false && clear.state.many === false && clear.checks.every((c) => !c.bad))
  const few = toolProbeChecks({ results: names.slice(0, MAX_TOOL_ALERTS).map((n) => ({ name: 'tool:' + n, ok: false, why: 'timeout' })), state: { tools: Object.fromEntries(names.slice(0, MAX_TOOL_ALERTS).map((n) => ['tool:' + n, { fails: 1, since: NOW }])) }, now: NOW })
  check(`${MAX_TOOL_ALERTS} failing: one message each, many cleared`, few.checks.filter((c) => c.bad).length === MAX_TOOL_ALERTS && few.checks.find((c) => c.key === 'mcp-tool:many')?.bad === false)
}
{
  const bogus = toolProbeChecks({ results: [{ name: 'tool:verify_stock_tokens', ok: false, why: '0xabc caller text', code: 'something else' }], state: {}, now: NOW })
  const t = bogus.state.tools['tool:verify_stock_tokens']
  check('a reason or code off the closed lists is never stored', t.why === 'malformed' && t.code === null)
}

// ── 3. Real usage ─────────────────────────────────────────────────────────────────────────────────────────────────────
const row = (minsAgo, tool, code, extra = {}) => ({ t: NOW - minsAgo * 60e3, tool, code, real: true, arg_field: null, arg_rule: null, near_tool: null, ...extra })
// A healthy week: 20 real calls a day, all answered.
const week = []
for (let d = 0; d < 8; d++) for (let i = 0; i < 20; i++) week.push(row(d * 24 * 60 + i * 60 + 5, TOOL_ORDER[i % TOOL_ORDER.length], 'issuer_listed'))
const keyed = (cs) => Object.fromEntries(cs.map((c) => [c.key, c]))
{
  const cs = usageChecks({ rows: week, now: NOW })
  check('healthy week: no usage alert', cs.every((c) => !c.bad), JSON.stringify(cs.filter((c) => c.bad)))
  check('every key is sent, bad or not (so a cleared one is told)', cs.some((c) => c.key === 'mcp-usage:silent') && TOOL_ORDER.every((n) => cs.some((c) => c.key === 'mcp-usage:error:' + n)))
}
{
  const one = keyed(usageChecks({ rows: [...week, row(10, 'verify_stock_tokens', 'unavailable')], now: NOW }))
  check('one server error alone in two hours: a blip, quiet', one['mcp-usage:error:verify_stock_tokens']?.bad === false)
  const cs = keyed(usageChecks({ rows: [...week, row(10, 'verify_stock_tokens', 'unavailable'), row(20, 'verify_stock_tokens', 'simulation_timeout')], now: NOW }))
  check(`${ERROR_MIN} server errors in the hour: alert, by code`, cs['mcp-usage:error:verify_stock_tokens']?.bad === true && /2 real calls in the last hour answered (unavailable ×1, simulation_timeout ×1|simulation_timeout ×1, unavailable ×1)/.test(cs['mcp-usage:error:verify_stock_tokens'].text), cs['mcp-usage:error:verify_stock_tokens']?.text)
  const persists = keyed(usageChecks({ rows: [...week, row(10, 'verify_stock_tokens', 'unavailable'), row(80, 'verify_stock_tokens', 'unavailable')], now: NOW }))
  check('one now and one the hour before (two checks running): alert', persists['mcp-usage:error:verify_stock_tokens']?.bad === true)
  const otherTool = keyed(usageChecks({ rows: [...week, row(10, 'verify_stock_tokens', 'unavailable'), row(80, 'scan_wallet', 'unavailable')], now: NOW }))
  check('the hour before counts only for the same tool', otherTool['mcp-usage:error:verify_stock_tokens']?.bad === false)
  check('server codes are unavailable and simulation_timeout', SERVER_CODES.join() === 'unavailable,simulation_timeout')
  const old = keyed(usageChecks({ rows: [...week, row(90, 'verify_stock_tokens', 'unavailable'), row(100, 'verify_stock_tokens', 'unavailable')], now: NOW }))
  check('a server error older than an hour: quiet', old['mcp-usage:error:verify_stock_tokens']?.bad === false)
  const bot = keyed(usageChecks({ rows: [...week, ...[10, 20].map((m) => ({ ...row(m, 'verify_stock_tokens', 'unavailable'), real: false }))], now: NOW }))
  check('a crawler\'s server error: quiet', bot['mcp-usage:error:verify_stock_tokens']?.bad === false)
  const lim = keyed(usageChecks({ rows: [...week, row(10, 'verify_stock_tokens', 'rate_limited'), row(20, 'verify_stock_tokens', 'rate_limited')], now: NOW }))
  check('rate_limited is not a server error', lim['mcp-usage:error:verify_stock_tokens']?.bad === false)
}
{
  const bad = [row(10, 'check_before_buy', 'bad_arguments', { arg_field: 'token', arg_rule: 'missing' }), row(20, 'check_before_buy', 'bad_arguments', { arg_field: 'token', arg_rule: 'missing' }), row(30, 'check_before_buy', 'bad_arguments', { arg_field: 'usd', arg_rule: 'wrong_type' })]
  const cs = keyed(usageChecks({ rows: bad, now: NOW }))
  const c = cs['mcp-usage:bad-args:check_before_buy']
  check(`${BAD_ARGS_MIN_CALLS} calls, all bad_arguments: alert with the field counts`, c?.bad === true && c.text.includes('3 of 3 real calls in 6 h') && c.text.includes('token missing ×2') && c.text.includes('usd wrong_type ×1'), c?.text)
  const two = keyed(usageChecks({ rows: bad.slice(0, 2), now: NOW }))
  check(`fewer than ${BAD_ARGS_MIN_CALLS} calls: quiet`, two['mcp-usage:bad-args:check_before_buy']?.bad === false)
  const mixed = [...bad, ...[1, 2].map((i) => row(40 + i, 'check_before_buy', 'buy_allowed'))]
  check(`under ${BAD_ARGS_SHARE * 100}% refused: quiet`, keyed(usageChecks({ rows: mixed, now: NOW }))['mcp-usage:bad-args:check_before_buy']?.bad === false)
  const edge = [...bad, row(1, 'check_before_buy', 'bad_arguments'), row(2, 'check_before_buy', 'buy_allowed')]
  check(`exactly ${BAD_ARGS_SHARE * 100}% refused: alert`, keyed(usageChecks({ rows: edge, now: NOW }))['mcp-usage:bad-args:check_before_buy']?.bad === true)
  const stale = bad.map((r) => ({ ...r, t: r.t - 7 * H }))
  check('refusals older than 6 h: quiet', keyed(usageChecks({ rows: stale, now: NOW }))['mcp-usage:bad-args:check_before_buy']?.bad === false)
  const noField = keyed(usageChecks({ rows: bad.map((r) => ({ ...r, arg_field: null, arg_rule: null })), now: NOW }))
  check('rows from before the field was recorded say so', noField['mcp-usage:bad-args:check_before_buy'].text.includes('not recorded ×3'))
}
{
  const unk = Array.from({ length: UNKNOWN_MIN }, (_, i) => row(5 + i, 'other', 'bad_arguments', { near_tool: 'get_stock_passport' }))
  const c = keyed(usageChecks({ rows: [...week, ...unk], now: NOW }))['mcp-usage:unknown-tools']
  check(`${UNKNOWN_MIN} unknown tool calls in 6 h over a quiet week: alert, nearest named`, c?.bad === true && c.text.includes('get_stock_passport ×5'), c?.text)
  check(`fewer than ${UNKNOWN_MIN}: quiet`, keyed(usageChecks({ rows: [...week, ...unk.slice(1)], now: NOW }))['mcp-usage:unknown-tools']?.bad === false)
  // A week that usually has 2 an hour: 5 in 6 h is no spike.
  const busy = []
  for (let h = 7; h < 7 * 24; h++) for (let i = 0; i < 2; i++) busy.push(row(h * 60 + i * 7, 'other', 'bad_arguments'))
  check('no spike over a busy usual: quiet', keyed(usageChecks({ rows: [...week, ...busy, ...unk], now: NOW }))['mcp-usage:unknown-tools']?.bad === false)
}
{
  const quietDay = week.filter((r) => r.t <= NOW - DAY)
  const c = keyed(usageChecks({ rows: quietDay, now: NOW }))['mcp-usage:silent']
  check('no real call in 24 h while a usual day has 20: alert', c?.bad === true && c.text.includes('a usual day has 20'), c?.text)
  const thin = quietDay.filter((_, i) => i % 5 === 0)
  check(`a usual day under ${SILENT_MEDIAN_MIN}: quiet`, keyed(usageChecks({ rows: thin, now: NOW }))['mcp-usage:silent']?.bad === false)
  const crawlersOnly = [...quietDay, { ...row(30, 'verify_stock_tokens', 'issuer_listed'), real: false }]
  check('only a crawler in the last day still counts as silent', keyed(usageChecks({ rows: crawlersOnly, now: NOW }))['mcp-usage:silent']?.bad === true)
  check('one real call ends it', keyed(usageChecks({ rows: [...quietDay, row(30, 'verify_stock_tokens', 'issuer_listed')], now: NOW }))['mcp-usage:silent']?.bad === false)
}
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-watch-'))
  const day = new Date(NOW).toISOString().slice(0, 10)
  const caller = '0x' + 'ab'.repeat(20)
  const lines = [
    { kind: 'mcp', method: 'tools/call', at: new Date(NOW - 60e3).toISOString(), tool: 'verify_stock_tokens', code: 'unavailable', ua_class: 'agent', visitor: 'v1', country: 'DE' },
    { kind: 'mcp', method: 'tools/call', at: new Date(NOW - 60e3).toISOString(), tool: 'invented_tool', code: 'bad_arguments', ua_class: 'agent', near_tool: 'nope', arg_field: caller, arg_rule: 'missing' },
    { kind: 'mcp', method: 'tools/call', at: new Date(NOW - 60e3).toISOString(), tool: 'verify_stock_tokens', code: 'not_a_code', ua_class: 'bot' },
    { kind: 'mcp', method: 'tools/call', at: new Date(NOW - 60e3).toISOString(), tool: 'verify_stock_tokens', code: 'issuer_listed', ua_class: 'agent', app: 'mcp-scanner' },
    { kind: 'mcp', method: 'tools/list', at: new Date(NOW - 60e3).toISOString(), ua_class: 'agent' },
    { kind: 'page', path: '/', at: new Date(NOW - 60e3).toISOString() },
  ]
  fs.writeFileSync(path.join(dir, `hits-${day}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n') + '\n{not json "tools/call" "kind":"mcp"\n')
  const rows = readUsageRows({ dir, now: NOW })
  check('reads only tools/call rows, a bad line skipped', rows.length === 4)
  check('a tool name not ours is read as other', rows[1].tool === 'other' && rows[1].near_tool === null)
  check('a field that is not a schema name is never read', rows[1].arg_field === null)
  check('a code off the closed list is read as none', rows[2].code === null)
  check('a crawler is not real', rows[2].real === false)
  check('only names from closed lists are kept', rows.every((r) => Object.keys(r).sort().join() === 'arg_field,arg_rule,code,near_tool,real,t,tool'))
  const text = usageChecks({ rows, now: NOW }).map((c) => c.text).join(' ')
  check('no caller value reaches a message', !text.includes('0xab') && !text.includes('v1') && !text.includes('DE') && !text.includes('invented'))
  check('a missing directory reads as no rows', readUsageRows({ dir: path.join(dir, 'none'), now: NOW }).length === 0)
  fs.rmSync(dir, { recursive: true, force: true })
}

// ── 4. Cadence, state, severity, the alert path ───────────────────────────────────────────────────────────────────────
check('usage is due on a first run', usageDue({}, NOW))
check('usage is not due 15 minutes after the last', !usageDue({ usageAt: NOW - 15 * 60e3 }, NOW))
check('usage is due an hour after the last (5 minutes of slack)', usageDue({ usageAt: NOW - 56 * 60e3 }, NOW))
check('the slow tools are due on a first run and hourly', slowDue({}, NOW) && !slowDue({ slowAt: NOW - 30 * 60e3 }, NOW) && slowDue({ slowAt: NOW - 60 * 60e3 }, NOW))
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-watch-state-'))
  const f = path.join(dir, 'sub', 'w.json')
  check('a missing state reads as empty', JSON.stringify(readToolState(f)) === '{}')
  check('state is written', writeToolState(f, { usageAt: NOW, tools: { a: { fails: 1 } } }) && readToolState(f).tools.a.fails === 1)
  fs.writeFileSync(f, '[1,2]')
  check('a state that is not an object reads as empty', JSON.stringify(readToolState(f)) === '{}')
  fs.rmSync(dir, { recursive: true, force: true })
}
check('the journal line has counts and names only', toolProbeLine([{ name: 'tool:a', ok: true }, { name: 'tool:b', ok: false, why: 'timeout' }, { name: 'rest:verify', ok: true, skipped: true }]) === '[mcp-watch] {"ok":1,"failed":["tool:b:timeout"],"skipped":1}')
check('a tool failing is critical', levelOf('mcp-tool:check_before_buy') === 'critical' && levelOf('mcp-tool:many') === 'critical' && emojiOf('mcp-tool:check_before_buy') === '🔴')
check('the watch\'s own state and a missing key are medium', levelOf('mcp-tool:state') === 'medium' && levelOf('mcp-tool:nokey') === 'medium')
check('a real caller\'s server error is critical', levelOf('mcp-usage:error:verify_stock_tokens') === 'critical')
check('bad arguments, unknown tools, silence are medium', ['mcp-usage:bad-args:check_before_buy', 'mcp-usage:unknown-tools', 'mcp-usage:silent'].every((k) => levelOf(k) === 'medium'))
check('none of them waits for the daily digest', ['mcp-tool:check_before_buy', 'mcp-tool:many', 'mcp-usage:error:verify_stock_tokens', 'mcp-usage:bad-args:x', 'mcp-usage:unknown-tools', 'mcp-usage:silent'].every((k) => digestKind(k) === null))
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-watch-alert-'))
  const env = { STP_ALERT_STATE: path.join(dir, 'state.json') }
  const sent = []
  const fetchImpl = async (u, init) => { sent.push(JSON.parse(init.body).text); return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: sent.length } }) } }
  const envBot = { ...env, STP_ALERT_TELEGRAM_TOKEN: 'test', STP_ALERT_TELEGRAM_CHAT: '1' }
  let t = NOW
  const tell = (c) => alert({ key: c.key, text: c.text, ok: !c.bad }, { env: envBot, fetchImpl, now: () => t, log: () => {} })
  const bad = { key: 'mcp-tool:check_before_buy', bad: true, text: 'MCP check_before_buy: 2 failures in a row (timeout 10s) since 14:15Z.' }
  const r1 = await tell(bad); t += 15 * 60e3
  const r2 = await tell(bad); t += 15 * 60e3
  const r3 = await tell({ ...bad, bad: false, text: 'MCP check_before_buy recovered: it answers again.' })
  const r4 = await tell({ ...bad, bad: false, text: 'x' })
  check('the alert path: sent once, then held for 6 h, recovered once', [r1, r2, r3, r4].join() === 'sent,suppressed,sent,none', [r1, r2, r3, r4].join())
  check('the alert carries the red mark, the recovery the green', sent.length === 2 && sent[0].startsWith('🔴') && sent[1].startsWith('🟢'), JSON.stringify(sent))
  fs.rmSync(dir, { recursive: true, force: true })
}

// ── 5. Wired into stp-health ──────────────────────────────────────────────────────────────────────────────────────────
{
  const root = new URL('../../', import.meta.url)
  const hc = fs.readFileSync(new URL('scripts/stocks/health-check.mjs', root), 'utf8')
  const unit = fs.readFileSync(new URL('deployment/systemd/stp-health.service', root), 'utf8')
  check('stp-health runs the tool probe with the probe key', /const wKey = process\.env\.STP_PROBE_KEY \|\| null/.test(hc) && /runToolProbe\(\{ site: wSite, key: wKey,/.test(hc) && /keyed: probeKeyed\(wSite, wKey\)/.test(hc))
  check('stp-health pushes the probe\'s checks', /checks\.push\(\.\.\.wc\.checks\)/.test(hc))
  check('stp-health reads real usage only when due', /if \(usageDue\(ws, t\)\)/.test(hc) && /usageChecks\(\{ rows: readUsageRows/.test(hc))
  check('stp-health keeps the watch\'s state', /writeToolState\(wFile, next\)/.test(hc))
  check('the unit names the visit counter\'s rows', /^Environment=STP_ANALYTICS_DIR=\/var\/lib\/stp-analytics$/m.test(unit))
  check('the unit says which rows it reads, and what it keeps', /hits-\*\.jsonl in STP_ANALYTICS_DIR/.test(unit) && !/It reads no row of them, and writes only its alert state\.\n(?!# counter)/.test(unit))
  check('the unit leaves time for the probe', Number((unit.match(/^TimeoutStartSec=(\d+)min$/m) || [])[1]) >= 8)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exitCode = 1
