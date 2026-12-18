### Fixed
- **Terminal `scan`: a summary missing a count, or one that read nothing, is "we could not scan", never "no tokenized
  stocks here"** (outside review of #637, 18.12). The verdict's cautious branches are now tested: one of two chains busy,
  tokens that did not answer, a stream that ends before its summary, and the two clean answers.
- The terminal test's locks pass `--required`, so a lock runner with no browser fails them instead of reading the skip as
  green.
- **Terminal `widget` prints /widget's own demo ticker again.** /widget moved its demo to Coinbase's `NVDAc` (on Base the
  bare `NVDA` is Dinari's symbol); the terminal still named `NVDA`. It now takes `DEMO_TICKER` from the widget page.
