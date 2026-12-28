// scripts/lib/trade-evidence/chain.ts: one transaction, read from free public nodes of two different operators.
//
// ⚠ TWO OPERATORS, OR NOTHING. A node can be behind, broken or lying. The facts count only when nodes run by two
//   different operators gave the same ones, field by field. Two that differ are "the nodes disagree", never a vote.
// ⚠ WHAT IS SENT. The transaction hash the caller typed, and block numbers. Never the token, the wallet, the receipt or
//   anything else of the file: a node learns which transaction was looked up and nothing about why.
// ⚠ WHAT COMES BACK IS A STRANGER'S. It is read up to a size, parsed strictly, and no text of a node is ever shown.
// ⚠ "NOT FOUND" IS NOT "DOES NOT EXIST". Free nodes drop old transactions, so nodes that lack it say nothing about it.
import { cappedJson } from '../../../evm/core/stocks/registries.mjs'
import { operatorOf, operatorName, oneByOperator } from '../../stocks/rpc-operators.mjs'
import { BASE_DESCRIPTOR } from '../../../evm/chains/base/descriptor.mjs'
import { ROBINHOOD_DESCRIPTOR } from '../../../evm/chains/robinhood/descriptor.mjs'
import type { ChainName, ChainRead, Log, NodeError, TxFacts } from './types.ts'

export const CHAIN_ID: Readonly<Record<ChainName, number>> = Object.freeze({ base: BASE_DESCRIPTOR.chainId, robinhood: ROBINHOOD_DESCRIPTOR.chainId })

/** Free, keyless, each run by another operator. An issuer's own node comes last: it is a party to the question. */
export const DEFAULT_RPCS: Readonly<Record<ChainName, readonly string[]>> = Object.freeze({
  base: Object.freeze(['https://base-rpc.publicnode.com', 'https://base.drpc.org', 'https://base.api.pocket.network', 'https://base-mainnet.public.blastapi.io', 'https://mainnet.base.org']),
  robinhood: Object.freeze(['https://robinhood-rpc.publicnode.com', 'https://robinhood.drpc.org', 'https://rpc-robinhood.blockmachine.io', 'https://rpc.mainnet.chain.robinhood.com']),
})

export const MAX_NODES = 6
export const MAX_REPLY_BYTES = 4 * 1024 * 1024
export const MAX_LOGS = 2000
export const REQUEST_TIMEOUT_MS = 10_000
export const TOTAL_TIMEOUT_MS = 60_000

/** An address a node may be asked at: https, or http on this machine; no name or password in it. Null when it is not. */
export function rpcUrl (s: string): string | null {
  let u: URL
  try { u = new URL(s) } catch { return null }
  if (u.username || u.password || u.hash) return null
  const local = LOCAL.test(u.hostname)
  return u.protocol === 'https:' || (u.protocol === 'http:' && local) ? u.href : null
}
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/

/** The nodes to ask, one per operator. A node named by an address, or on this machine, does not say who runs it: all such
 *  nodes are one vote, whatever they are called (127.0.0.1, 127.0.0.2, localhost, a name with no domain). */
export function independent (urls: readonly string[]): string[] {
  let unnamed = false
  return (oneByOperator([...urls]) as string[]).filter((u) => {
    if (operatorName(operatorOf(u)) && !/(^|\.)localhost\.?$/.test(new URL(u).hostname)) return true
    const first = !unnamed
    unnamed = true
    return first
  }).slice(0, MAX_NODES)
}

/** The operator as it may be shown: a domain, or "a node at an address" for anything else. Never a URL: it can hold a key. */
export const shownOperator = (url: string): string => operatorName(operatorOf(url)) ?? 'a node named by address'

class NodeFault extends Error {
  code: NodeError
  constructor (code: NodeError) { super(code); this.code = code }
}
const malformed = (): NodeFault => new NodeFault('malformed')

type Json = Record<string, unknown>
const object = (v: unknown): Json => { if (typeof v !== 'object' || v === null || Array.isArray(v)) throw malformed(); return v as Json }
const hex = (v: unknown, digits: number): string => { if (typeof v !== 'string' || v.length !== digits + 2 || !/^0x[0-9a-fA-F]+$/.test(v)) throw malformed(); return v.toLowerCase() }
const quantity = (v: unknown): bigint => { if (typeof v !== 'string' || !/^0x[0-9a-fA-F]{1,64}$/.test(v)) throw malformed(); return BigInt(v) }
/** A block's time: past what a date can hold it is not a time. */
const timeIn = (v: unknown): number => { const n = count(v); if (n < 1 || n > 99_999_999_999) throw malformed(); return n }
const count = (v: unknown): number => { const n = quantity(v); if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw malformed(); return Number(n) }

/** The logs of a receipt: each in this transaction and block, in rising order, none taken back. */
function logsOf (v: unknown, hash: string, blockHash: string): Log[] {
  if (!Array.isArray(v)) throw malformed()
  if (v.length > MAX_LOGS) throw new NodeFault('too_large')
  let last = -1
  return v.map((x) => {
    const l = object(x)
    if (l.removed === true || hex(l.transactionHash, 64) !== hash || hex(l.blockHash, 64) !== blockHash) throw malformed()
    const at = count(l.logIndex)
    if (at <= last) throw malformed()
    last = at
    if (!Array.isArray(l.topics) || l.topics.length > 4) throw malformed()
    if (typeof l.data !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(l.data)) throw malformed()
    return { address: hex(l.address, 40), topics: l.topics.map((t) => hex(t, 64)), data: l.data.toLowerCase() }
  })
}

