### Fixed
- **No allow on Base while the sequencer is not up, whatever the policy turns off** (post-deploy audit, 09.12). A
  policy with `max_premium`, `max_reference_age_s` and `max_price_impact` all off got `allow` from `check_before_buy`
  while Base's sequencer was down or in its grace hour, because only those three rules were held to it. Now
  `simulated_buy`, which no policy turns off, is `unknown` with `reason: "sequencer_not_up"` too when it held, so the
  decision is never `allow` meanwhile; a `simulated_buy` that failed still denies.
