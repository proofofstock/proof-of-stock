---
slug: pay-per-call-or-30-day-key
h1: "Pay per call or a 30-day key: how agents buy data without an account"
title: "Pay per call or a 30-day key: how agents buy data without an account · Proof of Stock"
description: "How AI agents buy tokenized stock data from Proof of Stock with no account: a free tier, a 0.01 USDC pass, a 50 USDC 30-day key, fair-use limits."
published: 2026-12-25
updated: 2026-12-25
---

Proof of Stock answers whether a tokenized stock token is the one its issuer lists, and an agent pays for those answers the way it makes any other call: it asks, gets a price, signs a USDC payment on Base and asks again, with no sign-up and no card. The call carries the payment, but it buys time, not a single answer: an agent that checks a token now and then never pays, and past the free 60 units a minute the smallest purchase is a 10-minute pass for 0.01 USDC, bought by the call that ran over; a 30-day key is one payment of 50 USDC.

The wire format is in [x402, explained](/articles/x402-explained-agent-pays-usdc).

## Why there is no account

A sign-up form assumes a person: an email, a password, a card, a CAPTCHA. An agent has none of these, but it can sign a message with a wallet. So the price is attached to the call. Past the free limit, the answer is `402 Payment Required` with the amount, the asset and the payee. An x402 client signs that amount in USDC on Base and sends the same request again. The agent needs no ETH: whoever settles the payment pays the gas.

Payment is on Base; tokens are checked on Base and Robinhood Chain. The paying wallet must be a plain wallet (an EOA). A contract wallet is refused, for passes and keys alike: it can approve a simulation of the transfer and reject the real one, at our expense.

- **No sign-up data to leak.** Buying takes no email, password or card, and there is no API key until an agent buys a 30-day key.
- **Paid in full, or not at all.** A pass or a key is issued only once its payment is confirmed on chain. If an answer fails after paying, the agent resends the same request with the same payment and is never charged twice.
- **The same verdict.** On every route the free tier serves, a paid call returns the same verdict.

## What the free tier has to cover

The free tier is 60 units in any 60 seconds, per IP address (one /56 network on IPv6), with no key and no wallet. It covers the HTTP API and MCP server; our web pages do not count. Agents behind one shared IP, such as a NAT or a cloud egress, share one minute. The minute slides, so a refused agent can simply wait.

What a call costs, from the [pricing page](/pricing):

| Call (HTTP route or MCP tool) | Units |
|---|---|
| An issuer check of one token, a search, a list (`/verify`, `verify_stock_tokens`) | 1 |
| A batch check of many addresses (`/api/verify?addresses=`) | 1 per 10 addresses, rounded up |
| A passport, the token's full record (`get_stock_passport`) | 3 |
| A simulated buy or a check before buying (`simulate_buy`, `check_before_buy`) | 10, or 15 when the call includes a wallet address |
| A wallet scan (`scan_wallet`) | 15 |

A simulated buy costs ten times an issuer check because it asks an aggregator and a node for a live quote and a dry run of one swap.

So the free minute is one token check a second, or 20 passports, six simulated buys or four wallet scans. Batches of up to 50 addresses go in one free call, so 600 token addresses a minute fit. That is enough to run [the agent test](/agent-test) and check a token before each purchase.

## The 10-minute pass

The pass costs 0.01 USDC. For 10 minutes it gives 600 units a minute, ten times the free rate, to the IP address it was bought from. It works on every route the free tier serves, the MCP server included, adds History (below), and raises the batch size to 150 addresses at the same unit price. It can be bought up front at `GET /api/pass`, or by the first refused call. Wallet scans gain little from it: they have their own ceiling (below).

History is one token's recorded price gap to the issuer and pool depth over time, and it is not in the free tier. Leaving History aside, no call from an IP asks for payment while its pass is live, so one IP holds at most six passes an hour: 6 × 24 × 0.01 = 1.44 USDC a day, running flat out. An agent busy for one hour pays about 0.06 USDC.

A pass opens one token's month of History by the day, or a week by the hour. That breaks the 1.44 limit: once that allowance is spent, another pass can be bought while the first is live, at most one every 5 minutes, so reading History can cost one IP up to 288 × 0.01 = 2.88 USDC a day.

When our blockchain node is busy, a share of its answers each minute is kept for callers with a live pass or a key.

