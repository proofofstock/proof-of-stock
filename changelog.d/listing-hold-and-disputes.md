### Security
- **A new listing gets no verdict for its first hours, and is checked on the chain** (threat review, 11.12). An address
  slipped into an issuer's list was answered as listed at the next read, and could be bought at once.
  - An address new on an issuer's list (Coinbase, Robinhood, Ondo, Dinari) answers `503` with `reason: newly_listed`,
    `listed_since` and `hold_until` for 6 hours (`STP_NEW_LISTING_HOLD_H`): `/verify`, the passport, `simulate_buy`,
    `check_before_buy`, the MCP tools and the token list give no verdict, never "listed" and never "not listed". When
    it appeared is kept across restarts, from the registry archive; an address removed and added back is new again. A
    list read with no archive and nothing kept gives no age: Coinbase and Robinhood addresses wait for the chain check,
    co-issuer addresses the window. A new real listing becomes buyable after the hold.
  - One read that adds more new addresses than the issuer's cap K (`STP_LIST_GROWTH_MAX`: 50 for Coinbase, 20 for the
    others) holds all of them for 24 hours (`listing_burst`, `STP_LIST_BURST_HOLD_H`), then the chain check; nobody
    releases them by hand, and `list-burst:<chain>` is information only.
  - A new Coinbase or Robinhood address must be shown, on two operators' nodes, created by the issuer: a transaction
    from the issuer's pinned deployer straight to its factory, successful, holding the factory's creation log for that
    address. Same code or the same beacon is not enough. Until then `chain_unconfirmed`, and
    `list-unconfirmed:<chain>` alerts once its window has passed.
  - **No issuer list on the server is never a buy (guard 0.6.9):** `/verify`'s 503 "registry unavailable" now carries `reason: registry_unavailable`, and the guard refuses it with `source_down: registry_unavailable` even with `failOpen`, also from a server that says it only in `error`. `failOpen` now covers only a 503 or network failure of proofofstock.com itself.
  - **Upgrade the guard:** guards below 0.6.9 do not know the new hold reasons and may fail open on them: upgrade.
  - **`@proofofstock/guard` 0.6.9**: those three reasons are never bought, whatever `failOpen` says; nor is an
    address whose issuer list is unreadable, stale or throttled. `failOpen` now covers only our own outage. The refusal says
    which in `source_down` (`no_list_proof`, `stale`, `too_old`, `unknown_age`, `cross_check_throttled`,
    `cross_check_unavailable`, `cross_check_no_recipe`).
  - Wherever anchors are described: an anchor timestamps what we said and when, not that it was true.
  - A co-issuer's new listing (Ondo, Dinari) waits on every surface, not only `/verify` and the passport: search
    (`/api/find`, `find_stock_token`) names it under `held` with `listed_by`, never in `co_issuer_matches`; the ticker
    page shows it held; the sitemap has no page for a share only such a listing names. A search whose exact match is a
    held record, the chain's own or a co-issuer's, answers `cannot_tell` with `coverage_verdict: "none"`, never
    `not_listed` and never `issuer_listed`.
  - A first-listed time of 0 or below, or a window that is not a number of milliseconds, holds; it is never read as a
    listing from 1970.
  - A chain check that nodes of two operators contradict (the creation was not the issuer's) answers `factory_conflict`,
    the reason every guard since 0.3.1 and `check_before_buy` refuse whatever `failOpen` says, never a wait. One node
    alone (an empty receipt, no code) decides nothing: still held, asked again.
  - Every hold answer carries `held: true` (except our own mirror outage), and guard 0.6.9 refuses an answer so marked
    whatever its reason (`reason_code: listing_held`), so a hold reason added later is never failed open.
  - A held answer's evidence carries only our own codes, operator domains and times: never a node's text or URL.
  - A read of an issuer's list that drops more addresses than the cap K is a failed read, not removals (an empty or
    short answer re-listed every token as new); the same short list read again an hour later is a real delisting. In
    the archive, a torn line anywhere is left out, and the timeline is read once per change.
  - **Known limits, guard 0.6.9:** the hold is decided by proofofstock.com; the guard refuses its three hold reasons but
    does not time a new listing itself, so with `crossCheck` off an answer that calls a new listing listed is believed.
    Guards before 0.6.9 may let `failOpen` buy a held listing or one whose issuer source was unread.
### Added
- **A dispute path for `/denylist.json`.** Every row carries `dispute` (a mailto with its address), the file says who
  curates it (`curation`), and the maintainers' dated decisions, a file in the repository changed by pull request
  (`denylist/decisions.jsonl`), are public at `/api/denylist/decisions`: `remove` takes a row out of the denylist and
  of every look-alike answer, `keep` leaves it and says so on the row. The log is anchored daily with the data. The last
  line for an address in the file is in force; a `remove` names the flag it was decided on and stops applying when the
  flag reads otherwise (a rename back to the issuer's name is flagged again); a line that does not check stops the read
  (the last good copy stays; with none, no look-alike is claimed and `/denylist.json` answers 503). A flag on an address
  the issuer lists but the hold still holds is never published.
