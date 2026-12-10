### Changed
- **The host's keyed node is spent where it should be** (outside review, 09.12).
  - Look-alike buyers: a node's 403 bars it from that one method for the run, not from every call; a node that still
    says 429 after its waits rests a minute instead of costing its waits on every call; a wide `STP_LOGS_RANGE_<CHAIN>`
    window goes to the host's own node only, and a keyless node is asked at the chain's default range.
  - The issuer mirror asks the host's range only of the host's own logs node; the built-in keyless node keeps its own.
  - `STP_LOGS_RANGE_<CHAIN>` is plain decimal digits inside its bounds; anything else gives the default.
  - simulate_buy, /api/simulate and check_before_buy: the whole server answers at most `STP_NODE_ANSWERS_PER_MIN` (60
    unset) answers a minute that go on to ask a node; past it, "busy" with Retry-After before any node call, and the
    caller's units are given back. A dry run stays on the host's node: it tells the node the buyer's wallet.
  - stp-web no longer receives `STP_LOGS_RANGE_*` or `STP_LOGS_RPC_ROBINHOOD`, which only the collectors use.
- **Anchor mirror:** a chain left with fewer than two independent witnesses (for example when the node the anchor is
  sent through is one of the witness operators) is said in the journal and fails the unit, as no day there can be
  confirmed. A witness is named by its operator, and two URLs of one operator that agree are one witness.
- **Dinari:** the confirming node reads its own dShare slots and compares them one by one, as it does the wrapped set.

### Fixed
- Locks for the above, for an empty Dinari read and the cap on its counts, for a co-issuer list never read (address,
  JSON API, MCP, and the ticker page's Retry-After), and for the stp-impostors step budgets staying under its
  TimeoutStartSec and under the hour. Two finds of the Dinari reader's lock, stale since the host's node stopped confirming, now apply.
