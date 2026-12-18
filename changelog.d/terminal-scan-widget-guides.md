### Added
- **The front page terminal takes `scan 0x…`, `widget` and `guides`** (owner, 18.12). `scan 0x…` (with `base`,
  `robinhood` or `both` after it if you like) scans a wallet through the route /scan uses, with the same free budget, and
  draws the answer as lines with a link to /scan. The wallet goes in the request body only: not in the page's address,
  not in any other request, and the counter gets the kind `scan` alone. A bad address, a busy chain, a scan past the
  free minute or a route that refuses each get a clear line. `widget` prints the snippet /widget shows, with its pinned version and SRI hash,
  from the same source on the server. `guides` lists every guide with its link. `help` names all three. The hidden
  commands stay hidden.
