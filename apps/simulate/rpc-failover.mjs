// apps/simulate/rpc-failover.mjs: a chain's JSON-RPC calls go to the next node when one cannot answer (05.12).
//
// simulate_buy read every chain through one node. When it rate-limited or dropped a call, the quote, the sell-back or
// the dry run became `unknown` (rpc_unavailable, estimate_disagrees), and the one retry there was went to the same node.
// Outside QA and an outside audit both met it on 05.12. Now a call that the node itself failed goes to the next node of
// the chain's list (scripts/stocks/onchain-pools.mjs rpcUrlsOf) and a node that failed waits NODE_COOLDOWN_MS before it
// is asked first again.
//
// ⚠ ONLY A NODE'S OWN FAILURE MOVES THE CALL. A transport error, an HTTP error, an answer that is not JSON, and a
//   JSON-RPC error that says the node is limited, busy, broken, lacks the method or does not have the block. Never a
//   revert, a gas answer or an invalid-params error: those are answers about the transaction, and another node is not
//   asked until one of them says what we would like to hear.
// ⚠ IT NEVER MIXES ANSWERS. Each call is answered by one node, as it answered. The reads that must agree are pinned to
//   one block by its hash (quote-aerodrome.mjs, sim-evm.mjs); a node that does not have that block yet says so, and the
//   call moves on or fails. A failure here is still `unknown`, never an allow.
// ⚠ IT IS A FETCH. Callers keep their own code: the wrapper is handed where they took fetch, answers for the chain's
//   first URL, and passes any other URL straight through.

export const NODE_COOLDOWN_MS = 30_000
/**
 * The first node's own time (outside audit, 09.12). The callers give a call 5 s (sim-evm.mjs, quote-aerodrome.mjs); a
 * node that hangs used to spend all of it, and the caller's timeout read as the caller giving up, so the hung node was
 * never left or cooled. Now the failover owns a shorter time for the first try: a node that has not answered by then
 * is a node failure, and the call moves on with time left. `firstTryMs` sets it per wrapper.
 */
export const FIRST_TRY_TIMEOUT_MS = 3_000
/** A retry gets a timeout of its own: the caller's signal may already have spent its time on the node that failed. */
export const RETRY_TIMEOUT_MS = 8_000
/** The most of an answer read from a node (outside audit, 09.12): a larger one is the node failing, never held whole. */
export const MAX_ANSWER_BYTES = 8 * 1024 * 1024

/** The answer's text, at most `max` bytes, or null past it (the rest is let go unread). */
export async function readCapped (r, max = MAX_ANSWER_BYTES) {
  const declared = Number(r.headers && typeof r.headers.get === 'function' ? r.headers.get('content-length') : NaN)
  if (Number.isFinite(declared) && declared > max) { if (r.body && typeof r.body.cancel === 'function') r.body.cancel().catch(() => {}); return null }
  if (r.body && typeof r.body.getReader === 'function') {
    const reader = r.body.getReader(), parts = []
    let n = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      n += value.byteLength
      if (n > max) { reader.cancel().catch(() => {}); return null }
      parts.push(value)
    }
    return Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength))).toString('utf8')
  }
  // A test's fake response may have text() or json() alone.
  const text = typeof r.text === 'function' ? await r.text() : JSON.stringify(await r.json())
  return Buffer.byteLength(text) > max ? null : text
}
/** The process-wide memory of nodes that failed: url → the time it may be asked first again. */
const COOLING = new Map()

const NODE_ERROR = /rate.?limit|too many requests|limit exceeded|exceeded .*limit|capacity|busy|overloaded|timeout|timed out|temporar|unavailable|internal error|header not found|unknown block|block not found|missing trie node|method not found|not supported|does not exist\/is not available/i
// The codes a node uses for itself: limit exceeded, internal error, method not found, and the provider range -32099..-32000
// only when the message says it is about the node (a -32000 is also how geth says "execution reverted").
const NODE_CODES = new Set([-32005, -32603, -32601])

/** Whether a JSON-RPC answer is the node failing rather than an answer: null when it is an answer. */
export function nodeFailure (j) {
  if (Array.isArray(j)) return null // a batch is passed on as it is; nothing here sends one
  if (!j || typeof j !== 'object') return 'not_json_rpc'
  if (!j.error) return j.result === undefined ? 'no_result' : null
  const code = Number(j.error.code), m = String(j.error.message || '')
  // Revert data (a selector or more) is the contract's answer, whatever its reason string says ("busy", "unavailable").
  if (typeof j.error.data === 'string' && /^0x[0-9a-f]{8}/i.test(j.error.data)) return null
  // A revert or a gas answer is about the transaction, whatever code it came with.
  if (code === 3 || /revert/i.test(m) || /gas required exceeds|exceeds block gas limit|gas cap|out of gas|intrinsic gas|insufficient funds/i.test(m)) return null
  if (code === -32602) return null
  if (NODE_CODES.has(code) || NODE_ERROR.test(m)) return 'node_error'
  return null
}


