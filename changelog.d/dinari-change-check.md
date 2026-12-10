### Changed
- **Dinari's list on Base is kept fresh by a cheap change check, and read in full only when it changes** (owner,
  10.12). Dinari's list is its factory on chain, and a full read costs many node calls. The public nodes rate-limited
  those reads when they ran every 15 minutes, so the list is no longer read in full every 15 minutes.
  - Every 15 minutes a change check reads only the lengths of the factory's two arrays (dShares and wrapped dShares)
    at one finalized block, through one node. If both equal the list's, the list stays in use. That check is recorded
    as "length-checked at" a time and a block, apart from the full read time.
  - A full read (one node reads, a node of another operator confirms, as before) runs only when a length changed,
    when there is no list, or once the last full read is 23 hours old, an hour before it stops being fresh. A failed read or check is tried again after
    15 minutes, never in a loop.
  - The list counts as fresh while its last full read is at most 24 hours old, its last good change check is at most
    an hour old, and no change has been seen since the full read. A changed length takes it out of use until the full
    read succeeds. Checks that fail for over an hour take it out of use too, as a failed read did before ("cannot
    tell", `registry_unavailable`). A change check renews a confirmed list. It never makes a list by itself.
  - So a dShare Dinari adds is noticed within about 15 minutes of its block being finalized, then read. A check from a node whose finalized block is behind the last read or check, or more than 45 minutes old, renews nothing: the next node is asked.
  - The copy kept on disk (`STP_CO_ISSUERS_DIR`) carries the same fields and obeys the same rule. A restart is not a
    full read: the kept list is checked when its next check is due.
  - `/api/status` `co_lists` adds `length_checked_at`, `length_checked_block`, `length_checked_age_s` and
    `length_changed` for Dinari's list (null for Ondo's). /status judges Dinari's row by its last check and names it.
  - More free nodes, the paid one last: a read and its confirmation now come from free Base nodes of different
    operators (publicnode, Pocket Network, 1RPC, Blast, then base.org, each paced). The host's keyed node
    (`STP_DINARI_RPC_BASE`) is tried only after every free one, as a reserve. It still never confirms, and two nodes of
    one operator still never confirm each other. Tenderly's gateway stays out.
  - Ondo, Coinbase and Robinhood are read as before.
- **The hourly look-alike collector no longer reads any co-issuer list itself.** Its case archive now uses the copy the
  site keeps, while it is fresh by the rule above, as the buyers have done since 10.12. So the site is the only reader
  of Dinari's factory, and the cases and the site's answers use the same lists.
  - With no fresh copy, the behaviour is as before: no case opens or changes kind on that chain, closes still go in,
    and the run raises an ALARM and fails the unit. The ALARM now reads "co-issuer list not fresh".

  Deploy note: after this deploys, root adds `STP_DINARI_RPC_BASE` to `/etc/pos/rpc.env`, set to the host's paid Base
  node, without printing the value or the file, and then restarts `stp-web`. It is only the last reserve: until it is
  set, the free nodes alone carry the change checks and the full reads.
