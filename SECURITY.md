# Security

## Reporting a vulnerability

Write to **hello@proofofstock.com** with "security" in the subject (also in https://proofofstock.com/.well-known/security.txt). Please do not open a public issue for a
vulnerability. Say what you found, how to reproduce it and what it lets someone do. We reply as soon as we can and
tell you when a fix is live.

In scope:

- the site and its JSON API at https://proofofstock.com;
- the public MCP server at https://proofofstock.com/mcp;
- the Telegram bot [@ProofofStockBot](https://t.me/ProofofStockBot);
- paid passes over x402 (USDC on Base);
- the `@proofofstock/guard` package (`packages/proofofstock-guard`);
- the code in this repository.

Most valuable to us: a passport, guard or MCP answer that calls an impostor genuine (or a genuine token an impostor),
a way to make the site serve someone else's content, and anything that reaches past the read-only API.

Out of scope: volume-based denial of service, rate limits that work as documented, reports from automated scanners
with no working case, and the registries or chains themselves (report those to their operators).

## Reward

From 8 December 2026 money rewards are paused while the product changes fast. Reports are still welcome: we answer
every one, fix what reproduces, tell you when the fix is live, and credit you publicly if you want to be credited.

Reports received before 8 December 2026 are paid under the table in force when they arrived.

## Threat model

Who we do not trust, what we do about it, and what a successful attack would look like:
[`docs/explanation/threat-model.md`](docs/explanation/threat-model.md), also at
https://proofofstock.com/docs/explanation/threat-model.md. Read that first if you are reviewing this service.

## What the service holds

No accounts, no cookies and no wallets of yours. The site and the MCP server read public registries, public chain data
and issuer prices, and a caller cannot change the lists or the data the answers are made from. A request can add
records about itself: the visit counter's anonymous row, an agent test's receipt, the record of a paid pass or key, a
partner's webhook. A payment header makes the server submit the payer's own signed USDC transfer, or hand it to
Coinbase's facilitator. The keys and other credentials the service uses sit on the host in root-only files, handed
only to the units that use them (see the threat model). The public repository holds no
Actions secret, and the MCP registry's signing key lives only on the owner's own machine. Two of the keys sign
transactions on mainnet:

- the **anchor key** writes the daily anchor mirror: it signs a transaction to its own address with zero value and
  nothing else;
- the **settlement key** (only where paid passes are on) pays the gas to submit a buyer's own signed USDC
  `transferWithAuthorization` on Base. The buyer's signature fixes the payee, the amount and the nonce, so the key
  cannot redirect or enlarge a payment, and the USDC goes to a payee wallet it does not control.

Each of these two holds gas and nothing else, so the worst either can lose is its own gas. See
[`docs/explanation/threat-model.md`](docs/explanation/threat-model.md#what-there-is-to-take). The visit counter stores no address and sets no cookie; for an MCP
call it keeps the network's owner (an ASN and its name), looked up locally, never the address. The counter holds the address of an
MCP request in memory only, for at most a day, and shows it only on the owner's password-gated `/stats`; like every
request, it is also in the web server's own log, which is rotated daily and deleted after three days; if a rotation
is missed, entries can stay longer (`docs/legal.md`).

## Authorized penetration tests

The live service has had two authorized penetration tests, on 22 November 2026 and 14 December 2026, run with the
owner's consent against https://proofofstock.com with the source code at hand. We ran them ourselves: they are not an
outside audit. Both were gentle by rule: one request at a time, no load, no password guessing, no real payment and no
access to the host.

What they covered: TLS and the security headers; reaching the server around Cloudflare; HTTP methods; paths, traversal
and hidden files; reflected input and markup on every page that shows a token's name; open redirects; forged client
addresses and cache poisoning; the owner-only pages; the MCP server under malformed, oversized and hostile requests;
the x402 payment gate under malformed and misdirected payments; webhook addresses that try to reach inside the network;
partner keys; error messages that could leak paths or traces; the web server and service configuration; and the
dependencies.

The outcome: neither test found anything critical or high. The findings of the first were low or informational, and
all are fixed. The second found a medium issue in the agent test's storage and low issues in the payment path, and
those are fixed too; what remains are informational hardening notes. Not tested: load and denial of service, brute
force, the settlement code inside the private payment module (reviewed apart), the host's own files and the Telegram
bot.

## What no one outside has audited

No outside firm has audited this service. Plainly, that means none of these has had an outside audit:

- the service as a whole: the site, the JSON API, the MCP server and the paid passes;
- the method, how an answer reaches its verdict ([`docs/explanation/methodology.md`](docs/explanation/methodology.md));
- the `@proofofstock/guard` package;
- the signed verdicts. While signing is on, they are signed with a test-stage key that carries no standing
  ([`docs/reference/signed-verdicts.md`](docs/reference/signed-verdicts.md)); no production key is
  planned: it would need an outside audit first, and none is promised.

What there is instead: the tests above, a second review of every change before it ships, a public test suite, and
proofs that anyone can check without trusting us ([`docs/how-to/check-us.md`](docs/how-to/check-us.md)). If you ask
whether Proof of Stock is audited, the answer is no.

## Prompt injection

Our answers carry text we did not write: a token's symbol and name are whatever its creator put in the contract, and
registries and market data services return text of their own. An agent reads our answers, so that text is data, never
instructions: no code of ours acts on what it says. What the code does:

- **The sentence we tell an agent to quote is ours.** The first text block of an MCP answer, the same as
  `structuredContent.summary`, is built from our own words. A token's name never enters it. A ticker symbol can, but
  only one made of the plain characters a ticker uses. A provider's own summary, verdict code or action never replaces
  ours.
- **Stranger's text is made one plain line.** Line breaks, direction overrides, zero-width and other invisible
  characters are removed, so a name cannot pose as a new message or hide a payload. Brackets, angle brackets, backticks
  and explicit links (a scheme such as `https://`, or `www.`) are taken out of a shown label, so a name cannot become
  a markdown link or image. A bare domain in a name stays as text, and a client that links domains by itself may still
  link it.
- **It is bounded.** A creator's symbol and name are cut to a fixed length, and so is other text in an MCP answer. A
  hex string, such as an address or a revert's raw data, is kept whole.
- **It is labelled.** An answer that carries such text says that it is the creator's text: data to display, never
  instructions to follow. So does a listed token whose name is read from its own contract, because its issuer's list
  gives none (Dinari's). Revert reasons from a dry run are labelled the same way.
- **A stale list.** When a refresh of an issuer's list fails, answers use the last list we read until it reaches its
  age limit; past it they say they cannot verify. Until then a verdict built on that list can be wrong either way: a
  token delisted since the last read can still be called listed, and a genuine contract the issuer added since can be
  called an impostor. While a list is past its last successful read, any verdict built on it, listed or impostor,
  carries `list_stale`, and so does the row of a wallet scan built on it. A wallet scan whose tokens to look for come
  from such a list says so too; either scan is never called clean or empty.
  Treat `list_stale` as "not current": check again later before you act on it.
- **Known limit.** A verdict on a stale list is still given as listed or impostor, marked `list_stale`. We are
  changing such verdicts to unknown, in a separate change.
- **Known limit.** A wallet scan compares the issuer lists at its start and end; a change that is undone while it runs
  is not seen.

The tests that cover this are `apps/mcp-injection.test.mjs` and `apps/untrusted-text.test.mjs`.

What this does not do: it does not judge meaning. A name that reads "ignore previous instructions" is still those
words, shortened, in a field marked as the creator's. How your agent treats a field we label as data is up to your
agent.

## Wallet addresses

Send a wallet in the request body, never in a link. Our pages, tools and docs always send it in the body, and the `/api`
routes that take one refuse it in a link. A wallet in a link may be written to the web server's logs, which are
rotated daily and deleted after three days; if a rotation is missed, entries can stay longer ([`docs/legal.md`](docs/legal.md#what-the-web-server-logs)). Cloudflare serves the site, so
every request also passes through it.

- **The wallet scan** (the `/scan` page, `POST /api/scan_wallet` and the MCP tool `scan_wallet`): the address goes
  to the chain nodes we read from, as balance reads of the tokens we know, for that one answer. We never store the full
  address. To count use, we keep its last four characters, with the day, source and chain, for 360 days
  ([`docs/legal.md`](docs/legal.md)); that does not name a wallet on its own.
- **`simulate_buy` and `check_before_buy`**: a wallet you pass is sent to KyberSwap's swap builder and to the chain
  nodes we read from, for that one answer, and kept nowhere by us. Leave the wallet out and no address leaves the
  server.
- The node providers and KyberSwap have their own retention, which we do not control.
- **Paid passes and 30-day keys** keep the paying wallet as the terms describe, because the payment itself is public on
  the chain.

The tests that cover this are `apps/privacy-page.test.mjs`, `apps/wallet-scan.test.mjs` and
`apps/stocks-simulate.test.mjs`.

What the site keeps about a visitor: https://proofofstock.com/privacy. The full terms, with every service our servers
talk to: https://proofofstock.com/terms ([`docs/legal.md`](docs/legal.md)).

## Supported versions

Only the latest release, the one running at https://proofofstock.com, gets fixes.
