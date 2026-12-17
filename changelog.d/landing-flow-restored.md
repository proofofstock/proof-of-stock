### Changed
- **How it works is back on the landing** (16.12, owner). The animated drawing (who asks, the four checks, allow, deny
  or unknown), labelled "Sample flow · not live data", stands again in its old place: under the hero, above the
  ticker and the terminal. It is restored from before the home cuts, not redrawn, and `#how` is its id again. The
  three cards that stood under it (Passport, Guard, Buy) did not come back: their words stay on
  `docs/explanation/how-it-works.md`, and the line under the $100 block still links there. The drawing is static
  markup and whole on its own. `flow.js` only adds the moving dots, never under reduced motion, in a hidden tab or
  off screen. The section fades in once, under the same rules as the rest.
