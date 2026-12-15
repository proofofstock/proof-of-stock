### Changed
- **`pool_not_drained_24h` holds for a route through the tracked deepest pool, with basis `deepest_pool_only`.** A
  quote whose route went through the deepest pool and any other pool (a KyberSwap split or hop) made the rule unknown
  (`pool_not_tracked`), and since the rule is on by default that made such buys unknown. Now the rule holds on the
  deepest pool's silence, with `basis: "deepest_pool_only"` and the route's other pools in `evidence.unchecked_pools`;
  the allow names it (`allow_basis: "partly_unverified"`, `unverified_rules`, the sentence), and `strict` leaves it held.
  A fall recorded on any pool of the route still fails the rule, and a route that does not go through the tracked pool
  stays `pool_not_tracked`. Serving the life of every stock pool, so each one of a route is judged, is the next step.
### Fixed
- **A Uniswap v4 route is recognised by the drained-pool rule.** The quoter names a v4 pool by its pool id alone
  (`route.pool_ids`, no `route.pool`); that shape was read as a route whose pools are not named, so every v4 quote
  left the rule unknown. It is now matched by its id.
