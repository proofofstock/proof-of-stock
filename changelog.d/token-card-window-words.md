### Changed
- **The share card and page say how far back the look-alike count goes** (outside audit, 17.12).
  - The count covers look-alikes first seen in the last 14 days (the public window). The card, its alt text, the page
    and its FAQ answer now say "in the last 14 days" instead of a bare "No look-alike flagged" or "right now".
  - That line is never drawn green; a test reads its pixels.
  - A signed card link is cached five minutes, not a day, so a worse verdict is not held in caches for a day.
  - A co-issuer source not read at all now has its own fixture and lock.
