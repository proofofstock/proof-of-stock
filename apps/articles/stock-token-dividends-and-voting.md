---
slug: stock-token-dividends-and-voting
h1: "Do stock tokens pay dividends, and do I get a vote?"
title: "Do stock tokens pay dividends, and do I get a vote? · Proof of Stock"
description: "Most of the stock tokens we read about reinvest the dividend after tax, and most give no vote. What five issuers' documents say, and how to see it."
published: 2026-12-28
updated: 2026-12-29
---

You usually get the value of the dividend, less tax and, with some issuers, less a fee. Often it does not come as cash: most of the five issuers we read use it to buy more shares, so your holding stands for a little more than before. You usually get no vote at the company's meetings; the clearest exception we found needs a holder the issuer has approved, a written request and a fee, and the issuer only has to try.

We read the issuers' own documents on 27 December 2026. What a token gives you in the first place is covered in [Do I own the stock?](/articles/do-i-own-the-stock) Robinhood has two different products: Stock Tokens on Robinhood Chain, and Classic Stock Tokens in its EU app.

## Side by side

| Token | Where the dividend goes | How you see it | Vote |
|---|---|---|---|
| Coinbase (NVDAc) | Buys more shares | Shares per token rise | Only on request, by approved holders |
| Robinhood Chain Stock Token | Buys more shares, if its final terms say so | Shares per token rise | None |
| Robinhood Classic Stock Token, EU app | Paid to you in euros | An entry in the app's history | None |
| xStocks (NVDAx) | Buys more shares | The balance rises, in the token or in the wallet's display | None |
| Ondo (NVDAon) | Buys more shares | Shares per token rise | None |
| Dinari dShare | Paid in a dollar token (USD+ in the docs); for a "wrapped" dShare, as more dShares placed inside it | A payment to your wallet; none for a wrapped dShare | None by default |

"Approved" means that the holder has passed the issuer's checks.

