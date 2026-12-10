### Added
- **`simulate_buy` runs the sale too** (owner, 09.12). With a wallet, the dry run now executes, in one simulated block
  after the buy, an approve of the router and a sale of the amount the buy actually left in the wallet (a balance
  delta, never the quote), unsigned, through `eth_simulateV1`. `simulation.sell_leg` reports the venue, router, pools,
  amounts in and out, gas and the revert reason, and the token's buy, sell and wallet-to-wallet transfer tax measured
  separately by plain transfers in a second block. A sale that reverts is `would_revert` / `sell_reverted`; one that
  cannot be simulated is `unknown`, never a pass.
  - `check_before_buy` denies a wallet's dry run whose sale reverts (`simulated_buy`, reason `sell_reverted`); the
    guard's example agent stops on it too.
  - **One block for every leg.** On Base the dry run executes at the block Aerodrome's quote was read at (when the
    node still has it), with block overrides for the next block's time and the block's own base fee;
    `simulation.block_basis`, `head_time`, `block_overrides` and `quote_age_s` say which block and how old the quote is.
  - **`legs`**: four entries (buy and sell, quote and dry run), each with venue, pools (Kyber's `route[][]`), block,
    amounts, impact, tax, gas, success and error. A leg that was not run says so; it is never silently the verdict.
  - **`sizes`**: the asked size beside a small reference size, and `max_fit_usd` from a bounded search on the same
    venues (at most four RPC probes on Aerodrome, at most four aggregator calls with any Kyber leg, through the same
    per-second permits, after the dry run). `STP_SIZE_SEARCH=off` turns it off.

### Fixed
- **KyberSwap's "token not found" is no route, not an outage** (core-truth audit, 10.12). Its 4xx code 4011, which it
  gives for a token it does not know (most of Dinari's dShares on Base), was said as `aggregator_unavailable`; it is
  now `no_route` with `reason: "token_unknown_to_aggregator"`, in the quote and the sell-back. A 5xx carrying it stays
  an outage.
- **Outside review of the sell leg** (10.12). Any failure of the sale is `sell_reverted`, whatever its revert data
  (a string, a custom error, a `Panic`, none, out of gas); only the router's own minimum-out is told apart. On an exit
  quoted at the very block the sale runs on, that minimum-out is `sell_tax_suspected`, with the shortfall, and fails
  `check_before_buy`; on an exit quoted elsewhere it stays `unknown`. A sale that could not be read makes
  `simulated_buy` unknown (`sell_leg_unknown`), and a dry run with no sale run after it unknown too
  (`sell_leg_not_run`), strict or not, so the decision is never ALLOW, instead of leaving the buy's own pass. KyberSwap's "token not found" is read
  only from a 400 with code 4011: a 401, 403, 404 or any other code is the source unreadable.
- `check_before_buy`: a wallet given and an answer with no dry run at all makes `simulated_buy` unknown
  (`dry_run_missing`), never ALLOW. The guard example (agent-buy) ends unverified (exit 4) on a dry run that would
  succeed with no sell leg, saying "sell leg: not run".
