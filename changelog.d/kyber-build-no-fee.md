### Security
- **No swap with a fee is dry-run or handed over** (owner, 09.12). KyberSwap's build builds whatever fee the route
  summary it is sent names (`extraFee`), added or raised on the way, without a new route. We never ask for a fee, so
  `simulate_buy` no longer sends a summary that names one to be built, and no longer dry-runs a built swap whose
  `feeReceivers` or `feeAmounts` are not empty: both are `unknown` with the new reason `build_has_fee` (schema and
  reason lists updated), said in the summary, never run as the route quoted. The agent buy example of the guard does
  the same before building and before handing a swap to the wallet, and refuses a swap whose fee lists cannot be read
  (the example is not shipped in the package: no version bump). Two new locks, `kyber-build-no-fee` and
  `agent-buy-no-fee`; the example's tests now build the router's real calldata.
