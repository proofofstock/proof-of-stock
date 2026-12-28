# Signed receipts: EAS offchain attestations (testnet)

`/verify?...&receipt=1` can return the receipt with an [EAS](https://attest.org) offchain attestation inside it,
signed by our own key (`evm/core/stocks/eas-attestation.mjs`, `apps/eas-signer.mjs`; the reader's side is
`docs/how-to/keep-a-receipt.md`). **Testnet only:** the one network is Base Sepolia (owner, 17.12: "yes, start with item 1, on testnet"). A mainnet key and network need a separate yes from the owner; nothing below makes one.

Signing is **off** unless the host does all of this. Off, every answer is exactly what it was.

## 1. The key

**It already exists, and it is pinned: do not make another.** The one testnet signing key, shared with signed verdicts
(`deployment/SIGNED-VERDICTS.md`), is `/etc/pos/eas-testnet.key` on the host, reaching stp-web as the credential
`pos-testnet-signer`. Its address, `0xc8257DFfCb079bdd91ffDE8002f6b88E11e776b8`, is the one published in
`EAS_ATTESTERS` (`evm/core/stocks/eas-attestation.mjs`), in `/.well-known/pos-eas-attesters.json` and in the receipt
how-to. A key with any other address is refused: the site logs `[eas] attestations off: key_not_published` and signs
nothing.

Check that the file is there and root-only, without reading it, and read its address only:

```sh
sudo stat -c '%U:%G %a %s' /etc/pos/eas-testnet.key        # root:root 600 and a size; never the content
sudo systemd-run --pipe --wait --quiet --collect -p User=pos -p WorkingDirectory=/opt/stp/current \
  -p ImportCredential=pos-testnet-signer /usr/bin/node scripts/verdict-key-address.mjs
```

The address printed must be the published one above.

- It is its own key: never the anchor key, never the settlement key, never a wallet. It holds no funds and signs
  nothing but statement and attestation digests (the EIP-712 prefix makes its signatures useless as transactions).
- It is never printed, pasted into a chat, sent to a model, written to git or put in an environment variable. Like the
  other keys, it is deliberately in no backup.

**Only on a new host with no key, or to replace a lost or revoked one,** make a new one, the same way as the anchor and
settlement keys (it prints only the address; ignore its line about funding, this key needs no gas):

```sh
sudo node /opt/stp/current/scripts/ops/anchor-keygen.mjs --file=/etc/pos/eas-testnet.key     # root:root 0600
```

A new key is a new address: it signs nothing until a release publishes it in `EAS_ATTESTERS` (and in the verdict key
set, `deployment/SIGNED-VERDICTS.md`), with the old one marked `revoked` or `retired` there (section 4).

## 2. Turn it on for stp-web

Host-only files, never in this repository:

```sh
sudo install -m 0600 -o root -g root /dev/null /etc/pos/eas.env
echo 'STP_EAS_ATTEST=base-sepolia' | sudo tee /etc/pos/eas.env >/dev/null
sudo install -d -m 0755 /etc/systemd/system/stp-web.service.d
# The key itself reaches stp-web as the credential pos-testnet-signer, shared with signed verdicts: the
# /etc/credstore link and the ImportCredential drop-in in deployment/SIGNED-VERDICTS.md. Do those once; nothing here
# adds a second way in for the key.
sudo tee /etc/systemd/system/stp-web.service.d/eas-testnet.conf >/dev/null <<'EOF'
[Service]
# The switch: STP_EAS_ATTEST=base-sepolia. No other value turns signing on. The key comes from pos-testnet-signer.conf.
EnvironmentFile=-/etc/pos/eas.env
EOF
sudo systemctl daemon-reload
```

The restart that a deploy makes picks them up; by hand: `sudo systemctl restart stp-web`. Then:

```sh
sudo journalctl -u stp-web -n 50 --no-pager | grep '\[eas\]'
#   [eas] attestations on: base-sepolia, attester 0x...
curl -s 'https://proofofstock.com/verify?chain=base&address=0xb20000000000000000000078ee7ce2fe4908108c&receipt=1' | jq '.attestation_status, .receipt.attestation.attester'
```

**Why the key is a credential and the switch an EnvironmentFile.** The switch is not secret, and goes the usual
way. The key goes by `ImportCredential=pos-testnet-signer`, the one testnet signer key that signed verdicts
use too (`deployment/SIGNED-VERDICTS.md` says why ImportCredential and not LoadCredential): an
environment value is copied into every child process and is readable in `/proc/<pid>/environ`; a credential is a file
only this unit sees. Both are read by systemd as root; neither file is ever `source`d, and `/etc/pos` stays
inaccessible to the unit itself.

**Off again:** `sudo rm /etc/pos/eas.env && sudo systemctl restart stp-web`. Receipts go out unsigned, as before.

## 3. The schema (once per network)

The schema is registered in EAS's SchemaRegistry so easscan can decode it. Its UID depends only on the schema, so
anyone may register it; the attester key must not, because it holds no funds. The script makes a throwaway gas key in
memory, prints only its address, waits for testnet ETH (a faucet, or a send from any testnet wallet), registers, and
forgets the key:

```sh
node /opt/stp/current/scripts/ops/eas-register-schema.mjs                     # dry run: the UID and whether it exists
node /opt/stp/current/scripts/ops/eas-register-schema.mjs --send --ephemeral  # register (testnet ETH only)
```

Base Sepolia: UID `0x1264952065c3bdf10b4ee7b0428ba25d1d46bbd154e9c68537e726063080013e`,
<https://base-sepolia.easscan.org/schema/view/0x1264952065c3bdf10b4ee7b0428ba25d1d46bbd154e9c68537e726063080013e>.

## 4. Revoking the key

On any suspicion: set its `status` to `revoked` in `EAS_ATTESTERS` and release (every statement it signed then fails
`scripts/attestation-check.mjs`, before or after the revocation), remove `/etc/pos/eas.env`, restart stp-web, and make
a new key only when there is a reason to sign again. The new address goes into `EAS_ATTESTERS` before the host gets it.

## What a mainnet launch would still need

From the owner, each a separate yes:

1. **A mainnet key**, made by the owner offline (the 17.12 paid-products answers: one new key for the signed products),
   and where it lives: a separate signer process holding it, taking structured requests only (recommended), or this
   in-process signer.
2. **The network:** Base mainnet's EAS (`0x4200000000000000000000000000000000000021`, its own version) added to
   `EAS_NETWORKS`, and the schema registered there, with real gas (a few cents).
3. **Revocation that does not wait for a release:** the key registry of the signed-verdict standard (a guardian Safe,
   a public delay for new keys, instant revocation), which a verifier reads beside `/.well-known/pos-eas-attesters.json`.
4. **The transparency record:** every signed digest into the daily anchored manifest, so a false statement from a
   taken host shows afterwards.
5. **An outside review** of the signer and the verifier. None has been done and none is promised.
6. **Whether it is free** with the receipt, as now, or the paid Stamp of the 17.12 answers.
