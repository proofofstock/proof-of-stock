// packages/proofofstock-guard/examples/fake-base-rpc.mjs: a fake Base RPC for the tests of the guard's own read of the
// chain (0.5.0): the latest block, the chain id, isPaused(feature) on any token, and Chainlink's sequencer uptime feed.
// Not shipped (package.json `files`), not used by the guard itself.
import { BASE_RPC, IS_PAUSED, SEQUENCER_FEED, PAUSE_FEATURES } from '../index.mjs'
import { decodeSwapCall } from './router-call.mjs'

const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const APPROVAL = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925'
const topic = (a) => '0x' + '0'.repeat(24) + String(a).toLowerCase().slice(2)
/** A traced ERC-20 log, as eth_simulateV1 gives it. */
export const transferLog = (token, from, to, value) => ({ address: token, topics: [TRANSFER, topic(from), topic(to)], data: '0x' + BigInt(value).toString(16).padStart(64, '0') })
export const approvalLog = (token, owner, spender, value) => ({ address: token, topics: [APPROVAL, topic(owner), topic(spender)], data: '0x' + BigInt(value).toString(16).padStart(64, '0') })
/**
 * The final transactions as a router that does what the call says would run them: the approve, then the swap paying
 * srcReceivers from the signer and the minimum (plus `extraOut`) of dstToken to dstReceiver from a pool.
 */
export function honestFinal (calls, { extraOut = 0n } = {}) {
  const [ap, sw] = calls
  const s = decodeSwapCall(sw.data)
  if (!s) return [{ status: '0x0', logs: [], error: { message: 'execution reverted' } }, { status: '0x0', logs: [] }]
  const amt = BigInt('0x' + ap.data.slice(74, 138)), spender = '0x' + ap.data.slice(34, 74)
  return [
    { status: '0x1', logs: [approvalLog(ap.to, ap.from, spender, amt)] },
    { status: '0x1', logs: [...s.srcReceivers.map((r, i) => transferLog(USDC, sw.from, r, s.srcAmounts[i])), transferLog(s.dstToken, '0x' + 'c0'.repeat(20), s.dstReceiver, s.minReturnAmount + extraOut)] },
  ]
}

const w = (n) => BigInt.asUintN(256, BigInt(n)).toString(16).padStart(64, '0')

/**
 * Wrap a fetch so that POSTs to `rpcUrl` are answered by a fake Base node; everything else goes to `fetchImpl`.
 * `state` (mutable): { paused: { [token]: { TRANSFER, MINT, BURN, SEIZE } } (true, false, or 'revert'),
 *   sequencer: { answer, startedAt, updatedAt?, roundId?, answeredInRound? } | 'revert', headAgeS, chainId,
 *   down (HTTP status), now: () => ms, decimals: { [token]: n | 'revert' } (USDC 6, any other 8),
 *   usdcBalance (BigInt, default 0), finalSim: (calls, params) => the calls' results or { error } (default honestFinal) }.
 *   updatedAt defaults to startedAt, roundId and answeredInRound to 1.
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
      if (c.method === 'eth_call' && c.params[0].data === '0x313ce567') {
        const to = String(c.params[0].to).toLowerCase(), d = (state.decimals || {})[to] ?? (to === USDC ? 6 : 8)
        return d === 'revert' ? { error: { code: 3, message: 'execution reverted' } } : { result: '0x' + w(d) }
      }
      if (c.method === 'eth_call' && String(c.params[0].data).startsWith('0x70a08231')) return { result: '0x' + w(state.usdcBalance ?? 0n) }
      if (c.method === 'eth_getStorageAt') return { result: '0x' + w(state.storageWord ?? 0n) }
      if (c.method === 'eth_simulateV1') {
        state.finalCalls = (state.finalCalls || []).concat([c.params[0]])
        const calls = c.params[0].blockStateCalls[0].calls
        const out = state.finalSim ? state.finalSim(calls, c.params[0]) : honestFinal(calls)
        return out && out.error ? { error: out.error } : { result: [{ number: '0x1', calls: out }] }
      }
      return { error: { code: -32601, message: 'not in the fake' } }
    }
    return reply(200, calls.map((c) => ({ jsonrpc: '2.0', id: c.id, ...one(c) })))
  }
}
