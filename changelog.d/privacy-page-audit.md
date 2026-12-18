### Fixed
- **/privacy no longer says every page connects only to this site** (outside review of #630, 18.12). The Demo Agent
  works as an agent would: the reader's browser asks GeckoTerminal, KyberSwap and Base's public node directly. The page
  now names the three, and says they see the reader's IP address.
- **/privacy names the service's own log** (host read, 18.12): the host's system journal, kept until it is rotated out
  by size, with no fixed number of days. A test holds that no log call of ours writes a request's link, headers or
  body. The paid pass's ledger, which lives in a host-only module, is no longer described.
- **/widget no longer promises a page's URL never reaches us**: the frame is asked for with no Referer, and the
  script tag sends none only with `referrerpolicy="no-referrer"`, as the how-to says. The error log's line is named
  in full on the how-to, /widget and Legal: the reader's IP address, the host and the Referer too.

### Security
- **Each /privacy sentence is tied to its source by behaviour, not by its own constants**: the counter and the bot
  run and delete, the Sentry reporter runs with a DSN and an error carrying a request, every route that takes a
  wallet is called with one in its URL, every CSP the server sends is read, the payers and the buyers' stats run.
  A lock per source.
