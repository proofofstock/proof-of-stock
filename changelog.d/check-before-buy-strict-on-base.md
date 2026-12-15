### Changed
- **`check_before_buy` is strict on Base by default** (owner, 15.12). Coinbase publishes no trading halt and no
  pending share multiplier, so on Base `trading_not_halted` and `multiplier_not_pending` have nothing to read
  (`basis: "not_reported"`). Until now they held by default, and an `allow` on Base rested on them unchecked. Now,
  with no `strict` in the policy, they are `unknown` with `reason: "no_source"` on Base, and the decision is
  `unknown`: no evidence, no allow, on the MCP tool and on `GET`/`POST /api/check_before_buy` alike. A caller that
  sends `strict: false` explicitly gets the old, weaker check: the two rules hold, and the allow names them
  (`allow_basis: "partly_unverified"`). Robinhood Chain is unchanged: every rule there rests on a read, and `strict`
  stays off by default. **Breaking for Base callers that relied on the default allow.**
- **`pool_not_drained_24h` is on by default** (sourceless-checks audit, 15.12). Pool life is live, so `check_before_buy` now holds every buy to it
  unless the caller sends `pool_not_drained_24h: false`. A pool pool life does not track (under its $10,000 floor),
  reads too old, or has not read at all leaves the rule `unknown`, never held.
- **A Base allow with no wallet names its quote-only `simulated_buy`.** With no wallet there is no dry run of the buy,
  so `simulated_buy` held on a fit quote alone: it now carries `basis: "quote_only"`, is in `unverified_rules`, makes
  `allow_basis` `partly_unverified`, and the sentence says so. `strict` leaves it held: the evidence exists, and a
  wallet gets it.
- **Robinhood Chain's prices are held to its head.** It has no sequencer feed, so the head an answer read (the pinned
  head of the token's `paused()` read, now `context.token_pause.block_time` in `simulate_buy`) is the yardstick: older
  than 120 s, as far ahead of the clock, or not read, and the price rules and `simulated_buy` that held are `unknown`,
  `reason: "head_not_current"` (a rule that failed still fails), as Base's are while its sequencer is not up.
- **`pool_not_drained_24h` with no quote is `unknown` (`quote_unavailable`).** With no quote there is no route, so
  the pools a buy would go through are not known; the deepest pool alone no longer holds the rule. And `quote_only`
  is a declared basis in the source table (`evm/core/stocks/sources.mjs`): `simulated_buy` may hold on it, the only
  rule that may.

### Added
- **`next` for a strict-only UNKNOWN is `ask_human` alone.** An answer with code `buy_unverified` (on Base by
  default) no longer suggests `ask_again_later`, since asking again changes nothing. `ask_human` carries no `tool` and
  no `args`, only a fixed `note`: the human decides, and the weaker check (`policy.strict` false) is theirs to choose,
  never a ready call. `retry_without_strict` is removed from the closed list of next actions, and no step carries a
  policy any more, so an agent that runs `next` as given cannot get past strict without its human.
- **Answer code `buy_unverified`, action `ask_human`.** An `unknown` from `check_before_buy` that rests only on rules
  with nothing to read is no longer `buy_unknown` / `ask_again_later`, since asking again changes nothing: it is
  `buy_unverified` / `ask_human`, and the sentence says the choice is the human's, no buy or `strict: false`. Any
  other unknown stays `buy_unknown`. Both closed lists (docs/reference/tools.md, the passport schema's actions) carry
  the new values.
- **Guard README: a known limit written down.** The guard reads no halt and no pending multiplier on any chain; an
  agent that needs those rules calls `check_before_buy` before the swap as well. No change to the guard's code.
