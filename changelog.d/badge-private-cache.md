### Fixed
- **The badge is private: the CDN no longer keeps it for hours** (owner, 16.12; first seen by an outside audit, 07.12).
  `/badge.svg` reached browsers with the CDN's own `max-age` instead of the server's minute, so a delisted or flagged
  token could keep its old badge on other people's pages long after the change. The badge is now sent as
  `private, max-age=60` for every state with an answer, and `no-store` with none or on a stale list: the CDN neither
  caches nor rewrites a private response, so no dashboard setting is needed. nginx and the kill switch Worker pass the
  header on unchanged (tested), and the Worker's own 503 stays `no-store`.
  - The canary checks the badge as a browser gets it, for the known listed token and the known look-alike: private,
    and no longer than the server's time.
  - `deployment/CLOUDFLARE.md` says why the badge is private and how to check it. The badge table in the HTTP
    reference and the embed how-to now give the header the server sends.
