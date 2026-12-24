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

## The dry run

What the home page's live example and `check_before_buy` mean by a dry run. This used to be the "How it works"
expander under the home page's live example (`/#dry-run`).

**Your size, both ways.** The buy and the sell-back are each quoted for the dollar amount you name. On Base, Aerodrome's
own quoter contract is called on chain, pinned to one block, and the answer carries that block's number and hash.
KyberSwap's router is asked beside it; it names no block, and the answer says so.

**The very swap, run.** Give a wallet address and the exact swap that wallet would sign is built and run on the chain's
node at the latest block. A revert comes back as a revert, before you sign anything. Where no quote fits your size, or
the issuer's rules refuse the wallet, no swap is run and the answer says why.

**The token's own rules fire.** The stock token's contract runs exactly as deployed: its pause, its blocklist and its
transfer rules are what the dry run is for. With a wallet address they execute: a pause or a refused wallet stops the
dry run. Only the dollars and gas the wallet lacks are put in for the run, and the dollar balance and allowance are read
back before the swap.

**Never signed, never sent.** There is no key in that path: no transaction is signed, sent or handed back. With a
wallet, that public address goes to the quote source and the chain's node, for that one answer.

**Proof in every answer.** Every answer names the issuer list it was decided against by the hash of its sorted addresses
and, where one command can do it, gives the command that computes the same hash from the issuer's own API. A quote read
on chain carries its block's number and hash, so the read can be repeated at that block.

**Not a formula.** A formula assumes a curve and a fee; it cannot see the token's transfer rules or show a revert. The
run uses the pool's own code, for your size. What neither can know: the next block; a quote holds for seconds, and the
answer says how many are left.

## The record cannot be rewritten

Once a day a manifest of the day's files is timestamped into Bitcoin and its hash is written on chain, so a past
answer cannot be quietly changed. To check a seal yourself: [Verify an anchor](../how-to/verify-an-anchor.md).
