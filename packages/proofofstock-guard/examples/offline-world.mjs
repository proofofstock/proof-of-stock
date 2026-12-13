// packages/proofofstock-guard/examples/offline-world.mjs: a made-up Proof of Stock, Coinbase list and Base node, so the
// framework examples (vercel-ai.mjs, openai-agents.mjs, langchain.mjs) run offline and their tests need no network.
// Synthetic addresses only; nothing here is a real token.
import { ISSUER_ADDRESS_PREFIX } from '../index.mjs'
import { withBaseRpc } from './fake-base-rpc.mjs'

/** On the made-up issuer list, in the issuer's address form: the guard allows it. */
export const LISTED = ISSUER_ADDRESS_PREFIX.base + '3972930000000000a1'
/** A look-alike of it, not on the list: the guard refuses it and points to LISTED. */
export const LOOKALIKE = '0x' + 'ee'.repeat(20)

const json = (body) => ({ status: 200, ok: true, json: async () => body })
const proof = () => ({ issuer: 'coinbase', addresses: 1, addresses_sha256: 'a'.repeat(64), registry_hash: 'sha256:' + 'b'.repeat(64), reproduce: 'made up', stale: false, read_at: new Date().toISOString() })

/** A fetch that answers as Proof of Stock, Coinbase's list and a Base node would, for the two addresses above. */
export function offlineFetch ({ seen = [] } = {}) {
  return withBaseRpc(async (url) => {
    const u = String(url); seen.push(u)
    if (u.startsWith('https://api.coinbase.com/')) return json({ tokens: [{ contract_address: LISTED, symbol: 'EXAc' }] })
    if (u.startsWith('https://proofofstock.com/verify?')) {
      const address = new URL(u).searchParams.get('address')
      const base = { chain: 'base', registries_checked: ['coinbase:base'], registry_age_s: 5, list_proof: proof() }
      if (address === LISTED) return json({ ...base, listed: true, address, issuer: 'coinbase', symbol: 'EXAc', impostor: null })
      return json({ ...base, listed: false, address, issuer: null, symbol: null, impostor: address === LOOKALIKE ? { kinds: ['registry_symbol'], imitates_symbol: 'EXAc', listed_address: LISTED } : null })
    }
    throw new Error('offline world: unexpected request ' + u)
  })
}

/** Guard options for the offline world: the guard's own defaults otherwise. */
export const offlineGuardOptions = (extra = {}) => ({ fetchImpl: offlineFetch(), retryDelayMs: 0, ...extra })
