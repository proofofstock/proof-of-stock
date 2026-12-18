### Fixed

- **Token pages** (outside review, 18.12): when a listing is held with no verdict, the answer to "Are there tokens not
  authorized by the issuer?" no longer says "none is authorized" about the look-alikes it counts. Before, that
  safeguard applied only when nothing was flagged.
- **stp-health** (outside review, 18.12): if the site is up but `/api/status/sitemap` does not answer, or answers in a
  shape the check does not read, stp-health now raises `stale:sitemap-status` in the daily message. Before, the check
  went quiet in that case.
