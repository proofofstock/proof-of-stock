### Fixed
- **A rate-limited node no longer costs a user's venue check** (owner, 09.12). simulate_buy and the guard read a
  venue's issuer rules at the head on both RPCs of the B20 pair, and the first of the pair is a keyless gateway that
  answers 429 to a burst: one 429 made the line `venue_unchecked`. Now the third RPC stands in for a pair RPC that gave
  no answer, and the read is made again at one head on the one that answered and the third. A node that said 429 rests
  for a minute: the next user read and the next B20 cycle do not ask it while the third can stand in. The rule stays:
  the third never outvotes. Two RPCs that answered and disagree are still `unknown`, both of the pair silent is still
  `unknown`, and a third run by the operator of one of the pair stands in for nobody.
  - The B20 cycle is paced: past a small burst, its batch reads on one RPC start a quarter of a second apart, so a
    long cycle stays under a public node's limit.
  - The paying-wallets scan on /stats waits for a 429 (the wait doubling, three times at most) and slows its own pace
    for the rest of that scan; a 429 is never taken for a block range too wide.
  - Who bought the look-alikes (hourly, stp-impostors) waits for a node's 429 on the same node before going to the
    next one. A node that says 403 (publicnode, to a heavy eth_getLogs) is taken as a node that does not serve logs:
    it is not asked again that run, and its 403 is never given as the reason a read failed.
  - Every step of the hourly stp-impostors run (each chain's list, then its buyers) has its own budget, and the budgets
    sum to less than the unit's timeout. Before this, a slow Robinhood list used up the time of the step after it and
    systemd killed that step. A step that is cut fails the unit (the alert) and never skips the steps after it.

### Changed
- **No Tenderly gateway, and the owner's own nodes from one file** (owner, 09.12). The keyless Tenderly gateway is no
  longer a node of any default. Base logs come from the host's own node (`STP_LOGS_RPC_BASE`), else dRPC's keyless
  endpoint, with publicnode as the last resort. The keyed URLs (`STP_RPC_<CHAIN>`, `STP_LOGS_RPC_<CHAIN>`) live in
  `/etc/pos/rpc.env`, which the owner writes himself and which systemd reads for stp-web, stp-mirror, stp-peg,
  stp-health and stp-impostors. A URL is never logged or shown, only its operator's name.
  - **One operator is one vote.** A keyed node and its operator's public endpoint (lb.drpc.live and base.drpc.org) are
    counted once wherever two nodes must agree: the B20 pair and its third, the issuer mirror's second source, an
    anchor's witnesses. The B20 pair is now the logs node plus publicnode, and the third is Base's own public node.
    Base's witnesses are publicnode and dRPC.
  - `STP_LOGS_RANGE_<CHAIN>` widens the block span of one log query for a paid node (issuer mirror, look-alike buyers).
    Without it the defaults stay as they were, and a value that is not a whole number in bounds is ignored.
- **/stats "Upstream today" splits HTTP errors by class**: 429 apart from the other 4xx and from 5xx, beside the total,
  so a node that throttles is told from one that refuses or breaks. Hosts are kept by name only, as before; a day file
  written before the split shows its total with empty classes.
