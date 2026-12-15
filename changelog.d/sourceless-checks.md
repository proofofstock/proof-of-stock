### Added
- **A `halt_changed` signal** (sourceless-checks audit, 15.12). The signals feed now says when the issuer halts trading
  in the share behind a token, or ends the halt, once two readings in a row agree. Robinhood Chain only for now: it
  comes from Robinhood's `isTradingHalt`. Coinbase publishes no halt field, so Base has none until a source exists.
- **`minted_basis` on verify, passport, simulate_buy and the token lists.** It is `reported` or `not_reported`. Where
  the issuer publishes no supply (Robinhood, Ondo, Dinari), `minted: null` now says why, and a reader does not have to
  guess.
- **What each check rests on, per chain** (`evm/core/stocks/sources.mjs`). Every check_before_buy rule, simulate_buy's
  chain-only context fields and the issuer fields of verify and the passport each declare `checked`, `not_reported` or
  `not_applicable`, per chain or per issuer. A source lock in the test suite fails when a rule holds on a basis its
  chain does not declare, or holds once its source is taken away.
- **A weekly field sweep** (`scripts/stocks/live-field-sweep.mjs`, a step of the release). It asks the live site as a
  free client, at most 40 requests, for tokens of every issuer on both chains. It prints per tool and chain the fields
  that are always null, always empty or always the same. The output stays local.

### Changed
- **The free signals page shows the newest of each signal type in turn** instead of the newest 20 overall. A burst of
  one type (look-alike pools) no longer hides the rest. `selection` names the order (`newest_round_robin_by_type`; a
  partner key's page is `in_order`). `has_more` is also true when signals were left out to make room.
- **`get_data_freshness` and `/api/status` cover more readers:** the B20 reader, pool life, the code reader and every
  co-issuer list. A part that is not run on this server is `off`, and it does not count against the whole.
- **`issuer_factory` names its known limit.** On a chain where only one RPC operator confirms the factory's events
  (Robinhood Chain: no second public RPC is known), every answer carries `rpc_sources: 1` and a `known_limit` sentence.
