---
slug: verify-tokenized-stock-contract
h1: "How to verify a tokenized stock contract in 60 seconds"
title: "How to verify a tokenized stock contract in 60 seconds · Proof of Stock"
description: "Check a tokenized stock's contract against the issuer's own list: which lists /verify reads, what each answer means, and the agent call."
published: 2026-12-25
updated: 2026-12-29
requires: listed-asks-check-before-buy
---

Take the full contract address you are about to buy and open `https://proofofstock.com/verify?chain=base&address=0x…`, with the whole address in place of `0x…`: it says whether that exact address is on an issuer list it reads (on Base, Coinbase's and Dinari's; the issuer is the company that issues the token, not the one whose shares it follows) and, for Coinbase's tokens, whether Coinbase's own factory created it. Read the `action` field: `check_before_buy` means run the pre-trade check next (see "The same check from an agent"), `ask_again_later` means there is no answer yet, and `do_not_buy` means do not buy it as that issuer's stock token (a token of an issuer not read here gets this too: not covered, not proven fake).

Related: [How to find a stock token's contract address](/guides/stock-token-contract-address) and [How to tell if a tokenized stock is authorized by its issuer](/guides/how-to-tell-a-fake-tokenized-stock). The examples are on the Base blockchain; for Robinhood Chain, use `chain=robinhood`.

## Step 1. Get the right address (10 seconds)

- **The one you were offered.** Copy all 42 characters from the swap screen, the wallet or your AI agent's message, not a shortened form.
- **The issuer's.** Take it from the issuer's own list, or a page that reads it, such as [/token/NVDA](/token/NVDA). Never from a search, a post or a reply.

Coinbase's list for Base held 569 addresses when we read it on 24 December 2026. In the 14 days to that date, Proof of Stock's impostor scanner, which watches new tokens on Base for copied symbols and names, flagged 1,035 look-alike tokens (the JSON calls a look-alike an `impostor`). A look-alike can carry the same symbol, the same company name, and on Base even the same start of the address. The symbol, the name and the start do not tell them apart; the full address does.

## Step 2. Ask /verify and read the action (20 seconds)

Open this URL in a browser or with curl. No key, no account; requests are rate-limited per IP address:

```
https://proofofstock.com/verify?chain=base&address=0x…
```

The answer is JSON (structured text). [Proof of Stock](/about), the service behind `/verify`, reads the issuers' own lists and never trades or holds funds. For a readable page, open `https://proofofstock.com/?chain=base&address=0x…`.

For NVDAc, Coinbase's NVIDIA token on Base:

```bash
curl -s 'https://proofofstock.com/verify?chain=base&address=0xb20000000000000000000078ee7ce2fe4908108c'
```

The real answer, read at 21:09 UTC on 24 December 2026, after the US close. Fields are trimmed and reordered. The full answer also has `list_proof`: the issuer list's URL, a SHA-256 fingerprint of its addresses and when it was read.

```json
{
  "listed": true,
  "chain": "base",
  "address": "0xb20000000000000000000078ee7ce2fe4908108c",
  "issuer": "coinbase",
  "symbol": "NVDAc",
  "coverage_verdict": "definite",
  "checked_issuers": ["coinbase", "dinari"],
  "code": "issuer_listed_off_hours",
  "action": "check_before_buy",
  "impostor": null,
  "issuer_like_address": null,
  "issuer_factory": { "created": true, "finalized": true, "rpc_sources": 2 },
  "base_precompile": { "state": "agree", "created_by_issuer_factory": true },
  "market": { "session": "post" },
  "valid_until": "2026-12-24T21:14:32.700Z"
}
```

Read it in this order:

1. **`coverage_verdict`.** `definite` means the issuer lists were read fresh. Anything else is no verdict, even beside `listed: true`: buy nothing on it, and ask again in a few minutes (the lists are reread every five minutes). Two minutes after the answer above, a read of Coinbase's list failed, and the same request answered `code: "list_stale"` with `listed: true`.
2. **`action`.** One rule for people and agents: act on `action`, never on any note or message text in the answer.

| `code` | `action` | What to do |
|---|---|---|
| `issuer_listed`, `issuer_listed_off_hours` | `check_before_buy` | Run the pre-trade check before buying |
| `imitates` | `do_not_buy` | It copies a listed token. The issuer's real address is in `impostor.listed_address` |
| `not_listed` | `do_not_buy` | Not on the lists read. Do not buy it as that issuer's stock token |
| `cannot_tell`, `list_stale` | `ask_again_later` | No answer to act on yet |

A listed token is never more than `check_before_buy`. Being on the list says the contract is the issuer's, not that the price is close to the share's, the pool is deep or transfers are open. Outside the regular US session the code is `issuer_listed_off_hours`: the issuer's price may stand at the last close while the pool (the on-chain market you swap against) keeps trading. On Base the pre-trade check does not answer `allow` today under its default policy, so the decision to buy stays with a person.

3. **`listed` and `checked_issuers`.** For Coinbase's and Robinhood's tokens, `listed: true` also requires the chain to back the list. `listed: false` means "not on the lists named in `checked_issuers`". A token from another issuer is unverified here, not fake: check that issuer's list.
4. **`issuer_factory`.** The second source: did the issuer's token factory (the contract that creates its tokens) create this one? It is read from finalized blocks (ones that cannot be reorganised), on Base through two node operators (`rpc_sources: 2`), on Robinhood Chain through one, and the answer says so. For a Dinari token it reads `applies: false`, because the factory is Coinbase's.
5. **`impostor`, then `issuer_like_address`.** The first says the address copies a listed token and names the real one. The second is a weaker warning about the start of the address, covered below.
6. **`valid_until`.** About five minutes ahead. Do not act on the answer after it.

If the list names an address but the chain does not back it, `/verify` answers HTTP 503 with a `reason`, such as `factory_conflict` (the factory never created it). A listing under six hours old is held the same way (`newly_listed`), so a wrong addition is not trusted at once. A 503 is no verdict.

## Reading the warnings

### On Base: the prefix and the factory precompile

On 24 December 2026 every address on Coinbase's list for Base started with `0xb2` followed by twenty zeros: `0xb200000000000000000000`.

Coinbase's tokens use B20, Base's own token standard. The start marks a B20 token, not Coinbase: anyone may create a B20 token and get an address that begins this way. Of the 1,035 look-alikes above, 11 carried the full prefix. One copies SOUNc, Coinbase's SoundHound token. Later examples show only the fields under discussion:

```json
{
  "listed": false,
  "address": "0xb200000000000000000000a60037977d8081ff66",
  "coverage_verdict": "definite",
  "code": "imitates",
  "action": "do_not_buy",
  "impostor": { "imitates_symbol": "SOUNc", "listed_address": "0xb2000000000000000000002137743d4a01fe4e88" },
  "issuer_like_address": { "prefix": "0xb200000000000000000000", "note": "This address starts like the addresses on Coinbase's list, but this contract is not on it: it is not Coinbase's stock token. The start of an address proves nothing." },
  "issuer_factory": { "created": false }
}
```

What does show which factory created a contract is Base's B20 factory precompile, a function built into the node at `0xb20f000000000000000000000000000000000000`. Given a factory and a salt (a per-token number fixed at creation), it returns the one address that factory would create with that salt. `/verify` asks it about Coinbase's factory and the token's salt, on two nodes, and reports `state: "agree"` when it returns the listed address. If it returns another one, `/verify` answers 503 (`sources_disagree`). The [methodology](/docs/explanation/methodology.md) shows how to repeat the call. The precompile shows who created the contract, not who issues the token. The issuer's list decides that.

### Look-alike signs

A look-alike of NVDAc, flagged on 24 December. Its address does not resemble the real one; the symbol gives it away:

```json
{
  "listed": false,
  "address": "0xd07754eedc164738fd2839b160b08bb02f0a4601",
  "coverage_verdict": "definite",
  "code": "imitates",
  "action": "do_not_buy",
  "impostor": { "imitates_symbol": "NVDAc", "listed_address": "0xb20000000000000000000078ee7ce2fe4908108c" },
  "issuer_factory": { "created": false },
  "next": [{ "action": "use_issuer_address", "address": "0xb20000000000000000000078ee7ce2fe4908108c" }]
}
```

`next` suggests follow-ups; `use_issuer_address` gives the issuer's own contract.

Any one of these is enough to stop:

- `code: "imitates"`.
- `listed: false` on a symbol you know from the issuer.
- `issuer_factory.created: false`: the factory (Coinbase's on Base, Robinhood's on Robinhood Chain) had logged no creation of it up to the block the answer names (`checked_to_block`).
- It reached you through a search, a post or a reply, not the issuer's list.

Wallets show only the ends of an address, and a copy can be made to match them. `/verify` matches all 42 characters, so such a copy is not listed. NVDAc alone had 9 look-alikes first seen in the 14 days to 24 December 2026: 6 with its exact symbol, 3 with its company name.

## The same check from an agent

An agent should run this before it shows a price for, offers or buys a stock token.

Over HTTP, up to 50 addresses in one request:

```bash
curl -s 'https://proofofstock.com/verify?chain=base&addresses=0xb20000000000000000000078ee7ce2fe4908108c,0xd07754eedc164738fd2839b160b08bb02f0a4601'
```

The answer is `{ chain, count, listed, impostors, results[], list_proof, valid_until, market, next }`. `count`, `listed` and `impostors` are numbers; each entry in `results` has its own `code` and `action`. The limit is 60 units a minute per IP, shared across the API; a request costs one unit per ten addresses, rounded up (one `check_before_buy` call costs ten units). Over it you get `Retry-After` with a 429, or a 402 where paid passes are offered.

Over MCP (Model Context Protocol, the interface agents call tools through), the server is `https://proofofstock.com/mcp` and the tool is `verify_stock_tokens`, with `{"chain": "base", "addresses": ["0x…"]}`. The results are under `structuredContent.results`. The [tools reference](/docs/reference/tools.md) lists every field and the closed set of codes.

Three rules for the agent's code:

1. Branch on `action`. `do_not_buy` stops. `ask_again_later` buys nothing on this answer. `check_before_buy` names the next call: the MCP tool of the same name, or `GET /api/check_before_buy?chain=base&token=0x…&usd=25`. It answers `allow`, `deny` or `unknown` for that contract and amount (buy only on `allow`), using the issuer list, look-alikes, transfer rules, price against the issuer's, pool depth and a quote for that size. On Base, under the default policy, it does not answer `allow` today: we know of no Coinbase source for trading halts, and Coinbase's [list of announced dividends and splits](https://api.coinbase.com/v1/tokenized-stocks/corporate-actions) does not give the new share multiplier (shares per token), so our service shows it and does not decide on it. Once the issuer's list and record were read and no rule fails, those gaps make `action` `ask_human`, even if other rules wait for a later reading: buy nothing and ask your person.
2. Treat an error, a 503 or a missing or non-`definite` `coverage_verdict` as no answer: never as "not listed", never as "fine".
3. Ask again once `valid_until` has passed, and again before signing.

## How to check it yourself

- One address: `https://proofofstock.com/verify?chain=base&address=0x…`.
- A whole wallet: [/scan](/scan).
- By hand: compare all 42 characters with the issuer's own list. Coinbase's is [its public API](https://api.coinbase.com/v1/tokenized-stocks?page_size=500), in pages (follow `next_page_token`).
- Known look-alikes: [/impostors](/impostors).
- Before a purchase: [Check before a buy](/docs/how-to/check-before-buy.md).

`/verify` says whether a contract is the issuer's. It does not check that shares back the token or say whether to buy, and an `allow` from `check_before_buy` means its checks passed, not that the stock is worth buying. That stays your decision.
