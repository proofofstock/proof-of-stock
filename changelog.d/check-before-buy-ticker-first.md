### Added
- **One ticker rule for every tool that takes a token** (owner, 15.12): `check_before_buy`, `simulate_buy`,
  `get_stock_passport` and `/api/passport` (`ticker` instead of `address`), and `list_recent_signals` and `/api/signals`
  (`symbols`, joined to `tokens`). A ticker resolves only to the one token on the issuer's own list on that chain with
  exactly that ticker or ISIN; it never resolves to a look-alike, even where the search names one (a copied ticker names the issuer's token, not the copy); several
  or none is refused with `bad_arguments`, the closed `reason` and the `candidates`. The answer says what the ticker
  became (`resolved_from_ticker`, `resolved_symbols`). An exact match on a co-issuer's list of the chain read fresh
  (Ondo, Dinari) resolves too. A list that could not be read is no answer: the call says to ask again (a 503, `unavailable`),
  never that no issuer-listed token has the ticker. Something that starts with `0x` is never searched as a ticker.
- **`check_before_buy` takes a ticker** (owner, 15.12). `token` may be a ticker or ISIN (`TSLA`, `TSLAc`) as well as a
  contract address. It is resolved by `simulate_buy`'s own search to exactly one issuer-listed token on that chain, and
  the answer names the contract it resolved to, in `token_address` and in its first sentence, and says the decision is
  for that contract alone; `resolved_from_ticker` keeps the ticker as asked. A ticker that matches several tokens, or none exactly, is refused with
  `bad_arguments`, a closed `reason` (`ticker_ambiguous`, `ticker_not_exact`) and the `candidates`: never guessed,
  nothing quoted or checked.
- **An MCP prompt, `safe_buy`** (owner, 15.12). `prompts/list` and `prompts/get` on the HTTP server: arguments `chain`,
  `token`, `usd`, and one message that walks an agent through one `check_before_buy` call and what to do with each
  answer. Any answer it does not name, or none, is no buy; so is a re-check before signing that is not ALLOW or whose
  `code_fingerprint` still differs. `initialize` declares `prompts`. Arguments not in their form are refused with `-32602` and not said back.
- **The visit counter keeps a tool call's answer code** (owner, 15.12): the code from the closed list
  (`buy_allowed`, `bad_arguments`, …) and nothing else of the answer, never the arguments. The daily report counts
  them as `tool:code`. `prompts/list` and `prompts/get` are counted by name. [What we count](docs/legal.md#what-we-count)
  says so.

### Changed
- **The MCP server's first sentence no longer promises a dry run without a wallet** (audit of the opener, 15.12):
  `check_before_buy` has the issuer-list check and the quote inside, and a dry run when a public wallet is passed. It
  also says a ticker is taken.
- **`check_before_buy` leads `tools/list`** (owner, 15.12), before the authenticity checks; its description opens with
  the one-call form (chain, ticker or address, dollar amount) and is shorter.
- **`/api/signals?symbols=` searches the issuer lists after the rate limit is charged**, and a refused symbol says to
  call the route again, not an MCP tool.
- **`server.json` and `/.well-known/mcp.json` name `check_before_buy`** (owner, 15.12): the registry description says
  it, and `mcp.json` adds `start_with` and `prompts`. The files in the repository only; nothing is published to a
  registry by this change.
