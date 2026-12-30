// @ts-check
// scripts/stocks/text-read-all.mjs: what strangers' tokens say of themselves (symbol(), name(), decimals()), for a list of
// any length, where no token can void what the others said.
//
// The readers that use it: the symbol sweep (symbol-sweep.mjs), the evidence of a new case (impostor-list.mjs) and the
// look-alikes' decimals (impostor-decimals.mjs). Each asked its whole list in one Multicall3 call, where one token that
// burns all its gas fails every other (28.12). The pool sweep has its own queue and calls text-batch.mjs itself.
//
// How: lists of MAX_PER_RUN through text-batch.mjs, where a token fails alone; what a node did not answer is asked again in
// halves (pool-sweep.mjs readSplitting); then each token that broke is asked once more alone, with all the gas.
//
// ⚠ NOT READ IS SAID, NEVER GUESSED. A token whose call still broke is marked `unread`; one no read answered is not in the
//   result at all. The caller must keep both apart from a token that answered it has no such text.
//   An address that gives no bytes at all has no contract at that block: not read either, it may have one later.
// ⚠ BOUNDED, because such tokens can be made on purpose: READ_REQUESTS requests, READ_MS of time, READ_ALONE tokens asked
//   alone, those asked alone longest ago first (`last`), so a crowd of them has its turns and nobody else waits for it.
import { readCalls, bytesOf, MAX_PER_RUN } from './text-batch.mjs'
import { readSplitting } from './pool-sweep.mjs'
import { ONCHAIN, rpcUrlOf } from './onchain-pools.mjs'
import { decodeText, decodeDecimals } from './text-evidence.mjs'
import { normalizeUntrusted } from '../../evm/core/stocks/untrusted-text.mjs'

/** @typedef {import('./text-batch.mjs').Ask} Ask */
/** @typedef {import('./text-batch.mjs').Block} Block */
/** @typedef {import('./text-batch.mjs').FetchLike} FetchLike */
/** `alone`: it was asked by itself in this read. `ends` is empty when even then the node gave no answer for it.
 * @typedef {import('./text-batch.mjs').TokenCalls & { alone?: boolean }} Said */
/** What every reader here can be given. `known`: listed tokens; when a read fails, one of them that is read says that the node
 * is up. `last`: when a token was last asked alone, in ms (0: never).
 * @typedef {{ chain: string, chainId?: number | null, addresses: string[], known?: string[], last?: (a: string) => number, fetchImpl?: FetchLike, env?: NodeJS.ProcessEnv, sleep?: (ms: number) => Promise<unknown>, clock?: () => number }} Query */

export const READ_REQUESTS = 300
export const READ_ALONE = 50
/** Nothing is asked later than this after a read began. */
export const READ_MS = 60_000
const PACE_MS = 250

/**
 * How `asks` of every address end, all at one block. An address that is not in the result was not read.
 * @param {Query & { asks: readonly Ask[], pin?: { block?: Block | null } }} q
 * @returns {Promise<Map<string, Said>>}
 */
export async function readAll ({ chain, chainId = null, asks, addresses, known = [], last = () => 0, fetchImpl = fetch, env = process.env, pin = {}, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), clock = Date.now }) {
  /** @type {Map<string, Said>} */
  const out = new Map()
  const until = clock() + READ_MS
  let sent = 0, refused = false
  /** @type {FetchLike} */
  const ask = async (url, init) => { if (sent >= READ_REQUESTS) { refused = true; throw new Error("the read's requests are used up") } sent++; return fetchImpl(url, init) }
  const over = () => refused || clock() >= until
  const list = [...new Set(addresses.map((a) => String(a).toLowerCase()))].sort((a, b) => last(a) - last(b)), listed = [...new Set(known.length ? [known[0], known[known.length - 1]] : [])]
  /** @param {string[]} part @param {boolean} whole */
  const read = (part, whole) => readCalls({ chain, chainId, asks, addresses: part, fetchImpl: ask, env, pin, whole })
  for (let i = 0; i < list.length && !over(); i += MAX_PER_RUN) {
    const r = await readSplitting(/** @type {any} */ ({ part: list.slice(i, i + MAX_PER_RUN), read: (/** @type {string[]} */ part) => read(part, false), sleep, paceMs: PACE_MS, stop: over, cut: () => refused, known: listed }))
    for (const [a, x] of [...r.evidence, ...r.broken]) out.set(a, x)
    // The node answers for others and not for these: they broke, like the rest that did.
    if (pin.block && (r.up || r.evidence.size)) for (const a of r.unreadable) out.set(a, { block_number: pin.block.number, ends: [], unread: true })
    await sleep(PACE_MS)
  }
  const broken = [...out].filter(([, x]) => x.unread).slice(0, READ_ALONE)
  for (const [a, x] of broken) {
    if (over()) break
    const whole = (await read([a], true)).get(a)
    if (whole) {
      // Alone, one call that burns its gas may leave too little for the next: what that one said among the others stays.
      const ends = whole.ends.map((e, i) => (typeof e === 'string' && typeof x.ends[i] === 'object' ? x.ends[i] : e))
      out.set(a, { ...whole, ends, alone: true }); continue
    }
    // No answer: the token's doing only when the node still answers for a listed one. Else it is the node, and nothing is said.
    if (over() || !listed.length || !(await read([listed[0]], false)).size) break
    out.set(a, { ...x, alone: true })
  }
  return out
}

