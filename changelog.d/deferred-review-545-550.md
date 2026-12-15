### Changed
- **`deepest_pool_only` names how much of the amount goes through the unchecked pools** (outside review of #545,
  15.12). The KyberSwap route now carries `split_shares` (each split's pools and its share of the amount in), and the
  pool rule's evidence carries `unchecked_share` (0 to 1, or null when the route gives no shares); the sentence says
  "carrying N% of the amount" or that the share is not known. Data only: no rule reads it, and the verdict is the same.

### Fixed
- **A KyberSwap sell-back quote names the stock's own pools** (outside review of #548, 15.12): `stock_pool_ids` on the
  sell leg were the swaps touching the token bought (USDC), not the stock sold. The caller now names the stock.
- **A changelog fragment is exempt from the export's internal-name rule only when it has a fragment's shape**
  (outside review of #547, 15.12): an `agent-`, `claude-` or `handoff-` file in `changelog.d/` must open with a
  section heading and hold only entries; `changelog.d/AGENTS.md` and `changelog.d/agents.md` stay refused.

### Security
- **Locks for the reviewed edges** (outside review of #545, #548 and #550, 15.12): the stp-peg read alone after a
  failed batch is held to one node; the pool rule's checks are split so each lock mutation names the case it breaks,
  with a 20-byte single-id case for the Uniswap v4 route.
