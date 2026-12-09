### Fixed
- **A restart no longer splits a day's visitors in two** (owner, 09.12). The visit counter's daily pseudonym used a
  salt held in memory only, so every restart of the server (every deploy) made the same caller a new visitor for the
  rest of the day, and the day's counts of visitors, MCP callers and API callers went up with each deploy. The day's
  salt is now kept on disk for that day only (`visitors/visitors.salt` in the counter's folder, 0600 in a 0700
  folder, written whole, outside the backup) and is overwritten by the next day's at midnight UTC, so yesterday's
  pseudonyms still cannot be recomputed. It is never logged or served; a folder that cannot hold it keeps the old
  behaviour and says so once. The 30-day agent count already kept its salt and its day on disk and was not affected.
  `docs/legal.md` and `deployment/STATS.md` say so.
