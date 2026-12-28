---
slug: tokenized-stock-price-when-market-closed
h1: "Why a tokenized stock drifts from its reference price when the US market is closed"
title: "Why a tokenized stock drifts from its reference price when the US market is closed · Proof of Stock"
description: "Tokenized stock pools trade all weekend while the issuer's price stands still. Why a gap opens, and how an agent should read it before it buys."
published: 2026-12-25
updated: 2026-12-28
---

A tokenized stock has two prices: one in its on-chain pool, which trades around the clock, and a reference from the token's issuer, which follows the US-listed stock and can stand still when that market is shut. The pool can still move over a weekend while the reference does not, so a gap opens, and until the stock trades again no reference price tells whether it is news or noise.

## Two prices, two clocks

A tokenized stock is a blockchain token that follows one listed share. Its first price is the issuer's reference. On the Base blockchain, Coinbase publishes a net asset value (NAV) per token in its token records. On Robinhood Chain, Robinhood publishes a bid and an ask for each token. Both references track a share listed in the US. It trades in a regular session from 9:30 a.m. to 4:00 p.m. New York time, with pre-market from 4:00 a.m. and after-hours until 8:00 p.m. (5:00 p.m. on days when the regular session closes early). Some venues also trade overnight on weeknights; see below.

The second is the pool: an exchange contract (Uniswap, Aerodrome) that prices the token against, usually, a dollar stablecoin. It has no hours.

Coinbase's NAV can stand still for an hour even in the session. Robinhood quotes around the clock on ordinary weekdays, with rare interruptions; we have not checked Christmas Day. Over a weekend, both stand still.

## What the gap is

