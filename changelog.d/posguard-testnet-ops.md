### Added
- **PosGuard testnet operations on Base Sepolia** (Spec A §5). A beat job (`evm/guard/ops/beat.mjs`,
  `pos-guard-beat@.service`, two beater keys each every 5 minutes, its own user `posguard`, the key by `LoadCredential` only) that reconciles
  every intended halt at the safe head on two public nodes and beats only when all are on chain; any failure sends no
  beat and alerts. stp-health reads the beat and the beater's balance from the chain (`posguard:beat`,
  `posguard:balance`). The four drills are scripted (`evm/guard/ops/drill.mjs`) and recorded with transaction hashes
  on a public testnet page (`docs/guard-drills.md`). A deploy script for the example consumers (the v4 hook, mined to
  its flag bits through the canonical CREATE2 deployer, and the vault). Host steps in `deployment/GUARD-OPS.md`.
  Testnet only.
