### Fixed
- **`/api/find` says imitates for a symbol whose look-alike is older than the window** (audit of #611). The answer
  counts such copies in `impostor_matches_older` and never names their addresses; before, the symbol read as
  `not_listed`.
- **`/denylist.json` never reads as whole.** A chain whose `listed` is below the rows the file names gets no
  `left_out` and the file is withheld, instead of `left_out: 0`. A file with no chain, a negative count, or counts that
  do not add up is withheld too. `history` always names the window and says that absence is not clearance, the key's
  file included.
- `/impostors` treats a list time that is a string, years ahead, before 2026 or not a number as unknown, and says so.
- The docs say a chain's `bought` sum is one look-alike's when only one was bought, and that an older look-alike's
  `/impostors?token=` page stays indexed.
