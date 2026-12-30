---
slug: issuer-listed-meaning
h1: "What \"issuer-listed\" does and does not mean"
title: "What \"issuer-listed\" does and does not mean · Proof of Stock"
description: "Issuer-listed ties a stock token's contract to its issuer. It does not say a buy is sound at your size. What the label covers and leaves open."
published: 2026-12-25
updated: 2026-12-29
requires: listed-asks-check-before-buy
---

On Proof of Stock, "issuer-listed" means a contract is in the set its issuer publishes (a list or, for Dinari, its own factory contract) and passes the chain checks we have for that issuer (we have none for Ondo), once any waiting period for a new address is over. It tells you whose token it is, not whether buying it now, at your size, is sound, so a listed token gets the action `check_before_buy`, never `buy_ok`.

## The issuer's list

The issuer is the firm that issues the token, not the company whose stock it tracks. Coinbase (on Base), Robinhood and Ondo (both on Robinhood Chain) each publish which contracts are theirs. Dinari publishes no list we can read without a key, so its set comes from its own factory contract on Base. A token is considered only when its full address, in lower case, is in that set; a similar symbol, name or address never counts. Where the lists are: [Which tokenized stocks are authorized by their issuer?](/guides/tokenized-stocks-authorized-by-issuer).

## How the chain backs a listing

A mistake or a compromised server could put a stranger's address on a list. So on Coinbase's and Robinhood's lists a record counts only when the chain backs it:

- **The issuer's factory created it.** Each of these issuers deploys its stock tokens from one factory contract (a contract that creates others), which logs every creation. We keep a copy of those logs, read from finalized blocks only (blocks the chain will no longer reorder), and a record counts only when that copy holds its creation.
- **On Base, three more checks.** A node of a second operator must confirm each creation. A listed address without Coinbase's fixed prefix (`0xb200000000000000000000…`) gets no verdict. The prefix alone proves nothing: a token nobody listed can carry it too, since anyone can create a token of Base's B20 standard. So we also ask a contract built into Base's node (a precompile), on nodes of two operators at one block, which address Coinbase's factory gives a token. When both say the factory did not create the listed address, the listing gets no verdict.
- **On Robinhood Chain, the factory's logs come from one node operator.** No second operator confirms them, and the answer says so (`rpc_sources: 1`). The creator check for a new listing (below) does ask two operators.

As of December 2026, Ondo's list is checked against no factory: for an Ondo token the label rests on the list alone. Dinari's set, read from its factory, is confirmed by a node of a second operator.

A record that fails a check, or is still waiting (next section), is **held**: no verdict, with a `reason` such as `factory_conflict`. An old list gives no verdict either: Coinbase's or Robinhood's after 15 minutes without a successful read, Ondo's after an hour, Dinari's after 24 hours, or sooner when a more frequent check for changes to it has not succeeded for an hour or finds one.

## A new listing waits

A bad entry needs time to be noticed and pulled, so every new address waits, even when the chain checks pass:

| `reason` | What it means |
|---|---|
| `newly_listed` | on the list less than 6 hours, or since an unknown time |
| `listing_burst` | one read added more new addresses than the cap (50 for Coinbase, 20 for each other issuer); all of them wait 24 hours |
| `chain_unconfirmed` | a new Coinbase or Robinhood address whose creation by the issuer two node operators have not both confirmed |

The last check adds what a factory log cannot show: who asked the factory. Nodes of two operators must each show a successful transaction, sent straight to the factory by the issuer's own deployer account (hard-coded by us), creating this address. A look-alike can copy the contract, not the sender of the creation. On Base the creation must be in a finalized block on each node. On Robinhood Chain the check reads the chain as it is now, which can still change, so it waits until the listing and its creation are an hour old.

Nobody releases a held listing by hand. The hold does nothing about a wrong entry that stays on a list: only the chain checks stand against that, and Ondo's tokens have none.

## What "issuer-listed" does not tell you

A passed check shows whose contract this is, as far as the checks go, and nothing about the trade:

- **Price against the reference.** A pool's price can drift from the issuer's published price, most of all outside the regular US session, when that price may stand at the last close.
- **Liquidity and your size.** A pool (the on-chain reserve you trade against) can be too thin for the amount, or drained within the past day. A quote for $50 says little about $5,000.
- **Transfer rules and pauses.** An issuer can pause a token or refuse a wallet under its on-chain rules.
- **Corporate actions.** A pending split changes what one token stands for.
- **Backing and rights.** The label does not say what stands behind the token, what rights it gives, how it is redeemed or whether you may hold it: those are the issuer's terms. "Issuer-listed" is our label, not a status a regulator or the issuer grants.

## Codes, actions and `check_before_buy`

Every answer about a token carries a `code` and an `action`, fixed strings an agent branches on. `check_before_buy` is also the name of the tool to call next.

