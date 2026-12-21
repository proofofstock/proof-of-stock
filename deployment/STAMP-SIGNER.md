# The Stamp signer: the key and the unit

The paid Stamp is a statement Proof of Stock signs (`evm/core/stocks/statement.mjs`). One process holds the key and
signs only structured requests that obey every rule (`scripts/stocks/stamp-signer.mjs`,
`deployment/systemd/stp-signer.service`). The site asks it over a Unix socket and never sees the key.

## Not installable yet

**Not installable yet. The signer may be installed only after stp-web runs under its own user, a separate change. That change will carry the install steps and its own check.**

Why: the signer cannot tell a true verdict from a false one, and today stp-web and the collectors all run as `pos`. A
process can signal or trace another of its own user, so a collector that is taken over could act through stp-web and
get a "listed, allow" Stamp signed for a fake token (outside review of #695, 21.12). Giving stp-web a user of its own is
the owner's call.

No host ran the earlier runbook; if one ever did, uninstall the signer (disable and remove its unit) and take `pos` out of its group (`gpasswd -d pos stp-signer`) before anything else.

## Design reference: the install steps

Steps 1 to 4 are a design reference for that change, not instructions to run now. Their commands are plain text on
purpose. When they are run, it is the owner who runs them, on the host. The key is made there and never leaves it: it
is never printed, pasted into a chat, sent to a model or written to git. Only its address leaves, and the address is
public by nature.

### 1. Make the key (one command)

```text
sudo node /opt/stp/current/scripts/ops/anchor-keygen.mjs --file=/etc/pos/stamp.key
```

- **The tool:** the same one that made the anchor key. It uses the operating system's random generator, refuses to
  overwrite a file that exists, and prints only the address.
- **The private key:** `/etc/pos/stamp.key`, owned by `root:root`, mode `0600`. The command sets the mode itself.
  Nothing but systemd reads it, as root, through `LoadCredential`.
- **The public key:** the address it prints. It needs no funds; send it nothing.

To see the address again later:

```text
sudo node /opt/stp/current/scripts/ops/anchor-keygen.mjs --file=/etc/pos/stamp.key --address
```

### 2. Publish the address

The address goes into `evm/core/stocks/pos-verdict-keys.json`, which the site serves at
`/.well-known/pos-verdict-keys.json`. That file is how anyone checks a Stamp, so it changes only by a reviewed PR:

```json
{ "version": 1, "issuedAt": "<now, ISO>",
  "keys": [ { "keyId": "<the address, lower case>", "status": "active", "notBefore": "<now, ISO>", "notAfter": null, "revokedAt": null } ] }
```

Give the address to whoever builds the Stamp. It is safe to paste anywhere. The key is not.

### 3. Make the signer's user, and let the site reach it

```text
sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin stp-signer
sudo install -d -m 0755 /etc/systemd/system/stp-web.service.d
printf '[Service]\nSupplementaryGroups=stp-signer\n' | sudo tee /etc/systemd/system/stp-web.service.d/stp-signer.conf
sudo systemctl daemon-reload
```

**Never `usermod -aG stp-signer pos`.** `pos` is the user of every site-side unit (the collectors that parse RPC
answers among them), so a group given to the user reaches all of them. The drop-in gives the group to the processes of
one unit, stp-web, the only one that asks for Stamps; the other `pos` units cannot open the socket (outside review,
18.12). The group comes from a host drop-in, not from `deployment/systemd/stp-web.service`, so a host without the
signer still starts the site. stp-web picks it up at its next restart; until then Stamps answer `unavailable`.

The socket is `/run/stp-signer/signer.sock`, mode `0660`, in a directory of mode `0750`. Only `stp-signer` and the
processes of stp-web can connect. The site's own process still cannot read the key: the key reaches the signer only.

What is left of that boundary, plainly: the signer cannot tell a true verdict from a false one; it checks only that a
request is well formed, issued now and keeps rules R1 to R10. If stp-web itself is taken over, it can get any
rule-keeping Stamp signed, at most 120 a minute, and every one is in the signer's log with its digest and time. Such a
Stamp still has to name the hash of a receipt for the same token, and `receipt-check` refuses one whose verdict differs
from the receipt's; a taken stp-web could forge the receipt too, which the frozen list then refutes when it is checked.
The key itself stays out of reach, and the site hands out only a Stamp that verifies against the published key set.

A known limit, also plainly: stp-web and the collectors run as the same user, `pos`. A collector that is taken over can
therefore signal or trace stp-web's process (kill it, or attach to it where the kernel allows a process to trace another
of the same user) and use stp-web's access to the socket that way. The group keeps a collector from opening the socket
itself; it does not separate it from stp-web. The fix is a user of its own for stp-web, a separate change.

### 4. Install and start the unit

```text
sudo cp /opt/stp/current/deployment/systemd/stp-signer.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now stp-signer.service
sudo systemctl restart stp-web.service   # so stp-web picks up the drop-in's group
journalctl -u stp-signer -n 5             # "listening, key 0x…": the address from step 1, never the key
```

## What it does and does not do

- It signs a Stamp only when the request is the structured one (`{ v: 1, kind: 'stamp', chainId, message }`), every
  rule R1 to R10 holds, the statement is issued now (within 30 seconds of its clock), and fewer than 120 were signed in
  the last minute. It never signs a digest it is handed.
- Before it answers, it appends the statement's digest to `/var/lib/stp-signer/log/<day>.jsonl`, with the key and the
  issue time, and syncs it to disk. A statement the log does not hold is never handed out.
- It has no network: Unix sockets only, in a private network namespace.

## If the key is lost or suspected

1. Mark it `revoked` with `revokedAt` in `pos-verdict-keys.json` and deploy. From then on, current Stamps by it fail
   (`key_revoked`). A Stamp kept as a record stays good only when its digest was anchored before the revocation. The
   library checks that (`verifyStatement` with `anchoredBefore`), but `scripts/receipt-check.mjs --record` does not read
   an anchor yet: for now every Stamp by a revoked key fails `--record` (`revoked_unanchored`, exit 1), honest ones
   included. It never passes one on its signature alone.
2. Stop the unit, move the old file aside, and make a new key (step 1). Add the new address as a second, active key.
3. Start the unit again.

A key is rotated once a year in the same way, with the old one marked `retired` and `notAfter` set, instead of revoked.
