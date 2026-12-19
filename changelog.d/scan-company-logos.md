### Added
- **/scan shows the company's logo on an original card** (owner, 20.12). A holding on its issuer's own list now carries
  the company's mark beside its ticker: the issuer's own image of the share (Coinbase's list first, then Ondo's,
  matched by ISIN), resized to 64×64 and written again as a plain PNG, so nothing of the source file is kept but its
  pixels.
  - Only on an original card. A look-alike, unlisted or unknown token never wears a logo, on the server's line or on
    the page: a real company's mark on a fake would lend it credibility.
  - The logo travels inside the scan's own line, as an inline image: the page asks no host for it, not even this one,
    so no request ever says which stocks a scanned wallet holds.
  - No logo known: the card keeps its plain look. The API's and MCP's scan answers are unchanged.
  - The logos are refreshed by `node scripts/stocks/fetch-logos.mjs`, which fetches only from the issuers' own image
    hosts. The marks belong to their owners and stay out of the public copy of this repository, where every card keeps
    its plain look.
