### Fixed
- **The Robinhood look-alike list is written inside its step again (hotfix 10.12).** The step ran past its 23-minute
  timeout run after run, and the list on the site went stale for hours. The time was spent matching the tokens against
  the registry: every token re-derived every registry record's comparable forms (company name, ticker letters), a
  Unicode normalization each, and did it twice (once for the published kind, once for the internal radar).
  - `evm/core/stocks/impostor.mjs` keeps those forms per record and derives them again when the record's symbol, name
    or issuer changes, so the answers are the same as before (a test compares the kept forms with fresh records).
  - `scripts/stocks/impostor-list.mjs` takes the published kind from the same pass as the radar's.
  - A deadline in any case: the checking stops `LIST_RESERVE_MS` before the step's timeout (`STEP_MS`, held equal to
    the unit). The tokens left keep the last published entry, are written to `stock-peg/impostor-deferred.json` and
    are checked first next run. The journal says `{checked, deferred}` (WARN, ALARM the second run in a row), the
    list carries `deferred` and `checked`, and only the deferred tokens' cases are held open. A carried entry whose
    stock left the registry is dropped. A run that checked no token at all is a failed run: nothing is written, ALARM,
    and the unit fails, so the old list goes stale rather than being republished under a fresh time.
