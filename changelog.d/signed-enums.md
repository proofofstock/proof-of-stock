### Added
- **Numbered closed enums for signed statements** (owner, 12.12 trust rigor; first step of the paid Stamp, 17.12).
  `evm/core/stocks/signed-enums.mjs` gives every verdict, action, coverage, session, issuer and answer code a number
  that never changes. It also says which codes may be signed, and with which verdict and action: `allow` only with
  `listed`, and `unknown` only with `no_verdict` or a deny from a code none of whose denials rests on the issuer lists (none
  today: `buy_denied` is never signed with `unknown`). `coverageComplete` says whether a statement names every issuer
  list of its chain, which definite coverage needs; `CHAIN_ISSUERS` is stored in the order a statement names them. A frozen copy in
  `apps/signed-enums.test.mjs` makes the numbers append-only, and `docs/reference/signed-enums.md` publishes them.
  Nothing is signed yet.
