### Fixed
- **A `check_before_buy` body over its cap is a 413, and an impossible day on `/api/history/registry` a 400**
  (self-audit, 10.12). A POST to `/api/check_before_buy` past its body cap answered 500 and counted an alerting fault:
  the refusal's rate gate read the client's address from the socket of a request the body reader had already closed.
  The address is now kept when the request arrives. And a `date` in the YYYY-MM-DD shape that no calendar has
  (`2026-13-45`) threw instead of being refused. In production nginx caps that body first, so the 500 was reachable
  only behind it.
