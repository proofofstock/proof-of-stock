### Fixed
- **The Robinhood Chain pool sweep asks each node only for a range it serves** (hotfix of 10.12). The sweep's
  `eth_getLogs` window is held to what the operator behind the node takes (dRPC: 100,000 blocks on Robinhood Chain;
  `OPERATOR_LOGS_SPAN` in `rpc-operators.mjs`), and on the host's own node of another operator to
  `STP_LOGS_RANGE_<CHAIN>`, the same as the look-alike buyers. Since the keyed dRPC node became the host's
  Robinhood node, every sweep had been refused with HTTP 500.
- **A node that refuses a range with an error answer halves the window.** An HTTP error whose body is a JSON-RPC
  error ("range over N blocks is not supported", dRPC code 22) is read as "too large", like a 413 or "limit
  exceeded", and the window is halved. Any other 500 still fails the run as before. A node's words, in an HTTP error
  or in an HTTP 200 error answer, go into the error as text with every URL in them redacted (a keyed URL carries its
  key).
