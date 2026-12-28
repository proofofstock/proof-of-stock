// @ts-check
// apps/evm-token-reader.mjs: whether a contract is at an address and what symbol it gives, for many addresses of one EVM
// chain, from free public nodes. The consistency lock (evm/core/stocks/chain-lock.mjs) is what reads the answer.
//
// ⚠ AN ADDRESS NO NODE ANSWERED FOR IS LEFT OUT of the result: unread, never "no contract". `exists: false` is said only
//   by a node that answered eth_getCode with an empty code, on the right chain.
// ⚠ FREE NODES, PACED. Each batch goes to the next node in turn and waits that node's own pace; one that fails hands the
//   batch to the next, and one that keeps failing is left out of the rest of the run. A run (one call of the reader) has its
//   time too; a sweep that asks for second opinions (apps/stocks-verify-only.mjs) is several runs. No key, no paid node.
// ⚠ ONE NODE'S WORD, AND WHOSE. Each fact names the node that gave it (`by`), so a caller that would change its mind on it
//   can ask again with that node, and every other it has asked, left out (`without`): apps/stocks-verify-only.mjs does.
// ⚠ HANDED OVER BATCH BY BATCH (`onFacts`): a sweep of a long list takes minutes, and what is read is of use at once.

import { cappedJson, abiString } from '../evm/core/stocks/registries.mjs'

/** @typedef {{ readonly url: string, readonly paceMs: number }} PublicNode */
/** @typedef {{ exists: boolean, symbol: string | null, by: string }} TokenFacts */

/** BNB Chain's public nodes, each its own operator. @type {readonly PublicNode[]} */
export const BSC_NODES = Object.freeze([
  Object.freeze({ url: 'https://bsc-rpc.publicnode.com', paceMs: 500 }),
  Object.freeze({ url: 'https://bsc.api.pocket.network', paceMs: 2000 }),
  Object.freeze({ url: 'https://bsc-mainnet.public.blastapi.io', paceMs: 1000 }),
  Object.freeze({ url: 'https://1rpc.io/bnb', paceMs: 2000 }),
  Object.freeze({ url: 'https://bsc-dataseed.bnbchain.org', paceMs: 1000 }),
])
/** Addresses in one batch: two calls each, and one for the chain id. */
export const TOKENS_PER_BATCH = 20
const BATCH_MAX_BYTES = 4 * 1024 * 1024
const TIMEOUT_MS = 20_000
/** A node that failed this many batches in a row is not asked again in the run. */
const NODE_FAILS_MAX = 3
/** No batch begins later than this after its own run did: what is left is unread, and due again (evm/core/stocks/chain-lock.mjs). */
export const RUN_MAX_MS = 10 * 60e3
/** symbol() */
const SYMBOL_CALL = '0x95d89b41'

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/**
 * One batch from one node. Throws when the node did not answer every code read, or is on another chain.
 * @param {typeof fetch} fetchImpl
 * @param {string} url
 * @param {number} chainId
 * @param {readonly string[]} addresses
 * @returns {Promise<Map<string, TokenFacts>>}
 */
async function readBatch (fetchImpl, url, chainId, addresses) {
  const calls = [{ jsonrpc: '2.0', id: 0, method: 'eth_chainId', params: /** @type {unknown[]} */ ([]) }]
  addresses.forEach((a, i) => calls.push(
    { jsonrpc: '2.0', id: 2 * i + 1, method: 'eth_getCode', params: [a, 'latest'] },
    { jsonrpc: '2.0', id: 2 * i + 2, method: 'eth_call', params: [{ to: a, data: SYMBOL_CALL }, 'latest'] }))
  const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(calls), signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  /** @type {unknown} */
  const body = await cappedJson(r, BATCH_MAX_BYTES, 'token batch')
  if (!Array.isArray(body)) throw new Error('no batch answer')
  const byId = new Map(body.filter(isObject).map((x) => [x.id, x]))
  const id = byId.get(0)?.result
  if (typeof id !== 'string' || !/^0x[0-9a-f]+$/i.test(id) || Number(id) !== chainId) throw new Error('not this chain')
  /** @type {Map<string, TokenFacts>} */
  const out = new Map()
  addresses.forEach((a, i) => {
    const code = byId.get(2 * i + 1)?.result
    if (typeof code !== 'string' || !/^0x([0-9a-f]{2})*$/i.test(code)) throw new Error('a code read without an answer')
    const sym = byId.get(2 * i + 2)?.result
    out.set(a, { exists: code !== '0x', symbol: typeof sym === 'string' ? abiString(sym) : null, by: url })
  })
  return out
}

/**
 * The facts of each address that a node answered for. Never throws; an address missing from the result was not read.
 * @param {object} o
 * @param {typeof fetch} o.fetchImpl
 * @param {number} o.chainId
 * @param {readonly string[]} o.addresses
 * @param {readonly PublicNode[]} o.nodes
 * @param {number} [o.start]  which node of the whole list the run begins with; one left out gives its place to the next
 * @param {readonly string[]} [o.without]  the urls of the nodes not to ask
 * @param {(facts: Map<string, TokenFacts>) => void} [o.onFacts]  each batch's facts, as they come
 * @param {(ms: number) => Promise<unknown>} [o.sleep]
 * @param {() => number} [o.clock]
 * @returns {Promise<Map<string, TokenFacts>>}
 */
export async function readTokenFacts ({ fetchImpl, chainId, addresses, nodes: all, start = 0, without = [], onFacts = () => {}, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), clock = () => Date.now() }) {
  /** @type {Map<string, TokenFacts>} */
  const out = new Map()
  const first = all.length ? start % all.length : 0
  const nodes = [...all.slice(first), ...all.slice(0, first)].filter((n) => !without.includes(n.url))
  const fails = new Map(nodes.map((n) => [n.url, 0]))
  let turn = 0
  const began = clock()
  for (let i = 0; i < addresses.length && clock() - began < RUN_MAX_MS; i += TOKENS_PER_BATCH) {
    const part = addresses.slice(i, i + TOKENS_PER_BATCH)
    for (let k = 0; k < nodes.length; k++) {
      const node = nodes[(turn + k) % nodes.length]
      if ((fails.get(node.url) || 0) >= NODE_FAILS_MAX) continue
      try {
        const got = await readBatch(fetchImpl, node.url, chainId, part)
        for (const [a, f] of got) out.set(a, f)
        fails.set(node.url, 0)
        onFacts(got)
        await sleep(node.paceMs)
        break
      } catch (_) {
        fails.set(node.url, (fails.get(node.url) || 0) + 1)
        await sleep(node.paceMs)
      }
    }
    turn++
  }
  return out
}
