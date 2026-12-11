### Added
- **A frozen pool sets no premium alone** (peg audit follow-up). A pool nobody trades keeps its last price, and its
  premium then moves only with the issuer's reference.
  - The recorder keeps, across runs, since when each pool has been at exactly one price (`pool-still.json`,
    `evm/core/stocks/pool-still.mjs`). A pool is frozen after 6 hours still while the reference moved more than 0.5%;
    a pool that stands still while the reference does too (a weekend) is not. The threshold was chosen from the audit
    corpus, and the reasons are in the code.
  - A frozen deepest pool that no live pool backs within 2% is refused as `pool_frozen`, decided last, its price
    kept. Each pool in `pools.top` carries `still_since` and `frozen`.
  - The passport says `pool_frozen`, simulate_buy carries it in `context.notes`, and the signal feed has a
    `pool_frozen` signal: only the reference moved.
- **The daily peg audit names new anomaly episodes**: a lone pool, a frozen pool, `pools_disagree` and a reference
  too old in the regular session. Each is compared with the day before's tokens, and the new ones open the entry.

### Fixed
- The code fingerprint reader and the look-alike buyers' reader ask again, at most three times in all, when a node
  answers "block not found" for the block they pinned. This is the same bounded retry the recorder has.
