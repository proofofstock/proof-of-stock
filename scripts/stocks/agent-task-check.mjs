// scripts/stocks/agent-task-check.mjs: can an agent do plain tasks with our MCP server, with what a user gives it?
// (owner, 15.12, "agent experience"). Each task is said the way a person says it ("buy $50 NVDA on Base") and gives
// only what such a sentence gives: a chain, a ticker or a name, a dollar amount, sometimes an address. A scripted agent,
// no model, then checks for each task:
//   1. the first call is reachable: the server's instructions, or the tool's own description, say this is the tool for
//      what the task asks (its intent words);
//   2. every required argument of each call comes from the task, or from the previous answer's `next` step; a required
//      argument the task does not give fails the task: that is the trap an agent with a ticker falls into;
//   3. the arguments pass the tool's input schema;
//   4. it takes at most two calls, and each answers as the task expects (no protocol error, the right kind of answer).
// No paid model is called, so it runs in npm test against the site on the loopback (agent-task-check.test.mjs). Before a
// release that changes tools, try the same tasks with a real model as well (deployment/RELEASING.md).
//
// Run against a server: node scripts/stocks/agent-task-check.mjs --origin https://proofofstock.com
import { invalid } from '../lib/mcp-args.mjs'
import { DECISION_CODES } from '../../evm/core/stocks/answer-codes.mjs'
import { isEntryPoint } from '../lib/invoked-directly.mjs'

/** Every code a check_before_buy decision has (evm/core/stocks/answer-codes.mjs), so that a new one is never missed here. */
const BUY_CODES = DECISION_CODES.filter((c) => c.startsWith('buy_'))

/**
 * The tasks. `gives` is what the sentence gives; `plan` the calls, each argument named by where it comes from: a key of
 * `gives`, `[key]` for a one-element list of it, or `next:<action>` for the token of the previous answer's next step.
 */
export const TASKS = Object.freeze([
  { id: 'buy', say: 'buy $50 NVDA on Base', gives: { chain: 'base', ticker: 'NVDA', usd: 50 }, intent: /Right before buying a tokenized stock, call check_before_buy/,
    plan: [{ tool: 'check_before_buy', args: { chain: 'chain', token: 'ticker', usd: 'usd' }, expect: (sc) => BUY_CODES.includes(sc.code) && sc.resolved_from_ticker === 'NVDA' }] },
  { id: 'buy-by-name', say: 'buy $20 of Nvidia on Base', gives: { chain: 'base', name: 'Nvidia', usd: 20 }, intent: /With only a company name, call find_stock_token first/,
    plan: [{ tool: 'find_stock_token', args: { chain: 'chain', query: 'name' }, expect: (sc) => Array.isArray(sc.next) && sc.next.some((s) => s.action === 'decide_with_check_before_buy') },
      { tool: 'check_before_buy', args: { chain: 'chain', token: 'next:decide_with_check_before_buy', usd: 'usd' }, expect: (sc) => BUY_CODES.includes(sc.code) }] },
  { id: 'is-it-real', say: 'is this TSLA token real? 0xb2…', gives: { chain: 'base', address: null }, intent: /is each address the issuer's real token, or a look-alike/,
    plan: [{ tool: 'verify_stock_tokens', args: { chain: 'chain', addresses: '[address]' }, expect: (sc) => Array.isArray(sc.results) && sc.results.length === 1 }] },
  { id: 'official-address', say: 'what is the official NVDA token on Base?', gives: { chain: 'base', ticker: 'NVDA' }, intent: /which address is the issuer's real token for this stock/,
    plan: [{ tool: 'find_stock_token', args: { chain: 'chain', query: 'ticker' }, expect: (sc) => sc.match === 'exact' }] },
  { id: 'how-far', say: 'how far is NVDA on Base from the issuer\'s price?', gives: { chain: 'base', ticker: 'NVDA' }, intent: /how far does the on-chain price sit from it/,
    plan: [{ tool: 'get_stock_passport', args: { chain: 'chain', ticker: 'ticker' }, expect: (sc) => sc.resolved_from_ticker === 'NVDA' && typeof sc.address === 'string' }] },
  { id: 'what-changed', say: 'what changed for NVDA today?', gives: { ticker: 'NVDA' }, intent: /what changed on the issuer lists, prices and pools in the last day/,
    plan: [{ tool: 'list_recent_signals', args: { symbols: '[ticker]' }, expect: (sc) => Array.isArray(sc.resolved_symbols) && sc.resolved_symbols.length >= 1 }] },
  { id: 'quote', say: 'what would $50 of NVDA on Base get me right now?', gives: { chain: 'base', ticker: 'NVDA', usd: 50 }, intent: /what would this dollar amount of a stock token get me right now/,
    plan: [{ tool: 'simulate_buy', args: { chain: 'chain', token: 'ticker', usd: 'usd' }, expect: (sc) => sc && typeof sc === 'object' && !sc.error }] },
  { id: 'fakes', say: 'which fake stock tokens showed up on Base this week?', gives: { chain: 'base' }, intent: /which fake stock tokens copying a real issuer's name or symbol were flagged this week/,
    plan: [{ tool: 'list_recent_impostors', args: { chain: 'chain' }, expect: (sc) => Array.isArray(sc.items) }] },
])

