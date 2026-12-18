### Fixed
- **A token page given no word on its lists says they were not read** (outside audit, 18.12).
  - A caller of `tokenFaq` or `tokenPage` that passes neither `missing` nor `staleCo` is treated as having read none
    of the lists. It no longer gets "None flagged in the last 14 days", and no other contract is ruled out. The site
    always passes both, so its pages are unchanged.
- **Share-card housekeeping** (outside audit, 17.12).
  - The page and the picture's route take the card's name from one helper, and the page reads its look-alikes once
    per build.
  - A clock stepped back no longer leaves the drawing budget spent.
  - An unsigned card link drawing nothing now has a lock.
  - The digest's `generatedAt` comment now says what the code does: the oldest list time.
