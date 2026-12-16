### Fixed
- **The public exam stays inside the free minute by design** (16.12): every call is paced by the units the site
  charges, against the free minute /api states (60 units when it does not say), and a 402 or 429 is waited out
  (Retry-After, else 60 s) and asked again, never scored as a site failure.
- **A held new listing refuses only itself in the exam**: the site refuses a whole batch for one held address, so the
  exam counts that address as the refusal and asks the rest again in batches of 10, which cost the same.
- **A run that got no answer for most of the set fails without a report**, so the last good report stays on the site
  and stp-health's `exam:failed` fires. The report gains `metrics.unasked` and `metrics.rate_refused`, and the site
  never counts an unasked token as passed.
