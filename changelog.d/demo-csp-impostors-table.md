### Added
- **The outside canary runs the site in a browser** (owner, 16.12: "put up watchmen, so that from now on I know when
  something does not work"). Headless Chrome on GitHub's runners does what a visitor does on the live site: picks NVIDIA
  on /demo and must reach the original and the simulated buy with a clean console; opens `/?base=NVDAc` and a typed
  TSLA in the terminal; looks at / and /impostors at 1280 and 390 px for anything past the window's edge; finds the
  exam chip filled; and finds a ranked token for every chain on /now. Each check is its own workflow step, and stp-health
  names the failed steps in its `canary:failed` alert (read from GitHub's public API; the public repository still
  holds no secret).

- **The host runs the same browser canary every 30 minutes** (`stp-canary.timer`, `scripts/stocks/host-canary.mjs`):
  GitHub runs its schedule hours apart, and the owner asked to know within the hour. A check that fails twice, a minute
  apart, is a `host-canary:failed` alert from stp-health naming the check, its URL and the reason; the canary not
  finishing a run for 90 minutes is `host-canary:stale`. No token and no secret. GitHub's canary now counts as stale
  after 12 hours instead of a day.
- **The canary looks for scripts an edge injected into the page**: Cloudflare's Web Analytics beacon was injected into
  every page and refused there by the CSP (`script-src 'self'`). The site counts its own visits, so the injection is
  turned off rather than allowed; the canary fails if it comes back.

### Fixed
- **/demo no longer asks the issuer's list from the page**: Coinbase's API sends no CORS headers, so the read could only
  fail, and the CSP said so in the console on every run that reached the quote. In a browser the buy example now takes
  the issuer's price as unavailable without asking, as it already did for Robinhood's lists.
- **The Demo Agent is run under its real CSP in a browser** (owner, 16.12): /demo could not check a single token,
  because the guard reads Base itself before it allows a buy (0.5.0) and the page's CSP did not let it reach Base's RPC
  (the CSP itself is fixed in #566). A browser test now runs the demo flow under the page's own headers, with the
  outside hosts answered by made-up data, and fails on any CSP violation, so a host the guard or the examples start
  calling cannot be missed again.
- **The /impostors table fits its box** (owner, 16.12): "Bought by" is two short lines (the wallets, then the likely
  real ones and their dollars, `$3.33M`), so the table fits at 1280 to 1920 px; where a row is ever wider, its box
  scrolls instead of cutting columns, and the page never scrolls sideways. A browser test checks 1000, 1280, 1440, 1840,
  1920 and 390 px, the header's links and buttons included.
