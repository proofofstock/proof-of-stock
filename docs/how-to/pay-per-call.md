# Pay per call: a pass over the free minute

Use this when your agent or service needs more than the free minute of proofofstock.com (60 units in any 60 seconds)
and you would rather pay a small amount than wait. A pass is **0.01 USDC on Base for 10 minutes at 600 units a
minute**, ten times the free rate, bound to your client on the server. Nothing else changes: the same routes, the same
answers, no account and no key. A sporadic reader never pays anything, and never sees a price.

## In three steps

1. **Ask.** Over the free limit the API answers `402 Payment Required` with the price, the payee and USDC on Base.
2. **Pay.** The agent signs 0.01 USDC (`X-PAYMENT`); we pay the gas and settle it on chain.
3. **Get.** `200`, and a pass: 10 minutes at ten times the free limit, which also opens batches of up to 150 addresses.

The free tier stays free: up to 600 addresses a minute, 50 per call. The
[first payment](https://basescan.org/tx/0xf6d0e92a6f3ce3e1dbc6e2649ff6538b02b290174ae07a7436d4fe985813fc64) settled
on Base.

## How it works

The payment is [x402](https://www.x402.org) over HTTP, version 1 or 2. A request the limiter refuses answers **402**
with the offer; your client retries the same request with the payment; the server verifies it, settles it on chain,
serves that request, and keeps measuring your client against 600 units a minute until the pass ends. No further
payment is asked while the pass is live.

| | x402 v1 | x402 v2 |
|---|---|---|
| the offer | the 402 body: `{ x402Version: 1, accepts: [{ network: "base", maxAmountRequired, ... }] }` | the `PAYMENT-REQUIRED` header: base64 JSON `{ x402Version: 2, resource, accepts: [{ network: "eip155:8453", amount, ... }] }` |
| the payment | `X-PAYMENT` | `PAYMENT-SIGNATURE`, with the offer echoed as `accepted` |
| the receipt | `X-PAYMENT-RESPONSE` | `PAYMENT-RESPONSE` |

Every 402 carries both: the v1 body and the v2 header. It is one offer in two wrappers: the same price, payee, asset
and EIP-3009 authorization for USDC on Base. Pay in either; the receipt comes back in the version you paid in.

A v2 payment is settled by Coinbase's x402 facilitator; a v1 payment by our own settlement wallet. Either way we
check the payment ourselves first, and the USDC goes to the same payee named in the 402.

## Buying a pass up front: `GET /api/pass`

To buy before you need it, ask `https://proofofstock.com/api/pass`. Without a live pass it always answers the 402,
whatever is left of your free minute, with the v2 offer in the body as well as the header and an x402 Bazaar
description of the route. Paid, it answers what the pass is:

```json
{ "pass": { "active": true, "until": "2026-11-22T12:10:00.000Z", "minutes": 10, "units_per_minute": 600 } }
```

With a live pass it answers the same without asking for anything. The route is listed for x402 catalogs at
`https://proofofstock.com/openapi.json`. It costs no unit of the free minute.

## History: the route sold only with a pass

`GET /api/history/series` answers one token's recorded history over a range of days, and only under a pass: a pass
buys 31 series credits beside its rate (a day with readings costs 1 by the day, 4 by the hour, and three times that past the last 7 days; older days have a daily limit across all buyers), and a new pass buys 31 more. The
payment is the same as everywhere else on this page. What it serves and its price units:
[the history dataset](../explanation/history-dataset.md) and [the reference](../reference/http-api.md#route-series).

## The impostor case archive older than 14 days

`GET /api/history/cases` is free for the last 14 days, and every free answer says so (`free_window_days`,
`free_from`, `older: "30_day_key"`). Since 17 Dec 2026 a pass no longer opens older case events: they are part
of the 30-day key (50 USDC as one x402 payment, no renewal; /pricing says whether it is on sale now), served with its partner key (`X-POS-Key`)
back to 30 days, never further, and without one the request answers `403` with where the rest is, never a shorter answer. The registry snapshots (`/api/history/registry`) stay free at
any date, and one address's whole case stays free at any age, at `/verify`. Details:
[the reference](../reference/http-api.md#route-history).

## With an x402 client library

Any x402-capable HTTP wrapper settles the 402 by itself. Use a v2 client: a v2 payment is settled by Coinbase's
facilitator, and that is also what lists the route in Coinbase's x402 Bazaar. With `@x402/fetch` and an EIP-3009
capable wallet on Base (no ETH needed: the payment is a signed authorization, and the facilitator pays the gas):

```js
import { wrapFetchWithPaymentFromConfig, decodePaymentResponseHeader } from '@x402/fetch'
import { ExactEvmScheme } from '@x402/evm'
import { privateKeyToAccount } from 'viem/accounts'

const account = privateKeyToAccount(process.env.PAYER_KEY)
const fetchWithPay = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [{ network: 'eip155:8453', client: new ExactEvmScheme(account) }],
})

const res = await fetchWithPay('https://proofofstock.com/api/pass')
console.log(res.status, await res.json())                 // 200 { pass: { active: true, ... } }
const receipt = res.headers.get('payment-response')
if (receipt) console.log(decodePaymentResponseHeader(receipt).transaction)   // the hash, on BaseScan
```

The wrapper reads the offer in `PAYMENT-REQUIRED`, signs the payment, retries with `PAYMENT-SIGNATURE`, and exposes
the receipt in `PAYMENT-RESPONSE`. The same wrapper around any other route pays only when that route is refused.
Check the offer before you sign: a pass is 0.01 USDC (`amount` 10000, six decimals) on `eip155:8453`; the 30-day key
is 50 USDC (`amount` 50000000), for a person to confirm (see [before your agent pays](#before-your-agent-pays-any-402-ours-included)).

An older v1 client (`x402-fetch`, `X-PAYMENT`) still buys the same pass, settled by our own wallet, but it is not
counted by the Bazaar.

## By hand, in a terminal

Two calls. The first names the price; the second pays it. Building the payment by hand means signing an EIP-3009
`transferWithAuthorization` for USDC on Base, with the domain the offer's `extra` names (`USD Coin`, version `2`), so
in practice this is a job for a script, not for a person. In x402 v2 the offer is the `PAYMENT-REQUIRED` header, not
the body:

```bash
# 1. ask, and be told the price (once the free minute is used up; or ask /api/pass, which always names it)
URL='https://proofofstock.com/api/passport?chain=base&address=<token address>'
curl -s -D - -o /dev/null "$URL" | head -1            # HTTP/1.1 402
curl -s -D - -o /dev/null "$URL" | tr -d '\r' | sed -n 's/^payment-required: //Ip' | base64 -d \
  | jq '.accepts[0] | {scheme, network, amount, asset, payTo}'
# { "scheme": "exact", "network": "eip155:8453", "amount": "10000", "asset": "0x8335...", "payTo": "0x..." }

# 2. pay: sign transferWithAuthorization for that exact amount to that exact payTo, then send the same request
#    again with PAYMENT-SIGNATURE: base64(JSON) of
#    { x402Version: 2, accepted: <accepts[0], exactly as the offer gave it>,
#      payload: { signature: "0x...", authorization: { from, to, value, validAfter, validBefore, nonce } } }
curl -s -D - -o /dev/null -H "PAYMENT-SIGNATURE: <base64 payment>" "$URL" | grep -i '^payment-response'
```

The answer carries `PAYMENT-RESPONSE`: base64 JSON `{ success, transaction, network, payer }`, `network` being
`eip155:8453`. The `transaction` hash is on BaseScan, and anyone can check the payment there.

**x402 v1**, for an older client: the same offer is in the 402 body as `accepts[0]`, where the amount is
`maxAmountRequired` and the network `base`; the payment goes in `X-PAYMENT` as base64 JSON of
`{ x402Version: 1, scheme: "exact", network: "base", payload: { signature, authorization } }`, and the receipt comes
back in `X-PAYMENT-RESPONSE`.

## What a pass does and does not

| | |
|---|---|
| It does | measure your client against 600 units a minute for 10 minutes, on every route, `/mcp` included |
| It does | open the big batch: `/verify?addresses=` with 51 to 150 addresses (free up to 50) |
| It does | keep you a share of the server's live node answers (`simulate_buy`, `/api/simulate`, `check_before_buy`): callers without a pass stop when they have used the rest of the minute's (503, `the chain node is busy`, with a `skip_queue` line that links here), and a pass holder (or a partner key) is still answered from the share kept for them. Being phased in: when the minute is busy, no one caller, with a pass or without, will take more than a quarter of the answers open to it, nor more than a quarter of the share kept for passes, so one pass never shuts out everyone else; the wallet scan will keep a quarter of its own node budget for pass holders the same way, and a pass is not held to the scan's coming cap of five wallets a day from one address |
| It does not | raise the proxy's own 10 requests per second per IP (burst 40), or the 7-day window of the case list |
| It does not | change any answer: a paid route returns exactly what the free route returns |
| Refusals still cost nothing | a request the limiter refuses is never paid; only a settled purchase moves money. A payment sent with a call that our own data already refuses is not taken either ([what is looked at first](../reference/http-api.md#paid-passes)) |

## When things refuse

**Any failure of a request that carried a payment means: do not pay again.** That holds for a
`payment_unknown` answer, for any 5xx (ours, the proxy's, or a CDN's: Cloudflare's 520, 522 or 524 come as an HTML
page or no body at all, with no `code`), for a dropped connection and for your own client's timeout. The USDC may
have moved. Send the same request again with the **same** `X-PAYMENT` or `PAYMENT-SIGNATURE` header after 30
seconds; never sign a new authorization for it. Every route that takes a payment settles through one path that
settles an authorization (its EIP-3009 nonce) at most once and answers a resend of it from our record: the pass if it
settled, never a second charge. `GET /api/pass` with no payment answers 200 while a pass is active. No route that
takes a payment moves anything else for you: nothing is signed, sent or swapped, so a resent request costs at most a
unit of the pass.

| Answer | Meaning |
|---|---|
| 402, `the free minute is used up` | the normal offer; pay it, or wait the seconds in `Retry-After` and send the same call again (no header: the call costs more than the whole free minute, so waiting does not help). Over MCP the first refusal may know only one unit of the call, so the wait can be named a second time |
| 402, `the payment window is too short to settle; sign it for at least 60 seconds` | refused when the payment was read, before the chain was asked: `validBefore` leaves too little time. Nothing moved; sign a new one with a longer window |
| 402, `it has not been taken` | checked against the chain before anything was sent, and refused: the window closing before it could settle by the chain's own clock, no USDC, a contract wallet, the node down; nothing moved, the authorization is still yours |
| 402, `pending: true`, `the payment was broadcast and is not confirmed yet (tx 0x…)` | the transaction is on its way; `X-PAYMENT-RESPONSE` carries `settlement_pending` and the hash. Send the same request with the **same** `X-PAYMENT` again every 10 to 15 seconds: once it lands you get the pass, and you are never charged twice. The pass is granted when it lands even if you never ask again |
| 402, `if your USDC moved, it is on the record and will be refunded` | sent, but it did not settle as our payment; every settlement is logged with its transaction, write to hello@proofofstock.com with the hash |
| 402, `this payment has already been used` | a replay, or another client presenting your authorization. A pass goes again only to the network address it was first sent from; a 30-day key's payment may be asked about again with the same `X-POS-Claim` from any address (without a claim, only from that network address), and asking again never shows the key again: it answers `409` (`not_received` or `already_shown`). If the payment is yours, send it again from there or with that claim, or write to us with its transaction; do not pay again for it. Otherwise sign a payment with a fresh nonce |
| 402, `this payment has already been used on chain, by a transaction that did not pay this service` | its authorization was spent elsewhere: nothing is owed for it here, and no answer comes. Sign a new payment if you still want one |
| 429, `this payment is being settled` | the same authorization is in flight already; send it again in a few seconds |
| 429, `a pass was bought here recently` | purchase pacing: one broadcast purchase per client and per payer every 5 minutes |
| 429, `this payer's last settlement failed on chain; it can buy again later` | a payment from this wallet was cancelled or failed after we sent it; that wallet waits 30 minutes, nobody else does |
| 429, `paid passes are paused` | settlements from many different payers failed within the hour for a reason on our side (a send that never landed, a receipt that was not the payment); selling stops for a while. A revert never pauses selling: it blocks only its own payer |
| 429, `a purchase from here is being settled` | another payment from the same client or the same payer is in flight; wait for its answer instead of signing a second one |
| 429, `too many failed payments from this client; try again in N minutes` | five refused payments within 10 minutes, on any route that takes a payment; a payment that is only pending does not count. The body's `retry_after_s` and `Retry-After` give the same wait in seconds |
| 429, `your pass is active` | you are over even 600 units a minute; slow down, `Retry-After: 5` |

Prices and pass shape are decided by the server code, not by the client: the only amount accepted is the one the 402
itself named.

## What the payment must look like

- **A plain wallet.** A contract wallet or an EIP-7702 delegated account is refused: the token checks those through
  ERC-1271, which can approve a simulation and reject the real transaction, at our expense.
- **A window of at least 60 seconds.** `validBefore` must leave at least 45 seconds when the request arrives and 30
  when we broadcast; the 402 names `maxTimeoutSeconds: 120`, and an x402 client that signs for that is fine. At most
  300 seconds. Sign for the full 120: a shorter window leaves less room for a network hiccup before we broadcast.
- **USDC in the wallet** at the moment of settlement.
- **Numbers as strings.** In the authorization, `value`, `validAfter` and `validBefore` are decimal strings
  (`"10000"`), as the x402 `exact` scheme has them; JSON numbers are refused as the wrong form.
- **v of 27 or 28, or 0 or 1.** Either is accepted; we send the token 27 or 28, which is all USDC takes.

Once a payment has been broadcast, its window no longer matters: the same `X-PAYMENT` sent again is answered from our
record of that transaction (pending, then the pass), however late it arrives, for as long as its pass lasts.

## Before your agent pays any 402 (ours included)

The 402 body is not signed; anything between the agent and the server can change it. **Pin the exact amount in the
client, not in the prompt, for the route the agent is buying:** a pass is 0.01 USDC (`10000` atomic units, six
decimals), and the 30-day key at `GET /api/key30` is 50 USDC (`50000000`). A 402 that asks for any other amount on that
route is not ours, or not the service this page describes: refuse it. The key is a purchase for a person to confirm,
never one an agent makes on its own: let it sign 0.01 for a pass, and nothing for the key without a person's yes. A
client that takes its price from the 402 alone has no ceiling at all. Before signing:

- check `payTo`, `asset`, the network and the EIP-712 domain against values you got another way (for us: this page,
  and `payTo` is the same on every 402 we send);
- check the amount against the expected price of that resource, not only against a spending cap;
- keep `validBefore` short and the nonce fresh;
- use a client with spend controls, and a wallet that holds only what it may spend;
- keep the 402, the signed authorization and the `X-PAYMENT-RESPONSE` transaction hash, so a payment can be traced.

The protocol has no refunds and no disputes. Ours are by hand, from the settlement log; the payer's address and the
transaction are public on chain, like any transfer.
