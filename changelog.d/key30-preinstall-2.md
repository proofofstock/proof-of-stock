### Changed
- 30-day key, before its install: a challenge is spent, and counted against its key's share, only by the paying wallet's
  signature, so someone holding the key alone cannot use up that share and lock the payer out; signatures that are not
  the payer's are capped per client (`429 signature_wait`). The key's 402 body carries `how_to_use`, the whole way of use
  (the session calls, the signed `client` id and its format); the offer's own description fits the Bazaar's 500
  characters. A stuck key payment is reconciled by hand (a known limit, in the API reference).
