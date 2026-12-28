# PosGuard: the on-chain "safe to acquire" check

`evm/guard` holds **PosGuard**, a contract another contract reads before it lets anyone *acquire* a tokenized stock:
a Uniswap v4 hook before a buy, a vault before a deposit, a lending market before it lends the stock out. It is not
the npm package `@proofofstock/guard` (`packages/proofofstock-guard`), which is an off-chain client of the HTTP API.

Status: **testnet only**, on Base Sepolia (below). Not on any mainnet, and no mainnet step is
planned: it would be a separate decision. No outside audit has been done and none is promised.

## The trust statement

What a reader trusts when it calls `requireAcquirable(token)`:

1. **Identity is the issuer's, read live.** No key of ours can write it. On every call the contract asks the issuer's
   own contract whether this token is theirs:
   - Robinhood Chain: Robinhood's token factory, `tokenAddress(bytes32 id)`, must return this very token for the id
     it was anchored with. A copy of the factory deployed by someone else (same event, same `create`) is a different
     address, and only the pinned address is asked.
   - Base, Coinbase: the B20 factory precompile must say `isB20Initialized(token)` (the token was created there;
     `isB20` alone is only an address-range check, true for an address nobody created), and the token must be the address
     `getB20Address(ASSET, coinbaseFactory, salt)` derives. Anyone can create a B20 token; only Coinbase's factory
     derives Coinbase's addresses. This proves Coinbase's factory created the token. That the token is Coinbase's
     stock is an assumption about the factory: it holds while the factory creates only for Coinbase. Read on
     18.12.2026, `deployToken` reverts for anyone without its `TOKEN_DEPLOYER_ROLE`, and the one account seen creating
     tokens holds that role (a fork test checks this). The factory is upgradeable by Coinbase, so the fork test also
     pins its implementation and fails when it changes.
     **This pin is point in time.** It describes the factory at the block the fork test reads, not the factory as it
     will be. On 18.12.2026 the role that grants creation rights and the role that upgrades the factory were each
     held by a single externally owned account, not a multisig. Either key can change who may create, with no
     upgrade and no delay. The guard would then call a token from the new creator Coinbase's, as long as Coinbase's
     factory created it. The fork test (`POS_FORK=1`) checks the role admins, their holders, the implementation, and
     that every other function that writes refuses a stranger. It only catches a change when it runs; it is not yet
     scheduled.
   - Base, Dinari: Dinari's own `DShareFactory.isTokenDShare(token)`, the check Dinari's order processor makes, asked
     on every read.
2. **Anchoring is permissionless.** `anchorRobinhood(id)`, `anchorCoinbase(token, salt)` and `anchorDinari(token)`
   only record which key proves a token and when (`anchoredAt`); the whole proof (for Coinbase both `isB20Initialized`
   and the derivation, for Dinari `isTokenDShare`) is checked again on every read. Anyone can anchor; a wrong key cannot
   pass. An anchor whose proof definitely no longer holds (the issuer's own read answered "no") can be replaced by
   anyone with one that holds, or deleted by anyone with `clearAnchor(token)`; a valid anchor is never displaced, nor
   one whose read failed (an outage or too little gas is not a "no"). An anchor that fails does not hide Dinari's live
   answer.
3. **A new identity waits a day after its anchor.** A token is acquirable only `IDENTITY_COOLDOWN` (24 hours) after
   its stored anchor was written; until then it reads NEW_IDENTITY. This covers a token the pinned factory created a
   block ago, a Robinhood id the factory remapped to a new token, and a dShare Dinari's factory started listing (a
   dShare nobody has anchored reads NEW_IDENTITY however long it has been listed). A token that stays listed from its
   anchor on is visible for that day before a guarded pool or vault takes it, and a halter can halt it in that day.
   It does not hold for a token anchored and then hidden at once: see Known limits, and `clearAnchor` below. The time
   is written only when an anchor is written, and an anchor is written only when no stored proof holds for the token
   and none is unreadable, so nobody can restart a proven token's wait by anchoring it again. An anchor whose proof
   definitely stopped holding is deleted by anyone with `clearAnchor`; a token that comes back after that waits again
   from its new anchor. The cost: a real new listing waits a day before guarded acquisition. Tokens listed before a
   deployment are anchored at deployment and wait their day before anyone reads the guard.
