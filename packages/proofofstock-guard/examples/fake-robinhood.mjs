// packages/proofofstock-guard/examples/fake-robinhood.mjs: a fake Robinhood for the tests of the guard's own read on
// Robinhood Chain (0.7.0): Robinhood's asset list (status, multipliers, deployments), its price list (isTradingHalt,
// generatedAt, deployments), and a Robinhood Chain RPC (the latest block, the chain id, a token's paused()).
// Not shipped (package.json `files`), not used by the guard itself.
//
// The URLs, the selector and the chain ids are written here as literals, never imported from the guard: a wrong one
// in the guard then reaches nothing here, and the tests go red (outside review of #541, 15.12). The shapes follow
// Robinhood's live answers as probed on 15.12: every number a decimal string, `pendingMultiplier: ""` when nothing is
// pending, chainId a number, a `deployments` list on every asset and every quote, an HTTP Date on both lists.
const ASSETS_URL = 'https://api.robinhood.com/rhj/assets'
const PRICES_URL = 'https://api.robinhood.com/rhj/prices'
const RPC_URL = 'https://rpc.mainnet.chain.robinhood.com'
const PAUSED_SELECTOR = '0x5c975abb' // paused()
const CHAIN_ID = 4663
const CHAIN_HEX = '0x1237'

const w = (n) => BigInt.asUintN(256, BigInt(n)).toString(16).padStart(64, '0')
const reply = (status, body, date = null) => ({ status, ok: status >= 200 && status < 300, headers: { get: (k) => (String(k).toLowerCase() === 'date' && date != null ? (typeof date === 'string' ? date : new Date(date).toUTCString()) : null) }, json: async () => body })
// The address as the lists write it: as given, or (listCase) all lower or all upper case after the 0x.
const caseOf = (a, c) => (c === 'lower' ? a.toLowerCase() : c === 'upper' ? '0x' + a.slice(2).toUpperCase() : a)
const dep = (t) => [{ contractAddress: caseOf(t.address, t.listCase), chainId: CHAIN_ID, networkName: 'robinhood', transporterEnabled: true, replicatorEnabled: false }]

/**
 * Wrap a fetch so that Robinhood's two lists and the Robinhood Chain RPC are answered here; everything else goes to
 * `fetchImpl`. `state` (mutable):
 *   tokens: [{ address, symbol, status = 'ASSET_STATUS_ACTIVE', multiplier = '1.000000000000000000', pending = '',
 *              halted = false, paused = false, quoteAgeS = 2, listCase, inAssets = true, inPrices = true }]
 *     listCase 'lower' or 'upper' writes the address in that case in both lists; inAssets / inPrices false leaves the
 *     token out of that list;
 *     status/halted/multiplier/pending may be 'absent' (the field left out); halted also 'no_quote' (no quote for the
 *     token) or 'twice' (two quotes, the first not halted, the second halted) or 'twice_clear' (two, neither halted);
 *     pending 'garbage' is not a number; paused also 'revert' or 'garbage'; quoteAgeS null leaves generatedAt out.
 *   assetsDown, pricesDown, rpcDown (HTTP status); assetsDateAgeS, pricesDateAgeS (the HTTP Date's age, default 1;
 *   null sends no Date, 'garbage' one that is not a date); headAgeS (default 1); chainId (default 0x1237; 'error' answers an error item);
 *   now: () => ms. Every RPC batch is logged in `state.requests`, every list read in `state.listReads`.
 */
export function withRobinhood (fetchImpl, state = {}) {
  state.tokens = state.tokens || []
  state.requests = state.requests || []
  state.listReads = state.listReads || []
  const nowMs = () => (state.now ? state.now() : Date.now())
  // 'garbage' sends a Date header that is not a date.
  const dateOf = (ageS) => (ageS === null ? null : ageS === 'garbage' ? 'Thu, 99 Smarch 20x6 25:61:61 GMT' : nowMs() - 1000 * (ageS ?? 1))
  const tok = (a) => state.tokens.find((t) => t.address.toLowerCase() === String(a).toLowerCase())
  const field = (v, dflt, name) => (v === 'absent' ? {} : { [name]: v === undefined ? dflt : v })
  return async (url, init = {}) => {
    const u = String(url)
    if (u === ASSETS_URL) {
      state.listReads.push('assets')
      if (state.assetsDown) return reply(state.assetsDown, {})
      return reply(200, {
        assets: state.tokens.filter((t) => t.inAssets !== false).map((t) => ({
          id: 'x', tokenSymbol: t.symbol, tokenName: t.symbol + ' token', deployments: dep(t),
          ...field(t.multiplier, '1.000000000000000000', 'currentMultiplier'),
          ...field(t.pending === 'garbage' ? 'two' : t.pending, '', 'pendingMultiplier'),
          ...field(t.status, 'ASSET_STATUS_ACTIVE', 'status'),
          tokenDecimals: 18, isin: 'US0000000000',
        })),
      }, dateOf(state.assetsDateAgeS))
    }
    if (u === PRICES_URL) {
      state.listReads.push('prices')
      if (state.pricesDown) return reply(state.pricesDown, {})
      const quote = (t, halt) => ({ tokenSymbol: t.symbol, deployments: dep(t), bid: '100', ask: '100.1', currency: 'USD', ...field(halt, false, 'isTradingHalt'),
        ...(t.quoteAgeS === null ? {} : { generatedAt: new Date(nowMs() - 1000 * (t.quoteAgeS ?? 2)).toISOString() }) })
      const quotes = state.tokens.filter((t) => t.inPrices !== false).flatMap((t) => (t.halted === 'no_quote' ? [] : t.halted === 'twice' ? [quote(t, false), quote(t, true)] : t.halted === 'twice_clear' ? [quote(t, false), quote(t, false)] : [quote(t, t.halted)]))
      return reply(200, { quotes }, dateOf(state.pricesDateAgeS))
    }
    if (u !== RPC_URL) return fetchImpl(url, init)
    const calls = JSON.parse(init.body)
    if (!Array.isArray(calls)) return fetchImpl(url, init)
    state.requests.push(calls)
    if (state.rpcDown) return reply(state.rpcDown, { error: 'down' })
    const time = Math.floor(nowMs() / 1000) - (state.headAgeS ?? 1)
    const one = (c) => {
      if (c.method === 'eth_getBlockByNumber') return { result: { number: '0x' + (9_000_000).toString(16), timestamp: '0x' + time.toString(16), hash: '0x' + 'cd'.repeat(32) } }
      if (c.method === 'eth_chainId') return state.chainId === 'error' ? { error: { code: -32000, message: 'unavailable' } } : { result: state.chainId || CHAIN_HEX }
      if (c.method === 'eth_call' && c.params[0].data === PAUSED_SELECTOR) {
        const t = tok(c.params[0].to)
        const v = t ? t.paused ?? false : 'revert'
        if (v === 'revert') return { error: { code: 3, message: 'execution reverted' } }
        if (v === 'garbage') return { result: '0x' + w(7) }
        return { result: '0x' + w(v ? 1 : 0) }
      }
      return { error: { code: -32601, message: 'method not found' } }
    }
    return reply(200, calls.map((c) => ({ jsonrpc: '2.0', id: c.id, ...one(c) })))
  }
}
