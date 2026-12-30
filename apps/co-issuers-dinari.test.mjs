// apps/co-issuers-dinari.test.mjs: Dinari's dShares beside Coinbase's list on Base. First the reader against a fake
// Base node (evm/core/stocks/registries.mjs readDinari: the factory's storage at one finalized block), then the site:
// the three threat questions of a verdict change, each a case here.
//   1. a real Dinari token is never called an impostor, and Coinbase's own token is never called Dinari's;
//   2. a token that copies a ticker but is on neither list is still caught;
//   3. a Dinari list that is stale or unreachable makes the answer say it cannot tell, never "not the issuer's".
// Synthetic fixtures only.
//
// Run: node apps/co-issuers-dinari.test.mjs
import { tempDir } from '../scripts/lib/test-tmp.mjs' // removed on exit, red or green (scripts/run-tests.mjs fails a leftover)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Ajv from 'ajv'
import addFormats from 'ajv-formats'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, readDinari, readDinariLengths, readCoinbase, operatorOf, cappedJson, DINARI_FACTORY, DINARI_STORAGE_SLOT, DINARI_RPCS, DINARI_MAX, addressWord, abiString, tickerShape, scrubUrls } from '../evm/core/stocks/registries.mjs'
import { coListEveryMs, coListFreshS, coListCheck } from '../evm/core/stocks/issuers.mjs'
// Dinari's own cadence (10.12): a full read every 24 hours (fresh for as long), a length check every 15 min.
const CO_LIST_EVERY_MS = coListEveryMs('dinari'), CO_LIST_FRESH_S = coListFreshS('dinari'), CHECK_MS = coListCheck('dinari').every_ms
import { CO_READERS } from './stocks-co-issuers.mjs'
import { ISSUER_LABEL as PAGE_ISSUER_LABEL } from './stocks-token-page.mjs'
import { ISSUER_LABEL as VERIFY_ISSUER_LABEL } from '../evm/core/stocks/verify.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'
import { CONTRACT_TEXT_NOTE } from '../evm/core/stocks/untrusted-text.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); console.log(l)
  stopAtExpect(l) // under a mutation lock, the required line ends the run (scripts/lib/stop-at-expect.mjs)
}
const a = (n) => '0x' + n.toString(16).padStart(2, '0').repeat(20)
const W = (n) => n.toString(16).padStart(64, '0')
const sel = (s) => Buffer.from(keccak_256(Buffer.from(s))).subarray(0, 4).toString('hex')
const abiStr = (s) => { const b = Buffer.from(s, 'utf8'); return '0x' + W(32n) + W(BigInt(b.length)) + b.toString('hex').padEnd(Math.ceil(b.length / 32) * 64, '0') }
const FACTORY = DINARI_FACTORY[8453]
const S = DINARI_STORAGE_SLOT
const BASE_SLOT = BigInt('0x' + Buffer.from(keccak_256(Buffer.from(W(S + 5n), 'hex'))).toString('hex'))
const WRAPPED_SLOT = BigInt('0x' + Buffer.from(keccak_256(Buffer.from(W(S + 3n), 'hex'))).toString('hex'))
// Each dShare's wrapped one (AAPL.dw over AAPL), unless a test names its own: an ERC-4626 whose asset() is the dShare.
const wrappedOf = (world) => world.wrappedTokens || world.tokens.map((t, i) => ({ address: a(0x90 + i), symbol: typeof t.symbol === 'string' ? t.symbol + '.dw' : null, name: 'Wrapped ' + t.name, asset: t.address }))

/**
 * A fake Base node that answers JSON-RPC batches as a node does for Dinari's factory: the dShares array in storage,
 * isTokenDShare, and symbol() / name() of each token. `world` is changed by the tests.
 */
function fakeNode (world) {
  const calls = []
  const answer = ({ id, method, params }) => {
    calls.push({ method, params })
    if (world.down) return { id, error: { code: -32000, message: 'down' } }
    if (method === 'eth_chainId') return { id, result: world.chainId || '0x2105' }
    // A finalized block's time: twenty minutes before the world's clock (Base's finalized block trails the head), or as set.
    if (method === 'eth_getBlockByNumber') return { id, result: params[0] === 'finalized' ? { number: world.finalized || '0x100', ...(world.noTime ? {} : { timestamp: world.finalizedTime || '0x' + Math.floor(((world.clock ? world.clock() : Date.now()) - 20 * 60e3) / 1000).toString(16) }) } : null }
    if (method === 'eth_getStorageAt') {
      const [to, slot] = params
      if (to !== FACTORY) return { id, result: '0x' + W(0n) }
      const k = BigInt(slot)
      if (k === S + 5n) return { id, result: '0x' + W(BigInt(world.lenD ?? world.tokens.length)) }
      if (k === S + 3n) return { id, result: '0x' + W(BigInt(world.wrapped ?? wrappedOf(world).length)) }
      const j = k - WRAPPED_SLOT
      if (j >= 0n && j < BigInt(wrappedOf(world).length)) return { id, result: '0x' + W(BigInt(wrappedOf(world)[Number(j)].address)) }
      const i = k - BASE_SLOT
      if (i >= 0n && i < BigInt(world.tokens.length)) return { id, result: world.slotWord ? world.slotWord(Number(i)) : '0x' + W(BigInt(world.tokens[Number(i)].address)) }
      return { id, result: '0x' + W(0n) }
    }
    if (method === 'eth_call') {
      const { to, data } = params[0]
      if (to === FACTORY && data.startsWith('0x' + sel('isTokenDShare(address)'))) {
        const asked = '0x' + data.slice(-40)
        const yes = world.layoutMoved ? false : world.tokens.some((t) => t.address === asked)
        return { id, result: '0x' + W(yes ? 1n : 0n) }
      }
      const t = world.tokens.find((x) => x.address === to) || wrappedOf(world).find((x) => x.address === to)
      if (!t) return { id, error: { code: 3, message: 'execution reverted' } }
      if (data === '0x' + sel('asset()')) return t.asset ? { id, result: '0x' + W(BigInt(t.asset)) } : { id, error: { code: 3, message: 'execution reverted' } }
      if (data === '0x' + sel('symbol()')) return t.symbol == null ? { id, error: { code: 3, message: 'execution reverted' } } : { id, result: abiStr(t.symbol) }
      if (data === '0x' + sel('name()')) return { id, result: abiStr(t.name) }
    }
    return { id, error: { code: -32601, message: 'no such method' } }
  }
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    const out = body.map(answer)
    // A node that leaves out one answer of a batch of labels: a label that would read as null if a gap were filled.
    if (world.dropOne && out.length > 1 && body.some((c) => c.method === 'eth_call' && c.params[0].data === '0x' + sel('symbol()'))) out.pop()
    return { ok: true, status: 200, json: async () => out }
  }
  return { fetchImpl, calls }
}

const NVDA_D = a(0x61), TSLA_D = a(0x62), SPY_D = a(0x63)
const dinariTokens = () => [
  { address: NVDA_D, symbol: 'NVDA', name: 'NVIDIA Corporation - Dinari' },
  { address: TSLA_D, symbol: 'TSLA', name: 'Tesla, Inc. - Dinari' },
  { address: SPY_D, symbol: 'SPY', name: 'SPDR S&P 500 ETF Trust - Dinari' },
]

