# PosGuard testnet operations (Base Sepolia)

**TESTNET ONLY.** This page runs the PosGuard deployed on Base Sepolia (`evm/guard/deployments/base-sepolia.json`,
[docs/guard-registry.md](../docs/guard-registry.md#posguard-on-base-sepolia-testnet)) through the 14 days of beats and
the four drills that Spec A §5 asks for before any mainnet step. Nothing here touches a mainnet key, a mainnet chain or
the site's data.

## Who holds what

| Role | Where the key lives | Made by | Used by |
|---|---|---|---|
| GUARDIAN | the owner's browser wallet | the owner | the Blockscout write tab (or `cast`): grants, revokes |
| BEATER 1 | the site host (`$STP_HOST`), `/etc/pos/posguard-beater-1.key` (root, 0600) | the owner, on the host | `pos-guard-beat@1.service` (timer `pos-guard-beat-1`), by `LoadCredential`, as user `posguard` |
| BEATER 2 | the site host (`$STP_HOST`), `/etc/pos/posguard-beater-2.key` (root, 0600) | the owner, on the host | `pos-guard-beat@2.service` (timer `pos-guard-beat-2`, 2.5 minutes after beater 1), the same way |
| HALTER 1 | the other host (`$POS_OTHER_HOST`), `/etc/pos/posguard-halter-1.key` (root, 0600) | the owner, on the host | standby second halter on a second host; no job sends with it yet |
| HALTER 2 | the owner's laptop, an encrypted Foundry keystore `posguard-halter-2` | the owner | the drills (`cast send --account`, the owner types the password) |

Two beaters and two halters from launch (audit 18.12): either beater alone keeps the guard fresh, so one key lost,
revoked or out of test ETH is an alert, not an outage. The two beaters are independent keys on one host, not two hosts.

Every key holds one role. The guard refuses a second role on the same address (`RoleConflict`), and Spec A §1 keeps
the beat key on another host than the halt keys. No key is ever printed, pasted, sent to a model or written to git: each
command that makes one prints only the address.

## 1. Make the keys (the owner)

The two beaters, on the site host, after a deploy that carries this page:

```sh
sudo useradd --system --no-create-home --shell /usr/sbin/nologin posguard
cd /opt/stp/current && sudo node scripts/ops/anchor-keygen.mjs --file=/etc/pos/posguard-beater-1.key
cd /opt/stp/current && sudo node scripts/ops/anchor-keygen.mjs --file=/etc/pos/posguard-beater-2.key
```

Halter 1, on the other host. The host has no release of this repository, so a copy of the key maker and its two libraries goes
there first (from a checkout on the laptop):

```sh
tar czf posguard-keygen.tgz scripts/ops/anchor-keygen.mjs evm/core/stocks/evm-tx.mjs node_modules/@noble
scp posguard-keygen.tgz "$POS_OTHER_HOST":/tmp/ && rm posguard-keygen.tgz
ssh "$POS_OTHER_HOST" 'sudo mkdir -p /opt/posguard-keygen && sudo tar xzf /tmp/posguard-keygen.tgz -C /opt/posguard-keygen && rm /tmp/posguard-keygen.tgz'
ssh -t "$POS_OTHER_HOST" 'sudo node /opt/posguard-keygen/scripts/ops/anchor-keygen.mjs --file=/etc/pos/posguard-halter-1.key'
```

Halter 2, on the laptop (cast asks for a new password twice; it prints the keystore path and the address only):

```sh
cast wallet new posguard-halter-2 --eoa
```

The four addresses go into `roles` of the deployment record as `halters_intended` (halter 1, halter 2) and
`beaters_intended` (beater 1, beater 2).

## 2. Grant the roles (the guardian)

**The redeploy is done** (26 December 2026): the record holds the guard with the fixed code, and no HALTER or BEATER
was granted at deployment. Nothing here is sent to the guard it supersedes: the beat job, the drills' `send` and `tx`,
the examples deploy and `b20-token` refuse a `pre_audit` or superseded record.

One `proposeRoles(role, accounts)` per role from the guardian wallet, both addresses of the role in one call, where
`role` is `keccak256("HALTER")` (`cast keccak HALTER` prints it) or `keccak256("BEATER")`:

- Blockscout: `https://base-sepolia.blockscout.com/address/<PosGuard>?tab=write_contract`, connect the guardian
  wallet, `proposeRoles`, paste the role id and the two addresses.
- or `cast send <PosGuard> "proposeRoles(bytes32,address[])" $(cast keccak HALTER) "[<halter 1>,<halter 2>]" --account <guardian keystore> --rpc-url https://sepolia.base.org`

A BEATER proposal is executable 6 hours later, a HALTER one 48 hours later; anyone may then send
`executeRole(role, account)` (the deployer, for instance), once per address. A proposal not executed within 7 days of
that time lapses, and a new `proposeRoles` for the same role replaces every proposal of it still pending: both of the
role's addresses go in one call. Check with
`cast call <PosGuard> "hasRole(bytes32,address)(bool)" $(cast keccak BEATER) <beater> --rpc-url https://sepolia.base.org`.
Then the record's `roles` gets `halters` and `beaters` (the granted addresses): from that moment stp-health watches the
beat (`posguard:beat`, `posguard:balance` for each beater, deployment/ALERTS.md).

## 3. Start the beat (on the site host)

```sh
cd /opt/stp/current
sudo cp deployment/systemd/pos-guard-beat@.service deployment/systemd/pos-guard-beat-1.timer deployment/systemd/pos-guard-beat-2.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start pos-guard-beat@1.service && journalctl -u pos-guard-beat@1 -n 5 --no-pager
sudo systemctl start pos-guard-beat@2.service && journalctl -u pos-guard-beat@2 -n 5 --no-pager
sudo systemctl enable --now pos-guard-beat-1.timer pos-guard-beat-2.timer
```

The first run of each must print `[beat] ok <tx>`. A run that prints `no beat` names why (fewer than two nodes, the role not
granted yet, an intended halt missing, gas, balance) and alerts; nothing else happens, and the guard goes STALE in 30
minutes, which is the safe side.

**What a beat checks first.** `evm/guard/ops/beat.mjs` reads every intended halt in
`/var/lib/posguard/intended-halts.json` at the safe head on two public nodes of two operators (sepolia.base.org,
publicnode; drpc stands in if one fails) and beats only when every answering node shows each one in force until at
least its intended end. The file is written by whoever decides a halt (the operator now, the recorder later), in the
shape `{ "v": 1, "halts": [{ "scope": "token", "token": "0x…", "reason": 5, "until": <unix s> }] }`; `scope` may also
be `issuer` (with `issuer` 1, 2 or 3) or `all`. The beater cannot halt; a missing halt is sent by a halter, and the beats
resume by themselves.

## 4. The drills

`node evm/guard/ops/drill.mjs plan <drill>` prints each drill's steps with the exact commands; each step is recorded
with its transaction hash or the block of its reads in `evm/guard/deployments/base-sepolia-drills.json`, and
`node evm/guard/ops/drill.mjs page` writes the public page [docs/guard-drills.md](../docs/guard-drills.md) from it.
The four: `stolen-halter`, `stolen-beater`, `dead-recorder`, `reorg-resend`. The guard makes a token wait
a day after its anchor (NEW_IDENTITY): the deploy anchors the test dShare and the B20 test token, so the drills that
expect an acquirable token start at least 24 hours after the deploy. Every drill ends by clearing any anchor that
stopped holding (§6), so no drill leaves a hidden token that keeps its time. The dead-recorder drill uses the
GuardedVault example (`node evm/guard/scripts/deploy-testnet.mjs examples --account <deployer>`), so it runs after the
examples are deployed.

## 5. Stop

`sudo systemctl disable --now pos-guard-beat-1.timer pos-guard-beat-2.timer` stops the beats; the guard reads STALE 30 minutes later and stays
that way. The keys stay in `/etc/pos` until the owner deletes them.

## 6. Anchors that stopped holding

A stored anchor keeps its time while its token is hidden (Robinhood's factory maps
the id elsewhere, Dinari stops listing the dShare): if nobody clears it, the token can come back acquirable without
waiting `IDENTITY_COOLDOWN` again (docs/guard-registry.md, Known limits). `clearAnchor(token)` deletes such an anchor;
anyone may send it, and the guard accepts it only when the issuer's own read answers a definite "no" (an outage or too
little gas reverts `IssuerUnreadable`, a holding anchor `AnchorHolds`).

- **The alert.** stp-health's `posguard:anchors` ("Anchored token not listed", deployment/ALERTS.md), every 15
  minutes, inside the existing stp-health pass (no new timer or unit). It watches every token the guard's own
  `Anchored` logs name since its deployment block (read in 50 000-block ranges from publicnode, the public Base Sepolia
  node that serves such ranges), plus the tokens the record names (the test tokens, and `anchors_watched`). It
  simulates `clearAnchor` for each; a simulation that succeeds is an anchor to clear. The scan position is kept in
  `posguard-anchors.json` beside the alert state (the unit's StateDirectory, `/var/lib/stp-alerts`), at most 10 ranges
  and about 45 seconds per pass, after the beat is read: a guard far behind the head is caught up over several passes,
  reported as "not checked (catching up: block X of Y)" meanwhile, unless an anchor already found is not holding.
  The simulations are capped too: at most 20 tokens and about 15 seconds per pass. A longer watch list is simulated
  over several passes (a round, kept in the same file), reported as "not checked (N of M tokens left for the next
  pass)" until every token was simulated in the round, unless an anchor the round found is not holding (that is said
  at once, and stays named until the round ends). A round starts with the previous round's not-holding tokens; a token
  anchored during a round joins it; a token whose read fails (not a revert) moves to the back, so it never holds up
  the others.
  If the file cannot be written (the StateDirectory missing or not the unit's), the heartbeat says "scan position not
  saved" with the path: every pass then starts again from the last saved position, so fix the directory's owner.
  Until then a guard far behind never catches up, and with more than 20 watched tokens the round never completes.
  Deleting the file only makes the next passes scan again from the deployment block and start a new round. A wrong
  chain, no contract at the record's address, or no deployment block in the record alerts; a node that fails makes
  the pass "not checked" (listed in the heartbeat), not an alert.
- **The clear.** Any key with test ETH (the deployer's, for instance):
  `cast send <PosGuard> "clearAnchor(address)" <token> --account <keystore> --rpc-url https://sepolia.base.org`.
  The `AnchorCleared(issuer, token)` event records it; the alert clears on its next pass.
- **New tokens.** Any token anchored on the guard is seen through its `Anchored` log; `anchors_watched` is only for a
  token to watch before anyone anchors it.
