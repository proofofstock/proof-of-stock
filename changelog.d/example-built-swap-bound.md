### Fixed
- **The agent-buy example holds the built swap itself to the checked route** (self-audit, 10.12). Before it handed a
  KyberSwap build over, it checked the router, the fee lists and that the calldata named the token, the wallet and
  USDC somewhere; it never read what the swap spends or the least it accepts back, so a build with a minimum of 1 (any
  price) passed. `builtSwap` now reads the swap's own description from the calldata, and a build that is not USDC into
  the checked contract, for the wallet bought for, for exactly the dollars asked, with at least the checked route's
  amount at `SLIPPAGE_BPS` back, is refused and never handed over.
