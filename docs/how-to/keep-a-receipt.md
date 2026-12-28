# Keep a receipt of a check

If your wallet, exchange or agent shows a user a warning about a token (or lets a buy through), you may later have to
show why. A receipt is the record of one check, made so that it can be checked again months later, after the issuer's
list has changed and without trusting us.

## Get one

```bash
curl -s 'https://proofofstock.com/verify?chain=base&address=0xb20000000000000000000078ee7ce2fe4908108c&receipt=1' | jq .receipt > receipt.json
```

The receipt holds:

- `verdict` (`listed`, `impostor` or `not_listed`), the address and the chain, and when it was issued;
- `rule`: the rule the verdict follows, in words, and the version of the service that applied it;
- `list`: the issuer list it was decided against, named by the SHA-256 of its sorted addresses, and
  `addresses_url`, that exact list frozen (it is kept in the history archive, so the URL keeps answering);
- `issuer_factory`: whether the issuer's own token factory created the contract, from the chain;
- `sha256`: the SHA-256 of all the above, over the JSON with its keys sorted.

## Check one, now or later

```bash
node scripts/receipt-check.mjs receipt.json
```

From [the repository](https://github.com/proofofstock/proof-of-stock); Node 20 or newer. Run `npm ci` first: the script checks
Stamp signatures with `@noble/hashes` and `@noble/curves` (through `evm/core/stocks/stamp-eip712.mjs`), and imports
them for a plain receipt too. It checks:

1. **where the list is served from:** a receipt that names a list anywhere but this site fails here, before anything
   is fetched. Without that check the whole exercise is circular: anyone could write a receipt saying `listed`, serve
   a list that hashes to what it claims, rehash the receipt, and watch every other check go green on their own bytes;
2. the receipt's own hash: an edited receipt fails here;
3. its fields: the address, the chain and the verdict must be well-formed and agree with each other (a verdict of
   `impostor` with `listed: true` fails here, before anything is fetched or printed);
4. the list's chain: this site names the chain of every frozen list it serves (the `x-pos-chain` header), and a Base
   receipt over a Robinhood list fails here;
5. the frozen list's hash against the one the receipt names: a different list fails here;
6. the verdict again, from that list: a receipt rehashed after its verdict was changed fails here.

What the list can show is whether the address was on it. A verdict of `impostor` says more: that the token's symbol
or name copied a listed one. That part is our finding at the time of the check, and the script says so rather than
claiming to have derived it again.

Our daily [anchors](verify-an-anchor.md) put the archive's files in Bitcoin's timeline, so the frozen lists can also be
shown to have existed on their day. What makes a receipt checkable is its hashes; a signature, where there is one, is
in the sections below.

## A Stamp: the signed receipt

A Stamp is the paid, signed form: the same free receipt, plus an EIP-712 statement Proof of Stock signs about the token
at that moment (the format is in [signed enums](../reference/signed-enums.md)). The same script checks it:

```bash
node scripts/receipt-check.mjs stamp.json --expect-token 0x… --expect-chain base
```

- `--current` (the default) asks "can I act on this now?": a Stamp expires five minutes after it is issued.
- `--record` asks "did Proof of Stock say this, then?": it never expires. If the key that signed it has been revoked
  since, this script does not prove it (`revoked_unanchored`, exit 1): proof against an anchor made before the
  revocation is in the library, not yet in this script.
- The key set is read from `https://proofofstock.com/.well-known/pos-verdict-keys.json`, never from a URL in the file.
  `--keys <file>` uses one you chose; `--offline` uses the copy in the repository and skips fetching the frozen list.

Exit codes, the same for a receipt and a Stamp: **0** valid, **1** invalid, **2** expired (`--current` only, everything
else valid), **3** not signed by a key we publish (another key, or changed after signing), **4** could not check (a usage error, or a key set or list that
could not be reached). A signature proves we said it, not that it is true.

## An EAS attestation on the free receipt (testnet)

Separately from a Stamp, where signing is on (today on the **Base Sepolia testnet only**), the free receipt also carries
`attestation`: an [EAS](https://attest.org) offchain attestation of what it says, signed by Proof of Stock. It proves **we said it**, at
that time, and that nobody changed it since. It does **not** prove that it is true: a wrong issuer list is signed as
faithfully as a right one, and the hash checks above are still what tie the verdict to the list.

How the two fit together:

- the attestation is left out of the receipt's `sha256`, so a receipt with it, without it, or issued before it existed
  hashes the same;
- the attestation's signed data carries that `sha256` (`receiptHash`), so the signature covers the whole receipt;
- it also carries, as plain fields: the token's chain and address, the verdict, the block, the issuer, the list's
  SHA-256 and when it was read, the SHA-256 of the rule text, the service version and the hash of the fixed notice
  ("Signed by Proof of Stock: what we answered, not a certification, audit or advice. Verify the token address.");
- it is valid for the receipt's own five minutes (`valid_until`), and only while the issuer list it was read from is
  at most 15 minutes old: a statement made from a list 14 minutes old is past it a minute later. A "not listed" or
  "impostor" rests on every issuer list read on the chain (Coinbase's and Dinari's on Base, Robinhood's and Ondo's on
  Robinhood Chain), so its receipt names each in `lists_read`, with when it was read, and the oldest of them counts. As
  a record of what we said it never expires.

Only a definite answer is signed: listed, not listed or impostor, from a fresh list of that chain's own issuers, at a
block we read, and only when the answer's `coverage_verdict` is `definite`: while another issuer's list on the chain
could not be read, an address on no list read is "cannot tell", and is not signed. Anything else goes out unsigned, and the answer says why in `attestation_refused`. No address but the
token's is in it: the attestation names no recipient, so it never carries who asked.

The key that signs, the schema and the EAS contract:

| | |
|---|---|
| attester | `0xc8257DFfCb079bdd91ffDE8002f6b88E11e776b8` (Base Sepolia, testnet only) |
| schema UID | `0x1264952065c3bdf10b4ee7b0428ba25d1d46bbd154e9c68537e726063080013e` ([on easscan](https://base-sepolia.easscan.org/schema/view/0x1264952065c3bdf10b4ee7b0428ba25d1d46bbd154e9c68537e726063080013e)) |
| schema | `uint256 tokenChainId, address token, uint8 verdict, uint64 blockNumber, bytes32 issuer, bytes32 listHash, uint64 listReadAt, bytes32 ruleHash, bytes32 engine, bytes32 receiptHash, bytes32 noticeHash` |
| EAS | `0x4200000000000000000000000000000000000021` on Base Sepolia (chain 84532), version `1.4.1-beta.3` |

The same, as JSON: [`/.well-known/pos-eas-attesters.json`](https://proofofstock.com/.well-known/pos-eas-attesters.json).

### Check the signature offline

```bash
jq .receipt answer.json > receipt.json                               # the receipt alone: only it is signed
node scripts/attestation-check.mjs receipt.json                      # did Proof of Stock say this?
node scripts/attestation-check.mjs receipt.json --current \
  --expect-token 0xb20000000000000000000078ee7ce2fe4908108c --expect-chain base   # can I act on it now?
```

From [the repository](https://github.com/proofofstock/proof-of-stock), after `npm ci` (it uses the two pinned
libraries the signer uses). Give it the receipt, not the whole answer: everything beside the receipt (`listed`,
`action`, ...) is unsigned, so a whole answer is refused (exit 4) rather than read as checked. Nothing is fetched. It checks EAS's format and domain (Base Sepolia, the EAS contract and
its version), the UID, the signature (one form only: low s), that the signer is our published key and not revoked,
the schema, the notice, that no recipient is named, the validity window, that the verdict is definite and the list
fresh and the chain's own, that the receipt beside it is the one signed, and what you expect with `--expect-token` and
`--expect-chain`. Always pass both before acting: a valid statement about another token is the likeliest misuse.

| exit | meaning |
|---|---|
| 0 | valid |
| 1 | invalid: changed, malformed, a broken rule, a revoked key, or not what you expected |
| 2 | expired: everything else valid, past its window or its list now older than 15 minutes (with `--current` only) |
| 3 | signed by a key that is not ours |
| 4 | could not check: no file, not a regular JSON file under 256 KiB, a whole answer or an attestation alone instead of the receipt, a bad argument, or this machine's clock unusable |

### Check it with EAS's own tools

The attestation is in EAS's own format, so EAS's tools check it too:

- open `receipt.attestation.easscan_url` in a browser: base-sepolia.easscan.org decodes it from the link itself and
  shows the signer, the schema and every field;
- or with the EAS SDK: `new Offchain({ address: '0x4200000000000000000000000000000000000021', version: '1.4.1-beta.3',
  chainId: 84532n }, 2).verifyOffchainAttestationSignature(attester, attestation.sig)`.

EAS checks the signature and the signer. Our script checks that, and also the rules above, which EAS does not know.

### What it does not prove

- That the answer is true. It proves which list we read and what we said about it.
- Anything after `valid_until`: ask again before acting.
- Anything on mainnet: today's attestations are signed for a testnet. A mainnet key is a
  separate decision, not yet taken; if there is one, it will be named here with its own address.
