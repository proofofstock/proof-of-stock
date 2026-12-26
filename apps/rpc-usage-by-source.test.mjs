// @ts-check
// apps/rpc-usage-by-source.test.mjs: stp-web's node calls are counted by source (apps/rpc-sources.mjs). A B20 cycle,
// a code-reader cycle and the rest of the 5-minute refresh each under their own name; a request from one of our probes
// (by its user agent) under `own-probes`, over HTTP and over /mcp; every other request in stp-web's own line; and no
// background call in the requests' line. Synthetic fixtures, a fake issuer list and fake nodes; no outside call.
//
// Run: node apps/rpc-usage-by-source.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb as createWeb } from './stocks-web.mjs'
import { RPC_SOURCE, OWN_PROBE_UA, ownProbeOf, asRequestSource } from './rpc-sources.mjs'
import { createRpcUsage, countingFetch, serviceNow, SERVICE_NAME } from '../scripts/lib/rpc-usage.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'
import { MIRRORS } from '../scripts/stocks/issuer-mirror.mjs'
import { ISSUER_ADDRESS_PREFIX } from '../evm/core/stocks/verify.mjs'
import { createB20Chain, b20Node } from './simulate/fake-b20.mjs'
import { PROBE_UA } from '../scripts/stocks/simulate-probe.mjs'
import { CANARY_UA } from '../scripts/canary.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

console.log('the names and the probes\' user agents')
{
  check('every source name is a fixed lower-case word the counter takes', Object.values(RPC_SOURCE).every((n) => SERVICE_NAME.test(n)) && new Set(Object.values(RPC_SOURCE)).size === Object.values(RPC_SOURCE).length)
  const browserCanary = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 proofofstock-canary'
  check('our probes are known by their user agent: the simulate probe and mcp-watch, the canaries, the browser canary, invariants, the field sweep, the exam', [PROBE_UA, CANARY_UA, browserCanary, 'proofofstock-invariants', 'proofofstock-exam', 'proofofstock-health', 'proofofstock-field-sweep', 'pos-live-audit/1 (+first-party; proofofstock-probe)'].every(ownProbeOf))
  check('...and nothing else is: an agent, curl, the Telegram bot (it answers people), no header', !['curl/8.5.0', 'Mozilla/5.0 Chrome/131', 'proofofstock-tg-bot/1', 'proofofstock-guard/0.9', 'proofofstock-probes-fake-x', '', undefined, null, ['proofofstock-probe']].some(ownProbeOf) && OWN_PROBE_UA.flags.includes('i'))
  const seen = await asRequestSource({ headers: { 'user-agent': PROBE_UA } }, async () => { await new Promise((r) => setTimeout(r, 2)); return serviceNow() })
  const plain = await asRequestSource({ headers: { 'user-agent': 'curl/8' } }, async () => { await new Promise((r) => setTimeout(r, 2)); return serviceNow() })
  check('a probe\'s handler runs under own-probes through its awaits; another request under no name', seen === RPC_SOURCE.ownProbes && plain === null && serviceNow() === null, `${seen} ${plain}`)
}