Sources: Coinbase's [prospectus for NVDAc](https://assets.ctfassets.net/o10es7wu5gm1/7N224uw3q8ouQcHhuzs9rx/c0326c67068da144f47db1c4b66a1ee5/Coinbase_Onchain_SPV_Ltd_-_Prospectus__NVDA__-_FSRA_VERSION.pdf); Robinhood's [prospectus](https://cdn.robinhood.com/assets/robinhood/legal/rhj_base_prospectus_supplement_09_november_2026.pdf) for Robinhood Chain and [help page](https://robinhood.com/eu/en/support/articles/corporate-actions-for-stock-tokens/) for the EU app; the [xStocks docs](https://docs.xstocks.fi/docs/dividends-and-stock-splits); Ondo's [prospectus](https://cdn.sanity.io/files/8k2tqa6n/production/49482dccf9f491b39f367098ce26de37b61fcdd9.pdf) and [docs](https://docs.ondo.finance/ondo-stocks/corporate-actions); Dinari's [dividend page](https://docs.dinari.com/docs/dividend-payments) and [terms](https://dinari.com/terms). Robinhood Chain's final terms are a short document per token; NVIDIA's say that dividends apply.

## Why no cash arrived

With a Coinbase, Robinhood Chain, xStocks or Ondo token, no payment is expected. The issuer receives the dividend, takes off tax and any fee, and buys more of the same share; on Robinhood Chain, only if the token's final terms say so. Depending on the issuer and the chain, you see this as more shares per token, a larger balance or a higher token price. A wrapped Dinari dShare brings no payment either.

A made-up example. You hold one token that stands for 1 share at $100. A dividend, after tax and fees, buys 0.01 share. The token now stands for 1.01 shares. You are no richer than before: once new buyers no longer get the dividend, the share's price normally falls by about its full amount, before any tax. The extra 0.01 share is what is left of your dividend after tax and fees.

So where the balance does not change, one token can cost more than one share. To compare the two, multiply the share's price by the shares per token, unless your wallet already scales the display.

**Where to look.**

- **Coinbase and Robinhood Chain.** The plain balance does not move. The token carries a multiplier, the number of shares it stands for, and a wallet that supports it shows the scaled number ([Base docs](https://docs.base.org/specifications/b20/tokenized-stocks), [Robinhood docs](https://docs.robinhood.com/chain/stock-tokens/)).
- **xStocks.** On Ethereum and similar chains the balance itself rises. On Solana the raw balance stays and the wallet scales it.
- **Ondo.** On Ethereum the balance stays and the token's price reflects the extra shares. On Solana and BNB Chain, wallets that support it scale the balance.

## When cash does arrive

**Robinhood's EU app** credits euros.

**Dinari** pays holders of ordinary dShares in a dollar token, once the money from the share has arrived. The wallet must be registered to an account whose owner has passed the identity checks. Very small amounts are not paid, and here the documents differ: the docs give a minimum of $0.10, the terms of December 2025 say $1 per customer. The terms also let Dinari deduct a part for its services.

## Timing can cost you the dividend

With a share, holding it on the right date is enough. Tokens differ.

- **Robinhood Chain:** you must still hold the token when the dividend is distributed. Whoever sells before that gets nothing from it, even if they held the token on the share's record date, the day the company notes who is entitled.
- **Coinbase:** the prospectus sets no fixed time for the reinvestment. If reinvesting is not lawful or practicable, the issuer may deal with the money another way.
- **xStocks and Ondo:** the docs tie the change to the ex-dividend date, the day from which new buyers of the share no longer qualify.

We found no rule on this in the Dinari or EU app documents. Trading may also pause around a dividend; the Robinhood Chain and Ondo documents say so.

## Tax comes off first

These tokens follow mostly US shares, and the US withholds tax on dividends paid to holders abroad. The documents say:

- **Coinbase:** currently 30% for holders outside the US, "unless reduced by applicable treaty", taken before the money is reinvested. The prospectus does not say how to claim a lower rate, and says the issuer will not pay you back the tax taken. The issuer also charges 5% of the full dividend, counted before tax.
- **Robinhood Chain:** the [final terms for NVIDIA](https://cdn.robinhood.com/assets/robinhood/legal/rhj_final_terms_for_tokenised_debt_securities_linked_to_nvidia.pdf) say the issuer will generally apply 30%, whatever tax treaty your country has with the US. The issuer does not refund the difference; you would have to claim it yourself, and may not be able to. The dividend is also passed on net of any fees and costs the issuer bears; the final terms name no rate.
- **Ondo:** the [docs](https://docs.ondo.finance/ondo-stocks/fees-and-taxes) give 30%, because the tax rules look at the issuer, a British Virgin Islands company.
- **Dinari:** 30% for customers outside the US. A form can ask for a treaty rate, but the [taxes page](https://docs.dinari.com/docs/taxes-reporting) says the full 30% may still be withheld; a refund is then yours to claim.
- **xStocks:** reinvested after the withholding tax that applies. We found no rate in the documents we read.
- **Robinhood's EU app:** tax may be withheld, depending on your region.

What you owe in your own country is a separate question, and it can arise even when no cash was paid. Ask a tax adviser there.

## Votes

**No vote:** the documents for both Robinhood products, xStocks and Ondo say so.

**On request:** Coinbase's prospectus lets an approved holder ask, in writing and well before a meeting, for the shares to be voted a certain way. The holder pays the issuer's fee and costs; the issuer only has to try. It need not tell you that a meeting is coming. Without the checks, the usual case after buying on an exchange, this route is closed, and we found no public way for an individual to apply.

**By agreement:** Dinari's terms say it does not support votes for token holders unless agreed in writing, and that the vote stays with Dinari or its custodian. Its [documentation on US customers](https://docs.dinari.com/docs/us), a separate product, mentions voting notices by email.

Ondo's approved holders have a vote of another kind, on what to do if the issuer itself defaults: see [What happens if the issuer goes bankrupt?](/articles/stock-token-issuer-bankruptcy)

## Stock splits

In a split a company turns each share into several cheaper ones; a reverse split does the opposite.

- **Coinbase, Robinhood Chain and xStocks** use the same mechanism as for dividends.
- **Robinhood's EU app and Dinari** change the number of tokens you hold.
- **Ondo's** docs say trading can pause around a split. How the token is adjusted is left to the issuer.

## How to check it yourself

1. **Make sure the token is the issuer's.** Open our page for the share, such as [/token/NVDA](/token/NVDA), and compare the whole contract address with that of your token. It covers Base and Robinhood Chain, not xStocks; for the rest see [the first step here](/articles/do-i-own-the-stock). A copy is not the issuer's token.
2. **Read the shares per token.** For a Coinbase or Robinhood Chain token, open its "Full passport" on that page and look for "multiplier", the issuer's figure: 1.01 means 1.01 shares per token. No line means that the issuer's current figure is exactly 1, and "unknown" means that the issuer gave no figure. For a Coinbase token, go back to the share's own page from step 1, such as [/token/NVDA](/token/NVDA): the token's card there, not the full passport, has a line "Dividends and splits" with what Coinbase has announced and not yet applied, with its dates, from Coinbase's [list of corporate actions](https://api.coinbase.com/v1/tokenized-stocks/corporate-actions). It does not give the new number of shares per token, and not every change is announced ahead. For Ondo's tokens the full passport never shows the "multiplier" line: see "Shares Per Token" on its own page, such as [NVDAon](https://app.ondo.finance/assets/nvdaon).
3. **Compare before and after.** Note that number (or that there was no line), or your wallet's balance for xStocks, before and after a dividend.
4. **Search the prospectus or terms** for "withholding", "dividend", "distribution" and "voting". For Robinhood Chain, open your token's final terms too.

Not legal, tax or investment advice.
