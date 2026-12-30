// scripts/stocks/impostor-buyers.test.mjs: who bought the fake (scripts/stocks/impostor-buyers.mjs), against a fake chain
// that answers eth_blockNumber, eth_getLogs, Multicall3 eth_call, receipts, transactions, blocks and eth_getCode the way
// a node does. Pins:
//   - a buy is a pool sending the look-alike out AND being paid in the same transaction; a sell, a plain transfer and a
//     liquidity withdrawal are not; a router that passes the token on is never the buyer, the wallet it hands it to is;
//   - the deployer's own buys are left out; WETH and native ETH (Uniswap v4) are priced at the run's ETH price;
//   - incremental: each run reads only the blocks after the cursor, and counts never double; a run cut by its budget
//     ends where a whole run would;
//   - a node that fails leaves the counts and the cursor as the last good run left them; the next node is tried first;
//   - NO ADDRESS of a buyer, a router, a pool or the deployer in the published file, nor in the journal summary;
//   - the buyers' addresses kept privately (owner, 09.12): one ledger line per purchase, beside the state only, 0600,
//     written before the window is committed, never twice for a window committed once.
//
// All addresses and amounts here are synthetic. Run: node scripts/stocks/impostor-buyers.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  runBuyers, publicFile, readState, noProgressAlarm, LEDGER_FILE, appendLedger, ledgerKey, ledgerKeys, LEDGER_ALERT_BYTES, senderCalls, SENDERS_MIN, STALE_ALARM_MS, writePublic, buyIn, transferOf, rpcUrls, firstCodeBlock, keyed, stateDirProblem, redact, readListed, writeState, CO_LIST_READERS, rpcClient, RATE_LIMIT_WAITS_MS, RATE_LIMIT_REST_MS, logsSpanOf, BUYS_CHAINS, BASE_LOGS_DRPC,
  TRANSFER, CONFIRMATIONS, STATE_FILE, PUBLIC_FILE, RUN_BUDGET, V4_SWAP, POOL_SEL, STATE_ROOT, ABSENT_PRUNE_MS, CREATORS_FILE, readCreators,
} from './impostor-buyers.mjs'
import { ensureHonest, noteTrade, honestOf, excludedWhy, salesIn, kinFrom, addKin, ROUND_TRIP_S, BOT_TRADES } from './impostor-honest.mjs'
import { MULTICALL3, SEL, V2_FACTORIES, decodeAggregate3Calldata, encodeAggregate3Result } from './onchain-pools.mjs'
import { sqrtX96For } from './test-fake-chain.mjs'
import { runProgram } from './test-fake-evm.mjs'
import { V4_POOL_MANAGERS } from '../../apps/simulate/quote-kyberswap.mjs'
import { CHAINS } from './stock-peg.mjs'
import { CO_ISSUERS, coListFreshS } from '../../evm/core/stocks/issuers.mjs'
import { createCoLists, CO_READERS } from '../../apps/stocks-co-issuers.mjs'
import { tempDir } from '../lib/test-tmp.mjs' // removed on exit, red or green (scripts/run-tests.mjs fails a leftover)

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}

const A = (b) => '0x' + b.repeat(20)
const FAKE = A('fa'), FAKE2 = A('fb')
const DEP = A('de'), B1 = A('b1'), B2 = A('b2'), B3 = A('b3'), W = A('77'), LP = A('1c'), ROUTER = A('2b'), TAXW = A('7a')
const POOL = A('1a'), POOL_W = A('1b'), PLANT = A('9a'), B4 = A('b4')
const UNI = '0x33128a8fc17869897dce68ed026d694621f6fdfd', AERO = '0x9cb220581b91b0c83223012fe69688b92ad07a76'
const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', WETH = '0x4200000000000000000000000000000000000006'
const ETH_FACTORY = '0x33128a8fc17869897dce68ed026d694621f6fdfd', ETH_POOL = A('e7')
const PM = V4_POOL_MANAGERS.base
const PRIVATE = [DEP, B1, B2, B3, B4, W, LP, ROUTER, TAXW, POOL, POOL_W, PLANT]
const ETH_USD = 3000
const T0 = 1_800_000_000 // block 0's time; a block every 2 s

const w = (n) => BigInt.asUintN(256, BigInt(n)).toString(16).padStart(64, '0')
const a32 = (a) => a.toLowerCase().replace(/^0x/, '').padStart(64, '0')
const topic = (a) => '0x' + a32(a)
const txh = (n) => '0x' + n.toString(16).padStart(64, '0')

/** A fake Base node. `txs` hold the transfers of each transaction; logs, receipts and blocks are derived from them. */
function fakeNode ({ head = 2000, created = { [FAKE]: 1000, [FAKE2]: 1000 }, maxSpan = Infinity, withTimestamps = true } = {}) {
  const node = { burns: new Set(), head, txs: [], down: new Set(), calls: [], getLogsRanges: [], logAddrs: new Set(), maxSpan, created, withTimestamps }
  const table = new Map()
  const set = (to, data, ret) => table.set(to.toLowerCase() + ':' + data.toLowerCase(), '0x' + ret)
  const pair = (pool, t0, t1) => { set(pool, '0x' + SEL.token0, a32(t0)); set(pool, '0x' + SEL.token1, a32(t1)) }
  pair(POOL, FAKE, USDC); pair(POOL_W, WETH, FAKE)
  // Each pool names its factory, and the factory returns it: Uniswap v3 by fee, Aerodrome CL by tick spacing.
  set(POOL, '0x' + POOL_SEL.factory, a32(UNI)); set(POOL, '0x' + POOL_SEL.fee, w(3000))
  set(UNI, '0x' + SEL.getPoolByFee + a32(FAKE) + a32(USDC) + w(3000), a32(POOL))
  set(POOL_W, '0x' + POOL_SEL.factory, a32(AERO)); set(POOL_W, '0x' + POOL_SEL.tickSpacing, w(100))
  set(AERO, '0x' + SEL.getPoolBySpacing + a32(WETH) + a32(FAKE) + w(100), a32(POOL_W))
  // A planted "pool": it answers token0/token1 and names the real factory, which does not return it.
  pair(PLANT, FAKE, USDC); set(PLANT, '0x' + POOL_SEL.factory, a32(UNI)); set(PLANT, '0x' + POOL_SEL.fee, w(3000))
  node.set = set
  set(USDC, '0x' + SEL.decimals, w(6)); set(WETH, '0x' + SEL.decimals, w(18))
  set('0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca', '0x' + SEL.decimals, w(6)); set('0x50c5725949a6f0c72e6c4a641f24049a917db0cb', '0x' + SEL.decimals, w(18))
  set(ETH_FACTORY, '0x' + SEL.getPoolByFee + a32(WETH) + a32(USDC) + w(500), a32(ETH_POOL))
  set(USDC, '0x' + SEL.balanceOf + a32(ETH_POOL), w(5_000_000n * 10n ** 6n))
  set(ETH_POOL, '0x' + SEL.slot0, w(sqrtX96For(ETH_USD, 18, 6)) + w(0).repeat(6))
  set(ETH_POOL, '0x' + SEL.token0, a32(WETH))
  /** A transaction: [asset, from, to, raw] moves; `value` native wei; `from` the sender; `status` 1 or 0. */
  node.tx = (block, from, moves, { value = 0n, status = 1, swaps = 0 } = {}) => { const n = node.txs.length + 1; node.txs.push({ hash: txh(n), block, from, moves, value, status, swaps }); return txh(n) }
  const swapLog = (t, i) => ({ address: PM, topics: [V4_SWAP, '0x' + 'ab'.repeat(32), topic(ROUTER)], data: '0x', blockNumber: '0x' + t.block.toString(16), transactionHash: t.hash, logIndex: '0x' + (100 + i).toString(16), removed: false })
  const logOf = (t, m, i) => ({ address: m[0], topics: [TRANSFER, topic(m[1]), topic(m[2])], data: '0x' + w(m[3]), blockNumber: '0x' + t.block.toString(16), transactionHash: t.hash, logIndex: '0x' + i.toString(16), removed: false, ...(node.withTimestamps ? { blockTimestamp: '0x' + (T0 + t.block * 2).toString(16) } : {}) })
  node.fetch = async (url, init) => {
    const req = JSON.parse(init.body)
    node.calls.push({ url, method: req.method })
    if (node.down.has(url) || node.down.has('*')) return { ok: false, status: 503, json: async () => ({}) }
    const reply = (result) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: req.id, result }) })
    const error = (message) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: req.id, error: { code: -32000, message } }) })
    const p = req.params
    switch (req.method) {
      case 'eth_blockNumber': return reply('0x' + node.head.toString(16))
      case 'eth_getLogs': {
        const f = p[0], from = parseInt(f.fromBlock, 16), to = parseInt(f.toBlock, 16)
        if (/mainnet\.base\.org/.test(url)) return error('eth_getLogs is not available on this node')
        if (to - from + 1 > node.maxSpan) return error('block range too large')
        node.getLogsRanges.push([from, to])
        const addrs = new Set([].concat(f.address).map((x) => x.toLowerCase()))
        for (const a of addrs) node.logAddrs.add(a)
        const out = []
        for (const t of node.txs) {
          if (t.block < from || t.block > to || t.block > node.head || t.status !== 1) continue
          t.moves.forEach((m, i) => { if (addrs.has(m[0]) && (!f.topics || f.topics[0] === TRANSFER)) out.push(logOf(t, m, i)) })
        }
        return reply(out)
      }
      case 'eth_call': {
        const [{ to, data }] = p
        // The gas-limited read of the senders (text-batch.mjs) runs in a small EVM.
        if (!to) {
          if (node.programs === false) return error('contract creation is not supported')
          const said = (a) => (gas, d) => { const r = table.get(a + ':' + d.toLowerCase()); return node.burns.has(a) ? { ok: false, data: '0x', used: gas } : { ok: Boolean(r), data: r ?? '0x', used: 3_000 } }
          try { return reply(runProgram(data, 50_000_000, { get: said })) } catch (e) { return error(e.message) }
        }
        if (to.toLowerCase() !== MULTICALL3) return reply('0x')
        if (decodeAggregate3Calldata(data).some((c) => node.burns.has(c.to.toLowerCase()))) return error('out of gas')
        return reply(encodeAggregate3Result(decodeAggregate3Calldata(data).map((c) => { const r = table.get(c.to.toLowerCase() + ':' + c.data.toLowerCase()); return r ? { success: true, data: r } : { success: false, data: '0x' } })))
      }
      case 'eth_getTransactionReceipt': {
        const t = node.txs.find((x) => x.hash === p[0])
        return reply(t ? { transactionHash: t.hash, from: t.from, status: t.status === 1 ? '0x1' : '0x0', logs: t.status === 1 ? [...t.moves.map((m, i) => logOf(t, m, i)), ...Array.from({ length: t.swaps }, (_, i) => swapLog(t, i))] : [] } : null)
      }
      case 'eth_getTransactionByHash': {
        const t = node.txs.find((x) => x.hash === p[0])
        return reply(t ? { hash: t.hash, from: t.from, value: '0x' + t.value.toString(16) } : null)
      }
      case 'eth_getBlockByNumber': { const n = parseInt(p[0], 16); return reply({ number: p[0], timestamp: '0x' + (T0 + n * 2).toString(16) }) }
      case 'eth_getCode': { const n = parseInt(p[1], 16); const c = node.created[p[0].toLowerCase()]; return reply(c != null && n >= c ? '0x6080' : '0x') }
      default: return error('no such method')
    }
  }
  return node
}

const USDC_ = (x) => BigInt(Math.round(x * 1e6))
const ETH_ = (x) => BigInt(Math.round(x * 1e6)) * 10n ** 12n
const TOK = (x) => BigInt(x) * 10n ** 18n
const list = [{ address: FAKE, deployer: DEP }, { address: FAKE2, deployer: null }]
const tmpdir = () => tempDir('stp-buyers-')
const noSleep = async () => {}
const run = (node, dir, extra = {}) => { const state = readState(dir, 'base'); return runBuyers({ chain: 'base', dir, list, state, fetchImpl: node.fetch, env: {}, sleep: noSleep, paceMs: 0, now: () => Date.parse('2026-12-08T12:00:00Z'), ...extra }).then((s) => ({ s, state })) }