// ---- the site, on synthetic lists and fake nodes ----
const P = ISSUER_ADDRESS_PREFIX.base
/** @param {number} n */
const B = (n) => P + n.toString(16).padStart(18, '0')
const OK = B(1), PAU = B(2)
const NOW = Date.parse('2026-11-25T14:00:00Z')
/** @param {number} ms */
const iso = (ms) => new Date(ms).toISOString()
/** @param {string} c */
const H = (c) => '0x' + c.repeat(32)
/** @param {string} address */
const tok = (address) => ({ address, block: MIRRORS.base.from_block + 10, block_hash: H('d2'), tx: H('bb'), log_index: 1, second_at: iso(NOW - 3600e3) })
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rpc-by-source-'))
const base = path.join(tmp, 'base'), rh = path.join(tmp, 'rh')
for (const r of [base, rh]) fs.mkdirSync(path.join(r, 'stock-peg', 'history'), { recursive: true })
const R = '0x' + 'cc'.repeat(20)
const lastOk = { at: iso(NOW - 5 * 60e3), started_at: iso(NOW - 6 * 60e3), target_block: MIRRORS.base.from_block + 1000, target_block_time: iso(NOW - 20 * 60e3) }
fs.writeFileSync(path.join(base, 'stock-peg', 'mirror.json'), JSON.stringify({ schema: 2, chain: 'base', issuer: 'coinbase', factory: MIRRORS.base.factory, topic0: MIRRORS.base.topic0, from_block: MIRRORS.base.from_block, scanned_to: MIRRORS.base.from_block + 1000, sources: 2, tokens: [tok(OK), tok(PAU)], revoked: [], last_ok: lastOk, last_error: null, updated_at: iso(NOW - 5 * 60e3) }))
fs.writeFileSync(path.join(rh, 'stock-peg', 'mirror.json'), JSON.stringify({ schema: 2, chain: 'robinhood', issuer: 'robinhood', factory: MIRRORS.robinhood.factory, topic0: MIRRORS.robinhood.topic0, from_block: 0, scanned_to: 1000, sources: 1, tokens: [{ ...tok(R), block: 10 }], last_ok: { ...lastOk, target_block: 1000 }, last_error: null, updated_at: iso(NOW) }))
// Base's list was read days ago (its records are past the new-listing hold); Robinhood's has no earlier read, so its
// record is checked on chain by the refresh.
fs.writeFileSync(path.join(base, 'stock-peg', 'history', 'registry-2026-11-22.jsonl'), JSON.stringify({ _schema_version: '1.0', chain_id: 8453, issuer: 'coinbase', fetched_at: iso(NOW - 3 * 86400e3), hash: 'sha256:' + 'a'.repeat(64), prev_hash: null, records: 2, added: [], removed: [], changed: [], body: [OK, PAU].map((address) => ({ address })) }) + '\n')
fs.writeFileSync(path.join(base, 'stock-peg', 'pool-book.json'), JSON.stringify({ pools: {}, decimals: { [OK]: 8, [PAU]: 8 } }))
fs.writeFileSync(path.join(rh, 'stock-peg', 'pool-book.json'), JSON.stringify({ pools: {}, decimals: { [R]: 18 } }))
for (const [r, c] of [[base, 'base'], [rh, 'robinhood']]) fs.writeFileSync(path.join(r, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: iso(NOW - 3600e3), chain: c, counts: {}, items: [] }))

/** @param {string} address @param {string} symbol */
const rec = (address, symbol) => ({ contract_address: address, symbol, name: symbol + ' Inc.', isin: 'US0000000000', multiplier: '1', nav_price: '10', nav_price_updated_at: iso(NOW - 900e3), total_supply: '5' })
/** The issuers' lists over HTTP: never JSON-RPC, so never counted. @param {unknown} url */
const lists = async (url) => {
  const u = String(url)
  /** @param {unknown} body */
  const ok = (body) => ({ ok: true, status: 200, json: async () => body })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [rec(OK, 'OKc'), rec(PAU, 'PAUc')] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}
// One counter for every node the site reaches, as installRpcUsage makes it at the entry point; the counter reads the
// source at the moment each call leaves.
const NODE_ENV = { STP_RPC_BASE: 'https://node.test/base', STP_RPC_ROBINHOOD: 'https://node.test/rh' }
const usage = createRpcUsage({ env: NODE_ENV })
const chain = createB20Chain({ tokens: { [OK]: { policies: { sender: '0', receiver: '0', executor: '0' }, paused: false }, [PAU]: { policies: { sender: '0', receiver: '0', executor: '0' }, paused: true } }, kinds: {} })
const b20 = b20Node(chain, { now: () => NOW })
/** A node that answers every call with an error: the call is made, and counted, whatever it answers. */
const deadNode = async () => ({ ok: false, status: 503, json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'down' } }) })
const node = countingFetch(deadNode, usage)
const hold = {
  // The new-listing check of the refresh (apps/stocks-listing-hold.mjs), as one node call of its own.
  checker: async () => { await node('https://node.test/base', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getCode', params: [] }) }); throw new Error('no answer') },
}
const app = createWeb({ listingHold: { ...hold, dir: null }, roots: { base, robinhood: rh }, fetchImpl: /** @type {any} */ (lists), now: () => NOW, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null,
  // A co-issuer list read from a chain (as Dinari's on Base is), here Robinhood's co-issuer so the Base scans below
  // still have every Base list: one node call of its own, then no answer.
  coIssuers: { readers: { ondo: async () => { await node('https://node.test/rh', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [] }) }); throw new Error('no answer') } } },
  b20: { fetchImpl: countingFetch(/** @type {any} */ (b20).fetchImpl, usage), env: {} },
  code: { enabled: true, fetchImpl: node, env: NODE_ENV, dir: null },
  simulate: { fetchImpl: node, env: NODE_ENV } })
