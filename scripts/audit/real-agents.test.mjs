// scripts/audit/real-agents.test.mjs: the groups of scripts/audit/real-agents.mjs on synthetic rows. Made-up
// pseudonyms and labels only; no number here is a real one.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { clientsOf, groupOf, dayAggregate, printableApp, readDays, returning, report, markdown } from './real-agents.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}

const mcp = (visitor, method, tool = null, extra = {}) => ({ kind: 'mcp', at: '2026-01-01T00:00:00Z', visitor, ua_class: 'tool', method, tool, client: null, app: null, ...extra })
const api = (visitor, route, extra = {}) => ({ kind: 'api', at: '2026-01-01T00:00:00Z', visitor, ua_class: 'tool', route, n: 1, client: null, app: null, ...extra })

const rows = [
  // a catalogue: initialize and tools/list only
  mcp('aaaa', 'initialize', null, { client: 'some-catalog', app: 'other' }), mcp('aaaa', 'notifications/initialized'), mcp('aaaa', 'tools/list'),
  // a one-request API caller
  api('bbbb', 'verify', { app: 'curl' }),
  // curious: lookups over MCP
  mcp('cccc', 'initialize', null, { client: 'cursor', app: 'cursor' }), mcp('cccc', 'tools/call', 'verify_stock_tokens', { app: 'cursor' }), mcp('cccc', 'tools/call', 'get_stock_passport', { app: 'cursor' }),
  // curious, not a lookup: only a list tool
  mcp('dddd', 'tools/list', null, { app: 'node' }), mcp('dddd', 'tools/call', 'list_recent_signals', { app: 'node' }),
  // pre-trade over MCP
  mcp('eeee', 'initialize', null, { client: 'claude-code', app: 'claude-code' }), mcp('eeee', 'tools/call', 'find_stock_token', { app: 'claude-code' }), mcp('eeee', 'tools/call', 'simulate_buy', { app: 'claude-code' }),
  // pre-trade in one request, over the API: pre-trade wins over "one request"
  api('ffff', 'check', { app: 'guard' }),
  // a browser on the MCP endpoint: not an agent
  mcp('gggg', 'tools/call', 'simulate_buy', { ua_class: 'browser' }),
  // our own probe, from a day before IGNORE_UA named it
  mcp('hhhh', 'tools/call', 'check_before_buy', { app: 'proofofstock-probe' }),
  // a self-named checker that asked before a trade
  mcp('iiii', 'initialize', null, { client: 'agent-health-probe', app: 'other' }), mcp('iiii', 'tools/call', 'check_before_buy', { app: 'other' }),
]

console.log('groups')
{
  const cs = clientsOf(rows)
  check('a browser is no client', cs.length === 8, String(cs.length))
  const agg = dayAggregate(cs)
  check('ours left out and counted apart', agg.ours === 1 && agg.clients === 7, JSON.stringify([agg.ours, agg.clients]))
  check('scanners: protocol only, and a single request', agg.groups.scanner === 2, JSON.stringify(agg.groups))
  check('curious: data but never pre-trade', agg.groups.curious === 2)
  check('pre-trade: simulate_buy, /check, and the checker', agg.groups.pre_trade === 3)
  check('one lookup among the curious', agg.curious_lookup === 1)
  check('one-shot pre-trade stays pre-trade', agg.one_shot.pre_trade === 1 && agg.one_shot.scanner === 1)
  check('a self-named checker is flagged', agg.checkers.pre_trade === 1 && agg.checkers.scanner === 1, JSON.stringify(agg.checkers))
  check('groupOf on its own', groupOf({ pre: false, rows: 1, data: true }) === 'scanner' && groupOf({ pre: true, rows: 1 }) === 'pre_trade')
}

console.log('printing')
{
  check('a known app prints as itself', printableApp('cursor') === 'cursor')
  check('an unknown label never prints', printableApp('acme-secret-bot') === 'unlisted' && printableApp('other') === 'unlisted')
  check('no label', printableApp(null) === '(none)')
}

console.log('files')
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'real-agents-'))
  try {
    const later = [mcp('zzzz', 'tools/call', 'simulate_buy', { app: 'acme-secret-bot' }), mcp('zzzz', 'tools/list')]
    fs.writeFileSync(path.join(dir, 'hits-2026-01-01.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n{not json\n' + JSON.stringify({ kind: 'load', visitor: 'x', ua_class: 'browser', page: '/' }) + '\n')
    fs.writeFileSync(path.join(dir, 'hits-2026-01-02.jsonl'), later.map((r) => JSON.stringify(r)).join('\n') + '\n')
    fs.mkdirSync(path.join(dir, 'agents'))
    fs.writeFileSync(path.join(dir, 'agents', 'agents.since'), '2026-01-01\n')
    fs.writeFileSync(path.join(dir, 'agents', 'agents-2026-01-01.txt'), 'aaaaa\nbbbbb\nccccc\n')
    fs.writeFileSync(path.join(dir, 'agents', 'agents-2026-01-02.txt'), 'aaaaa\nddddd\n')
    const days = readDays(dir, 30)
    check('two days read, a bad line counted', days.length === 2 && days[0].bad === 1)
    const back = returning(path.join(dir, 'agents'))
    check('one key on two days', back.on_two_days_or_more === 1 && back.keys === 4 && back.days === 2, JSON.stringify(back))
    const r = report({ days, agents: back })
    check('7-day totals', r.last7.pre_trade === 4 && r.last7.pre_trade_not_checker === 3, JSON.stringify(r.last7))
    check('top apps: known names only', r.top_apps_7d.every((a) => a.app !== 'unlisted' && a.app !== 'acme-secret-bot') && r.top_apps_7d.some((a) => a.app === 'cursor'))
    const md = markdown(r)
    check('the markdown names no pseudonym and no unknown label', !/aaaa|cccc|zzzz|acme-secret-bot|some-catalog|agent-health-probe|proofofstock-probe/.test(md))
    check('the markdown has every section', ['## Per day', '## Totals', '## Top-10', '## Requests per', '## Returning'].every((h) => md.includes(h)))
    check('a missing store is said, not thrown', returning(path.join(dir, 'none')).readable === false)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
