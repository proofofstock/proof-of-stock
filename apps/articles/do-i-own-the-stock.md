---
slug: do-i-own-the-stock
h1: "I bought a stock token. Do I own the stock?"
title: "I bought a stock token. Do I own the stock? · Proof of Stock"
description: "Usually you do not own the share itself. What you hold instead, who stands behind it, and how five issuers' own documents differ."
published: 2026-12-28
updated: 2026-12-28
---

Usually not: buying a stock token does not make you a shareholder of the company whose name is on it. You hold a right described in the token issuer's own documents, and that right differs from issuer to issuer. The one exception we found is Dinari's separate product for US customers, which Dinari's docs describe as a record of real ownership, without saying what exactly you can claim.

We checked the documents of five issuers on 27 December 2026. Where documents are per token, we read NVIDIA's. This page says what each one says you hold and who owes it to you. Dividends, votes and an issuer's failure have their own pages, linked below.

## What a stock token can be

**An interest in a trust.** One party holds shares for the benefit of others, and your token stands for a part of them.

**A secured debt.** The issuer owes you a sum that follows the share's price. It buys shares and pledges them, so that they can be sold to pay you. You are a creditor, not a shareholder. The documents call this a tracker certificate, a debt security or a structured note.

**A contract with the app.** You and the company behind the app agree that it pays you according to the share's price. This is a derivative.

**A right to sell the token back.** The company keeps the share and promises to buy the token from you at the share's value, less costs.

**A record of a real share.** A broker holds the share in an account opened for you, and the token is a second record of it.

## What each issuer's document says

