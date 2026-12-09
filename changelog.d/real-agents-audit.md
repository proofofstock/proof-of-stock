### Added
- **Who the agents are: a read-only audit script** (owner, 09.12). `scripts/audit/real-agents.mjs` reads the visit
  counter's `mcp` and `api` rows and the 30-day agent store on the host and says, per day, how many callers only
  scanned (protocol only, or one request), how many asked about a token, and how many asked before a trade
  (`simulate_buy`, `check_before_buy`, `/simulate`, `/check`). Aggregates only: no pseudonym, address or user agent
  is printed, and app names only from the known list. Its output is a result and is kept out of git.
