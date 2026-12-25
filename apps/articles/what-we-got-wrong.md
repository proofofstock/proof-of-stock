---
slug: what-we-got-wrong
h1: "What we got wrong: how Proof of Stock keeps a public record of its mistakes"
title: "What we got wrong: how Proof of Stock keeps a public record of its mistakes · Proof of Stock"
description: "How Proof of Stock records its own mistakes: dated changelog fixes, closed cases that keep their reason, written known limits, how to report one."
published: 2026-12-25
updated: 2026-12-25
requires: word-ticker-not-a-claim
---

Proof of Stock tells an AI agent whether a token contract is the one an issuer (the firm that mints the token, not the company whose share it tracks) published for a stock, and it is sometimes wrong: a badge could still say "Issuer-listed" minutes after a delisting, and we missed copies another scanner found. We write such mistakes down where anyone can read them: here is that record (a dated changelog, a case archive that never deletes a row, written known limits) and how to report an error.

## Why the errors have to be public

We are a pre-trade layer: checks an agent runs before it buys a tokenized stock. The first check, `/verify`, answers whether an address is on the issuer's list, is not on it, copies a listed token, or cannot be told. The `@proofofstock/guard` package runs such checks inside the agent's own code. An agent acts on an answer in seconds and cannot audit it first, so the cheapest way to judge us over time is to see where we went wrong before and whether the fix was said in public or slipped in.