Proof of Stock, which runs this site, measures the gap as the pool's price divided by the issuer's reference, minus one (the API field `premium`). A pool at $101 against a reference of $100 is +1%; a pool at $99 is -1%. The reference is Coinbase's NAV on Base and the middle of Robinhood's bid and ask on Robinhood Chain, so the two chains' gaps are measured differently. A pool price between bid and ask is inside Robinhood's quote even if it differs from the middle (field `dex_inside_quote`). Coinbase's NAV is a total-return value that carries dividends, so it is not the share's last trade either ([methodology](https://proofofstock.com/docs/explanation/methodology.md)).

The two numbers are usually minutes apart in the session, days apart on a weekend, and neither is a promised trade price. A pool at +2% shows the price of a tiny trade. A real buy adds fees and price impact and pays more.

## What changes when the market closes

**The reference can stop.** While it stands still, every move in the pool shows up as gap.

**The pool still moves.** News, a related market or one large swap can move it.

**Less arbitrage pulls it back.** A weekend offers no live stock price to hedge against, so a gap can stay open.

## Why is the price different at night and at the weekend, and which one is right?

The token's pool trades around the clock. The issuer's reference moves only when new prices for the share reach it. When they stop, or the reference does not take them in, the two can drift apart. Neither is wrong: they answer different questions.

**Weeknights.** On some venues US stocks now trade for most of the night. [NYSE Arca's hours page](https://www.nyse.com/trade/hours-calendars), read on 27 December 2026, lists an overnight session from 9:00 p.m. to 4:00 a.m. New York time, Sunday to Thursday nights. [Blue Ocean](https://blueocean-tech.io/), a trading venue outside the exchanges, covers 8:00 p.m. to 4:00 a.m. on the same nights. So the reference can still move, but each issuer has its own rule. For Coinbase's tokens that have a price feed, [Base's docs](https://docs.base.org/specifications/b20/tokenized-stocks) say that the feed holds its last value when overnight trading is thin. They do not say how thin.

**Weekends and holidays.** After Friday's late session, which normally ends at 8:00 p.m., those two venues stay shut until Sunday evening. NYSE Arca also skips the night before a market holiday; Blue Ocean's page does not mention holidays. The pool stays open, so it can react to news before the reference does. One large order can move it too.

**Which one is right?** The pool shows what a very small trade in the token costs now; a larger order gets a worse price. The reference shows the issuer's last published value. The gap between them is a premium or a discount, and whoever trades at the pool's price accepts it. Neither tells you where the stock will open. Before you compare them, look at how old the reference is, and at a quote for your own amount.

## What the readings show

A reading is one snapshot of a token's deepest pool and its issuer's reference, taken every 15 minutes. From 9 November to 4 December 2026, across 101 tokens with both prices:

| Chain and state of the reference | Readings | Median gap (sign ignored) | Readings with a gap over 1%, either sign |
|---|---|---|---|
| Base, session, fresh NAV | 4,090 | 0.18% | 1.0% |
| Base, session, NAV held | 1,863 | 0.16% | 0.5% |
| Base, out of session, fresh NAV | 9,642 | 0.17% | 1.4% |
| Base, out of session, NAV held | 15,574 | 0.29% | 20.1% |
| Robinhood Chain, session, quote live | 34,771 | 0.23% | 6.1% |
| Robinhood Chain, session, quote held | 546 | 0.11% | 0.9% |
| Robinhood Chain, out of session, quote live | 86,264 | 0.22% | 6.2% |
| Robinhood Chain, out of session, quote held | 17,754 | 0.39% | 24.4% |

"Fresh" or "live" means under 30 minutes old in the regular session, 1 hour outside it; "held" is older. Readings with no gap computed, or with a halted or paused token, are left out, so the worst cases are not shown.

With a live reference the gap is about as wide in and out of session, though depth and hedging can differ. The wide tail belongs to references held out of session; the table cannot split it into news and noise. A few tokens, read many times, can weigh heavily.

We suspect errors, with gaps far above 5%, on one token in the Robinhood live-quote session row. Dropping every reading there over 5% would lower its percentage by less than one point.

## The Christmas closure

On Thursday 24 December 2026, the [New York Stock Exchange](https://www.nyse.com/trade/hours-calendars) closed early, at 1:00 p.m. New York time, with late sessions until 5:00 p.m. With Christmas Day and the weekend, the next regular session was due on Monday 28 December at 9:30 a.m., about 92 hours later.

Just after 3 p.m. New York time on 24 December, the [/now](https://proofofstock.com/now) page showed 13 Coinbase tokens on Base with a current price. Of those, 12 carried the asterisk that marks a held issuer price: the NAV was an hour or more old. The largest gap on Base was 0.50%. On Robinhood Chain, 57 tokens had a current price. Robinhood was still quoting most of them after the close, and 1 was marked held. The largest gap there was 0.97%.

None was over 1% at that moment. The table does not split out holidays such as Thanksgiving, and we have not measured here whether gaps close at the reopen.

## How Proof of Stock marks a held reference and a frozen pool

Here a reference is "held" and a pool is "frozen", though some field names say `frozen` for a held reference.

Every answer with a price carries a `market` block naming the US session: `regular`, `pre`, `post`, `closed` or `unknown` (the holiday calendar ends with 2027).

**Two flags on the passport** (one token's record, from `get_stock_passport`) test the reference's age:

- `reference_held_market_closed`: outside the regular session, more than 1 hour old. Expected, but it leaves `max_premium` unknown (below).
- `reference_held_market_open`: in the regular session, more than 30 minutes old. Worth attention.

**A closed-market note.** Outside the session, the answer's summary starts with one line, for example: "US market closed for Christmas Day: the issuer's price is Thursday's close; the pool keeps trading, so a gap is expected and is not a depeg." It does not clear the token: a [look-alike](https://proofofstock.com/guides/how-to-tell-a-fake-tokenized-stock) (a contract copying the name), a delisted or a paused token is still denied, and a gap past your limit still gets no allow. `reference_frozen_since` says since when the reference counts as stopped. It is always empty in the regular session and in an `unknown` one, so empty alone does not mean live: read the flags too.

**The `market` block, unlike the flags, counts from the close**, per token. A reference last updated no later than an hour after the close is held since the close, even if still being quoted. Updated later: live while under an hour old, then held. So a late publication can count as live, as a Coinbase NAV did on 24 December, two hours after the close.

**Frozen pools.** A pool is frozen when its price stays put for 6 hours of readings while the reference moves more than 0.5%. Unless another active pool agrees within 2%, no gap is computed, and `pool_frozen` comes with the pool's price. A still pool beside a still reference, as on a weekend, is not frozen. `pool_inactive` covers that: price unmoved for an hour or more, 24-hour volume under $1,000 or unknown.

## What an agent should do

**Read the reference's state before any price.** If the passport carries a `reference_held_…` flag, or the `market` block has a `reference_frozen_since`, the gap compares a current pool with an old price, not a mispricing that has to close. With neither, read the gap as in the session. An `unknown` session never calls a reference frozen, so the `reference_frozen` caution below does not apply; the `reference_held_market_closed` flag does.

**Check that the pool is alive.** A 0% gap between standing prices reassures nobody. Look for `pool_inactive` and `pool_frozen`.

**Quote your own size.** `simulate_buy` quotes the buy at your size and, given your wallet address, dry-runs the swap without signing it.

**Use `check_before_buy` with your limits.** It returns ALLOW, DENY or UNKNOWN, with each rule's evidence. `max_premium` is a fraction (0.01 is 1%), is measured at your size, and counts a discount as well as a premium. An unknown is never an allow. With no limit of your own, `max_premium` is 3%. Against a reference that has stopped, the rule answers in one of two ways.

- The passport carries a held flag, as it does for most of a weekend: `max_premium` is unknown with `reason: "reference_held"`, whatever the gap. So with this rule on, there is no ALLOW then. The age rule is unknown too once the reference passes the default `max_reference_age_s` of 3600 seconds: missing evidence, not evidence against the token. Set that limit yourself to get a DENY on age.
- The reference is held since the close but still under an hour old: a gap past your limit is unknown with `reason: "reference_frozen"`, up to three times your limit or 10%, whichever is larger. Past that it denies. For example, with `max_premium: 0.01` the outer line is 10%: a gap of +4% is UNKNOWN, and +12% or -12% is DENY.

So the answer gets milder as the price ages: that +12% is UNKNOWN once the reference is flagged. No `max_premium` value denies it then, so read `premium` yourself.

Waiting or buying smaller is your policy. Proof of Stock does not say whether a price is fair.

## How to check it yourself

Open [/now](https://proofofstock.com/now) for Coinbase's tokens on Base and Robinhood's on Robinhood Chain, each with its gap, its pool depth and an asterisk where the issuer's price is held. For one token, follow [Check before a buy](https://proofofstock.com/docs/how-to/check-before-buy.md) or use the [MCP server](https://proofofstock.com/mcp) (the interface agents connect to).

The pool never closes. Read its price beside the reference's time. Not investment advice.
