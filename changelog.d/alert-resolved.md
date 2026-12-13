### Fixed
- Repeated unit failure/recovery cycles inside the reminder window stay in the journal after the first alert and recovery pair.
- Persistent site and Telegram service alerts recover in the health check while active; the site must also answer its API. A clean shutdown never resolves their failure alert. One-shot jobs resolve on successful completion.
- **A unit's alert is resolved by its next good run** (12.12). A failed unit was told, but never resolved, so a failure
  hours later came as "STILL (since the first one)". One-shot jobs now name
  `stp-alert@ok:<unit>` in `OnSuccess=`: a good run sends RESOLVED once when an alert is open, and nothing otherwise.
- **A deploy or an operator stopping a timer job is not a failure** (12.12). A run killed by SIGTERM (a stop or a
  restart) is said in the journal and not alerted; a timeout, a step past its own budget, the OOM killer and any other
  signal still alert.
