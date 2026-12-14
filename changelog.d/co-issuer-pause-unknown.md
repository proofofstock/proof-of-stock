### Fixed
- **A pause the issuer does not publish is unknown, not "not paused"** (owner, 15.12). Ondo's list on Robinhood Chain
  and Dinari's factory on Base publish no pause state, yet their records said `paused: []`, which the passport and
  simulate_buy read as "nothing paused". Their records now say `paused: null`:
  - the passport gives `issuer.paused: null` and the note `pause_not_reported`, and the token page says the pause is
    unknown;
  - simulate_buy refuses such a token as `paused_unknown`, with no quote, and check_before_buy holds `simulated_buy`
    unknown;
  - the guard's agent-buy example stops on it as unknown instead of failing on the missing list, before any quote;
  - a list kept or a reading stored before this change, which still says `paused: []`, is read as unknown too;
  - the signals feed claims no `pause_changed` to or from an unknown pause;
  - the simulate_buy and check_before_buy descriptions say such a token is refused every time, not for now.
  Coinbase and Robinhood keep their pause state. A Coinbase record without `paused_features` is nothing paused, as
  Coinbase leaves out a field at its default. A field of the wrong type, or a Robinhood asset without a status, is
  unknown.
- **The chain issuer's factory no longer speaks for another issuer's token** (owner, 15.12). On a token Ondo's or
  Dinari's list names, `/verify`, MCP verify and the passport carry `issuer_factory: { applies: false, reason:
  "listed_by_other_issuer", ... }` instead of Robinhood's or Coinbase's `created: false` on a listed token.
