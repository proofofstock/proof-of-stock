// packages/buy-skill/buy-stock-token/scripts/fake-world.mjs: every answer the buy flow reads, made up, for the tests.
// Every number here is invented: $645 a token against a $650 reference.
import { withBaseRpc } from '../../../proofofstock-guard/examples/fake-base-rpc.mjs'
import { KYBER_ROUTER } from '../../../proofofstock-guard/examples/agent-buy.mjs'

export const REAL = '0xb2' + '0'.repeat(20) + 'b2'.repeat(9)
export const WALLET = '0x' + 'ee'.repeat(20)
const proof = { issuer: 'coinbase', addresses_sha256: 'a'.repeat(64), reproduce: 'curl ...', stale: false }
const res = (status, body) => ({ status, ok: status < 400, json: async () => body })

function simulated (a, { dry = 'would_succeed' } = {}) {
  const usd = Number(a.usd), price = 645, ref = 650, premium = price / ref - 1
  const out = usd / price, min = out * (1 - Number(a.slippage_bps) / 1e4)
  return {
    summary: 'made up', outcome: 'quoted', chain: a.chain, not_trading_signal: true,
    verdict: { listed: true, address: String(a.token).toLowerCase(), symbol: 'NVDAc', use_instead: null },
    amount_in: { usd, asset: 'USDC', base_units: String(Math.round(usd * 1e6)) },
    quote: { result: 'ok', source: 'aerodrome', fit: true, tokens_out: out, tokens_out_base_units: String(Math.floor(out * 1e8)), decimals: 8, effective_price_usd: price, min_received: min, min_received_base_units: String(Math.floor(min * 1e8)), slippage_bps: Number(a.slippage_bps) },
    premium: { reference_usd: ref, effective_premium: premium },
    premium_check: { limit: 0.03, limit_source: 'caller', within: true, within_refused: null },
    context: { market: { session: 'regular' }, transfers: { state: 'open', reason: null } },
    ...(a.wallet ? { simulation: { result: dry, reason: dry === 'unknown' ? 'rpc_unavailable' : null, wallet: a.wallet, revert: dry === 'would_revert' ? { kind: 'insufficient_balance' } : null, ...(dry === 'would_succeed' ? { sell_leg: { result: 'would_succeed', reason: null, sell_reverted: false } } : {}) } } : {}),
  }
}

const w32 = (v) => BigInt(v).toString(16).padStart(64, '0')
const aw = (a) => String(a).toLowerCase().replace(/^0x/, '').padStart(64, '0')
export const EXECUTOR = '0x8f10b468b06c6fd214b65f87778827f7d113f996'
/** The description, SwapDescriptionV2, as live builds carry it: the whole amount to the executor, no fees, flags 0x200. */
export function encodeDesc ({ src, dst, recipient, amount, min, flags = 0x200n, srcReceivers = [EXECUTOR], srcAmounts = null, feeReceivers = [], feeAmounts = [], permit = '' }) {
  // SwapDescriptionV2: srcToken, dstToken, srcReceivers[], srcAmounts[], feeReceivers[], feeAmounts[], dstReceiver,
  // amount, minReturnAmount, flags, permit; its dynamic parts after its 11 head words.
  const arr = (xs, enc) => w32(xs.length) + xs.map(enc).join('')
  const parts = [arr(srcReceivers, aw), arr(srcAmounts || srcReceivers.map(() => amount), w32), arr(feeReceivers, aw), arr(feeAmounts, w32), w32(permit.length / 2) + permit.padEnd(Math.ceil(permit.length / 64) * 64, '0')]
  const offs = []; let at = 11 * 32
  for (const p of parts) { offs.push(w32(at)); at += p.length / 2 }
  const descHead = [aw(src), aw(dst), offs[0], offs[1], offs[2], offs[3], aw(recipient), w32(amount), w32(min), w32(flags), offs[4]]
  return descHead.join('') + parts.join('')
}
/** KyberSwap's `swap(SwapExecutionParams)` calldata in its real layout, with made-up routing inside. */
export function encodeSwap ({ src, dst, recipient, amount, min, callTarget = EXECUTOR, approveTarget = '0x' + '00'.repeat(20), ...rest }) {
  const desc = encodeDesc({ src, dst, recipient, amount, min, ...rest })
  const target = w32(4) + 'deadbeef'.padEnd(64, '0')
  // SwapExecutionParams: callTarget, approveTarget, targetData, desc, clientData.
  const head = [aw(callTarget), aw(approveTarget), w32(5 * 32), w32(5 * 32 + target.length / 2), w32(5 * 32 + target.length / 2 + desc.length / 2)]
  const tuple = head.join('') + target + desc + w32(0)
  return '0xe21fd0e9' + w32(32) + tuple
}

/** A fake network for the flow. `dry` sets the dry run's result; `router` the router the build names; `swap` changes
 * what the built calldata says (recipient, min, dst, amount). */
export function world ({ dry = 'would_succeed', router = KYBER_ROUTER, swap = {}, tail = '' } = {}) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url); calls.push({ url: String(url), init })
    if (u.pathname === '/verify') {
      const a = u.searchParams.get('address')
      return res(200, a === REAL ? { address: REAL, listed: true, issuer: 'coinbase', symbol: 'NVDAc', registries_checked: ['coinbase:base'], registry_age_s: 60, list_proof: proof } : { address: a, listed: false, registries_checked: ['coinbase:base'] })
    }
    if (u.pathname === '/api/find') return res(200, { match: 'exact', matches: [{ chain: 'base', address: REAL }] })
    if (u.pathname === '/api/passport') return res(200, { issuer: { minted: true, paused: [] }, reference: { price_usd: 650 }, market_now: { session: 'regular' } })
    if (u.pathname === '/api/simulate') return res(200, simulated(init.method === 'POST' ? JSON.parse(init.body) : Object.fromEntries(u.searchParams), { dry }))
    if (u.pathname.endsWith('/routes')) return res(200, { data: { routeSummary: { tokenIn: u.searchParams.get('tokenIn'), tokenOut: u.searchParams.get('tokenOut'), amountIn: u.searchParams.get('amountIn'), amountOut: String(BigInt(u.searchParams.get('amountIn')) * 100000000n / 645000000n) } } })
    if (u.pathname.endsWith('/route/build')) {
      // The minimum at the slippage asked, as KyberSwap's build sets it (12.12: the guard's example asks for what keeps it
      // at or above the quote's minimum, never a fixed 0.5%).
      const { routeSummary: rs, recipient, slippageTolerance } = JSON.parse(init.body)
      const min = BigInt(rs.amountOut) * BigInt(10000 - slippageTolerance) / 10000n
      return res(200, { data: { routerAddress: router, data: encodeSwap({ src: rs.tokenIn, dst: rs.tokenOut, recipient, amount: rs.amountIn, min, ...swap }) + tail } })
    }
    if (u.host === 'api.coinbase.com') return res(200, { tokens: [{ contract_address: REAL, symbol: 'NVDAc', nav_price: '650' }] })
    throw new Error('unexpected request ' + url)
  }
  // The guard reads Base itself since 0.5.0 (a token's pause, the sequencer): a fake node that says not paused, up.
  return { fetchImpl: withBaseRpc(fetchImpl), calls }
}
