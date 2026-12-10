### Changed
- **Paid callers keep a reserve of the server's node answers** (owner, 10.12). simulate_buy, /api/simulate and
  check_before_buy share one cap on answers that ask the host's node; it was first come, so callers without a pass could
  leave a paying one with "busy". Where passes are sold, `STP_NODE_PAID_RESERVE` per cent of the cap (20 unset, a whole
  number from 0 to 80, anything else refused at start) is kept for callers with a live x402 pass or a verified partner
  key (`X-POS-Key`, the same check as its rate limit); the others stop at the rest. Paid is only a pass the server sold
  after its payment settled or a key it holds, never a payment header on the request.
  - The busy answer to a caller without a pass carries `skip_queue`: one line saying a pass skips the queue, with its
    price and the `/api/pass` link. Over MCP the line follows the error text. A server that sells no pass keeps no
    reserve and says nothing of paying.

### Fixed
- Locks for the reserve: the anonymous share, the paid caller's whole cap, a claim never counted as paid, the bounds,
  the default, no reserve without a pass sold, the busy line over HTTP and MCP, and the site's wiring of the pass and of partner keys on every route.