/**
 * A fetch that answers for the chain's first URL from the first node of `urls` that can: nodes cooling down after a
 * failure are asked last, in their order. Other URLs go straight to `fetchImpl`. If every node fails, the last
 * failure is what the caller gets (the response, or the thrown error), exactly as one node would have given it.
 *
 * The returned fetch has `.bound()`: a fetch for ONE reading (outside audit, 09.12). Its first call may move from node
 * to node like any other; once a node has answered, every later call of that reading goes to that node alone, and a
 * failure there is the reading's failure, never a move. A reading made of several calls (the recorder pins a block by
 * number, then reads it in chunks) is then one node's, so its block hash and its data cannot come from two nodes.
 * `.bound(node)` starts bound to that node (one a reading before it answered): the recorder reuses one pinned block for
 * a run's tokens, and each token's reading then goes to the node that pinned it, or fails. `.node()` on a bound fetch
 * names the node it is bound to (null until one answered); a fetch with one node names that node, one with none has no
 * `.node`.
 *
 * A caller may say its own time for a call in `init.firstTryMs` (onchain-pools.mjs does, from its timeout): the first
 * try then gets that, so it ends before the caller's own timeout and the call can still move on.
 * Every answer from the chain's URL is read at most `maxAnswerBytes`, with one node as with several.
 * @param {Function} fetchImpl
 * @param {string[]} urls      the chain's nodes, first one first (rpcUrlsOf)
 * @param {{ now?: () => number, cooling?: Map, onSwitch?: (from: string, to: string, why: string) => void, firstTryMs?: number, maxAnswerBytes?: number }} [o]
 */
export function nodeFailover (fetchImpl, urls, { now = Date.now, cooling = COOLING, onSwitch = null, firstTryMs = FIRST_TRY_TIMEOUT_MS, maxAnswerBytes = MAX_ANSWER_BYTES } = {}) {
  const list = [...new Set((urls || []).filter(Boolean))]
  const pass = (url, init = {}) => { const { firstTryMs: _, ...rest } = init; return fetchImpl(url, rest) }
  if (list.length === 0) { const f = (url, init) => pass(url, init); f.bound = () => f; return f }
  if (list.length === 1) {
    // One node: nothing to move to, but its answer is still read at most maxAnswerBytes (outside audit, 09.12).
    const f = async (url, init = {}) => {
      const r = await pass(url, init)
      if (url !== list[0] || !r || !r.ok) return r
      const text = await readCapped(r, maxAnswerBytes)
      if (text == null) throw new Error('answer_too_large')
      return new Response(text, { status: r.status, headers: { 'content-type': 'application/json' } })
    }
    f.bound = () => f
    f.node = () => list[0]
    return f
  }
  // One call, from the first node that can, or from `only` alone. Returns { response, node }: the node that answered,
  // null when none did (the response is then the last failure).
  const ask = async (init, only) => {
    const { firstTryMs: hint, ...rest } = init
    const firstMs = Number.isFinite(hint) && hint > 0 ? hint : firstTryMs
    const t = now()
    const order = only ? [only] : [...list.filter((u) => !(cooling.get(u) > t)), ...list.filter((u) => cooling.get(u) > t)]
    let last = null, prev = null
    // Only the last failure reaches the caller; an earlier one's unread body is let go, not left open.
    const drop = () => { const b = last && last.response && last.response.body; if (b && typeof b.cancel === 'function' && !last.response.bodyUsed) b.cancel().catch(() => {}) }
    const fail = (x) => { drop(); last = x }
    for (let i = 0; i < order.length; i++) {
      const u = order[i]
      // Every try has a time of its own, owned here (the first one shorter, so a hung first node leaves time for the
      // next), and still stops when the caller gives up. The node's answer is read inside that time too.
      // A reading bound to its node has no next node (outside audit, 09.12): its one try gets the caller's whole time,
      // never a share of it, so a node that is slow but answers is not failed. With no caller's signal it still ends.
      const ms = only ? (rest.signal ? null : RETRY_TIMEOUT_MS) : i === 0 ? firstMs : RETRY_TIMEOUT_MS
      const own = ms == null ? null : AbortSignal.timeout(ms)
      const signal = !own ? rest.signal : rest.signal ? AbortSignal.any([rest.signal, own]) : own
      if (prev && onSwitch) onSwitch(prev.url, u, prev.why)
      let why
      try {
        const r = await fetchImpl(u, { ...rest, signal })
        if (!r) { why = 'no_response'; fail({ error: new Error('no_response') }) }
        else if (!r.ok) { why = `http_${r.status}`; fail({ response: r }) }
        else {
          // Read once, as text, at most maxAnswerBytes: a larger answer is the node failing.
          const text = await readCapped(r, maxAnswerBytes)
          if (text == null) { why = 'too_large'; fail({ error: new Error('answer_too_large') }) }
          else {
            let j = null
            try { j = JSON.parse(text) } catch (_) { /* said below */ }
            why = j == null ? 'not_json' : nodeFailure(j)
            const response = new Response(text, { status: r.status, headers: { 'content-type': 'application/json' } })
            if (!why) { cooling.delete(u); drop(); return { response, node: u } }
            fail({ response })
          }
        }
      } catch (e) {
        if (rest.signal && rest.signal.aborted) {
          // The caller's own time ran out while this node held the call: the node hung, so it is cooled and the next
          // call asks another first. A cancellation (anything but a timeout) is not the node's doing: nothing is cooled.
          // Either way no other node is asked: the caller has stopped waiting.
          const reason = rest.signal.reason
          if (reason && reason.name === 'TimeoutError') cooling.set(u, now() + NODE_COOLDOWN_MS)
          throw e
        }
        // Our own time ran out (a hang), or the transport failed: the node failed, and the call moves on.
        why = own && own.aborted ? 'node_timeout' : ((e && e.name) || 'fetch_error'); fail({ error: e })
      }
      cooling.set(u, now() + NODE_COOLDOWN_MS)
      prev = { url: u, why }
    }
    if (last && last.error) throw last.error
    return { response: last.response, node: null }
  }
  const f = async (url, init = {}) => (url !== list[0] ? pass(url, init) : (await ask(init, null)).response)
  f.bound = (start = null) => {
    let node = start && list.includes(start) ? start : null
    const g = async (url, init = {}) => {
      if (url !== list[0]) return pass(url, init)
      const r = await ask(init, node)
      if (!node && r.node) node = r.node
      return r.response
    }
    g.node = () => node
    return g
  }
  return f
}
