### Fixed
- **/scan: an error no longer scrolls the page, and a refusal is not called a connection problem** (owner, 18.12).
  Pressing Scan used to scroll down to the scan before anything came back. The page now moves only to show results, and
  only when they are off screen. A 403, 404 or 405 from our own route says "The scan is not available right now; try
  again later". "Could not reach the server" is kept for a request that got no answer.

### Added
- **stp-health: "nginx config behind the release"** (owner, 18.12). It compares the sha256 of the live nginx site file
  with the release's `deployment/nginx/proofofstock.xyz.conf`, reading both and changing nothing. When they differ it
  alerts (medium) with the install steps. A file it cannot read is named among the things not checked, never taken
  for a pass. `deployment/RELEASING.md` now says a release that touches `deployment/nginx/` needs the install step.
