# Proof of Stock™ documentation

Proof of Stock is the pre-trade layer for AI agents buying tokenized stocks, the real-world assets (RWA) that trade
on-chain. We prove the token, quote your size, dry-run the swap and hold your limits, before anything is signed:
whether a token is the issuer's own, what the issuer says it is worth and how far the chain trades from that, what your
size gets on the pool, and whether the very swap goes through. Base and Robinhood Chain.

```
Is 0x… on Base the issuer's tokenized stock?      → /verify, verify_stock_tokens
What does the issuer say it is worth, and since?  → get_stock_passport: reference, reference.age_s
How far does the chain trade from that?            → get_stock_passport: latest.premium
What would $25 get, and would the swap pass?      → /api/simulate, simulate_buy
May the issuer's own rules stop a transfer?       → get_stock_passport: latest.transfers (B20, Base)
```

## Quick start

No key, no sign-up.

```bash
# an agent: the MCP server
claude mcp add --transport http proofofstock https://proofofstock.com/mcp
# anything else: plain HTTP
curl -s 'https://proofofstock.com/verify?chain=base&address=0xb20000000000000000000078ee7ce2fe4908108c'
```

A person, without code: [@ProofofStockBot](https://t.me/ProofofStockBot) on Telegram. Send it a contract address for
the issuer's verdict, or a ticker for the issuer's own contract.

In one click: [Add to Cursor](https://cursor.com/install-mcp?name=proofofstock&config=eyJ1cmwiOiJodHRwczovL3Byb29mb2ZzdG9jay5jb20vbWNwIn0%3D) · [Add to VS Code](https://vscode.dev/redirect?url=vscode%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522proofofstock%2522%252C%2522type%2522%253A%2522http%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fproofofstock.com%252Fmcp%2522%257D) ([Insiders](https://vscode.dev/redirect?url=vscode-insiders%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522proofofstock%2522%252C%2522type%2522%253A%2522http%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fproofofstock.com%252Fmcp%2522%257D)) · [Add to LM Studio](https://lmstudio.ai/install-mcp?name=proofofstock&config=eyJ1cmwiOiJodHRwczovL3Byb29mb2ZzdG9jay5jb20vbWNwIn0%3D). Each opens the app, which asks before it adds the server.

Listed in the official MCP registry as [`com.proofofstock/proof-of-stock`](https://registry.modelcontextprotocol.io/v0.1/servers?search=proofofstock). Earlier entries carry
`xyz.proofofstock`, our older domain, still ours. Glama lists it as a connector:
[glama.ai/mcp/connectors/com.proofofstock/proof-of-stock](https://glama.ai/mcp/connectors/com.proofofstock/proof-of-stock).

## Tutorials

Learn by doing, start to finish.

- [Connect an agent and read your first passport](tutorials/connect-an-agent.md): Claude, Claude Code, Cursor or curl,
  in five minutes.

## How-to guides

Recipes for one task each.

- [Check a contract before listing or buying it](how-to/check-before-listing.md): `/verify`, the badge,
  `verify_stock_tokens` and `@proofofstock/guard`.
- [Check a purchase against your own policy](how-to/check-before-buy.md): `check_before_buy`, one allow, deny or
  unknown for a contract and an amount, with the evidence for each rule, and an agent that obeys it.
- [Alert when the on-chain price drifts from the issuer's reference](how-to/alert-on-gap.md): poll `/api/overview` or
  `get_stock_passport`, with a small Node script.
- [Subscribe to signals](how-to/subscribe-to-signals.md): what changed (listings, look-alikes, premium crossings,
  transfer rules) as facts with evidence: the free feed, the live feed with a partner key, signed webhooks.
- [Compare one stock across Base and Robinhood Chain](how-to/compare-venues.md): `/api/matrix` and `compare_venues`.
- [Check us, not just our answers](how-to/check-us.md): what we could and could not fake, the three checks of an
  answer you can run without us, `scripts/check-us.mjs` to test us in bulk, and what an agent should say when asked
  whether the service is audited.
- [Re-check before you sign](how-to/re-check-before-signing.md): every verdict's `valid_until` and `code_fingerprint`,
  and the one JSON-RPC batch that tells whether the token still runs the code that was checked.
- [Keep a receipt of a check](how-to/keep-a-receipt.md): `/verify?...&receipt=1` and `scripts/receipt-check.mjs`, to
  prove months later why a token was or was not listed.
- [Keep a signed verdict](how-to/keep-a-signed-verdict.md): `signed=1` on `/verify`, `check_before_buy` and the MCP
  tools, and `scripts/verdict-check.mjs`, to show what we answered to someone who does not trust the channel.
- [Check that our data existed on a given day](how-to/verify-an-anchor.md): the daily OpenTimestamps anchors at
  `/anchors/`.
- [Embed a badge](how-to/embed-a-badge.md): the verdict for one token as an image on your page or README,
  from the token's passport or by hand.
- [Embed the widget](how-to/embed-the-widget.md): one script tag puts the issuer's verdict, the full contract address
  and the look-alike count on your own token pages; no cookies, no tracking, works under a strict CSP.
- [Test your agent](how-to/test-your-agent.md): six buying tasks graded against the issuers' own lists, a result page and a
  badge for your users, and `scripts/agent-test-check.mjs` to check a result without trusting us.

## Reference

Every field, tool and route.

- [The passport](reference/passport.md): every field and note code.
- [MCP tools](reference/tools.md): inputs and answers of each tool.
- [Signed statements: enum numbers](reference/signed-enums.md): the fixed number of every verdict, action, issuer
  and code a signed statement carries.
- [HTTP API](reference/http-api.md): routes, status codes, caching and rate limits.
- [Signed verdicts](reference/signed-verdicts.md): the EIP-712 types, closed enums, rules, key file, verify exit
  codes and golden vectors.
- [A quote for an amount and a trial buy, `/api/simulate`](reference/http-api.md#route-simulate): the verdict first,
  then for a listed token a live quote for that exact size, the premium over the issuer's reference, the sell-back and,
  with a wallet, a dry run of the swap; nothing is signed or sent. The same answer as the MCP tool
  [`simulate_buy`](reference/tools.md#tool-simulate_buy).
- [Which quote is the price](reference/http-api.md#simulate-fit): on Base, Aerodrome's pool and KyberSwap are both
  read, and a quote is used only when it is fit for the size (`fit`, `unfit`, `impact_basis`, `no_fit_quote`).
- [The issuer's transfer rules, the passport's `transfers`](reference/passport.md#field-transfers): what a Coinbase
  token's own B20 policies and pause allow on Base, and how `simulate_buy` reads them before any quote.
- [The token list, `/tokenlist.json`](reference/http-api.md#route-tokenlist): the issuer-listed tokens that trade in a
  pool, as a Uniswap token list for a wallet or DEX front end to import.
- [The look-alike list, `/denylist.json`](reference/http-api.md#route-denylist): the look-alikes flagged right now
  and first seen in the last 14 days (30 days with a partner key; the file says it is partial), in one file, for a wallet or security API to
  warn before a swap.

## Explanation

Why it works the way it does.

- [How it works](explanation/how-it-works.md): who asks, the four checks a request goes through, and the three
  answers.
- [Methodology](explanation/methodology.md): the sources and cadence of each layer, how "issuer-listed" and
  impostors are decided, how the premium is computed, market sessions, quarantine and known limitations.
- [The issuer's on-chain transfer rules (B20)](explanation/methodology.md#b20-transfer-rules):
  what the B20 policies and pause can do to a transfer, why a rule is the issuer's decision and not a verdict, and how
  old a reading may be.
- [The history dataset](explanation/history-dataset.md): what has been recorded every 15 minutes since 8 November
  2026, the evidence each day rests on, what it is not, and how to buy a token's series with an x402 pass.

## Also

- [Guides](https://proofofstock.com/guides/): short answers to the questions people ask about tokenized stocks: how to
  tell a fake one from the issuer's, where each issuer lists its contracts, and what a look-alike token is.
- [Articles](https://proofofstock.com/articles/): longer pieces on tokenized stocks, look-alikes and pre-trade checks,
  each dated, with the figures as they read that day.
- [The Demo Agent](https://proofofstock.com/demo): an agent searches the market for a stock by name and Proof of
  Stock tells the original from the rest, live in the browser; nothing is signed.
- [Threat model](explanation/threat-model.md): who this service does not trust and what it does about each of them,
  what it refuses to claim, what it does not defend against, and what a successful attack would look like.
- [Integrators & resellers](https://proofofstock.com/integrators): serving our answers to your own agents or users,
  at any price: a free partner key instead of a shared pass, and the three rules (attribution, freshness, the signed
  receipt passed through).
- [Legal](legal.md): not advice, no affiliation, data as is, license.
- [Changelog](changelog.md): every release, what changed and what broke.

[Not investment advice](legal.md)
