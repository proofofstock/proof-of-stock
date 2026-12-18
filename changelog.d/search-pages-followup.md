### Changed

- **Token pages** (outside review, 18.12): when no look-alike was flagged, the answer to "Are there tokens not
  authorized by the issuer?" now covers only the issuer lists we read and what we flagged. It no longer rules on a
  contract we have not seen.

### Fixed

- **Sitemap dates** (outside review, 18.12): if dating a ticker page fails, that page still gets no lastmod, but the
  failure is no longer silent. Each build logs how many pages were left undated, with the error's class.
  `/api/status/sitemap` serves that count, and stp-health puts `stale:sitemap-dates` in the daily message when more
  than three pages are undated.
