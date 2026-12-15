### Fixed
- **A ticker names a symbol, not a share** (hotfix after the ticker form went live, 15.12). On Base, Coinbase's `NVDAc`
  and Dinari's `NVDA` are one share under one ISIN, and the search calls both exact for either name. So every Base
  ticker that Dinari also lists (`NVDAc`, `TSLAc`, `AAPLc`) was refused as ambiguous. Now, for a ticker, only a token
  whose symbol is the ticker counts. Coinbase's symbol less its "c" counts only when no token has the ticker as its
  symbol, and a token matched by its ISIN alone only when the query is an ISIN. `NVDAc` is Coinbase's token, `NVDA` on
  Base is Dinari's, and the ISIN names both (refused as ambiguous, with both candidates). Two lists with the same exact
  symbol are still refused, never a pick.
