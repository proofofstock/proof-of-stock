### Fixed
- **/demo's short list counts the rows it drew** (outside review of the short list). The five rows kept and the
  "+N more" count used to come from the verdicts, while rows were hidden by address. A row with no verdict, or a row
  judged twice, could be hidden without being counted. Both now come from the rows in the list, and a row with no
  verdict counts as "not checked".
- Test hardening: the browser canary's warn-Original check now requires exactly one buy line. The short list's browser
  lock now requires a browser, so it can't pass by running nothing. The short list's browser test now settles every
  DevTools call, with a 30 s timeout or when the socket closes.
