# Signed verdicts

A **signed verdict** is a short statement, signed by a Proof of Stock key, that on a named chain, at a named block, a
named token got a named verdict against named issuer lists, under a named policy and engine, valid until a named time.

- **A signature proves we said it, and that nobody changed it. It does not prove it is true.**
- It is never a certification, an audit or advice. Every statement carries a fixed notice saying so, inside the signed
  bytes, and a statement without that exact notice is invalid.
- It is a portable record of an off-chain answer. It never replaces the live read: check the token again before you
  sign a transaction, as [Re-check before you sign](../how-to/re-check-before-signing.md) says.

**Stage: test.** Signing is off unless the server turns it on, and while it is on, the key that signs is a test key:
the key file at [`/.well-known/pos-verdict-keys.json`](https://proofofstock.com/.well-known/pos-verdict-keys.json)
then says `"stage": "test"`. It shows the format working end to end and carries no standing beyond that, so a verifier trusts a
test-stage key file only when told to (`--allow-test-keys`; otherwise exit 3, `test_stage`). A production key will be
announced in this page and in the key file. When the key file answers 404, this server does not sign, and a request that asks for a signature is refused with a 400 (MCP: -32602)
whose `signed_verdict_refused` (or message) is `signing_off`, before any payment.

How to ask for one, keep it and check it: [Keep a signed verdict](../how-to/keep-a-signed-verdict.md).

## Encoding

[EIP-712](https://eips.ethereum.org/EIPS/eip-712) typed data, secp256k1, a 65-byte signature `r ‖ s ‖ v` over the
digest

```
keccak256(0x19 0x01 ‖ domainSeparator ‖ hashStruct(Verdict))
```

with **low s only** (s ≤ n/2) and v 27 or 28. A high-s signature is invalid, so no valid signature has a malleable twin.

EIP-712 rather than signed JSON because a contract can check it with `ecrecover` at a small fixed cost, because each
field has exactly one encoding (no JSON number rounding), because the domain stops a statement for one chain from being
read on another, and because a wallet can show the fields. The JSON form travels beside it as a mirror: a verifier
re-encodes the mirror to EIP-712 and checks the signature over that. The mirror alone is never trusted.

### Domain

```
EIP712Domain(string name, string version, uint256 chainId)
  name    = "Proof of Stock verdict"
  version = "1"
  chainId = the chain of the TOKEN: Base 8453, Robinhood Chain 4663
```

No `verifyingContract`: a statement is not bound to one consumer. The chainId is the token's chain, so a contract on
that chain verifies with its own `block.chainid`, and a statement replayed on the other chain fails its signature.

### Types

```
Verdict(uint8 verdict,uint16 code,uint8 action,address token,uint64 blockNumber,bytes32 blockHash,ListRead[] lists,bool listStale,uint8 coverageVerdict,bytes32 policyHash,bytes32 engine,uint64 issuedAt,uint64 expiresAt,address keyId,bytes32 requestNonce,string notice)
ListRead(bytes32 issuer,bytes32 listHash,uint64 readAt,bool stale)
```

| Field | Meaning |
|---|---|
| `verdict` | what the lists said about the token (table below) |
| `code` | the answer's decision code, the same closed list as the [answer codes](tools.md#answer-codes) |
| `action` | what a buyer may do: always the code's own action |
| `token` | the token's address |
| `blockNumber`, `blockHash` | the block the chain facts were read at, and its hash from a node not run by the issuer where one answers. Check it on a node of your own: a block reorganised out leaves the statement validly signed, and the decision is yours |
| `lists` | every issuer list the chain's verdict rests on, sorted by issuer id: `issuer` (right-padded ASCII), `listHash` (SHA-256 of the list's sorted lower-case addresses, the same as `list_proof.addresses_sha256`), `readAt` (when that copy was last confirmed: its read, or for Dinari its last change check), `stale` (the list's last read failed, or it is past its freshness) |
| `listStale` | true when any list is stale |
| `coverageVerdict` | `definite` or `none` (table below) |
| `policyHash` | keccak256 of the policy in its canonical form ([below](#policy-hash)); zero for none (a `/verify` answer) |
| `engine` | the commit of the release that answered, left-aligned; zero for a build that names none |
| `issuedAt`, `expiresAt` | unix seconds; `expiresAt − issuedAt` at most 300 |
| `keyId` | the signing key's address: must equal the address the signature recovers |
| `requestNonce` | the caller's own 32 bytes if it sent `nonce`, else zero |
| `notice` | exactly the notice below |

An agent that asked for a signature decides by the signed `code` and `action`. `human_question` and `next` of a
check_before_buy answer are advice without a signature: neither the question's words nor the order of the steps is in the
statement.

No name, symbol, label, URL or reason text is ever signed: the only strings are the notice and the issuer ids, both
from closed sets. A token's creator cannot put one byte of their own text into a statement.

### The notice

```
Signed by Proof of Stock: what we answered, not a certification, audit or advice. Verify the token address.
```

Compared byte for byte. A change of wording is a new domain `version`.

## The JSON mirror

```json
{
  "pos_verdict": 1,
  "domain": { "name": "Proof of Stock verdict", "version": "1", "chainId": 4663 },
  "message": {
    "verdict": "listed", "code": "buy_allowed", "action": "buy_ok",
    "token": "0x…", "blockNumber": "…", "blockHash": "0x…",
    "lists": [{ "issuer": "ondo", "listHash": "0x…", "readAt": "…", "stale": false },
              { "issuer": "robinhood", "listHash": "0x…", "readAt": "…", "stale": false }],
    "listStale": false, "coverageVerdict": "definite",
    "policyHash": "0x…", "engine": "0x…", "issuedAt": "…", "expiresAt": "…",
    "keyId": "0x…", "requestNonce": "0x00…",
    "notice": "Signed by Proof of Stock: what we answered, not a certification, audit or advice. Verify the token address."
  },
  "signature": "0x…"
}
```

- This one is a check_before_buy answer that allowed a buy: `buy_allowed` is the only code that carries `buy_ok`. A
  `/verify` answer about a listed token is `issuer_listed` with `check_before_buy` and a zero `policyHash`: the issuer's
  list says whose contract it is, not that the trade is fine, so it allows no buy (exit 5 below). Until 24.12.2026
  `issuer_listed` carried `buy_ok`; a statement signed that way no longer verifies (`R6_code`).
- In `message`, integers are decimal strings, never JSON numbers; hex is lower case with `0x`; enums are by name.
  `domain.chainId` is the one JSON number, as EIP-712 wallets and libraries give it.
- An unknown name is invalid, never "other". An extra field anywhere is invalid; a missing field is invalid.

## Closed enums

The numbers are **append-only**: a value is never renumbered or reused, and a retired value stays reserved.

| verdict | # | meaning |
|---|---|---|
| `listed` | 1 | on a list read (and, where the chain lock applies, created by the issuer's factory) |
| `not_listed` | 2 | on none of the lists read |
| `impostor` | 3 | not listed, and copies a listed token |
| `unknown` | 4 | no verdict could be given |

| coverageVerdict | # | meaning |
|---|---|---|
| `definite` | 1 | every list the chain needs was read, fresh, within its own bound |
| `none` | 2 | anything less |

| action | # |
|---|---|
| `buy_ok` | 1 |
| `do_not_buy` | 2 |
| `ask_again_later` | 3 |
| `do_not_pay_again` | 4 |
| `buy_pass` | 5 |
| `fix_arguments` | 6 |
| `check_before_buy` | 7 |
| `ask_human` | 8 |

| code | # | verdicts it may carry |
|---|---|---|
| `issuer_listed` | 1 | listed |
| `issuer_listed_off_hours` | 2 | listed |
| `list_stale` | 3 | unknown |
| `imitates` | 4 | impostor |
| `not_listed` | 5 | not_listed |
| `cannot_tell` | 6 | unknown |
| `buy_allowed` | 7 | listed |
| `buy_denied` | 8 | listed, not_listed, impostor |
| `buy_unknown` | 9 | listed, unknown |
| `buy_unverified` | 10 | listed, unknown |

`name_match` and `simulation_only` are never signed: a search's name match and a bare simulation decide nothing about
one token. Error codes are never signed.

The lists each chain needs, and how old each may be for a definite verdict (each list's own freshness bound):

| chain | lists | max age |
|---|---|---|
| Base | `coinbase`, `dinari` | coinbase 900 s, dinari 3600 s |
| Robinhood Chain | `ondo`, `robinhood` | ondo 3600 s, robinhood 900 s |

## The rules

Every rule is enforced twice: **the signer refuses to sign** a statement that breaks it, and **the verifier rejects** a
signed statement that breaks it, so a signer bug or a stolen key cannot make a valid statement that breaks a rule.

| # | Rule |
|---|---|
| R1 | No definite verdict (`listed`, `not_listed`, `impostor`) without `coverageVerdict = definite`, `listStale = false`, no list stale, and every list read within its max age before `issuedAt`. Otherwise the verdict is `unknown`, or nothing is signed |
| R2 | `coverageVerdict = definite` needs every list the chain needs, present and not stale |
| R3 | `listStale` is the OR of the lists' `stale` |
| R4 | `buy_ok` only with `listed` |
| R5 | `unknown` never with `buy_ok` or `do_not_buy` |
| R6 | the action is the code's own, and the verdict one the code may carry |
| R7 | `0 < expiresAt − issuedAt ≤ 300` |
| R8 | `keyId` is the address the signature recovers, the signature is low-s, and `notice` is the notice |
| R9 | `lists` sorted by issuer id, no duplicates, ids from the chain's own set |
| R10 | `token`, `blockHash`, `keyId` not zero; `blockNumber > 0`; no list read after `issuedAt + 30` |

Constants: `MAX_TTL_S = 300`, `MAX_SKEW_S = 30`, `MAX_KEYSET_CACHE_S = 600`.

When an answer cannot be signed honestly, it carries `signed_verdict: null` and `signed_verdict_refused` with one of:
`coverage_not_definite` (a definite answer whose lists are not all read fresh: on Base, Dinari's list unread),
`no_block` (no block read for the token, or its hash could not be read; today every look-alike, whose code is not
read), `code_not_signed`, `malformed`, or the rule that would break (`R1_definite_without_coverage` …
`R10_values`, `notice`, `key_mismatch`). A request that asks while the server does not sign is not answered at all:
it is a 400 with `signed_verdict_refused: "signing_off"` (MCP: -32602 naming `signing_off`). `signed` takes `1`
(POST and MCP: `true`), and `nonce` only with it; anything else is a 400 (MCP: -32602) before any charge.

## Verification

```bash
node scripts/verdict-check.mjs answer.json --expect-token 0x… --expect-chain base --expect-nonce 0x… --expect-buy-ok --allow-test-keys
```

From [the repository](https://github.com/proofofstock/proof-of-stock); Node 20 or newer. It takes the statement, a
`signed_verdict` object or a whole answer that carries one. The key file is pinned to
`https://proofofstock.com/.well-known/pos-verdict-keys.json` unless `--keys` names another; a key URL inside a statement
is never used. `--now <unix>` checks as of another time. A flag whose value is missing (an unset shell variable) is
exit 4, never "no expectation".

- Exit 0 is only ever a valid statement with `action = buy_ok`, which only `buy_allowed` carries. A valid statement with
  any other action, `issuer_listed` included, is exit 5, so
  a script that buys on exit 0 fails closed with no flag. `--expect-buy-ok` turns that 5 into 1 (`expect_buy_ok`).
- `--expect-nonce`: the nonce you sent; a statement made for another request, or with none, is invalid
  (`expect_nonce`).
- `--allow-test-keys`: trust a key file whose `stage` is `test`. Every key served today is one.

| exit | meaning |
|---|---|
| 0 | valid: signature, key, every rule, not expired, and `action = buy_ok` |
| 1 | invalid: malformed, an unknown enum, an extra or missing field, a bad or high-s signature, a wrong notice, a rule broken, a revoked key, issued more than 30 s in the future, or `--expect-*` not matched |
| 2 | expired: everything else valid, and now > `expiresAt` + 30 |
| 3 | unknown key: well formed, and the signature recovers an address that is not in the key file, or the key file is `stage: "test"` and `--allow-test-keys` was not given (`test_stage`) |
| 4 | could not check: a missing or bad argument, the file or the key file could not be read, a key file that is not one, or anything else that went wrong |
| 5 | valid, not a buy: everything as for 0, but the action is not `buy_ok` (`do_not_buy`, `ask_again_later`, `ask_human` and the rest) |

The checks run in a fixed order so a worse fault is never hidden by a milder one: the shape, the signer, the key known
(else 3), the key revoked or out of its window, the notice and every rule, the clock and the expectations, expiry, and
the action last. An invalid statement is 1 even when it has also expired; an expired one is 2 whatever its action. The
library's `verifyVerdict` (and the golden vectors' expected exit) say 0 for any valid statement; the action is read by
the command, and by a contract's `allowsBuy`.

`--expect-token` and `--expect-chain` exist because the likeliest misuse is a valid statement about token A shown while
buying token B. Always pass both.

### The key file

```json
{ "version": 1, "stage": "test",
  "keys": [{ "keyId": "0x…", "status": "active", "notBefore": "…", "notAfter": null, "revokedAt": null }],
  "issuedAt": "…" }
```

`status` is `active`, `retired` or `revoked`, and nothing else: a key file with any other status (a typo included)
is not a key file. Only `active` and `retired` keys sign anything valid. `stage` is `test` or `production`. Times
are unix seconds as decimal strings. A **revoked** key makes every
statement it signed invalid, before or after the revocation (we cannot know when a key was taken, and an honest
statement has expired within 300 s anyway). A **retired** key's statements are valid only if issued by its
`notAfter`. Cache the file for at most 600 s.

### In a contract

[`evm/guard/src/examples/VerdictVerifier.sol`](https://github.com/proofofstock/proof-of-stock/blob/main/evm/guard/src/examples/VerdictVerifier.sol)
is an example library, **not audited and not deployed**: it rebuilds the digest from the typed fields, refuses a high-s
signature and any v but 27 or 28, recovers the signer with `ecrecover`, and `allowsBuy` checks the key the caller trusts
(never the zero address), the token, the request nonce the caller expects (never zero), the notice, a listed verdict
with definite coverage, `buy_ok` and at least one list read, none stale, and the time window.

**One statement, one request.** The EIP-712 domain has no `verifyingContract`: one signer serves every consumer on a
chain. What binds a statement to one consumer is the nonce: the consumer asks for the statement with
`consumerNonce(address(this), buyer, counter)` as the request's `nonce` and passes the same value as `expectedNonce`,
so a statement made for another contract, another buyer or another request is refused. Within its 300 s window a
statement stays valid; a consumer that acts once per statement marks its digest spent and moves its counter on.
`blockNumber` and `blockHash` are what the signer read and are not checked against the chain by the library. Its tests sign a statement that breaks each of these with the published test key
and see it refused. Its test recovers the
same signer from the same digest as the JavaScript signer, on the committed golden vectors.

The digest a contract computes, in Solidity:

```solidity
bytes32 DOMAIN_TYPEHASH = keccak256("EIP712Domain(string name,string version,uint256 chainId)");
bytes32 domainSeparator = keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256("Proof of Stock verdict"), keccak256("1"), block.chainid));
// hashStruct(ListRead) = keccak256(abi.encode(LIST_TYPEHASH, issuer, listHash, readAt, stale))
// lists = keccak256(abi.encodePacked(hashStruct(lists[0]), hashStruct(lists[1]), …))
// hashStruct(Verdict) = keccak256(abi.encode(VERDICT_TYPEHASH, verdict, code, action, token, blockNumber, blockHash,
//                                            lists, listStale, coverageVerdict, policyHash, engine, issuedAt, expiresAt,
//                                            keyId, requestNonce, keccak256(bytes(notice))))
bytes32 digest = keccak256(abi.encodePacked(hex"1901", domainSeparator, hashStruct(Verdict)));
```

A contract still makes its own live checks. A signed verdict is a record of what we answered off chain.

### Golden vectors

[`evm/core/stocks/verdict-vectors.json`](https://github.com/proofofstock/proof-of-stock/blob/main/evm/core/stocks/verdict-vectors.json):
for each case the statement, the domain separator, `hashStruct`, the digest, the signer and the expected exit. They are
signed by a **published test-only key** (`keccak256` of the seed in the file). The server refuses to sign with it or
serve it, and a verifier trusts it only with `--allow-test-keys`.

## Policy hash

`policyHash = keccak256` of the policy in its canonical form: keys sorted at every level, numbers as their shortest
decimal string (`0.02`, `100`, `1e-7`), booleans and `null` as JSON, absent fields left out, UTF-8 JSON with no
whitespace. `check_before_buy` signs the hash of the policy it applied (`policy` in its answer), never the policy
itself, so a statement shown on chain does not publish a buyer's limits; `/verify` signs zero. A verifier that knows
the policy it sent checks it with `expectPolicyHash`.

## Known limits

1. A signature proves we said it, not that it is true.
2. A statement is about a token, not a permit for one buyer: without a nonce it can be shown again unchanged, by
   anyone, until it expires (at most 300 s). It names no wallet and no amount. Send `nonce` and check it
   (`--expect-nonce`) if you need one made for your own request; a contract that acts on a statement should bind it to
   its own request the same way.
3. A verifier's clock and key cache bound what it can catch (30 s skew, 600 s cache).
4. A wrong issuer list is signed as faithfully as a right one: the statement names the list hash we decided against.
5. If our host is taken, it can sign false statements within the rules (it cannot sign a definite verdict with a list it
   declares stale, but it can declare a list fresh falsely). The key file is served by the same host, so a revocation
   reaches a verifier only once the host is ours again, or through a copy of the key file the verifier pinned itself.
   The test key is held by the web process itself; a separate signing process and a key file reachable without our host
   are conditions of a production key.
6. Not a certification, an audit or advice.
7. While signing is on, the key is a test key.
8. A look-alike is not signed today: its code is not read, so its answer names no block (`no_block`). Its answer
   still says it is not the issuer's token.
9. The key file lists the current key only. A statement by a replaced test key stops verifying against it; keep the
   key file with the statement if you need to check it later (`--keys <file>`).
10. Checking needs the script and Node; there is no endpoint that checks a statement for you, by design: a check we
    answered would ask you to trust us twice.

More on what we defend against and what we do not: [the threat model](../explanation/threat-model.md#signed-verdicts).
