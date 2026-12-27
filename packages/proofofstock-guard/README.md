# @proofofstock/guard

[![npm version](https://img.shields.io/npm/v/@proofofstock/guard)](https://www.npmjs.com/package/@proofofstock/guard)
[![npm provenance](https://img.shields.io/badge/npm-provenance-blue?logo=npm)](https://www.npmjs.com/package/@proofofstock/guard#provenance)

A pre-trade check for agents that buy tokenized stocks on **Base** (Coinbase's tokens) and **Robinhood Chain**
(Robinhood's). Before a swap, the guard asks one question: is this exact contract on the issuer's own registry? The
answer comes from [proofofstock.com](https://proofofstock.com).

- **Never trades.** The guard reads public endpoints (and, on Base, the chain) and returns a decision.
- **Fails closed.** If the registry cannot be read, it does not allow the buy, unless you set `failOpen`. A `200` that
  carries no JSON verdict (a captive portal's or a proxy's page, a body cut short, an empty one, a content-type that is
  not JSON) counts as not read (0.7.2, `reason_code: no_verdict`).
- **No evidence, no buy.** A listed answer must carry the issuer list it was decided against (`list_proof`), not stale
  and read within `maxRegistryAgeS` (900 s).
- **It does not take our word for it (0.3.0).** A listed answer is believed only if, on Base, the address has the
  form of every Coinbase stock token (`0xb2` and twenty zero hex digits, pinned in the package), and, by default, the
  issuer's own list, read by the guard itself, has the address. The issuer is chosen by the chain, never by the answer.
  So a proofofstock.com that was broken into could still refuse a buy, but could not make one. In a browser the
  issuers' APIs cannot be read (no CORS), so `crossCheck` defaults to off there and the prefix check stands alone.
  Two limits, said plainly:
  - **The prefix is pinned.** If Coinbase ever creates stock tokens at a new kind of address, this version answers
    `unknown` for them (a refusal, never a crash) until a new version updates the pin.
  - **Only 0.3.0 and later check this.** Agents on 0.2.x still take a listed answer as it comes; update to get it.
  - **`failOpen` covers an outage, not a contradiction (0.3.1).** Since 0.6.9 an issuer that cannot be read is not let through with `failOpen` either (below); an issuer's list that was read and does not have the address never is, and neither is a `503` from proofofstock.com saying the chain contradicts the issuer's list for the address (`factory_conflict`, `issuer_prefix_mismatch`).
  - **A new listing in its hold is never bought either (0.6.9).** proofofstock.com gives no verdict for an address new on the issuer's list, and the guard answers `unknown` for it, whatever `failOpen` says. The numbers are published so an agent knows why a fresh listing is `unknown`:
    - **N = 6 hours** (`newly_listed`): every address new on an issuer's list waits 6 hours.
    - **K = 50 for Coinbase, 20 for Robinhood, Ondo and Dinari** (`listing_burst`): a read that adds more new addresses than K at once gets the longer hold, **24 hours**, for all of them.
    - **The chain check** (`chain_unconfirmed`): a new Coinbase or Robinhood address must also be shown created by the issuer's own factory, in a transaction from the issuer's own deployer, by nodes of two different operators.
    A new real listing becomes buyable after the hold, by itself; nobody releases one by hand.
    - **A hold this guard has no name for** (a reason added on the server later) is refused too: every hold answer carries `held: true`, and the guard refuses it with `reason_code: listing_held`, whatever `failOpen` says.
    - **A listing the chain contradicts** (nodes of two operators show its creation was not the issuer's) is answered `factory_conflict`, which every guard since 0.3.1 refuses.
    - **Upgrade:** guards below 0.6.9 do not know the new hold reasons and may fail open on them: upgrade.
  - **An unreadable or throttled issuer source is `unknown`, never a buy (0.6.9).** When the issuer's own list could not be read, by the server (no list at all, `list_proof.stale`, or read too long ago) or by the guard itself (an error, a 429), the decision is `unknown` and `allow: false`, whatever `failOpen` says. `failOpen` covers only an outage of proofofstock.com itself. The answer says which, in `source_down` and at the end of `reason`:

    | `source_down` | the issuer's source |
    |---|---|
    | `registry_unavailable` | the server holds no issuer list read lately, so it gave no answer at all (a `503` with this reason) |
    | `no_list_proof` | the server's answer carries no proof it read the issuer's list |
    | `stale` | the server could not read the list lately (`list_proof.stale`) |
    | `too_old` | the list was read longer ago than `maxRegistryAgeS` |
    | `unknown_age` | when the list was read cannot be told (no age, a `read_at` that does not parse) |
    | `cross_check_throttled` | the guard's own read of the issuer's list was answered 429 |
    | `cross_check_unavailable` | the guard's own read failed otherwise (an error, a timeout, an unreadable list) |
    | `cross_check_no_recipe` | the guard has no way to read that issuer's list |

  - **A failed read of the issuer's list is kept for 15 seconds**, so a batch asks once. Coinbase's list is followed page by page, up to 5 pages.
- **Asks proofofstock.com by default (0.4.0).** The site moved to its canonical host. Versions 0.3.x and earlier ask
  `https://proofofstock.xyz/verify`, which keeps answering directly, with no redirect, forever, so they keep working
  unchanged. Pass `endpoint` to pin either host.
- **Another issuer's listing is not a buy (0.4.1).** On Robinhood Chain the server also answers tokens on Ondo's own
  list as listed, by Ondo. The guard vouches only for the chain's own issuer (Coinbase on Base, Robinhood on Robinhood
  Chain): a listed answer whose `issuer` is anything else, or names none, is `unknown` and never bought, `failOpen`
  or not. In `beforeBuyMany` each result keeps its own `list_proof`; 0.4.0 put the batch's proof on every result, so an
  Ondo token in a batch read as Robinhood's in a browser, where the issuer's list is not read.
- **The issuer's word over the site's, for the stock and for the look-alike (0.4.2).** The guard keeps the symbol the
  issuer's own list gives each address. A listed answer whose symbol is not the issuer's is `unknown` and never bought,
  `failOpen` or not, so a site that was broken into cannot sell one listed stock as another. This holds where the guard reads the issuer's list itself (`crossCheck`, on by default outside a browser). An issuer record with no ticker-shaped symbol is not bought either, and neither is a malformed answer (0.4.3). **What `failOpen: true` still allows:** an answer the guard could not check at all (proofofstock.com unreachable, answering 5xx or a `200` with no JSON verdict in it, the issuer's list unreadable, or a `list_proof` missing, stale or too old) is bought on the site's word, its symbol included. That is what failing open means; leave it off when that word is not enough. It never covers, on Base, an address without the issuer's address form (`0xb200000000000000000000…`), nor a check refused for the rate limit (`429`): the first is no issuer token whatever the outage, the second is the server answering (0.6.3). A look-alike answer about
  an address the issuer's own list has is `unknown`, not `impostor`. `use_instead` is only a well-formed address of the
  issuer's form that is on the issuer's list as the guard read it, under the symbol of the stock imitated (and of the
  stock asked for, when `claimedSymbol` is given); otherwise it is `null`. A reason repeats only a ticker-shaped symbol, a checked address and a reason code, never other text of the answer.
- **On Base it reads the chain itself (0.5.0).** Before a listed token is allowed, the guard reads, from a Base node
  (`rpcUrl`, default `https://mainnet.base.org`) at the latest block: the token's own `isPaused(feature)` for every
  feature of B20's `PausableFeature` (TRANSFER 0, MINT 1, BURN 2, SEIZE 3), and Chainlink's Base L2 sequencer uptime
  feed (`0xbcf85224fc0756b9fa45aa7892530b47e10b6433`).
  - **A pause is `paused`, whatever `failOpen` says.** TRANSFER, MINT or BURN paused on chain is the issuer's own word
    that the token cannot be bought or redeemed now. SEIZE alone does not refuse (it is the issuer's enforcement tool);
    it is shown in `onchain.paused`.
  - **A pause not read is not "not paused".** A call that reverts, answers anything but 0 or 1, or does not come back
    is `unknown`, and `failOpen` decides it, like any other outage (when the sequencer is up).
  - **No buy while the sequencer is not known to be up, whatever `failOpen` says.** Down, back up less than an hour
    ago, a status not read or not complete, a latest block more than 120 s old (or more than 120 s ahead of your
    clock), a node that is not Base (chain id `0x2105`), or a Base node that could not be read at all: `unknown` with
    `allow: false` and the reason. That is no current price, not a check that could not be made.
  - Every allowed decision on Base carries `onchain`: the block, its age, each pause, the sequencer's state. Set
    `chainCheck: false` to skip the read (the decision is then the registry's alone).
- **On Robinhood Chain it reads the issuer and the token (0.7.0).** Before a buy there is allowed, the guard reads,
  for that decision and never from a cache: Robinhood's own asset list (`https://api.robinhood.com/rhj/assets`: the
  asset's `status`, `currentMultiplier` and `pendingMultiplier`), its price list (`/rhj/prices`: `isTradingHalt` of the
  quote for this contract), and the token's own `paused()` from a Robinhood Chain node (`robinhoodRpcUrl`, default
  `https://rpc.mainnet.chain.robinhood.com`, chain id `0x1237`) at the latest block. Each list is read on its own, so
  one that fails never hides what the other said; decisions asked at the same time share one read in flight. Until
  0.6.8 it read none of it. In this order:
  - **What was read against the buy refuses, whatever `failOpen` says and whatever else could not be read.**
    `paused()` true (`paused`), any quote for the token saying halted (`halted`), a token Robinhood's asset list, read
    now, does not have (`not_on_issuer_list`: the issuer saying it is not theirs), any status but
    `ASSET_STATUS_ACTIVE` (`issuer_inactive`), or a pending multiplier that is not the current one
    (`multiplier_pending`, a corporate action due, as the server's `check_before_buy` reads it; Robinhood writes `""`
    for none). Action `do_not_buy`.
  - **Then, no buy while the head is not current, whatever `failOpen` says.** A node that could not be read, whose
    `eth_chainId` is not a hex number, or that is not Robinhood Chain (`chain_unreadable`), or a latest block more than
    120 s old or ahead of your clock (`head_stale`, `head_ahead`): `unknown` with `allow: false`. Robinhood Chain has no
    sequencer feed; its head is the yardstick. These come before anything below, so `failOpen` never buys on a head
    that is not current.
  - **Only then, what was not read is `unknown`, and `failOpen` decides.** A list that could not be read, is not the
    shape, is dated more than 300 s from your clock (`ROBINHOOD_LIST_MAX_AGE_S`: its HTTP `Date`, or the quote's
    `generatedAt`), or carries no time at all (none, or a `Date` that is not a date: a list that cannot be dated is no reading of now); a missing status; not exactly one quote saying not halted; a pending multiplier that is not a
    number: `issuer_status_unread`. A `paused()` that reverts or answers neither 0 nor 1: `pause_unread`.
  - Every allowed decision on Robinhood Chain carries `onchain` (the block, its age, `paused`) and `issuer`
    (`symbol`, `status`, `multiplier`, `pending`, `halted`, `on_asset_list`, `errors`).
  - **In a browser** Robinhood's lists send no CORS headers and cannot be read, so a Robinhood buy from a page is
    `unknown` (`issuer_status_unread`). Do not turn on `failOpen` for that: it would also let a registry outage and an
    unread `paused()` through. Check Robinhood buys from a page with the server's `check_before_buy` instead (or run
    the guard behind your own server).
- **Never throws on bad input.** `beforeBuy` answers `invalid_input` instead, `null` included (0.4.2).
- **"Not listed" is not "fake".** A token outside these two registries may be another issuer's genuine token. The guard
  refuses it because it cannot vouch for it, and says so in those words.

## Use

```js
import { createGuard } from '@proofofstock/guard'

const guard = createGuard()
const d = await guard.beforeBuy({ chain: 'base', tokenAddress: '0x35b76a8fbfbac68c449a4a4a8d1bcda0d486f703', claimedSymbol: 'SNDKc' })
if (!d.allow) {
  console.log(d.reason)              // "0x35b76a8fbfbac68c449a4a4a8d1bcda0d486f703 is not on the issuer registry; it imitates the issuer-listed SNDKc.
                                     //  The issuer-listed contract is 0xb200000000000000000000397293cb8cda9a10c5."
  if (d.use_instead) { /* check and use d.use_instead */ }
}
```

`decision` is one of:

| `decision` | `allow` | Meaning |
|---|---|---|
| `listed` | true | on the issuer's registry |
| `impostor` | false | copies a listed symbol or the issuer's naming; `use_instead` is the listed contract when known |
| `not_listed` | false | not on the registry, and no mimicry seen |
| `wrong_stock` | false | issuer-listed, but a different stock from `claimedSymbol` |
| `paused` | false | issuer-listed on Base, but the issuer has paused TRANSFER, MINT or BURN on chain; `failOpen` does not change it |
| `unknown` | `failOpen` | could not check: the service is down, a `200` carries no JSON verdict (`no_verdict`, 0.7.2), the answer carries no `list_proof`, or on Base a pause that could not be read. Never bought, `failOpen` or not (`allow: false`): the issuer's list stale, too old, unreadable or throttled (0.6.9), a new listing in its hold (0.6.9), a malformed answer (JSON without a true-or-false `listed`, or about another address or chain than the one asked), a contradiction from the chain or the issuer's own list, an issuer record with no ticker, and on Base a sequencer not known to be up (down, back less than an hour, unread, a stale block, a node that could not be read or is not Base) |
| `invalid_input` | false | the chain or the address is not one the guard can check |

## Install

Node 20.19 or newer (ESM; `require()` works too), no dependencies.

```sh
npm install @proofofstock/guard
```

```js
const { createGuard } = require('@proofofstock/guard') // CommonJS works as well
```

Types ship with the package (`index.d.ts`).

### Doctor (0.6.7)

In the framework examples, `journal` belongs to the guarded buy action. The advisory check keeps no journal;
`onDecision` still receives both actions' decisions. The journal records guard decisions, not swap receipts.

```sh
npx @proofofstock/guard doctor                        # add --policy ./policy.json to read your spending policy too
```

It prints one plain line per check:

- the guard installed and npm's latest; a failed npm read is only said;
- whether `proofofstock.com/api/status` answers, and in how many ms;
- how old each issuer list is there (Base, Robinhood Chain); past 15 minutes no verdict is given for that chain;
- with `--policy`: the policy as the guard reads it, summed up.

Exit 0 when every check passed, 1 when one failed. It only reads: no writes, no keys, no wallet, and nothing an answer
says is printed beyond numbers and short codes.

## Several tokens at once

```js
const ds = await guard.beforeBuyMany('base', [{ tokenAddress: '0x…', claimedSymbol: 'NVDA' }, { tokenAddress: '0x…' }])
// one decision per token, in order; asked 50 at a time (GET /verify?addresses=)
```

## A spending policy (0.6.0)

```js
const guard = createGuard({
  policy: { maxPerBuyUsd: 25, maxPerDayUsd: 100, allowTickers: ['NVDA', 'AAPL'], denyTickers: ['TSLA'], approveAboveUsd: 20 },
  approve: async ({ symbol, usd }) => askTheUser(`Buy $${usd} of ${symbol}?`), // true only once a human said yes
})
const d = await guard.beforeBuy({ chain: 'base', tokenAddress: '0x…', claimedSymbol: 'NVDA', usd: 30 })
// d.decision === 'policy', d.policy_rule === 'max_per_buy'
guard.recordBuy({ usd: 15 }) // once a buy went through: counted for 24 hours (or pass spentLast24hUsd from your own record)
```

With a policy, every `beforeBuy` needs `usd`, and a buy outside the policy is refused with `decision: 'policy'` and a
named `policy_rule`: `no_amount`, `max_per_buy`, `max_per_day` (a rolling 24 hours), `ticker_denied`,
`ticker_not_allowed` (held to the stock you claimed before the registry is asked, and to the stock the registry names
after), or `needs_approval`. A policy with a key the guard does not know (`maxPerDayUSD`) throws when the guard is made:
a typo never switches a limit off.

- **A buy above `approveAboveUsd`** is asked of your `approve` function, after the registry allowed it, and goes
  through only if it returns `true`. Without `approve` it is refused. There is no per-call flag that approves: an agent
  that could pass one could approve itself. Wire `approve` to a channel the agent does not control (a wallet
  signature, a button the user presses).
- **It is a local layer, never the cap.** The guard holds no funds and cannot stop a swap it is not asked about. The
  most an agent can spend is what its wallet or an on-chain limit lets it (a spend permission, an allowance); the policy
  only refuses buys inside that. Whoever can change your code or its configuration can change the policy.
- **An allowed buy holds its dollars at once.** With a policy, a `beforeBuy` that allows a buy counts its `usd` into
  the day before anything is awaited, so calls in flight together never share the same room (three buys of $60 asked
  in parallel under $100 a day: one is allowed). The decision carries `hold_id`: `recordBuy({ usd, hold })` turns the
  hold into the record (a `recordBuy({ usd })` without it takes the oldest hold of the same dollars), and
  `releaseBuy(decision)` gives the dollars back when the buy will not be made. **An allow counts against the day
  unless it is released (0.6.3).** A hold nobody settles lasts `POLICY_HOLD_MS`, which is the whole day (24 hours),
  counted from the allow: a buy that went through and was never recorded is still counted, so forgetting `recordBuy`
  over-restricts and never under-restricts. Call `releaseBuy` for every allow you do not act on. A hold that ran out
  before the allow (an approval that took longer) is taken again only if the day still has room; otherwise the buy is
  refused, `max_per_day`. With `hold`, `recordBuy` touches that hold only, even one that has already ended, and counts
  the larger of `usd` and the dollars held. `at` is in milliseconds (`Date.now()`), and a time earlier than now is
  counted as now.
- **A gap limit, `maxGapPct` (0.6.4, off by default).** In percent: `maxGapPct: 3` refuses a buy whose on-chain
  price is more than 3% above or below the issuer's reference, `policy_rule: 'max_gap'`, `gap_reason: 'over_limit'`.
  The gap is the passport's `latest.premium` (the deepest pool's mid price over the issuer's reference, recorded every
  15 minutes), read with one more request per buy (`/api/passport`). It fails closed, whatever `failOpen` says, and
  says why in `gap_reason`: `gap_unknown` (the passport could not be read, or measures no premium: `premium_refused`),
  `gap_stale` (the newest reading is older than `GAP_READING_MAX_AGE_S`, 30 minutes, or the issuer's reference is held),
  and `reference_frozen` (outside the regular US session the issuer's price is the last close while the pools trade
  on: the gap then measures the market moving, not the token; `gap.reference_frozen_since` says since when). An allow
  carries the `gap` it was held to. The gap is checked before `approve`, so nobody is asked about a buy it refuses,
  and read again after a yes: a human may answer after the reading is too old or after the close, and the allow goes
  out on the reading taken after the yes (a refusal then says it came after the approval).
  A passport costs 3 units of the rate limit (20 a minute), so a large `beforeBuyMany` with a gap limit can be
  refused as `gap_unknown` for the limit; such a refusal says so (`gap.rate_limited`: ask again in a minute), also when it is the read again after a yes. While a human decides, the buy already holds its dollars against the day (from the ask), so buys made meanwhile, and a second prompt open at once, count them, and a no gives them back. What a given size would pay over the reference is `simulate_buy`'s, not this.
- **One allow is one buy.** The guard never sees the swap: an allow used for several swaps is counted once. Ask
  `beforeBuy` for each swap.
- **The day is kept in memory, in one process.** `recordBuy` counts into this guard only: a restart forgets it, and two
  processes (or two guards) each have a day of their own. Keep the record yourself and pass `spentLast24hUsd` to
  `beforeBuy` (and `beforeBuyMany`) whenever more than one process buys, or one may restart.
- **How case is read (0.6.6).** A list entry is kept in upper case, except one written exactly as a ticker plus a
  lower-case c (`NVDAc`), which is that ticker (NVDA): case decides, and an upper-case C is never stripped, so `nvdac`
  and `NVDAC` are the ticker NVDAC and `BAC` is Bank of America. An entry matches the stock a token is
  (`underlyingOf`): the answer's `underlying_symbol` when it gives one; else, from an issuer that writes the c suffix
  (`SUFFIX_C_ISSUERS`: Coinbase), its symbol without a lower-case c after an upper-case ticker (`NVDAc` is NVDA,
  `BAc` is BA); else the symbol in upper case (`BAC` is BAC from anyone, `NVDAC` is NVDAC). So `denyTickers: ['BA']`
  never denies BAC, `['BAC']` never denies Coinbase's `BAc`, and `['NVDA']` denies Coinbase's `NVDAc` and Robinhood's
  `NVDA`. Both lists read the same way, with one exception that fails closed: a deny also covers a symbol written as
  an upper-case ticker plus a lower-case c from any issuer, named or not (no listed ticker is written that way), as
  the ticker without the c, so `['NVDA']` denies Robinhood's `NVDAc` too, unless the answer names the underlying. An
  allow list is never widened that way, and an upper-case C is never stripped anywhere.
- **Two allow lists with nothing in common allow nothing.** `tighterPolicy` then returns an empty `allowTickers`, and
  `createGuard` refuses that policy at setup: a guard that could allow nothing is a configuration mistake to fix, not
  one to run.
- `beforeBuyMany` holds the day to the whole list, in order. `normalizePolicy`, `tighterPolicy` (the stricter of two:
  a second policy only ever tightens), `policyCheck` and `needsApproval` are exported for your own code.

## Options

| Option | Default | |
|---|---|---|
| `endpoint` | `https://proofofstock.com` | since 0.4.0; 0.3.x and earlier ask `https://proofofstock.xyz`, which keeps answering `/verify` directly, forever |
| `timeoutMs` | `8000` | per request; a network error or a 503 is asked once more, a 429 never |
| `failOpen` | `false` | allow the buy when proofofstock.com itself cannot be reached, or answers `200` with no JSON verdict in it (`no_verdict`, 0.7.2); never when the issuer's own list cannot be read (0.6.9). In full: [below](#failopen) |
| `maxRegistryAgeS` | `900` | a listed answer from a list read longer ago is `unknown` |
| `crossCheck` | `true` (`false` in a browser) | also read the issuer's own list, once a minute at most, and require the address on it |
| `policy` | none | a spending policy (above); every `beforeBuy` then needs `usd` |
| `approve` | none | with a policy's `approveAboveUsd`: `async (buy) => true` only once a human said yes |
| `chainCheck` | `true` | read the chain before allowing a buy: on Base the token's pause and the sequencer; on Robinhood Chain (0.7.0) the token's `paused()`, the head's age, and Robinhood's status, pending multiplier and halt |
| `rpcUrl` | `https://mainnet.base.org` | the Base node the chain is read from (it answers CORS and batches) |
| `robinhoodRpcUrl` | `https://rpc.mainnet.chain.robinhood.com` | the Robinhood Chain node `paused()` is read from (0.7.0) |
| `journal` | `{}` (a ring of 1000 in memory) | the decision journal (below): `{ size, path, maxBytes, keep }`, or `false` for no ring |
| `onDecision` | none | called with each journal record; what it throws never changes a decision |

### `failOpen`

**What it does.** A decision the guard could not make is `unknown`, and by default (`failOpen: false`) `unknown` is
never a buy: `allow: false`. With `failOpen: true`, some of those `unknown` decisions come back with `allow: true`.
The decision stays `unknown`, the reason says it was allowed because failOpen is set, and the journal record carries
`fail_open: true`. It is set once, in `createGuard`, never per call, and applies to `beforeBuy` and `beforeBuyMany` alike.

**Where it lets a buy through.** Only where a check could not run:

- proofofstock.com could not be reached, or answered with an outage (`reason_code: registry_unavailable`, without
  `source_down`): a network error or a timeout (`timeoutMs`) before the answer arrives, or a `503` that is not a hold
  or a contradiction (these two are asked once more); any other status except `429`;
- proofofstock.com answered `200` with no verdict in it (`reason_code: no_verdict`, 0.7.2): a content-type that is
  missing or not JSON (an HTML page such as a captive portal or a proxy's error page), a body that cannot be read as
  JSON (empty, over the size limit, cut off by the timeout), or JSON `null`. The reason says no verdict was read. A
  `200` JSON answer of the wrong shape (`malformed`: JSON `false`, `0`, `""`, an object without a true-or-false
  `listed`, an answer about another address or chain) is never allowed;
- on Base, with `chainCheck`, a TRANSFER, MINT or BURN pause that did not answer true or false while the sequencer is
  up and the head current (`pause_unread`);
- on Robinhood Chain, with `chainCheck`, Robinhood's asset or price list that could not be read, is too old or did not
  say the status, the halt or the pending multiplier (`issuer_status_unread`), or a `paused()` that answered neither 0
  nor 1 (`pause_unread`).

**Where it never does.** A contradiction or a refusal is an answer, not an outage, and stays `allow: false`: a `429`
(`rate_limited`), a `200` JSON answer of the wrong shape (`malformed`), a new listing in its hold, the chain contradicting the issuer's list, an issuer
list nobody could read (`source_down`, since 0.6.9), an issuer list read just now that does not have the address, a
Base address without the issuer's form, a token another issuer lists, a delisting. Nor does it override what the chain
or the issuer said against the buy: a pause read true, a halt, an asset that is not active, a pending multiplier, a
chain that could not be read, a sequencer that is not up, a head that is not current. A buy it lets through is still held to the chain (`chainCheck`)
and to the spending policy: the stock lists, the gap and the human's approval.

**When to set it.** When a missed buy costs you more than a wrong one, and the agent cannot wait for proofofstock.com
to come back: for example small, regular buys of addresses your own code pinned in advance. Leave it off for anything
else, and in a browser above all: there Robinhood's lists cannot be read at all, so every Robinhood buy would go
through on `failOpen` with its halt and status unread.

**The risk.** On Base, during an outage the guard has not seen the issuer's list for that address. It then rests on the
address form and the chain's pause and sequencer only: it does not confirm the token is listed, or which stock it is
(`claimedSymbol` is not checked, `use_instead` is never offered). Anyone who can make proofofstock.com unreachable
from your agent (a network filter, a DNS block) turns a `failOpen` guard into a weaker one. Read `fail_open` in the
journal and count those buys.

## The decision journal (0.6.6)

```js
const guard = createGuard({ policy, approve, journal: { path: './guard-decisions.jsonl' }, onDecision: (r) => metrics.count(r.code) })
await guard.beforeBuy({ chain: 'base', tokenAddress: '0x…', claimedSymbol: 'NVDA', usd: 30 })
guard.journal() // [{ at, kind, chain, token, symbol, usd, allow, decision, code, action, policy_rule, gap_reason, fail_open, hold_id, human }]
```

Every `beforeBuy` and `beforeBuyMany` outcome, allowed or refused, is one record (`beforeBuyMany`: one per token, in
order; a call that throws: `decision: 'error'`). `code` is the decision's `reason_code`, a stable word for why:
`listed`, `impostor`, `not_listed`, `wrong_stock`, `paused`, `invalid_input`, the policy's rule (`max_per_day`,
`max_gap`, `needs_approval`, …) or, for `unknown`, what could not be checked (`registry_unavailable`, `no_verdict`, `rate_limited`,
`identity_unreadable`, `list_too_old`, `sequencer_down`, …). The list is closed and exported, `REASON_CODES`, each
with what to do: `action` is `buy_ok`, `do_not_buy`, `ask_human` or `ask_again_later` (a check that could not run),
on every decision too (`actionOf(decision)`). The reason text may be reworded; the code is not. `fail_open` marks a buy allowed only because `failOpen` is set; `human` says whether a
person was asked and what they said (`yes`, `no`, `error` when `approve` threw, `unavailable` without `approve`).

- **In memory by default**, a ring of `size` records (1000): the oldest drop out. `guard.journal()` returns copies,
  oldest first. `journal: false` keeps none.
- **`path`** also appends each record as one JSON line to a local file (Node only), written in order, created
  readable by its owner only. Before it would pass `maxBytes` (5 MiB) it is rotated: `path.1` … `path.<keep>` (3),
  the oldest dropped. `await guard.journal.flush()` waits for what is queued. Each line also carries `seq`, its
  number, and `prev`, the sha256 of the line before it (across a rotation too; the genesis line, number 0, names none).
  `<path>.head` holds where the chain ends (the last line's hash and number), where it began (the genesis hash) and
  where the oldest line kept starts, moved only when retention drops a file and written as soon as the files are
  rotated, before the first line of the new file: see [Check a journal](#check-a-journal)
  and what that does not prove.
- **Nothing goes over the network**, and a record keeps the question and the codes only: no reason text, no answer
  body, no URL, no key. The guard is never given a wallet, so the journal never has one.
- **A journal that cannot be written never changes a decision**: neither a file that fails nor an `onDecision` that
  throws or rejects. Each failure is counted (`guard.journal.failures()`) and said on the console (the first, then
  every hundredth); the guard goes on.
- The use-instead check of the AgentKit action is a `beforeBuy` of its own, so it is in the journal too.

## Threat levels and known limits

Who the guard stands against, level by level, what it holds at each, and, as plainly, what it does not. Every line
names the test that shows it (in `index.test.mjs` in the repository; search for the quoted name). Each release adds
its own line, `Known limits, guard x.y.z`, to the changelog, even when it is "none new": a release without one is
refused by the release tool.

- **L1, an outside caller** (whoever writes the input: a user, a prompt, another agent). A bad chain, address or
  amount is refused, never thrown on or guessed at (test: "a bad chain or address is a refusal (invalid_input), not a throw"); a
  symbol the caller claims is checked against the issuer, not believed (test: "a token copying a listed symbol is refused, and the listed contract is offered instead").
- **L2, a hostile token or its metadata** (a look-alike, a contract that names itself after a stock). Only the
  issuer's own list decides: an answer that names one stock for another's address is not believed (test: "an answer that names NVDA for the address the issuer lists as TSLA is not believed, whatever failOpen says"),
  a Base address without the issuer's form is not either (test: "...and failOpen does not let it through: the answer is contradicted, not missing"), and a pause
  read on chain refuses, `failOpen` or not (test: "a pause read true is told before a pause not read, and failOpen still refuses it").
- **L3, a compromised upstream** (our API, an RPC, an issuer's list). A listed answer without its list proof is
  refused (test: "a listed answer without list_proof is unknown and refused"); a malformed one is not bought even with `failOpen`
  (test: "a malformed listed answer is not bought with failOpen: the server answered, wrongly"), nor is one about another chain than the one asked (test: "an answer about another chain is malformed and not bought, even with failOpen");
  a verdict served under a content-type that is not JSON is not read (test: "a listed verdict served as text/plain is not read: refused without failOpen, coded no_verdict"); an RPC whose chain has stopped is not believed (test: "a latest block ten minutes old: unknown, the chain or the RPC has stopped; failOpen does not let it through");
  an answer that says listed and delisted is refused (test: "a listed answer delisted in the past is refused, code delisted, whatever failOpen says"); an answer too large is
  not read (test: "a declared Content-Length past the cap throws before anything is read").
- **L4, your own agent, with the same permissions as the code that calls the guard.** The guard holds the spending
  policy against an agent that only asks: buys asked at once share one day (test: "three buys of $60 asked in parallel under $100 a day: one is allowed, the others are max_per_day"),
  a buy above the threshold waits for a human (test: "above approveAboveUsd with no approve function: refused, needs_approval"), and policies only tighten when
  merged (test: "two policies merge to the stricter: smaller limits, fewer allowed, more denied, the lower threshold").

### What it does not protect against

- **A swap sent without the guard.** It reads and decides; it signs and sends nothing, and is not in the path of the
  swap. An agent that calls the router directly is never seen (test: "KNOWN LIMIT: the guard only reads (GETs to the API, eth_ reads to the RPC); it is not in the path of the swap, so a swap sent without beforeBuy is never seen").
- **An agent that can change the policy.** The policy is read once and kept, but code that can call `createGuard`,
  or write the policy file the buy skill reads, can make a guard with a looser one (test: "KNOWN LIMIT (L4): the policy is read once and kept, but code that can call createGuard can make a second guard with a looser one").
  Keep the policy where the agent cannot write it.
- **An agent that can write the journal.** The file is tamper-evident, not tamper-proof: each line names the sha256
  of the one before it and `<path>.head` where the chain starts and ends, so a changed, dropped or reordered line, a
  cut end, a start cut off or a rotated file removed is caught (test: "...a changed line is caught: the next one no longer names it";
  test: "...a start cut off, with no rotated file, is caught: exit 1, never a note"). But whoever can write the file can rewrite the whole chain and its head, and
  it still verifies (test: "KNOWN LIMIT (L4): whoever can write the file can rewrite the whole chain and its head, and it still verifies"). To prove more, copy the head where the agent cannot write.
- **`failOpen`.** With it set, a registry that cannot be read lets the buy through, marked (test: "...unless the caller chose failOpen, and then it says so"). It never
  overrides a contradiction, a pause, a stopped chain or the policy, but an outage it does. A `200` with no JSON verdict
  in it is an outage too (0.7.2): a captive portal, a proxy's page or a body cut short is refused without `failOpen` and
  let through with it, coded `no_verdict` and marked `fail_open` in the journal (test: "a captive portal page with failOpen is let through as an outage, coded no_verdict and said as no verdict read").
  Whoever stands between the agent and proofofstock.com can always make an outage, so with `failOpen` set they can make
  that buy go through; leave it off where that path is not trusted.
- **No halt and no pending multiplier on Base.** Coinbase publishes neither, and may change a Base token's multiplier
  with no notice, so read the multiplier yourself right before the swap. On Base the guard asks the issuer's
  list (`/verify`) and the chain's pause and sequencer, and its allow says nothing of a halt or a pending change of the
  share multiplier (test: "KNOWN LIMIT: on Base the guard reads no halt and no pending multiplier (Coinbase publishes neither): it allows a listed token without asking check_before_buy, and its decision names neither").
  On Robinhood Chain it reads both since 0.7.0 (test: "...the halt is read for each decision, never kept: a halt that starts between two buys refuses the second"). The server's
  `check_before_buy` is strict on Base by default since 15.12: no allow there unless the caller sends `strict: false`,
  the weaker check. An agent that needs those rules on Base calls `check_before_buy` before the swap as well.
- **A Robinhood list is believed as dated by Robinhood's own server.** The guard refuses a list dated more than 300 s
  from its clock, and one with no time at all (test: "Robinhood Chain: a list that carries no time at all is no reading of now: issuer_status_unread, never an allow without failOpen"),
  but the time it checks is the HTTP `Date` and each quote's `generatedAt`: a cache in the way that rewrites those
  with its own time serves an old list as a new one.
- **In a browser, our API is believed.** Without `crossCheck` (off in a browser, no CORS) the guard does not read
  the issuer's list itself, so a compromised API with a consistent answer and proof would be believed (test: "crossCheck is on by default outside a browser, off in one, a Web Worker or a Service Worker included (no CORS)").

### Check a journal

```sh
npx @proofofstock/guard verify-journal ./guard-decisions.jsonl
```

It says, in plain lines, whether the journal is well formed (every line JSON, every code one the guard gives), in
time order, and one chain across the files kept (`<path>.N` … `<path>.1`, then `<path>`) that starts and ends where
`<path>.head` says: a start cut off, a rotated file removed or emptied, or a cut end fails, while a file dropped by
retention, which the head records, does not. It exits 0 when it holds, 1 when it does not, 2 on a wrong call. It reads
only the journal's own files. The head is written whole or not at all (a temp file, flushed, renamed over it). If it is
lost or cannot be read while the journal has records, the guard never starts a new chain inside them: it rebuilds the
head from the files' first and last lines and marks it `rebuilt`, and `verify-journal` says "head rebuilt" in a note
(still exit 0 only when the chain holds). A head left behind by a stop between a line and its head is moved forward
over the lines that chain from it, and marked the same way; lines that do not chain from it are left for
`verify-journal` to fail. A journal whose ends cannot be read is then not written to; each write is a counted failure,
and decisions are unchanged.

The guard does this when it opens the journal (`createGuard`), not at the next decision, so the journal
verifies between `createGuard` and the first `beforeBuy`; a fresh journal is not touched until its first record.
Before the guard reopens it, `verify-journal` accepts a head that is behind when every line after the one it names
chains from it one by one, with a "head behind, rebuilt" note (exit 0); a line cut or forked after it still fails. A
head that says no line was written, over files that hold some, is never believed: it is rebuilt from the files, and the
next record is never a second record 0. A last line cut mid-write (no newline, not JSON: a stop during the append) is
set aside: its bytes go to `<path>.torn`, the file is cut back to its last whole line, and journaling goes on;
`verify-journal` fails such a line with `torn_end` until the guard has set it aside, then says so in a note. The guard
sets a line aside only once the file is shown to be its own journal: a head in the guard's form, and at least one whole
line, every whole line kept being one chain from where the head says it starts to exactly the line it names. A torn line
that fails this is never cut and never given a newline. That covers a torn line under a head that names the torn record
or a later one (a cut, a `.jsonl` restored without its `.head`, a journal cut inside its only line), and a file that
is not a journal. Every write is then refused (a counted failure, decisions unchanged), across restarts, until someone
looks. One case is recovered instead: the very first record cut mid-write (a stop or a full disk during the first
append), when the fragment is all the journal holds, no head says a line was written (none, or `last: null`), and it
reads as the start of a record the guard writes (`{"at":"`). Nothing was chained yet, so it goes to `<path>.torn` and
the journal starts at record 0. The same holds for the first line after retention dropped every kept file (`keep: 0`):
the head written on rotating says the oldest kept starts right after its last line, so the fragment is set aside and
the chain goes on from that line; and with an empty journal under such a head, `verify-journal` says ok ("retention
dropped them all"). A line torn by the guard's own append, after a rotation or not, is set aside at the guard's next
record, not only at the next start. The guard does not otherwise check that `journal.path` is a journal: point it at a file
the guard alone writes. A line dated before the one above it by at most 5 minutes (`JOURNAL_CLOCK_STEP_MS`, a clock stepped back) is a
`warning:` line, not a failure; further back it is `out_of_order`.

Every `FAIL` line ends with its reason code in brackets, from a closed list (`JOURNAL_FAILURE_CODES`); every one exits 1.
`verifyJournal(path)` in `cli.mjs` returns `{ ok, lines, code, codes }`: the first code, and each once.

| code | what it means |
| --- | --- |
| `head_missing` | `<path>.head` is not there: where the chain starts and ends cannot be checked |
| `head_bad` | `<path>.head` is not the head the guard writes (or cannot be parsed) |
| `unreadable` | a journal file exists but cannot be read |
| `empty` | no records, but the head says some were written |
| `bad_line` | a line is not JSON, or not a record the guard writes (a missing or unknown `code`, say) |
| `torn_end` | the last line was cut mid-write and not yet set aside by the guard |
| `cut_start` | the first line kept is not where the head says the chain starts, or not its genesis |
| `chain_broken` | a line does not follow the one above it, by number or by link: changed, removed, added or moved |
| `out_of_order` | a line dated more than 5 minutes before the one above it |
| `end_cut` | the last line is not the one the head names, and the head names no earlier line the rest chains from |

## Verify it yourself

Every listed answer carries `list_proof`: the SHA-256 of the issuer list's addresses and a command that computes the
same digest from the issuer. The guard can run that check for you:

```js
import { checkListProof } from '@proofofstock/guard'
const c = await checkListProof(d.verify.list_proof, { address: tokenAddress })
// c.status: 'match' | 'list_changed' | 'issuer_unavailable' | 'no_recipe'; c.address_in_issuer_list: true | false | null
```

`match` means the issuer's list right now is the one the verdict used. `list_changed` means the issuer has changed it
since; `address_in_issuer_list` then says whether the address is still on it. See
[list_proof](https://proofofstock.com/docs/reference/passport.md#field-list_proof).

## AgentKit

```js
import { customActionProvider } from '@coinbase/agentkit'
import { z } from 'zod'
import { guardAction } from '@proofofstock/guard/agentkit'

const g = guardAction()
const stockGuard = customActionProvider({
  name: g.name, description: g.description,
  schema: z.object({ chain: z.enum(['base', 'robinhood']), tokenAddress: z.string(), claimedSymbol: z.string().optional() }),
  invoke: (_wallet, args) => g.invoke(args),
})
// add stockGuard to the agent's action providers; the description tells the model to call it before any stock buy
```

With a spending policy (`guardAction({ policy })`), the action's input carries `usd` and `g.inputSchema` requires it:
add `usd: z.number().positive()` to the zod schema. An ALLOW names the hold it took; once the swap went through call
`g.guard.recordBuy({ usd, hold })`, or `g.guard.releaseBuy(hold)` when it will not be made (0.6.3). A gap limit
(`policy.maxGapPct`) is the host's, never an input of the action: a model that could set it could lift it. A refusal
by it reads `REFUSE (policy) [max_gap: reference_frozen]: …`, and an ALLOW names the gap and its limit (0.6.4).

That action is a check, and a check alone is advisory: the model could still swap more, another contract or without
asking. `buyAction(guardOptions, { swap })` (0.6.7) is the buy itself: it asks the guard about that buy and calls your
`swap` only on an allow, with exactly the contract and dollars checked. Give a model that, and no other way to swap.
What `swap` answers and what each answer means is under the framework examples below, and in `agentkit.d.ts`.

## Vercel AI SDK, OpenAI Agents SDK, LangChain (0.6.7)

One example file each, next to the AgentKit action above:

- [`examples/vercel-ai.mjs`](examples/vercel-ai.mjs): `tool` and `jsonSchema` from `ai`;
- [`examples/openai-agents.mjs`](examples/openai-agents.mjs): `tool` from `@openai/agents`, strict mode;
- [`examples/langchain.mjs`](examples/langchain.mjs): `tool` from `@langchain/core/tools`.

Examples are not in the npm package: copy the one you need. Each runs offline against a made-up issuer list
(`node examples/vercel-ai.mjs`).

```js
import { tool, jsonSchema } from 'ai'
import { stockTools } from './vercel-ai.mjs'
const { tools, guard } = stockTools({ policy, approve: askTheUser }, { swap: yourSwap, tool, jsonSchema })
// tools.buy_stock_token and tools.check_stock_token_before_buy; give the model no other way to swap
```

**The buy tool is the one that holds.** Each example gives the model `buy_stock_token`
(`buyAction` from `@proofofstock/guard/agentkit`).

- The guard is asked inside the buy, about that buy's own contract and dollars.
- Your `swap` is called only on an allow, with exactly what was checked. Its dollars go back to the day only when it
  answers `{ ok: false, sent: false }`; a throw counts as spent (see below).
- `usd` is required. None, zero, a negative or a string is refused, never counted as nothing.
- An unknown answer is refused by the buy even with `failOpen`. `failOpen` is for checks; an outage never becomes a
  buy.
- Your `swap({ chain, tokenAddress, usd })` answers with one of three shapes:
  - `{ ok: true, txHash? }`: made. Recorded against the day; the model reads `BOUGHT`.
  - `{ ok: false, sent: false }`: never broadcast. The hold goes back to the day; the model reads `NOT BOUGHT`.
  - Anything else, a throw included (a broadcast whose receipt never came, say): it may have been sent. It is counted
    against the day as spent, and the model reads `OUTCOME UNKNOWN … Do not retry: check the wallet first.`
  - Say `sent: false` only when the transaction never left. A wrong "not sent" lets the model spend the day twice.
  - So your swap catches its own failures before the broadcast (the wallet refused to sign, no quote, a build error) and
    answers `{ ok: false, sent: false }` for them. Otherwise each one is counted as spent:

```js
const swap = async ({ chain, tokenAddress, usd }) => {
  let signed
  try { signed = await buildAndSign({ chain, tokenAddress, usd }) }          // nothing has left yet
  catch (_) { return { ok: false, sent: false } }
  const txHash = await broadcast(signed)                                       // from here a throw means "may have been sent"
  const receipt = await waitForReceipt(txHash)
  return receipt.status === 1 ? { ok: true, txHash } : { ok: false, sent: true, txHash }
}
```

**A check tool on its own is advisory.** Its `usd` is the model's claim, and nothing ties a later swap to it. A model
talked into it can check $20 and swap $50,000, or swap without checking. The examples still offer
`check_stock_token_before_buy` for asking, made without the policy so that it holds no dollars.

The rules in every example:

- The guard only reads; it never signs.
- The tools take chain, tokenAddress, claimedSymbol and usd, and nothing else is passed on.
- The spending policy and `approve` are set when the tools are made, so no input can set, lift or answer them.
- `approve` is your callback to a human (a button, a wallet signature). Writing "approved" in an input changes nothing.

## MCP

The same checks are on the public MCP server at `https://proofofstock.com/mcp`. Its thirteen tools:
`verify_stock_tokens` (up to 50 addresses), `find_stock_token`, `list_stock_tokens`, `stock_passport`,
`recent_impostors`, `compare_venues`, `verify_anchor`, `largest_gaps`, `data_freshness`, `address_on_date`,
`simulate_buy` (a quote and a dry run for a dollar amount, nothing signed), `check_before_buy` (allow, deny or unknown
under your policy, with each rule's evidence) and `recent_signals`. The list with their arguments:
[the tools reference](https://proofofstock.com/docs/reference/tools.md).

## Demo

```bash
node examples/demo.mjs
```

An agent is handed an impostor of SNDKc. It refuses it, checks the issuer-listed contract, and would proceed. It is a
dry run: nothing is traded.

### The whole buy, from the user's sentence to an unsigned swap

```bash
node examples/agent-buy.mjs                                    # "buy $20 of SNDK on Base", handed a look-alike
node examples/agent-buy.mjs 'buy $20 of NVDA on Base' --from 0xYourWallet
```

The user asks for $20 of SNDK and the agent is handed a look-alike. The guard refuses it and names the issuer's
contract; the agent checks that one, reads its passport (minted, not paused, the issuer's reference price), and asks
Proof of Stock's [`simulate_buy`](https://proofofstock.com/docs/reference/http-api.md#route-simulate) what $20 gets
right now: a live quote for that exact size, from Aerodrome's own pools or KyberSwap, whichever is fit for it. It
refuses the answer unless it is for the very contract it checked and sits within 3% of the reference. It then reads
the issuer's own price (Coinbase's `nav_price`) from the issuer's list itself, not from Proof of Stock, and refuses a
reference or a quote more than 3% from it: a compromised service cannot move the price a swap is built on. A swap is
built only against that price; an issuer that publishes none stops a buy with `--from` (exit 1), and one that cannot be
read stops it (exit 3). It then prints
an Aerodrome link with that contract already filled in, so a person can make the same swap in the browser without
searching by name. With `--from` the wallet goes to `simulate_buy` in a POST body for a dry run of the swap it
constructs. Only a success for that very wallet, with no revert, counts: a revert stops the buy, and anything else ends
it as `unverified` (exit 4), with its reason, and nothing built. After a success the agent asks KyberSwap for a fresh
route, holds it to the quote's minimum, the reference and the issuer's own price again, and builds the swap for that wallet, to KyberSwap's
router only. It never signs and never sends: the transaction is printed for the user's own
wallet to review. Anything it cannot read stops the buy (exit 3). Tests with every answer faked:
`node examples/agent-buy.test.mjs`.

Facts with their time and source; not investment advice. No affiliation with Coinbase or Robinhood; their names and
tickers are their trademarks.
