### Added
- **The passport serves the life of every tracked pool of a token** (`latest.liquidity.pool_lives`): the same fields as
  `deepest_pool_life` for each pool the recorder tracks, alive and deepest first, at most 20.
- **A KyberSwap route names the stock's own pools** (`route.stock_pool_ids`): the swaps that take the token in or hand
  it out, apart from hops between other tokens.
### Changed
- **`pool_not_drained_24h` judges every tracked pool of the stock in the route by its own life.** Aerodrome's quote
  often goes through a Slipstream pool of the stock that is not the deepest. Pool life tracked that pool, but the
  passport served only the deepest pool's life, so the rule was `unknown` (`pool_not_tracked`) and, being on by
  default, the only thing stopping such buys. Now each pool of the route that trades the stock and that pool life
  tracks must be alive, freshly read and hold no fall (`evidence.judged_pools`); hops between other tokens such as
  USDC and WETH are named (`evidence.other_pools`) and not judged. A pool of the stock pool life does not track still
  leaves the rule on the deepest pool alone (`deepest_pool_only`), and only when the deepest is in the route. A
  passport without `pool_lives` is judged as before.
