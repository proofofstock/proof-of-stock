### Changed
- **`/denylist.json` is `pos-denylist/2`: partial, and it says so** (audit of the 14-day window; owner, 17.12: the free
  file and the search stay at 14 days). `complete` is always `false`, and `window_days`, `window_from`, `partial` (the
  file names only the last 14 days, an address missing from it is NOT cleared, ask `/api/verify` or `check_before_buy`)
  and each chain's `listed` and `left_out` are required; a file without them is withheld. There is no build of the file
  without a window. `/api/find` says in every answer (`impostors_searched`) that its look-alike matches are the window's
  and that no match is not clearance.
- `/api/impostors` lists the window strongest kind first again, then newest, so a burst of weak flags never pushes a
  symbol copy out of the first 50.
- A request with `X-POS-Key` to `/api/history/cases` is answered `private, no-store` inside the free window too, and a
  free answer says `Vary: X-POS-Key`. A key's request that reaches before its 30 days says `beyond_window: true`.
- A look-alike's passport page stays indexed at any age, like its `/impostors?token=` page: the fact and the verdict are
  public; no sitemap names an old one.
- The public list carries only allowed fields (an allowlist, not a list of hidden ones): a field the collector adds
  later is never published by default. A broken clock or a first-seen time days ahead never widens the window.
- `/impostors` says when the list's time cannot be read, instead of showing the page's own date as the list's.
- The 30-day key's text says what a partner key opens today (`/denylist.json` and the case events, 30 days) and what is
  planned. The `/api/impostors` example no longer shows a chain with one bought look-alike.
