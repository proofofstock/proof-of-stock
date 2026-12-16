### Fixed
- **Base's code reader carries by upgrade events again, as Robinhood Chain's does** (node budget, 16.12). Every
  Base cycle read every proxy slot. publicnode.com takes at most ten addresses in one `eth_getLogs` and refused the
  reader's groups of a hundred (pocket.network routes to backends that refuse them too), and that one refusal ended the events read before any other free node was asked. Each
  operator is now asked in the groups it takes (`OPERATOR_LOGS_ADDRESSES` in `scripts/stocks/rpc-operators.mjs`),
  in batches no larger than its own. When the cycle's node fails the events read, the next free node answers it, and a
  node of another operator still has to agree. A logs batch refused as too many requests (HTTP 429) is asked once more
  after a pause, instead of turning the whole cycle into a read of every slot. `/api/status` `code_reader.logs_failed_last` says why the last events
  read failed (`logs_behind`, `bad_answer`, `unconfirmed`, `nodes_disagree`, `node_error`), never in a node's words.
