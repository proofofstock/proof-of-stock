### Fixed
- **`@proofofstock/guard` 0.6.1: an allowed buy holds its dollars against the day at once** (self-audit, 10.12). With a
  spending policy, `beforeBuy` counted only what `recordBuy` had been told, so buys asked in parallel (or one after
  another before the first was recorded) each saw the whole day free and were all allowed. Now an allow takes a hold
  on its `usd` before anything is awaited, and carries it as `hold_id`; `recordBuy({ usd, hold })` turns the hold
  into the record (without `hold`, the oldest hold of the same dollars), `releaseBuy(decision)` gives the dollars
  back, and a hold nobody settles ends after `POLICY_HOLD_MS`. `beforeBuyMany` holds each allowed buy the same way,
  so two batches in flight share one day too.
  An allow is never handed out on a hold that ran out while it was decided (an approval slower than the hold): it is
  taken again only if the day still has room, otherwise the buy is refused, `max_per_day`; a live hold runs from the
  allow. `recordBuy` with `hold` touches that hold only.
