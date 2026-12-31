# Proof of Stock™

**Proof of Stock: the pre-trade layer for AI agents buying tokenized stocks.**<br>
We prove the token, quote your size, dry-run the swap and hold your limits, before anything is signed. A public MCP
server and an npm guard with a spending policy, free, no key.

**Anyone can deploy a token called "SNDKc". Ask before your agent buys it:**

```sh
curl "https://proofofstock.com/verify?chain=base&address=0x35b76a8fbfbac68c449a4a4a8d1bcda0d486f703"
```

```jsonc
// shortened
{ "listed": false,
  "impostor": { "kinds": ["registry_symbol"], "imitates_symbol": "SNDKc",
                "listed_address": "0xb200000000000000000000397293cb8cda9a10c5" } }
```

Not on Coinbase's list, and it copies a listed ticker: do not buy it. `listed_address` is the contract the issuer
listed. Free, no key. From Claude Code: `claude mcp add --transport http proofofstock https://proofofstock.com/mcp`

<p align="center"><a href="https://proofofstock.com/demo"><img src="docs/assets/readme/demo-agent.gif" width="720" alt="The Demo Agent searches Base for Amazon, finds six tokens that call themselves AMZN, asks Proof of Stock which one Coinbase listed, and buys only that one in a simulated swap"></a><br><sub>Six tokens call themselves AMZN. The agent asks us which one the issuer listed, and buys only that one. <a href="https://proofofstock.com/demo">Try the Demo Agent</a>.</sub></p>

