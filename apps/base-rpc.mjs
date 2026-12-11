// apps/base-rpc.mjs: a Base node caller and the constants /stats "Product, per week" reads USDC payments with
// (apps/stocks-product.mjs). The paying wallets are read from USDC's Transfer logs into the payee, only when /stats is
// opened, and only where passes are sold.

export const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

/**
 * Payers that are us: the test wallet that made the first purchase end to end. /stats never counts a payment from one
 * of these as a customer's.
 */
export const OUR_PAYERS = Object.freeze(['0x376a832d9827b157c9e7502e11af1e45c8224a88'])

/**
 * One JSON-RPC call to a Base node. An answer can run past the anchor mirror's 512 KB cap, so this one allows
 * MAX_BYTES; the node is still a stranger: no redirects, a timeout, a cap.
 */
export const MAX_BYTES = 8 * 1024 * 1024
export function rpcCaller ({ url, fetchImpl = fetch, timeoutMs = 20_000 }) {
  if (!/^https:\/\//.test(String(url))) throw new Error('the Base node must be an https url')
  return async (method, params = []) => {
    const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, redirect: 'error',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(timeoutMs) })
    // The status rides on the error, so a caller tells a rate limit by its number, not by its text (audit, 09.12).
    if (!r.ok) throw Object.assign(new Error(`${method}: the node answered ${r.status}`), { status: r.status })
    const text = await r.text()
    if (text.length > MAX_BYTES) throw new Error(`${method}: the node answered ${text.length} bytes`)
    const j = JSON.parse(text)
    if (j && j.error) throw new Error(`${method}: ${String(j.error.message || j.error).slice(0, 120)}`)
    return j ? j.result : undefined
  }
}
