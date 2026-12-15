### Added
- **`next`: what to do now, in every answer about a token** (owner, 15.12). `check_before_buy`, `simulate_buy`,
  `verify_stock_tokens`, `find_stock_token` and `get_stock_passport` (and their HTTP routes) carry up to five steps from a
  closed set:
  - for ALLOW: buy this address before `until`, re-check before signing, pass a wallet for the dry run;
  - for DENY or a look-alike: do not buy, and the issuer's own contract;
  - for UNKNOWN: ask again later, or retry without `strict` when only that refused;
  - for an ambiguous ticker: call again with one of the candidates;
  - otherwise: find the address.
  Steps are built only from our own words and checked addresses. A look-alike is never named as the thing to buy, check
  or pick.
- **Errors say how to fix them** (owner, 15.12): a `bad_arguments` or `not_found` error of those tools ends with one
  line ("To fix: …", also `fix`). So do a schema refusal and an HTTP 400 or 404 of their routes.
- **The agent tasks** (owner, 15.12): `scripts/stocks/agent-task-check.mjs` runs plain-language tasks ("buy $50 NVDA on
  Base", "is this TSLA token real?", "what changed for NVDA today?") against the MCP server with a scripted agent, in
  `npm test`. Each must be reachable from the instructions and descriptions in at most two calls, with only what the
  task gives. Before a release that changes tools, the same tasks go to a real model (deployment/RELEASING.md).

### Changed
- **A ticker resolves only when every list of the chain was read** (second review of the ticker form, 15.12). An exact
  match under a partial verdict, with no verdict, from a last good copy, or while a co-issuer list of the chain is
  unread is no answer (ask again, or pass the address): that list may hold the same ticker. The row resolved to must
  carry the ticker asked (its symbol, its ISIN, or Coinbase's symbol without its "c").
- **check_before_buy by ticker opens with its decision.** The sentence naming the contract the ticker resolved to comes
  right after ALLOW, DENY or UNKNOWN, never before it.
- **safe_buy says how code_fingerprint is made** (keccak256 of the runtime code, and for a proxy the slot, the
  implementation and its code) and how to read it on your own node. Its codes come from the closed list.
- **Tickers with no chain on `/api/signals` and `list_recent_signals`**: exact on both chains, both tokens join the
  filter. If a chain's list could not be read, the whole call is a 503 (unavailable) to ask again, never an answer from
  the other chain alone. The docs say so.
- The ticker fields say it right: a copied ticker resolves to the issuer's token, never to the look-alike, so a contract
  you already hold goes in as the address.
- `next` never contradicts the answer's own code: a passport with no verdict says ask again, never do not buy. A search
  answer that does not say which lists it could not read resolves no ticker. A throw while adding `next` or a fix line
  drops them and returns the answer, never an error after a paid call.