The [changelog](https://proofofstock.com/docs/changelog.md) says what was wrong, who found it if we know, and what changed. Its Atom feed, `/changelog.atom`, shows every new entry.

## Some entries from the changelog

- **A badge said "Issuer-listed" after the issuer took the token off** (our security audit, 8 December 2026). A shared cache could keep it for up to five minutes. The badge and the look-alike lists are now cached a minute at most, as a `/verify` answer is.
- **A look-alike list could name a contract the issuer had just listed** (an outside security report, 8 December). The flag file was rebuilt on a timer, so a newly listed contract could be called "not the issuer's" until the next rebuild. Every list now drops, at answer time, any address on the issuer's fresh list. While that list cannot be read, `/denylist.json` answers with an error and `/api/impostors` gives no list for that chain, never an unchecked one.
- **A scanner found copies we missed** (8 December). Another public token scanner catalogued NVDA copies on Robinhood Chain that we had left unflagged. One was named `NVDA` with the symbol `NVDA`, and our rule treated that as a *borrowed ticker*: a symbol that only matches a ticker, which many memecoins use with nothing else pointing at the share, so we count it and leave it out of the public file. The other launched with one small pool (an on-chain market for the token) that none of our sources had seen. We added a look-alike kind for a name and symbol that are both the stock's, and an hourly sweep of new pools on Robinhood Chain.
- **A closed market read like a depeg** (our own review, 11 December). Outside the regular US session the issuer's price is the last close while pools keep trading, and our answers made the expected gap look like a token cut loose from the share's price. Every answer with a price now says whether the US market is open. The pre-trade check now answers `unknown` on such a gap rather than a refusal; a much wider gap is still refused.
- **A frozen pool set a premium on its own** (after our price audit of 5 December). A pool nobody trades keeps its last price, so its premium (the gap to the issuer's price) moved only because the issuer's price did. Such a pool is now marked `frozen`, and refused as `pool_frozen` unless a pool that is still trading shows about the same price.

## Bad data is kept, and marked

Our price readings are append-only. A stretch that turns out wrong stays on disk, and the site leaves it out of every chart and statistic. The [methodology](https://proofofstock.com/docs/explanation/methodology.md) lists each quarantined window, what went wrong and what fixed it. A hash of each day's files is timestamped in Bitcoin every night, which pins down what the files held at that moment. The files are not published, so only someone given their exact bytes can check them against that hash, as the methodology says.

## How a look-alike case closes

When we flag a contract as a look-alike, it becomes a case in a public archive. Each change is a new event: `opened`, `kind_changed`, `listed` (the issuer later listed that address) or `gone` (the case closed for a reason below). Rows are appended, never rewritten.

A closed case says why, in `gone_reason`:

- `imitated_left_list`: the stock it copied left the issuer's list;
- `no_longer_matches`: the token's name or symbol no longer copies a listed stock;
- `rule_narrowed`: our rule changed, and the token did not.

The last reason keeps our mistakes from being booked as the token's. On 26 November an outside review found one-word company names flagged that were not posing as the share, such as `Snap` with the symbol `THANOS`. The rule was narrowed so that a one-word name counts only when the symbol backs it. Those cases closed as `rule_narrowed` and stay in the archive.

## A mistake being fixed now

That narrowing did not go far enough, and we wrote that down before fixing it. Since an audit on 9 December, the methodology has carried an open known limit: a company name that is also an ordinary word, used with its own ticker, such as `Snap` with `SNAP` or `Vale` with `VALE`, is still published as a look-alike.

The fix is a new rule that stops publishing such a token. Why is `NVDA` named `NVDA` a copy, but `Snap` named `SNAP` not? NVDA is not a word, so a token calling itself that is read as pointing at the share; Snap is a word anyone might use. We keep a reviewed list of tickers that are ordinary words, names or crypto tickers, and the new rule applies only to them. A token whose name and symbol are the same such word, equal to the ticker (`Root` with `ROOT`, `Snap` with `SNAP`), becomes a borrowed ticker. These keep the claim: a corporate ending (`Snap Inc.`); any letter that is not plain ASCII after Unicode normalization, so a copy spelled with a Cyrillic letter is still caught; a short list of brands that read as the company even alone (`UBER`); and an address made to start like the issuer's own. Cases the new rule no longer holds will close as `rule_narrowed`.

None of this says such a token is fine. `/verify` still answers that it is not on the issuer's list, with `do_not_buy`. We only stop calling it a copy of the stock.

## Known limits, written down

- The methodology ends with **Known limitations**: the check of Robinhood Chain listings against the issuer's on-chain factory rests on one RPC operator (one node provider); readings are recorded every 15 minutes, not live; we name only look-alikes our own data collection has seen.
- Each `@proofofstock/guard` release now has a **Known limits** line, and the release tool refuses a version without one. One says the guard's local decision journal is tamper-evident against partial edits, not tamper-proof: an agent running as the same user can rewrite the whole journal, and the rewritten file still passes the check.
- Signed verdicts (answers signed with our key) have their own: a signature proves we said something, not that it is true.

One applies to every answer: "on the issuer's list" means only that. We answer from our last read of the list, which can be a few minutes old, and if the list itself is wrong, so are we. Price, pool depth and the issuer's transfer rules are separate checks, and none of it is investment advice.

## Closed lists of codes and actions

Every answer that decides about a token, and every error, carries a `code` and the `action` it asks of the agent, both from closed lists in the [tools reference](https://proofofstock.com/docs/reference/tools.md). `imitates` and `not_listed` ask `do_not_buy`; `list_stale` (the latest read of the issuer's list failed) asks `ask_again_later`.

A closed list makes a mistake nameable: an audit on 14 December found that a search matching only a brand or company name could come back `not_listed` / `do_not_buy`. That became its own code, `name_match`, with the action `check_before_buy`: which token is meant is the agent's to check.

## The daily exam

Once a day our public exam asks the site about every token on the issuers' lists, recent look-alikes and contracts no issuer lists, and compares each answer with the issuers' own lists. On 24 December it asked about 891 tokens and found 0 wrong answers.

Wrong answers are published in the `exam` branch of our public repository.

That is not proof the service is right: the exam catches disagreement with an issuer's list, not a copy we never saw, and none of the entries above was found by it. The [record page](https://proofofstock.com/record) shows it beside the changelog.

## How to report an error

Write to hello@proofofstock.com; for a security problem, put "security" in the subject, as the [security page](https://proofofstock.com/security) asks.

Every row of the free look-alike file, `/denylist.json`, carries a `dispute` link with its chain and address. The maintainers decide a dispute by a reviewed change to an append-only log at `/api/denylist/decisions`. A dispute that succeeds takes the flag out of the look-alike list and of every answer, and the log keeps the date and reason. On 24 December the log held 0 decisions.

Money rewards for reports have been paused since 8 December 2026, while the product changes fast; reports received before that date are paid under the terms then in force. Reports are still answered, what reproduces is fixed, and we credit you if you want.

## How to check it yourself

- Read the [changelog](https://proofofstock.com/docs/changelog.md) and search it for "audit", "outside review" or "report".
- Open the [record page](https://proofofstock.com/record) for the latest exam and the known limits.
- Ask about one address at `https://proofofstock.com/verify?chain=base&address=0x…`: the answer carries that address's whole look-alike case, with its dates.

We will be wrong again. When we find a mistake, it will be in the changelog, with a date.
