### Changed
- **A 30-day key, never a recurring plan** (owner, 17.12). Every public text that offered older look-alikes now names a
  30-day key: planned at 50 USDC as one x402 payment with no renewal, and until it is on sale, a letter to
  hello@proofofstock.com. No recurring billing, renewal or key reissue exists or is planned. Fields renamed with it:
  `/api/history/cases` says `older: "30_day_key"`, a key's answer carries `keyed`, `key_window_days` and `key_from`
  (were `subscriber`, `subscriber_window_days`, `subscriber_from`), and its `403` names the key in `with_key` (was
  `subscription`). On `/impostors` the box is `#key`.
- **The free batch check is named wherever a list stops.** `/denylist.json`'s `partial` note, every `/api/find` answer
  and the `/impostors` key box say that `/api/verify?chain=<chain>&addresses=<a,b,...>` checks up to 50 addresses at
  once, free, at any age, with the verdict per address and nothing else.
