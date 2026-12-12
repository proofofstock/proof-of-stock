### Changed
- **Who bought a look-alike: two counts, the dollars for the second only** (look-alike measurement, 11.12). The counter
  counted every wallet a pool paid out to, so round trips (the same wallet buying and selling within the hour), bots and
  the creator's own wallets made the "bought this fake for $X" figure read like victims and losses. Now each look-alike
  says how many wallets bought it and, of them, how many are likely real buyers: no buy and sale of it within an hour,
  no buy and sale in one block or more than 50 trades of it, not the creator's (the sender of its creation transaction or else of its first mint,
  the dataset's deployer, and wallets they sent it to). Only the likely real buyers' dollars are shown on /impostors,
  its case pictures and /stats; "Most bought" ranks by them. /api/impostors and the published file keep `buyers`,
  `buys` and `usd_spent` as they were and add `likely_real_buyers`, `likely_real_buys`, `likely_real_usd`, `left_out`
  and `rereading`. A state from before is read again from each look-alike's first block for the new count: the first
  count and the private ledger are not counted or written twice, and the new fields are null until it is done.
- **v2 pools are read** (11.12). Buys through Uniswap v2 pairs and Aerodrome's volatile and stable pools on Base, and
  Uniswap v2 pairs on Robinhood Chain, count like any other pool's; the pool sweep reads their creation events too.
- **The deployer is the chain's creator** (11.12). The buyers step reads the sender of each look-alike's creation
  transaction once and keeps it privately; the impostor list takes it as the deployer, so `same_deployer_impostors`
  counts look-alikes found by the symbol and pool sweeps too. The address is never published.
- **The pool sweep runs on Base** (11.12) whenever the host's own node is set (`POS_POOL_SWEEP_BASE=0` turns it off),
  starting a week back: a look-alike that gets a pool on Base is read by the next hourly run, as on Robinhood Chain.

### Fixed
- **A log time of 0 is unknown, not 1970** (11.12). Robinhood Chain's public node gives 0 for a log's block time; the
  buyers step now asks the block for its time instead of taking 0.
- **The Base look-alike list is written at every run** (12.12). The symbol sweep ran before the list in the same step,
  and at the runs where GeckoTerminal was due it took the whole step, so the list checked nothing and was not written.
  Both sweeps now end a fixed time before the checking must stop; what a sweep did not ask, its cursor keeps for the
  next run, and a GeckoTerminal turn that asked nothing stays due.
