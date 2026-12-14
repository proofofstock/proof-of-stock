### Added
- **Node calls counted by service and method** (node budget, 14.12: the provider bills one key for every service).
  Every service that asks a chain node counts its JSON-RPC calls where they leave the process
  (`scripts/lib/rpc-usage.mjs`), one per batch item, by method, under `paid` (a node the host names in its environment)
  or `free`, never with a URL or a key. Each collector run writes one `[rpc-usage]` line when it exits; stp-web writes
  one an hour. See [deployment/STATS.md](deployment/STATS.md).
