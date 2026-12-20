### Fixed
- **The logo refresh never loses a good logo to a bad fetch** (outside review of #681, 20.12). In
  `scripts/stocks/fetch-logos.mjs`, an image that fails this time now keeps the file it had, and a file is removed only
  when its share is on no issuer's list any more. The command exits 1 when an image failed for any reason other than
  the issuer's own 404, so a run cut short by a busy host is run again rather than committed. Image bodies are counted
  as they stream and cancelled past the cap.
- **/scan: a logo on a card whose issuer list gave no company name** takes the ticker as its alt text; now tested.
