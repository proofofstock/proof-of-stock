### Added
- **Aerodrome's line quotes Slipstream V3** (15.12). The recorder's second Base factory (`aero`, `0x9cb2…7a76`), where
  the stock tokens' deepest Aerodrome pools now sit, is Aerodrome's own Slipstream V3, not a fork as the 28.11 note
  said. Its quoter is a Metaquoter that quotes by pool. It is pinned with its SwapRouter (both exact matches on
  Sourcify). The pairing is proved per pool at the quote's block: the Router's `factory()`, the factory's `getPool` and
  the pool's own `factory()` must agree, or that pool, or for the Router the whole deployment, quotes nothing
  (`quoter_mismatch`). Aerodrome's line now answers the better of the two deployments. A V3 route is named
  `aerodrome-v3-cl-<spacing>`, and its buy, sell-back, dry run and sell leg all go through V3's own router.
  `pool_not_drained_24h` judges that pool by its own life.
- `quote.gas.basis` gains `not_estimated`: the Metaquoter gives no gas estimate, and none is made up (`units` and `usd` null).

### Changed
- An Aerodrome sell-back is held to the issuer's policy for the router of the deployment its own quote chose, not for
  every Aerodrome router.
