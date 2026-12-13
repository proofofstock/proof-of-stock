### Changed
- **MCP tools open with the question they answer, list the verdicts first and carry a real example** (12.12). Every
  description now starts with when to call it, the question it answers in the agent's words and, in one line, what comes back, before the
  detail it already had; nothing about valid_until, code_fingerprint, untrusted symbol text, advice or the use of the
  data was dropped. `tools/list` puts `verify_stock_tokens`, `find_stock_token` and `get_stock_passport` first, then
  `check_before_buy`; the order is one list, `TOOL_ORDER`, and the landing page and the tools reference follow it.
  Every input schema carries JSON Schema `examples` with Coinbase's TSLAc on Base, which the server's own argument
  check accepts. The text returned at `initialize` opens with what to call first and why, on both servers.
  - docs/reference/tools.md: sections in the server's order, each with the tool's opener and example word for word,
    held by apps/mcp-site-tools.test.mjs.
