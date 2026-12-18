### Changed
- **The stdio MCP server, after its outside audit** (outside review of #634, 18.12):
  - a refusal of the site's rate gate (401, 402, 429) is now the tool's error result (`isError: true`), opening with
    the site's message, with the x402 offer, its decoded v2 header or `retry_after_s` in `structuredContent`, and
    where a pass that covers the local server is bought (the site keys a pass by IP address).
  - an optional partner key in `POS_KEY`, sent as `X-POS-Key`; with none set, still no variable is needed.
  - `verify_stock_tokens` matches each row of the batch answer to the address asked, and answers nothing for a batch
    whose rows do not match, never moving a verdict onto a neighbour.
  - times come from the site's answer (its Date header, plus a cache's Age), never the local clock; `find_stock_token`
    no longer fills `registry_age_s` with null.
  - `verify_anchor` takes the newest day whatever the index's order, and names in `unread` any file the index lists
    that could not be read.
  - the tests boot a real site and hold every JSON-API tool's stdio answer equal to the site's own `/mcp` answer.
