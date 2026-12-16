### Added
- **The site's own errors go to Sentry** (owner, 16.12): a request that failed, an error the server logs, and a crash,
  so a fault is seen before a user reports it. No SDK: one small sender (`apps/error-report.mjs`) posts an envelope to
  the ingest endpoint, in the background, with its own timeout; a send that fails never touches the request.
  - On only with `SENTRY_DSN` in a root-only file on the host (`/etc/pos/sentry.env`); without it nothing changes.
  - A buyer's address is never sent: no request body, query string, header, IP or RPC URL; every long hex in a
    message becomes `0x…` or `<hex>`, and the request is named by its path template only.
  - At most 30 events a minute, the same error once per five minutes, at most four posts in flight.
  - A crash's event is written, already scrubbed, to the unit's own state directory and sent by the next start.