console.log('the reader: Dinari\'s factory on Base, at one finalized block')
{
  const world = { tokens: dinariTokens() }
  const node = fakeNode(world)
  const recs = await readDinari(node.fetchImpl, { chainId: 8453, paceMs: 0 })
  check('every dShare in the factory\'s storage is read, in order, with its symbol and name, then every wrapped one', recs.length === 6 && recs[0].address === NVDA_D && recs[0].symbol === 'NVDA' && recs[2].name === 'SPDR S&P 500 ETF Trust - Dinari' && recs[3].address === a(0x90) && recs[3].symbol === 'NVDA.dw' && recs[5].name === 'Wrapped SPDR S&P 500 ETF Trust - Dinari')
  check('each record is Dinari\'s, a stock with no price, no supply claim and no multiplier claim', recs.every((r) => r.issuer === 'dinari' && r.chain_id === 8453 && r.reference === null && r.supply_known === false && r.multiplier === null && r.isin === null))
  // The factory publishes no pause state: the record says null, unknown, never []. pausedOf() also reads a stored [] of
  // Dinari's as null (a list kept from before 15.12), so the passport alone cannot tell; the record itself must.
  check('...and no pause state: paused is null on each record, never [] (not paused)', recs.every((r) => r.paused === null), JSON.stringify(recs.map((r) => r.paused)))
  const blocks = node.calls.filter((c) => c.method !== 'eth_getBlockByNumber' && c.method !== 'eth_chainId').map((c) => c.params[c.params.length - 1])
  check('every read after the first is pinned to the finalized block it asked for, never the head', blocks.length > 0 && blocks.every((b) => b === '0x100') && node.calls.some((c) => c.method === 'eth_getBlockByNumber' && c.params[0] === 'finalized'))
  check('the source is the factory, on an explorer', recs.source === 'https://basescan.org/address/' + FACTORY && recs.block === 256)
  check('the default nodes are keyless public ones, and not an issuer\'s own first', DINARI_RPCS[8453][0].url === 'https://base-rpc.publicnode.com')
  // Pinned by hand from Dinari's release file and sbt-contracts' DShareFactory.sol, not from the module under test.
  check('the factory and its storage slot are the ones pinned from Dinari\'s own release and source', FACTORY === '0xbce6410a175a1c9b1a25d38d7e1a900f8393bc4d' && S === 0x624c7938caaf85453d1e344eb5510e0efc5d0cf6f1e8d4a400187ed89d63af00n)

  // `why`, when given, is what the reading node itself must say: the second node would catch most of these too, and the
  // reader's own check is what is under test here.
  const fails = async (w, label, why = /dinari/) => {
    try { await readDinari(fakeNode(w).fetchImpl, { chainId: 8453, paceMs: 0, rpcUrls: ['https://node.test'] }); check(label, false, 'it read') } catch (e) { check(label, /dinari/.test(e.message) && why.test(e.message), e.message) }
  }
  await fails({ tokens: dinariTokens(), wrapped: 2 }, 'a wrapped set of another size is not the layout pinned here: thrown', /wrapped dShares: not the layout pinned here/)
  await fails({ tokens: [] }, 'an empty factory is thrown, never an empty list', /holds 0 dShares/)
  // Outside review, 09.12: the counts are words from a node's storage; past DINARI_MAX the read stops before any slot.
  {
    const w = { tokens: dinariTokens(), lenD: DINARI_MAX + 1, wrapped: DINARI_MAX + 1 }
    const nd = fakeNode(w)
    let m = null
    try { await readDinari(nd.fetchImpl, { chainId: 8453, paceMs: 0, rpcUrls: ['https://node.test'] }) } catch (e) { m = e.message }
    const slotReads = nd.calls.filter((c) => c.method === 'eth_getStorageAt' && BigInt(c.params[1]) !== S + 5n && BigInt(c.params[1]) !== S + 3n).length
    check('a count past DINARI_MAX read from storage is thrown before any slot is read', m !== null && new RegExp('holds ' + (DINARI_MAX + 1) + ' dShares').test(m) && slotReads === 0, JSON.stringify([m, slotReads]))
  }
  await fails({ tokens: dinariTokens(), slotWord: (i) => (i === 1 ? '0x' + 'ff'.repeat(32) : '0x' + W(BigInt(dinariTokens()[i].address))) }, 'a slot that is not a clean address is thrown')
  await fails({ tokens: dinariTokens(), slotWord: () => '0x' + W(BigInt(NVDA_D)) }, 'an address listed twice is thrown', /listed twice/)
  // The wrapped set: each one an ERC-4626 over a dShare of the set, each its own (the factory has no isTokenWrappedDShare).
  const wrapsWrong = (asset) => dinariTokens().map((t, k) => ({ address: a(0x90 + k), symbol: t.symbol + '.dw', name: 'Wrapped ' + t.name, asset: asset(t, k) }))
  await fails({ tokens: dinariTokens(), wrappedTokens: wrapsWrong((t, k) => (k === 1 ? a(0x7e) : t.address)) }, 'a wrapped dShare over a token that is not a dShare of the set is thrown', /does not wrap a dShare of the set/)
  await fails({ tokens: dinariTokens(), wrappedTokens: wrapsWrong(() => NVDA_D) }, 'two wrapped dShares over one dShare are thrown', /two that wrap one/)
  await fails({ tokens: dinariTokens(), wrappedTokens: wrapsWrong((t, k) => (k === 2 ? null : t.address)) }, 'a wrapped dShare whose asset() does not read is thrown', /asset/)
  await fails({ tokens: dinariTokens(), wrappedTokens: dinariTokens().map((t) => ({ ...t, asset: t.address })) }, 'a wrapped slot that repeats a dShare is thrown', /listed twice/)
  await fails({ tokens: dinariTokens(), layoutMoved: true }, 'the factory not calling what was read a dShare (an upgrade moved the storage) is thrown', /storage layout is not the one pinned here/)
  await fails({ tokens: dinariTokens(), dropOne: true }, 'a batch with an answer missing is thrown')
  await fails({ tokens: dinariTokens(), down: true }, 'a node that errors is thrown')

  const noSym = dinariTokens(); noSym[1].symbol = null
  const r2 = await readDinari(fakeNode({ tokens: noSym }).fetchImpl, { chainId: 8453, paceMs: 0 })
  check('a token whose symbol does not read keeps its place on the list, with a null symbol', r2.length === 6 && r2[1].symbol === null && r2[1].name === 'Tesla, Inc. - Dinari')

  // The free nodes first, in turn; the host's keyed node last, a reserve (owner, 10.12).
  check('the free nodes, in order: publicnode, Pocket, 1RPC, Blast, base.org; each its own operator; no Tenderly', DINARI_RPCS[8453].map((n) => new URL(n.url).host).join() === 'base-rpc.publicnode.com,base.api.pocket.network,1rpc.io,base-mainnet.public.blastapi.io,mainnet.base.org' && new Set(DINARI_RPCS[8453].map((n) => operatorOf(new URL(n.url).hostname))).size === 5 && !DINARI_RPCS[8453].some((n) => /tenderly/.test(n.url)) && DINARI_RPCS[8453].every((n) => n.paceMs >= 250))
  const seen = []
  const good = fakeNode({ tokens: dinariTokens() })
  const routed = async (url, init) => { seen.push(new URL(url).host); return good.fetchImpl(url, init) }
  const r3 = await readDinari(routed, { chainId: 8453, paceMs: 0, rpcUrls: ['https://host-node.test/key-in-path'] })
  check("a free node reads and a free node of another operator confirms: the host's node is never asked while they answer", r3.length === 6 && seen[0] === 'base-rpc.publicnode.com' && seen.includes('base.api.pocket.network') && !seen.includes('host-node.test') && r3.confirmed_by === 'pocket.network', seen.join())
  const seen2 = []
  const freeDown = async (url, init) => { seen2.push(new URL(url).host); return url.startsWith('https://host-node.test') || url.startsWith('https://base-rpc.publicnode.com') ? good.fetchImpl(url, init) : { ok: false, status: 502, json: async () => ({}) } }
  const r4 = await readDinari(freeDown, { chainId: 8453, paceMs: 0, rpcUrls: ['https://host-node.test/key-in-path'] })
  check("...the host's node is asked last, after every free one", Array.isArray(r4) && seen2.indexOf('host-node.test') > seen2.lastIndexOf('mainnet.base.org') && seen2[0] === 'base-rpc.publicnode.com', seen2.join())
  {
    let msg = null
    try { await readDinari(async () => ({ ok: false, status: 502 }), { chainId: 8453, paceMs: 0, rpcUrls: ['https://host-node.test/secret-key'] }) } catch (e) { msg = e.message }
    check('when every node fails the error names the host\'s node by number and a public one by host, never a URL', msg !== null && /the host's node #1/.test(msg) && !/host-node|secret-key/.test(msg) && /base-rpc\.publicnode\.com/.test(msg), String(msg))
    msg = null
    try { await readDinari(async (url) => { throw new TypeError('fetch failed for ' + url) }, { chainId: 8453, paceMs: 0, rpcUrls: ['https://host-node.test/secret-key'] }) } catch (e) { msg = e.message }
    check('...and a fetch error that quotes the URL it failed on is scrubbed', msg !== null && !/secret-key|https:\/\//.test(msg) && /<url>/.test(msg), String(msg))
  }
  check('scrubUrls takes out every URL and leaves the rest', scrubUrls('a https://x.test/k?y=1 b wss://h:1/p') === 'a <url> b <url>')
  await fails({ tokens: dinariTokens(), chainId: '0x1' }, 'a node on another chain is thrown')

  // Two operators: the node that read the list and a node of another operator, at the same block.
  const byHost = (worlds) => {
    const nodes = Object.fromEntries(Object.entries(worlds).map(([h, w]) => [h, fakeNode(w)]))
    const fetchImpl = async (url, init) => { const n = nodes[new URL(url).hostname]; return n ? n.fetchImpl(url, init) : { ok: false, status: 502, json: async () => ({}) } }
    return { nodes, fetchImpl }
  }
  {
    const r = byHost({ 'base-rpc.publicnode.com': { tokens: dinariTokens() }, 'mainnet.base.org': { tokens: dinariTokens() } })
    const recs = await readDinari(r.fetchImpl, { chainId: 8453, paceMs: 0 })
    const asked = r.nodes['mainnet.base.org'].calls.filter((c) => c.method === 'eth_call' && c.params[0].to === FACTORY).map((c) => '0x' + c.params[0].data.slice(-40))
    const atBlock = r.nodes['mainnet.base.org'].calls.filter((c) => c.method !== 'eth_chainId' && c.method !== 'eth_getBlockByNumber').every((c) => c.params[c.params.length - 1] === '0x100')
    check('a list read at publicnode is confirmed at mainnet.base.org: isTokenDShare of every address, at the same block', recs.length === 6 && asked.length === 3 && [NVDA_D, TSLA_D, SPY_D].every((x) => asked.includes(x)) && atBlock)
  }
  {
    // The reading node lags: it names an old finalized block, and the second node, honest, is far ahead. Its list is not
    // confirmed; the second node reads instead, and the first (behind it, no harm) confirms at the newer block.
    const ahead = 0x100 + 601
    const r = byHost({ 'base-rpc.publicnode.com': { tokens: dinariTokens() }, 'mainnet.base.org': { tokens: dinariTokens(), finalized: '0x' + ahead.toString(16) } })
    let recs = null
    try { recs = await readDinari(r.fetchImpl, { chainId: 8453, paceMs: 0 }) } catch (e) { recs = e }
    check('a reading node whose finalized block lags the second node\'s by more than the skew is not confirmed: the list is read at the newer block', Array.isArray(recs) && recs.block === ahead, String(recs && (recs.message || recs.block)))
    const lagOnly = byHost({ 'base-rpc.publicnode.com': { tokens: dinariTokens() }, 'mainnet.base.org': { tokens: dinariTokens(), finalized: '0x' + ahead.toString(16), down: true } })
    let msg = null
    try { await readDinari(lagOnly.fetchImpl, { chainId: 8453, paceMs: 0 }) } catch (e) { msg = e.message }
    check('...and with no node to confirm or read instead: thrown, never the lagging list', msg !== null && /no node of another operator confirmed/.test(msg), String(msg))
    const r2 = byHost({ 'base-rpc.publicnode.com': { tokens: dinariTokens() }, 'mainnet.base.org': { tokens: dinariTokens(), finalized: '0x' + (0x100 + 600).toString(16) } })
    let in2 = null
    try { in2 = await readDinari(r2.fetchImpl, { chainId: 8453, paceMs: 0 }) } catch (e) { in2 = e }
    check('...within the skew the first node\'s read is confirmed', Array.isArray(in2) && in2.block === 0x100, String(in2 && (in2.message || in2.block)))
    const behind = byHost({ 'base-rpc.publicnode.com': { tokens: dinariTokens(), finalized: '0x1000' }, 'mainnet.base.org': { tokens: dinariTokens() } })
    let b = null
    try { b = await readDinari(behind.fetchImpl, { chainId: 8453, paceMs: 0 }) } catch (e) { b = e }
    check('...and a second node behind the reader confirms at the reader\'s block', Array.isArray(b) && b.block === 0x1000, String(b && (b.message || b.block)))
  }
  {
    const fewer = dinariTokens().slice(0, 2)
    const r = byHost({ 'base-rpc.publicnode.com': { tokens: dinariTokens() }, 'mainnet.base.org': { tokens: fewer } })
    let msg = null
    try { await readDinari(r.fetchImpl, { chainId: 8453, paceMs: 0 }); } catch (e) { msg = e.message }
    check('a second node that holds a different set at that block: thrown, naming both, never one node\'s list', msg !== null && /disagree/.test(msg), String(msg))
  }
  {
    const swapped = dinariTokens(); swapped[2] = { ...swapped[2], address: a(0x64) }
    const r = byHost({ 'base-rpc.publicnode.com': { tokens: dinariTokens() }, 'mainnet.base.org': { tokens: swapped } })
    let msg = null
    try { await readDinari(r.fetchImpl, { chainId: 8453, paceMs: 0 }) } catch (e) { msg = e.message }
    check('a second node of the same size whose factory does not call one read address a dShare: thrown', msg !== null && /disagree/.test(msg) && /does not call/.test(msg), String(msg))
  }
  {
    const more = [...dinariTokens(), { address: a(0x65), symbol: 'AAPL', name: 'Apple Inc. - Dinari' }]
    const r = byHost({ 'base-rpc.publicnode.com': { tokens: dinariTokens() }, 'mainnet.base.org': { tokens: more } })
    let msg = null
    try { await readDinari(r.fetchImpl, { chainId: 8453, paceMs: 0 }) } catch (e) { msg = e.message }
    check('a second node that holds more dShares at that block (every read one still a dShare): thrown', msg !== null && /disagree/.test(msg) && /holds 4 dShares/.test(msg), String(msg))
  }
  {
    // Outside review, 09.12: the second node's own dShare slots, compared one by one. Same size, every read address a
    // dShare there, the same wrapped set: only the slots differ (two swapped), and only that comparison can see it.
    const order = [1, 0, 2]
    const r = byHost({ 'base-rpc.publicnode.com': { tokens: dinariTokens() }, 'mainnet.base.org': { tokens: dinariTokens(), slotWord: (i) => '0x' + W(BigInt(dinariTokens()[order[i]].address)) } })
    let msg = null
    try { await readDinari(r.fetchImpl, { chainId: 8453, paceMs: 0 }) } catch (e) { msg = e.message }
    check('a second node whose own dShare slots are not the ones read (same size, all dShares): thrown', msg !== null && /disagree/.test(msg) && /dShare set is not the one read/.test(msg), String(msg))
  }
  {
    const r = byHost({ 'base-rpc.publicnode.com': { tokens: dinariTokens() }, 'mainnet.base.org': { tokens: dinariTokens(), chainId: '0x1' } })
    let msg = null
    try { await readDinari(r.fetchImpl, { chainId: 8453, paceMs: 0 }) } catch (e) { msg = e.message }
    check('a confirming node on another chain does not confirm', msg !== null && /no node of another operator confirmed/.test(msg) && /chain 0x1/.test(msg), String(msg))
  }
  {
    const r = byHost({ 'base-rpc.publicnode.com': { tokens: dinariTokens() }, 'mainnet.base.org': { tokens: dinariTokens(), down: true } })
    let msg = null
    try { await readDinari(r.fetchImpl, { chainId: 8453, paceMs: 0 }) } catch (e) { msg = e.message }
    check('a list no node of another operator confirms is thrown, never kept on one node\'s word', msg !== null && /no node of another operator confirmed/.test(msg), String(msg))
  }
  {
    // The host's own node (a keyed dRPC node) never confirms: the host's node lags, publicnode reads at the newer block, and
    // the confirmation comes from mainnet.base.org, never from drpc.org though it answers.
    const ahead = '0x' + (0x100 + 601).toString(16)
    const r = byHost({ 'lb.drpc.org': { tokens: dinariTokens() }, 'base-rpc.publicnode.com': { tokens: dinariTokens(), finalized: ahead }, 'mainnet.base.org': { tokens: dinariTokens(), finalized: ahead } })
    const recs = await readDinari(r.fetchImpl, { chainId: 8453, paceMs: 0, rpcUrls: ['https://lb.drpc.org/base/k3y'] })
    const atAhead = (n) => r.nodes[n].calls.some((c) => c.method !== 'eth_getBlockByNumber' && c.params && c.params[c.params.length - 1] === ahead)
    check("with the host's node set, a list read at publicnode is confirmed by mainnet.base.org, never by the host's drpc.org node", Array.isArray(recs) && recs.block === 0x100 + 601 && atAhead('mainnet.base.org') && !atAhead('lb.drpc.org'), String(recs && (recs.message || recs.block)))
    const r2 = byHost({ 'lb.drpc.org': { tokens: dinariTokens() }, 'base-rpc.publicnode.com': { tokens: dinariTokens(), finalized: ahead }, 'mainnet.base.org': { tokens: dinariTokens(), finalized: ahead, down: true } })
    let msg = null
    try { await readDinari(r2.fetchImpl, { chainId: 8453, paceMs: 0, rpcUrls: ['https://lb.drpc.org/base/k3y'] }) } catch (e) { msg = e.message }
    check("...and with base.org down, the host's node that answers does not confirm publicnode's read: thrown", msg !== null && /no node of another operator confirmed/.test(msg) && !/k3y|drpc/.test(msg), String(msg))
  }
  {
    // The host's node reads; a public one confirms. A host URL on publicnode's own host is publicnode, not a second operator.
    const r = byHost({ 'base-rpc.publicnode.com': { tokens: dinariTokens() }, 'mainnet.base.org': { tokens: dinariTokens(), down: true } })
    let msg = null
    try { await readDinari(r.fetchImpl, { chainId: 8453, paceMs: 0, rpcUrls: ['https://base-rpc.publicnode.com/my-key'] }) } catch (e) { msg = e.message }
    check('two URLs on one host are one operator: it does not confirm itself', msg !== null && /no node of another operator confirmed/.test(msg) && !/my-key/.test(msg), String(msg))
  }
  {
    // Another host of the same domain (base.publicnode.com beside base-rpc.publicnode.com) is the same operator too.
    const r = byHost({ 'base-rpc.publicnode.com': { tokens: dinariTokens() }, 'base.publicnode.com': { tokens: dinariTokens() }, 'mainnet.base.org': { tokens: dinariTokens(), down: true } })
    let msg = null
    try { await readDinari(r.fetchImpl, { chainId: 8453, paceMs: 0, rpcUrls: ['https://base.publicnode.com'] }) } catch (e) { msg = e.message }
    check('two hosts of one domain are one operator: publicnode does not confirm publicnode', msg !== null && /no node of another operator confirmed/.test(msg), String(msg))
    check('operatorOf: the registrable domain, a country domain keeps three labels, an IP is itself', operatorOf('base-rpc.publicnode.com') === 'publicnode.com' && operatorOf('Mainnet.Base.org.') === 'base.org' && operatorOf('rpc.example.co.uk') === 'example.co.uk' && operatorOf('10.0.0.1') === '10.0.0.1' && operatorOf('host-node.test') === 'host-node.test')
  }
  {
    // A node that answers a body past the cap: refused unparsed, the next node reads.
    const big = { ok: true, status: 200, headers: { get: () => null }, text: async () => '[' + ' '.repeat(2 * 1024 * 1024) + ']', json: async () => [] }
    let msg = null
    try { await readDinari(async () => big, { chainId: 8453, paceMs: 0, rpcUrls: ['https://node.test'] }) } catch (e) { msg = e.message }
    check('an RPC answer past its cap is refused unparsed', msg !== null && /body larger than expected/.test(msg), String(msg))
    const declared = { ok: true, status: 200, headers: { get: (k) => (k === 'content-length' ? String(20 * 1024 * 1024) : null) }, text: async () => { throw new Error('read') }, json: async () => ({ tokens: [] }) }
    let m2 = null
    try { await readCoinbase(async () => declared, { chainId: 8453 }) } catch (e) { m2 = e.message }
    check('a Coinbase list that declares a body past its cap is refused unread', m2 !== null && /body larger than expected/.test(m2), String(m2))
    const long = { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ tokens: [], pad: 'x'.repeat(9 * 1024 * 1024) }), json: async () => ({ tokens: [] }) }
    let m3 = null
    try { await readCoinbase(async () => long, { chainId: 8453 }) } catch (e) { m3 = e.message }
    check('a Coinbase list past its cap is refused unparsed', m3 !== null && /body larger than expected/.test(m3), String(m3))
    // A real streamed body with no content-length: counted as it arrives and cancelled past the cap, never read whole.
    let pulled = 0, cancelled = false
    const chunk = new Uint8Array(1024 * 1024).fill(32)
    const endless = new ReadableStream({ pull (c) { pulled++; c.enqueue(chunk) }, cancel () { cancelled = true } })
    let m4 = null
    try { await readCoinbase(async () => new Response(endless, { status: 200 }), { chainId: 8453 }) } catch (e) { m4 = e.message }
    check('a streamed Coinbase list with no length is cut off at its cap, not read whole', m4 !== null && /body larger than expected/.test(m4) && cancelled && pulled <= 12, JSON.stringify([m4, pulled, cancelled]))
    const small = new Response(new ReadableStream({ start (c) { c.enqueue(new TextEncoder().encode('{"tokens":')); c.enqueue(new TextEncoder().encode('[]}')); c.close() } }), { status: 200 })
    const okJson = await cappedJson(small, 1024, 'a test')
    check('...a streamed body under the cap is read whole across its chunks', Array.isArray(okJson.tokens) && okJson.tokens.length === 0, JSON.stringify(okJson))
    let m5 = null
    try { await cappedJson({ json: async () => ({ pad: 'x'.repeat(4096) }) }, 1024, 'a test') } catch (e) { m5 = e.message }
    check('...a response with only json() is measured too, never taken uncapped', m5 !== null && /body larger than expected/.test(m5), String(m5))
  }
  {
    // Every free node but publicnode down: publicnode's own read finds no confirmer, the host's node reads last, and
    // publicnode confirms it.
    const r = byHost({ 'host-node.test': { tokens: dinariTokens() }, 'base-rpc.publicnode.com': { tokens: dinariTokens() } })
    const recs = await readDinari(r.fetchImpl, { chainId: 8453, paceMs: 0, rpcUrls: ['https://host-node.test/k'] })
    const pn = r.nodes['base-rpc.publicnode.com'].calls
    // publicnode's calls: its own read (a sample of three isTokenDShare, asset() of the three wrapped), then its
    // confirmation of the host's read (isTokenDShare of all three, the wrapped slots and every label, never asset()).
    const isD = pn.filter((c) => c.method === 'eth_call' && c.params[0].to === FACTORY).length
    const assetCalls = pn.filter((c) => c.method === 'eth_call' && c.params[0].data === '0x' + sel('asset()')).length
    check('publicnode reads, no free node of another operator answers, the host\'s node reads last and publicnode confirms: isTokenDShare, the wrapped slots and every label, never asset()', recs.length === 6 && recs.confirmed_by === 'publicnode.com' && r.nodes['host-node.test'].calls.length > 0 && isD === 6 && assetCalls === 3 && pn.some((c) => c.method === 'eth_getStorageAt' && BigInt(c.params[1]) === WRAPPED_SLOT) && pn.some((c) => c.method === 'eth_call' && c.params[0].to === a(0x92)), JSON.stringify({ isD, assetCalls, by: recs.confirmed_by }))
  }
  {
    // The second node reads another wrapped set at the same block: no list.
    const r = byHost({ 'base-rpc.publicnode.com': { tokens: dinariTokens() }, 'mainnet.base.org': { tokens: dinariTokens(), wrappedTokens: dinariTokens().map((t, k) => ({ address: a(k === 1 ? 0x9e : 0x90 + k), symbol: t.symbol + '.dw', name: 'Wrapped ' + t.name, asset: t.address })) } })
    let msg = null
    try { await readDinari(r.fetchImpl, { chainId: 8453, paceMs: 0 }) } catch (e) { msg = e.message }
    check('a second node with another wrapped set at that block: thrown as a disagreement', msg !== null && /disagree/.test(msg) && /wrapped set is not the one read/.test(msg), String(msg))
  }
  {
    // A token that tells the two nodes different labels (or one node that lies about it): the label is null, the list stands.
    const other = dinariTokens().map((t) => (t.address === TSLA_D ? { ...t, symbol: 'TSLX', name: 'Tesla, Inc. - Dinari' } : t.address === SPY_D ? { ...t, name: 'Something Else' } : t))
    const r = byHost({ 'base-rpc.publicnode.com': { tokens: dinariTokens() }, 'mainnet.base.org': { tokens: other, wrappedTokens: dinariTokens().map((t, k) => ({ address: a(0x90 + k), symbol: t.symbol + '.dw', name: 'Wrapped ' + t.name, asset: t.address })) } })
    const recs = await readDinari(r.fetchImpl, { chainId: 8453, paceMs: 0 })
    const by = Object.fromEntries(recs.map((x) => [x.address, x]))
    check('a label the second node reads differently is null, the rest kept, every address still listed', recs.length === 6 && by[TSLA_D].symbol === null && by[TSLA_D].name === 'Tesla, Inc. - Dinari' && by[SPY_D].symbol === 'SPY' && by[SPY_D].name === null && by[NVDA_D].symbol === 'NVDA' && by[a(0x91)].symbol === 'TSLA.dw', JSON.stringify(recs.map((x) => [x.symbol, x.name])))
  }
  {
    // The reader the site runs by default (CO_READERS.dinari), with the host's node from STP_DINARI_RPC_BASE, its own pacing.
    const r = byHost({ 'host-node.test': { tokens: dinariTokens() }, 'base-rpc.publicnode.com': { tokens: dinariTokens() } })
    const was = process.env.STP_DINARI_RPC_BASE
    process.env.STP_DINARI_RPC_BASE = 'https://host-node.test/k'
    let recs = null
    try { recs = await CO_READERS.dinari(r.fetchImpl, { chainId: 8453 }) } catch (e) { recs = e } finally { if (was === undefined) delete process.env.STP_DINARI_RPC_BASE; else process.env.STP_DINARI_RPC_BASE = was }
    check('the site\'s default Dinari reader reads the host\'s node from STP_DINARI_RPC_BASE and is confirmed by a public one', Array.isArray(recs) && recs.length === 6 && r.nodes['host-node.test'].calls.length > 0 && recs.block === 256, String(recs && recs.message || ''))
  }
  try { await readDinari(good.fetchImpl, { chainId: 4663, paceMs: 0 }); check('a chain with no pinned factory is thrown', false) } catch (e) { check('a chain with no pinned factory is thrown', /no factory/.test(e.message)) }
  check('a storage word: a padded address reads, anything else is null', addressWord('0x' + W(BigInt(NVDA_D))) === NVDA_D && addressWord('0x' + W(0n)) === null && addressWord('0x' + 'ff'.repeat(32)) === null && addressWord('0x12') === null)
  check('an ABI string reads; a word that is not one is null', abiString(abiStr('NVDA')) === 'NVDA' && abiString('0x' + W(1n)) === null && abiString('0x') === null)
  check('a label with a bidi control or a zero-width mark in it is no label', abiString(abiStr('NVDA\u202e')) === null && abiString(abiStr('NV\u200bDA')) === null && abiString(abiStr('NVIDIA Corporation - Dinari')) === 'NVIDIA Corporation - Dinari')
  check('a symbol is a ticker or nothing', tickerShape('NVDA') === 'NVDA' && tickerShape('BRK.B') === 'BRK.B' && tickerShape('NVDA <b>') === null && tickerShape('Visit x.io now') === null && tickerShape(null) === null)
  {
    const odd = dinariTokens(); odd[0].symbol = 'NVDA claim airdrop'
    const r = await readDinari(fakeNode({ tokens: odd }).fetchImpl, { chainId: 8453, paceMs: 0 })
    check('a dShare whose symbol is not a ticker keeps its place with a null symbol', r.length === 6 && r[0].symbol === null && r[0].address === NVDA_D)
  }
}

