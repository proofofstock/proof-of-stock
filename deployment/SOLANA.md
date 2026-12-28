# Solana: verify only, off by default

Solana is in the code behind one switch, `STP_CHAIN_SOLANA`, read once when a process starts. Unset, or any value but
exactly `1`, the chain is not served: no enum, document or page offers it, nothing about it is read, and `chain=solana` is
answered as any unknown chain (`apps/solana-off.test.mjs`). It is the second chain of the verify-only service, so most of
`deployment/BNB-CHAIN.md` holds here too; this page says what differs. Neither switch needs the other: each of the four
combinations works.

**What it answers when on.** One question: is this mint on xStocks' own list? By `/verify` (one address or a batch),
`/badge.svg` and the MCP tool `verify_stock_tokens`. Every other route and tool refuses the chain, and the answer names
what is missing in `not_available_on_chain`. Ondo's tokens on Solana are not covered: an address of theirs is answered as
one that is not on xStocks' list, `registries_checked` names the one list read, and the coverage note names Ondo.

**An address is base58 and its letter case counts.** `A` and `a` are two digits, so the same letters in another case are
another address, or none. Nothing on the way to an answer lowers a letter (`evm/core/stocks/address.mjs`;
`address.test.mjs` reads the files for it). An EVM address asked on Solana, or the reverse, is a 400 before any charge.
So is a listed address with the case of some letter changed (`reason: letter_case_changed`): some tool lowered it, and "not
listed" would be a wrong word on a genuine token. The answer says what happened and does not name the listed address.

**What takes a "listed" away.** Never what gives one, since anyone can make a mint with any name and any authorities:

- the new-listing window and the growth cap, as on BNB Chain. The list is new to the server on the first day, so **no
  token is answered as listed for the first hours after the switch**;
- `chain_mismatch`: no account at the address, an account of another program than Token-2022, or another symbol than the
  list's. The symbol counts only from the mint's own metadata;
- `mint_authority_mismatch`: the key that may mint more of the token is not among the wallets the issuer publishes
  (`https://api.backed.fi/api/v2/public/system/wallets`), or there is none;
- `chain_unread`: nobody could read the mint in the last 24 hours, or its account did not read whole;
- `issuer_wallets_unread`: the issuer's wallets could not be read in the last 24 hours. A read of them that lacks a wallet
  the last one had is taken only when the next read, ten minutes or more later, lacks it too.

Every other authority (freeze and pause, permanent delegate, metadata, scale) may change and holds nothing: an issuer
turns its keys. They are not watched either: nothing here says that they changed.

**One node does not change our mind.** A reading that differs from the one kept, in the symbol, the mint authority or a
fact below, counts only when a second node says the same, for as long as the kept one is fresh (24 hours; for the facts,
2 hours). Up to two others are asked, one after the other, and none twice, so one bad node of three does not keep the news
of the other two back. A sweep begins with a node taken by chance. The slot a node gives decides nothing between nodes: it
is that node's own word. The first reading after a start is one node's word.

**How fresh an answer is.** `read_at` is when one node last gave that state, and `slot` is the slot that node named with
it. Neither proves that the state is the chain's latest:

- a node whose slot is no later than the one it gave ten minutes ago or more is not heard, so it does not renew an old
  state. If two of the three stand still, a change told by the third alone waits until the reading kept is too old: two
  hours for a fact, a day for the symbol and the mint authority, and the facts are `null` between the two. The first
  answer of each node after a start is taken as it is;
- if Solana itself stands still, that is every node: the facts go `null` and then every listing is held as `chain_unread`,
  until it goes on;
- **not seen:** a node that is hours behind and still moves. One of three is outvoted, but its reading that says the same
  as the one kept renews it, so a change can show later than the next sweep. With two such nodes, or with one and
  another that does not answer, the old state can stand for as long as that lasts, with a recent `read_at`. The `slot` in
  the answer is then far behind the chain's.

**What it reads.**

- xStocks' list: one read serves both chains, a page at a time, on the cadence BNB Chain has it. With both switches on the
  traffic to the issuer's API is that of one chain, and one request more for the wallets, every 10 to 15 minutes;
- each listed mint every 30 minutes, apart from BNB Chain's sweep, which neither waits for this one nor holds it up, up to 100 in one `getMultipleAccounts` call, from free public nodes
  (`apps/solana-mint-reader.mjs`). No key, no paid node, no new timer: it runs in the site's refresh cycle, and its calls
  are counted under `verify-only`. A sweep is a few calls to a node that takes 100, and many small ones to the node that
  takes 10. The time limit (five minutes) is that of one read by the reader: a sweep is one such read, and up to two
  more for the mints whose reading differs from the one kept, for each node that said otherwise.

**Memory.** Lists, readings and wallets are held in memory. The second chain adds its own records, not a second read: the
pages are parsed one at a time for both. Before switching on, look at the web process's memory at its usual peak against
`MemoryMax` in `deployment/systemd/stp-web.service`, and again an hour after. The first read after a start is the largest,
as it is made twice. If both switches are to go on, do it one at a time, a day apart.

