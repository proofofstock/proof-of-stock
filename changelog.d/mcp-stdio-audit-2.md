### Changed
- **The stdio MCP server, after the outside review of its audit fixes** (outside review of #648, 18.12):
  - an answer without the site's time (no Date header) is refused by `get_data_freshness` and `find_stock_token`,
    never aged or dated on the local clock.
  - a 402 says plainly that the local server cannot pay the offer, and `structuredContent.pay_at` names where to pay
    it: the offer's own address on the site, else the site's pass route. An address off the site is never repeated.
  - `retry_after_s` only when the site gave a wait; a refused partner key, or one that did not cover a call, names
    `POS_KEY`.
  - `verify_anchor` passes over an index day with no manifest, and gives no hash for a day whose manifest cannot be read.
  - the tests also hold a matching search, `check_before_buy` and `simulate_buy` equal to the site's answer with the
    list locks on, and match batch rows in another letter case with hex letters.
