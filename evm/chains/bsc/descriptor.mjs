// @ts-check
// evm/chains/bsc/descriptor.mjs: BNB Chain, as the verify-only service needs it (apps/stocks-verify-only.mjs): its id and
// its public explorer. No stables and no wrapped native here: nothing prices a token on this chain.
export const BSC_DESCRIPTOR = Object.freeze({
  chainId: 56,
  name: 'BNB Chain',
  explorer: Object.freeze({ webUrl: 'https://bscscan.com' }),
})
