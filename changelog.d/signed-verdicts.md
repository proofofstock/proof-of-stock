### Added
- **Signed verdicts, test stage** (owner, 17.12). `/verify`, `/api/check_before_buy` and the MCP tools
  `verify_stock_tokens` and `check_before_buy` can add a `signed_verdict` when asked (`signed=1`, optional `nonce`):
  an EIP-712 statement of the answer, signed with a test key whose address is in `/.well-known/pos-verdict-keys.json`.
  Off unless the server turns it on. Not asked for (or `signed` false / 0 alone), every answer is unchanged; asked for
  while it is off, a 400 (MCP: -32602) that names `signing_off`, before any payment. Every description of the key says
  it is test-stage.
  - closed enums for verdict, code, action and coverage, a fixed notice, a validity window of at most 300 seconds, the
    block and the hash of every issuer list the answer was decided against
  - `scripts/verdict-check.mjs` checks one with closed exit codes, 0 only for a valid `buy_ok` and 5 for a valid
    statement that does not allow a buy; `--expect-buy-ok`, `--expect-nonce` and `--allow-test-keys` (a test-stage
    key is exit 3 without it), and `VerdictVerifier.sol` shows the same check in a
    contract
  - golden vectors in `evm/core/stocks/verdict-vectors.json`, signed by a published test-only key the server refuses
    to use
- **Known limits, signed verdicts:** a signature proves we said it, not that it is true; the test key is held by the
  web process, and the key file is served by the same host; a statement without a nonce can be replayed until it
  expires; a wrong issuer list is signed as faithfully as a right one; a look-alike is not signed yet (its code is not
  read, so no block names it); the key file lists the current key only.
