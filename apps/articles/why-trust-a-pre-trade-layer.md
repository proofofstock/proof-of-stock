---
slug: why-trust-a-pre-trade-layer
h1: "Why should an AI agent trust a pre-trade layer? Track record over promises"
title: "Why should an AI agent trust a pre-trade layer? Track record over promises · Proof of Stock"
description: "Why an AI agent buying tokenized stocks should trust a pre-trade layer only as far as its public record and fail-closed defaults let it check."
published: 2026-12-25
updated: 2026-12-29
---

An agent should trust a third-party verdict only as far as it can check it: a public record of past answers, wrong ones included, and rules that refuse by default instead of guessing. Proof of Stock has no bond, no company standing behind it and no outside audit, so this page sets out the record it offers instead, its limits, and how to test it first.

## What is being trusted

Proof of Stock is a pre-trade check for tokenized stocks on Base and Robinhood Chain. It answers two questions: is this address on the issuer's own list, and should this buy go ahead at this size? An issuer is the platform that mints a token and publishes its contract list. The buy check reads Coinbase's rules on Base and Robinhood's on Robinhood Chain. For a Dinari token on Base or an Ondo token on Robinhood Chain, `/verify` names that issuer and `check_before_buy` never answers `allow`.

On Base, `check_before_buy` does not return `allow` under its default settings today (see "The rules"). On Robinhood Chain every rule rests on a read, so `allow` is possible when the buyer's wallet is in the call.

An agent that acts on an answer moves money on a third party's word. If that word is wrong, the agent's owner pays: the data comes as is, without warranty or a service level agreement.

## Three usual ways to earn trust, and why we have none of them yet

**Brand.** A known company has something to lose. Proof of Stock is an independent project. No issuer has reviewed or endorsed it.

**A bond or a stake.** Some services lock up money that is taken if they are shown to have lied. We hold no bond and no stake. We decided not to post one before there is a legal entity to answer for it, and none exists yet.

**An outside audit.** No outside firm has audited the site, the API, the method, the guard package or the signed verdicts. The [security page](/security) says so. We ran two penetration tests ourselves, on 22 November and 14 December 2026, and published what they covered and found. They are not an outside audit.

## The record

The record is young. The archive starts on 10 November 2026, so judge it as weeks of behaviour, not a history. Both parts below cover identity. The buy rules (price gap, depth, halts) have no published accuracy figure. An accuracy lab for the guard has been measuring since 15 December; its first result, with false alarms and misses, was not out on 24 December.

### A daily exam