On `/verify` and the MCP tool `verify_stock_tokens`, a listed token gets `issuer_listed` in the regular US session and `issuer_listed_off_hours` outside it or when the session is unknown, both with `check_before_buy`. The regular session is 09:30 to 16:00 New York time on NYSE trading days (to 13:00 on early-close days). Until December 2026 `issuer_listed` carried `buy_ok`; an agent that branches on the code, not the action, must change too.

| Answer | Code | Action |
|---|---|---|
| listed, `/verify` | `issuer_listed`, `issuer_listed_off_hours` | `check_before_buy` |
| held listing on `/verify`, or an outdated Coinbase or Robinhood list (HTTP 503) | `unavailable` | `ask_again_later` |
| a look-alike of a listed token; on no list we read | `imitates`; `not_listed` | `do_not_buy` |
| listed, but the latest list read failed | `list_stale` | `ask_again_later` |
| held listing over MCP; no definite verdict, as when Ondo's or Dinari's list is outdated | `cannot_tell` | `ask_again_later` |
| `check_before_buy`: allow | `buy_allowed` | `buy_ok` |
| `check_before_buy`: deny; unknown | `buy_denied`; `buy_unknown` | `do_not_buy`; `ask_again_later` |
| `check_before_buy`: unknown, and asking again is not enough | `buy_unverified` | `ask_human` |

`imitates` is a token on no list we read that copies a listed token's symbol or name, or the issuer's way of naming tokens. "Not listed" covers only four issuers on two chains; it never calls a token fake.

`buy_ok` comes only from `check_before_buy`, when its `decision` is `allow`. That tool checks identity first, then the trade at your size, rule by rule, with evidence: the first four questions of the section on what issuer-listed does not tell you (never backing or rights), plus the reference's age, a trading halt, price impact and a quote (with your wallet, a dry run: the swap simulated, not sent). A rule that could not be read normally makes the answer `unknown`. An `allow` can still rest on less than a full read: a quote with no dry run (no wallet given), the drained-pool check on the deepest pool only, or the halt and split rules left unread under `strict: false`. It then says `allow_basis: "partly_unverified"`, names the rules in `unverified_rules` and carries the same `buy_ok`, so read those fields. `allow` is not a recommendation.

- **On Base, the default answer is `unknown` at best as of December 2026.** Coinbase's token list carries no halt field and no pending split. Coinbase's separate [list of announced dividends and splits](https://api.coinbase.com/v1/tokenized-stocks/corporate-actions) does not give the new number of shares per token; our service shows what it announces and does not decide on it. So two rules have nothing to rest on, and Base's default policy (`strict`) does not let them pass: `buy_unverified`, `ask_human`, even while other rules wait for time. A person, not the agent, may choose the weaker check by setting `strict: false` in the policy sent with the call: it lets those two rules, and no others, pass unchecked. Robinhood Chain's default is not strict. No policy can turn off the identity rules.
- **A held listing still gets an answer about a buy.** `/verify` keeps answering `unavailable`, but `check_before_buy` denies a listing the chain contradicts; while the listing waits in its hold or the chain has not caught up, it is `unknown` (`buy_unknown`).
- **`check_before_buy` decides only Coinbase's and Robinhood's tokens.** An Ondo or Dinari token is `unknown` (`buy_unverified`, `ask_human`: asking again changes nothing) with `reason: "other_issuer"`.

## Signed verdicts (not live yet)

An answer can come with a signature (`signed=1`): a statement that at a named block a token got a named code and action, good for five minutes. As of December 2026 signing is switched off on proofofstock.com and the keys so far are test keys, which the verification script rejects unless told to accept them, so do not build a buying flow on them yet. A signature shows that we said it and nobody changed it, not that it is true; it is no certification, audit or advice. Among signed answers too, only a `check_before_buy` allow carries `buy_ok`: the script exits 0 only for that, and 5 for a valid `issuer_listed` statement.

## How to check it yourself

- One address: [/verify](/verify) with `?chain=…&address=0x…`, or the MCP tool `verify_stock_tokens`. Match both `issuer_listed` and `issuer_listed_off_hours`. Without trusting us, for Coinbase and Robinhood: compare the lower-cased address with the issuer's own list, and look up the creation transaction the answer names on a block explorer; it should go to the factory in the answer (Coinbase publishes its factory; Robinhood's we found on chain from its tokens).
- A purchase at your size: [Check before you buy](/docs/how-to/check-before-buy.md). Only `decision: "allow"` passes, and it is not a recommendation; read its `allow_basis`.
- The full rules: [Methodology](/docs/explanation/methodology.md). Why check a trade: [Why an agent checks before a trade](/guides/why-an-agent-checks-before-a-trade).

Issuer-listed answers "whose contract is this?", not "should I buy it?". Not investment advice.
