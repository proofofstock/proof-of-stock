### Added

- **Answer codes.** Every answer that decides about a token, and every error, carries a machine-readable `code` and the `action` it asks of the agent (`buy_ok`, `do_not_buy`, `ask_again_later`, `do_not_pay_again`, `buy_pass`, `fix_arguments`, one per code), from closed lists (`issuer_listed`, `list_stale`, `imitates`, `not_listed`, `cannot_tell`, `bad_arguments`, `not_found`, `refused`, `rate_limited`, `unavailable`, `payment_unknown`, `pass_no_credits`): `code` in the HTTP body and on each `/verify` batch result, `structuredContent.code` on an MCP tool result (an error result too), `error.data.code` on a JSON-RPC error. The list is in docs/reference/tools.md (Answer codes) and the passport schema. An MCP error's sentence is chosen from its code, not from the service's words.
- A payment of unknown outcome answers `code: "payment_unknown"` with a `request_id` of ours, and says: do not pay again; send the same request after 30 s or check `GET /api/pass`; if it stays unknown, write to hello@proofofstock.com with the request id. It no longer asks for an authorization nonce.

### Changed

- No definite verdict without `coverage_verdict: "definite"`: a not-listed answer with the field missing or unknown is CANNOT TELL; `find_stock_token` with near matches but no verdict leads CANNOT TELL; `verify_stock_tokens` says CANNOT TELL for a look-alike under no verdict and gives the start-of-address sentence only on a definite one. `/api/find` gives a near-match answer its `coverage_note` and `coverage_verdict` (it reads "not an exact match", never "listed").
