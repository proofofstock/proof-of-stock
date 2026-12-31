# Methodology: where the data comes from and what counts as issuer-listed

```
registry   (every 5 min)   is this exact address on the issuer's own list?
reference  (every 15 min)  what does the issuer say one token is worth, and since when?
pools      (every 15 min)  what does the deepest eligible pool pay for it?
premium                    pool price / reference - 1, with both ages attached
```

The tokenized stocks we check are real-world assets (RWA) whose issuer keeps the list of genuine contracts and publishes the
reference price; every layer below reads that issuer first and the chain second. This page explains why each of those
layers works the way it does. The field-by-field description is in
[the passport reference](../reference/passport.md); the routes are in [the HTTP API reference](../reference/http-api.md).

**Methodology version 2026-12-08.** What changed, and when: [Version and changes](#changelog). What we take as given
without checking it: [Assumptions](#assumptions). The terms and their formulas: [Glossary](#glossary). How to repeat
an answer without us, and what cannot be repeated: [How to reproduce an answer](#reproduce). This page carries no
figures from our own measurements of coverage or accuracy; those are live at [`/api/overview`](../reference/http-api.md#route-overview)
and [`/api/exam`](../reference/http-api.md#route-exam).

## What we check, in short

The three checks behind every answer, as the home page used to fold them under its live example (`/#checks`);
the sections below give the detail.

**Is it the issuer's token?** On Base we check Coinbase's and Dinari's stock tokens; on Robinhood Chain, Robinhood's and
Ondo's. Only an exact contract address from the issuer's own list counts. Beside each list we read the issuer's own
token factory on the chain, so a check of an address has a second source. For Coinbase's tokens on Base we also read the
transfer rules (B20) from the chain: open, restricted or paused. A token that copies the name or symbol is marked **not
the issuer's**, and you get a warning before any link to it opens.

**What does the issuer say it's worth?** The issuer's price for one token (Coinbase NAV or Robinhood token bid/ask),
always with its age. These prices stop moving while the US market is closed. A price from 40 hours ago is normal on a
Sunday and odd on a Tuesday afternoon.

**How far has the chain drifted?** Every 15 minutes we compare the deepest on-chain pool with that price and keep the
history, split into market open, extended hours and closed. In the terminal, under 0.5% stays grey. Green: on-chain
above the issuer's price. Red: below it. Bold: more than 2%.

## Sources, per layer

| Layer | Base (chain 8453) | Robinhood Chain (chain 4663) |
|---|---|---|
| Registry | Coinbase Tokenized Stocks API, `GET https://api.coinbase.com/v1/tokenized-stocks`, every page | Robinhood `GET https://api.robinhood.com/rhj/assets`, the deployments whose `chainId` is 4663 |
| Reference | `nav_price` from the same Coinbase records: a net asset value per token, total return | `tokenBid` / `tokenAsk` from `GET https://api.robinhood.com/rhj/prices`, mid of the two |
| Pools | DexScreener `token-pairs/v1/base/<address>` | DexScreener `token-pairs/v1/robinhood/<address>` |
| Pools, second source | GeckoTerminal, for tokens whose DexScreener list is full (30 pairs, its cap): a few each run, the longest without a top-up first, about one request every 12.5 s (its keyless limit is about 5 a minute). A token not topped up in a run keeps the pools learned before, read on the chain; its row says when it was last topped up (`pools.topped_up_at`) | every 15 min, a share of the full lists each time |
| Pools, the chain itself | every pool known for the token, read at one block through Multicall3 on `https://mainnet.base.org` | the same, on `https://rpc.mainnet.chain.robinhood.com` |

None of these needs a key. The code is `evm/core/stocks/registries.mjs`, `scripts/stocks/stock-peg.mjs`,
`scripts/stocks/gecko-pools.mjs` and `scripts/stocks/onchain-pools.mjs`.

Some details that matter when you read a number:

- **Both references are already per token.** Coinbase's NAV has the corporate-action multiplier inside it. Robinhood's
  `tokenBid` and `tokenAsk` are the share's quote multiplied by the token's `currentMultiplier`. The code never applies
  the multiplier again. It still records the multiplier on every reading, so you can see it.
- **Robinhood's token prices are not in its published docs.** If `tokenBid` or `tokenAsk` disappear, the code falls
  back to the documented share `bid` / `ask` times `currentMultiplier`.
- **A list is read whole or not at all.** If one page of a registry fails, the whole read fails. A short list would
  read as "these tokens are not stocks", which is the error this project exists to prevent. A missing price is
  different: the list is still true, and that token gets a null reference.
- **Absent is not zero.** Coinbase omits fields that hold their default. A missing `nav_price` becomes `null`, never 0.
- **GeckoTerminal is a supplement.** It is asked for up to three pages of 20 pools, paced, and merged with the
  DexScreener list by pool address. If it refuses, the DexScreener reading stands as it was.
- **The chain is read too, and where it sees a pool it wins.** See [The chain as a source](#the-chain-as-a-source).
  If the chain cannot be read, the aggregators' reading stands as it was; if DexScreener cannot be read, the chain's
  pools give the reading on their own.

## The chain as a source

Every run reads each token's pools from the chain itself, at one pinned block, through Multicall3
(`0xcA11bde05977b3631167028862bE2a173976CA11`, deployed on both chains): up to 20 tokens in one `eth_call`, each call
allowed to fail on its own, so one token that reverts costs only its own pools. The public RPCs count every call in a
JSON-RPC batch on its own, so the calls go inside Multicall3 instead. Each row's evidence still holds only its own
token's calls, and replays alone. A batch whose `eth_call` fails is read again token by token.

**Which pools.** A pool book per chain (`<root>/stock-peg/pool-book.json`) holds every pool DexScreener or
GeckoTerminal ever listed for the token against a stablecoin or WETH, and every pool the main factories return for
(token, USDC or USDG or WETH, fee or tick spacing). The factories are asked every 6 hours: on Base Uniswap v3 and both
Aerodrome concentrated-liquidity factories; on Robinhood Chain Uniswap v3, SushiSwap v3, Aero, Ramses and Up.
The chain is read while DexScreener answers, from the book as it stood, so a pool DexScreener lists for the first
time is read from the chain from the next run on (15 minutes later); the factories' pools are read from the first.

**What is read, per pool kind:**

| Kind | Calls | Price | Liquidity |
|---|---|---|---|
| A pool with its own contract and `slot0` (Uniswap v3 and its forks) | `token0`, `token1`, `slot0`, each token's `balanceOf(pool)` | from `sqrtPriceX96` | both balances in dollars |
| A constant-product pool | `token0`, `token1`, `getReserves`, `stable` | reserves ratio | both reserves in dollars; a pool whose `stable()` is true is a different curve and is not read |
| Uniswap v4 | `StateView.getSlot0(poolId)` | from `sqrtPriceX96` | **not readable**: v4 keeps all pools' tokens in one contract, so the aggregator's figure is used |
| A Metric pool (Robinhood Chain), whose price an oracle sets | `getImmutables`, `getSellAndBuyPrices`, each token's `balanceOf(pool)` | the middle of its sell and buy price (64.64 fixed point) | both balances in dollars; read only when `getImmutables` names the token and the asset in that order with the decimal scale of the two; a pool whose oracle fails has no price, and the aggregator's price for it is set aside |

A stablecoin counts as $1. WETH is priced from the chain's deepest WETH/stable Uniswap v3 pool, read in the same call
at the same block. **A pool does not set its own depth:** in "both balances in dollars", the stock token's balance is
valued at the issuer's reference price, never at the pool's own price, and is not counted at all when the issuer gives
no price (then only the stablecoin or WETH side counts). On 12.11 two Base pools whose `slot0` said about 1e40 dollars
a token held dust of it; at their own price that dust would have been the deepest pool on the chain. A Uniswap v4 pool against WETH is not read: its currency may be native ETH, which sorts first, and
the pool id alone does not say which. A pool whose `token0`/`token1` are not the token and the asset the listing
claimed is not read either. Pools the code cannot decode (some forks) keep the aggregator's figures. A Metric pool's
price is not a trade's: its oracle sets it, and the pool answers with it or reverts. Until 06.12 these pools were not
read, and an aggregator's price for one of them, far from every other pool of the token, was the premium shown for days;
now the chain's price stands, and the aggregator's, more than 2% away, refuses the premium as `sources_disagree`.
While a known Metric pool's oracle reverts, the pool cannot trade at that block: the aggregator's last price for it is
set aside for that reading (the pool is still counted as seen, never as eligible), so the token's other pools decide,
or, with none, the premium is refused as `no_eligible_pool`. The run row counts such pools as `onchain.oracle_down`.

**The chain wins.** For a pool both the chain and an aggregator see, the price is the chain's, and so is the liquidity
unless the pool is Uniswap v4. This was decided on 12.11.2026, after the chain showed that 16 Base pools
from one Aerodrome factory, which DexScreener reported tens of thousands of dollars deep, each held about $0.01. For
14 of the 41 Base tokens that had an eligible pool, the premium had been read from one of them. **From the release of
this change, those Base readings move to another pool or become `no_eligible_pool`.** Robinhood's figures matched the
chain.

**slot0 is what the pool said at that block, not a fair price.** A pool can be pushed for one block. The liquidity
floor and the cross-check below are what stand against that, not the chain read itself.

**The cross-check.** When the chain and an aggregator both price the deepest pool and their prices for the token differ
by more than **2%**, the premium is refused as `sources_disagree`; the chain's price is kept in `dex_price_usd`. On
12.11 they differed by at most 0.2% for pools with their own contract and 1% for one v4 pool. The 2% is provisional
(`MAX_SOURCE_DISAGREEMENT` in `evm/core/stocks/peg.mjs`).

**The other pools.** A deepest pool the chain did not read (its price is an aggregator's alone) is also held against
the token's other eligible pools. Those vote once per address, and a pool whose own two sources disagree does not vote.
If they form a group within **2%** of each other that has at least two pools, more than half of the voters and at least
a quarter of the deepest pool's depth, and the deepest pool is more than 2% from every pool of that group, the premium
is refused as `pools_disagree`; the deepest pool's price stays in `dex_price_usd`. It is decided after the other
refusals, before `pool_frozen`. The case that started it was a pool whose kind the chain reader cannot decode, priced by an aggregator far
from the issuer while the token's other pools agreed with the issuer. A price the chain read is never outvoted, because
other pools can lag a real move; a real depeg moves the other pools too, and is reported however large
(`MAX_POOL_DISAGREEMENT`, `MIN_AGREEING_POOLS`, `MIN_VOTING_DEPTH_SHARE` in the same file).

**A frozen pool.** A pool that nobody trades keeps its last price, and its premium then moves only with the issuer's
reference. The recorder keeps, across its runs, since when each pool has been at exactly one price
(`evm/core/stocks/pool-still.mjs`). A pool is **frozen** when that price has stood still for **6 hours** of readings
while the reference moved more than **0.5%** from where it was when the pool last traded: the share traded and the pool
did not. A pool that stands still while the reference stands still too (a weekend, a held reference) is not frozen.
The 6 hours were chosen from four weeks of readings of both chains: longer than nearly every stretch a pool with real
volume stood still in an open session while its reference moved, short enough to name a pool that trades once in days
on its first day. A frozen deepest pool that no other eligible, not frozen pool agrees with within 2% sets no premium:
it is refused as `pool_frozen`, decided last, with its price kept in `dex_price_usd`. A pool against WETH changes its
dollar price with ETH and is never called frozen. Each pool in `pools.top` carries `still_since` and `frozen`; the
passport says `pool_frozen`, simulate_buy carries the note in `context.notes`, and the signal feed has a `pool_frozen`
signal when a pool becomes frozen.

The RPC can be replaced by setting `STP_RPC_BASE` or `STP_RPC_ROBINHOOD` (a keyed provider). The run row then says
`onchain.rpc: "custom"`; the URL is never written, and the evidence always names the public RPC.

<a id="pool-life"></a>
## The life of each pool

A reading keeps the five deepest pools that can price the token. A pool that leaves those five may have been emptied,
or others may have grown past it, and the rows cannot say which. So each run also hands every pool it saw, at any depth,
to `evm/core/stocks/pool-life.mjs`, which keeps one record per pool (`<root>/stock-peg/pool-life.json`) and appends an
event when the pool's life changes (`<root>/stock-peg/history/pools-<day>.jsonl`, append-only).

| Event | Rule |
|---|---|
| `born` | the first reading with at least $10,000 in the pool, the depth a pool needs to price a token. It is when we first saw it at that depth, not when it was deployed. On a chain's first run nothing before is known, so what is already deep is written with `source: "already_live"`, never as a birth we watched |
| `drop` | the depth is half or less of the highest reading in the hour before, and still is in every reading for 2 hours. At most one per pool in 6 hours: a pool bleeding out over many runs is one story |
| `drained` | the depth falls below $10,000, and still is in every reading for 2 hours |
| `revived` | back at $10,000 or more after `drained` or `gone` |
| `gone` | absent from 4 complete readings in a row, an hour; for a pool that came back from a fall or a disappearance in the last 7 days, absent for 6 hours too |

**Doubt writes nothing.** A reading counts toward `gone` only when it is complete: DexScreener answered without error,
its list was not cut at its cap of 30, and the chain was read for the token (a pool only the factories know of is
missing whenever the chain is not read). A token not read in a run is not touched at all. A pending drop or drain is
dropped by a reading that lists the pool with no depth, or does not list it: "every reading since" cannot be said of a
reading that did not show it.

**A fall must hold.** Over the recorded history most halvings of the deepest pools on Base were back in the very next
reading: one venue's pools flicker. And some pools are run by a liquidity manager that takes every dollar out and puts
it back seconds to minutes later, all day: on 1 December a Robinhood Chain pool read empty several times in a row
while the chain showed it full again minutes after. Each reading was true; the pool was not drained. So a drop
or a drain is written only when every reading still shows it for 2 hours, with the depth from before
the fall, and for 6 hours when the pool has come back from one in the last 7 days. A real drain stays drained and is
written hours late; that is the price. A drain the pool then revives from, or a drop it comes back above, stays in the
archive but is no longer a recent warning in the passport or in `simulate_buy`; the owner hears of the revival of a pool
that once held $50,000.

**A drop is compared only on the same basis.** The same pool is valued from the chain with both sides, from the chain
with the dollar side only (when the issuer gives no price the stock side is not counted), or by an aggregator. A switch
between them moves the number with no money moving, so a drop is judged only against readings valued the same way, and
a reading valued another way neither confirms nor ends it. A drain is judged on every basis: under $10,000 however it
is valued is under it, and one reading at $10,000 or more on any basis ends it. Judged per basis, a pool falling to
almost nothing while the chain and an aggregator took turns was never written drained.

**A rise must hold too** (rule `pool-life-v4`, 2 December 2026). On 1 and 2 December money was put into empty Aerodrome
pools for minutes to an hour, and taken out again. A fall was written only after its hold, a rise at
once, so each visit became a `born` or a `revived` and, two hours later, a `drained`. Now a pool is `born` or
`revived` only when every reading for 2 hours has shown it at $10,000 or more: told late, as a fall is. What was already
deep on the first run of a chain's archive is `already_live` at once; `born_at` is the first reading at depth, the row
the reading that completed the hold. Valued on the dollar side only, the stock side beside it is not counted: such a
reading is at depth when the dollar side alone reaches $10,000, under the floor when it is under $5,000, and between the
two it decides nothing and ends nothing pending. Each event says how the reading it stands on was valued (`basis`).

**The depth is the reading's**: the same `liquidity_usd` the passport shows (the chain's where it reads the pool, the
aggregator's for Uniswap v4), not a second opinion. An event carries the depth before and after, the pool's peak and
when it was, and whether it was the token's deepest pool in the reading before.

The owner hears about the big ones in Telegram, from the health check (`scripts/stocks/health-check.mjs`): a `drop`
of the token's deepest pool, and a `drained` or `gone` of the deepest pool or of one that once held $50,000 (the
passport's thin line). A drop of a side pool is kept and served, not told. The
first run of the alerts starts at the end of what is written: the pools already live are not news.

## Evidence for each price

Every reading says what its DEX price rests on, in `price_evidence`. It covers **the DEX leg only**. The issuer's
reference is an answer from the issuer's API that nobody can ask for again as it was, and every reading says so:
`reference_evidence: "issuer_api_not_reproducible"`.

**`onchain`: anyone can ask the chain again.** The row holds the block number and hash, the Multicall3 calldata of
exactly the calls the price used (the pool, and the WETH/USD pool when the pool is against WETH), and the bytes the
node returned. `reproduce` is that call:

```
cast call --block <block_number> 0xca11bde05977b3631167028862be2a173976ca11 <calldata> --rpc-url <rpc>
```

Its output is `return_data`, byte for byte. Decode it with the `decoder` named on the row and the `decimals` beside
it, and you have the price. On Base the public RPC answers at old blocks (checked back 120 days on 12.11).
**Robinhood Chain's public RPC keeps state for only about 11 minutes** (about 6,200 blocks, measured 12.11), so there
`reproduce_needs` is
`"archive_rpc"`: the call needs a node that keeps old state. The block hash still pins what was asked.

**`none`: there is nothing to show.** When DexScreener or GeckoTerminal alone priced the deepest pool, the row says
`price_evidence: { "evidence": "none" }`. Their answer cannot be asked for again, and a hash of it would not be
evidence of anything.

We may keep short-lived private copies of third-party responses for our own error checking; they are not published,
not resold, and not evidence. They are off unless switched on, kept for 30 days, and stored apart from the published
data (`scripts/stocks/raw-store.mjs`).

## Cadence of each layer

| What | How often | Where it is set |
|---|---|---|
| The site rereads both registries | every 5 minutes | `REGISTRY_TTL_MS` in `apps/stocks-web.mjs` |
| The site rereads the recorded readings, the impostor list and the names file | every 5 minutes, with the registries | `refreshAll()` in `apps/stocks-web.mjs` |
| The recorder takes a reading of every token | every 15 minutes, at minutes 07, 22, 37 and 52, with up to 30 s of random delay | `deployment/systemd/stp-peg.timer` |
| The life of each pool is updated | with every recorder run, from the same reading | `scripts/stocks/stock-peg.mjs`, `evm/core/stocks/pool-life.mjs` |
| The impostor list is rebuilt | every hour, at 23 minutes past, with up to 2 minutes of random delay, and 5 minutes after boot | `deployment/systemd/stp-impostors.timer` |

One recorder run reads Base first, then Robinhood, one token at a time with a pause between tokens. So the readings
of one run are spread over several minutes, and each carries its own `observed_at`. On Base the recorder skips tokens
with no supply: Coinbase lists many tokens before any is minted, and they have no pool to read.

The site holds the last 72 hours of readings in memory for its own statistics; a passport shows at most the last 24. Nothing on a request path reads the dataset or calls out.

## How "issuer-listed" is decided

**By the exact contract address in the issuer's registry for that chain, backed by the chain itself.**

```
onList = registry.some(r => r.address === address.toLowerCase())
listed = onList && trustOf(address).trusted   // the list locks, below
```

The issuer's list names the address; the chain must back it before it counts as listed (`trustOf` in
`evm/core/stocks/verify.mjs`, spec `docs/list-locks-tz.md`):

- **The issuer's factory created it.** Each issuer deploys its tokens from one factory contract that logs every
  creation. A record counts only when our mirror of those logs, read from finalized blocks only, holds its creation.
- **On Base, a second RPC confirms it**, run by another operator than the one we read the logs from, and the address
  carries Coinbase's pinned prefix `0xb200000000000000000000`.
- **On Robinhood Chain, one RPC operator for the factory's events.** Public nodes of more than one operator exist
  (the listing check below asks three, `LISTING_CHECK_RPCS` in `evm/core/stocks/listing-chain-check.mjs`), but our
  mirror reads the factory's events from one RPC (the chain's own, by default) and no second operator is configured to
  confirm them. Every answer that carries `issuer_factory` says so: `rpc_sources: 1` and `known_limit`.

A record on the list that fails is **held**: it gets no verdict, never `listed: true` and never `listed: false`.
`/verify` answers `503` with a `reason`:

| `reason` | When |
|---|---|
| `issuer_prefix_mismatch` | on Base, the address lacks the pinned prefix. Checked first, needs nothing else |
| `factory_check_unavailable` | no factory mirror we trust, or one that never reached a finalized block |
| `factory_conflict` | the factory never created it although a completed scan covered the time it was listed (after 30 minutes, `CONFIRM_MS`), or a recorded creation the chain no longer holds, or (for a new listing in its hold) nodes of two different operators both showed its creation was not the issuer's |
| `awaiting_factory_confirmation` | a new listing the mirror has not reached yet, or a creation the second RPC has not confirmed yet |
| `newly_listed`, `listing_burst`, `chain_unconfirmed` | a new listing in its hold (below) |

**A new listing is held first, then checked on the chain.** An address that appears on an issuer's list (Coinbase,
Robinhood, or a co-issuer such as Ondo or Dinari) gets no verdict for its first 6 hours on the list
(`STP_NEW_LISTING_HOLD_H`), even when the locks above already back it:

| `reason` | When |
|---|---|
| `newly_listed` | the address appeared on the issuer's list less than 6 hours ago, or we do not know when it appeared. The answer carries `listed_since` and `hold_until` |
| `listing_burst` | one read of the list added more new addresses than K, its cap (`STP_LIST_GROWTH_MAX`; by default 50 for Coinbase and 20 for each other issuer, well above an ordinary day's new listings). Every one of them gets the longer hold, 24 hours (`STP_LIST_BURST_HOLD_H`), and then the chain check below. Nobody releases one by hand; the host alert is information only |
| `chain_unconfirmed` | a new Coinbase or Robinhood address that nodes of two different operators have not both shown created by the issuer: in a transaction sent by the issuer's own deployer account straight to the issuer's factory, successful, holding the factory's creation log for that address. A look-alike contract (the same code, a proxy on the same beacon) can be deployed by anyone; who created it cannot be copied. The deployer of each issuer is pinned in `evm/core/stocks/listing-chain-check.mjs` (read on chain 11.12; Robinhood's factory also refuses any other sender). One node showing something else (an empty receipt, no code) holds it but decides nothing; nodes of two operators that both show something else make it `factory_conflict`: the chain contradicts the list, never a wait |

The numbers, published so an agent knows why a fresh listing is `unknown`: **N = 6 hours** for every new listing, **K
= 50 new addresses in one read for Coinbase, 20 for Robinhood, Ondo and Dinari**, and **24 hours** for a burst past K.

**A new real listing becomes buyable after the hold:** 6 hours after it appeared on the issuer's list (24 after
a burst), and, on Coinbase and Robinhood, once two operators' nodes have shown the issuer creating it. Until then `/verify`, the passport, `check_before_buy`, `simulate_buy`,
the guard and the MCP tools give no verdict for it, never "listed" and never "not listed". When it appeared is kept
across restarts, from the registry archive. An address removed from the list and later added back is new again: a new
hold and, on Coinbase and Robinhood, a new chain check. Every doubt holds rather than lists. A list with nothing before
it to compare with (a host with no archive and nothing kept) gives no age: on Coinbase and Robinhood each address on it
waits until two operators' nodes show the issuer creating it, and then the 6 hours from that creation on chain; on a
co-issuer's list each waits 6 hours from that read. An archive that cannot be read (a line that is not JSON before
its end that a write in progress could not leave, a list with no time) holds the whole list and is read again a minute later. A line a killed write left torn is left out wherever it is. A read of a list that drops more addresses than K is a failed read, not removals: a short or empty answer from the issuer must not make every missing token "removed" and then new again; the same short list read again an hour later is a real delisting. Nothing in the hold waits for a
person. The cost is a 6-hour delay on every genuine new listing; the
gain is that an address slipped into an issuer's list is not bought in its first hours, when it would do the most harm.

So a genuine new listing becomes listed some minutes after its creation, not at once: the mirror scans every 15
minutes and only to finalized blocks. The issuer's list as served is still recorded in `list_proof` and the
`/api/list` archive.

A held record has no verdict on `/verify`, but a purchase is a different question. `check_before_buy` answers `deny`,
`issuer_listed` with `reason: "listing_contradicted"`, when the hold says the chain contradicts the listing
(`factory_conflict`, or `issuer_prefix_mismatch` on Base): whatever the token is, the chain says the issuer did not
create it, and buying it is not buying the issuer's token. A record held only because the chain has not caught up
(`awaiting_factory_confirmation`, `factory_check_unavailable`) is `unknown`, `listing_not_backed_yet`.

- A symbol, a name or an address that looks similar never makes a token listed.
- Case does not matter: addresses are compared in lower case.
- A token outside the registry is "not in the Coinbase registry" or "not in the Robinhood registry". It is never
  called fake: it may be a genuine token of an issuer this project does not cover.
- If the registry could not be read for more than 15 minutes, `/verify` answers 503 with no verdict. An old copy could
  accuse a token that was simply listed since. The code is `evm/core/stocks/verify.mjs`.

## How impostors are detected

A token outside the registry can still *claim* an identity through its name. The impostor rules only ever look at
tokens that are not listed, and they only say what the name resembles. The table gives the published rules: rules added after 30 December 2026 will not be published.

| Kind | The rule | Published as an impostor? |
|---|---|---|
| `registry_symbol` | The symbol is, character for character, a listed symbol on the same chain, **and** that symbol is distinctive, that is, not just the bare ticker. Coinbase's `NVDAc` qualifies. Robinhood's `GME` does not, because Robinhood names its tokens with the bare ticker. | yes |
| `issuer_name_suffix` | On Robinhood Chain only: the name ends the way Robinhood names its tokens, `… Robinhood Token`. The target is filled in when a listed Robinhood token has the same ticker or a name that starts the same way; otherwise there is no target. | yes |
| `registry_name` | The whole name is a listed company's name, compared without case, punctuation and the corporate ending (`NVIDIA`, `McDonald's`, `Marvell Technology` for `Marvell Technology, Inc.`). A name that only contains the company (`McDonald's fan club`) does not count, nor one shorter than three letters. Added 2026-11-12: an eye check of tokens that resembled a listed stock by meaning found that real copies were mostly exactly this, and the two rules above let them through. **Since 2026-11-26, a one-word name counts only when the symbol backs it**: the symbol, Latin letters and digits only, is the ticker or the company name, or contains the ticker (three characters or more) or the name (four or more). A symbol with letters outside the Latin alphabet (`NVDA` spelled with a Cyrillic A, U+0410) counts as backing, so a confusable copy is never let through. A hyphen counts as a break between words (`Coca-Cola` is two). The containment test is a trade-off: a misspelt symbol (`APPL`) does not back `Apple`, and a word that happens to contain one (`PINEAPPLE`) does. `Snap` with `THANOS`, or `Tron` with `TRX`, does not count. One-word company names are also ordinary words and memes, and an outside review found such tokens flagged that were not posing as the share. Names of two words or more need no backing. **Since 2026-12-24 (rule v5), an ordinary word is not a claim:** when the name as written and the symbol are one and the same word, equal to the ticker, and that word is on the word list below (`Root`/`ROOT`, `Snap`/`SNAP`, `Vale`/`VALE`), nothing in the token points at the share, and it is a borrowed ticker (`ticker`), counted and not published. See *An ordinary word is not a claim* below the table. | yes |
| `name_and_symbol` | **Both** the name and the symbol are the listed stock's own: each, letters and digits only and the corporate ending dropped from the name, is the same listed stock's ticker or company name (`NVDA` named `NVDA`, `NVIDIA` named `nvda`). The name must be three characters or more, as for `registry_name`, so `F` named `F` stays a borrowed ticker. A name that is only the ticker counts only when the ticker is distinctive: four characters or more and not an ordinary word, a name or a crypto ticker (`COMMON_WORD_TICKERS` in `evm/core/stocks/impostor.mjs`, checked against both registries' tickers on 2026-12-09; `node scripts/stocks/ticker-words.mjs` prints the listed tickers it does not hold, for a person to read). So `COIN` named `Coin`, `HOOD` named `Hood`, `META` named `Meta` and `GME` named `GME` stay borrowed tickers: those are words and memes a token calls itself. With such a ticker the name must be the company name. A Cyrillic or Greek letter drawn like a Latin one counts as that letter (`NVDA` written with a Cyrillic A, U+0410, is `NVDA`); a name in another script is not taken for the ticker. Added 2026-12-08: another public token scanner catalogued such copies that this page left as `ticker`. One field alone is still a borrowed ticker. Since 2026-12-24 (rule v5) a name that is only the ordinary-word ticker (`Root` with the symbol `ROOT`, for Root, Inc.) stays `ticker` here too, so neither rule publishes it; `echo` joined the word list that day (`ECHO` named `ECHO`). See *An ordinary word is not a claim* below the table. | yes |
| `ticker` | The symbol equals a listed ticker, ignoring case (`NVDA`, `nvda`). | **no**: counted, not listed |

Why `ticker` is not an accusation: many memecoins borrow a ticker without pretending to be the share. On Robinhood
Chain the same letters as Robinhood's bare tickers are common. The impostor list counts them in `counts.ticker` and
leaves them out of `items`.

**An ordinary word is not a claim** (rule v5, 2026-12-24). A token whose name, as written, and symbol are one and the
same word, equal to the listed ticker and on the word list (`COMMON_WORD_TICKERS`), is a borrowed ticker under both
`registry_name` and `name_and_symbol`. What keeps the claim:

- a name with a corporate ending: `Root, Inc.` with `ROOT`, or `Snap Inc.` with `SNAP`, is the company's name, not the word;
- a name that is the company's and not the ticker: `compass` with `COMP`;
- any letter that is not plain ASCII in the name or the symbol, read after Unicode normalization (NFKC): it fails
  closed, so a confusable copy is never let through. That covers a Cyrillic or Greek letter (`ROOT` written with a
  Cyrillic O) and an accented Latin one (`é`) alike. Full-width letters become plain ASCII in that
  normalization, so they are read as the word itself;
- a brand (owner, 2026-12-24): `UBER`, `YETI` and `DAVE` are words a token could call itself, but a token named only the
  brand still reads as the company, so they are never narrowed (`BRAND_WORD_TICKERS`);
- an issuer-like address, below.

**An ordinary word on an issuer-like address** (rule v5, 2026-12-24). The word list never excuses a token whose
address starts like the issuer's own: `0xb2` and twenty zero hex digits, the start `/verify` reports as
`issuer_like_address` on Base. It is read on every chain, since a token anywhere ground to that start is posing the
same way. Reaching that start takes about 2^88 tries, so a contract outside the list that has it was made to
pass for the issuer's token, and an ordinary word as its name and symbol is part of the same pose. On such an address a
word-like ticker in both fields counts for `registry_name` and `name_and_symbol` as a distinctive ticker does (`ECHO`
named `ECHO` there is `name_and_symbol`; on an ordinary address it is `ticker`). The start alone still makes nothing a
look-alike: it only keeps the word list from narrowing a case its name and symbol already make. The code is
`isWordTicker` and `startsLikeIssuer` in `evm/core/stocks/impostor.mjs`.

**Rule versions.** Each case in the archive records the rule it was opened under (`rule_version`). `impostor-strong-v5`
(2026-12-24) narrows the rule as above. A case opened under an older version that v5 no longer holds closes with
`gone_reason: rule_narrowed`: the token did not change, our rule did. A case on an issuer-like address is never closed
for that reason.

**The issuer's own tokens are never look-alikes.** The issuer's factory also makes tokens its list does not name: tests,
tokens not listed yet, tokens taken off the list. They carry the issuer's way of naming because the issuer named them.
A contract the factory's record holds is therefore never called a look-alike, by
any answer or list. It stays `not_listed`, and the answer says that the issuer's factory made it. We take our
record of the factory as complete up to the block it was last read to only once a slow second pass over the whole range, which looks for
logs the first reading missed, has finished at least once. A token that was there before that block and is not in the record is then not the issuer's,
and is called a look-alike for its naming (`issuer_name_suffix`). One first seen after it, with no known first-seen time,
or seen while the record is not taken as complete, is not called one for its naming alone. Known limit: a token the
factory's record does not hold is treated like any other, even if an issuer's list named it once, so that a wrong list
cannot clear a copy for good. The
code is `scripts/stocks/issuers-own.mjs`. Until 29 December 2026 such tokens of the issuer could be called look-alikes;
their cases close as `issuer_made`.

The impostor list is built by `scripts/stocks/impostor-list.mjs` from three sources of tokens, every one through the
same rule above. The site reads the result and makes no outbound call for a name.

- The token names in our own dataset.
- The symbol sweep (`scripts/stocks/symbol-sweep.mjs`): a search of DexScreener and GeckoTerminal for every listed
  symbol, with the text then read on the chain.
- The pool sweep (`scripts/stocks/pool-sweep.mjs`, since 2026-12-08): the pool-creation events of the chain's pool
  contracts (Uniswap v4's PoolManager `Initialize`, and each v3, concentrated-liquidity or v2 factory's `PoolCreated` or
  `PairCreated`), read from the chain with `eth_getLogs`. A token anyone can buy has a pool, so this sees a copy no
  provider ranks: a launchpad token with one small pool sat beyond every search page. The text is read on the chain,
  and a token is kept only when it resembles a listed one. It runs on Robinhood Chain; on Base the public node refuses
  `eth_getLogs`, so it runs there only with a node that serves logs.
  - **What is read.** Every run reads the newest pools of every contract first. A new pool is seen by the next hourly run
    as long as its contract's newest pools are read up to the head: a contract with a long unread history starts 16 days
    back and is behind until that is caught up, and so is one that makes more new pools in an hour than a run can read;
    neither holds the others back. Older pools are read with the rest of each run. While a contract still has unread
    older pools, a look-alike whose only pools are among them is found by the symbol search and our own dataset, not from
    the chain. On Robinhood Chain the sweep goes back to the chain's first block; on Base it reads the pools made since a
    week before it first ran there, not earlier ones. Before 2026-12-28 the contracts were read one after another, so on
    Robinhood Chain new pools on some of them were not read at all.
  - **How it stays honest.** A run stops at a deadline so the hourly list is still built, and the next run carries on
    from where it stopped. A token one read did not answer waits in a retry queue that every run reads first, is asked
    less often after a few tries, and is named in an alarm if it is never answered. Each token's call has a gas limit, so
    one that burns its gas, on purpose or not, does not hold up the others; it is asked once more alone, with all the gas
    the node gives. A token's first-seen time is the time of the block whose pool first named
    it, so a backfill does not show an old copy as new; a copy first met in a newer pool takes the older pool's time once
    that pool and its time are read. When the node gives no time for a copy's first pool, the copy is kept without one
    until a later run reads it. The ceiling on kept tokens stops the cursor and raises an alarm; nothing over it is
    dropped quietly. (Post-deploy audit, 2026-12-09.)

**The Impostor Report page** (`/impostors`) keeps its notes to one line each (owner, 2026-12-18). The rules they
stand for, in full:

- A flag is a claim with evidence, not a verdict on intent. An address the issuer lists later, or another issuer
  lists, leaves the report when it is served; with the issuer's list not fresh, the page shows nothing.
- **First seen** is when our collector first saw the contract. The table names the look-alikes first seen in the last
  14 days; the figures count the whole list. **Reach** ranks the most copied stocks first, counted over the whole
  list, then the newest.
- **Who bought them**, the totals in the header: distinct wallets that bought a look-alike from a DEX pool, read from
  the chain every hour: a pool sent it out and was paid in the same transaction. The wallet that ends up holding it
  counts, never a router it passed through; the deployer's own purchases do not count. Dollars: stablecoins at $1, ETH
  at its price when the hour's run read it. Of those wallets, the **likely real** ones did not get it from a pool and
  hand it back to one within an hour (bots and wash trades do, again and again), did not do both in one block or trade
  it more than 50 times, and are not the creator's: the address that created it, the deployer our dataset names, and
  wallets they sent it to. Only their dollars are shown: what every wallet paid counts round trips, and is not a loss.
  A real holder who sold within the hour is left out too, so the second number leans low. A chain with fewer than 3
  bought look-alikes shows no totals, since a sum over one or two would be their own figures. No wallet address is
  published, and no count per look-alike. While the chain's history of purchases is still being read back, the totals
  are a lower bound, and the header says so.

**Disputing a flag.** Rows are added and closed by automatic rules only: those on this page, and any added after 30 December 2026, which will not be published. Every row of `/denylist.json` carries a
`dispute` link (an e-mail with the address in the subject). The maintainers decide a dispute and record the decision in
a dated, append-only log in the repository, `denylist/decisions.jsonl`, by an ordinary reviewed pull request (public at
`/api/denylist/decisions`, anchored daily with the data): `remove` takes the address out of the denylist and of every look-alike answer, `keep` leaves it and its row
says so. The last line for an address in the file is the one in force, whatever its date. A `remove` names the flag it was decided on (its kind, symbol and name as published): if the flag later reads otherwise, a rename or a rename back, the removal no longer applies and the row is published again. A line that does not check stops the read of the log; the site keeps its last good copy, and with none, claims no look-alike at all. That log is the one manual exception to the rules.

**Address signals stay internal.** The code also computes three address-level signals: `address_lookalike` (the
characters a wallet shows match a listed address while the middle differs), `vanity_prefix_partial` (on Base, a
partial copy of the `0xb2000…` prefix every Coinbase address carries) and `unlisted_full_prefix` (the full prefix,
most likely a fresh Coinbase deploy the registry has not published yet). They are written to
`impostor-signals.internal.json`, which nothing public reads. They stay there until their precision has been
measured. A self-check switches the two prefix signals off if any Coinbase address ever lacks the full prefix.

## How the premium is computed

```
premium = deepest_eligible_pool_price / reference_price - 1
```

`premium` is a fraction: `0.004` means the on-chain price is 0.4% above the issuer's reference, and a negative value
means below. The code is `pegReading()` in `evm/core/stocks/peg.mjs`.

`simulate_buy`'s `effective_premium` is another number: the price of one quoted trade (dollars in divided by tokens
out) over the same reference. It includes the pool's fee and the trade's own price impact, and it counts the stablecoin
paid in at $1 (`amount_in.stable_assumed_usd`). So for the same pool it sits above `premium` by about the fee and the
impact even when the market has not moved.

### Which pools count, and why

A pool prices the stock token only when **all** of these hold:

1. The token is on one side of the pool.
2. The other side is one of the chain's dollar stablecoins or its wrapped ETH, **matched by contract address**. The
   addresses come from the chain descriptor (`evm/chains/<chain>/descriptor.mjs`) and every passport lists them in
   `sources.pools_counted.paired_with_addresses`.
3. The pool holds at least **$10,000** of liquidity: as the chain reads it, where the chain read the pool; else (and
   for Uniswap v4 always) as the aggregator reports it. Counted no deeper than **twice its dollar side** (the
   stablecoin or WETH it holds), where a source says what that side holds: the chain's balances, else DexScreener's
   amount of each token. GeckoTerminal gives one figure for the whole pool, which then stands.
4. There is a usable price for the token on its side of the pool: the chain's, where the chain read the pool; else the
   aggregator's (base side: `priceUsd`; quote side: GeckoTerminal's `quotePriceUsd`, else `priceUsd / priceNative`).

Of the pools that pass, the deepest one sets the price, by that counted depth.

Why the dollar side caps the depth: a pool's depth is both its sides, the stock token valued at the issuer's price. A
pool that holds almost nothing but the stock token (one side put in alone, or a price that has left its range) read as
deep, became the deepest pool and set the premium, and its depth was the passport's `liquidity_usd` and
`check_before_buy`'s `min_liquidity`. Its price is only where buying starts; almost nothing can be sold into it. Twice
the dollar side is what a balanced pool with those dollars holds, so a balanced pool keeps its depth and a one-sided
one counts for its dollars. Each pool of a reading carries the dollar side beside its depth (`dollar_side_usd`). A
pool's life (below) still follows both sides, as it always has.

Why the pairing rule: a source's dollar price for a pool is the price of the *other* token carried across. Against a
stablecoin or WETH that is a market price. Against a memecoin it is circular. On Robinhood Chain memecoins are often
launched paired with a stock token, so their dollar price is derived from the stock token, and reading the stock token
back out of them returns a number unrelated to the share. Matching by address matters because a symbol such as `USDC`
is free to copy.

`pools.seen` counts every pool the sources listed or the chain read. `pools.eligible` counts the ones that passed.
`pools.capped` is true when DexScreener returned its maximum of 30 and GeckoTerminal could not show the end; the pool
book and the factories may still have found the rest. `pools.source` names the sources used: `dexscreener`,
`dexscreener+geckoterminal`, either with `+onchain`, or `onchain` alone when DexScreener could not be read.

### The 1% spread gate

When the reference has a bid and an ask, the code checks the spread, `(ask - bid) / mid`. If it is wider than **1%**,
or the quote is crossed, there is no premium and the reading says `premium_refused: "reference_spread_wide"`. A mid of
a wide quote would mostly measure the quote's own spread. Only Robinhood's reference has a bid and an ask, so in
practice the gate applies to Robinhood. Weekend quotes are where it usually triggers.

With a bid and an ask there is a second, simpler fact: `dex_inside_quote` says whether the pool price sits between
them.

### Refusals

A null premium always comes with exactly one reason, decided in this order:

<!-- generated from the code by scripts/docs/doc-tables.mjs: peg-refusals. Edit the code, then run it with --write. -->
| `premium_refused` | Meaning |
|---|---|
| `no_reference` | the issuer publishes no usable price for this token |
| `pairs_unavailable` | DexScreener could not be read, and the chain priced no pool for the token |
| `no_pairs` | no pool lists the token |
| `no_eligible_pool` | pools exist, but none passes the rules above |
| `sources_disagree` | the chain and an aggregator priced the deepest pool more than 2% apart; `dex_price_usd` is the chain's |
| `reference_spread_wide` | the issuer's quote is wider than 1%, or crossed |
| `implausible_vs_reference` | the deepest pool prices the token more than 4 times, or under 1/4 of, the issuer's price: the pool is not this token's; `dex_price_usd` is the pool's |
| `pools_disagree` | the deepest pool, priced by an aggregator alone, is more than 2% from every pool of a group the token's other pools form (see above); `dex_price_usd` is the deepest pool's |
| `pool_frozen` | decided last: the deepest pool's price has not moved for 6 hours while the issuer's reference moved more than 0.5%, and no other eligible pool that trades prices the token within 2% of it; `dex_price_usd` is the frozen pool's |
<!-- end of generated: peg-refusals -->

### The reference's age

The premium is only as meaningful as the reference is recent, so every reference carries its age.

- **Coinbase** gives the NAV's own update time, `nav_price_updated_at`. The age is measured from that.
- **Robinhood** stamps every quote with the time its server answered, which is seconds old even when the quote has not
  moved all weekend. So the recorder keeps, per token, the last mid it saw and since when
  (`<root>/stock-peg/reference-since.json`). The age is the time since the mid last **changed**.

The passport recomputes the age against the time you ask, so a stopped recorder cannot leave an old reference looking
fresh. And it shows the fresher of two references: the last reading's, which the recorder read once at the start of its
run, and the issuer's list as the site read it minutes ago (`reference.read_from`). A Coinbase NAV is the one with the
later update time. A Robinhood mid is the reading's while the list's mid has not moved past one basis point from it,
aged from when it last moved; once it has, the list's, aged from the time the recorder asked for the reading's quote:
the mid moved after that, so that is the most it can be (this takes the list's answer as current when it was given: a
list served from a cache older than the recorder's quote would not be). Only a list quote from after the recorder asked is newer at
all; an older one leaves the reading's. The newer list's halt flag stands either way: a halt holds the mid still. Two
kinds of reference are never mixed. `simulate_buy` and
`check_before_buy` measure their premium against the reference the passport shows; `latest.premium` stays the
reading's own.

### Two moments: `premium` and `premium_at_reference_time`

`premium` compares the latest pool price, read minutes ago, with the latest reference, which may be hours old. Those
are two different moments. `latest.premium_at_reference_time` answers the other question: it is the premium of the
first priced reading taken at or after the reference last moved, so both prices belong to one moment. Its `lag_s` says
how long after the reference change that reading was taken. Only a reading within two recorder runs (1800 s) of the
change counts, and only inside the requested window: when the reference moved before the window began, or no priced
reading followed it within 1800 s, the field is `null` rather than a reading from another moment.

`latest.premium` is against the reference the recorder read with that reading. The passport's `reference` may be a
newer one from the issuer's list (`reference.read_from: "issuer_list"`), and then its age and the held notes describe
the newer one, not the one `latest.premium` was computed against. `premium_at_reference_time` describes the readings,
so it is dated from the reading's own reference, as before.

## Why US market sessions matter

```
pre      04:00-09:30 New York
regular  09:30-16:00   (13:00 on an early-close day)
post     16:00-20:00   (17:00 on an early-close day)
closed   otherwise, all day on weekends and NYSE holidays
unknown  any date outside the holiday table (2026 and 2027 today)
```

The issuer's reference follows the primary listing. While the exchange is closed, the reference holds its last value,
and the on-chain pool keeps trading against it. The gap that opens over a weekend is a different thing from a gap
during the session, so the passport splits the premium series into `regular`, `extended` (pre and post), `closed` and
`unknown`.

The notes follow the same logic:

- `reference_held_market_closed`: outside the regular session, the reference is more than 1 hour old. This is
  expected.
- `reference_held_market_open`: during the regular session, the reference is more than 30 minutes old. This is worth
  flagging: the price should be moving.

A date past the end of the holiday table is `unknown`, never `regular`, and the passport adds `calendar_unknown`.
Guessing an open market on a holiday the table does not know would make a held reference look fresh.

Robinhood's tokens trade around the clock on weekdays, so a Robinhood reference can be live at 02:00 New York time while
the session says `closed`. That is not a contradiction. The session describes the primary listing; the reference's own
age says whether the issuer was quoting.

## Why the NAV lags

Coinbase's `nav_price` is a published value with its own update time, not a trade-by-trade quote. It moves in steps,
and between steps it holds. It is also a **total return** value: it carries dividends and corporate actions, so it is
not the share's last trade price either. When the pool price is minutes old and the NAV is older, a premium can be
partly the market moving between the two times. That is why every passport shows `reference.age_s` next to `premium`,
and why `premium_at_reference_time` exists.

## Quarantine of known-bad readings

The dataset is append-only. When readings are known to be wrong, they stay on disk, and the site leaves them out of
every chart and statistic. The list is `KNOWN_BAD` in `evm/core/stocks/quarantine.mjs`.

<!-- generated from the code by scripts/docs/doc-tables.mjs: quarantine. Edit the code, then run it with --write. -->
Three windows are quarantined today:

| Window (UTC) | What went wrong | Which rows | Fixed by |
|---|---|---|---|
| 2026-11-08 00:00 to 2026-11-09 17:30 | the first night of the Robinhood recorder: a quote too wide to price against, or a pool against another stock token | Robinhood rows of that span with a premium whose issuer quote, from its own bid and ask, is crossed or wider than 1%, or whose deepest pool is not against a dollar stable or WETH | the next day: the recorder refuses a quote too wide to price against (reference_spread_wide) and prices only against dollar stables or WETH |
| 2026-11-08 00:00 to 2026-12-07 00:00 | a deepest pool priced by an aggregator alone, apart from the token's other pools (pools_disagree, shipped 05.12) | rows with a premium whose deepest pool, read by an aggregator alone, the same rule finds apart from the other pools on the row; on rows from before the chain was read, only when more than 10% apart | the pools_disagree refusal (05.12) |
| 2026-11-09 17:30 to 2026-11-09 19:55 | circular prices from memecoin pools, fixed the same day | rows of that span with a premium whose deepest pool was not against USDC, USDBC, DAI, WETH, USDG or ETH, matched by quote_symbol: rows of that span store no quote address | the same day: the recorder prices only against dollar stables or WETH, matched by address |
<!-- end of generated: quarantine -->

Rows of those spans that no rule covers are kept.

<a id="evidence-rule"></a>
## Evidence rule

No evidence, no claim. Every positive statement an answer makes carries the field that lets you check it; where that
field is missing, the statement is `null`, not `true`. There is one exception, by default, and it is named in every
answer it touches: [rules that hold with nothing to read](#evidence-exception). The tests run every kind of answer through this rule
(`evm/core/stocks/evidence-rule.mjs`), and a mutation lock proves they notice when evidence goes missing.

| Claim | Evidence | Without it |
|---|---|---|
| `listed`, `in_registry` | [`list_proof`](../reference/passport.md#field-list_proof): the issuer list, its SHA-256 and a command to recompute it, [`issuer_factory`](../reference/passport.md#field-issuer_factory): the factory's creation event, and on Base [`base_precompile`](../reference/passport.md#field-base_precompile): the address recomputed on Base's B20 precompile. What you can recompute yourself is narrower than what the proof names, see below | no verdict: `/verify` answers 503 |
| `minted: true` | the issuer's own supply field (Coinbase `total_supply`) | `minted: null`. Robinhood reports no supply, so nothing here says a Robinhood token is minted |
| `premium` | `latest.price_evidence`: the pool read at a block, with a command to repeat it ([how](#evidence-for-each-price)) | `price_evidence: { evidence: "none" }`: an aggregator alone priced it, so the premium is a figure with its source and time, not a proof |

The passport shows `latest.price_evidence` from 12.11. A reading recorded before the chain was read says
`evidence: "none"`. The matrix `gap` is a difference of two premiums: each side's evidence is in its passport.

**What `list_proof` lets you recompute, and what it does not.**

- **The set of addresses, from the issuer.** `reproduce` reads the issuer's own API and prints `addresses_sha256`: equal
  while the issuer's list is unchanged. This is the one part of the proof you can recompute without us, for Coinbase
  and for Robinhood.
- **`registry_hash`, only against our copy.** It covers more than the addresses (symbol, name, ISIN, multiplier, pending
  multiplier, supply, pause), and the issuer's API serves those beside prices that change every few minutes, so no
  command can rebuild it from the issuer. `/api/list/<hex>` serves the bytes it names, and you can check that they hash
  to it; that they are what the issuer served is our record, not something you can ask the issuer for again.
- **The factory, in part.** `issuer_factory.created: true` names the factory's event (`block`, `tx`, `log_index`): any
  explorer shows it. `created: false` is an absence up to `checked_to_block`; checking it means reading every creation
  log of the factory, and the answer gives no command for that.
- **Base's B20 precompile, all of it.** `base_precompile` names the `salt` and the `block`: `getB20Address(0,
  0x4ba3e29e254f25e94e61c4c9d67b37027331534d, salt)` on `0xb20f000000000000000000000000000000000000`, asked of any Base
  node at that block, gives the token's address, and `isB20Initialized(token)` gives true. Two calls, no trust in us.
- **Ondo's list on Robinhood Chain: nothing.** Ondo publishes its list as a file, not an API we can point a command at,
  so its `list_proof` has `reproduce: null` and `reproduce_unavailable` says why, and no factory check is made for its
  tokens yet (`issuer_factory: null`).
- **Dinari's dShares on Base: one token at a time.** Dinari publishes no keyless list, so its set is read from its
  DShareFactory's storage; its `list_proof` has `reproduce: null`. For any one token, the factory's own
  `isTokenDShare(address)` on an explorer answers what the list says. The set is read by one node and confirmed by a
  node of another operator at the same block, wrapped dShares (`AAPL.dw`) included; a symbol the two read differently is
  null. What keeps the set fresh: every 15 minutes the lengths of the factory's two arrays are read at one finalized
  block, by a node whose finalized block is neither behind the last read nor more than 45 minutes old, and while they
  equal the set's, the set stays in use. A changed length takes the set out of use and has it read
  and confirmed again at once; the full read is also repeated every 23 hours whatever the lengths say (an hour before the
  set stops being used), and a set whose
  lengths could not be checked for an hour is not used. So a dShare created after the last full read is noticed within
  about 15 minutes of its block being finalized, through the length check, then read. A factory Dinari stops adding to gives no sign of it here.

<a id="evidence-exception"></a>
**The one exception: rules that hold with nothing to read.** `check_before_buy` has two rules whose source, the
issuer's token list, has no field to check on Base: `trading_not_halted` and `multiplier_not_pending` (Coinbase's token list has no halt
field and no pending multiplier: `basis: "not_reported"`). Coinbase announces dividends and splits on a separate public
list, which names no new multiplier and not the day it changes: the answer shows them and does not decide on them.
Coinbase may change a Base token's multiplier with no notice: a
change can take effect in the block that announces it, so no answer of ours can say one is not coming. Since 15.12 `strict` is on by default on Base, so they are `unknown`
(`no_source`) and a Base answer is never `allow` today (code `buy_unverified`, action `ask_human`). A caller that sends
`strict: false` explicitly lets them hold, so that a Base token can be allowed at all. That is a
claim without evidence, and the answer says so three ways: each rule's `basis`, the sentence ("… because there is
nothing to read"), and two fields a program reads without parsing the sentence, `allow_basis: "partly_unverified"`
and `unverified_rules`, the rules by name. An allow on facts read only is `allow_basis: "checked"`. The same fields
name a `simulated_buy` held on a quote alone, when no wallet was given and so no dry run of the buy was made
(`basis: "quote_only"`, since 15.12): not a rule with nothing to read, since a wallet gets the dry run, but not a read
of this buy either. So do they name a drained-pool rule held on the silence of the deepest pool alone, for a route that
also goes through a pool of the stock pool life does not track (`basis: "deepest_pool_only"`, since 15.12): every pool
of the route is read for a recorded fall, but only the deepest pool's quiet is believed. Every pool pool life does
track is judged by its own life, and a hop between two other tokens, such as USDC to WETH, is not the stock's pool and
is named, not judged.

## How we check ourselves

The layers above say where each number comes from. These five say how we find out when one of them is wrong. Each
is public and each can be run without us, which is the point: a check you have to take our word for is not one.

| What | How often | What it is for |
|---|---|---|
| **The issuer's factory, mirrored from the chain** (`scripts/stocks/issuer-mirror.mjs`) | every 15 min | Each issuer deploys its tokens from one factory that logs every one. We read those logs, from finalized blocks only, and compare that set with the API's list, so a verdict on an address carries `issuer_factory` as a second source. A record on the issuer's list counts as listed only when the factory created it (the list locks, under "How issuer-listed is decided"); one it did not is held with no verdict. The health check alerts when a listed record conflicts with the factory, or when the mirror stops updating. It never makes an address listed on its own: a contract the factory created that the issuer does not list is not listed |
| **A kill switch off our host** (`deployment/KILLSWITCH.md`) | every minute | A Cloudflare Worker in the owner's own account compares the list our server decides against with each issuer's own list, read straight from the issuer. If our server would call listed something the issuer does not list, it trips, and the verdict routes answer `503` until the owner clears it by hand |
| **A public exam** (`scripts/exam.mjs`, the `exam` branch) | once a day | Every token on the issuers' lists, the week's look-alikes, strangers and listed tokens asked on the other chain, with the right answers read from the issuers themselves. It scores false "listed", false "not listed", real tokens called fakes, look-alikes missed, refusals, `list_proof` against the issuer's list, price evidence replayed on chain, and latency. The report carries the SHA-256 of the question set, so anyone can rerun it; the latest is at [`/api/exam`](../reference/http-api.md#route-exam) |
| **An outside check** (`scripts/canary.mjs`, on GitHub's runners) | asks for every 30 min; GitHub runs it a few times a day | It runs off our host: the page, the freshness of lists and prices, a known listed token and a known look-alike, the MCP tool list, each issuer list hashed independently from the issuer's own API against our `list_proof`, and a passport's on-chain price evidence called again at its block for the same bytes |
| **Daily anchors in Bitcoin** (`scripts/stocks/anchor.mjs`) | once a day, 00:20 UTC | A manifest of the SHA-256 of the previous day's append-only files on each chain (the readings, the run rows, the look-alike cases, the registry changes and the pool life events), and of the look-alike list as it stood when the manifest was built (`kind: "snapshot"`, with the time it was last written), chained to the day before and timestamped through two OpenTimestamps calendars. Working state rewritten in place (the pool book, `pool-life.json`, the reference ages, the names file) is not in it. It proves the files existed in this form by that day, so a reading cannot be changed after its anchor without the change showing. It does not prove the reading is right: the exam is for that. Nor does it cover the time before the anchor: see below. The block a proof names is not taken on the calendar's word either: the merkle root its path ends at is compared daily with what block explorers outside OpenTimestamps report for that height, and until two of them agree the answer says the block is claimed, not confirmed. The same hash also goes to Base and Robinhood Chain once a day as plain text, which is reach rather than proof: those two chains are sequenced by the issuers this service checks, which is why Bitcoin is the root. Public at [`/anchors/`](../reference/http-api.md#route-anchors) |

<a id="anchor-limits"></a>
**What an anchor does not cover.** An anchor timestamps what we said and when, not that it was true. If our server were compromised, a wrong answer would be anchored too; that is why the guard re-checks the issuer's source. A day file is written through its day and anchored after it ends, so between a
row's write and its anchor (a day and twenty minutes for the first row of a day, longer when the run is retried) the
host can write anything into that file, and the anchor seals whatever is there. An anchor proves a file has not changed
since its anchor; it does not prove it was never changed before. And the day files themselves are not published: the
manifest names them by hash, and checking one needs its exact bytes, which today only the host and its backups hold.
What anyone can check today is the manifest's place in time, and the issuer lists this service serves by hash
(`/api/list/<hex>`).

Keeping one answer, rather than checking the whole service, is a different thing:
[Keep a receipt of a check](../how-to/keep-a-receipt.md).

<a id="base-precompile"></a>
## What we read from Base's own B20 precompiles

B20 tokens run as precompiles inside Base's node (since the Beryl upgrade, mainnet 25.06.2026; docs.base.org,
specifications/b20). We cite that infrastructure as a source and keep our reading beside it. Every read is an `eth_call`
on two RPCs of different operators at one block, and none is a paid call:

| Precompile | Call | What we take from it | Where it shows |
|---|---|---|---|
| B20 factory `0xb20f000000000000000000000000000000000000` | `getB20Address(ASSET, Coinbase's factory, salt)` and `isB20Initialized(token)` | whether Coinbase's factory created the token: only that factory can create a token at the address it gives | `base_precompile` on `/verify`, MCP verify and check, and the passport |
| Policy registry `0x8453000000000000000000000000000000000002` | `policyExists`, `isAuthorized`, and on the token `policyId`, `isPaused` | the issuer's transfer rules and pauses | `latest.transfers`, `simulate_buy` ([below](#b20-transfer-rules)) |

What the precompile does not say: who issues the stock. `isB20(token)` checks only the address prefix, and anyone may
create a B20 token, so `isB20` or `isB20Initialized` alone is true for an impostor's B20 token too. We never read
`isB20` for a verdict. The issuer's own list decides listed; the factory derivation can only take a listing back to "no
verdict" (`sources_disagree`) when, at one block on two RPCs, the precompile does not give the listed address for
Coinbase's factory and its pinned salt; that stands until two RPCs agree, at a later block, that the factory created
it. When the precompile cannot be read for a record it never contradicted, the verdict is what it would be without it.
A new listing the pinned salt table does not have yet is checked with the salt its creation event names (the factory
mirror reads it from the event's data): if the precompile gives the address for it, the record is `agree`; if not, it
is `salt_unknown`, which holds nothing. Only a pinned salt can take a listing back to "no verdict".
Chainlink's feeds over Coinbase's tokens are prices (`oracles` on the passport), not a statement about who issued a
token, and Chainlink publishes no product over B20 as such.

<a id="b20-transfer-rules"></a>
## The issuer's on-chain transfer rules (B20)

Every Coinbase stock token on Base is a B20 token, Base's native token standard. Since the Denim upgrade the issuer can,
without changing the token's address, bind a policy to each transfer scope (who sends, who receives, who calls the
transfer) and pause transfers. A policy lives in Base's policy registry: an allowlist or a blocklist, or a union or
intersection of them, any of them inverted, and its members can change at any time with no event on the token. So a
token can be the issuer's own, listed, minted and fairly priced, and still not transferable to a given wallet, or
through a given router or pool.

We read these rules from the chain every 5 minutes, at one block, and say them as facts with their time: on the passport
(`latest.transfers`: open, restricted, paused or unknown), in `simulate_buy` (before any quote), and on the token page.
Three rules hold:

- **It is not a verdict.** A B20 rule is the issuer's own decision about its own token. It is not evidence of a
  look-alike, and it never makes a record listed, not listed or held. "Listed" is decided only as described above.
- **Facts, not advice.** "Restricted" says that the chain refused a fixed address nobody controls, or a router or pool
  we name; it does not say "unsafe" or "avoid". Many issuers restrict transfers for legal reasons.
- **Unreadable is unknown, never open.** A failed read, a reading older than 15 minutes, an answer that does not
  decode, or a bound policy the registry does not hold is `unknown` with its reason. The registry answers an unknown
  policy as an empty set, so an unknown blocklist would say "allowed" to everyone: existence is read first.

The pause is said twice, as the chain says it and as the issuer's list says it, and a disagreement is written to our
journal; the chain is what a swap meets. When a token's rules change between two readings, the owner gets one alert
(sent by our health check, which holds the alert settings; the site itself holds none); it changes no verdict. A
reading is as old as the block it was read at, by the block's own time. Robinhood Chain tokens are not B20, and their pause stays what Robinhood's
list says.

<a id="on-chain-guard"></a>
## The on-chain guard (testnet only)

Everything above is checked by our service, off chain. PosGuard is the same identity question asked on chain, by a
contract, at the moment another contract calls it: it reads the issuer's own factory live, and our keys can only stop
buying for a while, never make a token pass. It is deployed on **Base Sepolia, a testnet only**, for public testing.
No outside audit has been done and none is promised. It protects nothing yet, its tokens are worthless test tokens, and
it pins testnet stand-ins where Coinbase's and Dinari's factories would be. The testnet contract is at
`0x07fEF10Bd1F4eEb26db3E55F37E5aE163Eed3EAC` on Base Sepolia, deployed on 26 December 2026 with the fixed
code. What it proves, what it does not, and every address are in
`docs/guard-registry.md` ("PosGuard on Base Sepolia (testnet)") in the public repository. It is not on any mainnet.

<a id="assumptions"></a>
## Assumptions

What every number on this site takes as given and does not check. If one of these is false, the numbers built on it
are wrong in the way the right-hand column says.

| Assumption | Where it is used | If it is false |
|---|---|---|
| **A dollar stablecoin is worth $1.** Each chain's dollar stablecoins, matched by address (every passport lists them in `sources.pools_counted.paired_with_addresses`) | a pool's price against a stablecoin; the dollar side of its depth; `simulate_buy`'s amount in (`stable_assumed_usd: 1`) | a stablecoin off its peg shows up as a premium of the stock token, and as depth that is not there |
| **WETH is priced from one pool**: the chain's deepest WETH/stablecoin Uniswap v3 pool, read in the same call at the same block | every price and depth against WETH | a push of that one pool for one block moves every WETH-paired price of that reading |
| **A pool's price is its mid**, without its fee: `slot0`, a reserves ratio, or a Metric pool's middle of sell and buy | `premium`, `dex_price_usd` | none for the mid itself; a trade pays the fee and its impact on top, which is what `simulate_buy`'s effective premium shows |
| **Coinbase's reference is a NAV, total return**, at its own update time, in token units (no multiplier applied) | `premium` on Base | it is not the share's last trade: dividends and corporate actions are in it, and it moves in steps |
| **Robinhood's reference is the mid of its token bid and ask**, dated from when we first saw the mid change | `premium` and `reference.age_s` on Robinhood Chain | the mid changed somewhere between two of our readings, so its age can be short by up to one recorder interval |
| **Our host's clock is right to within seconds.** The system's time service sets it; we publish no measure of it | every `age_s`, `observed_at`, the 15-minute and 2-hour rules | an age compares the issuer's clock or a block's time with ours: a skew between them is read as age |
| **The NYSE calendar table is right**, through 2027 | `market_session`, the held-reference notes | a day past the table is `unknown`, never `regular` |
| **The issuer's API is the issuer's word** | the list, the reference, the pause, the multiplier | nothing here can check it against the issuer's books: `reference_evidence: "issuer_api_not_reproducible"` |

<a id="glossary"></a>
## Glossary

| Term | What it is |
|---|---|
| `premium` | `pool_price / reference_price - 1`, the deepest eligible pool's price over the issuer's reference, as a fraction |
| pool price from `slot0` | token1 per token0 `= (sqrtPriceX96 / 2^96)^2 × 10^(decimals0 - decimals1)`, inverted when the stock token is token1; in dollars through the other side (a stablecoin at $1, WETH through its pool) |
| depth, `liquidity_usd` | the pool's two balances in dollars: the stock token at the **issuer's reference**, never at the pool's own price, plus the stablecoin at $1 or WETH at its pool's price. With no reference, the dollar side only (`basis` says which) |
| eligible pool | paired with a stablecoin or WETH by address, at least $10,000 deep, with a usable price for the token |
| reference mid | `(tokenBid + tokenAsk) / 2` (Robinhood) |
| spread | `(ask - bid) / mid`; above `0.01`, or crossed, the premium is refused (`reference_spread_wide`) |
| `reference.age_s` | `now - the reference's time`: Coinbase's `nav_price_updated_at`; for Robinhood, when the mid last changed |
| `premium_at_reference_time` | the premium of the first priced reading at or after the reference last moved, within 1,800 s of it |
| effective price | `dollars in / tokens out` of one quote: fee and impact included |
| `effective_premium` | `effective_price / reference_price - 1` |
| `price_impact` | `effective_price / pool mid read with the quote - 1` |
| `drop` | depth `<= 0.5 ×` the highest reading of the hour before on the same basis, in every reading for 2 hours (6 for a pool that came back from a fall in the last 7 days) |
| `drained` | depth under $10,000, in every reading for 2 hours (6 likewise) |
| `addresses_sha256` | `SHA-256` of the list's addresses, lowercase, sorted bytewise, each followed by `\n` |
| `registry_hash` | `sha256:` + `SHA-256` of the JSON of the canonical list (address, symbol, name, ISIN, multiplier, pending multiplier, supply, pause), sorted by address |
| manifest hash | `SHA-256` of the manifest file's bytes; each manifest names the one before it by the same hash |
| decision | `deny` if any enforced rule is `false`; else `unknown` if any is not `true`; else `allow` |
| `allow_basis` | on an allow, `checked` when every enforced rule held on a fact read, `partly_unverified` when one held with nothing to read ([the exception](#evidence-exception)) |

<a id="reproduce"></a>
## How to reproduce an answer

Step by step, what you can repeat without us, what needs more than a public node, and what cannot be repeated at all.

**A verdict (`/verify`, `verify_stock_tokens`, a passport's `issuer`).**

1. Run `list_proof.reproduce`. It reads the issuer's API, not ours, and prints `addresses_sha256`. Equal: the verdict
   was decided against the issuer's list as it is now. Different: the issuer's list has changed since `read_at`.
2. Fetch `list_proof.addresses_url` and look for the address. That copy is ours, and it hashes to `addresses_sha256`;
   once the issuer's list has changed, nobody can fetch the old one from the issuer.
3. Open the factory's event named in `issuer_factory` (`tx`, `log_index`) on any explorer of the chain.
4. Cannot be repeated: the rest of the issuer's record (symbol, name, multiplier, pause) as it was served, which
   `registry_hash` names; a factory's `created: false` without scanning its logs yourself; anything about Ondo's list; Dinari's whole set (one token: `isTokenDShare`).

**A price (`latest.price_evidence` in a passport).**

1. With `evidence: "onchain"`, run `reproduce` (`cast call --block … <calldata>`) against a node. The output is
   `return_data`, byte for byte.
2. On Base a public RPC answers at old blocks. On Robinhood Chain the public RPC keeps state for minutes:
   `reproduce_needs: "archive_rpc"` says you need a node that keeps old state.
3. Decode `return_data` with the row's `decoder` and `decimals`: the pool's price, and WETH's when the pool is against
   WETH.
4. Divide by the reference and subtract one: the premium. The arithmetic is yours; the reference is our record of the
   issuer's answer and cannot be asked for again (`reference_evidence: "issuer_api_not_reproducible"`).
5. Cannot be repeated: a price with `evidence: "none"` (an aggregator's answer alone).

**A purchase check (`simulate_buy`, `check_before_buy`).**

1. The verdict inside it: as above, from its `list_proof`.
2. The quote: `quote.source` and `quote.quoted_at`, and `quote.block` where the quote was read from the chain. An
   aggregator's route and quote cannot be asked for again as they were; a quote lives seconds.
3. Each rule carries its `value`, `limit`, `evidence` and `basis`: the decision follows from them by the rule in the
   glossary, and you can recompute it from the answer alone.

**The past (`/anchors/`).** Recompute the manifest's SHA-256, then `ots verify` its proof; read the mirror
transactions on Base and Robinhood Chain. To check a day file against its manifest you need the file's bytes, which are
not published today ([what an anchor does not cover](#anchor-limits)).

**Never reproducible from outside:** that the server runs the public code; a flag made by a look-alike rule that is not published (none exists yet); the issuer's API answers beyond the address
set; an aggregator's prices and quotes.

<a id="changelog"></a>
## Version and changes

This page is versioned by date from 2026-12-07. A change to a rule that decides an answer gets a line here, on the day it
ships; earlier changes are listed as the page itself dated them.

| Version | What changed |
|---|---|
| 2026-12-28 | The pool sweep reads the newest pools of every pool contract first, then the older ones with the rest of each run (see above, What is read) |
| 2026-12-24 | Rule v5: a name and symbol that are one ordinary word equal to the ticker (`Root`/`ROOT`) are a borrowed ticker, not a look-alike, except on an address that starts like the issuer's own; `echo` joins the word list. Cases it no longer holds close as `rule_narrowed` |
| 2026-12-07 | The daily anchor also covers the pool life events and a snapshot of the look-alike list, and says what it does not cover. `check_before_buy` names an allow that rests on rules with nothing to read (`allow_basis`, `unverified_rules`), and a fall pool life is still holding is `unknown` (`pool_fall_pending`), not silence. The pool signals say the hold as it is. New: Assumptions, Glossary, How to reproduce an answer, and what `list_proof` lets you recompute |
| 2026-12-06 | Metric pools on Robinhood Chain are read from the chain, so the cross-check against an aggregator applies to them too |
| 2026-12-02 | A pool's rise must hold for 2 hours before `born` or `revived` (`pool-life-v4`) |
| 2026-12-01 | A pool's fall must hold for 2 hours (6 for a pool that blinks) before `drop` or `drained` |
| 2026-12-08 | `name_and_symbol`: a token whose name and symbol are both the listed stock's ticker or company name is an impostor; the pool sweep reads pool-creation events on Robinhood Chain, from the chain's first block, one pool contract after another |
| 2026-11-26 | A one-word `registry_name` counts only when the symbol backs it |
| 2026-11-12 | The chain wins over aggregators for a pool both see; `price_evidence`; `registry_name` added |
| 2026-11-09 | Pools count only against a stablecoin or WETH matched by address; that day's memecoin-priced rows quarantined |

## Questions the home page used to answer

The home page keeps three questions (safe to buy, safe to connect, paid); these are the others it answered until
23 December 2026.

**A token is not on the list. Is it fake?** Not necessarily. Not listed only means the token is not on the issuer lists
we read for that chain, and every answer names the lists it read. A token from another issuer is not covered, and an
unrelated coin that shares a ticker is not covered either. We call it an impostor only when it copies a listed token's
distinctive symbol or an issuer's naming style. The cases we flag, and how, are on
[Impostors](https://proofofstock.com/impostors).

**Where does the data come from?** From each issuer's own public list of its tokens and its price, and from public DEX
pool data. Every answer names its source and time, so you can check it there. Proof of Stock is independent: no issuer
has reviewed or endorsed this site.

**How old can an answer be, and what if a source is down?** Issuer lists are reread every 5 minutes and pool prices
recorded every 15; past 30 minutes it is marked stale. The issuer's own price can be hours old while the market is
closed, and that age is shown too. If a list cannot be read for more than 15 minutes, every answer says it cannot
verify: never "not listed", and never "listed" from an old copy.

**Has anyone audited it? Why trust it?** No independent audit has been published, and we do not claim one. What there is
instead: a verdict can be checked without trusting us (the issuer's list by its hash, the past in Bitcoin, a price on
chain at its block), and every day a public exam asks the site about every token whose right answer comes from the
issuers themselves and publishes each wrong answer in the exam branch of our public repository, with the hash of the
question set so anyone can rerun it. How to check us is in [Check us](../how-to/check-us.md). From 8 December 2026 money
rewards for reports are paused while the product changes fast; reports are still welcome, answered, and credited
publicly with the reporter's consent (terms in SECURITY.md).

**Can I check an answer myself, months later?** Yes, and without trusting us. Every answer names the issuer list it was
decided against by the hash of its sorted addresses, and that list stays served by its hash after the issuer has changed
it. Ask for `receipt=1` and keep what comes back: [Keep a receipt](../how-to/keep-a-receipt.md).

## Known limitations

- **Robinhood Chain's factory check rests on one RPC operator** (`issuer_factory.rpc_sources: 1`, with its
  `known_limit`): on Base a second operator confirms each creation by its receipt; on Robinhood Chain none is known.
- **Recorded, not live.** Readings are taken every 15 minutes. `latest` is the last recorded reading, and the site
  rereads the files every 5 minutes, so it can be up to about 20 minutes old in normal operation. `latest.age_s` says
  how old it is. Over 30 minutes the passport adds `reading_stale`, and the overview stops ranking the token.
- **A stale NAV against a fresh pool price.** `premium` mixes two moments whenever the reference is old. Read
  `reference.age_s` first. `premium_at_reference_time` is the answer when you need one moment.
- **A Robinhood reference seen for the first time** is dated from the quote's own time, because the recorder has no
  earlier mid to compare with. The age is then an underestimate until the mid next changes. This also happens if the
  recorder's `reference-since.json` is lost. A Robinhood token with no reading of ours at all has
  `reference.age_s: null`: its only time is when Robinhood's server answered, which says nothing about when the mid moved.
- **Two chains, two issuers.** Base is checked against Coinbase's registry and Robinhood Chain against Robinhood's.
  A genuine tokenized stock of another issuer shows as "not in the registry". That is a statement about these two
  lists, not about the token.
- **Impostor coverage is limited to tokens our dataset has seen, plus what a symbol search finds.** The list is built
  from the names our own collector recorded, and every hour from a search of DexScreener (every issuer symbol) and,
  every 6 hours, GeckoTerminal (a few symbols a run, in rotation) for tokens sold under an issuer's symbol. A token found by search is
  judged only on the symbol and name its contract returns on chain, never on the provider's text. A token that neither
  the collector saw nor a search returns has no name here, so the passport cannot say what it resembles.
- **The Base tail-6 look-alike rule is unmeasured.** On Base every Coinbase address starts the same way, so the
  look-alike rule there compares only the last 6 hex characters. Chance matches are expected. The signal is internal
  and stays unpublished until its precision is measured.
- **Delisting is tracked per process.** `delisted_at` is set only for addresses that left the registry since the site
  last started.
- **An outside token's name is its creator's text.** It is compared after normalization (NFKC, invisible characters
  removed), so those are not a way past the comparison; look-alike letters from another alphabet still are. It is
  published as a short one-line label and never put into a sentence the service says.
- **Rate limits.** Per client address (an IPv6 client is keyed by its /56), 60 units in any 60 seconds, shared by `/api/*`,
  `/verify` and `/mcp`. A passport costs 3 units, and a `verify_stock_tokens` call of n addresses ⌈n/10⌉ units. Over the limit the answer is
  429 with `Retry-After: 60`. The proxy in front also caps bursts. `/badge.svg` is not limited per client, because
  image proxies fetch it from few addresses.
- **No SLA.** The site runs on one host. There is no uptime or freshness guarantee. Every answer carries its time, so
  you can tell when it is old.

[Not investment advice](../legal.md)
