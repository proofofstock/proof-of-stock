### Fixed
- **`@proofofstock/guard`: the decision journal after the outside review of #518 (14.12).**
  - `createGuard` writes a rolled-forward or rebuilt head when it opens the journal, not at the next decision, so a
    journal verifies between `createGuard` and the first `beforeBuy`. A fresh journal is not touched; a guard opened
    early reads the head again when another guard on the same file has moved it, so it never forks the chain.
  - `verify-journal` accepts a head that is behind when every later line chains from it one by one, with a "head
    behind, rebuilt" note; a line cut or forked after it still fails.
  - A line without `code` fails as `bad_line` instead of crashing the command. A line dated at most 5 minutes before the
    one above it (`JOURNAL_CLOCK_STEP_MS`, a clock stepped back) is a warning, not `out_of_order`.
  - A head that says no line was written, over files that hold some, is rebuilt from the files: never a second record 0.
  - A last line cut mid-write no longer stops journaling for good: the guard sets it aside into `<path>.torn`, cuts the
    file back to its last whole line and goes on; `verify-journal` reports it as `torn_end` until then, and in a note
    after. A whole last line that lost its newline is given one. Either step runs only once the head and every whole
    line kept are shown to be the guard's own chain: for a torn line, at least one whole line, ending at exactly the line
    the head names; for a missing newline, the head naming that line or one it chains from. A torn line under a head
    naming it or a later record, or a journal cut inside its only line, is refused, not set aside, across restarts. One
    case is recovered: the very first record cut mid-write, with nothing chained yet (no whole line, no head or one with
    `last: null`, a fragment that starts like a guard record), goes to `<path>.torn` and the journal starts at record 0.
  - On rotation the head, with the start retention moved, is written before the first line of the new file, so a stop
    during that append leaves a torn line the guard sets aside, never a journal refusing every write for good. After
    `keep: 0` dropped every file, that first line is set aside too and the chain goes on from the head's last line, and
    an empty journal under such a head verifies. The guard sets a line its own append tore aside at its next record,
    not only at the next start.

### Added
- **`verify-journal` reason codes.** Every failure carries a closed code (`JOURNAL_FAILURE_CODES`: `head_missing`,
  `head_bad`, `unreadable`, `empty`, `bad_line`, `torn_end`, `cut_start`, `chain_broken`, `out_of_order`, `end_cut`),
  printed at the end of its `FAIL` line and returned by `verifyJournal` as `code` and `codes`; typed in `index.d.ts`
  and listed in the README. Every one still exits 1.
- npm-version and npm-provenance badges in the guard README and the repository README.

### Security
- **Known limits, guard 0.6.8:** none new. The journal stays tamper-evident, not tamper-proof: whoever can write its
  files can still rewrite the chain and its head (L4). Accepting a head that is behind means lines appended after a
  stale head verify when they chain from it, which that same writer could already do by rewriting the head; a line
  dated up to 5 minutes before the one above it is a warning, not a failure. Written down now, though not new: the
  guard reads no trading halt and no pending multiplier on any chain, so its allow says nothing of either; the
  server's `check_before_buy` reads them, strict on Base by default.
