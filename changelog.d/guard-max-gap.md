### Added
- **`@proofofstock/guard` 0.6.4: a gap limit in the spending policy, `maxGapPct`** (off by default). In percent: a buy
  whose on-chain price is further than this from the issuer's reference, either way, is refused with
  `policy_rule: 'max_gap'`. The gap is the passport's `latest.premium`, read with one more request per buy. It fails
  closed, whatever `failOpen` says, with a `gap_reason`: `over_limit`, `gap_unknown` (no passport or no premium),
  `gap_stale` (a reading older than 30 minutes, or a held reference) and `reference_frozen` (outside the regular US
  session, the issuer's price frozen since the close). An allow carries the `gap` it was held to; the gap is held
  before the human is asked to approve, and read again after the yes, so a late approval never goes out on a
  reading that has gone stale or crossed the close. `tighterPolicy` keeps the smaller limit. The AgentKit action names the rule
  and the gap in its line; the limit is the host's policy, never an input of the action.
