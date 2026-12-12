# PosGuard: the on-chain "safe to acquire" check

`evm/guard` holds **PosGuard**, a contract another contract reads before it lets anyone *acquire* a tokenized stock:
a Uniswap v4 hook before a buy, a vault before a deposit, a lending market before it lends the stock out. It is not
the npm package `@proofofstock/guard` (`packages/proofofstock-guard`), which is an off-chain client of the HTTP API.

Status: code and tests only. Not deployed anywhere. The order is testnet, then an outside audit, then mainnet.

## The trust statement

What a reader trusts when it calls `requireAcquirable(token)`:

1. **Identity is the issuer's, read live.** No key of ours can write it. On every call the contract asks the issuer's
   own contract whether this token is theirs:
   - Robinhood Chain: Robinhood's token factory, `tokenAddress(bytes32 id)`, must return this very token for the id
     it was anchored with. A copy of the factory deployed by someone else (same event, same `create`) is a different
     address, and only the pinned address is asked.
   - Base, Coinbase: the B20 factory precompile must say `isB20(token)`, and the token must be the address
     `getB20Address(ASSET, coinbaseFactory, salt)` derives. Anyone can create a B20 token; only Coinbase's factory
     derives Coinbase's addresses.
   - Base, Dinari: Dinari's own `DShareFactory.isTokenDShare(token)`, the check Dinari's order processor makes.
2. **Anchoring is permissionless.** `anchorRobinhood(id)` and `anchorCoinbase(token, salt)` only record which key
   proves a token; the proof is checked again on every read. Anyone can anchor; a wrong key cannot pass.
3. **The issuer's own switches are read live**: Robinhood's token and beacon `paused()`, B20 `isPaused(TRANSFER)` and
   `isPaused(MINT)`, Dinari's `paused()`. A read that fails counts as paused.
4. **Our keys can only restrict.** A HALTER writes a lease (one token, one issuer, or all) of at most `MAX_LEASE`
   (6 hours) that can only be extended, never shortened or lifted: time lifts it. A BEATER writes one timestamp; with
   no beat for `MAX_STALENESS` (30 minutes) every token reads STALE. So a stolen key can stop acquiring for a while
   and can never make a token acquirable that the issuer does not vouch for.
5. **Keys are managed by a guardian with a delay.** Granting a role takes `GRANT_DELAY` (48 hours) and anyone may
   execute it after that; revoking is immediate. No account holds two roles. Moving the guardian also waits the delay.
6. **Robinhood code changes are visible.** If the implementation behind Robinhood's token beacon changes, every
   Robinhood token reads CODE_CHANGED until `noteImplementation()` (anyone may call) has seen the new code for
   `CODE_COOLDOWN` (24 hours).
7. **The contract itself is immutable.** No proxy, no owner of the code, no identity setter.

What it does not claim: that the issuer is solvent, that the price is right, that a pool is deep. It answers one
question: is this the issuer's token, and is acquiring it allowed right now.

## The answer

`check(token, maxAge)` returns `(ok, flags, haltReason, haltedUntil)`; `isSafe(token)` returns `(ok, flags)`;
`requireAcquirable(token)` reverts `NotAcquirable(token, flags, haltReason, haltedUntil)` when not ok.

| Flag | Bit | Meaning |
|---|---|---|
| NOT_LISTED | 1 | not proven to be the issuer's token (or not anchored yet) |
| STALE | 2 | no beat within `maxAge` (capped at 30 minutes) |
| HALTED | 4 | a token, issuer or global lease is running |
| PAUSED | 8 | the issuer paused it, or its pause could not be read |
| CODE_CHANGED | 16 | Robinhood's token code changed and is in its cooldown |
| ZERO_ADDRESS | 32 | the zero address was asked |

`recipientAllowed(token, account)` reads the issuer's rule for one recipient (Robinhood's blocklist, a B20 receiver
policy). It is a fact about a buyer, not part of `check`.

## The direction rule

**Gate acquiring only.** Never gate a sell, a withdrawal, removing liquidity, repaying or liquidating. A halt must
never trap someone holding the stock. The examples follow it:

- `src/examples/PosGuardHook.sol`: a v4 hook. A swap that pays the stock out and adding liquidity are checked; a swap
  that pays the quote out is checked only in a pool deployed with `GATE_EXITS`; removing liquidity is never hooked.
- `src/examples/GuardedVault.sol`: an ERC-4626 vault. `deposit` and `mint` are checked; `withdraw` and `redeem` never.

## Tests

```
cd evm/guard
forge test                    # unit, consumers, invariants, selector pins; no network
POS_FORK=1 forge test         # plus read-only forks of Robinhood Chain and Base (public nodes)
node scripts/live-check.mjs   # the precompile reads a fork cannot run, against live Base, counts only
```

`node evm/guard/guard.test.mjs` (part of `npm test`) checks the pins against the addresses the service reads and runs
`forge test` when Foundry is installed.

## Deploy checklist (not done yet)

- A deployer key with testnet funds on each chain; the guardian a multisig, not the deployer.
- At least two HALTER keys and one BEATER key, each a different account, granted through the delay.
- Pins per chain: Robinhood Chain gets the Robinhood factory and beacon; Base gets the B20 factory, the B20 policy
  registry, Coinbase's factory and Dinari's factory. On a testnet without the issuer contracts, mocks stand in.
- A beat job and a halt runbook before anyone reads the contract.
- A v4 hook address mined for its flag bits.
