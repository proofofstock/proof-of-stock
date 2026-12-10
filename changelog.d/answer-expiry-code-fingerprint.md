### Added
- **Every verdict expires and names the code it was about** (self-audit, 10.12: an agent got ALLOW and bought minutes
  later, while in between the proxy could be upgraded or the issuer could delist). `/verify` (one address, a batch and
  its receipt), `/api/passport`, `verify_stock_tokens`, `get_stock_passport`, `simulate_buy`'s `verdict` and
  `check_before_buy` gain `valid_until`, `checked_block`, `code_fingerprint` and `code_fingerprint_status`. `valid_until` is the earliest of five
  minutes ahead, the end of the issuer list's freshness and the end of the code reading's; in `check_before_buy` it is
  also cut to the quote's life, and a batch carries the earliest of its results. `code_fingerprint` is keccak256 of the
  token's runtime code and, for a proxy, the slot that names its target (EIP-1967, its beacon, EIP-1822 or the legacy
  OpenZeppelin slot), the implementation and keccak256 of that code, read at `checked_block`; code that can delegate
  through no slot followed here is `proxy: "unknown"`, and its fingerprint covers the proxy only. `null` for a token on
  no list or with no fresh reading; `code_fingerprint_status` (`read`, `unavailable`, `off`) says which, and
  `check_before_buy`'s `code_fingerprint_note` tells the agent to read `eth_getCode` itself or check again right before
  signing. A receipt carries them inside its hash.
  The MCP tool descriptions and [Re-check before you sign](docs/how-to/re-check-before-signing.md) give the one-call
  check an agent makes before signing. Nothing else in an answer changes.
  - The reads (`apps/code-reader.mjs`): every refresh, per chain, one head and one JSON-RPC batch of the four proxy
    slots of each listed token that can delegate and every known beacon's `implementation()`, at one block, from the node `simulate_buy` asks, taking one of its node answers
    (`STP_NODE_ANSWERS_PER_MIN`); code is read once per chain and address; a call that answers an error, or a head that goes back, fails the cycle and keeps the last reading. `STP_CODE_FINGERPRINT=off` turns it off.
