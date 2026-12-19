### Changed
- **/scan: the scan animation keeps a small, fixed height** (owner, 18.12). It drew one cell per contract read, about
  2,000 on Base and 4,200 on Robinhood Chain, so every scan pushed the verdict screens down. Now each chain has a strip of
  at most 96 cells, each standing for an equal share of its contracts, and the two strips sit side by side where there is
  room. The counter keeps the exact numbers. When the scan ends the strips fold away into one line of counts, and the
  verdict comes up under the form, with the holdings listed below it with their names and links. On a phone the strips
  are shorter and the verdict puts its seal beside the words.
- The scan page's browser test checks this with every contract we know on both chains: the strip height while it fills,
  the fold, the holdings within 1.5 screens of the top, and on a 1366×768 laptop the verdict on screen with no scroll.
  Its locks pass `--required`, so a runner with no browser fails them.