{
  const dir = tmpdir()
  const node = fakeNode()
  let receiptCalls = 0
  const fetchImpl = (url, opts) => {
    const { method } = JSON.parse(opts.body)
    if (method !== 'eth_getBlockReceipts') return node.fetch(url, opts)
    receiptCalls++
    return { ok: true, json: async () => ({ result: [{ blockNumber: '0x3e8', status: '0x1', contractAddress: FAKE, from: DEP }] }) }
  }
  const extra = { fetchImpl, list: [{ address: FAKE }, { address: FAKE2 }] }
  await run(node, dir, extra)
  const creators = readCreators(dir, 'base')
  check('Base finds direct creation before the mint scan and only attributes the matching receipt', creators[FAKE]?.creator === DEP && creators[FAKE]?.how === 'creation' && !creators[FAKE2])
  await run(node, dir, extra)
  check('Base reads one receipt block for both contracts and remembers a completed check', receiptCalls === 1)
}

/** The story: every kind of move, buys and not. */
function story (node) {
  const tx = {}
  tx.buy = node.tx(1100, B1, [[USDC, B1, POOL, USDC_(100)], [FAKE, POOL, B1, TOK(1000)]])
  tx.hop = node.tx(1200, B2, [[USDC, B2, ROUTER, USDC_(50)], [USDC, ROUTER, POOL, USDC_(50)], [FAKE, POOL, ROUTER, TOK(500)], [FAKE, ROUTER, B2, TOK(500)]])
  tx.sell = node.tx(1300, B1, [[FAKE, B1, POOL, TOK(200)], [USDC, POOL, B1, USDC_(20)]])
  tx.transfer = node.tx(1400, B1, [[FAKE, B1, W, TOK(100)]])
  // ---- run 1 ends at 1450 (head 1514)
  tx.deployer = node.tx(1500, DEP, [[USDC, DEP, POOL, USDC_(10)], [FAKE, POOL, DEP, TOK(10)]])
  tx.deployerViaOther = node.tx(1550, DEP, [[USDC, DEP, POOL, USDC_(7)], [FAKE, POOL, W, TOK(7)]])
  tx.withdraw = node.tx(1600, LP, [[FAKE, POOL, LP, TOK(300)], [USDC, POOL, LP, USDC_(30)]])
  tx.weth = node.tx(1700, B1, [[WETH, B1, POOL_W, ETH_(0.01)], [FAKE, POOL_W, B1, TOK(40)]])
  tx.v4 = node.tx(1800, B3, [[FAKE, PM, B3, TOK(60)]], { value: ETH_(0.02), swaps: 1 })
  // Two v4 swaps in one transaction: what the PoolManager took in cannot be split between them. Left out.
  tx.v4two = node.tx(1820, B4, [[FAKE, PM, B4, TOK(60)]], { value: ETH_(0.5), swaps: 2 })
  // A contract that only claims to be a pool: never one.
  tx.planted = node.tx(1840, B4, [[USDC, B4, PLANT, USDC_(500)], [FAKE, PLANT, B4, TOK(500)]])
  tx.v4withdraw = node.tx(1850, LP, [[FAKE, PM, LP, TOK(60)]])
  tx.tax = node.tx(1900, B2, [[USDC, B2, POOL, USDC_(5)], [FAKE, POOL, B2, TOK(95)], [FAKE, POOL, TAXW, TOK(5)]])
  tx.reverted = node.tx(1910, B3, [[USDC, B3, POOL, USDC_(999)], [FAKE, POOL, B3, TOK(999)]], { status: 0 })
  return tx
}
// What the whole story counts: B1 (direct, WETH), B2 (router hop, taxed buy), B3 (v4 native).
const WHOLE = { buyers: 3, buys: 5, usd: 100 + 50 + 30 + 60 + 5 }

console.log('the parts')
{
  const urls = rpcUrls('base', {})
  check('Base logs are asked of a node that serves them first; the public node is for calls', urls.logs[0] === BASE_LOGS_DRPC && !urls.logs.includes('https://mainnet.base.org') && urls.calls[0] === 'https://mainnet.base.org' && urls.calls.length >= 2)
  check('a host\'s own nodes go first', rpcUrls('base', { STP_LOGS_RPC_BASE: 'https://logs.example', STP_RPC_BASE: 'https://calls.example' }).logs[0] === 'https://logs.example' && rpcUrls('base', { STP_RPC_BASE: 'https://calls.example' }).calls[0] === 'https://calls.example')
  check('a Transfer log of a listed token, read', transferOf({ address: FAKE, topics: [TRANSFER, topic(POOL), topic(B1)], data: '0x' + w(5), blockNumber: '0x10', transactionHash: txh(1) }, new Set([FAKE]))?.to === B1)
  check('...a removed log, another token or another event, not', transferOf({ address: FAKE, removed: true, topics: [TRANSFER, topic(POOL), topic(B1)], data: '0x' + w(5), blockNumber: '0x10', transactionHash: txh(1) }, new Set([FAKE])) === null
    && transferOf({ address: W, topics: [TRANSFER, topic(POOL), topic(B1)], data: '0x' + w(5), blockNumber: '0x10', transactionHash: txh(1) }, new Set([FAKE])) === null
    && transferOf({ address: FAKE, topics: ['0x' + '11'.repeat(32), topic(POOL), topic(B1)], data: '0x' + w(5), blockNumber: '0x10', transactionHash: txh(1) }, new Set([FAKE])) === null)
  const r = (moves, from = B1, swaps = 0) => ({ from, logs: [...moves.map((m) => ({ address: m[0], topics: [TRANSFER, topic(m[1]), topic(m[2])], data: '0x' + w(m[3]) })), ...Array.from({ length: swaps }, () => ({ address: PM, topics: [V4_SWAP, '0x' + 'ab'.repeat(32), topic(ROUTER)], data: '0x' }))] })
  const poolOf = (a) => (a === POOL ? { kind: 'pair', other: USDC } : a === PM ? { kind: 'v4' } : null)
  const args = { token: FAKE, poolOf, pm: PM, quotes: [USDC, WETH], txValue: async () => 0n }
  const hop = await buyIn({ ...args, receipt: r([[USDC, ROUTER, POOL, 50n], [FAKE, POOL, ROUTER, 500n], [FAKE, ROUTER, B2, 500n]], B2) })
  check('a router hop: the wallet the router hands it to is the buyer', hop?.buyer === B2 && hop.paid[0].raw === 50n)
  check('a sell is not a buy', await buyIn({ ...args, receipt: r([[FAKE, B1, POOL, 200n], [USDC, POOL, B1, 20n]]) }) === null)
  check('a withdrawal (the pool pays out both sides) is not a buy', await buyIn({ ...args, receipt: r([[FAKE, POOL, LP, 300n], [USDC, POOL, LP, 30n]]) }) === null)
  check('a pool-to-pool move has no buyer', await buyIn({ ...args, poolOf: (a) => (a === POOL || a === POOL_W ? { kind: 'pair', other: USDC } : null), receipt: r([[USDC, B1, POOL, 5n], [FAKE, POOL, POOL_W, 5n]]) }) === null)
  check('a v4 buy in native ETH is priced from the transaction\'s value', (await buyIn({ ...args, txValue: async () => 7n, receipt: r([[FAKE, PM, B3, 60n]], B3, 1) }))?.native === 7n)
  check('...but only with exactly one PoolManager swap in the transaction', (await buyIn({ ...args, txValue: async () => 7n, receipt: r([[FAKE, PM, B3, 60n]], B3, 2) }))?.ambiguous === true && (await buyIn({ ...args, txValue: async () => 7n, receipt: r([[FAKE, PM, B3, 60n]], B3, 0) }))?.ambiguous === true)
  check('a node URL in an error is never repeated', redact('fetch failed: Failed to parse URL from https://key.example/v2/SECRET?x=1 (x)') === 'fetch failed: Failed to parse URL from <node> (x)')
  check('the private state may not sit in the data root the site reads', stateDirProblem('/var/lib/pos/base/stock-peg/x', '/var/lib/pos/base/stock-peg') && stateDirProblem('/var/lib/pos/base', '/var/lib/pos/base/stock-peg') && stateDirProblem(STATE_ROOT + '/base', '/var/lib/pos/base/stock-peg') === null)
  check('...and a v4 take with no payment is not a buy', await buyIn({ ...args, receipt: r([[FAKE, PM, LP, 60n]], LP) }) === null)
  const n = fakeNode()
  check('a contract\'s first block, bisected from its code', await firstCodeBlock(async (m, p) => (await (await n.fetch('x', { body: JSON.stringify({ id: 1, method: m, params: p }) })).json()).result, FAKE, 0, 2000) === 1000)
}