4. **The issuer's own switches are read live**: Robinhood's token and beacon `paused()`, B20 `isPaused(TRANSFER)` and
   `isPaused(MINT)`, Dinari's `paused()`. A read that fails counts as paused. Every issuer read gets a fixed gas budget
   and only a reply of exactly one word is read, so an issuer contract that burns gas or answers a huge reply costs
   the caller that budget at most and reads as failed.
5. **Our keys can only restrict.** A HALTER writes a lease (one token, one issuer, or all) that ends at most
   `MAX_LEASE` (6 hours) after the write and can only be extended, never shortened or lifted: time lifts it. A HALTER
   that keeps renewing keeps a halt for as long as it holds the role; the guardian revokes it at once, and its last
   lease then ends within `MAX_LEASE`. A BEATER writes one timestamp; with no beat for `MAX_STALENESS` (30 minutes)
   every token reads STALE. So a stolen key can stop acquiring until the guardian acts and the last lease runs out,
   and can never make a token acquirable that the issuer does not vouch for.
6. **Keys are managed by a guardian with a delay.** Granting a HALTER takes `GRANT_DELAY` (48 hours), a BEATER
   `BEATER_GRANT_DELAY` (6 hours: a beater can only keep the guard looking fresh, and a lost one must be replaceable
   before every token reads STALE for days). Anyone may execute a grant after its delay and within `GRANT_GRACE`
   (7 days) of it; after that the proposal lapses. A new proposal for a role replaces every proposal of that role
   still pending, and reports each one it ends (`RoleProposalCancelled`), as a new guardian does for the proposals of
   the one before; a new guardian proposal reports the one it replaces. Revoking is immediate. No account holds two roles. Moving the guardian also waits the delay, and a
   role proposal made under one guardian cannot be executed under the next.
   **Pins are probed at deployment.** The constructor reads one word from every function the guard will call on each
   pinned address (and refuses the deploy if any does not answer), and a B20 factory pin needs the policy registry pin
   and Coinbase's factory with it. A pin that cannot answer would read as "paused" or "not listed" forever.
7. **Code changes are visible, for Robinhood and for Dinari.** Robinhood's stock tokens and Dinari's dShares are
   beacon proxies: one key behind each beacon can replace every token's code in one transaction. Both beacons are
   pinned (`RH_BEACON`, `DSHARE_BEACON`; a proxy's beacon slot cannot be read by another contract), and the code behind
   each at deployment is the accepted code. If a beacon points at other code, every token of that issuer reads
   CODE_CHANGED (read live on every call). `noteImplementation(issuer)` (anyone may call, issuer 1 or 3) accepts a new
   implementation once two of its sightings are `CODE_COOLDOWN` (24 hours) apart. It polls: it cannot prove the code
   was in place for the whole 24 hours in between, so a halt runbook watches the beacons' upgrade events as well.
   Dinari's beacon is the one its `DShareFactory` names (`getDShareBeacon()`, the same address in its storage) and
   every dShare of its set delegates through (read on Base on 25.12.2026; the fork test checks all three and pins its
   implementation and owner, which on that day was a single account without code). The constructor refuses a pin the
   factory does not name, and while the factory names another beacon or cannot be read every dShare reads
   CODE_CHANGED: a beacon migration by Dinari means a new guard.
8. **The contract itself is immutable.** No proxy, no owner of the code, no identity setter.

What it does not claim: that the issuer is solvent, that the price is right, that a pool is deep. It answers one
question: is this the issuer's token, and is acquiring it allowed right now. "Allowed right now" means identity, the
issuer's pause, our halts and the beat, and nothing more: the contract holds no market hours, no stock split and no
share multiplier. A consumer that must not buy while the market is closed or during a split reads that elsewhere, or
relies on a halter writing a lease for it.

### Known limits

Each is a property of the design as deployed, written down so nobody reads more into the guard than it gives.

- **No lasting refusal.** The only on-chain "no" for a token the issuer still vouches for is a halt lease, at most
  `MAX_LEASE` (6 hours) long. A token the issuer's factory will not un-list (a Coinbase B20 is never un-created; a
  look-alike made with a stolen key that outlived its first day) stays refused only while a halter keeps renewing the
  lease. If the halter stops and the beater keeps beating, the token is acquirable again when the last lease ends.
  This is deliberate: the guard has no admin key and no denylist a key of ours could set. Keeping a token refused is
  an operations job, a renewal within every `MAX_LEASE` (test: `test_L1_aRefusalLastsOnlyAsLongAsItsLeases`).