**What it cannot see.** The same as on BNB Chain: a list the issuer's own server serves short, twice in a row, reads as a
whole one. And one operator more: the mint authority is checked against a page of the same issuer's API, so it guards
against a wrong or replaced mint, not against that API itself.

**What watches it.** `stp-health`, while the chain is on: a list not read or cut by half, most listings held, old
readings, nodes that do not agree (deployment/ALERTS.md, "The chains served for verify alone").
`/api/status/verify-only` (a 404 while both switches are off) says how old the list is, when the wallets were read
(`issuer_wallets_read_at`) and how many listings are held, by reason. If `mint_authority_mismatch` holds the whole
list, the issuer changed its minting key and has not published the new one yet, or the wallets endpoint changed.

## Switching it on

1. **The alerts are there.** The release on the host must hold `scripts/stocks/verify-only-alerts.mjs`: without it a list not
   read, or a hold on every listing, would go unseen. Ten minutes after the restart of step 4 the file
   `/var/lib/stp-co-issuers/verify-only-health.json` must be there and new. If it is not, nothing watches the chain, and
   nothing says so.
2. **Check the count, with the switch still off.** On a developer's machine, from the repository:

   ```
   STP_CHAIN_SOLANA=1 node -e "import('./evm/core/stocks/xstocks.mjs').then(async (m) => { const l = await m.readXstocks(fetch, { chain: 'solana' }), w = await m.readXstocksWallets(fetch, 'solana'); console.log(l.length, l.pages, l.not_deployed, w.size) })"
   ```

   It prints the tokens on the chain, the pages read, the assets not on it and the issuer's wallets there. The first and the
   third must add up to the number of xStocks the issuer states, and the last must not be 0. If not, do not switch on.
3. **Check from the host that at least two nodes answer**: free nodes serve some addresses and refuse others, and two of
   them must agree before a reading changes. From the release's directory on the host:

   ```
   node -e "import('./apps/solana-mint-reader.mjs').then(async (m) => { for (const n of m.SOLANA_NODES) { const r = await m.readMints({ fetchImpl: fetch, addresses: ['XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB'], nodes: [n] }); console.log(n.url, [...r.values()].map((x) => x.symbol)[0] ?? 'no answer') } })"
   ```

   Run it a few times. With fewer than two steady ones, do not switch on.
4. `STP_CHAIN_SOLANA=1` in the environment of `stp-web`, then a restart. After the first hours compare the count in
   `/api/status/verify-only` with step 2: `held` should be empty.
5. **Publish the text below** in `docs/reference/tools.md` and `docs/reference/http-api.md`, in the same release. Until
   then no public page may offer the chain (`apps/solana-off.test.mjs`).

Off again: remove the variable and restart. The kept files in `STP_CO_ISSUERS_DIR` (`co-list-solana-xstocks.json`,
`first-seen-solana-xstocks.json`) can stay; the site removes the file of the alerts itself once both switches are off.

## The text to publish with the switch

Beside the text for BNB Chain, whose fields (`not_available_on_chain`, `trading_halted`, `trading_halted_basis`), action
and reasons (`chain_mismatch`, `chain_unread`) are the same here. If only Solana is on, publish that text for Solana.

> **Solana (`chain: "solana"`): verify only.** Addresses are mints in base58: send them exactly as they are, since the
> letter case is part of the address. A listed address with its case changed is a 400 with `reason: letter_case_changed` and
> no verdict. Issuer list: xStocks; Ondo's tokens on Solana are not covered. A listed token's answer also carries `chain_facts`, the mint's
> own state as read from the chain. It decides nothing about `listed`; it is what to know before a purchase:
>
> | Field of `chain_facts` | Means |
> |---|---|
> | `read_at`, `slot` | when the mint was read, and the finalized slot it was read at |
> | `paused` | `true`: the issuer has stopped every transfer of the token |
> | `default_account_state` | how a new holder's account starts: `initialized`, or `frozen` (the issuer must open it first) |
> | `transfer_hook`, `transfer_hook_program` | whether each transfer runs through a program that can refuse it, and which |
> | `permanent_delegate`, `permanent_delegate_address` | whether one key can move or burn the token in any holder's account, and which |
> | `multiplier` | how many units a wallet shows for one raw unit, in force at the moment of the answer |
> | `multiplier_pending`, `next_multiplier`, `next_multiplier_at` | whether another multiplier is set to take over, which, and when |
>
> Every field is `null` when it was not read in the last two hours: `null` is never "no". When `transfer_hook`,
> `permanent_delegate` or `multiplier_pending` is `false`, the fields that go with it are `null`: there is nothing to name.
> `chain_facts` itself is `null` on an address that is not listed, whose mint is not read.
>
> **Two more reasons for a 503**, with `held: true` and no verdict:
>
> | `reason` | Means |
> |---|---|
> | `mint_authority_mismatch` | the issuer's list names the mint, and the key that may mint more of it is not one the issuer publishes as its own |
> | `issuer_wallets_unread` | the issuer's list names the mint, and the keys the issuer publishes could not be read lately |

For `docs/reference/http-api.md`, beside `GET /api/status/verify-only`:

> On Solana an entry also has `issuer_wallets_read_at`: when the issuer's published keys were last read, or `null`.
