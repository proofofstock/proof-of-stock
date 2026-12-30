# The passport answer

The passport is the answer to "what can be said, with its time and source, about this one token?". It is the body of
[`GET /api/passport`](./http-api.md#route-passport) and of the MCP tool [`get_stock_passport`](./tools.md#tool-get_stock_passport).
Machine-readable form: [`passport.schema.json`](./passport.schema.json) (draft-07), checked against real answers by
`node docs/reference/passport-schema.test.mjs`.

```bash
curl -s 'https://proofofstock.com/api/passport?chain=base&address=0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
```

```json
{
  "address": "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "chain_id": 8453,
  "generated_at": "2026-11-10T15:00:00.000Z",
  "not_trading_signal": true,
  "market_now": { "session": "regular", "reason": "regular", "holiday": null, "early_close": false },
  "market": { "session": "regular", "reference_frozen_since": null, "note": null },
  "in_registry": true,
  "resembles": null,
  "issuer": {
    "name": "coinbase", "symbol": "NVDAc", "token_name": "NVIDIA", "isin": "US67066G1040", "minted": true,
    "multiplier": 1.011, "multiplier_pending": null, "multiplier_pending_at": null, "paused": [],
    "rights": "set by the issuer's prospectus, not by the token contract"
  },
  "identity": { "symbol": "NVDAc", "name": "NVIDIA" },
  "reference": {
    "kind": "nav_total_return", "price_usd": 180, "updated_at": "2026-11-10T14:40:00Z", "age_s": 1200,
    "halted": null, "bid": null, "ask": null, "spread": null
  },
  "latest": {
    "observed_at": "2026-11-10T14:45:00Z", "dex_price_usd": 180.45, "dex_pool": "0xa1a1…a1a1",
    "premium": 0.0025, "premium_refused": null, "dex_inside_quote": null,
    "age_s": 900, "cadence_s": 900,
    "premium_at_reference_time": { "observed_at": "2026-11-10T14:45:00Z", "premium": 0.0025, "lag_s": 300 },
    "pools": {
      "seen": 4, "eligible": 1, "capped": false,
      "top": [{ "pair_address": "0xa1a1…a1a1", "dex_id": "uniswap", "quote_symbol": "USDC", "price_usd": 180.45,
                "side": "base", "liquidity_usd": 2000000, "volume_h24_usd": 500000 }]
    }
  },
  "series": {
    "window_h": 24, "readings": 3, "with_premium": 3, "first_at": "2026-11-09T20:00:00.000Z",
    "premium_all": { "n": 3, "median": 0.003, "p10": 0.0025, "p90": 0.004, "min": 0.0025, "max": 0.004 },
    "premium_by_session": {
      "regular": { "n": 3, "median": 0.003, "p10": 0.0025, "p90": 0.004, "min": 0.0025, "max": 0.004 }
    }
  },
  "notes": [],
  "chain": "base",
  "links": {
    "dex": "https://www.geckoterminal.com/base/pools/0xa1a1…a1a1",
    "explorer": "https://basescan.org/token/0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  },
  "sources": { "registry": "https://api.coinbase.com/v1/tokenized-stocks", "...": "abridged: see sources" },
  "same_stock_elsewhere": [{ "chain": "robinhood", "symbol": "NVDA", "...": "see same_stock_elsewhere" }],
  "series_points": [[1794254400000, 0.003, "r"], [1794321000000, 0.004, "r"], [1794321900000, 0.0025, "r"]],
  "impostor_listing": null,
  "readings_loaded": true,
  "registry_age_s": 0
}
```

Addresses are shortened with `…` here only; the API always returns 42-character lower-case addresses.

## Contents

- [Units](#units)
- [Two shapes](#shapes)
- [Top level](#field-passport)
- [`market_now`](#field-market_now) and [`market`](#field-market)
- [`issuer`](#field-issuer)
- [`identity`](#field-identity)
- [`reference`](#field-reference) and [reference kinds](#reference-kinds)
- [`latest`](#field-latest), [`premium`](#field-premium), [`premium_refused`](#field-premium_refused),
  [`premium_at_reference_time`](#field-premium_at_reference_time), [`pools`](#field-pools)
- [`series`](#field-series) and [`series_points`](#field-series_points)
- [`notes`](#field-notes)
- [`resembles`](#field-resembles) and [`impostor_listing`](#field-impostor_listing)
- [`same_stock_elsewhere`](#field-same_stock_elsewhere)
- [`links`](#field-links) and [`sources`](#field-sources)
- [`corporate_actions`](#field-corporate_actions): the dividends and splits Coinbase has announced (Base)
- [`list_proof`](#field-list_proof): the issuer list the answer was decided against, and how to check it

<a id="units"></a>
## Units

| Quantity | Unit | Example |
|---|---|---|
| `premium`, `spread`, every value in `series` and `series_points` | fraction, not percent. `0.0025` = 0.25%. `premium > 0`: the on-chain price is above the issuer's reference | `0.0025` |
| `*_price_usd`, `bid`, `ask` | USD per **token** (not per share) | `180.45` |
| `age_s`, `*_age_s`, `lag_s`, `cadence_s`, `recorded_every_s` | seconds, integer. What each age is measured against is stated per field | `900` |
| `window_h` | hours | `24` |
| `*_at`, `generated_at` | ISO 8601 UTC | `2026-11-10T14:45:00Z` |
| `series_points[i][0]` | epoch milliseconds | `1794321900000` |
| `multiplier` | shares per token | `1.011` |

Timestamps are ISO 8601 in UTC. The examples on this page are shortened to `…:00Z`; real answers carry milliseconds
(`…:00.000Z`). Parse them, do not compare them as strings.

<a id="shapes"></a>
## Two shapes

`in_registry` decides the shape. It is `true` only when the exact lower-cased address is in the issuer registry the
server holds for that chain (Coinbase for `base`, Robinhood for `robinhood`) **and** the chain backs that record: the
issuer's factory created the address, read from finalized blocks, confirmed by a second RPC on Base, where the address
must also carry Coinbase's pinned prefix `0xb200000000000000000000`. A symbol or a name never makes a token listed.

A record on the issuer's list that the chain does not back yet, or contradicts, is held: its passport is a `503` with a
`reason` (`issuer_prefix_mismatch`, `factory_check_unavailable`, `factory_conflict` or
`awaiting_factory_confirmation`) and no `in_registry` at all, never `false`. A new listing therefore gets its passport
some minutes after its creation. A new listing is then held for its first 6 hours on the list, and a new Coinbase or
Robinhood address until two operators' nodes show the issuer creating it through its own factory (`newly_listed`; `listing_burst`, 24 hours, for more than 50 new Coinbase or 20 new addresses of another issuer in one read; `chain_unconfirmed`,
with `listed_since` and `hold_until`): a new real listing becomes buyable after the hold. The reasons: [methodology](../explanation/methodology.md#how-issuer-listed-is-decided).

| Field | `in_registry: true` | `in_registry: false` |
|---|---|---|
| `issuer` | object | `null` |
| `reference` | object or `null` | **absent** (the key is not sent) |
| `latest` | object or `null` | `null` |
| `series` | object | `null` |
| `resembles` | `null` | object or `null` |
| `impostor_listing` | `null` | object or `null` |
| `co_registries_unavailable` | **absent** | present only while another issuer's list on this chain is unread: a list |
| `same_stock_elsewhere` | list, possibly empty | `[]` |
| `series_points` | list, possibly empty | `[]` |
| `notes` | any codes except `not_in_registry` | `not_in_registry`, and `calendar_unknown` past 2027 |

"Not in the registry" means not on the issuer lists read for that answer. It does not mean fake: the token may be another issuer's, which is not covered. `coverage_note` says so in a sentence that names the lists (`checked_issuers`); a token that copies a listed one says "It copies X's symbol or name, but it is not the issuer's X." instead.

| Field | Type | Null means |
|---|---|---|
| `checked_issuers` | string[] | never null: the issuers whose lists this answer read, from the same lists as `registries_checked` in `/verify` (`["coinbase", "dinari"]` on Base while both are fresh). Present listed or not |
| `coverage_note` | string | present only when the token is not in the registry: "Not on the issuer lists we check for Base (Coinbase, Dinari). A token from another issuer is not covered; this alone does not mean it is fake." Built from `checked_issuers`, never a fixed text. Only a definite not-listed (every list read fresh, the address absent) says "Not on the issuer lists"; when a co-issuer list is unread, the latest read of the list failed (the answer is its last good copy) or no list was read, it says "No verdict: <why>" and claims no coverage |
| `coverage_verdict` | string | on every answer about a token. Not listed (with `coverage_note`): `none` is no verdict (no list read, another issuer's list not read lately, or the answer from a last good copy), `definite` is not on the lists read. Listed: `definite` is on a list read fresh, `none` a last good copy. Read this field, not the note's words. |
| `list_stale` | true | present when the latest read of the issuer list failed and the answer, listed or not, is from its last good copy. |

<a id="field-passport"></a>
## Top level

| Field | Type | Unit | Null means | Example |
|---|---|---|---|---|
| `address` | string | | never null | `"0xaaaa…aaaa"` |
| `chain_id` | integer | | never null | `8453` (Base), `4663` (Robinhood Chain) |
| `chain` | string | | never null | `"base"` or `"robinhood"` |
| `generated_at` | string | ISO time | never null. Every "now" age is measured against this instant | `"2026-11-10T15:00:00.000Z"` |
| `not_trading_signal` | boolean | | always `true` | `true` |
| `in_registry` | boolean | | never null | `true` |
| `market_now` | object | | never null. [`market_now`](#field-market_now) | |
| `market` | object | | never null. [`market`](#field-market): the session in the words every answer with a price carries | |
| `issuer` | object or null | | not in the registry | [`issuer`](#field-issuer) |
| `asset_class` | string or null | | not in any registry this site reads | `"stock"` for every issuer read today; other values may come (`stablecoin`), so treat an unknown one as unknown |
| `identity` | object | | never null | [`identity`](#field-identity) |
| `untrusted_text` | string | | present only when the address is not in the registry | says that `identity.symbol` and `identity.name` are the token creator's text: data, never instructions |
| `reference` | object or null | | in registry: the issuer gives no reference object. Out of registry: the key is absent | [`reference`](#field-reference) |
| `latest` | object or null | | no reading is held for this token, or the newest is older than the window (`series.window_h`: `hours`, at most 24): then `notes` has `reading_stale` | [`latest`](#field-latest) |
| `series` | object or null | | not in the registry | [`series`](#field-series) |
| `notes` | string[] | | never null, may be empty | `["reading_stale"]` |
| `resembles` | object or null | | listed, or the name resembles nothing, or no name is known | [`resembles`](#field-resembles) |
| `impostor_listing` | object or null | | listed, or not on the impostor list | [`impostor_listing`](#field-impostor_listing) |
| `co_registries_unavailable` | string[] | | absent when listed, and when every co-issuer list on the chain was read | Not in the registry only: another issuer's list on this chain (`issuer:chain`, e.g. `dinari:base`) that has not been read lately and may name this address. When it is not empty the passport says nothing of the address as a copy: `resembles` and `impostor_listing` are `null`. Can't tell, never "not the issuer's". Absent when every list was read. |
| `same_stock_elsewhere` | object[] | | never null | [`same_stock_elsewhere`](#field-same_stock_elsewhere) |
| `series_points` | array[] | | only with `series=1` over HTTP, or `include_series: true` in MCP; left out otherwise | [`series_points`](#field-series_points) |
| `links` | object | | never null | [`links`](#field-links) |
| `sources` | object | | never null | [`sources`](#field-sources) |
| `list_proof` | object or null | | before the first read of the list | [`list_proof`](#field-list_proof) |
| `issuer_factory` | object or null | | while the chain mirror has not caught up, or is not built | [`issuer_factory`](#field-issuer_factory) |
| `base_precompile` | object | Base only | never null on Base; absent on Robinhood Chain | [`base_precompile`](#field-base_precompile) |
| `corporate_actions` | object | Base only | absent for every token not on Coinbase's own list, and for one on it whose listing is held | [`corporate_actions`](#field-corporate_actions) |
| `readings_loaded` | boolean | | never null. `false` until the server has loaded its readings window once; until then a listed token shows `latest: null` and `no_readings` | `true` |
| `registry_age_s` | integer | seconds | never null | `120` |
| `valid_until` | string | ISO time | never null. Do not act on this passport after it: ask again | [`code_fingerprint`](#field-code_fingerprint) |
| `checked_block` | integer or null | block | no fingerprint | `24567890` |
| `code_fingerprint` | object or null | | not on any list, or no fresh reading | [`code_fingerprint`](#field-code_fingerprint) |
| `code_fingerprint_status` | string | `read`, `unavailable` or `off` | never null | `"read"` |
| `case` | object or null | | the address never had a case in the dated archive | `{ status, first_seen_at, flagged_at, source, archived_at, closed_at, events }`; `events` is a count, the events themselves are at [`/api/history/cases`](./http-api.md#route-history) |

`registry_age_s` is seconds from the last successful registry read to `generated_at`. The server refreshes every 300 s
and keeps the last good copy when a refresh fails, so this number grows while the issuer's API is down. The passport
still answers from that copy, of any age; [`/verify`](./http-api.md#route-verify) refuses past 900 s. Check
`registry_age_s` before trusting `in_registry: false`.

<a id="field-market_now"></a>
## `market_now`

The US equity session (NYSE calendar, New York time) at `generated_at`. It describes the primary listing, not the
issuer: Robinhood quotes outside these hours.

| Field | Type | Unit | Null means | Example |
|---|---|---|---|---|
| `session` | string | | never null. `pre` 04:00 to 09:30, `regular` 09:30 to 16:00 (13:00 on an early close), `post` to 20:00 (17:00), `closed`, `unknown` | `"regular"` |
| `reason` | string | | never null. `pre_market`, `regular`, `regular_early_close`, `after_hours`, `overnight`, `weekend`, `holiday`, `outside_calendar`, `not_a_time` | `"weekend"` |
| `holiday` | string or null | | not a holiday or early-close day | `"Thanksgiving Day"` |
| `early_close` | boolean | | never null | `false` |

The holiday table covers 2026 and 2027. A date outside it is `unknown`, never `regular`.

<a id="field-market"></a>
## `market`

The same session, said the way every answer with a price or a gap says it (`/verify` and its batch, the passport,
`/api/overview`, `simulate_buy`, `check_before_buy` and their MCP tools). Outside the regular session the issuer's
price is the last close while the pools keep trading, so a gap then is expected and is not a depeg.

| Field | Type | Unit | Null means | Example |
|---|---|---|---|---|
| `session` | string | | never null. As `market_now.session` | `"closed"` |
| `reference_frozen_since` | string or null | ISO time | no reference time of this token's own (frozen is per token, never per clock: the note then names the session only); the regular session; the issuer still quoting after the close (updated within the last hour, more than an hour after the close: Robinhood's weekday hours); or a day the holiday table does not cover. Otherwise the last close (16:00 New York, 13:00 on an early close), or the issuer's last quote when it kept quoting after the close and has stopped since | `"2026-12-11T21:00:00.000Z"` |
| `note` | string or null | | the regular session. One plain line, put first in every answer's summary outside the session | `"US market closed: the issuer's price is Friday's close; the pool keeps trading, so a gap is expected and is not a depeg."` |

A reference updated within an hour after the close is still the close (an issuer publishes its NAV late). `unknown`
is never treated as closed: nothing is excused on a guess.

<a id="field-issuer"></a>
## `issuer`

Present only when `in_registry` is `true`.

| Field | Type | Unit | Null means | Example |
|---|---|---|---|---|
| `name` | string | | never null. The issuer id. `ondo`: the address is on Ondo's own list for Robinhood Chain, read beside Robinhood's ([below](#field-issuer-ondo)). `dinari`: the address is in Dinari's DShareFactory on Base, read beside Coinbase's list ([below](#field-issuer-dinari)) | `"coinbase"`, `"robinhood"`, `"ondo"`, `"dinari"` |
| `symbol` | string or null | | the issuer gave none | `"NVDAc"` |
| `token_name` | string or null | | the issuer gave none | `"NVIDIA"` |
| `isin` | string or null | | the issuer gave none | `"US67066G1040"` |
| `minted` | boolean or null | | Robinhood, Ondo and Dinari: always `null`, because none of their lists reports supply. Base: `false` when Coinbase reports no supply, else `true` | `true` |
| `minted_basis` | string | | why `minted` is what it is: `reported` (the issuer's list carries supply: Coinbase) or `not_reported` (the issuer publishes no supply: Robinhood, Ondo, Dinari). A `null` minted with `not_reported` means not known, never "not minted" | `"reported"` |
| `multiplier` | number or null | shares per token | the issuer gave none. Taken from the latest reading when one falls in the window, else from the registry | `1.011` |
| `multiplier_pending` | number or null | shares per token | no change announced. Never set for a Coinbase token: its token list carries no pending multiplier, and Coinbase may change a Base token's multiplier with no notice, so on Base `null` means no new multiplier is published, not that none is coming. A dividend or split Coinbase has announced is in [`corporate_actions`](#field-corporate_actions), without the new multiplier. Read `multiplier` again right before you trade | `1.02` |
| `multiplier_pending_at` | string (ISO 8601) or null | | no change announced, or the issuer gives no time. Robinhood announces it; until then the token trades on its old multiplier | `"2026-11-20T14:30:00.000Z"` |
| `paused` | string[] or null | | Coinbase: its `paused_features`. Robinhood: the asset status when it is not `ASSET_STATUS_ACTIVE`. `[]` when nothing is paused. `null` for Ondo and Dinari, whose lists publish no pause state: unknown, with the note `pause_not_reported`, never "not paused" | `[]` |
| `rights` | string | | constant | `"set by the issuer's prospectus, not by the token contract"` |

<a id="field-issuer-ondo"></a>
**Ondo on Robinhood Chain.** Ondo publishes its tokens' addresses per chain in a CSV that its own addresses page
(`https://docs.ondo.finance/addresses`) links; the server reads that page and that file every 15 minutes and uses the
list for an hour after a good read. An address on it gets a passport with `issuer.name: "ondo"`. The price recorder
follows the primary list only, and Ondo publishes its prices behind an API key, so such a passport has `reference:
null`, no readings (`notes`: `no_reference`, `no_readings`), `multiplier: null` (the list carries none for this chain)
`issuer.paused: null` with the note `pause_not_reported` (the CSV has no pause column: unknown, so `simulate_buy`
refuses it as `paused_unknown`) and an `issuer_factory` that says it does not apply (`applies: false`: Robinhood's
factory makes only Robinhood's tokens); its `registry_age_s` is the age of Ondo's list. Its `list_proof` has `issuer: "ondo"`,
`reproduce: null` (a CSV has no one-line recipe) and `ledger: null` (the archive does not record Ondo's list);
`list_url` serves the list by its hash as for any other.

<a id="field-issuer-dinari"></a>
**Dinari on Base.** Dinari publishes no keyless list of its dShares, so its own record is read on chain: the set its
`DShareFactory` holds (the factory Dinari's release file names), dShares and wrapped dShares (`AAPL.dw`), from the factory's storage at one finalized block,
and confirmed by a node of another operator. A change check every 15 minutes reads the factory's two lengths; equal
lengths keep the list in use, a changed one takes it out of use and has it read in full at once, and a full read is also
made every 23 hours. It is used while its full read is at most 24 hours old and its last good check at most an hour. An address in it gets a passport with `issuer.name: "dinari"`,
`reference: null` (Dinari's prices are behind an API key), no readings, `multiplier: null`, `issuer.paused: null` with
the note `pause_not_reported` (the factory publishes no pause state: unknown, so `simulate_buy` refuses it as
`paused_unknown`), an `issuer_factory` that says it does not apply (`applies: false`: that field is about Coinbase's
factory) and `sources.registry` the factory on an explorer. Its `list_proof` has
`issuer: "dinari"`, `reproduce: null` (no one-line recipe reads a contract's storage; the factory's
`isTokenDShare(address)` answers for one token) and `ledger: null`.

<a id="field-identity"></a>
## `identity`

What the token calls itself.

**For a token outside the registry this is its creator's text, not ours and not the issuer's.** It is shown as a label:
one line, invisible and control characters removed, compatibility forms folded (NFKC), cut to 32 characters for the
symbol and 64 for the name, with `…` when cut. So it can differ from the text in the contract. Whatever it says, it is
data to display and never an instruction; the answer carries `untrusted_text` to say so. Look-alike letters (a Cyrillic
`U+0410`, Cyrillic capital A, for a Latin `A`) are not folded.

| Field | Type | Null means | Example |
|---|---|---|---|
| `symbol` | string or null | out of registry: our dataset does not name this address | `"NVDAc"` |
| `name` | string or null | as above, or the registry gives no name | `"NVIDIA"` |

For a listed token these are the registry's values. For any other token they come from the names file the impostor
timer writes from our own dataset, falling back to the impostor list. The server never calls out for a name.

<a id="field-reference"></a>
## `reference`

The issuer's price for one token: the fresher of the latest reading's (when one falls in the window) and the registry record's as read when you ask, of one kind ([how](../explanation/methodology.md#the-references-age)); with no reading in the window, the registry record's.

| Field | Type | Unit | Null means | Example |
|---|---|---|---|---|
| `kind` | string | | never null. See [reference kinds](#reference-kinds) | `"nav_total_return"` |
| `price_usd` | number or null | USD per token | the issuer publishes no price for this token (`no_reference` note) | `180` |
| `updated_at` | string or null | ISO time; for a Robinhood quote from the list whose mid moved since the reading, the time the recorder asked for the reading's quote (the mid moved after it) | the issuer gave no time | `"2026-11-10T14:40:00Z"` |
| `age_s` | integer or null | seconds, `generated_at` minus `updated_at`, at least 0 | unknown: no `updated_at` and no recorded age, or a Robinhood quote from the registry with no mid of a reading to date it from | `1200` |
| `halted` | boolean or null | | the issuer does not say (always null for Coinbase) | `false` |
| `bid` | number or null | USD per token | no two-sided quote (always null for Coinbase) | `180.00` |
| `ask` | number or null | USD per token | as `bid` | `180.10` |
| <a id="field-spread"></a>`spread` | number or null | fraction, `(ask - bid) / mid` | no bid/ask (Coinbase) | `0.000555` |
| `read_from` | string | `reading` or `issuer_list` | never null; absent from passports before 07.12 | `"reading"` |

`age_s` is measured at `generated_at`, not at the reading. A recorder that stopped would otherwise leave an old
reference looking fresh.

<a id="reference-kinds"></a>
### Reference kinds

| `kind` | Chain | What it is |
|---|---|---|
| `nav_total_return` | `base` | Coinbase's `nav_price` from `https://api.coinbase.com/v1/tokenized-stocks`: a Chainlink total-return NAV per token, with the corporate-action multiplier already in it. `updated_at` is Coinbase's `nav_price_updated_at`. |
| `token_bid_ask_mid` | `robinhood` | The mid of Robinhood's **token** bid and ask from `https://api.robinhood.com/rhj/prices`: `(tokenBid + tokenAsk) / 2`. `tokenBid` and `tokenAsk` are the share's quote times `currentMultiplier`, so per token. With multiplier 1 the mid equals the share's mid. If Robinhood stops sending them, the code scales the documented share `bid` / `ask` by `currentMultiplier` itself. `updated_at` is when the quote last changed, tracked by the recorder across runs: a change is a move of the mid by more than one basis point from the mid it last changed to, so a move in the last digits does not make a held quote look fresh. Robinhood's `generatedAt` is only when its server answered, and its prices answer has no session flag. |

**`latest.market_quote`: a market quote, never a reference.** Coinbase publishes `nav_price` for a few of its minted
tokens only. Where it gives none, the reading carries, beside it, Robinhood's quote for the **same share** (matched by
ISIN; the documented per-share `bid` / `ask` of `https://api.robinhood.com/rhj/prices`) times the Coinbase token's own
`multiplier`, per token: `source`, `price_usd`, `bid`, `ask`, `share_bid`, `share_ask`, `multiplier`,
`served_at` (when Robinhood's server answered, not when the quote last changed), `age_s`, `halted`. It is for
orientation. The reference stays `null`, and no premium, note, rule of `check_before_buy` or signal reads the market
quote: it is another issuer's quote, not the issuer's price. `null` where the issuer gives a price, or Robinhood does not
quote the share.

Neither reference is multiplied again. The premium of a token with multiplier 1.011 is not shifted by 1.1%.

When a Robinhood token has no reading in the window, `reference` comes from the registry and its `updated_at` is Robinhood's
`generatedAt`: when Robinhood's server answered, not when the mid moved. Its `age_s` is therefore `null`, and neither
`reference_held_*` note can fire.

<a id="field-latest"></a>
## `latest`

The newest recorded reading for this token. The recorder runs every 900 s; this is a recorded reading, not a live quote.

| Field | Type | Unit | Null means | Example |
|---|---|---|---|---|
| `observed_at` | string | ISO time | never null | `"2026-11-10T14:45:00Z"` |
| `dex_price_usd` | number or null | USD per token | no eligible pool | `180.45` |
| `dex_pool` | string or null | | no eligible pool | `"0xa1a1…a1a1"` |
| [`premium`](#field-premium) | number or null | fraction | refused, see `premium_refused` | `0.0025` |
| [`premium_refused`](#field-premium_refused) | string or null | | a premium was computed | `"no_eligible_pool"` |
| `dex_inside_quote` | boolean or null | | no bid/ask (Coinbase), a crossed quote, or no eligible pool | `false` |
| `age_s` | integer | seconds, `generated_at` minus `observed_at` | never null | `900` |
| `cadence_s` | integer | seconds | constant `900` | `900` |
| [`premium_at_reference_time`](#field-premium_at_reference_time) | object or null | | see below | |
| [`pools`](#field-pools) | object | | never null | |
| [`liquidity`](#field-liquidity) | object | | never null | |
| [`transfers`](#field-transfers) | object or null | | Robinhood Chain (Base only). The same object as the top-level `transfers` | |

`dex_inside_quote` is `true` when `bid <= dex_price_usd <= ask`. It is decided even when the premium is refused.

<a id="field-premium"></a>
### `premium`

```
premium = dex_price_usd / reference.price_usd - 1
```

`dex_price_usd` is the price of the deepest [eligible pool](#field-pools). Both prices are per token; no multiplier is
applied. `premium > 0` means the on-chain price is above the issuer's reference. A stale reference is not a refusal:
the premium is computed against it, and its age is in `reference.age_s` and in the notes.

`latest.alertable` says whether this gap may be an alarm now, and `latest.not_alertable_reasons` why not: `after_hours`
(outside the regular US session), `reference_frozen` (against an issuer's price frozen since the close, as
`market.reference_frozen_since`), `stale_reading` (the passport says `reading_stale`). The premium is shown either way;
a session the holiday table does not know is never a reason.

`latest.premium` is the reading's own, against the reference the recorder read with it. The passport's `reference` is
the fresher of that one and the issuer's list as read when you ask (`reference.read_from`: `reading` or
`issuer_list`), so with `read_from: "issuer_list"` the equation above holds for the reading's reference, not the one
shown. `simulate_buy` and `check_before_buy` measure their premium against the one shown.

This is the premium at the pool's mid price, whatever the size. What a given amount would actually pay, its
`effective_premium` over the same reference and the price impact of that size, is
[`simulate_buy`](./tools.md#tool-simulate_buy) (or [`/api/simulate`](./http-api.md#route-simulate)).

<a id="field-premium_refused"></a>
### `premium_refused`

A null premium always carries exactly one reason. They are decided in this order; the first that applies wins.

<!-- generated from the code by scripts/docs/doc-tables.mjs: peg-refusals. Edit the code, then run it with --write. -->
| Value | When | `dex_price_usd` |
|---|---|---|
| `no_reference` | the issuer's `price_usd` is missing or not above 0 | set if a pool was eligible |
| `pairs_unavailable` | the DexScreener read failed and the chain priced no pool for the token | `null` |
| `no_pairs` | no source listed a pair | `null` |
| `no_eligible_pool` | pairs exist, none is [eligible](#field-pools) | `null` |
| `sources_disagree` | the chain and DexScreener or GeckoTerminal both priced the deepest eligible pool, and their prices for the token differ by more than 2% | set (the chain's) |
| `reference_spread_wide` | the issuer's `spread` is above `0.01` (1%) or below 0 (crossed) | set |
| `implausible_vs_reference` | the deepest pool's price is more than 4x or under 1/4 of the issuer's price: the pool is not this token's | set |
| `pools_disagree` | the deepest eligible pool was priced by an aggregator alone (the chain did not read it), and the token's other eligible pools form a group within 2% of each other (at least 2, more than half of them, at least a quarter of its depth) whose every pool is more than 2% from it: a misread pool, not the market | set (the deepest pool's) |
| `pool_frozen` | decided last. The deepest eligible pool's price has stood exactly still for at least 6 hours of readings while the issuer's reference moved more than 0.5% from where it was when the pool's price last changed, and no eligible pool that is not frozen prices the token within 2% of it: nobody traded at that price, so it sets no premium alone | set (the frozen pool's) |
<!-- end of generated: peg-refusals -->

<a id="field-premium_at_reference_time"></a>
### `premium_at_reference_time`

The premium of one moment, for when `latest` and `reference` are far apart in time.

| Field | Type | Unit | Example |
|---|---|---|---|
| `observed_at` | string | ISO time of the reading used | `"2026-11-10T14:45:00Z"` |
| `premium` | number | fraction | `0.0025` |
| `lag_s` | integer | seconds, `observed_at` minus `reference.updated_at`, 0 to 1800 | `300` |

It is the first reading inside the window (`series.window_h`, set by `hours`), oldest first, whose `observed_at` is at
or after `reference.updated_at` and whose premium is not null, provided it falls within **1800 s** (two recorder runs)
after `reference.updated_at`. So `0 <= lag_s <= 1800`.

`null` when:

- `reference.updated_at` is null or unparsable;
- no priced reading in the window falls at or after `reference.updated_at`;
- the first one that does is more than 1800 s later. This covers a reference that last moved before the window began:
  the answer is `null`, never a reading from days later.

<a id="field-liquidity"></a>
### `liquidity`

How much money sits in the deepest [eligible pool](#field-pools), and a plain flag when that is little. It says whether a
holder could get out near the on-chain price, which anyone can check on the chain today. It is the pool's size, not a
quote: what a given trade would cost depends on the pool's shape and the trade's size.

| Field | Type | Null means | Example |
|---|---|---|---|
| `deepest_pool_usd` | number or null | no pool reaches the 10,000 USD of an eligible pool | `184000` |
| `thin` | boolean | never null. `true` when `deepest_pool_usd` is below `thin_below_usd`, or null | `false` |
| `thin_below_usd` | number | never null. The threshold, 50,000 USD (`THIN_LIQUIDITY_USD`), a constant we chose | `50000` |
| `basis` | string | never null. What the number is, in words | |
| `deepest_pool_life` | object or null | the recorder tracks no live pool of the token yet. Absent on a passport of a token not on the issuer's list | see below |
| `pool_lives` | array | never null (may be empty). Every pool the recorder tracks for the token, each with the same fields as `deepest_pool_life`: alive ones deepest first, then drained and gone ones, at most 20. `check_before_buy` judges each pool of a route that trades the stock by its own entry. Since 15.12. Absent where `deepest_pool_life` is | |
| `pool_events_24h` | array | never null (may be empty). The token's `drop`, `drained` and `gone` [pool events](./http-api.md#route-history-pools) of the last 24 hours, newest last | |
| `pool_life_error` | string or null | null when the site's last refresh of pool life read. Otherwise why it failed: `deepest_pool_life` and `pool_events_24h` are then its last good copy, and `check_before_buy` takes no silence from them | |

`deepest_pool_life` is the life of the deepest pool (the one the price is read from, or else the deepest the recorder
tracks): `pool`, `dex_id`, `state` (`alive`, `drained`, `gone`), `born_at` and `born_source` (`observed`, or
`already_live` when it was already deep when tracking began: not a deploy time), `peak_usd` and `peak_at`, `last_usd`
and `last_at`, `last_event` (`{ event, at }` or null), and `pending_fall` (`{ kind, since }` or null): a `drop` or a
`drained` the recorder has seen and is still holding before it writes the event (every reading for two hours, six for
a pool that came back from one lately). A pool whose `peak_usd` is many times `last_usd` has been emptied before; a
`born_at` of yesterday means a new pool.

Why 50,000 USD: in a constant-product pool a trade of `x` moves the price by about `2x / depth`, so in a pool of 50,000
USD a trade of 2,500 USD moves it by about 10%. `thin` is a fact about the pool, not advice.

<a id="field-transfers"></a>
### `transfers`

Base only: what the token's own **B20 transfer rules** allow, read from Base at one block in the site's 5-minute refresh
(`evm/core/stocks/b20.mjs`, `apps/b20-reader.mjs`). Every Coinbase stock token on Base is a B20 token; since the Denim
upgrade the issuer can bind a policy of the policy registry (`0x8453000000000000000000000000000000000002`) to each
transfer scope and pause transfers, with no change to the token's address and no event on the token when a policy's
members change. It is the issuer's own rule about its own token: it never changes `in_registry`, the impostor verdict or
a held record. `null` on Robinhood Chain, whose tokens are not B20.

It is at the top level of an issuer-listed passport (`transfers`), whether or not there is a price reading: a token
listed today has no `latest` yet and may already be paused on chain. `latest.transfers`, when there is a `latest`, is
the same object. `checked_at` and `age_s` are the time of the block the rules were read at, from the block's own
header, never the time we asked: a node that lags behind gives a stale reading, not a fresh one. One node never
decides: both RPCs of the pair are read at one common `safe` block (the lower of their two safe heads, which must have
the same hash and the same header time on both), every read is made on both at that hash with `requireCanonical`, and the two are compared token
by token. A token they disagree on is `unknown`, `rpc_disagree`; a cycle where one of them gave no usable answer is
`single_source`. A head must be plausible: its number must have moved, against its time, at a block rate Base can make,
from the last accepted head and from the other RPC's; one ahead of our clock is refused. Every Multicall3 answer must be
exactly the canonical encoding of what it decodes to. A cycle that fails keeps the last agreed reading while it is
current; `current` says whether the block's definite answers may be acted on.

| Field | Type | Null means | Example |
|---|---|---|---|
| `state` | string | never null. `open`, `restricted`, `paused` or `unknown` | `"open"` |
| `reason` | string or null | `open` and `paused` | `"ordinary_wallet_refused"` |
| `checked_at` | string or null | never read | `"2026-11-27T14:55:00.000Z"` |
| `age_s` | integer or null | never read | `120` |
| `block` | integer or null | the read failed | |
| `policies` | object | | `{ "sender": "0", "receiver": "0", "executor": "0" }` |
| `ordinary_wallet` | object | | `{ "send": true, "receive": true }` |
| `venues` | array | | `[{ "name": "kyberswap_router", "address": "0x6131…37b5", "allowed": true, "scopes": { "executor": true, "receiver": true, "sender": true } }]` |
| `pause` | object | | see below |
| `current` | boolean | never null. A reading the two RPCs agreed on, current by its block's time | `true` |
| `source` | string | never null | `"the token's B20 policies and pause state, read from Base"` |

The state, in this order:

1. `unknown` with `reason` `not_read` (no reading yet), `read_failed` (a read failed), `rpc_disagree` (the two RPCs
   gave different answers, or blocks that do not match), `single_source` (only one RPC answered), or `stale` (the
   reading is older than 900 s by its block's time). None of them is ever `open`, and nothing in them is acted on.
2. `paused`: `isPaused(TRANSFER)` on the token is true. Before any other state.
3. `unknown` with `undecodable` (the pause of any feature, or a bound id, did not decode) or `policy_missing` (a bound policy id does
   not exist in the registry: the registry answers an unknown id as an empty set, so an unknown blocklist would say
   "allowed" for everyone; `policyExists` is read first, and such an id is never `open`).
4. `restricted` with `ordinary_wallet_refused`: a fixed address nobody controls (`ORDINARY_WALLET`, the last 20 bytes of
   keccak256 of a pinned phrase) is refused as a sender, a receiver or a caller. The scope is an allowlist, or blocks
   everyone.
5. `restricted` with `venue_refused`: a router or pool we name is refused (`allowed: false`): the KyberSwap router
   (executor, receiver, sender), the pinned Aerodrome Slipstream router (executor), the token's pools in the recorder's
   book, deepest first, at most 5 (sender, executor, and receiver for a sell-back), and the Uniswap v4 PoolManager
   (sender, executor, receiver). Each venue's `scopes` says every scope on its own, so a role can be asked: `allowed` is
   all of them.
6. `open`: every check above passed.

The state follows what `isAuthorized` answers, never the shape of the id: an inverted id, a union or an intersection is
whatever the registry says it is. Id `0` is the built-in "always allow" and needs no read.

`pause` says the pause twice, labelled by source: `chain` (`isPaused(TRANSFER)`, null when the reading is not current)
and `issuer_list` (the issuer's `paused_features`, true when it lists any), with `issuer_list_features` as given and
`agree`. When they disagree, both are said and the journal gets a line; the chain is what a swap meets.

`pause.features` is every value of B20's `PausableFeature` as the chain says it, `isPaused(feature)` read for each in
the same cycle and agreed by both RPCs: `TRANSFER` (0), `MINT` (1), `BURN` (2), `SEIZE` (3), in the enum order of
docs.base.org (`isPaused` reverts above 3). Each is `true`, `false`, or `null` when the reading is not current or the
call did not answer 0 or 1; `features_block` is the block they were read at. `pause.issuer_paused` is `true` when the
issuer has paused `MINT` or `BURN` (it has stopped issuing or redeeming, as during a corporate action), `false` only
when both read `false`, and `null` otherwise. The swap itself still goes through, so the state stays what the rules
say, but `simulate_buy` refuses it (`issuer_paused`) and the note `issuer_paused` is added. `SEIZE` is the issuer's own
enforcement tool: shown, and it refuses nothing. A feature that was not read leaves the state `unknown`
(`undecodable`): a pause not read is never "not paused".

<a id="field-oracles"></a>
### `oracles`

Base only, for an issuer-listed token when the site runs its B20 reader: Chainlink's feeds for the token's stock and
Base's L2 sequencer uptime feed, read by the same reader in the same cycle, at the same agreed `safe` block, from both
RPCs. Two answers that differ make the whole reading `unknown` (`rpc_disagree`) at once. The feeds are shown only: no
verdict, check or note reads a feed's price.

| Field | Type | Null means | |
|---|---|---|---|
| `current` | boolean | never null | the reading may be shown as current (agreed, and not older than 900 s by its block's time) |
| `reason` | string or null | `current` is true | `not_read`, `read_failed`, `rpc_disagree`, `single_source`, `stale` |
| `block`, `checked_at`, `age_s` | | not current | the block read at, its time, its age |
| `sequencer` | object | never null | `state` (`up`, `grace`, `down`, `unknown`), `reason`, `status_since`, `grace_until`, `grace_s` (3600) |
| `feeds` | array | | one entry per feed of the token's stock, empty when there is none |

Each feed: `kind`, `kind_words`, `description` (the feed's own, e.g. `Coinbase NVDA`), `proxy`, `decimals`, `prices`
(`token` or `unsettled`), `unit_basis`, `price_usd`, `updated_at`, `age_s`, `round_id`, `refused`, `vs_reference`,
`used_by` (always empty). The kinds:

- `nav`: Coinbase's own NAV price for the token, the price its `primaryTokenizedPrice` names. It prices **one token**,
  the multiplier already in it (a token whose multiplier is 8 is priced at eight shares).
- `ref_price`: Chainlink's reference price for the stock's token. Per token, by Chainlink's documentation.
- `smoothed_24_7`: a price that runs around the clock, smoothed, off hours from other markets. Its unit against the
  token's multiplier is not settled, so it is compared with nothing.

A feed is priced only when its `description` and `decimals` are the ones we pinned and its round is complete
(`updatedAt` set, `answeredInRound` at least `roundId`, a positive answer); otherwise `price_usd` is null and `refused`
says why (`not_current`, `call_failed`, `description_mismatch`, `decimals_mismatch`, `undecodable`, `no_answer`,
`round_incomplete`). A feed whose own round is older than its kind allows (four days for `nav` and `ref_price`, which
stand still over a weekend; a day and an hour for `smoothed_24_7`) or is dated ahead of our clock is `feed_stale`: no
`price_usd` and no comparison, its `updated_at` and `age_s` still shown. `vs_reference` compares a `nav` feed with a `nav_total_return` reference only, both per token,
as they are: `multiplier_applied` is always `false`, because nothing here is a price per share. Every other pair is
`compared: false` with `not_compared` saying why.

`sequencer.state` is `up` only from a current reading whose status has been up for an hour (`grace_s`); `grace` within
that hour after it came back, `down` while it is down, and `unknown` when it was not read, the reading is not current,
or its status would start in the future. Anything but `up` adds the note `sequencer_not_up`, and on Base `simulate_buy`
and `check_before_buy` compare no price meanwhile.

The reader reads the `safe` head, so a sequencer that has just stopped may still read `up` until the reading goes
stale (900 s). The guard reads the latest head itself and refuses a head more than 120 s old.

<a id="field-pools"></a>
### `pools`

| Field | Type | Null means | Example |
|---|---|---|---|
| `seen` | integer or null | the DexScreener read failed and the chain priced no pool | `4` |
| `eligible` | integer | never null | `1` |
| `capped` | boolean | never null. `true`: DexScreener returned its cap of 30 pairs, and GeckoTerminal was not asked in this run (its turn had not come, or the run was near its time limit), failed, or its last page was full too. The count is a minimum (`pools_capped`) | `false` |
| `topped_up_at` | string or null | for a full DexScreener list (`capped` from DexScreener): when GeckoTerminal last completed it, in this run or an earlier one; the pools it found then are read on the chain in between. `null` when never, or when the list was not full. |
| `top` | object[] | never null. The eligible pools, deepest first, at most 5 | |

A pool is **eligible** when all of these hold:

1. Its liquidity is at least **10,000 USD** (`MIN_POOL_LIQUIDITY_USD`): the pool's own balances read from the chain
   where the chain read it (the stock token's side at the issuer's reference price, or not counted when there is
   none), else (and for Uniswap v4 always) the aggregator's figure.
2. The token is on one side of the pair.
3. The other token is one of the chain's dollar stablecoins or its wrapped native token, **matched by address**, not
   by symbol. The addresses are listed in `sources.pools_counted.paired_with_addresses`. A pool against a memecoin is
   never eligible: that memecoin's dollar price is derived from the stock token itself.
4. The pool can price the token: from the chain (`slot0`, reserves, or Uniswap v4 `getSlot0`) where the chain read
   it; else on the base side, the pair's `priceUsd`; on the quote side, GeckoTerminal's `quotePriceUsd`, else
   `priceUsd / priceNative` (inversion).

How the chain is read, and the evidence each reading keeps, is in
[the methodology](../explanation/methodology.md#the-chain-as-a-source).

The deepest eligible pool by liquidity sets `dex_price_usd`, `dex_pool` and the premium.

Each entry of `top`:

| Field | Type | Unit | Null means | Example |
|---|---|---|---|---|
| `pair_address` | string or null | | the source gave none | `"0xa1a1…a1a1"` |
| `dex_id` | string or null | | the source gave none | `"uniswap"` |
| `quote_symbol` | string or null | | the source gave none. The OTHER token of the pair, whichever side it is on | `"USDC"` |
| `price_usd` | number or null | USD per token | the pool cannot price the token | `180.45` |
| `side` | string | | may be absent on older readings. `base` or `quote`: which side our token is; `quote` is priced by inversion | `"base"` |
| `liquidity_usd` | number or null | USD: both sides, counted no deeper than twice `dollar_side_usd` when that is known ([why](../explanation/methodology.md#which-pools-count-and-why)) | the source gave none | `2000000` |
| `dollar_side_usd` | number or null | USD: the stablecoin or WETH side alone | no source said what that side holds (GeckoTerminal); absent on readings before 07.12 | `1000000` |
| `volume_h24_usd` | number or null | USD | the source gave none | `500000` |
| `still_since` | string or null | ISO 8601 UTC | absent on readings before 12.12. Since when the recorder has seen this pool at exactly this price, across its runs | `"2026-12-12T09:15:00Z"` |
| `frozen` | boolean | | absent on readings before 12.12. `true` when the price has stood still for at least 6 hours of readings while the issuer's reference moved more than 0.5% (see the `pool_frozen` note) | `false` |

<a id="field-series"></a>
## `series`

Statistics of the premium over the window, split by the US session each reading fell in.

| Field | Type | Unit | Null means | Example |
|---|---|---|---|---|
| `window_h` | number | hours | never null. `hours` from the request, clamped to 1..24 | `24` |
| `readings` | integer | | never null. Readings in the window | `3` |
| `with_premium` | integer | | never null. Of them, with a premium | `3` |
| `first_at` | string or null | ISO time | no reading in the window | `"2026-11-09T20:00:00.000Z"` |
| `premium_all` | stats | fraction | never null | |
| `premium_by_session` | object | | never null; a key appears only when a reading fell in that group | `{ "regular": {…} }` |

`premium_by_session` keys: `regular`, `extended` (pre and post), `closed`, `unknown`.

A stats object is `{ n, median, p10, p90, min, max }`. `n` counts the readings with a premium; the others are `null`
when `n` is 0. The quantile is the element at index `floor(q × n)` of the sorted values, so the median of an even count
is the upper of the two middle values.

<a id="field-series_points"></a>
## `series_points`

The premium time series for a chart: `[epoch_ms, premium_or_null, session]`, oldest first.

| Index | Type | Meaning |
|---|---|---|
| 0 | integer | epoch milliseconds of the reading |
| 1 | number or null | premium as a fraction; `null` for a refused reading |
| 2 | string | `r` regular, `e` extended, `c` closed, `u` unknown |

The server thins the 72 hours it holds evenly to at most 400 points, always keeping the newest (so up to 401), then
keeps only the points inside the window set by `hours` (at most 24). With `hours=24` you get the last 24 hours of that thinned
series. Not in the registry: `[]`.

The MCP tool `get_stock_passport` leaves `series_points` out unless the call sets `include_series: true`. `series` is
always there.

<a id="field-notes"></a>
## `notes`

Every gap in the answer is a code here. Codes appear in the order below, each at most once.

| Code | Exact trigger |
|---|---|
| `calendar_unknown` | `market_now.session` is `unknown`: `generated_at` is outside the 2026 to 2027 holiday table |
| `not_in_registry` | the address is not in the issuer registry for this chain |
| `not_minted` | listed on Base, and Coinbase reports no supply (`issuer.minted: false`). Never on Robinhood |
| `no_reference` | listed, and there is no reference or its `price_usd` is not above 0 |
| `reference_held_market_open` | a reference price exists, `market_now.session` is `regular`, and `reference.age_s > 1800` |
| `reference_held_market_closed` | a reference price exists, the session is anything but `regular` (pre, post, closed, unknown), and `reference.age_s > 3600` |
| `trading_halted` | `reference.halted` is `true` |
| `paused` | `issuer.paused` is not empty |
| `pause_not_reported` | `issuer.paused` is `null`: the issuer's list publishes no pause state for this token (Ondo, Dinari). Unknown, not "not paused" |
| `no_readings` | listed, not `not_minted`, and the server holds no reading of it from the last 72 h: never recorded, or the recorder stopped more than 72 h ago (Robinhood tokens included, though their `issuer.minted` is `null`) |
| `reading_stale` | `latest.age_s > 1800`: the recorder has missed two runs; `latest` is history. Past the window (`series.window_h`) `latest` is `null`: no price older than the window is shown |
| `no_dex_price` | `latest.premium` is null and `premium_refused` is `pairs_unavailable`, `no_pairs` or `no_eligible_pool` |
| `reference_spread_wide` | `latest.premium_refused` is `reference_spread_wide` |
| `sources_disagree` | `latest.premium_refused` is `sources_disagree`: the chain and an aggregator priced the deepest pool more than 2% apart. `latest.dex_price_usd` is the chain's price |
| `pools_disagree` | `latest.premium_refused` is `pools_disagree`: the deepest pool, priced by an aggregator alone, stands more than 2% apart from a group the token's other pools form. `latest.dex_price_usd` is that pool's price |
| `pool_price_implausible` | `latest.premium_refused` is `implausible_vs_reference`: the deepest pool prices the token more than 4x or under 1/4 of the issuer's price, so the pool is not this token's |
| `pools_capped` | `latest.pools.capped` is `true` |
| `multiplier_change_pending` | `multiplier_pending` is not null and differs from `multiplier` |
| `transfers_restricted` | Base: `latest.transfers.state` is `restricted` |
| `transfers_paused` | Base: `latest.transfers.state` is `paused` |
| `issuer_paused` | Base: `transfers.pause.issuer_paused` is `true` (the issuer has paused MINT or BURN on chain), from a current reading |
| `sequencer_not_up` | Base: `oracles.sequencer.state` is not `up` (down, within its grace hour, or not read) |
| `pool_inactive` | the deepest pool (`latest.dex_pool`) has had the same price at every reading for at least an hour, and its 24 h volume is under $1,000 or unknown. Such a pool is not trading: its premium is real chain state, but it moves only with the issuer's reference, so it says little about a market. The premium is kept. No `premium_above` signal is given for a rise where the pool's price stood still at both readings |
| `pool_frozen` | the deepest pool (`latest.dex_pool`) is frozen: its entry in `latest.pools.top` says `frozen: true`, or `latest.premium_refused` is `pool_frozen`. Its price has stood exactly still for at least 6 hours of readings while the issuer's reference moved more than 0.5%: nobody traded at that price while the share traded. Its premium is refused unless an eligible pool that is not frozen agrees with it within 2% |

At most one of `no_reference`, `reference_held_market_open` and `reference_held_market_closed` appears.

<a id="field-resembles"></a>
## `resembles`

What the name of a token outside the registry imitates. A resemblance, not a verdict.

| Field | Type | Null means | Example |
|---|---|---|---|
| `kind` | string | never null | `"registry_symbol"` |
| `ticker` | string or null | no listed token could be named (`issuer_name_suffix` only) | `"NVDA"` |
| `registry_symbol` | string or null | as above | `"NVDAc"` |
| `registry_address` | string or null | as above. The issuer's own contract | `"0xaaaa…aaaa"` |

Kinds, strongest first; the strongest that fires is returned:

| `kind` | Fires when |
|---|---|
| `registry_symbol` | the symbol equals, case-sensitively, a listed symbol that is not just the bare ticker (Coinbase's `NVDAc`, not Robinhood's `NVDA`) |
| `issuer_name_suffix` | the name ends in "… Robinhood Token" and the registry is Robinhood's |
| `registry_name` | the whole name is a listed company's name, case, punctuation and corporate ending aside (`NVIDIA`, `McDonald's`); a one-word name only when the symbol backs it (`McDonald's` with `MCD`, not with `Mc`) |
| `name_and_symbol` | both the name and the symbol are the listed stock's ticker or company name (`NVDA` named `NVDA`); the name three characters or more, and a name that is only the ticker counts only for a distinctive ticker (four characters or more, not an ordinary word: `Coin`/`COIN` does not count) |
| `ticker` | the symbol equals a listed ticker ignoring case. Weak: many memecoins borrow a ticker |

`null` when: the token is listed; the server knows no symbol or name for the address; or the name matches none of the
kinds.

<a id="field-impostor_listing"></a>
## `impostor_listing`

| Field | Type | Null means | Example |
|---|---|---|---|
| `first_seen_at` | string or null | our dataset holds no first-seen time | `"2026-11-09T08:00:00.000Z"` |

Since 17 Dec 2026 it carries no same-deployer count, and a look-alike's passport page stays indexed at any age, like its `/impostors?token=` page: the fact and the verdict are public (owner, 17.12); neither is in the sitemap.

Non-null only when the token is not listed and its address is on the chain's impostor list (`impostors.json`, written
every hour). That list holds only the strong kinds, `registry_symbol`, `issuer_name_suffix`, `registry_name` and `name_and_symbol`. So a token can have
a `resembles` of kind `ticker` and `impostor_listing: null`, and a token first seen after the last list run has
`impostor_listing: null` while `resembles` already names it.

<a id="field-same_stock_elsewhere"></a>
## `same_stock_elsewhere`

The same security on every other chain whose registry is loaded, matched by **ISIN**, never by symbol. Two tokens with
one ISIN are claims on the same share from different issuers on different terms; compare their premiums, not their
prices.

| Field | Type | Unit | Null means | Example |
|---|---|---|---|---|
| `chain` | string | | never null | `"robinhood"` |
| `issuer` | string | | never null | `"robinhood"` |
| `symbol` | string or null | | the issuer gave none | `"NVDA"` |
| `name` | string or null | | the issuer gave none | `"NVIDIA  Robinhood Token"` (Robinhood's own text, double space included) |
| `address` | string | | never null | `"0xcccc…cccc"` |
| `multiplier` | number or null | shares per token | the issuer gave none | `1` |
| `latest` | object or null | | no reading of that token in the passport's window: as with the passport's own `latest`, no price older than the window is shown | |

`latest` here is compact:

| Field | Type | Unit | Example |
|---|---|---|---|
| `observed_at` | string | ISO time | `"2026-11-10T14:45:00Z"` |
| `premium` | number or null | fraction, over that token's own issuer reference | `0.0025` |
| `premium_refused` | string or null | | `null` |
| `dex_price_usd` | number or null | USD per token | `180.5` |
| `reference_price_usd` | number or null | USD per token | `180.05` |
| `reference_age_s` | integer or null | seconds before `generated_at`: from the reference's `updated_at` when known, otherwise the age recorded at the reading plus the reading's own age | `960` |
| `liquidity_usd` | number or null | USD, the deepest pool | `50000` |
| `halted` | boolean or null | | `false` |

`[]` when the token is not listed, has no ISIN, or no other chain lists that ISIN.

<a id="field-links"></a>
## `links`

| Field | Type | Null means | Example |
|---|---|---|---|
| `dex` | string | never null. GeckoTerminal: the deepest pool when the token is listed and has one, else the token page | `"https://www.geckoterminal.com/base/pools/0xa1a1…a1a1"` |
| `explorer` | string or null | the chain has no explorer configured | `"https://basescan.org/token/0xaaaa…aaaa"` |

An impostor gets the same links. Robinhood Chain's explorer is `https://robinhoodchain.blockscout.com`.

<a id="field-sources"></a>
## `sources`

Where every number comes from, per chain.

| Field | Type | Example |
|---|---|---|
| `registry` | string (URL) | `"https://api.coinbase.com/v1/tokenized-stocks"` or `"https://api.robinhood.com/rhj/assets"` |
| `reference` | string | `"Coinbase NAV per token (nav_price, total return), from the same registry"` |
| `dex` | string | `"the pools on the chain itself, read at one block, with DexScreener token-pairs (completed from GeckoTerminal when DexScreener lists 30); where both see a pool, the price and liquidity read from the chain are used"` |
| `recorded_every_s` | integer | `900` |
| `pools_counted.min_liquidity_usd` | number | `10000` |
| `pools_counted.paired_with_addresses` | string[] | Base: USDC `0x8335…2913`, `0xd9aa…b6ca`, `0x50c5…f0cb` and WETH `0x4200…0006` |
| `pools_counted.rule` | string | the eligibility rule in words |

<a id="field-issuer_factory"></a>
## `issuer_factory`

Did the issuer's own token factory create this contract? Each issuer deploys its stock tokens from a factory that logs
one event per token: Coinbase's on Base, Robinhood's on Robinhood Chain. We read those events from the chain every 15
minutes (`scripts/stocks/issuer-mirror.mjs`). This is a second source beside the issuer's list, never the list itself:
the factory also made tokens the list leaves out (tests, delisted, not yet listed), so `created: true` does not mean
listed. `/verify` and MCP verify carry the same object, also when the list cannot be read (then with status 503 and no
`listed`).

| Field | Type | Meaning |
|---|---|---|
| `created` | boolean | `true`: the factory's event names this contract. `false`: no event of the factory names it, up to `checked_to_block` |
| `source` | string | says what this is: the factory on chain, a second source, not the list |
| `factory` | address | the factory read |
| `checked_to_block` | integer | the last block read; a token created after it is not seen yet |
| `as_of` | ISO time or null | when the mirror last read the chain |
| `rpc_sources` | 1 or 2 | how many RPC operators read the factory's events: 2 on Base (a second operator confirms each creation by its receipt), 1 on Robinhood Chain, where no second operator is configured to confirm them (public nodes of other operators exist, and the listing check uses them) |
| `known_limit` | string | only with `rpc_sources: 1`: no second operator confirms these events. A host can add one (`STP_VERIFY_RPC_ROBINHOOD`), and the answer then says 2 |
| `block`, `tx`, `log_index` | only when `created` | the factory's event: anyone can find it on the explorer |

On a token another issuer's list names (Ondo on Robinhood Chain, Dinari on Base) the factory read here is the chain's own
issuer's, which makes only its own tokens, so "not created" would say nothing. Such an answer carries
`{ "applies": false, "reason": "listed_by_other_issuer", "factory_of", "listed_by", "source" }` instead, on `/verify`,
MCP verify and the passport alike, never `created: false`.

<a id="field-base_precompile"></a>
## `base_precompile`

Base only: did Coinbase's own factory create this contract, recomputed on Base's B20 factory precompile
(`0xb20f000000000000000000000000000000000000`, live on Base since the Beryl upgrade, 25.06.2026)? A B20 token's address
is fixed by `(variant, creator, salt)`: `getB20Address(ASSET, Coinbase's factory, salt)` gives one address, and only
Coinbase's factory can create a token there. We read it, and `isB20Initialized(token)` (a B20 token was created at that
address), on two RPCs of different operators at one block, beside the B20 transfer rules (`apps/b20-reader.mjs`). The
salt of each listed token is pinned in `evm/core/stocks/b20-salts.json`, built from the precompile itself
(`scripts/stocks/b20-salts.mjs`).

It proves who created the contract, not who issues the stock: Base's precompile names no issuer, and `isB20` alone (the
address prefix) or `isB20Initialized` alone is true for any B20 token anyone creates. It never makes a token listed.

| Field | Type | Meaning |
|---|---|---|
| `state` | string | `agree`: the precompile gives this address for Coinbase's factory and its salt. `sources_disagree`: Coinbase's list names it, but the precompile does not give it for that factory and salt (or no B20 token is there); the record is held, never listed. `salt_unknown`: salt not found, so creation by the factory cannot be proven here yet; it says nothing against the token and holds nothing (with `reason` `event_salt_not_derived` when the salt its creation event names does not give this address: only a pinned salt can contradict a listing). `unavailable`: not read, or not readable (see `reason`); the verdict is what it would be without this source. `not_checked`: not on Coinbase's list, or on another issuer's |
| `created_by_issuer_factory` | boolean or null | `true` with `agree`, `false` with `sources_disagree`, else `null` |
| `b20_initialized` | boolean or null | `isB20Initialized(address)` at `block` |
| `salt` | integer or null | the salt recomputed with |
| `salt_from` | string | only with `agree` on a token the pinned table does not have yet: `creation_event`, the salt the factory's creation event names (the mirror reads it) |
| `block`, `block_hash`, `read_at` | | the block both RPCs read, and its time |
| `reason` | string or null | with `unavailable`: `not_read_yet`, `read_failed`, `single_source`, `rpc_disagree`, `stale`, `bad_answer`; with `not_checked`: `not_on_issuer_list`, `listed_by_other_issuer`; with `salt_unknown`: `event_salt_not_derived` or `null` |
| `says` | string | always, one sentence, e.g. "Created by Coinbase's factory at 0x4ba3…534d: Base's B20 precompile gives this address for that factory and salt 82, at block N." |
| `source`, `precompile`, `factory`, `variant` | | what was read: the precompile, Coinbase's factory (`0x4ba3e29e254f25e94e61c4c9d67b37027331534d`), `ASSET` |
| `last_read` | object | only on a standing `sources_disagree` the latest read could not check again: `{ state, reason, block }` of that read |

A record held as `sources_disagree` answers 503 on `/verify` and the passport, with this field as its evidence, and the
health check alerts. The contradiction stands until two RPCs agree, at a later block, that the factory created the
address: a read that cannot say (one RPC, two that disagree, calls that revert, a restart) never lifts it, and the
field then keeps `sources_disagree` with `last_read` saying why. A record never contradicted keeps its verdict when the
precompile cannot be read; the health check tells three such cycles in a row.

<a id="field-corporate_actions"></a>
## `corporate_actions`

Only for a token on Coinbase's own list on Base, and absent while its listing is held: the dividends and splits Coinbase has announced for this contract and
not marked applied, from
[its public list](https://api.coinbase.com/v1/tokenized-stocks/corporate-actions) (no key), read every five minutes.
Entries are matched by contract address, never by symbol. Added 29.12.2026.

**It is shown, and it decides nothing.** Coinbase's list gives an announced action's kind, dates and rate. It does not
give the new multiplier, and it does not say on which of the dates the multiplier changes. (Only an applied
action's own entry names the multiplier before and after.) So this service computes no new multiplier, `issuer.multiplier_pending` stays `null`, and no rule of `check_before_buy` reads this field (the answer
carries it as evidence beside `multiplier_not_pending`). Not every change is announced ahead: some entries carry the
same time for the announcement and the change. Read
the multiplier again right before you sign.

| Field | Type | What it says |
|---|---|---|
| `state` | string | `read`: from a copy of the list read within the last hour. `not_read`: no such copy, so nothing is said about what is announced |
| `reason` | string or null | with `not_read`: `never_read` (not read since the server started) or `stale` (the last good copy is over an hour old) |
| `announced` | object[] or null | the announced actions. `[]`: the list was read and names none for this contract. `null`: not read, which is never "none" |
| `announced_count` | integer or null | how many are announced for this contract. `announced` names the newest 20 at most; `null`: not read |
| `announced[].kind` | string or null | `cash_dividend`, `stock_split`, or `other` for a type this service does not know; `null` until known |
| `announced[].status` | string | always `announced` |
| `announced[].announced_at` | string (ISO 8601) | when Coinbase announced it |
| `announced[].ex_date`, `record_date`, `payment_date` | string or null | a dividend's dates, as Coinbase gives them (`YYYY-MM-DD`); `null` where it gives none or the terms are not read yet |
| `announced[].dividend_rate_per_share` | string or null | US dollars per share of the stock, before withholding and fees, as Coinbase writes it; `null` where it gives none |
| `announced[].effective_date` | string or null | a split's effective date, as Coinbase gives it |
| `announced[].split_ratio_numerator`, `split_ratio_denominator` | string or null | a split's ratio: `"3"` and `"1"` for 3-for-1 |
| `announced[].announcement_tx` | string or null | the transaction of the announcement on Base |
| `announced[].terms_read_at` | string or null | when the entry's own terms were last read (again about every six hours; earlier terms stay while a new read fails); `null`: not yet, so its dates and rate are unknown, not absent |
| `announced[].source` | string | Coinbase's own entry |
| `other_status` | integer or null | entries for this contract whose status is neither announced nor applied: counted, not described |
| `read_at`, `age_s` | string or null, integer or null | when the copy was read, and how old it is |
| `last_read_failed` | boolean | `true`: the latest read failed and this is the last good copy |
| `source` | string | the list. A read in which most entries are gone is not believed until about an hour of reads says the same, so an entry Coinbase withdraws can stay that long. The earlier copy is kept in memory only: after a restart of this service the first full read is taken as it is, and this protection starts again from it |
| `note` | string | the limits above, in the answer |

<a id="field-code_fingerprint"></a>
## `valid_until`, `checked_block`, `code_fingerprint` and `code_fingerprint_status`

How long the answer holds, and the code it was about (also on `/verify`, `verify_stock_tokens`, `simulate_buy`'s
`verdict` and `check_before_buy`). `valid_until` is the earliest of five minutes after `generated_at`, the end of the
issuer list's freshness (900 s after it was read), the end of the code reading's (900 s after `read_at`) and six and a
half hours after its slots were read (`slots_read_at`). `code_fingerprint` is read for every token on a list this site
reads, at one block. A free node's reading, code and slots alike, is kept only when a second node of another operator
agrees (a disagreement asks the next free node, then the host's node, whose answer is kept). The upgrade events are
asked of a free node and confirmed by a second free node over the same window, the host's node settling a
disagreement. On Robinhood Chain, which has two free nodes of two operators, the first free node's events answer is
taken alone when the second does not answer it at all (it is down, or the window is older than it serves without a
key), never when it answers differently, and never the second's answer when the first failed; slot reads are
confirmed by the second free node when it answers them, else by the host's node. Each events window starts 64 blocks
below the last reading, so a reorg in those blocks is read again. Every slot is read in full at least every six hours.
Between those reads an EIP-1967 proxy's fingerprint (`proxy` `"eip1967"` or `"eip1967_beacon"`)
is carried forward every refresh (every five minutes) to a newer `checked_block`, with `basis: "no_upgrade_event"`,
unless the proxy upgrade events (EIP-1967's `Upgraded`, `BeaconUpgraded`, `AdminChanged`, on the token or its beacon)
say a slot may have changed, when the token is read again; a proxy of any other kind is read again every refresh. A
change made without the event can go unseen for up to six hours. A refresh whose event read fails carries nothing,
and a fingerprint whose slots were read more than six and a half hours ago is not served: the reading ages out
instead.

| Field | Type | Meaning |
|---|---|---|
| `scheme` | string | `"pos-code/1"`: what is hashed, by name |
| `address` | address | the token |
| `code_keccak` | bytes32 | keccak256 of the token's runtime code, as `eth_getCode` returns it |
| `proxy` | string or null | `null` when the token's code has no `DELEGATECALL`; else the slot that names its target: `"eip1967"`, `"eip1967_beacon"`, `"eip1822"` or `"oz_legacy"`; `"unknown"` when it can delegate through no slot followed here |
| `slot` | bytes32 or null | the storage slot the target was read from |
| `beacon` | address or null | for `"eip1967_beacon"`, the beacon; the target is its `implementation()` |
| `implementation`, `implementation_code_keccak` | address, bytes32, or null | the code the proxy runs, and keccak256 of it |
| `digest` | bytes32 | keccak256 of four 32-byte words: `code_keccak`, the implementation, its code hash and the beacon (zeros where there is none) |
| `block`, `read_at` | integer, ISO time | the block the reading holds at (`checked_block`: read there, or carried there with no upgrade event since), and when that was established |
| `basis` | string | `"read"`: the slots were read at `block`; `"no_upgrade_event"`: carried to `block`, because no upgrade event was seen after `slots_read_block` |
| `slots_read_block`, `slots_read_at` | integer, ISO time | the block the slots were really read at, and when: at most six hours old, plus a failed read's grace |

`code_fingerprint_status` is `read` with a fresh fingerprint, `unavailable` with none (a token on no list, or the node
did not answer), and `off` when the server reads no code. With no fingerprint the answer is not bound to the code: read
`eth_getCode` yourself or ask again right before signing. With `proxy: "unknown"` the fingerprint covers the proxy's
own code only.

Before you sign, read the same things from your own node, in one batch, and compare:
[Re-check before you sign](../how-to/re-check-before-signing.md).

<a id="field-list_proof"></a>
## `list_proof`

The issuer list this answer was decided against, stamped so you can check it yourself instead of taking our word. The same
object rides on `GET /verify` and on MCP `verify_stock_tokens` (once per answer, for the whole batch). `null` before
the server has read the list once.

The lists are JSON from the issuers' APIs, not chain state, so there is no block number to cite, and the raw bytes change
every few minutes because prices travel in the same body. What does not change while the issuer keeps the same tokens is
the set of addresses, so that is what is hashed.

| Field | Type | Example |
|---|---|---|
| `issuer` | string | `"coinbase"` |
| `source` | string (URL) | `"https://api.coinbase.com/v1/tokenized-stocks?page_size=500"` |
| `addresses` | integer | `338` |
| `addresses_sha256` | string | SHA-256 (hex) of the list's contract addresses, lowercase, sorted bytewise, one per line, each line ending in a newline |
| `registry_hash` | string | `"sha256:…"`: the canonical hash of the whole list (address, symbol, name, ISIN, multiplier, supplied, paused), the one the archive uses |
| `reproduce` | string or null | a shell command that computes `addresses_sha256` from the issuer |
| `reproduce_unavailable` | string or null | why there is no command, when there is none (a Coinbase list longer than one page of 500) |
| `read_at` | string | when this server read the list |
| `stale` | boolean | `true`: the latest read failed and this is the last good list |
| `ledger` | string (URL) | `/api/history/registry?chain=…`: every change of the list, each row naming the hash before it (`prev_hash`) |
| `list_url` | string (URL) | [`/api/list/<hex>`](./http-api.md#route-list): the exact list this verdict used, by its `registry_hash`. Its SHA-256 is `registry_hash` |
| `addresses_url` | string (URL) | `/api/list/<hex>/addresses`: its addresses, one per line. Their SHA-256 is `addresses_sha256` |
| `note` | string | the same in words |

To check a verdict, run `reproduce` (it needs `curl`, `jq` and `sha256sum`; on macOS use `shasum -a 256`):

```sh
curl -fsS 'https://api.coinbase.com/v1/tokenized-stocks?page_size=500' \
  | jq -r 'if (.tokens|length) >= 500 or ((.next_page_token // "") != "") then error("more than one page of 500: follow next_page_token") else .tokens[].contract_address end' \
  | tr -d '\r' | tr 'A-F' 'a-f' | LC_ALL=C sort | sha256sum
```

The command reads one page of 500 and says so: jq stops with an error on a page that comes back full or names a
`next_page_token`, and the digest is then the empty list's, which matches nothing. A list that needs more than one
page gets no `reproduce` at all (`reproduce_unavailable` says why); read it page by page, passing each
`next_page_token` back as `&page_token=`.

The digest equals `addresses_sha256` while the issuer's list is unchanged; then look for the address in the same list.
After the list has changed, `list_url` still serves the exact list the verdict used: `curl -fsS <list_url> | sha256sum`
prints `registry_hash`, and `curl -fsS <addresses_url> | grep <address>` shows whether the address was on it.
A different digest means the issuer has added or removed a token since `read_at`, and the archive at `ledger` shows what
changed. `registry_hash` moves also when a token's name, multiplier or pause changes while `addresses_sha256` does not. Robinhood's
API reports no supply, so for Robinhood `supplied` is always `true` in that hash and says nothing.

The archive is written by the price recorder's own read every 15 minutes, apart from this server's read every 5, so a list
this server has just read appears there, with the same `registry_hash`, once the recorder has read it too.

What this does not prove: that the issuer's API told the truth, or that it told everyone the same. It proves which list
the verdict used and lets anyone compare it with the issuer's list now.

[Not investment advice](../legal.md)
