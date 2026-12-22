// apps/simulate-wallet-privacy.test.mjs: the two promises simulate_buy and check_before_buy make about a wallet, run
// as behaviour (outside review of #692, which found them locked only as words):
//   - "leave it out and no address leaves this server": without a wallet, nothing sent to KyberSwap (or anywhere) names
//     an address but the token, the stable and the contracts the code itself names;
//   - "kept nowhere": with a wallet, the full address is in no log line the server prints and in no file it writes, in
//     every directory and file a server is set to write to (every STP_*_DIR and STP_LIMITS_FILE the server reads:
//     analytics, agents, timings, list versions, signals, partner keys, sold keys, wallet scans, token cards, code, B20,
//     co-issuers, anchor, errors, agent test, refusal counts).
// The real server, over HTTP and MCP, against the fake chain and the fake KyberSwap (apps/simulate/fake-world.mjs).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { tempDir } from '../scripts/lib/test-tmp.mjs' // removed on exit, red or green
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + detail : '')
  console.log(line)
  stopAtExpect(line) // under a mutation lock, the required line ends the run
}

// Every directory the server writes to, under one root, set before the server's modules load.
const root = tempDir('sim-wallet-privacy-')
const DIR_ENV = ['STP_ANALYTICS_DIR', 'STP_CO_ISSUERS_DIR', 'STP_TOKEN_CARDS_DIR', 'STP_ANCHOR_DIR', 'STP_B20_DIR', 'STP_SIGNALS_DIR', 'STP_PARTNER_KEYS_DIR', 'STP_KEY30_KEYS_DIR', 'STP_WALLET_SCANS_DIR', 'STP_CODE_DIR', 'STP_ERRORS_DIR', 'STP_AGENT_TEST_DIR']
for (const k of DIR_ENV) { process.env[k] = path.join(root, 'w', k.slice(4).toLowerCase()); fs.mkdirSync(process.env[k], { recursive: true }) }
const writes = path.join(root, 'w')
process.env.STP_LIMITS_FILE = path.join(writes, 'limits', 'refusals.json')
fs.mkdirSync(path.dirname(process.env.STP_LIMITS_FILE), { recursive: true })

// Outside this test's root, what else the server could write to: the process's working folder and the system temp
// folder (outside review of #703: a default path outside the root would have been missed). The working folder is noted
// file by file (path, size, time; not node_modules, .git or .claude); the temp folder, shared with every other process,
// by its top-level names. Afterwards a file new or changed in the first, and everything under a new top-level entry of
// the second, is read too.
const SKIP = new Set(['node_modules', '.git', '.claude'])
const listAll = (dir, depth = 0, out = new Map()) => {
  let ents = []
  try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch (_) { return out }
  for (const e of ents) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) { if (!SKIP.has(e.name) && depth < 12) listAll(p, depth + 1, out) } else if (e.isFile()) { try { const st = fs.statSync(p); out.set(p, st.size + ':' + st.mtimeMs) } catch (_) {} }
  }
  return out
}
const cwdBefore = listAll(process.cwd())
const tmpBefore = new Set(fs.readdirSync(os.tmpdir()))

// What the process prints is what journald keeps: every write to stdout and stderr is held here too.
const printed = []
for (const s of [process.stdout, process.stderr]) {
  const orig = s.write.bind(s)
  s.write = (chunk, ...rest) => { printed.push(String(chunk)); return orig(chunk, ...rest) }
}

const { createStocksWeb } = await import('./stocks-web.mjs')
const fw = await import('./simulate/fake-world.mjs')
const { world } = fw
// The wallet: hex letters as well as digits, so the mixed-case call below is a different spelling of it (outside review
// of #703: the fake world's own W is all digits, and upper case changed nothing).
const W = '0x' + 'a1b2c3d4e5f6'.repeat(3) + 'abcd'
const hex = W.slice(2).toLowerCase()

