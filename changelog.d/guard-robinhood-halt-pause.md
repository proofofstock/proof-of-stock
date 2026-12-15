### Changed
- **Guard 0.7.0: on Robinhood Chain the guard reads the issuer and the token before it allows a buy**
  (sourceless-checks audit, owner 15.12). Until 0.6.8 it returned early off Base and read nothing there. Now, for
  every decision that would allow a buy on Robinhood Chain, it reads Robinhood's own asset list (the asset's `status`,
  `currentMultiplier`, `pendingMultiplier`), its price list (the share's `isTradingHalt`), and the token's own
  `paused()` from a Robinhood Chain node at the latest block (new option `robinhoodRpcUrl`, default
  `https://rpc.mainnet.chain.robinhood.com`; the node must say chain id `0x1237`). Nothing of it is cached: a halt
  that starts between two buys refuses the second. `chainCheck: false` skips it, as on Base.
  Each list is read on its own (one that fails never hides what the other said), and the decision runs in this order:
  - What was read against the buy refuses, whatever `failOpen` says and whatever else could not be read: `paused()`
    true, any quote for the token saying halted, a token the asset list read now does not have
    (`not_on_issuer_list`), a status other than `ASSET_STATUS_ACTIVE`, or a pending multiplier that is not the current
    one (Robinhood writes `""` for none). **Breaking for Robinhood Chain callers** that were allowed such a token.
  - Then a node that could not be read, whose chain id is not hex or not `0x1237`, or a latest block more than 120 s
    old or ahead of the clock, is `unknown` and never bought (`chain_unreadable`, `head_stale`, `head_ahead`).
  - Only then is what was not read `unknown`, which `failOpen` decides: a list down, not the shape, or dated more than
    300 s from the clock (HTTP `Date`, or the quote's `generatedAt`) or carrying no time at all (none, or one that is not a date), a missing status, not exactly one quote saying
    not halted, or a pending multiplier that is not a number (`issuer_status_unread`); a `paused()` that reverts or
    answers neither 0 nor 1 (`pause_unread`).
  - In a browser Robinhood's lists cannot be read (no CORS), so a Robinhood buy from a page is `unknown`; the README
    points such callers to the server's `check_before_buy`, not to `failOpen`.

### Added
- **Guard reason codes `halted`, `issuer_inactive`, `multiplier_pending` (action `do_not_buy`) and
  `issuer_status_unread` (action `ask_again_later`)**, in `REASON_CODES` and the types. Allowed Robinhood decisions
  carry `onchain` (block, age, `paused`) and `issuer` (`symbol`, `status`, `multiplier`, `pending`, `halted`,
  `on_asset_list`, `errors`). New
  exports: `ROBINHOOD_RPC`, `ROBINHOOD_ASSETS`, `ROBINHOOD_PRICES`, `ROBINHOOD_ACTIVE`, `ROBINHOOD_LIST_MAX_AGE_S`,
  `PAUSED`.
- **Known limits, guard 0.7.0:** on Base the guard still reads no halt and no pending multiplier, since Coinbase
  publishes neither; the server's `check_before_buy`, strict on Base by default, is the check for those. On Robinhood
  Chain the guard believes Robinhood's own lists as read over HTTPS: a halt Robinhood does not publish is not seen, and a
  cache that rewrites a list's HTTP `Date` and `generatedAt` with its own time would serve an old list as new. In a browser the lists cannot
  be read at all, so Robinhood buys from a page go through the server's `check_before_buy`. Carried from 0.6.9, still
  true: the listing hold is decided by proofofstock.com; the guard refuses its hold reasons but does not time a new
  listing itself, so with `crossCheck` off an answer that calls a new listing listed is believed.
