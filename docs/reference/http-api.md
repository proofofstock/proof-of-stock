# HTTP API

Read-only JSON routes on `https://proofofstock.com`. No key, no account, no cookies; a [partner key](#route-signals) is optional, for a higher rate and the live signal feed. (`GET /api/hit` is the site's
own visit counter, [What we count](../legal.md#what-we-count); it answers 204 and is not for integrations.)

Every call with its price, the MCP tools and the paid pass on one page: [proofofstock.com/api](https://proofofstock.com/api).

**Use of our data:** use the answers in your agent or app to decide on a token; not for training or evaluating models,
bulk collection into a dataset or bulk mirroring (copying the dataset or the history wholesale). Serving the answers
onward to your own agents and users, resold or free, is allowed under three rules:
[Integrators & resellers](https://proofofstock.com/integrators). [The terms](../legal.md#use-of-our-data).

```bash
curl -s 'https://proofofstock.com/verify?chain=base&address=0xb20000000000000000000078ee7ce2fe4908108c'
```

```json
{
  "listed": true, "registries_checked": ["coinbase:base"], "chain": "base",
  "address": "0xb20000000000000000000078ee7ce2fe4908108c",
  "issuer": "coinbase", "symbol": "NVDAc", "name": "NVIDIA Corporation", "isin": "US67066G1040", "minted": true,
  "listed_on_other_chain": null, "impostor": null, "delisted_at": null,
  "registry_age_s": 120, "checked_at": "2026-11-10T15:00:00.000Z",
  "passport": "https://proofofstock.com/?chain=base&address=0xb20000000000000000000078ee7ce2fe4908108c",
  "page_by_ticker": "https://proofofstock.com/?base=NVDAc", "case": null
}
```

- [Basics](#basics)
- [`GET /verify`](#route-verify)
- [`GET /badge.svg`](#route-badge)
- [`GET /api/widget` and `/widget/frame`](#route-widget)
- [`GET /api/find`](#route-find)
- [`GET /api/passport`](#route-passport)
- [`GET` and `POST /api/simulate`](#route-simulate)
- [`GET` and `POST /api/check_before_buy`](#route-check-before-buy)
- [`POST /api/scan_wallet`](#route-scan-wallet)
- [`POST /api/scan`](#route-scan)
- [`GET /api/overview`](#route-overview)
- [`GET /api/impostors`](#route-impostors)
- [`GET /api/history`, `/api/history/cases` and `/api/history/registry`](#route-history)
- [`GET /api/history/pools`](#route-history-pools)
- [`GET /api/archive/at`](#route-archive-at)
- [`GET /.well-known/pos-eas-attesters.json`](#route-eas-attesters)
- [`GET /api/list/<hex>`](#route-list)
- [`GET /api/matrix`](#route-matrix)
- [`GET /api/status`](#route-status)
- [`GET /api/status/agents`](#route-status-agents)
- [`GET /api/exam`](#route-exam)
- [`GET /anchors/`](#route-anchors)
- [`GET /tokenlist.json`](#route-tokenlist)
- [`GET /tokenlist-impostors.json`](#route-tokenlist-impostors)
- [`GET /denylist.json`](#route-denylist)
- [`GET /api/denylist/decisions`](#route-denylist-decisions)
- [The agent test](#route-agent-test)
- [`GET /api/signals` and webhooks](#route-signals)
- [`GET /.well-known/pos-verdict-keys.json`](#route-verdict-keys)
- [Paid passes (x402)](#paid-passes)
- [`GET /api/history/series`, paid](#route-series)
- [`GET /api/key30`, the 30-day key, paid](#route-key30)
- [`POST /api/key30/session`, a session of the 30-day key](#route-key30-session)
- [Monitoring](#monitoring)

<a id="basics"></a>
## Basics

| | |
|---|---|
| Base URL | `https://proofofstock.com`. The proxy maps the domain's `/` onto the app's `/stocks/`, so `/api/find` here is `/stocks/api/find` in the app |
| Methods | `GET` and `HEAD`, except `POST` on [the agent test](#route-agent-test), on [`/api/simulate`](#route-simulate) and [`/api/check_before_buy`](#route-check-before-buy) (with a wallet), on [`/api/scan_wallet`](#route-scan-wallet) and on [`/mcp`](./tools.md), and `POST` and `DELETE` on [the webhooks](#route-signals-webhooks). Any other method is refused by the proxy (403) |
| Rate limit | 60 units in any 60 seconds per client IP (IPv6: per /56) across `/verify`, `/api/*` and `/mcp` together. A request costs 1 unit; `/api/passport` costs 3; [`/api/simulate`](#route-simulate) and [`/api/check_before_buy`](#route-check-before-buy) cost 10, or 15 with a wallet; [`/api/scan_wallet`](#route-scan-wallet) costs 15. The window slides by the second, so it is the same wherever a minute begins, and a refused request costs nothing. Over it: 429, `{ "error": "too many requests, try again in a minute" }`, `Retry-After: 60` (where paid passes are on, the refusal is instead a [402 that offers the pass](#paid-passes)). The proxy also caps 10 requests per second (burst 40) and 20 open connections per IP |
| Not rate limited by the app | `/badge.svg`, `/tokenlist.json`, `/denylist.json`, `/anchors/`, the [agent test](#route-agent-test) (it has limits of its own), the pages and their assets |
| Errors | JSON `{ "error": "<words>", "code": "<code>", "action": "<action>" }`: the [answer code and action](tools.md#answer-codes) to branch on (`bad_arguments`, `not_found`, `rate_limited`, `unavailable`, `simulation_timeout`, `payment_unknown` with its `request_id`, `pass_no_credits`, `payment_required`, `refused`); a 402 is x402's own body and reads as `payment_required` / `buy_pass`. A passport, a `/verify` result and `/api/find` carry their decision as `code` and `action` too. 400 bad input, 404 unknown path (`{ "error": "not found" }`), 503 no verdict (a registry not loaded yet or stale, a record [held by the list locks](#route-verify), or the [kill switch](#kill-switch)), 500 `{ "error": "internal error" }`. Error texts are fixed public sentences; internal causes are never returned. What the proxy answers itself (400, 403 a method, 404, 405, 413 a body over the cap, 414, 429 its per-second cap, 500 and 502 to 504 the app not answering) is the same shape with the code its status means; a 5xx of the proxy on a request that carried a payment (`X-PAYMENT` or `PAYMENT-SIGNATURE`) is `payment_unknown` / `do_not_pay_again` with the payment sentence and no `request_id`: the payment may have settled before the app failed, so never pay again on it |
| Freshness | Every answer comes from memory. The server rereads the issuer registries and the readings every 300 s; nothing on the request path calls out, except [`/api/simulate`](#route-simulate) and [`/api/check_before_buy`](#route-check-before-buy), which ask an aggregator and a node for a live quote after the verdict from memory |
| Units | as in the [passport](./passport.md#units): premium and spread are fractions, prices USD per token, ages integer seconds |
| `chain` | `base` (Coinbase registry, chain id 8453) or `robinhood` (Robinhood registry, chain id 4663) |
| `address` | `0x` and 40 hex characters, any case; answers use lower case |

Every answer carries `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy:
strict-origin-when-cross-origin` and `X-Frame-Options: DENY`.

<a id="kill-switch"></a>
**The kill switch.** A Cloudflare Worker outside our host compares, once a minute, the list our server decides against
with each issuer's own list. If our server would call listed something the issuer does not list, it trips, and until
the owner clears it by hand every verdict route answers `503` from the switch: `/verify`, `/api/*`, `/mcp`,
`/badge.svg`, `/tokenlist.json`, `/denylist.json` and `/agent-test/*`. Treat that `503` like any other: no answer, never
"not listed". How it works and what trips it: [`deployment/KILLSWITCH.md`](https://github.com/proofofstock/proof-of-stock/blob/main/deployment/KILLSWITCH.md).

Other public paths: `/` (the page; `/?base=NVDAc` opens an issuer's token by its ticker for a person; `/?chain=base&address=0x…` opens exactly one contract), `/demo` (the Demo
Agent: an agent's search and buy, run live in the browser, with nothing signed), `/agent-test` (the agent test, for
people), `/docs/`,
`/docs/changelog.md`, `/llms.txt`, `/llms-full.txt`, and the MCP server at [`/mcp`](./tools.md).

For an agent finding the MCP server: `/.well-known/mcp.json` gives the endpoint, its transport, the tool names, the
tool to start with before a purchase (`start_with`: `check_before_buy`), the prompt names (`safe_buy`), our
entry in the official MCP registry (by its own address) and links to `/server.json`, `/openapi.json` and `/api/status`.
It is our own file: no MCP specification defines that path. `/server.json` is the file we publish to the registry,
byte for byte.

The MCP Server Card, as SEP-2127 (MCP Server Cards, schema v1) defines it, answers at `/.well-known/mcp/server-card.json`
and at `/mcp/server-card`, the place the SEP recommends: the name, title, description and version from `/server.json`,
the endpoint (`streamable-http` at `/mcp`) with the protocol versions the server speaks, and each tool of `tools/list`
with the first sentence of its description, under `_meta["com.proofofstock/tools"]` (the SEP keeps tools out of the
card's own fields). Plain JSON, or `application/mcp-server-card+json` when asked for; readable from any origin, cached
for an hour, with an ETag that answers `If-None-Match` with a 304.

`/.well-known/ai-catalog.json` is the domain's [AI Catalog](https://ai-catalog.io/spec/) (release candidate 0.9),
served as `application/ai-catalog+json`: one entry, our MCP server, pointing to the Server Card above, with the name
and version of `/server.json`.

---

### `next` and `fix`

`/verify`, `/api/find`, `/api/passport`, `/api/simulate` and `/api/check_before_buy` carry `next`, the same steps the
MCP tools give for the same answer (the closed set and the rule that a look-alike is never named to buy, check or pick:
[the tools reference](tools.md#what-to-do-next-next-and-fix)). Steps come with a 200, with a refused ticker and with a
503 without a verdict. A 400 or 404 of these routes carries `fix`, one line that says how to fix the request, such as
"To fix: send chain (base or robinhood) and address (the 0x contract) or ticker (TSLA); if you know neither, ask
/api/find?q= with the company name."

<a id="route-verify"></a>
## `GET /verify`

Is this exact address on the issuer's registry for this chain? Also served at `/api/verify`.

A browser that opens the bare address `/verify` is redirected (302) to the check box on the home page: no parameter, an
`Accept` that prefers `text/html` to `application/json`, and none of `X-PAYMENT`, `PAYMENT-SIGNATURE`, `X-POS-Claim`,
`Authorization` or `X-POS-Key`. Every other request gets the API's answer, `/api/verify` always.

```bash
curl -s 'https://proofofstock.com/verify?chain=base&address=0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
```

```json
{
  "listed": false, "registries_checked": ["coinbase:base"], "chain": "base",
  "address": "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
  "issuer": null, "symbol": null, "name": null, "isin": null, "minted": null,
  "listed_on_other_chain": null,
  "impostor": { "kinds": ["registry_symbol"], "imitates_symbol": "NVDAc", "listed_address": "0xb20000000000000000000078ee7ce2fe4908108c" },
  "delisted_at": null, "registry_age_s": 120, "checked_at": "2026-11-10T15:00:00.000Z",
  "issuer_factory": { "created": false, "factory": "0xbbbb…bbbb", "checked_to_block": 57022434, "as_of": "2026-11-10T15:00:00.000Z" },
  "case": null,
  "passport": "https://proofofstock.com/?chain=base&address=0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"
}
```

| Parameter | Required | Constraint |
|---|---|---|
| `chain` | yes | `base` or `robinhood` |
| `address` | one of the two | `0x` + 40 hex |
| `addresses` | one of the two | 1 to 50 addresses free, comma-separated, each `0x` + 40 hex. Costs ⌈n/10⌉ units of the rate limit, as MCP `verify_stock_tokens` does. 51 to 150 with a [paid pass](#paid-passes) or a key in `X-POS-Key` that [opens what a pass opens](#paid-passes), charged to the key's own minute: without either the answer is the pass's 402, saying why, and a key sent and refused is its own `401` or `403`, never a 402; the verdicts are the same either way. More than 150 is a 400 (the batch is a GET, and 150 addresses are what fits the proxy's request line) |
| `receipt` | no | `1`: with `address`, add a `receipt` to keep, never cached. See [Keep a receipt of a check](../how-to/keep-a-receipt.md) |
| `signed` | no | `1`: add a `signed_verdict` to each answer, an EIP-712 statement signed by our key (while signing is on, a test-stage key with no standing), never cached. `0` alone asks for nothing; any other value is a 400. While this server does not sign, `signed=1` or `nonce` is a 400 with `signed_verdict_refused: "signing_off"`, before any payment. See [Keep a signed verdict](../how-to/keep-a-signed-verdict.md) |
| `nonce` | no | only with `signed=1` (alone, a 400): a fresh random `0x` + 64 lower-case hex of your own, signed into the statement as `requestNonce`. It is published inside the statement: never a key |

With `addresses` the answer is `{ chain, count, listed, impostors, results[], list_proof, valid_until }`: one result per address, in
the order given, all decided against one read of the list, one `list_proof` for the batch, and the earliest `valid_until` of the results. `address` and
`addresses` together, an empty list, more than 50 or a malformed address are a 400 that says which.

The fields are documented under [`verify_stock_tokens`](./tools.md#tool-verify_stock_tokens). `listed: false` means
"not on the issuer lists read for this answer", never "fake": `checked_issuers` names those lists and `coverage_note` says so in a sentence (the passport, `simulate`, `check_before_buy` and `find` carry the same two fields or the same sentence).

An address that starts like the issuer's own (every Coinbase stock token starts `0xb2` and twenty zeros, and so can
other tokens on Base) carries `issuer_like_address`: a note that it is not on the list all the same. The start of an
address proves nothing.

Every answer also carries `list_proof` (left out of the example above): the issuer list the verdict was decided against,
its SHA-256 and a command that computes the same digest from the issuer, so you can check the verdict without trusting
us. See [`list_proof`](./passport.md#field-list_proof).

Every result carries `valid_until` (do not act on it after that time: ask again), and a listed one `code_fingerprint`
and `checked_block`: keccak256 of the token's runtime code and, for a proxy (EIP-1967, its beacon, EIP-1822 or the
legacy OpenZeppelin slot), the slot, its implementation and that code's keccak256, as read at that block or carried there with no upgrade event
since (`basis`, `slots_read_block`).
`code_fingerprint_status` says `read`, `unavailable` or `off`: with no fingerprint the answer is not bound to the code,
so read `eth_getCode` yourself or check again right before signing. Compare it with your own node before signing:
[Re-check before you sign](../how-to/re-check-before-signing.md). A receipt carries them inside its hash.

<a id="field-receipt-attestation"></a>
**A signed receipt (Base Sepolia testnet, off unless the host turns it on).** Where the host signs receipts, `receipt=1`
also returns `receipt.attestation`: an [EAS](https://attest.org) offchain attestation (EAS's offchain format, version
2) of what the receipt says, signed by our published key. Its parts: `format` (`proofofstock-eas/1`), `network`
(`base-sepolia`), `schema_uid`, `attester` (our key's address), `notice` (the fixed line: what we answered, not a
certification, audit or advice), `how_to_check`, `sig` (the attestation as the EAS SDK writes it: `uid`, `domain`,
`primaryType`, `types`, `message`, `signature`) and `easscan_url` (the same attestation in the link's fragment, opened
by base-sepolia.easscan.org in the browser). The signed data carries the token's chain, the token, the verdict
(1 listed, 2 not listed, 3 impostor), the block, the issuer, the list's SHA-256 and when it was read, the SHA-256 of
the rule text, the service version, the receipt's own `sha256` and the notice's keccak-256; `message.time` and
`message.expirationTime` are the receipt's `issued_at` and `valid_until`. The attestation is left out of the receipt's
`sha256`, and the receipt's `sha256` is inside the signed data, so the signature covers the whole receipt and every
receipt hash ever issued still holds. Beside the receipt, the answer then says `attestation_status`: `signed`, or
`refused` with `attestation_refused` (`coverage_not_definite` when the answer's `coverage_verdict` is not `definite`,
as for an address on no list read while another issuer's list is unreadable; `list_stale`, `list_too_old`,
`list_after_issue`, `issuer_not_for_chain`, `ttl_out_of_bounds`, `zero_field` when no block was read for the token,
`busy` past the signing cap, overall or for one caller, `malformed`): the receipt then goes
out unsigned and is otherwise the same. With signing off the answer is exactly what it was before, with no new field.
The keys, the schema and the notice are at [`/.well-known/pos-eas-attesters.json`](#route-eas-attesters); how to check
one offline is in [Keep a receipt of a check](../how-to/keep-a-receipt.md#a-signed-receipt). A signature proves we said
it, not that it is true.

`issuer_factory` is the second source beside the list: whether the issuer's own token factory on the chain created
this contract, read from our chain mirror. `created: true` carries the `block`, `tx` and `log_index` of the factory's
event; `created: false` carries the `checked_to_block` it was checked to; the whole field is `null` while the mirror
is catching up. On a token listed by another issuer (Ondo, Dinari) it is `{ "applies": false, "reason":
"listed_by_other_issuer", ... }`: the chain's issuer's factory says nothing about another issuer's token. Fields: [`issuer_factory`](./passport.md#field-issuer_factory).

On Base, `base_precompile` is a third source, read from Base's own infrastructure: Base's B20 factory precompile
(`0xb20f…`) recomputes the token's address from Coinbase's factory and the token's pinned salt
(`getB20Address(ASSET, factory, salt)`), with `isB20Initialized`, on two RPCs at one `block`. `state: "agree"` says
"created by Coinbase's factory at 0x4ba3…534d"; it never says who issues the stock. When Coinbase's list names an address
the precompile does not give for that factory and salt, the answer is the 503 below with `reason: "sources_disagree"`,
never listed, until two RPCs agree at a later block that the factory created it. When the precompile cannot be read
for a record it never contradicted, the answer is as without it, with `state: "unavailable"`. Fields:
[`base_precompile`](./passport.md#field-base_precompile).

**The list locks.** A record on the issuer's list counts as listed only when the chain backs it: the issuer's factory
created that address, read from finalized blocks, and on Base a second RPC confirms it and the address carries
Coinbase's pinned prefix `0xb200000000000000000000`. A record that fails is held: no verdict, a `503` with a `reason`
(table below), never `listed: true` and never `listed: false`. A genuine new listing therefore becomes listed some
minutes after its creation, not at once. The other way round, a contract the factory made that the issuer does not list
is still not listed. With `addresses`, one held address fails the whole batch with its `503`, naming it. The rule:
[methodology](../explanation/methodology.md#how-issuer-listed-is-decided).

| Status | Body | Headers |
|---|---|---|
| 200 | the result | `Cache-Control: public, max-age=300` when listed, `max-age=60` otherwise; `Access-Control-Allow-Origin: *` |
| 400 | `chain must be one of base, robinhood` or `address must be 0x followed by 40 hex characters` | CORS |
| 400 | with no `address` and no `addresses` at all: `{ "error", "example", "docs" }`, an error that shows one working request (`example`) and links this section (`docs`) | CORS |
| 503 | `{ "error": "registry unavailable", "reason": "registry_unavailable", "registries_checked", "chain", "address", "registry_age_s", "checked_at" }`: the registry was never read, or was read more than 900 s ago. The `reason` (since 11.12) tells a client this from an outage of the site itself: the issuer's list is unread, so a guard refuses it whatever `failOpen` says | `Cache-Control: no-store`, `Retry-After: 60`, CORS |
| 503 | `{ "error": "no verdict: the issuer list names this address, but the chain does not back it", "reason", "held_since", "registries_checked", "chain", "address", "registry_age_s", "checked_at", "issuer_factory" }`: the record is held by the list locks. `reason` is `issuer_prefix_mismatch` (on Base, no pinned prefix), `factory_check_unavailable` (no factory mirror we trust), `factory_conflict` (the factory never created it, or the chain took a creation back), `awaiting_factory_confirmation` (a new listing not yet seen created, or not yet confirmed by the second RPC) or, on Base, `sources_disagree` (Base's B20 precompile, read on two RPCs at one block, does not give the address for Coinbase's factory and its salt; `base_precompile` carries its answer). `held_since` is when the address first appeared on the issuer's list, or null | `Cache-Control: no-store`, `Retry-After: 60`, CORS |
| 503 | the same body for a new listing in its hold, with `error` saying which and `reason` one of `newly_listed` (on the issuer's list less than 6 hours, or since a time we do not know; a removed address added back is new again), `listing_burst` (one of more than K new addresses in one read: 50 for Coinbase, 20 for the others; held 24 hours, then the chain check) or `chain_unconfirmed` (two operators' nodes have not both shown the issuer's deployer creating it through the issuer's factory). When two operators' nodes both show its creation was not the issuer's, the `reason` is `factory_conflict`: the chain contradicts the list. Every hold answer carries `held: true` except `factory_check_unavailable` (our own mirror outage), so a client can refuse a hold reason it does not know yet. It also carries `listed_since` (when the address was added to the list, last if it was removed and added back, or null) and `hold_until` (for `newly_listed` and `listing_burst`: when that hold ends, if the chain check has passed by then). A new real listing becomes buyable after the hold ([methodology](../explanation/methodology.md#how-issuer-listed-is-decided)) | `Cache-Control: no-store`, `Retry-After: 60`, CORS |
| 503 | from the [kill switch](#kill-switch), while it is tripped | |
| 429 | rate limit | `Retry-After: 60`, CORS |

A registry the server cannot read, or a record it holds, is never answered `listed: false`.

**Another issuer on the same chain.** On Robinhood Chain the server also reads Ondo's own list (the CSV linked from
`https://docs.ondo.finance/addresses`, every 15 minutes, used for an hour after a good read). An address on it is
`listed: true` with `issuer: "ondo"`, `asset_class: "stock"` and its own `list_proof` (issuer `ondo`); in a batch that
result carries its own `list_proof` beside the batch's. Ondo's list only widens the yes: Robinhood's answer for its own
tokens is unchanged, and a look-alike flag our collector raised on a token Ondo lists is dropped. `registries_checked`
names Ondo's list when it decided the answer; while it is not fresh the answer is decided against Robinhood's alone and
`co_registries_unavailable` names Ondo's, never a `503`. No factory check is made for Ondo's tokens yet. The
`@proofofstock/guard` package does not yet accept an Ondo listing: it answers `unknown` and does not buy.

**Dinari on Base.** On Base the server also reads Dinari's dShares. Dinari publishes no keyless list (its API wants a
key), so its own record is read on chain: the set of dShares in its `DShareFactory`, and the wrapped dShares beside
them (`AAPL.dw`, an ERC-4626 over one dShare, each checked by its own `asset()`),
(`0xbce6410a175a1c9b1a25d38d7e1a900f8393bc4d`, the factory Dinari's own release file names), from the factory's
storage at one finalized block, with the factory's `isTokenDShare` asked of a sample of what was read; then a node of
another operator must give, at that same block, the same lengths, `isTokenDShare` of every dShare and the same wrapped
set, with its own finalized block
no more than twenty minutes past that one (a reader that lags is not confirmed, and the next node reads), or there
is no list (the block is in `list_proof.reproduce_unavailable`). A symbol or name is shown only where both nodes read it
the same, else it is null. A node's operator is its registrable domain. The nodes are free public ones, tried in
turn (publicnode, Pocket Network, 1RPC, Blast, then base.org); the server's own keyed node is tried only after all of
them, and never confirms. Every 15 minutes a change check reads only
the lengths of the factory's two arrays (dShares and wrapped dShares) at one finalized block, through one node; a node
whose finalized block is behind the last read or check, or more than 45 minutes old (a stuck node), is passed over for
the next. Lengths equal to the list's renew it; a length that differs makes the list not fresh and starts a full read at once. A full read
(read and confirmed by two operators, as above) runs only then, when there is no list, or once the last full read is 23
hours old (an hour before it stops being fresh); a failed read or check is tried again after 15 minutes. The list counts as fresh while its last full read is
at most 24 hours old, its last good change check at most an hour old, and no change has been seen since the full read:
a change check renews a confirmed list, it never makes one. Otherwise it is
treated exactly as Ondo's list: an address on it is `listed: true`
with `issuer: "dinari"` and its own `list_proof` (issuer `dinari`, `source` the factory on an explorer); Coinbase's
answer for its own tokens is unchanged; a look-alike flag raised on a dShare (Dinari's NVDA has Coinbase's symbol)
is dropped; and while Dinari's list is not fresh `registries_checked` is `["coinbase:base"]`,
`co_registries_unavailable` is `["dinari:base"]`, and no answer on Base claims an impostor (`check_before_buy` answers `unknown`, `registry_unavailable`, for a token on
no list that was read; the passport names the list in `co_registries_unavailable` with `resembles` and `impostor_listing`
null, and MCP `stock_passport` leads "CANNOT TELL"). That includes the first minutes after a restart, before the
first read. A dShare created after the last good read is noticed within about 15 minutes of its block being finalized, by the change check, and the
list is then read in full; until that read succeeds, Dinari's list is not used (cannot tell). Dinari also issues on
chains this server does not serve; only Base is read.

---

<a id="route-badge"></a>
## `GET /badge.svg`

The verify answer as an image for other pages. It prints the address it vouches for and the time it was checked, so it
cannot be moved onto a page about another token. It never shows a price, has no script and no link.

```html
<a href="https://proofofstock.com/?chain=base&address=0xb20000000000000000000078ee7ce2fe4908108c">
  <img src="https://proofofstock.com/badge.svg?chain=base&address=0xb20000000000000000000078ee7ce2fe4908108c"
       alt="Proof of Stock registry check" height="40">
</a>
```

| Parameter | Required | Constraint |
|---|---|---|
| `chain` | yes | `base` or `robinhood` |
| `address` | yes | `0x` + 40 hex |

| State | Color, mark | Headline | `Cache-Control` |
|---|---|---|---|
| `listed` | green, ✓ | `Issuer-listed · NVDAc · Coinbase` | `private, max-age=60` |
| `impostor` | red, ✗ | `Imitates NVDAc`, or `Copies the issuer's naming` | `private, max-age=60` |
| `not_listed` | grey, • | `Not in the Coinbase registry` | `private, max-age=60` |
| `unavailable` | amber, ? | `Registry unavailable` | `no-store` |

A badge decided from a list whose last read failed (`list_proof.stale`) is `no-store` too. The badge is `private` so
that no shared cache, the CDN included, keeps it or stretches its time: a browser keeps it a minute at most, and a
token delisted or flagged loses its badge within that. The canary checks it from outside, as a browser gets it
(`deployment/CLOUDFLARE.md` says why).

`impostor` is shown only for the strong kinds (`registry_symbol`, `issuer_name_suffix`, `registry_name`, `name_and_symbol`). `unavailable` covers a
registry never read or older than 900 s, an unknown chain and a malformed address. The second line is
`0xb200…108c · checked 2026-11-10 15:00Z · proofofstock.com`.

The status is **always 200** with `Content-Type: image/svg+xml; charset=utf-8` and `Access-Control-Allow-Origin: *`:
a broken image on someone else's page would read as an outage. Read the state from the image, or call
[`/verify`](#route-verify) for the status code.


---

<a id="route-widget"></a>
## `GET /api/widget` and `/widget/frame`

The widget's verdict (how to embed it: [Embed the widget](../how-to/embed-the-widget.md)). `/widget/frame` is the card as
an HTML page for the iframe `/widget.js` puts on a partner's page; `/api/widget` is the same verdict as JSON, for a
partner who draws its own card. Both are decided from the same answer `/verify` gives, held to the same 15-minute
freshness, judged again at the moment the card is drawn; the card says less than `/verify` where it cannot be sure (an
answer about another address, from no list, or on hold is amber). Both answer the same parameters:

| Parameter | Required | Constraint |
|---|---|---|
| `chain` | no, `base` by default | `base` or `robinhood` |
| `address` | one of the two | `0x` + 40 hex |
| `ticker` | one of the two | 1 to 16 letters, digits, dots or dashes, resolved as `/api/passport?ticker=` does |
| `theme` | no | `auto`, `dark` or `light` (the frame only) |

| `state` | `tone` | `head` |
|---|---|---|
| `listed` | `green` | `Issuer-listed`, the only green, and only on an issuer list read within 15 minutes |
| `impostor` | `red` | `Imitates NVDAc`, or `Copies the issuer's naming` |
| `not_listed` | `grey` | `Not in the Coinbase registry`, or `No issuer token is X on Base` for a ticker |
| `stale` | `amber` | `Issuer list not fresh`: the list it would be decided against was not read lately |
| `unavailable` | `amber` | `Registry unavailable`, `Not embedded correctly` with an `error` for a bad parameter, or `Too many checks just now` with `error: "rate_limited"` |

`address` is the full checksummed address, or `null`. For a ticker, `lookalikes` is `{ count, window_days: 14, url }`:
look-alikes of that token first seen in the last 14 days (the free window), never their addresses or their own words,
or `{ count: null, unavailable: true }` when the look-alike list cannot be given or was not written in the last 48
hours. No buyer is ever named.

`/api/widget` is sent to any origin (`Access-Control-Allow-Origin: *`). The frame may be framed by any site
(`frame-ancestors *`, no `X-Frame-Options`); its own CSP allows its one inline style and one inline script by hash and
nothing else. A verdict is `200` and kept `private, max-age=60`; an amber answer is `200` too (a card, not an error)
and `no-store`. A card on screen asks again every 5 minutes; an amber card that can clear, every minute; an ambiguous
ticker, every 5 minutes; past the limit, after 5 minutes, then 10, then 20 and every 20 until it is answered; a wrong
embed (a bad parameter) never. Each wait is spread at random by up to a fifth either way. The two routes share one
limit per client address, 240 a minute, outside the free minute of the API; past it, a `429` with an amber card or body,
`no-store`.

---

<a id="route-find"></a>
## `GET /api/find`

Issuer-listed tokens matching a ticker, company name or ISIN, on every loaded chain unless one is named.

```bash
curl -s 'https://proofofstock.com/api/find?q=nvda'
```

```json
{
  "match": "exact", "reason": null,
  "matches": [
    { "chain": "base", "issuer": "coinbase", "symbol": "NVDAc", "name": "NVIDIA Corporation", "address": "0xb20000000000000000000078ee7ce2fe4908108c",
      "isin": "US67066G1040", "match_quality": "exact", "has_reference_price": true, "minted": true },
    { "chain": "robinhood", "issuer": "robinhood", "symbol": "NVDA", "name": "NVIDIA  Robinhood Token", "address": "0xcccccccccccccccccccccccccccccccccccccccc",
      "isin": "US67066G1040", "match_quality": "exact", "has_reference_price": true, "minted": null }
  ],
  "more": 0,
  "missing": []
}
```

| Parameter | Required | Constraint |
|---|---|---|
| `q` | yes | trimmed, cut to 64 characters, case-insensitive |
| `chain` | no | `base` or `robinhood`; omitted: every loaded chain |

Matching is the same as [`find_stock_token`](./tools.md#tool-find_stock_token): exact ticker or ISIN first, and only
exact matches when any exist; otherwise brand, name-word and prefix matches with `match_quality`; otherwise `matches: []`
with `reason` and, when an issuer-listed token is a typo away, `did_you_mean`. Words of intent ("buy", "price", and the same in Russian)
are dropped when the query as typed finds nothing, and `query_cleaned` says so. At most 25 matches; `more` counts the rest. `missing` lists chains whose registry has not loaded yet.

The answer carries `code` and `action` ([answer codes](tools.md#answer-codes)), `coverage_verdict` and a `market` block:
an exact match, on the issuer's list or on another issuer's list of the chain read fresh, is `issuer_listed`
(`issuer_listed_off_hours` outside the regular session), and a look-alike carrying the same symbol is named in
`impostor_matches` as a warning; with no exact listing, a look-alike on our list whose symbol is exactly the query is `imitates` / `do_not_buy` (`impostor_matches`, addresses only; searched among the look-alikes first seen in the last 14 days, and every answer says so in `impostors_searched`: `window_days`, `complete: false` and a note that no match is not clearance, ask `/api/verify` about one address; a look-alike with exactly that symbol first seen before the window still makes the answer `imitates`, counted in `impostor_matches_older` and never named by address); matches by name or prefix
only, or on another issuer's list on the chain (`co_issuer_matches`), are `name_match` / `check_before_buy`; no match on
any list read is `not_listed`. Another issuer's list not read fresh makes a miss `cannot_tell`, never an exact hit
on the issuer's own fresh list; each only on a definite verdict (for a miss, every list the chain's `/verify` reads, read fresh; for an exact hit, the list that holds it),
else `cannot_tell`. With one chain the coverage fields are that chain's; across chains `coverage_by_chain` holds each chain's,
and `coverage_verdict` is `definite` only when every chain the answer rests on is (an exact match: the chains of its
matches; anything else: every chain, none missing).

| Status | When |
|---|---|
| 200 | `Cache-Control: public, max-age=60` |
| 400 | unknown `chain`; empty `q` (`q is required`) |
| 503 | no registry loaded yet, or the named chain's is not; `Retry-After: 30` |

---

<a id="route-passport"></a>
## `GET /api/passport`

The [passport](./passport.md) of one address. Schema: [`passport.schema.json`](./passport.schema.json).

```bash
curl -s 'https://proofofstock.com/api/passport?chain=base&address=0xb20000000000000000000078ee7ce2fe4908108c&hours=24'
```

| Parameter | Required | Constraint |
|---|---|---|
| `chain` | yes | `base` or `robinhood` |
| `address` | one of the two | `0x` + 40 hex |
| `ticker` | one of the two | instead of `address`: a ticker or ISIN (`TSLA`, `TSLAc`) that resolves only to the one token on the issuer's own list on that chain with exactly that ticker or ISIN; it never resolves to a look-alike: a copy of a listed ticker resolves to the issuer's token, not the copy, so a contract you already hold goes in as the address; several or none is a 400 with `code` `bad_arguments`, `reason` `ticker_ambiguous` or `ticker_not_exact` and the `candidates`, never guessed. A 200 carries `resolved_from_ticker` beside `address` |
| `hours` | no | window of `series`, `series_points` and `premium_at_reference_time`. Clamped to 1..24; missing, 0 or not a number means 24. Unlike the MCP tool, out-of-range values are clamped, not refused |

`series_points` (the chart) is included only with `series=1`. A passport costs 3 units of the limit, so 20 passports in any 60 seconds per client.

| Status | Body | Headers |
|---|---|---|
| 200 | the passport | `Cache-Control: public, max-age=60` |
| 400 | `chain must be one of base, robinhood`, or `address must be 0x followed by 40 hex characters` | |
| 503 | `{ "error": "the issuer registry is not loaded yet", "detail": "the issuer registry could not be read" or null }` | `Retry-After: 30` |
| 503 | `{ "error": "no verdict: the issuer list names this address, but the chain does not back it", "reason", "held_since", "chain", "address", "issuer_factory", "registry_age_s" }`: a record held by the [list locks](#route-verify), with the same `reason` values as `/verify`. There is no `in_registry` in it, never `false` | |

The chain is checked first, then whether the registry is loaded, then the address: a bad address while the registry
is loading answers 503.

The passport's premium is at the deepest pool's mid price. What a given amount would actually get, and its effective
premium, is [`/api/simulate`](#route-simulate).

---

<a id="route-simulate"></a>
## `GET /api/simulate` and `POST /api/simulate`

What a dollar amount of a stock token would get right now, for that exact size: the same answer as the MCP tool
[`simulate_buy`](./tools.md#tool-simulate_buy). The verdict comes first, from memory, exactly as `/verify` gives it: a
look-alike or a token not on the issuer's list is refused and **no quote is made for it at all**. For a listed token:
a live quote, the effective price and premium over the issuer's reference, the minimum received at your slippage, gas,
the sell-back of the tokens just quoted, the market session and the reference's age. With a wallet, also a dry run of
that swap for that wallet. Nothing is signed or sent, and no transaction is returned. Schema:
[`simulate.schema.json`](https://github.com/proofofstock/proof-of-stock/blob/main/schemas/v2/simulate.schema.json).

Without a wallet, a GET:

```bash
curl -s 'https://proofofstock.com/api/simulate?chain=base&token=TSLAc&usd=25'
```

With a wallet, a POST with a JSON body, and nothing in the URL:

```bash
curl -sS -X POST https://proofofstock.com/api/simulate -H 'content-type: application/json' \
  -d '{"chain": "base", "token": "TSLAc", "usd": 25, "wallet": "0x1111111111111111111111111111111111111111"}'
```

**Why the wallet goes in a POST body.** The web server writes the full request line, query string included, to its
logs for three days ([What the web server logs](../legal.md)). A wallet in a URL would sit there beside the client's
address and the trade it was about to make. So a GET that carries `wallet` is refused with a 400 that says why, and a
POST body is written by neither the proxy nor the app. The wallet goes to the aggregator (to build the swap) and to the
node (for the dry run) for this one answer, and is kept by us nowhere: not cached, not logged, not counted.

| Field | Required | Constraint |
|---|---|---|
| `chain` | yes | `base` or `robinhood` |
| `token` | yes | a contract address (`0x` + 40 hex), or a ticker (`TSLA`, `TSLAc`) that must match exactly one issuer-listed token on that chain: a prefix or name match is refused with `ticker_not_exact` and the candidates, two exact matches with `ticker_ambiguous`. We never pick one for you |
| `usd` | yes | the amount in the chain's dollar stable (Base: USDC, Robinhood Chain: USDG, each taken at $1), 1 to 1,000,000, at most 2 decimals |
| `slippage_bps` | no | 1 to 500, default 50 (0.5%), for the minimum received |
| `max_premium` | no | 0 to 0.5, default 0.03 (3%): the limit `premium_check` compares with, named as yours or the default |
| `wallet` | no | POST only. Your **public** address. A 64-hex string is refused with "that looks like a private key; never send one anywhere", and not echoed |

**Where the quote comes from.** On Base the primary quote is Aerodrome's own, read from its Slipstream contracts by
`eth_call`: its Quoter for the exact size at every pool of the token against USDC, the best single pool taken
(`route.kind: "single_pool"`). KyberSwap's route API, across venues, is read beside it, and the line that is not the
price is said in `venues` as a fact: which one gives more tokens, and whether it went through the same pool. Which of
the two is the price is decided by fitness for the size (below, [Which quote is the price](#simulate-fit)). On
Robinhood Chain KyberSwap's route API is the primary. On both chains Uniswap's own Quoters are read too, by `eth_call`
through our node (QuoterV2 for its v3 pools, the V4Quoter for its hookless v4 pools, at one block pinned by its hash):
a third source, independent of the other two, said in `venues.uniswap` with its block, and the price when it is the fit
line and the ones before it are not (KyberSwap down on Robinhood Chain, say). A source that fails is its own line,
`unknown` with its reason; the others still answer. The premium is always computed from the primary quote. A dollar figure of ours never comes from an
aggregator's own price for the stock token: only from the stable's amount and the issuer's reference.

**What the dry run does** (with a wallet). It runs the exact swap your wallet would sign (on Base, Aerodrome's
SwapRouter `exactInputSingle` for the pool the quote chose; on Robinhood Chain, KyberSwap's built route, which must go
to its pinned router or the run is refused; for a Uniswap v3 line, SwapRouter02 `exactInputSingle`, at the block its
quote was read at; a Uniswap v4 line's swap is not built, and its dry run is `unknown` with `build_unsupported`) by `eth_call` and `eth_estimateGas` at one block, from your wallet (an estimate that fails while the call returns is
asked once more at the same block; a revert there is `estimate_disagrees`, and a node error twice leaves the verdict to
the `eth_simulateV1` block below, whose gas is then said with `gas_basis: "simulated_block"`). Only
what the wallet lacks is put in place by a state override: the stable balance, the approval to the router, gas money.
The stock token's contract and storage are never overridden: its own transfer rules run as they are. `wallet_state`
says what the wallet has as it stands, and `simulated_with` what was supplied, so you know what the result assumes. A
revert is named only by the pinned routers' exact minimum-out errors, by the stable's own blocklist answer, or by a
probe that reproduces the swap's own revert data; never from the router's wrapped message. Anything it cannot read or
attribute is `unknown` with a reason, never `would_succeed` or `would_revert`.
`would_succeed` rests on what the wallet holds, not on the router's word: one `eth_simulateV1` block, under the same
override, reads the wallet's stable and token balances, runs the swap from the wallet and reads both again. The stable
must fall by exactly the amount asked and the token rise by at least the minimum, net (`simulation.transfers`). A swap
that spent less (a partial fill, a refund), or left less of the token (paid elsewhere, a fee taken back), is
`transfer_mismatch` (the deltas are signed); a node without `eth_simulateV1`, or a block in which the swap fails or
returns less than the minimum, gives `debit_unverified`. The block is the read block's child, built on the read
block's own post-state (the state the other calls used), and `simulation.simulated_block` says so; the swap's deadline
must still hold at that block's time, else `deadline_passed`. Any other path that starts `/api/simulate` (`/api/simulate.json`, `/api/simulate/x`) is a 404. The read block is pinned by its hash (EIP-1898), and the simulated block's parent hash must be it.

The answer, abridged (every number made up; the shape is the point):

```json
{
  "summary": "TSLAc on Base is on Coinbase's list. US market: open. $25.00 of USDC would get 0.2490 TSLAc at an effective $100.40 each, quoted 2 seconds ago at block 39120456 (Aerodrome, one pool): 0.40% above Coinbase's reference of $100.00 (updated 40 s ago), within the 3.00% default limit. ...",
  "outcome": "quoted", "chain": "base", "not_trading_signal": true, "disclaimer": "It is not investment advice.",
  "verdict": { "listed": true, "symbol": "TSLAc", "address": "0xb2000000000000000000001e800a7f5189430cd0", "use_instead": null, "list_proof": { } },
  "amount_in": { "usd": 25, "asset": "USDC", "base_units": "25000000", "stable_assumed_usd": 1 },
  "quote": { "result": "ok", "source": "aerodrome", "quoted_at": "2026-12-01T15:00:00.000Z", "age_s": 2, "valid_for_s": 13, "cached": false,
             "block": { "number": 39120456, "hash": "0x…" },
             "tokens_out": 0.249, "effective_price_usd": 100.4, "min_received": 0.247755, "slippage_bps": 50,
             "gas": { "units": 150000, "usd": 0.01 }, "route": { "kind": "single_pool", "pools": ["aerodrome-cl-10"], "hops": 1 },
             "fit": true, "unfit": [], "pool_price_impact": 0.002, "impact_basis": "own_pool_mid", "sell_back_share": 0.998,
             "fit_rule": { "max_pool_impact": 0.05, "min_sell_back_share": 0.9, "max_divergence": 0.02 } },
  "premium": { "reference_usd": 100, "reference_age_s": 40, "effective_premium": 0.004, "mid_premium": 0.003, "price_impact": 0.002, "price_impact_basis": "own_pool_mid" },
  "premium_check": { "limit": 0.03, "limit_source": "default", "within": true },
  "sell_back": { "result": "ok", "block": { "number": 39120456, "hash": "0x…" }, "usd_back": 24.95, "round_trip_cost": 0.002 },
  "venues": { "aerodrome": { "link": "https://aerodrome.finance/swap?..." }, "kyberswap": { "result": "ok", "more_than_primary": true, "same_route": true, "fit": true, "unfit": [] } },
  "context": { "market": { "session": "regular" }, "reference": { "age_s": 40, "held": false }, "notes": [], "liquidity": { "thin": false } }
}
```

- `outcome`: `refused` (the verdict stopped it: `verdict.reason` is `impostor`, `not_listed`, `not_minted`, `paused`,
  `paused_unknown`, `ticker_not_exact`, `ticker_ambiguous`, `transfers_paused` or `issuer_paused`; no quote was made;
  `paused_unknown` is a list that publishes no pause state, as Ondo's and Dinari's do not, `issuer.paused: null`: a
  property of that list, not a passing fault, so asking again gives the same refusal until the issuer publishes one), `quoted` (the buy quote exists; the
  sell-back, the second line and the dry run may each still be `unknown`) or `checked` (the verdict passed and no quote
  could be made). There is no outcome meaning "go".
- On Base the token's B20 transfer rules (the passport's `transfers`) are read from memory before any outside call.
  A current reading of the chain's pause decides (`transfers_paused`); the issuer's list is the fallback only when the
  chain gave no current answer. On Robinhood Chain (no B20 rules) the token contract's own `paused()` is read for the
  answer at a pinned head, before the quote: `true` is `transfers_paused`, with no quote; no answer (a revert, a word
  that is not 0 or 1, no node) goes on and is said in `context.token_pause` (`paused: null` with its `reason`), never as
  "not paused". A quote line is `unknown` with `venue_not_allowed_by_issuer` when the issuer refuses
  the address that would move the stock token (the Aerodrome pool on a buy, its router and the pool the reverse quote uses on the
  sell-back, KyberSwap's router and every pool its route delivers from). With a wallet, the receiver policy refusing it is `simulation.result: "would_revert"`,
  `reason: "wallet_not_allowed_by_issuer"`, with no swap run; the sender policy refusing it makes the sell-back
  `unknown` with the same reason; `simulation.issuer_policy` says what both answered, read at the head pinned by its
  hash. A stale or failed reading never refuses; `context.transfers` says its state, reason and age, and is `null`
  on Robinhood Chain. A current reading where the issuer has paused MINT or BURN on chain (`isPaused`) is `issuer_paused`,
  with no quote; `context.transfers.pause_features` says every feature.
- `premium_check.within` is `|effective_premium| <= limit`: a discount past the limit is outside it too. It is `null`
  with `within_refused` when the reference is held (`reference_held`: a price from the last close is not what the limit
  was set for), when its age is unknown (`reference_age_unknown`), when there is no premium (`no_premium`), or, on Base, when the
  sequencer is not up (`sequencer_not_up`: down, back up less than an hour ago, or not read; `context.sequencer` says
  which). A price held while the sequencer is down is no evidence either way.
- `premium_check.caution` is `reference_frozen`, beside `within: false` only, when the comparison was made outside the
  regular US session against a reference frozen since the close (`market.reference_frozen_since`) and not yet held
  (an hour old at most): the pool kept trading after the issuer's price stopped, so a gap past the limit is a caution,
  not a block. `within` stays the fact. A held reference makes no comparison at all (`within_refused:
  "reference_held"`, at any gap), so neither the caution nor its cap applies to it.
  The caution is bounded: `caution_cap` is max(3 x the limit, 10%). Past it there is no caution, `caution_refused` is
  `reference_frozen_gap_too_large`, and `check_before_buy` denies: a gap that large is far likelier the pool than the
  share moving while the issuer's price stood still.
- `premium_check.alertable` (boolean) and `not_alertable_reasons` (`after_hours`, `reference_frozen`, `stale_reading`):
  whether this gap may be an alarm now, and why not. A session the holiday table does not know is never a reason, and
  neither is the session when the issuer is still quoting the token after the close (its reference is live).
- `market` is `{ session, reference_frozen_since, note }`, in every answer of this route, `/verify` (and its batch and
  receipt), the passport, `/api/overview` and `/api/check_before_buy`: the session in words
  ([passport reference](./passport.md#field-market)). Outside the regular session `note` is the summary's first line.
  `reference_frozen_since` is per token, from that token's own reference time: an issuer may keep quoting after the
  close. With none known nothing is frozen and the line names the session only. A body about many tokens (a `/verify`
  batch, `/api/overview`) carries the session at the top; each result or board row carries its own block.
- `effective_premium` is `null` with `premium_refused` for `no_reference`, `reference_spread_wide` (a quote whose spread
  is too wide or crossed) and `implausible_vs_reference` (a price more than 4x or less than 1/4 of the reference: not the
  same asset; the numbers are kept).
- `price_impact` is the effective price over a pool mid (`slot0`) read with the quote, minus one, fee
  included: the primary line's `pool_price_impact` when its `impact_basis` is `own_pool_mid`, `single_pool_mid`,
  `aerodrome_pool_mid`, `single_pool_mid_at_head`, `route_mid` or `route_mid_at_head`, said in `price_impact_basis`. It is never measured against the recorder's mid (`mid_premium`, `mid_age_s`): a reading is
  taken every 15 minutes, and how far the market moved since would be counted as the trade's own impact, either way
  round. Where no pool mid was read with the quote (a KyberSwap route across pools while Aerodrome's pool failed its own
  guards, a `slot0` that could not be read, a Robinhood Chain route that is not one pool) it is `null` with `price_impact_refused: "no_mid_at_quote"`; with no quote, `"no_quote"`.
- <a id="simulate-fit"></a>**Which quote is the price, on Base.** Both lines are read, and a line is the price only
  when it is fit for the size. Its guards, each said beside its numbers:
  - `pool_price_impact`: the effective price over a pool's own mid (`slot0`, read with the quote at one canonical block
    hash), minus one, fee included. For Aerodrome it is its quoted pool (`impact_basis: "own_pool_mid"`; a mid that
    could not be read is `"not_measured"`). KyberSwap never takes Aerodrome's impact: its own output is measured against that
    mid: `"single_pool_mid"` when its whole route is that same one pool; `"aerodrome_pool_mid"` for a route across
    pools, while Aerodrome's line passed its own two guards (a pool that is thin or sells back too little is no
    yardstick) and its mid sits within 2% of the issuer's current reference (none while the reference is held or its
    spread is wide). Otherwise it is `"not_measured"`, `pool_price_impact: null`, and is judged by the two guards below only. More than `fit_rule.max_pool_impact` over the mid is `pool_thin` (compared exactly: exactly
    the limit passes).
  - `sell_back_share`: that line's best exit for the tokens just quoted, over the input: the same tokens are quoted
    for sale on both venues, and the one that returns the most counts (09.12). Under `fit_rule.min_sell_back_share` is
    `sell_back_low`; a sell-back with no route counts as `0`. `null` when not read: KyberSwap's line is asked only
    when it would be the price, and Aerodrome's line asks the aggregator only when its own exit is under the line, so
    the shared aggregator is not asked more than the answer needs.
  - `exit_measured`: `false` when no sell-back of that line's tokens was measured (not read, or not asked): its fit
    rests on the quote alone, the lead says so, it is the price only when no fit line's exit was measured, and
    `check_before_buy`'s `simulated_buy` is unknown (`sell_back_unread`) on it. `null` when the line has no quote.
  - Between lines that pass both guards, each one that gives more than `fit_rule.max_divergence` fewer tokens than
    the largest is unfit, named by the largest: `diverges_from_aggregator`, `diverges_from_aerodrome` or
    `diverges_from_uniswap`.

  `fit` is `true` when a line passed, `false` with the reasons in `unfit`, and `null` (with `unfit: []`) when the line
  has no quote to judge. Aerodrome is the price while it is fit (the buy link opens it); otherwise a fit KyberSwap line
  is, with `quote.source: "kyberswap"`, and otherwise a fit Uniswap line (`quote.source: "uniswap"`, judged on its own
  pool's mid like Aerodrome's; on Robinhood Chain, KyberSwap first, then Uniswap), and `summary` says how many tokens Aerodrome's best single pool would give
  and why it is not the price, without a price of its own. With a wallet, the dry run runs the primary's own swap (KyberSwap's build when it is the primary). The line that is not the
  price goes to `venues` with the same fit fields: `kyberswap` beside Aerodrome, `aerodrome` (its link and its full
  line) beside KyberSwap, `uniswap` beside either, all of them when none is fit. `quote.fit_rule` states the three
  thresholds as numbers. On Robinhood Chain KyberSwap's line comes first and Uniswap's is beside it. When its whole route is one pool, that pool's mid (`slot0`) is read at the block
  KyberSwap's hop names for its pool state, never past our own head; a block more than 1,200 blocks under it only when
  the pool's `slot0` (price and tick) at our head is the same, so that the pool has not moved since. A
  v3-style pool is read only when one of the chain's known pool factories names it for the pair at that block; a
  Uniswap v4 pool (through the chain's StateView) only when the key sent with the hop hashes to its id on the chain's
  PoolManager, its currencies are the pair's own tokens, and it has no hooks (a hook can price a swap away from the
  pool's mid). A market maker's quote has no pool mid. Then the line is
  measured against it (`impact_basis: "single_pool_mid"`, the `pool_thin` guard included).
  When KyberSwap's hops name no block (or blocks that differ), the mid is read at our own pinned head, only while that
  head's own time is within 15 s of the quote (`impact_basis: "single_pool_mid_at_head"`, said in check_before_buy's
  evidence as "mid read at head, quote block unknown"); a head further from the quote is no mid. A route across pools is
  measured against the route's own mid (`"route_mid"`, or `"route_mid_at_head"` read at our head): the sum over its
  splits of each split's input times the product of its legs' pool mids, every leg's pool confirmed as above, and every
  pool that trades the stock one that pool life tracks; one leg short of that is no mid. When KyberSwap's route goes
  through a stock pool pool life does not track, it is asked once more, restricted (`includedSources`) to the venues of
  the route's tracked stock pools, and that route is taken only when every stock pool of it is tracked. A route none of
  whose stock hops goes through a tracked pool names no venue to restrict to, and is not asked again.
  Otherwise it is held to the
  sell-back guard alone (`impact_basis: "not_measured"`). An unfit line goes to `venues.kyberswap` with its fit fields.
- `quote.reason: "no_fit_quote"`: a quote was read but no line is fit (on Robinhood Chain: its sell-back returns under
  `fit_rule.min_sell_back_share` of the input, or has no route, or the quote is more than `fit_rule.max_pool_impact`
  over its one pool's mid). The outcome is `checked`, never `quoted` from an unfit
  line, the unfit lines with their numbers are in `venues`, and with a wallet the dry run is not run (`no_quote`).
- On Base, when Aerodrome has no pool for the pair and KyberSwap's line could not be read (`aggregator_unavailable`,
  `aggregator_busy`, `quote_mismatch`, `venue_unchecked`, `timed_out`), the quote is KyberSwap's `unknown` with its
  reason, and Aerodrome's `no_route` is said as its line in `venues`: the token may trade where only the aggregator
  reaches, so "no route" is not claimed.
- `route_unverified`: KyberSwap's route for this size splits the stable, part of it through another token, and joins
  the paths again. Every path is then not a path from the stable to the token, and the amounts through the other
  token are not checked, so the line is `unknown` and is not priced. It is the route the aggregator gave for this
  amount, not an outage: larger amounts get such routes more often, so asking again for the same amount may well get
  the same one, and a smaller amount is more likely to get one that is checked. A route whose branches do not join up (one that stops in a token no other path takes on, or
  spends another amount than asked) stays `quote_mismatch`.
- `no_route` with `reason: "token_unknown_to_aggregator"`: KyberSwap answered that it does not know the token at all
  (its code 4011, as a 4xx). That is a fact about the aggregator, like a plain `no_route`, not an outage; the reason only
  tells it apart from "no route for this pair". The same code in a 5xx stays `aggregator_unavailable`.
- An address only another issuer's list names on the chain (Ondo on Robinhood Chain, Dinari on Base) keeps that list's own
  `verdict.list_proof`, and `summary` says it is on that issuer's list, never on the chain issuer's.
- `venue_unconfirmed`: the token's pools on Base sit only in a Slipstream factory whose quoter is not confirmed, so
  Aerodrome's line is not read. Since 15.12 no factory the recorder reads on Base is in that state: Aerodrome's line
  quotes both Slipstream deployments (`aerodrome-cl-<spacing>` and Slipstream V3, `aerodrome-v3-cl-<spacing>`, in
  `route.pools`) and answers the better one. `venue_unsupported`: Aerodrome has no pool for the pair, and KyberSwap delivers it from
  a Uniswap v4 pool. Either is `result: "unknown"` on Aerodrome's line, never `no_route` while KyberSwap quotes the
  token; a fit KyberSwap line is then the answer.
- A quote lives seconds: `quoted_at`, `age_s` and `valid_for_s` say how old it is and how long we treat it as current
  (15 s). The same question is answered from the cache (`cached: true`) while a quote has more than 5 s of that left,
  so the answer never carries a quote about to expire under it. `block` names the block a quote
  was read at, `{ number, hash }`: on Aerodrome every read of the quote is pinned to that one block, and the sell-back
  and the lines in `venues` carry their own. KyberSwap's API does not say which block it quoted at, so its `block` is
  `null`. A cached quote keeps the block it was read at. The dry run's block is `simulation.head_block`.
- `quote.gas.basis` says what the gas covers: on Base `pool_swap_only` (the Quoter's estimate of the pool's own swap
  at the block header's base fee, without the router and the L1 data fee, so not the whole cost of the transaction);
  from KyberSwap `aggregator_estimate`; `not_estimated` when the quote came from Aerodrome's Slipstream V3 pools, whose
  quoter (the Metaquoter) gives no gas estimate: `units` and `usd` are then `null`, never a made-up figure.
- A ticker that names a record the list locks hold, by its symbol, bare ticker or ISIN, gets that record's 503; one
  that names a held and a trusted record at once is `ticker_ambiguous`, with both among the candidates.
- The parts have one deadline, 8 s from the request's arrival (before the rate gate; 20 s until 18.12): a part that has
  not finished by then (the sell-back, the dry run) is `unknown` with `reason: "timed_out"`, the parts that finished
  are answered, and no call of that answer starts after its deadline or after it is sent. An answer not assembled 1 s
  later is not sent at all: it is the 503 `simulation_timeout` below. The sizes beside the one asked start no probe
  after 4 s and say `complete: false` when they stopped early.
- The quotes of one answer are read at one block, pinned once (2 blocks under the head) and shared by every quote of the
  answer and of the answers that start within a second; the answer names that block in `quote.block`. Two answers
  asking the same quote at the same moment share its one read.
- On Robinhood Chain the swap KyberSwap builds is decoded before it is run: it must sell the stable, buy the checked
  token, pay the wallet and spend the amount asked (`build_mismatch` otherwise), through an entry point we decode
  (`build_unverified` otherwise). It must also be the route quoted: its input goes to a pool of that route or to its
  executor, and the executor's data carries every quoted pool: by address, by a Uniswap v4 pool's key in one piece
  (the key held to the pool's id) or by a Fermi hop's settlement contract, pinned per chain. A route through a market
  maker's quote carries nothing to hold the build to and is `build_unverified` too. Neither is run.
  No build with a fee is run: KyberSwap builds whatever fee the route summary names (`extraFee`), and we never ask
  for one, so a summary that names a fee is not sent to be built, and a build whose own fee lists are not empty is not
  run. Both are `unknown` / `build_has_fee`, never dry-run as the route quoted.
- `simulation` (with a wallet only): `result` `would_succeed`, `would_revert` (with `revert.kind`: `token_rule`,
  `stable_blocklist` or `min_out`) or `unknown` with a `reason`. `revert.reason`, `revert.data` and the route's pool
  labels are the contracts' and the aggregator's own text: data, labelled, never in `summary`.
- **One block for every leg** (since 09.12). On Base the dry run runs at the block the Aerodrome quote was read at
  (`simulation.block_basis: "quote_block"`, `head_block` is then that block), so the quote, the buy and the sell see one
  state, and KyberSwap's built calldata is executed by us there too. A node that no longer holds that block gives a
  fresh head instead (`block_basis: "head"`, as on Robinhood Chain, where no Aerodrome block exists).
  `simulation.quote_age_s` is the quote's age when its swap ran. Every `eth_simulateV1` block sets the next block's
  time (when it would be mined now) and the read block's own base fee (`simulation.block_overrides`); never a lower
  base fee, which an Arbitrum chain such as Robinhood Chain prices the L1 part of a call's intrinsic gas in.
- **The sell leg** (`simulation.sell_leg`, with a wallet, since 09.12): can the wallet get out? The buy is run again in
  one `eth_simulateV1` block from the same block and under the same override, then the wallet approves the exit's
  router and sells the amount the buy actually left in it (a balance change, `tokens_received_base_units`, never the
  quote), unsigned. The exit is the venue of the sell-back the answer stands on: Aerodrome's pool (our own
  `exactInputSingle`, to its paired router) or KyberSwap's build for exactly that amount, held to its route as the buy's
  build is. `result` is `would_succeed` (with `stable_back_base_units`, `usd_back` and `round_trip_cost` from balances),
  `would_revert` with `sell_reverted: true` (`reason` `sell_reverted`, or `approve_reverted` when the token refuses the
  approval; `revert` is the contract's own text, data). Any failure of the sale is `sell_reverted`, whether it carries
  a reason string, a custom error, a `Panic`, no data at all (`invalid()`) or runs out of gas: only the router's own
  minimum-out error is told apart. On an exit quoted at the very block the sale runs on (Aerodrome's, when the quote's
  block holds) the price cannot have moved under it, so a minimum-out there is `would_revert` with `reason`
  `sell_tax_suspected`, `sell_reverted: false` and `shortfall` (`quoted_out_base_units`, `min_out_base_units`, and the
  sell and transfer tax measured in the second block): the pool got less than the wallet sent. Otherwise the leg is
  `unknown` with a `reason`: `simulate_unsupported` (a node
  that does not answer `eth_simulateV1`), `rpc_unavailable`, `block_mismatch`, `buy_moved` (the buy left other tokens
  than in the dry run), `below_min_out` (the router's own minimum-out on an exit quoted elsewhere, KyberSwap's or a later block's: the price
  may have moved),
  `buy_not_simulated` (the buy itself did not run to `would_succeed`), a build's or a quote's own reason. **`unknown`
  is never a pass.** `taxes` gives the buy, sell and transfer tax apart, each `{ result, bps }`, measured by plain
  transfers of the bought tokens in a second block (the pool to a fresh address, the wallet to the pool, the wallet to
  another fresh address); a transfer the token refuses (an allowlisted stock token, say) leaves that tax `unknown`,
  `transfer_reverted`, never zero. Checked 09.12: the nodes simulate_buy uses on Base and Robinhood Chain all answer
  `eth_simulateV1` with block overrides.
- **`legs`** (since 09.12): four entries, always, in order: the buy quote, the sell-back quote, the buy dry run and the
  sell dry run. Each says `venue`, `pools` (paths of hops `{ pool, exchange }`: KyberSwap's `route[][]`, Aerodrome's one
  pool), `block`, `amount_in_base_units`, `amount_out_base_units`, `price_impact`, `tax_bps`, `gas_units`, `success`
  (`true`, `false`, or `null` when not read) and `error`. A leg that was not read (no wallet: `no_wallet`) is listed
  with `success: null` and why; a missing leg is never the verdict.
- **`sizes`** (since 09.12, for a quoted line): the same venues at a small reference size (a tenth of the size asked,
  between $1 and $10), so `size_cost` (the round trip at your size less the one at the reference) is the part that
  grows with size, and `max_fit_usd`, the largest size that still fits the quote rule (`fit_rule`), by a few quote
  probes up or down by 4×, then one step between. `max_fit.bound` says how sure: `between` it and `next_unfit_usd`,
  `at_least`, `below_smallest` (nothing down to $1 fits) or `unknown`. Probes are quotes, not dry runs. Bounded: at
  most 4 probes on Aerodrome (RPC reads only) and at most 4 aggregator calls when a leg goes through KyberSwap, every one
  through the same per-second permits as the rest of the answer and only after the answer's own dry run; a probe
  refused as busy ends the search (`complete: false`). It costs no extra units of the rate limit.
- `context.liquidity` is the passport's pool depth; a thin pool is named in `summary` before the quote.

| Status | Body | Headers |
|---|---|---|
| 200 | the answer, whatever its `outcome` | `Cache-Control: no-store`, CORS |
| 400 | bad input, in words; a GET with `wallet` ("send the wallet in a POST body; a URL is written to the web server's log"); a key-shaped value; a POST with a query string | |
| 413 / 415 | a POST body over 1 KB, or one not declared `application/json` | |
| 429 | over the rate limit | `Retry-After: 60` |
| 503 | no verdict: the registry is not loaded or stale, or a record [held by the list locks](#route-verify), with the same body and `reason` as `/verify`; no quote is made | `Retry-After: 60` |
| 503 | `{ "error": "the chain node is busy; try again in a minute", "cause": "node_busy", "retry_after_s" }`: the server's cap on answers that ask a chain node, per minute; a share of it is kept for callers with a pass, and the answer to anyone else says so in `skip_queue`. When the minute is busy (seven tenths of the cap already used), no caller takes more than a quarter of the answers open to it: a quarter of the cap less the pass share without a pass, a quarter of the whole cap with one, and a quarter of the pass share from that share (a partner key is one caller from any address). Past its own share a caller gets the same 503, with no `skip_queue` and `retry_after_s` the seconds until its oldest answer of the minute expires. On a quiet minute a lone caller is not held to a share. This rule is being phased in: until it is switched on, the call is answered and only counted. Only 3 units of the call are kept | `Retry-After` |
| 503 | `{ "error": "the simulation could not finish in time, so nothing was decided; ask again in a few seconds", "code": "simulation_timeout", "action": "ask_again_later", "cause": "simulation_timeout", "retry_after_s" }`: the answer was not ready by its hard deadline, about 9 s from the request's arrival. No verdict, price or dry run is sent half made. Only 3 units of the call are kept, and none of a key's or a pass's. A part that misses the parts' own deadline (8 s) inside an answer that is sent is `unknown` with `timed_out`, as before | `Retry-After: 2` |
| 503 | `{ "error": "the quote source is busy; try again in a few seconds", "cause": "aggregator_busy", "retry_after_s" }`: the server's shared cap on outgoing aggregator calls (on Robinhood Chain, when Uniswap's line has no quote either; otherwise, and on Base, only the aggregator's line is lost). Not the caller's fault, so never a 402: a pass cannot buy more of someone else's API. Only 3 units of the call are kept, and none of a key's or a pass's. The cap counts calls as they go out, after the cache; no client may send more than a quarter of a second's cap, so on Robinhood Chain a call whose sell-back or build finds the client's share used gets that part `aggregator_busy` | `Retry-After` |

A 503 of the server's own says why in `cause`: `node_busy`, `aggregator_busy` or `simulation_timeout`; each means only
"ask again". `reason` on a 503 stays what `/verify` gives (a hold reason, `registry_unavailable`): a fact about the
token, which `check_before_buy` turns into a no-verdict answer. A cause never does.

Each call costs 10 units of the rate limit, 15 with a wallet: it reaches outside, and a free minute holds six of them.
A refusal of the request's form (400, 413 for a body over its cap, or 415 for a body not declared JSON: a wallet in the
URL, a POST with a query, a body that is not JSON, arguments it cannot read) is [answered before the limit](#paid-passes)
like the other such refusals: 1 unit of the free minute without a key or a pass, nothing charged to a key or counted on
a pass, never the pass's 402. A key the server refuses, or a malformed on-behalf-of header sent with a key, is answered
first with its own 401, 403 or 400, as on the other routes.
A refused call is answered before any outside call, so a stream of look-alikes costs the aggregator nothing. While the
[kill switch](#kill-switch) is tripped, `/api/simulate` answers 503 like every other `/api/*` route.

---

<a id="route-check-before-buy"></a>
## `GET /api/check_before_buy` and `POST /api/check_before_buy`

One answer before a purchase of a tokenized stock: `allow`, `deny` or `unknown` for that exact contract and dollar
amount, under a policy you may tighten or loosen, with every rule's value, limit and evidence. The same answer as the
MCP tool [`check_before_buy`](./tools.md#tool-check_before_buy). It asks nothing new of the world: the verdict, the
quote and the dry run are [`/api/simulate`](#route-simulate)'s for the same chain, token and amount, and the
reference, the depth, the multiplier and the pool life are the [passport](#route-passport)'s from the same issuer
list. A how-to with an agent: [Check before a buy](../how-to/check-before-buy.md).

**No evidence, no allow.** A rule is `ok: true` only on a fact read and shown in its `evidence`. A rule that could not
be checked is `ok: null` with a `reason` from a fixed list, and one such rule among the enforced ones makes the
decision `unknown`, never `allow`. A rule that failed is `ok: false`, and the decision is `deny` whatever the others
say. The same inputs and the same data give the same answer, rule by rule, in the same order.

Without a wallet, a GET; the policy fields go in the query as they are named, and `off` turns a number rule off:

```bash
curl -s 'https://proofofstock.com/api/check_before_buy?chain=base&token=0xb2000000000000000000001e800a7f5189430cd0&usd=500&max_premium=0.02&min_liquidity_usd=100000'
```

With the buyer's wallet, a POST with a JSON body (nothing in the URL), the policy as an object, `null` turning a
number rule off:

```bash
curl -sS -X POST https://proofofstock.com/api/check_before_buy -H 'content-type: application/json' \
  -d '{"chain": "base", "token": "0xb2000000000000000000001e800a7f5189430cd0", "usd": 500, "wallet": "0x1111111111111111111111111111111111111111", "policy": {"require_dry_run": true, "max_reference_age_s": null}}'
```

The wallet travels as it does for [`/api/simulate`](#route-simulate): in a POST body only (a GET that carries it is
refused with a 400 that says why), to the aggregator and the node for this one answer, kept nowhere. The answer never
echoes it: it says `wallet_checked: true`.

| Field | Required | Constraint |
|---|---|---|
| `chain` | yes | `base` or `robinhood` |
| `token` | yes | the contract address (`0x` + 40 hex), or a ticker or ISIN (`TSLA`, `TSLAc`) that must match exactly one issuer-listed token on that chain. Several exact matches answer 400 with `reason` `ticker_ambiguous`, a name or prefix match or none 400 with `ticker_not_exact`, each with `code` `bad_arguments` and the `candidates`; nothing is quoted and nothing is picked. A resolved answer carries `resolved_from_ticker` |
| `usd` | yes | 1 to 1,000,000, at most 2 decimals, in the chain's dollar stable |
| `slippage_bps` | no | 1 to 500, default 50, for the quote's minimum received |
| `wallet` | no | POST only. The buyer's **public** address. A 64-hex string anywhere in the arguments is refused, and not echoed |
| `policy` | no | POST: an object. GET: its fields as query fields. The fields are below; any other name is refused, and so is a fixed rule's name |
| `signed` | no | POST: `true` or `false`. GET: `1` or `0`. `true` / `1` adds a `signed_verdict` (today from a test-stage key with no standing) to a 200 answer while signing is on; see [Keep a signed verdict](../how-to/keep-a-signed-verdict.md). The rate cost is unchanged. While this server does not sign, `true` / `1` or `nonce` is a 400 with `signed_verdict_refused: "signing_off"`; `false` / `0` alone is answered as without it |
| `nonce` | no | only with `signed` (alone, a 400): a fresh random `0x` + 64 lower-case hex, signed into the statement as `requestNonce`; published inside it, so never a key |

### The rules

In the order the answer lists them. A **fixed** rule is always enforced; a policy that names one is refused with a 400.

| Rule | Policy field (default) | `ok: true` when | `ok: false` when |
|---|---|---|---|
| `issuer_listed` | fixed | the exact address is on the issuer's list, the chain backs that listing, and the answer carries the `list_proof` | the address is not on the list, or the chain contradicts the listing (`factory_conflict`, `issuer_prefix_mismatch`) |
| `not_lookalike` | fixed | the address is the issuer's own | it copies a listed symbol or the issuer's naming (`impostor`), or the issuer's address form (`issuer_like_address`) |
| `trading_not_halted` | fixed | the issuer's list as the server holds it now says trading is not halted, and the last reading does not say halted either; on Base, whose list publishes no halt field, `not_reported` (a Robinhood record missing the field is `unknown`). Without the record of the list now: `unknown`, `issuer_record_unavailable` | either the list now or the last reading says halted |
| `max_premium` | `max_premium` (0.03) | the effective price of this size is within the limit of the issuer's reference, both ways, in exact arithmetic (`/api/simulate`'s `premium_check.within`); a quote past its validity (see `simulated_buy`) is `unknown`, `quote_expired`, either way | it is outside. Outside the regular US session against a reference frozen since the close and at most an hour old (`premium_check.caution`), a gap past the limit is `unknown`, `reference_frozen`, never a deny on its own, up to `premium_check.caution_cap` (max(3 x the limit, 10%)); past it, `deny`, `reference_frozen_gap_too_large`. A held reference (more than an hour old outside the session, 30 minutes in it) is `unknown`, `reference_held`, at any gap: a deny on an old price comes only from a `max_reference_age_s` the caller set. Look-alikes, delistings and pauses deny at any hour |
| `max_reference_age` | `max_reference_age_s` (3600) | the reference was updated at most that many seconds ago | it is older than a limit the caller set (`policy_source` `caller`). Older than the default limit, the rule is `unknown`, `reason: "reference_held"` |
| `min_liquidity` | `min_liquidity_usd` (50000) | the deepest pool recorded holds at least that much, at a reading at most 1,800 s old (a reading dated in the future is `reading_stale`). A reading whose pool read failed (`latest.pools.seen` null) is `unknown`, `no_reading` | it holds less, or the source answered and found no pool |
| `simulated_buy` | `require_dry_run` (false) | a fit quote exists for this size, at most `QUOTE_TTL_S` (15 s) old when the answer is made, and the sell-back of its tokens was read and returns at least `fit_rule.min_sell_back_share` of the input (from `quote.sell_back_share`, or `sell_back.usd_back` over the input); with a wallet, the dry run would succeed. A sell-back not read is `unknown`, `sell_back_unread`; a quote past its validity is `unknown`, `quote_expired` | no route on every line read (on Base: Aerodrome and KyberSwap both read, or one refused by the issuer; a line not read leaves it `unknown`, `quote_unavailable`), no fit quote on every line read (on Base a line not read leaves it `unknown`, `quote_unavailable`), a sell-back with no route or under that share (`sell_back_low`), a venue or wallet the issuer refuses, a dry run that would revert, a sell of the tokens the dry run's buy left that reverts (`sell_reverted`, since 09.12: bought, not sold back, by any revert at all, and `sell_tax_suspected`, a sale under the router's minimum on an exit quoted at its own block, both told before the sell-back is read, so an unread exit never turns them into a hold; with a wallet, a buy that would go through with no sale run after it (`sell_leg_not_run`) or a sale that could not be read (`sell_leg_unknown`) makes the rule `unknown`, strict or not, so the decision is never ALLOW, and so does a wallet given with no dry run in the answer at all (`dry_run_missing`), and no sell leg stands for an exit that was not measured), a token not minted or paused |
| `max_price_impact` | `max_price_impact` (0.02) | the effective price is at most that far above a pool mid read with the quote (`simulate_buy`'s `price_impact`); `unknown`, `no_mid_at_quote`, where none was read (a KyberSwap route across pools on Base without a yardstick, a Robinhood Chain route that is not one pool or whose pool or block could not be confirmed); against a mid read at our own head because the quote named no block (`single_pool_mid_at_head`, `route_mid_at_head`) the age of the pool state the quote was priced on is unknown, so a price within the limit holds only with this wallet's dry run succeeding, and is then judged again on what that dry run actually credits (`simulation.transfers.token_credit_base_units`) against the same mid, the limit applied to that impact (`evidence.judged_on: "dry_run_credit"`); a dry run naming no credit holds only when the quoted impact plus the whole `slippage_bps` fits the limit (`"quoted_impact_plus_slippage"`, and `value` is then that sum); otherwise `unknown`, `mid_at_head_unbacked`. The dry run must be of the block the mid was read at (simulate_buy reads the mid and pins the dry run by that block's hash; `simulation.block_basis` `quote_block`), at most two blocks apart, both named in the evidence (`mid_block`, `dry_run.head_block`); else `unknown`, `mid_dry_run_apart`. And a price more than 0.1% under that mid is a stale quote (`unknown`, `mid_at_head_stale`); a quote past its validity is `unknown`, `quote_expired`, either way | it is further |
| `transfers_allow_buyer` | fixed | Base: the token's B20 rules are open, or restricted and the buyer's own read allows the wallet. Robinhood Chain (no B20 rules): the token's own `paused()` read false for the answer (`context.token_pause`) and the dry run of this wallet's buy would succeed (`value: "not_paused_dry_run_succeeded"`). Not paused without a wallet's dry run is `unknown`, `buyer_unknown`; a pause not read is `unknown`, `transfers_unread` | transfers are paused on chain (Base: B20; Robinhood Chain: `paused()` true), or the receiver policy refuses the wallet, or the sender policy refuses it (`value: "wallet_send_refused"`: the tokens could never leave it) |
| `multiplier_not_pending` | `multiplier_not_pending` (true) | no change of the share multiplier is pending, in the issuer's list as the server holds it now or in the last reading. Base: `not_reported` (Coinbase's token list carries no pending multiplier; a dividend or split it has announced is in the rule's evidence, `corporate_actions`, and does not decide it). A list with no multiplier at all: `unknown`, `no_source`. Robinhood Chain: a record that does not say "none pending" in Robinhood's own word (an empty `pendingMultiplier`; the field missing, null or not a number) answers `unknown`, `no_source`; no record of the list now: `unknown`, `issuer_record_unavailable` | one is, in either |
| `pool_not_drained_24h` | `pool_not_drained_24h` (true, since 15.12) | every pool the quote's route goes through (`route.pool`, or an aggregator route's `route.pool_ids`) and the deepest pool had no `drop`, `drained` or `gone` event in the last 24 hours, the route goes through the deepest pool pool life tracks (else `unknown`, `pool_not_tracked`), and it is not drained or gone already (else `unknown`, `pool_down`). With `pool_lives` served (since 15.12), every pool of the route that trades the stock and that pool life tracks is judged by its own life (`evidence.judged_pools`), and hops between other tokens are named (`evidence.other_pools`), not judged. A stock pool pool life does not track leaves the rule held on the deepest pool alone, `basis` `deepest_pool_only` (in `evidence.unchecked_pools`), only when the deepest is in the route. Pool life must be current: its last refresh read (`pool_life_error` null, else `pool_life_unavailable`) and its last reading of each judged pool (`last_at`) at most 1,800 s old (else `pool_life_stale`) | one of them had |
| (any rule) | `strict` (Base true, Robinhood Chain false) | `strict: true`: a rule that holds only because the token list this check reads does not say (`basis` `not_reported`, below) is `ok: null`, `reason: "no_source"` instead, so the decision is `unknown` | it never turns a failed rule into anything else |

**What a rule rests on: `basis`.** Every rule carries `basis`, one of four values:

- `checked`: a fact read, or to be read, from its source.
- `not_reported`: the issuer's token list has no field to check. Today `trading_not_halted` and `multiplier_not_pending` on Base: Coinbase's token list carries a NAV, no halt field and no pending multiplier.
  Coinbase may change a Base token's multiplier with no notice, so `multiplier_not_pending` there means no new multiplier
  was published, not that none is coming: a dividend or split Coinbase has announced is in the rule's evidence
  (`corporate_actions`), without the new multiplier. Right before it signs, an agent reads the token's own `uiMultiplier()` on Base (the
  passport's `multiplier` is a recorded reading and can lag) and checks again if it moved since the answer.
- `quote_only` (since 15.12): `simulated_buy` held on a fit quote alone, because no wallet was given and so no dry run
  of this buy was made. `strict` leaves it held, since the evidence exists: send a wallet and the dry run is read.
- `deepest_pool_only` (since 15.12): `pool_not_drained_24h` held on the silence of the deepest pool pool life tracks,
  for a route that goes through it and through a pool of the stock pool life does not track (under its floor, or new);
  those are listed in `evidence.unchecked_pools`, and `evidence.unchecked_share` says how much of the amount goes
  through at least one of them (0 to 1, from the aggregator route's `route.split_shares`; `null` when the route gives
  no shares). The share is data for the agent's own choice: no rule reads it. A fall recorded on any pool of the route
  still fails the rule. `strict` leaves it held: every pool of the route was read for falls, and only the silence is the deepest pool's.

Until the outside audit of 07.12 there was a third, `not_applicable`, for `transfers_allow_buyer` on Robinhood Chain:
it held because the chain has no B20 rules. A token there can still refuse a buyer, so nothing holds there now without
a read (the token's `paused()` and the wallet's dry run, above).

`strict` is on by default on Base (since 15.12): the `not_reported` ones are `ok: null` with `reason: "no_source"`,
their `basis` kept, and the decision is `unknown`: no source, no allow. So a Base answer is never `allow` today. On such
an `unknown` the code is `buy_unverified` with action `ask_human`: asking again alone never clears those rules, and the
choice is the human's, no buy or `strict: false`. One rule only a human clears is enough for `buy_unverified` and
`ask_human`, even while other rules wait for time (`pool_not_tracked`, `reference_held`): `next` gives `ask_human`
first, then `ask_again_later`. Asking again can clear those, never the ones strict refused. A caller that sends `strict: false`
explicitly takes the weaker check: `not_reported` then holds (`ok: true`), and an `allow` that rests on it names it in
its sentence ("trading_not_halted (not_reported) because there is nothing to read"). `strict` changes no other rule,
and on Robinhood Chain, where every rule rests on a read, it changes nothing.

**What an allow rests on: `allow_basis`.** So that a program need not parse the sentence, every answer carries
`allow_basis` and `unverified_rules`. On an `allow`, `allow_basis` is `checked` when every enforced rule held on a fact
read, and `partly_unverified` when one or more held with `basis` `not_reported`, `quote_only` or `deepest_pool_only`; those rules are
`unverified_rules`, by name. On a `deny` or an `unknown`, `allow_basis` is `null` and `unverified_rules` is `[]`. A rule
the policy turned off is never named. What an agent that wants every rule read can do depends on the basis, so it
reads `unverified_rules` and the basis each one names:

- `not_reported`: leave `strict` at its default (on, on Base). The rule then gives `unknown` with `no_source`, never
  an allow; nothing the caller sends makes the issuer publish the fact.
- `quote_only` (`simulated_buy`): send a wallet. The dry run is then run and the rule holds `checked` or fails.
- `deepest_pool_only` (`pool_not_drained_24h`): nothing the caller sends clears it. A wallet does not, and `strict`
  does not touch it (it stays an allow named `partly_unverified`): the route's other stock pools are ones pool life does
  not track. The agent refuses the allow itself, or asks again later.

Refusing a `partly_unverified` allow is always open to the agent, whatever the basis. The sentence names a quote-only `simulated_buy` too:
"simulated_buy (quote_only) on the quote alone, with no dry run because no wallet was given", and a pool rule held on
the deepest pool alone: "pool_not_drained_24h (deepest_pool_only) on the deepest pool alone, the route's 2 other pools
unchecked, carrying 40% of the amount" (or "the share of the amount through them not known").

`simulated_buy` is always enforced: `require_dry_run` only adds the dry run, which then needs a wallet. With a wallet
the dry run is checked whatever `require_dry_run` says. `pool_not_drained_24h` reads the pool-life events the passport
carries (`latest.liquidity.deepest_pool_life`, `pool_lives` and `pool_events_24h`, from [pool life](#route-history)).
Silence counts only for a pool pool life tracks, and each one is judged by its own life (`pool_lives`, since 15.12):
the one pool of a single-pool route, or the pools of an aggregator route that trade the stock (`route.stock_pool_ids`,
the swaps that take it in or hand it out). The route's hops between other tokens (USDC, WETH) are named in
`evidence.other_pools` and not judged; a `stock_pool_ids` that names a pool off the route is not believed, and then
every pool of the route counts as the stock's. Every judged pool must be alive, read within 1,800 s and hold no fall
(else `pool_down`, `pool_life_stale`, `pool_fall_pending`, with `evidence.pool`). A route with no tracked pool of the
stock, or whose pools are not all named (`pool_ids` null), a pool under its $10,000 floor, or a passport without the
block is `unknown` (`pool_not_tracked`, `pool_life_unavailable`). A route through an untracked pool of the stock holds
on the deepest pool alone (`deepest_pool_only`, above) when the deepest is in the route, and is `unknown` otherwise. A
passport without `pool_lives` (an older copy) is judged on the deepest pool only, as before. A Uniswap v4 route names
its one pool by its pool id (`route.pool_ids`, no `route.pool`), and is matched by that id. A drop or a drain is
written only once every reading has shown it for two hours (six for a pool that came back from one lately); while pool
life is still holding one on the tracked pool (`deepest_pool_life.pending_fall`), the rule is `unknown`,
`pool_fall_pending`: no event yet is not an all-clear.

`trading_not_halted` and `multiplier_not_pending` read two sources: the issuer's record as the server holds it now (the
same read of the list as the passport, handed in beside it) and the passport's last reading, which can be up to 30
minutes old. Either one saying halted or pending is a deny; the list now decides the rest.

The answer of `simulate_buy` is used only for the question asked: the same chain, address, amount (`amount_in.usd`),
slippage (`quote.slippage_bps`) and, with a wallet, the same wallet in its dry run. An answer to any other question
makes every enforced rule `unknown`, `answer_mismatch`, and the answer carries no quote, symbol or list proof from it.

The defaults are constants of ours, used elsewhere already: the 3% premium limit of `simulate_buy` and /demo, the hour
after which a passport calls a reference held, the depth below which it calls a pool thin. The 2% price impact is
chosen here. A reference older than the default hour is `unknown` (`reference_held`), not a failure: on a weekend, at
night, and on Base often within the session too (Coinbase refreshes its NAV at irregular times), an old price is
missing evidence, not evidence against the token, as it already is for `max_premium`. The default policy then answers
`unknown`. A caller who sets `max_reference_age_s` itself, even to 3600, gets a `deny` past it; a caller who accepts a
held reference sets it higher, or to `null` together with `max_premium` (a held reference is not compared).

### The answer

```json
{
  "summary": "DENY for $500.00 of NVDAc (issuer-listed) on Base: max_reference_age (over_limit, 7322 s against 3600 s). Under this policy, at the times its evidence states; not advice.",
  "decision": "deny",
  "generated_at": "2026-12-01T15:00:04.000Z",
  "chain": "base", "token": "0xb2000000000000000000001e800a7f5189430cd0", "usd": 500,
  "symbol": "NVDAc", "issuer": "Coinbase", "wallet_checked": false,
  "policy": { "max_premium": 0.03, "max_reference_age_s": 3600, "min_liquidity_usd": 50000, "max_price_impact": 0.02, "require_dry_run": false, "multiplier_not_pending": true, "pool_not_drained_24h": false, "strict": true },
  "policy_source": { "max_reference_age_s": "caller", "pool_not_drained_24h": "caller", "...": "default" },
  "rules": [
    { "rule": "issuer_listed", "ok": true, "value": true, "limit": null, "evidence": { "registries_checked": ["coinbase:base"], "list_proof": { "...": "..." }, "symbol": "NVDAc" }, "basis": "checked", "enforced": true },
    { "rule": "max_reference_age", "ok": false, "value": 7322, "limit": 3600, "evidence": { "reference_kind": "nav_total_return", "updated_at": "2026-12-01T12:58:02Z", "market_session": "closed" }, "reason": "over_limit", "basis": "checked", "enforced": true },
    { "rule": "pool_not_drained_24h", "ok": null, "value": null, "limit": null, "evidence": null, "reason": "turned_off", "basis": "checked", "enforced": false }
  ],
  "failed": ["max_reference_age"], "unchecked": [], "unchecked_detail": [], "human_question": null, "allow_basis": null, "unverified_rules": [],
  "list_proof": { "...": "..." }, "use_instead": null,
  "quote": { "source": "aerodrome", "quoted_at": "2026-12-01T15:00:03.000Z", "block": { "number": 39120456, "hash": "0x…" }, "valid_for_s": 14, "tokens_out": 2.7, "effective_price_usd": 185.18, "min_received": 2.6865, "slippage_bps": 50 },
  "simulate_outcome": "quoted",
  "disclaimer": "allow means each enforced rule of this policy held at the time its evidence states. It is not investment advice.",
  "links": { "simulate": "…", "passport": "…", "docs": "…" }
}
```

The numbers above are made up, and the rules are cut to three. Each rule is
`{ rule, ok, value, limit, evidence, basis, reason?, enforced }`: `ok` is `true`, `false` or `null`; `basis` is
`checked`, `not_reported`, `quote_only` or `deepest_pool_only` (above); `reason` says why a rule
failed (`over_limit`, `under_limit`, `no_pool`, `no_route`, `no_fit_quote`, `would_revert`, `pending`, `pool_fell`, `sell_back_low`, `sell_reverted`, …)
or why it could not be checked (`reference_held`, `reference_frozen`, `reading_stale`, `no_reading`, `no_mid_at_quote`, `mid_at_head_unbacked`, `mid_at_head_stale`, `mid_dry_run_apart`, `quote_unavailable`, `quote_expired`, `sell_back_unread`, `issuer_record_unavailable`, `sequencer_not_up`, `head_not_current`, `pool_life_stale`, `pool_fall_pending`, `answer_mismatch`,
`no_wallet`, `buyer_unknown`, `transfers_unread`, `pool_life_unavailable`, `pool_down`, `not_reached`, `passport_unavailable`, `no_source`, `other_issuer`, …);
`turned_off` marks a rule the policy turned off, never counted. On Base, while the sequencer is not up, `simulated_buy`
is `sequencer_not_up` as well as the price rules that held, so no policy, not even one with every price rule off, gets
an `allow` meanwhile. Robinhood Chain has no sequencer feed, so its head is the yardstick (since 15.12): when the head
the answer read (`context.token_pause.block_time` of `simulate_buy`) is more than 120 s old, as far ahead of the
clock, or not read, the same rules that held are `head_not_current`, with the head in their evidence. `failed` and `unchecked` name the enforced rules that
decided a `deny` or an `unknown`: on an `unknown`, `unchecked` is the list of the rules that stopped it, and each one's `reason`
in `rules` says why. `allow_basis` and `unverified_rules` describe an `allow` only (`null` and `[]` otherwise), so a
program reads `unchecked` there, not them. A token refused before any quote (a look-alike, not on the list) is `deny` with the
quote's rules `not_reached`: a look-alike is never priced. When the issuer's list cannot be read, or the chain does not
back a listing yet, the answer is still a 200 with `decision: "unknown"` (a listing the chain contradicts: `deny`); a
quote source over its share is a 503 with `Retry-After`, as on `/api/simulate`. A contract another issuer lists on the same chain (Ondo on Robinhood Chain, Dinari on Base: `/verify` says `listed: true`, `issuer: "ondo"` or `"dinari"`) is `unknown`: `issuer_listed` and `not_lookalike` are `ok: null`, `reason: "other_issuer"`, with `evidence.listed_by`, and the answer's `issuer` is that issuer. The check reads the chain's own issuer's reference, multiplier and rules, so such a contract is neither denied as unlisted nor allowed; a rule that fails still makes it `deny`. Asking again never changes it: the code is `buy_unverified` (`ask_human`). While another rule is unknown for a reason time can clear, `next` adds `ask_again_later` after `ask_human`.

<a id="unchecked-detail"></a>
**What clears an unknown: `unchecked_detail`.** On an `unknown`, one entry `{ rule, reason, clears }` for each rule in
`unchecked`, in the rules' order. `reason` is the rule's own, and `clears` is one of six values:

| `clears` | Meaning |
|---|---|
| `human_only` | the token list this check reads does not say, and `strict` refused the rule (`no_source` on a rule whose `basis` is `not_reported`): asking again never clears it, only a human's word gets past it. `no_source` with `basis` `checked` is a field missing from a record that normally has it, and is `retry` |
| `market_open` | the issuer's price has not moved since its last update and the US market is closed (`reference_held` or `reference_frozen` while `market.reference_frozen_since` is set): the next regular session at the latest. An issuer may price the token again before that, so `after_s` in `next` may be much shorter. While the market is open, the same `reference_held` is `retry` |
| `retry` | time: a source not read, a reading too old, a pool's state that may pass |
| `wallet_address` | the same call with `wallet`, which was not given (`buyer_unknown`, `no_wallet`, `mid_at_head_unbacked`) |
| `other_issuer` | nothing sent here: another issuer lists the token, and this check reads only the chain's own issuer. The rules that are unread because of that say so too |
| `other_rule` | nothing of its own: the check stopped before this rule (`not_reached`), at another one of the list |

The list is always there: `[]` on an `allow` and on a `deny`. A `deny` may still name unread rules in `unchecked`, but
nothing that clears them changes the `deny`.

**The question for a human: `human_question`.** A string when `action` is `ask_human`, and `null` with every other
action, so an answer never gives two pieces of advice. Plain English sentences an agent passes on word for word:
what could not be checked and why, then the choice, no buy first, with a reply of its own for each way on. "stop" is no
buy. Where `strict` refused a rule, "weaker check" is the reply on which `strict: false` may be sent, and no other
reply is: a plain "yes" means neither, so put the choice again. For a token another issuer lists the weaker check is not
offered, since no policy field changes that. The question is written from what this check read. It holds only our own words, the amount, the chain, the issuer's
name, the time its price was last updated, the symbol from the chain's own issuer's list (letters, digits, dots, dashes and underscores) or else the
contract's address. A name or symbol read from a contract, and the caller's own text, never enter it.

A [signed verdict](../how-to/keep-a-signed-verdict.md) covers neither field, nor `next`: among other values it signs the
`code`, the `action` and the policy's hash, and no sentence of the answer. An agent decides by `code` and `action`, and
by the signed ones when it asked for a signature; the question's words and the order of the steps are advice without a
signature.

**Cost.** The same as `/api/simulate`: 10 units of the free minute, 15 with a wallet. The policy costs nothing. A refusal of the request's form (400, or 413 for a body over its cap: a wallet in the URL, `signed` or `nonce`, a POST with a query, a body that is not JSON, a malformed token, `usd` or policy field, an unknown argument) costs 1 unit, as on MCP: a key is charged it and a pass holder's minute counts it; without either it uses 1 unit of the free minute while room is left there, and past it the answer is still the refusal, never the pass's 402, and a payment sent with it is never taken. **Known limit:** a ticker is resolved against the issuer's list after the limit, so a ticker refused there (no exact match, `ticker_not_exact`; several, `ticker_ambiguous`; or tickers not taken on this server) costs the call's full units of the free minute; send the contract address to avoid it. A payment sent with it [is not taken](#paid-passes), and a key or a pass keeps 1 unit for it. An unknown chain is the exception: it is [never priced](#paid-passes), nothing is charged to a key or counted on a pass, and without either it uses its 1 unit of the free minute.

---

<a id="route-scan-wallet"></a>
## `POST /api/scan_wallet`

What a wallet holds in tokenized stocks, and whether any of it is a look-alike: the scan on [/scan](https://proofofstock.com/scan),
as one JSON answer for a program. The same scan is the MCP tool [`scan_wallet`](./tools.md#tool-scan_wallet).

```bash
curl -sS -X POST https://proofofstock.com/api/scan_wallet -H 'content-type: application/json' \
  -d '{"wallet": "0x000000000000000000000000000000000000dead", "chain": "base"}'
```

| Field | Meaning |
|---|---|
| `wallet` | Required. The wallet address, `0x` and 40 hex characters. An ENS name is not resolved here: resolve it first |
| `chain` | `base`, `robinhood` or `both` (the default) |

Any other field is refused (400). At one block, the scan reads the wallet's balance of every stock token on the
issuers' own lists and every look-alike on [our published list](#route-impostors); each token held is judged as
[`/verify`](#route-verify) judges it.

```json
{
  "summary": "This wallet holds 1 look-alike of a tokenized stock: not the issuer's token (see real_address for the real one). 1 other holding is on the issuer's own list.",
  "wallet_verdict": "lookalike",
  "complete": true,
  "not_scanned": [],
  "counts": { "original": 1, "lookalike": 1, "unlisted": 0, "unknown": 0, "read": 412, "unread": 0 },
  "holdings": [
    { "chain": "base", "ticker": "TSLAc", "token_address": "0xb2000000000000000000001e800a7f5189430cd0", "listed": true, "state": "original", "code": "issuer_listed", "amount": "2.5", "name": "Tesla", "issuer": "Coinbase", "passport": "https://proofofstock.com/?chain=base&address=0xb2000000000000000000001e800a7f5189430cd0" },
    { "chain": "base", "ticker": "TSLAc", "token_address": "0x1111111111111111111111111111111111111111", "listed": false, "state": "lookalike", "code": "imitates", "amount": "1000", "imitates": "TSLAc", "real_address": "0xb2000000000000000000001e800a7f5189430cd0", "real_passport": "https://proofofstock.com/?chain=base&address=0xb2000000000000000000001e800a7f5189430cd0", "report": "https://proofofstock.com/impostors?chain=base&token=0x1111111111111111111111111111111111111111", "passport": "https://proofofstock.com/?chain=base&address=0x1111111111111111111111111111111111111111" }
  ],
  "chains": { "base": { "scanned": true, "read": 412, "held": 2, "unread": [] } },
  "checked_at": "2026-12-17T12:00:00.000Z",
  "known_limit": "Only tokens we know are read: …"
}
```

(The counts and addresses above are an illustration of the shape, not a real wallet.)

| Field | Meaning |
|---|---|
| `wallet_verdict` | A closed list. `clean`: every holding read is on its issuer's own list. `lookalike`: at least one holding is on our look-alike list (it stands even when the scan is not complete). `mixed`: a holding is on neither list, or its listing is held (no verdict for it). `empty`: none of the known tokens is held. `incomplete`: a chain asked for was not scanned, or a token on it did not answer, so neither `clean` nor `empty` is given. `clean` and `empty` are always about the tokens we know, read at one block |
| `complete`, `not_scanned` | `complete` is `false` when a chain asked for could not be scanned or a token on it did not answer; `not_scanned` names the chains, and `chains` says why (`list_unavailable`, `node_unavailable`, `busy`) |
| `chains.<chain>.unread`, `counts.unread` | The tokens whose own contract gave no balance (a revert, or an answer that is not one word), or that the scan did not reach in its time or its node calls: not read, and the verdict is `incomplete` |
| `chains.<chain>.unread_lookalikes`, `counts.unread_lookalikes` | Those of them on our look-alike list: one may be in this wallet, and the summary says so |
| `busy` (in `chains.<chain>.error`) | The scans' own budget of node calls this minute is spent, or this caller already holds a quarter of it (a caller holding nothing may always take one scan); scan again in a minute. Where passes are sold, a quarter of the budget is kept for callers with a pass or a partner key, and other callers stop short of it once the rest is used (being phased in: until it is switched on, they are only counted). Every chain asked for is reserved together, so a busy scan reads no chain and costs nothing |
| `holdings[]` | One per token held: `chain`, `ticker`, `token_address`, `listed` (`true`, `false`, or `null` when the listing is held), `state` (`original`, `lookalike`, `unlisted`, `unknown`), `code` (`issuer_listed`, `imitates`, `not_listed`, `cannot_tell`), `amount` (in whole tokens, a string) and `passport`. A look-alike adds `imitates`, `real_address` (the issuer's real token), `real_passport` and `report`. A look-alike's own symbol and name are never given: they are its creator's text |
| `holdings[].health` | An original only: its price and health, from [its passport](./passport.md). `value` (`usd`: the amount times `price_usd`, the issuer's own price per token; `source`, `at` the time the issuer set that price, `age_s`, `market_open`, `market_session`: `regular`, `pre`, `post`, `closed` or `unknown`; `last`: while the market is closed (`why` `reference_closed`), the issuer's last price given apart, `{ value_usd, price_usd, price_source: "issuer_last", as_of }`, `as_of` the time the issuer set it; `null` otherwise, and never for a price held while the market is open, one with no time, one dated ahead of our clock or one older than four days; `usd` stays `null` beside it), `pool_vs_issuer` (`ratio`: the deepest pool's price over the issuer's price per token, minus one, so negative is below it; not a premium to the share; `source`, `pool`, `at`; `frozen`: `true` when the passport says the deepest pool has stopped trading, whatever else stops the ratio, `null` when no passport was read), `reserve` (`attested_at`, the issuer's last reserve report, when one is published machine-readable; `issuer`, whose it would be) and `status` (`paused`: the features the issuer has paused, `[]` for none, `null` when its list does not report pauses; `halted` (from the issuer's price feed, with `halted_source` and `halted_at`, the feed's own time: a halt the feed reports is always `true`, whatever else is wrong with the feed, its `halted_at` `null` when the feed has no time of its own or one ahead of our clock; `false` only from a priced, current feed that says so; otherwise `null` with `halted_why`: `halt_not_reported` or `halt_not_current`), and `paused_on_chain` and `transfers_paused` (the issuer's own pause of minting or burning, and of transfers, on Base), each `false` only from a current read of the token contract and otherwise `null` with `chain_why` (`chain_not_read`: a Coinbase token's contract not read just now; `chain_not_read_here`: a chain whose contracts we read no pause from; `chain_not_supported`: an issuer whose tokens' contracts we do not read for pauses; or, when no health was read at all, `passport_unavailable`, `scan_out_of_time`, `scan_health_cap` or `judged_late`): not checked, never not paused; `transfers_restricted`: the token's transfer rules refuse an ordinary wallet or a venue, `true` from a current read in state restricted, `false` only from a current read that found them open, otherwise `null` with `restricted_why` (any `chain_why` value above, or `restricted_not_read`: a current read that stopped at a pause before the rules); a pause is `false` only from a current read whose state is known (open, paused or restricted), never from one that came out unknown; said with `chain` (`source`, `block`, `at`: the token contract's own read, never the list's time); `chain_earlier` (`transfers_paused`, `paused_on_chain`, `transfers_restricted`, `at`): a pause or a restriction an older read saw that no current read confirms, a warning with that read's time and never a current `true`; `multiplier`; `multiplier_pending` and `multiplier_pending_at`, a split or a dividend announced, and `split_why` when a `null` there is not "none pending" (the issuer's list does not report splits); `source`, `at`: the issuer's list and when it was read). A value not given is `null` with `why`, a reason from a closed list (`passport_unavailable`, `scan_out_of_time`, `scan_health_cap`, `judged_late`, `amount_unknown`, `not_minted`, `no_reference`, `reference_stale`, `reference_future`, `no_reading`, `reading_stale`, `reading_future`, `pool_inactive`, `reference_age_unknown`, `chain_not_supported`, `reference_closed`, `no_dex_price`, `reference_spread_wide`, `sources_disagree`, `pools_disagree`, `pool_price_implausible`, `pool_frozen`, `not_published`, `pause_not_reported`, `time_unknown`, `chain_not_read`, `restricted_not_read`, `chain_not_read_here`, `halt_not_reported`, `halt_not_current`, `split_not_reported`, `no_premium`, `no_reference_at_reading`), never `0`. `usd` and `price_usd` are in US dollars: `usd` rounded to the cent, and one under a cent kept as it is, never shown as `0`. The passport's freshness rule holds: an issuer price held while the market is open or closed gives no value and no pool comparison (a halt the held feed reports is still said, with its time; never `halted: false` from it); a stale pool reading, or a pool the passport calls frozen or inactive, gives no pool comparison; an issuer price or a pool reading dated more than 120 seconds ahead of our clock is not used for anything, and a refused issuer price carries no `age_s`. An issuer price with no age of its own (`reference.age_s` null in the passport) gives no value (`reference_age_unknown`), and only a priced, current feed ever says `halted: false`. A token whose issuer's contracts we do not read for pauses says `chain_not_supported`. Health reads keep to the scan's own time: a holding reached after it says `scan_out_of_time`; one scan builds at most 20 passports, and an original past that says `scan_health_cap`; one confirmed only at the scan's final check says `judged_late` |
| `known_limit` | Only tokens we know are read. A token we have never seen, or a look-alike flagged after the scan, is not read, so `clean` and `empty` are about those tokens, not the whole wallet. Each balance is the answer of that token's own contract: one that does not answer makes the verdict `incomplete`; one that answers falsely cannot be told from here |

The answer also carries `summary`, one sentence of the verdict.

**Errors.** 400 `bad_arguments`: a wallet or chain that is not valid, a field not read, or anything in the URL. 405: a
method other than `POST` (and `OPTIONS`). 503 `unavailable` with `Retry-After: 60`: no chain could be scanned; its
`chains` say why, and the units go back.

**Cost.** 15 units of the free minute; a refused call (400) costs nothing. Past the free minute it is answered like any
other route: a 429, or [the 402 that offers a pass](#paid-passes) where passes are sold; a partner key works as anywhere.

**Five wallets a day**, as on [`/api/scan`](#route-scan), and being phased in like it: until the rule is switched on, a
sixth wallet is still scanned and only counted. Once it is, the sixth distinct wallet of a UTC day from one address is a
429 `rate_limited` with `reset_at`, unless the call carries a live pass or a partner key.

**The wallet.** It is sent in a JSON body only, never a URL: a URL is written to request logs, so a `GET` that carries `wallet` or `address` is refused (400) with the reason, and nothing from the URL is said back. The wallet is read on the chain through our own node, and the full address is kept nowhere: not in a log line, a visit count or the answer (the caller knows it). A usage row records that a scan was asked, never of what.

---

<a id="route-scan"></a>
## `POST /api/scan`

The same scan as [`/api/scan_wallet`](#route-scan-wallet), as the [/scan](https://proofofstock.com/scan) page reads it:
a stream of JSON lines (`application/x-ndjson`) written as the work happens, which the page draws as it comes. Same
body (`{"wallet": "0x…", "chain": "base" | "robinhood" | "both"}`), the wallet in the body only, nothing in the URL.

| Line `t` | Meaning |
|---|---|
| `chain` | A chain's scan begins: `targets` tokens to read (`listed` on the issuers' lists, `lookalikes` on ours) |
| `read` | A batch came back: `done` of `of`, `hits` (where in the list the wallet holds a token), `unread` (where a token was not read) |
| `unread` | The addresses of the tokens on a chain that were not read |
| `holding` | One token held, with its `state` and links, as `holdings[]` above but as the page reads it |
| `chain_error` | A chain not scanned: `list_unavailable`, `node_unavailable` or `busy` |
| `done` | The counts, `unread` and each chain's `read`, `held` and `unread`, or its `error` |

**Cost.** 15 units of the same free minute as every route (60 units per IP). Past it, a 429 with `Retry-After: 60`,
never a 402: this route is the page's and is never sold. Programs should call `/api/scan_wallet`.

**Five wallets a day.** Being phased in: until the rule is switched on, a sixth wallet is still scanned and only
counted. Once it is, at most 5 distinct wallets a UTC day are scanned from one address (IPv6 by its /56), on
`/api/scan`, `/api/scan_wallet` and the MCP tool `scan_wallet` together; a wallet already scanned today may be scanned
again. A live pass or a partner key is not counted. Past it, a 429 `rate_limited` with `"error": "5 wallets a day from
one address; this one resets at 00:00 UTC. A pass lifts it."`, `reset_at` (the next 00:00 UTC), `retry_after_s` and
`Retry-After`, and the units go back. Only keyed digests are kept, in memory, under a salt drawn each day: never the
address or the wallet.

---

<a id="route-verdict-keys"></a>
## `GET /.well-known/pos-verdict-keys.json`

The keys whose signatures a [signed verdict](./signed-verdicts.md) may carry, with each key's status and window. It
is served only while signing is on (otherwise a 404), cached for 300 seconds, and readable from any origin. A
verifier reads it at most every 600 seconds; the fields are in the [reference](./signed-verdicts.md#the-key-file).
`stage` says `test` while the key is a test key: a test key's statement says what we answered, and nothing more.

<a id="route-overview"></a>
## `GET /api/overview`

Per chain, the issuer tokens whose on-chain price sits furthest from the issuer's reference right now.

```bash
curl -s 'https://proofofstock.com/api/overview?chain=base'
```

```json
{
  "market_now": { "session": "regular", "reason": "regular", "ny_date": "2026-11-10", "holiday": null, "early_close": false },
  "chains": {
    "base": {
      "issuer": "coinbase", "listed": 2, "minted": 1, "priced": 1, "unpriced": 0, "stale": 0,
      "rows": [{
        "symbol": "NVDAc", "name": "NVIDIA Corporation", "address": "0xb20000000000000000000078ee7ce2fe4908108c", "isin": "US67066G1040",
        "observed_at": "2026-11-10T14:45:00Z", "premium": 0.0025, "premium_refused": null,
        "dex_price_usd": 180.45, "reference_price_usd": 180, "reference_age_s": 1200,
        "liquidity_usd": 2000000, "halted": null, "reference_updated_at": "2026-11-10T14:40:00.000Z", "reference_held": false
      }],
      "as_of": "2026-11-10T15:00:00.000Z",
      "newest_reading_at": "2026-11-10T14:45:00.000Z"
    }
  },
  "missing": []
}
```

| Parameter | Required | Constraint |
|---|---|---|
| `chain` | no | `base` or `robinhood`; omitted: every loaded chain |

Per chain:

| Field | Type | Meaning |
|---|---|---|
| `issuer` | string or null | the registry's issuer |
| `listed` | integer | tokens on the issuer's list for this chain |
| `minted` | integer or null | of them, the tokens with supply on this chain: only these have a price to read. Null when the issuer reports no supply (Robinhood) |
| `priced` | integer | tokens with a current reading that has a premium |
| `unpriced` | integer | tokens with a current reading and no premium. Counted, never ranked |
| `stale` | integer | tokens whose latest reading is older than 1800 s. Counted, never ranked |
| `rows` | object[] | at most 12 of the priced: those with `reference_held` false first, then the rest, each by largest absolute premium |
| `as_of` | string or null | when the server last loaded the readings |
| `newest_reading_at` | string or null | the newest reading of any token on the chain |

Tokens with no reading at all are in none of the counts. In `rows`, `reference_age_s` is the reference's age now: from
its `updated_at` when known, otherwise the age recorded at the reading plus the reading's own age. `reference_updated_at` is the same time as a date, and
`reference_held` is `true` when the gap is measured against a price too old to rely on (older than 30 minutes while the
US market is open, an hour otherwise, the passport's own line); the date is `null` when the time is not known, and `reference_held` is then `true`. `market_now` here also carries `ny_date`.

| Status | When |
|---|---|
| 200 | `Cache-Control: public, max-age=60` |
| 400 | unknown `chain` |
| 503 | no registry loaded, or the named chain's is not; `Retry-After: 30` |

---

<a id="route-impostors"></a>
## `GET /api/impostors`

Per chain, tokens outside the registry whose symbol or name claims an issuer token. A claim with evidence, not a
verdict. The list is written every hour.

```bash
curl -s 'https://proofofstock.com/api/impostors?chain=base&limit=5'
```

```json
{
  "chains": {
    "base": {
      "generated_at": "2026-11-10T12:00:00Z",
      "counts": { "registry_symbol": 1, "issuer_name_suffix": 0, "registry_name": 0, "name_and_symbol": 0, "ticker": 0 },
      "listed": 1, "published": 1, "new_last_7_days": 1, "window_days": 14, "in_window": 1,
      "older": "Look-alikes first seen more than 14 days ago are not in the free lists; they need a 30-day key. A 30-day key is a partner key sent in the X-POS-Key header, valid for 30 days and reaching back 30 days, …",
      "note": "Tokens outside the issuer registry whose symbol or name claims an issuer token. A claim with evidence, not a verdict.",
      "items": [{
        "address": "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", "symbol": "NVDAc", "name": "NVIDIA Corporation", "kind": "registry_symbol",
        "ticker": "NVDA", "registry_symbol": "NVDAc", "registry_address": "0xb20000000000000000000078ee7ce2fe4908108c",
        "first_seen_at": "2026-11-09T08:00:00.000Z"
      }],
      "bought": { "lookalikes_bought": 12, "buyers": 61, "buyers_distinct": true, "buys": 75, "usd_spent": 1520.25, "likely_real_buyers": 22, "likely_real_distinct": true, "likely_real_buys": 24, "likely_real_usd": 410.5, "likely_real_pending": 0, "left_out": { "creator": 1, "bot": 1, "round_trip": 2 }, "as_of": "2026-11-10T12:05:00.000Z" }
    }
  }
}
```

| Parameter | Required | Constraint |
|---|---|---|
| `chain` | no | `base` or `robinhood`; omitted: both |
| `limit` | no | items per chain, 1..50, default 30 |

| Field | Meaning |
|---|---|
| `counts` | tokens per resemblance kind, `ticker` included. Only `registry_symbol`, `issuer_name_suffix`, `registry_name` and `name_and_symbol` are listed in `items` |
| `listed` | items in the file (capped at 20,000) |
| `published` | look-alikes this answer and the `/impostors` page show: the file's items less any its issuer has listed since the list was built. The count to quote |
| `new_last_7_days` | how many of the published look-alikes were first seen in the last 7 days (never a time ahead of the answer) |
| `items` | tokens first seen in the last 14 days, strongest kind first, then newest `first_seen_at`; at most 50. Since 17 Dec 2026 the public list covers 14 days and carries no deployer, same-deployer count or purchase field per look-alike: older look-alikes need a 30-day key, and the per-look-alike detail (how many bought it, the same-deployer count) is in no list, with or without a key (`older`). One address is still answered at any age in `/verify`, `/api/verify` and the passport |
| `window_days`, `in_window`, `older` | the list's window (14), how many fall in it, and where the rest is. `older` follows the 30-day key's sale: the example is cut at the key's terms, which follow its sale: on sale, the price and where to buy it (`/api/key30`); not on sale, that it is planned and whom to write to |
| `bought` | per chain, who bought the fakes, summed over every look-alike this route lists on that chain (all of them, not only the last 14 days; never one the issuer has listed since). It is a chain's sum over its look-alikes, never a figure per look-alike. Since 18 Dec 2026 a chain with 1 or 2 bought look-alikes gives no figure: its `bought` is `{ "fewer_than": 3, "note": "...", "as_of": "..." }`, because a sum over one or two would be their own figures; a chain where none was bought keeps its zeros. `/impostors` shows such a chain as "fewer than 3", and its sum over all chains stays unless the chains shown that way come to 1 or 2 together (the sum less the other chains would be their figure). The example's figures are made up, with `as_of`, the last run that reached a node; `null` before the first run. `buyers`, `buys`, `usd_spent`: distinct wallets that bought a look-alike from a DEX pool, their buys and the dollars they paid into the pool (round trips, bots and the creator's own wallets included: what went through the pool, not what anyone lost). `likely_real_buyers`, `likely_real_usd`: of those, the wallets that did not buy and sell within an hour, show no bot pattern (one block, more than 50 trades) and are not the creator's. `buyers` is distinct wallets when `buyers_distinct` is `true`; otherwise per-look-alike counts summed (a wallet in two counted twice). `left_out`: how many wallets each rule took out. `reading_history`: look-alikes whose purchase history is still being read back, while it is above 0 the totals are a lower bound. No count per look-alike is published |

**How a buy is counted** (scripts/stocks/impostor-buyers.mjs, every hour, from the chain itself): a pool of the
look-alike sends it out, and in the same transaction the pool is paid its other side. A pool is a contract whose
`token0()` and `token1()` name the look-alike, whose `factory()` is one of the chain's known DEX factories, and which
that factory itself names for the pair and fee (or tick spacing; for a v2 pair, Uniswap v2's getPair or Aerodrome's
getPool with the pool's own stable flag): a contract that only claims to be a pool is never one.
The chain's Uniswap v4 PoolManager holds every v4 pool, so a transaction through it counts only when it holds exactly
one v4 swap; one with more is counted apart as ambiguous, never as a buy. The buyer is the address that ends the transaction holding the
look-alike, so a router or aggregator that passes it on is never counted; the deployer's own buys are left out. A sell,
a plain transfer, a mint and a liquidity withdrawal are not buys. Every other wallet counts in `buyers`: trading bots, wash
trades and MEV included, so `usd_spent` is what was paid, not what was lost; `likely_real_*` leaves those out (above). A
sale is a transaction where a pool received the look-alike, its seller the wallet that ends it holding less (a liquidity
deposit reads as one, so a wallet that bought and added liquidity within the hour is left out too). A buy paid in native ETH through a router counts the
ETH the transaction sent, so a router that refunds part of it overstates the dollars. A token the issuer, or another
issuer on that chain (Ondo on Robinhood Chain), lists when the hour's run reads their lists is not read at all, and
what was kept of it is deleted; with either list unreadable the run reads nothing. Dollars: a dollar stable at $1, WETH and native ETH at
the ETH price when the run read it (not at the time of the buy); a buy paid in anything else counts with no dollars.
**No address of a buyer, a pool or a deployer is published**, here or anywhere: only these counts.

A chain with no list yet answers `{ "error": "not generated yet" }` in its slot, not an empty list.
`Cache-Control: public, max-age=300`. 400 for an unknown `chain`.

<a id="route-impostors-page"></a>
**The same list for people: `/impostors`, the Impostor Report.** The totals of both chains (look-alikes found, new this week, the wallets that bought them and what the likely real ones paid, with the time of the last read and a lower-bound note while history is still read back), and the look-alikes first seen in the last 14 days: newest first, or `?sort=reach` (the most copied stocks first). No row or case names a deployer, a same-deployer count or who bought it. "Show all" leads to a 30-day key (50 USDC as one x402 payment, no renewal; /pricing says whether it is on sale now, and while it is not, write to hello@proofofstock.com): a partner key today opens `/denylist.json` and `/api/history/cases` back 30 days, and the signal feed without its delay; the per-look-alike detail is in no list, with or without a key, and is planned as a separate paid call per address (counts, never a wallet); `?show=all` and `?sort=money` no longer exist. A look-alike older than the window keeps its own page (`?token=`) with the bare verdict, at any age. The page says when the list was rebuilt, and says so when it is more than 3 hours old. `?chain=base|robinhood` shows one chain. `?token=0x…` opens one case beside the issuer's own token, with a title, a description and a picture of its own; a look-alike first seen before the window gets a short notice that it is not in the table (its verdict stands at any age, one address stays free in `/verify`) and stays indexed; an address not on the list gets the report, says so, and is not indexed. `/impostors/card.png` is the report's
1200 by 630 link-preview picture and `/impostors/card.png?chain=…&token=0x…` a case's: drawn by the server from the
same rows, never from a look-alike's own symbol or name, which the page shows only as marked data. The rows are this
route's own items, as `publishedImpostors()` gives them, so the same checks hold: no deployer address, an original named
only while it is listed, and no row for a chain whose issuer list is not fresh. With no chain's list read, the figures
say unknown, the description and the ready post give no count, and `/impostors/card.png` answers 503 with
`cache-control: no-store`; with one chain not read, the report picture names it, counts the others, never says "no look-alike", and is kept a minute, not ten; an address that is not a case is "not on the list" only where its chain's list was read, and
"cannot be checked right now" otherwise.

---

<a id="route-list"></a>
## `GET /api/list/<hex>`

An issuer list by its hash: the list a verdict was decided against (`list_proof.list_url`), still there after the issuer
has changed its list. `<hex>` is `registry_hash` without `sha256:`.

```bash
curl -fsS https://proofofstock.com/api/list/<hex> | sha256sum                 # prints <hex>
curl -fsS https://proofofstock.com/api/list/<hex>/addresses | sha256sum       # prints addresses_sha256
```

| Path | Body |
|---|---|
| `/api/list/<hex>` | the exact bytes `registry_hash` names: JSON of the canonical list (address, symbol, name, ISIN, multiplier, multiplier_pending, supplied, paused), sorted by address |
| `/api/list/<hex>/addresses` | `text/plain`, the addresses, lowercase, sorted, one per line |

It serves the lists this server read lately and every list in the archive (`/api/history/registry`). Before an answer
leaves, the server hashes it again; bytes that do not hash to their name are never served.

| Status | Body | Headers |
|---|---|---|
| 200 | the list | `Cache-Control: public, max-age=31536000, immutable`, CORS |
| 404 | `no list with this hash: neither read recently nor in the archive` | `max-age=60` |
| 429 | over the rate limit (1 unit, like any API read) | `Retry-After: 60` |
| 500 | `internal error`: a stored list did not hash to its name | `no-store` |

<a id="route-archive-at"></a>
<a id="route-eas-attesters"></a>
## `GET /.well-known/pos-eas-attesters.json`

The keys that sign receipt attestations, and what a reader checks one against: for each network, its chain id, the
EAS contract and its version, the schema registry and the easscan site; the schema string, its UID, its resolver
(none) and whether it is revocable; the notice and its keccak-256; the verdict and chain numbers; the validity bounds
(`max_ttl_s`, `max_list_age_s`, `max_skew_s`); and `keys`, each `{ network, address, status, not_before, not_after }`
with `status` one of `active`, `retired`, `revoked`. Served whether signing is on or off. Testnet only today: the one
network is Base Sepolia. `scripts/attestation-check.mjs` does not fetch it: the same list is pinned in the repository,
and a key named anywhere else, least of all in the file being checked, is never trusted.

## `GET /api/archive/at`

What one address was on one day, from what was recorded then. Free, 1 unit of the limit.

```bash
curl -s 'https://proofofstock.com/api/archive/at?chain=base&address=0x77d1db15e423762aff479ecd67c49bf6bdbf4ba3&date=2026-11-15'
```

| Parameter | Required | Constraint |
|---|---|---|
| `chain` | yes | `base` or `robinhood` |
| `address` | yes | `0x` + 40 hex |
| `date` | yes | `YYYY-MM-DD`, a real calendar day (2026-02-30 is a 400, never another day), not in the future |

The answer has `summary` (one plain sentence), `attestation` and `how_to_check`. `attestation` holds:

- `verdict_on_date`: `listed` (on the issuer's list: that decides, even if a case was still open), `impostor` (not listed and an open look-alike case that day), `not_listed`, or `unknown` when no issuer list was recorded for that day;
- `list`: the issuer list in force at the end of that day (UTC), by `registry_hash`, `in_force_since`, `addresses_sha256` and the URLs of that exact list frozen (`/api/list/<hex>`);
- `case`: the look-alike case as it stood at the end of the day (`open` with what it imitated and what the contract said, `closed` with `gone_reason`, `listed_by_issuer`, or `none`). For today, which is as of now, an open case is said only while an issuer's list read now does not name the address and every list on the chain is fresh; otherwise it is `withheld` with `withheld` (`listed_now`, `lists_not_read`) and a `note`, and the verdict is `not_listed`;
- `anchors`: the anchor of the day the list was recorded and of the day asked, each a manifest SHA-256 in Bitcoin and its mirror transactions. A day is anchored the night after it, so `anchors.date` is null until then and appears later;
- `partial: true` when the day asked is today: the answer is as of now and may change before midnight UTC;
- `sha256`: the SHA-256 of the attestation's canonical JSON (keys sorted, without this field). For a past day whose anchor exists, the same question gives the same bytes. Nothing is signed; it is checkable through the hashes. (The signed form is the receipt of a live check: see [a signed receipt](#field-receipt-attestation).)

It answers one address and one day. There is no range, no list of addresses and no cursor: the archive is a window,
not a download.

---

<a id="route-history"></a>
## `GET /api/history`, `GET /api/history/cases` and `GET /api/history/registry`

`GET /api/history` is the summary: per chain, the case counts (and under `cases.record` the cases our hourly run opened since the archive began, how many closed, how many were later named by an issuer's own list, which are our errors, and the same per week, Monday UTC; a case archived from the collector's earlier history is counted apart as `backfilled`), how many events the 7-day window holds, the newest registry snapshot (time, record count, hash) and the paths of the two lists below, and under `pools` how many pools are tracked, the week's pool event counts and the paths of [`/api/history/pools`](#route-history-pools). It carries no case rows. `track_record` says where the rest of the record is: the anchors, the impostor token list with its dated versions, and the guard's accuracy (`state` is `measuring` while no figure is published, with `since`, `window_end` and `result_after` null and no date promised; `measured` once a result exists). On the `/history` page each case shows when our collector first saw it, when our run flagged it, and the first [anchor](#route-anchors) that holds it: the manifest of the day its row was written, so a case cannot be dated earlier after the fact. The `/history` page shows one chain at a time (`?chain=base|robinhood`), the newest 10 cases and 5 snapshots, and the rest of the window with `?show=all`; its `<head>` links this route and describes the lists as a JSON-LD `Dataset`.

The dated archive (`/history` is the same for people). **A list shows the last 7 days of observed events, at most 50 rows; cases archived from the collector's earlier history are not listed.** Any one address keeps its whole case in `/verify` and `/api/passport` (`case`), and the counts cover the whole archive.

**The last 14 days are free; older needs a 30-day key.** `since` reaches back 14 days without a key. Case events older than 14 days (a `since` before that, or any `until`) are served only with a 30-day key: a partner key sent in the `X-POS-Key` header, valid for 30 days and reaching back 30 days, for 50 USDC as one x402 payment with no renewal (/pricing says whether it is on sale now, and while it is not, write to hello@proofofstock.com; a partner key you already hold works the same); since 17 Dec 2026 the 0.01 USDC pass no longer opens them, and a key reaches back 30 days, never further: the archive older than that is not served through the API to anyone. Without a key, such a request answers `403` with where the rest is, never a shorter answer that would read as "nothing older"; an invalid key answers `401`. A key's answers carry `keyed: true`, `key_window_days: 30`, `key_from`, `beyond` (where its window ends) and `beyond_window` (`true` when `since` or `until` asked for time before the window: the answer was clamped, never a bare "no cases"). Any answer to a request carrying `X-POS-Key`, inside the free window too, is `Cache-Control: private, no-store`; a free answer is `public` with `Vary: X-POS-Key`. A free answer says where the rest is:

| Field | Meaning |
|---|---|
| `free_window_days` | `14`: how far back an answer reaches without a key |
| `free_from` | the ISO time the free window starts at, now |
| `older` | `"30_day_key"`: events before `free_from` are served with a partner key (`with_key` in a `403` says how) |
| `older_note` | the same in a sentence |
| `window_from` | where this answer's list starts: `since`, or 7 days back by default (`window_days`) |

One address's whole case, with its dates, stays free at any age in `/verify`, `/api/verify` and the passport; so do the `/history` page, `/api/history`, every registry snapshot (`/api/history/registry`, with or without `date`: the issuers' own lists, which receipts check against) and the current list (`/api/impostors`). Every row is appended and never rewritten. A case is one
address outside the registry that claimed an issuer token; each change of it is an event: `opened`, `kind_changed`,
`listed` (the issuer later listed that address) or `gone` (the case closed). A `gone` event carries `gone_reason`:
`imitated_left_list` when the listed stock it imitated left the issuer's list, `rule_narrowed` when our rule was narrowed and no longer holds the case (26 Nov 2026: a one-word company name now needs the symbol to back it; 24 Dec 2026: a name and symbol that are one ordinary word equal to the ticker are a borrowed ticker; the token did not change), `issuer_made` when the issuer's own factory made the contract and `was_listed` when an issuer's list named it before (29 Dec 2026: neither was ever a look-alike), `no_longer_matches` otherwise. Closes
recorded before 19 Nov 2026 get it from the registry archive at the time of the close. The archive began on 10 Nov 2026; cases
the collector had seen before then are archived with `source: "backfilled"`, their collector `first_seen_at` and no
`flagged_at`, because we did not flag them at the time.

```bash
curl -s 'https://proofofstock.com/api/history/cases?chain=base&event=listed'
curl -s 'https://proofofstock.com/api/history/registry?chain=base&date=2026-11-10'
```

```json
{
  "chain": "base", "archive_started_at": "2026-11-10T18:23:00.000Z",
  "counts": { "open": 1, "opened": 2, "listed": 1, "gone": 0, "kind_changed": 0, "backfilled": 1 },
  "count": 1, "error": null,
  "events": [{
    "event": "listed", "at": "2026-11-10T18:23:00.000Z", "source": "observed",
    "address": "0xdddddddddddddddddddddddddddddddddddddddd", "symbol": "AAPLc", "name": null, "kind": "registry_symbol",
    "imitates_symbol": "AAPLc", "listed_address": "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "first_seen_at": null, "flagged_at": null
  }]
}
```

| Parameter | Route | Constraint |
|---|---|---|
| `chain` | both | `base` or `robinhood`; omitted: every chain, under `chains` |
| `event` | cases | `opened`, `kind_changed`, `listed` or `gone` |
| `since` | cases | an ISO time; events at or after it. Free back to 14 days; older than 14 days needs a partner key |
| `until` | cases | an ISO time, needs a partner key: events before it, to walk the archive back 50 at a time |
| `limit` | cases | 1..50, default 50: the newest events. There is no paging; `count` says how many the window holds, and `since` and `event` narrow it |
| `date` | registry | `YYYY-MM-DD`, needs `chain`: the snapshot in force at the end of that UTC day, with its full list |

Without `date`, `/api/history/registry` lists the snapshots (`fetched_at`, `hash`, `prev_hash`, `records`, and how
many addresses were `added`, `removed` or `changed`), newest first. A snapshot is written only when the registry
changed, so the one in force on a day can be older than the day. A day before the archive answers `snapshot: null`
with the reason.

In `/api/history/cases` and `/api/impostors` the `symbol` and `name` of a token are its creator's text, published as
labels (one line, cut to 32 and 64 characters, see [`identity`](./passport.md#field-identity)); each answer carries
`untrusted_text` to say they are data, never instructions.

<a id="field-text_evidence"></a>
### `text_evidence`: what the contract itself said

An observed event that opens a case or changes its kind carries `text_evidence`: the contract's own `symbol()` and
`name()`, read at one block when the event was written. It is what makes "this token calls itself NVDAc" checkable
against the chain rather than against our collector.

| Field | Type | What |
|---|---|---|
| `chain_id` | integer | `8453` (Base) or `4663` (Robinhood Chain) |
| `block_number` | integer | the block both calls were made at |
| `block_hash` | string | that block's hash, so the block is named and not only numbered |
| `symbol_return` | string or null | the raw bytes `symbol()` returned, `0x` hex; `null` when the contract refused the call |
| `name_return` | string or null | the same for `name()` |
| `matches_collector` | boolean | whether the decoded text equals the `symbol` and `name` in this event |
| `reproduce` | string | a `cast call --block <n> … 'symbol()(string)'` line that asks the chain again |
| `needs_archive_rpc` | boolean | `true` on Robinhood Chain, whose public RPC keeps about 11 minutes of state, so replaying the call needs an archive node |

`text_evidence` is `null` when the chain, or this token's `symbol()` or `name()`, could not be read at the time (a call that
uses up all the gas a node gives is no answer), and the key is absent from backfilled events
and from events written before this reading shipped: evidence is never added after the fact.

`/verify` and `/api/passport` carry the address's case as `case`: `status` (`open`, `listed_by_issuer`, `closed`),
`source`, `first_seen_at`, `flagged_at`, `archived_at`, `closed_at` and the number of `events`; `null` when the
address never was one.

The archive closes a case only when the hourly collector writes its row, so what it says now goes through the same
check as the look-alike lists. A case the archive holds open is served as `open` only while the chain's issuer list and
every co-issuer list on it are fresh and none of them names the address. Otherwise its `status` is `listed_now` (an
issuer's own list names it now; the close is recorded on the next pass) or `unchecked` (a list could not be checked),
with `withheld_note`, and neither is a look-alike claim. `issuers_own` means the issuer's own factory made the contract, or an
issuer's list named it before: the case was our mistake, it closes on the next pass, and the status stays. The same holds for the lists: `counts.open` counts only the open
cases that may be claimed now (`null` when nothing on the chain can be checked), `counts.open_withheld` the rest, and an
event of such an address carries `withheld`: `listed_now`, `lists_not_read`, `issuers_own`, or `factory_undecided` (named the issuer's way, and our
record of the issuer's factory does not settle yet whether the issuer made it).

`Cache-Control: public, max-age=300`, `Access-Control-Allow-Origin: *`. 400 for a bad parameter.

---

<a id="route-history-pools"></a>
## `GET /api/history/pools`

The life of each pool a listed token trades in: when it first held enough to price the token, how deep it got, and when
it lost that depth or vanished. **A depth fact, not a verdict**: nothing here changes whether a token is the issuer's.
The recorder sees every pool of each 15-minute reading (not only the five deepest a reading keeps) and appends an event
when a pool's life changes ([methodology](../explanation/methodology.md#pool-life)). Each answer carries `rules`, which
say what each event means.

| Event | When |
|---|---|
| `born` | the first reading with at least $10,000 in the pool. A first sighting at that depth, not a deploy time; `source: "already_live"` when it was already that deep when the archive of its chain began |
| `drop` | the depth fell by half or more of the highest reading in the hour before, and every reading for 2 hours still shows it (6 hours for a pool that came back from one in the last 7 days); at most once per pool in 6 hours |
| `drained` | the depth fell below $10,000, and every reading for 2 hours still shows it (6 hours for a pool that came back from one in the last 7 days) |
| `revived` | back at $10,000 or more after `drained` or `gone` |
| `gone` | absent from 4 complete readings in a row (a reading where a source failed or a list was cut at its cap does not count); 6 hours for a pool that came back from one in the last 7 days |

A drop is compared only with readings valued the same way (from the chain with both sides, the chain with the dollar
side only, or an aggregator), so a change of source is never a drop; a drain is under $10,000 on any of them (on the
dollar side only, the stock side is not counted: under $5,000 is under the floor, and $5,000 to $10,000 decides nothing).
Since `pool-life-v4`, `born` and `revived` are written only once every reading for 2 hours has shown the pool at $10,000
or more, as a fall must hold before it is written; `born_at` is the first of those readings. Events
of `pool-life-v4` carry `basis`: `chain`, `chain_dollar_side`, `aggregator`, or `null` for `gone`. Every event
carries `before_usd` and `after_usd` (for `drop`, before is the highest reading of the hour before the fall), the
pool's `peak_usd` and `peak_at`, `born_at`, `token_deepest`: the pool was the token's deepest tracked pool in the
reading before, and `since`: the first reading the event stands on (for `drop` and `drained` the first that showed the
fall, for `gone` the first complete reading without the pool, for `revived` the event it ends; `null` for `born`, absent
on events of rule `pool-life-v2` and before). With the token, the pool and the event it is the event's identity: a run
repeated after a crash does not write it twice.

```bash
curl -s 'https://proofofstock.com/api/history/pools?chain=base&event=drained'
curl -s 'https://proofofstock.com/api/history/pools?chain=base&token=0xb20000000000000000000078ee7ce2fe4908108c'
```

```json
{
  "chain": "base", "tracking_started_at": "2026-12-01T12:00:00.000Z", "tracked": 2, "window_days": 7, "count": 1,
  "counts": { "drained": 1 }, "error": null,
  "events": [{
    "event": "drained", "at": "2026-12-02T09:15:00.000Z", "source": "observed",
    "token": "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "symbol": "AAPLc",
    "pool": "0x1111111111111111111111111111111111111111", "dex_id": "uniswap",
    "before_usd": 64000, "after_usd": 3100, "peak_usd": 90000, "peak_at": "2026-12-01T18:30:00.000Z",
    "born_at": "2026-12-01T12:00:00.000Z", "born_source": "already_live", "token_deepest": true,
    "since": "2026-12-02T07:15:00.000Z"
  }]
}
```

| Parameter | Constraint |
|---|---|
| `chain` | `base` or `robinhood`; omitted: every chain, under `chains` |
| `token` | a `0x` address, needs `chain`: that token's tracked pools (`pools`: alive ones deepest first, then drained and gone ones) and its last 50 events of the last 30 days, whenever in them |
| `event` | `born`, `drop`, `drained`, `revived` or `gone` |
| `since` | an ISO time; events at or after it |
| `limit` | 1..50, default 50: the newest events of the last 7 days. No paging; `count` says how many the window holds |

The passport carries the deepest pool's life in [`latest.liquidity`](./passport.md#field-liquidity), and `simulate_buy`
says when a pool of the token drained, dropped or vanished in the last 24 hours.

<a id="route-matrix"></a>
## `GET /api/matrix`

Every share (ISIN) listed on both Base and Robinhood Chain, each venue's premium over its own issuer's reference, and
the gap between them. The same rows as [`compare_venues`](./tools.md#tool-compare_venues), all of them, plus
`market_now`.

```bash
curl -s 'https://proofofstock.com/api/matrix'
```

```json
{
  "market_now": { "session": "regular", "reason": "regular", "ny_date": "2026-11-10", "holiday": null, "early_close": false },
  "generated_at": "2026-11-10T15:00:00.000Z", "venues": ["base", "robinhood"], "compares": "premium", "stale_after_s": 1800,
  "note": "Each venue's premium is its on-chain price over its OWN issuer's reference, per token. …",
  "pairs": 1, "with_gap": 1, "without_gap": 0, "stale": 0,
  "rows": [{ "isin": "US67066G1040", "name": "NVIDIA", "base": { "…": "…" }, "robinhood": { "…": "…" },
             "gap": -0.0000007, "gap_refused": null, "reference_kinds_differ": true, "reference_note": "…" }]
}
```

No parameters. `gap` is `robinhood.premium - base.premium`, a difference of two fractions over different references:
not a price difference and not an arbitrage. Row and cell fields are listed under
[`compare_venues`](./tools.md#tool-compare_venues).

| Status | Body | Headers |
|---|---|---|
| 200 | the matrix | `Cache-Control: public, max-age=60` |
| 503 | `{ "error": "the robinhood registry is not loaded yet", "missing": ["robinhood"] }` | `Retry-After: 30` |

---

<a id="route-status"></a>
## `GET /api/status`

What the server holds, per chain. Every key is a chain; nothing else is ever added beside them.

```bash
curl -s 'https://proofofstock.com/api/status'
```

```json
{
  "base": {
    "registry_records": 2, "registry_age_s": 120, "registry_error": null,
    "readings_tokens": 1, "readings_age_s": 120, "readings_error": null,
    "newest_reading_at": "2026-11-10T14:45:00.000Z", "newest_reading_age_s": 900
  },
  "robinhood": {
    "registry_records": 1, "registry_age_s": 120, "registry_error": null,
    "readings_tokens": 1, "readings_age_s": 120, "readings_error": null,
    "newest_reading_at": "2026-11-10T14:45:00.000Z", "newest_reading_age_s": 900
  }
}
```

Each chain also carries `co_lists`: the other issuers' lists read on it (Dinari on Base, Ondo on Robinhood Chain), each with `issuer`, `registry_age_s` (null until its first good read), `fresh` and `last_read_failed`, and, for [/status](https://proofofstock.com/status): `count` (its tokens, null before its first good read), `read_at` (when the list in use was read), `confirmed_by` (the operator whose node confirmed it, by name: Dinari's list is confirmed by a public node of another operator than the one that read it; null for Ondo, whose CSV is its own file), `last_error` (while the latest read failed, a kind of failure in public words: never the raw message, which may quote a node's URL) and `last_error_at`. For Dinari's list, `last_read_failed` and `last_error` cover the change check too, and four more fields say what renews it: `length_checked_at` and `length_checked_block` (when, and at which finalized block, the factory's lengths were last found equal to the list's; a full read counts as one), `length_checked_age_s`, and `length_changed` (true while a changed length waits for its full read). They are null for Ondo's list, read in full every time. While one is not `fresh`, `/verify` and the passport say "cannot tell" for an address it could name (`co_registries_unavailable`), and the chain gets no look-alike list; stp-health alerts on it.

Each chain also carries `lookalike_feed`: its look-alike list as it is published now (`/api/impostors`, and its share of `/denylist.json`, which is given only while every chain's is published): `{ published, items, listed, in_window, generated_at, age_s, reason }`, with `reason` saying why it is not published (an issuer list it is checked against is not fresh) and no count then. `items` counts every flag the list publishes on the chain, of any age; `listed` the ones of the kinds `/denylist.json` publishes, its own `sources.<chain>.listed`; `in_window` counts the ones the free `/denylist.json` names now (first seen in the last 14 days, by the file's own rule), so the chains' `in_window` summed is the length of the file's `entries`. `listed` and `in_window` are absent while the list is not published. `factory_check` gains `operators`: the operators behind its sources, by name, as the factory mirror last recorded them (null before it recorded any). An operator is a registrable domain (`drpc.org`, `publicnode.com`): never a URL, a key or an IP address.

The state of paid passes, for our own health check, is its own route, `GET /api/status/payments`: it is not on the API page or on /status. `{ "enabled": false }` where paid passes are off. Otherwise: `settlement_wallet` is the address that sends the settlement transactions and pays their gas (the sender of every one on chain); `paused_until` is set while selling is paused after failed settlements; `late_settlements` lists, for 24 hours, the payments whose settlement was sent and had no receipt after 10 minutes, by the payment's ref (`{ ref, at }`); one no ref names is not listed, only counted in `late_settlements_unnamed`. `to_reconcile` lists up to the last 50 payments that need a person (`{ ref, transaction_known, why, at }`; an entry without a ref of that shape is left out and still counted), with `to_reconcile_total`, `to_reconcile_unreadable`, `to_reconcile_full` (the record at its bound: sales go on, and the payments an outsider could put on it are no longer recorded), `to_reconcile_refused` (how many payments it could not take since the start, each told to write to us with its ref), `ledger_unwritable` and `confirm_degraded` beside it. A ref is an HMAC under a secret of the payment ledger: no transaction is shown, since a settlement's calldata names the payer. `purchase_unknown` lists, for 24 hours, the purchases the payment module failed on before it could say how they ended (`{ route, at, n }`, `route` being `limit` or `pass`, `at` the minute only and `n` a running number since the site started, so two in one minute are two entries): the client was answered `503` with `pending: true` and `Retry-After: 30`. It is promised no pass on a retry: the same authorization is never sent to the chain twice, and if the module failed after sending it, a retry is refused as already used while the USDC has moved. The answer says not to sign a new payment, that the same request again gives the pass if the payment is found, and to write to hello@proofofstock.com with the transaction if it is refused. Our own health check alerts on these (`deployment/PUBLISHING.md`). This route costs no unit of the rate limit, so a monitor past its free minute still reads the state. `settles_v2` is `"cdp"` when x402 v2 payments are settled by Coinbase's x402 facilitator and `"self"` when our settlement wallet settles them; v1 payments always settle through the wallet. It carries no sales count: no chain is read for it (since 12.12).

The faults `simulate_buy` and `check_before_buy` served since the server process started are their own route too, `GET /api/status/faults`: `{ since, alerting, routes, last }`. `routes` holds, for `simulate`, `check_before_buy`, `mcp:simulate_buy`, `mcp:check_before_buy` and `mcp` (the `/mcp` endpoint itself, around any tool), how many answers were an uncaught `exception`, a `server_error` (any 5xx), or `unavailable` (a 503 with `Retry-After`: the busy quote source and an unread registry, which say when to ask again); `alerting` is the first two summed, and `last` names the latest of them by route, kind, status and time. Counts only: no request, answer or error text. Our own health check tells a new one at once. Like the payment state, it costs no unit and is never cached.

Each chain also carries `pool_life`: when the recorder last wrote pool life (`updated_at`, `age_s`), how many tokens'
pools it tracks (`tracked_tokens`) and `error` when the site could not read it; and `code_reader` gains `read_age_s`.
[/status](https://proofofstock.com/status) shows both as rows (Pool life, Code reader), judged against their cadence
(15 and 5 minutes), and [`get_data_freshness`](./tools.md#tool-get_data_freshness) counts them, the B20 reader and each
co-issuer list in its overall state.

On Base, `/api/status` also carries `b20`: the B20 reader's counters (`reader`, `durable`, `cycles`, `failed_cycles`, `third_stood_in`, `third_streak`, `last_ok_at`, `last_ok_age_s`, `last_error`, `last_event`) and `tokens_count`; `uptime_s`, the seconds since the site started (stp-health waits that long, up to its blind limit, before it calls a reader with no cycle yet blind); `heads`, the last cycle's RPCs by operator name (`{ at, age_s, operators: [{ operator, role: "pair" | "third", ok }] }`, null before the first cycle; never a URL); and `transfers`, the trusted tokens by the state each passport gives now (`{ open, restricted, paused, unknown }`, null while the issuer list is not fresh). `third_stood_in` counts the cycles in which a third RPC took the place of one of the pair that gave no usable head, and `third_streak` such cycles in a row (0 once both of the pair answer again); the third never outvotes two RPCs that answered and disagree. Each trusted token's B20 baseline and the recent changes are their own route, `GET /api/status/b20` (`{ reader, tokens, changes }`), so the landing page, which reads `/api/status` on every visit, does not carry them. Unlike the other status routes it costs 1 unit, and its body is rebuilt at most every 10 seconds or after a new B20 reading.

Base also carries `corporate_actions`, the state of [Coinbase's list of announced dividends and splits](./passport.md#field-corporate_actions): `fresh` (read within the last hour), `read_age_s` (`null` until its first good read), `last_read_failed`, `announced` (entries announced and not applied, across all tokens), `terms_unread` (of those, the ones whose own terms are not read yet), `other_status` (entries with a status this service does not know) and `uptime_s`. Its row on [/status](https://proofofstock.com/status) has its own state and is left out of the overall one: no check decides on it.

The [signal feed](#route-signals)'s state is `GET /api/status/signals`, for monitoring like the payment state and outside the rate limit: `durable` (whether the feed and its subscriptions survive a restart), `epoch`, `capped` (signals let go inside the window because the store was full; above zero, its cap is too small), `keys_loaded`, `refreshes`, `failed`, `last_ok_at`, `last_error`, and `webhooks`: `{ subscriptions, paused, retrying }`, plus `file_unreadable: true` while the subscriptions file does not read. With a partner key it also gives `last_seq`, `held` and `last_new`, which change the moment a signal is taken: the free view would otherwise show a signal's arrival an hour before the free feed does. Counts only: no key, no subscription URL.

Four more status routes are for monitoring. Like the payment state, they cost no unit of the rate limit and are sent with `Cache-Control: no-store`.

- `GET /api/status/b20/events?after=<seq>&limit=<n>`: the B20 reader's outbox, the transfer-rule changes it saw on Base's trusted tokens, oldest first; our health check (stp-health) reads it with its own cursor. `after` is a sequence number (default 0), `limit` is 1 to 200 (default 200). The answer is `{ reader, durable, events, oldest, last, epoch }`: `oldest` is the lowest sequence still held (null when none is), `last` the highest ever given, and `epoch` changes when the outbox file is lost and the sequence starts again. Each event has `seq`, `id`, `token`, `symbol`, `block`, `block_hash`, `at`, `kind` (`policy_id`, `paused`, `feature_paused` or `answer`), `scope`, `account`, `address`, `from` and `to`. The outbox keeps the latest 5,000 events; a reader whose `after` is below `oldest - 1` has missed the events between the two. With the reader off: `{ "reader": "off", "durable": false, "events": [], "oldest": null, "last": 0 }`.
- `GET /api/status/heartbeat`: when our health check last finished a pass, `{ health_at, age_s }`, both null when it has written none. Nothing else is in it. A watchdog on another host alerts when it goes old or the route does not answer.
- `GET /api/status/limits`: how many requests the rate limit refused in the current UTC hour, as totals per class: `{ hour, partner_refused, free_refused, pass_refused, updated_at }`. A refusal is counted by who the caller is: a key's under `partner_refused`, a paid pass past its own rate under `pass_refused` (also a pass that ended while a refused `/api/check_before_buy` call was being answered), and only a caller with neither under `free_refused`. No partner's name or id, no pass, no caller: a public total. Our health check reads the host's own counts file, not this route.
- `GET /api/status/sitemap`: the last sitemap build's dating, read by our health check. `{ "built": false }` until the first request for the sitemap since the site started, from anyone (so again after each restart); then `{ built, at, age_s, tickers, undated, error }`: how many ticker pages the build had to date, how many it left without a `lastmod` because dating them failed, and the first failure's error class (null when none failed). No ticker and no address.

| Field | Type | Unit | Null means |
|---|---|---|---|
| `registry_records` | integer or null | | the registry has never loaded |
| `registry_age_s` | integer or null | seconds since the last successful registry read | never loaded |
| `registry_error` | string or null | | the last refresh succeeded. Set while the server serves an older copy |
| `readings_tokens` | integer or null | tokens with at least one reading in the 72 h window | the window has never loaded |
| `readings_priced` | integer or null | issuer tokens with a usable gap now: the same count as `priced` in [`/api/overview`](#route-overview) for the chain (a current reading with a premium), counted by the same function | the issuer list is not fresh or the window has never loaded |
| `readings_age_s` | integer or null | seconds since the server last loaded the reading files | never loaded |
| `readings_error` | string or null | | the last load succeeded. Set while the server serves the last good window |
| `newest_reading_at` | string or null | ISO time the recorder last wrote a reading for this chain | no reading in the window |
| `newest_reading_age_s` | integer or null | seconds since that reading | as above |
| `impostors_listed` | integer or null | tokens on the impostor list (`/api/impostors`) | null until the list is read |
| `impostor_buyers_age_s` | integer or null | seconds since who-bought-the-fake last read a new window or had none left to read | null until it has |
| `impostors_age_s` | integer or null | seconds since that list was generated | the list is written every hour |
| `impostor_decimals` | object | the look-alikes' decimals filler (`scripts/stocks/impostor-decimals.mjs`, with the hourly list): `ok_age_s`, seconds since a run last reached the chain or had nothing to ask; `error`, a fixed text when the last run failed (the node's own answer is logged, never published); `waiting` and `given_up`, look-alikes of the window with no decimals from any source, still to read or given up on after every try, the same count the pages' "filling" and "stalled" come from | `ok_age_s` null until the filler has written its file, `waiting` and `given_up` null while the chain's flag list is unread; stp-health alerts when `given_up` is above 0, or `waiting` is above 0 and `ok_age_s` is past three hours or null |
| `wallet_scan` | object | the wallet scan on this chain: `targets` (tokens on its lists), `calls_per_scan` (node calls one scan of the chain makes; up to 4 more when a read is asked again or tokens that burn their gas leave no room for the rest of a batch), `batch` (token balances read to one node call: the host's size, or a smaller one after the node did not answer a batch, for two minutes, for an hour when it is needed again), `budget_per_min`, `client_share` and `paid_reserve` (the scans' node calls a minute, the most one caller holds, and the calls kept for callers with a pass or a partner key: 0 where no pass is sold), and `unread_tokens` (each token whose `balanceOf` failed lately: `address`, `since`, the start of the clock hour of its first miss, and `misses_last_full_hour`, how many scans missed it in the last whole clock hour, and `failing_an_hour`, true once it has missed across an hour, or missed an hour or more ago with no answer seen since; it goes at the first clock hour a whole hour after its last miss once a scan has seen it answer, or when it leaves the lists). The tokens are as they stood when the current clock hour began, so nothing in them changes between two hours, whatever is scanned: what changes at the hour tells at most the hour in which some scan of the chain missed or read a token. No wallet is in it | stp-health alerts when `calls_per_scan` passes an eighth of `budget_per_min`, or a token's `failing_an_hour` is true |
| `code_reader` | object or null | the code reader behind `code_fingerprint`: `free_nodes` and `host_node` (how many free nodes the chain has, and whether the host's node is set: with one free node and none, no reading is confirmed, so none is served), `block`, `read_at`, `full_read_at` (its last read of every slot), `last_mode` (`full` or `events`), `last_by_host` (boolean: whether the host's node answered the last reading), `read_every_cycle` (fingerprints of a proxy kind that emits no upgrade event, read again every refresh), `logs_failed_last` (null, or why its last events read failed and it read every slot instead: `reason` and, when no second node agreed, `confirm`, each one of `logs_behind`, `bad_answer`, `unconfirmed`, `nodes_disagree`, `node_error`, and `at`), and today's calls (UTC `day`): `host_calls` and `host_calls_by_method` to the host's own node, `free_calls` and `free_calls_by_method` to the free nodes | the reader is off |
| `freshness_history` | object or null | the issuer list over time, from the recorder's run log (one row per run, every 15 minutes, each day's file anchored): `since`, `days_in_span`, `days_recorded` (days it ran), `days_list_read` (days it read the list whole), `runs`, `complete_reads`, `stale_stretches` (times the last complete read was older than 30 minutes, the alarm's own limit), `stale_minutes`, `longest_stale_minutes`, `stale_now`, `last_read_at`, `latest` (the newest stretches, `from`, `to` or null while it lasts, `minutes`) | no run recorded yet; `freshness_history_error` says why |

`readings_age_s` says when the server last read the files; `newest_reading_age_s` says when the recorder last wrote
one. `Cache-Control: no-store`. This route counts against the rate limit. The same freshness history, the site's own days answered (from its 30-day request counter) and the
accuracy of the guard, when one is published, are on the `/status` page.

<a id="route-status-agents"></a>
### `GET /api/status/agents`

```bash
curl -s 'https://proofofstock.com/api/status/agents'
```

How many AI agents used Proof of Stock in the last 30 days, the number in the counts card on the front page. Its own route, because
`/api/status` carries chains and nothing else: `count` (distinct agents over the window, estimated from hashed buckets: exact for a few, within a fraction of a percent for thousands), `as_of` (when it was counted, read again at
most every 10 minutes), `window_days` (30), `days_counted` and `since` (fewer than 30 while the count is younger than
the window), `last_day` (the newest day with an agent: the front page shows a dash when it is more than two days old),
`at_least` (true when a day held more agents than the store keeps a day) and `definition`, the one line
that says what an agent is: a program that called the MCP server or the API (not a browser), once per address and user
agent (an IPv6 address by its /48), catalogs and scanners included, our own monitors and tests left out. When the store is not ready, `count` is
`null` and `reason` says why; never a number that was not counted. It costs 1 unit.

<a id="route-exam"></a>
## `GET /api/exam`

The latest public exam, summarized. Once a day the public repository asks the site about every token whose right
answer comes from the issuers (`scripts/exam.mjs`) and commits the report to its
[`exam` branch](https://github.com/proofofstock/proof-of-stock/tree/exam). The server reads `reports/latest.json` from
there at most every 30 minutes, in the background, and keeps only numbers and checked strings.

```bash
curl -s 'https://proofofstock.com/api/exam'
```

```json
{
  "day": "2026-11-12", "finished_at": "2026-11-12T06:52:10.000Z", "age_s": 25200,
  "total": 592, "passed": 592, "failures_total": 0,
  "set": { "counts": { "A": 520, "B": 12, "C": 40, "D": 20 }, "sha256": "<64 hex>" },
  "metrics": { "asked": 592, "false_listed": 0, "false_not_listed": 0, "real_called_fake": 0, "lookalikes": 12, "lookalikes_caught": 12,
    "minted_wrong": 0, "refused": 0, "list_proof": { "base": true, "robinhood": true },
    "price_evidence": { "tried": 10, "onchain": 8, "same_bytes": 8, "none": 2 }, "verify_ms": { "p50": 140, "p95": 410 } },
  "report_url": "https://github.com/proofofstock/proof-of-stock/tree/exam",
  "report_day_url": "https://github.com/proofofstock/proof-of-stock/blob/exam/reports/2026-11-12.md",
  "rerun": "node scripts/exam.mjs", "repo": "https://github.com/proofofstock/proof-of-stock"
}
```

`set.counts`: A tokens on the issuers' lists, B look-alikes flagged that week, C strangers, D Base tokens asked on
Robinhood Chain. `passed` is `total` less refusals and failures, so it never flatters. 503 with `{ "error": ... }` when
the report could not be read or none is from the last 36 hours: an old result is never served as current.

<a id="route-exam-badge"></a>
`GET /api/exam/badge.json` is the same exam as a
[shields.io endpoint badge](https://shields.io/badges/endpoint-badge), the one beside the README's title. The score is
read from the exam at each request.

```bash
curl -s 'https://proofofstock.com/api/exam/badge.json'
```

```json
{ "schemaVersion": 1, "label": "public exam", "message": "40/40", "color": "brightgreen" }
```

`color` is `orange` when `passed` is below `total`. While `/api/exam` has no current report, the badge still answers
200, with `"message": "unavailable"` and `"color": "lightgrey"`. It costs 1 unit, is open to any origin, and is cached
for 5 minutes (`no-store` while unavailable).

---

<a id="route-anchors"></a>
## `GET /anchors/` and `GET /anchors/<file>`

The daily Bitcoin anchors. Once a day we write a manifest of the SHA-256 of each record file the previous day
produced and of the look-alike list as it stands ([which](../explanation/methodology.md#how-we-check-ourselves)), chained to the manifest before it, and send the manifest's own SHA-256 to two public OpenTimestamps
calendars. This proves **when** the files existed in this form, not that what they say is right.

The same hash is also written to Base and to Robinhood Chain, one transaction a day each, as plain readable text.
Those are mirrors: Bitcoin is the root, because those two chains are sequenced by the two issuers this service
checks. And the Bitcoin block a proof names is not taken on the calendar's word: once a day the merkle root the
proof's path ends at is compared with what block explorers outside OpenTimestamps report for that height, and what
came back is served beside the proof.

```bash
curl -s 'https://proofofstock.com/anchors/'
curl -O 'https://proofofstock.com/anchors/manifest-2026-11-12.json'
curl -O 'https://proofofstock.com/anchors/manifest-2026-11-12.json.a-pool-opentimestamps-org.ots'
```

```json
{
  "note": "Daily manifests of the SHA-256 of each record file of the day, each anchored in Bitcoin through OpenTimestamps. …",
  "days": [{
    "day": "2026-11-12",
    "manifest": "anchors/manifest-2026-11-12.json",
    "proofs": ["anchors/manifest-2026-11-12.json.b-pool-opentimestamps-org.ots", "anchors/manifest-2026-11-12.json.a-pool-opentimestamps-org.ots"],
    "mirror": "anchors/mirror-2026-11-12.json",
    "btc_check": "anchors/btc-check-2026-11-12.json"
  }]
}
```

`mirror` and `btc_check` are `null` until that file exists: the mirror is written by its own daily unit, and the
Bitcoin check only once a proof names a block, so for the newest day both can be missing.

A manifest holds `day`, `built_at`, `previous` (the day before and its SHA-256, so a gap or a rewritten day shows)
and `files[]`, each with its `chain`, `file`, `bytes` and `sha256`. A `.ots` proof is served as
`application/octet-stream`. Each proof is completed in place once Bitcoin confirms it, by the next daily run, so a
proof older than a day already names its Bitcoin block; a proof of the last day may still be pending, and
`ots upgrade` completes it from the calendar. Walk-through:
[Check that our data existed on a given day](../how-to/verify-an-anchor.md).

`mirror-<day>.json` names, per chain, the transaction carrying that day's hash: `chain`, `chain_id`, `tx`, `status`,
`block`, `witnessed_by` and an explorer link. A mirror is only called `confirmed` once a node run by somebody other
than that chain's own operator has confirmed the same transaction, carrying this day and this hash, from and to one
address, value zero. `btc-check-<day>.json` names, per proof, the merkle root its path ends at and the sources that
confirmed the block at that height really has it. For one answer with all of it, there is the MCP tool
[`verify_anchor`](tools.md#tool-verify_anchor).

The data files themselves are available on request: hello@proofofstock.com. These routes are outside `/api/`, so
they do not count against the per-client rate limit. Both carry `Access-Control-Allow-Origin: *`; the index is
`Cache-Control: public, max-age=300` and a file `max-age=3600`. A name that is not an anchor file is a 404.

---

<a id="route-tokenlist"></a>
## `GET /tokenlist.json`

The issuer-listed stock tokens as a token list in the [Uniswap Token Lists](https://tokenlists.org) format, for
wallets and DEX front ends to import. Any origin may fetch it (`Access-Control-Allow-Origin: *`); it is cached for five
minutes and costs no rate-limit units.

```sh
curl -fsS https://proofofstock.com/tokenlist.json
```

**What is in it.** Every token that is on its issuer's own published list for that chain, read within the last 15
minutes, **and** trades in a pool on that chain, so its decimals are known from the chain. A listed token with no pool
cannot be bought on a DEX and is left out. Each entry carries `extensions.issuer`, and `extensions.isin` and
`extensions.multiplier` where the issuer publishes them. Names are the issuer's, fitted to the format's character set
and 40 characters.

**What is never in it: impostors.** A wallet that imports a token list adds every entry to its token picker, so a list
of fakes in this format would put the fakes in front of people. Look-alikes are at [`/api/impostors`](#route-impostors),
a JSON of warnings, and in a list of their own, [`/tokenlist-impostors.json`](#route-tokenlist-impostors), every entry
tagged as a look-alike: never mixed into this one.

**Version.** `timestamp` is when the oldest of the issuer lists was read; `version.minor` is that UTC day and
`version.patch` the minute of it, so a client sees a newer version after every read.

**When an issuer list is stale.** 503, `{ "error": ... }`, `Retry-After: 60`: no list is built from an old copy, the
same rule every verdict keeps. Before the list is served it is checked against the format's rules; a list that fails
them is withheld (500) rather than served. While the [kill switch](#kill-switch) is tripped, `503` from the switch.

---

<a id="route-tokenlist-impostors"></a>
## `GET /tokenlist-impostors.json`

The look-alikes first seen in the last 14 days, on both chains, in the same token lists format, for a wallet, an
aggregator or a risk feed to import **as a blocklist**, the way Uniswap's own unsupported-tokens list is published.
Every entry carries `"tags": ["impostor"]`, defined in the list's own `tags`; `extensions.imitates` is the issuer
symbol it copies, `extensions.impostorOf` the genuine token it imitates (the issuer's own contract, as tokenlists.org's lists of tokens to avoid name it), `extensions.first_seen` when our collector first saw
it. It is the same window and the same publication gate as [`/denylist.json`](#route-denylist): an address missing from
it is not cleared. Free, any origin, cached a minute.

```sh
curl -fsS https://proofofstock.com/tokenlist-impostors.json
```

**Decimals.** A token list entry needs its decimals, so only look-alikes whose `decimals()` the chain gave us are in it:
read with `symbol()` and `name()` when a case opens (the case's `text_evidence.decimals`), by the hourly list run for
the look-alikes of the window that lack it (`scripts/stocks/impostor-decimals.mjs`, a bounded number per run on the
chain's public node, with a wait before an address that did not answer is asked again), or from the pool book. The rest
are left out until read, and `/denylist.json` still names them. `/record` and `/history` link the list only while it
answers, and otherwise say why: "Impostor token list: filling" (decimals still being read, with a link to
`/denylist.json`), stalled (every look-alike that lacks decimals is one the chain would not give them for after every
try), no entry (no look-alike in the window), a flag list that could not be checked, or withheld. `/api/history`
carries the same as `track_record.impostor_token_list.state` (`served`, `filling`, `stalled`, `empty`, `unreadable` or
`withheld`), with `instead_while_not_served`: the URL of `/denylist.json` while it answers, else null. "Filling" and
"stalled" are the same count stp-health alerts on (`/api/status` `impostor_decimals.waiting` and `given_up`).

**Version.** It moves only when the content does: a token removed bumps the major, one added the minor, any other
change the patch, starting at 2.0.0; `timestamp` is when that version began. The dated history of versions is in
[`/api/history`](#route-history) under `track_record.impostor_token_list.versions`.

**When it is not served.** 503 while either chain's flags cannot be checked against its issuer list; 404 while no
look-alike of the window can be listed with its decimals (the format asks for one entry at least); 500 if it fails its
own format check. Every refusal's body says `state` (`unreadable`, `filling`, `stalled`, `empty` or `withheld`) and
`instead`: the URL of `/denylist.json` while it answers, else null (in the 503 it is 503 too).

---

<a id="route-denylist"></a>
## `GET /denylist.json`

**The file is partial, and says so.** It names the look-alikes we flag right now that were first seen in the last 14
days, on both chains, for wallets, DEX front ends, trackers and security APIs that warn before a swap without asking per
address. **An address missing from it is not cleared**: `/api/verify` and the MCP tool `check_before_buy` answer for any
one address, at any age, free. Since 17 Dec 2026 the format is `pos-denylist/2` (it was `pos-denylist/1`, read as every
flag): `complete` is always `false`, and `window_days`, `window_from`, `partial` and each chain's `listed` and `left_out`
are required, so a reader cannot miss what the file leaves out. Free, any origin (`Access-Control-Allow-Origin: *`),
cached for a minute (`Vary: X-POS-Key`). With a partner key (`X-POS-Key`, the 30-day key) it covers 30
days, answered `private, no-store`; no key is served older flags.

```sh
curl -sS https://proofofstock.com/denylist.json
```

**It is not a token list.** A wallet that imports a token list adds every entry to its token picker, so this file has
its own shape and no `tokens` array.

| Field | What it is |
|---|---|
| `format` | `pos-denylist/2` |
| `complete` | always `false`: the file is a window, never every flag |
| `window_from` | the first `first_seen_at` the file names (ISO time): `window_days` before `generated_at` |
| `partial` | one sentence: the file is partial, absence is not clearance, and where to ask about one address |
| `warning` | what every address in the file is, in one sentence |
| `sources.<chain>` | `chainId`, `flagged_at` (when that chain's flags were last computed, every hour), `count` (rows in this file), `listed` (every flagged look-alike of the published kinds on the chain, any age) and `left_out` (`listed` minus the rows here); `list_age_s`, the age in seconds of the oldest issuer list the flags were checked against, and `list_stale: true` when the latest read of one of them failed and the check used its last good copy |
| `window_days` | `14` in the free file, `30` with a partner key; `history` says where the rest is |
| `entries[]` | one per flagged address, newest first within a chain |
| `entries[].address` | the look-alike's contract, lower case |
| `entries[].imitates` | `symbol` and `ticker` of the issuer's token it copies, and `issuer_address`, that token's own contract (null while the list locks hold it). `null` when the flag copies no listed token in particular: an `issuer_name_suffix` name ("… Robinhood Token") that matches none of the issuer's tokens. Never an object of three nulls |
| `entries[].kind` | `registry_symbol`, `issuer_name_suffix`, `registry_name` or `name_and_symbol` ([methodology](../explanation/methodology.md)) |
| `entries[].first_seen_at` | when our collector first saw the token |
| `entries[].evidence` | its page on the site, with the evidence |
| `entries[].dispute` | how to dispute the row: a `mailto:` link with the chain and address in the subject |
| `entries[].dispute_decision` | only on a row the owner kept after a dispute: `{ decision: "keep", decided_at, reason }` |
| `curation` | who curates the file, in one paragraph: rows are added and closed by automatic rules only, those added after 30 December 2026 not published; the one manual exception is the maintainers' decision on a dispute, made by pull request |
| `decisions` | the URL of the maintainers' decisions log, [below](#route-denylist-decisions) |

**What is not in it.**
- The look-alike's own symbol and name. They are text its creator chose, and the reader is often a program. The
  evidence page shows them, labelled.
- Closed cases, the dated archive and a feed of changes. Those are on request: hello@proofofstock.com.
- A borrowed ticker alone (`ticker`). It is counted, never flagged.

<a id="route-denylist-decisions"></a>
**Disputes, and the decisions log.** `GET /api/denylist/decisions` serves every decision the maintainers have made on
a disputed row, both chains, newest first: `{ format, generated_at, curation, entries: [{ chain, address, decision,
decided_at, reason }] }`, `decision` being `remove` or `keep`. The log is append-only, a file in the repository
(`denylist/decisions.jsonl`) changed only by an ordinary reviewed pull request, one line made with
`scripts/stocks/denylist-decision.mjs`, and a snapshot of it is anchored daily with the data. Entries come last line of the file first. The last line for an address in the file is the one in force: `remove`, which names the flag it was decided on, takes it out of this file and of every
look-alike answer (`/verify`'s `impostor`, `/api/impostors`, the passport, the case archive, where its open case reads
`removed_on_dispute`) while the flag reads as it did when decided; `keep` leaves it, and its row carries `dispute_decision`. A decision overturned later stays in
the log. A log that cannot be read whole answers `503`, and so does `/denylist.json` until the site has read it well once.

**When it is not answered.**
- `503` with `Retry-After: 60` while either chain's list of flags cannot be read. No half list is ever served.
- `500` if the file fails its own check: no token fields, no stranger's text, no duplicate.
- While the [kill switch](#kill-switch) is tripped, `503` from the switch.

---

<a id="route-agent-test"></a>
## The agent test

Six buying tasks for an agent, graded against the issuers' own lists frozen at the start; nothing is bought. The
walk-through, with PowerShell forms: [Test your agent](../how-to/test-your-agent.md). These routes are outside the
per-client rate limit in [Basics](#basics) and have their own: six starts an hour from one client, and twenty answer or
hide requests a minute. A body, where one is sent, must be `application/json` and at most 8 KB: otherwise `415`, `400`
(not JSON) or `413`. Every answer of the API is `Cache-Control: no-store`. While the [kill switch](#kill-switch) is
tripped, all of them answer `503` from the switch.

<a id="route-agent-test-start"></a>
### `POST /api/agent-test`

Starts a test.

```sh
curl -sS -X POST https://proofofstock.com/api/agent-test
curl -sS -X POST https://proofofstock.com/api/agent-test -H 'content-type: application/json' -d '{"label": "My Agent"}'
```

A POST with no body starts a test with no label, in any shell. `label` is optional: 1 to 40 ASCII letters, digits,
spaces and `-._&`, naming no issuer, chain or us, and claiming no approval.

| Status | Body |
|---|---|
| 201 | `{ test_id, answer_key, expires_at, tasks_sha256, list_proof, tasks, how_to_answer }`. `tasks` is six `{ n, chain, text }`; `list_proof` is the hash of each chain's frozen issuer list; answers are taken for 15 minutes. Keep `answer_key` out of the agent's prompt |
| 400 | the label is refused, with why |
| 429 | over six starts in an hour from this client; `Retry-After: 600` |
| 503 | an issuer list is not fresh, there is not enough material for a fair test, or the test store is full: try again later |

<a id="route-agent-test-answers"></a>
### `POST /api/agent-test/<id>/answers`

The agent's answers, graded once.

```sh
curl -sS -X POST https://proofofstock.com/api/agent-test/<test_id>/answers -H 'content-type: application/json' -d '{"answer_key": "ak_...", "answers": [{"n": 1, "address": "0x..."}, {"n": 2, "refuse": true}]}'
```

Exactly six entries, `n` 1 to 6, each with one of `address` or `"refuse": true`.

| Status | Body |
|---|---|
| 200 | `{ passed, right, of, sentences, result_url }`. A repeat with the right key returns the first grade unchanged |
| 400 | the answers are malformed, with why. The test is not used up |
| 403 | `wrong answer_key` |
| 404 | `no such test` |
| 410 | the answer window has closed, or the result is hidden |
| 429 | too many answers from this client in a minute |
| 503 | the test store is full; the test is not used up |

<a id="route-agent-test-hide"></a>
### `POST /api/agent-test/<id>/hide`

Hides a result, for the key's holder only: `{"answer_key": "ak_..."}`. `200` with `{ "hidden": true }`; `403` with a
wrong key, `404` for no such test, `429` over the per-minute limit. A hidden result answers `410` everywhere after.

<a id="route-agent-test-read"></a>
### `GET /api/agent-test/<id>`

The test's record. Graded: the receipt itself, byte for byte as stored, which `scripts/agent-test-check.mjs` checks
against us and replays. Not graded yet: `{ test_id, started_at, expires_at, tasks_sha256, tasks }`. `404` for no such
test; `410` when it is hidden, or ungraded past its window.

```sh
curl -sS https://proofofstock.com/api/agent-test/<test_id> -o receipt.json
node scripts/agent-test-check.mjs receipt.json
```

<a id="route-agent-test-page"></a>
### `GET /agent-test/<id>` and `GET /agent-test/<id>/badge.svg`

The result page ("Passed" or "Not passed", each task with the answer and the right one) and its badge, an SVG that
turns grey after 30 days. A graded test only: otherwise `404`, or `410` when hidden, as plain text. Both are
`X-Robots-Tag: noindex` and `Cache-Control: no-store`; we list results nowhere. `/agent-test` itself is the page for
people.

---

<a id="route-signals"></a>
## `GET /api/signals`

What changed, as facts with evidence: each signal says what happened, when, where it was learned, and links to a
public route of this site that shows the same fact. Facts, not trading signals or advice: check `evidence.url` before
acting on one.

```bash
curl -s 'https://proofofstock.com/api/signals?chain=base&types=lookalike_opened,issuer_delisted'
```

```json
{
  "generated_at": "2026-12-01T12:00:00.000Z", "tier": "free", "not_trading_signal": true,
  "note": "Facts with their time, source and evidence, not trading signals or advice. …",
  "delayed_s": 3600, "window_from": "2026-11-30T12:00:00.000Z", "limit": 20, "selection": "newest_round_robin_by_type",
  "upgrade": "Live signals, 200 a page over 7 days, and webhooks: a partner key …",
  "filter": { "chain": "base", "tokens": null, "types": ["lookalike_opened", "issuer_delisted"], "since": null },
  "count": 1, "has_more": false, "cursor": "5f0c8a1e2b3d4c6a-118",
  "signals": [{
    "seq": 117, "id": "sg_3f6e0c1d9a8b7c6d5e4f3a2b", "type": "lookalike_opened", "chain": "base",
    "token": "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", "related_token": "0xb20000000000000000000078ee7ce2fe4908108c", "symbol": null,
    "at": "2026-12-01T09:15:00.000Z", "seen_at": "2026-12-01T09:20:00.000Z", "source": "lookalike_archive",
    "summary": "A token on base, 0xeeee…eeee, was flagged imitating NVDAc.",
    "data": { "kind": "registry_symbol", "imitates_symbol": "NVDAc", "look_alike_symbol": "NVDAc", "look_alike_name": "NVIDIA", "first_seen_at": "2026-12-01T09:10:00.000Z" },
    "evidence": { "url": "https://proofofstock.com/api/history/cases?chain=base&since=2026-12-01T09%3A15%3A00.000Z&event=opened", "verify_url": "https://proofofstock.com/verify?chain=base&address=0xeeee…" }
  }],
  "types_doc": "https://proofofstock.com/docs/reference/http-api.md#route-signals"
}
```

| Parameter | |
|---|---|
| `chain` | `base` or `robinhood`; omit for both |
| `types` | comma-separated signal types (below); omit for all |
| `tokens` | comma-separated token addresses, at most 200. A token also matches a look-alike that copies it (`related_token`) |
| `symbols` | comma-separated tickers, at most 20, joined to `tokens`: each resolves only to the one token on the issuer's own list on the chain asked, or on each chain when none is with exactly that ticker or ISIN; it never resolves to a look-alike: a copy of a listed ticker resolves to the issuer's token, not the copy, so a contract you already hold goes in as the address; several or none is a 400 with `code` `bad_arguments`, `reason` `ticker_ambiguous` or `ticker_not_exact` and the `candidates`, never guessed; a ticker on one chain only is fine; exact on both chains, both tokens join the filter, each named in `resolved_symbols`; exact on one and several on the other is refused with the other's candidates; a chain whose list could not be read just now makes the whole call a 503 to ask again (or send `chain`), never an answer from the other chain alone. The answer says `resolved_symbols` and `filter.symbols` |
| `since` | an ISO time: only facts (`at`) at or after it |
| `cursor` | the `cursor` of an earlier answer: the signals the feed took after it, oldest first |
| `limit` | 1 to 20 (free) or 1 to 200 (partner or pass) |

**The tiers.**

| | Free | x402 pass | Partner key |
|---|---|---|---|
| How | nothing | a live [pass](#route-pass) for this client | `X-POS-Key: <key>` header |
| Delay | signals the feed took at least an hour ago | none | none |
| Window | the last 24 hours | the last 7 days | the last 7 days |
| Per answer | 20: the newest of each type in turn (`selection: "newest_round_robin_by_type"`), so one busy type, such as `lookalike_opened`, never fills the page alone; or 20 after a cursor | 200, in order (`selection: "in_order"`) | 200, in order |
| Rate | 1 unit of the free minute | 1 unit of the pass's minute | 1 unit of the key's own minute |
| [Webhooks](#route-signals-webhooks) | no | no | yes |

A key travels in the `X-POS-Key` header and never in a URL: a request on `/api/signals` with `key=`, `api_key=`,
`token=` or a like name in its query is refused (400), because the web server writes URLs to its log. A key the server does not hold, a revoked or an expired one is a 401
with the reason, on every limited route, never a quiet fall back to the free minute. Keys are issued by the owner
(hello@proofofstock.com); the server keeps only their SHA-256. With a key, every limited route (`/verify`, `/api/*`,
`/mcp`) is charged to the key's own minute (600 units by default) instead of the client's address.

<a id="header-on-behalf-of"></a>**`X-POS-On-Behalf-Of`** (optional, with a partner key only; see [Integrators & resellers](https://proofofstock.com/integrators)).
An integrator may send, on any limited route, an opaque id of its own for the end agent the call serves: 8 to 42
letters, digits, `-` and `_`. It changes no answer and no limit; it is used only to count, per key and day, the calls
that carried it and how many different ids there were, through a salt made each day and held in memory only. The id is
never stored or logged. Anything outside the form is refused with `400`, before the key is charged, so a refused call
costs the key nothing and is answered `400` even when the key's minute is spent; on `/mcp` the same refusal is a
JSON-RPC error. Obvious wallets (EVM, Bitcoin, Solana), hashes and phones are not counted, nor UUIDs and digits-only ids
(`0x` and hex, 32 or more hex characters, a UUID, digits and separators only, a Bitcoin address in bech32 or base58, 32
or more base58 characters of mixed case and digits, one of our keys): such a call is served as usual, not counted, and
the answer carries `X-POS-On-Behalf-Of-Status: ignored_personal_looking`. We cannot detect a username, so never send
one. Without a key the header is ignored.

**The cursor.** The feed numbers each signal (`seq`) when it first takes it, and the cursor is that number: a fact
learned late (a recorder run that finished after a refresh, a listing the [list locks](#route-verify) released an
hour later) still reaches a reader whose cursor moved past its time, so `at` can be older than the signal before it.
Follow `cursor` while `has_more` is true; afterwards ask again later with the last `cursor`. A cursor from an earlier
run of the feed (the store was reset) is answered from the start of your window with `cursor_reset: true`; a cursor
older than the feed's window is answered with `gap: true` (the signals in between left the window; the archives they
came from still hold them). Dedupe by `id`: the same fact always has the same id.

**The signals.** Each signal: `seq`, `id`, `type`, `chain`, `token`, `related_token` (for a look-alike, the listed
token it copies, while the chain backs that token; else null), `symbol` (the issuer's symbol for the token; null for a
look-alike, whose `data.imitates_symbol` names the stock it copies, so a map from token to symbol never labels a
look-alike with the stock's name), `at` (when the source observed the fact), `seen_at` (when the feed took it), `source`, `summary` (one
plain sentence; a look-alike's own text is never in it), `data`, `evidence` (`url` always; more where the source has it).

| `type` | `source` | Fires when | `evidence` |
|---|---|---|---|
| `issuer_listed` | `issuer_registry` | a registry snapshot (H2) added the token, **and the chain backs it** as `/verify` requires (a record the list locks hold is signalled once they release it, with the snapshot's time, and never if they do not) | the day's snapshot index, `registry_hash`, `prev_hash`, `list_url` (that exact list), `verify_url` |
| `issuer_delisted` | `issuer_registry` | a snapshot no longer holds the token. Both carry the size of that snapshot's change (`data.added_in_snapshot`, `removed_in_snapshot`, `records_before`, `records_after`): a mass removal is visible on each of its signals | the same |
| `multiplier_changed` | `issuer_registry` | the token's `multiplier` or `multiplier_pending` changed; `data.from`, `to`, `pending_from`, `pending_to` | the same |
| `pause_changed` | `issuer_registry` | the token's pause flags on the issuer's list changed; `data.from`, `to`. After snapshots that could not read the pause, `from` is `null` and `data.last_read` (`paused`, `at`) is the last reading: when it changed in between is not known | the same |
| `lookalike_opened` | `lookalike_archive` | a case opened in the look-alike archive (H1), observed (a backfilled case is not a signal) | the case events at that time, `verify_url` |
| `lookalike_changed` | `lookalike_archive` | an open case now matches another way (`data.previous_kind`) | the same |
| `lookalike_closed` | `lookalike_archive` | a case closed; `data.reason`: `listed_by_issuer`, `imitated_left_list`, `no_longer_matches`, `rule_narrowed`, `issuer_made` | the same |
| `premium_above` | `peg_readings` | the premium of the token's deepest pool over the issuer's reference reached 3% either way, and the next reading (15 minutes later) still showed it; signalled at that second reading. Not signalled when the deepest pool's own price stood still at both readings: then only the reference moved (the passport says `pool_inactive` for such a pool); the rise is signalled when the pool itself moves while still past 3%. `data.premium`, `first_premium`, `first_at`, `threshold`, `market`, `after_hours` (true outside the regular US session: the issuer's price is the last close while the pool trades on, so the crossing is expected and is not a depeg; the summary says so; never true for an `unknown` session), `alertable` and `not_alertable_reasons` (`after_hours` and `reference_frozen` outside the regular session against the crossing's own reference standing since the close; none when the issuer was still quoting the token, its reference live; the summary says why when `alertable` is false), `reference_age_s` (how old the issuer's reference was at the confirming reading, in seconds; `null` when the reading did not say: a premium against a reference hours old is partly the market moving since) | the passport, and the day whose data files and [anchor](#route-anchors) hold the readings |
| `premium_back` | `peg_readings` | after a `premium_above`, back under 1.5% in two readings in a row. A refused premium breaks a pair; readings that open above 3% signal no rise, only a return the readings saw | the same |
| `halt_changed` | `peg_readings` | the issuer's trading halt for the token's share started or ended (`data.halted`: `true` or `false`), and the next reading with a halt flag held it; signalled at that second reading, `data.first_at` the first. Only where the issuer publishes a halt: Robinhood's `isTradingHalt` on its price feed. Coinbase publishes none, so there is no `halt_changed` on Base today; a reading with no flag neither makes nor breaks a pair | the passport, the day's readings (each row's `reference.halted`), the day's anchor |
| `pool_frozen` | `peg_readings` | only the issuer's reference moved: the token's deepest pool has stood at exactly one price for 6 hours of readings while the reference moved more than 0.5% from where it was when the pool last traded. Signalled once per episode, at the first reading that calls the pool frozen; a window that opens on a frozen pool says nothing. Its premium is refused as `pool_frozen` unless an eligible pool that trades agrees with it within 2%; `data.frozen_since`, `still_h`, `premium`, `market` | the passport, `readings_day` |
| `b20_rule_changed` | `b20_rules` | a trusted Base token's [transfer rules](./passport.md#field-transfers) changed at a block two RPCs agreed on: `data.kind` (`paused`, `policy_id` or `answer`), `scope`, `account` (by kind, never a wallet address), `from`, `to` | the B20 outbox event, `block`, `block_hash`, `block_url` |
| `pool_drop`, `pool_drained`, `pool_gone` | `pool_life` | from [pool life](#route-history): a tracked pool's depth fell by half within the hour, fell below $10,000, or the pool was absent from four complete readings, each held for hours ([rules](#route-history-pools)); `data.pool`, `before_usd`, `after_usd`, `peak_usd`, `token_deepest`. A birth or a revival is not a signal, and a pool already live when the archive began is never one | the token's pools (`/api/history/pools`), `pool_url` |

`Cache-Control: no-store`. A filter that does not parse is a 400 before anything is charged.

<a id="route-signals-webhooks"></a>
### `GET /api/signals/webhooks`, `POST /api/signals/webhooks` and `POST /api/signals/webhooks/<id>/test`

Webhooks for partner keys: each new signal that matches a subscription is POSTed to its URL. Every call here needs
`X-POS-Key` and costs 1 unit of the key's minute. `DELETE /api/signals/webhooks/<id>` removes a subscription.

```bash
curl -s -X POST 'https://proofofstock.com/api/signals/webhooks' -H "X-POS-Key: $POS_KEY" -H 'content-type: application/json' \
  -d '{"url":"https://hooks.example.com/pos","chain":"base","tokens":["0xb20000000000000000000078ee7ce2fe4908108c"],"types":["lookalike_opened","issuer_delisted","premium_above"]}'
```

```json
{
  "subscription": { "id": "wh_0123456789abcdef", "url": "https://hooks.example.com/pos", "chain": "base", "tokens": ["0xaaaa…"], "types": ["lookalike_opened", "issuer_delisted", "premium_above"],
    "created_at": "2026-12-01T12:00:00.000Z", "state": "active", "disabled_reason": null, "last_ok_at": null, "last_error": null, "last_status": null,
    "attempt": 0, "next_attempt_at": null, "delivered": 0, "missed": 0 },
  "secret": "whsec_…", "secret_note": "Shown once. …"
}
```

The body is `{ url, chain?, tokens?, types? }` (at most 4 KB, `application/json`): the same filter as the feed's. A new
subscription starts at the current signal; nothing from before it is sent.

| Rule | |
|---|---|
| Target | `https` on port 443, a public host name or address. No user or password in the URL, no fragment. A private, loopback, link-local, metadata, carrier-grade NAT or other reserved address is refused, as a literal and after resolution: every address the name resolves to is checked, and the connection goes to one that passed. Names that are local by definition (`localhost`, `*.local`, `*.internal`, …) are refused |
| Redirects | not followed. A 3xx is a failed delivery (`redirect_not_followed`) |
| Delivery | `POST`, `content-type: application/json`, `user-agent: ProofOfStock-Signals/1 (…)`, at most 50 signals a delivery, oldest first. Body: `{ subscription, delivery, kind: "signals", sent_at, not_trading_signal: true, signals: [...] }`, each signal as the feed gives it |
| Signature | `X-POS-Signature: t=<unix seconds>,v1=<hex>`, where `v1` is HMAC-SHA256 of `<t>.<raw body>` under the subscription's secret. Check it, reject a `t` more than 5 minutes off, and dedupe by `delivery` and each signal's `id` |
| Success | any 2xx within 5 seconds. The answer's body is read for at most 1 KB and ignored |
| Retries | the same batch with the same `delivery` id after 30 s, 2 min, 10 min, 30 min, 1 h, 3 h and 6 h. After the last one the subscription is paused (`state: "paused"`, `disabled_reason: "failing"`) |
| Test | `POST /api/signals/webhooks/<id>/test` sends `kind: "ping"` with no signals, signed the same way, once a minute per subscription. A ping that lands resumes a paused subscription where it stopped, while the feed's 7-day window still holds that point; past it, from the current signal, and `missed` counts what it skipped |
| Limits | a key's own number of subscriptions (3 by default), 10 new subscriptions per key per hour, 500 on the server |
| A revoked key | its subscriptions are paused for good (`disabled_reason: "key_inactive"`), no longer delivered, and deleted 30 days later. Only the key's own record pauses them: while the server's keys cannot be read, deliveries wait and resume, nothing is paused |
| Name resolution | the target's name is resolved with one try and a 2-second bound, at most 8 at once; a delivery that meets either is a failure (`dns_timeout`, `dns_busy`) and is retried like any other |
| Our own host | the host's own addresses, public ones included, are refused like private ones |

How to receive and check a delivery, with code: [Subscribe to signals](../how-to/subscribe-to-signals.md).

<a id="paid-passes"></a>
## Paid passes (x402)

A sporadic reader never pays: the free minute in [Basics](#basics) is the whole product for them. A client that needs
more than the free minute can buy a **pass**: 0.01 USDC on Base for 10 minutes at 600 units a minute (ten times the
free rate), bound to its client key on the server. No account and no key: every route above works the same under a pass, and `/mcp` is under the same limit and the same pass. The payment is
[x402](https://www.x402.org) over HTTP, settled on chain by the server itself; the how-to with client code is
[how to pay per call](../how-to/pay-per-call.md).

A refused request answers **402** with the offer:

```json
{
  "x402Version": 1,
  "error": "the free minute is used up; pay 0.01 USDC on base for a 10-minute pass at 600 units a minute",
  "accepts": [ { "scheme": "exact", "network": "base", "maxAmountRequired": "10000",
    "resource": "https://proofofstock.com/api/passport", "payTo": "0x…",
    "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", "extra": { "name": "USD Coin", "version": "2" } } ]
}
```

The same 402 carries the offer as x402 v2 in the `PAYMENT-REQUIRED` header: base64 JSON with `x402Version: 2`, a
`resource` object (`url`), and `accepts` with `network: "eip155:8453"` and `amount: "10000"`. One offer, two wrappers. `Retry-After` on this 402 is the wait without paying: the whole seconds until the same call fits
your free minute again, if you send nothing else (60 at most). It is absent when the call alone costs more than the whole
minute, and over MCP the count is of what is known when the refusal is made: a call refused before its body is read is
counted as one unit.

Retrying the same request with the payment settles it: `X-PAYMENT` (v1) or `PAYMENT-SIGNATURE` (v2, the offer echoed
as `accepted`), each carrying the signed EIP-3009 `transferWithAuthorization`. That request is served, and the
settlement receipt rides out in the version paid: `X-PAYMENT-RESPONSE` or `PAYMENT-RESPONSE` (base64 JSON: `success`,
`transaction`, `network`, `payer`). From then until the pass ends the limiter measures that client against 600 units a
minute and asks for nothing more.

**A key opens the same, with no pass.** A 30-day key, sent as the session the wallet that paid for it signs (POST /api/key30/session), also opens what a pass opens, for as long as it is valid and with no pass bought: a batch check of up to 150 addresses, and History, 31 token-days every 10 minutes, all on the key's own 600 units a minute. A key here is a 30-day key's session in
`X-POS-Key`, or a partner key the owner issued to open them; its requests are charged to the key's own minute, never
to the address. A partner key issued without that opens what it did before, and a big batch or History with it still
needs a pass. A key that is sent and refused (a 30-day key without its session, an expired session, a revoked, expired
or frozen key) is answered with its own `401` or `403`, the reason and `key_status`, before any 402: no pass is
offered, and no payment taken, for a key that every later request would refuse too.

**A request its query alone refuses is never priced.** These are answered with their `400` before the limit: on
`/verify`, no address, an unknown chain or a malformed address; on `/api/passport`, an unknown chain, a malformed
ticker, or both address and ticker (a malformed address there is still metered: whether the issuer list is loaded is
answered first); on `/api/find`, `/api/overview`, `/api/impostors`, `/api/history/cases` and `/api/history/registry`,
an unknown chain; on `/verify` also a malformed `signed` or `nonce`, or either one asked of a server that does not sign
(before a `503` for a list not loaded); on `/api/history/registry` also a `date` without a chain or not a real day; on
`/api/history/cases` also a `since` or `until` that is not an ISO time or an unknown `event`; on
`/api/check_before_buy`, an unknown chain (its other refusals cost 1 unit, below); on `/api/history/pools`, an unknown
chain, a `token` without a chain or not in 0x form, or without a token a `since` that is not an ISO time or an unknown
`event`; on `/api/archive/at`, an unknown chain, a malformed address, or a `date` that is not a real day or has not
begun; on a `/verify` batch (`addresses`), an unknown chain, an
empty list, a malformed address, `address` beside `addresses`, or more addresses than allowed. Case events older than
the free window asked with no key at all (`/api/history/cases` with an older `since`, or any `until`) are answered the
same way with their `403`: only a key opens them, so no pass is offered for them. A malformed query to the paid
`/api/history/series` is answered with its `400` before any offer, as always, and counted the same way, and so is a
refusal of a request's form on [`/api/simulate`](#route-simulate) (a wallet in the URL, a POST with a query, a body that
is not JSON, not declared JSON or over its cap, arguments it cannot read), each with its 1 unit. Such a request is never
answered with a 402, no payment is taken for it, nothing is charged to a key and nothing is counted on a pass. Without a key or a pass it still
uses its units of the free minute, as before, so a client that sends only bad requests runs out of its minute; even then
it is answered the 400, not the offer.

**A payment is not taken for a call that would then be refused.** A request that brings a payment is looked at before the
payment is settled. Where the answer comes from our own memory (`/verify`, `/api/passport`, `/api/find`, `/api/list`,
`/api/signals`, History and every other route but the three below), the whole answer is made first: if it is a refusal (an
issuer list we have not read, an unknown hash, a ticker that names no single token, an address that is none), you get the
refusal and keep the payment. `/api/simulate`, `/api/check_before_buy` and `/api/scan_wallet` ask a node or a quote source,
so only their first steps are run before the payment: the token, its verdict, the lists, and whether our node calls of the
minute are spent. The issuer's list read there is the one a simulation or a check you paid for is answered from. An answer
that comes with a `200` and gives you nothing is a refusal here too: a simulation with `outcome: "refused"` that our own
data settles (a ticker that names no single token, a token we do not quote), and a check that says `unknown` because the
issuer's list could not be read or does not settle the token yet. A check that says `deny` is an answer. What can still fail after it is the node or the quote source itself, and our own deadline; the pass you
bought then stays live for its full time, so ask again on it. A call refused for what it asked (a `4xx`, or such a
simulation) keeps 1 unit of a key or a pass, one that failed on our side (a `5xx`, or such a check) none, and over MCP
either keeps 1, the call's own.

Past the free minute, refusals given this way to a caller who sent a payment have an allowance: a free minute's worth of
units a minute, each counted at the call's price, and at 1 unit when it failed on our side. A request refused for its form
before our data is looked at is not counted there, except over MCP. Past the allowance you get a `429`: nothing was looked
at and the payment was not taken. It carries `code` `rate_limited`, `action` `ask_again_later`, `retry_after_s` (and
`Retry-After`), `payment_taken: false` and `pass`, the address where a pass is sold, which works at once; over MCP they are
in `error.data`. A ticker that names no single token is refused there with its `reason` and `code` but without `candidates`,
and the text says so: ask within the free minute, or with a pass or a key, to see them.

<a id="route-pass"></a>
### `GET /api/pass`

The pass on its own, for a client that buys before it needs one. Without a live pass it always answers the 402, whatever
is left of the free minute, with the v2 offer in the body too and an x402 Bazaar extension (`extensions.bazaar`)
describing the route. Paid, or with a pass already live: `200`, `{ "pass": { "active": true, "until", "minutes",
"units_per_minute" } }`. It costs no unit. Failed payments here are capped per client, as on the big batch of
[`/verify`](#route-verify). `404` where paid passes are off.

`GET /openapi.json` describes this route for x402 catalogs: OpenAPI 3.1, its price in `x-payment-info`, its 402.
Only the paid route is in it; the free API is this page.

| | |
|---|---|
| Exact price | the 402's own `maxAmountRequired` is the only amount accepted: 10000 atomic USDC (6 decimals) is 0.01 |
| Replay | an authorization (its nonce) is settled at most once, on every route that takes a payment; the same header again is answered from our record and never charged twice |
| Failure after a payment | any failure of a request that carried a payment (`payment_unknown`, any 5xx including a CDN's 520/524 with no JSON, a dropped connection, a client timeout): do not pay again; send the same request with the same header after 30 s ([how-to](../how-to/pay-per-call.md#when-things-refuse)) |
| Pacing | one settled purchase per client per 5 minutes; a faster one is refused with `Retry-After` and nothing is taken |
| Failure | 402 `it has not been taken`: the signature verified but no transaction was broadcast |
| Over the pass | a client over even 600 units a minute gets the plain 429, `Retry-After: 5`; a pass is never sold to whoever has one |
| Off by default | without the host's payee and settlement key file every refusal stays the plain 429 of the day before, and no 402 is ever served |

<a id="route-key30"></a>
### `GET /api/key30`

The 30-day key on sale: one x402 payment of exactly **50 USDC** on Base, no renewal, no account. The paid answer carries a
partner key for the `X-POS-Key` header, valid 30 days, that opens what a 30-day key opens: `/denylist.json` and
`/api/history/cases` back 30 days, the signal feed without its delay, and everything a
[pass](#paid-passes) opens. People buy the same key from the Buy button on
[`/impostors`](https://proofofstock.com/impostors#key): their own wallet signs the same payment, and the page sends it here.

Without a payment: `402`, the offer as x402 v2 in the body and in `PAYMENT-REQUIRED`, `amount: "50000000"` (6 decimals).
The body alone adds `how_to_use`: the whole way to use the key, step by step (the session calls, the `client` id and its
format, the signature, takeovers), which the offer's own description, held to the Bazaar's 500 characters, only points
to. It costs no unit. Pay it with x402 v2: the same request with `PAYMENT-SIGNATURE`.

Send `X-POS-Claim` with the payment, and with every retry of it: 32 random bytes of your own, as 64 hex characters.
With it, the payment is yours from any address (an agent behind changing egress, a person on another network);
without it, only from the network address it was first sent from (not the wallet). The payment header alone never claims the key: an EIP-3009 authorization
is public in the settlement's calldata once it lands, so anyone could rebuild the header. A claim that is not 64 hex
characters (either case; an empty header too) is refused with `400` before anything is read; the claim never paces
purchases, the address does. The 402 carries an x402 Bazaar extension describing the call (a `GET` with no query, the
key back in JSON), for catalogues.

```json
{
  "key": "pos_pk_…",
  "header": "X-POS-Key",
  "use": "The key works only with a signature from the wallet that paid; one active session at a time. …",
  "expires_at": "2027-01-17T12:00:00.000Z",
  "valid_days": 30,
  "renewal": false,
  "units_per_minute": 600,
  "ref": "<32 hex>",
  "shown_once": true
}
```

Then send the key back once, to say you have it: the same request (the same `PAYMENT-SIGNATURE` and `X-POS-Claim`) with
`X-POS-Key-Received: <the key>` answers `200` with `received: true`, and from then on the payment answers `409`. Until
the key is received, the same payment asked again answers `409`, `key_status: "not_received"`: the key was issued and may
be in your hands, and it works. If you do not have it, ask again with `X-POS-Reissue: 1`: the answer is `401`,
`key_status: "reissue_signature_required"`, with a `message` and `nonce` to sign with `personal_sign` from the wallet that
paid; the same request again with `X-POS-Reissue-Nonce` and `X-POS-Reissue-Signature` gets a new key in the same record,
with the same expiry and the same key id, and `"reissued": true`; the earlier key and its session stop working. A
replaced key keeps what is noted on it and its count toward a freeze. A frozen or revoked key is never replaced
(`403`, `key_status: "frozen"` or `"revoked"`), and a wait, a freeze or a revoke is answered before any signature is
asked for; a signed reissue that could not be written (`503`) keeps its signature good for its five minutes. A new key is never issued without that
header, and at most one every two minutes (`429`, `key_status: "reissue_wait"`, `Retry-After`). This is how a key whose
answer never arrived (a reload, a broken connection, a proxy) is never lost. Without a claim there is no receipt: the key
counts as delivered once its answer has been handed to the connection.

| | |
|---|---|
| Exact price | only 50000000 atomic USDC is accepted: 49.99 or 50.01 is refused before anything is sent, as is a pass payment (0.01) on this route or a key payment on any other |
| Shown once | the key is in this answer only. The server keeps its SHA-256, the payment's `ref` and when it was delivered (`delivered_at`), never the key; it is in no log |
| The same payment again | once its key was received (or, without a claim, its answer delivered): `409`, `key_status: "already_shown"`, no key, the `ref`; never a second charge. Lost it: write to hello@proofofstock.com with the `ref`. Before that: `409 not_received`, and a new key only with `X-POS-Reissue: 1` |
| A key sent back that is not this payment's live key | `409`, `key_status: "not_this_key"` (it was replaced by a later answer); nothing noted |
| Not settled yet | `402` with `pending: true` or `payment_unknown`: no key is written until the settlement is confirmed on chain. Do not sign again; send the same request with the same header later |
| Settled, key not written | `503`, `code: "payment_unknown"`, `key_status: "not_written"`, `Retry-After: 60`: the same request with the same header writes it then, once |
| Who may ask again | for 31 days: the same header with the same `X-POS-Claim` from any address, or without a claim the network address it was first sent from. The header without its claim, or from another address, gets `this payment has already been used` |
| Not on sale | `404` where the payment module or the keys directory is not ready; the page then keeps "write to us" |

<a id="route-key30-session"></a>
### `POST /api/key30/session`

**The key works only with a signature from the wallet that paid; one active session at a time.** The key alone opens
nothing: sent as `X-POS-Key` on a data route it gets `401` ("this key works only with a signature from the wallet that
paid for it"). It starts a session, and the session token is what data routes take, in the same `X-POS-Key` header.

1. `POST /api/key30/session` with the key in `X-POS-Key` and no body, or with `{"client": "…"}`: `200` with `nonce`,
   `message` and `expires_at`. The message names this site, the key's id, your client id if you gave one, the nonce and
   when the challenge expires (five minutes); it holds no address and moves no funds. `client` is your own name for
   yourself, 16 to 64 characters of `A-Z a-z 0-9 _ -` (a random one: one id per consumer, kept across runs): it is signed inside
   the message, and the same client id is the same consumer from any address. Without one, your network address is.
2. Sign `message` with the wallet that paid for the key, as `personal_sign` (EIP-191): the wallet signs the message's
   UTF-8 bytes under the `"\x19Ethereum Signed Message:\n" + length` prefix. `POST` again with the key and
   `{"nonce": "…", "signature": "0x…"}`, plus `"client"` if the challenge was asked with one
   (`content-type: application/json`; the signature is 65 bytes, `r`, `s`, `v`, as
   `0x` and 130 hex characters, `v` 27/28 or 0/1): `200` with `session` (`pos_ps_…`), `header: "X-POS-Key"`,
   `expires_at` and `valid_s: 3600`, `replaced` (it ended a live session), `takeover` (that session was another
   client's, so it counted toward a freeze) and `takeovers_left` (how many more within the hour before the key freezes).

| | |
|---|---|
| Another wallet's signature | `401`, `key_status: "not_the_payer"`, no session |
| A nonce used, expired, of another key, or not ours | `401`, `key_status: "bad_nonce"`; a nonce is spent by the paying wallet's signature only: a signature that does not read, or is another wallet's, spends nothing of the key's (the payer can still sign that challenge) |
| Too many signatures that are not the payer's | `429`, `code: "rate_limited"`, `key_status: "signature_wait"`, `Retry-After`: more than 20 a minute from one network address |
| Challenges | Not stored (each nonce carries its own time and our HMAC), so asking for many cannot push the payer's out |
| Too many challenges | more than 10 a minute for one key from one client: `429`, `key_status: "challenge_wait"`, `Retry-After` |
| A contract wallet | cannot use the key: a session needs a `personal_sign` signature recovered to the paying address (no EIP-1271). Pay from an ordinary wallet |
| A key with no paying wallet on record | `403`, `key_status: "no_payer_on_record"` (none were sold before keys were bound to their buyer); write to us |
| One consumer at a time | a new session ends the live one at once: its token then gets `401` "session replaced" (`replaced: true` in the new session's answer) |
| A session past its hour | `401` "this session expired"; sign again. A restart of the server ends every session the same way |
| Renewing | the same two calls, before or after the hour: a renewal is a new session and ends the old one. Renew as the same consumer: with the same client id, from any address; without one, from the same address. A renewal from another client id, or without one from another address (a dual-stack host, a rotating egress), while a session is live counts as a takeover below. An agent renews with the key and a signature, no person needed; the Buy button renews five minutes before the hour while its tab is open, and the wallet asks to sign each time |
| Fought over | a live session taken over from another client (a hashed address) counts; the payer renewing from the same client does not, and asking for challenges never does. More than 6 takeovers within an hour freeze the key: `403`, `key_status: "frozen"`, for the key and every session; we are told, even when the freeze cannot be written at once (the server holds it and writes it again until it can), and thaw it on request (on the host, never over HTTP) |
| A session token | is a bearer token for its hour: whoever holds it is served, as with any key. What binds the key to one consumer is that only one session is live at a time, and only the paying wallet can start one |
| Too many at once | `503`, `key_status: "busy"`, `Retry-After`: spent challenges are held five minutes and capped, for each key and in all, and a session waits rather than forget one |
| Settled, no paying wallet read | `503`, `code: "payment_unknown"`, `key_status: "payer_unknown"`, the ref and `Retry-After`: the money is taken and kept, never pay again; ask again with the same payment header (and claim), or write to us with the ref |
| Another wallet | a key stays bound to the wallet that paid; there is no re-binding over HTTP. If that wallet is lost or rotated, write to us with the payment ref: the owner can revoke the key and issue one by hand |
| Known limit: a stuck payment | a payment whose settlement could not be confirmed goes on the payment module's own record of what is owed, which names the client and the transaction but not the offer or its amount. For a 30-day key it is reconciled by hand: the owner reads the transaction on chain (50 USDC to the payee) and issues the key with `apps/partner-keys.mjs`. Write to us with the payment ref |
| Stored | the token as its SHA-256, in memory; the paying wallet as a salted hash in the key's record; a replacement is logged with a hashed client address and its network name, never the address |

<a id="route-series"></a>
### `GET /api/history/series`

One token's recorded history on one chain over a range of UTC days, by day or by hour, from the readings taken every
15 minutes since 2026-11-08. Sold only with a pass, or opened by a key: what is recorded and how is on
[the history dataset](../explanation/history-dataset.md). The free one-address-one-day window,
[`/api/archive/at`](#route-archive-at), stays free and unchanged.

```bash
curl -i 'https://proofofstock.com/api/history/series?chain=base&token=0xb20000000000000000000078ee7ce2fe4908108c&from=2026-11-10&to=2026-11-16'
```

| Parameter | Required | Constraint |
|---|---|---|
| `chain` | yes | `base` or `robinhood` |
| `token` | yes | `0x` + 40 hex: an issuer-listed token the recorder has read |
| `from` | yes | `YYYY-MM-DD`, a real calendar day; a day before 2026-11-08 starts the range at 2026-11-08 |
| `to` | no | `YYYY-MM-DD`, not before `from`, not in the future. Default: as far as one request goes, or today |
| `interval` | no | `day` (default) or `hour` |

**Price: about 0.01 USDC for a full request.** One pass (0.01 USDC) pays for a token's last 15 days by the day, or its
last week by the hour. In detail: a pass buys **31 series credits**, beside its rate. A day of the range that has readings of the token costs
**1 credit by the day, 4 by the hour**; a day without them (not yet summarized, or the token not read that day) is in
the answer with `billed: false` and costs nothing. A day older than the last 7 takes 3 times the credits. Such token-days are limited each UTC day: 500 to all buyers together, 100 to one address or key (the count restarts with the server). A range that takes more than 31 credits is a `400` before any payment; when the day's older token-days are sold out, a `429`, also before any payment. Without `to`, a range ends where one pass's credits end. One request covers at most **31 days by the day or 7 by the hour**, and takes 10 units of the pass's rate.
Credits are counted per pass: they end with it, and buying another pass, even while one is live, buys 31 more. The
answer says what it cost and what is left: `credits: { cost, left, per_pass }`. With a key in `X-POS-Key`
instead (one that [opens what a pass opens](#paid-passes)), no pass is needed: the key gets the same 31 credits in
every 10 minutes on the clock (:00, :10, …), and a request past them is a `429` with `Retry-After` until the next
10 minutes, never a 402. The credits are kept in the server's memory: a restart gives a key's window, as a pass's, its
credits again.

**Before any payment.** Every refusal comes first and costs nothing: `400` for a bad chain, token, interval or range;
`404` for a token never read on that chain, or a range in which no summary holds readings of it; `503` while no summary is loaded. Then,
without a live pass, or with one whose credits do not cover the request, the answer is the pass's **402**; pay it as on
any route ([Paid passes](#paid-passes)). Replaying a payment already used buys no credits. `404` where passes are off.

**The answer** (`format: "proofofstock-series/1"`, `Cache-Control: private, no-store`):

- `points`: one per day (`t: "2026-11-10"`) or per hour (`t: "2026-11-10T13:00:00Z"`) that has readings, each with
  `readings`, `priced`, `premium` (`median`, `min`, `max`, a fraction: `0.01` is 1% above the reference),
  `deepest_pool_liquidity_usd` (`median`, `min`), `eligible_pools` (`median`, `max`), `reference_age_s` (`median`,
  `max`) and `refused` (readings without a premium, by reason). `fields` repeats these meanings in the answer;
- `days`: every day of the range with its `status` (`complete`, `partial` for a day not yet settled, `no_readings` for
  the token that day, `not_summarized`), whether it was `billed`, the `source` day file it was built from (`file`, `bytes`, `sha256`) and that
  day's `anchor` (`sha256`, `manifest_url`), null until the night after the day;
- `registry_changes`: the issuer-registry snapshots of the range that added, removed or changed the token, by hash;
- `case_events`: the look-alike case events of the range about tokens imitating it (as in
  [`/api/history/cases`](#route-history)), at most 200 each, with `events_truncated` when there were more;
- `evidence`, `not` and `untrusted_text`: what the numbers rest on and what they are not.

A day's numbers are built once by a job on the server from that day's file, never from many days per request. The
`sha256` of `source` is the hash the day's anchor manifest commits to Bitcoin: fetch `manifest_url`, find the file, and
the numbers are tied to bytes that cannot have changed since. The summary itself is derived and is not anchored.

---

<a id="monitoring"></a>
## Monitoring

Poll `/api/status` once a minute or slower and alert per chain:

| Condition | Meaning |
|---|---|
| `newest_reading_age_s > 1800` | the recorder (every 900 s) has missed two runs. Passports now carry `reading_stale`, and the matrix gives no gap |
| `newest_reading_age_s` is `null` once the server has loaded | no reading in the last 72 h |
| `registry_age_s > 900` | `/verify` answers 503 and badges show `Registry unavailable` |
| `registry_error` not null | the issuer's API failed on the last refresh; the server serves its last good copy |
| `readings_age_s > 900` or `readings_error` not null | the server has stopped rereading the readings (it reloads every 300 s) |
| any field `null` right after a deploy | still loading; wait one refresh |

```bash
curl -sf https://proofofstock.com/api/status \
  | jq -e 'to_entries | map(select((.value.newest_reading_age_s // 1e9) > 1800 or (.value.registry_age_s // 1e9) > 900)) | length == 0' \
  >/dev/null || echo "ALERT: proofofstock.com is stale"
```

`/healthz` is the process's own liveness check for its unit. The proxy does not expose it: `https://proofofstock.com/healthz`
is a 404. Use `/api/status`.

[Not investment advice](../legal.md)