Once a day a scheduled job in the [public repository](https://github.com/proofofstock/proof-of-stock) asks the live site about every token whose right answer can be known without us. That set is every token on Coinbase's and Robinhood's lists; the look-alikes (tokens that copy a listed token's name or symbol at another address) we flagged that week; strangers, meaning addresses never deployed and the chains' standard dollar and ETH tokens; and Base tokens asked on Robinhood Chain. The script reads those lists itself; by our definition they are the ground truth.

The exam counts both directions of error: a stranger or look-alike called listed (the costly one), and a listed token called not listed. The report, wrong answers included, goes to the [`exam` branch](https://github.com/proofofstock/proof-of-stock/tree/exam) with the hashes of its inputs, and `node scripts/exam.mjs` runs it again. On 24 December 2026 it asked about 891 tokens and found 0 wrong answers in either direction; every flagged look-alike in the set, 60, was answered as one.

Its limit: the look-alike part compares `/verify` with our own flags, so a look-alike we never flagged cannot show as a miss.

### A dated impostor archive

When our hourly run first sees a look-alike, it opens a case with that time. Each day a manifest of the day's record files, cases included, is timestamped in Bitcoin through OpenTimestamps and mirrored on Base and Robinhood Chain ([/anchors/](/anchors/)). A case changed or dropped after its anchor breaks that day's hash. Before the anchor, up to a day, our host could still write anything.

A case that an issuer's list later names is counted as our error, a false alarm, not quietly closed. From 10 November to 24 December 2026 our run opened 6,201 cases; 0 were later named by an issuer. [/record](/record) shows today's figures and [/history](/history) the cases with their dates. There were 44 daily anchors as of 24 December.

An anchor proves what we said and when, not that it was true. If our server were taken over, a wrong answer would be anchored too.

## The rules

### Closed codes and actions

Every answer about a token carries a machine-readable `code` and an `action`, such as `do_not_buy` or `ask_again_later`. Both lists are closed and published in the [tool reference](/docs/reference/tools.md), and each code has exactly one action. The words may change; an existing code keeps its meaning. A value an agent does not know is a reason to stop.

### "Unknown" instead of a guess

An unreadable source gives "cannot verify", never "not listed". A Coinbase or Robinhood list not fetched successfully for 15 minutes counts as unreadable. An empty list, or one that lost more than half its entries in one read, is treated as a failed read, not a mass delisting. A token that has just appeared on an issuer's list gets no verdict for its first six hours.

A known limit, stated on the security page: if a refresh fails, answers use the last good copy until it reaches that age limit. A "listed" verdict from that window is coded `list_stale`, action `ask_again_later`, not a buy.

### By default, no allow on a read we did not do

`check_before_buy` returns `allow`, `deny` or `unknown`, with each rule's value, limit and evidence. By default a rule that could not be checked makes the decision `unknown`, never `allow`, so an `allow` means every enforced rule was checked and passed. It says nothing about the issuer's finances or whether to buy.

On Base two rules stay unchecked: trading halts, and pending changes of the share multiplier (how much of one share each token stands for). We know of no Coinbase source for halts. Coinbase does announce dividends and splits in a public [list of corporate actions](https://api.coinbase.com/v1/tokenized-stocks/corporate-actions), and our service shows what it announces. That list does not give the new multiplier, so no rule decides on it. Not every change is announced ahead: some entries carry the same time for the announcement and the change. So once the issuer's list and record were read and no rule fails, the action is `ask_human`, also while other rules wait for the US market to open. A caller can opt into the weaker check with `strict: false`; an `allow` then names the rules that held unchecked (`allow_basis: "partly_unverified"`).

Correction, 27 December 2026: this page used to say that we knew of no Coinbase source for pending multiplier changes either.

### Known limits per release

The guard package (`@proofofstock/guard`, a library that checks on the agent's side before a buy) names four adversaries in its [README](https://github.com/proofofstock/proof-of-stock/tree/main/packages/proofofstock-guard): an outside caller, a hostile token, a compromised upstream (our API, a node, an issuer's list), and your own agent. Each line names its test, and the README lists what the guard does not stop, such as a swap sent without it. Every guard release adds a "Known limits" line to the [changelog](/docs/changelog.md), even "none new", and the release tool refuses a version without one. The [threat model](/docs/explanation/threat-model.md) does the same for the service.

## Not live yet: signed verdicts

A signed verdict lets an agent keep an answer or check it in a contract. It proves we said it, not that it is true. While signing is on, the key is a test key held by the web server, and the verify script trusts it only with `--allow-test-keys`. On 25 December 2026 signing was off on the live server. No production key is planned: it would need an outside audit first, and none is promised.

## What stays with you, the owner

**Your policy.** Spending limits, a size above which a human approves, allowed chains and issuers. Keep it where the agent cannot write it: the guard's own limits say that code which can create a guard can create one with a looser policy.

**Your read of the source.** With `crossCheck` (on by default outside a browser) the guard fetches the issuer's list itself and refuses a buy our answer calls listed when that list says otherwise. Its Base chain reads go by default to `mainnet.base.org`, which Coinbase runs. Set `rpcUrl` to a node you choose. An on-chain price reading in a token's passport (our record of that token) carries its block, the call and the returned bytes, so your node can confirm it byte for byte.

**Your rule for "unknown".** Treat `unknown`, `ask_again_later` and `ask_human` as no buy. The guard's `failOpen` lets through some buys it could not check; leave it off unless you accept that.

## How to check it yourself

1. **Run the [agent test](/docs/how-to/test-your-agent.md).** `POST /api/agent-test` gives your agent six buying tasks, each naming its chain: two whose right answer is the issuer's contract, one flagged look-alike, one address from the wrong chain or a stranger, and two companies the issuer does not list on the chain asked. The agent answers with an address or a refusal; nothing is bought or signed. `scripts/agent-test-check.mjs` checks the result without trusting us.
2. **Recompute a verdict.** A `/verify` answer carries `list_proof`: the SHA-256 of the issuer list it used and a command that fetches the list from the issuer. If the issuer has changed its list since, the hashes differ, and the exact list used is still served by its hash. See [Check us](/docs/how-to/check-us.md).
3. **Ask a past day** on [/record](/record): what an address was on that day, with the day's anchor.
4. **Read the known limits** and decide which your agent can live with.

If you find an answer that calls an impostor genuine, write to hello@proofofstock.com with "security" in the subject.

Trust a pre-trade layer as far as you can check it, and no further.