console.log('a whole run: buy, sell, transfer, router hop, deployer, WETH, v4, tax')
let wholeFile
{
  const node = fakeNode({ head: 2000 + CONFIRMATIONS })
  story(node)
  const dir = tmpdir()
  const { s, state } = await run(node, dir)
  const f = publicFile({ chain: 'base', chainId: 8453, state, list })
  wholeFile = f
  const it = f.items[FAKE]
  check('no error, and the run read to its block', !s.error && state.scanned_target === 2000, JSON.stringify(s))
  check('3 distinct wallets bought it, 5 buys', it.buyers === WHOLE.buyers && it.buys === WHOLE.buys, JSON.stringify(it))
  check('dollars: USDC at $1, WETH and native ETH at the run\'s ETH price', Math.abs(it.usd_spent - WHOLE.usd) < 0.02, String(it.usd_spent))
  check('the deployer\'s own buys are left out (as buyer, and as the sender of a buy for another wallet)', state.tokens[FAKE].deployer_buys === 2 && s.deployer_buys === 2)
  check('a contract the factory does not return is never a pool: its "buys" count nothing', !(PLANT in state.tokens[FAKE].pools) && POOL in state.tokens[FAKE].pools && POOL_W in state.tokens[FAKE].pools)
  check('a transaction with two v4 swaps is left out, and counted as ambiguous', state.tokens[FAKE].v4_ambiguous === 1 && s.v4_ambiguous === 1)
  check('first and last buy are block times, kept in the private state', state.tokens[FAKE].first_buy_at === new Date((T0 + 1100 * 2) * 1000).toISOString() && state.tokens[FAKE].last_buy_at === new Date((T0 + 1900 * 2) * 1000).toISOString())
  check('...published under a few wallets: no time at all', it.buyers < 5 && it.first_buy_at === null && it.last_buy_at === null)
  // A state from before the second count, read again: a v4 buy (its PoolManager never a key of the pools) and every
  // other old buy stay counted once (outside review, 11.12).
  {
    const old = JSON.parse(JSON.stringify(state)); delete old.honest_schema
    writeState(dir, old)
    const ledgerN = () => { try { return fs.readFileSync(path.join(dir, LEDGER_FILE), 'utf8').split(String.fromCharCode(10)).filter(Boolean).length } catch (_) { return -1 } }
    const n0 = ledgerN()
    const again = await run(node, dir)
    const t2 = again.state.tokens[FAKE], g = publicFile({ chain: 'base', chainId: 8453, state: again.state, list }).items[FAKE]
    check('an old state read again: the v4 buy and every other counted once, the ledger as it was', again.s.reread >= 1 && t2.rescan_to == null && g.buys === WHOLE.buys && g.buyers === WHOLE.buyers && Math.abs(g.usd_spent - WHOLE.usd) < 0.02 && t2.deployer_buys === 2 && t2.v4_ambiguous === 1 && ledgerN() === n0, JSON.stringify({ g, s: again.s, dep: t2.deployer_buys, amb: t2.v4_ambiguous, n0, n: ledgerN() }))
  }
  const many = publicFile({ chain: 'base', state: { ...state, tokens: { ...state.tokens, [FAKE]: { ...state.tokens[FAKE], buyers_over_cap: 5 } } }, list }).items[FAKE]
  check('...from a few on, the UTC days only', many.first_buy_at === new Date((T0 + 1100 * 2) * 1000).toISOString().slice(0, 10) && many.last_buy_at === new Date((T0 + 1900 * 2) * 1000).toISOString().slice(0, 10))
  check('a reverted transaction counts nothing (its $999 is not in the dollars)', it.usd_spent < 999)
  check('the whole history is read: complete', it.complete === true && it.pools === 2, JSON.stringify(it))
  check('a look-alike with no pool and no buy is not in the file', !(FAKE2 in f.items))
  check('the chain\'s totals: distinct wallets across look-alikes', f.totals.buyers === 3 && f.totals.buys === 5 && f.totals.lookalikes_bought === 1 && Math.abs(f.totals.usd_spent - WHOLE.usd) < 0.02)
  check('logs are never read before the contract\'s first block', node.getLogsRanges.every(([from]) => from >= 1000) && state.tokens[FAKE].start === 1000)
  const st = fs.statSync(path.join(dir, STATE_FILE))
  check('the private state is written for its owner only', process.platform === 'win32' || (st.mode & 0o077) === 0, (st.mode & 0o777).toString(8))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('a token an issuer lists is not a look-alike: not read, and its state goes')
{
  const node = fakeNode({ head: 2000 + CONFIRMATIONS })
  story(node)
  const dir = tmpdir()
  const first = await run(node, dir)
  check('(before: the look-alike was read and has buyers)', first.state.tokens[FAKE].buyers.length > 0)
  writeState(dir, first.state)
  // The issuer (or a co-issuer: Ondo on Robinhood Chain) lists it since the look-alike list was built.
  node.logAddrs.clear()
  const { s, state } = await run(node, dir, { listed: new Set([FAKE]) })
  check('a listed token is not read: no log is asked for it, the other look-alike still is', !node.logAddrs.has(FAKE) && s.listed_dropped === 1 && s.tracked === list.length - 1, JSON.stringify(s))
  check('...its counts, cursor and hashed buyers leave the private state', !(FAKE in state.tokens) && !JSON.stringify(state).includes(first.state.tokens[FAKE].buyers[0]))
  check('...and it is in no published file, even with the list still naming it', !(FAKE in publicFile({ chain: 'base', state, list }).items))
  fs.rmSync(dir, { recursive: true, force: true })
  const rec = (a) => [{ address: a }]
  const reader = (records) => async () => records
  const got = await readListed('robinhood', { primary: reader(rec(FAKE.toUpperCase().replace('0X', '0x'))), chainId: 1, coIssuers: ['ondo'], readers: { ondo: reader(rec(FAKE2)) } }).catch(() => new Set())
  check("the issuer's list and each co-issuer list of the chain are read", got.has(FAKE) && got.has(FAKE2) && got.size === 2)
  const refused = async (o) => { try { await readListed('robinhood', { chainId: 1, coIssuers: ['ondo'], ...o }); return false } catch (_) { return true } }
  check('a co-issuer list that fails, or comes back empty, refuses the run', await refused({ primary: reader(rec(FAKE)), readers: { ondo: async () => { throw new Error('down') } } }) && await refused({ primary: reader(rec(FAKE)), readers: { ondo: reader([]) } }))
  check("...and so does the issuer's own", await refused({ primary: reader([]), readers: { ondo: reader(rec(FAKE2)) } }) && await refused({ primary: null, readers: {} }))
  check("every chain has its issuer list reader; Robinhood Chain reads Ondo's too", ['base', 'robinhood'].every((c) => typeof CHAINS[c].read === 'function') && CO_ISSUERS.robinhood.every((i) => typeof CO_LIST_READERS[i] === 'function'))
}

console.log("the co-issuer lists the site keeps (10.12: Dinari's on Base had no reader here and every Base run refused)")
{
  const dir = tmpdir()
  const T0 = Date.parse('2026-12-10T00:00:00Z')
  const chainIds = Object.fromEntries(Object.keys(CO_ISSUERS).map((c) => [c, CHAINS[c].chainId]))
  // One address per chain and issuer, as the site would read it; nothing here reads a node or a file on the web.
  const addrOf = (c, i) => '0x' + Buffer.from(`${c}:${i}`).toString('hex').padEnd(40, '0').slice(0, 40)
  const siteReaders = Object.fromEntries(Object.keys(CO_READERS).map((i) => [i, async (_f, { chainId }) => [{ address: addrOf(Object.keys(chainIds).find((c) => chainIds[c] === chainId), i) }]]))
  await createCoLists({ chainIds, fetchImpl: () => { throw new Error('no web in this test') }, now: () => T0, readers: siteReaders, dir }).refresh()
  const noWeb = () => { throw new Error('a co-issuer list was read live') }
  const primaryOf = (c) => async () => [{ address: addrOf(c, 'issuer') }]
  const at = (ms) => () => T0 + ms
  const results = []
  for (const c of Object.keys(CO_ISSUERS)) {
    try {
      const got = await readListed(c, { primary: primaryOf(c), keptDir: dir, now: at(60e3), fetchImpl: noWeb })
      results.push([c, CO_ISSUERS[c].every((i) => got.has(addrOf(c, i)))])
    } catch (e) { results.push([c, false, e.message]) }
  }
  check("every co-issuer of every chain is taken from the list the site keeps, none read live", results.length >= 2 && results.every((r) => r[1]), JSON.stringify(results))
  check('...each one the site reads and keeps (CO_READERS), or one read live here (CO_LIST_READERS)', Object.keys(CO_ISSUERS).every((c) => CO_ISSUERS[c].every((i) => typeof CO_READERS[i] === 'function' || typeof CO_LIST_READERS[i] === 'function')))
  const why = async (o) => { try { await readListed('base', { primary: primaryOf('base'), fetchImpl: noWeb, ...o }); return '' } catch (e) { return e.message } }
  // Dinari's own rule (10.12): a full read within 24 hours and a length check within the hour; the site renews the kept
  // copy's check every 15 min. Here no check ran after the read, so two hours on it is not taken.
  const unchecked = await why({ keptDir: dir, now: at(2 * 3600e3) })
  check("a kept Dinari list whose last length check is over an hour old is not taken, though its full read is", /no fresh kept dinari list \(its last change check is older than a fresh list may be\)/.test(unchecked), unchecked)
  const stale = await why({ keptDir: dir, now: at((coListFreshS('dinari') + 60) * 1000) })
  check("a kept list no longer fresh is not taken: with no live reader (Dinari's), the run refuses, as the site gives no list then", /no fresh kept dinari list \(older than a fresh list may be\)/.test(stale), stale)
  const none = await why({ keptDir: null })
  check('...and so it does with no kept directory at all', /no fresh kept dinari list/.test(none), none)
  const ondoLive = async () => [{ address: addrOf('robinhood', 'live') }]
  const fallback = await readListed('robinhood', { primary: primaryOf('robinhood'), keptDir: dir, now: at(2 * 3600e3), readers: { ondo: ondoLive } }).catch(() => new Set())
  check("a list read live here (Ondo's) is read when the kept one is stale", fallback.has(addrOf('robinhood', 'live')) && !fallback.has(addrOf('robinhood', 'ondo')))
  const kept = await readListed('robinhood', { primary: primaryOf('robinhood'), keptDir: dir, now: at(60e3), readers: { ondo: ondoLive } })
  check('...and the fresh kept list is taken before it', kept.has(addrOf('robinhood', 'ondo')) && !kept.has(addrOf('robinhood', 'live')))
  const was = process.env.STP_CO_ISSUERS_DIR
  process.env.STP_CO_ISSUERS_DIR = dir
  const byEnv = await readListed('base', { primary: primaryOf('base'), now: at(60e3), fetchImpl: noWeb }).catch((e) => e)
  if (was === undefined) delete process.env.STP_CO_ISSUERS_DIR; else process.env.STP_CO_ISSUERS_DIR = was
  check('...the kept directory is STP_CO_ISSUERS_DIR, the one the site writes (deployment/systemd)', byEnv instanceof Set && byEnv.has(addrOf('base', 'dinari')), String(byEnv && byEnv.message || ''))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('without block times in the logs, the block is asked')
{
  const node = fakeNode({ head: 2000 + CONFIRMATIONS, withTimestamps: false })
  story(node)
  const dir = tmpdir()
  const { state } = await run(node, dir)
  const it = publicFile({ chain: 'base', state, list }).items[FAKE]
  check('the same counts and times', it.buys === WHOLE.buys && it.first_buy_at === wholeFile.items[FAKE].first_buy_at && node.calls.some((c) => c.method === 'eth_getBlockByNumber'))
  fs.rmSync(dir, { recursive: true, force: true })
}
{
  // A buyer that sells in many blocks: each sale's time is a call, and those calls stay inside the run's budget
  // (outside review, 11.12): the window is cut, the next run carries on, and the round trip is still seen.
  const node = fakeNode({ head: 2000 + CONFIRMATIONS, withTimestamps: false })
  node.tx(1100, B1, [[USDC, B1, POOL, USDC_(100)], [FAKE, POOL, B1, TOK(1000)]])
  for (let i = 0; i < 40; i++) node.tx(1110 + i, B1, [[FAKE, B1, POOL, TOK(1)], [USDC, POOL, B1, USDC_(1)]])
  const dir = tmpdir()
  const budget = { calls: 15, ms: 60e3, bisects: 8 }
  let state = readState(dir, 'base'), worst = 0, runs = 0
  while (runs < 30) {
    const s = await runBuyers({ chain: 'base', dir, list, state, fetchImpl: node.fetch, env: {}, sleep: noSleep, paceMs: 0, budget, now: () => Date.parse('2026-12-08T12:00:00Z') })
    writeState(dir, state); state = readState(dir, 'base'); runs++
    worst = Math.max(worst, s.calls)
    if (state.scanned_target === 2000 && Object.values(state.tokens).every((t) => t.cursor >= 2000)) break
  }
  const it = publicFile({ chain: 'base', state, list }).items[FAKE]
  check('a seller in many blocks: the time asks stay within the budget, and the round trip is still seen', worst <= budget.calls + 3 && runs > 1 && it.buyers === 1 && it.likely_real_buyers === 0 && it.left_out.round_trip === 1, JSON.stringify({ worst, runs, it }))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('incremental: a run reads only what is new, and counts never double')
{
  const node = fakeNode({ head: 1450 + CONFIRMATIONS })
  story(node)
  const dir = tmpdir()
  const r1 = await run(node, dir)
  const f1 = publicFile({ chain: 'base', state: r1.state, list })
  check('run 1: the buys up to its block', f1.items[FAKE].buys === 2 && f1.items[FAKE].buyers === 2 && r1.state.tokens[FAKE].cursor === 1450, JSON.stringify(f1.items[FAKE]))
  node.head = 2000 + CONFIRMATIONS
  node.getLogsRanges.length = 0
  const r2 = await run(node, dir)
  const f2 = publicFile({ chain: 'base', state: r2.state, list })
  check('run 2 starts after run 1\'s cursor', node.getLogsRanges.length > 0 && node.getLogsRanges.every(([from]) => from >= 1451), JSON.stringify(node.getLogsRanges))
  check('...and ends where one whole run ends', JSON.stringify(f2.items) === JSON.stringify(wholeFile.items) && JSON.stringify(f2.totals) === JSON.stringify(wholeFile.totals), JSON.stringify(f2.items[FAKE]))
  node.getLogsRanges.length = 0
  const r3 = await run(node, dir)
  check('run 3, nothing new: no log read, the same counts', node.getLogsRanges.length === 0 && JSON.stringify(publicFile({ chain: 'base', state: r3.state, list }).items) === JSON.stringify(wholeFile.items))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('a look-alike added later, read in the same windows as one already half read')
{
  const node = fakeNode({ head: 1450 + CONFIRMATIONS })
  story(node)
  // The second look-alike has its own pool and buyers, from block 1000 on.
  const P2 = A('1d')
  node.tx(1150, B4, [[USDC, B4, P2, USDC_(20)], [FAKE2, P2, B4, TOK(1)]])
  const dir = tmpdir()
  const st = readState(dir, 'base')
  await runBuyers({ chain: 'base', dir, list: [list[0]], state: st, fetchImpl: node.fetch, env: {}, sleep: noSleep, paceMs: 0 })
  node.head = 2000 + CONFIRMATIONS
  // P2 is a Uniswap v3 pool of the second look-alike, as its factory says.
  const pair2 = (k, v) => node.set(P2, '0x' + k, v)
  pair2(SEL.token0, a32(FAKE2)); pair2(SEL.token1, a32(USDC)); pair2(POOL_SEL.factory, a32(UNI)); pair2(POOL_SEL.fee, w(3000))
  node.set(UNI, '0x' + SEL.getPoolByFee + a32(FAKE2) + a32(USDC) + w(3000), a32(P2))
  const pairFetch = node.fetch
  const st2 = readState(dir, 'base')
  const s2 = await runBuyers({ chain: 'base', dir, list, state: st2, fetchImpl: pairFetch, env: {}, sleep: noSleep, paceMs: 0 })
  const f = publicFile({ chain: 'base', state: st2, list })
  check('a look-alike added later shares a window with one half read, and nothing counts twice', !s2.error && JSON.stringify(f.items[FAKE]) === JSON.stringify(wholeFile.items[FAKE]) && f.items[FAKE2]?.buys === 1 && f.totals.buyers === 4, JSON.stringify([s2, f.items]))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('a run cut by its budget ends, over runs, where a whole run ends')
{
  const node = fakeNode({ head: 2000 + CONFIRMATIONS, maxSpan: 300 })
  story(node)
  const dir = tmpdir()
  let runs = 0, last
  for (; runs < 40; runs++) {
    last = await run(node, dir, { budget: { calls: 30, ms: 60e3, bisects: 1 } })
    if (last.state.tokens[FAKE].cursor >= 2000 && last.state.tokens[FAKE2].cursor >= 2000) break
  }
  const f = publicFile({ chain: 'base', state: last.state, list })
  check('several runs, each within its budget', runs > 1 && last.s.calls <= 30 + 12, `${runs} runs, last ${last.s.calls} calls`)
  check('the window is halved where a node says it is too large', node.getLogsRanges.every(([a, b]) => b - a + 1 <= 300))
  check('the same counts as one whole run', JSON.stringify(f.items) === JSON.stringify(wholeFile.items), JSON.stringify(f.items[FAKE]))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('a window with thousands of senders: every run moves on, and a run that moves nothing is not a good one')
{
  // Overnight audit of #418, 09.12: the senders of a window were asked within the budget and never fitted to it, so one
  // busy window spent every run, committed nothing, and each run was booked as good.
  const forged = (n, at) => Array.from({ length: n }, (_, i) => '0x' + (0x500000 + i + at * 10_000).toString(16).padStart(40, '0'))
  const one = [{ address: FAKE, deployer: DEP }]
  const budget = { calls: 40, ms: 60e3, bisects: 1 }
  const runOne = (node, dir) => run(node, dir, { list: one, budget })
  {
    // One block: a pool's two buys among 2,000 senders that each move the look-alike once.
    const node = fakeNode({ head: 2000 + CONFIRMATIONS })
    for (const a of forged(2000, 0)) node.tx(1100, a, [[FAKE, a, W, TOK(1)]])
    node.tx(1100, B1, [[USDC, B1, POOL, USDC_(10)], [FAKE, POOL, B1, TOK(10)]])
    node.tx(1100, B2, [[USDC, B2, POOL, USDC_(20)], [FAKE, POOL, B2, TOK(20)]])
    node.tx(1500, B3, [[USDC, B3, POOL, USDC_(40)], [FAKE, POOL, B3, TOK(40)]])
    const dir = tmpdir()
    let last, runs = 0
    for (; runs < 10; runs++) { last = await runOne(node, dir); if (last.state.tokens[FAKE].cursor >= 2000) break }
    const t = last.state.tokens[FAKE]
    check('one block with more senders than fit: read anyway, and the cursor reaches the head', t.cursor >= 2000 && runs < 10, `${runs} runs, cursor ${t.cursor}`)
    check('...the senders that moved the look-alike most asked first: the pool\'s buys in that block counted', t.buys === 3 && t.buyers.length === 3 && t.usd_spent === 70, JSON.stringify({ buys: t.buys, usd: t.usd_spent }))
    check('...the senders left unasked counted, and published as a count', t.senders_unchecked > 0 && t.senders_unchecked < 2000 && publicFile({ chain: 'base', state: last.state, list: one }).items[FAKE].senders_unchecked === t.senders_unchecked, String(t.senders_unchecked))
    check('...within the budget plus the senders\' floor', last.s.calls <= budget.calls + senderCalls(SENDERS_MIN) + 12, String(last.s.calls))
    fs.rmSync(dir, { recursive: true, force: true })
  }
  {
    // Spread over blocks: the window is cut at a block, nothing is left unasked.
    const node = fakeNode({ head: 2000 + CONFIRMATIONS })
    for (let b = 0; b < 40; b++) for (const a of forged(150, b)) node.tx(1100 + b, a, [[FAKE, a, W, TOK(1)]])
    node.tx(1105, B1, [[USDC, B1, POOL, USDC_(10)], [FAKE, POOL, B1, TOK(10)]])
    node.tx(1700, B2, [[USDC, B2, POOL, USDC_(20)], [FAKE, POOL, B2, TOK(20)]])
    const dir = tmpdir()
    let last, runs = 0
    const cursors = [], calls = []
    for (; runs < 60; runs++) { last = await runOne(node, dir); cursors.push(last.state.tokens[FAKE].cursor); calls.push(last.s.calls); if (last.state.tokens[FAKE].cursor >= 2000) break }
    const t = last.state.tokens[FAKE]
    check('senders spread over blocks: the window cut at a block, every run moving the cursor on', t.cursor >= 2000 && cursors.every((c, i) => i === 0 || c > cursors[i - 1]), cursors.join(','))
    check('...each run within the budget plus the senders\' floor', calls.every((n) => n <= budget.calls + senderCalls(SENDERS_MIN) + 4), calls.join(','))
    const again = await runOne(node, dir)
    check('...and a run with nothing left to read is a good run', again.s.progressed === true && again.s.windows === 0 && again.state.last_ok_at != null)
    check('...every sender asked, every buy counted', !t.senders_unchecked && t.buys === 2 && t.usd_spent === 30, JSON.stringify({ u: t.senders_unchecked, buys: t.buys }))
    fs.rmSync(dir, { recursive: true, force: true })
  }
  {
    // A run whose budget is gone before it reads a window: it says so, and is not a good run.
    const node = fakeNode({ head: 2000 + CONFIRMATIONS })
    story(node)
    const dir = tmpdir()
    const { s, state } = await run(node, dir, { list: one, budget: { calls: 2, ms: 60e3, bisects: 1 } })
    check('a run that read no window: not progressed, and "as of" not moved', s.progressed === false && s.windows === 0 && state.last_ok_at === null && publicFile({ chain: 'base', state, list: one }).as_of === null, JSON.stringify({ p: s.progressed, ok: state.last_ok_at }))
    const NOW = Date.parse('2026-12-08T12:00:00Z')
    check('...no alarm while the state is younger than STALE_ALARM_MS', noProgressAlarm(state, s, { now: NOW + 60e3 }) === null)
    check('...an alarm past it', /no window read since 2026-12-08T12:00:00\.000Z: the runs reach the nodes but move no cursor on \(calls\)/.test(noProgressAlarm(state, s, { now: NOW + STALE_ALARM_MS + 1 }) || ''))
    fs.rmSync(dir, { recursive: true, force: true })
  }
  const NOW = Date.parse('2026-12-09T12:00:00Z'), old = new Date(NOW - STALE_ALARM_MS - 1).toISOString(), fresh = new Date(NOW - 60e3).toISOString()
  check('noProgressAlarm: a stall since the last good run past STALE_ALARM_MS', /no window read since/.test(noProgressAlarm({ last_ok_at: old, created_at: old }, { progressed: false, stopped: 'time' }, { now: NOW }) || ''))
  check('...none after a recent good run, nor for a run that moved, nor for one with its own error alarm', noProgressAlarm({ last_ok_at: fresh }, { progressed: false }, { now: NOW }) === null && noProgressAlarm({ last_ok_at: old }, { progressed: true }, { now: NOW }) === null && noProgressAlarm({ last_ok_at: old }, { progressed: false, error: 'x' }, { now: NOW }) === null)
  check('...and one for a state that never had a good run', /since ever/.test(noProgressAlarm({}, { progressed: false }, { now: NOW }) || ''))
}

console.log('a node that fails: the next one, or the last good numbers')
{
  const node = fakeNode({ head: 1450 + CONFIRMATIONS })
  story(node)
  const dir = tmpdir()
  node.down.add(BASE_LOGS_DRPC)
  const r1 = await run(node, dir)
  check('the logs node down: the next node answers, nothing lost', !r1.s.error && publicFile({ chain: 'base', state: r1.state, list }).items[FAKE].buys === 2, JSON.stringify(r1.s))
  writePublic(dir, publicFile({ chain: 'base', state: r1.state, list }))
  const before = JSON.parse(fs.readFileSync(path.join(dir, PUBLIC_FILE), 'utf8'))
  node.head = 2000 + CONFIRMATIONS
  node.down.add('*')
  const r2 = await run(node, dir)
  const after = publicFile({ chain: 'base', state: r2.state, list })
  check('every node down: an error in the summary, no throw', Boolean(r2.s.error) && /no node answered/.test(r2.s.error))
  check('...the counts, the cursor and the time of the last good run stay', JSON.stringify(after.items) === JSON.stringify(before.items) && r2.state.tokens[FAKE].cursor === 1450 && after.as_of === before.as_of && r2.state.last_error)
  check('...and the error names no node (a host\'s URL may carry a key)', !/https?:/.test(r2.s.error))
  // Down in the middle of a window, after its logs: the window is not committed.
  node.down.clear()
  // Every node fails one call inside the window (Base has three call nodes, so it fails on all three).
  let k = 0
  const flakyAll = async (url, init) => { const m = JSON.parse(init.body).method; if (m === 'eth_getTransactionByHash' && k++ < 3) return { ok: false, status: 503, json: async () => ({}) }; return node.fetch(url, init) }
  const r3 = await run({ fetch: flakyAll }, dir)
  check('a failure inside a window commits none of it', Boolean(r3.s.error) && publicFile({ chain: 'base', state: r3.state, list }).items[FAKE].buys < WHOLE.buys)
  const r4 = await run(node, dir)
  check('...and the next run counts it once', !r4.s.error && JSON.stringify(publicFile({ chain: 'base', state: r4.state, list }).items) === JSON.stringify(wholeFile.items), JSON.stringify(publicFile({ chain: 'base', state: r4.state, list }).items[FAKE]))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('a node that says 429 is waited for; one that says 403 is not a log node (09.12)')
{
  const urls = rpcUrls('base', {})
  const at = (u) => urls.logs.indexOf(u)
  check('Base logs: the keyless dRPC endpoint first, publicnode last, no Tenderly gateway (owner, 09.12)', /drpc\.org$/.test(BASE_LOGS_DRPC) && at(BASE_LOGS_DRPC) === 0 && at('https://base-rpc.publicnode.com') === urls.logs.length - 1 && !JSON.stringify(urls).includes('tenderly'))
  const KEYED = 'https://lb.drpc.live/base/KEY'
  const k = rpcUrls('base', { STP_LOGS_RPC_BASE: KEYED, STP_RPC_BASE: KEYED })
  check('...the keyed node of the host first for logs and calls, the keyless ones behind it', k.logs[0] === KEYED && k.logs.indexOf(BASE_LOGS_DRPC) > 0 && k.calls[0] === KEYED && k.logs.filter((u) => u === KEYED).length === 1)
  const ok = (result) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) })
  const no = (status) => ({ ok: false, status, json: async () => ({}) })
  const N1 = 'https://n1.example', N2 = 'https://n2.example', N3 = 'https://n3.example'
  const mk = (plan) => {
    const asked = [], slept = []
    const budget = { calls: 100, spent: 0 }
    const ask = rpcClient({ fetchImpl: async (u) => { asked.push(u); return plan(u, asked.length) }, urls: [N1, N2, N3], budget, sleep: async (ms) => { slept.push(ms) }, paceMs: 0 })
    return { ask, asked, slept, budget }
  }
  // A 429, then an answer, on the same node: waited for, never handed to the next node.
  let c = mk((u, n) => (u === N1 && n === 1 ? no(429) : ok('0x1')))
  check('a 429 is asked again on the same node after a wait, and the next node is not asked', (await c.ask('eth_getLogs', [])) === '0x1' && JSON.stringify(c.asked) === JSON.stringify([N1, N1]) && JSON.stringify(c.slept) === JSON.stringify([RATE_LIMIT_WAITS_MS[0]]) && c.budget.spent === 2)
  // A node that keeps saying 429: every wait, then the next node.
  c = mk((u) => (u === N1 ? no(429) : ok('0x2')))
  check('...a node that keeps saying 429: every wait, then the next node answers', (await c.ask('eth_getLogs', [])) === '0x2' && c.asked.filter((u) => u === N1).length === RATE_LIMIT_WAITS_MS.length + 1 && JSON.stringify(c.slept) === JSON.stringify([...RATE_LIMIT_WAITS_MS]) && c.asked[c.asked.length - 1] === N2)
  // A 503 is not waited for: straight to the next node, as before.
  c = mk((u) => (u === N1 ? no(503) : ok('0x3')))
  check('a 503 is not waited for: the next node at once', (await c.ask('eth_call', [])) === '0x3' && c.slept.length === 0 && JSON.stringify(c.asked) === JSON.stringify([N1, N2]))
  // A 403: that node is not a log node; it is not asked again this run.
  c = mk((u) => (u === N2 ? no(403) : u === N1 ? no(503) : ok('0x4')))
  await c.ask('eth_getLogs', []); await c.ask('eth_getLogs', [])
  check('a node that says 403 is skipped for the rest of the run', c.asked.filter((u) => u === N2).length === 1 && c.asked.filter((u) => u === N3).length === 2)
  // Every node fails, one with 403: the reason is the real failure, never the 403.
  c = mk((u) => (u === N3 ? no(403) : u === N1 ? no(429) : no(502)))
  let err = null
  try { await c.ask('eth_getLogs', []) } catch (e) { err = e }
  check('...when every node fails, the reason given is a real failure, not the 403 of a node that does not serve logs', err && /no node answered \(answered 502\)/.test(err.message) && !/403/.test(err.message), err && err.message)
  // Only 403s: no node of the list serves the call, said as such.
  c = mk(() => no(403))
  err = null
  try { await c.ask('eth_getLogs', []) } catch (e) { err = e }
  check('...and when every node says 403, the error says no node serves it', err && /eth_getLogs: no node serves it \(answered 403\)/.test(err.message) && !/https?:/.test(err.message), err && err.message)
  // The waits are paid from the run's budget: a 429 never runs a run past its calls.
  c = mk(() => no(429))
  c.budget.calls = 2
  err = null
  try { await c.ask('eth_getLogs', []) } catch (e) { err = e }
  check('every retry after a 429 is a call of the budget: the run stops at its budget', err && err.constructor.name === 'BudgetOut' && c.budget.spent === 2, err && err.message)
  // A whole run with the keyed node saying 429 and publicnode 403: the keyless dRPC endpoint reads it, the count whole.
  const node = fakeNode({ head: 1450 + CONFIRMATIONS })
  story(node)
  const dir = tmpdir()
  const seen = new Map()
  const limited = async (url, init) => {
    const u = String(url); seen.set(u, (seen.get(u) || 0) + 1)
    const m = JSON.parse(init.body).method
    if (m === 'eth_getLogs' && u === KEYED) return no(429)
    if (m === 'eth_getLogs' && u === 'https://base-rpc.publicnode.com') return no(403)
    return node.fetch(url, init)
  }
  const r = await run({ fetch: limited }, dir, { env: { STP_LOGS_RPC_BASE: KEYED } })
  check('a run with the keyed node saying 429 and publicnode 403: the logs come from the keyless dRPC endpoint, nothing lost, no error', !r.s.error && seen.get(KEYED) === RATE_LIMIT_WAITS_MS.length + 1 && seen.get(BASE_LOGS_DRPC) > 0 && publicFile({ chain: 'base', state: r.state, list }).items[FAKE].buys === 2, JSON.stringify(r.s))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('a 403 is per method, a node out of quota rests, a wide window goes to the host\'s node only (outside review, 09.12)')
{
  const ok = (result) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) })
  const no = (status) => ({ ok: false, status, json: async () => ({}) })
  const N1 = 'https://n1.example', N2 = 'https://n2.example', N3 = 'https://n3.example'
  const mk = (plan, opts = {}) => {
    const asked = [], slept = []
    const budget = { calls: 100, spent: 0 }
    const ask = rpcClient({ fetchImpl: async (u, init) => { const m = JSON.parse(init.body); asked.push([u, m.method, m.params]); return plan(u, m.method, m.params) }, urls: [N1, N2, N3], budget, sleep: async (ms) => { slept.push(ms) }, paceMs: 0, ...opts })
    return { ask, asked, slept, budget, of: (u) => asked.filter(([x]) => x === u) }
  }
  // 403 to eth_getLogs only: the same node still serves eth_call and eth_blockNumber.
  let c = mk((u, m) => (u === N1 && m === 'eth_getLogs' ? no(403) : ok('0x5')))
  await c.ask('eth_getLogs', [{}]); await c.ask('eth_call', []); await c.ask('eth_blockNumber', []); await c.ask('eth_getLogs', [{}])
  check('a 403 to one method keeps the node for the others: asked for eth_call and eth_blockNumber, not for logs again', c.of(N1).length === 3 && c.of(N1).filter(([, m]) => m === 'eth_getLogs').length === 1 && c.of(N1)[1][1] === 'eth_call')
  // A node that outlasts every 429 wait rests: the next calls go to the next node without waits.
  let t = 0
  c = mk((u) => (u === N1 ? no(429) : ok('0x6')), { now: () => t })
  await c.ask('eth_call', []); const slept1 = c.slept.length
  await c.ask('eth_call', []); await c.ask('eth_call', [])
  check('a node that keeps saying 429 rests: its waits are paid once, the next calls go straight to the next node', slept1 === RATE_LIMIT_WAITS_MS.length && c.slept.length === slept1 && c.of(N1).length === RATE_LIMIT_WAITS_MS.length + 1 && c.of(N2).length === 3)
  t += RATE_LIMIT_REST_MS
  await c.ask('eth_call', [])
  check('...and after its rest it is asked again', c.of(N1).length === 2 * (RATE_LIMIT_WAITS_MS.length + 1))
  // Every node resting: the resting ones are still asked (a rest never leaves a call without a node).
  t = 0
  c = mk(() => no(429), { now: () => t })
  try { await c.ask('eth_call', []) } catch (_) {}
  const before = c.asked.length
  let err = null
  try { await c.ask('eth_call', []) } catch (e) { err = e }
  check('...with every node resting, they are asked anyway', c.asked.length > before && err && /no node answered/.test(err.message))
  // A wide window: only a node whose cap takes it is asked; the rest are skipped without a call, and the error says
  // how wide a skipped node goes.
  const win = (a, b) => [{ fromBlock: '0x' + a.toString(16), toBlock: '0x' + b.toString(16) }]
  c = mk((u) => (u === N1 ? no(502) : ok([])), { spanOf: (u) => (u === N1 ? 50_000 : 1_000) })
  err = null
  try { await c.ask('eth_getLogs', win(1, 50_000)) } catch (e) { err = e }
  check('a wide window is sent to the host\'s node only; when it fails, no keyless node gets it and the caller is told the span they take', c.asked.length === 1 && c.asked[0][0] === N1 && err && err.tooMany === true && err.fitSpan === 1_000)
  c = mk((u) => (u === N1 ? no(502) : ok([])), { spanOf: (u) => (u === N1 ? 50_000 : 1_000) })
  check('...a window inside the default goes to every node as before', JSON.stringify(await c.ask('eth_getLogs', win(1, 1_000))) === '[]' && c.asked.length === 2 && c.asked[1][0] === N2)
  // The env: only the host's own nodes take STP_LOGS_RANGE_<CHAIN>.
  const KEYED = 'https://lb.drpc.live/base/KEY'
  const env = { STP_LOGS_RPC_BASE: KEYED, STP_LOGS_RANGE_BASE: '50000' }
  const u = rpcUrls('base', env)
  const spanOf = logsSpanOf('base', u.wide, env)
  check('the host\'s range is the keyed node\'s; dRPC keyless, publicnode and the mirror\'s node keep the default', JSON.stringify(u.wide) === JSON.stringify([KEYED]) && spanOf(KEYED) === 50_000 && u.logs.filter((x) => x !== KEYED).every((x) => spanOf(x) === BUYS_CHAINS.base.logsRange))
  check('...and with no node of its own, the host\'s range is nobody\'s', rpcUrls('base', { STP_LOGS_RANGE_BASE: '50000' }).wide.length === 0)
  // A whole run with the keyed node out of quota and a 50,000 range: the keyless nodes are asked 1,000 blocks at a time
  // at most, the count whole, and the keyed node rests after its waits.
  const node = fakeNode({ head: 1450 + CONFIRMATIONS })
  story(node)
  const dir = tmpdir()
  const sent = []
  const limited = async (url, init) => {
    const x = String(url), b = JSON.parse(init.body)
    if (x === KEYED) { sent.push([x, b.method]); return no(429) }
    if (b.method === 'eth_getLogs') sent.push([x, parseInt(b.params[0].toBlock, 16) - parseInt(b.params[0].fromBlock, 16) + 1])
    return node.fetch(url, init)
  }
  const r = await run({ fetch: limited }, dir, { env })
  const keyless = sent.filter(([x]) => x !== KEYED)
  check('a run with the keyed node out of quota and a wide range: the keyless nodes never get a window past the default, nothing lost', !r.s.error && keyless.length > 0 && keyless.every(([, w]) => w <= BUYS_CHAINS.base.logsRange) && publicFile({ chain: 'base', state: r.state, list }).items[FAKE].buys === 2, JSON.stringify(r.s))
  check('...and the keyed node is asked through its waits once, then rests', sent.filter(([x]) => x === KEYED).length === RATE_LIMIT_WAITS_MS.length + 1, String(sent.filter(([x]) => x === KEYED).length))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('an unreadable state is refused, not started over')
{
  const dir = tmpdir()
  fs.writeFileSync(path.join(dir, STATE_FILE), '{ torn')
  check('readState: null for a torn file', readState(dir, 'base') === null)
  fs.writeFileSync(path.join(dir, STATE_FILE), JSON.stringify({ schema: 1, chain: 'robinhood', salt: 'ab'.repeat(32), tokens: {} }))
  check('...and for another chain\'s', readState(dir, 'base') === null)
  fs.rmSync(dir, { recursive: true, force: true })
  check('a fresh state has its own random salt', readState(tmpdir(), 'base').salt !== readState(tmpdir(), 'base').salt)
}

console.log('Robinhood: read from block 0, no bisect')
{
  const node = fakeNode({ head: 2000 + CONFIRMATIONS })
  story(node)
  const dir = tmpdir()
  const state = readState(dir, 'robinhood')
  const rh = { ...node, fetch: async (url, init) => node.fetch(url, init) }
  const s = await runBuyers({ chain: 'robinhood', dir, list: [{ address: FAKE, deployer: DEP }], state, fetchImpl: rh.fetch, env: {}, sleep: noSleep, paceMs: 0 })
  check('no eth_getCode, logs from block 0', !node.calls.some((c) => c.method === 'eth_getCode') && node.getLogsRanges[0][0] === 0 && !s.error, JSON.stringify(s))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log("Robinhood log windows by the node's operator (10.12: the keyed dRPC node refuses over 100,000 blocks, HTTP 500, code 22)")
{
  // KEYED_RH is a made-up URL of that operator (never a real key).
  const KEYED_RH = 'https://lb.drpc.live/robinhood/not-a-real-key'
  const env = { STP_LOGS_RPC_ROBINHOOD: KEYED_RH }
  const u = rpcUrls('robinhood', env), PUBLIC = rpcUrls('robinhood', {}).logs[0]
  const spanOf = logsSpanOf('robinhood', u.wide, env)
  check("the keyed dRPC node is asked 100,000 blocks a call; the chain's public node keeps its 10,000,000", u.logs.includes(KEYED_RH) && u.logs.includes(PUBLIC) && spanOf(KEYED_RH) === 100_000 && spanOf(PUBLIC) === BUYS_CHAINS.robinhood.logsRange && BUYS_CHAINS.robinhood.logsRange === 10_000_000)
  check('...and STP_LOGS_RANGE_ROBINHOOD never widens the keyed node past what dRPC serves', logsSpanOf('robinhood', u.wide, { ...env, STP_LOGS_RANGE_ROBINHOOD: '5000000' })(KEYED_RH) === 100_000)
  check('...and for several look-alikes in one call, as many fewer blocks as it limits addresses times blocks (28.12); the public node as before', spanOf(KEYED_RH, 100) === 2_000 && spanOf(KEYED_RH, 2) === 100_000 && spanOf(PUBLIC, 100) === BUYS_CHAINS.robinhood.logsRange)
  {
    // The client counts the addresses of a call: a window too wide for them is not sent, and the caller is told what fits.
    const asked = [], c = rpcClient({ fetchImpl: async (x) => { asked.push(x); return { ok: true, status: 200, json: async () => ({ result: [] }) } }, urls: [KEYED_RH], budget: { calls: 10, spent: 0 }, sleep: noSleep, paceMs: 0, spanOf })
    const q = (n, w) => [{ address: Array.from({ length: n }, (_, i) => '0x' + String(i).padStart(40, '0')), fromBlock: '0x0', toBlock: '0x' + (w - 1).toString(16) }]
    let e = null; try { await c('eth_getLogs', q(100, 100_000)) } catch (x) { e = x }
    check('a call for a hundred look-alikes over 100,000 blocks is not sent to it: 2,000 fit', asked.length === 0 && e?.tooMany === true && e.fitSpan === 2_000, JSON.stringify([asked.length, e?.fitSpan]))
    await c('eth_getLogs', q(100, 2_000))
    check('...and 2,000 are', asked.length === 1)
  }
  // Whole runs from genesis against a stand-in that refuses as dRPC does: the public node takes the wide window, and with
  // it down the keyed node is asked 100,000 blocks at a time, never wider.
  const HEAD = 300_000
  const refusal = JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: 22, message: 'eth_getLogs range over 100000 blocks is not supported on robinhood, request a narrower fromBlock/toBlock range' } })
  const runRh = async (publicDown) => {
    const node = fakeNode({ head: HEAD + CONFIRMATIONS })
    story(node)
    const dir = tmpdir()
    const sent = []
    const fetchImpl = async (url, init) => {
      const x = String(url), b = JSON.parse(init.body)
      if (b.method === 'eth_getLogs') {
        const w = parseInt(b.params[0].toBlock, 16) - parseInt(b.params[0].fromBlock, 16) + 1
        sent.push([x, w])
        if (x === KEYED_RH && w > 100_000) return { ok: false, status: 500, text: async () => refusal, json: async () => JSON.parse(refusal) }
        if (x === PUBLIC && publicDown) return { ok: false, status: 502, text: async () => 'bad gateway', json: async () => ({}) }
      }
      return node.fetch(url, init)
    }
    const s = await runBuyers({ chain: 'robinhood', dir, list: [{ address: FAKE, deployer: DEP }], state: readState(dir, 'robinhood'), fetchImpl, env, sleep: noSleep, paceMs: 0 })
    const st = readState(dir, 'robinhood')
    fs.rmSync(dir, { recursive: true, force: true })
    return { s, sent, st }
  }
  const a = await runRh(false)
  check('a run from genesis: the public node reads the whole range in one window, the keyed node is never sent a wide one', !a.s.error && a.sent.some(([x, w]) => x === PUBLIC && w > 100_000) && a.sent.filter(([x]) => x === KEYED_RH).every(([, w]) => w <= 100_000) && a.sent.length <= 3, JSON.stringify({ s: a.s, sent: a.sent.slice(0, 6) }))
  const b = await runRh(true)
  const keyed = b.sent.filter(([x]) => x === KEYED_RH)
  check('...with the public node down, the keyed node reads it 100,000 blocks a call, never refused, the token read to the head', !b.s.error && keyed.length >= 3 && keyed.every(([, w]) => w <= 100_000) && b.st.tokens[FAKE] && b.st.tokens[FAKE].cursor >= HEAD - 1, JSON.stringify({ s: b.s, keyed: keyed.slice(0, 6) }))
  // The client: a 500 whose body says the range is too wide is "too many", in its own words, every URL redacted; any
  // other 500 is not.
  const N = 'https://n.example', M = 'https://m.example'
  const ask500 = (body) => rpcClient({ fetchImpl: async () => ({ ok: false, status: 500, text: async () => body, json: async () => JSON.parse(body) }), urls: [N], budget: { calls: 10, spent: 0 }, sleep: noSleep, paceMs: 0 })
  let e1 = null; try { await ask500(refusal)('eth_getLogs', [{}]) } catch (e) { e1 = e }
  check('a 500 that says "range over N blocks is not supported" is read as too large, so the window is narrowed', Boolean(e1) && e1.tooMany === true && /range over 100000 blocks/.test(e1.message), e1 && e1.message)
  // dRPC's own words alone, without the "toBlock range" tail an older pattern already reads, are enough.
  let et = null; try { await ask500(JSON.stringify({ error: { code: 22, message: 'eth_getLogs range over 100000 blocks is not supported on robinhood' } }))('eth_getLogs', [{}]) } catch (e) { et = e }
  check("...dRPC's words alone ('range over N blocks is not supported') are read as too large", Boolean(et) && et.tooMany === true, et && et.message)
  let ea = null; try { await ask500(JSON.stringify({ error: { code: 22, message: 'eth_getLogs on robinhood is limited to 200000 addresses x blocks' } }))('eth_getLogs', [{}]) } catch (e) { ea = e }
  check('...and so is its limit of addresses times blocks', Boolean(ea) && ea.tooMany === true, ea && ea.message)
  let e2 = null; try { await ask500('<html>bad gateway</html>')('eth_getLogs', [{}]) } catch (e) { e2 = e }
  let e3 = null; try { await ask500(JSON.stringify({ error: { code: -32000, message: 'upstream ' + KEYED_RH + ' failed' } }))('eth_getLogs', [{}]) } catch (e) { e3 = e }
  check('...a bare 500, or one with other words, is not', Boolean(e2) && e2.tooMany === false && Boolean(e3) && e3.tooMany === false, JSON.stringify([e2 && e2.message, e3 && e3.message]))
  check("...and a node's words never repeat a URL (a keyed one carries its key)", Boolean(e3) && !/not-a-real-key|https?:/.test(e3.message), e3 && e3.message)
  let e4 = null; try { await rpcClient({ fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'upstream ' + KEYED_RH + ' failed' } }) }), urls: [N, M], budget: { calls: 10, spent: 0 }, sleep: noSleep, paceMs: 0 })('eth_call', []) } catch (e) { e4 = e }
  check('...nor in an HTTP 200 error answer', Boolean(e4) && !/not-a-real-key/.test(e4.message), e4 && e4.message)
}

