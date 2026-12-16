# How it works

Who asks, what Proof of Stock checks, and what it answers. This used to be the drawing at the top of the home page
(`/#how`); that link now opens this page.

```
who asks                      Proof of Stock                                    the answer
--------                      --------------                                    ----------
AI agent    (via MCP)   ─┐                                                 ┌─▶ allow    issuer's token, rules held
Trading bot (a swap)    ─┼─▶ registry ─▶ price ─▶ liquidity ─▶ look-alikes ─┼─▶ deny     look-alike or a failed rule
Wallet app  (to sign)   ─┘                        and sell-back  and pauses └─▶ unknown  a source is stale or can't say
```

A request goes through four checks in turn and comes back as `allow`, `deny` or `unknown`:

1. **Issuer registry.** Is this exact contract on the issuer's own list? A name proves nothing.
2. **Price against the issuer's.** How far the chain's price sits from the issuer's reference price, each with its
   time and source.
3. **Liquidity and the sell-back.** Whether the pools can take your size, and what selling straight back would pay.
4. **Look-alikes and pauses.** Whether the token copies a listed one, and whether its transfers are paused.

The answer is `allow` when the token is the issuer's and every enforced rule held, `deny` when it is a look-alike or a
rule failed, and `unknown` when a source is stale or cannot say. A rule that could not be checked is never an `allow`.
The checks, their order and the reason codes are those of `evm/core/stocks/check-before-buy.mjs`; why each layer works
the way it does is in [Methodology](methodology.md).

## Three parts

- **Passport: is this the real token?** The exact contract against the issuer's own list, and the chain's price
  against the issuer's, each with its time and source.
- **Guard: check before a trade.** Allow, deny or unknown under your own policy, with every rule's evidence. See
  [Check before a buy](../how-to/check-before-buy.md).
- **Buy: you buy, in your own wallet.** For an issuer's token on Base, a link opens the exchange's own swap screen
  with the contract filled in. On Robinhood Chain no exchange documents such a link yet, so you copy the address
  instead. You pick the amount and sign in your own wallet; nothing here buys or signs for you.

## The record cannot be rewritten

Once a day a manifest of the day's files is timestamped into Bitcoin and its hash is written on chain, so a past
answer cannot be quietly changed. To check a seal yourself: [Verify an anchor](../how-to/verify-an-anchor.md).
