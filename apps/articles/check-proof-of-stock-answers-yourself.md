---
slug: check-proof-of-stock-answers-yourself
h1: "Don't trust us: how to check a Proof of Stock answer yourself"
title: "Don't trust us: how to check a Proof of Stock answer yourself · Proof of Stock"
description: "What you can recompute without Proof of Stock: the issuer's list hash, who created the contract, a proxy token's code. And what still needs trust."
published: 2026-12-25
updated: 2026-12-30
---

Much of a "listed" answer can be recomputed without our server: the digest of the issuer's own list (for Coinbase and Robinhood), the contract that created a Coinbase token, and the code behind a proxy token. The rest needs trust, above all in our choice of sources; a receipt check uses our site and our script, and the one signature today is made with a testnet key.

Proof of Stock checks whether a token address really is a stock issuer's. An agent that buys because one server said "listed" is one bad server away from a bad buy, ours included. The examples use NVDAc, Coinbase's NVIDIA token on Base, at `0xb20000000000000000000078ee7ce2fe4908108c`. Last run on 24 December 2026 against proofofstock.com.

**What "listed" means, and what it does not.** For Coinbase and Robinhood tokens, an address is listed only when it is on the issuer's published list and the chain shows the issuer's own factory created it. A record on the list that the chain does not back gets no verdict at all, never "listed"; a new listing is held the same way for its first 6 hours, so that a foreign address slipped into a list can be noticed. Listed is not advice. It says nothing about the token's backing, its price, its liquidity, or whether you may hold it.

Get one answer, with a receipt:

```bash
# needs curl, jq, git, npm and Node 20 or newer; /verify needs no key
curl -s 'https://proofofstock.com/verify?chain=base&address=0xb20000000000000000000078ee7ce2fe4908108c&receipt=1' > answer.json
jq -r .list_proof.addresses_sha256 answer.json
```

## 1. Rehash the issuer's own list

`list_proof.addresses_sha256` is the SHA-256 of the issuer's addresses: lower case (`0x` kept), sorted as text, duplicates kept, each followed by a newline. You can compute it from the issuer, not from us.

Coinbase's list held 569 addresses on 24 December 2026, in two pages of its API, so the answer gives no one-line command for it (`reproduce_unavailable` says why). Save this as `rehash.mjs` and run `node rehash.mjs 0xb200…108c` with the full address:

```js
import { createHash } from 'node:crypto'
const want = (process.argv[2] ?? '').toLowerCase()
const base = 'https://api.coinbase.com/v1/tokenized-stocks?page_size=500'
let url = base, out = []
while (url) {
  const j = await (await fetch(url)).json()
  out.push(...j.tokens.map((t) => t.contract_address.toLowerCase()))
  url = j.next_page_token ? base + '&page_token=' + encodeURIComponent(j.next_page_token) : null
}
out.sort()
console.log('addresses:', out.length, 'on the list:', out.includes(want))
console.log('sha256:', createHash('sha256').update(out.map((a) => a + '\n').join('')).digest('hex'))
```

Our run printed `on the list: true` and the answer's digest. Equal digest and address found: our answer agrees with the issuer's list as it is now. A different digest means the list changed, you did not fetch all of it, or our answer is wrong: do not act on the answer, and tell us.

