### Fixed
- **Wallet scan: `complete` and `wallet_verdict` follow one rule.** The API and MCP answer's `complete` had its own
  rule: it looked at the total unread count only. It could say `true` beside `incomplete` for a chain with tokens left
  unread, and beside `lookalike` for a summary missing a count. Both now come from `scanIsWhole` in
  `apps/stocks-wallet-scan.mjs`. A scan is whole when every count is present and something was read, every chain asked
  was read in full, and no token was left unread, in the total or on any chain. A look-alike found in a scan read in
  part still says `lookalike`, and is not `complete`. From outside review of #664.
