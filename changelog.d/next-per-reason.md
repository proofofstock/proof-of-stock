### Changed

- **`check_before_buy`'s `next` is decided per reason on an `unknown`.** A rule strict refused (`reason: "no_source"`,
  Base by default) is not cleared by asking again; a rule unknown for a reason time can clear (`pool_not_tracked`,
  `reference_held`, a source not read) is. An answer with both kinds, the common one on Base, used to give
  `ask_again_later` alone, which loops an agent on an answer that cannot become an allow while strict holds. It now
  gives `ask_human` first, then `ask_again_later`. `no_source` alone still gives `ask_human` alone, and only
  `ask_again_later` when no rule was refused by strict. `ask_human`'s note now says asking again does not clear the
  rules strict refused.
- **Docs: on an `unknown`, read `unchecked`.** `unchecked` names the rules that stopped it, each with its `reason`;
  `allow_basis` and `unverified_rules` describe an `allow` only.
- **Methodology: Robinhood Chain's one-RPC factory check is a known limitation.** No second public RPC is known
  there and none is configured; answers already say it (`issuer_factory.rpc_sources: 1`, `known_limit`), and now the
  methodology's known limitations do too.
