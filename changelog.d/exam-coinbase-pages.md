### Fixed
- **The public exam runs again** (owner, 16.12): from 15.12 Coinbase's list held more than one page of 500, and the
  exam read it as one page, so it could not tell the list from a cut one, refused it and published no report. The exam
  now reads Coinbase with the server's own reader (`readCoinbase`): every page, cursor by cursor, all or nothing, and a
  full last page with no cursor kept only when a read at a smaller page agrees. The report's format and
  `EXAM_VERSION` do not change: the list's hash is over the sorted addresses, whatever the pages.
- **The outside canary's list check** had the same one-page rule and failed from the same day; it now uses the same
  reader.

### Added
- **stp-health tells the owner when the exam stops** (`exam:stale`, `exam:failed`): no report from the last 36 hours
  (the site's own limit, past which it hides the exam), told once and once more when a report lands; and the exam
  workflow's newest completed run that did not pass, with the run linked. Both are read from the public repository
  with no token; GitHub not answering is neither an alert nor a clear.
