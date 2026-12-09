### Fixed
- **The public copy's mutation locks hold there too** (owner, 09.12: the public README's CI badge was red). Seven locks
  let a mutation through in the exported tree or on a hosted Linux runner, and two shards ran out of time before they
  reached the rest.
  - The export's own test no longer skips in the public copy, which has no deny list: its clone gets a deny list of the
    test's synthetic marker alone, so the internal-names lock has something to go red on.
  - The CI-shards lock names "this repository's CI" and looks for text both workflows carry, so it holds in the private
    tree and in the exported one.
  - Three locks had gone stale against later changes and are aimed again: the guard's batch is held to the chain at the
    line that does it now; the issuer-symbol check is shown by an answer that claims no stock (with one claimed, the
    claimed-symbol check refuses it first); an undecodable pause is broken at both places that refuse it.
  - The B20 reader's retry and deadline checks fail a token read, not the oracles' batch beside it, whose failure the
    cycle forgives; the deadline lands on the last token batch, counted on a good cycle first.
  - The buy skill's agent-lock check holds on a case-sensitive disk: every lock name must be lower case, not only one.
  - A mutation run tells the lock which line it must print, and the buy page's browser test stops once that line is
    printed instead of running every scene of a broken page to its time limit.
  - A failed lock in `npm run locks` now names the mutation that got through, not only how many did.
  - Fourteen mutations left aimed at lines that #451 and #453 had moved are aimed again, and pool-sweep's equal-share
    mutation is held to the check that sees it now that every step of the unit has its own budget.
  - `scripts/run-locks.test.mjs` now checks that every mutation's `find` still occurs in its target, so a pull request
    that moves a locked line without its lock fails its own test job in seconds, before the lock shards ever run.
  - Both CI files are held to `fail-fast: false` on the lock matrix, by a check and a lock.
