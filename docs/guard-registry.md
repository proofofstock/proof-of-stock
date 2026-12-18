# PosGuard: the on-chain "safe to acquire" check

`evm/guard` holds **PosGuard**, a contract another contract reads before it lets anyone *acquire* a tokenized stock:
a Uniswap v4 hook before a buy, a vault before a deposit, a lending market before it lends the stock out. It is not
the npm package `@proofofstock/guard` (`packages/proofofstock-guard`), which is an off-chain client of the HTTP API.

Status: **testnet only**, on Base Sepolia (below). Not on any mainnet. The order is testnet, then an outside audit, then
mainnet.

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
   proves a token; the whole proof (for Coinbase both `isB20` and the derivation) is checked again on every read.
   Anyone can anchor; a wrong key cannot pass. An anchor whose proof no longer holds can be replaced by anyone with
   one that holds; a valid anchor is never displaced. An anchor that fails does not hide Dinari's live answer.
3. **The issuer's own switches are read live**: Robinhood's token and beacon `paused()`, B20 `isPaused(TRANSFER)` and
   `isPaused(MINT)`, Dinari's `paused()`. A read that fails counts as paused. Every issuer read gets a fixed gas budget
   and only a reply of exactly one word is read, so an issuer contract that burns gas or answers a huge reply costs
   the caller that budget at most and reads as failed.
4. **Our keys can only restrict.** A HALTER writes a lease (one token, one issuer, or all) that ends at most
   `MAX_LEASE` (6 hours) after the write and can only be extended, never shortened or lifted: time lifts it. A HALTER
   that keeps renewing keeps a halt for as long as it holds the role; the guardian revokes it at once, and its last
   lease then ends within `MAX_LEASE`. A BEATER writes one timestamp; with no beat for `MAX_STALENESS` (30 minutes)
   every token reads STALE. So a stolen key can stop acquiring until the guardian acts and the last lease runs out,
   and can never make a token acquirable that the issuer does not vouch for.
5. **Keys are managed by a guardian with a delay.** Granting a role takes `GRANT_DELAY` (48 hours) and anyone may
   execute it after that; revoking is immediate. No account holds two roles. Moving the guardian also waits the delay,
   and a role proposal made under one guardian cannot be executed under the next.
6. **Robinhood code changes are visible.** If the implementation behind Robinhood's token beacon differs from the
   accepted one, every Robinhood token reads CODE_CHANGED (this is read live on every call). `noteImplementation()`
   (anyone may call) accepts a new implementation once two of its sightings are `CODE_COOLDOWN` (24 hours) apart. It
   polls: it cannot prove the code was in place for the whole 24 hours in between, so a halt runbook watches the
   beacon's upgrade events as well.
7. **The contract itself is immutable.** No proxy, no owner of the code, no identity setter.

What it does not claim: that the issuer is solvent, that the price is right, that a pool is deep. It answers one
question: is this the issuer's token, and is acquiring it allowed right now.

## The answer

`check(token, maxAge)` returns `(ok, flags, haltReason, haltedUntil)`; `isSafe(token)` returns `(ok, flags)`;
`requireAcquirable(token)` reverts `NotAcquirable(token, flags, haltReason, haltedUntil)` when not ok.

| Flag | Bit | Meaning |
|---|---|---|
| NOT_LISTED | 1 | not proven to be the issuer's token (or not anchored yet); alone, every issuer read answered no |
| STALE | 2 | no beat within `maxAge` (capped at 30 minutes; 0 means a beat in this very block) |
| HALTED | 4 | a token, issuer or global lease is running |
| PAUSED | 8 | the issuer paused it, or its pause could not be read |
| CODE_CHANGED | 16 | Robinhood's token code changed and is in its cooldown |
| ZERO_ADDRESS | 32 | the zero address was asked |
| IDENTITY_UNREADABLE | 64 | with NOT_LISTED: an issuer read that could prove the token failed (reverted, no code, a reply that is not one word). Unknown, not a definite "not the issuer's" |

`recipientAllowed(token, account)` reads the issuer's rule for one recipient (Robinhood's blocklist, a B20 receiver
policy). It is a fact about a buyer, not part of `check`. `known` is false where the issuer has no such rule here
(Dinari) or it cannot be read.

## The direction rule

**Gate acquiring only.** Never gate a sell, a withdrawal, removing liquidity, repaying or liquidating. A halt must
never trap someone holding the stock. The examples follow it:

- `src/examples/PosGuardHook.sol`: a v4 hook. A swap that pays the stock out and adding liquidity are checked; a swap
  that pays the quote out is checked only in a pool deployed with `GATE_EXITS`; removing liquidity is never hooked.
  The hook sees the router, not who finally receives the stock, so it cannot apply the recipient rule; the issuer's
  own token transfer still does.
- `src/examples/GuardedVault.sol`: an ERC-4626 vault. `deposit` and `mint` are checked, and refused for a receiver
  the issuer's rule blocks; `withdraw` and `redeem` never are, so a blocked or halted holder still exits. Previews
  quote regardless. The guard covers entering the vault: shares are an ERC-20 of their own and move freely between
  holders, so a vault that must carry the issuer's recipient rule onto its shares gates share transfers itself.

## Tests

```
cd evm/guard
forge test                    # unit, consumers, invariants, selector pins; no network
POS_FORK=1 forge test         # plus read-only forks of Robinhood Chain and Base (public nodes)
node scripts/live-check.mjs   # the precompile reads a fork cannot run, against live Base, counts only
```

