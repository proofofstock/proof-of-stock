### Changed
- **/stats counts external payers, and shows our own as first-party, labelled** (owner, 17.12: real usage, no wash
  trading). The paying-wallets tile is now "External payers": payments from our own wallets were already left out of
  it and are still never added to it. What changed is that they are no longer only a count of transfers left out:
  they are listed under the external payers as first-party, each with its label. The labelled wallets live in
  `FIRST_PARTY_PAYERS` (`apps/base-rpc.mjs`): the test wallet, the Bazaar autopay and the Checked Buyer demo agent.
  Others of ours still go in `STP_STATS_OWN_WALLETS`, shown as "ours". `OUR_PAYERS` now holds all three. Its only
  consumer is /stats, and this tile is the only payer count there: the payment state for stp-health counts no sales and
  names no payer (since 12.12), which a test now pins. Our own transfers under the price are said apart in the note. Locks: `product-weeks` (first-party never into the external
  tile or list, nor externals into first-party, nor own dust), `first-party-payers` (the three wallets, lowercase) and
  `first-party-wiring` (the server passes the wallets, labels and payments).
