### Fixed
- **`/denylist.json` is named as the fallback only while it answers.** Every refusal of `/tokenlist-impostors.json`
  says `state` and `instead`, null in the 503 where `/denylist.json` is down too; `/api/history`'s
  `instead_while_not_served` is the same, a full URL or null; llms.txt says so.
- **One count for "filling" and the alert.** The pages' "filling" and stp-health's `impostor-decimals` alert both come
  from `decimalsGap` (scripts/stocks/impostor-decimals.mjs): look-alikes with no decimals from any source, still to
  read or given up on. A new state, "stalled", says when only given-up look-alikes are missing, and stp-health alerts on
  any given-up one at once. `/api/status` publishes a fixed text for the filler's error, the node's own text only in the
  log.
- The impostor list's cache key also holds each entry's symbol, name and genuine contract, so a correction shows at
  once; the filler keeps a concurrent writer's reads and removes a dead writer's tmp file.
