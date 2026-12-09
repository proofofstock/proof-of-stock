// packages/proofofstock-guard/examples/fake-base-rpc.mjs: a fake Base RPC for the tests of the guard's own read of the
// chain (0.5.0): the latest block, the chain id, isPaused(feature) on any token, and Chainlink's sequencer uptime feed.
// Not shipped (package.json `files`), not used by the guard itself.
import { BASE_RPC, IS_PAUSED, SEQUENCER_FEED, PAUSE_FEATURES } from '../index.mjs'

const w = (n) => BigInt.asUintN(256, BigInt(n)).toString(16).padStart(64, '0')

/**
 * Wrap a fetch so that POSTs to `rpcUrl` are answered by a fake Base node; everything else goes to `fetchImpl`.
 * `state` (mutable): { paused: { [token]: { TRANSFER, MINT, BURN, SEIZE } } (true, false, or 'revert'),
 *   sequencer: { answer, startedAt, updatedAt?, roundId?, answeredInRound? } | 'revert', headAgeS, chainId,
 *   down (HTTP status), now: () => ms }. updatedAt defaults to startedAt, roundId and answeredInRound to 1.
 * Every request is logged in `state.requests`.
 */
export function withBaseRpc (fetchImpl, state = {}, rpcUrl = BASE_RPC) {
  state.paused = state.paused || {}
  state.requests = state.requests || []
  const nowMs = () => (state.now ? state.now() : Date.now())
  const reply = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body })
  return async (url, init = {}) => {
    if (String(url) !== rpcUrl) return fetchImpl(url, init)
    const calls = JSON.parse(init.body)
    if (!Array.isArray(calls)) return fetchImpl(url, init) // a single call is someone else's (the guard sends batches)
    state.requests.push(calls)
    if (state.down) return reply(state.down, { error: 'down' })
    const time = Math.floor(nowMs() / 1000) - (state.headAgeS ?? 1)
    const seq = state.sequencer === undefined ? { answer: 0, startedAt: time - 86400 } : state.sequencer
    const one = (c) => {
      if (c.method === 'eth_getBlockByNumber') return { result: { number: '0x' + (40_000_000).toString(16), timestamp: '0x' + time.toString(16), hash: '0x' + 'ab'.repeat(32) } }
      if (c.method === 'eth_chainId') return { result: state.chainId || '0x2105' }
      if (c.method === 'eth_call') {
        const { to, data } = c.params[0]
        if (String(to).toLowerCase() === SEQUENCER_FEED && data === '0xfeaf968c') {
          if (seq === 'revert') return { error: { code: 3, message: 'execution reverted' } }
          return { result: '0x' + [seq.roundId ?? 1, seq.answer, seq.startedAt, seq.updatedAt ?? seq.startedAt, seq.answeredInRound ?? 1].map(w).join('') }
        }
        if (String(data).startsWith(IS_PAUSED)) {
          const f = Number(BigInt('0x' + data.slice(10)))
          if (f >= PAUSE_FEATURES.length) return { error: { code: 3, message: 'execution reverted' } }
          const v = (state.paused[String(to).toLowerCase()] || {})[PAUSE_FEATURES[f]]
          if (v === 'revert') return { error: { code: 3, message: 'execution reverted' } }
          if (v === 'garbage') return { result: '0x' + w(7) }
          return { result: '0x' + w(v ? 1 : 0) }
        }
      }
      return { error: { code: -32601, message: 'not in the fake' } }
    }
    return reply(200, calls.map((c) => ({ jsonrpc: '2.0', id: c.id, ...one(c) })))
  }
}