| Issuer | Chain | What you can redo |
|---|---|---|
| Coinbase | Base | the whole list, from its API (the script above) |
| Robinhood | Robinhood Chain | the whole list: `list_proof.reproduce` is a ready command (read it before running); it matched over 216 addresses |
| Dinari | Base | one token at a time, with `isTokenDShare(address)` on its factory `0xbce6410a175a1c9b1a25d38d7e1a900f8393bc4d` |
| Ondo | Robinhood Chain | no ready command: find the address in the CSV linked from [Ondo's page](https://docs.ondo.finance/addresses.md), or in our frozen copy |

Once an issuer changes its list, the old one cannot be fetched from the issuer. `list_proof.addresses_url` is our frozen copy of the list as we read it.

## 2. Ask the chain which contract created the token

Someone could get into an issuer's systems and add an address, so "listed" also needs the chain.

Every Coinbase stock token on Base is a B20 token, Base's native token standard ([specification](https://docs.base.org/specifications/b20)). A B20 token's address is fixed by three inputs: a variant (0 for an asset), the contract that created it, and a salt (a number the creator picks). Base runs a B20 factory precompile (a contract built into the chain) at `0xb20f…0000` that computes the address from those inputs. One factory contract, `0x4ba3e29e254f25e94e61c4c9d67b37027331534d`, created every Coinbase token we call listed. The chain does not say whose factory it is; Coinbase does: its API at `https://api.coinbase.com/v1/tokenized-stocks/chains` names this address as `token_factory_address` for Base. So this catches an address slipped into the list alone, not a taken-over factory. The answer's `base_precompile` names the salt (1 for NVDAc).

Two calls on any Base node, better your own:

```bash
curl -s https://mainnet.base.org -H 'content-type: application/json' -d '[
 {"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"to":"0xb20f000000000000000000000000000000000000","data":"0x8c30260f00000000000000000000000000000000000000000000000000000000000000000000000000000000000000004ba3e29e254f25e94e61c4c9d67b37027331534d0000000000000000000000000000000000000000000000000000000000000001"},"latest"]},
 {"jsonrpc":"2.0","id":2,"method":"eth_call","params":[{"to":"0xb20f000000000000000000000000000000000000","data":"0x6a45ba98000000000000000000000000b20000000000000000000078ee7ce2fe4908108c"},"latest"]}
]'
```

Call 1 computes `getB20Address(0, factory, 1)`. It returned `0x000000000000000000000000b20000000000000000000078ee7ce2fe4908108c`: the NVDAc address. Only that factory can create a token at that address. Call 2 is `isB20Initialized(token)`. It returned `…0001`: a token exists there.

This proves who created the contract, not who issues the stock. Anyone can create a B20 token, so call 2 alone is true for a look-alike too.

`issuer_factory` names the creation transaction and log index: open it on a block explorer.

## 3. Compare a proxy token's code with your own node

Between our answer and the moment you sign your transaction, a token behind a proxy (a contract that runs another contract's code) can be upgraded. A listed answer carries `code_fingerprint`: the Keccak-256 of the code at the address and, for a proxy, its slot, beacon, implementation and that code's hash. It holds until `valid_until`, at most five minutes after the answer.

Before you sign, read the same from your own node in one batch (`eth_getCode`, `eth_getStorageAt`, and a beacon's `implementation()`), hash the code bytes, and compare. Any difference: do not sign. The batch and comparison code are in [Re-check before you sign](/docs/how-to/re-check-before-signing.md).

This matters for proxies such as Robinhood's NVDA, a beacon proxy. A Coinbase B20 token has a one-byte marker at its address, so NVDAc's fingerprint is the hash of that byte and binds almost nothing: for B20 tokens, step 2 is the check. With `code_fingerprint: null`, treat the code as unchecked.

## 4. Check a receipt against the frozen list

The receipt in `answer.json` records one check, to be re-run after the list has changed. It names the rule, the list's digest and the frozen copy's URL; its `sha256` hashes its other fields, all but the `attestation`. The hash is not a signature: anyone can recompute it. Today the attestation is our signature over that hash, made with a testnet key.

```bash
git clone https://github.com/proofofstock/proof-of-stock && cd proof-of-stock && npm ci --ignore-scripts
jq .receipt ../answer.json > receipt.json
node scripts/receipt-check.mjs receipt.json; echo $?
```

The script is ours too. It refuses a list served from anywhere but our site, checks the receipt's hash and fields, the frozen list's digest, and derives the verdict again from that list. A receipt does not expire, but it is not a permission to buy now. Exit codes: 0 valid, 1 invalid, 4 could not check, including when our site cannot be reached; 2 and 3 apply only to the signed form; it never returns 5.

Break it:

```bash
jq '.verdict = "impostor"' receipt.json > bad.json
node scripts/receipt-check.mjs bad.json; echo $?
```

The receipt as issued exits 0. The edited one prints `FAIL receipt hash` and exits 1. The signature has its own script, `node scripts/attestation-check.mjs receipt.json`: it exited 0 on ours.

## 5. Signed verdicts and the exit codes of the verification CLI

**Status on 24 December 2026: the signed verdict (`signed=1`) is off.** The verdict key file (separate from the receipt's attester) answers 404, and `signed=1` gets a 400, `signing_off`. When signing is on, the key is a test key; fetch `answer.json` with `&signed=1`. Today the command below exits 4.

**A signature proves we said it. It does not prove it is true.** It protects an answer after it leaves us, not against a bad server: the test key is held by the web process that answers.

```bash
node scripts/verdict-check.mjs answer.json --expect-token 0xb20000000000000000000078ee7ce2fe4908108c --expect-chain base --allow-test-keys
```

| Exit | Meaning |
|---|---|
| 0 | valid, and the action is `buy_ok` |
| 1 | invalid: bad signature, a rule broken, a revoked key, an expectation not met |
| 2 | expired |
| 3 | unknown key, or a test key without `--allow-test-keys` |
| 4 | could not check |
| 5 | valid, but its action does not allow a buy |

`buy_ok` means the answer's checks passed, not that the stock is worth buying. "Do not buy" exits 5, so a script that acts only on 0 stops. Always pass `--expect-token` and `--expect-chain`: the likeliest misuse is a valid statement about token A shown while buying token B.

## What you still have to trust

- **What is signed today.** Only the receipt's attestation, with a Base Sepolia testnet key. Steps 1 to 4 do not rest on it.
- **Which sources we read.** We choose the four lists above, the nodes, and the pinned factories and salts. A token from another issuer gets "not listed", which means only "on none of the lists we read". A wrong issuer list is repeated faithfully, with a matching hash.
- **What cannot be repeated.** The rest of an issuer's record as it was served (symbol, name, multiplier, pause), a ready check of Ondo's list, a factory's `created: false`, and a look-alike finding: look-alike rules added after 30 December 2026 will not be published.
- **No bond.** Nothing is staked behind an answer. If we are wrong, the cost to us is our record, not money.
- **No on-chain guard yet.** The guard contract is testnet only and protects nothing.
- **No outside audit.** The [security page](/security) lists what has been tested and what has not.

Two things limit the damage. The [guard library](/docs/how-to/check-before-listing.md), `@proofofstock/guard`, runs in your agent and reads the issuer's list itself beside our answer: our answer alone can refuse a buy, never make one. And once a day a manifest of the day's record files is timestamped into Bitcoin through OpenTimestamps: 44 days so far, since 10 November 2026. A later rewrite of an anchored file would show; a wrong answer is anchored too, and your receipt is not among those files.

## How to check it yourself

- One address: `https://proofofstock.com/verify?chain=base&address=0x…&receipt=1`, then steps 1 to 4 (step 5 waits for signing).
- Every field and its limits: [How to reproduce an answer](/docs/explanation/methodology.md#reproduce).
- A receipt months later: [Keep a receipt](/docs/how-to/keep-a-receipt.md).
- A past day: [Check that our data existed on a given day](/docs/how-to/verify-an-anchor.md).

If a check disagrees with our answer, do not act on the answer, and write to hello@proofofstock.com.
