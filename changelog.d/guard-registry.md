### Added
- **PosGuard, an on-chain "safe to acquire" check (code and tests only, not deployed)** (Spec A v2, owner 12.12:
  testnet, then an outside audit, then mainnet). `evm/guard` holds an immutable contract another contract reads before
  letting anyone acquire a tokenized stock. Identity is read live from the issuer's own contracts: Robinhood's token
  factory map on Robinhood Chain, the B20 precompile with Coinbase's factory and salt on Base, Dinari's
  `isTokenDShare`. A copy of an issuer's factory is not asked. Our keys can only restrict: halt leases that time lifts,
  a liveness beat, roles granted after a delay. Consumers gate acquiring only; two examples (a v4 hook, an ERC-4626
  vault) show it. Forge unit, consumer and invariant tests, read-only fork tests, and `scripts/live-check.mjs` for
  the precompile reads a fork cannot run. `docs/guard-registry.md` states what a reader trusts.
