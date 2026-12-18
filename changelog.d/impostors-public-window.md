### Changed
- **The public impostor list covers the last 14 days; older needs a 30-day key** (17.12, owner: publish counts,
  not whole lists). `/impostors`, `/api/impostors`, `/denylist.json`, the token page's look-alikes and `/api/find` list
  only look-alikes first seen in the last 14 days, through one filter (`apps/stocks-impostors-public.mjs`). The totals
  stay public and cover the whole list: look-alikes found, new this week, the wallets that bought them and what the
  likely real ones paid. No row, case, card or answer names a deployer, a same-deployer count or who bought a single
  look-alike; the "Bought by" and "Same deployer" columns, `?sort=money` and `?show=all` are gone. "Show all" leads to
  a 30-day key (planned: 50 USDC as one x402 payment, no renewal), contact hello@proofofstock.com until it is on
  sale. A partner key (`X-POS-Key`) is that key and reaches back 30
  days, never further: `/denylist.json` and `/api/history/cases` of that window (free window 30 → 14 days; an x402
  pass no longer opens older events, `403` without a key). Nothing older is served through the API to any key. A look-alike older than the window keeps its own page at any age with the bare verdict (not the issuer's token:
  name, symbol, chain, the stock it imitates, first seen), indexed, never in the table; one address is still answered at any age by `/verify`, `/api/verify` and the passport. The passport's
  `impostor_listing` drops `same_deployer_impostors`.
- **The report says how fresh it is.** "List rebuilt N ago", the time of the last purchase read, a notice when the list
  is more than 3 hours old or the purchase reader has not moved for 6, and a lower-bound note while the history of
  some look-alikes is still being read back. Nothing is deleted: only what is published shrank.
