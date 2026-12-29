---
slug: tokenized-stocks-agent-economy
h1: "The agent economy meets tokenized stocks: what changes when software holds the wallet"
title: "The agent economy meets tokenized stocks: what changes when software holds the wallet · Proof of Stock"
description: "When an AI agent buys a tokenized stock, nobody is required to check the ticker, the market hours or the pool first. Which checks replace that person."
published: 2026-12-25
updated: 2026-12-29
---

When an AI agent buys a tokenized stock from its own wallet, nothing requires a person to look at the trade first, so a fake ticker, a closed US market or a thin pool can go unnoticed. Those checks have to move into the agent's path, as answers a program reads before it signs the transaction that moves the funds.

*Published 25 December 2026. Counts as of 24 December 2026.*

A tokenized stock is a token its issuer ties to a listed share. "Agent economy" means software that holds funds, pays and trades within limits a person set.

## What is real today

**Tokenized stocks on Base.** Coinbase issues tokenized stocks on Base, its Ethereum layer 2. Base's specification names Coinbase as the issuer, licensed by the Abu Dhabi Global Market's regulator, and says the tokens are offered under Regulation S, only to persons in eligible jurisdictions outside the United States ([Base docs](https://docs.base.org/specifications/b20/tokenized-stocks-on-base)). The first tokens went live in late August 2026 ([Decrypt](https://decrypt.co/376393/coinbase-tokenized-stocks-base-ethereum)). Coinbase's published list held 569 records, of which 247 were tokens created on chain.

**Stock tokens on Robinhood Chain.** Robinhood Chain, a layer 2 built on Arbitrum, went live on public mainnet on 1 July 2026 ([The Block](https://www.theblock.co/post/406918/robinhood-chain-goes-live-mainnet-alongside-24-7-tokenized-stocks-lighter-perps-planned-crypto-agentic-trading)). Robinhood's docs call its Stock Tokens debt securities of Robinhood Assets (Jersey) Limited, with economic exposure to US shares and ETFs but no rights in them, not offered to US persons ([Robinhood docs](https://docs.robinhood.com/chain/stock-tokens/)). Robinhood's list held 216 tokens.

**Wallets that agents control.** Coinbase's developer platform launched Agentic Wallets in February 2026 ([The Block](https://www.theblock.co/news/business/2026-02-11-coinbase-rolls-out-ai-tool-to-give-any-agent-a-wallet-389524)). Its current Wallet MCP, a tool server (MCP, below), lets the agent send tokens, swap and pay for APIs in USDC, a dollar stablecoin. In agent-wallet mode, actions run without per-action approval, within a rolling 24-hour USD limit the user sets, and "your agent cannot raise its own limit" ([Coinbase developer docs](https://docs.cdp.coinbase.com/agentic-wallet/welcome)). Robinhood's Agentic Trading, in beta since 27 May 2026, is a brokerage account, not a wallet: an agent connects through Robinhood's MCP servers to a separate account holding only the funds put into it, and at launch it trades listed shares, not Stock Tokens ([Robinhood newsroom](https://robinhood.com/us/en/newsroom/robinhood-is-now-open-to-agents/)).

**A way to pay per request.** x402, introduced by Coinbase in May 2025 ([The Block](https://www.theblock.co/learn/391983)), puts a price on a web request: the server answers HTTP 402 ("Payment Required") with its terms, the client signs a payment and repeats the request, and a facilitator service settles it on chain ([x402.org](https://www.x402.org/); [repository](https://github.com/x402-foundation/x402)). No account or API key is needed, only a funded wallet.

**A common way to call tools.** The Model Context Protocol (MCP) is an open standard through which many agents find and call outside tools.

Together, these let an agent find, research and buy a stock token with no person approving the trade. We have not measured how many agents do.

## What a person had a chance to catch

A decentralized exchange (DEX) pool, a contract that prices one token against another, applies no trading halts, price bands or broker checks. The other safeguards were habits: reading the issuer's name, glancing at the clock, noticing an odd price.

**Look-alikes (fake tickers).** Anyone can deploy a token with a company's name and symbol. The [Impostor Report](/impostors) on this site listed 1,277 look-alikes on Base and 4,914 on Robinhood Chain. People buy them. Purchase histories are still being read, so at least 5,792 likely real buyers on Robinhood Chain have paid at least $2.57 million for look-alikes, and at least 330 on Base at least $129,000. That is money spent, not measured loss. A likely real buyer is not the token's creator, shows no bot pattern and did not sell back within an hour. More in [What is a look-alike token?](/guides/what-is-a-look-alike-token)

**Closed-market prices.** Base's docs say the tokens trade on DEXs 24/7, while the on-chain Chainlink price feeds run 24/5 and hold their last value (the "reference" price) on weekends, holidays and thin overnight windows ([Base docs](https://docs.base.org/specifications/b20/tokenized-stocks-on-base)). On Robinhood Chain, sessions differ per token ([Robinhood docs](https://docs.robinhood.com/chain/stock-tokens/)). This article was published on Christmas Day, a New York Stock Exchange holiday ([NYSE](https://www.nyse.com/markets/hours-calendars)). A gap against a frozen reference can mean news the reference cannot show, a thin or pushed pool, or a stuck feed. The pool price alone cannot say which.

**Thin pools.** Listed does not mean buyable at size. Of the 247 tokens Coinbase had created on Base, 91 had a DEX pool that we could read. A shallow pool lets a modest order move the price far from the reference. Without a price-impact limit, an agent signs anyway.

**Corporate actions.** Both issuers handle dividends and splits with an on-chain multiplier: the token balance stays the same while the shares each token stands for change ([Base docs](https://docs.base.org/specifications/b20/tokenized-stocks-on-base), [Robinhood docs](https://docs.robinhood.com/chain/stock-tokens/)). After a 2-for-1 split each token stands for two shares, so an agent that assumes one token is one share sees a 100% premium that does not exist.

**Transfer rules.** On Base the chain enforces an issuer's transfer rules: transfers can be open, restricted or paused. A token that cannot move to the buyer is not a purchase, and a pause after it can lock the holder in. Robinhood's tokens can be paused too.

## What a pre-trade layer does

A pre-trade layer answers before the signature, in fields a program can branch on. Proof of Stock, the service behind this site, runs one as a public MCP server and read-only HTTP API, with no key.

`check_before_buy` takes a chain, a ticker or contract address and a dollar amount, plus thresholds you can change (the policy). A ticker resolves only to an exact match on the issuer's list. It returns `allow`, `deny` or `unknown`, with one entry per rule: its measured value, the threshold and the evidence. Identity comes from the issuer's own list, and the token's creation by the issuer is confirmed on chain; a look-alike is denied and the issuer's contract named. It also reports market hours and the reference's age, and checks pool depth, price impact, a simulated swap (never sent), pending multipliers and transfer rules. An `unknown` is never an `allow`, and neither is no answer (an error, a timeout or a refusal). Each answer carries `valid_until`, seconds away when it quotes a price: after it, ask again. An `allow` does not fix the price, so send the swap with a minimum output (`quote.min_received`).

The rules cover Coinbase's tokens on Base and Robinhood's on Robinhood Chain; a token on Dinari's list (Base) or Ondo's (Robinhood Chain) gets `unknown`, never `allow`. As of this article's date, a genuine Coinbase token on Base gets no `allow` under the default policy: Coinbase's token list carries no halt field and no pending multiplier, and Coinbase's separate list of announced dividends and splits does not give the new multiplier: the check shows it and does not decide on it. The answer is `unknown`, or `deny` if a rule fails. So an agent that requires `allow` buys none of them unless a person sets `strict: false`, a weaker check that lets those two rules pass unchecked. See [Why an agent checks before a trade](/guides/why-an-agent-checks-before-a-trade) and [Tokenized stocks on Base](/guides/tokenized-stocks-on-base).

The verdict is an input to the program, not a lock: to enforce it, make `allow` a condition of signing, in the code that signs or in the wallet's own policy, not only in the agent's prompt. Our [guard package](/docs/how-to/check-before-listing.md) does a narrower job: it refuses a token the issuer did not list, but does not apply every rule above. An `allow` says the token is the issuer's and the trade fits your limits; it does not say the caller may hold it or should buy it. This is a centralized service. Each verdict names its issuer list by hash, with a frozen copy, so anyone can check identity, though not price, pool or swap, without us ([About](/about)). Past the free rate the API answers 402, and an agent can pay 0.01 USDC over x402 for a 10-minute pass ([Pricing](/pricing)).

## What remains open

**Legal status.** In a July 2025 statement, speaking for herself, not the Commission, SEC Commissioner Hester Peirce wrote that "tokenized securities are still securities", and that a token without legal and beneficial ownership of the share could be a security-based swap, a derivative US retail investors cannot trade off an exchange ([SEC statement, 9 July 2025](https://sec.gov/newsroom/speeches-statements/peirce-statement-tokenized-securities-070925)). A later SEC staff statement, not a Commission rule, divides third-party tokens into custodial and synthetic ones, the latter including linked securities and security-based swaps ([SEC staff, 28 January 2026](https://www.sec.gov/newsroom/speeches-statements/corp-fin-statement-tokenized-securities-012826-statement-tokenized-securities)). Both issuers exclude US persons and restrict other jurisdictions; a pre-trade check does not decide whether an owner is eligible.

**Custody and claims.** A pre-trade check does not assess custody, redemption or solvency; each issuer's documents set what a holder can claim if the issuer fails.

**Who is liable.** If an agent buys a look-alike inside its limit, whether the loss falls on the user, the developer, the wallet provider, the venue or a check that answered wrongly is settled by no source we found. Our [terms](/terms) give the data as is, without warranty. A stored verdict, beside the agent's log, shows whether the agent followed it.

## How to check it yourself

Point an MCP client at `https://proofofstock.com/mcp` and call `check_before_buy`, or follow [Check before a buy](/docs/how-to/check-before-buy.md). A token on Base that calls itself NVDAc but is not Coinbase's contract, from the [Impostor Report](/impostors):

```bash
curl -s 'https://proofofstock.com/api/check_before_buy?chain=base&token=0x57d0e0a355bf0f818a45e3e604b9018b53639215&usd=100' \
  | jq '{decision, code, action, failed, use_instead}'
```

The answer is `deny`, `buy_denied`, `do_not_buy`, with `issuer_listed` and `not_lookalike` failed and the issuer's contract in `use_instead`. For current holdings, use [Scan](/scan).

With software holding the wallet, the check has to run every time, before it signs. Nothing here is investment or legal advice.
