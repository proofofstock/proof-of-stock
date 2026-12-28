# BNB Chain: verify only, off by default

BNB Chain (chain id 56) is in the code behind one switch, `STP_CHAIN_BSC`, read once when a process starts. Unset, or
any value but exactly `1`, the chain does not exist: no enum, document or page names it, nothing about it is read, and
`chain=bsc` is answered as any unknown chain (`apps/bnb-chain-off.test.mjs`).

**What it answers when on.** One question: is this address on the issuer's own list? By `/verify` (one address or a
batch), `/badge.svg` and the MCP tool `verify_stock_tokens`. xStocks' own list decides, and Ondo's own list (its BSC
column) widens the yes. Every other route and tool refuses the chain: there is no price, premium, simulation, buy check,
passport, ticker search, look-alike list, signed verdict or receipt on it. The answer names what is missing in
`not_available_on_chain`, and its action for a listed token is `ask_human`.

**What takes a "listed" away.** Never what gives one:

- the new-listing window, as on the other chains. Both lists are new to the server on the first day, so **no token is
  answered as listed for the first hours after the switch**: each is held;
- the chain itself (`evm/core/stocks/chain-lock.mjs`): the contract must be there and carry the symbol the list gives.
  `chain_mismatch` when it does not, `chain_unread` when nobody could read it lately. One node alone does not turn a good
  reading into a mismatch, nor a mismatch into a good one, for as long as the reading kept is fresh (24 hours): a second
  node must say the same, and up to two others are asked, one after the other. A node that is behind, or stands
  still (no block number is asked for), and says the same as the reading kept renews it for another reread (12 hours).
  **Not seen for a time:** with one such node of five, a changed symbol is usually told at the next reread or the one
  after, and now and then some rereads later, since the node a sweep begins with is taken by chance. With only two nodes
  answering and one of them late, nobody settles it: the old symbol can stand for as long as that lasts, many days if it
  does. The answer carries no time of the contract read, so it does not show this. The readings are kept in memory, so
  after a restart each listing is held until its contract is read again. A sweep of every contract takes a few
  minutes, and each batch counts as it comes. The reader's time limit (ten minutes) is that of one read: a sweep is one,
  and more for the contracts whose reading differs from the one kept;
- more than 20 never-seen addresses in one read hold all of them for 24 hours (`LIST_GROWTH_MAX`, where the choice is
  explained).

**A large drop is a 503 for a while.** A read that drops more than 20 addresses at once is refused until the same list has
been read for an hour. The last good list is used for an hour too, and it is older than the first refused read. So when
xStocks really removes that many, the whole chain answers `registry_unavailable` for about a quarter of an hour, longer if
the list changes again meanwhile. A read that drops more than half of the list is never taken by the running server: the
chain answers 503 until a restart, and then for about an hour more. When Ondo's list drops that many, only Ondo's tokens go
without a listing, and the answers say that its list was not read.

**What it reads.** xStocks' public API and Ondo's addresses page and file, on the cadence of the co-issuer lists, and the
listed contracts from free public nodes, in paced batches (`apps/evm-token-reader.mjs`). No key, no paid node, no timer
of its own: it runs in the site's refresh cycle, and its node calls are counted under `verify-only`. The traffic to
xStocks' API: every 15 minutes the whole list, page by page, and one request more to prove the first page. The first read
after each start, and any read that misses an address, is made twice. A failed read is tried again sooner.

**What it cannot see.** xStocks' API gives no total. A read is refused when it does not begin at the server's own first page,
when a page is short, repeated or out of order, and, on the first read or when an address went missing, when a second read
over other page edges names other addresses. A list the issuer's own server serves short, twice in a row, still reads as a
whole one, and the first read has no earlier list to be compared with. That is why the count is checked by hand before the
switch (below).

**What watches it.** `stp-health`, while the chain is on: a list not read or cut by half, most listings held, old readings,
nodes that do not agree (deployment/ALERTS.md, "The chains served for verify alone"). It reads a file the site writes on
the host, not `/api/status`: that holds the two chains with every part and nothing else, since each of its readers takes
every key there for a chain. `/api/status/verify-only` (a 404 while off) says how old each list is and how many listings
are held, by reason: look at the count there again after a drop. Every listing is a 503 while it is held, so requests for
this chain in the first hours can turn the 5xx figures in `/stats` red with nothing broken.

