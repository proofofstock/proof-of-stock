### Fixed
- **The issuer mirror and the look-alike buyers ask each node only for a log range it serves** (10.12). Both now hold a
  window to what the node's operator takes (`OPERATOR_LOGS_SPAN`, the same table as the pool sweep's), node by node.
  The keyed dRPC node is asked for Robinhood Chain logs 100,000 blocks at a time, while the chain's own public node
  keeps 10,000,000, so a look-alike read from genesis still costs a few calls. `STP_LOGS_RANGE_<CHAIN>` still applies
  to the host's own node only and never widens it past its operator.
- **A node that refuses a log range as too wide halves the window, also with HTTP 500.** dRPC's "range over N blocks
  is not supported" (code 22) is read as "too large" by the buyers' client, even on an HTTP error, and by each of the
  mirror's three scans (forward, reconcile, rescan). The window is halved, and each scan moves its cursor only as far
  as it read. Any other error answer fails as before. A node's words are kept with every URL redacted.
- **Lock gaps closed** (outside review of #457): the buyers' starting span for the host's own node, and the narrowing of a wide window that node fails, each have a
  whole-run case that counts the own node's wide calls (outside review of #457).
