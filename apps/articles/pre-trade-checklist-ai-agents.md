---
slug: pre-trade-checklist-ai-agents
h1: "A pre-trade checklist for AI trading agents (tokenized stocks)"
title: "A pre-trade checklist for AI trading agents (tokenized stocks) · Proof of Stock"
description: "Nine checks an AI agent should run before it buys a tokenized stock, each mapped to a Proof of Stock field, with a policy block to paste."
published: 2026-12-25
updated: 2026-12-29
requires: listed-asks-check-before-buy
---

Last verified: 24 December 2026.

Before an AI agent buys a tokenized stock (a token that an issuer says is backed by a share), it should confirm nine things: identity, market state, the price gap, what its size gets, transfer rules, corporate actions and halts, pool health, a re-check before signing, and a kept receipt. Below: each check, how Proof of Stock (this site) answers it for buys of Coinbase's tokens on Base and Robinhood's on Robinhood Chain (as of 24 December 2026, never `allow` on Base by default), and a policy block to paste.

Background: [Why an agent checks before a trade](/guides/why-an-agent-checks-before-a-trade) and [Who needs a pre-trade check](/guides/who-needs-a-pre-trade-check).

## How to read the list

One call covers checks 1 to 6 and the drain rule of check 7. The MCP (Model Context Protocol) tool `check_before_buy`, also `/api/check_before_buy`, takes chain, ticker or contract address, and dollar amount. A ticker resolves only against the issuer's list, so it cannot show that the token your swap buys is a look-alike: pass that token's address. The answer is `allow`, `deny` or `unknown`, with each rule's value, limit and evidence. `unchecked` lists rules with no verdict. No transaction is signed or sent.

Branch on fields, not words: `decision`, `code`, `action` and, on an allow, `allow_basis`. Only `check_before_buy` allows a purchase: code `buy_allowed`, action `buy_ok`. The others are `buy_denied` (`do_not_buy`), `buy_unknown` (`ask_again_later`) and `buy_unverified` (`ask_human`). `next` lists the steps, with `after_s` seconds to wait. The identity tool `verify_stock_tokens` never allows a buy.

**Coverage and limits.** Another issuer's token (Dinari on Base, Ondo on Robinhood Chain) is answered `unknown`: not checked here, not that the token is unsafe. On Robinhood Chain `allow` is possible, but only with your `wallet` in the call (check 5).

## The checklist

### 1. Identity: the issuer's list and its factory

**Why.** Anyone can deploy a token with a company's name and symbol. On 24 December 2026 the Base list on the [Impostor Report](/impostors) held 1,277 look-alikes, 296 of them first seen in the past 7 days.

**How.** `issuer_listed` and `not_lookalike` are always enforced. An address counts as listed only when it is on the issuer's own published list ([where those lists are](/guides/tokenized-stocks-authorized-by-issuer)) and the chain confirms it: the issuer's factory (its token-creating contract) made it, read from finalized blocks. A look-alike is denied and never quoted, and `use_instead` names the listed contract. An address new on the issuer's list is `unknown` (`newly_listed`) for at least six hours.

### 2. Market state