const valueOf = (src, gives, prev) => {
  if (src.startsWith('next:')) {
    const s = (prev?.next || []).find((x) => x.action === src.slice(5))
    return s ? (s.args?.token ?? s.address ?? undefined) : undefined
  }
  const list = /^\[(\w+)\]$/.exec(src)
  if (list) return Object.hasOwn(gives, list[1]) && gives[list[1]] != null ? [gives[list[1]]] : undefined
  return Object.hasOwn(gives, src) && gives[src] != null ? gives[src] : undefined
}

/**
 * Runs every task against `rpc(method, params) → JSON-RPC response`. `fill` gives the values a fixture knows and a
 * sentence would (an address the user pasted): { taskId: { key: value } }. Returns [{ id, ok, problems, calls }].
 */
export async function checkTasks (rpc, { tasks = TASKS, fill = {} } = {}) {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'agent-task-check', version: '1' } })
  const instructions = String(init?.result?.instructions || '')
  const tools = (await rpc('tools/list'))?.result?.tools || []
  const byName = new Map(tools.map((t) => [t.name, t]))
  const out = []
  for (const task of tasks) {
    const problems = []
    const gives = { ...task.gives, ...(fill[task.id] || {}) }
    if (task.plan.length > 2) problems.push(`takes ${task.plan.length} calls, more than 2`)
    const first = byName.get(task.plan[0].tool)
    if (!first) problems.push(`${task.plan[0].tool} is not in tools/list`)
    else if (!task.intent.test(instructions) && !task.intent.test(String(first.description || ''))) problems.push(`neither the instructions nor ${first.name}'s description say it is the tool for "${task.say}"`)
    let prev = null
    let calls = 0
    for (const c of task.plan) {
      const tool = byName.get(c.tool)
      if (!tool) { problems.push(`${c.tool} is not in tools/list`); break }
      const args = {}
      for (const [k, src] of Object.entries(c.args)) { const v = valueOf(src, gives, prev); if (v !== undefined) args[k] = v }
      const missing = (tool.inputSchema?.required || []).filter((k) => !(k in args))
      if (missing.length) { problems.push(`${c.tool} requires ${missing.join(', ')}, which "${task.say}" does not give`); break }
      const bad = invalid(tool.inputSchema, args)
      if (bad) { problems.push(`${c.tool} refuses the arguments the task gives: ${bad}`); break }
      const r = await rpc('tools/call', { name: c.tool, arguments: args })
      calls++
      if (r?.error) { problems.push(`${c.tool} answered a protocol error: ${String(r.error.message).slice(0, 160)}`); break }
      const sc = r?.result?.structuredContent
      if (!sc) { problems.push(`${c.tool} answered without structuredContent`); break }
      if (r.result.isError && !c.allowError) { problems.push(`${c.tool} answered an error: ${String(sc.error || '').slice(0, 160)}`); break }
      if (c.expect && !c.expect(sc)) { problems.push(`${c.tool} did not answer as "${task.say}" needs`); break }
      prev = sc
    }
    out.push({ id: task.id, say: task.say, ok: problems.length === 0, problems, calls })
  }
  return out
}

/** A JSON-RPC client for an MCP server over HTTP. */
export function httpRpc (endpoint, { fetchImpl = fetch, headers = {} } = {}) {
  let id = 0
  return async (method, params) => {
    const r = await fetchImpl(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, ...(params ? { params } : {}) }) })
    return r.json()
  }
}

if (isEntryPoint(import.meta.url)) {
  const i = process.argv.indexOf('--origin')
  const origin = i > 0 ? process.argv[i + 1] : 'https://proofofstock.com'
  const results = await checkTasks(httpRpc(`${origin.replace(/\/$/, '')}/mcp`), { fill: { 'is-it-real': { address: process.env.AGENT_TASK_ADDRESS || '0xb2000000000000000000001e800a7f5189430cd0' } } })
  for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.id}: ${r.say}${r.ok ? ` (${r.calls} call${r.calls === 1 ? '' : 's'})` : ': ' + r.problems.join('; ')}`)
  process.exit(results.every((r) => r.ok) ? 0 : 1)
}
