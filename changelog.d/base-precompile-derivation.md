### Added
- **Base's own B20 precompile, cited beside our reading** (owner via the coordinator, 18.12). On Base, `/verify`, MCP
  verify and check, and the passport carry `base_precompile`: the token's address recomputed on Base's B20 factory
  precompile (`0xb20f…`) from Coinbase's factory and the token's pinned salt (`getB20Address(ASSET, factory, salt)`),
  with `isB20Initialized`, read on two RPCs of different operators at one named block, beside the B20 transfer rules.
  `state: "agree"` says "created by Coinbase's factory at 0x4ba3…534d". It proves who created the contract, never who
  issues the stock, and it never makes a token listed.
  - A record on Coinbase's list the precompile does not give for that factory and salt is held: 503 with
    `reason: "sources_disagree"`, never listed, with the precompile's answer as evidence. stp-health alerts at once
    (`b20:base:derivation`), and `/api/status` counts it under `base.b20.derivation`.
  - A contradiction stands until two RPCs agree, at a later block, that the factory created the address: a read that
    cannot say (one RPC, two that disagree, calls that revert, a restart) never lifts it. `check_before_buy` denies it
    as a contradicted listing.
  - For a record never contradicted, the precompile unreachable, stale, or two RPCs that disagree: `state:
    "unavailable"` with its reason, and the verdict is what it would be without this source. Three such cycles in a
    row are told (`b20:base:derivation-dark`).
  - The salts are pinned in `evm/core/stocks/b20-salts.json`, built from the precompile itself by
    `scripts/stocks/b20-salts.mjs` (`--check` recomputes every one); a listed token with no salt is `salt_unknown`,
    which holds nothing, and is told in the daily message (`b20:base:salts`).
  - The methodology names every read we make from Base's B20 precompiles, and what they cannot say: `isB20` checks only
    the address prefix, and anyone may create a B20 token.