/** @typedef {{ paid: Record<string, number>, free: Record<string, number> }} Counts */
/** Each source's counts since start, by name. */
const bySource = () => /** @type {Record<string, Counts | undefined>} */ (usage.serviceTotals())
/** @param {Counts | undefined} c */
const sum = (c) => (c ? [...Object.values(c.paid), ...Object.values(c.free)].reduce((a, b) => a + b, 0) : 0)
const own = () => sum(usage.totals())
/** @param {string} name */
const of = (name) => sum(bySource()[name])
/** The counts, settled: the refresh starts its readers without waiting for them. */
async function settled () {
  let last = '', same = 0
  for (let i = 0; i < 300 && same < 25; i++) {
    await new Promise((r) => setTimeout(r, 20))
    const now = JSON.stringify([usage.totals(), usage.serviceTotals()])
    same = now === last ? same + 1 : 0; last = now
  }
}

const { port } = /** @type {import('node:net').AddressInfo} */ (await app.start(0, '127.0.0.1'))
await settled()

console.log('the refresh: each reader under its own name, none in the requests\' line')
{
  const t = bySource()
  check('a B20 cycle\'s node calls are counted under b20', of(RPC_SOURCE.b20) > 0 && b20.requests.length === of(RPC_SOURCE.b20), JSON.stringify(t))
  check('a code-reader cycle\'s node calls are counted under code-reader', of(RPC_SOURCE.code) > 0, JSON.stringify(t))
  check('a co-issuer list\'s node calls are counted under co-lists', of(RPC_SOURCE.coLists) > 0 && (t[RPC_SOURCE.coLists]?.paid.eth_call || 0) === of(RPC_SOURCE.coLists), JSON.stringify(t))
  check('the rest of the refresh (the new-listing check) is counted under refresh', of(RPC_SOURCE.refresh) > 0 && (t[RPC_SOURCE.refresh]?.paid.eth_getCode || 0) === of(RPC_SOURCE.refresh), JSON.stringify(t))
  check('...and no background call is in stp-web\'s own line', own() === 0, JSON.stringify(usage.totals()))
}

/** @param {string} route @param {string} ua @param {string} ip @param {unknown} body */
const post = async (route, ua, ip, body) => {
  const r = await fetch(`http://127.0.0.1:${port}/stocks${route}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'user-agent': ua, 'x-real-ip': ip }, body: JSON.stringify(body) })
  await r.text()
  return r.status
}
const WALLET = '0x' + '5a'.repeat(20)
const scan = { wallet: WALLET, chain: 'base' }
const mcpScan = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'scan_wallet', arguments: scan } }

console.log('a request: our probe\'s under own-probes, anyone else\'s in stp-web\'s line')
{
  await settled()
  let o = own(), p = of(RPC_SOURCE.ownProbes)
  await post('/api/scan_wallet', 'curl/8.5.0', '198.51.100.1', scan)
  await settled()
  const normal = own() - o, normalP = of(RPC_SOURCE.ownProbes) - p
  check('a normal request\'s node calls are counted in stp-web\'s own line', normal > 0 && normalP === 0, `own +${normal}, probes +${normalP}`)
  o = own(); p = of(RPC_SOURCE.ownProbes)
  await post('/api/scan_wallet', PROBE_UA, '198.51.100.2', scan)
  await settled()
  const probe = of(RPC_SOURCE.ownProbes) - p, probeOwn = own() - o
  check('a probe-UA request\'s node calls are counted under own-probes, none in stp-web\'s line', probe > 0 && probeOwn === 0, `probes +${probe}, own +${probeOwn}`)
  o = own(); p = of(RPC_SOURCE.ownProbes)
  await post('/mcp', PROBE_UA, '198.51.100.3', mcpScan)
  await settled()
  const mp = of(RPC_SOURCE.ownProbes) - p, mo = own() - o
  check('...over MCP on HTTP too: the context holds through the body read and the tool call', mp > 0 && mo === 0, `probes +${mp}, own +${mo}`)
  o = own(); p = of(RPC_SOURCE.ownProbes)
  await post('/mcp', 'my-agent/1.0', '198.51.100.4', mcpScan)
  await settled()
  const ma = own() - o, map = of(RPC_SOURCE.ownProbes) - p
  check('...and an agent\'s MCP call stays in stp-web\'s line', ma > 0 && map === 0, `own +${ma}, probes +${map}`)
}

await app.stop()
fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
