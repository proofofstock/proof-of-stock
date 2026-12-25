---
slug: x402-explained-agent-pays-usdc
h1: "x402 explained: how an AI agent pays for one API call with USDC"
title: "x402 explained: how an AI agent pays for one API call with USDC · Proof of Stock"
description: "How x402 works: the 402 answer, the signed EIP-3009 USDC authorization, the facilitator's verify and settle, and a live example on Base."
published: 2026-12-25
updated: 2026-12-25
---

x402 lets a server answer an HTTP request with `402 Payment Required` and a price, and lets the client pay by sending the same request again with a signed USDC authorization. The agent needs no account and pays no gas, only a wallet key and USDC.

This guide covers the `exact` scheme with USDC on an EVM chain. Libraries such as `@x402/fetch` do every step; knowing the steps tells you what to check.

## A status code reserved since 1997

HTTP has listed 402 since RFC 2068 (1997); [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html#name-402-payment-required) (June 2022) still says it "is reserved for future use."

x402 gives it one. It is an open, Apache-2.0 licensed protocol that started at Coinbase; the code and the specification now live in [`x402-foundation/x402`](https://github.com/x402-foundation/x402). [Version 2](https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v2.md), dated 9 December 2025, uses three HTTP headers, each carrying base64-encoded JSON:

| Header | Direction | Carries |
|---|---|---|
| `PAYMENT-REQUIRED` | server to client, on the 402 | the offer: what to pay, to whom, on which network |
| `PAYMENT-SIGNATURE` | client to server, on the retry | the signed payment |
| `PAYMENT-RESPONSE` | server to client, after settling | the receipt, with the transaction hash |

New clients should use v2.

## Step 1: the offer

The 402 carries a `PaymentRequired` object whose core is `accepts`, a list of ways to pay. Each entry has:

- `scheme`: `exact` means a fixed amount.
- `network`: a CAIP-2 chain identifier. `eip155:8453` is Base mainnet.
- `amount`: the price in the token's smallest units. USDC has 6 decimals: `"10000"` is 0.01 USDC.
- `asset`: the token contract. Native USDC on Base is `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` (bridged USDbC is a different contract).
- `payTo`: the address that receives the money.
- `maxTimeoutSeconds`: how long the payment may take to complete. Set `validBefore` this far ahead.
- `extra`: for USDC, the token's signing domain (`name`, `version`).

## Step 2: what the agent signs

For USDC, the `exact` scheme uses [EIP-3009](https://eips.ethereum.org/EIPS/eip-3009), an ERC-20 extension that adds `transferWithAuthorization`. The payer sends no transaction. It signs a typed message (EIP-712) with six fields:

- `from`: the payer;
- `to`: the payee, which must equal `payTo`;
- `value`: the amount, which must equal `amount`;
- `validAfter` and `validBefore`: a time window, in Unix seconds;
- `nonce`: 32 random bytes.

They go, with the signature and the chosen offer (`accepted`), into `PAYMENT-SIGNATURE` on the retry.

The signature allows little. Anyone holding it can call `transferWithAuthorization` on the USDC contract, which will move exactly `value` from `from` to `to`, once, inside the window. The signed domain includes the chain and the token contract, so it does nothing on another chain or token. The token then marks the nonce as used (readable with `authorizationState`), so a second attempt fails.

So the server cannot raise the amount, redirect the money, or take one signature twice; it can ask for a new one, which is a new payment. It can settle and then fail to serve you, or hold the signature and settle it later, any time before `validBefore`. A short window limits the second. Nothing in the protocol limits the first. You trust the server for that call.

The base protocol does not sign the offer (an [optional extension](https://github.com/x402-foundation/x402/blob/main/specs/extensions/extension-offer-and-receipt.md) adds signed offers; we do not use it). TLS protects it in transit, but the server, or whatever pointed your agent at it, can name any price and any `payTo`. Put the price ceiling in your agent's code as a constant; a number in the prompt is not a control. Pin `network` and `asset` in code as well, and never take `payTo` from the offer alone: for us, pin the address shown below, the same on all our offers. Keep in that wallet only what the agent may spend.

## Step 3: verify and settle

The server usually hands the payment to a facilitator, a service with two calls:

- `POST /verify` checks the payment and moves nothing. The [`exact` EVM scheme](https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_evm.md) lists the checks: the signature was made by `from`'s key; the payer holds enough USDC; amount and window meet the offer; token and network match; a simulated transfer succeeds.
- `POST /settle` broadcasts `transferWithAuthorization` and returns `success`, the `transaction` hash, the `network` and the `payer`.

The facilitator pays the gas. Coinbase runs one; as of December 2026 [its docs](https://docs.cdp.coinbase.com/x402/core-concepts/facilitator) say verification is free and settlement costs $0.001 after 1,000 free transactions a month.

The server answers, with the receipt in `PAYMENT-RESPONSE`.

## On our server: a real 402

Proof of Stock checks a tokenized-stock contract before an agent buys: the issuer's own token or a look-alike. This is how proofofstock.com used x402 on 24 December 2026; [/pricing](/pricing) is current.

Our API is free up to 60 units in any 60 seconds per client: an IP address, or a /56 network on IPv6. A unit is one token check. To see the offer, ask `GET /api/pass` without a payment or a live pass:

```bash
curl -s -D - -o /dev/null https://proofofstock.com/api/pass \
  | grep -i '^payment-required:' | cut -d' ' -f2- | tr -d '\r' | base64 -d
```

On 24 December 2026 at 21:36 UTC it answered `402 Payment Required`. The decoded header, trimmed:

```json
{
  "x402Version": 2,
  "error": "a pass is sold here; pay 0.01 USDC on base for a 10-minute pass at 600 units a minute",
  "resource": { "url": "https://proofofstock.com/api/pass", "serviceName": "Proof of Stock" },
  "accepts": [{
    "scheme": "exact",
    "network": "eip155:8453",
    "amount": "10000",
    "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    "payTo": "0xd68824b1386B5DF3c8503DEfEA9085EE23ab4B6F",
    "maxTimeoutSeconds": 120,
    "extra": { "name": "USD Coin", "version": "2" }
  }]
}
```

With `@x402/fetch`, pin what you are willing to sign:

```js
import { wrapFetchWithPaymentFromConfig } from '@x402/fetch'
import { ExactEvmScheme } from '@x402/evm'
import { privateKeyToAccount } from 'viem/accounts'

const account = privateKeyToAccount(process.env.PAYER_KEY)
const onlyOurPass = (version, offers) => offers.filter((o) =>
  o.network === 'eip155:8453' && o.amount === '10000' &&
  o.asset === '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' &&
  o.payTo === '0xd68824b1386B5DF3c8503DEfEA9085EE23ab4B6F')

const pay = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [{ network: 'eip155:8453', client: new ExactEvmScheme(account) }],
  policies: [onlyOurPass],
})
const res = await pay('https://proofofstock.com/api/pass') // spends 0.01 USDC
```

A different offer throws; nothing is signed.

## What we sell, and what you get

Three routes list a price in `/openapi.json`. The cheapest buys a pass, not one call:

| Route | Price | What it buys |
|---|---|---|
| `GET /api/pass` | 0.01 USDC | a 10-minute pass: 600 units a minute for the IP that paid |
| `GET /api/history/series` | 0.01 USDC, buys a pass | one token's recorded history, up to 31 days by the day per pass; the key opens it too |
| `GET /api/key30` | 50 USDC | a 30-day key: 600 units a minute shared across all your IPs; does not renew |

What each is for is in [Pay per call or a 30-day key](/articles/pay-per-call-or-30-day-key).

Past the free minute, a refused call to a free route answers with the pass offer, so an x402 client can let that call buy the pass; the server then recognises it by your IP. An agent whose address changes needs the key. Paying never changes a free route's answer.

The key is shown once. Send a secret `X-POS-Claim` with the payment and every retry: 32 random bytes, as 64 hex characters. A landed payment is public on chain and its header can be rebuilt; the header alone never claims the key. Confirm receipt by resending both with the key in `X-POS-Key-Received`. Until then, asking again answers `409`, `not_received`, never the key. If the answer was lost, `X-POS-Reissue: 1` starts a replacement, signed by the paying wallet. Both work from any address. The key alone opens nothing: each hour the paying wallet signs a message (EIP-191) at `POST /api/key30/session`, and the session token it returns goes in `X-POS-Key`. At 50 USDC, have a person confirm the purchase; `@x402/fetch` refuses payments above $1 by default (`spendControls`).

With us, only plain key-pair wallets work; smart-contract wallets, including EIP-7702 upgrades, are refused: USDC checks their signatures by running the wallet's code (ERC-1271), which can pass a simulation and fail the real transfer.

## Failure modes an agent must handle

**A window we refuse.** `validBefore` is a hard deadline on chain. Our rules count the seconds left before it:

- at most 300 when the request arrives;
- at least 45 when the request arrives, so sign for 60 or more;
- at least 30 when we broadcast.

Sign for 120 seconds, never longer. A `validAfter` still in the future fails too, so check your clock. Outside these rules the answer is a `402` that says why: we sent nothing, though until `validBefore` passes anyone holding the signature could still settle it.

**A settle failure.** If a request carrying a payment fails (a 5xx, a timeout, a dropped connection), the USDC may have moved. Do not sign again: send the same request with the same header after 30 seconds. If it is broadcast but unconfirmed, we answer `402` with `pending: true` and the hash; resend the same header every 10 to 15 seconds. A client that signs a fresh payment meanwhile gets `429`, `a purchase from here is being settled`, and nothing is taken. Once the transaction lands, the pass is granted even if you stop asking. With no hash and `validBefore` passed, read `authorizationState(from, nonce)` on the USDC contract: `false` means nothing moved, and you may sign again.

**A reverted settlement.** A verified payment can still fail on chain, say if the payer moves the USDC away. The payer's wallet then gets `429`, `this payer's last settlement failed on chain; it can buy again later`, for 30 minutes. Selling stops for everyone only when settlements from many different payers fail within an hour for a reason on our side.

**Double charges.** We settle each authorization once, on any route; a resend is answered from our record, and the same pass payment from another IP gets `this payment has already been used`. If another transaction used the nonce first, such as a second authorization the payer signed with the same nonce, the payment is dead: sign a fresh one. If we had already sent yours, the 30-minute wait applies.

**Refunds.** The protocol has none. We refund by hand: if your USDC moved and you got nothing for it, write to hello@proofofstock.com with the transaction hash.

## How to check it yourself

Run the `curl` and compare its fields with the JSON above. Client code and every refusal we send: [Pay per call](/docs/how-to/pay-per-call.md).

x402 does not make a payment safe, only small, explicit and checkable before you sign.
