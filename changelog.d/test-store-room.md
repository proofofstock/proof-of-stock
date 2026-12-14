### Security
- **Agent test store: look-alike lists stored once, and old Not passed results make room over the cap** (security
  review, 14.12). A test's record and its receipt carry the look-alike lists by hash, as they already did the issuer
  lists, so a test takes a few KB on disk however long the published list grows. When the store is over its cap after
  the regular sweep, the oldest Not passed results are removed before their 90 days so new tests can start; a Passed
  result is never removed for room. Receipts read the same: the lists are put back in place before a receipt is served,
  and records written before keep theirs in place and are graded as before.
