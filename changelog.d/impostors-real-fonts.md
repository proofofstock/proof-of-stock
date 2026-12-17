### Fixed
- **/impostors fits a laptop's screen in the site's own fonts.** The layout test served the fonts by file name without
  their folder, so they never loaded, and each machine measured its own fallback font. Windows passed while Linux CI
  failed, and the real layout went unmeasured. With the fonts loaded:
  - On a desktop, the look-alike's address now sits under its symbol instead of beside it, so the table fits its box at
    1280 px.
  - "Copies" stays on one line.
  - The table's scroll box contains the visually hidden labels inside the table, which had widened the page at
    1000 px.
  - The test now checks that the page is measured in its own fonts.
- **A peg-quotes test no longer fails between 00:00 and 00:05 UTC.** It read the wall clock, and a run stamped five
  minutes earlier fell on the day before. It now uses a fixed clock.
