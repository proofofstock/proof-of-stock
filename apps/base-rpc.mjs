// apps/base-rpc.mjs: a Base node caller and the constants /stats "Product, per week" reads USDC payments with
// (apps/stocks-product.mjs). The paying wallets are read from USDC's Transfer logs into the payee, only when /stats is
// opened, and only where passes are sold.

export const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

/**
 * @typedef {{ wallet: string, label: string, does: string }} FirstPartyPayer
 *   wallet: lowercase 0x address; label: the short name /stats shows; does: what the wallet pays us for.
 */
/**
 * Payers that are us, each labelled (growth plan, owner 17.12: no wash trading; our own usage is real work, said as
 * ours). /stats never counts a payment from one of these as an external payer's: it shows them apart, under their label.
 * Any number we publish about payers is the external one. A wallet of ours that is not here goes in
 * STP_STATS_OWN_WALLETS (deployment/STATS.md).
 * @type {ReadonlyArray<Readonly<FirstPartyPayer>>}
 */
export const FIRST_PARTY_PAYERS = Object.freeze([
  { wallet: '0x376a832d9827b157c9e7502e11af1e45c8224a88', label: 'test wallet', does: 'made the first purchase end to end' },
  { wallet: '0xfe0e21f7e76621daf2715d066e923f0b5d9a80a3', label: 'Bazaar autopay', does: 'the monthly pass that keeps the CDP Bazaar listing live' },
  { wallet: '0x37ae2d86d16c47c081d95e80405b3d890aa176a2', label: 'Checked Buyer', does: 'our demo agent, paying for a check before it buys' },
].map((p) => Object.freeze(p)))

/** The first-party wallets alone, lowercase. */
export const OUR_PAYERS = Object.freeze(FIRST_PARTY_PAYERS.map((p) => p.wallet))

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
