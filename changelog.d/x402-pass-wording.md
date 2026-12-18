### Fixed
- **The catalogue text no longer sells old impostor case events with the pass** (outside review of #595, 18.12). The
  `/openapi.json` description and its `x-guidance` said the x402 pass also bought case events older than 30 days. Since
  the 30-day key, those older than 14 days need that key in `X-POS-Key`, and the pass does not open them: both texts now
  say so, as the route's own entry already did.
