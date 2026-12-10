### Fixed
- **MCP `verify_stock_tokens` says CANNOT TELL for an address another issuer's unread list may name** (outside review
  of #457, 10.12). With Dinari's list on Base never read, a real dShare was answered "0 of 1 addresses are
  issuer-listed ... not in the Coinbase registry". Such an address is now said first, as "CANNOT TELL for N of M",
  naming the unread list, the same as `stock_passport` already said it. It is never counted among the addresses
  that are not in the registry. The JSON fields are unchanged.
- **Lock gaps closed** (outside review of #457):
  - "Never read" is run both ways: a first read that has not come back, and a reader that has failed since the start.
    Each covers /verify by address and in a batch, the JSON passport, both MCP tools and the ticker page.
  - `STP_NODE_ANSWERS_PER_MIN` has one check and one mutation per bound (whole number, at least 1, at most the most).
  - A check that the site itself refuses a bad value when it is built.
