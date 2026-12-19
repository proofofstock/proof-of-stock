### Fixed
- **The impostor list's state is said as it is.** `/record` and `/history` said "filling" whenever the list did not
  answer; they now say filling only while decimals are being read, and otherwise that the window has no entry, that a
  flag list could not be checked, or that the list is withheld. `/api/history` carries the state, and the 404 body says
  `state` and where to go instead (`/denylist.json`); so does the list's line in llms.txt.
- **A decimals filler that cannot reach the chain is alerted on.** Its file keeps the last run that reached the chain and
  the last error; `/api/status` carries them per chain (`impostor_decimals`), and stp-health alerts when look-alikes wait
  for decimals and no run has reached the chain for three hours.
- **A look-alike read in place of a pruned one enters the list at once:** the list's cache key is its content, each
  address with its decimals, no longer the number of decimals known.
- The filler writes through a temporary file of its own, so a backfill by hand and the hourly run never rename each
  other's half-written file; `/denylist.json` and the links to it share one predicate.
