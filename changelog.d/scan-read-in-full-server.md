### Fixed
- **/api/scan and the MCP `scan_wallet` answer: a chain is scanned only when read in full** (outside review of #654,
  18.12). The terminal had this rule; the API and MCP verdict still took a chain with no error as scanned, whatever it
  read. One predicate, `chainReadInFull` in `apps/stocks-wallet-scan.mjs`, now decides it for the API and the MCP tool,
  and /scan and the terminal carry a copy held to the same cases. A chain counts only with no error, counts that are
  numbers, something read, and read plus unread equal to what it set out to read. Each chain in the summary now says
  what it set out to read (`targets`).
- The verdict also asks every chain a `chain` line announced, not only the summary's own, and a token unread on any
  chain, not only the summary's total.
- A look-alike found is said first, whatever else could not be read: "could not scan" never hides a hit.
- "Nothing was read" is said only when the total read is none. A summary that read some and came back incomplete says so.