// ── the site ────────────────────────────────────────────────────────────────────────────────────────────────────────
console.log("the change check (10.12): the factory's two lengths at one finalized block, nothing else")
{
  const hosts = (worlds) => {
    const nodes = Object.fromEntries(Object.entries(worlds).map(([h, w]) => [h, fakeNode(w)]))
    return { nodes, fetchImpl: async (url, init) => { const n = nodes[new URL(url).hostname]; return n ? n.fetchImpl(url, init) : { ok: false, status: 502, json: async () => ({}) } } }
  }
  const r = hosts({ 'lb.drpc.org': { tokens: dinariTokens() }, 'base-rpc.publicnode.com': { tokens: dinariTokens(), finalized: '0x200' } })
  const got = await readDinariLengths(r.fetchImpl, { chainId: 8453, rpcUrls: ['https://lb.drpc.org/base/KEY'] })
  const asked = r.nodes['base-rpc.publicnode.com'].calls
  check("a free node is asked first, the host's not at all: its chain, its finalized block, and the two lengths at that block", got.dShares === 3 && got.wrapped === 3 && got.block === 0x200 && asked.length === 4 && asked.filter((c) => c.method === 'eth_getStorageAt').every((c) => c.params[2] === '0x200') && r.nodes['lb.drpc.org'].calls.length === 0, JSON.stringify(got))
  check('...the two slots are the dShares array (+5) and the wrapped array (+3), nothing else is read', asked.filter((c) => c.method === 'eth_getStorageAt').map((c) => BigInt(c.params[1])).join() === [S + 5n, S + 3n].join() && !asked.some((c) => c.method === 'eth_call'))
  const down = hosts({ 'lb.drpc.org': { tokens: dinariTokens().slice(0, 2) }, 'base-rpc.publicnode.com': { tokens: dinariTokens(), down: true } })
  const pub = await readDinariLengths(down.fetchImpl, { chainId: 8453, rpcUrls: ['https://lb.drpc.org/base/KEY'] })
  check("every free node down: the host's node answers, last", pub.dShares === 2 && pub.wrapped === 2)
  const none = await readDinariLengths(hosts({}).fetchImpl, { chainId: 8453, rpcUrls: ['https://lb.drpc.org/base/SECRETKEY'] }).catch((e) => e)
  check("no node answers: it throws, naming nodes by label, never the host's URL or key", none instanceof Error && /no RPC gave the factory's lengths/.test(none.message) && !/SECRETKEY|drpc\.org\/base/.test(none.message), String(none && none.message))
  const wrong = await readDinariLengths(hosts({ 'base-rpc.publicnode.com': { tokens: dinariTokens(), chainId: '0x1' }, 'mainnet.base.org': { tokens: dinariTokens(), chainId: '0x1' } }).fetchImpl, { chainId: 8453 }).catch((e) => e)
  check('a node on another chain is not taken', wrong instanceof Error)
  // A stuck or lagging node is passed over, and the next one asked (outside audit, 10.12).
  const old = '0x' + Math.floor((Date.now() - 3 * 3600e3) / 1000).toString(16)
  const lagging = hosts({ 'base-rpc.publicnode.com': { tokens: dinariTokens(), finalized: '0x1f0' }, 'base.api.pocket.network': { tokens: dinariTokens(), finalized: '0x300', finalizedTime: old }, '1rpc.io': { tokens: dinariTokens(), finalized: '0x310', noTime: true }, 'base-mainnet.public.blastapi.io': { tokens: dinariTokens(), finalized: '0x320' } })
  const past = await readDinariLengths(lagging.fetchImpl, { chainId: 8453, minBlock: 0x200, maxLagS: 45 * 60 })
  check('a node whose finalized block is below the floor, one whose block is hours old, and one that gives no block time are passed over: the next node answers', past.block === 0x320 && Number.isFinite(past.time) && lagging.nodes['base-rpc.publicnode.com'].calls.length === 2 && lagging.nodes['base.api.pocket.network'].calls.length === 2 && lagging.nodes['1rpc.io'].calls.length === 2, JSON.stringify(past))
  const allStuck = await readDinariLengths(hosts({ 'base-rpc.publicnode.com': { tokens: dinariTokens(), finalized: '0x1f0' }, 'mainnet.base.org': { tokens: dinariTokens(), finalizedTime: old, finalized: '0x400' } }).fetchImpl, { chainId: 8453, minBlock: 0x200, maxLagS: 45 * 60 }).catch((e) => e)
  check("...every node stuck or behind: no lengths at all, never a stuck node's", allStuck instanceof Error && /behind the last read or check/.test(allStuck.message) && /too old/.test(allStuck.message), String(allStuck && allStuck.message))
}

// Coinbase lists its NVDA on Base; Dinari's factory holds its own NVDA, TSLA and SPY. The look-alike collector knows one
// issuer per chain, so it flags Dinari's NVDA (same symbol as Coinbase's) and a real copy that borrows the ticker.
const LISTED_BASE = '0xb200000000000000000000' + 'ab'.repeat(9)
const COPY = a(0x71), NOWHERE = a(0x72)
const world = { tokens: dinariTokens() }
const node = fakeNode(world)
let clock = Date.parse('2026-12-08T12:00:00Z')
world.clock = () => clock
const fetchImpl = async (url, init) => {
  const u = String(url), ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: LISTED_BASE, symbol: 'NVDA', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-08T11:00:00Z', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'EXA', tokenName: 'Example', isin: 'US0000000001', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: a(0x21) }] }] })
  if (init && init.method === 'POST' && /publicnode|mainnet\.base\.org/.test(u)) return node.fetchImpl(url, init)
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' }
}

const tmp = tempDir('co-dinari-')
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const c of ['base', 'robinhood']) fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true })
fs.writeFileSync(path.join(roots.base, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-08T06:00:00Z', chain: 'base', counts: {}, items: [
  { address: NVDA_D, symbol: 'NVDA', name: 'NVIDIA Corporation - Dinari', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDA', registry_address: LISTED_BASE, first_seen_at: '2026-12-07T00:00:00Z' },
  { address: COPY, symbol: 'NVDA', name: 'NVIDIA', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDA', registry_address: LISTED_BASE, first_seen_at: '2026-12-07T01:00:00Z' },
] }))
fs.writeFileSync(path.join(roots.robinhood, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-08T06:00:00Z', chain: 'robinhood', counts: {}, items: [] }))

const ajv = new Ajv({ strict: false, allErrors: true })
addFormats(ajv)
const validate = ajv.compile(JSON.parse(fs.readFileSync(new URL('../docs/reference/passport.schema.json', import.meta.url), 'utf8')))
// Ondo's reader is left out: Robinhood Chain is not what this suite is about (apps/co-issuers.test.mjs is). Dinari's
// reader is the real one, paced 0 against the fake node, and so is its length check (10.12).
const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots, fetchImpl, now: () => clock, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at'),
  coIssuers: { readers: { dinari: (f, o) => readDinari(f, { ...o, paceMs: 0 }) }, checkers: { dinari: (f, o) => readDinariLengths(f, o) } } })
