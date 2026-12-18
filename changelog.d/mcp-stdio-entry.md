### Added
- **A local MCP server on stdio with the HTTP server's fourteen tools** (for the Glama listing, 18.12). `node
  apps/stocks-mcp-stdio.mjs` (or `npm run start:stdio`, or the `proof-of-stock-mcp` bin) starts with no key, no data
  directory and no environment variable, and writes nothing to disk or to stderr. Its tools/list is the site's own,
  from `apps/stocks-mcp-http.mjs`, and each answer is worded by that same code on the caller's machine.
  - the data comes from proofofstock.com's public API under the free limit: the JSON API for eight tools; four
    (`list_stock_tokens`, `list_largest_gaps`, `compare_venues`, `list_recent_impostors`) are answered by the public
    `/mcp` route; `verify_anchor` recomputes the manifest's hash here from the published `/anchors/` files and
    `get_data_freshness` is computed here from `/api/status`.
  - a refusal of the site's rate gate (401, 402, 429) is passed on unchanged as a JSON-RPC error, a 402 with the site's
    x402 offer whole in `error.data.x402`. One request per call, a 25-second timeout, never retried.
  - `scripts/stocks/anchor.mjs` reads a day's anchor from any reader (`anchorFrom`); `anchorFor` reads the disk as before.
