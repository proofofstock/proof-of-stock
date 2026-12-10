### Fixed
- **Who bought the Base look-alikes runs again** (production alert, 10.12). Dinari joined Base's co-issuer lists, but
  the buyers had a reader only for Ondo's. So every Base run refused with "no reader for the dinari list", and nothing
  was read or written.
  - The buyers now take each co-issuer list from the copy the site already keeps (`STP_CO_ISSUERS_DIR`), and only
    while it is fresh: the same freshness and the same checks (chain, issuer, hash, clock) as the site applies at
    start. Dinari's factory is not read a second time.
  - Where a cheap live reader exists (Ondo's), it is used when the kept copy is stale. Where none exists, the run
    refuses, as before.
  - `stp-impostors` names the site's directory and is given it read only. Its owner and modes on the host are
    unchanged (`pos`, 0700 and 0600; both units run as `pos`).
  - A test requires every co-issuer of every chain to have a source in the buyers: a list the site keeps, or a live
    reader. A new co-issuer cannot stop the runs again unnoticed.