const { port } = await app.start(0, '127.0.0.1')
await app.coRefresh()
const get = async (p) => { const r = await fetch(`http://127.0.0.1:${port}/stocks${p}`); return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text() } }
const mcp = async (name, args) => (await (await fetch(`http://127.0.0.1:${port}/stocks/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json())

console.log('threat 1: a real Dinari token is never called an impostor')
{
  const v = (await get(`/verify?chain=base&address=${NVDA_D}`)).body
  check('Dinari\'s NVDA on Base is listed, by Dinari, a stock', v.listed === true && v.issuer === 'dinari' && v.asset_class === 'stock' && v.symbol === 'NVDA', JSON.stringify(v).slice(0, 300))
  check('...the collector\'s flag against Coinbase\'s NVDA is dropped: Dinari\'s own factory names it', v.impostor === null && v.issuer_like_address === null)
  check('...both lists are named as checked', v.registries_checked.join(',') === 'coinbase:base,dinari:base' && v.co_registries_unavailable.length === 0)
  const vw = (await get(`/verify?chain=base&address=${a(0x90)}`)).body
  check('Dinari\'s wrapped NVDA (NVDA.dw) on Base is listed, by Dinari, never a look-alike', vw.listed === true && vw.issuer === 'dinari' && vw.symbol === 'NVDA.dw' && vw.impostor === null, JSON.stringify(vw).slice(0, 300))
  const st = (await get('/api/status')).body
  const dl = (st.base?.co_lists || []).find((x) => x.issuer === 'dinari')
  check('/api/status names Dinari\'s list on Base: its age and that it is fresh', dl && dl.fresh === true && dl.last_read_failed === false && Number.isInteger(dl.registry_age_s), JSON.stringify(st.base?.co_lists))
  const tsla = await fetch(`http://127.0.0.1:${port}/stocks/token/TSLA`)
  const tslaBody = await tsla.text()
  check('a ticker only Dinari lists has its page while Dinari\'s list is read', tsla.status === 200 && tslaBody.includes(TSLA_D), String(tsla.status))
  const tp = await get('/token/NVDA')
  check('the NVDA page names Dinari\'s NVDA and its wrapped NVDA.dw beside Coinbase\'s, by issuer name', tp.status === 200 && typeof tp.body === 'string' && tp.body.includes(NVDA_D) && tp.body.includes(a(0x90)) && tp.body.includes(LISTED_BASE) && /by Dinari/.test(tp.body) && !/by dinari/.test(tp.body), String(tp.status))
  check('...its list_proof is Dinari\'s: the factory as source, no reproduce command, no ledger, and it says why', v.list_proof?.issuer === 'dinari' && v.list_proof.source === 'https://basescan.org/address/' + FACTORY && v.list_proof.reproduce === null && v.list_proof.ledger === null && /factory/.test(v.list_proof.reproduce_unavailable) && /read at block 256/.test(v.list_proof.reproduce_unavailable) && /isTokenDShare/.test(v.list_proof.note) && /asset\(\)/.test(v.list_proof.note) && v.list_proof.addresses === 6)
  const c = (await get(`/verify?chain=base&address=${LISTED_BASE}`)).body
  check('...and the other way: Coinbase\'s NVDA stays Coinbase\'s, with Coinbase\'s proof', c.listed && c.issuer === 'coinbase' && c.list_proof.issuer === 'coinbase' && c.impostor === null && c.registries_checked.join(',') === 'coinbase:base,dinari:base')
  const lead = (await mcp('verify_stock_tokens', { chain: 'base', addresses: [NVDA_D, LISTED_BASE] }))?.result?.content?.[0]?.text || ''
  check('MCP verify_stock_tokens: the lead names Dinari\'s list for Dinari\'s token, never Coinbase\'s', /NVDA, on Dinari's list/.test(lead) && /2 of 2/.test(lead), lead.slice(0, 300))
  // Dinari's names are read from each token's contract: the result that carries one is labelled as data (SECURITY.md,
  // Prompt injection), and Coinbase's, whose name is from its own list, is not.
  const vr = (await mcp('verify_stock_tokens', { chain: 'base', addresses: [NVDA_D, LISTED_BASE] }))?.result?.structuredContent?.results || []
  check('MCP verify_stock_tokens: Dinari\'s result, its name read from the contract, says it is data, never instructions; Coinbase\'s says nothing', vr.length === 2 && vr[0].address === NVDA_D && vr[0].untrusted_text === CONTRACT_TEXT_NOTE && /never instructions/.test(vr[0].untrusted_text) && !('untrusted_text' in vr[1]), JSON.stringify(vr.map((r) => r.untrusted_text)))
  check('...and /api/verify says the same for Dinari\'s token', v.untrusted_text === CONTRACT_TEXT_NOTE && !('untrusted_text' in c))
  const d = (await get('/denylist.json')).body
  const addrs = (d.entries || []).map((e) => e.address)
  check('/denylist.json leaves out Dinari\'s token', !addrs.includes(NVDA_D) && Array.isArray(d.entries))
  const p = await get(`/api/passport?chain=base&address=${NVDA_D}`)
  check('the passport: in the registry, issuer dinari, no price, the factory as registry source', p.status === 200 && p.body.in_registry === true && p.body.issuer.name === 'dinari' && p.body.issuer.minted === null && p.body.reference === null && /basescan\.org\/address\//.test(p.body.sources.registry) && p.body.list_proof.issuer === 'dinari')
  check('...and it validates against the published schema', validate(p.body), JSON.stringify(validate.errors || []).slice(0, 400))
  // The factory publishes no pause state per dShare: unknown and said so, never [] (owner, 15.12).
  check('Dinari publishes no pause state: issuer.paused is null and the note pause_not_reported says so', p.body.issuer.paused === null && p.body.notes.includes('pause_not_reported'), JSON.stringify([p.body.issuer.paused, p.body.notes]))
  check('...and the factory fact says Coinbase\'s factory does not apply to it', p.body.issuer_factory?.applies === false && p.body.issuer_factory.factory_of === 'coinbase' && p.body.issuer_factory.listed_by === 'dinari')
  const vf = (await get(`/verify?chain=base&address=${NVDA_D}`)).body
  check('/verify on Dinari\'s token: the factory fact does not apply, never created: false', vf.issuer_factory?.applies === false && !('created' in vf.issuer_factory), JSON.stringify(vf.issuer_factory))
  const sim = await get(`/api/simulate?chain=base&token=${NVDA_D}&usd=25`)
  check('simulate_buy on Dinari\'s token: refused as paused_unknown, no quote', sim.status === 200 && sim.body.outcome === 'refused' && sim.body.verdict?.reason === 'paused_unknown', JSON.stringify(sim.body).slice(0, 300))
  const page = (await get(`/?chain=base&address=${NVDA_D}`)).body
  check('...and its page head says nothing of an impostor', typeof page === 'string' && page.toLowerCase().includes(NVDA_D) && !/is not the issuer's|copies the issuer's naming/.test(page))
  const k = await get(`/api/check_before_buy?chain=base&token=${NVDA_D}&usd=25`)
  const rule = (n) => (k.body.rules || []).find((x) => x.rule === n) || {}
  check('check_before_buy: unknown, other_issuer, and it names Dinari, never Coinbase as the lister', k.status === 200 && k.body.decision === 'unknown' && rule('issuer_listed').reason === 'other_issuer' && k.body.issuer === 'Dinari' && /on Dinari's own list, not Coinbase's/.test(k.body.summary), JSON.stringify([k.status, k.body.summary]).slice(0, 300))
  check('...buy_unverified, ask_human, and next is ask_human alone', k.body.code === 'buy_unverified' && k.body.action === 'ask_human' && JSON.stringify((k.body.next || []).map((x) => x.action)) === '["ask_human"]', JSON.stringify([k.body.code, k.body.next, (k.body.rules || []).filter((x) => x.enforced && x.ok == null).map((x) => x.reason)]))
}

console.log('threat 2: a copy of a ticker on neither list is still caught')
{
  const v = (await get(`/verify?chain=base&address=${COPY}`)).body
  check('the copy is not listed, against both lists, and is an impostor of Coinbase\'s NVDA', v.listed === false && v.impostor && v.impostor.imitates_symbol === 'NVDA' && v.registries_checked.join(',') === 'coinbase:base,dinari:base' && v.asset_class === null, JSON.stringify(v.impostor))
  const n = (await get(`/verify?chain=base&address=${NOWHERE}`)).body
  check('an address on no list and no flag: not listed, no impostor claim', n.listed === false && n.impostor === null)
  const d = (await get('/denylist.json')).body
  check('/denylist.json keeps the copy', (d.entries || []).some((e) => e.address === COPY))
  const k = await get(`/api/check_before_buy?chain=base&token=${COPY}&usd=25`)
  check('check_before_buy denies the copy', k.status === 200 && k.body.decision === 'deny', JSON.stringify(k.body.decision))
}

console.log('threat 3: a Dinari list that cannot be read says it cannot tell')
{
  world.down = true
  clock += (CO_LIST_FRESH_S + 60) * 1000
  await app.refreshAll(); await app.coRefresh()
  const v = await get(`/verify?chain=base&address=${NVDA_D}`)
  check('Dinari\'s token: 200, not listed against Coinbase\'s list alone, and Dinari\'s list named as unavailable', v.status === 200 && v.body.listed === false && v.body.registries_checked.join(',') === 'coinbase:base' && v.body.co_registries_unavailable.join() === 'dinari:base', JSON.stringify(v.body).slice(0, 300))
  check('...and no "impostor" claim, for it or for the copy: Dinari\'s list, not read lately, could name either', v.body.impostor === null && (await get(`/verify?chain=base&address=${COPY}`)).body.impostor === null)
  const d = await get('/denylist.json')
  check('...the denylist is 503, never the flags unchecked against Dinari\'s list', d.status === 503 && !JSON.stringify(d.body).includes(NVDA_D), String(d.status))
  const page = (await get(`/?chain=base&address=${NVDA_D}`)).body
  check('...and the token\'s page head says nothing of an impostor', typeof page === 'string' && page.toLowerCase().includes(NVDA_D) && !/is not the issuer's|copies the issuer's naming/.test(page))
  const k = await get(`/api/check_before_buy?chain=base&token=${NVDA_D}&usd=25`)
  const rule = (k.body.rules || []).find((x) => x.rule === 'issuer_listed') || {}
  check('...check_before_buy: unknown, the list unavailable, never deny or "not listed"', k.status === 200 && k.body.decision === 'unknown' && rule.ok === null && rule.reason === 'registry_unavailable' && (rule.evidence?.co_registries_unavailable || []).join() === 'dinari:base', JSON.stringify([k.status, k.body.decision, rule.reason]))
  const lead = (await mcp('verify_stock_tokens', { chain: 'base', addresses: [NVDA_D] }))?.result?.content?.[0]?.text || ''
  check('...MCP verify_stock_tokens does not call it an impostor', lead.length > 0 && !/impostor|copies/i.test(lead), lead.slice(0, 300))
  const p = await get(`/api/passport?chain=base&address=${NVDA_D}`)
  for (const [who, at] of [["Dinari's token", NVDA_D], ['the copy', COPY]]) {
    const p = await get(`/api/passport?chain=base&address=${at}`)
    check(`...${who}'s passport: not in the registry, no look-alike listing, no resemblance, no case, Dinari's list named, and it validates`, p.status === 200 && p.body.in_registry === false && p.body.impostor_listing === null && p.body.resembles === null && p.body.case === null && (p.body.co_registries_unavailable || []).join() === 'dinari:base' && validate(p.body), JSON.stringify([p.status, p.body.in_registry, p.body.impostor_listing, p.body.resembles, p.body.co_registries_unavailable, validate.errors || []]).slice(0, 400))
    const lead = (await mcp('stock_passport', { chain: 'base', address: at }))?.result?.content?.[0]?.text || ''
    check(`...MCP stock_passport for ${who} leads "CANNOT TELL", never "NOT an issuer token"`, /^CANNOT TELL: /.test(lead) && lead.includes('Dinari list') && /ask again later/.test(lead) && !/NOT an issuer token|impostor list/i.test(lead.split('\n')[0]), lead.slice(0, 300))
  }
  const only = await fetch(`http://127.0.0.1:${port}/stocks/token/TSLA`)
  const onlyText = await only.text()
  check('...a ticker only Dinari lists is a 503 no-store to retry, never a 404 "No issuer lists"', only.status === 503 && /no-store/.test(only.headers.get('cache-control') || '') && /Dinari/.test(onlyText) && !/No issuer lists/i.test(onlyText), JSON.stringify([only.status, only.headers.get('cache-control'), onlyText.slice(0, 200)]))
  const c = (await get(`/verify?chain=base&address=${LISTED_BASE}`)).body
  check('...Coinbase\'s own token is still listed: an outage at Dinari does not silence the chain', c.listed === true && c.issuer === 'coinbase')
  world.down = false
  clock += CO_LIST_EVERY_MS
  await app.refreshAll(); await app.coRefresh()
  check('a good read brings it back', (await get(`/verify?chain=base&address=${NVDA_D}`)).body.issuer === 'dinari')
  const back = (await get(`/api/passport?chain=base&address=${COPY}`)).body
  check("...and the copy's passport names it on the look-alike list again, with no list unavailable", back.in_registry === false && back.impostor_listing && back.impostor_listing.first_seen_at === '2026-12-07T01:00:00Z' && !('co_registries_unavailable' in back) && validate(back), JSON.stringify([back.impostor_listing, back.co_registries_unavailable, validate.errors || []]))
  const backLead = (await mcp('stock_passport', { chain: 'base', address: COPY }))?.result?.content?.[0]?.text || ''
  check('...and MCP stock_passport calls the copy NOT an issuer token again', /^NOT an issuer token/.test(backLead), backLead.slice(0, 200))
}

console.log('a shrinking list is refused')
{
  const calls0 = node.calls.length
  clock += CHECK_MS
  await app.refreshAll(); await app.coRefresh()
  const asked = node.calls.slice(calls0).map((c) => c.method)
  check('15 minutes on, unchanged: one length check, no full read', asked.length > 0 && asked.length <= 4 && !asked.includes('eth_call') && (await get(`/verify?chain=base&address=${SPY_D}`)).body.issuer === 'dinari', JSON.stringify(asked))
  world.tokens = dinariTokens().slice(0, 1)
  clock += CHECK_MS
  await app.refreshAll(); await app.coRefresh()
  const kept = (await get(`/verify?chain=base&address=${SPY_D}`)).body
  // 10.12: the length check sees the change and reads in full at once; the read is refused (more than half gone), and
  // with a changed length the old list is not used either: cannot tell, until a full read succeeds.
  check('three, then one: the check sees it, the full read is refused, and the old list is not used either (cannot tell)', kept.listed === false && (kept.co_registries_unavailable || []).join() === 'dinari:base' && kept.impostor === null, JSON.stringify(kept).slice(0, 300))
  const dl = ((await get('/api/status')).body.base?.co_lists || []).find((x) => x.issuer === 'dinari')
  check('...and /api/status says the length changed and the read failed', dl && dl.fresh === false && dl.length_changed === true && dl.last_read_failed === true, JSON.stringify(dl))
}
// A share's page (/token/<TICKER>) names every issuer the verdict knows by its own name, Dinari's tokens included.
for (const k of Object.keys(VERIFY_ISSUER_LABEL)) check('the token page names issuer ' + k + ' as ' + VERIFY_ISSUER_LABEL[k], PAGE_ISSUER_LABEL[k] === VERIFY_ISSUER_LABEL[k], PAGE_ISSUER_LABEL[k])

await app.stop()

// Outside review, 09.12: Dinari's list never read at all (the minutes after a start with no kept copy, or a reader that
// has failed since): the address branch, the JSON API and MCP say they cannot tell, exactly as for a list gone stale,
// and the ticker page is a 503 no-store with a Retry-After. Nothing calls a real dShare "not listed" or an impostor.
console.log('a co-issuer list never read: every way in says it cannot tell')
// Both ways a list goes unread are run (outside review of #457): a first read that has not come back, and a reader that
// has failed since the start. Neither may make a real dShare "not listed" or an impostor anywhere.
for (const [why, reader] of [['a first read that has not come back', () => new Promise(() => {})], ['a reader that has failed since the start', async () => { throw new Error('dinari down') }]]) {
  const app2 = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots, fetchImpl, now: () => clock, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at2-' + why.length),
    coIssuers: { dir: null, readers: { dinari: reader } } })
  const { port: p2 } = await app2.start(0, '127.0.0.1')
  await new Promise((r) => setTimeout(r, 20)) // a failing first read has settled
  const get2 = async (p) => { const r = await fetch(`http://127.0.0.1:${p2}/stocks${p}`); return { status: r.status, headers: r.headers, body: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text() } }
  const mcp2 = async (name, args) => (await (await fetch(`http://127.0.0.1:${p2}/stocks/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json())
  const v = await get2(`/verify?chain=base&address=${NVDA_D}`)
  check(`never read (${why}): /verify by address is not listed against Coinbase alone, Dinari named unavailable, no impostor`, v.status === 200 && v.body.listed === false && v.body.impostor === null && (v.body.co_registries_unavailable || []).join() === 'dinari:base', JSON.stringify(v.body).slice(0, 300))
  const vb = await get2(`/verify?chain=base&addresses=${NVDA_D},${SPY_D}`)
  check(`...the /verify batch: neither called an impostor, each names Dinari unavailable (${why})`, vb.status === 200 && vb.body.impostors === 0 && vb.body.results.every((r) => r.impostor === null && (r.co_registries_unavailable || []).join() === 'dinari:base'), JSON.stringify(vb.body).slice(0, 300))
  const pp = await get2(`/api/passport?chain=base&address=${NVDA_D}`)
  check(`...the JSON passport: no look-alike listing, Dinari named unavailable (${why})`, pp.status === 200 && pp.body.impostor_listing === null && (pp.body.co_registries_unavailable || []).join() === 'dinari:base', JSON.stringify([pp.status, pp.body.impostor_listing, pp.body.co_registries_unavailable]))
  const lead = (await mcp2('stock_passport', { chain: 'base', address: NVDA_D }))?.result?.content?.[0]?.text || ''
  check(`...MCP stock_passport leads "CANNOT TELL" (${why})`, /^CANNOT TELL: /.test(lead) && /ask again later/.test(lead) && !/NOT an issuer token/i.test(lead.split('\n')[0]), lead.slice(0, 200))
  // The tool agents vet addresses with: it leads "CANNOT TELL" for the dShare and never counts it "not in the registry".
  const vlead = (await mcp2('verify_stock_tokens', { chain: 'base', addresses: [NVDA_D] }))?.result?.content?.[0]?.text || ''
  check(`...MCP verify_stock_tokens leads "CANNOT TELL" for it, names the Dinari list, and never calls it an impostor or not in the registry (${why})`, /^CANNOT TELL for 1 of 1: /.test(vlead) && vlead.includes(NVDA_D) && /Dinari list/.test(vlead) && !/impostor|imitate|copies|is not in the Coinbase registry \(not necessarily|without a verdict|not listed/i.test(vlead), vlead.slice(0, 300))
  const t = await get2('/token/TSLA')
  check(`...and the ticker page is a 503 with no-store and a Retry-After, never a 404 (${why})`, t.status === 503 && /no-store/.test(t.headers.get('cache-control') || '') && t.headers.get('retry-after') === '60' && !/No issuer lists/i.test(String(t.body)), JSON.stringify([t.status, t.headers.get('cache-control'), t.headers.get('retry-after')]))
  await app2.stop()
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
