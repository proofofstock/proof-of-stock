### Fixed
- **`/tokenlist-impostors.json` can name the look-alikes again.** A token list entry needs its decimals, and they came
  only from the pool book, where a look-alike with no pool is never found. `decimals()` is now read from the chain with
  `symbol()` and `name()` when a case opens and kept with it (`text_evidence.decimals`, schema `stock-case`), and the
  hourly list run fills the rest of the 14-day window, a bounded number per run (`scripts/stocks/impostor-decimals.mjs`,
  also a one-off command for the backfill).
- **`/record` and `/history` never link a list that does not answer.** While the impostor list has no entry it can
  serve they say "Impostor token list: filling" and link `/denylist.json`; `/tokenlist.json` is linked only while it is
  served. A test fetches every link in `/record`'s content and requires a 200.
