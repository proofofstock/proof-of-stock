---
slug: look-alike-wave-usar
h1: "238 look-alikes of USAR on Base in two weeks, and one Coinbase USARc contract"
title: "USAR on Base: the real USARc contract and 238 look-alikes in two weeks · Proof of Stock"
description: "In two weeks of December 2026, we first saw 238 look-alikes of USAR on Base. None is Coinbase's USARc. What the chain shows and does not, and how to check."
published: 2026-12-25
updated: 2026-12-29
---

In the 14 days to 24 December 2026, 238 tokens that copy the ticker of USA Rare Earth (USAR) were first seen by our watcher on Base, and none of them is Coinbase's token for that share. Coinbase's only USARc contract on Base is `0xB200000000000000000000D80D163781a37A20F6`, with no supply reported on 24 December.

*As of 24 December 2026, 21:45 UTC.*

## A few words first

A **tokenized stock** is a token that gives economic exposure to a company's share. Its **issuer** is the platform that issues the token, not that company. Coinbase adds a "c" to its symbols, so its token is USARc, not the plain ticker USAR. Coinbase publishes the contracts of its tokens in its [tokenized stocks API](https://api.coinbase.com/v1/tokenized-stocks).

A **look-alike** (below also "copy"; `impostor` in our API) is a token whose name or symbol copies an issuer's token, or the stock behind it, but which is on none of the issuer lists we check for that chain ([more in the guide](https://proofofstock.com/guides/what-is-a-look-alike-token)). We, Proof of Stock, check the blockchains Base and Robinhood Chain. Those first seen in the last 14 days are published in **our denylist**, [https://proofofstock.com/denylist.json](https://proofofstock.com/denylist.json).

## What happened

On 24 December our denylist held 238 look-alikes of USARc, all on Base. "First seen" is when our watcher of new contracts saw it, not when it was created; we did not compare the two day by day, so a gap or catch-up on our side could move a copy between days. The earliest of the 238 was first seen on 11 December, about 14 hours after the 14-day window opened. Older ones were not counted.

In that file the 238 were about one in five of all the look-alikes, both chains counted. The next most copied stocks, Sandisk's SNDKc and Circle's CRCLc, had 176 copies each. No USAR look-alike was flagged on Robinhood Chain in the same window. Over all time and both chains, GameStop (GME) is still most copied: 770.

From 11 to 20 December, between 14 and 28 new copies were first seen every day. Then came 9 on 21 December, none on the 22nd, 3 on the 23rd and 1 on the 24th (a part day). The first of all, seen on 11 December, is `0x1958b6a3d2517a866512621c785bb584cfcf8d22`.

Every one of them is flagged the same way, `name_and_symbol`: both its name and its symbol copy a stock that has an issuer's token. Almost all use "USAR", the share's own ticker, as both name and symbol; the exceptions differ by an added emoji or by letter case. Each copy is a separate contract, and nothing we read ties it to Coinbase or to USA Rare Earth.

## What a buyer or an agent sees

A wallet or swap screen shows a token's symbol and name, both chosen by its creator.

An AI agent told to "buy USA Rare Earth on Base" has to turn the company into a ticker first. If it then searches a market for "USAR" and takes an exact match, that match is not Coinbase's token, because on Base Coinbase's token is called USARc. By contrast, on Robinhood Chain Robinhood's own token is called USAR, so there an exact match can be the genuine one. On both chains, the question is whether this exact address is on an issuer's list.

Our route for that question is `https://proofofstock.com/api/verify?chain=base&address=<contract>`. For that first copy it answers, in part:

```json
{
  "listed": false,
  "impostor": {
    "kinds": ["name_and_symbol"],
    "imitates_symbol": "USARc",
    "listed_address": "0xb200000000000000000000d80d163781a37a20f6"
  },
  "issuer_factory": { "created": false },
  "code": "imitates",
  "action": "do_not_buy",
  "next": [{ "action": "use_issuer_address", "address": "0xb200000000000000000000d80d163781a37a20f6" }]
}
```

`imitates_symbol` is the issuer's token it was matched to.

`check_before_buy` (`/api/check_before_buy?chain=base&token=<contract>&usd=<amount>`, also an MCP tool) goes further, to your amount and rules. For this copy it returns `"decision": "deny"` with the rules `issuer_listed` and `not_lookalike` failed, and the same `"action": "do_not_buy"`. That is a verdict on identity, not on an investment, and `listed: true` is not a recommendation.

For now the genuine contract gets no go-ahead either. With no supply reported by Coinbase (`minted: false` in `/api/verify`), `check_before_buy` on the real address also answered `deny` on 24 December, with the rule `simulated_buy` failed (`not_minted`). A list says whose contract it is, not that there is anything to buy. Supply alone would not turn the answer into `allow`: as of 24 December the default policy on Base never gives it, for two reasons: we know of no Coinbase source for trading halts, and Coinbase's [list of announced dividends and splits](https://api.coinbase.com/v1/tokenized-stocks/corporate-actions) does not give the new number of shares per token. Our service now shows that list and does not decide on it.

