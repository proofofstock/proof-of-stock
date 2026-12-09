### Added
- **An audit of what the core answers, token by token** (owner's spec of 09.12, stage 1). `scripts/audit/core-truth.mjs`
  asks the site's own `simulate_buy` (`GET /api/simulate`, no wallet, quotes only) for every token of every issuer list
  the site holds, Coinbase and Dinari on Base, Robinhood and Ondo on Robinhood Chain, at $100, $1,000 and $10,000, one
  call at a time and well below the rate limit. It prints aggregates only, per chain and issuer: listed, minted and
  quotable; the round-trip loss of the served quote and of the best line read (median, p75, p90); how many would be fit
  under a 50% and a 10% round-trip rule; answers without a price by reason; the gap between Aerodrome and KyberSwap; the
  share priced more than 2% from the issuer's reference. It writes the cases worth a look by hand beside its report,
  outside the repository; its results never enter git. A partner key, when given, is read from a file and only sent in
  its header.
