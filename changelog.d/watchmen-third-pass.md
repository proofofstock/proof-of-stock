### Fixed
- **A browser test that cannot start its browser must fail as a launch failure.** The off test and the /demo CSP skip
  test used to accept any non-zero exit. They now require exit 1 and a FAIL line saying the browser did not come up.
  Three cases go red:
  - a run killed by a timeout;
  - a script error before launch;
  - a "Skip" in any case.

  The canary test now says so when its browser did not start, instead of crashing.
- **Canary alerts carry no live link and no @handle.** On their way to Telegram:
  - every dotted name that is not ours loses its dots, whatever its ending;
  - a stranger's link loses its scheme;
  - `@name` becomes `(at)name`;
  - look-alike letters are dropped before the rule runs, so they cannot hide a host.

  A test follows a page's words from the check to the state file to the alert.
- **The browser canary's list of owed checks is checked both ways.** Every name a passing group gives must be on the
  list. This includes the Demo Agent's and the terminal's console checks, so the host canary now notices if they stop
  answering.
- **CI's test job gets 20 minutes, up from 10.** The browser canary's fixture deliberately waits out the live checks'
  timeouts. Since it joined, the suite takes about 10 minutes, so main's runs were cut off before the end.