| The contract | `/api/verify` | What an agent does |
|---|---|---|
| On a checked issuer's list | `listed: true` | Runs `check_before_buy`, which may answer deny, unknown or (never on Base by default) allow |
| A look-alike | `listed: false` with `impostor` | Does not buy it |
| On no checked list, copying nothing | `listed: false`, `impostor: null` | Has no confirmation that it is an issuer's token (see Coverage) |
| Held (listed, not confirmed), or a stale list | HTTP 503 with a `reason` | Waits; no verdict is not a yes |

## Why a name or symbol match is not identity

Anyone can deploy a token on Base with any name and symbol; only the contract address is unique. So identity comes from the issuer: a token is Coinbase's USARc only if its exact address (letter case aside) is on Coinbase's list.

Before we call a Coinbase token `listed: true`, we also check the list against the chain, so that a wrong or altered copy of the list cannot by itself make us call a contract genuine:

- **The issuer's factory.** One factory contract, `0x4ba3e29e254f25e94e61c4c9d67b37027331534d`, creates Coinbase's stock tokens and logs each creation; Coinbase's API names it, and we pin it in our code. It created the real USARc and none of the copies. It is a second condition, never enough on its own.
- **The address prefix.** Every token on Coinbase's list starts with `0xb200000000000000000000`. That is the address form of an Asset token in B20, Base's native token standard, and [anyone may create one](https://docs.base.org/specifications/b20/reference/interfaces/ib20-factory/create-b20). So the prefix can rule a token out, never in. One USAR copy, `0xb200000000000000000000b8c80ef67997ea3c39`, carries it, as do 10 other look-alikes on Base from the same 14 days; all 11 are live B20 tokens, none of them Coinbase's.

An address that is on the list but fails a check is **held**: no verdict, neither listed nor not listed.

**Coverage.** On Base we check Coinbase's and Dinari's tokens; on Robinhood Chain, Robinhood's and Ondo's. A token from another issuer shows as not on our lists, which alone does not make it fake; one that copies a listed ticker or company name is flagged as a look-alike too. If the chain's issuer list was read more than 15 minutes ago, `/api/verify` gives no verdict, and an address new to a list is held for at least 6 hours before it can show as listed.

## What the chain shows about who made them

For each copy we read, from a public Base node, the transaction that created it, the wallet that sent it and the contract it called. That check ran earlier on 24 December, on the 237 copies there were then:

- **Many wallets.** The 237 copies came from 212 sending wallets.
- **One wallet made about one in ten.** It deployed 26 of them directly.
- **No other wallet made more than one.** The other 211 copies came from as many wallets, through 210 different contracts. We did not check who deployed those contracts.
- **Few transactions.** 208 of the 212 wallets had sent between 4 and 10 transactions in total; the other four had sent more. We did not measure their age.
- **Mostly one contract size.** Almost all copies are 10,143 bytes. Their code hashes differ, as they would if one template had values set for each token; we compared sizes and hashes, not the code. A few are about 45 bytes or emptied (we did not check where the small ones point).

The same name, mostly one size, 14 to 28 copies a day for ten days and low-activity wallets are consistent with one automated process. The two groups were made differently, one directly and one through separate contracts, and we have not identified those contracts, so we cannot rule out many people using the same public tool. We traced neither the wallets' first funds nor those contracts' deployers, so we do not claim one operator.

We did not measure trading, pools or holders of these copies, so we do not say that anyone bought them.

## Why there is one entry per copy

Each copy has its own address, and `/api/verify` flags that address at any age. A blocklist entry matches one address; every other copy would pass. The free denylist names only the last 14 days, so an agent that relies on it alone is exposed to older copies and to ones newer than its last fetch. The issuer-list check is the main defense.

## How to check it yourself

- Open [Coinbase's tokenized stocks API](https://api.coinbase.com/v1/tokenized-stocks), find USARc and compare its address with the contract you were offered. The list is paged; USARc may not be on the first page.
- See the issuers' contracts by ticker on [/token/USAR](https://proofofstock.com/token/USAR): Coinbase's USARc on Base and Robinhood's USAR on Robinhood Chain.
- Paste any contract into [/verify](https://proofofstock.com/verify?chain=base&address=0x1958b6a3d2517a866512621c785bb584cfcf8d22) to see whether it is on an issuer's list and what it copies.
- Browse the recent copies in the [Impostor Report](https://proofofstock.com/impostors).
- For an agent: connect to the MCP (Model Context Protocol) server at `https://proofofstock.com/mcp`, call `find_stock_token` for the issuer's address, then `check_before_buy` on that address before the transaction is signed. Do not sign on `deny` or `unknown`; follow the answer's `action`. How: [/docs/how-to/check-before-buy.md](https://proofofstock.com/docs/how-to/check-before-buy.md).

Each issuer lists its own address for a stock; any other contract with that name is not that issuer's token.

Facts with their time and source, not advice. Proof of Stock publishes the tools named here and is not affiliated with Coinbase, Robinhood or USA Rare Earth.
