### Changed
- **Audit of #546, its notes closed** (outside review, 15.12).
  - Signals: a pause that changes across snapshots that could not read it is now said, as `pause_changed` with
    `from: null` and `data.last_read` (the last reading and its time); the same flags on both sides, or no reading
    ever, claim nothing. The last reading is kept across rows before the window too.
  - The denylist check has one mode again: `denylistProblems` drops the `parsed` option, which nothing read back, and
    requires a decisions link (absent, empty or not a link is a problem).
  - `live-field-sweep`: a 200 whose body is not a JSON object is a failure, never a silent skip. It now sweeps an Ondo
    token on Robinhood Chain and a Dinari token on Base without flags: read from a find answer's `co_issuer_matches`
    (it looked in `matches`, which hold the primary issuer only, so it swept neither), searched for on that chain
    when the first queries reach none; `--ondo` and `--dinari` still pick one.
  - Tests and locks: the MCP next-step guard has a control proving its bomb fires; look-alike fixtures carry the
    asked chain, as the search writes them; the sweep's HTML 502 case and every group that answered are checked.
