### Changed
- **The MCP server opens with the decision before a purchase** (15.12). Its first sentence, the one an agent that reads
  nothing else follows, now says to call `check_before_buy` right before buying (chain, contract address, dollar
  amount: one call, ALLOW, DENY or UNKNOWN), `find_stock_token` first when only a ticker or name is known, and
  `verify_stock_tokens` to check addresses held, quoted or listed. It used to name only the last two.
