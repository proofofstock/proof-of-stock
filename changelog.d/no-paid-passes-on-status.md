### Changed
- **No Paid passes block on /status** (owner, 12.12). The page no longer shows a settlement count, the latest
  settlement or the settling wallet, and no chain is read for them: the background reader is gone, and
  `/api/status/payments` (read by our own health check, not listed on the API page) carries no `sales`. Paying is
  unchanged: the x402 challenge, the pass, settlement and the discovery documents.
