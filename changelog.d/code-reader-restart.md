### Fixed
- **A restart of the site no longer reads every token's code again on the host's paid node** (node budget, 15.12).
  The code reader behind `code_fingerprint` kept its readings in memory only, so each restart (every deploy) read every
  proxy slot and every code again, and Base's free nodes refused that whole read in 200-call batches, which left it to
  the host's paid node. It now keeps each chain's reading, code hashes and beacons in its own state directory
  (`STP_CODE_DIR`, `/var/lib/stp-code` on the host, a new `StateDirectory` of stp-web) and carries on from them after a
  restart: an events read from the kept block, no code read again, a whole read only on its usual schedule. A file
  that is not whole and well formed is not used at all. A free node is now asked in small batches, paced, which the free
  nodes answer whole, so a whole read is done and confirmed by two of them before the paid node is asked.
- **stp-web's `[rpc-usage]` lines add up across restarts.** It wrote its node calls once an hour, so a restart lost the
  calls since its last line; it now writes them as one more line (`"window":"exit"`) when it stops.
  See [deployment/STATS.md](deployment/STATS.md).
