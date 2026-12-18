### Added
- **/pricing and /terms** (18.12: x402 catalogues check for both, and both answered 404). /pricing lists every paid
  call with its price, read from /openapi.json's `x-payment-info`, which is built from the same x402 configuration as
  the 402 answers. It also gives the free minute and what each call costs, from the rate limiter's own constants, says
  how to pay (x402 on Base, linking the pay-per-call how-to), and lists the 30-day key as planned and not on sale yet.
  /terms is `docs/legal.md`'s own page, word for word, at its own address, and `/legal` now redirects to it (301). Both
  are linked from the footer (Company: Pricing, Terms, which replaces Legal) and listed in the sitemap and llms.txt.
  /openapi.json gains `info.termsOfService`.