- **An anchored-then-hidden identity keeps its time until someone clears it.** When a stored anchor stops proving
  its token (Robinhood's factory maps the id elsewhere, Dinari stops listing the dShare) and later proves it again,
  the token is acquirable at once if nobody called `clearAnchor` in between: `check` only reads, so nothing records
  the gap. This includes a token that was never acquirable: a stolen issuer key can map (or list) a token, anchor it
  and hide it in one block, so it never shows NEW_IDENTITY, and bring it back acquirable a day later. `clearAnchor`
  closes this for any token someone clears while it is hidden; nothing on chain forces a clear, so it is an
  operations job (deployment/GUARD-OPS.md §6) (tests: `test_preAging_unclearedIsTheKnownLimit`,
  `test_preAging_clearedComebackWaits`). What watches for it, on the testnet guard only: the health check
  `posguard:anchors`, every 15 minutes, over every token the guard's own `Anchored` logs name since its deployment
  block plus the tokens the deployment record names. It simulates `clearAnchor` for each and alerts on any that would
  succeed. It reads the logs from one public node, a bounded number of ranges per pass, and simulates a bounded number
  of tokens per pass: a longer watch list is simulated over several passes (a round), the rest carried over. A pass
  where that node fails, one still catching up with the chain, or one that leaves tokens of the round for later is
  reported as not checked, not as an alert (an anchor the round already found not holding is said at once). So the
  window between a hide and the next complete round is not covered, and it grows with the watch list; an anchor
  cleared during a round is still named until that round ends. A state file the pass cannot write is reported
  ("scan position not saved"): each pass then starts again from the last saved position, and until the file is
  writable a guard far behind never catches up and a watch list longer than one pass's simulations never completes a
  round. There is no such watch on any
  mainnet: there is no mainnet guard.
- **Only the pinned beacons are watched.** The guard cannot read a token's own beacon slot. It watches the code behind
  `RH_BEACON` and `DSHARE_BEACON`, and for Dinari also that the factory still names `DSHARE_BEACON` (another name, or
  no answer, reads CODE_CHANGED). A token that delegates through some other beacon would have its code changes go
  unseen.
- **The issuer's keys stay the issuer's.** A stolen factory or beacon key still lists a token or changes code; the
  guard holds a new anchor at NEW_IDENTITY and new code at CODE_CHANGED for a day, and leaves the halt to a halter.

What a contract that reads it still has to cover: the guard gates the acquisition the contract makes, not claims
on the stock that change hands afterwards. A vault's shares and an LP position in a hooked pool (the position NFT,
an ERC-6909 balance) are transferable claims on stock already inside: during a halt they can be sold over the
counter and redeemed, and no `requireAcquirable` is asked. The examples state this; a contract that must stop it
gates those transfers itself.

## The answer

`check(token, maxAge)` returns `(ok, flags, haltReason, haltedUntil)`; `isSafe(token)` returns `(ok, flags)`;
`requireAcquirable(token)` reverts `NotAcquirable(token, flags, haltReason, haltedUntil)` when not ok.

