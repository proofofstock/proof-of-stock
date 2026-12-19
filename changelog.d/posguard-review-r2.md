### Changed
- **PosGuard (testnet) before its redeploy, after a second outside review.**
  - Deploy-time checks:
    - The constructor also probes the policy registry's `isAuthorized`, the second registry function the guard calls.
    - After anchoring its B20 test token, the testnet deploy checks the token-level reads on the real precompile: no
      pause, listing or identity flag, and a receiver rule that reads known and allowed under policy 0. The record notes
      that a non-zero receiver policy is not exercised on the real precompile.
  - Proposals:
    - A new role round reports every live proposal it ends.
    - A new guardian reports the proposals of the one before.
    - A new guardian proposal reports the one it replaces.
    - A lapsed guardian proposal is reported as cleared (`GuardianProposalCleared`) when the seat is emptied or
      re-proposed, and no longer blocks that account from a role.
    - Re-proposing the same successor only moves its delay.
    - An account named twice in one round is refused.
- **GuardedVault (example)**: for a B20 stock the vault reads the issuer's sender and executor policies for itself.
  It is not built, and takes no deposit, while those do not let it send the stock or cannot be read.
- The hook and the trust statement say what the guard does not gate: claims on stock already inside a pool or a vault
  (LP positions, ERC-6909 balances, vault shares) change hands without it. They also state that a token created by
  Coinbase's factory is Coinbase's only while that factory creates for Coinbase alone. A fork test checks the factory's
  create-path access control, its role admins and their holders, and that its other write functions refuse a stranger;
  it pins the implementation. The registry page says this pin is point in time.
- The beat job, the drills' send and tx steps, the examples deploy and the B20 test-token command refuse the record of
  a previous guard (pre_audit or superseded), and a drill step this tool sends is recorded only when it succeeded.
- The mutant harness runs each test unmutated first and counts a kill only for a named failing test, the expected one
  where a mutant names it; a compile error is not a kill. Testnet only.
