// @ts-check
// apps/solana-mint-reader.mjs: the mints of many Solana addresses, from free public nodes by getMultipleAccounts. The
// consistency lock (evm/core/stocks/chain-lock.mjs) and the facts of an answer (evm/core/stocks/token-2022.mjs) are what
// it is read for.
//
// ⚠ AN ADDRESS NO NODE ANSWERED FOR IS LEFT OUT of the result: unread, never "no mint". So is one whose account this reader
//   does not understand. `exists: false` is said only by a node that answered: no account there, an account of another
//   program than Token-2022, or one of its accounts that is no mint.
// ⚠ ONE NODE A RUN. A run stays with the node it began with (`start` says which) and moves on when that one fails, so its
//   facts are one operator's word. Each fact names the node that gave it (`by`), and `without` leaves some out, for the caller that wants another opinion (apps/stocks-verify-only.mjs).
// ⚠ BOUNDED. A call has its time and its size, a run (one call of the reader) has its time, a node that keeps failing is
//   left out of the rest of the run, and a batch every node failed is passed over. A sweep that asks for second opinions
//   is several runs. No key, no paid node.

import { cappedJson } from '../evm/core/stocks/registries.mjs'
import { decodeKey, encodeKey } from '../evm/core/stocks/base58.mjs'
import { parseMint, TOKEN_2022_PROGRAM } from '../evm/core/stocks/token-2022.mjs'

/** @typedef {{ readonly url: string, readonly paceMs: number, readonly max: number }} SolanaNode */
/** @typedef {import('../evm/core/stocks/token-2022.mjs').MintFacts} MintFacts */
/** @typedef {{ exists: boolean, symbol: string | null, mintAuthority: string | null, facts: MintFacts | null, slot: number, by: string }} MintReading */

/** The most accounts the method takes in one call. */
export const ACCOUNTS_PER_CALL = 100
/** Solana's public nodes, each its own operator; `max` is how many accounts each takes in a call. @type {readonly SolanaNode[]} */
export const SOLANA_NODES = Object.freeze([
  Object.freeze({ url: 'https://api.mainnet.solana.com', paceMs: 1000, max: ACCOUNTS_PER_CALL }),
  Object.freeze({ url: 'https://solana.api.pocket.network', paceMs: 1000, max: 60 }),
  Object.freeze({ url: 'https://solana-rpc.publicnode.com', paceMs: 500, max: 10 }),
])
const TIMEOUT_MS = 15_000
const CALL_MAX_BYTES = 2 * 1024 * 1024
/** A node that failed this many calls in a row is not asked again in the run. */
const NODE_FAILS_MAX = 3
/** No call begins later than this after its own run did. */
export const RUN_MAX_MS = 5 * 60e3
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/**
 * One call to one node. Throws when its answer is not one entry for each address asked.
 * @param {typeof fetch} fetchImpl
 * @param {string} url
 * @param {readonly string[]} addresses
 * @param {(b: Uint8Array) => string} spell
 * @returns {Promise<Map<string, MintReading>>}
 */
async function readCall (fetchImpl, url, addresses, spell) {
  const ask = { jsonrpc: '2.0', id: 1, method: 'getMultipleAccounts', params: [addresses, { encoding: 'base64', commitment: 'finalized' }] }
  const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ask), signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  /** @type {unknown} */
  const body = await cappedJson(r, CALL_MAX_BYTES, 'mint accounts')
  const result = isObject(body) && body.id === 1 && isObject(body.result) ? body.result : null
  const slot = result && isObject(result.context) ? result.context.slot : null
  if (!result || typeof slot !== 'number' || !Number.isSafeInteger(slot) || slot <= 0 || !Array.isArray(result.value) || result.value.length !== addresses.length) throw new Error('not an answer for these accounts')
  /** @type {Map<string, MintReading>} */
  const out = new Map()
  const none = { exists: false, symbol: null, mintAuthority: null, facts: null, slot, by: url }
  result.value.forEach((/** @type {unknown} */ acc, i) => {
    const address = addresses[i], self = decodeKey(address)
    if (acc === null) { out.set(address, none); return }
    if (!self || !isObject(acc) || typeof acc.owner !== 'string' || !decodeKey(acc.owner)) throw new Error('an account without its owner')
    if (acc.owner !== TOKEN_2022_PROGRAM) { out.set(address, none); return }
    const data = acc.data
    if (!Array.isArray(data) || data[1] !== 'base64' || typeof data[0] !== 'string' || !BASE64.test(data[0])) throw new Error('an account without its bytes')
    const m = parseMint(Buffer.from(data[0], 'base64'), self, spell)
    if (m === 'not_a_mint') out.set(address, none)
    else if (m) out.set(address, { exists: true, symbol: m.symbol, mintAuthority: m.mintAuthority, facts: m.facts, slot, by: url })
  })
  return out
}

/**
 * The mints of the addresses some node answered for. Never throws; an address missing from the result was not read.
 * @param {object} o
 * @param {typeof fetch} o.fetchImpl
 * @param {readonly string[]} o.addresses
 * @param {readonly SolanaNode[]} [o.nodes]
 * @param {number} [o.start]  which node of the whole list the run begins with; one left out gives its place to the next
 * @param {readonly string[]} [o.without]  the urls of the nodes not to ask
 * @param {(facts: Map<string, MintReading>) => void} [o.onFacts]  each call's facts, as they come
 * @param {(ms: number) => Promise<unknown>} [o.sleep]
 * @param {() => number} [o.clock]
 * @returns {Promise<Map<string, MintReading>>}
 */
export async function readMints ({ fetchImpl, addresses, nodes = SOLANA_NODES, start = 0, without = [], onFacts = () => {}, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), clock = () => Date.now() }) {
  /** @type {Map<string, MintReading>} */
  const out = new Map()
  // The same few keys are in every mint of an issuer: each is written once a run, and the readings share it.
  /** @type {Map<string, string>} */
  const spelled = new Map()
  const spell = (/** @type {Uint8Array} */ b) => { const k = Buffer.from(b).toString('latin1'); const had = spelled.get(k); if (had) return had; const s = encodeKey(b); spelled.set(k, s); return s }
  const first = nodes.length ? start % nodes.length : 0
  let left = [...nodes.slice(first), ...nodes.slice(0, first)].filter((n) => !without.includes(n.url)).map((node) => ({ node, fails: 0 }))
  let turn = 0, tries = 0, at = 0
  const began = clock()
  while (at < addresses.length && left.length && clock() - began < RUN_MAX_MS) {
    const now = left[turn % left.length], part = addresses.slice(at, at + Math.min(now.node.max, ACCOUNTS_PER_CALL))
    try {
      const got = await readCall(fetchImpl, now.node.url, part, spell)
      for (const [a, f] of got) out.set(a, f)
      now.fails = 0; tries = 0; at += part.length
      onFacts(got)
    } catch (_) {
      now.fails++; turn++
      if (++tries >= left.length) { at += part.length; tries = 0 }
      if (now.fails >= NODE_FAILS_MAX) { const next = left[turn % left.length]; left = left.filter((x) => x !== now); turn = Math.max(0, left.indexOf(next)) }
    }
    if (at < addresses.length) await sleep(now.node.paceMs)
  }
  return out
}
