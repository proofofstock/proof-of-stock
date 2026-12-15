// apps/code-fingerprint-web.test.mjs: every verdict expires and names the code it was about (self-audit 10.12: ALLOW,
// then a buy minutes later, and in between an upgrade or a delisting). /verify, its batch and its receipt, the passport,
// verify_stock_tokens, get_stock_passport, simulate_buy's verdict and check_before_buy carry valid_until; a listed token
// also carries code_fingerprint and checked_block, from the code reader's last cycle, read from memory. An upgrade shows
// at the next cycle; an answer near the list's fresh limit expires with the list.
//
// Run: node apps/code-fingerprint-web.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'
import { UPGRADE_TOPICS } from './code-reader.mjs'
import { EIP1967_IMPLEMENTATION_SLOT, ANSWER_TTL_S, NO_FINGERPRINT_NOTE, codeKeccak, matchesFingerprint } from '../evm/core/stocks/code-fingerprint.mjs'
import { receiptHash } from '../evm/core/stocks/receipt.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

const LISTED = '0xb200000000000000000000' + 'ab'.repeat(9)
const R = '0x' + 'cc'.repeat(20)
const IMP = '0x' + '44'.repeat(20)
const I1 = '0x' + 'b1'.repeat(20), I2 = '0x' + 'b2'.repeat(20)
const ONDO = '0x' + 'd0'.repeat(20) // on Ondo's own list on Robinhood Chain (a co-issuer, fresh for an hour)
const NODE = 'https://node.test/base', RH_NODE = 'https://node.test/rh'
const word = (a) => '0x' + (a ? a.slice(2) : '').padStart(64, '0')
const chainState = { head: 5000, code: { [LISTED]: '0x363d3d373d3d3d363d73' + 'aa'.repeat(20) + '5af43d82803e903d91602b57fd5bf3', [I1]: '0x6080' + '01'.repeat(30), [I2]: '0x6080' + '02'.repeat(30), [R]: '0x6080' + 'cc'.repeat(30), [ONDO]: '0x6080' + 'd0'.repeat(30) }, slot: { [LISTED]: word(I1) }, events: [] }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-fp-'))
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const [c, items] of [['base', [{ address: IMP, symbol: 'NVDAc', name: 'x', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: LISTED, first_seen_at: '2026-12-09T00:00:00Z' }]], ['robinhood', []]]) {
  fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true })
  fs.writeFileSync(path.join(roots[c], 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-10T06:00:00Z', chain: c, counts: {}, items }))
}
const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
let nodeCalls = 0, nodeDown = false
const asked = {} // method -> calls, every node
const node = (init) => {
  nodeCalls++
  if (nodeDown) throw new Error('down')
  const body = JSON.parse(init.body)
  const one = (m) => {
    asked[m.method] = (asked[m.method] || 0) + 1
    if (m.method === 'eth_blockNumber') return { jsonrpc: '2.0', id: m.id, result: '0x' + chainState.head.toString(16) }
    if (m.method === 'eth_getStorageAt') return { jsonrpc: '2.0', id: m.id, result: m.params[1] === EIP1967_IMPLEMENTATION_SLOT ? (chainState.slot[m.params[0]] ?? word(null)) : word(null) }
    if (m.method === 'eth_getCode') return { jsonrpc: '2.0', id: m.id, result: chainState.code[m.params[0]] ?? '0x' }
    if (m.method === 'eth_getBlockByNumber') return { jsonrpc: '2.0', id: m.id, result: { number: m.params[0] } }
    if (m.method === 'eth_getLogs') {
      if (chainState.logsRefused) return { jsonrpc: '2.0', id: m.id, error: { code: -32000, message: 'internal error' } }
      const q = m.params[0], from = Number(BigInt(q.fromBlock)), to = Number(BigInt(q.toBlock))
      return { jsonrpc: '2.0', id: m.id, result: chainState.events.filter((e) => q.address.includes(e.address) && e.block >= from && e.block <= to).map((e) => ({ address: e.address, topics: [e.topic], removed: false })) }
    }
    return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } }
  }
  return ok(Array.isArray(body) ? body.map(one) : one(body))
}
const fetchImpl = async (url, init) => {
  const u = String(url)
  if (u === NODE || u === RH_NODE) return node(init)
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: LISTED, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-10T11:00:00Z', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla • Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' }
}
let t = Date.parse('2026-12-10T12:00:00Z')
// Two node answers a minute: one refresh's two cycles (Base, Robinhood Chain) spend them.
const env = { STP_RPC_BASE: NODE, STP_RPC_ROBINHOOD: RH_NODE, STP_NODE_ANSWERS_PER_MIN: '2' }
const ondoRecord = { issuer: 'ondo', chain_id: 4663, address: ONDO, symbol: 'EXAon', name: 'Example (Ondo Tokenized)', isin: null, underlying_symbol: 'EXA', multiplier: null, multiplier_pending: null, multiplier_pending_at: null, supplied: true, supply_known: false, paused: [], reference: null }
const coReaders = { ondo: async () => [ondoRecord], dinari: async () => { throw new Error('not read here') } }
const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, coIssuers: { readers: coReaders }, b20: { enabled: false }, roots, fetchImpl, now: () => t, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at'), simulate: { fetchImpl, env }, code: { enabled: true, fetchImpl, env } })
const { port } = await app.start(0, '127.0.0.1')
const get = async (p) => (await fetch(`http://127.0.0.1:${port}/stocks${p}`)).json()
const mcp = async (name, args) => (await (await fetch(`http://127.0.0.1:${port}/stocks/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result
const iso = (x) => new Date(x).toISOString()

try {
  await app.coRefresh()
  // start() ran the refresh, which starts the code cycle without being asked; wait for it, never start one here.
  for (let i = 0; i < 200 && !(app.codeStatus()?.chains?.base && app.codeStatus()?.chains?.robinhood); i++) await new Promise((r) => setTimeout(r, 10))
  check('the refresh cycle reads the code without being asked', app.codeStatus()?.chains?.base?.block === 5000, JSON.stringify(app.codeStatus()))
  const before = nodeCalls
  await app.codeRefresh()
  check('a second cycle in the same minute finds the node answers spent (simulate_buy cap): no node call', nodeCalls === before && app.codeStatus().skipped_no_permit >= 1, `${nodeCalls - before} calls`)
  const live = { code: chainState.code[LISTED], slot: word(I1), implementationCode: chainState.code[I1] }

  console.log('/verify')
  const v = await get(`/verify?chain=base&address=${LISTED}`)
  check('a listed answer: valid_until five minutes ahead, checked_block, code_fingerprint', v.listed === true && v.valid_until === iso(t + ANSWER_TTL_S * 1000) && v.checked_block === 5000 && v.code_fingerprint?.implementation === I1 && v.code_fingerprint.proxy === 'eip1967' && v.code_fingerprint_status === 'read', JSON.stringify({ vu: v.valid_until, b: v.checked_block, fp: v.code_fingerprint }))
  check('...the fingerprint is the chain\'s code: keccak256 of eth_getCode at the token and at the implementation', v.code_fingerprint.code_keccak === codeKeccak(chainState.code[LISTED]) && v.code_fingerprint.implementation_code_keccak === codeKeccak(chainState.code[I1]) && matchesFingerprint(v.code_fingerprint, live).ok)
  const nl = await get(`/verify?chain=base&address=${IMP}`)
  check('a look-alike: valid_until, and no fingerprint (only listed tokens are read)', nl.listed === false && typeof nl.valid_until === 'string' && nl.code_fingerprint === null && nl.checked_block === null && nl.code_fingerprint_status === 'unavailable')
  const rh = await get(`/verify?chain=robinhood&address=${R}`)
  check('Robinhood Chain: its own block and fingerprint (a plain contract)', rh.listed === true && rh.checked_block === 5000 && rh.code_fingerprint?.proxy === null)
  const batch = await get(`/verify?chain=base&addresses=${LISTED},${IMP}`)
  check('a batch: each result its own, and the batch\'s valid_until the earliest', batch.results?.[0]?.code_fingerprint?.digest === v.code_fingerprint.digest && batch.valid_until === batch.results.map((r) => r.valid_until).sort()[0], JSON.stringify(batch).slice(0, 200))
  const rc = await get(`/verify?chain=base&address=${LISTED}&receipt=1`)
  check('the receipt carries valid_until, checked_block and code_fingerprint inside its hash', rc.receipt?.valid_until === v.valid_until && rc.receipt?.checked_block === 5000 && rc.receipt?.code_fingerprint?.digest === v.code_fingerprint.digest && rc.receipt.code_fingerprint_status === 'read' && receiptHash(rc.receipt) === rc.receipt.sha256 && receiptHash({ ...rc.receipt, checked_block: 1 }) !== rc.receipt.sha256)

  console.log('the passport and the MCP tools')
  const p = await get(`/api/passport?chain=base&address=${LISTED}`)
  check('the passport: valid_until, checked_block, code_fingerprint', p.in_registry === true && p.valid_until === v.valid_until && p.checked_block === 5000 && p.code_fingerprint?.digest === v.code_fingerprint.digest)
  const mv = await mcp('verify_stock_tokens', { chain: 'base', addresses: [LISTED] })
  check('verify_stock_tokens: the same fields, a batch valid_until, and the sentence says to re-check', mv.structuredContent.results[0].code_fingerprint?.digest === v.code_fingerprint.digest && mv.structuredContent.valid_until === v.valid_until && /Valid until .* compare each listed result's code_fingerprint with eth_getCode/.test(mv.content[0].text), mv.content?.[0]?.text)
  const mp = await mcp('get_stock_passport', { chain: 'base', address: LISTED })
  check('get_stock_passport: the same fields', mp.structuredContent.code_fingerprint?.digest === v.code_fingerprint.digest && mp.structuredContent.valid_until === v.valid_until)
  const sb = await mcp('simulate_buy', { chain: 'base', token: IMP, usd: 100 })
  check('simulate_buy\'s verdict carries valid_until (a look-alike: refused, no fingerprint)', sb.structuredContent.outcome === 'refused' && typeof sb.structuredContent.verdict.valid_until === 'string' && sb.structuredContent.verdict.code_fingerprint === null)
  const cb = await mcp('check_before_buy', { chain: 'base', token: IMP, usd: 100 })
  check('check_before_buy carries valid_until, checked_block and code_fingerprint at the top level', ['deny', 'unknown'].includes(cb.structuredContent.decision) && typeof cb.structuredContent.valid_until === 'string' && 'code_fingerprint' in cb.structuredContent && 'checked_block' in cb.structuredContent, JSON.stringify(cb.structuredContent).slice(0, 200))
  check('...no fingerprint: status unavailable, and the answer tells the agent to read eth_getCode itself or check again before signing', cb.structuredContent.code_fingerprint === null && cb.structuredContent.code_fingerprint_status === 'unavailable' && cb.structuredContent.code_fingerprint_note === NO_FINGERPRINT_NOTE && /eth_getCode/.test(cb.structuredContent.code_fingerprint_note) && /check again right before signing/.test(cb.structuredContent.code_fingerprint_note), JSON.stringify(cb.structuredContent.code_fingerprint_note))

  console.log('the proxy is upgraded')
  chainState.slot[LISTED] = word(I2); chainState.head = 5150; t += 300e3
  chainState.events.push({ address: LISTED, topic: UPGRADE_TOPICS.Upgraded, block: 5100 })
  await app.refreshAll(); await app.codeRefresh()
  check('...seen through its Upgraded event, not a whole read', app.codeStatus().chains.base.mode === 'events', JSON.stringify(app.codeStatus().chains.base))
  const v2 = await get(`/verify?chain=base&address=${LISTED}`)
  check('the next cycle\'s answer names the new implementation, a new digest and the new block', v2.code_fingerprint?.implementation === I2 && v2.code_fingerprint.digest !== v.code_fingerprint.digest && v2.checked_block === 5150)
  check('...and the first answer\'s fingerprint no longer matches the chain: the agent does not sign', matchesFingerprint(v.code_fingerprint, { code: chainState.code[LISTED], slot: word(I2), implementationCode: chainState.code[I2] }).reason === 'implementation_changed')

  const st = await get('/api/status')
  check('/api/status names the code reader\'s day on the host\'s node, by method, for the budget alert', st.base.code_reader?.host_calls > 0 && st.base.code_reader.host_calls_by_method.eth_blockNumber >= 1 && st.base.code_reader.host_calls_by_method.eth_getLogs >= 1 && st.base.code_reader.block === 5150 && typeof st.base.code_reader.day === 'string', JSON.stringify(st.base.code_reader))
  check('...and names no node\'s address', !/http|node\.test/.test(JSON.stringify(st.base.code_reader)) && !/http|node\.test/.test(JSON.stringify(st.robinhood.code_reader)))
  app.code(false)
  check('...null while the reader is off', (await get('/api/status')).base.code_reader === null)
  const off = await get(`/verify?chain=base&address=${LISTED}`)
  check('turned off: no fingerprint is served, and the status says off', off.code_fingerprint === null && off.code_fingerprint_status === 'off')
  app.code(true)
  console.log('expiry')
  // The list is not read again for 14 minutes while the code is (a newer reading): an answer then expires with the list
  // it used, a minute ahead, not five minutes ahead and not with the newer code reading.
  const listAt = t
  t += 14 * 60e3
  await app.codeRefresh()
  check('...the code reading is newer than the list', app.codeStatus().chains.base.read_at === iso(t))
  const v3 = await get(`/verify?chain=base&address=${LISTED}`)
  // Ondo's list was read 19 minutes ago: past the issuer's 15, inside its own hour. Its answer holds by its own list.
  const co = await get(`/verify?chain=robinhood&address=${ONDO}`)
  check('a co-issuer listed answer holds by its own list freshness, with its fingerprint', co.listed === true && co.issuer === 'ondo' && co.valid_until === iso(t + ANSWER_TTL_S * 1000) && co.code_fingerprint?.address === ONDO, JSON.stringify({ l: co.listed, i: co.issuer, vu: co.valid_until, fp: Boolean(co.code_fingerprint) }))
  const cop = await get(`/api/passport?chain=robinhood&address=${ONDO}`)
  check('...and its passport the same', cop.issuer?.name === 'ondo' && cop.valid_until === iso(t + ANSWER_TTL_S * 1000) && cop.code_fingerprint?.address === ONDO, JSON.stringify({ vu: cop.valid_until, fp: Boolean(cop.code_fingerprint) }))
  check('an answer near the list\'s fresh limit expires with the list, not five minutes ahead', v3.valid_until === iso(listAt + 900e3), `${v3.valid_until} vs ${iso(listAt + 900e3)}`)
  t += 61e3 + 1000
  const v4 = await (await fetch(`http://127.0.0.1:${port}/stocks/verify?chain=base&address=${LISTED}`))
  check('past the list\'s limit there is no verdict at all, and so nothing to hold', v4.status === 503)
  // The list is read again but the node is down: the last code reading ages past its limit and is not served.
  nodeDown = true; t += 15 * 60e3
  await app.refreshAll(); await app.codeRefresh().catch(() => {})
  const v5 = await get(`/verify?chain=base&address=${LISTED}`)
  check('a code reading past its limit is not served: a fresh list, no fingerprint, status unavailable', v5.listed === true && v5.code_fingerprint === null && v5.checked_block === null && v5.code_fingerprint_status === 'unavailable', JSON.stringify({ l: v5.listed, fp: Boolean(v5.code_fingerprint), s: v5.code_fingerprint_status }))
  nodeDown = false
  console.log('a refresh with no upgrade event')
  chainState.events = [] // the upgrade's event would be read again through the logs window's REORG_DEPTH overlap
  const slotsBefore = asked.eth_getStorageAt || 0, codeBefore = asked.eth_getCode || 0
  chainState.head = 5160; t += 300e3
  await app.codeRefresh()
  check('an events cycle with no event reads no slot and no code: the fingerprint is carried, and says so', (asked.eth_getStorageAt || 0) === slotsBefore && (asked.eth_getCode || 0) === codeBefore && app.codeStatus().chains.base.mode === 'events' && app.codeStatus().chains.base.block === 5160, JSON.stringify({ slots: (asked.eth_getStorageAt || 0) - slotsBefore, s: app.codeStatus().chains.base }))
  const vc = await get(`/verify?chain=base&address=${LISTED}`)
  check('...the answer\'s checked_block moves on, its slots\' own block stays', vc.checked_block === 5160 && vc.code_fingerprint?.basis === 'no_upgrade_event' && vc.code_fingerprint.slots_read_block === 5150 && vc.code_fingerprint.digest === v2.code_fingerprint.digest, JSON.stringify(vc.code_fingerprint))
  chainState.logsRefused = true; chainState.head = 5170; t += 300e3
  const slotsRefused = asked.eth_getStorageAt || 0
  await app.codeRefresh()
  check('a refused logs read carries nothing: every slot is read again', (asked.eth_getStorageAt || 0) > slotsRefused && app.codeStatus().chains.base.mode === 'full' && app.codeStatus().logs_failed >= 1, JSON.stringify(app.codeStatus().chains.base))
  chainState.logsRefused = false

  console.log('the running service')
  const src = fs.readFileSync(new URL('./stocks-web.mjs', import.meta.url), 'utf8')
  check('the entry point turns the code reader on, and one setting on the host turns it off', src.includes("\n  app.code(process.env.STP_CODE_FINGERPRINT !== 'off')\n") && src.includes('    code (on) { codeOn = on === true },'))
} finally {
  await app.stop()
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
