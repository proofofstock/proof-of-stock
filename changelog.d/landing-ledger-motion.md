### Changed
- **The landing's "$100 of NVDAc on Base" block now moves, once, when it scrolls into view** (owner, 16.12). The hero
  runs left to right in about two seconds: $100, the arrow, the tokens counting up, the arrow, the dollars back counting
  up, then what you'd lose. The table's rows come in one after another, and our marks pop in after them. While the page
  is open and shown it asks for the block again now and then, less often each time nothing changed (`/live-example`, the
  same block, not indexed, a minute's public cache with an ETag, capped per address): when the answer's time changes,
  each figure that changed ticks to its new value, lit for a moment.
  - The figures are in the page as text from the first paint; the count is aria-hidden digits laid over them.
  - Transform and opacity only, no layout shift; nothing moves under reduced motion; no animation library.
  - The script (`motion.js`) is the site's first typed browser file: `// @ts-check`, checked by
    `tsc --checkJs --strict` in CI (typescript is a dev dependency only).
