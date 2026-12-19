### Changed
- **The stdio MCP server, after the outside review of #658** (19.12):
  - a 402 says the site's payment buys a pass, not that call alone, and that `/api/pass` sells the same pass up
    front; an offer naming an address off the site is said to be not the site's, with nothing to pay from it.
  - `verify_anchor` keeps a day whose index names its manifest under another name, and refuses it by name with no
    hash, never "no anchor"; a day with no manifest yet is still passed over.
  - the local server's own refusals (no site time, a batch that does not match, an unreadable or misnamed manifest)
    now reach the agent in their own words instead of the generic "unavailable".
  - a 429 no longer guesses that a set partner key is the limit met: the site's message says which.