| Token | What you hold | Your claim is against | How it turns back into money |
|---|---|---|---|
| Coinbase (NVDAc), on the Base blockchain | An interest in shares held on trust ([prospectus](https://assets.ctfassets.net/o10es7wu5gm1/7N224uw3q8ouQcHhuzs9rx/c0326c67068da144f47db1c4b66a1ee5/Coinbase_Onchain_SPV_Ltd_-_Prospectus__NVDA__-_FSRA_VERSION.pdf), 4 August 2026) | The shares held on trust by Coinbase Onchain SPV Ltd | Shares, dollars or a stablecoin, but see "Who may redeem" |
| Robinhood Stock Token, on Robinhood Chain | A secured debt security ([prospectus](https://cdn.robinhood.com/assets/robinhood/legal/rhj_base_prospectus_supplement_09_november_2026.pdf) as supplemented on 9 November 2026) | Robinhood Assets (Jersey) Limited, up to the property pledged for that token | Cash, normally through an approved firm |
| Robinhood Classic Stock Token, in the EU app | A derivative contract ([key information document](https://cdn.robinhood.com/assets/robinhood/legal/stock_tokens_kid_eu.pdf), 1 July 2026) | Robinhood Europe, UAB | Sell back in the app |
| xStocks (NVDAx) | A tracker certificate, a form of debt ([base prospectus](https://cdn.prod.website-files.com/655f3efc4be468487052e35a/6a748b81c9b1aca19a11c102_Backed_Assets_Base%20Prospectus_20260727.pdf) dated 8 May 2026; the file name shows a later date) | Backed Assets (JE) Limited, up to the property pledged for that token | Cash or, if the issuer chooses, cryptocurrency, after identity checks |
| Ondo (NVDAon) | A tracker certificate, a form of debt ([base prospectus](https://cdn.sanity.io/files/8k2tqa6n/production/49482dccf9f491b39f367098ce26de37b61fcdd9.pdf), 11 November 2026) | Ondo Global Markets (BVI) Limited, up to its pledged property | A stablecoin, after identity checks |
| Dinari dShare, outside the US | A right to sell the token back ([terms](https://dinari.com/terms), 26 December 2025) | Dinari, Inc. | A stablecoin, after identity checks |
| Dinari dShare, US customers | A second record of shares in an account at a broker ([docs](https://docs.dinari.com/docs/us)) | The docs name the broker, Dinari Securities, LLC, but do not set out the claim | Not described; the token cannot currently be transferred |

A stablecoin is a token meant to stay at one dollar. Three notes:

- **xStocks' documents differ on shares.** The prospectus rules out delivery of the shares. The [xStocks docs](https://docs.xstocks.fi/docs/issuance-and-redemption/in-kind-flow-xport) nevertheless describe an exchange for shares, for clients who passed checks with both the issuer and the broker Alpaca. The prospectus is the legal document.
- **Ondo's documents differ on cash.** The prospectus allows it. The [docs](https://docs.ondo.finance/ondo-stocks/investing-and-redeeming) say that payment by bank wire is not currently supported.
- **Coinbase publishes a prospectus for each stock.** To open yours, put your token's name in place of NVDAc at the end of [this address](https://api.coinbase.com/v1/tokenized-stocks/prospectus/NVDAc). A page saying "404 page not found" means that the name is wrong or that no prospectus is listed.

## Real shares behind the token are not the same as your shares

Every issuer here, for Robinhood's EU app too, says that shares are held at a broker or custodian (a firm that keeps securities for others). But, Dinari's US product aside, the account is not in your name.

So keep two questions apart. "Is there a share behind it?" is about backing. "Is it my share?" is about your rights. The first answer can be yes while the second is no. Dinari's [FAQ](https://docs.dinari.com/docs/faqs), about its token outside the US, says both: a real share backs each token, and the buyer is not a direct shareholder.

Shares can also be lent out. The Robinhood Chain and xStocks prospectuses allow it if the token's own "final terms", a short document for each token, say so; other assets then stand in for the lent shares. The final terms of Robinhood's NVIDIA token allow it, though the prospectus says no lending agreement had been signed at its date. Coinbase's prospectus says the custodian holding the shares is not permitted to lend them.

## In Robinhood's EU app or in your own wallet

**In Robinhood's EU app**, the token stays in the app. It cannot be transferred, and you leave by selling it back.

**In your own wallet**, you can hold the token and send it, within the limits each document sets. But the issuer does not know you yet. To hand the token back for money, called redeeming, you need to pass identity checks. That holds for Coinbase, Robinhood Chain, xStocks, Ondo and Dinari's tokens outside the US. With Coinbase and Robinhood Chain the checks may not be enough: see the next section. Ondo's [docs](https://docs.ondo.finance/ondo-stocks/secondary-market-restrictions) say plainly that a second-hand buyer who cannot pass them may be unable to redeem.

Until you can redeem, your way out is a buyer in the market, at whatever price that buyer pays.

**Coinbase's tokens add one more rule.** A legal register, updated from blockchain data but kept separately, decides who has legal title to the token, which is not title to the shares. Until you pass the checks the issuer is the registered owner on your behalf. You have the economic interest, but cannot redeem or give voting instructions.

## Who may redeem, and from what amount

- **Coinbase:** its documents differ. The prospectus gives the right to holders who passed the checks and does not promise that everyone can. Coinbase's page limits redeeming to institutional partners and approved firms. We found no public way for an individual to apply, and no stated minimum for redeeming.
- **Robinhood Chain:** normally only an approved firm, an "authorised participant". A holder can go to the issuer directly if all such firms have failed or left and are not replaced, or if the issuer announces it. The NVIDIA final terms set no minimum investment.
- **xStocks:** at least $5,000 when dealing with the issuer ([docs](https://docs.xstocks.fi/docs/frequently-asked-questions)).
- **Ondo:** at least $1 ([docs](https://docs.ondo.finance/ondo-stocks/investing-and-redeeming)).
- **Dinari, outside the US:** the terms give no figure, but let Dinari set minimum and maximum sizes and delay a buy-back.

## Your country matters

Every token here that you can hold in your own wallet and transfer excludes US persons. Dinari serves US customers only through its separate product. Each issuer also lists other places it does not serve, and the lists differ. Being able to buy on an exchange does not mean the issuer will accept you later.

## How to check it yourself

1. **Confirm whose token it is.** Open our page for the share, such as [/token/NVDA](/token/NVDA) (change the ticker at the end), and compare the whole contract address with that of your token. It lists Coinbase's and Dinari's tokens on Base, and Robinhood's and Ondo's on Robinhood Chain. For xStocks and for other chains, start from the issuer's own page for the token, such as [NVDAx](https://assets.backed.fi/products/nvidia-xstock), or for another chain [NVDAon](https://app.ondo.finance/assets/nvdaon), and ask its support if you cannot find the address there. Our [comparison of issuers](/guides/stock-token-issuers-compared) shows which names belong to whom. A copy can carry the same name and ticker, and gives you none of these rights.
2. **Find the legal issuer.** Its full name is at the start of the prospectus or terms, and is often not the brand name.
3. **Search that document** for "creditor", "beneficial interest", "redemption", "U.S. Person" and the name of your country. Not every document uses every word.
4. **Ask the issuer's support** whether it accepts holders like you. If you bought second-hand, that is, not from the issuer, assume that you are not approved yet.

Next: [Do stock tokens pay dividends, and do I get a vote?](/articles/stock-token-dividends-and-voting) and [What happens to my stock token if the issuer goes bankrupt?](/articles/stock-token-issuer-bankruptcy)

Not legal, tax or investment advice.