type Call = (method: string, params: unknown[]) => Promise<unknown>

/** Everything asked of one node, in order, parsed. Throws a NodeFault. */
async function factsFrom (call: Call, { chainId, hash, answerBlock }: { chainId: number, hash: string, answerBlock: number | null }): Promise<TxFacts> {
  if (count(await call('eth_chainId', [])) !== chainId) throw new NodeFault('wrong_chain')
  const rawReceipt = await call('eth_getTransactionReceipt', [hash])
  const rawTx = await call('eth_getTransactionByHash', [hash])
  if (rawReceipt === null || rawTx === null) throw new NodeFault('not_found')
  const r = object(rawReceipt), t = object(rawTx)
  if (hex(r.transactionHash, 64) !== hash || hex(t.hash, 64) !== hash) throw malformed()
  const status = quantity(r.status)
  if (status !== 0n && status !== 1n) throw malformed()
  const block = count(r.blockNumber), blockHash = hex(r.blockHash, 64)
  const from = hex(r.from, 40), to = r.to === null || r.to === undefined ? null : hex(r.to, 40)
  if (hex(t.from, 40) !== from || (t.to === null || t.to === undefined ? null : hex(t.to, 40)) !== to || hex(t.blockHash, 64) !== blockHash) throw malformed()
  const at = (n: number): string => '0x' + n.toString(16)
  // The block by its number must be the one the receipt names, or the transaction is not on the chain this node follows.
  const b = object(await call('eth_getBlockByNumber', [at(block), false]))
  if (hex(b.hash, 64) !== blockHash || count(b.number) !== block) throw malformed()
  const fin = object(await call('eth_getBlockByNumber', ['finalized', false]))
  let named: TxFacts['answerBlock'] = null
  if (answerBlock !== null) {
    const raw = await call('eth_getBlockByNumber', [at(answerBlock), false])
    if (raw !== null) {
      const o = object(raw)
      if (count(o.number) !== answerBlock) throw malformed()
      named = { hash: hex(o.hash, 64), time: timeIn(o.timestamp) }
    }
  }
  return { succeeded: status === 1n, block, blockHash, blockTime: timeIn(b.timestamp), from, to, value: quantity(t.value), logs: logsOf(r.logs, hash, blockHash), final: count(fin.number) >= block, answerBlock: named }
}

const sameKey = (f: TxFacts): string => JSON.stringify(f, (_, v) => (typeof v === 'bigint' ? v.toString() : v))

export interface ChainOptions { rpcs?: readonly string[], fetchImpl?: typeof fetch, requestTimeoutMs?: number, totalTimeoutMs?: number }

/** Read one transaction from two operators' nodes, going down the list past any that does not answer. */
export async function readTransaction (chain: ChainName, hash: string, answerBlock: number | null, { rpcs = DEFAULT_RPCS[chain], fetchImpl = fetch, requestTimeoutMs = REQUEST_TIMEOUT_MS, totalTimeoutMs = TOTAL_TIMEOUT_MS }: ChainOptions = {}): Promise<ChainRead> {
  // One vote for one operator, whatever number of addresses it runs.
  const nodes = independent(rpcs)
  const errors: { operator: string, code: NodeError }[] = []
  const operators: string[] = []
  const got: TxFacts[] = []
  if (nodes.length < 2) return { ok: false, reason: 'too_few_nodes', operators, errors }
  const total = AbortSignal.timeout(totalTimeoutMs)
  const ask = async (url: string): Promise<void> => {
    let id = 0
    const call: Call = async (method, params) => {
      const mine = ++id
      let res: Response
      try {
        res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: mine, method, params }), redirect: 'error', signal: AbortSignal.any([total, AbortSignal.timeout(requestTimeoutMs)]) })
      } catch { throw new NodeFault('no_answer') }
      if (!res.ok) throw new NodeFault('no_answer')
      let j: Json
      try { j = object(await cappedJson(res, MAX_REPLY_BYTES, 'node')) } catch (e) { throw new NodeFault(/larger than expected/.test(String(e)) ? 'too_large' : 'malformed') }
      if (j.id !== mine) throw malformed()
      if (j.error !== undefined && j.error !== null) throw new NodeFault('no_answer')
      if (!('result' in j)) throw malformed()
      return j.result
    }
    try {
      got.push(await factsFrom(call, { chainId: CHAIN_ID[chain], hash, answerBlock }))
      operators.push(shownOperator(url))
    } catch (e) { errors.push({ operator: shownOperator(url), code: e instanceof NodeFault ? e.code : 'malformed' }) }
  }
  for (let i = 0; i < nodes.length && got.length < 2 && !total.aborted;) {
    const batch = nodes.slice(i, i + 2 - got.length)
    i += batch.length
    await Promise.all(batch.map(ask))
  }
  if (got.length < 2) {
    const missing = errors.filter((e) => e.code === 'not_found').length
    return { ok: false, reason: total.aborted ? 'out_of_time' : missing >= 2 && !got.length ? 'not_found' : 'too_few_nodes', operators, errors }
  }
  // Finality is each node's own view and moves on between two calls: both must have it, and it is not a difference.
  const final = got.every((f) => f.final)
  const facts = got.map((f) => ({ ...f, final }))
  if (sameKey(facts[0]) !== sameKey(facts[1])) return { ok: false, reason: 'nodes_disagree', operators, errors }
  return { ok: true, facts: facts[0], operators }
}
