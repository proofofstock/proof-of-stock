// packages/buy-skill/buy-stock-token/scripts/fork.mjs: what tells a local development fork of Base from Base itself, for
// sandbox.mjs and spend.mjs --sandbox. On its own so that spend.mjs need not load the sandbox (which makes keys).
import { BASE_CHAIN_ID } from './chain.mjs'

const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}\/?$/

/** True only for an http RPC on this machine's loopback: the only place the sandbox and --sandbox talk to. */
export const isLoopbackRpc = (url) => LOOPBACK.test(String(url || ''))

/**
 * Whether `call` is a local development fork of Base: chain 8453 and an answer to anvil_nodeInfo or hardhat_metadata.
 * Returns 'anvil' or 'hardhat'; throws 'not_base' or 'not_a_fork'. Never true for a public node.
 */
export async function forkKind (call) {
  let chain
  try { chain = BigInt(await call('eth_chainId')) } catch (_) { throw new Error('rpc_unavailable') }
  if (chain !== BigInt(BASE_CHAIN_ID)) throw new Error('not_base')
  try { const i = await call('anvil_nodeInfo'); if (i && typeof i === 'object') return 'anvil' } catch (_) {}
  try { const m = await call('hardhat_metadata'); if (m && typeof m === 'object') return 'hardhat' } catch (_) {}
  throw new Error('not_a_fork')
}
