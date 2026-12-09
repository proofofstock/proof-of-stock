### Changed
- **The buyers of a look-alike are kept, privately** (owner, 09.12). The collector writes one line per purchase it
  reads to a ledger beside its state, `/var/lib/stp-impostor-buyers/<chain>/impostor-buyers.ledger.jsonl`, 0600: the
  chain, the look-alike, the block and its time, the transaction, the buyer's and the sender's address, what was paid
  and its dollars, and whether the deployer bought it. Written before the window's counts are committed (a failed
  write commits nothing). A window read again writes none of its lines twice (keyed by chain, transaction and
  look-alike past the size committed with the last window); nothing is ever cut from the file, and health-check tells
  when it passes 1 GiB. Every unit but the collector and the backup is run so that the directory does not exist for
  it; the backup copies it, encrypted. No address is published in any file, page, picture, API answer or log line.
  `docs/legal.md` says so, with no set end date.