## Switching it on

1. **Check the count first, with the switch still off.** On a developer's machine, from the repository:

   ```
   STP_CHAIN_BSC=1 node -e "import('./evm/core/stocks/xstocks.mjs').then((m) => m.readXstocks(fetch, { chain: 'bsc' })).then((l) => console.log(l.length, l.pages, l.not_deployed))"
   ```

   It prints the tokens on the chain, the pages read and the assets not on it. The first and the last must add up to the
   number of xStocks the issuer states. If they do not, do not switch on.
2. **Check from the host that at least three nodes answer**: free nodes serve some addresses and refuse others, and two of
   them must agree before a reading changes. From the release's directory on the host:

   ```
   node -e "import('./apps/evm-token-reader.mjs').then(async (m) => { for (const n of m.BSC_NODES) { const r = await m.readTokenFacts({ fetchImpl: fetch, chainId: 56, addresses: ['0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c'], nodes: [n] }); console.log(n.url, r.size ? 'answers' : 'no answer') } })"
   ```

   Run it a few times. With fewer than three steady ones, do not switch on.
3. `STP_CHAIN_BSC=1` in the environment of `stp-web`, then a restart. Compare the count in `/api/status/verify-only` with
   step 1. Ten minutes later `/var/lib/stp-co-issuers/verify-only-health.json` must be there and new: the alerts read it,
   and without it nothing watches the chain and nothing says so.
4. **Publish the text below** in `docs/reference/tools.md` and `docs/reference/http-api.md`, in the same release. Until
   then no public page may name the chain (`apps/bnb-chain-off.test.mjs`).

Off again: remove the variable and restart. The kept lists in `STP_CO_ISSUERS_DIR` (`co-list-bsc-*.json`,
`first-seen-bsc-*.json`) can stay; the site removes the file of the alerts itself once both switches are off.

## The text to publish with the switch

For `docs/reference/tools.md`, under the answer codes, and `docs/reference/http-api.md`, under `/verify`:

> **BNB Chain (`chain: "bsc"`): verify only.** `verify_stock_tokens`, `/verify` and `/badge.svg` answer for this chain; every
> other tool and route refuses it with `bad_arguments`. An answer carries these fields beside the usual ones:
>
> | Field | Means |
> |---|---|
> | `not_available_on_chain` | what this service cannot answer on the chain, by name. No look-alike list is kept there, so `impostor: null` means not looked at, never "no look-alike" |
> | `trading_halted` | on a listed token: `true` or `false` as the issuer's list says it, as of `list_proof.read_at`; `null` when it is not known, which is never "not halted" |
> | `trading_halted_basis` | `reported`; `halt_fields_disagree` (the list says it in two fields and they differ) or `not_reported` (the list does not say), both with `trading_halted: null` |
>
> **The action differs.** `issuer_listed` and `issuer_listed_off_hours` ask for `check_before_buy` on the other chains. That
> tool does not take this chain, so here both ask for `ask_human`: the address is the issuer's, nothing was checked about
> price, size or liquidity, and a purchase is your human's decision. Every other code keeps its action.
>
> **Two more reasons for a 503**, with `held: true` and no verdict, beside `newly_listed` and `listing_burst`:
>
> | `reason` | Means |
> |---|---|
> | `chain_mismatch` | the issuer's list names the address, and the chain has no contract there or one with another symbol |
> | `chain_unread` | the issuer's list names the address, and its contract could not be read lately (also for a few minutes after the server starts) |
>
> Both are "no answer now", never "not listed": buy nothing on them, and ask again later.

For `docs/reference/http-api.md`, beside the other status routes:

> `GET /api/status/verify-only`: `{ "chains": [{ "chain", "lists", "held" }] }`, the chains served for verify alone. `lists`
> has one entry per issuer's list with its age and count, and `held` counts the listings with no verdict now, by reason. It
> is not part of `/api/status`, whose every key is a chain with every part.
