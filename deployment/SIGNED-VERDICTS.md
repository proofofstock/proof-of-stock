# Signed verdicts: the testnet signer on the host

What [docs/reference/signed-verdicts.md](../docs/reference/signed-verdicts.md) describes needs one secret on the host:
the testnet signer key. The same key signs the EAS offchain attestations of receipts (`deployment/EAS-ATTESTATIONS.md`,
from the EAS change); the two use different EIP-712 domains, so neither signature can be read as the other. This page
is how stp-web gets that key for verdicts, how signing is switched on and off, and how the key is replaced. It covers
the **test** stage only (owner, 17.12). A production key is a separate decision of the owner's and is not made here;
what it needs is at the end.

The rules, the same as for every secret on the host:

- The key exists in one root-only file under `/etc/pos`, linked from `/etc/credstore/pos-testnet-signer`. systemd
  hands it to stp-web as the credential `pos-testnet-signer` (`ImportCredential=`), which the process reads from
  `$CREDENTIALS_DIRECTORY`; stp-web itself cannot see `/etc/pos`. It is never in an environment, never read by a shell.
  **Never `source`, `cat` or print the key file, never put the key in git, a chat, a log or a ticket.**
- `ImportCredential=`, not `LoadCredential=`. On the host's systemd (255), a unit whose `LoadCredential=` file is
  missing does not start at all (exit 243): a renamed or deleted key file would take the whole site down at the next
  restart. A missing `ImportCredential=` is skipped, so a missing key only turns signing off (checked on the
  host, 17.12, with a probe unit). The credential comes from a host drop-in, not from `deployment/systemd/stp-web.service`.
- The key is not the anchor key, not the settlement key and not any key that holds funds. It signs statements and
  nothing else, so it never needs gas.
- Only its address is published: in `/.well-known/pos-verdict-keys.json`, which the server builds from the key it holds.

## The key file

One testnet key for both signers. If the EAS runbook has already made it, use that file and make nothing; otherwise
make it as that runbook says first. Below, `KEYFILE` is its path; check it is root-only without reading it:

```sh
KEYFILE=/etc/pos/eas-testnet.key
sudo stat -c '%U:%G %a %s' "$KEYFILE"
```

`root:root 600` and a size; never the content.

## Hand it to stp-web

```sh
sudo install -d -m 0700 /etc/credstore
sudo ln -sfn "$KEYFILE" /etc/credstore/pos-testnet-signer
sudo install -d -m 0755 /etc/systemd/system/stp-web.service.d
printf '[Service]\nImportCredential=pos-testnet-signer\n' | sudo tee /etc/systemd/system/stp-web.service.d/pos-testnet-signer.conf
sudo systemctl daemon-reload
```

Check that the credential arrives, by its size only (65: 64 hex digits and a newline):

```sh
sudo systemd-run --pipe --wait --quiet --collect -p User=nobody -p InaccessiblePaths=-/etc/pos \
  -p ImportCredential=pos-testnet-signer /bin/sh -c 'wc -c < "$CREDENTIALS_DIRECTORY/pos-testnet-signer"'
```

and the switch, off, with the time from which statements signed by this key count (the key file's `notBefore`):

```sh
printf 'STP_SIGNED_VERDICTS=0\nSTP_VERDICT_KEY_SINCE=%s\n' "$(date +%s)" | sudo tee /etc/pos/signed-verdicts.env
sudo chmod 0644 /etc/pos/signed-verdicts.env
```

Neither file holds a secret. Nothing changes until stp-web restarts.

## Read its address, and only its address

```sh
sudo systemd-run --pipe --wait --quiet --collect -p User=pos -p WorkingDirectory=/opt/stp/current \
  -p ImportCredential=pos-testnet-signer /usr/bin/node scripts/verdict-key-address.mjs
```

One line, the address (`0x` and 40 hex), or a fixed message that never quotes the content. It is the same address the
EAS attester list shows. Keep it in the owner's notes, outside the repository.

## Switch it on

```sh
sudo sed -i 's/^STP_SIGNED_VERDICTS=0$/STP_SIGNED_VERDICTS=1/' /etc/pos/signed-verdicts.env
sudo systemctl restart stp-web
sleep 3
curl -fsS https://proofofstock.com/.well-known/pos-verdict-keys.json
```

The key file shows `stage: "test"` and one key whose `keyId` is the address read above, `status: "active"`. Then one
signed answer, checked with the script anyone would use:

```sh
curl -fsS 'https://proofofstock.com/verify?chain=robinhood&address=<a listed Robinhood token>&signed=1' > /tmp/sv.json
node scripts/verdict-check.mjs /tmp/sv.json --expect-chain robinhood --allow-test-keys
rm /tmp/sv.json
```

Exit 5 with `valid (exit 5)` and "its action is check_before_buy": since 24.12 a listed `/verify` answer is `issuer_listed`,
which asks for check_before_buy and never allows a buy (an off-list one is 5 with `do_not_buy`). Exit 0 needs a signed
check_before_buy answer that allowed the buy (`buy_allowed`). Without `--allow-test-keys` the same statement is exit 3 (`test_stage`): every key served in
this release is a test key. A statement holds no secret, but keep the example in the owner's notes, not in git.

A Base listed answer is refused with `coverage_not_definite` while Dinari's list is unread: that is the rule, not a
fault.

## Switch it off

Signing off, key kept (every answer that does not ask for a signature is exactly what it was, one that asks is a 400
naming `signing_off`, and the key file answers 404):

```sh
sudo sed -i 's/^STP_SIGNED_VERDICTS=1$/STP_SIGNED_VERDICTS=0/' /etc/pos/signed-verdicts.env
sudo systemctl restart stp-web
```

## Replace the key

The key is shared with the EAS attestations: replace it as the EAS runbook says, keeping the same path (the
`/etc/credstore` link points at it), then set `STP_VERDICT_KEY_SINCE` in `/etc/pos/signed-verdicts.env` to the time of
the change (whole unix seconds: anything else turns signing off) and restart stp-web. If the file is moved, point the link
at the new path first; a link to nothing only turns signing off, it never stops the site. A test key is replaced, not rotated with
an overlap: statements live at most 300 seconds, so nothing valid is left behind after five minutes, and statements by
the old key stop verifying once the key file no longer lists it.

## What a production key would need

Not done, and not to be done without a separate yes from the owner:

1. The key made offline by the owner, and given to a **separate signing process** of its own user, not to the web
   process.
2. An outside review of the signing path and the verify script.
3. A key file with `stage: "production"` (a code change: the stage is fixed to `test` in this release), and a key
   history that keeps retired and revoked keys listed.
4. A revocation path the owner can use without the host (the key file mirrored, or a registry contract behind the
   owner's Safe).