| Flag | Bit | Meaning |
|---|---|---|
| NOT_LISTED | 1 | not proven to be the issuer's token (or not anchored yet); alone, every issuer read answered no |
| STALE | 2 | no beat within `maxAge` (capped at 30 minutes; 0 means a beat in this very block) |
| HALTED | 4 | a token, issuer or global lease is running |
| PAUSED | 8 | the issuer paused it, or its pause could not be read |
| CODE_CHANGED | 16 | the code behind the issuer's beacon (Robinhood's, or Dinari's dShare beacon) changed and is in its cooldown, or the beacon cannot be read |
| ZERO_ADDRESS | 32 | the zero address was asked |
| IDENTITY_UNREADABLE | 64 | with NOT_LISTED: an issuer read that could prove the token failed (reverted, no code, a reply that is not one word). Unknown, not a definite "not the issuer's" |
| NEW_IDENTITY | 128 | listed, but its stored anchor was written less than `IDENTITY_COOLDOWN` (24 hours) ago, or there is none (a dShare nobody has anchored, or one whose anchor was cleared); `anchoredAt(token)` tells when the wait ends |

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
  quote regardless. The limits follow the paths, as ERC-4626 asks: `maxWithdraw` and `maxRedeem` answer 0 while the
  issuer pauses the stock or stops the vault sending it (an exit would revert in the issuer's transfer), never because
  of a halt or a stale beat; `maxDeposit` and `maxMint` answer 0 whenever an entry would be refused. The guard covers entering the vault: shares are an ERC-20 of their own and move freely between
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
integrate it.

The fixed code was deployed on 26 December 2026, with new stand-ins and new test tokens. The tokens listed here are
worthless test tokens, and the guard pins testnet stand-ins in place of the issuers' factories. The guard before it,
`0xAc9c9e13bB406632a33a928A88C6F9Ae19E71933`, ran the code from before the fixes and is superseded; its record is
[`evm/guard/deployments/superseded/base-sepolia-73420902.json`](../evm/guard/deployments/superseded/base-sepolia-73420902.json).

| Contract (Base Sepolia, chain 84532) | Address |
|---|---|
| PosGuard (testnet) | [`0x07fEF10Bd1F4eEb26db3E55F37E5aE163Eed3EAC`](https://base-sepolia.blockscout.com/address/0x07fEF10Bd1F4eEb26db3E55F37E5aE163Eed3EAC) |
| TestnetB20Issuer (stand-in for Coinbase's factory) | [`0xb633058d9E5D727dc82e787E4d5385c210B11bd0`](https://base-sepolia.blockscout.com/address/0xb633058d9E5D727dc82e787E4d5385c210B11bd0) |
| TestnetDShareFactory (stand-in for Dinari's factory) | [`0xa1CE497085a22457c25372D8DFA9EAB405BceA0A`](https://base-sepolia.blockscout.com/address/0xa1CE497085a22457c25372D8DFA9EAB405BceA0A) |
| TestnetDShareBeacon (stand-in for Dinari's dShare beacon) | [`0x2a6bB4505113eAe19e09A8c925D90FfB325d736A`](https://base-sepolia.blockscout.com/address/0x2a6bB4505113eAe19e09A8c925D90FfB325d736A) |
| Test dShare `TESTDS` (worthless) | [`0x1Bc87C99A6Df86E26e38970Cc366ed3a586D28e7`](https://base-sepolia.blockscout.com/address/0x1Bc87C99A6Df86E26e38970Cc366ed3a586D28e7) |
| Test B20 `TESTB20` (worthless; created through Base's B20 precompile by the stand-in, salt 1, anchored) | [`0xB20000000000000000000087F0Ed07e4bbf37E23`](https://base-sepolia.blockscout.com/address/0xB20000000000000000000087F0Ed07e4bbf37E23) |
| Guardian | `0x1Fc9a653A5922891EF32F327dAd6Ec49FE72a63f` |

Blocks, transactions, compiler settings and the commit deployed are in
[`evm/guard/deployments/base-sepolia.json`](../evm/guard/deployments/base-sepolia.json). Each contract's source is
verified on [Sourcify](https://repo.sourcify.dev/84532/0x07fEF10Bd1F4eEb26db3E55F37E5aE163Eed3EAC).

What is pinned:

| Pin | On Base Sepolia | On Base mainnet (if it is ever deployed there) |
|---|---|---|
| B20 factory | the real precompile `0xB20f000000000000000000000000000000000000` | the same |
| B20 policy registry | the real precompile `0x8453000000000000000000000000000000000002` | the same |
| Coinbase's factory | `TestnetB20Issuer`, a stand-in: Coinbase's factory is not on Base Sepolia | Coinbase's token factory |
| Dinari's factory | `TestnetDShareFactory`, a stand-in: Dinari's factory is not on Base Sepolia | Dinari's DShareFactory |
| Dinari's dShare beacon | `TestnetDShareBeacon`, a stand-in the factory stand-in creates (the test dShares do not delegate through it, it lets the code watch run) | `0x6Aa1BDa7e764BC62589E64F371A4022B80B3c72a` |
| Robinhood | none (Robinhood Chain only) | none |

The stand-ins (`src/testnet/TestnetIssuers.sol`) have one owner, the deployer, who plays the issuer: only it can
create or pause a token. `TestnetB20Issuer` creates real B20 tokens through Base's precompile, so the Coinbase path
runs end to end here: `isB20Initialized`, the address derived from (ASSET, the factory, the salt), and the token's own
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
then, the trust statement above describes the code, not a running service. A mainnet trust statement would add the
issuer: its factory admin can still add a token to its own map. On this testnet the "issuer" is our deployer.

Roles: the guardian is set at deployment, and no other role is granted then. Two HALTER and two BEATER keys are
granted later through `proposeRoles` and the delays (48 hours for a halter, 6 hours for a beater); the deployer holds
no role. The guardian is the owner's own wallet on this testnet (the deploy tool deploys to Base Sepolia only); a
mainnet guardian would be a multisig. Every key was created by the owner, and the deploy tools read none.

Operations: a beat every 5 minutes from its own host and user, sent only after every intended halt is confirmed on
chain at the safe head by two public nodes ([deployment/GUARD-OPS.md](../deployment/GUARD-OPS.md),
`evm/guard/ops/beat.mjs`). The four drills are scripted (`evm/guard/ops/drill.mjs`) and each step is recorded with its
transaction or the block of its reads on [the drills page](guard-drills.md). The example consumers (a v4 hook and a
vault, `src/examples`) are deployed by `node scripts/deploy-testnet.mjs examples`; no pool is created.

```
cd evm/guard
node scripts/deploy-testnet.mjs dry-run                    # simulate on a Base Sepolia fork, nothing sent
node scripts/deploy-testnet.mjs check                      # read-only calls against the live deployment
POS_FORK=1 forge test --match-contract BaseSepoliaLive     # the live deployment, forked, read-only
```

## Deploy checklist (mainnet, not decided)

- A mainnet step is a separate decision, not taken. It would come after the testnet period, and the page would say
  plainly that no outside audit has been done.
- The guardian a multisig (2-of-3 hardware keys), tested with a revoke drill before the first grant.
- At least two HALTER keys and two BEATER keys, each a different account, the halters on another host than the
  beaters, granted through the delays.
  Hot keys sit under systemd credentials, never in env files.
- Pins per chain: Robinhood Chain gets the Robinhood factory and beacon; Base gets the B20 factory, the B20 policy
  registry, Coinbase's factory, Dinari's factory and Dinari's dShare beacon.
- Every token listed at deployment anchored in the deployment's first hour, so its `IDENTITY_COOLDOWN` ends before
  anyone reads the guard.
- A beat job and a halt runbook before anyone reads the contract.
- A v4 hook address mined for its flag bits.
