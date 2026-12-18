### Added
- **A track record on the pages that exist** (owner, 18.12), computed live from the files the service already keeps,
  with nothing typed in by hand:
  - `/history`: each look-alike case shows when our collector first saw it, when our run flagged it, and the first
    daily anchor that holds it (the manifest of the day its row was written), so a case cannot be dated earlier after
    the fact; the cases per week, opened and closed, with the ones an issuer later listed counted as our errors; one
    short "Track record" block that links the parts. `/api/history` carries the counts per chain (`cases.record`).
  - `/status`: the issuer lists' freshness over time from the recorder's run log (days run, days read, how often and how
    long each list was older than 30 minutes), the site's own days answered, and an Accuracy section that says
    "measuring" until the Ward accuracy lab's result is opened (`STP_ACCURACY_FILE` on the host). `/api/status` carries
    `freshness_history` per chain.
- **/record, the track record hub**: one link for a partner. It keeps no data of its own: each block is a line or two
  computed from its source when the page is loaded (the case counts, the freshness history, the accuracy lab, the two
  token lists, the daily anchors) and a link to that source. Linked from the footer, the sitemap and llms.txt.
- **/tokenlist-impostors.json**: the look-alikes of the public window in the token lists format, every entry tagged
  `impostor` with `extensions.impostorOf` naming the genuine token (tokenlists.org's convention for tokens to avoid),
  for wallets and risk feeds to import as a blocklist. Its version moves
  only when its content does; the dated versions are in `/api/history`. `/tokenlist.json` is unchanged.