`node evm/guard/guard.test.mjs` (part of `npm test`) checks the pins against the addresses the service reads and runs
`forge test` when Foundry is installed.

## PosGuard on Base Sepolia (testnet)

**TESTNET ONLY.** This deployment is for testing the contract in public. It protects nothing and nobody should
integrate it. The tokens it lists are worthless test tokens, and it pins testnet stand-ins in place of the
issuers' factories.

| Contract (Base Sepolia, chain 84532) | Address |
|---|---|
| PosGuard (testnet) | [`0xAc9c9e13bB406632a33a928A88C6F9Ae19E71933`](https://base-sepolia.blockscout.com/address/0xAc9c9e13bB406632a33a928A88C6F9Ae19E71933) |
| TestnetB20Issuer (stand-in for Coinbase's factory) | [`0xA1E72bE43d9cCEFf6CE8958cB85Ba416440DDceB`](https://base-sepolia.blockscout.com/address/0xA1E72bE43d9cCEFf6CE8958cB85Ba416440DDceB) |
| TestnetDShareFactory (stand-in for Dinari's factory) | [`0xA83479080bd9e9a0A96f81D37Be25f305A12774B`](https://base-sepolia.blockscout.com/address/0xA83479080bd9e9a0A96f81D37Be25f305A12774B) |
| Test dShare `TESTDS` (worthless) | [`0x806Cb7318048b02ad9ABae8809A5D23034D3f6d1`](https://base-sepolia.blockscout.com/address/0x806Cb7318048b02ad9ABae8809A5D23034D3f6d1) |
| Test B20 `TESTB20` (worthless; created through Base's B20 precompile by the stand-in, salt 1, anchored) | [`0xb2000000000000000000008407498E75e530E220`](https://base-sepolia.blockscout.com/address/0xb2000000000000000000008407498E75e530E220) |
| Guardian | `0x1Fc9a653A5922891EF32F327dAd6Ec49FE72a63f` |

Blocks, transactions, compiler settings and the commit deployed are in
[`evm/guard/deployments/base-sepolia.json`](../evm/guard/deployments/base-sepolia.json). Each contract's source is
verified on [Sourcify](https://repo.sourcify.dev/84532/0xAc9c9e13bB406632a33a928A88C6F9Ae19E71933).

What is pinned:

| Pin | On Base Sepolia | On Base mainnet (later) |
|---|---|---|
| B20 factory | the real precompile `0xB20f000000000000000000000000000000000000` | the same |
| B20 policy registry | the real precompile `0x8453000000000000000000000000000000000002` | the same |
| Coinbase's factory | `TestnetB20Issuer`, a stand-in: Coinbase's factory is not on Base Sepolia | Coinbase's token factory |
| Dinari's factory | `TestnetDShareFactory`, a stand-in: Dinari's factory is not on Base Sepolia | Dinari's DShareFactory |
| Robinhood | none (Robinhood Chain only) | none |

The stand-ins (`src/testnet/TestnetIssuers.sol`) have one owner, the deployer, who plays the issuer: only it can
create or pause a token. `TestnetB20Issuer` creates real B20 tokens through Base's precompile, so the Coinbase path
runs end to end here: `isB20`, the address derived from (ASSET, the factory, the salt), and the token's own
`isPaused`. A local fork cannot run that path. The deploy script refuses any chain but Base Sepolia, and no mainnet
deployment pins a stand-in.

**What this deployment shows.** The contract as written runs on a real chain, against Base's real B20 precompile:
- identity is read live, and a token that the pinned factory did not create is NOT_LISTED, even with the same name and
  symbol;
- keys can only restrict, and the guardian grants roles only after the delay;
- a halt ends by time, and a missing beat reads STALE.

Every transaction is public.

**What it does not show.** That Coinbase's or Dinari's real factories behave like the stand-ins. Each stand-in copies
the interface PosGuard reads, not the issuer's code or its keys; the fork tests against mainnet state cover the real
factories. It also does not show that the beat and halt operations run reliably. That is the testnet period's job: 14 days of
beats with no unplanned STALE, and four drills (a stolen halter, a stolen beater, a dead recorder, a reorg). Until
then, the trust statement above describes the code, not a running service. The mainnet trust statement adds the
issuer: its factory admin can still add a token to its own map. On this testnet the "issuer" is our deployer.

Roles: the guardian is set at deployment. HALTER and BEATER keys are granted later through `proposeRole` and the
48-hour delay; the deployer holds no role. Every key was created by the owner, and the deploy tools read none.

```
cd evm/guard
node scripts/deploy-testnet.mjs dry-run                    # simulate on a Base Sepolia fork, nothing sent
node scripts/deploy-testnet.mjs check                      # read-only calls against the live deployment
POS_FORK=1 forge test --match-contract BaseSepoliaLive     # the live deployment, forked, read-only
```

## Deploy checklist (mainnet, not done)

- Mainnet waits for the testnet period and an outside audit, with every finding closed or answered.
- The guardian a multisig (2-of-3 hardware keys), tested with a revoke drill before the first grant.
- At least two HALTER keys and one BEATER key, each a different account on its own host, granted through the delay.
  Hot keys sit under systemd credentials, never in env files.
- Pins per chain: Robinhood Chain gets the Robinhood factory and beacon; Base gets the B20 factory, the B20 policy
  registry, Coinbase's factory and Dinari's factory.
- A beat job and a halt runbook before anyone reads the contract.
- A v4 hook address mined for its flag bits.
