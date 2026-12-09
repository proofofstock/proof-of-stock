### Fixed
- **A restart no longer leaves a co-issuer list unread** (deploy of 09.12). The site keeps the last good list of each
  chain and issuer (Dinari on Base, Ondo on Robinhood Chain) in its state directory (`STP_CO_ISSUERS_DIR`), written
  atomically after every good read, and loads it at start while it is still within the freshness window: `/verify`, the
  passport and `/denylist.json` answer at once instead of after Dinari's first read, and the list_proof says the
  `read_at` of the read that made it. A kept list follows every rule a list read now does: never fresh past its age, the
  base the next read's shrink check is measured against, and read again at once. A file whose records do not give its
  `registry_hash`, of another chain or issuer, or dated ahead of the clock is not loaded. `/api/status` adds
  `from_disk` and `uptime_s` to each co-issuer list.
- **stp-health waits out a co-issuer list's first read after a start.** "Has not been read since the site started" is
  told only once the site has been up for 20 minutes (one read and one retry); a list read once and gone stale is
  told as before.
- **The host's own Dinari node never confirms.** With `STP_DINARI_RPC_BASE` set, the second operator that confirms a
  Dinari list is always a public node (publicnode or base.org), never the host's node.
