### Changed
- **A failed chain check says which node said what.** The log line of a check that is not confirmed names each node's
  answer as `operator: code` (our own codes and operator domains only, never a URL or a node's text), and
  `/api/status` `listing_hold.chain_check` counts failures by `failed_why` and by `node_errors`, so a rate limit can be
  told from a node that does not keep the transaction.
- A test now shows that a restart keeps a co-issuer's first-seen times (the hold's own file beside the kept lists): an
  address seen before the restart is not held again.
