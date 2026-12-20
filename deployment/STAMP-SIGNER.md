# The Stamp signer: the key and the unit

The paid Stamp is a statement Proof of Stock signs (`evm/core/stocks/statement.mjs`). One process holds the key and
signs only structured requests that obey every rule (`scripts/stocks/stamp-signer.mjs`,
`deployment/systemd/stp-signer.service`). The site asks it over a Unix socket and never sees the key.

Everything below is the owner's to run, on the host. The key is made there and never leaves it: it is never printed,
pasted into a chat, sent to a model or written to git. Only its address leaves, and the address is public by nature.

## 1. Make the key (one command)

```sh
sudo node /opt/stp/current/scripts/ops/anchor-keygen.mjs --file=/etc/pos/stamp.key
```

- **The tool:** the same one that made the anchor key. It uses the operating system's random generator, refuses to
  overwrite a file that exists, and prints only the address.
- **The private key:** `/etc/pos/stamp.key`, owned by `root:root`, mode `0600`. The command sets the mode itself.
  Nothing but systemd reads it, as root, through `LoadCredential`.
- **The public key:** the address it prints. It needs no funds; send it nothing.

To see the address again later:

```sh
sudo node /opt/stp/current/scripts/ops/anchor-keygen.mjs --file=/etc/pos/stamp.key --address
```

## 2. Publish the address

The address goes into `evm/core/stocks/pos-verdict-keys.json`, which the site serves at
`/.well-known/pos-verdict-keys.json`. That file is how anyone checks a Stamp, so it changes only by a reviewed PR:

```json
{ "version": 1, "issuedAt": "<now, ISO>",
  "keys": [ { "keyId": "<the address, lower case>", "status": "active", "notBefore": "<now, ISO>", "notAfter": null, "revokedAt": null } ] }
```

Give the address to whoever builds the Stamp. It is safe to paste anywhere. The key is not.

## 3. Make the signer's user, and let the site reach it

```sh
sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin stp-signer
sudo usermod -aG stp-signer pos
```

The socket is `/run/stp-signer/signer.sock`, mode `0660`, in a directory of mode `0750`. Only `stp-signer` and the
members of its group can connect, and `pos` is the only member. The site's own process still cannot read the key: the
key reaches the signer only.

What that boundary is, plainly: `pos` is the user of every site-side unit, not only the web server, so anything that
runs as `pos` can ask for Stamps. The signer cannot tell a true verdict from a false one; it checks only that a request
is well formed, issued now and keeps rules R1 to R10. A process running as `pos` that is taken over can therefore get
any rule-keeping Stamp signed, at most 120 a minute, and every one is in the signer's log with its digest and time. The
key itself stays out of reach, and the site hands out only a Stamp that verifies against the published key set.

## 4. Install and start the unit

```sh
sudo cp /opt/stp/current/deployment/systemd/stp-signer.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now stp-signer.service
sudo systemctl restart stp-web.service   # so pos picks up its new group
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
   (`key_revoked`). A Stamp kept as a record stays good only when its digest was anchored before the revocation.
2. Stop the unit, move the old file aside, and make a new key (step 1). Add the new address as a second, active key.
3. Start the unit again.

A key is rotated once a year in the same way, with the old one marked `retired` and `notAfter` set, instead of revoked.
