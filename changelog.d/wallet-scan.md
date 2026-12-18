### Added
- **Scan a wallet** (owner, 17.12): a new page, `/scan`, and an entry to it on the right of the top bar on every page.
  A visitor pastes a Base or Robinhood Chain wallet address and sees, for each tokenized stock the wallet holds,
  whether it is the issuer's own token (on the issuer's list) or a look-alike (on our published list), with the
  wallet's verdict on top: everything original, a look-alike found, something we cannot vouch for, or nothing held.
  - `POST /api/scan` reads, on the chain, the wallet's balance of every token on the issuers' lists and the look-alike
    list (Multicall3 at one block, on the node simulate_buy uses), then answers each holding as
    /verify does. The answer is a stream of JSON lines written as the work is done; the page draws from those lines.
  - The wallet travels in a JSON body only, never a URL; it is in no answer line, no log line and no visit row, and
    nothing keeps it. The visit counter records the page view and how a scan ended, as a kind.
  - Free: a scan costs 15 units of the free minute; past it, a 429 to wait a minute, never a payment.
  - A chain whose lists or node cannot be read is not scanned and is said so, never called clean. A token we have
    never seen is not read, and the page says how many contracts were.
  - Still under `prefers-reduced-motion`; fits a 320 px phone.
- **Scan a wallet, for agents** (owner, 17.12: open it to agents): `POST /api/scan_wallet` and the MCP tool
  `scan_wallet` run the same scan and give one JSON answer: `wallet_verdict` (clean, lookalike, mixed, empty) and, per
  holding, the ticker, the token address, `listed` true or false, the amount and, for a look-alike, the real token's
  address. Metered like any API route (15 units of the free minute, then a pass where passes are sold, or a partner
  key); no chain scanned is a 503 and the units go back. The wallet goes in the JSON body only: a GET that carries one is
  refused with the reason and nothing in the URL is said back. It is not stored, logged or sent to the visit counter,
  which records only that a scan was asked. Listed in /openapi.json, llms.txt, the /api page, the tools reference and
  the landing's tool list; the MCP server now offers fourteen tools.
  - nginx: `/api/scan` and `/api/scan_wallet` get their own exact locations on every host, POST allowed with a 1 KB
    body, logged without the query and with the error log at emerg, as `/api/check_before_buy` is.
- **Scan a wallet, never clean about what it did not read** (outside audit of the first version):
  - A token whose `balanceOf` reverts, or answers anything but one word, is counted as not read; the page marks its
    cell, the answer names it, and the wallet's verdict is `incomplete`.
  - A new closed verdict, `incomplete`: a chain asked for was not scanned, or a token on it did not answer. It wins over
    clean, empty and mixed on the page, in `/api/scan_wallet` and in `scan_wallet`; a look-alike found still says
    `lookalike`. The answer names the chains not scanned (`not_scanned`).
  - Every token on a chain's lists is read: no cap cuts the end of a long list. A co-issuer list gone stale, or a
    look-alike list not published, means the chain is not scanned, never read as empty.
  - The scans have their own budget of node calls a minute (`STP_SCAN_NODE_CALLS_PER_MIN`, 600 by default, sized from
    what a scan of both chains costs), apart from simulate_buy's; one client holds at most a quarter of it, though a
    client holding nothing may always take one scan. A scan reserves every call of every chain asked for in one go before
    the first, so it is held whole or refused whole and never stops halfway.
  - stp-health alerts when one scan of a chain costs past an eighth of that budget (its lists grew), well before a
    client's share, and when a token on the lists has failed `balanceOf` for an hour, now and then or always; one answer
    between misses does not restart that hour, and a chain nobody scans does not forget it: a token missed an hour or
    more ago with no answer seen since keeps alerting through a night with no scan. A failure shorter than an hour that
    then answered does not alert. The log names such a token
    once an hour, and drops it an hour after its last miss once a scan has seen it answer. /api/status gives both per
    chain under `wallet_scan`, as they stood when the clock hour began: nothing in it changes between two hours, so it
    tells at most the hour in which some scan of the chain missed or read a token, never when a wallet was scanned.
  - An incomplete answer counts everything that was read, the tokens with no verdict included, says when a flagged
    look-alike did not answer and may be in the wallet, and never says "no look-alike".
  - The clean and empty answers say they are about the tokens we know, and that each balance is the token's own
    contract's answer. The page gives up after 45 s and says the scan stopped, never leaves it running, and says so
    when the answer ends without its last line.
  - `POST /api/scan` is documented.
