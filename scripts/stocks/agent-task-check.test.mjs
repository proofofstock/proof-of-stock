// scripts/stocks/agent-task-check.test.mjs: the plain-language tasks of agent-task-check.mjs against the site on the
// loopback (owner, 15.12): each reachable from the instructions and descriptions in at most two calls, with only what the
// task gives. Then the check itself is checked: a tool that requires what a task does not give fails the task.
//
// Run: node scripts/stocks/agent-task-check.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { checkTasks, httpRpc, TASKS } from './agent-task-check.mjs'
import { createStocksWeb } from '../../apps/stocks-web.mjs'
import { ACTION_OF } from '../../evm/core/stocks/answer-codes.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

// ── the site ──
const NV = '0xb200000000000000000000' + 'ab'.repeat(9), D1 = '0xb200000000000000000000' + 'd1'.repeat(9), D2 = '0xb200000000000000000000' + 'd2'.repeat(9)
const IMP = '0x' + '44'.repeat(20), IMP2 = '0x' + '45'.repeat(20)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-task-'))
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
const lookalikes = [
  { address: IMP, symbol: 'NVDAc', name: 'x', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: NV, first_seen_at: '2026-12-09T00:00:00Z' },
  { address: IMP2, symbol: 'FAKEc', name: 'NVIDIA', kind: 'registry_name', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: NV, first_seen_at: '2026-12-09T00:00:00Z' },
]
for (const [c, items] of [['base', lookalikes], ['robinhood', []]]) {
  fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true })
  fs.writeFileSync(path.join(roots[c], 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-11T06:00:00Z', chain: c, counts: {}, items }))
}
const ONDO_REC = { issuer: 'ondo', chain_id: 4663, address: '0x' + 'd0'.repeat(20), symbol: 'EXAon', name: 'Example (Ondo Tokenized)', isin: null, underlying_symbol: 'EXA', multiplier: null, multiplier_pending: null, multiplier_pending_at: null, supplied: true }
const DINARI = Object.assign([{ address: '0x' + 'f1'.repeat(20), symbol: 'EXA.d', name: 'Example - Dinari', isin: null }], { source: 'https://basescan.org/address/0x' + '11'.repeat(20), block: 256 })
const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
const tok = (a, s, n, isin) => ({ contract_address: a, symbol: s, name: n, isin, multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-11T20:50:00Z', total_supply: '5' })
const fetchImpl = async (url) => {
  const u = String(url)
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [tok(NV, 'NVDAc', 'NVIDIA', 'US67066G1040'), tok(D1, 'DUPc', 'Dup One', 'US0000000001'), tok(D2, 'DUPc', 'Dup Two', 'US0000000002')] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla • Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: '0x' + 'cc'.repeat(20) }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  throw new Error('offline')
}
const t = Date.parse('2026-12-11T20:59:00Z')
const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, coIssuers: { readers: { ondo: async () => [ONDO_REC], dinari: async () => DINARI } }, b20: { enabled: false }, roots, fetchImpl, now: () => t, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at'), code: { enabled: false }, signals: { dir: path.join(tmp, 'sig'), pools: null } })
const { port } = await app.start(0, '127.0.0.1')
let ipN = 0
const rpc = httpRpc(`http://127.0.0.1:${port}/stocks/mcp`, { fetchImpl: (u, o) => fetch(u, { ...o, headers: { ...o.headers, 'x-real-ip': `198.51.100.${(ipN++ % 250) + 1}` } }) })
try {
  await app.coRefresh()
  console.log('the tasks')
  const results = await checkTasks(rpc, { fill: { 'is-it-real': { address: NV } } })
  for (const r of results) check(`"${r.say}": reachable in ${r.calls} call${r.calls === 1 ? '' : 's'}, with what it gives`, r.ok && r.calls >= 1 && r.calls <= 2, r.problems.join('; '))
  check('between five and ten tasks, each at most two calls', TASKS.length >= 5 && TASKS.length <= 10 && TASKS.every((t) => t.plan.length <= 2))
  // buy_unverified is an answer, not a fault: Base gives it whenever a rule only a human clears is unread.
  const takes = TASKS.flatMap((t) => t.plan).filter((p) => p.tool === 'check_before_buy')
  const codes = Object.keys(ACTION_OF).filter((c) => c.startsWith('buy_'))
  check('every code a purchase decision has is an answer of check_before_buy, buy_unverified too, and no other code is', takes.length === 2 && codes.includes('buy_unverified') && takes.every((p) => codes.every((code) => p.expect({ code, resolved_from_ticker: 'NVDA' })) && ['simulation_only', 'bad_arguments', undefined].every((code) => !p.expect({ code, resolved_from_ticker: 'NVDA' }))), codes.join())
  console.log('the check catches the traps')
  const needsAddress = [{ ...TASKS[0], id: 'trap', plan: [{ tool: 'verify_stock_tokens', args: { chain: 'chain' } }] }]
  const t1 = await checkTasks(rpc, { tasks: needsAddress })
  check('a tool that requires what the task does not give fails the task, and says which argument', !t1[0].ok && /requires addresses, which "buy \$50 NVDA on Base" does not give/.test(t1[0].problems.join()), t1[0].problems.join())
  const unreachable = [{ ...TASKS[0], id: 'trap2', intent: /a sentence no description says/ }]
  const t2 = await checkTasks(rpc, { tasks: unreachable })
  check('a task the instructions and descriptions do not lead to fails', !t2[0].ok && /neither the instructions nor/.test(t2[0].problems.join()), t2[0].problems.join())
  const three = [{ ...TASKS[0], id: 'trap3', plan: [TASKS[0].plan[0], TASKS[0].plan[0], TASKS[0].plan[0]] }]
  check('more than two calls fails', !(await checkTasks(rpc, { tasks: three }))[0].ok)
} catch (e) {
  check('the run', false, e && e.stack)
} finally {
  await app.stop?.()
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
process.exit(0)
