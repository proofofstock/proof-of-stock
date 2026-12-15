### Changed
- **Hardening from today's outside reviews, the deferred should-fixes** (outside review, 15.12).
  - `/mcp` past the free minute: a payment header that is not a payment's form (base64 of one JSON object, within
    8 KiB) is answered 402 before the body is read; a tool call refused for its arguments or an unknown tool is answered
    with its error before any payment is settled; the body is parsed once and handed down.
  - The registry archive names, in a row's `pause_unread`, outside the hashed body, the addresses whose pause the list
    published in a form that could not be read (stored as `[]` in the body); the signals never read those as "not
    paused". The passport reads the live pause by the one rule `pausedOf`, never a reading's stored `[]` over it.
  - Ticker arguments: with no definite verdict, a listed exact row beside a held one is ambiguous, never a pick; a
    bare ticker that only a co-issuer lists under its own suffix is refused with that token as a candidate.
  - Next steps and fix lines: every decorator is guarded the same way, the MCP one included; a dropped one is counted
    and logged by its name and error class, never its message. A passport asked for by ticker names the contract the
    ticker resolved to.
  - `denylistProblems(d, { parsed: true })` checks a denylist file read back by its shape.
  - `scripts/stocks/live-field-sweep.mjs` exits 1 when a request failed and 2 on a refused `--base`; its entry point
    is tested.
  - Tests and locks: the rules allowed to rest on nothing to read are pinned per chain; the stale-head bound, when a
    quote-only basis is produced, the buyer form of the transfer rule on Base and the garbled Date on the price list
    are locked; locks whose code moved are re-aimed.
