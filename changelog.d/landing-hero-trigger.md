### Fixed
- **The $100 block plays on a phone read at a reading pace** (16.12, owner: on the phone there was no animation). It
  had to show 40% of itself within 1.5 s of coming close below the screen. A tall block on a phone, read slowly, never
  got there in time, so it stood without playing. It now plays once 120 px of it or its share shows, whichever comes
  first. Coming close only holds it unseen; the 1.5 s wait is counted while some of it shows, from its first pixel
  and again from each scroll after. So a reader who keeps scrolling, at any pace, sees it play, and one who stops with
  it part-way in sees it stand as written. One the reader jumps past stands at once. Every other rule is unchanged:
  nothing is held for reduced motion, a program, a printed page, or a page opened scrolled or at a link. A browser
  test scrolls a 375 px phone past it at two reading paces and checks that it plays at both.
