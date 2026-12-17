### Added
- **Executable pool quotes beside the peg readings, for a lab study** (16.12). A separate job, `stp-peg-quotes`
  (scripts/stocks/peg-quotes.mjs), asks each stock pool's own quoter every 20 minutes what $100 and $1,000 buy and
  sell for. It covers Uniswap v3 and hookless v4 on both chains, Aerodrome Slipstream on Base, and v2 pairs by their
  reserves. It reads the newest peg run read-only and writes only `/var/lib/pos/stock-peg-quotes`. Nothing the site,
  the passport, the desk or the guard reads changes.
  - Only free public nodes, one Multicall3 per chain per run, at most 500 requests a UTC day; every 20 minutes rather
    than with the peg readings every 15, so a whole day of runs fits under that cap. A run that fails writes a
    status line and exits 0.
  - A pool an aggregator lists is quoted only when its factory names it back: a contract can claim any factory. It is
    quoted only for the token its own pair holds, and every chunk of one run is asked at the same block.
  - Sell legs are sized by the token's median pool price, so one pool's last trade cannot choose the size.
  - Host step once: install the unit and timer (`deployment/systemd/stp-peg-quotes.*`); it is in the cutover procedure.
