### Fixed
- **A new Coinbase listing no longer pages "never created by its factory"** (coordinator, 19.12). Coinbase can list a
  token before the block that created it is finalized; the factory mirror then cannot have seen it yet. The
  `mirror-list` alert now waits an hour for a new listing (its verdict is withheld meanwhile, as before), says "not seen
  created … for over 60 min" past that, with what the lookup found, and fires at once only when the address holds code
  the factory did not create.
- **A new listing is checked on Base's B20 precompile at once.** The factory mirror records each creation's salt (the
  creation event's fourth word), and a listing the pinned salt table lacks is checked with it: `agree` with
  `salt_from: "creation_event"` when the precompile gives the address. Such a salt can only agree: one that does not
  give the address is `salt_unknown` (`event_salt_not_derived`), never `sources_disagree`; only a pinned salt can
  contradict a listing. `salt_unknown` now says "salt not found, so creation can't be proven yet", and still holds
  nothing. The pinned table is rebuilt to cover the new listings.
