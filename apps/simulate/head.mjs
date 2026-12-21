// apps/simulate/head.mjs: the block simulate_buy's quotes are read at, read once and shared (latency audit, 18.12).
//
// Each quote used to read its own head: `latest`, then the block PIN_BEHIND under it (quote-aerodrome.mjs,
// quote-uniswap.mjs), two round trips before its one batch. One answer makes up to a dozen quotes (the buy, the
// sell-backs, the sizes), and on a public node those header reads were nearly half of its calls, all in sequence.
// Here the pinned block is read once per chain and handed to every quote that starts within HEAD_REUSE_MS: concurrent
// answers share the one read in flight, and back-to-back ones reuse it.
//
// ⚠ NEVER A STATE OLDER THAN THE BLOCK THE ANSWER NAMES. A shared head is only a block number and hash: every quote that
//   takes it reads the pools AT that block (by hash, requireCanonical), and names that block in its answer. Nothing read
//   at one block is passed off as another's. A hash a node no longer holds as canonical makes the quote read a fresh
//   head of its own, once, as before.
// ⚠ A FAILED READ IS NOT KEPT. Only a head that was read whole is shared; a failure is the caller's to handle (the quote
//   then reads its own head, the old way), and the next caller tries again.
// ⚠ NO NEW CALLS. It makes the same two reads one quote made before, through the same nodes; it only makes fewer of them.
import { PIN_BEHIND, NOT_YET_TRIES } from '../../scripts/stocks/onchain-pools.mjs'
import { NOT_YET } from './quote-aerodrome.mjs'

/** How long a pinned head is handed to new quotes: under one Base block (2 s), so a head is never reused past the next. */
export const HEAD_REUSE_MS = 1_000
const RPC_TIMEOUT_MS = 5_000
const NOT_YET_PAUSE_MS = 1_000
const QTY = /^0x[0-9a-fA-F]{1,64}$/

async function rpc (fetchImpl, url, method, params) {
  const r = await fetchImpl(url, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(RPC_TIMEOUT_MS) })
  if (!r.ok) throw new Error(`rpc answered ${r.status}`)
  const j = await r.json()
  if (j && !j.error && j.result === null && method === 'eth_getBlockByNumber') throw new Error('rpc: block not found')
  if (!j || j.error || j.result == null) throw new Error('rpc: ' + String(j?.error?.message || 'no result').slice(0, 120))
  return j.result
}

/**
 * The block PIN_BEHIND under the head, as the quotes read it: { number, hash, baseFee } (baseFee a BigInt or null).
 * Throws when it cannot be read whole.
 */
export async function readPinnedHead (fetchImpl, url, { notYetPauseMs = NOT_YET_PAUSE_MS } = {}) {
  const top = await rpc(fetchImpl, url, 'eth_getBlockByNumber', ['latest', false])
  if (!top || !QTY.test(String(top.number))) throw new Error('no head')
  const want = BigInt(top.number) - BigInt(PIN_BEHIND)
  if (want <= 0n) throw new Error('no head')
  let head
  for (let attempt = 1; ; attempt++) {
    try { head = await rpc(fetchImpl, url, 'eth_getBlockByNumber', ['0x' + want.toString(16), false]); break } catch (e) {
      if (!NOT_YET.test(String(e && e.message)) || attempt >= NOT_YET_TRIES) throw e
      await new Promise((resolve) => setTimeout(resolve, notYetPauseMs))
    }
  }
  if (!head || !QTY.test(String(head.number)) || BigInt(head.number) !== want || !/^0x[0-9a-fA-F]{64}$/.test(String(head.hash))) throw new Error('no head')
  return { number: Number(want), hash: String(head.hash).toLowerCase(), baseFee: QTY.test(String(head.baseFeePerGas)) ? BigInt(head.baseFeePerGas) : null }
}

/**
 * The shared reader. `pinned(key, fetchImpl, url)` gives the head for `key` (the chain), from a read started within
 * reuseMs, or from a new one. Counts what it saved, for the tests and /stats.
 */
export function createHeadReader ({ now = Date.now, reuseMs = HEAD_REUSE_MS, notYetPauseMs = NOT_YET_PAUSE_MS } = {}) {
  const memo = new Map() // key -> { at, p }
  const counts = { reads: 0, shared: 0 }
  function pinned (key, fetchImpl, url) {
    const t = now()
    const m = memo.get(key)
    if (m && t - m.at < reuseMs && t >= m.at) { counts.shared++; return m.p }
    counts.reads++
    const p = readPinnedHead(fetchImpl, url, { notYetPauseMs })
    const entry = { at: t, p }
    memo.set(key, entry)
    // A failure is never handed on: the entry goes, and the next caller reads again.
    p.catch(() => { if (memo.get(key) === entry) memo.delete(key) })
    return p
  }
  return { pinned, counts }
}