## When a 30-day key makes sense

A pass is speed for one IP. A wallet can buy at most one pass every 5 minutes, and a pass lasts 10, so one wallet keeps two IPs paid. Agents on serverless platforms or behind changing egress IPs need something else.

**The 30-day key** costs 50 USDC as one x402 payment at `GET /api/key30`. It does not renew itself. It gives 600 units a minute shared by every IP it is used from, opens what a pass opens without buying passes (for History, one pass's allowance every 10 minutes), and adds three things: cases of look-alikes (tokens that copy a stock token's name or ticker) 15 to 30 days old, where the free archive covers the last 14 days; the signal feed live instead of an hour late (facts that changed, such as new listings and new look-alikes, not trading signals); and webhooks, which send new feed entries to a URL of yours.

For rate alone the key is not cheaper: passes for one IP, flat out for 30 days, cost 43.20 USDC, History aside. Nor does it add speed: many machines on one key share 600 units a minute. The key is for one payment covering many addresses, and for the records a pass never opens.

The key alone opens nothing, copied or not. It starts a one-hour session: the paying wallet signs a message at `POST /api/key30/session`, and the session token that comes back goes in the `X-POS-Key` header of each call. The wallet signs again every hour, and after a restart of our server, so it must stay reachable for all 30 days. A fleet starts one session where the wallet is and shares its token. A session started by another client (another `client` id or, with none sent, another IP) while one is live is a takeover: it ends the old session, and more than 6 takeovers in an hour freeze the key until we unfreeze it by hand; write to hello@proofofstock.com.

| | Free | 10-minute pass | 30-day key | Partner key |
|---|---|---|---|---|
| Price | 0 | 0.01 USDC | 50 USDC | free, issued by hand to resellers (below) |
| Rate, units a minute | 60 | 600 | 600 | 600 |
| Counted per | IP | the IP that bought it | key | key |

## Fair use: a misbehaving caller pays, not the rest

These rules are public, on the [pricing page](/pricing) and in the [pay-per-call guide](/docs/how-to/pay-per-call.md).

- **A refused call costs nothing.** Nothing is charged unless the client signs.
- **Wallet scans have their own ceiling.** A scan reads the chain for every stock token and look-alike we know, so node load holds one IP to about six scans a minute across Base and Robinhood Chain, paid or not.
- **A per-IP ceiling sits under everything.** Our edge proxy allows 10 requests a second per IP, with a burst of 40; a pass does not raise it.
- **Failures land on their source.** A payment is checked against the chain before it is sent: no USDC, a contract wallet or too short a window is refused, and nothing moves. If a sent transfer then reverts, that one wallet waits 30 minutes before buying again; nobody else does. Five refused payments from one client within 10 minutes make that client wait, and the answer says how long. We stop selling passes only when payments from many different payers fail for a reason on our side.

## Resellers

Reselling our answers is welcome, at any price, and we take no share. The [integrators page](/integrators) recommends a free partner key: a pass behind a proxy is one IP's minute, shared by every agent behind it. Keys are issued by hand: write to hello@proofofstock.com with a name, a URL and the expected calls a minute.

Reselling, with a key or without, has three rules: show Proof of Stock as the source, with the verdict's time and a link; never serve a cached verdict older than 60 seconds as current; pass a signed receipt (a record of what the verdict was decided against) through unchanged when one is asked for. Bulk mirroring, copying the dataset or the history wholesale, is not resale. A key that breaks a rule is revoked, and a revocation takes effect within seconds.

## How to check it yourself

Ask for a pass without paying, and read the offer:

```bash
curl -s https://proofofstock.com/api/pass | jq '.accepts[0] | {network, amount, asset, payTo}'
# { "network": "eip155:8453", "amount": "10000", "asset": "0x8335...", "payTo": "0x..." }
```

`eip155:8453` is Base, and `10000` is 0.01 USDC, which has six decimals. The same call to `/api/key30` names `50000000`, which is 50 USDC. The 402 body is not signed, so anything between the agent and the server can change it. Set the limits in the client code, not in the prompt: the maximum amount, the `payTo` and the USDC `asset`. The [pricing page](/pricing) has a spend calculator.

Prices in USDC on Base. A verdict says whether a token is the issuer's; no verdict, quote or signal is a recommendation to buy. Not investment advice.