[![CI](https://github.com/proofofstock/proof-of-stock/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/proofofstock/proof-of-stock/actions/workflows/ci.yml)
[![npm: @proofofstock/guard](https://img.shields.io/npm/v/@proofofstock/guard)](https://www.npmjs.com/package/@proofofstock/guard)
[![npm provenance: @proofofstock/guard](https://img.shields.io/badge/npm-provenance-blue?logo=npm)](https://www.npmjs.com/package/@proofofstock/guard#provenance)
[![Public exam](https://img.shields.io/endpoint?url=https%3A%2F%2Fproofofstock.com%2Fapi%2Fexam%2Fbadge.json)](https://github.com/proofofstock/proof-of-stock/tree/exam)
[![Proof of Stock MCP connector: tool definition quality and endpoint health on Glama](https://glama.ai/mcp/connectors/com.proofofstock/proof-of-stock/badges/score.svg)](https://glama.ai/mcp/connectors/com.proofofstock/proof-of-stock)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/proofofstock/proof-of-stock/badge)](https://scorecard.dev/viewer/?uri=github.com/proofofstock/proof-of-stock)

## At a glance

Anyone can deploy a token called "NVIDIA" in a minute, and look-alikes of the issuers' stock tokens keep appearing
on the same chains. An agent that buys by name buys whichever it finds first. The live list of the ones we flagged is at
[proofofstock.com/history](https://proofofstock.com/history).

**Before your agent buys, four things.** Is this stock token the real one: the issuer's own list on Base (Coinbase)
and Robinhood Chain (Robinhood), named by its hash. What your size gets: a quote from the pool, on Base at a block.
Does the very swap go through: with a wallet address, a dry run, never signed or sent. Is it inside your limits: the
guard's spending policy, in your agent's own code. Tokenized stocks are a kind of real-world asset (RWA); we check stocks only,
not bonds, funds or commodities.

We are a centralized service, and that is why a verdict comes with the issuer list it was decided against, for you to
check without us. The chain is
not here so that we can be trusted: it is here so that we cannot rewrite yesterday.

**Check us first:** every day a public exam asks the live service every token on both issuers' lists plus the week's
look-alikes, and grades the answers against the issuers' own data. The reports are in the
[`exam` branch](https://github.com/proofofstock/proof-of-stock/tree/exam).

<details>
<summary><b>Build log</b>: what shipped when</summary>

The code is developed in a private repository and exported here at each release (look-alike rules and data collectors
added after 30 December 2026 are not published), so this repository's own history is short. The dated record is [CHANGELOG.md](CHANGELOG.md); in one line per release:

| Date | Release | What shipped |
|---|---|---|
| 2026-11-08 | 0.1.0 | The passport, the price recorder (every 15 minutes), the impostor list and the public site |
| 2026-11-10 | 0.2.0 | `/verify`, the embeddable badge, MCP `verify_stock_tokens` and `list_recent_impostors`, the agent guard with an AgentKit action |
| 2026-11-10 | 0.3.0 | Documentation at `/docs/`, `/llms.txt`, the Base ↔ Robinhood premium matrix |
| 2026-11-11 | 0.4.0 | The case archive; the guard trusts only a well-formed answer |
| 2026-11-11 | 0.5.0 | The source is public (this repository) |
| 2026-11-12 | 0.5.1 | The public exam on the landing page; descriptions for every MCP tool argument |
| 2026-11-14 | 0.6.0 | A written threat model; the guard published through CI, not from a laptop |
| 2026-11-15 | 0.7.0 | Paid passes over the free rate, paid in USDC on Base over x402 |
| 2026-11-20 | 0.8.0 | Payment alarms reach Telegram; look-alikes found by symbol search across DEX aggregators |
| 2026-11-24 | 0.9.0 | Ten MCP tools; a Telegram bot, @ProofofStockBot; `/api`, every call with its price; tabs on every page; a badge to embed from each passport; paid passes over x402 v2 too; a Bankr skill in review |
| 2026-11-28 | 0.10.1 | proofofstock.com is the site; proofofstock.xyz keeps answering machine paths; guard 0.4.0 asks .com by default |
| 2026-11-28 | 0.10.0 | `simulate_buy`, a dry run of a buy before spending; the issuer's B20 transfer rules on Base; list locks: a listed record needs the issuer's factory on chain; a kill switch off our host; `/tokenlist.json` and `/denylist.json`; the agent test; pool depth on every passport; the Demo Agent at `/demo`; alerts when npm or the MCP registry lag behind |
| 2026-12-07 | 0.11.0 | Robinhood Chain pool mid and token pause, guard 0.4.1 refuses another issuer's token, methodology written from the code, the new mark |
| 2026-12-24 | 0.12.0 | Pricing page and passes, impostor digest, scan by the dollar, guard alerts, one page edge |

</details>

<table>
  <tr>
    <td width="50%"><a href="https://proofofstock.com/?chain=base&amp;address=0x35b76a8fbfbac68c449a4a4a8d1bcda0d486f703"><img src="docs/assets/readme/impostor-sndkc.png" width="400" alt="A contract named SNDKc that is not on the issuer's list"></a><br><b>An impostor.</b> Calls itself SNDKc; the issuer never listed it and its factory never made it.</td>
    <td width="50%"><a href="https://proofofstock.com/?base=NVDAc"><img src="docs/assets/readme/passport-nvda.png" width="400" alt="Passport of NVDAc on Base: issuer-listed, made by Coinbase's token factory, issuer and on-chain price, transfers open, pool depth"></a><br><b>A token passport.</b> NVDAc on Base: on Coinbase's list, made by its factory, transfers open, priced against the issuer.</td>
  </tr>
  <tr>
    <td><a href="https://proofofstock.com/agent-test"><img src="docs/assets/readme/agent-test.png" width="400" alt="Agent test result: passed six of six buying tasks"></a><br><b>The agent test.</b> Six buying tasks for your bot; a result page and a badge.</td>
    <td><a href="https://proofofstock.com/history"><img src="docs/assets/readme/look-alikes.png" width="400" alt="Table of look-alike tokens flagged this week"></a><br><b>Look-alikes flagged.</b> The weekly list; every one also in <a href="https://proofofstock.com/denylist.json">/denylist.json</a>.</td>
  </tr>
  <tr>
    <td><a href="https://proofofstock.com/"><img src="docs/assets/readme/sealed-record.png" width="400" alt="A record sealed on its day: try to rewrite it in your browser and the seal no longer matches"></a><br><b>We can't rewrite the past.</b> Each day's record is sealed on Base and in Bitcoin.</td>
    <td><a href="https://proofofstock.com/#mcp"><img src="docs/assets/readme/connect-an-agent.png" width="400" alt="Connect card with the MCP server URL and setup for Claude Code, ChatGPT and mcp.json"></a><br><b>Ask it from your agent.</b> A public MCP server, thirteen tools, no key.</td>
  </tr>
  <tr>
    <td>
      <b>Links</b><br>
      <a href="https://proofofstock.com">Site</a> ·
      <a href="https://proofofstock.com/?base=NVDAc">Passport</a> ·
      <a href="https://proofofstock.com/verify?chain=base&amp;address=0x35b76a8fbfbac68c449a4a4a8d1bcda0d486f703">/verify</a> ·
      <a href="https://proofofstock.com/history">/history</a> ·
      <a href="https://proofofstock.com/status">/status</a> ·
      <a href="https://proofofstock.com/anchors">/anchors</a> ·
      <a href="https://proofofstock.com/api">/api</a> ·
      <a href="https://proofofstock.com/tokenlist.json">/tokenlist.json</a> ·
      <a href="https://proofofstock.com/denylist.json">/denylist.json</a> ·
      <a href="https://proofofstock.com/agent-test">/agent-test</a> ·
      <a href="https://proofofstock.com/demo">/demo</a> ·
      <a href="https://proofofstock.com/docs/">Docs</a><br><br>
      <b>MCP</b> <code>https://proofofstock.com/mcp</code><br>
      <b>MCP registry</b> <a href="https://registry.modelcontextprotocol.io/v0.1/servers?search=proofofstock"><code>com.proofofstock/proof-of-stock</code></a> (earlier entries: <code>xyz.proofofstock</code>, our older domain, still ours)<br><br>
      <b>Contact</b> <a href="mailto:hello@proofofstock.com">hello@proofofstock.com</a>
    </td>
  </tr>
</table>

Proof of Stock tells you whether a tokenized-stock contract is the issuer's own. It looks the exact address up in the
issuer's registry: Coinbase's for Base, Robinhood's for Robinhood Chain. A name or a symbol proves nothing, so tokens
that copy a listed symbol are flagged and pointed at the listed contract.

For a listed token it also shows the issuer's price, how old that price is, and how far the deepest on-chain pool
trades from it.

It is for:

- **people buying stock tokens**, who want to check a contract before they buy;
- **agent builders**, whose agents need the same check before a swap.

Live at **[proofofstock.com](https://proofofstock.com)**. Documentation: [proofofstock.com/docs](https://proofofstock.com/docs/).

## Use it

No key and no sign-up for any of these, within the free limit.

| | |
|---|---|
| **Site** | [proofofstock.com](https://proofofstock.com): paste an address or type a ticker. |
| **Demo Agent** | [proofofstock.com/demo](https://proofofstock.com/demo): an agent searches the market for a stock by name, and Proof of Stock tells the original from the rest, live in the browser. Nothing is signed. |
| **Telegram bot** | [@ProofofStockBot](https://t.me/ProofofStockBot): send it a contract address for the verdict, or a ticker for the issuer's own contract. |
| **MCP server** | `https://proofofstock.com/mcp` (Streamable HTTP, stateless). Fourteen tools: `find_stock_token`, `list_stock_tokens`, `get_stock_passport`, `verify_stock_tokens`, `scan_wallet`, `list_recent_impostors`, `compare_venues`, `verify_anchor`, `list_largest_gaps`, `get_data_freshness`, `get_address_on_date`, `simulate_buy`, `check_before_buy`, `list_recent_signals`; the names before 08.12.2026 still answer ([old tool names](docs/reference/tools.md#old-names)). |
| **JSON API** | `GET /verify`, `GET /badge.svg`, `GET /api/passport` and more. Every route and tool with what it costs: [proofofstock.com/api](https://proofofstock.com/api). Reference: [HTTP API](docs/reference/http-api.md). |
| **Token list** | [`/tokenlist.json`](https://proofofstock.com/tokenlist.json): the issuer-listed tokens that trade in a pool, as a Uniswap token list for a wallet or DEX front end to import. Never an impostor. [Reference](docs/reference/http-api.md#route-tokenlist). |
| **Look-alike list** | [`/denylist.json`](https://proofofstock.com/denylist.json): every look-alike we flag right now, on both chains, in one file, for a wallet or security API to warn before a swap. Not a token list. [Reference](docs/reference/http-api.md#route-denylist). |
| **Agent test** | [proofofstock.com/agent-test](https://proofofstock.com/agent-test): `curl -sS -X POST https://proofofstock.com/api/agent-test` gives your agent six buying tasks, graded against the issuers' own lists, with a result page and a badge. Nothing is bought. [Test your agent](docs/how-to/test-your-agent.md). |
| **Guard** | `@proofofstock/guard`, the pre-trade layer in a Node agent's own code (issuer proof and a spending policy), with a Coinbase AgentKit action. `npm install @proofofstock/guard`, no dependencies. It lives in [`packages/proofofstock-guard`](packages/proofofstock-guard/). |
| **Past the free limit** | An agent can pay for itself: a short pass in USDC on Base over x402 (v1 or v2), no account. See [Pay per call](docs/how-to/pay-per-call.md). |

In one click: [Add to Cursor](https://cursor.com/install-mcp?name=proofofstock&config=eyJ1cmwiOiJodHRwczovL3Byb29mb2ZzdG9jay5jb20vbWNwIn0%3D) · [Add to VS Code](https://vscode.dev/redirect?url=vscode%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522proofofstock%2522%252C%2522type%2522%253A%2522http%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fproofofstock.com%252Fmcp%2522%257D) ([Insiders](https://vscode.dev/redirect?url=vscode-insiders%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522proofofstock%2522%252C%2522type%2522%253A%2522http%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fproofofstock.com%252Fmcp%2522%257D)) · [Add to LM Studio](https://lmstudio.ai/install-mcp?name=proofofstock&config=eyJ1cmwiOiJodHRwczovL3Byb29mb2ZzdG9jay5jb20vbWNwIn0%3D). Each opens the app, which asks before it adds the server.

Or add it to Claude Code:

```bash
claude mcp add --transport http proofofstock https://proofofstock.com/mcp
```

Claude, ChatGPT, Cursor and raw JSON-RPC are covered in the [tutorial](docs/tutorials/connect-an-agent.md).

### Local MCP server (stdio)

The same fourteen tools as a local server on stdio, for a client that starts its servers as commands:

```bash
git clone https://github.com/proofofstock/proof-of-stock && cd proof-of-stock
npm ci --omit=dev
node apps/stocks-mcp-stdio.mjs      # or: npm run start:stdio
```

It needs no key, no data directory and no environment variable, and writes nothing to disk. The tool list, the
schemas, the argument checks and the sentence each answer opens with are the HTTP server's own code
([`apps/stocks-mcp-http.mjs`](apps/stocks-mcp-http.mjs)), run on your machine. The data comes from
proofofstock.com's public API, under the same free limit as any client:

- `verify_anchor` recomputes the manifest's SHA-256 and reads each Bitcoin proof here, from the published `/anchors/` files;
  `get_data_freshness` is computed here from `/api/status`;
- `check_before_buy`, `simulate_buy`, `scan_wallet`, `verify_stock_tokens`, `find_stock_token`, `get_stock_passport`,
  `get_address_on_date` and `list_recent_signals` ask the JSON API and are judged and worded here;
- `list_stock_tokens`, `list_largest_gaps`, `compare_venues` and `list_recent_impostors` are answered by the public API:
  their call goes to `https://proofofstock.com/mcp` and its answer comes back as it is.

Past the free limit the call comes back as the tool's error result (`isError: true`), opening with the site's own
message: a 429 with `retry_after_s` when the site gave a wait, a paid call with the site's x402 offer in
`structuredContent.x402` (its v2 `PAYMENT-REQUIRED` header decoded in `structuredContent.payment_required`).
**The local server holds no wallet and sends no payment, so it cannot pay that offer.** `structuredContent.pay_at`
names where to pay it: the address the offer is for on proofofstock.com (repeat the call there with your own x402
client and the payment). On the site that payment buys a pass, not that call alone: the same pass
`https://proofofstock.com/api/pass` sells up front, for the paying machine's IP address (IPv6: its /56), so paid from
the same machine it covers the local server's calls too. An offer that names an address off proofofstock.com is not
taken as the site's: pay nothing from it (`pay_at` is then `/api/pass`, whose own offer you pay); behind a shared NAT, VPN or hosted runner that address is
shared, and so are its free limit and its pass. An agent that pays per call from its own wallet can also call
`https://proofofstock.com/mcp` directly. A partner key, if you have one, goes in the optional `POS_KEY` variable and
is sent as `X-POS-Key`; it is the only variable read.

Ages and dates come from the site's answer (its `Date` header), never this machine's clock: an answer that carries
no time is refused rather than aged locally.

## Check us, not just our answers

An answer is worth something only if you do not have to take its word. Each of these works without trusting us, and
[Check us](docs/how-to/check-us.md) puts them on one page, with the commands:

- **The list behind a verdict.** Every answer names the issuer list it was decided against by the SHA-256 of its
  sorted addresses, with a shell command that computes the same hash from the issuer's own API, and a URL of that
  exact list frozen.
- **A receipt to keep.** `/verify?...&receipt=1` returns a record of the check that
  [`scripts/receipt-check.mjs`](scripts/receipt-check.mjs) can check again months later, after the issuer's list has
  changed. See [Keep a receipt of a check](docs/how-to/keep-a-receipt.md).
- **The issuer's factory, read from the chain.** Each issuer creates its tokens from a factory that logs every one.
  We read those logs from finalized blocks (`issuer_factory` in each answer, with the block and the transaction), and
  a record on the issuer's list counts as listed only when that factory created it; on Base a second RPC must confirm
  it and the address must carry Coinbase's pinned prefix. A record the chain does not back is held with no verdict, so
  a verdict never rests on the issuer's HTTP list alone, and a new listing turns listed some minutes after its
  creation. Today's counts are on [the status page](https://proofofstock.com/status).
- **A kill switch off our host.** A Cloudflare Worker in the owner's own account compares our list with each issuer's
  own once a minute. If our server would call listed something the issuer does not list, it trips, and every verdict
  route answers `503` until the owner clears it ([`deployment/KILLSWITCH.md`](deployment/KILLSWITCH.md)).
- **A guard that checks the issuer itself.** From 0.3.0, `@proofofstock/guard` reads the issuer's own list beside our
  answer and pins the Base address prefix, so our answer alone can refuse a buy but cannot make one.
- **The agent test, checked without us.** A result's receipt is rechecked and replayed by
  [`scripts/agent-test-check.mjs`](scripts/agent-test-check.mjs): the frozen issuer lists against their hashes, the
  draw from the revealed secret, the grade again.
- **Prices you can replay.** An on-chain price carries its block and the exact call; `eth_call` at that block returns
  the same bytes.
- **A public exam, every day.** Every token on the issuers' lists, plus the week's look-alikes, strangers and tokens asked on the wrong chain: questions whose right answer comes from the issuers, not from us. The reports are in the
  [`exam` branch](https://github.com/proofofstock/proof-of-stock/tree/exam).
- **An outside check, a handful of times a day.** It runs on GitHub's own runners, not on our host: it hashes each issuer's
  list straight from the issuer against our `list_proof`, and calls a passport's on-chain price evidence again at its
  block for the same bytes ([`scripts/canary.mjs`](scripts/canary.mjs)).
- **History anchored in Bitcoin.** Once a day, a manifest of the day's record files is timestamped through
  OpenTimestamps. See [Check that our data existed on a given day](docs/how-to/verify-an-anchor.md). An anchor timestamps what we said and when, not that it was true. If our server were compromised, a wrong answer would be anchored too; that is why the guard re-checks the issuer's source.

## Example

Check one address on Base. This one calls itself `SNDKc` but is not on Coinbase's registry:

```bash
curl -s 'https://proofofstock.com/verify?chain=base&address=0x35b76a8fbfbac68c449a4a4a8d1bcda0d486f703' \
  | jq '{listed, impostor, listed_on_other_chain, registry_age_s}'
```

```json
{
  "listed": false,
  "impostor": { "kinds": ["registry_symbol"], "imitates_symbol": "SNDKc", "listed_address": "0xb200000000000000000000397293cb8cda9a10c5" },
  "listed_on_other_chain": null,
  "registry_age_s": 112
}
```

`listed` is `true` only when this exact address is in the registry and the chain backs it: the issuer's factory
created it. `impostor.listed_address` is the contract the issuer actually lists. A `503` is no answer, not "not
listed": the registry could not be read, the chain does not back the record yet (its `reason` says why), or the kill
switch is tripped. More in
[Check a contract before listing or buying it](docs/how-to/check-before-listing.md).

## What it does not do

- **The site and its tools only read.** They never trade, have no accounts and no cookies, and hold no wallet of yours. The site has two keys, both on our own server, each holding only gas. The anchor key writes our daily anchor hash to Base and Robinhood Chain, from its own address, value zero; nothing you send can make it sign. The settlement key exists only for [paid passes](docs/how-to/pay-per-call.md): it submits the USDC payment a buyer signed, exactly as signed, and can neither change the payee nor the amount; the payment goes to a separate wallet it does not control.
- **The one thing here that buys is the [Buy skill](packages/buy-skill/buy-stock-token/SKILL.md),** and it runs on your own machine: only the stock you name, and in limit mode only up to the limit you sign. A wallet or key on your machine signs; our servers never see it.
- **It is not advice.** An answer is a fact about data at a stated time. See [Legal](docs/legal.md).
- **"Not listed" is not "fake".** A genuine token of another issuer answers the same. Only Coinbase on Base and
  Robinhood on Robinhood Chain are checked.
- **It is not a live quote.** On-chain prices are recorded every 15 minutes, and every answer says how old it is.
- **It is not affiliated** with Coinbase or Robinhood. Their names and tickers are their trademarks.

How the answers are computed, and the known limits: [Methodology](docs/explanation/methodology.md).

## Run the tests

Node 20 or later. A suite of a TypeScript module needs 22.18, where Node runs such a file as it is; below that it says SKIP.

```bash
npm install
npm test        # every suite, no network
npm run locks   # mutation locks: each breaks the code on purpose and needs a test to go red
```

Each lock run is ended with everything it started; `MUTATE_LOCK_TIMEOUT_MS`, `MUTATE_LOCK_TOTAL_MS` and `MUTATE_LOCK_MAX_OUTPUT_BYTES` (16 MiB by default; a run past it is no verdict) set the per-run limit, the whole-run deadline and the output cap.

To run the site locally, point it at the recorder's data and open `127.0.0.1:3005`:

```bash
STOCKS_ROOT_BASE=<dir> STOCKS_ROOT_ROBINHOOD=<dir> npm start
```

The recorder (`scripts/stocks/stock-peg.mjs --chain=base --root=<dir>`) needs outbound HTTPS to the issuer APIs,
DexScreener and GeckoTerminal.

## Layout

| Path | What |
|---|---|
| `evm/core/stocks/` | the logic, with no I/O: registries, impostors, premium, pool rules, NYSE calendar, passport, verify |
| `apps/` | the site, the JSON API and the MCP server |
| `packages/proofofstock-guard/` | the guard |
| `packages/bankr-skill/` | a skill for Bankr agents; its catalog submission is closed and it is not listed there |
| `scripts/stocks/` | the recorder (every 15 min), the impostor list (every hour), CLIs |
| `schemas/v2/` | schemas of the recorded rows, checked on every write |
| `tests/locks/` | the mutation locks |
| `deployment/` | the nginx and systemd units the live site runs on |
| `docs/` | the documentation served at [proofofstock.com/docs](https://proofofstock.com/docs/) |

## License, security, contact

- Code under the [MIT license](LICENSE).
- Look-alike rules and data collectors added after 30 December 2026 will not be published; what you need to check a listed or not-listed verdict is.
- **Data use.** The license covers the code, not the data the service serves. Use the answers in your agent or app to
  decide on a token; they are not for training or evaluating models, bulk collection into a dataset or bulk mirroring
  (copying the dataset or the history wholesale). Serving the answers onward to your own agents and users, resold or
  free, is allowed under three rules ([Integrators & resellers](https://proofofstock.com/integrators); [Use of our data](docs/legal.md#use-of-our-data)).
- **The name is not the code.** "Proof of Stock", the domains proofofstock.com and proofofstock.xyz and the badge are trademarks of the
  project's owner and are not covered by that license. Fork the code, run it, sell what you build with it. What you
  may not do is publish it under this name or badge, or let a reader think an answer came from here when it did
  not: the whole point of this service is that a verdict can be traced to who made it.
- Found a vulnerability? See [SECURITY.md](SECURITY.md). Please do not open a public issue for it.
- Contact: [hello@proofofstock.com](mailto:hello@proofofstock.com).
- What changed in each release: [CHANGELOG.md](CHANGELOG.md).
