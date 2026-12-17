### Fixed
- **The deploy gate runs no browser suite on the host.** The host has Chrome since 17.12, for the host canary, and the
  gate's `npm test` began running the browser suites there, where the fonts and the user are not CI's. The gate now sets
  `POS_BROWSER_TEST=off`, and every browser suite says SKIP under it, whatever is installed. The browser suites still run
  as required in the public repository's CI, which every release passes first.
