### Fixed
- **A stop that fails is no longer silent.** When the site's stop rejects (the day's files not written: no space, no
  permission), the process used to exit 0 as if all was well. It now writes one `[stop] ALERT the stop failed` line
  and exits 1, so systemd marks stp-web failed and its OnFailure alert fires. A restart still starts the next process.
  Outside audit of the zero-drop restarts.
