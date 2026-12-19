### Fixed
- **A deploy no longer pages the owner through the host canary** (17.12). `scripts/deploy.sh` leaves two markers in
  its base directory: `.deploying` while it runs, removed however it ends, and `.last-switch` each time `current`
  moves, a rollback included. Each holds "<unix seconds> <sha7>" and is written to a temporary file, then renamed. When
  a check still fails after its minute's retry, the host canary looks at the markers. If a deploy is running, or
  `current` moved within 3 minutes of the failed check, it asks once more 90 s later and alerts only if the check fails
  then too. A failure with no deploy near alerts as before.
- What a deploy explains is never dropped silently. It is logged as `SUPPRESSED`, kept in the state's `suppressed`
  list with the reason, and counted in `deploy_suppressed_total`. A second run in a row with a suppressed failure
  alerts anyway. A `.deploying` older than 20 minutes, one dated in the future, or a marker that can't be read never
  suppresses anything.
- `stp-canary.service` may take up to 15 minutes, for the extra wait and the third asking.
