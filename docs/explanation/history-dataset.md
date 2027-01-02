# The history dataset: what is recorded, and how to buy it

Proof of Stock has read every issuer-listed tokenized stock on Base and Robinhood Chain every 15 minutes since
8 November 2026: the issuer's own reference price, the pools that trade the token on the chain, and how far the two
sit apart. A weekend, a market holiday or a pool that drained cannot be read back later. Nobody can rebuild this series
after the fact, because the issuers and the aggregators only ever answer with the price now. This page is for a buyer of
that history.

```
what     one token on one chain: premium over the issuer's reference, the deepest pool's liquidity,
         eligible pools, the reference's age; registry changes and look-alike cases of the same days
since    2026-11-08, both chains
cadence  one reading per token every 15 minutes; served by the hour or by the day (UTC)
route    GET /api/history/series, with an x402 pass
```

## What a reading is

Each reading is one row of `stock-peg-YYYY-MM-DD.jsonl`, whose shape is `schemas/v2/stock-peg.schema.json` in the source:

- **the reference**: the issuer's price per token. On Base, Coinbase's NAV (total return); on Robinhood Chain,
  Robinhood's token bid/ask mid. With it: when it last changed, and so its age. It holds while the exchange is closed,
  and how the chain moves against a held reference is much of what this series is for;
- **the pools**: every pool the recorder knows for the token, from DexScreener, GeckoTerminal and the chain itself,
  read at one block. A pool counts (is *eligible*) only when it is deep enough and priced against a dollar stable or
  wrapped ETH;
- **the premium**: the deepest eligible pool's price over the reference, minus 1. It is refused, and the reason
  recorded, when there is no eligible pool, no reference, or the chain and an aggregator disagree on the pool's price.

How each layer is read, and why, is in the [methodology](methodology.md).

## What the series serves

For a range of days, by the hour or by the day: how many readings there were and how many were priced; the premium's
median, min and max; the deepest pool's liquidity (median, min); the number of eligible pools (median, max); the
reference's age (median, max); the refusals by reason. Beside the points, the same days from the archive: the issuer
registry snapshots that added, removed or changed the token, and the look-alike case events of tokens imitating it.
Every field is described in [the reference](../reference/http-api.md#route-series).

The aggregates are built once a day by a job on our server from that day's file, never from many days per request.

## The evidence model

- **Each day is tied to an anchored file.** Every day of an answer names the day file its numbers were built from, by
  size and SHA-256. The same hash is in that day's anchor manifest, committed to Bitcoin through OpenTimestamps and
  mirrored on Base ([verify an anchor](../how-to/verify-an-anchor.md)). The file cannot have changed since the anchor,
  and the anchor proves when it existed.
- **A pool price read on chain is replayable.** The day file carries, for such a reading, the block, the call and the
  bytes the node returned: anyone with an archive node can ask again.
- **The issuer's reference is not.** It is an API answer nobody can ask for again. It is recorded as given, with its
  time.
- **Today is partial.** A day still being recorded is marked `partial` and is rebuilt once it has settled. Its anchor
  appears the night after.
- **Known-bad readings are left out.** A span of readings known to be wrong (for example circular prices from memecoin
  pools on 9 November, fixed the same day) is excluded from every aggregate and stays on disk as written.

## What it is not

- **Not advice and not a signal.** These are recorded observations with their time and source.
- **Not exchange quotes.** The reference is the issuer's published figure, not a trade on an exchange, and the pool
  price is a pool's mid at one block, not a price anyone could fill a size at. For a quote at your size, now, use
  [`/api/simulate`](../reference/http-api.md#route-simulate).
- **Not complete before 8 November 2026,** and not for tokens off the issuers' lists: a look-alike has no reference to
  hold it to (its case events are in the archive).
- **Not a feed.** It is history by the range. What is happening now is in the passport and `/api/overview`, free.

## How to buy

**About 0.01 USDC for a full request**: one pass pays for a token's last 15 days by the day, or its last week by the hour.
The series is sold only with an x402 pass, paid in USDC on Base, with no account and no key:

1. Ask for the range. Without a pass the answer is **402** with the offer; every check that can refuse the request
   (a bad range, an unknown token, a range with no data) comes first and costs nothing.
2. Pay the offer with any x402 client ([pay per call](../how-to/pay-per-call.md)) and retry. The same request is
   served.
3. A pass buys **31 series credits**. A day with readings of the token costs 1 credit by the day and 4 by
   the hour; a day without them costs nothing. A day older than the last 7 takes 3 times the credits, and older days have a daily limit, for all buyers and for one address or key. One request covers up to 31
   days by the day or 7 by the hour. The answer says what it cost and what is left. When the credits run out, the next
   request answers the 402 again, and a new pass buys 31 more.

The free window stays free: [`/api/archive/at`](../reference/http-api.md#route-archive-at) answers what one address
was on one day, and `/history` shows the last 7 days of the archive.

For the whole archive, a custom range or a partner arrangement, write to hello@proofofstock.com.
