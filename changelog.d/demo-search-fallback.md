### Fixed
- **The Demo Agent goes on when the market search is out** (17.12). The agent searches GeckoTerminal from the visitor's
  browser, and GeckoTerminal limits how often one address may ask. A limited answer carries no CORS header, so the
  browser cannot read it, and the agent stopped with "The market search could not be read". It now says the search did
  not answer, which is never taken for an empty market, and takes the original from Proof of Stock's issuer-listed
  search. The guard still checks it and the buy is still simulated. Only our own search being out stops it. The same
  holds for `examples/agent-search.mjs`: `searchFlow` marks the `candidates` step `unavailable`, and the pick says
  `market_search_unavailable`.
- **The browser canary tells a third party's limit from our own outage.** After the agent's fallback, the console's
  refusal of that one search is not counted as an error, and the passing line notes "third-party search limited, fell
  back to the issuer-listed search". Without the fallback it stays an error, and a refusal of Base's RPC never is
  forgiven. If the fallback stops too, the check is red.

### Changed
- The lock jobs run in thirteen shards instead of twelve, to make room for the canary's new mutations.
