### Added
- **A privacy policy at /privacy** (owner, 18.12). One short page: what the site keeps about a visitor and for how
  long, with the long account still in Legal. Linked from the footer beside Legal, listed in the sitemap and llms.txt.
  - Every claim on it is tied to its source by `apps/privacy-page.test.mjs`: the log fields to the nginx log format,
    the days to logrotate, the browser claims to the CSP and the front-end scripts, the counts and the Telegram bot to
    their modules, partner keys to `apps/partner-keys.mjs`, errors to `apps/error-report.mjs`. A lock per source.
