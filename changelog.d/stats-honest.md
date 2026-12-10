### Changed
- **/stats says what it counts** (outside review, 10.12). The page and the Server tab say how many times the process
  started today and that the day's counts are kept across the restarts; a restart the same day reads the day's labels
  back from its file; today's callers (memory only) say "since HH:MM UTC (restart)". The Recorder banner judges the
  last hour of runs per chain, with a warning and the count for a stopped run or a burst of 429s. "Came from" is kept
  per day for page loads too (host only) and shown over the days of the page. The server's by-day table says which days
  were before collection began, from the files.
