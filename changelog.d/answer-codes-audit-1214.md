### Fixed
- **Answer codes: no unqualified buy_ok, no do_not_buy for a name search, and a proxy 5xx after a payment says do not
  pay again** (answer-code audit, 14.12).
  - A listed token is `issuer_listed` / `buy_ok` only on a list read fresh (`coverage_verdict: "definite"`, which listed
    answers now carry too) and in the regular US session. Outside it, with the session unknown, or with no `market`
    block, it is the new `issuer_listed_off_hours` / `check_before_buy`. `/api/find` and `find_stock_token` now carry a
    `market` block.
  - A search that matches by brand, company name or ticker prefix with no exact ticker or ISIN is the new `name_match` /
    `check_before_buy`, never `not_listed` / `do_not_buy`. `not_listed` needs no match and a definite verdict.
  - `/api/find` across chains takes its code from each chain's own coverage (`coverage_by_chain`), instead of always
    `cannot_tell`.
  - A search reads what `/verify` reads: the chain's co-issuer lists are searched too (`co_issuer_matches`,
    `name_match`), and a miss is `not_listed` only when every one of them was read fresh. A look-alike on our list
    whose symbol is exactly the query makes the search `imitates` / `do_not_buy` (`impostor_matches`), unless a
    real listing has that exact ticker: an exact ticker on the issuer's list or on a co-issuer's list read fresh is
    answered as listed, with the look-alike named as a warning. An unread co-issuer list gates misses only.
  - An all-listed `verify_stock_tokens` batch is `issuer_listed` only when every listed result is; never by default.
  - An HTTP 402 is the new `payment_required` / `buy_pass`.
  - The proxy's own errors (400 to 504) carry `code` and `action`. A 5xx the proxy answers itself on a request with
    `X-PAYMENT` or `PAYMENT-SIGNATURE` is `payment_unknown` / `do_not_pay_again`, with the app's payment sentence.
  - MCP: a body's money prose outranks its own non-money code, so a body coded `unavailable` that says the payment's
    outcome is unknown reads as `payment_unknown`.
  - Docs: any failure of a request that carried a payment (a CDN's 520/524, a dropped connection, a timeout too)
    means do not pay again: resend the same header.
  - The nginx change needs installing on the host after deploy (`nginx -t && systemctl reload nginx`).
