### Added
- **PosGuard on Base Sepolia, testnet only** (Spec A v2 rollout, owner's go for the testnet, 18.12). The on-chain
  "safe to acquire" check is deployed on Base Sepolia for public testing before an outside audit. It is not on any
  mainnet and protects nothing yet. It reads Base's real B20 precompile; Coinbase's and Dinari's factories are not on
  Base Sepolia, so testnet stand-ins (`evm/guard/src/testnet`) are pinned in their place and labelled as such.
  `evm/guard/script/DeployTestnet.s.sol` deploys it and refuses any other chain; `evm/guard/scripts/deploy-testnet.mjs`
  runs the dry run, the deploy (the owner's keystore, its password typed by the owner), Sourcify verification and
  read-only checks, and writes `evm/guard/deployments/base-sepolia.json`. A forked suite reads the live deployment.
  `docs/guard-registry.md` says what the testnet shows and what it does not; "How we check" links to it.
