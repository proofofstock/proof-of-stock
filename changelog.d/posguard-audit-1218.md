### Changed
- **PosGuard (testnet) after an outside full review**, before the 14 days of testnet beats start; the guard is
  redeployed on Base Sepolia, since a deployed guard is never upgraded. The constructor probes every function the guard
  will call on each pinned contract and refuses a pin that does not answer; the B20 path reads `isB20Initialized`
  (created), not `isB20` (an address-range check); the policy registry is pinned exactly when Coinbase's factory is.
  Role proposals lapse 7 days after they become executable, and a new proposal for a role replaces the pending ones;
  a BEATER is granted after 6 hours (a HALTER still 48). Halt events say whether the lease moved, and cancellations and
  a cleared code change are events. Two beater keys run from launch.
- **Example consumers**: the vault reads its asset's decimals, refuses a stock whose issuer rule does not let it
  receive, and treats an unreadable receiver rule as closed (a dShare excepted); the hook never gates removing
  liquidity and refuses one quote token twice. `VerdictVerifier.allowsBuy` takes the request nonce the caller expects,
  so one signed statement serves one request of one consumer. The vault prices shares with 10^18 virtual shares, so a
  first-depositor donation strands nothing of a later deposit, and it is built only over a listed stock. A guardian
  proposal lapses like a role proposal, and only a live proposal is reported cancelled.
- The deployment now on Base Sepolia is marked as the previous version, to be replaced; the live checks of the fixed
  code run once a redeploy writes a fresh record.
- The testnet deploy simulates the guard's creation on the node before sending it, reads every pin back, and proves
  the Coinbase path with a B20 test token. Testnet only.