console.log("the host's own node gets the host's range; a wide window it fails is narrowed at once to what the others take, never halved through it")
{
  // Outside review of #457: the starting span and the narrowing by fitSpan had no case that a revert would turn red.
  const OWN = 'https://own.example/base-logs'
  const env = { STP_LOGS_RPC_BASE: OWN, STP_LOGS_RANGE_BASE: '50000' }
  const runOwn = async (ownDown) => {
    const node = fakeNode({ head: 20_000 + CONFIRMATIONS })
    story(node)
    const dir = tmpdir()
    const sent = []
    const fetchImpl = async (url, init) => {
      const x = String(url), b = JSON.parse(init.body)
      if (b.method === 'eth_getLogs') {
        sent.push([x, parseInt(b.params[0].toBlock, 16) - parseInt(b.params[0].fromBlock, 16) + 1])
        if (x === OWN && ownDown) return { ok: false, status: 502, text: async () => 'bad gateway', json: async () => ({}) }
      }
      return node.fetch(url, init)
    }
    const r = await run({ fetch: fetchImpl }, dir, { env })
    fs.rmSync(dir, { recursive: true, force: true })
    return { r, sent, wide: sent.filter(([x, w]) => x === OWN && w > BUYS_CHAINS.base.logsRange) }
  }
  const up = await runOwn(false)
  check("a healthy own node is sent a window past the keyless default (the host's range), and the run is whole", !up.r.s.error && up.wide.length > 0 && up.r.s.buys > 0, JSON.stringify({ s: up.r.s, sent: up.sent.slice(0, 4) }))
  const down = await runOwn(true)
  check('...an own node that fails a wide window is asked it once: the window drops to the keyless span, never halved down through it', !down.r.s.error && down.wide.length === 1 && down.sent.filter(([x]) => x !== OWN).every(([, w]) => w <= BUYS_CHAINS.base.logsRange) && down.r.s.buys === up.r.s.buys, JSON.stringify({ s: down.r.s, wide: down.wide }))
}