/**
 * symbol() and name() of every address, for the symbol sweep: Map address -> { block_number, symbol_return, name_return,
 * unread?, alone? }.
 * @param {Query} q
 */
export async function readAllTexts (q) {
  const got = await readAll({ ...q, asks: ['symbol', 'name'] })
  return new Map([...got].map(([a, { ends, ...rest }]) => [a, { ...rest, symbol_return: bytesOf(ends[0]), name_return: bytesOf(ends[1]) }]))
}

/**
 * The evidence of new cases: symbol(), name() and decimals() as the contract returned them, at one block. Returns
 * { evidence: Map address -> text_evidence (schemas/v2/stock-case), not_read: [addresses], later: [addresses] }. `later`: a token
 * that broke among the others and had no turn alone in this read (READ_ALONE, its time): its case waits for the next run. ⚠ `null` for a text in a case's
 * evidence is read as "it has none", so a token whose symbol() or name() was not read gets no evidence at all: the case then
 * says that the chain was not read. decimals() not read: the key is left out.
 * `collector`: Map address -> { symbol, name } as the collector saw them.
 * @param {Query & { collector?: Map<string, { symbol?: string | null, name?: string | null }> }} q
 */
export async function readCaseEvidence ({ chainId = null, collector = new Map(), ...q }) {
  /** @type {{ block?: Block | null }} */
  const pin = {}
  const got = await readAll({ ...q, chainId, asks: ['symbol', 'name', 'decimals'], pin })
  const { url, label } = rpcUrlOf(q.chain, q.env ?? process.env)
  /** @type {Map<string, Record<string, unknown>>} */
  const evidence = new Map()
  /** @type {string[]} */
  const notRead = []
  /** @type {string[]} */
  const later = []
  for (const a of new Set(q.addresses.map((x) => String(x).toLowerCase()))) {
    const said = got.get(a), block = pin.block
    // Reverted under the gas limit is not its answer; asked alone it is (text-batch.mjs).
    /** @param {number} i */
    const answered = (i) => Boolean(said && !said.empty && (typeof said.ends[i] === 'object' || (said.alone && said.ends[i] === 'reverted')))
    if (!said || !block || !answered(0) || !answered(1)) { (said?.unread && !said.alone ? later : notRead).push(a); continue }
    const symbolReturn = bytesOf(said.ends[0]), nameReturn = bytesOf(said.ends[1]), seen = collector.get(a) || {}
    /** @param {string | null} ret @param {string | null | undefined} text */
    const same = (ret, text) => ret != null && normalizeUntrusted(decodeText(ret) || '') === normalizeUntrusted(text || '')
    evidence.set(a, {
      chain_id: chainId,
      block_number: block.number,
      block_hash: block.hash,
      symbol_return: symbolReturn,
      name_return: nameReturn,
      matches_collector: same(symbolReturn, seen.symbol) && same(nameReturn, seen.name),
      reproduce: `cast call --block ${block.number} ${a} 'symbol()(string)' --rpc-url ${label === 'public' ? url : '<an RPC for this chain>'}`,
      needs_archive_rpc: !(/** @type {any} */ (ONCHAIN)[q.chain].archive),
      // Kept with the case (coordinator, 19.12): a token list entry needs it, and the chain is the only source.
      ...(answered(2) ? { decimals: decodeDecimals(bytesOf(said.ends[2])) } : {}),
    })
  }
  return { evidence, not_read: notRead, later }
}
