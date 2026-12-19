### Changed
- **The payment module that offers the 30-day key is pinned.** `deployment/host-files.sha256` now names the module
  copy that sells the key, so `GET /api/key30` answers with its x402 offer instead of 404 once a release carries it.