console.log('the private ledger: every purchase with its buyer, beside the state only')
{
  const ledger = (dir) => { try { return fs.readFileSync(path.join(dir, LEDGER_FILE), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) } catch (_) { return [] } }
  const node = fakeNode({ head: 1450 + CONFIRMATIONS })
  const tx = story(node)
  const dir = tmpdir()
  const r1 = await run(node, dir)
  node.head = 2000 + CONFIRMATIONS
  const r2 = await run(node, dir)
  await run(node, dir)
  const rows = ledger(dir)
  const t = r2.state.tokens[FAKE]
  check('a line per purchase read, the deployer\'s own marked, none twice over three runs', rows.length === t.buys + t.deployer_buys && rows.filter((r) => r.deployer).length === t.deployer_buys && new Set(rows.map((r) => r.tx + r.token)).size === rows.length, JSON.stringify(rows.map((r) => [r.tx.slice(-3), r.deployer])))
  const buy = rows.find((r) => r.tx === tx.buy)
  check('...each with the chain, the look-alike, the block, its time, the transaction, the buyer and what was paid', buy && buy.chain === 'base' && buy.token === FAKE && buy.block === 1100 && buy.at === new Date((T0 + 1100 * 2) * 1000).toISOString() && buy.buyer === B1 && buy.sender === B1 && buy.got === String(TOK(1000)) && buy.paid[0].asset === USDC && buy.paid[0].raw === String(USDC_(100)) && buy.usd === 100 && buy.deployer === false, JSON.stringify(buy))
  check('...the router hop under the wallet it handed the look-alike to, never the router', rows.find((r) => r.tx === tx.hop)?.buyer === B2 && !rows.some((r) => r.buyer === ROUTER))
  check('...the buyers the counts are of', new Set(rows.filter((r) => !r.deployer).map((r) => r.buyer)).size === t.buyers.length)
  check('...in the state\'s own directory, and nowhere else', fs.readdirSync(dir).filter((n) => n.includes('ledger')).join() === LEDGER_FILE)
  if (process.platform !== 'win32') check('...readable by its owner alone (0600)', (fs.statSync(path.join(dir, LEDGER_FILE)).mode & 0o777) === 0o600)
  void r1
  fs.rmSync(dir, { recursive: true, force: true })
}
{
  // A run that wrote its lines and died before its state was saved: the next run reads the same windows again and
  // writes none of those lines twice (pre-merge audit of #444, 09.12). Nothing is ever taken out of the file.
  const ledger = (dir) => fs.readFileSync(path.join(dir, LEDGER_FILE), 'utf8').split('\n').filter(Boolean)
  const node = fakeNode({ head: 1450 + CONFIRMATIONS })
  story(node)
  const dir = tmpdir()
  await run(node, dir)
  const before = fs.readFileSync(path.join(dir, STATE_FILE))
  node.head = 2000 + CONFIRMATIONS
  const whole = await run(node, dir)
  const once = ledger(dir)
  fs.writeFileSync(path.join(dir, STATE_FILE), before) // the state as it was: as if run 2 died after writing its lines
  fs.appendFileSync(path.join(dir, LEDGER_FILE), '{"chain":"base","tx":"0x') // and its last line was torn
  const again = await run(node, dir)
  const lines = ledger(dir)
  const rows = lines.flatMap((l) => { try { return [JSON.parse(l)] } catch (_) { return [] } })
  check('a window read again after a crash: no line written twice', rows.length === once.length && new Set(rows.map(ledgerKey)).size === rows.length, `${once.length} then ${rows.length}`)
  check('...the torn line kept, and every line after it whole', lines.length === once.length + 1 && lines.filter((l) => { try { JSON.parse(l); return false } catch (_) { return true } }).length === 1)
  check('...and the counts as one whole run', JSON.stringify(publicFile({ chain: 'base', state: again.state, list }).items) === JSON.stringify(publicFile({ chain: 'base', state: whole.state, list }).items))
  const size = fs.statSync(path.join(dir, LEDGER_FILE)).size
  check('the ledger\'s size in the journal line and the published file, a number only', again.s.ledger_bytes === size && publicFile({ chain: 'base', state: again.state, list }).ledger_bytes === size && again.state.ledger_bytes === size)
  check('LEDGER_ALERT_BYTES is a size, never a cap: nothing in the collector cuts the file', LEDGER_ALERT_BYTES >= 1e8 && !/truncate|ftruncate|unlinkSync\(.*LEDGER|rmSync\(.*LEDGER/.test(fs.readFileSync(new URL('./impostor-buyers.mjs', import.meta.url), 'utf8')))
  fs.rmSync(dir, { recursive: true, force: true })
  const d = tmpdir(), r = (n) => ({ chain: 'base', token: FAKE, tx: txh(9000 + n), block: n })
  const a1 = appendLedger(d, [r(1), r(2)], 0)
  const a2 = appendLedger(d, [r(2), r(3)], 0)
  check('appendLedger: past the committed size, a row already there is not written again; one new is', a2 > a1 && ledger(d).length === 3 && appendLedger(d, [], a2) === a2)
  fs.rmSync(d, { recursive: true, force: true })
}
{
  // Senders left unasked are counted when their window is committed: a window that failed and is read again counts
  // them once (audit of #441, 09.12).
  const forged = Array.from({ length: 2000 }, (_, i) => '0x' + (0x700000 + i).toString(16).padStart(40, '0'))
  const one = [{ address: FAKE, deployer: DEP }]
  const build = () => { const n = fakeNode({ head: 1200 + CONFIRMATIONS }); for (const a of forged) n.tx(1100, a, [[FAKE, a, W, TOK(1)]]); n.tx(1100, B1, [[USDC, B1, POOL, USDC_(10)], [FAKE, POOL, B1, TOK(10)]]); n.tx(1100, B2, [[USDC, B2, POOL, USDC_(20)], [FAKE, POOL, B2, TOK(20)]]); return n }
  const budget = { calls: 40, ms: 60e3, bisects: 1 }
  const clean = build(), d1 = tmpdir()
  const c = await run(clean, d1, { list: one, budget })
  const flaky = build(), d2 = tmpdir()
  let failing = true
  const node1 = { fetch: async (url, init) => (failing && JSON.parse(init.body).method === 'eth_getTransactionReceipt' ? { ok: false, status: 503, json: async () => ({}) } : flaky.fetch(url, init)) }
  const first = await run(node1, d2, { list: one, budget })
  failing = false
  const second = await run(node1, d2, { list: one, budget })
  check('a window that failed after its senders were sorted counts none of them', Boolean(first.s.error) && !first.state.tokens[FAKE].senders_unchecked, JSON.stringify({ e: first.s.error, u: first.state.tokens[FAKE].senders_unchecked }))
  check('...and the retry counts each unasked sender of the block at most once', second.state.tokens[FAKE].senders_unchecked > 0 && second.state.tokens[FAKE].senders_unchecked <= forged.length - SENDERS_MIN && c.state.tokens[FAKE].senders_unchecked <= forged.length - SENDERS_MIN, `${second.state.tokens[FAKE].senders_unchecked} vs ${c.state.tokens[FAKE].senders_unchecked}`)
  fs.rmSync(d1, { recursive: true, force: true }); fs.rmSync(d2, { recursive: true, force: true })
}
{
  // Contracts that burn all their gas, each the sender of a forged Transfer: they are left out and counted, the pool beside
  // them is found, and the cursor goes on (28.12: one of them failed the same window in every run).
  const node = fakeNode({ head: 1200 + CONFIRMATIONS }), dir = tmpdir(), one = [{ address: FAKE, deployer: DEP }]
  const forged = Array.from({ length: 130 }, (_, i) => '0x' + (0x800000 + i).toString(16).padStart(40, '0'))
  for (const [i, a] of forged.entries()) { if (i % 2) node.burns.add(a); node.tx(1100, a, [[FAKE, a, W, TOK(1)]]) }
  node.tx(1101, B1, [[USDC, B1, POOL, USDC_(10)], [FAKE, POOL, B1, TOK(10)]])
  const r = await run(node, dir, { list: one }), t = r.state.tokens[FAKE]
  check('senders that burn their gas do not hold the window: the buy beside them is counted and the cursor goes on', !r.s.error && t.buys === 1 && t.cursor === 1200, JSON.stringify([r.s.error, t.buys, t.cursor]))
  check('...they are counted as left out, in the summary and the published file, and are not remembered as no pool', t.senders_unchecked === 65 && r.s.senders_unchecked === 65 && publicFile({ chain: 'base', state: r.state, list: one }).items[FAKE].senders_unchecked === 65 && t.non_pools.length === 65, JSON.stringify([t.senders_unchecked, t.non_pools.length]))
  const old = fakeNode({ head: 1200 + CONFIRMATIONS }), d2 = tmpdir()
  old.programs = false
  old.tx(1101, B1, [[USDC, B1, POOL, USDC_(10)], [FAKE, POOL, B1, TOK(10)]])
  const r2 = await run(old, d2, { list: one })
  check('...and a node that takes no call without a contract is read by Multicall3', !r2.s.error && r2.state.tokens[FAKE].buys === 1, r2.s.error)
  fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(d2, { recursive: true, force: true })
}
{
  // A ledger that cannot be written: the window is not committed, so no purchase is counted without its line.
  const node = fakeNode({ head: 2000 + CONFIRMATIONS })
  story(node)
  const dir = tmpdir()
  fs.mkdirSync(path.join(dir, LEDGER_FILE)) // a directory where the file goes: every append fails
  const { s, state } = await run(node, dir)
  const t = state.tokens[FAKE]
  check('a ledger that cannot be written: an error, no buy counted, the cursor where it was', Boolean(s.error) && t.buys === 0 && t.buyers.length === 0 && t.cursor < 1100, JSON.stringify({ e: s.error, buys: t.buys, cursor: t.cursor }))
  check('...and the error names no address', !PRIVATE.some((a) => String(s.error).toLowerCase().includes(a.slice(2))))
  fs.rmSync(dir, { recursive: true, force: true })
}

{
  // Nothing that serves, publishes or logs reads the ledger: only the collector names it (and its tests and locks).
  const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..')
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.name === 'node_modules' || e.name.startsWith('.') ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : /\.(mjs|js|cjs|sh|service|py)$/.test(e.name) ? [path.join(d, e.name)] : [])
  const all = ['apps', 'scripts', 'evm', 'deployment', 'packages'].filter((d) => fs.existsSync(path.join(ROOT, d))).flatMap((d) => walk(path.join(ROOT, d)))
  const named = all.filter((p) => !/\.test\.mjs$/.test(p) && path.basename(p) !== 'impostor-buyers.mjs' && /LEDGER_FILE|impostor-buyers\.ledger/.test(fs.readFileSync(p, 'utf8')))
  check('no program but the collector names the ledger: the site, the bot and every publisher never read it', all.length > 100 && all.some((p) => p.endsWith('stocks-web.mjs')) && named.length === 0, named.join(','))
}

console.log('no address but the look-alike\'s in anything published')
{
  const node = fakeNode({ head: 2000 + CONFIRMATIONS })
  story(node)
  const dir = tmpdir()
  const { s, state } = await run(node, dir)
  writePublic(dir, publicFile({ chain: 'base', chainId: 8453, state, list }))
  const text = fs.readFileSync(path.join(dir, PUBLIC_FILE), 'utf8') + JSON.stringify(s)
  const found = PRIVATE.filter((a) => text.toLowerCase().includes(a.slice(2)))
  check('no buyer, router, pool, LP or deployer address in the published file or the journal line', found.length === 0, found.join(','))
  const others = (text.match(/0x[0-9a-f]{40}/gi) || []).filter((a) => a.toLowerCase() !== FAKE)
  check('...and no 0x-address at all but the look-alike\'s own key', others.length === 0, others.join(','))
  check('...nor a buyer\'s keyed hash', !state.tokens[FAKE].buyers.some((h) => text.includes(h)))
  const priv = fs.readFileSync(path.join(dir, STATE_FILE), 'utf8')
  check('the private state keeps buyers as keyed hashes, never addresses', ![B1, B2, B3, W, LP, ROUTER, TAXW].some((a) => priv.includes(a.slice(2))) && state.tokens[FAKE].buyers.length === 3)
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('the second count: likely real buyers (11.12), v2 pools, the creator from the chain')
const ZERO_ = '0x' + '0'.repeat(40)
const CR = A('c0'), K1 = A('c1'), RT = A('d1'), SLOW = A('d2'), BOT = A('d3'), REAL = A('d4'), REAL2 = A('d5'), REAL3 = A('d6')
const P2 = A('2d'), PV2 = A('2e'), PAERO = A('2f')
const UNI_V2 = V2_FACTORIES.base.find((f) => f.by === 'pair').address, AERO_V2 = V2_FACTORIES.base.find((f) => f.by === 'stable').address
const PRIVATE2 = [CR, K1, RT, SLOW, BOT, REAL, REAL2, REAL3, P2, PV2, PAERO]
const list2 = [{ address: FAKE2, deployer: null }]
/** The second look-alike's story: a creator, its wallet, a round trip, a slow seller, a bot, three holders (v3, v2, Aerodrome v2). */
function story2 (node) {
  const set = (to, sel, v) => node.set(to, '0x' + sel, v)
  set(P2, SEL.token0, a32(FAKE2)); set(P2, SEL.token1, a32(USDC)); set(P2, POOL_SEL.factory, a32(UNI)); set(P2, POOL_SEL.fee, w(3000))
  node.set(UNI, '0x' + SEL.getPoolByFee + a32(FAKE2) + a32(USDC) + w(3000), a32(P2))
  set(PV2, SEL.token0, a32(FAKE2)); set(PV2, SEL.token1, a32(USDC)); set(PV2, POOL_SEL.factory, a32(UNI_V2))
  node.set(UNI_V2, '0x' + SEL.getPair + a32(FAKE2) + a32(USDC), a32(PV2))
  set(PAERO, SEL.token0, a32(FAKE2)); set(PAERO, SEL.token1, a32(USDC)); set(PAERO, POOL_SEL.factory, a32(AERO_V2)); set(PAERO, POOL_SEL.stable, w(1))
  node.set(AERO_V2, '0x' + SEL.getPoolByStable + a32(FAKE2) + a32(USDC) + w(1), a32(PAERO))
  const buy = (block, who, usd, pool = P2) => node.tx(block, who, [[USDC, who, pool, USDC_(usd)], [FAKE2, pool, who, TOK(usd)]])
  const sell = (block, who, n) => node.tx(block, who, [[FAKE2, who, P2, TOK(n)], [USDC, P2, who, USDC_(n / 2)]])
  node.tx(1000, CR, [[FAKE2, ZERO_, CR, TOK(1_000_000)]]) // the creation: its first mint goes to the creator
  node.tx(1010, CR, [[FAKE2, CR, K1, TOK(1000)]]) // the creator's own wallet
  buy(1100, K1, 11)
  buy(1200, RT, 22); sell(1300, RT, 22) // 200 blocks, 400 s: a round trip
  buy(1200, SLOW, 33); sell(1200 + 1900, SLOW, 33) // 1,900 blocks, 3,800 s: past the hour
  buy(1400, BOT, 44); sell(1400, BOT, 44) // one block
  buy(1500, REAL, 55)
  buy(1600, REAL2, 66, PV2) // a Uniswap v2 pair
  buy(1700, REAL3, 77, PAERO) // an Aerodrome stable v2 pool
}
{
  // The rules alone.
  const t = ensureHonest({})
  noteTrade(t, 'a', 'buy', { ts: 1000, block: 1, usd: 5 }); noteTrade(t, 'a', 'sell', { ts: 1000 + ROUND_TRIP_S, block: 9 })
  noteTrade(t, 'b', 'buy', { ts: 1000, block: 1, usd: 5 }); noteTrade(t, 'b', 'sell', { ts: 1001 + ROUND_TRIP_S, block: 9 })
  noteTrade(t, 'c', 'sell', { ts: 500, block: 1 }); noteTrade(t, 'c', 'buy', { ts: 900, block: 2, usd: 1 })
  noteTrade(t, 'd', 'buy', { ts: null, block: 7, usd: 1 }); noteTrade(t, 'd', 'sell', { ts: null, block: 7 })
  for (let i = 0; i <= BOT_TRADES; i++) noteTrade(t, 'e', i % 2 ? 'sell' : 'buy', { ts: i * 86400, block: i, usd: 1 })
  noteTrade(t, 'f', 'buy', { ts: 1, block: 1, usd: 3 }); addKin(t, 'f')
  noteTrade(t, 'g', 'sell', { ts: 1, block: 1 })
  const h = honestOf(t)
  check('a buy and a sale within the hour (either order) is a round trip; a second past it is not', excludedWhy(t.wallets.a, false) === 'round_trip' && excludedWhy(t.wallets.b, false) === null && excludedWhy(t.wallets.c, false) === 'round_trip')
  check('a buy and a sale in one block is a bot, times or not; so is a wallet past BOT_TRADES trades', excludedWhy(t.wallets.d, false) === 'bot' && t.wallets.e.bot === 1 && excludedWhy(t.wallets.e, false) === 'bot')
  check('the creator\'s wallet is left out first; a wallet that only sold is not judged', h.excluded.creator === 1 && h.wallets.has('b') && !h.wallets.has('g') && h.wallets.size === 1 && h.usd === 5, JSON.stringify(h.excluded))
  const mv = (tx, token, from, to, value, block = 5) => ({ tx, token, from, to, value, block, ts: null })
  const isPool = (tok, a) => a === POOL
  const sold = salesIn([mv('1', FAKE, B1, ROUTER, 5n), mv('1', FAKE, ROUTER, POOL, 5n), mv('2', FAKE, POOL, B2, 5n)], isPool)
  check('a sale: a pool received it; the seller is the wallet, never the router that passed it on', sold.length === 1 && sold[0].seller === B1)
  const tk = ensureHonest({})
  const mint = kinFrom([mv('m', FAKE, ZERO_, CR, 9n, 3), mv('p', FAKE, CR, K1, 1n), mv('q', FAKE, K1, POOL, 1n), mv('q', FAKE, POOL, B1, 1n)], tk, FAKE, { isPool, keyOf: (a) => a })
  check('the first mint\'s recipient and a plain transfer from it are the creator\'s; a pool trade passes nothing on', mint?.tx === 'm' && tk.kin.includes(CR) && tk.kin.includes(K1) && !tk.kin.includes(B1))
  check('a log time of 0 (a node with none) is unknown, not 1970', transferOf({ address: FAKE, topics: [TRANSFER, topic(POOL), topic(B1)], data: '0x' + w(5), blockNumber: '0x10', transactionHash: txh(1), blockTimestamp: '0x0' }, new Set([FAKE])).ts === null)
}
{
  const node = fakeNode({ head: 3200 + CONFIRMATIONS })
  story2(node)
  const dir = tmpdir()
  const go = () => { const state = readState(dir, 'base'); return runBuyers({ chain: 'base', dir, list: list2, state, fetchImpl: node.fetch, env: {}, sleep: noSleep, paceMs: 0, now: () => Date.parse('2026-12-11T12:00:00Z') }).then((s) => { writeState(dir, state); return { s, state } }) }
  const r1 = await go()
  const r2 = await go() // the creator is asked once its first mint was read
  const f = publicFile({ chain: 'base', state: r2.state, list: list2 })
  const it = f.items[FAKE2]
  check('v2 pairs are pools: a Uniswap v2 and an Aerodrome stable pool, their factories agreeing', r1.state.tokens[FAKE2].pools[PV2]?.v2 === true && r1.state.tokens[FAKE2].pools[PAERO]?.v2 === true, JSON.stringify(Object.keys(r1.state.tokens[FAKE2].pools)))
  check('wallets that bought: every one, the creator\'s, the round trip and the bot included (as before)', it.buyers === 7 && it.buys === 7 && Math.abs(it.usd_spent - (11 + 22 + 33 + 44 + 55 + 66 + 77)) < 0.02, JSON.stringify(it))
  check('likely real buyers: no round trip, no bot, not the creator\'s; their dollars only', it.likely_real_buyers === 4 && it.likely_real_buys === 4 && Math.abs(it.likely_real_usd - (33 + 55 + 66 + 77)) < 0.02, JSON.stringify(it))
  check('...and how many each rule left out', it.left_out && it.left_out.creator === 1 && it.left_out.bot === 1 && it.left_out.round_trip === 1 && f.totals.likely_real_buyers === 4 && Math.abs(f.totals.likely_real_usd - it.likely_real_usd) < 0.01, JSON.stringify(it.left_out))
  const creators = readCreators(dir, 'base')
  check('the creator, read once from its creation transaction, kept privately beside the state', creators[FAKE2]?.creator === CR && creators[FAKE2].how === 'creation' && r2.s.creators_found === 1 && r1.s.creators_found === 0)
  const st = fs.statSync(path.join(dir, CREATORS_FILE))
  check('...its file for its owner only', process.platform === 'win32' || (st.mode & 0o077) === 0)
  const callsBefore = node.calls.length
  const r3 = await go()
  check('...and never asked again', r3.s.creators_found === 0 && !node.calls.slice(callsBefore).some((c) => c.method === 'eth_getTransactionReceipt'))
  writePublic(dir, f)
  const text = fs.readFileSync(path.join(dir, PUBLIC_FILE), 'utf8') + JSON.stringify(r2.s)
  check('no creator, wallet or pool address in the published file or the journal line', !PRIVATE2.some((a) => text.toLowerCase().includes(a.slice(2))))
  const priv = fs.readFileSync(path.join(dir, STATE_FILE), 'utf8')
  check('the private state keeps wallets and the creator\'s as keyed hashes, never addresses', !PRIVATE2.filter((a) => ![P2, PV2, PAERO].includes(a)).some((a) => priv.includes(a.slice(2))))
  // ---- A state from before the second count: read again, the first count untouched.
  const done = JSON.parse(priv)
  const before = publicFile({ chain: 'base', state: done, list: list2 }).items[FAKE2]
  const lines = () => fs.readFileSync(path.join(dir, LEDGER_FILE), 'utf8').split('\n').filter(Boolean).length
  const ledgerBefore = lines()
  const old = JSON.parse(priv)
  delete old.honest_schema
  const t = old.tokens[FAKE2]
  // Before v2 factories: the v2 buys were never counted (nor their sender asked as a v2 pair).
  delete t.pools[PV2]; delete t.pools[PAERO]
  t.buys -= 2; t.usd_spent = Math.round((t.usd_spent - 66 - 77) * 100) / 100; t.buyers = t.buyers.filter((h) => h !== keyed(old.salt, REAL2) && h !== keyed(old.salt, REAL3))
  delete t.wallets; delete t.kin; delete t.first_mint
  fs.writeFileSync(path.join(dir, STATE_FILE), JSON.stringify(old))
  // ...nor written to the ledger.
  const NL = String.fromCharCode(10)
  const kept = fs.readFileSync(path.join(dir, LEDGER_FILE), 'utf8').split(NL).filter(Boolean).filter((l) => ![REAL2, REAL3].includes(JSON.parse(l).buyer))
  fs.writeFileSync(path.join(dir, LEDGER_FILE), kept.join(NL) + NL); old.ledger_bytes = fs.statSync(path.join(dir, LEDGER_FILE)).size
  fs.writeFileSync(path.join(dir, STATE_FILE), JSON.stringify(old))
  const cut = await (async () => { const state = readState(dir, 'base'); const s = await runBuyers({ chain: 'base', dir, list: list2, state, fetchImpl: node.fetch, env: { STP_LOGS_RANGE_BASE: '200' }, sleep: noSleep, paceMs: 0, budget: { calls: 12, ms: 60e3, bisects: 0 }, now: () => Date.parse('2026-12-11T12:00:00Z') }); writeState(dir, state); return { s, state } })()
  const mid = publicFile({ chain: 'base', state: cut.state, list: list2 }).items[FAKE2]
  check('an old state is read again from the first block, its second count null meanwhile', cut.s.reread === 1 && mid.rereading === true && mid.likely_real_buyers === null && mid.likely_real_usd === null && cut.state.tokens[FAKE2].rescan_to === 3200, JSON.stringify({ s: cut.s, mid }))
  let last
  for (let i = 0; i < 6; i++) last = await go()
  const after = publicFile({ chain: 'base', state: last.state, list: list2 }).items[FAKE2]
  check('...once read again: the first count as before (the v2 buys it missed now in it), nothing counted twice', after.buys === before.buys && after.buyers === before.buyers && Math.abs(after.usd_spent - before.usd_spent) < 0.02 && !after.rereading, JSON.stringify([before, after]))
  check('...the second count as a fresh run gives it', after.likely_real_buyers === 4 && Math.abs(after.likely_real_usd - before.likely_real_usd) < 0.02 && JSON.stringify(after.left_out) === JSON.stringify(before.left_out))
  check('...and the ledger gained only the buys it never had (the v2 ones), none twice', kept.length === ledgerBefore - 2 && lines() === ledgerBefore, `${ledgerBefore} then ${lines()}`)
  fs.rmSync(dir, { recursive: true, force: true })
}

{
  // While a look-alike is read again, a row the whole ledger already has is not written, wherever in the file it is.
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ib-known-'))
  const row = (tx) => ({ chain: 'base', token: '0x' + 'a'.repeat(40), tx, block: 1, buyer: null })
  appendLedger(d, [row('0x01'), row('0x02')])
  const size = fs.statSync(path.join(d, LEDGER_FILE)).size
  const known = ledgerKeys(d)
  const after = appendLedger(d, [row('0x01'), row('0x03')], size, known)
  const lines = fs.readFileSync(path.join(d, LEDGER_FILE), 'utf8').trim().split(String.fromCharCode(10)).map((l) => JSON.parse(l).tx)
  check('a re-read writes only the rows the whole ledger lacks, and remembers them', lines.join() === '0x01,0x02,0x03' && after > size && known.has(ledgerKey(row('0x03'))), lines.join())
  fs.rmSync(d, { recursive: true, force: true })
}
{
  // A buy split across a pool the old count knew and a v2 pair found since (an aggregator's route), before the old
  // cursor: the old count took it once, by its known leg. Read again, it is not counted a second time (12.12 recheck).
  const node = fakeNode({ head: 2000 + CONFIRMATIONS })
  const set = (to, sel, v) => node.set(to, '0x' + sel, v)
  set(P2, SEL.token0, a32(FAKE2)); set(P2, SEL.token1, a32(USDC)); set(P2, POOL_SEL.factory, a32(UNI)); set(P2, POOL_SEL.fee, w(3000))
  node.set(UNI, '0x' + SEL.getPoolByFee + a32(FAKE2) + a32(USDC) + w(3000), a32(P2))
  set(PV2, SEL.token0, a32(FAKE2)); set(PV2, SEL.token1, a32(USDC)); set(PV2, POOL_SEL.factory, a32(UNI_V2))
  node.tx(1000, CR, [[FAKE2, ZERO_, CR, TOK(1_000_000)]])
  node.tx(1500, REAL, [[USDC, REAL, P2, USDC_(30)], [FAKE2, P2, REAL, TOK(30)], [USDC, REAL, PV2, USDC_(20)], [FAKE2, PV2, REAL, TOK(20)]])
  node.tx(1600, REAL2, [[USDC, REAL2, PV2, USDC_(9)], [FAKE2, PV2, REAL2, TOK(9)]])
  const dir = tmpdir()
  const go = () => { const state = readState(dir, 'base'); return runBuyers({ chain: 'base', dir, list: list2, state, fetchImpl: node.fetch, env: {}, sleep: noSleep, paceMs: 0, now: () => Date.parse('2026-12-11T12:00:00Z') }).then((s) => { writeState(dir, state); return { s, state } }) }
  await go() // the old count: the v2 factory does not know the pair yet, so only the split buy's known leg counts
  const lines = () => fs.readFileSync(path.join(dir, LEDGER_FILE), 'utf8').split(String.fromCharCode(10)).filter(Boolean).length
  const t0 = readState(dir, 'base').tokens[FAKE2], n0 = lines()
  node.set(UNI_V2, '0x' + SEL.getPair + a32(FAKE2) + a32(USDC), a32(PV2))
  const old = JSON.parse(fs.readFileSync(path.join(dir, STATE_FILE), 'utf8')); delete old.honest_schema
  fs.writeFileSync(path.join(dir, STATE_FILE), JSON.stringify(old))
  const { state } = await go()
  const t = state.tokens[FAKE2]
  check('a buy split between a known pool and a v2 pair found since is not counted again; a v2-only buy is new', t0.buys === 1 && t.buys === 2 && Math.abs(t.usd_spent - (t0.usd_spent + 9)) < 0.01 && t.rescan_to == null && lines() === n0 + 1, JSON.stringify({ before: [t0.buys, t0.usd_spent, n0], after: [t.buys, t.usd_spent, lines()] }))
  fs.rmSync(dir, { recursive: true, force: true })
}
check('the hourly budget is bounded', RUN_BUDGET.calls <= 500 && RUN_BUDGET.ms <= 5 * 60e3)
console.log('a node behind the pinned block is asked again (peg audit follow-up, 12.12)')
{
  const N1 = 'https://n1.example', N2 = 'https://n2.example'
  const mk = (behind) => {
    const asked = [], slept = []
    let left = behind
    const ask = rpcClient({ fetchImpl: async (u) => { asked.push(u); if (u === N1 && left > 0) { left--; return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'block not found' } }) } } return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result: u === N1 ? '0xa' : '0xb' }) } }, urls: [N1, N2], budget: { calls: 50, spent: 0 }, sleep: async (ms) => { slept.push(ms) }, paceMs: 0 })
    return { ask, asked, slept }
  }
  let c = mk(2)
  check('"block not found" twice, then an answer, all from the same node, a short pause between', (await c.ask('eth_call', [{}, '0x10'])) === '0xa' && c.asked.length === 3 && c.asked.every((u) => u === N1) && c.slept.length === 2 && c.slept.every((ms) => ms > 0 && ms <= 1000), JSON.stringify(c))
  c = mk(99)
  check('...a node that stays behind: three tries in all, then the next node', (await c.ask('eth_call', [{}, '0x10'])) === '0xb' && c.asked.filter((u) => u === N1).length === 3 && c.asked[3] === N2, JSON.stringify(c.asked))
}


console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
