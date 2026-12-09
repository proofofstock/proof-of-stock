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

No accounts, no cookies and no wallets of yours. A caller can change nothing we hold: the site and the MCP server read
public registries, public chain data and issuer prices; the visit counter appends an anonymous row; and a payment
header makes the server submit the payer's own signed USDC transfer, or hand it to Coinbase's facilitator, and
nothing else. The project holds two keys and three other credentials (a facilitator API key for x402 v2, the Telegram
bot's token and the alert bot's token, see the threat model), all on the host in root-only files, each handed only to
the units that use it, by `LoadCredential`. The public repository holds no Actions secret, and the MCP registry's
signing key lives only on the owner's own machine. The keys:

- the **anchor key** writes the daily anchor mirror: it signs a transaction to its own address with zero value and
  nothing else;
- the **settlement key** (only where paid passes are on) pays the gas to submit a buyer's own signed USDC
  `transferWithAuthorization` on Base. The buyer's signature fixes the payee, the amount and the nonce, so the key
  cannot redirect or enlarge a payment, and the USDC goes to a payee wallet it does not control.

Each holds gas and nothing else, so the worst either can lose is its own gas. See
[`docs/explanation/threat-model.md`](docs/explanation/threat-model.md#what-there-is-to-take). The visit counter stores no address and sets no cookie; for an MCP
call it keeps the network's owner (an ASN and its name), looked up locally, never the address. The counter holds the address of an
MCP tool call in memory only, for at most a day, and shows it only on the owner's password-gated `/stats`; like every
request, it is also in the web server's own log for three days (`docs/legal.md`).

## Supported versions

Only the latest release, the one running at https://proofofstock.com, gets fixes.
