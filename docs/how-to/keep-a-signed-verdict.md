# Keep a signed verdict

When your agent buys a tokenized stock on our answer, it may later have to show what it was told. A
[receipt](keep-a-receipt.md) lets anyone re-derive a verdict from the frozen issuer list. A **signed verdict** adds
proof of who said it: a statement signed by Proof of Stock's published key (a test-stage key while signing is on, see below), over the verdict, the token, the block, the
issuer lists read and the time, that a contract can check too.

**A signature proves we said it, not that it is true.** It is not a certification, an audit or advice, and it never
replaces checking the token again right before you sign a transaction.

**While signing is on, the key is a test key** (the key file then says `"stage": "test"`). The format and the checks are the real ones; the
key carries no standing beyond showing them work, so the check below trusts it only with `--allow-test-keys`. When the
key file at `https://proofofstock.com/.well-known/pos-verdict-keys.json` answers 404, the server does not sign at all,
and asking it to is a 400 (MCP: -32602) that names `signing_off`, before any payment: never an answer that only looks
like the one you asked for.

## Ask for one

Add `signed=1`. Optionally add `nonce`, 32 fresh random bytes of your own (`0x` and 64 lower-case hex): it is carried
inside the signature as `requestNonce`, so you can show the statement was made for your request. It is published inside
the statement, so never put a key or a secret there. A `nonce` without `signed=1` is a 400.

```bash
curl -s 'https://proofofstock.com/api/check_before_buy?chain=robinhood&token=0x…&usd=500&signed=1&nonce=0x…' > answer.json
```

Keep the check_before_buy answer for a buy: it is the one that can allow it (`buy_allowed`, `buy_ok`). The same works on
`/verify` (`?chain=…&address=…&signed=1`, and a batch with `addresses=`: each result carries its own), on
`POST /api/check_before_buy` with `"signed": true` in the body, and on the MCP tools `verify_stock_tokens` and
`check_before_buy` with the argument `signed: true`. A signed `/verify` answer about a listed token records whose
contract it is (`issuer_listed`, `check_before_buy`); it is never a go-ahead to buy. It costs nothing extra: the
rate and the paid pass rules are the same as without it.

The answer is the usual answer with one more field:

```json
"signed_verdict": {
  "statement": { "pos_verdict": 1, "domain": { … }, "message": { … }, "signature": "0x…" },
  "typed_data": { "domain": { … }, "types": { … }, "primaryType": "Verdict", "message": { … } },
  "digest": "0x…",
  "keys_url": "https://proofofstock.com/.well-known/pos-verdict-keys.json",
  "key_cache_max_s": 600,
  "stage": "test"
}
```

**Decide by `code` and `action`.** Both are in the statement. The answer's sentences and lists around it are not: the
words of `human_question` and the steps in `next`, with their order and waits, are advice without a signature, and so
are `summary` and `unchecked_detail`. A change to any of them on the way leaves the statement valid. So take the code
and the action from the statement you checked, and let no unsigned text turn them into a buy.

Keep `statement`: it is the thing that verifies. `typed_data` is the same statement in the form a wallet or an EIP-712
library takes, and `digest` is what was signed.

Not every answer can be signed honestly. Then `signed_verdict` is `null` and `signed_verdict_refused` says why, from a
closed list. The common one is `coverage_not_definite`: the answer is definite only if every issuer list the chain needs
was read fresh, and on Base that includes Dinari's list; when it was not read lately, a `listed` or `not_listed` is not
signed. An answer with no verdict (`cannot_tell`) is signed as `unknown`. `no_block` means no block was read for the
token. The full list is in [the reference](../reference/signed-verdicts.md#the-rules).

## Check one

```bash
node scripts/verdict-check.mjs answer.json --expect-token 0x… --expect-chain robinhood --expect-nonce 0x… --expect-buy-ok --allow-test-keys
```

From [the repository](https://github.com/proofofstock/proof-of-stock); Node 20 or newer. Always pass
`--expect-token` and `--expect-chain`: a valid statement about another token, or about the same address on the other
chain, must not pass for the one you are buying. Exit 0 means valid and `buy_ok`, and only a check_before_buy answer
that allowed the buy (`buy_allowed`) carries it. A valid statement that does not allow a buy ("on the issuer's list,
run check_before_buy", "impostor, do not buy", "ask your human") is exit 5, never 0: a `/verify` answer's
`issuer_listed` included. With `--expect-buy-ok` it is exit 1 instead. Pass
`--expect-nonce` with the nonce you sent. A flag left without its value (an unset shell variable) is exit 4.

| exit | meaning |
|---|---|
| 0 | valid, and its action is `buy_ok`: code `buy_allowed`, from check_before_buy |
| 1 | invalid (changed, malformed, a rule broken, a revoked key, not what you expected) |
| 2 | expired, everything else valid: it was true of what we said, but it is older than 5 minutes |
| 3 | signed by a key that is not in the key file, or a test key without `--allow-test-keys` |
| 4 | could not check (a bad argument, a file or the key file unreadable or not a key file) |
| 5 | valid, but its action is not `buy_ok`: what we said, soundly signed, and it does not allow a buy (`issuer_listed` too: the list alone is not a go-ahead) |

Anything but 0 is no go-ahead to buy; 5 is a verdict, and it says do not buy (or ask). For an old statement, `--now <unix seconds>` checks it as of its own time: that tells you
it was valid then.

Then check `blockHash` against `blockNumber` on a node of your own: a block that was reorganised out leaves the
statement validly signed, and what to make of that is yours.

## Check one in a contract

The EIP-712 digest and the checks a contract makes are in
[the reference](../reference/signed-verdicts.md#in-a-contract), with an example library and its test. A contract
passes the key it trusts and the token it is about to take, and still makes its own live checks.
