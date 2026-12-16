### Added
- **The MCP Server Card** (16.12). `/.well-known/mcp/server-card.json` and `/mcp/server-card` answer with the card
  SEP-2127 defines (schema v1): name, title, description and version from `server.json`, the endpoint
  (`streamable-http` at `/mcp`) with the protocol versions it speaks, and each tool of `tools/list` in one line under
  `_meta["com.proofofstock/tools"]`. It is built from `server.json` and the live tool list, so it cannot drift from
  either. Plain JSON, or `application/mcp-server-card+json` when asked; readable from any origin, cached for an hour,
  with an ETag. `llms.txt` and `/.well-known/mcp.json` link it.
