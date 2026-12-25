# Signed statements: the numbers of the closed enums

A signed statement (the Stamp, the exam certificate, later the bare signed verdict) is EIP-712 typed data. Each closed
enum travels in the signed bytes as a small integer, and the statement's JSON mirror carries the name. This page lists
every name and its number. The source is `evm/core/stocks/signed-enums.mjs`, and `apps/signed-enums.test.mjs` holds
this page equal to it.

**The numbers are append-only.** A number is never renumbered and never reused. A retired value keeps its number
reserved. A verifier that meets a name or a number it does not know treats the statement as invalid, never as "other".

**Nothing here is free text.** Every value is ours and closed, so no enum field of a signed statement can carry
anything a token's creator writes; the statement format (`evm/core/stocks/statement.mjs`, when it lands) keeps the
rest of the statement to the same rule.

<a id="VERDICT_NUM"></a>
## Verdict (`uint8`)

What was said about the token. `listed`, `not_listed` and `impostor` are definite, and a statement may carry one only
with definite coverage: it names every issuer list of its chain (Coinbase and Dinari on Base, Ondo and Robinhood on
Robinhood Chain), each read fresh. A statement that read only some of them carries `unknown`, whatever it found: a
token of the issuer it did not read would otherwise read as `not_listed`. `coverageComplete` in the module checks the
first half.

| name | number |
|---|---|
| `listed` | 1 |
| `not_listed` | 2 |
| `impostor` | 3 |
| `unknown` | 4 |

<a id="SIGNED_ACTION_NUM"></a>
## Action (`uint8`)

What a buyer may do. `no_verdict` is never read as `allow`.

| name | number |
|---|---|
| `allow` | 1 |
| `deny` | 2 |
| `no_verdict` | 3 |

<a id="COVERAGE_NUM"></a>
## Coverage (`uint8`)

| name | number |
|---|---|
| `definite` | 1 |
| `none` | 2 |

<a id="SESSION_NUM"></a>
## US equity session of a reading (`uint8`)

| name | number |
|---|---|
| `pre` | 1 |
| `regular` | 2 |
| `post` | 3 |
| `closed` | 4 |
| `unknown` | 5 |

<a id="ISSUER_NUM"></a>
## Issuer (in the signed bytes as `bytes32`, its id right-padded ASCII)

On Base (8453) a statement may name `coinbase` and `dinari`; on Robinhood Chain (4663), `ondo` and `robinhood`
(the module's `CHAIN_ISSUERS` holds them in this order, so a line copied as it is is valid). Its lists are sorted by
id, each once. The sort key is the id itself, compared byte by byte as ASCII (so `ondo` comes
before `robinhood`); the numbers in the table below are never a sort key.

Rule R1 (a definite verdict needs definite coverage) and the other rules of a whole statement will be enforced by
`evm/core/stocks/statement.mjs`, in the signer and the verifier alike, when it lands; this module holds the tables,
the pairs (R4 to R6), the issuers (R9) and whether a statement's lists are complete.

| name | number |
|---|---|
| `coinbase` | 1 |
| `robinhood` | 2 |
| `ondo` | 3 |
| `dinari` | 4 |

<a id="CODE_NUM"></a>
## Code (`uint16`)

The reason, with the same names and meanings as the [answer codes](./tools.md#answer-codes).

| name | number |
|---|---|
| `issuer_listed` | 1 |
| `issuer_listed_off_hours` | 2 |
| `list_stale` | 3 |
| `imitates` | 4 |
| `not_listed` | 5 |
| `cannot_tell` | 6 |
| `name_match` | 7 |
| `buy_allowed` | 8 |
| `buy_denied` | 9 |
| `buy_unknown` | 10 |
| `buy_unverified` | 11 |
| `simulation_only` | 12 |
| `bad_arguments` | 13 |
| `not_found` | 14 |
| `refused` | 15 |
| `rate_limited` | 16 |
| `unavailable` | 17 |
| `payment_unknown` | 18 |
| `pass_no_credits` | 19 |
| `payment_required` | 20 |
| `simulation_timeout` | 21 |

<a id="CODE_RULES"></a>
## Which codes are signed, and with what

Only a decision about a token is signed. A search (`name_match`), a simulation (`simulation_only`) and every error are
never signed. The signer refuses any other combination, and the verifier rejects it:
- `allow` only with `listed`;
- `unknown` only with `no_verdict`, or with `deny` from a code none of whose denials rests on the issuer lists (a
  pause, a policy rule or a price read from the chain). This is a property of the code, so the verifier can check it.
  `buy_denied` also carries "not listed" and "impostor" denials, which rest on the lists, so it is never signed with
  `unknown`: a deny under stale lists stays an unsigned answer. No code carries the exception today; a denial that
  never rests on the lists would take a new, appended code.

| code | verdicts | actions | may deny without the lists |
|---|---|---|---|
| `issuer_listed` | listed | allow | no |
| `issuer_listed_off_hours` | listed | allow | no |
| `list_stale` | unknown | no_verdict | no |
| `imitates` | impostor | deny | no |
| `not_listed` | not_listed | deny | no |
| `cannot_tell` | unknown | no_verdict | no |
| `buy_allowed` | listed | allow | no |
| `buy_denied` | listed, not_listed, impostor | deny | no |
| `buy_unknown` | listed, unknown | no_verdict | no |
| `buy_unverified` | listed, unknown | no_verdict | no |

The signed action here is about the token's identity: `allow` says the contract is the issuer's. It is not the answer's
`action` for the agent: `issuer_listed` and `issuer_listed_off_hours` sign `allow` and ask the agent for
`check_before_buy`, because the issuer's list says nothing about price, size or liquidity. Only `buy_allowed` is
`buy_ok` ([answer codes](tools.md#answer-codes)).

A signature proves we said it, not that it is true.