const A = '0x' + 'aa'.repeat(20), R = '0x' + 'cc'.repeat(20)
const NOW = Date.parse('2026-11-08T14:00:00Z')
const baseRoot = path.join(root, 'base'), rhRoot = path.join(root, 'rh')
const peg = (addr, iso, premium) => ({ token_address: addr, observed_at: iso, multiplier: 1, multiplier_pending: null, paused: [], reference: { kind: 'nav_total_return', price_usd: 180, updated_at: '2026-11-06T21:00:00Z', age_s: 147000, halted: null }, pools: { seen: 2, eligible: 1, capped: false, top: [{ pair_address: '0xp', dex_id: 'uniswap', quote_symbol: 'USDC', price_usd: 181, liquidity_usd: 2e6, volume_h24_usd: 5e5 }] }, dex_price_usd: 181, dex_pool: '0xp', premium, premium_refused: null })
fs.mkdirSync(path.join(baseRoot, 'stock-peg'), { recursive: true })
fs.mkdirSync(rhRoot, { recursive: true })
fs.writeFileSync(path.join(baseRoot, 'stock-peg', 'stock-peg-2026-11-08.jsonl'), [peg(A, '2026-11-08T13:00:00Z', 0.004), peg(A, '2026-11-08T13:45:00Z', 0.0056)].map((r) => JSON.stringify(r)).join('\n') + '\n')
fs.writeFileSync(path.join(baseRoot, 'stock-peg', 'stock-peg-runs-2026-11-08.jsonl'), '{"run_id":"r"}\n')
// Everything the server's own fetch is asked, known or not, is recorded: a URL this test does not answer is on the record
// the checks read (outside review of #703: a silent 404 here would have hidden a leak to any other host).
const siteReqs = []
const lists = async (url, init = {}) => {
  const u = String(url)
  siteReqs.push({ url: u, headers: Object.fromEntries(new Headers(init.headers || {})), body: init.body == null ? null : String(init.body) })
  const ok = (body) => ({ ok: true, status: 200, json: async () => body })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-11-06T21:00:00Z', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla  Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}

const said = []
// One fake chain and KyberSwap per chain, each behind its own server: every request either is sent is on its record.
const wBase = world('base', { token: A }), wRh = world('robinhood', { token: R })
const app = createStocksWeb({ listLocks: false, listingHold: { enabled: false }, roots: { base: baseRoot, robinhood: rhRoot }, fetchImpl: lists, now: () => NOW, log: (m) => said.push(String(m)), analytics: { dir: process.env.STP_ANALYTICS_DIR, interfaces: () => ({}) }, agentTestDir: process.env.STP_AGENT_TEST_DIR, exam: { url: null }, x402Module: null, simulate: { fetchImpl: wBase.fetchImpl }, b20: { enabled: false } })
const appRh = createStocksWeb({ listLocks: false, listingHold: { enabled: false }, roots: { base: baseRoot, robinhood: rhRoot }, fetchImpl: lists, now: () => NOW, log: (m) => said.push(String(m)), analytics: { dir: process.env.STP_ANALYTICS_DIR, interfaces: () => ({}) }, agentTestDir: process.env.STP_AGENT_TEST_DIR, exam: { url: null }, x402Module: null, simulate: { fetchImpl: wRh.fetchImpl }, b20: { enabled: false } })
const { port } = await app.start(0, '127.0.0.1')
const { port: portRh } = await appRh.start(0, '127.0.0.1')
// The nodes' hosts, as the run without a wallet reads them: where a wallet may go besides KyberSwap's builder.
const nodeHosts = new Set()
let stopped = false
const stopAll = async () => { if (stopped) return; stopped = true; await app.stop(); await appRh.stop() }
let n = 10
const ip = () => ({ 'x-real-ip': `198.51.100.${n++}`, 'user-agent': 'privacy-test-agent/1.0' })
const post = async (p, route, body) => (await fetch(`http://127.0.0.1:${p}/stocks/api/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', ...ip() }, body: JSON.stringify(body) })).json()
const mcp = async (p, name, args) => (await (await fetch(`http://127.0.0.1:${p}/stocks/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...ip() }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json())

// Every address a set of requests carries: a bare 0x and 40 hex, or a 32-byte word of calldata holding one (24 zero hex,
// then an address that is not itself a small number). The same reading as apps/stocks-simulate.test.mjs.
const addressesIn = (reqs) => {
  const out = new Set()
  const text = JSON.stringify(reqs).toLowerCase()
  for (const m of text.matchAll(/0x([0-9a-f]+)/g)) {
    const h = m[1]
    if (h.length === 40) { out.add(h); continue }
    const body = h.length % 64 === 8 ? h.slice(8) : h.length % 64 === 0 ? h : null
    if (body) for (let k = 0; k + 64 <= body.length; k += 64) { const w = body.slice(k, k + 64); if (/^0{24}/.test(w) && !/^0{12}/.test(w.slice(24))) out.add(w.slice(24)) }
  }
  // The test's own wallet in any form at all (inside a longer hex run, a word whose address starts with zeros, any case
  // or none of the 0x): the reading above keeps only what looks like an address, this keeps the wallet whatever it is in.
  if (text.includes(hex)) out.add(hex)
  return out
}
// The contracts a module names as an exported constant, and the two tokens: never every literal in the source, so a
// wallet hard-coded as a fallback inside a function cannot allowlist itself.
const known = new Set([A.slice(2), R.slice(2)])
const named = (v, d = 0) => { if (d > 6 || v == null) return; if (typeof v === 'string') { if (/^0x[0-9a-fA-F]{40}$/.test(v)) known.add(v.slice(2).toLowerCase()); return } if (typeof v === 'object') for (const x of Object.values(v)) named(x, d + 1) }
for (const f of ['./simulate/fake-world.mjs', './simulate/quote-aerodrome.mjs', './simulate/quote-uniswap.mjs', './simulate/quote-kyberswap.mjs', './stocks-simulate.mjs', '../scripts/stocks/onchain-pools.mjs']) for (const [k, v] of Object.entries(await import(f))) if (k !== 'W') named(v)

try {
  console.log('without a wallet, no address leaves this server')
  {
    // siteReqs is kept from the start: the lists the servers read on starting are on it too.
    wBase.requests.length = 0; wRh.requests.length = 0
    const hs = await post(port, 'simulate', { chain: 'base', token: A, usd: 25 })
    const ms = await mcp(port, 'simulate_buy', { chain: 'base', token: A, usd: 25 })
    const hc = await post(port, 'check_before_buy', { chain: 'base', token: A, usd: 25 })
    const mc = await mcp(port, 'check_before_buy', { chain: 'base', token: A, usd: 25 })
    const rs = await mcp(portRh, 'simulate_buy', { chain: 'robinhood', token: R, usd: 25 })
    const rc = await mcp(portRh, 'check_before_buy', { chain: 'robinhood', token: R, usd: 25 })
    check('simulate_buy and check_before_buy answered, over HTTP and MCP, on both chains, with no dry run', hs.outcome === 'quoted' && hs.simulation == null && !ms.result?.isError && !hc.error && !mc.result?.isError && !rs.result?.isError && !rc.result?.isError, JSON.stringify([hs.outcome, hc.error, ms.result?.isError, mc.result?.isError, rs.result?.isError, rc.result?.isError]))
    const agg = [...wBase.requests, ...wRh.requests].filter((q) => q.kind === 'aggregator')
    check('...KyberSwap was asked (so this reading has something to read), and never to build a swap', agg.length > 0 && wRh.requests.some((q) => q.kind === 'aggregator') && !agg.some((q) => q.path.endsWith('/route/build')), agg.map((q) => q.path).join(' '))
    const strayAgg = [...addressesIn(agg)].filter((a) => !known.has(a))
    check('...nothing sent to KyberSwap names an address but the token, the stable and the contracts the code names: in the URL, its query, a header or the body', strayAgg.length === 0, strayAgg.length + ' stray')
    // The node was read on both chains: "nothing sent to a node" never passes on no reads at all.
    const rpcOf = (wd) => wd.requests.filter((q) => q.kind === 'rpc')
    check('...the node was read on both chains (so the next check reads real requests)', rpcOf(wBase).length > 0 && rpcOf(wRh).length > 0, rpcOf(wBase).length + ' / ' + rpcOf(wRh).length)
    for (const q of [...rpcOf(wBase), ...rpcOf(wRh)]) nodeHosts.add(q.host)
    const all = [...wBase.requests, ...wRh.requests]
    const stray = [...addressesIn(all)].filter((a) => !known.has(a))
    check('...nor anything sent to a node', stray.length === 0, stray.length + ' stray')
    // The server's own fetch: every URL it asked, the ones this test answers and any other, read the same way.
    const straySite = [...addressesIn(siteReqs)].filter((a) => !known.has(a))
    check('...nor anything the server fetched from any other host, answered here or not', siteReqs.length > 0 && straySite.length === 0, straySite.length + ' stray in ' + siteReqs.length + ' requests')
  }

  console.log('with a wallet, the full address is kept nowhere')
  {
    wBase.requests.length = 0; wRh.requests.length = 0; siteReqs.length = 0
    said.length = 0
    const printedFrom = printed.length
    const mixed = '0x' + W.slice(2).toUpperCase() // the same wallet as a caller may write it
    const hs = await post(port, 'simulate', { chain: 'base', token: A, usd: 25, wallet: W })
    const ms = await mcp(port, 'simulate_buy', { chain: 'base', token: A, usd: 25, wallet: mixed })
    const hc = await post(port, 'check_before_buy', { chain: 'base', token: A, usd: 25, wallet: W })
    const mc = await mcp(port, 'check_before_buy', { chain: 'base', token: A, usd: 25, wallet: W })
    const rs = await mcp(portRh, 'simulate_buy', { chain: 'robinhood', token: R, usd: 25, wallet: W })
    const rc = await post(portRh, 'check_before_buy', { chain: 'robinhood', token: R, usd: 25, wallet: mixed })
    check('the dry run ran for the wallet on both chains (so the wallet was really used)', hs.simulation?.result === 'would_succeed' && ms.result?.structuredContent?.simulation?.wallet === '0x' + hex && rs.result?.structuredContent?.simulation != null && !hc.error && !mc.result?.isError && !rc.error, JSON.stringify([hs.simulation?.result, rs.result?.structuredContent?.simulation?.result]))
    check('...KyberSwap\'s swap builder was sent it, as the tool says (the reading below can see a wallet)', wRh.requests.some((q) => q.kind === 'aggregator' && q.path.endsWith('/route/build') && JSON.stringify(q).toLowerCase().includes(hex)))
    const carrying = [...wBase.requests, ...wRh.requests].filter((q) => JSON.stringify(q).toLowerCase().includes(hex))
    const elsewhere = carrying.filter((q) => !((q.kind === 'aggregator' && q.path.endsWith('/route/build')) || (q.kind === 'rpc' && nodeHosts.has(q.host))))
    check('...and only it and the chain\'s nodes: no other request the simulator sent carries the wallet', nodeHosts.size > 0 && carrying.length > 0 && elsewhere.length === 0, elsewhere.map((q) => q.kind + ' ' + (q.host || q.path)).join(' '))
    const offHosts = siteReqs.filter((q) => JSON.stringify(q).toLowerCase().includes(hex)).map((q) => new URL(q.url).hostname)
    check('...and no other host the server fetched from was sent it', offHosts.length === 0, offHosts.join(' '))
    await new Promise((r) => setTimeout(r, 100))
    await stopAll()
    // The whole root: every STP_*_DIR and the limits file (under w/), and the chain roots the server reads and may write.
    const inRoot = fs.readdirSync(root, { recursive: true }).map((f) => path.join(root, String(f))).filter((f) => { try { return fs.statSync(f).isFile() } catch (_) { return false } })
    // Outside it: files new or changed in the working folder, and everything under a temp-folder entry that is new.
    const changedCwd = [...listAll(process.cwd())].filter(([f, sig]) => cwdBefore.get(f) !== sig).map(([f]) => f)
    const newTmp = fs.readdirSync(os.tmpdir()).filter((n) => !tmpBefore.has(n) && path.join(os.tmpdir(), n) !== path.resolve(root))
    const changedTmp = newTmp.flatMap((n) => { const p = path.join(os.tmpdir(), n); try { return fs.statSync(p).isDirectory() ? [...listAll(p).keys()] : [p] } catch (_) { return [] } })
    const changed = [...changedCwd, ...changedTmp]
    const files = [...inRoot, ...changed]
    const readSmall = (f) => { try { const st = fs.statSync(f); return st.size > 20e6 ? '' : fs.readFileSync(f).toString('latin1').toLowerCase() } catch (_) { return '' } }
    const text = files.map(readSmall)
    check('the sweep reads the chain roots and the written directories, and looked at the working and temp folders', inRoot.some((f) => f.startsWith(baseRoot)) && inRoot.some((f) => f.startsWith(writes)) && cwdBefore.size > 0 && tmpBefore.size > 0, inRoot.length + ' in root, ' + changed.length + ' new or changed outside')
    const analytics = files.map((f, i) => [f, text[i]]).filter(([f]) => f.startsWith(process.env.STP_ANALYTICS_DIR))
    check('the server wrote its rows (so the sweep reads real files): the analytics hold both tools', analytics.some(([, t]) => t.includes('simulate_buy')) && analytics.some(([, t]) => t.includes('check_before_buy')), files.length + ' files')
    // The wallet in any spelling a file could hold it: lower case (the text is lowered), and the four-character tail
    // the scan statistics keep is not the wallet (21.12), so only the whole address counts.
    const holding = files.filter((f, i) => text[i].includes(hex)).map((f) => path.basename(f))
    check('no file the server wrote, in any directory it is set to write to, holds the wallet', holding.length === 0, holding.join(' '))
    // A new temp-folder file holding this test's own wallet is this run's leak: removed, so a red run leaves nothing.
    for (const f of changedTmp) { try { if (readSmall(f).includes(hex)) fs.rmSync(f, { force: true }) } catch (_) {} }
    check('no line the server logged holds the wallet', !said.join('\n').toLowerCase().includes(hex), said.filter((l) => l.toLowerCase().includes(hex)).length + ' lines')
    check('...nor anything the process printed to stdout or stderr', !printed.slice(printedFrom).join('').toLowerCase().includes(hex))
  }
} finally {
  await stopAll()
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