**Why.** Outside the regular US session (9:30 to 16:00 New York) the reference price (the issuer's own price) usually stands at the last close, while pools (on-chain trading venues) keep trading.

**How.** The answer's `market` block gives the session and `reference_frozen_since`. A reference that is older than 30 minutes in the session, or an hour outside it, is stale: the gap is then not judged at any size, and `max_premium` is `unknown` (`reference_held`). Before that, against a reference frozen since the close, a gap past your limit is `unknown` (`reference_frozen`), and `deny` past a cap of three times your limit or 10%, whichever is larger.

### 3. Reference price against pool price (the price gap)

**Why.** An agent that sees only the pool's price can overpay.

**How.** `max_premium` (default 0.03, 3% either way) compares the effective price of your size with the reference. In the session, past it on a fresh reference is `deny`. `max_reference_age_s` (default 3600) is a separate rule on the reference's age. Past the default it is `unknown` (`reference_held`); past a value you set yourself it fails, and the answer is `deny`.

### 4. Liquidity and price impact at your size

**Why.** A quote for $10 says little about $10,000 in a thin pool.

**How.** `min_liquidity_usd` (default 50000) checks the deepest pool's recorded depth, from a reading at most 30 minutes old. `max_price_impact` (default 0.02) holds the live quote's price against the pool's mid price. `simulated_buy`, always enforced, needs a quote whose immediate sale back returns at least 90% of the input, and fails (`sell_back_low`) below that. With your public `wallet` (POST or MCP, never in a URL), the buy and the sale are also dry-run (simulated, never sent) for that wallet, which needs no funds. `require_dry_run: true` (default false) means no allow without that dry run.

### 5. Transfer rules and pauses

**Why.** An issuer can pause a token or refuse a wallet (on Base through B20, the token standard of Coinbase's stock tokens).

**How.** `transfers_allow_buyer` is always enforced. A token paused on chain is denied with no quote. With a `wallet`, the issuer's receiver policy (who may receive the token) is asked about that wallet, and a refused wallet gets `wallet_not_allowed_by_issuer`. Without one, a Base token passes only if its rules are open to all. On Robinhood Chain the token's own `paused()` is read, and the rule passes only when that wallet's dry run succeeds; without a wallet it stays `unknown` and the next step is `pass_wallet`.

### 6. Corporate actions and trading halts

**Why.** A corporate action such as a split can change how many shares one token stands for (its share multiplier). While one is pending, comparing prices can mislead.

**How.** For `multiplier_not_pending` and `trading_not_halted` on Base, Coinbase's token list carries no pending-multiplier or halt field ([tools reference](/docs/reference/tools.md)), so both say `basis: "not_reported"`. A dividend or split on Coinbase's separate list of corporate actions is shown in the evidence of `multiplier_not_pending` (`corporate_actions`), without the new multiplier, which that list does not give, and it does not change the answer. `strict`, on by default on Base and off on Robinhood Chain, makes such a rule `unknown`; without it the rule passes unread. Once the issuer's list and record were read and no rule fails, the answer is `unknown` / `buy_unverified`, also while other rules are unknown for now; if they were not read, it is `buy_unknown`. A human may choose `policy: {strict: false}`, the weaker check. Its allow says `allow_basis: "partly_unverified"` and names those rules in `unverified_rules`, as does an allow without a wallet. Only `allow_basis: "checked"` means every rule the policy left on rested on a read.

### 7. Drained pools

**Why.** A pool that lost half its depth today may not take your order at the quoted price.

**How.** `pool_not_drained_24h` (on by default) fails if the quoted or deepest pool lost at least half its depth within an hour (`drop`), was drained (`drained`) or disappeared (`gone`) in the last 24 hours. A fall not yet confirmed, or an untracked pool, leaves it `unknown`. Frozen or disagreeing pools are not rules of `check_before_buy`; the token's passport (`get_stock_passport`, a second call) notes them as `pool_frozen` and `pools_disagree`. Treat a frozen pool as no buy.

### 8. Re-check right before signing

**Why.** Between the answer and the signature, the issuer can delist the token, or its proxy can be pointed at new code.

**How.** Every answer carries `valid_until` and `code_fingerprint`. `valid_until` is at most five minutes ahead; for `check_before_buy` it is also cut to the quote's life, about 15 seconds. The fingerprint hashes the token's code and, for a proxy (a contract running another's code), what it points to. Read the same values from your own node, or an RPC provider you trust, with the RPC batch in [Re-check before you sign](/docs/how-to/re-check-before-signing.md). If anything differs, do not sign. A `null` fingerprint, or `proxy: "unknown"`, means the answer is not bound to the code the token runs, yet it can still say `buy_allowed`; treat that as no buy. Set the swap's minimum received, for example to `quote.min_received`.

### 9. Keep a receipt

**Why.** Someone may later ask why the agent bought or refused.

**How.** Store the whole `check_before_buy` answer, with the transaction hash if there is one. For identity only, `https://proofofstock.com/verify?chain=base&address=0x…&receipt=1` returns a receipt anyone can re-derive from the frozen list ([Keep a receipt](/docs/how-to/keep-a-receipt.md)). Signed verdicts (`signed: true`) work only while the server signs, with a test key of no legal weight, so leave `signed` out of a standing policy. A signature proves who said it, not that it is true.

## An example policy block

Paste into the agent's instructions. Examples, not advice.

```text
PRE-TRADE POLICY (tokenized stocks)
1. Never buy without calling check_before_buy for the chain, contract and dollar amount of
   that trade, with my public wallet and this policy:
   {"max_premium": 0.02, "min_liquidity_usd": 100000, "max_price_impact": 0.01,
    "require_dry_run": true, "pool_not_drained_24h": true}
2. code buy_allowed (action buy_ok): buy when allow_basis is checked and rule 8 passes.
   If allow_basis is partly_unverified, show me unverified_rules and buy only on my yes.
3. code buy_unverified (action ask_human): stop and ask me. Send strict: false only when I reply
   "weaker check", for that one trade. If next also names ask_again_later, other rules need that wait as well.
4. action ask_again_later: no buy on this answer. Wait at least the after_s named in next, then ask again,
   three times at most, then tell me.
5. action do_not_buy: no buy on this answer. For a look-alike, never buy that address; use_instead is the only other address to consider.
6. Errors, timeouts, rate limits, a missing field, or any answer not named here: no buy. Tell me what was not checked.
7. issuer_listed or issuer_listed_off_hours from verify_stock_tokens is identity only: go on to check_before_buy.
8. Before signing: call get_stock_passport for that chain and contract. This is my own rule;
   check_before_buy has no frozen-pool rule. If the call fails or its notes include pool_frozen,
   do not sign.
   If valid_until has passed, ask again, three times at most, then tell me.
   Compare code_fingerprint using my own RPC endpoint. If it differs, do not sign, even on my yes.
   If it is null, its proxy is unknown, or you cannot compare it, do not sign; tell me.
   Set the swap's minimum received to quote.min_received.
   A yes I gave under rule 2 or 3 covers a re-check only while unverified_rules stays the same.
9. Keep the full answer, with the transaction hash if there is one.
Note: as of 24 December 2026, on Base this policy does not buy on its own. It stops at rule 3 or rule 4, or refuses under rule 5 or 6. On Robinhood Chain it can buy without asking me, when rule 2 is met.
```

## Enforce the limits in code: @proofofstock/guard

The package [`@proofofstock/guard`](https://github.com/proofofstock/proof-of-stock/tree/main/packages/proofofstock-guard) (`npm install @proofofstock/guard`) runs in the agent's own process. Make it with `createGuard({ policy: { maxPerBuyUsd: 250, maxPerDayUsd: 1000, approveAboveUsd: 100, maxGapPct: 2 }, approve })` (example values, not advice), where `approve` asks a human over a channel the agent does not control and `maxGapPct` is in percent. Then call `beforeBuy({ chain, tokenAddress, claimedSymbol, usd })` before each swap. It reads the issuer's list on both chains, fails closed (`failOpen: false`, the default) and journals every decision. In release 0.6.7 it also reads the chain, on Base only: the token's B20 pauses and Base's sequencer status.

The guard does not replace `check_before_buy`: in that release it has no liquidity, price-impact, multiplier or halt rules. Optional: if you run it, buy only when both approve. It judges only the swaps it is asked about; for a cap the agent cannot get around, set a spending limit on the wallet.

## What these checks do not cover

They do not judge share custody, redemption rights, the token's legal claim, whether you may hold it where you live, the issuer's solvency, or whether the price is fair. The answers rest on Proof of Stock's own reads; `list_proof` lets you check the issuer list behind one.

## How to check it yourself

Run one call, following [Check before a buy](/docs/how-to/check-before-buy.md):

```bash
curl -s 'https://proofofstock.com/api/check_before_buy?chain=base&token=0xb2000000000000000000001e800a7f5189430cd0&usd=100' \
  | jq '{decision, code, action, unchecked, valid_until}'
```

In the regular session, with a fresh reference, expect `unknown` and `buy_unverified`, with the two rules of check 6 in `unchecked`. Outside the session more rules join them: the code is still `buy_unverified`, and `next` adds `ask_again_later` with its wait. When the issuer's list cannot be read at all, it is `buy_unknown`: ask again. The MCP server is `https://proofofstock.com/mcp`, no key needed.

The checklist answers one question: is this the right token, at this size, right now, under the limits you set? Not investment advice.
