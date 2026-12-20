### Added
- **`scripts/receipt-check.mjs` checks a Stamp** (owner, 17.12; TZ §0.5). It checks the signature, the key against the
  published key set, every rule, the expectations (`--expect-token`, `--expect-chain`, `--expect-nonce`) and the
  expiry. It runs `--current` (expires) or `--record` (never expires). It also checks that the free receipt inside is
  the one the statement signs, about the same token.
  - The key set comes from the pinned URL, from `--keys <file>`, or from the shipped copy with `--offline`; never from
    the file being checked.
  - Exit codes are shared by every format: 0 valid, 1 invalid, 2 expired, 3 unknown key, 4 could not check.
### Changed
- **`receipt-check` usage errors and unreadable files exit 4, not 2.** Exit 2 now means "expired", as the signed
  formats need.
